function createExtensionSettings({ api, mk, apply, reserve }) {
  const $ = id => document.getElementById(`extensions-${id}`);
  const input = $('package-input'), list = $('package-list');
  const feedback = {
    package: { status: $('package-status'), error: $('package-error') },
    trust: { status: $('trust-status'), error: $('trust-error') },
  };
  const allow = $('trust-allow'), block = $('trust-block'), install = $('package-install'), reload = $('refresh');
  let project, loading = false, saving = false;

  function buttons() {
    const pending = loading || saving;
    input.disabled = install.disabled = reload.disabled = pending;
    for (const button of list.querySelectorAll('button')) button.disabled = pending;
    allow.disabled = pending || !project || project.decision === 'allow';
    block.disabled = pending || !project || project.decision === 'block';
  }
  function setStatus(scope, text = '') {
    const node = feedback[scope].status;
    node.textContent = text;
    node.hidden = !text;
  }
  function showError(scope, reason) {
    const node = feedback[scope].error;
    node.textContent = reason?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || '';
    node.hidden = !node.textContent;
  }
  function clearFeedback(preserveScope) {
    for (const scope of Object.keys(feedback)) {
      if (scope === preserveScope) continue;
      setStatus(scope, '');
      showError(scope);
    }
  }
  async function refresh(preserveScope = null) {
    if (loading) return;
    loading = true;
    buttons();
    if (!preserveScope) { clearFeedback(); setStatus('package', 'Erweiterungen werden geladen …'); }
    try {
      const data = await api['extensions-status']();
      project = data.project;
      const pathNode = $('project-path');
      $('project-actions').hidden = $('project-state').hidden = !project;
      $('project-state').textContent = { allow: 'Freigegeben', block: 'Blockiert', default: 'Pi-Standard' }[project?.decision] || '';
      pathNode.textContent = project?.path || 'Kein normales Projekt geöffnet.';
      pathNode.title = project?.path || '';
      $('packages-count').textContent = data.packages.length ? '' : 'Keine globalen npm-Pakete eingetragen.';
      list.replaceChildren();
      for (const source of data.packages) {
        const row = mk('div', 'performance-project-row');
        row.setAttribute('role', 'listitem');
        const name = mk('span', 'performance-project-path', source);
        const remove = mk('button', 'secondary', 'Entfernen');
        remove.type = 'button';
        remove.setAttribute('aria-label', `${source} entfernen`);
        remove.onclick = () => mutate('package', 'extensions-package', ['remove', source], 'Globales Paket entfernt.');
        row.append(name, remove);
        list.append(row);
      }
      if (!preserveScope) setStatus('package', '');
    } catch (reason) {
      project = null;
      $('project-actions').hidden = $('project-state').hidden = true;
      $('project-path').textContent = $('project-path').title = $('packages-count').textContent = '';
      list.replaceChildren();
      if (!preserveScope) setStatus('package', '');
      showError(preserveScope || 'package', reason);
    } finally { loading = false; buttons(); }
  }
  async function mutate(scope, channel, args, success) {
    if (loading || saving) return;
    clearFeedback();
    const release = reserve();
    if (!release) { setStatus(scope, 'Warte, bis Pi fertig ist.'); return; }
    saving = true;
    buttons();
    setStatus(scope, 'Warte auf Bestätigung oder Abschluss …');
    try {
      const result = await api[channel](...args);
      if (result.cancelled) { setStatus(scope, 'Aktion abgebrochen.'); return; }
      if (result.state) await apply(result.state);
      if (args[0] === 'install') input.value = '';
      setStatus(scope, result.warning || success);
      await refresh(scope);
    } catch (reason) {
      setStatus(scope, '');
      showError(scope, reason);
    } finally { saving = false; release(); buttons(); }
  }
  $('package-form').onsubmit = event => {
    event.preventDefault();
    if (input.value.trim()) void mutate('package', 'extensions-package', ['install', input.value.trim()], 'Globales Paket installiert.');
  };
  reload.onclick = () => refresh();
  allow.onclick = () => project && mutate('trust', 'extensions-trust', [project.id, 'allow'], 'Projekt freigegeben.');
  block.onclick = () => project && mutate('trust', 'extensions-trust', [project.id, 'block'], 'Lokale Ressourcen blockiert.');
  buttons();
  return { refresh, isSaving: () => saving };
}
