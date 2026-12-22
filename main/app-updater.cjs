'use strict';

// Manages desktop app updates via electron-updater and GitHub Releases.
// Note: This is separate from main/updates.cjs, which updates the managed Pi runtime.
function createAppUpdater(
  {
    currentVersion,
    isPackaged,
    isOnline = () => true,
    isQuitting = () => false,
    canInstall = () => true,
    onStatus = () => {},
  },
  { loadUpdater } = {},
) {
  let state = {
    status: isPackaged ? 'idle' : 'unsupported',
    current: currentVersion,
  };
  let updater = null;
  let initialized = false;
  let checkPromise = null;
  let downloadPromise = null;

  function emit(patch) {
    state = { ...patch, current: currentVersion };
    onStatus({ ...state });
    return { ...state };
  }

  function friendlyError(error) {
    const raw = typeof error?.message === 'string' ? error.message.trim() : String(error || '');
    if (/404|Not Found|No published versions/i.test(raw)) {
      return 'Auf GitHub wurde noch kein Windows-Release für diesen Updater gefunden.';
    }
    if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|network/i.test(raw)) {
      return 'Keine Verbindung zu GitHub. Prüfe deine Internetverbindung und versuche es erneut.';
    }
    if (/sha512|checksum|integrity/i.test(raw)) {
      return 'Die heruntergeladene Update-Datei konnte nicht verifiziert werden.';
    }
    if (/ERR_UPDATER_INVALID_SIGNATURE|not signed/i.test(raw)) {
      return 'Die Signaturprüfung der Update-Datei ist fehlgeschlagen.';
    }
    return raw ? raw.slice(0, 220) : 'Updateprüfung fehlgeschlagen.';
  }

  function ensureUpdater() {
    if (initialized) return updater;
    initialized = true;
    if (!isPackaged) return null;

    const loaded = loadUpdater ? loadUpdater() : require('electron-updater').autoUpdater;
    if (!loaded) return null;
    updater = loaded;

    // Downloads start only after explicit user action; once downloaded, quitting installs it cleanly.
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = true;
    updater.allowPrerelease = false;
    updater.allowDowngrade = false;
    if ('logger' in updater) updater.logger = null;

    updater.on('checking-for-update', () => {
      if (downloadPromise || state.status === 'downloaded') return;
      emit({ status: 'checking' });
    });

    updater.on('update-available', info => {
      if (downloadPromise || state.status === 'downloaded') return;
      const latest = info?.version;
      if (!latest) return;
      emit({
        status: 'available',
        latest,
        releaseDate: info?.releaseDate || null,
      });
    });

    updater.on('update-not-available', () => {
      if (downloadPromise || state.status === 'downloaded') return;
      emit({ status: 'current' });
    });

    updater.on('download-progress', progress => {
      const percent = Number.isFinite(progress?.percent) ? Math.max(0, Math.min(100, Math.round(progress.percent))) : 0;
      emit({
        status: 'downloading',
        latest: state.latest,
        percent,
        transferred: Number(progress?.transferred) || 0,
        total: Number(progress?.total) || 0,
      });
    });

    updater.on('update-downloaded', info => {
      const latest = info?.version || state.latest;
      emit({ status: 'downloaded', latest });
    });

    updater.on('error', error => {
      if (isQuitting()) return;
      if (state.status === 'downloaded') return;
      emit({ status: 'error', latest: state.latest, message: friendlyError(error) });
    });

    return updater;
  }

  function getState() {
    return { ...state };
  }

  function check() {
    if (!isPackaged) return Promise.resolve(emit({ status: 'unsupported' }));
    if (isQuitting()) return Promise.resolve(getState());
    if (state.status === 'downloaded' || downloadPromise) return Promise.resolve(getState());
    if (checkPromise) return checkPromise;
    if (!isOnline()) return Promise.resolve(emit({ status: 'offline' }));

    const instance = ensureUpdater();
    if (!instance) return Promise.resolve(emit({ status: 'unsupported' }));

    checkPromise = (async () => {
      emit({ status: 'checking' });
      try {
        await instance.checkForUpdates();
        return getState();
      } catch (error) {
        if (isQuitting()) return getState();
        return emit({ status: 'error', message: friendlyError(error) });
      } finally {
        checkPromise = null;
      }
    })();
    return checkPromise;
  }

  function download() {
    if (!isPackaged) return Promise.reject(new Error('In-App-Updates stehen nur in der installierten Windows-App zur Verfügung.'));
    if (isQuitting()) return Promise.reject(new Error('Pi Desktop wird gerade beendet.'));
    if (state.status === 'downloaded') return Promise.resolve(getState());
    if (downloadPromise) return downloadPromise;

    downloadPromise = (async () => {
      try {
        if (checkPromise) await checkPromise;
        if (state.status !== 'available') {
          throw new Error('Es ist aktuell kein herunterladbares Pi-Desktop-Update bestätigt.');
        }
        if (!isOnline()) {
          emit({ status: 'offline', latest: state.latest });
          throw new Error('Offline: Das Update kann gerade nicht heruntergeladen werden.');
        }

        const instance = ensureUpdater();
        if (!instance) throw new Error('In-App-Updater ist nicht verfügbar.');

        const target = state.latest;
        emit({ status: 'downloading', latest: target, percent: 0, transferred: 0, total: 0 });
        try {
          await instance.downloadUpdate();
          if (state.status !== 'downloaded') {
            emit({ status: 'downloaded', latest: target });
          }
          return getState();
        } catch (error) {
          const message = friendlyError(error);
          emit({ status: 'error', latest: target, message });
          throw new Error(message);
        }
      } finally {
        downloadPromise = null;
      }
    })();
    return downloadPromise;
  }

  function install() {
    if (!isPackaged) throw new Error('In-App-Updates stehen nur in der installierten Windows-App zur Verfügung.');
    if (state.status !== 'downloaded') throw new Error('Es wurde noch kein Update vollständig heruntergeladen.');
    if (!canInstall()) throw new Error('Warte, bis die laufende Antwort oder Aktion abgeschlossen ist.');
    const instance = ensureUpdater();
    if (!instance) throw new Error('In-App-Updater ist nicht verfügbar.');
    instance.quitAndInstall(false, true);
    return { installing: true, version: state.latest };
  }

  return { getState, check, download, install };
}

module.exports = { createAppUpdater };
