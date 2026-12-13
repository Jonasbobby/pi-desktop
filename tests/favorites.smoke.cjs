// Two live Electron launches over isolated managed-Pi journals, with no model requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

if (!process.versions.electron) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-favorites-')));
  try {
    for (const phase of ['write', 'reopen']) {
      const result = spawnSync(require('electron'), [__filename, root, phase], { stdio: 'inherit', timeout: 50000, windowsHide: true });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `favorites phase ${phase}`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
} else {
  const { app, BrowserWindow } = require('electron');
  const { chatManager } = require('../chat-sessions.cjs');
  const { projectIdentityFor } = require('../main/project-identity.cjs');
  const { managedPi } = require('../rpc.cjs');
  const [, , root, phase] = process.argv;
  const profile = path.join(root, 'profile'), config = path.join(root, 'config');
  const alpha = path.join(root, 'alpha'), beta = path.join(root, 'beta');
  const general = 'pi-desktop:general';
  for (const directory of [profile, config, alpha, beta]) fs.mkdirSync(directory, { recursive: true });
  app.setPath('userData', profile);
  process.env.PI_CODING_AGENT_DIR = config;
  process.env.PI_OFFLINE = '1';
  process.env.PI_SKIP_VERSION_CHECK = '1';
  const deadline = setTimeout(() => { console.error(`Favorites test timed out (${phase})`); app.exit(1); }, 43000);
  app.on('quit', () => clearTimeout(deadline));
  const favoritesFile = path.join(profile, 'message-favorites.json');
  const readFavorites = () => JSON.parse(fs.readFileSync(favoritesFile, 'utf8')).favorites;
  async function until(label, check) {
    for (let attempt = 0; attempt < 320; attempt++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(label);
  }

  async function verify() {
    const manager = await chatManager(managedPi(path.resolve(__dirname, '../..')).packageDir);
    const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
    let alphaEntryB, betaIdentity;
    if (!fs.existsSync(path.join(profile, 'projects.json'))) {
      const seed = (cwd, title, steps, timestamp) => {
        const identity = projectIdentityFor(profile, cwd);
        const journal = manager.create(cwd, path.join(profile, 'sessions', identity.sessionKey));
        const assistantIds = [];
        for (const [role, text] of steps) {
          const id = journal.appendMessage(role === 'user'
            ? { role: 'user', content: [{ type: 'text', text }], timestamp }
            : { role: 'assistant', content: [{ type: 'text', text }], provider: 'offline', model: 'test', api: 'openai-completions',
                timestamp, stopReason: 'stop', usage });
          if (role === 'assistant') assistantIds.push(id);
          timestamp += 1;
        }
        journal.appendSessionInfo(title);
        return { identity, assistantIds };
      };
      const time = 1700400000000;
      const seededAlpha = seed(alpha, 'Alpha Chat', [
        ['user', 'Frage'], ['assistant', 'Gleicher Text'], ['user', 'Anker'], ['assistant', 'Gleicher Text'],
      ], time);
      alphaEntryB = seededAlpha.assistantIds[1];
      betaIdentity = seed(beta, 'Beta Chat', [['user', 'Frage'], ['assistant', 'Beta Favorit']], time + 1000).identity;
      fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify([alpha, beta, general]));
    } else {
      betaIdentity = projectIdentityFor(profile, beta);
    }
    require('../main.cjs');
    await until('Desktop did not load', () => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()));
    const win = BrowserWindow.getAllWindows()[0];
    const pageErrors = [];
    win.webContents.on('console-message', ({ level, message }) => { if (level === 'error') pageErrors.push(message); });
    const run = script => win.webContents.executeJavaScript(`(() => {
      const $ = id => document.getElementById(id);
      const answers = text => [...document.querySelectorAll('article.assistant')].filter(article => article.querySelector('.text')?.textContent.includes(text));
      const star = (text, index = 0) => {
        const article = answers(text)[index];
        if (!article) throw new Error('answer not found: ' + text);
        article.querySelector('.answer-head').focus();
        if (!article.querySelector('.answer-favorite')) throw new Error('favorite action not revealed');
        article.querySelector('.answer-favorite').click();
      };
      const openProject = project => [...document.querySelectorAll('.project-open-button')].find(button => button.title === project)?.click();
      ${script}
    })()`, true).catch(error => { throw new Error(`${error.message}\n${pageErrors.at(-1) || ''}\n${script.slice(0, 400)}`); });
    const showNavigation = () => run("if ($('navigation').hidden) $('navigation-toggle').click();");
    const openFavorites = async () => {
      await showNavigation();
      await run("$('settings-open').click(); $('favorites-open').click();");
      await until('Favorites panel did not load', () => run("return $('settings-dialog').open && !$('favorites-panel').hidden && $('favorites-status').textContent !== 'Favoriten werden geladen …';"));
    };

    if (phase === 'write') {
      await until('Alpha did not open', () => run("return $('title').textContent === 'alpha / Alpha Chat' && !$('new').disabled;"));
      await showNavigation();
      await run("star('Gleicher Text', 1);");
      await until('Second duplicate was not starred', () => run("return answers('Gleicher Text')[1].querySelector('.answer-favorite').textContent === '★';"));
      let records = readFavorites();
      assert.equal(records.length, 1);
      assert.equal(records[0].entryId, alphaEntryB);
      assert.equal(records[0].chatName, 'Alpha Chat');
      await run(`openProject(${JSON.stringify(beta)});`);
      await until('Beta did not open', () => run("return $('title').textContent === 'beta / Beta Chat' && !$('new').disabled;"));
      await showNavigation();
      await run("star('Beta Favorit');");
      await until('Beta answer was not starred', () => run("return answers('Beta Favorit')[0].querySelector('.answer-favorite').textContent === '★';"));
      records = readFavorites();
      assert.equal(records.length, 2);
      assert.ok(records.some(record => record.entryId === alphaEntryB));
      console.log('Favorites written for the exact duplicate and a second project');
    } else {
      const listed = await run("return window.pi['favorites-list']();");
      assert.deepEqual(listed.map(record => record.status).sort(), ['ready', 'ready']);
      assert.ok(listed.some(record => record.preview.includes('Gleicher Text')));
      await openFavorites();
      assert.deepEqual(await run("return [$('favorites-list').textContent.includes('Gleicher Text'), $('favorites-list').textContent.includes('Beta Favorit'), $('favorites-list').textContent.includes('alpha'), $('favorites-list').textContent.includes('beta')];"),
        [true, true, true, true]);
      await run(`[...$('favorites-list').querySelectorAll('.favorite-item')].find(item => item.textContent.includes('Gleicher Text')).querySelector('.favorite-open').click();`);
      await until('Favorite did not jump to the second duplicate', () => run("return $('title').textContent === 'alpha / Alpha Chat' && Boolean(document.querySelector('.search-jump-target')) && !$('new').disabled;"));
      assert.deepEqual(await run(`
        const target = document.querySelector('.search-jump-target');
        const dup = answers('Gleicher Text')[1];
        dup.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
        dup.querySelector('.answer-head').focus();
        return [target?.previousElementSibling?.querySelector('.text')?.textContent,
          dup.querySelector('.answer-favorite')?.textContent];
      `), ['Anker', '★']);
      const betaStore = path.join(profile, 'sessions', betaIdentity.sessionKey);
      const betaFile = fs.readdirSync(betaStore).find(name => name.endsWith('.jsonl'));
      fs.unlinkSync(path.join(betaStore, betaFile));
      await openFavorites();
      await run("$('theme-open').click(); $('favorites-open').click();");
      await until('Deleted beta favorite was not marked unavailable', () => run("return [...$('favorites-list').querySelectorAll('.favorite-item')].some(item => item.textContent.includes('Beta Favorit') && item.textContent.includes('Chat nicht mehr vorhanden'));"));
      assert.equal(await run(`return [...$('favorites-list').querySelectorAll('.favorite-item')].find(item => item.textContent.includes('Beta Favorit')).querySelector('.favorite-open').disabled;`), true);
      await run(`[...$('favorites-list').querySelectorAll('.favorite-item')].find(item => item.textContent.includes('Beta Favorit')).querySelector('.favorite-remove').click();`);
      await until('Beta favorite was not removed', () => run("return !$('favorites-list').textContent.includes('Beta Favorit');"));
      assert.equal(readFavorites().length, 1);
      await run("$('settings-close').click(); $('temporary-open').click();");
      await until('Temporary chat did not open', () => run("return $('title').textContent === 'Temporär' && !$('new').disabled;"));
      assert.equal(await run("return !document.querySelector('.answer-toolbar');"), true, 'no answer actions in a temporary chat');
      assert.equal(readFavorites().length, 1, 'temporary chat stores no favorite');
      await run(`openProject(${JSON.stringify(alpha)});`);
      await until('Alpha did not reopen after temporary', () => run("return $('title').textContent.includes('Alpha Chat') && !$('new').disabled;"));
      await run("answers('Gleicher Text')[1].dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); answers('Gleicher Text')[1].querySelector('.answer-head').focus();");
      await until('Star was not restored after reopening', () => run("return answers('Gleicher Text')[1].querySelector('.answer-favorite')?.textContent === '★';"));
      console.log('Favorites survived restart, jumped to the exact duplicate, and handled a deleted chat');
    }
    app.quit();
  }
  verify().catch(error => { console.error(error); app.exit(1); });
}
