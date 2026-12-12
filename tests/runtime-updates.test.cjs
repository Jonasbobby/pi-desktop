'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createRuntimeUpdates } = require('../main/updates.cjs');

const offer = { status: 'available', current: '1.10.0', latest: '1.11.0' };
const chat = { sessionId: 'fixture-chat' };

function fixture({ checkForUpdate = async () => offer, runUpdater, reconnectError, liveBackend = true } = {}) {
  const calls = [];
  let version = offer.current;
  const updates = createRuntimeUpdates({
    findRuntime: () => ({ version, cli: 'fixture-cli', root: 'fixture-root' }),
    isOnline: () => true,
    nodeExecutable: () => 'fixture-node',
    isQuitting: () => false,
    hasLiveBackend: () => liveBackend,
    reserveInstallation() {
      calls.push('lock');
      return {
        readPreviousState() { calls.push('read'); return { sessionFile: 'fixture-chat.jsonl' }; },
        release() { calls.push('unlock'); },
        reconnect(sessionFile) {
          calls.push(['reconnect', sessionFile]);
          if (reconnectError) throw reconnectError;
          return chat;
        },
      };
    },
  }, {
    checkForUpdate,
    runUpdater: runUpdater || (async (executable, installed, signal) => {
      calls.push(['install', executable, installed.version]);
      assert.equal(signal.aborted, false);
      version = offer.latest;
    }),
  });
  return { updates, calls };
}

test('shares a pending check, never auto-installs, and clears stale offers on recheck', async () => {
  const check = Promise.withResolvers();
  let count = 0;
  const { updates, calls } = fixture({ checkForUpdate: (version, options) => {
    assert.equal(version, offer.current);
    assert.deepEqual(options, { online: true });
    return ++count === 1 ? check.promise : { status: 'error' };
  } });
  await assert.rejects(updates.install(), /kein bestätigtes/);
  const pending = updates.check();
  assert.equal(updates.check(), pending);
  await assert.rejects(updates.install(), /Updateprüfung/);
  check.resolve(offer);
  assert.deepEqual(await pending, offer);
  assert.deepEqual(calls, []);
  assert.deepEqual(await updates.check(), { status: 'error' });
  await assert.rejects(updates.install(), /kein bestätigtes/);
  assert.equal(count, 2);
});

test('installs the validated offer and reconnects the original session after releasing the lock', async () => {
  const { updates, calls } = fixture();
  await updates.check();
  assert.deepEqual(await updates.install(), { version: offer.latest, state: chat });
  assert.deepEqual(calls, ['lock', 'read', ['install', 'fixture-node', offer.current], 'unlock', ['reconnect', 'fixture-chat.jsonl']]);
  await assert.rejects(updates.install(), /kein bestätigtes/);
});

test('cancels the same pending installation on quit and releases the lock', async () => {
  const started = Promise.withResolvers();
  const { updates, calls } = fixture({ runUpdater: (_executable, _installed, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Fixture cancelled')), { once: true });
    started.resolve();
  }) });
  await updates.check();
  const pending = updates.install();
  await started.promise;
  assert.throws(updates.check, /gerade installiert/);
  assert.throws(updates.install, /bereits aktualisiert/);
  assert.equal(updates.cancelInstallation(), pending);
  await assert.rejects(pending, /Fixture cancelled/);
  assert.deepEqual(calls, ['lock', 'read', 'unlock']);
  assert.equal(updates.cancelInstallation(), undefined);
});

test('reports a reconnect failure without discarding the still available backend', async () => {
  const { updates } = fixture({ reconnectError: new Error('Fixture reconnect failed') });
  await updates.check();
  const result = await updates.install();
  assert.equal(result.version, offer.latest);
  assert.match(result.warning, /Chat läuft weiter/);
});
