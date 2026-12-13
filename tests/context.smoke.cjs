// Run with npm run test:context. The renderer uses test files and never edits a real AGENTS.md.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

const profile = mkdtempSync(join(tmpdir(), 'pi-desktop-context-editor-'));
app.setPath('userData', profile);
app.on('quit', () => {
  try { rmSync(profile, { recursive: true }); } catch { /* Chromium may still hold test files open. */ }
});
app.on('window-all-closed', () => { /* Keep the test runner alive between windows. */ });
const deadline = setTimeout(() => { console.error('Context editor test timed out'); app.exit(1); }, 20000);
const file = (id, name, scope) => ({ id, name, target: name, scope });
const globalFile = file('global', 'C:/layout-fixture/config/AGENTS.md', 'global');
const parentFile = file('parent', 'C:/layout-fixture/AGENTS.md', 'parent');
const projectFile = file('project', 'C:/layout-fixture/project/AGENTS.md', 'project');
const writes = [];
let list = [globalFile, parentFile], saveResult = 'cancelled', completeSave;
ipcMain.handle('test:context-list', () => ({ files: list, draft: null }));
ipcMain.handle('test:context-save', async (_event, id, revision, content) => {
  writes.push({ id, revision, content });
  if (saveResult === 'cancelled') return { cancelled: true };
  if (saveResult === 'failure') throw new Error('Datei wurde außerhalb der App geändert.');
  if (saveResult === 'pending') await new Promise(resolve => { completeSave = resolve; });
  return { revision: 'saved' };
});
const templateWrites = [];
let templateFixture = { id: 'fixture-template', name: 'Testvorlage', provider: 'offline', modelId: 'test', thinkingLevel: 'low', instructions: 'Vorlagen-Testtext', instructionsRevision: 'first' };
ipcMain.handle('test:agent-templates-list', () => [templateFixture]);
ipcMain.handle('test:agent-template-instructions', (_event, id, revision, instructions) => {
  templateWrites.push({ id, revision, instructions });
  templateFixture = { ...templateFixture, instructions, instructionsRevision: 'second' };
  return { id, templates: [templateFixture] };
});
ipcMain.handle('test:context-global-create', async (_event, content) => ({
  file: { id: 'global-new', name: 'C:/layout-fixture/config/AGENTS.md', target: 'C:/layout-fixture/config/AGENTS.md', scope: 'global' },
  revision: 'created', content
}));
ipcMain.handle('test:close-window', event => { BrowserWindow.fromWebContents(event.sender)?.close(); });

async function until(predicate) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail('Expected editor state did not appear');
}
async function openEditor() {
  const window = new BrowserWindow({ show: false, webPreferences: {
    preload: join(__dirname, 'context-fixture.cjs'),
    partition: 'context-smoke', sandbox: true, contextIsolation: true, backgroundThrottling: false
  } });
  const { webContents } = window;
  await window.loadFile(join(__dirname, '..', 'index.html'));
  const run = script => webContents.executeJavaScript(`(() => {
    const $ = id => document.getElementById(id);
    const edit = text => { $('context-content').value = text; $('context-content').dispatchEvent(new Event('input')); };
    const choose = id => { $('context-file').value = id; $('context-file').dispatchEvent(new Event('change')); };
    try { ${script} } catch (error) { return { __error: error.stack || String(error) }; }
  })()`, true).then(result => {
    if (result?.__error) throw new Error(result.__error);
    return result;
  });
  await until(() => run("return !$('context-open').disabled;"));
  await run("$('context-open').click();");
  await until(() => run("return $('context').open && $('context-file').options.length > 1 && !$('context-file').disabled;"));
  return { window, run };
}

app.whenReady().then(async () => {
  let editor = await openEditor();
  assert.deepEqual(await editor.run("return [$('context-file').value, $('context-content').disabled];"), ['', true], 'without a project file the editor starts empty');
  await editor.run("document.querySelector('[data-context-area=\"loaded\"]').click();");
  await until(() => editor.run("return document.querySelectorAll('#context-loaded-list button').length === 2;"));
  await editor.run("document.querySelectorAll('#context-loaded-list button')[1].click();");
  await until(() => editor.run("return $('context-content').disabled && $('context-scope').dataset.scope === 'parent';"));
  assert.match(await editor.run("return $('context-status').textContent;"), /Nur Anzeige/);
  await editor.run("document.querySelector('[data-context-area=\"global\"]').click();");
  await until(() => editor.run("return !$('context-content').disabled;"));
  assert.match(await editor.run("return $('context-scope').textContent;"), /alle Projekte/);
  await editor.run("edit('Nicht gespeicherter Testtext'); $('context-save').click();");
  await until(() => editor.run("return $('context-status').textContent === 'Speichern abgebrochen.';"));
  assert.equal(writes.length, 1);
  app.quit();
  await until(() => editor.run("return $('context-exit').open;"));
  editor.window.close();
  await editor.run("$('context-exit-cancel').click();");
  await until(() => editor.run("return !$('context-exit').open;"));
  assert.equal(await editor.run("return $('context-content').value;"), 'Nicht gespeicherter Testtext');
  editor.window.close();
  await until(() => editor.run("return $('context-exit').open;"));
  const discarded = new Promise(resolve => editor.window.once('closed', resolve));
  await editor.run("$('context-exit-discard').click();");
  await discarded;
  assert.equal(writes.length, 1, 'discard does not send another write');

  list = [globalFile, parentFile, projectFile];
  editor = await openEditor();
  assert.equal(await editor.run("return $('context-file').value;"), 'project');
  const changeArea = area => editor.run(`document.querySelector('[data-context-area="${area}"]').click();`);
  const answer = label => editor.run(`Array.from($('ask-actions').children).find(button => button.textContent === '${label}').click();`);
  await editor.run("edit('Verworfener Projekttext');");
  await changeArea('loaded');
  await answer('Abbrechen');
  assert.deepEqual(await editor.run("return [$('context-content').value, $('context-save').disabled];"), ['Verworfener Projekttext', false]);
  await changeArea('loaded');
  await answer('Verwerfen');
  await until(() => editor.run("return !$('context-loaded-area').hidden;"));
  assert.deepEqual(await editor.run("$('context-save').click(); return [$('context-content').value, $('context-save').disabled];"), ['', true]);
  assert.equal(writes.length, 1);
  await changeArea('templates');
  await until(() => editor.run("return $('context-template-text').value === 'Vorlagen-Testtext';"));
  assert.equal(await editor.run("return $('context-template-select').value;"), 'fixture-template');
  await editor.run("$('context-template-text').value = 'Verworfener Vorlagentext'; $('context-template-text').dispatchEvent(new Event('input'));");
  await changeArea('loaded');
  await answer('Verwerfen');
  await until(() => editor.run("return !$('context-loaded-area').hidden;"));
  await changeArea('templates');
  assert.deepEqual(await editor.run("return [$('context-template-text').value, $('context-save').disabled];"), ['Vorlagen-Testtext', true]);
  assert.equal(templateWrites.length, 0);
  await editor.run("$('context-template-text').value = 'Geänderter Vorlagentext'; $('context-template-text').dispatchEvent(new Event('input')); $('context-save').click();");
  await until(() => editor.run("return $('context-status').textContent === 'Vorlagenanweisung gespeichert.';"));
  assert.deepEqual(templateWrites.at(-1), { id: 'fixture-template', revision: 'first', instructions: 'Geänderter Vorlagentext' });
  await editor.run("document.querySelector('[data-context-area=\"project\"]').click();");
  await until(() => editor.run("return !$('context-content').disabled && $('context-scope').dataset.scope === 'project';"));
  assert.deepEqual(await editor.run(`
    $('context-preview-mode').click();
    const preview = $('context-preview');
    return [preview.querySelectorAll('input').length, Array.from(preview.querySelectorAll('li'), item => item.textContent.trim())];
  `), [0, ['☑ Fertig', '☐ Offen']], 'checklists render as read-only markers without introducing inputs');
  await editor.run(`
    $('context-edit-mode').click();
    $('font-size').value = '18'; $('font-size').dispatchEvent(new Event('input'));
  `);
  assert.deepEqual(await editor.run(`return [getComputedStyle($('context-content')).fontSize,
    getComputedStyle($('context-highlight')).fontSize, getComputedStyle($('context-content')).fontFamily.includes('Consolas')];`),
  ['17px', '17px', true], 'the instruction editor scales without losing overlay alignment');
  saveResult = 'failure';
  await editor.run("$('context-edit-mode').click(); edit('Bei Konflikt behalten');");
  editor.window.close();
  await until(() => editor.run("return $('context-exit').open;"));
  await editor.run("$('context-exit-save').click();");
  await until(() => editor.run("return $('context-status').textContent.includes('außerhalb der App geändert');"));
  assert.equal(await editor.run("return $('context-content').value;"), 'Bei Konflikt behalten');
  saveResult = 'success';
  editor.window.close();
  await until(() => editor.run("return $('context-exit').open;"));
  const savedAndClosed = new Promise(resolve => editor.window.once('closed', resolve));
  await editor.run("$('context-exit-save').click();");
  await savedAndClosed;
  assert.deepEqual(writes.at(-1), { id: 'project', revision: 'original', content: 'Bei Konflikt behalten' });

  editor = await openEditor();
  saveResult = 'pending';
  await editor.run("edit('Laufende Speicherung'); $('context-save').click();");
  await until(() => Boolean(completeSave));
  editor.window.close();
  assert.equal(await editor.run("return $('context-exit').open;"), false, 'closing waits for an ongoing save');
  const closedAfterPending = new Promise(resolve => editor.window.once('closed', resolve));
  completeSave();
  await closedAfterPending;
  assert.equal(writes.filter(write => write.content === 'Laufende Speicherung').length, 1);

  editor = await openEditor();
  const cleanClose = new Promise(resolve => editor.window.once('closed', resolve));
  editor.window.close();
  await cleanClose;
  console.log('Context editor smoke test passed');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); }).finally(() => clearTimeout(deadline));
