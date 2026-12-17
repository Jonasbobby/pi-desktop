const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { openLocalLink } = require('../main/chat-link.cjs');

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'pi-chat-link-')));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const directory = path.join(root, 'desktop');
  await fs.mkdir(directory);
  await fs.mkdir(path.join(root, 'pi-desktop-falz'));
  const files = {
    html: path.join(root, 'pi-desktop-falz', 'Farbpaare.html'),
    image: path.join(directory, 'picture.png'),
    pdf: path.join(directory, 'document.pdf'),
    executable: path.join(directory, 'program.exe'),
    command: path.join(directory, 'script.cmd'),
    powershell: path.join(directory, 'script.ps1'),
    shortcut: path.join(directory, 'shortcut.lnk'),
    folder: path.join(directory, 'nested folder')
  };
  for (const file of [files.html, files.image, files.pdf, files.executable, files.command, files.powershell, files.shortcut]) {
    await fs.writeFile(file, 'fixture');
  }
  await fs.mkdir(files.folder);
  return { directory, files };
}

function harness({ accepted = true, active = () => true, shellError = '' } = {}) {
  const calls = { confirmations: [], opened: [], revealed: [] };
  return {
    calls,
    options(directory) {
      return {
        directory,
        confirm: async request => {
          calls.confirmations.push(request);
          return accepted;
        },
        shell: {
          openPath: async target => {
            calls.opened.push(target);
            return shellError;
          },
          showItemInFolder: target => calls.revealed.push(target)
        },
        active
      };
    }
  };
}

test('resolves a sibling preview relative to the project, not the application', async t => {
  const { directory, files } = await fixture(t);
  const { calls, options } = harness();
  await openLocalLink('../pi-desktop-falz/Farbpaare.html', options(directory));
  await openLocalLink(files.html, options(directory));
  assert.deepEqual(calls.confirmations.map(({ path: target, action }) => ({ path: target, action })), [
    { path: files.html, action: 'html' },
    { path: files.html, action: 'html' }
  ]);
  assert.deepEqual(calls.opened, [files.html, files.html]);
});

test('resolves file URLs and opens image and PDF files', async t => {
  const { directory, files } = await fixture(t);
  const { calls, options } = harness();
  await openLocalLink(pathToFileURL(files.image).href, options(directory));
  await openLocalLink(files.pdf, options(directory));
  assert.deepEqual(calls.confirmations.map(({ path: target, action }) => ({ path: target, action })), [
    { path: files.image, action: 'file' },
    { path: files.pdf, action: 'file' }
  ]);
  assert.deepEqual(calls.opened, [files.image, files.pdf]);
});

test('asks before opening directories and only reveals executable-like files', async t => {
  const { directory, files } = await fixture(t);
  const { calls, options } = harness();
  await openLocalLink(files.folder, options(directory));
  for (const target of [files.executable, files.command, files.powershell, files.shortcut]) {
    await openLocalLink(target, options(directory));
  }
  assert.deepEqual(calls.confirmations.map(({ path: target, action }) => ({ path: target, action })), [
    { path: files.folder, action: 'folder' },
    ...[files.executable, files.command, files.powershell, files.shortcut].map(target => ({ path: target, action: 'reveal' }))
  ]);
  assert.deepEqual(calls.opened, [files.folder]);
  assert.deepEqual(calls.revealed, [files.executable, files.command, files.powershell, files.shortcut]);
});

test('handles Windows absolute paths with spaces and native absolute paths', async t => {
  const { files } = await fixture(t);
  const { calls, options } = harness();
  const target = path.join(files.folder, 'Grüne Vorschau.html');
  await fs.writeFile(target, 'fixture');
  await openLocalLink(target, options(null));
  await openLocalLink(pathToFileURL(target).href, options(null));
  assert.deepEqual(calls.opened, [target, target]);
});

test('does not open when confirmation is denied or the window becomes inactive', async t => {
  const { directory, files } = await fixture(t);
  const denied = harness({ accepted: false });
  await openLocalLink(files.html, denied.options(directory));
  assert.equal(denied.calls.opened.length, 0);
  assert.equal(denied.calls.revealed.length, 0);

  let isActive = true;
  const inactive = harness({ active: () => isActive });
  const options = inactive.options(directory);
  options.confirm = async request => {
    inactive.calls.confirmations.push(request);
    isActive = false;
    return true;
  };
  await openLocalLink(files.html, options);
  assert.equal(inactive.calls.opened.length, 0);
  assert.equal(inactive.calls.revealed.length, 0);
});

test('a replaced target must be confirmed again', async t => {
  const { directory, files } = await fixture(t);
  const { calls, options } = harness();
  const request = options(directory);
  request.confirm = async () => {
    await fs.rename(files.html, files.html + '.old');
    await fs.writeFile(files.html, 'replacement');
    return true;
  };
  await assert.rejects(openLocalLink(files.html, request), /geändert/);
  assert.deepEqual(calls.opened, []);
});

test('rejects missing targets and relative paths without a project directory', async t => {
  const { directory } = await fixture(t);
  const { calls, options } = harness();
  await assert.rejects(openLocalLink(path.join(directory, 'missing.html'), options(directory)));
  await assert.rejects(openLocalLink('relative/file.html', options(null)));
  assert.equal(calls.confirmations.length, 0);
  assert.equal(calls.opened.length, 0);
});

test('rejects shell errors and blocks UNC, Windows device paths and javascript URLs', async t => {
  const { directory, files } = await fixture(t);
  const failing = harness({ shellError: 'No handler available' });
  await assert.rejects(openLocalLink(files.html, failing.options(directory)), /No handler available/);

  const blocked = harness();
  for (const target of [
    '\\\\server\\share\\file.html',
    '\\\\?\\C:\\Windows\\system.ini',
    '\\\\.\\PhysicalDrive0',
    'file://example.invalid/share/test.html', 'file:////server/share/test.html',
    'file.txt:hidden.html', 'NUL.html', 'trick\u202eexe.html', 'javascript:alert(1)'
  ]) {
    await assert.rejects(openLocalLink(target, blocked.options(directory)));
  }
  assert.equal(blocked.calls.confirmations.length, 0);
  assert.equal(blocked.calls.opened.length, 0);
  assert.equal(blocked.calls.revealed.length, 0);
});
