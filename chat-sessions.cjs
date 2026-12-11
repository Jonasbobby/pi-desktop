const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function chatManager(packageDir) {
  const { SessionManager } = await import(pathToFileURL(path.join(packageDir, 'dist', 'index.js')).href);
  return SessionManager;
}
function validSessionPath(candidate, directory) {
  if (!candidate || path.extname(candidate).toLowerCase() !== '.jsonl') return undefined;
  try {
    if (!fs.lstatSync(candidate).isFile()) return undefined;
    const absolute = fs.realpathSync(candidate);
    if (path.relative(fs.realpathSync(directory), path.dirname(absolute)) === '') return absolute;
  } catch { /* Missing or inaccessible files are not offered for loading. */ }
}
async function listDesktopChats(manager, project, directory) {
  return (await manager.list(project, directory)).flatMap(info => {
    if (!validSessionPath(info.path, directory) || typeof info.id !== 'string') return [];
    const preview = info.firstMessage === '(no messages)' ? '' : info.firstMessage.replace(/\s+/g, ' ').trim().slice(0, 180);
    return [{ id: info.id, name: info.name?.slice(0, 200) || '', preview, updated: info.modified.getTime() }];
  });
}
function resolveDesktopChat(manager, project, directory, id) {
  if (typeof id !== 'string' || !id || id.length > 128) throw new Error('Unbekannter Chat.');
  const candidate = validSessionPath(manager.findById(project, id, directory), directory);
  if (!candidate) throw new Error('Der Chat ist in diesem Projekt nicht mehr verfügbar.');
  return candidate;
}
function normalizedChatName(name) {
  if (typeof name !== 'string' || name.length > 200) throw new Error('Der Chatname darf bis zu 200 Zeichen lang sein.');
  return name.replace(/[\r\n]+/g, ' ').trim();
}
module.exports = { chatManager, listDesktopChats, resolveDesktopChat, normalizedChatName };
