const toolOutputHelpers = typeof module === 'object' && module.exports
  ? require('./tool-output.js')
  : null;

const permissionToolNames = new Map([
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

const activityToolLabels = new Map([
  ['pi-bridge_pi_desktop_subagent', 'Subagent arbeitet …'],
  ['pi_desktop_subagent', 'Subagent arbeitet …'],
  ['desktop_subagent', 'Subagent arbeitet …'],
  ['pi-bridge_pi_ask_user_choice', 'Fragt nach …'],
  ['pi_ask_user_choice', 'Fragt nach …'],
  ['pi-bridge_pi_questionnaire', 'Fragt nach …'],
  ['pi_questionnaire', 'Fragt nach …'],
  ['pi-bridge_pi_read', 'Liest eine Datei'],
  ['pi_read', 'Liest eine Datei'],
  ['read', 'Liest eine Datei'],
  ['view_file', 'Liest eine Datei'],
  ['pi-bridge_pi_edit', 'Bearbeitet eine Datei'],
  ['pi_edit', 'Bearbeitet eine Datei'],
  ['edit', 'Bearbeitet eine Datei'],
  ['edit_file', 'Bearbeitet eine Datei'],
  ['replace_file_content', 'Bearbeitet eine Datei'],
  ['multi_replace_file_content', 'Bearbeitet eine Datei'],
  ['pi-bridge_pi_write', 'Schreibt eine Datei'],
  ['pi_write', 'Schreibt eine Datei'],
  ['write', 'Schreibt eine Datei'],
  ['write_to_file', 'Schreibt eine Datei'],
  ['pi-bridge_pi_bash', 'Führt einen Terminalbefehl aus'],
  ['pi_bash', 'Führt einen Terminalbefehl aus'],
  ['bash', 'Führt einen Terminalbefehl aus'],
  ['run_command', 'Führt einen Terminalbefehl aus'],
  ['pi-bridge_pi_web_search', 'Sucht im Web'],
  ['pi_web_search', 'Sucht im Web'],
  ['search_web', 'Sucht im Web'],
  ['pi-bridge_pi_web_fetch', 'Lädt Webseite'],
  ['pi_web_fetch', 'Lädt Webseite'],
  ['read_url_content', 'Lädt Webseite'],
  ['list_dir', 'Prüft Ordnerinhalt'],
  ['ls', 'Prüft Ordnerinhalt'],
  ['find_by_name', 'Sucht Dateien'],
  ['find', 'Sucht Dateien'],
  ['grep_search', 'Durchsucht Dateien'],
  ['grep', 'Durchsucht Dateien'],
  ['manage_task', 'Prüft laufende Aufgabe'],
  ['generate_image', 'Erstellt ein Bild'],
]);

const permissionOptionKindLabels = {
  'allow once': 'Einmal erlauben',
  'allow always': 'Immer erlauben',
  'reject once': 'Einmal ablehnen',
  'reject always': 'Immer ablehnen',
};

function sanitizeActivityText(value, limit = 56) {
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

function cleanPermissionToolLabel(rawLabel) {
  const withoutJson = typeof rawLabel === 'string' ? rawLabel.replace(/\s*\{[\s\S]*$/, '').trim() : '';
  const base = sanitizeActivityText(withoutJson, 60);
  if (!base || isOpaqueToolId(base)) return '';
  const stripped = /^running\s+(.+)$/i.exec(base)?.[1]?.trim() || base;
  if (isOpaqueToolId(stripped)) return '';
  if (permissionToolNames.has(stripped)) return permissionToolNames.get(stripped);
  if (stripped.startsWith('pi-bridge_pi_')) return stripped.slice('pi-bridge_pi_'.length).replace(/_/g, ' ');
  if (stripped.startsWith('pi-bridge_')) return stripped.slice('pi-bridge_'.length).replace(/_/g, ' ');
  return base;
}

function extractShortFileName(text) {
  if (typeof text !== 'string' || !text) return '';
  const match = text.match(/(?:^|[\s"'`(/\\:])([A-Za-z0-9._-]+\.(?:c?js|m?js|tsx?|jsx?|css|html?|json|ya?ml|md|txt|py|rs|go|sh|ps1|sql|svg|png|jpe?g|webp|pdf))(?=$|[\s"'`),:;])/i);
  if (!match) return '';
  const name = match[1].replace(/^\.+/, '');
  if (!name || name.length > 40) return '';
  return name.length > 28 ? `${name.slice(0, 27)}…` : name;
}

function compactTerminalSummary(command) {
  const resolver = toolOutputHelpers?.terminalCaption ?? globalThis.terminalCaption;
  const caption = typeof resolver === 'function' ? resolver(command) : 'Führt einen Terminalbefehl aus';
  const parts = caption.split(' · ').filter(Boolean);
  if (parts.includes('Führt Tests aus')) return 'Führt Tests aus';
  return parts[0] || 'Führt einen Terminalbefehl aus';
}

function looksLikeShellCommand(text) {
  if (!text) return false;
  if (/^\$[A-Za-z_]/.test(text)) return true;
  if (/[;&|]/.test(text) && /(?:^|\s)(?:npm|pnpm|yarn|npx|node|git|rg|grep|find|pytest|python3?|cargo|go|dotnet|electron|if|for|curl|wget|docker|powershell|pwsh|mkdir|rm|mv|cp|ls|cat|\$[A-Za-z_])/i.test(text)) {
    return true;
  }
  return /^(?:(?:npm|pnpm|yarn|npx|node|git|rg|grep|git grep|find|fd|pytest|python3?|cargo|go|dotnet|electron|electron-builder|curl|wget|docker|powershell|pwsh|bash|sh|mkdir|rm|mv|cp|ls|tree|dir|cat|head|tail)\b|\$[A-Za-z_])/i.test(text);
}

function describeActivityTool(rawLabel) {
  const withoutJson = typeof rawLabel === 'string' ? rawLabel.replace(/\s*\{[\s\S]*$/, '').trim() : '';
  const cleaned = withoutJson.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned || isOpaqueToolId(cleaned)) return '';

  const unwrapped = /^(?:running|calling|executing|terminal|mcp)\s*:?\s+(.+)$/i.exec(cleaned)?.[1]?.trim() || cleaned;
  if (isOpaqueToolId(unwrapped)) return '';

  const lower = unwrapped.toLowerCase();
  if (activityToolLabels.has(lower)) return activityToolLabels.get(lower);
  if (activityToolLabels.has(cleaned.toLowerCase())) return activityToolLabels.get(cleaned.toLowerCase());

  if (looksLikeShellCommand(unwrapped)) return compactTerminalSummary(unwrapped);

  if (/\bsubagent/i.test(cleaned)) return 'Subagent arbeitet …';
  if (/\b(?:web\s*search|searching the web|websuche)\b/i.test(cleaned)) return 'Sucht im Web';
  if (/\b(?:read_url|web_fetch|webpage|webseite|fetching url|reading url)\b/i.test(cleaned)) return 'Lädt Webseite';
  if (/\b(?:tests?|pytest|vitest|jest|smoke(?:-|\s+)?tests?)\b/i.test(cleaned)
    && /\b(?:run(?:ning)?|exec(?:ut(?:e|ing))?|start(?:ing)?|test(?:ing)?|führt|ausführ)/i.test(cleaned)) {
    return 'Führt Tests aus';
  }
  if (/\b(?:build|packaging|bundle|electron-builder|installer)\b/i.test(cleaned)
    && /\b(?:run(?:ning)?|build(?:ing)?|creat(?:e|ing)|packag(?:e|ing)|erstellt)/i.test(cleaned)) {
    return 'Erstellt den Build';
  }
  if (/\b(?:syntax|lint|typecheck|eslint|tsc)\b/i.test(cleaned)) return 'Prüft den Code';
  if (/\bgit\b/i.test(cleaned)) {
    if (/\bstatus\b/i.test(cleaned)) return 'Prüft den Git-Status';
    if (/\bdiff\b/i.test(cleaned)) return 'Vergleicht Änderungen';
    if (/\bcommit\b/i.test(cleaned)) return 'Erstellt einen Commit';
    if (/\bpush\b/i.test(cleaned)) return 'Überträgt Änderungen';
    return 'Arbeitet mit Git';
  }
  if (/\b(?:director(?:y|ies)|folder|ordner|list(?:ing)?\s+dir)\b/i.test(cleaned)) return 'Prüft Ordnerinhalt';
  if (/^(?:search(?:ing)?|grep(?:ping)?|durchsucht)\b/i.test(cleaned)) return 'Durchsucht Dateien';
  if (/^(?:find(?:ing)?|sucht)\b/i.test(cleaned)) return 'Sucht Dateien';

  const file = extractShortFileName(cleaned);
  if (/^(?:read(?:ing)?|view(?:ing)?|inspect(?:ing)?|liest)\b/i.test(cleaned)) {
    return file ? `Liest ${file}` : 'Liest eine Datei';
  }
  if (/^(?:check(?:ing)?|analy[sz](?:e|ing)|verif(?:y|ying)|prüft)\b/i.test(cleaned)) {
    return file ? `Prüft ${file}` : 'Prüft Dateien';
  }
  if (/^(?:writ(?:e|ing)|creat(?:e|ing)|add(?:ing)?\s+new|schreibt|erstellt|legt)\b/i.test(cleaned)) {
    return file ? `Schreibt ${file}` : 'Schreibt eine Datei';
  }
  if (/^(?:edit(?:ed|ing)?|updat(?:e|ing)|modif(?:y|ying)|fix(?:ing)?|replac(?:e|ing)|patch(?:ing)?|refactor(?:ing)?|wir(?:e|ing)|hook(?:ing)?|declar(?:e|ing)|expos(?:e|ing)|register(?:ing)?|reorder(?:ing)?|switch(?:ing)?|extend(?:ing)?|adjust(?:ing)?|clean(?:ing)?|bearbeitet|ändert|passt)\b/i.test(cleaned)) {
    return file ? `Bearbeitet ${file}` : 'Bearbeitet eine Datei';
  }
  if (/^(?:delet(?:e|ing)|remov(?:e|ing)|entfernt|löscht)\b/i.test(cleaned)) {
    return file ? `Entfernt ${file}` : 'Entfernt eine Datei';
  }
  if (/^(?:run(?:ning)?|exec(?:ut(?:e|ing))?|start(?:ing)?|führt)\b/i.test(cleaned)) {
    return 'Führt einen Terminalbefehl aus';
  }
  if (file) return `Arbeitet an ${file}`;

  return '';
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
    label: describeActivityTool(rawLabel),
    statusKey,
  };
}

function thinkingActivity(text) {
  if (typeof text !== 'string' || !text.trim()) return { label: '', thinking: false };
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
  if (!last) return { label: 'Pi denkt nach …', thinking: true };
  if (last[1] === 'plan') return { label: 'Pi plant …', thinking: true };
  const parsed = parseAntigravityToolEntry(last[2]);
  const statusKey = parsed?.statusKey || '';
  let label = parsed?.label || lastReadableTool || 'Pi arbeitet …';
  if (statusKey === 'completed' || statusKey === 'done') label = 'Pi verarbeitet Ergebnis …';
  if (statusKey === 'failed' || statusKey === 'error') label = 'Werkzeug fehlgeschlagen';
  if (statusKey === 'cancelled' || statusKey === 'canceled') label = 'Abgebrochen';
  return { label, thinking: false };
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
  const label = cleanPermissionToolLabel(rawTool) || sanitizeActivityText(rawTool, 48);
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

function compactStatusLabel(label) {
  const base = sanitizeActivityText(label, 56);
  if (!base) return 'Pi arbeitet …';
  return base;
}

function formatLiveStatus(label, elapsedMs) {
  const base = compactStatusLabel(label);
  const duration = formatLiveDuration(elapsedMs);
  return duration ? `${base} · ${duration}` : base;
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    describeActivityTool,
    extractThinkingActivity: text => thinkingActivity(text).label,
    formatLiveDuration,
    formatLiveStatus,
    formatPermissionOption,
    formatPermissionRequest,
  };
}
