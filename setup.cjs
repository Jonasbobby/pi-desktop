const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function iconBitmap(size) {
  const stride = Math.ceil(size / 32) * 4;
  const pixelEnd = 40 + size * size * 4;
  const dib = Buffer.alloc(pixelEnd + stride * size);
  dib.writeUInt32LE(40, 0);
  dib.writeInt32LE(size, 4);
  dib.writeInt32LE(size * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = col * 64 / size, y = row * 64 / size;
      const offset = 40 + ((size - 1 - row) * size + col) * 4;
      const distance = Math.hypot(Math.max(15 - x, 0, x - 48), Math.max(15 - y, 0, y - 48));
      const ink = (x > 14 && x < 49 && y >= 20 && y <= 25)
        || (y > 24 && y < 46 && x > 21 - (y - 25) * .22 && x < 28 - (y - 25) * .22)
        || (y > 24 && y < 44 && x >= 36 && x <= 42)
        || (x >= 38 && x <= 47 && y >= 41 && y <= 46);
      dib[offset] = ink ? 55 : 255;
      dib[offset + 1] = ink ? 15 : 197 - y * .65;
      dib[offset + 2] = ink ? 29 : 217 - y * .53;
      dib[offset + 3] = Math.round(Math.max(0, Math.min(1, (14.5 - distance) * size / 64)) * 255);
      if (!dib[offset + 3]) dib[pixelEnd + (size - 1 - row) * stride + (col >> 3)] |= 128 >> (col % 8);
    }
  }
  return dib;
}
const sizes = [64, 256];
const bitmaps = sizes.map(iconBitmap);
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
for (const [i, size] of sizes.entries()) {
  const entry = 6 + i * 16;
  header[entry] = header[entry + 1] = size % 256;
  header.writeUInt16LE(1, entry + 4);
  header.writeUInt16LE(32, entry + 6);
  header.writeUInt32LE(bitmaps[i].length, entry + 8);
  header.writeUInt32LE(offset, entry + 12);
  offset += bitmaps[i].length;
}
fs.writeFileSync(path.join(__dirname, 'pi.ico'), Buffer.concat([header, ...bitmaps]));
if (process.argv.includes('--icon-only')) process.exit(0);
if (process.platform !== 'win32') throw new Error('Das Setup ist für Windows vorgesehen.');
const exe = require('electron');
fs.writeFileSync(path.join(__dirname, 'runtime.json'), JSON.stringify({ node: process.execPath }, null, 2));
const result = spawnSync(exe, [__dirname, '--create-shortcuts'], { stdio: 'inherit', windowsHide: true });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`Startmenü-/Desktop-Verknüpfungen nicht erstellt (${result.status}).`);
const extensions = path.resolve(__dirname, '../extensions');
fs.mkdirSync(extensions, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'pi-desktop.ts'), path.join(extensions, 'pi-desktop.ts'));
console.log('Pi Desktop eingerichtet: Desktop, Startmenü und /desktop (nach /reload).');
