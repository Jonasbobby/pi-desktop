// The same 64-unit artwork drives CSS images, the live window icon and the Windows ICO.
const foldedLogo = (() => {
  const layers = [
    [[[18,18], [33,18], [22,56], [7,56]], [[40,18], [55,18], [48,42], [33,42]]],
    [[[17,22], [32,22], [29.4,31]], [[39,22], [54,22], [51.4,31]], [[33,42], [48,42], [39,56]]],
    [[[2,22], [13,8], [64,8], [53,22]], [[33,42], [61,42], [50,56], [39,56]]],
  ];
  // Paper, shaded folds and upper face. Keep the original purple for shortcuts.
  const palettes = {
    purple: ['#8053db', '#502b98', '#b6a1ff'],
    blue:   ['#347dd2', '#1d498d', '#88c4ff'],
    teal:   ['#189b9c', '#0b656b', '#64dcd6'],
    green:  ['#409853', '#235e37', '#8dda9c'],
    gold:   ['#ce941c', '#87590a', '#f7d475'],
    orange: ['#e27a32', '#9c4220', '#ffb57d'],
    red:    ['#dc5156', '#942a3d', '#ff9896'],
    pink:   ['#d552a3', '#8e306b', '#fca2d8'],
    white:  ['#9797a2', '#5a5a66', '#e4e4eb'],
  };
  function image(accent) {
    const shapes = layers.map((polygons, index) => {
      const path = polygons.map(points => `M${points.join(' ')}Z`).join('');
      return `<path fill="${palettes[accent][index]}" d="${path}"/>`;
    }).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${shapes}</svg>`;
    return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  }
  return { layers, palettes, image };
})();
if (typeof module !== 'undefined') module.exports = foldedLogo;
