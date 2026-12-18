const { test } = require('node:test');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Rpc, managedPi } = require('./rpc.cjs');
const { commandList, parseCommand, findModel, modelInfo, modelUsageInfo } = require('./commands.cjs');
const { contextFiles, readContext, readContextPath, saveContext, projectContextDraft, createProjectContext, createGlobalContext } = require('./context-files.cjs');
const { promptImages } = require('./images.cjs');
const { promptTextSections } = require('./prompt-attachments.cjs');
const { AuthFlow } = require('./provider-auth.cjs');
const { usageHeaders, codexUsageEvent } = require('./usage-headers.cjs');
const { windowIconPixels } = require('./app-icon.cjs');
const { markdownEnter, markdownTokens } = require('./markdown-editor.js');
const { messageAnchor } = require('./renderer/chat-position.js');
const { normalizeFontSettings, normalizeAccent } = require('./renderer/theme-selection.js');

test('continues indentation and Markdown lists, but not inside fenced code', () => {
  const enter = value => {
    const edit = markdownEnter(value, value.length, value.length);
    return value.slice(0, edit.start) + edit.text + value.slice(edit.end);
  };
  assert.equal(enter('  Text'), '  Text\n  ');
  assert.equal(enter('  - [x] Fertig'), '  - [x] Fertig\n  - [ ] ');
  assert.equal(enter('3) Schritt'), '3) Schritt\n4) ');
  assert.equal(enter('  - '), '  ');
  assert.equal(enter('```js\n  - 1'), '```js\n  - 1\n  ');
  assert.equal(enter('```\n```\n- Text'), '```\n```\n- Text\n- ');
  assert.deepEqual(markdownEnter('\n- Text', 0, 0), { start: 0, end: 0, text: '\n' });
});

test('highlights common Markdown markers without altering the input', () => {
  const source = '# Titel\n- [ ] `<tag>`\n```\n# Code\n```\n';
  const tokens = markdownTokens(source);
  assert.equal(tokens.map(([text]) => text).join(''), source);
  assert.deepEqual(tokens.filter(([, kind]) => kind).map(([text]) => text), ['#', '-', '[ ]', '`<tag>`', '```', '```']);
});
const { modelKey, taskLevels, validModelUses, validModelChanges, normalizePolicy, parsePolicy, fixedPolicy, routeSubagent: decideSubagent, subagentThinkingLevel } = require('./subagent-routing.cjs');
const routeSubagent = (...args) => decideSubagent(...args)?.model;
const routingModel = (id, fields = {}) => ({ provider: 'one', id, name: 'Same display name', api: 'openai-completions',
  input: ['text'], contextWindow: 32000, maxTokens: 4096, reasoning: true, ...fields });
const mainModel = routingModel('parent', { cost: { input: 12, output: 48 } });
const simpleTask = { complexity: 'simple', prompt: 'List the relevant files.' };
const complexTask = { complexity: 'complex', prompt: 'Review how the changes survive an interrupted restart.' };
const defaultPolicy = normalizePolicy(undefined), allModels = normalizePolicy({ mode: 'all', allowed: [] });

test('routes only available models allowed by the three subagent policies', () => {
  const budget = routingModel('budget', { reasoning: false, cost: { input: 3, output: 12 } });
  const alternate = routingModel('budget', { provider: 'two', reasoning: false, cost: { input: 1, output: 4 } });
  const models = [mainModel, budget, alternate];
  const selected = normalizePolicy({ mode: 'selected', allowed: [modelKey(alternate), modelKey(alternate), 'invalid'] });
  assert.deepEqual(selected.allowed, [modelKey(alternate)]);
  assert.equal(routeSubagent(models, mainModel, defaultPolicy, simpleTask), budget);
  assert.equal(routeSubagent(models, mainModel, allModels, simpleTask), alternate);
  assert.equal(routeSubagent(models, mainModel, selected, complexTask), alternate);
  assert.equal(routeSubagent([mainModel, budget], mainModel, selected, simpleTask), undefined);
  assert.equal(routeSubagent(models, mainModel, { mode: 'selected', allowed: [] }, complexTask), undefined);
});

test('rejects models that cannot fit or perform the text task', () => {
  const text = routingModel('good-text', { cost: { input: 1, output: 2 } });
  const incomplete = [routingModel('no-window', { contextWindow: undefined }), routingModel('tiny', { contextWindow: 2048 }),
    routingModel('tiny-reply', { maxTokens: 512 }), routingModel('image-input', { input: ['image'] }),
    routingModel('virtual', { api: 'pi-virtual' }), routingModel('virtual-flag', { virtual: true }),
    routingModel('no-tools', { supportsTools: false }), routingModel('generator', { type: 'image' })];
  assert.equal(routeSubagent([...incomplete, text], mainModel, allModels, simpleTask), text);
  assert.equal(routeSubagent(incomplete, mainModel, allModels, simpleTask), undefined);
  const narrow = routingModel('narrow', { contextWindow: 4096, cost: { input: 0.1, output: 0.1 } });
  assert.equal(routeSubagent([narrow, text], mainModel, allModels, simpleTask), narrow);
  assert.equal(routeSubagent([narrow, text], mainModel, allModels, { ...simpleTask, systemPrompt: '🧪 Kontext '.repeat(400) }), text);
});

test('uses both token budgets and compares known prices in mixed catalogs', () => {
  const lowOutputPrice = routingModel('output', { cost: { input: 2, output: 1 } });
  const lowInputPrice = routingModel('input', { cost: { input: 0.1, output: 14 } });
  const unknown = routingModel('free-mini', { cost: { input: 0, output: 0 } });
  const missing = routingModel('negative-price', { cost: { input: -1, output: 1 } });
  const models = [mainModel, unknown, lowInputPrice, missing, lowOutputPrice];
  assert.equal(routeSubagent(models, mainModel, allModels, simpleTask), lowOutputPrice);
  assert.equal(routeSubagent(models, mainModel, allModels, { ...simpleTask, prompt: 'task '.repeat(2000) }), lowInputPrice);
  const knownLowerOverhead = routingModel('neutral-label', { reasoning: false });
  assert.equal(routeSubagent([mainModel, unknown, knownLowerOverhead], mainModel, allModels, simpleTask), knownLowerOverhead);
});

test('prefers reasoning and an eligible current model on complex tasks before cost', () => {
  const budget = routingModel('cheap', { reasoning: false, cost: { input: 0.1, output: 0.1 } });
  const reasoner = routingModel('lower-priced-reasoner', { cost: { input: 1, output: 1 } });
  assert.equal(routeSubagent([budget, reasoner, mainModel], mainModel, allModels, complexTask), mainModel);
  assert.equal(routeSubagent([budget, reasoner], budget, allModels, complexTask), reasoner);
  assert.equal(routeSubagent([budget, reasoner], budget, allModels, simpleTask), budget);
  const a = routingModel('a'), b = routingModel('b');
  for (const models of [[a, b], [b, a]]) {
    assert.equal(routeSubagent(models, mainModel, allModels, complexTask), a);
    assert.equal(routeSubagent(models, mainModel, allModels, simpleTask), a);
  }
});

test('returns the reason from the actual subagent routing decision', () => {
  const budget = routingModel('budget', { reasoning: false, cost: { input: 1, output: 1 } });
  const unknown = routingModel('mystery', { cost: { input: 0, output: 0 } });
  const lightweight = routingModel('lightweight', { reasoning: false });
  const compact = routingModel('catalog-mini');
  const cases = [
    [[mainModel], mainModel, simpleTask, mainModel, 'single-fit'],
    [[budget, unknown], budget, complexTask, unknown, 'reasoning'],
    [[mainModel, unknown], mainModel, complexTask, mainModel, 'current-model'],
    [[mainModel, unknown, budget], mainModel, simpleTask, budget, 'estimated-price'],
    [[mainModel, unknown], mainModel, simpleTask, mainModel, 'known-price'],
    [[mainModel, lightweight], mainModel, simpleTask, lightweight, 'low-effort'],
    [[unknown, compact], mainModel, simpleTask, compact, 'catalog-hint'],
    [[unknown, routingModel('z')], mainModel, simpleTask, unknown, 'compatible'],
  ];
  for (const [pool, parent, task, model, reason] of cases) {
    assert.deepEqual(decideSubagent(pool, parent, allModels, task), { model, reason });
    assert.deepEqual(decideSubagent([...pool].reverse(), parent, allModels, task), { model, reason });
  }
  assert.equal(decideSubagent([unknown], mainModel, { mode: 'selected', allowed: [] }, simpleTask), undefined);
});

test('freezes legacy subagent pools once and rejects later catalog additions, even on a matching tier', () => {
  const other = routingModel('parent', { provider: 'two' }), added = routingModel('new');
  const catalog = [mainModel, other, routingModel('virtual', { virtual: true })];
  for (const [policy, allowed] of [[defaultPolicy, [mainModel]], [allModels, [mainModel, other]]]) {
    const uses = [[modelKey(added), 'simple']];
    const migrated = fixedPolicy({ ...policy, uses }, catalog, mainModel.provider);
    assert.deepEqual(migrated, { mode: 'selected', allowed: allowed.map(modelKey), uses });
    assert.deepEqual(fixedPolicy(migrated, [...catalog, added], other.provider), migrated);
    assert.equal(routeSubagent([added], mainModel, migrated, simpleTask), undefined);
  }
  const empty = fixedPolicy(allModels, [], mainModel.provider);
  assert.deepEqual(fixedPolicy(empty, catalog, mainModel.provider).allowed, []);
});

test('never opts Ollama into subagents through default or legacy rules', () => {
  const local = routingModel(mainModel.id, { provider: 'ollama', supportsTools: true });
  const mixedCase = routingModel('local', { provider: 'Ollama', supportsTools: true });
  const models = [local, mixedCase, mainModel];
  const uses = [[modelKey(local), 'simple']];
  for (const [policy, parent, expected] of [
    [defaultPolicy, local, undefined],
    [parsePolicy({ mode: 'provider', allowed: [], uses }), local, undefined],
    [parsePolicy({ ...allModels, uses }), local, mainModel],
  ]) {
    const frozen = fixedPolicy(policy, models, parent.provider);
    assert.deepEqual(frozen.allowed, expected ? [modelKey(expected)] : []);
    assert.deepEqual(frozen.uses, policy.uses);
    for (const rules of [policy, frozen]) assert.equal(routeSubagent(models, parent, rules, simpleTask), expected);
  }
});

test('keeps explicit Ollama subagent approvals but requires tool support and both token limits', () => {
  const task = { ...simpleTask, prompt: 'abc' };
  const local = routingModel('local', { provider: 'ollama', supportsTools: true, contextWindow: 3841, maxTokens: 768 });
  const sameId = { ...local, provider: mainModel.provider };
  const policy = parsePolicy({ mode: 'selected', allowed: [modelKey(local)], uses: [[modelKey(local), 'simple']] });
  assert.deepEqual(fixedPolicy(policy, [], mainModel.provider), policy);
  assert.deepEqual(decideSubagent([local, sameId], mainModel, policy, task), {
    model: local, reason: 'single-fit', tierMatch: 'assigned',
  });
  assert.equal(routeSubagent([sameId], mainModel, policy, task), undefined);
  for (const invalid of [{ supportsTools: false }, { supportsTools: undefined }, { contextWindow: 3840 },
    { contextWindow: Infinity }, { contextWindow: undefined }, { maxTokens: 767 }, { maxTokens: undefined }]) {
    const models = [{ ...local, ...invalid }, sameId, mainModel];
    assert.equal(routeSubagent(models, mainModel, policy, task), undefined);
    const withFallback = { ...policy, allowed: [...policy.allowed, modelKey(mainModel)] };
    assert.deepEqual(decideSubagent(models, mainModel, withFallback, task), {
      model: mainModel, reason: 'single-fit', tierMatch: 'automatic',
    });
  }
});

test('prefers the exact model tier for all five task levels rather than a cheaper automatic model', () => {
  const assigned = taskLevels.map(level => routingModel(level));
  const auto = routingModel('auto-budget', { reasoning: false, cost: { input: 0.1, output: 0.1 } });
  const policy = parsePolicy({ mode: 'all', allowed: [], uses: assigned.map((model, index) => [modelKey(model), taskLevels[index]]) });
  assert.equal(taskLevels.length, 5);
  for (const [index, complexity] of taskLevels.entries()) {
    assert.deepEqual(decideSubagent([auto, ...assigned], mainModel, policy, { ...simpleTask, complexity }), {
      model: assigned[index], reason: 'single-fit', tierMatch: 'assigned',
    });
  }
});

test('falls back only to eligible automatic models and never bypasses provider/model permissions', () => {
  const sameIdOtherProvider = routingModel('special', { provider: 'two' });
  const marked = routingModel('special');
  const ineligible = routingModel('too-small', { maxTokens: 1024 });
  const auto = routingModel('auto');
  const uses = [[modelKey(marked), 'simple'], [modelKey(sameIdOtherProvider), 'advanced'], [modelKey(ineligible), 'advanced']];
  const task = { ...complexTask, complexity: 'advanced' };
  const pool = [marked, sameIdOtherProvider, ineligible, auto];
  assert.deepEqual(decideSubagent(pool, mainModel, { mode: 'provider', allowed: [], uses }, task), {
    model: auto, reason: 'single-fit', tierMatch: 'automatic',
  });
  assert.equal(routeSubagent(pool, mainModel, { mode: 'all', allowed: [], uses }, task), sameIdOtherProvider);
  assert.equal(routeSubagent(pool, mainModel, { mode: 'selected', allowed: [modelKey(marked), modelKey(ineligible)], uses }, task), undefined);
  assert.equal(routeSubagent(pool, mainModel, { mode: 'selected', allowed: [modelKey(auto)], uses }, task), auto);
});

test('reads legacy policies as automatic and does not normalize invalid saved tiers into permissions', () => {
  const legacy = { mode: 'selected', allowed: [modelKey(mainModel)] };
  assert.deepEqual(parsePolicy(legacy), { ...legacy, uses: [] });
  for (const uses of [null, { parent: 'complex' }, [[modelKey(mainModel), 'invalid']],
    [[modelKey(mainModel), 'simple'], [modelKey(mainModel), 'simple']], [['["one", "parent"]', 'medium']]]) {
    assert.throws(() => parsePolicy({ ...legacy, uses }), /Ungültige Subagent-Einstellungen/);
  }
  assert.equal(validModelUses([[modelKey(mainModel), 'automatic']]), false);
  const key = modelKey(mainModel);
  assert.deepEqual(parsePolicy({ ...legacy, uses: [[key, 'simple']] }).uses, [[key, 'simple']]);
  assert.equal(validModelUses([[key, 'medium'], [key, 'complex']]), true);
  for (const changes of [[[key, ['medium', 'medium']]], [[key, ['automatic']]], [[key, ['medium']], [key, []]]]) {
    assert.equal(validModelChanges(changes), false);
  }
  assert.equal(validModelChanges([[key, []]]), true);
  assert.equal(validModelChanges([[key, ['medium', 'complex']]]), true);
});

test('uses the child’s supported thinking levels for simple and complex tasks', () => {
  const levels = ['off', 'low', 'high'];
  assert.equal(subagentThinkingLevel(levels, 'high', 'simple'), 'off');
  assert.equal(subagentThinkingLevel(levels, 'high', 'complex'), 'high');
  assert.equal(subagentThinkingLevel(levels, 'medium', 'complex'), 'low');
  assert.equal(subagentThinkingLevel(levels, 'xhigh', 'complex'), 'high');
  assert.equal(subagentThinkingLevel(['low', 'high'], 'off', 'complex'), 'low');
  assert.equal(subagentThinkingLevel([], 'medium', 'complex'), undefined);
});

test('creates transparent window logo pixels from accent name', () => {
  const pixels = windowIconPixels('purple', 64);
  assert.ok(pixels instanceof Buffer && pixels.length === 64 * 64 * 4);
  assert.deepEqual([...pixels.subarray(0, 4)], [0, 0, 0, 0]);
  const pixel = (x, y) => [...pixels.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4)];
  assert.deepEqual(pixel(32, 10), [255, 161, 182, 255]);
  assert.deepEqual(pixel(20, 35), [219, 83, 128, 255]);
  assert.deepEqual(pixel(23, 24), [152, 43, 80, 255]);
  assert.notDeepEqual(windowIconPixels('green', 64), pixels);
  assert.equal(windowIconPixels('unknown', 64), null);
});

test('reads Codex account windows from stream events without forwarding unrelated data', () => {
  const data = {
    type: 'codex.rate_limits', metered_limit_name: 'codex',
    rate_limits: { primary: { used_percent: 28.5, window_minutes: 300, reset_at: 1700000010 }, secondary: { used_percent: 0, reset_at: null } },
    credits: { balance: 'not forwarded' },
  };
  assert.deepEqual(codexUsageEvent(data), { windows: [
    { label: 'Kontingent 1', used: 28.5, minutes: 300, resetsAt: 1700000010 },
    { label: 'Kontingent 2', used: 0, minutes: undefined, resetsAt: undefined },
  ] });
  assert.equal(codexUsageEvent({ ...data, metered_limit_name: 'codex_other' }), null);
  assert.equal(codexUsageEvent({ ...data, type: 'response.completed' }), null);
  assert.equal(codexUsageEvent({ ...data, rate_limits: { primary: { used_percent: '40' } } }), null);
});
const { quotaDeadline, counterDeadline, quotaWindowLabels, countdown, stale } = require('./usage-time.js');
const { chatManager, listDesktopChats, normalizedChatName } = require('./chat-sessions.cjs');
const { createChatIndex } = require('./chat-index.cjs');
const { assertProjectLocation, projectIdentityFor, startupProject } = require('./main/project-identity.cjs');

const legacySessionKey = project => createHash('sha256').update(project.toLowerCase()).digest('hex');

test('adds stable project identities without overwriting recents or a damaged registry', () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-project-id-'));
  try {
    const first = path.join(profile, 'project-one'), second = path.join(profile, 'project-two');
    for (const dir of [first, second]) fs.mkdirSync(dir);
    const recent = process.platform === 'win32' ? first.toUpperCase() : first;
    const recentsFile = path.join(profile, 'projects.json');
    fs.writeFileSync(recentsFile, JSON.stringify([recent]));
    const a = projectIdentityFor(profile, first, { recent: [recent] });
    const b = projectIdentityFor(profile, second);
    const general = projectIdentityFor(profile, profile, { general: true });
    assert.equal(a.legacyProjectPath, recent);
    assert.equal(a.sessionKey, legacySessionKey(first));
    assert.equal(general.sessionKey, legacySessionKey('pi-desktop:general'));
    assert.deepEqual(projectIdentityFor(profile, first), a);
    assert.equal(new Set([a.projectId, b.projectId, general.projectId]).size, 3);
    assert.equal(fs.readFileSync(recentsFile, 'utf8'), JSON.stringify([recent]));
    const file = path.join(profile, 'project-identities.json');
    const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete legacy.projects[0].folderId;
    fs.writeFileSync(file, JSON.stringify(legacy));
    assert.deepEqual(projectIdentityFor(profile, first), a, 'an existing ID is retained when adding the folder fingerprint');
    fs.writeFileSync(file, '{invalid');
    assert.throws(() => projectIdentityFor(profile, first), /nicht überschrieben/);
    assert.equal(fs.readFileSync(file, 'utf8'), '{invalid');
  } finally { fs.rmSync(profile, { recursive: true, force: true }); }
});

test('detects an actual move without opening the replacement or rewriting the registry', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-move-')));
  try {
    const profile = path.join(root, 'profile'), first = path.join(root, 'original'), moved = path.join(root, 'renamed');
    const otherParent = path.join(root, 'other-parent'), recent = path.join(otherParent, 'another-project');
    fs.mkdirSync(first);
    fs.mkdirSync(recent, { recursive: true });
    const identity = projectIdentityFor(profile, first);
    if (!identity.folderId) return t.skip('Filesystem does not expose a durable directory fingerprint');
    fs.renameSync(first, moved);
    assert.equal(startupProject(profile, [first, recent]), first, 'startup reports the tracked missing workspace');
    assert.throws(() => assertProjectLocation(identity), { message: new RegExp('Projektordner verschoben:.*renamed') });
    fs.mkdirSync(first);
    const registry = path.join(profile, 'project-identities.json');
    const before = fs.readFileSync(registry);
    assert.throws(() => projectIdentityFor(profile, first), /Projektordner verschoben:.*renamed/);
    assert.throws(() => projectIdentityFor(profile, moved), /Projektordner verschoben:.*renamed/);
    const guard = path.join(__dirname, 'main', 'project-cwd.cjs');
    const args = ['--require', guard, '-e', 'console.log("Application started")'];
    const env = { ...process.env, PI_DESKTOP_EXPECTED_FOLDER_ID: identity.folderId };
    const rejected = spawnSync(process.execPath, args, { cwd: first, env, encoding: 'utf8' });
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /hat sich beim Start geändert/);
    assert.equal(rejected.stdout, '');
    const matches = spawnSync(process.execPath, args, { cwd: moved, env, encoding: 'utf8' });
    assert.equal(matches.status, 0);
    assert.equal(matches.stdout.trim(), 'Application started');
    const movedAgain = path.join(otherParent, 'moved-project');
    fs.renameSync(moved, movedAgain);
    assert.throws(() => assertProjectLocation(identity), /fehlt oder wurde ersetzt/);
    assert.throws(() => assertProjectLocation(identity, [recent]), /Projektordner verschoben:.*moved-project/);
    assert.deepEqual(fs.readFileSync(registry), before);
    fs.rmdirSync(first);
    fs.renameSync(movedAgain, first);
    assert.doesNotThrow(() => assertProjectLocation(identity));
    assert.deepEqual(projectIdentityFor(profile, first), identity);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('lists, opens and renames project-scoped chats through the background index', async () => {
  const index = createChatIndex();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-chats-'));
  try {
    const project = fs.realpathSync(dir);
    const profile = path.join(project, 'profile');
    const sessions = path.join(profile, 'sessions', legacySessionKey(project)), other = path.join(project, 'other');
    fs.mkdirSync(other);
    const { packageDir } = managedPi(path.resolve(__dirname, '..'));
    const manager = await chatManager(packageDir);
    function save(cwd, message) {
      const session = manager.create(cwd, sessions);
      session.appendMessage({ role: 'user', content: [{ type: 'text', text: message }], timestamp: Date.now() });
      session.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'Reply' }], timestamp: Date.now(), provider: 'fixture', api: 'openai-completions', model: 'fixture', stopReason: 'stop', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
      return session;
    }
    const own = save(project, 'First\nmessage'), foreign = save(other, 'Other project');
    const id = own.getSessionId(), otherId = foreign.getSessionId();
    const original = own.getSessionFile(), backup = path.join(profile, 'legacy-session-backup.jsonl');
    fs.copyFileSync(original, backup);
    const identity = projectIdentityFor(profile, project);
    const registeredSessions = path.join(profile, 'sessions', identity.sessionKey);
    const rows = await index.list(packageDir, project, registeredSessions);
    assert.deepEqual(await index.list(packageDir, project, path.join(profile, 'missing')), []);
    assert.deepEqual(rows, await listDesktopChats(manager, project, registeredSessions));
    assert.deepEqual(fs.readFileSync(original), fs.readFileSync(backup));
    assert.deepEqual(rows.map(({ id, preview }) => ({ id, preview })), [{ id, preview: 'First message' }]);
    const file = await index.resolve(packageDir, project, sessions, id);
    assert.equal(file, fs.realpathSync(own.getSessionFile()));
    await assert.rejects(index.resolve(packageDir, project, sessions, otherId), /nicht mehr verfügbar/);
    await index.rename(packageDir, project, sessions, id, normalizedChatName(' Renamed\nchat '));
    const renamed = manager.open(file, sessions);
    assert.equal(renamed.getSessionName(), 'Renamed chat');
    assert.equal(renamed.getSessionId(), id);
    assert.deepEqual(renamed.getEntries().filter(entry => entry.type === 'message'), own.getEntries().filter(entry => entry.type === 'message'));
  } finally {
    await index.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('serializes only known model limits and positive catalog rates, without inferring billing', () => {
  const thinking = { level: 'low', levels: ['off', 'low'] };
  const model = { provider: 'fixture', id: 'm', name: 'Demo', input: ['text', 'image'], contextWindow: 32000,
    maxTokens: 2048, api: 'openai-completions', baseUrl: 'https://example.invalid', billing: 'unverified',
    cost: { input: 2, output: 5, cacheRead: 0, cacheWrite: -1, tiers: [{ inputTokensAbove: 10000 }] } };
  assert.deepEqual(modelUsageInfo(model, thinking), { id: 'm', provider: 'fixture', name: 'Demo', supportsImages: true,
    contextWindow: 32000, maxOutput: 2048, thinking, prices: { input: 2, output: 5 }, tieredPrices: true });
  const sparse = modelUsageInfo({ id: 'm', provider: 'other', contextWindow: 0, maxTokens: Infinity, cost: { input: 0, output: NaN } });
  assert.equal(sparse.supportsImages, undefined);
  assert.equal(sparse.contextWindow, undefined);
  assert.equal(sparse.maxOutput, undefined);
  assert.deepEqual(sparse.prices, {});
  assert.equal(sparse.thinking, undefined);
  assert.equal(modelUsageInfo({ id: 'unknown', provider: 'unknown' }), null);
});

test('calculates quota deadlines from the actual response time and never assumes a refill', () => {
  const observed = 1700000000000;
  assert.equal(quotaDeadline({ resetsAt: 1700000010, resetAfter: 30 }, observed), observed + 10000);
  assert.equal(quotaDeadline({ resetAfter: 5 }, observed), observed + 5000);
  assert.equal(quotaDeadline({}, observed), undefined);
  assert.equal(counterDeadline('1m500ms', observed), observed + 60500);
  assert.equal(counterDeadline('10', observed), observed + 10000);
  assert.equal(counterDeadline('invalid', observed), undefined);
  assert.equal(countdown(observed + 5000, observed + 4000), 'Reset in 1 Sek.');
  assert.equal(countdown(observed + 5000, observed + 5000), stale);
});

test('labels quota windows from their reported duration, without guessing missing windows', () => {
  const labels = quotaWindowLabels([
    { label: 'Kontingent 1', minutes: 300 }, { label: 'Kontingent 2', minutes: 10080 }
  ]);
  assert.deepEqual(labels, [
    { short: '5 h', full: 'Kontingent 1 (5 Stunden)' }, { short: '7 T', full: 'Kontingent 2 (7 Tage)' }
  ]);
  assert.deepEqual(quotaWindowLabels([{ label: 'Kontingent 2' }]), [{ short: 'K2', full: 'Kontingent 2 (Dauer nicht gemeldet)' }]);
  assert.deepEqual(quotaWindowLabels([{ minutes: 90 }, { minutes: 90 }]).map(item => item.short), ['K1 90 min', 'K2 90 min']);
});

test('reports only published usage limits and keeps unknown quotas unknown', () => {
  assert.equal(usageHeaders({ authorization: 'private', 'x-unknown-quota': '99' }, 200), null);
  const report = usageHeaders({
    'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-requests': '42', 'x-ratelimit-reset-requests': '5m10s',
    'x-codex-primary-used-percent': '15.5', 'x-codex-primary-window-minutes': '300', 'x-codex-primary-reset-after-seconds': '25',
    'anthropic-ratelimit-input-tokens-remaining': '0', 'anthropic-ratelimit-input-tokens-reset': 'broken value',
    'retry-after': '12', authorization: 'private',
  }, 429);
  assert.deepEqual(report.counters[0], { label: 'Anfragen', limit: 100, remaining: 42, reset: '5m10s' });
  assert.equal(report.counters[1].remaining, 0);
  assert.equal(report.counters[1].reset, undefined);
  assert.equal(report.windows[0].used, 15.5);
  assert.equal(report.windows[0].minutes, 300);
  assert.equal(report.windows[0].resetAfter, 25);
  assert.equal(report.retryAfter, 12);
  assert.doesNotMatch(JSON.stringify(report), /authorization|private|broken/);
});

test('validates screenshot type, size envelope and file signature', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII=';
  const image = { mimeType: 'image/png', data: png };
  assert.deepEqual(promptImages([image]), [{ ...image, type: 'image' }]);
  assert.throws(() => promptImages(Array(5).fill(image)), /vier/);
  assert.throws(() => promptImages([{ ...image, mimeType: 'image/jpeg' }]), /Ungültiger Screenshot/);
  assert.throws(() => promptImages([{ ...image, mimeType: 'image/svg+xml' }]), /Nur PNG/);
});

test('validates text file and weblink prompt sections without fetching links', () => {
  assert.deepEqual(promptTextSections([
    { kind: 'file', name: 'a.txt', text: 'Hallo' },
    { kind: 'link', url: 'https://example.com/x?y=1' },
  ]), ['Datei: a.txt\n\nHallo', 'Weblink: https://example.com/x?y=1']);
  assert.deepEqual(promptTextSections(undefined), []);
  assert.throws(() => promptTextSections([{ kind: 'link', url: 'javascript:alert(1)' }]), /http/);
  assert.throws(() => promptTextSections([{ kind: 'link', url: 'https://user:pass@example.com/' }]), /http/);
  assert.throws(() => promptTextSections([{ kind: 'link', url: 'keine url' }]), /Ungültiger Weblink/);
  assert.throws(() => promptTextSections([{ kind: 'file', name: 'big.txt', text: 'x'.repeat(128 * 1024 + 1) }]), /128 KiB/);
  assert.throws(() => promptTextSections([{ kind: 'file', name: 'leer.txt', text: '  ' }]), /leerer/);
  assert.throws(() => promptTextSections([{ kind: 'image', name: 'x.png' }]), /Ungültige Datei/);
});

test('keeps auth answers out of notifications and cancels outstanding input', async () => {
  const events = [];
  const flow = new AuthFlow(event => events.push(event));
  try {
    flow.notify({ type: 'auth_url', url: 'https://example.com/login' });
    const link = events.at(-1).links[0];
    flow.notify({ type: 'progress', message: 'Waiting' });
    assert.equal(flow.links.get(link.id), 'https://example.com/login');
    assert.equal(flow.link('file:///secret', 'invalid'), null);
    const reply = flow.prompt({ type: 'secret', message: 'API key' });
    const id = events.at(-1).id;
    flow.reply('other-id', 'not accepted');
    flow.reply(id, 'mock-secret-value');
    assert.equal(await reply, 'mock-secret-value');
    assert.doesNotMatch(JSON.stringify(events), /mock-secret-value/);
    const pending = flow.prompt({ type: 'text', message: 'Next' });
    flow.cancel();
    await assert.rejects(pending, /abgebrochen/);
    assert.equal(events.at(-1).type, 'auth_prompt_closed');
  } finally { flow.close(); }
});

const contextNonce = '00000000-0000-0000-0000-000000000001';

test('loads Pi’s effective AGENTS files and reloads them without a model request', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-context-'));
  const agentDir = path.join(dir, 'config');
  const parent = path.join(dir, 'parent');
  const project = path.join(parent, 'project');
  const child = path.join(project, 'child');
  fs.mkdirSync(child, { recursive: true });
  fs.mkdirSync(agentDir);
  const files = [path.join(agentDir, 'AGENTS.md'), path.join(parent, 'AGENTS.md'), path.join(project, 'AGENTS.override.md')];
  for (const file of [...files, path.join(project, 'AGENTS.md'), path.join(child, 'AGENTS.md')]) fs.writeFileSync(file, 'Context\n');
  const { cli, root } = managedPi(path.resolve(__dirname, '..'));
  const events = [];
  const client = new Rpc(process.execPath, [cli, '--mode', 'rpc', '--no-approve', '--no-session', '--extension', path.join(__dirname, 'desktop-bridge.ts')], {
    cwd: project, env: { ...process.env, PI_MANAGED_INSTALL_ROOT: root, PI_CODING_AGENT_DIR: agentDir },
  }, event => events.push(event));
  try {
    const commands = (await client.request('get_commands')).commands.map(command => command.name);
    assert.ok(commands.includes('desktop-internal-context'), `Bridge did not load: ${client.stderr}`);
    async function readLoadedFiles() {
      events.length = 0;
      const marker = `pi-desktop:context:${contextNonce}:`;
      const result = await client.request('prompt', { message: `/desktop-internal-context ${contextNonce}` });
      assert.equal(result.disposition, 'handled');
      const report = events.find(event => event.method === 'notify' && event.message.startsWith(marker));
      assert.ok(report, 'Expected a context files report');
      const { directory, files } = JSON.parse(report.message.slice(marker.length));
      assert.equal(fs.realpathSync(directory), fs.realpathSync(agentDir));
      assert.deepEqual([...contextFiles(files, fs.realpathSync(project), directory).values()].map(file => file.scope), ['global', 'parent', 'project']);
      return files;
    }
    assert.deepEqual((await readLoadedFiles()).map(file => fs.realpathSync(file)), files.map(file => fs.realpathSync(file)));
    fs.rmSync(files[2]);
    assert.equal((await client.request('prompt', { message: '/desktop-internal-reload' })).disposition, 'handled');
    assert.ok(!events.some(event => event.type === 'extension_error'));
    assert.deepEqual((await readLoadedFiles()).map(file => fs.realpathSync(file)), [...files.slice(0, 2), path.join(project, 'AGENTS.md')].map(file => fs.realpathSync(file)));
    assert.deepEqual((await client.request('get_messages')).messages, []);
  } finally {
    await client.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('recognizes a global context through a directory alias and distinguishes outside targets', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-scope-')));
  try {
    const project = path.join(dir, 'project'), global = path.join(dir, 'config'), outside = path.join(dir, 'outside');
    const alias = path.join(project, 'alias');
    for (const directory of [project, global, outside]) fs.mkdirSync(directory);
    fs.symlinkSync(global, alias, 'junction');
    for (const directory of [global, outside]) fs.writeFileSync(path.join(directory, 'AGENTS.md'), 'Fixture');
    const files = contextFiles([path.join(alias, 'AGENTS.md'), path.join(outside, 'AGENTS.md')], project, global);
    assert.deepEqual([...files.values()].map(file => file.scope), ['global', 'external']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('creates AGENTS.md only in the project root and never replaces an existing variant', () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-create-')));
  try {
    const child = path.join(dir, 'child');
    const filename = path.join(dir, 'AGENTS.md');
    fs.mkdirSync(child);
    fs.writeFileSync(path.join(child, 'AGENTS.md'), 'Child rules');
    fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'Fallback');
    assert.deepEqual(projectContextDraft(dir), { name: filename, fallback: 'CLAUDE.md' });
    assert.equal(fs.existsSync(filename), false);
    fs.writeFileSync(path.join(dir, 'AGENTS.override.md'), 'Override rules');
    assert.equal(projectContextDraft(dir), null);
    assert.throws(() => createProjectContext(dir, 'New rules'), /bereits/);
    fs.rmSync(path.join(dir, 'AGENTS.override.md'));
    const created = createProjectContext(dir, '# New rules\r\n');
    assert.equal(created.name, filename);
    assert.equal(readContext(created).revision, created.revision);
    assert.equal(fs.readFileSync(filename, 'utf8'), '# New rules\n');
    assert.equal(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8'), 'Fallback');
    assert.throws(() => createProjectContext(dir, 'Replacement'), /bereits/);
    assert.equal(fs.readFileSync(filename, 'utf8'), '# New rules\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('context edits preserve BOM/CRLF and reject external modifications', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-edit-'));
  try {
    const filename = path.join(dir, 'AGENTS.md');
    fs.writeFileSync(filename, '\uFEFFOne\r\nTwo\r\n');
    const entries = contextFiles([filename, filename, path.join(dir, 'README.md')], fs.realpathSync(dir), path.join(dir, 'config'));
    assert.equal(entries.size, 1);
    const [file] = entries.values();
    const { content, revision } = readContext(file);
    assert.equal(content, 'One\r\nTwo\r\n');
    for (const scope of ['parent', 'external']) {
      assert.throws(() => saveContext({ ...file, scope }, revision, 'Read-only edit'), /schreibgeschützt/);
      assert.equal(readContext(file).revision, revision);
    }
    const saved = saveContext(file, revision, 'Three\nFour\n');
    assert.equal(saved.changed, true);
    assert.equal(saved.revision, readContext(file).revision);
    assert.equal(fs.readFileSync(filename, 'utf8'), '\uFEFFThree\r\nFour\r\n');
    assert.throws(() => saveContext(file, revision, 'Outdated edit'), /außerhalb/);
    assert.throws(() => readContext(undefined), /Datei hat sich geändert/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the editor and Allgemein share the same UTF-8 limit for global instructions', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-global-limit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bytes = 2 * 1024 * 1024;
  const ascii = 'a'.repeat(bytes);
  assert.throws(() => createGlobalContext(dir, ascii + 'b'), /2 MB/);
  const file = createGlobalContext(dir, ascii);
  assert.equal(readContextPath(file.name).content, ascii);
  assert.throws(() => createGlobalContext(dir, 'replacement'), /bereits/);
  const maxUtf8 = 'é'.repeat(bytes / 2);
  const saved = saveContext(file, file.revision, maxUtf8);
  assert.equal(readContextPath(file.name).content, maxUtf8);
  assert.throws(() => saveContext(file, saved.revision, maxUtf8 + 'é'), /2 MB/);
  fs.appendFileSync(file.name, 'é');
  assert.throws(() => readContextPath(file.name), /2 MB/);
});

test('derives distinct message anchors across duplicates without storing the message text', () => {
  const first = { role: 'user', timestamp: 100, content: [{ type: 'text', text: 'Fixture body' }] };
  const second = { ...first, content: [{ type: 'text', text: 'Another fixture body' }] };
  const replay = messages => { const seen = new Map(); return messages.map(message => messageAnchor(message, seen)); };
  const keys = replay([first, second, first]);
  assert.equal(new Set(keys).size, 3);
  assert.deepEqual(replay([{ ...second, timestamp: 99 }, first, second, first]).slice(1), keys);
  assert.ok(keys.every(key => !key.includes('Fixture')));
});

test('migrates legacy accents from old theme values', () => {
  assert.equal(normalizeAccent('design', 'blue'), 'purple');
  assert.equal(normalizeAccent(null, 'studio'), 'purple');
  assert.equal(normalizeAccent(null, 'terminal'), 'purple');
  assert.equal(normalizeAccent(null, 'nordlicht'), 'purple');
  assert.equal(normalizeAccent(null, 'blue'), 'blue');
  assert.equal(normalizeAccent('orange', 'terminal'), 'orange');
  assert.equal(normalizeAccent('green', 'studio'), 'green');
  assert.equal(normalizeAccent('pink', 'terminal'), 'pink');
  assert.equal(normalizeAccent(null, 'unknown'), 'purple');
});

test('normalizes font family and clamps font size to the offered range', () => {
  assert.deepEqual(normalizeFontSettings('serif', '18'), { family: 'serif', size: 18 });
  assert.deepEqual(normalizeFontSettings('mono', 99), { family: 'mono', size: 18 });
  assert.deepEqual(normalizeFontSettings('unknown', 3), { family: 'design', size: 13 });
  assert.deepEqual(normalizeFontSettings(null, null), { family: 'design', size: 15 });
});

test('merges Pi resources with desktop commands and recognizes slash input', () => {
  const commands = commandList([
    { name: 'model', source: 'extension' },
    { name: 'desktop', source: 'extension', sourceInfo: { path: 'not sent' } },
    { name: 'review', source: 'prompt', description: 'Review changes' },
    { name: 'skill:example', source: 'skill' },
  ]);
  assert.equal(commands.filter(command => command.name === 'model').length, 1);
  assert.equal(commands.find(command => command.name === 'model').source, 'desktop');
  assert.equal(commands.find(command => command.name === 'settings').unavailable, true);
  assert.equal(commands.find(command => command.name === 'review').description, 'Review changes');
  assert.equal(commands.find(command => command.name === 'desktop').sourceInfo, undefined);
  assert.ok(commands.some(command => command.name === 'skill:example'));
  assert.deepEqual(parseCommand(' /compact  first\nsecond '), { name: 'compact', args: 'first\nsecond' });
  assert.deepEqual(parseCommand('/skill:example'), { name: 'skill:example', args: '' });
  assert.equal(parseCommand('/src/app.js'), null);
});

test('ignores a missing model or Pi’s unknown placeholder without hiding other models', () => {
  assert.equal(modelInfo(null), undefined);
  assert.equal(modelInfo({ id: 'unknown', provider: 'unknown', name: 'unknown' }), undefined);
  assert.equal(modelInfo({ id: 'test' }), undefined);
  assert.deepEqual(modelInfo({ id: 'unknown', provider: 'custom' }), { id: 'unknown', provider: 'custom', name: 'unknown' });
});

test('model lookup prefers a qualified id and leaves ambiguous ids unresolved', () => {
  const first = modelInfo({ id: 'my/model', provider: 'one', baseUrl: 'not sent' });
  const second = modelInfo({ id: 'my/model', provider: 'two', name: 'Other' });
  assert.deepEqual(first, { id: 'my/model', provider: 'one', name: 'my/model' });
  assert.deepEqual(findModel([first, second], 'ONE/my/model'), [first]);
  assert.deepEqual(findModel([first, second], 'my/model'), [first, second]);
  assert.deepEqual(findModel([first, second], 'unknown'), []);
});

test('correlates concurrent requests, retains Unicode separators and streams events', async t => {
  const script = `
    let buffer = '';
    process.stdin.setEncoding('utf8').on('data', chunk => {
      const lines = (buffer + chunk).split('\\n');
      buffer = lines.pop();
      for (const line of lines) {
        const { id, type, value } = JSON.parse(line);
        if (type === 'abort') continue;
        setTimeout(() => {
          process.stdout.write(JSON.stringify({ type: 'notice', value }) + '\\n');
          process.stdout.write(JSON.stringify({ type: 'response', id, success: type !== 'fail', error: 'expected error', data: value }) + '\\r\\n');
        }, type === 'slow' ? 45 : 0);
      }
    });`;
  const events = [];
  const client = new Rpc(process.execPath, ['-e', script], {}, event => events.push(event));
  t.after(() => client.stop());
  const text = 'Grüße\u2028Pi\u2029✓';
  const slow = client.request('slow', { value: text });
  assert.equal(await client.request('fast', { value: 'fast' }), 'fast');
  assert.equal(await slow, text);
  assert.deepEqual(events.map(event => event.value), ['fast', text]);
  await assert.rejects(client.request('fail'), /expected error/);
});

test('rejects outstanding requests on Pi exit', async t => {
  const client = new Rpc(process.execPath, ['-e', 'process.exit(3)'], {}, () => {}, () => {});
  t.after(() => client.stop());
  await assert.rejects(client.request('get_state'), /\(3\)/);
});

test('installed Pi starts in the selected directory with a fresh desktop session', async () => {
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-test-'));
  const sessions = path.join(project, 'sessions');
  const { cli, root } = managedPi(path.resolve(__dirname, '..'));
  const client = new Rpc(process.execPath, [cli, '--mode', 'rpc', '--no-approve', '--extension', path.join(__dirname, 'pi-desktop.ts'), '--session-dir', sessions, '--continue'], {
    cwd: project, env: { ...process.env, PI_MANAGED_INSTALL_ROOT: root, PI_CODING_AGENT_DIR: project, PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' },
  }, () => {}, () => {});
  try {
    const state = await client.request('get_state');
    assert.equal(state.isStreaming, false);
    assert.deepEqual((await client.request('get_messages')).messages, []);
    assert.ok((await client.request('get_commands')).commands.some(command => command.name === 'desktop'));
    assert.ok(Array.isArray((await client.request('get_available_models')).models));
    const { levels } = await client.request('get_available_thinking_levels');
    assert.ok(levels.includes(state.thinkingLevel), 'Pi should report its active level as available');
    assert.equal((await client.request('prompt', { message: '/desktop' })).disposition, 'handled');
    assert.deepEqual((await client.request('get_messages')).messages, []);
    await client.request('new_session');
    assert.notEqual((await client.request('get_state')).sessionId, state.sessionId);
  } finally {
    await client.stop();
    fs.rmSync(project, { recursive: true, force: true });
  }
});
