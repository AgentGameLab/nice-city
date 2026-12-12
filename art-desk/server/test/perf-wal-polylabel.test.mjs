import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { describeScene, lintOps, readCatalog, solvePlan } from '../lib/solver.mjs';

const EPS = 1e-5;
const round = (n) => Number(n.toFixed(6)) || 0;

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function insideConvex(poly, point) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
    if (Math.abs(cross) < EPS) continue;
    const current = Math.sign(cross);
    if (sign && sign !== current) return false;
    sign = current;
  }
  return true;
}

function segDist(point, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dz));
}

function polyPointDist(poly, point) {
  if (insideConvex(poly, point)) return 0;
  let gap = Infinity;
  for (let i = 0; i < poly.length; i++) {
    gap = Math.min(gap, segDist(point, poly[i], poly[(i + 1) % poly.length]));
  }
  return gap;
}

function referenceClearanceAt(region, obstaclePolys, px, pz) {
  const [cx, , cz] = region.center;
  const regClearance = region.shape === 'circle'
    ? region.radius - Math.hypot(px - cx, pz - cz)
    : Math.min(
      px - (cx - region.width / 2),
      pz - (cz - region.depth / 2),
      (cx + region.width / 2) - px,
      (cz + region.depth / 2) - pz,
    );
  let d = regClearance;
  for (const poly of obstaclePolys) {
    d = Math.min(d, polyPointDist(poly, [px, pz]));
  }
  return d;
}

function referenceLargestCircle(region, obstaclePolys) {
  const [cx, floorY, cz] = region.center;
  const hw = region.shape === 'circle' ? region.radius : region.width / 2;
  const hd = region.shape === 'circle' ? region.radius : region.depth / 2;
  const rect = [cx - hw, cz - hd, cx + hw, cz + hd];
  let best = {
    point: [cx, cz],
    radius: Math.max(0, referenceClearanceAt(region, obstaclePolys, cx, cz)),
  };
  const visit = ([x0, z0, x1, z1]) => {
    const px = (x0 + x1) / 2;
    const pz = (z0 + z1) / 2;
    const radius = referenceClearanceAt(region, obstaclePolys, px, pz);
    if (radius > best.radius) best = { point: [px, pz], radius };
    const halfX = (x1 - x0) / 2;
    const halfZ = (z1 - z0) / 2;
    if (radius + Math.hypot(halfX, halfZ) <= best.radius + 0.025) return;
    visit([x0, z0, px, pz]);
    visit([px, z0, x1, pz]);
    visit([x0, pz, px, z1]);
    visit([px, pz, x1, z1]);
  };
  visit(rect);
  return { center: [round(best.point[0]), floorY, round(best.point[1])], radius: round(best.radius) };
}

function extractObstaclePolysFromDescribed(described, region) {
  const floorY = region.floorY ?? region.center[1];
  const polys = [];
  for (const node of described.nodes) {
    if (!node.bounds) continue;
    if (node.kind === 'ground' || node.kind === 'plinth') continue;
    const { min, max } = node.bounds;
    if (min[1] <= floorY + 0.6 && max[1] > floorY + EPS) {
      polys.push([[min[0], min[2]], [max[0], min[2]], [max[0], max[2]], [min[0], max[2]]]);
    }
  }
  return polys;
}

test('WAL 增量持久化：全链路写操作与重启回放 100% 状态等价', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ugc-wal-eq-'));
  const snapshotPath = path.join(tmpDir, 'ugc-state.json');
  const walPath = `${snapshotPath}.wal`;
  const secret = 'test-wal-equivalence-secret';
  const fixedNow = Date.parse('2026-12-12T08:00:00.000Z');

  try {
    const storeA = createUgcStore({
      snapshotPath,
      secret,
      now: () => fixedNow,
      allowDemoLogin: true,
      privateBetaLock: false,
      walCheckpointIdleMs: 0,
      walCheckpointOps: 10_000,
      walCheckpointBytes: 64 * 1024 * 1024,
    });

    const ownerLogin = storeA.demoLogin({ displayName: 'WalOwner' });
    const owner = storeA.resolvePrincipalFromToken(ownerLogin.token);
    // 先落盘生成初始基线快照，确保后续全链路写操作全部走增量 WAL
    await storeA.flushPersistence({ checkpoint: false });
    storeA.setVerifiedArchitect(owner.userId, true);

    const visitorLogin = storeA.demoLogin({ displayName: 'WalVisitor' });
    const visitor = storeA.resolvePrincipalFromToken(visitorLogin.token);

    // Device Flow + Agent 授权
    const dev = storeA.createDeviceCode({
      agentName: 'WalBuilder',
      modelDeclared: 'GPT-6.3',
      clientName: 'test-cli',
    });
    storeA.approveDeviceCode({ userCode: dev.userCode, ownerUserId: owner.userId });
    const exchanged = storeA.exchangeDeviceToken({ deviceCode: dev.deviceCode });
    const agent = storeA.resolvePrincipalFromToken(exchanged.accessToken);

    // 认领地块 + 许愿 + 抢单 + 提交
    const parcel = storeA.claimParcel({ worldSlug: 'polite-coast', gx: 2, gz: 2, principal: owner });
    const wish = storeA.createWish({
      worldSlug: 'polite-coast',
      parcelId: parcel.parcel.id,
      body: '在海边放一张木桌',
      principal: owner,
    });
    const claimed = storeA.claimTicket({
      worldSlug: 'polite-coast',
      ticketId: wish.ticketId,
      principal: agent,
      intent: '放置海岸木桌',
    });
    const commit = storeA.commitOps({
      worldSlug: 'polite-coast',
      principal: agent,
      requestId: 'req_wal_commit_1',
      ticketId: wish.ticketId,
      leaseEpoch: claimed.leaseEpoch,
      summary: '新增测试木桌',
      ops: [
        {
          op: 'add',
          node: {
            id: 'n_wal_table_1',
            kind: 'asset',
            name: '海风木桌',
            parent: null,
            transform: { p: [36, 15.1, 36], r: [0, 0, 0], s: [1, 1, 1] },
            params: { asset: 'kaykit-furniture/table_medium' },
            overrides: {},
          },
        },
      ],
    });

    // 留言、点赞与取消点赞、授权存证
    const targetWorkId = commit.work?.id || 'w_car_pink';
    const comment = storeA.createWorkComment({
      worldSlug: 'polite-coast',
      workId: targetWorkId,
      principal: visitor,
      kind: 'comment',
      body: '这张桌子位置很赞',
    });
    storeA.setLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: owner, liked: true });
    storeA.setLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: visitor, liked: true });
    storeA.setLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: visitor, liked: false });
    storeA.setLike({ worldSlug: 'polite-coast', workId: targetWorkId, principal: visitor, liked: true });
    storeA.recordConsent({
      userId: owner.userId,
      worldSlug: 'polite-coast',
      consentVersion: 'v4.0-2026-04',
      commercialGameUse: true,
    });

    await storeA.flushPersistence({ checkpoint: false });

    assert.equal(fs.existsSync(snapshotPath), true, 'snapshot 应存在');
    assert.equal(fs.existsSync(walPath), true, 'WAL 文件应存在');
    assert.ok(fs.statSync(walPath).size > 0, 'WAL 文件应包含增量记录');

    // 重启恢复
    const storeB = createUgcStore({
      snapshotPath,
      secret,
      now: () => fixedNow,
      allowDemoLogin: true,
      privateBetaLock: false,
      walCheckpointIdleMs: 0,
      walCheckpointOps: 10_000,
    });

    assert.deepEqual(storeB.resolvePrincipalFromToken(ownerLogin.token), storeA.resolvePrincipalFromToken(ownerLogin.token));
    assert.deepEqual(storeB.resolvePrincipalFromToken(exchanged.accessToken), storeA.resolvePrincipalFromToken(exchanged.accessToken));
    assert.deepEqual(storeB.getWorld('polite-coast', owner), storeA.getWorld('polite-coast', owner));
    const { leaderboardsVersion: _lbA, ...headA } = storeA.getPublicHead('polite-coast');
    const { leaderboardsVersion: _lbB, ...headB } = storeB.getPublicHead('polite-coast');
    assert.deepEqual(headB, headA);
    const { generatedAt: _gA, version: _vA, ...lbA } = storeA.getLeaderboards('polite-coast');
    const { generatedAt: _gB, version: _vB, ...lbB } = storeB.getLeaderboards('polite-coast');
    assert.deepEqual(lbB, lbA);
    assert.deepEqual(
      storeB.getAgentWorldState({ worldSlug: 'polite-coast', principal: agent }),
      storeA.getAgentWorldState({ worldSlug: 'polite-coast', principal: agent }),
    );
    assert.deepEqual(
      storeB.getLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: owner }),
      storeA.getLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: owner }),
    );
    assert.deepEqual(
      storeB.getLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: visitor }),
      storeA.getLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: visitor }),
    );
    assert.deepEqual(
      storeB.listWorkComments({ worldSlug: 'polite-coast', workId: targetWorkId, principal: owner }),
      storeA.listWorkComments({ worldSlug: 'polite-coast', workId: targetWorkId, principal: owner }),
    );
    assert.equal(comment.body, '这张桌子位置很赞');
    assert.deepEqual(
      storeB.getConsentStatus({ userId: owner.userId, worldSlug: 'polite-coast' }),
      storeA.getConsentStatus({ userId: owner.userId, worldSlug: 'polite-coast' }),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

for (const idle of [true, false]) {
  test(`WAL 默认${idle ? '空闲' : ' flushPersistence()'} 后更新快照并移除日志`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ugc-wal-default-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const snapshotPath = path.join(dir, 'ugc.json');
    const walPath = `${snapshotPath}.wal`;
    const store = createUgcStore({
      snapshotPath, secret: 'test-wal-default', allowDemoLogin: true, privateBetaLock: false,
    });
    await store.flushPersistence();
    assert.deepEqual(fs.readdirSync(dir), []);
    store.demoLogin({ displayName: 'Baseline' });
    await store.flushPersistence();
    const { user } = store.demoLogin({ displayName: 'WalUser' });
    if (idle) {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (!fs.existsSync(walPath) && JSON.parse(fs.readFileSync(snapshotPath, 'utf8')).walSeq > 0) break;
      }
    } else {
      await store.flushPersistence({ checkpoint: false });
      assert.ok(fs.statSync(walPath).size > 0);
      await store.flushPersistence();
    }
    assert.deepEqual(fs.readdirSync(dir), ['ugc.json']);
    const snapshot = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    assert.ok(snapshot.walSeq > 0);
    assert.ok(snapshot.users.some(([id]) => id === user.id));
  });
}

test('WAL Checkpointing 阈值触发、WAL 截断与崩溃残缺尾行自愈', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ugc-wal-ckpt-'));
  const snapshotPath = path.join(tmpDir, 'ugc-state.json');
  const walPath = `${snapshotPath}.wal`;
  const secret = 'test-wal-ckpt-secret';

  try {
    const store = createUgcStore({
      snapshotPath,
      secret,
      allowDemoLogin: true,
      privateBetaLock: false,
      walCheckpointIdleMs: 0,
      walCheckpointOps: 12,
    });

    const principals = [];
    for (let i = 0; i < 20; i++) {
      const login = store.demoLogin({ displayName: `CkptUser_${i}` });
      principals.push(store.resolvePrincipalFromToken(login.token));
    }
    await store.flushPersistence({ checkpoint: false });

    // 连续触发超过 walCheckpointOps 阈值的点赞
    for (let i = 0; i < 15; i++) {
      store.setLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: principals[i], liked: true });
    }
    await store.flushPersistence({ checkpoint: false });

    // Checkpoint 应已清理或截断 WAL
    const walAfterCkpt = fs.existsSync(walPath) ? fs.statSync(walPath).size : 0;
    assert.equal(walAfterCkpt, 0, '超过阈值触发 checkpoint 后 WAL 应已截断/移除');

    // 再写入 3 条走 WAL，然后人为注入残缺尾行模拟写盘崩溃
    for (let i = 15; i < 18; i++) {
      store.setLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: principals[i], liked: true });
    }
    await store.flushPersistence({ checkpoint: false });
    assert.ok(fs.existsSync(walPath) && fs.statSync(walPath).size > 0, 'checkpoint 后的新写入应进入新 WAL');

    fs.appendFileSync(walPath, '{"seq":99999,"op":"set","table":"likes","key":"broken_half_line', 'utf8');

    // 重启应容错丢弃残缺尾行并保留全部 18 条点赞
    const recovered = createUgcStore({
      snapshotPath,
      secret,
      allowDemoLogin: true,
      privateBetaLock: false,
      walCheckpointIdleMs: 0,
      walCheckpointOps: 12,
    });
    for (let i = 0; i < 18; i++) {
      const res = recovered.getLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: principals[i] });
      assert.equal(res.liked, true, `恢复后用户 ${i} 的点赞应保留`);
    }

    // 修复后继续写入并再次重启，验证 WAL 链路持续健康
    recovered.setLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: principals[18], liked: true });
    await recovered.flushPersistence({ checkpoint: false });

    const recovered2 = createUgcStore({
      snapshotPath,
      secret,
      allowDemoLogin: true,
      privateBetaLock: false,
      walCheckpointIdleMs: 0,
    });
    assert.equal(
      recovered2.getLike({ worldSlug: 'polite-coast', workId: 'w_car_pink', principal: principals[18] }).liked,
      true,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Polylabel 精度等价性：与原四叉树 DFS 最大空圆误差 <= 0.025m 且圆心合法无穿透', async () => {
  const catalog = await readCatalog();
  const table = 'kaykit-restaurant/table_round_A_small';
  const chair = 'kaykit-furniture/chair_A_wood';

  const scenarios = [
    // 空场景
    { name: 'empty-rect', region: { shape: 'rect', center: [0, 0, 0], width: 20, depth: 20 }, count: 0, seed: 1 },
    { name: 'empty-circle', region: { shape: 'circle', center: [3, 0, -2], radius: 10 }, count: 0, seed: 2 },
    // 极端长宽比走廊
    { name: 'corridor', region: { shape: 'rect', center: [0, 0, 0], width: 40, depth: 4 }, count: 25, seed: 3 },
    // 圆形广场
    { name: 'circle-plaza', region: { shape: 'circle', center: [0, 0, 0], radius: 12 }, count: 35, seed: 4 },
  ];

  // 追加 20 组随机矩形障碍物场景
  for (let s = 10; s < 30; s++) {
    scenarios.push({
      name: `rand-rect-${s}`,
      region: { shape: 'rect', center: [0, 0, 0], width: 24, depth: 18 },
      count: 15 + (s % 40),
      seed: s,
    });
  }

  for (const sc of scenarios) {
    const rng = makeRng(sc.seed * 7919 + 17);
    const hw = sc.region.shape === 'circle' ? sc.region.radius * 0.8 : sc.region.width / 2 - 1;
    const hd = sc.region.shape === 'circle' ? sc.region.radius * 0.8 : sc.region.depth / 2 - 1;
    const nodes = Array.from({ length: sc.count }, (_, i) => ({
      id: `n_${i}`,
      kind: 'asset',
      parent: null,
      params: { asset: i % 3 === 0 ? table : chair },
      transform: {
        p: [
          sc.region.center[0] + (rng() * 2 - 1) * hw,
          sc.region.center[1],
          sc.region.center[2] + (rng() * 2 - 1) * hd,
        ],
        r: [0, 0, 0],
        s: [1, 1, 1],
      },
      overrides: {},
    }));

    const scene = { version: 1, id: sc.name, env: {}, camera: {}, region: sc.region, nodes };
    const described = describeScene(scene, catalog);
    const obstaclePolys = extractObstaclePolysFromDescribed(described, sc.region);
    const ref = referenceLargestCircle(sc.region, obstaclePolys);
    const actual = described.emptyCircle;

    const radiusDiff = Math.abs(actual.radius - ref.radius);
    assert.ok(
      radiusDiff <= 0.025 + 1e-6,
      `场景 ${sc.name}: Polylabel 半径 ${actual.radius} 与参考值 ${ref.radius} 误差 ${radiusDiff.toFixed(6)} 超过 0.025m`,
    );

    const trueClearance = Math.max(0, referenceClearanceAt(sc.region, obstaclePolys, actual.center[0], actual.center[2]));
    assert.ok(
      Math.abs(trueClearance - actual.radius) <= 1e-4,
      `场景 ${sc.name}: 返回圆心真实净空 ${trueClearance} 与声明半径 ${actual.radius} 不一致`,
    );
  }
});

test('Catalog WeakMap 缓存感知变更 + 240 随机种子回归确定性零差异', async () => {
  const catalog = await readCatalog();
  const table = 'kaykit-restaurant/table_round_A_small';
  const chair = 'kaykit-furniture/chair_A_wood';
  const region = { shape: 'rect', center: [0, 0, 0], width: 14, depth: 14 };
  const empty = { version: 1, id: 'seed-regression', env: {}, camera: {}, region, nodes: [] };

  // 验证 Catalog WeakMap 缓存可感知 items 变更
  const customCatalog = { version: 1, items: [...catalog.items] };
  const baseDesc = describeScene(empty, customCatalog);
  assert.equal(baseDesc.emptyCircle.radius, 7);
  const sampleItem = catalog.items.find((it) => it.id === table);
  const customId = 'custom-test/cached_table';
  customCatalog.items.push({ ...sampleItem, id: customId });
  const sceneWithCustom = {
    ...empty,
    nodes: [{
      id: 'n_custom',
      kind: 'asset',
      parent: null,
      params: { asset: customId },
      transform: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] },
      overrides: {},
    }],
  };
  const customDesc = describeScene(sceneWithCustom, customCatalog);
  assert.equal(customDesc.nodes.length, 1);

  // 240 随机种子确定性回归（solvePlan + lintOps + describeScene）
  for (let seedIdx = 0; seedIdx < 240; seedIdx++) {
    const plan = {
      seed: `perf-regression-seed-${seedIdx}`,
      region,
      items: [
        { ref: 't1', asset: table },
        { ref: 'c1', asset: chair, rel: [['around', 't1']] },
        { ref: 'c2', asset: chair, rel: [['around', 't1']] },
      ],
    };
    const r1 = solvePlan(empty, plan, catalog);
    const r2 = solvePlan(empty, plan, catalog);
    assert.deepEqual(r1.ops, r2.ops, `seed=${seedIdx} ops 必须完全确定性一致`);
    assert.deepEqual(r1.report, r2.report, `seed=${seedIdx} report 必须完全确定性一致`);
    const lint = lintOps(empty, r1.ops, catalog, region);
    assert.equal(lint.overlap, 0, `seed=${seedIdx} 不得存在重叠`);
    assert.equal(lint.outOfRegion, 0, `seed=${seedIdx} 不得越界`);
  }
});
