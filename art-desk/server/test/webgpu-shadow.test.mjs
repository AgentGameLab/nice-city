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
