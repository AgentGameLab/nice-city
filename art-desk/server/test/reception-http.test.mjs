import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Independent processes. The parent only exercises public HTTP and never
// constructs a store, reads the database or waits for a graceful checkpoint.
async function start(t, snapshot, now) {
  const child = spawn(process.execPath, ['--input-type=module', '--eval', `
    import { createServer } from '${new URL('../server.mjs', import.meta.url).href}';
    const server = await createServer({ publicMode: true, allowDemoLogin: true, privateBetaLock: false,
      xOAuth: { clientId: '' }, vaultSink: {}, walCheckpointIdleMs: 0, walCheckpointOps: 10000,
      ugcSnapshotPath: process.argv[1], now: () => Number(process.argv[2]) });
    server.listen(0, '127.0.0.1', () => process.send(server.address().port));
  `, snapshot, String(now)], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  const kill = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, 'exit');
    child.kill('SIGKILL');
    await done;
  };
  t.after(kill);
  const [port] = await once(child, 'message', { signal: AbortSignal.timeout(10000) });
  const url = 'http://127.0.0.1:' + port;
  async function call(route, token, data, status = 200, method = data ? 'POST' : 'GET') {
    const response = await fetch(url + route, {
      method, body: JSON.stringify(data), signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', ...(token ? {authorization: 'Bearer ' + token} : {}),
        ...(data?.requestId ? {'idempotency-key': data.requestId} : {}) },
    });
    const body = await response.json();
    assert.equal(response.status, status, route + ' ' + body.error?.code);
    if (route.endsWith('reception')) assert.match(response.headers.get('cache-control'), /no-store/);
    return body;
  }
  return { call, kill };
}

test('A01/A03/B01/E01 · two public clients, exact current facts after hard stop, WAL replay and receipt expiry', async t => {
  const snapshot = path.join(mkdtempSync(path.join(os.tmpdir(), 'reception-http-')), 'state.json');
  const now = Date.parse('2026-05-04T04:00:00Z');
  const { call, kill } = await start(t, snapshot, now);
  const slug = 'harbor', v4 = '/api/v4/worlds/' + slug, v5 = '/gai/v5/worlds/' + slug;
  const login = async userId => (await call('/api/v4/auth/demo-login', null, {userId})).token;
  const owner = await login('operator'), first = await login('first-visitor'), second = await login('second-visitor');
  await call('/api/v4/worlds', owner, { slug, mode:'open' }, 201);
  const machine = {initial:'a', states:[
    {id:'a',on:{sun:'b'}}, {id:'b',on:{plant:'c'}}, {id:'c',on:{rain:'a'}},
  ]};
  const ops = ['solo','relay'].map(id => ({op:'add',node:{
    id,kind:'box',transform:{p:[6,15,6]},meta:{workId:id,machine},
  }}));
  await call('/api/v4/gai/v4/worlds/' + slug + '/commits', owner, {requestId:'publish',ops});
  let serial = 0;
  async function step(nodeId, token) {
    const [menu] = (await call(v5 + '/machines?nodeId=' + nodeId)).items;
    const request = {requestId:'step-' + ++serial,kind:'world.interact',
      args:{nodeId,event:menu.actions[0]},expected:menu.expected};
    const result = await call(v5 + '/act', token, request);
    assert.deepEqual(await call(v5 + '/act', token, request), result);
    return request;
  }
  const pathSolo = v4 + '/works/solo/reception';
  await call(v4 + '/reputation', null, undefined, 401);
  await call(pathSolo, first, {countsVisibility:'owner'}, 403);
  await call(pathSolo, owner, {countsVisibility:'bad'}, 422);
  await call(v4 + '/likes/solo', first, {}, 200, 'PUT');
  for (let i = 0; i < 3; i++) await step('solo',first);
  const before = await call(pathSolo, owner);
  assert.deepEqual([before.interactions,before.touched,before.players,before.returners,before.likes], [3,1,1,0,1]);
  assert.equal((await call(v4 + '/reputation', owner)).reach, 1);
  await step('relay', first);
  const last = await step('relay', second);
  const relay = await call(v4 + '/works/relay/reception', owner);
  assert.deepEqual([relay.touched,relay.players], [2,2]);
  assert.doesNotMatch(JSON.stringify([before,relay]), /visitor|sessions|"honor"/);
  const publicView = await call(pathSolo);
  assert.equal(publicView.players, null);
  assert.equal(publicView.interactions, undefined);
  assert.equal((await call(pathSolo, owner, { countsVisibility:'owner' })).viewerId, 'operator');
  assert.equal((await call(pathSolo, first)).likes, null);
  assert.equal((await call(v4 + '/likes/solo', first)).likes, null);
  await call(pathSolo + '/visitors', owner, undefined, 404);
  await call(pathSolo, owner, { countsVisibility:'public' });
  assert.equal((await call(v4 + '/discovery')).new.length, 1);
  assert.ok(existsSync(snapshot + '.wal'));
  await kill();
  const restarted = await start(t, snapshot, now + 25*3_600_000);
  assert.deepEqual(await restarted.call(pathSolo, owner), before);
  assert.deepEqual(await restarted.call(v4 + '/works/relay/reception', owner), relay);
  await restarted.call(v5 + '/act', second, last, 409);
  assert.deepEqual(await restarted.call(v4 + '/works/relay/reception', owner), relay);
});
