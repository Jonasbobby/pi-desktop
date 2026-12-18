const toolOutputLimit = 16_384;

function toolCaption(name, args) {
  const shorten = value => {
    const text = typeof value === 'string' ? value.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim() : '';
    return text.length > 56 ? `${text.slice(0, 55)}…` : text;
  };
  const file = shorten(typeof args?.path === 'string' ? args.path.split(/[\\/]/).at(-1) : '');
  switch (name) {
    case 'read': return `Liest ${file || 'eine Datei'}`;
    case 'write': return `Schreibt ${file || 'eine Datei'}`;
    case 'edit': return `Bearbeitet ${file || 'eine Datei'}`;
    case 'ls': return file && file !== '.' ? `Listet Inhalt von ${file} auf` : 'Listet Ordnerinhalt auf';
    case 'find': return 'Sucht Dateien';
    case 'grep': {
      const pattern = shorten(args?.pattern);
      return pattern ? `Sucht nach „${pattern}“` : 'Durchsucht Dateien';
    }
    case 'bash': return terminalCaption(args?.command);
    case 'antigravity_acp_permission': return 'Wartet auf Freigabe';
    case 'antigravity_acp_question': return 'Fragt nach';
    default: return name ? `Verwendet ${shorten(name)}` : 'Führt ein Werkzeug aus';
  }
}

const terminalActions = [
  [/^(?:(?:npm|pnpm|yarn) (?:run )?test(?:[:\s]|$)|(?:npx |pnpm |yarn )?(?:vitest|jest|playwright|mocha|ava)\b|node --test\b|(?:cargo|go|dotnet) test\b|pytest\b|python3? -m pytest\b)/, 'Führt Tests aus'],
  [/^(?:(?:npm|pnpm|yarn) (?:run )?(?:lint|typecheck)\b|(?:npx |pnpm |yarn )?(?:tsc|eslint|biome)\b)/, 'Prüft den Code auf Fehler'],
  [/^(?:(?:npm|pnpm|yarn) (?:run )?(?:dev|start)\b|(?:npx |pnpm |yarn )?(?:vite|webpack)(?:\s+serve|\s+dev)?$)/, 'Startet die Anwendung'],
  [/^(?:npm|pnpm|yarn|pip3?) (?:ci|install|add)\b/, 'Installiert Abhängigkeiten'],
  [/^(?:npm|pnpm|yarn) audit\b/, 'Prüft Abhängigkeiten auf Sicherheitsprobleme'],
  [/^(?:npx |pnpm |yarn )?electron-builder\b/, 'Erstellt Installationspaket'],
  [/^(?:(?:npm|pnpm|yarn|cargo|go|dotnet) (?:run )?build\b|(?:npx |pnpm |yarn )?(?:vite build|esbuild|webpack|rollup)\b|make\b)/, 'Erstellt den Build'],
  [/^node (?:--check|-c)\b/, 'Prüft die JavaScript-Syntax'],
  [/^git status\b/, 'Prüft den Git-Status'], [/^git diff\b/, 'Vergleicht Änderungen'],
  [/^git (?:log|show|rev-parse)\b/, 'Prüft den Git-Verlauf'], [/^git branch\b/, 'Prüft Git-Branches'],
  [/^git add\b/, 'Merkt Änderungen für den Commit vor'], [/^git commit\b/, 'Erstellt einen Commit'],
  [/^git push\b/, 'Überträgt Änderungen zum Remote'], [/^git (?:fetch|pull)\b/, 'Holt Änderungen vom Remote'],
  [/^git tag\b/, 'Verwaltet Git-Tags'],
  [/^(?:rg --files|find|fd)\b/, 'Sucht Dateien'], [/^(?:rg|grep|git grep)\b/, 'Durchsucht Dateiinhalte'],
  [/^git\b/, 'Arbeitet mit Git'],
  [/^(?:ls|tree|dir)\b/, 'Prüft die Ordnerstruktur'], [/^(?:cat|head|tail|less)\b/, 'Liest Dateiinhalte'],
  [/^(?:cp|rsync)\b/, 'Kopiert Dateien'], [/^mv\b/, 'Verschiebt Dateien'], [/^rm\b/, 'Entfernt Dateien'],
  [/^mkdir\b/, 'Erstellt einen Ordner'], [/^(?:curl|wget)\b/, 'Sendet eine Webanfrage'],
  [/^node\b/, 'Führt JavaScript aus'], [/^python3?\b/, 'Führt Python-Code aus'],
  [/^(?:npm|pnpm|yarn|npx)\b/, 'Führt ein Projektwerkzeug aus'], [/^docker\b/, 'Arbeitet mit Docker'],
];

function terminalCaption(value) {
  const command = typeof value === 'string' ? value.trim() : '';
  const purpose = /^# Ziel: ([^\r\n]{1,96})\r?\n/.exec(command)?.[1]?.trim();
  if (purpose && /^[\p{L}][\p{L}\p{M} ,!?-]+$/u.test(purpose) && purpose.includes(' ') && !/\S{30}/u.test(purpose)) return purpose;

  // Heuristic only. Ignore quoted separators and avoid echoing arguments from the shell.
  const plain = command.slice(0, 8192).replace(/'[^']*'|"(?:\\.|[^"\\])*"|\\./g, '_').replace(/^\s*#.*$/gm, '');
  const actions = new Set();
  for (const part of plain.split(/&&|;|\r?\n/)) {
    const step = part.trim().replace(/\s+/g, ' ').replace(/^git (?:-[Cc] \S+ )+/, 'git ');
    if (!step || /^(?:#|(?:cd|pushd|popd|export|exit)\b)/.test(step)) continue;
    const match = terminalActions.find(([pattern]) => pattern.test(step));
    if (match) actions.add(match[1]);
    if (actions.size === 3) break;
  }
  if (actions.size) return [...actions].join(' · ');
  if (/^cd\s+[^;&\n]+$/.test(command)) return 'Wechselt den Arbeitsordner';
  return 'Führt einen Terminalbefehl aus';
}

function toolOutputLength(content) {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  let length = 0, count = 0;
  for (const block of content) {
    if (block?.type !== 'text' || typeof block.text !== 'string') continue;
    length += (count++ ? 2 : 0) + block.text.length;
    if (length > toolOutputLimit) break;
  }
  return length;
}

function toolOutputFirstLine(content) {
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.find(block => block?.type === 'text')?.text : '';
  if (typeof text !== 'string') return '';
  const sample = text.slice(0, 512), newline = sample.indexOf('\n');
  return newline >= 0 ? sample.slice(0, newline).replace(/\r$/, '') : text.length <= sample.length ? text : '';
}

function createToolOutput(host) {
  const document = host.ownerDocument;
  const pre = document.createElement('pre');
  pre.hidden = true;
  host.append(pre);
  let disclosure, pendingLarge, latest, frame, revision = 0, renderedRevision = 0, displayedText = '', waiting = false;

  function selectionBlocksChange() {
    // Querying Selection can force layout. A hidden output cannot contain visible selected text.
    if (!pre.isConnected || pre.hidden) return false;
    for (let details = pre.closest('details'); details; details = details.parentElement?.closest('details')) {
      if (!details.open) return false;
    }
    const selection = document.getSelection();
    const range = selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0);
    if (!range || !range.intersectsNode(pre)) return false;
    if (!waiting) document.addEventListener('selectionchange', retrySelection, { once: true });
    waiting = true;
    return true;
  }

  function render() {
    if (revision === renderedRevision) return;
    if (disclosure && !pre.isConnected) return;
    if (disclosure) {
      for (let details = disclosure; details; details = details.parentElement?.closest('details')) {
        if (!details.open) return;
      }
    }
    const text = latest?.() || '';
    if (text !== displayedText) {
      if (selectionBlocksChange()) return;
      pre.textContent = displayedText = text;
    }
    pre.hidden = !text;
    renderedRevision = revision;
  }
  function retrySelection() {
    waiting = false;
    if (!pre.isConnected) return;
    if (pendingLarge) set(...pendingLarge);
    else schedule();
  }
  function schedule() {
    if (!disclosure) { render(); return; }
    if (frame !== undefined || !disclosure.open) return;
    frame = requestAnimationFrame(() => { frame = undefined; render(); });
  }
  function set(content, format) {
    pendingLarge = undefined;
    if (!disclosure && toolOutputLength(content) > toolOutputLimit) {
      if (selectionBlocksChange()) { pendingLarge = [content, format]; return true; }
      disclosure = document.createElement('details');
      disclosure.className = 'tool-output-details';
      const heading = document.createElement('summary');
      heading.textContent = 'Große Ausgabe anzeigen';
      pre.replaceWith(disclosure);
      disclosure.append(heading, pre);
      for (let details = disclosure; details; details = details.parentElement?.closest('details')) details.addEventListener('toggle', schedule);
    }
    revision++;
    if (disclosure) {
      latest = () => format(content);
      schedule();
      return true;
    }
    const text = format(content);
    latest = () => text;
    schedule();
    return Boolean(text);
  }
  return { set };
}

if (typeof module === 'object' && module.exports) {
  module.exports = { toolCaption, terminalCaption, toolOutputFirstLine, toolOutputLength };
}
