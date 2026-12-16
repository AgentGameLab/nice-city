import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { once } from 'node:events';
import { createUgcRouter } from '../lib/ugc-router.mjs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createUgcStore, buildCoastReleasePackage } from '../lib/ugc-store.mjs';
import { loadHomePlans } from '../lib/gai-housing.mjs';
import { HOME_LIMITS, CHUNK_BUDGET_LIMITS, inspectHomePlan, inspectHousingNode } from '../../tools/wishdesk-contract.mjs';
import { COAST } from '../../tools/world-template.mjs';

const worldSlug = 'home-harbor', day = 86_400_000, lease = HOME_LIMITS.leaseDays * day;
const housing = (extra = {}) => ({ kind: 'apartment', plan: 'studio-v1', entry: [0, 0, 2.6], exit: [0, 0, 3.3], ...extra });
const tower = (id = 'tower', workId = 'w_tower', meta = {}, p = [5, 15, 5]) =>
  ({ op: 'add', node: { id, kind: 'box', transform: { p }, params: { size: [4, 3, 4] }, meta: { workId, housing: housing(), ...meta } } });
const piece = (id, workId = id, meta = {}, p = [20, 15, 20]) =>
  ({ op: 'add', node: { id, kind: 'box', transform: { p }, params: { size: [0.5, 0.5, 0.5] }, meta: { workId, ...meta } } });
const patch = (id, patch) => ({ op: 'patch', id, patch });

function fixture(options = {}) {
  let ts = 1_830_000_000_000, seq = 0;
  const store = createUgcStore({ privateBetaLock: false, allowDemoLogin: true, now: () => ts, ...options });
  const login = userId => store.resolvePrincipalFromToken(store.demoLogin({ userId, displayName: 'Name ' + userId }).token);
  const owner = login('writer'), user = login('visitor'), third = login('other');
  if (!options.reload) store.createWorld({ slug: worldSlug, ownerUserId: owner.userId, mode: 'open' });
  const request = () => (options.reload ? 'again-' : 'first-') + (++seq);
  function agent(p, scopes = ['scene:commit', 'mod.publish', 'life.act']) {
    const { userCode, deviceCode } = store.createDeviceCode({ scopes });
    store.approveDeviceCode({ ownerUserId: p.userId, userCode, scopes, worldSlug });
    return store.resolvePrincipalFromToken(store.exchangeDeviceToken({ deviceCode }).accessToken);
  }
  const publish = (principal, ...ops) => store.commitOps({ worldSlug, principal, requestId: request(), ops });
  const home = p => store.readHome(worldSlug, p);
  const build = (p, kind, args = {}, rev = home(p).expected.homeRev) => ({ kind, args, expected: { homeRev: rev }, requestId: request() });
  const execute = (p, data) => store.actHome(worldSlug, p, data, data.requestId, Buffer.byteLength(JSON.stringify(data)));
  const act = (p, kind, args = {}) => execute(p, build(p, kind, args));
  const showcase = (nodeId = 'tower', p = null) => store.readShowcase(worldSlug, p, nodeId);
  return { store, owner, user, third, agent, publish, home, build, execute, act, showcase, advance: ms => { ts += ms; }, now: () => ts };
}
// A furnished room: the world owner's tower, the visitor's own piece and the owner's shared piece.
function furnished(options) {
  const f = fixture(options);
  f.publish(f.owner, tower(), piece('lamp', 'w_lamp', { allowHomeDisplay: true }), piece('crate', 'w_crate', { allowRemix: true }, [24, 15, 20]));
  f.publish(f.user, piece('mine', 'w_mine', {}, [28, 15, 28]));
  return f;
}

test('the public plan file and the declaration shape are validated from the contract', () => {
  const plans = loadHomePlans();
  assert.deepEqual([...plans.keys()], ['studio-v1']);
  const plan = plans.get('studio-v1');
  assert.equal(inspectHomePlan(plan).ok, true);
  assert.equal(plan.slots.length, HOME_LIMITS.planSlots);
  assert.deepEqual([...new Set(plan.slots.map(s => s.type))].sort(), ['cabinet', 'desk', 'sill', 'wall']);
  assert.equal(inspectHomePlan({ ...plan, slots: [...plan.slots, { ...plan.slots[0], id: 'extra' }] }).ok, false);
  const node = tower().node;
  assert.equal(inspectHousingNode(node, ['studio-v1']).ok, true);
  for (const [bad, field] of [
    [{ ...node.meta.housing, plan: 'mansion' }, 'plan'], [{ ...node.meta.housing, kind: 'castle' }, 'kind'],
    [{ ...node.meta.housing, exit: [0, 0, 9] }, 'exit'], [{ ...node.meta.housing, door: 1 }, 'housing'],
    [{ ...node.meta.housing, entry: [0, 0, 99] }, 'entry'],
  ]) assert.deepEqual(inspectHousingNode({ ...node, meta: { ...node.meta, housing: bad } }, ['studio-v1']), { code: 'INVALID_HOUSING', field });
  assert.equal(inspectHousingNode({ ...node, parent: 'x' }, ['studio-v1']).field, 'node');
});

test('declaring: public write checks, walkable points, one per work, and the world switch', () => {
  const f = fixture();
  assert.throws(() => f.publish(f.owner, tower('t', 'w', { housing: housing({ plan: 'mansion' }) })), { code: 'INVALID_HOUSING' });
  // An exit inside the host building, or behind another solid, is refused.
  assert.throws(() => f.publish(f.owner, tower('t', 'w', { housing: housing({ entry: [0, 0, 0.6], exit: [0, 0, 1.2] }) })),
    { code: 'HOUSING_POINT_BLOCKED' });
  assert.throws(() => f.publish(f.owner, tower(), { op: 'add', node: { id: 'wall', kind: 'box', transform: { p: [5, 15, 8.4] },
    params: { size: [3, 3, 0.4] }, meta: { workId: 'w_tower' } } }), { code: 'HOUSING_POINT_BLOCKED' });
  assert.throws(() => f.publish(f.owner, tower(), tower('t2', 'w_tower', {}, [15, 15, 5])), { code: 'INVALID_HOUSING' });
  // Switch closed (default): the visitor's own work cannot declare; the world owner's can.
  assert.throws(() => f.publish(f.user, tower('vt', 'w_v', {}, [40, 15, 40])), { code: 'HOUSING_DECLARATION_DENIED' });
  const agent = f.agent(f.owner);
  f.publish(agent, tower());
  assert.deepEqual(f.store.readShowcase(worldSlug, null, 'tower').groups, []);
  const caps = f.store.homeCapabilities();
  assert.deepEqual(caps.declarers, { default: 'worldOwner', anyone: [] });
  assert.equal(caps.permission.field, 'allowHomeDisplay');
  assert.deepEqual(caps.actions, HOME_ACTIONS_EXPECTED);
  // A private studio cannot declare homes.
  f.store.createWorld({ slug: 'quiet', ownerUserId: f.owner.userId, mode: 'private' });
  assert.throws(() => f.store.commitOps({ worldSlug: 'quiet', principal: f.owner, requestId: 'q1', ops: [tower()] }), { code: 'POLICY_DENIED' });
  // Switch open for this world: any author may declare on their own work, and capabilities say so.
  const open = fixture({ openHousingWorlds: [worldSlug] });
  open.publish(open.user, tower('vt', 'w_v', {}, [40, 15, 40]));
  assert.deepEqual(open.store.homeCapabilities().declarers.anyone, [worldSlug]);
  assert.equal(open.showcase('vt').groups.length, 0);
});
const HOME_ACTIONS_EXPECTED = ['home.rent', 'home.enter', 'home.place', 'home.move', 'home.stow', 'home.leave',
  'home.showcase', 'home.unshowcase', 'home.visit'];

test('renting: one room per account per world, human sessions only, stale and replayed requests', () => {
  const f = furnished();
  f.publish(f.owner, tower('tower2', 'w_tower2', {}, [12, 15, 12]));
  assert.throws(() => f.home(null), { code: 'UNAUTHORIZED' });
  const rent = f.build(f.user, 'home.rent', { nodeId: 'tower' });
  const first = f.execute(f.user, rent);
  assert.equal(first.lease.nodeId, 'tower');
  assert.equal(first.lease.until, f.now() + lease);
  assert.deepEqual(f.execute(f.user, rent), first, 'a replay returns the original receipt');
  assert.throws(() => f.execute(f.user, { ...rent, args: { nodeId: 'tower2' } }), { code: 'IDEMPOTENCY_CONFLICT' });
  assert.throws(() => f.execute(f.user, f.build(f.user, 'home.enter', {}, 0)), { code: 'HOME_STALE' });
  assert.throws(() => f.act(f.user, 'home.rent', { nodeId: 'tower' }), { code: 'HOME_ALREADY_RENTED' });
  assert.throws(() => f.act(f.user, 'home.rent', { nodeId: 'tower2' }), { code: 'HOME_LIMIT' });
  assert.throws(() => f.act(f.user, 'home.rent', { nodeId: 'lamp' }), { code: 'HOUSING_NOT_FOUND' });
  // The third account rents in the same building: capacity is per account, not per building volume.
  assert.equal(f.act(f.third, 'home.rent', { nodeId: 'tower' }).lease.nodeId, 'tower');
  const agent = f.agent(f.user);
  for (const run of [() => f.home(agent), () => f.execute(agent, f.build(f.user, 'home.enter')),
    () => f.store.readHomeStats(worldSlug, agent, null)]) assert.throws(run, { code: 'HUMAN_SESSION_REQUIRED' });
  assert.throws(() => f.act(f.user, 'home.place', { slotId: 'attic', workId: 'w_lamp' }), { code: 'INVALID_HOME_SLOT' });
  assert.throws(() => f.act(f.user, 'home.enter', { extra: 1 }), { code: 'INVALID_HOME_ACTION' });
});

test('entering the room or saving the layout renews; entering the world, reading and Agents do not', () => {
  const f = furnished();
  const start = f.act(f.user, 'home.rent', { nodeId: 'tower' }).lease.until;
  f.advance(10 * day);
  f.home(f.user);
  f.store.readLife(worldSlug, f.user);
  f.showcase('tower', f.user);
  assert.equal(f.home(f.user).lease.until, start, 'reads and world entry never renew');
  assert.equal(f.act(f.user, 'home.enter').lease.until, f.now() + lease);
  f.advance(5 * day);
  assert.equal(f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_mine' }).lease.until, f.now() + lease);
  f.advance(day);
  assert.equal(f.act(f.user, 'home.move', { slotId: 'desk-1', toSlotId: 'sill-1' }).lease.until, f.now() + lease);
  f.advance(day);
  assert.equal(f.act(f.user, 'home.stow', { slotId: 'sill-1' }).lease.until, f.now() + lease);
});

test('expiry withdraws the showcase and keeps the layout; renting again restores it; leaving matches expiry', () => {
  const f = furnished();
  f.act(f.user, 'home.rent', { nodeId: 'tower' });
  f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_mine' });
  f.act(f.user, 'home.place', { slotId: 'wall-1', workId: 'w_lamp' });
  f.act(f.user, 'home.showcase', { slotIds: ['wall-1'], confirm: true });
  assert.equal(f.showcase().groups.length, 1);
  f.advance(lease - 1);
  assert.equal(f.showcase().groups.length, 1);
  f.advance(1);
  assert.equal(f.showcase().groups.length, 0, 'the public showcase ends at the expiry instant');
  const ended = f.home(f.user);
  assert.equal(ended.lease, null);
  assert.deepEqual(ended.ended, { nodeId: 'tower', at: f.now(), reason: 'expired' });
  assert.equal(ended.showcase, null);
  assert.deepEqual(ended.layout.map(i => [i.slotId, i.workId]), [['desk-1', 'w_mine'], ['wall-1', 'w_lamp']]);
  assert.throws(() => f.act(f.user, 'home.place', { slotId: 'desk-2', workId: 'w_mine' }), { code: 'HOME_LEASE_REQUIRED' });
  const back = f.act(f.user, 'home.rent', { nodeId: 'tower' });
  assert.deepEqual(back.layout.map(i => [i.slotId, i.workId, i.renderable]), [['desk-1', 'w_mine', true], ['wall-1', 'w_lamp', true]]);
  assert.equal(back.showcase, null, 'publishing again needs a new confirmation');
  f.act(f.user, 'home.showcase', { slotIds: ['desk-1'], confirm: true });
  const left = f.act(f.user, 'home.leave');
  assert.equal(left.lease, null);
  assert.equal(left.ended.reason, 'left');
  assert.equal(left.layout.length, 2);
  assert.equal(f.showcase().groups.length, 0);
  assert.equal(f.act(f.user, 'home.rent', { nodeId: 'tower' }).layout.length, 2);
});

test('models: own works or works with allowHomeDisplay, separate from allowRemix; owner switches off without retraction', () => {
  const f = furnished();
  f.act(f.user, 'home.rent', { nodeId: 'tower' });
  assert.equal(f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_mine' }).layout[0].workId, 'w_mine');
  f.act(f.user, 'home.place', { slotId: 'desk-2', workId: 'w_lamp' });
  assert.throws(() => f.act(f.user, 'home.place', { slotId: 'sill-1', workId: 'w_crate' }), { code: 'HOME_MODEL_DENIED' },
    'allowRemix alone does not permit a home model');
  assert.throws(() => f.act(f.user, 'home.place', { slotId: 'sill-1', workId: 'w_none' }), { code: 'HOME_MODEL_SOURCE_NOT_FOUND' });
  // Only the work's owner may change the switch, and only with one boolean per work.
  assert.throws(() => f.publish(f.user, patch('crate', { meta: { allowHomeDisplay: true } })));
  assert.throws(() => f.publish(f.owner, patch('crate', { meta: { allowHomeDisplay: 'yes' } })), { code: 'INVALID_HOME_DISPLAY_POLICY' });
  f.publish(f.owner, patch('lamp', { meta: { allowHomeDisplay: false } }));
  const kept = f.home(f.user).layout.find(i => i.slotId === 'desk-2');
  assert.equal(kept.renderable, true, 'switching off does not retract a placed model');
  assert.throws(() => f.act(f.third, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' }), { code: 'HOME_LEASE_REQUIRED' });
  f.act(f.third, 'home.rent', { nodeId: 'tower' });
  assert.throws(() => f.act(f.third, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' }), { code: 'HOME_MODEL_DENIED' });
  const model = kept.snapshot;
  assert.equal(model.format, 'nc-model/1');
  assert.equal(model.workId, 'w_lamp');
  assert.equal(model.attribution.ownerId, f.owner.userId);
  assert(model.nodes.every(n => !('meta' in n)), 'a model carries no behaviours, seats, slots or machine');
});

test('an edited original keeps the pinned version and reports the update; placing again repins', () => {
  const f = furnished();
  f.act(f.user, 'home.rent', { nodeId: 'tower' });
  const placed = f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' }).layout[0];
  f.publish(f.owner, patch('lamp', { params: { size: [0.6, 0.6, 0.6] } }));
  const later = f.home(f.user).layout[0];
  assert.equal(later.hash, placed.hash);
  assert.deepEqual(later.snapshot.nodes[0].params.size, [0.5, 0.5, 0.5]);
  assert.equal(later.updateAvailable, true);
  assert.equal(later.currentRev, placed.subjectRev + 1);
  const repinned = f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' }).layout[0];
  assert.notEqual(repinned.hash, placed.hash);
  assert.equal(repinned.updateAvailable, false);
  // A deleted original still shows its pinned version.
  f.publish(f.owner, { op: 'remove', id: 'lamp' });
  const orphan = f.home(f.user).layout[0];
  assert.equal(orphan.renderable, true);
  assert.equal(orphan.sourceAvailable, false);
});

test('a policy-only commit is not a new version: no update offered until the model itself changes', () => {
  const f = furnished();
  f.act(f.user, 'home.rent', { nodeId: 'tower' });
  f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' });
  const placed = f.act(f.user, 'home.place', { slotId: 'desk-2', workId: 'w_mine' }).layout;
  const lamp = () => f.home(f.user).layout.find(i => i.slotId === 'desk-1');
  const mine = () => f.home(f.user).layout.find(i => i.slotId === 'desk-2');
  // Remix policy, home policy, and their reversal advance the revision without touching the model.
  f.publish(f.owner, patch('lamp', { meta: { allowRemix: true } }));
  f.publish(f.user, patch('mine', { meta: { allowHomeDisplay: true } }));
  assert.equal(lamp().currentRev, placed.find(i => i.slotId === 'desk-1').subjectRev + 1);
  assert.equal(lamp().updateAvailable, false, 'the revision moved, the model did not');
  assert.equal(mine().updateAvailable, false);
  // A real edit is offered; switching the home policy off then withdraws the offer for other residents.
  f.publish(f.owner, patch('lamp', { params: { size: [0.7, 0.7, 0.7] } }));
  assert.equal(lamp().updateAvailable, true);
  f.publish(f.owner, patch('lamp', { meta: { allowHomeDisplay: false } }));
  assert.equal(lamp().updateAvailable, false, 'an update the resident could not place is not offered');
  assert.equal(lamp().renderable, true);
  // The owner of a work is always offered their own edits.
  f.publish(f.user, patch('mine', { params: { size: [0.4, 0.4, 0.4] }, meta: { allowHomeDisplay: false } }));
  assert.equal(mine().updateAvailable, true);
});

test('platform-disabled content stops rendering and leaves a readable record', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'homes-'));
  const snapshotPath = path.join(dir, 'state.json');
  t.after(async () => { for (const p of [snapshotPath, snapshotPath + '.wal']) await rm(p, { force: true }); await rmdir(dir); });
  const a = furnished({ snapshotPath });
  a.act(a.user, 'home.rent', { nodeId: 'tower' });
  const hash = a.act(a.user, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' }).layout[0].hash;
  a.act(a.user, 'home.showcase', { slotIds: ['desk-1'], confirm: true });
  await a.store.flushPersistence();
  const b = fixture({ snapshotPath, reload: true, revokedLifeHashes: [hash] });
  const item = b.home(b.user).layout[0];
  assert.deepEqual({ status: item.status, renderable: item.renderable, notice: item.notice, workId: item.workId },
    { status: 'disabled', renderable: false, notice: 'HOME_MODEL_DISABLED', workId: 'w_lamp' });
  assert.equal(item.snapshot, undefined);
  assert.equal(b.showcase().groups.length, 0);
  assert.throws(() => b.act(b.third, 'home.rent', { nodeId: 'tower' }) && b.act(b.third, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' }),
    { code: 'POLICY_DENIED' });
  await b.store.flushPersistence();
});

test('privacy: nobody else reads a layout; it is absent from public renders, Agent reads and exports', () => {
  const f = furnished();
  f.act(f.user, 'home.rent', { nodeId: 'tower' });
  const mine = f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_mine' }).layout[0];
  // Other accounts read their own (empty) home, never the visitor's.
  assert.deepEqual(f.home(f.third).layout, []);
  assert.equal(f.home(f.third).lease, null);
  const agent = f.agent(f.user);
  assert.throws(() => f.home(agent), { code: 'HUMAN_SESSION_REQUIRED' });
  const index = JSON.parse(f.store.getPublicRenderEncoded(worldSlug, `render-${f.store.getPublicHead(worldSlug).publishedRev}.json`).buffer);
  const publicText = [JSON.stringify(index), ...index.chunks.map(c => f.store.getPublicRenderEncoded(worldSlug, `block-${c.hash}.json`).buffer.toString('utf8')),
    JSON.stringify(f.store.getPublicHead(worldSlug)),
    JSON.stringify(f.store.getAgentWorldState({ worldSlug, principal: agent })),
    JSON.stringify(f.showcase('tower')), JSON.stringify(f.store.readLife(worldSlug, null, 'tower'))].join('\n');
  // The visitor's id is public only as the author of their own published work, never as a resident.
  for (const secret of [mine.modelId, mine.hash, 'desk-1', 'studio-v1","since']) assert(!publicText.includes(secret), secret);
  // The declaration itself is public.
  const tower = index.chunks.flatMap(c => JSON.parse(f.store.getPublicRenderEncoded(worldSlug, `block-${c.hash}.json`).buffer).items)
    .find(item => item[0] === 'tower');
  assert.deepEqual(tower[9].housing, housing());
  // A remix export copies the work's nodes, never anyone's room.
  f.act(f.user, 'home.place', { slotId: 'desk-2', workId: 'w_lamp' });
  assert.throws(() => f.store.remixWork({ worldSlug, workId: 'w_lamp', principal: f.third, targetParcelId: 'p_2_2' }), { code: 'REMIX_NOT_ALLOWED' },
    'allowing home models never grants remixing');
  const copy = f.store.remixWork({ worldSlug, workId: 'w_crate', principal: f.third, targetParcelId: 'p_2_2' });
  assert(!JSON.stringify(copy).includes(mine.modelId));
});

test('the showcase: explicit confirmation, unsigned by default, opt-in credit, withdrawable, honest when empty', () => {
  const f = furnished();
  assert.deepEqual(f.showcase().groups, [], 'no resident has published: the read model is empty, never a fake resident');
  f.act(f.user, 'home.rent', { nodeId: 'tower' });
  f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' });
  f.act(f.user, 'home.place', { slotId: 'desk-2', workId: 'w_mine' });
  assert.throws(() => f.act(f.user, 'home.showcase', { slotIds: ['desk-1'] }), { code: 'HOME_SHOWCASE_CONFIRM_REQUIRED' });
  assert.throws(() => f.act(f.user, 'home.showcase', { slotIds: ['sill-1'], confirm: true }), { code: 'HOME_SLOT_EMPTY' });
  assert.throws(() => f.act(f.user, 'home.showcase', { slotIds: ['desk-1', 'desk-2', 'sill-1', 'wall-1'], confirm: true }),
    { code: 'INVALID_HOME_ACTION' });
  f.act(f.user, 'home.showcase', { slotIds: ['desk-1'], confirm: true });
  assert.equal(f.showcase().groups[0].credit, null);
  assert(!JSON.stringify(f.showcase()).includes(f.user.userId), 'an unsigned group never names the resident');
  f.act(f.user, 'home.showcase', { slotIds: ['desk-1', 'desk-2'], confirm: true });
  const [group] = f.showcase().groups;
  assert.equal(group.credit, null);
  assert.deepEqual(group.entries.map(e => e.workId), ['w_lamp', 'w_mine']);
  const publicKeys = ['attribution', 'hash', 'origin', 'snapshot', 'subjectRev', 'titleI18n', 'workId'];
  assert(group.entries.every(entry => Object.keys(entry).every(k => publicKeys.includes(k))));
  assert.equal(group.entries[0].attribution.ownerId, f.owner.userId, 'credit points at the original');
  assert.equal(group.entries[0].origin.nodeId, 'lamp');
  f.act(f.user, 'home.showcase', { slotIds: ['desk-1'], credit: true, confirm: true });
  assert.equal(f.showcase().groups[0].credit, 'Name visitor');
  // Stowing a published piece removes it from the showcase; withdrawing clears it.
  f.act(f.user, 'home.unshowcase');
  assert.deepEqual(f.showcase().groups, []);
  assert.throws(() => f.act(f.user, 'home.unshowcase'), { code: 'HOME_SHOWCASE_EMPTY' });
  assert.throws(() => f.store.readShowcase(worldSlug, null, 'lamp'), { code: 'HOUSING_NOT_FOUND' });
});

test('counters are aggregates, creators see only their own works, and nothing feeds derivation or adoption', () => {
  const f = furnished();
  const reception = () => f.store.getReception({ worldSlug, workId: 'w_lamp', principal: f.owner });
  const before = JSON.stringify(reception());
  f.act(f.user, 'home.rent', { nodeId: 'tower' });
  f.act(f.user, 'home.enter');
  f.act(f.user, 'home.enter');
  f.act(f.user, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' });
  f.act(f.user, 'home.place', { slotId: 'desk-2', workId: 'w_lamp' });
  f.act(f.user, 'home.showcase', { slotIds: ['desk-1'], confirm: true });
  f.act(f.third, 'home.rent', { nodeId: 'tower' });
  f.act(f.third, 'home.place', { slotId: 'desk-1', workId: 'w_lamp' });
  const visit = f.act(f.third, 'home.visit', { workId: 'w_lamp', from: 'showcase' });
  assert.equal(visit.counted, true);
  assert.equal(visit.origin.nodeId, 'lamp');
  assert.equal(f.act(f.third, 'home.visit', { workId: 'w_lamp', from: 'showcase' }).counted, false, 'once per account, work, origin and day');
  f.act(f.user, 'home.visit', { workId: 'w_lamp', from: 'room' });
  f.advance(day);
  f.act(f.user, 'home.enter');
  const work = f.store.readHomeStats(worldSlug, f.owner, 'w_lamp');
  assert.deepEqual({ ...work, serverTime: 0 }, { ok: true, serverTime: 0, workId: 'w_lamp', firstPlacements: 2, placedNow: 3,
    showcasedNow: 1, visits: { room: 1, showcase: 1 } });
  assert.throws(() => f.store.readHomeStats(worldSlug, f.user, 'w_lamp'), { code: 'HOME_STATS_DENIED' });
  assert.equal(f.store.readHomeStats(worldSlug, f.user, 'w_mine').firstPlacements, 0);
  const world = f.store.readHomeStats(worldSlug, f.owner, null);
  assert.equal(world.moveIns, 2);
  assert.equal(Object.values(world.homecomings).reduce((a, b) => a + b, 0), 2, 'deduplicated per natural day');
  assert.equal(world.showcases, 1);
  assert.equal(world.leasedNow, 2);
  assert(!JSON.stringify(world).includes(f.user.userId) && !JSON.stringify(work).includes(f.user.userId));
  assert.throws(() => f.store.readHomeStats(worldSlug, f.user, null), { code: 'HOME_STATS_DENIED' });
  assert.equal(JSON.stringify(reception()), before, 'home models are not remixes: reception, derivation and adoption stay unchanged');
});

test('rate limit and persistence across restart', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'homes-http-'));
  const snapshotPath = path.join(dir, 'state.json');
  t.after(async () => { for (const p of [snapshotPath, snapshotPath + '.wal']) await rm(p, { force: true }); await rmdir(dir); });
  const a = furnished({ snapshotPath });
  a.act(a.user, 'home.rent', { nodeId: 'tower' });
  a.act(a.user, 'home.place', { slotId: 'desk-1', workId: 'w_mine' });
  await a.store.flushPersistence();
  const saved = JSON.parse(await readFile(snapshotPath, 'utf8'));
  assert.equal(saved.homes.length, 1);
  const b = fixture({ snapshotPath, reload: true });
  assert.equal(b.home(b.user).layout[0].workId, 'w_mine');
  let limited = null;
  for (let i = 0; i < HOME_LIMITS.actionsPerMinute + 1 && !limited; i++) {
    try { b.act(b.user, 'home.visit', { workId: 'w_mine', from: 'room' }); } catch (error) { limited = error; }
  }
  assert.equal(limited?.code, 'HOME_RATE_LIMIT');
  await b.store.flushPersistence();
});

test('the official coast: the Bayview tower declares homes, chosen works allow models, the template stays clean', () => {
  const store = createUgcStore({ privateBetaLock: false, allowDemoLogin: true });
  const slug = 'polite-coast';
  const login = id => store.resolvePrincipalFromToken(store.demoLogin({ userId: id, displayName: id }).token);
  const guest = login('guest');
  const body = (kind, args, rev, requestId) => ({ kind, args, expected: { homeRev: rev }, requestId });
  const run = data => store.actHome(slug, guest, data, data.requestId, Buffer.byteLength(JSON.stringify(data)));
  let home = run(body('home.rent', { nodeId: 'n_pc0012' }, 0, 'coast-1'));
  assert.equal(home.lease.plan, 'studio-v1');
  const allowed = ['w_car_pink', 'w_car_mint', 'w_jump_ramp', 'w_artdeco_hotel', 'w_coral_plaza', 'w_mint_arcade',
    'w_seafront_seat', 'w_launch_cabin', 'w_bay_reading', 'w_late_sun'];
  const slots = home.layout.length ? [] : ['sill-1', 'desk-1', 'desk-2', 'wall-1', 'wall-2', 'cabinet-1'];
  let worst = 0;
  for (const [i, workId] of allowed.entries()) {
    home = run(body('home.place', { slotId: slots[i % slots.length], workId }, home.expected.homeRev, 'coast-p' + i));
    worst = Math.max(worst, home.layout.find(item => item.workId === workId).snapshot.cost.triangles);
  }
  for (const workId of ['w_sunset_ramen', 'w_bay_tower', 'w_hall_of_fame']) {
    assert.throws(() => run(body('home.place', { slotId: 'desk-1', workId }, home.expected.homeRev, 'coast-x' + workId)),
      { code: 'HOME_MODEL_DENIED' });
  }
  // Their owner may place their own works, but the two large buildings exceed the model budget.
  const studio = store.resolvePrincipalFromToken(store.demoLogin({ userId: 'u_ameng' }).token);
  const own = data => store.actHome(slug, studio, data, data.requestId, Buffer.byteLength(JSON.stringify(data)));
  const room = own(body('home.rent', { nodeId: 'n_pc0012' }, 0, 'studio-1'));
  for (const workId of ['w_sunset_ramen', 'w_bay_tower']) {
    assert.throws(() => own(body('home.place', { slotId: 'desk-1', workId }, room.expected.homeRev, 'studio-' + workId)),
      { code: 'HOME_MODEL_TOO_LARGE' });
  }
  assert.equal(own(body('home.place', { slotId: 'desk-1', workId: 'w_hall_of_fame' }, room.expected.homeRev, 'studio-own')).layout.length, 1);
  // A full lobby page stays inside one chunk's triangle budget at the model ceiling.
  assert(HOME_LIMITS.showcaseGroups * HOME_LIMITS.showcaseItems * HOME_LIMITS.modelTriangles <= CHUNK_BUDGET_LIMITS.triangles);
  assert(worst <= HOME_LIMITS.modelTriangles);
  const pack = buildCoastReleasePackage(sourceScene(), COAST);
  const nodes = pack.batches.flatMap(batch => batch.nodes);
  assert(nodes.every(node => !('housing' in node.meta) && !('allowHomeDisplay' in node.meta)), 'template copies carry neither');
});
const sourceScene = () => JSON.parse(readFileSync(new URL('../../scenes/polite-coast.json', import.meta.url), 'utf8'));

test('HTTP: capabilities, public showcase, human-only home and stats, and the unified act entry', async t => {
  const f = furnished();
  const route = createUgcRouter({ store: f.store });
  const server = http.createServer((req, res) => route(req, res, new URL(req.url, 'http://127.0.0.1')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { route.close(); server.close(); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/v4/gai/v5';
  const token = userId => f.store.demoLogin({ userId }).token;
  const visitor = token('visitor'), writer = token('writer');
  const { deviceCode, userCode } = f.store.createDeviceCode({ scopes: ['life.act'] });
  f.store.approveDeviceCode({ ownerUserId: 'visitor', userCode, scopes: ['life.act'], worldSlug });
  const agentToken = f.store.exchangeDeviceToken({ deviceCode }).accessToken;
  async function call(pathname, { auth, body, key, status = 200 } = {}) {
    const res = await fetch(base + pathname, { headers: { 'content-type': 'application/json', origin: base.split('/api')[0],
      ...(auth && { authorization: 'Bearer ' + auth }), ...(key && { 'idempotency-key': key }) },
      ...(body && { method: 'POST', body: JSON.stringify(body) }) });
    const json = await res.json();
    assert.equal(res.status, status, pathname + ' ' + (json.error?.code ?? ''));
    return json;
  }
  const caps = await call('/capabilities');
  assert.deepEqual(caps.homes.actions, HOME_ACTIONS_EXPECTED);
  assert.equal(caps.homes.plans[0].id, 'studio-v1');
  assert.equal(caps.homes.limits.leaseDays, 30);
  assert.deepEqual((await call(`/worlds/${worldSlug}/showcase?nodeId=tower`)).groups, []);
  await call(`/worlds/${worldSlug}/showcase`, { status: 400 });
  await call(`/worlds/${worldSlug}/home`, { status: 401 });
  await call(`/worlds/${worldSlug}/home`, { auth: agentToken, status: 403 });
  const empty = await call(`/worlds/${worldSlug}/home`, { auth: visitor });
  const rent = { kind: 'home.rent', args: { nodeId: 'tower' }, expected: empty.expected, requestId: 'http-1' };
  await call(`/worlds/${worldSlug}/act`, { auth: agentToken, body: { ...rent, requestId: 'http-a' }, key: 'http-a', status: 403 });
  const rented = await call(`/worlds/${worldSlug}/act`, { auth: visitor, body: rent, key: 'http-1' });
  assert.equal(rented.lease.nodeId, 'tower');
  assert.deepEqual(await call(`/worlds/${worldSlug}/act`, { auth: visitor, body: rent, key: 'http-1' }), rented);
  assert.equal((await call(`/worlds/${worldSlug}/home/stats?workId=w_tower`, { auth: writer })).workId, 'w_tower');
  assert.equal((await call(`/worlds/${worldSlug}/home/stats`, { auth: writer })).moveIns, 1);
  await call(`/worlds/${worldSlug}/home/stats?workId=w_tower`, { auth: visitor, status: 403 });
});

test('the live-world path: planned public commits bring a pre-homes coast to the scene source', async () => {
  const { planHousingCommits } = await import('../../tools/publish-housing.mjs');
  const scene = sourceScene();
  const legacy = { ...scene, nodes: scene.nodes.map(node => {
    const { housing: _h, allowHomeDisplay: _a, ...meta } = node.meta ?? {};
    return node.meta ? { ...node, meta } : node;
  }) };
  const store = createUgcStore({ privateBetaLock: false, allowDemoLogin: true, sceneLoader: () => structuredClone(legacy) });
  const studio = store.resolvePrincipalFromToken(store.demoLogin({ userId: 'u_ameng' }).token);
  assert.throws(() => store.readShowcase('polite-coast', null, 'n_pc0012'), { code: 'HOUSING_NOT_FOUND' });
  const commits = planHousingCommits(scene.nodes);
  assert(commits.every(c => c.chunks.length <= 4));
  for (const { body } of commits) store.commitOps({ worldSlug: 'polite-coast', principal: studio, requestId: body.requestId, ops: body.ops });
  assert.deepEqual(store.readShowcase('polite-coast', null, 'n_pc0012').groups, []);
  const guest = store.resolvePrincipalFromToken(store.demoLogin({ userId: 'guest' }).token);
  const run = data => store.actHome('polite-coast', guest, data, data.requestId, Buffer.byteLength(JSON.stringify(data)));
  const room = run({ kind: 'home.rent', args: { nodeId: 'n_pc0012' }, expected: { homeRev: 0 }, requestId: 'live-1' });
  assert.equal(run({ kind: 'home.place', args: { slotId: 'desk-1', workId: 'w_coral_plaza' }, expected: room.expected, requestId: 'live-2' })
    .layout[0].workId, 'w_coral_plaza');
});
