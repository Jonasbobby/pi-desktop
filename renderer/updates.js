function createRuntimeUpdateView({ api, apply, setLocked, onChange }) {
  const $ = id => document.getElementById(id);
  const banner = $('pi-update'), bannerStatus = $('pi-update-status');
  const bannerInstall = $('pi-update-install'), later = $('pi-update-later');
  const dialog = $('runtime-dialog'), settingsInstall = $('runtime-install');
  const recheck = $('runtime-check'), back = $('runtime-back');
  const messages = {
    current: 'Die Pi-Laufzeit ist aktuell.',
    offline: 'Offline: Die Updateprüfung wurde übersprungen.',
    disabled: 'Die Updateprüfung ist in der Pi-Konfiguration deaktiviert.',
    error: 'Updateprüfung fehlgeschlagen. Prüfe die Verbindung und versuche es erneut.',
  };
  let result, notice, checking = false, installing = false, dismissedRelease;

  function syncControls(blocked) {
    bannerInstall.disabled = settingsInstall.disabled = blocked || checking || installing || result?.status !== 'available';
    recheck.disabled = checking || installing;
    back.disabled = installing;
  }
  function renderSettings() {
    const { current, latest, status } = result || {};
    const version = $('runtime-version');
    version.hidden = !current;
    version.textContent = current ? `Installierte Version: Pi ${current}` : '';
    $('runtime-status').textContent = checking ? 'Prüfe auf Updates …' : notice || (status === 'available'
      ? `Pi ${latest} ist verfügbar.` : messages[status] || 'Noch nicht geprüft.');
    settingsInstall.hidden = status !== 'available';
  }
  async function check() {
    if (checking || installing) return;
    checking = true;
    notice = undefined;
    renderSettings();
    onChange();
    try {
      const failure = { status: 'error', current: result?.current };
      result = await api['pi-update-check']().catch(() => failure) || failure;
      const available = result.status === 'available';
      banner.hidden = !available || result.latest === dismissedRelease;
      if (available) {
        $('pi-update-title').textContent = 'Pi-Update verfügbar';
        bannerStatus.textContent = `Pi ${result.current} → ${result.latest}`;
        bannerInstall.hidden = false;
        later.textContent = 'Später';
      }
    } finally {
      checking = false;
      renderSettings();
      onChange();
    }
  }

  $('runtime-open').onclick = () => { renderSettings(); dialog.showModal(); };
  back.onclick = () => dialog.close();
  recheck.onclick = check;
  dialog.oncancel = event => { if (installing) event.preventDefault(); };
  later.onclick = () => {
    if (result?.status === 'available') dismissedRelease = result.latest;
    banner.hidden = true;
  };
  bannerInstall.onclick = settingsInstall.onclick = async () => {
    if (bannerInstall.disabled) return;
    installing = true;
    setLocked(true);
    later.disabled = true;
    notice = bannerStatus.textContent = 'Pi wird aktualisiert …';
    renderSettings();
    onChange();
    try {
      const { state, version, warning } = await api['pi-update-install']();
      apply(state);
      result = { status: 'current', current: version };
      $('pi-update-title').textContent = 'Pi aktualisiert';
      notice = bannerStatus.textContent = warning || `Pi ${version} ist installiert.`;
      bannerInstall.hidden = true;
      later.textContent = 'Schließen';
      later.disabled = false;
      if (!banner.hidden && !dialog.open) later.focus();
    } catch (error) { notice = bannerStatus.textContent = error.message; }
    finally {
      later.disabled = false;
      installing = false;
      setLocked(false);
      renderSettings();
      onChange();
    }
  };

  return { check, syncControls };
}
