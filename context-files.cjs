const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const maxBytes = 2 * 1024 * 1024;
const isAgentsFile = name => /^AGENTS(?:\.override)?\.md$/i.test(path.basename(name));
const digest = value => createHash('sha256').update(value).digest('hex');
function contextScope(file, project, globalDirectories) {
  if ([file.name, file.target].some(name => globalDirectories.some(directory => !path.relative(directory, path.dirname(name))))) return 'global';
  const relative = path.relative(path.dirname(file.target), project);
  if (!relative) return 'project';
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..' ? 'parent' : 'external';
}
function contextFiles(paths, project, globalDirectory) {
  const files = new Map(), seen = new Set(), globalDirectories = [];
  if (globalDirectory) {
    globalDirectories.push(globalDirectory);
    try { globalDirectories.push(fs.realpathSync(globalDirectory)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const name of paths) {
    if (typeof name !== 'string' || !path.isAbsolute(name) || !isAgentsFile(name)) continue;
    try {
      const target = fs.realpathSync(name);
      if (seen.has(target) || !fs.statSync(target).isFile()) continue;
      seen.add(target);
      const file = { name, target };
      if (project && globalDirectory) file.scope = contextScope(file, project, globalDirectories);
      files.set(randomUUID(), file);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return files;
}
function readContextPath(target) {
  const stat = fs.statSync(target);
  if (!stat.isFile() || stat.size > maxBytes) throw new Error('Die Datei ist keine Textdatei oder größer als 2 MB.');
  const bytes = fs.readFileSync(target);
  if (bytes.length > maxBytes) throw new Error('Die Datei ist größer als 2 MB.');
  const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const revision = digest(bytes);
  return { content: content.replace(/^\uFEFF/, ''), revision, bom: content.startsWith('\uFEFF'), mode: stat.mode };
}
function readContext(file) {
  if (!file || fs.realpathSync(file.name) !== file.target) throw new Error('Die Datei hat sich geändert. Öffne die Liste erneut.');
  return readContextPath(file.target);
}
function validateContextText(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > maxBytes) throw new Error('Ungültiger Dateitext oder größer als 2 MB.');
}
function saveContext(file, revision, text) {
  if (!file) throw new Error('Die Datei hat sich geändert. Öffne die Liste erneut.');
  if (file.scope !== 'project' && file.scope !== 'global') throw new Error('Diese Anweisungsdatei ist hier schreibgeschützt.');
  validateContextText(text);
  const current = readContext(file);
  if (current.revision !== revision) throw new Error('Die Datei wurde außerhalb der App geändert. Dein Entwurf wurde nicht gespeichert.');
  const normalized = text.replace(/\r\n?/g, '\n');
  const next = current.content.includes('\r\n') ? normalized.replace(/\n/g, '\r\n') : normalized;
  if (next === current.content) return { changed: false, revision };
  const bytes = Buffer.from((current.bom ? '\uFEFF' : '') + next, 'utf8');
  if (bytes.length > maxBytes) throw new Error('Die Datei ist größer als 2 MB.');
  const pending = path.join(path.dirname(file.target), `.pi-desktop-${randomUUID()}.tmp`);
  let created = false;
  try {
    const fd = fs.openSync(pending, 'wx', current.mode & 0o777);
    created = true;
    try { fs.writeFileSync(fd, bytes); } finally { fs.closeSync(fd); }
    if (readContext(file).revision !== revision) throw new Error('Die Datei wurde außerhalb der App geändert. Dein Entwurf wurde nicht gespeichert.');
    fs.renameSync(pending, file.target);
  } finally { if (created) fs.rmSync(pending, { force: true }); }
  return { changed: true, revision: digest(bytes) };
}
function projectContextDraft(project) {
  const names = fs.readdirSync(project);
  if (names.some(isAgentsFile)) return null;
  const fallback = names.find(name => /^CLAUDE\.md$/i.test(name) && fs.statSync(path.join(project, name), { throwIfNoEntry: false })?.isFile());
  return { name: path.join(project, 'AGENTS.md'), fallback };
}
function createProjectContext(project, text) {
  validateContextText(text);
  if (fs.realpathSync(project) !== project) throw new Error('Der Projektordner hat sich geändert. Öffne das Projekt erneut.');
  const draft = projectContextDraft(project);
  const exists = 'Im Projekt gibt es bereits eine AGENTS.md oder AGENTS.override.md. Öffne die Anweisungen erneut.';
  if (!draft) throw new Error(exists);
  const bytes = Buffer.from(text.replace(/\r\n?/g, '\n'), 'utf8');
  try { fs.writeFileSync(draft.name, bytes, { flag: 'wx' }); }
  catch (error) { if (error.code === 'EEXIST') throw new Error(exists); throw error; }
  return { name: draft.name, target: fs.realpathSync(draft.name), revision: digest(bytes) };
}
function createGlobalContext(directory, text) {
  validateContextText(text);
  const name = path.join(directory, 'AGENTS.md');
  const bytes = Buffer.from(text.replace(/\r\n?/g, '\n'), 'utf8');
  fs.mkdirSync(directory, { recursive: true });
  try { fs.writeFileSync(name, bytes, { flag: 'wx' }); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Es gibt bereits eine globale AGENTS.md. Öffne die Anweisungen erneut.');
    throw error;
  }
  return { name, target: fs.realpathSync(name), scope: 'global', revision: digest(bytes) };
}
module.exports = { contextFiles, readContext, readContextPath, saveContext, projectContextDraft, createProjectContext, createGlobalContext };
