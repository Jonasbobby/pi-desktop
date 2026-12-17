const themeDesignValues = [
  'standard', 'rund', 'terminal', 'blueprint', 'handheld', 'editorial', 'orbital',
  'nordlicht', 'espresso', 'paper', 'arcade', 'graphite', 'obsidian',
];
const themeAccentValues = ['design', 'purple', 'blue', 'teal', 'green', 'gold', 'orange', 'red', 'pink', 'white'];
const legacyThemeDesigns = {
  terminal: 'terminal', studio: 'rund', blueprint: 'blueprint', handheld: 'handheld',
  editorial: 'editorial', orbital: 'orbital', nordlicht: 'nordlicht', espresso: 'espresso',
  paper: 'paper', arcade: 'arcade', graphite: 'graphite',
};

const themeFontFamilies = ['design', 'system', 'manrope', 'serif', 'mono'];

function normalizeFontSettings(family, size) {
  const parsedSize = Number.parseInt(size, 10);
  return {
    family: themeFontFamilies.includes(family) ? family : 'design',
    size: Number.isFinite(parsedSize) ? Math.min(18, Math.max(13, parsedSize)) : 15,
  };
}

function normalizeThemeSelection(design, accent, legacy) {
  if (themeDesignValues.includes(design) && themeAccentValues.includes(accent)) return { design, accent };
  if (themeDesignValues.includes(design)) return { design, accent: 'design' };
  if (themeAccentValues.includes(accent)) return { design: 'standard', accent };
  if (legacyThemeDesigns[legacy]) return { design: legacyThemeDesigns[legacy], accent: 'design' };
  if (themeAccentValues.includes(legacy) && legacy !== 'design') return { design: 'standard', accent: legacy };
  return { design: 'standard', accent: 'purple' };
}

if (typeof module !== 'undefined') module.exports = { normalizeFontSettings, normalizeThemeSelection, themeAccentValues, themeDesignValues, themeFontFamilies };
