const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  ANSWER_BLOCK_VERSION,
  MAX_BLOCK_SOURCE_LENGTH,
  MAX_CHECKLIST_ITEMS,
  MAX_TERMS_ITEMS,
  MAX_EXPLANATION_STEPS,
  isAnswerBlockLanguage,
  answerBlockLanguageLabel,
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
  assert.equal(isAnswerBlockLanguage('pi-terms'), true);
  assert.equal(isAnswerBlockLanguage('pi-explanation'), true);
  assert.equal(isAnswerBlockLanguage('json'), false);
  assert.equal(isAnswerBlockLanguage('pi-chart'), false);
  assert.equal(answerBlockLanguageLabel('pi-terms'), 'Fachbegriffe');
  assert.equal(answerBlockLanguageLabel('pi-explanation'), 'Erklärung');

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

test('16c: validates terms blocks, rejects unsafe source URLs and formats readable plain text', () => {
  const validSource = JSON.stringify({
    version: 1,
    title: 'Wichtige Begriffe',
    terms: [
      {
        id: 'idempotenz',
        term: 'Idempotenz',
        aliases: ['idempotent'],
        summary: 'Mehrfaches Ausführen liefert dasselbe Ergebnis wie einmaliges Ausführen.',
        example: 'PUT /users/42 setzt denselben Zustand.',
        sources: [
          { label: 'RFC 9110', url: 'https://httpwg.org/specs/rfc9110.html' },
          'Vorlesung Verteilte Systeme',
        ],
      },
    ],
  });
  const parsed = parseAnswerBlock('pi-terms', validSource);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.type, 'terms');
  assert.equal(parsed.data.terms.length, 1);
  assert.equal(parsed.data.terms[0].sources[0].host, 'httpwg.org');
  assert.equal(parsed.data.terms[0].sources[1].url, '');

  const plain = formatAnswerBlockPlainText('pi-terms', validSource);
  assert.equal(plain, [
    'Wichtige Begriffe',
    '- Idempotenz: Mehrfaches Ausführen liefert dasselbe Ergebnis wie einmaliges Ausführen.',
    '  Beispiel: PUT /users/42 setzt denselben Zustand.',
    '  Quellen: RFC 9110 (https://httpwg.org/specs/rfc9110.html), Vorlesung Verteilte Systeme',
  ].join('\n'));

  assert.equal(parseAnswerBlock('pi-terms', JSON.stringify({ terms: [] })).ok, false);
  assert.match(parseAnswerBlock('pi-terms', JSON.stringify({
    terms: [{ term: 'XSS', summary: 'Test', sources: [{ label: 'Bad', url: 'javascript:alert(1)' }] }],
  })).error, /sichere http\(s\)-Adresse/);
  assert.match(parseAnswerBlock('pi-terms', JSON.stringify({
    terms: [{ term: 'Cred', summary: 'Test', sources: [{ label: 'Bad', url: 'https://user:pass@example.org' }] }],
  })).error, /sichere http\(s\)-Adresse/);
  assert.match(parseAnswerBlock('pi-terms', JSON.stringify({
    terms: [{ term: 'File', summary: 'Test', sources: [{ label: 'Bad', url: 'file:///C:/secret.txt' }] }],
  })).error, /sichere http\(s\)-Adresse/);

  const tooManyTerms = Array.from({ length: MAX_TERMS_ITEMS + 1 }, (_, i) => ({
    term: `Begriff ${i}`, summary: 'Kurzinfo',
  }));
  assert.match(parseAnswerBlock('pi-terms', JSON.stringify({ terms: tooManyTerms })).error, /Maximal/);
});

test('16c: validates explanation blocks with content or steps and formats readable plain text', () => {
  const validExplanation = JSON.stringify({
    version: 1,
    type: 'explanation',
    title: 'Herleitung der Laufzeit',
    summary: 'Rekursionsgleichung schrittweise auflösen',
    content: 'Wir betrachten **Quicksort** mit `T(n)`.',
    steps: [
      { title: 'Partition', text: 'Das Array wird in O(n) geteilt.' },
      'Danach folgen zwei Teilprobleme.',
    ],
    open: false,
  });
  const parsed = parseAnswerBlock('pi-block', validExplanation);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.type, 'explanation');
  assert.equal(parsed.data.open, false);
  assert.equal(parsed.data.steps.length, 2);

  const plain = formatAnswerBlockPlainText('pi-explanation', validExplanation, {
    renderMarkdownPlainText: text => text.replace(/\*\*/g, '').replace(/`/g, ''),
  });
  assert.equal(plain, [
    'Herleitung der Laufzeit',
    'Rekursionsgleichung schrittweise auflösen',
    'Wir betrachten Quicksort mit T(n).',
    '1. Partition: Das Array wird in O(n) geteilt.\n2. Danach folgen zwei Teilprobleme.',
  ].join('\n\n'));

  assert.equal(parseAnswerBlock('pi-explanation', JSON.stringify({ title: 'Leer' })).ok, false);
  assert.equal(parseAnswerBlock('pi-explanation', JSON.stringify({ content: 'Ohne Titel' })).ok, false);
  assert.equal(parseAnswerBlock('pi-explanation', JSON.stringify({ title: 'Falsch', content: 'Ok', open: 'yes' })).ok, false);

  const tooManySteps = Array.from({ length: MAX_EXPLANATION_STEPS + 1 }, (_, i) => `Schritt ${i}`);
  assert.match(parseAnswerBlock('pi-explanation', JSON.stringify({ title: 'Zu lang', steps: tooManySteps })).error, /Maximal/);
});

test('16d: validates info cards blocks, enforces limits and formats readable plain text', () => {
  assert.equal(isAnswerBlockLanguage('pi-cards'), true);
  assert.equal(isAnswerBlockLanguage('PI-COMPARE'), true);
  assert.equal(answerBlockLanguageLabel('pi-cards'), 'Infokarten');
  assert.equal(answerBlockLanguageLabel('pi-compare'), 'Vergleich');

  const validCards = JSON.stringify({
    version: 1,
    title: 'Speicherbereiche',
    summary: 'Kurzübersicht für C und Java',
    cards: [
      {
        title: 'Stack',
        badge: 'LIFO',
        subtitle: 'Pro Thread',
        body: 'Speichert **Aufrufrahmen** und lokale Variablen.',
        items: ['Sehr schnelle Allokation', 'Begrenzte Größe'],
      },
      {
        title: 'Heap',
        points: ['Dynamische Lebensdauer', 'Explizit oder per GC freigegeben'],
      },
    ],
  });
  const parsed = parseAnswerBlock('pi-cards', validCards);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.type, 'cards');
  assert.equal(parsed.data.cards.length, 2);
  assert.equal(parsed.data.cards[0].badge, 'LIFO');
  assert.deepEqual(parsed.data.cards[1].items, ['Dynamische Lebensdauer', 'Explizit oder per GC freigegeben']);

  const plain = formatAnswerBlockPlainText('pi-cards', validCards, {
    renderMarkdownPlainText: text => text.replace(/\*\*/g, ''),
  });
  assert.equal(plain, [
    'Speicherbereiche\nKurzübersicht für C und Java',
    'Stack (LIFO)\nPro Thread\nSpeichert Aufrufrahmen und lokale Variablen.\n- Sehr schnelle Allokation\n- Begrenzte Größe',
    'Heap\n- Dynamische Lebensdauer\n- Explizit oder per GC freigegeben',
  ].join('\n\n'));

  assert.equal(parseAnswerBlock('pi-cards', JSON.stringify({ cards: [] })).ok, false);
  assert.equal(parseAnswerBlock('pi-cards', JSON.stringify({ cards: [{ title: 'Leer' }] })).ok, false);
  assert.equal(parseAnswerBlock('pi-cards', JSON.stringify({ cards: [{ title: 'Bad\u0007', body: 'x' }] })).ok, false);

  const tooManyCards = Array.from({ length: 13 }, (_, i) => ({ title: `Karte ${i}`, body: 'Inhalt' }));
  assert.match(parseAnswerBlock('pi-cards', JSON.stringify({ cards: tooManyCards })).error, /Maximal/);
});

test('16d: validates multi-column compare blocks with shared criteria and preserves headings in plain text', () => {
  const validCompare = JSON.stringify({
    version: 1,
    type: 'compare',
    title: 'Stack vs. Heap',
    summary: 'Wichtige Unterschiede im Überblick',
    criteria: ['Verwaltung', 'Lebensdauer', 'Zugriff'],
    columns: [
      {
        title: 'Stack',
        badge: 'Schnell',
        summary: 'Automatischer Aufrufstapel',
        values: {
          Verwaltung: 'Automatisch nach **LIFO**',
          Lebensdauer: 'Bis Funktionsende',
          Zugriff: 'Direkt über Stack-Pointer',
        },
      },
      {
        title: 'Heap',
        values: ['Dynamisch (malloc/new)', 'Bis Freigabe oder GC', ''],
      },
    ],
  });
  const parsed = parseAnswerBlock('pi-block', validCompare);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.type, 'compare');
  assert.deepEqual(parsed.data.criteria, ['Verwaltung', 'Lebensdauer', 'Zugriff']);
  assert.equal(parsed.data.columns.length, 2);
  assert.equal(parsed.data.columns[1].values[2], '');

  const plain = formatAnswerBlockPlainText('pi-compare', validCompare, {
    renderMarkdownPlainText: text => text.replace(/\*\*/g, ''),
  });
  assert.equal(plain, [
    'Stack vs. Heap\nWichtige Unterschiede im Überblick',
    'Stack (Schnell)\nAutomatischer Aufrufstapel\n- Verwaltung: Automatisch nach LIFO\n- Lebensdauer: Bis Funktionsende\n- Zugriff: Direkt über Stack-Pointer',
    'Heap\n- Verwaltung: Dynamisch (malloc/new)\n- Lebensdauer: Bis Freigabe oder GC\n- Zugriff: —',
  ].join('\n\n'));

  // Implicit criteria order derived from column objects when criteria array is omitted.
  const implicit = parseAnswerBlock('pi-compare', JSON.stringify({
    columns: [
      { title: 'A', values: { Tempo: 'Hoch', Speicher: 'Klein' } },
      { title: 'B', values: { Speicher: 'Groß', Tempo: 'Mittel' } },
    ],
  }));
  assert.equal(implicit.ok, true);
  assert.deepEqual(implicit.data.criteria, ['Tempo', 'Speicher']);
  assert.deepEqual(implicit.data.columns[1].values, ['Mittel', 'Groß']);

  // Reject too few / too many columns, duplicate criteria, mismatched array lengths, and empty columns.
  assert.match(parseAnswerBlock('pi-compare', JSON.stringify({
    criteria: ['A'],
    columns: [{ title: 'Nur eine', values: ['x'] }],
  })).error, /mindestens 2/);
  assert.match(parseAnswerBlock('pi-compare', JSON.stringify({
    criteria: ['A'],
    columns: Array.from({ length: 5 }, (_, i) => ({ title: `C${i}`, values: ['x'] })),
  })).error, /Maximal 4/);
  assert.match(parseAnswerBlock('pi-compare', JSON.stringify({
    criteria: ['Tempo', 'tempo'],
    columns: [
      { title: 'A', values: ['1', '2'] },
      { title: 'B', values: ['3', '4'] },
    ],
  })).error, /mehrfach/);
  assert.match(parseAnswerBlock('pi-compare', JSON.stringify({
    criteria: ['Tempo', 'Speicher'],
    columns: [
      { title: 'A', values: ['1'] },
      { title: 'B', values: ['2', '3'] },
    ],
  })).error, /genau 2/);
  assert.equal(parseAnswerBlock('pi-compare', JSON.stringify({
    criteria: ['Tempo'],
    columns: [
      { title: 'A', values: [''] },
      { title: 'B', values: ['Schnell'] },
    ],
  })).ok, false);
});
