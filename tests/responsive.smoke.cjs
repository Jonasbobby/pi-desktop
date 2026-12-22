// Run with npm run test:responsive. Pi is simulated; no provider or personal profile is used.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

const profile = mkdtempSync(join(tmpdir(), 'pi-desktop-responsive-'));
app.setPath('userData', profile);
app.on('quit', () => {
  try { rmSync(profile, { recursive: true }); } catch { /* Windows may still hold Chromium files open. */ }
});
const deadline = setTimeout(() => { console.error('Responsive test timed out'); app.exit(1); }, 20000);
const sizes = [[1180, 800], [900, 630], [760, 530], [650, 500]];

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, useContentSize: true, width: 1180, height: 800, webPreferences: {
    preload: join(__dirname, 'responsive-fixture.cjs'),
    partition: 'responsive-smoke', sandbox: true, contextIsolation: true, backgroundThrottling: false
  } });
  const { webContents } = window;
  const pageErrors = [];
  webContents.on('console-message', ({ level, message }) => { if (level === 'error') pageErrors.push(message); });
  await window.loadFile(join(__dirname, '..', 'index.html'));
  assert.deepEqual(pageErrors, [], 'Renderer failed during startup');
  const run = script => webContents.executeJavaScript(script);
  await run(`new Promise(resolve => {
    function wait() { if (document.querySelectorAll('.chat-row').length && document.querySelector('#chat article')) resolve(); else requestAnimationFrame(wait); }
    wait();
  })`);
  const layout = () => run(`(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const visible = selector => {
      const { x, y, width, height } = rect(selector);
      return width > 0 && height > 0 && x >= 0 && y >= 0 && x + width <= innerWidth && y + height <= innerHeight;
    };
    return { width: innerWidth, height: innerHeight, chat: rect('#scroll').height,
      chatList: rect('#chat-list').height, model: rect('#model .picker-value').width,
      controls: ['#draft', '#send', '#model .picker-trigger', '#usage-open'].every(visible),
      stop: visible('#stop'), queueChoice: visible('#queue-choice') };
  })()`);
  async function waitForViewport(width, height) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const metrics = await layout();
      if (Math.abs(metrics.width - width) <= 2 && Math.abs(metrics.height - height) <= 2) return metrics;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const actual = await layout();
    assert.fail(`expected ${width} × ${height}, got ${actual.width} × ${actual.height}`);
  }
  async function measure(busy) {
    for (const [width, height] of sizes) {
      window.setContentSize(width, height);
      const metrics = await waitForViewport(width, height);
      assert.ok(metrics.chat >= 120 && metrics.model >= 60 && metrics.controls, JSON.stringify(metrics));
      assert.equal(metrics.stop, busy);
      assert.equal(metrics.queueChoice, busy);
      console.log(`${metrics.width} × ${metrics.height} ${busy ? 'busy' : 'idle'}: ${Math.round(metrics.chat)} px chat`);
    }
  }
  async function checkNavigationMotion(compact) {
    const steps = await run(`(() => {
      const nav = document.getElementById('navigation'), toggle = document.getElementById('navigation-toggle');
      const main = document.querySelector('main'), reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const rect = () => nav.getBoundingClientRect();
      const transitions = () => [...document.body.getAnimations(), ...nav.getAnimations()];
      const results = [];
      for (let i = 0; i < 2; i++) {
        const opening = nav.hidden;
        toggle.click();
        const animations = transitions();
        // Sample deterministically even in a hidden window with a suspended animation clock.
        // The overlay also moves its shadow beyond the edge; sample before the easing tail.
        for (const animation of animations) animation.currentTime = animation.effect.getTiming().duration / 4;
        const { left, right, width } = rect();
        const intermediate = left < 0 && right > 0 && right < width;
        const chatLeft = main.getBoundingClientRect().left;
        for (const animation of animations) animation.finish();
        results.push([opening, nav.inert === !opening, reduced ? !animations.length : intermediate,
          reduced || Math.abs(chatLeft - (${compact} ? 0 : right)) < 1,
          opening ? rect().left === 0 && rect().width > 0 : rect().width === 0]);
      }
      return results;
    })()`);
    assert.deepEqual(steps, [compact, !compact].map(opening => [opening, true, true, true, true]),
      compact ? 'overlay slides independently of chat' : 'chat follows the sliding sidebar');
  }
  await checkNavigationMotion(false);
  assert.deepEqual(await run(`(() => { const $ = id => document.getElementById(id); return (async () => {
      const toggleFor = key => document.querySelector('[data-project-toggle="' + key + '"]');
      const chatsFor = key => document.querySelector('.project-chats[data-workspace="' + key + '"]');
      const activeKey = 'C:/layout-fixture/main';
      toggleFor(activeKey).click();
      const collapsed = chatsFor(activeKey).hidden && toggleFor(activeKey).getAttribute('aria-expanded') === 'false';
      toggleFor(activeKey).click();
      const inactiveKey = 'C:/layout-fixture/project-1';
      toggleFor(inactiveKey).click();
      const inactiveChats = chatsFor(inactiveKey);
      const compact = !inactiveChats.textContent && !inactiveChats.getClientRects().length;
      const trigger = document.querySelector('.project-open-button[title="' + inactiveKey + '"]');
      trigger.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 90 }));
      const menuLabels = Array.from($('context-menu').querySelectorAll('button'), button => button.textContent);
      $('context-menu').querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      const escaped = $('context-menu').hidden && document.activeElement === trigger;
      trigger.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 90 }));
      Array.from($('context-menu').querySelectorAll('button')).find(button => button.textContent === 'Aus Liste entfernen').click();
      for (let attempt = 0; attempt < 50; attempt++) {
        if (!document.querySelector('.project-open-button[title="' + inactiveKey + '"]')) break;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      document.querySelector('.chat-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
      const chatMenuLabels = Array.from($('context-menu').querySelectorAll('button'), button => button.textContent);
      $('context-menu').querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      const more = document.querySelector('.chat-row-more');
      more.click();
      const sameActions = [...$('context-menu').querySelectorAll('button')].map(button => button.textContent).join('|') === chatMenuLabels.join('|');
      $('context-menu').querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      const unified = sameActions && more.textContent === '⋯' && document.activeElement === more && $('context-menu').hidden;
      return [collapsed, compact, menuLabels, escaped, testRemovedProjects(), unified, chatMenuLabels];
    })(); })()
  `), [true, true, ['Öffnen', 'Nach oben', 'Nach unten', 'Projekt erneut verknüpfen…', 'Aus Liste entfernen'], true, ['C:/layout-fixture/project-1'], true, ['Öffnen', 'Anheften', 'Umbenennen…', 'Gruppe…', 'In anderes Projekt kopieren…', 'Chat löschen…']],
  'workspaces collapse, leave no placeholder for inactive chats, and remove only from the recent list');
  assert.deepEqual(await run(`(() => { const $ = id => document.getElementById(id); return (async () => {
    const wait = async predicate => { for (let i = 0; i < 50 && !predicate(); i++) await new Promise(r => setTimeout(r, 10)); };
    document.querySelector('.chat-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    Array.from($('context-menu').querySelectorAll('button')).find(b => b.textContent === 'Anheften').click();
    await wait(() => document.querySelector('.chat-title')?.textContent.startsWith('★'));
    const pinned = document.querySelector('.chat-title').textContent.startsWith('★');
    document.querySelector('.chat-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    Array.from($('context-menu').querySelectorAll('button')).find(b => b.textContent === 'Umbenennen…').click();
    if (!$('chat-name-note').hidden || $('chat-name').value !== 'Testchat 0') throw new Error('Unexpected rename dialog');
    $('chat-name').value = 'Mein Testtitel';
    $('chat-rename-save').click();
    await wait(() => document.querySelector('.chat-title')?.textContent.includes('Mein Testtitel'));
    const titled = document.querySelector('.chat-title').textContent === '★ Mein Testtitel';
    document.querySelector('.chat-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    Array.from($('context-menu').querySelectorAll('button')).find(b => b.textContent === 'Gruppe…').click();
    $('chat-group-new').value = 'Arbeit';
    $('chat-group-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await wait(() => document.querySelector('.chat-group-heading')?.textContent === 'Arbeit');
    return [pinned, titled, document.querySelector('.chat-group-heading')?.textContent];
  })(); })()`), [true, true, 'Arbeit'], 'chat rows can be pinned, retitled and grouped');
  assert.deepEqual(await run(`(() => { const $ = id => document.getElementById(id); return (async () => {
    let branchVisible = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if ($('git-branch').textContent === 'feature/demo' && !$('git-branch').hidden) { branchVisible = true; break; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    $('chat-find-toggle').click();
    $('chat-find-input').value = 'Testantwort 1';
    $('chat-find-input').dispatchEvent(new Event('input'));
    await new Promise(resolve => setTimeout(resolve, 80));
    const count = $('chat-find-count').textContent;
    const highlighted = CSS.highlights.get('chat-find')?.size > 0;
    $('chat-find-next').click();
    const afterNext = $('chat-find-count').textContent;
    $('chat-find-close').click();
    const closed = $('chat-find-bar').hidden;
    $('chat-more').click();
    const menuLabels = Array.from($('context-menu').querySelectorAll('button'), button => button.textContent);
    $('context-menu').querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const menuClosed = $('context-menu').hidden && document.activeElement === $('chat-more');
    emitTestEvent({ type: 'opening', cwd: 'C:/layout-fixture/main', general: true });
    const hiddenInGeneral = $('git-branch').hidden;
    testDraftState('main', 'chat-0');
    let restored = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if ($('git-branch').textContent === 'feature/demo' && !$('git-branch').hidden) { restored = true; break; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    return [branchVisible, count, highlighted, afterNext, closed, menuLabels, menuClosed, hiddenInGeneral, restored];
  })(); })()`), [true, '1 / 11', true, '2 / 11', true, ['Exportieren…', 'Umbenennen…', 'Duplizieren'], true, true, true],
  'header shows the branch, finds in the current chat, and offers chat actions');
  assert.deepEqual(await run(`(async () => {
    const $ = id => document.getElementById(id);
    const wait = async check => {
      for (let i = 0; i < 80; i++) {
        if (check()) return;
        await new Promise(resolve => setTimeout(resolve, 15));
      }
      throw new Error('Push UI not ready');
    };
    $('git-branch').click();
    const panel = $('workspace');
    await wait(() => panel.querySelector('.git-selectable-row input'));
    const selected = panel.querySelector('.git-selectable-row input');
    selected.click();
    [...panel.querySelectorAll('button')].find(button => button.textContent === 'Push-Vorschau …').click();
    const preview = panel.querySelector('.git-push-preview');
    const [back, read, submit] = preview.querySelectorAll('button');
    await wait(() => !read.disabled);
    const first = preview.textContent.includes('https://example.invalid/repo') && submit.hidden && !preview.querySelector('li');
    read.click();
    await wait(() => !submit.disabled);
    const checked = preview.querySelector('li').textContent.endsWith('Demo <test>');
    submit.click();
    await wait(() => preview.textContent.includes('Push abgebrochen'));
    back.click();
    const kept = selected.checked && selected.isConnected && preview.hidden;
    closeWorkspace();
    return [first, checked, kept];
  })()`), [true, true, true], 'server check precedes push and cancellation preserves the staged selection');
  assert.deepEqual(await run(`(() => { const $ = id => document.getElementById(id); return (async () => {
    const node = document.createElement('div');
    node.textContent = 'Testinhalt Arbeitsbereich';
    openWorkspace('Testbereich', node);
    await new Promise(resolve => setTimeout(resolve, 80));
    const panel = $('workspace').getBoundingClientRect(), column = $('chat-column').getBoundingClientRect();
    const opened = !$('workspace').hidden && $('workspace-title').textContent === 'Testbereich' && node.isConnected && panel.width >= 300 && column.width > 300;
    $('workspace-resize').focus();
    $('workspace-resize').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    const widened = document.documentElement.style.getPropertyValue('--workspace-width') === '430px'
      && localStorage.getItem('pi-desktop-workspace-width') === '430';
    $('workspace-expand').click();
    await new Promise(resolve => setTimeout(resolve, 30));
    const expanded = $('workspace').classList.contains('expanded') && $('workspace').getBoundingClientRect().width >= innerWidth - 2;
    $('workspace-expand').click();
    const shrunk = !$('workspace').classList.contains('expanded');
    closeWorkspace();
    const closed = $('workspace').hidden && !node.isConnected;
    return [opened, widened, expanded, shrunk, closed];
  })(); })()`), [true, true, true, true, true], 'workspace opens beside the chat, resizes, expands, and closes');
  window.setContentSize(760, 530);
  await waitForViewport(760, 530);
  assert.deepEqual(await run(`(() => { const $ = id => document.getElementById(id);
    const node = document.createElement('div');
    openWorkspace('Klein', node);
    const panel = $('workspace').getBoundingClientRect(), column = $('chat-column').getBoundingClientRect();
    const result = [panel.right <= innerWidth + 1, column.width >= innerWidth - 2, panel.width <= innerWidth * 0.94];
    closeWorkspace();
    return result;
  })()`), [true, true, true], 'workspace overlays instead of squeezing the chat in a small window');
  await measure(false);
  await run(`{
    emitTestEvent({ type: 'agent_start' });
    for (const id of ['one', 'two']) emitTestEvent({ type: 'tool_execution_start', toolCallId: id,
      toolName: 'desktop_subagent', args: { role: 'scout', summary: 'Projekt erkunden', task: 'Fixture' } });
    emitTestEvent({ type: 'queue_update', steering: ['Zuerst'], followUp: ['Später'] });
    document.querySelector('#draft').value = 'Testentwurf';
    document.querySelector('#draft').dispatchEvent(new Event('input'));
    document.querySelector('#send').click();
  }`);
  await measure(true);
  const { chat } = await layout();
  const inPage = script => run(`(() => {
    const $ = id => document.getElementById(id);
    const escape = id => $(id).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    try { ${script} } catch (error) { return { __error: error.stack || String(error) }; }
  })()`).then(result => {
    if (result?.__error) throw new Error(result.__error);
    return result;
  });
  assert.deepEqual(await inPage(`
    escape('queue-later');
    const queueClosed = $('queue-choice').hidden && document.activeElement === $('draft');
    $('activity-toggle').click();
    return [queueClosed, $('activity-label').textContent, $('activity-panel').hidden,
      $('active-subagent-list').childElementCount, $('pending-list').childElementCount];
  `), [true, '2 Subagenten aktiv · 2 Nachrichten warten', false, 2, 2]);
  assert.equal((await layout()).chat, chat, 'opening details must not resize the chat');
  assert.deepEqual(await inPage(`return [...$('chat').querySelectorAll('details.subagent-card')].map(card =>
    [card.open, card.querySelector('summary .tool-caption').textContent]);`), [[false, 'Projekt erkunden'], [false, 'Projekt erkunden']],
  'running subagents start closed with their short task');
  assert.deepEqual(await inPage(`
    $('active-subagent-list').querySelector('button').click();
    return [$('activity-panel').hidden, document.activeElement.tagName, document.activeElement.parentElement.open];
  `), [true, 'SUMMARY', true]);
  assert.deepEqual(await inPage(`
    emitTestEvent({ type: 'tool_execution_update', toolCallId: 'one', toolName: 'desktop_subagent', partialResult: { details: {
      provider: 'offline', model: 'test', selectionReason: 'estimated-price', tokens: 1234, durationMs: 65000, phase: 'running' } } });
    const open = document.activeElement.parentElement.querySelector('.subagent-model-reason');
    const untouched = document.querySelectorAll('.subagent-model-reason')[1];
    const usage = document.activeElement.parentElement.querySelector('.subagent-usage');
    return [!open.hidden, open.textContent.includes('Niedrigste Schätzung'), untouched.hidden,
      !usage.hidden, usage.textContent.includes('1 Min. 5 s'), usage.textContent.includes('1.234')];
  `), [true, true, true, true, true, true], 'live cards explain a routing choice only when the runtime provided one');
  await checkNavigationMotion(true);
  assert.deepEqual(await inPage(`
    $('navigation-toggle').click();
    return [$('navigation').hidden, document.activeElement.id, $('navigation-toggle').getAttribute('aria-expanded')];
  `), [false, 'navigation', 'true']);
  const navigationOpen = await layout();
  assert.equal(navigationOpen.chat, chat, 'narrow navigation must not resize the chat');
  assert.ok(navigationOpen.chatList >= 100, 'navigation has room for multiple chats');
  assert.deepEqual(await inPage(`
    const next = $('new').getBoundingClientRect(), icon = $('temporary-open').getBoundingClientRect();
    return [icon.width === 43, next.right < icon.left, next.top === icon.top, next.height === icon.height,
      $('temporary-open').disabled, !$('projects').contains($('temporary-open'))];
  `), [true, true, true, true, true, true], 'temporary chat stays alongside New Chat in narrow navigation');
  assert.deepEqual(await inPage(`
    escape('navigation');
    return [$('navigation').hidden, document.activeElement.id];
  `), [true, 'navigation-toggle']);
  assert.deepEqual(await inPage(`
    $('activity-toggle').click();
    $('scroll').scrollTop = 90;
    const before = $('scroll').scrollTop;
    emitTestEvent({ type: 'tool_execution_end', toolCallId: 'one', toolName: 'desktop_subagent', result: { content: [] } });
    return [$('scroll').scrollTop === before, $('activity-label').textContent, !$('activity-panel').hidden,
      !document.querySelector('.subagent-model-reason').hidden];
  `), [true, '1 Subagent aktiv · 2 Nachrichten warten', true, true]);
  assert.equal(await inPage(`
    $('draft').value = 'Zeile\\n'.repeat(100);
    $('draft').dispatchEvent(new Event('input'));
    return $('draft').scrollHeight > $('draft').clientHeight;
  `), true, 'long draft scrolls internally');
  webContents.setZoomFactor(1.25);
  await waitForViewport(520, 400);
  for (const accent of ['purple', 'white', 'green']) {
    await inPage(`document.querySelector('input[name="desktop-accent"][value="${accent}"]').click(); if ($('queue-choice').hidden) $('send').click();`);
    const metrics = await layout();
    assert.ok(metrics.chat >= 120 && metrics.model >= 60 && metrics.controls && metrics.stop && metrics.queueChoice,
      `${accent} at 125% zoom: ${JSON.stringify(metrics)}`);
  }
  assert.deepEqual(await inPage(`
    const root = document.documentElement;
    const click = (name, value) => document.querySelector('input[name="' + name + '"][value="' + value + '"]').click();
    click('desktop-accent', 'orange');
    const orange = [getComputedStyle(root).getPropertyValue('--panel-radius').trim(),
      $('pair-main').textContent, $('pair-secondary').textContent];
    click('desktop-accent', 'blue');
    return [...orange, getComputedStyle(root).getPropertyValue('--panel-radius').trim(),
      $('pair-main').textContent, $('pair-secondary').textContent, root.dataset.design, root.dataset.accent,
      localStorage.getItem('pi-desktop-design'), localStorage.getItem('pi-desktop-accent'), $('theme-current').textContent];
  `), ['12px', 'Pfirsich', 'Vergissmeinnicht', '12px', 'Himmelblau', 'Aprikose', 'obsidian', 'blue', null, 'blue', 'Blau'],
  'accent changes keep the selected design geometry');
  assert.deepEqual(await inPage(`
    $('font-family').value = 'serif'; $('font-family').dispatchEvent(new Event('change'));
    $('font-size').value = '18'; $('font-size').dispatchEvent(new Event('input'));
    const probe = document.createElement('code');
    document.body.append(probe);
    const result = [getComputedStyle(document.documentElement).fontSize,
      getComputedStyle(document.documentElement).fontFamily.includes('Georgia'),
      getComputedStyle(probe).fontFamily.includes('Consolas'),
      localStorage.getItem('pi-desktop-font-family'), localStorage.getItem('pi-desktop-font-size'),
      $('font-size-value').textContent];
    probe.remove();
    return result;
  `), ['18px', true, true, 'serif', '18', '18 px'], 'font settings apply and keep code monospace');
  assert.deepEqual(await inPage(`
    const before = $('draft').value;
    emitTestEvent({ type: 'agent_settled', aborted: false });
    $('queue-later').click();
    return [$('queue-choice').hidden, document.activeElement.id, $('draft').value === before, !$('send').disabled];
  `), [true, 'draft', true, true], 'settling closes the send menu without consuming the draft');
  assert.deepEqual(await inPage(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'tool_execution_start', toolCallId: 'live-tool', toolName: 'read', args: { path: 'src/renderer.js' } });
    const details = $('chat').lastElementChild;
    const initial = [details.open, details.querySelector('.tool-caption').textContent, details.querySelector('.tool-status').textContent];
    details.querySelector('summary').click();
    emitTestEvent({ type: 'tool_execution_end', toolCallId: 'live-tool', toolName: 'read', result: { content: 'Beispiel' } });
    return [...initial, details.open, details.querySelector('.tool-status').textContent];
  `), [false, 'Liest renderer.js', 'Läuft', true, 'Fertig'], 'tool details stay open only when explicitly expanded');
  const beforeStopMenu = await layout();
  assert.deepEqual(await inPage(`
    $('stop').click();
    return [$('stop-choice').hidden, document.activeElement.id, testStops()];
  `), [false, 'stop-current', []], 'opening the stop menu does not abort anything');
  assert.equal((await layout()).chat, beforeStopMenu.chat);
  assert.deepEqual(await inPage(`
    escape('stop-current');
    return [$('stop-choice').hidden, document.activeElement.id, testStops()];
  `), [true, 'stop', []]);
  assert.deepEqual(await inPage(`
    $('stop').click(); $('stop-current').click();
    return testStops();
  `), ['current']);
  assert.deepEqual(await inPage(`
    $('stop').click(); $('stop-all').click();
    return testStops();
  `), ['current', 'all']);
  assert.deepEqual(await inPage(`
    emitTestEvent({ type: 'queue_update' });
    $('stop').click();
    return [$('stop-choice').hidden, testStops()];
  `), [true, ['current', 'all', 'current']], 'stop without a queue stays one click');
  assert.deepEqual(await inPage(`
    const before = $('draft').value;
    testModelState(false);
    $('draft').focus();
    $('draft').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    return [$('status').textContent, $('send').disabled, $('model').hidden, $('model-connect').hidden,
      $('draft').value === before, testPrompts()];
  `), ['Kein Modell verfügbar', true, true, false, true, []], 'missing model blocks sending without dropping the draft');
  assert.equal(await inPage(`
    $('model-connect').click();
    return $('settings-dialog').open && !$('provider-panel').hidden;
  `), true, 'the recovery button opens provider settings');
  assert.deepEqual(await inPage(`
    $('provider-close').click();
    const providerClosedSettings = !$('settings-dialog').open;
    $('settings-open').click(); $('provider-open').click(); $('provider-close').click();
    const returnedToSettings = $('settings-dialog').open && !$('appearance-panel').hidden && $('provider-panel').hidden;
    $('settings-close').click();
    return [providerClosedSettings, returnedToSettings];
  `), [true, true], 'provider close follows how settings was opened');
  assert.deepEqual(await inPage(`
    $('draft').value = 'Testentwurf erhalten';
    testModelState(true);
    const picker = $('model').querySelector('.picker-trigger');
    picker.click();
    const details = () => Array.from($('model-options').querySelectorAll('.picker-detail'), node => node.textContent);
    const initial = details();
    const search = $('model').querySelector('.picker-search');
    search.value = '/'; search.dispatchEvent(new Event('input'));
    return [$('status').textContent, $('send').disabled, picker.textContent, initial, details()];
  `), ['Kein Modell ausgewählt', true, 'Modell auswählen', ['offline/test'], ['offline/test', 'alternative', 'offline/second-test', 'third-provider']],
  'every model row names its provider and duplicate names stay distinguishable');
  await inPage(`$('model-options').children[1].click();`);
  assert.deepEqual(await inPage(`
    return [$('status').textContent, $('send').disabled, $('draft').value,
      $('model').querySelector('.picker-trigger').getAttribute('aria-label').endsWith(' · alternative')];
  `), ['Bereit', false, 'Testentwurf erhalten', true], 'selecting a model restores the ready state and keeps the draft');
  await inPage(`$('send').click();`);
  assert.deepEqual(await inPage('return testPrompts();'), ['Testentwurf erhalten']);
  assert.deepEqual(await inPage(`
    const enter = text => {
      $('draft').value = text;
      $('draft').dispatchEvent(new Event('input'));
      $('draft').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    };
    testModelState(false);
    enter('/compact');
    const blocked = $('send').disabled;
    enter('/session');
    return [blocked, testPrompts()];
  `), [true, ['Testentwurf erhalten', '/session']], 'only model-independent local commands remain usable');
  assert.deepEqual(await inPage(`
    const ask = (id, multiple = false) => {
      emitTestEvent({ type: 'extension_ui_request', method: 'choice', id, multiple,
        title: 'Bitte auswählen', options: ['A', 'B'] });
      const form = $('chat').lastElementChild.querySelector('form');
      return { form, option: form.querySelector('input'), custom: form.querySelector('textarea'), confirm: form.querySelector('.primary') };
    };
    const first = ask('focus');
    first.option.click(); first.custom.focus();
    first.custom.value = '  '; first.custom.dispatchEvent(new Event('input'));
    const stillSelected = first.option.checked && !first.confirm.disabled;
    first.confirm.click();
    for (const multiple of [false, true]) {
      const view = ask(multiple ? 'multiple' : 'custom', multiple);
      view.option.click(); view.custom.value = '  Mein Text  '; view.custom.dispatchEvent(new Event('input'));
      view.confirm.click();
    }
    return [stillSelected, testReplies()];
  `), [true, [
    { id: 'focus', answer: { indexes: [0], custom: '' } },
    { id: 'custom', answer: { indexes: [], custom: 'Mein Text' } },
    { id: 'multiple', answer: { indexes: [0], custom: 'Mein Text' } }
  ]], 'only entering an actual custom answer changes the selected option');
  assert.deepEqual(await inPage(`
    testComposerState(true);
    const draft = $('draft');
    const key = (key, repeat = false) => draft.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }));
    const type = text => { draft.value = text; draft.dispatchEvent(new Event('input')); };
    draft.focus();
    type('/co'); key('ArrowDown'); key('Enter'); key('Enter', true);
    const completed = draft.value;
    const menuClosed = $('commands').hidden;
    const before = testPrompts().length;
    type('/session'); key('Enter');
    return [completed, menuClosed, testPrompts().slice(before)];
  `), ['/compact ', true, ['/session']], 'Enter accepts explicit navigation but sends a complete typed command once');
  assert.deepEqual(await inPage(`
    testComposerState(false);
    $('scroll').scrollTop = 90;
    const before = $('scroll').scrollTop;
    const files = new DataTransfer();
    files.items.add(new File(['fixture'], 'not-supported.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    document.querySelector('main').dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }));
    const alert = $('attachment-error'), rect = alert.getBoundingClientRect();
    return [alert.closest('form').id, alert.textContent, rect.top >= 0 && rect.bottom <= innerHeight,
      $('scroll').scrollTop === before, !$('chat').querySelector('.notice.error')];
  `), ['compose', 'Datei wird nicht unterstützt: not-supported.docx. Erlaubt sind Bilder, PDFs und Textdateien (.txt, .md, .json, .csv, .log und Code).', true, true, true],
  'invalid attachment is explained at the composer even when the reader has scrolled up');
  assert.deepEqual(await inPage(`
    return (async () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const png = await new Promise(resolve => canvas.toBlob(resolve));
      const files = new DataTransfer();
      files.items.add(new File([png], 'fixture.png', { type: 'image/png' }));
      const loaded = new Promise(resolve => {
        const observer = new MutationObserver(() => { observer.disconnect(); resolve(); });
        observer.observe($('attachments'), { childList: true });
      });
      $('image-files').files = files.files;
      $('image-files').dispatchEvent(new Event('change'));
      await loaded;
      const cleared = !$('attachment-error').textContent;
      const before = testPrompts().length;
      $('send').click();
      const rejection = $('attachment-error').textContent;
      const retained = $('attachments').childElementCount;
      $('attachments').querySelector('button').click();
      return [cleared, rejection, retained, !$('attachment-error').textContent, testPrompts().length === before];
    })();
  `), [true, 'Das aktive Modell unterstützt keine Bilder. Wähle ein bildfähiges Modell.', 1, true, true]);
  assert.deepEqual(await inPage(`
    const now = Date.now();
    emitTestEvent({ type: 'limits_updated', provider: 'offline', report: { timestamp: now, windows: [
      { label: 'Kontingent 1', minutes: 300, used: 12, resetAfter: 60 },
      { label: 'Kontingent 2', minutes: 10080, used: 50, resetsAt: now / 1000 - 60 }
    ] } });
    const quota = $('quota-used');
    return [Array.from(quota.children, item => item.textContent), quota.title.includes('5 Stunden'), quota.title.includes('aktualisierte Anbieterdaten')];
  `), [['5 h: 12 %', '7 T: – %'], true, true], 'labels reflect reported durations and a stale window does not look refilled');
  const withQuota = await layout();
  assert.ok(withQuota.controls && withQuota.model >= 60, 'quota labels leave room for the composer controls at 125% zoom');
  assert.equal(await inPage("return Array.from($('quota-used').children).every(period => period.scrollWidth <= period.clientWidth + 1);"), true,
    'both quota labels and values remain visible');
  await inPage(`
    const timestamp = Date.now();
    testUsage.prepare({ model: { name: 'Testmodell', id: 'test', provider: 'offline', supportsImages: true,
      contextWindow: 32000, maxOutput: 2048, prices: { input: 2.5, output: 4, cacheRead: 0 }, tieredPrices: true,
      thinking: { level: 'low', levels: ['off', 'low', 'high'] } },
      statistics: { tokens: { input: 100, output: 50, total: 150 }, cost: 0.001 },
      limits: { timestamp, windows: [{ label: 'Kontingent 1', used: 12, minutes: 300, resetAfter: 60 }] } });
    $('usage-open').focus(); $('usage-open').click();
  `);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage("return $('usage-status').textContent === 'Testmodell';")) break;
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(attempt < 99, 'model usage details did not load');
  }
  assert.deepEqual(await inPage(`
    const model = $('usage-model').textContent, chat = $('usage-chat').textContent, limits = $('usage-limits').textContent;
    const { top, bottom } = $('usage-dialog').getBoundingClientRect();
    return [document.activeElement.id, top >= 0 && bottom <= innerHeight, model.includes('32.000 Tokens'),
      model.includes('2.048 Tokens'), model.includes('Bilder als EingabeJa'), model.includes('Aus, Niedrig, Hoch'),
      model.includes('Nicht von Pi gemeldet'), model.includes('Basisraten'), !model.includes('Cache lesen:'),
      chat.includes('150') && chat.includes('kein Rechnungsbetrag'), limits.includes('12 % genutzt'), !model.includes('12 %')];
  `), ['usage-title', true, true, true, true, true, true, true, true, true, true, true], 'model, chat costs and provider limits are separate at 125% zoom');
  await inPage("$('usage-close').click(); testUsage.prepare({ model: { name: 'Veraltetes Modell', id: 'old', provider: 'offline' } }, true); $('usage-open').click();");
  assert.equal(await inPage("testModelState(true); return $('usage-dialog').open;"), false, 'chat switch dismisses the usage dialog');
  await inPage(`
    testUsage.finish(); testUsage.prepare({ model: { name: 'Anderes Modell', id: 'test', provider: 'alternative', prices: {} } });
    $('usage-open').click();
  `);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage("return $('usage-status').textContent === 'Anderes Modell';")) break;
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(attempt < 99, 'updated model usage details did not load');
  }
  assert.deepEqual(await inPage(`
    const model = $('usage-model').textContent;
    const details = [model.includes('Anbieteralternative'), model.includes('KontextfensterNicht verfügbar'),
      model.includes('Bilder als EingabeNicht verfügbar'), !$('usage-limits').textContent.includes('12 %')];
    $('usage-close').click();
    return details;
  `), [true, true, true, true], 'missing fields stay unknown and another provider’s quota is not carried over');
  await inPage("testModelState(true); $('settings-open').click(); $('models-open').click();");
  assert.equal(await inPage(`return $('models-list').querySelector('.subagent-tiers') === null;`), true);
  await inPage("$('subagents-open').click();");
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage(`return !$('subagent-choice').hidden && $('subagent-tiers').querySelectorAll('.subagent-tier-tab').length === 5;`)) break;
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(attempt < 99, 'subagent tiers did not load');
  }
  assert.deepEqual(await inPage(`
    const tabs = [...$('subagent-tiers').querySelectorAll('.subagent-tier-tab')].map(tab => tab.dataset.tier);
    const active = $('subagent-tiers').querySelector('.subagent-tier-tab[aria-selected="true"]')?.dataset.tier;
    const rows = [...$('subagent-tier-list').querySelectorAll('.subagent-priority-row')];
    const keys = rows.map(row => row.dataset.modelKey);
    const ranks = rows.map(row => row.querySelector('.subagent-rank').textContent);
    const missingMarked = rows[1]?.classList.contains('is-missing') && rows[1]?.textContent.includes('Nicht verfügbar');
    return [tabs, active, keys, ranks, missingMarked, $('subagents-save').disabled, $('subagents-discard').disabled];
  `), [
    ['trivial', 'simple', 'medium', 'complex', 'advanced'],
    'simple',
    [JSON.stringify(['offline', 'test']), JSON.stringify(['offline', 'retired'])],
    ['1 · Primär', '2 · Fallback 1'],
    true,
    true,
    true,
  ], 'legacy policy migrates into five tiers with missing models marked');

  assert.deepEqual(await inPage(`
    const addButton = $('subagent-add-model');
    addButton.scrollIntoView({ block: 'center' });
    addButton.click();
    const picker = $('subagent-model-picker');
    const search = $('subagent-picker-search');
    search.value = 'alternative';
    search.dispatchEvent(new Event('input'));
    const items = [...$('subagent-picker-list').querySelectorAll('.subagent-picker-item')];
    const rect = picker.getBoundingClientRect();
    const visible = rect.width > 0 && rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth;
    items[0].click();
    const afterDisabled = $('subagent-picker-list').querySelector('.subagent-picker-item').disabled;
    const afterBadge = $('subagent-picker-list').querySelector('.subagent-picker-item .subagent-badge').textContent;
    return [picker.matches(':popover-open'), visible, items.length, afterDisabled, afterBadge];
  `), [true, true, 1, true, 'Hinzugefügt'], 'searchable model picker opens inside viewport and disables added models');

  const pressKey = async keyCode => {
    for (const type of ['keyDown', 'keyUp']) webContents.sendInputEvent({ type, keyCode });
    await new Promise(resolve => setTimeout(resolve, 40));
  };
  await pressKey('Escape');
  assert.equal(await inPage(`return $('settings-dialog').open && !$('subagent-model-picker').matches(':popover-open');`), true,
    'Escape closes the model picker without closing settings');

  assert.deepEqual(await inPage(`
    const rows = () => [...$('subagent-tier-list').querySelectorAll('.subagent-priority-row')];
    rows()[2].querySelector('button[data-action="up"]').click();
    const moved = rows().map(row => row.dataset.modelKey);
    const dirtyEnabled = !$('subagents-save').disabled && !$('subagents-discard').disabled;
    $('subagents-discard').click();
    const reverted = rows().map(row => row.dataset.modelKey);
    const cleanDisabled = $('subagents-save').disabled && $('subagents-discard').disabled;
    return [moved, dirtyEnabled, reverted, cleanDisabled];
  `), [
    [JSON.stringify(['offline', 'test']), JSON.stringify(['alternative', 'test']), JSON.stringify(['offline', 'retired'])],
    true,
    [JSON.stringify(['offline', 'test']), JSON.stringify(['offline', 'retired'])],
    true,
  ], 'priority reordering updates order and discard restores saved tiers');

  assert.deepEqual(await inPage(`
    const rows = () => [...$('subagent-tier-list').querySelectorAll('.subagent-priority-row')];
    // Remove missing retired model from simple, add alternative/test and move it to primary rank.
    rows()[1].querySelector('button[data-action="remove"]').click();
    $('subagent-add-model').click();
    const search = $('subagent-picker-search');
    search.value = 'alternative';
    search.dispatchEvent(new Event('input'));
    $('subagent-picker-list').querySelector('.subagent-picker-item').click();
    $('subagent-model-picker').hidePopover();
    rows()[1].querySelector('button[data-action="up"]').click();
    const simpleOrder = rows().map(row => [row.dataset.modelKey, row.querySelector('.subagent-rank').textContent]);

    // Switch to medium and clear all entries to verify empty-tier neighbor hint.
    $('subagent-tiers').querySelector('[data-tier="medium"]').click();
    while ($('subagent-tier-list').querySelector('button[data-action="remove"]')) {
      $('subagent-tier-list').querySelector('button[data-action="remove"]').click();
    }
    const mediumHint = $('subagent-tiers').querySelector('[data-tier="medium"] .subagent-tier-hint').textContent;
    const emptyNotice = $('subagent-tier-list').textContent.includes('Schwere Aufgaben');
    $('subagents-save').click();
    return [simpleOrder, mediumHint, emptyNotice];
  `), [
    [[JSON.stringify(['alternative', 'test']), '1 · Primär'], [JSON.stringify(['offline', 'test']), '2 · Fallback 1']],
    '→ Schwer',
    true,
  ], 'reordering, removing retired models, and empty-tier neighbor fallback hint work together');

  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage("return $('subagent-status').textContent === 'Gespeichert.';")) break;
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(attempt < 99, 'subagent tiers were not saved');
  }
  assert.deepEqual(await inPage('const saved = testSubagentPolicies().at(-1); return [saved.mode, saved.tiers.simple, saved.tiers.medium];'), [
    'selected',
    [JSON.stringify(['alternative', 'test']), JSON.stringify(['offline', 'test'])],
    [],
  ], 'saved policy persists exact tier order and empty tiers');

  await inPage("$('models-open').click(); $('subagents-open').click();");
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage(`return !$('subagent-choice').hidden && $('subagent-tiers').querySelectorAll('.subagent-tier-tab').length === 5;`)) break;
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(attempt < 99, 'saved subagent tiers did not reload');
  }
  assert.deepEqual(await inPage(`
    $('subagent-tiers').querySelector('[data-tier="simple"]').click();
    return [...$('subagent-tier-list').querySelectorAll('.subagent-priority-row')].map(row => row.dataset.modelKey);
  `), [JSON.stringify(['alternative', 'test']), JSON.stringify(['offline', 'test'])],
    'saved priority order is restored when reopening subagent settings');

  await inPage("$('models-open').click();");
  assert.equal(await inPage(`return [...$('models-list').querySelectorAll('label')].find(label => label.textContent.includes('alternative/test')).querySelector('input').checked;`), false, 'subagent permission does not change chat visibility');
  assert.deepEqual(await inPage(`
    $('models-active-only').click();
    const count = () => $('models-list').querySelectorAll('.model-setting-row').length;
    const active = count();
    const search = $('models-search');
    search.value = 'alternative'; search.dispatchEvent(new Event('input'));
    const hidden = count();
    $('models-active-only').click();
    $('models-list').querySelector('input').click();
    $('models-active-only').click();
    const pending = count();
    $('models-list').querySelector('input').click();
    return [active, hidden, pending, count()];
  `), [1, 0, 1, 0], 'chat visibility filter combines search with the current unsaved selection');
  assert.deepEqual(await inPage(`
    $('settings-open').click(); $('runtime-open').click();
    return [$('settings-dialog').open, $('runtime-panel').hidden, $('appearance-panel').hidden,
      document.querySelectorAll('.settings-panel:not([hidden])').length];
  `), [true, false, true, 1], 'settings shows exactly one panel');
  assert.deepEqual(await inPage(`
    $('favorites-open').click();
    return [$('settings-dialog').open, $('favorites-panel').hidden, document.querySelectorAll('.settings-panel:not([hidden])').length];
  `), [true, false, 1], 'settings can open the favorites panel');
  {
    let loaded = false;
    for (let attempt = 0; attempt < 100 && !loaded; attempt++) {
      loaded = await inPage("return $('favorites-list').textContent.includes('Testantwort 0 als gespeicherter Ausschnitt');");
      if (!loaded) await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(loaded, 'favorite preview did not load');
  }
  assert.deepEqual(await inPage(`
    const item = $('favorites-list').querySelector('.favorite-item');
    const before = [item.textContent.includes('main'), item.textContent.includes('Testchat 0'), item.querySelector('.favorite-open').disabled];
    item.querySelector('.favorite-remove').click();
    return before;
  `), [true, true, false]);
  {
    let removed = false;
    for (let attempt = 0; attempt < 100 && !removed; attempt++) {
      removed = await inPage("return $('favorites-status').textContent.startsWith('Noch keine Favoriten');");
      if (!removed) await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(removed, 'favorite removal did not refresh the list');
  }
  assert.deepEqual(await inPage(`
    $('performance-open').click();
    return [$('settings-dialog').open, $('performance-panel').hidden, document.querySelectorAll('.settings-panel:not([hidden])').length];
  `), [true, false, 1], 'settings can open the performance panel');
  {
    let loaded = false;
    for (let attempt = 0; attempt < 100 && !loaded; attempt++) {
      loaded = await inPage("return $('performance-loaded-list').querySelectorAll('.performance-project-row').length === 2;");
      if (!loaded) await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(loaded, 'performance panel did not load active and pooled projects');
  }
  assert.deepEqual(await inPage(`
    const initialLive = $('performance-live-total').textContent;
    const slider = $('performance-max-projects');
    slider.value = '5';
    slider.dispatchEvent(new Event('input'));
    const liveLabel = $('performance-max-value').textContent;
    const liveRam = $('performance-ram-value').textContent;
    slider.dispatchEvent(new Event('change'));
    return [initialLive.includes('275 MB'), liveLabel, liveRam.includes('550 MB')];
  `), [true, '5 Projekte', true], 'performance slider updates RAM estimate live');
  {
    let cleared = false;
    await inPage("$('performance-clear-pool').click();");
    for (let attempt = 0; attempt < 100 && !cleared; attempt++) {
      cleared = await inPage("return $('performance-loaded-list').querySelectorAll('.performance-project-row').length === 1 && $('performance-clear-pool').disabled;");
      if (!cleared) await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.ok(cleared, 'clearing background projects updates the loaded process list');
  }
  await inPage(`$('extensions-open').click();`);
  assert.deepEqual(await inPage(`
    return [$('extensions-panel').hidden, $('extensions-project-state').textContent, $('extensions-project-path').textContent,
      $('settings-section-select').value, getComputedStyle(document.querySelector('.settings-section-bar')).display,
      getComputedStyle(document.querySelector('.settings-nav')).display];
  `), [false, 'Pi-Standard', 'C:/layout-fixture/main', 'extensions', 'flex', 'none']);
  await inPage(`
    $('extensions-package-input').value = 'pi-context-prune@3.3.0';
    $('extensions-package-form').requestSubmit();
  `);
  assert.deepEqual(await inPage(`
    return [/npm:pi-context-prune@3\\.3\\.0/.test($('extensions-package-list').textContent),
      !$('extensions-package-status').hidden && $('extensions-package-status').textContent,
      $('extensions-trust-status').hidden];
  `), [true, 'Globales Paket installiert.', true]);
  await inPage(`$('extensions-trust-allow').click();`);
  assert.deepEqual(await inPage(`
    return [$('extensions-project-state').textContent,
      !$('extensions-trust-status').hidden && $('extensions-trust-status').textContent,
      $('extensions-package-status').hidden];
  `), ['Freigegeben', 'Projekt freigegeben.', true]);
  await inPage(`$('extensions-trust-block').click();`);
  assert.equal(await inPage(`return $('extensions-project-state').textContent;`), 'Blockiert');
  await inPage(`$('extensions-package-list').querySelector('button').click();`);
  assert.equal(await inPage(`return $('extensions-package-list').childElementCount;`), 0);
  assert.deepEqual(await inPage(`
    $('settings-section-select').value = 'appearance';
    $('settings-section-select').dispatchEvent(new Event('change'));
    return [$('settings-dialog').open, $('appearance-panel').hidden, $('settings-section-select').value];
  `), [true, false, 'appearance']);
  assert.deepEqual(await inPage(`
    $('settings-open').click(); $('runtime-open').click();
    return [$('runtime-version').textContent, $('runtime-status').textContent, $('pi-update').hidden, testRuntime.counts()];
  `), ['Installierte Version: Pi 1.10.0', 'Updateprüfung fehlgeschlagen. Prüfe die Verbindung und versuche es erneut.', true, { checks: 1, installs: 0 }]);
  assert.deepEqual(await inPage(`
    testRuntime.prepare({ status: 'offline', current: '1.10.0' }, true);
    $('runtime-check').click(); $('runtime-check').click();
    return [$('runtime-check').disabled, $('runtime-status').textContent, testRuntime.counts()];
  `), [true, 'Prüfe auf Updates …', { checks: 2, installs: 0 }], 'a repeated click does not start a parallel check');
  await inPage('testRuntime.finish();');
  assert.equal(await inPage("return $('runtime-status').textContent;"), 'Offline: Die Updateprüfung wurde übersprungen.');
  await inPage(`testRuntime.prepare({ status: 'current', current: '1.10.0' }); $('runtime-check').click();`);
  assert.equal(await inPage("return $('runtime-status').textContent;"), 'Die Pi-Laufzeit ist aktuell.');
  await inPage(`testRuntime.prepare({ status: 'available', current: '1.10.0', latest: '1.11.0' }); $('runtime-check').click();`);
  assert.deepEqual(await inPage(`
    return [$('runtime-install').hidden, $('pi-update').hidden, testRuntime.counts()];
  `), [false, false, { checks: 4, installs: 0 }], 'checking does not auto-install an update');
  assert.deepEqual(await inPage(`
    $('settings-close').click(); $('pi-update-later').click();
    $('settings-open').click(); $('runtime-open').click();
    return [$('runtime-install').hidden, $('pi-update').hidden];
  `), [false, true], 'a dismissed offer remains accessible in settings');
  await inPage(`$('runtime-install').click();`);
  assert.deepEqual(await inPage(`
    return [$('runtime-status').textContent, $('runtime-version').textContent, $('runtime-install').hidden, testRuntime.counts()];
  `), ['Pi 1.11.0 ist installiert.', 'Installierte Version: Pi 1.11.0', true, { checks: 4, installs: 1 }]);
  assert.deepEqual(await inPage(`
    const box = $('settings-dialog').getBoundingClientRect();
    return [box.left >= 0, box.top >= 0, box.right <= innerWidth, box.bottom <= innerHeight,
      !$('runtime-panel').hidden, document.querySelector('.settings-content').scrollHeight >= document.querySelector('.settings-content').clientHeight];
  `), [true, true, true, true, true, true], 'the large settings window fits a small, zoomed viewport');
  window.reload();
  let lastThemeState;
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      lastThemeState = await run(`(() => [document.documentElement.dataset.design, document.documentElement.dataset.accent,
        document.getElementById('status')?.textContent, localStorage.getItem('pi-desktop-design'), localStorage.getItem('pi-desktop-accent'),
        document.documentElement.dataset.fontFamily, document.documentElement.dataset.fontSize])()`);
      if (lastThemeState[0] === 'obsidian' && lastThemeState[1] === 'blue' && lastThemeState[2] === 'Bereit'
        && lastThemeState[5] === 'serif' && lastThemeState[6] === '18') break;
    } catch { /* The renderer is still loading. */ }
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(attempt < 119, `design and accent did not survive reload: ${JSON.stringify(lastThemeState)}`);
  }
  webContents.setZoomFactor(1);
  window.setContentSize(1180, 800);
  await waitForViewport(1180, 800);
  assert.deepEqual(await inPage(`
    if ($('navigation').hidden) $('navigation-toggle').click();
    $('navigation-resize').focus();
    $('navigation-resize').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    return [document.documentElement.style.getPropertyValue('--navigation-width'), localStorage.getItem('pi-desktop-navigation-width')];
  `), ['258px', '258'], 'navigation width adjusts by keyboard and is saved');
  const [dragX, dragY] = await inPage(`const rect = $('navigation-resize').getBoundingClientRect();
    return [Math.round(rect.right - 5), Math.round(rect.top + rect.height / 2)];`);
  webContents.debugger.attach('1.3');
  await webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragX, y: dragY, button: 'left', clickCount: 1 });
  await webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragX + 42, y: dragY, button: 'left' });
  await webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragX + 42, y: dragY, button: 'left', clickCount: 1 });
  webContents.debugger.detach();
  const draggedWidth = await inPage(`return [document.documentElement.style.getPropertyValue('--navigation-width'),
    localStorage.getItem('pi-desktop-navigation-width')];`);
  assert.ok(Number.parseInt(draggedWidth[0], 10) >= 290 && draggedWidth[0] === draggedWidth[1] + 'px',
    `navigation width did not drag and save: ${draggedWidth}`);
  window.reload();
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if (await run(`(() => document.documentElement.style.getPropertyValue('--navigation-width'))()`) === draggedWidth[0]) break;
    } catch { /* The renderer is still loading. */ }
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.ok(attempt < 119, 'navigation width did not survive reload');
  }
  assert.deepEqual(await inPage(`return [$('compose').contains($('model')), $('compose').contains($('thinking')),
    document.querySelector('.footer-row').contains($('model')), document.querySelector('.footer-row').contains($('usage-open')),
    $('model').getBoundingClientRect().width <= 242];`),
  [true, true, false, true, true], 'model and thinking live in the composer while usage stays below');
  assert.deepEqual(await inPage(`
    const historical = ['single-fit', undefined, 'not-a-known-reason'].map((selectionReason, index) => ({
      role: 'toolResult', toolName: 'desktop_subagent', toolCallId: 'historic-' + index,
      content: [{ type: 'text', text: 'scout → offline/test\\nFixture' }],
      details: { provider: 'offline', model: 'test', role: 'scout', selectionReason, ...(index === 0 && { tokens: 2500, durationMs: 42000 }), ...(index === 1 && { tokens: 0 }) }
    }));
    emitTestEvent({ type: 'snapshot', state: { cwd: 'C:/layout-fixture/main', projects: [], sessionId: 'historical',
      sessionSaved: true, messages: historical, models: [], commands: [], busy: false } });
    const reasons = Array.from(document.querySelectorAll('.subagent-model-reason'));
    reasons[0].closest('details').open = true;
    const usages = Array.from(document.querySelectorAll('.subagent-usage'));
    return [reasons.length, !reasons[0].hidden && reasons[0].textContent.includes('Einziges'), reasons[1].hidden, reasons[2].hidden,
      !usages[0].hidden && usages[0].textContent.includes('42 s') && usages[0].textContent.includes('2.500'), usages[1].hidden, usages[2].hidden];
  `), [3, true, true, true, true, true, true], 'saved decisions are restored, without inventing a reason for old or unknown metadata');
  await inPage(`$('settings-open').click(); $('templates-open').click();`);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage(`return !$('template-new').disabled;`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(attempt < 99, 'agent templates did not load');
  }
  assert.deepEqual(await inPage(`
    $('template-new').click();
    $('template-model').querySelector('.picker-trigger').click();
    const options = Array.from($('template-model').querySelectorAll('[role=option]'));
    options.find(option => option.textContent.includes('offline/test')).click();
    const firstLevels = Array.from($('template-thinking').options, option => option.value);
    $('template-model').querySelector('.picker-trigger').click();
    Array.from($('template-model').querySelectorAll('[role=option]')).find(option => option.textContent.includes('alternative/test')).click();
    const secondLevels = Array.from($('template-thinking').options, option => option.value);
    $('template-name').value = 'Testvorlage';
    $('template-instructions').value = 'Kurze, eigene Testanweisung.';
    $('template-name').dispatchEvent(new Event('input'));
    $('template-save').click();
    return [firstLevels, secondLevels];
  `), [['off', 'high'], ['off']], 'same-named models show their own supported thinking levels');
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage(`return $('templates-status').textContent === 'Vorlage gespeichert.';`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(attempt < 99, 'agent template did not save');
  }
  assert.deepEqual(await inPage(`return [$('template-select').value, $('template-model').textContent.includes('alternative'),
    $('template-instructions').value, $('template-save').disabled];`),
  ['fixture-template', true, 'Kurze, eigene Testanweisung.', true]);
  assert.deepEqual(await inPage(`
    $('settings-close').click();
    testComposerState(true);
    $('model').querySelector('.picker-trigger').click();
    const search = $('model').querySelector('.picker-search');
    search.value = 'test';
    search.dispatchEvent(new Event('input'));
    const groups = Array.from($('model').querySelectorAll('.picker-group'), heading => heading.textContent);
    Array.from($('model').querySelectorAll('[role=option]')).find(option => option.textContent.includes('Testvorlage')).click();
    return groups;
  `), ['Agentenvorlagen', 'Einzelmodelle'], 'templates are searchable and grouped separately from models');
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage(`return !locked && activeTemplate?.id === 'fixture-template';`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(attempt < 99, 'agent template did not apply');
  }
  assert.deepEqual(await inPage(`return [currentModel.provider, activeThinking.level, $('model').querySelector('.picker-value').textContent];`),
    ['alternative', 'off', 'Vorlage: Testvorlage']);
  await inPage(`
    $('model').querySelector('.picker-trigger').click();
    Array.from($('model').querySelectorAll('[role=option]')).find(option => option.textContent.includes('Vorlage lösen')).click();
  `);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await inPage(`return !locked && !activeTemplate;`)) break;
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.ok(attempt < 99, 'agent template was not detached');
  }
  assert.deepEqual(await inPage(`return [currentModel.provider, activeThinking.level];`), ['alternative', 'off']);
  window.setContentSize(1180, 800);
  await waitForViewport(1180, 800);
  webContents.focus();
  async function realClick(selector) {
    const pos = await inPage(`
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) throw new Error('Missing element: ' + ${JSON.stringify(selector)});
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    `);
    webContents.sendInputEvent({ type: 'mouseMove', x: pos.x, y: pos.y });
    webContents.sendInputEvent({ type: 'mouseDown', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    await new Promise(resolve => setTimeout(resolve, 25));
    webContents.sendInputEvent({ type: 'mouseUp', x: pos.x, y: pos.y, button: 'left', clickCount: 1 });
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  async function assertRealToggle(label, selector, openExpr) {
    const states = [];
    for (let i = 0; i < 4; i++) {
      await realClick(selector);
      states.push(await inPage(`return ${openExpr};`));
    }
    assert.deepEqual(states, [true, false, true, false], `${label} must close cleanly when its trigger is clicked again`);
  }
  await assertRealToggle('model picker', '#model .picker-trigger', '!document.querySelector("#model .picker-panel").hidden');
  await assertRealToggle('attach menu', '#attach', '!$("context-menu").hidden');
  await assertRealToggle('chat-more menu', '#chat-more', '!$("context-menu").hidden');
  await inPage(`
    const assistant = document.querySelector('#chat article.assistant');
    assistant.scrollIntoView();
    assistant.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  `);
  await new Promise(resolve => setTimeout(resolve, 30));
  await assertRealToggle('answer details popover', '#answer-more', '$("answer-details").matches(":popover-open")');
  await inPage(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'queue_update', steering: ['Test'], followUp: [] });
    $('draft').value = 'Hallo';
    $('draft').dispatchEvent(new Event('input'));
  `);
  await assertRealToggle('queue choice panel', '#send', '!$("queue-choice").hidden');
  await assertRealToggle('stop choice panel', '#stop', '!$("stop-choice").hidden');
  await inPage(`
    emitTestEvent({ type: 'agent_settled', aborted: false });
    $('draft').value = '';
    $('draft').dispatchEvent(new Event('input'));
  `);
  assert.deepEqual(pageErrors, []);
  console.log('Responsive layout, model availability, composer and settings smoke test passed');
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
}).finally(() => clearTimeout(deadline));
