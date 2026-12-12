// Run with npm run test:drafts. Two Electron processes share only an isolated test profile.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

if (process.versions.electron) runElectron();
else {
  const { spawnSync } = require('node:child_process');
  const profile = mkdtempSync(join(tmpdir(), 'pi-desktop-drafts-'));
  try {
    for (const phase of ['write', 'reopen']) {
      const result = spawnSync(require('electron'), [__filename, profile, phase], { stdio: 'inherit', timeout: 20000 });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `draft test phase ${phase}`);
    }
  } finally { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}

function runElectron() {
  const { app, BrowserWindow } = require('electron');
  const [profile, phase] = process.argv.slice(-2);
  app.setPath('userData', profile);
  app.on('window-all-closed', () => { /* The test controls when to quit. */ });
  app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false, webPreferences: {
      preload: join(__dirname, 'responsive-fixture.cjs'),
      partition: 'persist:drafts-smoke', sandbox: true, contextIsolation: true, backgroundThrottling: false
    } });
    const { webContents } = window;
    await window.loadFile(join(__dirname, '..', 'index.html'));
    const run = script => webContents.executeJavaScript(`(async () => {
      const $ = id => document.getElementById(id);
      const input = text => { $('draft').value = text; $('draft').dispatchEvent(new Event('input')); };
      const contents = () => [$('draft').value, $('attachments').childElementCount];
      const switchTo = (...args) => { testDraftState(...args); return contents(); };
      const waitUntil = async ready => {
        const deadline = Date.now() + 4000;
        while (!ready()) {
          if (Date.now() > deadline) throw new Error('Timed out waiting for fixture');
          await new Promise(resolve => setTimeout(resolve, 20));
        }
      };
      ${script}
    })()`);
    await run(`await waitUntil(() => document.querySelectorAll('.chat-row').length > 0);`);
    if (phase === 'write') {
      assert.deepEqual(await run(`
        const emptyA = switchTo('main', 'a'); input('A: Entwurf');
        const emptyB = switchTo('main', 'b'); input('B: Entwurf');
        const newDraft = switchTo('main', null, false); input('Projektentwurf');
        const canDraftWithoutChat = !$('draft').disabled && !$('draft').readOnly && $('send').disabled;
        const backToA = switchTo('main', 'a');
        emitTestEvent({ type: 'opening', cwd: 'C:/layout-fixture/other' });
        const whileOpening = contents();
        const otherA = switchTo('other', 'a'); input('Anderes Projekt');
        const originalB = switchTo('main', 'b');
        return [emptyA, emptyB, newDraft, canDraftWithoutChat, backToA, whileOpening, otherA, originalB];
      `), [['', 0], ['', 0], ['', 0], true, ['A: Entwurf', 0], ['', 0], ['', 0], ['B: Entwurf', 0]]);
      assert.deepEqual(await run(`
        input('Draft submission: B');
        $('send').click();
        const pending = contents();
        finishTestPrompt(false);
        await waitUntil(() => !$('draft').readOnly);
        const rejected = contents();
        $('send').click(); finishTestPrompt(true);
        await waitUntil(() => !$('draft').readOnly);
        return [pending, rejected, contents(), testPrompts()];
      `), [['Draft submission: B', 0], ['Draft submission: B', 0], ['', 0], ['Draft submission: B', 'Draft submission: B']]);
      assert.deepEqual(await run(`
        switchTo('main', 'a');
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const png = await new Promise(resolve => canvas.toBlob(resolve));
        const files = new DataTransfer();
        files.items.add(new File([png], 'fixture-attachment.png', { type: 'image/png' }));
        $('image-files').files = files.files;
        $('image-files').dispatchEvent(new Event('change'));
        await waitUntil(() => $('attachments').childElementCount === 1);
        emitTestEvent({ type: 'disconnected', reason: 'Fixture offline' });
        const disconnected = contents();
        emitTestEvent({ type: 'opening', cwd: 'C:/layout-fixture/main' });
        const reconnected = switchTo('main', 'a');
        switchTo('main', 'private', false, true); input('PRIVATE-FIXTURE-DRAFT');
        const projectDraft = switchTo('main', 'new-id-after-restart', false);
        const tempInMemory = switchTo('main', 'private', false, true);
        switchTo('main', 'a');
        const persisted = Object.entries(localStorage).filter(([key]) => key.startsWith('pi-desktop-draft:'));
        return [disconnected, reconnected, projectDraft, tempInMemory, persisted.map(([, value]) => value).sort()];
      `), [['A: Entwurf', 1], ['A: Entwurf', 1], ['Projektentwurf', 0], ['PRIVATE-FIXTURE-DRAFT', 0],
        ['A: Entwurf', 'Anderes Projekt', 'Projektentwurf']]);
      assert.deepEqual(await run(`
        switchTo('third', 'first-turn', false); input('Draft submission: first turn');
        $('send').click();
        emitTestEvent({ type: 'message_end', message: { role: 'user', content: 'Draft submission: first turn' } });
        finishTestPrompt(true);
        await waitUntil(() => !$('draft').readOnly);
        input('Nach dem ersten Senden');
        const projectDraft = switchTo('third', 'another-empty-chat', false);
        const chatDraft = switchTo('third', 'first-turn');
        return [projectDraft, chatDraft];
      `), [['', 0], ['Nach dem ersten Senden', 0]], 'the first real message promotes only its own chat');
      assert.deepEqual(await run(`
        const legacyKey = 'pi-desktop-draft:' + JSON.stringify(['C:/layout-fixture/main', 'legacy', false]);
        const stableKey = 'pi-desktop-draft:' + JSON.stringify([1, 'fixture-main', 'legacy', false]);
        localStorage.setItem(legacyKey, 'Alter Entwurf');
        const readLegacy = switchTo('main', 'legacy', true, false, 'renamed');
        const inOtherProject = switchTo('other', 'legacy');
        const migrated = localStorage.getItem(stableKey);
        switchTo('main', 'legacy', true, false, 'renamed');
        input('');
        switchTo('main', 'a');
        return [readLegacy, inOtherProject, migrated, localStorage.getItem(legacyKey), localStorage.getItem(stableKey)];
      `), [['Alter Entwurf', 0], ['', 0], 'Alter Entwurf', null, null]);
      // Make an edit without switching chats: normal window close must flush the current draft.
      await run(`input('A: direkt vor dem Schließen');`);
    } else {
      assert.deepEqual(await run(`
        return [switchTo('main', 'a', true, false, 'renamed'), switchTo('main', 'b'), switchTo('other', 'a'),
          switchTo('main', 'different-empty-session', false), switchTo('main', 'private', false, true),
          switchTo('third', 'first-turn')];
      `), [['A: direkt vor dem Schließen', 0], ['', 0], ['Anderes Projekt', 0], ['Projektentwurf', 0], ['', 0], ['Nach dem ersten Senden', 0]]);
    }
    const closed = new Promise(resolve => window.once('closed', resolve));
    window.close();
    await closed;
    console.log(`Draft test phase ${phase} passed`);
    app.quit();
  }).catch(error => { console.error(error); app.exit(1); });
}
