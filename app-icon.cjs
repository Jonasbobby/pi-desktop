const { layers, palettes } = require('./folded-logo.js');

// The folds are convex polygons in clockwise order (screen coordinates).
function contains(points, x, y) {
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
    if ((bx - ax) * (y - ay) < (by - ay) * (x - ax)) return false;
  }
  return true;
}
function layerAt(x, y) {
  for (let i = layers.length - 1; i >= 0; i--) {
    for (const shape of layers[i]) if (contains(shape, x, y)) return i;
  }
  return -1;
}
function windowIconPixels(accent, size, premultiply = true) {
  if (typeof accent !== 'string' || !Object.hasOwn(palettes, accent)) return null;
  const colors = palettes[accent].map(hex => Buffer.from(hex.slice(1), 'hex'));
  const pixels = Buffer.alloc(size * size * 4);
  // Four samples per axis keep diagonal edges smooth, even at taskbar sizes.
  const scale = 64 / (size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      let red = 0, green = 0, blue = 0, covered = 0;
      for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
        const layer = layerAt((col * 4 + x + .5) * scale, (row * 4 + y + .5) * scale);
        if (layer < 0) continue;
        const color = colors[layer];
        red += color[0]; green += color[1]; blue += color[2]; covered++;
      }
      if (!covered) continue;
      // Electron uses premultiplied BGRA, Windows ICO stores straight BGRA.
      const offset = (row * size + col) * 4, divisor = premultiply ? 16 : covered;
      pixels[offset] = Math.round(blue / divisor);
      pixels[offset + 1] = Math.round(green / divisor);
      pixels[offset + 2] = Math.round(red / divisor);
      pixels[offset + 3] = Math.round(255 * covered / 16);
    }
  }
  return pixels;
}
module.exports = { windowIconPixels };
