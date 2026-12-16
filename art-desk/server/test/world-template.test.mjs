import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs, { mkdtempSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from '../server.mjs';
import { createUgcStore, DEFAULT_CONSENT_VERSION } from '../lib/ugc-store.mjs';
import { worldToChunk } from '../lib/spatial.mjs';
import { worldTemplateChoices } from '../../src/ugc/world-shell.js';
import {
  COAST, COAST_V10, COAST_V9, COAST_V8, COAST_V7, COAST_V6, COAST_V5, COAST_V4, COAST_V3, COAST_V2, MOON_BAY, MOON_V1, MOON_FRONTIER, readWorldTemplate, publishWorldTemplate, verifyWorldTemplate, templateBatches, templateDigest,
  MACHINE_TEMPLATE_SCOPE,
} from '../../tools/world-template.mjs';

const source = () => JSON.parse(readFileSync(new URL('../../scenes/polite-coast.json', import.meta.url), 'utf8'));
const consent = { accepted: true, version: DEFAULT_CONSENT_VERSION };
const worldManifest = { version: COAST.version, template: COAST.id };
const coastV1 = { id: 'polite-coast@1', version: 1, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@1.json',
  sha256: '3385b36b40b80cf7f94665542a1ce5c38e706e2a8d488185f0dc39b2f56c89df' };
const coastV2 = { id: 'polite-coast@2', version: 2, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@2.json',
  sha256: '5de8105815942750d2e19cb60977913cf72067654493d6f76eab1428c3743517' };
const coastV3 = { id: 'polite-coast@3', version: 3, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@3.json',
  sha256: 'b8605448f60169ad67b1c7410c675193b15293ceb31be83c3cce4ca42714429c' };
const coastV5 = { id: 'polite-coast@5', version: 5, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@5.json',
  sha256: 'e245fb11fb0c583f3a4c1945457cda40725e5f659ff36eefdb3e1e3c905ce308' };
// Raw bytes of scenes/polite-coast.json at f189887, frozen as server/templates/polite-coast@5.json.
const COAST_V5_FILE_SHA256 = 'c9fa40da29823d3efe9d515de3627bb1f98c969b8249e94aaef32175cd4961dc';
const coastV6 = { id: 'polite-coast@6', version: 6, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true,
  url: '/api/v4/public/templates/polite-coast@6.json',
  sha256: '3d3e2ce56d2dcc704ecaa9fd5fa553008129bd99627b9cc40d433624373d0079' };
// Raw bytes of scenes/polite-coast.json at 51db09a, frozen as server/templates/polite-coast@6.json.
const COAST_V6_FILE_SHA256 = 'f99bf31124f33ab3a4964a82848ed7f2915838b1deae54cb6c7257d0a5280e72';
const coastV7 = { id: 'polite-coast@7', version: 7, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true,
  url: '/api/v4/public/templates/polite-coast@7.json',
  sha256: '8c853cea507ad28c236e4e4dc9184d1d4d4c0c2bf040b2270bfbd5074bfcb255' };
// Raw bytes of scenes/polite-coast.json at 7de13ca, frozen as server/templates/polite-coast@7.json.
const COAST_V7_FILE_SHA256 = '2519671fd6282befa54f3075d428c02d91a8c3d792bef3ed8f2282f6cda5ec60';
const coastV8 = { id: 'polite-coast@8', version: 8, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true,
  url: '/api/v4/public/templates/polite-coast@8.json',
  sha256: 'a6a8bb423063fe4091529f735d4abb2f9ed3b99925adf4d69bd7237a2ed05d5e' };
// Raw bytes of scenes/polite-coast.json at 1c829ab, frozen as server/templates/polite-coast@8.json.
const COAST_V8_FILE_SHA256 = 'ba76a6675423425abd0009629a91d4f3b733502cd15fd9b323df03446f304d0e';
const coastV9 = { id: 'polite-coast@9', version: 9, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true, staticMachines: true,
  url: '/api/v4/public/templates/polite-coast@9.json',
  sha256: 'b0c1e693fcf08da28315c34b27ec3c1169c41eae066fe1d59dde8e223a7f36bc' };
// Raw bytes of scenes/polite-coast.json at 03c80b1, frozen as server/templates/polite-coast@9.json.
const COAST_V9_FILE_SHA256 = '308d35bb0888deb7784ebd93177cfbad7f64f469e6ffa8d9163fafeb818c61f3';
// Seats that @10 adds over @9: the bay reading seat and the late-sun bench.
const V10_NEW_SEATS = Object.freeze([['n_lb024', 'reading'], ['n_sp061', 'evening']]);
const coastV10 = { id: 'polite-coast@10', version: 10, sourceWorldSlug: 'polite-coast', sourceRev: 1, staticGrips: true, staticMachines: true,
  url: '/api/v4/public/templates/polite-coast@10.json',
  sha256: '47ae5d5909b30be6ab66b7612a4d58b7d4e43584fde01b812242ee4ec2f9b127' };
// Raw bytes of scenes/polite-coast.json at 127ea90, including road clearance and apartment metadata.
const COAST_V10_FILE_SHA256 = '8633ccff1afde85855ed762b02aedf248c22d7cfa8e03cf9351a12bdb2b07b3e';
const frozenV10 = () => JSON.parse(readFileSync(new URL('../templates/polite-coast@10.json', import.meta.url), 'utf8'));
const coastV4 = { id: 'polite-coast@4', version: 4, sourceWorldSlug: 'polite-coast', sourceRev: 1,
  url: '/api/v4/public/templates/polite-coast@4.json',
  sha256: 'ed98c5503bfe67271dfa6a7f22042003517b405411c5aae788fc7b1660435a87' };
// Raw bytes of scenes/polite-coast.json at 090bf9d, frozen as server/templates/polite-coast@4.json.
const COAST_V4_FILE_SHA256 = '50d46840265dedc1bf71e692e7b452bd4695cf50b6c091c610fe7eac3f668cc0';
const config = { publicMode: true, allowDemoLogin: false, selfServeWorlds: true, privateBetaLock: true,
  betaAccessCodes: [], cityMailEnv: {}, xOAuth: {clientId:'',clientSecret:'',apiBase:'https://api.x.com',redirectUri:''} };

async function start(t, overrides = {}) {
  const inbox = [];
  const store = createUgcStore({ ...config, sendCityMail: async m => inbox.push(m), ...overrides });
  const server = await createServer({ publicMode: true, ugcStore: store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const transport = token => (url, init) => fetch(url, {
    ...init, headers: { ...init.headers, origin, ...(token && { authorization: 'Bearer ' + token }) },
  });
  const api = async (url, token, data, status = 200) => {
    const response = await transport(token)(origin + url, {
      method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined,
      headers: { 'content-type': 'application/json', ...(data?.requestId && { 'idempotency-key': data.requestId }) },
    });
    const result = await response.json();
    assert.equal(response.status, status, url + ' ' + result.error?.code);
    return result;
  };
  const owner = async email => {
    const request = { purpose: 'login', email, browser: 'local', ip: '127.0.0.1' };
    const { challengeId } = await store.identities.requestEmail(request);
    const code = inbox.at(-1).text.match(/\d{6}/)[0];
    return store.completeEmail({ ...request, code, challengeId });
  };
  return { api, store, origin, owner, transport };
}

const nodesWithMachine = pack => pack.batches.flatMap(b => b.nodes).filter(n => n.meta.machine).map(n => n.id).sort();

async function render(api, slug) {
  const prefix = '/api/v4/public/world/' + slug + '/';
  const head = await api(prefix + 'head.json');
  const { chunks } = await api(head.renderIndexUrl);
  const nodes = [];
  for (const { hash } of chunks) {
    for (const [id, kind, name, , , , , , , meta] of (await api(prefix + 'block-' + hash + '.json')).items) {
      nodes.push({ id, kind, name, meta });
    }
  }
  return { head, nodes };
}

test('public client and CLI export the release, independent of live work, social metadata and clock', async t => {
  const live = source();
  live.nodes[0].name = 'online-change';
  live.nodes.push({ id: 'live-only', kind: 'box', name: 'online-only', transform: { p: [1, 0, 3] },
    meta: { workId: 'uploaded', wish: 'private-only' } });
  const { api, origin } = await start(t, { sceneLoader: () => live });
  const caps = await api('/gai/v5/capabilities');
  const features = await api('/api/v4/public/features');
  assert.deepEqual(caps.worldTemplates, features.worldTemplates);
  assert.deepEqual(worldTemplateChoices(features), [worldManifest, { version: 10, template: coastV10.id }, { version: 9, template: coastV9.id }, { version: 8, template: coastV8.id }, { version: 7, template: coastV7.id }, { version: 6, template: coastV6.id }, { version: 5, template: coastV5.id }, { version: 4, template: coastV4.id }, { version: 3, template: coastV3.id }, { version: 2, template: coastV2.id },
    { version: 1, template: coastV1.id },
    { version: MOON_BAY.version, template: MOON_BAY.id }]);
  assert.deepEqual(worldTemplateChoices({ ...features, worldTemplates: [coastV1, { ...COAST, version: 1 }] }),
    [{ version: 1, template: coastV1.id }]);
  assert.deepEqual(worldTemplateChoices({ ...features, selfServeWorlds: false }), []);
  assert.deepEqual(caps.worldTemplates[1], COAST);
  assert.equal(COAST.id, 'polite-coast@11');
  assert.equal(COAST.version, 11);
  assert.equal(COAST.url, '/api/v4/public/templates/polite-coast@11.json');
  assert.equal(COAST.staticGrips, true);
  assert.equal(COAST.staticMachines, true);
  assert.notEqual(COAST.sha256, coastV10.sha256);
  assert.deepEqual(COAST_V10, coastV10);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV10.id), coastV10);
  assert.deepEqual(COAST_V9, coastV9);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV9.id), coastV9);
  assert.deepEqual(COAST_V8, coastV8);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV8.id), coastV8);
  assert(caps.worldTemplates.every(item => [COAST.id, coastV10.id, coastV9.id].includes(item.id) || !item.staticMachines));
  assert.deepEqual(COAST_V7, coastV7);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV7.id), coastV7);
  assert.deepEqual(COAST_V6, coastV6);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV6.id), coastV6);
  assert.deepEqual(COAST_V5, coastV5);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV5.id), coastV5);
  assert.deepEqual(COAST_V4, coastV4);
  assert.deepEqual(COAST_V3, coastV3);
  assert.deepEqual(COAST_V2, coastV2);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV1.id), coastV1);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV2.id), coastV2);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV3.id), coastV3);
  assert.deepEqual(caps.worldTemplates.find(item => item.id === coastV4.id), coastV4);
  const pack = await readWorldTemplate(origin);
  assert.equal(templateDigest(pack), COAST.sha256);
  assert.equal(pack.sourceSha256, templateDigest(source()));
  assert.deepEqual(pack.scope, MACHINE_TEMPLATE_SCOPE);
  assert.deepEqual(nodesWithMachine(pack), source().nodes.filter(n => n.meta?.machine).map(n => n.id).sort());
  assert.deepEqual(pack.camera, source().camera);
  assert.deepEqual(pack.assets.map(a => a.id), [...new Set(source().nodes.filter(n => n.kind === 'asset').map(n => n.params.asset))].sort());
  assert(pack.assets.every(a => a.license === 'CC0' && a.licenseHash && a.contentSha256 && a.sourceUrl));
  const chunks = source().nodes.map(({ transform: { p } }) => worldToChunk(p[0], p[2]).chunkId);
  assert.deepEqual(pack.batches.map(batch => batch.chunkId).sort(), [...new Set(chunks)].sort());
  const nodes = pack.batches.flatMap(batch => batch.nodes);
  assert.equal(nodes.length, source().nodes.length);
  assert.deepEqual(new Set(nodes.map(n => n.meta.workId).filter(Boolean)),
    new Set(source().nodes.map(n => n.meta?.workId).filter(Boolean)));
  const cabin = nodes.find(n => n.meta.workId === 'w_launch_cabin');
  const sourceCabin = source().nodes.find(n => n.id === cabin.id);
  assert.equal(cabin.meta.parcelId, sourceCabin.meta.parcelId);
  assert.equal(cabin.meta.attribution.agentId, sourceCabin.meta.attribution.agentId);
  const sourceGrips = id => source().nodes.find(n => n.id === id).meta.grips;
  assert.deepEqual(cabin.meta.grips, sourceGrips(cabin.id));
  const seat = nodes.find(n => n.meta.workId === 'w_seafront_seat');
  assert.deepEqual(seat.meta.grips, sourceGrips(seat.id));
  assert.equal(seat.meta.slots, undefined);
  assert.deepEqual(nodes.filter(n => n.meta.grips).map(n => n.id).sort(),
    source().nodes.filter(n => n.meta?.grips).map(n => n.id).sort());
  assert.doesNotMatch(JSON.stringify(pack), /online-only|online-change|private-only|xHandle|xVerified|likes|clock|signalStatus/);
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'coast-client-')), 'release.json');
  const tool = fileURLToPath(new URL('../../tools/world-template.mjs', import.meta.url));
  for (const command of ['export', 'verify']) {
    const { stdout } = await promisify(execFile)(process.execPath, [tool, command, origin, file]);
    assert(stdout.includes(COAST.sha256));
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), pack);
  for (const change of [
    p => { p.batches[0].nodes[0].meta.allowRemix = false; },
    p => { p.assets[0].license = 'unknown'; },
    p => { p.batches.pop(); },
    p => { p.clock = { seed: 'foreign' }; },
  ]) {
    const edited = structuredClone(pack);
    change(edited);
    assert.throws(() => verifyWorldTemplate(edited, caps), { code: 'WORLD_TEMPLATE_UNAVAILABLE' });
  }
  for (const patch of [{ protocols: [5] }, { nodeSchema: 7 }, { scene: { ...caps.scene, kinds: ['box'] } }]) {
    assert.throws(() => verifyWorldTemplate(pack, { ...caps, ...patch }), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  }
  await api('/api/v4/public/templates/polite-coast@12.json', null, null, 404);
});

test('Sunset Coast v1 stays pinned and cloneable alongside v2, including its original lineage after restart', async t => {
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v1-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV1.id);
  assert.equal(templateDigest(pack), coastV1.sha256);
  assert.equal(pack.assets.length, 17);
  assert.equal(pack.batches.length, 18);
  assert.equal(templateDigest(await readWorldTemplate(origin)), COAST.sha256);
  assert.deepEqual(await api(coastV1.url), pack);
  const { token, user } = await owner('original@example.org');
  const slug = 'coast-original';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.sha256, coastV1.sha256);
  assert.equal(world.template.id, coastV1.id);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  const planned = templateBatches(pack).flatMap(b => b.ops.map(op => op.node.id));
  assert.deepEqual(nodes.map(n => n.id).sort(), planned.sort());
  const works = nodes.filter(n => n.meta.workId);
  assert.equal(new Set(works.map(n => n.meta.workId)).size, 9);
  assert(!works.some(n => n.meta.workId === 'w_seafront_seat'));
  assert(works.every(n => n.meta.lineage.sourceTemplate === coastV1.id && n.meta.attribution.ownerId === user.id));
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
  const read = file => JSON.parse(restored.getPublicRenderEncoded(slug, file).buffer);
  const car = read('render-1.json').chunks.flatMap(c => read('block-' + c.hash + '.json').items)
    .find(row => row.at(-1).workId === 'w_car_pink');
  assert.equal(car.at(-1).lineage.sourceTemplate, coastV1.id);
});

test('Sunset Coast v2 is frozen at its published digest and stays cloneable with its own lineage after restart', async t => {
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v2-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV2.id);
  assert.equal(templateDigest(pack), coastV2.sha256);
  assert.equal(pack.version, 2);
  assert.deepEqual(await api(coastV2.url), pack);
  assert.notEqual(templateDigest(await readWorldTemplate(origin)), coastV2.sha256);
  const { token, user } = await owner('second@example.org');
  const slug = 'coast-second';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV2.id);
  assert.equal(world.template.version, 2);
  assert.equal(world.template.sha256, coastV2.sha256);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  const planned = templateBatches(pack).flatMap(b => b.ops.map(op => op.node.id));
  assert.deepEqual(nodes.map(n => n.id).sort(), planned.sort());
  const works = nodes.filter(n => n.meta.workId);
  assert(works.length > 0);
  assert(works.every(n => n.meta.lineage.sourceTemplate === coastV2.id && n.meta.attribution.ownerId === user.id));
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
});

test('Sunset Coast v3 is frozen at its published digest and stays cloneable with its own lineage after restart', async t => {
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v3-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV3.id);
  assert.equal(templateDigest(pack), coastV3.sha256);
  assert.equal(pack.version, 3);
  assert.deepEqual(await api(coastV3.url), pack);
  assert.notEqual(templateDigest(await readWorldTemplate(origin)), coastV3.sha256);
  assert.notEqual((await readWorldTemplate(origin)).sourceSha256, pack.sourceSha256);
  const { token, user } = await owner('third@example.org');
  const slug = 'coast-third';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV3.id);
  assert.equal(world.template.version, 3);
  assert.equal(world.template.sha256, coastV3.sha256);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  const planned = templateBatches(pack).flatMap(b => b.ops.map(op => op.node.id));
  assert.deepEqual(nodes.map(n => n.id).sort(), planned.sort());
  const works = nodes.filter(n => n.meta.workId);
  assert(works.length > 0);
  assert(works.every(n => n.meta.lineage.sourceTemplate === coastV3.id && n.meta.attribution.ownerId === user.id));
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
});

test('Sunset Coast v4 is frozen at its published bytes and digest and stays cloneable with its own lineage after restart', async t => {
  const frozen = readFileSync(new URL('../templates/polite-coast@4.json', import.meta.url));
  assert.equal(createHash('sha256').update(frozen).digest('hex'), COAST_V4_FILE_SHA256);
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v4-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV4.id);
  assert.equal(templateDigest(pack), coastV4.sha256);
  assert.equal(pack.version, 4);
  assert.equal(pack.sourceSha256, templateDigest(JSON.parse(frozen)));
  assert.deepEqual(await api(coastV4.url), pack);
  // The default release is a separate package; its scene may or may not match the frozen v4 scene.
  assert.notEqual(templateDigest(await readWorldTemplate(origin)), coastV4.sha256);
  const { token, user } = await owner('fourth@example.org');
  const slug = 'coast-fourth';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV4.id);
  assert.equal(world.template.version, 4);
  assert.equal(world.template.sha256, coastV4.sha256);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  const planned = templateBatches(pack).flatMap(b => b.ops.map(op => op.node.id));
  assert.deepEqual(nodes.map(n => n.id).sort(), planned.sort());
  const works = nodes.filter(n => n.meta.workId);
  assert(works.length > 0);
  assert(works.every(n => n.meta.lineage.sourceTemplate === coastV4.id && n.meta.attribution.ownerId === user.id));
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
});

test('Sunset Coast v5 is frozen at its published bytes and digest, copies no grips and stays cloneable', async t => {
  const frozen = readFileSync(new URL('../templates/polite-coast@5.json', import.meta.url));
  assert.equal(createHash('sha256').update(frozen).digest('hex'), COAST_V5_FILE_SHA256);
  const { api, origin, owner, transport } = await start(t);
  const pack = await readWorldTemplate(origin, fetch, coastV5.id);
  assert.equal(templateDigest(pack), coastV5.sha256);
  assert.equal(pack.sourceSha256, templateDigest(JSON.parse(frozen)));
  assert.deepEqual(await api(coastV5.url), pack);
  assert.doesNotMatch(JSON.stringify(pack), /"grips"|"slots"/);
  const { token } = await owner('fifth@example.org');
  const slug = 'coast-fifth';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV5.id);
  assert.equal(world.template.staticGrips, undefined);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  assert(nodes.every(n => n.meta.grips === undefined));
  const bench = nodes.find(n => n.meta.workId === 'w_seafront_seat');
  assert.deepEqual((await api('/gai/v5/worlds/' + slug + '/life?nodeId=' + bench.id)).items, []);
});

test('Sunset Coast v6 is frozen at its published bytes and digest, keeps its static grips and stays cloneable after restart', async t => {
  const frozen = readFileSync(new URL('../templates/polite-coast@6.json', import.meta.url));
  assert.equal(createHash('sha256').update(frozen).digest('hex'), COAST_V6_FILE_SHA256);
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v6-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV6.id);
  assert.equal(templateDigest(pack), coastV6.sha256);
  assert.equal(pack.version, 6);
  assert.equal(pack.sourceSha256, templateDigest(JSON.parse(frozen)));
  assert.deepEqual(await api(coastV6.url), pack);
  const frozenSeats = JSON.parse(frozen).nodes.filter(n => n.meta?.grips);
  const packed = pack.batches.flatMap(b => b.nodes).filter(n => n.meta.grips);
  assert.equal(packed.length, 5);
  assert.deepEqual(packed.map(n => n.id).sort(), frozenSeats.map(n => n.id).sort());
  for (const node of packed) assert.deepEqual(node.meta.grips, frozenSeats.find(n => n.id === node.id).meta.grips);
  assert.doesNotMatch(JSON.stringify(pack), /"slots"/);
  const { token, user } = await owner('sixth@example.org');
  const visitor = await owner('sixth-sitter@example.org');
  const slug = 'coast-sixth';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV6.id);
  assert.equal(world.template.version, 6);
  assert.equal(world.template.sha256, coastV6.sha256);
  assert.equal(world.template.staticGrips, true);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  const planned = templateBatches(pack).flatMap(b => b.ops.map(op => op.node.id));
  assert.deepEqual(nodes.map(n => n.id).sort(), planned.sort());
  assert.deepEqual(nodes.filter(n => n.meta.grips).map(n => n.id).sort(), packed.map(n => n.id).sort());
  const works = nodes.filter(n => n.meta.workId);
  assert(works.length > 0);
  assert(works.every(n => n.meta.lineage.sourceTemplate === coastV6.id && n.meta.attribution.ownerId === user.id));
  const cabin = nodes.find(n => n.meta.workId === 'w_launch_cabin');
  const life = query => '/gai/v5/worlds/' + slug + '/life?' + query;
  const { expected } = (await api(life('nodeId=' + cabin.id))).items[0];
  const sat = await api('/gai/v5/worlds/' + slug + '/act', visitor.token,
    { requestId: 'v6-sit', kind: 'world.grip', args: { nodeId: cabin.id, gripId: 'cabin' }, expected });
  assert.equal(sat.item.grips[0].mine, true);
  assert.equal((await api('/gai/v5/worlds/polite-coast/life?nodeId=' + cabin.id)).items[0].grips[0].used, 0);
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
  assert.equal(restored.readLife(slug, null, cabin.id).items[0].grips[0].used, 1);
});

test('Sunset Coast v7 is frozen at its published bytes and digest, keeps its static grips and stays cloneable after restart', async t => {
  const frozen = readFileSync(new URL('../templates/polite-coast@7.json', import.meta.url));
  assert.equal(createHash('sha256').update(frozen).digest('hex'), COAST_V7_FILE_SHA256);
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v7-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV7.id);
  assert.equal(templateDigest(pack), coastV7.sha256);
  assert.equal(pack.version, 7);
  assert.equal(pack.sourceSha256, templateDigest(JSON.parse(frozen)));
  assert.deepEqual(await api(coastV7.url), pack);
  const nodesV7 = pack.batches.flatMap(b => b.nodes);
  assert.equal(new Set(nodesV7.map(n => n.meta.workId).filter(Boolean)).size, 11);
  assert.equal(nodesV7.find(n => n.meta.workId === 'w_launch_cabin').meta.parcelId, 'p_7_-1');
  const frozenSeats = JSON.parse(frozen).nodes.filter(n => n.meta?.grips);
  const packed = nodesV7.filter(n => n.meta.grips);
  assert.equal(packed.length, 5);
  assert.deepEqual(packed.map(n => n.id).sort(), frozenSeats.map(n => n.id).sort());
  for (const node of packed) assert.deepEqual(node.meta.grips, frozenSeats.find(n => n.id === node.id).meta.grips);
  assert.doesNotMatch(JSON.stringify(pack), /"slots"/);
  const { token, user } = await owner('seventh@example.org');
  const visitor = await owner('seventh-sitter@example.org');
  const slug = 'coast-seventh';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV7.id);
  assert.equal(world.template.version, 7);
  assert.equal(world.template.sha256, coastV7.sha256);
  assert.equal(world.template.staticGrips, true);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  const planned = templateBatches(pack).flatMap(b => b.ops.map(op => op.node.id));
  assert.deepEqual(nodes.map(n => n.id).sort(), planned.sort());
  const works = nodes.filter(n => n.meta.workId);
  assert(works.length > 0);
  assert(works.every(n => n.meta.lineage.sourceTemplate === coastV7.id && n.meta.attribution.ownerId === user.id));
  const cabin = nodes.find(n => n.meta.workId === 'w_launch_cabin');
  const life = query => '/gai/v5/worlds/' + slug + '/life?' + query;
  const { expected } = (await api(life('nodeId=' + cabin.id))).items[0];
  const sat = await api('/gai/v5/worlds/' + slug + '/act', visitor.token,
    { requestId: 'v7-sit', kind: 'world.grip', args: { nodeId: cabin.id, gripId: 'cabin' }, expected });
  assert.equal(sat.item.grips[0].mine, true);
  assert.equal((await api('/gai/v5/worlds/polite-coast/life?nodeId=' + cabin.id)).items[0].grips[0].used, 0);
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
  assert.equal(restored.readLife(slug, null, cabin.id).items[0].grips[0].used, 1);
});

test('a stranger picks the release from public features by id, version and canonical digest, not sourceRev', async t => {
  const { api, origin, owner, transport } = await start(t);
  const features = await api('/api/v4/public/features');
  const caps = await api('/gai/v5/capabilities');
  // Every coast release shares sourceRev 1, so sourceRev cannot identify a release.
  const coasts = features.worldTemplates.filter(d => d.sourceWorldSlug === COAST.sourceWorldSlug);
  assert.deepEqual(coasts.map(d => d.version), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert.equal(new Set(coasts.map(d => d.sourceRev)).size, 1);
  for (const d of coasts) {
    assert.equal(d.id, 'polite-coast@' + d.version);
    const pack = await api(d.url);
    assert.equal(pack.id, d.id);
    assert.equal(pack.version, d.version);
    assert.equal(templateDigest(pack), d.sha256);
  }
  assert.equal(new Set(coasts.map(d => d.sha256)).size, coasts.length);
  const v7 = await readWorldTemplate(origin, fetch, coastV7.id);
  // Changing only the version or the render revision of a release no longer matches its pinned digest.
  for (const relabeled of [{ ...v7, version: COAST.version }, { ...v7, sourceRev: 2 }]) {
    assert.throws(() => verifyWorldTemplate(relabeled, caps), { code: 'WORLD_TEMPLATE_UNAVAILABLE' });
  }
  const { token } = await owner('chooser@example.org');
  const post = (worldManifest, status) => api('/api/v4/worlds', token, { selfServe: true, slug: 'chosen', worldManifest }, status);
  for (const manifest of [{ version: 10, template: COAST.id }, { version: 11, template: coastV10.id }, { version: 9, template: coastV10.id },
    { version: 9, template: COAST.id }, { version: 10, template: coastV9.id }, { version: 8, template: COAST.id }, { version: 9, template: coastV8.id }, { version: 8, template: coastV7.id }, { version: 12, template: 'polite-coast@12' },
    { version: COAST.version, template: COAST.id, sourceRev: 1 }, { version: COAST.version, template: COAST.id, sha256: COAST.sha256 }]) {
    await post(manifest, 422);
  }
  const { world } = await publishWorldTemplate(origin, v7, { slug: 'chosen' }, transport(token));
  assert.equal(world.template.id, coastV7.id);
  assert.equal(world.template.sha256, coastV7.sha256);
});

test('Sunset Coast v8 is frozen at its published bytes and digest, keeps its static grips and stays cloneable after restart', async t => {
  const frozen = readFileSync(new URL('../templates/polite-coast@8.json', import.meta.url));
  assert.equal(createHash('sha256').update(frozen).digest('hex'), COAST_V8_FILE_SHA256);
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v8-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV8.id);
  assert.equal(templateDigest(pack), coastV8.sha256);
  assert.equal(pack.version, 8);
  assert.equal(pack.scope, undefined);
  assert.equal(pack.sourceSha256, templateDigest(JSON.parse(frozen)));
  assert.deepEqual(await api(coastV8.url), pack);
  const nodesV8 = pack.batches.flatMap(b => b.nodes);
  assert.equal(nodesV8.length, JSON.parse(frozen).nodes.length);
  assert(nodesV8.every(n => n.meta.machine === undefined));
  const frozenSeats = JSON.parse(frozen).nodes.filter(n => n.meta?.grips);
  const packed = nodesV8.filter(n => n.meta.grips);
  assert.deepEqual(packed.map(n => n.id).sort(), frozenSeats.map(n => n.id).sort());
  for (const node of packed) assert.deepEqual(node.meta.grips, frozenSeats.find(n => n.id === node.id).meta.grips);
  const { token, user } = await owner('eighth@example.org');
  const visitor = await owner('eighth-sitter@example.org');
  const slug = 'coast-eighth';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV8.id);
  assert.equal(world.template.version, 8);
  assert.equal(world.template.sha256, coastV8.sha256);
  assert.equal(world.template.staticGrips, true);
  assert.equal(world.template.staticMachines, undefined);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  assert(nodes.filter(n => n.meta.workId).every(n => n.meta.lineage.sourceTemplate === coastV8.id && n.meta.attribution.ownerId === user.id));
  const cabin = nodes.find(n => n.meta.workId === 'w_launch_cabin');
  const life = query => '/gai/v5/worlds/' + slug + '/life?' + query;
  const { expected } = (await api(life('nodeId=' + cabin.id))).items[0];
  await api('/gai/v5/worlds/' + slug + '/act', visitor.token,
    { requestId: 'v8-sit', kind: 'world.grip', args: { nodeId: cabin.id, gripId: 'cabin' }, expected });
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
  assert.equal(restored.readLife(slug, null, cabin.id).items[0].grips[0].used, 1);
});

test('Sunset Coast v9 is frozen at its published bytes and digest, keeps its seats and machines and stays cloneable after restart', async t => {
  const frozen = readFileSync(new URL('../templates/polite-coast@9.json', import.meta.url));
  assert.equal(createHash('sha256').update(frozen).digest('hex'), COAST_V9_FILE_SHA256);
  const scene = JSON.parse(frozen);
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v9-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV9.id);
  assert.equal(templateDigest(pack), coastV9.sha256);
  assert.equal(pack.version, 9);
  assert.deepEqual(pack.scope, MACHINE_TEMPLATE_SCOPE);
  assert.equal(pack.sourceSha256, templateDigest(scene));
  assert.deepEqual(await api(coastV9.url), pack);
  const nodesV9 = pack.batches.flatMap(b => b.nodes);
  assert.equal(nodesV9.length, scene.nodes.length);
  assert.deepEqual(nodesWithMachine(pack), scene.nodes.filter(n => n.meta?.machine).map(n => n.id).sort());
  const frozenSeats = scene.nodes.filter(n => n.meta?.grips);
  const packed = nodesV9.filter(n => n.meta.grips);
  assert.deepEqual(packed.map(n => n.id).sort(), frozenSeats.map(n => n.id).sort());
  for (const node of packed) assert.deepEqual(node.meta.grips, frozenSeats.find(n => n.id === node.id).meta.grips);
  // The promenade seats belong to v10 only; v9 keeps its published street.
  for (const [id] of V10_NEW_SEATS) assert(!nodesV9.some(n => n.id === id));
  const { token, user } = await owner('ninth@example.org');
  const visitor = await owner('ninth-sitter@example.org');
  const slug = 'coast-ninth';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV9.id);
  assert.equal(world.template.version, 9);
  assert.equal(world.template.sha256, coastV9.sha256);
  assert.equal(world.template.staticGrips, true);
  assert.equal(world.template.staticMachines, true);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  assert(nodes.filter(n => n.meta.workId).every(n => n.meta.lineage.sourceTemplate === coastV9.id && n.meta.attribution.ownerId === user.id));
  for (const id of nodesWithMachine(pack)) {
    const item = (await api('/gai/v5/worlds/' + slug + '/machines?nodeId=' + id)).items[0];
    assert.equal(item.stateRev, 1);
  }
  const cabin = nodes.find(n => n.meta.workId === 'w_launch_cabin');
  const life = query => '/gai/v5/worlds/' + slug + '/life?' + query;
  const { expected } = (await api(life('nodeId=' + cabin.id))).items[0];
  await api('/gai/v5/worlds/' + slug + '/act', visitor.token,
    { requestId: 'v9-sit', kind: 'world.grip', args: { nodeId: cabin.id, gripId: 'cabin' }, expected });
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
  assert.equal(restored.readLife(slug, null, cabin.id).items[0].grips[0].used, 1);
});

test('Sunset Coast v10 is frozen at its published bytes and digest, keeps its seats and machines and stays cloneable after restart', async t => {
  const frozen = readFileSync(new URL('../templates/polite-coast@10.json', import.meta.url));
  assert.equal(createHash('sha256').update(frozen).digest('hex'), COAST_V10_FILE_SHA256);
  const scene = JSON.parse(frozen);
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v10-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin, fetch, coastV10.id);
  assert.equal(templateDigest(pack), coastV10.sha256);
  assert.equal(pack.id, coastV10.id);
  assert.equal(pack.version, 10);
  assert.deepEqual(pack.scope, MACHINE_TEMPLATE_SCOPE);
  assert.equal(pack.sourceSha256, templateDigest(scene));
  assert.deepEqual(await api(coastV10.url), pack);
  // v10 and the current release are separate packages with their own id, address and digest.
  const current = await readWorldTemplate(origin);
  assert.equal(current.id, COAST.id);
  assert.notEqual(coastV10.url, COAST.url);
  assert.notEqual(templateDigest(current), coastV10.sha256);
  const nodesV10 = pack.batches.flatMap(b => b.nodes);
  assert.equal(nodesV10.length, scene.nodes.length);
  assert.deepEqual(nodesWithMachine(pack), scene.nodes.filter(n => n.meta?.machine).map(n => n.id).sort());
  const frozenSeats = scene.nodes.filter(n => n.meta?.grips);
  const packed = nodesV10.filter(n => n.meta.grips);
  assert.deepEqual(packed.map(n => n.id).sort(), frozenSeats.map(n => n.id).sort());
  for (const node of packed) assert.deepEqual(node.meta.grips, frozenSeats.find(n => n.id === node.id).meta.grips);
  const { token, user } = await owner('tenth@example.org');
  const visitor = await owner('tenth-sitter@example.org');
  const other = await owner('tenth-stander@example.org');
  const slug = 'coast-tenth';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.id, coastV10.id);
  assert.equal(world.template.version, 10);
  assert.equal(world.template.sha256, coastV10.sha256);
  assert.equal(world.template.staticGrips, true);
  assert.equal(world.template.staticMachines, true);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  assert(nodes.filter(n => n.meta.workId).every(n => n.meta.lineage.sourceTemplate === coastV10.id && n.meta.attribution.ownerId === user.id));
  for (const id of nodesWithMachine(pack)) {
    const item = (await api('/gai/v5/worlds/' + slug + '/machines?nodeId=' + id)).items[0];
    assert.equal(item.state, nodesV10.find(n => n.id === id).meta.machine.initial);
    assert.equal(item.stateRev, 1);
  }
  const life = query => '/gai/v5/worlds/' + slug + '/life?' + query;
  // The promenade seats new in v10 work in the open copy, without touching the official coast.
  for (const [id, gripId] of V10_NEW_SEATS) {
    assert(nodes.some(n => n.id === id && n.meta.grips), id + ' is projected as a public seat');
    const seat = async (requestId, kind, session = visitor.token, status = 200) => {
      const { expected } = (await api(life('nodeId=' + id))).items[0];
      return api('/gai/v5/worlds/' + slug + '/act', session, { requestId, kind, args: { nodeId: id, gripId }, expected }, status);
    };
    assert.equal((await seat(id + '-sit', 'world.grip')).item.grips[0].mine, true);
    assert.equal((await seat(id + '-taken', 'world.grip', other.token, 409)).error.code, 'SEAT_TAKEN');
    assert.equal((await api('/gai/v5/worlds/polite-coast/life?nodeId=' + id)).items[0].grips[0].used, 0);
    await seat(id + '-stand', 'world.release');
    assert.equal((await api(life('nodeId=' + id))).items[0].grips[0].used, 0);
  }
  const cabin = nodes.find(n => n.meta.workId === 'w_launch_cabin');
  const { expected } = (await api(life('nodeId=' + cabin.id))).items[0];
  await api('/gai/v5/worlds/' + slug + '/act', visitor.token,
    { requestId: 'v10-sit', kind: 'world.grip', args: { nodeId: cabin.id, gripId: 'cabin' }, expected });
  // A private v10 copy keeps the promenade seats as geometry only, with nothing to sit on.
  const quiet = await owner('tenth-quiet@example.org');
  const { world: hidden } = await publishWorldTemplate(origin, pack, { slug: 'coast-tenth-quiet' }, transport(quiet.token));
  assert.equal(hidden.mode, 'private');
  assert.equal(hidden.template.id, coastV10.id);
  const principal = { kind: 'human', userId: quiet.user.id };
  for (const [id] of V10_NEW_SEATS) {
    const node = nodesV10.find(n => n.id === id);
    assert.deepEqual(node.meta.grips.map(g => g.pose), ['sit']);
    const [sx, , sz] = node.transform.p;
    const kept = [];
    let next = null;
    do {
      const page = store.getAgentChunk({ worldSlug: hidden.slug, principal, chunkId: worldToChunk(sx, sz).chunkId, cursor: next, part: null });
      kept.push(...page.items);
      next = page.nextCursor;
    } while (next);
    const copy = kept.find(item => item.id === id);
    assert.ok(copy?.node, id + ' keeps its geometry');
    assert.equal(copy.node.meta.grips, undefined);
    assert.doesNotMatch(JSON.stringify(kept), /"grips"|"machine"|"interactive"/);
    await api('/gai/v5/worlds/' + hidden.slug + '/life?nodeId=' + id, null, null, 404);
  }
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getPublicHead(slug).template, world.template);
  assert.equal(restored.readLife(slug, null, cabin.id).items[0].grips[0].used, 1);
  assert.equal(restored.getPublicWorldTemplate(coastV10.id).id, coastV10.id);
  assert.equal(templateDigest(restored.getPublicWorldTemplate(coastV10.id)), coastV10.sha256);
});

test('a tampered frozen v10 file fails closed without affecting the current release or older ones', async t => {
  const { api, owner } = await start(t);
  const { token } = await owner('tampered-ten@example.org');
  const changed = frozenV10();
  changed.nodes[0].name = 'unreviewed';
  const original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) =>
    String(file).endsWith(path.join('templates', 'polite-coast@10.json')) ? JSON.stringify(changed) : original(file, ...args));
  await api(coastV10.url, null, null, 503);
  const request = { selfServe: true, slug: 'tampered-ten', worldManifest: { version: coastV10.version, template: coastV10.id } };
  assert.equal((await api('/api/v4/worlds', token, request, 503)).error.code, 'WORLD_TEMPLATE_UNAVAILABLE');
  assert(!(await api('/api/v4/worlds', token)).worlds.some(w => w.slug === request.slug));
  assert.equal(templateDigest(await api(COAST.url)), COAST.sha256);
  assert.equal(templateDigest(await api(coastV9.url)), coastV9.sha256);
  t.mock.restoreAll();
  assert.equal(templateDigest(await api(coastV10.url)), coastV10.sha256);
  await api('/api/v4/worlds', token, request, 201);
});

test('Sunset Coast v11 seats: HTTP create, guest discovery via renderIndexUrl, sit, stand, isolation and denied overreach', async t => {
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-v11-')), 'state.json');
  const { api, store, origin, owner, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin);
  assert.equal(pack.id, 'polite-coast@11');
  assert.equal(pack.version, 11);
  const seats = source().nodes.filter(n => n.meta?.grips);
  assert(seats.some(n => n.meta.workId === 'w_launch_cabin'));
  const { token, user } = await owner('seats@example.org');
  const visitor = await owner('sitter@example.org');
  const other = await owner('stander@example.org');
  const slug = 'coast-seats';
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert.equal(world.template.staticGrips, true);
  assert.equal(world.template.id, COAST.id);
  assert.equal(world.template.version, 11);
  assert.equal(world.template.sha256, COAST.sha256);
  assert.equal(world.template.staticMachines, true);
  // Guest path: head.json -> renderIndexUrl -> block-{hash}.json -> items[i][9].grips. No login.
  const { head, nodes } = await render(api, slug);
  assert.equal(head.template.id, COAST.id);
  // Exercise the shipped street as well as the synthetic workshop in coast-machine-template.
  const machines = pack.batches.flatMap(b => b.nodes).filter(n => n.meta.machine);
  assert.ok(machines.length > 0, 'the street includes a working shared device');
  assert.deepEqual(nodes.filter(n => n.meta.interactive).map(n => n.id).sort(), machines.map(n => n.id).sort());
  for (const packed of machines) {
    assert.equal(nodes.find(n => n.id === packed.id).meta.machineHash, templateDigest(packed.meta.machine));
    const item = (await api('/gai/v5/worlds/' + slug + '/machines?nodeId=' + packed.id)).items[0];
    assert.equal(item.state, packed.meta.machine.initial);
    assert.equal(item.stateRev, 1);
  }
  const projected = nodes.filter(n => n.meta.grips);
  assert.deepEqual(projected.map(n => n.id).sort(), seats.map(n => n.id).sort());
  for (const node of projected) {
    assert.deepEqual(node.meta.grips, seats.find(n => n.id === node.id).meta.grips);
    assert.equal(node.meta.attribution.ownerId, user.id);
  }
  const cabin = projected.find(n => n.meta.workId === 'w_launch_cabin');
  const [x, , z] = source().nodes.find(n => n.id === cabin.id).transform.p;
  const { chunkId } = worldToChunk(x, z);
  const life = query => '/gai/v5/worlds/' + slug + '/life?' + query;
  const guest = (await api(life('chunkId=' + chunkId))).items.find(i => i.nodeId === cabin.id);
  assert.deepEqual(guest.actions, []);
  assert.equal(guest.grips[0].used, 0);
  const act = async (session, requestId, kind = 'world.grip', status = 200) => {
    const { expected } = (await api(life('nodeId=' + cabin.id))).items[0];
    return api('/gai/v5/worlds/' + slug + '/act', session, {
      requestId, kind, args: { nodeId: cabin.id, gripId: 'cabin' }, expected }, status);
  };
  assert.equal((await act(null, 'anon', 'world.grip', 401)).error.code, 'UNAUTHORIZED');
  const sat = await act(visitor.token, 'sit-1');
  assert.equal(sat.item.grips[0].mine, true);
  assert.equal((await act(other.token, 'taken', 'world.grip', 409)).error.code, 'SEAT_TAKEN');
  assert.equal((await act(other.token, 'steal', 'world.release', 403)).error.code, 'CUSTODY_DENIED');
  // An Agent without life.act cannot sit, even when its owner could.
  const { deviceCode, userCode } = await api('/api/v4/auth/device/code', null, { scopes: ['scene:commit'] });
  await api('/api/v4/auth/device/approve', other.token, { userCode, scopes: ['scene:commit'], worldSlug: slug });
  const { accessToken } = await api('/api/v4/auth/device/token', null, { deviceCode });
  assert.equal((await act(accessToken, 'agent-sit', 'world.grip', 403)).error.code, 'SCOPE_DENIED');
  // Separate state per world: the clone's seat does not occupy the official coast.
  const official = (await api('/gai/v5/worlds/polite-coast/life?nodeId=' + cabin.id)).items[0];
  assert.equal(official.grips[0].used, 0);
  assert.equal((await api(life('nodeId=' + cabin.id))).items[0].grips[0].used, 1);
  // Sitting grants no edit, plot or approval rights; the seat holder is never projected.
  const commit = '/api/v4/gai/v4/worlds/' + slug + '/commits';
  const denied = await api(commit, visitor.token,
    { requestId: 'unseat', ops: [{ op: 'patch', id: cabin.id, patch: { meta: { grips: [] } } }] }, 403);
  assert.equal(denied.error.code, 'WORK_EDIT_REQUIRES_APPROVAL');
  assert.deepEqual(store.listOwnedParcelIds(slug, { kind: 'human', userId: visitor.user.id }), []);
  assert.doesNotMatch(JSON.stringify((await render(api, slug)).nodes), new RegExp(visitor.user.id));
  await act(visitor.token, 'stand', 'world.release');
  assert.equal((await act(other.token, 'sit-2')).item.grips[0].mine, true);
  // Every seat the scene adds over frozen v10 works in the open copy, without touching the official coast.
  // Derived from the files, so the check follows whatever the v11 scene actually adds.
  const v10SeatIds = new Set(frozenV10().nodes.filter(n => n.meta?.grips).map(n => n.id));
  for (const { id, meta: { grips: [{ id: gripId }] } } of seats.filter(n => !v10SeatIds.has(n.id))) {
    assert(projected.some(n => n.id === id), id + ' is projected as a public seat');
    const seat = async (requestId, kind, session = visitor.token, status = 200) => {
      const { expected } = (await api(life('nodeId=' + id))).items[0];
      return api('/gai/v5/worlds/' + slug + '/act', session, { requestId, kind, args: { nodeId: id, gripId }, expected }, status);
    };
    assert.equal((await seat(id + '-sit', 'world.grip')).item.grips[0].mine, true);
    assert.equal((await seat(id + '-taken', 'world.grip', other.token, 409)).error.code, 'SEAT_TAKEN');
    assert.equal((await api('/gai/v5/worlds/polite-coast/life?nodeId=' + id)).items[0].grips[0].used, 0);
    await seat(id + '-stand', 'world.release');
    assert.equal((await api(life('nodeId=' + id))).items[0].grips[0].used, 0);
  }
  // The public skill.md documents the same discovery rule and template scope.
  const skill = await (await fetch(origin + '/api/v4/gai/v4/worlds/' + slug + '/skill.md')).text();
  assert.match(skill, /renderIndexUrl → chunks\[\]\.hash → block-\{hash\}\.json · items\[i\]\[9\]\.grips/);
  assert.match(skill, /polite-coast@11, polite-coast@10, polite-coast@9, polite-coast@8, polite-coast@7, polite-coast@6 \(staticGrips\)/);
  assert.match(skill, /polite-coast@11, polite-coast@10, polite-coast@9 \(staticMachines\) also copy each standard meta\.machine .* private copy: geometry only/);
  assert(skill.includes('GET ' + origin + '/api/v4/public/features → worldTemplates[] · pick by id + version, verify sha256 = SHA-256(canonicalJson(GET url)), not sourceRev'));
  assert.match(skill, /life\.act/);
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.equal(restored.readLife(slug, null, cabin.id).items[0].grips[0].used, 1);
  assert.equal(restored.readLife('polite-coast', null, cabin.id).items[0].grips[0].used, 0);
});

test('a private v11 copy keeps seat geometry only, like a private remix', async t => {
  const { api, store, origin, owner, transport } = await start(t);
  const pack = await readWorldTemplate(origin);
  const { token, user } = await owner('quiet@example.org');
  const { world } = await publishWorldTemplate(origin, pack, { slug: 'coast-quiet' }, transport(token));
  assert.equal(world.mode, 'private');
  const cabin = pack.batches.flatMap(b => b.nodes).find(n => n.meta.workId === 'w_launch_cabin');
  const principal = { kind: 'human', userId: user.id };
  const [x, , z] = cabin.transform.p;
  const items = [];
  let cursor = null;
  do {
    const page = store.getAgentChunk({ worldSlug: world.slug, principal, chunkId: worldToChunk(x, z).chunkId, cursor, part: null });
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  const copy = items.find(item => item.id === cabin.id);
  assert.ok(copy?.node, 'private copy keeps the cabin geometry');
  assert.equal(copy.node.meta.grips, undefined);
  assert.doesNotMatch(JSON.stringify(items), /"grips"|"machine"|"interactive"/);
  await api('/gai/v5/worlds/' + world.slug + '/life?nodeId=' + cabin.id, null, null, 404);
  // Every seat in the release also arrives as geometry only, with nothing to sit on.
  const packedSeats = pack.batches.flatMap(b => b.nodes).filter(n => n.meta.grips);
  assert(packedSeats.length > 1);
  for (const node of packedSeats) {
    const { id } = node;
    const [sx, , sz] = node.transform.p;
    const kept = [];
    let next = null;
    do {
      const page = store.getAgentChunk({ worldSlug: world.slug, principal, chunkId: worldToChunk(sx, sz).chunkId, cursor: next, part: null });
      kept.push(...page.items);
      next = page.nextCursor;
    } while (next);
    const copy = kept.find(item => item.id === id);
    assert.ok(copy?.node, id + ' keeps its geometry');
    assert.equal(copy.node.meta.grips, undefined);
    assert.doesNotMatch(JSON.stringify(kept), /"grips"|"machine"|"interactive"/);
    await api('/gai/v5/worlds/' + world.slug + '/life?nodeId=' + id, null, null, 404);
  }
});

test('client and server preflight reject coast packages that smuggle holders, slots, items or other rights', async t => {
  const { api, origin } = await start(t);
  const caps = await api('/gai/v5/capabilities');
  const pack = await readWorldTemplate(origin);
  const v5 = await readWorldTemplate(origin, fetch, coastV5.id);
  const v6 = await readWorldTemplate(origin, fetch, coastV6.id);
  const v7 = await readWorldTemplate(origin, fetch, coastV7.id);
  const v8 = await readWorldTemplate(origin, fetch, coastV8.id);
  const v9 = await readWorldTemplate(origin, fetch, coastV9.id);
  const v10 = await readWorldTemplate(origin, fetch, coastV10.id);
  const seatOf = p => p.batches.flatMap(b => b.nodes).find(n => n.meta.workId === 'w_seafront_seat');
  for (const batches of [{}, [null], [{ nodes: {} }]]) {
    assert.throws(() => verifyWorldTemplate({ ...pack, batches }, caps), { code: 'WORLD_TEMPLATE_UNAVAILABLE' });
  }
  for (const [base, change] of [
    [pack, n => { n.meta.slots = [{ id: 'tray', p: [0, 0, 0], size: [1, 1, 1], max: 1, accepts: ['hold'], policy: 'open' }]; }],
    [pack, n => { n.meta.grips[0].pose = 'hold'; }],
    [pack, n => { n.meta.grips[0].pose = 'drive'; }],
    [pack, n => { n.meta.grips[0].holder = 'u_someone'; }],
    [pack, n => { n.meta.seats = [{ uid: 'u_someone' }]; }],
    [pack, n => { n.meta.rights = [{ uid: 'u_someone' }]; }],
    [pack, n => { n.meta.wish = 'private-only'; }],
    [pack, n => { n.parent = 'n_pc0007'; }],
    [pack, n => { n.meta.grips[0].cap = 99; }],
    [v5, n => { n.meta.grips = [{ id: 'view', pose: 'sit', cap: 1, p: [0, 0.5, 0], r: [0, 90, 0] }]; }],
    [v6, n => { n.meta.slots = [{ id: 'tray', p: [0, 0, 0], size: [1, 1, 1], max: 1, accepts: ['hold'], policy: 'open' }]; }],
    [v6, n => { n.meta.grips[0].holder = 'u_someone'; }],
    [v6, n => { n.meta.grips[0].pose = 'drive'; }],
    [v7, n => { n.meta.slots = [{ id: 'tray', p: [0, 0, 0], size: [1, 1, 1], max: 1, accepts: ['hold'], policy: 'open' }]; }],
    [v7, n => { n.meta.grips[0].holder = 'u_someone'; }],
    [v8, n => { n.meta.slots = [{ id: 'tray', p: [0, 0, 0], size: [1, 1, 1], max: 1, accepts: ['hold'], policy: 'open' }]; }],
    [v8, n => { n.meta.grips[0].holder = 'u_someone'; }],
    [v9, n => { n.meta.slots = [{ id: 'tray', p: [0, 0, 0], size: [1, 1, 1], max: 1, accepts: ['hold'], policy: 'open' }]; }],
    [v9, n => { n.meta.grips[0].holder = 'u_someone'; }],
    [v10, n => { n.meta.slots = [{ id: 'tray', p: [0, 0, 0], size: [1, 1, 1], max: 1, accepts: ['hold'], policy: 'open' }]; }],
    [v10, n => { n.meta.grips[0].holder = 'u_someone'; }],
    [v10, n => { n.meta.grips[0].pose = 'drive'; }],
  ]) {
    const edited = structuredClone(base);
    change(seatOf(edited));
    assert.throws(() => verifyWorldTemplate(edited, caps), { code: 'WORLD_TEMPLATE_LIFE_DENIED' });
  }
  const noLife = { ...caps, life: { ...caps.life, actions: caps.life.actions.filter(k => k !== 'world.grip') } };
  assert.throws(() => verifyWorldTemplate(pack, noLife), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  assert.throws(() => verifyWorldTemplate(v6, noLife), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  assert.throws(() => verifyWorldTemplate(v7, noLife), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  assert.throws(() => verifyWorldTemplate(v8, noLife), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  assert.throws(() => verifyWorldTemplate(v9, noLife), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  assert.throws(() => verifyWorldTemplate(v10, noLife), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  // A v10 package carrying another version, or with any node edited, no longer matches its pin.
  for (const relabeled of [{ ...v10, version: COAST.version }, { ...v10, sourceRev: 2 }]) {
    assert.throws(() => verifyWorldTemplate(relabeled, caps), { code: 'WORLD_TEMPLATE_UNAVAILABLE' });
  }
  const renamed = structuredClone(v10);
  renamed.batches[0].nodes[0].name = 'unreviewed';
  assert.throws(() => verifyWorldTemplate(renamed, caps), { code: 'WORLD_TEMPLATE_UNAVAILABLE' });
  assert.doesNotThrow(() => verifyWorldTemplate(v10, caps));
  assert.doesNotThrow(() => verifyWorldTemplate(v5, noLife));
  // A descriptor flag that the release does not pin cannot widen an older release.
  const widened = { ...caps, worldTemplates: caps.worldTemplates.map(d => d.id === coastV5.id ? { ...d, staticGrips: true } : d) };
  const forged = structuredClone(v5);
  seatOf(forged).meta.grips = seatOf(pack).meta.grips;
  assert.throws(() => verifyWorldTemplate(forged, widened), { code: 'WORLD_TEMPLATE_LIFE_DENIED' });
});

test('the server builds v11 from the scene and fails closed if a release would carry a non-static grip', async t => {
  const { api, owner } = await start(t);
  const { token } = await owner('altered-seat@example.org');
  const changed = source();
  changed.nodes.find(n => n.meta?.grips).meta.grips[0].pose = 'hold';
  const original = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) =>
    String(file).endsWith(path.join('scenes', 'polite-coast.json')) ? JSON.stringify(changed) : original(file, ...args));
  await api(COAST.url, null, null, 503);
  // The frozen v6 to v10 files are independent of the live scene and keep serving their pinned bytes.
  assert.equal(templateDigest(await api(coastV6.url)), coastV6.sha256);
  assert.equal(templateDigest(await api(coastV7.url)), coastV7.sha256);
  assert.equal(templateDigest(await api(coastV8.url)), coastV8.sha256);
  assert.equal(templateDigest(await api(coastV9.url)), coastV9.sha256);
  assert.equal(templateDigest(await api(coastV10.url)), coastV10.sha256);
  const failed = await api('/api/v4/worlds', token,
    { selfServe: true, slug: 'seat-fail', mode: 'open', openConsent: consent, worldManifest }, 503);
  assert.equal(failed.error.code, 'WORLD_TEMPLATE_UNAVAILABLE');
  t.mock.restoreAll();
  await api('/api/v4/worlds', token, { selfServe: true, slug: 'seat-ok', mode: 'open', openConsent: consent, worldManifest }, 201);
});

test('verified creation via HTTP installs the full clone, persists lineage, never grants edits on the original', async t => {
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-')), 'state.json');
  const { api, store, owner, origin, transport } = await start(t, { snapshotPath });
  const pack = await readWorldTemplate(origin);
  const { user, token } = await owner('builder@example.org');
  const principal = { kind: 'human', userId: user.id };
  const other = await owner('guest@example.org');
  const slug = 'clone-open';
  const live = { worldSlug: COAST.sourceWorldSlug, workId: 'w_car_pink', principal };
  store.setLike(live);
  const before = store.getLike(live);
  const { world } = await publishWorldTemplate(origin, pack,
    { slug, mode: 'open', openConsent: consent, clock: { rainPercent: 0 } }, transport(token));
  assert.equal(world.ownerId, user.id);
  assert.deepEqual(world.template.camera, pack.camera);
  assert.equal(world.template.sha256, COAST.sha256);
  assert.equal(world.litPlots, 0);
  assert.equal(store.worldClock(slug).epoch, Date.parse(world.createdAt));
  assert.equal(store.worldClock(slug).seed, slug);
  assert.equal(store.worldClock(slug).rainPercent, 0);
  assert.deepEqual(store.getLike(live), before);
  const counts = store.getLike({ ...live, worldSlug: slug });
  assert.equal(counts.likes, 0);
  assert.equal(counts.liked, false);
  const { head, nodes } = await render(api, slug);
  assert.deepEqual(head.template, world.template);
  assert.deepEqual(head.claimedParcels, []);
  assert.equal(nodes.length, source().nodes.length);
  assert.equal(nodes.find(n => n.meta.workId === 'w_seafront_seat').meta.lineage.sourceTemplate, COAST.id);
  assert.deepEqual(nodes.filter(n => n.kind === 'terrain').map(n => n.id), ['n_ground']);
  const car = nodes.find(n => n.meta.workId === live.workId);
  assert.equal(car.meta.attribution.ownerId, user.id);
  assert.equal(car.meta.allowRemix, false);
  assert.equal(car.meta.lineage.sourceTemplate, COAST.id);
  assert.equal(car.meta.lineage.sourceWorkId, live.workId);
  assert.equal(car.meta.lineage.sourceAttribution.owner.id, 'u_ameng');
  assert.equal(car.meta.lineage.sourceAttribution.agent.id, 'ashuang');
  assert.equal(car.meta.lineage.sourceAllowRemix, true);
  assert.equal(car.meta.lineage.sourceLicense, pack.license);
  const commit = target => '/api/v4/gai/v4/worlds/' + target + '/commits';
  const patch = { requestId: 'editing', ops: [{ op: 'patch', id: car.id, patch: { name: 'local-only' } }] };
  const rejected = await api(commit(live.worldSlug), token, patch, 403);
  assert.equal(rejected.error.code, 'WORK_EDIT_REQUIRES_APPROVAL');
  await api(commit(slug), other.token, patch, 403);
  const visitorNode = { id: 'visitor-piece', kind: 'box', name: 'visitor', transform: { p: [320, 0, 320] },
    meta: { workId: 'visitor-work' } };
  await api(commit(slug), other.token, { requestId: 'visitor-add', ops: [{ op: 'add', node: visitorNode }] });
  const denied = await api(commit(slug), token,
    { requestId: 'visitor-change', ops: [{ ...patch.ops[0], id: visitorNode.id }] }, 403);
  assert.equal(denied.error.code, 'WORK_EDIT_REQUIRES_APPROVAL');
  await api(commit(slug), token, { ...patch, requestId: 'my-copy' });
  const edited = (await render(api, slug)).nodes.find(n => n.id === car.id);
  assert.equal(edited.name, 'local-only');
  assert.deepEqual(edited.meta.lineage, car.meta.lineage);
  assert.equal((await render(api, live.worldSlug)).nodes.find(n => n.id === car.id).name, car.name);
  assert.equal((await api('/api/v4/worlds', token, { slug: 'second', selfServe: true, worldManifest }, 409)).error.code, 'WORLD_LIMIT');
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  assert.deepEqual(restored.getWorld(slug, principal).template, world.template);
  assert.deepEqual(restored.getLike({ ...live, worldSlug: slug }), counts);
  const read = f => JSON.parse(restored.getPublicRenderEncoded(slug, f).buffer);
  const index = read('render-' + restored.getPublicHead(slug).publishedRev + '.json');
  const row = index.chunks.flatMap(c => read('block-' + c.hash + '.json').items).find(n => n[0] === car.id);
  assert.deepEqual(row.at(-1).lineage, car.meta.lineage);
  assert.equal(row[2], 'local-only');
  const visitor = { kind: 'human', userId: other.user.id };
  const remix = { worldSlug: slug, workId: live.workId, principal: visitor, targetWorldSlug: slug,
    targetParcelId: 'p_20_20' };
  assert.throws(() => store.remixWork(remix), { code: 'REMIX_NOT_ALLOWED' });
  store.claimParcel({ worldSlug: slug, principal: visitor, gx: 20, gz: 20 });
  await api(commit(slug), token, { requestId: 'permit-copy',
    ops: [{ op: 'patch', id: car.id, patch: { meta: { allowRemix: true } } }] });
  const child = store.remixWork(remix).work;
  assert.deepEqual(child.lineage.rootTemplate, car.meta.lineage);
  const copy = (await render(api, slug)).nodes.find(n => n.meta.workId === child.id);
  assert.deepEqual(copy.meta.lineage.rootTemplate, car.meta.lineage);
  await store.currentWriteBarrier();
});

test('an altered release fails closed on the server without consuming a world or quota', async t => {
  const { api, owner } = await start(t);
  const { token } = await owner('retry@example.org');
  const changed = source();
  changed.nodes[0].name = 'unreviewed';
  const mock = t.mock.method(fs, 'readFileSync', (file, ...args) =>
    String(file).endsWith('polite-coast.json') ? JSON.stringify(changed) : readFileSync(file, ...args));
  const request = { slug: 'retry-release', selfServe: true, worldManifest };
  const response = await api('/api/v4/worlds', token, request, 503);
  assert.equal(response.error.code, 'WORLD_TEMPLATE_UNAVAILABLE');
  await api(COAST.url, null, null, 503);
  assert.equal(templateDigest(await api(coastV1.url)), coastV1.sha256);
  assert.equal(templateDigest(await api(coastV2.url)), coastV2.sha256);
  assert.equal(templateDigest(await api(coastV3.url)), coastV3.sha256);
  assert.equal(templateDigest(await api(coastV4.url)), coastV4.sha256);
  assert.equal(templateDigest(await api(coastV5.url)), coastV5.sha256);
  assert.equal(templateDigest(await api(coastV6.url)), coastV6.sha256);
  assert.equal(templateDigest(await api(coastV7.url)), coastV7.sha256);
  assert.equal(templateDigest(await api(coastV8.url)), coastV8.sha256);
  assert.equal(templateDigest(await api(coastV9.url)), coastV9.sha256);
  assert.equal(templateDigest(await api(coastV10.url)), coastV10.sha256);
  assert(!(await api('/api/v4/worlds', token)).worlds.some(w => w.slug === request.slug));
  mock.mock.restore();
  await api('/api/v4/worlds', token, request, 201);
});

test('private defaults, ordinary blank worlds, denied selectors and non-human callers', async t => {
  const { api, owner, store, origin, transport } = await start(t, { allowDemoLogin: true });
  const { token, user } = await owner('hidden@example.org');
  const pack = await readWorldTemplate(origin);
  const request = { selfServe: true, slug: 'personal', worldManifest };
  const post = (data, code, session = token) => api('/api/v4/worlds', session, data, code);
  await post(request, 401, null);
  await post(request, 403, store.demoLogin({ userId: 'demo' }).token);
  const { deviceCode, userCode } = await api('/api/v4/auth/device/code', null, { scopes: ['scene:commit'] });
  await api('/api/v4/auth/device/approve', token, { userCode, scopes: ['scene:commit'], worldSlug: 'polite-coast' });
  const { accessToken } = await api('/api/v4/auth/device/token', null, { deviceCode });
  await post(request, 403, accessToken);
  await post({ ...request, selfServe: false }, 403);
  await post({ ...request, mode: 'open' }, 422);
  await post({ ...request, mode: 'team' }, 403);
  for (const patch of [{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }, { version: 7 }, { version: 8 }, { version: 9 }, { version: 10 }, { template: coastV1.id }, { template: coastV2.id },
    { template: coastV3.id }, { template: coastV4.id }, { template: coastV5.id }, { template: coastV6.id }, { template: coastV7.id }, { template: coastV8.id }, { template: coastV9.id }, { template: coastV10.id }, { template: 'polite-coast@12' }, { source: 'private-world' },
    { camera: {} }, { clock: { epoch: 1 } }, { nodes: [] }]) {
    await post({ ...request, worldManifest: { ...worldManifest, ...patch } }, 422);
  }
  const { world } = await publishWorldTemplate(origin, pack, { slug: request.slug }, transport(token));
  assert.equal(world.mode, 'private');
  assert.equal(world.dataLicenseTier, 'private_strict');
  assert.equal(world.template.id, COAST.id);
  const principal = { kind: 'human', userId: user.id };
  assert(store.getAgentChunk({ worldSlug: world.slug, principal, chunkId: 'c_0_0' }).items.length > 0);
  // A private copy's skill.md stays closed to guests and never carries the public template selection line.
  const privateSkill = origin + '/api/v4/gai/v4/worlds/' + world.slug + '/skill.md';
  assert.equal((await fetch(privateSkill)).status, 401);
  const ownSkill = await fetch(privateSkill, { headers: { authorization: 'Bearer ' + token } });
  assert.equal(ownSkill.status, 200);
  assert.doesNotMatch(await ownSkill.text(), /worldTemplates|public\/features|polite-coast@/);
  await api('/api/v4/public/world/personal/head.json', null, null, 404);
  await api('/api/v4/public/world/personal/render-1.json', null, null, 404);
  assert(!(await api('/api/v4/worlds')).worlds.some(w => w.slug === world.slug));
  const other = await owner('blank@example.org');
  const blank = (await post({ selfServe: true, slug: 'empty' }, 201, other.token)).world;
  assert.equal(blank.template, undefined);
  assert.equal(blank.litPlots, 0);
  const off = createUgcStore({ ...config, selfServeWorlds: false });
  assert.equal(off.publicFeatures().worldTemplates, undefined);
  assert.throws(() => off.getPublicWorldTemplate(COAST.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV1.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV2.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV3.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV4.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV5.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV6.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV7.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV8.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV9.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
  assert.throws(() => off.getPublicWorldTemplate(coastV10.id), { code: 'WORLD_TEMPLATE_NOT_FOUND' });
});

test('public commits accept each coast batch and reject both excessive op counts and oversized bodies', async t => {
  const { api, owner, origin } = await start(t);
  const { token } = await owner('publish@example.org');
  const slug = 'ordinary';
  const names = {en:'Moon Bay',ja:'月の入り江','zh-CN':'月湾'};
  const created = await api('/api/v4/worlds', token, {selfServe:true, slug, mode:'open', openConsent:consent,
    nameI18n:{...names,invalid:null}}, 201);
  assert.deepEqual(created.world.nameI18n,names);
  assert.deepEqual((await api('/api/v4/public/world/'+slug+'/head.json')).nameI18n,names);
  const batches = templateBatches(await readWorldTemplate(origin));
  const path = '/api/v4/gai/v4/worlds/' + slug + '/commits';
  const all = { requestId: 'whole', ops: batches.flatMap(batch => batch.ops) };
  // The complete default (v11) scene exceeds the HTTP limit before op validation runs.
  // Exercise the op limit separately with a small body, then replay each real batch.
  const tooMany = { requestId: 'count', ops: all.ops.slice(0, 129) };
  assert.equal(tooMany.ops.length, 129);
  assert.equal((await api(path, token, tooMany, 422)).error.code, 'OPS_LIMIT_EXCEEDED');
  assert.equal((await api(path, token, all, 413)).error.code, 'PAYLOAD_TOO_LARGE');
  for (const { chunkId, ops } of batches) await api(path, token, { requestId: 'template-' + chunkId, ops });
  assert.equal((await render(api, slug)).nodes.length, source().nodes.length);
});

test('Moon Bay is a second public, reproducible map even when creating personal worlds is disabled', async t => {
  const { api, origin } = await start(t, { selfServeWorlds: false });
  const slug = MOON_BAY.sourceWorldSlug;
  const { worlds } = await api('/api/v4/worlds');
  assert.deepEqual(worlds.filter(w => w.official).map(w => w.slug), [COAST.sourceWorldSlug, slug]);
  const pack = await readWorldTemplate(origin, fetch, MOON_BAY.id);
  const caps = await api('/gai/v5/capabilities');
  assert.equal(caps.worldTemplates, undefined);
  assert.deepEqual(caps.publicReleases, [MOON_BAY, MOON_V1]);
  assert.equal(templateDigest(pack), MOON_BAY.sha256);
  assert.throws(() => verifyWorldTemplate(pack, { ...caps, haven: null }), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  assert.throws(() => verifyWorldTemplate({ ...pack, spawn: [0, 0, 0] }, caps), { code: 'WORLD_TEMPLATE_UNAVAILABLE' });
  const { head, nodes } = await render(api, slug);
  assert.equal(head.official, true);
  assert.deepEqual(head.spawn, [8, 4, 26]);
  assert.equal(head.template.id, MOON_BAY.id);
  assert.equal(head.milestones.nextUnlock, null);
  const {loadWorldScene}=await import('../../src/ugc/world-scene.js');
  const firstVisit=await loadWorldScene({...head,slug,visibility:'open',publishedRev:1},false,
    (url,opts)=>fetch(new URL(url,origin),opts));
  assert(firstVisit.nodes.some(n=>n.id==='moon_organ'));
  assert.equal(head.template.environment.seaLevelM, 1.4);
  assert.equal(head.template.environment.basin, 'sound');
  assert.deepEqual(head.claimedParcels, pack.batches.map(b => b.parcelId).sort());
  assert(!head.claimedParcels.includes(MOON_FRONTIER));
  assert.deepEqual(nodes.map(n => n.id).sort(), pack.batches.flatMap(b => b.nodes.map(n => n.id)).sort());
  const clock = await api('/gai/v5/worlds/' + slug + '/clock');
  assert.equal(clock.tide.periodSec, 1800);
  assert.equal(clock.tide.ampM, 1.9);
  assert.equal(clock.cycleSec, 7200);
  assert.notDeepEqual((await api('/gai/v5/worlds/polite-coast/clock')).tide, clock.tide);
  for (const lang of ['en', 'zh-CN', 'ja']) {
    const skill = await fetch(origin + '/worlds/' + slug + '/skill.md?lang=' + lang + '&section=bootstrap');
    assert.equal(skill.status, 200);
    const text = await skill.text();
    assert(Buffer.byteLength(text) <= 2048);
    assert.match(text, /moon-bay-guide\.md/);
    assert.match(text, /moon-bay-recipe\.mjs/);
    assert.match(text, /--world moon-bay/);
    const full=await (await fetch(origin+'/worlds/'+slug+'/skill.md?lang='+lang)).text();
    assert.doesNotMatch(full,/14\.2|Sunset Pier/);
    assert.match(full,/mean sea y=1\.4 m/);
    assert.match(full,/"kind":"quay"/);
    assert.match(full,/"p":\[40,0,24\]/);
  }
  const recipe = await (await fetch(origin + '/moon-bay-recipe.mjs')).text();
  assert.match(recipe, /\.\/harbor-recipe\.mjs/);
  assert.doesNotMatch(recipe, /\.\.\//);
  assert.equal((await fetch(origin + '/world-template.mjs')).status, 200);
  assert.equal((await fetch(origin + '/art-desk/worlds/moon-bay/recipe.mjs')).status, 404);
  const tool = fileURLToPath(new URL('../../tools/world-template.mjs', import.meta.url));
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'moon-export-')), 'bay.json');
  for (const command of ['export', 'verify']) {
    const { stdout } = await promisify(execFile)(process.execPath, [tool, command, origin, file, MOON_BAY.id]);
    assert(stdout.includes(MOON_BAY.sha256));
  }
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), pack);
});

test('Moon Bay copies isolate claims, rights, clock and machine state, including after restart', async t => {
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'moon-copy-')), 'state.json');
  const { api, owner, origin, transport, store } = await start(t, { snapshotPath });
  const { token, user } = await owner('tide@example.org');
  const sourceSlug = MOON_BAY.sourceWorldSlug;
  const slug = 'my-bay';
  const pack = await readWorldTemplate(origin, fetch, MOON_BAY.id);
  const manifest = { version: MOON_BAY.version, template: MOON_BAY.id };
  const request = { selfServe: true, slug, worldManifest: manifest, mode: 'open', openConsent: consent };
  const post = (patch, code) => api('/api/v4/worlds', token, { ...request, ...patch }, code);
  await post({ mode: 'private' }, 403);
  await post({ selfServe: false }, 403);
  await post({ openConsent: null }, 422);
  await post({ worldManifest: { ...manifest, firstMoon: true } }, 422);
  await post({ slug: sourceSlug }, 409);
  const { world } = await publishWorldTemplate(origin, pack, { slug, mode: 'open', openConsent: consent }, transport(token));
  assert(!world.official);
  assert.equal(world.litPlots, pack.batches.length);
  assert.deepEqual(store.worldClock(slug).tide, store.worldClock(sourceSlug).tide);
  assert.equal(store.worldClock(slug).seed, slug);
  const { head, nodes } = await render(api, slug);
  assert(!head.official);
  const clockwork = nodes.find(n => n.id === 'orrery');
  assert.equal(clockwork.meta.attribution.ownerId, user.id);
  assert.equal(clockwork.meta.lineage.sourceTemplate, MOON_BAY.id);
  assert(!clockwork.meta.allowRemix);
  const claim = '/api/v4/worlds/' + slug + '/parcels/claim';
  assert.equal((await api(claim, token, { gx: 2, gz: -1 }, 403)).error.code, 'FIRST_MOON_REQUIRED');
  await api(claim, token, { gx: 0, gz: -1 }, 409);
  const owned = await api(claim, token, { gx: 17, gz: 17 }, 201);
  assert.equal(owned.quota.used, 1);
  await api(claim, token, { gx: 18, gz: 17 }, 403);
  const commit = s => '/api/v4/gai/v4/worlds/' + s + '/commits';
  for (const [id, p, parcelId] of [['direct', [40, 0, -8], 'p_17_17'], ['forged', [272, 0, 272], MOON_FRONTIER]]) {
    const node = { id, kind: 'box', transform: { p }, meta: { parcelId, workId: 'test_' + id } };
    const denied = await api(commit(slug), token, { requestId: id, ops: [{ op: 'add', node }] }, 403);
    assert.equal(denied.error.code, 'FIRST_MOON_REQUIRED');
  }
  const patch = { requestId: 'new-name', ops: [{ op: 'patch', id: 'orrery', patch: { name: 'my-orrery' } }] };
  await api(commit(sourceSlug), token, patch, 403);
  await api(commit(slug), token, patch);
  const v5 = s => '/gai/v5/worlds/' + s;
  const menu = async s => (await api(v5(s) + '/machines?nodeId=orrery')).items[0];
  const item = await menu(slug);
  const payload = { kind: 'world.interact', requestId: 'my-weather', expected: item.expected,
    args: { nodeId: item.nodeId, event: 'send_sun' } };
  const scopes = ['world:read', 'scene:commit', 'play.act'];
  const { deviceCode, userCode } = await api('/api/v4/auth/device/code', null, { scopes, worldSlug: slug });
  await api('/api/v4/auth/device/approve', token, { scopes, worldSlug: slug, userCode });
  const { accessToken } = await api('/api/v4/auth/device/token', null, { deviceCode });
  assert.deepEqual((await api('/api/v4/worlds', accessToken)).worlds.map(w => w.slug), [slug]);
  const stateUrl = '/api/v4/gai/v4/worlds/' + slug + '/state?format=json';
  const compact = await api(stateUrl, accessToken);
  assert.equal(compact.ownedParcels.length, 8);
  assert.equal(compact.ownedParcels[0], 'p_17_17');
  assert.equal(compact.hasMore, true);
  assert.equal(compact.next.ownedParcels, '/api/v4/worlds/' + slug + '/parcels/mine');
  const all = (await api(compact.next.ownedParcels, accessToken)).parcelIds;
  assert.equal(all.length, pack.batches.length + 1);
  const lastLot = pack.batches.at(-1).parcelId;
  assert(!compact.ownedParcels.includes(lastLot));
  const detail = await api(stateUrl + '&view=parcel&parcel=' + lastLot, accessToken);
  assert.equal(detail.ownedParcels[0], lastLot);
  assert.equal(detail.ownedParcels.length, 8);
  const visitor = await owner('elsewhere@example.org');
  const other = await api(stateUrl + '&view=parcel&parcel=' + lastLot, visitor.token);
  assert.deepEqual(other.ownedParcels, []);
  assert(!other.next.ownedParcels);
  await api('/api/v4/worlds/' + sourceSlug + '/parcels/mine', accessToken, null, 403);
  await api(v5(sourceSlug) + '/act', accessToken, payload, 403);
  await api(v5(slug) + '/act', accessToken, payload);
  assert.deepEqual((await menu(slug)).actions, ['grow_gold']);
  assert.deepEqual((await menu(sourceSlug)).actions, ['send_sun', 'send_rain']);
  await store.flushPersistence();
  const resumed = await start(t, { snapshotPath });
  const restored = await render(resumed.api, slug);
  assert.equal(restored.nodes.find(n => n.id === 'orrery').name, 'my-orrery');
  assert(restored.head.claimedParcels.includes('p_17_17'));
  assert.deepEqual((await resumed.api(v5(slug) + '/machines?nodeId=orrery')).items[0].actions, ['grow_gold']);
  assert.equal((await render(resumed.api, sourceSlug)).head.publishedRev, 1);
});

test('an old private world with a matching slug is neither adopted nor replaced on startup', async t => {
  const slug = MOON_BAY.sourceWorldSlug;
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'moon-legacy-')), 'state.json');
  const original = { id: 'w_old', slug, name: 'private-not-an-official-map', ownerId: 'original',
    totalPlots: 64, createdAt: new Date(0).toISOString(), publishedRev: 7, mode: 'private', dataLicenseTier: 'private_strict' };
  fs.writeFileSync(snapshotPath, JSON.stringify({ worlds: [[slug, original]] }));
  const { store, api } = await start(t, { snapshotPath });
  const current = store.getWorld(slug, { kind: 'human', userId: original.ownerId });
  assert.equal(current.id, original.id);
  assert.equal(current.publishedRev, 7);
  assert(!current.official && !current.template);
  assert(!(await api('/api/v4/worlds')).worlds.some(w => w.slug === slug));
  await api('/api/v4/public/world/' + slug + '/head.json', null, null, 404);
});

test('pre-existing snapshots install the second official map atomically and only once', async t => {
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'moon-upgrade-')), 'state.json');
  const legacy = { id: 'w_polite_coast', slug: 'polite-coast', name: 'Local Coast', ownerId: 'u_ameng',
    totalPlots: 64, createdAt: new Date(0).toISOString(), publishedRev: 48, mode: 'open', dataLicenseTier: 'open_trainable' };
  fs.writeFileSync(snapshotPath, JSON.stringify({ worlds: [[legacy.slug, legacy]],
    users: [[legacy.ownerId, { id: legacy.ownerId, displayName: 'Coast' }]] }));
  const initial = createUgcStore({ ...config, snapshotPath });
  const first = initial.getPublicHead(MOON_BAY.sourceWorldSlug);
  await initial.currentWriteBarrier();
  const persisted = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  assert.deepEqual(persisted.worlds.find(([id]) => id === legacy.slug)[1], legacy);
  assert.equal(persisted.parcelCells.length, first.claimedParcels.length);
  const restored = createUgcStore({ ...config, snapshotPath, now: () => Date.now() + 7200000 });
  assert.equal(restored.listWorlds().length, 2);
  assert.deepEqual(restored.getPublicHead(MOON_BAY.sourceWorldSlug), first);
  await restored.flushPersistence();
});

test('Moon Bay opens only after seven owners, persists and accepts a new public quay', async t => {
  const snapshotPath=path.join(mkdtempSync(path.join(tmpdir(),'moon-night-')),'bay.json');
  const {origin,store,api,owner}=await start(t,{snapshotPath});
  const slug=MOON_BAY.sourceWorldSlug;
  const scope='/api/v4/gai/v5/worlds/'+slug;
  const read=async()=> (await api(scope+'/machines?nodeId=moon_organ')).items[0];
  const claim='/api/v4/worlds/'+slug+'/parcels/claim';
  const {token:builder}=await owner('shipwright@example.org');
  assert.equal((await api(claim,builder,{gx:2,gz:-1},403)).error.code,'FIRST_MOON_REQUIRED');
  let item=await read();
  const first=(await owner('chime0@example.org')).token;
  const strike=(token,event,requestId,code=200)=>api(scope+'/act',token,
    {kind:'world.interact',requestId,expected:item.expected,args:{nodeId:item.nodeId,event}},code);
  item=(await strike(first,'moon','note')).item;
  assert.equal(item.visual,'high');
  for (let i=0;i<7;i++) {
    const token=i===0?first:(await owner('chime'+i+'@example.org')).token;
    item=(await strike(token,'kindle','light'+i)).item;
    assert.deepEqual(item.chorus,{event:'kindle',count:i+1,goal:7});
    assert.equal(item.visual,'high');
    assert.equal(item.actions.includes('kindle'),i<6);
    if (i===0) assert.equal((await strike(first,'kindle','duplicate',409)).error.code,'CHORUS_ALREADY_JOINED');
    if (i===5) await api(claim,builder,{gx:2,gz:-1},403);
  }
  assert.equal((await api('/api/v4/worlds')).worlds.find(w=>w.slug===slug).firstMoon,true);
  assert.equal((await fetch(origin+'/moon-bay-guide.md')).status,200);
  await store.flushPersistence();
  const after=await start(t,{snapshotPath});
  assert.equal((await after.api(scope+'/machines?nodeId=moon_organ')).items[0].chorus.count,7);
  const {token}=await after.owner('islander@example.org');
  const scopes=['world:read','scene:commit'];
  const {deviceCode,userCode}=await after.api('/api/v4/auth/device/code',null,{scopes,worldSlug:slug});
  await after.api('/api/v4/auth/device/approve',token,{userCode,scopes,worldSlug:slug});
  const {accessToken}=await after.api('/api/v4/auth/device/token',null,{deviceCode});
  await after.api(claim,accessToken,{gx:2,gz:-1},201);
  const node={id:'new_pier',kind:'box',transform:{p:[40,0,-8]},params:{size:[16,4,16],
    haven:{kind:'quay',seed:2,tint:'#787377'}},meta:{workId:'new_shore',parcelId:MOON_FRONTIER}};
  await after.api('/api/v4/gai/v4/worlds/'+slug+'/commits',accessToken,
    {requestId:'island-open',ops:[{op:'add',node}]});
  assert((await render(after.api,slug)).nodes.some(n=>n.id===node.id));
  await after.store.flushPersistence();
});

test('a public client can select an empty bank, publish a workshop and keep another owner out',async t=>{
  const {api,origin,owner}=await start(t);
  const {openBanks}=await import('../../worlds/moon-bay/recipe.mjs');
  const slug='moon-bay';
  const v1=await readWorldTemplate(origin,fetch,MOON_V1.id);
  assert.equal(templateDigest(v1),'89b9836649826f436f28c2b8594bd80265fb8bdd436a4258dfa208ec305f2a91');
  assert.equal(v1.environment.commons,undefined);
  const {token}=await owner('maker@example.org');
  const {token:visitor}=await owner('guest@example.org');
  const scopes=['world:read','scene:commit'];
  const {deviceCode,userCode}=await api('/api/v4/auth/device/code',null,{scopes,worldSlug:slug});
  await api('/api/v4/auth/device/approve',token,{userCode,scopes,worldSlug:slug});
  const {accessToken}=await api('/api/v4/auth/device/token',null,{deviceCode});
  const banks=async()=>openBanks((await render(api,slug)).head);
  const free=await banks();
  assert.equal(free.length,40);
  const {gx,gz,center,parcelId}=free.find(x=>x.parcelId==='p_-2_1');
  assert.deepEqual(center,[-24,4,24]);
  const claim='/api/v4/worlds/'+slug+'/parcels/claim';
  const commit='/api/v4/gai/v4/worlds/'+slug+'/commits';
  const node={id:'studio',kind:'box',transform:{p:center},params:{size:[10,12,10],
    haven:{kind:'lodge',seed:419,tint:'#765734'}},meta:{workId:'studio_irl',parcelId}};
  await api(claim,accessToken,{gx,gz},201);
  assert.equal((await banks()).length,39);
  await api(claim,visitor,{gx,gz},409);
  await api(commit,accessToken,{requestId:'new-workshop',ops:[{op:'add',node}]});
  const patch={requestId:'edit-workshop',ops:[{op:'patch',id:node.id,patch:{name:'new-name'}}]};
  await api(commit,visitor,patch,403);
  await api(commit,accessToken,patch);
  const built=(await render(api,slug)).nodes.find(n=>n.id===node.id);
  assert.equal(built.name,'new-name');
  assert.equal(built.meta.parcelId,parcelId);
  assert(!(await banks()).some(c=>c.parcelId===parcelId));
  const legacy=await api('/api/v4/worlds',visitor,{selfServe:true,slug:'moon-historical',mode:'open',
    openConsent:consent,worldManifest:{template:MOON_V1.id,version:1}},201);
  assert.equal(legacy.world.template.id,MOON_V1.id);
  assert.equal((await render(api,'moon-historical')).head.claimedParcels.length,27);
});
