const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { managedPi } = require('../rpc.cjs');
const { chatManager, listDesktopChats } = require('../chat-sessions.cjs');
const { projectIdentityFor, prepareProjectMove, ProjectMovedError, ProjectMoveOldPathBlockedError, recentProjectPaths, startupProject } = require('../main/project-identity.cjs');
const { relocateProject } = require('../main/project-relocation.cjs');
const { chatStorageScope } = require('../renderer/chat-reference.js');

const managerPromise = () => chatManager(managedPi(path.resolve(__dirname, '../..')).packageDir);
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const data = file => fs.readFileSync(file, 'utf8');
const header = contents => JSON.parse(contents.slice(0, contents.indexOf('\n')));
const body = contents => contents.slice(contents.indexOf('\n') + 1);

async function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-relocation-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const profile = path.join(root, 'profile'), from = path.join(root, 'original'), to = path.join(root, 'moved');
  fs.mkdirSync(from);
  const identity = projectIdentityFor(profile, from);
  if (!identity.folderId) { t.skip('Filesystem does not expose a durable directory fingerprint'); return; }
  const sessionRoot = path.join(profile, 'sessions'), source = path.join(sessionRoot, identity.sessionKey);
  const registry = path.join(profile, 'project-identities.json');
  const manager = await managerPromise();
  function session(title, timestamp, branch = false) {
    const log = manager.create(from, source);
    const first = log.appendMessage({ role: 'user', content: [{ type: 'text', text: 'Fixture' }], timestamp });
    const reply = text => log.appendMessage({ role: 'assistant', content: [{ type: 'text', text }], timestamp: timestamp + 1,
      provider: 'fixture', api: 'openai-completions', model: 'fixture', stopReason: 'stop', usage });
    reply('Original branch');
    if (branch) { log.branch(first); reply('Alternate branch'); }
    log.appendSessionInfo(title);
    return { file: log.getSessionFile(), id: log.getSessionId(), tree: log.getTree() };
  }
  const logs = [session('Branched', 1700100000000, true), session('Second', 1700000000000)];
  // Most recent by file mtime is deliberately not the same as first in Desktop's list.
  for (const [index, log] of logs.entries()) fs.utimesSync(log.file, 1700100000 + index * 10, 1700100000 + index * 10);
  const rows = await listDesktopChats(manager, from, source);
  const originals = logs.map(log => data(log.file));
  const mapping = data(registry);
  fs.renameSync(from, to);
  assert.throws(() => projectIdentityFor(profile, from), ProjectMovedError);
  return { profile, from, to, source, sessionRoot, registry, manager, logs, originals, mapping, rows, identity,
    move: prepareProjectMove(profile, { identity, destination: to }) };
}

function unchanged(f) {
  assert.deepEqual(f.logs.map(log => data(log.file)), f.originals);
  assert.equal(data(f.registry), f.mapping);
  assert.deepEqual(fs.readdirSync(f.sessionRoot), [f.identity.sessionKey]);
  assert.ok(!fs.readdirSync(f.profile).some(name => name.startsWith('project-move-')));
}

test('publishes the fully checked copy, preserving IDs, trees, list and resume ordering', async t => {
  const f = await fixture(t);
  if (!f) return;
  const result = await relocateProject(f.profile, f.manager, f.move);
  assert.equal(result.projectId, f.identity.projectId);
  assert.equal(result.legacyProjectPath, f.identity.legacyProjectPath);
  assert.notEqual(result.sessionKey, f.identity.sessionKey);
  assert.equal(data(f.logs[0].file), f.originals[0]);
  assert.equal(data(f.logs[1].file), f.originals[1]);
  assert.equal(JSON.parse(data(f.registry)).version, 2);
  const resumedRecents = recentProjectPaths(f.profile, [f.from]);
  assert.deepEqual(resumedRecents, [f.to]);
  assert.equal(startupProject(f.profile, resumedRecents), f.to);
  assert.deepEqual(projectIdentityFor(f.profile, f.to), result);
  const destination = path.join(f.sessionRoot, result.sessionKey);
  assert.deepEqual(await listDesktopChats(f.manager, f.to, destination), f.rows);
  assert.equal(f.manager.continueRecent(f.to, destination).getSessionId(), f.logs[1].id);
  for (const [index, log] of f.logs.entries()) {
    const copied = f.manager.findById(f.to, log.id, destination);
    assert.equal(path.basename(copied), path.basename(log.file));
    assert.deepEqual(f.manager.open(copied).getTree(), log.tree);
    assert.deepEqual(header(data(copied)), { ...header(f.originals[index]), cwd: f.to });
    assert.equal(body(data(copied)), body(f.originals[index]));
    assert.deepEqual(chatStorageScope({ ...result, cwd: f.to, sessionId: log.id }), chatStorageScope({ ...f.identity, cwd: f.from, sessionId: log.id }));
  }
  fs.mkdirSync(f.from);
  const replacement = projectIdentityFor(f.profile, f.from);
  assert.notEqual(replacement.projectId, result.projectId);
  assert.ok(![result.sessionKey, f.identity.sessionKey].includes(replacement.sessionKey));
  assert.equal(chatStorageScope({ ...replacement, cwd: f.from, sessionId: f.logs[0].id }).legacyKey, undefined);
});

test('does not publish partial chats after a copy error or cancellation', async t => {
  const f = await fixture(t);
  if (!f) return;
  let calls = 0;
  const faultyManager = {
    forkFrom(...args) {
      if (++calls === 2) throw new Error('simulated copy failure');
      return f.manager.forkFrom(...args);
    },
    findById: (...args) => f.manager.findById(...args)
  };
  await assert.rejects(relocateProject(f.profile, faultyManager, f.move), /simulated copy failure/);
  assert.equal(calls, 2);
  unchanged(f);
  let checkpoints = 0;
  await assert.rejects(relocateProject(f.profile, f.manager, f.move, { cancelled: () => ++checkpoints >= 4 }), /Projektumzug abgebrochen/);
  assert.equal(checkpoints, 4);
  unchanged(f);
});

test('rejects a replacement directory and refuses to discard malformed or duplicate journals', async t => {
  const f = await fixture(t);
  if (!f) return;
  fs.mkdirSync(f.from);
  assert.throws(() => prepareProjectMove(f.profile, f.move), ProjectMoveOldPathBlockedError);
  await assert.rejects(relocateProject(f.profile, f.manager, f.move), /alte Projektpfad ist noch belegt/);
  fs.rmdirSync(f.from);
  unchanged(f);
  const extra = path.join(f.source, 'zz-extra.jsonl');
  fs.writeFileSync(extra, f.originals[0].trimEnd().slice(0, -1));
  await assert.rejects(relocateProject(f.profile, f.manager, f.move), /Ungültige JSON-Zeile/);
  fs.writeFileSync(extra, f.originals[0]);
  await assert.rejects(relocateProject(f.profile, f.manager, f.move), /Doppelte Chat-ID/);
  fs.unlinkSync(extra);
  unchanged(f);
  const complete = f.originals[0].trimEnd();
  fs.writeFileSync(f.logs[0].file, complete);
  const updated = await relocateProject(f.profile, f.manager, f.move);
  const copied = f.manager.findById(f.to, f.logs[0].id, path.join(f.sessionRoot, updated.sessionKey));
  assert.equal(body(data(copied)), `${body(complete)}\n`);
  assert.equal(data(f.logs[0].file), complete);
});

test('manually relinks a copy to a different folder after explicit confirmation data', async t => {
  const f = await fixture(t);
  if (!f) return;
  const root = path.dirname(f.profile);
  const copy = path.join(root, 'copy-on-other-drive');
  fs.cpSync(f.to, copy, { recursive: true });
  const move = prepareProjectMove(f.profile, { identity: f.identity, destination: copy }, { manual: true });
  await assert.rejects(relocateProject(f.profile, f.manager, move), /eindeutig zuordnen/);
  const foreign = path.join(root, 'foreign-project');
  fs.mkdirSync(foreign);
  projectIdentityFor(f.profile, foreign);
  const registryBefore = data(f.registry);
  assert.throws(() => prepareProjectMove(f.profile, { identity: f.identity, destination: foreign }, { manual: true }), /anderen Projekt/);
  assert.equal(data(f.registry), registryBefore);
  const updated = await relocateProject(f.profile, f.manager, move, { manual: true });
  assert.equal(updated.directory, copy);
  assert.equal(updated.projectId, f.identity.projectId);
  assert.equal(updated.legacyProjectPath, f.identity.legacyProjectPath);
  assert.equal(updated.previousLocations.length, 1);
  assert.equal(updated.previousLocations[0].directory, f.from);
  assert.deepEqual(f.logs.map(log => data(log.file)), f.originals);
  const destination = path.join(f.sessionRoot, updated.sessionKey);
  assert.deepEqual(await listDesktopChats(f.manager, copy, destination), f.rows);
  // The old path may be occupied again (a copy); a manual relink still works explicitly.
  fs.mkdirSync(f.from);
  const back = await relocateProject(f.profile, f.manager, prepareProjectMove(f.profile, { identity: updated, destination: f.to }, { manual: true }), { manual: true });
  assert.equal(back.directory, f.to);
  assert.equal(back.previousLocations.length, 2);
  assert.deepEqual(f.logs.map(log => data(log.file)), f.originals);
});

test('aborts if the selected folder disappears or is replaced before the registry commit', async t => {
  const f = await fixture(t);
  if (!f) return;
  const move = prepareProjectMove(f.profile, f.move, { manual: true });
  const parked = path.join(path.dirname(f.to), 'parked');
  let checkpoints = 0;
  await assert.rejects(relocateProject(f.profile, f.manager, move, { manual: true, cancelled() {
    if (++checkpoints === 4) {
      fs.renameSync(f.to, parked);
      fs.mkdirSync(f.to);
    }
    return false;
  } }), /wurde ersetzt/);
  unchanged(f);
  fs.rmdirSync(f.to);
  await assert.rejects(relocateProject(f.profile, f.manager, move, { manual: true }), /nicht mehr verfügbar/);
  unchanged(f);
});

test('does not strand existing chats at a destination with an unclaimed legacy store', async t => {
  const f = await fixture(t);
  if (!f) return;
  const key = require('node:crypto').createHash('sha256').update(f.to.toLowerCase()).digest('hex');
  const legacy = path.join(f.sessionRoot, key);
  fs.mkdirSync(legacy);
  const log = path.join(legacy, 'legacy.jsonl');
  const legacyBytes = JSON.stringify({ ...header(f.originals[0]), cwd: f.to }) + '\n' + body(f.originals[0]);
  fs.writeFileSync(log, legacyBytes);
  assert.throws(() => prepareProjectMove(f.profile, f.move, { manual: true }), /nicht zugeordneten alten Chat-Speicher/);
  assert.equal(data(f.registry), f.mapping);
  assert.equal(data(log), legacyBytes);
  assert.deepEqual(f.logs.map(log => data(log.file)), f.originals);
});
