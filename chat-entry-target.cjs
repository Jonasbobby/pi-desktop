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

function locateChatEntry(projectionProvider, entries, leafId, entryId) {
  if (typeof projectionProvider !== 'function' || !Array.isArray(entries) || !validId(leafId) || !validId(entryId)) return null;

  // Pi journals are append-only. Reject broken ancestry before calling the SDK,
  // whose path walker can loop on cycles and falls back on an unknown leaf.
  const byId = new Map();
  for (const entry of entries) {
    if (!validId(entry?.id) || !validId(entry.type) || entry.type === 'session' || byId.has(entry.id) ||
        (entry.parentId !== null && !byId.has(entry.parentId)) ||
        (entry.type === 'message' && !validId(entry.message?.role))) return null;
    byId.set(entry.id, entry);
  }
  if (!byId.has(leafId) || byId.get(entryId)?.type !== 'message') return null;

  const projection = projectionProvider(entries, leafId, byId);
  if (!Array.isArray(projection?.entries) || !Array.isArray(projection.messages)) return null;
  const count = projection.messages.length;
  let offset = 0, index = -1;
  for (const { sourceEntry, messages } of projection.entries) {
    if (sourceEntry.id === entryId) {
      if (index !== -1 || messages.length !== 1 || messages[0] !== projection.messages[offset]) return null;
      index = offset;
    }
    offset += messages.length;
  }
  const message = projection.messages[index];
  if (index < 0 || offset !== count || (message?.role !== 'user' && message?.role !== 'assistant') || !hasText(message.content)) return null;
  return { index, count, checksum: chatMessageChecksum(message) };
}

module.exports = { locateChatEntry, chatMessageChecksum };
