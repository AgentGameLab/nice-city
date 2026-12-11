import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { readScene } from '../lib/scene.mjs';
import { describeScene, lintOps, readCatalog, readSceneModels, solvePlan } from '../lib/solver.mjs';

const catalog = await readCatalog();
const table = 'kaykit-restaurant/table_round_A_small';
const chair = 'kaykit-furniture/chair_A_wood';
const empty = { version: 1, id: 'perf-cafe', env: {}, camera: {}, nodes: [] };
const room = { shape: 'rect', center: [0, 0, 0], width: 20, depth: 20 };
const lakeCafe = await readScene('lake-cafe').then(({ scene }) => scene, (error) => {
  if (error.code !== 'ENOENT') throw error;
  return {
    ...empty,
    id: 'synthetic-lake-cafe',
    region: { ...room, width: 16, depth: 8 },
    nodes: [[-5, 0, 2], [0, 0, 2], [5, 0, 2]].map((p, i) => ({
      id: 'n_base0' + i, kind: 'asset', params: { asset: table }, parent: null, transform: { p },
    })),
  };
});
const lakeModels = await readSceneModels(lakeCafe);
const lakeRegion = lakeCafe.region ?? describeScene(lakeCafe, catalog, lakeModels).region;

function cafeItems(tables, seats) {
  return [
    { ref: 'table', asset: table, count: tables, rel: [['scatter_in', { minGap: 2.7 }]] },
    { ref: 'chair', asset: chair, count: seats, per: 'table', rel: [['around', 'table'], ['facing', 'table']] },
  ];
}

function floorItems(count) {
  return Array.from({ length: count }, (_, i) => ({
    ref: 'furniture-' + i, asset: i % 5 === 0 ? table : chair,
  }));
}

const scenarios = [
  { count: 10, limit: 300, scene: empty, region: room, items: floorItems(10) },
  { count: 13, limit: 150, scene: lakeCafe, region: lakeRegion, models: lakeModels, items: [
    { ref: 'edge', asset: table, rel: [['against_edge', 'back']] },
    ...cafeItems(3, 3),
  ] },
  { count: 40, limit: 1500, scene: empty, region: room, items: cafeItems(10, 3), maxDrops: 10 },
  { count: 200, limit: 10000, scene: empty, region: room, items: floorItems(200) },
];

for (const { count, limit, scene, region, models, items, maxDrops } of scenarios) {
  test(`solvePlan ${count} items in ${scene.id} within ${limit}ms`, (t) => {
    const plan = { seed: 'solver-perf', region, items };
    const times = [];
    function run() {
      const start = performance.now();
      const result = solvePlan(scene, plan, catalog, models);
      times.push(performance.now() - start);
      return result;
    }
    const result = run();
    assert.deepStrictEqual(result, run());
    const { placed, dropped } = result.report;
    t.diagnostic(`${times.map((ms) => ms.toFixed(1)).join(' / ')}ms, ${placed} placed, ${dropped.length} dropped`);
    assert.ok(Math.max(...times) <= limit, `solve took ${times.join(' / ')}ms, limit ${limit}ms`);
    assert.equal(placed + dropped.length, count);
    if (maxDrops !== undefined) assert.ok(dropped.length <= maxDrops, `${dropped.length} drops, limit ${maxDrops}`);
    const { overlap, floating } = lintOps(scene, result.ops, catalog, region, { models });
    assert.deepStrictEqual({ overlap, floating }, { overlap: 0, floating: 0 });
  });
}
