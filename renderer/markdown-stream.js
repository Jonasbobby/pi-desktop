// Marked still lexes the whole active reply: a later reference definition or
// list continuation can change an earlier token. Only changed tokens touch the DOM.
function createMarkdownStream(node, { lex, renderToken, onFlush }) {
  const document = node.ownerDocument;
  let records = [], linksKey, latest, rendered, complete = false, renderedComplete = false, waiting = false;

  function stopWaiting() {
    if (waiting) document.removeEventListener('selectionchange', onSelectionChange);
    waiting = false;
  }
  function onSelectionChange() {
    if (!node.isConnected) { dispose(); return; }
    flush();
  }
  function flush() {
    if (latest === rendered && complete === renderedComplete) { stopWaiting(); return; }
    const tokens = lex(latest);
    const nextLinksKey = JSON.stringify(tokens.links || {}), sameLinks = nextLinksKey === linksKey;
    const count = Math.max(tokens.length, records.length), changes = [];
    const selection = document.getSelection();
    const range = selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0);
    for (let i = 0; i < count; i++) {
      const token = tokens[i], previous = records[i];
      if (previous && token && sameLinks && previous.type === token.type && previous.raw === token.raw
        && (!complete || !previous.needsFinal)) continue;
      const grow = Boolean(!complete && token && previous?.appendCode?.canGrow(token));
      if (!grow && range && previous?.nodes.some(child => range.intersectsNode(child))) {
        if (!waiting) document.addEventListener('selectionchange', onSelectionChange);
        waiting = true;
        return;
      }
      changes[i] = grow ? 'grow' : 'render';
    }
    stopWaiting();
    let next = null;
    for (let i = count - 1; i >= 0; i--) {
      const token = tokens[i];
      if (changes[i] === 'grow') {
        records[i].appendCode.grow(token);
        records[i].raw = token.raw;
      } else if (changes[i] === 'render') {
        for (const child of records[i]?.nodes || []) child.remove();
        if (!token) continue;
        const { fragment, needsFinal, appendCode } = renderToken(token, complete);
        records[i] = { type: token.type, raw: token.raw, nodes: [...fragment.childNodes], needsFinal, appendCode };
        node.insertBefore(fragment, next);
      }
      if (records[i]?.nodes.length) next = records[i].nodes[0];
    }
    records.length = tokens.length;
    linksKey = nextLinksKey;
    rendered = latest;
    renderedComplete = complete;
    onFlush?.(complete);
  }
  function update(text, final = false) { latest = text; complete = final; flush(); }
  function dispose() { stopWaiting(); records = []; }
  return { update, dispose };
}
