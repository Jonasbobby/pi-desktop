const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { getChatOrganization, loadChatOrganization, removeChatOrganization, setChatOrganization } = require('../main/chat-organization.cjs');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-chat-organization-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'organization.json');
}

test('stores pins, groups and custom titles per project and chat', t => {
  const file = fixture(t);
  assert.deepEqual(getChatOrganization(file, 'project-a'), { chats: {}, groups: [] });
  let project = setChatOrganization(file, 'project-a', 'chat-1', { pinned: true, group: ' Arbeit ', title: ' Mein Titel ' });
  assert.deepEqual(project, { chats: { 'chat-1': { pinned: true, group: 'Arbeit', title: 'Mein Titel' } }, groups: ['Arbeit'] });
  project = setChatOrganization(file, 'project-a', 'chat-2', { group: 'Privat' });
  assert.deepEqual(project.groups, ['Arbeit', 'Privat']);
  assert.deepEqual(getChatOrganization(file, 'project-a'), project);
  assert.deepEqual(getChatOrganization(file, 'project-b'), { chats: {}, groups: [] });
  project = setChatOrganization(file, 'project-a', 'chat-1', { pinned: false, group: null, title: null });
  assert.deepEqual(project.chats['chat-1'], undefined);
  assert.deepEqual(project.groups, ['Arbeit', 'Privat']);
  removeChatOrganization(file, 'project-a', 'chat-2');
  assert.deepEqual(getChatOrganization(file, 'project-a').chats, {});
});

test('rejects invalid organization data without rewriting the file', t => {
  const file = fixture(t);
  setChatOrganization(file, 'project-a', 'chat-1', { pinned: true });
  const before = fs.readFileSync(file, 'utf8');
  for (const [projectId, chatId, patch] of [
    ['', 'chat-1', {}], ['project-a', '', {}], ['project-a', 'chat-2', { pinned: 'yes' }],
    ['project-a', 'chat-2', { group: 'x'.repeat(61) }], ['project-a', 'chat-2', { group: 'bad\nname' }],
    ['project-a', 'chat-2', { title: 'x'.repeat(121) }], ['project-a', 'chat-2', { title: '  ' }],
  ]) assert.throws(() => setChatOrganization(file, projectId, chatId, patch));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  fs.writeFileSync(file, '{kaputt');
  assert.throws(() => loadChatOrganization(file), /nicht überschrieben/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{kaputt');
});
