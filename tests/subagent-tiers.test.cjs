// Real managed Pi RPC and synthetic completions, exclusively on loopback.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { managedPi, Rpc } = require('../rpc.cjs');
const { modelKey, taskLevels } = require('../subagent-routing.cjs');

test('managed Pi routes the five task tiers, falls back to automatic, and refuses differently marked models', { timeout: 60000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-subagent-tiers-'));
  const config = path.join(tmp, 'config'), project = path.join(tmp, 'project');
  fs.mkdirSync(config); fs.mkdirSync(project);
  const provider = 'tier-fixture', parent = 'fixture-parent', automatic = 'fixture-auto';
  const modelId = level => `fixture-${level}`;
  const idKey = id => modelKey({ provider, id });
  const childIds = [automatic, ...taskLevels.map(modelId)];
  const uses = [...taskLevels.map(level => [idKey(modelId(level)), level]), [idKey(modelId('complex')), 'medium']];
  const policyFile = path.join(tmp, 'subagent-policy.json');
  const calls = [], events = [];
  let currentLevel, client, serverError;
  const server = http.createServer(async (req, res) => {
    try {
      let raw = '';
      for await (const part of req) raw += part;
      const body = JSON.parse(raw);
      assert.equal(req.url, '/v1/chat/completions');
      assert.ok([parent, ...childIds].includes(body.model));
      calls.push(body.model);
      const initialParent = body.model === parent && !body.messages.some(message => message.role === 'tool');
      let delta;
      if (initialParent) {
        assert.ok(body.tools.some(tool => tool.function?.name === 'desktop_subagent'));
        assert.ok(body.messages.some(message => ['system', 'developer'].includes(message.role) && JSON.stringify(message.content).includes('# Ziel:')), 'desktop purpose guideline missing');
        delta = { role: 'assistant', tool_calls: [{ index: 0, id: 'call_local_fixture', type: 'function', function: {
          name: 'desktop_subagent', arguments: JSON.stringify({ role: 'scout', summary: 'Testauftrag prüfen', task: 'Synthetic task', complexity: currentLevel }),
        } }] };
      } else delta = { role: 'assistant', content: `Synthetic response from ${body.model}` };
      const frame = (part, finish_reason) => `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1,
        model: body.model, choices: [{ index: 0, delta: part, finish_reason }] })}\n\n`;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(frame(delta, null) + frame({}, initialParent ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
    } catch (error) {
      serverError = error;
      res.writeHead(400).end(JSON.stringify({ error: 'Test fixture failed' }));
    }
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    fs.writeFileSync(path.join(config, 'models.json'), JSON.stringify({ providers: { [provider]: {
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: 'openai-completions', apiKey: 'fixture',
      models: [parent, ...childIds].map(id => ({ id, contextWindow: 64000, maxTokens: 4096 })),
    } } }));
    fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ defaultModel: parent, defaultProvider: provider }));
    const { cli, root } = managedPi(path.resolve(__dirname, '../..'));
    const host = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(path|systemroot|windir|comspec|temp|tmp)$/i.test(key)));
    client = new Rpc(process.execPath, [cli, '--mode', 'rpc', '--no-approve', '--no-session', '--no-mcp', '--no-extensions',
      '--extension', path.join(__dirname, '..', 'desktop-bridge.ts')], {
      cwd: project, env: { ...host, HOME: tmp, USERPROFILE: tmp, PI_MANAGED_INSTALL_ROOT: root,
        PI_CODING_AGENT_DIR: config, PI_DESKTOP_SUBAGENT_POLICY_FILE: policyFile, PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' },
    }, event => events.push(event));
    assert.equal((await client.request('get_state')).model.id, parent);
    async function run(level, allowed, expected, tierMatch) {
      await client.request('new_session');
      fs.writeFileSync(policyFile, JSON.stringify({ mode: 'selected', allowed: allowed.map(idKey), uses }));
      currentLevel = level;
      calls.length = events.length = 0;
      assert.equal((await client.request('prompt', { message: 'Route one synthetic subagent task.' })).disposition, 'started');
      for (let attempt = 0; attempt < 300 && !events.some(event => event.type === 'agent_settled'); attempt++) {
        if (serverError) throw serverError;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      if (serverError) throw serverError;
      assert.ok(events.some(event => event.type === 'agent_settled'), `Agent did not settle for ${level}`);
      const result = events.find(event => event.type === 'tool_execution_end' && event.toolName === 'desktop_subagent')?.result;
      assert.ok(result?.details, `Missing subagent tool result for ${level}: ${client.stderr}`);
      assert.equal(result.details.taskComplexity, level);
      assert.equal(result.details.model, expected);
      assert.equal(result.details.tierMatch, tierMatch);
      assert.equal(result.details.failed, !expected);
      assert.deepEqual(calls, expected ? [parent, expected, parent] : [parent, parent]);
      assert.equal((await client.request('get_state')).model.id, parent);
    }
    for (const level of taskLevels) await run(level, childIds.filter(id => level !== 'medium' || id !== modelId('complex')), modelId(level), 'assigned');
    await run('medium', [modelId('complex'), automatic], modelId('complex'), 'assigned');
    await run('simple', [modelId('complex'), automatic], automatic, 'automatic');
    await run('advanced', [modelId('simple'), automatic], automatic, 'automatic');
    await run('advanced', [modelId('simple')], undefined, undefined);
  } finally {
    await client?.stop();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
  }
});
