const assert = require('node:assert/strict');
const test = require('node:test');

const { extractToolProgress, formatToolElapsed, formatToolStatus, stripAnsi } = require('../renderer/tool-progress.js');
const { toolCaption } = require('../renderer/tool-output.js');

test('extractToolProgress parses live and final node --test, vitest, jest, pytest, and cargo test outputs', () => {
  const liveNode = [
    '✔ first check (1.2ms)',
    '✔ second check (2.4ms)',
    '✖ broken check (0.8ms)',
  ].join('\n');
  assert.deepEqual(extractToolProgress('bash', liveNode), {
    kind: 'tests',
    label: '2 bestanden, 1 Fehler',
    passed: 2,
    failed: 1,
    current: 3,
  });

  const finalNode = [
    '✔ test a',
    'ℹ tests 152',
    'ℹ suites 0',
    'ℹ pass 150',
    'ℹ fail 2',
    'ℹ skipped 0',
  ].join('\n');
  assert.deepEqual(extractToolProgress('bash', finalNode), {
    kind: 'tests',
    label: '150 bestanden, 2 Fehler',
    passed: 150,
    failed: 2,
    skipped: 0,
    current: 152,
    total: 152,
    percent: 100,
  });

  const tapLive = 'TAP version 13\n1..10\nok 1 - alpha\nok 2 - beta\nok 3 - gamma\n';
  assert.deepEqual(extractToolProgress('bash', tapLive), {
    kind: 'tests',
    label: '3/10 bestanden',
    passed: 3,
    failed: 0,
    current: 3,
    total: 10,
    percent: 30,
  });

  const vitestAnsi = '\x1b[32m Tests \x1b[0m 12 passed (15)\n';
  assert.equal(stripAnsi(vitestAnsi), ' Tests  12 passed (15)\n');
  assert.deepEqual(extractToolProgress('bash', [{ type: 'text', text: vitestAnsi }]), {
    kind: 'tests',
    label: '12/15 bestanden',
    passed: 12,
    failed: 0,
    skipped: 0,
    current: 12,
    total: 15,
    percent: 80,
  });

  assert.equal(extractToolProgress('bash', 'Tests: 1 failed, 9 passed, 10 total')?.label, '9 bestanden, 1 Fehler');
  assert.equal(extractToolProgress('bash', '=== 8 passed in 1.42s ===')?.label, '8 bestanden');
  assert.equal(extractToolProgress('bash', 'tests/test_api.py .. [ 40%]')?.percent, 40);
  assert.equal(extractToolProgress('bash', 'test result: ok. 14 passed; 0 failed; 2 ignored')?.label, '14/16 bestanden');
});

test('extractToolProgress detects real build phases, step counters, and git progress without inventing percentages', () => {
  const gitProgress = 'Receiving objects:  40% (80/200)\rReceiving objects:  64% (128/200)\n';
  assert.deepEqual(extractToolProgress('bash', gitProgress), {
    kind: 'steps',
    label: 'Empfange Objekte · 128/200',
    phase: 'Empfange Objekte',
    current: 128,
    total: 200,
    percent: 64,
  });

  const stepOutput = '[3/8] Compiling modules\n';
  assert.deepEqual(extractToolProgress('bash', stepOutput), {
    kind: 'steps',
    label: 'Schritt 3/8',
    phase: undefined,
    current: 3,
    total: 8,
    percent: 38,
  });

  // Build phases without real counters must NOT invent a percentage.
  const electronBuilder = '  • electron-builder  version=26.18.0\n  • packaging       platform=win32 arch=x64\n';
  const phaseOnly = extractToolProgress('bash', electronBuilder);
  assert.equal(phaseOnly?.kind, 'phase');
  assert.equal(phaseOnly?.label, 'Paketierung');
  assert.equal(phaseOnly?.percent, undefined);

  // Vite build checkmark must not be miscounted as a passing test.
  const viteDone = 'vite v6.0.0 building for production...\n✓ 45 modules transformed.\n✓ built in 1.82s\n';
  const viteResult = extractToolProgress('bash', viteDone);
  assert.equal(viteResult?.kind, 'phase');
  assert.equal(viteResult?.label, 'Build abgeschlossen');
  assert.equal(viteResult?.percent, undefined);

  // Generic output with arbitrary numbers/dates must not fabricate progress.
  assert.equal(extractToolProgress('bash', 'Starting server on port 3000\nDate: 12/2026\nDiscount: 20% off\n'), null);
  // Non-bash tools do not parse output as shell progress.
  assert.equal(extractToolProgress('read', '✔ something\nℹ tests 5\nℹ pass 5\n'), null);
});

test('extractToolProgress stays bounded on oversized outputs and formats phases cleanly', () => {
  const largePrefix = 'x'.repeat(50_000) + '\n';
  const progress = extractToolProgress('bash', `${largePrefix}[4/5] Finalizing bundle\n`);
  assert.equal(progress?.label, 'Schritt 4/5');
  assert.equal(progress?.percent, 80);

  assert.equal(formatToolElapsed(2500), '');
  assert.equal(formatToolElapsed(14_200), '14 s');
  assert.equal(formatToolElapsed(75_000), '1 min 15 s');

  assert.equal(formatToolStatus('waiting', null, 0), 'Wartet');
  assert.equal(formatToolStatus('running', null, 1000), 'Läuft');
  assert.equal(formatToolStatus('running', { label: '42 bestanden' }, 14_000), 'Läuft · 42 bestanden · 14 s');
  assert.equal(formatToolStatus('done', { label: '152 bestanden' }, 36_000), 'Fertig · 152 bestanden · 36 s');
  assert.equal(formatToolStatus('failed', { label: '150 bestanden, 2 Fehler' }, 2000), 'Fehler · 150 bestanden, 2 Fehler');
  assert.equal(formatToolStatus('aborted', { label: '42 bestanden' }, 10_000), 'Abgebrochen · 42 bestanden · 10 s');
  assert.equal(formatToolStatus('done', null, 500), 'Fertig');
  assert.equal(formatToolStatus('failed', null, 500), 'Fehler');

  assert.equal(toolCaption('bash', { command: 'npx vitest run' }), 'Führt Tests aus');
  assert.equal(toolCaption('bash', { command: 'npx electron-builder --win' }), 'Erstellt Installationspaket');
  assert.equal(toolCaption('bash', { command: 'npx tsc --noEmit' }), 'Prüft den Code auf Fehler');
});
