const progressTailLimit = 32_768;
const progressLineLimit = 400;

const ansiEscapePattern = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/g;

const buildPhasePatterns = [
  [/^\s*[•*-]?\s*packaging\b/i, 'Paketierung'],
  [/^\s*[•*-]?\s*building(?:\s+target|\s+block map)?\b/i, 'Erstellt Paket'],
  [/^\s*[•*-]?\s*signing\b/i, 'Signierung'],
  [/^\s*[•*-]?\s*rebuilding native dependencies\b/i, 'Kompiliert native Module'],
  [/^\s*[•*-]?\s*downloading\b/i, 'Lädt herunter'],
  [/^\s*cloning into\b/i, 'Klont Repository'],
  [/^\s*receiving objects:/i, 'Empfange Objekte'],
  [/^\s*resolving deltas:/i, 'Löst Deltas auf'],
  [/^\s*compressing objects:/i, 'Komprimiert Objekte'],
  [/^\s*unpacking objects:/i, 'Entpackt Objekte'],
  [/^\s*transforming(?:\s*\(|:|\.\.\.)/i, 'Transformiert Module'],
  [/^\s*rendering chunks\b/i, 'Erstellt Bundles'],
  [/^\s*computing gzip size\b/i, 'Berechnet Größen'],
  [/^\s*[✓✔]\s*built in\b/i, 'Build abgeschlossen'],
  [/^\s*added\s+\d+\s+packages?\b/i, 'Pakete installiert'],
];

function stripAnsi(text) {
  if (typeof text !== 'string' || !text) return '';
  return text.replace(ansiEscapePattern, '');
}

function progressText(content) {
  if (typeof content === 'string') return content.length > progressTailLimit ? content.slice(-progressTailLimit) : content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  let total = 0;
  for (let i = content.length - 1; i >= 0; i--) {
    const block = content[i];
    if (block?.type !== 'text' || typeof block.text !== 'string' || !block.text) continue;
    const remaining = progressTailLimit - total;
    if (remaining <= 0) break;
    const slice = block.text.length > remaining ? block.text.slice(-remaining) : block.text;
    parts.push(slice);
    total += slice.length;
  }
  return parts.reverse().join('\n');
}

function visibleLines(raw) {
  const cleaned = stripAnsi(raw);
  if (!cleaned) return [];
  const rawLines = cleaned.split(/\r?\n/);
  const tail = rawLines.length > progressLineLimit ? rawLines.slice(-progressLineLimit) : rawLines;
  const result = [];
  for (const line of tail) {
    // Terminal spinners/progress bars overwrite the current line via standalone CR.
    const latest = line.includes('\r')
      ? (line.split('\r').filter(part => part.trim()).at(-1) || '')
      : line;
    const trimmed = latest.trim();
    if (trimmed) result.push(trimmed);
  }
  return result;
}

function clampPercent(value) {
  if (!Number.isFinite(value)) return undefined;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function formatTestLabel(passed, failed, total) {
  if (failed > 0 && passed > 0) return `${passed} bestanden, ${failed} Fehler`;
  if (failed > 0) return `${failed} Fehler`;
  if (total > 0 && passed < total) return `${passed}/${total} bestanden`;
  if (passed > 0) return `${passed} bestanden`;
  return '';
}

function parseTestProgress(lines) {
  // 1. node --test summary block (ℹ tests / ℹ pass / ℹ fail / ℹ skipped)
  let nodeTests = null, nodePass = null, nodeFail = null, nodeSkipped = null;
  for (const line of lines) {
    const m = /^[ℹi]\s+(tests|pass|fail|skipped)\s+(\d+)$/i.exec(line);
    if (!m) continue;
    const count = Number(m[2]);
    if (m[1].toLowerCase() === 'tests') nodeTests = count;
    else if (m[1].toLowerCase() === 'pass') nodePass = count;
    else if (m[1].toLowerCase() === 'fail') nodeFail = count;
    else if (m[1].toLowerCase() === 'skipped') nodeSkipped = count;
  }
  if (nodePass !== null || nodeFail !== null) {
    const passed = nodePass ?? 0;
    const failed = nodeFail ?? 0;
    const skipped = nodeSkipped ?? 0;
    const total = nodeTests ?? (passed + failed + skipped);
    const completed = passed + failed + skipped;
    const label = formatTestLabel(passed, failed, total);
    if (label) {
      return {
        kind: 'tests',
        label,
        passed,
        failed,
        skipped,
        current: completed,
        ...(total > 0 ? { total, percent: clampPercent((completed / total) * 100) } : {}),
      };
    }
  }

  // 2. Vitest / Jest / Pytest / Cargo summary lines (scan newest first)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    // Vitest: "Tests  12 passed (15)" or "Tests  2 failed | 10 passed (12)"
    if (/^Tests\s+/i.test(line) && /\(\d+\)\s*$/.test(line)) {
      const passed = Number(/(\d+)\s+passed\b/i.exec(line)?.[1] ?? 0);
      const failed = Number(/(\d+)\s+failed\b/i.exec(line)?.[1] ?? 0);
      const skipped = Number(/(\d+)\s+skipped\b/i.exec(line)?.[1] ?? 0);
      const total = Number(/\((\d+)\)\s*$/.exec(line)?.[1] ?? 0);
      const label = formatTestLabel(passed, failed, total);
      if (label) {
        const done = passed + failed + skipped;
        return {
          kind: 'tests', label, passed, failed, skipped, current: done,
          ...(total > 0 ? { total, percent: clampPercent((done / total) * 100) } : {}),
        };
      }
    }
    // Jest: "Tests:       2 failed, 10 passed, 12 total"
    if (/^Tests:\s+/i.test(line) && /\btotal\b/i.test(line)) {
      const passed = Number(/(\d+)\s+passed\b/i.exec(line)?.[1] ?? 0);
      const failed = Number(/(\d+)\s+failed\b/i.exec(line)?.[1] ?? 0);
      const skipped = Number(/(\d+)\s+skipped\b/i.exec(line)?.[1] ?? 0);
      const total = Number(/(\d+)\s+total\b/i.exec(line)?.[1] ?? 0);
      const label = formatTestLabel(passed, failed, total);
      if (label) {
        const done = passed + failed + skipped;
        return {
          kind: 'tests', label, passed, failed, skipped, current: done,
          ...(total > 0 ? { total, percent: clampPercent((done / total) * 100) } : {}),
        };
      }
    }
    // Cargo: "test result: ok. 14 passed; 0 failed; 2 ignored"
    const cargo = /^test result:\s+\w+\.\s+(\d+)\s+passed;\s+(\d+)\s+failed;\s+(\d+)\s+ignored\b/i.exec(line);
    if (cargo) {
      const passed = Number(cargo[1]), failed = Number(cargo[2]), skipped = Number(cargo[3]);
      const total = passed + failed + skipped;
      const label = formatTestLabel(passed, failed, total);
      if (label) return { kind: 'tests', label, passed, failed, skipped, current: total, total, percent: 100 };
    }
    // Pytest summary: "12 passed, 1 failed in 2.34s" or "=== 5 passed in 0.42s ==="
    if (/\b\d+\s+(?:passed|failed)\b/i.test(line) && /\bin\s+\d+(?:\.\d+)?s\b/i.test(line)) {
      const passed = Number(/(\d+)\s+passed\b/i.exec(line)?.[1] ?? 0);
      const failed = Number(/(\d+)\s+failed\b/i.exec(line)?.[1] ?? 0);
      const skipped = Number(/(\d+)\s+skipped\b/i.exec(line)?.[1] ?? 0);
      const label = formatTestLabel(passed, failed, 0);
      if (label) return { kind: 'tests', label, passed, failed, skipped, current: passed + failed + skipped };
    }
  }

  // 3. Live streaming test output (node --test ✔/✖, TAP ok/not ok, cargo, go test, pytest [%])
  let tapTotal = 0, livePass = 0, liveFail = 0, pytestPercent;
  for (const line of lines) {
    const plan = /^1\.\.(\d+)$/.exec(line);
    if (plan) { tapTotal = Number(plan[1]); continue; }
    if (/^[✓✔]\s+(?:built in\b|\d+\s+modules?\s+transformed\b)/i.test(line)) continue;
    if (/^(?:[✔✓]\s+\S|ok\s+\d+(?:\s+-|\s*$)|---\s+PASS:\s+|test\s+\S+\s+\.\.\.\s+ok$)/.test(line)) {
      livePass++;
      continue;
    }
    if (/^(?:[✖✗×]\s+\S|not ok\s+\d+(?:\s+-|\s*$)|---\s+FAIL:\s+|test\s+\S+\s+\.\.\.\s+FAILED$)/.test(line)) {
      liveFail++;
      continue;
    }
    const pytestLive = /\[\s*(\d{1,3})%\]\s*$/.exec(line);
    if (pytestLive) {
      const pct = Number(pytestLive[1]);
      if (pct >= 0 && pct <= 100) pytestPercent = pct;
    }
  }
  if (livePass > 0 || liveFail > 0) {
    const done = livePass + liveFail;
    const total = tapTotal >= done ? tapTotal : 0;
    const label = formatTestLabel(livePass, liveFail, total);
    return {
      kind: 'tests',
      label,
      passed: livePass,
      failed: liveFail,
      current: done,
      ...(total > 0 ? { total, percent: clampPercent((done / total) * 100) } : {}),
    };
  }
  if (pytestPercent !== undefined) {
    return { kind: 'percent', label: `Tests · ${pytestPercent} %`, percent: pytestPercent };
  }
  return null;
}

function detectPhase(lines) {
  for (let i = lines.length - 1; i >= 0; i--) {
    for (const [pattern, label] of buildPhasePatterns) {
      if (pattern.test(lines[i])) return label;
    }
  }
  return undefined;
}

function parseStepOrPercentProgress(lines) {
  const phase = detectPhase(lines);
  // Look only at recent lines for live step ratios or explicit progress percentages.
  const recent = lines.slice(-40);
  for (let i = recent.length - 1; i >= 0; i--) {
    const line = recent[i];
    // Git / downloader style: "Receiving objects:  64% (128/200)"
    const gitPct = /^([A-Za-z][A-Za-z ]{2,24}):\s+(\d{1,3})%\s*\((\d+)\/(\d+)\)/.exec(line);
    if (gitPct) {
      const pct = Number(gitPct[2]), cur = Number(gitPct[3]), total = Number(gitPct[4]);
      if (pct >= 0 && pct <= 100 && total > 0 && cur <= total) {
        const linePhase = detectPhase([line]) || phase;
        const label = linePhase ? `${linePhase} · ${cur}/${total}` : `${cur}/${total} (${pct} %)`;
        return { kind: 'steps', label, phase: linePhase, current: cur, total, percent: pct };
      }
    }
    // Explicit step counter: "[3/8] ...", "Step 3/8", "Schritt 3/8", "(3/8)"
    const stepMatch = /(?:^\[(\d{1,5})\/(\d{1,5})\]|\b(?:step|schritt|stage|task|phase)\s+(\d{1,5})\s*(?:\/|of|von)\s*(\d{1,5})\b|\((\d{1,5})\/(\d{1,5})\)\s*$)/i.exec(line);
    if (stepMatch) {
      const cur = Number(stepMatch[1] ?? stepMatch[3] ?? stepMatch[5]);
      const total = Number(stepMatch[2] ?? stepMatch[4] ?? stepMatch[6]);
      if (total > 0 && cur >= 0 && cur <= total && total <= 100_000) {
        const percent = clampPercent((cur / total) * 100);
        const label = phase ? `${phase} · ${cur}/${total}` : `Schritt ${cur}/${total}`;
        return { kind: 'steps', label, phase, current: cur, total, percent };
      }
    }
    // Explicit progress percentage: "Progress: 64%", "Downloading ... 64%", "64% |", "64% building"
    const pctMatch = /(?:(?:progress|fortschritt|downloading|building|bundling|compiling|uploading|extracting|receiving objects|resolving deltas|compressing objects|unpacking objects)[^%\r\n]{0,40}?(\d{1,3})%\b|^(\d{1,3})%\s*(?:\||building|compiling|sealing|emitting|bundling|done))/i.exec(line);
    if (pctMatch) {
      const pct = Number(pctMatch[1] ?? pctMatch[2]);
      if (pct >= 0 && pct <= 100) {
        const linePhase = detectPhase([line]) || phase;
        const label = linePhase ? `${linePhase} · ${pct} %` : `${pct} %`;
        return { kind: 'percent', label, phase: linePhase, percent: pct };
      }
    }
  }
  if (phase) return { kind: 'phase', label: phase, phase };
  return null;
}

function extractToolProgress(toolName, content) {
  if (toolName !== 'bash') return null;
  const raw = progressText(content);
  if (!raw.trim()) return null;
  const lines = visibleLines(raw);
  if (!lines.length) return null;
  return parseTestProgress(lines) || parseStepOrPercentProgress(lines);
}

function formatToolElapsed(elapsedMs) {
  const seconds = Math.floor(Math.max(0, Number(elapsedMs) || 0) / 1000);
  if (seconds < 3) return '';
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes} min ${rest} s`;
}

function formatToolStatus(phase, progress, elapsedMs = 0) {
  const detail = progress?.label || '';
  const duration = formatToolElapsed(elapsedMs);
  const join = parts => parts.filter(Boolean).join(' · ');
  switch (phase) {
    case 'waiting': return 'Wartet';
    case 'running': return join(['Läuft', detail, duration]);
    case 'done': return join(['Fertig', detail, duration]);
    case 'failed': return join(['Fehler', detail, duration]);
    case 'aborted': return join(['Abgebrochen', detail, duration]);
    case 'interrupted': return join(['Ohne Ergebnis', detail, duration]);
    case 'recorded': return join(['Auftrag', detail]);
    default: return detail || 'Fertig';
  }
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    extractToolProgress,
    formatToolElapsed,
    formatToolStatus,
    stripAnsi,
  };
}
