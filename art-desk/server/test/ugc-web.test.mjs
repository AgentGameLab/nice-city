import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';
import { createUgcStore } from '../lib/ugc-store.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadWorldScene } from '../../src/ugc/world-scene.js';
import { getLang, setLang, t as translate } from '../../src/ugc/i18n.js';
import { mountPlotHud, plotXIntent } from '../../src/ugc/plot-hud.js';

test('web v4 · public cache, beta, authenticated scene, consent and device scope', async (t) => {
  const server = await createServer({ publicMode: true, allowDemoLogin: true,
    betaAccessCodes: ['sample-beta'], privateBetaLock: true, ugcSnapshotPath: '' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const root = origin + '/api/v4';
  let cookie = '';
  async function post(path, body, status = 200, headers = {}) {
    const res = await fetch(root + path, { method: 'POST',
      headers: { cookie, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const data = await res.json();
    assert.equal(res.status, status, path + ' ' + data.error?.code);
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    return data;
  }

  for (const file of ['head.json', 'live_pulse.json']) {
    const url = root + '/public/world/polite-coast/' + file;
    const head = await fetch(url, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.ok(head.headers.get('etag'));
    assert.equal(await head.text(), '');
    assert.equal((await fetch(url, { headers: { 'if-none-match': head.headers.get('etag') } })).status, 304);
  }
  const publishedScene = await (await fetch(origin + '/art-desk/scenes/polite-coast.json')).json();
  const pibloNodes = publishedScene.nodes.filter(node => ['xiaomeng', 'ashuang', 'ameng_codex'].includes(node.meta?.attribution?.agentId));
  assert.ok(pibloNodes.length > 0);
  for (const node of pibloNodes) {
    assert.equal(node.meta.attribution.agentName, 'Piblo');
    assert.equal(node.meta.attribution.ownerName, 'AgentGameLab');
    assert.deepEqual(node.meta.attribution.agentNameI18n, { en: 'Piblo', 'zh-CN': 'Piblo', ja: 'Piblo' });
    assert.doesNotMatch(JSON.stringify(node.meta), /Dreamy|小梦|阿双|阿梦|Twiny|Momo|A梦/);
  }
  await post('/public/waitlist', { feature: 'privateStudio', email: 'guest@example.org', xHandle: '@guest' }, 202);
  await post('/auth/demo-login', { userId: 'u_web', displayName: 'Web' });
  const mineUrl = root + '/worlds/polite-coast/parcels/mine';
  assert.equal((await fetch(mineUrl)).status, 401);
  const claimed = await post('/worlds/polite-coast/parcels/claim', { gx: 7, gz: -6 }, 201);
  const mine = await fetch(mineUrl, { headers: { cookie } });
  assert.equal(mine.status, 200);
  assert.match(mine.headers.get('cache-control'), /no-store, private/);
  assert.deepEqual((await mine.json()).parcelIds, [claimed.parcel.id]);
  await post('/worlds', { slug: 'my-studio', mode: 'private' }, 403);
  const beta = { 'x-beta-code': 'sample-beta' };
  await post('/beta/verify', {}, 200, beta);
  const { world } = await post('/worlds', { slug: 'my-studio', mode: 'private' }, 201, beta);
  const worldSlug = world.slug;
  await post('/worlds/my-studio/parcels/claim', { gx: 1e30, gz: 0 }, 422);
  await post('/worlds/my-studio/parcels/claim', { gx: 1, gz: 0 }, 201);
  const { work } = await post('/worlds/polite-coast/works/w_sunset_ramen/remix', { targetWorldSlug: worldSlug }, 201, beta);
  const scene = await loadWorldScene(world, true, (url, opts) => {
    assert.doesNotMatch(url, /public\/world|scenes\/my-studio/);
    return fetch(origin + url, { ...opts, headers: { cookie } });
  });
  assert.ok(scene.nodes.some(node => node.meta?.workId === work.id));
  const comments = '/worlds/my-studio/works/' + work.id + '/comments';
  const roof = scene.nodes.find(node => node.meta?.workId === work.id);
  const proposedDiff = { ops: [{ op: 'patch', id: roof.id, patch: { name: 'Studio roof' } }] };
  await post(comments, { kind: 'collab_request', body: 'Change roof', proposedDiff }, 201);
  const thread = await (await fetch(root + comments + '?all=1', { headers: { cookie } })).json();
  assert.equal(thread.items[0].canApprove, true);
  await post('/worlds/my-studio/comments/' + thread.items[0].id + '/approve', { decision: 'approved' });
  const consent = await post('/consent/record', { worldSlug, consentVersion: 'v1.0-open-ugc' }, 201);
  const status = await (await fetch(root + '/consent/status?worldSlug=my-studio', { headers: { cookie } })).json();
  assert.equal(status.latest.consentRecordId, consent.consentRecordId);
  const { deviceCode, userCode } = await post('/auth/device/code', { scopes: ['world:read'] });
  await post('/auth/device/approve', { userCode, worldSlug, scopes: ['scene:commit'] }, 422);
  const grant = await post('/auth/device/approve', { userCode, worldSlug });
  const tokens = await post('/auth/device/token', { deviceCode });
  const headers = { authorization: 'Bearer ' + tokens.accessToken };
  const state = slug => fetch(root + '/gai/v4/worlds/' + slug + '/state?format=json', { headers });
  assert.equal((await state(worldSlug)).status, 200);
  assert.equal((await state('polite-coast')).status, 403);
  const me = async () => (await fetch(root + '/auth/me', { headers: { cookie } })).json();
  assert.equal((await me()).grants[0].grantId, grant.grantId);
  const base = root + '/gai/v4/worlds/my-studio/';
  for (const endpoint of ['skill.md', 'inbox']) {
    const result = await fetch(base + endpoint, { headers });
    assert.equal(result.status, 200);
    assert.match(result.headers.get('cache-control'), /no-store/);
    if (endpoint === 'skill.md') assert.doesNotMatch(await result.text(), /@PibloAGL|x\.com\/intent\/tweet/);
  }
  const stream = await fetch(base + 'events', { headers, signal: AbortSignal.timeout(3000) });
  assert.equal(stream.headers.get('x-accel-buffering'), 'no');
  const reader = stream.body.getReader();
  let message = '';
  while (!message.includes('event: state')) {
    const { done, value } = await reader.read();
    assert.equal(done, false);
    message += new TextDecoder().decode(value);
  }
  await reader.cancel();
  const denied = await fetch(root + '/worlds/my-studio/parcels/claim', { method: 'POST', headers, body: '{"gx":5,"gz":4}' });
  assert.equal((await denied.json()).error.code, 'INSUFFICIENT_SCOPE');
  await post('/auth/grants/' + grant.grantId + '/revoke', {});
  assert.deepEqual((await me()).grants, []);
  assert.equal((await state(worldSlug)).status, 401);
});

test('work and parcel X intents preserve the deep link and never include hashtags, even from build credits', (t) => {
  const previousLang = getLang();
  t.after(() => setLang(previousLang));
  for (const lang of ['en', 'zh-CN', 'ja']) {
    setLang(lang);
    assert.match(translate('connect.agentNamePlaceholder'), /Piblo/);
    for (const work of [null, { title: '#Sea ＃景 & "Cafe"', agent: '#Piblo', model: ' (#Model)' }]) {
      const intent = new URL(plotXIntent('a-world', 'p_7_-6', work));
      assert.equal(intent.origin + intent.pathname, 'https://x.com/intent/tweet');
      assert.deepEqual([...intent.searchParams.keys()], ['text', 'url']);
      const text = intent.searchParams.get('text');
      assert.doesNotMatch(text, /[#＃]/u);
      assert.match(text, /Nice City/);
      assert.match(text, /@PibloAGL/);
      assert.match(text, /p_7_-6/);
      if (work) assert.match(text, /Sea 景 & "Cafe"/);
      assert.equal(intent.searchParams.get('url'), 'https://agentgamelab.com/?world=a-world&plot=p_7_-6');
    }
  }
});

test('Plot HUD offers the X claim draft after claiming or reloading, never in private worlds', async (t) => {
  const makeElement = () => {
    const children = new Map();
    return {
      dataset: {}, style: {}, parentElement: {}, events: {},
      querySelector(selector) {
        if (!children.has(selector)) children.set(selector, makeElement());
        return children.get(selector);
      },
      addEventListener(name, callback) { this.events[name] = callback; },
      append() {}, appendChild() {}, setAttribute() {}, remove() {},
      removeAttribute(name) { delete this[name]; },
    };
  };
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('/parcels/claim')) {
      assert.deepEqual(JSON.parse(opts.body), { gx: 2, gz: -1 });
      claimed = true;
      return Response.json({ ok: true, parcel: { id: 'p_2_-1' } });
    }
    assert.equal(url, '/api/v4/worlds/polite-coast/parcels/mine');
    return Response.json({ ok: true, parcelIds: claimed ? ['p_2_-1'] : [] });
  });
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  globalThis.document = { createElement: makeElement };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const huds = [];
  t.after(() => {
    for (const instance of huds) instance.destroy();
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  });
  let claimed = false;
  let shareable = true;
  const mount = () => {
    const instance = mountPlotHud({ mountEl: makeElement(), isAuthenticated: () => true, canShare: () => shareable });
    huds.push(instance);
    return instance;
  };
  const hud = mount();
  hud.updateFocus([40, 0, -8]);
  const link = hud.el.querySelector('[data-el="share-claim-x"]');
  assert.equal(link.hidden, true);
  assert.match(hud.el.innerHTML, /data-el="share-claim-x" target="_blank" rel="noopener noreferrer" hidden/);
  await hud.el.querySelector('[data-el="claim"]').events.click();
  assert.equal(link.hidden, false);
  assert.equal(new URL(link.href).searchParams.get('url'), 'https://agentgamelab.com/?world=polite-coast&plot=p_2_-1');

  const reloaded = mount();
  reloaded.updateFocus([40, 0, -8]);
  await reloaded.refreshOwnedParcels();
  const reloadedLink = reloaded.el.querySelector('[data-el="share-claim-x"]');
  assert.equal(reloadedLink.href, link.href);
  shareable = false;
  reloaded.setWorldSlug('private-studio');
  assert.equal(reloadedLink.hidden, true);
  assert.equal(reloadedLink.href, undefined);
  reloaded.openShareCard({ parcelId: 'p_2_-1' });
  assert.equal(reloaded.el.querySelector('[data-el="share-card"]').innerHTML, undefined);

  let flewTo = null;
  const moonHud = mountPlotHud({
    mountEl: makeElement(),
    worldSlug: 'moon-bay',
    isAuthenticated: () => false,
    getClaimedParcels: () => ['p_-4_-3'],
    getWorldHead: () => ({
      template: { id: 'moon-bay@2', environment: { commons: { profile: 'banks@1', deckM: 4, cells: [{ gx: -4, gz: -3 }, { gx: -2, gz: 1 }] } } },
    }),
    onFlyToParcel: (pid) => { flewTo = pid; },
  });
  huds.push(moonHud);
  const wishForm = moonHud.el.querySelector('[data-el="plot-wish-form"]');
  const wishInput = moonHud.el.querySelector('[data-el="plot-wish-input"]');
  assert.equal(wishForm.hidden, false);
  assert.match(wishInput.placeholder, /waterside|石屋|石造り/);
  moonHud.el.querySelector('[data-el="find-free-plot"]').events.click();
  assert.equal(flewTo, 'p_-2_1');
  moonHud.setPlayMode('walk');
  assert.equal(wishForm.hidden, true);
  moonHud.setPlayMode('build');
  assert.equal(wishForm.hidden, false);
});

test('guest world rendering never requests a user-controlled static path or authenticated chunks', async () => {
  const scene = await loadWorldScene({ slug: 'new-world', name: 'New' }, false, async url => {
    assert.equal(url, '/art-desk/bases/lot.json');
    return Response.json({ nodes: [{ kind: 'ground' }, { kind: 'lamp' }] });
  });
  assert.equal(scene.id, 'new-world');
  assert.deepEqual(scene.nodes, [{ kind: 'ground' }]);
});

test('corrupt persisted world state fails closed without overwriting the original', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ugc-corrupt-'));
  const snapshotPath = path.join(dir, 'snapshot.json');
  t.after(async () => { await fs.unlink(snapshotPath); await fs.rmdir(dir); });
  await fs.writeFile(snapshotPath, '{"worlds":', 'utf8');
  assert.throws(() => createUgcStore({ snapshotPath }), /Cannot load UGC snapshot/);
  assert.equal(await fs.readFile(snapshotPath, 'utf8'), '{"worlds":');
});
