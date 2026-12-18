const antigravityStatusLabels = {
  pending: 'wartet',
  in_progress: 'läuft',
  running: 'läuft',
  completed: 'fertig',
  done: 'fertig',
  failed: 'Fehler',
  error: 'Fehler',
  cancelled: 'abgebrochen',
  canceled: 'abgebrochen',
};

function sanitizeActivityText(value, limit = 72) {
  const text = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function formatAntigravityTool(kind, rawBody) {
  const body = sanitizeActivityText(rawBody, 96);
  if (!body) return '';
  const match = /^(.*?)\s+[—-]\s+([a-z_]+)$/i.exec(body);
  const label = sanitizeActivityText(match ? match[1] : body, 60);
  if (!label) return '';
  const state = match ? antigravityStatusLabels[match[2].toLowerCase()] : undefined;
  const suffix = state ? ` (${state})` : '';
  return kind === 'update' && !state ? `Antigravity: ${label}` : `Antigravity: ${label}${suffix}`;
}

function extractAntigravityPlan(text, startIndex) {
  const block = text.slice(startIndex).split(/\r?\n\s*\r?\n/)[0] || '';
  const entries = [];
  for (const line of block.split(/\r?\n/)) {
    const match = /^\s*-\s+\[([^\]]+)\]\s+(.+)$/.exec(line);
    if (!match) continue;
    entries.push({ status: match[1].trim().toLowerCase(), content: sanitizeActivityText(match[2], 60) });
  }
  const active = entries.find(entry => entry.status === 'in_progress' || entry.status === 'running')
    || entries.find(entry => entry.status === 'pending')
    || entries.at(-1);
  return active?.content ? `Antigravity (Plan): ${active.content}` : 'Antigravity aktualisiert Plan …';
}

function extractThinkingActivity(text) {
  if (typeof text !== 'string' || !text.trim()) return '';
  const marker = /\[Antigravity (tool update|tool|plan)(?::\s*([^\]]+))?\]/g;
  let last;
  for (let match = marker.exec(text); match; match = marker.exec(text)) last = match;
  if (!last) return 'Pi denkt nach …';
  if (last[1] === 'plan') return extractAntigravityPlan(text, last.index + last[0].length);
  return formatAntigravityTool(last[1] === 'tool update' ? 'update' : 'tool', last[2]) || 'Antigravity arbeitet …';
}

function formatLiveDuration(elapsedMs) {
  const seconds = Math.floor(Math.max(0, Number(elapsedMs) || 0) / 1000);
  if (seconds < 3) return '';
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes} min ${rest} s`;
}

function formatLiveStatus(label, elapsedMs) {
  const base = sanitizeActivityText(label, 88) || 'Pi arbeitet …';
  const duration = formatLiveDuration(elapsedMs);
  return duration ? `${base} · ${duration}` : base;
}

if (typeof module === 'object' && module.exports) {
  module.exports = { extractThinkingActivity, formatLiveDuration, formatLiveStatus };
}
