import { performance } from 'node:perf_hooks';
import { readScene } from '../lib/scene.mjs';
import { describeScene, lintOps, readCatalog, readSceneModels, solvePlan } from '../lib/solver.mjs';

const catalog = await readCatalog();
const table = 'kaykit-restaurant/table_round_A_small';
const chair = 'kaykit-furniture/chair_A_wood';
const empty = { version: 1, id: 'synthetic-cafe', env: {}, camera: {}, nodes: [] };
const region = { shape: 'rect', center: [0, 0, 0], width: 40, depth: 40 };
const room = { ...region, width: 20, depth: 20 };
const cafe = await readScene('lake-cafe').then(({ scene }) => scene, (error) => {
  if (error.code !== 'ENOENT') throw error;
  return { ...empty, id: 'synthetic-lake-cafe', region: { ...region, width: 16, depth: 8 } };
});
const models = await readSceneModels(cafe);
const cafeRegion = cafe.region ?? describeScene(cafe, catalog, models).region;

function measure(run, iterations = 3, trackHeap = false) {
  run(); // 预热，文件读取和输入构造也都在计时之外
  let result;
  let heapDeltaMB = -Infinity;
  const samples = [];
  for (let i = 0; i < iterations; i++) {
    const before = trackHeap ? process.memoryUsage().heapUsed : 0;
    const start = performance.now();
    result = run();
    samples.push(performance.now() - start);
    if (trackHeap) heapDeltaMB = Math.max(heapDeltaMB, (process.memoryUsage().heapUsed - before) / 2 ** 20);
  }
  samples.sort((a, b) => a - b);
  return { iterations, medianMs: samples[Math.floor(iterations / 2)], maxMs: samples.at(-1),
    ...(trackHeap ? { heapDeltaMB } : {}), result };
}

const solveCases = [5, 10, 40].map((items) => {
  const [x, , z] = cafeRegion.center ?? [0, 0, 0];
  const floorY = cafeRegion.floorY ?? cafeRegion.center?.[1] ?? 0;
  const width = cafeRegion.width ?? cafeRegion.size?.[0] ?? cafeRegion.radius * Math.SQRT2;
  const depth = cafeRegion.depth ?? cafeRegion.size?.at(-1) ?? width;
  const zones = Object.fromEntries(Array.from({ length: items / 5 }, (_, i) => [
    `seating-${i}`,
    { shape: 'rect', center: [x + (i % 4 - 1.5) * width / 4, floorY, z + (Math.floor(i / 4) - 0.5) * depth / 2],
      width: Math.min(width / 4, 4), depth: Math.min(depth / 2, 4) },
  ]));
  const plan = {
    seed: 'perf-cafe',
    region: cafeRegion,
    zones,
    items: Array.from({ length: items }, (_, i) => ({
      ref: `furniture-${i}`,
      asset: i % 5 === 0 ? table : chair,
      rel: [['in_zone', `seating-${Math.floor(i / 5)}`]],
    })),
  };
  const { result, ...timing } = measure(() => solvePlan(cafe, plan, catalog, models), 3, items === 10);
  return { mode: 'zoned', scene: cafe.id, items, placed: result.report.placed, dropped: result.report.dropped.length, ...timing };
});

for (const [items, scene, sceneModels, bounds] of [
  [10, empty, new Map(), room],
  [13, cafe, models, cafeRegion],
  [40, empty, new Map(), room],
  [200, empty, new Map(), room],
]) {
  const plan = {
    seed: 'perf-cafe-floor',
    region: bounds,
    items: Array.from({ length: items }, (_, i) => ({ ref: 'furniture-' + i, asset: i % 5 === 0 ? table : chair })),
  };
  const { result, ...timing } = measure(() => solvePlan(scene, plan, catalog, sceneModels), 3, items === 10);
  solveCases.push({ mode: 'floor-sampling', scene: scene.id, items,
    placed: result.report.placed, dropped: result.report.dropped.length, ...timing });
}

const describeCases = [];
const lintCases = [];
for (const nodeCount of [100, 500]) {
  const nodes = Array.from({ length: nodeCount }, (_, i) => ({
    id: `n_${i.toString(36).padStart(6, '0')}`,
    kind: 'asset',
    parent: null,
    params: { asset: i % 5 === 0 ? table : chair },
    transform: { p: [2 * (i % 25) - 24, 0, 2 * Math.floor(i / 25) - 19], r: [0, 0, 0], s: [1, 1, 1] },
    overrides: {},
  }));
  const bounds = { ...region, width: 52 };
  const scene = { ...empty, region: bounds, nodes };
  const ops = nodes.map(({ id }) => ({ op: 'set', id, path: 'transform.r', value: [0, 15, 0] }));
  const { result: described, ...describeTiming } = measure(() => describeScene(scene, catalog));
  const { result: lint, ...lintTiming } = measure(() => lintOps(scene, ops, catalog, bounds));
  describeCases.push({ nodes: described.nodes.length, ...describeTiming });
  lintCases.push({ nodes: nodeCount, ops: ops.length, lint, ...lintTiming });
}

console.log(JSON.stringify({
  cafeScene: cafe.id,
  solvePlan: solveCases,
  describeScene: describeCases,
  lintOps: lintCases,
}, null, 2));
