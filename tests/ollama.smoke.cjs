// Real Electron + Pi RPC, synthetic Ollama metadata. No inference requests.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { baseUrl } = require('../main/ollama.cjs');
const { registration } = require('../main/ollama-config.cjs');

const first = 'fixture:32k', second = 'fixture:4k', cloud = 'example:cloud';
if (!process.versions.electron) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-ollama-ui-')));
  try {
    for (const phase of ['activate', 'restart']) {
      const proc = spawnSync(require('electron'), [__filename, root, phase], { stdio: 'inherit', timeout: 60000 });
      if (proc.error) throw proc.error;
      assert.equal(proc.status, 0, phase);
    }
  } finally { fs.rmSync(root, { force: true, recursive: true, maxRetries: 5 }); }
} else {
  const { app, BrowserWindow, dialog } = require('electron');
  const [, , root, phase] = process.argv;
  const profile = path.join(root, 'profile'), config = path.join(root, 'config');
  for (const dir of [profile, config]) fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', profile);
  Object.assign(process.env, { PI_CODING_AGENT_DIR: config, PI_OFFLINE: '1', PI_SKIP_VERSION_CHECK: '1' });
  const modelsPath = path.join(config, 'models.json');
  if (phase === 'activate') {
    const { model } = registration({ id: first, context: 32768, text: true, thinking: true, images: true });
    const provider = { baseUrl, api: 'openai-completions', apiKey: 'fixture', models: [model, { id: cloud }] };
    fs.writeFileSync(modelsPath, JSON.stringify({ providers: { ollama: provider } }));
    fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ defaultProvider: 'ollama', defaultModel: first }));
  }
  let online = true, removed = false, confirmations = 0;
  dialog.showMessageBox = async (_window, options) => {
    assert.ok(options.message.includes(second) && options.detail.includes('settings.json'));
    confirmations++;
    return { response: 1 };
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('http://127.0.0.1:11434/')) return originalFetch(url, options);
    if (!online) throw new TypeError('offline');
    const endpoint = new URL(url).pathname;
    if (endpoint === '/api/version') return Response.json({ version: '0.40.23' });
    if (endpoint === '/api/tags') return Response.json({ models: [first, ...removed ? [] : [second], cloud].map(name => ({ name, size: 3450000000 })) });
    if (endpoint === '/api/ps') return Response.json({ models: [] });
    assert.equal(endpoint, '/api/show');
    const { model } = JSON.parse(options.body);
    assert.ok([`${first}:local`, `${second}:local`].includes(model));
    return Response.json({ serving_context_length: model === `${first}:local` ? 32768 : 4096,
      capabilities: model === `${first}:local` ? ['completion', 'tools', 'vision', 'thinking'] : ['completion'] });
  };
  async function until(check, label) {
    for (let i = 0; i < 250; i++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    assert.fail(label);
  }
  async function verify() {
    require('../main.cjs');
    await until(() => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()), 'window');
    const win = BrowserWindow.getAllWindows()[0];
    const run = script => win.webContents.executeJavaScript(`(async () => {
      const $ = id => document.getElementById(id);
      const card = id => Array.from($('local-models-list').querySelectorAll('button')).find(node => node.dataset.modelId === id);
      ${script}
    })()`, true);
    const wait = condition => until(() => run(`return ${condition};`), condition);
    await wait("!$('new').disabled && currentModel?.id === 'fixture:32k'");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, 'subagent-models.json'))).allowed, []);
    await run(`$('draft').value = 'Entwurf'; $('draft').dispatchEvent(new Event('input')); $('settings-open').click(); $('local-open').click();`);
    await wait(`!$('local-panel').hidden && card('${first}')?.textContent === 'Aktiv'`);
    assert.equal(await run(`return $('local-models-list').children.length === 2 && !card('${cloud}') && $('local-models-version').textContent.includes('0.40.23');`), true);
    assert.equal(await run(`return models.some(item => item.id === '${cloud}' && item.name.includes('Cloud'));`), true);
    await run(`card('${second}').click(); card('${second}').click();`);
    await wait(`card('${second}')?.textContent === 'Aktiv' && !$('local-refresh').disabled`);
    assert.equal(confirmations, phase === 'activate' ? 1 : 0);
    assert.deepEqual(await run(`return [currentModel.id, $('draft').value, activeThinking.levels, models.filter(item => item.id === '${second}').length];`), [second, 'Entwurf', ['off'], 1]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profile, 'subagent-models.json'))).allowed, []);
    await run(`await switchModel(models.findIndex(m => m.id === '${cloud}'));`);
    assert.equal(await run('return currentModel.id;'), cloud);
    removed = true;
    await run(`card('${second}').click();`);
    await wait(`$('local-models-status').textContent.includes('nicht mehr installiert')`);
    assert.equal(await run('return currentModel.id;'), cloud);
    online = false;
    await run(`$('local-refresh').click();`);
    await wait(`$('local-models-status').textContent.includes('nicht erreichbar') && !$('local-models-list').childElementCount`);
    online = true;
    await run(`$('local-refresh').click();`);
    await wait(`card('${first}') && !$('local-refresh').disabled`);
    await run(`card('${first}').click();`);
    await wait(`card('${first}')?.textContent === 'Aktiv'`);
    console.log(`Ollama ${phase}: OK`);
    app.quit();
  }
  verify().catch(error => { console.error(error); app.exit(1); });
}
