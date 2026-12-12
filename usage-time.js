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
  const durationNumber = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
  function quotaWindowLabels(windows) {
    const labels = windows.map(({ label, minutes }, index) => {
      const title = label || `Kontingent ${index + 1}`;
      const ordinal = /^Kontingent (\d+)$/.exec(title)?.[1] ?? index + 1;
      const id = `K${ordinal}`;
      if (!Number.isFinite(minutes) || minutes <= 0) return { id, short: id, full: `${title} (Dauer nicht gemeldet)` };
      const [divisor, suffix, singular, plural] = minutes % 1440 === 0 ? [1440, 'T', 'Tag', 'Tage']
        : minutes % 60 === 0 ? [60, 'h', 'Stunde', 'Stunden'] : [1, 'min', 'Minute', 'Minuten'];
      const count = minutes / divisor, text = durationNumber.format(count);
      return { id, short: `${text} ${suffix}`, full: `${title} (${text} ${count === 1 ? singular : plural})` };
    });
    const counts = new Map();
    for (const { short } of labels) counts.set(short, (counts.get(short) || 0) + 1);
    return labels.map(({ id, short, full }) => ({ short: counts.get(short) > 1 ? `${id} ${short}` : short, full }));
  }
  function countdown(deadline, now) {
    const remaining = Math.ceil((deadline - now) / 1000);
    if (remaining <= 0) return stale;
    if (remaining >= 86400) return `Reset in ${Math.floor(remaining / 86400)} T. ${Math.floor(remaining / 3600) % 24} Std.`;
    if (remaining >= 3600) return `Reset in ${Math.floor(remaining / 3600)} Std. ${Math.floor(remaining / 60) % 60} Min.`;
    if (remaining >= 60) return `Reset in ${Math.floor(remaining / 60)} Min. ${remaining % 60} Sek.`;
    return `Reset in ${remaining} Sek.`;
  }
  return { quotaDeadline, counterDeadline, quotaWindowLabels, countdown, stale };
})();
if (typeof module !== 'undefined') module.exports = usageTiming;
