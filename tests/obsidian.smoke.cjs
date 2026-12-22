// Exercise the real renderer and saved appearance with synthetic projects only.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

const profile = mkdtempSync(join(tmpdir(), 'pi-desktop-obsidian-'));
app.setPath('userData', profile);
app.on('quit', () => {
  try { rmSync(profile, { recursive: true }); } catch { /* Chromium can still hold files on Windows. */ }
});
const deadline = setTimeout(() => { console.error('Obsidian test timed out'); app.exit(1); }, 30000);

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1200, height: 840, useContentSize: true, webPreferences: {
    preload: join(__dirname, 'responsive-fixture.cjs'), partition: 'obsidian-smoke',
    sandbox: true, contextIsolation: true, backgroundThrottling: false,
  } });
  const errors = [];
  window.webContents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message); });
  const run = script => window.webContents.executeJavaScript(`(async () => {
    const $ = id => document.getElementById(id), root = document.documentElement;
    const choose = value => document.querySelector('input[name="desktop-accent"][value="' + value + '"]').click();
    const logo = () => getComputedStyle(document.querySelector('.brand .logo')).backgroundImage;
    const pick = (name, value) => document.querySelector('input[name="' + name + '"][value="' + value + '"]').click();
    const visible = node => Boolean(node.getClientRects().length);
    const rect = node => node.getBoundingClientRect();
    const reply = () => $('chat').lastElementChild;
    const send = (role, content) => emitTestEvent({ type: 'message_end', message: { role, content,
      timestamp: 1700100000000, provider: 'offline', model: 'Modell mit einem sehr langen Namen für schmale Fenster' } });
    ${script}
  })()`);
  async function load() {
    await window.loadFile(join(__dirname, '..', 'index.html'));
    assert.deepEqual(errors, [], 'Renderer failed during startup');
    await run(`while (!document.querySelector('.chat-row') || $('git-branch').hidden) await new Promise(requestAnimationFrame);`);
  }
  await load();
  assert.deepEqual(await run(`
    const previous = [root.dataset.accent, logo().includes('8053db')];
    $('draft').value = 'Testentwurf';
    choose('green');
    return [...previous, root.dataset.design, root.dataset.accent, $('theme-current').textContent,
      $('navigation-toggle').parentElement.className, $('title').textContent, $('title').title.includes('layout-fixture'),
      logo().includes('409853') && logo() === getComputedStyle(document.querySelector('.empty .logo')).backgroundImage,
      $('git-branch').textContent, !$('appearance-toggle'), $('draft').value];
  `), ['purple', true, 'obsidian', 'green', 'Grün', 'brand', 'main / Testchat 0', true,
    true, 'feature/demo', true, 'Testentwurf']);
  assert.equal(await run(`
    const glass = getComputedStyle($('navigation'), '::before');
    return glass.backgroundImage.startsWith('radial-gradient(') && glass.backgroundImage.includes('linear-gradient(')
      && glass.backgroundPosition.startsWith('0% 100%') && glass.backgroundRepeat.startsWith('no-repeat');
  `), true, 'the lower-left light and the existing glass tint render together');
  assert.deepEqual(await run(`
    $('navigation-toggle').click();
    const collapsed = $('navigation').hidden && visible($('navigation-toggle'));
    $('navigation-toggle').click();
    const toggle = () => document.querySelector('.project-toggle[aria-label*="main"]').click();
    toggle(); toggle();
    const general = $('projects').firstElementChild;
    document.querySelector('.chat-row-more').click();
    const menu = !$('context-menu').hidden;
    document.querySelector('#context-menu button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const search = text => { $('chat-search').value = text; $('chat-search').dispatchEvent(new Event('input')); };
    search('x');
    const searching = visible($('chat-search-results')) && visible($('open')) && $('projects').hidden;
    search('');
    return [collapsed, visible($('navigation')), general.querySelector('.project-name').textContent,
      general.nextElementSibling.contains($('open')), visible($('chat-list')), menu, searching,
      document.querySelectorAll('#open').length, visible($('context-open')), visible($('settings-open'))];
  `), [true, true, 'Allgemein', true, true, true, true, 1, true, true]);
  assert.deepEqual(await run(`
    send('user', 'Kurze Frage');
    const question = reply();
    const source = 'const a = 1;\\n\\nconst b = 2;';
    send('assistant', 'Antwort\\n\\n\x60\x60\x60js\\n' + source + '\\n\x60\x60\x60');
    const answer = reply(), pre = answer.querySelector('pre');
    document.getSelection().selectAllChildren(pre);
    const selected = document.getSelection().toString();
    document.getSelection().removeAllRanges();
    answer.querySelector('.code-copy-button').click();
    const toolbar = $('answer-toolbar');
    const below = answer.contains(toolbar) && rect(toolbar).top >= rect(pre).bottom;
    const first = $('chat').firstElementChild;
    first.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    const moved = first.contains(toolbar);
    first.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
    return [Math.abs(rect(question).right - rect($('chat')).right) < 1 && rect(question).width < rect($('chat')).width / 2,
      !visible(question.querySelector('.label')), getComputedStyle(answer).borderTopWidth,
      getComputedStyle(answer.querySelector('.answer-head .logo')).backgroundImage === logo(),
      below, moved, answer.contains(toolbar), selected === source, testCopiedCode().at(-1) === source,
      $('model').nextElementSibling === $('thinking'), $('send').offsetWidth, visible($('send').querySelector('svg'))];
  `), [true, true, '0px', true, true, true, true, true, true, true, 34, true]);
  assert.deepEqual(await run(`
    emitTestEvent({ type: 'limits_updated', provider: 'offline', report: { timestamp: Date.now(), windows: [
      { minutes: 300, used: 28, resetAfter: 60 }, { minutes: 10080, used: 60, resetAfter: 0 }
    ] } });
    const [current, stale] = $('quota-used').children;
    return [current.textContent, current.style.getPropertyValue('--quota-used'),
      getComputedStyle(current, '::before').content,
      getComputedStyle(current, '::after').backgroundImage.includes('linear-gradient'),
      stale.textContent, getComputedStyle(stale, '::after').content];
  `), ['5 h: 28 %', '28%', 'none', true, '7 T: – %', 'none']);
  assert.deepEqual(await run(`
    $('git-branch').click();
    const result = [visible($('workspace')), $('workspace-title').textContent];
    $('workspace-close').click();
    return result;
  `), [true, 'Git-Änderungen']);
  assert.deepEqual(await run(`
    $('settings-open').click(); $('theme-open').click();
    document.querySelector('[name="appearance"][value="light"]').click();
    return [root.dataset.appearance, document.querySelector('[name="appearance"]:checked').value,
      localStorage.getItem('pi-desktop-appearance'), visible($('appearance-options'))];
  `), ['light', 'light', 'light', true]);
  assert.deepEqual(await run(`
    const content = document.querySelector('.settings-content');
    const cards = [...$('accent-options').children];
    const order = [rect($('appearance-options')).top, rect($('accent-options')).top, rect($('breed-options')).top, rect($('font-family')).top];
    const ordered = order[0] < order[1] && order[1] < order[2] && order[2] < order[3];
    const fontValues = [...$('font-family').options].map(option => option.value);
    const gridFits = rect($('accent-options')).top >= rect(content).top && rect($('accent-options')).bottom <= rect(content).bottom;
    $('font-size').scrollIntoView({ block: 'nearest', behavior: 'instant' });
    const copy = rect($('answer-copy')), codeCopy = rect(document.querySelector('.code-copy-button'));
    const headingSize = Number.parseFloat(getComputedStyle($('projects-heading')).fontSize);
    return [cards.length, new Set(cards.map(card => rect(card).top)).size, gridFits, ordered, fontValues,
      cards.every(card => card.scrollWidth === card.clientWidth), rect($('font-size')).bottom <= rect(content).bottom + 1,
      Math.round(copy.width), Math.round(copy.height), Math.round(codeCopy.width), Math.round(codeCopy.height), headingSize >= 12];
  `), [9, 3, true, true, ['design', 'manrope', 'serif', 'mono'], true, true, 32, 32, 32, 32, true],
  'color pairs come before companions, fit immediately in three rows, font options are distinct, and action targets are 32x32');
  assert.deepEqual(await run(`
    pick('dog-breed', 'husky');
    return [root.dataset.dogTheme, $('theme-current').textContent, $('accent-options').hidden,
      $('breed-palette').hidden, $('dog-colors').hidden, $('breed-options').children.length];
  `), ['husky', 'Husky', true, false, false, 7]);
  await load();
  assert.deepEqual(await run(`
    const saved = [root.dataset.dogTheme, root.dataset.accent, $('theme-current').textContent];
    pick('dog-color-mode', 'standard');
    return [...saved, root.hasAttribute('data-dog-theme'), $('accent-options').hidden, $('theme-current').textContent,
      document.querySelector('.brand .logo').dataset.dog, logo() === getComputedStyle(document.querySelector('.answer-head .logo')).backgroundImage];
  `), ['husky', 'green', 'Husky', false, false, 'Grün · Husky', 'husky', true], 'the dog palette does not overwrite the standard accent');
  await load();
  assert.deepEqual(await run(`
    const saved = [$('theme-current').textContent, root.hasAttribute('data-dog-theme')];
    pick('dog-breed', 'none');
    return [...saved, $('theme-current').textContent, $('dog-colors').hidden, logo().includes('409853'), document.querySelectorAll('.logo[data-dog]').length];
  `), ['Grün · Husky', false, 'Grün', true, true, 0], 'restoring the Pi logo removes the dog without changing the saved color');
  await run(`localStorage.setItem('pi-desktop-design', 'terminal');`);
  await load();
  assert.equal(await run(`return localStorage.getItem('pi-desktop-design');`), null);
  assert.deepEqual(await run(`return [root.dataset.design, root.dataset.accent, root.dataset.appearance,
    $('projects').contains($('open')), visible($('navigation-toggle')), visible($('git-branch'))];`),
  ['obsidian', 'green', 'light', true, true, true]);
  await run(`document.querySelector('[name="appearance"][value="dark"]').click();
    $('font-size').value = '18'; $('font-size').dispatchEvent(new Event('input'));
    $('font-family').value = 'mono'; $('font-family').dispatchEvent(new Event('change'));
    $('navigation-resize').dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));`);
  window.setContentSize(650, 500);
  assert.deepEqual(await run(`
    // A resize can change innerWidth a frame before matchMedia closes the sidebar.
    while (innerWidth > 820 || !$('navigation').hidden) await new Promise(requestAnimationFrame);
    $('navigation-toggle').click();
    const bounds = $('navigation').getBoundingClientRect();
    const controlsFit = ['new', 'temporary-open', 'context-open', 'settings-open', 'chat-search'].every(id => {
      const rect = $(id).getBoundingClientRect();
      return rect.width && rect.left >= bounds.left && rect.right <= bounds.right && rect.bottom <= bounds.bottom;
    });
    $('navigation-toggle').click();
    return [Math.round(bounds.width), controlsFit];
  `), [178, true]);
  window.webContents.setZoomFactor(1.25);
  assert.deepEqual(await run(`
    while (innerWidth > 540) await new Promise(requestAnimationFrame);
    send('user', 'Frage'); send('assistant', 'Antwort');
    const name = reply().querySelector('.model-description'), time = reply().querySelector('.answer-time');
    for (const id of ['model', 'thinking']) {
      const button = $(id).querySelector('.picker-trigger'), panel = $(id).querySelector('.picker-panel');
      button.click();
      if (!visible(panel) || rect(panel).left < 0 || rect(panel).right > innerWidth) throw new Error(id + ' menu clipped');
      button.click();
    }
    $('draft').value = 'Entwurf'; $('draft').dispatchEvent(new Event('input'));
    emitTestEvent({ type: 'agent_start' });
    const result = [rect(name).right <= rect(time).left, rect(time).right <= rect(reply()).right,
      $('compose').scrollWidth <= $('compose').clientWidth, $('scroll').scrollWidth <= $('scroll').clientWidth,
      visible($('stop')), $('send').getAttribute('aria-label'), $('thinking').querySelector('.picker-value').textContent,
      rect($('send')).bottom <= innerHeight];
    emitTestEvent({ type: 'agent_end' });
    return result;
  `), [true, true, true, true, true, 'Warteschlange öffnen', 'Niedrig', true]);
  assert.deepEqual(await run(`
    choose('white');
    $('navigation-toggle').click();
    return [logo().includes('e6eefc'), visible($('send').querySelector('svg')),
      $('draft').value, visible($('open')), $('projects').contains($('open')),
      $('context-open').parentElement.className, !$('appearance-toggle'),
      $('navigation-toggle').parentElement.className, root.dataset.fontFamily, root.dataset.fontSize];
  `), [true, true, 'Entwurf', true, true, 'navigation-footer', true, 'top', 'mono', '18']);
  assert.deepEqual(await run(`
    $('settings-open').click(); $('theme-open').click();
    pick('dog-breed', 'blacklab');
    const fits = () => document.querySelector('.settings-content').scrollWidth <= document.querySelector('.settings-content').clientWidth;
    const standardFits = fits();
    pick('dog-color-mode', 'breed');
    return [standardFits, fits(), [...$('breed-options').children].every(card => card.scrollWidth <= card.clientWidth)];
  `), [true, true, true], 'both companion modes fit a narrow dialog with larger text');
  await run(`localStorage.setItem('pi-desktop-dog-breed', 'unknown');
    localStorage.setItem('pi-desktop-dog-colors', 'unknown');
    localStorage.setItem('pi-desktop-accent', 'design');
    localStorage.setItem('pi-desktop-theme', 'blue');`);
  await load();
  assert.deepEqual(await run(`return [root.dataset.accent, localStorage.getItem('pi-desktop-accent'),
    document.querySelector('[name="desktop-accent"]:checked').value, testWindowAccent(), root.dataset.fontFamily, root.dataset.fontSize];`),
  ['purple', 'purple', 'purple', 'purple', 'mono', '18'], 'retired design color falls back to purple without changing fonts');
  await run(`localStorage.setItem('pi-desktop-font-family', 'system');`);
  await load();
  assert.deepEqual(await run(`return [root.dataset.fontFamily, $('font-family').value, localStorage.getItem('pi-desktop-font-family')];`),
  ['design', 'design', 'design'], 'retired system font alias falls back to design');
  assert.deepEqual(await run(`return [document.querySelector('[name="dog-breed"]:checked').value,
    document.querySelector('[name="dog-color-mode"]:checked').value, root.hasAttribute('data-dog-theme')];`), ['none', 'breed', false]);
  assert.deepEqual(errors, []);
  console.log('Obsidian-Glas: navigation, chat, actions, code, composer, quotas, migration, reload and zoom passed');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); }).finally(() => clearTimeout(deadline));
