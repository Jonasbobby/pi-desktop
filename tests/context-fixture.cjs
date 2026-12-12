const { contextBridge, ipcRenderer } = require('electron');

const model = { provider: 'offline', id: 'fixture', name: 'Testmodell' };
const cwd = 'C:/layout-fixture/project';
const state = {
  cwd, projects: [cwd], messages: [], models: [model], model, sessionId: 'fixture-chat', sessionSaved: true,
  thinking: { level: 'low', levels: ['off', 'low'] }, commands: []
};
contextBridge.exposeInMainWorld('pi', {
  init: async () => state,
  chats: async () => ({ chats: [], activeId: state.sessionId }),
  'pi-update-check': async () => null,
  'window-icon': async () => {},
  onEvent: () => {},
  'context-list': () => ipcRenderer.invoke('test:context-list'),
  'context-read': async () => ({ content: '# Test\n\n- [x] Fertig\n- [ ] Offen\n\n<input type="text">', revision: 'original' }),
  'context-save': (...args) => ipcRenderer.invoke('test:context-save', ...args),
  'close-window': () => ipcRenderer.invoke('test:close-window'),
});
