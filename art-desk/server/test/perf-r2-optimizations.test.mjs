import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { createUgcRouter } from '../lib/ugc-router.mjs';
import { lintOps, readCatalog } from '../lib/solver.mjs';
import { findFlat } from '../lib/terrain.mjs';

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function startRouter(store) {
  const router = createUgcRouter({ store });
  const server = http.createServer(async (req, res) => {
    const handled = await router(req, res);
    if (!handled) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'NOT_FOUND' }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      router.close?.();
      server.closeAllConnections?.();
      server.close(resolve);
    }),
  };
}

test('方案 E：万节点 world->chunk 有序引用索引单页查询 < 0.1ms 且跨块迁移/删除顺序一致', () => {
  const store = createUgcStore({ allowDemoLogin: true, privateBetaLock: false });
  const ownerLogin = store.demoLogin({ displayName: 'IndexOwner' });
  const owner = store.resolvePrincipalFromToken(ownerLogin.token);
  store.setVerifiedArchitect(owner.userId, true);

  // 写入 10,000 个节点，每批 50 个落在同一个 chunk（满足单提交最多 4 chunk 门禁）
  const totalNodes = 10_000;
  const batchSize = 50;
  for (let b = 0; b < totalNodes / batchSize; b++) {
    const cx = b % 10;
    const cz = Math.floor(b / 10);
    const ops = [];
    for (let j = 0; j < batchSize; j++) {
      const idx = b * batchSize + j;
      ops.push({
        op: 'add',
        node: {
          id: `n_idx_${idx}`,
          kind: 'group',
          name: `T${idx}`,
          parent: null,
          transform: { p: [cx * 64 + 40, 15.1, cz * 64 + 40], r: [0, 0, 0], s: [1, 1, 1] },
          params: {},
          overrides: {},
        },
      });
    }
    store.commitOps({
      worldSlug: 'polite-coast',
      principal: owner,
      requestId: `req_idx_batch_${b}`,
      summary: `batch ${b}`,
      ops,
    });
  }

  // 预热
  const first = store.getAgentChunk({ worldSlug: 'polite-coast', principal: owner, chunkId: 'c_0_0', limit: 10 });
  assert.equal(first.ok, true);
  assert.equal(first.items.length, 10);

  const samples = [];
  for (let i = 0; i < 50; i++) {
    const t0 = performance.now();
    const page = store.getAgentChunk({ worldSlug: 'polite-coast', principal: owner, chunkId: 'c_0_0', limit: 10 });
    samples.push(performance.now() - t0);
    assert.equal(page.items.length, 10);
  }
  const medMs = median(samples);
  assert.ok(medMs < 0.2, `万节点 getAgentChunk 单页中位耗时 ${medMs.toFixed(4)}ms 超标（预期 < 0.1ms，门禁 0.2ms）`);

  // 验证跨块移动与删除后索引同步
  store.commitOps({
    worldSlug: 'polite-coast',
    principal: owner,
    requestId: 'req_idx_move_del',
    summary: 'move and delete',
    ops: [
      { op: 'update', id: 'n_idx_0', patch: { transform: { p: [640 + 4, 15.1, 4] } } },
      { op: 'remove', id: 'n_idx_1' },
    ],
  });
  const movedChunk = store.getAgentChunk({ worldSlug: 'polite-coast', principal: owner, chunkId: 'c_10_0', limit: 10 });
  assert.ok(movedChunk.items.some((it) => it.id === 'n_idx_0'), '跨块移动后新块必须包含该节点');
  const oldPage = store.getAgentChunk({ worldSlug: 'polite-coast', principal: owner, chunkId: 'c_0_0', limit: 10 });
  assert.ok(!oldPage.items.some((it) => it.id === 'n_idx_0'), '跨块移动后旧块不得残留该节点');
  assert.ok(!oldPage.items.some((it) => it.id === 'n_idx_1'), '删除后旧块不得残留该节点');
});

test('方案 I：chunks/manifest 与 chunks/delta HTTP 契约、权限隔离、跨块迁移、删除与超窗 resync', async () => {
  const store = createUgcStore({ allowDemoLogin: true, privateBetaLock: false });
  const ownerLogin = store.demoLogin({ displayName: 'DeltaOwner' });
  const owner = store.resolvePrincipalFromToken(ownerLogin.token);
  const outsiderLogin = store.demoLogin({ displayName: 'Outsider' });
  const { baseUrl, close } = await startRouter(store);

  try {
    const authHeaders = { authorization: `Bearer ${ownerLogin.token}` };

    // 1. 全量 manifest
    const m0Res = await fetch(`${baseUrl}/api/v4/gai/v4/worlds/polite-coast/chunks/manifest`, { headers: authHeaders });
    assert.equal(m0Res.status, 200);
    assert.match(m0Res.headers.get('cache-control') || '', /private.*no-store/i);
    const m0 = await m0Res.json();
    assert.equal(m0.ok, true);
    assert.equal(m0.worldSlug, 'polite-coast');
    assert.ok(Array.isArray(m0.chunks) && m0.totalChunks >= m0.chunks.length);
    const baseRev = m0.publishedRev;

    // 2. noop delta
    const dNoopRes = await fetch(`${baseUrl}/api/v4/gai/v4/worlds/polite-coast/chunks/delta?sinceRev=${baseRev}`, { headers: authHeaders });
    assert.equal(dNoopRes.status, 200);
    const dNoop = await dNoopRes.json();
    assert.equal(dNoop.mode, 'noop');
    assert.deepEqual(dNoop.upsertNodes, []);
    assert.deepEqual(dNoop.removeIds, []);

    // 3. 新增 + 修改/跨块迁移 + 删除
    store.commitOps({
      worldSlug: 'polite-coast',
      principal: owner,
      requestId: 'req_delta_1',
      summary: 'add two',
      ops: [
        { op: 'add', node: { id: 'n_d1', kind: 'box', name: 'D1', parent: null, transform: { p: [40, 15.1, 40], r: [0, 0, 0], s: [1, 1, 1] }, params: {}, overrides: {} } },
        { op: 'add', node: { id: 'n_d2', kind: 'box', name: 'D2', parent: null, transform: { p: [41, 15.1, 40], r: [0, 0, 0], s: [1, 1, 1] }, params: {}, overrides: {} } },
      ],
    });
    store.commitOps({
      worldSlug: 'polite-coast',
      principal: owner,
      requestId: 'req_delta_2',
      summary: 'move d1 and remove d2',
      ops: [
        { op: 'update', id: 'n_d1', patch: { transform: { p: [72, 15.1, 4] } } },
        { op: 'remove', id: 'n_d2' },
      ],
    });

    // sinceRev 过滤 manifest
    const mIncRes = await fetch(`${baseUrl}/api/v4/gai/v4/worlds/polite-coast/chunks/manifest?sinceRev=${baseRev}`, { headers: authHeaders });
    assert.equal(mIncRes.status, 200);
    const mInc = await mIncRes.json();
    assert.equal(mInc.sinceRev, baseRev);
    assert.ok(mInc.chunks.length >= 2, '跨块迁移应至少涉及旧新 2 个变更块');
    assert.ok(mInc.chunks.every((c) => c.rev > baseRev));

    // delta 精确合并
    const dRes = await fetch(`${baseUrl}/api/v4/gai/v4/worlds/polite-coast/chunks/delta?sinceRev=${baseRev}`, { headers: authHeaders });
    assert.equal(dRes.status, 200);
    assert.match(dRes.headers.get('cache-control') || '', /private.*no-store/i);
    const d = await dRes.json();
    assert.equal(d.mode, 'delta');
    assert.equal(d.fromRev, baseRev);
    assert.equal(d.toRev, mInc.publishedRev);
    const upsertedD1 = d.upsertNodes.find((n) => n.id === 'n_d1');
    assert.ok(upsertedD1, 'upsertNodes 应包含 n_d1 最新状态');
    assert.deepEqual(upsertedD1.transform.p, [72, 15.1, 4]);
    assert.ok(!d.upsertNodes.some((n) => n.id === 'n_d2'), '已删除的 n_d2 不得出现在 upsertNodes');

    // rev_ahead resync
    const dAheadRes = await fetch(`${baseUrl}/api/v4/gai/v4/worlds/polite-coast/chunks/delta?sinceRev=${d.toRev + 99}`, { headers: authHeaders });
    const dAhead = await dAheadRes.json();
    assert.equal(dAhead.mode, 'resync');
    assert.equal(dAhead.reason, 'rev_ahead');

    // 连续提交 >20 rev 触发 out_of_window resync
    for (let i = 0; i < 22; i++) {
      store.commitOps({
        worldSlug: 'polite-coast',
        principal: owner,
        requestId: `req_delta_win_${i}`,
        summary: `win ${i}`,
        ops: [{ op: 'update', id: 'n_d1', patch: { name: `D1_${i}` } }],
      });
    }
    const dOldRes = await fetch(`${baseUrl}/api/v4/gai/v4/worlds/polite-coast/chunks/delta?sinceRev=${baseRev}`, { headers: authHeaders });
    const dOld = await dOldRes.json();
    assert.equal(dOld.mode, 'resync');
    assert.equal(dOld.reason, 'out_of_window');

    // 未登录访问 delta / chunk 详情必须 401（防未鉴权批量扒全站蓝图）
    const unauthDelta = await fetch(`${baseUrl}/api/v4/gai/v4/worlds/polite-coast/chunks/delta?sinceRev=0`);
    assert.equal(unauthDelta.status, 401);
    const unauthChunk = await fetch(`${baseUrl}/api/v4/gai/v4/worlds/polite-coast/chunks/c_0_0`);
    assert.equal(unauthChunk.status, 401);

    const code = store.createDeviceCode({ scopes: ['wish:read'] });
    store.approveDeviceCode({ userCode: code.userCode, ownerUserId: owner.userId });
    const { accessToken } = store.exchangeDeviceToken({ deviceCode: code.deviceCode });
    for (const route of ['worlds/polite-coast/parcels/mine', 'gai/v4/worlds/polite-coast/chunks/c_0_0',
      'gai/v4/worlds/polite-coast/chunks/delta?sinceRev=0']) {
      const res = await fetch(`${baseUrl}/api/v4/${route}`, { headers: { authorization: `Bearer ${accessToken}` } });
      assert.equal(res.status, 403, route);
      assert.equal((await res.json()).error.code, 'INSUFFICIENT_SCOPE');
    }
    for (const mode of ['private', 'team']) {
      const slug = `${mode}-delta-world`;
      store.createWorld({ slug, mode, ownerUserId: owner.userId });
      for (const endpoint of ['manifest', 'delta?sinceRev=0', 'c_0_0']) {
        const url = `${baseUrl}/api/v4/gai/v4/worlds/${slug}/chunks/${endpoint}`;
        assert.equal((await fetch(url)).status, 401, url);
        const outsider = await fetch(url, { headers: { authorization: `Bearer ${outsiderLogin.token}` } });
        assert.equal(outsider.status, 403, url);
        assert.equal((await fetch(url, { headers: authHeaders })).status, 200, url);
      }
    }
  } finally {
    await close();
  }
});

test('方案 G：WAL/快照重启前后 leaderboards 与 head ETag 严格一致且写后即时变更', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ugc-etag-restart-'));
  const snapshotPath = path.join(tmpDir, 'ugc-state.json');
  const secret = 'etag-restart-secret';

  try {
    const storeA = createUgcStore({
      snapshotPath,
      secret,
      allowDemoLogin: true,
      privateBetaLock: false,
      walCheckpointIdleMs: 0,
      walCheckpointOps: 10_000,
    });
    const login = storeA.demoLogin({ displayName: 'EtagUser' });
    const user = storeA.resolvePrincipalFromToken(login.token);
    await storeA.flushPersistence({ checkpoint: false });

    storeA.setLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: user, liked: true });
    await storeA.flushPersistence({ checkpoint: false });

    const lbA = storeA.getLeaderboardsEncoded('polite-coast');
    const headA = storeA.getPublicHeadEncoded('polite-coast');

    // 从 snapshot + WAL 重启
    const storeB = createUgcStore({
      snapshotPath,
      secret,
      allowDemoLogin: true,
      privateBetaLock: false,
      walCheckpointIdleMs: 0,
    });
    const lbB = storeB.getLeaderboardsEncoded('polite-coast');
    const headB = storeB.getPublicHeadEncoded('polite-coast');

    assert.equal(lbB.etag, lbA.etag, 'WAL 重启后 leaderboards ETag 必须严格一致');
    assert.equal(headB.etag, headA.etag, 'WAL 重启后 head ETag 必须严格一致');
    assert.deepEqual(lbB.buffer, lbA.buffer, 'WAL 重启后 leaderboards 响应 Buffer 必须逐字节一致');
    assert.deepEqual(headB.buffer, headA.buffer, 'WAL 重启后 head 响应 Buffer 必须逐字节一致');

    // 新写操作后 ETag 必须立即变更
    storeB.setLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: user, liked: false });
    const lbAfter = storeB.getLeaderboardsEncoded('polite-coast');
    assert.notEqual(lbAfter.etag, lbB.etag, '写操作后 leaderboards ETag 必须即时失效更新');
    await storeB.flushPersistence();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('方案 A：lintOps 500 节点 500 改宽相网格优化准确且高效', async () => {
  const catalog = await readCatalog();
  const table = 'kaykit-restaurant/table_round_A_small';
  const chair = 'kaykit-furniture/chair_A_wood';
  const bounds = { shape: 'rect', center: [0, 0, 0], width: 52, depth: 40 };
  const nodes = Array.from({ length: 500 }, (_, i) => ({
    id: `n_${i.toString(36).padStart(6, '0')}`,
    kind: 'asset',
    parent: null,
    params: { asset: i % 5 === 0 ? table : chair },
    transform: { p: [2 * (i % 25) - 24, 0, 2 * Math.floor(i / 25) - 19], r: [0, 0, 0], s: [1, 1, 1] },
    overrides: {},
  }));
  const scene = { version: 1, id: 'lint-500', env: {}, camera: {}, region: bounds, nodes };
  const ops = nodes.map(({ id }) => ({ op: 'set', id, path: 'transform.r', value: [0, 15, 0] }));

  // 预热
  const warm = lintOps(scene, ops, catalog, bounds);
  assert.deepEqual(warm, { overlap: 0, floating: 0, outOfRegion: 0, aisle: 95 });

  const samples = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    const res = lintOps(scene, ops, catalog, bounds);
    samples.push(performance.now() - t0);
    assert.deepEqual(res, { overlap: 0, floating: 0, outOfRegion: 0, aisle: 95 });
  }
  const medMs = median(samples);
  assert.ok(medMs < 12, `lintOps 500 节点中位耗时 ${medMs.toFixed(2)}ms 超标（目标 < 7ms，门禁 12ms）`);
});

test('方案 C：terrain.findFlat(r=12) 水下圆盘早退结果正确且高效', async () => {
  const scene = {
    version: 1,
    id: 'terrain-flat-perf',
    env: {},
    camera: {},
    nodes: [
      {
        id: 'n_terrain',
        kind: 'terrain',
        name: 'Island',
        parent: null,
        transform: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] },
        params: { size: 256, resolution: 160, seed: 42 },
        overrides: {},
      },
    ],
  };

  // 预热高度场缓存
  const warm = await findFlat(scene, 12);
  assert.ok(Array.isArray(warm) && warm.length > 0, 'findFlat 应返回有效平地列表');

  const samples = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    const sites = await findFlat(scene, 12);
    samples.push(performance.now() - t0);
    assert.deepEqual(sites, warm, 'findFlat 结果必须完全确定性一致');
  }
  const medMs = median(samples);
  assert.ok(medMs < 15, `findFlat(r=12) 中位耗时 ${medMs.toFixed(2)}ms 超标（目标 < 11ms，门禁 15ms）`);
});
