const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const MAX_ROWS = 300;
const MAX_INDEX = 16 * 1024 * 1024;
const MAX_PATCH = 256 * 1024;
const MAX_PREVIEW_BYTES = 384 * 1024;
const MAX_PREVIEW_FILES = 20;
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const GIT_TIMEOUT = 5000;
const viewError = code => Object.assign(new Error(code), { viewCode: code });

function within(root, target) {
  // Use the canonical spelling (not Windows path.relative's case folding).
  return target === root || target.startsWith(root.endsWith(path.sep) ? root : `${root}${path.sep}`);
}
function insideProject(root, project, name) {
  if (typeof name !== 'string' || name.length > 4096 || /[:\\\0]/.test(name) ||
      name.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git' ||
        (process.platform === 'win32' && /[. ]$/.test(part)))) return false;
  return within(project, path.join(root, ...name.split('/')));
}
function gitEnvironment(scratch) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => ['systemroot', 'windir', 'temp', 'tmp'].includes(key.toLowerCase())));
  return { ...env, LC_ALL: 'C', HOME: scratch, XDG_CONFIG_HOME: scratch, GIT_ATTR_NOSYSTEM: '1',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(scratch, 'empty-config'),
    GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' };
}
async function findGit(project) {
  const executable = process.platform === 'win32' ? 'git.exe' : 'git';
  const pathValue = Object.entries(process.env).find(([key]) => key.toLowerCase() === 'path')?.[1] || '';
  for (const candidate of pathValue.split(path.delimiter)) {
    const directory = candidate.replace(/^"|"$/g, '');
    if (!path.isAbsolute(directory)) continue;
    try {
      const file = await fs.realpath(path.join(directory, executable));
      if (!within(project, file) && (await fs.stat(file)).isFile()) return file;
    } catch { /* Continue looking for Git in absolute PATH entries. */ }
  }
  throw viewError('missing-git');
}
function git(executable, args, { signal, env, maxBuffer = 64 * 1024, encoding = 'utf8', input, timeout = GIT_TIMEOUT, cwd = path.dirname(executable) }) {
  const work = exec(executable, ['--no-pager', '--no-optional-locks', '--no-lazy-fetch', '--literal-pathspecs', ...args], {
    cwd, env, signal, maxBuffer, encoding, timeout, windowsHide: true,
  });
  if (input !== undefined && work.child?.stdin) {
    work.child.stdin.on('error', () => {}); // The child result is authoritative if it closes input early.
    work.child.stdin.end(input);
  }
  return work.then(value => value.stdout);
}
async function metadata(directory, env, signal) {
  const project = await fs.realpath(directory);
  const executable = await findGit(project);
  const args = ['-C', project];
  const query = (...rest) => git(executable, [...args, ...rest], { env, signal });
  let lines;
  try {
    lines = (await query('rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir', '--show-object-format')).trimEnd().split(/\r?\n/);
  } catch (error) {
    if (/not a git repository|must be run in a work tree/i.test(error.stderr || '')) throw viewError('not-repository');
    throw error;
  }
  if (lines.length !== 4 || lines.slice(0, 3).some(value => !path.isAbsolute(value)) || !['sha1', 'sha256'].includes(lines[3])) throw viewError('unsupported');
  const [root, gitDir, common] = await Promise.all(lines.slice(0, 3).map(value => fs.realpath(value)));
  if (!within(root, project) || within(root, executable)) throw viewError('unsupported');
  // Read effective settings as values only. Never pass this configuration to status/diff.
  const home = process.env.HOME || os.homedir();
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
  const configEnv = { ...env, HOME: home, XDG_CONFIG_HOME: xdg };
  if (process.env.ProgramData) configEnv.ProgramData = process.env.ProgramData;
  delete configEnv.GIT_CONFIG_GLOBAL;
  delete configEnv.GIT_CONFIG_NOSYSTEM;
  const optional = error => { if (error.code !== 1) throw error; return ''; };
  const source = (opts, options = {}) => git(executable, [...args, ...opts], { env: { ...configEnv, ...options.env }, signal, input: options.input });
  const configQuery = (...opts) => source(['config', '--includes', '--null', ...opts]).catch(optional);
  const readHead = async () => {
    const [branch, commit] = await Promise.all([
      query('symbolic-ref', '--quiet', '--no-recurse', 'HEAD').catch(optional),
      query('rev-parse', '--verify', '--quiet', 'HEAD^{commit}').catch(optional),
    ]);
    const ref = branch.trim(), oid = commit.trim();
    if ((oid && !new RegExp(`^[a-f0-9]{${lines[3] === 'sha256' ? 64 : 40}}$`).test(oid)) || (!oid && !ref)) throw viewError('unsupported');
    return { ref, oid };
  };
  const [{ ref, oid }, config, ignoreFile] = await Promise.all([
    readHead(), configQuery('--get-regexp', '^core\\.(filemode|ignorecase|autocrlf|eol|symlinks)$'),
    configQuery('--path', '--get', 'core.excludesFile'),
  ]);
  const configuredIgnore = ignoreFile.replace(/\0$/, '');
  const globalIgnore = ignoreFile ? configuredIgnore && path.resolve(root, configuredIgnore) : path.join(xdg, 'git', 'ignore');
  return { root, project, gitDir, common, ref, branch: ref.replace(/^refs\/heads\//, ''), oid, format: lines[3], config, globalIgnore,
    executable, readHead, source, configQuery, isSymbolic: refName => query('symbolic-ref', '--quiet', '--no-recurse', refName).catch(optional) };
}

async function copyMetadata(source, target, limit) {
  let stat;
  try { stat = await fs.lstat(source); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!stat.isFile() || stat.size > limit) throw viewError('unsupported');
  await fs.copyFile(source, target);
}
async function lockOriginalIndex(meta) {
  const filename = path.join(meta.gitDir, 'index.lock');
  let handle;
  try { handle = await fs.open(filename, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') throw viewError('operation'); throw error; }
  const owned = await handle.stat({ bigint: true }).catch(() => null);
  return async () => {
    await handle.close().catch(() => {});
    try {
      const current = await fs.lstat(filename, { bigint: true });
      if (!owned || current.dev !== owned.dev || current.ino !== owned.ino || !current.isFile()) return false;
      await fs.unlink(filename);
      return true;
    } catch (error) { return error.code === 'ENOENT'; }
  };
}
async function withReadView(directory, signal, read, { lockIndex = false } = {}) {
  signal?.throwIfAborted();
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-desktop-git-'));
  let release, result;
  try {
    const env = gitEnvironment(scratch), meta = await metadata(directory, env, signal);
    if (lockIndex) release = await lockOriginalIndex(meta);
    const objects = await fs.realpath(path.join(meta.common, 'objects'));
    // Avoid borrowing an object store that redirects to further repositories.
    if (!within(meta.common, objects)) throw viewError('unsupported');
    try { await fs.lstat(path.join(objects, 'info', 'alternates')); throw viewError('unsupported'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    // Use the real object database for blobs only. A private config and index keep
    // hooks, clean/process filters, fsmonitor and index updates out of the user's repo.
    const core = meta.config.split('\0').flatMap(entry => {
      const match = /^core\.(filemode|ignorecase|autocrlf|eol|symlinks)\n(true|false|input|lf|crlf|native)$/.exec(entry);
      return match ? [`${match[1]} = ${match[2]}`] : [];
    });
    const sha256 = meta.format === 'sha256';
    const config = ['[core]', 'bare = false', `repositoryformatversion = ${sha256 ? 1 : 0}`, 'bigFileThreshold = 2m', ...core,
      ...(sha256 ? ['[extensions]', 'objectFormat = sha256'] : []), ''].join('\n');
    const info = path.join(scratch, 'info'), globalIgnore = path.join(scratch, 'global-ignore');
    const resolvedIgnore = meta.globalIgnore && await fs.realpath(meta.globalIgnore).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    await Promise.all([fs.mkdir(info), fs.mkdir(path.join(scratch, 'refs'))]);
    await Promise.all([
      fs.writeFile(path.join(scratch, 'config'), config),
      fs.writeFile(path.join(scratch, 'HEAD'), `${meta.oid || 'ref: refs/heads/pi-desktop-view'}\n`),
      copyMetadata(path.join(meta.gitDir, 'index'), path.join(scratch, 'index'), MAX_INDEX),
      copyMetadata(path.join(meta.common, 'info', 'exclude'), path.join(info, 'exclude'), 1024 * 1024),
      copyMetadata(path.join(meta.common, 'info', 'attributes'), path.join(info, 'attributes'), 1024 * 1024),
      resolvedIgnore && copyMetadata(resolvedIgnore, globalIgnore, 1024 * 1024),
    ]);
    const viewEnv = { ...env, GIT_OBJECT_DIRECTORY: objects };
    const run = (args, maxBuffer, encoding, options = {}) => git(meta.executable, [
      '--git-dir', scratch, '--work-tree', meta.root, '-C', meta.root,
      '-c', 'core.fsmonitor=false', '-c', 'diff.autoRefreshIndex=false', '-c', `core.excludesFile=${globalIgnore}`, ...args,
    ], { signal, env: { ...viewEnv, ...options.env }, maxBuffer, encoding, input: options.input });
    const scope = path.relative(meta.root, meta.project).split(path.sep).join('/') || '.';
    const isolatedHooks = path.join(scratch, 'disabled-hooks');
    const refUpdate = (args, identity) => git(meta.executable, ['-C', meta.root, '--git-dir', meta.gitDir, '--work-tree', meta.root,
      '-c', `core.hooksPath=${isolatedHooks}`, ...args], { env: { ...env, ...identity } });
    result = await read({ ...meta, indexLocked: Boolean(release), refUpdate, scratch, viewEnv }, run, scope);
    return result;
  } finally {
    if (release && !await release() && result) result.lockWarning = true;
    await fs.rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 40 }).catch(() => {});
  }
}

function statusRows(output, root, project) {
  const files = [];
  let truncated = false;
  for (const item of output.split('\0')) {
    let name, index = '.', worktree = '.', conflict = false, untracked = false;
    if (item.startsWith('? ')) { name = item.slice(2); untracked = true; }
    else if (item.startsWith('1 ') || item.startsWith('u ')) {
      // Fixed porcelain v2 fields precede the literal path, which can contain spaces.
      const fields = item.startsWith('1 ') ? 8 : 10;
      let offset = -1;
      for (let field = 0; field < fields; field++) {
        offset = item.indexOf(' ', offset + 1);
        if (offset < 0) break;
      }
      if (offset < 0) continue;
      name = item.slice(offset + 1);
      [index, worktree] = item.slice(2, 4);
      conflict = item.startsWith('u ');
    } else continue;
    if (!insideProject(root, project, name)) continue;
    if (files.length === MAX_ROWS) { truncated = true; break; }
    const label = path.relative(project, path.join(root, ...name.split('/'))).split(path.sep).join('/');
    files.push({ path: name, label, index, worktree, conflict, untracked });
  }
  return { files, truncated };
}
function resultError(error) {
  if (error.viewCode) return { status: error.viewCode };
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return { status: 'large' };
  if (/shared index|sharedindex\./i.test(String(error.stderr || ''))) return { status: 'unsupported' };
  return { status: 'unavailable' };
}

async function readGitStatus(directory, signal) {
  try {
    return await withReadView(directory, signal, async (meta, run, scope) => {
      const output = await run(['status', '--porcelain=v2', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules=all', '--', scope], 2 * 1024 * 1024);
      return { status: 'ready', branch: meta.branch || null, detached: meta.branch ? null : meta.oid.slice(0, 12), ...statusRows(output, meta.root, meta.project) };
    });
  } catch (error) { return resultError(error); }
}
async function readGitDiff(directory, file, layer, signal) {
  if (!['index', 'worktree'].includes(layer)) return { status: 'unavailable' };
  try {
    return await withReadView(directory, signal, async (meta, run) => {
      if (!insideProject(meta.root, meta.project, file)) return { status: 'unavailable' };
      if (layer === 'worktree') {
        const diskPath = path.join(meta.root, ...file.split('/'));
        try {
          if (!within(meta.project, await fs.realpath(diskPath))) return { status: 'unsupported' };
          if ((await fs.lstat(diskPath)).size > 2 * 1024 * 1024) return { status: 'large' };
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
      const argv = ['diff', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-renames', '--no-color', '--unified=3'];
      if (layer === 'index') argv.push('--cached');
      const text = await run([...argv, '--', file], MAX_PATCH);
      if (!text) return { status: 'empty' };
      if (/^Binary files .* differ\r?$/m.test(text)) return { status: 'binary' };
      return { status: 'ready', text };
    });
  } catch (error) { return resultError(error); }
}

function stagedInventory(raw) {
  const files = new Map();
  let conflicts = false, count = 0;
  for (let offset = 0; offset < raw.length;) {
    const separator = raw.indexOf(0, offset);
    const end = separator < 0 ? -1 : raw.indexOf(0, separator + 1);
    if (end < 0) throw viewError('unsupported');
    const header = /^:([0-7]{6}) ([0-7]{6}) ([a-f0-9]+) ([a-f0-9]+) ([A-Z])$/.exec(raw.toString('ascii', offset, separator));
    if (!header) throw viewError('unsupported');
    const [, from, to, oldOid, newOid, change] = header;
    if (change === 'U') conflicts = true;
    count++;
    try { files.set(utf8.decode(raw.subarray(separator + 1, end)), { from, to, oldOid, newOid, change }); }
    catch { /* Preserve these path bytes in the digest but don't offer a lossy name as a selection. */ }
    offset = end + 1;
  }
  return { files, count, conflicts };
}
async function verifyCommitBasis(meta) {
  const markers = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'REBASE_HEAD', 'rebase-apply', 'rebase-merge', 'sequencer'];
  if (!meta.indexLocked) markers.push('index.lock');
  const [head, ...operation] = await Promise.all([meta.readHead(), ...markers.map(async marker => {
    try { await fs.lstat(path.join(meta.gitDir, marker)); return true; }
    catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  })]);
  if (operation.some(Boolean)) throw viewError('operation');
  if (head.oid !== meta.oid || head.ref !== meta.ref) throw viewError('changed');
}
function sensitiveFilename(file) {
  const name = file.split('/').at(-1).toLowerCase();
  return /^(\.env(?:[._-].*)?|\.netrc|\.npmrc|\.pypirc|auth\.json|credentials(?:\.json)?|secrets\.(?:json|ya?ml)|id_(?:rsa|dsa|ecdsa|ed25519))$/.test(name) ||
    /\.(?:key|pem|pfx|p12|ppk|kdbx)$/.test(name);
}
function sensitiveText(text) {
  return /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16})\b|\b(?:api[_-]?key|client[_-]?secret|access[_-]?token|password)\b["']?\s*[:=]\s*["'][^"'\r\n]{8,}["']/i.test(text);
}
function sensitivePatch(text) {
  let inHunk = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) inHunk = false;
    if (line.startsWith('@@ ')) inHunk = true;
    if (inHunk && /^[ +\-]/.test(line) && sensitiveText(line.slice(1))) return true;
  }
  return false;
}
const allowedModes = new Set(['000000', '100644', '100755']);
const cachedPatchArgs = ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--no-renames', '--no-color', '--ita-invisible-in-index', '--unified=3'];
async function previewEntry(run, file, staged, budget) {
  if (sensitiveFilename(file)) return { warning: 'sensitive-path' };
  if (!allowedModes.has(staged.from) || !allowedModes.has(staged.to) || !['A', 'D', 'M', 'T'].includes(staged.change)) {
    return { warning: 'unsupported' };
  }
  if (!budget) return { warning: 'large' };
  try {
    const raw = await run([...cachedPatchArgs, '--', file], Math.min(MAX_PATCH, budget), 'buffer');
    let text;
    try { text = utf8.decode(raw); } catch { return { warning: 'binary', bytes: raw.length }; }
    if (/^Binary files .* differ\r?$/m.test(text) || text.includes('\0')) return { warning: 'binary', bytes: raw.length };
    // A Git pathspec can match a directory too; never show a multi-file patch here.
    if ((text.match(/^diff --git /gm) || []).length !== 1) return { warning: 'unsupported' };
    if (sensitivePatch(text)) return { warning: 'sensitive-content', bytes: raw.length };
    return { text, bytes: raw.length };
  } catch (error) {
    if (resultError(error).status === 'large') return { warning: 'large' };
    throw error;
  }
}

const validRevision = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function validSelection(selection) {
  return Array.isArray(selection) && selection.length > 0 && selection.length <= MAX_PREVIEW_FILES &&
    selection.every(file => typeof file === 'string' && file.length <= 4096) && new Set(selection).size === selection.length;
}
async function snapshotStaging(meta, run, selection) {
  if (selection.some(file => !insideProject(meta.root, meta.project, file))) throw viewError('invalid-selection');
  await verifyCommitBasis(meta);
  // Hash the full raw inventory without publishing paths or patches outside the active project.
  const raw = await run(['diff', '--cached', '--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff', '--no-textconv', '--ita-invisible-in-index', '--ignore-submodules=none', '--'], 2 * 1024 * 1024, 'buffer');
  const staged = stagedInventory(raw);
  if (staged.conflicts) throw viewError('operation');
  const revision = createHash('sha256').update(JSON.stringify([meta.gitDir, meta.project, meta.ref, meta.oid, [...selection].sort()])).update('\0').update(raw).digest('hex');
  return { raw, staged, revision };
}
async function reviewSelection(meta, run, selection, { raw, staged }) {
  if (!selection.every(file => staged.files.has(file))) throw viewError('changed');
  const entries = [];
  let budget = MAX_PREVIEW_BYTES;
  for (const file of selection) {
    const parts = staged.files.get(file);
    const overlaps = raw.includes(Buffer.from(`\0${file}/`));
    const { bytes = 0, ...preview } = overlaps ? { warning: 'unsupported' } : await previewEntry(run, file, parts, budget);
    budget -= bytes;
    const label = path.relative(meta.project, path.join(meta.root, ...file.split('/'))).split(path.sep).join('/');
    entries.push({ label, change: parts.change, ...preview });
  }
  await verifyCommitBasis(meta);
  return entries;
}
async function readGitCommitPreview(directory, selection, previousRevision, signal) {
  if (!validSelection(selection) || (previousRevision !== undefined && !validRevision(previousRevision))) return { status: 'invalid-selection' };
  const readSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  try {
    return await withReadView(directory, readSignal, async (meta, run) => {
      const snapshot = await snapshotStaging(meta, run, selection);
      if (previousRevision !== undefined) {
        await verifyCommitBasis(meta);
        return { status: snapshot.revision === previousRevision ? 'unchanged' : 'changed' };
      }
      const entries = await reviewSelection(meta, run, selection, snapshot);
      const name = selection[0].split('/').at(-1).replace(/[\p{Cc}\u2028\u2029]/gu, ' ').slice(0, 60);
      const verb = { A: 'Ergänze', D: 'Entferne' }[entries[0].change] || 'Aktualisiere';
      const suggestion = entries.length === 1 ? `${verb} ${name}` : `Aktualisiere ${entries.length} Dateien`;
      return { status: 'ready', revision: snapshot.revision, entries, suggestion, excluded: snapshot.staged.count - entries.length };
    });
  } catch (error) { return resultError(error); }
}

async function withVerifiedSelection(directory, selection, revision, { lockIndex = false, signal } = {}, perform) {
  if (!validSelection(selection) || !validRevision(revision)) return { status: 'invalid-selection' };
  try {
    return await withReadView(directory, signal, async (meta, run) => {
      const snapshot = await snapshotStaging(meta, run, selection);
      if (snapshot.revision !== revision) return { status: 'changed' };
      const entries = await reviewSelection(meta, run, selection, snapshot);
      if (entries.some(entry => entry.warning)) return { status: 'blocked' };
      return perform(meta, run, {
        entries, expected: selection.map(file => ({ file, ...snapshot.staged.files.get(file) })),
        excluded: snapshot.staged.count - entries.length,
      });
    }, { lockIndex });
  } catch (error) { return resultError(error); }
}
module.exports = { readGitStatus, readGitDiff, readGitCommitPreview, withVerifiedSelection, verifyCommitBasis, stagedInventory, sensitiveText, withReadView, git, resultError };
