import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { root, desk, ensureDirs, stateDir, scenesDir, atomicWrite, isSceneId } from './lib/common.mjs';
import { getScene, listHistory, readSceneRev, rollbackScene, submitOps, undo, redo } from './lib/store.mjs';
import { createTicket, getTicket, listTickets, reapExpiredLeases, status, readCachedFile } from './lib/tickets.mjs';
import { listScenes, listBases, createScene } from './lib/library.mjs';
import { withLock } from './lib/lock.mjs';
import { readCatalog, readSceneModels, solvePlan } from './lib/solver.mjs';
import { prepareTerrainPlan } from './lib/terrain.mjs';
import { createAuthService } from './lib/auth.mjs';
import { buildWorkzoneEvent, createGaiHandler } from './lib/gai.mjs';
import { createVaultSink } from './lib/vault-sink.mjs';
import { createUgcStore } from './lib/ugc-store.mjs';
import { createUgcRouter } from './lib/ugc-router.mjs';

const send = (response, code, body, extraHeaders = {}) => {
  response.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extraHeaders });
  response.end(JSON.stringify(body));
};
const noShot = { ok: false, reason: 'no_client_timeout' };
const shotName = (name) => typeof name === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(name);
const planName = /^[a-z0-9][a-z0-9-]{0,40}$/;
const catalogFile = path.join(desk, 'assets', 'catalog.json');
const plansDir = path.join(desk, 'plans');
const PRESENCE_TTL_MS = 30_000;
const AGENT_ONLINE_TTL_MS = 45_000;

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('JSON 请求体无效'), { status: 400 });
  }
}

// Keep in sync with cli.mjs solve --commit.
function settingsOps(settings, prefix = '') {
  if (settings === undefined) return [];
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error('plan.env / plan.camera 必须是对象');
  return Object.entries(settings).flatMap(([key, value]) => {
    if (!key || key.includes('.') || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error(`设置键无效: ${key}`);
    const p = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length && p !== 'camera') {
      return settingsOps(value, p);
    }
    return [{ op: 'env', path: p, value }];
  });
}

function safeFile(requestPath, publicMode, hasDist) {
  let pathname;
  try { pathname = decodeURIComponent(requestPath); } catch { return null; }
  if (pathname === '/wishdesk-connect.mjs' || pathname === '/art-desk/tools/wishdesk-connect.mjs') {
    return 'tools/wishdesk-connect.mjs';
  }
  if (pathname === '/wishdesk-contract.mjs' || pathname === '/art-desk/tools/wishdesk-contract.mjs') {
    return 'tools/wishdesk-contract.mjs';
  }
  if (pathname === '/creator-guide.md') return 'docs/creator-guide.md';
  if (pathname === '/pack-guide.md') return 'docs/pack-guide.md';
  if (pathname === '/haven-guide.md') return 'docs/haven-guide.md';
  if (pathname === '/harbor-recipe.mjs') return 'tools/harbor-recipe.mjs';
  if (pathname === '/moon-bay-recipe.mjs') return 'worlds/moon-bay/recipe.mjs';
  if (pathname === '/moon-bay-guide.md') return 'worlds/moon-bay/README.md';
  if (pathname === '/world-template.mjs') return 'tools/world-template.mjs';
  if (pathname === '/blender-assembly.md') return 'docs/blender-assembly.md';
  if (pathname === '/blender-assembly.py') return 'tools/blender-assembly.py';
  if (pathname === '/blender-assembly-example.py') return 'tools/blender-assembly-example.py';
  if (pathname === '/wishdesk-pack.mjs') return 'tools/wishdesk-pack.mjs';
  if (pathname === '/star-tide.mjs') return 'tools/star-tide.mjs';
  if (['/apply', '/apply/', '/art-desk/apply.html'].includes(pathname)) {
    return publicMode && hasDist ? 'dist/apply.html' : 'apply.html';
  }
  if (pathname === '/worlds' || pathname === '/worlds/') return 'dist/worlds.html';
  if (pathname === '/games' || pathname === '/games/') return 'dist/games.html';
  if (pathname === '/publish' || pathname === '/publish/') return 'dist/publish.html';
  if (pathname === '/worlds/nice-city' || pathname === '/worlds/nice-city/'
      || pathname === '/worlds/polite-coast' || pathname === '/worlds/polite-coast/') {
    return publicMode && hasDist ? 'dist/index.html' : 'index.html';
  }
  if (pathname === '/worlds/moon-bay' || pathname === '/worlds/moon-bay/') {
    return publicMode && hasDist ? 'dist/index-moon-bay.html' : 'index.html';
  }
  if (pathname === '/worlds/cloud-and-mortals' || pathname === '/worlds/cloud-and-mortals/') {
    return 'dist/world-cloud-and-mortals.html';
  }
  if (pathname === '/worlds/shanhaijing' || pathname === '/worlds/shanhaijing/') {
    return 'dist/world-shanhaijing.html';
  }
  if (pathname === '/worlds/perfume-mask' || pathname === '/worlds/perfume-mask/') {
    return 'dist/world-perfume-mask.html';
  }
  if (pathname === '/about' || pathname === '/about/' || pathname === '/en/about' || pathname === '/en/about/') {
    return 'dist/about.html';
  }
  if (pathname === '/zh/about' || pathname === '/zh/about/') return 'dist/zh-about.html';
  if (pathname === '/moon-bay' || pathname === '/moon-bay/' || pathname === '/en/moon-bay' || pathname === '/en/moon-bay/') {
    return 'dist/moon-bay.html';
  }
  if (pathname === '/zh/moon-bay' || pathname === '/zh/moon-bay/') return 'dist/zh-moon-bay.html';
  if (pathname === '/agents' || pathname === '/agents/' || pathname === '/bring-your-agent' || pathname === '/bring-your-agent/') {
    return 'dist/agents.html';
  }
  if (pathname === '/llms.txt') return 'dist/llms.txt';
  if (pathname === '/robots.txt') return 'dist/robots.txt';
  if (pathname === '/sitemap.xml') return 'dist/sitemap.xml';
  if (pathname === '/a9e4c71d2f804b6ea135d892c4f67b0e.txt') return 'dist/a9e4c71d2f804b6ea135d892c4f67b0e.txt';
  if (pathname === '/') {
    return publicMode && hasDist ? 'dist/portal.html' : 'index.html';
  }
  if (pathname === '/art-desk/' || pathname === '/art-desk/index.html') {
    return publicMode && hasDist ? 'dist/index.html' : 'index.html';
  }
  if (!pathname.startsWith('/art-desk/') || /[\\:%\x00-\x1f\x7f]/.test(pathname)) return null;
  const relative = pathname.slice('/art-desk/'.length);
  const segments = relative.split('/');
  if (segments.some((segment) => !segment || /^[. ]|[. ]$|^mama-|^(?:docs|deploy|pipelines|server|skills|tools|plans|polyfork|teardown-vault)$/i.test(segment)
    || /\.(?:map|md)$/i.test(segment))) return null;
  const allowed = relative === 'desk.css'
    || /^dist\/.+\.(?:js|css|html|svg|png|webp)$/i.test(relative)
    || ((!publicMode || !hasDist) && relative.startsWith('src/'))
    || /^vendor\/.+\.(?:js|mjs|css|wasm)$/i.test(relative)
    || relative === 'assets/catalog.json'
    || /^assets\/(?:kaykit-[^/]+|kenney-[^/]+|showcase)\/.+/.test(relative)
    || relative === 'scenes/polite-coast.json'
    || (!publicMode && /^scenes\/[a-z0-9-]+\.json$/i.test(relative))
    || /^bases\/[a-z0-9-]+\.json$/.test(relative);
  return allowed ? relative : null;
}

// Public bundles carry a content hash in their name (see tools/build-public-web.mjs), so they never change.
const HASHED_BUNDLE = /^dist\/(?:desk|app|apply)\.[0-9a-f]{16}\.(?:js|css)$/;
const STATIC_TAG_LIMIT = 4096;
const staticCacheControl = (relative) => HASHED_BUNDLE.test(relative) ? 'public, max-age=31536000, immutable' : 'no-cache';

// If-None-Match uses weak comparison; proxies that compress (nginx gzip) weaken strong tags.
function etagMatches(header, etag) {
  if (typeof header !== 'string' || !header) return false;
  const opaque = etag.replace(/^W\//, '');
  return header.split(',').some((candidate) => {
    const tag = candidate.trim();
    return tag === '*' || tag.replace(/^W\//, '') === opaque;
  });
}

const mime = (file) => ({
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.py': 'text/plain; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.ogg': 'audio/ogg',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
}[path.extname(file)] || 'application/octet-stream');

export async function createServer(options = {}) {
  const originKey = Buffer.from(options.originKey ?? '');
  const publicMode = options.publicMode ?? options.ugcStore?.publicFeatures().publicMode ?? (process.env.UGC_PUBLIC_MODE === '1');
  if (!publicMode) await ensureDirs();
  const auth = publicMode ? null : createAuthService(options);
  const staticRoot = await fs.realpath(desk);
  const distIndex = path.join(staticRoot, 'dist', 'index.html');
  // ETags are content hashes, recomputed only when a file's size, mtime or inode changes.
  const staticTags = new Map();
  const vaultSink = options.vaultSink || createVaultSink({
    dir: process.env.UGC_VAULT_DIR || path.join(stateDir, 'private-vault'),
  });
  const ugcStore = options.ugcStore || createUgcStore({
    ...options,
    publicMode,
    snapshotPath: options.ugcSnapshotPath ?? path.join(process.env.UGC_STATE_DIR || stateDir, 'ugc-v4-store.json'),
    vaultSink,
  });
  const ugcRouter = createUgcRouter({
    store: ugcStore,
    vaultSink,
    broadcastPublic: (ev) => broadcast(ev),
  });
  const clients = new Set(); // { response, sceneId, clientSessionId }
  const broadcast = (event) => {
    const line = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of clients) {
      if (!client.response.destroyed && !client.response.writableEnded) {
        client.response.write(line);
      }
    }
  };

  const shots = new Map();
  const revisions = new Map();
  const historyCache = new Map();
  const catalogCache = new Map();
  const planCache = new Map();
  const presenceMap = new Map(); // clientSessionId -> { clientSessionId, userId, name, color, sceneId, selectedNodeIds, draggingNodeId, camera, updatedAt }
  const agentLastSeen = new Map(); // agentId -> timestamp ms
  const agentLastRequest = new Map(); // agentId -> { at, sceneId }
  const agentStreamCounts = new Map(); // agentId -> Map<sceneId, count>
  let lastAlive;
  let lastTickets;
  let agentStatusTickets = [];
  let lastAgentStatusSig = '';
  let refreshing = Promise.resolve();

  function getPresenceUsers(sceneId) {
    const now = Date.now();
    const out = [];
    for (const entry of presenceMap.values()) {
      if (now - entry.updatedAt > PRESENCE_TTL_MS) continue;
      if (sceneId && entry.sceneId !== sceneId) continue;
      out.push({
        clientSessionId: entry.clientSessionId,
        userId: entry.userId,
        name: entry.name,
        color: entry.color,
        sceneId: entry.sceneId,
        selectedNodeIds: entry.selectedNodeIds,
        draggingNodeId: entry.draggingNodeId,
        camera: entry.camera,
        updatedAt: new Date(entry.updatedAt).toISOString(),
      });
    }
    return out;
  }

  function isAgentOnline(agentId, now = Date.now()) {
    const recent = agentLastRequest.get(agentId);
    return Boolean(agentStreamCounts.get(agentId)?.size || (recent && now - recent.at <= AGENT_ONLINE_TTL_MS));
  }

  function buildAgentStatuses(tickets = []) {
    const now = Date.now();
    return auth.listAgents().map((a) => {
      const active = tickets.find((t) => t.status === 'claimed' && t.targetAgentId === a.agentId);
      const seen = agentLastSeen.get(a.agentId);
      const recent = agentLastRequest.get(a.agentId);
      const streamScenes = agentStreamCounts.get(a.agentId);
      const scenes = new Set(streamScenes?.keys());
      if (recent && now - recent.at > AGENT_ONLINE_TTL_MS) agentLastRequest.delete(a.agentId);
      else if (recent?.sceneId) scenes.add(recent.sceneId);
      return {
        agentId: a.agentId,
        name: a.name,
        ownerUserId: a.ownerUserId,
        ownerName: a.ownerName,
        ownerColor: a.ownerColor,
        online: isAgentOnline(a.agentId, now),
        scenes: [...scenes].sort(),
        lastSeenAt: seen !== undefined ? new Date(seen).toISOString() : null,
        activeTicketId: active?.id ?? null,
      };
    });
  }

  function maybeBroadcastAgentStatus() {
    const agents = buildAgentStatuses(agentStatusTickets);
    const sig = JSON.stringify(agents.map((a) => [a.agentId, a.online, a.activeTicketId, a.scenes]));
    if (sig !== lastAgentStatusSig) {
      lastAgentStatusSig = sig;
      broadcast({ type: 'agent_status', agents });
    }
    return agents;
  }

  function markAgentSeen(agentId, sceneId) {
    if (!agentId) return;
    const at = Date.now();
    agentLastSeen.set(agentId, at);
    agentLastRequest.set(agentId, { at, sceneId });
    maybeBroadcastAgentStatus();
  }

  function onStreamOpen(agentId, sceneId) {
    const counts = agentStreamCounts.get(agentId) ?? new Map();
    counts.set(sceneId, (counts.get(sceneId) ?? 0) + 1);
    agentStreamCounts.set(agentId, counts);
    agentLastSeen.set(agentId, Date.now());
    maybeBroadcastAgentStatus();
  }

  function onStreamClose(agentId, sceneId) {
    const counts = agentStreamCounts.get(agentId);
    if (!counts?.has(sceneId)) return;
    const next = counts.get(sceneId) - 1;
    if (next === 0) counts.delete(sceneId);
    else counts.set(sceneId, next);
    if (!counts.size) agentStreamCounts.delete(agentId);
    agentLastSeen.set(agentId, Date.now());
    maybeBroadcastAgentStatus();
  }

  const gai = !publicMode && createGaiHandler({
    auth,
    readBody: body,
    broadcast,
    getPresenceUsers,
    markAgentSeen,
    onStreamOpen,
    onStreamClose,
    onSceneRev: (sceneId, rev) => revisions.set(sceneId, rev),
    settingsOps,
  });

  function pruneExpiredPresence() {
    const now = Date.now();
    const touchedScenes = new Set();
    for (const [sid, entry] of presenceMap.entries()) {
      if (now - entry.updatedAt > PRESENCE_TTL_MS) {
        presenceMap.delete(sid);
        if (entry.sceneId) touchedScenes.add(entry.sceneId);
      }
    }
    for (const sceneId of touchedScenes) {
      broadcast({ type: 'presence', sceneId, users: getPresenceUsers(sceneId) });
    }
  }

  function refresh() {
    const next = refreshing.then(async () => {
      const released = await reapExpiredLeases();
      for (const t of released) {
        broadcast({ type: 'ticket', id: t.id, status: t.status });
        broadcast(buildWorkzoneEvent(t));
      }

      const tickets = await listTickets(undefined, { limit: Infinity });
      const { sessionAlive } = await status(tickets.slice(0, 50));
      if (sessionAlive !== lastAlive) broadcast({ type: 'status', sessionAlive });
      lastAlive = sessionAlive;
      const signature = tickets.map((ticket) => `${ticket.id}:${ticket.status}:${ticket.progressText || ''}`).join(',');
      if (lastTickets !== undefined && signature !== lastTickets) {
        broadcast({ type: 'ticket' });
        await gai.notifyStreams();
      }
      lastTickets = signature;

      agentStatusTickets = tickets;
      maybeBroadcastAgentStatus();
      pruneExpiredPresence();

      const names = await fs.readdir(stateDir).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      const seen = new Set();
      for (const name of names) {
        const match = /^([a-z][a-z0-9-]*)\.history\.json$/.exec(name);
        if (!match) continue;
        const sceneId = match[1];
        const rev = await readCachedFile(historyCache, path.join(stateDir, name), () => readSceneRev(sceneId));
        if (!rev) continue;
        seen.add(sceneId);
        if (rev !== revisions.get(sceneId)) {
          broadcast({ type: 'scene', sceneId, rev });
          await gai.notifyStreams(sceneId);
        }
        revisions.set(sceneId, rev);
      }
      for (const id of revisions.keys()) {
        if (seen.has(id)) continue;
        revisions.delete(id);
        historyCache.delete(path.join(stateDir, `${id}.history.json`));
      }
    });
    refreshing = next.catch(() => {}); // 后续通知可以重试
    return next;
  }
  if (!publicMode) await refresh();

  async function listPlans() {
    const entries = await fs.readdir(plansDir, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const files = new Map();
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const id = entry.name.slice(0, -5);
      if (planName.test(id)) files.set(path.join(plansDir, entry.name), id);
    }
    for (const file of planCache.keys()) if (!files.has(file)) planCache.delete(file);
    const plans = await Promise.all([...files].map(([file, id]) => readCachedFile(planCache, file, async () => {
      const plan = JSON.parse(await fs.readFile(file, 'utf8'));
      const items = Array.isArray(plan.items) ? plan.items : [];
      const itemCount = items.reduce((total, item) => total + (Number.isInteger(item?.count) && item.count > 0 ? item.count : 1), 0);
      const summary = plan.region?.width && plan.region?.depth
        ? `${plan.region.width}×${plan.region.depth}m · ${itemCount} 件` : `${itemCount} 件`;
      return {
        id, name: plan.name ?? plan.group?.name ?? id,
        summary: typeof plan.summary === 'string' ? plan.summary : summary,
        itemCount, targetScene: plan.targetScene ?? null,
      };
    })));
    return plans.filter(Boolean).sort((a, b) => a.id.localeCompare(b.id));
  }

  async function applyPlan(request, response, actor) {
    const { sceneId, planId, seed } = (await body(request)) ?? {};
    if (!isSceneId(sceneId)) return send(response, 400, { error: 'sceneId 无效' });
    if (typeof planId !== 'string' || !planName.test(planId)) return send(response, 400, { error: 'planId 无效' });
    if (seed !== undefined && typeof seed !== 'string' && !Number.isFinite(seed)) {
      return send(response, 400, { error: 'seed 必须是字符串或有限数值' });
    }

    const rawPlan = await fs.readFile(path.join(plansDir, `${planId}.json`), 'utf8').catch((error) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (rawPlan === undefined) return send(response, 404, { error: '配方不存在' });
    const parsedPlan = JSON.parse(rawPlan);
    const plan = seed !== undefined ? { ...parsedPlan, seed } : parsedPlan;
    const { batch, rev, report } = await withLock(async () => {
      const { scene, rev: currentRev } = await getScene(sceneId);
      const prep = await prepareTerrainPlan(scene, plan);
      const { ops, report: solveReport } = solvePlan(scene, prep.plan, await readCatalog(), await readSceneModels(scene));
      const heroes = new Set((plan.items ?? []).filter((item) => item.role === 'hero').map((item) => item.ref));
      for (const op of ops) if (op.node?.kind === 'asset' && heroes.has(op.node.name)) op.node.role = 'hero';
      const merged = [...prep.preOps, ...prep.finish(ops), ...settingsOps(plan.env), ...settingsOps(plan.camera, 'camera')];
      return { batch: merged, rev: currentRev, report: solveReport };
    });

    const result = await submitOps({
      sceneId,
      ops: batch,
      baseRev: rev,
      source: 'desk',
      label: plan.group?.name || plan.name || planId,
      authorId: actor?.userId ?? null,
      authorName: actor?.name ?? null,
    }, { strictBaseRev: true });
    if (result.conflict) return send(response, 409, { error: '场景 revision 已变更', rev: result.rev });
    revisions.set(sceneId, result.rev);
    broadcast({ type: 'scene', sceneId, rev: result.rev });
    await gai.notifyStreams(sceneId);
    return send(response, 200, { ok: true, rev: result.rev, placed: report.placed, dropped: report.dropped, lint: report.lint });
  }

  async function requestShot(request, response) {
    const { sceneId, name, contactSheet = false, timeout = 2500, targetClientSessionId = null, ticketId = null } = await body(request);
    if (!isSceneId(sceneId) || (name !== undefined && !shotName(name)) || typeof contactSheet !== 'boolean' ||
        !Number.isInteger(timeout) || timeout < 1 || timeout > 2_147_483_647) {
      return send(response, 400, { error: '截图请求参数无效' });
    }
    let resolvedTargetSession = typeof targetClientSessionId === 'string' && targetClientSessionId ? targetClientSessionId : null;
    if (!resolvedTargetSession && ticketId) {
      try {
        const t = await getTicket(ticketId);
        resolvedTargetSession = t.clientSessionId ?? null;
      } catch {
        // 忽略无效 ticketId，回退广播
      }
    }
    // 跨进程提交先推场景更新，再通知页面截图。
    await refresh();
    if (response.destroyed) return;
    const requestId = randomUUID();
    const filename = name ?? requestId;
    if ([...shots.values()].some((shot) => shot.filename === filename)) {
      return send(response, 409, { error: '同名截图正在生成' });
    }
    const result = await new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timer);
        response.off('close', closed);
        shots.delete(requestId);
        resolve(value);
      };
      const closed = () => finish(noShot);
      const timer = setTimeout(closed, timeout);
      response.once('close', closed);
      shots.set(requestId, { filename, finish });
      const shotEvent = { type: 'shot_request', requestId, sceneId, contactSheet };
      if (resolvedTargetSession) shotEvent.targetClientSessionId = resolvedTargetSession;
      broadcast(shotEvent);
    });
    if (!response.destroyed) return send(response, 200, result);
  }

  async function receiveShot(request, response) {
    const { requestId, data, dataUrl = data, telemetry = null } = await body(request);
    const shot = shots.get(requestId);
    if (!shot || shot.saving) return send(response, 404, { error: '截图请求不存在或已结束' });
    const match = typeof dataUrl === 'string' && /^data:image\/png;base64,([a-z0-9+/]+={0,2})$/i.exec(dataUrl);
    if (!match) return send(response, 400, { error: '截图需要 PNG data URL' });
    const png = Buffer.from(match[1], 'base64');
    if (!png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
      return send(response, 400, { error: 'PNG 文件头无效' });
    }
    shot.saving = true;
    const dir = path.join(stateDir, 'shots');
    const file = path.join(dir, `${shot.filename}.png`);
    const telemetryFile = path.join(dir, `${shot.filename}.json`);
    try {
      await atomicWrite(file, png);
      await atomicWrite(telemetryFile, `${JSON.stringify(telemetry, null, 2)}\n`);
    } catch (error) {
      shot.finish({ ok: false, reason: 'save_failed' });
      throw error;
    }
    const result = { ok: true, requestId, file, telemetryFile };
    shot.finish(result);
    return send(response, 200, result);
  }

  const AI_BOT_RULES = [
    ['OAI-SearchBot', /OAI-SearchBot/i],
    ['ChatGPT-User', /ChatGPT-User/i],
    ['GPTBot', /GPTBot/i],
    ['PerplexityBot', /PerplexityBot/i],
    ['ClaudeBot', /ClaudeBot|anthropic-ai/i],
    ['Googlebot', /Googlebot/i],
    ['Bingbot', /Bingbot/i],
    ['Bytespider', /Bytespider/i],
    ['Applebot', /Applebot/i],
    ['CCBot', /CCBot/i],
    ['cohere-ai', /cohere-ai/i],
    ['Meta-ExternalAgent', /Meta-ExternalAgent/i],
  ];
  const GEO_CRAWL_PATHS = new Set([
    '/', '/llms.txt', '/robots.txt', '/sitemap.xml', '/skill.md',
    '/worlds', '/games', '/publish', '/about', '/zh/about', '/en/about', '/agents', '/apply',
    '/worlds/moon-bay', '/worlds/nice-city', '/worlds/polite-coast', '/worlds/moon-bay/skill.md',
    '/worlds/cloud-and-mortals', '/worlds/shanhaijing', '/worlds/perfume-mask',
  ]);
  const botCrawlDir = process.env.UGC_VAULT_DIR || path.join(stateDir, 'private-vault');
  const botCrawlFile = path.join(botCrawlDir, 'geo_bot_crawls.jsonl');
  const botWindowSeen = new Map();
  let botWindowStart = 0;
  let botWindowCount = 0;
  function detectCrawlBot(ua) {
    if (!ua) return '';
    for (const [name, re] of AI_BOT_RULES) if (re.test(ua)) return name;
    return '';
  }
  function recordGeoBotCrawl(entry) {
    const now = Date.now();
    if (now - botWindowStart >= 60_000) {
      botWindowStart = now;
      botWindowCount = 0;
      botWindowSeen.clear();
    }
    if (botWindowCount >= 60) return;
    const dedupKey = `${entry.bot_name}::${entry.crawl_path}::${entry.status_code}`;
    if (botWindowSeen.has(dedupKey)) return;
    botWindowSeen.set(dedupKey, now);
    botWindowCount++;
    if (typeof options.botCrawlSink === 'function') {
      try { options.botCrawlSink(entry); } catch {}
      return;
    }
    fs.mkdir(botCrawlDir, { recursive: true })
      .then(() => fs.appendFile(botCrawlFile, JSON.stringify(entry) + '\n', 'utf8'))
      .catch(() => {});
  }

  const server = http.createServer(async (request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'SAMEORIGIN');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=(), payment=()');
    if (request.method === 'GET' || request.method === 'HEAD') {
      const ua = String(request.headers['user-agent'] || '');
      const botName = detectCrawlBot(ua);
      if (botName) {
        const rawUrl = String(request.url || '/');
        const q = rawUrl.indexOf('?');
        const crawlPath = (q >= 0 ? rawUrl.slice(0, q) : rawUrl).replace(/\/+$/, '') || '/';
        if (GEO_CRAWL_PATHS.has(crawlPath)) {
          response.on('finish', () => {
            recordGeoBotCrawl({
              event_type: 'bot_crawl',
              data_license_tier: 'public_analytics',
              bot_name: botName,
              crawl_path: crawlPath,
              status_code: response.statusCode,
              method: request.method,
              receivedAt: new Date().toISOString(),
            });
          });
        }
      }
    }
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      if (url.pathname === '/_agl_ugc_origin_check') {
        const received = Buffer.from(request.headers['x-agl-origin-key'] ?? '');
        const authorized = originKey.length > 0 && received.length === originKey.length && timingSafeEqual(received, originKey);
        response.writeHead(authorized ? 204 : 403, { 'cache-control': 'no-store' });
        return response.end();
      }
      // 0. Open UGC Platform v4 API and Remote Skill shortcuts
      if (await ugcRouter(request, response, url)) return;
      if (publicMode && (url.pathname === '/api' || url.pathname.startsWith('/api/'))) {
        if (request.method === 'GET' && url.pathname === '/api/auth/me') {
          return send(response, 200, { authenticated: false, publicMode: true, feishuEnabled: false, members: [] });
        }
        return send(response, 404, { error: '未找到' });
      }
      // 1. 登录与身份端点（免登可达）
      if (request.method === 'GET' && url.pathname === '/api/auth/me') {
        const resolved = auth.resolveUser(request);
        return send(response, 200, {
          authenticated: resolved.authenticated,
          authDisabled: resolved.authDisabled,
          authMode: auth.authMode,
          user: resolved.user,
          feishuEnabled: auth.feishuEnabled,
          providers: { password: true, teamKey: auth.authMode === 'team_key', feishu: auth.feishuEnabled },
          members: auth.publicMembers(),
        });
      }
      if (request.method === 'POST' && url.pathname === '/api/auth/login') {
        const input = (await body(request)) ?? {};
        const userId = input.userId ?? input.username;
        const secret = input.teamKey ?? input.password;
        const logged = auth.authenticateLogin(userId, secret);
        if (!logged) return send(response, 401, { error: '成员账号或口令/团队 Key 错误' });
        return send(response, 200, { ok: true, user: logged.user }, {
          'set-cookie': auth.buildSessionCookie(logged.token, request),
        });
      }
      if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
        auth.revokeSession(request);
        return send(response, 200, { ok: true }, {
          'set-cookie': auth.buildSessionCookie('', request, { clear: true }),
        });
      }
      if (request.method === 'GET' && url.pathname === '/api/auth/feishu/login') {
        const target = auth.createFeishuAuthorizeUrl();
        if (!target) return send(response, 501, { error: '飞书 OAuth 未配置' });
        response.writeHead(302, { location: target });
        return response.end();
      }
      if (request.method === 'GET' && url.pathname === '/api/auth/feishu/callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        if (!code || !state) return send(response, 400, { error: '缺少 code 或 state' });
        const logged = await auth.completeFeishuCallback(code, state);
        response.writeHead(302, {
          location: '/art-desk/index.html',
          'set-cookie': auth.buildSessionCookie(logged.token, request),
        });
        return response.end();
      }

      // 2. 标准 GAI 端点（使用 Agent Bearer + X-Agent-Id 鉴权）
      if (url.pathname.startsWith('/api/gai/')) {
        const handled = await gai.handle(request, response, url);
        if (handled) return;
      }

      // 3. 其余 /api/* 鉴权门禁（Cookie 或本地 WISH_AUTH_DISABLED=1；shot-request/notify 亦允许 Agent 鉴权）
      let sessionAuth = null;
      if (url.pathname.startsWith('/api/')) {
        sessionAuth = auth.resolveUser(request);
        if (!sessionAuth.authenticated) {
          const allowAgentFallback = url.pathname === '/api/shot-request' || url.pathname === '/api/notify';
          const agentCheck = allowAgentFallback ? auth.authenticateAgent(request) : { ok: false };
          if (!agentCheck.ok) {
            return send(response, 401, { error: '未登录，请先登录' });
          }
          markAgentSeen(agentCheck.agent.agentId);
        }
      }

      // 仅当有真实登录 Cookie 时作为强作者上下文（兼容 WISH_AUTH_DISABLED=1 下的既有匿名测试）
      const cookieUser = sessionAuth && !sessionAuth.authDisabled ? sessionAuth.user : null;
      const actor = sessionAuth?.user ?? null;

      if (request.method === 'GET' && url.pathname === '/api/auth/agent-connect') {
        return send(response, 200, { ok: true, teamKey: auth.getTeamKey() }, {
          'cache-control': 'no-store, private',
        });
      }

      if (request.method === 'GET' && url.pathname === '/api/catalog') {
        const catalog = await readCachedFile(catalogCache, catalogFile, async () => {
          const { items } = await readCatalog();
          const facets = new Map();
          const packs = new Set();
          for (const item of items) {
            if (item.cat) facets.set(item.cat, (facets.get(item.cat) ?? 0) + 1);
            if (item.pack) packs.add(item.pack);
          }
          return { items, facets: Object.fromEntries(facets), packs: [...packs].sort() };
        });
        if (catalog === undefined) return send(response, 404, { error: '目录不存在' });
        return send(response, 200, catalog);
      }
      if (request.method === 'GET' && url.pathname === '/api/plans') return send(response, 200, { plans: await listPlans() });
      if (request.method === 'POST' && url.pathname === '/api/plans/apply') return await applyPlan(request, response, cookieUser);
      if (request.method === 'GET' && url.pathname === '/api/history') {
        const sceneId = url.searchParams.get('sceneId');
        if (!isSceneId(sceneId)) return send(response, 400, { error: 'sceneId 无效' });
        return send(response, 200, await listHistory(sceneId, 25));
      }
      if (request.method === 'POST' && url.pathname === '/api/rollback') {
        const { sceneId, toRev } = (await body(request)) ?? {};
        if (!isSceneId(sceneId)) return send(response, 400, { error: 'sceneId 无效' });
        if (!Number.isSafeInteger(toRev) || toRev < 1) return send(response, 400, { error: 'toRev 必须是正整数' });
        await getScene(sceneId);
        const result = await rollbackScene(sceneId, {
          rev: toRev,
          authorId: cookieUser?.userId ?? null,
          authorName: cookieUser?.name ?? null,
        });
        revisions.set(sceneId, result.rev);
        broadcast({ type: 'scene', sceneId, rev: result.rev });
        await gai.notifyStreams(sceneId);
        return send(response, 200, { ok: true, rev: result.rev, restoredFrom: toRev });
      }
      if (request.method === 'GET' && url.pathname === '/api/scene') {
        const result = await getScene(url.searchParams.get('id'), { allowLastGood: url.searchParams.get('lastGood') === '1' });
        return send(response, 200, { rev: result.rev, scene: result.scene });
      }
      if (request.method === 'POST' && url.pathname === '/api/ops') {
        const input = await body(request);
        const result = await submitOps({
          ...input,
          authorId: cookieUser?.userId ?? input.authorId ?? null,
          authorName: cookieUser?.name ?? input.authorName ?? null,
        });
        if (result.conflict) {
          return send(response, 409, {
            rev: result.rev,
            conflictNodes: result.conflictNodes ?? [],
            byAuthor: result.byAuthor ?? [],
          });
        }
        revisions.set(input.sceneId, result.rev);
        broadcast({ type: 'scene', sceneId: input.sceneId, rev: result.rev });
        await gai.notifyStreams(input.sceneId);
        return send(response, 200, result);
      }
      if (request.method === 'POST' && url.pathname === '/api/undo') {
        const input = await body(request);
        const result = await undo(input.sceneId, {
          authorId: cookieUser?.userId ?? null,
          authorName: cookieUser?.name ?? null,
          force: Boolean(input.force),
        });
        if (result.needsConfirm) return send(response, 200, result);
        revisions.set(input.sceneId, result.rev);
        broadcast({ type: 'scene', sceneId: input.sceneId, rev: result.rev });
        await gai.notifyStreams(input.sceneId);
        return send(response, 200, result);
      }
      if (request.method === 'POST' && url.pathname === '/api/redo') {
        const input = await body(request);
        const result = await redo(input.sceneId, {
          authorId: cookieUser?.userId ?? null,
          authorName: cookieUser?.name ?? null,
        });
        revisions.set(input.sceneId, result.rev);
        broadcast({ type: 'scene', sceneId: input.sceneId, rev: result.rev });
        await gai.notifyStreams(input.sceneId);
        return send(response, 200, result);
      }
      if (request.method === 'GET' && url.pathname === '/api/scenes') return send(response, 200, { scenes: await listScenes(), bases: await listBases() });
      if (request.method === 'POST' && url.pathname === '/api/scenes') return send(response, 200, await createScene(await body(request)));
      if (request.method === 'GET' && url.pathname === '/api/tickets') {
        await reapExpiredLeases();
        return send(response, 200, { tickets: await listTickets(url.searchParams.get('sceneId')) });
      }
      if (request.method === 'POST' && url.pathname === '/api/tickets') {
        const input = await body(request);
        let targetAgent = null;
        if (input.targetAgentId) {
          targetAgent = auth.getAgent(input.targetAgentId) ?? auth.resolveAgentReference(input.targetAgentId);
          if (!targetAgent) return send(response, 400, { error: `未知目标 Agent: ${input.targetAgentId}` });
        } else if (!input.local) {
          targetAgent = auth.resolveTargetAgentFromSay(input.say, actor?.defaultAgentId ?? null);
        }
        const ticket = await createTicket({
          ...input,
          authorId: actor?.userId ?? input.authorId ?? null,
          authorName: actor?.name ?? input.authorName ?? null,
          authorColor: actor?.color ?? input.authorColor ?? null,
          targetAgentId: targetAgent?.agentId ?? null,
          targetAgentName: targetAgent?.name ?? null,
          clientSessionId: typeof input.clientSessionId === 'string' ? input.clientSessionId.slice(0, 80) : null,
        });
        broadcast({ type: 'ticket', id: ticket.id, status: ticket.status });
        if (!ticket.local) {
          broadcast(buildWorkzoneEvent(ticket));
          await gai.notifyStreams(ticket.sceneId);
        }
        return send(response, 200, {
          id: ticket.id,
          targetAgentId: ticket.targetAgentId,
          targetAgentName: ticket.targetAgentName,
          targetAgentOnline: ticket.targetAgentId ? isAgentOnline(ticket.targetAgentId) : false,
          status: ticket.status,
        });
      }
      if (request.method === 'POST' && url.pathname === '/api/presence') {
        const input = (await body(request)) ?? {};
        const { sceneId, clientSessionId, selectedNodeIds = [], draggingNodeId = null, camera = null } = input;
        if (!isSceneId(sceneId) || typeof clientSessionId !== 'string' || !clientSessionId.trim()) {
          return send(response, 400, { error: 'sceneId 与 clientSessionId 必填' });
        }
        const sid = clientSessionId.trim().slice(0, 80);
        const prev = presenceMap.get(sid);
        presenceMap.set(sid, {
          clientSessionId: sid,
          userId: actor?.userId ?? 'anon',
          name: actor?.name ?? '访客',
          color: actor?.color ?? '#64748b',
          sceneId,
          selectedNodeIds: Array.isArray(selectedNodeIds) ? selectedNodeIds.filter((x) => typeof x === 'string').slice(0, 50) : [],
          draggingNodeId: typeof draggingNodeId === 'string' ? draggingNodeId : null,
          camera: camera && typeof camera === 'object' ? camera : null,
          updatedAt: Date.now(),
        });
        if (prev?.sceneId && prev.sceneId !== sceneId) {
          broadcast({ type: 'presence', sceneId: prev.sceneId, users: getPresenceUsers(prev.sceneId) });
        }
        broadcast({ type: 'presence', sceneId, users: getPresenceUsers(sceneId) });
        return send(response, 200, { ok: true });
      }
      if (request.method === 'GET' && url.pathname === '/api/presence') {
        const sceneId = url.searchParams.get('sceneId');
        const activeTickets = await listTickets(sceneId || undefined, { limit: Infinity, statuses: ['queued', 'claimed'] });
        return send(response, 200, {
          users: getPresenceUsers(sceneId || null),
          workzones: activeTickets.map(buildWorkzoneEvent),
          agents: buildAgentStatuses(activeTickets),
        });
      }
      if (request.method === 'POST' && url.pathname === '/api/notify') { await refresh(); return send(response, 200, { ok: true }); }
      if (request.method === 'POST' && url.pathname === '/api/shot-request') return await requestShot(request, response);
      if (request.method === 'POST' && url.pathname === '/api/shot-result') return await receiveShot(request, response);
      // agent 验收截图：页面把当前画面发来，存到 .state/shots/<name>.png（只收 png data URL、名字白名单）
      if (request.method === 'POST' && url.pathname === '/api/shot') {
        const { name, data } = await body(request);
        if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(name || '') || !/^data:image\/png;base64,/.test(data || '')) return send(response, 400, { error: 'name 或 data 无效' });
        const dir = path.join(stateDir, 'shots');
        await fs.mkdir(dir, { recursive: true });
        const file = path.join(dir, `${name}.png`);
        await fs.writeFile(file, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'));
        return send(response, 200, { file });
      }
      if (request.method === 'GET' && url.pathname === '/api/status') {
        const tickets = await listTickets();
        const baseStatus = await status(tickets);
        return send(response, 200, { ...baseStatus, agents: buildAgentStatuses(tickets) });
      }
      if (request.method === 'GET' && url.pathname === '/api/events') {
        response.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        response.write(': connected\n\n');
        const sceneId = url.searchParams.get('sceneId') || null;
        const clientSessionId = url.searchParams.get('clientSessionId') || null;
        const client = { response, sceneId, clientSessionId };
        clients.add(client);
        request.on('close', () => {
          clients.delete(client);
          if (clientSessionId && presenceMap.has(clientSessionId)) {
            const removed = presenceMap.get(clientSessionId);
            presenceMap.delete(clientSessionId);
            if (removed?.sceneId) {
              broadcast({ type: 'presence', sceneId: removed.sceneId, users: getPresenceUsers(removed.sceneId) });
            }
          }
        });
        return;
      }
      if (request.method === 'GET' || request.method === 'HEAD') {
        const hasDist = publicMode && (await fs.stat(distIndex).catch(() => null))?.isFile();
        const rawPath = request.url.split('?', 1)[0];
        // Smooth legacy compatibility on /:
        // 1) /?world=<slug>&... -> 302 /worlds/<slug>?...
        // 2) /?device_code=... | ?scene=... | ?x_login=... | ?open_wardrobe=... -> serve Nice City runtime directly
        const PUBLIC_WORLD_REDIRECTS = {
          'polite-coast': '/worlds/nice-city',
          'nice-city': '/worlds/nice-city',
          'moon-bay': '/worlds/moon-bay',
          'cloud-and-mortals': '/worlds/cloud-and-mortals',
          shanhaijing: '/worlds/shanhaijing',
          'perfume-mask': '/worlds/perfume-mask',
        };
        let relative = safeFile(rawPath, publicMode, hasDist);
        if (rawPath === '/') {
          const qs = url.searchParams;
          const legacyWorld = qs.get('world');
          if (legacyWorld && Object.hasOwn(PUBLIC_WORLD_REDIRECTS, legacyWorld)) {
            const nextQs = new URLSearchParams(qs);
            nextQs.delete('world');
            const suffix = nextQs.toString();
            response.writeHead(302, {
              location: `${PUBLIC_WORLD_REDIRECTS[legacyWorld]}${suffix ? `?${suffix}` : ''}`,
              'cache-control': 'no-store',
            });
            return response.end();
          }
          if (legacyWorld || qs.has('device_code') || qs.has('scene') || qs.has('x_login') || qs.has('open_wardrobe')) {
            relative = publicMode && hasDist ? 'dist/index.html' : 'index.html';
          }
        }
        if (!relative) return send(response, 404, { error: '未找到' });
        const file = path.join(staticRoot, relative);
        let actual, info;
        try {
          actual = await fs.realpath(file);
          info = await fs.stat(actual);
          if (path.relative(file, actual) || !info.isFile()) {
            return send(response, 404, { error: '未找到' });
          }
        } catch {
          return send(response, 404, { error: '未找到' });
        }
        const rootEntry = (rawPath === '/' || rawPath.startsWith('/worlds/')) && relative === 'index.html';
        const tagKey = `${rootEntry ? 'root' : 'file'}:${actual}`;
        const signature = `${info.size}:${info.mtimeMs}:${info.ino}`;
        const cacheControl = staticCacheControl(relative);
        let tag = staticTags.get(tagKey);
        if (tag?.signature === signature && etagMatches(request.headers['if-none-match'], tag.etag)) {
          response.writeHead(304, { etag: tag.etag, 'cache-control': cacheControl });
          return response.end();
        }
        let data;
        try {
          data = await fs.readFile(actual);
        } catch {
          return send(response, 404, { error: '未找到' });
        }
        if (rootEntry) {
          data = data.toString('utf8').replace('<head>', '<head><base href="/art-desk/">');
        }
        if (relative === 'worlds/moon-bay/recipe.mjs') {
          // Serve all three portable modules as siblings for agents downloading the public recipe.
          data = data.toString('utf8').replaceAll('../../tools/', './');
        }
        if (tag?.signature !== signature) {
          tag = { signature, etag: `"${createHash('sha256').update(data).digest('base64url').slice(0, 32)}"` };
          staticTags.delete(tagKey);
          if (staticTags.size >= STATIC_TAG_LIMIT) staticTags.delete(staticTags.keys().next().value);
          staticTags.set(tagKey, tag);
        }
        if (etagMatches(request.headers['if-none-match'], tag.etag)) {
          response.writeHead(304, { etag: tag.etag, 'cache-control': cacheControl });
          return response.end();
        }
        const headers = { 'content-type': mime(file), 'cache-control': cacheControl, etag: tag.etag };
        response.writeHead(200, headers);
        return response.end(request.method === 'HEAD' ? undefined : data);
      }
      return send(response, 404, { error: '未找到' });
    } catch (error) {
      const code = error.status || 400;
      const output = { error: error.publicMessage || error.message };
      if (error.index !== undefined) output.index = error.index;
      if (error.line) Object.assign(output, { line: error.line, column: error.column });
      return send(response, code, output);
    }
  });

  // CLI 主动通知；低成本 stat 扫描兼容直接落盘、检测心跳过期与工单租约超时。
  if (publicMode) return server.on('close', () => {
    ugcRouter.close();
    Promise.resolve(vaultSink.close?.()).catch(() => {});
  });
  const statusTimer = setInterval(() => refresh().catch(() => {}), 1000);
  statusTimer.unref();
  try {
    const objects = path.join(root, 'art-desk', 'src', 'objects');
    const watcher = fsSync.watch(objects, (_event, filename) => {
      if (filename) broadcast({ type: 'file', path: `/art-desk/src/objects/${filename.toString().replaceAll('\\', '/')}` });
    });
    server.once('close', () => watcher.close());
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  // 场景文件被手改（或手改坏后修好）时通知页面重拉；rev 不变，所以带 external
  const sceneTimers = new Map();
  try {
    const watcher = fsSync.watch(scenesDir, (_event, filename) => {
      const m = /^([a-z][a-z0-9-]*).json$/.exec(filename?.toString() || '');
      if (!m) return;
      clearTimeout(sceneTimers.get(m[1]));
      sceneTimers.set(m[1], setTimeout(async () => {
        sceneTimers.delete(m[1]);
        const rev = await getScene(m[1]).then((r) => r.rev, () => null);
        broadcast({ type: 'scene', sceneId: m[1], rev, external: true });
      }, 300));
    });
    server.once('close', () => { watcher.close(); for (const t of sceneTimers.values()) clearTimeout(t); });
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  server.once('close', () => {
    try { ugcRouter.close?.(); } catch {}
    try { Promise.resolve(vaultSink.close?.()).catch(() => {}); } catch {}
  });
  server.once('close', () => clearInterval(statusTimer));
  return server;
}

export async function start(argv = process.argv) {
  const index = argv.indexOf('--port');
  const port = index >= 0 ? Number(argv[index + 1]) : 8790;
  const server = await createServer({ originKey: process.env.ORIGIN_KEY });
  server.listen(port, '127.0.0.1', () => process.stdout.write(`art-desk listening on 127.0.0.1:${port}\n`));
  return server;
}
// Node < 22.18 没有 import.meta.main（线上 ECS 是 Node 20），回退到比对入口路径；PM2 等包装器下用 start.mjs。
const isMain = import.meta.main ?? (process.argv[1] && fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(fileURLToPath(import.meta.url)));
if (isMain) await start();
