const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { windowIconPixels } = require('./app-icon.cjs');

function iconBitmap(size) {
  const stride = Math.ceil(size / 32) * 4;
  const pixelEnd = 40 + size * size * 4;
  const dib = Buffer.alloc(pixelEnd + stride * size);
  dib.writeUInt32LE(40, 0);
  dib.writeInt32LE(size, 4);
  dib.writeInt32LE(size * 2, 8);
  dib.writeUInt16LE(1, 12);
  dib.writeUInt16LE(32, 14);
  const pixels = windowIconPixels('purple', size, false);
  for (let row = 0; row < size; row++) {
    const dest = size - 1 - row;
    pixels.copy(dib, 40 + dest * size * 4, row * size * 4, (row + 1) * size * 4);
    for (let col = 0; col < size; col++) {
      if (!pixels[(row * size + col) * 4 + 3]) dib[pixelEnd + dest * stride + (col >> 3)] |= 128 >> (col % 8);
    }
  }
  return dib;
}
const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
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
