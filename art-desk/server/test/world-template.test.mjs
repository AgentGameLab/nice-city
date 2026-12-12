import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs, { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from '../server.mjs';
import { createUgcStore, DEFAULT_CONSENT_VERSION } from '../lib/ugc-store.mjs';
import {
  COAST, readWorldTemplate, publishWorldTemplate, verifyWorldTemplate, templateBatches, templateDigest,
} from '../../tools/world-template.mjs';

const source = () => JSON.parse(readFileSync(new URL('../../scenes/polite-coast.json', import.meta.url), 'utf8'));
const consent = { accepted: true, version: DEFAULT_CONSENT_VERSION };
const worldManifest = { version: 1, template: COAST.id };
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
  assert.deepEqual(caps.worldTemplates, (await api('/api/v4/public/features')).worldTemplates);
  assert.deepEqual(caps.worldTemplates[1], COAST);
  const pack = await readWorldTemplate(origin);
  assert.equal(templateDigest(pack), COAST.sha256);
  assert.equal(pack.sourceSha256, templateDigest(source()));
  assert.deepEqual(pack.camera, source().camera);
  assert.equal(pack.assets.length, 17);
  assert(pack.assets.every(a => a.license === 'CC0' && a.licenseHash && a.contentSha256 && a.sourceUrl));
  assert.equal(pack.batches.length, 18);
  const nodes = pack.batches.flatMap(batch => batch.nodes);
  assert.equal(nodes.length, source().nodes.length);
  assert.equal(new Set(nodes.map(n => n.meta.workId).filter(Boolean)).size, 9);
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
  await api('/api/v4/public/templates/polite-coast@2.json', null, null, 404);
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
  for (const patch of [{ version: 2 }, { template: 'polite-coast@2' }, { source: 'private-world' },
    { camera: {} }, { clock: { epoch: 1 } }, { nodes: [] }]) {
    await post({ ...request, worldManifest: { ...worldManifest, ...patch } }, 422);
  }
  const { world } = await publishWorldTemplate(origin, pack, { slug: request.slug }, transport(token));
  assert.equal(world.mode, 'private');
  assert.equal(world.dataLicenseTier, 'private_strict');
  assert.equal(world.template.id, COAST.id);
  const principal = { kind: 'human', userId: user.id };
  assert(store.getAgentChunk({ worldSlug: world.slug, principal, chunkId: 'c_0_0' }).items.length > 0);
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
});

test('every batch also passes ordinary public commit validation, one oversized commit does not', async t => {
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
  assert.equal((await api(path, token, all, 422)).error.code, 'OPS_LIMIT_EXCEEDED');
  for (const { chunkId, ops } of batches) await api(path, token, { requestId: 'template-' + chunkId, ops });
  assert.equal((await render(api, slug)).nodes.length, source().nodes.length);
});
