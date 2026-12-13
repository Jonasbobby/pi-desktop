const { test } = require('node:test');
const assert = require('node:assert/strict');
const { answerMetadata } = require('../renderer/answer-actions.js');

const empty = { model: '', provider: '', shortTime: '', longTime: '', isoTime: '' };

test('reads model, provider and timestamp from the finished assistant message', () => {
  const timestamp = 1700100000123;
  const message = { role: 'assistant', provider: 'stored-provider', model: 'stored-model', timestamp };
  const full = answerMetadata(message);
  assert.equal(full.model, 'stored-model');
  assert.equal(full.provider, 'stored-provider');
  assert.equal(full.isoTime, new Date(timestamp).toISOString());
  assert.match(full.longTime, /2023/);
  assert.ok(full.shortTime);
  assert.deepEqual(answerMetadata(message, { detailed: false }), { ...full, longTime: '', isoTime: '' });
});

test('unknown models and invalid timestamps are not invented', () => {
  for (const timestamp of [NaN, Infinity, '2024-01-01', 9e15, undefined]) {
    assert.deepEqual(answerMetadata({ role: 'assistant', provider: 'unknown', model: 'unknown', timestamp }), empty);
  }
  assert.deepEqual(answerMetadata({ role: 'assistant', model: 'old-model' }), { ...empty, model: 'old-model' });
  assert.deepEqual(answerMetadata({ role: 'user', model: 'not-an-assistant' }), empty);
});
