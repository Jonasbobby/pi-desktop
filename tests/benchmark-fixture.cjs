// Isolated renderer fixture: no Pi process, provider account, network or real chat data.
const { contextBridge } = require('electron');

const model = { provider: 'offline', id: 'benchmark', name: 'Benchmarkmodell' };
const initial = {
  cwd: 'C:/benchmark-fixture/project', projects: [], sessionId: 'initial', sessionSaved: true,
  messages: [], models: [model], model, thinking: { level: 'low', levels: ['off', 'low'] }, commands: []
};
let listener, activeId = initial.sessionId;
contextBridge.exposeInMainWorld('pi', {
  init: async () => initial,
  chats: async () => ({ chats: [], activeId }),
  'pi-update-check': async () => ({ status: 'offline', current: '1.10.0' }),
  'window-icon': async () => {},
  onEvent: onEvent => { listener = onEvent; },
});
contextBridge.exposeInMainWorld('benchmarkFixture', {
  snapshot(sessionId, messages) {
    activeId = sessionId;
    listener({ type: 'snapshot', state: { ...initial, sessionId, messages } });
  },
  event(event) { listener(event); },
});
