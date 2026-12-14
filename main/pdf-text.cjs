const { Worker } = require('node:worker_threads');
const { MAX_TEXT_BYTES } = require('../prompt-attachments.cjs');

const MAX_PDF_BYTES = 10 * 1024 * 1024;
const MAX_PDF_PAGES = 60;
const errors = {
  invalid: 'Das PDF konnte nicht gelesen werden. Die Datei ist beschädigt oder das Format wird nicht unterstützt.',
  protected: 'Geschützte PDFs können nicht als Textanhang übernommen werden.',
  'no-text': 'Kein auslesbarer Text im PDF. Gescannte PDFs ohne Textschicht werden nicht unterstützt.',
  pages: `Das PDF hat mehr als ${MAX_PDF_PAGES} Seiten und wurde nicht angehängt.`,
  'text-limit': 'Der extrahierte PDF-Text ist größer als 128 KiB und wurde nicht gekürzt.',
  timeout: 'Das Auslesen des PDFs hat zu lange gedauert. Versuche es mit einer kleineren Datei.',
  cancelled: 'Das Auslesen des PDFs wurde abgebrochen.',
};

function createPdfReader(entry) {
  let finishActive;
  return {
    async extract(data) {
      if (!(data instanceof ArrayBuffer) || !data.byteLength || data.byteLength > MAX_PDF_BYTES) {
        return { error: 'Wähle ein PDF bis 10 MiB.' };
      }
      if (!Buffer.from(data, 0, Math.min(data.byteLength, 1024)).includes('%PDF-')) return { error: errors.invalid };
      if (finishActive) return { error: 'Es wird bereits ein PDF gelesen. Versuche es gleich noch einmal.' };
      let worker;
      try {
        worker = new Worker(entry, {
          workerData: { data, maxTextBytes: MAX_TEXT_BYTES, maxPages: MAX_PDF_PAGES },
          transferList: [data], resourceLimits: { maxOldGenerationSizeMb: 128 },
        });
      } catch { return { error: errors.invalid }; }
      return new Promise(resolve => {
        let stopping;
        const finish = result => stopping ??= (async () => {
          clearTimeout(timer);
          await worker.terminate().catch(() => {});
          finishActive = undefined;
          resolve(result.text ? result : { error: errors[result.error] ?? errors.invalid });
        })();
        const timer = setTimeout(() => finish({ error: 'timeout' }), 10000);
        finishActive = () => finish({ error: 'cancelled' });
        worker.once('message', finish);
        worker.once('error', () => finish({ error: 'invalid' }));
        worker.once('exit', () => finish({ error: 'invalid' }));
      });
    },
    close() { return finishActive?.(); },
  };
}

module.exports = { createPdfReader };
