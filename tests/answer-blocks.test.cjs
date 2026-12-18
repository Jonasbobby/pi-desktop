const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  ANSWER_BLOCK_VERSION,
  MAX_BLOCK_SOURCE_LENGTH,
  MAX_CHECKLIST_ITEMS,
  isAnswerBlockLanguage,
  parseAnswerBlock,
  formatAnswerBlockPlainText,
  formatChecklistProgress,
  messageChecklistScope,
  checklistItemKey,
  checklistBlockItemFingerprint,
} = require('../renderer/answer-blocks.js');

const {
  loadChatChecklists,
  getChatChecklists,
  setChatChecklistItem,
  removeChatChecklists,
} = require('../main/chat-checklists.cjs');

test('16a: recognizes versioned answer block languages and parses valid checklist blocks', () => {
  assert.equal(isAnswerBlockLanguage('pi-block'), true);
  assert.equal(isAnswerBlockLanguage('pi-checklist'), true);
  assert.equal(isAnswerBlockLanguage('PI-CHECKLIST'), true);
  assert.equal(isAnswerBlockLanguage('json'), false);
  assert.equal(isAnswerBlockLanguage('pi-chart'), false);

  const viaAlias = parseAnswerBlock('pi-checklist', JSON.stringify({
    title: 'Release-Check',
    items: [
      'Tests laufen lassen',
      { id: 'smoke', text: 'Smoke-Tests prüfen', checked: true, note: 'auch bei 650 × 500' },
    ],
  }));
  assert.equal(viaAlias.ok, true);
  assert.equal(viaAlias.version, ANSWER_BLOCK_VERSION);
  assert.equal(viaAlias.type, 'checklist');
  assert.equal(viaAlias.title, 'Release-Check');
  assert.deepEqual(viaAlias.data.items, [
    { id: '', text: 'Tests laufen lassen', note: '', checked: false },
    { id: 'smoke', text: 'Smoke-Tests prüfen', note: 'auch bei 650 × 500', checked: true },
  ]);

  const viaEnvelope = parseAnswerBlock('pi-block', JSON.stringify({
    version: 1,
    type: 'checklist',
    items: [{ label: 'Kurzform', done: true }],
  }));
  assert.equal(viaEnvelope.ok, true);
  assert.equal(viaEnvelope.data.items[0].text, 'Kurzform');
  assert.equal(viaEnvelope.data.items[0].checked, true);
});

test('16a: rejects invalid JSON, unsupported versions, unknown types, control chars and oversized payloads', () => {
  assert.equal(parseAnswerBlock('pi-block', '{ kaputt').ok, false);
  assert.match(parseAnswerBlock('pi-block', JSON.stringify({ version: 2, type: 'checklist', items: ['A'] })).error, /Version/);
  assert.match(parseAnswerBlock('pi-block', JSON.stringify({ version: 1, type: 'unknown', items: ['A'] })).error, /Blocktyp/);
  assert.match(parseAnswerBlock('pi-checklist', JSON.stringify({ version: 1, type: 'other', items: ['A'] })).error, /passt nicht/);
  assert.equal(parseAnswerBlock('pi-checklist', JSON.stringify({ items: [] })).ok, false);
  assert.equal(parseAnswerBlock('pi-checklist', JSON.stringify({ items: [{ text: 'A', checked: 'yes' }] })).ok, false);
  assert.equal(parseAnswerBlock('pi-checklist', JSON.stringify({ title: 'Bad\u0007', items: ['A'] })).ok, false);

  const tooMany = Array.from({ length: MAX_CHECKLIST_ITEMS + 1 }, (_, i) => `Punkt ${i}`);
  assert.match(parseAnswerBlock('pi-checklist', JSON.stringify({ items: tooMany })).error, /Maximal/);

  const huge = ' '.repeat(MAX_BLOCK_SOURCE_LENGTH + 1);
  assert.match(parseAnswerBlock('pi-checklist', huge).error, /Größenlimit/);
});

test('16a: formats valid checklist blocks as readable plain text and falls back on malformed blocks', () => {
  const source = JSON.stringify({
    version: 1,
    title: 'Vorbereitung',
    items: [
      { text: 'Build prüfen', checked: false },
      { text: 'Tests starten', checked: true, note: 'offline' },
    ],
  });
  assert.equal(
    formatAnswerBlockPlainText('pi-checklist', source),
    'Vorbereitung\n- [ ] Build prüfen\n- [x] Tests starten — offline',
  );
  assert.equal(
    formatAnswerBlockPlainText('pi-checklist', source, {
      getChecked: ({ defaultChecked }) => !defaultChecked,
    }),
    'Vorbereitung\n- [x] Build prüfen\n- [ ] Tests starten — offline',
  );
  assert.equal(formatAnswerBlockPlainText('pi-block', '{ungueltig'), '{ungueltig');
  assert.equal(formatChecklistProgress(0, 3), '0/3 erledigt');
  assert.equal(formatChecklistProgress(2, 3), '2/3 erledigt');
  assert.equal(formatChecklistProgress(3, 3), 'Alle 3 erledigt');
});

test('16b: item keys change when message text, item text or occurrence changes', () => {
  const scopeA = messageChecklistScope('Antwort A\n- [ ] Punkt 1', 'assistant:1:abc:1');
  const scopeA2 = messageChecklistScope('Antwort A\n- [ ] Punkt 1', 'assistant:1:abc:2');
  const scopeB = messageChecklistScope('Antwort A geändert\n- [ ] Punkt 1', 'assistant:1:abc:1');

  const key1 = checklistItemKey(scopeA, 'md', 'Punkt 1', 0);
  const key1Dup = checklistItemKey(scopeA, 'md', 'Punkt 1', 1);
  const key1Edited = checklistItemKey(scopeA, 'md', 'Punkt 1 neu', 0);
  const keyOtherMsg = checklistItemKey(scopeA2, 'md', 'Punkt 1', 0);
  const keyChangedMsg = checklistItemKey(scopeB, 'md', 'Punkt 1', 0);

  assert.notEqual(key1, key1Dup);
  assert.notEqual(key1, key1Edited);
  assert.notEqual(key1, keyOtherMsg);
  assert.notEqual(key1, keyChangedMsg);
  assert.equal(key1, checklistItemKey(scopeA, 'md', 'Punkt 1', 0));

  const fp1 = checklistBlockItemFingerprint('Plan', { id: 'a', text: 'Schritt 1', note: '' });
  const fp2 = checklistBlockItemFingerprint('Plan', { id: 'a', text: 'Schritt 1 geändert', note: '' });
  assert.notEqual(fp1, fp2);
});

test('16b: chat-checklists store persists atomically, removes chat state and refuses corrupt files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-checklists-'));
  const file = path.join(dir, 'chat-checklists.json');
  try {
    assert.deepEqual(getChatChecklists(file, 'proj-1', 'chat-1'), {});
    const scope = messageChecklistScope('Antwort', 'assistant:1:abc:1');
    const keyA = checklistItemKey(scope, 'md', 'Erster Punkt', 0);
    const keyB = checklistItemKey(scope, 'block', 'Zweiter Punkt', 0);

    assert.deepEqual(setChatChecklistItem(file, 'proj-1', 'chat-1', keyA, true), { [keyA]: true });
    assert.deepEqual(setChatChecklistItem(file, 'proj-1', 'chat-1', keyB, false), { [keyA]: true, [keyB]: false });
    assert.deepEqual(getChatChecklists(file, 'proj-1', 'chat-1'), { [keyA]: true, [keyB]: false });
    assert.deepEqual(getChatChecklists(file, 'proj-1', 'chat-2'), {});

    assert.deepEqual(setChatChecklistItem(file, 'proj-1', 'chat-1', keyA, null), { [keyB]: false });
    removeChatChecklists(file, 'proj-1', 'chat-1');
    assert.deepEqual(getChatChecklists(file, 'proj-1', 'chat-1'), {});
    assert.deepEqual(loadChatChecklists(file), { version: 1, projects: {} });

    assert.throws(() => setChatChecklistItem(file, '__proto__', 'chat-1', keyA, true), /Ungültiger/);
    assert.throws(() => setChatChecklistItem(file, 'proj-1', 'chat-1', 'bad key!', true), /Ungültiger/);

    fs.writeFileSync(file, '{ broken json', 'utf8');
    assert.throws(() => loadChatChecklists(file), /nicht überschrieben/);
    assert.throws(() => setChatChecklistItem(file, 'proj-1', 'chat-1', keyA, true), /nicht überschrieben/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{ broken json');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
