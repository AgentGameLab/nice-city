import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, mock, test } from 'node:test';
import { promisify } from 'node:util';
import './isolate-state.mjs'; // 必须在 common.mjs 之前载入

const tempState = await fs.mkdtemp(path.join(os.tmpdir(), 'art-desk-ui-api-'));
process.env.ART_DESK_STATE = tempState;
const { desk, scenePath, stateDir } = await import('../lib/common.mjs');
const { createServer } = await import('../server.mjs');
const { submitOps } = await import('../lib/store.mjs');
const run = promisify(execFile);
const catalogFile = path.join(desk, 'assets', 'catalog.json');
const plansDir = path.join(desk, 'plans');
const cozyPlan = path.join(plansDir, 'cozy-room.json');
const cleanLint = { overlap: 0, floating: 0, outOfRegion: 0, aisle: 0 };
const missing = 'no-such-scene';
const sceneFiles = [];
let server;
let base;

before(async () => {
  // Disable the polling fallback so the SSE checks require the route to broadcast.
  const schedule = globalThis.setInterval;
  const interval = mock.method(globalThis, 'setInterval', (...args) => {
    const timer = schedule(...args);
    clearInterval(timer);
    return timer;
  });
  try { server = await createServer(); } finally { interval.mock.restore(); }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  try {
    if (server?.listening) {
      await new Promise((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    }
  } finally {
    await Promise.all([...sceneFiles.map((file) => fs.rm(file, { force: true })), fs.rm(tempState, { recursive: true, force: true })]);
  }
});

async function makeScene(nodes = []) {
  const id = `ui-api-${randomUUID()}`;
  const file = scenePath(id);
  const scene = { version: 1, id, env: {}, camera: {}, nodes };
  await fs.writeFile(file, `${JSON.stringify(scene, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  sceneFiles.push(file);
  return id;
}

async function request(url, options) {
  const response = await fetch(`${base}${url}`, { signal: AbortSignal.timeout(5000), ...options });
  return { status: response.status, body: await response.json() };
}

const jsonPost = (url, json) => request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: json });
const post = (url, input) => jsonPost(url, JSON.stringify(input));
const history = (id) => request(`/api/history?sceneId=${encodeURIComponent(id)}`);
const getScene = (id) => request(`/api/scene?id=${id}`);
const ambient = (value) => ({ op: 'env', path: 'ambient', value });

async function withSceneEvents(callback) {
  const controller = new AbortController();
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
    const response = await fetch(`${base}/api/events`, { signal });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    async function expectScene(sceneId, rev) {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end < 0) {
          const { done, value } = await reader.read();
          assert.equal(done, false, `SSE closed before scene ${sceneId} rev ${rev}`);
          buffer += value;
          continue;
        }
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (!event.startsWith('data: ')) continue;
        const data = JSON.parse(event.slice(6));
        if (data.type !== 'scene' || data.sceneId !== sceneId || data.external) continue;
        assert.deepEqual(data, { type: 'scene', sceneId, rev });
        return;
      }
    }
    await callback(expectScene);
  } finally { controller.abort(); }
}

test('GET /api/catalog returns the catalog, exact facets and sorted packs using the stat cache', async () => {
  const readFile = fs.readFile;
  let reads = 0;
  const read = mock.method(fs, 'readFile', (file, ...args) => {
    if (file === catalogFile) reads++;
    return readFile(file, ...args);
  });
  try {
    const first = await request('/api/catalog');
    assert.equal(first.status, 200);
    const { items, facets, packs } = first.body;
    assert.ok(items.length >= 455);
    const source = JSON.parse(await readFile(catalogFile, 'utf8'));
    assert.deepEqual(items, source.items);
    const categories = items.map(({ cat }) => cat).filter(Boolean);
    assert.deepEqual(facets, Object.fromEntries([...new Set(categories)].map((cat) =>
      [cat, categories.filter((value) => value === cat).length])));
    assert.equal(Object.values(facets).reduce((sum, count) => sum + count, 0), categories.length);
    assert.deepEqual(packs, [...new Set(items.map(({ pack }) => pack).filter(Boolean))].sort());
    assert.equal(reads, 1);
    assert.deepEqual(await request('/api/catalog'), first);
    assert.equal(reads, 1);
  } finally { read.mock.restore(); }
});

test('GET /api/catalog handles missing and invalid catalogs', async (t) => {
  const stat = fs.stat;
  const readFile = fs.readFile;
  let missingCatalog = true;
  t.mock.method(fs, 'stat', async (file, ...args) => {
    if (file === catalogFile && missingCatalog) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return stat(file, ...args);
  });
  assert.deepEqual(await request('/api/catalog'), { status: 404, body: { error: '目录不存在' } });
  missingCatalog = false;
  let catalog = { version: 2, items: [] };
  t.mock.method(fs, 'readFile', async (file, ...args) => file === catalogFile ? JSON.stringify(catalog) : readFile(file, ...args));
  assert.equal((await request('/api/catalog')).status, 400);
  catalog = { version: 1, items: {} };
  assert.equal((await request('/api/catalog')).status, 400);
});

test('GET /api/plans returns the four built-in summaries, including item multiplicity', async () => {
  assert.deepEqual(await request('/api/plans'), { status: 200, body: { plans: [
    { id: 'cozy-room', name: '暖灯阅读角', summary: '10×8m · 7 件', itemCount: 7, targetScene: null },
    { id: 'forest-camp', name: '林间营地', summary: '18×16m · 8 件', itemCount: 8, targetScene: null },
    { id: 'lakeside-cafe', name: '湖畔咖啡', summary: '18×14m · 8 件', itemCount: 8, targetScene: null },
    { id: 'night-street', name: '夜市街角', summary: '18×14m · 13 件', itemCount: 13, targetScene: null },
  ] } });
});

test('GET /api/plans ignores invalid filenames and directories, caches reads, and evicts absent files', async (t) => {
  const readdir = fs.readdir;
  const readFile = fs.readFile;
  const stat = fs.stat;
  let missingDir = false;
  let reads = 0;
  const checkedFiles = new Set();
  t.mock.method(fs, 'stat', (file, ...args) => {
    if (path.dirname(file) === plansDir) checkedFiles.add(path.basename(file));
    return stat(file, ...args);
  });
  t.mock.method(fs, 'readdir', async (dir, ...args) => {
    if (dir !== plansDir) return readdir(dir, ...args);
    if (missingDir) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return [...await readdir(dir, ...args),
      { name: 'BAD_ID.json', isFile: () => true },
      { name: 'a'.repeat(42) + '.json', isFile: () => true },
      { name: 'not-a-plan.txt', isFile: () => true },
      { name: 'some-directory.json', isFile: () => false },
    ];
  });
  const before = await request('/api/plans');
  assert.equal(before.status, 200);
  t.mock.method(fs, 'readFile', (file, ...args) => {
    if (path.dirname(file) === plansDir) reads++;
    return readFile(file, ...args);
  });
  assert.deepEqual(await request('/api/plans'), before);
  assert.equal(reads, 0);
  missingDir = true;
  assert.deepEqual(await request('/api/plans'), { status: 200, body: { plans: [] } });
  missingDir = false;
  assert.deepEqual(await request('/api/plans'), before);
  assert.equal(reads, 4);
  assert.deepEqual(checkedFiles, new Set(['cozy-room.json', 'forest-camp.json', 'lakeside-cafe.json', 'night-street.json']));
});

test('GET /api/history validates sceneId and returns 404 for a missing scene', async () => {
  for (const url of ['/api/history', '/api/history?sceneId=..%2Fbad', '/api/history?sceneId=BAD']) {
    assert.deepEqual(await request(url), { status: 400, body: { error: 'sceneId 无效' } });
  }
  assert.equal((await history(missing)).status, 404);
});

test('GET /api/history returns at most 25 committed entries and counts distinct node IDs', async () => {
  const sceneId = await makeScene();
  assert.deepEqual(await history(sceneId), { status: 200, body: { sceneId, rev: 0, entries: [] } });
  for (let rev = 1; rev <= 26; rev++) {
    assert.deepEqual(await post('/api/ops', { sceneId, baseRev: rev - 1, ops: [ambient(rev / 100)] }), { status: 200, body: { rev } });
  }
  const group = { id: 'n_group1', kind: 'group', name: 'group', parent: null, params: {} };
  const child = { ...group, id: 'n_child1', parent: group.id };
  const ops = [{ op: 'add', node: group }, { op: 'add', node: child }, { op: 'set', id: child.id, path: 'name', value: 'child' }];
  assert.deepEqual(await post('/api/ops', { sceneId, ticket: 'history-ticket', label: 'Add group', ops }), { status: 200, body: { rev: 27 } });
  assert.deepEqual(await post('/api/ops', { sceneId, ops: [{ op: 'remove', id: group.id }] }), { status: 200, body: { rev: 28 } });

  const journalFile = path.join(stateDir, `${sceneId}.journal.jsonl`);
  const journal = (await fs.readFile(journalFile, 'utf8')).trim().split('\n').map(JSON.parse);
  await fs.appendFile(journalFile, `${JSON.stringify({ rev: 29, label: 'Uncommitted' })}\n`, 'utf8');
  const result = await history(sceneId);
  assert.equal(result.status, 200);
  const { entries } = result.body;
  assert.deepEqual(result.body, { sceneId, rev: 28, entries });
  assert.deepEqual(entries, Array.from({ length: 25 }, (_, i) => {
    const rev = 28 - i;
    return { rev, summary: rev === 27 ? 'Add group' : '编辑场景', time: journal[rev - 1].ts,
      ticketId: rev === 27 ? 'history-ticket' : null, touchedCount: rev >= 27 ? 2 : 0 };
  }));
});

test('POST /api/plans/apply rejects invalid fields, wrong JSON shapes and missing resources', async () => {
  const sceneId = await makeScene();
  const valid = { sceneId, planId: 'cozy-room' };
  const cases = [
    [{ ...valid, sceneId: '../bad' }, 'sceneId 无效'],
    [{ ...valid, sceneId: 'BAD' }, 'sceneId 无效'],
    [{ planId: valid.planId }, 'sceneId 无效'],
    [{ ...valid, planId: '../evil' }, 'planId 无效'],
    [{ ...valid, planId: 'BAD_ID' }, 'planId 无效'],
    [{ ...valid, planId: ['cozy-room'] }, 'planId 无效'],
    [{ sceneId }, 'planId 无效'],
    ...[{}, null, false, []].map((seed) => [{ ...valid, seed }, 'seed 必须是字符串或有限数值']),
    [null, 'sceneId 无效'],
  ];
  for (const [input, error] of cases) assert.deepEqual(await post('/api/plans/apply', input), { status: 400, body: { error } });
  assert.deepEqual(await jsonPost('/api/plans/apply', '{'), { status: 400, body: { error: 'JSON 请求体无效' } });
  assert.equal((await jsonPost('/api/plans/apply', `{"sceneId":"${sceneId}","planId":"cozy-room","seed":1e999}`)).status, 400);
  assert.deepEqual(await post('/api/plans/apply', { ...valid, planId: 'no-such-plan' }), { status: 404, body: { error: '配方不存在' } });
  assert.equal((await post('/api/plans/apply', { ...valid, sceneId: missing })).status, 404);
  assert.equal((await getScene(sceneId)).body.rev, 0);
});

test('POST /api/plans/apply matches the CLI batch for terrain, hero tags, seed, environment and camera', async (t) => {
  const terrain = { id: 'n_earth1', kind: 'terrain', name: 'terrain', parent: null,
    transform: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] }, params: { heightScale: 30 }, overrides: {} };
  const sceneId = await makeScene([terrain]);
  const readFile = fs.readFile;
  const plan = JSON.parse(await readFile(cozyPlan, 'utf8'));
  plan.items[0].role = 'hero';
  plan.env = { sun: { intensity: 1.5 }, ambient: 0.4 };
  plan.camera = { pos: [1, 2, 3], dof: { focus: 3 } };
  const seed = 42;
  const fixture = path.join(stateDir, 'parity-plan.json');
  const out = path.join(os.tmpdir(), `art-desk-ui-api-${randomUUID()}.json`);
  t.after(() => fs.rm(out, { force: true }));
  await fs.writeFile(fixture, JSON.stringify({ ...plan, seed }), 'utf8');
  const { stdout } = await run(process.execPath, [path.join(desk, 'server', 'cli.mjs'), 'solve', sceneId, fixture, '--out', out]);
  const expected = JSON.parse(await readFile(out, 'utf8'));
  const { placed, dropped, lint } = JSON.parse(stdout);
  t.mock.method(fs, 'readFile', async (file, ...args) => file === cozyPlan ? JSON.stringify(plan) : readFile(file, ...args));

  assert.ok(placed > 0);
  assert.equal(expected[0].path, 'params.pads');
  assert.equal(expected.find((op) => op.node?.name === 'sofa')?.node.role, 'hero');
  assert.deepEqual(expected.slice(-4).map(({ path }) => path), ['sun.intensity', 'ambient', 'camera.pos', 'camera.dof.focus']);
  assert.deepEqual(await post('/api/plans/apply', { sceneId, planId: 'cozy-room', seed }), { status: 200, body: { ok: true, rev: 1, placed, dropped, lint } });
  const journal = JSON.parse(await readFile(path.join(stateDir, `${sceneId}.journal.jsonl`), 'utf8'));
  assert.equal(journal.source, 'desk');
  assert.equal(journal.label, plan.group.name);
  assert.deepEqual(journal.ops, expected);
});

test('POST /api/plans/apply rejects a revision changed between solve and submit', async (t) => {
  const sceneId = await makeScene();
  const unlink = fs.unlink;
  let inject = true;
  t.mock.method(fs, 'unlink', async (file, ...args) => {
    await unlink(file, ...args);
    if (file === path.join(stateDir, 'scene.lock') && inject) {
      inject = false;
      assert.deepEqual(await submitOps({ sceneId, baseRev: 0, ops: [ambient(0.6)] }), { rev: 1 });
    }
  });
  assert.deepEqual(await post('/api/plans/apply', { sceneId, planId: 'cozy-room' }), { status: 409, body: { error: '场景 revision 已变更', rev: 1 } });
  const result = await getScene(sceneId);
  assert.equal(result.status, 200);
  assert.equal(result.body.rev, 1);
  assert.deepEqual(result.body.scene.nodes, []);
  assert.deepEqual(result.body.scene.env, { ambient: 0.6 });
});

test('POST /api/rollback validates sceneId and positive safe revisions', async () => {
  const sceneId = await makeScene();
  assert.deepEqual(await post('/api/ops', { sceneId, ops: [ambient(0.5)] }), { status: 200, body: { rev: 1 } });
  for (const invalid of ['../bad', 'BAD', undefined]) {
    assert.deepEqual(await post('/api/rollback', { sceneId: invalid, toRev: 1 }), { status: 400, body: { error: 'sceneId 无效' } });
  }
  for (const toRev of [0, -1, 1.5, '1', undefined, null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(await post('/api/rollback', { sceneId, toRev }), { status: 400, body: { error: 'toRev 必须是正整数' } });
  }
  assert.deepEqual(await post('/api/rollback', { sceneId, toRev: 2 }), { status: 400, body: { error: '目标 revision 无效' } });
  assert.equal((await post('/api/rollback', { sceneId: missing, toRev: 1 })).status, 404);
  assert.equal((await getScene(sceneId)).body.rev, 1);
});

test('apply and rollback each emit SSE and commit once; undo restores the applied scene byte-for-byte', async () => {
  const sceneId = await makeScene();
  const file = scenePath(sceneId);
  assert.deepEqual(await post('/api/ops', { sceneId, baseRev: 0, ops: [ambient(0.7)] }), { status: 200, body: { rev: 1 } });
  const rev1 = await fs.readFile(file);

  await withSceneEvents(async (expectScene) => {
    const applied = await post('/api/plans/apply', { sceneId, planId: 'cozy-room', seed: 'ui-api-cozy' });
    assert.deepEqual(applied, { status: 200, body: { ok: true, rev: 2, placed: 7, dropped: [], lint: cleanLint } });
    await expectScene(sceneId, 2);
    const result = await getScene(sceneId);
    assert.equal(result.status, 200);
    assert.equal(result.body.rev, 2);
    const { nodes } = result.body.scene;
    assert.equal(nodes.length, applied.body.placed + 1);
    assert.ok(nodes.some((node) => node.kind === 'asset' && node.name === 'sofa'));
    const rev2 = await fs.readFile(file);

    assert.deepEqual(await post('/api/rollback', { sceneId, toRev: 1 }), { status: 200, body: { ok: true, rev: 3, restoredFrom: 1 } });
    await expectScene(sceneId, 3);
    assert.deepEqual(await fs.readFile(file), rev1);
    assert.deepEqual(await getScene(sceneId), { status: 200, body: { rev: 3, scene: JSON.parse(rev1) } });
    const rolled = await history(sceneId);
    assert.equal(rolled.status, 200);
    assert.equal(rolled.body.rev, 3);
    assert.deepEqual(rolled.body.entries.map(({ rev, summary, touchedCount }) => ({ rev, summary, touchedCount })), [
      { rev: 3, summary: '回滚到 rev 1', touchedCount: nodes.length },
      { rev: 2, summary: '暖灯阅读角', touchedCount: nodes.length },
      { rev: 1, summary: '编辑场景', touchedCount: 0 },
    ]);

    assert.deepEqual(await post('/api/undo', { sceneId }), { status: 200, body: { rev: 4, undone: 3 } });
    assert.deepEqual(await fs.readFile(file), rev2);
    assert.deepEqual(await getScene(sceneId), { status: 200, body: { rev: 4, scene: result.body.scene } });
  });
});
