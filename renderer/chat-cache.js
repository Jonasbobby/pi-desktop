(() => {
  function fnvUpdate(state, text) {
    let h1 = state.h1, h2 = state.h2;
    const str = String(text);
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ code, 0x01000193);
      h2 = Math.imul(h2 ^ (code + (i & 255)), 0x85ebca6b);
    }
    state.h1 = h1 >>> 0;
    state.h2 = h2 >>> 0;
  }

  function hashContent(state, content) {
    if (typeof content === 'string') {
      fnvUpdate(state, 's:');
      fnvUpdate(state, content.length);
      fnvUpdate(state, ':');
      fnvUpdate(state, content);
      return;
    }
    if (!Array.isArray(content)) {
      fnvUpdate(state, 'n');
      return;
    }
    fnvUpdate(state, `a:${content.length}:`);
    for (const block of content) {
      if (!block || typeof block !== 'object') {
        fnvUpdate(state, 'x|');
        continue;
      }
      fnvUpdate(state, block.type || '');
      fnvUpdate(state, ':');
      if (typeof block.text === 'string') {
        fnvUpdate(state, block.text.length);
        fnvUpdate(state, ':');
        fnvUpdate(state, block.text);
      } else if (block.type === 'toolCall') {
        fnvUpdate(state, `${block.id || ''}:${block.name || ''}:`);
        try { fnvUpdate(state, JSON.stringify(block.arguments ?? null)); }
        catch { fnvUpdate(state, '?'); }
      } else if (block.type === 'image') {
        const data = typeof block.data === 'string' ? block.data : '';
        fnvUpdate(state, `${block.mimeType || ''}:${data.length}:${data.slice(0, 32)}:${data.slice(-32)}`);
      }
      fnvUpdate(state, '|');
    }
  }

  function messagesDigest(messages) {
    if (!Array.isArray(messages)) return '0:0:0';
    const state = { h1: 0x811c9dc5, h2: 0x9e3779b9 };
    fnvUpdate(state, `${messages.length}|`);
    for (const message of messages) {
      if (!message || typeof message !== 'object') {
        fnvUpdate(state, 'null|');
        continue;
      }
      fnvUpdate(state, `${message.role || ''}|${message.timestamp ?? ''}|${message.provider || ''}|${message.model || ''}|${message.stopReason || ''}|${message.errorMessage || ''}|${message.toolCallId || ''}|${message.toolName || ''}|${message.isError ? 1 : 0}|${message.display ? 1 : 0}|`);
      hashContent(state, message.content);
      fnvUpdate(state, '\u001e');
    }
    return `${messages.length}:${state.h1.toString(16)}:${state.h2.toString(16)}`;
  }

  function createChatDomCache({ maxEntries = 6, maxTotalMessages = 2500 } = {}) {
    const entries = new Map();
    let totalMessages = 0;

    function removeKey(key) {
      const existing = entries.get(key);
      if (!existing) return;
      entries.delete(key);
      totalMessages = Math.max(0, totalMessages - existing.messageCount);
    }

    function save(entry) {
      if (!entry?.key || !entry?.digest || !Array.isArray(entry.nodes)) return false;
      const count = Number.isInteger(entry.messageCount) && entry.messageCount >= 0 ? entry.messageCount : 0;
      if (count > maxTotalMessages) {
        removeKey(entry.key);
        return false;
      }
      removeKey(entry.key);
      entries.set(entry.key, { ...entry, messageCount: count });
      totalMessages += count;
      while (entries.size > maxEntries || totalMessages > maxTotalMessages) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined || oldest === entry.key) break;
        removeKey(oldest);
      }
      return true;
    }

    function take(key, expectedDigest) {
      const existing = entries.get(key);
      if (!existing) return null;
      removeKey(key);
      if (expectedDigest && existing.digest !== expectedDigest) return null;
      return existing;
    }

    function deleteProject(projectId) {
      for (const [key, entry] of entries) {
        if (entry.projectId === projectId) removeKey(key);
      }
    }

    function clear() {
      entries.clear();
      totalMessages = 0;
    }

    return {
      save,
      take,
      has: key => entries.has(key),
      delete: removeKey,
      deleteProject,
      clear,
      size: () => entries.size,
      totalMessages: () => totalMessages,
    };
  }

  globalThis.messagesDigest = messagesDigest;
  globalThis.createChatDomCache = createChatDomCache;
  if (typeof module === 'object' && module.exports) {
    module.exports = { messagesDigest, createChatDomCache };
  }
})();
