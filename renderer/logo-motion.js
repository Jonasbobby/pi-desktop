// Keep historical answers as a single background image. Only moving folds need SVG nodes.
const logoMotion = (() => {
  const status = document.getElementById('status-logo');
  const reduced = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
  const active = new Map();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 64 64');
  foldedLogo.layers.forEach((polygons, layer) => {
    for (const points of polygons) {
      const path = document.createElementNS(svg.namespaceURI, 'path');
      path.setAttribute('d', `M${points.join(' ')}Z`);
      path.style.fill = `var(--pi-layer-${layer})`;
      svg.append(path);
    }
  });

  function clear(mark) {
    const effect = active.get(mark);
    if (!effect) return;
    active.delete(mark);
    for (const animation of effect.animations) animation.cancel();
    mark.querySelector('svg')?.remove();
    delete mark.dataset.motion;
  }

  function play(mark, effect) {
    if (!mark?.isConnected || reduced.matches) return;
    clear(mark);
    const current = { animations: [], snapAfter: false };
    active.set(mark, current);
    mark.dataset.motion = effect;
    function move(node, frames, duration, options) {
      current.animations.push(node.animate(frames, { duration, easing: 'ease-in-out', ...options }));
    }
    if (effect === 'error') {
      move(mark, { translate: ['0', '-11%', '10%', '-6%', '4%', '0'] }, 510, { easing: 'linear' });
    } else {
      const art = svg.cloneNode(true);
      mark.append(art);
      const [left, right, leftFold, rightFold, heel, roof, foot] = art.children;
      if (effect === 'unfold') {
        [[roof], [left, right, leftFold, rightFold], [heel, foot]].forEach((group, i) => {
          for (const node of group) move(node, [
            { opacity: 0, transform: 'scaleY(.02) skewX(-17deg)' },
            { opacity: 1, transform: 'scaleY(1.05)' }, { transform: 'none' },
          ], 420, { delay: i * 195, fill: 'backwards', easing: 'cubic-bezier(.2,.8,.24,1)' });
        });
      } else if (effect === 'thinking') {
        [[left, leftFold], [roof], [right, rightFold], [heel, foot]].forEach((group, i) => {
          for (const node of group) move(node, { filter: ['none', 'brightness(1.65)', 'none', 'none'] },
            1700, { delay: i * 205, iterations: Infinity });
        });
        return;
      } else if (effect === 'success') {
        move(roof, { translate: ['0', '0 -48%', '0 11%', '0'] }, 680);
        for (const node of [left, right, leftFold, rightFold, heel]) {
          move(node, { translate: ['0', '0 15%', '0 -5%', '0'] }, 680);
        }
        move(foot, { translate: ['0', '18%', '-5%', '0'] }, 680);
      }
    }
    // A very fast response can finish before the introductory fold has opened.
    Promise.allSettled(current.animations.map(a => a.finished)).then(() => {
      if (active.get(mark) !== current) return;
      clear(mark);
      if (current.snapAfter) play(mark, 'success');
    });
  }

  function finish(mark, outcome) {
    if (outcome === 'success' && mark?.dataset.motion === 'unfold') active.get(mark).snapAfter = true;
    else play(mark, outcome);
  }

  function activity(state) {
    if (status.dataset.activity === state) return;
    clear(status);
    status.dataset.activity = state;
    if (state === 'thinking') play(status, 'thinking');
  }
  reduced.addEventListener('change', () => {
    if (reduced.matches) {
      for (const mark of active.keys()) clear(mark);
    } else if (status.dataset.activity === 'thinking') play(status, 'thinking');
  });

  // One delegated listener also covers old answers without per-message handlers.
  document.addEventListener('pointermove', event => {
    const mark = event.target;
    if (!mark.classList.contains('logo') || reduced.matches || event.pointerType !== 'mouse') return;
    const x = event.offsetX / mark.clientWidth * 2 - 1;
    const y = event.offsetY / mark.clientHeight * 2 - 1;
    mark.style.setProperty('--tilt-x', `${-21 * y}deg`);
    mark.style.setProperty('--tilt-y', `${25 * x}deg`);
  });
  return { play, finish, activity, status };
})();
