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
  function seed(cwd, title, response, timestamp, general = false) {
    const identity = projectIdentityFor(profile, cwd, { general });
    const journal = manager.create(cwd, path.join(profile, 'sessions', identity.sessionKey));
    journal.appendMessage({ role: 'user', content: [{ type: 'text', text: 'General fixture prompt' }], timestamp });
    journal.appendMessage({ role: 'assistant', content: [{ type: 'text', text: response }], provider: 'offline', model: 'test', api: 'openai-completions',
      timestamp: timestamp + 1, stopReason: 'stop', usage });
    journal.appendSessionInfo(title);
    fs.utimesSync(journal.getSessionFile(), timestamp / 1000, timestamp / 1000);
    return { file: journal.getSessionFile(), id: journal.getSessionId(), identity };
  }
  const time = 1700400000000;
  seed(active, 'Offener Testchat', 'Aktiver Projektfund', time);
  const result = seed(inactive, 'Zielchat', `${'Vorspann '.repeat(60)}Späte Volltextstelle`, time + 1000);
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
  await until('Source project did not open', () => run("return $('title').textContent.endsWith(' / Offener Testchat') && !$('new').disabled;"));
  assert.equal((await lookup('allgemeiner suchtext')).hits[0].projectLabel, 'Allgemein');
  assert.equal((await lookup('Unsichtbares Suchwort')).hits.length, 0);
  await run("if ($('navigation').hidden) $('navigation-toggle').click(); search('Anderer Treffer'); search('späte volltextstelle');");
  await until('Cross-project excerpt did not appear', () => run("return !$('chat-search-results').hidden && $('chat-search-list').textContent.includes('Späte Volltextstelle');"));
  assert.deepEqual(await run("return [$('chat-search-list').childElementCount, $('chat-search-list').textContent.includes('beta'), $('projects').hidden];"), [1, true, true]);
  const original = fs.readFileSync(result.file, 'utf8');
  await run("$('chat-search-list').querySelector('button').click();");
  await until('Result did not open the exact older chat', () => run("return $('title').textContent === 'beta / Zielchat' && !$('new').disabled && $('chat').textContent.includes('Späte Volltextstelle');"));
  const read = fs.readFileSync(result.file, 'utf8');
  assert.ok(read.startsWith(original), 'search reads only; opening may append native Pi entries');
  await setQuery('');
  await run(`document.querySelectorAll('.project-open-button').forEach(button => { if (button.title === ${JSON.stringify(active)}) button.click(); });`);
  await until('Could not return to the source project', () => run("return $('title').textContent.endsWith(' / Offener Testchat') && !$('new').disabled;"));
  fs.unlinkSync(result.file);
  await setQuery('späte volltextstelle');
  await until('Deleted chat still appeared in search', () => run("return $('chat-search-list').childElementCount === 0 && $('chat-search-status').textContent.startsWith('Keine passenden Chats.');"));
  await setQuery('');
  assert.equal(await run("return $('chat-search-results').hidden && !$('projects').hidden;"), true);
  console.log('Global search found and opened a late hit in another project and excluded deleted and unlisted chats');
  app.quit();
}
verify().catch(error => { console.error(error); app.exit(1); });
