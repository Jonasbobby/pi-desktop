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
  const result = await window.webContents.executeJavaScript(`(async () => {
    const root = document.documentElement;
    const accents = [...document.querySelectorAll('input[name="desktop-accent"]')];
    const logos = new Set();
    const parse = value => {
      const numbers = value.match(/-?[0-9.]+/g).map(Number);
      if (value.startsWith('color(srgb ')) return numbers.slice(0, 3).map(v => v * 255);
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
    const expected = {
      purple: ['b6a1ff b7d59b', '5c399b 476b32'], blue: ['6cb8ff ffbe91', '0052a2 944716'],
      teal: ['70b6b4 a7afff', '245e61 4d46ac'], green: ['6eca84 efaec9', '00671b 913b62'],
      gold: ['d2ae3e b497ff', '724b00 653abb'], orange: ['ffb793 9dafff', '974a26 4453ad'],
      red: ['ff6e62 f3d489', 'b2271d 785711'], pink: ['ffb1d1 b0a5ff', '9d386b 5644b6'],
      white: ['e6eefc 71caff', '39475b 066390'],
    };
    const hex = color => parse(color).map(v => v.toString(16).padStart(2, '0')).join('');
    const style = (selector, pseudo) => getComputedStyle(document.querySelector(selector), pseudo);
    const code = document.createElement('div');
    code.className = 'code-block';
    code.innerHTML = '<span class="hljs-number">4</span><span class="hljs-title function_">cos</span>';
    document.body.append(code);
    const quota = document.createElement('span');
    quota.style.setProperty('--quota-used', '38%');
    document.getElementById('quota-used').append(quota);
    const failures = [], minimums = { text: 99, muted: 99, tintText: 99, onAccent: 99, accentPanel: 99,
      mainCode: 99, detailCode: 99, detailPanel: 99 };
    function checkContrast(appearance, accent) {
      const pairs = {
        mainCode: probe('var(--accent)', 'var(--code)'), detailCode: probe('var(--detail)', 'var(--code)'),
        detailPanel: probe('var(--detail)', 'var(--panel)'), text: probe('var(--text)', 'var(--base)'),
        muted: probe('var(--muted)', 'var(--base)'), tintText: probe('var(--tint-text)', 'var(--tint)'),
        onAccent: probe('var(--on-accent)', 'var(--accent)'), accentPanel: probe('var(--accent)', 'var(--panel)'),
      };
      for (const [name, [fg, bg]] of Object.entries(pairs)) {
        const value = contrast(fg, bg);
        minimums[name] = Math.min(minimums[name], value);
        const threshold = name === 'accentPanel' ? 3 : 4.5;
        if (value < threshold) failures.push({ appearance, accent, name, value: Math.round(value * 100) / 100 });
      }
    }
    const dogs = [...document.querySelectorAll('input[name="dog-breed"]')];
    const dogImages = new Set(), palettes = new Set();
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
        const [main, detail] = probe('var(--accent)', 'var(--detail)');
        const mode = appearance === 'dark' ? 0 : 1;
        if (hex(main) + ' ' + hex(detail) !== expected[accent][mode] || code.firstChild === null
          || getComputedStyle(code.firstChild).color !== main || getComputedStyle(code.lastChild).color !== detail
          || style('#git-branch svg').color !== detail || style('#status-logo').backgroundImage !== logo
          || !getComputedStyle(quota, '::after').backgroundImage.includes(detail)) failures.push({ appearance, accent, main, detail });
        for (const option of accents) {
          const card = option.parentElement;
          const bubble = getComputedStyle(card.querySelector('.theme-preview-chat'), '::before').backgroundColor;
          const dot = getComputedStyle(card.querySelector('.theme-preview-status')).backgroundColor;
          if (hex(bubble) + ' ' + hex(dot) !== expected[option.value][mode]
            || card.querySelectorAll('.theme-preview-code span').length !== 3) failures.push({ appearance, accent, card: option.value });
        }
        checkContrast(appearance, accent);
      }
      for (const dog of dogs.slice(1)) {
        dog.click();
        const image = style('.brand .logo').backgroundImage;
        const picture = new Image();
        picture.src = image.slice(5, -2);
        await picture.decode();
        dogImages.add(image);
        palettes.add(probe('var(--accent)', 'var(--detail)').join(' '));
        if (root.dataset.dogTheme !== dog.value || style('#empty .logo').backgroundImage !== image
          || style('#status-logo').backgroundImage !== image || image !== getComputedStyle(dog.nextElementSibling).backgroundImage)
          failures.push({ appearance, breed: dog.value });
        checkContrast(appearance, dog.value);
        document.querySelector('[name="dog-color-mode"][value="standard"]').click();
        for (const input of accents) {
          input.click();
          const pair = probe('var(--accent)', 'var(--detail)').map(hex).join(' ');
          if (pair !== expected[input.value][appearance === 'dark' ? 0 : 1] || style('.brand .logo').backgroundImage !== image
            || style('.theme-preview-sidebar', '::before').backgroundImage !== image)
            failures.push({ appearance, breed: dog.value, accent: input.value });
        }
        document.querySelector('[name="dog-color-mode"][value="breed"]').click();
      }
      dogs[0].click();
    }
    if (dogImages.size !== 6 || palettes.size !== 12) failures.push({ images: dogImages.size, palettes: palettes.size });
    return { design: root.dataset.design, designOptions: document.querySelectorAll('input[name="desktop-design"]').length,
      accents: accents.map(input => input.value), logos: logos.size, minimums, failures };
  })()`);
  assert.equal(result.design, 'obsidian');
  assert.equal(result.designOptions, 0);
  assert.deepEqual(result.accents, ['purple', 'blue', 'teal', 'green', 'gold', 'orange', 'red', 'pink', 'white']);
  assert.equal(result.logos, 9);
  assert.deepEqual(result.failures, [], JSON.stringify(result.failures.slice(0, 8)));
  const { mainCode, detailCode, detailPanel } = result.minimums;
  console.log(`Obsidian: ${result.logos} pairs, 6 breeds, 2 appearances; minimum code and detail contrast ${Math.min(mainCode, detailCode, detailPanel).toFixed(2)}:1`);
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); }).finally(() => clearTimeout(deadline));
