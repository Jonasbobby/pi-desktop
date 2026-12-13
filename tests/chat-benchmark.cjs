// npm run benchmark:chat -- [older git ref] [newer git ref or working]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

if (process.versions.electron) runSample();
else compare();

function compare() {
  const { execFileSync, spawnSync } = require('node:child_process');
  const repo = join(__dirname, '..'), refs = process.argv.slice(2);
  assert.ok(refs.length === 0 || refs.length === 2, 'Supply two Git refs, or none for the standard comparison.');
  const selected = refs.length ? refs : ['v1.18.7', 'v1.18.10'];
  const trials = Number(process.env.PI_BENCH_TRIALS || 3);
  assert.ok(Number.isInteger(trials) && trials >= 1 && trials <= 7 && trials % 2, 'PI_BENCH_TRIALS must be 1, 3, 5 or 7.');
  const git = (args, options = {}) => execFileSync('git', args, { cwd: repo, ...options });
  const root = fs.mkdtempSync(join(tmpdir(), 'pi-chat-benchmark-')), links = [];
  try {
    const sources = selected.map((ref, index) => {
      const working = ref === 'working';
      const commit = git(['rev-parse', '--verify', '--end-of-options', `${working ? 'HEAD' : ref}^{commit}`], { encoding: 'utf8' }).trim();
      const directory = join(root, `source-${index}`);
      fs.mkdirSync(directory);
      if (working) {
        // Copy only tracked regular files: never bring local settings, accounts or chat history into the benchmark.
        for (const name of git(['ls-files', '-z', '--deduplicate'], { encoding: 'utf8' }).split('\0').filter(Boolean)) {
          const from = join(repo, name), to = join(directory, name);
          if (!fs.lstatSync(from, { throwIfNoEntry: false })?.isFile()) continue;
          fs.mkdirSync(require('node:path').dirname(to), { recursive: true });
          fs.copyFileSync(from, to);
        }
      } else {
        const archive = git(['archive', '--format=tar', commit], { maxBuffer: 16 * 1024 * 1024 });
        execFileSync('tar', ['-xf', '-'], { cwd: directory, input: archive });
      }
      const lock = JSON.parse(fs.readFileSync(join(directory, 'package-lock.json'), 'utf8'));
      const packages = { ...lock.packages };
      delete packages[''];
      assert.deepEqual(packages, installedPackages(repo), 'Compare versions with the same dependency tree as this checkout.');
      const link = join(directory, 'node_modules');
      fs.symlinkSync(fs.realpathSync(join(repo, 'node_modules')), link, 'junction');
      links.push(link);
      return { ref, commit, directory };
    });
    const samples = [];
    console.log(`Electron ${require('electron/package.json').version} · ${trials} trial(s) per case · about 1180 × 800 CSS px`);
    for (const { ref, commit } of sources) console.log(`${ref}: ${commit.slice(0, 10)}${ref === 'working' ? ' + working tree' : ''}`);
    for (let trial = 0; trial < trials; trial++) {
      const order = trial % 2 ? [...sources].reverse() : sources;
      for (const count of [500, 2000]) {
        for (const source of order) {
          const slot = join(root, `sample-${samples.length}`);
          fs.mkdirSync(slot);
          const result = spawnSync(require('electron'), [__filename, source.directory, slot, String(count)], {
            timeout: 45000, stdio: 'inherit',
          });
          if (result.error) throw result.error;
          assert.equal(result.status, 0, `Benchmark failed for ${source.ref}, ${count} messages.`);
          const metrics = JSON.parse(fs.readFileSync(join(slot, 'result.json'), 'utf8'));
          samples.push({ ref: source.ref, count, ...metrics });
          console.log(`${source.ref} · ${count} · trial ${trial + 1}: open ${Math.round(metrics.open.elapsed)} ms, stream p95 ${metrics.stream.p95.toFixed(1)} ms`);
        }
      }
    }
    const columns = [];
    for (const source of sources) for (const count of [500, 2000]) {
      const own = samples.filter(sample => sample.ref === source.ref && sample.count === count);
      const select = (name, field) => own.map(sample => sample[name][field]);
      const mid = (name, field) => median(select(name, field));
      columns.push({
        ref: source.ref, messages: count,
        'first task (ms)': Math.round(mid('open', 'synchronous')), 'open ready (ms)': Math.round(mid('open', 'elapsed')),
        'open max task (ms)': mid('open', 'maxTask'), 'stream (ms)': Math.round(mid('stream', 'elapsed')), 'stream p95 (ms)': Number(mid('stream', 'p95').toFixed(1)),
        'frames >50 ms': mid('stream', 'slowFrames'), 'frame samples': mid('stream', 'frames'),
        'long tasks': mid('stream', 'longTasks'), 'max long task (ms)': mid('stream', 'maxTask'),
        'reopen drift max (px)': Math.round(Math.max(...select('anchors', 'reopenDrift'))),
        'reading drift max (px)': Math.round(Math.max(...select('anchors', 'tailDrift'))),
      });
    }
    console.table(columns);
    console.log('Ticks and long tasks are renderer proxies, not GPU frame counts. Medians except drift (max).');
  } finally {
    for (const link of links) {
      if (process.platform === 'win32') fs.rmdirSync(link);
      else fs.unlinkSync(link);
    }
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

function installedPackages(repo) {
  const { packages } = JSON.parse(fs.readFileSync(join(repo, 'package-lock.json'), 'utf8'));
  delete packages[''];
  return packages;
}
function median(values) {
  if (values.some(value => value === null)) return null;
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

function runSample() {
  const { app, BrowserWindow } = require('electron');
  const [source, slot, size] = process.argv.slice(-3), count = Number(size);
  app.setPath('userData', slot);
  app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: true, width: 1180, height: 800, useContentSize: true,
      webPreferences: { preload: join(__dirname, 'benchmark-fixture.cjs'), partition: 'benchmark',
        sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    const { webContents } = window;
    webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => callback({ cancel: true }));
    await window.loadFile(join(source, 'index.html'));
    window.focus();
    const run = script => webContents.executeJavaScript(script);
    await run(`new Promise((resolve, reject) => {
      const until = performance.now() + 4000;
      function poll() {
        if (document.getElementById('status')?.textContent === 'Bereit') resolve();
        else if (performance.now() > until) reject(new Error('Fixture did not start'));
        else setTimeout(poll, 15);
      }
      poll();
    })`);
    await run(`${fs.readFileSync(join(__dirname, 'chat-benchmark-workload.js'), 'utf8')}\nvoid 0;`);
    assert.equal(await run('document.visibilityState'), 'visible');
    const [width, height] = await run('[innerWidth, innerHeight]');
    assert.ok(Math.abs(width - 1180) <= 5 && Math.abs(height - 800) <= 5, `Unexpected viewport: ${width} × ${height}`);
    const open = await run(`chatBenchmark.open(${count})`);
    assert.equal(open.rendered, count);
    const anchors = await run('chatBenchmark.anchors()');
    await run('chatBenchmark.focus()');
    webContents.debugger.attach('1.3');
    const point = await run('chatBenchmark.point()');
    const streamWork = run('chatBenchmark.stream()');
    await new Promise(resolve => setTimeout(resolve, 120));
    for (let i = 0; i < 32; i++) {
      await webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY: 28 });
      await new Promise(resolve => setTimeout(resolve, 22));
    }
    const stream = await streamWork;
    webContents.debugger.detach();
    assert.ok(stream.frames > 10 && stream.scrollTravel > 100, 'The fixture must render frames and actually scroll.');
    fs.writeFileSync(join(slot, 'result.json'), JSON.stringify({ open, anchors, stream }));
    app.exit(0);
  }).catch(error => { console.error(error); app.exit(1); });
}