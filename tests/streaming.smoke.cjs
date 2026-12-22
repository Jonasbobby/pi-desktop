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
      emitTestEvent({ type: 'message_update', message: { role: 'assistant', provider: 'fixture-historical', model: 'first-model' },
        assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: text } });
    };
    const finish = () => emitTestEvent({ type: 'message_end', message: { role: 'assistant', timestamp: 1700100000000,
      provider: 'fixture-historical', model: 'first-model', content: window.fixtureSource } });
    const tool = id => transcript.querySelector('[data-chat-anchor="tool:' + id + '"]');
    const toolUpdate = (id, text) => emitTestEvent({ type: 'tool_execution_update', toolCallId: id,
      toolName: 'Fixture', partialResult: { content: [{ type: 'text', text }] } });
    ${script}
  })()`, true).catch(error => { throw new Error(`${error.message}\n${pageErrors.at(-1) || ''}\n${script.slice(0, 300)}`); });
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
  assert.equal(await run("return Boolean(transcript.lastElementChild.querySelector('.answer-action'));"), false, 'no actions on an unfinished response');
  assert.equal(await run(`return transcript.lastElementChild.querySelector('.answer-head .model-change-notice')?.textContent;`),
    'Modell: first-model · fixture-historical', 'the first model is visible above the streaming text before completion');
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
  assert.equal(await run('return testCopiedCode().at(-1);'), 'const fixture = "<raw>";\n'.repeat(850) + 'const tail = 42;');
  assert.equal(await run('return window.fixtureCode.previousElementSibling.dataset.lines;'),
    Array.from({ length: 851 }, (_, i) => i + 1).join('\n'), 'streaming appends exactly the new line numbers');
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
  assert.deepEqual(await run(`
    const host = document.createElement('div');
    host.className = 'text';
    host.style.width = '310px';
    const source = 'const text = "' + 'x'.repeat(500) + '";\\n\\n  console.log(text);';
    markdown(host, '\x60\x60\x60js\\n' + source + '\\n\x60\x60\x60', { codeBlocks: true });
    document.body.append(host);
    const pre = host.querySelector('pre');
    const code = pre.querySelector('code'), gutter = pre.querySelector('.code-line-numbers');
    const checks = [gutter.dataset.lines, getComputedStyle(gutter, '::before').content !== 'none',
      pre.textContent === source, !!code.querySelector('.hljs-keyword')];
    for (const size of [13, 18]) {
      host.style.fontSize = size + 'px';
      pre.scrollLeft = 0;
      const left = gutter.getBoundingClientRect().left;
      pre.scrollLeft = pre.scrollWidth;
      const a = gutter.getBoundingClientRect(), b = code.getBoundingClientRect();
      checks.push(pre.scrollLeft > 0 && a.left === left && a.top === b.top && a.height === b.height);
    }
    const selection = document.getSelection();
    selection.selectAllChildren(pre);
    checks.push(selection.toString() === source);
    selection.removeAllRanges();
    host.remove();
    return checks;
  `), ['1\n2\n3', true, true, true, true, true, true], 'numbering counts blank lines, stays fixed and aligned, and does not enter the selection');
  await run(`models.push({ id: 'second-test', provider: 'offline', name: 'Anderes Fixture-Modell' }); return switchModel(1);`);
  assert.equal(await run('return currentModel?.id;'), 'second-test');
  window.show();
  window.focus();
  await until('return document.hasFocus();', 'test window did not receive focus');
  await run("transcript.lastElementChild.querySelector('.answer-head').focus();");
  await until("return Boolean(transcript.lastElementChild.querySelector('.answer-more'));", 'keyboard focus did not reveal the answer actions');
  webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
  webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
  await until("return document.activeElement?.id === 'answer-copy';", 'Tab did not enter the revealed toolbar');
  await run("transcript.lastElementChild.querySelector('.answer-more').click();");
  assert.deepEqual(await run(`
    const $ = id => document.getElementById(id);
    return [$('answer-details').matches(':popover-open'), $('answer-details-model').textContent, $('answer-details-provider').textContent,
      $('answer-details-time').dateTime, $('answer-details-time').textContent.includes('2023'), transcript.lastElementChild.querySelector('.answer-meta').textContent.includes('first-model')];
  `), [true, 'first-model', 'fixture-historical', new Date(1700100000000).toISOString(), true, true]);
  await run("document.getElementById('answer-details-close').click(); transcript.firstElementChild.querySelector('.answer-head').focus(); transcript.firstElementChild.querySelector('.answer-more').click();");
  assert.deepEqual(await run(`return ['model', 'provider', 'time'].map(field => document.getElementById('answer-details-' + field).textContent);`),
    ['Nicht verfügbar', 'Nicht verfügbar', 'Nicht verfügbar'], 'historic messages never borrow the active model or the present time');
  await run("document.getElementById('answer-details-close').click(); document.activeElement.blur(); transcript.lastElementChild.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));");
  assert.deepEqual(await run("return [transcript.querySelectorAll('.answer-toolbar').length, Boolean(transcript.lastElementChild.querySelector('.answer-toolbar'))];"),
    [1, true], 'hover moves the only toolbar to the intended reply');
  await run("transcript.lastElementChild.querySelector('.answer-head').focus(); transcript.lastElementChild.querySelector('.answer-copy').click();");
  await until('return testCopiedAnswers().length === 1;', 'complete reply was not copied');
  assert.deepEqual(await run(`
    const text = testCopiedAnswers()[0];
    return [text.startsWith('Absatz 0: fertiger Text.'), text.includes('Verweis Doku.'), text.includes('https://example.invalid'),
      text.includes('const tail = 42;'), text.includes('<button>Test</button>'), text.includes('Vorschau öffnen'), testCopiedCode().length];
  `), [true, true, false, true, true, false, 1], 'full-answer copy is plain text and separate from code copy');
  await run("transcript.lastElementChild.querySelector('.answer-head').focus(); transcript.lastElementChild.querySelector('.answer-favorite').click();");
  await until("return transcript.lastElementChild.querySelector('.answer-favorite').textContent === '★' && transcript.lastElementChild.querySelector('.answer-favorite').getAttribute('aria-pressed') === 'true';", 'favorite star did not fill');
  await run("transcript.lastElementChild.querySelector('.answer-favorite').click();");
  await until("return transcript.lastElementChild.querySelector('.answer-favorite').textContent === '☆';", 'favorite star did not clear');
  assert.equal(await run(`
    const source = ${JSON.stringify('**Absatz**\n\n1. Erster Punkt\n2. Zweiter Punkt\n\n```py\n  erster()\n\n  letzter()\n```\n\nAbschluss')};
    return plainAnswerText(markdownFragment(md.parse(source)));
  `), 'Absatz\n\n1. Erster Punkt\n2. Zweiter Punkt\n\n  erster()\n\n  letzter()\n\nAbschluss');

  const ordinalBeforeWhitespace = await run('return answerOrdinal;');
  await run("emitTestEvent({ type: 'message_end', message: { role: 'assistant', timestamp: 1700100002000, provider: 'offline', model: 'test', content: [{ type: 'text', text: '   ' }] } });");
  await until("return transcript.lastElementChild.querySelector('.answer-head') !== null;", 'whitespace-only answer was not rendered');
  assert.equal(await run('return answerOrdinal;'), ordinalBeforeWhitespace, 'whitespace-only answers do not consume a favorite ordinal');
  await run("transcript.lastElementChild.querySelector('.answer-head').focus();");
  assert.equal(await run("return transcript.lastElementChild.querySelector('.answer-favorite').disabled;"), true, 'a whitespace-only answer cannot be starred');
  await run("transcript.lastElementChild.querySelector('.answer-head').focus(); $('attach').click();");
  assert.deepEqual(await run("return [...$('context-menu').querySelectorAll('button')].map(button => button.textContent);"),
    ['Bild', 'Datei', 'Weblink…'], 'the plus menu offers exactly image, file and weblink');
  await run("document.querySelector('#context-menu button')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));");
  await run(`{
    const files = new DataTransfer();
    files.items.add(new File(['Hallo Datei\\nZeile 2'], 'notiz.txt', { type: 'text/plain' }));
    $('text-files').files = files.files;
    $('text-files').dispatchEvent(new Event('change'));
  }`);
  await until("return $('attachments').textContent.includes('notiz.txt');", 'text file attachment did not appear');
  await run("$('attach').click(); [...$('context-menu').querySelectorAll('button')].find(button => button.textContent === 'Weblink…').click();");
  await until("return $('link-attach').open;", 'weblink dialog did not open');
  await run("$('link-url').value = 'https://example.com/seite?x=1'; $('link-form').dispatchEvent(new Event('submit', { cancelable: true }));");
  await until("return $('attachments').textContent.includes('example.com');", 'weblink chip did not appear');
  await run(`{
    const files = new DataTransfer();
    files.items.add(new File(['x'], 'doc.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    $('text-files').files = files.files;
    $('text-files').dispatchEvent(new Event('change'));
  }`);
  await until("return $('attachment-error').textContent.includes('wird nicht unterstützt');", 'unsupported file was not rejected clearly');
  await run("[...document.querySelectorAll('.attachment')].find(item => item.textContent.includes('example.com'))?.querySelector('.attachment-remove').click();");
  assert.equal(await run("return $('attachments').textContent.includes('example.com');"), false, 'weblink chip can be removed before sending');
  await run("$('draft').value = 'Bitte Datei prüfen'; $('draft').dispatchEvent(new Event('input')); $('send').click();");
  await until("return testPromptCalls().length >= 1;", 'prompt with attachments was not sent');
  assert.deepEqual(await run("return testPromptCalls().at(-1)[3];"),
    [{ kind: 'file', name: 'notiz.txt', text: 'Hallo Datei\nZeile 2' }], 'file section is sent with the prompt');
  assert.deepEqual(await run("return [testPromptCalls().at(-1)[0], testPromptCalls().at(-1)[2]];"),
    ['Bitte Datei prüfen', []], 'draft text and empty image list are sent unchanged');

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
  assert.equal(await run(`return tool('small').open || tool('large').open;`), false, 'updates do not expand tools');
  await run(`tool('large').querySelector('summary').click(); tool('large').querySelector('.tool-output-details summary').click();`);
  await until("return tool('large').querySelector('pre').textContent.length > 20000;", 'large output was not rendered when opened');
  assert.equal(await run(`return tool('large').querySelector('pre').textContent === 'Ausgabe B\\n'.repeat(3000);`), true);
  await run(`tool('large').querySelector('.tool-output-details summary').click(); toolUpdate('large', 'Ausgabe C\\n'.repeat(3000));`);
  assert.equal(await run(`return tool('large').querySelector('pre').textContent.startsWith('Ausgabe B');`), true);
  await run(`tool('large').querySelector('.tool-output-details summary').click();`);
  await until("return tool('large').querySelector('pre').textContent.startsWith('Ausgabe C');", 'closed tool update was not deferred until reopened');
  assert.equal(await run(`
    const answer = [...transcript.querySelectorAll('article.assistant')].at(-1);
    answer.querySelector('.answer-head').focus();
    answer.querySelector('.answer-more').click();
    return document.getElementById('answer-details').matches(':popover-open');
  `), true);
  await run("testDraftState('main', 'fixture-new-chat');");
  assert.equal(await run("return document.getElementById('answer-details').matches(':popover-open');"), false, 'chat switch dismisses the old details');
  assert.deepEqual(await run(`
    showMessage({ role: 'assistant', content: [{ type: 'toolCall', id: 'history-read', name: 'read', arguments: { path: 'src/file.js' } }] }, false);
    showMessage({ role: 'toolResult', toolCallId: 'history-read', toolName: 'read', isError: true, content: 'Nicht gefunden' }, false);
    const item = tool('history-read');
    return [item.open, item.querySelector('.tool-caption').textContent, item.querySelector('.tool-status').textContent,
      item.textContent.includes('Nicht gefunden'), toolCaption('bash', { command: 'npm run test:streaming' }),
      toolCaption('bash', { command: 'unknown --private' }), toolCaption('grep', { pattern: 'showTool' })];
  `), [false, 'Liest file.js', 'Fehler', true, 'Führt Tests aus', 'Führt einen Terminalbefehl aus', 'Sucht nach „showTool“'],
  'history keeps errors closed and offers concise local descriptions');
  assert.deepEqual(await run(`
    const answer = (provider, model, content = 'Antwort') => {
      const view = showMessage({ role: 'assistant', provider, model, content }, false);
      return view?.heading.querySelector('.model-change-notice')?.textContent || null;
    };
    const first = answer('one', 'alpha');
    answer('two', 'beta', [{ type: 'toolCall', id: 'tool-only', name: 'read', arguments: {} }]);
    const same = answer('one', 'alpha');
    const switched = answer('two', 'alpha');
    const missing = answer(undefined, undefined);
    const changed = answer('two', 'beta');
    return [first, same, switched, missing, changed, transcript.querySelectorAll('.model-change-notice').length];
  `), ['Modell: alpha · one', null, 'Modellwechsel: alpha · two', null, 'Modellwechsel: beta · two', 3],
  'chat switch resets the marker; only visible answers with known provider and model count');
  assert.deepEqual(await run(`return [
    '# Ziel: Prüft ob die Chatkopie erhalten bleibt\\ncd ~/app && npm test',
    'cd "dir && git push" && rg -n "git diff" src | head -10',
    'cd ~/app && git -C repo status && git diff --stat',
    'cd ~/app && npm test > log 2>&1; result=$?; tail -10 log; exit "$result"',
    '# Ziel: https://example.org/private\\ncd ~/app && node --check renderer.js',
    'cd ~/app && unknown --private', 'git commit -m "private"', 'git grep example'
  ].map(command => toolCaption('bash', { command }));`), [
    'Prüft ob die Chatkopie erhalten bleibt', 'Durchsucht Dateiinhalte', 'Prüft den Git-Status · Vergleicht Änderungen',
    'Führt Tests aus · Liest Dateiinhalte', 'Prüft die JavaScript-Syntax', 'Führt einen Terminalbefehl aus',
    'Erstellt einen Commit', 'Durchsucht Dateiinhalte'
  ], 'terminal captions prefer a purpose and do not echo paths, quoted subcommands or private arguments');
  assert.deepEqual(await run(`
    const node = document.createElement('div');
    const text = '(https://example.org/a(b)). https://example.org/?q=abc! [https://example.org/a[b]] https://[::1]/path.';
    chatMedia.userText(node, text);
    return [node.textContent === text, ...Array.from(node.querySelectorAll('a'), link => link.href)];
  `), [true, 'https://example.org/a(b)', 'https://example.org/?q=abc!', 'https://example.org/a[b]', 'https://[::1]/path']);
  await run('testMediaHistory();');
  await until("return transcript.querySelectorAll('.chat-thumbnail img').length === 2 && !!reply().querySelector('.chat-image-load');", 'history was missing embedded images or the external image control');
  assert.deepEqual(await run(`
    const user = transcript.querySelector('.user .text');
    const load = reply().querySelector('.chat-image-load');
    return [testMediaRequests(), user.textContent, [...transcript.querySelectorAll('a[href]')].map(a => a.href),
      [...transcript.querySelectorAll('.chat-image-load')].length, load.textContent, !!transcript.querySelector('img[src^="http"]')];
  `), [[], 'Siehe https://example.org/doc. <b>Text</b> file:///test', ['https://example.org/doc', 'https://example.org/info'], 1,
    'Bild laden · media.example.org', false], 'no remote loads on history render; user text stays literal and code is not linked');
  await run(`
    for (const link of transcript.querySelectorAll('a[href]')) link.click();
    reply().querySelector('.chat-image-load').click();
  `);
  await until("return reply().querySelector('.chat-thumbnail img')?.naturalWidth === 1;", 'image did not decode after explicit click');
  assert.deepEqual(await run('return testMediaRequests();'), [['link', 'https://example.org/doc'], ['link', 'https://example.org/info'],
    ['image', 'https://media.example.org/image.png']], 'only explicit clicks reach the browser confirmation or loader');
  assert.equal(await run(`
    const dialog = $('chat-image-viewer');
    for (const button of transcript.querySelectorAll('.chat-thumbnail')) {
      button.click();
      if (!dialog.open || !dialog.querySelector('img').src.startsWith('data:image/png;')) return false;
      dialog.querySelector('button').click();
    }
    return !dialog.open;
  `), true, 'user, assistant and downloaded images can be enlarged');
  const literal = 'Siehe "C:\\Mein Projekt\\Foto.png" oder ../docs/Notiz.md und www.example.org.';
  assert.deepEqual(await run(`
    const node = document.createElement('div');
    chatMedia.userText(node, ${JSON.stringify(literal)});
    return [node.textContent, ...Array.from(node.querySelectorAll('a'), a => a.dataset.localTarget ?? a.href)];
  `), [literal, 'C:\\Mein Projekt\\Foto.png', '../docs/Notiz.md', 'https://www.example.org/']);
  const localMarkdown = [
    '[**Farbmenü**](../pi-desktop-falz/Farbpaare.html)', '[Bild](./Mein%20Bild.png)',
    '[Ordner](<C:\\Test Ordner\\Projekt>)', '[Datei](file:///C:/Test%20Ordner/index.html)',
    'Siehe ../docs/test.pdf und `C:\\Test Ordner\\Text.txt`.',
    '[Blockiert](javascript:alert) [Netz](//example.org/file)', '```txt\n../code/kein-link.txt\n```'
  ].join('\n\n');
  const requests = await run(`
    const node = reply();
    markdown(node, ${JSON.stringify(localMarkdown)}, { codeBlocks: true });
    const before = testMediaRequests().length;
    if (!node.querySelector('a strong') || node.querySelector('pre a')) throw Error('formatting or code changed');
    for (const a of node.querySelectorAll('a[href]')) a.click();
    return testMediaRequests().slice(before);
  `);
  assert.deepEqual(requests, ['../pi-desktop-falz/Farbpaare.html', './Mein Bild.png', 'C:\\Test Ordner\\Projekt',
    'file:///C:/Test%20Ordner/index.html', '../docs/test.pdf', 'C:\\Test Ordner\\Text.txt'].map(target => ['link', target]));
  assert.deepEqual(await run(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_update', message: { role: 'assistant', provider: 'antigravity-acp', model: 'gemini-4-neon' },
      assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: '\\n[Antigravity tool: Reading renderer.js — in_progress]\\n' } });
    const active = [$('status').textContent, $('status').dataset.state];
    emitTestEvent({ type: 'agent_settled', aborted: false });
    return [...active, $('status').textContent, $('status').dataset.state];
  `), ['Liest renderer.js', 'running', 'Bereit', 'ready'], 'Antigravity thinking updates appear as simple German captions in status and clear when settled');
  assert.deepEqual(await run(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'tool_execution_start', toolCallId: 'prog-tests', toolName: 'bash', args: { command: 'npm test' } });
    const card = tool('prog-tests');
    const started = [card.dataset.phase, card.querySelector('.tool-status').textContent, card.querySelector('.tool-meter').hidden];
    emitTestEvent({ type: 'tool_execution_update', toolCallId: 'prog-tests', toolName: 'bash',
      partialResult: { content: [{ type: 'text', text: '✔ alpha\\n✔ beta\\n' }] } });
    const indeterminate = [card.querySelector('.tool-status').textContent, card.querySelector('.tool-meter').hidden, $('status').textContent];
    emitTestEvent({ type: 'tool_execution_update', toolCallId: 'prog-tests', toolName: 'bash',
      partialResult: { content: [{ type: 'text', text: '[3/5] Running suite\\n' }] } });
    const determinate = [card.querySelector('.tool-status').textContent, card.querySelector('.tool-meter').hidden,
      card.querySelector('.tool-meter').getAttribute('aria-valuenow')];
    emitTestEvent({ type: 'tool_execution_end', toolCallId: 'prog-tests', toolName: 'bash', isError: false,
      result: { content: [{ type: 'text', text: 'ℹ tests 5\\nℹ pass 5\\nℹ fail 0\\n' }] } });
    const done = [card.dataset.phase, card.querySelector('.tool-status').textContent, card.querySelector('.tool-meter').hidden];

    emitTestEvent({ type: 'tool_execution_start', toolCallId: 'prog-abort', toolName: 'bash', args: { command: 'npm run build' } });
    emitTestEvent({ type: 'tool_execution_update', toolCallId: 'prog-abort', toolName: 'bash',
      partialResult: { content: [{ type: 'text', text: '  • packaging platform=win32\\n' }] } });
    const abortCard = tool('prog-abort');
    const beforeAbort = [abortCard.querySelector('.tool-status').textContent, abortCard.querySelector('.tool-meter').hidden];
    emitTestEvent({ type: 'agent_settled', aborted: true });
    const aborted = [abortCard.dataset.phase, abortCard.querySelector('.tool-status').textContent, $('status').textContent, $('status').dataset.state];
    return { started, indeterminate, determinate, done, beforeAbort, aborted };
  `), {
    started: ['running', 'Läuft', true],
    indeterminate: ['Läuft · 2 bestanden', true, 'Führt Tests aus · 2 bestanden'],
    determinate: ['Läuft · Schritt 3/5', false, '60'],
    done: ['done', 'Fertig · 5 bestanden', true],
    beforeAbort: ['Läuft · Paketierung', true],
    aborted: ['aborted', 'Abgebrochen · Paketierung', 'Gestoppt', 'aborted'],
  }, 'tool cards and footer status report real counters, determinate meters only when backed by ratios, and distinct abort/done states');

  const checklistReply = [
    'Einleitung vor den Listen.',
    '',
    '- [x] Erledigter Punkt',
    '- [ ] Offener Punkt mit **Fett** und `Code`',
    '- [ ] Dritter Punkt',
    '',
    '```pi-checklist',
    JSON.stringify({
      version: 1,
      title: 'Release-Aufgaben',
      items: [
        { id: 'unit', text: 'Unit-Tests starten', checked: false, note: 'offline' },
        { id: 'smoke', text: 'Smoke-Tests prüfen', checked: true },
      ],
    }, null, 2),
    '```',
    '',
    '```pi-block',
    '{ "version": 99, "type": "checklist" }',
    '```',
    '',
    'Schlussabsatz bleibt sichtbar.',
  ].join('\n');

  await run(`
    emitTestEvent({ type: 'snapshot', state: {
      cwd: 'C:/layout-fixture/main', projects: ['C:/layout-fixture/main'],
      projectId: 'fixture-main', legacyProjectPath: 'C:/layout-fixture/main',
      sessionId: 'checklist-chat', sessionSaved: true, chatGeneration: 901,
      models: [{ provider: 'offline', id: 'test', name: 'Testmodell' }],
      model: { provider: 'offline', id: 'test', name: 'Testmodell' },
      thinking: { level: 'low', levels: ['off', 'low'] }, commands: [], busy: false,
      messages: [{ role: 'assistant', timestamp: 1700200000000, provider: 'offline', model: 'test', content: 'Normale kurze Textantwort ohne Listen.' }],
    } });
  `);
  assert.equal(await run("return transcript.querySelectorAll('.answer-block, .answer-checklist').length;"), 0,
    'ordinary plain-text answers receive no extra interactive chrome');

  await run(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_update', message: { role: 'assistant', provider: 'offline', model: 'test' },
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: ${JSON.stringify(checklistReply.slice(0, 120))} } });
  `);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(await run("return transcript.querySelectorAll('input.answer-checklist-box').length;"), 0,
    'streaming task lists stay read-only until message_end');

  await run(`
    emitTestEvent({ type: 'message_end', message: { role: 'assistant', timestamp: 1700200001000, provider: 'offline', model: 'test',
      content: [{ type: 'text', text: ${JSON.stringify(checklistReply)} }] } });
    emitTestEvent({ type: 'agent_settled', aborted: false });
  `);
  const renderedBlocks = await run(`
    const article = transcript.lastElementChild;
    const lists = [...article.querySelectorAll('.answer-checklist')];
    const fallback = article.querySelector('.answer-block-fallback');
    return {
      listCount: lists.length,
      counts: lists.map(el => el.querySelector('.answer-checklist-count').textContent),
      title: lists[1]?.querySelector('.answer-checklist-title')?.textContent,
      note: lists[1]?.querySelector('.answer-checklist-note')?.textContent,
      hasFallbackNote: Boolean(fallback?.querySelector('.usage-note')?.textContent.includes('Version')),
      hasFallbackSource: Boolean(fallback?.querySelector('details.artifact-source')),
      keepsIntroAndOutro: article.textContent.includes('Einleitung vor den Listen.') && article.textContent.includes('Schlussabsatz bleibt sichtbar.'),
      preservesInlineFormatting: Boolean(lists[0]?.querySelector('strong') && lists[0]?.querySelector('code')),
    };
  `);
  assert.deepEqual(renderedBlocks, {
    listCount: 2,
    counts: ['1/3 erledigt', '1/2 erledigt'],
    title: 'Release-Aufgaben',
    note: 'offline',
    hasFallbackNote: true,
    hasFallbackSource: true,
    keepsIntroAndOutro: true,
    preservesInlineFormatting: true,
  }, 'Markdown checklists, versioned pi-checklist blocks and malformed block fallbacks render safely together');

  const promptsBeforeCheck = await run('return testPromptCalls().length;');
  const writesBeforeCheck = await run('return testChecklistWrites().length;');
  await run("transcript.lastElementChild.querySelectorAll('input.answer-checklist-box')[1].click();");
  window.show();
  window.focus();
  await until('return document.hasFocus();', 'test window did not keep focus for keyboard checkbox toggle');
  await run("transcript.lastElementChild.querySelectorAll('.answer-checklist')[1].querySelector('input.answer-checklist-box').focus();");
  webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
  webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
  await until("return transcript.lastElementChild.querySelectorAll('.answer-checklist')[1].querySelector('.answer-checklist-count').textContent === 'Alle 2 erledigt';",
    'Space key did not toggle the focused checklist item');

  assert.deepEqual(await run(`
    const article = transcript.lastElementChild;
    return [
      [...article.querySelectorAll('.answer-checklist-count')].map(el => el.textContent),
      testPromptCalls().length === ${promptsBeforeCheck},
      testChecklistWrites().length - ${writesBeforeCheck},
    ];
  `), [['2/3 erledigt', 'Alle 2 erledigt'], true, 2], 'mouse and keyboard toggles update counters and persist locally without triggering prompts');

  const copiedBefore = await run('return testCopiedAnswers().length;');
  await run("transcript.lastElementChild.querySelector('.answer-head').focus(); transcript.lastElementChild.querySelector('.answer-copy').click();");
  await until(`return testCopiedAnswers().length === ${copiedBefore + 1};`, 'checklist reply was not copied');
  const copiedChecklist = await run('return testCopiedAnswers().at(-1);');
  assert.ok(copiedChecklist.includes('- [x] Offener Punkt mit Fett und Code'), 'copied plain text reflects toggled Markdown checklist state');
  assert.ok(copiedChecklist.includes('Release-Aufgaben\n- [x] Unit-Tests starten — offline\n- [x] Smoke-Tests prüfen'),
    'copied plain text formats versioned checklist blocks readably with toggled state');
  assert.ok(!copiedChecklist.includes('"version": 1'), 'valid pi-checklist block is copied as plain text instead of raw JSON');

  // Switch away and reopen the same chat: persisted states must return.
  await run("testDraftState('main', 'other-chat');");
  await run(`
    emitTestEvent({ type: 'snapshot', state: {
      cwd: 'C:/layout-fixture/main', projects: ['C:/layout-fixture/main'],
      projectId: 'fixture-main', legacyProjectPath: 'C:/layout-fixture/main',
      sessionId: 'checklist-chat', sessionSaved: true, chatGeneration: 902,
      models: [{ provider: 'offline', id: 'test', name: 'Testmodell' }],
      model: { provider: 'offline', id: 'test', name: 'Testmodell' },
      thinking: { level: 'low', levels: ['off', 'low'] }, commands: [], busy: false,
      messages: [{ role: 'assistant', timestamp: 1700200001000, provider: 'offline', model: 'test', content: ${JSON.stringify(checklistReply)} }],
    } });
  `);
  await until("return [...transcript.querySelectorAll('.answer-checklist-count')].map(el => el.textContent).join('|') === '2/3 erledigt|Alle 2 erledigt';",
    'persisted checklist states did not restore after reopening the chat');

  // Modified item text must not inherit old checkmarks.
  const modifiedReply = checklistReply.replace('Offener Punkt mit **Fett** und `Code`', 'Geänderter Punkt');
  await run(`
    emitTestEvent({ type: 'snapshot', state: {
      cwd: 'C:/layout-fixture/main', projects: ['C:/layout-fixture/main'],
      projectId: 'fixture-main', legacyProjectPath: 'C:/layout-fixture/main',
      sessionId: 'checklist-chat', sessionSaved: true, chatGeneration: 903,
      models: [{ provider: 'offline', id: 'test', name: 'Testmodell' }],
      model: { provider: 'offline', id: 'test', name: 'Testmodell' },
      thinking: { level: 'low', levels: ['off', 'low'] }, commands: [], busy: false,
      messages: [{ role: 'assistant', timestamp: 1700200001000, provider: 'offline', model: 'test', content: ${JSON.stringify(modifiedReply)} }],
    } });
  `);
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(await run("return [...transcript.querySelectorAll('.answer-checklist-count')].map(el => el.textContent);"),
    ['1/3 erledigt', '1/2 erledigt'], 'changed message content never inherits stale checkmarks');

  // Small window layout check (650 x 500) with interactive checklists.
  window.setSize(650, 500);
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(await run(`
    const items = [...transcript.querySelectorAll('.answer-checklist')];
    return items.length === 2 && items.every(el => el.scrollWidth <= el.clientWidth + 1) && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
  `), true, 'interactive checklists fit cleanly inside a 650x500 window without horizontal overflow');

  // 16c: Explicitly marked technical terms, popover interaction, collapsible explanations, hidden search and plain-text copy.
  const termsAndExplanationReply = [
    'Bei verteilten Systemen ist [Idempotenz](#pi-term:idempotenz) zentral, während [Unbekannt](#pi-term:missing) unmarkiert bleibt und normale Wörter wie Algorithmus nicht pauschal markiert werden.',
    '',
    '```pi-terms',
    JSON.stringify({
      version: 1,
      title: 'Begriffe im Abschnitt',
      terms: [
        {
          id: 'idempotenz',
          term: 'Idempotenz',
          summary: 'Mehrfaches Ausführen führt zum selben Endzustand wie einmaliges Ausführen.',
          example: 'PUT /users/42 setzt denselben Datensatz.',
          sources: [
            { label: 'RFC 9110', url: 'https://httpwg.org/specs/rfc9110.html' },
            'Skript Verteilte Systeme',
          ],
        },
        {
          id: 'deadlock',
          term: 'Deadlock',
          summary: 'Gegenseitige Blockade mehrerer Prozesse beim Warten auf Ressourcen.',
        },
      ],
    }, null, 2),
    '```',
    '',
    '```pi-explanation',
    JSON.stringify({
      version: 1,
      title: 'Herleitung der Laufzeit',
      summary: 'Schrittweise Begründung im Detail',
      content: 'Mit [Deadlock](#term:deadlock) und **Rekursion** gilt `T(n)` für die Spezialherleitung-16c.',
      steps: [
        { title: 'Aufteilen', text: 'Lineare Arbeit pro Ebene.' },
        'Summieren über log n Ebenen.',
      ],
    }, null, 2),
    '```',
    '',
    '```pi-terms',
    JSON.stringify({ version: 1, terms: [{ term: 'Unsicher', summary: 'Block', sources: [{ label: 'Bad', url: 'javascript:alert(1)' }] }] }),
    '```',
    '',
    'Abschluss nach den Erklärungen.',
  ].join('\n');

  await run(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_update', message: { role: 'assistant', provider: 'offline', model: 'test' },
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: ${JSON.stringify(termsAndExplanationReply.slice(0, 140))} } });
  `);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(await run("return transcript.lastElementChild.querySelectorAll('.answer-term-inline, .answer-term-chip, .answer-explanation').length;"), 0,
    'streaming terms and explanation blocks wait until message_end before upgrading');

  await run(`
    emitTestEvent({ type: 'message_end', message: { role: 'assistant', timestamp: 1700200002000, provider: 'offline', model: 'test',
      content: [{ type: 'text', text: ${JSON.stringify(termsAndExplanationReply)} }] } });
    emitTestEvent({ type: 'agent_settled', aborted: false });
  `);

  const rendered16c = await run(`
    const article = transcript.lastElementChild;
    const canonical = document.createElement('div');
    markdown(canonical, ${JSON.stringify(termsAndExplanationReply)}, { codeBlocks: true });
    const inlineButtons = [...article.querySelectorAll('button.answer-term-inline')];
    const chips = [...article.querySelectorAll('button.answer-term-chip')];
    const explanation = article.querySelector('details.answer-explanation');
    const fallback = article.querySelector('.answer-block-fallback');
    return {
      parity: article.querySelector('.text').innerHTML === canonical.innerHTML,
      inlineLabels: inlineButtons.map(b => b.textContent),
      chipLabels: chips.map(b => b.textContent),
      unmatchedUnwrapped: article.querySelectorAll('a[data-term-ref]').length === 0 && article.textContent.includes('Unbekannt'),
      explanationOpenInitially: Boolean(explanation?.open),
      explanationTitle: explanation?.querySelector('.answer-explanation-title')?.textContent,
      explanationTeaser: explanation?.querySelector('.answer-explanation-teaser')?.textContent,
      explanationSteps: explanation?.querySelectorAll('.answer-explanation-step').length,
      hasUnsafeFallback: Boolean(fallback?.querySelector('.usage-note')?.textContent.includes('http(s)')),
      keepsOutro: article.textContent.includes('Abschluss nach den Erklärungen.'),
    };
  `);
  assert.deepEqual(rendered16c, {
    parity: true,
    inlineLabels: ['Idempotenz', 'Deadlock'],
    chipLabels: ['Idempotenz', 'Deadlock'],
    unmatchedUnwrapped: true,
    explanationOpenInitially: false,
    explanationTitle: 'Herleitung der Laufzeit',
    explanationTeaser: 'Schrittweise Begründung im Detail',
    explanationSteps: 2,
    hasUnsafeFallback: true,
    keepsOutro: true,
  }, '16c terms, inline term links, collapsible explanations and unsafe-URL fallback render with full streaming parity');

  // Open term popover by clicking the inline term, verify content + viewport bounds at 650x500, and close via Escape with focus return.
  await run("transcript.lastElementChild.querySelector('button.answer-term-inline').click();");
  const popoverState = await run(`
    const pop = $('term-popover');
    const box = pop.getBoundingClientRect();
    const links = [...pop.querySelectorAll('#term-popover-sources a')];
    return {
      open: pop.matches(':popover-open'),
      heading: $('term-popover-heading').textContent,
      summary: $('term-popover-summary').textContent,
      example: $('term-popover-example').textContent,
      sourceCount: pop.querySelectorAll('#term-popover-sources li').length,
      sourceHref: links[0]?.href,
      insideViewport: box.left >= 0 && box.right <= innerWidth + 1 && box.top >= 0 && box.bottom <= innerHeight + 1,
    };
  `);
  assert.deepEqual(popoverState, {
    open: true,
    heading: 'Idempotenz',
    summary: 'Mehrfaches Ausführen führt zum selben Endzustand wie einmaliges Ausführen.',
    example: 'PUT /users/42 setzt denselben Datensatz.',
    sourceCount: 2,
    sourceHref: 'https://httpwg.org/specs/rfc9110.html',
    insideViewport: true,
  }, 'clicking an inline term opens the term popover with summary, example and safe sources inside 650x500 viewport');

  window.show();
  window.focus();
  await until('return document.hasFocus();', 'window did not keep focus before Escape test on term popover');
  webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await until("return !$('term-popover').matches(':popover-open');", 'Escape did not close the term popover');
  assert.equal(await run("return document.activeElement === transcript.lastElementChild.querySelector('button.answer-term-inline');"), true,
    'closing the term popover with Escape returns focus to the triggering term');

  // Keyboard activation (Enter) on a term chip without optional example/sources.
  await run("transcript.lastElementChild.querySelectorAll('button.answer-term-chip')[1].focus();");
  webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
  webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
  webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await until("return $('term-popover').matches(':popover-open') && $('term-popover-heading').textContent === 'Deadlock';",
    'Enter on a focused term chip did not open the term popover');
  assert.deepEqual(await run("return [$('term-popover-example-wrap').hidden, $('term-popover-sources-wrap').hidden];"), [true, true],
    'optional example and sources sections stay hidden when not provided');
  await run("$('term-popover-close').click();");
  await until("return !$('term-popover').matches(':popover-open');", 'close button did not close the term popover');

  // In-chat search inside collapsed explanation reveals and opens the hidden section.
  await run(`
    setChatFindOpen(true);
    chatFindInput.value = 'Spezialherleitung-16c';
    chatFindInput.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  assert.deepEqual(await run(`
    const explanation = transcript.lastElementChild.querySelector('details.answer-explanation');
    return [explanation.open, $('chat-find-count').textContent];
  `), [true, '1 / 1'], 'in-chat search finds text inside a collapsed explanation and opens it');
  await run('setChatFindOpen(false);');

  // Copy 16c answer as readable plain text.
  const copied16cBefore = await run('return testCopiedAnswers().length;');
  await run("transcript.lastElementChild.querySelector('.answer-head').focus(); transcript.lastElementChild.querySelector('.answer-copy').click();");
  await until(`return testCopiedAnswers().length === ${copied16cBefore + 1};`, '16c answer was not copied');
  const copied16c = await run('return testCopiedAnswers().at(-1);');
  assert.ok(copied16c.includes('Bei verteilten Systemen ist Idempotenz zentral'), 'copied text keeps inline term text without #pi-term: markup');
  assert.ok(!copied16c.includes('#pi-term:'), 'copied text never leaks internal #pi-term: references');
  assert.ok(copied16c.includes('Begriffe im Abschnitt\n- Idempotenz: Mehrfaches Ausführen'), 'copied text formats pi-terms readably');
  assert.ok(copied16c.includes('Herleitung der Laufzeit\n\nSchrittweise Begründung im Detail'), 'copied text formats pi-explanation with title and summary');
  assert.ok(copied16c.includes('1. Aufteilen: Lineare Arbeit pro Ebene.\n2. Summieren über log n Ebenen.'), 'copied text keeps explanation step order');

  // Narrow window overflow check with open explanation and term strip.
  assert.equal(await run(`
    const blocks = [...transcript.lastElementChild.querySelectorAll('.answer-terms, .answer-explanation')];
    return blocks.length === 2 && blocks.every(el => el.scrollWidth <= el.clientWidth + 1) && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1;
  `), true, '16c terms and explanation blocks fit inside 650x500 without horizontal overflow');

  // 16d: Info cards and multi-column comparison (wide side-by-side vs. narrow stacked, streaming parity, fallback, search, plain-text copy).
  const cardsAndCompareReply = [
    'Ein kompakter Überblick und Vergleich:',
    '',
    '```pi-cards',
    JSON.stringify({
      version: 1,
      title: 'Kernkonzepte',
      summary: 'Zwei zentrale Bausteine',
      cards: [
        {
          title: 'Lokalität',
          badge: 'Cache',
          subtitle: 'Speicherzugriff',
          body: 'Daten im **Stack** liegen oft direkt im CPU-Cache.',
          items: ['Hohe Cache-Trefferrate', 'Wenig Verwaltungsaufwand'],
        },
        {
          title: 'Flexibilität',
          body: 'Objekte auf dem Heap wachsen dynamisch.',
          items: ['Beliebige Lebensdauer'],
        },
      ],
    }, null, 2),
    '```',
    '',
    '```pi-compare',
    JSON.stringify({
      version: 1,
      title: 'Stack vs. Heap',
      summary: 'Direkter Vergleich nach Kriterien',
      criteria: ['Verwaltung', 'Lebensdauer', 'Besonderheit'],
      columns: [
        {
          title: 'Stack',
          badge: 'Schnell',
          summary: 'Aufrufstapel pro Thread',
          values: {
            Verwaltung: 'Automatisch per [LIFO](#pi-term:lifo)',
            Lebensdauer: 'Bis zum Verlassen der Funktion',
            Besonderheit: 'Begrenzte Größe (Stack Overflow)',
          },
        },
        {
          title: 'Heap',
          badge: 'Flexibel',
          summary: 'Dynamischer Speicherbereich',
          values: {
            Verwaltung: 'Explizit oder Garbage Collection',
            Lebensdauer: 'Über Funktionsgrenzen hinweg',
            Besonderheit: '',
          },
        },
      ],
    }, null, 2),
    '```',
    '',
    '```pi-terms',
    JSON.stringify({
      version: 1,
      terms: [{ id: 'lifo', term: 'LIFO', summary: 'Last In, First Out.' }],
    }),
    '```',
    '',
    '```pi-compare',
    JSON.stringify({ version: 1, criteria: ['A'], columns: [{ title: 'Zu wenig', values: ['x'] }] }),
    '```',
    '',
    'Abschluss nach dem Vergleich.',
  ].join('\n');

  await run(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_update', message: { role: 'assistant', provider: 'offline', model: 'test' },
      assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: ${JSON.stringify(cardsAndCompareReply.slice(0, 120))} } });
  `);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(await run("return transcript.lastElementChild.querySelectorAll('.answer-cards, .answer-compare').length;"), 0,
    'streaming cards and compare blocks wait until message_end before rendering');

  await run(`
    emitTestEvent({ type: 'message_end', message: { role: 'assistant', timestamp: 1700200003000, provider: 'offline', model: 'test',
      content: [{ type: 'text', text: ${JSON.stringify(cardsAndCompareReply)} }] } });
    emitTestEvent({ type: 'agent_settled', aborted: false });
  `);

  const rendered16d = await run(`
    const article = transcript.lastElementChild;
    const canonical = document.createElement('div');
    markdown(canonical, ${JSON.stringify(cardsAndCompareReply)}, { codeBlocks: true });
    const cards = [...article.querySelectorAll('.answer-info-card')];
    const cols = [...article.querySelectorAll('.answer-compare-col')];
    const inlineInCompare = article.querySelector('.answer-compare button.answer-term-inline');
    const emptyVal = article.querySelector('.answer-compare-value.is-empty');
    const fallback = article.querySelector('.answer-block-fallback');
    return {
      parity: article.querySelector('.text').innerHTML === canonical.innerHTML,
      cardTitles: cards.map(c => c.querySelector('.answer-info-card-title')?.textContent),
      colTitles: cols.map(c => c.querySelector('.answer-compare-col-title')?.textContent),
      criteriaCountPerCol: cols.map(c => c.querySelectorAll('.answer-compare-row').length),
      inlineTermInCompare: inlineInCompare?.textContent || '',
      emptyValueMarker: emptyVal?.textContent || '',
      hasCompareFallback: Boolean(fallback?.querySelector('.usage-note')?.textContent.includes('mindestens 2')),
      keepsOutro: article.textContent.includes('Abschluss nach dem Vergleich.'),
    };
  `);
  assert.deepEqual(rendered16d, {
    parity: true,
    cardTitles: ['Lokalität', 'Flexibilität'],
    colTitles: ['Stack', 'Heap'],
    criteriaCountPerCol: [3, 3],
    inlineTermInCompare: 'LIFO',
    emptyValueMarker: '—',
    hasCompareFallback: true,
    keepsOutro: true,
  }, '16d cards, multi-column compare, inline term inside compare, empty marker and fallback render with streaming parity');

  // Narrow window (650x500): comparison columns stack vertically without horizontal overflow.
  const narrowCompareLayout = await run(`
    const article = transcript.lastElementChild;
    const cols = [...article.querySelectorAll('.answer-compare-col')];
    const r0 = cols[0].getBoundingClientRect();
    const r1 = cols[1].getBoundingClientRect();
    const blocks = [...article.querySelectorAll('.answer-cards, .answer-compare')];
    return {
      stacked: r1.top >= r0.bottom - 2 && Math.abs(r1.left - r0.left) < 4,
      noOverflow: blocks.every(el => el.scrollWidth <= el.clientWidth + 1) && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    };
  `);
  assert.deepEqual(narrowCompareLayout, { stacked: true, noOverflow: true },
    'comparison columns stack readably without horizontal overflow at 650x500');

  // Wide window (1120x760): Stack and Heap comparison columns sit side-by-side.
  window.setContentSize(1120, 760);
  await new Promise(resolve => setTimeout(resolve, 100));
  const wideCompareLayout = await run(`
    const article = transcript.lastElementChild;
    const cols = [...article.querySelectorAll('.answer-compare-col')];
    const r0 = cols[0].getBoundingClientRect();
    const r1 = cols[1].getBoundingClientRect();
    const blocks = [...article.querySelectorAll('.answer-cards, .answer-compare')];
    return {
      sideBySide: r1.left >= r0.right - 2 && Math.abs(r1.top - r0.top) < 4,
      noOverflow: blocks.every(el => el.scrollWidth <= el.clientWidth + 1) && document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    };
  `);
  assert.deepEqual(wideCompareLayout, { sideBySide: true, noOverflow: true },
    'comparison columns render side-by-side in a wide window without overflow');

  // Copy 16d answer as readable plain text preserving headings, criteria and order.
  const copied16dBefore = await run('return testCopiedAnswers().length;');
  await run("transcript.lastElementChild.querySelector('.answer-head').focus(); transcript.lastElementChild.querySelector('.answer-copy').click();");
  await until(`return testCopiedAnswers().length === ${copied16dBefore + 1};`, '16d answer was not copied');
  const copied16d = await run('return testCopiedAnswers().at(-1);');
  assert.ok(copied16d.includes('Kernkonzepte\nZwei zentrale Bausteine'), 'copied text keeps info-cards heading and summary');
  assert.ok(copied16d.includes('Lokalität (Cache)\nSpeicherzugriff\nDaten im Stack liegen oft direkt im CPU-Cache.\n- Hohe Cache-Trefferrate'),
    'copied text formats info-cards cleanly');
  assert.ok(copied16d.includes('Stack vs. Heap\nDirekter Vergleich nach Kriterien'), 'copied text keeps comparison heading');
  assert.ok(copied16d.includes('Stack (Schnell)\nAufrufstapel pro Thread\n- Verwaltung: Automatisch per LIFO\n- Lebensdauer: Bis zum Verlassen der Funktion'),
    'copied text preserves column headings and shared criteria in order');
  assert.ok(copied16d.indexOf('Stack (Schnell)') < copied16d.indexOf('Heap (Flexibel)'), 'copied text keeps column order');
  assert.ok(copied16d.includes('- Besonderheit: —'), 'copied text keeps em-dash for empty comparison value');

  // Drive real lifecycle events. Finish one-shot animations explicitly instead of sleeping.
  webContents.debugger.attach('1.3');
  const motionPreference = value => webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }, { name: 'forced-colors', value: 'none' }],
  });
  await motionPreference('no-preference');
  assert.equal(await run(`
    emitTestEvent({ type: 'snapshot', state: {
      cwd: 'C:/layout-fixture/main', sessionId: 'logo-empty', messages: [], busy: false,
      models: [{ provider: 'offline', id: 'test' }], model: { provider: 'offline', id: 'test' }, commands: []
    } });
    const logo = $('empty').querySelector('.logo');
    const motion = logo.dataset.motion;
    for (const a of logo.getAnimations({subtree:true})) a.finish();
    return motion;
  `), 'unfold', 'a new empty chat unfolds its logo');
  await until(`return getComputedStyle($('empty').querySelector('.logo')).animationName === 'pi-breathe';`, 'empty logo did not start breathing');
  const pointer = await run(`
    const r = $('empty').querySelector('.logo').getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 4), y: Math.round(r.top + r.height / 4) };
  `);
  await webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pointer });
  await until(`return $('empty').querySelector('.logo').style.getPropertyValue('--tilt-x').endsWith('deg');`, 'hover did not tilt the empty logo');
  assert.deepEqual(await run(`
    const count = testPrompts().length;
    const suggestion = $('prompt-cards').querySelector('button');
    suggestion.click();
    const draft = $('draft');
    const result = [draft.value === suggestion.dataset.prompt, document.activeElement === draft,
      $('prompt-cards').hidden, testPrompts().length === count];
    draft.value = '';
    draft.dispatchEvent(new Event('input'));
    return result;
  `), [true, true, true, true], 'suggestion cards only fill the draft and never submit it');
  const chartReply = ['bar', 'line'].map(type => '```pi-chart\n' + JSON.stringify({type,
    data: [{ label: 'Montag', value: 4 }, { label: 'Dienstag', value: -2 }] }) + '\n```').join('\n\n');
  assert.deepEqual(await run(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_end', message: { role: 'user', content: 'Beispiel' } });
    const user = transcript.lastElementChild;
    window.fixtureSource = '';
    delta(${JSON.stringify(chartReply)});
    finish();
    const charts = [...reply().querySelectorAll('.artifact-chart')];
    const [bar, line] = charts;
    return [user.getAnimations().some(a => a.effect.getKeyframes().some(k => k.translate)),
      getComputedStyle(bar.querySelector('rect')).animationName,
      getComputedStyle(bar.querySelectorAll('rect')[1]).transformOrigin,
      getComputedStyle(line.querySelector('polyline')).animationName,
      getComputedStyle(line.querySelector('circle')).animationName];
  `), [true, 'chart-grow', '24px 0px', 'chart-draw', 'chart-pop'], 'only new messages enter; negative bars grow down from zero');
  assert.deepEqual(await run(`
    const graph = reply().querySelector('.artifact-chart--line');
    const points = graph.querySelectorAll('circle');
    const tip = graph.querySelector('.artifact-chart__tooltip');
    points[0].focus();
    const first = tip.style.getPropertyValue('--chart-tip-x');
    points[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    const second = [document.activeElement === points[1], tip.textContent, first !== tip.style.getPropertyValue('--chart-tip-x')];
    points[1].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    emitTestEvent({ type: 'agent_settled', aborted: false });
    return [...second, getComputedStyle(tip).visibility];
  `), [true, 'Dienstag: -2', true, 'hidden'], 'keyboard navigation moves the chart tooltip and Escape dismisses it');
  assert.equal(await run(`
    $('settings-open').click(); $('theme-open').click();
    $('models-open').click();
    const changed = $('models-panel').getAnimations().length > 0;
    $('settings-close').click();
    return changed;
  `), true, 'changing settings slides the new page in');
  assert.deepEqual(await run(`
    testDraftState('main', 'logo-history');
    const historical = transcript.querySelectorAll('.answer-head .logo');
    const footer = $('status-logo');
    return [historical.length, [...historical].every(el => !el.dataset.motion && !el.childElementCount),
      footer.offsetWidth, getComputedStyle(footer).animationName];
  `), [24, true, 21, 'pi-breathe'], 'old answers are static; only the ready logo breathes');
  assert.deepEqual(await run(`
    const footer = $('status-logo');
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_update', assistantMessageEvent: { type: 'thinking_start' } });
    const wave = footer.querySelector('svg');
    const thinking = [footer.dataset.activity, footer.getAnimations({subtree:true}).length];
    emitTestEvent({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: 'Analyse' } });
    const stable = wave === footer.querySelector('svg');
    emitTestEvent({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta',
      delta: '\\n[Antigravity tool: Reading renderer.js — in_progress]\\n' } });
    const work = [footer.dataset.activity, getComputedStyle(footer, '::after').animationName];
    emitTestEvent({ type: 'message_end', message: { role: 'assistant', content: 'Fertig' } });
    const logo = transcript.lastElementChild.querySelector('.logo');
    emitTestEvent({ type: 'agent_settled', aborted: false });
    const result = [...thinking, stable, ...work, logo.dataset.motion, footer.dataset.motion];
    for (const a of logo.getAnimations({subtree:true})) a.finish();
    return result;
  `), ['thinking', 7, true, 'working', 'pi-scan', 'unfold', 'success'],
    'the wave persists across deltas, tool markers switch to the scanner, and a quick answer unfolds first');
  await until(`return transcript.lastElementChild.querySelector('.logo').dataset.motion === 'success';`, 'fast answer never snapped into place');
  assert.deepEqual(await run(`
    const footer = $('status-logo');
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_end', message: { role: 'assistant', content: 'Teilantwort', stopReason: 'error', errorMessage: 'Testfehler' } });
    emitTestEvent({ type: 'agent_settled', aborted: false });
    const failed = [footer.dataset.motion, [...transcript.querySelectorAll('.answer-head .logo')].at(-1).dataset.motion];
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'agent_settled', aborted: true });
    return [...failed, footer.dataset.activity, footer.hasAttribute('data-motion')];
  `), ['error', 'error', 'aborted', false], 'errors shake both logos, abort never signals success');
  assert.deepEqual(await run(`
    emitTestEvent({ type: 'agent_start' });
    const results = [];
    for (const [id, failed] of [['success-case', false], ['failure-case', true]]) {
      emitTestEvent({ type: 'tool_execution_start', toolCallId: id, toolName: 'bash', args: { command: 'npm test' } });
      emitTestEvent({ type: 'tool_execution_end', toolCallId: id, toolName: 'bash', isError: failed,
        result: { content: [{ type: 'text', text: 'ℹ tests 3\\nℹ pass 3\\nℹ fail 0\\n' }] } });
      results.push(getComputedStyle(tool(id).querySelector('summary'), '::after').animationName);
    }
    emitTestEvent({ type: 'agent_settled', aborted: true });
    return results;
  `), ['test-gleam', 'none'], 'test light sweep needs a real passing summary and a successful tool result');
  assert.deepEqual(await run(`
    document.querySelector('[name="dog-breed"][value="aussie"]').click();
    const footer = $('status-logo');
    const motion = selector => getComputedStyle(footer.querySelector(selector)).animationName;
    const idle = motion('.dh-eyes-open');
    const staticHistory = !transcript.querySelector('.answer-head .logo svg');
    emitTestEvent({ type: 'agent_start' });
    const working = motion('.dh-snout');
    emitTestEvent({ type: 'message_update', assistantMessageEvent: { type: 'thinking_start' } });
    const thinking = motion('.dh-head');
    const ids = [...document.querySelectorAll('.logo svg [id]')].map(node => node.id);
    emitTestEvent({ type: 'message_end', message: { role: 'assistant', content: 'Hundetest' } });
    emitTestEvent({ type: 'agent_settled', aborted: false });
    return [idle, staticHistory, working, thinking, ids.length > 0 && ids.length === new Set(ids).size,
      transcript.lastElementChild.querySelector('.logo').dataset.motion, motion('.dh-head')];
  `), ['dhBlink', true, 'dhSniff', 'dhThinkTilt', true, 'unfold', 'dhSuccessHop'], 'dog logos animate live activity but not history');
  await until(`return transcript.lastElementChild.querySelector('.logo').dataset.motion === 'success';`, 'the dog missed a fast success');
  await until(`return !transcript.querySelector('.answer-head .logo svg');`, 'a completed answer retained its animated dog');
  await motionPreference('reduce');
  await until(`return !document.querySelector('.logo[data-motion], .logo[data-dog]');`, 'reduced motion did not switch to static images');
  assert.deepEqual(await run(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_update', assistantMessageEvent: { type: 'thinking_start' } });
    const wave = $('status-logo').childElementCount;
    emitTestEvent({ type: 'message_end', message: { role: 'assistant', content: 'Ohne Animation' } });
    emitTestEvent({ type: 'agent_settled', aborted: false });
    return [wave, document.querySelectorAll('.logo svg').length, getComputedStyle($('status-logo')).animationName];
  `), [0, 0, 'none'], 'reduced motion keeps dog logos still');
  assert.equal(await run(`
    document.querySelector('[name="dog-breed"][value="none"]').click();
    return document.querySelectorAll('.logo svg').length;
  `), 0, 'returning to Pi respects reduced motion');
  assert.equal(await run(`
    emitTestEvent({ type: 'agent_start' });
    emitTestEvent({ type: 'message_end', message: { role: 'assistant', content: ${JSON.stringify(chartReply)} } });
    const graph = reply().querySelector('.artifact-chart');
    return graph.getAnimations({subtree:true}).length;
  `), 0, 'reduced motion also disables chart entry');
  webContents.debugger.detach();
  assert.deepEqual(pageErrors, []);
  console.log('Streaming smoke test passed: stable Markdown, coalesced updates, code, selection, interactive blocks, checklists, terms, explanations, cards, comparisons and logo motion');
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); }).finally(() => clearTimeout(deadline));
