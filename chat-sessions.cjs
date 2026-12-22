const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function chatManager(packageDir) {
  const { SessionManager } = await import(pathToFileURL(path.join(packageDir, 'dist', 'index.js')).href);
  return SessionManager;
}
function validSessionPath(candidate, directory, realDirectory) {
  if (!candidate || path.extname(candidate).toLowerCase() !== '.jsonl') return undefined;
  try {
    if (!fs.lstatSync(candidate).isFile()) return undefined;
    const absolute = fs.realpathSync(candidate);
    const resolvedDir = realDirectory ?? fs.realpathSync(directory);
    if (path.relative(resolvedDir, path.dirname(absolute)) === '') return absolute;
  } catch { /* Missing or inaccessible files are not offered for loading. */ }
}
const MAX_PATH_CACHE = 2000;
function sameDirectory(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const a = path.resolve(left), b = path.resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
function cacheKey(project, directory, id) {
  return `${project}\0${directory}\0${id}`;
}
function rememberPath(pathCache, project, directory, id, file) {
  if (!pathCache) return;
  const key = cacheKey(project, directory, id);
  pathCache.delete(key);
  pathCache.set(key, file);
  while (pathCache.size > MAX_PATH_CACHE) pathCache.delete(pathCache.keys().next().value);
}
function sessionHeaderMatches(file, project, id) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.allocUnsafe(4096);
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (!bytesRead) return false;
    const slice = buffer.subarray(0, bytesRead);
    const newline = slice.indexOf(10);
    if (newline < 0 && bytesRead === buffer.length) return false;
    const header = JSON.parse((newline >= 0 ? slice.subarray(0, newline) : slice).toString('utf8'));
    return header?.type === 'session' && header.id === id && sameDirectory(header.cwd, project);
  } catch { return false; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}
async function listDesktopChats(manager, project, directory, pathCache) {
  let realDirectory;
  try { realDirectory = fs.realpathSync(directory); }
  catch { return []; }
  return (await manager.list(project, directory)).flatMap(info => {
    const file = validSessionPath(info.path, directory, realDirectory);
    if (!file || typeof info.id !== 'string') return [];
    rememberPath(pathCache, project, directory, info.id, file);
    const preview = info.firstMessage === '(no messages)' ? '' : info.firstMessage.replace(/\s+/g, ' ').trim().slice(0, 180);
    return [{ id: info.id, name: info.name?.slice(0, 200) || '', preview, updated: info.modified.getTime() }];
  });
}
function resolveDesktopChat(manager, project, directory, id, pathCache) {
  if (typeof id !== 'string' || !id || id.length > 128) throw new Error('Unbekannter Chat.');
  if (pathCache) {
    const key = cacheKey(project, directory, id);
    const cached = pathCache.get(key);
    if (cached) {
      const valid = validSessionPath(cached, directory);
      if (valid && sessionHeaderMatches(valid, project, id)) return valid;
      pathCache.delete(key);
    }
  }
  const candidate = validSessionPath(manager.findById(project, id, directory), directory);
  if (!candidate) throw new Error('Der Chat ist in diesem Projekt nicht mehr verfügbar.');
  rememberPath(pathCache, project, directory, id, candidate);
  return candidate;
}
function normalizedChatName(name) {
  if (typeof name !== 'string' || name.length > 200) throw new Error('Der Chatname darf bis zu 200 Zeichen lang sein.');
  return name.replace(/[\r\n]+/g, ' ').trim();
}
module.exports = { chatManager, listDesktopChats, resolveDesktopChat, normalizedChatName };
