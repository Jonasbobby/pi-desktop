const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { folderFingerprint } = require('./project-cwd.cjs');

const sessionKeyFor = value => createHash('sha256').update(value.toLowerCase()).digest('hex');
const generalPath = 'pi-desktop:general';
const generalIdentity = { projectId: generalPath, legacyProjectPath: generalPath, sessionKey: sessionKeyFor(generalPath) };
const pathKey = value => process.platform === 'win32' ? value.toLowerCase() : value;

const registryFile = userData => path.join(userData, 'project-identities.json');
const folderIdPattern = /^\d+:\d+:\d+$/;

function readProjects(userData) {
  const file = registryFile(userData);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let entries = [];
  if (raw !== undefined) {
    try {
      const data = JSON.parse(raw);
      if (data.version !== 1 || !Array.isArray(data.projects)) throw new Error();
      entries = data.projects;
      if (entries.some(item => !item || typeof item.projectId !== 'string' || !/^[a-f0-9-]{36}$/.test(item.projectId) ||
          typeof item.directory !== 'string' || !path.isAbsolute(item.directory) ||
          typeof item.legacyProjectPath !== 'string' || !path.isAbsolute(item.legacyProjectPath) ||
          typeof item.sessionKey !== 'string' || !/^[a-f0-9]{64}$/.test(item.sessionKey) || item.sessionKey === generalIdentity.sessionKey ||
          (item.folderId !== undefined && (typeof item.folderId !== 'string' || !folderIdPattern.test(item.folderId)))) ||
          new Set(entries.map(item => pathKey(item.directory))).size !== entries.length ||
          new Set(entries.map(item => item.projectId)).size !== entries.length ||
          new Set(entries.map(item => item.sessionKey)).size !== entries.length) throw new Error();
    } catch { throw new Error('Die gespeicherten Projektzuordnungen konnten nicht gelesen werden. Sie wurden nicht überschrieben.'); }
  }
  return entries;
}

function folderAt(directory) {
  try {
    const stats = fs.lstatSync(directory, { bigint: true });
    if (!stats.isDirectory()) return {};
    // UNC paths are not used for move detection.
    const folderId = directory.startsWith('\\\\') ? undefined : folderFingerprint(stats);
    return { exists: true, folderId };
  } catch { return {}; }
}

function findMovedFolder(identity, recent) {
  if (!identity.folderId) return;
  const known = recent.filter(item => path.isAbsolute(item)).slice(0, 12);
  const parents = new Set([identity.directory, ...known].map(item => path.dirname(item)));
  const checked = new Set([pathKey(identity.directory)]);
  let found, remaining = 256;
  const check = candidate => {
    if (checked.has(pathKey(candidate)) || candidate.startsWith('\\\\')) return;
    checked.add(pathKey(candidate));
    if (folderAt(candidate).folderId !== identity.folderId) return;
    // Avoid reporting a path reached through a junction in a parent directory.
    let canonical;
    try { canonical = fs.realpathSync(candidate); } catch { return; }
    if (pathKey(canonical) !== pathKey(candidate)) return;
    if (found && pathKey(found) !== pathKey(canonical)) return false;
    found = canonical;
  };
  for (const candidate of known) if (check(candidate) === false) return;
  for (const parent of parents) {
    if (remaining === 0) break;
    if (parent.startsWith('\\\\')) continue;
    let handle;
    try {
      if (pathKey(fs.realpathSync(parent)) !== pathKey(parent)) continue;
      handle = fs.opendirSync(parent);
      while (remaining > 0) {
        const item = handle.readSync();
        if (!item) break;
        remaining--;
        if (item.isDirectory() && check(path.join(parent, item.name)) === false) return;
      }
    } catch { /* Missing or inaccessible known parent. */ }
    finally { handle?.closeSync(); }
  }
  return found;
}

function movedProjectError(destination) {
  return new Error(destination
    ? `Projektordner verschoben: ${destination}\nAlte Chats bleiben gesperrt, bis Pi sie sicher am neuen Pfad öffnen kann.`
    : 'Der Projektordner fehlt oder wurde ersetzt. Alte Chats werden dort nicht geöffnet.');
}

function assertProjectLocation(identity, recent = []) {
  if (!identity?.directory) return;
  const current = folderAt(identity.directory);
  if (current.exists && (!identity.folderId || current.folderId === identity.folderId)) return;
  throw movedProjectError(findMovedFolder(identity, recent));
}

function startupProject(userData, recent) {
  const entries = readProjects(userData);
  return recent.find(item => item === generalPath || entries.some(entry => pathKey(entry.directory) === pathKey(item)) || fs.existsSync(item));
}

function projectIdentityFor(userData, location, { general = false, recent = [] } = {}) {
  if (general) return generalIdentity;
  const entries = readProjects(userData);
  const requested = path.resolve(location);
  const atRequestedPath = entries.find(item => pathKey(item.directory) === pathKey(requested));
  if (atRequestedPath) assertProjectLocation(atRequestedPath, recent);
  const directory = fs.realpathSync(requested);
  const folder = folderAt(directory);
  if (!folder.exists) throw new Error('Bitte einen Ordner auswählen.');
  const existing = atRequestedPath ?? entries.find(item => pathKey(item.directory) === pathKey(directory));
  if (existing && pathKey(existing.directory) !== pathKey(directory)) throw movedProjectError(directory);
  if (existing) assertProjectLocation(existing, recent);
  if (existing?.folderId || (existing && !folder.folderId)) return existing;
  if (folder.folderId && entries.some(item => item.projectId !== existing?.projectId && item.folderId === folder.folderId)) {
    throw movedProjectError(directory);
  }
  const projectId = existing?.projectId ?? randomUUID();
  const legacySessionKey = sessionKeyFor(directory);
  const sessionKey = existing?.sessionKey ?? (entries.some(item => item.sessionKey === legacySessionKey) ? sessionKeyFor(projectId) : legacySessionKey);
  const legacyProjectPath = existing?.legacyProjectPath ?? recent.find(item => pathKey(item) === pathKey(directory)) ?? directory;
  const identity = { projectId, directory, legacyProjectPath, sessionKey, folderId: folder.folderId };
  const updated = existing ? entries.map(item => item === existing ? identity : item) : [...entries, identity];
  const file = registryFile(userData);
  // Only write the additional mapping; old session directories and projects.json remain readable by earlier versions.
  const temporary = `${file}.${randomUUID()}.tmp`;
  fs.mkdirSync(userData, { recursive: true });
  try {
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, projects: updated }, null, 2), { flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
  return identity;
}

module.exports = { assertProjectLocation, projectIdentityFor, startupProject };
