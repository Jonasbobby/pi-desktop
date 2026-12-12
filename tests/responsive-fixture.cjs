const { contextBridge } = require('electron');

const model = { provider: 'offline', id: 'test', name: 'Testmodell mit sehr langem Anzeigenamen für schmale Fenster' };
const chats = Array.from({ length: 10 }, (_, index) => ({ id: `chat-${index}`, name: `Testchat ${index}`, preview: 'Beispieltext', updated: 1700000000000 }));
const state = {
  cwd: 'C:/layout-fixture/main', projects: Array.from({ length: 10 }, (_, index) => `C:/layout-fixture/project-${index}`),
  messages: Array.from({ length: 24 }, (_, index) => ({ role: 'assistant', content: `Testantwort ${index}` })),
  sessionId: chats[0].id, models: [model], model, thinking: { level: 'low', levels: ['off', 'low', 'high'] }, commands: []
};
let onEvent;
const stops = [];
contextBridge.exposeInMainWorld('pi', {
  init: async () => state,
  chats: async () => ({ chats, activeId: chats[0].id }),
  'window-icon': async () => {},
  'pi-update-check': async () => null,
  abort: async mode => { stops.push(mode); },
  onEvent: listener => { onEvent = listener; }
});
contextBridge.exposeInMainWorld('emitTestEvent', event => onEvent(event));
contextBridge.exposeInMainWorld('testStops', () => stops.slice());
