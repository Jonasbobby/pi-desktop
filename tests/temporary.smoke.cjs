// Two live Electron launches with a synthetic profile and a loopback-only model.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pdf } = require('./pdf-fixture.cjs');

const normalText = 'SYNTHETIC-NORMAL-TURN';
const tempText = 'SYNTHETIC-TEMP-TURN';
const tempDraft = 'SYNTHETIC-TEMP-DRAFT';
const normalDraft = 'SYNTHETIC-NORMAL-DRAFT';
const globalText = 'SYNTHETIC-GLOBAL-CONTEXT';
const folderText = 'SYNTHETIC-PARENT-CONTEXT';

if (!process.versions.electron) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pi-desktop-temporary-')));
  try {
    for (const phase of ['write', 'reopen']) {
      const result = spawnSync(require('electron'), [__filename, root, phase], { stdio: 'inherit', timeout: 50000, windowsHide: true });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, `temporary chat phase ${phase}`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
} else {
  const http = require('node:http');
  const { app, BrowserWindow } = require('electron');
  const [, , root, phase] = process.argv;
  const profile = path.join(root, 'profile'), config = path.join(root, 'config');
  for (const directory of [profile, config]) fs.mkdirSync(directory, { recursive: true });
  app.setPath('userData', profile);
  process.env.PI_CODING_AGENT_DIR = config;
  process.env.PI_OFFLINE = '1';
  process.env.PI_SKIP_VERSION_CHECK = '1';
  const deadline = setTimeout(() => { console.error(`Temporary chat timed out (${phase})`); app.exit(1); }, 43000);
  app.on('quit', () => clearTimeout(deadline));

  function journalContents() {
    const journals = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(file => {
      const target = path.join(dir, file.name);
      if (file.isDirectory()) return journals(target);
      return file.name.endsWith('.jsonl') ? [fs.readFileSync(target, 'utf8')] : [];
    });
    return [...journals(path.join(profile, 'sessions')), ...journals(config)];
  }
  async function until(label, check) {
    for (let attempt = 0; attempt < 160; attempt++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.fail(label);
  }

  async function verify() {
    let requests = 0;
    const server = http.createServer(async (req, res) => {
      try {
        let raw = '';
        for await (const part of req) raw += part;
        const body = JSON.parse(raw);
        assert.equal(req.url, '/v1/chat/completions');
        assert.equal(body.model, 'local-test');
        assert.ok(!body.tools?.length, 'folderless sessions do not expose tools');
        assert.ok(raw.includes(globalText) && !raw.includes(folderText), 'only global instructions are included');
        let input;
        if (raw.includes('Bitte Datei prüfen')) {
          assert.ok(raw.includes('Hallo Datei'), 'attached file text reaches the model');
          assert.ok(raw.includes('Datei: Eingefügter Text.txt') && raw.includes('  TEMP-ZWISCHENABLAGE'), 'the selected clipboard attachment reaches the model');
          assert.ok(raw.includes('Weblink: https://example.com/seite?x=1'), 'attached weblink reaches the model');
          assert.ok(raw.includes('Datei: Arbeitsblatt.pdf\\n\\n--- Seite 1 ---\\nPDF-Beispiel für Seite eins\\n\\n--- Seite 2 ---\\nPDF-Beispiel für Seite zwei'), 'the model receives PDF text with original page numbers');
          assert.ok(!raw.includes('%PDF-') && !raw.includes('JVBERi'), 'no PDF bytes reach the model');
          input = 'Bitte Datei prüfen';
        } else input = raw.includes(tempText) ? tempText : normalText;
        assert.ok(raw.includes(input));
        if (input === tempText) assert.ok(!raw.includes(normalText));
        requests++;
        const result = (delta, cause = null) => `data: ${JSON.stringify({ id: 'fixture', object: 'chat.completion.chunk', created: 1,
          model: 'local-test', choices: [{ index: 0, delta, finish_reason: cause }] })}\n\n`;
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.end(result({ role: 'assistant', content: `Fixture reply ${input}\n\n- [ ] Aufgabe eins\n- [x] Aufgabe zwei` }) + result({}, 'stop') + 'data: [DONE]\n\n');
      } catch (error) {
        console.error(error);
        res.writeHead(500).end();
        app.exit(1);
      }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const provider = 'loopback-fixture';
    fs.writeFileSync(path.join(config, 'models.json'), JSON.stringify({ providers: { [provider]: {
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: 'openai-completions', apiKey: 'fixture', models: [
        { id: 'local-test', name: 'Lokales Testmodell', contextWindow: 32000, maxTokens: 2048, input: ['text', 'image'],
          cost: { input: 1.2, output: 4, cacheRead: 0, cacheWrite: 0 } },
        { id: 'local-sparse', name: 'Lokales Testmodell', contextWindow: 16000, maxTokens: 1024, input: ['text'] },
        ...(phase === 'reopen' ? [{ id: 'local-added', name: 'Neues Testmodell', contextWindow: 16000, maxTokens: 1024, input: ['text'] }] : []),
      ],
    } } }));
    fs.writeFileSync(path.join(config, 'settings.json'), JSON.stringify({ defaultProvider: provider, defaultModel: 'local-test' }));
    fs.writeFileSync(path.join(config, 'AGENTS.md'), globalText);
    fs.writeFileSync(path.join(profile, 'AGENTS.md'), folderText);
    require('../main.cjs');
    await until('Desktop did not load', () => BrowserWindow.getAllWindows().some(win => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()));
    const window = BrowserWindow.getAllWindows()[0];
    const run = script => window.webContents.executeJavaScript(`(async () => {
      const $ = id => document.getElementById(id);
      const input = value => { $('draft').value = value; $('draft').dispatchEvent(new Event('input')); };
      ${script}
    })()`, true);
    const workspace = label => until(`${label} did not become ready`, () => run(`return $('title').textContent === '${label}' && !$('new').disabled;`));
    const openTemporary = async (keyboard = false) => {
      if (keyboard) {
        window.focus();
        await run("if ($('navigation').hidden) $('navigation-toggle').click(); $('new').focus();");
        const press = keyCode => {
          window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
          if (keyCode === 'Enter') window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
          window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
        };
        press('Tab');
        await until('Tab did not focus the temporary chat button', () => run("return document.activeElement === $('temporary-open');"));
        press('Enter');
      } else await run("$('temporary-open').click();");
      await workspace('Temporär');
      assert.equal(await run("return $('temporary-open').getAttribute('aria-current');"), 'true');
    };
    const send = async text => {
      await run(`input(${JSON.stringify(text)}); if ($('send').disabled) throw new Error('Fixture model not ready'); $('send').click();`);
      await until('Chat did not settle with a model reply', () => run(`return $('chat').textContent.includes('Fixture reply ${text}') && !$('new').disabled;`));
    };
    const clean = () => run(`return [$('chat').childElementCount, $('draft').value, $('attachments').childElementCount];`);
    await workspace('Allgemein');
    const model = JSON.stringify([provider, 'local-sparse']);
    const stagedUses = [[model, 'medium'], [model, 'advanced']];
    const changes = [[model, ['medium', 'advanced']]];
    const allowed = [JSON.stringify([provider, 'local-test'])];
    if (phase === 'reopen') {
      await run("$('settings-open').click(); $('models-open').click();");
      assert.deepEqual(await run(`return [...$('models-list').querySelectorAll('.model-filter-item')].map(label =>
        [label.textContent.includes('Neues Testmodell'), label.querySelector('input').checked]).sort();`),
        [[false, true], [false, true], [true, false]], 'new models stay unchecked across a restart');
      await run("$('settings-close').click();");
    }
    if (phase === 'write') {
      const initial = await run("return window.pi['subagent-policy']();");
      assert.equal(initial.mode, 'selected');
      assert.deepEqual([...initial.allowed].sort(), [...allowed, model].sort(), 'the former provider default becomes a fixed selection');
      const savePolicy = (mode, list) => run(`return window.pi['subagent-policy-save'](${JSON.stringify({ mode, allowed: list })});`);
      const saveUses = changes => run(`return window.pi['subagent-policy-save'](${JSON.stringify({ mode: 'selected', allowed, changes })});`);
      await assert.rejects(saveUses([[model, ['invalid']]]), /Ungültige Einsatzstufen/);
      assert.deepEqual(await run("return window.pi['subagent-policy']();"), initial, 'invalid tiers leave permissions unchanged');
      const used = await saveUses(changes);
      assert.deepEqual(used, { mode: 'selected', allowed, uses: stagedUses }, 'permissions and tiers are saved together');
      assert.deepEqual((await saveUses([[model, ['advanced']]])).uses, [stagedUses[1]], 'deselecting removes only one tier');
      const reset = await saveUses([[model, []]]);
      assert.deepEqual(reset, { mode: 'selected', allowed, uses: [] }, 'automatic removes the assignment');
      await saveUses(changes);
      await assert.rejects(savePolicy('all', allowed), /einzeln freigeben/);
      await savePolicy('selected', []);
    }
    assert.deepEqual(await run("return window.pi['subagent-policy']();"), { mode: 'selected', allowed: [], uses: stagedUses },
      'changing the allowed pool or restarting does not erase the assignment');
    await run("$('usage-open').click();");
    await until('Active model details not loaded', () => run("return $('usage-model').textContent.includes('32.000 Tokens');"));
    assert.deepEqual(await run(`
      const model = $('usage-model').textContent;
      return [model.includes('Modell-IDlocal-test'), model.includes('2.048 Tokens'), model.includes('Bilder als EingabeJa'),
        model.includes('Eingabe: 1,20'), model.includes('Verfügbare DenkstufenAus'),
        $('usage-limits').textContent.includes('Noch kein zeitbezogenes Kontingent')];
    `), [true, true, true, true, true, true]);
    await run("$('usage-close').click();");
    if (phase === 'write') {
      const chooseModel = async id => {
        await run(`
          $('model').querySelector('.picker-trigger').click();
          [...$('model-options').querySelectorAll('[role=option]')].find(item => item.textContent.endsWith('/${id}')).click();
        `);
        await until(`Model ${id} not selected`, () => run(`return !$('usage-open').disabled && $('model').querySelector('.picker-trigger').title.endsWith('/${id}');`));
      };
      await chooseModel('local-sparse');
      await run("$('usage-open').click();");
      await until('New model details not loaded', () => run("return $('usage-model').textContent.includes('16.000 Tokens');"));
      assert.deepEqual(await run(`
        const model = $('usage-model').textContent;
        return [model.includes('Modell-IDlocal-sparse'), model.includes('Bilder als EingabeNein'), model.includes('TokensNicht verfügbar')];
      `), [true, true, true]);
      await run("$('usage-close').click();");
      await chooseModel('local-test');
    }
    const recent = path.join(profile, 'projects.json');
    const checklistsFile = path.join(profile, 'chat-checklists.json');
    const recentBefore = fs.readFileSync(recent, 'utf8');
    if (phase === 'write') {
      await send(normalText);
      const beforeChecklistToggle = requests;
      await run("document.querySelector('.answer-checklist-box').click();");
      await until('Normal checklist did not toggle and persist', () =>
        run("return document.querySelector('.answer-checklist-count')?.textContent === 'Alle 2 erledigt';")
        .then(ok => ok && fs.existsSync(checklistsFile)));
      assert.equal(requests, beforeChecklistToggle, 'toggling a checklist never sends a model request');
      await run(`input('${normalDraft}');`);
      await openTemporary(true);
      assert.deepEqual(await clean(), [0, '', 0]);
      assert.deepEqual(await run("return [!$('temporary-notice').hidden, $('chat-search').hidden, $('chat-more').hidden, (await window.pi.chats()).chats.length];"), [true, true, true, 0]);
      const submittedBefore = requests;
      const rejectExport = await run("return window.pi.prompt('/export').then(() => '', error => error.message);");
      assert.match(rejectExport, /temporären Chat nicht verfügbar/);
      const rejectTempChecklist = await run("return window.pi['chat-checklist-set']('pi-desktop:temporary', 'temp', 'c1:01234567:1:m:01234567:0', true).then(() => '', error => error.message);");
      assert.match(rejectTempChecklist, /Temporäre Chats werden nicht gespeichert/);
      assert.equal(requests, submittedBefore);
      await send(tempText);
      const checklistsBeforeTempToggle = fs.readFileSync(checklistsFile, 'utf8');
      await run("document.querySelector('.answer-checklist-box').click();");
      assert.equal(await run("return document.querySelector('.answer-checklist-count')?.textContent;"), 'Alle 2 erledigt',
        'temporary chat checklists still toggle in memory');
      assert.equal(fs.readFileSync(checklistsFile, 'utf8'), checklistsBeforeTempToggle,
        'temporary chat checklist toggle never writes to disk');
      await run(`
        input('${tempDraft}');
        const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
        const png = await new Promise(resolve => canvas.toBlob(resolve));
        const data = new DataTransfer(); data.items.add(new File([png], 'fixture.png', { type: 'image/png' }));
        $('image-files').files = data.files; $('image-files').dispatchEvent(new Event('change'));
        $('scroll').dispatchEvent(new Event('scroll'));
      `);
      await until('Screenshot did not attach', () => run("return $('attachments').childElementCount === 1;"));
      await run("document.querySelector('.project-open-button[title^=Allgemein]').click();");
      await workspace('Allgemein');
      assert.equal(await run("return $('draft').value;"), normalDraft);
      assert.match(await run("return $('chat').textContent;"), new RegExp(normalText));
      await until('Persisted normal checklist did not restore after returning from temporary chat', () =>
        run("return document.querySelector('.answer-checklist-count')?.textContent === 'Alle 2 erledigt';"));
      await openTemporary();
      assert.deepEqual(await clean(), [0, '', 0]);
      await send(tempText);
      await run(`input('${tempDraft}'); $('new').click();`);
      await until('New temporary chat did not reset the transcript', () => run("return !$('new').disabled && !$('chat').childElementCount && !$('draft').value;"));
      await send(tempText);
      await run(`input('${tempDraft}');`);
      assert.equal(requests, 4);
      await run(`{
        const files = new DataTransfer();
        files.items.add(new File(['Hallo Datei'], 'notiz.txt', { type: 'text/plain' }));
        $('text-files').files = files.files;
        $('text-files').dispatchEvent(new Event('change'));
      }`);
      await until('File attachment did not appear', () => run("return $('attachments').textContent.includes('notiz.txt');"));
      await run("$('attach').click(); [...$('context-menu').querySelectorAll('button')].find(button => button.textContent === 'Weblink…').click();");
      await until('Weblink dialog did not open', () => run("return $('link-attach').open;"));
      await run("$('link-url').value = 'https://example.com/seite?x=1'; $('link-form').dispatchEvent(new Event('submit', { cancelable: true }));");
      await until('Weblink chip did not appear', () => run("return $('attachments').textContent.includes('example.com');"));
      await run(`{
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', '  TEMP-ZWISCHENABLAGE\\n'.repeat(220));
        $('draft').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
        $('paste-text-attach').click();
      }`);
      const dropPdf = (source, name) => run(`
        const files = new DataTransfer();
        const bytes = Uint8Array.from(atob('${source.toString('base64')}'), ch => ch.charCodeAt(0));
        files.items.add(new File([bytes], '${name}', { type: 'application/pdf' }));
        document.querySelector('main').dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }));
        return [$('attachment-status').hidden, $('draft').disabled, $('send').disabled];
      `);
      await dropPdf(Buffer.from('Kein PDF'), 'Kaputt.pdf');
      await until('Invalid PDF was not rejected', () => run("return $('attachment-error').textContent.includes('PDF konnte nicht gelesen') && $('attachment-status').hidden;"));
      await dropPdf(pdf([null]), 'Scan.pdf');
      await until('Scan without text was not rejected', () => run("return $('attachment-error').textContent.includes('Kein auslesbarer Text') && $('attachment-status').hidden;"));
      assert.deepEqual(await run("return [$('draft').value, $('attachments').childElementCount, $('chat-search').hidden];"), [tempDraft, 3, true]);
      assert.deepEqual(await dropPdf(pdf([['PDF-Beispiel für Seite eins'], ['PDF-Beispiel für Seite zwei']]), 'Arbeitsblatt.pdf'), [false, false, true],
        'the loading indicator is shown and the composer stays editable while sending is blocked');
      await until('PDF text attachment did not appear', () => run("return $('attachments').textContent.includes('PDF-TextArbeitsblatt.pdf') && $('attachment-status').hidden;"));
      assert.equal(await run("return $('attachments').childElementCount;"), 4);
      await run("input('Bitte Datei prüfen'); $('send').click();");
      await until('Attachment reply did not arrive', () => run("return $('chat').textContent.includes('Fixture reply Bitte Datei prüfen') && !$('new').disabled;"));
      assert.equal(requests, 5);
      assert.deepEqual(await clean(), [4, '', 0], 'attachments were consumed by the temporary send');
    } else {
      assert.match(await run("return $('chat').textContent;"), new RegExp(normalText));
      assert.equal(await run("return $('draft').value;"), normalDraft);
      await until('Persisted checklist state did not survive Electron restart', () =>
        run("return document.querySelector('.answer-checklist-count')?.textContent === 'Alle 2 erledigt';"));
      await openTemporary();
      assert.deepEqual(await clean(), [0, '', 0]);
      assert.equal(requests, 0);
    }
    assert.equal(fs.readFileSync(recent, 'utf8'), recentBefore);
    assert.equal(await run(`return (await window.pi['chat-search']('${tempText}')).hits.length;`), 0);
    assert.equal(await run(`return (await window.pi['chat-search']('${normalText}')).hits.length;`), 1);
    const journals = journalContents();
    assert.equal(journals.length, 1);
    assert.match(journals[0], new RegExp(normalText));
    assert.ok(journals[0].includes('- [ ] Aufgabe eins'), 'toggling a checklist never mutates the Pi session JSONL');
    assert.ok(!fs.readFileSync(checklistsFile, 'utf8').includes('pi-desktop:temporary'), 'temporary checklist states never reach disk');
    assert.ok(!journals[0].includes(tempText) && !journals[0].includes(tempDraft) && !journals[0].includes('Hallo Datei') && !journals[0].includes('TEMP-ZWISCHENABLAGE') && !journals[0].includes('PDF-Beispiel'));
    const storage = await run('return Object.entries(localStorage);');
    assert.ok(!JSON.stringify(storage).includes(tempDraft));
    assert.ok(!storage.some(([key]) => (key.startsWith('pi-desktop-draft:') || key.startsWith('pi-desktop-chat-position:')) && key.includes('pi-desktop:temporary')));
    server.close();
    console.log(`Temporary chat phase ${phase} passed`);
    app.quit();
  }
  verify().catch(error => { console.error(error); app.exit(1); });
}
