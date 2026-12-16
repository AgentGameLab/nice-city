import assert from 'node:assert/strict';
import test from 'node:test';
import { tideClock } from '../../tools/wishdesk-pack.mjs';
import {
  PACK_CAPABILITIES, assemblyDrawSlot, inspectAssembly, validateSceneGeometry,
} from '../../tools/wishdesk-contract.mjs';

// Same tide clock geometry, every surface plain and identical except color.
function paletteClock(vertexColors) {
  const params = tideClock();
  params.pack.materials = params.pack.materials.map((m, i) => ({ color: m.color, roughness: 0.4, ...(i === 2 ? { metalness: 0, clearcoat: 0, emit: 0 } : {}) }));
  if (vertexColors !== undefined) params.pack.vertexColors = vertexColors;
  return params;
}

function swatch(vertexColors, materials = Array.from({ length: 6 }, (_, i) => ({ color: `#${String(i).repeat(6)}` }))) {
  const pack = { format: 'nc-assembly/1', materials,
    parts: materials.map((_, slot) => ({ form: 'block', slot, size: [0.1, 0.1, 0.1], copies: [{ p: [0, 0.05, 0] }] })) };
  if (vertexColors !== undefined) pack.vertexColors = vertexColors;
  return { size: [1, 1, 1], color: '#000000', pack };
}

test('the capability is published and absent or false flags keep per-material billing', () => {
  assert.equal(PACK_CAPABILITIES.vertexColors, true);
  for (const flag of [undefined, false]) {
    const params = paletteClock(flag), before = structuredClone(params);
    const result = inspectAssembly(params);
    assert.equal(result.ok, true);
    assert.deepEqual(result.cost, { triangles: 14000, drawCalls: 5, dynamicLights: 0 });
    params.pack.materials.forEach((_, slot) => assert.equal(assemblyDrawSlot(params.pack, slot), slot));
    assert.deepEqual(params, before);
  }
  assert.deepEqual(inspectAssembly(tideClock()).cost, { triangles: 14000, drawCalls: 5, dynamicLights: 0 });
});

test('plain surfaces differing only in color share one draw and nothing else is discounted', () => {
  const plain = paletteClock(), merged = paletteClock(true), before = structuredClone(merged);
  const a = inspectAssembly(plain), b = inspectAssembly(merged);
  assert.equal(b.ok, true);
  assert.deepEqual(b.cost, { triangles: 14000, drawCalls: 1, dynamicLights: 0 });
  assert.deepEqual(b.trianglesByLevel, a.trianglesByLevel);
  assert.equal(b.instances, a.instances);
  merged.pack.materials.forEach((_, slot) => assert.equal(assemblyDrawSlot(merged.pack, slot), 0));
  assert.deepEqual(merged, before, 'parts, slots and materials are never rewritten');
  // The flagged original tide clock has no two identical surfaces, so nothing merges.
  const tide = tideClock();
  tide.pack.vertexColors = true;
  assert.equal(inspectAssembly(tide).cost.drawCalls, 5);
});

test('finish, emission and any differing surface parameter stay in their own group', () => {
  const base = { color: '#112233' };
  const cases = [
    [{ ...base, finish: 'wood' }, 2], [{ ...base, emit: 0.5 }, 2], [{ ...base, roughness: 0.64 }, 2],
    [{ ...base, metalness: 0.01 }, 2], [{ ...base, clearcoat: 0.2 }, 2],
    [{ ...base, roughness: 0.65, metalness: 0, clearcoat: 0, emit: 0 }, 1],
  ];
  for (const [other, draws] of cases) {
    const params = swatch(true, [{ color: '#ffffff' }, other]);
    assert.equal(inspectAssembly(params).cost.drawCalls, draws, JSON.stringify(other));
    assert.equal(assemblyDrawSlot(params.pack, 1), draws === 1 ? 0 : 1);
  }
  const finished = swatch(true, [{ color: '#ffffff', finish: 'stone' }, { color: '#ffffff', finish: 'stone' }]);
  assert.equal(inspectAssembly(finished).cost.drawCalls, 2, 'textured finishes never merge, even with each other');
});

test('the earliest matching material names the group even when no part references it', () => {
  const params = swatch(true, [{ color: '#aaaaaa' }, { color: '#ff0000', emit: 1 }, { color: '#bbbbbb' }, { color: '#cccccc', roughness: 0.3 }, { color: '#dddddd', roughness: 0.3 }]);
  params.pack.parts = params.pack.parts.filter(p => p.slot !== 0);
  assert.deepEqual([0, 1, 2, 3, 4].map(slot => assemblyDrawSlot(params.pack, slot)), [0, 1, 0, 3, 3]);
  assert.equal(inspectAssembly(params).cost.drawCalls, 3);
});

test('malformed flags, slots and budgets still fail with the flag on', () => {
  for (const flag of [1, 'true', null, {}]) {
    const result = inspectAssembly(swatch(flag));
    assert.deepEqual([result.ok, result.code, result.path], [false, 'PACK_VERTEX_COLORS', ['vertexColors']]);
  }
  const rejects = [
    [p => p.pack.parts[1].slot = 6, 'PACK_PART'], [p => p.pack.parts[1].slot = -1, 'PACK_PART'],
    [p => p.pack.parts[1].slot = '0', 'PACK_PART'],
    [p => p.pack.parts[0].copies = Array(97).fill({ p: [0, 0.05, 0] }), 'PACK_INSTANCES'],
    [p => p.pack.materials.push({ color: '#000000' }), 'PACK_MATERIALS'],
    [p => p.pack.materials[0].roughness = 0.01, 'PACK_MATERIAL'],
    [p => p.pack.parts[0].copies[0].p = [0, 2, 0], 'PACK_OUTSIDE_PROXY'],
    [p => { p.pack.parts = Array.from({ length: 49 }, () => p.pack.parts[0]); }, 'PACK_PARTS'],
  ];
  for (const [change, code] of rejects) {
    const params = swatch(true);
    change(params);
    assert.equal(inspectAssembly(params).code, code);
  }
  const heavy = paletteClock(true);
  heavy.pack.parts[0].copies = Array(6).fill({ p: [0, 0, 0] });
  heavy.pack.parts[0].segments = 96;
  assert.equal(inspectAssembly(heavy).code, 'PACK_TRIANGLES');
  assert.equal(assemblyDrawSlot({ materials: [{ color: '#000000' }, { color: '#111111' }] }, 1), 1);
  assert.equal(assemblyDrawSlot({ vertexColors: true }, 3), 3);
});

test('a full chunk admits more flagged works while every other limit holds', () => {
  const node = (params, i) => ({ id: `n${i}`, kind: 'box', params, transform: { p: [8 + (i % 6) * 8, 1, 8 + Math.floor(i / 6) * 8], r: [0, 0, 0], s: [1, 1, 1] } });
  const legacy = Array.from({ length: 14 }, (_, i) => node(swatch(), i));
  const flagged = Array.from({ length: 14 }, (_, i) => node(swatch(true), i));
  const a = validateSceneGeometry({ nodes: legacy }, { enforceParcelBudget: false });
  const b = validateSceneGeometry({ nodes: flagged }, { enforceParcelBudget: false });
  assert.equal(a.ok, false);
  assert.ok(a.errors.some(e => e.code === 'CHUNK_DRAW_CALL_LIMIT_EXCEEDED' && e.actual === 84));
  assert.equal(b.ok, true);
  assert.deepEqual(b.stats.chunks.c_0_0, { nodes: 14, triangles: 14 * 72, drawCalls: 14, dynamicLights: 0 });
  const crowded = Array.from({ length: 97 }, (_, i) => ({ ...node(swatch(true), 0), id: `m${i}`, meta: { parcelId: 'p_0_0', workId: 'w' } }));
  const parcel = validateSceneGeometry({ nodes: crowded });
  assert.ok(parcel.errors.some(e => e.code === 'PARCEL_NODE_LIMIT_EXCEEDED'));
  assert.ok(parcel.errors.some(e => e.code === 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED' && e.actual === 97));
});
