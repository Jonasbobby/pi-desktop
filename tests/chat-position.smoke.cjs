// The persistence and live-scroll phases run in separate Electron processes with an isolated profile.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

if (process.versions.electron) runElectron();
else {
  const { spawnSync } = require('node:child_process');
  const profile = mkdtempSync(join(tmpdir(), 'pi-desktop-chat-position-'));
  try {
    for (const phase of ['write', 'reopen', 'live', 'batch']) {
      const result = spawnSync(require('electron'), [__filename, profile, phase], { stdio: 'inherit', timeout: 30000 });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `chat-position phase ${phase}`);
    }
  } finally { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}

function runElectron() {
  const { app, BrowserWindow } = require('electron');
  const [profile, phase] = process.argv.slice(-2);
  app.setPath('userData', profile);
  app.on('window-all-closed', () => { /* The test controls when to quit. */ });
  app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false, width: 900, height: 650, webPreferences: {
      preload: join(__dirname, 'responsive-fixture.cjs'),
      partition: 'persist:chat-position-smoke', sandbox: true, contextIsolation: true, backgroundThrottling: false
    } });
    const { webContents } = window;
    await window.loadFile(join(__dirname, '..', 'index.html'));
    const run = script => webContents.executeJavaScript(`(async () => {
      const viewport = document.getElementById('scroll'), transcript = document.getElementById('chat');
      const offset = key => {
        const node = Array.from(transcript.children).find(item => item.textContent.includes(key + ':'));
        return node.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      };
      const move = (key, y) => { viewport.scrollTop += offset(key) - y; };
      const atEnd = () => viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 2;
      const event = (chatGeneration, content) => emitTestEvent({ type: 'message_end', chatGeneration,
        message: { role: 'assistant', timestamp: 1700100000000, content } });
      ${script}
    })()`);
    await run(`
      for (let attempt = 0; !document.querySelector('.chat-row'); attempt++) {
        if (attempt === 150) throw new Error('Test renderer did not start');
        await new Promise(resolve => setTimeout(resolve, 20));
      }
    `);
    if (phase === 'write') {
      assert.deepEqual(await run(`
        testScrollState('A', 1);
        const firstA = atEnd();
        move('A#24', -17);
        const initialTop = viewport.scrollTop;
        testScrollState('B', 2);
        const firstB = atEnd();
        move('B#17', -11);
        event(1, 'Veraltetes Ereignis');
        emitTestEvent({ type: 'extension_ui_request', method: 'set_editor_text', chatGeneration: 1, text: 'Veralteter Entwurf' });
        emitTestEvent({ type: 'disconnected', chatGeneration: 1, reason: 'Veraltete Trennung' });
        testScrollState('A', 1);
        const stayedInB = transcript.textContent.includes('B#17:') && !transcript.textContent.includes('Veraltete')
          && document.getElementById('draft').value === '';
        event(3, 'Nur für Chat A');
        const buffered = !transcript.textContent.includes('Nur für Chat A');
        testScrollState('A', 3, 8);
        const restored = Math.abs(offset('A#24') + 17) <= 2;
        const differentPixel = viewport.scrollTop > initialTop + 100;
        const deliveredOnce = transcript.textContent.split('Nur für Chat A').length === 2;
        testScrollState('B', 4);
        const restoredB = Math.abs(offset('B#17') + 11) <= 2;
        testScrollState('A', 5, 8);
        move('A#31', -9); // Close immediately, before the scroll debounce can run.
        const stable = 'pi-desktop-chat-position:' + JSON.stringify([1, 'fixture-main', 'B', false]);
        const legacy = 'pi-desktop-chat-position:' + JSON.stringify(['C:/layout-fixture/main', 'B', false]);
        localStorage.setItem(legacy, localStorage.getItem(stable)); // Simulate a position saved by an earlier release.
        localStorage.removeItem(stable);
        return [firstA, firstB, stayedInB, buffered, restored, differentPixel, deliveredOnce, restoredB];
      `), [true, true, true, true, true, true, true, true]);
    } else if (phase === 'reopen') {
      const [errorA, errorB, noMessageText, removed] = await run(`
        testScrollState('A', 1, 8, 'renamed');
        const errorA = Math.abs(offset('A#31') + 9);
        testScrollState('B', 2, 0, 'renamed');
        const errorB = Math.abs(offset('B#17') + 11);
        testScrollState('A', 3, 8, 'renamed'); // Save the restored B position under the stable key.
        const positions = Object.entries(localStorage).filter(([key]) => key.startsWith('pi-desktop-chat-position:'));
        const scope = { projectId: 'fixture-main', legacyProjectPath: 'C:/layout-fixture/main', sessionId: 'B' };
        chatPosition.remove(scope);
        testScrollState('B', 4, 0, 'renamed');
        return [errorA, errorB, positions.length >= 3 && positions.every(([, value]) => !value.includes('Absatz')), atEnd()];
      `);
      assert.ok(errorA <= 2 && errorB <= 2, `restored positions drifted by ${errorA} and ${errorB} px`);
      assert.equal(noMessageText, true);
      assert.equal(removed, true);
      console.log(`Restored positions after restart: ${errorA} px, ${errorB} px deviation`);
    } else if (phase === 'live') await require('./live-scroll.cjs').verifyLiveScroll(window, run);
    else {
      window.showInactive();
      assert.deepEqual(await run(`
        const indicator = document.getElementById('chat-loading');
        const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
        const until = async predicate => {
          const deadline = performance.now() + 6000;
          while (!predicate()) {
            if (performance.now() > deadline) throw new Error('Timed out waiting for batched history');
            await wait(15);
          }
        };
        function holdOneBatch() {
          let resume, started = false;
          const pending = new Promise(resolve => { resume = resolve; });
          const normal = scheduler.yield;
          scheduler.yield = () => { scheduler.yield = normal; started = true; return pending; };
          return { started: () => started, resume };
        }
        const first = holdOneBatch();
        testScrollState('Large', 1, 960, 'main', true);
        await until(first.started);
        const responsive = !indicator.hidden && transcript.hidden && document.getElementById('send').disabled;
        event(1, 'Live während Verlauf A'); event(1, 'Live während Verlauf B');
        const queued = !transcript.textContent.includes('Live während Verlauf A');
        first.resume();
        await until(() => indicator.hidden);
        const completed = !transcript.hidden && transcript.childElementCount === 1042 &&
          transcript.lastElementChild.textContent.includes('Live während Verlauf B') &&
          transcript.lastElementChild.previousElementSibling.textContent.includes('Live während Verlauf A');
        const codes = transcript.querySelectorAll('pre code');
        await until(() => codes[codes.length - 1].querySelector('.hljs-keyword'));
        const offscreenPlain = !codes[0].childElementCount;
        codes[0].closest('article').scrollIntoView();
        const range = document.createRange(), selection = getSelection();
        range.selectNodeContents(codes[0]);
        selection.addRange(range);
        await wait(180);
        const selectionKept = !codes[0].childElementCount && selection.toString().includes('const fixture');
        selection.removeAllRanges();
        await until(() => codes[0].querySelector('.hljs-keyword'));
        const lazyHighlight = offscreenPlain && selectionKept && !!codes[0].querySelector('.hljs-keyword');
        move('Large#24', -13);
        const previousOffset = offset('Large#24');
        testScrollState('Other', 2);
        testScrollState('Large', 3, 960, 'main', true);
        await until(() => indicator.hidden);
        const anchorRestored = Math.abs(offset('Large#24') - previousOffset) <= 2;

        const second = holdOneBatch();
        testScrollState('Discard', 4, 1200);
        await until(second.started);
        testScrollState('Replacement', 4);
        second.resume();
        await wait(25);
        const replaced = indicator.hidden && transcript.childElementCount === 80 && !transcript.textContent.includes('Discard');

        const third = holdOneBatch();
        testScrollState('Disconnecting', 5, 1200);
        await until(third.started);
        emitTestEvent({ type: 'disconnected', chatGeneration: 4, reason: 'Veraltete Verbindung' });
        const staleKeptLoading = !indicator.hidden;
        emitTestEvent({ type: 'disconnected', chatGeneration: 5, reason: 'Testverbindung beendet' });
        third.resume();
        await wait(25);
        const cancelled = !transcript.hidden && indicator.hidden && transcript.textContent.includes('Testverbindung beendet')
          && !transcript.textContent.includes('Disconnecting');
        return [responsive, queued, completed, lazyHighlight, anchorRestored, replaced, staleKeptLoading, cancelled];
      `), [true, true, true, true, true, true, true, true]);
    }
    const closed = new Promise(resolve => window.once('closed', resolve));
    window.close();
    await closed;
    console.log(`Chat-position phase ${phase} passed`);
    app.quit();
  }).catch(error => { console.error(error); app.exit(1); });
}
