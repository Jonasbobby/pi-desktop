const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (process.platform !== 'win32') throw new Error('Das Setup ist für Windows vorgesehen.');
const exe = require('electron');
const n = 64;
const mask = Math.ceil(n / 32) * 4 * n;
const dib = Buffer.alloc(40 + n * n * 4 + mask);
dib.writeUInt32LE(40, 0);
dib.writeInt32LE(n, 4);
dib.writeInt32LE(n * 2, 8);
dib.writeUInt16LE(1, 12);
dib.writeUInt16LE(32, 14);
for (let y = 0; y < n; y++) {
  for (let x = 0; x < n; x++) {
    const offset = 40 + ((n - 1 - y) * n + x) * 4;
    const distance = Math.hypot(Math.max(15 - x, 0, x - 48), Math.max(15 - y, 0, y - 48));
    const ink = (x > 14 && x < 49 && y >= 20 && y <= 25)
      || (y > 24 && y < 46 && x > 21 - (y - 25) * .22 && x < 28 - (y - 25) * .22)
      || (y > 24 && y < 44 && x >= 36 && x <= 42)
      || (x >= 38 && x <= 47 && y >= 41 && y <= 46);
    dib[offset] = ink ? 55 : 255;
    dib[offset + 1] = ink ? 15 : 197 - y * .65;
    dib[offset + 2] = ink ? 29 : 217 - y * .53;
    dib[offset + 3] = Math.round(Math.max(0, Math.min(1, 14.5 - distance)) * 255);
    if (!dib[offset + 3]) dib[40 + n * n * 4 + (n - 1 - y) * Math.ceil(n / 32) * 4 + (x >> 3)] |= 128 >> (x % 8);
  }
}
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header[6] = header[7] = n;
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(dib.length, 14);
header.writeUInt32LE(header.length, 18);
fs.writeFileSync(path.join(__dirname, 'pi.ico'), Buffer.concat([header, dib]));
fs.writeFileSync(path.join(__dirname, 'runtime.json'), JSON.stringify({ node: process.execPath }, null, 2));
const result = spawnSync(exe, [__dirname, '--create-shortcuts'], { stdio: 'inherit', windowsHide: true });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`Startmenü-/Desktop-Verknüpfungen nicht erstellt (${result.status}).`);
const extensions = path.resolve(__dirname, '../extensions');
fs.mkdirSync(extensions, { recursive: true });
fs.copyFileSync(path.join(__dirname, 'pi-desktop.ts'), path.join(extensions, 'pi-desktop.ts'));
console.log('Pi Desktop eingerichtet: Desktop, Startmenü und /desktop (nach /reload).');
