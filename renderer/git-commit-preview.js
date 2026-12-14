function createGitCommitPreview({ api, mk, onBack, errorMessages }) {
  const node = mk('section', 'git-commit-preview');
  node.hidden = true;
  const back = mk('button', 'secondary', '← Zur Übersicht');
  const check = mk('button', 'secondary', 'Vorschau prüfen');
  const reload = mk('button', 'secondary', 'Vorschau neu laden');
  for (const button of [back, check, reload]) button.type = 'button';
  const title = mk('h3', '', 'Commit-Vorschau');
  const status = mk('p', 'usage-note');
  status.setAttribute('role', 'status');
  const explanation = mk('p', 'usage-note', 'Nur die ausgewählten vorgemerkten Fassungen. Die App erstellt keinen Commit.');
  const editor = mk('label', 'git-commit-message');
  const message = mk('textarea');
  message.rows = 3;
  message.maxLength = 500;
  editor.append(mk('span', '', 'Commit-Nachricht'), message);
  const excluded = mk('p', 'usage-note');
  const files = mk('div', 'git-commit-files');
  const actions = mk('div', 'git-commit-actions');
  actions.append(check, reload);
  node.append(back, title, explanation, editor, actions, status, excluded, files);

  const warnings = {
    'sensitive-path': 'Der Dateiname kann auf vertrauliche Inhalte hinweisen. Der Diff wird hier nicht angezeigt.',
    'sensitive-content': 'Der Diff enthält ein auffälliges Muster für Zugangsdaten. Er wird hier nicht angezeigt.',
    binary: 'Binärdatei oder kein gültiger UTF-8-Text. Nicht geprüft.',
    large: 'Der Diff überschreitet das Größenlimit der Vorschau. Nicht geprüft.',
    unsupported: 'Für diesen Dateityp ist keine vollständige Textprüfung möglich.',
  };
  const errors = {
    ...errorMessages,
    'invalid-selection': 'Die Auswahl ist ungültig. Wähle die Dateien in der Übersicht erneut aus.',
    changed: 'Git-Stand geändert. Lade die Vorschau neu und prüfe sie erneut.',
    operation: 'Git-Operation oder Konflikt erkannt. Beende sie, bevor du einen Commit vorbereitest.',
  };
  let request = 0, selection, revision, suggestion = '';
  const visible = id => id === request && !node.hidden && node.isConnected;

  function renderEntries(entries) {
    for (const entry of entries) {
      if (entry.warning) {
        const warning = mk('section', 'git-commit-warning');
        warning.append(mk('h4', 'git-commit-file', entry.label), mk('p', 'usage-note', warnings[entry.warning] || warnings.unsupported));
        files.append(warning);
        continue;
      }
      const details = mk('details');
      const text = mk('pre', 'git-changes-patch', entry.text);
      text.tabIndex = 0;
      text.setAttribute('aria-label', `Vorgemerkter Diff: ${entry.label}`);
      details.append(mk('summary', 'git-commit-file', entry.label), text);
      files.append(details);
    }
  }
  async function load() {
    const id = ++request;
    revision = undefined;
    check.disabled = reload.disabled = true;
    excluded.textContent = '';
    files.replaceChildren();
    status.textContent = 'Vorgemerkte Fassungen werden gelesen …';
    try {
      const result = await api['git-commit-preview'](selection);
      if (!visible(id)) return;
      if (result.status !== 'ready') { status.textContent = errors[result.status] || errors.unavailable; return; }
      revision = result.revision;
      check.disabled = false;
      if (!message.value.trim() || message.value === suggestion) message.value = result.suggestion;
      suggestion = result.suggestion;
      excluded.textContent = result.excluded ? `Weitere vorgemerkte Dateien außerhalb dieser Vorschau: ${result.excluded}.` : 'Keine weiteren vorgemerkten Dateien.';
      status.textContent = result.entries.some(entry => entry.warning)
        ? 'Mindestens eine Datei konnte nicht vollständig geprüft werden. Hinweise stehen bei den Dateien.'
        : 'Keine auffälligen Muster im geprüften Diff. Das garantiert nicht, dass die Dateien unbedenklich sind.';
      renderEntries(result.entries);
    } catch { if (visible(id)) status.textContent = errors.unavailable; }
    finally { if (visible(id)) reload.disabled = false; }
  }
  check.onclick = async () => {
    if (!revision) return;
    const id = ++request;
    check.disabled = reload.disabled = true;
    status.textContent = 'Git-Stand wird erneut geprüft …';
    try {
      const result = await api['git-commit-preview'](selection, revision);
      if (!visible(id)) return;
      if (result.status === 'unchanged') {
        check.disabled = false;
        status.textContent = 'Branch und vorgemerkte Fassungen sind unverändert. Prüfe weiterhin die Hinweise bei den Dateien.';
        return;
      }
      revision = undefined;
      files.replaceChildren();
      excluded.textContent = '';
      status.textContent = errors[result.status] || errors.unavailable;
    } catch {
      if (!visible(id)) return;
      revision = undefined;
      files.replaceChildren();
      excluded.textContent = '';
      status.textContent = errors.unavailable;
    } finally { if (visible(id)) reload.disabled = false; }
  };
  reload.onclick = () => void load();
  back.onclick = onBack;
  return {
    node,
    open(filesToPreview) {
      selection = filesToPreview;
      node.hidden = false;
      back.focus({ preventScroll: true });
      void load();
    },
    close() {
      request++;
      node.hidden = true;
      files.replaceChildren();
    },
  };
}
