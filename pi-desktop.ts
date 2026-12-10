import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export default function (pi: ExtensionAPI) {
  pi.registerCommand('desktop', {
    description: 'Öffnet das aktuelle Projekt in Pi Desktop (eigener Chat)',
    handler: async (_args, ctx) => {
      if (ctx.mode !== 'tui') return;
      const folder = resolve(__dirname, '../desktop');
      const exe = resolve(folder, 'node_modules/electron/dist/electron.exe');
      if (!existsSync(exe)) {
        ctx.ui.notify(`Pi Desktop fehlt. Führe in ${folder} npm ci und npm run setup aus.`, 'error');
        return;
      }
      try {
        const child = spawn(exe, [folder, `--project=${ctx.cwd}`], {
          cwd: folder, detached: true, stdio: 'ignore', windowsHide: true,
        });
        await new Promise<void>((ok, fail) => { child.once('spawn', ok); child.once('error', fail); });
        child.unref();
      } catch (error) {
        ctx.ui.notify(`Pi Desktop konnte nicht starten: ${String(error)}`, 'error');
      }
    },
  });
}
