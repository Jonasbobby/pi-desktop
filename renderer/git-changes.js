function createGitChangesView({ api, mk }) {
  const node = mk('section', 'git-changes');
  const heading = mk('div', 'git-changes-heading');
  const branch = mk('p', 'git-changes-branch');
  const refresh = mk('button', 'secondary', 'Aktualisieren');
  refresh.type = 'button';
  heading.append(branch, refresh);
  const summary = mk('div', 'git-changes-summary');
  const status = mk('p', 'usage-note');
  status.setAttribute('role', 'status');
  const groups = mk('div');
  const prepare = mk('button', 'secondary', 'Commit-Vorschau …');
  prepare.type = 'button';
  const selectedCount = mk('span', 'usage-note');
  selectedCount.setAttribute('role', 'status');
  const selectionBar = mk('div', 'git-commit-actions');
  selectionBar.hidden = true;
  selectionBar.append(prepare, selectedCount);
  const pushBar = mk('div', 'git-commit-actions');
  const preparePush = mk('button', 'secondary', 'Push-Vorschau …');
  preparePush.type = 'button';
  pushBar.append(preparePush);
  summary.append(status, pushBar, selectionBar, groups);
  const detail = mk('section', 'git-changes-detail');
  detail.hidden = true;
  const back = mk('button', 'secondary', '← Zur Übersicht');
  back.type = 'button';
  const fileTitle = mk('h3');
  const diffStatus = mk('p', 'usage-note');
  diffStatus.setAttribute('role', 'status');
  const patch = mk('pre', 'git-changes-patch');
  patch.tabIndex = 0;
  patch.setAttribute('aria-label', 'Git-Diff');
  detail.append(back, fileTitle, diffStatus, patch);
  node.append(heading, summary, detail);

  const messages = {
    'missing-git': 'Git wurde nicht gefunden. Prüfe, ob Git installiert und im PATH verfügbar ist.',
    'not-repository': 'Dieser Projektordner liegt nicht in einem Git-Repository.',
    unsupported: 'Diese Git-Struktur kann in der Leseansicht nicht ausgewertet werden.',
    unavailable: 'Git-Daten konnten nicht gelesen werden.',
    large: 'Die Git-Ausgabe ist zu groß für die Leseansicht.',
    binary: 'Binärdatei: kein Text-Diff verfügbar.',
    empty: 'Kein Text-Diff für diese Fassung. Der Status kann sich geändert haben.',
  };
  const changeNames = { A: 'Neu', M: 'Geändert', D: 'Gelöscht', T: 'Typ geändert' };
  const sections = [
    ['Vorgemerkt', file => !file.conflict && !file.untracked && file.index !== '.', 'index'],
    ['Nicht vorgemerkt', file => !file.conflict && !file.untracked && file.worktree !== '.', 'worktree'],
    ['Unversioniert', file => file.untracked],
    ['Konflikte', file => file.conflict],
  ];
  let revision = 0, selectedButton, summaryScroll = 0;
  const current = request => revision === request && node.isConnected;
  const selected = new Set(), selectionLimit = 20;
  const preview = createGitCommitPreview({ api, mk, errorMessages: messages, onBack: committed => {
    if (committed) { refresh.focus({ preventScroll: true }); void load(); return; }
    preview.close();
    summary.hidden = false;
    prepare.focus({ preventScroll: true });
    node.parentElement.scrollTop = summaryScroll;
  } });
  const pushPreview = createGitPushPreview({ api, mk, refresh, onBack: () => {
    pushPreview.close();
    summary.hidden = false;
    preparePush.focus({ preventScroll: true });
    node.parentElement.scrollTop = summaryScroll;
  } });
  preparePush.onclick = () => {
    revision++;
    summaryScroll = node.parentElement.scrollTop;
    summary.hidden = true;
    node.parentElement.scrollTop = 0;
    pushPreview.open();
  };
  node.append(preview.node, pushPreview.node);
  function updateSelection() {
    prepare.disabled = selected.size === 0;
    selectedCount.textContent = `${selected.size} von max. ${selectionLimit} ausgewählt`;
    for (const input of groups.querySelectorAll('input[type="checkbox"]')) input.disabled = selected.size >= selectionLimit && !input.checked;
  }
  prepare.onclick = () => {
    if (!selected.size) return;
    revision++;
    summaryScroll = node.parentElement.scrollTop;
    summary.hidden = true;
    detail.hidden = true;
    node.parentElement.scrollTop = 0;
    preview.open([...selected]);
  };

  async function showDiff(file, layer, group, trigger) {
    const request = ++revision;
    selectedButton = trigger;
    const parent = node.parentElement;
    summaryScroll = parent.scrollTop;
    summary.hidden = true;
    detail.hidden = false;
    fileTitle.textContent = `${group}: ${file.label}`;
    diffStatus.textContent = 'Diff wird geladen …';
    patch.hidden = true;
    patch.replaceChildren();
    parent.scrollTop = 0;
    back.focus({ preventScroll: true });
    try {
      const result = await api['git-diff'](file.path, layer);
      if (!current(request)) return;
      if (result.status === 'ready') {
        renderGitDiffPatch(patch, result.text);
        patch.hidden = false;
        diffStatus.textContent = '';
      } else diffStatus.textContent = messages[result.status] ?? messages.unavailable;
    } catch { if (current(request)) diffStatus.textContent = messages.unavailable; }
  }
  back.onclick = () => {
    revision++;
    detail.hidden = true;
    summary.hidden = false;
    patch.replaceChildren();
    selectedButton?.focus({ preventScroll: true });
    node.parentElement.scrollTop = summaryScroll;
  };
  function showFiles(files) {
    for (const [title, matches, layer] of sections) {
      const items = files.filter(matches);
      if (!items.length) continue;
      const section = mk('section', 'git-changes-group'), list = mk('ul');
      section.append(mk('h3', '', `${title} (${items.length})`), list);
      for (const file of items) {
        const row = mk('li'), control = mk(layer ? 'button' : 'span', 'git-change-row');
        const label = layer ? changeNames[file[layer]] || 'Geändert' : file.conflict ? 'Konflikt' : 'Neu';
        const kind = mk('span', 'git-change-kind', label);
        const code = layer ? file[layer] : file.conflict ? 'conflict' : 'A';
        if (code) kind.dataset.change = code;
        control.append(kind, mk('span', 'git-change-path', file.label));
        if (layer) {
          control.type = 'button';
          control.setAttribute('aria-label', `${label}: ${file.label} – ${title}, Diff anzeigen`);
          control.onclick = () => void showDiff(file, layer, title, control);
        }
        if (layer === 'index') {
          const box = mk('input');
          box.type = 'checkbox';
          box.setAttribute('aria-label', `Vorgemerkte Fassung auswählen: ${file.label}`);
          box.onchange = () => {
            if (box.checked && selected.size < selectionLimit) selected.add(file.path);
            else { selected.delete(file.path); box.checked = false; }
            updateSelection();
          };
          row.classList.add('git-selectable-row');
          row.append(box);
        }
        row.append(control);
        list.append(row);
      }
      if (!layer) section.append(mk('p', 'usage-note', title === 'Konflikte' ? 'Konflikte werden nur aufgelistet.' : 'Noch nicht von Git erfasst – kein Text-Diff in dieser Ansicht.'));
      groups.append(section);
    }
  }
  async function load() {
    const request = ++revision;
    detail.hidden = true;
    preview.close();
    pushPreview.close();
    pushBar.hidden = true;
    summary.hidden = false;
    selectionBar.hidden = true;
    selected.clear();
    selectedButton = undefined;
    patch.textContent = '';
    branch.textContent = 'Git · Nur lesen';
    status.textContent = 'Git-Status wird gelesen …';
    groups.replaceChildren();
    try {
      const result = await api['git-status']();
      if (!current(request)) return;
      if (result.status !== 'ready') { status.textContent = messages[result.status] ?? messages.unavailable; return; }
      branch.textContent = result.branch ? `Branch: ${result.branch}` : `Losgelöster HEAD · ${result.detached}`;
      pushBar.hidden = !result.branch;
      showFiles(result.files);
      selectionBar.hidden = !groups.querySelector('input[type="checkbox"]');
      status.textContent = !result.files.length ? 'Keine Änderungen im Projekt.' : result.truncated ? 'Die Liste ist auf 300 Dateien begrenzt.'
        : selectionBar.hidden ? 'Keine vorgemerkten Dateien. Für die Commit-Vorschau musst du Dateien zuerst außerhalb von Pi Desktop vormerken.'
          : 'Umbenennungen erscheinen als Löschen und Hinzufügen.';
      updateSelection();
    } catch { if (current(request)) status.textContent = messages.unavailable; }
  }
  refresh.onclick = () => void load();
  return { node, load };
}
