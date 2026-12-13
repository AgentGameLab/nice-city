import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import * as nodeModule from 'node:module';
import { test } from 'node:test';

const desk = new URL('../../', import.meta.url);
const build = new URL('vendor/three/build/', desk);

test('WGSL shadow comparison uses level zero for every argument layout', async () => {
  const moduleURL = new URL('three.webgpu.js', build);
  const { WebGPUBackend } = await import(moduleURL.href);
  const builder = new WebGPUBackend().createNodeBuilder(null, {});
  const depth2D = { isDepthTexture: true };
  const depthArray = { isDepthTexture: true, isArrayTexture: true };
  const offset = 'vec2<i32>(1, -1)';
  const cases = [
    [depth2D, null, null, 'uv, reference'],
    [depth2D, null, offset, `uv, reference, ${offset}`],
    [depthArray, 'layer', null, 'uv, layer, reference'],
    [depthArray, 'layer', offset, `uv, layer, reference, ${offset}`],
  ];
  for (const [texture, layer, texelOffset, args] of cases) {
    assert.equal(
      builder.generateTextureCompare(texture, 'shadowMap', 'uv', 'reference', layer, texelOffset, 'fragment'),
      `textureSampleCompareLevel( shadowMap, shadowMap_sampler, ${args} )`,
    );
  }
  assert.doesNotMatch(await readFile(moduleURL, 'utf8'), /\btextureSampleCompare\s*\(/);
});

test('a reflection and the main view resize their framebuffer textures independently', async () => {
  const { TSL } = await import(new URL('three.webgpu.js', build));
  const node = TSL.viewportMipTexture();
  const view = {}, reflection = {};
  const full = node.getTextureForReference(view);
  const mirror = node.getTextureForReference(reflection);
  Object.assign(full.image, { width: 2730, height: 1536 });
  Object.assign(mirror.image, { width: 1310, height: 737 });
  assert.notEqual(full.source, mirror.source);
  assert.equal(node.getTextureForReference(view), full);
  assert.equal(node.getTextureForReference(reflection), mirror);
  assert.deepEqual([full.image.width, full.image.height], [2730, 1536]);
  assert.deepEqual([mirror.image.width, mirror.image.height], [1310, 737]);
});

test('versioned import map resolves Three.js, TSL and add-ons to one WebGPU instance', async () => {
  const html = await readFile(new URL('index.html', desk), 'utf8');
  const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  assert.equal(imports.three, imports['three/webgpu']);
  const webgpuURL = new URL(imports.three, desk);
  const tslURL = new URL(imports['three/tsl'], desk);
  const version = webgpuURL.searchParams.get('v');
  assert.ok(version, 'WebGPU must have a cache version');
  assert.equal(webgpuURL.href, new URL(`three.webgpu.js?v=${version}`, build).href);
  assert.equal(tslURL.href, new URL(`three.tsl.js?v=${version}`, build).href);

  const addons = new URL(imports['three/addons/'], desk);
  for (const name of await readdir(addons, { recursive: true })) {
    if (!name.endsWith('.js')) continue;
    const source = await readFile(new URL(name.replaceAll('\\', '/'), addons), 'utf8');
    assert.doesNotMatch(source, /['"](?:\.{1,2}\/)+build\/three\.[^'"]+['"]/, name);
  }

  if (typeof nodeModule.registerHooks !== 'function') return;
  const hooks = nodeModule.registerHooks({
    resolve(specifier, context, next) {
      const target = imports[specifier] ?? (specifier.startsWith('three/addons/')
        ? imports['three/addons/'] + specifier.slice('three/addons/'.length)
        : undefined);
      return next(target ? new URL(target, desk).href : specifier, context);
    },
  });
  try {
    const three = await import('three');
    assert.equal(await import('three/webgpu'), three);
    assert.equal((await import('three/tsl')).Fn, three.TSL.Fn);
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    assert.equal(Object.getPrototypeOf(OrbitControls), three.Controls);
  } finally {
    hooks.deregister();
  }
});

test('alternating foliage and opaque shadows reuse only unchanged draw keys', async t => {
  const T = await import(new URL('three.webgpu.js', build));
  const renderer = new T.WebGPURenderer({ canvas: { style: {}, width: 16, height: 16 } });
  // Run Three's real draw selection and cache, without a device or an animation loop.
  renderer.backend.init = async () => {};
  const old = globalThis.self;
  globalThis.self = { requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
  try { await renderer.init(); }
  finally { if (old === undefined) delete globalThis.self; else globalThis.self = old; }
  t.after(() => renderer._objects.dispose());
  const light = new T.DirectionalLight(), scene = new T.Scene();
  const pass = new T.ShadowNode(light).getShadowMaterial();
  const context = { id: 1 }, lights = {};
  const rigid = new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial());
  const leaf = new T.Mesh(new T.PlaneGeometry(), new T.MeshStandardNodeMaterial());
  leaf.material.alphaTest = .31;
  leaf.material.map = new T.Texture();
  leaf.material.positionNode = T.TSL.positionLocal.add(T.TSL.vec3(.01,0,0));
  let draw, position, checks = 0;
  const key = pass.customProgramCacheKey;
  pass.customProgramCacheKey = function () { checks++; return key.call(this); };
  scene.overrideMaterial = pass;
  renderer._handleObjectFunction = (object, material, scene, camera, lightsNode, group, clip, id) => {
    position = material.positionNode;
    draw = renderer._objects.get(object, material, scene, camera, lightsNode, context, clip, id);
    draw._bindings = []; // No GPU bindings to release in this device-free test.
  };
  function render(o, clip = null) {
    renderer.renderObject(o, scene, light.shadow.camera, o.geometry, o.material, null, lights, clip);
    assert.equal(pass.alphaTest, o.material.alphaTest);
    return draw;
  }
  // No leaf has used this light. Alternating equivalent opaque materials
  // must keep the existing draw, as in the unmodified renderer.
  const initial = render(rigid);
  const plain = rigid.material, alternate = plain.clone();
  for (let i = 0; i < 10; i++) {
    rigid.material = i % 2 ? plain : alternate;
    assert.equal(render(rigid), initial);
  }
  for (let i=0;i<4;i++) { render(leaf); render(rigid); }
  const warmed = checks, version = pass.version;
  assert.ok(warmed > 0);
  for (let i=0;i<8;i++) { render(leaf); render(rigid); }
  assert.equal(pass.version, version + 16);
  assert.equal(checks, warmed, 'stable casters were rehashed');

  const refresh = (change, clip = null) => {
    render(rigid);
    const before = checks;
    change();
    const next = render(leaf, clip);
    assert.ok(checks > before, 'a changed shadow reused a stale key');
    return next;
  };
  refresh(() => { leaf.material.side = T.DoubleSide; });
  refresh(() => { leaf.material.needsUpdate = true; });
  refresh(() => { leaf.material.positionNode = T.TSL.positionLocal; leaf.material.needsUpdate = true; });
  assert.equal(position, T.TSL.positionLocal);
  refresh(() => { pass.needsUpdate = true; });
  refresh(() => {}, { cacheKey: 'section' });
  const orig = leaf.material;
  const replacement = orig.clone();
  replacement.alphaTest = orig.alphaTest;
  replacement.version = orig.version;
  replacement.map = new T.Texture();
  const next = refresh(() => { leaf.material = replacement; });
  assert.equal(next._sourceMaterial, replacement);
  orig.dispose();
  assert.equal(render(leaf), next);
  const plane = leaf.geometry;
  const swapped = refresh(() => { leaf.geometry = plane.clone(); });
  assert.notEqual(swapped, next);
  plane.dispose();
  assert.equal(render(leaf), swapped);
  const original = leaf.material;
  leaf.material = [original, rigid.material];
  for (let i = 0; i < 3; i++) {
    render(rigid);
    const before = checks;
    renderer.renderObject(leaf, scene, light.shadow.camera, leaf.geometry, original, { materialIndex: 0 }, lights);
    assert.ok(checks > before, 'material groups must use the full key');
  }
  leaf.material = original;
  original.alphaMap = new T.Texture();
  for (let i = 0; i < 3; i++) refresh(() => {});
  original.alphaMap = null;
  leaf.onBeforeShadow = () => {};
  for (let i=0;i<3;i++) refresh(() => {});
});

test('plain opaque casters keep the shadow black node and skip per-material shadow colour', async t => {
  if (typeof nodeModule.registerHooks !== 'function') return t.skip('module hooks unavailable');
  const html = await readFile(new URL('index.html', desk), 'utf8');
  const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  const hooks = nodeModule.registerHooks({
    resolve(specifier, context, next) {
      const target = imports[specifier];
      return next(target ? new URL(target, desk).href : specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const T = await import('three/webgpu');
  const { Fn, materialColor, positionLocal, float, vec3 } = await import('three/tsl');
  const { enhanceMaterialWithWeather } = await import(new URL('src/render/weather-uniforms.js', desk).href);

  const renderer = new T.WebGPURenderer({ canvas: { style: {}, width: 16, height: 16 } });
  renderer.backend.init = async () => {};
  const old = globalThis.self;
  globalThis.self = { requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
  try { await renderer.init(); }
  finally { if (old === undefined) delete globalThis.self; else globalThis.self = old; }
  t.after(() => renderer._objects.dispose());

  const light = new T.DirectionalLight(), scene = new T.Scene();
  const pass = new T.ShadowNode(light).getShadowMaterial();
  const black = pass.colorNode;
  scene.overrideMaterial = pass;
  const context = { id: 2 }, lights = {};
  let seen, nodeCalls = 0;
  const getShadowNodes = renderer._getShadowNodes;
  renderer._getShadowNodes = function (m) { nodeCalls++; return getShadowNodes.call(this, m); };
  renderer._handleObjectFunction = (object, material, sc, camera, lightsNode, group, clip, id) => {
    const draw = renderer._objects.get(object, material, sc, camera, lightsNode, context, clip, id);
    draw._bindings = []; // No GPU bindings to release in this device-free test.
    seen = { color: material.colorNode, position: material.positionNode, side: material.side,
      key: draw.getMaterialCacheKey(), draw };
  };
  const render = (o, material = o.material, group = null) => {
    const before = nodeCalls;
    renderer.renderObject(o, scene, light.shadow.camera, o.geometry, material, group, lights);
    assert.equal(pass.colorNode, black, 'the shadow pass colour must be restored');
    assert.equal(pass.positionNode, null);
    return { ...seen, full: nodeCalls > before };
  };
  const mapped = () => { const m = new T.MeshStandardMaterial(); m.map = new T.Texture(); return m; };
  const weather = () => enhanceMaterialWithWeather(mapped());
  const mesh = (m, g = new T.BoxGeometry()) => new T.Mesh(g, m);

  // Positive: a plain map and the identical weather graph share one shadow program.
  const w1 = mesh(weather());
  assert.equal(w1.material.colorNode, w1.material.constructor.opaqueShadowColorNode);
  const keys = new Set();
  for (const o of [mesh(mapped()), mesh(mapped()), w1, mesh(weather()), mesh(new T.MeshStandardMaterial())]) {
    const r = render(o);
    assert.equal(r.full, false, 'an eligible caster built shadow nodes');
    assert.equal(r.color, black);
    assert.equal(r.side, T.BackSide, 'a front-face caster still renders back faces');
    keys.add(r.key);
  }
  assert.equal(keys.size, 1, 'eligible casters must share one shadow program key');
  w1.material.shadowSide = T.DoubleSide;
  assert.equal(render(w1).side, T.DoubleSide);
  w1.material.shadowSide = null;

  // Negative: every source of discard, alpha, motion, blending or hooks keeps the full path.
  const custom = Fn(() => materialColor.rgb.mul(.5))();
  const negatives = {
    alphaTest: o => { o.material.alphaTest = .4; },
    alphaTestNode: o => { o.material.alphaTestNode = float(.4); },
    opacityNode: o => { o.material.opacityNode = float(.8); },
    clipping: o => { o.material.clippingPlanes = [new T.Plane()]; },
    afterRender: o => { o.onAfterRender = () => {}; },
    alphaMap: o => { o.material.alphaMap = new T.Texture(); },
    alphaHash: o => { o.material.alphaHash = true; },
    transparent: o => { o.material.transparent = true; },
    transmission: o => { o.material.transmission = .5; },
    displacement: o => { o.material.displacementMap = new T.Texture(); },
    customColor: o => { o.material.colorNode = custom; },
    lookalikeWeather: o => {
      const m = new T.MeshStandardNodeMaterial();
      m.map = o.material.map;
      m.colorNode = weather().colorNode; // Same expression, but the class does not vouch for it.
      m.userData = { weatherEnhanced: true };
      o.material = m;
    },
    mask: o => { o.material.maskNode = float(1).greaterThan(.5); },
    maskShadow: o => { o.material.maskShadowNode = float(1).greaterThan(.5); },
    depth: o => { o.material.depthNode = float(.5); },
    position: o => { o.material.positionNode = positionLocal.add(vec3(0, .1, 0)); },
    castPosition: o => { o.material.castShadowPositionNode = positionLocal; },
    videoMap: o => { o.material.map = Object.assign(new T.Texture(), { isVideoTexture: true }); },
    renderTargetMap: o => { o.material.map = new T.RenderTarget(4, 4).texture; },
    morph: o => { o.geometry.morphAttributes.position = [o.geometry.attributes.position.clone()]; },
    count: o => { o.count = 2; },
    beforeShadow: o => { o.onBeforeShadow = () => {}; },
    beforeRender: o => { o.onBeforeRender = () => {}; },
  };
  for (const [name, change] of Object.entries(negatives)) {
    for (const make of [mapped, weather]) {
      const o = mesh(make());
      change(o);
      assert.equal(render(o).full, true, `${name} must keep the full shadow path`);
    }
  }
  const lookalike = mesh(weather());
  negatives.lookalikeWeather(lookalike);
  assert.notEqual(render(lookalike).color, black);
  assert.equal(render(new T.InstancedMesh(new T.BoxGeometry(), weather(), 2)).full, true, 'instanced');
  assert.equal(render(new T.SkinnedMesh(new T.BoxGeometry(), weather())).full, true, 'skinned');
  const multi = mesh([weather(), mapped()]);
  assert.equal(render(multi, multi.material[0], { start: 0, count: 6, materialIndex: 0 }).full, true, 'groups');
  const caster = mesh(weather());
  const before = render(caster);
  assert.equal(render(caster).draw, before.draw);
  renderer.shadowMap.transmitted = true;
  const transmitted = render(caster);
  assert.equal(transmitted.full, true, 'transmitted shadows keep the full path');
  assert.notEqual(transmitted.draw, before.draw);
  assert.equal(render(caster).draw, transmitted.draw);
  renderer.shadowMap.transmitted = false;
  const after = render(caster);
  assert.notEqual(after.draw, transmitted.draw);
  assert.equal(after.key, before.key);

  // Runtime switches follow the current state on the very next shadow draw.
  const live = mesh(weather());
  const weatherColor = live.material.colorNode;
  assert.equal(render(live).full, false);
  live.material.alphaTest = .5;
  const cut = render(live);
  assert.equal(cut.full, true);
  assert.notEqual(cut.color, black);
  live.material.alphaTest = 0;
  assert.equal(render(live).full, false);
  live.material.colorNode = custom;
  live.material.needsUpdate = true;
  assert.equal(render(live).full, true);
  live.material.colorNode = weatherColor;
  live.material.needsUpdate = true;
  assert.equal(render(live).color, black);
  live.material.positionNode = positionLocal;
  assert.equal(render(live).position, positionLocal);
  live.material.positionNode = null;
  live.material = mapped();
  assert.equal(render(live).full, false);
  live.material.transparent = true;
  assert.equal(render(live).full, true);
});
