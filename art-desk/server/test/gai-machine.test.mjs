import './isolate-state.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';
import { canonicalHash, createUgcStore } from '../lib/ugc-store.mjs';

const slug = 'shared-switch';
const v4 = `/api/v4/gai/v4/worlds/${slug}`;
const v5 = `/gai/v5/worlds/${slug}`;
const gateway = `/api/v4${v5}`;
const machine = {
  initial: 'off',
  states: [
    { id: 'off', on: { toggle: 'on' } },
    { id: 'on', visual: 'glow', on: { silence: 'off' } },
  ],
};
const add = (id = 'lamp', rule = machine, x = 6, z = 6) => ({ op: 'add', node: {
  id, kind: 'box', transform: { p: [x, 15, z] }, meta: { workId: 'music', machine: rule, notes: 'private-draft' },
} });
const action = (item, requestId, event = item.actions[0]) => ({
  kind: 'world.interact', requestId, expected: item.expected, args: { nodeId: item.nodeId, event },
});

async function start(t) {
  const server = await createServer({ publicMode: true, allowDemoLogin: true, privateBetaLock: false, ugcSnapshotPath: '' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const get = (url, options) => fetch(origin + url, options);
  async function api(url, token, data, status = 200, extra = {}) {
    const res = await get(url, {
      method: data ? 'POST' : 'GET', body: JSON.stringify(data),
      headers: {
        ...(token && { authorization: `Bearer ${token}` }), 'content-type': 'application/json',
        ...(data?.requestId && { 'idempotency-key': data.requestId }), ...extra,
      },
    });
    const body = await res.json();
    assert.equal(res.status, status, `${url} ${body.error?.code}`);
    return body;
  }
  const login = async userId => (await api('/api/v4/auth/demo-login', null, { userId })).token;
  const owner = await login('operator');
  const visitor = await login('spectator');
  await api('/api/v4/worlds', owner, { slug, mode: 'open' }, 201);
  const agent = async (holder, requested, approved = requested, worldSlug = slug) => {
    const { deviceCode, userCode } = await api('/api/v4/auth/device/code', null, { scopes: requested });
    const approval = await api('/api/v4/auth/device/approve', holder, { userCode, scopes: approved, worldSlug });
    const { accessToken } = await api('/api/v4/auth/device/token', null, { deviceCode });
    return { token: accessToken, ...approval };
  };
  const menu = async () => (await api(`${gateway}/machines?nodeId=lamp`)).items[0];
  return { get, api, owner, visitor, agent, menu };
}

test('chunk parts retain the reader projection, reject stale data and respect the response cap', async t => {
  const { api, owner, visitor, agent } = await start(t);
  const author = await agent(owner, ['scene:commit', 'mod.publish', 'world:read']);
  const other = await agent(visitor, ['world:read']);
  const action = add();
  action.node.meta.notes = Array.from({ length: 80 }, () => '潮汐'.repeat(20));
  await api(v4 + '/commits', author.token, { requestId:'part-test', ops:[action] });
  const url = v4 + '/chunks/c_0_0';
  const { items, rev } = await api(url, author.token);
  assert.equal(items[0].truncated, true);
  const path = url + '?nodeId=lamp&rev=' + rev + '&offset=';
  const first = await api(path + '0', author.token);
  assert.ok(Buffer.byteLength(JSON.stringify(first)) <= 16384);
  const next = path + '8192&sha256=' + first.sha256;
  const last = await api(next, author.token);
  const bytes = Buffer.concat([first, last].map(item => Buffer.from(item.part, 'base64')));
  assert.equal(bytes.length, first.total);
  assert.deepEqual(JSON.parse(bytes.toString()).meta.notes, action.node.meta.notes);
  const guest = await api(path + '0', other.token);
  assert.equal(JSON.parse(Buffer.from(guest.part, 'base64').toString()).meta.notes, undefined);
  await api(next, other.token, undefined, 409);
  await api(url + '?nodeId=lamp&rev=0&offset=0', author.token, undefined, 409);
  await api(path + '8192', author.token, undefined, 400);
});

test('GAI v5 · v4 author, anonymous discovery, shared switch and simultaneous devices', async t => {
  const { get, api, owner, visitor, agent, menu } = await start(t);
  const cap = await get('/gai/v5/capabilities');
  assert.equal(cap.headers.get('cache-control'), 'public, max-age=60');
  const features = await cap.json();
  assert.deepEqual(features, await api('/api/v4/gai/v5/capabilities'));
  assert.deepEqual(features.actionKinds, ['world.interact', ...features.life.actions]);
  assert.ok(features.life.actions.includes('world.grip'));
  assert.deepEqual(features.modTiers, [1]);
  assert.equal(features.resourcePacks.format, 'nc-assembly/1');
  const old = await agent(owner, ['scene:commit', 'mod.publish', 'play.act'], null);
  assert.deepEqual(old.scopes, ['scene:commit']);
  const author = await agent(owner, ['scene:commit', 'mod.publish']);
  const write = { requestId: 'publish', ops: [add()] };
  assert.equal((await api(`${v4}/commits`, old.token, write, 403)).error.code, 'SCOPE_DENIED');
  const commit = await api(`${v4}/commits`, author.token, write);
  const base = `/api/v4/public/world/${slug}/`;
  const head = await api(base + 'head.json');
  const render = await api(head.renderIndexUrl);
  const block = await api(base + 'block-' + render.chunks[0].hash + '.json');
  assert.match(JSON.stringify(block), /"interactive":true/);
  assert.equal(block.items.find(item => item[0] === 'lamp')[9].machineHash, canonicalHash(machine));
  assert.doesNotMatch(JSON.stringify(block), /private-draft|states|toggle/);
  const url = `${v5}/machines?chunkId=c_0_0`;
  const first = await get(url);
  const etag = first.headers.get('etag');
  assert.equal((await get(url, { headers: { 'if-none-match': etag } })).status, 304);
  const current = await menu();
  assert.deepEqual((await first.json()).items, [current]);
  assert.deepEqual(current.actions, ['toggle']);
  assert.doesNotMatch(JSON.stringify(current), /private-draft|states|silence|ownerId|accessToken|machine/);
  const act = action(current, 'turn-on');
  await api(`${gateway}/act`, null, act, 401);
  await api(`${gateway}/act`, old.token, act, 403);
  await api(`${gateway}/act`, visitor, act, 422, { 'idempotency-key': 'other' });
  await api(`${gateway}/act`, visitor, { ...act, actorId: 'someone' }, 422);
  await api(`${gateway}/act`, visitor, action(current, 'wrong', 'silence'), 422);
  const player = await agent(visitor, ['play.act']);
  const [done, replay] = await Promise.all([
    api(`${gateway}/act`, player.token, act), api(`${v5}/act`, player.token, act),
  ]);
  assert.deepEqual(done, replay);
  assert.equal(done.item.visual, 'glow');
  assert.equal(done.item.stateRev, 2);
  assert.equal((await api(`${v5}/act`, player.token, action(current, act.requestId, 'silence'), 409)).error.code,
    'IDEMPOTENCY_CONFLICT');
  await api(`${gateway}/act`, visitor, act, 409);
  const changed = await get(url, { headers: { 'if-none-match': etag } });
  assert.equal(changed.status, 200);
  assert.deepEqual((await changed.json()).items[0], done.item);
  assert.deepEqual(await menu(), done.item);
  assert.deepEqual(done.item.actions, ['silence']);
  assert.equal((await api(base + 'head.json')).publishedRev, commit.publishedRev);
  await api(`/api/v4/auth/grants/${player.grantId}/revoke`, visitor, {});
  await api(`${gateway}/act`, player.token, act, 401);
  const silenced = await api(`${gateway}/act`, visitor, action(done.item, 'stop'));
  assert.equal(silenced.item.state, 'off');
  assert.equal(silenced.item.stateRev, 3);
});

test('GAI v5 · stale generation, owner-only publication, compensating rollback, non-public isolation', async t => {
  const { api, owner, visitor, agent, menu } = await start(t);
  await api(`${v4}/commits`, owner, { requestId: 'publish', ops: [add(), add('sibling', undefined, 8)] });
  const first = await menu();
  const patch = { op: 'patch', id: 'lamp', patch: { meta: { machine: null } } };
  await api(`${v4}/commits`, visitor, { requestId: 'deny', ops: [patch] }, 403);
  const guest = await agent(owner, ['scene:commit']);
  await api(`${v4}/commits`, guest.token, { requestId: 'withdraw', ops: [patch] }, 403);
  await api(`${v4}/commits`, owner, { requestId: 'sibling',
    ops: [{ op: 'patch', id: 'sibling', patch: { name: 'Changed' } }] });
  assert.equal((await api(`${v5}/act`, visitor, action(first, 'late'), 409)).error.code, 'MACHINE_GENERATION_STALE');
  const current = await menu();
  assert.notEqual(current.generation, first.generation);
  const { commitId } = await api(`${v4}/commits`, owner, { requestId: 'withdraw', ops: [patch] });
  assert.equal(await menu(), undefined);
  await api(`${v5}/act`, visitor, action(current, 'deleted'), 404);
  const { previewHash } = await api(`${v4}/reverts:preview`, owner, { commitId });
  await api(`${v4}/reverts`, owner, { previewHash });
  const restored = await menu();
  assert.equal(restored.state, 'off');
  assert.notEqual(restored.generation, current.generation);
  await api(`${v5}/act`, visitor, action(current, 'late2'), 409);
  await api('/api/v4/worlds', owner, { slug: 'hidden-switch', mode: 'private' }, 201);
  await api('/gai/v5/worlds/hidden-switch/machines?nodeId=lamp', null, undefined, 404);
  await api('/gai/v5/worlds/hidden-switch/act', owner, action(restored, 'hidden'), 404);
  await api('/api/v4/gai/v4/worlds/hidden-switch/commits', owner, { requestId: 'hidden', ops: [add()] }, 403);
});

function local(options = {}) {
  const store = createUgcStore({ allowDemoLogin: true, privateBetaLock: false, ...options });
  const owner = store.resolvePrincipalFromToken(store.demoLogin({ userId: 'creator' }).token);
  if (!options.reload) store.createWorld({ slug, ownerUserId: owner.userId, mode: 'open' });
  let seq = 0;
  const publish = ops => store.commitOps({ worldSlug: slug, principal: owner, requestId: `p${++seq}`, ops });
  const menu = (id = 'lamp') => JSON.parse(store.getMachineMenuEncoded(slug, id, null).buffer).items[0];
  const act = input => store.interactMachine(slug, owner, input, input.requestId, Buffer.byteLength(JSON.stringify(input)));
  return { store, publish, menu, act };
}

test('Evict oldest receipts per actor without ever double-advancing a machine',()=>{
  let now=120000;
  const {publish,menu,act}=local({now:()=>now});
  publish([add()]);
  const first=action(menu(),'first');
  act(first);
  let last,result;
  for(let n=0;n<256;n++){
    now+=55;last=action(menu(),'tick-'+n);result=act(last);
  }
  assert.throws(()=>act(first),{code:'MACHINE_STATE_STALE'});
  assert.deepEqual(act(last),result);
  assert.equal(menu().stateRev,258);
});

test('Machine labels are localized display text scoped to the current state and available actions',()=>{
  const {publish,menu,act}=local();
  const labels={off:{en:'Rest',ja:'待機'},on:{en:'Open'},toggle:{en:'Switch'},silence:{en:'Mute'}};
  assert.throws(()=>publish([add('lamp',{...machine,labels:{code:{en:'aaa'}}})]),{code:'EXECUTABLE_FIELD_FORBIDDEN'});
  for(const patch of [{missing:{en:'aaa'}},{toggle:{en:'<a>'}},{off:{it:'on'}},{off:{en:'z'.repeat(49)}}]){
    assert.throws(()=>publish([add('lamp',{...machine,labels:patch})]),{code:'INVALID_MACHINE'});
  }
  publish([add('lamp',{...machine,labels})]);
  assert.deepEqual(menu().labels,{off:labels.off,toggle:labels.toggle});
  const result=act(action(menu(),'turn'));
  assert.deepEqual(result.item.labels,{on:labels.on,silence:labels.silence});
});

test('Machine menus preview one step of each ordinary action for a local visitor trial',()=>{
  const {publish,menu,act}=local();
  const labels={off:{en:'Rest'},on:{en:'Open'},toggle:{en:'Switch'}};
  publish([add('lamp',{...machine,labels})]);
  const first=menu();
  // The target's label lives only in next, never widening labels beyond the current state and actions.
  assert.deepEqual(first.next,{toggle:{state:'on',visual:'glow',label:labels.on}});
  assert.deepEqual(first.labels,{off:labels.off,toggle:labels.toggle});
  const result=act(action(first,'turn'));
  assert.deepEqual(result.item.next,{silence:{state:'off',visual:'off',label:labels.off}});
  assert.equal(menu().stateRev,2);
  // A terminal state has no actions and no preview.
  publish([add('stone',{initial:'end',states:[{id:'end',on:{}}]},9,9)]);
  assert.equal(Object.hasOwn(menu('stone'),'next'),false);
});

test('GAI v5 · declarative syntax, cross-commit parcel pressure, deterministic tick throttle', () => {
  let now = 120000;
  const { publish, menu, act } = local({ now: () => now });
  for (const invalid of [
    { ...machine, url: 'https://example.invalid' }, { ...machine, initial: 'absent' }, { ...machine, timer: 0 },
    { initial: 'a', states: [{ id: 'a', on: { next: 'b' } }] },
    { initial: 'a', states: [{ id: 'a', on: {} }, { id: 'a', on: {} }] },
    { initial: 'a', states: [{ id: 'a', on: { toggle: 'a' }, visual: '() => run()' }] },
  ]) assert.throws(() => publish([add('lamp', invalid)]), { code: 'INVALID_MACHINE' });
  const many = (n, edges) => ({ initial: 'a0', states: Array.from({ length: n }, (_, i) => ({
    id: `a${i}`, on: Object.fromEntries(Array.from({ length: edges }, (_, j) => [`e${j}`, 'a0'])),
  })) });
  for (const invalid of [many(33, 1), many(1, 9), many(17, 8)]) {
    assert.throws(() => publish([add('lamp', invalid)]), { code: 'MOD_BUDGET_EXCEEDED' });
  }
  publish([add(), ...Array.from({ length: 7 }, (_, i) => add(`b${i}`))]);
  assert.throws(() => publish([add('extra')]), { code: 'PARCEL_BEHAVIOR_LIMIT_EXCEEDED' });
  for (let i = 0; i < 8; i++) act(action(menu(), `play${i}`));
  const late = action(menu(), 'next');
  assert.throws(() => act(late), { code: 'MACHINE_RATE_LIMIT' });
  now += 50;
  assert.equal(act(late).item.stateRev, 10);
});

test('GAI v5 · persisted state, restart fence, disabled content hash', async () => {
  const snapshotPath = path.join(mkdtempSync(path.join(os.tmpdir(), 'machine-')), 'store.json');
  const initial = local({ snapshotPath });
  initial.publish([add()]);
  await initial.store.flushPersistence();
  const result = initial.act(action(initial.menu(), 'open'));
  await initial.store.flushPersistence({ checkpoint: false });
  const loaded = local({ snapshotPath, reload: true });
  assert.equal(loaded.menu().state, 'on');
  assert.equal(loaded.menu().stateRev, result.item.stateRev);
  assert.throws(() => loaded.act(action(result.item, 'close')), { code: 'RUNTIME_EPOCH_STALE' });
  await loaded.store.flushPersistence();
  const revoked = local({ snapshotPath, reload: true, revokedMachineHashes: [canonicalHash(machine)] });
  assert.equal(revoked.menu(), undefined);
  assert.throws(() => revoked.act(action(result.item, 'disabled')), { code: 'MACHINE_NOT_FOUND' });
  await revoked.store.flushPersistence();
});

test('GAI v5 · 256 shared actions in one tick, cached crowd reads and independent adjacent chunk', () => {
  let now = 0;
  const { store, publish, menu, act } = local({ now: () => now });
  const ops = Array.from({ length: 33 }, (_, i) => add(`switch${i}`, machine,
    6 + (Math.floor(i / 8) % 4) * 16, 6 + Math.floor(i / 32) * 16));
  publish([...ops, add('across', machine, 72, 6)]);
  for (let i = 0; i < 32; i++) {
    for (let j = 0; j < 8; j++) act(action(menu(`switch${i}`), `input${i}_${j}`));
  }
  const wait = action(menu('switch32'), 'busy');
  assert.throws(() => act(wait), { code: 'MACHINE_RATE_LIMIT' });
  assert.equal(act(action(menu('across'), 'other')).item.state, 'on');
  const page = store.getMachineMenuEncoded(slug, null, 'c_0_0');
  assert.equal(JSON.parse(page.buffer).items.length, 33);
  for (let i = 0; i < 10_000; i++) assert.equal(store.getMachineMenuEncoded(slug, null, 'c_0_0'), page);
  now += 50;
  assert.equal(act(wait).item.state, 'on');
  assert.notEqual(store.getMachineMenuEncoded(slug, null, 'c_0_0').etag, page.etag);
});
