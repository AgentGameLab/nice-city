import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createServer } from '../server.mjs';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { scaffoldWork, preflightWork } from '../../tools/wishdesk-connect.mjs';
import { validatePublicSceneManifest } from '../lib/public-asset-gate.mjs';

const plot = 'p_0_0';
const slug = 'fresh-coast';
const start = (args = {}) => scaffoldWork({ parcel: plot, template: 'district', work: 'jet', ...args });

test('minimal and district sections are reproducible, use public nodes, and fit a combined chunk', async () => {
  const sections = ['launch', 'arcade', 'landing'].map((section, z) => start({ section, work: section, parcel: `p_0_${z}` }));
  const nodes = sections.flatMap(({ ops }) => ops.map(({ node }) => node));
  const checked = validatePublicSceneManifest({ nodes }, [], {});
  assert.deepEqual(checked.errors, []);
  assert.equal(checked.stats.chunks.c_0_0.dynamicLights, 2);
  for (const section of sections) {
    const result = await preflightWork(section);
    assert.deepEqual(result.issues, []);
    const expected = validatePublicSceneManifest({ nodes: section.ops.map((op) => op.node) }, [], {});
    assert.deepEqual(result.stats, expected.stats);
  }
  assert.deepEqual(start(), start());
  assert.equal(start().ops[0].node.meta.allowRemix, undefined);
  assert.equal(start({ 'allow-remix': true }).ops[0].node.meta.allowRemix, true);
  const { ops } = start({ template: 'minimal', at: '-8.125,15.8,8', parcel: 'p_-1_0' });
  assert.deepEqual(ops[0].node.transform.p, [-8.125, 15.8, 8]);
  assert.equal((await preflightWork({ ops })).ok, true);
  assert.throws(() => start({ template: 'minimal', at: '999,0,0' }), /--at/);
  assert.throws(() => start({ template: 'minimal', at: '8,,6' }), /--at/);
});

test('preflight reports invalid fields and nodes, refuses untrusted assets and catches projected overages', async () => {
  for (const [change, code] of [
    [(node) => { node.params.script = 'never evaluated'; }, 'EXECUTABLE_FIELD_FORBIDDEN'],
    [(node) => { node.kind = 'not-a-kind'; }, 'NODE_KIND_NOT_ALLOWED'],
    [(node) => { node.params.src = 'https://example.invalid/asset'; }, 'UNKNOWN_ASSET_REFERENCE'],
    [(node) => { node.meta.behaviors = [{ type: 'arbitrary' }]; }, 'BEHAVIOR_TYPE_NOT_ALLOWED'],
    [(node) => { node.meta.behaviors = [{ type: 'jump_pad', boostY: 99 }]; }, 'INVALID_BEHAVIOR_PARAM'],
    [(node) => { node.meta.attribution = {}; }, 'SERVER_OWNED_FIELD'],
    [(node) => { node.transform.p[0] = -1; }, 'WRONG_PARCEL_OR_POSITION'],
  ]) {
    const { ops } = start();
    change(ops[2].node);
    const { ok, issues } = await preflightWork({ ops });
    assert.equal(ok, false);
    assert.equal(issues[0].code, code);
    assert.equal(issues[0].nodeId, ops[2].node.id);
    assert.deepEqual(issues[0].path.slice(0, 3), ['ops', '2', 'node']);
  }
  const { ops } = start();
  ops.push({ op: 'add', node: { ...ops[0].node, id: 'more' } });
  assert.equal((await preflightWork({ ops })).issues[0].code, 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED');
  assert.equal((await preflightWork({ ops: [{ op: 'patch', id: 'other', patch: {} }] })).issues[0].code, 'NEED_ONLINE_BASE');
});

async function detachedCreator(t, { durable = false } = {}) {
  const root = fileURLToPath(new URL('../../../.tmp/', import.meta.url));
  await fs.mkdir(root, { recursive: true });
  const dir = await fs.mkdtemp(path.join(root, 'nc-creator-'));
  const publicReads = [], catalogReads = [];
  let server, origin, store;
  async function open() {
    const options = { publicMode: true, allowDemoLogin: true, privateBetaLock: true,
      betaAccessCodes: ['creator-test'], vaultSink: {} };
    store = createUgcStore({ ...options, snapshotPath: durable ? path.join(dir, 'world.json') : '' });
    server = await createServer({ ...options, ugcStore: store });
    server.on('request', req => {
      if (req.url.includes('/assets?asset=')) catalogReads.push(new URL(req.url, origin).searchParams.get('asset'));
      if (req.url.startsWith('/api/v4/public/world/')) {
        publicReads.push({ url: req.url, authenticated: Boolean(req.headers.authorization || req.headers.cookie) });
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = `http://127.0.0.1:${server.address().port}`;
  }
  async function close() {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    // A closed socket does not drain the store's idle checkpoint. Keep WAL
    // recovery under test without leaving a writer racing restart or cleanup.
    if (durable) await store.flushPersistence({ checkpoint:false });
  }
  await open();
  t.after(async () => {
    if (server.listening) await close();
    for (const file of await fs.readdir(dir)) await fs.unlink(path.join(dir, file));
    await fs.rmdir(dir);
  });
  async function post(route, body, token, status = 200, headers = {}) {
    const response = await fetch(`${origin}/api/v4${route}`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-beta-code': 'creator-test',
        ...(token && { authorization: `Bearer ${token}` }), ...headers }, body: JSON.stringify(body) });
    const data = await response.json();
    assert.ok([status].flat().includes(response.status), `${route} ${response.status} ${data.error?.code || ''}`);
    return data;
  }
  const a = await post('/auth/demo-login', { userId: 'u_one', displayName: 'One' });
  const b = await post('/auth/demo-login', { userId: 'u_two', displayName: 'Two' });
  const { world } = await post('/worlds', { slug, name: 'Fresh', mode: 'open' }, a.token, 201);
  const skill = await (await fetch(`${origin}/worlds/${slug}/skill.md`)).text();
  assert.match(skill, /wishdesk-connect[.]mjs/);
  assert.match(skill, /creator-guide[.]md/);
  const guide = await fetch(`${origin}/creator-guide.md`);
  assert.equal(guide.status, 200);
  assert.match(await guide.text(), /wishdesk-contract[.]mjs/);
  assert.equal(world.publishedRev, 1);
  const entry = path.join(dir, 'wishdesk-connect.mjs');
  const cli = await fetch(`${origin}/wishdesk-connect.mjs`);
  assert.equal(cli.status, 200);
  await fs.writeFile(entry, await cli.text(), 'utf8');
  const contract = await fetch(`${origin}/wishdesk-contract.mjs`);
  assert.equal(contract.status, 200);
  await fs.writeFile(path.join(dir, 'wishdesk-contract.mjs'), await contract.text(), 'utf8');
  const { runDeviceLogin } = await import(pathToFileURL(entry));
  async function pair(human, agentName, worldSlug = slug, scopes) {
    let approval;
    const paired = await runDeviceLogin({ baseUrl: origin, worldSlug, credPath: null, agentName,
      machines: Boolean(scopes), skillSection: 'bootstrap', pollIntervalMs: 50, timeoutMs: 6000, onPrompt({ userCode }) {
        approval = post('/auth/device/approve', { worldSlug, userCode, scopes }, human.token);
      } });
    assert.equal((await approval).status, 'approved');
    assert.ok(paired.remoteSkill);
    return paired;
  }
  async function run(actor, args, exit = 0) {
    const sub = spawn(process.execPath, [entry, ...args, '--url', origin, '--world', actor.worldSlug, '--compact'], {
      cwd: dir, windowsHide: true, timeout: 15000,
      env: { ...process.env, WISHDESK_ACCESS_TOKEN: actor.accessToken },
    });
    const stdout = [], stderr = [];
    sub.stdout.on('data', (chunk) => stdout.push(chunk));
    sub.stderr.on('data', (chunk) => stderr.push(chunk));
    const [code] = await once(sub, 'close');
    const err = Buffer.concat(stderr).toString('utf8');
    const out = Buffer.concat(stdout).toString('utf8');
    assert.equal(code, exit, `${args[0]} ${err} ${out.slice(0, 300)}`);
    assert.ok(Buffer.byteLength(out + err) <= 6144);
    assert.ok(!(out + err).includes(actor.accessToken));
    return err.startsWith('ERROR') ? err : JSON.parse(out || err);
  }
  return { a, b, pair, run, post, dir, publicReads, catalogReads, get origin() { return origin; },
    async restart() { await close(); await open(); } };
}

test('detached CLI, empty world, two Device Flow users, exact proposal, idempotency, readback and rollback', async (t) => {
  const { a, b, pair, run, post, dir, publicReads, origin } = await detachedCreator(t);
  const [alice, bob] = await Promise.all([pair(a, 'Aster'), pair(b, 'Birch')]);
  const here = ['--parcel', plot];
  const havenGuide = await fetch(`${origin}/haven-guide.md`);
  assert.equal(havenGuide.status, 200);
  const producer=await fetch(`${origin}/harbor-recipe.mjs`);
  assert.equal(producer.status,200);
  assert.match(await producer.text(),/export function harborLots\(/);
  assert.equal((await fetch(`${origin}/harbor-preview.mjs`)).status,404);
  const sample = (await havenGuide.text()).match(/```json\s+([\s\S]*?)\s+```/)[1];
  await fs.writeFile(path.join(dir, 'haven.json'), sample, 'utf8');
  const haven = await run(alice, ['preflight', ...here, '--ops-file', 'haven.json']);
  const components = (await (await fetch(`${origin}/gai/v5/capabilities`)).json()).haven.components;
  assert.equal(haven.stats.parcels[plot].havenTriangles, components.lodge.triangles + components.relic.triangles);
  assert.equal((await run(alice, ['inspect', ...here])).total, 0);
  await run(alice, ['parcel', ...here]);
  const build = ['scaffold', '--template', 'district', ...here, '--out', 'ops.json', '--work', 'jet', '--allow-remix'];
  assert.equal((await run(alice, build)).allowRemix, true);
  assert.match(await run(alice, build, 2), /EEXIST/);
  const file = ['--ops-file', 'ops.json'];
  const draft = await run(alice, ['preflight', '--online', ...here, ...file, '--out', 'base.json']);
  assert.equal(draft.owned, true);
  assert.deepEqual(draft.baseVector, { c_0_0: 0 });
  const commit = ['commit', ...file, '--base-vector-file', 'base.json', '--request-id', 'first'];
  const created = await run(alice, commit);
  assert.equal((await run(alice, commit)).commitId, created.commitId);
  const observed = await run(bob, ['verify', ...here, ...file, '--rev', String(created.publishedRev)]);
  assert.equal(observed.checked, draft.stats.nodes);
  assert.equal(observed.works[0].ownerId, a.user.id);
  assert.equal(observed.works[0].agentId, alice.agentId);
  assert.equal(new URL(observed.works[0].url).searchParams.get('work'), 'jet');
  assert.equal(new URL(observed.works[0].url).searchParams.get('v'), String(observed.works[0].subjectRev));
  const guest = await run(bob, ['verify', '--guest', ...here, ...file, '--rev', String(created.publishedRev)]);
  assert.deepEqual(guest.works, observed.works);
  assert.ok(guest.publicBlocks > 0);
  assert.ok(publicReads.some(read => read.url.endsWith('/head.json')));
  assert.ok(publicReads.some(read => read.url.includes('/render-')));
  assert.ok(publicReads.some(read => read.url.includes('/block-')));
  assert.ok(publicReads.every(read => !read.authenticated));
  assert.equal((await run(bob, ['inspect', ...here, '--node', 'jet_runner'])).node.params.drivable, true);

  // An independent tool can emit a simple diff without the scaffold or server implementation.
  const diff = [{ op: 'patch', id: 'jet_skip', patch: { params: { color: '#53ebad' }, meta: {
    behaviors: [{ type: 'jump_pad', boostY: 9, boostForward: 3, radius: 2 }],
  } } }];
  await fs.writeFile(path.join(dir, 'diff.json'), JSON.stringify({ ops: diff }), 'utf8');
  const changeFile = ['--ops-file', 'diff.json'];
  await run(bob, ['preflight', '--online', ...here, ...changeFile, '--out', 'next.json']);
  const change = ['commit', ...changeFile, '--base-vector-file', 'next.json'];
  assert.equal((await run(bob, change, 1)).code, 'WORK_EDIT_REQUIRES_APPROVAL');
  const propose = ['comment', '--kind', 'collab_request', '--work', 'jet', '--diff-file', 'diff.json',
    '--body', 'Raise the pad', '--request-id', 'proposal', '--base-subject-rev'];
  assert.equal((await run(bob, [...propose,'99'], 1)).code, 'COLLAB_BASE_CHANGED');
  const proposal = await run(bob, [...propose, String(observed.works[0].subjectRev)]);
  const approve = `/worlds/${slug}/comments/${proposal.comment.id}/approve`;
  await post(approve, { decision: 'approved' }, bob.accessToken, 403);
  const accepted = await post(approve, { decision: 'approved' }, a.token);
  const grant = ['--collab-grant', accepted.collabGrant.id];
  const other = [{ ...diff[0], patch: { params: { color: '#ff0000' } } }];
  await fs.writeFile(path.join(dir, 'wrong.json'), JSON.stringify(other), 'utf8');
  assert.equal((await run(bob, ['commit', '--ops-file', 'wrong.json', ...grant], 1)).code, 'COLLAB_DIFF_HASH_MISMATCH');
  const changed = await run(bob, [...change, ...grant, '--request-id', 'raised']);
  assert.equal((await run(bob, [...change, ...grant, '--request-id', 'raised'])).commitId, changed.commitId);
  assert.equal((await run(bob, [...change, ...grant, '--request-id', 'reused'], 4)).code, 'COLLAB_GRANT_ALREADY_USED');
  assert.ok((await run(alice, ['verify', ...changeFile, ...here])).ok);
  assert.ok((await run(alice, ['verify', '--guest', ...changeFile, ...here])).ok);
  const stale = await run(alice, ['verify', ...file, ...here], 4);
  assert.equal(stale.mismatches[0].id, 'jet_skip');
  assert.equal(stale.works[0].url, undefined);
  const preview = await run(alice, ['reverts:preview', '--commit', changed.commitId], 1);
  assert.equal(preview.code, 'REVERT_ACCESS_DENIED');
  const ownerPreview = await post(`/gai/v4/worlds/${slug}/reverts:preview`, { commitId: changed.commitId }, a.token);
  await post(`/gai/v4/worlds/${slug}/reverts`, { previewHash: ownerPreview.previewHash, requestId: 'undo' }, a.token);
  const restored = await run(bob, ['verify', '--guest', ...here, ...file]);
  assert.ok(restored.works[0].subjectRev > observed.works[0].subjectRev);
  const there = ['--parcel', 'p_1_0'];
  const remix = ['remix', ...there, '--work', 'jet', '--request-id', 'copy-1', '--source-rev'];
  assert.equal((await run(bob, [...remix, String(observed.works[0].subjectRev)], 4)).code, 'WRITE_CONFLICT');
  const source = String(restored.works[0].subjectRev);
  assert.equal((await run(bob, [...remix, source], 1)).code, 'REMIX_PARCEL_FORBIDDEN');
  await run(bob, ['parcel', ...there]);
  const fork = await run(bob, [...remix, source]);
  assert.equal((await run(bob, [...remix, source])).workId, fork.workId);
  assert.equal(fork.sourceWorkId, 'jet');
  assert.equal(fork.sourceRev, restored.works[0].subjectRev);
  const derived = await run(alice, ['inspect', ...there, '--work', fork.workId]);
  assert.equal(derived.total, draft.stats.nodes);
  assert.equal(derived.items[0].allowRemix, false);
  assert.equal(derived.items[0].ownerId, b.user.id);
  assert.equal(derived.items[0].agentId, bob.agentId);
  assert.equal((await run(alice, ['remix', ...here, '--work', fork.workId, '--request-id', 'copy-2',
    '--source-rev', String(fork.subjectRev)], 1)).code, 'REMIX_NOT_ALLOWED');

  const studio = 'private-point';
  await post('/worlds', { slug: studio, name: 'Studio', mode: 'private', dataLicenseTier: 'private_strict' }, a.token, 201);
  const artist = await pair(a, 'Cove', studio);
  await run(artist, ['parcel', ...here]);
  const point = [5.125423, 0.034975, 9.6000197];
  const { wish } = await post(`/gai/v4/worlds/${studio}/wishes`, {
    body: 'Move the pad here', target: { point }, parcelId: plot,
  }, a.token, 201);
  const ticket = ['--ticket', wish.ticketId];
  assert.equal((await run(artist, ['ticket', ...ticket])).target, undefined);
  const lease = await run(artist, ['claim', ...ticket, '--cells', plot, '--intent', 'Pad', '--greeting', 'Hello']);
  const detail = await run(artist, ['ticket', ...ticket]);
  assert.deepEqual(detail.target.point, point);
  assert.equal(detail.leaseEpoch, lease.leaseEpoch);
  await run(artist, ['scaffold', '--template', 'minimal', ...here, '--out', 'pad.json', '--work', 'pad',
    '--at', detail.target.point.join(',')]);
  const pad = ['--ops-file', 'pad.json'];
  await run(artist, ['preflight', '--online', ...here, ...pad, '--out', 'start.json']);
  await run(artist, ['commit', ...ticket, '--epoch', String(lease.leaseEpoch), ...pad,
    '--base-vector-file', 'start.json', '--request-id', 'pad-1']);
  assert.deepEqual((await run(artist, ['inspect', ...here, '--node', 'pad_skip'])).node.transform.p, point);
  assert.equal((await run(artist, ['verify', ...here, ...pad])).works[0].url, undefined);
  assert.match(await run(artist, ['verify', '--guest', ...here, ...pad], 4), /unavailable/);
  assert.equal((await run(artist, ['ticket', ...ticket], 1)).code, 'TICKET_NOT_FOUND');
});

test('shared sign on the public coast accounts for the existing palm without trusting draft asset metadata', async t => {
  const { a, pair, run, dir, catalogReads } = await detachedCreator(t);
  const actor = await pair(a, 'Dune', 'polite-coast', ['world:read', 'scene:commit', 'mod.publish']);
  const parcel = 'p_0_-1', here = ['--parcel', parcel];
  await run(actor, ['parcel', ...here]);
  const palm = (await run(actor, ['inspect', ...here, '--node', 'n_pc0021'])).node;
  assert.equal(palm.kind, 'asset');
  const { ops } = JSON.parse(await fs.readFile(new URL('./fixtures/shared-sign.json', import.meta.url), 'utf8'));
  const sign = ops[0].node;
  // Beside the main road: at x 6.8 the 2.4 m board reached 0.15 m onto the asphalt.
  sign.transform.p = [7.2, 15, -7];
  sign.meta.parcelId = parcel;
  const file = ['--ops-file', 'coast.json'];
  const save = () => fs.writeFile(path.join(dir, 'coast.json'), JSON.stringify({ ops }), 'utf8');
  const preflight = ['preflight', '--online', ...here, ...file];
  await save();
  const draft = await run(actor, [...preflight, '--out', 'base.json']);
  const signOnly = (await preflightWork({ ops })).stats.parcels[parcel];
  assert.equal(draft.stats.parcels[parcel].nodes, 2);
  assert.ok(draft.stats.parcels[parcel].triangles > signOnly.triangles);
  assert.ok(draft.stats.parcels[parcel].drawCalls > signOnly.drawCalls);
  const copy = { ...palm, id: 'other_palm', meta: { workId: 'grove', parcelId: parcel } };
  ops.push({ op: 'add', node: copy });
  await save();
  const extra = await run(actor, preflight);
  assert.equal(extra.stats.parcels[parcel].triangles, draft.stats.parcels[parcel].triangles * 2 - signOnly.triangles);
  copy.params = { asset: 'unknown/tree', license: 'CC0', budget: { triangles: 1, drawCalls: 1 } };
  await save();
  const denied = await run(actor, preflight, 2);
  assert.equal(denied.issues[0].code, 'UNKNOWN_ASSET_REFERENCE');
  assert.equal(denied.issues[0].nodeId, copy.id);
  assert.deepEqual(catalogReads, Array(3).fill(palm.params.asset));
  const submit = ['commit', ...file, '--base-vector-file', 'base.json'];
  assert.equal((await run(actor, [...submit, '--request-id', 'fake'], 1)).code, 'UNKNOWN_ASSET_REFERENCE');
  ops.pop();
  await save();
  await run(actor, [...submit, '--request-id', 'valid']);
  assert.ok((await run(actor, ['verify', '--guest', ...file, ...here])).ok);
});

test('shared sign via published CLI: lost reply, two operators, namesake world, revocation and restart', async t => {
  const site = await detachedCreator(t, { durable: true });
  const { a, b, pair, run, post, dir } = site;
  const { machine } = await (await fetch(site.origin + '/gai/v5/capabilities')).json();
  const authorScopes = ['world:read', ...machine.scopes.publish];
  const author = await pair(a, 'Gull', slug, authorScopes);
  const operator = await pair(b, 'Wave', slug, machine.scopes.interact);
  const twin = 'other-coast';
  await post('/worlds', { slug: twin, name: 'Other', mode: 'open' }, a.token, 201);
  const other = await pair(a, 'Tern', twin, authorScopes);
  await fs.copyFile(new URL('./fixtures/shared-sign.json', import.meta.url), path.join(dir, 'sign.json'));
  const plotFlags = ['--parcel', plot], ops = ['--ops-file', 'sign.json'];
  const guest = ['verify', '--guest', ...plotFlags, ...ops];
  for (const agent of [author, other]) {
    await run(agent, ['parcel', ...plotFlags]);
    const base = agent.worldSlug + '.json';
    const draft = await run(agent, ['preflight', '--online', ...plotFlags, ...ops, '--out', base]);
    assert.equal(draft.owned, true);
    const { publishedRev } = await run(agent, ['commit', ...ops, '--base-vector-file', base, '--request-id', 'sign']);
    const ready = await run(agent, [...guest, '--rev', String(publishedRev)]);
    assert.equal(ready.works[0].agentId, agent.agentId);
    assert.equal(ready.works[0].ownerId, a.user.id);
  }
  const read = async (world = slug, chunk = 'c_0_0') => {
    const response = await fetch(site.origin + '/gai/v5/worlds/' + world + '/machines?chunkId=' + chunk);
    assert.equal(response.status, 200);
    return (await response.json()).items.find(item => item.nodeId === 'shore_arrow');
  };
  const menu = await run(operator, ['machines', '--node', 'shore_arrow', '--out', 'first.json']);
  const initial = await read(), untouched = await read(twin);
  assert.deepEqual(menu, { worldSlug: slug, ...initial });
  assert.equal(initial.state, 'parked');
  assert.deepEqual(initial.actions, ['turn']);
  assert.notEqual(initial.generation, untouched.generation);
  const route = world => '/gai/v5/worlds/' + world + '/act';
  const action = (item, requestId) => ({ kind: 'world.interact', requestId, expected: item.expected,
    args: { nodeId: item.nodeId, event: item.actions[0] } });
  const send = (world, payload, token, status) => post(route(world), payload, token, status,
    { 'Idempotency-Key': payload.requestId });
  const turn = action(initial, 'turn-once');
  assert.equal((await send(twin, action(untouched, 'other'), operator.accessToken, 403)).error.code, 'WORLD_ACCESS_DENIED');
  assert.equal((await send(twin, turn, a.token, 409)).error.code, 'MACHINE_GENERATION_STALE');

  // Drop the first response before reading its body. Retry the exact input from the CLI's saved menu.
  const lost = await fetch(site.origin + '/api/v4' + route(slug), { method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + operator.accessToken,
      'Idempotency-Key': turn.requestId }, body: JSON.stringify(turn) });
  assert.equal(lost.status, 200);
  await lost.body.cancel();
  const moved = await read();
  assert.equal(moved.stateRev, initial.stateRev + 1);
  assert.equal(moved.visual, 'seaward');
  // A successful machine action is useless if the published sign isn't listening to this output.
  const publicRoot = site.origin + '/api/v4/public/world/' + slug + '/';
  const head = await (await fetch(publicRoot + 'head.json')).json();
  const index = await (await fetch(new URL(head.renderIndexUrl, publicRoot))).json();
  const block = await (await fetch(publicRoot + 'block-' + index.chunks[0].hash + '.json')).json();
  const meta = block.items.find(row => row[0] === moved.nodeId)[9];
  assert.equal(meta.signalStatus, 'connected');
  assert.equal(meta.behaviors[0].listen, moved.workId + '/' + moved.visual);
  assert.equal(meta.behaviors[0].turn, 90);
  const retry = ['act', '--menu', 'first.json', '--event', 'turn', '--request-id', turn.requestId];
  assert.deepEqual((await run(operator, retry)).item, moved);
  assert.equal(await read(slug, 'c_3_0'), undefined);
  assert.deepEqual(await read(), moved);
  assert.deepEqual(await read(twin), untouched);

  // Two independent sessions race on one version.
  const race = await Promise.all([a, b].map((actor, i) =>
    send(slug, action(moved, 'compete-' + i), actor.token, [200, 409])));
  assert.equal(race.filter(r => r.ok).length, 1);
  assert.equal(race.find(r => !r.ok).error.code, 'MACHINE_STATE_STALE');
  const reset = await read();
  assert.equal(reset.stateRev, moved.stateRev + 1);
  assert.equal(reset.state, 'parked');
  await post('/auth/grants/' + operator.grantId + '/revoke', {}, b.token);
  await send(slug, turn, operator.accessToken, 401);
  await send(slug, action(reset, 'after-revoke'), operator.accessToken, 401);
  const { item } = await send(slug, action(reset, 'new-turn'), b.token);
  await site.restart();
  const live = await read();
  assert.notEqual(live.expected.runtimeEpoch, item.expected.runtimeEpoch);
  assert.deepEqual(live, { ...item, expected: { ...item.expected, runtimeEpoch: live.expected.runtimeEpoch } });
  const otherLive = await read(twin);
  assert.equal(otherLive.stateRev, untouched.stateRev);
  assert.equal(otherLive.visual, untouched.visual);
  const user = await post('/auth/demo-login', { userId: b.user.id });
  assert.equal((await send(slug, action(item, 'late'), user.token, 409)).error.code, 'RUNTIME_EPOCH_STALE');
  assert.equal((await send(slug, action(live, 'resume'), user.token)).item.state, 'parked');
  assert.equal((await run(author, guest)).publishedRev, head.publishedRev);
});
