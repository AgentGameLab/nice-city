import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import './isolate-state.mjs';
import { createServer } from '../server.mjs';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { FORBIDDEN_PUBLIC_STRINGS, assertNoInternalLeak } from '../../tools/public-geo-pages.mjs';

const deskRoot = fileURLToPath(new URL('../../', import.meta.url));

test('public GEO routes return 200, valid MIME, JSON-LD, and zero leaked internal copy', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agl-geo-srv-'));
  const ugcStore = await createUgcStore({
    dataDir: dir,
    signingSecret: 'test-geo-secret',
    publicMode: true,
    privateBetaLock: true,
    publicOrigin: 'https://agentgamelab.com',
  });
  const srv = await createServer({
    staticRoot: deskRoot,
    publicMode: true,
    ugcStore,
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${srv.address().port}`;
    const htmlRoutes = [
      '/', '/worlds', '/games', '/publish',
      '/worlds/moon-bay', '/worlds/nice-city', '/worlds/polite-coast', '/worlds/cloud-and-mortals', '/worlds/shanhaijing', '/worlds/perfume-mask',
      '/apply', '/about', '/zh/about', '/moon-bay', '/en/moon-bay', '/zh/moon-bay', '/agents',
    ];
    for (const route of htmlRoutes) {
      const res = await fetch(base + route);
      assert.equal(res.status, 200, `${route} must return 200`);
      assert.match(res.headers.get('content-type') || '', /text\/html/i, `${route} must be text/html`);
      const body = await res.text();
      assert.doesNotThrow(() => assertNoInternalLeak(route, body));
      for (const bad of FORBIDDEN_PUBLIC_STRINGS) {
        assert.equal(body.includes(bad), false, `${route} leaked "${bad}"`);
      }
      assert.match(body, /<meta name="description" content="[^"]{30,}">/i, `${route} missing meta description`);
      assert.match(body, /<link rel="canonical" href="https:\/\/agentgamelab\.com\//i, `${route} missing canonical`);
    }

    // Homepage (Portal Hub) must have valid JSON-LD, only one <h1>, zero Three.js/importmap,
    // real responsive <picture> shots, and strictly 2 live worlds in hero tabs.
    const home = await (await fetch(`${base}/`)).text();
    const h1Count = (home.match(/<h1\b/gi) || []).length;
    assert.equal(h1Count, 1, 'homepage should have exactly one <h1>');
    assert.doesNotMatch(home, /type="importmap"/i, 'portal / must not load 3D importmap');
    assert.match(home, /<picture\b/i, 'portal / must render real responsive <picture> art');
    const heroTabCount = (home.match(/role="tab"/gi) || []).length;
    assert.equal(heroTabCount, 2, 'portal hero should feature only the 2 live worlds');
    assert.doesNotMatch(home, /AgentGameLab\/cloud-and-mortals|AgentGameLab\/shanhaijing/);
    const ldMatch = home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(ldMatch, 'homepage missing JSON-LD');
    const ld = JSON.parse(ldMatch[1]);
    assert.ok(Array.isArray(ld['@graph']) && ld['@graph'].length >= 3);

    // Distinct OG, title, and JSON-LD identity for live worlds (P0-03).
    const moonHtml = await (await fetch(`${base}/worlds/moon-bay`)).text();
    assert.match(moonHtml, /<title>Moon Bay · AgentGameLab<\/title>/);
    assert.match(moonHtml, /og-moon-bay\.png/);
    assert.match(moonHtml, /<link rel="canonical" href="https:\/\/agentgamelab\.com\/worlds\/moon-bay">/);
    const moonLd = JSON.parse(moonHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    assert.equal(moonLd['@graph'].find((n) => n['@type'] === 'WebApplication').name, 'Moon Bay');
    const niceHtml = await (await fetch(`${base}/worlds/nice-city`)).text();
    assert.match(niceHtml, /og-nice-city\.png/);
    assert.match(niceHtml, /<link rel="canonical" href="https:\/\/agentgamelab\.com\/worlds\/nice-city">/);

    // Verified WebP showcase assets served with image/webp MIME (P0-WebP).
    for (const imgRoute of ['/art-desk/dist/shot-step3-drive-jump.webp', '/art-desk/dist/shot-mobile-moonbay-sunny.webp']) {
      const imgRes = await fetch(base + imgRoute);
      assert.equal(imgRes.status, 200, `${imgRoute} must return 200`);
      assert.match(imgRes.headers.get('content-type') || '', /image\/webp/i);
      const buf = await imgRes.arrayBuffer();
      assert.ok(buf.byteLength > 10000, `${imgRoute} should return non-empty image bytes`);
    }

    // Legacy compatibility: public /?world=moon-bay&plot=p_1 -> 302 /worlds/moon-bay?plot=p_1;
    // private /?world=studio-test-abc serves runtime 200 directly (never 302 to 404).
    const legacyWorldRes = await fetch(`${base}/?world=moon-bay&plot=p_1`, { redirect: 'manual' });
    assert.equal(legacyWorldRes.status, 302);
    assert.equal(legacyWorldRes.headers.get('location'), '/worlds/moon-bay?plot=p_1');
    const privateStudioRes = await fetch(`${base}/?world=studio-test-abc`, { redirect: 'manual' });
    assert.equal(privateStudioRes.status, 200);
    assert.match(await privateStudioRes.text(), /type="importmap"/i);

    // Legacy compatibility: /?device_code=TEST serves Nice City runtime directly (200 with importmap).
    const pairingRes = await fetch(`${base}/?device_code=TEST`, { redirect: 'manual' });
    assert.equal(pairingRes.status, 200);
    assert.match(await pairingRes.text(), /type="importmap"/i);

    // Static bilingual fact pages must provide substantial no-JS readable text.
    for (const factRoute of ['/about', '/zh/about', '/moon-bay', '/zh/moon-bay', '/agents']) {
      const html = await (await fetch(base + factRoute)).text();
      const plain = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      assert.ok(plain.length >= 600, `${factRoute} readable text too short (${plain.length})`);
    }

    // Machine-readable files: robots.txt, sitemap.xml, llms.txt.
    const robots = await fetch(`${base}/robots.txt`);
    assert.equal(robots.status, 200);
    assert.match(robots.headers.get('content-type') || '', /text\/plain/i);
    const robotsText = await robots.text();
    assert.match(robotsText, /OAI-SearchBot/);
    assert.match(robotsText, /Disallow:\s*\/api\//);
    assert.match(robotsText, /Sitemap:\s*https:\/\/agentgamelab\.com\/sitemap\.xml/);

    const sitemap = await fetch(`${base}/sitemap.xml`);
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.headers.get('content-type') || '', /application\/xml/i);
    const sitemapText = await sitemap.text();
    assert.match(sitemapText, /<loc>https:\/\/agentgamelab\.com\/worlds\/moon-bay<\/loc>/);
    assert.match(sitemapText, /<loc>https:\/\/agentgamelab\.com\/worlds\/nice-city<\/loc>/);
    assert.match(sitemapText, /<loc>https:\/\/agentgamelab\.com\/worlds\/cloud-and-mortals<\/loc>/);
    assert.match(sitemapText, /<loc>https:\/\/agentgamelab\.com\/worlds\/shanhaijing<\/loc>/);
    assert.match(sitemapText, /<loc>https:\/\/agentgamelab\.com\/worlds\/perfume-mask<\/loc>/);
    assert.match(sitemapText, /<loc>https:\/\/agentgamelab\.com\/publish<\/loc>/);

    const llms = await fetch(`${base}/llms.txt`);
    assert.equal(llms.status, 200);
    assert.match(llms.headers.get('content-type') || '', /text\/plain/i);
    const llmsText = await llms.text();
    assert.match(llmsText, /\/worlds\/moon-bay\/skill\.md/);
    assert.match(llmsText, /Vice City/);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('seed applications accept discoverySource, reject invalid values, and report byCampaign + targetWorldWorkSubmitted', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'agl-geo-seed-'));
  const store = await createUgcStore({
    dataDir: dir,
    signingSecret: 'test-geo-seed-secret',
    publicMode: true,
    privateBetaLock: true,
    publicOrigin: 'https://agentgamelab.com',
  });
  try {
    // Reject invalid discoverySource
    await assert.rejects(
      () => store.seedApplications.submit({
        email: 'bad@example.com',
        primaryIntent: 'create',
        agentReadiness: 'agent_active',
        playDevice: 'mac',
        entryWorld: 'moon-bay',
        campaign: 'geo_zh_zhihu_01',
        discoverySource: 'invalid_source',
      }),
      /Invalid seed application/,
    );

    // Accept valid discoverySource
    const res = await store.seedApplications.submit({
      email: 'creator@example.com',
      primaryIntent: 'create',
      agentReadiness: 'agent_active',
      playDevice: 'mac',
      entryWorld: 'moon-bay',
      campaign: 'geo_zh_zhihu_01',
      discoverySource: 'ai_assistant',
    });
    assert.equal(res.accepted, true);

    const listed = store.seedApplications.list();
    assert.equal(listed.summary.discoverySource.ai_assistant, 1);
    assert.equal(listed.summary.campaign.geo_zh_zhihu_01, 1);

    const report = store.seedApplications.report();
    assert.ok(Array.isArray(report.byCampaign));
    const bucket = report.byCampaign.find((b) => b.campaign === 'geo_zh_zhihu_01');
    assert.ok(bucket, 'byCampaign should contain geo_zh_zhihu_01');
    assert.equal(bucket.applications, 1);
    assert.equal(bucket.targetWorldWorkSubmitted, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
