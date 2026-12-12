function createComposerDrafts(getStorage) {
  const memory = new Map();
  const storageKey = key => `pi-desktop-draft:${key}`;
  return {
    read(scope) {
      if (memory.has(scope.key)) return memory.get(scope.key);
      let text = '';
      if (!scope.temporary) {
        try {
          const storage = getStorage();
          text = storage.getItem(storageKey(scope.key)) ?? (scope.legacyKey && storage.getItem(storageKey(scope.legacyKey))) ?? '';
        } catch { /* Storage is optional. */ }
      }
      return { text, attachments: [] };
    },
    write(scope, text, attachments) {
      if (text || attachments.length) memory.set(scope.key, { text, attachments });
      else memory.delete(scope.key);
      if (scope.temporary) return true;
      try {
        const storage = getStorage(), key = storageKey(scope.key);
        if (!text) {
          // Clear the fallback too, so a sent or deleted draft cannot come back after restart.
          if (scope.legacyKey) storage.removeItem(storageKey(scope.legacyKey));
          storage.removeItem(key);
        } else if (storage.getItem(key) !== text) storage.setItem(key, text);
        return true;
      } catch {
        memory.set(scope.key, { text, attachments });
        return false;
      }
    },
  };
}

if (typeof module !== 'undefined') module.exports = { createComposerDrafts };
