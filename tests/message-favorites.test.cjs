const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  getMessageFavorites, findMessageFavorite, removeMessageFavorite,
  removeMessageFavoritesForChat, saveMessageFavorite,
} = require('../main/message-favorites.cjs');

const checksum = 'a'.repeat(64);
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-message-favorites-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'favorites.json');
}
function favorite(overrides = {}) {
  return {
    projectId: 'project-a', chatId: 'chat-1', entryId: 'entry-1', checksum,
    preview: 'Gespeicherte Antwort', projectLabel: 'Projekt A', chatName: 'Testchat',
    model: 'test-model', provider: 'test-provider', timestamp: 1700000000000, createdAt: 1700000001000,
    ...overrides,
  };
}

test('stores references newest first and finds and removes only the star', t => {
  const file = fixture(t);
  assert.deepEqual(getMessageFavorites(file), []);
  const first = saveMessageFavorite(file, favorite());
  assert.deepEqual(first, favorite());
  saveMessageFavorite(file, favorite({ chatId: 'chat-2', entryId: 'entry-2', createdAt: 1700000002000 }));
  assert.deepEqual(getMessageFavorites(file).map(item => item.chatId), ['chat-2', 'chat-1']);
  assert.equal(findMessageFavorite(file, 'project-a', 'chat-1', 'entry-1').preview, 'Gespeicherte Antwort');
  assert.equal(removeMessageFavorite(file, 'project-a', 'chat-1', 'entry-1'), true);
  assert.equal(removeMessageFavorite(file, 'project-a', 'chat-1', 'entry-1'), false);
  assert.deepEqual(getMessageFavorites(file).map(item => item.chatId), ['chat-2']);
  assert.equal(removeMessageFavoritesForChat(file, 'project-a', 'chat-2'), true);
  assert.deepEqual(getMessageFavorites(file), []);
});

test('rejects invalid references and checksums without rewriting the file', t => {
  const file = fixture(t);
  saveMessageFavorite(file, favorite());
  const before = fs.readFileSync(file, 'utf8');
  for (const invalid of [
    favorite({ projectId: '' }), favorite({ chatId: 'x'.repeat(129) }), favorite({ entryId: 'bad\nentry' }),
    favorite({ checksum: 'not-a-checksum' }), favorite({ preview: 'x'.repeat(301) }),
    favorite({ timestamp: 'gestern' }), favorite({ model: 42 }),
  ]) assert.throws(() => saveMessageFavorite(file, invalid), /Ungültiger Nachrichtenfavorit/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.writeFileSync(file, '{kaputt');
  assert.throws(() => getMessageFavorites(file), /nicht überschrieben/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{kaputt');
});
