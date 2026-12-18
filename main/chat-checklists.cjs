const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const VERSION = 1;
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const ITEM_KEY = /^[a-z0-9:_-]{8,128}$/;
const MAX_PROJECTS = 500;
const MAX_CHATS_PER_PROJECT = 2000;
const MAX_ITEMS_PER_CHAT = 1000;

function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 512 &&
    !CONTROL.test(value) && !Object.hasOwn(Object.prototype, value);
}
function validItemKey(value) {
  return typeof value === 'string' && ITEM_KEY.test(value) && !Object.hasOwn(Object.prototype, value);
}

function loadChatChecklists(file) {
  let content;
  try { content = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return { version: VERSION, projects: {} };
    throw error;
  }
  try {
    const data = JSON.parse(content);
    if (!isRecord(data) || data.version !== VERSION || !isRecord(data.projects)) throw new Error();
    const projectEntries = Object.entries(data.projects);
    if (projectEntries.length > MAX_PROJECTS) throw new Error();
    for (const [projectId, chats] of projectEntries) {
      if (!validId(projectId) || !isRecord(chats)) throw new Error();
      const chatEntries = Object.entries(chats);
      if (chatEntries.length > MAX_CHATS_PER_PROJECT) throw new Error();
      for (const [chatId, items] of chatEntries) {
        if (!validId(chatId) || !isRecord(items)) throw new Error();
        const itemEntries = Object.entries(items);
        if (itemEntries.length > MAX_ITEMS_PER_CHAT) throw new Error();
        for (const [itemKey, checked] of itemEntries) {
          if (!validItemKey(itemKey) || typeof checked !== 'boolean') throw new Error();
        }
      }
    }
    return data;
  } catch {
    throw new Error('Die gespeicherten Aufgabenlisten konnten nicht gelesen werden. Die Datei wurde nicht überschrieben.');
  }
}

function writeChatChecklists(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.chat-checklists-${randomUUID()}.tmp`);
  const fd = fs.openSync(temp, 'wx', 0o600);
  let replaced = false;
  try {
    try { fs.writeFileSync(fd, `${JSON.stringify(data, null, 2)}\n`, 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temp, file);
    replaced = true;
  } finally { if (!replaced) fs.rmSync(temp, { force: true }); }
}

function getChatChecklists(file, projectId, chatId) {
  if (!validId(projectId) || !validId(chatId)) throw new Error('Ungültige Chatkennung.');
  const data = loadChatChecklists(file);
  const items = data.projects[projectId]?.[chatId];
  return items ? { ...items } : {};
}

function setChatChecklistItem(file, projectId, chatId, itemKey, checked) {
  if (!validId(projectId) || !validId(chatId) || !validItemKey(itemKey) || (typeof checked !== 'boolean' && checked !== null)) {
    throw new Error('Ungültiger Aufgabenlisten-Eintrag.');
  }
  const data = loadChatChecklists(file);
  const existingProject = data.projects[projectId];
  if (!existingProject && checked === null) return {};
  if (!existingProject && Object.keys(data.projects).length >= MAX_PROJECTS) {
    throw new Error('Das Speicherlimit für Aufgabenlisten wurde erreicht.');
  }
  const project = existingProject ?? {};
  const existingChat = project[chatId];
  if (!existingChat && checked === null) return {};
  if (!existingChat && Object.keys(project).length >= MAX_CHATS_PER_PROJECT) {
    throw new Error('Das Speicherlimit für Aufgabenlisten in diesem Projekt wurde erreicht.');
  }
  const chat = { ...(existingChat ?? {}) };
  if (checked === null) {
    delete chat[itemKey];
  } else {
    if (!Object.hasOwn(chat, itemKey) && Object.keys(chat).length >= MAX_ITEMS_PER_CHAT) {
      throw new Error('Das Speicherlimit für Aufgabenlisten in diesem Chat wurde erreicht.');
    }
    chat[itemKey] = checked;
  }
  if (Object.keys(chat).length) {
    project[chatId] = chat;
    data.projects[projectId] = project;
  } else {
    delete project[chatId];
    if (Object.keys(project).length) data.projects[projectId] = project;
    else delete data.projects[projectId];
  }
  writeChatChecklists(file, data);
  return { ...chat };
}

function removeChatChecklists(file, projectId, chatId) {
  if (!validId(projectId) || !validId(chatId)) throw new Error('Ungültige Chatkennung.');
  const data = loadChatChecklists(file);
  const project = data.projects[projectId];
  if (!project || !Object.hasOwn(project, chatId)) return;
  delete project[chatId];
  if (!Object.keys(project).length) delete data.projects[projectId];
  writeChatChecklists(file, data);
}

module.exports = {
  VERSION,
  MAX_PROJECTS,
  MAX_CHATS_PER_PROJECT,
  MAX_ITEMS_PER_CHAT,
  loadChatChecklists,
  getChatChecklists,
  setChatChecklistItem,
  removeChatChecklists,
};
