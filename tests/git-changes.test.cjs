const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { readGitStatus, readGitDiff, readGitCommitPreview } = require('../main/git-changes.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-git-test-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true, maxRetries: 3 }));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(root, 'absent-config') };
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { env, encoding: 'utf8', windowsHide: true });
  const write = (name, value) => fs.writeFileSync(path.join(root, name), value);
  const init = () => {
    git('init', '--quiet', '--template=', '--initial-branch=feature/demo');
    git('config', 'user.name', 'Synthetic Git Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', 'core.autocrlf', 'false');
  };
  const commit = () => { git('add', '--all'); git('commit', '--quiet', '--no-gpg-sign', '-m', 'Fixture'); };
  return { root, git, write, init, commit };
}

test('separates staged and unstaged changes in the same file without rewriting the index', async t => {
  const { root, git, write, init, commit } = fixture(t);
  init();
  const name = 'Übung [1].txt';
  write(name, 'Original\n');
  write('alt.txt', 'Alt\n');
  write('.gitignore', 'ignoriert.txt\n');
  commit();
  write(name, 'Vorgemerkt\n');
  git('--literal-pathspecs', 'add', '--', name);
  write(name, 'Noch nicht vorgemerkt\n');
  fs.unlinkSync(path.join(root, 'alt.txt'));
  write('ignoriert.txt', 'Ignoriert\n');
  write('neu.txt', 'Nicht versioniert\n');
  const index = path.join(root, '.git', 'index'), before = fs.readFileSync(index), mtime = fs.statSync(index).mtimeMs;
  const status = await readGitStatus(root);
  assert.equal(status.status, 'ready');
  assert.equal(status.branch, 'feature/demo');
  assert.deepEqual(status.files.find(file => file.path === name), {
    path: name, label: name, index: 'M', worktree: 'M', conflict: false, untracked: false,
  });
  assert.equal(status.files.find(file => file.path === 'alt.txt')?.worktree, 'D');
  assert.equal(status.files.find(file => file.path === 'neu.txt')?.untracked, true);
  assert.ok(!status.files.some(file => file.path === 'ignoriert.txt'));
  const staged = await readGitDiff(root, name, 'index');
  assert.equal(staged.status, 'ready');
  assert.match(staged.text, /^-Original\r?\n\+Vorgemerkt$/m);
  assert.doesNotMatch(staged.text, /Noch nicht/);
  const unstaged = await readGitDiff(root, name, 'worktree');
  assert.equal(unstaged.status, 'ready');
  assert.match(unstaged.text, /^-Vorgemerkt\r?\n\+Noch nicht vorgemerkt$/m);
  assert.deepEqual(await readGitDiff(root, 'neu.txt', 'worktree'), { status: 'empty' });
  assert.deepEqual(fs.readFileSync(index), before);
  assert.equal(fs.statSync(index).mtimeMs, mtime);
});

test('keeps content and pathspecs inside a selected subfolder', async t => {
  const { root, write, init, commit } = fixture(t);
  init();
  fs.mkdirSync(path.join(root, 'ordner'));
  write('ordner/innen.txt', 'Innen ursprünglich\n');
  write('aussen.txt', 'Außen ursprünglich\n');
  commit();
  write('ordner/innen.txt', 'Nur innen\n');
  write('aussen.txt', 'Nur außen\n');
  const scope = path.join(root, 'ordner');
  const result = await readGitStatus(scope);
  assert.deepEqual(result.files.map(file => [file.path, file.label]), [['ordner/innen.txt', 'innen.txt']]);
  assert.match((await readGitDiff(scope, 'ordner/innen.txt', 'worktree')).text, /Nur innen/);
  assert.equal((await readGitDiff(scope, 'aussen.txt', 'worktree')).status, 'unavailable');
  assert.equal((await readGitDiff(scope, '../aussen.txt', 'worktree')).status, 'unavailable');
});

test('handles missing repos, unborn branches, binary files and diffs over the size limit', async t => {
  const { root, git, write, init, commit } = fixture(t);
  assert.deepEqual(await readGitStatus(root), { status: 'not-repository' });
  init();
  write('daten.bin', Buffer.from([0, 7, 13]));
  write('viele-zeilen.txt', 'klein\n');
  git('add', '--', 'viele-zeilen.txt');
  const unborn = await readGitStatus(root);
  assert.equal(unborn.branch, 'feature/demo');
  assert.equal(unborn.files.find(file => file.path === 'viele-zeilen.txt')?.index, 'A');
  assert.match((await readGitDiff(root, 'viele-zeilen.txt', 'index')).text, /\+klein/);
  commit();
  write('daten.bin', Buffer.from([0, 5, 11]));
  write('viele-zeilen.txt', 'Änderung für den Größencheck.\n'.repeat(16000));
  assert.deepEqual(await readGitDiff(root, 'daten.bin', 'worktree'), { status: 'binary' });
  assert.deepEqual(await readGitDiff(root, 'viele-zeilen.txt', 'worktree'), { status: 'large' });
});

test('keeps effective line endings and ignore rules without importing the Git configuration', async t => {
  const { root, git, init, write, commit } = fixture(t);
  init();
  write('zeilen.txt', 'Zeile eins\nZeile zwei\n');
  commit();
  const settings = path.join(root, '.git', 'fixture-config');
  fs.writeFileSync(settings, '[core]\n\tautocrlf = true\n');
  git('config', 'include.path', settings);
  const ignore = path.join(root, '.git', 'fixture-ignore');
  fs.writeFileSync(ignore, 'lokal-ignoriert.txt\n');
  git('config', 'core.excludesFile', ignore);
  write('zeilen.txt', 'Zeile eins\r\nZeile zwei\r\n');
  write('lokal-ignoriert.txt', 'Ignoriert\n');
  // Without refreshing the real index, Git may report a changed stat despite an empty normalized diff.
  const expected = git('--no-optional-locks', 'status', '--porcelain', '--', 'zeilen.txt').trim() ? ['zeilen.txt'] : [];
  assert.deepEqual((await readGitStatus(root)).files.map(file => file.path), expected);
  assert.deepEqual(await readGitDiff(root, 'zeilen.txt', 'worktree'), { status: 'empty' });
});

test('previews exactly the chosen staged snapshots and detects changes outside that selection', async t => {
  const { root, git, write, init, commit } = fixture(t);
  init();
  write('arbeit.txt', 'Basis\n');
  write('andere.txt', 'Andere Basis\n');
  commit();
  write('arbeit.txt', 'Nur Vorgemerkt\n');
  write('andere.txt', 'Andere vorgemerkte Arbeit\n');
  git('add', '--all');
  write('arbeit.txt', 'Nicht im Index\n');
  const index = path.join(root, '.git', 'index'), before = fs.readFileSync(index);
  const preview = await readGitCommitPreview(root, ['arbeit.txt']);
  assert.equal(preview.status, 'ready');
  assert.equal(preview.excluded, 1);
  assert.match(preview.suggestion, /arbeit\.txt/);
  assert.deepEqual(preview.entries.map(entry => entry.label), ['arbeit.txt']);
  assert.match(preview.entries[0].text, /\+Nur Vorgemerkt/);
  assert.doesNotMatch(preview.entries[0].text, /Nicht im Index|Andere vorgemerkte Arbeit/);
  write('arbeit.txt', 'Noch ein ungestagter Stand\n');
  assert.deepEqual(await readGitCommitPreview(root, ['arbeit.txt'], preview.revision), { status: 'unchanged' });
  assert.deepEqual(fs.readFileSync(index), before);
  write('andere.txt', 'Zweiter vorgemerkter Stand\n');
  git('add', '--', 'andere.txt');
  assert.deepEqual(await readGitCommitPreview(root, ['arbeit.txt'], preview.revision), { status: 'changed' });
  const refreshed = await readGitCommitPreview(root, ['arbeit.txt']);
  git('switch', '-q', '-c', 'same-head');
  assert.deepEqual(await readGitCommitPreview(root, ['arbeit.txt'], refreshed.revision), { status: 'changed' });
});

test('marks unreviewable staged changes without returning sensitive diff text or other files', async t => {
  const { root, git, init, write, commit } = fixture(t);
  init();
  write('wechsel', 'Alte Datei\n');
  commit();
  fs.unlinkSync(path.join(root, 'wechsel'));
  fs.mkdirSync(path.join(root, 'wechsel'));
  write('wechsel/innen.txt', 'Darf nicht ins Diff der Löschung\n');
  write('.env.fixture', 'synthetischer Wert\n');
  write('config.txt', `apiKey = '${'gh' + 'p_' + 'X'.repeat(36)}'\n`);
  write('binär.bin', Buffer.from([0, 0, 123, 5]));
  write('gross.txt', 'Befüllter synthetischer Text.\n'.repeat(18000));
  git('add', '--all');
  const result = await readGitCommitPreview(root, ['.env.fixture', 'config.txt', 'binär.bin', 'gross.txt', 'wechsel']);
  assert.equal(result.status, 'ready');
  assert.equal(result.excluded, 1);
  assert.deepEqual(result.entries.map(entry => entry.warning), ['sensitive-path', 'sensitive-content', 'binary', 'large', 'unsupported']);
  assert.ok(result.entries.every(entry => !Object.hasOwn(entry, 'text')));
});

test('previews staged additions on an unborn branch but rejects intent-to-add, out-of-scope paths and merge state', async t => {
  const { root, git, init, write } = fixture(t);
  init();
  fs.mkdirSync(path.join(root, 'projekt'));
  write('projekt/neu.txt', 'Vorgemerkter Anfang\n');
  write('projekt/absicht.txt', 'Noch nicht vorgemerkt\n');
  write('fremd.txt', 'Andere Auswahl\n');
  git('add', '--', 'projekt/neu.txt', 'fremd.txt');
  git('add', '-N', '--', 'projekt/absicht.txt');
  const sub = path.join(root, 'projekt');
  const result = await readGitCommitPreview(sub, ['projekt/neu.txt']);
  assert.equal(result.status, 'ready');
  assert.equal(result.excluded, 1);
  assert.equal(result.entries[0].label, 'neu.txt');
  assert.match(result.entries[0].text, /\+Vorgemerkter Anfang/);
  assert.deepEqual(await readGitCommitPreview(sub, ['projekt/absicht.txt']), { status: 'changed' });
  assert.deepEqual(await readGitCommitPreview(sub, ['fremd.txt']), { status: 'invalid-selection' });
  write('.git/MERGE_HEAD', `${'0'.repeat(40)}\n`);
  assert.deepEqual(await readGitCommitPreview(root, ['projekt/neu.txt'], result.revision), { status: 'operation' });
});

test('does not use configured filter helpers for the read-only view', async t => {
  const { root, git, init, write, commit } = fixture(t);
  init();
  write('probe.txt', 'Vorher\n');
  write('.gitattributes', 'probe.txt filter=fixture\n');
  commit();
  git('config', 'filter.fixture.clean', 'pi-test-helper-not-installed');
  git('config', 'filter.fixture.required', 'true');
  write('probe.txt', 'Nachher\n');
  const status = await readGitStatus(root);
  assert.equal(status.files.find(file => file.path === 'probe.txt')?.worktree, 'M');
  assert.match((await readGitDiff(root, 'probe.txt', 'worktree')).text, /\+Nachher/);
});
