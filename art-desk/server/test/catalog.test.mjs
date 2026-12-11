import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'art-desk-catalog-'));
process.env.ART_DESK_STATE = path.join(temp, 'state');
after(() => fs.rm(temp, { recursive: true, force: true }));

const { desk, stateDir } = await import('../lib/common.mjs');
const { measureGltf } = await import('../lib/gltf-bounds.mjs');
const { readCatalog, searchCatalog } = await import('../lib/solver.mjs');
const { buildCatalog } = await import('../../tools/catalog-build.mjs');
const assets = path.join(desk, 'assets');

test('目录覆盖全部 CC0 资产包和需署名的小东京', async () => {
  const catalog = await readCatalog();
  assert.deepEqual(await buildCatalog(), catalog);
  const ids = new Set(catalog.items.map(({ id }) => id));
  assert.equal(ids.size, catalog.items.length);
  assert.equal(ids.size, 455);
  const cc0Packs = [
    ['kaykit-furniture', 53, 'Kay Lousberg', '.gltf'],
    ['kaykit-restaurant', 144, 'Kay Lousberg', '.gltf'],
    ['kaykit-city', 41, 'Kay Lousberg', '.gltf'],
    ['kaykit-characters', 3, 'Kay Lousberg', '.glb'],
    ['kenney-nature', 213, 'Kenney', '.glb'],
  ];
  for (const [pack, count, author, ext] of cc0Packs) {
    const dir = path.join(assets, pack);
    const files = (await fs.readdir(dir)).filter((file) => file.endsWith(ext)).sort();
    const items = catalog.items.filter((item) => item.pack === pack);
    assert.equal(items.length, count, pack);
    assert.deepEqual(items.map(({ src }) => src), files.map((file) => `art-desk/assets/${pack}/${file}`));
    const licenseTxt = await fs.readFile(path.join(dir, 'LICENSE.txt'), 'utf8');
    assert.match(licenseTxt, /CC0|Creative Commons Zero|publicdomain\/zero/i, pack);
    for (const item of items) {
      assert.equal(item.license, 'CC0');
      assert.equal(item.author, author);
      assert.equal(item.creditRequired, false);
      assert.notEqual(item.cat, 'unlabeled', item.id);
      assert.ok(item.alias.some((alias) => /\p{Script=Han}/u.test(alias)), item.id);
      assert.ok(item.alias.some((alias) => /^[a-z]/i.test(alias)), item.id);
      assert.ok(item.tags.length && item.variantGroup && item.placeOn.length, item.id);
      assert.equal(typeof item.wallHug, 'boolean');
      assert.ok(item.size.every((value) => Number.isFinite(value) && value >= 0), item.id);
      assert.equal(item.min[1], 0);
    }
  }
  const tokyo = catalog.items.find(({ id }) => id === 'showcase/littlest-tokyo');
  assert.equal(tokyo.src, 'art-desk/assets/showcase/littlest-tokyo.glb');
  assert.equal(tokyo.license, 'CC BY');
  assert.equal(tokyo.author, 'Glen Fox');
  assert.equal(tokyo.creditRequired, true);
  assert.ok(tokyo.size.every((value) => value > 0));
  assert.deepEqual(tokyo.surfaces, []);
  for (const pack of ['kaykit-furniture', 'kaykit-restaurant', 'kaykit-city', 'kaykit-characters', 'kenney-nature', 'showcase']) {
    const manifest = JSON.parse(await fs.readFile(path.join(assets, pack, 'pack.json'), 'utf8'));
    assert.equal(manifest.applyUnitScale, false);
  }
});

test('中英检索、变体组、摆放和灯位由文件名语义决定', async () => {
  const catalog = await readCatalog();
  for (const [word, cat] of [
    ['table', 'table'], ['桌子', 'table'], ['chair', 'chair'], ['椅子', 'chair'], ['lamp', 'light'],
    ['松树', 'tree'], ['pine', 'tree'], ['帐篷', 'building'], ['tent', 'building'],
    ['篝火', 'light'], ['campfire', 'light'], ['路灯', 'light'], ['streetlight', 'light'],
    ['骑士', 'character'], ['knight', 'character'], ['汽车', 'vehicle'],
  ]) {
    assert.ok(searchCatalog(catalog, word, { cat }).length, word);
  }
  const items = new Map(catalog.items.map((item) => [item.id, item]));
  for (const variant of ['chair_A', 'chair_B', 'chair_B_wood']) {
    assert.equal(items.get(`kaykit-furniture/${variant}`).variantGroup, 'chair');
  }
  for (const [name, placement] of [['lamp_standing', 'floor'], ['lamp_table', 'surface']]) {
    const lamp = items.get(`kaykit-furniture/${name}`);
    assert.deepEqual(lamp.placeOn, [placement]);
    assert.deepEqual(lamp.lightSocket, [0, lamp.max[1], 0]);
  }
  for (const lightId of ['kaykit-city/streetlight', 'kenney-nature/campfire_stones']) {
    const light = items.get(lightId);
    assert.equal(light.cat, 'light');
    assert.deepEqual(light.lightSocket, [0, light.max[1], 0]);
  }
  assert.equal(items.get('kaykit-furniture/cabinet_small').wallHug, true);
  assert.equal(items.get('kaykit-furniture/table_small').lightSocket, undefined);
});

function triangle() {
  const points = [0, 0, 0, 0, 0, 1, 1, 0, 0];
  const bin = Buffer.alloc(points.length * 4);
  points.forEach((value, index) => bin.writeFloatLE(value, index * 4));
  const gltf = {
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0, 1] }],
    bufferViews: [{ buffer: 0, byteLength: bin.length }],
    buffers: [{ byteLength: bin.length }],
  };
  return { gltf, bin };
}

function glb(gltf, bin) {
  const json = Buffer.from(JSON.stringify(gltf));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(padded);
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.length + padded.length + 8 + bin.length, 8);
  header.writeUInt32LE(padded.length, 12);
  header.write('JSON', 16);
  const chunk = Buffer.alloc(8);
  chunk.writeUInt32LE(bin.length, 0);
  chunk.writeUInt32LE(0x004E4942, 4);
  return Buffer.concat([header, padded, chunk, bin]);
}

test('GLB 从 BIN 计算顶面，缺少位置或索引视图时仍返回包围盒', async () => {
  const file = path.join(temp, 'triangle.glb');
  const { gltf, bin } = triangle();
  await fs.writeFile(file, glb(gltf, bin));
  const { min, max, surfaces } = await measureGltf(file, { surfaces: true });
  assert.deepEqual(min, [0, 0, 0]);
  assert.deepEqual(max, [1, 0, 1]);
  assert.equal(surfaces.length, 1);
  const primitive = gltf.meshes[0].primitives[0];
  primitive.indices = gltf.accessors.length;
  gltf.accessors.push({ componentType: 5123, count: 3, type: 'SCALAR' });
  await fs.writeFile(file, glb(gltf, bin));
  assert.deepEqual(await measureGltf(file, { surfaces: true }), { min, max, surfaces: [] });
  delete primitive.indices;
  delete gltf.accessors[0].bufferView;
  await fs.writeFile(file, glb(gltf, bin));
  assert.deepEqual(await measureGltf(file, { surfaces: true }), { min, max, surfaces: [] });
});

test('自定义包按 globs 入库并校验许可和作者', async () => {
  const root = path.join(temp, 'manifest-assets');
  const dir = path.join(root, 'custom');
  await fs.mkdir(dir, { recursive: true });
  const manifest = path.join(dir, 'pack.json');
  const pack = {
    id: 'fixtures', name: 'Fixtures', license: 'CC0', author: 'Fixture Author',
    creditRequired: false, unitScale: 3, applyUnitScale: false, scaleOverrides: { slab: 2 },
    globs: ['*.glb'],
  };
  const { gltf, bin } = triangle();
  await fs.writeFile(path.join(dir, 'slab.glb'), glb(gltf, bin));
  await fs.writeFile(path.join(dir, 'excluded.gltf'), 'not a model', 'utf8');
  for (const [override, error] of [
    [{ license: undefined }, /invalid license/],
    [{ license: 'unknown' }, /invalid license/],
    [{ author: ' ' }, /missing author/],
    [{ license: 'CC BY' }, /creditRequired/],
  ]) {
    await fs.writeFile(manifest, JSON.stringify({ ...pack, ...override }), 'utf8');
    await assert.rejects(buildCatalog(root), error);
  }
  await fs.writeFile(manifest, JSON.stringify(pack), 'utf8');
  const { items } = await buildCatalog(root);
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.id, 'fixtures/slab');
  assert.equal(item.src, 'art-desk/assets/custom/slab.glb');
  assert.equal(item.cat, 'unlabeled');
  assert.deepEqual(item.size, [1, 0, 1]);
});

test('缓存命中时复用几何，标签独立更新，外部 BIN 变化使缓存失效', async () => {
  const root = path.join(temp, 'cache-assets');
  const dir = path.join(root, 'kaykit-fixture');
  await fs.mkdir(dir, { recursive: true });
  const { gltf, bin } = triangle();
  gltf.buffers[0].uri = 'triangle.bin';
  gltf.accessors[0].max[1] = 1;
  const binPath = path.join(dir, 'triangle.bin');
  await fs.writeFile(binPath, bin);
  await fs.writeFile(path.join(dir, 'candle_A.gltf'), JSON.stringify(gltf), 'utf8');
  await fs.writeFile(path.join(dir, 'lantern_B.gltf'), JSON.stringify(gltf), 'utf8');
  const first = await buildCatalog(root);
  assert.ok(first.items.every((item) => item.cat === 'light' && item.lightSocket.length === 3));
  assert.equal(first.items[0].surfaces.length, 1);
  const cache = path.join(stateDir, 'catalog-cache.json');
  const fixed = new Date('2020-01-01T00:00:00Z');
  await fs.utimes(cache, fixed, fixed);
  assert.deepEqual(await buildCatalog(root), first);
  assert.equal((await fs.stat(cache)).mtimeMs, +fixed);
  assert.deepEqual(await fs.readdir(root), ['kaykit-fixture']);

  await fs.writeFile(path.join(root, 'catalog-labels.json'), JSON.stringify({
    'kaykit-fixture/candle_A': { cat: 'decor', lightSocket: [1, 2, 3], variantGroup: 'custom', size: [99, 99, 99] },
  }), 'utf8');
  const { items: [labeled] } = await buildCatalog(root);
  assert.equal(labeled.cat, 'decor');
  assert.equal(labeled.variantGroup, 'custom');
  assert.deepEqual(labeled.lightSocket, [1, 2, 3]);
  assert.deepEqual(labeled.size, first.items[0].size);
  assert.equal((await fs.stat(cache)).mtimeMs, +fixed);

  bin.writeFloatLE(1, 4);
  await fs.writeFile(binPath, bin);
  const { items: [remeasured] } = await buildCatalog(root);
  assert.deepEqual(remeasured.surfaces, []);
  assert.notEqual((await fs.stat(cache)).mtimeMs, +fixed);
});
