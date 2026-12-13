const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { loadAgentTemplates, saveAgentTemplate, deleteAgentTemplate } = require('../main/agent-templates.cjs');

const draft = { id: null, name: ' Review ', provider: 'local', modelId: 'test-model', thinkingLevel: 'low' };
const catalog = [{ provider: 'local', id: 'test-model', name: 'Test model', levels: ['off', 'low'] }];

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-agent-templates-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'templates.json');
}

test('creates, reads, updates and deletes templates on disk without persisting extras', (t) => {
  const file = fixture(t);
  assert.deepEqual(loadAgentTemplates(file), []);
  const { templates, id } = saveAgentTemplate(file, { ...draft, ignoredField: 'ignored' }, catalog);
  assert.match(id, /^[a-f0-9-]{36}$/);
  const created = { ...draft, id, name: 'Review', instructions: '' };
  assert.deepEqual(templates, [created]);
  assert.deepEqual(loadAgentTemplates(file), [created]);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { version: 1, templates: [created] });

  const updated = { ...created, name: 'review', thinkingLevel: 'off', instructions: 'One\nTwo' };
  assert.deepEqual(saveAgentTemplate(file, updated, catalog), { id, templates: [updated] });
  assert.deepEqual(loadAgentTemplates(file), [updated]);
  assert.deepEqual(deleteAgentTemplate(file, id), []);
  assert.deepEqual(loadAgentTemplates(file), []);
});

test('rejects duplicate names and invalid fields without changing stored data', (t) => {
  const file = fixture(t);
  saveAgentTemplate(file, draft, catalog);
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => saveAgentTemplate(file, { ...draft, name: ' REVIEW ' }, catalog), /Namen gibt es bereits/);
  for (const fields of [
    { name: ' ' }, { name: 'a'.repeat(81) }, { name: 'Title\n' }, { name: 'Bad\x00name' },
    { provider: '' }, { modelId: 'broken\nmodel' }, { modelId: 'm'.repeat(257) },
    { thinkingLevel: 'extreme' }, { instructions: 'x'.repeat(20001) }, { id: 'bad' },
  ]) {
    assert.throws(() => saveAgentTemplate(file, { ...draft, name: 'Another', ...fields }, catalog), /(Vorlagen-ID|Namen|Modell und eine Denkstufe|Anweisung)/);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('requires an exact provider/model match and supported thinking level for new selections', (t) => {
  const file = fixture(t);
  for (const [fields, source] of [
    [{ provider: 'other' }, catalog], [{ modelId: 'other' }, catalog],
    [{ modelId: 'test-model ' }, catalog], [{ thinkingLevel: 'max' }, catalog],
    [{}, null], [{}, undefined],
  ]) {
    assert.throws(() => saveAgentTemplate(file, { ...draft, ...fields }, source), /nicht verfügbar/);
  }
  assert.equal(fs.existsSync(file), false);
});

test('retains an unavailable selection for name/instructions edits only', (t) => {
  const file = fixture(t);
  const { templates: [created] } = saveAgentTemplate(file, draft, catalog);
  let updated = created;
  for (const source of [null, [], [{ ...catalog[0], levels: ['off'] }]]) {
    updated = { ...updated, name: 'Renamed', instructions: `${updated.instructions}Edit` };
    assert.deepEqual(saveAgentTemplate(file, updated, source).templates, [updated]);
  }
  assert.throws(() => saveAgentTemplate(file, { ...updated, thinkingLevel: 'off' }, []), /nicht verfügbar/);
  assert.throws(() => saveAgentTemplate(file, { ...updated, modelId: 'missing' }, catalog), /nicht verfügbar/);
  assert.deepEqual(loadAgentTemplates(file), [updated]);
});

test('fails closed without rewriting malformed or unsupported files', (t) => {
  const file = fixture(t);
  const { id } = saveAgentTemplate(file, draft, catalog);
  for (const content of ['{"version":', '{"version":2,"templates":[]}', '{"version":1,"templates":[{}]}']) {
    fs.writeFileSync(file, content);
    assert.throws(() => loadAgentTemplates(file));
    assert.throws(() => saveAgentTemplate(file, draft, catalog));
    assert.throws(() => deleteAgentTemplate(file, id));
    assert.equal(fs.readFileSync(file, 'utf8'), content);
  }
});
