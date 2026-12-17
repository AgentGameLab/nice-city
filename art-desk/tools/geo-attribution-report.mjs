#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const asJson = args.includes('--json');
const days = Math.max(1, Number(arg('--days', '7')) || 7);
const vaultDir = arg('--vault', process.env.UGC_VAULT_DIR || '/srv/agentgamelab/private-vault');
const traceFile = arg('--file', path.join(vaultDir, 'play_telemetry_traces.jsonl'));
const botFile = arg('--bots', path.join(vaultDir, 'geo_bot_crawls.jsonl'));
const stateFile = arg('--state', '');

const WORLD_ALIASES = new Map([['nice-city', 'polite-coast']]);
const SEARCH_HOST_RULES = [
  ['google', /(^|\.)google\.[a-z.]+$/i],
  ['bing', /(^|\.)bing\.com$/i],
  ['baidu', /(^|\.)baidu\.com$/i],
  ['duckduckgo', /(^|\.)duckduckgo\.com$/i],
];

function classifyChannel(rec) {
  const ai = String(rec.ai_engine || '').trim();
  if (ai) return `ai:${ai}`;
  const camp = String(rec.campaign_id || '').trim();
  if (camp) return `campaign:${camp}`;
  const src = String(rec.utm_source || rec.platform || '').trim();
  if (src) return `utm:${src}`;
  const ref = String(rec.referrer_host || '').trim().toLowerCase();
  if (ref) {
    for (const [engine, re] of SEARCH_HOST_RULES) {
      if (re.test(ref)) return `search:${engine}`;
    }
    return `ref:${ref}`;
  }
  return '(direct)';
}

export function summarizeGeoTraces(lines, { sinceMs = 0, seedApplications = [] } = {}) {
  const bots = new Map();
  const channels = new Map();
  const worlds = new Map();
  const sessionToChannel = new Map();
  let totalParsed = 0;

  const ensureChannel = (key) => {
    let c = channels.get(key);
    if (!c) {
      c = {
        channel: key,
        sessions: new Set(),
        portal_view: 0,
        subpage_view: 0,
        world_select: 0,
        world_enter_click: 0,
        world_ready: 0,
        apply_view: 0,
        applications: 0,
        handbook_flip: 0,
        world_switch: 0,
        tide_slider_play: 0,
        copy_desktop_link: 0,
        auto_enter_3d: 0,
        share_x_click: 0,
      };
      channels.set(key, c);
    }
    return c;
  };

  for (const raw of lines) {
    if (!raw || !raw.trim()) continue;
    let rec;
    try { rec = JSON.parse(raw); } catch { continue; }
    const tsMs = Date.parse(rec.receivedAt || rec.recorded_at || rec.ts || '');
    if (sinceMs && Number.isFinite(tsMs) && tsMs < sinceMs) continue;
    totalParsed++;

    const ev = String(rec.event_type || rec.eventType || rec.kind || rec.type || '').toLowerCase();
    if (ev === 'bot_crawl') {
      const bot = String(rec.bot_name || 'unknown');
      const p = String(rec.crawl_path || '/');
      const k = `${bot}::${p}`;
      const row = bots.get(k) || { bot, path: p, hits: 0, ok200: 0, lastSeen: '' };
      row.hits++;
      if (Number(rec.status_code) === 200) row.ok200++;
      const t = String(rec.receivedAt || rec.recorded_at || '');
      if (t > row.lastSeen) row.lastSeen = t;
      bots.set(k, row);
      continue;
    }

    if (!['portal_view', 'subpage_view', 'world_select', 'world_enter_click', 'world_ready', 'world_switch', 'apply_view', 'share_x_click', 'handbook_flip', 'tide_slider_play', 'copy_desktop_link', 'auto_enter_3d'].includes(ev)) {
      continue;
    }

    const chKey = classifyChannel(rec);
    const ch = ensureChannel(chKey);
    ch[ev]++;
    if (rec.session_id) {
      const sid = String(rec.session_id);
      ch.sessions.add(sid);
      if (!sessionToChannel.has(sid)) sessionToChannel.set(sid, chKey);
    }

    const rawWorld = String(rec.worldSlug || rec.publicWorldSlug || 'portal').trim();
    const w = WORLD_ALIASES.get(rawWorld) || rawWorld || 'portal';
    const wr = worlds.get(w) || { world: w, portal_view: 0, world_enter_click: 0, world_ready: 0, world_switch: 0, apply_view: 0 };
    if (ev in wr) wr[ev]++;
    worlds.set(w, wr);
  }

  for (const rawApp of seedApplications || []) {
    const app = Array.isArray(rawApp) ? rawApp[1] : rawApp;
    if (!app || typeof app !== 'object') continue;
    const tsMs = Date.parse(app.createdAt || '');
    if (sinceMs && Number.isFinite(tsMs) && tsMs < sinceMs) continue;
    const sid = app.attributionSessionId ? String(app.attributionSessionId) : '';
    const chKey = (sid && sessionToChannel.get(sid)) || classifyChannel({
      ai_engine: app.aiEngine,
      campaign_id: app.campaign,
      utm_source: app.utmSource,
      referrer_host: app.referrerHost,
    });
    const ch = ensureChannel(chKey);
    ch.applications++;
    if (sid) ch.sessions.add(sid);
  }

  return {
    totalParsed,
    bots: [...bots.values()].sort((a, b) => b.hits - a.hits),
    channels: [...channels.values()]
      .map(({ sessions, ...rest }) => ({ ...rest, unique_sessions: sessions.size }))
      .sort((a, b) => (b.portal_view + b.subpage_view + b.world_ready + b.apply_view) - (a.portal_view + a.subpage_view + a.world_ready + a.apply_view)),
    worlds: [...worlds.values()].sort((a, b) => (b.portal_view + b.world_ready + b.apply_view) - (a.portal_view + a.world_ready + a.apply_view)),
  };
}

const isCli = Boolean(process.argv[1]) && (
  import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` ||
  process.argv[1].endsWith('geo-attribution-report.mjs')
);

if (isCli) {
  const lines = [];
  if (fs.existsSync(traceFile)) lines.push(...fs.readFileSync(traceFile, 'utf8').split(/\r?\n/));
  if (fs.existsSync(botFile)) lines.push(...fs.readFileSync(botFile, 'utf8').split(/\r?\n/));
  if (!lines.length && !fs.existsSync(traceFile) && !fs.existsSync(botFile)) {
    console.error(`[geo-report] no trace files found at ${traceFile} or ${botFile}`);
    process.exit(1);
  }
  const sinceMs = Date.now() - days * 86400 * 1000;
  let seedApplications = [];
  if (stateFile && fs.existsSync(stateFile)) {
    try {
      const snap = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      if (Array.isArray(snap?.seedApplications)) seedApplications = snap.seedApplications;
    } catch {}
  }
  const report = summarizeGeoTraces(lines, { sinceMs, seedApplications });
  if (asJson) {
    console.log(JSON.stringify({ days, traceFile, botFile, ...report }, null, 2));
  } else {
    console.log(`=== AgentGameLab GEO Provenance Report (last ${days}d) ===`);
    console.log(`Traces: ${traceFile} | Bots: ${botFile} (records scanned: ${report.totalParsed})\n`);
    console.log('--- 1. AI & Search Bot Crawls ---');
    if (!report.bots.length) console.log('  (no bot_crawl records yet)');
    for (const b of report.bots) {
      console.log(`  ${b.bot.padEnd(16)} ${b.path.padEnd(28)} hits=${b.hits} ok200=${b.ok200} last=${b.lastSeen}`);
    }
    console.log('\n--- 2. Attribution Channels Funnel ---');
    if (!report.channels.length) console.log('  (no funnel records yet)');
    for (const c of report.channels) {
      console.log(`  ${c.channel.padEnd(26)} sessions=${String(c.unique_sessions).padEnd(4)} portal=${c.portal_view} sub=${c.subpage_view} flip=${c.handbook_flip} warp=${c.world_switch} tide=${c.tide_slider_play} copy=${c.copy_desktop_link} auto3d=${c.auto_enter_3d} enter=${c.world_enter_click} ready=${c.world_ready} apply=${c.apply_view} apps=${c.applications}`);
    }
    console.log('\n--- 3. World Breakdown (Canonical) ---');
    for (const w of report.worlds) {
      console.log(`  ${w.world.padEnd(20)} portal=${w.portal_view} enter=${w.world_enter_click} ready=${w.world_ready} warp=${w.world_switch} apply=${w.apply_view}`);
    }
  }
}
