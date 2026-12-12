import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { after, before, mock, test } from 'node:test';

const tempState = await fs.mkdtemp(path.join(os.tmpdir(), 'art-desk-collab-gai-'));
process.env.WISHDESK_DATA_DIR = tempState;
process.env.ART_DESK_STATE = path.join(tempState, '.state');
process.env.WISH_AUTH_DISABLED = '0';

const { scenePath } = await import('../lib/common.mjs');
const { hashSecret } = await import('../lib/auth.mjs');
const { createServer } = await import('../server.mjs');
const { getTicket, saveTicket, reapExpiredLeases } = await import('../lib/tickets.mjs');

// 仅测试内存生成的随机口令与 token，无任何静态密钥
const TEAM_KEY = `tk_${randomUUID()}`;
const AMENG_PASS = `pw_${randomUUID()}`;
const XIAOMENG_TOKEN = `ag_${randomUUID()}`;
const QIANXIA_TOKEN = `ag_${randomUUID()}`;

const authConfig = {
  sessionSecret: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''),
  teamKeyHash: hashSecret(TEAM_KEY, { algorithm: 'scrypt' }).replaceAll(':', '$'), // 验证 $ 分隔符兼容
  members: [
    {
      userId: 'ameng',
      name: 'A梦',
      color: '#f97316',
      defaultAgentId: 'xiaomeng',
      passwordHash: hashSecret(AMENG_PASS, { algorithm: 'sha256' }),
      agents: [{ agentId: 'xiaomeng', name: '小梦', tokenHash: hashSecret(XIAOMENG_TOKEN, { algorithm: 'sha256' }).replace(':', '$') }],
    },
    {
      userId: 'xiaotian',
      name: '小天',
      color: '#3b82f6',
      defaultAgentId: 'qianxia',
      agents: [{ agentId: 'qianxia', name: '千夏', tokenHash: hashSecret(QIANXIA_TOKEN, { algorithm: 'sha256' }) }],
    },
  ],
};

const createdScenes = [];
let server;
let base;

async function makeScene(nodes = []) {
  const id = `collab-${randomUUID().slice(0, 8)}`;
  const file = scenePath(id);
  const scene = { version: 1, id, env: { ambient: 0.4 }, camera: { pos: [5, 4, 6], target: [0, 0, 0], fov: 45 }, nodes };
  await fs.writeFile(file, `${JSON.stringify(scene, null, 2)}\n`, 'utf8');
  createdScenes.push(file);
  return id;
}

async function req(url, { method = 'GET', headers = {}, body, cookie } = {}) {
  const h = { ...headers };
  if (cookie) h.cookie = cookie;
  if (body !== undefined && !h['content-type']) h['content-type'] = 'application/json';
  const res = await fetch(`${base}${url}`, {
    method,
    headers: h,
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    signal: AbortSignal.timeout(5000),
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : (ct.includes('image/png') ? Buffer.from(await res.arrayBuffer()) : await res.text());
  return { status: res.status, headers: res.headers, body: data };
}

async function login(userId, creds = { teamKey: TEAM_KEY }) {
  const res = await req('/api/auth/login', { method: 'POST', body: { userId, ...creds } });
  assert.equal(res.status, 200, `login failed for ${userId}: ${JSON.stringify(res.body)}`);
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, 'missing set-cookie');
  return { cookie: setCookie.split(';')[0], setCookie, user: res.body.user };
}

before(async () => {
  const schedule = globalThis.setInterval;
  const interval = mock.method(globalThis, 'setInterval', (...args) => {
    const timer = schedule(...args);
    clearInterval(timer);
    return timer;
  });
  try {
    server = await createServer({ authConfig, authDisabled: false });
  } finally {
    interval.mock.restore();
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) {
    await new Promise((resolve, reject) => {
      server.close((e) => (e ? reject(e) : resolve()));
      server.closeAllConnections();
    });
  }
  await Promise.all([
    ...createdScenes.map((f) => fs.rm(f, { force: true })),
    fs.rm(tempState, { recursive: true, force: true }),
  ]);
});

test('登录门禁：未登录 401，teamKey/口令登录签发 HttpOnly Cookie，X-Forwarded-Proto 加 Secure，登出撤销', async () => {
  const sceneId = await makeScene();

  const meAnon = await req('/api/auth/me');
  assert.equal(meAnon.status, 200);
  assert.equal(meAnon.body.authenticated, false);
  assert.equal(meAnon.body.authMode, 'team_key');
  assert.equal(meAnon.body.feishuEnabled, false);
  assert.equal(meAnon.body.providers.teamKey, true);
  assert.equal(meAnon.body.members.length, 2);

  // 未登录访问受保护 API 返回 401
  assert.equal((await req(`/api/scene?id=${sceneId}`)).status, 401);
  assert.equal((await req('/api/tickets')).status, 401);

  // 错误 Key 返回 401
  assert.equal((await req('/api/auth/login', { method: 'POST', body: { userId: 'ameng', teamKey: 'wrong' } })).status, 401);

  // 正确 teamKey + HTTPS 代理头签发 Secure HttpOnly SameSite=Lax Cookie
  const httpsLogin = await req('/api/auth/login', {
    method: 'POST',
    headers: { 'x-forwarded-proto': 'https' },
    body: { userId: 'ameng', teamKey: TEAM_KEY },
  });
  assert.equal(httpsLogin.status, 200);
  const sc = httpsLogin.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/i);
  assert.match(sc, /SameSite=Lax/i);
  assert.match(sc, /Secure/i);
  const cookie = sc.split(';')[0];

  // 携带 Cookie 正常访问
  assert.equal((await req(`/api/scene?id=${sceneId}`, { cookie })).status, 200);
  const meAuth = await req('/api/auth/me', { cookie });
  assert.equal(meAuth.body.authenticated, true);
  assert.equal(meAuth.body.user.userId, 'ameng');

  // 成员独立口令登录同样支持
  const pwLogin = await login('ameng', { password: AMENG_PASS });
  assert.equal(pwLogin.user.userId, 'ameng');

  // 登出后原 Cookie 立刻失效
  assert.equal((await req('/api/auth/logout', { method: 'POST', cookie })).status, 200);
  assert.equal((await req(`/api/scene?id=${sceneId}`, { cookie })).status, 401);

  // 未配置飞书 OAuth 返回 501
  assert.equal((await req('/api/auth/feishu/login')).status, 501);
});

test('GAI 鉴权、server-side 视角过滤、Header 紧凑度、防越权与完整接单闭环', async () => {
  const sceneId = await makeScene();
  const ameng = await login('ameng');
  const xiaotian = await login('xiaotian');

  // 缺鉴权 401；用 qianxia 独立 token 冒充 xiaomeng 返回 403
  assert.equal((await req(`/api/gai/wishdesk/${sceneId}/state`)).status, 401);
  const spoof = await req(`/api/gai/wishdesk/${sceneId}/state`, {
    headers: { authorization: `Bearer ${QIANXIA_TOKEN}`, 'x-agent-id': 'xiaomeng' },
  });
  assert.equal(spoof.status, 403);
  assert.equal(spoof.body.success, false);
  assert.equal(spoof.body.error.code, 'FORBIDDEN');

  // 1x1 合法 PNG data URL
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  // A梦发单（默认 xiaomeng）、小天发单（默认 qianxia）、A梦 @千夏 跨人派单
  const tAmeng = await req('/api/tickets', {
    method: 'POST',
    cookie: ameng.cookie,
    body: { sceneId, say: '放一个红色木箱', clientSessionId: 'tab-ameng-1', shot: tinyPng, target: { hit: { point: [1, 0, 2], nodeId: null } } },
  });
  assert.equal(tAmeng.status, 200);
  assert.equal(tAmeng.body.targetAgentId, 'xiaomeng');

  const tXiaotian = await req('/api/tickets', {
    method: 'POST',
    cookie: xiaotian.cookie,
    body: { sceneId, say: '把环境调亮', clientSessionId: 'tab-xt-1' },
  });
  assert.equal(tXiaotian.body.targetAgentId, 'qianxia');

  const tCross = await req('/api/tickets', {
    method: 'POST',
    cookie: ameng.cookie,
    body: { sceneId, say: '@千夏 顺便加点暖光' },
  });
  assert.equal(tCross.body.targetAgentId, 'qianxia');

  // xiaomeng 拉取 state（用独立 token），Header 紧凑且只看到自己的工单
  const xmHeaders = { authorization: `Bearer ${XIAOMENG_TOKEN}`, 'x-agent-id': 'xiaomeng' };
  const stateXm = await req(`/api/gai/wishdesk/${sceneId}/state`, { headers: xmHeaders });
  assert.equal(stateXm.status, 200);
  assert.match(stateXm.headers.get('content-type'), /^text\/markdown/);
  assert.equal(stateXm.headers.get('x-schema-version'), '3');
  assert.equal(stateXm.headers.get('x-your-turn'), '1');
  assert.equal(stateXm.headers.get('x-can-submit'), '1');
  assert.equal(stateXm.headers.get('x-settled'), '0');
  assert.equal(stateXm.headers.get('x-pending-count'), '1');
  // 校验所有 X-* headers 紧凑（远小于 1KB）
  let xHeaderBytes = 0;
  for (const [k, v] of stateXm.headers.entries()) {
    if (k.startsWith('x-')) xHeaderBytes += k.length + v.length;
  }
  assert.ok(xHeaderBytes < 512, `X-* headers too large: ${xHeaderBytes}`);
  assert.ok(stateXm.body.includes(tAmeng.body.id));
  assert.ok(stateXm.body.includes(`/api/gai/wishdesk/${sceneId}/tickets/${tAmeng.body.id}/shot.png`));
  assert.ok(!stateXm.body.includes(tXiaotian.body.id), '不得泄露其他 Agent 的工单 ID');

  // qianxia 用 teamKey 也可接入，且看到 2 张指派给自己的工单
  const qxHeaders = { authorization: `Bearer ${TEAM_KEY}`, 'x-agent-id': 'qianxia' };
  const stateQx = await req(`/api/gai/wishdesk/${sceneId}/state`, { headers: qxHeaders });
  assert.equal(stateQx.status, 200);
  assert.equal(stateQx.headers.get('x-pending-count'), '2');

  // xiaomeng 试图抢 qianxia 的工单被拒 403
  const steal = await req(`/api/gai/wishdesk/${sceneId}/action`, {
    method: 'POST',
    headers: xmHeaders,
    body: { type: 'claim', payload: { ticketId: tXiaotian.body.id } },
  });
  assert.equal(steal.status, 403);

  // 下载工单截图（本人 Agent 200，他人 Agent 403）
  const shotOk = await req(`/api/gai/wishdesk/${sceneId}/tickets/${tAmeng.body.id}/shot.png`, { headers: xmHeaders });
  assert.equal(shotOk.status, 200);
  assert.ok(Buffer.isBuffer(shotOk.body) && shotOk.body.subarray(0, 4).equals(Buffer.from('89504e47', 'hex')));
  const shotDeny = await req(`/api/gai/wishdesk/${sceneId}/tickets/${tAmeng.body.id}/shot.png`, { headers: qxHeaders });
  assert.equal(shotDeny.status, 403);

  // catalog 只读端点
  const catRes = await req(`/api/gai/wishdesk/${sceneId}/catalog?q=table&limit=5`, { headers: xmHeaders });
  assert.equal(catRes.status, 200);
  assert.equal(catRes.body.success, true);
  assert.ok(Array.isArray(catRes.body.data.items));

  // 打开 GAI SSE /stream，验证头与事件流
  const sseCtrl = new AbortController();
  const streamRes = await fetch(`${base}/api/gai/wishdesk/${sceneId}/stream`, {
    headers: xmHeaders,
    signal: sseCtrl.signal,
  });
  assert.equal(streamRes.status, 200);
  assert.equal(streamRes.headers.get('cache-control'), 'no-cache, no-transform');
  assert.equal(streamRes.headers.get('x-accel-buffering'), 'no');
  const reader = streamRes.body.pipeThrough(new TextDecoderStream()).getReader();
  const firstChunk = await reader.read();
  assert.match(firstChunk.value, /event: state/);

  // claim -> progress -> apply_ops 完整闭环
  const claimed = await req(`/api/gai/wishdesk/${sceneId}/action`, {
    method: 'POST',
    headers: xmHeaders,
    body: { type: 'claim', payload: { ticketId: tAmeng.body.id } },
  });
  assert.equal(claimed.status, 200);
  assert.equal(claimed.body.data.ticket.status, 'claimed');
  assert.ok(claimed.body.data.ticket.leaseUntil);

  const prog = await req(`/api/gai/wishdesk/${sceneId}/action`, {
    method: 'POST',
    headers: xmHeaders,
    body: { type: 'progress', payload: { ticketId: tAmeng.body.id, text: '正在检索箱子零件' } },
  });
  assert.equal(prog.status, 200);
  assert.equal(prog.body.data.ticket.progressText, '正在检索箱子零件');

  const applied = await req(`/api/gai/wishdesk/${sceneId}/action`, {
    method: 'POST',
    headers: xmHeaders,
    body: {
      type: 'apply_ops',
      payload: {
        ticketId: tAmeng.body.id,
        reply: '已放置红色木箱',
        ops: [{ op: 'add', node: { id: 'n_crate1', kind: 'box', name: '红木箱', parent: null, transform: { p: [1, 0, 2], r: [0, 0, 0], s: [1, 1, 1] }, params: { color: '#cc3333' }, overrides: {} } }],
      },
    },
  });
  assert.equal(applied.status, 200);
  assert.equal(applied.body.success, true);
  assert.equal(applied.body.data.rev, 1);

  // 完成后 state 变为 settled
  const afterState = await req(`/api/gai/wishdesk/${sceneId}/state`, { headers: xmHeaders });
  assert.equal(afterState.headers.get('x-your-turn'), '0');
  assert.equal(afterState.headers.get('x-settled'), '1');

  sseCtrl.abort();

  // 租约过期自动释放回 queued
  const qxClaim = await req(`/api/gai/wishdesk/${sceneId}/action`, {
    method: 'POST',
    headers: qxHeaders,
    body: { type: 'claim', payload: { ticketId: tXiaotian.body.id } },
  });
  assert.equal(qxClaim.status, 200);
  const stored = await getTicket(tXiaotian.body.id);
  stored.leaseUntil = new Date(Date.now() - 5000).toISOString();
  await saveTicket(stored);
  const released = await reapExpiredLeases();
  assert.ok(released.some((t) => t.id === tXiaotian.body.id && t.status === 'queued'));
});

test('GAI /stream 按场景统计在线订阅并实时广播场景变更', async () => {
  const sceneId = await makeScene();
  const { cookie } = await login('ameng');
  const headers = { authorization: `Bearer ${XIAOMENG_TOKEN}`, 'x-agent-id': 'xiaomeng' };
  const lifetime = new AbortController();
  const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(5000)]);
  const findAgent = (agents) => agents.find((a) => a.agentId === 'xiaomeng');
  const assertStatus = async (scenes, online = true) => {
    const status = await req('/api/status', { cookie });
    assert.equal(status.status, 200);
    const agent = findAgent(status.body.agents);
    assert.equal(agent.online, online);
    assert.deepEqual(agent.scenes, scenes);
  };

  async function openStream(id) {
    const controller = new AbortController();
    const response = await fetch(`${base}/api/gai/wishdesk/${id}/stream`, {
      headers,
      signal: AbortSignal.any([controller.signal, signal]),
    });
    assert.equal(response.status, 200);
    // Keep each SSE response reachable until the client explicitly leaves.
    return {response,abort(){controller.abort();}};
  }

  try {
    // 前一项测试有普通请求活动，先让其 TTL 到期。
    const now = Date.now();
    const clock = mock.method(Date, 'now', () => now + 46_000);
    try {
      await assertStatus([], false);
    } finally {
      clock.mock.restore();
    }

    const events = await fetch(`${base}/api/events`, { headers: { cookie }, signal });
    assert.equal(events.status, 200);
    const reader = events.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    async function nextAgentStatus() {
      while (true) {
        const end = buffer.indexOf('\n\n');
        if (end >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (frame.startsWith('data: ')) {
            const event = JSON.parse(frame.slice(6));
            if (event.type === 'agent_status') return findAgent(event.agents);
          }
        } else {
          const { value, done } = await reader.read();
          assert.equal(done, false, 'expected agent_status event');
          buffer += value;
        }
      }
    }

    const first = await openStream(sceneId);
    assert.deepEqual((await nextAgentStatus()).scenes, [sceneId]);
    const duplicate = await openStream(sceneId);
    const global = await openStream('*');
    assert.deepEqual((await nextAgentStatus()).scenes, ['*', sceneId]);
    await assertStatus(['*', sceneId]);

    first.abort();
    global.abort();
    assert.deepEqual((await nextAgentStatus()).scenes, [sceneId]);
    await assertStatus([sceneId]);

    duplicate.abort();
    const offline = await nextAgentStatus();
    assert.equal(offline.online, false);
    assert.deepEqual(offline.scenes, []);
    await assertStatus([], false);

    assert.equal((await req(`/api/gai/wishdesk/${sceneId}/state`, { headers })).status, 200);
    assert.deepEqual((await nextAgentStatus()).scenes, [sceneId]);
    await assertStatus([sceneId]);

    const later = Date.now() + 46_000;
    const expiryClock = mock.method(Date, 'now', () => later);
    try {
      await assertStatus([], false);
    } finally {
      expiryClock.mock.restore();
    }
  } finally {
    lifetime.abort();
  }
});

test('GET /api/status 禁止浏览器缓存', async () => {
  const { cookie } = await login('ameng');
  const response = await req('/api/status', { cookie });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('白名单静态 HTML、JS、CSS 要求浏览器重新验证缓存', async () => {
  for (const file of ['/', '/art-desk/src/desk.js', '/art-desk/desk.css']) {
    const response = await req(file);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('cache-control'), 'no-cache', file);
  }
});

test('Write Set 乐观合并（不同节点零 409、terrain.pads 追加合并、真冲突结构化 409）与 Per-User Undo', async () => {
  const boxA = { id: 'n_boxa01', kind: 'box', name: '箱子A', parent: null, transform: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] }, params: {}, overrides: {} };
  const boxB = { id: 'n_boxb01', kind: 'box', name: '箱子B', parent: null, transform: { p: [4, 0, 0], r: [0, 0, 0], s: [1, 1, 1] }, params: {}, overrides: {} };
  const terrain = { id: 'n_terr01', kind: 'terrain', name: '地形', parent: null, transform: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] }, params: { size: 120, pads: [[0, 0, 4, 2, 1]] }, overrides: {} };
  const sceneId = await makeScene([boxA, boxB, terrain]);
  const ameng = await login('ameng');
  const xiaotian = await login('xiaotian');

  // 两人基于 baseRev=0 并发改不同物体 -> 自动 rebase，零 409
  const r1 = await req('/api/ops', {
    method: 'POST',
    cookie: ameng.cookie,
    body: { sceneId, baseRev: 0, label: 'A梦移动A', ops: [{ op: 'set', id: 'n_boxa01', path: 'transform.p', value: [1, 0, 0] }] },
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.rev, 1);

  const r2 = await req('/api/ops', {
    method: 'POST',
    cookie: xiaotian.cookie,
    body: { sceneId, baseRev: 0, label: '小天移动B', ops: [{ op: 'set', id: 'n_boxb01', path: 'transform.p', value: [5, 0, 0] }] },
  });
  assert.equal(r2.status, 200);
  assert.equal(r2.body.rev, 2);
  assert.equal(r2.body.rebased, true);

  // 两人基于 baseRev=2 并发向 terrain.pads 追加不同地基 -> 自动合并
  const p1 = await req('/api/ops', {
    method: 'POST',
    cookie: ameng.cookie,
    body: { sceneId, baseRev: 2, label: 'A梦压地基', ops: [{ op: 'set', id: 'n_terr01', path: 'params.pads', value: [[0, 0, 4, 2, 1], [10, 10, 4, 2, 2]] }] },
  });
  assert.equal(p1.status, 200);

  const p2 = await req('/api/ops', {
    method: 'POST',
    cookie: xiaotian.cookie,
    body: { sceneId, baseRev: 2, label: '小天压地基', ops: [{ op: 'set', id: 'n_terr01', path: 'params.pads', value: [[0, 0, 4, 2, 1], [-10, -10, 4, 2, 3]] }] },
  });
  assert.equal(p2.status, 200);
  assert.equal(p2.body.rebased, true);
  const afterPads = (await req(`/api/scene?id=${sceneId}`, { cookie: ameng.cookie })).body.scene.nodes.find((n) => n.id === 'n_terr01').params.pads;
  assert.equal(afterPads.length, 3);

  // 真正冲突：小天基于旧 rev=1 改箱子A 的同一属性 transform.p -> 结构化 409
  const c1 = await req('/api/ops', {
    method: 'POST',
    cookie: ameng.cookie,
    body: { sceneId, baseRev: p2.body.rev, label: 'A梦再移A', ops: [{ op: 'set', id: 'n_boxa01', path: 'transform.p', value: [2, 0, 0] }] },
  });
  assert.equal(c1.status, 200);

  const conflict = await req('/api/ops', {
    method: 'POST',
    cookie: xiaotian.cookie,
    body: { sceneId, baseRev: p2.body.rev, label: '小天抢移A', ops: [{ op: 'set', id: 'n_boxa01', path: 'transform.p', value: [9, 0, 0] }] },
  });
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.body.conflictNodes, ['n_boxa01']);
  assert.equal(conflict.body.byAuthor[0].authorId, 'ameng');

  // Per-User Undo：小天再改箱子B，然后 A梦撤销 -> 只撤 A梦的箱子A（回到 [1,0,0]），不动小天的箱子B
  const xtMoveB = await req('/api/ops', {
    method: 'POST',
    cookie: xiaotian.cookie,
    body: { sceneId, label: '小天移B2', ops: [{ op: 'set', id: 'n_boxb01', path: 'transform.p', value: [6, 0, 0] }] },
  });
  assert.equal(xtMoveB.status, 200);

  const undoAmeng = await req('/api/undo', { method: 'POST', cookie: ameng.cookie, body: { sceneId } });
  assert.equal(undoAmeng.status, 200);
  assert.equal(undoAmeng.body.undone, c1.body.rev);
  const sAfterUndo = (await req(`/api/scene?id=${sceneId}`, { cookie: ameng.cookie })).body.scene;
  assert.deepEqual(sAfterUndo.nodes.find((n) => n.id === 'n_boxa01').transform.p, [1, 0, 0]);
  assert.deepEqual(sAfterUndo.nodes.find((n) => n.id === 'n_boxb01').transform.p, [6, 0, 0]);

  // 交叉 Undo：小天改了箱子A，A梦再撤自己之前改箱子A 的提交 -> 先返回 needsConfirm，force:true 才执行
  const xtTouchA = await req('/api/ops', {
    method: 'POST',
    cookie: xiaotian.cookie,
    body: { sceneId, label: '小天改A', ops: [{ op: 'set', id: 'n_boxa01', path: 'transform.p', value: [8, 0, 0] }] },
  });
  assert.equal(xtTouchA.status, 200);

  // 先让 A梦撤销他更早的 A梦压地基（不受箱子A影响），再撤 A梦移动A（被小天改过箱子A）
  const undoPad = await req('/api/undo', { method: 'POST', cookie: ameng.cookie, body: { sceneId } });
  // 压地基期间小天也改过 n_terr01，所以同样应触发 needsConfirm!
  assert.equal(undoPad.status, 200);
  assert.equal(undoPad.body.needsConfirm, true);
  assert.ok(undoPad.body.touchedBy.some((t) => t.authorId === 'xiaotian'));

  const forced = await req('/api/undo', { method: 'POST', cookie: ameng.cookie, body: { sceneId, force: true } });
  assert.equal(forced.status, 200);
  assert.equal(forced.body.undone, p1.body.rev);
});

test('Presence 上报广播、在线灯与定向 shot-request', async () => {
  const sceneId = await makeScene();
  const ameng = await login('ameng');

  const pRes = await req('/api/presence', {
    method: 'POST',
    cookie: ameng.cookie,
    body: {
      sceneId,
      clientSessionId: 'tab-ameng-presence',
      selectedNodeIds: ['n_box01'],
      draggingNodeId: 'n_box01',
      camera: { pos: [1, 2, 3], target: [0, 0, 0], fov: 45 },
    },
  });
  assert.equal(pRes.status, 200);

  const snap = await req(`/api/presence?sceneId=${sceneId}`, { cookie: ameng.cookie });
  assert.equal(snap.status, 200);
  assert.equal(snap.body.users.length, 1);
  assert.equal(snap.body.users[0].userId, 'ameng');
  assert.equal(snap.body.users[0].draggingNodeId, 'n_box01');
  assert.ok(Array.isArray(snap.body.agents) && snap.body.agents.length >= 2);

  // 定向 shot-request 只带发单人 clientSessionId
  const ticket = await req('/api/tickets', {
    method: 'POST',
    cookie: ameng.cookie,
    body: { sceneId, say: '截图测试', clientSessionId: 'tab-ameng-only' },
  });
  const sseCtrl = new AbortController();
  const evRes = await fetch(`${base}/api/events?sceneId=${sceneId}&clientSessionId=tab-ameng-only`, {
    headers: { cookie: ameng.cookie },
    signal: sseCtrl.signal,
  });
  const reader = evRes.body.pipeThrough(new TextDecoderStream()).getReader();
  await reader.read(); // : connected

  const shotPromise = req('/api/shot-request', {
    method: 'POST',
    cookie: ameng.cookie,
    body: { sceneId, ticketId: ticket.body.id, timeout: 400 },
  });
  let received = '';
  for (let i = 0; i < 5 && !received.includes('shot_request'); i++) {
    const chunk = await reader.read();
    received += chunk.value || '';
  }
  assert.match(received, /"targetClientSessionId":"tab-ameng-only"/);
  sseCtrl.abort();
  await shotPromise;
});

test('独立数据目录 WISHDESK_DATA_DIR 冷启动自动初始化 sandbox 等内置场景', async () => {
  const ameng = await login('ameng');
  const seededFiles = await fs.readdir(path.join(tempState, 'scenes'));
  assert.ok(seededFiles.includes('sandbox.json'), `expected sandbox.json in ${seededFiles}`);
  assert.ok(seededFiles.includes('open-world.json'), `expected open-world.json in ${seededFiles}`);
  const ow = await req('/api/scene?id=open-world', { cookie: ameng.cookie });
  assert.equal(ow.status, 200);
  assert.equal(ow.body.scene.id, 'open-world');
});

test('GET /api/auth/agent-connect：未登录 401，登录后读取 WISHDESK_TEAM_KEY_FILE 返回 teamKey 且带 no-store', async () => {
  const keyFile = path.join(tempState, 'team-key-test.txt');
  await fs.writeFile(keyFile, `${TEAM_KEY}\n`, 'utf8');
  const prevFile = process.env.WISHDESK_TEAM_KEY_FILE;
  process.env.WISHDESK_TEAM_KEY_FILE = keyFile;
  try {
    // 未登录必须 401
    const anon = await req('/api/auth/agent-connect');
    assert.equal(anon.status, 401);

    // 登录后返回 teamKey 且禁止缓存
    const ameng = await login('ameng');
    const authed = await req('/api/auth/agent-connect', { cookie: ameng.cookie });
    assert.equal(authed.status, 200);
    assert.deepEqual(authed.body, { ok: true, teamKey: TEAM_KEY });
    const cc = authed.headers.get('cache-control') || '';
    assert.match(cc, /no-store/i);
    assert.match(cc, /private/i);
  } finally {
    if (prevFile === undefined) delete process.env.WISHDESK_TEAM_KEY_FILE;
    else process.env.WISHDESK_TEAM_KEY_FILE = prevFile;
    await fs.rm(keyFile, { force: true });
  }
});
