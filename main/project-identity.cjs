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
const validSessionKey = key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key) && key !== generalIdentity.sessionKey;
const absolutePath = directory => typeof directory === 'string' && path.isAbsolute(directory);
const pathMatches = (a, b) => pathKey(a) === pathKey(b);

function writeProjects(userData, entries, beforePublish) {
  const file = registryFile(userData), temporary = `${file}.${randomUUID()}.tmp`;
  fs.mkdirSync(userData, { recursive: true });
  try {
    // Older builds don't know about retired stores; prevent them from reusing one at its old path.
    const version = entries.some(item => item.previousLocations?.length || item.legacyProjectPath === null) ? 2 : 1;
    fs.writeFileSync(temporary, JSON.stringify({ version, projects: entries }, null, 2), { flag: 'wx', flush: true });
    beforePublish?.();
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

function readProjects(userData) {
  const file = registryFile(userData);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  let entries = [];
  if (raw !== undefined) {
    try {
      const data = JSON.parse(raw);
      if (![1, 2].includes(data.version) || !Array.isArray(data.projects)) throw new Error();
      entries = data.projects;
      if (entries.some(item => !item || typeof item.projectId !== 'string' || !/^[a-f0-9-]{36}$/.test(item.projectId) ||
          !absolutePath(item.directory) || (item.legacyProjectPath !== null && !absolutePath(item.legacyProjectPath)) ||
          !validSessionKey(item.sessionKey) ||
          (item.folderId !== undefined && (typeof item.folderId !== 'string' || !folderIdPattern.test(item.folderId))) ||
          (item.previousLocations !== undefined && (!Array.isArray(item.previousLocations) ||
            item.previousLocations.some(previous => !previous || !absolutePath(previous.directory) || !validSessionKey(previous.sessionKey))))) ||
          new Set(entries.map(item => pathKey(item.directory))).size !== entries.length ||
          new Set(entries.map(item => item.projectId)).size !== entries.length) throw new Error();
      const keys = entries.flatMap(item => [item.sessionKey, ...(item.previousLocations || []).map(previous => previous.sessionKey)]);
      if (new Set(keys).size !== keys.length) throw new Error();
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

class ProjectMovedError extends Error {
  constructor(identity, destination) {
    super(`Projektordner verschoben: ${destination}\nÖffne das Projekt erneut, um die Übernahme am neuen Pfad zu prüfen.`);
    this.move = { identity, destination };
  }
}
class ProjectUnavailableError extends Error {
  constructor(identity) {
    super('Der Projektordner fehlt oder wurde ersetzt. Alte Chats werden dort nicht geöffnet.');
    this.identity = identity;
  }
}
function movedProjectError(identity, destination) {
  return destination ? new ProjectMovedError(identity, destination) : new ProjectUnavailableError(identity);
}

function assertProjectLocation(identity, recent = []) {
  if (!identity?.directory) return;
  const current = folderAt(identity.directory);
  if (current.exists && (!identity.folderId || current.folderId === identity.folderId)) return;
  throw movedProjectError(identity, findMovedFolder(identity, recent));
}

function recentProjectPaths(userData, recent) {
  const entries = readProjects(userData);
  const active = new Map(entries.map(item => [pathKey(item.directory), item.directory]));
  const former = new Map();
  for (const item of entries) {
    for (const previous of item.previousLocations || []) {
      const key = pathKey(previous.directory);
      former.set(key, !former.has(key) || former.get(key) === item.directory ? item.directory : null);
    }
  }
  return [...new Set(recent.map(item => active.get(pathKey(item)) ?? (former.has(pathKey(item)) ? former.get(pathKey(item)) : item)).filter(Boolean))];
}

function startupProject(userData, recent) {
  const entries = readProjects(userData);
  return recent.find(item => item === generalPath || entries.some(entry => pathMatches(entry.directory, item)) || fs.existsSync(item));
}

function manualMoveFor(userData, directory) {
  return readProjects(userData).find(item => pathMatches(item.directory, directory));
}

function listedProjectIdentities(userData, recent) {
  const paths = new Set(recent.filter(absolutePath).map(pathKey));
  return [generalIdentity, ...readProjects(userData).filter(item => paths.has(pathKey(item.directory)))];
}

function projectIdentities(userData) {
  return [generalIdentity, ...readProjects(userData)];
}

function projectIdentityById(userData, projectId) {
  return projectIdentities(userData).find(item => item.projectId === projectId);
}

class ProjectMoveOldPathBlockedError extends Error {
  constructor(move) {
    super('Der alte Projektpfad ist noch belegt oder nicht prüfbar. Die Chats wurden nicht übernommen.');
    this.move = move;
  }
}

function canonicalFolderId(directory) {
  if (!absolutePath(directory)) return;
  try {
    if (pathMatches(fs.realpathSync(directory), directory)) return folderAt(directory).folderId;
  } catch { /* Missing or inaccessible. */ }
}

function assertNoUnclaimedLegacyStore(userData, destination, entries) {
  const key = sessionKeyFor(destination);
  // An already tracked store (including a retired backup) is not imported by the move.
  // A retired path alone isn't enough: its retired store may have used a different key.
  if (entries.some(item => item.sessionKey === key || item.previousLocations?.some(previous => previous.sessionKey === key))) return;
  const store = path.join(userData, 'sessions', key);
  let stat;
  try { stat = fs.lstatSync(store); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!stat.isDirectory() || fs.readdirSync(store).some(file => /\.jsonl$/i.test(file))) {
    throw new Error('Am neuen Pfad gibt es einen nicht zugeordneten alten Chat-Speicher. Wähle einen anderen Ordner. Die Chats wurden nicht übernommen.');
  }
}

function oldPathIsMissing(directory) {
  try { fs.lstatSync(directory); return false; }
  catch (error) {
    if (error.code === 'ENOENT') return true;
    if (['EACCES', 'EPERM', 'ENOTDIR', 'ELOOP'].includes(error.code)) return false;
    throw error;
  }
}

function prepareProjectMove(userData, move, options) {
  const prepared = { ...move, destinationFolderId: canonicalFolderId(move.destination) };
  verifiedMove(userData, prepared, options);
  return prepared;
}

function verifiedMove(userData, move, { manual = false } = {}) {
  const { identity: expected, destination, destinationFolderId } = move;
  const entries = readProjects(userData);
  const identity = entries.find(item => item.projectId === expected.projectId);
  if (!identity || !pathMatches(identity.directory, expected.directory) || identity.sessionKey !== expected.sessionKey ||
      identity.folderId !== expected.folderId) {
    throw new Error('Die Projektzuordnung hat sich geändert. Öffne das Projekt erneut.');
  }
  if (!destinationFolderId || canonicalFolderId(destination) !== destinationFolderId) {
    throw new Error('Der neue Ordner ist nicht mehr verfügbar, wurde ersetzt oder lässt sich nicht eindeutig prüfen. Die Chats wurden nicht übernommen.');
  }
  if (pathMatches(destination, identity.directory) ||
      entries.some(item => item !== identity && (pathMatches(item.directory, destination) || item.folderId === destinationFolderId)) ||
      (!manual && destinationFolderId !== identity.folderId)) {
    throw new Error(manual
      ? 'Der gewählte Ordner gehört bereits zu einem anderen Projekt oder lässt sich nicht eindeutig zuordnen. Die Chats wurden nicht übernommen.'
      : 'Der neue Ordner lässt sich nicht mehr eindeutig zuordnen. Die Chats wurden nicht übernommen.');
  }
  assertNoUnclaimedLegacyStore(userData, destination, entries);
  if (!manual && !oldPathIsMissing(identity.directory)) throw new ProjectMoveOldPathBlockedError(move);
  return { entries, identity };
}

function commitProjectMove(userData, move, sessionKey, verifyOriginals, manual = false) {
  const { entries, identity } = verifiedMove(userData, move, { manual });
  if (!validSessionKey(sessionKey) || entries.some(item => item.sessionKey === sessionKey ||
      item.previousLocations?.some(previous => previous.sessionKey === sessionKey))) throw new Error('Ungültiger Sitzungsordner für den Projektumzug.');
  const previous = { directory: identity.directory, sessionKey: identity.sessionKey };
  const updated = { ...identity, directory: move.destination, sessionKey, folderId: move.destinationFolderId,
    previousLocations: [...(identity.previousLocations || []), previous] };
  writeProjects(userData, entries.map(item => item === identity ? updated : item), () => {
    verifyOriginals();
    verifiedMove(userData, move, { manual });
  });
  return updated;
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
  if (existing && !pathMatches(existing.directory, directory)) throw movedProjectError(existing, directory);
  if (existing) assertProjectLocation(existing, recent);
  if (existing?.folderId || (existing && !folder.folderId)) return existing;
  const moved = folder.folderId && entries.find(item => item !== existing && item.folderId === folder.folderId);
  if (moved) throw movedProjectError(moved, directory);
  const projectId = existing?.projectId ?? randomUUID();
  const legacySessionKey = sessionKeyFor(directory);
  const archived = entries.flatMap(item => item.previousLocations || []);
  const reusedPath = archived.some(previous => pathMatches(previous.directory, directory));
  const keyTaken = entries.some(item => item.sessionKey === legacySessionKey) || archived.some(previous => previous.sessionKey === legacySessionKey);
  const sessionKey = existing?.sessionKey ?? (reusedPath || keyTaken ? sessionKeyFor(projectId) : legacySessionKey);
  const legacyProjectPath = existing ? existing.legacyProjectPath
    : reusedPath ? null : (recent.find(item => pathMatches(item, directory)) ?? directory);
  const identity = { ...existing, projectId, directory, legacyProjectPath, sessionKey, folderId: folder.folderId };
  writeProjects(userData, existing ? entries.map(item => item === existing ? identity : item) : [...entries, identity]);
  return identity;
}

module.exports = { assertProjectLocation, commitProjectMove, listedProjectIdentities, manualMoveFor, projectIdentities, projectIdentityById, prepareProjectMove, projectIdentityFor, ProjectMovedError, ProjectMoveOldPathBlockedError, ProjectUnavailableError, recentProjectPaths, startupProject, verifiedMove };
