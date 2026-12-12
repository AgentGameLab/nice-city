// Pure-JS shared procedural generator core (CONTRACT.md §10).
// ZERO `three` imports — runs identically in Node (server/lib/solver.mjs) and browser (src/objects/*.js).
// Guarantees deterministic integer-hash + IEEE-754 f64 expansion and coarse O(1) shape() bounds for lintOps.

export const GENERATOR_KINDS = Object.freeze(['path', 'scatter', 'arch', 'sign', 'fx']);

// ---------- Deterministic integer hash & PRNG ----------
export function hash32(input) {
  const str = String(input ?? '0');
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = (typeof seed === 'number' ? (seed | 0) : hash32(seed)) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function defaultsOf(schema, params = {}) {
  const out = {};
  for (const d of schema) out[d.key] = params[d.key] !== undefined ? params[d.key] : structuredClone(d.default);
  return out;
}

export function boxShape(w, h, d, bottom = 0, { solid = true, hasSurface = true } = {}) {
  const min = [-w / 2, bottom, -d / 2];
  const max = [w / 2, bottom + h, d / 2];
  const surfaces = hasSurface ? [{ y: bottom + h, rect: [-w / 2, -d / 2, w / 2, d / 2] }] : [];
  return { min, max, box: { min, max }, surfaces, solid };
}

// Built-in non-generator shapes (single source of truth for A5 solver.mjs)
export function builtinShape(kind, params = {}) {
  switch (kind) {
    case 'group': return null;
    case 'box': {
      const [w, h, d] = Array.isArray(params.size) && params.size.length === 3 ? params.size : [1, 1, 1];
      return boxShape(w, h, d);
    }
    case 'ground': {
      const sz = Number.isFinite(params.size) ? params.size : 40;
      return boxShape(sz, 0, sz);
    }
    case 'lamp': {
      const h = (Number.isFinite(params.height) ? params.height : 2.2) + 0.12;
      return boxShape(0.24, h, 0.24, 0, { solid: true, hasSurface: false });
    }
    case 'plinth': {
      const r = Number.isFinite(params.radius) ? params.radius : 4.5;
      const h = Number.isFinite(params.height) ? params.height : 0.35;
      const diameter = 2 * Math.max(r * 1.04, r * 0.99 + 0.025);
      const s = boxShape(diameter, h + 0.025, diameter);
      const half = (r * 0.985) / Math.SQRT2;
      return { ...s, surfaces: [{ y: h + 0.002, rect: [-half, -half, half, half], radius: r * 0.985 }] };
    }
    default: return null;
  }
}

// ============================================================================
// 1. PATH — flagstones / wood boardwalk / fence / hanging warm string lights
// ============================================================================
export const PATH_PARAMS = [
  { key: 'style', label: '样式', type: 'select', default: 'stone', options: [
    ['stone', '石板路'], ['wood', '木栈道'], ['fence', '篱笆'], ['string_lights', '暖光灯串'], ['asphalt', '沥青路'],
  ] },
  { key: 'points', label: '路径点', type: 'points', hidden: true, default: [[-5, 0], [0, 0.8], [5, 0]] },
  { key: 'width', label: '宽度（米）', type: 'number', min: 0.2, max: 16, step: 0.1, default: 1.4 },
  { key: 'spacing', label: '间距（米）', type: 'number', min: 0.25, max: 4, step: 0.05, default: 0.9 },
  { key: 'height', label: '高度（米）', type: 'number', min: 0.04, max: 6, step: 0.05, default: 1.0 },
  { key: 'postEvery', label: '立柱间隔', type: 'number', min: 1, max: 12, step: 1, default: 3 },
  { key: 'sag', label: '下垂弧度', type: 'number', min: 0, max: 2, step: 0.05, default: 0.45 },
  { key: 'drape', label: '贴地', type: 'bool', default: true },
  { key: 'color', label: '主色', type: 'color', default: '#9b9387' },
  { key: 'emit', label: '灯光色', type: 'color', default: '#ffcf86' },
  { key: 'seed', label: '种子', type: 'number', min: 1, max: 9999, step: 1, default: 1 },
];

function normalizePoints(pts) {
  if (!Array.isArray(pts) || pts.length < 2) return [[-5, 0], [0, 0.8], [5, 0]];
  return pts.map((pt) => (Array.isArray(pt) ? [Number(pt[0]) || 0, Number(pt[pt.length === 3 ? 2 : 1]) || 0] : [0, 0]));
}

export function pathShape(params = {}) {
  const p = defaultsOf(PATH_PARAMS, params);
  const pts = normalizePoints(p.points);
  const halfW = Math.max(0.2, pathWidth(p) * 0.5);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const h = p.style === 'string_lights' ? Math.max(2.2, p.height)
    : (p.style === 'fence' ? Math.max(0.5, p.height) : 0.12);
  const min = [minX - halfW, 0, minZ - halfW];
  const max = [maxX + halfW, h, maxZ + halfW];
  return { min, max, box: { min, max }, surfaces: [], solid: p.style === 'fence' };
}

function pathWidth({ width, style }) {
  return Number.isFinite(width) ? Math.min(style === 'asphalt' ? 16 : 6, Math.max(0.2, width)) : 1.4;
}

// A continuous ribbon, including shared end tangents for closed loops. Metre UVs
// keep lane markings the same width on long roads and on short corners.
export function roadRibbon({ samples, width }) {
  const half = pathWidth({ style: 'asphalt', width }) / 2;
  const last = samples.length - 1;
  const loop = samples[0].x === samples[last].x && samples[0].z === samples[last].z;
  // Spread the turn over roughly one road width on either side. With a
  // one-sample tangent a right-angle bend folds the inside lane back on itself.
  let totalLength = 0;
  for (let i = 1; i <= last; i++) {
    totalLength += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].z - samples[i - 1].z);
  }
  const horizon = totalLength ? Math.ceil(half * 2 * last / totalLength) : 1;
  const positions = [], uvs = [], indices = [];
  let distance = 0;
  for (let i = 0; i <= last; i++) {
    const span = Math.max(1, Math.min(horizon, loop ? Math.floor(last / 4) : Math.min(i, last - i)));
    const a = samples[i - span] || samples[loop ? i + last - span : 0];
    const b = samples[i];
    const c = samples[i + span] || samples[loop ? i + span - last : last];
    const length = Math.hypot(c.z - a.z, c.x - a.x);
    const dx = length ? (c.z - a.z) / length : Math.cos(b.yaw);
    const dz = length ? (a.x - c.x) / length : -Math.sin(b.yaw);
    if (i) distance += Math.hypot(b.x - samples[i - 1].x, b.z - samples[i - 1].z);
    for (const edge of [-half, half]) {
      positions.push(b.x + dx * edge, b.y + 0.02, b.z + dz * edge);
      uvs.push(edge, distance);
    }
    const k = i * 2;
    if (i) indices.push(k - 2, k, k - 1, k, k + 1, k - 1);
  }
  return { positions, uvs, indices, half };
}

export function pathExpand(params = {}, seed = null, ctx = {}) {
  const p = defaultsOf(PATH_PARAMS, params);
  const pts = normalizePoints(p.points);
  const rand = mulberry32(seed ?? p.seed);
  const hAt = p.drape && typeof ctx.heightAt === 'function' ? ctx.heightAt : () => 0;

  // Compute cumulative arc length along polyline
  const segLens = [];
  let totalLen = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    segLens.push(l);
    totalLen += l;
  }
  const spacing = Math.max(0.25, p.spacing);
  const steps = Math.max(2, Math.min(240, Math.ceil(totalLen / spacing)));
  const samples = [];

  for (let s = 0; s <= steps; s++) {
    const target = (s / steps) * totalLen;
    let acc = 0, segIdx = 0;
    while (segIdx < segLens.length - 1 && acc + segLens[segIdx] < target) {
      acc += segLens[segIdx];
      segIdx++;
    }
    const len = segLens[segIdx] || 1;
    const t = Math.min(1, Math.max(0, (target - acc) / len));
    const a = pts[segIdx], b = pts[segIdx + 1];
    const x = a[0] + (b[0] - a[0]) * t;
    const z = a[1] + (b[1] - a[1]) * t;
    const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    const y = hAt(x, z);
    const jitter = (rand() - 0.5) * 0.08;
    const scaleVar = 0.88 + rand() * 0.24;
    samples.push({ x, y, z, yaw, idx: s, jitter, scaleVar });
  }

  const postEvery = Math.max(1, Math.round(p.postEvery));
  const posts = [];
  for (let i = 0; i < samples.length; i++) {
    if (i === 0 || i === samples.length - 1 || i % postEvery === 0) posts.push(samples[i]);
  }

  // Hanging catenary bulbs between consecutive posts for string_lights
  const bulbs = [];
  if (p.style === 'string_lights') {
    const postH = Math.max(2.2, p.height);
    for (let i = 0; i < posts.length - 1; i++) {
      const a = posts[i], b = posts[i + 1];
      const span = Math.hypot(b.x - a.x, b.z - a.z);
      const nBulbs = Math.max(2, Math.min(14, Math.round(span / Math.max(0.45, spacing * 0.7))));
      for (let j = 1; j < nBulbs; j++) {
        const u = j / nBulbs;
        const sagDrop = 4 * u * (1 - u) * p.sag;
        bulbs.push({
          x: a.x + (b.x - a.x) * u,
          y: (a.y + (b.y - a.y) * u) + postH - sagDrop,
          z: a.z + (b.z - a.z) * u,
        });
      }
    }
  }

  return {
    style: p.style,
    width: pathWidth(p),
    height: p.style === 'string_lights' ? Math.max(2.2, p.height) : p.height,
    color: p.color,
    emit: p.emit,
    samples,
    posts,
    bulbs,
  };
}

// ============================================================================
// 2. SCATTER — organic trees / wind grass / wildflowers / rocks / bushes
// ============================================================================
export const SCATTER_PARAMS = [
  { key: 'preset', label: '群落类型', type: 'select', default: 'grass', options: [
    ['trees', '树林'], ['grass', '草丛'], ['flowers', '野花'], ['rocks', '乱石'], ['bushes', '灌木'],
  ] },
  { key: 'radius', label: '半径（米）', type: 'number', min: 1, max: 60, step: 0.5, default: 8 },
  { key: 'bounds', label: '矩形范围', type: 'points', hidden: true, default: null },
  { key: 'count', label: '数量', type: 'number', min: 5, max: 2000, step: 5, default: 240 },
  { key: 'seed', label: '种子', type: 'number', min: 1, max: 9999, step: 1, default: 42 },
  { key: 'minSlope', label: '最小坡度', type: 'number', min: 0, max: 1, step: 0.05, default: 0 },
  { key: 'maxSlope', label: '最大坡度', type: 'number', min: 0.05, max: 1.5, step: 0.05, default: 0.6 },
  { key: 'avoidPads', label: '避让地基', type: 'bool', default: true },
  { key: 'palette', label: '配色', type: 'points', hidden: true, default: null },
];

const SCATTER_HEIGHTS = { trees: 6.5, grass: 0.45, flowers: 0.35, rocks: 1.2, bushes: 1.1 };

export function scatterShape(params = {}) {
  const p = defaultsOf(SCATTER_PARAMS, params);
  const hw = Array.isArray(p.bounds) && p.bounds.length >= 2 ? Math.max(0.5, Number(p.bounds[0]) / 2) : Math.max(0.5, p.radius);
  const hd = Array.isArray(p.bounds) && p.bounds.length >= 2 ? Math.max(0.5, Number(p.bounds[1]) / 2) : Math.max(0.5, p.radius);
  const h = SCATTER_HEIGHTS[p.preset] ?? 1.0;
  const min = [-hw, 0, -hd];
  const max = [hw, h, hd];
  // Non-blocking coarse footprint so 1k grass blades NEVER blow up lintOps
  return { min, max, box: { min, max }, surfaces: [], solid: false };
}

export function scatterExpand(params = {}, seed = null, ctx = {}) {
  const p = defaultsOf(SCATTER_PARAMS, params);
  const rand = mulberry32(seed ?? p.seed);
  const hAt = typeof ctx.heightAt === 'function' ? ctx.heightAt : () => 0;
  const slopeAt = typeof ctx.slopeAt === 'function' ? ctx.slopeAt : () => 0;
  const onPad = p.avoidPads && typeof ctx.onPad === 'function' ? ctx.onPad : () => false;
  const densityScale = Math.min(1, Math.max(0.1, Number(ctx.densityScale) || 1.0));

  const maxCount = Math.max(1, Math.min(2000, Math.round(p.count)));
  const useRect = Array.isArray(p.bounds) && p.bounds.length >= 2;
  const hw = useRect ? Number(p.bounds[0]) / 2 : p.radius;
  const hd = useRect ? Number(p.bounds[1]) / 2 : p.radius;

  const all = [];
  const attempts = maxCount * 2;
  for (let i = 0; i < attempts && all.length < maxCount; i++) {
    let x, z;
    if (useRect) {
      x = (rand() * 2 - 1) * hw;
      z = (rand() * 2 - 1) * hd;
    } else {
      const ang = rand() * Math.PI * 2;
      const rad = Math.sqrt(rand()) * p.radius;
      x = Math.cos(ang) * rad;
      z = Math.sin(ang) * rad;
    }
    const yaw = rand() * Math.PI * 2;
    const scale = 0.72 + rand() * 0.62;
    const tint = rand();
    const variant = Math.floor(rand() * 3);

    if (onPad(x, z, 0.8)) continue;
    const sl = slopeAt(x, z);
    if (sl < p.minSlope || sl > p.maxSlope) continue;
    const y = hAt(x, z);
    all.push({ x, y, z, yaw, scale, tint, variant });
  }

  // Deterministic prefix truncation for quality tiers (low is strict subset of high!)
  const keepCount = Math.max(1, Math.min(all.length, Math.round(all.length * densityScale)));
  return {
    preset: p.preset,
    palette: p.palette,
    maxCount: all.length,
    instances: all.slice(0, keepCount),
  };
}

// ============================================================================
// 3. ARCH — deck / awning / pavilion / cabin / booth
// ============================================================================
export const ARCH_PARAMS = [
  { key: 'preset', label: '建筑类型', type: 'select', default: 'pavilion', options: [
    ['deck', '木栈台'], ['awning', '条纹遮阳棚'], ['pavilion', '凉亭'], ['cabin', '林间木屋'], ['booth', '集市摊位'],
  ] },
  { key: 'width', label: '宽（米）', type: 'number', min: 1.6, max: 16, step: 0.2, default: 5.0 },
  { key: 'depth', label: '深（米）', type: 'number', min: 1.6, max: 16, step: 0.2, default: 4.0 },
  { key: 'height', label: '高（米）', type: 'number', min: 1.8, max: 8, step: 0.1, default: 3.0 },
  { key: 'roofStyle', label: '屋顶', type: 'select', default: 'pitched', options: [
    ['pitched', '坡顶'], ['striped', '条纹棚顶'], ['flat', '平顶'],
  ] },
  { key: 'litWindows', label: '夜间暖窗', type: 'bool', default: true },
  { key: 'palette', label: '配色', type: 'points', hidden: true, default: null },
  { key: 'seed', label: '种子', type: 'number', min: 1, max: 9999, step: 1, default: 7 },
];

export function archShape(params = {}) {
  const p = defaultsOf(ARCH_PARAMS, params);
  const w = Math.max(1.2, p.width);
  const d = Math.max(1.2, p.depth);
  const deckH = p.preset === 'deck' ? 0.28 : 0.22;
  const totalH = p.preset === 'deck' ? deckH + 0.9 : p.height + (p.roofStyle === 'pitched' ? 0.95 : 0.35);
  const min = [-w / 2, 0, -d / 2];
  const max = [w / 2, totalH, d / 2];
  const margin = 0.25;
  const surfaces = [{ y: deckH, rect: [-w / 2 + margin, -d / 2 + margin, w / 2 - margin, d / 2 - margin] }];
  return { min, max, box: { min, max }, surfaces, solid: true };
}

export function archExpand(params = {}, seed = null, _ctx = {}) {
  const p = defaultsOf(ARCH_PARAMS, params);
  const pal = {
    main: p.palette?.main || '#8f6340',
    trim: p.palette?.trim || '#4f3726',
    roof: p.palette?.roof || '#b5563d',
    stripe: p.palette?.stripe || '#f3ead8',
    wall: p.palette?.wall || '#dfd2bc',
    window: p.palette?.window || '#ffd58a',
  };
  const w = Math.max(1.2, p.width);
  const d = Math.max(1.2, p.depth);
  const h = Math.max(1.8, p.height);
  const deckH = p.preset === 'deck' ? 0.28 : 0.22;
  const parts = [];
  const lightSockets = [];

  // Base platform / wooden deck
  parts.push({ role: 'deck', box: [0, deckH / 2, 0, w, deckH, d], color: pal.main, surface: true });

  const postH = h - deckH;
  const px = w / 2 - 0.16;
  const pz = d / 2 - 0.16;

  if (p.preset === 'deck') {
    // Low perimeter timber railings on 3 sides (leaving +Z front open)
    const railH = 0.85;
    for (const [x, z] of [[-px, -pz], [px, -pz], [-px, pz], [px, pz], [0, -pz]]) {
      parts.push({ role: 'post', box: [x, deckH + railH / 2, z, 0.12, railH, 0.12], color: pal.trim });
    }
    parts.push({ role: 'rail', box: [0, deckH + railH, -pz, w - 0.2, 0.08, 0.1], color: pal.trim });
    parts.push({ role: 'rail', box: [-px, deckH + railH, 0, 0.1, 0.08, d - 0.2], color: pal.trim });
    parts.push({ role: 'rail', box: [px, deckH + railH, 0, 0.1, 0.08, d - 0.2], color: pal.trim });
  } else {
    // Corner structural posts
    for (const [x, z] of [[-px, -pz], [px, -pz], [-px, pz], [px, pz]]) {
      parts.push({ role: 'post', box: [x, deckH + postH / 2, z, 0.16, postH, 0.16], color: pal.trim });
    }

    if (p.preset === 'cabin') {
      const wallT = 0.14;
      // Back & side walls + front doorway flanks
      parts.push({ role: 'wall', box: [0, deckH + postH / 2, -pz, w - 0.2, postH, wallT], color: pal.wall });
      parts.push({ role: 'wall', box: [-px, deckH + postH / 2, 0, wallT, postH, d - 0.2], color: pal.wall });
      parts.push({ role: 'wall', box: [px, deckH + postH / 2, 0, wallT, postH, d - 0.2], color: pal.wall });
      const flankW = Math.max(0.4, (w - 1.3) / 2);
      parts.push({ role: 'wall', box: [-(w / 2 - flankW / 2), deckH + postH / 2, pz, flankW, postH, wallT], color: pal.wall });
      parts.push({ role: 'wall', box: [w / 2 - flankW / 2, deckH + postH / 2, pz, flankW, postH, wallT], color: pal.wall });
      if (p.litWindows) {
        const winY = deckH + postH * 0.56;
        parts.push({ role: 'window', box: [-px - 0.06, winY, 0, 0.06, 0.9, Math.min(1.4, d * 0.4)], color: pal.window, nightAuto: true });
        parts.push({ role: 'window', box: [px + 0.06, winY, 0, 0.06, 0.9, Math.min(1.4, d * 0.4)], color: pal.window, nightAuto: true });
        parts.push({ role: 'window', box: [0, winY, -pz - 0.06, Math.min(1.8, w * 0.4), 0.9, 0.06], color: pal.window, nightAuto: true });
      }
    } else if (p.preset === 'booth') {
      // Counter + back wall panel
      parts.push({ role: 'counter', box: [0, deckH + 0.52, pz - 0.12, w - 0.35, 1.04, 0.58], color: pal.main, surface: true });
      parts.push({ role: 'wall', box: [0, deckH + postH * 0.45, -pz, w - 0.25, postH * 0.9, 0.12], color: pal.wall });
      if (p.litWindows) {
        parts.push({ role: 'window', box: [0, deckH + postH * 0.65, -pz + 0.08, Math.min(1.8, w * 0.55), 0.65, 0.06], color: pal.window, nightAuto: true });
      }
    }

    // Roof geometry descriptor
    const roofStyle = p.preset === 'awning' ? 'striped' : p.roofStyle;
    const roofOver = 0.35;
    if (roofStyle === 'striped') {
      const stripes = Math.max(4, Math.round(w * 2));
      const sw = (w + roofOver * 2) / stripes;
      for (let i = 0; i < stripes; i++) {
        const sx = -(w + roofOver * 2) / 2 + sw * (i + 0.5);
        parts.push({
          role: 'roof-stripe',
          box: [sx, h + 0.12, 0, sw + 0.01, 0.10, d + roofOver * 2],
          tiltX: 0.14,
          color: i % 2 === 0 ? pal.roof : pal.stripe,
        });
      }
    } else if (roofStyle === 'pitched') {
      parts.push({ role: 'roof-pitched', box: [0, h + 0.48, 0, w + roofOver * 2, 0.95, d + roofOver * 2], color: pal.roof });
    } else {
      parts.push({ role: 'roof-flat', box: [0, h + 0.10, 0, w + roofOver * 2, 0.20, d + roofOver * 2], color: pal.roof });
    }

    if (p.litWindows) {
      lightSockets.push({ offset: [0, h - 0.35, 0], color: pal.window, intensity: 16, distance: Math.max(10, Math.max(w, d) * 2.2), autoNight: true });
    }
  }

  return { preset: p.preset, deckHeight: deckH, width: w, depth: d, height: h, palette: pal, parts, lightSockets };
}

// ============================================================================
// 4. SIGN — crisp CanvasTexture bilingual / neon / cafe / street signage
// ============================================================================
export const SIGN_PARAMS = [
  { key: 'text', label: '招牌文字', type: 'text', default: '湖畔咖啡\nLAKESIDE CAFE' },
  { key: 'style', label: '样式', type: 'select', default: 'cafe', options: [
    ['cafe', '咖啡招牌'], ['wood', '木牌'], ['neon', '霓虹灯牌'], ['street', '街道路牌'],
  ] },
  { key: 'width', label: '宽（米）', type: 'number', min: 0.5, max: 6, step: 0.1, default: 1.8 },
  { key: 'height', label: '高（米）', type: 'number', min: 0.3, max: 3, step: 0.1, default: 0.9 },
  { key: 'color', label: '字色', type: 'color', default: '#fff4dc' },
  { key: 'bgColor', label: '底色', type: 'color', default: '#2c221b' },
  { key: 'emissive', label: '发光', type: 'bool', default: true },
  { key: 'postHeight', label: '立柱高（米）', type: 'number', min: 0, max: 4, step: 0.1, default: 1.4 },
];

export function signShape(params = {}) {
  const p = defaultsOf(SIGN_PARAMS, params);
  const w = Math.max(0.4, p.width);
  const h = Math.max(0.25, p.height);
  const ph = Math.max(0, p.postHeight);
  const min = [-w / 2, 0, -0.15];
  const max = [w / 2, ph + h, 0.15];
  return { min, max, box: { min, max }, surfaces: [], solid: true };
}

export function signExpand(params = {}, _seed = null, _ctx = {}) {
  const p = defaultsOf(SIGN_PARAMS, params);
  const lines = String(p.text || '美术台').split(/\\n|\n/).map((s) => s.trim()).filter(Boolean);
  const boardY = Math.max(0, p.postHeight) + p.height * 0.5;
  return {
    text: p.text,
    lines: lines.length ? lines : ['美术台'],
    style: p.style,
    width: Math.max(0.4, p.width),
    height: Math.max(0.25, p.height),
    postHeight: Math.max(0, p.postHeight),
    color: p.color,
    bgColor: p.bgColor,
    emissive: !!p.emissive,
    boardY,
    lightSocket: p.emissive ? { offset: [0, boardY, 0.25], color: p.color, intensity: p.style === 'neon' ? 14 : 8, distance: 8, autoNight: p.style !== 'neon' } : null,
  };
}

// ============================================================================
// 5. FX — zero-CPU-loop GPU TSL ambient particles
// ============================================================================
export const FX_PARAMS = [
  { key: 'preset', label: '特效预设', type: 'select', default: 'fireflies', options: [
    ['fireflies', '萤火虫'], ['campfire', '篝火火星'], ['smoke', '炊烟'], ['petals', '樱花瓣'], ['bubbles', '泡泡'], ['steam', '咖啡热气'],
  ] },
  { key: 'radius', label: '范围半径（米）', type: 'number', min: 0.2, max: 20, step: 0.2, default: 3.5 },
  { key: 'height', label: '高度（米）', type: 'number', min: 0.4, max: 16, step: 0.2, default: 2.6 },
  { key: 'count', label: '粒子数', type: 'number', min: 10, max: 1200, step: 10, default: 120 },
  { key: 'color', label: '颜色（空＝默认）', type: 'text', default: '' },
  { key: 'intensity', label: '强度', type: 'number', min: 0.1, max: 3, step: 0.1, default: 1.0 },
  { key: 'seed', label: '种子', type: 'number', min: 1, max: 9999, step: 1, default: 19 },
];

export const FX_DEFAULTS = Object.freeze({
  fireflies: { color: '#ffe47a', riseSpeed: 0.18, sway: 0.65, size: 0.085, hdr: 2.4, opacity: 0.90, mode: 'float', emitsLight: false },
  campfire:  { color: '#ff8a30', riseSpeed: 1.45, sway: 0.32, size: 0.065, hdr: 3.2, opacity: 0.92, mode: 'rise',  emitsLight: true  },
  smoke:     { color: '#c8cdd4', riseSpeed: 0.72, sway: 0.55, size: 0.42,  hdr: 0.9, opacity: 0.34, mode: 'rise',  emitsLight: false },
  petals:    { color: '#ffb8cc', riseSpeed: -0.65, sway: 0.85, size: 0.085, hdr: 1.15, opacity: 0.88, mode: 'fall', emitsLight: false },
  bubbles:   { color: '#bfeaff', riseSpeed: 0.55, sway: 0.40, size: 0.11,  hdr: 1.35, opacity: 0.58, mode: 'rise',  emitsLight: false },
  steam:     { color: '#f2f5fa', riseSpeed: 0.48, sway: 0.22, size: 0.22,  hdr: 0.95, opacity: 0.28, mode: 'rise',  emitsLight: false },
});

export function fxShape(params = {}) {
  const p = defaultsOf(FX_PARAMS, params);
  const r = Math.max(0.2, p.radius);
  const h = Math.max(0.4, p.height);
  const min = [-r, 0, -r];
  const max = [r, h, r];
  return { min, max, box: { min, max }, surfaces: [], solid: false };
}

export function fxExpand(params = {}, seed = null, ctx = {}) {
  const p = defaultsOf(FX_PARAMS, params);
  const cfg = FX_DEFAULTS[p.preset] || FX_DEFAULTS.fireflies;
  const rand = mulberry32(seed ?? p.seed);
  const densityScale = Math.min(1, Math.max(0.15, Number(ctx.densityScale) || 1.0));
  const maxCount = Math.max(8, Math.min(1200, Math.round(p.count)));
  const seeds = new Float32Array(maxCount * 4);
  for (let i = 0; i < maxCount; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.sqrt(rand());
    seeds[i * 4] = Math.cos(ang) * rad;
    seeds[i * 4 + 1] = rand();
    seeds[i * 4 + 2] = Math.sin(ang) * rad;
    seeds[i * 4 + 3] = rand() * Math.PI * 2;
  }
  const activeCount = Math.max(6, Math.round(maxCount * densityScale));
  return {
    preset: p.preset,
    radius: Math.max(0.2, p.radius),
    height: Math.max(0.4, p.height),
    color: p.color && /^#[0-9a-f]{6}$/i.test(p.color.trim()) ? p.color.trim() : cfg.color,
    intensity: p.intensity,
    cfg,
    maxCount,
    activeCount,
    seeds,
  };
}

// ---------- Unified registry dispatchers (for server/lib/solver.mjs & runtime.js) ----------
const REGISTRY = {
  path:    { PARAMS: PATH_PARAMS,    shape: pathShape,    expand: pathExpand },
  scatter: { PARAMS: SCATTER_PARAMS, shape: scatterShape, expand: scatterExpand },
  arch:    { PARAMS: ARCH_PARAMS,    shape: archShape,    expand: archExpand },
  sign:    { PARAMS: SIGN_PARAMS,    shape: signShape,    expand: signExpand },
  fx:      { PARAMS: FX_PARAMS,      shape: fxShape,      expand: fxExpand },
};

export function kindParams(kind) {
  return REGISTRY[kind]?.PARAMS ?? null;
}

export function kindShape(kind, params = {}) {
  if (REGISTRY[kind]) return REGISTRY[kind].shape(params);
  return builtinShape(kind, params);
}

export function kindExpand(kind, params = {}, seed = null, ctx = {}) {
  const entry = REGISTRY[kind];
  if (!entry) return null;
  return entry.expand(params, seed, ctx);
}
