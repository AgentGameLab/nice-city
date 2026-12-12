// Public guests only receive the curated static scene. Chunk detail remains authenticated.
async function json(url, request) {
  const response = await request(url, { credentials: 'same-origin', cache: 'no-cache', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Scene unavailable (HTTP ${response.status})`);
  return response.json();
}

export async function loadWorldHead(worldSlug, request = fetch) {
  const slug = encodeURIComponent(String(worldSlug || 'polite-coast'));
  return json(`/api/v4/public/world/${slug}/head.json`, request);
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

export async function loadWorldScene(world, authenticated, request = fetch) {
  const flagship = world.slug === 'polite-coast';
  const scene = await json(flagship ? '/art-desk/scenes/polite-coast.json' : '/art-desk/bases/lot.json', request);
  scene.id = world.slug;
  scene.name = world.name;
  if (!flagship) scene.nodes = scene.nodes.filter((node) => node.kind === 'ground');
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
  if (!authenticated || !prevScene || !Number.isFinite(sinceRev) || sinceRev <= 0 || (flagship && (world?.publishedRev || 1) === 1)) {
    const scene = await loadWorldScene(world, authenticated, request);
    return { mode: 'full', rev: world?.publishedRev || 1, scene, upsertNodes: [], removeIds: [] };
  }

  const deltaUrl = `/api/v4/gai/v4/worlds/${slug}/chunks/delta?sinceRev=${encodeURIComponent(String(sinceRev))}`;
  try {
    const res = await request(deltaUrl, { credentials: 'same-origin', cache: 'no-cache', signal: AbortSignal.timeout(10000) });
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
        const mRes = await request(manifestUrl, { credentials: 'same-origin', cache: 'no-cache', signal: AbortSignal.timeout(10000) });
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
