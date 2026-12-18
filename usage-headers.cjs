function usageHeaders(headers, status) {
  const number = (name, max = 1e15) => {
    const value = headers[name];
    if (typeof value !== 'string' || value.length > 20 || !/^\d+(?:\.\d+)?$/.test(value)) return undefined;
    const parsed = Number(value);
    return parsed <= max ? parsed : undefined;
  };
  const reset = name => {
    const value = headers[name];
    if (typeof value !== 'string' || value.length > 40) return undefined;
    if (/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(value) || /^\d{1,8}$/.test(value)) return value;
    if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/i.test(value) && Number.isFinite(Date.parse(value))) return value;
  };
  const counters = [];
  for (const [label, key] of [['Anfragen', 'requests'], ['Tokens', 'tokens'], ['Eingabe-Tokens', 'input-tokens'], ['Ausgabe-Tokens', 'output-tokens']]) {
    for (const prefix of ['', 'anthropic-']) {
      const limit = number(prefix ? `${prefix}ratelimit-${key}-limit` : `x-ratelimit-limit-${key}`);
      const remaining = number(prefix ? `${prefix}ratelimit-${key}-remaining` : `x-ratelimit-remaining-${key}`);
      if (limit === undefined && remaining === undefined) continue;
      counters.push({ label, limit, remaining, reset: reset(prefix ? `${prefix}ratelimit-${key}-reset` : `x-ratelimit-reset-${key}`) });
      break;
    }
  }
  const windows = ['primary', 'secondary'].flatMap((key, index) => {
    const used = number(`x-codex-${key}-used-percent`, 100);
    if (used === undefined) return [];
    return [{
      label: `Kontingent ${index + 1}`, used, minutes: number(`x-codex-${key}-window-minutes`, 100000),
      resetsAt: number(`x-codex-${key}-reset-at`, 1e11), resetAfter: number(`x-codex-${key}-reset-after-seconds`, 31 * 86400),
    }];
  });
  if (!counters.length && !windows.length && status !== 429) return null;
  return { counters, windows, limited: status === 429, retryAfter: status === 429 ? number('retry-after', 86400) : undefined };
}
function codexUsageEvent(data) {
  if (!data || data.type !== 'codex.rate_limits') return null;
  // Model-specific quota events must not overwrite the account's default Codex windows.
  const bucket = data.metered_limit_name ?? data.limit_name;
  if (bucket != null && (typeof bucket !== 'string' || bucket.trim().toLowerCase() !== 'codex')) return null;
  const bounded = (value, max) => Number.isFinite(value) && value >= 0 && value <= max ? value : undefined;
  const windows = ['primary', 'secondary'].flatMap((key, index) => {
    const period = data.rate_limits?.[key];
    const used = bounded(period?.used_percent, 10000);
    if (used === undefined) return [];
    return [{ label: `Kontingent ${index + 1}`, used, minutes: bounded(period.window_minutes, 100000), resetsAt: bounded(period.reset_at, 1e11) }];
  });
  return windows.length ? { windows } : null;
}
function antigravityWindowMinutes(windowName) {
  if (typeof windowName !== 'string') return undefined;
  const normalized = windowName.trim().toLowerCase();
  if (normalized === 'weekly') return 10080;
  const match = /^(\d+)(m|h|d)$/.exec(normalized);
  if (!match) return undefined;
  const count = Number(match[1]);
  if (!Number.isFinite(count) || count <= 0) return undefined;
  const scale = { m: 1, h: 60, d: 1440 }[match[2]];
  const minutes = count * scale;
  return minutes <= 100000 ? minutes : undefined;
}
function antigravityTokens(value) {
  const ignored = new Set(['antigravity', 'acp', 'preview', 'latest', 'model', 'models']);
  return [...new Set(String(value || '').toLowerCase().split(/[^a-z0-9.]+/).filter(token => token.length >= 2 && !ignored.has(token)))];
}
function selectAntigravityGroups(groups, model) {
  const valid = groups.filter(group => Array.isArray(group?.buckets) && group.buckets.length);
  if (valid.length <= 1 || !model) return valid;
  const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9.]+/g, ' ').trim();
  const modelNames = [normalize(model.name), normalize(model.id)].filter(Boolean);
  const direct = valid.filter(group => {
    const label = normalize(group.displayName);
    return label && modelNames.some(name => label.includes(name) || name.includes(label));
  });
  if (direct.length) return direct;
  const modelTokens = new Set([...antigravityTokens(model.name), ...antigravityTokens(model.id)]);
  if (!modelTokens.size) return valid;
  let bestScore = 0;
  let matched = [];
  for (const group of valid) {
    const tokens = antigravityTokens(group.displayName);
    const hits = tokens.filter(token => modelTokens.has(token)).length;
    if (!hits) continue;
    const score = hits * 100 - tokens.length;
    if (score > bestScore) { bestScore = score; matched = [group]; }
    else if (score === bestScore) matched.push(group);
  }
  return matched.length ? matched : valid;
}
function antigravityQuotaEvent(quota, model) {
  if (!quota || !Array.isArray(quota.groups) || !quota.groups.length) return null;
  const groups = selectAntigravityGroups(quota.groups, model);
  const windows = [];
  for (const group of groups) {
    const groupName = typeof group.displayName === 'string' && group.displayName.trim() ? group.displayName.trim() : 'Antigravity';
    const parsed = [];
    for (const bucket of group.buckets) {
      if (!bucket || typeof bucket.remainingFraction !== 'number' || !Number.isFinite(bucket.remainingFraction)) continue;
      const clamped = Math.min(1, Math.max(0, bucket.remainingFraction));
      const used = Math.round((1 - clamped) * 10000) / 100;
      const minutes = antigravityWindowMinutes(bucket.window);
      const parsedReset = typeof bucket.resetTime === 'string' ? Date.parse(bucket.resetTime) : NaN;
      const resetsAt = Number.isFinite(parsedReset) && parsedReset > 0 ? Math.floor(parsedReset / 1000) : undefined;
      parsed.push({ used, minutes, resetsAt });
    }
    parsed.sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity));
    for (const [index, entry] of parsed.entries()) {
      const label = parsed.length === 1 ? groupName : `${groupName} · Kontingent ${index + 1}`;
      windows.push({ label, used: entry.used, minutes: entry.minutes, resetsAt: entry.resetsAt });
    }
  }
  return windows.length ? { windows, replaceWindows: true } : null;
}
module.exports = { usageHeaders, codexUsageEvent, antigravityQuotaEvent };
