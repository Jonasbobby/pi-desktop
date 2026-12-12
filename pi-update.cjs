'use strict';

const { spawn } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const LATEST_VERSION_URL = 'https://pi.dev/api/latest-version';
const EXPECTED_PACKAGE = '@earendil-works/pi-coding-agent';
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const REQUEST_TIMEOUT_MS = 6000;

function parseStableVersion(value) {
  if (typeof value !== 'string') return null;
  const match = VERSION_PATTERN.exec(value);
  if (!match) return null;
  const parts = match.slice(1).map(Number);
  if (parts.some(part => !Number.isSafeInteger(part))) return null;
  return parts;
}

function isNewerPiVersion(candidate, installed) {
  const latest = parseStableVersion(candidate), current = parseStableVersion(installed);
  if (!latest || !current) return false;
  for (let index = 0; index < latest.length; index += 1) {
    if (latest[index] !== current[index]) return latest[index] > current[index];
  }
  return false;
}

async function checkPiUpdate(installed, { fetchImpl = globalThis.fetch, env = process.env, online = true } = {}) {
  const current = parseStableVersion(installed) ? installed : undefined;
  if (env?.PI_OFFLINE) return { status: 'offline', current };
  if (env?.PI_SKIP_VERSION_CHECK) return { status: 'disabled', current };
  if (!online) return { status: 'offline', current };
  const failure = { status: 'error', current };
  if (!current || typeof fetchImpl !== 'function') return failure;

  try {
    const response = await fetchImpl(LATEST_VERSION_URL, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response?.ok) return failure;

    const payload = await response.json();
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !parseStableVersion(payload.version)) return failure;
    if (payload.packageName !== undefined && payload.packageName !== EXPECTED_PACKAGE) return failure;
    return isNewerPiVersion(payload.version, current)
      ? { status: 'available', current, latest: payload.version }
      : { status: 'current', current };
  } catch {
    return failure;
  }
}

function stopUpdater(child) {
  if (!child.pid || child.exitCode != null || child.signalCode != null) return;
  if (process.platform !== 'win32') {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    return;
  }
  const taskkill = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  const killer = spawn(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  killer.once('error', () => child.kill('SIGKILL'));
  killer.once('close', code => { if (code !== 0) child.kill('SIGKILL'); });
}

async function runManagedPiUpdate(executable, { cli, root }, signal) {
  const deadline = AbortSignal.timeout(15 * 60_000);
  const cancel = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const abortError = () => new Error(deadline.aborted ? 'Pi-Update hat das Zeitlimit erreicht. Versuche es erneut.' : 'Pi-Update wurde abgebrochen.');
  if (cancel.aborted) throw abortError();
  const temporary = await mkdtemp(join(tmpdir(), 'pi-desktop-update-'));
  try {
    if (cancel.aborted) throw abortError();
    // Do not execute user/project selfUpdateCommand hooks or alternate installers.
    const overridden = new Set(['PI_CODING_AGENT_DIR', 'PI_MANAGED_INSTALL_ROOT', 'PI_SELF_UPDATE_COMMAND', 'PI_INSTALLER_API_BASE', 'PI_PACKAGE_DIR', 'NODE_OPTIONS', 'NODE_PATH']);
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !overridden.has(name.toUpperCase())));
    env.PI_CODING_AGENT_DIR = temporary;
    env.PI_MANAGED_INSTALL_ROOT = root;
    await new Promise((resolve, reject) => {
      const child = spawn(executable, [cli, 'update', '--self', '--no-approve'], {
        cwd: temporary, env, windowsHide: true, stdio: 'ignore', detached: process.platform !== 'win32',
      });
      const stop = () => stopUpdater(child);
      cancel.addEventListener('abort', stop, { once: true });
      child.once('error', () => reject(new Error('Der offizielle Pi-Updater konnte nicht gestartet werden.')));
      child.once('close', code => {
        cancel.removeEventListener('abort', stop);
        if (cancel.aborted) reject(abortError());
        else if (code === 0) resolve();
        else reject(new Error('Der offizielle Pi-Updater konnte das Update nicht abschließen. Versuche es erneut oder nutze „pi update“ im Terminal.'));
      });
    });
  } finally { await rm(temporary, { recursive: true, force: true }).catch(() => {}); }
}

module.exports = { checkPiUpdate, isNewerPiVersion, runManagedPiUpdate };
