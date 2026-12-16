// Real Electron IPC, isolated Pi journals, no model requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { chatManager } = require('../chat-sessions.cjs');
const { projectIdentityFor } = require('../main/project-identity.cjs');
const { managedPi } = require('../rpc.cjs');

if (!process.versions.electron) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-chat-copy-')));
  try {
    for (const phase of ['copy', 'reopen']) {
      const result = spawnSync(require('electron'), [__filename, root, phase], { stdio: 'inherit', timeout: 50000 });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, phase);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
} else {
  const { app, BrowserWindow } = require('electron');
  const [, , root, phase] = process.argv;
  const profile = path.join(root, 'profile'), from = path.join(root, 'source'), to = path.join(root, 'target');
  const config = path.join(root, 'config');
  for (const dir of [profile, from, to, config]) fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', profile);
  process.env.PI_CODING_AGENT_DIR = config;
  process.env.PI_OFFLINE = process.env.PI_SKIP_VERSION_CHECK = '1';
  async function until(check, label) {
    for (let i = 0; i < 250; i++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    assert.fail(label);
  }
  async function verify() {
    const manager = await chatManager(managedPi(path.resolve(__dirname, '../..')).packageDir);
    const folder = project => path.join(profile, 'sessions', projectIdentityFor(profile, project).sessionKey);
    const sourceDir = folder(from), targetDir = folder(to);
    const list = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(name => name.endsWith('.jsonl')).map(name => path.join(dir, name)) : [];
    if (phase === 'copy') {
      const journal = manager.create(from, sourceDir);
      journal.appendMessage({ role: 'user', content: 'Original request', timestamp: Date.now() });
      journal.appendMessage({ role: 'assistant', content: [{ type: 'text', text: 'Original response' }], provider: 'offline', model: 'test', api: 'openai-completions', timestamp: Date.now(), stopReason: 'stop', usage: { input: 1, output: 1, totalTokens: 2, cost: { total: 0 } } });
      journal.appendSessionInfo('Copy fixture');
    }
    const source = list(sourceDir)[0];
    fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify(phase === 'copy' ? [from, to] : [to, from]));
    require('../main.cjs');
    await until(() => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()), 'window');
    const win = BrowserWindow.getAllWindows()[0];
    const run = script => win.webContents.executeJavaScript(`(() => { const $ = id => document.getElementById(id); ${script} })()`, true);
    await until(() => run("return $('chat').textContent.includes('Original response') && !!document.querySelector('.chat-row') && !document.querySelector('.chat-preview').textContent.includes('Noch nicht gespeichert') && !$('new').disabled;"), 'history');
    // Opening the session can append Pi's initial thinking level before any copy.
    const original = fs.readFileSync(source, 'utf8');
    if (phase === 'copy') {
      async function choose(label, confirm) {
        await run(`document.querySelector('.chat-row').dispatchEvent(new MouseEvent('contextmenu', {bubbles:true}));
          [...$('context-menu').querySelectorAll('button')].find(button => button.textContent.startsWith('In anderes Projekt')).click();`);
        await until(() => run("return $('ask').open && $('ask-title').textContent === 'Chat kopieren';"), 'target selection');
        await run(`Array.from($('ask-picker').querySelectorAll('.picker-option')).find(item => item.textContent === ${JSON.stringify(label)}).click(); $('ask-actions').querySelector('.primary').click();`);
        await until(() => run("return $('ask').open && $('ask-title').textContent === 'Chat kopieren?';"), 'confirmation');
        await run(`$('ask-actions').querySelector('${confirm ? '.primary' : '.secondary'}').click();`);
        await until(() => run("return !$('ask').open && !$('new').disabled;"), 'unlock');
      }
      const activeId = () => run('return window.pi.chats().then(state => state.activeId);');
      await choose(to, false);
      assert.equal(list(targetDir).length, 0);
      assert.equal(await activeId(), JSON.parse(original.split('\n')[0]).id);
      await choose(to, true);
      assert.equal(list(targetDir).length, 1);
      assert.equal(await activeId(), manager.open(list(targetDir)[0]).getSessionId());
      assert.equal(await run("return $('title').textContent.startsWith('target /');"), true);
      await until(() => run("return document.querySelector('.chat-preview') && !document.querySelector('.chat-preview').textContent.includes('Noch nicht gespeichert');"), 'saved copy');
      await choose('Allgemein', true);
      const general = path.join(profile, 'general-workspace');
      const generalDir = path.join(profile, 'sessions', projectIdentityFor(profile, general, { general: true }).sessionKey);
      assert.equal(manager.open(list(generalDir)[0]).getCwd(), general);
      assert.equal(await activeId(), manager.open(list(generalDir)[0]).getSessionId());
      assert.equal(await run("return $('title').textContent.startsWith('Allgemein');"), true);
      const menuAction = label => run(`document.querySelector('.chat-row-more').click();
        [...$('context-menu').querySelectorAll('button')].find(button => button.textContent === ${JSON.stringify(label)}).click();`);
      await until(() => run("return !!document.querySelector('.chat-row-more:not(:disabled)');"), 'chat menu');
      await menuAction('Umbenennen…');
      assert.equal(await run("return $('chat-rename').open && !$('chat-delete');"), true);
      await run("$('chat-name').value = 'Renamed copy'; $('chat-rename-save').click();");
      await until(() => run("return !$('chat-rename').open && document.querySelector('.chat-row .chat-title')?.textContent === 'Renamed copy';"), 'renamed copy');
      await menuAction('Chat löschen…');
      await until(() => run("return $('ask').open && $('ask-title').textContent === 'Chat löschen' && !$('chat-rename').open;"), 'direct delete confirmation');
      await run("$('ask-actions').querySelector('.secondary').click();");
      await until(() => run("return !$('ask').open && !$('new').disabled;"), 'delete cancelled');
      const copyPath = list(generalDir)[0];
      assert.equal(await activeId(), manager.open(copyPath).getSessionId());
      // Keep even the synthetic session out of the system recycle bin.
      const trash = path.join(root, 'discarded-copy.jsonl');
      require('electron').shell.trashItem = async file => {
        assert.equal(path.resolve(file), path.resolve(copyPath));
        fs.renameSync(file, trash);
      };
      await menuAction('Chat löschen…');
      await until(() => run("return $('ask').open && $('ask-title').textContent === 'Chat löschen';"), 'confirm removal');
      await run("$('ask-actions').querySelector('.dialog-danger').click();");
      await until(() => fs.existsSync(trash) && run("return !$('ask').open && !document.querySelector('.chat-row');"), 'removed only the copy');
      assert.equal(list(generalDir).length, 0);
    } else {
      const copy = list(targetDir)[0];
      const cloned = manager.open(copy, targetDir);
      assert.equal(cloned.getCwd(), to);
      assert.notEqual(cloned.getSessionId(), JSON.parse(original.split('\n')[0]).id);
      assert.deepEqual(fs.readFileSync(copy, 'utf8').split('\n').slice(1), original.split('\n').slice(1));
      cloned.appendMessage({ role: 'user', content: 'Independent follow-up', timestamp: Date.now() });
      assert.ok(fs.readFileSync(copy, 'utf8').includes('Independent follow-up'));
    }
    assert.equal(fs.readFileSync(source, 'utf8'), original);
    console.log(`Chat copy ${phase} passed`);
    app.quit();
  }
  verify().catch(error => { console.error(error); app.exit(1); });
}
