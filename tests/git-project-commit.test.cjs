const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, after } = require('node:test');
const { readGitCommitPreview } = require('../main/git-changes.cjs');
const { prepareGitCommit, commitGitSelection } = require('../main/git-project-commit.cjs');
const gitHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-local-commit-home-'));
process.env.HOME = process.env.XDG_CONFIG_HOME = gitHome;
after(() => fs.rmSync(gitHome, { recursive: true, force: true, maxRetries: 3 }));

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pi-local-commit-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true, maxRetries: 3 }));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(root, 'absent-config') };
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { env, encoding: 'utf8', windowsHide: true });
  const file = (name, value) => fs.writeFileSync(path.join(root, name), value);
  git('init', '--quiet', '--template=', '--initial-branch=feature/demo');
  git('config', 'user.name', 'Synthetic Git Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'core.autocrlf', 'false');
  git('config', 'commit.gpgSign', 'false');
  return { root, git, file, index: path.join(root, '.git', 'index'), lock: path.join(root, '.git', 'index.lock') };
}
const text = 'Auswahl lokal sichern\n\nNur freigegebene Fassungen.';
async function prepare(root, selection) {
  const preview = await readGitCommitPreview(root, selection);
  assert.equal(preview.status, 'ready');
  const prepared = await prepareGitCommit(root, selection, preview.revision, text);
  return { prepared, revision: preview.revision };
}

test('creates only the explicitly selected staged content and leaves the live index and worktree intact', async t => {
  const { root, git, file, index, lock } = fixture(t);
  const selection = ['Übung [1].txt', 'weg.txt'];
  file(selection[0], 'Basis\n');
  file('weg.txt', 'Alt\n');
  file('andere.txt', 'Andere Basis\n');
  git('add', '--all'); git('commit', '--quiet', '-m', 'Fixture');
  const parent = git('rev-parse', 'HEAD').trim();
  file(selection[0], 'Vorgemerkt\n');
  fs.unlinkSync(path.join(root, 'weg.txt'));
  file('andere.txt', 'Weitere Änderung\n');
  git('add', '--all');
  file(selection[0], 'Nicht vorgemerkt\n');
  const before = fs.readFileSync(index);
  const { prepared, revision } = await prepare(root, selection);
  assert.equal(prepared.status, 'ready');
  assert.equal(prepared.excluded, 1);
  assert.equal(git('rev-parse', 'HEAD').trim(), parent, 'opening and cancelling a preview never creates a commit');
  assert.deepEqual(fs.readFileSync(index), before);

  const result = await commitGitSelection(root, selection, revision, text, prepared.approval);
  assert.equal(result.status, 'committed', JSON.stringify(result));
  assert.equal(result.branch, 'feature/demo');
  assert.equal(result.excluded, 1);
  assert.equal(git('rev-parse', 'HEAD').trim(), result.commit);
  assert.equal(git('rev-parse', 'HEAD^').trim(), parent);
  assert.equal(git('show', '-s', '--format=%B', 'HEAD').trim(), text);
  assert.equal(git('show', `HEAD:${selection[0]}`), 'Vorgemerkt\n');
  assert.equal(git('show', 'HEAD:andere.txt'), 'Andere Basis\n');
  assert.equal(git('show', '--format=', '--name-status', 'HEAD', '--', 'weg.txt').trim(), 'D\tweg.txt');
  assert.equal(fs.readFileSync(path.join(root, selection[0]), 'utf8'), 'Nicht vorgemerkt\n');
  assert.deepEqual(fs.readFileSync(index), before);
  assert.equal(git('diff', '--cached', '--name-only').trim(), 'andere.txt');
  assert.equal(fs.existsSync(lock), false);
});

test('refuses stale previews, changed identities and existing locks without rewriting Git state', async t => {
  const { root, git, file, index, lock } = fixture(t);
  const selection = ['arbeit.txt'];
  file(selection[0], 'Basis\n');
  git('add', '--all'); git('commit', '--quiet', '-m', 'Fixture');
  const parent = git('rev-parse', 'HEAD').trim();
  file(selection[0], 'Vorgemerkt\n'); git('add', '--all');
  const { prepared, revision } = await prepare(root, selection);
  assert.equal(prepared.status, 'ready');
  file('.git/index.lock', 'Andere Git-Aktion');
  assert.equal((await commitGitSelection(root, selection, revision, text, prepared.approval)).status, 'operation');
  assert.equal(fs.readFileSync(lock, 'utf8'), 'Andere Git-Aktion');
  fs.unlinkSync(lock);
  git('config', 'user.email', 'another-fixture@example.invalid');
  assert.equal((await commitGitSelection(root, selection, revision, text, prepared.approval)).status, 'changed');
  file('weitere.txt', 'Vorgemerkt nach Bestätigung\n'); git('add', '--all');
  const current = fs.readFileSync(index);
  assert.equal((await commitGitSelection(root, selection, revision, text, prepared.approval)).status, 'changed');
  assert.deepEqual(fs.readFileSync(index), current);
  assert.equal(git('rev-parse', 'HEAD').trim(), parent);
  assert.equal(fs.existsSync(lock), false);
});

test('updates the correct linked worktree branch without changing either index file', async t => {
  const { root, git, file, index } = fixture(t);
  const selection = ['datei.txt'];
  file(selection[0], 'Basis\n');
  git('add', '--all'); git('commit', '--quiet', '-m', 'Fixture');
  const parent = git('rev-parse', 'HEAD').trim(), linked = path.join(root, 'linked-worktree');
  git('worktree', 'add', '--quiet', '-b', 'feature/linked', linked);
  const linkedIndex = path.join(git('-C', linked, 'rev-parse', '--absolute-git-dir').trim(), 'index');
  fs.writeFileSync(path.join(linked, selection[0]), 'Änderung im Worktree\n');
  git('-C', linked, 'add', '--', selection[0]);
  const originalBytes = fs.readFileSync(index), linkedBytes = fs.readFileSync(linkedIndex);
  const { prepared, revision } = await prepare(linked, selection);
  assert.equal(prepared.status, 'ready');
  const result = await commitGitSelection(linked, selection, revision, text, prepared.approval);
  assert.equal(result.status, 'committed', JSON.stringify(result));
  assert.equal(result.branch, 'feature/linked');
  assert.equal(git('-C', linked, 'rev-parse', 'HEAD').trim(), result.commit);
  assert.equal(git('rev-parse', 'HEAD').trim(), parent);
  assert.deepEqual(fs.readFileSync(index), originalBytes);
  assert.deepEqual(fs.readFileSync(linkedIndex), linkedBytes);
});

test('requires normal Git policy and supports a selected first commit without publishing other staged files', async t => {
  const { root, git, file, index } = fixture(t);
  const selection = ['neu.txt'];
  file('neu.txt', 'Anfang\n');
  file('weitere.txt', 'Andere vorgemerkte Datei\n');
  git('add', '--all');
  git('config', 'commit.gpgSign', 'true');
  assert.equal((await prepare(root, selection)).prepared.status, 'signing-required');
  git('config', 'commit.gpgSign', 'false');
  fs.mkdirSync(path.join(root, '.git', 'hooks'));
  file('.git/hooks/pre-commit', '# synthetic fixture only\n');
  assert.equal((await prepare(root, selection)).prepared.status, 'hooks-present');
  fs.unlinkSync(path.join(root, '.git', 'hooks', 'pre-commit'));
  const { prepared, revision } = await prepare(root, selection);
  assert.equal(prepared.status, 'ready');
  const before = fs.readFileSync(index);
  file('.git/hooks/reference-transaction', '# synthetic fixture only\n');
  assert.equal((await commitGitSelection(root, selection, revision, text, prepared.approval)).status, 'hooks-present');
  assert.deepEqual(fs.readFileSync(index), before);
  fs.unlinkSync(path.join(root, '.git', 'hooks', 'reference-transaction'));
  const result = await commitGitSelection(root, selection, revision, text, prepared.approval);
  assert.equal(result.status, 'committed', JSON.stringify(result));
  assert.equal(git('rev-list', '--count', 'HEAD').trim(), '1');
  assert.equal(git('ls-tree', '--name-only', 'HEAD').trim(), 'neu.txt');
  assert.equal(git('diff', '--cached', '--name-only').trim(), 'weitere.txt');
  assert.deepEqual(fs.readFileSync(index), before);
});
