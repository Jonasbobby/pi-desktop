'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { createAppUpdater } = require('../main/app-updater.cjs');

function makeMockUpdater({ checkImpl, downloadImpl } = {}) {
  const emitter = new EventEmitter();
  emitter.autoDownload = true;
  emitter.autoInstallOnAppQuit = false;
  emitter.allowPrerelease = true;
  emitter.allowDowngrade = true;
  emitter.logger = console;
  emitter.calls = [];
  emitter.checkForUpdates = async () => {
    emitter.calls.push('check');
    if (checkImpl) return checkImpl(emitter);
    emitter.emit('checking-for-update');
    emitter.emit('update-not-available', { version: '1.79.0' });
    return null;
  };
  emitter.downloadUpdate = async () => {
    emitter.calls.push('download');
    if (downloadImpl) return downloadImpl(emitter);
    emitter.emit('download-progress', { percent: 42.4, transferred: 4_200_000, total: 10_000_000 });
    emitter.emit('update-downloaded', { version: '1.80.0' });
    return [];
  };
  emitter.quitAndInstall = (isSilent, isForceRunAfter) => {
    emitter.calls.push(['quitAndInstall', isSilent, isForceRunAfter]);
  };
  return emitter;
}

test('returns unsupported when app is not packaged', async () => {
  const events = [];
  const updater = createAppUpdater(
    { currentVersion: '1.79.0', isPackaged: false, onStatus: s => events.push(s) },
    { loadUpdater: () => { throw new Error('Should not load updater'); } },
  );
  assert.deepEqual(updater.getState(), { status: 'unsupported', current: '1.79.0' });
  assert.deepEqual(await updater.check(), { status: 'unsupported', current: '1.79.0' });
  await assert.rejects(updater.download(), /installierten Windows-App/);
  assert.throws(() => updater.install(), /installierten Windows-App/);
});

test('deduplicates checks and handles offline state', async () => {
  let online = false;
  const pending = Promise.withResolvers();
  const mock = makeMockUpdater({
    checkImpl: async em => {
      em.emit('checking-for-update');
      await pending.promise;
      em.emit('update-not-available', { version: '1.79.0' });
    },
  });
  const updater = createAppUpdater(
    { currentVersion: '1.79.0', isPackaged: true, isOnline: () => online },
    { loadUpdater: () => mock },
  );

  assert.equal((await updater.check()).status, 'offline');
  assert.deepEqual(mock.calls, []);

  online = true;
  const first = updater.check();
  const second = updater.check();
  assert.equal(first, second);
  pending.resolve();
  assert.equal((await first).status, 'current');
  assert.deepEqual(mock.calls, ['check']);
});

test('runs full available -> downloading -> downloaded -> install lifecycle safely', async () => {
  let busy = true;
  const events = [];
  const mock = makeMockUpdater({
    checkImpl: async em => {
      em.emit('checking-for-update');
      em.emit('update-available', { version: '1.80.0', releaseDate: '2026-12-22T00:00:00Z' });
    },
  });
  const updater = createAppUpdater(
    {
      currentVersion: '1.79.0',
      isPackaged: true,
      canInstall: () => !busy,
      onStatus: s => events.push(s),
    },
    { loadUpdater: () => mock },
  );

  assert.equal((await updater.check()).status, 'available');
  assert.equal(mock.autoDownload, false);
  assert.equal(mock.autoInstallOnAppQuit, true);
  assert.equal(mock.allowPrerelease, false);
  assert.equal(mock.logger, null);

  await assert.rejects(() => Promise.resolve().then(() => updater.install()), /vollständig heruntergeladen/);

  const downloaded = await updater.download();
  assert.deepEqual(downloaded, { status: 'downloaded', current: '1.79.0', latest: '1.80.0' });
  assert.ok(events.some(e => e.status === 'downloading' && e.percent === 42));

  assert.throws(() => updater.install(), /laufende Antwort/);
  busy = false;
  assert.deepEqual(updater.install(), { installing: true, version: '1.80.0' });
  assert.deepEqual(mock.calls.at(-1), ['quitAndInstall', false, true]);
});

test('maps 404 and download errors to clear German messages', async () => {
  const mock = makeMockUpdater({
    checkImpl: async () => { throw new Error('HttpError: 404 Not Found'); },
  });
  const updater = createAppUpdater(
    { currentVersion: '1.79.0', isPackaged: true },
    { loadUpdater: () => mock },
  );
  const failed = await updater.check();
  assert.equal(failed.status, 'error');
  assert.match(failed.message, /noch kein Windows-Release/);
});

test('electron-builder.yml includes all local renderer assets and main modules', () => {
  const root = path.resolve(__dirname, '..');
  const yml = fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'main.cjs'), 'utf8');

  const missing = [];
  for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const ref = match[1];
    if (ref.startsWith('node_modules/') || ref.startsWith('http')) continue;
    if (!yml.includes(`- ${ref}`)) missing.push(`index.html: ${ref}`);
  }
  for (const match of main.matchAll(/require\('\.\/(main\/[^']+\.cjs)'\)/g)) {
    const ref = match[1];
    if (!yml.includes(`- ${ref}`)) missing.push(`main.cjs: ${ref}`);
  }
  assert.deepEqual(missing, [], `Missing entries in electron-builder.yml: ${missing.join(', ')}`);
  assert.match(yml, /provider:\s*github/);
  assert.match(yml, /owner:\s*Jonasbobby/);
  assert.match(yml, /repo:\s*pi-desktop/);
});
