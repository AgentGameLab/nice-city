#!/usr/bin/env node
import { INDEXNOW_KEY } from './public-geo-pages.mjs';

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const host = 'agentgamelab.com';
const origin = `https://${host}`;
const keyLocation = `${origin}/${INDEXNOW_KEY}.txt`;
const sitemapUrl = `${origin}/sitemap.xml`;

async function main() {
  const keyRes = await fetch(keyLocation);
  const keyText = (await keyRes.text()).trim();
  if (keyRes.status !== 200 || keyText !== INDEXNOW_KEY) {
    console.error(`[indexnow] key verification failed: status=${keyRes.status} url=${keyLocation}`);
    process.exit(1);
  }

  const smRes = await fetch(sitemapUrl);
  if (!smRes.ok) {
    console.error(`[indexnow] failed to fetch sitemap: status=${smRes.status}`);
    process.exit(1);
  }
  const xml = await smRes.text();
  const urlList = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()).filter(Boolean);
  if (!urlList.includes(`${origin}/llms.txt`)) urlList.push(`${origin}/llms.txt`);
  if (!urlList.includes(`${origin}/skill.md`)) urlList.push(`${origin}/skill.md`);
  if (!urlList.includes(`${origin}/worlds/moon-bay/skill.md`)) urlList.push(`${origin}/worlds/moon-bay/skill.md`);

  const payload = { host, key: INDEXNOW_KEY, keyLocation, urlList };
  if (dryRun) {
    console.log(JSON.stringify({ dryRun: true, count: urlList.length, payload }, null, 2));
    return;
  }

  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload),
  });
  const body = await res.text();
  console.log(JSON.stringify({ ok: res.status === 200 || res.status === 202, status: res.status, submitted: urlList.length, body: body.slice(0, 200) }));
  if (res.status !== 200 && res.status !== 202) process.exit(1);
}

main().catch((err) => {
  console.error('[indexnow] error:', err.message);
  process.exit(1);
});
