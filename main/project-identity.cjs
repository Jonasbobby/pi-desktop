const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const sessionKeyFor = value => createHash('sha256').update(value.toLowerCase()).digest('hex');
const generalPath = 'pi-desktop:general';
const generalIdentity = { projectId: generalPath, legacyProjectPath: generalPath, sessionKey: sessionKeyFor(generalPath) };
const pathKey = value => process.platform === 'win32' ? value.toLowerCase() : value;

function projectIdentityFor(userData, directory, { general = false, recent = [] } = {}) {
  if (general) return generalIdentity;
  const file = path.join(userData, 'project-identities.json');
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
          typeof item.sessionKey !== 'string' || !/^[a-f0-9]{64}$/.test(item.sessionKey) || item.sessionKey === generalIdentity.sessionKey) ||
          new Set(entries.map(item => pathKey(item.directory))).size !== entries.length ||
          new Set(entries.map(item => item.projectId)).size !== entries.length ||
          new Set(entries.map(item => item.sessionKey)).size !== entries.length) throw new Error();
    } catch { throw new Error('Die gespeicherten Projektzuordnungen konnten nicht gelesen werden. Sie wurden nicht überschrieben.'); }
  }
  const existing = entries.find(item => pathKey(item.directory) === pathKey(directory));
  if (existing) return existing;
  const projectId = randomUUID();
  const legacySessionKey = sessionKeyFor(directory);
  const sessionKey = entries.some(item => item.sessionKey === legacySessionKey) ? sessionKeyFor(projectId) : legacySessionKey;
  const legacyProjectPath = recent.find(item => pathKey(item) === pathKey(directory)) ?? directory;
  const identity = { projectId, directory, legacyProjectPath, sessionKey };
  // Only write the additional mapping; old session directories and projects.json remain readable by earlier versions.
  const temporary = `${file}.${randomUUID()}.tmp`;
  fs.mkdirSync(userData, { recursive: true });
  try {
    fs.writeFileSync(temporary, JSON.stringify({ version: 1, projects: [...entries, identity] }, null, 2), { flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
  return identity;
}

module.exports = { projectIdentityFor };
