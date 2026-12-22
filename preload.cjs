const { contextBridge, ipcRenderer } = require('electron');
const api = {};
for (const name of ['extensions-status', 'extensions-package', 'extensions-trust']) {
  api[name] = (...args) => ipcRenderer.invoke(`pi:${name}`, ...args);
}
for (const name of ['init', 'pi-update-check', 'pi-update-install', 'app-update-state', 'app-update-check', 'app-update-download', 'app-update-install', 'choose', 'general', 'temporary', 'recent', 'project-move', 'project-remove', 'new', 'prompt', 'ollama-status', 'ollama-activate', 'set-model', 'set-thinking', 'abort', 'context-list', 'context-read', 'context-save', 'context-create', 'context-global-create', 'reply', 'link', 'chat-image', 'providers', 'auth-start', 'auth-logout', 'auth-reply', 'auth-link', 'auth-cancel', 'usage', 'chats', 'chat-search', 'chat-search-cancel', 'chat-search-open', 'chat-open', 'chat-copy', 'chat-rename', 'chat-delete', 'chat-org-get', 'chat-org-set', 'chat-checklists-get', 'chat-checklist-set', 'favorites-for-chat', 'favorites-list', 'favorite-toggle', 'favorite-remove', 'favorite-open', 'window-icon', 'window-appearance', 'copy-code', 'copy-answer', 'subagent-policy', 'subagent-policy-save', 'agent-templates-list', 'agent-template-models', 'agent-template-save', 'agent-template-instructions', 'agent-template-delete', 'agent-templates-summary', 'agent-template-apply', 'agent-template-clear', 'project-relink', 'close-window', 'git-branch', 'git-status', 'git-diff', 'git-commit-preview', 'git-commit-local', 'git-push-target', 'git-push-preview', 'git-push-confirm', 'performance-settings-get', 'performance-settings-save', 'project-pool-clear']) {
  api[name] = (...args) => ipcRenderer.invoke(`pi:${name}`, ...args);
}
api['pdf-text'] = data => ipcRenderer.invoke('pi:pdf-text', data);
api['pdf-text-cancel'] = () => ipcRenderer.invoke('pi:pdf-text-cancel');
api.onEvent = listener => {
  ipcRenderer.on('pi:event', (_event, data) => listener(data));
};
contextBridge.exposeInMainWorld('pi', api);
