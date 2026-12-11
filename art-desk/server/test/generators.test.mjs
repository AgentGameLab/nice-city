import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { GENERATOR_KINDS, kindExpand, kindShape, mulberry32 } from '../../src/objects/generators-core.js';
import { applyBatch } from '../lib/ops.mjs';
import { validateScene } from '../lib/scene.mjs';
import { describeScene, lintOps, readCatalog, solvePlan } from '../lib/solver.mjs';

const scene = { version: 1, id: 'sandbox', env: {}, camera: { pos: [0, 4, 10] }, nodes: [] };
const region = { shape: 'rect', center: [0, 0, 0], width: 24, depth: 24 };
const noIssues = { overlap: 0, floating: 0, outOfRegion: 0, aisle: 0 };
const post = { id: 'test/post', front: '+x', min: [-0.1, 0, -0.2], max: [0.1, 0.5, 0.2], surfaces: [] };
const fixture = { items: [post] };
const catalog = await readCatalog();
const at = (x, z, y = 0) => ['at', [x, y, z]];
const shapeCases = {
  path: { style: 'string_lights', points: [[-3, 0], [0, 1], [3, 0]] },
  scatter: { preset: 'flowers', count: 500 },
  arch: { preset: 'cabin' },
  sign: { text: '湖畔\nLAKESIDE' },
  fx: { preset: 'fireflies', count: 80 },
};

for (const kind of GENERATOR_KINDS) {
  test(`${kind} 的粗形状、展开和求解种子可复现`, () => {
    const params = shapeCases[kind];
    const shape = kindShape(kind, params);
    assert.ok([...shape.min, ...shape.max].every(Number.isFinite));
    assert.deepEqual(shape, kindShape(kind, structuredClone(params)));
    const ctx = { heightAt: (x, z) => 0.1 * x + 0.2 * z, densityScale: 0.5 };
    const expanded = kindExpand(kind, params, 123, ctx);
    assert.ok(expanded);
    assert.deepEqual(expanded, kindExpand(kind, structuredClone(params), 123, ctx));
    if (['path', 'scatter', 'fx'].includes(kind)) assert.notDeepEqual(expanded, kindExpand(kind, params, 124, ctx));

    const input = (seed) => ({ region, seed, items: [{ ref: kind, kind, params, rel: [at(0, 0)] }] });
    const result = solvePlan(scene, input('wish-a'), fixture);
    assert.equal(result.report.placed, 1);
    assert.equal(result.ops[1].node.kind, kind);
    assert.ok(Number.isInteger(result.ops[1].node.params.seed));
    assert.deepEqual(result, solvePlan(scene, input('wish-a'), fixture));
    assert.notEqual(result.ops[1].node.params.seed, solvePlan(scene, input('wish-b'), fixture).ops[1].node.params.seed);
  });
}

test('v1 可选字段校验支持旧地基和新铺装、动效、发光及画面风格', () => {
  const legacy = { ...scene, env: {}, camera: {}, nodes: [
    { id: 'n_trrain', kind: 'terrain', parent: null, params: { pads: [[0, 0, 5, 1, 0]] } },
    { id: 'n_sign01', kind: 'sign', parent: null, params: {} },
  ] };
  assert.deepEqual(validateScene(legacy), legacy);
  const modern = structuredClone(legacy);
  modern.nodes[0].params.pads.push([6, 0, 5, 1, 0, 'wood']);
  modern.nodes[1].overrides = { motion: { type: 'sway', speed: 1, amp: 0.15, axis: 'z', phase: 0 },
    emit: { color: '#feab80', intensity: 2, autoNight: true } };
  modern.env.look = { preset: 'warm', saturation: 1, contrast: 1, vignette: 0, outline: { color: '#234', thickness: 1, strength: 0.5 } };
  assert.deepEqual(validateScene(modern), modern);
  for (const [kind, params] of Object.entries({ path: { points: [[0, 0], [2, 'x']] }, scatter: { count: '500' },
    arch: { width: -1 }, sign: { text: [] }, fx: { preset: 'unknown' } })) {
    const invalid = { ...modern, nodes: [{ id: 'n_gen001', parent: null, kind, params }] };
    assert.throws(() => validateScene(invalid), new RegExp(`${kind}\\.params`));
    assert.throws(() => solvePlan(scene, { region, items: [{ ref: 'invalid', kind, params }] }, fixture), new RegExp(`${kind}\\.params`));
  }
  for (const op of [
    { op: 'set', id: 'n_trrain', path: 'params.pads', value: [[0, 0, 5, 1, 0, 'water']] },
    { op: 'set', id: 'n_sign01', path: 'overrides.motion.type', value: 'bounce' },
    { op: 'set', id: 'n_sign01', path: 'overrides.emit.intensity', value: -1 },
    { op: 'env', path: 'look.outline', value: { thickness: 'thick' } },
  ]) assert.throws(() => applyBatch(modern, [op]), /无效/);
});

test('500 实例 scatter 的 describeScene 与 lintOps 合计 <20ms', (t) => {
  const node = { id: 'n_scat01', kind: 'scatter', parent: null, params: { radius: 8, count: 500 } };
  const withScatter = { ...scene, nodes: [node] };
  const ops = [{ op: 'add', node }];
  const start = performance.now();
  const described = describeScene(withScatter, catalog);
  const lint = lintOps(scene, ops, catalog, region);
  const ms = performance.now() - start;
  assert.equal(described.nodes.length, 1);
  assert.deepEqual(described.nodes[0].bounds, { min: [-8, 0, -8], max: [8, 0.45, 8] });
  assert.deepEqual(lint, noIssues);
  assert.ok(ms < 20, `${ms.toFixed(2)}ms`);
  t.diagnostic(`${ms.toFixed(2)}ms`);
});

test('along 按弧长交错排布，使用零件正面，并支持显式目标和相机朝向', () => {
  const { ops, report } = solvePlan(scene, { region, items: [
    { ref: 'posts', asset: post.id, count: 6, rel: [['along', 'walk', { side: 'both', offset: 1, spacing: 3 }]] },
    { ref: 'walk', kind: 'path', params: { points: [[0, 0], [0, 4], [4, 4]], width: 0.4 }, rel: [['at', [0, 0, 0], 0]] },
    { ref: 'camera-sign', kind: 'sign', rel: [at(0, -3), ['facing_view']] },
    { ref: 'view-sign', kind: 'sign', rel: [at(4, -3), ['facing_view', [8, 9, -3]]] },
    { ref: 'view-post', asset: post.id, rel: [['along', 'walk', { side: 'right', offset: 3, spacing: 3 }], ['facing_view', [3, 10]]] },
  ] }, fixture);
  assert.deepEqual(report.dropped, []);
  assert.deepEqual(report.lint, noIssues);
  assert.deepEqual(ops.slice(2, 8).map(({ node }) => [node.transform.p, node.transform.r[1]]), [
    [[-1, 0, 0], 0], [[1, 0, 0], -180], [[-1, 0, 3], 0], [[1, 0, 3], -180],
    [[2, 0, 5], 90], [[2, 0, 3], -90],
  ]);
  assert.deepEqual(ops.slice(8).map(({ node }) => node.transform.r[1]), [0, 90, -90]);
});

test('along 读取已有路径的父变换，沿中心线时朝向切线', () => {
  const base = { ...scene, nodes: [
    { id: 'n_group1', kind: 'group', parent: null, params: {}, transform: { p: [2, 0, -3], r: [0, 90, 0], s: [2, 1, 1] } },
    { id: 'n_path01', kind: 'path', parent: 'n_group1', params: { points: [[0, 0, 0], [2, 0, 0]] } },
  ] };
  const item = { ref: 'posts', asset: post.id, count: 2, rel: [['along', 'n_path01', { spacing: 2 }]] };
  const { ops, report } = solvePlan(base, { region, items: [item] }, fixture);
  assert.deepEqual(report.dropped, []);
  assert.deepEqual(ops.slice(1).map(({ node }) => [node.transform.p, (node.transform.r[1] + 360) % 360]), [
    [[2, 0, -3], 90], [[2, 0, -5], 90],
  ]);
  assert.throws(() => solvePlan(base, { region, items: [{ ...item, rel: [['along', 'n_path01', { spacing: 0 }]] }] }, fixture), /along/);
  assert.throws(() => solvePlan(base, { region, items: [{ ...item, rel: [['facing_view', [1]]] }] }, fixture), /facing_view/);
});

const plansDir = new URL('../../plans/', import.meta.url);
const planFiles = (await readdir(plansDir)).filter((file) => file.endsWith('.json')).sort();
// The bridge tests edit the on-disk sandbox while this file runs.
const sandbox = { ...scene, nodes: [
  { id: 'n_ground', kind: 'ground', parent: null, params: {} },
  { id: 'n_lamp01', kind: 'lamp', parent: null, params: {} },
] };
test('四个入门计划齐全', () => {
  assert.deepEqual(planFiles, ['cozy-room.json', 'forest-camp.json', 'lakeside-cafe.json', 'night-street.json']);
});
for (const file of planFiles) {
  test(`${file} 的目录零件和生成器全部可摆放，独立 lint 为零`, async () => {
    const input = JSON.parse(await readFile(new URL(file, plansDir), 'utf8'));
    for (const base of [scene, sandbox]) {
      const { ops, report } = solvePlan(base, input, catalog);
      assert.deepEqual(report.dropped, []);
      assert.equal(report.placed, input.items.reduce((total, { count = 1 }) => total + count, 0));
      assert.deepEqual(report.lint, noIssues);
      assert.deepEqual(lintOps(base, ops, catalog, input.region), noIssues);
    }
  });
}

test('240 个随机种子覆盖混合计划、粗形状避让和逐字节撤销', () => {
  for (let seed = 1; seed <= 240; seed++) {
    const random = mulberry32(seed);
    const x = Math.round(random() * 4) - 2;
    const z = -3 - random() * 2;
    const kind = GENERATOR_KINDS[seed % GENERATOR_KINDS.length];
    const base = { ...scene, env: { look: { preset: 'warm' } }, nodes: [
      { id: 'n_floor1', kind: 'ground', parent: null, params: { size: 24 } },
    ] };
    const input = { seed, region, items: [
      { ref: 'deck', kind: 'arch', params: { preset: 'deck', width: 2 + random(), depth: 2 + random(), seed }, rel: [at(x, z)] },
      { ref: 'blocked', asset: post.id, rel: [at(x, z)] },
      { ref: 'supported', asset: post.id, rel: [['on', 'deck'], at(x, z, 0.28)] },
      { ref: 'procedural', kind, params: shapeCases[kind], rel: [at(0, 3)] },
      { ref: 'facing', asset: post.id, rel: [at(-6, random()), ['facing_view', [random(), 2, 6]]] },
    ] };
    const label = `seed ${seed}`;
    const result = solvePlan(base, input, fixture);
    assert.deepEqual(result, solvePlan(base, input, fixture), label);
    assert.deepEqual(result.report.dropped.map(({ ref }) => ref), ['blocked'], label);
    assert.equal(result.report.placed, 4, label);
    assert.equal(result.ops[1].node.params.seed, seed, label);
    assert.deepEqual(lintOps(base, result.ops, fixture, region), noIssues, label);
    const { scene: applied, inverse } = applyBatch(base, result.ops);
    const encode = (value) => Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
    assert.deepEqual(encode(applyBatch(applied, inverse).scene), encode(base), label);
  }
});
