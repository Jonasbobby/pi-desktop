// Run with npm run test:themes. Exercise each color through the real settings controls.
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { app, BrowserWindow } = require('electron');

const profile = mkdtempSync(join(tmpdir(), 'pi-desktop-theme-combinations-'));
app.setPath('userData', profile);
app.on('quit', () => {
  try { rmSync(profile, { recursive: true }); } catch { /* Chromium may still hold test files open. */ }
});
const deadline = setTimeout(() => { console.error('Theme combination test timed out'); app.exit(1); }, 30000);

app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: {
    preload: join(__dirname, 'responsive-fixture.cjs'),
    partition: 'theme-combinations', sandbox: true, contextIsolation: true, backgroundThrottling: false
  } });
  await window.loadFile(join(__dirname, '..', 'index.html'));
  const result = await window.webContents.executeJavaScript(`(() => {
    const root = document.documentElement;
    const accents = [...document.querySelectorAll('input[name="desktop-accent"]')];
    const logos = new Set();
    const parse = value => {
      const numbers = value.match(/-?[0-9.]+/g).map(Number);
      if (!value.startsWith('oklch')) return numbers.slice(0, 3);
      let [l, c, h] = numbers;
      if (l > 1) l /= 100;
      if (c > 1) c /= 100;
      const angle = h * Math.PI / 180, a = c * Math.cos(angle), b = c * Math.sin(angle);
      const cubes = [l + .3963377774 * a + .2158037573 * b, l - .1055613458 * a - .0638541728 * b,
        l - .0894841775 * a - 1.291485548 * b].map(v => v ** 3);
      const linear = [
        +4.0767416621 * cubes[0] - 3.3077115913 * cubes[1] + .2309699292 * cubes[2],
        -1.2684380046 * cubes[0] + 2.6097574011 * cubes[1] - .3413193965 * cubes[2],
        -.0041960863 * cubes[0] - .7034186147 * cubes[1] + 1.707614701 * cubes[2],
      ];
      return linear.map(v => Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055)));
    };
    const luminance = rgb => {
      const [r, g, b] = rgb.map(v => { v /= 255; return v > .03928 ? ((v + .055) / 1.055) ** 2.4 : v / 12.92; });
      return .2126 * r + .7152 * g + .0722 * b;
    };
    const contrast = (a, b) => {
      const x = luminance(parse(a)), y = luminance(parse(b));
      return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
    };
    const probe = (color, background) => {
      const el = document.createElement('div');
      el.style.cssText = 'position:fixed;left:-9999px;color:' + color + ';background:' + background;
      document.body.append(el);
      const style = getComputedStyle(el), out = [style.color, style.backgroundColor];
      el.remove();
      return out;
    };
    const failures = [], minimums = { text: 99, muted: 99, tintText: 99, onAccent: 99, accentPanel: 99 };
    for (const appearance of ['light', 'dark']) {
      document.querySelector('input[name="appearance"][value="' + appearance + '"]').click();
      for (const input of accents) {
        input.click();
        const accent = input.value;
        const logo = getComputedStyle(document.querySelector('.brand .logo')).backgroundImage;
        const preview = getComputedStyle(input.parentElement.querySelector('.theme-preview-sidebar'), '::before');
        if (root.dataset.appearance !== appearance || root.dataset.accent !== accent || testWindowAccent() !== accent
          || !logo.includes('data:image/svg+xml') || preview.backgroundImage !== logo) failures.push({ appearance, accent, logo });
        logos.add(logo);
        const pairs = {
          text: probe('var(--text)', 'var(--base)'),
          muted: probe('var(--muted)', 'var(--base)'),
          tintText: probe('var(--tint-text)', 'var(--tint)'),
          onAccent: probe('var(--on-accent)', 'var(--accent)'),
          accentPanel: probe('var(--accent)', 'var(--panel)'),
        };
        for (const [name, [fg, bg]] of Object.entries(pairs)) {
          const value = contrast(fg, bg);
          minimums[name] = Math.min(minimums[name], value);
          const threshold = name === 'accentPanel' ? 3 : 4.5;
          if (value < threshold) failures.push({ appearance, accent, name, value: Math.round(value * 100) / 100 });
        }
      }
    }
    return { design: root.dataset.design, designOptions: document.querySelectorAll('input[name="desktop-design"]').length,
      accents: accents.map(input => input.value), logos: logos.size, minimums, failures };
  })()`);
  assert.equal(result.design, 'obsidian');
  assert.equal(result.designOptions, 0);
  assert.deepEqual(result.accents, ['purple', 'blue', 'teal', 'green', 'gold', 'orange', 'red', 'pink', 'white']);
  assert.equal(result.logos, 9);
  assert.deepEqual(result.failures, [], JSON.stringify(result.failures.slice(0, 8)));
  console.log(`Obsidian: ${result.logos} logos × 2 appearances; minimum text contrast ${result.minimums.text.toFixed(2)}:1`);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); }).finally(() => clearTimeout(deadline));
