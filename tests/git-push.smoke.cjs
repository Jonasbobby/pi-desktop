// Exercise the real Electron IPC and Git transport. Only the dialog response and local destination are injected.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

if (!process.versions.electron) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-push-ui-')));
  try {
    const result = spawnSync(require('electron'), [__filename, root], { stdio: 'inherit', timeout: 60000 });
    if (result.error) throw result.error;
    assert.equal(result.status, 0);
  } finally { fs.rmSync(root, { force: true, recursive: true, maxRetries: 5 }); }
} else {
  const { app, BrowserWindow, dialog } = require('electron');
  const root = process.argv[2];
  const project = path.join(root, 'project'), remote = path.join(root, 'remote.git').replaceAll('\\', '/');
  const profile = path.join(root, 'profile'), config = path.join(root, 'config');
  for (const dir of [project, profile, config]) fs.mkdirSync(dir);
  app.setPath('userData', profile);
  process.env.PI_CODING_AGENT_DIR = config;
  process.env.PI_OFFLINE = process.env.PI_SKIP_VERSION_CHECK = '1';
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(root, 'empty'), GIT_ALLOW_PROTOCOL: 'file' };
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8', env, windowsHide: true }).trim();
  const serverHead = () => git('--git-dir', remote, 'rev-parse', 'main');
  async function until(fn, label) {
    for (let i = 0; i < 250; i++) {
      if (await fn()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(label);
  }
  async function verify() {
    git('init', '-q', '--template=', '-b', 'main');
    git('init', '-q', '--template=', '--bare', '-b', 'main', remote);
    git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'test@example.invalid');
    git('commit', '-q', '--allow-empty', '-m', 'Base');
    git('remote', 'add', 'origin', remote);
    git('push', '-q', '-u', 'origin', 'main');
    const before = serverHead();
    git('commit', '-q', '--allow-empty', '-m', 'Outgoing');
    const after = git('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify([project]));
    const pushModule = require('../main/git-project-push.cjs');
    const localPush = pushModule.createGitPush(remote);
    pushModule.createGitPush = () => localPush;
    let confirmations = 0;
    dialog.showMessageBox = async (_window, options) => {
      assert.equal(options.title, 'Git-Push bestätigen');
      assert.equal(options.defaultId, 1); assert.equal(options.cancelId, 1);
      assert.ok(options.detail.includes(remote) && options.detail.includes(after.slice(0, 12)));
      return { response: ++confirmations === 2 ? 0 : 1 };
    };
    require('../main.cjs');
    await until(() => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()), 'window');
    const win = BrowserWindow.getAllWindows()[0];
    const run = script => win.webContents.executeJavaScript(`(() => {
      const button = name => [...document.querySelectorAll('#workspace button')].find(b => b.textContent === name && b.offsetWidth && !b.disabled);
      const preview = document.querySelector('.git-push-preview');
      ${script}
    })()`, true);
    const click = async name => {
      await until(() => run(`return !!button('${name}');`), name);
      await run(`button('${name}').click();`);
    };
    await until(() => run(`return !document.getElementById('git-branch').hidden && document.getElementById('git-branch').textContent === 'main';`), 'branch');
    await run(`document.getElementById('git-branch').click();`);
    await click('Push-Vorschau …');
    await click('Serverstand abrufen');
    await until(() => run(`return preview.textContent.includes('Outgoing');`), 'outgoing commit');
    assert.equal(confirmations, 0); assert.equal(serverHead(), before);
    await click('Push bestätigen …');
    await until(() => run(`return preview.textContent.includes('Push abgebrochen');`), 'cancel');
    assert.equal(confirmations, 1); assert.equal(serverHead(), before);
    await click('Push bestätigen …');
    await until(() => run(`return preview.textContent.includes('Push erfolgreich');`), 'success');
    assert.equal(confirmations, 2); assert.equal(serverHead(), after);
    await click('Serverstand abrufen');
    await until(() => run(`return preview.textContent.includes('bereits auf dem aktuellen Stand');`), 'fresh server check');
    console.log('Git push UI: preview, native confirmation parameters, cancellation, success and refresh passed');
    app.quit();
  }
  verify().catch(error => { console.error(error); app.exit(1); });
}
