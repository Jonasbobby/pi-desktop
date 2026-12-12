'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const { mkdtemp, rm, writeFile, readFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { checkPiUpdate, runManagedPiUpdate } = require('./pi-update.cjs');

const installed = '1.8.0';
const latestPayload = { version: '1.9.0', packageName: '@earendil-works/pi-coding-agent', note: 'Release notes' };

function response(payload, options = {}) {
  return {
    ok: options.ok ?? true,
    async json() { return payload; },
  };
}

test('reports a validated newer version using the fixed HTTPS endpoint and safe fetch options', async () => {
  let request;
  const result = await checkPiUpdate(installed, {
    env: {},
    fetchImpl: async (...args) => { request = args; return response(latestPayload); },
  });

  assert.deepEqual(result, { status: 'available', current: installed, latest: '1.9.0' });
  assert.equal(request[0], 'https://pi.dev/api/latest-version');
  assert.equal(request[1].redirect, 'error');
  assert.equal(request[1].method, 'GET');
  assert.ok(request[1].signal);
});

test('does not request the endpoint when offline or disabled and reports the reason', async () => {
  for (const [options, status] of [
    [{ env: { PI_OFFLINE: '1' } }, 'offline'],
    [{ env: { PI_SKIP_VERSION_CHECK: '1' } }, 'disabled'],
    [{ env: {}, online: false }, 'offline'],
  ]) {
    let called = false;
    assert.deepEqual(await checkPiUpdate(installed, {
      ...options,
      fetchImpl: async () => { called = true; return response(latestPayload); },
    }), { status, current: installed });
    assert.equal(called, false);
  }
});

test('reports that no update is needed only for a valid current or older stable version', async () => {
  for (const version of ['1.8.0', '1.7.99']) {
    assert.deepEqual(await checkPiUpdate(installed, {
      env: {}, fetchImpl: async () => response({ version }),
    }), { status: 'current', current: installed });
  }
});

test('reports malformed, prerelease, and unrelated package versions as a failed check', async () => {
  const payloads = [
    { version: '1.9' },
    { version: '01.9.0' },
    { version: '1.9.0-beta.1' },
    { version: '9007199254740992.0.0' },
    { version: '2.0.0', packageName: 'some-other-package' },
    null,
    [],
  ];
  for (const payload of payloads) {
    assert.deepEqual(await checkPiUpdate(installed, {
      env: {},
      fetchImpl: async () => response(payload),
    }), { status: 'error', current: installed });
  }
});

test('reports HTTP, network, and JSON failures without exposing low-level errors', async () => {
  for (const fetchImpl of [
    async () => response({}, { ok: false }),
    async () => { throw new Error('network failure'); },
    async () => ({ ok: true, async json() { throw new Error('invalid JSON'); } }),
  ]) {
    assert.deepEqual(await checkPiUpdate(installed, { env: {}, fetchImpl }), { status: 'error', current: installed });
  }
});

test('rejects invalid installed versions without fetching', async () => {
  let called = false;
  assert.deepEqual(await checkPiUpdate('1.8.0-rc.1', {
    env: {}, fetchImpl: async () => { called = true; return response(latestPayload); },
  }), { status: 'error', current: undefined });
  assert.equal(called, false);
});

test('runs only the self-updater in a temporary workspace with override hooks removed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pi-update-test-'));
  const cli = join(root, 'fixture.cjs');
  const overrides = ['PI_SELF_UPDATE_COMMAND', 'PI_INSTALLER_API_BASE', 'PI_PACKAGE_DIR'];
  const originals = overrides.map(key => process.env[key]);
  try {
    await writeFile(cli, `const fs = require('node:fs');
      fs.writeFileSync(require('node:path').join(__dirname, 'result.json'), JSON.stringify({
        flags: process.argv.slice(2), cwd: process.cwd(), config: process.env.PI_CODING_AGENT_DIR,
        root: process.env.PI_MANAGED_INSTALL_ROOT, overrides: ${JSON.stringify(overrides)}.map(key => process.env[key] ?? null)
      }));`);
    for (const key of overrides) process.env[key] = 'fixture-value';
    await runManagedPiUpdate(process.execPath, { cli, root });
    const result = JSON.parse(await readFile(join(root, 'result.json'), 'utf8'));
    assert.deepEqual(result.flags, ['update', '--self', '--no-approve']);
    assert.equal(result.cwd, result.config);
    assert.equal(result.root, root);
    assert.deepEqual(result.overrides, [null, null, null]);
    assert.equal(existsSync(result.cwd), false);
    await assert.rejects(runManagedPiUpdate(process.execPath, { cli, root }, AbortSignal.abort()), /abgebrochen/);
    await writeFile(cli, 'process.exitCode = 1;');
    await assert.rejects(runManagedPiUpdate(process.execPath, { cli, root }), /nicht abschließen/);
  } finally {
    for (const [index, key] of overrides.entries()) {
      if (originals[index] === undefined) delete process.env[key];
      else process.env[key] = originals[index];
    }
    await rm(root, { recursive: true, force: true });
  }
});
