import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareTerrainPlan, groundInfo, findFlat } from '../lib/terrain.mjs';
import { solvePlan } from '../lib/solver.mjs';

const scene = () => ({ version: 1, id: 'terrain-test', env: {}, camera: {}, nodes: [{ id: 'n_earth1', kind: 'terrain', name: '大地', parent: null,
  transform: { p: [10, 5, 0], r: [0, 0, 0], s: [1, 1, 1] }, params: { noiseScale: 30, smooth: 0.5, heightScale: 120 }, overrides: {} }] });
const plan = (extra = {}) => ({ region: { center: [40, 0, -30], shape: 'circle', radius: 6, ...extra }, items: [] });

test('pad：压地基并把 floorY 设到地基高度，压完地表正好是 floorY', async () => {
  const s = scene();
  const prep = await prepareTerrainPlan(s, plan());
  assert.equal(prep.preOps.length, 1);
  const [op] = prep.preOps;
  assert.equal(op.path, 'params.pads');
  const floorY = prep.plan.region.floorY;
  assert.equal(prep.plan.region.center[1], floorY);
  s.nodes[0].params.pads = op.value;
  for (const [dx, dz] of [[0, 0], [4, 0], [0, -5], [-3, 3]]) {
    const g = await groundInfo(s, 40 + dx, -30 + dz);
    assert.ok(Math.abs(g.y - floorY) < 1e-3, `(${dx},${dz}) 地表 ${g.y} ≠ floorY ${floorY}`);
  }
});

test('drape：落地件贴到地表下 3 厘米，叠放件跟着下面那件抬', async () => {
  const s = scene();
  const prep = await prepareTerrainPlan(s, plan({ terrain: 'drape' }));
  assert.equal(prep.plan.region.floorY, 0);
  const ops = [
    { op: 'add', node: { id: 'n_grp001', kind: 'group', parent: null, transform: { p: [0, 0, 0] } } },
    { op: 'add', node: { id: 'n_tab001', kind: 'asset', parent: 'n_grp001', transform: { p: [41, 0, -31] } } },
    { op: 'add', node: { id: 'n_cup001', kind: 'asset', parent: 'n_grp001', transform: { p: [41.1, 1, -31] } } },
  ];
  prep.finish(ops);
  const g = await groundInfo(s, 41, -31);
  assert.ok(Math.abs(ops[1].node.transform.p[1] - (g.y - 0.03)) < 2e-3);
  assert.ok(Math.abs(ops[2].node.transform.p[1] - (g.y - 0.03 + 1)) < 2e-3);
});

test('drape：报告检查最终斜坡变换，检出真正穿插、埋入和悬空', async () => {
  const s = scene();
  const block = { id: 'test/block', min: [-0.3, 0, -0.3], max: [0.3, 1, 0.3] };
  const fixtures = { items: [block] };
  const clean = { overlap: 0, floating: 0, outOfRegion: 0, aisle: 0 };
  const input = {
    ...plan({ terrain: 'drape' }),
    items: [{ ref: 'block', asset: block.id, rel: [['at', [40, 0, -30], 0]] }],
  };
  const prep = await prepareTerrainPlan(s, input);
  const { ops, report } = solvePlan(s, prep.plan, fixtures);
  const placed = ops[1].node;
  assert.notEqual(placed.transform.r[0], 0);
  const ground = await groundInfo(s, 40, -30);
  assert.ok(Math.abs(placed.transform.p[1] - (ground.y - 0.03)) <= 0.001);
  assert.deepEqual(report.lint, clean);
  assert.deepEqual(report.postDrapeLint, clean);
  const finished = structuredClone(ops);
  assert.deepEqual(prep.finish(ops), finished);

  const displaced = structuredClone(ops);
  displaced[1].node.transform.p[1] = ground.y + 0.02;
  assert.deepEqual(prep.lint(displaced, fixtures), { ...clean, floating: 1 });
  displaced[1].node.transform.p[1] = ground.y - 0.1;
  assert.deepEqual(prep.lint(displaced, fixtures), { ...clean, overlap: 1 });

  const neighbor = { ...input, items: [
    ...input.items,
    { ref: 'neighbor', asset: block.id, rel: [['at', [40.65, 0, -30], 0], ['beside', 'block']] },
  ] };
  const beside = await prepareTerrainPlan(s, neighbor);
  assert.deepEqual(solvePlan(s, beside.plan, fixtures).report.postDrapeLint, clean);

  s.nodes.push({
    ...placed, id: 'n_fixed1', parent: null, transform: { p: [40.25, ground.y, -30] },
  });
  const collision = await prepareTerrainPlan(s, input);
  const collisionReport = solvePlan(s, collision.plan, fixtures).report;
  assert.deepEqual(collisionReport.lint, clean);
  assert.deepEqual(collisionReport.postDrapeLint, { ...clean, overlap: 1 });
});

test('不在地形上或 terrain:false 时原样放行', async () => {
  const s = scene();
  const off = await prepareTerrainPlan(s, plan({ center: [5000, 0, 0] }));
  assert.equal(off.preOps.length, 0);
  const no = await prepareTerrainPlan(s, plan({ terrain: false }));
  assert.equal(no.info, null);
});

test('找平地：都在水面以上、不和已有地基重叠', async () => {
  const s = scene();
  const spots = await findFlat(s, 8, { limit: 4 });
  assert.ok(spots.length > 0);
  for (const spot of spots) assert.equal((await groundInfo(s, spot.center[0], spot.center[2])).underwater, false);
});

test('笔刷与河道：抬高处变高、河道中心低于水面，远处不受影响', async () => {
  const { heightField } = await import('../../src/objects/terrain.js');
  const base = { noiseScale: 30, smooth: 0.5, heightScale: 120 };
  const a = heightField(base);
  const b = heightField({ ...base, stamps: [['raise', 60, 160, 40, 30], ['flat', -100, -100, 25, 50]], rivers: [{ w: 14, d: 2, pts: [[-100, 0], [100, 0]] }] });
  assert.ok(Math.abs(b.hAt(60, 160) - (a.hAt(60, 160) + 30)) < 0.5, '笔刷中心应抬高约 30 米');
  assert.ok(Math.abs(b.hAt(-100, -100) - 50) < 0.5, '整平中心应到 50 米');
  assert.ok(b.hAt(0, 0) < b.seaY, '河道中心应在水面以下');
  assert.ok(Math.abs(b.hAt(300, 300) - a.hAt(300, 300)) < 1e-6, '远处不受影响');
});

test('坡面倾斜：不超过 20°，朝向保持', async () => {
  const { heightField } = await import('../../src/objects/terrain.js');
  const { tiltOnSlope } = await import('../lib/terrain.mjs');
  const f = heightField({ noiseScale: 30, smooth: 0.5, heightScale: 120 });
  for (const [x, z, yaw] of [[50, 40, 0], [50, 40, 90], [-120, 60, 270], [0, 0, 180]]) {
    const [rx, ry, rz] = tiltOnSlope(f, x, z, yaw).map((v) => v * Math.PI / 180);
    // XYZ 欧拉 → 局部 up 与 forward
    const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
    const m22 = cx * cz - sx * sy * sz; // XYZ 旋转矩阵第二列（局部 up）的 y 分量
    const tilt = Math.acos(Math.min(1, m22)) * 180 / Math.PI;
    assert.ok(tilt <= 20.01, `倾角 ${tilt}`);
    const fx = sy, fz = cx * cy; // 第三列（局部 forward）的 x、z 分量
    let dy = Math.atan2(fx, fz) * 180 / Math.PI - yaw;
    dy = ((dy % 360) + 540) % 360 - 180;
    assert.ok(Math.abs(dy) < 6, `朝向偏了 ${dy}°`);
  }
});

test('pad 模式同步抬升计划内显式 at 坐标，入门配方在地形上满落位', async () => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const { desk } = await import('../lib/common.mjs');
  const catalog = JSON.parse(await fs.readFile(path.join(desk, 'assets', 'catalog.json'), 'utf8'));
  const s = scene();
  for (const name of ['lakeside-cafe', 'forest-camp', 'night-street']) {
    const raw = JSON.parse(await fs.readFile(path.join(desk, 'plans', `${name}.json`), 'utf8'));
    const prep = await prepareTerrainPlan(s, raw);
    assert.ok(prep.info.floorY > 10, `${name} 应抬升至地形高程`);
    const { report } = solvePlan(s, prep.plan, catalog);
    const expected = raw.items.reduce((sum, item) => sum + (item.count ?? 1), 0);
    assert.equal(report.dropped.length, 0, `${name} 在地形上不应丢件: ${JSON.stringify(report.dropped)}`);
    assert.equal(report.placed, expected, `${name} 应满落位`);
    assert.equal(report.lint.overlap, 0);
    assert.equal(report.lint.floating, 0);
  }
});
