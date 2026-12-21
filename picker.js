function createPicker(root, { label, placeholder, emptyBrowse = 'Keine Treffer', onSelect }) {
  const node = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  const trigger = node('button', 'picker-trigger');
  const value = node('span', 'picker-value');
  const chevron = node('span', 'picker-chevron');
  const panel = node('div', 'picker-panel');
  const search = node('input', 'picker-search');
  const list = node('ul', 'picker-options');
  const empty = node('p', 'picker-empty', 'Keine Treffer');
  list.id = `${root.id}-options`;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  trigger.type = 'button';
  trigger.disabled = true;
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-controls', list.id);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.append(value, chevron);
  chevron.setAttribute('aria-hidden', 'true');
  search.type = 'search';
  search.autocomplete = 'off';
  search.spellcheck = false;
  search.placeholder = placeholder;
  search.setAttribute('aria-label', placeholder);
  search.setAttribute('role', 'combobox');
  search.setAttribute('aria-controls', list.id);
  search.setAttribute('aria-autocomplete', 'list');
  search.setAttribute('aria-expanded', 'false');
  empty.setAttribute('role', 'status');
  panel.hidden = true;
  panel.append(search, list, empty);
  root.append(trigger, panel);

  let items = [], visible = [], optionNodes = [], selected, active = -1;
  function highlight(index) {
    const previous = optionNodes[active];
    previous?.classList.remove('picker-active');
    active = index;
    const current = optionNodes[active];
    if (!current) { search.removeAttribute('aria-activedescendant'); return; }
    current.classList.add('picker-active');
    search.setAttribute('aria-activedescendant', current.id);
    // Keep the highlighted item in view without scrolling the surrounding dialog.
    if (current.offsetTop < list.scrollTop) list.scrollTop = current.offsetTop;
    if (current.offsetTop + current.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = current.offsetTop + current.offsetHeight - list.clientHeight;
    }
  }
  function choose(index) {
    const item = visible[index];
    if (item) { close(true); onSelect(item.id); }
  }
  function renderOptions(alignSelected = false) {
    const terms = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    visible = items.filter(item => terms.length
      ? terms.every(term => `${item.label} ${item.detail || ''} ${item.keywords || ''}`.toLowerCase().includes(term))
      : !item.searchOnly);
    empty.textContent = terms.length ? 'Keine Treffer' : emptyBrowse;
    optionNodes = visible.map((item, index) => {
      const li = node('li', 'picker-option');
      li.id = `${list.id}-${index}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(item.id === selected));
      const names = node('span', 'picker-names');
      names.append(node('span', 'picker-label', item.label));
      if (item.detail) names.append(node('span', 'picker-detail', item.detail));
      li.append(names);
      if (item.badge) li.append(node('span', 'picker-badge', item.badge));
      li.onmousedown = event => event.preventDefault();
      li.onclick = () => choose(index);
      return li;
    });
    const rows = [];
    for (const [index, item] of visible.entries()) {
      if (item.group && item.group !== visible[index - 1]?.group) {
        const heading = node('li', 'picker-group', item.group);
        heading.setAttribute('role', 'presentation');
        heading.onmousedown = event => event.preventDefault();
        rows.push(heading);
      }
      if (item.group) optionNodes[index].setAttribute('aria-label', [item.group, item.label, item.detail, item.badge].filter(Boolean).join(' · '));
      rows.push(optionNodes[index]);
    }
    list.replaceChildren(...rows);
    empty.hidden = visible.length > 0;
    active = -1;
    list.scrollTop = 0;
    const match = alignSelected ? visible.findIndex(item => item.id === selected) : 0;
    highlight(visible.length ? Math.max(0, match) : -1);
  }
  function open(query = '') {
    if (trigger.disabled) return;
    panel.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    search.setAttribute('aria-expanded', 'true');
    search.value = query;
    renderOptions(!query);
    search.focus({ preventScroll: true });
  }
  function close(restoreFocus = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    search.setAttribute('aria-expanded', 'false');
    search.removeAttribute('aria-activedescendant');
    if (restoreFocus && !trigger.disabled) trigger.focus({ preventScroll: true });
  }
  trigger.onmousedown = event => { if (!panel.hidden) event.preventDefault(); };
  trigger.onclick = () => panel.hidden ? open() : close(true);
  trigger.onkeydown = event => {
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); open(); }
  };
  search.oninput = () => renderOptions();
  search.onkeydown = event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === 'Enter') { event.preventDefault(); choose(active); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = active + (event.key === 'ArrowDown' ? 1 : -1);
      if (visible.length) highlight(Math.min(visible.length - 1, Math.max(0, index)));
    }
  };
  root.addEventListener('focusout', event => {
    if (event.relatedTarget && root.contains(event.relatedTarget)) return;
    queueMicrotask(() => { if (!root.contains(document.activeElement)) close(); });
  });
  document.addEventListener('pointerdown', event => { if (!root.contains(event.target)) close(); });

  return {
    open, close,
    set(entries, id, fallback) {
      items = entries;
      selected = id;
      const item = items.find(row => row.id === id) || fallback;
      value.textContent = item?.selectedLabel ?? item?.label ?? label;
      trigger.title = [value.textContent, item?.detail].filter(Boolean).join(' · ');
      trigger.setAttribute('aria-label', item?.label ? [`${label}: ${item.label}`, item.detail].filter(Boolean).join(' · ') : label);
      if (!panel.hidden) renderOptions(true);
    },
    disable(disabled) { if (disabled) close(); trigger.disabled = disabled; },
  };
}
