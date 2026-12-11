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
module.exports = { usageHeaders, codexUsageEvent };
