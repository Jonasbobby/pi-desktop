const fs = require('node:fs/promises');
const path = require('node:path');
const { homedir } = require('node:os');
const { fileURLToPath } = require('node:url');

// Never hand arbitrary file types (including shortcuts and scripts) to the OS for execution.
const documents = new Set(['.txt', '.md', '.pdf', '.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif', '.tif', '.tiff']);

function checkPath(value) {
  const rest = value.replace(/^[a-z]:(?=[\\/])/i, '');
  if (!value.trim() || value.length > 4096 || /^[\\/]{2}/.test(value) || /[:<>"|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(rest)
    || rest.split(/[\\/]/).some(part => part !== '.' && part !== '..' &&
      (/[. ]$/.test(part) || /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(part)))) {
    throw new Error('Nur eindeutige lokale Datei- und Ordnerpfade sind erlaubt.');
  }
}

function resolveTarget(target, directory) {
  let value = target;
  if (/^file:/i.test(value)) {
    try {
      const url = new URL(value);
      if (url.host || !/^file:\/{3}[^/\\]/i.test(value)) throw new Error();
      value = fileURLToPath(url);
    } catch { throw new Error('Dieser Dateilink verweist nicht auf einen gültigen lokalen Pfad.'); }
  }
  if (process.platform === 'win32') value = value.replace(/^\/(?=[a-z]:[\\/])/i, '');
  checkPath(value);
  if (/^~[\\/]/.test(value)) value = path.join(homedir(), value.slice(2));
  if (!path.isAbsolute(value) && !directory) throw new Error('Relative Links benötigen ein geöffnetes Projekt.');
  if (process.platform === 'win32' && /^[\\/]/.test(value)) throw new Error('Der Laufwerksbuchstabe fehlt.');
  const absolute = path.resolve(directory || '', value);
  checkPath(absolute);
  return absolute;
}

async function inspect(location) {
  try {
    const resolved = await fs.realpath(location);
    checkPath(resolved);
    const stat = await fs.stat(resolved, { bigint: true });
    if (!stat.isFile() && !stat.isDirectory()) throw new Error();
    const ext = path.extname(resolved).toLowerCase();
    const action = stat.isDirectory() ? 'folder' : ['.html', '.htm'].includes(ext) ? 'html' : documents.has(ext) ? 'file' : 'reveal';
    return { path: resolved, action, dev: stat.dev, ino: stat.ino, modified: stat.mtimeNs };
  } catch { throw new Error('Das lokale Ziel wurde nicht gefunden oder ist nicht zugänglich.'); }
}

async function openLocalLink(target, { directory, confirm, active, shell }) {
  if (typeof target !== 'string' || target.length > 4096) throw new Error('Ungültiger Dateilink.');
  const location = resolveTarget(target, directory);
  const before = await inspect(location);
  if (!active() || !await confirm({ path: before.path, action: before.action }) || !active()) return;
  // Recheck after the dialog: links, files and project context can change while it is open.
  const after = await inspect(location);
  if (!active()) return;
  if (Object.keys(before).some(key => before[key] !== after[key])) throw new Error('Das Linkziel wurde geändert. Bitte erneut prüfen.');
  if (after.action === 'reveal') return shell.showItemInFolder(after.path);
  const error = await shell.openPath(after.path);
  if (error) throw new Error(`Das Ziel konnte nicht geöffnet werden: ${error}`);
}

module.exports = { openLocalLink };
