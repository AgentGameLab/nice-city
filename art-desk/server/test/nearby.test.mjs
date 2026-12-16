import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { createServer } from '../server.mjs';
import { NEARBY_APPEARANCE, NEARBY_LIMITS } from '../lib/gai-nearby.mjs';
import { createNearbyPlayers } from '../../src/ugc/nearby-players.js';

const threeCore = new URL('../../vendor/three/build/three.core.js', import.meta.url).href;
registerHooks({resolve(specifier, context, next) {
  if (specifier === 'three') return {url: threeCore, shortCircuit: true};
  return next(specifier, context);
}});

const v5 = '/api/v4/gai/v5/worlds/';
const sit = {id: 'view', pose: 'sit', cap: 1, p: [0, .48, 0], r: [0, 90, 0]};
const lie = {id: 'nap', pose: 'lie', cap: 2, p: [0, .4, .6], r: [0, 0, 0]};
const bench = {op: 'add', node: {id: 'bench', kind: 'box', name: 'bench', params: {size: [1, .8, 2]},
  transform: {p: [3, 16, 3]}, meta: {workId: 'bench', grips: [sit, lie]}}};
const lamp = {op: 'add', node: {id: 'lamp', kind: 'box', transform: {p: [6, 15, 6]}, meta: {workId: 'lamp',
  machine: {initial: 'off', states: [{id: 'off', on: {toggle: 'on'}}, {id: 'on', on: {toggle: 'off'}}]}}}};
const at = (x, z, extra = {}) => ({x, y: 16, z, yaw: 0, paletteId: 'sunset-coral', style: 'hoodie_chill', headwear: 'cap', ...extra});
const PRIVATE = /ann|ben|cai|dora|userId|ownerId|displayName|email|token|grant/i;

async function setup(t, {snapshotPath, store: given, clock: sharedClock} = {}) {
  const clock = sharedClock ?? {now: 1_830_000_000_000};
  const store = given ?? createUgcStore({privateBetaLock: false, allowDemoLogin: true, snapshotPath, now: () => clock.now});
  const server = await createServer({publicMode: true, ugcStore: store, vaultSink: {}});
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const close = () => new Promise(r => { server.close(r); server.closeAllConnections(); });
  t.after(close);
  async function call(url, token, body, headers = {}) {
    const res = await fetch(origin + url, {method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      headers: {'content-type': 'application/json', ...(token && {authorization: 'Bearer ' + token}), ...headers}});
    const text = await res.text();
    return {status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers};
  }
  const rev = (slug = 'meet') => store.getWorld(slug, null).publishedRev;
  const nearby = (token, body, slug = 'meet', headers) => call(v5 + slug + '/nearby', token, body, headers);
  function person(token, slug = 'meet') {
    const me = {token, slug, key: null, avatar: null, seq: 0};
    me.join = async (pose, r = rev(slug)) => {
      const res = await nearby(token, {op: 'join', rev: r, pose}, slug);
      if (res.status === 200) Object.assign(me, {key: res.body.key, avatar: res.body.avatar, seq: 0});
      return res;
    };
    me.pose = (pose, extra = {}) => nearby(token, {op: 'pose', key: me.key, seq: ++me.seq, rev: rev(slug), pose, ...extra}, slug);
    me.peers = async pose => {
      const res = await me.pose(pose);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.peers;
    };
    return me;
  }
  return {store, clock, call, nearby, person, rev, origin, close, step: (ms = 150) => { clock.now += ms; }};
}

function seed(store, extraUsers = []) {
  const login = id => store.demoLogin({userId: id}).token;
  const tokens = {a: login('ann'), b: login('ben'), c: login('cai'), d: login('dora')};
  for (const id of extraUsers) tokens[id] = login(id);
  const owner = store.resolvePrincipalFromToken(tokens.a);
  for (const [slug, mode] of [['meet', 'open'], ['meet-other', 'open'], ['meet-private', 'private']]) {
    store.createWorld({slug, ownerUserId: owner.userId, mode});
  }
  store.commitOps({worldSlug: 'meet', principal: owner, requestId: 'seed', ops: [bench, lamp]});
  const delegate = (token, scopes) => {
    const holder = store.resolvePrincipalFromToken(token);
    const {deviceCode, userCode} = store.createDeviceCode({scopes});
    store.approveDeviceCode({userCode, ownerUserId: holder.userId, worldSlug: 'meet', scopes});
    return store.exchangeDeviceToken({deviceCode}).accessToken;
  };
  return {tokens, owner, delegate};
}

test('the appearance whitelist is the public wardrobe of the human avatar', async () => {
  const {HUMAN_PALETTES, HUMAN_STYLES, HUMAN_HEADWEAR} = await import('../../src/play/human-avatar.js');
  assert.deepEqual(NEARBY_APPEARANCE.paletteId, HUMAN_PALETTES.map(p => p.id));
  assert.deepEqual(NEARBY_APPEARANCE.style, HUMAN_STYLES.map(s => s.id));
  assert.deepEqual(NEARBY_APPEARANCE.headwear, [...HUMAN_HEADWEAR]);
});

test('two signed-in humans in one open world see movement, turning and looks, and nothing private', async t => {
  const env = await setup(t);
  const {tokens} = seed(env.store, ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9']);
  const caps = (await env.call('/gai/v5/capabilities')).body.nearby;
  assert.equal(caps.principal, 'human');
  assert.deepEqual(caps.limits, {...NEARBY_LIMITS});
  const a = env.person(tokens.a), b = env.person(tokens.b), c = env.person(tokens.c);
  const ja = await a.join(at(0, 0));
  assert.equal(ja.status, 200);
  assert.equal(ja.headers.get('cache-control'), 'private, no-store');
  assert.match(ja.body.key, /^[a-f0-9]{32}$/);
  assert.match(ja.body.avatar, /^p_[a-f0-9]{16}$/);
  assert.equal(ja.body.intervalMs, NEARBY_LIMITS.intervalMs);
  assert.deepEqual(ja.body.peers, []);
  const jb = await b.join(at(3, 4, {yaw: 4, paletteId: 'cobalt-volt', style: 'techwear_neon', headwear: 'beanie'}));
  assert.deepEqual(jb.body.peers.map(p => p.avatar), [a.avatar]);
  assert.equal((await c.join(at(100, 0))).status, 200);
  env.step();
  let peers = await a.peers(at(0, 0, {yaw: 1}));
  assert.deepEqual(peers.map(p => p.avatar), [b.avatar], 'out of radius is not listed');
  assert.deepEqual(Object.keys(peers[0]).sort(),
    ['act', 'ageMs', 'avatar', 'headwear', 'paletteId', 'seat', 'style', 'x', 'y', 'yaw', 'z']);
  assert.deepEqual({...peers[0], ageMs: 0}, {avatar: b.avatar, x: 3, y: 16, z: 4, yaw: -2.283,
    paletteId: 'cobalt-volt', style: 'techwear_neon', headwear: 'beanie', seat: null, act: null, ageMs: 0});
  // Movement and turning show on the next update; positions are trimmed to centimetres.
  env.step();
  await b.peers(at(5.123456, 5, {yaw: -1, headwear: 'none'}));
  env.step();
  peers = await a.peers(at(0, 0));
  assert.equal(peers[0].x, 5.12);
  assert.equal(peers[0].yaw, -1);
  assert.equal(peers[0].headwear, 'none');
  const fromB = await b.peers(at(5, 5));
  assert.deepEqual(fromB.map(p => p.avatar), [a.avatar]);
  // Nearest first, never the reader's own avatar, never another person's key.
  env.step();
  await c.peers(at(2, 2));
  env.step();
  const raw = await a.pose(at(0, 0));
  assert.deepEqual(raw.body.peers.map(p => p.avatar), [c.avatar, b.avatar]);
  const text = JSON.stringify(raw.body);
  assert.doesNotMatch(text, PRIVATE);
  for (const key of [a.key, b.key, c.key]) assert.equal(text.includes(key), false);
  // At most `peers` neighbours.
  for (const id of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'e8', 'e9']) {
    assert.equal((await env.person(tokens[id]).join(at(1, 1))).status, 200);
  }
  env.step();
  assert.equal((await a.peers(at(0, 0))).length, NEARBY_LIMITS.peers);
});

test('anonymous, Agent, private, other-world, cross-site and borrowed keys are refused', async t => {
  const env = await setup(t);
  const {tokens, delegate} = seed(env.store);
  const a = env.person(tokens.a), b = env.person(tokens.b), c = env.person(tokens.c, 'meet-other');
  await a.join(at(0, 0));
  const body = {op: 'join', rev: env.rev(), pose: at(0, 0)};
  assert.equal((await env.nearby(null, body)).status, 401);
  const agent = delegate(tokens.a, ['play.act', 'life.act']);
  const denied = await env.nearby(agent, body);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'HUMAN_SESSION_REQUIRED');
  for (const slug of ['meet-private', 'nowhere']) {
    const res = await env.nearby(tokens.a, {...body, rev: 1}, slug);
    assert.equal(res.status, 404, slug);
    assert.equal(res.body.error.code, 'PUBLIC_WORLD_NOT_FOUND');
  }
  // The same coordinates in another world are a different place.
  assert.deepEqual((await c.join(at(0, 0))).body.peers, []);
  env.step();
  assert.deepEqual(await a.peers(at(0, 0)), []);
  const elsewhere = await env.nearby(tokens.a, {op: 'pose', key: a.key, seq: 99, rev: env.rev('meet-other'), pose: at(0, 0)}, 'meet-other');
  assert.equal(elsewhere.body.error.code, 'NEARBY_EXPIRED');
  // Another account presenting a's key learns nothing and moves nothing.
  await b.join(at(1, 1));
  env.step();
  const stolen = await env.nearby(tokens.b, {op: 'pose', key: a.key, seq: 50, rev: env.rev(), pose: at(40, 40)});
  assert.equal(stolen.status, 409);
  assert.equal(stolen.body.error.code, 'NEARBY_EXPIRED');
  const left = await env.nearby(tokens.b, {op: 'leave', key: a.key});
  assert.deepEqual(left.body, {ok: true});
  env.step();
  const fromB = await b.peers(at(1, 1));
  assert.deepEqual(fromB.map(p => [p.avatar, p.x]), [[a.avatar, 0]], 'a stays where a put it');
  // A browser cookie from another site is refused before any presence logic.
  const cookie = {cookie: 'ugc_session=' + tokens.a};
  for (const headers of [{...cookie, origin: 'https://evil.example'}, {...cookie, 'sec-fetch-site': 'cross-site'}]) {
    const res = await env.call(v5 + 'meet/nearby', null, body, headers);
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'ORIGIN_MISMATCH');
  }
  const plain = await env.call(v5 + 'meet/nearby', null, JSON.stringify(body), {...cookie, 'content-type': 'text/plain'});
  assert.equal(plain.status, 415);
});

test('free text, non-numbers, out-of-range values, forged versions and forged seats are rejected', async t => {
  const env = await setup(t);
  const {tokens} = seed(env.store);
  const a = env.person(tokens.a), d = env.person(tokens.d);
  await a.join(at(0, 0));
  const rev = env.rev();
  const join = (pose, extra = {}) => env.nearby(tokens.d, {op: 'join', rev, pose, ...extra});
  const cases = [
    [at(0, 0, {name: 'Dora'})], [at(0, 0), {nickname: 'hi'}], [at('1', 0)], [at(null, 0)], [at(0, 0, {y: 'up'})],
    [at(1e9, 0)], [at(0, -9000)], [at(0, 0, {y: -1000})], [at(0, 0, {yaw: 7})], [at(0, 0, {yaw: null})],
    [at(0, 0, {paletteId: 'hot-pink'})], [at(0, 0, {style: '<b>hi</b>'})], [at(0, 0, {headwear: 'crown'})],
    [{x: 0, y: 16, z: 0, yaw: 0}], [at(0, 0, {seat: {nodeId: 'bench', gripId: 'view', userId: 'ann'}})],
    [at(0, 0, {seat: {nodeId: 'bench gripped', gripId: 'view'}})],
  ];
  for (const [pose, extra] of cases) {
    const res = await join(pose, extra);
    assert.equal(res.status, 422, JSON.stringify(pose) + JSON.stringify(extra ?? {}));
    assert.equal(res.body.error.code, 'INVALID_NEARBY');
  }
  for (const r of [rev + 1, 0, '1', 1.5]) {
    assert.equal((await env.nearby(tokens.d, {op: 'join', rev: r, pose: at(0, 0)})).status, 422, String(r));
  }
  assert.equal((await env.nearby(tokens.d, {op: 'teleport', rev, pose: at(0, 0)})).status, 422);
  assert.equal((await env.nearby(tokens.d, {op: 'pose', key: 'zz', seq: 1, rev, pose: at(0, 0)})).status, 422);
  assert.equal((await env.nearby(tokens.d, {op: 'join', rev, pose: at(0, 0), pad: 'x'.repeat(600)})).status, 413);
  assert.equal((await env.nearby(tokens.d, '{"op":')).status, 400);
  const seat = await join(at(3, 3, {seat: {nodeId: 'bench', gripId: 'view'}}));
  assert.equal(seat.status, 409);
  assert.equal(seat.body.error.code, 'NEARBY_SEAT_STALE');
  // None of the refusals created a presence.
  env.step();
  assert.deepEqual(await a.peers(at(0, 0)), []);
  // A late or replayed packet never moves the avatar back.
  await d.join(at(1, 1));
  env.step();
  await d.peers(at(2, 2));
  const late = await env.nearby(tokens.d, {op: 'pose', key: d.key, seq: 1, rev, pose: at(9, 9)});
  assert.equal(late.status, 409);
  assert.equal(late.body.error.code, 'NEARBY_OUT_OF_ORDER');
  assert.equal(late.body.error.details.seq, 1);
  env.step();
  assert.deepEqual((await a.peers(at(0, 0))).map(p => p.x), [2]);
});

test('idle, logout, a second window, account switch, rate and age limits leave no ghost', async t => {
  const env = await setup(t);
  const {tokens} = seed(env.store);
  const a = env.person(tokens.a), b = env.person(tokens.b), c = env.person(tokens.c);
  await a.join(at(0, 0));
  const first = (await b.join(at(1, 0))).body.avatar;
  // b stops updating; a keeps going and stops seeing b after the idle window.
  for (let i = 0; i < 3; i++) { env.step(1000); await a.peers(at(0, 0)); }
  env.step(1);
  assert.deepEqual(await a.peers(at(0, 0)), []);
  assert.equal((await b.pose(at(1, 0))).body.error.code, 'NEARBY_EXPIRED');
  await b.join(at(1, 0));
  assert.notEqual(b.avatar, first, 'a new presence gets a new public avatar key');
  env.step();
  assert.deepEqual((await a.peers(at(0, 0))).map(p => p.avatar), [b.avatar]);
  // Logging out removes b from everyone's next reply at once.
  assert.equal((await env.call('/api/v4/auth/logout', tokens.b, {})).status, 200);
  env.step();
  assert.deepEqual(await a.peers(at(0, 0)), []);
  assert.equal((await b.pose(at(1, 0))).status, 401);
  // A second window of the same account replaces the first one.
  await c.join(at(2, 0));
  const a2 = env.person(tokens.a);
  await a2.join(at(0, 1));
  env.step();
  assert.deepEqual((await c.peers(at(2, 0))).map(p => p.avatar), [a2.avatar]);
  assert.equal((await a.pose(at(0, 0))).body.error.code, 'NEARBY_SUPERSEDED');
  // Switching accounts in a window: the old key belongs to the old account only.
  const switched = await env.nearby(tokens.c, {op: 'pose', key: a2.key, seq: 9, rev: env.rev(), pose: at(0, 1)});
  assert.equal(switched.body.error.code, 'NEARBY_EXPIRED');
  env.step();
  assert.equal((await a2.pose(at(0, 1))).status, 200);
  // Rate: updatesPerSecond per window, with a retry hint.
  env.step(1000);
  let limited;
  for (let i = 0; i <= NEARBY_LIMITS.updatesPerSecond; i++) limited = await a2.pose(at(0, 1));
  assert.equal(limited.status, 429);
  assert.equal(limited.body.error.code, 'NEARBY_RATE_LIMIT');
  assert.ok(limited.body.error.retryAfterMs > 0);
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  // Joins per account per minute.
  env.step(60_000);
  const d = env.person(tokens.d);
  for (let i = 0; i < NEARBY_LIMITS.joinsPerMinute; i++) assert.equal((await d.join(at(5, 5))).status, 200);
  const flood = await d.join(at(5, 5));
  assert.equal(flood.status, 429);
  assert.equal(flood.body.error.code, 'NEARBY_RATE_LIMIT');
  // A presence lives at most maxAgeMs even while it keeps updating.
  const e = env.person(tokens.c);
  await e.join(at(0, 0));
  let ended = null;
  for (let t0 = 0; t0 <= NEARBY_LIMITS.maxAgeMs; t0 += 2500) {
    env.step(2500);
    const res = await e.pose(at(0, 0));
    if (res.status !== 200) { ended = res.body.error.code; break; }
  }
  assert.equal(ended, 'NEARBY_EXPIRED');
});

test('presence follows the published revision with a short grace, and a restart keeps nothing', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'nc-nearby-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const snapshotPath = join(dir, 'ugc.json');
  const env = await setup(t, {snapshotPath});
  const {tokens, owner} = seed(env.store);
  const a = env.person(tokens.a), b = env.person(tokens.b);
  await a.join(at(0, 0));
  await b.join(at(1, 1));
  const old = env.rev();
  env.store.commitOps({worldSlug: 'meet', principal: owner, requestId: 'more', ops: [{op: 'add', node: {
    id: 'crate', kind: 'box', transform: {p: [9, 15, 9]}, meta: {workId: 'crate'}}}]});
  assert.equal(env.rev(), old + 1);
  const pose = (who, r) => env.nearby(who.token, {op: 'pose', key: who.key, seq: ++who.seq, rev: r, pose: at(0, 0)});
  env.step();
  assert.equal((await pose(a, old)).status, 200, 'a client still loading the new revision keeps going');
  assert.deepEqual((await pose(b, env.rev())).body.peers, [], 'different revisions cannot see one another');
  let stale = null;
  for (let i = 0; i < 20 && !stale; i++) {
    env.step(2000);
    await pose(b, env.rev());
    const res = await pose(a, old);
    if (res.status !== 200) stale = res;
  }
  assert.equal(stale.body.error.code, 'NEARBY_REVISION_STALE');
  assert.equal(stale.body.error.details.rev, old + 1);
  assert.equal((await a.join(at(0, 0))).status, 200);
  const keys = [a.key, a.avatar, b.key, b.avatar];
  await env.store.flushPersistence();
  for (const file of [snapshotPath, snapshotPath + '.wal']) {
    if (!existsSync(file)) continue;
    const text = readFileSync(file, 'utf8');
    for (const key of keys) assert.equal(text.includes(key), false, file);
  }
  await env.close();
  const reloaded = createUgcStore({privateBetaLock: false, allowDemoLogin: true, snapshotPath, now: () => env.clock.now});
  const env2 = await setup(t, {store: reloaded, clock: env.clock});
  const again = await env2.nearby(tokens.a, {op: 'pose', key: a.key, seq: 100, rev: env2.rev(), pose: at(0, 0)});
  assert.notEqual(again.status, 200);
  const b2 = env2.person(tokens.b);
  const fresh = await b2.join(at(1, 1));
  assert.equal(fresh.status, 200);
  assert.deepEqual(fresh.body.peers, [], 'no presence survives a restart');
  await reloaded.flushPersistence();
});

async function menu(env) {
  return (await env.call(v5 + 'meet/machines?nodeId=lamp')).body.items[0];
}
async function toggle(env, token, requestId, headers = {}, body = null) {
  if (!body) {
    const item = await menu(env);
    body = {kind: 'world.interact', requestId, expected: item.expected, args: {nodeId: 'lamp', event: item.actions[0]}};
  }
  const res = await env.call(v5 + 'meet/act', token, body, {'idempotency-key': requestId, ...headers});
  return Object.assign(res, {sent: body});
}

test('an operation source is only the sender window\'s own fresh world.interact', async t => {
  const env = await setup(t);
  const {tokens, delegate} = seed(env.store);
  const a = env.person(tokens.a), b = env.person(tokens.b);
  await a.join(at(0, 0));
  await b.join(at(1, 1));
  const actOf = async () => { env.step(); await a.peers(at(0, 0)); env.step(); return (await b.peers(at(1, 1)))[0].act; };
  // Without the header, nothing is attributed.
  assert.equal((await toggle(env, tokens.a, 'plain')).status, 200);
  assert.equal(await actOf(), null);
  // A malformed header does not change the action either.
  assert.equal((await toggle(env, tokens.a, 'junk', {'x-nc-nearby': 'not-a-key'})).status, 200);
  assert.equal(await actOf(), null);
  const own = await toggle(env, tokens.a, 'mine', {'x-nc-nearby': a.key});
  assert.equal(own.status, 200);
  const act = await actOf();
  assert.deepEqual({...act, ageMs: 0}, {nodeId: 'lamp', event: 'toggle', stateRev: own.body.item.stateRev, ageMs: 0});
  // The same owner's Agent acting next overwrites the source; it is never shown as a's.
  env.step(100);
  const agent = delegate(tokens.a, ['play.act']);
  assert.equal((await toggle(env, agent, 'by-agent', {'x-nc-nearby': a.key})).status, 200);
  assert.equal(await actOf(), null);
  // Replaying a's earlier request returns the old receipt and attributes nothing.
  env.step(100);
  const replay = await toggle(env, tokens.a, 'mine', {'x-nc-nearby': a.key}, own.sent);
  assert.equal(replay.status, 200);
  assert.equal(replay.body.actionId, own.body.actionId, 'the idempotent receipt, not a new step');
  assert.equal(await actOf(), null);
  // b presenting a's key is not attributed to a, nor to b.
  env.step(100);
  assert.equal((await toggle(env, tokens.b, 'b-borrow', {'x-nc-nearby': a.key})).status, 200);
  env.step();
  assert.equal((await a.peers(at(0, 0)))[0].act, null);
  assert.equal(await actOf(), null);
  // b's own window is attributed to b only.
  env.step(100);
  const bOwn = await toggle(env, tokens.b, 'b-own', {'x-nc-nearby': b.key});
  env.step();
  const seen = (await a.peers(at(0, 0)))[0];
  assert.equal(seen.avatar, b.avatar);
  assert.equal(seen.act.stateRev, bOwn.body.item.stateRev);
  // It expires after actTtlMs even when nothing overwrites it.
  for (let waited = 0; waited <= NEARBY_LIMITS.actTtlMs; waited += 1000) {
    env.step(1000);
    await b.peers(at(1, 1));
    if (waited < NEARBY_LIMITS.actTtlMs) await a.peers(at(0, 0));
  }
  assert.equal((await a.peers(at(0, 0)))[0].act, null);
  // A superseded window's key no longer attributes.
  const a2 = env.person(tokens.a);
  await a2.join(at(0, 0));
  env.step(100);
  assert.equal((await toggle(env, tokens.a, 'old-window', {'x-nc-nearby': a.key})).status, 200);
  env.step();
  assert.equal((await b.peers(at(1, 1)))[0].act, null);
});

test('an act accepted under an older published revision never reaches the next scene', async t => {
  const env = await setup(t);
  const {tokens, owner} = seed(env.store);
  const a = env.person(tokens.a), b = env.person(tokens.b), c = env.person(tokens.c);
  await a.join(at(0, 0));
  await b.join(at(1, 1));
  // Version A: a rings the lamp several times through its own window.
  let last;
  for (let i = 0; i < 3; i++) {
    env.step(100);
    last = await toggle(env, tokens.a, 'old-' + i, {'x-nc-nearby': a.key});
    assert.equal(last.status, 200);
  }
  env.step();
  await a.peers(at(0, 0));
  assert.equal((await b.peers(at(1, 1)))[0].act.stateRev, last.body.item.stateRev, 'the old act is shown under version A');
  // Version B publishes a different machine under the same node id: its state starts over.
  const old = env.rev();
  env.store.commitOps({worldSlug: 'meet', principal: owner, requestId: 'swap-lamp', ops: [{op: 'remove', id: 'lamp'},
    {op: 'add', node: {id: 'lamp', kind: 'box', transform: {p: [6, 15, 6]}, meta: {workId: 'lamp', machine: {initial: 'dim',
      states: [{id: 'dim', on: {toggle: 'lit'}}, {id: 'lit', on: {toggle: 'dim'}}]}}}}]});
  assert.equal(env.rev(), old + 1);
  const fresh = await menu(env);
  assert.ok(fresh.stateRev < last.body.item.stateRev, 'the new instance has a lower version than the old act');
  env.step();
  await a.peers(at(0, 0));
  assert.equal((await b.peers(at(1, 1)))[0].act, null, 'the old act does not cross to version B');
  assert.equal((await c.join(at(2, 2))).status, 200);
  assert.equal((await c.peers(at(2, 2))).find(p => p.avatar === a.avatar).act, null, 'nor to a newcomer of version B');
  // Normal acts under version B are still attributed at once.
  env.step(100);
  const now = await toggle(env, tokens.a, 'new-0', {'x-nc-nearby': a.key});
  assert.equal(now.status, 200);
  env.step();
  await a.peers(at(0, 0));
  assert.equal((await b.peers(at(1, 1))).find(p => p.avatar === a.avatar).act.stateRev, now.body.item.stateRev);
});

test('a seat is shown only for the account\'s own live human lease on a current grip', async t => {
  const env = await setup(t);
  const {tokens, delegate} = seed(env.store);
  const a = env.person(tokens.a), b = env.person(tokens.b);
  await a.join(at(0, 0));
  await b.join(at(1, 1));
  async function life(token, kind, gripId, requestId) {
    const row = (await env.call(v5 + 'meet/life?nodeId=bench', token)).body.items[0];
    return env.call(v5 + 'meet/act', token, {kind, requestId, expected: row.expected, args: {nodeId: 'bench', gripId}},
      {'idempotency-key': requestId});
  }
  assert.equal((await life(tokens.a, 'world.grip', 'view', 'sit-a')).status, 200);
  env.step();
  const seated = await a.pose(at(3, 3, {seat: {nodeId: 'bench', gripId: 'view'}}));
  assert.equal(seated.status, 200);
  assert.equal(seated.body.seat.nodeId, 'bench');
  assert.equal(seated.body.seat.gripId, 'view');
  assert.equal(seated.body.seat.pose, 'sit');
  assert.match(seated.body.seat.generation, /^[a-f0-9]{24}$/);
  env.step();
  assert.deepEqual((await b.peers(at(1, 1)))[0].seat, seated.body.seat);
  // Someone else's seat, an Agent's seat of the same owner, and a seat in another world are refused.
  env.step();
  assert.equal((await b.pose(at(3, 3, {seat: {nodeId: 'bench', gripId: 'view'}}))).body.error.code, 'NEARBY_SEAT_STALE');
  const helper = delegate(tokens.b, ['life.act']);
  assert.equal((await life(helper, 'world.grip', 'nap', 'nap-agent')).status, 200);
  env.step();
  assert.equal((await b.pose(at(3, 3, {seat: {nodeId: 'bench', gripId: 'nap'}}))).body.error.code, 'NEARBY_SEAT_STALE');
  const c = env.person(tokens.a, 'meet-other');
  const there = await c.join(at(3, 3, {seat: {nodeId: 'bench', gripId: 'view'}}));
  assert.equal(there.body.error.code, 'NEARBY_SEAT_STALE');
  // Releasing takes the seat off a's avatar on the next read, without a's update.
  assert.equal((await life(tokens.a, 'world.release', 'view', 'stand-a')).status, 200);
  env.step();
  assert.equal((await b.peers(at(1, 1)))[0].seat, null);
});

test('two browser sync clients over real HTTP see each other and clear on stop', async t => {
  const env = await setup(t);
  const {tokens} = seed(env.store);
  const timers = [], pending = new Set();
  function client(token, user, pose) {
    const seen = [];
    const request = (url, opts) => {
      const p = (async () => {
        const res = await fetch(env.origin + url, {...opts, headers: {'content-type': 'application/json', authorization: 'Bearer ' + token}});
        const data = await res.json();
        return {ok: res.ok && data.ok !== false, status: res.status, data, errorCode: data.error?.code || ''};
      })();
      pending.add(p);
      const done = () => pending.delete(p);
      p.then(done, done);
      return p;
    };
    const c = createNearbyPlayers({slug: 'meet', revision: () => env.rev(), viewer: () => ({id: user}), sample: () => pose,
      onPeers: list => seen.push(list), request, now: () => env.clock.now, doc: null,
      setTimer: f => { timers.push(f); return timers.length; }, clearTimer: () => {}});
    return {c, seen};
  }
  const settle = async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise(setImmediate);
      while (pending.size) await Promise.allSettled([...pending]);
    }
  };
  const run = async () => { const due = timers.splice(0); for (const f of due) f(); await settle(); };
  const ann = client(tokens.a, 'ann', at(0, 0, {yaw: .5}));
  const ben = client(tokens.b, 'ben', at(2, 0));
  ann.c.start();
  ben.c.start();
  for (let i = 0; i < 4; i++) { env.step(); await run(); }
  assert.equal(ann.seen.at(-1).length, 1);
  assert.equal(ann.seen.at(-1)[0].x, 2);
  assert.equal(ben.seen.at(-1)[0].yaw, .5);
  assert.match(ann.c.actionHeaders()['x-nc-nearby'], /^[a-f0-9]{32}$/);
  ben.c.stop();
  assert.deepEqual(ben.seen.at(-1), []);
  assert.deepEqual(ben.c.actionHeaders(), {});
  await settle();
  env.step();
  await run();
  assert.deepEqual(ann.seen.at(-1), [], 'stop sends leave, so the other side clears at once');
  ann.c.dispose();
  await settle();
});

// Drivers: pose.vehicle names a published, visible, drivable car of the current revision.
const car = (id, extra = {}) => ({op: 'add', node: {id, kind: 'vehicle', name: id, params: {style: 'convertible', ...extra.params},
  transform: {p: [4, 15, 4]}, ...(extra.overrides && {overrides: extra.overrides}), meta: {workId: id}}});
function seedCars(env, owner) {
  env.store.commitOps({worldSlug: 'meet', principal: owner, requestId: 'cars', ops: [car('car'), car('van'),
    car('parked', {params: {drivable: false}}), car('ghost', {overrides: {visible: false}})]});
  env.store.commitOps({worldSlug: 'meet-other', principal: owner, requestId: 'far-car', ops: [car('far')]});
}
const drive = (x, z, nodeId = 'car', extra = {}) => at(x, z, {vehicle: {nodeId}, ...extra});
function rider(env, token, features = ['vehicle'], slug = 'meet') {
  const me = env.person(token, slug);
  me.join = async (pose, r = env.rev(slug)) => {
    const res = await env.nearby(token, {op: 'join', rev: r, pose, ...(features && {features})}, slug);
    if (res.status === 200) Object.assign(me, {key: res.body.key, avatar: res.body.avatar, seq: 0});
    return res;
  };
  return me;
}

test('a driver stays the same nearby person from foot to wheel and back, for viewers that read vehicles', async t => {
  const env = await setup(t);
  const {tokens, owner} = seed(env.store);
  seedCars(env, owner);
  const caps = (await env.call('/gai/v5/capabilities')).body.nearby;
  assert.deepEqual(caps.features, ['vehicle']);
  const a = rider(env, tokens.a), b = rider(env, tokens.b), old = rider(env, tokens.c, null);
  const ja = await a.join(at(0, 0));
  assert.deepEqual(ja.body.features, ['vehicle']);
  await b.join(at(2, 0));
  await old.join(at(1, 1));
  env.step();
  // b gets in: same key and avatar, position is the car root, only the node id crosses the wire.
  const wheel = await b.pose(drive(3, 0, 'car', {yaw: 1}));
  assert.equal(wheel.status, 200, JSON.stringify(wheel.body));
  assert.deepEqual(wheel.body.vehicle, {nodeId: 'car'});
  assert.equal(wheel.body.seat, null);
  env.step();
  let seen = await a.peers(at(0, 0));
  const driver = seen.find(p => p.avatar === b.avatar);
  assert.deepEqual({...driver, ageMs: 0}, {avatar: b.avatar, x: 3, y: 16, z: 0, yaw: 1, paletteId: 'sunset-coral',
    style: 'hoodie_chill', headwear: 'cap', seat: null, act: null, ageMs: 0, vehicle: {nodeId: 'car'}});
  // A client that never declared 'vehicle' is not shown a person sliding along the road.
  assert.deepEqual((await old.peers(at(1, 1))).map(p => p.avatar), [a.avatar]);
  // Driving away keeps syncing within the radius and leaves it like anyone else.
  for (const x of [8, 14, 20]) { env.step(); assert.equal((await b.pose(drive(x, 0))).status, 200); }
  env.step();
  assert.equal((await a.peers(at(0, 0))).find(p => p.avatar === b.avatar).x, 20);
  env.step();
  await b.pose(drive(40, 0));
  env.step();
  assert.equal((await a.peers(at(0, 0))).some(p => p.avatar === b.avatar), false, 'out of radius');
  // Both at the wheel see each other.
  env.step();
  await a.pose(drive(38, 2, 'van'));
  env.step();
  seen = await b.peers(drive(40, 0));
  assert.deepEqual(seen.map(p => [p.avatar, p.vehicle]), [[a.avatar, {nodeId: 'van'}]]);
  // Out again: the walking shape is exactly the old one and older clients see b again.
  env.step();
  await b.pose(at(1, 0));
  await a.pose(at(0, 0));
  env.step();
  seen = await old.peers(at(1, 1));
  assert.deepEqual(seen.map(p => p.avatar).sort(), [a.avatar, b.avatar].sort());
  for (const p of seen) assert.equal('vehicle' in p, false);
  // A late 'features' on pose upgrades an older window.
  env.step();
  await b.pose(drive(2, 0));
  env.step();
  const up = await old.pose(at(1, 1), {features: ['vehicle', 'unknown-later']});
  assert.equal(up.status, 200);
  assert.deepEqual(up.body.peers.find(p => p.avatar === b.avatar)?.vehicle, {nodeId: 'car'});
});

test('forged, mixed, foreign, hidden, parked, deleted and stale vehicles are refused and never shown', async t => {
  const env = await setup(t);
  const {tokens, owner, delegate} = seed(env.store);
  seedCars(env, owner);
  const a = rider(env, tokens.a), b = rider(env, tokens.b);
  await a.join(at(0, 0));
  const bad = async (pose, field) => {
    const res = await env.nearby(tokens.b, {op: 'join', rev: env.rev(), pose, features: ['vehicle']});
    assert.equal(res.status, 422, JSON.stringify(pose));
    assert.equal(res.body.error.details.field, field);
  };
  await bad(drive(1, 0, 'car', {seat: {nodeId: 'bench', gripId: 'view'}}), 'vehicle');
  await bad(at(1, 0, {vehicle: {nodeId: 'car', style: 'pickup', bodyColor: '#ff0000'}}), 'vehicle');
  await bad(at(1, 0, {vehicle: 'car'}), 'vehicle');
  await bad(at(1, 0, {vehicle: {nodeId: '<script>'}}), 'vehicle');
  const feat = await env.nearby(tokens.b, {op: 'join', rev: env.rev(), pose: at(1, 0), features: 'vehicle'});
  assert.equal(feat.body.error.details.field, 'features');
  const stale = async (nodeId, slug = 'meet') => {
    const res = await env.nearby(tokens.b, {op: 'join', rev: env.rev(slug), pose: drive(1, 0, nodeId), features: ['vehicle']}, slug);
    assert.equal(res.status, 409, nodeId);
    assert.equal(res.body.error.code, 'NEARBY_VEHICLE_STALE');
  };
  for (const id of ['nowhere', 'bench', 'parked', 'ghost', 'far']) await stale(id);
  await stale('car', 'meet-other');
  // Agents and anonymous callers cannot drive into presence either.
  const body = {op: 'join', rev: env.rev(), pose: drive(1, 0), features: ['vehicle']};
  assert.equal((await env.nearby(null, body)).status, 401);
  assert.equal((await env.nearby(delegate(tokens.a, ['play.act', 'life.act']), body)).body.error.code, 'HUMAN_SESSION_REQUIRED');
  // A driver whose car is removed disappears from the next reply, and the next pose ends the entry.
  assert.equal((await b.join(drive(1, 0))).status, 200);
  env.step();
  assert.equal((await a.peers(at(0, 0))).length, 1);
  const before = env.rev();
  env.store.commitOps({worldSlug: 'meet', principal: owner, requestId: 'scrap', ops: [{op: 'remove', id: 'car'}]});
  env.step();
  const grace = await env.nearby(tokens.a, {op: 'pose', key: a.key, seq: ++a.seq, rev: before, pose: at(0, 0)});
  assert.deepEqual(grace.body.peers, [], 'no driver without a car');
  env.step();
  const gone = await b.pose(drive(1, 0));
  assert.equal(gone.body.error.code, 'NEARBY_VEHICLE_STALE');
  env.step();
  assert.equal((await b.pose(at(1, 0))).body.error.code, 'NEARBY_EXPIRED', 'the stale entry was dropped');
  // During the revision grace a walker keeps going, but a car is only valid in the current revision.
  assert.equal((await b.join(at(1, 0), before)).status, 200);
  env.step();
  assert.equal((await env.nearby(tokens.b, {op: 'pose', key: b.key, seq: ++b.seq, rev: before, pose: drive(1, 0, 'van')}))
    .body.error.code, 'NEARBY_VEHICLE_STALE');
  // Hiding a car takes its driver out for everyone, without anyone moving.
  assert.equal((await b.join(drive(1, 0, 'van'))).status, 200);
  env.step();
  await env.nearby(tokens.a, {op: 'join', rev: env.rev(), pose: at(0, 0), features: ['vehicle']}).then(r => Object.assign(a, {key: r.body.key, seq: 0}));
  env.store.commitOps({worldSlug: 'meet', principal: owner, requestId: 'hide-van', ops: [{op: 'update', id: 'van',
    patch: {overrides: {visible: false}}}]});
  env.step(1100);
  const after = await env.nearby(tokens.a, {op: 'pose', key: a.key, seq: ++a.seq, rev: env.rev() - 1, pose: at(0, 0)});
  assert.equal(after.status, 200, JSON.stringify(after.body));
  assert.deepEqual(after.body.peers, []);
});
