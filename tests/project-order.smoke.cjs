// Real project switches, IPC and restart in an isolated profile, without model requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (!process.versions.electron) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-project-order-')));
  try {
    for (const phase of ['sort', 'restart']) {
      const result = spawnSync(require('electron'), [__filename, root, phase], { stdio: 'inherit', timeout: 60000 });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, phase);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
} else {
  const { app, BrowserWindow, dialog } = require('electron');
  const [, , root, phase] = process.argv;
  const [profile, config, alpha, beta, gamma] = ['profile', 'config', 'alpha', 'beta', 'gamma'].map(name => path.join(root, name));
  for (const directory of [profile, config, alpha, beta, gamma]) fs.mkdirSync(directory, { recursive: true });
  app.setPath('userData', profile);
  process.env.PI_CODING_AGENT_DIR = config;
  process.env.PI_OFFLINE = process.env.PI_SKIP_VERSION_CHECK = '1';
  if (phase === 'sort') fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify([alpha, beta]));
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [gamma] });
  async function until(fn, label) {
    for (let i = 0; i < 250; i++) {
      if (await fn()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(label);
  }
  async function verify() {
    require('../main.cjs');
    await until(() => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()), 'window');
    const win = BrowserWindow.getAllWindows()[0];
    const run = script => win.webContents.executeJavaScript(`(() => {
      const $ = id => document.getElementById(id);
      const buttons = [...$('projects').querySelectorAll('.project-open-button')];
      const name = button => button.querySelector('.project-name').textContent;
      const get = title => buttons.find(button => name(button) === title);
      ${script}
    })()`, true);
    const check = async (active, order) => {
      await until(() => run(`return get('${active}')?.hasAttribute('aria-current') && !$('new').disabled;`), active);
      assert.deepEqual(await run('return buttons.map(name);'), ['Allgemein', ...order]);
    };
    if (phase === 'sort') {
      await check('alpha', ['alpha', 'beta']);
      assert.equal(await run(`return get('Allgemein').draggable;`), false);
      await run(`get('beta').click();`);
      await check('beta', ['alpha', 'beta']);
      assert.equal(await run(`return $('projects').contains($('open')) && !$('open').disabled;`), true);
      await run(`$('open').click();`);
      await check('gamma', ['alpha', 'beta', 'gamma']);
      await run(`get('Allgemein').click();`);
      await check('Allgemein', ['alpha', 'beta', 'gamma']);
      await run(`get('beta').click();`);
      await check('beta', ['alpha', 'beta', 'gamma']);
      const menu = (project, action) => run(`
        get('${project}').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        [...$('context-menu').querySelectorAll('button')].find(item => item.textContent === '${action}').click();
      `);
      await menu('beta', 'Nach oben');
      await check('beta', ['beta', 'alpha', 'gamma']);
      await menu('beta', 'Nach unten');
      await check('beta', ['alpha', 'beta', 'gamma']);
      assert.equal(await run(`
        const source = get('gamma'), target = get('alpha');
        const dataTransfer = new DataTransfer();
        const drag = (element, type) => element.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer,
          clientY: target.getBoundingClientRect().top + 1 }));
        drag(source, 'dragstart'); drag(target, 'dragover');
        const marked = target.parentElement.dataset.dropSide === 'before';
        drag(target, 'drop'); drag(source, 'dragend');
        return source.draggable && marked && !document.querySelector('[data-drop-side]');
      `), true);
      await check('beta', ['gamma', 'alpha', 'beta']);
    } else {
      await check('beta', ['gamma', 'alpha', 'beta']);
      assert.equal(await run(`return document.documentElement.dataset.design;`), 'obsidian');
      await run(`get('alpha').click();`);
      await check('alpha', ['gamma', 'alpha', 'beta']);
    }
    console.log(`Project order ${phase} passed`);
    app.quit();
  }
  verify().catch(error => { console.error(error); app.exit(1); });
}
