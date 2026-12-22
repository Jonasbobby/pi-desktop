const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

// Only npm registry references, not npm aliases, URLs, paths, flags or Git refs.
const npmSpec = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?:@[a-z0-9][a-z0-9.+-]*)?$/i;
function npmSource(input) {
  const spec = typeof input === 'string' ? input.trim().replace(/^npm:/i, '') : '';
  if (spec.length > 240 || !npmSpec.test(spec)) throw new Error('Gib einen gültigen npm-Paketnamen ein, optional mit Version (z. B. pi-context-prune@3.3.0).');
  return `npm:${spec}`;
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

function listNpmExtensions(profile) {
  const settings = readJson(path.join(profile, 'settings.json'), {});
  if (!settings || typeof settings !== 'object' || (settings.packages !== undefined && !Array.isArray(settings.packages))) {
    throw new Error('Die globalen Pi-Paketeinstellungen sind ungültig.');
  }
  const sources = (settings.packages || []).flatMap(entry => {
    const source = typeof entry === 'string' ? entry : entry?.source;
    if (typeof source !== 'string' || !source.startsWith('npm:')) return [];
    try { return [npmSource(source)]; } catch { return []; }
  });
  return [...new Set(sources)].sort((a, b) => a.localeCompare(b));
}

function supportsProjectApproval(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version || '');
  return Boolean(match && (+match[1] > 1 || (+match[1] === 1 && +match[2] >= 11)));
}

async function changeNpmExtension({ node, runtime, profile, workspace, action, source }, run = promisify(execFile)) {
  if (action !== 'install' && action !== 'remove') throw new Error('Unbekannte Paketaktion.');
  const normalized = npmSource(source);
  if (!supportsProjectApproval(runtime.version)) throw new Error('Aktualisiere zuerst die Pi-Laufzeit auf mindestens 1.11.0.');
  try {
    await run(node, [runtime.cli, action, normalized, '--no-approve'], {
      cwd: workspace, env: { ...process.env, PI_CODING_AGENT_DIR: profile, PI_MANAGED_INSTALL_ROOT: runtime.root },
      windowsHide: true, timeout: 180_000, maxBuffer: 1024 * 1024,
    });
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Node.js oder Pi konnte nicht gestartet werden.');
    if (error.killed) throw new Error('Die Paketaktion wurde abgebrochen oder hat zu lange gedauert.');
    // Installer output may contain private paths or npm configuration.
    throw new Error(action === 'install'
      ? 'Das Paket konnte nicht installiert werden. Prüfe den Paketnamen, die Internetverbindung und die npm-Installation.'
      : 'Das Paket konnte nicht entfernt werden.');
  }
  const installed = listNpmExtensions(profile).includes(normalized);
  if (installed !== (action === 'install')) throw new Error('Pi hat die Änderung in den Paketeinstellungen nicht bestätigt.');
}

function readProjectDecisions(file) {
  const entries = readJson(file, []);
  if (!Array.isArray(entries) || entries.some(entry => !entry || !['allow', 'block'].includes(entry.decision) ||
    !['projectId', 'directory', 'folderId'].every(key => typeof entry[key] === 'string' && entry[key]))) {
    throw new Error('Die Projektfreigaben von Pi Desktop konnten nicht gelesen werden.');
  }
  return entries;
}

function projectDecision(file, identity) {
  if (!identity?.folderId || !identity.directory) return 'default';
  return readProjectDecisions(file).find(entry => entry.projectId === identity.projectId &&
    entry.directory === identity.directory && entry.folderId === identity.folderId)?.decision ?? 'default';
}

function saveProjectDecision(file, identity, decision) {
  if (!identity?.projectId || !identity.directory || !identity.folderId || !['allow', 'block'].includes(decision)) {
    throw new Error('Ungültige Projektfreigabe.');
  }
  const entries = readProjectDecisions(file).filter(entry => entry.projectId !== identity.projectId);
  entries.push({ projectId: identity.projectId, directory: identity.directory, folderId: identity.folderId, decision });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(entries, null, 2), { flag: 'wx', flush: true });
    fs.renameSync(temporary, file);
  } finally { fs.rmSync(temporary, { force: true }); }
}

module.exports = { npmSource, listNpmExtensions, changeNpmExtension, projectDecision, saveProjectDecision, supportsProjectApproval };
