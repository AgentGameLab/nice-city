import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import './isolate-state.mjs';
import { createServer } from '../server.mjs';
import { root, scenePath, stateDir } from '../lib/common.mjs';
import { readCatalog } from '../lib/solver.mjs';

const exec = promisify(execFile);
const sceneId = `cli-loop-${process.pid}`;
const file = scenePath(sceneId);
const cliFile = path.join(root, 'art-desk', 'server', 'cli.mjs');
const planFile = path.join(stateDir, 'plan.json');
const outFile = path.join(stateDir, '..', `${sceneId}-ops.json`);
const initial = { version: 1, id: sceneId, env: { ambient: 0.4, sun: { intensity: 1, color: '#ffffff' } },
  camera: { pos: [6, 4, 8], target: [0, 0.5, 0], fov: 45 }, nodes: [] };
const encode = (value) => `${JSON.stringify(value, null, 2)}\n`;
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKJ0AAAAASUVORK5CYII=', 'base64');
const telemetry = { width: 1, height: 1, meanLuma: 0.5 };
let server;
let base;

async function cli(...args) {
  const { stdout } = await exec(process.execPath, [cliFile, ...args], {
    cwd: root, env: { ...process.env, ART_DESK_URL: base }, timeout: 4000,
  });
  return JSON.parse(stdout);
}

async function api(endpoint, input) {
  const response = await fetch(`${base}${endpoint}`, input === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  const value = await response.json();
  assert.equal(response.status, 200, JSON.stringify(value));
  return value;
}

function closeServer() {
  return new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections();
  });
}

async function answerShot(invoke, contactSheet, { rev } = {}) {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/events`, { signal: controller.signal });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  const result = invoke();
  try {
    let buffer = '';
    // 收集执行期间的事件并给对应截图请求回传 PNG。
    for (;;) {
      const chunk = await Promise.race([reader.read(), result.then(() => null)]);
      assert.ok(chunk && !chunk.done, 'CLI 在收到截图回执前退出');
      buffer += decoder.decode(chunk.value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop();
      for (const frame of frames) {
        if (!frame.startsWith('data: ')) continue;
        const event = JSON.parse(frame.slice(6));
        events.push(event);
        if (event.type !== 'shot_request') continue;
        assert.deepEqual(event, { type: 'shot_request', requestId: event.requestId, sceneId, contactSheet });
        if (rev) assert.ok(events.some((item) => item.type === 'scene' && item.sceneId === sceneId && item.rev === rev));
        const saved = await api('/api/shot-result', { requestId: event.requestId, dataUrl: `data:image/png;base64,${png.toString('base64')}`, telemetry });
        assert.deepEqual(await fs.readFile(saved.file), png);
        assert.deepEqual(JSON.parse(await fs.readFile(saved.telemetryFile, 'utf8')), telemetry);
        return { result: await result, saved };
      }
    }
  } finally {
    controller.abort();
    await result.catch(() => {});
  }
}

before(async () => {
  server = await createServer();
  await fs.writeFile(file, encode(initial), { flag: 'wx' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) await closeServer();
  await fs.rm(file, { force: true });
  await fs.rm(outFile, { force: true });
  await fs.rm(stateDir, { recursive: true, force: true });
});

test('brief → solve --out → solve --commit --shot → rollback → undo / redo', async () => {
  const { id } = await api('/api/tickets', { sceneId, say: '摆一张桌子' });
  assert.equal((await cli('wait', '--timeout', '2')).id, id);
  const before = await cli('brief', id);
  assert.equal(before.ticket.status, 'claimed');
  assert.deepEqual(before.recentHistory, []);
  assert.deepEqual(before.sceneDigest, { nodeCount: 0, groups: [], env: initial.env, camera: initial.camera, terrain: [], heroNodes: [] });
  const { items } = await readCatalog();
  assert.equal(Object.values(before.catalogFacets).reduce((sum, count) => sum + count, 0), items.filter((item) => item.cat).length);
  const asset = 'kaykit-restaurant/table_round_A';
  await fs.writeFile(planFile, encode({
    seed: id, region: { shape: 'rect', center: [0, 0, 0], size: [8, 8], terrain: false }, group: { name: '咖啡桌' },
    items: [{ ref: '桌子', asset, role: 'hero' }], env: { ambient: 0.8, sun: { intensity: 2 } }, camera: { fov: 58 },
  }));
  await cli('solve', sceneId, planFile, '--out', outFile);
  assert.equal(await fs.readFile(file, 'utf8'), encode(initial));
  const exported = JSON.parse(await fs.readFile(outFile, 'utf8'));
  assert.deepEqual(exported.filter((op) => op.op === 'env'), [
    { op: 'env', path: 'ambient', value: 0.8 }, { op: 'env', path: 'sun.intensity', value: 2 },
    { op: 'env', path: 'camera.fov', value: 58 },
  ]);
  const { result: solved, saved } = await answerShot(() => cli('solve', sceneId, planFile, '--commit', '--ticket', id,
    '--reply', '已摆好', '--shot'), false, { rev: 1 });
  assert.equal(solved.placed, 1, JSON.stringify(solved.dropped));
  assert.equal(solved.rev, 1);
  assert.deepEqual(solved.shot, saved);
  const committed = await fs.readFile(file, 'utf8');
  const after = await cli('brief', id);
  assert.equal(after.ticket.status, 'done');
  assert.equal(after.ticket.reply, '已摆好');
  assert.equal(after.ticket.rev, 1);
  assert.deepEqual(after.sceneDigest.env, { ambient: 0.8, sun: { intensity: 2, color: '#ffffff' } });
  assert.deepEqual(after.sceneDigest.camera, { ...initial.camera, fov: 58 });
  assert.equal(after.sceneDigest.nodeCount, 2);
  const [group, hero] = exported.filter((op) => op.op === 'add').map((op) => op.node.id);
  assert.equal(after.sceneDigest.heroNodes[0].id, hero);
  assert.deepEqual(after.recentHistory, [{ rev: 1, summary: '摆一张桌子', ticketId: id, groupIds: [group], touchedNodeIds: [group, hero] }]);
  assert.equal(committed, encode(JSON.parse(committed)));
  await api('/api/ops', { sceneId, ops: [{ op: 'set', id: hero, path: 'name', value: '改名' }] });
  const revised = await fs.readFile(file, 'utf8');
  assert.deepEqual(await cli('rollback', sceneId, '--to-rev', '1'), { rev: 3, restoredRev: 1 });
  assert.equal(await fs.readFile(file, 'utf8'), committed);
  await api('/api/undo', { sceneId });
  assert.equal(await fs.readFile(file, 'utf8'), revised);
  await api('/api/redo', { sceneId });
  assert.equal(await fs.readFile(file, 'utf8'), committed);
  assert.deepEqual(await cli('rollback', sceneId, '--ticket', id), { rev: 6, restoredRev: 0 });
  assert.equal(await fs.readFile(file, 'utf8'), encode(initial));
  assert.deepEqual((await cli('brief', id)).recentHistory.map(({ rev }) => rev), [2, 3, 4, 5, 6]);
});

test('shot contact sheet writes named PNG and telemetry, then times out without a client', async () => {
  const { result, saved } = await answerShot(() => cli('shot', sceneId, '--name', 'contact', '--contact-sheet'), true);
  assert.deepEqual(result, saved);
  assert.equal(saved.file, path.join(stateDir, 'shots', 'contact.png'));
  assert.equal(saved.telemetryFile, path.join(stateDir, 'shots', 'contact.json'));
  const timeout = { ok: false, reason: 'no_client_timeout' };
  assert.deepEqual(await cli('shot', sceneId, '--timeout', '80'), timeout);
  const { rev } = await api(`/api/scene?id=${sceneId}`);
  await closeServer();
  assert.deepEqual(await cli('shot', sceneId, '--timeout', '80'), timeout);
  const solved = await cli('solve', sceneId, planFile, '--commit', '--shot');
  assert.equal(solved.rev, rev + 1);
  assert.deepEqual(solved.shot, timeout);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).camera.fov, 58);
});
