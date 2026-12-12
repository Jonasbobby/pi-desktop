const positionScope = typeof module === 'undefined' ? chatStorageScope : require('./chat-reference.js').chatStorageScope;

// Pi's live message events do not include persisted entry IDs. Use the same
// message-derived anchor for the live transcript and its later RPC snapshot.
function messageAnchor(message, seen) {
  const sample = value => {
    if (typeof value !== 'string') return '';
    if (value.length < 200) return value;
    const middle = Math.floor(value.length / 2);
    return [value.length, value.slice(0, 64), value.slice(middle, middle + 32), value.slice(-64)];
  };
  const content = Array.isArray(message.content) ? message.content.map(block => [block.type, block.id, block.mimeType, sample(block.text ?? block.data)])
    : sample(message.content);
  const source = JSON.stringify([message.responseId, message.provider, message.model, content]);
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
  const base = `${message.role}:${Number.isFinite(message.timestamp) ? message.timestamp : '-'}:${(hash >>> 0).toString(36)}`;
  const occurrence = (seen.get(base) || 0) + 1;
  seen.set(base, occurrence);
  return `${base}:${occurrence}`;
}

function chatAnchorIndex(viewport, transcript, includeTransient = false) {
  const eligible = node => includeTransient || node.dataset.chatAnchor;
  const children = transcript.children, top = viewport.getBoundingClientRect().top;
  // Find the first item crossing the top of the viewport without measuring the entire transcript.
  let left = 0, right = children.length;
  while (left < right) {
    const middle = (left + right) >>> 1;
    if (children[middle].getBoundingClientRect().bottom <= top) left = middle + 1;
    else right = middle;
  }
  let primary = left;
  while (primary < children.length && !eligible(children[primary])) primary++;
  if (primary === children.length || children[primary].getBoundingClientRect().top >= top + viewport.clientHeight) {
    primary = left - 1;
    while (primary >= 0 && !eligible(children[primary])) primary--;
  }
  return primary;
}

function createChatPosition(viewport, transcript, getStorage) {
  const memory = new Map();
  let scope, timer;
  const offset = node => node.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  const storageKey = key => `pi-desktop-chat-position:${key}`;
  function capture() {
    const children = transcript.children, primary = chatAnchorIndex(viewport, transcript);
    if (primary < 0) return;
    const anchors = [];
    const record = index => {
      const node = children[index];
      if (node?.dataset.chatAnchor) anchors.push({ id: node.dataset.chatAnchor, offset: offset(node) });
    };
    record(primary);
    record(primary + 1);
    record(primary - 1);
    return { top: viewport.scrollTop, anchors };
  }
  function save() {
    clearTimeout(timer);
    if (!scope) return;
    const position = capture();
    if (!position) return;
    memory.set(scope.key, position);
    if (!scope.temporary) {
      try { getStorage().setItem(storageKey(scope.key), JSON.stringify(position)); } catch { /* Still available in this window. */ }
    }
  }
  function read() {
    if (!scope) return;
    if (memory.has(scope.key)) return memory.get(scope.key);
    if (scope.temporary) return;
    try {
      const storage = getStorage();
      return JSON.parse(storage.getItem(storageKey(scope.key)) ?? (scope.legacyKey ? storage.getItem(storageKey(scope.legacyKey)) : null));
    } catch { /* No saved position. */ }
  }
  function leave() { save(); scope = undefined; }
  function open(state) {
    scope = state.sessionId ? positionScope(state) : undefined;
    const position = read();
    if (!position) { viewport.scrollTop = viewport.scrollHeight; return; }
    const anchors = Array.isArray(position.anchors) ? position.anchors : [];
    for (const anchor of anchors) {
      if (!Number.isFinite(anchor?.offset) || typeof anchor.id !== 'string') continue;
      const node = transcript.querySelector(`[data-chat-anchor="${CSS.escape(anchor.id)}"]`);
      if (node) {
        viewport.scrollTop += offset(node) - anchor.offset;
        return;
      }
    }
    viewport.scrollTop = Number.isFinite(position.top) ? position.top : 0;
  }
  function remove(state) {
    if (!state.sessionId) return;
    const { key, legacyKey, temporary } = positionScope(state);
    if (scope?.key === key) { clearTimeout(timer); scope = undefined; }
    memory.delete(key);
    if (!temporary) {
      try {
        const storage = getStorage();
        if (legacyKey) storage.removeItem(storageKey(legacyKey));
        storage.removeItem(storageKey(key));
      } catch { /* Storage is optional. */ }
    }
  }
  viewport.addEventListener('scroll', () => {
    clearTimeout(timer);
    if (scope) timer = setTimeout(save, 200);
  }, { passive: true });
  return { save, leave, open, remove };
}

if (typeof module !== 'undefined') module.exports = { messageAnchor, createChatPosition };
