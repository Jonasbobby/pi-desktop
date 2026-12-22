const { createHash } = require('node:crypto');

const validId = id => typeof id === 'string' && id.length > 0;

function chatMessageChecksum(message) {
  return createHash('sha256').update(JSON.stringify(message)).digest('hex');
}

function hasText(content) {
  if (typeof content === 'string') return Boolean(content.trim());
  return Array.isArray(content) && content.some(block =>
    block?.type === 'text' && typeof block.text === 'string' && block.text.trim());
}

function projectedMessages(projectionProvider, entries, leafId) {
  if (typeof projectionProvider !== 'function' || !Array.isArray(entries) || !validId(leafId)) return null;

  // Pi journals are append-only. Reject broken ancestry before calling the SDK,
  // whose path walker can loop on cycles and falls back on an unknown leaf.
  const byId = new Map();
  for (const entry of entries) {
    if (!validId(entry?.id) || !validId(entry.type) || entry.type === 'session' || byId.has(entry.id) ||
        (entry.parentId !== null && !byId.has(entry.parentId)) ||
        (entry.type === 'message' && !validId(entry.message?.role))) return null;
    byId.set(entry.id, entry);
  }
  if (!byId.has(leafId)) return null;

  const projection = projectionProvider(entries, leafId, byId);
  if (!Array.isArray(projection?.entries) || !Array.isArray(projection.messages)) return null;
  const count = projection.messages.length;
  const messages = [];
  let offset = 0, assistantOrdinal = 0;
  for (const { sourceEntry, messages: projected } of projection.entries) {
    if (!Array.isArray(projected)) return null;
    if (projected.length === 1 && projected[0] === projection.messages[offset] &&
        sourceEntry?.type === 'message' && (projected[0].role === 'user' || projected[0].role === 'assistant') &&
        hasText(projected[0].content)) {
      const assistant = projected[0].role === 'assistant';
      messages.push({
        entryId: sourceEntry.id, index: offset, count,
        ordinal: assistant ? assistantOrdinal : null,
        checksum: chatMessageChecksum(projected[0]),
      });
      if (assistant) assistantOrdinal++;
    }
    offset += projected.length;
  }
  return offset === count ? messages : null;
}

function locateChatEntry(projectionProvider, entries, leafId, entryId) {
  if (!validId(entryId)) return null;
  const messages = projectedMessages(projectionProvider, entries, leafId);
  return messages?.find(message => message.entryId === entryId) ?? null;
}

function locateChatEntries(projectionProvider, entries, leafId, entryIds) {
  if (!Array.isArray(entryIds) || !entryIds.length) return {};
  const wanted = new Set(entryIds.filter(validId));
  if (!wanted.size) return {};
  const messages = projectedMessages(projectionProvider, entries, leafId);
  const found = {};
  if (messages) {
    for (const message of messages) {
      if (wanted.has(message.entryId)) found[message.entryId] = message;
    }
  }
  return found;
}

function locateChatEntryByOrdinal(projectionProvider, entries, leafId, ordinal) {
  if (!Number.isInteger(ordinal) || ordinal < 0) return null;
  const messages = projectedMessages(projectionProvider, entries, leafId);
  return messages?.find(message => message.ordinal === ordinal) ?? null;
}

module.exports = { locateChatEntry, locateChatEntries, locateChatEntryByOrdinal, chatMessageChecksum };
