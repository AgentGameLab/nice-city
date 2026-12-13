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
