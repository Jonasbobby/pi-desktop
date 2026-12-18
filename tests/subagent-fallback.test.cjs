// Unit and managed Pi RPC integration tests for automatic subagent model fallback.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { managedPi, Rpc } = require('../rpc.cjs');
const { modelKey, routeSubagentCandidates } = require('../subagent-routing.cjs');

const makeModel = (id, overrides = {}) => ({
  provider: 'test-provider',
  id,
  name: overrides.name || id,
  type: 'chat',
  input: ['text'],
  contextWindow: 64000,
  maxTokens: 4096,
  reasoning: false,
  ...overrides,
});

test('routeSubagentCandidates orders same-tier, automatic, adjacent-tier fallbacks and applies cooldown', () => {
  const trivial = makeModel('m-trivial');
  const simpleA = makeModel('m-simple-a', { cost: { input: 0.2, output: 0.2 } });
  const simpleB = makeModel('m-simple-b', { cost: { input: 0.5, output: 0.5 } });
  const auto = makeModel('m-auto');
  const medium = makeModel('m-medium');
  const complex = makeModel('m-complex');
  const antigravity = makeModel('gemini-4-neon', { provider: 'antigravity-acp' });
  const disallowed = makeModel('m-disallowed');
  const all = [trivial, simpleA, simpleB, auto, medium, complex, antigravity, disallowed];
  const policy = {
    mode: 'selected',
    allowed: [trivial, simpleA, simpleB, auto, medium, complex, antigravity].map(modelKey),
    uses: [
      [modelKey(trivial), 'trivial'],
      [modelKey(simpleA), 'simple'],
      [modelKey(simpleB), 'simple'],
      [modelKey(medium), 'medium'],
      [modelKey(complex), 'complex'],
      [modelKey(antigravity), 'medium'],
    ],
  };

  const candidates = routeSubagentCandidates(all, complex, policy, { complexity: 'simple', prompt: 'Inspect code', readOnly: true });
  assert.deepEqual(
    candidates.map(item => [item.model.id, item.tierMatch]),
    [
      ['m-simple-a', 'assigned'],
      ['m-simple-b', 'assigned'],
      ['m-auto', 'automatic'],
      ['m-medium', 'fallback'],
      ['m-trivial', 'fallback'],
      ['m-complex', 'fallback'],
    ],
  );
  // Antigravity ACP is excluded for readOnly roles across all tiers, and disallowed models never appear.
  assert.equal(candidates.some(item => item.model.provider === 'antigravity-acp' || item.model.id === 'm-disallowed'), false);

  // Cooled-down models are moved to the end as last-resort retries.
  const withCooldown = routeSubagentCandidates(all, complex, policy, { complexity: 'simple', prompt: 'Inspect code', readOnly: true }, {
    unavailableKeys: new Set([modelKey(simpleA), modelKey(simpleB)]),
  });
  assert.deepEqual(
    withCooldown.map(item => item.model.id),
    ['m-auto', 'm-medium', 'm-trivial', 'm-complex', 'm-simple-a', 'm-simple-b'],
  );

  // Static refusal stays intact when neither the requested tier nor Automatisch has an eligible model.
  const onlySimplePolicy = {
    mode: 'selected',
    allowed: [simpleA].map(modelKey),
    uses: [[modelKey(simpleA), 'simple']],
  };
  assert.deepEqual(
    routeSubagentCandidates([simpleA, complex], complex, onlySimplePolicy, { complexity: 'advanced', prompt: 'Design', readOnly: true }),
    [],
  );
});

test('managed Pi subagent switches automatically to fallback model, remembers cooldown, and guards worker writes', { timeout: 60000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-subagent-fallback-'));
  const config = path.join(tmp, 'config'), project = path.join(tmp, 'project');
  fs.mkdirSync(config); fs.mkdirSync(project);

  const provider = 'fallback-fixture';
  const parent = 'fixture-parent';
  const brokenPrimary = 'fixture-broken-simple';
  const brokenSecond = 'fixture-broken-second';
  const healthyMedium = 'fixture-healthy-medium';
  const workerCrashAfterWrite = 'fixture-worker-crash';
  const disallowedHealthy = 'fixture-disallowed';
  const allIds = [parent, brokenPrimary, brokenSecond, healthyMedium, workerCrashAfterWrite, disallowedHealthy];
  const idKey = id => modelKey({ provider, id });
  const policyFile = path.join(tmp, 'subagent-policy.json');

  const calls = [];
  const events = [];
  let nextArgs = { role: 'scout', summary: 'Code prüfen', task: 'Synthetic fallback task', complexity: 'simple' };
  let workerStep = 0;
  let client, serverError;

  const server = http.createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      assert.equal(req.url, '/v1/chat/completions');
      assert.ok(allIds.includes(body.model));
      calls.push(body.model);

      if (body.model === brokenPrimary || body.model === brokenSecond) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: `Model ${body.model} is not available` } }));
        return;
      }

      if (body.model === workerCrashAfterWrite) {
        workerStep++;
        if (workerStep === 1) {
          const frame = (part, finish_reason) => `data: ${JSON.stringify({
            id: 'fixture', object: 'chat.completion.chunk', created: 1, model: body.model,
            choices: [{ index: 0, delta: part, finish_reason }],
          })}\n\n`;
          const delta = {
            role: 'assistant',
            tool_calls: [{
              index: 0, id: 'call_write_1', type: 'function',
              function: { name: 'write', arguments: JSON.stringify({ path: 'touched.txt', content: 'partial edit\n' }) },
            }],
          };
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.end(frame(delta, null) + frame({}, 'tool_calls') + 'data: [DONE]\n\n');
          return;
        }
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Model dropped after write' } }));
        return;
      }

      const initialParent = body.model === parent && !body.messages.some(message => message.role === 'tool');
      let delta;
      if (initialParent) {
        delta = {
          role: 'assistant',
          tool_calls: [{
            index: 0, id: 'call_subagent_fallback', type: 'function',
            function: { name: 'desktop_subagent', arguments: JSON.stringify(nextArgs) },
          }],
        };
      } else {
        delta = { role: 'assistant', content: `Synthetic response from ${body.model}` };
      }
      const frame = (part, finish_reason) => `data: ${JSON.stringify({
        id: 'fixture', object: 'chat.completion.chunk', created: 1, model: body.model,
        choices: [{ index: 0, delta: part, finish_reason }],
      })}\n\n`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(frame(delta, null) + frame({}, initialParent ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
    } catch (error) {
      serverError = error;
      res.writeHead(400).end(JSON.stringify({ error: 'Test fixture failed' }));
    }
  });

  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    fs.writeFileSync(path.join(config, 'models.json'), JSON.stringify({
      providers: {
        [provider]: {
          baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
          api: 'openai-completions',
          apiKey: 'fixture',
          models: allIds.map(id => ({ id, contextWindow: 64000, maxTokens: 4096 })),
        },
      },
    }));
    fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({
      defaultModel: parent,
      defaultProvider: provider,
      retry: { maxRetries: 0 },
    }));

    const { cli, root } = managedPi(path.resolve(__dirname, '../..'));
    const host = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(path|systemroot|windir|comspec|temp|tmp)$/i.test(key)));
    client = new Rpc(process.execPath, [cli, '--mode', 'rpc', '--no-approve', '--no-session', '--no-mcp', '--no-extensions',
      '--extension', path.join(__dirname, '..', 'desktop-bridge.ts')], {
      cwd: project,
      env: {
        ...host,
        HOME: tmp,
        USERPROFILE: tmp,
        PI_MANAGED_INSTALL_ROOT: root,
        PI_CODING_AGENT_DIR: config,
        PI_DESKTOP_SUBAGENT_POLICY_FILE: policyFile,
        PI_OFFLINE: '1',
        PI_SKIP_VERSION_CHECK: '1',
      },
    }, event => events.push(event));

    async function runTurn(policy, args) {
      await client.request('new_session');
      fs.writeFileSync(policyFile, JSON.stringify(policy));
      nextArgs = args;
      calls.length = events.length = 0;
      assert.equal((await client.request('prompt', { message: 'Run synthetic subagent.' })).disposition, 'started');
      for (let attempt = 0; attempt < 300 && !events.some(event => event.type === 'agent_settled'); attempt++) {
        if (serverError) throw serverError;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      if (serverError) throw serverError;
      assert.ok(events.some(event => event.type === 'agent_settled'), 'Agent did not settle');
      const endEvent = events.find(event => event.type === 'tool_execution_end' && event.toolName === 'desktop_subagent');
      assert.ok(endEvent?.result?.details, `Missing subagent result: ${client.stderr}`);
      return { result: endEvent.result, updates: events.filter(event => event.type === 'tool_execution_update' && event.toolName === 'desktop_subagent') };
    }

    // 1. Primary simple model returns 404 -> falls back automatically to adjacent medium model.
    const tierPolicy = {
      mode: 'selected',
      allowed: [brokenPrimary, healthyMedium].map(idKey),
      uses: [[idKey(brokenPrimary), 'simple'], [idKey(healthyMedium), 'medium']],
    };
    const first = await runTurn(tierPolicy, { role: 'scout', summary: 'Dateien prüfen', task: 'Check repo', complexity: 'simple' });
    assert.equal(first.result.details.failed, false);
    assert.equal(first.result.details.model, healthyMedium);
    assert.equal(first.result.details.tierMatch, 'fallback');
    assert.equal(first.result.details.attempts, 2);
    assert.deepEqual(first.result.details.fallbackFrom, [brokenPrimary]);
    assert.deepEqual(calls, [parent, brokenPrimary, healthyMedium, parent]);
    assert.ok(first.updates.some(event => event.partialResult?.details?.model === healthyMedium));

    // 2. Subsequent call skips the cooled-down broken model directly without calling it again.
    const second = await runTurn(tierPolicy, { role: 'scout', summary: 'Zweiter Check', task: 'Check again', complexity: 'simple' });
    assert.equal(second.result.details.failed, false);
    assert.equal(second.result.details.model, healthyMedium);
    assert.equal(second.result.details.attempts, 1);
    assert.deepEqual(second.result.details.fallbackFrom, [brokenPrimary]);
    assert.deepEqual(calls, [parent, healthyMedium, parent]);

    // 3. All allowed models unavailable -> fails cleanly after trying only allowed models.
    const allBrokenPolicy = {
      mode: 'selected',
      allowed: [brokenPrimary, brokenSecond].map(idKey),
      uses: [[idKey(brokenPrimary), 'simple'], [idKey(brokenSecond), 'simple']],
    };
    const third = await runTurn(allBrokenPolicy, { role: 'scout', summary: 'Alle defekt', task: 'Check broken', complexity: 'simple' });
    assert.equal(third.result.details.failed, true);
    assert.equal(third.result.details.attempts, 2);
    assert.equal(calls.includes(disallowedHealthy), false);
    const thirdText = third.result.content.map(part => part.text).join('\n');
    assert.match(thirdText, /Kein freigegebenes Subagent-Modell war verfügbar/);
    assert.match(thirdText, new RegExp(brokenPrimary));
    assert.match(thirdText, new RegExp(brokenSecond));

    // 4. Worker that already mutated workspace must NOT silently restart on a fallback model.
    workerStep = 0;
    const workerPolicy = {
      mode: 'selected',
      allowed: [workerCrashAfterWrite, healthyMedium].map(idKey),
      uses: [[idKey(workerCrashAfterWrite), 'simple'], [idKey(healthyMedium), 'medium']],
    };
    const fourth = await runTurn(workerPolicy, { role: 'worker', summary: 'Datei schreiben', task: 'Write file', complexity: 'simple' });
    assert.equal(fourth.result.details.failed, true);
    assert.equal(fourth.result.details.model, workerCrashAfterWrite);
    assert.equal(fourth.result.details.attempts, 1);
    assert.equal(calls.includes(healthyMedium), false);
    assert.equal(fs.existsSync(path.join(project, 'touched.txt')), true);
    const fourthText = fourth.result.content.map(part => part.text).join('\n');
    assert.match(fourthText, /Dateiänderungen/);
  } finally {
    await client?.stop();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
});
