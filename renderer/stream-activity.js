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

const friendlyToolNames = new Map([
  ['pi-bridge_pi_desktop_subagent', 'Subagent'],
  ['pi_desktop_subagent', 'Subagent'],
  ['desktop_subagent', 'Subagent'],
  ['pi-bridge_pi_ask_user_choice', 'Rückfrage'],
  ['pi_ask_user_choice', 'Rückfrage'],
  ['pi-bridge_pi_questionnaire', 'Fragebogen'],
  ['pi_questionnaire', 'Fragebogen'],
  ['pi-bridge_pi_read', 'Datei lesen'],
  ['pi-bridge_pi_edit', 'Datei bearbeiten'],
  ['pi-bridge_pi_write', 'Datei schreiben'],
  ['pi-bridge_pi_bash', 'Befehl ausführen'],
  ['pi-bridge_pi_web_search', 'Websuche'],
  ['pi-bridge_pi_web_fetch', 'Webseite laden'],
  ['run_command', 'Befehl ausführen'],
  ['view_file', 'Datei lesen'],
  ['edit_file', 'Datei bearbeiten'],
  ['replace_file_content', 'Datei bearbeiten'],
  ['multi_replace_file_content', 'Datei bearbeiten'],
  ['write_to_file', 'Datei schreiben'],
  ['list_dir', 'Ordner auflisten'],
  ['find_by_name', 'Dateien suchen'],
  ['grep_search', 'Dateien durchsuchen'],
  ['search_web', 'Websuche'],
  ['read_url_content', 'Webseite laden'],
  ['manage_task', 'Aufgabe verwalten'],
  ['generate_image', 'Bild erstellen'],
]);

const permissionOptionKindLabels = {
  'allow once': 'Einmal erlauben',
  'allow always': 'Immer erlauben',
  'reject once': 'Einmal ablehnen',
  'reject always': 'Immer ablehnen',
};

function sanitizeActivityText(value, limit = 72) {
  const text = typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function isOpaqueToolId(label) {
  if (typeof label !== 'string') return true;
  const trimmed = label.trim();
  if (!trimmed) return true;
  if (/^\d{4,}(?:[:._/-]\d+)*$/.test(trimmed)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[:/#@.][0-9a-z_-]+)*$/i.test(trimmed)) return true;
  if (/^(?:0x)?[0-9a-f_:-]{8,}$/i.test(trimmed) && /\d/.test(trimmed)) return true;
  if (/^(?:call|tool|tool_call|toolu|fc|tc|req|id|step|inv|exec)[_.:-]?[0-9a-z_.:-]{6,}$/i.test(trimmed) && /\d{3,}/.test(trimmed)) return true;
  return false;
}

function cleanToolLabel(rawLabel) {
  const withoutJson = typeof rawLabel === 'string' ? rawLabel.replace(/\s*\{[\s\S]*$/, '').trim() : '';
  const base = sanitizeActivityText(withoutJson, 60);
  if (!base || isOpaqueToolId(base)) return '';
  const stripped = /^running\s+(.+)$/i.exec(base)?.[1]?.trim() || base;
  if (isOpaqueToolId(stripped)) return '';
  if (friendlyToolNames.has(stripped)) return friendlyToolNames.get(stripped);
  if (stripped.startsWith('pi-bridge_pi_')) return stripped.slice('pi-bridge_pi_'.length).replace(/_/g, ' ');
  if (stripped.startsWith('pi-bridge_')) return stripped.slice('pi-bridge_'.length).replace(/_/g, ' ');
  return base;
}

function parseAntigravityToolEntry(rawBody) {
  const body = typeof rawBody === 'string'
    ? rawBody.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim()
    : '';
  if (!body) return null;
  const match = /^(.*?)\s+[—-]\s+([a-z_]+)$/i.exec(body);
  const rawLabel = match ? match[1] : body;
  const statusKey = match ? match[2].toLowerCase() : '';
  return {
    label: cleanToolLabel(rawLabel),
    state: statusKey ? antigravityStatusLabels[statusKey] : undefined,
  };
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
  const marker = /^\[Antigravity (tool update|tool|plan)(?::\s*([^\r\n]+))?\]\s*$/gm;
  let last;
  let lastReadableTool = '';
  for (let match = marker.exec(text); match; match = marker.exec(text)) {
    last = match;
    if (match[1] === 'tool' || match[1] === 'tool update') {
      const parsed = parseAntigravityToolEntry(match[2]);
      if (parsed?.label) lastReadableTool = parsed.label;
    }
  }
  if (!last) return 'Pi denkt nach …';
  if (last[1] === 'plan') return extractAntigravityPlan(text, last.index + last[0].length);
  const parsed = parseAntigravityToolEntry(last[2]);
  const label = parsed?.label || lastReadableTool;
  const suffix = parsed?.state ? ` (${parsed.state})` : '';
  if (!label) return parsed?.state ? `Antigravity (${parsed.state})` : 'Antigravity arbeitet …';
  return `Antigravity: ${label}${suffix}`;
}

function summarizePermissionInput(toolName, payload) {
  const raw = payload && typeof payload === 'object' ? payload.rawInput : null;
  const input = raw && typeof raw === 'object'
    ? (raw.arguments && typeof raw.arguments === 'object' ? raw.arguments : raw)
    : null;
  if (!input) return '';
  if (toolName.includes('desktop_subagent')) {
    const parts = [];
    if (typeof input.role === 'string' && input.role.trim()) {
      const tier = typeof input.complexity === 'string' && input.complexity.trim() ? ` (${input.complexity.trim()})` : '';
      parts.push(`Rolle: ${input.role.trim()}${tier}`);
    }
    const goal = sanitizeActivityText(input.summary || input.task || '', 140);
    if (goal) parts.push(goal);
    return parts.join(' · ');
  }
  const command = input.CommandLine ?? input.command;
  if (typeof command === 'string' && command.trim()) return `Befehl: ${sanitizeActivityText(command, 160)}`;
  const target = input.TargetFile ?? input.AbsolutePath ?? input.path;
  if (typeof target === 'string' && target.trim()) return `Datei: ${sanitizeActivityText(target, 160)}`;
  const question = input.question ?? input.query ?? input.Url ?? input.url;
  if (typeof question === 'string' && question.trim()) return sanitizeActivityText(question, 160);
  const description = input.Description ?? input.description ?? input.summary ?? input.toolAction;
  if (typeof description === 'string' && description.trim()) return sanitizeActivityText(description, 160);
  return '';
}

function formatPermissionRequest(rawTitle) {
  if (typeof rawTitle !== 'string') return null;
  const match = /^\s*([^\s{]+)\s+(\{[\s\S]*\})\s*$/.exec(rawTitle);
  if (!match) return null;
  let payload;
  try { payload = JSON.parse(match[2]); } catch { return null; }
  if (!payload || typeof payload !== 'object' || (!('rawInput' in payload) && !('kind' in payload))) return null;
  const rawTool = match[1];
  const label = cleanToolLabel(rawTool) || sanitizeActivityText(rawTool, 48);
  const detail = summarizePermissionInput(rawTool, payload);
  return {
    title: `Freigabe: ${label}`,
    message: detail || `Antigravity möchte „${label}“ ausführen.`,
  };
}

function formatPermissionOption(label) {
  if (typeof label !== 'string') return '';
  const match = /^\s*\d+\.\s*(.+?)\s*\[(allow once|allow always|reject once|reject always)\]\s*$/i.exec(label);
  if (!match) return label;
  return permissionOptionKindLabels[match[2].toLowerCase()] || match[1].trim() || label;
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
  module.exports = {
    extractThinkingActivity,
    formatLiveDuration,
    formatLiveStatus,
    formatPermissionOption,
    formatPermissionRequest,
  };
}
