function createGitPushPreview({ api, mk, onBack, refresh }) {
  const node = mk('section', 'git-commit-preview git-push-preview');
  const back = mk('button', 'secondary', '← Zur Übersicht');
  const target = mk('p', 'git-commit-file');
  const status = mk('p', 'usage-note');
  status.setAttribute('role', 'status');
  const list = mk('ol', 'git-commit-file');
  const actions = mk('div', 'git-commit-actions');
  const read = mk('button', 'secondary', 'Serverstand abrufen');
  const push = mk('button', 'primary', 'Push bestätigen …');
  back.type = read.type = push.type = 'button';
  actions.append(read, push);
  node.append(back, mk('h3', '', 'Push-Vorschau'), target, mk('p', 'usage-note',
    'Ein Push umfasst die Commits des gesamten Repositorys, auch außerhalb dieses Projektordners. Keine Tags oder uncommitteten Änderungen.'), status, actions, list);
  const messages = {
    'branch-required': 'Wähle einen lokalen Branch mit Commits und einem eingerichteten Zielbranch.',
    'no-upstream': 'Kein Ziel eingerichtet. Richte Remote und Upstream zuerst außerhalb der App ein.',
    'unsupported-target': 'Kein eindeutiges unterstütztes HTTPS-Ziel. Nutze für SSH oder eigene Push-Einstellungen das Terminal.',
    'hooks-present': 'Eigene Git-Hooks sind konfiguriert. Bitte im Terminal pushen.',
    'remote-error': 'Serverstand nicht lesbar. Prüfe Verbindung, Ziel und Git-Anmeldung.',
    'missing-branch': 'Der Zielbranch fehlt auf dem Server. Die App erstellt keinen neuen Branch.',
    'not-ahead': 'Der Serverstand fehlt lokal oder die Verläufe weichen voneinander ab. Bitte zuerst im Terminal abgleichen.',
    'push-error': 'Push nicht bestätigt. Der lokale Commit bleibt erhalten. Bitte Serverstand erneut prüfen.',
    changed: 'Branch, Ziel oder Stand hat sich geändert. Bitte die Push-Vorschau neu öffnen.',
    operation: 'Eine andere Git-Aktion läuft. Bitte danach erneut versuchen.',
    current: 'Der Zielbranch ist bereits auf dem aktuellen Stand.',
    large: 'Vorschau zu groß (maximal 100 Commits). Bitte im Terminal prüfen.',
    unavailable: 'Push nicht verfügbar. Beende laufende Aufgaben und prüfe das Projekt.',
    pushed: 'Push erfolgreich. Der bestätigte Branch wurde übertragen.',
    cancelled: 'Push abgebrochen. Es wurde nichts übertragen.',
  };
  let request = 0, key, revision;
  function close() {
    request++;
    node.hidden = true;
    key = revision = undefined;
    target.textContent = '';
    list.replaceChildren();
  }
  async function perform(step) {
    const id = ++request;
    const active = () => id === request && node.isConnected && !node.hidden;
    const submitting = step === 'confirm';
    refresh.disabled = back.disabled = submitting;
    read.disabled = push.disabled = true;
    if (!submitting) { list.replaceChildren(); revision = undefined; push.hidden = true; }
    status.textContent = step === 'target' ? 'Ziel wird lokal geprüft …' : submitting
      ? 'Stand wird geprüft. Erst nach Bestätigung wird gepusht …' : 'Zielbranch wird auf dem Server geprüft …';
    try {
      const result = await api[`git-push-${step}`](key, revision);
      if (!active()) return;
      if (result.status !== 'ready') {
        status.textContent = messages[result.status] || messages.unavailable;
        if (result.status !== 'cancelled') { revision = undefined; list.replaceChildren(); }
        if (result.status === 'changed') key = undefined;
      } else if (step === 'target') {
        key = result.key;
        target.textContent = `${result.remote} · ${result.url} · ${result.branch} → ${result.destination}`;
        status.textContent = 'Beim Abrufen kontaktiert Git dieses Ziel und liest den Branch. Dabei wird nichts gepusht.';
      } else {
        revision = result.revision;
        status.textContent = `Ausgehende Commits: ${result.commits.length} · ${result.base.slice(0, 12)} → ${result.head.slice(0, 12)}`;
        for (const entry of result.commits) list.append(mk('li', '', `${entry.oid.slice(0, 12)} · ${entry.subject}`));
      }
    } catch {
      if (active()) {
        revision = undefined;
        list.replaceChildren();
        status.textContent = submitting ? messages['push-error'] : messages.unavailable;
      }
    } finally {
      if (active()) {
        refresh.disabled = back.disabled = false;
        read.hidden = read.disabled = !key;
        push.hidden = push.disabled = !revision;
      }
    }
  }
  back.onclick = onBack;
  read.onclick = () => perform('preview');
  push.onclick = () => perform('confirm');
  close();
  return { node, close, open() {
    close();
    node.hidden = false;
    read.hidden = true;
    back.focus({ preventScroll: true });
    void perform('target');
  } };
}
