import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { createUgcRouter } from '../lib/ugc-router.mjs';

const ADMIN = 'seed-admin-secret-for-tests-0123456789';

async function fixture(t, options = {}) {
  let time = Date.now();
  const messages = [];
  const dir = options.dir ?? await fs.mkdtemp(path.join(os.tmpdir(), 'seed-invite-'));
  const snapshotPath = path.join(dir, 'ugc.json');
  const store = createUgcStore({
    publicMode: true, allowDemoLogin: false, privateBetaLock: false, loginInviteRequired: true,
    publicOrigin: 'https://city.example', adminSecret: ADMIN, snapshotPath, betaAccessCodes: 'sample-beta',
    now: () => time, sendCityMail: async (m) => { messages.push(m); },
    xOAuth: { clientId: 'local-fixture', redirectUri: 'https://city.example/api/v4/auth/x/callback', clientSecret: '',
      apiBase: 'https://api.x.com', fetchImpl: async (endpoint, init) => {
        if (endpoint.endsWith('/2/oauth2/token')) {
          return Response.json({ access_token: 'seed-' + init.body.get('code'), expires_in: 3600, scope: 'users.read tweet.read' });
        }
        if (endpoint.includes('/2/users/me?')) {
          const id = init.headers.authorization.split('-').at(-1);
          return Response.json({ data: { id, username: 'Seed' + id, name: 'Seed' } });
        }
        throw Error('Unexpected endpoint');
      } },
    ...options,
  });
  const route = createUgcRouter({ store });
  const server = http.createServer((req, res) => route(req, res, new URL(req.url, 'http://127.0.0.1')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    route.close();
    server.close();
    await store.flushPersistence();
  };
  t.after(async () => { await close(); if (!options.dir) await fs.rm(dir, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + server.address().port;

  async function call(pathname, { cookie = '', body, headers = {}, status = 200 } = {}) {
    const res = await fetch(base + pathname, {
      redirect: 'manual',
      headers: { cookie, 'content-type': 'application/json', origin: base, ...headers },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    });
    const text = await res.text();
    const json = text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : {};
    assert.equal(res.status, status, `${pathname.split('?')[0]} ${json.error?.code || ''}`);
    const cookies = res.headers.getSetCookie().map((c) => c.split(';')[0]);
    return { body: json, text, res, cookies, location: res.headers.get('location'),
      cookie: (name) => cookies.find((c) => c.startsWith(name + '=')) };
  }
  const admin = (pathname, { body, headers = {}, status = 200 } = {}) => call('/api/v4/admin/seed-invites' + pathname, {
    body, status, headers: { authorization: 'Bearer ' + ADMIN, origin: '', ...headers },
  });
  async function issue(body) {
    return (await admin('', { body })).body.invites;
  }
  async function verify(inviteCode, status = 200) {
    const r = await call('/api/v4/auth/invite/verify', { body: { inviteCode }, status });
    return { ...r, ticket: r.cookie('ugc_invite_ticket') };
  }
  // Starts X login with an optional ticket and returns a callback runner for the given X account id.
  async function xLogin(xId, { ticket = '', query = '' } = {}) {
    const start = await call('/api/v4/auth/x/login' + query, { cookie: ticket, status: 302 });
    if (!start.cookie('ugc_x_state')) return { denied: start.location };
    const state = new URL(start.location).searchParams.get('state');
    return {
      callback: (status = 302) => call(`/api/v4/auth/x/callback?state=${state}&code=${xId}`, {
        cookie: [ticket, start.cookie('ugc_x_state')].filter(Boolean).join('; '), status,
      }),
    };
  }
  async function emailLogin(email, { ticket = '', inviteCode, requestStatus = 200, verifyStatus = 200 } = {}) {
    const sent = messages.length;
    const r = await call('/api/v4/auth/email/request', {
      cookie: ticket, body: { email, purpose: 'login', ...(inviteCode && { inviteCode }) }, status: requestStatus,
    });
    if (requestStatus !== 200) {
      assert.equal(messages.length, sent, 'a refused request must not send mail');
      return r;
    }
    const code = messages.at(-1).text.match(/\b\d{6}\b/)[0];
    return call('/api/v4/auth/email/verify', {
      cookie: [ticket, r.cookie('ugc_email_state')].filter(Boolean).join('; '),
      body: { purpose: 'login', challengeId: r.body.challengeId, code }, status: verifyStatus,
    });
  }
  async function diskUserIds() {
    await store.flushPersistence({ checkpoint: true });
    // A store that never accepted a write has no snapshot file at all.
    const raw = await fs.readFile(snapshotPath, 'utf8').catch((error) => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    return raw ? JSON.parse(raw).users.map(([id]) => id) : [];
  }
  return { base, store, call, admin, issue, verify, xLogin, emailLogin, messages, snapshotPath, dir, close, diskUserIds,
    advance: (ms) => { time += ms; } };
}

test('gate on: features advertise it, and X, email and demo sign-in are refused without a verified invite', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.call('/api/v4/public/features')).body.loginInviteRequired, true);
  const denied = await f.xLogin('101');
  assert.equal(denied.denied, '/art-desk/index.html?auth_error=seed_invite_required');
  const back = await f.xLogin('101', { query: '?returnTo=' + encodeURIComponent('/?world=polite-coast#plot') });
  assert.equal(back.denied, '/?world=polite-coast&auth_error=seed_invite_required#plot');
  await f.call('/api/v4/auth/x/login?returnTo=' + encodeURIComponent('//evil.example'), { status: 400 });
  const mail = await f.emailLogin('stranger@example.org', { requestStatus: 403 });
  assert.equal(mail.body.error.code, 'SEED_INVITE_REQUIRED');
  // A returning-only X login for an account that never redeemed a code is refused at the callback.
  const returning = await f.xLogin('102', { query: '?returning=1' });
  const cb = await returning.callback();
  assert.equal(cb.location, '/art-desk/index.html?auth_error=seed_invite_required');
  assert.equal(cb.cookie('ugc_session'), undefined);
  assert.equal((await f.diskUserIds()).includes('x:102'), false);
  // Guests keep browsing.
  await f.call('/api/v4/auth/me');

  const demo = await fixture(t, { allowDemoLogin: true });
  assert.equal((await demo.call('/api/v4/auth/demo-login', { body: { userId: 'walker' }, status: 403 })).body.error.code,
    'SEED_INVITE_REQUIRED');
  const [code] = await demo.issue({ maxUses: 1 });
  const ok = await demo.call('/api/v4/auth/demo-login', { body: { userId: 'walker' }, headers: { 'x-invite-code': code.code } });
  assert.ok(ok.cookie('ugc_session'));
  await demo.call('/api/v4/auth/demo-login', { body: { userId: 'walker' } });
  await demo.call('/api/v4/auth/demo-login', { body: { userId: 'runner', inviteCode: code.code }, status: 403 });
});

test('single-use code: first new account redeems it, a second is refused, and an OAuth race cannot oversell', async (t) => {
  const f = await fixture(t);
  const [single] = await f.issue({ maxUses: 1, label: 'comment winner' });
  assert.match(single.code, /^SEED-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  // Two visitors verify the same code before either finishes OAuth. Verify does not spend a use.
  const a = await f.verify(single.code.toLowerCase());
  assert.equal(a.body.codeHint, single.codeHint);
  const b = await f.verify(' ' + single.code.replace(/-/g, '－') + ' ');
  const flowA = await f.xLogin('201', { ticket: a.ticket });
  const flowB = await f.xLogin('202', { ticket: b.ticket });
  const doneA = await flowA.callback();
  assert.ok(doneA.cookie('ugc_session'));
  assert.ok(doneA.cookies.includes('ugc_invite_ticket='));
  const doneB = await flowB.callback();
  assert.equal(doneB.location, '/art-desk/index.html?auth_error=seed_invite_exhausted');
  assert.equal(doneB.cookie('ugc_session'), undefined);
  assert.ok(doneB.cookies.includes('ugc_invite_ticket='));
  const ids = await f.diskUserIds();
  assert.ok(ids.includes('x:201'));
  assert.equal(ids.includes('x:202'), false, 'a refused callback must not create an account');
  const third = await f.verify(single.code, 403);
  assert.equal(third.body.error.code, 'INVALID_SEED_INVITE');
  assert.equal(third.body.error.details.reason, 'exhausted');
  const [view] = (await f.admin('')).body.invites;
  assert.equal(view.uses, 1);
  assert.equal(view.status, 'exhausted');
  const me = await f.call('/api/v4/auth/me', { cookie: doneA.cookie('ugc_session') });
  assert.equal(me.body.user.xHandle, 'Seed201');
});

test('batch code admits exactly maxUses new accounts, activated accounts sign in again without a code or a spend', async (t) => {
  const f = await fixture(t);
  const [batch] = await f.issue({ maxUses: 3, label: 'group' });
  for (const n of [1, 2, 3]) {
    const done = await f.emailLogin(`member${n}@example.org`, { inviteCode: batch.code });
    assert.ok(done.cookie('ugc_session'));
  }
  const fourth = await f.emailLogin('member4@example.org', { inviteCode: batch.code, requestStatus: 403 });
  assert.equal(fourth.body.error.code, 'INVALID_SEED_INVITE');

  // Returning email account: no code, provider send allowed, no spend. Wait out the per-mailbox cooldown.
  f.advance(61_000);
  const again = await f.emailLogin('member1@example.org');
  assert.ok(again.cookie('ugc_session'));
  // Returning X account after logout and expired cookies.
  const [x] = await f.issue({ maxUses: 2 });
  const ticket = (await f.verify(x.code)).ticket;
  const first = await (await f.xLogin('301', { ticket })).callback();
  await f.call('/api/v4/auth/logout', { cookie: first.cookie('ugc_session'), body: {} });
  const back = await (await f.xLogin('301', { query: '?returning=1' })).callback();
  assert.ok(back.cookie('ugc_session'));
  const views = Object.fromEntries((await f.admin('')).body.invites.map((v) => [v.id, v]));
  assert.equal(views[batch.id].uses, 3);
  assert.equal(views[x.id].uses, 1);

  // The environment beta code also opens sign-in and is not capped.
  const beta = await f.verify('  sample-beta ');
  assert.ok((await (await f.xLogin('302', { ticket: beta.ticket })).callback()).cookie('ugc_session'));
  assert.ok((await f.emailLogin('beta@example.org', { inviteCode: 'sample-beta' })).cookie('ugc_session'));
});

test('a pre-gate snapshot keeps existing accounts signed-in-able, new accounts still need a code, plaintext never hits disk', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seed-legacy-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const before = await fixture(t, { dir, loginInviteRequired: false });
  assert.ok((await before.emailLogin('veteran@example.org')).cookie('ugc_session'));
  assert.ok((await (await before.xLogin('401')).callback()).cookie('ugc_session'));
  await before.close();
  // Simulate the snapshot written by the release before seed invites existed.
  await before.store.flushPersistence({ checkpoint: true });
  const raw = JSON.parse(await fs.readFile(before.snapshotPath, 'utf8'));
  delete raw.seedInvites;
  delete raw.seedInviteTokenIndex;
  for (const [, user] of raw.users) delete user.seedActivatedAt;
  await fs.writeFile(before.snapshotPath, JSON.stringify(raw));
  await fs.rm(before.snapshotPath + '.wal', { force: true });

  const after = await fixture(t, { dir });
  assert.ok((await after.emailLogin('veteran@example.org')).cookie('ugc_session'));
  assert.ok((await (await after.xLogin('401', { query: '?returning=1' })).callback()).cookie('ugc_session'));
  await after.emailLogin('newcomer@example.org', { requestStatus: 403 });
  const [code] = await after.issue({ maxUses: 5, customCode: 'moon-bay-pier' });
  assert.equal(code.code, 'MOON-BAY-PIER');
  const fresh = await after.issue({ count: 3, maxUses: 1 });
  assert.ok((await after.emailLogin('newcomer@example.org', { inviteCode: 'moon bay pier' })).cookie('ugc_session'));
  await after.store.flushPersistence({ checkpoint: true });
  const snapshot = JSON.parse(await fs.readFile(after.snapshotPath, 'utf8'));
  assert.ok(Array.isArray(snapshot.seedInvites), 'the upgrade checkpoint records the invite table');
  assert.equal(snapshot.seedInvites.length, 4);
  for (const [, invite] of snapshot.seedInvites) assert.deepEqual(Object.keys(invite).filter((k) => /code$/i.test(k)), []);
  const files = await fs.readdir(dir);
  const disk = (await Promise.all(files.map((name) => fs.readFile(path.join(dir, name), 'utf8')))).join('\n');
  for (const plain of [code.code, ...fresh.map((c) => c.code)]) {
    assert.equal(disk.toUpperCase().includes(plain), false, 'plaintext invite on disk');
    assert.equal(disk.includes(plain.replace(/-/g, '')), false);
  }
  // Activation is persisted on the account itself and survives a restart.
  await after.close();
  const restarted = await fixture(t, { dir });
  assert.ok((await restarted.emailLogin('newcomer@example.org')).cookie('ugc_session'));
  const listed = (await restarted.admin('')).body.invites.find((v) => v.id === code.id);
  assert.equal(listed.uses, 1);
});

test('admin API: loopback only, proxied requests look like an unknown route, secret checked, create/list/revoke closes the loop', async (t) => {
  const f = await fixture(t);
  const unknown = await f.call('/api/v4/admin/nothing-here', { status: 404 });
  for (const header of ['x-forwarded-for', 'cf-connecting-ip', 'x-forwarded-host']) {
    const proxied = await f.admin('', { headers: { [header]: '203.0.113.9' }, status: 404 });
    assert.deepEqual(proxied.body.error.code, unknown.body.error.code);
    await f.admin('', { body: { count: 1 }, headers: { [header]: '203.0.113.9' }, status: 404 });
  }
  assert.equal((await f.admin('', { headers: { authorization: 'Bearer wrong-secret' }, status: 403 })).body.error.code, 'ADMIN_FORBIDDEN');
  await f.admin('', { headers: { authorization: '' }, status: 403 });
  const created = await f.issue({ count: 2, maxUses: 50, label: 'group <b>chat</b>', expiresInHours: 1 });
  assert.equal(created.length, 2);
  assert.notEqual(created[0].code, created[1].code);
  const list = await f.admin('');
  assert.equal(list.text.includes(created[0].code), false);
  assert.equal(list.text.includes('tokenHash'), false);
  assert.equal(list.body.invites.length, 2);
  assert.equal(list.body.invites[0].maxUses, 50);
  const ticket = (await f.verify(created[0].code)).ticket;
  const revoked = await f.admin(`/${created[0].id}/revoke`, { body: {} });
  assert.equal(revoked.body.invite.status, 'revoked');
  assert.equal((await f.verify(created[0].code, 403)).body.error.details.reason, 'invalid');
  // A ticket issued before revocation no longer opens sign-in.
  assert.ok((await f.xLogin('501', { ticket })).denied);
  await f.admin('/sinv_missing/revoke', { body: {}, status: 404 });
  await f.admin('', { body: { count: 101 }, status: 422 });
  await f.admin('', { body: { count: 2, customCode: 'TWO-AT-ONCE' }, status: 422 });
  f.advance(2 * 3_600_000);
  assert.equal((await f.verify(created[1].code, 403)).body.error.details.reason, 'expired');

  const bare = await fixture(t, { adminSecret: '' });
  const saved = { a: process.env.UGC_ADMIN_SECRET, b: process.env.UGC_TOKEN_SIGNING_SECRET };
  assert.ok(saved.a === undefined && saved.b === undefined, 'test env must not carry admin secrets');
  await bare.admin('', { status: 503 });
});

test('verify is rate limited per client and does not spend uses', async (t) => {
  const f = await fixture(t);
  const [code] = await f.issue({ maxUses: 1 });
  for (let i = 0; i < 11; i++) await f.verify('SEED-WRNG-' + String(i).padStart(4, '2'), 403);
  await f.verify(code.code);
  const limited = await f.verify(code.code, 429);
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(limited.res.headers.get('retry-after')) >= 1);
  // Typed codes on email/request share the same window.
  await f.call('/api/v4/auth/email/request', { body: { email: 'late@example.org', purpose: 'login', inviteCode: code.code }, status: 429 });
  f.advance(61_000);
  await f.verify(code.code);
  assert.equal((await f.admin('')).body.invites[0].uses, 0);
});

test('seed-invites CLI creates, lists and revokes through the loopback API without printing the secret', async (t) => {
  const { main } = await import('../../tools/seed-invites.mjs');
  const f = await fixture(t);
  const envFile = path.join(f.dir, 'admin.env');
  await fs.writeFile(envFile, `# comment\nexport UGC_ADMIN_SECRET="${ADMIN}"\n`);
  const lines = [];
  const log = t.mock.method(console, 'log', (...args) => { lines.push(args.join(' ')); });
  await main(['create', '--count', '2', '--max-uses', '50', '--label', 'group', '--expires-hours', '24', '--url', f.base, '--env-file', envFile], { env: {} });
  const created = lines.join('\n').match(/SEED-[A-Z0-9]{4}-[A-Z0-9]{4}/g);
  assert.equal(created.length, 2);
  const id = lines.join('\n').match(/sinv_[A-Za-z0-9_-]+/)[0];
  lines.length = 0;
  await main(['list', '--url', f.base, '--json'], { env: { UGC_ADMIN_SECRET: ADMIN } });
  const listed = JSON.parse(lines.join('\n'));
  assert.equal(listed.invites.length, 2);
  lines.length = 0;
  await main(['revoke', id, '--url', f.base], { env: { UGC_TOKEN_SIGNING_SECRET: ADMIN } });
  assert.match(lines.join('\n'), /revoked/);
  await assert.rejects(main(['list', '--url', f.base], { env: { UGC_ADMIN_SECRET: 'wrong-secret-value-123' } }), /HTTP 403/);
  await assert.rejects(main(['list', '--url', 'http://203.0.113.5:8790'], { env: { UGC_ADMIN_SECRET: ADMIN } }), /loopback/);
  assert.equal(lines.join('\n').includes(ADMIN), false);
  log.mock.restore();
});

const applyPath = '/api/v4/public/seed-applications';
const adminPath = '/api/v4/admin/seed-applications';
const sample = { email: '  Guest@Example.org ', primaryIntent: 'create', agentReadiness: 'agent_active', playDevice: 'windows' };
function registration(f) {
  const admin = async (suffix = '', body, status = 200) => (await f.call(adminPath + suffix,
    { body, status, headers: { authorization: 'Bearer ' + ADMIN } })).body;
  const apply = async (values = {}, status = 202) => (await f.call(applyPath, { body: { ...sample, ...values }, status })).body;
  return { apply, admin, assign: (values = {}, status) => admin('/assign', { batchId: 'pier', ...values }, status) };
}

test('application checkpoint, normalized dedup, first touch, honeypot, rate limit and recovery', async t => {
  const f = await fixture(t);
  const { apply, admin } = registration(f);
  const bot = await apply({ website: 'spam', status: 'assigned', email: '' });
  assert.deepEqual(bot, { ok: true, accepted: true, receiptCode: bot.receiptCode });
  assert.deepEqual((await admin()).applications, []);
  const result = await apply({ entryWorld: 'moon-bay', entryPoint: 'guest_machine', guestTriedMachine: true,
    campaign: 'bay !?', firstIdea: ' tide\nclock ', agentTools: ['codex','codex'], uiLocale: 'ja' });
  assert.match(result.receiptCode, /^MB-[A-Z0-9]+$/);
  const [[id, row]] = JSON.parse(await fs.readFile(f.snapshotPath, 'utf8')).seedApplications;
  assert.match(id, /^sapp_/);
  assert.equal(row.firstIdea, 'tide clock');
  assert.equal(row.email, 'guest@example.org');
  assert.deepEqual(row.agentTools, ['codex']);
  assert.equal(row.cohort, 'creator_active');
  assert.equal(JSON.stringify(row).includes('127.0.0.1'), false);
  f.advance(1000);
  assert.deepEqual(await apply({ email: row.email, primaryIntent: 'participate', firstIdea: '🌊'.repeat(80) }), result);
  const listed = await admin();
  assert.equal(listed.applications.length, 1);
  assert.deepEqual(listed.summary.campaign, { bay: 1 });
  assert.equal(listed.applications[0].createdAt, row.createdAt);
  assert.equal(listed.applications[0].cohort, 'participant');
  assert.equal(listed.applications[0].entryPoint, 'guest_machine');
  assert.equal(listed.applications[0].uiLocale, 'ja');
  for (let i = 0; i < 3; i++) await apply({ website: 'bot' });
  const limited = await f.call(applyPath, { body: sample, status: 429 });
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(limited.res.headers.get('retry-after')) > 0);
  assert.ok(limited.body.error.retryAfterMs > 0);
  f.advance(60001);
  await apply({ email: 'second@example.org', entryWorld: 'not-a-world', entryPoint: 'unknown' });
  await f.close();
  const resumed = registration(await fixture(t, { dir: f.dir }));
  assert.deepEqual(await resumed.apply({}), result);
  const rows = (await resumed.admin()).applications;
  assert.equal(rows.length, 2);
  assert.equal(rows[1].entryWorld, 'polite-coast');
  assert.equal(rows[1].entryPoint, 'welcome_modal');
});

test('application rejects invalid, forged or oversized data and only local operators have access', async t => {
  const f = await fixture(t);
  const { apply, admin, assign } = registration(f);
  for (const invalid of [{ email: 'not@valid' }, { primaryIntent: 'shop' }, { playDevice: 'phone' }, { agentReadiness: 'ok' },
    { availability: true }, { agentTools: ['other','codex','cursor','openclaw'] }, { agentTools: ['fake'] },
    { firstIdea: '🌊'.repeat(81) }, { contactBackup: [] }, { feedbackOptIn: 1 }, { sceneLoaded: 'yes' },
    { guestStayBucket: 'forever' }, { browserFamily: 'unknown' }, { uiLocale: 'de' }, { applyDevice: 'watch' },
    ...['status','cohort','batchId','inviteId','score','ip','referrer'].map(k => ({ [k]: 'fake' }))]) {
    assert.equal((await apply(invalid, 422)).error.code, 'INVALID_SEED_APPLICATION');
    f.advance(60001);
  }
  await apply({ firstIdea: '潮'.repeat(1400) }, 413);
  await f.call(applyPath, { body: sample, headers: { origin: 'https://other.example' }, status: 403 });
  await f.call(applyPath, { body: sample, headers: { 'content-type': 'text/plain' }, status: 415 });
  for (const suffix of ['', '/report', '/assign']) {
    const body = suffix === '/assign' ? { batchId: 'pier' } : undefined;
    await f.call(adminPath + suffix, { body, status: 403 });
    for (const header of ['x-forwarded-for','x-forwarded-host','cf-connecting-ip','x-real-ip','forwarded']) {
      await f.call(adminPath + suffix, { body, status: 404, headers: { authorization: 'Bearer ' + ADMIN, [header]: 'proxy' } });
    }
  }
  assert.deepEqual((await admin()).applications, []);
  for (const data of [{ batchId: '' }, { dryRun: 'false' }, { quotas: { explorer: -1 } }, { applicationIds: ['missing'] },
    { experimentSplit: {} }, { limit: 0 }, { expiresInHours: null }]) await assign(data, 422);
});

test('stratified allocation is reproducible, prioritizes readiness, and sends only after durable single-use issuance', async t => {
  const messages = [];
  let persisted;
  const f = await fixture(t, { sendCityMail: async message => {
    if (message.text.includes('#invite=')) persisted ??= JSON.parse(await fs.readFile(f.snapshotPath, 'utf8'));
    messages.push(message);
  } });
  const { admin, apply, assign } = registration(f);
  for (let i = 0; i < 20; i++) {
    await apply({ email: `a${i}@example.org`, primaryIntent: 'explore', feedbackOptIn: i < 7 });
    f.advance(60001);
  }
  for (const [primaryIntent, agentReadiness] of [['participate','play_only'],['create','agent_new'],['create','agent_builder'],['collaborate','chat_only']]) {
    for (let i = 0; i < 3; i++) {
      await apply({ email: `${agentReadiness}${i}@example.org`, primaryIntent, agentReadiness });
      f.advance(60001);
    }
  }
  const ready = (await admin()).applications.slice(0, 7);
  const args = { dryRun: true, sendMail: true, limit: 10, experimentSplit: { north: 2, south: 1 } };
  const a = await assign(args);
  assert.deepEqual(a, await assign(args));
  assert.deepEqual(a.assignments.map(x => x.cohort), ['explorer','explorer','explorer','participant','participant',
    'creator_new','creator_new','creator_active','creator_active','collaborator']);
  const selected = await assign({ ...args, quotas: { explorer: 10 } });
  assert.ok(ready.every(row => selected.assignments.some(x => x.applicationId === row.id)));
  const inviteMsgs = () => messages.filter(m => m.text.includes('#invite='));
  assert.equal(messages.length, 32); // 32 auto-receipt confirmation emails sent on first apply
  assert.equal(inviteMsgs().length, 0);
  assert.equal(f.store.listSeedInvites().length, 0);
  const issued = (await assign({ ...args, dryRun: false })).assignments;
  assert.equal(persisted.seedAssignments.length, 10);
  assert.equal(inviteMsgs().length, 10);
  assert.equal(issued.length, 10);
  for (const [i, item] of issued.entries()) {
    assert.equal(item.applicationId, a.assignments[i].applicationId);
    assert.equal(item.experimentArm, a.assignments[i].experimentArm);
    assert.equal(item.deliveryStatus, 'sent');
    assert.equal(Date.parse(item.expiresAt) - Date.parse(item.assignedAt), 168 * 3600000);
    assert.ok(inviteMsgs()[i].text.includes('https://city.example/?world=polite-coast#invite=' + item.code));
    assert.ok(!JSON.stringify(persisted).includes(item.code));
    const invite = f.store.listSeedInvites().find(x => x.id === item.inviteId);
    assert.equal(invite.maxUses, 1);
    assert.equal(invite.label, 'batch:pier:' + item.cohort);
  }
  const ids = issued.map(x => x.applicationId);
  assert.deepEqual((await assign({ applicationIds: ids, sendMail: true })).assignments, []);
  assert.equal(inviteMsgs().length, 10);
  assert.doesNotMatch(JSON.stringify(await admin()), /SEED-[A-Z0-9]{4}-|tokenHash/);
});

test('mail failures and unconfigured delivery preserve assignment, only explicit expired reissue revokes and replaces', async t => {
  for (const sendCityMail of [null, async () => { throw Error('rejected'); }]) {
    const f = await fixture(t, { sendCityMail, cityMailEnv: {} });
    const { apply, admin, assign } = registration(f);
    const first = await apply();
    const batches = await Promise.all([assign({ sendMail: true, expiresInHours: 1 }), assign({ sendMail: true, expiresInHours: 1 })]);
    const issued = batches.flatMap(batch => batch.assignments);
    assert.equal(issued.length, 1);
    assert.equal(issued[0].deliveryStatus, sendCityMail ? 'send_failed' : 'created_unsent');
    assert.deepEqual(await apply({ primaryIntent: 'explore' }), first);
    assert.equal((await admin()).applications[0].primaryIntent, 'create');
    assert.deepEqual((await assign({ reissueExpired: true })).assignments, []);
    f.advance(3600001);
    assert.deepEqual((await assign()).assignments, []);
    const [replacement] = (await assign({ reissueExpired: true })).assignments;
    assert.notEqual(replacement.inviteId, issued[0].inviteId);
    assert.equal(f.store.listSeedInvites()[0].status, 'revoked');
    assert.equal((await admin()).applications[0].assignment.inviteId, replacement.inviteId);
    assert.equal((await admin('/report')).groups[0].issued, 2);
  }
});

test('activated account attribution and real Device Flow, build, claim and cross-owner machine events survive restart', async t => {
  const f = await fixture(t);
  const { apply, admin, assign } = registration(f);
  await apply({ uiLocale: 'zh-CN', entryWorld: 'moon-bay' });
  await apply({ email: 'forwarded@example.org', uiLocale: 'ja', guestTriedMachine: true });
  const { assignments } = await assign({ sendMail: true });
  const [first, second] = (await admin()).applications;
  const code = row => assignments.find(x => x.applicationId === row.id).code;
  assert.match(f.messages.find(m => m.to === first.email && !m.text.includes('#invite=')).text, /Piblo/);
  assert.match(f.messages.find(m => m.to === first.email && m.text.includes('#invite=')).text, /邀请码[\s\S]+world=moon-bay#invite=/);
  assert.match(f.messages.find(m => m.to === second.email && m.text.includes('#invite=')).subject, /招待コード/);
  assert.equal(first.attribution, 'unredeemed');
  const logins = [await f.emailLogin(first.email, { inviteCode: code(first) }),
    await f.emailLogin('friend@example.org', { inviteCode: code(second) })];
  const { store } = f;
  const [maker, visitor] = logins.map(login => store.resolvePrincipalFromToken(login.cookie('ugc_session').split('=')[1]));
  const worldSlug = 'test-seed';
  store.createWorld({ slug: worldSlug, ownerUserId: maker.userId, mode: 'open' });
  const { userCode } = store.createDeviceCode({ worldSlug });
  store.approveDeviceCode({ userCode, ownerUserId: visitor.userId, worldSlug });
  store.claimParcel({ worldSlug, principal: maker, gx: 0, gz: 0 });
  const machine = { initial: 'off', states: [{ id: 'off', on: { ring: 'on' } }, { id: 'on', on: { ring: 'off' } }] };
  store.commitOps({ worldSlug, principal: maker, requestId: 'install', ops: [{ op: 'add', node: {
    id: 'bell', kind: 'box', name: 'bell', transform: { p: [6, 15, 6] }, meta: { workId: 'chimes', machine },
  } }] });
  for (const principal of [maker, visitor]) {
    const { expected } = JSON.parse(store.getMachineMenuEncoded(worldSlug, 'bell', null).buffer).items[0];
    const input = { requestId: 'play', kind: 'world.interact', args: { nodeId: 'bell', event: 'ring' }, expected };
    store.interactMachine(worldSlug, principal, input, input.requestId, Buffer.byteLength(JSON.stringify(input)));
    assert.equal((await admin('/report')).groups[0].crossOwnerInteraction, Number(principal === visitor));
  }
  await apply({ email: 'friend@example.org' });
  assert.equal((await admin()).applications.length, 2);
  await f.close();
  const restarted = registration(await fixture(t, { dir: f.dir }));
  const rows = (await restarted.admin()).applications;
  assert.deepEqual(rows.map(x => x.attribution), ['exact_email', 'invite_code_only']);
  const report = await restarted.admin('/report');
  assert.deepEqual(report.groups, [{ batchId: 'pier', cohort: 'creator_active', issued: 2, activated: 2,
    attribution: { unredeemed: 0, exact_email: 1, invite_code_only: 1 },
    deliveryStatus: { sent: 2, send_failed: 0, delivery_pending: 0, created_unsent: 0 },
    agentApproved: 1, workSubmitted: 1, parcelClaimed: 1, crossOwnerInteraction: 1 }]);
  assert.doesNotMatch(JSON.stringify(report), /example.org|SEED-/);
});

test('local CLI apps, assign preview, real assignment and report', async t => {
  const f = await fixture(t);
  await registration(f).apply();
  const { main } = await import('../../tools/seed-invites.mjs');
  let output;
  t.mock.method(console, 'log', line => { output = JSON.parse(line); });
  const run = (...args) => main([...args, '--json', '--url', f.base], { env: { UGC_ADMIN_SECRET: ADMIN } });
  await run('apps');
  assert.equal(output.applications.length, 1);
  await run('assign','--batch','local','--dry-run','--limit','1');
  assert.equal(output.dryRun, true);
  assert.equal(f.store.listSeedInvites().length, 0);
  await run('assign','--batch','local','--send-mail','--expires-hours','12','--reissue-expired');
  assert.equal(output.assignments[0].deliveryStatus, 'sent');
  await run('report');
  assert.equal(output.groups[0].batchId, 'local');
  await assert.rejects(run('assign','--batch','local','--dryrun','true'));
});

test('checkpoint failure returns 503, rolls back selection and never delivers a transient invite', async t => {
  const f = await fixture(t);
  const { admin, apply, assign } = registration(f);
  const rename = fs.rename;
  let fail = true;
  t.mock.method(fs, 'rename', async (from, to) => {
    if (fail && to === f.snapshotPath) throw Object.assign(new Error('test write error'), { code: 'EIO' });
    return rename(from, to);
  });
  assert.equal((await apply({}, 503)).error.code, 'SEED_APPLICATION_UNAVAILABLE');
  assert.equal((await admin()).applications.length, 0);
  assert.equal(f.messages.length, 0); // failed checkpoint never sends receipt email
  fail = false;
  await apply();
  assert.equal(f.messages.length, 1); // first durable apply sends 1 receipt email
  await apply(); // duplicate apply for same email must NOT resend receipt email
  assert.equal(f.messages.length, 1);
  fail = true;
  assert.equal((await assign({ sendMail: true }, 503)).error.code, 'SEED_APPLICATION_UNAVAILABLE');
  assert.equal(f.messages.filter(m => m.text.includes('#invite=')).length, 0);
  assert.equal(f.store.listSeedInvites().length, 0);
  assert.equal((await admin()).applications[0].status, 'pending');
  fail = false;
  await assign({ sendMail: true });
  const snapshot = JSON.parse(await fs.readFile(f.snapshotPath, 'utf8'));
  assert.equal(snapshot.seedAssignments.length, 1);
  assert.equal(snapshot.seedInviteTokenIndex.length, 1);
  assert.equal(f.messages.filter(m => m.text.includes('#invite=')).length, 1);

  // Concurrent assign calls serialize across mail delivery, and a post-mail checkpoint
  // glitch preserves the issued response and records delivery_pending on disk rather than created_unsent.
  await apply({ email: 'second@example.org' });
  let snapshotWrites = 0;
  fail = false;
  fs.rename.mock.mockImplementation(async (from, to) => {
    if (to === f.snapshotPath) {
      snapshotWrites++;
      if (snapshotWrites === 2) throw Object.assign(new Error('post-mail write error'), { code: 'EIO' });
    }
    return rename(from, to);
  });
  const [firstRun, secondRun] = await Promise.all([
    assign({ batchId: 'race-a', sendMail: true }),
    assign({ batchId: 'race-b', sendMail: true }),
  ]);
  assert.equal(firstRun.assignments.length + secondRun.assignments.length, 1);
  const winner = firstRun.assignments[0] || secondRun.assignments[0];
  assert.equal(winner.deliveryStatus, 'sent');
  assert.equal(f.messages.filter(m => m.text.includes('#invite=')).length, 2);
  const diskAfterMailGlitch = JSON.parse(await fs.readFile(f.snapshotPath, 'utf8'));
  const diskAssignment = Object.fromEntries(diskAfterMailGlitch.seedAssignments)[winner.inviteId];
  assert.equal(diskAssignment.deliveryStatus, 'delivery_pending');
  await apply({ email: 'third@example.org' });
  const healedDisk = JSON.parse(await fs.readFile(f.snapshotPath, 'utf8'));
  assert.equal(Object.fromEntries(healedDisk.seedAssignments)[winner.inviteId].deliveryStatus, 'sent');
});

test('application limits use the configured proxy only, guest buckets and public projections stay bounded', async t => {
  const { guestStayBucket } = await import('../../src/ugc/seed-apply-card.js');
  assert.deepEqual([0,1,59999,60000,300000,300001].map(guestStayBucket),
    ['none','under_1m','under_1m','1m_to_5m','1m_to_5m','over_5m']);
  const f = await fixture(t, { trustedMailProxyIp: '127.0.0.1' });
  const post = (ip, status) => f.call(applyPath, { status, headers: { 'x-real-ip': ip }, body: sample });
  for (let i = 0; i < 6; i++) await post('192.0.2.1', 202);
  await post('192.0.2.1', 429);
  const { receiptCode } = (await post('192.0.2.2', 202)).body;
  const { admin, assign } = registration(f);
  const row = (await admin()).applications[0];
  const [issued] = (await assign()).assignments;
  for (const path of ['/worlds','/public/features','/public/world/polite-coast/head.json','/public/world/polite-coast/live_pulse.json']) {
    const { text } = await f.call('/api/v4' + path);
    for (const key of [receiptCode, row.id, row.email, issued.inviteId, issued.emailHash, issued.code]) {
      assert.ok(!text.includes(key), path);
    }
  }
});

test('fragment handoff strips only the invite link, leaves a clean world URL and consumes it once', async () => {
  const { takeInviteFragment } = await import('../../src/ugc/world-shell.js');
  const url = new URL('https://city.example/?world=moon-bay&lang=ja#invite=%20SEED-ABCD-EFGH');
  let changes = 0;
  const history = { state: { test: 1 }, replaceState(state, _, path) {
    assert.equal(state, this.state);
    changes++;
    url.href = new URL(path, url);
  } };
  assert.equal(takeInviteFragment(url, history), 'SEED-ABCD-EFGH');
  assert.equal(url.href, 'https://city.example/?world=moon-bay&lang=ja');
  assert.equal(takeInviteFragment(url, history), '');
  url.hash = '#plot';
  assert.equal(takeInviteFragment(url, history), '');
  assert.equal(url.hash, '#plot');
  assert.equal(changes, 1);
});
