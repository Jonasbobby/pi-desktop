function logoInk(x, y) {
  return (x > 14 && x < 49 && y >= 20 && y <= 25)
    || (y > 24 && y < 46 && x > 21 - (y - 25) * .22 && x < 28 - (y - 25) * .22)
    || (y > 24 && y < 44 && x >= 36 && x <= 42)
    || (x >= 38 && x <= 47 && y >= 41 && y <= 46);
}
function logoAlpha(x, y, size) {
  const distance = Math.hypot(Math.max(15 - x, 0, x - 48), Math.max(15 - y, 0, y - 48));
  return Math.round(Math.max(0, Math.min(1, (14.5 - distance) * size / 64)) * 255);
}
function isRgb(value) {
  return Array.isArray(value) && value.length === 3 && Array.from(value).every(channel => Number.isInteger(channel) && channel >= 0 && channel <= 255);
}
function windowIconPixels(background, foreground, size) {
  if (!isRgb(background) || !isRgb(foreground)) return null;
  const pixels = Buffer.alloc(size * size * 4);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = col * 64 / size, y = row * 64 / size;
      const alpha = logoAlpha(x, y, size);
      if (!alpha) continue;
      const [r, g, b] = logoInk(x, y) ? foreground : background;
      const offset = (row * size + col) * 4;
      // Electron uses premultiplied BGRA pixels for NativeImage bitmaps on Windows.
      pixels[offset] = Math.round(b * alpha / 255);
      pixels[offset + 1] = Math.round(g * alpha / 255);
      pixels[offset + 2] = Math.round(r * alpha / 255);
      pixels[offset + 3] = alpha;
    }
  }
  return pixels;
}
module.exports = { logoInk, logoAlpha, windowIconPixels };
