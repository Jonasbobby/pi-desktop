const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { Rpc, managedPi } = require('../rpc.cjs');
const { npmSource, listNpmExtensions, changeNpmExtension, projectDecision, saveProjectDecision, supportsProjectApproval } = require('../main/extensions.cjs');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-extensions-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('validates npm names, does not accept paths, URLs, aliases or options', () => {
  for (const [input, result] of [['pi-context-prune', 'npm:pi-context-prune'], [' npm:@team/tools@1.2.3-beta.1 ', 'npm:@team/tools@1.2.3-beta.1']]) {
    assert.equal(npmSource(input), result);
  }
  for (const value of ['-l', 'npm:--approve', 'npm:pkg@npm:other', 'npm:pkg@file:./src', 'https://host/pkg', '../pkg', 'pkg --approve', 'npm:pkg\n--approve', 'a;b', {}, '']) {
    assert.throws(() => npmSource(value), /gültigen npm-Paketnamen/);
  }
});

test('uses the Pi CLI in global scope and confirms only npm settings entries', async t => {
  const profile = temp(t), file = path.join(profile, 'settings.json');
  const other = { source: 'git:github.com/test/example', extensions: [] };
  const input = { node: 'node-test', runtime: { cli: 'pi-entry.js', root: 'runtime-test', version: '1.11.0' }, profile, workspace: profile, source: '@foo/bar@1.2.3' };
  const installed = 'npm:@foo/bar@1.2.3';
  const run = async (node, args, options) => {
    assert.equal(node, input.node);
    assert.deepEqual(args, [input.runtime.cli, args[1], installed, '--no-approve']);
    assert.equal(options.cwd, profile);
    assert.equal(options.env.PI_CODING_AGENT_DIR, profile);
    fs.writeFileSync(file, JSON.stringify({ packages: args[1] === 'install' ? [other, { source: installed }] : [other] }));
  };
  await changeNpmExtension({ ...input, action: 'install' }, run);
  assert.deepEqual(listNpmExtensions(profile), [installed]);
  await changeNpmExtension({ ...input, action: 'remove' }, run);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).packages, [other]);
  await assert.rejects(changeNpmExtension({ ...input, action: 'install' }, async () => {}), /nicht bestätigt/);
  await assert.rejects(changeNpmExtension({ ...input, action: 'install', runtime: { version: '1.10.0' } }, () => assert.fail()), /mindestens 1.11.0/);
});

test('project approvals are atomic and invalidated by a different path, project or directory identity', t => {
  const file = path.join(temp(t), 'trust.json');
  const identity = { projectId: 'original', directory: 'original directory', folderId: 'fingerprint' };
  assert.equal(projectDecision(file, identity), 'default');
  saveProjectDecision(file, identity, 'allow');
  assert.equal(projectDecision(file, identity), 'allow');
  for (const field of Object.keys(identity)) assert.equal(projectDecision(file, { ...identity, [field]: 'changed' }), 'default');
  saveProjectDecision(file, identity, 'block');
  assert.equal(projectDecision(file, identity), 'block');
  fs.writeFileSync(file, '{}');
  assert.throws(() => saveProjectDecision(file, identity, 'allow'), /nicht gelesen/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
});

test('managed Pi exposes global extension commands without project trust and loads local commands only when approved', async t => {
  let runtime;
  try { runtime = managedPi(path.resolve(__dirname, '../..')); } catch { t.skip('Keine verwaltete Pi-Laufzeit.'); return; }
  if (!supportsProjectApproval(runtime.version)) { t.skip('Pi vor 1.11.0.'); return; }
  const root = temp(t), profile = path.join(root, 'profile'), project = path.join(root, 'project');
  fs.mkdirSync(path.join(profile, 'extensions'), { recursive: true });
  fs.mkdirSync(path.join(project, '.pi', 'extensions'), { recursive: true });
  const extension = name => `export default pi => pi.registerCommand('${name}', {handler: async () => {}});\n`;
  fs.writeFileSync(path.join(profile, 'extensions', 'global.ts'), extension('fixture-global'));
  fs.writeFileSync(path.join(project, '.pi', 'extensions', 'local.ts'), extension('fixture-local'));
  const results = await Promise.all([[], ['--approve'], ['--no-approve']].map(async flags => {
    const client = new Rpc(process.execPath, [runtime.cli, '--offline', '--no-session', '--no-mcp', '--mode', 'rpc', ...flags], {
      cwd: project, env: { ...process.env, PI_CODING_AGENT_DIR: profile, PI_MANAGED_INSTALL_ROOT: runtime.root },
    }, () => {});
    try {
      const { commands } = await client.request('get_commands', {}, 15000);
      return ['fixture-global', 'fixture-local'].map(name => commands.some(command => command.name === name));
    } finally { await client.stop(); }
  }));
  assert.deepEqual(results, [[true, false], [true, true], [true, false]]);
});
