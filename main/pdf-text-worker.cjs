const { parentPort, workerData } = require('node:worker_threads');

async function run({ data, maxTextBytes, maxPages }) {
  // Use only the bundled PDF.js parser. Never render pages, run actions, or load fonts, CMaps or URLs from the network.
  const { getDocument } = await import('unpdf/pdfjs');
  const task = getDocument({ data: new Uint8Array(data), stopAtErrors: true, useWorkerFetch: false,
    useSystemFonts: false, disableFontFace: true, useWasm: false, enableXfa: false, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (await pdf.getPermissions()) return { error: 'protected' };
    if (pdf.numPages > maxPages) return { error: 'pages' };
    const pages = [];
    let totalBytes = 0;
    let hasText = false;
    const reserve = text => (totalBytes += Buffer.byteLength(text, 'utf8')) <= maxTextBytes;
    for (let number = 1; number <= pdf.numPages; number++) {
      const heading = `--- Seite ${number} ---\n`;
      if (!reserve(heading) || (number > 1 && !reserve('\n\n'))) return { error: 'text-limit' };
      const page = await pdf.getPage(number);
      const reader = page.streamTextContent().getReader();
      const parts = [];
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const item of value.items) {
            if (typeof item.str !== 'string') continue;
            const part = item.str + (item.hasEOL ? '\n' : '');
            if (!reserve(part)) return { error: 'text-limit' };
            if (part) parts.push(part);
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      const text = parts.join('').trim();
      hasText ||= Boolean(text);
      const fallback = '[Kein auslesbarer Text]';
      if (!text && !reserve(fallback)) return { error: 'text-limit' };
      pages.push(heading + (text || fallback));
      page.cleanup();
    }
    return hasText ? { text: pages.join('\n\n') } : { error: 'no-text' };
  } catch (error) {
    return { error: error?.name === 'PasswordException' ? 'protected' : 'invalid' };
  } finally {
    await task.destroy();
  }
}

run(workerData).then(result => parentPort.postMessage(result), () => parentPort.postMessage({ error: 'invalid' }));
