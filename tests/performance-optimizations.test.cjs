const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { managedPi } = require('../rpc.cjs');
const { createChatIndex } = require('../chat-index.cjs');
const { locateChatEntries } = require('../chat-entry-target.cjs');
const {
  MIN_LOADED_PROJECTS,
  MAX_LOADED_PROJECTS,
  DEFAULT_MAX_LOADED_PROJECTS,
  normalizePerformanceSettings,
  parsePerformanceSettings,
  loadPerformanceSettings,
  savePerformanceSettings,
  parseTasklistMemoryMb,
  parsePsMemoryMb,
  estimateMemoryForCount,
  createProjectPool,
} = require('../main/project-pool.cjs');
const { messagesDigest, createChatDomCache } = require('../renderer/chat-cache.js');

const packageDir = () => managedPi(path.resolve(__dirname, '../..')).packageDir;

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('performance settings normalize, validate, and persist atomically', t => {
  const dir = makeTempDir(t, 'pi-perf-settings-');
  const file = path.join(dir, 'performance-settings.json');

  assert.deepEqual(loadPerformanceSettings(file), { maxLoadedProjects: DEFAULT_MAX_LOADED_PROJECTS });
  assert.deepEqual(normalizePerformanceSettings({ maxLoadedProjects: 0 }), { maxLoadedProjects: MIN_LOADED_PROJECTS });
  assert.deepEqual(normalizePerformanceSettings({ maxLoadedProjects: 99 }), { maxLoadedProjects: MAX_LOADED_PROJECTS });
  assert.deepEqual(normalizePerformanceSettings({ maxLoadedProjects: 'bad' }), { maxLoadedProjects: DEFAULT_MAX_LOADED_PROJECTS });

  assert.throws(() => parsePerformanceSettings({ maxLoadedProjects: 0 }));
  assert.throws(() => parsePerformanceSettings({ maxLoadedProjects: MAX_LOADED_PROJECTS + 1 }));
  assert.throws(() => parsePerformanceSettings({ maxLoadedProjects: 2.5 }));

  const saved = savePerformanceSettings(file, { maxLoadedProjects: 5 });
  assert.deepEqual(saved, { maxLoadedProjects: 5 });
  assert.deepEqual(loadPerformanceSettings(file), { maxLoadedProjects: 5 });

  fs.writeFileSync(file, '{invalid json');
  assert.deepEqual(loadPerformanceSettings(file), { maxLoadedProjects: DEFAULT_MAX_LOADED_PROJECTS });
});

test('project pool enforces LRU limit, resizing, removal on exit, and idle eviction', async () => {
  const stopped = [];
  const makeClient = id => ({ id, ended: false, child: { pid: 1000 + id } });
  const pool = createProjectPool({
    maxLoaded: 3, // 1 active + 2 background
    idleTimeoutMs: 0,
    stopClient: (client, projectId) => {
      stopped.push({ id: client.id, projectId });
      client.ended = true;
    },
  });

  const c1 = makeClient(1), c2 = makeClient(2), c3 = makeClient(3);
  assert.equal(pool.park({ projectId: 'p1', cwd: '/p1', client: c1 }), true);
  assert.equal(pool.park({ projectId: 'p2', cwd: '/p2', client: c2 }), true);
  assert.equal(pool.size(), 2);

  // Parking a 3rd background project evicts the least recently used (p1).
  assert.equal(pool.park({ projectId: 'p3', cwd: '/p3', client: c3 }), true);
  assert.equal(pool.size(), 2);
  assert.equal(pool.has('p1'), false);
  assert.equal(pool.has('p2'), true);
  assert.equal(pool.has('p3'), true);
  assert.deepEqual(stopped, [{ id: 1, projectId: 'p1' }]);

  // Taking p2 removes it cleanly without stopping it.
  const taken = pool.take('p2');
  assert.equal(taken.client, c2);
  assert.equal(pool.size(), 1);
  assert.equal(c2.ended, false);

  // Removing a crashed client does not invoke stopClient.
  assert.equal(pool.removeClient(c3), true);
  assert.equal(pool.size(), 0);
  assert.equal(stopped.length, 1);

  // Lowering limit to 2 (1 background) evicts oldest when 2 are parked.
  const c4 = makeClient(4), c5 = makeClient(5);
  pool.park({ projectId: 'p4', cwd: '/p4', client: c4 });
  pool.park({ projectId: 'p5', cwd: '/p5', client: c5 });
  await pool.setMaxLoaded(2);
  assert.equal(pool.size(), 1);
  assert.equal(pool.has('p4'), false);
  assert.equal(pool.has('p5'), true);

  // Setting limit to 1 (0 background) stops parked clients immediately on park.
  await pool.setMaxLoaded(1);
  assert.equal(pool.size(), 0);
  const c6 = makeClient(6);
  assert.equal(pool.park({ projectId: 'p6', cwd: '/p6', client: c6 }), false);
  assert.equal(c6.ended, true);

  // Idle timeout evicts parked background processes automatically.
  const idleStopped = [];
  const idlePool = createProjectPool({
    maxLoaded: 2,
    idleTimeoutMs: 40,
    stopClient: (_client, projectId) => { idleStopped.push(projectId); },
  });
  idlePool.park({ projectId: 'idle-proj', cwd: '/idle', client: makeClient(7) });
  assert.equal(idlePool.size(), 1);
  await new Promise(resolve => setTimeout(resolve, 90));
  assert.equal(idlePool.size(), 0);
  assert.deepEqual(idleStopped, ['idle-proj']);
});

test('memory parsers handle localized tasklist and ps outputs plus estimates', () => {
  const winCsv = [
    '"node.exe","1234","Console","1","148.480 K"',
    '"node.exe","5678","Console","1","204,800 K"',
    '"other.exe","9999","Console","1","512,000 K"',
  ].join('\r\n');
  const winMem = parseTasklistMemoryMb(winCsv, new Set([1234, 5678]));
  assert.equal(winMem.get(1234), 145);
  assert.equal(winMem.get(5678), 200);
  assert.equal(winMem.has(9999), false);

  const unixPs = '  1234  153600\n  5678  204800\n';
  const unixMem = parsePsMemoryMb(unixPs, new Set([1234]));
  assert.equal(unixMem.get(1234), 150);
  assert.equal(unixMem.has(5678), false);

  const estimate = estimateMemoryForCount(3, { measuredAverageMb: 180 });
  assert.equal(estimate.count, 3);
  assert.equal(estimate.calibratedMb, 540);
  assert.ok(estimate.lowMb < estimate.typicalMb && estimate.typicalMb < estimate.highMb);
});

test('chat DOM cache validates message digests and bounds entries and messages', () => {
  const m1 = [{ role: 'user', content: 'Hallo', timestamp: 1 }];
  const m2 = [{ role: 'user', content: 'Hallo!', timestamp: 1 }];
  const mTool = [{ role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'bash', arguments: { cmd: 'ls' } }] }];
  const mTool2 = [{ role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'bash', arguments: { cmd: 'pwd' } }] }];
  const mImg = [{ role: 'user', content: [{ type: 'image', mimeType: 'image/png', data: 'a'.repeat(80) }] }];
  const mImg2 = [{ role: 'user', content: [{ type: 'image', mimeType: 'image/png', data: 'b'.repeat(80) }] }];

  assert.equal(messagesDigest(m1), messagesDigest(structuredClone(m1)));
  assert.notEqual(messagesDigest(m1), messagesDigest(m2));
  assert.notEqual(messagesDigest(mTool), messagesDigest(mTool2));
  assert.notEqual(messagesDigest(mImg), messagesDigest(mImg2));

  const cache = createChatDomCache({ maxEntries: 2, maxTotalMessages: 100 });
  assert.equal(cache.save({ key: 'p1\0c1', projectId: 'p1', digest: 'd1', messageCount: 40, nodes: ['n1'] }), true);
  assert.equal(cache.save({ key: 'p1\0c2', projectId: 'p1', digest: 'd2', messageCount: 40, nodes: ['n2'] }), true);
  assert.equal(cache.size(), 2);
  assert.equal(cache.totalMessages(), 80);

  // Exceeding maxTotalMessages evicts oldest entry.
  assert.equal(cache.save({ key: 'p2\0c3', projectId: 'p2', digest: 'd3', messageCount: 40, nodes: ['n3'] }), true);
  assert.equal(cache.has('p1\0c1'), false);
  assert.equal(cache.size(), 2);

  // Oversize single chat is not cached.
  assert.equal(cache.save({ key: 'p2\0huge', projectId: 'p2', digest: 'dh', messageCount: 150, nodes: ['nh'] }), false);

  // Digest mismatch drops the stale entry and returns null.
  assert.equal(cache.take('p1\0c2', 'wrong-digest'), null);
  assert.equal(cache.has('p1\0c2'), false);

  // Matching digest returns and consumes the entry.
  const hit = cache.take('p2\0c3', 'd3');
  assert.deepEqual(hit.nodes, ['n3']);
  assert.equal(cache.size(), 0);
  assert.equal(cache.totalMessages(), 0);

  cache.save({ key: 'p1\0a', projectId: 'p1', digest: 'da', messageCount: 5, nodes: [] });
  cache.save({ key: 'p2\0b', projectId: 'p2', digest: 'db', messageCount: 5, nodes: [] });
  cache.deleteProject('p1');
  assert.equal(cache.has('p1\0a'), false);
  assert.equal(cache.has('p2\0b'), true);
  cache.clear();
  assert.equal(cache.size(), 0);
});

test('batch entry locator and chatIndex directory cache work and invalidate on change', { timeout: 15_000 }, async t => {
  const pkg = packageDir();
  const { buildSessionProjection } = await import(pathToFileURL(path.join(pkg, 'dist', 'index.js')).href);
  const ts = 1700200000000;
  const iso = new Date(ts).toISOString();
  const sessionEntries = [
    { id: 'u1', parentId: null, type: 'message', timestamp: iso, message: { role: 'user', content: 'Erste Frage', timestamp: ts } },
    { id: 'a1', parentId: 'u1', type: 'message', timestamp: iso, message: { role: 'assistant', content: [{ type: 'text', text: 'Erste Antwort' }], timestamp: ts + 1 } },
    { id: 'u2', parentId: 'a1', type: 'message', timestamp: iso, message: { role: 'user', content: 'Zweite Frage', timestamp: ts + 2 } },
    { id: 'a2', parentId: 'u2', type: 'message', timestamp: iso, message: { role: 'assistant', content: [{ type: 'text', text: 'Zweite Antwort' }], timestamp: ts + 3 } },
  ];

  const batch = locateChatEntries(buildSessionProjection, sessionEntries, 'a2', ['a1', 'a2', 'missing']);
  assert.equal(batch.a1.index, 1);
  assert.equal(batch.a1.ordinal, 0);
  assert.equal(batch.a2.index, 3);
  assert.equal(batch.a2.ordinal, 1);
  assert.equal(batch.missing, undefined);

  const dir = makeTempDir(t, 'pi-chat-index-cache-');
  const sessionFile = path.join(dir, 'chat-1.jsonl');
  const header = { type: 'session', version: 3, id: 'chat-1', timestamp: iso, cwd: dir };
  fs.writeFileSync(sessionFile, [header, ...sessionEntries].map(line => JSON.stringify(line)).join('\n') + '\n');

  const index = createChatIndex();
  t.after(() => index.close());

  const fromFile = await index.locateEntriesInFile(pkg, dir, dir, 'chat-1', ['a1', 'a2', 'missing']);
  assert.equal(fromFile.a1.ordinal, 0);
  assert.equal(fromFile.a2.ordinal, 1);
  assert.equal(fromFile.missing, undefined);

  const firstList = await index.list(pkg, dir, dir);
  assert.equal(firstList.length, 1);
  assert.equal(firstList[0].id, 'chat-1');
  assert.equal(firstList[0].preview, 'Erste Frage');

  // Cached second call returns identical result.
  const cachedList = await index.list(pkg, dir, dir);
  assert.deepEqual(cachedList, firstList);

  // Appending a session_info rename invalidates the directory signature cache.
  fs.appendFileSync(sessionFile, JSON.stringify({
    id: 'name-1', parentId: 'a2', type: 'session_info', timestamp: new Date(ts + 4).toISOString(), name: 'Umbenannter Chat',
  }) + '\n');
  const updatedList = await index.list(pkg, dir, dir);
  assert.equal(updatedList[0].name, 'Umbenannter Chat');
  assert.equal(updatedList[0].preview, 'Erste Frage');
});
