const { execFile } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');

const MIN_LOADED_PROJECTS = 1;
const MAX_LOADED_PROJECTS = 6;
const DEFAULT_MAX_LOADED_PROJECTS = 3;
const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
const ESTIMATED_PROJECT_MB = Object.freeze({
  low: 110,
  typical: 150,
  high: 220,
  general: 70,
});

function normalizePerformanceSettings(raw) {
  const value = Number(raw?.maxLoadedProjects);
  const maxLoadedProjects = Number.isInteger(value)
    ? Math.min(MAX_LOADED_PROJECTS, Math.max(MIN_LOADED_PROJECTS, value))
    : DEFAULT_MAX_LOADED_PROJECTS;
  return { maxLoadedProjects };
}

function parsePerformanceSettings(raw) {
  const value = raw?.maxLoadedProjects;
  if (!Number.isInteger(value) || value < MIN_LOADED_PROJECTS || value > MAX_LOADED_PROJECTS) {
    throw new Error(`Die Anzahl gleichzeitig geladener Projekte muss zwischen ${MIN_LOADED_PROJECTS} und ${MAX_LOADED_PROJECTS} liegen.`);
  }
  return { maxLoadedProjects: value };
}

function loadPerformanceSettings(file) {
  try {
    return normalizePerformanceSettings(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return { maxLoadedProjects: DEFAULT_MAX_LOADED_PROJECTS };
  }
}

function savePerformanceSettings(file, raw) {
  const settings = parsePerformanceSettings(raw);
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(settings, null, 2), { flag: 'wx', flush: true });
    fs.renameSync(temporary, file);
    return settings;
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function parseTasklistMemoryMb(stdout, pidSet) {
  const result = new Map();
  if (typeof stdout !== 'string' || !pidSet?.size) return result;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('"')) continue;
    const parts = line.slice(1, -1).split('","');
    if (parts.length < 5) continue;
    const pid = Number(parts[1]);
    if (!Number.isInteger(pid) || !pidSet.has(pid)) continue;
    const digits = parts[4].replace(/[^\d]/g, '');
    if (!digits) continue;
    const kb = Number(digits);
    if (Number.isFinite(kb) && kb > 0) result.set(pid, Math.round(kb / 1024));
  }
  return result;
}

function parsePsMemoryMb(stdout, pidSet) {
  const result = new Map();
  if (typeof stdout !== 'string' || !pidSet?.size) return result;
  for (const rawLine of stdout.split(/\r?\n/)) {
    const match = rawLine.trim().match(/^(\d+)\s+(\d+)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const kb = Number(match[2]);
    if (pidSet.has(pid) && Number.isFinite(kb) && kb > 0) result.set(pid, Math.round(kb / 1024));
  }
  return result;
}

function measureProcessMemoryMb(pids) {
  const unique = new Set((pids || []).filter(pid => Number.isInteger(pid) && pid > 0));
  if (!unique.size) return Promise.resolve(new Map());
  if (process.platform === 'win32') {
    return new Promise(resolve => {
      execFile('tasklist', ['/FO', 'CSV', '/NH'], { timeout: 2500, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (error) resolve(new Map());
        else resolve(parseTasklistMemoryMb(stdout, unique));
      });
    });
  }
  return new Promise(resolve => {
    execFile('ps', ['-o', 'pid=,rss=', '-p', [...unique].join(',')], { timeout: 2500 }, (error, stdout) => {
      if (error) resolve(new Map());
      else resolve(parsePsMemoryMb(stdout, unique));
    });
  });
}

function estimateMemoryForCount(count, { measuredAverageMb = null } = {}) {
  const clamped = Math.min(MAX_LOADED_PROJECTS, Math.max(MIN_LOADED_PROJECTS, Number(count) || DEFAULT_MAX_LOADED_PROJECTS));
  return {
    count: clamped,
    lowMb: clamped * ESTIMATED_PROJECT_MB.low,
    typicalMb: clamped * ESTIMATED_PROJECT_MB.typical,
    highMb: clamped * ESTIMATED_PROJECT_MB.high,
    calibratedMb: Number.isFinite(measuredAverageMb) && measuredAverageMb > 0
      ? Math.round(clamped * measuredAverageMb)
      : null,
  };
}

function systemMemoryMb() {
  return Math.round(os.totalmem() / (1024 * 1024));
}

function createProjectPool({
  maxLoaded = DEFAULT_MAX_LOADED_PROJECTS,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  stopClient = client => client?.stop?.(),
  now = () => Date.now(),
} = {}) {
  let limit = normalizePerformanceSettings({ maxLoadedProjects: maxLoaded }).maxLoadedProjects;
  const entries = new Map();

  function maxBackground() {
    return Math.max(0, limit - 1);
  }

  function clearTimer(entry) {
    if (entry?.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = undefined;
    }
  }

  function scheduleIdleEviction(projectId, entry) {
    if (!Number.isFinite(idleTimeoutMs) || idleTimeoutMs <= 0) return;
    entry.idleTimer = setTimeout(() => {
      if (entries.get(projectId) === entry) void evict(projectId);
    }, idleTimeoutMs);
    entry.idleTimer.unref?.();
  }

  function evict(projectId) {
    const entry = entries.get(projectId);
    if (!entry) return Promise.resolve();
    entries.delete(projectId);
    clearTimer(entry);
    return Promise.resolve(stopClient(entry.client, entry.projectId));
  }

  function evictExcess() {
    const stops = [];
    while (entries.size > maxBackground()) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      stops.push(evict(oldestKey));
    }
    return stops.length ? Promise.allSettled(stops).then(() => {}) : Promise.resolve();
  }

  function park(entry) {
    if (!entry?.projectId || !entry?.client || entry.client.ended || maxBackground() === 0) {
      if (entry?.client && !entry.client.ended) void Promise.resolve(stopClient(entry.client, entry.projectId));
      return false;
    }
    const existing = entries.get(entry.projectId);
    if (existing) {
      entries.delete(entry.projectId);
      clearTimer(existing);
      if (existing.client !== entry.client && !existing.client.ended) {
        void Promise.resolve(stopClient(existing.client, existing.projectId));
      }
    }
    const stored = { ...entry, lastUsedAt: now(), idleTimer: undefined };
    scheduleIdleEviction(stored.projectId, stored);
    entries.set(stored.projectId, stored);
    void evictExcess();
    return true;
  }

  function take(projectId) {
    const entry = entries.get(projectId);
    if (!entry) return undefined;
    entries.delete(projectId);
    clearTimer(entry);
    if (entry.client?.ended) return undefined;
    return entry;
  }

  function removeClient(client) {
    for (const [projectId, entry] of entries) {
      if (entry.client === client) {
        entries.delete(projectId);
        clearTimer(entry);
        return true;
      }
    }
    return false;
  }

  function evictAll() {
    const keys = [...entries.keys()];
    if (!keys.length) return Promise.resolve();
    return Promise.allSettled(keys.map(key => evict(key))).then(() => {});
  }

  function setMaxLoaded(nextMax) {
    limit = normalizePerformanceSettings({ maxLoadedProjects: nextMax }).maxLoadedProjects;
    return evictExcess();
  }

  function list() {
    return [...entries.values()].map(entry => ({
      projectId: entry.projectId,
      cwd: entry.cwd,
      general: Boolean(entry.general),
      lastUsedAt: entry.lastUsedAt,
      pid: entry.client?.child?.pid ?? null,
    }));
  }

  return {
    park,
    take,
    has: projectId => entries.has(projectId),
    removeClient,
    evict,
    evictAll,
    setMaxLoaded,
    maxLoaded: () => limit,
    size: () => entries.size,
    list,
  };
}

module.exports = {
  MIN_LOADED_PROJECTS,
  MAX_LOADED_PROJECTS,
  DEFAULT_MAX_LOADED_PROJECTS,
  DEFAULT_IDLE_TIMEOUT_MS,
  ESTIMATED_PROJECT_MB,
  normalizePerformanceSettings,
  parsePerformanceSettings,
  loadPerformanceSettings,
  savePerformanceSettings,
  parseTasklistMemoryMb,
  parsePsMemoryMb,
  measureProcessMemoryMb,
  estimateMemoryForCount,
  systemMemoryMb,
  createProjectPool,
};
