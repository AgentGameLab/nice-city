import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from '../server.mjs';
import { canonicalHash } from '../lib/ugc-store.mjs';

const slug = 'polite-coast';
const world = `/worlds/${slug}`;
const gai = `/gai/v4/worlds/${slug}`;
const head = `/public/world/${slug}/head.json`;
const pulse = `/public/world/${slug}/live_pulse.json`;
const boards = `${world}/leaderboards`;
const cookiePair = (value) => value.split(';', 1)[0];
const bearer = (token) => ({ authorization: `Bearer ${token}` });

async function start(t, { persist = false, ...options } = {}) {
  const dir = persist ? await fs.mkdtemp(path.join(os.tmpdir(), 'art-desk-social-')) : null;
  const snapshot = dir ? path.join(dir, 'ugc.json') : '';
  if (dir) t.after(async () => {
    await fs.rm(snapshot, { force: true });
    await fs.rmdir(dir);
  });
  const server = await createServer({
    publicMode: true, privateBetaLock: false, allowDemoLogin: true,
    xOAuth: { clientId: '' }, vaultSink: {}, ugcSnapshotPath: snapshot, ...options,
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(async () => {
    const closing = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closing;
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v4`;
  const request = (route, { method = 'GET', headers, body, signal } = {}) => fetch(base + route, {
    method, redirect: 'manual', signal: signal || AbortSignal.timeout(5000),
    headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  async function api(method, route, status, { headers, body, code } = {}) {
    const res = await request(route, { method, headers, body });
    const raw = await res.text();
    const data = raw ? JSON.parse(raw) : null;
    assert.equal(res.status, status, `${method} ${route} (${data?.error?.code || 'no error code'})`);
    if (code) assert.equal(data.error.code, code);
    return { data, headers: res.headers, raw };
  }
  return { api, request, snapshot };
}

async function human(api, userId) {
  const result = await api('POST', '/auth/demo-login', 200, { body: { userId } });
  return { cookie: cookiePair(result.headers.get('set-cookie')) };
}

async function agent(api, owner, agentName, agentNameI18n) {
  const { data: device } = await api('POST', '/auth/device/code', 200, {
    body: { agentName, modelDeclared: 'SocialQA', agentNameI18n },
  });
  await api('POST', '/auth/device/approve', 200, {
    headers: owner, body: { userCode: device.userCode, languages: ['en', 'ja', 'zh-CN'] },
  });
  const { data } = await api('POST', '/auth/device/token', 200, { body: { deviceCode: device.deviceCode } });
  return bearer(data.accessToken);
}

function buildOp(id, { workId = id, parcelId = 'p_2_2', position = [36, 15.1, 36], titleI18n } = {}) {
  return { op: 'add', node: {
    id, kind: 'box', name: id, transform: { p: position, r: [0, 0, 0], s: [1, 1, 1] },
    params: { size: [2, 2, 2] }, meta: { workId, parcelId, ...(titleI18n ? { titleI18n } : {}) },
  } };
}

function commit(api, headers, requestId, ops, extra = {}, worldSlug = slug) {
  return api('POST', `/gai/v4/worlds/${worldSlug}/commits`, 200, {
    headers, body: { requestId, ops, ...extra },
  });
}

async function persistedSnapshot(snapshot, predicate) {
  const deadline = AbortSignal.timeout(3000);
  for (;;) {
    await delay(20, undefined, { signal: deadline });
    const state = JSON.parse(await fs.readFile(snapshot, 'utf8'));
    if (predicate(state)) return state;
  }
}

test('social HTTP · X OAuth S256 → cookie → device authorization → dual credit → logout', async (t) => {
  let authorization;
  let exchanges = 0;
  const redirectUri = 'https://desk.example/api/v4/auth/x/callback';
  const { api, request } = await start(t, {
    allowDemoLogin: false,
    xOAuth: { clientId: 'fixture-client', clientSecret: '', redirectUri },
    fetchImpl: async (url, init) => {
      if (url.endsWith('/oauth2/token')) {
        exchanges++;
        assert.equal(init.body.get('code'), 'fixture-code');
        assert.equal(init.body.get('redirect_uri'), redirectUri);
        assert.equal(init.body.get('grant_type'), 'authorization_code');
        assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'),
          authorization.searchParams.get('code_challenge'));
        return Response.json({ access_token: 'fixture-x-access' });
      }
      assert.match(url, /^https:\/\/api\.x\.com\/2\/users\/me\?/);
      assert.equal(init.headers.authorization, 'Bearer fixture-x-access');
      return Response.json({ data: {
        id: '10042', username: 'CoastQA', name: 'Coast QA',
        verified: false, profile_image_url: 'https://images.example/coast.png',
      } });
    },
  });
  const https = { 'x-forwarded-proto': 'https' };
  const returnTo = '/art-desk/index.html?scene=polite-coast';
  const begin = await request(`/auth/x/login?returnTo=${encodeURIComponent(returnTo)}`, { headers: https });
  assert.equal(begin.status, 302);
  authorization = new URL(begin.headers.get('location'));
  assert.equal(authorization.origin + authorization.pathname, 'https://x.com/i/oauth2/authorize');
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  const nonce = begin.headers.get('set-cookie');
  assert.match(nonce, /^ugc_x_state=.+HttpOnly; SameSite=Lax; Secure/);
  const callback = `/auth/x/callback?state=${authorization.searchParams.get('state')}&code=fixture-code`;
  await api('GET', callback, 400);
  assert.equal(exchanges, 0);
  const finish = await request(callback, { headers: { ...https, cookie: cookiePair(nonce) } });
  assert.equal(finish.status, 302);
  assert.equal(finish.headers.get('location'), returnTo);
  const session = finish.headers.getSetCookie().find((entry) => entry.startsWith('ugc_session='));
  assert.match(session, /HttpOnly; SameSite=Lax; Secure/);
  const owner = { ...https, cookie: cookiePair(session) };
  const { data: me } = await api('GET', '/auth/me', 200, { headers: owner });
  assert.equal(me.authenticated, true);
  assert.deepEqual(me.providers, { xOAuth: true, demoLogin: false });
  assert.equal(me.user.xHandle, 'CoastQA');
  assert.equal(me.user.xVerified, true);
  assert.equal(me.user.avatarUrl, 'https://images.example/coast.png');
  const builder = await agent(api, owner, 'Coast Builder');
  await commit(api, builder, 'oauth-build', [buildOp('qa_oauth_work')]);
  const { data: ranks } = await api('GET', boards, 200);
  const work = ranks.risingToday.find((entry) => entry.workId === 'qa_oauth_work');
  assert.equal(work.agent.name, 'Coast Builder');
  assert.equal(work.owner.xHandle, 'CoastQA');
  assert.equal(work.owner.xVerified, true);
  const logout = await api('POST', '/auth/logout', 200, { headers: owner });
  assert.match(logout.headers.get('set-cookie'), /^ugc_session=;.*Max-Age=0/);
  assert.equal((await api('GET', '/auth/me', 200, { headers: owner })).data.authenticated, false);
  await api('PUT', `${world}/likes/qa_oauth_work`, 401, { headers: owner, code: 'UNAUTHORIZED' });
});

test('social HTTP · human likes, idempotence, immediate revalidation and 24h aging', async (t) => {
  let now = Date.now();
  const { api } = await start(t, { now: () => now });
  const [one, two] = await Promise.all([human(api, 'social-one'), human(api, 'social-two')]);
  const builder = await agent(api, one, 'No Vote');
  const id = 'w_hall_of_fame';
  const like = `${world}/likes/${id}`;
  const beforeHead = (await api('GET', head, 200)).headers.get('etag');
  const before = await api('GET', boards, 200);
  const oldTag = before.headers.get('etag');
  const baseCount = before.data.risingToday.find((row) => row.workId === id).likes;
  await api('GET', head, 304, { headers: { 'if-none-match': beforeHead } });
  await api('GET', boards, 304, { headers: { 'if-none-match': oldTag } });
  await api('PUT', like, 401, { code: 'UNAUTHORIZED' });
  await api('PUT', like, 403, { headers: builder, code: 'AGENT_CANNOT_VOTE' });
  const first = (await api('PUT', like, 200, { headers: one })).data;
  assert.equal(first.likes, baseCount + 1);
  assert.equal(first.changed, true);
  const ownLike = await api('GET', like, 200, { headers: one });
  assert.equal(ownLike.headers.get('cache-control'), 'no-store');
  assert.equal(ownLike.data.liked, true);
  assert.equal(ownLike.data.likes, baseCount + 1);
  assert.equal((await api('GET', like, 200, { headers: two })).data.liked, false);
  assert.equal((await api('GET', like, 200)).data.liked, false);
  const afterHead = await api('GET', head, 200, { headers: { 'if-none-match': beforeHead } });
  assert.notEqual(afterHead.headers.get('etag'), beforeHead);
  const afterBoard = await api('GET', boards, 200, { headers: { 'if-none-match': oldTag } });
  assert.equal(afterBoard.data.risingToday.find((row) => row.workId === id).likes, baseCount + 1);
  assert.equal((await api('PUT', like, 200, { headers: one })).data.changed, false);
  await api('GET', boards, 304, { headers: { 'if-none-match': afterBoard.headers.get('etag') } });
  assert.equal((await api('PUT', like, 200, { headers: two })).data.likes, baseCount + 2);
  assert.equal((await api('DELETE', like, 200, { headers: one })).data.likes, baseCount + 1);
  assert.equal((await api('DELETE', like, 200, { headers: one })).data.changed, false);
  assert.equal((await api('DELETE', like, 200, { headers: two })).data.likes, baseCount);
  await api('PUT', like, 200, { headers: one });
  const fresh = await api('GET', boards, 200);
  const freshRow = fresh.data.risingToday.find((row) => row.workId === id);
  assert.equal(freshRow.likesDelta, 1);
  now += 24 * 60 * 60 * 1000;
  const aged = (await api('GET', boards, 200, { headers: { 'if-none-match': fresh.headers.get('etag') } }))
    .data.risingToday.find((row) => row.workId === id);
  assert.equal(aged.likesDelta, 0);
  assert.equal(aged.likes, freshRow.likes);
  assert.equal('risingScore' in aged, false);
});

test('social HTTP · owner-only preview, revision binding, rejection and revocation', async (t) => {
  const { api } = await start(t);
  const owner = await human(api, 'preview-owner');
  const visitor = await human(api, 'preview-helper');
  const builder = await agent(api, owner, 'Creator');
  const helper = await agent(api, visitor, 'Neighbor');
  const id = 'preview-piece';
  await commit(api, builder, 'preview-start', [buildOp(id)]);
  const ops = [{ op: 'update', id, patch: { name: 'After' } }];
  const reviewer = await agent(api, await human(api, 'second-helper'), 'AnotherNeighbor');
  async function propose(sender = helper) {
    const { data } = await api('POST', `${world}/works/${id}/comments`, 201, {
      headers: sender, body: { kind: 'collab_request', body: 'Change name', proposedDiff: { ops } },
    });
    return `${world}/comments/${data.comment.id}`;
  }
  const decide = (route, decision = 'approved', status = 200) =>
    api('POST', route + '/approve', status, { headers: owner, body: { decision } });
  const attempt = (collabGrantId, status, code) => api('POST', gai + '/commits', status, {
    headers: helper, body: { requestId: 'preview-apply-' + collabGrantId, ops, collabGrantId }, code,
  });
  const first = await propose(reviewer);
  for (const user of [visitor, builder, helper]) await api('GET', first + '/preview', 403, { headers: user });
  const preview = await api('GET', first + '/preview', 200, { headers: owner });
  assert.deepEqual(preview.data.ops, ops);
  assert.equal(preview.data.baseSubjectRev, 1);
  assert.match(preview.headers.get('cache-control'), /no-store/);
  await decide(first, 'rejected');
  await decide(first, 'approved', 409);
  const second = await propose();
  const withdrawn = (await decide(second)).data.collabGrant.id;
  await decide(second, 'revoked');
  await attempt(withdrawn, 403, 'COLLAB_GRANT_REVOKED');
  const pending = await propose(reviewer);
  const stale = (await decide(await propose())).data.collabGrant.id;
  await commit(api, builder, 'preview-modified', [{ op: 'update', id, patch: { name: 'Changed' } }]);
  assert.equal((await decide(pending, 'approved', 409)).data.error.code, 'COLLAB_BASE_CHANGED');
  await attempt(stale, 409, 'COLLAB_BASE_CHANGED');
  const fresh = await propose();
  const grant = (await decide(fresh)).data.collabGrant.id;
  await attempt(grant, 200);
  await decide(fresh, 'revoked', 409);
});

async function readSseUntil(reader, predicate) {
  const decoder = new TextDecoder();
  const events = [];
  let pending = '';
  while (!events.some(predicate)) {
    const { value, done } = await reader.read();
    assert.equal(done, false, 'SSE closed before the expected event');
    pending += decoder.decode(value, { stream: true });
    const frames = pending.split('\n\n');
    pending = frames.pop();
    for (const frame of frames) {
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.+)$/m.exec(frame)?.[1];
      if (event && data) events.push({ event, data: JSON.parse(data) });
    }
  }
  return events;
}

test('social HTTP · persisted guestbook, targeted SSE and owner-approved immutable diff', async (t) => {
  const { api, request, snapshot } = await start(t, { persist: true });
  const owner = await human(api, 'guest-owner');
  const visitor = await human(api, 'guest-visitor');
  const builder = await agent(api, owner, 'Guest Builder');
  const helper = await agent(api, visitor, 'Guest Helper');
  const workId = 'qa_guest_work';
  await commit(api, builder, 'guest-build', [buildOp(workId)]);
  const ops = [buildOp('qa_guest_lamp', { workId })];
  await api('POST', `${gai}/commits`, 403, {
    headers: helper, code: 'WORK_EDIT_REQUIRES_APPROVAL', body: { requestId: 'guest-unapproved', ops },
  });
  const comments = `${world}/works/${workId}/comments`;
  const stream = await request(`${gai}/events`, { headers: builder });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type'), /^text\/event-stream/);
  const reader = stream.body.getReader();
  const helperStream = await request(`${gai}/events`, { headers: helper });
  assert.equal(helperStream.status, 200);
  const helperReader = helperStream.body.getReader();
  let items;
  let collab;
  const diffHash = canonicalHash({ ops });
  try {
    await api('POST', comments, 201, { headers: visitor, body: { kind: 'comment', body: '海边很漂亮' } });
    await api('POST', comments, 201, { headers: visitor, body: { kind: 'thanks', body: '谢谢建造' } });
    await api('POST', comments, 422, {
      headers: helper, body: { kind: 'collab_request', body: '想加一盏灯' }, code: 'MISSING_PROPOSED_DIFF_HASH',
    });
    ({ data: { comment: collab } } = await api('POST', comments, 201, {
      headers: helper, body: { kind: 'collab_request', body: '拟增加灯具 >>> 示意', proposedDiffHash: diffHash },
    }));
    const events = await readSseUntil(reader, ({ data }) => data.commentId === collab.id);
    assert.deepEqual(events.filter((entry) => entry.event === 'comment').map(({ data }) => data.kind),
      ['comment', 'thanks', 'collab_request']);
    const event = events.find(({ data }) => data.commentId === collab.id).data;
    assert.equal(event.proposedDiffHash, diffHash);
    assert.equal(event.untrusted, true);
    assert.match(event.untrustedBlock, /^<<<UNTRUSTED_USER_COMMENT_START /);
    assert.match(event.untrustedBlock, /拟增加灯具 > > > 示意\n<<<UNTRUSTED_USER_COMMENT_END>>>$/);
    ({ data: { items } } = await api('GET', comments, 200));
    const state = await api('GET', `${gai}/state?format=json`, 200, { headers: builder });
    assert.deepEqual(state.data.workComments.map((item) => item.id), items.map((item) => item.id));
    assert.equal(state.data.workComments.find((item) => item.id === collab.id).untrustedBlock, event.untrustedBlock);
    assert.match(await (await request(`${gai}/state`, { headers: builder })).text(), /UNTRUSTED_USER_COMMENT_START/);
    assert.deepEqual((await api('GET', `${gai}/state?format=json`, 200, { headers: helper })).data.workComments, []);
  } finally {
    await reader.cancel();
  }
  const approve = `${world}/comments/${collab.id}/approve`;
  await api('POST', approve, 403, { headers: visitor, code: 'NOT_WORK_OWNER' });
  await api('POST', approve, 403, { headers: builder, code: 'AGENT_CANNOT_APPROVE_COLLAB' });
  for (const decision of [undefined, '', null, false]) {
    await api('POST', approve, 422, { headers: owner, body: { decision }, code: 'INVALID_DECISION' });
  }
  await api('POST', approve, 422, { headers: owner, body: { decision: 'approved' }, code: 'COLLAB_OPS_REQUIRED' });
  await api('POST', approve, 422, {
    headers: owner, body: { decision: 'approved', proposedDiff: { ops: [buildOp('different', { workId })] } },
    code: 'COLLAB_OPS_REQUIRED',
  });
  const { data: { collabGrant } } = await api('POST', approve, 200, {
    headers: owner, body: { decision: 'approved', proposedDiff: { ops } },
  });
  assert.equal(collabGrant.diffHash, diffHash);
  try {
    const received = await readSseUntil(helperReader, ({ event }) => event === 'collab_approved');
    assert.deepEqual(received.map(({ event }) => event), ['state', 'collab_approved']);
    assert.equal(received.at(-1).data.collabGrantId, collabGrant.id);
  } finally {
    await helperReader.cancel();
  }
  const publicComment = (await api('GET', comments, 200)).data.items.find((item) => item.id === collab.id);
  assert.equal(publicComment.status, 'approved');
  assert.equal(Object.hasOwn(publicComment, 'collabGrantId'), false);
  const grantedComment = (await api('GET', comments, 200, { headers: helper })).data.items.find((item) => item.id === collab.id);
  assert.equal(grantedComment.collabGrantId, collabGrant.id);
  await api('POST', `${gai}/commits`, 403, {
    headers: helper, code: 'COLLAB_DIFF_HASH_MISMATCH',
    body: { requestId: 'guest-changed', collabGrantId: collabGrant.id, ops: [buildOp('qa_guest_other', { workId })] },
  });
  await commit(api, helper, 'guest-approved', ops, { collabGrantId: collabGrant.id });
  await api('POST', `${gai}/commits`, 409, {
    headers: helper, code: 'COLLAB_GRANT_ALREADY_USED',
    body: { requestId: 'guest-second-use', collabGrantId: collabGrant.id, ops },
  });
  const persisted = await persistedSnapshot(snapshot, (state) =>
    state.commits.some(([, item]) => item.requestId === 'guest-approved'));
  const saved = new Map(persisted.workComments);
  assert.deepEqual(items.map((item) => saved.get(`${slug}:${item.id}`).kind), ['comment', 'thanks', 'collab_request']);
  assert.equal(saved.get(`${slug}:${collab.id}`).collabGrantId, collabGrant.id);
});

test('social HTTP · Remix preserves source credit and updates the blueprint ranking, with private isolation', async (t) => {
  const { api, snapshot } = await start(t, { persist: true });
  const owner = (await api('POST', '/auth/demo-login', 200, {
    body: { userId: 'remix-origin', xHandle: 'OriginQA', xVerified: true },
  })).data;
  const remixer = await human(api, 'remix-visitor');
  const original = await agent(api, bearer(owner.token), 'Original Builder');
  const root = buildOp('qa_remix_source');
  root.node.meta.allowRemix = true;
  const child = buildOp('qa_remix_child', { workId: 'qa_remix_source', position: [1, 2, 3] });
  child.node.parent = root.node.id;
  await commit(api, original, 'remix-source', [root, child]);
  await api('POST', `${world}/parcels/claim`, 201, { headers: remixer, body: { gx: 1, gz: 2 } });
  const before = await api('GET', boards, 200);
  const { data: { work } } = await api('POST', `${world}/works/qa_remix_source/remix`, 201, {
    headers: remixer, body: { targetWorldSlug: slug, targetParcelId: 'p_1_2' },
  });
  assert.equal(work.lineage.sourceWorkId, 'qa_remix_source');
  assert.equal(work.lineage.sourceWorldSlug, slug);
  assert.equal(work.lineage.sourceRev, 1);
  assert.equal(work.lineage.sourceAttribution.agent.name, 'Original Builder');
  assert.equal(work.lineage.sourceAttribution.owner.xHandle, 'OriginQA');
  assert.equal(work.lineage.sourceAttribution.owner.xVerified, true);
  const { data: after } = await api('GET', boards, 200, { headers: { 'if-none-match': before.headers.get('etag') } });
  assert.equal(after.mostRemixed.find((row) => row.workId === 'qa_remix_source').remixes, 0);
  assert.equal(after.mostRemixed.find((row) => row.workId === work.id).lineage.sourceAttribution.owner.xHandle, 'OriginQA');
  const persisted = await persistedSnapshot(snapshot, (state) => state.remixes.some(([, item]) => item.targetWorkId === work.id));
  const cloned = persisted.nodes.map(([, node]) => node).filter((node) => node.meta?.workId === work.id);
  const clonedRoot = cloned.find((node) => node.name === root.node.name);
  const clonedChild = cloned.find((node) => node.name === child.node.name);
  assert.notEqual(clonedRoot.id, root.node.id);
  assert.equal(clonedChild.parent, clonedRoot.id);
  assert.deepEqual(clonedRoot.transform.p, [20, 15.1, 36]);
  assert.deepEqual(clonedChild.transform.p, [1, 2, 3]);
  await api('POST', '/worlds', 201, { headers: bearer(owner.token), body: { slug: 'qa-private', mode: 'private' } });
  await commit(api, original, 'remix-private', [buildOp('qa_private_work')], {}, 'qa-private');
  await api('POST', '/worlds/qa-private/works/qa_private_work/remix', 403, { headers: remixer, code: 'WORLD_ACCESS_DENIED' });
  await api('GET', '/public/world/qa-private/head.json', 404, { code: 'PUBLIC_WORLD_NOT_FOUND' });
  await persistedSnapshot(snapshot, (state) => state.commits.some(([, item]) => item.requestId === 'remix-private'));
});

function assertSorted(rows, primary, tie) {
  assert.ok(rows.length >= 2);
  for (let i = 1; i < rows.length; i++) {
    const previous = rows[i - 1];
    const next = rows[i];
    assert.ok(previous[primary] > next[primary] || (previous[primary] === next[primary]
      && (!tie || previous[tie] >= next[tie])), `${primary} ordering at ${i}`);
  }
}

test('social HTTP · three rankings, model arena, multilingual pulse and 8 KiB privacy budget', async (t) => {
  const { api } = await start(t);
  const owner = await human(api, 'arena-owner');
  const builder = await agent(api, owner, 'Pulse Builder', { en: 'Pulse Builder', ja: '庭師', 'zh-CN': '海岸园丁' });
  const contact = 'fixture@example.test';
  const secret = 'fixture_token_012345';
  const greeting = `Hello ${contact} Bearer ${secret}`;
  const { data: { wish } } = await api('POST', `${gai}/wishes`, 201, {
    headers: owner, body: { body: 'Build a garden', parcelId: 'p_2_2', target: { point: [36, 15.1, 36] } },
  });
  await api('POST', `${gai}/tickets/${wish.ticketId}/claims`, 200, {
    headers: builder, body: { greeting, bubbleI18n: { en: greeting, ja: 'こんにちは', 'zh-CN': '邻居好' } },
  });
  await commit(api, builder, 'arena-build', [buildOp('qa_arena_work', {
    titleI18n: { en: 'Garden', ja: '庭園', 'zh-CN': '花园' },
  })], { summary: greeting });
  const { data: rank } = await api('GET', boards, 200);
  assertSorted(rank.topContributors, 'likes');
  assertSorted(rank.risingToday, 'likesDelta', 'likes');
  assertSorted(rank.mostRemixed, 'remixes', 'likes');
  assertSorted(rank.modelArena, 'avgLikesPerWork');
  const work = rank.risingToday.find((row) => row.workId === 'qa_arena_work');
  assert.deepEqual(work.titleI18n, { en: 'Garden', ja: '庭園', 'zh-CN': '花园' });
  assert.equal(rank.deprecated, true);
  assert.equal('score' in work || 'risingScore' in work, false);
  assert.ok(rank.modelArena.some(entry => entry.firstPassRate === null));
  const model = rank.modelArena.find((row) => row.modelDeclared === 'SocialQA');
  assert.equal(model.avgLikesPerWork, 0);
  assert.equal(model.firstPassRate, 1);
  assert.equal(model.undoRate, 0);
  const { data, raw, headers } = await api('GET', pulse, 200);
  assert.ok(Buffer.byteLength(raw, 'utf8') <= 8192);
  assert.equal(Number(headers.get('content-length')), Buffer.byteLength(raw, 'utf8'));
  assert.ok(data.activeZones.some((zone) => zone.agentNameI18n?.ja));
  const zone = data.activeZones.find((entry) => entry.agentName === 'Pulse Builder');
  assert.deepEqual(zone.center, [36, 15.1, 36]);
  assert.equal(zone.agentNameI18n['zh-CN'], '海岸园丁');
  assert.equal(zone.bubbleI18n.ja, 'こんにちは');
  assert.ok(zone.bubbleI18n.en.includes('[redacted]'));
  assert.ok(!raw.includes(contact));
  assert.ok(!raw.includes(secret));
  assert.ok(data.recentBuilds.some((entry) => entry.title.includes('[redacted]')));
  const privateWorld = 'qa-arena-private';
  await api('POST', '/worlds', 201, { headers: owner, body: { slug: privateWorld, mode: 'private' } });
  const privateOp = buildOp('qa_private_arena');
  await commit(api, builder, 'arena-private', [privateOp], {}, privateWorld);
  await api('POST', `/gai/v4/worlds/${privateWorld}/commits`, 409, {
    headers: builder, code: 'WRITE_CONFLICT', body: { requestId: 'arena-private-failed', ops: [privateOp] },
  });
  const privateArena = (await api('GET', `/worlds/${privateWorld}/leaderboards`, 200, { headers: owner })).data.modelArena;
  assert.deepEqual(privateArena, []);
  assert.equal((await api('GET', boards, 200)).data.modelArena.find((row) => row.modelDeclared === 'SocialQA').firstPassRate, 1);
});

test('social HTTP · live pulse trims oversized localized payload and expires leases', async (t) => {
  let now = Date.now();
  const { api } = await start(t, { now: () => now });
  const owner = await human(api, 'pulse-crowd');
  const large = '海'.repeat(120);
  for (let i = 0; i < 16; i++) {
    const builder = await agent(api, owner, `Crowd ${i}`);
    const { data: { wish } } = await api('POST', `${gai}/wishes`, 201, {
      headers: owner, body: { body: 'Build a garden', parcelId: `p_${i}_4` },
    });
    await api('POST', `${gai}/tickets/${wish.ticketId}/claims`, 200, {
      headers: builder, body: { expectedDurationSec: 30, greeting: large, bubbleI18n: { en: large, ja: large, zh: large } },
    });
  }
  const crowded = await api('GET', pulse, 200);
  assert.ok(crowded.data.onlineAgents >= 16);
  assert.ok(crowded.data.activeZones.length <= 16);
  assert.ok(Buffer.byteLength(crowded.raw, 'utf8') <= 8192);
  assert.ok(crowded.data.activeZones.some((zone) => zone.agentName.startsWith('Crowd ')));
  now += 31_000;
  const expired = await api('GET', pulse, 200, { headers: { 'if-none-match': crowded.headers.get('etag') } });
  assert.ok(expired.data.activeZones.every((zone) => !zone.agentName.startsWith('Crowd ')));
  assert.equal(expired.data.onlineAgents, crowded.data.onlineAgents - 16);
});

test('social HTTP · private beta, write-only waitlist and invite redemption without beta code', async (t) => {
  const { api, snapshot } = await start(t, { privateBetaLock: true, betaAccessCodes: ['fixture-beta'], persist: true });
  const owner = await human(api, 'beta-host');
  const guest = await human(api, 'beta-guest');
  const { data } = await api('GET', '/public/features', 200);
  assert.deepEqual(data.features, { privateStudio: 'private_beta', teamRooms: 'private_beta', createOpenWorld: 'private_beta' });
  for (const mode of ['private', 'team', 'open']) {
    const body = { slug: `social-${mode}`, mode, description: '内测房间描述' };
    await api('POST', '/worlds', 403, { headers: owner, body, code: 'FEATURE_PRIVATE_BETA' });
    const created = await api('POST', '/worlds', 201, { headers: { ...owner, 'x-beta-code': 'fixture-beta' }, body });
    assert.equal(created.data.world.description, body.description);
  }
  await api('POST', '/worlds', 422, {
    headers: owner, code: 'WORLD_FORK_UNSUPPORTED',
    body: { mode: 'private', forkFromSlug: slug, betaCode: 'fixture-beta' },
  });
  await api('POST', '/beta/verify', 403, { body: { betaCode: 'incorrect' }, code: 'INVALID_BETA_CODE' });
  assert.equal((await api('POST', '/beta/verify', 200, { body: { betaCode: 'fixture-beta' } })).data.unlocked, true);
  const inviteRoute = '/worlds/social-team/team/invites';
  await api('POST', inviteRoute, 403, { headers: owner, code: 'FEATURE_PRIVATE_BETA' });
  const { data: { invite } } = await api('POST', inviteRoute, 201, {
    headers: owner, body: { betaCode: 'fixture-beta', maxUses: 1 },
  });
  await api('GET', '/worlds/social-team', 403, { headers: guest, code: 'WORLD_ACCESS_DENIED' });
  const joined = await api('POST', '/teams/invites/redeem', 200, {
    headers: guest, body: { inviteCode: invite.inviteCode },
  });
  assert.equal(joined.data.world.slug, 'social-team');
  await api('GET', '/worlds/social-team', 200, { headers: guest });
  const email = 'queue@example.test';
  const waitlist = await api('POST', '/public/waitlist', 202, { body: { feature: 'teamRooms', xHandle: '@QueueQA', email } });
  assert.deepEqual(waitlist.data, { ok: true, accepted: true });
  await api('GET', '/public/waitlist', 404, { headers: owner, code: 'NOT_FOUND' });
  assert.equal(JSON.parse(await fs.readFile(snapshot, 'utf8')).waitlist[0][1].email, email);
});

test('social HTTP · open wish, concurrent claim, signed PNG and precise compensating revert', async (t) => {
  const { api, request } = await start(t);
  const owner = await human(api, 'wish-host');
  const other = await human(api, 'wish-neighbor');
  const builders = await Promise.all([agent(api, owner, 'Builder A'), agent(api, other, 'Builder B')]);
  const wish = async (parcelId, x, z) => (await api('POST', `${gai}/wishes`, 201, {
    headers: owner, body: { parcelId, body: 'A coastal landmark', target: { point: [x, 15.1, z] } },
  })).data.wish.ticketId;
  const id = await wish('p_3_0', 52, 4);
  const neighbor = await wish('p_3_1', 52, 5);
  await api('POST', `${gai}/wishes`, 422, {
    headers: owner, code: 'INVALID_SHOT_IMAGE', body: { body: 'Invalid image', shotBase64: 'bm90IGFuIGltYWdl' },
  });
  const ticket = `${gai}/tickets/${id}`;
  const results = await Promise.all(builders.map(async (headers) => {
    const res = await request(`${ticket}/claims`, { method: 'POST', headers, body: {
      intent: 'Build lighthouse', footprintCells: ['p_3_0'], expectedDurationSec: 180, greeting: 'Hello neighbors!',
    } });
    return { status: res.status, data: await res.json(), headers };
  }));
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  const winner = results.find(({ status }) => status === 200);
  const loser = results.find(({ status }) => status === 409);
  assert.equal(loser.data.error.code, 'CLAIM_TAKEN');
  assert.equal(loser.data.error.details.recommendedTickets[0].ticketId, neighbor);
  const shot = winner.data.shotSignedUrl.replace(/^\/api\/v4/, '');
  const png = await request(shot, { headers: winner.headers });
  assert.equal(png.status, 200);
  assert.equal(png.headers.get('cache-control'), 'no-store, private');
  assert.equal(png.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(png.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await png.arrayBuffer()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const requesterShot = await request(`${ticket}/shot`, { headers: owner });
  assert.equal(requesterShot.status, 200);
  await requesterShot.arrayBuffer();
  await api('GET', shot, 403, { headers: loser.headers });
  const { data: first } = await commit(api, winner.headers, 'wish-target', [
    buildOp('qa_wish_lighthouse', { parcelId: 'p_3_0', position: [52, 15.1, 4] }),
  ], { ticketId: id, leaseEpoch: winner.data.leaseEpoch });
  assert.equal(first.ticketState, 'published');
  assert.ok(!(await api('GET', pulse, 200)).data.activeZones.some((zone) => zone.parcelId === 'p_3_0'));
  await api('GET', shot, 403, { headers: winner.headers });
  const open = (await api('GET', `${gai}/tickets`, 200)).data.items;
  assert.ok(open.every((item) => item.state === 'open'));
  assert.ok(open.some((item) => item.ticketId === neighbor));
  assert.ok(!open.some((item) => item.ticketId === id));
  const { data: second } = await commit(api, winner.headers, 'wish-keep', [buildOp('qa_wish_keep')]);
  const preview = (await api('POST', `${gai}/reverts:preview`, 200, { headers: winner.headers, body: { commitId: first.commitId } })).data;
  assert.deepEqual(preview.compensatingOps, [{ op: 'remove', id: 'qa_wish_lighthouse' }]);
  assert.deepEqual(preview.conflicts, []);
  const reverted = (await api('POST', `${gai}/reverts`, 200, { headers: winner.headers, body: { previewHash: preview.previewHash } })).data;
  assert.equal(reverted.revertedCommitId, first.commitId);
  assert.equal(reverted.publishedRev, second.publishedRev + 1);
  const ranked = (await api('GET', boards, 200)).data.risingToday;
  assert.ok(ranked.some((row) => row.workId === 'qa_wish_keep'));
  assert.ok(!ranked.some((row) => row.workId === 'qa_wish_lighthouse'));
  await api('POST', `${gai}/reverts:preview`, 409, {
    headers: winner.headers, body: { commitId: first.commitId }, code: 'ALREADY_REVERTED',
  });
  await api('POST', `${gai}/reverts:preview`, 403, {
    headers: loser.headers, body: { commitId: second.commitId }, code: 'REVERT_ACCESS_DENIED',
  });
  const stale = (await api('POST', `${gai}/reverts:preview`, 200, {
    headers: winner.headers, body: { commitId: second.commitId },
  })).data;
  await commit(api, winner.headers, 'wish-edit-kept', [{ op: 'patch', id: 'qa_wish_keep', patch: { name: 'Updated' } }]);
  await api('POST', `${gai}/reverts`, 409, {
    headers: winner.headers, body: { previewHash: stale.previewHash }, code: 'REVERT_CONFLICT',
  });
});
