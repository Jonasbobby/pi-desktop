const themeDesignValues = [
  'standard', 'rund', 'terminal', 'blueprint', 'handheld', 'editorial', 'orbital',
  'nordlicht', 'espresso', 'paper', 'arcade', 'graphite',
];
const themeAccentValues = ['design', 'purple', 'blue', 'teal', 'green', 'gold', 'orange', 'red', 'pink', 'white'];
const legacyThemeDesigns = {
  terminal: 'terminal', studio: 'rund', blueprint: 'blueprint', handheld: 'handheld',
  editorial: 'editorial', orbital: 'orbital', nordlicht: 'nordlicht', espresso: 'espresso',
  paper: 'paper', arcade: 'arcade', graphite: 'graphite',
};

function normalizeThemeSelection(design, accent, legacy) {
  if (themeDesignValues.includes(design) && themeAccentValues.includes(accent)) return { design, accent };
  if (themeDesignValues.includes(design)) return { design, accent: 'design' };
  if (themeAccentValues.includes(accent)) return { design: 'standard', accent };
  if (legacyThemeDesigns[legacy]) return { design: legacyThemeDesigns[legacy], accent: 'design' };
  if (themeAccentValues.includes(legacy) && legacy !== 'design') return { design: 'standard', accent: legacy };
  return { design: 'standard', accent: 'purple' };
}

if (typeof module !== 'undefined') module.exports = { normalizeThemeSelection, themeAccentValues, themeDesignValues };
