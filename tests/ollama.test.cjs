const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { baseUrl, status, inspect, verifyModel, subagentModels } = require('../main/ollama.cjs');
const { registration, saveRegistrations } = require('../main/ollama-config.cjs');

const id = 'fixture:latest';
const local = { id, context: 16384, text: true, tools: true, images: false, thinking: false };
const provider = { baseUrl, api: 'openai-completions' };
const registered = model => ({ ...registration(model).model, ...provider, provider: 'ollama', supportsTools: true });
const show = { capabilities: ['completion', 'tools'], serving_context_length: 16384 };

function mockOllama(t, routes = {}) {
  const replies = { version: { version: '0.12.1' }, tags: { models: [{ name: id, size: 42 }] },
    ps: { models: [] }, show, ...routes };
  return t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url).pathname.split('/').pop();
    assert.equal(url, `http://127.0.0.1:11434/api/${endpoint}`);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.ok(Object.hasOwn(replies, endpoint), `Unexpected Ollama request: ${endpoint}`);
    const reply = replies[endpoint];
    return typeof reply === 'function' ? reply(options) : Response.json(reply);
  });
}
const requests = (fetch, endpoint) => fetch.mock.calls.filter(({ arguments: [url] }) => url.endsWith(`/api/${endpoint}`));
const bodies = (fetch, endpoint) => requests(fetch, endpoint).map(({ arguments: [, options] }) => {
  assert.equal(options.method, 'POST');
  return JSON.parse(options.body);
});

function profile(t, files) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-ollama-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(directory, name), data);
  const snapshot = () => Object.fromEntries(fs.readdirSync(directory).map(name => [name, fs.readFileSync(path.join(directory, name), 'utf8')]));
  return { directory, snapshot };
}

test('status lists local models only, deduplicates them and reports failed descriptions', async t => {
  const fetch = mockOllama(t, {
    tags: { models: [{ name: id }, { model: id, size: 42 }, { name: 'fixture-cloud' },
      { name: 'fixture:CLOUD' }, { name: 'alias', model: 'fixture:cloud' }, { name: 'fixture:local' },
      { name: 'remote', remote_host: 'fixture.invalid' }, { name: 'remote-details', details: { remote_model: 'fixture' } },
      { name: 'remote-show' }, { name: 'broken' }] },
    ps: { models: [{ name: id, context_length: 65536, remote: true }, { model: id, context_length: 8192 }] },
    show: ({ body }) => {
      const model = JSON.parse(body).model;
      if (model === 'remote-show:local') return Response.json({ cloud: true });
      if (model === 'broken:local') return Response.json({ capabilities: [true] });
      return Response.json({ ...show, capabilities: [...show.capabilities, 'vision', 'thinking'] });
    },
  });
  assert.deepEqual(await status(), { version: '0.12.1', failed: 1, models: [
    { ...local, size: 42, context: 8192, images: true, thinking: true },
  ] });
  assert.deepEqual(bodies(fetch, 'show').map(body => body.model).sort(), [`${id}:local`, 'broken:local', 'remote-show:local'].sort());
  assert.equal(requests(fetch, 'generate').length, 0);
});

test('status distinguishes timeout, connection errors and invalid responses', async t => {
  const cases = [
    ['timeout', 'version', () => { throw new DOMException('Timed out', 'TimeoutError'); }, /nicht rechtzeitig/],
    ['unreachable', 'version', () => { throw new TypeError('fetch failed'); }, /nicht erreichbar/],
    ['invalid JSON', 'version', () => new Response('{'), /ungültige Modelldaten/],
    ['invalid version', 'version', { version: 123 }, /ungültige Modelldaten/],
    ['invalid inventory', 'tags', { models: [{ name: 123 }] }, /ungültige Modelldaten/],
  ];
  for (const [name, endpoint, reply, error] of cases) {
    await t.test(name, async sub => {
      mockOllama(sub, { [endpoint]: reply });
      await assert.rejects(status(), error);
    });
  }
});

test('unknown serving context is not inferred from architecture; only explicit loading can resolve it', async t => {
  let loaded = false;
  const fetch = mockOllama(t, {
    show: { capabilities: show.capabilities, model_info: { 'fixture.context_length': 65536 } },
    ps: () => Response.json({ models: loaded ? [{ name: id, context_length: 8192 }] : [] }),
    generate: () => { loaded = true; return Response.json({ done: true }); },
  });
  assert.equal((await status()).models[0].context, undefined);
  await assert.rejects(inspect(id), /Kontext unbekannt/);
  assert.equal(requests(fetch, 'generate').length, 0);
  assert.equal((await inspect(id, { project: true, load: true })).context, 8192);
  assert.deepEqual(bodies(fetch, 'generate'), [{ model: `${id}:local`, prompt: '', stream: false }]);
});

test('inspection and verification enforce local routing, capabilities and token limits', async t => {
  const fetch = mockOllama(t, { show: { capabilities: show.capabilities, parameters: 'temperature 0.1\nnum_ctx 4096' } });
  const model = registered({ ...local, context: 4096 });
  await verifyModel({ provider: 'ollama', id: 'fixture:cloud' });
  await assert.rejects(inspect(`${id}:local`), /Ungültiges lokales Modell/);
  await assert.rejects(verifyModel({ ...model, samplingParams: { model: id } }), /nicht für lokale Anfragen/);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await verifyModel(model)).context, 4096);
  await assert.rejects(verifyModel(model, { project: true }), /Zu wenig Kontext/);
  for (const override of [{ contextWindow: 4097 }, { maxTokens: 1025 }, { input: ['text', 'image'] }, { reasoning: true }]) {
    await assert.rejects(verifyModel({ ...model, ...override }), /Modellgrenzen oder Fähigkeiten/);
  }
  assert.equal(requests(fetch, 'generate').length, 0);
});

test('registration requires confirmed text context and bounds output and compaction limits', () => {
  for (const override of [{ context: undefined }, { context: 2047 }, { text: false }]) {
    assert.throws(() => registration({ ...local, ...override }), /bestätigten Kontext/);
  }
  const small = registration({ ...local, context: 2049 });
  assert.equal(small.model.maxTokens, 512);
  assert.deepEqual(small.compaction, { reserveTokens: 768, keepRecentTokens: 512 });
  const large = registration({ ...local, context: 65536, images: true, thinking: true });
  assert.equal(large.model.maxTokens, 4096);
  assert.deepEqual(large.model.input, ['text', 'image']);
  assert.equal(large.model.reasoning, true);
  assert.deepEqual(large.compaction, { reserveTokens: 8192, keepRecentTokens: 12000 });
});

test('activation preserves other entries, backs up originals and is idempotent', t => {
  const other = { id: 'other', name: 'Custom model' };
  const otherProvider = { models: [{ id: 'fixture-external' }] };
  const otherOverride = { reserveTokens: 500, keepRecentTokens: 800 };
  const models = { providers: { external: otherProvider, ollama: { ...provider, apiKey: 'ollama', models: [other, { id, _launch: true }] } } };
  const settings = { defaultProvider: 'external', compaction: { enabled: false, modelOverrides: { 'ollama/other': otherOverride } } };
  const originals = { 'models.json': JSON.stringify(models) + '\n', 'settings.json': JSON.stringify(settings, null, 2) + '\n' };
  const { directory, snapshot } = profile(t, originals);
  const fresh = { ...local, id: 'fresh' };
  assert.equal(saveRegistrations(directory, [local, fresh]), true);
  const saved = snapshot();
  const nextModels = JSON.parse(saved['models.json']);
  assert.deepEqual(nextModels, { providers: { ...models.providers, ollama: {
    ...models.providers.ollama, models: [other, registration(local).model, registration(fresh).model],
  } } });
  assert.deepEqual(nextModels.providers.ollama.models[1].samplingParams, { model: `${id}:local` });
  assert.deepEqual(JSON.parse(saved['settings.json']), { ...settings, compaction: { ...settings.compaction, modelOverrides: {
    ...settings.compaction.modelOverrides, [`ollama/${id}`]: registration(local).compaction, 'ollama/fresh': registration(fresh).compaction,
  } } });
  const backups = Object.keys(saved).filter(name => name.endsWith('.bak'));
  assert.equal(backups.length, 2);
  assert.equal(Object.keys(saved).length, 4);
  for (const [name, original] of Object.entries(originals)) {
    const backup = backups.find(file => file.startsWith(`${name}.`));
    assert.equal(saved[backup], original);
  }
  assert.equal(saveRegistrations(directory, [local, fresh]), false);
  assert.deepEqual(snapshot(), saved);
});

test('activation does not overwrite conflicting or invalid profile files', async t => {
  const model = registration(local).model;
  const config = (models, options = {}) => JSON.stringify({ providers: { ollama: { ...provider, models, ...options } } });
  const cases = [
    ['custom provider', config([], { baseUrl: 'https://fixture.invalid/v1' }), '{}', /andere Konfiguration/],
    ['custom model', config([{ ...model, maxTokens: 100 }]), '{}', /eigene oder doppelte/i],
    ['duplicate model', config([model, { id: `${id}:local` }]), '{}', /eigene oder doppelte/i],
    ['custom compaction', config([]), JSON.stringify({ compaction: { modelOverrides: { [`ollama/${id}`]: { reserveTokens: 1 } } } }), /eigene oder doppelte/i],
    ['invalid settings', config([]), '{', /settings\.json konnte nicht sicher gelesen/],
  ];
  for (const [name, models, settings, error] of cases) {
    await t.test(name, sub => {
      const originals = { 'models.json': models, 'settings.json': settings };
      const { directory, snapshot } = profile(sub, originals);
      assert.throws(() => saveRegistrations(directory, [{ ...local, id: 'fresh' }, local]), error);
      assert.deepEqual(snapshot(), originals);
    });
  }
});

test('subagentModels only rechecks allowed local registrations and fails closed offline', async t => {
  const allowed = registered(local), small = registered({ ...local, id: 'small', context: 4096 });
  const toolLess = registered({ ...local, id: 'no-tools' });
  const incompatible = { ...registered({ ...local, id: 'incompatible' }), maxTokens: 4097 };
  const external = { ...allowed, provider: 'external' };
  const cloud = { ...allowed, id: 'fixture:cloud', samplingParams: { model: 'fixture:cloud:local' } };
  const denied = registered({ ...local, id: 'denied' });
  const models = [allowed, small, toolLess, incompatible, external, cloud, denied];
  const policy = { allowed: models.slice(0, -1).map(model => JSON.stringify([model.provider, model.id])) };
  let online = true;
  const fetch = mockOllama(t, {
    version: () => { if (!online) throw new TypeError('Offline'); return Response.json({ version: '0.12.1' }); },
    tags: { models: [allowed, small, toolLess, incompatible].map(model => ({ name: model.id })) },
    show: ({ body }) => Response.json({
      ...show, ...(JSON.parse(body).model === 'small:local' && { serving_context_length: 4096 }),
      ...(JSON.parse(body).model === 'no-tools:local' && { capabilities: ['completion'] }),
    }),
  });
  assert.strictEqual(await subagentModels(models, { allowed: [] }), models);
  assert.equal(fetch.mock.callCount(), 0);
  for (const usable of [true, false]) {
    online = usable;
    const result = await subagentModels(models, policy);
    assert.deepEqual(result.slice(0, 4).map(model => model.supportsTools), [usable, false, false, false]);
    for (const index of [4, 5, 6]) assert.strictEqual(result[index], models[index]);
    assert.ok(models.every(model => model.supportsTools));
  }
  assert.equal(requests(fetch, 'generate').length, 0);
});
