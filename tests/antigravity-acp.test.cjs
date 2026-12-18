const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { providerRuntime, providerList, clearAntigravityProfileAuth } = require('../provider-auth.cjs');
const { antigravityQuotaEvent } = require('../usage-headers.cjs');
const { fixedPolicy, modelKey, routeSubagent } = require('../subagent-routing.cjs');
const { managedPi } = require('../rpc.cjs');
const {
  extractThinkingActivity,
  formatLiveDuration,
  formatLiveStatus,
  formatPermissionOption,
  formatPermissionRequest,
} = require('../renderer/stream-activity.js');

test('providerRuntime loads extension-registered native providers and clearAntigravityProfileAuth cleans profile tokens', async () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  const previousOffline = process.env.PI_OFFLINE;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-antigravity-auth-'));
  try {
    const extDir = path.join(tempDir, 'extensions');
    fs.mkdirSync(extDir, { recursive: true });
    fs.writeFileSync(path.join(extDir, 'mock-native-provider.js'), `
export default function (pi) {
  pi.registerProvider({
    id: 'mock-antigravity-acp',
    name: 'Mock Antigravity ACP',
    auth: {
      oauth: {
        name: 'Google',
        loginLabel: 'Sign in with Google',
        login: async () => ({ type: 'oauth', access: 'mock', refresh: 'mock', expires: Date.now() + 60000 }),
      },
      apiKey: {
        name: 'API-Schlüssel',
        login: async () => ({ type: 'api_key', key: 'mock' }),
      },
    },
    listModels: () => [],
  });
}
`, 'utf8');

    const tokenDir = path.join(tempDir, 'antigravity-acp-provider', 'gemini', 'antigravity-acp');
    fs.mkdirSync(tokenDir, { recursive: true });
    const tokenFile = path.join(tokenDir, 'acp_token.json');
    const sessionsFile = path.join(tempDir, 'antigravity-acp-provider', 'sessions.json');
    const keepFile = path.join(tempDir, 'antigravity-acp-provider', 'keep.txt');
    fs.writeFileSync(tokenFile, '{"token":"test"}', 'utf8');
    fs.writeFileSync(sessionsFile, '{}', 'utf8');
    fs.writeFileSync(keepFile, 'keep', 'utf8');

    process.env.PI_CODING_AGENT_DIR = tempDir;
    process.env.PI_OFFLINE = '1';
    const pi = managedPi(path.join(os.homedir(), '.pi', 'agent'));
    const { runtime } = await providerRuntime(pi.packageDir);
    const list = await providerList(runtime);
    const mock = list.find(item => item.id === 'mock-antigravity-acp');
    assert.ok(mock, 'extension-registered native provider should be listed');
    assert.equal(mock.name, 'Mock Antigravity ACP');
    assert.deepEqual(mock.methods, [
      { id: 'oauth', label: 'Sign in with Google' },
      { id: 'api_key', label: 'API-Schlüssel' },
    ]);

    clearAntigravityProfileAuth(tempDir);
    assert.equal(fs.existsSync(tokenFile), false);
    assert.equal(fs.existsSync(sessionsFile), false);
    assert.equal(fs.existsSync(keepFile), true);
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    if (previousOffline === undefined) delete process.env.PI_OFFLINE;
    else process.env.PI_OFFLINE = previousOffline;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('antigravityQuotaEvent selects matching model group and converts buckets to Pi Desktop windows', () => {
  const snapshot = {
    at: Date.now(),
    groups: [
      {
        displayName: 'Claude Sonnet / Opus',
        buckets: [
          { window: 'weekly', remainingFraction: 0.9, resetTime: '2026-12-25T00:00:00Z' },
          { window: '5h', remainingFraction: 0.75, resetTime: '2026-12-18T17:00:00Z' },
        ],
      },
      {
        displayName: 'Gemini 4 Neon',
        buckets: [
          { window: 'weekly', remainingFraction: 0.8, resetTime: '2026-12-25T00:00:00Z' },
          { window: '5h', remainingFraction: 0.625, resetTime: '2026-12-18T16:30:00Z' },
        ],
      },
    ],
  };

  const result = antigravityQuotaEvent(snapshot, { provider: 'antigravity-acp', id: 'gemini-4-neon', name: 'Gemini 4 Neon' });
  assert.ok(result);
  assert.equal(result.replaceWindows, true);
  assert.deepEqual(result.windows, [
    {
      label: 'Gemini 4 Neon · Kontingent 1',
      used: 37.5,
      minutes: 300,
      resetsAt: Math.floor(Date.parse('2026-12-18T16:30:00Z') / 1000),
    },
    {
      label: 'Gemini 4 Neon · Kontingent 2',
      used: 20,
      minutes: 10080,
      resetsAt: Math.floor(Date.parse('2026-12-25T00:00:00Z') / 1000),
    },
  ]);

  const fallback = antigravityQuotaEvent(snapshot, { provider: 'antigravity-acp', id: 'unknown-model', name: 'Unknown' });
  assert.equal(fallback.windows.length, 4);
  assert.equal(antigravityQuotaEvent({ at: Date.now(), groups: [] }, null), null);
});

test('subagent routing excludes Antigravity ACP from implicit allowlists and permits explicitly approved read-only roles', () => {
  const antigravity = {
    provider: 'antigravity-acp',
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    type: 'chat',
    input: ['text'],
    contextWindow: 1000000,
    maxTokens: 65536,
    reasoning: true,
  };
  const antigravityCli = { ...antigravity, provider: 'antigravity-acp-cli', id: 'gemini-3-flash' };
  const codex = {
    provider: 'openai-codex',
    id: 'gpt-5.4-mini',
    name: 'GPT-5.4 Mini',
    type: 'chat',
    input: ['text'],
    contextWindow: 400000,
    maxTokens: 32000,
    reasoning: true,
  };
  const models = [antigravity, antigravityCli, codex];

  assert.deepEqual(fixedPolicy({ mode: 'provider', allowed: [], uses: [] }, models, 'antigravity-acp').allowed, []);
  assert.deepEqual(fixedPolicy({ mode: 'all', allowed: [], uses: [] }, models, 'antigravity-acp').allowed, [modelKey(codex)]);

  const onlyAntigravityPolicy = { mode: 'selected', allowed: [modelKey(antigravity)], uses: [] };
  const readOnlyPick = routeSubagent(models, antigravity, onlyAntigravityPolicy, { complexity: 'simple', prompt: 'Inspect files', readOnly: true });
  assert.equal(readOnlyPick?.model.id, 'gemini-4-neon');
  const workerPick = routeSubagent(models, antigravity, onlyAntigravityPolicy, { complexity: 'simple', prompt: 'Edit file', readOnly: false });
  assert.equal(workerPick?.model.id, 'gemini-4-neon');
});

test('subagent-readonly-guard switches Antigravity runtime to default, activates permission tool, blocks writes, and fails closed', async () => {
  const { pathToFileURL } = require('node:url');
  const guardModule = await import(pathToFileURL(path.join(__dirname, '..', 'subagent-readonly-guard.ts')).href);
  const { enforceAntigravityReadOnly, default: registerGuard } = guardModule;
  const runtimeKey = Symbol.for('pi-antigravity-acp:runtime');
  const previous = globalThis[runtimeKey];

  let activeTools = ['read', 'grep', 'find', 'ls'];
  const allTools = [...activeTools, 'antigravity_acp_permission'].map(name => ({ name }));
  const fakePi = {
    handlers: new Map(),
    on(event, fn) { this.handlers.set(event, fn); },
    getActiveTools: () => [...activeTools],
    getAllTools: () => allTools,
    setActiveTools: next => { activeTools = [...next]; },
  };

  try {
    let mode = 'yolo';
    globalThis[runtimeKey] = {
      runtime: {
        getPermissionMode: () => mode,
        setPermissionMode: async next => { mode = next; },
      },
    };
    const failures = [];
    const ok = await enforceAntigravityReadOnly(fakePi, 'antigravity-acp', reason => failures.push(reason));
    assert.equal(ok, true);
    assert.equal(mode, 'default');
    assert.deepEqual(failures, []);
    assert.equal(activeTools.includes('antigravity_acp_permission'), true);

    // Fail closed if the shared Antigravity runtime symbol is unavailable.
    delete globalThis[runtimeKey];
    const missingFailures = [];
    const missingOk = await enforceAntigravityReadOnly(fakePi, 'antigravity-acp', reason => missingFailures.push(reason));
    assert.equal(missingOk, false);
    assert.equal(missingFailures.length, 1);

    // Non-Antigravity providers do not fail closed when the Antigravity runtime is absent.
    const nonAgyFailures = [];
    await enforceAntigravityReadOnly(fakePi, 'openai-codex', reason => nonAgyFailures.push(reason));
    assert.deepEqual(nonAgyFailures, []);

    // Fail closed if setPermissionMode refuses to switch to default.
    globalThis[runtimeKey] = {
      runtime: {
        getPermissionMode: () => 'yolo',
        setPermissionMode: async () => {},
      },
    };
    const stuckFailures = [];
    await enforceAntigravityReadOnly(fakePi, 'antigravity-acp-cli', reason => stuckFailures.push(reason));
    assert.equal(stuckFailures.length, 1);

    // Tool-call hook blocks write/shell tools while permitting read-only tools.
    registerGuard(fakePi);
    const toolCall = fakePi.handlers.get('tool_call');
    assert.equal(toolCall({ toolName: 'read' }), undefined);
    assert.equal(toolCall({ toolName: 'antigravity_acp_permission' }), undefined);
    assert.equal(toolCall({ toolName: 'write' })?.block, true);
    assert.equal(toolCall({ toolName: 'bash' })?.block, true);
  } finally {
    if (previous === undefined) delete globalThis[runtimeKey];
    else globalThis[runtimeKey] = previous;
  }
});

test('extractThinkingActivity translates Antigravity tool and plan updates into short German chat-style labels', () => {
  assert.equal(extractThinkingActivity(''), '');
  assert.equal(extractThinkingActivity('Kurz nachdenken über die Struktur'), 'Pi denkt nach …');
  assert.equal(
    extractThinkingActivity('Überlegung\n[Antigravity tool: Reading renderer.js — in_progress]\n'),
    'Liest renderer.js',
  );
  assert.equal(
    extractThinkingActivity(
      '\n[Antigravity tool: Reading renderer.js — in_progress]\n[Antigravity tool update: Running tests — completed]\nDetails\n',
    ),
    'Pi verarbeitet Ergebnis …',
  );
  assert.equal(
    extractThinkingActivity('\n[Antigravity tool: Running tests — in_progress]\n'),
    'Führt Tests aus',
  );
  assert.equal(
    extractThinkingActivity('\n[Antigravity plan]\n- [completed] Analyse\n- [in_progress] Statuszeile anpassen\n- [pending] Tests\n'),
    'Pi plant …',
  );
  assert.equal(formatLiveDuration(2500), '');
  assert.equal(formatLiveDuration(12_400), '12 s');
  assert.equal(formatLiveDuration(74_000), '1 min 14 s');
  assert.equal(formatLiveStatus('Liest renderer.js', 12_000), 'Liest renderer.js · 12 s');

  // Opaque numeric/UUID toolCallIds in tool_call_update keep the previous readable label while running.
  assert.equal(
    extractThinkingActivity(
      '\n[Antigravity tool: pi-bridge_pi_desktop_subagent — in_progress]\n[Antigravity tool update: 1766060521234567890 — in_progress]\n',
    ),
    'Subagent arbeitet …',
  );
  assert.equal(
    extractThinkingActivity(
      '\n[Antigravity tool: Reading renderer.js — in_progress]\n[Antigravity tool update: 4674d99e-7f9f-4899-a7a7-36b6a1141e4f — completed]\n',
    ),
    'Pi verarbeitet Ergebnis …',
  );
  assert.equal(
    extractThinkingActivity('\n[Antigravity tool update: 987654321012345678 — failed]\n'),
    'Werkzeug fehlgeschlagen',
  );
  // Antigravity ACP emits conversation-uuid:step and 32-char hex toolCallIds on updates.
  assert.equal(
    extractThinkingActivity(
      '\n[Antigravity tool: Running view_file — in_progress]\n[Antigravity tool update: ca24441b-2e7f-4098-9878-809924a8a865:198 — in_progress]\n',
    ),
    'Liest eine Datei',
  );
  assert.equal(
    extractThinkingActivity(
      '\n[Antigravity tool: Running edit_file — in_progress]\n[Antigravity tool update: 4eb639188f26427e9b10c1a4eac2c3e5 — in_progress]\n',
    ),
    'Bearbeitet eine Datei',
  );
  assert.equal(
    extractThinkingActivity('\n[Antigravity tool update: ca24441b-2e7f-4098-9878-809924a8a865:42 — cancelled]\n'),
    'Abgebrochen',
  );
  // Raw PowerShell chains, long commands, Windows paths and cryptic names never leak into the status line.
  assert.equal(
    extractThinkingActivity(
      `\n[Antigravity tool: $ErrorActionPreference = 'Stop'; npm run test:streaming; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE } — in_progress]\n`,
    ),
    'Führt Tests aus',
  );
  assert.equal(
    extractThinkingActivity(
      `\n[Antigravity tool: $arr[0]; ${'x'.repeat(130)} — in_progress]\n`,
    ),
    'Führt einen Terminalbefehl aus',
  );
  assert.equal(
    extractThinkingActivity(
      '\n[Antigravity tool: Editing C:\\Users\\jonas\\.pi\\agent\\desktop\\renderer\\answer-blocks.js — in_progress]\n',
    ),
    'Bearbeitet answer-blocks.js',
  );
  assert.equal(
    extractThinkingActivity('\n[Antigravity tool: opaque_unmapped_tool_xyz — in_progress]\n'),
    'Pi arbeitet …',
  );
});

test('formatPermissionRequest turns raw ACP JSON permission titles into readable German dialogs', () => {
  const raw = 'pi-bridge_pi_desktop_subagent { "kind": "other", "content": [], "rawInput": { "arguments": { "complexity": "simple", "role": "scout", "summary": "Subagenten-Routing analysieren", "task": "Details" } } }';
  assert.deepEqual(formatPermissionRequest(raw), {
    title: 'Freigabe: Subagent',
    message: 'Rolle: scout (simple) · Subagenten-Routing analysieren',
  });
  const cmdRaw = 'run_command { "kind": "execute", "rawInput": { "CommandLine": "npm test" } }';
  assert.deepEqual(formatPermissionRequest(cmdRaw), {
    title: 'Freigabe: Befehl ausführen',
    message: 'Befehl: npm test',
  });
  assert.equal(formatPermissionRequest('Normale Auswahlfrage'), null);
  assert.equal(formatPermissionOption('1. Allow once [allow once]'), 'Einmal erlauben');
  assert.equal(formatPermissionOption('2. Allow always [allow always]'), 'Immer erlauben');
  assert.equal(formatPermissionOption('3. Reject once [reject once]'), 'Einmal ablehnen');
  assert.equal(formatPermissionOption('Andere Option'), 'Andere Option');
});
