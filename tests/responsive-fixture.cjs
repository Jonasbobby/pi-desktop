const { contextBridge } = require('electron');

const model = { provider: 'offline', id: 'test', name: 'Testmodell mit sehr langem Anzeigenamen für schmale Fenster' };
const chats = Array.from({ length: 10 }, (_, index) => ({ id: `chat-${index}`, name: `Testchat ${index}`, preview: 'Beispieltext', updated: 1700000000000 }));
const state = {
  cwd: 'C:/layout-fixture/main', projects: Array.from({ length: 10 }, (_, index) => `C:/layout-fixture/project-${index}`),
  messages: Array.from({ length: 24 }, (_, index) => ({ role: 'assistant', content: `Testantwort ${index}` })),
  sessionId: chats[0].id, sessionSaved: true, models: [model], model, thinking: { level: 'low', levels: ['off', 'low', 'high'] }, commands: []
};
let onEvent, fixtureSessionId = state.sessionId, pendingPrompt;
const stops = [], prompts = [], replies = [];
const availableModels = [model, { ...model, provider: 'alternative' }, { ...model, id: 'second-test' }];
contextBridge.exposeInMainWorld('pi', {
  init: async () => state,
  chats: async () => ({ chats, activeId: fixtureSessionId }),
  'window-icon': async () => {},
  'pi-update-check': async () => null,
  abort: async mode => { stops.push(mode); },
  reply: async (id, answer) => { replies.push({ id, answer }); },
  providers: async () => [{ id: 'offline', name: 'Testanbieter', methods: [] }],
  'set-model': async (provider, id) => ({
    model: availableModels.find(item => item.provider === provider && item.id === id), thinking: state.thinking
  }),
  prompt: async text => {
    prompts.push(text);
    if (text.startsWith('Draft submission: ')) {
      await new Promise((resolve, reject) => {
        pendingPrompt = success => success ? resolve() : reject(new Error('Fixture submission rejected'));
      });
    }
    return { disposition: text === '/session' ? 'handled' : 'started' };
  },
  onEvent: listener => { onEvent = listener; }
});
contextBridge.exposeInMainWorld('emitTestEvent', event => onEvent(event));
contextBridge.exposeInMainWorld('testStops', () => stops.slice());
contextBridge.exposeInMainWorld('testPrompts', () => prompts.slice());
contextBridge.exposeInMainWorld('testReplies', () => replies.slice());
contextBridge.exposeInMainWorld('finishTestPrompt', success => {
  const complete = pendingPrompt;
  pendingPrompt = undefined;
  complete(success);
});
contextBridge.exposeInMainWorld('testDraftState', (project, sessionId, sessionSaved = true, temporary = false) => {
  fixtureSessionId = sessionId;
  onEvent({ type: 'snapshot', state: {
    ...state, cwd: `C:/layout-fixture/${project}`, sessionId, sessionSaved, temporary
  } });
});
contextBridge.exposeInMainWorld('testComposerState', supportsImages => {
  const active = { ...model, supportsImages };
  onEvent({ type: 'snapshot', state: {
    ...state, models: [active], model: active,
    commands: ['copy', 'compact', 'session'].map(name => ({ name, source: 'desktop' }))
  } });
});
contextBridge.exposeInMainWorld('testModelState', (providerAvailable) => onEvent({ type: 'snapshot', state: {
  ...state,
  model: providerAvailable ? { ...model, provider: 'disconnected' } : { id: 'unknown', provider: 'unknown', name: 'unknown' },
  models: providerAvailable ? availableModels : [],
  commands: ['session', 'compact'].map(name => ({ name, source: 'desktop' }))
} }));
