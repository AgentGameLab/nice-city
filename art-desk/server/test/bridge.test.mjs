import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import './isolate-state.mjs'; // 必须在 common.mjs 之前载入
import { createServer } from '../server.mjs';
import { root, scenePath, stateDir, ticketsDir } from '../lib/common.mjs';
import { heartbeat } from '../lib/tickets.mjs';

const original = await fs.readFile(scenePath('sandbox'), 'utf8');
let server; let base; let pollStatus;
async function request(url, options) { const response = await fetch(`${base}${url}`, options); return { status: response.status, body: await response.json() }; }
const post = (url, value) => request(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
const node = { id: 'n_box001', kind: 'box', name: '盒子', parent: null, transform: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] }, params: { texture: 'art-desk/assets/box.png' }, overrides: {} };
const sceneEvent = /"type":"scene","sceneId":"sandbox","rev":\d+}/;
async function readUntil(reader, pattern, ms = 1500) {
  const decoder = new TextDecoder();
  let text = '';
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
  try {
    while (!pattern.test(text)) {
      const result = await Promise.race([reader.read(), timeout]);
      if (!result || result.done) assert.fail(`未收到 SSE ${pattern}，已收到 ${JSON.stringify(text)}`);
      text += decoder.decode(result.value, { stream: true });
    }
    return text;
  } finally { clearTimeout(timer); }
}
async function reset() { await fs.writeFile(scenePath('sandbox'), original, 'utf8'); await fs.rm(stateDir, { recursive: true, force: true }); }
before(async () => {
  await reset();
  const schedule = globalThis.setInterval;
  const interval = mock.method(globalThis, 'setInterval', (poll, ms) => {
    pollStatus = poll;
    const timer = schedule(poll, ms);
    clearInterval(timer);
    return timer;
  });
  try { server = await createServer(); } finally { interval.mock.restore(); }
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { await new Promise((resolve) => server.close(resolve)); await reset(); });

test('add/set/remove/env 正向', async () => {
  let scene = await request('/api/scene?id=sandbox');
  assert.equal((await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops: [{ op: 'add', node }], label: '加盒子' })).status, 200);
  scene = await request('/api/scene?id=sandbox');
  assert.equal((await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops: [{ op: 'set', id: node.id, path: 'transform.p', value: [1, 0, 2] }, { op: 'env', path: 'sun.intensity', value: 2.4 }], label: '调整' })).status, 200);
  scene = await request('/api/scene?id=sandbox'); assert.deepEqual(scene.body.scene.nodes.find((n) => n.id === node.id).transform.p, [1, 0, 2]); assert.equal(scene.body.scene.env.sun.intensity, 2.4);
  assert.equal((await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops: [{ op: 'remove', id: node.id }], label: '删除' })).status, 200);
});
test('非法 op 整批拒绝且文件不变，revision 冲突 409', async () => {
  await reset(); const beforeText = await fs.readFile(scenePath('sandbox'), 'utf8'); const scene = await request('/api/scene?id=sandbox');
  const invalid = await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops: [{ op: 'env', path: 'sun.intensity', value: 3 }, { op: 'set', id: 'n_none00', path: 'name', value: 'x' }] });
  assert.equal(invalid.status, 400); assert.equal(invalid.body.index, 1); assert.equal(await fs.readFile(scenePath('sandbox'), 'utf8'), beforeText);
  assert.equal((await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev + 1, ops: [{ op: 'env', path: 'sun.intensity', value: 3 }] })).status, 409);
});
test('undo redo 往返后场景逐字节一致', async () => {
  await reset(); const beforeText = await fs.readFile(scenePath('sandbox'), 'utf8'); const scene = await request('/api/scene?id=sandbox'); await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops: [{ op: 'env', path: 'ambient', value: 0.9 }], label: '环境' }); await post('/api/undo', { sceneId: 'sandbox' }); await post('/api/redo', { sceneId: 'sandbox' }); await post('/api/undo', { sceneId: 'sandbox' }); assert.equal(await fs.readFile(scenePath('sandbox'), 'utf8'), beforeText);
});
test('删除组可逐字节撤销，undo / redo 各只写一次 history', async () => {
  await reset();
  const group = { ...node, id: 'n_group1', kind: 'group', params: {} };
  await post('/api/ops', { sceneId: 'sandbox', ops: [
    { op: 'add', node: group }, { op: 'add', node: { ...node, parent: group.id } },
    { op: 'add', node: { ...node, id: 'n_box002' } },
  ] });
  const beforeRemoval = await fs.readFile(scenePath('sandbox'), 'utf8');
  await post('/api/ops', { sceneId: 'sandbox', ops: [{ op: 'remove', id: group.id }] });
  const afterRemoval = await fs.readFile(scenePath('sandbox'), 'utf8');
  const rename = fs.rename;
  let writes = 0;
  const intercepted = mock.method(fs, 'rename', (from, to) => {
    if (to === path.join(stateDir, 'sandbox.history.json')) writes++;
    return rename(from, to);
  });
  try {
    assert.equal((await post('/api/undo', { sceneId: 'sandbox' })).status, 200);
    assert.equal(writes, 1);
    assert.equal(await fs.readFile(scenePath('sandbox'), 'utf8'), beforeRemoval);
    assert.equal((await post('/api/redo', { sceneId: 'sandbox' })).status, 200);
    assert.equal(writes, 2);
    assert.equal(await fs.readFile(scenePath('sandbox'), 'utf8'), afterRemoval);
  } finally { intercepted.mock.restore(); }
});
test('危险资产路径拒绝', async () => {
  await reset(); const scene = await request('/api/scene?id=sandbox'); for (const asset of ['art-desk/assets/../x.png', 'C:\\teardown-vault\\x.png', '/tmp/x.png']) { const bad = structuredClone(node); bad.params.texture = asset; const result = await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops: [{ op: 'add', node: bad }] }); assert.equal(result.status, 400); }
  const addAsset = (asset) => ({ op: 'add', node: { ...node, kind: 'asset', params: { asset } } });
  for (const asset of ['art-desk/assets/../x.gltf', 'teardown-vault/table', 'C:table', '/test/table', '\\test\\table', 'test\\table']) {
    const result = await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops: [addAsset(asset)] });
    assert.equal(result.status, 400, asset);
    assert.match(result.body.error, /资产路径无效: asset/);
  }
  let baseRev = scene.body.rev;
  for (const asset of ['kaykit-furniture/table_round_A', 'test/table', 'art-desk/assets/table.gltf']) {
    const result = await post('/api/ops', { sceneId: 'sandbox', baseRev, ops: [addAsset(asset), { op: 'remove', id: node.id }] });
    assert.equal(result.status, 200, asset);
    baseRev = result.body.rev;
  }
  for (const pathname of ['/.git/HEAD', '/.tmp/example', '/art-desk/.state/example', '/art-desk/server/server.mjs', '/.claude/example', '/art-desk/../README.md', '/art-desk/%2e%2e/README.md', '/art-desk/index.html']) {
    // node:http 保留原始路径，fetch 会先折叠 ..。
    const status = await new Promise((resolve, reject) => {
      http.get({ hostname: '127.0.0.1', port: server.address().port, path: pathname }, (response) => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    if (pathname.endsWith('/index.html')) assert.equal(status, 200);
    else assert.ok(status === 403 || status === 404, `${pathname}: ${status}`);
  }
});
test('手改坏场景返回行列，lastGood 可读', async () => {
  await reset(); const known = await request('/api/scene?id=sandbox'); await fs.writeFile(scenePath('sandbox'), '{\n  "bad":\n', 'utf8'); const bad = await request('/api/scene?id=sandbox'); assert.equal(bad.status, 422); assert.equal(typeof bad.body.line, 'number'); assert.equal((await request('/api/scene?id=sandbox&lastGood=1')).body.scene.id, known.body.scene.id);
});
test('cli wait 接单、done 落盘；心跳与 sessionAlive', async () => {
  await reset(); const ticket = await post('/api/tickets', { sceneId: 'sandbox', say: '调亮' }); const cli = path.join(root, 'art-desk', 'server', 'cli.mjs'); const output = await new Promise((resolve, reject) => { const child = spawn(process.execPath, [cli, 'wait', '--timeout', '2'], { cwd: root }); let text = ''; child.stdout.on('data', (chunk) => { text += chunk; }); child.on('error', reject); child.on('close', (code) => code === 0 ? resolve(text) : reject(new Error(`wait ${code}`))); }); const claimed = JSON.parse(output); assert.equal(claimed.id, ticket.body.id); assert.equal((await request('/api/tickets?sceneId=sandbox')).body.tickets[0].status, 'claimed'); const opsFile = path.join(root, 'art-desk', 'server', 'test', 'ops.tmp.json'); await fs.writeFile(opsFile, JSON.stringify([{ op: 'env', path: 'ambient', value: 0.7 }]), 'utf8'); const done = await new Promise((resolve) => { const child = spawn(process.execPath, [cli, 'done', ticket.body.id, '--ops', opsFile, '--reply', '已调亮'], { cwd: root }); child.on('close', resolve); }); await fs.unlink(opsFile); assert.equal(done, 0); assert.equal((await request('/api/tickets?sceneId=sandbox')).body.tickets[0].status, 'done'); await heartbeat(); const current = await request('/api/status'); assert.equal(current.body.sessionAlive, true); assert.equal(current.body.claimed, 0);
});

test('第一次改未设置的 overrides/params 可写入，撤销后逐字节还原', async () => {
  await reset(); const beforeText = await fs.readFile(scenePath('sandbox'), 'utf8'); const scene = await request('/api/scene?id=sandbox');
  const res = await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, label: '调灯', ops: [{ op: 'set', id: 'n_lamp01', path: 'overrides.tint', value: '#ffcc88' }, { op: 'set', id: 'n_lamp01', path: 'params.intensity', value: 30 }] });
  assert.equal(res.status, 200);
  const lamp = (await request('/api/scene?id=sandbox')).body.scene.nodes.find((n) => n.id === 'n_lamp01');
  assert.equal(lamp.overrides.tint, '#ffcc88'); assert.equal(lamp.params.intensity, 30);
  assert.equal((await post('/api/undo', { sceneId: 'sandbox' })).status, 200);
  assert.equal(await fs.readFile(scenePath('sandbox'), 'utf8'), beforeText);
  // 负控：transform 等必有字段仍不许凭空新建
  const bad = await post('/api/ops', { sceneId: 'sandbox', ops: [{ op: 'set', id: 'n_lamp01', path: 'transform.q', value: 1 }] });
  assert.equal(bad.status, 400);
});
test('PBR overrides round-trip with an unset inverse',async()=>{
  await reset();
  const before=await fs.readFile(scenePath('sandbox'),'utf8');
  const ops=[{op:'set',id:'n_lamp01',path:'overrides.pbrRecipe',value:'patinaBronze'}];
  assert.equal((await post('/api/ops',{sceneId:'sandbox',baseRev:0,ops})).status,200);
  const lines=(await fs.readFile(path.join(stateDir,'sandbox.journal.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(lines[0].inverse,[{op:'unset',id:'n_lamp01',path:'overrides.pbrRecipe'}]);
  assert.equal((await post('/api/undo',{sceneId:'sandbox'})).status,200);
  assert.equal(await fs.readFile(scenePath('sandbox'),'utf8'),before);
});
test('a local ticket is done on creation and wait cannot claim it',async()=>{
  await reset();
  const res=await post('/api/tickets',{sceneId:'sandbox',say:'下雨',local:true,reply:'已即时完成',rev:0});
  assert.equal(res.status,200);
  const {tickets}= (await request('/api/tickets?sceneId=sandbox')).body;
  assert.deepEqual(tickets.map(({id,status,local,rev})=>({id,status,local,rev})),[{id:res.body.id,status:'done',local:true,rev:0}]);
  const code=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[path.join(root,'art-desk/server/cli.mjs'),'wait','--timeout','1'],{cwd:root});
    child.on('error',reject);child.on('close',resolve);
  });
  assert.equal(code,3);
});
test('深层键（部件覆盖、env 新分组）第一次写入，撤销逐字节还原、重做一致', async () => {
  await reset(); const beforeText = await fs.readFile(scenePath('sandbox'), 'utf8'); const scene = await request('/api/scene?id=sandbox');
  const ops = [{ op: 'set', id: 'n_lamp01', path: 'overrides.parts.p3_glass.tint', value: '#ff0000' }, { op: 'env', path: 'bloom.strength', value: 0.5 }, { op: 'env', path: 'camera.dof.focus', value: 3 }];
  assert.equal((await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops })).status, 200);
  const afterText = await fs.readFile(scenePath('sandbox'), 'utf8');
  assert.equal((await post('/api/undo', { sceneId: 'sandbox' })).status, 200);
  assert.equal(await fs.readFile(scenePath('sandbox'), 'utf8'), beforeText);
  assert.equal((await post('/api/redo', { sceneId: 'sandbox' })).status, 200);
  assert.equal(await fs.readFile(scenePath('sandbox'), 'utf8'), afterText);
});
test('工单先来先处理', async () => {
  await reset(); const a = await post('/api/tickets', { sceneId: 'sandbox', say: '第一句' }); await new Promise((r) => setTimeout(r, 5)); await post('/api/tickets', { sceneId: 'sandbox', say: '第二句' });
  const { claimNext } = await import('../lib/tickets.mjs'); const first = await claimNext(); assert.equal(first.id, a.body.id);
});
test('会话经 CLI 落盘后，页面能收到 scene 推送', async () => {
  await reset(); const scene = await request('/api/scene?id=sandbox'); await post('/api/ops', { sceneId: 'sandbox', baseRev: scene.body.rev, ops: [{ op: 'env', path: 'ambient', value: 0.5 }] });
  const controller = new AbortController(); const response = await fetch(`${base}/api/events`, { signal: controller.signal }); const reader = response.body.getReader();
  try {
    await pollStatus(); // 让服务记下当前 rev
    const { submitOps } = await import('../lib/store.mjs');
    const { rev } = await submitOps({ sceneId: 'sandbox', ops: [{ op: 'env', path: 'ambient', value: 0.6 }], source: 'session' });
    assert.deepEqual(await post('/api/notify', {}), { status: 200, body: { ok: true } });
    const text = await readUntil(reader, sceneEvent);
    assert.ok(text.includes(`"type":"scene","sceneId":"sandbox","rev":${rev}}`), text);
  } finally { controller.abort(); }
});
test('stat 未变化时不重读 history、工单和心跳', async () => {
  await reset();
  await post('/api/tickets', { sceneId: 'sandbox', say: '缓存检查' });
  await post('/api/ops', { sceneId: 'sandbox', ops: [{ op: 'env', path: 'ambient', value: 0.5 }] });
  await heartbeat();
  let reads = 0;
  const readFile = fs.readFile;
  const read = mock.method(fs, 'readFile', (file, ...options) => {
    if (typeof file === 'string' && file.startsWith(stateDir + path.sep)) reads++;
    return readFile(file, ...options);
  });
  try {
    await post('/api/notify', {});
    assert.ok(reads >= 3);
    reads = 0;
    await post('/api/notify', {});
    assert.equal(reads, 0);
  } finally { read.mock.restore(); }
});
test('从未改过的场景（无 history 文件）第一次被会话落盘也会推送', async () => {
  await reset(); // 清掉 .state，模拟全新场景；服务内存里还留着上个测试的 rev
  const controller = new AbortController(); const response = await fetch(`${base}/api/events`, { signal: controller.signal }); const reader = response.body.getReader();
  try {
    await pollStatus(); // 让服务看到 history 不存在
    const { submitOps } = await import('../lib/store.mjs'); await submitOps({ sceneId: 'sandbox', ops: [{ op: 'env', path: 'ambient', value: 0.6 }], source: 'session' });
    await pollStatus();
    assert.match(await readUntil(reader, sceneEvent), /"type":"scene","sceneId":"sandbox","rev":1}/);
  } finally { controller.abort(); }
});
test('手改场景文件（改坏再修好）都会推 external scene 事件', async () => {
  await reset();
  const controller = new AbortController(); const response = await fetch(`${base}/api/events`, { signal: controller.signal }); const reader = response.body.getReader();
  try {
    await fs.writeFile(scenePath('sandbox'), original.replace('"version"', '"version" ,,'), 'utf8');
    await readUntil(reader, /"type":"scene","sceneId":"sandbox","rev":null,"external":true/);
    await fs.writeFile(scenePath('sandbox'), original, 'utf8');
    await readUntil(reader, /"type":"scene","sceneId":"sandbox","rev":0,"external":true/);
  } finally { controller.abort(); }
});
test('从底子新建场景：不覆盖已有、重名自动编号、未知底子 404', async () => {
  const made = []; try {
    const a = await post('/api/scenes', { from: 'plinth' }); assert.equal(a.status, 200); made.push(a.body.id);
    const b = await post('/api/scenes', { from: 'plinth' }); assert.equal(b.status, 200); made.push(b.body.id);
    assert.notEqual(a.body.id, b.body.id);
    const list = await request('/api/scenes'); assert.ok(list.body.bases.some((x) => x.id === 'tokyo')); assert.ok(made.every((id) => list.body.scenes.some((x) => x.id === id)));
    assert.equal((await request(`/api/scene?id=${b.body.id}`)).status, 200);
    assert.equal((await post('/api/scenes', { from: 'no-such-base' })).status, 404);
    assert.equal((await post('/api/scenes', { from: '../x' })).status, 400);
  } finally { for (const id of made) await fs.rm(scenePath(id), { force: true }); }
});
