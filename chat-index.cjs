const { readdir, open } = require('node:fs/promises');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { Worker, parentPort, isMainThread } = require('node:worker_threads');
const { chatManager, listDesktopChats, resolveDesktopChat } = require('./chat-sessions.cjs');
const { locateChatEntry, locateChatEntryByOrdinal } = require('./chat-entry-target.cjs');

const MAX_JOURNAL_BYTES = 64 * 1024 * 1024;
async function readJournalEntries(file) {
  const handle = await open(file, 'r');
  try {
    if ((await handle.stat()).size > MAX_JOURNAL_BYTES) return null;
    const chunks = [];
    let total = 0;
    for (;;) {
      const buffer = Buffer.alloc(1024 * 1024);
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > MAX_JOURNAL_BYTES) return null;
      chunks.push(buffer.subarray(0, bytesRead));
    }
    const lines = Buffer.concat(chunks).toString('utf8').split('\n');
    if (lines.at(-1) === '') lines.pop();
    if (!lines.length) return null;
    JSON.parse(lines[0]);
    return lines.slice(1).filter(Boolean).map(line => JSON.parse(line));
  } finally { await handle.close(); }
}

// Importing the managed Pi SDK and parsing session journals must not run on
// Electron's main thread, especially on the first launch with a cold disk cache.
if (!isMainThread) {
  let runtime, manager;
  parentPort.on('message', async ({ request, action, packageDir, project, directory, id, name, entries, leafId, entryId }) => {
    try {
      if (action === 'locateEntry' || action === 'locateEntryByOrdinal') {
        const { buildSessionProjection } = await import(pathToFileURL(join(packageDir, 'dist', 'index.js')).href);
        const value = action === 'locateEntry'
          ? locateChatEntry(buildSessionProjection, entries, leafId, entryId)
          : locateChatEntryByOrdinal(buildSessionProjection, entries, leafId, entryId);
        parentPort.postMessage({ request, value });
        return;
      }
      if (runtime !== packageDir || !manager) {
        runtime = packageDir;
        manager = chatManager(packageDir);
      }
      const loading = manager;
      const sdk = await loading.catch(error => { if (manager === loading) manager = undefined; throw error; });
      let value;
      if (action === 'locateEntryInFile') {
        try {
          const file = resolveDesktopChat(sdk, project, directory, id);
          const entries = await readJournalEntries(file);
          const leafId = entries?.at(-1)?.id;
          if (!entries?.length || typeof leafId !== 'string') value = null;
          else {
            const { buildSessionProjection } = await import(pathToFileURL(join(packageDir, 'dist', 'index.js')).href);
            value = locateChatEntry(buildSessionProjection, entries, leafId, entryId);
          }
        } catch { value = null; }
      }
      else if (action === 'list') value = await listDesktopChats(sdk, project, directory);
      else {
        const file = resolveDesktopChat(sdk, project, directory, id);
        if (action === 'resolve') value = file;
        else if (action === 'rename') sdk.open(file, directory).appendSessionInfo(name);
        else throw new Error('Unbekannte Chataktion.');
      }
      parentPort.postMessage({ request, value });
    } catch (error) { parentPort.postMessage({ request, error: error.message }); }
  });
}

function createChatIndex(entry = __filename) {
  let worker, closed = false, sequence = 0;
  const pending = new Map();
  function fail(current, error) {
    if (worker !== current) return;
    worker = undefined;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  }
  function send(action, packageDir, payload) {
    if (closed) return Promise.reject(new Error('Chatliste geschlossen.'));
    if (!worker) {
      const current = worker = new Worker(entry);
      current.on('error', error => fail(current, error));
      current.on('exit', () => fail(current, new Error('Chatliste konnte nicht geladen werden.')));
      current.on('message', ({ request, value, error }) => {
        const job = pending.get(request);
        if (!job || worker !== current) return;
        pending.delete(request);
        if (!pending.size) current.unref();
        if (error) job.reject(new Error(error));
        else job.resolve(value);
      });
    }
    const request = ++sequence, current = worker;
    return new Promise((resolve, reject) => {
      current.ref();
      pending.set(request, { resolve, reject });
      try { current.postMessage({ request, action, packageDir, ...payload }); }
      catch (error) { fail(current, error); void current.terminate(); }
    });
  }
  return {
    async list(packageDir, project, directory) {
      const names = await readdir(directory).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      if (!names.some(name => name.endsWith('.jsonl'))) return [];
      return send('list', packageDir, { project, directory });
    },
    resolve: (packageDir, project, directory, id) => send('resolve', packageDir, { project, directory, id }),
    rename: (packageDir, project, directory, id, name) => send('rename', packageDir, { project, directory, id, name }),
    locateEntry: (packageDir, entries, leafId, entryId) => send('locateEntry', packageDir, { entries, leafId, entryId }),
    locateEntryByOrdinal: (packageDir, entries, leafId, ordinal) => send('locateEntryByOrdinal', packageDir, { entries, leafId, entryId: ordinal }),
    locateEntryInFile: (packageDir, project, directory, id, entryId) => send('locateEntryInFile', packageDir, { project, directory, id, entryId }),
    close() {
      closed = true;
      const current = worker;
      if (current) { fail(current, new Error('Chatliste geschlossen.')); return current.terminate(); }
    },
  };
}

module.exports = { createChatIndex };
