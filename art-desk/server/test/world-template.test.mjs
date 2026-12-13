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
  COAST, MOON_BAY, MOON_V1, MOON_FRONTIER, readWorldTemplate, publishWorldTemplate, verifyWorldTemplate, templateBatches, templateDigest,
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
