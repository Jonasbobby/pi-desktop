globalThis.chatBenchmark = (() => {
  const viewport = document.getElementById('scroll'), transcript = document.getElementById('chat');
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function painted() { await frame(); await frame(); }
  async function waitForHistory() {
    const indicator = document.getElementById('chat-loading');
    const deadline = performance.now() + 15000;
    while (indicator && !indicator.hidden) {
      if (performance.now() > deadline) throw new Error('Chat history did not finish loading.');
      await frame();
    }
  }

  function assets() {
    const canvas = document.createElement('canvas');
    canvas.width = 120; canvas.height = 80;
    const context = canvas.getContext('2d');
    context.fillStyle = '#5533aa'; context.fillRect(0, 0, 120, 80);
    context.fillStyle = '#fff'; context.font = '18px sans-serif'; context.fillText('Pi Test', 12, 45);
    const data = canvas.toDataURL('image/png').split(',')[1];
    const code = Array.from({ length: 44 }, (_, i) => `const value${i} = calculate(${i}, 'fixture');`).join('\n');
    const chart = JSON.stringify({ type: 'bar', title: 'Testdaten', data: Array.from({ length: 8 }, (_, i) => ({ label: `Punkt ${i}`, value: (i * 13) % 17 })) });
    const tool = 'Werkzeugausgabe mit mehreren Zeilen.\n'.repeat(650);
    return { data, code, chart, tool };
  }
  const media = assets(), origin = 1700000000000;
  const text = value => ({ type: 'text', text: value });
  function history(count) {
    return Array.from({ length: count }, (_, i) => {
      const timestamp = origin + i;
      if (i % 41 === 8) return { role: 'toolResult', timestamp, toolCallId: `fixture-${i}`, toolName: 'Benchmark', content: [text(media.tool)] };
      if (i % 31 === 7) return { role: 'assistant', timestamp, content: [text(`Nachricht ${i}\n\n\x60\x60\x60js\n${media.code}\n\x60\x60\x60`)] };
      if (i % 37 === 5) return { role: 'assistant', timestamp, content: [text(`Nachricht ${i}\n\n\x60\x60\x60pi-chart\n${media.chart}\n\x60\x60\x60`)] };
      if (i % 29 === 3) return { role: 'user', timestamp, content: [text(`Nachricht ${i}: Synthetisches Bild.`), { type: 'image', data: media.data, mimeType: 'image/png' }] };
      if (i % 2 === 0) return { role: 'user', timestamp, content: [text(`Nachricht ${i}: Eine Frage zum lokalen Testverlauf.`)] };
      return { role: 'assistant', timestamp, content: [text(`Nachricht ${i}: **Antwort** mit Absatz und \x60Code\x60.\n\n- Erster Eintrag\n- Zweiter Eintrag\n\nEin weiterer Absatz für den Umbruch.`)] };
    });
  }

  function measure() {
    const frames = [], tasks = [];
    const observer = PerformanceObserver.supportedEntryTypes.includes('longtask') ? new PerformanceObserver(list => tasks.push(...list.getEntries())) : null;
    observer?.observe({ type: 'longtask' });
    const start = performance.now();
    let previous = start, scheduled;
    function tick(now) {
      if (now > previous) { frames.push(now - previous); previous = now; }
      scheduled = requestAnimationFrame(tick);
    }
    scheduled = requestAnimationFrame(tick);
    return {
      start,
      async finish() {
        await painted();
        const elapsed = performance.now() - start;
        await wait(0);
        cancelAnimationFrame(scheduled);
        if (observer) { tasks.push(...observer.takeRecords()); observer.disconnect(); }
        const observedTasks = tasks.filter(task => task.startTime + task.duration > start && task.startTime < start + elapsed);
        const sorted = frames.toSorted((a, b) => a - b);
        return {
          elapsed, frames: frames.length, slowFrames: frames.filter(ms => ms > 50).length,
          p95: sorted.at(Math.max(0, Math.ceil(sorted.length * 0.95) - 1)) ?? 0,
          longTasks: observer ? observedTasks.length : null,
          maxTask: observer ? Math.max(0, ...observedTasks.map(task => task.duration)) : null,
        };
      },
    };
  }

  let messages;
  async function open(count) {
    benchmarkFixture.snapshot('warmup', history(48));
    await painted();
    messages = history(count);
    const meter = measure();
    benchmarkFixture.snapshot('measured', messages);
    const synchronous = performance.now() - meter.start;
    await waitForHistory();
    await Promise.all(Array.from(transcript.querySelectorAll('img'), image => image.decode().catch(() => undefined)));
    return { ...await meter.finish(), synchronous, rendered: transcript.childElementCount };
  }
  const offset = node => node.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
  const maxScroll = () => viewport.scrollHeight - viewport.clientHeight;
  function move(node, y) { viewport.scrollTop += offset(node) - y; }
  const emit = event => benchmarkFixture.event(event);
  function delta(value) { emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: value } }); }
  function finish(source) { emit({ type: 'message_end', message: { role: 'assistant', timestamp: origin + 100000, content: [text(source)] } }); }

  async function anchors() {
    // Use a row with text and a stable ordinal; no runtime-private IDs are needed here.
    const index = Math.floor(messages.length * 0.4) & ~1;
    const target = () => transcript.children[index];
    move(target(), -19);
    await painted();
    const original = offset(target());
    benchmarkFixture.snapshot('other', history(32));
    benchmarkFixture.snapshot('measured', messages);
    await waitForHistory();
    await painted();
    const reopenDrift = Math.abs(offset(target()) - original);

    viewport.scrollTop = maxScroll() - 50;
    await painted();
    const top = viewport.getBoundingClientRect().top;
    const visible = Array.from(transcript.children).find(node => node.getBoundingClientRect().bottom > top);
    const before = offset(visible);
    const reply = 'Laufende Antwort: ein weiterer Absatz.\n\n'.repeat(32);
    delta(reply);
    await painted();
    const tailDrift = Math.abs(offset(visible) - before);
    finish(reply);
    await painted();
    return { reopenDrift, tailDrift };
  }
  async function stream() {
    viewport.scrollTop = maxScroll() * 0.35;
    await painted();
    const initialTop = viewport.scrollTop;
    const meter = measure();
    let source = Array.from({ length: 96 }, (_, i) => `Absatz ${i}: Ein **vorhandener Block** bleibt beim Schreiben stehen.`).join('\n\n');
    source += `\n\n\x60\x60\x60js\n${media.code}\n\x60\x60\x60\n\nNeue Zeile`;
    delta(source);
    for (let i = 0; i < 68; i++) {
      await wait(19);
      const next = i % 4 === 3 ? '\n\nNeuer Absatz.' : ` Stück ${i}`;
      source += next;
      delta(next);
    }
    finish(source);
    return { ...await meter.finish(), scrollTravel: viewport.scrollTop - initialTop };
  }

  return { open, anchors, stream, focus: () => viewport.focus({ preventScroll: true }), point() {
    const rect = viewport.getBoundingClientRect();
    return { x: Math.round(rect.left + rect.width * 0.6), y: Math.round(rect.top + rect.height * 0.55) };
  } };
})();
