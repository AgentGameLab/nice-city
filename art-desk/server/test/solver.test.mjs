import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { root } from '../lib/common.mjs';
import { applyBatch } from '../lib/ops.mjs';
import { describeScene, lintOps, searchCatalog, solvePlan } from '../lib/solver.mjs';
import { buildCatalog } from '../../tools/catalog-build.mjs';
import { kindShape } from '../../src/objects/generators-core.js';

const scene = { version: 1, id: 'sandbox', env: {}, camera: {}, nodes: [] };
const region = { shape: 'rect', center: [0, 0, 0], width: 4, depth: 4 };
const table = {
  id: 'test/table', cat: 'table', tags: ['cafe'], alias: ['咖啡桌'], front: '+z',
  min: [-0.5, 0, -0.5], max: [0.5, 0.75, 0.5], surfaces: [{ y: 0.75, rect: [-0.45, -0.45, 0.45, 0.45] }],
};
const cup = { id: 'test/cup', cat: 'cup', min: [-0.05, 0, -0.05], max: [0.05, 0.12, 0.05], surfaces: [] };
const catalog = { version: 1, items: [table, cup] };
const plan = (items) => ({ region, seed: 'wish-17', group: { name: '咖啡馆' }, items });
const noIssues = { overlap: 0, floating: 0, outOfRegion: 0, aisle: 0 };

function add(id, asset, p) {
  return { op: 'add', node: { id, kind: 'asset', parent: null, params: { asset }, transform: { p } } };
}

test('同场景、关系计划和 seed 的 ops 与 report 一致', () => {
  const input = plan([{ ref: '桌子', asset: table.id, count: 3, rel: [['scatter_in', { minGap: 1.1 }]] }]);
  const result = solvePlan(scene, input, catalog);
  assert.equal(result.report.placed, 3);
  assert.deepEqual(result, solvePlan(scene, input, catalog));
  assert.notEqual(result.ops[0].node.id, solvePlan(scene, { ...input, seed: 'wish-18' }, catalog).ops[0].node.id);
});

test('杯子按依赖在桌子后输出，底面等于桌面高', () => {
  const { ops, report } = solvePlan(scene, plan([
    { ref: 'cup', asset: cup.id, per: 'table', rel: [['on', 'table']] },
    { ref: 'table', query: { cat: 'table', tags: ['cafe'] }, count: 2 },
  ]), catalog);
  assert.deepEqual(ops.map(({ node }) => node.name), ['咖啡馆', 'table', 'table', 'cup', 'cup']);
  assert.equal(report.placed, 4);
  assert.deepEqual(report.lint, noIssues);
  for (const { node } of ops.slice(3)) {
    assert.equal(node.transform.p[1], 0.75);
    assert.equal(node.parent, ops[0].node.id);
  }
  const applied = applyBatch(scene, ops);
  assert.deepEqual(applyBatch(applied.scene, applied.inverse).scene, scene);
});

test('4×4 米塞 12 张桌子会减件，独立 lint 保持 overlap=0', () => {
  const { ops, report } = solvePlan(scene, plan([{ ref: 'table', asset: table.id, count: 12 }]), catalog);
  assert.ok(report.placed > 0);
  assert.ok(report.dropped.length > 0);
  assert.equal(report.placed + report.dropped.length, 12);
  assert.deepEqual(report.lint, noIssues);
  assert.equal(lintOps(scene, ops, catalog, region).overlap, 0);
});

test('lint 独立检出故意穿插、悬空、出界和不足 0.6m 的通道', () => {
  const ops = [
    add('n_tabl01', table.id, [-1, 0, 0]),
    add('n_tabl02', table.id, [-0.8, 0, 0]),
    add('n_tabl03', table.id, [0.5, 0, 0]),
    add('n_cup001', cup.id, [0, 2, 0]),
    add('n_cup002', cup.id, [2.1, 0, 1]),
  ];
  assert.deepEqual(lintOps(scene, ops, catalog, region), { overlap: 1, floating: 1, outOfRegion: 1, aisle: 2 });
});

test('硬约束叠加时只用可行候选，keep_clear 会拦住后续物件', () => {
  const input = plan([
    { ref: 'wall', asset: table.id, rel: [['at', [0, 0, -1.5], 0], ['against_edge', 'back']] },
    { ref: 'cup', asset: cup.id, rel: [['on', 'wall'], ['keep_clear', 'wall', 'front']] },
    { ref: 'blocked', asset: cup.id, rel: [['at', [0, 0, -0.7]]] },
    { ref: 'zone', asset: cup.id, rel: [['in_zone', 'left']] },
  ]);
  input.zones = { left: { center: [-1.5, 0, 1], shape: 'rect', width: 0.2, depth: 0.2 } };
  const { ops, report } = solvePlan(scene, input, catalog);
  assert.deepEqual(ops[1].node.transform.p, [0, 0, -1.5]);
  assert.equal(ops[2].node.transform.p[1], 0.75);
  const [x, y, z] = ops[3].node.transform.p;
  assert.ok(Math.abs(x + 1.5) <= 0.05 && Math.abs(z - 1) <= 0.05);
  assert.equal(y, 0);
  assert.deepEqual(report.dropped.map(({ ref }) => ref), ['blocked']);
  assert.deepEqual(report.lint, noIssues);
});

test('describe 合成父子变换并计算区域最大空圆', () => {
  const group = { id: 'n_group1', kind: 'group', parent: null, params: {}, transform: { p: [1, 0, 0], r: [0, 90, 0], s: [1, 2, 1] } };
  const child = { ...add('n_tabl01', table.id, [0, 0, 1]).node, parent: group.id };
  const described = describeScene({ ...scene, region, nodes: [group, child] }, catalog);
  assert.equal(described.nodes[0].bounds, null);
  assert.deepEqual(described.nodes[1].bounds, { min: [1.5, 0, -0.5], max: [2.5, 1.5, 0.5] });
  assert.equal(described.nodes[1].surfaces[0].y, 1.5);
  assert.ok(described.emptyCircle.radius >= 1.74 && described.emptyCircle.radius <= 1.75);
  assert.deepEqual(searchCatalog(catalog, '咖啡桌 CAFE', { cat: 'table', tags: ['cafe'] }), [table]);
});

test('圆台座上 against_edge 贴边且不会误判为与包边穿插', () => {
  const plinth = { id: 'n_plinth', kind: 'plinth', parent: null, params: { radius: 3, height: 0.35 } };
  const base = { ...scene, nodes: [plinth] };
  const circle = describeScene(base, catalog).region;
  const { ops, report } = solvePlan(base, {
    ...plan([{ ref: 'table', asset: table.id, rel: [['against_edge', 'back']] }]),
    region: circle,
  }, catalog);
  assert.deepEqual(report.lint, noIssues);
  assert.equal(report.placed, 1);
  const [x, y, z] = ops[1].node.transform.p;
  assert.equal(y, 0.352);
  assert.ok(z < 0);
  assert.ok(Math.abs(Math.hypot(Math.abs(x) + 0.5, Math.abs(z) + 0.5) - circle.radius) < 1e-5);
});

test('describe、lint 和求解共用内置及生成器粗形状，非实体可穿行', () => {
  const props = {
    box: { size: [2, 1, 2] }, plinth: { radius: 2 }, lamp: { height: 3 }, ground: { size: 20 }, group: {},
    path: { style: 'fence', points: [[-1, 0], [1, 0]] }, scatter: { radius: 2, density: 1e6 },
    arch: { preset: 'deck' }, sign: { postHeight: 2 }, fx: { radius: 2, count: 1e6 },
  };
  const nodes = Object.entries(props).map(([kind, params], i) => ({
    id: 'n_' + String(i).padStart(6, '0'), kind, params, parent: null,
  }));
  const wide = { ...region, width: 30, depth: 30 };
  const described = describeScene({ ...scene, region: wide, nodes }, catalog);
  const rounded = (values) => values.map((v) => Number(v.toFixed(6)) || 0);
  for (const { id, kind, bounds, surfaces } of described.nodes) {
    const shape = kindShape(kind, props[kind]);
    assert.deepEqual(bounds, shape && { min: rounded(shape.min), max: rounded(shape.max) }, id);
    assert.deepEqual(surfaces.map(({ y, rect }) => [y, ...rect]),
      shape?.surfaces.map(({ y, rect }) => rounded([y, ...rect])) ?? [], id);
  }

  for (const kind of ['path', 'scatter', 'arch', 'sign', 'fx']) {
    const base = { ...scene, nodes: nodes.filter((node) => node.kind === kind) };
    const solid = kindShape(kind, props[kind]).solid;
    assert.equal(lintOps(base, [add('n_cup001', cup.id, [0, 0, 0])], catalog, wide).overlap, Number(solid), kind);
    const { report } = solvePlan(base, {
      ...plan([{ ref: 'cup', asset: cup.id, rel: [['at', [0, 0, 0]]] }]), region: wide,
    }, catalog);
    assert.equal(report.placed, Number(!solid), kind);
  }

  const deck = nodes.find((node) => node.kind === 'arch');
  const { ops, report } = solvePlan({ ...scene, nodes: [deck] },
    plan([{ ref: 'cup', asset: cup.id, rel: [['on', deck.id]] }]), catalog);
  assert.equal(ops[1].node.transform.p[1], 0.28);
  assert.deepEqual(report.lint, noIssues);
});

test('on 优先使用面积更大的承托面，即使更高的小台面也放得下', () => {
  const host = {
    ...table, max: [0.5, 1, 0.5],
    surfaces: [{ y: 1, rect: [-0.08, -0.08, 0.08, 0.08] }, ...table.surfaces],
  };
  const input = (rel) => plan([
    { ref: 'table', asset: table.id, rel: [['at', [0, 0, 0]]] },
    { ref: 'cup', asset: cup.id, rel: [['on', 'table'], ...rel] },
  ]);
  const fixtures = { items: [host, cup] };
  assert.equal(solvePlan(scene, input([['at', [0, 1, 0]]]), fixtures).ops[2].node.transform.p[1], 1);
  const { ops, report } = solvePlan(scene, input([]), fixtures);
  assert.equal(ops[2].node.transform.p[1], 0.75);
  assert.deepEqual(report.lint, noIssues);
});

test('多件查询按 seed 轮换同组的可用变体，并保留查询和显式资产约束', () => {
  const variants = ['white', 'red', 'blue'].map((color) =>
    ({ ...cup, id: `test/cup-${color}`, variantGroup: 'cup', tags: ['cafe'] }));
  const fixtures = { items: [...variants, { ...variants[0], id: 'test/cup-private', tags: [] }] };
  const input = plan([{ ref: 'cups', query: { cat: 'cup', tags: ['cafe'] }, count: 6 }]);
  const assetsOf = ({ ops }) => ops.slice(1).map(({ node }) => node.params.asset);
  const result = solvePlan(scene, input, fixtures);
  const cycle = assetsOf(result);
  assert.deepEqual(result, solvePlan(scene, input, fixtures));
  assert.deepEqual(new Set(cycle.slice(0, 3)), new Set(variants.map(({ id }) => id)));
  assert.deepEqual(cycle.slice(3), cycle.slice(0, 3));
  const starts = new Set(['a', 'b', 'c', 'd', 'e'].map((seed) =>
    assetsOf(solvePlan(scene, { ...input, seed }, fixtures))[0]));
  assert.ok(starts.size > 1);
  const explicit = solvePlan(scene, plan([{ ref: 'cups', asset: variants[0].id, count: 3 }]), fixtures);
  assert.deepEqual(assetsOf(explicit), Array(3).fill(variants[0].id));
  const oversized = { ...variants[1], min: [-3, 0, -3], max: [3, 1, 3] };
  const fallback = assetsOf(solvePlan(scene, input, { items: [variants[0], oversized, variants[2]] }));
  assert.deepEqual(new Set(fallback.slice(0, 2)), new Set([variants[0].id, variants[2].id]));
  assert.deepEqual(fallback, [...fallback.slice(0, 2), ...fallback.slice(0, 2), ...fallback.slice(0, 2)]);
});

test('入库应用嵌套 TRS 与矩阵，只合并指定标签并剔除朝下和不足面积的面', async (t) => {
  const tmp = path.join(root, '.tmp');
  await fs.mkdir(tmp, { recursive: true });
  const assets = await fs.mkdtemp(path.join(tmp, 'catalog-test-'));
  const dir = path.join(assets, 'kaykit-test');
  await fs.mkdir(dir);
  t.after(async () => {
    await fs.rm(path.join(dir, 'slab.gltf'), { force: true });
    await fs.rm(path.join(assets, 'catalog-labels.json'), { force: true });
    await fs.rmdir(dir);
    await fs.rmdir(assets);
  });
  const quad = (x, y, z, size) => [[x, y, z], [x, y, z + size], [x + size, y, z + size], [x + size, y, z]];
  const [a, b, c, d] = quad(0, 1, 0, 1);
  const [e, f, g, h] = quad(0, 0, 0, 1);
  const [i, j, k] = quad(0, 0.5, 0, 0.05);
  const points = [a, b, c, a, c, d, e, g, f, e, h, g, i, j, k];
  const data = Buffer.alloc(points.length * 12);
  points.flat().forEach((value, index) => data.writeFloatLE(value, index * 4));
  const gltf = {
    scene: 0, scenes: [{ nodes: [0] }], nodes: [
      { translation: [4, 0, 2], children: [1] },
      { mesh: 0, matrix: [2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1, 0, 0, 2, 0, 1] },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: points.length, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 1] }],
    bufferViews: [{ buffer: 0, byteLength: data.length }],
    buffers: [{ uri: `data:application/octet-stream;base64,${data.toString('base64')}`, byteLength: data.length }],
  };
  await fs.writeFile(path.join(dir, 'slab.gltf'), JSON.stringify(gltf), 'utf8');
  const id = 'kaykit-test/slab';
  const bare = await buildCatalog(assets);
  assert.equal(bare.items[0].cat, 'unlabeled');
  await fs.writeFile(path.join(assets, 'catalog-labels.json'), JSON.stringify({ [id]: { cat: 'table', alias: ['桌子'], min: [99, 99, 99] } }), 'utf8');
  const { items: [item] } = await buildCatalog(assets);
  assert.equal(item.id, id);
  assert.deepEqual(item.alias, ['桌子']);
  assert.equal(item.cat, 'table');
  assert.deepEqual(item.size, [2, 3, 1]);
  assert.deepEqual(item.min, [-1, 0, -0.5]);
  assert.deepEqual(item.max, [1, 3, 0.5]);
  assert.deepEqual(item.offset, [-5, -2, -2.5]);
  assert.deepEqual(item.surfaces, [{ y: 3, rect: [-1, -0.5, 1, 0.5] }]);
});
