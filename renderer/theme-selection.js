const themeAccentValues = ['purple', 'blue', 'teal', 'green', 'gold', 'orange', 'red', 'pink', 'white'];
const themeFontFamilies = ['design', 'system', 'manrope', 'serif', 'mono'];

function normalizeFontSettings(family, size) {
  const parsedSize = Number.parseInt(size, 10);
  return {
    family: themeFontFamilies.includes(family) ? family : 'design',
    size: Number.isFinite(parsedSize) ? Math.min(18, Math.max(13, parsedSize)) : 15,
  };
}

function normalizeAccent(accent, legacy) {
  const value = accent ?? legacy;
  return themeAccentValues.includes(value) ? value : 'purple';
}

if (typeof module !== 'undefined') module.exports = { normalizeFontSettings, normalizeAccent, themeAccentValues, themeFontFamilies };
