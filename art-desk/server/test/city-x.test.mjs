import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCityX } from '../lib/city-x.mjs';
import { UgcError } from '../lib/ugc-store.mjs';

const owner = { userId: 'owner-1', agentId: null };
const agent = { ...owner, agentId: 'studio' };
const grant = { ...owner, xId: '321', handle: '@owner', accessToken: 'mock-x-credential', expiresIn: 7200, canPublish: true };
const draft = { ...owner, expectedXId: grant.xId, requestId: 'publication-01', text: '小章鱼的第一束灯光 🐙',
  url: 'https://city.example/?world=coast&work=tide&v=2' };

function setup(handle, options = {}) {
  let now = 1_800_000_000_000;
  const requests = [];
  const service = createCityX({
    enabled: true, UgcError, nowMs: () => now,
    fetchImpl: async (url, init) => {
      requests.push({ url, ...init });
      return handle ? handle(requests.length) : Response.json({ data: { id: String(requests.length) } }, { status: 201 });
    },
    ...options,
  });
  return { ...service, requests, advance: ms => { now += ms; } };
}

function fails(status, code) {
  return error => {
    assert.ok(error instanceof UgcError);
    assert.equal(error.status, status);
    assert.equal(error.code, code);
    assert.doesNotMatch(JSON.stringify(error) + error.message, /mock-x-credential|private-detail/);
    return true;
  };
}

test('X social · disabled provider or unsafe transport never accepts credentials', async () => {
  for (const settings of [{ enabled: false }, { xApiBase: 'http://api.x.com' }, { xApiBase: 'not a URL' }]) {
    const x = setup(null, settings);
    assert.equal(x.enabled, false);
    assert.equal(x.status(owner), null);
    assert.throws(() => x.connect(grant), fails(503, 'X_SOCIAL_DISABLED'));
    await assert.rejects(x.mentions(owner), fails(503, 'X_SOCIAL_DISABLED'));
    await assert.rejects(x.publish(draft), fails(503, 'X_SOCIAL_DISABLED'));
    assert.equal(x.requests.length, 0);
  }
});

test('X social · owner, agent, other owners and reconnected sessions stay isolated', async () => {
  const x = setup();
  for (const bad of [{ accessToken: '' }, { expiresIn: -1 }, { agentId: '' }, { handle: 'bad/name' }, { xId: '../me' }]) {
    assert.throws(() => x.connect({ ...grant, ...bad }), fails(400, 'INVALID_X_CONNECTION'));
  }
  const view = x.connect({ ...grant, expiresIn: 999999 });
  const second = x.connect({ ...grant, ...agent, xId: '987', handle: 'stu', canPublish: false, expiresIn: 60 });
  assert.deepEqual(view, { xId: '321', handle: 'owner', expiresAt: new Date(1_800_007_200_000).toISOString(), canPublish: true });
  assert.deepEqual(x.status(agent), second);
  assert.equal(x.status({ ...agent, userId: 'owner-2' }), null);
  assert.throws(() => { second.canPublish = true; }, TypeError);
  await assert.rejects(x.publish({ ...draft, ...agent, expectedXId: '987' }), fails(403, 'X_WRITE_NOT_GRANTED'));
  await assert.rejects(x.publish({ ...draft, expectedXId: '987' }), fails(409, 'X_ACCOUNT_CHANGED'));
  x.advance(60_000);
  assert.equal(x.status(agent), null);
  await assert.rejects(x.mentions(agent), fails(401, 'X_RECONNECT_REQUIRED'));
  assert.equal(x.status(owner), view);
  x.advance(7_140_000);
  assert.equal(x.status(owner), null);
  x.connect(grant);
  assert.equal(x.disconnect(owner), true);
  assert.equal(x.disconnect(owner), false);
  await assert.rejects(x.publish(draft), fails(401, 'X_RECONNECT_REQUIRED'));
  assert.equal(x.requests.length, 0);
});

test('X social · scoped mention reads return bounded untrusted data and keep account budget across reconnects', async () => {
  const x = setup(n => Response.json(n > 1 ? { meta: { result_count: 0 } } : {
    data: Array.from({ length: 7 }, (_, i) => ({ id: String(i + 1), text: i ? '🙂'.repeat(250) : '灯塔\u0000测试',
      sensitive: 'private-detail', url: 'https://untrusted.example' })),
  }), { xApiBase: 'https://relay.example/gateway/', xApiRelayKey: 'fixture-relay' });
  x.connect({ ...grant, canPublish: false });
  const { items } = await x.mentions(owner);
  assert.equal(items.length, 5);
  assert.deepEqual(items[0], { id: '1', text: '灯塔 测试', trust: 'untrusted', url: 'https://x.com/i/status/1' });
  assert.equal(Array.from(items[1].text).length, 220);
  const [request] = x.requests;
  assert.equal(request.url, 'https://relay.example/gateway/2/users/321/mentions?max_results=5');
  assert.equal(request.method, 'GET');
  assert.equal(request.headers.authorization, 'Bearer ' + grant.accessToken);
  assert.equal(request.headers['x-agl-origin-key'], 'fixture-relay');
  assert.equal(request.redirect, 'error');
  assert.equal(request.cache, 'no-store');
  x.disconnect(owner);
  x.connect({ ...grant, ...agent });
  await assert.rejects(x.mentions(agent), fails(429, 'X_RATE_LIMITED'));
  x.advance(60_000);
  assert.deepEqual(await x.mentions(agent), { items: [] });
  assert.equal(x.requests.length, 2);
});

test('X social · changing identity aborts a pending read and suppresses stale results', async () => {
  let complete;
  const x = setup(() => new Promise(resolve => { complete = resolve; }));
  x.connect(grant);
  const pending = x.mentions(owner);
  x.connect({ ...grant, xId: '412' });
  assert.equal(x.requests[0].signal.aborted, true);
  complete(Response.json({ data: [{ id: '1', text: 'private-detail' }] }));
  await assert.rejects(pending, fails(401, 'X_RECONNECT_REQUIRED'));
  assert.equal(x.status(owner).xId, '412');
});

test('X social · revocation between confirmation and dispatch cancels the write', async () => {
  const x = setup();
  x.connect(grant);
  const pending = x.publish(draft);
  x.disconnect(owner);
  await assert.rejects(pending, fails(401, 'X_RECONNECT_REQUIRED'));
  assert.equal(x.requests.length, 0);
});

test('X social · publish sends only approved plain text and the canonical work URL', async () => {
  const x = setup();
  x.connect(grant);
  for (const text of [' ', '🙂'.repeat(111), 'Hi @studio', 'Hi ＠studio', 'https://other.example', 'x.com',
    'www．example．com', 'www\u200b.example.net', '\u202epreview', 'hello\u0000world']) {
    await assert.rejects(x.publish({ ...draft, text }), fails(422, 'INVALID_X_POST'));
  }
  for (const url of ['http://city.example/', 'https://localhost/', 'https://10.0.0.1/', 'https://name:pw@city.example/',
    'https://city.example/ https://other.example/', 'javascript:alert(1)', 'https://%1']) {
    await assert.rejects(x.publish({ ...draft, url }), fails(422, 'INVALID_X_POST'));
  }
  await assert.rejects(x.publish({ ...draft, requestId: '' }), fails(422, 'INVALID_REQUEST_ID'));
  const text = '灯塔。Nice City' + '🙂'.repeat(98);
  const receipt = await x.publish({ ...draft, text, reply: { in_reply_to_tweet_id: '11' } });
  assert.deepEqual(receipt, { id: '1', url: 'https://x.com/owner/status/1' });
  assert.equal(x.requests.length, 1);
  const [req] = x.requests;
  assert.equal(req.url, 'https://api.x.com/2/tweets');
  assert.equal(req.method, 'POST');
  assert.equal(req.headers['content-type'], 'application/json');
  assert.equal(req.headers.authorization, 'Bearer ' + grant.accessToken);
  assert.equal(req.headers['x-agl-origin-key'], undefined);
  assert.equal(req.redirect, 'error');
  assert.deepEqual(JSON.parse(req.body), { text: text + '\n' + draft.url });
});

test('X social · concurrent confirmations, changed drafts, duplicate content and bounded write budget', async () => {
  const x = setup();
  x.connect(grant);
  const all = await Promise.all([x.publish(draft), x.publish(draft), x.publish(draft)]);
  assert.deepEqual(all[1], all[0]);
  assert.equal(x.requests.length, 1);
  await assert.rejects(x.publish({ ...draft, text: 'changed' }), fails(409, 'IDEMPOTENCY_CONFLICT'));
  await assert.rejects(x.publish({ ...draft, requestId: 'retry' }), fails(409, 'X_DUPLICATE_POST'));
  x.disconnect(owner);
  x.connect(grant);
  assert.deepEqual(await x.publish(draft), all[0]);
  for (const n of [2, 3]) await x.publish({ ...draft, requestId: 'next-' + n, text: 'new ' + n });
  const last = { ...draft, requestId: 'fourth', text: 'new 4' };
  await assert.rejects(x.publish(last), fails(429, 'X_RATE_LIMITED'));
  assert.equal(x.requests.length, 3);
  x.advance(600_000);
  assert.equal((await x.publish(last)).id, '4');
});

test('X social · no automatic repeats after ambiguous delivery, secrets never surface', async () => {
  for (const respond of [
    () => { throw new Error('private-detail ' + grant.accessToken); },
    () => new Response('private-detail', { status: 503 }),
    () => Response.json({ data: { id: 'not-an-id' } }),
  ]) {
    const x = setup(respond);
    x.connect(grant);
    for (let i = 0; i < 2; i++) await assert.rejects(x.publish(draft), fails(502, 'X_POST_UNCERTAIN'));
    await assert.rejects(x.publish({ ...draft, requestId: 'second' }), fails(409, 'X_DUPLICATE_POST'));
    await assert.rejects(x.mentions(owner), fails(502, 'X_SOCIAL_UPSTREAM_FAILED'));
    assert.equal(x.requests.length, 2);
  }
});

test('X social · upstream rejects are classified without leaking the body or revoking a replacement grant', async () => {
  for (const [status, code] of [[401, 'X_RECONNECT_REQUIRED'], [402, 'X_CREDITS_REQUIRED'], [403, 'X_API_FORBIDDEN'],
    [429, 'X_RATE_LIMITED'], [422, 'X_POST_REJECTED']]) {
    const x = setup(() => new Response('private-detail', { status }));
    x.connect(grant);
    await assert.rejects(x.publish(draft), fails(status, code));
    assert.equal(x.status(owner) === null, status === 401);
  }
  let complete;
  const x = setup(() => new Promise(resolve => { complete = resolve; }));
  x.connect(grant);
  const pending = x.mentions(owner);
  x.connect({ ...grant, xId: '880' });
  complete(new Response(null, { status: 401 }));
  await assert.rejects(pending, fails(401, 'X_RECONNECT_REQUIRED'));
  assert.equal(x.status(owner).xId, '880');
});
