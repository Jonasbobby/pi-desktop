const assert = require('node:assert/strict');

// Called by the chat-position smoke test. Both mouse and keyboard input travel through Chromium.
async function verifyLiveScroll(window, run) {
  const { webContents } = window;
  async function until(script, label) {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (await run(script)) return;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.fail(label);
  }
  const layout = () => run(`await new Promise(resolve => {
    const observer = new ResizeObserver(() => { observer.disconnect(); setTimeout(resolve, 0); });
    observer.observe(transcript);
  });`);
  const wheel = async (target, deltaY) => {
    const [x, y] = await run(`const rect = (${target}).getBoundingClientRect();
      return [Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2)];`);
    await webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });
  };
  const jumpHidden = "document.getElementById('chat-jump-end').hidden";
  await run(`testScrollState('Live', 6);`);
  await run(`event(6, 'Neue Antwort am Ende');`);
  await layout();
  assert.equal(await run(`return atEnd() && ${jumpHidden};`), true, 'new messages follow a reader already at the bottom');

  webContents.debugger.attach('1.3');
  await wheel('viewport', -42);
  await until(`return !atEnd() && !${jumpHidden};`, 'the user can scroll up with the mouse wheel');
  const near = await run('return viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;');
  assert.ok(near < 100, 'the test scrolls within the old 100px follow threshold');
  const before = await run('return viewport.scrollTop;');
  await run(`emitTestEvent({ type: 'message_update', chatGeneration: 6, assistantMessageEvent: {
    type: 'text_delta', contentIndex: 0, delta: 'Live-Text\\n\\n'.repeat(12)
  } });`);
  await until("return transcript.lastElementChild.textContent.includes('Live-Text');", 'the streamed text was rendered');
  await layout();
  assert.ok(Math.abs((await run('return viewport.scrollTop;')) - before) <= 2, 'streaming does not pull the reader back to the bottom');
  await run(`event(6, 'Live-Text fertig'); move('Live#30', -13);`);
  await layout();
  async function assertReading(label) {
    const drift = Math.abs(await run("return offset('Live#30') + 13;"));
    assert.ok(drift <= 2, `${label} changed the visible anchor by ${drift} px`);
  }
  await run(`
    const canvas = document.createElement('canvas');
    canvas.width = 40; canvas.height = 120;
    const image = new Image(); image.alt = '';
    transcript.firstElementChild.append(image);
    image.src = canvas.toDataURL();
    await image.decode();
  `);
  await layout();
  await assertReading('image loading above the viewport');
  await run(`
    const details = document.createElement('details'); details.id = 'scroll-test-details';
    const heading = document.createElement('summary'); heading.textContent = 'Testwerkzeug';
    const pre = document.createElement('pre'); pre.textContent = 'Ausgabe\\n'.repeat(16);
    details.append(heading, pre); transcript.firstElementChild.after(details);
    details.open = true;
  `);
  await layout();
  await assertReading('opening a tool above the viewport');
  await run(`document.getElementById('scroll-test-details').open = false;`);
  await layout();
  await assertReading('closing a tool above the viewport');
  // Obsidian removes the card padding. The visible line, not the former border, stays put.
  const headingOffset = () => run(`
    const answer = Array.from(transcript.children).find(item => item.textContent.includes('Live#30:'));
    return answer.querySelector('.answer-name').getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  `);
  const beforeTheme = await headingOffset();
  await run(`document.querySelector('.theme-option[value=obsidian]').click();`);
  await layout();
  assert.ok(Math.abs(await headingOffset() - beforeTheme) <= 2, 'Obsidian-Glas preserves the visible answer heading');
  await run(`document.querySelector('.theme-option[value=standard]').click();`);
  await layout();
  await assertReading('returning to the standard transcript');

  await run(`
    const draft = document.getElementById('draft');
    draft.value = 'Entwurf\\n'.repeat(24); draft.dispatchEvent(new Event('input'));
    emitTestEvent({ type: 'queue_update', chatGeneration: 6, followUp: ['Wartet'] });
  `);
  await layout();
  await assertReading('composer and activity changing the viewport height');
  window.setContentSize(730, 640);
  await until('return innerWidth < 760;', 'the viewport was resized');
  await layout();
  await assertReading('reflow in a narrower window');
  await run(`document.querySelector('.theme-option[value=terminal]').click();`);
  await layout();
  await assertReading('changing the UI font');

  await run(`move('Live#34', -65);`);
  await layout();
  assert.equal(await run(`
    const card = Array.from(transcript.children).find(item => item.textContent.includes('Live#34:'));
    const box = card.getBoundingClientRect(), view = viewport.getBoundingClientRect();
    const caret = document.caretRangeFromPoint(box.left + 16, view.top + 2);
    if (!caret || !card.contains(caret.startContainer) || !caret.startContainer.textContent.includes('Live#34:')) return false;
    window.fixtureReadingLine = { caret, offset: caret.getBoundingClientRect().top - view.top };
    return true;
  `), true, 'the second resize begins partway through a wrapped paragraph');
  window.setContentSize(1000, 640);
  await until('return innerWidth > 900;', 'the viewport was widened');
  await layout();
  const lineDrift = await run(`const { caret, offset: before } = window.fixtureReadingLine;
    return Math.abs(caret.getBoundingClientRect().top - viewport.getBoundingClientRect().top - before);`);
  assert.ok(lineDrift <= 2, `word wrap shifted the reading line by ${lineDrift} px`);

  await run(`document.getElementById('chat-jump-end').click();`);
  assert.equal(await run(`return atEnd() && ${jumpHidden} && document.activeElement === viewport;`), true);
  const earlier = await run('return viewport.scrollTop;');
  await run(`
    const pre = document.createElement('pre'); pre.id = 'scroll-test-nested';
    pre.style.maxHeight = '88px'; pre.textContent = 'Innerer Verlauf\\n'.repeat(28);
    transcript.append(pre);
  `);
  await layout();
  const atTail = await run(`document.getElementById('scroll-test-nested').scrollTop = 100;
    return atEnd() && viewport.scrollTop > ${earlier};`);
  assert.equal(atTail, true, 'layout changes keep a following reader at the end');
  await wheel("document.getElementById('scroll-test-nested')", -36);
  await until("return document.getElementById('scroll-test-nested').scrollTop < 100;", 'nested output can scroll independently');
  assert.equal(await run(`return atEnd() && ${jumpHidden};`), true, 'scrolling a nested output does not detach the chat');

  await run('viewport.focus({ preventScroll: true }); viewport.scrollTop -= 45;');
  await until(`return !atEnd() && !${jumpHidden};`, 'main viewport can move away from the bottom');
  await webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  await webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
  await until(`return atEnd() && ${jumpHidden};`, 'moving back to the end by keyboard resumes follow mode');
  webContents.debugger.detach();

  // Shrinking a transcript underneath a reader can put the viewport at the end by clamping alone.
  await run(`viewport.scrollTop -= 25;`);
  await until(`return !${jumpHidden};`, 'moving up leaves follow mode');
  await run(`transcript.lastElementChild.remove(); transcript.lastElementChild.remove();`);
  await layout();
  assert.equal(await run(`return atEnd() && !${jumpHidden};`), true, 'clamping is not an intentional return to the end');
  await run(`event(6, 'Später eingefügt.'.repeat(45));`);
  await layout();
  assert.equal(await run(`return !atEnd() && !${jumpHidden};`), true, 'new content does not reattach after clamping');
  console.log('Live scroll verified with wheel, keyboard, streaming, images, tools, resizing and theme changes');
}

module.exports = { verifyLiveScroll };
