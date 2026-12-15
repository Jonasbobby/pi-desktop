const fs = require('node:fs/promises');
const { lstatSync, realpathSync, readdirSync } = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { commitProjectMove, verifiedMove } = require('./project-identity.cjs');

const limit = 64n * 1024n * 1024n;
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const stamp = stat => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
const jsonlNames = files => files.filter(file => /\.jsonl$/i.test(file)).sort();
const sameFiles = (a, b) => a.length === b.length && a.every((name, index) => name === b[index]);

async function sessionFiles(directory) {
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || !samePath(await fs.realpath(directory), directory)) {
    throw new Error('Der Sitzungsordner ist kein direktes, lokales Verzeichnis.');
  }
  return jsonlNames(await fs.readdir(directory));
}

async function readFile(file) {
  const stat = await fs.lstat(file, { bigint: true });
  if (!stat.isFile() || !samePath(await fs.realpath(file), file)) throw new Error('Sitzungsdatei ist keine reguläre Datei.');
  if (stat.size > limit) throw new Error('Sitzungsdatei ist größer als 64 MiB.');
  const handle = await fs.open(file, 'r');
  try {
    if (stamp(await handle.stat({ bigint: true })) !== stamp(stat)) throw new Error('Sitzungsdatei wurde verändert.');
    const buffer = await handle.readFile();
    if (stamp(await handle.stat({ bigint: true })) !== stamp(stat) || BigInt(buffer.length) !== stat.size) {
      throw new Error('Sitzungsdatei wurde verändert.');
    }
    return { buffer, stat, digest: createHash('sha256').update(buffer).digest('hex') };
  } finally { await handle.close(); }
}

function parseLine(line) {
  try { return JSON.parse(line); } catch { throw new Error('Ungültige JSON-Zeile in der Sitzungsdatei.'); }
}

function parseSession(buffer) {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const header = parseLine(lines.shift());
  if (header?.type !== 'session' || header.version !== 3 || typeof header.cwd !== 'string' || !path.isAbsolute(header.cwd) ||
      typeof header.timestamp !== 'string' || !Number.isFinite(Date.parse(header.timestamp)) || typeof header.id !== 'string' ||
      header.id.length > 128 || !/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(header.id)) {
    throw new Error('Nur gültige Pi-Sitzungen im Format v3 können übernommen werden.');
  }
  const ids = new Set();
  const entries = lines.map(line => {
    const entry = parseLine(line);
    if (!entry || typeof entry.type !== 'string' || entry.type === 'session' || typeof entry.id !== 'string' || !entry.id ||
        ids.has(entry.id) || (entry.parentId !== null && !ids.has(entry.parentId))) throw new Error('Ungültiger Sitzungsverlauf.');
    ids.add(entry.id);
    return entry;
  });
  return { header, entries };
}

async function copySession(manager, source, copy, work, from, to, occupied) {
  const { buffer, stat, digest } = await readFile(source);
  const { header, entries } = parseSession(buffer);
  if (!samePath(path.resolve(header.cwd), from)) throw new Error('Sitzung gehört nicht zum bisherigen Projektpfad.');
  if (occupied.has(header.id)) throw new Error('Doppelte Chat-ID im Projekt.');
  occupied.add(header.id);

  // Pi may repair a file it reads. Give it a disposable input, never the original.
  const input = path.join(work, 'input.jsonl');
  await fs.writeFile(input, buffer);
  const fork = manager.forkFrom(input, to, copy, { id: header.id }).getSessionFile();
  if (!fork || !samePath(path.dirname(fork), copy)) throw new Error('Pi hat die Kopie nicht im erwarteten Ordner erstellt.');
  const checked = parseSession((await readFile(fork)).buffer);
  if (checked.header.id !== header.id || !samePath(checked.header.cwd, to) || JSON.stringify(checked.entries) !== JSON.stringify(entries)) {
    throw new Error('Pi hat die Chat-Kopie nicht vollständig erstellt.');
  }

  // Keep the original creation/parent metadata and the journal bytes; only the
  // copy's cwd changes. mtime controls --continue, even when the chat list sorts differently.
  const target = path.join(copy, path.basename(source));
  const restoredHeader = Buffer.from(`${JSON.stringify({ ...header, cwd: to })}\n`);
  const firstLineEnd = buffer.indexOf(0x0a);
  const body = buffer.subarray(firstLineEnd === -1 ? buffer.length : firstLineEnd + 1);
  const trailing = body.length && body.at(-1) !== 0x0a ? Buffer.from('\n') : Buffer.alloc(0);
  const handle = await fs.open(fork, 'w');
  try {
    const { bytesWritten } = await handle.writev([restoredHeader, body, trailing]);
    if (bytesWritten !== restoredHeader.length + body.length + trailing.length) throw new Error('Die Chat-Kopie wurde nicht vollständig geschrieben.');
    await handle.utimes(stat.atime, stat.mtime);
    await handle.sync();
  } finally { await handle.close(); }
  if (!samePath(fork, target)) {
    if ((await fs.readdir(copy)).some(file => samePath(file, path.basename(target)))) throw new Error('Dateinamen der Chat-Kopien überschneiden sich.');
    await fs.rename(fork, target);
  }
  if (!samePath(manager.findById(to, header.id, copy) || '', target)) throw new Error('Pi kann die Chat-Kopie am neuen Pfad nicht öffnen.');
  return { stamp: stamp(stat), digest };
}

async function relocateProject(userData, manager, move, { cancelled = () => false, manual = false } = {}) {
  const { identity } = verifiedMove(userData, move, { manual });
  const profile = await fs.realpath(userData);
  const sessions = path.join(profile, 'sessions'), source = path.join(sessions, identity.sessionKey);
  const sessionKey = randomBytes(32).toString('hex'), destination = path.join(sessions, sessionKey);
  const files = await sessionFiles(source);
  const work = await fs.mkdtemp(path.join(profile, 'project-move-')), copy = path.join(work, 'copies');
  let published = false, committed = false;
  const assertRunning = () => { if (cancelled()) throw new Error('Projektumzug abgebrochen.'); };
  try {
    await fs.mkdir(copy);
    const originals = new Map(), occupied = new Set();
    for (const file of files) {
      assertRunning();
      try {
        originals.set(file, await copySession(manager, path.join(source, file), copy, work, identity.directory, move.destination, occupied));
      } catch (error) { throw new Error(`Ein Chat konnte nicht übernommen werden: ${error.message}`); }
    }
    if (!sameFiles(await sessionFiles(source), files)) throw new Error('Die Chatliste wurde während der Übernahme verändert.');
    for (const [file, initial] of originals) {
      const current = await readFile(path.join(source, file));
      if (current.digest !== initial.digest || stamp(current.stat) !== initial.stamp) throw new Error('Eine Chatdatei wurde während der Übernahme verändert.');
    }
    assertRunning();
    await fs.rename(copy, destination);
    published = true;
    assertRunning();
    const updated = commitProjectMove(userData, move, sessionKey, () => {
      if (!samePath(realpathSync(source), source) || !samePath(realpathSync(destination), destination) ||
          !sameFiles(jsonlNames(readdirSync(source)), files)) throw new Error('Die Chatliste wurde während der Übernahme verändert.');
      for (const [file, initial] of originals) {
        const stat = lstatSync(path.join(source, file), { bigint: true });
        if (!stat.isFile() || stamp(stat) !== initial.stamp) throw new Error('Eine Chatdatei wurde während der Übernahme verändert.');
      }
    }, manual);
    committed = true;
    return updated;
  } finally {
    // The registry is the commit point. Inaccessible staging copies after a crash
    // do not replace the old project or take part in normal chat discovery.
    if (published && !committed) await fs.rm(destination, { recursive: true, force: true }).catch(() => {});
    await fs.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

async function copyChat(source, id, from, to, expected, verify) {
  const { buffer, stat } = await readFile(source);
  if (stamp(expected) !== stamp(stat)) throw new Error('Der Chat hat sich geändert. Bitte erneut auswählen.');
  const { header, entries } = parseSession(buffer);
  if (header.id !== id || !samePath(path.resolve(header.cwd), from) || samePath(from, to.project) ||
      !entries.some(entry => entry.type === 'message')) throw new Error('Der Chat kann nicht übernommen werden.');
  const directory = to.directory;
  await fs.mkdir(directory, { recursive: true });
  if (!(await fs.lstat(directory)).isDirectory() || !samePath(await fs.realpath(directory), directory)) {
    throw new Error('Ungültiger Zielordner für Chats.');
  }
  // Preserve the complete entry tree, but never link back to the original session file.
  const timestamp = new Date().toISOString(), newId = randomUUID();
  const next = { type: 'session', version: 3, id: newId, timestamp, cwd: to.project };
  const filename = `${timestamp.replace(/[:.]/g, '-')}_${newId}.jsonl`;
  const temporary = path.join(directory, `${filename}.tmp`);
  const handle = await fs.open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(`${JSON.stringify(next)}\n`);
      await handle.writeFile(buffer.subarray(buffer.indexOf(10) + 1));
      if (buffer.at(-1) !== 10) await handle.writeFile('\n');
      await handle.sync();
    } finally { await handle.close(); }
    if (stamp(await fs.lstat(source, { bigint: true })) !== stamp(stat) || !samePath(await fs.realpath(directory), directory)) {
      throw new Error('Chat oder Zielordner hat sich während des Kopierens geändert.');
    }
    verify();
    // Publish only the finished journal, without replacing an existing file.
    await fs.link(temporary, path.join(directory, filename));
    return newId;
  } finally { await fs.unlink(temporary).catch(() => {}); }
}

module.exports = { relocateProject, copyChat };
