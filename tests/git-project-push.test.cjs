const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createGitPush } = require('../main/git-project-push.cjs');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pi push '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'source'), remote = path.join(dir, 'server.git').replaceAll('\\', '/');
  const sub = path.join(root, 'sub');
  fs.mkdirSync(sub, { recursive: true });
  process.env.HOME = process.env.XDG_CONFIG_HOME = dir;
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(dir, 'empty'), GIT_ALLOW_PROTOCOL: 'file' };
  const run = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env, windowsHide: true }).trim();
  const git = (...args) => run(root, ...args), server = (...args) => run(remote, ...args);
  git('init', '-q', '--template=', '-b', 'feature/test');
  git('init', '-q', '--template=', '--bare', '-b', 'main', remote);
  git('config', 'user.name', 'Fixture'); git('config', 'user.email', 'test@example.invalid');
  git('config', 'core.autocrlf', 'false');
  const commit = subject => { git('commit', '-q', '--allow-empty', '-m', subject); return git('rev-parse', 'HEAD'); };
  const first = commit('start');
  git('remote', 'add', 'origin', remote);
  git('push', '-q', '-u', 'origin', 'HEAD:main');
  fs.writeFileSync(path.join(root, 'outside.txt'), 'outside'); git('add', 'outside.txt');
  const second = commit('außerhalb');
  const head = commit('next'); git('tag', 'not-published');
  const push = createGitPush(remote);
  const dest = () => push.destination(sub);
  const preview = async () => {
    const info = await dest(); assert.equal(info.status, 'ready');
    const result = await push.preview(sub, info.key, AbortSignal.timeout(15000));
    assert.equal(result.status, 'ready'); return result;
  };
  const submit = (result, confirm, available = () => true) => push.submit(sub, result.key, result.revision, confirm, available);
  return { root, remote, git, server, sub, first, second, head, push, dest, preview, submit, commit };
}

test('reads the actual server, preserves partial staging on cancel and publishes only the confirmed branch', async t => {
  const { root, sub, git, server, first, second, head, push, preview, submit } = fixture(t);
  git('update-ref', 'refs/remotes/origin/main', second);
  const file = path.join(root, 'outside.txt');
  fs.writeFileSync(file, 'staged'); git('add', 'outside.txt');
  fs.writeFileSync(file, 'working');
  const index = fs.readFileSync(path.join(root, '.git', 'index'));
  const result = await preview();
  assert.deepEqual(result.commits.map(c => c.oid), [head, second]);
  assert.equal(result.base, first); assert.equal(result.destination, 'main');
  assert.equal((await submit(result, () => false)).status, 'cancelled');
  assert.equal(server('rev-parse', 'main'), first);
  fs.writeFileSync(file, 'changed after preview');
  assert.equal((await submit(result, info => { assert.deepEqual(info, result); return true; })).status, 'pushed');
  assert.equal(server('show-ref'), `${head} refs/heads/main`);
  assert.equal((await push.preview(sub, result.key)).status, 'current');
  assert.deepEqual(fs.readFileSync(path.join(root, '.git', 'index')), index);
  assert.equal(fs.readFileSync(file, 'utf8'), 'changed after preview');
});

test('rejects server movement before and during confirmation, including a deleted destination', async t => {
  const { server, first, second, preview, submit, git, head } = fixture(t);
  const result = await preview();
  // Put the intermediate object into the bare repo without changing main.
  git('push', '-q', 'origin', `${second}:refs/heads/other`);
  server('update-ref', 'refs/heads/main', second);
  assert.equal((await submit(result, () => assert.fail('stale preview'))).status, 'changed');
  server('update-ref', 'refs/heads/main', first);
  assert.equal((await submit(result, () => { server('update-ref', 'refs/heads/main', second); return true; })).status, 'push-error');
  assert.equal(server('rev-parse', 'main'), second);
  server('update-ref', 'refs/heads/main', first);
  assert.equal((await submit(result, () => { server('update-ref', '-d', 'refs/heads/main'); return true; })).status, 'push-error');
  assert.equal(server('branch', '--list', 'main'), '');
  assert.equal(git('rev-parse', 'HEAD'), head);
});

test('blocks stale local commits, project switches, ambiguous remotes and repository hooks', async t => {
  const { root, git, server, first, preview, submit, dest, commit, sub } = fixture(t);
  const result = await preview();
  assert.equal((await submit(result, () => assert.fail(), () => false)).status, 'changed');
  assert.equal((await submit(result, () => { commit('later'); return true; })).status, 'changed');
  assert.equal((await submit(result, () => assert.fail())).status, 'changed');
  assert.equal((await createGitPush().destination(sub)).status, 'unsupported-target');
  git('config', 'remote.origin.pushurl', 'https://example.invalid/elsewhere');
  assert.equal((await dest()).status, 'unsupported-target');
  git('config', '--unset', 'remote.origin.pushurl');
  git('config', 'remote.origin.url', 'https://private:fixture@example.invalid/repo');
  assert.deepEqual(await createGitPush().destination(sub), { status: 'unsupported-target' });
  git('config', 'remote.origin.url', 'https://example.invalid/demo.git');
  assert.equal((await createGitPush().destination(sub)).status, 'ready');
  fs.mkdirSync(path.join(root, '.git/hooks'), { recursive: true });
  fs.writeFileSync(path.join(root, '.git/hooks/pre-push'), 'exit 1');
  assert.equal((await dest()).status, 'hooks-present');
  fs.unlinkSync(path.join(root, '.git/hooks/pre-push'));
  git('remote', 'remove', 'origin');
  assert.equal((await dest()).status, 'no-upstream');
  assert.equal(server('rev-parse', 'main'), first);
  assert.equal((await createGitPush().destination(path.dirname(root))).status, 'not-repository');
});

test('does not create missing targets, fetch missing history or allow divergent commits', async t => {
  const { git, push, sub, server, dest, first, head } = fixture(t);
  const key = (await dest()).key;
  server('update-ref', '-d', 'refs/heads/main');
  assert.equal((await push.preview(sub, key)).status, 'missing-branch');
  const split = git('-c', 'user.name=Fixture', 'commit-tree', 'HEAD^{tree}', '-p', first, '-m', 'separate');
  git('push', '-q', 'origin', `${split}:refs/heads/main`);
  assert.equal((await push.preview(sub, key)).status, 'not-ahead');
  const unknown = server('-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit-tree', 'main^{tree}', '-p', split, '-m', 'remote-only');
  server('update-ref', 'refs/heads/main', unknown);
  assert.equal((await push.preview(sub, key)).status, 'not-ahead');
  assert.equal(git('rev-parse', 'HEAD'), head);
  assert.equal(git('rev-parse', 'origin/main'), split);
  assert.equal(server('rev-parse', 'main'), unknown);
});

test('reports rejection without changing the local commit or exposing server output', async t => {
  const { remote, git, server, first, head, preview, submit } = fixture(t);
  const result = await preview();
  fs.mkdirSync(path.join(remote, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(remote, 'hooks/pre-receive'), '#!/bin/sh\necho private >&2\nexit 1\n', { mode: 0o700 });
  assert.deepEqual(await submit(result, () => true), { status: 'push-error' });
  assert.equal(server('rev-parse', 'main'), first); assert.equal(git('rev-parse', 'HEAD'), head);
});
