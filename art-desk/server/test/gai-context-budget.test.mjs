import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { createUgcRouter } from '../lib/ugc-router.mjs';
import { parseArgs } from '../../tools/wishdesk-connect.mjs';

const slug = 'polite-coast';
const gai = `/api/v4/gai/v4/worlds/${slug}`;
const comments = `/api/v4/worlds/${slug}/works/work_0/comments`;
const cli = fileURLToPath(new URL('../../tools/wishdesk-connect.mjs', import.meta.url));
const longText = '願'.repeat(512);
const stamp = '2026-01-01T00:00:00.000Z';
const parcelAt = (i) => `p_${i % 8}_${Math.floor(i / 8) % 8}`;
const key = (id) => `${slug}:${id}`;
const headers = (token) => ({ authorization: `Bearer ${token}` });

async function filledCity(t, customize) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gai-budget-'));
  const snapshotPath = path.join(dir, 'city.json');
  const seed = createUgcStore({ snapshotPath, allowDemoLogin: true });
  const owner = seed.demoLogin({ userId: 'u_budget', displayName: 'City Owner' });
  const tokens = Array.from({ length: 16 }, (_, i) => {
    const entry = seed.createDeviceCode({ agentName: `Builder-${i}` });
    seed.approveDeviceCode({ userCode: entry.userCode, ownerUserId: owner.user.id, agentId: `builder_${i}` });
    return seed.exchangeDeviceToken({ deviceCode: entry.deviceCode }).accessToken;
  });
  await seed.flushPersistence();
  const fixture = JSON.parse(await fs.readFile(snapshotPath, 'utf8'));
  fixture.collabGrants = Array.from({ length: 6 }, (_, i) => {
    const id = `cgr_budget_${i}`;
    return [id, { id, worldSlug: slug, workId: `work_${i}`, granteeId: 'builder_1', granteeKind: 'agent',
      granteeOwnerId: owner.user.id, diffHash: 'a'.repeat(64), expiresAt: Date.now() + (i ? 300_000 : -1) }];
  });
  fixture.parcels = Array.from({ length: 64 }, (_, i) => {
    const id = parcelAt(i);
    return [key(id), { id, worldSlug: slug, ownerId: owner.user.id, cells: [id], name: longText, claimedAt: stamp }];
  });
  fixture.parcelCells = fixture.parcels.map(([id, parcel], i) => [id, {
    worldSlug: slug, cellId: parcel.id, parcelId: parcel.id, ownerId: owner.user.id, gx: i % 8, gz: Math.floor(i / 8),
  }]);
  fixture.works = Array.from({ length: 300 }, (_, i) => [key(`work_${i}`), {
    id: `work_${i}`, worldSlug: slug, title: longText, parcelId: parcelAt(i), ownerId: owner.user.id,
    agentId: `builder_${i % 16}`, nodeIds: [], createdAt: stamp, updatedAt: stamp,
  }]);
  fixture.nodes = Array.from({ length: 2000 }, (_, i) => {
    const [, work] = fixture.works[i % 300];
    const [, x, z] = work.parcelId.split('_').map(Number);
    const id = `node_${i}`;
    work.nodeIds.push(id);
    return [key(id), { id, kind: 'box', ...(i < 128 ? { name: '旧'.repeat(1024) } : {}),
      transform: { p: [x * 16 + 8, 16, z * 16 + 8] },
      meta: { workId: work.id, parcelId: work.parcelId } }];
  });
  fixture.workComments = Array.from({ length: 500 }, (_, i) => [key(`cmt_${i}`), {
    id: `cmt_${i}`, worldSlug: slug, workId: 'work_0', authorId: 'builder_1', authorName: 'Builder-1',
    authorKind: 'agent', kind: 'comment', body: longText, status: 'open', createdAt: stamp,
  }]);
  fixture.wishes = Array.from({ length: 116 }, (_, i) => [key(`wish_${i}`), {
    id: `wish_${i}`, worldSlug: slug, requesterId: owner.user.id, parcelId: parcelAt(i), body: longText,
    target: i === 0 ? { historicalBlob: longText.repeat(80) } : null, createdAt: stamp,
  }]);
  fixture.tickets = fixture.wishes.map(([, wish], i) => [key(`tkt_${i}`), {
    id: `tkt_${i}`, worldSlug: slug, wishId: wish.id, requesterId: owner.user.id, parcelId: wish.parcelId,
    state: i < 100 ? 'open' : 'leased', createdAt: stamp,
  }]);
  fixture.leases = fixture.tickets.slice(100).map(([id, ticket], i) => [id, {
    worldSlug: slug, ticketId: ticket.id, agentId: `builder_${i}`, ownerId: owner.user.id,
    epoch: 1, expiresAt: Date.now() + 300_000, footprintCells: [ticket.parcelId],
  }]);
  fixture.activeAgentPresence = fixture.leases.map(([, lease], i) => [key(lease.agentId), {
    worldSlug: slug, agentId: lease.agentId, agentName: `Builder-${i}`, ticketId: lease.ticketId,
    parcelId: fixture.tickets[i + 100][1].parcelId, center: [0, 16, 0], updatedAt: Date.now(),
  }]);
  customize?.(fixture);
  await fs.writeFile(snapshotPath, JSON.stringify(fixture), 'utf8');
  const store = createUgcStore({ snapshotPath, allowDemoLogin: true });
  const router = createUgcRouter({ store });
  const polls = [];
  let throttle = false;
  const server = createServer(async (req, res) => {
    if (throttle && req.url === '/api/v4/auth/device/token') {
      polls.push(Date.now());
      if (polls.length === 1) {
        req.resume();
        res.writeHead(429, { 'retry-after': '6', 'content-type': 'text/plain' });
        res.end('rate limited by test proxy');
        return;
      }
    }
    if (!await router(req, res)) {
      res.writeHead(404);
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    router.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await store.flushPersistence();
    await fs.rm(snapshotPath, { force: true });
    await fs.rm(path.join(dir, 'credentials.json'), { force: true });
    await fs.rmdir(dir);
  });
  async function request(route, { token = tokens[0], body, method = body === undefined ? 'GET' : 'POST', extra = {} } = {}) {
    return fetch(url + route, {
      method, signal: AbortSignal.timeout(5000),
      headers: { ...headers(token), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function json(route, status, cap, options) {
    const response = await request(route, options);
    const raw = await response.text();
    assert.equal(response.status, status, `${route}: ${raw.slice(0, 240)}`);
    assert.ok(Buffer.byteLength(raw) <= cap, `${route}: ${Buffer.byteLength(raw)} > ${cap}`);
    return JSON.parse(raw);
  }
  return { url, request, json, store, tokens, owner, fixture, dir, polls, throttle: () => { throttle = true; } };
}

function subprocess(url, args, onOutput = () => {}) {
  const child = spawn(process.execPath, [cli, ...args, '--url', url], { windowsHide: true });
  const stdout = [];
  const stderr = [];
  child.stdout.on('data', (data) => {
    stdout.push(data);
    onOutput(Buffer.concat(stdout).toString('utf8'));
  });
  child.stderr.on('data', (data) => stderr.push(data));
  const done = once(child, 'close').then(([code]) => ({
    code, stdout: Buffer.concat(stdout).toString('utf8'), stderr: Buffer.concat(stderr).toString('utf8'),
    bytes: Buffer.concat([...stdout, ...stderr]).length,
  }));
  return { child, done };
}

test('wishdesk-connect parses commit titles and BOM JSON, and names invalid local flags', async (t) => {
  assert.equal(parseArgs(['skill', '--summary']).flags.summary, true);
  assert.equal(parseArgs(['commit', '--summary', 'My pier']).flags.summary, 'My pier');
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push(JSON.parse(body));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wishdesk-bom-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  async function bom(name, value) {
    const file = path.join(dir, name + '.json');
    await fs.writeFile(file, '\uFEFF' + JSON.stringify(value), 'utf8');
    return file;
  }
  const creds = await bom('credentials', { baseUrl: url, accessToken: 'local-test' });
  const run = (...args) => subprocess(url, [...args, '--credentials', creds]).done;
  const ops = [{ op: 'remove', id: 'old_pier' }];
  const baseVector = { c_0_0: 2 };
  const bubbleI18n = { en: 'Hello', ja: 'こんにちは' };
  const file = await bom('ops', { ops });
  for (const result of [
    await run('commit', '--summary', 'My pier', '--ops-file', file, '--base-vector-file', await bom('base', baseVector)),
    await run('commit', '--summary', '--ops', JSON.stringify(ops)),
    await run('claim', '--ticket', 'tkt_1', '--bubble-i18n-file', await bom('bubble', bubbleI18n)),
    await run('comment', '--work', 'w_1', '--body', 'Proposal', '--diff-file', file),
  ]) assert.equal(result.code, 0, result.stderr);
  assert.equal(requests[0].summary, 'My pier');
  assert.deepEqual(requests[0].ops, ops);
  assert.deepEqual(requests[0].baseVector, baseVector);
  assert.equal(requests[1].summary, '');
  assert.deepEqual(requests[2].bubbleI18n, bubbleI18n);
  assert.deepEqual(requests[3].proposedDiff, { ops });
  const invalid = await run('commit', '--ops', 'private-invalid-input');
  assert.equal(invalid.code, 2);
  assert.match(invalid.stderr, /--ops/);
  assert.doesNotMatch(invalid.stderr, /private-invalid-input/);
  const missing = await run('claim', '--ticket', 'tkt_1', '--bubble-i18n-file', path.join(dir, 'missing.json'));
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /--bubble-i18n-file/);
  assert.equal(requests.length, 4);
});

async function readFrame(reader, decoder, carry) {
  while (!carry.text.includes('\n\n')) {
    const { done, value } = await reader.read();
    assert.equal(done, false, 'stream ended mid-frame');
    carry.text += decoder.decode(value, { stream: true });
  }
  const end = carry.text.indexOf('\n\n') + 2;
  const raw = carry.text.slice(0, end);
  carry.text = carry.text.slice(end);
  assert.ok(Buffer.byteLength(raw) <= 512);
  if (raw.startsWith(':')) return readFrame(reader, decoder, carry);
  const [id, name, data] = raw.trimEnd().split('\n');
  assert.match(id, /^id: [\w-]+:\d+$/);
  return { id: id.slice(4), event: name.slice(7), data: JSON.parse(data.slice(6)) };
}

test('GAI state preserves grants and counts when long previews compete for space', async (t) => {
  const { json, tokens, request } = await filledCity(t, (fixture) => {
    const workId = 'w'.repeat(96);
    // Keep the work registry and the nodes' actual owner binding in sync.
    const work = fixture.works[1][1];
    for (const [, node] of fixture.nodes) if (node.meta.workId === work.id) node.meta.workId = workId;
    fixture.works[1] = [key(workId), { ...work, id: workId }];
    for (const [, grant] of fixture.collabGrants) grant.workId = workId;
    for (const [i, [, comment]] of fixture.workComments.slice(0, 6).entries()) {
      Object.assign(comment, { workId, authorId: 'a'.repeat(95) + i, kind: 'collab_request' });
    }
    for (const [, lease] of fixture.leases.slice(0, 4)) {
      Object.assign(lease, { agentId: 'builder_1', parcelId: 'p_1_0' });
      fixture.tickets.find(([, ticket]) => ticket.id === lease.ticketId)[1].parcelId = 'p_1_0';
    }
  });
  for (const [view, cap] of [['', 6144], ['&view=parcel&parcel=p_1_1&radius=1', 8192]]) {
    const state = await json(`${gai}/state?format=json${view}`, 200, cap, { token: tokens[1] });
    assert.equal(state.myCollabGrants.length, 4);
    assert.equal(state.activeLeaseCount, 4);
    assert.equal(state.actionRequiredCount, 6);
    assert.equal(state.hasMore, true);
    const markdown = await request(`${gai}/state?lang=ja${view}`, { token: tokens[1] });
    assert.equal(markdown.status, 200);
    const text = await markdown.text();
    assert.ok(Buffer.byteLength(text) <= cap);
    assert.match(text, /cgr_budget_4/);
  }
});

test('GAI context budget on a full city', { timeout: 45_000 }, async (t) => {
  const city = await filledCity(t);
  const { request, json, store, tokens, owner, fixture } = city;
  assert.deepEqual([fixture.parcels.length, fixture.nodes.length, fixture.works.length, fixture.workComments.length,
    fixture.tickets.filter(([, ticket]) => ticket.state === 'open').length, fixture.activeAgentPresence.length],
  [64, 2000, 300, 500, 100, 16]);

  await t.test('L0 and L1 HTTP bodies, exact counts, and bounded discovery', async () => {
    for (const lang of ['en', 'zh-CN', 'ja']) {
      const md = await request(`${gai}/state?lang=${lang}`);
      assert.equal(md.status, 200);
      assert.equal(md.headers.get('content-language'), lang);
      const text = await md.text();
      assert.ok(Buffer.byteLength(text) <= 6144);
      assert.match(text, /openTicketsCount=100/);
      assert.match(text, /ownedParcels.*p_0_0/);
      assert.match(text, /myCollabGrants/);
      const data = await json(`${gai}/state?format=json&lang=${lang}`, 200, 6144);
      assert.equal(Object.hasOwn(data, 'markdown'), false);
      assert.equal(data.openTicketsCount, 100);
      assert.equal(data.unreadCommentsCount, 500);
      assert.equal(data.actionRequiredCount, 0);
      assert.equal(data.activeLeaseCount, 1);
      assert.equal(data.ownedParcels.length, 8);
      assert.equal(data.next.ownedParcels, `/api/v4/worlds/${slug}/parcels/mine`);
      assert.deepEqual(data.myCollabGrants, []);
      assert.equal(data.yourTurn, 1);
      assert.equal(data.hasMore, true);
      assert.ok(data.myTickets.length <= 2 && data.openTickets.length <= 3 && data.workComments.length <= 3);
      const summaries = [...data.myTickets, ...data.openTickets].map((item) => item.body)
        .concat(data.workComments.map((item) => item.untrustedBlock.split('\n')[1]));
      assert.ok(summaries.every((body) => [...body].length <= 80 && Buffer.byteLength(body) <= 192));
      assert.ok(Buffer.byteLength(summaries.join('')) <= 768);
    }
    const last = await json(`${gai}/state?format=json&view=parcel&parcel=p_7_7`, 200, 8192);
    assert.equal(last.ownedParcels.length, 8);
    assert.equal(last.ownedParcels[0], 'p_7_7');
    const parcel = await json(`${gai}/state?format=json&view=parcel&parcel=p_1_1&radius=1`, 200, 8192);
    assert.equal(parcel.parcels.length, 9);
    for (const [view, cap] of [['', 6144], ['&view=parcel&parcel=p_1_1&radius=1', 8192]]) {
      const granted = await json(`${gai}/state?format=json${view}`, 200, cap, { token: tokens[1] });
      assert.deepEqual(granted.myCollabGrants.map((g) => g.collabGrantId),
        ['cgr_budget_1', 'cgr_budget_2', 'cgr_budget_3', 'cgr_budget_4']);
    }
    assert.equal(parcel.openTicketsCount, 100);
    assert.ok(parcel.openTickets.every((ticket) => parcel.parcels.some((item) => item.id === ticket.parcelId)));
    const own = await json(`${gai}/tickets/tkt_100`, 200, 4096);
    assert.equal(own.ticket.leaseEpoch, 1);
    await json(`${gai}/tickets/tkt_100`, 404, 1536, { token: tokens[1] });
    const tickets = await json(`${gai}/tickets?limit=10`, 200, 4096);
    assert.equal(tickets.items[0].ticketId, 'tkt_0');
    assert.equal(Object.hasOwn(tickets.items[0], 'target'), false);
    const wishes = await json(`${gai}/wishes?parcel=p_0_0`, 200, 4096);
    assert.ok(wishes.items.every((item) => item.parcelId === 'p_0_0'));
    const catalog = JSON.parse(await fs.readFile(new URL('../../assets/catalog.json', import.meta.url), 'utf8'));
    assert.equal(catalog.items.length, 455);
    const assets = await json(`${gai}/assets?limit=12&license=CC0`, 200, 4096);
    assert.equal(assets.totalCount, 454);
    assert.equal(assets.items.length, 12);
    const next = await json(`${gai}/assets?limit=12&license=CC0&cursor=${assets.nextCursor}`, 200, 4096);
    assert.notEqual(next.items[0].id, assets.items[0].id);
    const detail = await json(assets.items[0].detailRef, 200, 4096);
    assert.equal(detail.asset.id, assets.items[0].id);
    assert.ok((await json(`${gai}/primitives`, 200, 2048)).kinds.includes('box'));
    for (const lang of ['en', 'zh-CN', 'ja']) {
      const skill = await request(`${gai}/skill.md?section=bootstrap&lang=${lang}`);
      assert.equal(skill.status, 200);
      const text = await skill.text();
      assert.ok(Buffer.byteLength(text) <= 2048);
      assert.match(text, /watch --once/);
      assert.match(text, /\/creator-guide\.md/);
      assert.match(text, /scaffold --template district/);
      assert.match(text, /curl -fsSL \S+\/wishdesk-connect\.mjs -o wishdesk-connect\.mjs/);
      for (const section of ['etiquette', 'primitives', 'behaviors', 'recovery', 'full']) {
        const response = await request(`${gai}/skill.md?section=${section}&lang=${lang}`);
        assert.equal(response.status, 200);
        const content = await response.text();
        if (section !== 'full') {
          assert.ok(Buffer.byteLength(content) <= 8192);
          continue;
        }
        assert.ok(Buffer.byteLength(content) <= 16_384);
        const commands = content.split('## 2.')[1].split('## 3.')[0];
        assert.doesNotMatch(commands, /node art-desk\//);
        assert.match(content, /\/creator-guide\.md/);
        for (const term of ['curl -fsSL', 'node wishdesk-connect.mjs', 'ownedParcels', 'myCollabGrants', 'y = 15`', 'y = 14.2', 'ops.json']) {
          assert.ok(commands.includes(term), `${lang} missing ${term}`);
        }
        const sample = commands.split('```json\n')[1].split('```')[0].trim();
        assert.equal(sample.split('\n').length, 10);
        const ops = JSON.parse(sample);
        assert.deepEqual(ops[0].node.transform.p, [56, 15, -24]);
      }
    }
  });

  await t.test('inbox restores attention once, with recipient-bound paging and idempotent ACK', async () => {
    let cursor = '';
    const received = new Set();
    do {
      const page = await json(`${gai}/inbox?limit=10${cursor ? `&cursor=${cursor}` : ''}`, 200, 6144);
      assert.equal(page.items.length, 2);
      for (const item of page.items) {
        assert.equal(received.has(item.id), false);
        assert.equal(item.authorId, 'builder_1');
        received.add(item.id);
      }
      if (!cursor) await json(`${gai}/inbox?cursor=${page.nextCursor}`, 400, 1536, { token: tokens[1] });
      cursor = page.nextCursor;
    } while (cursor);
    assert.equal(received.size, 500);
    const commentPage = await json(`${comments}?limit=10`, 200, 6144);
    assert.equal(commentPage.hasMore, true);
    const next = await json(`${comments}?cursor=${commentPage.nextCursor}`, 200, 6144);
    assert.notEqual(next.items[0].id, commentPage.items[0].id);
    assert.equal((await json(`${comments}?all=1`, 200, Infinity)).items.length, 500);
    const first = (await json(`${gai}/inbox`, 200, 6144)).items[0];
    assert.equal((await json(first.detailRef, 200, 6144)).comment.body, longText);
    await json(first.detailRef, 404, 1536, { token: tokens[1] });
    store.expireTicket({ worldSlug: slug, ticketId: 'tkt_100' });
    const body = { upToCommentId: 'cmt_499' };
    assert.equal((await json(`${gai}/inbox/ack`, 200, 6144, { body, token: owner.token })).markedRead, 500);
    assert.equal((await json(`${gai}/state?format=json`, 200, 6144)).unreadCommentsCount, 500);
    assert.equal((await json(`${gai}/inbox/ack`, 200, 6144, { body })).markedRead, 500);
    assert.equal((await json(`${gai}/inbox/ack`, 200, 6144, { body })).markedRead, 0);
    const state = await json(`${gai}/state?format=json`, 200, 6144);
    assert.equal(state.unreadCommentsCount, 0);
    assert.equal(state.yourTurn, 0);
    assert.ok((await json(`${gai}/inbox?status=all`, 200, 6144)).items.every((item) => item.read));
    const collab = await json(comments, 201, 6144, { token: tokens[1],
      body: { kind: 'collab_request', body: '🌆'.repeat(512), proposedDiffHash: 'a'.repeat(64) } });
    await json(`${gai}/inbox/ack`, 200, 6144, { body: { commentIds: [collab.comment.id] } });
    const pending = await json(`${gai}/state?format=json`, 200, 6144);
    assert.equal(pending.unreadCommentsCount, 0);
    assert.equal(pending.actionRequiredCount, 1);
    assert.equal(pending.yourTurn, 1);
    assert.equal((await json(pending.next.actionRequired, 200, 6144)).items[0].id, collab.comment.id);
  });

  await t.test('errors, compact write receipts, retries and static Skill ETags', async () => {
    const malformed = await json(`${gai}/commits`, 422, 1536, {
      body: { requestId: 'invalid-batch', ops: Array.from({ length: 128 }, () => ({ op: null })) },
    });
    assert.equal(malformed.error.details.errors.length, 3);
    assert.equal(malformed.error.omittedCount, 125);
    assert.equal(malformed.error.retryable, false);
    const taken = await json(`${gai}/tickets/tkt_101/claims`, 409, 1536, { body: { intent: longText } });
    assert.equal(taken.error.code, 'CLAIM_TAKEN');
    assert.equal(taken.error.details.recommendedTickets.length, 3);
    await json(`${gai}/wishes`, 422, 1536, { body: { body: longText, target: { point: [1, 2, 3], extra: longText } } });
    await json(`${gai}/wishes`, 400, 1536, { body: { body: longText, parcelId: 'x'.repeat(2048) } });
    const skill = await request(`${gai}/skill.md?section=bootstrap`);
    const etag = skill.headers.get('etag');
    await skill.arrayBuffer();
    const body = {
      requestId: 'budget-commit', ops: Array.from({ length: 48 }, (_, i) => ({ op: 'add', node: {
        id: `commit_node_${i}`, kind: 'box', name: '灯\"\\🌆'.repeat(80), transform: { p: [200 + (i % 4) * 16, 17, 4] },
      } })),
    };
    const compact = { 'x-gai-compact': '1' };
    const commit = await json(`${gai}/commits`, 200, 1024, { body, extra: compact });
    assert.equal(commit.requestId, body.requestId);
    assert.equal(commit.opsCount, body.ops.length);
    assert.match(commit.opsHash, /^[0-9a-f]{64}$/);
    assert.equal(Object.hasOwn(commit, 'ops'), false);
    const head = await json(`/api/v4/public/world/${slug}/head.json`, 200, 2048);
    assert.deepEqual(head.claimedParcels, fixture.parcels.map(([, p]) => p.id).sort());
    const chunks = await json(head.chunkIndexUrl, 200, 4096);
    assert.equal(chunks.publishedRev, commit.publishedRev);
    const stale = await json(`${gai}/commits?compact=1`, 409, 1536, {
      body: { ...body, requestId: 'stale-write', baseVector: { c_0_0: 0 } },
    });
    const chunk = await json(stale.error.details.next, 200, 16384);
    assert.equal(chunk.rev, stale.error.details.currentRev);
    assert.deepEqual(await json(`${gai}/commits?compact=1`, 200, 1024, { body }), commit);
    assert.deepEqual((await json(`${gai}/commits`, 200, Infinity, { body })).ops, body.ops);
    const preview = await json(`${gai}/reverts:preview?compact=1`, 200, 2048, { body: { commitId: commit.commitId } });
    assert.equal(preview.canApply, true);
    assert.equal(preview.compensatingOpsCount, 48);
    assert.equal(Object.hasOwn(preview, 'compensatingOps'), false);
    const revert = { previewHash: preview.previewHash };
    const reverted = await json(`${gai}/reverts`, 200, 1024, { body: revert, extra: compact });
    assert.deepEqual(await json(`${gai}/reverts`, 200, 1024, { body: revert, extra: compact }), reverted);
    const conditional = await request(`${gai}/skill.md?section=bootstrap`, { extra: { 'if-none-match': etag } });
    assert.equal(conditional.status, 304);
    assert.equal(await conditional.text(), '');
    // CLI and HTTP use the same language, section and origin for the validator.
    const unchanged = await subprocess(city.url, ['skill', '--section', 'bootstrap', '--etag', etag]).done;
    assert.equal(unchanged.code, 0, unchanged.stderr);
    assert.equal(unchanged.stdout, 'unchanged\n');
    const largeInverse = await json(`${gai}/commits?compact=1`, 200, 1024, {
      body: { requestId: 'large-inverse', ops: Array.from({ length: 128 }, (_, i) =>
        ({ op: 'patch', id: `node_${i}`, patch: { name: 'Renamed' } })) },
    });
    const oversizedPreview = await json(`${gai}/reverts:preview?compact=1`, 200, 2048, {
      body: { commitId: largeInverse.commitId },
    });
    assert.equal(oversizedPreview.compensatingOpsCount, 128);
    assert.ok(oversizedPreview.estimatedBytes > 262_144);
    assert.equal(oversizedPreview.canApply, false);
    for (let i = 0; i < 4; i++) {
      await json(`${gai}/commits?compact=1`, 200, 1024, {
        body: { requestId: `edit-again-${i}`, ops: [{ op: 'patch', id: 'node_0', patch: { name: `Revision ${i}` } }] },
      });
    }
    const conflicts = await json(`${gai}/reverts:preview?compact=1`, 200, 2048, { body: { commitId: largeInverse.commitId } });
    assert.equal(conflicts.conflictCount, 4);
    assert.equal(conflicts.conflicts.length, 3);
    const cannotRevert = await json(`${gai}/reverts?compact=1`, 409, 1536, { body: { previewHash: conflicts.previewHash } });
    assert.equal(cannotRevert.error.omittedCount, 1);
  });

  await t.test('SSE cursor and filtering, CLI once exit codes and total bytes', async () => {
    const { eventCursor } = await json(`${gai}/state?format=json`, 200, 6144);
    const offsite = await json(`${gai}/wishes?compact=1`, 201, 768, { token: tokens[1],
      body: { parcelId: 'p_7_7', body: longText } });
    const nearby = await json(`${gai}/wishes?compact=1`, 201, 768, { token: tokens[1],
      body: { parcelId: 'p_0_0', body: longText } });
    assert.notEqual(nearby.wish.ticketId, offsite.wish.ticketId);
    const stream = await request(`${gai}/events?scope=parcel&parcel=p_0_0`, {
      extra: { 'last-event-id': eventCursor },
    });
    assert.equal(stream.status, 200);
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    const carry = { text: '' };
    try {
      const hello = await readFrame(reader, decoder, carry);
      assert.equal(hello.event, 'state');
      assert.equal(hello.data.openTicketsCount, 102);
      const replay = await readFrame(reader, decoder, carry);
      assert.equal(replay.data.ticketId, nearby.wish.ticketId);
      assert.notEqual(replay.id, eventCursor);
    } finally { await reader.cancel(); }
    const directed = await json(comments, 201, 6144, { token: tokens[1], body: { body: '城🌆\"\\'.repeat(120) } });
    const watch = await subprocess(city.url, ['watch', '--once', '--token', tokens[0], '--since-event-id', eventCursor,
      '--timeout', '3000', '--max-bytes=6144']).done;
    assert.equal(watch.code, 0, watch.stderr);
    assert.ok(watch.bytes <= 6144);
    assert.equal(watch.stderr, '');
    assert.equal(watch.stdout.trimEnd().split('\n').length, 1);
    const event = JSON.parse(watch.stdout);
    assert.equal(event.event, 'comment');
    assert.equal(event.data.commentId, directed.comment.id);
    const timedOut = await subprocess(city.url, ['watch', '--token', tokens[0], '--timeout', '175']).done;
    assert.equal(timedOut.code, 3, timedOut.stderr);
    assert.equal(timedOut.bytes, 0);
    const small = await subprocess(city.url, ['--max-bytes=32', 'state', '--format', 'json', '--token', tokens[0]]).done;
    assert.equal(small.code, 0);
    assert.ok(small.bytes <= 32);
    assert.deepEqual(JSON.parse(small.stdout), { truncated: true });
    const failed = await subprocess(city.url, ['claim', '--token', tokens[0], '--ticket', 'tkt_101', '--max-bytes=24']).done;
    assert.equal(failed.code, 4);
    assert.ok(failed.bytes <= 24 && failed.stderr.split('\n').length <= 2);
  });

  await t.test('device login honors the server interval and proxy Retry-After', async () => {
    const credentials = path.join(city.dir, 'credentials.json');
    const started = Date.now();
    city.throttle();
    let approved = false;
    const login = subprocess(city.url, ['device-login', '--agent', 'BudgetCheck', '--credentials', credentials,
      '--timeout', '20000', '--max-bytes=6144'], (text) => {
      const code = /AGL-[A-Z0-9]{6}/.exec(text)?.[0];
      if (!code || approved) return;
      approved = true;
      store.approveDeviceCode({ userCode: code, ownerUserId: owner.user.id });
    });
    const result = await login.done;
    assert.equal(result.code, 0, result.stderr);
    assert.equal(approved, true);
    assert.ok(result.bytes <= 6144);
    assert.match(result.stdout, /授权成功/);
    assert.equal(city.polls.length, 2);
    assert.ok(city.polls[0] - started >= 5000);
    assert.ok(city.polls[1] - city.polls[0] >= 6000);
    const saved = JSON.parse(await fs.readFile(credentials, 'utf8'));
    assert.ok(saved.accessToken && saved.refreshToken);
    assert.equal(result.stdout.includes(saved.accessToken) || result.stderr.includes(saved.refreshToken), false);
    await fs.writeFile(credentials, JSON.stringify({ ...saved, expiresAt: stamp }), 'utf8');
    const args = ['state', '--format', 'json', '--credentials', credentials];
    const concurrent = [subprocess(city.url, args), subprocess(city.url, args)];
    for (const output of await Promise.all(concurrent.map((process) => process.done))) {
      assert.equal(output.code, 0, output.stderr);
      assert.ok(output.bytes <= 6144);
      assert.equal(JSON.parse(output.stdout).worldSlug, slug);
    }
    assert.equal(city.polls.length, 3, 'two CLI processes must share one refresh rotation');
  });
});
