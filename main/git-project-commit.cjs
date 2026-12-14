const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { withVerifiedSelection, verifyCommitBasis, stagedInventory, sensitiveText } = require('./git-changes.cjs');

const COMMIT_HOOKS = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'reference-transaction'];
const refusal = status => ({ status });

function normalizeMessage(value) {
  if (typeof value !== 'string' || value.length > 500) return null;
  const message = value.replace(/\r\n?/g, '\n').trim();
  if (!message || /[\x00-\x08\x0B-\x1F\x7F]/.test(message) || sensitiveText(message)) return null;
  return message;
}
async function hasCommitHook(common) {
  const hooks = path.join(common, 'hooks');
  const names = await fs.readdir(hooks).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
  return names.some(name => COMMIT_HOOKS.includes(name.toLowerCase().replace(/\.(?:exe|cmd|bat)$/, '')));
}
function readIdent(line) {
  const result = /^([^<>\r\n]+) <([^<>\r\n]+)> \d+ [+-]\d{4}$/.exec(line.trim());
  return result ? { name: result[1], email: result[2] } : null;
}
async function commitPolicy(meta) {
  if (!meta.ref.startsWith('refs/heads/') || await meta.isSymbolic(meta.ref)) return refusal('branch-required');
  const [signature, hookPath, hook] = await Promise.all([
    meta.configQuery('--bool', '--get', 'commit.gpgSign'),
    meta.configQuery('--path', '--get', 'core.hooksPath'),
    hasCommitHook(meta.common),
  ]);
  if (signature === 'true\0') return refusal('signing-required');
  if (hookPath || hook) return refusal('hooks-present');
  const ident = name => meta.source(['-c', 'user.useConfigOnly=true', 'var', name]).then(readIdent, () => null);
  const [author, committer] = await Promise.all([ident('GIT_AUTHOR_IDENT'), ident('GIT_COMMITTER_IDENT')]);
  if (!author || !committer) return refusal('identity-required');
  return { status: 'ready', author, committer };
}
function approvalFor(revision, message, policy) {
  return createHash('sha256').update(JSON.stringify([revision, message, policy.author, policy.committer])).digest('hex');
}
function identityEnvironment({ author, committer }) {
  return {
    GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email,
    GIT_COMMITTER_NAME: committer.name, GIT_COMMITTER_EMAIL: committer.email,
  };
}
async function prepareGitCommit(directory, selection, revision, message, signal) {
  const normalizedMessage = normalizeMessage(message);
  if (!normalizedMessage) return refusal('invalid-message');
  return withVerifiedSelection(directory, selection, revision, { signal }, async (meta, _run, { entries, excluded }) => {
    const policy = await commitPolicy(meta);
    if (policy.status !== 'ready') return policy;
    await verifyCommitBasis(meta);
    return { status: 'ready', branch: meta.branch, author: policy.author, committer: policy.committer,
      message: normalizedMessage, labels: entries.map(entry => entry.label), excluded,
      approval: approvalFor(revision, normalizedMessage, policy) };
  });
}

async function selectedTree(meta, run, expected) {
  // Rebuild the private index from HEAD, not from either current working files or the full live index.
  await run(['read-tree', meta.oid || '--empty']);
  const base = (await run(['write-tree'])).trim();
  const changes = [...expected].sort((a, b) => Number(a.to !== '000000') - Number(b.to !== '000000'));
  const input = changes.map(change => `${change.to} ${change.newOid}\t${change.file}\0`).join('');
  await run(['update-index', '-z', '--index-info'], undefined, undefined, { input });
  const tree = (await run(['write-tree'])).trim();
  const proof = stagedInventory(await run(['diff-tree', '-r', '--raw', '-z', '--no-abbrev', '--no-renames', '--ignore-submodules=none', base, tree, '--'], 2 * 1024 * 1024, 'buffer'));
  const exact = proof.count === expected.length && expected.every(change => {
    const item = proof.files.get(change.file);
    return item && item.oldOid === change.oldOid && item.newOid === change.newOid && item.from === change.from && item.to === change.to;
  });
  return exact ? tree : null;
}
async function updateConfirmedBranch(meta, commit, message, identity) {
  const old = meta.oid || '0'.repeat(meta.format === 'sha256' ? 64 : 40);
  try {
    await meta.refUpdate(['update-ref', '--no-deref', '-m', `commit: ${message.split('\n')[0]}`, meta.ref, commit, old], identity);
    return { status: 'committed', commit, branch: meta.branch };
  } catch {
    // In particular, never repeat a timed-out ref update without knowing its outcome.
    try {
      const current = (await meta.refUpdate(['rev-parse', '--verify', '--quiet', meta.ref], identity)).trim();
      if (current === commit) return { status: 'committed', commit, branch: meta.branch };
      return refusal('ref-not-updated');
    } catch { return refusal('ref-uncertain'); }
  }
}
async function commitGitSelection(directory, selection, revision, message, approval) {
  const normalizedMessage = normalizeMessage(message);
  if (!normalizedMessage || typeof approval !== 'string') return refusal('invalid-message');
  return withVerifiedSelection(directory, selection, revision, { lockIndex: true }, async (meta, run, { expected, excluded }) => {
    const policy = await commitPolicy(meta);
    if (policy.status !== 'ready') return policy;
    if (approvalFor(revision, normalizedMessage, policy) !== approval) return refusal('changed');
    const tree = await selectedTree(meta, run, expected);
    if (!tree) return refusal('tree-mismatch');
    const identity = identityEnvironment(policy);
    const args = ['commit-tree', tree, ...(meta.oid ? ['-p', meta.oid] : []), '-F', '-'];
    const commit = (await run(args, undefined, undefined, { env: identity, input: `${normalizedMessage}\n` })).trim();
    if (!new RegExp(`^[a-f0-9]{${meta.format === 'sha256' ? 64 : 40}}$`).test(commit)) return refusal('unavailable');
    const latestPolicy = await commitPolicy(meta);
    if (latestPolicy.status !== 'ready') return latestPolicy;
    if (approvalFor(revision, normalizedMessage, latestPolicy) !== approval) return refusal('changed');
    await verifyCommitBasis(meta);
    const result = await updateConfirmedBranch(meta, commit, normalizedMessage, identity);
    if (result.status === 'committed') result.excluded = excluded;
    return result;
  });
}

module.exports = { prepareGitCommit, commitGitSelection };
