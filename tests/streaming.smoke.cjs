// Run with npm run test:streaming. All text and tool output is synthetic.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

const profile = mkdtempSync(join(tmpdir(), 'pi-desktop-streaming-'));
app.setPath('userData', profile);
app.on('quit', () => {
  try { rmSync(profile, { recursive: true }); } catch { /* Chromium may still hold test files open. */ }
});
const deadline = setTimeout(() => { console.error('Streaming test timed out'); app.exit(1); }, 25000);

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: {
    preload: join(__dirname, 'responsive-fixture.cjs'),
    partition: 'streaming-smoke', sandbox: true, contextIsolation: true, backgroundThrottling: false
  } });
  const { webContents } = window;
  const pageErrors = [];
  webContents.on('console-message', ({ level, message }) => { if (level === 'error') pageErrors.push(message); });
  await window.loadFile(join(__dirname, '..', 'index.html'));
  const run = script => webContents.executeJavaScript(`(() => {
    const transcript = document.getElementById('chat');
    const reply = () => transcript.lastElementChild.querySelector('.text');
    const delta = text => {
      window.fixtureSource = (window.fixtureSource || '') + text;
      emitTestEvent({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: text } });
    };
    const finish = () => emitTestEvent({ type: 'message_end', message: { role: 'assistant', timestamp: 1700100000000, content: window.fixtureSource } });
    const tool = id => transcript.querySelector('[data-chat-anchor="tool:' + id + '"]');
    const toolUpdate = (id, text) => emitTestEvent({ type: 'tool_execution_update', toolCallId: id,
      toolName: 'Fixture', partialResult: { content: [{ type: 'text', text }] } });
    ${script}
  })()`, true);
  async function until(script, label) {
    for (let attempt = 0; attempt < 150; attempt++) {
      if (await run(script)) return;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail(label);
  }
  await until("return document.querySelectorAll('.chat-row').length > 0;", 'renderer did not initialize');
  await run(`
    window.fixtureHistoryNode = transcript.firstElementChild;
    window.fixtureTokens = 0; window.fixtureLexes = 0;
    const parse = md.parser.bind(md), lex = md.lexer.bind(md);
    md.parser = tokens => { window.fixtureTokens += tokens.length; return parse(tokens); };
    md.lexer = text => { window.fixtureLexes++; return lex(text); };
    const paragraphs = Array.from({ length: 120 }, (_, i) => 'Absatz ' + i + ': **fertiger Text**.').join('\\n\\n');
    delta(paragraphs + '\\n\\nVerweis [Doku][manual].\\n\\n- [x] Fertig\\n- [ ] Offen\\n\\n| A | B |\\n|---|---|\\n| 1 | 2 |\\n\\nNoch offen');
  `);
  await until("return reply().textContent.includes('Noch offen');", 'initial stream was not rendered');
  await run(`
    window.fixtureFirstParagraph = reply().firstElementChild;
    window.fixtureBefore = { tokens: window.fixtureTokens, lexes: window.fixtureLexes };
    delta(' und'); delta(' etwas'); delta(' weiter');
  `);
  await until("return reply().lastElementChild.textContent === 'Noch offen und etwas weiter';", 'new tail text was not rendered');
  assert.deepEqual(await run(`return [reply().firstElementChild === window.fixtureFirstParagraph,
    transcript.firstElementChild === window.fixtureHistoryNode,
    window.fixtureTokens - window.fixtureBefore.tokens, window.fixtureLexes - window.fixtureBefore.lexes];`),
  [true, true, 1, 1], 'three deltas coalesce and only one of more than 120 tokens is rendered');

  await run(`
    document.getSelection().selectAllChildren(reply().lastElementChild);
    window.fixtureBeforeLex = window.fixtureLexes;
    delta(' bei Auswahl');
  `);
  await until('return window.fixtureLexes > window.fixtureBeforeLex;', 'selection test did not reach a frame');
  assert.deepEqual(await run("return [document.getSelection().toString(), reply().lastElementChild.textContent];"),
    ['Noch offen und etwas weiter', 'Noch offen und etwas weiter']);
  await run('document.getSelection().removeAllRanges();');
  await until("return reply().lastElementChild.textContent.endsWith('bei Auswahl');", 'deferred update was not rendered after deselecting');
  await run(`delta('\\n\\n[manual]: https://example.invalid/');`);
  await until("return reply().querySelector('a')?.href === 'https://example.invalid/';", 'late reference did not update earlier Markdown');

  await run(`
    window.fixtureParagraphAfterLink = reply().firstElementChild;
    delta('\\n\\n\x60\x60\x60js\\n' + 'const fixture = "<raw>";\\n'.repeat(850));
  `);
  await until("return Boolean(reply().querySelector('pre > code'));", 'live code block did not appear');
  await run(`
    window.fixtureCode = reply().querySelector('pre > code');
    window.fixtureCodeText = window.fixtureCode.firstChild;
    window.fixtureBeforeCodeTokens = window.fixtureTokens;
    delta('const tail = 42;');
  `);
  await until("return reply().querySelector('pre > code').textContent.endsWith('const tail = 42;');", 'code growth did not appear');
  assert.deepEqual(await run(`return [reply().querySelector('pre > code') === window.fixtureCode,
    window.fixtureCode.firstChild === window.fixtureCodeText, window.fixtureTokens - window.fixtureBeforeCodeTokens];`), [true, true, 0]);
  await run(`reply().querySelector('.code-copy-button').click();`);
  assert.equal(await run('return testCopiedCode().at(-1).endsWith("const tail = 42;");'), true);
  await run(`delta('\\n\x60\x60\x60\\n\\n\x60\x60\x60pi-preview\\n<button>Test</button>\\n\x60\x60\x60');`);
  await until("return reply().querySelectorAll('pre > code').length === 2;", 'preview source did not stream');
  assert.equal(await run("return reply().querySelector('.artifact-preview-toggle') === null;"), true);
  await run(`document.getSelection().selectAllChildren(window.fixtureCode); finish();`);
  assert.equal(await run(`return document.getSelection().toString().endsWith('const tail = 42;');`), true);
  await run('document.getSelection().removeAllRanges();');
  await until("return Boolean(reply().querySelector('.hljs-keyword') && reply().querySelector('.artifact-preview-toggle'));", 'final code decoration was not deferred until deselection');
  assert.deepEqual(await run(`
    const canonical = document.createElement('div');
    markdown(canonical, window.fixtureSource, { codeBlocks: true });
    return [reply().innerHTML === canonical.innerHTML, reply().firstElementChild === window.fixtureParagraphAfterLink,
      reply().querySelectorAll('iframe').length];
  `), [true, true, 0], 'completed Markdown matches history and does not create preview frames on its own');

  await run(`
    emitTestEvent({ type: 'agent_start' });
    for (const id of ['small', 'large']) emitTestEvent({ type: 'tool_execution_start', toolCallId: id, toolName: 'Fixture' });
    toolUpdate('small', 'Sofort sichtbar');
    toolUpdate('large', 'Ausgabe A\\n'.repeat(3000));
    toolUpdate('large', 'Ausgabe B\\n'.repeat(3000));
  `);
  assert.deepEqual(await run(`return [tool('small').querySelector('pre').textContent,
    tool('large').querySelector('.tool-output-details').open, tool('large').querySelector('pre').textContent.length];`),
  ['Sofort sichtbar', false, 0]);
  await run(`tool('large').querySelector('.tool-output-details summary').click();`);
  await until("return tool('large').querySelector('pre').textContent.length > 20000;", 'large output was not rendered when opened');
  assert.equal(await run(`return tool('large').querySelector('pre').textContent === 'Ausgabe B\\n'.repeat(3000);`), true);
  await run(`tool('large').querySelector('.tool-output-details summary').click(); toolUpdate('large', 'Ausgabe C\\n'.repeat(3000));`);
  assert.equal(await run(`return tool('large').querySelector('pre').textContent.startsWith('Ausgabe B');`), true);
  await run(`tool('large').querySelector('.tool-output-details summary').click();`);
  await until("return tool('large').querySelector('pre').textContent.startsWith('Ausgabe C');", 'closed tool update was not deferred until reopened');
  assert.deepEqual(pageErrors, []);
  console.log('Streaming smoke test passed: stable Markdown, coalesced updates, code, selection and deferred tool output');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); }).finally(() => clearTimeout(deadline));
