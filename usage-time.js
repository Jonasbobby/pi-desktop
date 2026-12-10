const usageTiming = (() => {
  const stale = 'Warte auf aktualisierte Anbieterdaten';
  function quotaDeadline(window, observedAt) {
    if (Number.isFinite(window.resetsAt) && window.resetsAt > 0) return window.resetsAt * 1000;
    if (Number.isFinite(window.resetAfter) && window.resetAfter >= 0 && Number.isFinite(observedAt)) {
      return observedAt + window.resetAfter * 1000;
    }
  }
  function counterDeadline(reset, observedAt) {
    if (typeof reset !== 'string' || !Number.isFinite(observedAt)) return;
    if (/^\d{4}-/.test(reset)) {
      const absolute = Date.parse(reset);
      if (Number.isFinite(absolute)) return absolute;
    }
    if (/^\d{1,8}$/.test(reset)) return observedAt + Number(reset) * 1000;
    if (!/^(?:\d+(?:\.\d+)?(?:ms|s|m|h|d))+$/.test(reset)) return;
    const scale = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
    let duration = 0;
    for (const [, value, unit] of reset.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)) duration += Number(value) * scale[unit];
    if (Number.isFinite(duration)) return observedAt + duration;
  }
  function countdown(deadline, now) {
    const remaining = Math.ceil((deadline - now) / 1000);
    if (remaining <= 0) return stale;
    if (remaining >= 86400) return `Reset in ${Math.floor(remaining / 86400)} T. ${Math.floor(remaining / 3600) % 24} Std.`;
    if (remaining >= 3600) return `Reset in ${Math.floor(remaining / 3600)} Std. ${Math.floor(remaining / 60) % 60} Min.`;
    if (remaining >= 60) return `Reset in ${Math.floor(remaining / 60)} Min. ${remaining % 60} Sek.`;
    return `Reset in ${remaining} Sek.`;
  }
  return { quotaDeadline, counterDeadline, countdown, stale };
})();
if (typeof module !== 'undefined') module.exports = usageTiming;
