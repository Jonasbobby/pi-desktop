const fs = require('node:fs/promises');
const { constants } = require('node:fs');
const path = require('node:path');

const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_HITS = 50;
const PREVIEW_LENGTH = 180;
const samePath = (a, b) => process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
const sameFile = (a, b) => b.isFile() && a.dev === b.dev && a.ino === b.ino &&
  a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
const compact = text => text.replace(/\s+/gu, ' ').trim();
const validId = id => typeof id === 'string' && id.length <= 128 && /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i.test(id);

async function readJournal(file, signal) {
  const before = await fs.lstat(file, { bigint: true });
  if (!before.isFile() || !samePath(await fs.realpath(file), file)) return;
  if (before.size > MAX_FILE_BYTES) throw new Error('Desktop chat journal is too large');
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!sameFile(before, await handle.stat({ bigint: true }))) throw new Error('Desktop chat journal changed');
    // Size the read from the checked file rather than following an append past the byte limit.
    const buffer = Buffer.allocUnsafe(Number(before.size));
    for (let offset = 0; offset < buffer.length;) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, offset, Math.min(1024 * 1024, buffer.length - offset), offset);
      if (!bytesRead) throw new Error('Desktop chat journal changed');
      offset += bytesRead;
    }
    if (!sameFile(before, await fs.lstat(file, { bigint: true }))) throw new Error('Desktop chat journal changed');
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer), mtime: Number(before.mtimeMs) };
  } finally { await handle.close(); }
}

function messageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) throw new Error('Invalid desktop chat message');
  const parts = [];
  for (const block of content) {
    if (typeof block?.type !== 'string') throw new Error('Invalid desktop chat content block');
    if (block.type !== 'text') continue;
    if (typeof block.text !== 'string') throw new Error('Invalid desktop chat text block');
    parts.push(block.text);
  }
  return parts.join(' ');
}

function phrasePattern(text) {
  return new RegExp(compact(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu');
}

function chatMessageMatches(message, query) {
  return (message?.role === 'assistant' || message?.role === 'user') &&
    phrasePattern(query).test(compact(messageText(message.content)));
}

function matchingPreview(text, pattern) {
  const normalized = compact(text);
  const match = pattern.exec(normalized);
  if (!match) return;
  const before = Math.min(60, Math.max(0, PREVIEW_LENGTH - match[0].length));
  const start = Math.max(0, match.index - before);
  const end = start + PREVIEW_LENGTH;
  const excerpt = normalized.slice(start, end);
  const leading = excerpt.length - excerpt.trimStart().length;
  return {
    preview: `${start ? '…' : ''}${excerpt.trim()}${end < normalized.length ? '…' : ''}`,
    matchStart: match.index - start - leading + Number(start > 0),
    matchLength: match[0].length,
  };
}

function matchJournal({ text, mtime }, { projectId, project, titles }, pattern) {
  let end = text.indexOf('\n');
  const header = JSON.parse(end === -1 ? text : text.slice(0, end));
  const version = header?.version ?? 1;
  if (header?.type !== 'session' || !validId(header.id) || typeof header.cwd !== 'string' ||
      !path.isAbsolute(header.cwd) || ![1, 2, 3].includes(version)) throw new Error('Invalid desktop chat header');
  if (!samePath(header.cwd, project)) return;

  // Pi reopens at the last persisted entry. Follow its parents through the raw
  // transcript, not the model context (which omits messages before compaction).
  const entries = new Map();
  let leaf = null, journalTitle = '';
  for (let start = end === -1 ? text.length : end + 1; start < text.length; start = end + 1) {
    end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    const entry = JSON.parse(text.slice(start, end));
    const id = version === 1 ? start : entry?.id;
    const parent = version === 1 ? leaf : entry?.parentId;
    if (typeof entry?.type !== 'string' || !entry.type || entry.type === 'session' ||
        (version !== 1 && (typeof id !== 'string' || !id)) || entries.has(id) ||
        (parent !== null && !entries.has(parent))) throw new Error('Invalid desktop chat entry');
    let body, updated;
    if (entry.type === 'message') {
      const { role, content, timestamp } = entry.message ?? {};
      if (typeof role !== 'string' || !role) throw new Error('Invalid desktop chat message');
      if (role === 'user' || role === 'assistant') {
        body = messageText(content);
        updated = Number.isFinite(timestamp) ? timestamp : Date.parse(entry.timestamp);
      }
    } else if (entry.type === 'session_info') {
      if (entry.name != null && typeof entry.name !== 'string') throw new Error('Invalid desktop chat title');
      journalTitle = entry.name?.trim() || '';
    }
    entries.set(id, { parent, body, updated });
    leaf = id;
  }

  const { id } = header;
  const local = titles && Object.hasOwn(titles, id) ? titles[id] : undefined;
  const localTitle = typeof local === 'string' ? local.trim() : '';
  let excerpt, entryId, updated = 0;
  for (let key = leaf; key !== null;) {
    const entry = entries.get(key);
    if (Number.isFinite(entry.updated)) updated = Math.max(updated, entry.updated);
    if (!excerpt && entry.body) {
      excerpt = matchingPreview(entry.body, pattern);
      if (excerpt) entryId = typeof key === 'string' ? key : null;
    }
    key = entry.parent;
  }
  excerpt ??= matchingPreview(localTitle, pattern) ?? matchingPreview(journalTitle, pattern);
  if (!excerpt) return;
  const created = Date.parse(header.timestamp);
  return { projectId, id, name: (localTitle || journalTitle).slice(0, 200), ...excerpt,
    ...(entryId !== undefined && { entryId }), updated: updated || (Number.isFinite(created) ? created : mtime) };
}

async function searchDesktopChats(locations, query, { signal } = {}) {
  signal?.throwIfAborted();
  const needle = compact(query);
  const hits = [];
  let partial = false, capped = false;
  if (!needle) return { hits, partial, capped };
  const pattern = phrasePattern(needle);

  // No SDK import is needed: the public parser skips malformed lines, and
  // SessionManager.open can repair journals. This scan must detect damage without writes.
  for (const location of locations) {
    signal?.throwIfAborted();
    const directory = path.resolve(location.directory);
    let files;
    try {
      const stat = await fs.lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (!stat) continue; // An unused workspace need not have a sessions store yet.
      if (!stat.isDirectory() || !samePath(await fs.realpath(directory), directory)) {
        partial = true;
        continue;
      }
      files = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      signal?.throwIfAborted();
      partial = true;
      continue;
    }
    for (const file of files) {
      signal?.throwIfAborted();
      if (!file.isFile() || !/\.jsonl$/i.test(file.name)) continue;
      try {
        const journal = await readJournal(path.join(directory, file.name), signal);
        signal?.throwIfAborted();
        if (!journal) continue;
        const hit = matchJournal(journal, location, pattern);
        if (!hit) continue;
        const index = hits.findIndex(other => other.projectId === hit.projectId && other.id === hit.id);
        if (index !== -1) {
          if (hits[index].updated >= hit.updated) continue;
          hits.splice(index, 1);
        }
        hits.push(hit);
        hits.sort((a, b) => b.updated - a.updated || a.projectId.localeCompare(b.projectId) || a.id.localeCompare(b.id));
        if (hits.length > MAX_HITS) {
          hits.pop();
          capped = true;
        }
      } catch (error) {
        signal?.throwIfAborted();
        partial = true;
      }
    }
  }
  signal?.throwIfAborted();
  return { hits, partial, capped };
}

module.exports = { searchDesktopChats, chatMessageMatches };
