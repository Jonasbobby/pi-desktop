const { Worker, parentPort, isMainThread } = require('node:worker_threads');

if (!isMainThread) {
  const { searchDesktopChats } = require('./chat-fulltext.cjs');
  let current;
  parentPort.on('message', async ({ request, locations, query }) => {
    current?.abort();
    const controller = current = request === null ? undefined : new AbortController();
    if (!controller) return;
    try {
      const value = await searchDesktopChats(locations, query, { signal: controller.signal });
      if (current === controller) parentPort.postMessage({ request, value });
    } catch {
      if (current === controller) parentPort.postMessage({ request, error: 'Gespeicherte Chats konnten nicht durchsucht werden.' });
    } finally { if (current === controller) current = undefined; }
  });
}

function createChatSearch(entry = __filename) {
  let worker, pending, sequence = 0;
  function fail(current, error) {
    if (worker !== current) return;
    worker = undefined;
    pending?.reject(error);
    pending = undefined;
  }
  function settle() {
    pending?.resolve(null);
    pending = undefined;
    worker?.unref();
  }
  return {
    search(locations, query) {
      settle();
      if (!worker) {
        const current = worker = new Worker(entry);
        current.on('error', error => fail(current, error));
        current.on('exit', () => fail(current, new Error('Chat-Suche wurde beendet.')));
        current.on('message', ({ request, value, error }) => {
          const job = pending;
          if (worker !== current || job?.request !== request) return;
          pending = undefined;
          current.unref();
          if (error) job.reject(new Error(error)); else job.resolve(value);
        });
      }
      const current = worker, request = ++sequence;
      return new Promise((resolve, reject) => {
        pending = { request, resolve, reject };
        current.ref();
        try { current.postMessage({ request, locations, query }); }
        catch (error) { fail(current, error); void current.terminate(); }
      });
    },
    cancel() {
      if (!pending) return;
      settle();
      worker?.postMessage({ request: null });
    },
    close() {
      this.cancel();
      const current = worker;
      worker = undefined;
      return current?.terminate();
    },
  };
}

module.exports = { createChatSearch };
