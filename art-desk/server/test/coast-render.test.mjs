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
const { createContactShadows } = await import('../../src/render/contact-shadows.js');
const { createRenderPipeline } = await import('../../src/render/pipeline.js');
const { computeAtmosphere } = await import('../../src/render/sky.js');
const { syncLotSurface } = await import('../../src/render/lot-surface.js');
const { enhanceMaterialWithWeather, WEATHER_UNIFORMS } = await import('../../src/render/weather-uniforms.js');
const terrainModule = await import('../../src/objects/terrain.js');
await import('../../src/render/terrain-materials.js');
const kinds = ['vehicle', 'path', 'sign', 'arch', 'box', 'lamp'];
const modules = new Map(await Promise.all(kinds.map(async kind =>
  [kind, await import(`../../src/objects/${kind}.js`)])));
await import('../../src/render/street-materials.js');
await import('../../src/render/assembly.js');
hooks.deregister();

test('twilight lights the scene before sunrise and the shadow source crosses zero at handoff', () => {
  const sky = (time, weather) => computeAtmosphere({ time, weather });
  const night = sky(0), dawn = sky(5), day = sky(12), rain = sky(12, 'rain');
  assert.ok(dawn.horizon.r > night.horizon.r && dawn.ambient > night.ambient);
  assert.ok(day.sunIntensity > rain.sunIntensity && rain.ambient > day.ambient);
  assert.ok(rain.fogFar < day.fogFar && rain.fogFar > rain.fogNear);
  for (const atmo of [night, dawn, day, rain, sky(17.48)]) {
    assert.ok(atmo.fogColor.equals(atmo.horizon));
    assert.ok(Math.abs(atmo.sunDir.length() - 1) < 1e-6);
  }
  const handoff = 6 - Math.asin(0.10) * 12 / Math.PI;
  const before = sky(handoff - 0.001), after = sky(handoff + 0.001);
  assert.ok(before.sunDir.dot(after.sunDir) < 0);
  assert.ok(Math.max(before.sunIntensity, after.sunIntensity) < 1e-3);
  assert.ok(Math.abs(before.horizon.r - after.horizon.r) < 0.002);
  assert.ok(before.keyDir.dot(after.keyDir) > .999 && before.skyKey > .9);
  assert.ok(sky(5.5, 'rain').skyKey < sky(5.5).skyKey);
  assert.equal(day.skyKey, 0);
  assert.equal(night.skyKey, 0);
});

test('one non-pickable contact draw follows floors and visible supports without drawing floating shadows', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), avatar = new THREE.Group();
  let dirty;
  const runtime = { nodes: new Map(), onNodeMutated(fn) { dirty = fn; return () => { dirty = null; }; } };
  function box(id, size, y) {
    const content = modules.get('box').build({ size }, { THREE });
    const group = new THREE.Group();
    group.add(content);
    group.position.y = y;
    scene.add(group);
    runtime.nodes.set(id, { group, content, json: { kind: 'box', params: { size } } });
    group.updateMatrixWorld(true);
    return group;
  }
  box('tiles', [9,.05,9], 0);
  const post = box('post', [.14,.6,.6], .05);
  const contacts = createContactShadows(scene, runtime, () => 0);
  const mesh = scene.getObjectByName('contact shade');
  const matrix = new THREE.Matrix4();
  avatar.position.x = 2;
  contacts.update(camera, avatar);
  assert.equal(mesh.count, 2);
  mesh.getMatrixAt(0, matrix);
  assert.ok(Math.abs(matrix.elements[13] - .053) < .0001);
  assert.equal(mesh.castShadow, false);
  assert.deepEqual(new THREE.Raycaster().intersectObject(mesh), []);
  post.position.y = .9;
  dirty();
  avatar.visible = false;
  contacts.update(camera, avatar);
  assert.equal(mesh.visible, false);
  avatar.visible = true;
  camera.position.z = 24;
  contacts.update(camera, avatar);
  assert.equal(mesh.count, 0);
  contacts.dispose();
  assert.equal(dirty, null);
  assert.equal(scene.getObjectByName('contact shade'), undefined);
});

test('the template surround is unpickable, bounded in cost and removed for authored ground or terrain', () => {
  const scene = new THREE.Scene();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40),
    enhanceMaterialWithWeather(new THREE.MeshStandardMaterial()));
  const json = {kind:'ground', params:{}, overrides:{}};
  const nodes = new Map([['n_ground', {json, content:floor}]]);
  const initial = floor.material.colorNode;
  const lot = syncLotSurface(scene, nodes);
  const ring = scene.getObjectByName('lot-surround');
  assert.equal(ring.material, floor.material);
  assert.equal(ring.geometry.index.count, 8 * 3);
  assert.equal(floor.geometry.parameters.width, 40);
  const ray = new THREE.Raycaster(new THREE.Vector3(32, 2, 0), new THREE.Vector3(0, -1, 0));
  assert.deepEqual(ray.intersectObject(ring), []);
  assert.equal(syncLotSurface(scene, nodes, lot), lot);
  assert.equal(scene.children.length, 1);
  nodes.set('land', {json:{kind:'terrain'}});
  assert.equal(syncLotSurface(scene, nodes, lot), null);
  assert.equal(scene.children.length, 0);
  assert.equal(floor.material.colorNode, initial);
  nodes.delete('land');
  for (const extra of [{params:{size:23}}, {overrides:{visible:false}}, {transform:{p:[0,1,0]}}, {meta:{workId:'main'}}]) {
    nodes.get('n_ground').json = {...json, ...extra};
    assert.equal(syncLotSurface(scene, nodes), null);
  }
});

test('the actual cloned sign material follows night light and honours explicit emission', () => {
  const sign = modules.get('sign').build({style:'neon',emissive:true}, {THREE});
  const face = sign.getObjectByName('sign-board');
  const old = WEATHER_UNIFORMS.uNightFactor.value;
  try {
    assert.equal(sign.userData.noHalo, true);
    face.material = face.material.clone();
    WEATHER_UNIFORMS.uNightFactor.value = 0;
    sign.userData.tick();
    const day = face.material.emissiveIntensity;
    WEATHER_UNIFORMS.uNightFactor.value = 1;
    sign.userData.tick();
    assert.ok(face.material.emissiveIntensity > day && face.material.emissiveIntensity < 1);
    face.material.userData.emitOverride = true;
    face.material.emissiveIntensity = 1.75;
    sign.userData.tick();
    assert.equal(face.material.emissiveIntensity, 1.75);
  } finally { WEATHER_UNIFORMS.uNightFactor.value = old; }
});

test('tide and weather change water shading without rebuilding either mesh or the bed', async () => {
  const env = {cityTime:{tideM:0.35}, lastAtmo:computeAtmosphere({time:12})};
  const params = {resolution:64, trees:0, rocks:0, sea:0.5, heightScale:30};
  const root = await terrainModule.build(params, {THREE, env});
  const state = root.userData.terrainState;
  const {water, waterUniforms, terrainUniforms} = state;
  const geo = water.geometry;
  const bed = geo.getAttribute('aBedY');
  assert.equal(bed.count, geo.getAttribute('position').count);
  root.userData.tick(0.1);
  const high = water.position.y, energy = waterUniforms.uSunEnergy.value;
  env.cityTime.tideM = -0.35;
  env.lastAtmo = computeAtmosphere({time:12, weather:'rain'});
  root.userData.tick(0.1);
  assert.ok(Math.abs(high - water.position.y - 0.70) < 1e-6);
  assert.equal(water.position.y, terrainUniforms.uSeaY.value);
  assert.equal(water.position.y, waterUniforms.uSeaY.value);
  assert.ok(waterUniforms.uSunEnergy.value < energy);
  terrainModule.update(root, params, {THREE, env, quality:{waterDetail:'low'}});
  assert.equal(water.geometry, geo);
  assert.equal(geo.getAttribute('aBedY'), bed);
  assert.ok(water.material.emissiveNode);
});

test('terrain quality changes release the discarded material’s tiled normal texture', async () => {
  const params = {resolution:64, trees:0, rocks:0};
  const root = await terrainModule.build(params, {THREE});
  const {ground} = root.userData.terrainState;
  for (const terrainDetail of ['high', 'medium']) {
    terrainModule.update(root, params, {THREE, quality:{terrainDetail}});
    const map = ground.material.normalMap;
    let released = 0;
    map.addEventListener('dispose', () => released++);
    terrainModule.update(root, params, {THREE, quality:{terrainDetail:'low'}});
    assert.equal(ground.material.normalMap, null);
    assert.equal(released, 1);
  }
});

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
  assert.equal(first.castShadow, true);
  assert.notEqual(enabled()[0], first);
  const plain = enabled()[0];
  pool.update(runtime, new THREE.Vector3(3, 1, 0), preset);
  assert.equal(shadow(), first);
  assert.equal(plain.castShadow, false);
  assert.equal(enabled().length, 2);
  pool.dispose();
  assert.equal(lamp.visible, true);
  assert.equal(lamp.userData.poolActive, undefined);
});

test('switching quality detaches previous shadow graphs and keeps one directional light and target', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const renderer = { backend: { isWebGPUBackend: true } };
  const pipeline = createRenderPipeline(renderer, scene, camera, { postFx: false });
  let sun = new THREE.DirectionalLight(0xffccdd, 1.73);
  sun.castShadow = true;
  const target = sun.target;
  scene.add(sun, target);
  for (const csmCascades of [3, 0, 3, 2, 3, 0, 3]) {
    const previous = sun;
    const preset = { csmCascades, shadowSize: [1024, 0, 1536, 2048][csmCascades] };
    const world = { sceneRadius: 90 };
    sun = pipeline.configureShadows(sun, preset, world);
    assert.equal(previous.parent, null);
    assert.equal(scene.children.filter(o => o.isDirectionalLight).length, 1);
    assert.equal(sun.target, target);
    assert.equal(sun.intensity, 1.73);
    assert.equal(sun.shadow.mapSize.width, preset.shadowSize);
    assert.equal(sun.shadow.shadowNode?.cascades || 0, csmCascades);
    assert.equal(pipeline.configureShadows(sun, preset, world), sun);
  }
  pipeline.dispose();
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
