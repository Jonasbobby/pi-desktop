'use strict';

const { checkPiUpdate, isNewerPiVersion, runManagedPiUpdate } = require('../pi-update.cjs');

function createRuntimeUpdates(
  { findRuntime, isOnline, nodeExecutable, isQuitting, hasLiveBackend, reserveInstallation },
  { checkForUpdate = checkPiUpdate, runUpdater = runManagedPiUpdate } = {},
) {
  let updateCheck, updateOffer, updateWork, updateAbort;

  function check() {
    if (updateWork) throw new Error('Ein Pi-Update wird gerade installiert.');
    return updateCheck ??= (async () => {
      let result;
      try { result = await checkForUpdate(findRuntime().version, { online: isOnline() }); }
      catch { result = { status: 'error' }; }
      updateOffer = result.status === 'available' ? result.latest : null;
      return result;
    })().finally(() => { updateCheck = undefined; });
  }

  async function installOfferedUpdate(signal) {
    if (updateCheck) throw new Error('Warte, bis die Updateprüfung fertig ist.');
    if (!updateOffer) throw new Error('Es liegt kein bestätigtes Pi-Update vor.');
    const expected = updateOffer;
    const { readPreviousState, release, reconnect } = reserveInstallation();
    let previous, installedVersion;
    try {
      previous = await readPreviousState();
      if (isQuitting()) throw new Error('Pi Desktop wird beendet.');
      const installed = findRuntime();
      if (isNewerPiVersion(expected, installed.version)) await runUpdater(nodeExecutable(), installed, signal);
      installedVersion = findRuntime().version;
      if (installedVersion !== expected && !isNewerPiVersion(installedVersion, expected)) {
        throw new Error('Die neue Pi-Version konnte nicht bestätigt werden. Versuche es erneut oder nutze „pi update“ im Terminal.');
      }
      updateOffer = null;
    } finally { release(); }
    if (isQuitting()) return { version: installedVersion };
    try {
      const state = await reconnect(previous?.sessionFile);
      return { version: installedVersion, state };
    } catch {
      return { version: installedVersion, warning: hasLiveBackend()
        ? 'Pi wurde aktualisiert. Der aktuelle Chat läuft weiter mit der alten Version. Starte Pi Desktop später neu.'
        : 'Pi wurde aktualisiert, aber der Chat konnte nicht neu geladen werden. Öffne das Projekt erneut.' };
    }
  }

  function install() {
    if (updateWork) throw new Error('Pi wird bereits aktualisiert.');
    updateAbort = new AbortController();
    updateWork = installOfferedUpdate(updateAbort.signal).finally(() => { updateWork = updateAbort = undefined; });
    return updateWork;
  }

  function cancelInstallation() {
    if (!updateWork) return;
    updateAbort.abort();
    return updateWork;
  }

  return { check, install, cancelInstallation };
}

module.exports = { createRuntimeUpdates };
