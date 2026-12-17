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
    const choose = (key, value) => document.querySelector('input[name="desktop-' + key + '"][value="' + value + '"]').click();
    const visible = node => Boolean(node.getClientRects().length);
    ${script}
  })()`);
  async function load() {
    await window.loadFile(join(__dirname, '..', 'index.html'));
    await run(`while (!document.querySelector('.chat-row') || $('git-branch').hidden) await new Promise(requestAnimationFrame);`);
  }
  await load();
  assert.deepEqual(await run(`
    const previous = [root.dataset.design, visible($('appearance-toggle'))];
    $('draft').value = 'Testentwurf';
    choose('accent', 'green'); choose('design', 'obsidian');
    return [...previous, root.dataset.design, root.dataset.accent, $('theme-current').textContent,
      $('navigation-toggle').parentElement.className, $('title').textContent, $('title').title.includes('layout-fixture'),
      getComputedStyle(document.querySelector('.brand .logo')).backgroundImage.includes('obsidian-logo.svg'),
      $('git-branch').textContent, visible($('appearance-toggle')), $('draft').value];
  `), ['standard', false, 'obsidian', 'green', 'Obsidian-Glas · Grün', 'brand', 'main / Testchat 0', true,
    true, 'feature/demo', true, 'Testentwurf']);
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
    $('git-branch').click();
    const result = [visible($('workspace')), $('workspace-title').textContent];
    $('workspace-close').click();
    return result;
  `), [true, 'Git-Änderungen']);
  assert.deepEqual(await run(`
    $('appearance-toggle').click();
    return [root.dataset.appearance, document.querySelector('[name="appearance"]:checked').value,
      localStorage.getItem('pi-desktop-appearance'), visible(document.querySelector('#appearance-toggle .moon'))];
  `), ['light', 'light', 'light', true]);
  await load();
  assert.deepEqual(await run(`return [root.dataset.design, root.dataset.accent, root.dataset.appearance,
    $('projects').contains($('open')), visible($('navigation-toggle')), visible($('git-branch'))];`),
  ['obsidian', 'green', 'light', true, true, true]);
  await run(`$('appearance-toggle').click();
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
    choose('design', 'standard');
    $('navigation-toggle').click();
    return [Math.round(bounds.width), controlsFit, visible($('open')), $('open').parentElement.id,
      $('context-open').parentElement.id, visible($('appearance-toggle')), visible(document.querySelector('.chat-preview')),
      $('navigation-toggle').parentElement.className, root.dataset.fontFamily, root.dataset.fontSize];
  `), [178, true, true, 'navigation', 'navigation', false, true, 'top', 'mono', '18']);
  assert.deepEqual(errors, []);
  console.log('Obsidian-Glas: selection, sidebar, menu, appearance, reload and narrow layout passed');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); }).finally(() => clearTimeout(deadline));
