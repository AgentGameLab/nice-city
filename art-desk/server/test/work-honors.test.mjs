import './isolate-state.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { wilsonLowerBound } from '../lib/work-reputation.mjs';

const worldSlug = 'honor-harbor';
const workId = 'wind-chimes';
const machine = {
  initial: 'off',
  states: [{ id: 'off', on: { ring: 'on' } }, { id: 'on', on: { ring: 'off' } }],
};
const add = (id, work, interactive = false) => ({ op: 'add', node: {
  id, kind: 'box', name: work, transform: { p: [6, 15, 6] },
  meta: { workId: work, ...(interactive ? { machine } : {}) },
} });

function setup(options = {}, fresh = true) {
  const notices = [];
  const store = createUgcStore({ allowDemoLogin: true, privateBetaLock: false, onMilestone: event => notices.push(event), ...options });
  const login = userId => store.resolvePrincipalFromToken(store.demoLogin({ userId }).token);
  const owner = login('maker');
  if (fresh) {
    store.createWorld({ slug: worldSlug, ownerUserId: owner.userId, mode: 'open' });
    store.commitOps({ worldSlug, principal: owner, requestId: 'install',
      ops: [add('bell', workId, true), add('drum', workId, true)] });
  }
  const agent = (principal, agentId) => {
    const { deviceCode, userCode } = store.createDeviceCode({ scopes: ['world:read', 'play.act'] });
    store.approveDeviceCode({ ownerUserId: principal.userId, worldSlug, userCode, agentId, scopes: ['world:read', 'play.act'] });
    return store.resolvePrincipalFromToken(store.exchangeDeviceToken({ deviceCode }).accessToken);
  };
  const honors = (principal = owner) => store.getHonors({ worldSlug, principal });
  const like = (principal, liked = true, id = workId) => store.setLike({ worldSlug, principal, workId: id, liked });
  const action = (requestId, nodeId = 'bell') => {
    const { expected } = JSON.parse(store.getMachineMenuEncoded(worldSlug, nodeId, null).buffer).items[0];
    return { requestId, kind: 'world.interact', args: { nodeId, event: 'ring' }, expected };
  };
  const act = (principal, data) => store.interactMachine(worldSlug, principal, data, data.requestId, Buffer.byteLength(JSON.stringify(data)));
  return { store, owner, login, notices, agent, like, honors, act, action };
}

const HOUR = 3_600_000;
const DAY = HOUR * 24;
const start = Date.parse('2026-05-04T00:00:00Z');
const snapshot = () => path.join(mkdtempSync(path.join(os.tmpdir(), 'nc-reception-')), 'state.json');
const cycle = { initial: 'a', states: [
  { id: 'a', on: { ring: 'b' } }, { id: 'b', on: { ring: 'c' } }, { id: 'c', on: { ring: 'a' } },
] };

function fixture(options = {}) {
  let now = start, serial = 0;
  const api = setup({ now: () => now, ...options });
  const { store, owner, action, act } = api;
  const read = (principal = owner, id = workId) => store.getReception({ worldSlug, workId: id, principal });
  const report = (principal = owner) => store.getReputation({ worldSlug, principal });
  const step = (visitor, node = 'bell') => act(visitor, action('request-' + ++serial, node));
  const commit = ops => store.commitOps({ worldSlug, principal: owner, requestId: 'change-' + ++serial, ops });
  const install = () => {
    const op = add('cycle', workId);
    op.node.meta.machine = cycle;
    commit([op]);
  };
  const tick = delta => { now += delta; store.reconcileReputation(); };
  return { ...api, read, report, step, commit, install, tick };
}

test('active days include real non-machine writes without promoting a read, a retry, or a rejected action',()=>{
  const a = fixture();
  const guest = a.login('likes-without-play');
  a.like(guest);
  a.tick(DAY*3);
  a.like(guest);
  assert.throws(()=>a.like(guest,true,'missing'));
  assert.equal(a.report().mature.likes,0);
  a.store.claimParcel({worldSlug,principal:guest,gx:1,gz:1});
  assert.equal(a.report().mature.likes,1);
  assert.equal(a.report().players,0);
});

test('A01/A02/A05 · real actions, author diagnostics and distinct cross-track reach', () => {
  const a = fixture();
  const visitor = a.login('visitor-one');
  for (const principal of [a.owner, a.agent(a.owner, 'maker-agent'), a.owner]) a.step(principal);
  a.like(a.owner);
  assert.equal(a.read().selfInteractions, 3);
  assert.equal(a.report().reach, 0);
  a.step(visitor);
  assert.equal(a.read().players, 0);
  a.step(visitor);
  a.step(visitor);
  a.like(visitor);
  const { interactions, touched, players, returners, likes } = a.read();
  assert.deepEqual([interactions, touched, players, returners, likes, a.report().reach], [3, 1, 1, 0, 1, 1]);
  assert.doesNotMatch(JSON.stringify([a.read(), a.report(), a.notices]), /visitor-one|"(?:sessions|honor|score)":/i);
  assert.equal(a.honors().deprecated, true);
  assert.equal(a.honors(visitor).reach, 0);
});

test('A03/A04/A10 · relay is adjacent, generation-local, includes authors and needs three distinct states', () => {
  for (const mode of ['relay', 'late', 'two', 'edit', 'owner']) {
    const a = fixture();
    const first = mode === 'owner' ? a.owner : a.login('first');
    const second = a.login('second');
    const node = mode === 'two' ? 'bell' : 'cycle';
    if (node === 'cycle') a.install();
    a.step(first, node);
    if (mode === 'edit') a.commit([{ op: 'update', id: node, patch: { name: 'Changed' } }]);
    a.tick(72 * HOUR + Number(mode === 'late'));
    a.step(second, node);
    assert.equal(a.read().touched, mode === 'owner' ? 1 : 2, mode);
    assert.equal(a.read().players, mode === 'relay' ? 2 : mode === 'owner' ? 1 : 0, mode);
    assert.equal(a.read().returners, 0);
  }
});

test('A06/A07/A09 · 400 transitions by five agents, one card, CAS/422/429/retries add nothing', async () => {
  const snapshotPath = snapshot();
  const a = fixture({ snapshotPath });
  const user = a.login('all-five');
  const agents = Array.from({ length: 5 }, (_, i) => a.agent(user, 'device-' + i));
  const first = a.action('duplicate');
  const result = a.act(agents[0], first);
  assert.deepEqual(a.act(agents[0], first), result);
  assert.throws(() => a.act(agents[1], first), { code: 'MACHINE_STATE_STALE' });
  assert.throws(() => a.act(user, { ...a.action('invalid'), args: { nodeId: 'bell', event: 'no' } }),
    { code: 'MACHINE_EVENT_NOT_ALLOWED' });
  for (let i = 1; i < 400; i++) {
    if (i % 8 === 0) a.tick(50);
    a.step(agents[i % 5]);
  }
  assert.throws(() => a.step(user), { code: 'MACHINE_RATE_LIMIT' });
  assert.equal(a.read().interactions, 400);
  assert.equal(a.read().touched, 1);
  assert.equal(a.read().players, 1);
  await a.store.flushPersistence();
  const raw = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  assert.equal(raw.receptionCards.length, 1);
  assert.deepEqual(raw.receptionJournal.map(([, row]) => row.type), ['touch.first', 'qualified', 'milestone.fresh']);
  assert(raw.receptionJournal.every(([,row])=>!Object.hasOwn(row,'actor')));
});

test('A08 · return needs both a new UTC day and 20 hours since the first qualification', () => {
  for (const [initial, delta, count] of [[1430, 20, 0], [1430, 1210, 1], [30, 1230, 0]]) {
    const a = fixture();
    a.tick(initial * 60_000);
    const actor = a.login('day-two');
    a.step(actor);
    a.step(actor);
    a.tick(delta * 60_000);
    a.step(actor);
    assert.equal(a.read().returners, count);
  }
});

test('B02/D01 · immediate thresholds, delayed settlement, lapse, retry and permanent delivery key', () => {
  const a = fixture();
  const users = Array.from({ length: 10 }, (_, i) => a.login('fan-' + i));
  a.like(users[0]);
  a.tick(5 * 60_000);
  a.like(users[0], false);
  a.tick(10 * 60_000);
  assert.deepEqual(a.notices.map(n => n.status), ['fresh', 'lapsed']);
  for (const id of users) a.like(id);
  a.tick(10 * 60_000);
  assert.deepEqual(a.notices.map(n => [n.status, n.value]), [
    ['fresh', 1], ['lapsed', 1], ['fresh', 1], ['fresh', 10], ['settled', 1],
  ]);
  assert.equal(a.report().likes, 10);
  assert.equal(a.report().mature.likes, 0);
  const first = a.notices.at(-1);
  assert.equal(a.store.markMilestoneMailed(first), true);
  assert.equal(a.store.markMilestoneMailed(first), false);
  for (const actor of users) a.like(actor, false);
  for (const actor of users) a.like(actor);
  a.tick(4 * DAY);
  assert.equal(a.report().milestones.length, 2);
  assert.equal(a.notices.filter(n => n.value === 1 && n.status === 'settled').length, 1);
  assert.equal(a.notices.some(n => n.value === 10 && n.status === 'settled'), false);
  for (let day = 0; day < 2; day++) {
    for (const actor of users) { a.tick(50); a.step(actor); }
    a.tick(DAY);
  }
  assert.equal(a.report().mature.likes, 10);
  assert.equal(a.notices.filter(n => n.value === 10 && n.status === 'settled').length, 1);
});

test('Withdrawing a like after removal persists, follows expire and personal journals are pruned',async()=>{
  const snapshotPath=snapshot(),a=fixture({snapshotPath});
  const guest=a.login('visitor');
  a.like(guest);a.step(guest);
  a.store.followWork({worldSlug,workId,principal:guest,following:true});
  a.commit(['bell','drum'].map(id=>({op:'remove',id})));
  assert.equal(a.like(guest,false).changed,true);
  a.tick(31*DAY);
  assert.deepEqual(a.report(guest).updates,[]);
  a.commit([add('bell',workId,true)]);
  assert.equal(a.read().likes,0);
  a.tick(91*DAY);
  await a.store.flushPersistence();
  const raw=JSON.parse(readFileSync(snapshotPath,'utf8'));
  assert.equal(raw.workFollows.length,0);
  assert.equal(raw.receptionJournal.length,0);
});

test('B03 · removed work immediately leaves the union, restore reuses its key and retention clears cards', async () => {
  const snapshotPath = snapshot();
  const a = fixture({ snapshotPath });
  const visitor = a.login('visitor');
  a.step(visitor);
  a.step(visitor);
  function remove() { a.commit(['bell', 'drum'].map(id => ({ op: 'remove', id }))); }
  remove();
  assert.equal(a.report().reach, 0);
  assert.equal(a.report().milestones[0].status, 'lapsed');
  assert.throws(() => a.read(null), { code: 'WORK_NOT_FOUND' });
  a.tick(DAY);
  a.commit([add('bell', workId, true), add('drum', workId, true)]);
  assert.equal(a.read().players, 1);
  remove();
  a.tick(31 * DAY);
  await a.store.flushPersistence();
  assert.deepEqual(JSON.parse(readFileSync(snapshotPath, 'utf8')).receptionCards, []);
  a.commit([add('bell', workId, true)]);
  assert.equal(a.read().touched, 0);
  assert.equal(a.report().milestones.length, 1);
});

test('B04 · private branches never count, public branches require survival, and owners are distinct', async () => {
  const snapshotPath = snapshot();
  const a = fixture({ snapshotPath });
  const source = add('root', 'source');
  source.node.meta.allowRemix = true;
  a.commit([source]);
  const reader = a.login('remixer');
  const branch = (principal, targetWorldSlug, targetParcelId) => a.store.remixWork({
    worldSlug, workId: 'source', principal, targetWorldSlug, targetParcelId,
  }).work;
  const counts = () => a.read(a.owner, 'source').adoptions;
  branch(reader);
  a.store.claimParcel({ worldSlug, principal: reader, gx: 1, gz: 0 });
  const one = branch(reader, worldSlug, 'p_1_0');
  branch(reader, worldSlug, 'p_1_0');
  a.tick(72 * HOUR - 1);
  assert.deepEqual(counts(), { principals: 0, works: 0 });
  a.tick(1);
  assert.deepEqual(counts(), { principals: 1, works: 2 });
  assert.equal(a.read(null, 'source').adoptedBy.length, 2);
  a.store.setCountsVisibility({worldSlug, workId:one.id, principal:reader, countsVisibility:'owner'});
  assert.equal(a.read(null, 'source').adoptedBy.length, 1);
  await a.store.flushPersistence();
  const nodes = JSON.parse(readFileSync(snapshotPath, 'utf8')).nodes;
  const ops = nodes.filter(([,n]) => n.meta?.workId === one.id).map(([,n]) => ({ op: 'remove', id: n.id }));
  a.store.commitOps({ worldSlug, principal: reader, requestId: 'removed', ops });
  assert.deepEqual(counts(), { principals: 1, works: 1 });
  assert.deepEqual(a.read(null, 'source').adoptions, { works: 1 });
  assert.doesNotMatch(JSON.stringify(a.store.getLeaderboards(worldSlug)), /studio-/);
});

test('B05/B06 · only active resident likes count, reach is a full union before slicing', () => {
  const seed = add('pink', 'seed').node;
  seed.meta.attribution = { ownerId: 'seed-author', likes: 3 };
  const a = fixture({ sceneLoader: () => ({ nodes: [seed] }) });
  const fans = Array.from({ length: 55 }, (_, i) => a.login('user-' + i));
  for (const principal of fans.slice(0,2)) a.store.setLike({ worldSlug: 'polite-coast', workId: 'seed', principal });
  assert.equal(a.store.getLike({ worldSlug: 'polite-coast', workId: 'seed' }).likes, 2);
  a.commit([add('second', 'w2'), add('third', 'w3')]);
  for (const [id, start, length] of [[workId, 0, 40], ['w2', 20, 30], ['w3', 35, 20]]) {
    for (const actor of fans.slice(start, start + length)) a.like(actor, true, id);
  }
  assert.deepEqual(a.report().works.map(w => w.likes), [40,30,20]);
  assert.equal(a.report().reach, 55);
  assert.equal(a.store.getLeaderboards(worldSlug).topContributors[0].likes, 55);
  assert.equal(a.report().likes, 55);
  a.commit(Array.from({length: 18}, (_,i) => {
    const op = add('node'+i,'work'+i);
    if (i > 8) op.node.transform.p[0] += 16;
    return op;
  }));
  assert.equal(a.report().totalWorks, 21);
  assert.equal(a.report().works.length, 20);
  assert.equal(a.report().likes, 55);
});

test('B07/B08 · approval alone does not confer attribution, final commit excludes all coauthor activity', async () => {
  const snapshotPath = snapshot();
  const a = fixture({ snapshotPath });
  const guest = a.login('approved-builder');
  const outside = a.login('outside');
  a.step(guest);
  a.step(guest);
  a.like(guest);
  a.like(outside);
  const decide = voided => a.store.setReputationPrincipalVoided({
    userId: guest.userId, voided, reason: 'MANUAL_REVIEW',
  });
  decide(true);
  assert.equal(a.read().players, 0);
  assert.equal(a.read().likes, 1);
  decide(false);
  assert.equal(a.read().players, 1);
  assert.equal(a.read().likes, 2);
  const ops = [{ op: 'patch', id: 'bell', patch: { name: 'Adjusted' } }];
  const comment = a.store.createWorkComment({ worldSlug, workId, principal: guest,
    kind: 'collab_request', body: 'Adjust', proposedDiff: { ops } });
  const {collabGrant} = a.store.approveWorkComment({ worldSlug, commentId: comment.id, principal: a.owner, decision: 'approved' });
  assert.equal(a.read().players, 1);
  assert.equal(a.notices.at(-1).metric, 'collaboration');
  a.store.commitOps({ worldSlug, principal: guest, requestId: 'change', collabGrantId: collabGrant.id, ops });
  assert.equal(a.read().players, 0);
  assert.equal(a.read().selfInteractions, 2);
  assert.equal(a.read().likes, 1);
  assert.equal(a.report(guest).reach, 1);
  assert.equal(a.report(guest).milestones.length, 0);
  await a.store.flushPersistence();
  const raw = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  assert.ok(raw.receptionJournal.some(([,row]) => row.type === 'self.joined'));
});

test('C01/C02/D01 · mature eligibility, sample floor, delayed third return, privacy of discovery', () => {
  for (const [n, returns, expected] of [[8,8,.830],[8,7,.661],[12,9,.567],[1000,150,.136]]) {
    assert.ok(Math.abs(wilsonLowerBound(returns, n).rate - expected) <= .001);
  }
  assert.deepEqual(wilsonLowerBound(7,7), { rate: null, reason: 'INSUFFICIENT_SAMPLE' });
  const a = fixture();
  const discover = () => a.store.getDiscovery({ worldSlug });
  const users = Array.from({length: 8}, (_,i) => a.login('return-' + i));
  for (const user of users) {
    a.like(user);
    a.tick(50);
    a.step(user);
    a.step(user);
  }
  assert.equal(a.read(null).players, null);
  assert.deepEqual(discover().players, []);
  a.tick(DAY);
  for (const user of users.slice(0,7)) a.step(user);
  assert.equal(a.notices.findLast(n => n.value === 3).status, 'fresh');
  a.tick(2 * DAY);
  assert.equal(a.read().mature.players, 7);
  assert.equal(a.read().rate, null);
  assert.equal(a.read().reason, 'INSUFFICIENT_SAMPLE');
  assert.equal(a.notices.findLast(n => n.value === 3).status, 'settled');
  assert.equal(a.read(null).players, 7);
  assert.equal(discover().players[0].players, 7);
  assert.equal(discover().likes[0].likes, 7);
  assert.deepEqual(discover().returns, []);
  a.step(users[7]);
  assert.equal(discover().returns[0].rank, 1);
  assert.ok(Math.abs(a.read().rate - .661) <= .001);
  assert.doesNotMatch(JSON.stringify(discover().returns), /rate|players|returners|likes/);
});

test('C03/E01 · one new slot per owner, no metrics, 20 touches or day 15 exits', () => {
  const a = fixture();
  const lane = () => a.store.getDiscovery({ worldSlug }).new;
  assert.equal(lane().length, 1);
  assert.doesNotMatch(JSON.stringify(lane()), /likes|players|rate|touched|interactions/);
  for (let i = 0; i < 20; i++) {
    a.tick(50);
    a.step(a.login('user-'+i));
  }
  assert.equal(lane().length, 0);
  a.commit([add('later', 'later-work'), add('another', 'another-work')]);
  assert.equal(lane().length, 1);
  a.tick(15 * DAY);
  assert.deepEqual(lane(), []);
});

test('E01 · only humans see private metrics, visibility applies to legacy and opt-in profiles too', () => {
  const a = fixture();
  const guest = a.login('private-visitor');
  const agent = a.agent(a.owner, 'artist-bot');
  a.like(guest);
  a.step(guest);
  assert.throws(() => a.like(agent), { code: 'AGENT_CANNOT_VOTE' });
  assert.throws(() => a.report(agent), { code: 'HUMAN_SESSION_REQUIRED' });
  assert.throws(() => a.report(null), { code: 'UNAUTHORIZED' });
  const query = { worldSlug, ownerId: a.owner.userId };
  assert.throws(() => a.store.getReputation(query), { code: 'REPUTATION_NOT_FOUND' });
  a.store.setReputationVisibility({ worldSlug, principal: a.owner, visibility: 'public' });
  assert.equal(a.store.getReputation(query).likes, 1);
  assert.equal(a.store.getReputation(query).players,null);
  assert.equal(a.store.getReputation(query).returners,undefined);
  assert.equal(a.store.getReputation(query).works, undefined);
  const hide = principal => a.store.setCountsVisibility({ worldSlug, workId, principal, countsVisibility: 'owner' });
  assert.throws(() => hide(guest), { code: 'NOT_WORK_OWNER' });
  assert.throws(() => hide(agent), { code: 'HUMAN_SESSION_REQUIRED' });
  assert.equal(hide(a.owner).likes, 1);
  assert.equal(a.read(guest).likedByMe, true);
  assert.equal(a.read(null).likes, null);
  assert.equal(a.read(agent).likes, null);
  assert.equal(a.read(null).adoptions.works, null);
  assert.equal(a.store.getLike({worldSlug, workId}).likes, null);
  assert.equal(a.store.getReputation(query).reach, 0);
  assert.equal(a.store.getLeaderboards(worldSlug).risingToday.length, 0);
  const discovery=a.store.getDiscovery({worldSlug});
  assert.deepEqual(discovery.new.map(w=>w.workId),[workId]);
  assert(!Object.hasOwn(discovery.new[0],'likes'));
  assert.deepEqual(discovery.likes,[]);
  a.store.createWorld({slug:'private-test',ownerUserId:a.owner.userId,mode:'private'});
  assert.throws(() => a.store.getDiscovery({ worldSlug:'private-test' }), { code: 'PUBLIC_WORLD_REQUIRED' });
  assert.throws(() => a.store.getDiscovery({ worldSlug:'polite-coast',principal:agent }), { code:'WORLD_ACCESS_DENIED' });
});

test('P1 migration · mature identified likes, no invented play history, no historic callbacks', async () => {
  const snapshotPath = snapshot();
  const prior = fixture({ snapshotPath });
  prior.like(prior.login('legacy-fan'));
  await prior.store.flushPersistence();
  // Synthetic v4 fixture, created only in the test's isolated temp directory.
  const raw = JSON.parse(readFileSync(snapshotPath, 'utf8'));
  for (const key of Object.keys(raw)) if (key.startsWith('reception') || key === 'reputationVisibility') delete raw[key];
  raw.workHonors = [[worldSlug + ':' + workId, { players: 10, plays: 200, topLikes: 1, milestones: [] }]];
  writeFileSync(snapshotPath, JSON.stringify(raw), 'utf8');
  const a = setup({snapshotPath,now:()=>start + DAY}, false);
  assert.equal(a.honors().mature.likes, 1);
  assert.equal(a.honors().players, 0);
  assert.equal(a.honors().works[0].interactions, 0);
  assert.deepEqual(a.notices, []);
  await a.store.flushPersistence();
  const b = setup({snapshotPath,now:()=>start + 2*DAY}, false);
  assert.deepEqual(b.honors(), a.honors());
  assert.deepEqual(b.notices, []);
  await b.store.flushPersistence();
});

test('C03 · new work rotation covers a fixed cohort without referencing history or eligibility', () => {
  const nodes = Array.from({length: 37}, (_, i) => {
    const op = add('sample-' + i, 'work-' + i);
    op.node.meta.attribution = { ownerId: 'owner-' + i, likes: i };
    return op.node;
  });
  const a = fixture({ sceneLoader: () => ({ nodes }) });
  const seen = new Map();
  for (let i = 0; i < 14; i++) {
    const board = a.store.getDiscovery({worldSlug:'polite-coast'});
    assert.deepEqual(board.likes, []);
    assert.equal(board.new.length, 20);
    assert.equal(new Set(board.new.map(row => row.ownerId)).size, 20);
    for (const row of board.new) seen.set(row.workId, (seen.get(row.workId) || 0) + 1);
    a.tick(DAY);
  }
  assert.equal(seen.size, nodes.length);
  assert.ok(Math.min(...seen.values()) >= Math.floor(14 * 20 / nodes.length) - 1);
});
