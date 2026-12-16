import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createServer } from '../server.mjs';
import { createUgcStore, DEFAULT_CONSENT_VERSION } from '../lib/ugc-store.mjs';
import { readCatalog, roadBand, roadConflicts } from '../lib/solver.mjs';
import { isRoadSurface, ROAD_CLEARANCE } from '../../tools/wishdesk-contract.mjs';
import { coastRoadFixOps, COAST_ROAD_FIX_IDS } from '../../tools/road-clearance-coast-fix.mjs';
import { auditRoadClearance } from '../../tools/road-clearance-audit.mjs';

const worldSlug = 'road-clear';
const scene = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const coast = () => scene('../../scenes/polite-coast.json');
const PALM = 'kenney-nature/tree_palmDetailedTall';
const JUMP = { type: 'jump_pad', boostY: 12.5, boostForward: 10, radius: 2.1 };
const STAR = { type: 'checkpoint_collect', group: 'tour', order: 1, label: 'Star' };

// A fixed-height road along x = 0 (asphalt x -3..3, y 15) and a terrain-following lane at x = 40.
const road = (id, p, points, width, extra = {}) => ({ op: 'add', node: {
  id, kind: 'path', transform: { p, r: [0, 0, 0], s: [1, 1, 1] },
  params: { style: 'asphalt', points, width, ...extra },
} });
const MAIN = road('main', [0, 15, 0], [[0, -60], [0, 60]], 6, { drape: false });
const LANE = road('lane', [40, 15, 0], [[0, -60], [0, 60]], 4);

function setup() {
  const store = createUgcStore({ allowDemoLogin: true, privateBetaLock: false });
  const login = userId => store.resolvePrincipalFromToken(store.demoLogin({ userId }).token);
  const owner = login('builder'), visitor = login('neighbor');
  store.createWorld({ slug: worldSlug, mode: 'open', ownerUserId: owner.userId });
  let seq = 0;
  const commit = (ops, principal = owner, collabGrantId = null) => store.commitOps({
    worldSlug, principal, requestId: `road_${++seq}`, ops, collabGrantId,
  });
  commit([MAIN, LANE]);
  const pair = () => {
    const scopes = ['world:read', 'scene:commit'];
    const { userCode, deviceCode } = store.createDeviceCode({ scopes });
    store.approveDeviceCode({ ownerUserId: owner.userId, userCode, scopes, worldSlug });
    return store.resolvePrincipalFromToken(store.exchangeDeviceToken({ deviceCode }).accessToken);
  };
  return { store, owner, visitor, commit, pair };
}
const box = (id, p, size = [2, 2, 2], meta = {}) => ({ op: 'add', node: {
  id, kind: 'box', transform: { p, r: [0, 0, 0], s: [1, 1, 1] }, params: { size }, meta: { workId: 'w_' + id, ...meta },
} });
const patch = (id, value) => ({ op: 'patch', id, patch: value });
const blocked = (nodeId, roadId = 'main') => ({
  code: 'ROAD_CLEARANCE', status: 422,
  details: { nodeId, roadId, clearanceM: ROAD_CLEARANCE.clearanceM, conflicts: [{ nodeId, roadId }] },
});

test('every writer is held to the same road: world owner, paired Agent, add and move', () => {
  const { commit, pair } = setup();
  assert.throws(() => commit([box('hut', [0, 15, 10])]), blocked('hut'));
  assert.throws(() => commit([box('hut', [0, 15, 10])], pair()), blocked('hut'));
  // The refused batch wrote nothing, so the same id is still free off the road.
  commit([box('hut', [8, 15, 10])]);
  // Touching the asphalt edge is not overlapping it.
  commit([box('kiosk', [4, 15, 20])]);
  assert.throws(() => commit([patch('kiosk', { transform: { p: [3.9, 15, 20] } })]), blocked('kiosk'));
  assert.throws(() => commit([patch('hut', { transform: { p: [1, 15, 10] } })], pair()), blocked('hut'));
});

test('overhead parts clear 4.5 m above a fixed road; supports and a terrain-following road do not', () => {
  const { commit } = setup();
  commit([box('banner', [0, 19.5, 10], [8, 1, 1])]);
  assert.throws(() => commit([box('low_banner', [0, 19.4, 12], [8, 1, 1])]), blocked('low_banner'));
  assert.throws(() => commit([box('post', [0, 15, 14], [0.3, 4.5, 0.3])]), blocked('post'));
  commit([box('culvert', [0, 10, 16], [2, 3, 2])]);
  for (const y of [15, 40, 200]) {
    assert.throws(() => commit([box('balloon', [40, y, 0], [1, 1, 1])]), blocked('balloon', 'lane'));
  }
});

test('public categories that keep the road usable pass; their size limits are enforced', () => {
  const { commit } = setup();
  commit([
    { op: 'add', node: { id: 'car', kind: 'vehicle', transform: { p: [0, 15, 30] }, params: { style: 'coupe' }, meta: { workId: 'w_car' } } },
    { op: 'add', node: { id: 'trail', kind: 'path', transform: { p: [-10, 15, 34] }, params: { points: [[0, 0], [20, 0]] }, meta: { workId: 'w_trail' } } },
    box('ramp', [0, 15, -10], [3, 1.5, 6], { behaviors: [JUMP] }),
  ]);
  commit([box('ramp_rail', [1.2, 16.5, -10], [0.2, 0.1, 5.5], { workId: 'w_ramp' })]);
  assert.throws(() => commit([box('ramp_arch', [1.2, 15, -10], [0.2, 2, 1], { workId: 'w_ramp' })]), blocked('ramp_arch'));
  assert.throws(() => commit([box('wall_ramp', [0, 15, -25], [3, 3, 4], { behaviors: [JUMP] })]), blocked('wall_ramp'));
  commit([box('star', [0, 17, -30], [1.7, 1.67, 0.72], { behaviors: [STAR] })]);
  assert.throws(() => commit([box('big_star', [0, 17, -34], [2.5, 1, 1], { behaviors: [STAR] })]), blocked('big_star'));
  // A palm beside the road may spread its crown over it: only the part below 4.5 m takes up road space.
  const palm = (id, x) => ({ op: 'add', node: { id, kind: 'asset', params: { asset: PALM },
    transform: { p: [x, 15, 45], r: [0, 22, 0], s: [3.9, 5.6, 3.9] }, meta: { workId: 'w_grove' } } });
  commit([palm('palm', -5.85)]);
  assert.throws(() => commit([palm('palm_on_road', -2)]), blocked('palm_on_road'));
});

test('existing nodes stay; editing one or moving its parent onto a road is checked', () => {
  const { commit } = setup();
  commit([box('shed', [70, 15, 10])]);
  commit([road('late', [70, 15, 0], [[0, -20], [0, 20]], 6, { drape: false })]);
  commit([box('fresh', [90, 15, 10])]);
  assert.throws(() => commit([patch('shed', { name: 'Shed' })]), blocked('shed', 'late'));
  commit([{ op: 'remove', id: 'shed' }]);
  commit([
    { op: 'add', node: { id: 'deck', kind: 'group', transform: { p: [10, 15, -40] }, meta: { workId: 'w_deck' } } },
    { op: 'add', node: { id: 'deck_top', kind: 'box', parent: 'deck', transform: { p: [0, 0, 0] }, params: { size: [2, 1, 2] }, meta: { workId: 'w_deck' } } },
  ]);
  assert.throws(() => commit([patch('deck', { transform: { p: [0, 15, -40] } })]), blocked('deck_top'));
});

test('collaboration preview, approval and commit give the same verdict; remix placement and revert are checked', () => {
  const { store, owner, visitor, commit } = setup();
  store.claimParcel({ worldSlug, principal: owner, gx: 0, gz: 0 });
  store.claimParcel({ worldSlug, principal: visitor, gx: 1, gz: 0 });
  commit([box('display', [8, 15, 4], [2, 2, 2], { workId: 'display', allowRemix: true })]);
  const ops = [patch('display', { transform: { p: [2, 15, 4] } })];
  const comment = store.createWorkComment({ worldSlug, principal: visitor, workId: 'display',
    body: 'Closer to the road', kind: 'collab_request', proposedDiff: { ops } });
  const decision = { worldSlug, principal: owner, commentId: comment.id };
  assert.throws(() => store.previewWorkComment(decision), blocked('display'));
  assert.throws(() => store.approveWorkComment({ ...decision, decision: 'approved' }), blocked('display'));
  assert.throws(() => commit(ops), blocked('display'));

  // A neighbour's copy lands 16 m east, on a wide road rooted in the unclaimed parcel next to it.
  commit([road('east', [24, 15, -2], [[-4, 0], [4, 0]], 16, { drape: false })]);
  const remix = () => store.remixWork({ worldSlug, workId: 'display', principal: visitor,
    targetWorldSlug: worldSlug, targetParcelId: 'p_1_0' });
  assert.throws(remix, error => error.code === 'ROAD_CLEARANCE' && error.status === 422
    && error.details.roadId === 'east' && /^n_/.test(error.details.nodeId) && error.details.nodeId !== 'display');

  commit([box('tent', [100, 15, -60])]);
  const removed = commit([{ op: 'remove', id: 'tent' }]);
  commit([road('south', [100, 15, -60], [[-10, 0], [10, 0]], 6, { drape: false })]);
  const preview = store.previewRevert({ worldSlug, principal: owner, commitId: removed.commitId });
  assert.throws(() => store.applyRevert({ worldSlug, principal: owner, previewHash: preview.previewHash }),
    blocked('tent', 'south'));
});

test('the current official coast clears its roads; frozen releases are reported, never changed', async () => {
  const catalog = new Map((await readCatalog()).items.map(item => [item.id, item]));
  assert.deepEqual(auditRoadClearance(coast().nodes, { catalog }).conflicts, []);
  const v9 = auditRoadClearance(scene('../templates/polite-coast@9.json').nodes, { catalog });
  assert.deepEqual(v9.conflicts.map(c => c.nodeId).sort(), [...COAST_ROAD_FIX_IDS].sort());
  assert(v9.conflicts.every(c => c.roadId === 'n_ap002'));
});

test('road checks on the whole coast are deterministic and fast enough for every preflight', async () => {
  const { nodes } = coast();
  const catalog = new Map((await readCatalog()).items.map(item => [item.id, item]));
  const byId = new Map(nodes.map(n => [n.id, n]));
  const get = id => byId.get(id);
  const bands = nodes.filter(isRoadSurface).map(n => roadBand(n, get));
  const ramps = nodes.filter(n => n.meta?.behaviors?.some(b => b?.type === 'jump_pad'));
  // All 263 nodes as subjects; the palms whose crowns overlap a road go through the below-clearance cut.
  const run = () => roadConflicts(nodes, bands, { get, catalog, rule: ROAD_CLEARANCE, ramps });
  const first = run();
  const samples = [];
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    assert.deepEqual(run(), first);
    samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  // Measured about 2 ms on a desktop; the gate leaves room for a loaded CI machine.
  assert(samples[3] < 50, `whole-coast road check median ${samples[3].toFixed(2)} ms`);
});

test('a frozen template still creates a city; afterwards its road-crossing buildings are checked and the prepared fix applies', async t => {
  const inbox = [];
  const store = createUgcStore({ publicMode: true, allowDemoLogin: false, selfServeWorlds: true, privateBetaLock: true,
    betaAccessCodes: [], cityMailEnv: {}, sendCityMail: async m => inbox.push(m),
    xOAuth: { clientId: '', clientSecret: '', apiBase: 'https://api.x.com', redirectUri: '' } });
  const server = await createServer({ publicMode: true, ugcStore: store });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const api = async (url, token, data, status = 200) => {
    const response = await fetch(origin + url, {
      method: data ? 'POST' : 'GET', body: data ? JSON.stringify(data) : undefined,
      headers: { origin, 'content-type': 'application/json', ...(token && { authorization: 'Bearer ' + token }),
        ...(data?.requestId && { 'idempotency-key': data.requestId }) },
    });
    const result = await response.json();
    assert.equal(response.status, status, url + ' ' + result.error?.code);
    return result;
  };
  const request = { purpose: 'login', email: 'harbour@example.org', browser: 'local', ip: '127.0.0.1' };
  const { challengeId } = await store.identities.requestEmail(request);
  const { token } = await store.completeEmail({ ...request, code: inbox.at(-1).text.match(/\d{6}/)[0], challengeId });
  const caps = await api('/gai/v5/capabilities');
  assert.deepEqual(caps.roads, JSON.parse(JSON.stringify(ROAD_CLEARANCE)));

  const slug = 'harbour';
  await api('/api/v4/worlds', token, { selfServe: true, slug, mode: 'open',
    openConsent: { accepted: true, version: DEFAULT_CONSENT_VERSION },
    worldManifest: { version: 9, template: 'polite-coast@9' } }, 201);
  const commits = '/api/v4/gai/v4/worlds/' + slug + '/commits';
  await api(commits, token, { requestId: 'unrelated', ops: [{ op: 'patch', id: 'n_pc0016', patch: { name: 'Palm' } }] });
  const rename = await api(commits, token, { requestId: 'rename', ops: [patch('n_tw014a', { name: 'Bay 14' })] }, 422);
  assert.equal(rename.error.code, 'ROAD_CLEARANCE');
  assert.deepEqual([rename.error.details.nodeId, rename.error.details.roadId], ['n_tw014a', 'n_ap002']);

  const { ops, refused } = coastRoadFixOps({ target: coast().nodes, before: scene('../templates/polite-coast@9.json').nodes });
  assert.deepEqual(refused, []);
  await api(commits, token, { requestId: 'road-fix', ops });
  await api(commits, token, { requestId: 'rename-after', ops: [patch('n_tw014a', { name: 'Bay 14' })] });
});
