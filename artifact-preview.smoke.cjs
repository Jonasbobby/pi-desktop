// Run from the desktop repo: .\node_modules\.bin\electron.cmd .\artifact-preview.smoke.cjs
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false
  } });
  const { webContents } = window;
  const requests = [];
  webContents.session.webRequest.onBeforeRequest((request, done) => {
    if (request.url.includes('artifact-preview.invalid')) {
      requests.push(request.url);
      return done({ cancel: true });
    }
    done({});
  });

  const hostCsp = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; frame-src about:; base-uri 'none'; form-action 'none'; object-src 'none'";
  await window.loadURL('data:text/html,' + encodeURIComponent(`<!doctype html>
<meta http-equiv="Content-Security-Policy" content="${hostCsp}"><title>Preview smoke test</title>`));
  const helper = readFileSync(join(__dirname, 'artifact-preview.js'), 'utf8');
  const source = `<!doctype html><html><head>
<meta http-equiv="refresh" content="0;url=https://artifact-preview.invalid/refresh">
<link rel="stylesheet" href="https://artifact-preview.invalid/style">
</head><body>
<details><summary>More</summary><p>Details</p></details>
<button type="submit" onclick="window.ran = true" popovertarget="panel">Open</button>
<section id="panel" popover><p>Panel</p></section>
<a href="https://artifact-preview.invalid/link" target="_blank" download>Link label</a>
<img src="https://artifact-preview.invalid/image">
<form action="https://artifact-preview.invalid/form"><input autofocus><button>Send</button></form>
<label for="demo">Demo</label><input id="demo" type="checkbox"><input type="file"><textarea>Example</textarea>
<iframe src="https://artifact-preview.invalid/frame"></iframe>
<svg onload="window.ran = true"></svg><script>window.ran = true;</script>
<p>&lt;img src=x&gt;</p>
</body></html>`;
  const host = await webContents.executeJavaScript(`${helper}
    new Promise((resolve, reject) => {
      const frame = createArtifactPreview(${JSON.stringify(source)});
      const detached = !frame.isConnected;
      const timeout = setTimeout(() => reject(new Error('Preview did not load')), 5000);
      frame.onload = () => {
        clearTimeout(timeout);
        resolve({ detached, sandbox: frame.getAttribute('sandbox'), opaque: frame.contentDocument === null });
      };
      document.body.append(frame);
    });`);
  assert.deepEqual(host, { detached: true, sandbox: '', opaque: true });
  const preview = webContents.mainFrame.frames.find(frame => frame.url === 'about:srcdoc');
  assert.ok(preview, 'expected a loaded srcdoc frame under the host CSP');
  // Inspect the document through DevTools, not through JavaScript in the sandbox.
  const debug = webContents.debugger;
  debug.attach('1.3');
  const send = (method, args) => debug.sendCommand(method, args);
  const { targetInfos } = await send('Target.getTargets');
  const target = targetInfos.find(item => item.type === 'iframe' && item.url === 'about:srcdoc');
  assert.ok(target, 'preview has an isolated frame target');
  const { sessionId } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
  const child = (method, args) => debug.sendCommand(method, args, sessionId);
  const { root: document } = await child('DOM.getDocument', { depth: -1 });
  const query = async selector => (await child('DOM.querySelector', { nodeId: document.nodeId, selector })).nodeId;
  assert.equal(await query('a, script, [onclick], [href], [src], iframe, img, form, input[type="file"], svg, link, meta[http-equiv="refresh"]'), 0);
  assert.ok(await query('input[type="checkbox"], textarea'));
  assert.ok(await query('button[type="button"][popovertarget="panel"]'));
  assert.equal(await query('details[open]'), 0);
  // DevTools can drive native controls even though page scripts are disabled.
  const activation = await child('Runtime.evaluate', { expression: `(() => {
    document.querySelector('summary').click();
    const button = document.querySelector('button');
    button.click();
    document.querySelector('label').click();
    return [document.querySelector('details').open, document.querySelector('#panel').matches(':popover-open'), document.querySelector('#demo').checked];
  })()`, returnByValue: true });
  assert.deepEqual(activation.result.value, [true, true, true], 'native controls respond to direct activation');
  debug.detach();
  assert.deepEqual(requests, []);
  console.log('Artifact preview smoke test passed');
  app.exit(0);
}).catch(error => {
  console.error(error);
  app.exit(1);
});
