function composerDraftScope(project = null, sessionId = null, temporary = false) {
  return { key: JSON.stringify([project, sessionId, temporary]), project, temporary };
}

function createComposerDrafts(getStorage) {
  const memory = new Map();
  const storageKey = scope => `pi-desktop-draft:${scope.key}`;
  return {
    read(scope) {
      if (memory.has(scope.key)) return memory.get(scope.key);
      let text = '';
      if (!scope.temporary) {
        try { text = getStorage().getItem(storageKey(scope)) ?? ''; } catch { /* Storage is optional. */ }
      }
      return { text, attachments: [] };
    },
    write(scope, text, attachments) {
      if (text || attachments.length) memory.set(scope.key, { text, attachments });
      else memory.delete(scope.key);
      if (scope.temporary) return true;
      try {
        const storage = getStorage(), key = storageKey(scope);
        if (!text) storage.removeItem(key);
        else if (storage.getItem(key) !== text) storage.setItem(key, text);
        return true;
      } catch {
        memory.set(scope.key, { text, attachments });
        return false;
      }
    },
  };
}

if (typeof module !== 'undefined') module.exports = { createComposerDrafts, composerDraftScope };
