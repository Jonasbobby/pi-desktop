const { contextBridge } = require('electron');

const model = { provider: 'offline', id: 'test', name: 'Testmodell mit sehr langem Anzeigenamen für schmale Fenster' };
const chats = Array.from({ length: 10 }, (_, index) => ({ id: `chat-${index}`, name: `Testchat ${index}`, preview: 'Beispieltext', updated: 1700000000000 }));
const state = {
  cwd: 'C:/layout-fixture/main', projects: ['C:/layout-fixture/main', ...Array.from({ length: 10 }, (_, index) => `C:/layout-fixture/project-${index}`)],
  projectId: 'fixture-main', legacyProjectPath: 'C:/layout-fixture/main',
  messages: Array.from({ length: 24 }, (_, index) => ({ role: 'assistant', content: `Testantwort ${index}` })),
  sessionId: chats[0].id, sessionSaved: true, models: [model], model, thinking: { level: 'low', levels: ['off', 'low', 'high'] }, commands: []
};
let onEvent, fixtureSessionId = state.sessionId, pendingPrompt, releaseRuntimeCheck, checks = 0, installs = 0;
let runtimeReply = { status: 'error', current: '1.10.0' }, holdRuntimeCheck = false;
const extensionPackages = [];
let extensionDecision = 'default';
let usageReply, holdUsage = false, releaseUsage;
const stops = [], prompts = [], promptCalls = [], replies = [], copiedCode = [], copiedAnswers = [], savedSubagentPolicies = [], removedProjects = [];
let subagentPolicy = { mode: 'selected', allowed: [JSON.stringify(['offline', 'test']), JSON.stringify(['offline', 'retired'])], uses: [] };
const savedModelUses = [];
const mediaRequests = [];
const pixel = { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' };
let agentTemplates = [];
const favoriteOrdinalsFixture = new Set();
let favorites = [{ projectId: 'fixture-main', chatId: 'chat-0', entryId: 'fixture-entry', checksum: 'a'.repeat(64),
  preview: 'Testantwort 0 als gespeicherter Ausschnitt', projectLabel: 'main', chatName: 'Testchat 0',
  model: 'test', provider: 'offline', timestamp: 1700000000000, createdAt: 1700000000000, status: 'ready', ordinal: 0 }];
let chatOrg = { chats: {}, groups: [] };
const chatChecklists = new Map(), checklistWrites = [];
const availableModels = [model, { ...model, provider: 'alternative' }, { ...model, id: 'second-test' },
  { id: 'unique', provider: 'third-provider', name: 'Eindeutiger Modellname' }];
contextBridge.exposeInMainWorld('pi', {
  init: async () => {
    localStorage.setItem('pi-desktop-hidden-models', JSON.stringify([JSON.stringify(['offline', 'second-test'])]));
    return { ...state, models: [model, availableModels[2]] };
  },
  chats: async () => ({ chats, activeId: fixtureSessionId }),
  'window-icon': async accent => { windowAccent = accent; },
  link: async href => { mediaRequests.push(['link', href]); },
  'chat-image': async href => { mediaRequests.push(['image', href]); return pixel; },
  'copy-code': async source => { copiedCode.push(source); },
  'copy-answer': async text => { copiedAnswers.push(text); },
  'pi-update-check': async () => {
    checks++;
    if (holdRuntimeCheck) await new Promise(resolve => { releaseRuntimeCheck = resolve; });
    return runtimeReply;
  },
  'pi-update-install': async () => { installs++; return { version: runtimeReply.latest }; },
  'extensions-status': async () => ({ packages: extensionPackages, project: { id: state.projectId, path: state.cwd, decision: extensionDecision } }),
  'extensions-package': async (action, source) => {
    if (action === 'install') extensionPackages.push(`npm:${source}`);
    else extensionPackages.splice(extensionPackages.indexOf(source), 1);
    return {};
  },
  'extensions-trust': async (id, decision) => {
    if (id !== state.projectId) throw new Error('Andere Projekt-ID als erwartet');
    extensionDecision = decision;
    return {};
  },
  abort: async mode => { stops.push(mode); },
  reply: async (id, answer) => { replies.push({ id, answer }); },
  providers: async () => [{ id: 'offline', name: 'Testanbieter', methods: [] }],
  'subagent-policy': async () => subagentPolicy,
  'subagent-policy-save': async ({ changes, tiers, ...policy }) => {
    if (tiers && typeof tiers === 'object') {
      const levels = ['trivial', 'simple', 'medium', 'complex', 'advanced'];
      const normalized = Object.fromEntries(levels.map(level => [level, [...(tiers[level] || [])]]));
      const allowed = [];
      const seen = new Set();
      const uses = [];
      for (const level of levels) {
        for (const key of normalized[level]) {
          if (!seen.has(key)) { seen.add(key); allowed.push(key); }
          uses.push([key, level]);
        }
      }
      subagentPolicy = { mode: 'selected', allowed, uses, tiers: normalized };
      savedSubagentPolicies.push(subagentPolicy);
      return subagentPolicy;
    }
    savedSubagentPolicies.push(policy);
    if (changes?.length) savedModelUses.push(changes);
    const changed = new Set((changes || []).map(([key]) => key));
    const uses = subagentPolicy.uses.filter(([key]) => !changed.has(key));
    for (const [key, levels] of changes || []) for (const level of levels) uses.push([key, level]);
    subagentPolicy = { ...policy, uses };
    return subagentPolicy;
  },
  'agent-templates-list': async () => agentTemplates,
  'agent-templates-summary': async () => agentTemplates.map(({ instructions, ...template }) => template),
  'agent-template-apply': async id => {
    const { instructions, ...activeTemplate } = agentTemplates.find(template => template.id === id);
    return { activeTemplate, model: { ...model, provider: activeTemplate.provider, id: activeTemplate.modelId }, thinking: { level: activeTemplate.thinkingLevel, levels: ['off'] } };
  },
  'agent-template-clear': async () => {},
  'agent-template-models': async () => [{ ...model, levels: ['off', 'high'] }, { ...model, provider: 'alternative', levels: ['off'] }],
  'agent-template-save': async draft => {
    const id = draft.id ?? 'fixture-template';
    agentTemplates = [{ ...draft, id }];
    return { id, templates: agentTemplates };
  },
  'agent-template-delete': async id => { agentTemplates = agentTemplates.filter(item => item.id !== id); return agentTemplates; },
  'project-remove': async project => { removedProjects.push(project); return state.projects.filter(item => item !== project); },
  'project-relink': async () => null,
  'chat-rename': async (id, name) => {
    chats.find(chat => chat.id === id).name = name;
    return name;
  },
  'chat-org-get': async () => chatOrg,
  'chat-org-set': async (_projectId, chatId, patch) => {
    const entry = { ...(chatOrg.chats[chatId] ?? {}) };
    if (Object.hasOwn(patch, 'pinned')) patch.pinned ? entry.pinned = true : delete entry.pinned;
    if (Object.hasOwn(patch, 'group')) patch.group ? entry.group = patch.group : delete entry.group;
    if (Object.hasOwn(patch, 'title')) patch.title ? entry.title = patch.title : delete entry.title;
    if (entry.group && !chatOrg.groups.includes(entry.group)) chatOrg.groups.push(entry.group);
    if (Object.keys(entry).length) chatOrg.chats[chatId] = entry; else delete chatOrg.chats[chatId];
    return chatOrg;
  },
  'chat-checklists-get': async (projectId, chatId) => ({ ...(chatChecklists.get(`${projectId}:${chatId}`) || {}) }),
  'chat-checklist-set': async (projectId, chatId, itemKey, checked) => {
    checklistWrites.push({ projectId, chatId, itemKey, checked });
    const scope = `${projectId}:${chatId}`;
    const entry = { ...(chatChecklists.get(scope) || {}) };
    if (checked === null) delete entry[itemKey];
    else entry[itemKey] = checked;
    chatChecklists.set(scope, entry);
    return { ...entry };
  },
  'favorites-for-chat': async () => [],
  'favorites-list': async () => favorites,
  'favorite-toggle': async request => {
    const favorite = !favoriteOrdinalsFixture.has(request.ordinal);
    if (favorite) favoriteOrdinalsFixture.add(request.ordinal); else favoriteOrdinalsFixture.delete(request.ordinal);
    return { favorite, entryId: `fixture-${request.ordinal}`, ordinal: request.ordinal };
  },
  'favorite-remove': async (projectId, chatId, entryId) => {
    favorites = favorites.filter(favorite => favorite.entryId !== entryId);
    return { favorite: false, entryId };
  },
  'favorite-open': async () => state,
  'git-branch': async () => 'feature/demo',
  'git-status': async () => ({ status: 'ready', branch: 'feature/demo', files: [
    { path: 'example.txt', label: 'example.txt', index: 'M', worktree: 'M' },
  ] }),
  'git-push-target': async () => ({ status: 'ready', key: 'target', remote: 'origin', url: 'https://example.invalid/repo', branch: 'feature/demo', destination: 'main' }),
  'git-push-preview': async key => key === 'target' ? { status: 'ready', revision: 'checked', base: 'a'.repeat(40), head: 'b'.repeat(40),
    commits: [{ oid: 'b'.repeat(40), subject: 'Demo <test>' }] } : { status: 'changed' },
  'git-push-confirm': async (key, revision) => ({ status: key === 'target' && revision === 'checked' ? 'cancelled' : 'changed' }),
  usage: async () => {
    const reply = usageReply;
    if (holdUsage) await new Promise(resolve => { releaseUsage = resolve; });
    return reply;
  },
  'set-model': async (provider, id) => ({
    model: availableModels.find(item => item.provider === provider && item.id === id), thinking: state.thinking
  }),
  prompt: async (...args) => {
    promptCalls.push(args);
    const text = args[0];
    prompts.push(text);
    if (text.startsWith('Draft submission: ')) {
      await new Promise((resolve, reject) => {
        pendingPrompt = success => success ? resolve() : reject(new Error('Fixture submission rejected'));
      });
    }
    return { disposition: text === '/session' ? 'handled' : 'started' };
  },
  'performance-settings-get': async () => ({
    maxLoadedProjects: 3,
    minLoadedProjects: 1,
    maxAllowedProjects: 6,
    idleTimeoutMinutes: 15,
    systemMemoryMb: 16384,
    estimatedPerProjectMb: { low: 110, typical: 150, high: 220, general: 70 },
    measuredAverageMb: 140,
    activeProject: { projectId: 'fixture-main', label: 'main', cwd: state.cwd, general: false, temporary: false, memoryMb: 140 },
    pooledProjects: [{ projectId: 'fixture-bg', label: 'project-0', cwd: 'C:/layout-fixture/project-0', general: false, memoryMb: 135, lastUsedAt: Date.now() - 60000 }],
    totalMeasuredMb: 275,
  }),
  'performance-settings-save': async ({ maxLoadedProjects }) => ({
    maxLoadedProjects,
    minLoadedProjects: 1,
    maxAllowedProjects: 6,
    idleTimeoutMinutes: 15,
    systemMemoryMb: 16384,
    estimatedPerProjectMb: { low: 110, typical: 150, high: 220, general: 70 },
    measuredAverageMb: 140,
    activeProject: { projectId: 'fixture-main', label: 'main', cwd: state.cwd, general: false, temporary: false, memoryMb: 140 },
    pooledProjects: maxLoadedProjects > 1 ? [{ projectId: 'fixture-bg', label: 'project-0', cwd: 'C:/layout-fixture/project-0', general: false, memoryMb: 135, lastUsedAt: Date.now() - 60000 }] : [],
    totalMeasuredMb: maxLoadedProjects > 1 ? 275 : 140,
  }),
  'project-pool-clear': async () => ({
    maxLoadedProjects: 3,
    minLoadedProjects: 1,
    maxAllowedProjects: 6,
    idleTimeoutMinutes: 15,
    systemMemoryMb: 16384,
    estimatedPerProjectMb: { low: 110, typical: 150, high: 220, general: 70 },
    measuredAverageMb: 140,
    activeProject: { projectId: 'fixture-main', label: 'main', cwd: state.cwd, general: false, temporary: false, memoryMb: 140 },
    pooledProjects: [],
    totalMeasuredMb: 140,
  }),
  onEvent: listener => { onEvent = listener; }
});
contextBridge.exposeInMainWorld('emitTestEvent', event => onEvent(event));
contextBridge.exposeInMainWorld('testMediaRequests', () => mediaRequests.slice());
contextBridge.exposeInMainWorld('testMediaHistory', () => onEvent({ type: 'snapshot', state: {
  ...state, sessionId: 'media-history', messages: [
    { role: 'user', content: [{ type: 'text', text: 'Siehe https://example.org/doc. <b>Text</b> file:///test' }, pixel] },
    { role: 'assistant', content: [pixel] },
    { role: 'assistant', content: '![Diagramm](https://media.example.org/image.png) [Doku](https://example.org/info) ![Unsicher](http://example.org/x) [Nein](javascript:alert) `https://example.org/code`' }
  ]
} }));
contextBridge.exposeInMainWorld('testStops', () => stops.slice());
contextBridge.exposeInMainWorld('testPrompts', () => prompts.slice());
contextBridge.exposeInMainWorld('testReplies', () => replies.slice());
contextBridge.exposeInMainWorld('testCopiedCode', () => copiedCode.slice());
contextBridge.exposeInMainWorld('testCopiedAnswers', () => copiedAnswers.slice());
contextBridge.exposeInMainWorld('testChecklistWrites', () => checklistWrites.slice());
let windowAccent;
contextBridge.exposeInMainWorld('testWindowAccent', () => windowAccent);
contextBridge.exposeInMainWorld('testPromptCalls', () => promptCalls.slice());
contextBridge.exposeInMainWorld('testSubagentPolicies', () => savedSubagentPolicies.slice());
contextBridge.exposeInMainWorld('testSavedModelUses', () => savedModelUses.slice());
contextBridge.exposeInMainWorld('testRemovedProjects', () => removedProjects.slice());
contextBridge.exposeInMainWorld('testRuntime', {
  prepare(result, hold = false) { runtimeReply = result; holdRuntimeCheck = hold; },
  finish() { holdRuntimeCheck = false; releaseRuntimeCheck(); },
  counts() { return { checks, installs }; },
});
contextBridge.exposeInMainWorld('testUsage', {
  prepare(reply, hold = false) { usageReply = reply; holdUsage = hold; },
  finish() { holdUsage = false; releaseUsage?.(); releaseUsage = undefined; },
});
contextBridge.exposeInMainWorld('finishTestPrompt', success => {
  const complete = pendingPrompt;
  pendingPrompt = undefined;
  complete(success);
});
contextBridge.exposeInMainWorld('testDraftState', (project, sessionId, sessionSaved = true, temporary = false, directory = project) => {
  fixtureSessionId = sessionId;
  onEvent({ type: 'snapshot', state: {
    ...state, cwd: `C:/layout-fixture/${directory}`, projectId: `fixture-${project}`,
    legacyProjectPath: `C:/layout-fixture/${project}`, sessionId, sessionSaved, temporary
  } });
});
contextBridge.exposeInMainWorld('testScrollState', (sessionId, chatGeneration, leading = 0, directory = 'main', code = false) => {
  fixtureSessionId = sessionId;
  const messages = Array.from({ length: 80 + leading }, (_, index) => {
    const number = index - leading, body = `Absatz mit unterschiedlicher Höhe. `.repeat(1 + Math.abs(number) % 7);
    const assistant = number % 2 === 0;
    return { role: assistant ? 'assistant' : 'user', timestamp: 1700000000000 + number,
      content: `${sessionId}#${number}: ${body}${code && assistant ? '\n\n```js\nconst fixture = 1;\n```' : ''}` };
  });
  onEvent({ type: 'snapshot', state: { ...state, cwd: `C:/layout-fixture/${directory}`, sessionId, chatGeneration, messages } });
});
contextBridge.exposeInMainWorld('testComposerState', supportsImages => {
  const active = { ...model, supportsImages };
  onEvent({ type: 'snapshot', state: {
    ...state, models: [active, { ...model, provider: 'alternative' }], model: active,
    commands: ['copy', 'compact', 'session'].map(name => ({ name, source: 'desktop' }))
  } });
});
contextBridge.exposeInMainWorld('testModelState', (providerAvailable) => onEvent({ type: 'snapshot', state: {
  ...state,
  model: providerAvailable ? { ...model, provider: 'disconnected' } : { id: 'unknown', provider: 'unknown', name: 'unknown' },
  models: providerAvailable ? availableModels : [],
  commands: ['session', 'compact'].map(name => ({ name, source: 'desktop' }))
} }));
