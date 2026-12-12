// This scroller owns the chat anchor; CSS disables Chromium's automatic anchoring for the viewport.
function createChatScroller(viewport, transcript, jumpButton) {
  const endTolerance = 1;
  let active = false, following = true, lastTop = 0, reading;
  const end = () => Math.max(0, viewport.scrollHeight - viewport.clientHeight);
  const atEnd = (bottom = end()) => bottom - viewport.scrollTop <= endTolerance;

  function textRect(node, index) {
    if (!node.isConnected || index > node.length) return;
    const range = document.createRange();
    range.setStart(node, index);
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    if (rect.height > 0) return rect;
  }
  function captureReading() {
    const node = transcript.children[chatAnchorIndex(viewport, transcript, true)];
    if (!node) return;
    const box = node.getBoundingClientRect(), view = viewport.getBoundingClientRect();
    const position = { node, offset: box.top - view.top };
    // Preserve a text line through wrapping/font changes; fall back to the card for images and replaced text.
    const y = Math.max(box.top + 2, view.top + 2);
    if (y < Math.min(box.bottom, view.bottom)) {
      const target = document.caretRangeFromPoint(Math.min(box.left + 16, box.right - 1), y);
      if (target?.startContainer.nodeType === Node.TEXT_NODE && node.contains(target.startContainer)) {
        const { startContainer: text, startOffset: index } = target;
        const rect = textRect(text, index);
        if (rect && rect.bottom > view.top && rect.top < view.bottom) position.line = { text, index, offset: rect.top - view.top };
      }
    }
    return position;
  }
  function updateButton() {
    const hide = !active || following || end() <= endTolerance;
    if (hide && document.activeElement === jumpButton) viewport.focus({ preventScroll: true });
    jumpButton.hidden = hide;
  }
  function recordMovement(bottom) {
    const top = viewport.scrollTop;
    // Shrinking content can clamp scrollTop to the end without the user scrolling there.
    if (top !== lastTop && !(lastTop > bottom && atEnd(bottom))) {
      following = atEnd(bottom);
      reading = following ? undefined : captureReading();
    }
    lastTop = top;
  }
  function restoreReading() {
    if (!reading?.node.isConnected) { reading = captureReading(); return; }
    const { node, offset, line } = reading;
    const rect = line && textRect(line.text, line.index);
    const delta = (rect ? rect.top - line.offset : node.getBoundingClientRect().top - offset) - viewport.getBoundingClientRect().top;
    if (Math.abs(delta) > endTolerance) viewport.scrollTop += delta;
  }
  function syncLayout() {
    if (!active) return;
    const bottom = end();
    recordMovement(bottom);
    if (following) viewport.scrollTop = bottom;
    else restoreReading();
    lastTop = viewport.scrollTop;
    updateButton();
  }
  function activate() {
    active = true;
    lastTop = viewport.scrollTop;
    following = atEnd();
    reading = following ? undefined : captureReading();
    updateButton();
  }
  function suspend() {
    active = false;
    reading = undefined;
    updateButton();
  }
  function reveal(node) {
    viewport.scrollTop += node.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
    lastTop = viewport.scrollTop;
    following = false;
    reading = captureReading();
    updateButton();
  }

  function followEnd() {
    following = true;
    reading = undefined;
    viewport.scrollTop = end();
    lastTop = viewport.scrollTop;
    updateButton();
  }
  function detach() {
    following = false;
    reading = captureReading();
    updateButton();
  }
  jumpButton.onclick = () => {
    viewport.focus({ preventScroll: true });
    followEnd();
  };
  viewport.addEventListener('keydown', event => {
    if (!active || event.target !== viewport || event.altKey || event.isComposing || event.defaultPrevented) return;
    if (event.key === 'End' && !event.shiftKey) {
      event.preventDefault();
      followEnd();
    } else if (following && viewport.scrollTop > 0 && (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || event.key === ' ' && event.shiftKey)) {
      detach();
    }
  });
  viewport.addEventListener('scroll', () => {
    if (!active) return;
    recordMovement(end());
    updateButton();
  }, { passive: true });
  viewport.addEventListener('wheel', event => {
    if (!active || !following || event.ctrlKey || event.shiftKey || event.defaultPrevented || !viewport.scrollTop
      || event.deltaY >= 0 || Math.abs(event.deltaX) > -event.deltaY) return;
    // A scrollable code block or artifact is not a request to scroll the transcript.
    for (let node = event.target; node instanceof Element && node !== viewport; node = node.parentElement) {
      if (node.scrollTop > 0 && /^(auto|scroll)$/.test(getComputedStyle(node).overflowY)) return;
    }
    detach();
  }, { passive: true });
  const observer = new ResizeObserver(syncLayout);
  observer.observe(viewport);
  observer.observe(transcript);
  // These changes can affect the anchor even if the outer content height ends up unchanged.
  transcript.addEventListener('load', syncLayout, true);
  transcript.addEventListener('toggle', syncLayout, true);
  document.fonts.addEventListener('loadingdone', syncLayout);
  return { activate, suspend, reveal };
}
