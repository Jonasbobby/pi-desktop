const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { searchDesktopChats } = require('../chat-fulltext.cjs');
const { createChatSearch } = require('../chat-search-worker.cjs');

const stamp = '2024-01-01T10:00:00.000Z';
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-chat-fulltext-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const location = id => {
    const directory = path.join(root, `sessions-${id}`);
    fs.mkdirSync(directory);
    return { projectId: id, project: path.join(root, id), directory };
  };
  return { a: location('project-a'), b: location('project-b') };
}
function journal(location, id, entries, project = location.project) {
  const file = path.join(location.directory, `${id}.jsonl`);
  const header = { type: 'session', id, version: 3, cwd: project, timestamp: stamp };
  fs.writeFileSync(file, [header, ...entries].map(entry => JSON.stringify(entry)).join('\n') + '\n');
  return file;
}
const text = text => ({ type: 'text', text });
const message = (id, parentId, role, content, timestamp = 1704103200000) => ({
  id, parentId, type: 'message', timestamp: stamp, message: { role, content, timestamp },
});

test('matches late visible messages, filters branches and hidden content, and never rewrites journals', async t => {
  const { a, b } = fixture(t);
  a.titles = { 'same-id': 'Local display title' };
  const source = journal(a, 'same-id', [
    message('start', null, 'user', [text('Start of the chat')]),
    message('branch', 'start', 'assistant', [text('abandoned branch marker')]),
    message('active', 'start', 'assistant', [text('Before compaction marker')]),
    { type: 'compaction', id: 'compact', parentId: 'active', timestamp: stamp, summary: 'hidden summary marker', firstKeptEntryId: 'active' },
    message('tool', 'compact', 'toolResult', [text('hidden tool marker')]),
    message('reply', 'tool', 'assistant', [{ type: 'thinking', thinking: 'hidden thought marker' }, text(`${'begin '.repeat(60)}Late   Unique\nAnswer ${'end '.repeat(60)}`)]),
    { type: 'session_info', id: 'name', parentId: 'reply', timestamp: stamp, name: 'Native title marker' },
  ]);
  journal(b, 'same-id', [message('second-project', null, 'assistant', [text('late unique answer')], 1704103300000)]);
  journal(a, 'foreign', [message('wrong-cwd', null, 'user', [text('foreign project marker')])], b.project);
  const sourceBefore = fs.readFileSync(source, 'utf8');
  const result = await searchDesktopChats([a, b], ' late UNIQUE answer ');
  assert.deepEqual(result.hits.map(({ projectId, id }) => [projectId, id]), [[b.projectId, 'same-id'], [a.projectId, 'same-id']]);
  const late = result.hits[1];
  assert.equal(late.entryId, 'reply');
  assert.equal(late.preview.slice(late.matchStart, late.matchStart + late.matchLength), 'Late Unique Answer');
  assert.ok(late.preview.length <= 182);
  assert.equal(result.hits[1].name, a.titles['same-id']);
  for (const needle of ['abandoned branch marker', 'hidden summary marker', 'hidden tool marker', 'hidden thought marker', 'foreign project marker']) {
    assert.deepEqual((await searchDesktopChats([a, b], needle)).hits, [], needle);
  }
  for (const needle of ['Local display title', 'Native title marker']) {
    const hit = (await searchDesktopChats([a, b], needle)).hits[0];
    assert.equal(hit.id, 'same-id');
    assert.equal(hit.entryId, undefined);
    assert.equal(hit.preview.slice(hit.matchStart, hit.matchStart + hit.matchLength), needle);
  }
  assert.equal((await searchDesktopChats([a, b], 'Before compaction marker')).hits[0].entryId, 'active');
  assert.equal(fs.readFileSync(source, 'utf8'), sourceBefore);
  fs.unlinkSync(source);
  assert.deepEqual((await searchDesktopChats([a], 'late unique answer')).hits, []);
});

test('skips damaged journals and reports a trimmed list without losing valid results', async t => {
  const { a } = fixture(t);
  const broken = path.join(a.directory, 'broken.jsonl');
  fs.writeFileSync(broken, '{ broken');
  for (let i = 0; i < 53; i++) journal(a, `chat-${i}`, [message('first', null, 'user', 'Common lookup', 1704103200000 + i)]);
  const result = await searchDesktopChats([a], 'common lookup');
  assert.equal(result.hits.length, 50);
  assert.equal(result.hits[0].id, 'chat-52');
  assert.equal(result.hits.at(-1).id, 'chat-3');
  assert.equal(result.capped, true);
  assert.equal(result.partial, true);
  assert.equal(fs.readFileSync(broken, 'utf8'), '{ broken');
});

test('background search abandons superseded and explicitly cancelled requests', async t => {
  const { a } = fixture(t);
  journal(a, 'chat', [message('first', null, 'user', [text('Cancellable query')])]);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(searchDesktopChats([a], 'query', { signal: controller.signal }), { name: 'AbortError' });
  const worker = createChatSearch();
  t.after(() => worker.close());
  const superseded = worker.search([a], 'first');
  const newest = worker.search([a], 'cancellable');
  assert.equal(await superseded, null);
  assert.equal((await newest).hits[0].id, 'chat');
  const cancelled = worker.search([a], 'query');
  worker.cancel();
  assert.equal(await cancelled, null);
  assert.equal((await worker.search([a], 'query')).hits[0].id, 'chat');
});
