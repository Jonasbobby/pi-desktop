function createGitCommitPreview({ api, mk, onBack, errorMessages }) {
  const node = mk('section', 'git-commit-preview');
  node.hidden = true;
  const back = mk('button', 'secondary', '← Zur Übersicht');
  const check = mk('button', 'secondary', 'Vorschau prüfen');
  const reload = mk('button', 'secondary', 'Vorschau neu laden');
  const commit = mk('button', 'primary', 'Lokal committen …');
  for (const button of [back, check, reload, commit]) button.type = 'button';
  const title = mk('h3', '', 'Commit-Vorschau');
  const status = mk('p', 'usage-note');
  status.setAttribute('role', 'status');
  const explanation = mk('p', 'usage-note', 'Nur die ausgewählten vorgemerkten Fassungen. Ein Commit erfolgt erst nach Bestätigung und bleibt lokal.');
  const editor = mk('label', 'git-commit-message');
  const message = mk('textarea');
  message.rows = 3;
  message.maxLength = 500;
  editor.append(mk('span', '', 'Commit-Nachricht'), message);
  const excluded = mk('p', 'usage-note');
  const files = mk('div', 'git-commit-files');
  const actions = mk('div', 'git-commit-actions');
  actions.append(check, reload, commit);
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
    operation: 'Git-Operation, Sperre oder Konflikt erkannt. Beende die andere Aktion zuerst.',
    blocked: 'Mindestens eine ausgewählte Datei konnte nicht sicher geprüft werden. Der Commit wurde abgebrochen.',
    'invalid-message': 'Die Commit-Nachricht fehlt, ist ungültig oder enthält ein auffälliges Muster für Zugangsdaten.',
    'branch-required': 'Öffne einen normalen lokalen Branch, bevor du hier committest.',
    'hooks-present': 'Git-Hooks oder ein eigener Hook-Pfad sind konfiguriert. Damit Git deine Projektregeln anwendet, committe im Terminal.',
    'signing-required': 'Git verlangt eine Signatur. Committe im Terminal, damit sie angewendet wird.',
    'identity-required': 'Git hat keinen ausdrücklich konfigurierten Autor oder Committer. Prüfe deinen Git-Namen und deine E-Mail-Adresse.',
    'tree-mismatch': 'Der geplante Commit würde von der Auswahl abweichen. Es wurde kein Branch aktualisiert.',
    'ref-not-updated': 'Der Branch konnte nicht aktualisiert werden. Prüfe den Git-Stand vor einem neuen Versuch.',
    'ref-uncertain': 'Die Branch-Aktualisierung konnte nicht verifiziert werden. Prüfe den Git-Verlauf, bevor du es erneut versuchst.',
  };
  let request = 0, selection, revision, suggestion = '', reviewable = false, pending = false, committed = false;
  const visible = id => id === request && !node.hidden && node.isConnected;
  const updateCommit = () => { commit.disabled = pending || !revision || !reviewable || !message.value.trim(); };
  message.oninput = updateCommit;

  function renderEntries(entries) {
    for (const entry of entries) {
      if (entry.warning) {
        const warning = mk('section', 'git-commit-warning');
        warning.append(mk('h4', 'git-commit-file', entry.label), mk('p', 'usage-note', warnings[entry.warning] || warnings.unsupported));
        files.append(warning);
        continue;
      }
      const details = mk('details');
      const text = mk('pre', 'git-changes-patch');
      renderGitDiffPatch(text, entry.text);
      text.tabIndex = 0;
      text.setAttribute('aria-label', `Vorgemerkter Diff: ${entry.label}`);
      details.append(mk('summary', 'git-commit-file', entry.label), text);
      files.append(details);
    }
  }
  async function load() {
    const id = ++request;
    revision = undefined;
    reviewable = false;
    pending = true;
    check.disabled = reload.disabled = true;
    updateCommit();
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
      reviewable = result.entries.every(entry => !entry.warning);
      status.textContent = !reviewable
        ? 'Mindestens eine Datei konnte nicht vollständig geprüft werden. Hinweise stehen bei den Dateien.'
        : 'Keine auffälligen Muster im geprüften Diff. Das garantiert nicht, dass die Dateien unbedenklich sind.';
      renderEntries(result.entries);
    } catch { if (visible(id)) status.textContent = errors.unavailable; }
    finally {
      if (visible(id)) { pending = false; reload.disabled = false; updateCommit(); }
    }
  }
  check.onclick = async () => {
    if (!revision || pending) return;
    const id = ++request;
    pending = true;
    check.disabled = reload.disabled = true;
    updateCommit();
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
    } finally {
      if (visible(id)) { pending = false; reload.disabled = false; updateCommit(); }
    }
  };
  commit.onclick = async () => {
    if (commit.disabled || !revision) return;
    const id = ++request;
    const submittedMessage = message.value;
    pending = true;
    message.readOnly = true;
    back.disabled = check.disabled = reload.disabled = true;
    updateCommit();
    status.textContent = 'Commit wird geprüft …';
    try {
      const result = await api['git-commit-local'](selection, revision, submittedMessage);
      if (!visible(id)) return;
      if (result.status === 'cancelled') { status.textContent = 'Commit abgebrochen. Es wurde nichts geändert.'; return; }
      if (result.status === 'invalid-message') { status.textContent = errors[result.status]; return; }
      revision = undefined;
      files.replaceChildren();
      excluded.textContent = '';
      if (result.status === 'committed') {
        committed = true;
        status.textContent = `Commit ${result.commit.slice(0, 12)} auf ${result.branch} erstellt. Nicht gepusht.`;
        excluded.textContent = result.excluded ? `Weitere vorgemerkte Dateien bleiben erhalten: ${result.excluded}.` : '';
      } else status.textContent = errors[result.status] || errors.unavailable;
      if (result.lockWarning) status.textContent += ' Die Git-Sperre der App konnte nicht entfernt werden.';
    } catch {
      if (!visible(id)) return;
      revision = undefined;
      files.replaceChildren();
      status.textContent = errors['ref-uncertain'];
    } finally {
      if (visible(id)) {
        pending = false;
        message.readOnly = committed;
        back.disabled = false;
        check.disabled = !revision;
        reload.disabled = committed;
        updateCommit();
      }
    }
  };
  reload.onclick = () => void load();
  back.onclick = () => onBack(committed);
  return {
    node,
    open(filesToPreview) {
      selection = filesToPreview;
      committed = false;
      message.readOnly = false;
      back.disabled = false;
      node.hidden = false;
      back.focus({ preventScroll: true });
      void load();
    },
    close() {
      request++;
      node.hidden = true;
      files.replaceChildren();
      if (committed) message.value = suggestion = '';
    },
  };
}
