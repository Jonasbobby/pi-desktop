const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const VERSION = 1;
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const emptyProject = () => ({ chats: {}, groups: [] });

function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
    !CONTROL.test(value) && !Object.hasOwn(Object.prototype, value);
}

function loadChatOrganization(file) {
  let content;
  try { content = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return { version: VERSION, projects: {} };
    throw error;
  }
  try {
    const data = JSON.parse(content);
    if (!isRecord(data) || data.version !== VERSION || !isRecord(data.projects)) throw new Error();
    for (const [projectId, project] of Object.entries(data.projects)) {
      if (!validId(projectId) || !isRecord(project) || !isRecord(project.chats) || !Array.isArray(project.groups)) throw new Error();
      for (const name of project.groups) {
        if (typeof name !== 'string' || !name || name.length > 60 || CONTROL.test(name)) throw new Error();
      }
      for (const [id, entry] of Object.entries(project.chats)) {
        if (!validId(id) || !isRecord(entry) || (entry.pinned !== undefined && typeof entry.pinned !== 'boolean') ||
            (entry.group !== undefined && entry.group !== null && (typeof entry.group !== 'string' || !entry.group || entry.group.length > 60 || CONTROL.test(entry.group))) ||
            (entry.title !== undefined && entry.title !== null && (typeof entry.title !== 'string' || !entry.title.trim() || CONTROL.test(entry.title) || entry.title.trim().length > 120))) throw new Error();
      }
    }
    return data;
  } catch { throw new Error('Die gespeicherte Chatordnung konnte nicht gelesen werden. Die Datei wurde nicht überschrieben.'); }
}

function writeChatOrganization(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.chat-organization-${randomUUID()}.tmp`);
  const fd = fs.openSync(temp, 'wx', 0o600);
  let replaced = false;
  try {
    try { fs.writeFileSync(fd, `${JSON.stringify(data, null, 2)}\n`, 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temp, file);
    replaced = true;
  } finally { if (!replaced) fs.rmSync(temp, { force: true }); }
}

function cleanText(value, message, max) {
  if (value === null) return null;
  if (typeof value !== 'string' || CONTROL.test(value) || !value.trim() || value.trim().length > max) throw new Error(message);
  return value.trim();
}

function getChatOrganization(file, projectId) {
  if (!validId(projectId)) throw new Error('Ungültige Projektkennung.');
  return loadChatOrganization(file).projects[projectId] ?? emptyProject();
}

function setChatOrganization(file, projectId, chatId, patch) {
  if (!validId(projectId) || !validId(chatId) || !isRecord(patch)) throw new Error('Ungültige Chatordnung.');
  const data = loadChatOrganization(file);
  const project = data.projects[projectId] ?? emptyProject();
  data.projects[projectId] = project;
  const entry = { ...(project.chats[chatId] ?? {}) };
  if (Object.hasOwn(patch, 'pinned')) {
    if (typeof patch.pinned !== 'boolean') throw new Error('Ungültige Chatordnung.');
    if (patch.pinned) entry.pinned = true; else delete entry.pinned;
  }
  if (Object.hasOwn(patch, 'group')) {
    const group = patch.group === null ? null : cleanText(patch.group, 'Gib der Gruppe einen Namen mit 1 bis 60 Zeichen.', 60);
    if (group) {
      entry.group = group;
      if (!project.groups.includes(group)) project.groups.push(group);
    } else delete entry.group;
  }
  if (Object.hasOwn(patch, 'title')) {
    const title = patch.title === null ? null : cleanText(patch.title, 'Gib dem Chat einen eigenen Titel mit bis zu 120 Zeichen.', 120);
    if (title) entry.title = title; else delete entry.title;
  }
  if (Object.keys(entry).length) project.chats[chatId] = entry;
  else delete project.chats[chatId];
  writeChatOrganization(file, data);
  return project;
}

function removeChatOrganization(file, projectId, chatId) {
  if (!validId(projectId) || !validId(chatId)) throw new Error('Ungültige Chatordnung.');
  const data = loadChatOrganization(file);
  const project = data.projects[projectId];
  if (!project || !Object.hasOwn(project.chats, chatId)) return;
  delete project.chats[chatId];
  writeChatOrganization(file, data);
}

module.exports = { getChatOrganization, loadChatOrganization, removeChatOrganization, setChatOrganization };
