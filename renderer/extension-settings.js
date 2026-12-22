function createExtensionSettings({ api, mk, apply, reserve }) {
  const $ = id => document.getElementById(`extensions-${id}`);
  const input = $('package-input'), list = $('package-list'), status = $('status'), error = $('error');
  const allow = $('trust-allow'), block = $('trust-block'), install = $('package-install'), reload = $('refresh');
  let project, loading = false, saving = false;

  function buttons() {
    const pending = loading || saving;
    input.disabled = install.disabled = reload.disabled = pending;
    for (const button of list.querySelectorAll('button')) button.disabled = pending;
    allow.disabled = pending || !project || project.decision === 'allow';
    block.disabled = pending || !project || project.decision === 'block';
  }
  function showError(reason) {
    error.textContent = reason?.message?.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') || '';
    error.hidden = !error.textContent;
  }
  async function refresh(preserveStatus = false) {
    if (loading) return;
    loading = true;
    buttons();
    if (!preserveStatus) { showError(); status.textContent = 'Erweiterungen werden geladen …'; }
    try {
      const data = await api['extensions-status']();
      project = data.project;
      $('project-actions').hidden = $('project-state').hidden = !project;
      $('project-state').textContent = { allow: 'Freigegeben', block: 'Blockiert', default: 'Pi-Standard' }[project?.decision] || '';
      $('project-path').textContent = project?.path || 'Kein normales Projekt geöffnet.';
      $('packages-count').textContent = data.packages.length ? '' : 'Keine globalen npm-Pakete eingetragen.';
      list.replaceChildren();
      for (const source of data.packages) {
        const row = mk('div', 'performance-project-row');
        row.setAttribute('role', 'listitem');
        const name = mk('span', 'performance-project-path', source);
        const remove = mk('button', 'secondary', 'Entfernen');
        remove.type = 'button';
        remove.setAttribute('aria-label', `${source} entfernen`);
        remove.onclick = () => mutate('extensions-package', ['remove', source], 'Globales Paket entfernt.');
        row.append(name, remove);
        list.append(row);
      }
      if (!preserveStatus) status.textContent = '';
    } catch (reason) {
      project = null;
      $('project-actions').hidden = $('project-state').hidden = true;
      $('project-path').textContent = $('packages-count').textContent = '';
      list.replaceChildren();
      if (!preserveStatus) status.textContent = '';
      showError(reason);
    } finally { loading = false; buttons(); }
  }
  async function mutate(channel, args, success) {
    if (loading || saving) return;
    showError();
    const release = reserve();
    if (!release) { status.textContent = 'Warte, bis Pi fertig ist.'; return; }
    saving = true;
    buttons();
    status.textContent = 'Warte auf Bestätigung oder Abschluss …';
    try {
      const result = await api[channel](...args);
      if (result.cancelled) { status.textContent = 'Aktion abgebrochen.'; return; }
      if (result.state) await apply(result.state);
      if (args[0] === 'install') input.value = '';
      status.textContent = result.warning || success;
      await refresh(true);
    } catch (reason) {
      status.textContent = '';
      showError(reason);
    } finally { saving = false; release(); buttons(); }
  }
  $('package-form').onsubmit = event => {
    event.preventDefault();
    if (input.value.trim()) void mutate('extensions-package', ['install', input.value.trim()], 'Globales Paket installiert.');
  };
  reload.onclick = () => refresh();
  allow.onclick = () => project && mutate('extensions-trust', [project.id, 'allow'], 'Projekt freigegeben.');
  block.onclick = () => project && mutate('extensions-trust', [project.id, 'block'], 'Lokale Ressourcen blockiert.');
  buttons();
  return { refresh, isSaving: () => saving };
}
