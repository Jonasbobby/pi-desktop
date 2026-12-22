const themeAccentValues = ['purple', 'blue', 'teal', 'green', 'gold', 'orange', 'red', 'pink', 'white'];
const themeFontFamilies = ['design', 'system', 'manrope', 'serif', 'mono'];

const themeCompanions = {
  none: { name: 'Pi-Logo' },
  golden: { name: 'Golden Retriever', short: 'Golden', colors: 'Honiggold, Espresso & Salbeigrün' },
  aussie: { name: 'Australian Shepherd', short: 'Aussie', colors: 'Blue Merle, Schieferblau & Kupfer' },
  pug: { name: 'Mops', short: 'Mops', colors: 'Sand, Schokolade & Oliv' },
  shiba: { name: 'Shiba Inu', short: 'Shiba', colors: 'Fuchsorange, Creme & Bandana-Rot' },
  husky: { name: 'Husky', short: 'Husky', colors: 'Nachtblau, Eisblau & Silber' },
  blacklab: { name: 'Schwarzer Labrador', short: 'Labrador', colors: 'Graphit, Bernstein & Waldgrün' },
};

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
