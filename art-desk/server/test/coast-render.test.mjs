import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { BUILTIN_KIND_BUDGETS } from '../lib/public-asset-gate.mjs';
import { inspectAssembly, validateSceneGeometry } from '../../tools/wishdesk-contract.mjs';
import { pathExpand, roadRibbon } from '../../src/objects/generators-core.js';
import { countGeometry, summary } from '../../tools/measure-scene.cjs';

const desk = new URL('../../', import.meta.url);
const { nodes } = JSON.parse(await readFile(new URL('scenes/polite-coast.json', desk), 'utf8'));
const html = await readFile(new URL('index.html', desk), 'utf8');
const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
const hooks = registerHooks({ resolve(specifier, context, next) {
  const path = imports[specifier] ?? (specifier.startsWith('three/addons/')
    ? imports['three/addons/'] + specifier.slice('three/addons/'.length) : null);
  return next(path ? new URL(path, desk).href : specifier, context);
} });
const THREE = await import('three');
const { createLightPool } = await import('../../src/render/light-pool.js');
const { createRenderPipeline } = await import('../../src/render/pipeline.js');
const kinds = ['vehicle', 'path', 'sign', 'arch', 'box', 'lamp'];
const modules = new Map(await Promise.all(kinds.map(async kind =>
  [kind, await import(`../../src/objects/${kind}.js`)])));
await import('../../src/render/street-materials.js');
await import('../../src/render/assembly.js');
hooks.deregister();

test('terrain grid budget counts both actual meshes and prevents stacking', () => {
  const terrain = nodes.find(n => n.kind === 'terrain');
  const check = list => validateSceneGeometry({ nodes: list });
  assert.equal(check([terrain]).stats.terrain.triangles, 149504);
  assert.ok(check([terrain, { ...terrain, id: 'second' }]).errors.some(e => e.code === 'TERRAIN_GRID_LIMIT_EXCEEDED'));
});

function checkBudget(content, { kind, id, params }) {
  const geometry = countGeometry(content);
  const maximum = params?.pack ? inspectAssembly(params).cost : BUILTIN_KIND_BUDGETS[kind];
  for (const key of ['drawCalls', 'triangles']) {
    assert.ok(geometry[key] > 0 && geometry[key] <= maximum[key],
      `${id} ${kind} ${key}: ${geometry[key]} / ${maximum[key]}`);
  }
}

test('seed road, vehicle, architecture and shop primitives fit their per-node geometry estimates', async () => {
  for (const node of nodes.filter(n => modules.has(n.kind))) {
    const mod = modules.get(node.kind);
    const defaults = Object.fromEntries(mod.PARAMS.map(p => [p.key, p.default]));
    const content = await mod.build({ ...defaults, ...node.params }, { THREE });
    checkBudget(content, node);
  }
});

test('road strips are upward-facing and bounded, including tight loops at the sample cap', () => {
  const paths = nodes.filter(n => n.params.style === 'asphalt').map(n => n.params);
  const loop = { style: 'asphalt', width: 11, spacing: 0.25,
    points: [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]] };
  for (const params of [...paths, loop]) {
    const data = pathExpand(params);
    const { positions, indices, half } = roadRibbon(data);
    assert.equal(half, params.width / 2);
    assert.ok(indices.length <= 480 * 3);
    if (params === loop) {
      assert.equal(indices.length, 480 * 3);
      assert.deepEqual(positions.slice(-6), positions.slice(0, 6));
    }
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.slice(i, i + 3).map(j => new THREE.Vector3().fromArray(positions, j * 3));
      assert.ok(b.sub(a).cross(c.sub(a)).y > 0);
    }
  }
});

test('steerable wheels stay grounded, rotate independently and contribute four instances', () => {
  for (const [style] of modules.get('vehicle').PARAMS.find(p => p.key === 'style').options) {
    const car = modules.get('vehicle').build({ style }, { THREE });
    checkBudget(car, { id: style, kind: 'vehicle' });
    const wheel = car.getObjectByName('wheel-set');
    assert.equal(wheel.count, 4);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(wheel).min.y) < 1e-6);
    const before = new THREE.Matrix4(), after = new THREE.Matrix4();
    wheel.getMatrixAt(0, before);
    car.userData.wheels[0].pivot.rotation.y = 0.3;
    car.userData.tick();
    wheel.getMatrixAt(0, after);
    assert.ok(!before.equals(after));
  }
});

test('raw timing summaries retain long stalls and do not invent unavailable GPU data', () => {
  assert.equal(summary([]), null);
  const values = [...Array(95).fill(9), 11, 12, 13, 20, 1240];
  assert.deepEqual(summary(values), { count: 100, p50: 9, p95: 9, p99: 20, max: 1240 });
});

test('camera movement transfers point emission without replacing WebGPU shadow light identities', () => {
  const scene = new THREE.Scene();
  const pool = createLightPool(scene);
  const lamp = new THREE.PointLight('#ff9800', 19, 12, 1.5);
  lamp.position.set(1, 2, 0);
  const group = new THREE.Group();
  group.position.set(4, 0, 0);
  group.add(lamp);
  const socket = new THREE.Group();
  socket.position.set(-5, 0, 0);
  socket.userData.lightSocket = { offset: [0, 2, 0], color: '#33ddff', intensity: 7, distance: 8, autoNight: false };
  scene.add(group, socket);
  const runtime = { nodes: new Map([
    ['lamp', { group, content: group, json: {} }],
    ['socket', { group: socket, content: socket, json: {} }],
  ]) };
  const preset = { maxLocalLights: 2, maxShadowLights: 1 };
  const enabled = () => scene.children.filter(o => o.isPointLight && o.visible);
  const shadow = () => enabled().find(o => o.castShadow);
  pool.update(runtime, new THREE.Vector3(3, 1, 0), preset);
  const first = shadow();
  assert.deepEqual(first.position.toArray(), [5, 2, 0]);
  assert.ok(first.color.equals(lamp.color));
  assert.deepEqual([first.intensity, first.distance, first.decay], [19, 12, 1.5]);
  assert.equal(lamp.visible, false);
  assert.equal(lamp.userData.poolActive, true);
  pool.update(runtime, new THREE.Vector3(-3, 1, 0), preset);
  assert.equal(shadow(), first);
  assert.deepEqual(first.position.toArray(), [-5, 2, 0]);
  assert.deepEqual([first.intensity, first.distance, first.decay], [7, 8, 2]);
  assert.equal(enabled().length, 2);
  pool.update(runtime, new THREE.Vector3(-3, 1, 0), { maxLocalLights: 1, maxShadowLights: 0 });
  assert.equal(lamp.userData.poolActive, false);
  assert.equal(enabled().length, 1);
  assert.equal(shadow(), undefined);
  pool.dispose();
  assert.equal(lamp.visible, true);
  assert.equal(lamp.userData.poolActive, undefined);
});

test('warming an unseen object restores the live pass and visibility before async compilation yields', async () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const actor = new THREE.Group();
  const mesh = new THREE.Mesh();
  actor.add(mesh);
  actor.visible = false;
  scene.add(actor);
  const oldTarget = {}, oldMrt = {};
  let target = oldTarget, mrt = oldMrt;
  const renderer = {
    backend: { isWebGPUBackend: true },
    getRenderTarget: () => target, setRenderTarget: value => { target = value; },
    getMRT: () => mrt, setMRT: value => { mrt = value; },
    async compileAsync(root, view, context) {
      assert.equal(root, actor);
      assert.equal(view, camera);
      assert.equal(context, scene);
      assert.notEqual(target, oldTarget);
      assert.equal(mrt, null);
      assert.equal(root.visible, true);
      assert.equal(mesh.frustumCulled, false);
      await Promise.resolve();
      throw Error('Test compilation failure');
    },
  };
  const pipeline = createRenderPipeline(renderer, scene, camera, { postFx: true, tier: 'high' });
  const compilation = pipeline.warmObject(actor);
  assert.equal(target, oldTarget);
  assert.equal(mrt, oldMrt);
  assert.equal(actor.visible, false);
  assert.equal(mesh.frustumCulled, true);
  await assert.rejects(compilation, /Test compilation failure/);
  pipeline.dispose();
});
