const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { managedPi } = require('../rpc.cjs');
const { createChatIndex } = require('../chat-index.cjs');
const { locateChatEntry, locateChatEntryByOrdinal, chatMessageChecksum } = require('../chat-entry-target.cjs');

const packageDir = () => managedPi(path.resolve(__dirname, '../..')).packageDir;
const timestamp = 1700100000000;
const entry = (id, parentId, type, data) => ({ id, parentId, type, timestamp: new Date(timestamp).toISOString(), ...data });
const repeated = { role: 'user', content: [{ type: 'text', text: 'Identical text' }], timestamp };
const system = { role: 'system', content: 'System instructions', timestamp };
const entries = [
  entry('first', null, 'message', { message: repeated }),
  entry('system', 'first', 'message', { message: system }),
  entry('second', 'system', 'message', { message: { ...repeated } }),
];
const checksum = createHash('sha256').update(JSON.stringify(repeated)).digest('hex');

test('matches identical content by entry provenance and counts all projected roles', async () => {
  const { buildSessionProjection } = await import(pathToFileURL(path.join(packageDir(), 'dist', 'index.js')).href);
  assert.equal(chatMessageChecksum(repeated), checksum);
  assert.deepEqual(locateChatEntry(buildSessionProjection, entries, 'second', 'first'), { entryId: 'first', index: 0, count: 3, ordinal: null, checksum });
  assert.deepEqual(locateChatEntry(buildSessionProjection, entries, 'second', 'second'), { entryId: 'second', index: 2, count: 3, ordinal: null, checksum });
  assert.equal(locateChatEntryByOrdinal(buildSessionProjection, entries, 'second', 0), null);
  const assistants = [
    entry('reply-1', null, 'message', { message: { role: 'assistant', content: [{ type: 'text', text: 'First reply' }], timestamp } }),
    entry('question', 'reply-1', 'message', { message: { role: 'user', content: 'Question', timestamp } }),
    entry('reply-2', 'question', 'message', { message: { role: 'assistant', content: [{ type: 'text', text: 'Second reply' }], timestamp } }),
  ];
  assert.equal(locateChatEntryByOrdinal(buildSessionProjection, assistants, 'reply-2', 0).entryId, 'reply-1');
  assert.equal(locateChatEntryByOrdinal(buildSessionProjection, assistants, 'reply-2', 1).entryId, 'reply-2');
  assert.equal(locateChatEntryByOrdinal(buildSessionProjection, assistants, 'reply-2', 2), null);
  assert.equal(locateChatEntry(buildSessionProjection, entries, 'second', 'system'), null);
  assert.equal(locateChatEntry(buildSessionProjection, entries, 'system', 'second'), null);

  const noText = entry('empty', 'second', 'message', { message: { role: 'assistant', content: [{ type: 'text', text: ' ' }], timestamp } });
  assert.equal(locateChatEntry(buildSessionProjection, [...entries, noText], 'empty', 'empty'), null);
});

test('rejects invalid leaves, duplicate IDs, missing parents and cycles before projection', () => {
  const unexpected = () => assert.fail('invalid entries must never reach the SDK');
  assert.equal(locateChatEntry(unexpected, entries, 'missing', 'first'), null);
  assert.equal(locateChatEntry(unexpected, entries, null, 'first'), null);
  assert.equal(locateChatEntry(unexpected, [...entries, entries[0]], 'second', 'first'), null);
  assert.equal(locateChatEntry(unexpected, [{ ...entries[0], parentId: 'missing' }], 'first', 'first'), null);
  assert.equal(locateChatEntry(unexpected, [{ ...entries[0], parentId: 'system' }, entries[1]], 'system', 'first'), null);
});

test('maps concurrent Worker requests through compaction and context removal', { timeout: 15_000 }, async t => {
  const pkg = packageDir();
  const index = createChatIndex();
  t.after(() => index.close());
  const compacted = [...entries, entry('compact', 'second', 'compaction', {
    firstKeptEntryId: 'second', summary: 'Earlier turns', tokensBefore: 20, systemMessage: system,
  })];
  const edited = [...compacted, entry('remove', 'compact', 'context_edit', { targetId: 'second', replacement: null })];
  assert.deepEqual(await Promise.all([
    index.locateEntry(pkg, entries, 'second', 'first'),
    index.locateEntry(pkg, compacted, 'compact', 'second'),
    index.locateEntry(pkg, compacted, 'compact', 'first'),
    index.locateEntry(pkg, edited, 'remove', 'second'),
  ]), [
    { entryId: 'first', index: 0, count: 3, ordinal: null, checksum },
    { entryId: 'second', index: 2, count: 3, ordinal: null, checksum },
    null,
    null,
  ]);
});
