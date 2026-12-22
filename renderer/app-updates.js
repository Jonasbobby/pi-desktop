function createAppUpdateView({ api, isBusy = () => false }) {
  const $ = id => document.getElementById(id);
  const banner = $('app-update');
  const bannerTitle = $('app-update-title');
  const bannerStatus = $('app-update-status');
  const bannerProgress = $('app-update-progress');
  const bannerLater = $('app-update-later');
  const bannerAction = $('app-update-action');

  const settingsVersion = $('app-version');
  const settingsStatus = $('app-update-settings-status');
  const settingsProgress = $('app-update-settings-progress');
  const settingsCheck = $('app-update-check');
  const settingsAction = $('app-update-settings-action');

  if (!banner || !settingsStatus || !api['app-update-state']) {
    return {
      check: async () => null,
      receive: () => {},
      renderSettings: () => {},
      syncControls: () => {},
      isBusy: () => false,
    };
  }

  let state = { status: 'idle', current: '' };
  let dismissedVersion = null;
  let notice = null;
  let actionPending = false;

  function formatSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  }

  function statusText() {
    const { status, latest, percent = 0, transferred = 0, total = 0, message } = state;
    if (notice) return notice;
    switch (status) {
      case 'unsupported':
        return 'Automatische App-Updates sind nur in der installierten Windows-Version aktiv. Bei einer Git-Installation aktualisierst du über git pull.';
      case 'checking':
        return 'Prüfe auf neue Version von Pi Desktop …';
      case 'available':
        return `Pi Desktop ${latest} ist verfügbar.`;
      case 'downloading': {
        const done = formatSize(transferred);
        const full = formatSize(total);
        const sizeInfo = done && full ? ` (${done} von ${full})` : '';
        return `Pi Desktop ${latest || ''} wird heruntergeladen … ${percent} %${sizeInfo}`.replace(/\s+/g, ' ').trim();
      }
      case 'downloaded':
        return `Pi Desktop ${latest} ist bereit. Starte neu, um das Update zu installieren — oder es wird beim nächsten Schließen automatisch eingespielt.`;
      case 'current':
        return 'Pi Desktop ist aktuell.';
      case 'offline':
        return 'Offline: App-Updateprüfung wurde übersprungen.';
      case 'error':
        return message || 'App-Updateprüfung fehlgeschlagen.';
      default:
        return 'Noch nicht geprüft.';
    }
  }

  function renderBanner() {
    const { status, current, latest, percent = 0 } = state;
    const isVisible =
      (status === 'available' || status === 'downloading' || status === 'downloaded') &&
      latest !== dismissedVersion;

    banner.hidden = !isVisible;
    if (!isVisible) return;

    if (status === 'available') {
      bannerTitle.textContent = 'Pi-Desktop-Update verfügbar';
      bannerStatus.textContent = notice || `Pi Desktop ${current} → ${latest}`;
      bannerProgress.hidden = true;
      bannerLater.textContent = 'Später';
      bannerLater.disabled = false;
      bannerAction.textContent = 'Herunterladen';
      bannerAction.hidden = false;
    } else if (status === 'downloading') {
      bannerTitle.textContent = 'Update wird heruntergeladen';
      bannerStatus.textContent = statusText();
      bannerProgress.hidden = false;
      bannerProgress.value = percent;
      bannerLater.textContent = 'Im Hintergrund';
      bannerLater.disabled = false;
      bannerAction.textContent = `${percent} %`;
      bannerAction.hidden = false;
    } else if (status === 'downloaded') {
      bannerTitle.textContent = 'Update bereit zur Installation';
      bannerStatus.textContent = notice || `Pi Desktop ${latest} wird beim Neustart oder beim nächsten Schließen installiert.`;
      bannerProgress.hidden = true;
      bannerLater.textContent = 'Beim Schließen';
      bannerLater.disabled = false;
      bannerAction.textContent = 'Jetzt neu starten';
      bannerAction.hidden = false;
    }
  }

  function renderSettings() {
    const { status, current, percent = 0 } = state;
    if (current) {
      settingsVersion.hidden = false;
      settingsVersion.textContent = `Installierte Version: Pi Desktop ${current}`;
    } else {
      settingsVersion.hidden = true;
      settingsVersion.textContent = '';
    }
    settingsStatus.textContent = statusText();
    settingsProgress.hidden = status !== 'downloading';
    if (status === 'downloading') settingsProgress.value = percent;

    if (status === 'available') {
      settingsAction.hidden = false;
      settingsAction.textContent = 'Herunterladen';
    } else if (status === 'downloaded') {
      settingsAction.hidden = false;
      settingsAction.textContent = 'Jetzt neu starten';
    } else {
      settingsAction.hidden = true;
    }
  }

  function syncControls() {
    const busyChat = isBusy();
    const checking = state.status === 'checking';
    const downloading = state.status === 'downloading';
    const unsupported = state.status === 'unsupported';
    settingsCheck.disabled = unsupported || checking || downloading || actionPending;

    const disableAction =
      actionPending ||
      downloading ||
      (state.status === 'downloaded' && busyChat) ||
      (state.status !== 'available' && state.status !== 'downloaded');
    bannerAction.disabled = disableAction;
    settingsAction.disabled = disableAction;
  }

  function receive(nextState) {
    if (!nextState || typeof nextState !== 'object') return;
    if (nextState.status !== state.status) notice = null;
    state = { ...state, ...nextState };
    renderBanner();
    renderSettings();
    syncControls();
  }

  async function check() {
    if (state.status === 'checking' || state.status === 'downloading' || actionPending) return getSnapshot();
    notice = null;
    try {
      const next = await api['app-update-check']();
      if (next) receive(next);
    } catch (error) {
      receive({ status: 'error', message: error?.message || 'App-Updateprüfung fehlgeschlagen.' });
    }
    return getSnapshot();
  }

  function getSnapshot() {
    return { ...state };
  }

  async function runAction() {
    if (actionPending) return;
    if (state.status === 'available') {
      actionPending = true;
      notice = null;
      syncControls();
      try {
        dismissedVersion = null;
        const next = await api['app-update-download']();
        if (next) receive(next);
      } catch (error) {
        notice = error?.message || 'Download fehlgeschlagen.';
        renderBanner();
        renderSettings();
      } finally {
        actionPending = false;
        syncControls();
      }
      return;
    }
    if (state.status === 'downloaded') {
      if (isBusy()) {
        notice = 'Warte bitte, bis die laufende Antwort abgeschlossen ist.';
        renderBanner();
        renderSettings();
        return;
      }
      actionPending = true;
      notice = 'Pi Desktop wird neu gestartet und aktualisiert …';
      renderBanner();
      renderSettings();
      syncControls();
      try {
        await api['app-update-install']();
      } catch (error) {
        actionPending = false;
        notice = error?.message || 'Installation konnte nicht gestartet werden.';
        renderBanner();
        renderSettings();
        syncControls();
      }
    }
  }

  bannerLater.onclick = () => {
    if (state.latest) dismissedVersion = state.latest;
    banner.hidden = true;
  };
  bannerAction.onclick = runAction;
  settingsAction.onclick = runAction;
  settingsCheck.onclick = () => {
    dismissedVersion = null;
    void check();
  };

  void api['app-update-state']().then(receive).catch(() => {});

  return {
    check,
    receive,
    renderSettings,
    syncControls,
    isBusy: () => actionPending,
  };
}
