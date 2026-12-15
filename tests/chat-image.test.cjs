const assert = require('node:assert/strict');
const dns = require('node:dns');
const { EventEmitter } = require('node:events');
const https = require('node:https');
const { test } = require('node:test');
const { loadChatImage } = require('../main/chat-image.cjs');

const imageUrl = 'https://images.example:443/image?size=small';
const png = Buffer.from('89504e470d0a1a0a', 'hex');
const limit = 5 * 1024 * 1024;
const publicRecords = [{ address: '93.184.215.14', family: 4 }, { address: '2606:4700::1111', family: 6 }];

function mockDownload(t, {
  status = 200, headers = { 'content-type': 'image/png' }, chunks = [png],
  records = publicRecords, all = true, inspect, stall = false, interrupted = false
} = {}) {
  const state = { connected: false, destroyed: false };
  const lookup = t.mock.method(dns, 'lookup', (hostname, options, callback) => {
    assert.equal(hostname, 'images.example');
    assert.deepEqual(options, { all: true });
    callback(null, records);
  });
  const request = t.mock.method(https, 'request', (url, options, onResponse) => {
    inspect?.(url, options);
    const req = new EventEmitter();
    req.destroy = () => { state.destroyed = true; };
    req.end = () => queueMicrotask(() => {
      options.lookup(url.hostname, { all }, (error, addresses, family) => {
        if (error) return req.emit('error', error);
        if (all) assert.deepEqual(addresses, records);
        else assert.deepEqual({ address: addresses, family }, records[0]);
        state.connected = true;
        const response = Object.assign(new EventEmitter(), { statusCode: status, headers });
        onResponse(response);
        for (const chunk of chunks) {
          if (state.destroyed) return;
          response.emit('data', chunk);
        }
        if (interrupted) response.emit('close');
        else if (!stall && !state.destroyed) {
          response.emit('end');
          response.emit('close');
        }
      });
    });
    return req;
  });
  return { state, lookup, request };
}

test('loads PNG, JPEG and WebP via validated HTTPS without credentials or tracking headers', async t => {
  for (const [mime, bytes, all] of [
    ['image/png', png, true],
    ['image/jpeg', Buffer.from('ffd8ff', 'hex'), false],
    ['image/webp', Buffer.from('RIFF0000WEBP'), true]
  ]) {
    await t.test(mime, async t => {
      const { state, lookup } = mockDownload(t, {
        headers: { 'content-type': `${mime.toUpperCase()}; charset=binary` }, chunks: [bytes], all,
        records: all ? publicRecords : [publicRecords[1]],
        inspect(url, options) {
          assert.equal(url.href, 'https://images.example/image?size=small');
          assert.equal(options.agent, false);
          assert.equal(options.rejectUnauthorized, true);
          assert.deepEqual(options.headers, { Accept: 'image/png, image/jpeg, image/webp' });
        }
      });
      assert.deepEqual(await loadChatImage(imageUrl), { mimeType: mime, data: bytes.toString('base64') });
      assert.equal(lookup.mock.callCount(), 1);
      assert.deepEqual(state, { connected: true, destroyed: false });
    });
  }
});

test('rejects invalid URLs and private or reserved literals before making a request', async t => {
  const request = t.mock.method(https, 'request', () => assert.fail('Unexpected HTTPS request'));
  for (const url of [null, '/image', 'http://images.example', 'https://images.example:444', 'https://user:pass@images.example']) {
    await assert.rejects(loadChatImage(url), /HTTPS.*Port 443/);
  }
  for (const host of [
    '127.1', '0x7f000001', '0.0.0.0', '10.0.0.1', '100.64.0.1', '169.254.169.254', '172.31.0.1',
    '192.168.1.1', '192.0.2.1', '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '240.0.0.1',
    '[::]', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:93.184.215.14]', '[64:ff9b::a00:1]',
    '[fc00::1]', '[fe80::1]', '[ff00::1]', '[2001::1]', '[2001:db8::1]', '[2002:7f00:1::]', '[3fff::1]'
  ]) {
    await assert.rejects(loadChatImage(`https://${host}/image`), /öffentlichen IP-Adressen/);
  }
  assert.equal(request.mock.callCount(), 0);
});

test('rejects DNS results containing a nonpublic or mismatched address, even alongside a public IP', async t => {
  for (const record of [
    { address: '10.0.0.1', family: 4 }, { address: '::ffff:10.0.0.1', family: 6 },
    { address: '2606:4700::1111%zone', family: 6 }, { address: '93.184.215.14', family: 6 }
  ]) {
    await t.test(record.address, async t => {
      const { state, lookup } = mockDownload(t, { records: [publicRecords[0], record] });
      await assert.rejects(loadChatImage(imageUrl), /öffentlichen IP-Adressen/);
      assert.equal(lookup.mock.callCount(), 1);
      assert.deepEqual(state, { connected: false, destroyed: true });
    });
  }
});

test('rejects redirects, unexpected content and downloads above 5 MiB', async t => {
  for (const [label, options, error] of [
    ['redirect', { status: 302, headers: { location: 'https://other.example/file' } }, /Weiterleitungen/],
    ['wrong MIME', { headers: { 'content-type': 'image/svg+xml' } }, /Format PNG/],
    ['wrong signature', { headers: { 'content-type': 'image/jpeg' } }, /Bilddaten.*ungültig/],
    ['non-ASCII WebP signature', {
      headers: { 'content-type': 'image/webp' }, chunks: [Buffer.from('d24946463030303057454250', 'hex')]
    }, /Bilddaten.*ungültig/],
    ['advertised oversize', { headers: { 'content-type': 'image/png', 'content-length': String(limit + 1) } }, /5 MiB/],
    ['streamed oversize', { chunks: [png, Buffer.alloc(limit - png.length), Buffer.from([0])] }, /5 MiB/],
    ['interrupted response', { interrupted: true }, /nicht geladen/]
  ]) {
    await t.test(label, async t => {
      const { state, request } = mockDownload(t, options);
      await assert.rejects(loadChatImage(imageUrl), error);
      assert.equal(request.mock.callCount(), 1);
      assert.equal(state.destroyed, true);
    });
  }
});

test('enforces a total deadline even after receiving image data', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { state } = mockDownload(t, { stall: true });
  const pending = assert.rejects(loadChatImage(imageUrl), /Zeitlimit/);
  await Promise.resolve();
  assert.equal(state.connected, true);
  t.mock.timers.tick(10_000);
  await pending;
  assert.equal(state.destroyed, true);
});
