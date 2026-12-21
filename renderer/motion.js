// Motion is decorative. Never delay a state change, a focus transfer or an IPC call.
const motionPreference = matchMedia('(prefers-reduced-motion: no-preference) and (forced-colors: none)');
function motionAllowed() { return motionPreference.matches; }
const uiMotion = (() => {
  const easing = 'cubic-bezier(.2,.8,.24,1)';
  const running = new Set();
  function play(el, frames, options = {}) {
    if (!motionAllowed() || !el?.isConnected) return;
    const animation = el.animate(frames, { duration: 230, easing, ...options });
    running.add(animation);
    const done = () => running.delete(animation);
    animation.finished.then(done, done);
    return animation;
  }
  motionPreference.addEventListener('change', () => {
    if (!motionAllowed()) for (const animation of running) animation.cancel();
  });

  // Compare positions by stable IDs even when the list renderer replaces every row.
  function captureRows(list, selector, key) {
    if (!motionAllowed() || !list?.offsetHeight) return () => {};
    const before = new Map();
    for (const row of list.querySelectorAll(selector)) before.set(key(row), row.getBoundingClientRect());
    return (nextList = list) => {
      if (!nextList?.isConnected) return;
      for (const row of nextList.querySelectorAll(selector)) {
        const previous = before.get(key(row));
        if (!previous?.height) continue;
        const current = row.getBoundingClientRect();
        const x = previous.left - current.left, y = previous.top - current.top;
        if (current.height && (Math.abs(x) > .5 || Math.abs(y) > .5)) {
          play(row, { translate: [`${x}px ${y}px`, '0 0'] });
        }
      }
    };
  }
  function reveal(el, from = '0 8px') {
    play(el, { translate: [from, '0 0'], opacity: [.12, 1] });
  }
  function fly(el) {
    play(el, [
      { translate: '0 0', opacity: 1 }, { offset: .44, translate: '0 -17px', opacity: 0 },
      { offset: .45, translate: '0 13px', opacity: 0 }, { translate: '0 0', opacity: 1 },
    ], { duration: 380 });
  }
  function selectChat(previousTop) {
    if (previousTop == null || !motionAllowed()) return;
    // Wait for the sidebar's snapshot and list refresh, not for a chat animation.
    requestAnimationFrame(() => {
      const row = document.querySelector('#chat-list .chat-row:has([aria-current])');
      if (!row?.offsetHeight) return;
      const distance = previousTop - row.getBoundingClientRect().top;
      if (!distance || Math.abs(distance) > innerHeight) return;
      for (const pseudoElement of ['::before', '::after']) {
        play(row, { translate: [`0 ${distance}px`, '0 0'] }, { pseudoElement });
      }
    });
  }
  function folder(list) {
    if (!motionAllowed() || !list) return;
    if (!list.hidden) {
      play(list, { height: ['0px', `${list.scrollHeight}px`], opacity: [.25, 1], overflow: ['clip', 'clip'] });
    }
  }
  function dismiss(item) {
    if (!motionAllowed() || !item?.offsetHeight) return;
    const rect = item.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > innerHeight) return;
    // Never leave an actionable copy of a deleted chat or attachment in the DOM.
    const ghost = document.createElement('div');
    ghost.className = 'dismissed-item';
    ghost.inert = true;
    ghost.textContent = item.querySelector('.chat-title')?.textContent || item.title;
    Object.assign(ghost.style, { top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px` });
    document.body.append(ghost);
    const animation = play(ghost, { opacity: [.8, 0], translate: ['0 0', '12px 0'], scale: [1, .95] }, { duration: 160 });
    if (animation) animation.finished.then(() => ghost.remove(), () => ghost.remove());
    else ghost.remove();
  }
  return { play, reveal, fly, captureRows, selectChat, folder, dismiss };
})();
