const MAX_TEXT_BYTES = 128 * 1024;
const MAX_TOTAL_BYTES = 384 * 1024;
const CONTROL = /[\p{Cc}\u2028\u2029]/u;

function promptTextSections(sections) {
  if (sections === undefined) return [];
  if (!Array.isArray(sections) || sections.length > 4) throw new Error('Ungültige Anhänge.');
  let total = 0;
  return sections.map(section => {
    const { kind, name, text, url } = section || {};
    if (kind === 'link') {
      if (typeof url !== 'string' || url.length === 0 || url.length > 2048) throw new Error('Ungültiger Weblink.');
      let parsed;
      try { parsed = new URL(url); }
      catch { throw new Error('Ungültiger Weblink.'); }
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) {
        throw new Error('Gib eine URL mit http:// oder https:// ohne Zugangsdaten ein.');
      }
      return `Weblink: ${parsed.href}`;
    }
    if (kind !== 'file' || typeof name !== 'string' || name.trim().length === 0 || name.length > 200 ||
        CONTROL.test(name) || typeof text !== 'string' || text.trim().length === 0) {
      throw new Error('Ungültige Datei oder leerer Dateiinhalt.');
    }
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > MAX_TEXT_BYTES) throw new Error(`Die Datei ${name} ist größer als 128 KiB.`);
    total += bytes;
    if (total > MAX_TOTAL_BYTES) throw new Error('Die angehängten Dateien sind zusammen zu groß (maximal 384 KiB).');
    return `Datei: ${name}\n\n${text}`;
  });
}

module.exports = { promptTextSections, MAX_TEXT_BYTES, MAX_TOTAL_BYTES };
