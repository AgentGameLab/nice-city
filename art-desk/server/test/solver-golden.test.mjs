import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeScene, solvePlan } from '../lib/solver.mjs';

const scene = { version: 1, id: 'golden-cafe', env: {}, camera: {}, nodes: [] };
const room = { shape: 'rect', center: [0, 0, 0], width: 4, depth: 4 };
const table = {
  id: 'golden/table', min: [-0.5, 0, -0.5], max: [0.5, 0.75, 0.5],
  surfaces: [{ y: 0.75, rect: [-0.45, -0.45, 0.45, 0.45] }],
};
const chair = { id: 'golden/chair', front: '-z', min: [-0.23, 0, -0.28], max: [0.24, 0.8, 0.26] };
const cup = { id: 'golden/cup', min: [-0.05, 0, -0.05], max: [0.05, 0.12, 0.05] };
const catalog = { version: 1, items: [table, chair, cup] };
const plinth = { ...scene, nodes: [{
  id: 'n_plinth', kind: 'plinth', parent: null, params: { radius: 3, height: 0.35 },
}] };
const circle = describeScene(plinth, catalog).region;
const noIssues = { overlap: 0, floating: 0, outOfRegion: 0, aisle: 0 };
const a1Counts = {
  'full-grid': [13, 0],
  'on-per': [4, 0],
  'reserved-zone': [3, 1],
  'circular-plinth': [2, 0],
  'cafe-relations': [9, 0],
};

const cases = [
  ['full-grid', scene, { ...room, width: 20, depth: 20 }, [
    { ref: 'table', asset: table.id, count: 3, rel: [['scatter_in', { minGap: 3 }]] },
    { ref: 'chair', asset: chair.id, count: 10 },
  ]],
  ['on-per', scene, room, [
    { ref: 'cup', asset: cup.id, per: 'table', rel: [['on', 'table']] },
    { ref: 'table', asset: table.id, count: 2 },
  ]],
  ['reserved-zone', scene, room, [
    { ref: 'wall', asset: table.id, rel: [['at', [0, 0, -1.5], 0], ['against_edge', 'back']] },
    { ref: 'cup', asset: cup.id, rel: [['on', 'wall'], ['keep_clear', 'wall', 'front']] },
    { ref: 'blocked', asset: cup.id, rel: [['at', [0, 0, -0.7]]] },
    { ref: 'zone', asset: cup.id, rel: [['in_zone', 'left']] },
  ], { left: { ...room, center: [-1.5, 0, 1], width: 0.2, depth: 0.2 } }],
  ['circular-plinth', plinth, circle, [
    { ref: 'edge-table', asset: table.id, rel: [['against_edge', 'back']] },
    { ref: 'edge-chair', asset: chair.id, rel: [['against_edge', 'right']] },
  ]],
  ['cafe-relations', scene, { ...room, width: 6, depth: 6 }, [
    { ref: 'table', asset: table.id, count: 2, rel: [['scatter_in', { minGap: 2 }]] },
    { ref: 'chair', asset: chair.id, count: 3, per: 'table', rel: [['around', 'table'], ['facing', 'table']] },
    { ref: 'tilted', asset: cup.id, rel: [['at', [2.5, 0.012941, 2.5], [0, 0, 15]]] },
  ]],
];

const golden = {
  'full-grid': {
    ops: [
      {"op":"add","node":{"id":"n_a2a24c","kind":"group","name":"许愿造景","parent":null,"params":{},"transform":{"p":[0,0,0],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_7aa904","kind":"asset","name":"table","parent":"n_a2a24c","params":{"asset":"golden/table"},"transform":{"p":[0,0,0],"r":[0,90,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_8cdcdc","kind":"asset","name":"table","parent":"n_a2a24c","params":{"asset":"golden/table"},"transform":{"p":[-3,0,-2.666667],"r":[0,180,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_88f3dc","kind":"asset","name":"table","parent":"n_a2a24c","params":{"asset":"golden/table"},"transform":{"p":[1.90625,0,3.604938],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_ea310c","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[0.5625,0,-1.382716],"r":[0,270,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_d605a7","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[-0.9375,0,-1.604938],"r":[0,270,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_64a62c","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[-1.875,0,-0.296297],"r":[0,270,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_74c57f","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[-0.59375,0,1.382716],"r":[0,90,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_0659e3","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[-1.34375,0,0.790123],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_f198b2","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[-0.84375,0,2.567901],"r":[0,270,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_535126","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[-2.34375,0,1.679012],"r":[0,180,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_d4fe4f","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[-0.25,0,-2.074074],"r":[0,90,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_a4f433","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[1.25,0,-2.518518],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_ebc739","kind":"asset","name":"chair","parent":"n_a2a24c","params":{"asset":"golden/chair"},"transform":{"p":[-1,0,-2.666666],"r":[0,90,0],"s":[1,1,1]}}},
    ],
    report: {"placed":13,"dropped":[],"relaxed":[],"substituted":[],"lint":{"overlap":0,"floating":0,"outOfRegion":0,"aisle":0}},
  },
  'on-per': {
    ops: [
      {"op":"add","node":{"id":"n_ab7ce4","kind":"group","name":"许愿造景","parent":null,"params":{},"transform":{"p":[0,0,0],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_16b74b","kind":"asset","name":"table","parent":"n_ab7ce4","params":{"asset":"golden/table"},"transform":{"p":[0,0,0],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_20bcc0","kind":"asset","name":"table","parent":"n_ab7ce4","params":{"asset":"golden/table"},"transform":{"p":[-1.0625,0,-1.012346],"r":[0,90,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_ba9e0c","kind":"asset","name":"cup","parent":"n_ab7ce4","params":{"asset":"golden/cup"},"transform":{"p":[0,0.75,0],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_20872a","kind":"asset","name":"cup","parent":"n_ab7ce4","params":{"asset":"golden/cup"},"transform":{"p":[-0.679167,0.75,-1.040471],"r":[0,0,0],"s":[1,1,1]}}},
    ],
    report: {"placed":4,"dropped":[],"relaxed":[],"substituted":[],"lint":{"overlap":0,"floating":0,"outOfRegion":0,"aisle":0}},
  },
  'reserved-zone': {
    ops: [
      {"op":"add","node":{"id":"n_0f05ed","kind":"group","name":"许愿造景","parent":null,"params":{},"transform":{"p":[0,0,0],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_707b75","kind":"asset","name":"wall","parent":"n_0f05ed","params":{"asset":"golden/table"},"transform":{"p":[0,0,-1.5],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_f43503","kind":"asset","name":"cup","parent":"n_0f05ed","params":{"asset":"golden/cup"},"transform":{"p":[0.028125,0.75,-1.116667],"r":[0,90,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_597ea1","kind":"asset","name":"zone","parent":"n_0f05ed","params":{"asset":"golden/cup"},"transform":{"p":[-1.45001,0,0.95001],"r":[0,270,0],"s":[1,1,1]}}},
    ],
    report: {"placed":3,"dropped":[{"ref":"blocked","why":"无满足硬约束与净空的候选"}],"relaxed":[],"substituted":[],"lint":{"overlap":0,"floating":0,"outOfRegion":0,"aisle":0}},
  },
  'circular-plinth': {
    ops: [
      {"op":"add","node":{"id":"n_c26c02","kind":"group","name":"许愿造景","parent":null,"params":{},"transform":{"p":[0,0,0],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_858a20","kind":"asset","name":"edge-table","parent":"n_c26c02","params":{"asset":"golden/table"},"transform":{"p":[-1.620484,0.352,-1.558051],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_37267c","kind":"asset","name":"edge-chair","parent":"n_c26c02","params":{"asset":"golden/chair"},"transform":{"p":[1.86718,0.352,-1.811129],"r":[0,90,0],"s":[1,1,1]}}},
    ],
    report: {"placed":2,"dropped":[],"relaxed":[],"substituted":[],"lint":{"overlap":0,"floating":0,"outOfRegion":0,"aisle":0}},
  },
  'cafe-relations': {
    ops: [
      {"op":"add","node":{"id":"n_1ea228","kind":"group","name":"许愿造景","parent":null,"params":{},"transform":{"p":[0,0,0],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_fc17f2","kind":"asset","name":"table","parent":"n_1ea228","params":{"asset":"golden/table"},"transform":{"p":[0,0,0],"r":[0,180,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_3adbc2","kind":"asset","name":"table","parent":"n_1ea228","params":{"asset":"golden/table"},"transform":{"p":[-2.49999,0,-2.49999],"r":[0,270,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_e0dd0f","kind":"asset","name":"chair","parent":"n_1ea228","params":{"asset":"golden/chair"},"transform":{"p":[0.93,0,0],"r":[0,-270,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_7b84a8","kind":"asset","name":"chair","parent":"n_1ea228","params":{"asset":"golden/chair"},"transform":{"p":[0,0,-0.93],"r":[0,-180,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_7c072a","kind":"asset","name":"chair","parent":"n_1ea228","params":{"asset":"golden/chair"},"transform":{"p":[-0.93,0,0],"r":[0,270,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_fe4638","kind":"asset","name":"chair","parent":"n_1ea228","params":{"asset":"golden/chair"},"transform":{"p":[-1.695934,0,-1.695934],"r":[0,-315,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_7650eb","kind":"asset","name":"chair","parent":"n_1ea228","params":{"asset":"golden/chair"},"transform":{"p":[-0.66999,0,-2.49999],"r":[0,90,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_beaf93","kind":"asset","name":"chair","parent":"n_1ea228","params":{"asset":"golden/chair"},"transform":{"p":[-2.49999,0,-0.66999],"r":[0,0,0],"s":[1,1,1]}}},
      {"op":"add","node":{"id":"n_930dd3","kind":"asset","name":"tilted","parent":"n_1ea228","params":{"asset":"golden/cup"},"transform":{"p":[2.5,0.012941,2.5],"r":[0,0,15],"s":[1,1,1]}}},
    ],
    report: {"placed":9,"dropped":[],"relaxed":[],"substituted":[],"lint":{"overlap":0,"floating":0,"outOfRegion":0,"aisle":0}},
  },
};

for (const [seed, base, region, items, zones] of cases) {
  test('solvePlan golden: ' + seed, () => {
    const plan = { seed, region, items, zones };
    const result = solvePlan(base, plan, catalog);
    assert.deepStrictEqual(result, solvePlan(base, plan, catalog));
    assert.deepStrictEqual([result.report.placed, result.report.dropped.length], a1Counts[seed]);
    assert.deepStrictEqual(result.report.lint, noIssues);
    assert.deepStrictEqual(result, golden[seed]);
  });
}
