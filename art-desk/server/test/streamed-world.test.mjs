import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import { compilePublicScene } from '../lib/public-scene.mjs';
import { worldToChunk } from '../lib/spatial.mjs';
import { loadWorldDelta, loadWorldScene, loadWorldWindow } from '../../src/ugc/world-scene.js';

const world = { slug: 'stream-test', name: 'Test', visibility: 'open', publishedRev: 2 };
const root = '/api/v4/public/world/stream-test/';
const lotUrl = '/art-desk/bases/lot.json';
const lot = await readFile(new URL('../../bases/lot.json', import.meta.url));
const view = { x: 0, z: 0, radius: 0 };
const projection = {
  validId: id => typeof id === 'string', position: node => node.transform.p, workMeta: () => ({}),
  text: String, i18n: () => undefined, onOverflow: () => Error('Overflow'),
};
const box = (id, x, z = 0, parent = null) =>
  ({ id, kind: 'box', name: id, parent, transform: { p: [x, 0, z] }, params: { size: [1, 1, 1] } });
const ids = scene => scene.nodes.map(node => node.id).sort();
const hashOf = data => createHash('sha256').update(data).digest('hex');

function fixture(nodes, rev = 2) {
  const chunks = new Map();
  for (const node of nodes) {
    const [x, , z] = node.transform.p;
    const { chunkId } = worldToChunk(x, z);
    if (!chunks.has(chunkId)) chunks.set(chunkId, []);
    chunks.get(chunkId).push(node);
  }
  const { index, blocks } = compilePublicScene({ ...world, publishedRev: rev }, chunks, null, projection);
  const manifest = JSON.parse(index.buffer);
  const reads = [];
  const request = async (url, options) => {
    assert.equal(options.credentials, 'omit');
    if (url === lotUrl) return new Response(lot);
    if (url === root + `render-${rev}.json`) return Response.json(manifest);
    assert.ok(url.startsWith(root + 'block-'), url);
    const hash = url.slice((root + 'block-').length, -5);
    const { buffer } = blocks.get(hash);
    reads.push(JSON.parse(buffer).chunkId);
    return new Response(buffer, { headers: { etag: '"' + hash + '"' } });
  };
  return { manifest, blocks, reads, request };
}

test('window · cross-chunk families, all pages, global surface, negative edges, unload and backtrack', async () => {
  const nodes = [box('far', 320), box('child', 192, 0, 'parent'), box('parent', -0.1),
    box('leaf', 64, 0, 'child'), { ...box('n_ground', -320), kind: 'ground' },
    ...Array.from({ length: 513 }, (_, i) => box('page_' + i, 0))];
  const { manifest, request, reads } = fixture(nodes);
  assert.equal(manifest.chunks.filter(c => c.chunkId === 'c_0_0').length, 2);
  assert.deepEqual(manifest.window, { chunkSize: 64, global: ['c_-5_0'], groups: [['c_-1_0', 'c_1_0', 'c_3_0']] });
  const first = await loadWorldWindow(world, { ...view, x: -0.1 }, request);
  assert.equal(first.mode, 'full');
  assert.equal(first.partial, true);
  assert.deepEqual(reads, ['c_-1_0', 'c_1_0', 'c_3_0', 'c_-5_0']);
  assert.deepEqual(ids(first.scene), ['child', 'leaf', 'n_ground', 'parent']);
  const next = await loadWorldWindow(world, { ...view, prevScene: first.scene }, request);
  assert.deepEqual(reads.slice(4), ['c_0_0', 'c_0_0']);
  assert.equal(next.mode, 'delta');
  assert.equal(next.upsertNodes.length, 513);
  assert.deepEqual(next.removeIds.sort(), ['child', 'leaf', 'parent']);
  assert.equal(next.scene.nodes.length, 514);
  const offline = () => assert.fail('cached window must not use network');
  const back = await loadWorldWindow(world, { ...view, x: 64, prevScene: next.scene }, offline);
  assert.deepEqual(back.scene.nodes, first.scene.nodes);
  assert.equal(back.removeIds.length, 513);
  assert.equal((await loadWorldWindow(world, { ...view, x: 120, prevScene: back.scene }, offline)).mode, 'noop');
  const full = await loadWorldDelta(world, false, { sinceRev: 2, prevScene: back.scene }, request);
  assert.equal(full.scene.nodes.length, nodes.length);
  assert.deepEqual(reads.slice(6), ['c_5_0']);
  assert.deepEqual(full.scene, await loadWorldScene(world, false, request));
});

test('window · absent guarantee loads the complete scene; orphaned or cyclic graphs never apply', async () => {
  const f = fixture([box('child', 0, 0, 'parent'), box('parent', 256)]);
  delete f.manifest.window;
  const all = await loadWorldWindow(world, view, f.request);
  assert.equal(all.partial, false);
  assert.deepEqual(ids(all.scene), ['child', 'n_ground', 'parent']);
  f.manifest.window = { chunkSize: 64, global: [], groups: [] };
  f.reads.length = 0;
  const recovered = await loadWorldWindow(world, view, f.request);
  assert.deepEqual(recovered.scene, all.scene);
  assert.deepEqual(f.reads, ['c_0_0', 'c_4_0']);
  const moved = await loadWorldWindow(world, { ...view, x: 256, prevScene: recovered.scene }, f.request);
  assert.equal(moved.partial, false);
  assert.deepEqual(moved.scene, all.scene);
  await assert.rejects(loadWorldWindow(world, view, fixture([box('bad', 0, 0, 'missing')]).request), /Missing render parent/);
  await assert.rejects(loadWorldWindow(world, view, fixture([box('a', 0, 0, 'b'), box('b', 0, 0, 'a')]).request), /Cyclic/);
});

test('window · reject malformed metadata, duplicates, false coordinates and tampered bytes before adoption', async () => {
  const f = fixture([box('a', 1), box('b', -256)]);
  const metadata = { chunkSize: 64, global: [], groups: [] };
  const refs = f.manifest.chunks;
  for (const patch of [{ publishedRev: 3 }, { slug: 'other' }, { chunks: [refs[0], refs[0]] },
    { chunks: [refs[0], { ...refs[1], hash: 'invalid' }] }, { chunks: [null] },
    { window: { ...metadata, chunkSize: 128 } }, { window: { ...metadata, global: ['c_99_0'] } },
    { window: { ...metadata, groups: [['c_0_0', 'missing']] } }]) {
    await assert.rejects(loadWorldWindow(world, view, (url, opts) => url.includes('/render-')
      ? Response.json({ ...f.manifest, ...patch }) : f.request(url, opts)), /Invalid|Unknown/);
  }
  assert.deepEqual(f.reads, []);
  const offline = () => assert.fail('invalid request reached the network');
  for (const patch of [{ radius: -1 }, { radius: 0.1 }, { x: Infinity }, { z: NaN }, { x: Number.MAX_VALUE }]) {
    await assert.rejects(loadWorldWindow(world, { ...view, ...patch }, offline), /Invalid world window/);
  }
  await assert.rejects(loadWorldWindow({ ...world, visibility: 'team' }, view, offline), /World access/);
  await assert.rejects(loadWorldWindow(world, view, fixture([box('x', 0), box('x', 2)]).request), /Duplicate/);
  await assert.rejects(loadWorldWindow(world, view, (url, opts) =>
    url.includes('/block-') ? Response.json({}) : f.request(url, opts)), /hash mismatch/);
  const block = JSON.parse(f.blocks.get(refs[0].hash).buffer);
  block.items[0][4][0] = 128;
  const buffer = Buffer.from(JSON.stringify(block));
  refs[0].hash = hashOf(buffer);
  f.blocks.set(refs[0].hash, { buffer });
  await assert.rejects(loadWorldWindow(world, view, f.request), /Invalid window node/);
});

test('window · a publish mid-load restarts once, retaining only hashes in the new index', async () => {
  const a = fixture([box('stable', 0), box('gone', 64), box('old', -64)]);
  const b = fixture([box('stable', 0), box('new', 64), box('newer', -64)], 3);
  const first = await loadWorldWindow(world, view, a.request);
  const stale = () => Response.json({ error: { details: { publishedRev: 3 } } }, { status: 410 });
  const badHash = a.manifest.chunks.find(c => c.chunkId === 'c_-1_0').hash;
  const refresh = { ...view, radius: 1, prevScene: first.scene };
  const result = await loadWorldWindow(world, refresh, (url, opts) =>
    url.includes(badHash) ? stale() : url.includes(a.manifest.chunks[1].hash) ? a.request(url, opts) : b.request(url, opts));
  assert.equal(result.rev, 3);
  assert.deepEqual(ids(result.scene), ['n_ground', 'new', 'newer', 'stable']);
  assert.deepEqual(b.reads.sort(), ['c_-1_0', 'c_1_0']);
  assert.deepEqual(ids(first.scene), ['n_ground', 'stable']);
  await assert.rejects(loadWorldWindow(world, refresh, stale), /HTTP 410/);
  assert.equal(first.scene.publishedRev, 2);
});

test('window · localhost transport for 10,000 projected nodes downloads only a five-by-five neighborhood', async t => {
  const nodes = Array.from({ length: 10_000 }, (_, i) => {
    const block = Math.floor(i / 25);
    return box('n_' + i, (block % 20 - 10) * 64 + i % 5 * 12, (Math.floor(block / 20) - 10) * 64 + Math.floor(i / 5) % 5 * 12);
  });
  const { manifest, blocks } = fixture(nodes);
  assert.deepEqual(manifest.window, { chunkSize: 64, global: [], groups: [] });
  assert.equal(manifest.chunks.length, 400);
  const files = new Map([[lotUrl, lot], [root + 'render-2.json', Buffer.from(JSON.stringify(manifest))]]);
  for (const [hash, page] of blocks) files.set(root + 'block-' + hash + '.json', page.buffer);
  let bytes = 0, pages = 0;
  const server = createServer((req, res) => {
    const body = files.get(req.url);
    if (!body) { res.writeHead(404).end(); return; }
    bytes += body.length;
    if (req.url.includes('/block-')) pages++;
    res.writeHead(200, { 'content-type': 'application/json', 'content-length': body.length }).end(body);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const fetchFile = (url, opts) => fetch('http://127.0.0.1:' + server.address().port + url, opts);
  for (const url of files.keys()) await (await fetchFile(url)).arrayBuffer();
  const full = bytes;
  bytes = pages = 0;
  const result = await loadWorldWindow(world, { x: 10, z: 10 }, fetchFile);
  assert.equal(result.scene.nodes.length, 626); // 25 × 25 + base ground
  assert.equal(pages, 25);
  assert.ok(bytes < full * 0.12);
  t.diagnostic(`HTTP body bytes (index, base and blocks): full=${full} near=${bytes} pages=${pages}`);
  bytes = pages = 0;
  const step = await loadWorldWindow(world, { x: 64, z: 10, prevScene: result.scene }, fetchFile);
  assert.equal(pages, 5);
  assert.equal(step.upsertNodes.length, 125);
  assert.equal(step.removeIds.length, 125);
  t.diagnostic(`One-cell move: bytes=${bytes} pages=${pages}`);
});
