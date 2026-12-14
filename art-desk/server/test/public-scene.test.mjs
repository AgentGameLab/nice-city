import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from '../server.mjs';
import { loadWorldHead, loadWorldScene, loadWorldDelta, prefetchPublicScene } from '../../src/ugc/world-scene.js';
import { keepScenePrefetch } from '../../src/ugc/world-shell.js';
import { HAVEN_CAPABILITIES, validateSceneGeometry } from '../../tools/wishdesk-contract.mjs';
import { preflightWork } from '../../tools/wishdesk-connect.mjs';

const world = 'tidal-lab';
const root = `/api/v4/public/world/${world}/`;
const api = (slug) => `/gai/v4/worlds/${slug}`;
const publicWork = (id, x, kind = 'box') => ({
  id, name: id, kind, transform: { p: [x, 0, 2] }, meta: { workId: id, parcelId: `p_${Math.floor(x / 16)}_0` },
});
const add = (node) => ({ op: 'add', node });
const patch = (id, value) => ({ op: 'patch', id, patch: value });

async function start(t, now) {
  const server = await createServer({ publicMode: true, allowDemoLogin: true, privateBetaLock: false, ugcSnapshotPath: '', now });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let seq = 0;
  async function json(path, token, data, expected = 200) {
    const res = await fetch(origin + '/api/v4' + path, {
      method: data === undefined ? 'GET' : 'POST',
      body: JSON.stringify(data),
      headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
    });
    const body = await res.json();
    assert.equal(res.status, expected, path + ' ' + body.error?.code);
    return body;
  }
  const login = async (userId) => (await json('/auth/demo-login', null, { userId, verifiedArchitect: userId === 'Builder' })).token;
  const owner = await login('Builder');
  const guest = await login('Neighbor');
  await json('/worlds', owner, { slug: world, mode: 'open' }, 201);
  const connect = async (slug, token, extraScopes = []) => {
    const pair = await json('/auth/device/code', null, { agentName: 'Tide', scopes: ['world:read', 'scene:commit', 'ticket:claim', 'wish:read', ...extraScopes] });
    await json('/auth/device/approve', token, { userCode: pair.userCode, worldSlug: slug });
    return (await json('/auth/device/token', null, { deviceCode: pair.deviceCode })).accessToken;
  };
  const agent = await connect(world, owner);
  const claim = (slug, token, gx) => json(`/worlds/${slug}/parcels/claim`, token, { gx, gz: 0 }, 201);
  const commit = (ops, token = agent, slug = world, status = 200) =>
    json(`${api(slug)}/commits`, token, { requestId: 'public-' + (++seq), ops }, status);
  const request = (path, options) => fetch(origin + path, options);
  const reads = [];
  const visitor = (path, options) => {
    assert.equal(options.credentials, 'omit');
    assert.ok(path.startsWith('/api/v4/public/world/') || ['/art-desk/bases/lot.json', '/art-desk/scenes/polite-coast.json'].includes(path));
    reads.push(path);
    return request(path, options);
  };
  return { request, json, visitor, reads, owner, guest, agent, commit, claim, connect };
}

const havenNode = (kind, id = kind, gx = 0, gz = 0) => ({
  kind: 'box', id, transform: { p: [gx*16 + 8, 0, gz*16 + 8] },
  params: { size: [...HAVEN_CAPABILITIES.components[kind].size], haven: { kind, seed: 9, tint: '#884422' } },
  meta: { parcelId: `p_${gx}_${gz}`, workId: id },
});

test('nc-haven/1 · all components, swept bounds and cumulative geometry reserves', async () => {
  for (const [kind, spec] of Object.entries(HAVEN_CAPABILITIES.components)) {
    const node = havenNode(kind, kind, -1, -1);
    node.transform.r = [0,90,0];
    const checked = await preflightWork({ ops:[add(node)] });
    assert.equal(checked.ok, true, JSON.stringify(checked.issues));
    const { chunks, parcels } = checked.stats;
    assert.deepEqual(Object.keys(chunks), ['c_-1_-1']);
    assert.equal(chunks['c_-1_-1'].havenTriangles, spec.triangles);
    assert.equal(parcels['p_-1_-1'].havenDrawCalls, spec.drawCalls);
    assert.equal(parcels['p_-1_-1'].triangles, 12);
    assert.equal(parcels['p_-1_-1'].drawCalls, 1);
  }
  const spire = havenNode('spire');
  spire.params.size = [1.75,32,8];
  assert.equal((await preflightWork({ ops:[add(spire)] })).ok, true);
  const quay = havenNode('quay');
  quay.transform.r = [0,45,0];
  assert.equal(validateSceneGeometry({ nodes:[quay] }).errors[0].code, 'HAVEN_BOUNDS');
  quay.transform.r = [0,0,0];
  quay.meta.behaviors = [{ type:'reaction', turn:90 }];
  assert.equal(validateSceneGeometry({ nodes:[quay] }).errors[0].code, 'HAVEN_BOUNDS');
  const over = (kind, count) => validateSceneGeometry({ nodes:Array.from({length:count}, (_,i) =>
    havenNode(kind, 'part'+i, (i%16)%4, Math.floor((i%16)/4))) });
  assert.equal(over('lodge', 19).errors[0].code, 'CHUNK_HAVEN_TRIANGLE_LIMIT_EXCEEDED');
  assert.equal(over('house', 31).errors[0].code, 'CHUNK_HAVEN_DRAW_CALL_LIMIT_EXCEEDED');
});

test('nc-haven/1 · publish from the public guide, verify grants and read both owners through the client', async t => {
  let clock = Date.now();
  const { owner, guest, agent, connect, json, request, visitor, claim, commit } = await start(t, () => clock);
  const second = await connect(world, guest, ['comment:write']);
  for (const section of ['full','bootstrap','primitives']) {
    const skill = await request(`/worlds/${world}/skill.md?section=${section}`);
    assert.equal(skill.status, 200);
    assert.match(await skill.text(), /nc-haven\/1.*\/haven-guide\.md/);
  }
  const caps = (await json('/gai/v5/capabilities')).haven;
  assert.deepEqual((await json(api(world) + '/primitives/box', agent)).haven, caps);
  const guide = await request(caps.guide);
  assert.equal(guide.status, 200);
  const [draft, diff] = [...(await guide.text()).matchAll(/```json\s+([\s\S]*?)\s+```/g)].map(m => JSON.parse(m[1]));
  assert.equal((await preflightWork(draft)).ok, true);
  assert.equal((await commit(draft.ops, agent, world, 403)).error.code, 'PARCEL_EDIT_FORBIDDEN');
  await claim(world, owner, 0);
  await claim(world, guest, 1);
  assert.equal((await commit(draft.ops, second, world, 403)).error.code, 'PARCEL_EDIT_FORBIDDEN');
  const initial = await commit(draft.ops);
  const read = async () => loadWorldScene(await loadWorldHead(world, visitor), false, visitor);
  const original = await read();
  for (const {node} of draft.ops) assert.deepEqual(original.nodes.find(n=>n.id===node.id).params, node.params);
  const work = `/worlds/${world}/works/harbor`;
  const remix = { targetWorldSlug:world, targetParcelId:'p_1_0', sourceRev:1 };
  assert.equal((await json(work+'/remix', second, remix, 403)).error.code, 'REMIX_NOT_ALLOWED');
  assert.equal((await commit(diff.ops, second, world, 403)).error.code, 'WORK_EDIT_REQUIRES_APPROVAL');
  const proposal = { kind:'collab_request', proposedDiff:diff, body:'Adjust the relic', baseSubjectRev:1 };
  const propose = async () => {
    const {comment} = await json(work+'/comments', second, proposal, 201);
    const path = `/worlds/${world}/comments/${comment.id}`;
    const preview = await json(path+'/preview', owner);
    assert.deepEqual(preview.ops, diff.ops);
    assert.equal(preview.baseSubjectRev, proposal.baseSubjectRev);
    const approve = { decision:'approved', grantDurationSec:60 };
    assert.equal((await json(path+'/approve', agent, approve, 403)).error.code, 'AGENT_CANNOT_APPROVE_COLLAB');
    const {collabGrant} = await json(path+'/approve', owner, approve);
    return { path, id:collabGrant.id };
  };
  let seq = 0;
  const apply = (grant, status, ops = diff.ops) => json(api(world)+'/commits', second,
    { requestId:'relay-'+(++seq), ops, collabGrantId:grant.id }, status);
  const revoked = await propose();
  await json(revoked.path+'/approve', owner, {decision:'revoked'});
  assert.equal((await apply(revoked,403)).error.code,'COLLAB_GRANT_REVOKED');
  const expired = await propose();
  clock += 61000;
  assert.equal((await apply(expired,403)).error.code,'COLLAB_GRANT_EXPIRED');
  const stale = await propose();
  assert.equal((await loadWorldHead(world,visitor)).publishedRev, initial.publishedRev);
  await commit([patch('harbor_lodge',{meta:{allowRemix:true}})]);
  assert.equal((await apply(stale,409)).error.code,'COLLAB_BASE_CHANGED');
  assert.equal((await json(work+'/comments',second,proposal,409)).error.code,'COLLAB_BASE_CHANGED');
  proposal.baseSubjectRev = 2;
  const granted = await propose();
  const changed = structuredClone(diff.ops);
  changed[0].patch.params.haven.seed++;
  assert.equal((await apply(granted,403,changed)).error.code,'COLLAB_DIFF_HASH_MISMATCH');
  const updated = await apply(granted,200);
  assert.equal((await apply(granted,409)).error.code,'COLLAB_GRANT_ALREADY_USED');
  const delta = await loadWorldDelta(await loadWorldHead(world,visitor), false,
    { prevScene:original, sinceRev:initial.publishedRev }, visitor);
  const edited = delta.upsertNodes.find(n=>n.id==='harbor_relic');
  assert.deepEqual(edited.params.haven, diff.ops[0].patch.params.haven);
  assert.equal(edited.meta.attribution.ownerId,'Builder');
  assert.equal(edited.meta.subjectRev,3);
  assert.equal((await json(work+'/remix',second,remix,409)).error.code,'WRITE_CONFLICT');
  const fork = await json(work+'/remix',second,{...remix,sourceRev:edited.meta.subjectRev},201);
  assert.equal(fork.publishedRev, updated.publishedRev+1);
  const derived = (await read()).nodes.filter(n=>n.meta?.workId===fork.work.id);
  assert.equal(derived.length,2);
  const relic = derived.find(n=>n.params.haven.kind==='relic');
  assert.deepEqual(relic.params,edited.params);
  assert.deepEqual(relic.transform.p,[26,0,14]);
  assert.equal(relic.meta.lineage.sourceRev,3);
  assert.equal(relic.meta.attribution.ownerId,'Neighbor');
  assert.equal(relic.meta.allowRemix,false);
});

test('nc-haven/1 · reject forged recipes, size and scale tricks, portable copies and incremental overages', async t => {
  const { owner, agent, json, claim, commit, visitor } = await start(t);
  await claim(world,owner,0);
  const valid = havenNode('lodge');
  const grip = { id:'hand', pose:'hold', p:[0,0,0], r:[0,0,0], cap:1 };
  for (const [mutate,code] of [
    [n=>n.params.haven.seed=-1,'HAVEN_SEED'],
    [n=>n.params.haven.seed=Number.MAX_SAFE_INTEGER+1,'HAVEN_SEED'],
    [n=>n.params.haven.tint='#123','HAVEN_TINT'],
    [n=>n.params.haven.kind='toString','HAVEN_KIND'],
    [n=>n.params.haven.triangles=0,'HAVEN_SCHEMA'],
    [n=>n.params.pack={},'HAVEN_SCHEMA'],
    [n=>n.params.finish='tile','HAVEN_SCHEMA'],
    [n=>n.params.size=[.02,.02,.02],'HAVEN_SIZE'],
    [n=>n.transform.s=[.01,.01,.01],'HAVEN_TRANSFORM'],
    [n=>n.transform.r=[0,0,1],'HAVEN_TRANSFORM'],
    [n=>n.transform.p=[3,0,8],'HAVEN_BOUNDS'],
    [n=>n.meta.parcelId='p_1_0','HAVEN_BINDING'],
    [n=>n.meta.grips=[grip],'INVALID_GRIP'],
  ]) {
    const item = structuredClone(valid);
    mutate(item);
    assert.equal(validateSceneGeometry({nodes:[item]}).errors[0]?.code,code);
    assert.equal((await commit([add(item)],owner,world,422)).error.code,code);
  }
  const withSlot = havenNode('relic');
  withSlot.meta.slots = [{ id:'stand',p:[0,1,0],size:[1,1,1],max:1,accepts:['hold'],policy:'open' }];
  assert.equal((await commit([add(withSlot)],agent,world,403)).error.code,'SCOPE_DENIED');
  await commit([add(withSlot)],owner);
  const life = await json('/gai/v5/worlds/'+world+'/life?nodeId=relic',owner);
  assert.equal(life.items[0].slots[0].id,'stand');
  await commit([add(valid)]);
  const second = await commit([add(havenNode('lodge','next'))]);
  const over = await commit([add(havenNode('grove'))],agent,world,422);
  assert.equal(over.error.code,'PARCEL_HAVEN_TRIANGLE_LIMIT_EXCEEDED');
  const {relic,lodge,grove}=HAVEN_CAPABILITIES.components;
  assert.equal(over.error.details.actual,relic.triangles+2*lodge.triangles+grove.triangles);
  assert.equal((await commit([patch('lodge',{params:{size:[1,1,1]}})],agent,world,422)).error.code,'HAVEN_SIZE');
  assert.equal((await loadWorldHead(world,visitor)).publishedRev,second.publishedRev);
  await commit([add(havenNode('grove')), {op:'remove',id:'next'}]);
  await json('/worlds',owner,{ slug:'studio-haven', mode:'private' },201);
  await commit([add(valid)],owner,'studio-haven');
  assert.equal((await commit([patch('lodge',{params:{size:[1,1,1]}})],owner,'studio-haven',422)).error.code,'HAVEN_SIZE');
});

test('a template supplies its own starting camera, without changing blank worlds', async () => {
  const lot = {camera:{pos:[1,4,3],target:[0,0,0],fov:45},nodes:[]};
  const camera = {pos:[18,19,12],target:[7,15,1],fov:51};
  const read = template => loadWorldScene({slug:'new-coast',template},false,async()=>Response.json(lot));
  assert.deepEqual((await read({camera})).camera,camera);
  assert.deepEqual((await read()).camera,lot.camera);
  assert.deepEqual((await read({camera:{...camera,pos:[10]}})).camera,lot.camera);
});

test('T5/T7 · separate author clients subscribe, disconnect and recover without rewriting the subscriber', async t => {
  const { owner, guest, agent, connect, commit, claim, json, visitor, request } = await start(t);
  const second = await connect(world, guest);
  const feed = '/gai/v5/worlds/' + world + '/signals';
  assert.deepEqual((await json('/gai/v5/capabilities')).signals.limits, {emit:4, listen:8, perSecond:2});
  await json(feed, null, undefined, 401);
  await claim(world, owner, 0);
  await claim(world, guest, 4);
  const source = publicWork('well', 2);
  source.meta.behaviors = [{ type: 'reaction', emit: 'water' }];
  const listener = publicWork('garden', 66);
  listener.meta.behaviors = [{ type: 'reaction', listen: 'well/water', lift: 1 }];
  await commit([add(source)]);
  const failed = await commit([add(listener)], second, world, 422);
  assert.equal(failed.error.code, 'LISTEN_FALLBACK_REQUIRED');
  listener.meta.behaviors[0].fallback = 'active';
  const installed = await commit([add(listener)], second);
  const head = () => loadWorldHead(world, visitor);
  const before = await loadWorldScene(await head(), false, visitor);
  const prior = before.nodes.find(node => node.id === listener.id);
  assert.equal(prior.meta.signalStatus, 'connected');
  assert.equal(prior.meta.behaviors[0].fallback, 'active');
  assert.deepEqual((await json(feed, guest)).items, []);
  const route = api(world) + '/chunks/c_1_0';
  assert.equal((await json(route, agent)).items[0].node.meta.signalStatus, 'connected');
  const stream = await request('/api/v4' + api(world) + '/events', {
    headers: { authorization: 'Bearer ' + second }, signal: AbortSignal.timeout(5000),
  });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  let received = '';
  try {
    await commit([patch(source.id, {meta:{behaviors:[{type:'reaction',emit:'ocean'}]}})]);
    while (!received.includes('event: signal')) {
      const packet = await reader.read();
      assert.equal(packet.done, false);
      received += new TextDecoder().decode(packet.value);
    }
    assert.match(received, /fact-signalFallback/);
    assert.doesNotMatch(received, /Builder|Neighbor/);
  } finally { await reader.cancel(); }
  const after = await loadWorldDelta(await head(), false, { sinceRev: installed.publishedRev, prevScene: before }, visitor);
  const next = after.upsertNodes.find(node => node.id === listener.id);
  assert.equal(next.meta.signalStatus, 'fallback');
  assert.equal(next.meta.subjectRev, prior.meta.subjectRev);
  assert.equal((await json(route, agent)).items[0].node.meta.signalStatus, 'fallback');
  assert.equal((await json(api(world) + '/chunks/c_0_0', second)).items[0].node.meta.subjectRev, 2);
  const response = await request(feed, {headers:{authorization:'Bearer ' + guest}});
  assert.match(response.headers.get('cache-control'), /no-store/);
  const notices = await response.json();
  assert.equal(notices.items[0].status, 'fallback');
  assert.equal(notices.items[0].messageKey, 'fact-signalFallback');
  assert.doesNotMatch(JSON.stringify(notices), /ownerId|agentId|Builder|Neighbor/);
  assert.deepEqual(await json(feed, second), notices);
  assert.deepEqual((await json(feed, agent)).items, []);
  assert.deepEqual((await json(feed, owner)).items, []);
  await commit([patch(source.id, {meta:{behaviors:source.meta.behaviors}})]);
  assert.equal((await json(feed, guest)).items[0].messageKey, 'fact-signalRestored');
  await commit([patch(listener.id, {meta:{behaviors:[]}})], second);
  await commit([{ op:'remove', id:source.id }]);
  assert.deepEqual((await json(feed, guest)).items, []);
  assert.equal((await json(route, agent)).items[0].node.meta.signalStatus, undefined);
});

test('public scene · anonymous cold load, revision-pinned deltas, deletion and recovery from a stale index', async (t) => {
  const { request, visitor, reads, commit, claim, owner, guest, json, agent } = await start(t);
  await claim(world, owner, 0);
  const blank = await loadWorldScene(await loadWorldHead(world, visitor), false, visitor);
  assert.deepEqual(blank.nodes.map((node) => node.kind), ['ground']);
  const vehicle = publicWork('tide_car', 2, 'vehicle');
  vehicle.params = { drivable: true, maxSpeed: 35, style: 'buggy', designNotes: 'do-not-expose' };
  vehicle.meta = { ...vehicle.meta, allowRemix: true, shot: 'do-not-expose', subjectRev: 400,
    attribution: { ownerName: 'do-not-expose' }, lineage: { sourceWorkId: 'do-not-expose' },
    behaviors: [{ type: 'jump_pad', radius: 3, boostY: 11, boostForward: 7, notes: 'do-not-expose' },
      { type: 'proximity_bubble', text: 'Welcome!', textI18n: { ja: 'ようこそ', private: 'do-not-expose' } }] };
  vehicle.overrides = { emit: { color: '#ff2345', intensity: 2, undo: 'do-not-expose' }, draft: { hint: 'do-not-expose' } };
  const other = publicWork('wave', 73, 'sign');
  other.params = { text: 'High tide', textI18n: { en: 'High tide', ja: '満潮' }, color: { plan: 'do-not-expose' } };
  const first = await commit([add(vehicle), add(other)]);
  const head = await loadWorldHead(world, visitor);
  assert.equal(head.publishedRev, first.publishedRev);
  assert.equal(head.renderIndexUrl, root + 'render-2.json');
  const index = await (await request(head.renderIndexUrl)).json();
  assert.equal(index.chunks.length, 2);
  const firstBlock = root + 'block-' + index.chunks[0].hash + '.json';
  for (const url of [head.renderIndexUrl, firstBlock]) {
    const res = await request(url + '?ignored=1', { headers: { authorization: `Bearer ${owner}` } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control'), /^public, max-age=10/);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert.ok(bytes.length <= 256 * 1024);
    assert.doesNotMatch(bytes.toString(), /do-not-expose|"ops"|overrides|params|undo|Bearer/);
    const etag = res.headers.get('etag');
    assert.equal(etag, '"' + createHash('sha256').update(bytes).digest('hex') + '"');
    const check = await request(url, { method: 'HEAD' });
    assert.equal(check.headers.get('etag'), etag);
    assert.equal(await check.text(), '');
    assert.equal((await request(url, { headers: { 'if-none-match': etag } })).status, 304);
    assert.equal((await request(url, { method: 'POST' })).status, 405);
  }
  const load = (rev, prevScene, sinceRev, fetcher = visitor) =>
    loadWorldDelta({ slug: world, visibility: 'open', publishedRev: rev }, false, { prevScene, sinceRev }, fetcher);
  const delta = await load(2, blank, 1);
  assert.equal(delta.mode, 'delta');
  assert.equal(delta.rev, 2);
  assert.equal(delta.upsertNodes.length, 2);
  const car = delta.scene.nodes.find((n) => n.id === vehicle.id);
  assert.deepEqual(car.params, { style: 'buggy', drivable: true, maxSpeed: 35 });
  assert.deepEqual(car.meta.behaviors[0], { type: 'jump_pad', radius: 3, boostY: 11, boostForward: 7 });
  assert.deepEqual(car.meta.behaviors[1].textI18n, { ja: 'ようこそ' });
  assert.equal(car.meta.subjectRev, 1);
  assert.equal(car.meta.allowRemix, true);
  assert.equal(car.meta.attribution.ownerId, 'Builder');
  assert.equal(car.meta.attribution.agentName, 'Tide');
  assert.doesNotMatch(JSON.stringify(delta.scene), /do-not-expose/);
  const full = await loadWorldScene(head, false, visitor);
  assert.deepEqual(full.nodes, delta.scene.nodes);
  reads.length = 0;
  assert.equal((await load(2, delta.scene, 2)).mode, 'noop');
  assert.equal(reads.length, 0);
  await commit([patch(vehicle.id, { params: { maxSpeed: 21 }, meta: { allowRemix: false } })]);
  const update = await load(3, delta.scene, 2);
  assert.equal(reads.filter((url) => url.includes('/block-')).length, 1);
  assert.deepEqual(update.upsertNodes.map((node) => node.id), [vehicle.id]);
  assert.equal(update.upsertNodes[0].meta.subjectRev, 2);
  assert.equal(update.upsertNodes[0].meta.allowRemix, false);
  assert.equal(update.upsertNodes[0].params.maxSpeed, 21);
  const detail = await json(`${api(world)}/chunks/c_0_0`, agent);
  assert.equal(detail.items[0].node.meta.subjectRev, 2);
  assert.equal(detail.items[0].node.meta.allowRemix, false);
  assert.equal(detail.items[0].node.params.designNotes, 'do-not-expose');
  for (const path of ['c_0_0', 'delta?sinceRev=1']) {
    const read = await json(`${api(world)}/chunks/${path}`, guest);
    assert.doesNotMatch(JSON.stringify(read), /do-not-expose/);
    assert.deepEqual(read.items?.[0]?.node || read.upsertNodes[0], update.upsertNodes[0]);
  }
  assert.equal((await request(firstBlock)).status, 410);
  const stale = await loadWorldScene(head, false, visitor);
  assert.equal(stale.publishedRev, 3);
  assert.deepEqual(stale.nodes, update.scene.nodes);
  await commit([{ op: 'remove', id: vehicle.id }]);
  const deleted = await load(4, update.scene, 3);
  assert.deepEqual(deleted.removeIds, [vehicle.id]);
  assert.equal(deleted.scene.nodes.some((node) => node.id === vehicle.id), false);
  assert.equal((await request(`/api/v4${api(world)}/chunks/c_0_0`)).status, 401);
  await assert.rejects(load(4, update.scene, 3, () => Promise.resolve(Response.json({ format: 2 }))), /Invalid render index/);
  await assert.rejects(load(4, blank, 1, (path, opts) => path.includes('/block-')
    ? Promise.resolve(Response.json({ broken: true })) : visitor(path, opts)), /hash mismatch/);
});

test('public scene · self-hosted and flagship worlds never return private blocks or historical source data', async (t) => {
  const { owner, request, visitor, json, commit, claim } = await start(t);
  const opened = await loadWorldScene(await loadWorldHead('polite-coast', visitor), false, visitor);
  await claim('polite-coast', owner, 14);
  const live = await commit([add(publicWork('coast_lamp', 225, 'lamp'))], owner, 'polite-coast');
  const current = await loadWorldScene({ slug: 'polite-coast', publishedRev: live.publishedRev }, false, visitor);
  assert.deepEqual(new Set(current.nodes.map((node) => node.id)), new Set([...opened.nodes.map((node) => node.id), 'coast_lamp']));
  const index = await (await request(`/api/v4/public/world/polite-coast/render-${live.publishedRev}.json`)).json();
  for (const mode of ['private', 'team']) {
    const slug = 'hidden-' + mode;
    await json('/worlds', owner, { slug, mode }, 201);
    await commit([add(publicWork('private_lamp', 2, 'lamp'))], owner, slug);
    for (const path of ['render-2.json', 'block-' + index.chunks[0].hash + '.json']) {
      const response = await request(`/api/v4/public/world/${slug}/${path}`, { headers: { authorization: `Bearer ${owner}` } });
      assert.equal(response.status, 404);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal((await response.json()).error.code, 'PUBLIC_WORLD_NOT_FOUND');
    }
    const blocked = await json(`/worlds/${slug}/works/private_lamp/remix`, owner, { targetWorldSlug: world }, 422);
    assert.equal(blocked.error.code, 'PRIVATE_WORLD_CONSENT_LOCKED');
    await assert.rejects(loadWorldScene({ slug, publishedRev: 2, mode }, false, visitor), /access required/);
  }
  assert.equal((await loadWorldHead(world, visitor)).publishedRev, 1);
});

test('remix · permission, source revision, target ownership, idempotency, lineage and first-pulse invalidation', async (t) => {
  const { owner, guest, commit, json, claim, visitor } = await start(t);
  await claim(world, owner, 0);
  const source = publicWork('beacon', 3, 'lamp');
  source.params = { color: '#55ffcc', privateNotes: 'owner-only' };
  const child = publicWork('shade', 1);
  child.parent = source.id;
  child.meta.workId = source.id;
  await commit([add(source), add(child)]);
  const target = { sourceRev: 1, requestId: 'take-one', targetWorldSlug: world, targetParcelId: 'p_4_0' };
  const route = `/worlds/${world}/works/beacon/remix`;
  const denied = await json(route, guest, target, 403);
  assert.equal(denied.error.code, 'REMIX_NOT_ALLOWED');
  const forged = await commit([patch(source.id, { meta: { allowRemix: true } })], guest, world, 403);
  assert.equal(forged.error.code, 'REMIX_POLICY_FORBIDDEN');
  assert.equal((await loadWorldHead(world, visitor)).publishedRev, 2);
  await commit([patch(source.id, { meta: { allowRemix: true } }), patch(child.id, { name: 'Sail' })]);
  assert.equal((await json(route, guest, target, 409)).error.code, 'WRITE_CONFLICT');
  target.sourceRev = 2;
  assert.equal((await json(route, guest, target, 403)).error.code, 'REMIX_PARCEL_FORBIDDEN');
  await claim(world, guest, 4);
  const pulse = async () => (await visitor(root + 'live_pulse.json', { credentials: 'omit' })).json();
  assert.equal((await pulse()).publishedRev, 3);
  const approved = await json(route, guest, target, 201);
  assert.equal(approved.work.lineage.sourceRev, 2);
  assert.equal(approved.work.subjectRev, 1);
  assert.equal(approved.work.allowRemix, false);
  assert.equal(approved.publishedRev, 4);
  assert.equal((await pulse()).publishedRev, 4);
  assert.deepEqual(await json(route, guest, target, 201), approved);
  assert.equal((await json(route, guest, { ...target, title: 'Changed' }, 409)).error.code, 'IDEMPOTENCY_CONFLICT');
  const scene = await loadWorldScene(await loadWorldHead(world, visitor), false, visitor);
  const branch = scene.nodes.filter((n) => n.meta?.workId === approved.work.id);
  assert.equal(branch.length, 2);
  const copiedRoot = branch.find((n) => !n.parent);
  const copiedChild = branch.find((n) => n.parent);
  assert.deepEqual(copiedRoot.transform.p, [67, 0, 2]);
  assert.equal(copiedChild.parent, copiedRoot.id);
  assert.equal(copiedChild.meta.lineage.sourceWorkId, source.id);
  assert.equal(copiedChild.meta.attribution.ownerId, 'Neighbor');
  const newOwner = await json(`${api(world)}/chunks/c_1_0`, guest);
  assert.equal(newOwner.items[0].node.params.color, '#55ffcc');
  assert.doesNotMatch(JSON.stringify(newOwner), /owner-only/);
  await commit([patch('beacon', { meta: { allowRemix: false } })]);
  assert.equal((await json(route, guest, { ...target, requestId: 'take-two' }, 403)).error.code, 'REMIX_NOT_ALLOWED');
  assert.equal((await loadWorldHead(world, visitor)).publishedRev, 5);
});

test('collaboration · editing only the second node invalidates the entire work across chunks for every reader', async (t) => {
  const { owner, guest, agent, connect, json, claim, commit, visitor } = await start(t);
  await claim(world, owner, 0);
  await claim(world, owner, 4);
  const first = publicWork('arcade', 2, 'sign');
  const second = publicWork('outside_lamp', 67, 'lamp');
  second.meta.workId = first.id;
  await commit([add(first), add(second)]);
  const old = await loadWorldScene(await loadWorldHead(world, visitor), false, visitor);
  const warm = await json(`${api(world)}/chunks/c_0_0`, guest);
  assert.equal(warm.items[0].node.meta.subjectRev, 1);
  const helper = await connect(world, guest);
  const ops = [patch(second.id, { params: { color: '#33aaee' } })];
  const { comment } = await json(`/worlds/${world}/works/arcade/comments`, guest, {
    kind: 'collab_request', body: 'Blue bulb', proposedDiff: { ops }, baseSubjectRev: 1,
  }, 201);
  const { collabGrant } = await json(`/worlds/${world}/comments/${comment.id}/approve`, owner, { decision: 'approved' });
  const edited = await json(`${api(world)}/commits`, guest, { ops, requestId: 'guest-blue', collabGrantId: collabGrant.id });
  assert.equal(edited.publishedRev, 3);
  const delta = await loadWorldDelta(await loadWorldHead(world, visitor), false, { prevScene: old, sinceRev: 2 }, visitor);
  const check = (nodes) => {
    assert.deepEqual(nodes.map((n) => n.meta.subjectRev), [2, 2]);
    assert.equal(nodes.find((n) => n.id === second.id).params.color, '#33aaee');
    for (const n of nodes) assert.equal(n.meta.attribution.ownerId, 'Builder');
  };
  check(delta.upsertNodes);
  for (const token of [owner, agent, guest, helper]) {
    const base = `${api(world)}/chunks`;
    const manifest = await json(base + '/manifest?sinceRev=2', token);
    assert.deepEqual(manifest.chunks.map((c) => c.chunkId).sort(), ['c_0_0', 'c_1_0']);
    check((await json(base + '/delta?sinceRev=2', token)).upsertNodes);
    const nodes = [];
    for (const chunk of manifest.chunks) nodes.push((await json(base + '/' + chunk.chunkId, token)).items[0].node);
    check(nodes);
  }
});

test('ticket · only requester and active lease holder receive the exact wish target', async (t) => {
  const { owner, guest, agent, json } = await start(t);
  const target = { point: [3.5, 2.3, 7.25], nodeId: 'n_target', workId: 'w_target' };
  const { wish } = await json(`${api(world)}/wishes`, owner, {
    parcelId: 'p_0_0', body: 'At this point', target, camera: { pos: [5, 6, 7] },
  }, 201);
  const ticket = `${api(world)}/tickets/${wish.ticketId}`;
  assert.equal((await json(ticket, guest)).ticket.target, undefined);
  assert.deepEqual((await json(ticket, owner)).ticket.target, target);
  await json(ticket + '/claims', agent, { intent: 'Test exact target' });
  const held = (await json(ticket, agent)).ticket;
  assert.deepEqual(held.target, target);
  assert.equal(held.camera, undefined);
  await json(ticket, guest, undefined, 404);
});

// What the shell hands the loader on first entry: the catalogue row merged with the live head.
const firstEntry = (row, head) => ({ ...row, visibility: row.mode, publishedRev: head.publishedRev });
const countReads = (reads, suffix) => reads.filter((p) => p.endsWith(suffix)).length;

test('first entry · a matching head reuses the overlapped base and index exactly once', async (t) => {
  const { commit, claim, owner, visitor, reads, json } = await start(t);
  await claim(world, owner, 0);
  const { publishedRev } = await commit([add(publicWork('early_lamp', 2, 'lamp'))]);
  const row = (await json('/worlds')).worlds.find((w) => w.slug === world);
  assert.equal(row.publishedRev, publishedRev);
  reads.length = 0;
  const early = prefetchPublicScene(row, visitor);
  assert.deepEqual([early.slug, early.publishedRev, early.templateId], [world, publishedRev, null]);
  assert.deepEqual(reads, ['/art-desk/bases/lot.json', `${root}render-${publishedRev}.json`]);
  const head = await loadWorldHead(world, visitor);
  const target = firstEntry(row, head);
  assert.equal(keepScenePrefetch(early, { ok: true, data: head }, target), true);
  reads.length = 0;
  const scene = await loadWorldScene(target, false, visitor, early);
  assert.ok(reads.length > 0 && reads.every((p) => p.startsWith(root + 'block-')), reads.join());
  assert.ok(scene.nodes.some((n) => n.id === 'early_lamp'));
  reads.length = 0;
  const plain = await loadWorldScene(target, false, visitor);
  assert.deepEqual(plain.nodes, scene.nodes);
  assert.equal(countReads(reads, `/render-${publishedRev}.json`), 1);
  assert.equal(countReads(reads, '/lot.json'), 1);
});

test('first entry · a newer head, another template, world or tier discards the overlapped reads', async (t) => {
  const { commit, claim, owner, visitor, reads, json } = await start(t);
  await claim(world, owner, 0);
  await commit([add(publicWork('early_lamp', 2, 'lamp'))]);
  const row = (await json('/worlds')).worlds.find((w) => w.slug === world);
  const early = prefetchPublicScene(row, visitor);
  const { publishedRev } = await commit([add(publicWork('late_sign', 5, 'sign'))]);
  const head = await loadWorldHead(world, visitor);
  assert.equal(head.publishedRev, publishedRev);
  const target = firstEntry(row, head);
  assert.equal(keepScenePrefetch(early, { ok: true, data: head }, target), false);
  reads.length = 0;
  const scene = await loadWorldScene(target, false, visitor, early);
  assert.equal(scene.publishedRev, publishedRev);
  assert.equal(countReads(reads, `/render-${publishedRev}.json`), 1);
  assert.equal(countReads(reads, '/lot.json'), 1);
  assert.ok(scene.nodes.some((n) => n.id === 'late_sign'));
  const same = { ...row, visibility: 'open' };
  for (const changed of [{ template: { id: 'moon-bay@2' } }, { slug: 'other-tide' }]) {
    reads.length = 0;
    await loadWorldScene({ ...same, ...changed }, false, visitor, early).catch(() => {});
    assert.equal(countReads(reads, '/lot.json') + countReads(reads, '/polite-coast.json'), 1, JSON.stringify(changed));
  }
  reads.length = 0;
  await assert.rejects(loadWorldScene({ ...same, visibility: 'private' }, false, visitor, early), /World access required/);
  assert.deepEqual(reads, []);
});

test('first entry · catalogue rows that are not plainly open and published start no request', () => {
  let calls = 0;
  const request = () => { calls++; throw new Error('must not fetch'); };
  const open = { slug: world, mode: 'open', publishedRev: 3 };
  for (const row of [undefined, null, { ...open, mode: 'private' }, { ...open, mode: 'team' }, { ...open, mode: undefined },
    { slug: world, visibility: 'open', publishedRev: 3 }, { ...open, slug: 'Bad Slug' }, { ...open, slug: '../x' },
    { ...open, publishedRev: 0 }, { ...open, publishedRev: '3' }, { ...open, publishedRev: 2.5 },
    { ...open, visibility: 'team' }, { ...open, tier: 'private' }, { ...open, data_license_tier: 'private_strict' },
    { ...open, data_license_tier: 'open_trainable', dataLicenseTier: 'private_strict' },
    { ...open, publishedRev: undefined }, { ...open, publishedRev: 1 }]) {
    assert.equal(prefetchPublicScene(row, request), null, JSON.stringify(row));
  }
  assert.equal(calls, 0);
});

test('first entry · only a successful, identical head keeps the prefetch', () => {
  const early = { slug: 'moon-bay', publishedRev: 1, templateId: 'moon-bay@2' };
  const target = { slug: 'moon-bay', visibility: 'open', publishedRev: 1, template: { id: 'moon-bay@2' } };
  const head = { slug: 'moon-bay', publishedRev: 1, template: { id: 'moon-bay@2' } };
  assert.equal(keepScenePrefetch(early, { ok: true, data: head }, target), true);
  assert.equal(keepScenePrefetch(early, { ok: true, data: { world: head } }, target), true);
  for (const [res, w] of [
    [{ ok: false, status: 503, data: head }, target],
    [{ ok: false, offline: true, data: null }, target],
    [{ ok: true, notModified: true, data: null }, target],
    [{ ok: true, data: { ...head, publishedRev: 2 } }, target],
    [{ ok: true, data: { ...head, slug: 'polite-coast' } }, target],
    [{ ok: true, data: { ...head, mode: 'team' } }, target],
    [{ ok: true, data: { world: { ...head, visibility: 'private' } } }, target],
    [{ ok: true, data: { world: head, mode: 'private' } }, target],
    [{ ok: true, data: head }, { ...target, mode: 'private' }],
    [{ ok: true, data: { ...head, template: { id: 'moon-bay@3' } } }, target],
    [{ ok: true, data: { ...head, template: undefined } }, target],
    [{ ok: true, data: head }, { ...target, visibility: 'private' }],
    [{ ok: true, data: head }, { ...target, publishedRev: 2 }],
    [{ ok: true, data: head }, null],
  ]) assert.equal(keepScenePrefetch(early, res, w), false, JSON.stringify([res, w]));
  assert.equal(keepScenePrefetch(null, { ok: true, data: head }, target), false);
});

test('first entry · a prefetched index that turned stale still follows the 410 retry, once', async () => {
  const reads = [];
  const files = {
    '/art-desk/bases/lot.json': () => Response.json({ nodes: [{ id: 'n_ground', kind: 'ground' }] }),
    [`${root}render-2.json`]: () => Response.json({ error: { details: { publishedRev: 3 } } }, { status: 410 }),
    [`${root}render-3.json`]: () => Response.json({ format: 1, slug: world, publishedRev: 3, chunks: [] }),
  };
  const request = async (path, options) => {
    assert.equal(options.credentials, 'omit');
    reads.push(path);
    return files[path]();
  };
  const early = prefetchPublicScene({ slug: world, mode: 'open', publishedRev: 2 }, request);
  const scene = await loadWorldScene({ slug: world, visibility: 'open', publishedRev: 2 }, false, request, early);
  assert.equal(scene.publishedRev, 3);
  assert.deepEqual(reads, ['/art-desk/bases/lot.json', `${root}render-2.json`, `${root}render-3.json`]);
});
