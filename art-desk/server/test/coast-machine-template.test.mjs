import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';
import { buildCoastReleasePackage, canonicalHash, createUgcStore, DEFAULT_CONSENT_VERSION } from '../lib/ugc-store.mjs';
import { planTemplate, privateTemplateBatches } from '../lib/world-template.mjs';
import {
  COAST, COAST_V8, MACHINE_TEMPLATE_SCOPE, WORLD_TEMPLATES, readWorldTemplate, templateDigest, verifyWorldTemplate,
} from '../../tools/world-template.mjs';

// Start from the last frozen coast without machines. Keep the synthetic workshop
// independent of the number and position of devices on the current street.
// The copies below are installed through ordinary public commits, which keep public
// roads clear. Four frozen v8 buildings reach into the harbour road; take their
// current, road-clear placement from the live scene source (the frozen file is unchanged).
const ROAD_CLEAR_IDS = ['n_tw014a', 'n_tw016a', 'n_ap003', 'n_ma002'];
const scene = () => {
  const source = JSON.parse(readFileSync(new URL('../templates/polite-coast@8.json', import.meta.url), 'utf8'));
  const current = JSON.parse(readFileSync(new URL('../../scenes/polite-coast.json', import.meta.url), 'utf8'));
  for (const id of ROAD_CLEAR_IDS) {
    const node = source.nodes.find(n => n.id === id);
    const fixed = current.nodes.find(n => n.id === id);
    if (node && fixed) Object.assign(node, { transform: fixed.transform, params: fixed.params });
  }
  return source;
};
const consent = { accepted: true, version: DEFAULT_CONSENT_VERSION };
const config = { publicMode: true, allowDemoLogin: false, selfServeWorlds: true, privateBetaLock: true,
  betaAccessCodes: [], cityMailEnv: {}, xOAuth: { clientId: '', clientSecret: '', apiBase: 'https://api.x.com', redirectUri: '' } };
// public-scene.mjs MAX_BYTES: no public block may exceed it.
const BLOCK_LIMIT = 256 * 1024;

const blueprint = () => ({
  initial: 'rest',
  states: [{ id: 'rest', visual: 'rest', on: { nudge: 'lit' } }, { id: 'lit', visual: 'lit', on: { nudge: 'rest' } }],
  labels: { nudge: { en: 'Nudge', 'zh-CN': '拨一下', ja: '押す' } },
});

function fixture({ responders = 2 } = {}) {
  const source = scene();
  const candidates = source.nodes.filter(n => n.meta?.workId && n.parent == null && !n.meta.grips
    && n.kind !== 'terrain' && !n.meta.behaviors?.some(b => b?.type === 'reaction'));
  const works = [...new Map(candidates.map(n => [n.meta.workId, n])).values()];
  assert(works.length > responders, 'fixture needs a machine and responders from distinct works');
  const [machineNode, ...rest] = works;
  machineNode.meta.machine = blueprint();
  machineNode.meta.approach = machineNode.meta.approach || [0, 0, 1.5];
  const group = rest.slice(0, responders);
  for (const node of group) {
    node.meta.behaviors = [{ type: 'reaction', listen: machineNode.meta.workId + '/lit', fallback: 'idle', lift: 0.5 }];
  }
  return { source, machineId: machineNode.id, workId: machineNode.meta.workId, responderIds: group.map(n => n.id) };
}

// A fixture release differs from the shipped pin only by its digest. It is never published.
function release(pack) {
  const pinned = { ...COAST, sha256: templateDigest(pack) };
  return { release: pinned, templates: WORLD_TEMPLATES.map(d => d.id === COAST.id ? pinned : d) };
}

async function start(t, overrides = {}) {
  const inbox = [];
  const store = createUgcStore({ ...config, sendCityMail: async m => inbox.push(m), ...overrides });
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
    const text = await response.text();
    const result = JSON.parse(text);
    assert.equal(response.status, status, url + ' ' + result.error?.code);
    return Object.defineProperty(result, 'bytes', { value: Buffer.byteLength(text) });
  };
  const owner = async email => {
    const request = { purpose: 'login', email, browser: 'local', ip: '127.0.0.1' };
    const { challengeId } = await store.identities.requestEmail(request);
    const code = inbox.at(-1).text.match(/\d{6}/)[0];
    return store.completeEmail({ ...request, code, challengeId });
  };
  return { api, store, origin, owner };
}

async function render(api, slug) {
  const prefix = '/api/v4/public/world/' + slug + '/';
  const head = await api(prefix + 'head.json');
  const index = await api(head.renderIndexUrl);
  const nodes = new Map(), blocks = [];
  for (const { hash } of index.chunks) {
    const block = await api(prefix + 'block-' + hash + '.json');
    blocks.push(block);
    for (const [id, , , , , , , , , meta] of block.items) nodes.set(id, meta);
  }
  return { head, nodes, blocks };
}

// Install the planned add-only batches through the ordinary public commit path, as any
// stranger with a blank world and the public package could.
async function install(api, token, slug, batches) {
  for (const { chunkId, ops } of batches) {
    await api('/api/v4/gai/v4/worlds/' + slug + '/commits', token, { requestId: 'tpl-' + slug + '-' + chunkId, ops });
  }
}

test('a staticMachines release packs exactly the blueprints the standard render declares, from the pinned source only', async t => {
  const { source, machineId, workId, responderIds } = fixture();
  const pack = buildCoastReleasePackage(source, COAST);
  const { release: pinned, templates } = release(pack);
  assert.deepEqual(pack.scope, MACHINE_TEMPLATE_SCOPE);
  const nodes = pack.batches.flatMap(b => b.nodes);
  assert.deepEqual(nodes.filter(n => n.meta.machine).map(n => n.id), [machineId]);
  const packed = nodes.find(n => n.id === machineId);
  assert.deepEqual(packed.meta.machine, source.nodes.find(n => n.id === machineId).meta.machine);
  assert.equal(packed.meta.workId, workId);
  for (const id of responderIds) assert.equal(nodes.find(n => n.id === id).meta.behaviors[0].listen, workId + '/lit');
  // A changed scene never passes under the shipped pin. It has to be repinned.
  const { api } = await start(t);
  const caps = await api('/gai/v5/capabilities');
  assert.throws(() => verifyWorldTemplate(pack, caps), { code: 'WORLD_TEMPLATE_UNAVAILABLE' });
  const fixtureCaps = { ...caps, worldTemplates: templates };
  assert.doesNotThrow(() => verifyWorldTemplate(pack, fixtureCaps, pinned));
  const { template, batches } = planTemplate(pack, pinned, templates);
  assert.equal(template.staticMachines, true);
  assert(batches.flatMap(b => b.ops).some(op => op.node.meta.machine));

  const machineOf = p => p.batches.flatMap(b => b.nodes).find(n => n.id === machineId);
  const denied = [
    p => { machineOf(p).meta.machine.script = 'run()'; },
    p => { machineOf(p).meta.machine.states[0].run = 'fetch'; },
    p => { machineOf(p).meta.machine.states[0].on = { nudge: 7 }; },
    p => { machineOf(p).meta.machine = 'machine'; },
    p => { machineOf(p).parent = responderIds[0]; },
    p => { delete machineOf(p).meta.workId; },
    p => { delete p.scope; },
    p => { p.scope = { ...MACHINE_TEMPLATE_SCOPE, private: ['geometry', 'machines'] }; },
  ];
  for (const change of denied) {
    const edited = structuredClone(pack);
    change(edited);
    assert.throws(() => verifyWorldTemplate(edited, fixtureCaps, pinned), { code: 'WORLD_TEMPLATE_MACHINE_DENIED' });
  }
  // A well-formed but altered blueprint is a different release.
  const altered = structuredClone(pack);
  machineOf(altered).meta.machine.states[1].on = { nudge: 'rest', hold: 'lit' };
  assert.throws(() => verifyWorldTemplate(altered, fixtureCaps, pinned), { code: 'WORLD_TEMPLATE_UNAVAILABLE' });
  // Over this site's machine budget, or without its interaction action, the release is incompatible.
  const { limits } = caps.machine;
  for (const patch of [{ machineBytes: 32 }, { states: 1 }, { edges: 1 }, { outgoing: 0 }]) {
    const tight = { ...fixtureCaps, machine: { ...caps.machine, limits: { ...limits, ...patch } } };
    assert.throws(() => verifyWorldTemplate(pack, tight, pinned), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  }
  const noInteract = { ...fixtureCaps, actionKinds: caps.actionKinds.filter(k => k !== 'world.interact') };
  assert.throws(() => verifyWorldTemplate(pack, noInteract, pinned), { code: 'WORLD_TEMPLATE_INCOMPATIBLE' });
  // Older releases can never carry a blueprint or a scope, even under a widened descriptor.
  const v8 = await readWorldTemplate((await start(t)).origin, fetch, COAST_V8.id);
  const smuggled = structuredClone(v8);
  smuggled.batches.flatMap(b => b.nodes).find(n => n.id === machineId).meta.machine = blueprint();
  const widened = { ...caps, worldTemplates: caps.worldTemplates.map(d => d.id === COAST_V8.id ? { ...d, staticMachines: true } : d) };
  assert.throws(() => verifyWorldTemplate(smuggled, caps), { code: 'WORLD_TEMPLATE_MACHINE_DENIED' });
  assert.throws(() => verifyWorldTemplate(smuggled, widened), { code: 'WORLD_TEMPLATE_MACHINE_DENIED' });
  assert.throws(() => verifyWorldTemplate({ ...v8, scope: MACHINE_TEMPLATE_SCOPE }, caps), { code: 'WORLD_TEMPLATE_MACHINE_DENIED' });
});

test('the builder fails closed when a source blueprint would not surface through the standard render', () => {
  const orphan = fixture({ responders: 0 });
  delete orphan.source.nodes.find(n => n.id === orphan.machineId).meta.workId;
  assert.throws(() => buildCoastReleasePackage(orphan.source, COAST), { message: 'WORLD_TEMPLATE_UNAVAILABLE' });
  const broken = fixture({ responders: 0 });
  broken.source.nodes.find(n => n.id === broken.machineId).meta.machine.initial = 'missing';
  assert.throws(() => buildCoastReleasePackage(broken.source, COAST));
  // An older release built from the same fixture never takes the blueprint along.
  const ok = fixture({ responders: 0 });
  const legacy = buildCoastReleasePackage(ok.source, COAST_V8);
  assert.equal(legacy.scope, undefined);
  assert(legacy.batches.every(b => b.nodes.every(n => n.meta.machine === undefined)));
});

test('an open copy runs a fresh, isolated instance with the same machineHash; strangers use it but cannot edit it', async t => {
  const snapshotPath = path.join(mkdtempSync(path.join(tmpdir(), 'coast-machine-')), 'state.json');
  const { api, store, owner } = await start(t, { snapshotPath });
  const { source, machineId, workId, responderIds } = fixture();
  const pack = buildCoastReleasePackage(source, COAST);
  const { release: pinned, templates } = release(pack);
  const plan = planTemplate(pack, pinned, templates);
  const hash = canonicalHash(source.nodes.find(n => n.id === machineId).meta.machine);
  const copies = [];
  for (const name of ['north', 'south']) {
    const { token } = await owner(name + '@example.org');
    const slug = 'coast-' + name;
    await api('/api/v4/worlds', token, { selfServe: true, slug, mode: 'open', openConsent: consent }, 201);
    await install(api, token, slug, structuredClone(plan.batches));
    copies.push({ slug, token });
  }
  const [north, south] = copies;
  // Anonymous view: the standard render marks the machine interactive with the source hash,
  // the responders as connected, and never exposes the blueprint.
  const { nodes, blocks } = await render(api, north.slug);
  assert.equal(nodes.get(machineId).interactive, true);
  assert.equal(nodes.get(machineId).machineHash, hash);
  assert.equal(nodes.get(machineId).workId, workId);
  assert.equal(nodes.get(machineId).subjectRev, 1);
  for (const id of responderIds) assert.equal(nodes.get(id).signalStatus, 'connected');
  for (const block of blocks) {
    assert(block.bytes <= BLOCK_LIMIT);
    assert.doesNotMatch(JSON.stringify(block), /"states"|"initial"|拨一下/);
  }
  const menu = async slug => (await api('/gai/v5/worlds/' + slug + '/machines?nodeId=' + machineId)).items[0];
  const first = await menu(north.slug);
  assert.equal(first.state, 'rest');
  assert.equal(first.stateRev, 1);
  assert.deepEqual(first.actions, ['nudge']);
  assert.equal(first.labels.nudge['zh-CN'], '拨一下');
  // A signed-in visitor without any edit right uses it; anonymous cannot act.
  const visitor = await owner('visitor@example.org');
  const act = (session, item, requestId, status = 200) => api('/gai/v5/worlds/' + north.slug + '/act', session,
    { requestId, kind: 'world.interact', args: { nodeId: machineId, event: 'nudge' }, expected: item.expected }, status);
  assert.equal((await act(null, first, 'anon', 401)).error.code, 'UNAUTHORIZED');
  const done = await act(visitor.token, first, 'nudge-1');
  assert.equal(done.item.state, 'lit');
  assert.equal(done.item.stateRev, 2);
  // Retry is idempotent, a conflicting retry and a stale state are refused.
  assert.deepEqual(await act(visitor.token, first, 'nudge-1'), done);
  assert.equal((await api('/gai/v5/worlds/' + north.slug + '/act', visitor.token, { requestId: 'nudge-1', kind: 'world.interact',
    args: { nodeId: machineId, event: 'nudge' }, expected: { ...first.expected, stateRev: 9 } }, 409)).error.code, 'IDEMPOTENCY_CONFLICT');
  assert.equal((await act(visitor.token, first, 'nudge-stale', 409)).error.code, 'MACHINE_STATE_STALE');
  const edit = await api('/api/v4/gai/v4/worlds/' + north.slug + '/commits', visitor.token,
    { requestId: 'take-over', ops: [{ op: 'patch', id: machineId, patch: { meta: { machine: blueprint() } } }] }, 403);
  assert.equal(edit.error.code, 'WORK_EDIT_REQUIRES_APPROVAL');
  // Separate worlds: the other copy and the official coast are untouched.
  const other = await menu(south.slug);
  assert.equal(other.state, 'rest');
  assert.equal(other.stateRev, 1);
  assert.notEqual(other.generation, first.generation);
  assert.equal((await render(api, south.slug)).nodes.get(machineId).machineHash, hash);
  assert.deepEqual((await api('/gai/v5/worlds/polite-coast/machines?nodeId=' + machineId)).items, []);
  // Restart keeps the state, fences old expectations, and accepts a fresh read.
  await store.currentWriteBarrier();
  const restored = createUgcStore({ ...config, snapshotPath });
  const item = JSON.parse(restored.getMachineMenuEncoded(north.slug, machineId, null).buffer).items[0];
  assert.equal(item.state, 'lit');
  assert.equal(item.stateRev, 2);
  const principal = { kind: 'human', userId: visitor.user.id };
  const action = (expected, requestId) => ({ requestId, kind: 'world.interact', args: { nodeId: machineId, event: 'nudge' }, expected });
  assert.throws(() => restored.interactMachine(north.slug, principal, action(done.item.expected, 'after'), 'after', 200),
    { code: 'RUNTIME_EPOCH_STALE' });
  assert.equal(restored.interactMachine(north.slug, principal, action(item.expected, 'again'), 'again', 200).item.state, 'rest');
});

test('a private copy keeps geometry only: no blueprint, approach or interactive hint, and no machine runtime', async t => {
  const { api, store, owner } = await start(t);
  const { source, machineId } = fixture();
  const pack = buildCoastReleasePackage(source, COAST);
  const { release: pinned, templates } = release(pack);
  const { template, batches } = planTemplate(pack, pinned, templates);
  const { token, user } = await owner('quiet@example.org');
  const slug = 'coast-quiet';
  await api('/api/v4/worlds', token, { selfServe: true, slug }, 201);
  // The unstripped blueprint is refused by a private world, as any private publish would be.
  const raw = batches.find(b => b.ops.some(op => op.node.id === machineId));
  assert.equal((await api('/api/v4/gai/v4/worlds/' + slug + '/commits', token,
    { requestId: 'raw', ops: raw.ops }, 403)).error.code, 'POLICY_DENIED');
  const seatIds = batches.flatMap(b => b.ops).filter(op => op.node.meta.grips && op.node.meta.approach).map(op => op.node.id);
  const stripped = privateTemplateBatches(structuredClone(batches), template);
  const strippedNodes = stripped.flatMap(b => b.ops.map(op => op.node));
  assert(strippedNodes.every(n => n.meta.machine === undefined && n.meta.grips === undefined));
  assert.equal(strippedNodes.find(n => n.id === machineId).meta.approach, undefined);
  // Seats lose their grips but keep their approach geometry, exactly as before.
  for (const id of seatIds) assert.ok(strippedNodes.find(n => n.id === id).meta.approach);
  await install(api, token, slug, stripped);
  const principal = { kind: 'human', userId: user.id };
  const node = store.getAgentChunk({ worldSlug: slug, principal,
    chunkId: raw.chunkId }).items.find(item => item.id === machineId)?.node;
  assert.ok(node, 'private copy keeps the geometry');
  assert.equal(node.meta.machine, undefined);
  assert.equal(node.meta.interactive, undefined);
  assert.equal(node.meta.approach, undefined);
  await api('/gai/v5/worlds/' + slug + '/machines?nodeId=' + machineId, null, null, 404);
  await api('/api/v4/public/world/' + slug + '/head.json', null, null, 404);
});

test('the default coast seed exposes a machine to anonymous viewers and signed-in players, in the render and the static base', async t => {
  const { source, machineId, workId } = fixture({ responders: 0 });
  const { api, owner } = await start(t, { sceneLoader: () => structuredClone(source) });
  const { head, nodes } = await render(api, 'polite-coast');
  assert.equal(head.publishedRev, 1);
  const meta = nodes.get(machineId);
  assert.equal(meta.interactive, true);
  assert.equal(meta.machineHash, canonicalHash(source.nodes.find(n => n.id === machineId).meta.machine));
  assert.equal(meta.workId, workId);
  assert.equal(meta.subjectRev, 1);
  const item = (await api('/gai/v5/worlds/polite-coast/machines?nodeId=' + machineId)).items[0];
  assert.equal(item.workId, workId);
  assert.equal(item.subjectRev, 1);
  // The browser reads the flagship's static base at revision 1, signed in or not. It must carry the
  // same interactive hint, workId and subjectRev the machine menu reports, or no button appears.
  const { loadWorldScene } = await import('../../src/ugc/world-scene.js');
  const { nearbyMachines } = await import('../../src/ugc/machines.js');
  const request = async url => {
    assert.equal(String(url), '/art-desk/scenes/polite-coast.json');
    return Response.json(structuredClone(source));
  };
  const world = { slug: 'polite-coast', name: 'Coast', visibility: 'open', publishedRev: 1 };
  for (const authenticated of [false, true]) {
    const scene = await loadWorldScene(world, authenticated, request);
    const base = scene.nodes.find(n => n.id === machineId);
    assert.equal(base.meta.interactive, true);
    assert.equal(base.meta.workId, item.workId);
    assert.equal(base.meta.subjectRev, item.subjectRev);
    assert(scene.nodes.filter(n => n.meta?.interactive).every(n => n.id === machineId));
    const [x, , z] = base.transform.p;
    const near = nearbyMachines(new Map(scene.nodes.map(n => [n.id, { json: n }])), { mode: 'walk', x, z }, null);
    assert.equal(near.target, machineId);
  }
  // Signed-in use works on the seed; anonymous use does not.
  const action = requestId => ({ requestId, kind: 'world.interact', args: { nodeId: machineId, event: 'nudge' }, expected: item.expected });
  await api('/gai/v5/worlds/polite-coast/act', null, action('anon'), 401);
  const { token } = await owner('player@example.org');
  assert.equal((await api('/gai/v5/worlds/polite-coast/act', token, action('play'))).item.state, 'lit');
});
