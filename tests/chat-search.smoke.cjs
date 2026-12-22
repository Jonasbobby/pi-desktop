// Real Electron/IPC search over isolated managed-Pi chat stores, with no model requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { chatManager } = require('../chat-sessions.cjs');
const { projectIdentityFor } = require('../main/project-identity.cjs');
const { managedPi } = require('../rpc.cjs');

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-chat-search-')));
const profile = path.join(root, 'profile'), config = path.join(root, 'config');
const active = path.join(root, 'alpha'), inactive = path.join(root, 'beta'), removed = path.join(root, 'removed');
for (const directory of [profile, config, active, inactive, removed]) fs.mkdirSync(directory);
const generalCwd = path.join(profile, 'general-workspace');
fs.mkdirSync(generalCwd);
app.setPath('userData', profile);
process.env.PI_CODING_AGENT_DIR = config;
process.env.PI_OFFLINE = '1';
process.env.PI_SKIP_VERSION_CHECK = '1';
const timeout = setTimeout(() => { console.error('Chat search smoke timed out'); app.exit(1); }, 45000);
app.on('quit', () => {
  clearTimeout(timeout);
  try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Chromium can still hold temporary profile files open. */ }
});
async function until(label, check) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(label);
}

async function verify() {
  const manager = await chatManager(managedPi(path.resolve(__dirname, '../..')).packageDir);
  const generalKey = 'pi-desktop:general';
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
  function seed(cwd, title, response, timestamp, general = false, long = false) {
    const identity = projectIdentityFor(profile, cwd, { general });
    const journal = manager.create(cwd, path.join(profile, 'sessions', identity.sessionKey));
    let offset = 0;
    const user = text => journal.appendMessage({ role: 'user', content: [{ type: 'text', text }], timestamp: timestamp + offset++ });
    const assistant = text => journal.appendMessage({ role: 'assistant', content: [{ type: 'text', text }], provider: 'offline', model: 'test', api: 'openai-completions',
      timestamp: timestamp + offset++, stopReason: 'stop', usage });
    user('General fixture prompt');
    if (long) {
      assistant(response);
      for (let i = 0; i < 600; i++) user(`Nachricht vor dem Treffer ${i}`);
      user('Anker vor dem späten Treffer');
    }
    const entryId = assistant(response);
    if (long) for (let i = 0; i < 40; i++) user(`Nachricht nach dem Treffer ${i}`);
    journal.appendSessionInfo(title);
    fs.utimesSync(journal.getSessionFile(), timestamp / 1000, timestamp / 1000);
    return { file: journal.getSessionFile(), id: journal.getSessionId(), entryId, identity };
  }
  const time = 1700400000000;
  seed(active, 'Offener Testchat', 'Aktiver Projektfund', time);
  const result = seed(inactive, 'Zielchat', `${'Vorspann '.repeat(60)}**Späte Volltextstelle**`, time + 1000, false, true);
  seed(inactive, 'Neuerer Chat', 'Anderer Treffer', time + 2000);
  seed(generalCwd, 'Allgemeiner Titel', 'Allgemeiner Suchtext', time, true);
  seed(removed, 'Nicht gelistet', 'Unsichtbares Suchwort', time);
  fs.writeFileSync(path.join(profile, 'projects.json'), JSON.stringify([active, inactive, generalKey]));
  require('../main.cjs');
  await until('Desktop did not load', () => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()));
  const win = BrowserWindow.getAllWindows()[0];
  const run = script => win.webContents.executeJavaScript(`(() => {
    const $ = id => document.getElementById(id);
    const search = query => { $('chat-search').value = query; $('chat-search').dispatchEvent(new Event('input')); };
    ${script}
  })()`, true);
  const setQuery = query => run(`search(${JSON.stringify(query)});`);
  const lookup = query => run(`return window.pi['chat-search'](${JSON.stringify(query)});`);
  const selectHit = () => run("$('chat-search-list').querySelector('button').click();");
  const returnToSource = async () => {
    await setQuery('');
    await run(`document.querySelectorAll('.project-open-button').forEach(button => { if (button.title === ${JSON.stringify(active)}) button.click(); });`);
    await until('Could not return to the source project', () => run("return $('title').textContent.endsWith(' / Offener Testchat') && !$('new').disabled;"));
  };
  const waitForHit = () => until('Cross-project excerpt did not appear', () => run("return !$('chat-search-results').hidden && $('chat-search-list').textContent.includes('Späte Volltextstelle');"));
  await until('Source project did not open', () => run("return $('title').textContent.endsWith(' / Offener Testchat') && !$('new').disabled;"));
  assert.equal((await lookup('allgemeiner suchtext')).hits[0].projectLabel, 'Allgemein');
  assert.equal((await lookup('Unsichtbares Suchwort')).hits.length, 0);
  await run("if ($('navigation').hidden) $('navigation-toggle').click(); search('Anderer Treffer'); search('späte volltextstelle');");
  await waitForHit();
  assert.deepEqual(await run("return [$('chat-search-list').childElementCount, $('chat-search-list').textContent.includes('beta'), $('projects').hidden, $('chat-search-list').querySelector('mark').textContent];"), [1, true, true, 'Späte Volltextstelle']);
  const original = fs.readFileSync(result.file, 'utf8');
  await selectHit();
  await until('Result did not open the exact older chat', () => run("return $('title').textContent === 'beta / Zielchat' && !$('new').disabled && $('chat').textContent.includes('Späte Volltextstelle');"));
  assert.deepEqual(await run(`
    const target = document.querySelector('.search-jump-target'), range = [...CSS.highlights.get('chat-search-jump')][0];
    const rect = range?.getBoundingClientRect(), viewport = $('scroll').getBoundingClientRect();
    return [target?.previousElementSibling?.querySelector('.text')?.textContent, range?.toString(), Boolean(rect && rect.top < viewport.bottom && rect.bottom > viewport.top), $('chat').children.length >= 600];
  `), ['Anker vor dem späten Treffer', 'Späte Volltextstelle', true, true]);
  const read = fs.readFileSync(result.file, 'utf8');
  assert.ok(read.startsWith(original), 'search reads only; opening may append native Pi entries');
  await returnToSource();
  assert.equal(await run("return CSS.highlights.get('chat-search-jump').size;"), 0);
  await setQuery('späte volltextstelle');
  await waitForHit();
  // Revisiting a cached chat restores instantaneously; clear the DOM cache to exercise cold batch interruption.
  await run('chatDomCache.clear();');
  const startedBatch = run(`return new Promise(resolve => {
    const check = () => { if ($('chat').getAttribute('aria-busy') === 'true') { observer.disconnect(); clearTimeout(deadline); resolve(true); } };
    const observer = new MutationObserver(check);
    observer.observe($('chat'), { attributes: true, attributeFilter: ['aria-busy'] });
    const deadline = setTimeout(() => { observer.disconnect(); resolve(false); }, 8000);
    check();
  });`);
  await selectHit();
  assert.equal(await startedBatch, true, 'the large target chat renders in batches');
  app.emit('second-instance', {}, [`--project=${active}`]);
  await until('An interrupted target did not return to the source chat', () => run("return $('title').textContent === 'alpha / Offener Testchat' && !$('new').disabled;"));
  assert.equal(await run("return CSS.highlights.get('chat-search-jump').size;"), 0);
  await setQuery('späte volltextstelle');
  await waitForHit();
  // Retain the same native entry and an identical earlier message, but change the clicked match on disk.
  const changed = read.trimEnd().split('\n').map(line => {
    const entry = JSON.parse(line);
    if (entry.id !== result.entryId) return line;
    entry.message.content = [{ type: 'text', text: 'Dieser Text wurde geändert' }];
    return JSON.stringify(entry);
  }).join('\n') + '\n';
  fs.writeFileSync(result.file, changed);
  await selectHit();
  await until('Stale hit did not open with a missing-match notice', () => run("return $('title').textContent === 'beta / Zielchat' && !$('search-jump-status').hidden && $('search-jump-status').textContent.includes('Fundstelle ist') && !$('new').disabled;"));
  assert.equal(await run("return Boolean(document.querySelector('.search-jump-target'));"), false, 'must not jump to the earlier identical text');
  await returnToSource();
  fs.unlinkSync(result.file);
  await setQuery('späte volltextstelle');
  await until('Deleted chat still appeared in search', () => run("return $('chat-search-list').childElementCount === 0 && $('chat-search-status').textContent.startsWith('Keine passenden Chats.');"));
  await setQuery('');
  assert.equal(await run("return $('chat-search-results').hidden && !$('projects').hidden;"), true);
  console.log('Global search jumped to the exact late duplicate in a long chat; changed, deleted and unlisted entries were handled');
  app.quit();
}
verify().catch(error => { console.error(error); app.exit(1); });
