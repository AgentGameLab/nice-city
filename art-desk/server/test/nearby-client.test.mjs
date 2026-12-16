import test from 'node:test';
import assert from 'node:assert/strict';
import { createNearbyPlayers, NEARBY_STALE_MS } from '../../src/ugc/nearby-players.js';

const KEY = 'a'.repeat(32), KEY2 = 'b'.repeat(32);
const SELF = 'p_' + '1'.repeat(16);
const peer = {avatar: 'p_' + '2'.repeat(16), x: 3, y: 16, z: 4, yaw: 1, paletteId: 'miami-mint', style: 'hoodie_chill',
  headwear: 'cap', seat: null, act: null, ageMs: 12};
const ok = data => ({ok: true, status: 200, data: {ok: true, ...data}});
const fail = (status, code, extra = {}) => ({ok: false, status, data: {ok: false, error: {code, ...extra}}, errorCode: code});
const POSE = {x: 0, y: 16, z: 0, yaw: 0, paletteId: 'sunset-coral', style: 'hoodie_chill', headwear: 'cap'};

function harness(opts = {}) {
  const h = {who: 'ann', rev: 3, pose: {...POSE}, sent: [], pending: [], hold: false, seen: [], clock: 10_000,
    listeners: {}, timers: new Map(), id: 0, errors: []};
  h.reply = body => body.op === 'join' ? ok({key: h.nextKey ?? KEY, avatar: SELF, intervalMs: 200, peers: [peer]})
    : body.op === 'leave' ? ok({}) : ok({seq: body.seq, peers: [peer]});
  h.doc = {hidden: false, addEventListener: (k, f) => { h.listeners[k] = f; }, removeEventListener: k => { delete h.listeners[k]; }};
  h.c = createNearbyPlayers({slug: 'meet', revision: () => h.rev, viewer: () => h.who && {id: h.who},
    sample: () => h.pose, onPeers: list => h.seen.push(list), onError: e => h.errors.push(e), now: () => h.clock, doc: h.doc, ...opts,
    setTimer: f => { h.timers.set(++h.id, f); return h.id; }, clearTimer: id => h.timers.delete(id),
    request: async (url, opts) => {
      const body = JSON.parse(opts.body);
      h.sent.push({url, body});
      if (h.hold && body.op !== 'leave') return new Promise(r => h.pending.push(() => r(h.reply(body))));
      return h.reply(body);
    }});
  h.run = async () => {
    const due = [...h.timers.values()];
    h.timers.clear();
    for (const f of due) f();
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  };
  h.release = async () => {
    h.pending.splice(0).forEach(r => r());
    for (let i = 0; i < 10; i++) await new Promise(setImmediate);
  };
  h.ops = () => h.sent.map(s => s.body.op);
  return h;
}

test('nothing is sent before start; then one join, ordered poses and an action header only while joined', async () => {
  const h = harness();
  await h.run();
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.c.actionHeaders(), {});
  h.c.start();
  await h.run();
  assert.equal(h.sent[0].url, '/api/v4/gai/v5/worlds/meet/nearby');
  assert.deepEqual(h.sent[0].body, {op: 'join', rev: 3, pose: POSE});
  const {ageMs, ...shown} = peer;
  assert.deepEqual(h.seen.at(-1), [{...shown, vehicle: null}]);
  assert.deepEqual(h.c.actionHeaders(), {'x-nc-nearby': KEY});
  await h.run();
  await h.run();
  assert.deepEqual(h.sent.slice(1).map(s => [s.body.op, s.body.key, s.body.seq, s.body.rev]), [['pose', KEY, 1, 3], ['pose', KEY, 2, 3]]);
  // Only the declared fields leave the page; a seat is reduced to its reference.
  h.pose = {...POSE, name: 'Ann', email: 'a@b.c', seat: {nodeId: 'bench', gripId: 'view', owner: 'ann'}};
  await h.run();
  assert.deepEqual(h.sent.at(-1).body.pose, {...POSE, seat: {nodeId: 'bench', gripId: 'view'}});
  assert.doesNotMatch(JSON.stringify(h.sent), /Ann|a@b\.c|owner/);
  // Unknown fields, malformed rows and the reader's own avatar are not handed on.
  h.reply = body => ok({seq: body.seq, peers: [{...peer, userId: 'ben', name: 'Ben'}, {...peer, avatar: SELF},
    {...peer, avatar: 'ben'}, {...peer, x: 'far'}, {...peer, avatar: 'p_' + '3'.repeat(16),
      seat: {nodeId: 'bench', gripId: 'view', pose: 'sit', generation: 'f'.repeat(24), uid: 'x'},
      act: {nodeId: 'lamp', event: 'toggle', stateRev: 4, ageMs: 30, by: 'ben'}}]});
  await h.run();
  const list = h.seen.at(-1);
  assert.deepEqual(list.map(p => p.avatar), [peer.avatar, 'p_' + '3'.repeat(16)]);
  assert.doesNotMatch(JSON.stringify(list), /"ben"|Ben|"uid"|userId|"by"|"name"/);
  assert.deepEqual(list[1].seat, {nodeId: 'bench', gripId: 'view', pose: 'sit', generation: 'f'.repeat(24)});
  assert.deepEqual(list[1].act, {nodeId: 'lamp', event: 'toggle', stateRev: 4, ageMs: 30});
  h.c.dispose();
});

test('a slow network skips frames instead of queueing them, and old peers fade', async () => {
  const h = harness();
  h.c.start();
  await h.run();
  h.hold = true;
  await h.run();
  const asked = h.sent.length;
  for (let i = 0; i < 5; i++) { h.clock += 200; await h.run(); }
  assert.equal(h.sent.length, asked, 'one request in flight at most');
  assert.ok(h.seen.at(-1).length);
  h.clock += NEARBY_STALE_MS;
  await h.run();
  assert.deepEqual(h.seen.at(-1), []);
  h.hold = false;
  await h.release();
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'pose');
  assert.equal(h.seen.at(-1).length, 1);
  h.c.dispose();
});

test('hiding the page, switching account or logging out clears at once and drops late replies', async () => {
  const h = harness();
  h.c.start();
  await h.run();
  h.hold = true;
  await h.run();
  h.doc.hidden = true;
  h.listeners.visibilitychange();
  assert.deepEqual(h.seen.at(-1), []);
  assert.deepEqual(h.sent.at(-1).body, {op: 'leave', key: KEY});
  assert.deepEqual(h.c.actionHeaders(), {});
  await h.release();
  assert.deepEqual(h.seen.at(-1), [], 'a reply from before hiding is discarded');
  const asked = h.sent.length;
  h.hold = false;
  await h.run();
  assert.equal(h.sent.length, asked, 'nothing is sent while hidden');
  h.doc.hidden = false;
  h.listeners.visibilitychange();
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'join');
  assert.equal(h.seen.at(-1).length, 1);
  // Account switch while a pose is in flight: leave with the old key, drop the old reply, join anew.
  h.hold = true;
  await h.run();
  h.who = 'ben';
  h.nextKey = KEY2;
  await h.run();
  assert.deepEqual(h.seen.at(-1), []);
  assert.deepEqual(h.sent.at(-1).body, {op: 'leave', key: KEY});
  await h.release();
  assert.deepEqual(h.seen.at(-1), []);
  h.hold = false;
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'join');
  assert.deepEqual(h.c.actionHeaders(), {'x-nc-nearby': KEY2});
  // Logged out: leave, clear, and stay silent.
  h.who = null;
  await h.run();
  assert.deepEqual(h.sent.at(-1).body, {op: 'leave', key: KEY2});
  assert.deepEqual(h.seen.at(-1), []);
  const silent = h.sent.length;
  await h.run();
  assert.equal(h.sent.length, silent);
  // Not walking (no sample) is the same as leaving.
  h.who = 'ben';
  await h.run();
  h.pose = null;
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'leave');
  assert.deepEqual(h.seen.at(-1), []);
  h.c.dispose();
});

test('refusals never leave a ghost: unsupported, forbidden, unauthorized, superseded, offline and limited', async () => {
  for (const [status, code] of [[404, 'NOT_FOUND'], [403, 'HUMAN_SESSION_REQUIRED'], [422, 'INVALID_NEARBY']]) {
    const h = harness();
    h.c.start();
    await h.run();
    h.reply = () => fail(status, code);
    await h.run();
    assert.deepEqual(h.seen.at(-1), [], code);
    const asked = h.sent.length;
    for (let i = 0; i < 3; i++) await h.run();
    assert.equal(h.sent.length, asked, code);
    assert.equal(h.c.status().halted, true);
    h.c.dispose();
  }
  // 401: wait for another account instead of retrying.
  let h = harness();
  h.reply = () => fail(401, 'UNAUTHORIZED');
  h.c.start();
  await h.run();
  await h.run();
  assert.equal(h.sent.filter(s => s.body.op === 'join').length, 1);
  h.reply = body => ok({key: KEY, avatar: SELF, peers: [], seq: body.seq});
  h.who = 'ben';
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'join');
  h.c.dispose();
  // Superseded by another window of the same account: quiet until this window is looked at again.
  h = harness();
  h.c.start();
  await h.run();
  const normal = h.reply;
  h.reply = () => fail(409, 'NEARBY_SUPERSEDED');
  await h.run();
  assert.deepEqual(h.seen.at(-1), []);
  const before = h.sent.length;
  await h.run();
  assert.equal(h.sent.length, before);
  h.reply = normal;
  h.doc.hidden = true;
  h.listeners.visibilitychange();
  h.doc.hidden = false;
  h.listeners.visibilitychange();
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'join');
  h.c.dispose();
  // Offline clears at once and resumes with the same key; expiry rejoins; 429 waits.
  h = harness();
  h.c.start();
  await h.run();
  const reply = h.reply;
  h.reply = () => ({ok: false, status: 0, offline: true, errorCode: 'NETWORK_ERROR'});
  await h.run();
  assert.deepEqual(h.seen.at(-1), []);
  h.reply = reply;
  await h.run();
  assert.deepEqual([h.sent.at(-1).body.op, h.sent.at(-1).body.key], ['pose', KEY]);
  h.reply = () => fail(409, 'NEARBY_EXPIRED');
  await h.run();
  assert.deepEqual(h.seen.at(-1), []);
  h.reply = reply;
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'join');
  h.reply = () => fail(429, 'NEARBY_RATE_LIMIT', {retryAfterMs: 1000});
  await h.run();
  const limited = h.sent.length;
  h.reply = reply;
  h.clock += 500;
  await h.run();
  assert.equal(h.sent.length, limited);
  h.clock += 600;
  await h.run();
  assert.equal(h.sent.length, limited + 1);
  assert.ok(h.errors.some(e => e.code === 'NEARBY_RATE_LIMIT'));
  // A thrown request is treated like a lost network, never as data.
  h.reply = () => { throw new Error('boom'); };
  await h.run();
  assert.deepEqual(h.seen.at(-1), []);
  assert.equal(h.c.status().joined, true);
  h.c.dispose();
});

test('hiding during the first request retires a late join without displaying a peer', async () => {
  const h = harness();
  h.hold = true;
  h.c.start();
  await h.run();
  h.c.stop();
  await h.release();
  assert.deepEqual(h.ops(), ['join','leave']);
  assert.deepEqual(h.sent[1].body, {op:'leave', key:KEY});
  assert.deepEqual(h.seen, []);
  assert.deepEqual(h.c.actionHeaders(), {});
});

test('stop and dispose leave, remove listeners and never restart', async () => {
  const h = harness();
  h.c.start();
  await h.run();
  assert.equal(typeof h.listeners.visibilitychange, 'function');
  h.c.stop();
  assert.deepEqual(h.sent.at(-1).body, {op: 'leave', key: KEY});
  assert.deepEqual(h.seen.at(-1), []);
  assert.equal(h.listeners.visibilitychange, undefined);
  assert.equal(h.timers.size, 0);
  h.c.start();
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'join');
  h.c.dispose();
  const count = h.sent.length;
  h.c.start();
  await h.run();
  assert.equal(h.sent.length, count);
  assert.deepEqual(h.c.actionHeaders(), {});
});

const CAR = {nodeId: 'car'};
const DRIVER = {...peer, avatar: 'p_' + '3'.repeat(16), x: 9, vehicle: CAR};

test('a vehicle client declares the feature, keeps one session from foot to wheel, and passes drivers on', async () => {
  const h = harness({vehicles: true});
  const join = h.reply;
  h.reply = body => body.op === 'join' ? ok({...join(body).data, features: ['vehicle']})
    : ok({seq: body.seq, peers: [peer, DRIVER, {...DRIVER, avatar: 'p_' + '4'.repeat(16), vehicle: {nodeId: ''}},
      {...DRIVER, avatar: 'p_' + '5'.repeat(16), seat: {nodeId: 'bench', gripId: 'view', pose: 'sit', generation: 'g'}}]});
  h.c.start();
  await h.run();
  assert.deepEqual(h.sent[0].body, {op: 'join', rev: 3, pose: POSE, features: ['vehicle']});
  assert.equal(h.c.status().vehicles, true);
  // Getting in: same key, the pose names only the car, never a seat or any look of the car.
  h.pose = {...POSE, x: 5, vehicle: {nodeId: 'car', style: 'pickup'}};
  await h.run();
  assert.deepEqual(h.sent.at(-1).body, {op: 'pose', key: KEY, seq: 1, rev: 3, pose: {...POSE, x: 5, vehicle: CAR}});
  const {ageMs, ...walker} = peer, {ageMs: _, ...driver} = DRIVER;
  assert.deepEqual(h.seen.at(-1), [{...walker, vehicle: null}, driver], 'unreadable or mixed drivers are dropped');
  // A sample with both a seat and a car is not a pose.
  h.pose = {...POSE, seat: {nodeId: 'bench', gripId: 'view'}, vehicle: CAR};
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'leave');
  // Getting out: walking resumes with the old shape.
  h.pose = {...POSE};
  await h.run();
  assert.deepEqual(h.sent.at(-1).body, {op: 'join', rev: 3, pose: POSE, features: ['vehicle']});
  await h.run();
  assert.deepEqual(h.sent.at(-1).body.pose, POSE);
  // A car that is no longer valid: listed nowhere, retried slowly, then walking again.
  h.pose = {...POSE, vehicle: CAR};
  const normal = h.reply;
  h.reply = () => fail(409, 'NEARBY_VEHICLE_STALE');
  await h.run();
  assert.deepEqual(h.seen.at(-1), []);
  assert.equal(h.c.status().joined, false);
  const asked = h.sent.length;
  await h.run();
  assert.equal(h.sent.length, asked, 'backs off');
  h.reply = normal;
  h.pose = {...POSE};
  h.clock += 1100;
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'join');
  assert.equal(h.c.status().halted, false);
  h.c.dispose();
});

test('against an older server a vehicle client walks as before and pauses while driving', async () => {
  const h = harness({vehicles: true});
  const join = h.reply;
  h.reply = body => body.features ? fail(422, 'INVALID_NEARBY', {details: {field: 'body'}}) : join(body);
  h.c.start();
  await h.run();
  assert.equal(h.c.status().halted, false);
  assert.equal(h.c.status().vehicles, false);
  await h.run();
  assert.deepEqual(h.sent.at(-1).body, {op: 'join', rev: 3, pose: POSE}, 'retried without the feature');
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'pose');
  h.pose = {...POSE, vehicle: CAR};
  await h.run();
  assert.deepEqual(h.sent.at(-1).body, {op: 'leave', key: KEY}, 'never sends a car the server cannot read');
  assert.deepEqual(h.seen.at(-1), []);
  await h.run();
  assert.equal(h.sent.at(-1).body.op, 'leave');
  h.pose = {...POSE};
  await h.run();
  assert.deepEqual(h.sent.at(-1).body, {op: 'join', rev: 3, pose: POSE});
  h.c.dispose();
  // A default client never mentions vehicles at all.
  const plain = harness();
  plain.pose = {...POSE, vehicle: CAR};
  plain.c.start();
  await plain.run();
  assert.deepEqual(plain.sent, []);
  plain.pose = {...POSE};
  await plain.run();
  assert.deepEqual(plain.sent[0].body, {op: 'join', rev: 3, pose: POSE});
  plain.c.dispose();
});
