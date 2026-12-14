// Exercise the composer with synthetic clipboard data, without touching the system clipboard.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

const profile = mkdtempSync(join(tmpdir(), 'pi-desktop-paste-'));
app.setPath('userData', profile);
app.on('quit', () => {
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }); } catch { /* Chromium can still hold temporary profile files open. */ }
});
const deadline = setTimeout(() => { console.error('Paste attachment smoke timed out'); app.exit(1); }, 25000);

async function verify() {
  const win = new BrowserWindow({ show: false, webPreferences: {
    preload: join(__dirname, 'responsive-fixture.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false,
  } });
  await win.loadFile(join(__dirname, '..', 'index.html'));
  const run = script => win.webContents.executeJavaScript(`(() => {
    const $ = id => document.getElementById(id);
    const input = text => { $('draft').value = text; $('draft').dispatchEvent(new Event('input')); };
    const paste = text => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      return !$('draft').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    };
    ${script}
  })()`, true);
  async function until(label, script) {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await run(script)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(label);
  }
  await until('Chat did not become ready', "return !$('new').disabled;");
  assert.deepEqual(await run("return [paste('kurz'), $('paste-text').open];"), [false, false], 'short paste keeps Chromium’s default behavior');

  const text = '  const ä = "Text";\r\n\r\n'.repeat(250);
  const payload = JSON.stringify(text);
  assert.deepEqual(await run(`
    input('vor ALT nach'); $('draft').setSelectionRange(4, 7);
    return [paste(${payload}), $('paste-text').open, $('draft').value];
  `), [true, true, 'vor ALT nach']);
  await run("$('paste-text').dispatchEvent(new Event('cancel', { cancelable: true }));");
  assert.deepEqual(await run("return [$('paste-text').open, $('draft').value, $('draft').selectionStart, $('draft').selectionEnd, $('attachments').childElementCount];"),
    [false, 'vor ALT nach', 4, 7, 0], 'cancelling preserves the draft and selection');

  await run(`paste(${payload}); $('paste-text-inline').click();`);
  assert.equal(await run("return $('draft').value;"), `vor ${text.replace(/\r\n/g, '\n')} nach`, 'inline paste replaces the selected range without truncation');

  await run(`input('Entwurf'); paste(${payload}); $('paste-text-attach').click();`);
  assert.deepEqual(await run("return [$('draft').value, $('attachments').textContent.includes('Eingefügter Text.txt')];"), ['Entwurf', true]);
  await run("$('attachments').querySelector('.attachment-remove').click();");
  assert.deepEqual(await run("return [$('draft').value, $('attachments').childElementCount];"), ['Entwurf', 0]);

  assert.deepEqual(await run(`
    paste('ä'.repeat(66000));
    return [$('paste-text').open, $('paste-text-attach').disabled, $('paste-text-inline').disabled, $('paste-text-limit').textContent.includes('128 KiB')];
  `), [true, true, false, true], 'the attachment limit is measured in UTF-8 bytes');
  await run("$('paste-text-cancel').click();");
  assert.deepEqual(await run(`
    return [paste('x'.repeat(200001)), $('paste-text').open, $('draft').value, $('attachment-error').textContent.includes('nicht vollständig')];
  `), [true, false, 'Entwurf', true], 'a paste exceeding both limits is not cut off');

  assert.deepEqual(await run(`
    for (let i = 0; i < 3; i++) { paste('x'.repeat(128 * 1024)); $('paste-text-attach').click(); }
    paste(${payload});
    return [Array.from($('attachments').querySelectorAll('.attachment-name'), node => node.textContent),
      $('paste-text-attach').disabled, $('paste-text-limit').textContent.includes('384 KiB')];
  `), [['Eingefügter Text.txt', 'Eingefügter Text 2.txt', 'Eingefügter Text 3.txt'], true, true], 'existing text attachments count toward the total');
  await run("$('paste-text-cancel').click(); while ($('attachments').querySelector('.attachment-remove')) $('attachments').querySelector('.attachment-remove').click();");

  await run(`paste(${payload}); testDraftState('other', 'paste-sibling');`);
  await until('Chat switch left the paste dialog open', "return !$('paste-text').open && !$('new').disabled;");
  assert.equal(await run("return $('attachments').childElementCount;"), 0);
  await run(`input('Bitte prüfen'); paste(${payload}); $('paste-text-attach').click(); $('send').click();`);
  await until('The pasted attachment was not submitted', 'return testPromptCalls().length === 1;');
  assert.deepEqual(await run('return testPromptCalls()[0];'), ['Bitte prüfen', undefined, [], [
    { kind: 'file', name: 'Eingefügter Text.txt', text },
  ]], 'only the explicit attachment choice sends the original text');
  await until('The submitted draft or attachment did not clear', "return !$('draft').value && $('attachments').childElementCount === 0;");
  console.log('Paste attachment smoke passed: inline, cancel, attachment, size limits and chat switch');
  app.quit();
}
app.whenReady().then(verify).catch(error => { console.error(error); app.exit(1); }).finally(() => clearTimeout(deadline));
