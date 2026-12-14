const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const exec = promisify(execFile);
const MAX_ROWS = 300;
const MAX_INDEX = 16 * 1024 * 1024;
const MAX_PATCH = 256 * 1024;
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
function git(executable, args, { signal, env, maxBuffer = 64 * 1024 }) {
  return exec(executable, ['--no-pager', '--no-optional-locks', '--no-lazy-fetch', '--literal-pathspecs', ...args], {
    cwd: path.dirname(executable), env, signal, maxBuffer, timeout: GIT_TIMEOUT, windowsHide: true,
  }).then(value => value.stdout);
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
  const configQuery = (...opts) => git(executable, [...args, 'config', '--includes', '--null', ...opts], { env: configEnv, signal }).catch(optional);
  const [branch, commit, config, ignoreFile] = await Promise.all([
    query('symbolic-ref', '--quiet', '--short', 'HEAD').catch(optional),
    query('rev-parse', '--verify', '--quiet', 'HEAD^{commit}').catch(optional),
    configQuery('--get-regexp', '^core\\.(filemode|ignorecase|autocrlf|eol|symlinks)$'),
    configQuery('--path', '--get', 'core.excludesFile'),
  ]);
  const oid = commit.trim();
  if ((oid && !new RegExp(`^[a-f0-9]{${lines[3] === 'sha256' ? 64 : 40}}$`).test(oid)) || (!oid && !branch.trim())) throw viewError('unsupported');
  const configuredIgnore = ignoreFile.replace(/\0$/, '');
  const globalIgnore = ignoreFile ? configuredIgnore && path.resolve(root, configuredIgnore) : path.join(xdg, 'git', 'ignore');
  return { root, project, gitDir, common, branch: branch.trim(), oid, format: lines[3], config, globalIgnore, executable };
}

async function copyMetadata(source, target, limit) {
  let stat;
  try { stat = await fs.lstat(source); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!stat.isFile() || stat.size > limit) throw viewError('unsupported');
  await fs.copyFile(source, target);
}
async function withReadView(directory, signal, read) {
  signal?.throwIfAborted();
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'pi-desktop-git-'));
  try {
    const env = gitEnvironment(scratch), meta = await metadata(directory, env, signal);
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
    env.GIT_OBJECT_DIRECTORY = objects;
    const run = (args, maxBuffer) => git(meta.executable, [
      '--git-dir', scratch, '--work-tree', meta.root, '-C', meta.root,
      '-c', 'core.fsmonitor=false', '-c', 'diff.autoRefreshIndex=false', '-c', `core.excludesFile=${globalIgnore}`, ...args,
    ], { signal, env, maxBuffer });
    const scope = path.relative(meta.root, meta.project).split(path.sep).join('/') || '.';
    return await read(meta, run, scope);
  } finally {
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
  if (/shared index|sharedindex\./i.test(error.stderr || '')) return { status: 'unsupported' };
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

module.exports = { readGitStatus, readGitDiff };
