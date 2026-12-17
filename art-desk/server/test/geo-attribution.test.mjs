import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { captureGeoAttribution, detectAiEngine, extractReferrerHost } from '../../src/ugc/geo-attribution.js';
import { createServer } from '../server.mjs';
import { createVaultSink } from '../lib/vault-sink.mjs';
import { createSeedApplications } from '../lib/seed-applications.mjs';
import { buildPortalDirectoryAndPreviewFiles } from '../../tools/public-portal.mjs';
import { summarizeGeoTraces } from '../../tools/geo-attribution-report.mjs';
import { buildHandbookCatalog, emblemSvgForSlug } from '../../src/ugc/world-handbook.js';
import { prefetchPublicScene } from '../../src/ugc/world-scene.js';

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

async function startTestServer(t, options = {}) {
  const server = await createServer({ publicMode: true, ugcSnapshotPath: '', ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = `http://127.0.0.1:${server.address().port}`;
  return (route, init) => fetch(address + route, { redirect: 'manual', ...init });
}

test('geo-attribution: locks full first-touch snapshot, rejects spoofed hosts, and survives blocked storage', () => {
  assert.equal(detectAiEngine('chatgpt.com', ''), 'chatgpt');
  assert.equal(detectAiEngine('notchatgpt.com', ''), '');
  assert.equal(detectAiEngine('www.google.com', ''), '');
  assert.equal(detectAiEngine('www.perplexity.ai', ''), 'perplexity');
  assert.equal(detectAiEngine('chat.deepseek.com', ''), 'deepseek');
  assert.equal(detectAiEngine('kimi.moonshot.cn', ''), 'kimi');
  assert.equal(detectAiEngine('zhida.zhihu.com', ''), 'zhihu_zhida');
  assert.equal(detectAiEngine('', 'doubao'), 'doubao');
  assert.equal(extractReferrerHost('https://agentgamelab.com/worlds/moon-bay', 'agentgamelab.com'), '');

  const storage = makeStorage();
  const first = captureGeoAttribution({
    search: '',
    pathname: '/',
    hostname: 'agentgamelab.com',
    referrer: 'https://www.example.org/post',
    storage,
  });
  assert.equal(first.referrer_host, 'www.example.org');
  assert.equal(first.ai_engine, '');

  const second = captureGeoAttribution({
    search: '?utm_source=chatgpt&campaign=later',
    pathname: '/apply',
    hostname: 'agentgamelab.com',
    referrer: 'https://chatgpt.com/c/123',
    storage,
  });
  assert.equal(second.session_id, first.session_id);
  assert.equal(second.referrer_host, 'www.example.org');
  assert.equal(second.ai_engine, '');
  assert.equal(second.campaign, '');

  const pages = buildPortalDirectoryAndPreviewFiles();
  assert.ok(pages['portal.html'].includes('id="tide-slider"'), 'portal includes Moon Bay tide comparison toy');
  assert.ok(pages['portal.html'].includes('id="hero-copy"'), 'portal includes copy desktop link action');
  assert.ok(pages['portal.html'].includes('tryAutoEnterDesktop3D'), 'portal includes desktop WebGPU auto-enter');
  assert.ok(pages['portal.html'].includes('agl:world_switched'), 'portal syncs in-engine zero-reload world switches');
  assert.ok(pages['portal.html'].includes('agl:warp_world'), 'portal triggers in-engine warp without iframe reload');
  assert.ok(pages['portal.html'].includes('portalFlipNext'), 'portal includes directional 3D page-turn animation');
  assert.ok(!pages['portal.html'].includes('type="importmap"'), 'portal keeps zero-Three.js static first byte');

  const catalog = buildHandbookCatalog();
  assert.equal(catalog.filter((p) => p.status === 'live').length, 2, 'handbook includes both live worlds');
  assert.equal(catalog[0].slug, 'polite-coast', 'Nice City is folio 01');
  assert.equal(catalog[1].slug, 'moon-bay', 'Moon Bay is folio 02');
  assert.equal(catalog[1].hasTideToy, true, 'Moon Bay folio includes interactive tide scrubber');
  for (const upcomingSlug of ['cloud-and-mortals', 'shanhaijing', 'perfume-mask']) {
    assert.ok(emblemSvgForSlug(upcomingSlug).includes('<svg'), `custom SVG emblem exists for ${upcomingSlug}`);
  }

  // Normalized world-shell rows ({ visibility: 'open' } without raw `mode`) still trigger public scene prefetch.
  const calls = [];
  const fakeFetch = async (u) => {
    calls.push(String(u));
    return { ok: true, status: 200, json: async () => ({ nodes: [] }), text: async () => '{}' };
  };
  const prefetched = prefetchPublicScene(
    { slug: 'moon-bay', visibility: 'open', dataLicenseTier: 'open_trainable', publishedRev: 2, template: { id: 'moon-bay@2' } },
    fakeFetch,
  );
  assert.ok(prefetched && calls.length === 2, 'prefetchPublicScene accepts normalized open world rows');
  for (const name of ['portal.html', 'worlds.html']) {
    const raw = pages[name].split('const AI_RULES = ')[1].split('];')[0] + ']';
    const rules = Function('return ' + raw)();
    assert.equal(rules[0][1].test('chatgpt.com'), true, name);
    assert.equal(rules[0][1].test('notchatgpt.com'), false, name);
  }

  const brokenStorage = {
    getItem() { throw new DOMException('blocked', 'SecurityError'); },
    setItem() { throw new DOMException('blocked', 'SecurityError'); },
  };
  const fallback = captureGeoAttribution({ storage: brokenStorage, pathname: '/apply', referrer: '' });
  assert.ok(fallback.session_id.startsWith('s_'));
});

test('server & real VaultSink: persists portal/alias telemetry, deduplicates bot crawls, and aligns reports by session', async (t) => {
  const vaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agl-real-vault-'));
  const vaultSink = createVaultSink({ dir: vaultDir, flushIntervalMs: 10 });
  const crawls = [];
  t.after(async () => {
    await vaultSink.close();
    await fs.rm(vaultDir, { recursive: true, force: true });
  });

  const request = await startTestServer(t, {
    vaultSink,
    botCrawlSink: (entry) => crawls.push(entry),
  });

  // 1. Nice City alias telemetry is normalized to polite-coast and persists through real VaultSink.
  const r1 = await request('/api/v4/telemetry/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      event_type: 'portal_view',
      worldSlug: 'nice-city',
      ai_engine: 'perplexity',
      referrer_host: 'www.perplexity.ai',
      session_id: 's_test_1',
      injectedExtra: 'must_be_stripped_on_real_world_too',
      consent: { forged: true },
    }),
  });
  assert.equal(r1.status, 202);

  // 2. Allowlisted portal subpage persists through real VaultSink with strict field whitelist.
  const r2 = await request('/api/v4/telemetry/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      event_type: 'subpage_view',
      worldSlug: 'perfume-mask',
      page_path: '/worlds/perfume-mask',
      ai_engine: 'chatgpt',
      session_id: 's_test_2',
      secretField: 'must_be_stripped',
      consent: { spoofed: true },
    }),
  });
  assert.equal(r2.status, 202);

  // 3. Unknown / private world slug and spoofed bot_crawl ingest must be rejected.
  await request('/api/v4/telemetry/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event_type: 'portal_view', worldSlug: 'studio-private-secret', session_id: 's_bad' }),
  });
  await request('/api/v4/telemetry/ingest', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event_type: 'bot_crawl', worldSlug: 'portal', bot_name: 'GPTBot' }),
  });

  // 4. Nice City public GAI alias routes (/worlds/nice-city/skill.md & /gai/v5/worlds/nice-city/clock) resolve cleanly.
  const ncSkill = await request('/worlds/nice-city/skill.md');
  assert.equal(ncSkill.status, 200);
  const ncClock = await request('/api/v4/gai/v5/worlds/nice-city/clock');
  assert.equal(ncClock.status, 200);

  // 5. Bot crawls deduplicate within 60s window, omit ua_sample, and ignore non-GEO paths.
  await request('/llms.txt', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; PerplexityBot/1.0)' } });
  await request('/llms.txt', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; PerplexityBot/1.0)' } });
  await request('/non-existent-random-path', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; PerplexityBot/1.0)' } });
  await request('/llms.txt', { headers: { 'user-agent': 'Mozilla/5.0 Chrome/130.0' } });

  await vaultSink.flush();
  const rawTrace = await fs.readFile(path.join(vaultDir, 'play_telemetry_traces.jsonl'), 'utf8');
  const recorded = rawTrace.trim().split(/\r?\n/).map((line) => JSON.parse(line));

  assert.equal(recorded.length, 2);
  assert.equal(recorded[0].worldSlug, 'polite-coast');
  assert.equal(recorded[0].publicWorldSlug, 'nice-city');
  assert.equal(recorded[0].injectedExtra, undefined);
  assert.equal(recorded[0].consent, null);
  assert.equal(recorded[1].worldSlug, 'perfume-mask');
  assert.equal(recorded[1].world_id, 'portal');
  assert.equal(recorded[1].secretField, undefined);
  assert.equal(recorded[1].consent, null);

  assert.equal(crawls.length, 1);
  assert.equal(crawls[0].bot_name, 'PerplexityBot');
  assert.equal(crawls[0].crawl_path, '/llms.txt');
  assert.equal(crawls[0].ua_sample, undefined);

  // 5. Seed applications align search:google classification, clear stale discoveryDetail, and join by session_id.
  const state = Object.fromEntries(
    ['worlds', 'seedApplications', 'seedAssignments', 'seedInvites', 'users', 'identityContacts', 'agentGrants', 'commits', 'parcels']
      .map((k) => [k, new Map()]),
  );
  const svc = createSeedApplications({
    state,
    options: {},
    identities: { emailOwner: () => null },
    alphabet: 'ABCDEFGH',
    signingSecret: 'test-secret',
    randomToken: () => String(state.seedApplications.size),
    nowIso: () => new Date().toISOString(),
    checkpoint: async () => {},
  });
  const base = { email: 'a@example.com', primaryIntent: 'create', agentReadiness: 'agent_active', playDevice: 'windows' };
  await svc.submit({ ...base, discoverySource: 'ai_assistant', discoveryDetail: 'deepseek' });
  await svc.submit({ ...base, discoverySource: 'friend' });
  assert.equal(svc.list().applications[0].discoveryDetail, null);
  assert.equal(svc.report().byAttribution[0].channel, 'self:friend');

  await svc.submit({ ...base, email: 'b@example.com', referrerHost: 'www.google.com', attributionSessionId: 's_g' });
  assert.equal(svc.report().byAttribution.find((x) => x.channel === 'search:google')?.applications, 1);

  const summary = summarizeGeoTraces(
    [
      ...crawls.map((x) => JSON.stringify(x)),
      ...recorded.map((x) => JSON.stringify(x)),
      JSON.stringify({ event_type: 'world_ready', worldSlug: 'polite-coast', referrer_host: 'www.google.com', session_id: 's_g' }),
      JSON.stringify({ event_type: 'world_switch', worldSlug: 'moon-bay', ai_engine: 'perplexity', session_id: 's_test_1' }),
      JSON.stringify({ event_type: 'apply_view', worldSlug: 'polite-coast', ai_engine: 'perplexity', session_id: 's_test_1' }),
    ],
    { seedApplications: svc.list().applications.map((a) => [a.id, a]) },
  );
  assert.equal(summary.bots[0].bot, 'PerplexityBot');
  assert.equal(summary.worlds.filter((w) => w.world === 'polite-coast').length, 1);
  assert.equal(summary.worlds.find((w) => w.world === 'moon-bay')?.world_switch, 1);
  assert.equal(summary.channels.find((c) => c.channel === 'search:google')?.applications, 1);
  assert.equal(summary.channels.find((c) => c.channel === 'ai:perplexity')?.apply_view, 1);
  assert.equal(summary.channels.find((c) => c.channel === 'ai:perplexity')?.world_switch, 1);
});
