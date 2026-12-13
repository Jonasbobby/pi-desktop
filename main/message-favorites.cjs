const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const VERSION = 1;
const MAX_FAVORITES = 5000;
const CONTROL = /[\p{Cc}\u2028\u2029]/u;
const CHECKSUM = /^[a-f0-9]{64}$/;

function isRecord(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validId(value, max = 512) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !CONTROL.test(value);
}

function validText(value, max, allowEmpty = false) {
  return typeof value === 'string' && value.length <= max && (allowEmpty || value.trim().length > 0) && !CONTROL.test(value);
}

function validTimestamp(value) {
  return value === null || (Number.isFinite(value) && value >= 0 && value <= 8640000000000000);
}

function loadMessageFavorites(file) {
  let content;
  try { content = fs.readFileSync(file, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return { version: VERSION, favorites: [] };
    throw error;
  }
  try {
    const data = JSON.parse(content);
    if (!isRecord(data) || data.version !== VERSION || !Array.isArray(data.favorites) || data.favorites.length > MAX_FAVORITES) throw new Error();
    const keys = new Set();
    for (const favorite of data.favorites) {
      if (!isRecord(favorite) || !validId(favorite.projectId) || !validId(favorite.chatId, 128) ||
          !validId(favorite.entryId, 512) || typeof favorite.checksum !== 'string' || !CHECKSUM.test(favorite.checksum) ||
          !validText(favorite.preview, 300) || !validText(favorite.projectLabel, 200) || !validText(favorite.chatName, 200) ||
          !validText(favorite.model, 256, true) || !validText(favorite.provider, 256, true) ||
          !validTimestamp(favorite.timestamp) ||
          !Number.isFinite(favorite.createdAt)) throw new Error();
      const key = `${favorite.projectId}\u0000${favorite.chatId}\u0000${favorite.entryId}`;
      if (keys.has(key)) throw new Error();
      keys.add(key);
    }
    return data;
  } catch { throw new Error('Die gespeicherten Nachrichtenfavoriten konnten nicht gelesen werden. Die Datei wurde nicht überschrieben.'); }
}

function writeMessageFavorites(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.message-favorites-${randomUUID()}.tmp`);
  const fd = fs.openSync(temp, 'wx', 0o600);
  let replaced = false;
  try {
    try { fs.writeFileSync(fd, `${JSON.stringify(data, null, 2)}\n`, 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temp, file);
    replaced = true;
  } finally { if (!replaced) fs.rmSync(temp, { force: true }); }
}

const favoriteKey = favorite => `${favorite.projectId}\u0000${favorite.chatId}\u0000${favorite.entryId}`;

function getMessageFavorites(file) {
  return loadMessageFavorites(file).favorites.map(favorite => ({ ...favorite }));
}

function normalizeFavorite(favorite) {
  if (!isRecord(favorite) || !validId(favorite.projectId) || !validId(favorite.chatId, 128) ||
      !validId(favorite.entryId, 512) || typeof favorite.checksum !== 'string' || !CHECKSUM.test(favorite.checksum) ||
      !validText(favorite.preview, 300) || !validText(favorite.projectLabel, 200) || !validText(favorite.chatName, 200) ||
      !validText(favorite.model, 256, true) || !validText(favorite.provider, 256, true) ||
      !validTimestamp(favorite.timestamp)) {
    throw new Error('Ungültiger Nachrichtenfavorit.');
  }
  return {
    projectId: favorite.projectId, chatId: favorite.chatId, entryId: favorite.entryId,
    checksum: favorite.checksum, preview: favorite.preview, projectLabel: favorite.projectLabel,
    chatName: favorite.chatName, model: favorite.model, provider: favorite.provider,
    timestamp: favorite.timestamp, createdAt: Number.isFinite(favorite.createdAt) ? favorite.createdAt : Date.now(),
  };
}

function saveMessageFavorite(file, favorite) {
  const record = normalizeFavorite(favorite);
  const data = loadMessageFavorites(file);
  const index = data.favorites.findIndex(item => favoriteKey(item) === favoriteKey(record));
  if (index === -1 && data.favorites.length >= MAX_FAVORITES) throw new Error('Es können bis zu 5.000 Nachrichtenfavoriten gespeichert werden.');
  if (index === -1) data.favorites.push(record);
  else data.favorites[index] = record;
  data.favorites.sort((a, b) => b.createdAt - a.createdAt);
  writeMessageFavorites(file, data);
  return { ...record };
}

function findMessageFavorite(file, projectId, chatId, entryId) {
  return getMessageFavorites(file).find(favorite =>
    favorite.projectId === projectId && favorite.chatId === chatId && favorite.entryId === entryId);
}

function removeMessageFavorite(file, projectId, chatId, entryId) {
  if (!validId(projectId) || !validId(chatId, 128) || !validId(entryId, 512)) throw new Error('Ungültiger Nachrichtenfavorit.');
  const data = loadMessageFavorites(file);
  const before = data.favorites.length;
  data.favorites = data.favorites.filter(favorite => favoriteKey(favorite) !== `${projectId}\u0000${chatId}\u0000${entryId}`);
  if (data.favorites.length !== before) writeMessageFavorites(file, data);
  return data.favorites.length !== before;
}

function removeMessageFavoritesForChat(file, projectId, chatId) {
  if (!validId(projectId) || !validId(chatId, 128)) return false;
  const data = loadMessageFavorites(file);
  const before = data.favorites.length;
  data.favorites = data.favorites.filter(favorite => !(favorite.projectId === projectId && favorite.chatId === chatId));
  if (data.favorites.length !== before) writeMessageFavorites(file, data);
  return data.favorites.length !== before;
}

module.exports = { getMessageFavorites, loadMessageFavorites, findMessageFavorite,
  removeMessageFavorite, removeMessageFavoritesForChat, saveMessageFavorite };
