import { BUILTIN_PUBLIC_KINDS, CHUNK_SIZE_M, inspectHavenNode } from '../../tools/wishdesk-contract.mjs';

function timeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  if (typeof AbortController === 'undefined') return undefined;
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}

async function json(url, request, credentials = 'same-origin') {
  const response = await request(url, { credentials, cache: 'no-cache', signal: timeoutSignal(20000) });
  if (!response.ok) throw new Error(`Scene unavailable (HTTP ${response.status})`);
  return response.json();
}

export async function loadWorldHead(worldSlug, request = fetch) {
  const slug = encodeURIComponent(String(worldSlug || 'polite-coast'));
  return json(`/api/v4/public/world/${slug}/head.json`, request, 'omit');
}

export function isDeepEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  const aArr = Array.isArray(a);
  if (aArr !== Array.isArray(b)) return false;
  if (aArr) {
    const len = a.length;
    if (len !== b.length) return false;
    for (let i = 0; i < len; i++) {
      if (!isDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!isDeepEqual(a[k], b[k])) return false;
  }
  return true;
}

function sameVec3(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.length === b.length && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

function sameNodeFast(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.kind !== b.kind || a.name !== b.name || a.parent !== b.parent) return false;
  const ta = a.transform;
  const tb = b.transform;
  if (ta !== tb) {
    if (!ta || !tb) return false;
    if (!sameVec3(ta.p, tb.p) || !sameVec3(ta.r, tb.r) || !sameVec3(ta.s, tb.s)) return false;
  }
  if (!isDeepEqual(a.params, b.params)) return false;
  if (!isDeepEqual(a.overrides, b.overrides)) return false;
  if (!isDeepEqual(a.meta, b.meta)) return false;
  return true;
}

export function diffSceneNodes(prevScene, nextScene, prevIndexMap = null) {
  const prevNodes = Array.isArray(prevScene?.nodes) ? prevScene.nodes : [];
  const nextNodes = Array.isArray(nextScene?.nodes) ? nextScene.nodes : [];

  // L0 快路径：长度相同且按序对齐时，零 Map / 零 Set 线性扫（10,648 节点单改 < 0.1ms）
  if (!prevIndexMap && prevNodes.length === nextNodes.length) {
    const updatedIds = [];
    let aligned = true;
    for (let i = 0; i < nextNodes.length; i++) {
      const pn = prevNodes[i];
      const nn = nextNodes[i];
      if (pn === nn) continue;
      if (!pn?.id || !nn?.id || pn.id !== nn.id) {
        aligned = false;
        break;
      }
      if (!sameNodeFast(pn, nn)) updatedIds.push(nn.id);
    }
    if (aligned) {
      return { addedIds: [], updatedIds, removedIds: [] };
    }
  }

  let prevMap = prevIndexMap;
  if (!prevMap) {
    prevMap = new Map();
    for (let i = 0; i < prevNodes.length; i++) {
      const pn = prevNodes[i];
      if (pn?.id) prevMap.set(pn.id, pn);
    }
  }
  const nextIds = new Set();
  const addedIds = [];
  const updatedIds = [];
  for (let i = 0; i < nextNodes.length; i++) {
    const n = nextNodes[i];
    const id = n?.id;
    if (!id) continue;
    nextIds.add(id);
    const prev = prevMap.get(id);
    if (!prev) addedIds.push(id);
    else if (!sameNodeFast(prev, n)) updatedIds.push(id);
  }
  const removedIds = [];
  for (const id of prevMap.keys()) {
    if (!nextIds.has(id)) removedIds.push(id);
  }
  return { addedIds, updatedIds, removedIds };
}

export function applyDeltaToScene(prevScene, upsertNodes = [], removeIds = []) {
  const removeSet = new Set(removeIds);
  const upsertMap = new Map();
  for (let i = 0; i < upsertNodes.length; i++) {
    const n = upsertNodes[i];
    if (n?.id) upsertMap.set(n.id, n);
  }
  const nextNodes = [];
  const prevNodes = Array.isArray(prevScene?.nodes) ? prevScene.nodes : [];
  for (let i = 0; i < prevNodes.length; i++) {
    const n = prevNodes[i];
    if (!n?.id || removeSet.has(n.id)) continue;
    if (upsertMap.has(n.id)) {
      nextNodes.push(upsertMap.get(n.id));
      upsertMap.delete(n.id);
    } else {
      nextNodes.push(n);
    }
  }
  for (const n of upsertMap.values()) nextNodes.push(n);
  return { ...prevScene, nodes: nextNodes };
}

async function pages(url, request, visit) {
  let cursor = '';
  do {
    const page = await json(cursor ? url + '?cursor=' + encodeURIComponent(cursor) : url, request);
    for (const item of page.items) await visit(item);
    if (page.nextCursor && (!page.items.length || page.nextCursor === cursor)) {
      throw new Error('Scene pagination stopped making progress');
    }
    cursor = page.nextCursor;
  } while (cursor);
}

// Only complete, successfully verified renders are reusable. Index by scene
// instance so changing worlds or replacing a scene cannot inherit old blocks.
const renders = new WeakMap();
const MAX_BYTES = 256 * 1024;

function usePublicRender(world, authenticated) {
  const mode = world.visibility || world.mode;
  if (!authenticated && mode && mode !== 'open') throw new Error('World access required');
  // A template is populated at revision one. Only the original flagship can
  // use its static base, and only a blank world may assume an empty lot.
  return (mode === 'open' || !authenticated) && Number.isSafeInteger(world.publishedRev) &&
    (world.publishedRev > 1 || (world.publishedRev === 1 && !!world.template?.id));
}

async function publicFile(url, request, hash) {
  let response;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await request(url, {
        credentials: 'omit', cache: 'default', redirect: 'error', signal: timeoutSignal(20000),
      });
      if (attempt === 0 && (response.status === 502 || response.status === 503 || response.status === 504)) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      break;
    } catch (error) {
      if (attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      throw error;
    }
  }
  if (!response.ok) {
    const error = new Error(`World snapshot unavailable (HTTP ${response.status})`);
    if (response.status === 410) error.newRev = (await response.json())?.error?.details?.publishedRev;
    throw error;
  }
  if (Number(response.headers?.get('content-length')) > MAX_BYTES) throw new Error('Snapshot exceeds budget');
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) throw new Error('Snapshot exceeds budget');
  if (hash) {
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      const actual = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
      if (actual !== hash) throw new Error('Render block hash mismatch');
    } else if (response.headers.get('etag') !== `"${hash}"`) {
      throw new Error('Render block validator missing');
    }
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function unpack(item) {
  if (!Array.isArray(item) || item.length !== 10) throw new Error('Invalid render item');
  const [id, kind, name, parent, p, r, s, params, overrides, meta] = item;
  if (!id || typeof id !== 'string' || !/^[a-z]+$/.test(kind)
    || ![p, r, s].every((v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))) {
    throw new Error('Invalid render node');
  }
  const node = { id, kind, name, parent, transform: { p, r, s }, params, overrides, meta };
  if (params?.haven !== undefined && !inspectHavenNode(node).ok) throw new Error('Invalid Haven render node');
  return node;
}

// A chunk can have several pages. Components are undirected: a child near
// the camera needs its parent, and a visible parent needs all its children.
// Without this server guarantee no subset of the v1 index is safe to show.
function windowChunks(index, focus) {
  const info = index.window;
  if (!focus || info == null) return null;
  const { chunkSize, global, groups } = info;
  if (chunkSize !== CHUNK_SIZE_M || !Array.isArray(global) || !Array.isArray(groups)) {
    throw new Error('Invalid render window');
  }
  const positions = new Map();
  const links = new Map();
  const active = new Set(global);
  for (const { chunkId } of index.chunks) {
    if (positions.has(chunkId)) continue;
    const [cx, cz] = chunkId.slice(2).split('_').map(Number);
    if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cz) || chunkId !== `c_${cx}_${cz}`) {
      throw new Error('Invalid render chunk coordinate');
    }
    const dx = Math.abs(cx - focus.cx), dz = Math.abs(cz - focus.cz);
    if (Math.max(dx, dz) <= focus.radius) active.add(chunkId);
    // Ties at a boundary always go to the floor-divided containing cell.
    positions.set(chunkId, dx + dz === 0 ? -1 : Math.hypot(
      Math.max(0, Math.abs(focus.x / chunkSize - cx - 0.5) - 0.5),
      Math.max(0, Math.abs(focus.z / chunkSize - cz - 0.5) - 0.5)));
    links.set(chunkId, []);
  }
  if (global.some(id => !links.has(id))) throw new Error('Unknown global render chunk');
  for (const group of groups) {
    if (!Array.isArray(group) || group.length < 2 || group.some(id => !links.has(id))) {
      throw new Error('Invalid render component');
    }
    // Link through a single member instead of materialising a clique.
    for (let i = 1; i < group.length; i++) {
      links.get(group[0]).push(group[i]);
      links.get(group[i]).push(group[0]);
    }
  }
  for (const id of active) for (const peer of links.get(id)) active.add(peer);
  return { active, positions };
}

function hasAllParents(nodes) {
  const checked = new Set();
  for (const node of nodes.values()) {
    if (node.parent == null || checked.has(node.id)) continue;
    let cursor = node;
    const path = new Set();
    while (cursor && !checked.has(cursor.id)) {
      if (path.has(cursor.id)) throw new Error('Cyclic render hierarchy');
      path.add(cursor.id);
      if (cursor.parent == null) break;
      cursor = nodes.get(cursor.parent);
      if (!cursor) return false;
    }
    for (const id of path) checked.add(id);
  }
  return true;
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,48}$/;
const renderIndexUrl = (slug, rev) => `/api/v4/public/world/${slug}/render-${rev}.json`;
const baseUrl = slug => slug === 'polite-coast' ? '/art-desk/scenes/polite-coast.json' : '/art-desk/bases/lot.json';

async function publicRender(slug, publishedRev, previous, request, focus = null, earlyIndex = null) {
  if (!SLUG.test(slug)) throw new Error('Invalid world slug');
  const base = `/api/v4/public/world/${slug}/`;
  const index = focus && previous?.index?.publishedRev === publishedRev
    ? previous.index : await (earlyIndex || publicFile(renderIndexUrl(slug, publishedRev), request));
  if (index?.format !== 1 || index.slug !== slug || index.publishedRev !== publishedRev || !Array.isArray(index.chunks)) {
    throw new Error('Invalid render index');
  }
  const hashes = new Set();
  for (const ref of index.chunks) {
    if (typeof ref?.hash !== 'string' || typeof ref.chunkId !== 'string'
      || !/^[a-f0-9]{64}$/.test(ref.hash) || !/^c_-?\d{1,16}_-?\d{1,16}$/.test(ref.chunkId) || hashes.has(ref.hash)) {
      throw new Error('Invalid render block reference');
    }
    hashes.add(ref.hash);
  }
  const selection = windowChunks(index, focus);
  const blocks = new Map();
  const pending = [];
  for (const { hash, chunkId } of index.chunks) {
    if (selection && !selection.active.has(chunkId)) continue;
    const cached = previous?.blocks.get(hash);
    blocks.set(hash, cached);
    if (!cached || cached.chunkId !== chunkId) pending.push({ hash, chunkId });
  }
  // Keep assembly order stable regardless of request order or latency.
  if (selection) pending.sort((a, b) => selection.positions.get(a.chunkId) - selection.positions.get(b.chunkId));
  // Four concurrent requests. After the initial burst leave headroom for the
  // pulse and other public traffic under the per-IP 30 requests/s limit.
  for (let i = 0; i < pending.length; i += 4) {
    if (i >= 16) await new Promise((resolve) => setTimeout(resolve, 200));
    await Promise.all(pending.slice(i, i + 4).map(async ({ hash, chunkId }) => {
      const block = await publicFile(`${base}block-${hash}.json`, request, hash);
      if (block?.format !== 1 || block.slug !== slug || block.chunkId !== chunkId
        || !Array.isArray(block.items) || block.items.length > 512
        || (focus && !block.items.length)) throw new Error('Invalid render block');
      blocks.set(hash, { chunkId, nodes: block.items.map(unpack) });
    }));
  }
  const nodes = new Map();
  for (const block of blocks.values()) {
    for (const node of block.nodes) {
      if (nodes.has(node.id)) throw new Error('Duplicate public node');
      if (focus) {
        const [x, , z] = node.transform.p;
        if (block.chunkId !== `c_${Math.floor(x / CHUNK_SIZE_M)}_${Math.floor(z / CHUNK_SIZE_M)}`
          || typeof node.name !== 'string' || !(node.kind === 'asset' || BUILTIN_PUBLIC_KINDS.includes(node.kind))
          || (node.parent !== null && (typeof node.parent !== 'string' || !node.parent))
          || ![node.params, node.overrides, node.meta].every(o => o && typeof o === 'object' && !Array.isArray(o))) {
          throw new Error('Invalid window node');
        }
      }
      nodes.set(node.id, node);
    }
  }
  const partial = blocks.size !== hashes.size;
  if (focus && !hasAllParents(nodes)) {
    if (!partial) throw new Error('Missing render parent');
    // A legacy or incomplete component hint must never expose detached nodes.
    // Reuse verified pages and complete this exact index before returning.
    return publicRender(slug, publishedRev, { blocks, index: { ...index, window: undefined } }, request, focus);
  }
  if (selection) {
    // Cache a bounded trail for backtracking, outside the active node set.
    // An older revision can only contribute hashes listed by this index.
    let spare = 32;
    for (const [hash, block] of previous?.blocks || []) {
      if (!hashes.has(hash) || blocks.has(hash)) continue;
      blocks.set(hash, block);
      if (--spare === 0) break;
    }
  }
  return { blocks, nodes, publishedRev, index, partial };
}

async function loadPublishedScene(world, request, prevScene, focus = null, early = null) {
  const previous = prevScene?.id === world.slug ? renders.get(prevScene) : null;
  async function load() {
    try {
      return await publicRender(world.slug, world.publishedRev, previous, request, focus, early?.index);
    } catch (error) {
      // A publish between reading the index and a block invalidates that
      // index. Retry the entire newer version once, never merge generations.
      if (!Number.isSafeInteger(error.newRev) || error.newRev <= world.publishedRev) throw error;
      return publicRender(world.slug, error.newRev, previous, request, focus);
    }
  }
  const [base, render] = await Promise.all([previous?.base || loadBase(world, request, early?.base), load()]);
  const keepGround = world.slug !== 'polite-coast' && !render.nodes.has('n_ground');
  const scene = { ...base, publishedRev: render.publishedRev,
    nodes: [...(keepGround ? base.nodes : []), ...render.nodes.values()] };
  renders.set(scene, { base, blocks: render.blocks, index: render.index, partial: render.partial, focus });
  return scene;
}

/** Public read-only SDK. Pass the last successfully applied scene. Coordinates
 * are metres; radius is an inclusive square of 64 m cells. Use the same delta
 * application path as loadWorldDelta, including same-revision removals. */
export async function loadWorldWindow(world, { x, z, radius = 2, prevScene = null } = {}, request = fetch) {
  const cx = Math.floor(x / CHUNK_SIZE_M), cz = Math.floor(z / CHUNK_SIZE_M);
  if (![x, z].every(Number.isFinite) || ![cx, cz, radius].every(Number.isSafeInteger) || radius < 0) {
    throw new RangeError('Invalid world window');
  }
  if (!world || !Number.isSafeInteger(world.publishedRev) || world.publishedRev < 1) {
    throw new Error('Invalid published revision');
  }
  usePublicRender(world, false); // reject private and team worlds before any request
  const prior = prevScene?.id === world.slug ? renders.get(prevScene) : null;
  const publishedRev = Math.max(world.publishedRev, prior?.index?.publishedRev ?? 0);
  if (prior?.focus && prior.index.publishedRev === publishedRev && prior.focus.cx === cx
      && prior.focus.cz === cz && prior.focus.radius === radius) {
    return { mode: 'noop', rev: publishedRev, partial: prior.partial, scene: prevScene, upsertNodes: [], removeIds: [] };
  }
  const scene = await loadPublishedScene({ ...world, publishedRev }, request, prior ? prevScene : null,
    { x, z, cx, cz, radius });
  const rev = scene.publishedRev;
  const partial = renders.get(scene).partial;
  if (!prior) return { mode: 'full', rev, partial, scene, upsertNodes: [], removeIds: [] };
  const { addedIds, updatedIds, removedIds } = diffSceneNodes(prevScene, scene);
  const changed = new Set([...addedIds, ...updatedIds]);
  if (!changed.size && !removedIds.length && prevScene.publishedRev === rev && prior.partial === partial) {
    return { mode: 'noop', rev, partial, scene: prevScene, upsertNodes: [], removeIds: [] };
  }
  return { mode: 'delta', rev, partial, scene, upsertNodes: scene.nodes.filter(n => changed.has(n.id)), removeIds: removedIds };
}

async function loadBase(world, request, early = null) {
  const flagship = world.slug === 'polite-coast';
  const scene = await (early || json(baseUrl(world.slug), request, 'omit'));
  scene.id = world.slug;
  scene.name = world.name;
  const camera = world.template?.camera;
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  if (!flagship && vector(camera?.pos) && vector(camera.target) && camera.fov > 0 && camera.fov < 180 && Number.isFinite(camera.fov)) {
    scene.camera = {pos:[...camera.pos], target:[...camera.target], fov:camera.fov};
  }
  if (!flagship) scene.nodes = scene.nodes.filter((node) => node.kind === 'ground');
  else for (const node of scene.nodes) {
    // Mirror the seed's public render: a root work's machine is interactive. The menu read
    // still decides whether it is live, so this hint never grants an action by itself.
    if (node.meta?.workId) node.meta = { ...node.meta, subjectRev: 1, allowRemix: true,
      ...(node.meta.machine && node.parent == null && { interactive: true }) };
  }
  return scene;
}

// A public head can omit access fields. Never use a speculative read if
// any supplied field contradicts the explicit open catalogue mode.
export function conflictsWithPublicAccess(record) {
  return [record.mode, record.visibility, record.tier].some(value => value !== undefined && value !== 'open')
    || [record.data_license_tier, record.dataLicenseTier].some(value => value !== undefined && value !== 'open_trainable');
}

/** First entry only. Given a raw catalogue row, start the two public reads the
 * loader would make for it, while the shell is still reading head.json. Returns
 * null unless the row itself says open, a valid slug and a published revision
 * that takes the public render path. Never guesses a URL or a default version. */
export function prefetchPublicScene(row, request = fetch) {
  const rev = row?.publishedRev;
  const openMode = (row?.mode ?? row?.visibility) === 'open';
  if (!openMode || conflictsWithPublicAccess(row) || typeof row.slug !== 'string' || !SLUG.test(row.slug)
    || !Number.isSafeInteger(rev) || rev < 1 || !usePublicRender(row, false)) return null;
  const early = { slug: row.slug, publishedRev: rev, templateId: row.template?.id ?? null,
    base: json(baseUrl(row.slug), request, 'omit'), index: publicFile(renderIndexUrl(row.slug, rev), request) };
  // An unused read must not surface as an unhandled rejection. A consumer
  // still awaits the original promise and sees the original error.
  early.base.catch(() => {});
  early.index.catch(() => {});
  return early;
}

export async function loadWorldScene(world, authenticated, request = fetch, early = null) {
  if (usePublicRender(world, authenticated)) {
    const same = early && !conflictsWithPublicAccess(world) && early.slug === world.slug && early.publishedRev === world.publishedRev
      && early.templateId === (world.template?.id ?? null) && (world.visibility || world.mode) === 'open';
    return loadPublishedScene(world, request, null, null, same ? early : null);
  }
  const flagship = world.slug === 'polite-coast';
  const scene = await loadBase(world, request);
  if (!authenticated || (flagship && world.publishedRev === 1)) return scene;

  const url = '/api/v4/gai/v4/worlds/' + encodeURIComponent(world.slug) + '/chunks';
  const nodes = new Map();
  await pages(url, request, async ({ chunkId }) => {
    await pages(url + '/' + encodeURIComponent(chunkId), request, ({ node }) => {
      if (!node) throw new Error('Scene detail exceeds the display budget');
      nodes.set(node.id, node);
    });
  });
  if (flagship || nodes.has('n_ground')) scene.nodes = [];
  scene.nodes.push(...nodes.values());
  return scene;
}

/**
 * 方案 I 增量拉取客户端适配器（向后兼容旧分页）：
 * 优先调用 /chunks/delta?sinceRev=...；若返回 mode==='noop' 零拉取跳过，
 * mode==='delta' 直接返回 upsertNodes/removeIds 喂给 runtime.applyDelta，
 * mode==='resync' 或接口不可用时优雅回退 loadWorldScene。
 */
export async function loadWorldDelta(world, authenticated, { sinceRev = 0, prevScene = null } = {}, request = fetch) {
  const slug = encodeURIComponent(String(world?.slug || 'polite-coast'));
  const flagship = world?.slug === 'polite-coast';
  if (usePublicRender(world, authenticated)) {
    const canDiff = prevScene?.id === world.slug && Number.isSafeInteger(sinceRev) && sinceRev > 0;
    if (canDiff && sinceRev >= world.publishedRev && !renders.get(prevScene)?.partial) {
      return { mode: 'noop', rev: sinceRev, scene: prevScene, upsertNodes: [], removeIds: [] };
    }
    const scene = await loadPublishedScene(world, request, canDiff ? prevScene : null);
    const rev = scene.publishedRev;
    if (!canDiff) return { mode: 'full', rev, scene, upsertNodes: [], removeIds: [] };
    const { addedIds, updatedIds, removedIds } = diffSceneNodes(prevScene, scene);
    const changed = new Set([...addedIds, ...updatedIds]);
    return { mode: 'delta', rev, scene, upsertNodes: scene.nodes.filter((n) => changed.has(n.id)), removeIds: removedIds };
  }
  if (!authenticated || !prevScene || !Number.isFinite(sinceRev) || sinceRev <= 0 || (flagship && (world?.publishedRev || 1) === 1)) {
    const scene = await loadWorldScene(world, authenticated, request);
    return { mode: 'full', rev: world?.publishedRev || 1, scene, upsertNodes: [], removeIds: [] };
  }

  const deltaUrl = `/api/v4/gai/v4/worlds/${slug}/chunks/delta?sinceRev=${encodeURIComponent(String(sinceRev))}`;
  try {
    const res = await request(deltaUrl, { credentials: 'same-origin', cache: 'no-cache', signal: timeoutSignal(20000) });
    if (res.ok) {
      const data = await res.json();
      if (data?.mode === 'noop') {
        return {
          mode: 'noop',
          rev: Number.isFinite(data.toRev) ? data.toRev : sinceRev,
          scene: prevScene,
          upsertNodes: [],
          removeIds: [],
        };
      }
      if (data?.mode === 'delta') {
        const upsertNodes = Array.isArray(data.upsertNodes) ? data.upsertNodes : [];
        const removeIds = Array.isArray(data.removeIds) ? data.removeIds : [];
        const nextScene = applyDeltaToScene(prevScene, upsertNodes, removeIds);
        return {
          mode: 'delta',
          rev: Number.isFinite(data.toRev) ? data.toRev : (world?.publishedRev || sinceRev),
          scene: nextScene,
          upsertNodes,
          removeIds,
        };
      }
      // mode === 'resync'：尝试通过 manifest 确认是否存在变更 chunk，否则全量回退
      if (data?.mode === 'resync') {
        const manifestUrl = `/api/v4/gai/v4/worlds/${slug}/chunks/manifest?sinceRev=${encodeURIComponent(String(sinceRev))}`;
        const mRes = await request(manifestUrl, { credentials: 'same-origin', cache: 'no-cache', signal: timeoutSignal(20000) });
        if (mRes.ok) {
          const manifest = await mRes.json();
          if (Array.isArray(manifest?.chunks) && manifest.chunks.length === 0) {
            return {
              mode: 'noop',
              rev: Number.isFinite(manifest.publishedRev) ? manifest.publishedRev : sinceRev,
              scene: prevScene,
              upsertNodes: [],
              removeIds: [],
            };
          }
        }
      }
    }
  } catch {
    // 增量接口不可用或超时，安全回退旧分页
  }

  const scene = await loadWorldScene(world, authenticated, request);
  return { mode: 'full', rev: world?.publishedRev || sinceRev, scene, upsertNodes: [], removeIds: [] };
}
