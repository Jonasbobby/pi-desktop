const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { withReadView, git, verifyCommitBasis, resultError, sensitiveText } = require('./git-changes.cjs');

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const refusal = status => ({ status });
const safeName = /^[a-zA-Z0-9_][a-zA-Z0-9._/-]*$/;
const maxCommits = 100;

function httpsTarget(url) {
  // Only canonical, credential-free HTTPS URLs. Never return unvalidated Git config to the UI.
  if (!/^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]+)?\/[a-zA-Z0-9._~/-]+$/.test(url) || sensitiveText(url)) return false;
  try { return new URL(url).href === url; } catch { return false; }
}

async function target(meta, testRemote) {
  if (!meta.oid || !meta.ref.startsWith('refs/heads/') || !safeName.test(meta.branch) || await meta.isSymbolic(meta.ref)) return refusal('branch-required');
  const values = async key => (await meta.configQuery('--get-all', key)).split('\0').slice(0, -1);
  const [remotes, merges, pushRemote, defaultRemote, hooksPath, signing, hooks] = await Promise.all([
    values(`branch.${meta.branch}.remote`), values(`branch.${meta.branch}.merge`), values(`branch.${meta.branch}.pushRemote`),
    values('remote.pushDefault'), values('core.hooksPath'), values('push.gpgSign'),
    fs.readdir(path.join(meta.common, 'hooks')).catch(error => { if (error.code !== 'ENOENT') throw error; return []; }),
  ]);
  if (hooksPath.length || hooks.some(name => /^pre-push(?:\.(?:exe|cmd|bat))?$/i.test(name))) return refusal('hooks-present');
  const [remote] = remotes, [ref] = merges;
  if (!remote || !ref) return refusal('no-upstream');
  if (remotes.length !== 1 || merges.length !== 1 || !safeName.test(remote) || !ref.startsWith('refs/heads/') || !safeName.test(ref.slice(11)) ||
      [...pushRemote, ...defaultRemote].some(name => name !== remote) || signing.some(value => !/^(?:false|no|off|0)$/i.test(value))) return refusal('unsupported-target');
  await meta.source(['check-ref-format', ref]);
  const [urls, custom, effective] = await Promise.all([
    values(`remote.${remote}.url`),
    meta.configQuery('--get-regexp', '^remote\\.' + remote.replaceAll('.', '\\.') + '\\.(pushurl|push|mirror|receivepack|uploadpack)$'),
    meta.source(['remote', 'get-url', '--push', '--all', remote]).catch(() => ''),
  ]);
  if (!urls.length) return refusal('no-upstream');
  const url = urls[0];
  if (custom || urls.length !== 1 || effective.trimEnd() !== url || (testRemote ? url !== testRemote : !httpsTarget(url))) return refusal('unsupported-target');
  const key = digest([meta.root, meta.gitDir, meta.project, meta.ref, meta.oid, remote, url, ref]);
  return { status: 'ready', key, remote, url, branch: meta.branch, destination: ref.slice(11), head: meta.oid };
}

// Run the transport in the private Git view, never with repository helpers, URL rewrites or push defaults.
function transport(meta, args, local, signal) {
  const env = { ...meta.viewEnv, GIT_ALLOW_PROTOCOL: local ? 'file' : 'https', GCM_INTERACTIVE: 'never' };
  const options = ['-c', 'http.followRedirects=false'];
  if (!local && process.platform === 'win32') {
    for (const key of ['USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'ProgramFiles(x86)']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    options.push('-c', 'credential.helper=manager');
  }
  return git(meta.executable, ['--git-dir', meta.scratch, ...options, ...args], {
    env, signal, cwd: meta.scratch, timeout: signal ? 20000 : 90000, input: '',
  });
}

async function inspect(meta, run, info, local, signal) {
  const ref = `refs/heads/${info.destination}`;
  let line;
  try { line = await transport(meta, ['ls-remote', '--exit-code', '--refs', info.url, ref], local, signal); }
  catch (error) { return refusal(error.code === 2 ? 'missing-branch' : 'remote-error'); }
  const [base, name, ...other] = line.trimEnd().split('\t');
  if (other.length || name !== ref || base.length !== meta.oid.length || !/^[0-9a-f]+$/.test(base)) return refusal('remote-error');
  await verifyCommitBasis(meta);
  if (base === meta.oid) return refusal('current');
  try { await run(['merge-base', '--is-ancestor', base, meta.oid]); }
  catch { return refusal('not-ahead'); }
  const log = await run(['log', '--no-decorate', '--no-show-signature', '--no-color', `--max-count=${maxCommits + 1}`,
    '--format=%H%x00%s', `${base}..${meta.oid}`, '--'], 256 * 1024);
  const lines = log.trimEnd().split('\n');
  if (lines.length > maxCommits) return refusal('large');
  const commits = lines.map(line => {
    const [oid, subject = ''] = line.split('\0');
    const text = subject.replace(/[\p{Cc}\p{Cf}]/gu, ' ').slice(0, 200);
    return { oid, subject: sensitiveText(subject) ? '[Betreff ausgeblendet]' : text };
  });
  return { ...info, base, commits, revision: digest([info.key, base]) };
}

async function send(meta, info, local) {
  const ref = `refs/heads/${info.destination}`;
  // The remote can move even after ls-remote. Check Git's actual advertisement before sending objects.
  // A normal push also requires a fast-forward and the server atomically checks the advertised old OID.
  const hooks = path.join(meta.scratch, 'hooks');
  await fs.mkdir(hooks);
  const guard = `#!/bin/sh
read -r src new dst old || exit 1
[ "$new" = '${info.head}' ] && [ "$dst" = '${ref}' ] && [ "$old" = '${info.base}' ] || exit 1
if read -r extra; then exit 1; fi
exit 0
`;
  await fs.writeFile(path.join(hooks, 'pre-push'), guard, { flag: 'wx', mode: 0o700 });
  try {
    const output = await transport(meta, ['-c', `core.hooksPath=${hooks}`, 'push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no',
      info.url, `${info.head}:${ref}`], local);
    return refusal(output.split('\n').some(line => line.startsWith(' \t') && line.includes(`:${ref}\t`)) ? 'pushed' : 'changed');
  } catch { return refusal('push-error'); }
}

// Only the test harness can supply one exact local bare repository. IPC never supplies a URL or refspec.
function createGitPush(testRemote) {
  async function view(directory, signal, callback) {
    try { return await withReadView(directory, signal, callback); }
    catch (error) { return resultError(error); }
  }
  const destination = (directory, signal) => view(directory, signal, meta => target(meta, testRemote));
  const preview = (directory, key, signal) => view(directory, signal, async (meta, run) => {
    const info = await target(meta, testRemote);
    if (info.status !== 'ready') return info;
    if (key !== info.key) return refusal('changed');
    return inspect(meta, run, info, Boolean(testRemote), signal);
  });
  async function submit(directory, key, revision, confirm, available) {
    const checked = await preview(directory, key, AbortSignal.timeout(30000));
    if (checked.status !== 'ready') return checked;
    if (checked.revision !== revision || !available()) return refusal('changed');
    if (!await confirm(checked)) return refusal('cancelled');
    if (!available()) return refusal('changed');
    return view(directory, undefined, async meta => {
      const current = await target(meta, testRemote);
      if (current.status !== 'ready' || current.key !== checked.key) return refusal('changed');
      await verifyCommitBasis(meta);
      if (!available()) return refusal('changed');
      return send(meta, checked, Boolean(testRemote));
    });
  }
  return { destination, preview, submit };
}
module.exports = { createGitPush };
