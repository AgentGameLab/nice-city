import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';
import { loadWorldScene, loadWorldHead, diffSceneNodes } from '../../src/ugc/world-scene.js';

async function readSseUntil(streamBody, predicate, timeoutMs = 4000) {
  const reader = streamBody.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events = [];
  const deadline = Date.now() + timeoutMs;
  try {
    while (Date.now() < deadline) {
      const remaining = Math.max(50, deadline - Date.now());
      const chunk = await Promise.race([
        reader.read(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('SSE read timeout')), remaining)),
      ]);
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let sepIdx;
      while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + 2);
        const dataLines = block
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim());
        if (!dataLines.length) continue;
        try {
          const parsed = JSON.parse(dataLines.join('\n'));
          events.push(parsed);
          if (predicate(parsed, events)) return events;
        } catch {
          // ignore non-json comments/heartbeats
        }
      }
    }
    throw new Error(`Expected SSE event not received; got ${JSON.stringify(events.map((e) => e.type))}`);
  } finally {
    try { await reader.cancel(); } catch {}
  }
}

test('realtime live ux · public v4 agent commit propagates to head.json, live_pulse.json and incremental scene diff', async (t) => {
  const server = await createServer({
    publicMode: true,
    allowDemoLogin: true,
    betaAccessCodes: ['rt-beta'],
    privateBetaLock: false,
    ugcSnapshotPath: '',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const origin = 'http://127.0.0.1:' + server.address().port;
  const api = origin + '/api/v4';
  let cookie = '';

  async function post(p, body, expectedStatus = 200, extraHeaders = {}) {
    const res = await fetch(api + p, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json', ...extraHeaders },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    assert.equal(res.status, expectedStatus, `${p} -> ${res.status} ${JSON.stringify(data)}`);
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return data;
  }

  // 1. 记录初始公开快照与 ETag
  const headRes0 = await fetch(`${api}/public/world/polite-coast/head.json`);
  assert.equal(headRes0.status, 200);
  const headEtag0 = headRes0.headers.get('etag');
  const head0 = await headRes0.json();

  const pulseRes0 = await fetch(`${api}/public/world/polite-coast/live_pulse.json`);
  assert.equal(pulseRes0.status, 200);
  const pulseEtag0 = pulseRes0.headers.get('etag');
  assert.ok(headEtag0 && pulseEtag0);

  // 2. 人类登录 + 认领地块 + Device Flow 授权 Agent
  await post('/auth/demo-login', { userId: 'u_rt_human', displayName: 'RealtimeHuman' });
  await post('/consent/record', { worldSlug: 'polite-coast', consentVersion: 'v1.0-open-ugc' }, 201);
  const claimed = await post('/worlds/polite-coast/parcels/claim', { gx: 2, gz: 2 }, 201);
  const parcelId = claimed.parcel?.id || claimed.parcelId || 'p_2_2';

  const { deviceCode, userCode } = await post('/auth/device/code', {
    scopes: ['world:read', 'scene:commit', 'ticket:claim'],
    agentName: 'LiveBuilderBot',
  });
  await post('/auth/device/approve', {
    userCode,
    worldSlug: 'polite-coast',
    scopes: ['world:read', 'scene:commit', 'ticket:claim'],
  });
  const tokens = await post('/auth/device/token', { deviceCode });
  const agentHeaders = { authorization: `Bearer ${tokens.accessToken}` };

  // 3. 拉取基线场景
  const reqWithCookie = (url, opts) => fetch(origin + url, { ...opts, headers: { cookie } });
  const baseScene = await loadWorldScene({ slug: 'polite-coast', name: 'Nice City', publishedRev: head0.publishedRev }, true, reqWithCookie);

  // 4. Agent 提交 ops 新建节点
  const newNodeId = 'n_rt_lamp_01';
  const commitRes = await post(
    '/gai/v4/worlds/polite-coast/commits',
    {
      requestId: 'req_rt_live_001',
      summary: 'Place live coastal lamp',
      ops: [
        {
          op: 'add',
          node: {
            id: newNodeId,
            kind: 'lamp',
            name: 'Live Coastal Lamp',
            transform: { p: [40, 0, 40], r: [0, 0, 0], s: [1, 1, 1] },
            params: { height: 3.4 },
            meta: { parcelId },
          },
        },
      ],
    },
    200,
    agentHeaders,
  );
  assert.ok(commitRes.commitId);
  assert.ok(commitRes.publishedRev > head0.publishedRev);

  // 5. 验证 head.json & live_pulse.json 立即推进且 ETag 刷新、304 生效
  const head1 = await loadWorldHead('polite-coast', reqWithCookie);
  assert.equal(head1.publishedRev, commitRes.publishedRev);

  const headRes1 = await fetch(`${api}/public/world/polite-coast/head.json`, {
    headers: { 'if-none-match': headEtag0 },
  });
  assert.equal(headRes1.status, 200);
  const headEtag1 = headRes1.headers.get('etag');
  assert.notEqual(headEtag1, headEtag0);

  const pulseRes1 = await fetch(`${api}/public/world/polite-coast/live_pulse.json`, {
    headers: { 'if-none-match': pulseEtag0 },
  });
  assert.equal(pulseRes1.status, 200);
  const pulseEtag1 = pulseRes1.headers.get('etag');
  const pulse1 = await pulseRes1.json();
  assert.ok(Array.isArray(pulse1.recentBuilds));
  assert.ok(pulse1.recentBuilds.some((b) => b.commitId === commitRes.commitId));

  const pulseRes304 = await fetch(`${api}/public/world/polite-coast/live_pulse.json`, {
    headers: { 'if-none-match': pulseEtag1 },
  });
  assert.equal(pulseRes304.status, 304);

  // 6. 验证前端无刷新增量拉取与 diffSceneNodes 精准定位新增节点
  const nextScene = await loadWorldScene({ slug: 'polite-coast', name: 'Nice City', publishedRev: head1.publishedRev }, true, reqWithCookie);
  const diff = diffSceneNodes(baseScene, nextScene);
  assert.ok(diff.addedIds.includes(newNodeId), `expected ${newNodeId} in addedIds: ${JSON.stringify(diff.addedIds)}`);
});

test('realtime live ux · local collaboration SSE pushes scene ops and ticket/workzone updates immediately', async (t) => {
  const server = await createServer({
    publicMode: false,
    authDisabled: true,
    ugcSnapshotPath: '',
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const origin = 'http://127.0.0.1:' + server.address().port;

  // 1. 读取当前 sandbox rev
  const sceneRes = await fetch(`${origin}/api/scene?id=sandbox`);
  assert.equal(sceneRes.status, 200);
  const { rev: baseRev } = await sceneRes.json();

  // 2. 订阅 SSE /api/events
  const ac = new AbortController();
  t.after(() => ac.abort());
  const sseRes = await fetch(`${origin}/api/events?scene=sandbox`, { signal: ac.signal });
  assert.equal(sseRes.status, 200);
  assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);

  // 3. 触发一次 /api/ops + 一次 /api/wish，验证 SSE 即时推送 scene / ticket / workzone 事件
  const waitEvents = readSseUntil(
    sseRes.body,
    (_ev, all) => all.some((e) => e.type === 'scene' && e.sceneId === 'sandbox')
      && all.some((e) => e.type === 'ticket')
      && all.some((e) => e.type === 'workzone'),
    5000,
  );

  const tempNodeId = `n_${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
  const opsRes = await fetch(`${origin}/api/ops`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sceneId: 'sandbox',
      baseRev,
      label: 'realtime-test-add',
      source: 'desk',
      ops: [
        {
          op: 'add',
          node: {
            id: tempNodeId,
            kind: 'box',
            name: 'SSE Realtime Box',
            parent: null,
            params: {},
            transform: { p: [2, 0.5, 2], r: [0, 0, 0], s: [1, 1, 1] },
          },
        },
      ],
    }),
  });
  const opsBody = await opsRes.json();
  assert.equal(opsRes.status, 200, `ops failed: ${JSON.stringify(opsBody)}`);

  // 清理临时节点，避免污染 sandbox.json
  const cleanupRes = await fetch(`${origin}/api/ops`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sceneId: 'sandbox',
      baseRev: opsBody.rev,
      label: 'realtime-test-cleanup',
      source: 'desk',
      ops: [{ op: 'remove', id: tempNodeId }],
    }),
  });
  assert.equal(cleanupRes.status, 200);

  const wishRes = await fetch(`${origin}/api/tickets`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      sceneId: 'sandbox',
      say: '在广场旁放一盏路灯',
      hit: { point: [3, 0, 3], normal: [0, 1, 0] },
    }),
  });
  assert.ok(wishRes.status === 200 || wishRes.status === 201, `expected 200/201, got ${wishRes.status}`);

  const received = await waitEvents;
  const sceneEv = received.find((e) => e.type === 'scene' && e.sceneId === 'sandbox');
  assert.ok(sceneEv && sceneEv.rev > baseRev);
  assert.ok(received.some((e) => e.type === 'ticket'));
  assert.ok(received.some((e) => e.type === 'workzone'));
});

test('realtime live ux · diffSceneNodes classifies added, updated and removed nodes accurately', () => {
  const prev = {
    nodes: [
      { id: 'a', kind: 'box', transform: { p: [0, 0, 0] } },
      { id: 'b', kind: 'lamp', transform: { p: [1, 0, 0] } },
      { id: 'c', kind: 'arch', transform: { p: [2, 0, 0] } },
    ],
  };
  const next = {
    nodes: [
      { id: 'a', kind: 'box', transform: { p: [0, 0, 0] } },
      { id: 'b', kind: 'lamp', transform: { p: [5, 0, 0] } },
      { id: 'd', kind: 'vehicle', transform: { p: [3, 0, 0] } },
    ],
  };
  const diff = diffSceneNodes(prev, next);
  assert.deepEqual(diff.addedIds, ['d']);
  assert.deepEqual(diff.updatedIds, ['b']);
  assert.deepEqual(diff.removedIds, ['c']);
});
