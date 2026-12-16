export const isMoonTemplate = id => id === 'moon-bay@1' || id === 'moon-bay@2';
// GAI v4 public contract. Pure data validation only. No network, credentials or disk access.
// The server owns the trusted asset registry. Offline checks reject unresolved dependencies.
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export const TERRAIN_GRID_LIMIT = 2 * (512 ** 2 + 96 ** 2);
export const CHUNK_SIZE_M = 64;
export const PARCEL_CELL_SIZE_M = 16;
export const MAX_CHUNKS_PER_COMMIT = 4;

export const ALLOWED_BEHAVIOR_TYPES = Object.freeze([
  'proximity_bubble', 'toggle_door', 'hover_spin', 'night_emissive', 'checkpoint_collect', 'jump_pad', 'reaction',
]);
export const BUILTIN_PUBLIC_KINDS = Object.freeze([
  'terrain', 'ground', 'box', 'vehicle', 'sign', 'obelisk', 'arch', 'path',
  'scatter', 'lamp', 'fx', 'group', 'plinth', 'tholos', 'light',
]);
export const BUILTIN_KIND_BUDGETS = Object.freeze({
  terrain: Object.freeze({ triangles: 16384, drawCalls: 4, dynamicLights: 0 }),
  ground: Object.freeze({ triangles: 2, drawCalls: 1, dynamicLights: 0 }),
  box: Object.freeze({ triangles: 12, drawCalls: 1, dynamicLights: 0 }),
  vehicle: Object.freeze({ triangles: 1200, drawCalls: 3, dynamicLights: 0 }),
  sign: Object.freeze({ triangles: 64, drawCalls: 2, dynamicLights: 0 }),
  obelisk: Object.freeze({ triangles: 96, drawCalls: 1, dynamicLights: 0 }),
  arch: Object.freeze({ triangles: 640, drawCalls: 2, dynamicLights: 0 }),
  path: Object.freeze({ triangles: 512, drawCalls: 2, dynamicLights: 0 }),
  scatter: Object.freeze({ triangles: 1800, drawCalls: 2, dynamicLights: 0 }),
  lamp: Object.freeze({ triangles: 180, drawCalls: 2, dynamicLights: 1 }),
  fx: Object.freeze({ triangles: 128, drawCalls: 1, dynamicLights: 0 }),
  group: Object.freeze({ triangles: 0, drawCalls: 0, dynamicLights: 0 }),
  plinth: Object.freeze({ triangles: 256, drawCalls: 1, dynamicLights: 0 }),
  tholos: Object.freeze({ triangles: 1600, drawCalls: 3, dynamicLights: 0 }),
  light: Object.freeze({ triangles: 0, drawCalls: 0, dynamicLights: 1 }),
});
export const PARCEL_BUDGET_LIMITS = Object.freeze({
  nodes: 96,
  triangles: 25000,
  drawCalls: 20,
  dynamicLights: 1,
  behaviors: 8,
});
export const CHUNK_BUDGET_LIMITS = Object.freeze({
  nodes: 512,
  triangles: 100000,
  drawCalls: 80,
  dynamicLights: 2,
});

// Public roads in open worlds (open-ugc-v4-contracts.md 契约 4「路面净空」). Judged by
// the server preflight and commit only: an offline check cannot see the roads.
export const ROAD_CLEARANCE = Object.freeze({
  code: 'ROAD_CLEARANCE', status: 422,
  surface: Object.freeze({ kind: 'path', style: 'asphalt' }),
  clearanceM: 4.5,
  exemptKinds: Object.freeze(['path', 'vehicle']),
  noFootprintKinds: Object.freeze(['group', 'terrain']),
  jumpPad: Object.freeze({ behavior: 'jump_pad', maxRiseM: 2.5, attachmentTopM: 0.1 }),
  checkpoint: Object.freeze({ behavior: 'checkpoint_collect', maxExtentM: 2 }),
  assetFootprint: 'below-clearance',
  maxConflicts: 16,
  serverOnly: true,
});
export const isRoadSurface = (node) => node?.kind === ROAD_CLEARANCE.surface.kind
  && node?.params?.style === ROAD_CLEARANCE.surface.style;

const havenComponent = (size, triangles, drawCalls) =>
  Object.freeze({ size: Object.freeze(size), triangles, drawCalls });
export const HAVEN_CAPABILITIES = Object.freeze({
  format: 'nc-haven/1', hostKind: 'box', guide: '/haven-guide.md',
  minScale: 0.25, maxScale: 1.6,
  parcel: Object.freeze({ havenTriangles: 178000, havenDrawCalls: 80 }),
  chunk: Object.freeze({ havenTriangles: 1464000, havenDrawCalls: 720 }),
  components: Object.freeze({
    lodge: havenComponent([10,12,10], 78000, 28),
    house: havenComponent([8,12,8], 26000, 24),
    spire: havenComponent([7,20,7], 26000, 24),
    grove: havenComponent([10,13,10], 22000, 12),
    crag: havenComponent([14,12,14], 22000, 10),
    garden: havenComponent([5,2.5,3], 10000, 12),
    bridge: havenComponent([7,7,16], 32000, 14),
    quay: havenComponent([16,4,16], 18000, 14),
    boat: havenComponent([4,7,10], 20800, 18),
    relic: havenComponent([1.5,2,1.5], 8000, 10),
    basin: havenComponent([1,1,1], 1200, 3),
    tideway: havenComponent([16,12,16], 52200, 26),
    organ: havenComponent([3,3,1.6], 20000, 14),
    beacon: havenComponent([4,5,3], 22000, 16),
  }),
});

const BEHAVIORS = new Set(ALLOWED_BEHAVIOR_TYPES);
const BUILTIN_KINDS = new Set(BUILTIN_PUBLIC_KINDS);
const WORLD_BACKDROP_KINDS = new Set(['terrain', 'ground']);
const PROTOTYPE_PATH = /(?:^|[./[\]'"\\\s])(?:__proto__|prototype|constructor)(?=$|[./[\]'"\\\s])/;
const SCRIPT_PATH = /(?:^|[./[\]'"\\\s])(?:script|code|eval|js)(?=$|[./[\]'"\\\s])/i;
const ASSET_FIELD = /(?:src|texture|model|asset)(?:id|url|path|ref)?$/i;
const MAX_BYTES = 262144;
const MAX_OPS = 128;
const MAX_DEPTH = 16;
const MAX_TEXT = 512;
const LIMITS = [
  ['nodes', CHUNK_BUDGET_LIMITS.nodes, 'CHUNK_NODE_LIMIT_EXCEEDED'],
  ['triangles', CHUNK_BUDGET_LIMITS.triangles, 'CHUNK_TRIANGLE_LIMIT_EXCEEDED'],
  ['drawCalls', CHUNK_BUDGET_LIMITS.drawCalls, 'CHUNK_DRAW_CALL_LIMIT_EXCEEDED'],
  ['dynamicLights', CHUNK_BUDGET_LIMITS.dynamicLights, 'CHUNK_LIGHT_LIMIT_EXCEEDED'],
  ['havenTriangles', HAVEN_CAPABILITIES.chunk.havenTriangles, 'CHUNK_HAVEN_TRIANGLE_LIMIT_EXCEEDED'],
  ['havenDrawCalls', HAVEN_CAPABILITIES.chunk.havenDrawCalls, 'CHUNK_HAVEN_DRAW_CALL_LIMIT_EXCEEDED'],
];
const PARCEL_LIMITS = [
  ['nodes', PARCEL_BUDGET_LIMITS.nodes, 'PARCEL_NODE_LIMIT_EXCEEDED'],
  ['triangles', PARCEL_BUDGET_LIMITS.triangles, 'PARCEL_TRIANGLE_LIMIT_EXCEEDED'],
  ['drawCalls', PARCEL_BUDGET_LIMITS.drawCalls, 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED'],
  ['dynamicLights', PARCEL_BUDGET_LIMITS.dynamicLights, 'PARCEL_LIGHT_LIMIT_EXCEEDED'],
  ['behaviors', PARCEL_BUDGET_LIMITS.behaviors, 'PARCEL_BEHAVIOR_LIMIT_EXCEEDED'],
  ['havenTriangles', HAVEN_CAPABILITIES.parcel.havenTriangles, 'PARCEL_HAVEN_TRIANGLE_LIMIT_EXCEEDED'],
  ['havenDrawCalls', HAVEN_CAPABILITIES.parcel.havenDrawCalls, 'PARCEL_HAVEN_DRAW_CALL_LIMIT_EXCEEDED'],
];
const ZERO_VEC3 = Object.freeze([0, 0, 0]);
const ONE_VEC3 = Object.freeze([1, 1, 1]);
const KEY_PROTO = 1;
const KEY_SCRIPT = 2;
const KEY_ASSET = 4;
const KEY_BEHAVIORS = 8;
const KEY_FLAGS_MAX_ENTRIES = 4096;
const KEY_FLAGS_CACHE = new Map();

export const record = (value) => value !== null && typeof value === 'object'
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const own = (value, key) => Object.hasOwn(value ?? {}, key) ? value[key] : undefined;
export const text = (value) => typeof value === 'string' && value.length > 0
  && (value.charCodeAt(0) > 32 && value.charCodeAt(value.length - 1) > 32 ? true : value.trim().length > 0);
export const vector = (value) => Array.isArray(value) && value.length === 3
  && Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2]);
export const count = (value) => Number.isSafeInteger(value) && value >= 0;
export const issue = (code, path, details) => ({ code, path, ...details });

function snapshotPath(pathStack) {
  const out = new Array(pathStack.length);
  for (let i = 0; i < pathStack.length; i++) out[i] = String(pathStack[i]);
  return out;
}

function classifyKey(key) {
  let flags = KEY_FLAGS_CACHE.get(key);
  if (flags !== undefined) return flags;
  flags = 0;
  if (PROTOTYPE_PATH.test(key)) flags |= KEY_PROTO;
  if (SCRIPT_PATH.test(key)) flags |= KEY_SCRIPT;
  if (ASSET_FIELD.test(key)) flags |= KEY_ASSET;
  if (key === 'behaviors') flags |= KEY_BEHAVIORS;
  if (key.length <= 64 && KEY_FLAGS_CACHE.size < KEY_FLAGS_MAX_ENTRIES) {
    KEY_FLAGS_CACHE.set(key, flags);
  }
  return flags;
}

function scanValue(value, pathStack, depth, errors, visit) {
  if (value === null || typeof value === 'boolean') return;
  const kind = typeof value;
  if (kind === 'number') {
    if (!Number.isFinite(value)) errors.push(issue('NON_FINITE_NUMBER', snapshotPath(pathStack)));
    return;
  }
  if (kind === 'string') {
    if (value.length > MAX_TEXT && [...value].length > MAX_TEXT) {
      errors.push(issue('TEXT_TOO_LONG', snapshotPath(pathStack)));
    }
    return;
  }
  if (Array.isArray(value)) {
    if (depth > MAX_DEPTH) {
      errors.push(issue('MAX_DEPTH_EXCEEDED', snapshotPath(pathStack)));
      return;
    }
    const nextDepth = depth + 1;
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      if (item === null || typeof item === 'boolean') continue;
      const itemType = typeof item;
      if (itemType === 'number') {
        if (!Number.isFinite(item)) {
          pathStack.push(i);
          errors.push(issue('NON_FINITE_NUMBER', snapshotPath(pathStack)));
          pathStack.pop();
        }
        continue;
      }
      if (itemType === 'string') {
        if (item.length > MAX_TEXT && [...item].length > MAX_TEXT) {
          pathStack.push(i);
          errors.push(issue('TEXT_TOO_LONG', snapshotPath(pathStack)));
          pathStack.pop();
        }
        continue;
      }
      if (item === undefined && !(i in value)) continue;
      pathStack.push(i);
      scanValue(item, pathStack, nextDepth, errors, visit);
      pathStack.pop();
    }
    return;
  }
  if (kind !== 'object') {
    errors.push(issue('INVALID_JSON_VALUE', snapshotPath(pathStack)));
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    errors.push(issue('INVALID_JSON_VALUE', snapshotPath(pathStack)));
    return;
  }
  if (depth > MAX_DEPTH) {
    errors.push(issue('MAX_DEPTH_EXCEEDED', snapshotPath(pathStack)));
    return;
  }
  const hasProto = proto !== null;
  const nextDepth = depth + 1;
  for (const key in value) {
    if (hasProto && !Object.hasOwn(value, key)) continue;
    const child = value[key];
    const flags = classifyKey(key);
    if (flags !== 0) {
      pathStack.push(key);
      if (flags & KEY_PROTO) errors.push(issue('PROTOTYPE_PATH_FORBIDDEN', snapshotPath(pathStack)));
      if (flags & KEY_SCRIPT) errors.push(issue('EXECUTABLE_FIELD_FORBIDDEN', snapshotPath(pathStack)));
      if (visit && (flags & (KEY_ASSET | KEY_BEHAVIORS))) visit(flags, child, pathStack);
      scanValue(child, pathStack, nextDepth, errors, visit);
      pathStack.pop();
      continue;
    }
    if (child === null || typeof child === 'boolean') continue;
    const childType = typeof child;
    if (childType === 'number') {
      if (!Number.isFinite(child)) {
        pathStack.push(key);
        errors.push(issue('NON_FINITE_NUMBER', snapshotPath(pathStack)));
        pathStack.pop();
      }
      continue;
    }
    if (childType === 'string') {
      if (child.length > MAX_TEXT && [...child].length > MAX_TEXT) {
        pathStack.push(key);
        errors.push(issue('TEXT_TOO_LONG', snapshotPath(pathStack)));
        pathStack.pop();
      }
      continue;
    }
    pathStack.push(key);
    scanValue(child, pathStack, nextDepth, errors, visit);
    pathStack.pop();
  }
}

// Public geometry is data, with a box proxy for older clients. The highest
// resolution is billed even when the client chooses the distant silhouette.
export const PACK_CAPABILITIES = Object.freeze({
  format: 'nc-assembly/1', hostKind: 'box', materials: 6, parts: 48, instances: 96,
  triangles: 24000, maxBytes: 32768, maxSide: 16,
  finishes: Object.freeze(['wood','stone','plank','wick']),
  forms: ['lathe', 'rail', 'block'], levels: [1, 0.5, 0.25],
  guide: '/pack-guide.md', tool: '/wishdesk-pack.mjs',
  vertexColors: true,
});

const inRange = (x, lo, hi) => Number.isFinite(x) && x >= lo && x <= hi;
const packKeys = (obj, keys) => record(obj) && Object.keys(obj).every(k => keys.includes(k));
const validTriplet = (v, min, max) => vector(v) && v.every(x => inRange(x, min, max));
const packColor = value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

// With pack.vertexColors, plain solid surfaces that differ only in color share
// one mesh. Renderer and meter both call this, so billing equals actual draws.
const plainSurface = m => record(m) && m.finish === undefined && (m.emit ?? 0) === 0;
export function assemblyDrawSlot(pack, slot) {
  const materials = pack?.vertexColors === true && Array.isArray(pack.materials) ? pack.materials : null;
  const self = materials?.[slot];
  if (!plainSurface(self)) return slot;
  const r = self.roughness ?? 0.65, m = self.metalness ?? 0, c = self.clearcoat ?? 0;
  for (let i = 0; i < slot; i++) {
    const other = materials[i];
    if (plainSurface(other) && (other.roughness ?? 0.65) === r && (other.metalness ?? 0) === m
      && (other.clearcoat ?? 0) === c) return i;
  }
  return slot;
}

// Only client-shipped geometry can use this reserve. No meshes, material
// resolvers, URLs or caller-supplied cost/extent estimates enter the recipe.
export function inspectHaven(params) {
  const { components, minScale, maxScale } = HAVEN_CAPABILITIES;
  const recipe = params?.haven;
  const fail = (code, ...path) => ({ ok: false, code, path });
  const keys = recipe?.kind === 'beacon' ? ['kind','seed','tint','sourceWorkId'] : ['kind','seed','tint'];
  if (!packKeys(params, ['size','haven']) || !packKeys(recipe, keys)) {
    return fail('HAVEN_SCHEMA');
  }
  if (typeof recipe.kind !== 'string' || !Object.hasOwn(components, recipe.kind)) {
    return fail('HAVEN_KIND', 'haven', 'kind');
  }
  if (!count(recipe.seed)) return fail('HAVEN_SEED', 'haven', 'seed');
  if (!packColor(recipe.tint)) return fail('HAVEN_TINT', 'haven', 'tint');
  if (Object.hasOwn(recipe,'sourceWorkId') &&
      (typeof recipe.sourceWorkId !== 'string' || !signalName.test(recipe.sourceWorkId))) {
    return fail('HAVEN_SCHEMA', 'haven', 'sourceWorkId');
  }
  const { size, triangles, drawCalls } = components[recipe.kind];
  if (!vector(params.size) || !params.size.every((v,i) => inRange(v, size[i]*minScale, size[i]*maxScale))) {
    return fail('HAVEN_SIZE', 'size');
  }
  return { ok: true, cost: { triangles, drawCalls, dynamicLights: 0 } };
}

// An admitted footprint cannot overlap a second parcel, so even a quay
// touching a 64 m boundary has exactly one chunk to debit. Angles match
// SceneRuntime (degrees). Animated rotations reserve their swept radius.
export function inspectHavenNode(node) {
  if (node?.kind !== 'box') return { ok: false, ...issue('HAVEN_SCHEMA', ['kind']) };
  const result = inspectHaven(node.params);
  if (!result.ok) return { ...result, path: ['params', ...result.path] };
  const { p, r = ZERO_VEC3, s = ONE_VEC3 } = node.transform ?? {};
  if (node.parent != null || node.position !== undefined || node.overrides?.motion != null ||
      !packKeys(node.transform, ['p','r','s']) || !vector(p) || !p.every(x => Math.abs(x) <= 1e6) ||
      !vector(s) || !s.every(x => x === 1) || !vector(r) || r[0] !== 0 || r[2] !== 0 || Math.abs(r[1]) > 1e6) {
    return { ok: false, code: 'HAVEN_TRANSFORM', path: ['transform'] };
  }
  const cell = PARCEL_CELL_SIZE_M;
  const gx = Math.floor(p[0]/cell), gz = Math.floor(p[2]/cell);
  if (!text(node.meta?.workId) || node.meta?.parcelId !== `p_${gx}_${gz}`) {
    return { ok: false, code: 'HAVEN_BINDING', path: ['meta'] };
  }
  const [w, h, d] = node.params.size;
  const yaw = r[1] * Math.PI / 180;
  const c = Math.abs(Math.cos(yaw)), a = Math.abs(Math.sin(yaw));
  let dx = (c*w + a*d)/2, dz = (a*w + c*d)/2;
  for (const b of Array.isArray(node.meta.behaviors) ? node.meta.behaviors : []) {
    if (b?.type === 'toggle_door' || (b?.type === 'reaction' && b.turn) || b?.type === 'hover_spin') {
      const tilt = b.type === 'hover_spin' && ['x','z'].includes(b.axis);
      dx = dz = Math.max(dx, dz, Math.hypot(w/2, d/2, tilt ? h : 0));
    }
  }
  if (Math.abs(p[0] - (gx+.5)*cell) + dx > cell/2 + 1e-9 ||
      Math.abs(p[2] - (gz+.5)*cell) + dz > cell/2 + 1e-9) {
    return { ok: false, code: 'HAVEN_BOUNDS', path: ['transform','p'] };
  }
  return result;
}

export function inspectAssembly(params) {
  const limit = PACK_CAPABILITIES;
  const pack = params?.pack;
  const fail = (code, path = []) => ({ ok: false, code, path });
  if (!packKeys(pack, ['format','materials','parts','vertexColors']) || pack.format !== limit.format) return fail('PACK_VERSION');
  if (pack.vertexColors !== undefined && typeof pack.vertexColors !== 'boolean') return fail('PACK_VERTEX_COLORS', ['vertexColors']);
  if (!validTriplet(params.size, 0.02, limit.maxSide)) return fail('PACK_PROXY', ['size']);
  const { materials, parts } = pack;
  if (!Array.isArray(materials) || !inRange(materials.length, 1, limit.materials)) return fail('PACK_MATERIALS');
  if (!Array.isArray(parts) || !inRange(parts.length, 1, limit.parts)) return fail('PACK_PARTS');
  if (new TextEncoder().encode(JSON.stringify(pack)).length > limit.maxBytes) return fail('PACK_SIZE');
  for (let i = 0; i < materials.length; i++) {
    const m = materials[i];
    if (!packKeys(m, ['color','metalness','roughness','emit','clearcoat','finish']) || !packColor(m.color)
      || (m.finish!==undefined && !PACK_CAPABILITIES.finishes.includes(m.finish))
      || !inRange(m.metalness ?? 0, 0, 1) || !inRange(m.roughness ?? 0.65, 0.04, 1)
      || !inRange(m.clearcoat ?? 0, 0, 1) || !inRange(m.emit ?? 0, 0, 3)) {
      return fail('PACK_MATERIAL', ['materials',i]);
    }
  }
  let instances = 0;
  const counts = [0,0,0];
  const slots = new Set();
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i], key = ['parts', i];
    if (!record(p) || !limit.forms.includes(p.form) || !Number.isInteger(p.slot) ||
        !inRange(p.slot, 0, materials.length - 1)) return fail('PACK_PART', key);
    slots.add(assemblyDrawSlot(pack, p.slot));
    const copies = p.copies;
    if (!Array.isArray(copies) || !copies.length || (instances += copies.length) > limit.instances) {
      return fail('PACK_INSTANCES', [...key, 'copies']);
    }
    const allowed = ['form','slot','copies'];
    let min, max;
    if (p.form === 'block') {
      if (!packKeys(p, [...allowed, 'size']) || !validTriplet(p.size, 0.002, limit.maxSide)) return fail('PACK_BLOCK', key);
      min = p.size.map(d => -d / 2); max = p.size.map(d => d / 2);
    } else {
      if (!Number.isInteger(p.segments) || !inRange(p.segments, 6, 96)
        || !Array.isArray(p.points) || !inRange(p.points.length, 2, 96)) return fail('PACK_SEGMENTS', key);
      if (p.form === 'lathe') {
        if (!packKeys(p,[...allowed,'segments','points']) || !p.points.every(v =>
          Array.isArray(v) && v.length === 2 && inRange(v[0],0,8) && inRange(v[1],-16,16))) return fail('PACK_PROFILE', key);
        const radius = Math.max(...p.points.map(v => v[0]));
        const y = p.points.map(v => v[1]);
        min = [-radius, Math.min(...y), -radius]; max = [radius, Math.max(...y), radius];
      } else {
        if (!packKeys(p,[...allowed,'segments','points','radius']) || !inRange(p.radius,0.002,2)
          || !p.points.every(v => validTriplet(v,-16,16))
          || p.points.some((v,j) => j && v.every((x,k) => x === p.points[j-1][k]))) return fail('PACK_RAIL', key);
        min = [0,1,2].map(k => Math.min(...p.points.map(v => v[k])) - p.radius);
        max = [0,1,2].map(k => Math.max(...p.points.map(v => v[k])) + p.radius);
      }
    }
    for (let level = 0; level < limit.levels.length; level++) {
      const segments = Math.max(6,Math.round(p.segments * limit.levels[level]));
      counts[level] += copies.length * (p.form === 'block' ? 12 : 2 * segments * (p.points.length - 1));
    }
    if (counts[0] > limit.triangles) return fail('PACK_TRIANGLES', key);
    for (let j = 0; j < copies.length; j++) {
      const copy = copies[j], path = [...key,'copies',j];
      if (!packKeys(copy, ['p','yaw','scale']) || !validTriplet(copy.p,-16,16)
        || !inRange(copy.yaw ?? 0,-360,360) || !inRange(copy.scale ?? 1,0.01,16)) return fail('PACK_TRANSFORM', path);
      const a = (copy.yaw ?? 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), scale = copy.scale ?? 1;
      const [w,h,d] = params.size, [x,y,z] = copy.p;
      // Eight transformed box corners bound the procedural surface at every LOD.
      if (y + min[1]*scale < -1e-5 || y + max[1]*scale > h + 1e-5) return fail('PACK_OUTSIDE_PROXY', path);
      for (const u of [min[0],max[0]]) for (const v of [min[2],max[2]]) {
        if (Math.abs(x + scale*(u*c + v*s)) > w/2 + 1e-5 || Math.abs(z + scale*(v*c-u*s)) > d/2 + 1e-5) {
          return fail('PACK_OUTSIDE_PROXY', path);
        }
      }
    }
  }
  return { ok: true, instances, trianglesByLevel: counts,
    cost: { triangles: counts[0], drawCalls: slots.size, dynamicLights: 0 } };
}

// Life declarations travel with a node, never with an instance or its private custody state.
export const LIFE_LIMITS = Object.freeze({
  grips: 6, slots: 8, gripCapacity: 4, items: 6, itemTriangles: 1000, pocketTriangles: 2000,
  seatSec: 90, renewSec: 30, idleSec: 900, slotDays: 30, defaultDays: 7, loanDays: 7,
  defaultLoanDays: 3, loanOfferHours: 24, giftOfferHours: 72, recallHours: 24,
  approvalHours: 72, keyDays: 30, custodyPerMinute: 6,
  seatPerMinute: 20, actorReceipts: 256, pendingPerSender: 6, pendingPerPair: 2,
  pendingPerWork: 16, invitesPerDay: 3, cooldownHours: 24, invitationDays: 30,
  returnDays: 30, returnReceipts: 32,
});
export const LIFE_ACTIONS = Object.freeze([
  'world.grip', 'world.release', 'item.take', 'item.place', 'item.return',
  'item.lend', 'item.gift', 'item.accept', 'item.decline', 'item.revoke',
  'slot.grant', 'slot.revoke', 'slot.request',
]);
const lifeId = id => typeof id === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(id)
  && !/^(?:agt|rft|hum|dev|ghp|gho|glpat|sk|pk)_[A-Za-z0-9_-]{8,}$/i.test(id)
  && !Object.hasOwn(Object.prototype, id) && !['prototype','eval','script','js','code'].includes(id);
const lifeVec = v => vector(v) && v.every(n => Math.abs(n) <= 1e6);
const positiveVec = v => lifeVec(v) && v.every(n => n > 0);
const lifeKeys = (o, fields) => record(o) && Object.keys(o).every(k => fields.includes(k));
export function validMachineLabels(machine) {
  if (!machine || !Object.hasOwn(machine,'labels'))return true;
  if (!record(machine.labels) || !Array.isArray(machine.states))return false;
  const ids=new Set();
  for (const state of machine.states) {
    ids.add(state?.id);
    if (record(state?.on)) for(const event of Object.keys(state.on))ids.add(event);
  }
  return Object.entries(machine.labels).every(([id,map])=>ids.has(id) && record(map) &&
    Object.keys(map).length>0 && Object.entries(map).every(([locale,word])=>
      ['en','zh-CN','ja'].includes(locale) && typeof word==='string' && !!word.trim() &&
      Array.from(word).length<=48 && !/[\p{Cc}\p{Cf}<>]/u.test(word)));
}

export function inspectLifeNode(node) {
  const {grips,slots,workId} = node?.meta || {};
  if (grips == null && slots == null) return null;
  const fail = field => ({code: field === 'grips' ? 'INVALID_GRIP' : 'INVALID_SLOT',field});
  const gripFail = fail('grips'), slotFail = fail('slots');
  if (!text(workId) || node.parent != null || ['terrain','ground'].includes(node.kind)) return grips != null ? gripFail : slotFail;
  if (grips != null && (!Array.isArray(grips) || !grips.length || grips.length > LIFE_LIMITS.grips)) return gripFail;
  if (slots != null && (!Array.isArray(slots) || !slots.length || slots.length > LIFE_LIMITS.slots)) return slotFail;
  const ids = new Set(), wearable = [];
  for (const g of grips || []) {
    if (!lifeKeys(g,['id','pose','cap','p','r']) || !lifeId(g.id) || ids.has(g.id) ||
        !['sit','lie','lean','hold','wear'].includes(g.pose) || !lifeVec(g.p) || !lifeVec(g.r) ||
        !Number.isInteger(g.cap) || g.cap < 1 || g.cap > LIFE_LIMITS.gripCapacity) return gripFail;
    ids.add(g.id);
    if (g.pose === 'hold' || g.pose === 'wear') wearable.push(g.pose);
  }
  for (const s of slots || []) {
    if (!lifeKeys(s,['id','p','size','max','ttlSec','accepts','policy']) || !lifeId(s.id) || ids.has(s.id) ||
        !lifeVec(s.p) || !positiveVec(s.size) || !Number.isSafeInteger(s.max) || s.max < 1 ||
        !['open','key','approve'].includes(s.policy) || !Array.isArray(s.accepts) || !s.accepts.length ||
        !s.accepts.every(k => ['hold','wear'].includes(k)) || new Set(s.accepts).size !== s.accepts.length ||
        (s.ttlSec !== undefined && (!Number.isInteger(s.ttlSec) || s.ttlSec < 86400 ||
          s.ttlSec > LIFE_LIMITS.slotDays * 86400))) return slotFail;
    ids.add(s.id);
  }
  let portable = null;
  if (wearable.length) {
    const size = node.params?.size, scale = node.transform?.s ?? node.transform?.scale ?? [1,1,1];
    if (node.kind !== 'box' || node.params?.haven !== undefined || !positiveVec(size) || !positiveVec(scale) ||
        wearable.length !== grips.length || grips.some(g => g.cap !== 1) || slots != null) return gripFail;
    const triangles = node.params?.pack === undefined ? BUILTIN_KIND_BUDGETS.box.triangles : inspectAssembly(node.params).cost?.triangles;
    if (!Number.isSafeInteger(triangles) || triangles > LIFE_LIMITS.itemTriangles) return gripFail;
    portable = { poses:wearable, triangles, size:size.map((n,i)=>n*scale[i]) };
  }
  return {grips:grips || [],slots:slots || [],portable};
}

// Server calls this on the final, complete set of touched works. Local preflight can
// only check the supplied parcel and does not pretend to know about distant nodes.
export function checkLifeCounts(nodes) {
  const totals = new Map(), errors = [];
  let i = -1;
  for (const node of nodes) {
    ++i;
    const meta = node?.meta;
    if (meta?.grips == null && meta?.slots == null) continue;
    const parsed = inspectLifeNode(node);
    const totalsForWork = totals.get(meta.workId) || {grips:0,slots:0};
    if (parsed.code) errors.push(issue(parsed.code,['nodes',String(i),'meta',parsed.field]));
    else for (const field of ['grips','slots']) {
      totalsForWork[field] += parsed[field].length;
      if (totalsForWork[field] > LIFE_LIMITS[field]) errors.push(issue(field === 'grips' ? 'INVALID_GRIP' : 'INVALID_SLOT',
        ['nodes',String(i),'meta',field],{limit:LIFE_LIMITS[field], actual:totalsForWork[field]}));
    }
    totals.set(meta.workId,totalsForWork);
  }
  return errors;
}

// GAI v5 §3.2.3 homes: a building's public `meta.housing` declaration opens per-account private rooms.
// Room geometry comes from a public plan file; only lease state and the layout are stored per person.
export const HOME_LIMITS = Object.freeze({
  leaseDays: 30, homesPerWorld: 1, planSlots: 6,
  modelNodes: 48, modelTriangles: 4000, modelDrawCalls: 12,
  showcaseItems: 3, showcaseGroups: 8, actionsPerMinute: 30, trackedWorks: 512,
});
export const HOME_ACTIONS = Object.freeze(['home.rent', 'home.enter', 'home.place', 'home.move', 'home.stow',
  'home.leave', 'home.showcase', 'home.unshowcase', 'home.visit']);
export const HOME_SLOT_TYPES = Object.freeze(['sill', 'desk', 'wall', 'cabinet']);
export const HOUSING_KINDS = Object.freeze(['apartment']);
const homeId = id => typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id);
const near = (v, max) => vector(v) && v.every(x => Math.abs(x) <= max);
const i18nTitle = v => record(v) && ['en', 'zh-CN', 'ja'].every(k => text(v[k]) && v[k].length <= 80) && Object.keys(v).length === 3;

// A plan is public repository data (format nc-home-plan/1). Interior metres, origin at floor centre,
// +z toward the door. The client builds floor, walls, door and window from these numbers.
export function inspectHomePlan(plan) {
  const fail = field => ({ ok: false, field });
  if (!record(plan) || !Object.keys(plan).every(k => ['format', 'id', 'titleI18n', 'size', 'door', 'window', 'spawn', 'slots'].includes(k))) return fail('plan');
  if (plan.format !== 'nc-home-plan/1') return fail('format');
  if (!homeId(plan.id)) return fail('id');
  if (!i18nTitle(plan.titleI18n)) return fail('titleI18n');
  const [w, h, d] = Array.isArray(plan.size) ? plan.size : [];
  if (!vector(plan.size) || !(w >= 3 && w <= 8 && h >= 2.4 && h <= 4 && d >= 3 && d <= 8)) return fail('size');
  const inside = (p, margin = 0) => vector(p) && Math.abs(p[0]) <= w / 2 - margin && p[1] >= 0 && p[1] <= h && Math.abs(p[2]) <= d / 2 - margin;
  if (!record(plan.door) || !inside(plan.door.p) || !(plan.door.width >= 0.8 && plan.door.width <= 2)) return fail('door');
  if (!record(plan.window) || !inside(plan.window.p) || !Array.isArray(plan.window.size) || plan.window.size.length !== 2 ||
      !plan.window.size.every(x => Number.isFinite(x) && x > 0 && x <= 4)) return fail('window');
  if (!record(plan.spawn) || !inside(plan.spawn.p, 0.4) || !Number.isFinite(plan.spawn.yaw)) return fail('spawn');
  if (!Array.isArray(plan.slots) || !plan.slots.length || plan.slots.length > HOME_LIMITS.planSlots) return fail('slots');
  const ids = new Set();
  for (const s of plan.slots) {
    if (!record(s) || !Object.keys(s).every(k => ['id', 'type', 'p', 'size', 'yaw'].includes(k)) || !homeId(s.id) || ids.has(s.id) ||
        !HOME_SLOT_TYPES.includes(s.type) || !inside(s.p) || !vector(s.size) || !s.size.every(x => x > 0.1 && x <= 2) ||
        (s.yaw !== undefined && !Number.isFinite(s.yaw))) return fail('slots');
    ids.add(s.id);
  }
  return { ok: true };
}

// `meta.housing` on a work's root node: {kind, plan, entry, exit, showcase?}. Points are metres in the
// node frame: world = transform.p + yaw(transform.r[1]) · point, not scaled by transform.s.
export function inspectHousingNode(node, planIds = []) {
  const housing = node?.meta?.housing;
  if (housing == null) return null;
  const fail = field => ({ code: 'INVALID_HOUSING', field });
  if (!text(node.meta.workId) || node.parent != null || ['terrain', 'ground', 'path'].includes(node.kind)) return fail('node');
  if (!record(housing) || !Object.keys(housing).every(k => ['kind', 'plan', 'entry', 'exit', 'showcase'].includes(k))) return fail('housing');
  if (!HOUSING_KINDS.includes(housing.kind)) return fail('kind');
  if (!planIds.includes(housing.plan)) return fail('plan');
  if (!near(housing.entry, 32)) return fail('entry');
  if (!near(housing.exit, 32)) return fail('exit');
  const run = Math.hypot(housing.entry[0] - housing.exit[0], housing.entry[2] - housing.exit[2]);
  if (run < 0.3 || run > 4 || Math.abs(housing.entry[1] - housing.exit[1]) > 0.6) return fail('exit');
  if (housing.showcase !== undefined && (!record(housing.showcase) ||
      !Object.keys(housing.showcase).every(k => ['p', 'yaw'].includes(k)) || !near(housing.showcase.p, 32) ||
      (housing.showcase.yaw !== undefined && !(Number.isFinite(housing.showcase.yaw) && Math.abs(housing.showcase.yaw) <= 360)))) {
    return fail('showcase');
  }
  return { ok: true, housing };
}

// Node-frame point to world, the rule `meta.housing` points use.
export function housingPoint(node, point) {
  const p = node?.transform?.p ?? [0, 0, 0], yaw = (node?.transform?.r?.[1] ?? 0) * Math.PI / 180;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [p[0] + point[0] * c + point[2] * s, p[1] + point[1], p[2] - point[0] * s + point[2] * c];
}

// A home model's render cost: the whole source work, priced like the public budget gate prices it.
export function inspectModelCost(nodes, assetBudget = () => null) {
  const total = { nodes: 0, triangles: 0, drawCalls: 0 };
  for (const node of nodes) {
    let cost = null;
    if (node?.params?.haven !== undefined) {
      const result = inspectHaven(node.params);
      cost = result.ok && result.cost;
    } else if (node?.kind === 'box' && node.params?.pack !== undefined) {
      const result = inspectAssembly(node.params);
      cost = result.ok && result.cost;
    } else if (node?.kind === 'asset') cost = assetBudget(node.params?.asset);
    else cost = Object.hasOwn(BUILTIN_KIND_BUDGETS, node?.kind) ? BUILTIN_KIND_BUDGETS[node.kind] : null;
    if (!cost) return { ok: false, field: 'kind' };
    total.nodes++;
    total.triangles += cost.triangles;
    total.drawCalls += cost.drawCalls;
  }
  for (const [field, limit] of [['nodes', HOME_LIMITS.modelNodes], ['triangles', HOME_LIMITS.modelTriangles],
    ['drawCalls', HOME_LIMITS.modelDrawCalls]]) {
    if (total[field] > limit) return { ok: false, field, limit, actual: total[field] };
  }
  return { ok: true, cost: total };
}

export const SIGNAL_LIMITS = Object.freeze({ emit: 4, listen: 8, perSecond: 2, maxLevel: 15 });
export const SIGNAL_FALLBACKS = Object.freeze(['idle', 'active']);
const signalName = /^[a-zA-Z0-9_.-]{1,80}$/;

// Declarations, never observed visitor activity, determine a work's budget.
export function checkSignalCounts(nodes) {
  const totals = new Map(), errors = [];
  let i = -1;
  for (const node of nodes) {
    ++i;
    const meta = node?.meta;
    if (!Array.isArray(meta?.behaviors)) continue;
    for (const rule of meta.behaviors) {
      const emitted = rule?.emit ?? rule?.relay;
      if (rule?.type !== 'reaction' || (emitted == null && rule.listen == null)) continue;
      const path = ['nodes', String(i), 'meta', 'behaviors'];
      if (typeof meta.workId !== 'string' || !meta.workId || (emitted != null && !signalName.test(meta.workId))) {
        errors.push(issue('INVALID_SIGNAL_BINDING', path));
        continue;
      }
      if (rule.listen != null && rule.relay != null && rule.listen === meta.workId + '/' + rule.relay) {
        errors.push(issue('SELF_RELAY_FORBIDDEN', path));
        continue;
      }
      const count = totals.get(meta.workId) || { emit: new Set(), listen: 0 };
      if (emitted != null) count.emit.add(emitted);
      if (rule.listen != null) count.listen++;
      totals.set(meta.workId, count);
      for (const [key, actual] of [['emit', count.emit.size], ['listen', count.listen]]) {
        if (actual > SIGNAL_LIMITS[key]) {
          errors.push(issue('SIGNAL_' + key.toUpperCase() + '_LIMIT_EXCEEDED', path, { limit: SIGNAL_LIMITS[key], actual }));
        }
      }
    }
  }
  return errors;
}

export function normalizeReaction(value) {
  if (!value || value.type !== 'reaction') return null;
  const b = { type: 'reaction' };
  if (value.listen !== undefined) {
    const path = typeof value.listen === 'string' && value.listen.split('/');
    if (!path || path.length !== 2 || !path.every(part => signalName.test(part))
      || value.emit !== undefined || value.level !== undefined
      || value.when !== undefined || value.actor !== undefined) return null;
    b.listen = value.listen;
    // Old stored scenes and compensating edits predate explicit fallback.
    b.fallback = value.fallback === undefined ? 'idle' : value.fallback;
    if (!SIGNAL_FALLBACKS.includes(b.fallback)) return null;
    if (value.relay !== undefined) {
      if (typeof value.relay !== 'string' || !signalName.test(value.relay)) return null;
      const drop = value.drop ?? 1;
      if (!Number.isInteger(drop) || drop < 1 || drop > SIGNAL_LIMITS.maxLevel) return null;
      b.relay = value.relay;
      if (drop !== 1) b.drop = drop;
    } else if (value.drop !== undefined) {
      return null;
    }
    if (value.scaleByLevel !== undefined) {
      if (typeof value.scaleByLevel !== 'boolean') return null;
      if (value.scaleByLevel) b.scaleByLevel = true;
    }
  } else {
    if (value.fallback !== undefined || value.relay !== undefined
      || value.drop !== undefined || value.scaleByLevel !== undefined) return null;
    if (value.emit !== undefined) {
      if (typeof value.emit !== 'string' || !signalName.test(value.emit)) return null;
      b.emit = value.emit;
      const level = value.level ?? SIGNAL_LIMITS.maxLevel;
      if (!Number.isInteger(level) || level < 1 || level > SIGNAL_LIMITS.maxLevel) return null;
      if (level !== SIGNAL_LIMITS.maxLevel) b.level = level;
    } else if (value.level !== undefined) {
      return null;
    }
    b.when = value.when ?? 'near';
    b.actor = value.actor ?? 'any';
    if (!['near','wet','dry','night','day','covered','exposed',
      'tide_low','tide_rising','tide_high','tide_falling'].includes(b.when)
        || !['any','walk','drive'].includes(b.actor)) return null;
  }
  for (const [key, min, max, fallback] of [
    ['radius', 0.4, 24, 4], ['minSpeed', 0, 60, 0], ['hold', 0, 30, 0],
    ['turn', -360, 360, 0], ['lift', -4, 8, 0], ['note', 36, 96, undefined],
  ]) {
    const n = value[key] ?? fallback;
    if (n === undefined) continue;
    if (!Number.isFinite(n) || n < min || n > max || (key === 'note' && !Number.isInteger(n))) return null;
    b[key] = n;
  }
  return b;
}

export function validateOpsBatchPayload(payload, rawByteLength, { legacyRevert = false } = {}) {
  if (rawByteLength > MAX_BYTES) {
    const code = 'PAYLOAD_TOO_LARGE';
    return { ok: false, status: 413, code, errors: [issue(code, [], { limit: MAX_BYTES })] };
  }
  const errors = [];
  if (!count(rawByteLength)) errors.push(issue('INVALID_BYTE_LENGTH', []));
  if (!record(payload) || !Array.isArray(payload.ops)) errors.push(issue('INVALID_OPS', ['ops']));
  else if (payload.ops.length > MAX_OPS) errors.push(issue('OPS_LIMIT_EXCEEDED', ['ops'], { limit: MAX_OPS }));
  else {
    for (let index = 0; index < payload.ops.length; index++) {
      const op = payload.ops[index];
      const path = ['ops', String(index)];
      if (!record(op) || !text(op.op)) errors.push(issue('INVALID_OP', path));
      const segments = typeof op?.path === 'string' ? [op.path] : op?.path;
      if (segments !== undefined) {
        if (!Array.isArray(segments) || !segments.every(text)) errors.push(issue('INVALID_OP_PATH', [...path, 'path']));
        else {
          if (segments.some((part) => PROTOTYPE_PATH.test(part))) errors.push(issue('PROTOTYPE_PATH_FORBIDDEN', [...path, 'path']));
          if (segments.some((part) => SCRIPT_PATH.test(part))) errors.push(issue('EXECUTABLE_FIELD_FORBIDDEN', [...path, 'path']));
        }
      }
    }
    scanValue(payload, [], 1, errors, (flags, value, path) => {
      if (!(flags & KEY_BEHAVIORS) || !Array.isArray(value)) return;
      let found = false;
      for (let i = 0; i < value.length; i++) {
        const b = value[i];
        if (b?.type !== 'reaction') continue;
        if (found || !normalizeReaction(b)) errors.push(issue('INVALID_REACTION', [...snapshotPath(path), String(i)]));
        else if (b.listen !== undefined && b.fallback === undefined && !legacyRevert) {
          errors.push(issue('LISTEN_FALLBACK_REQUIRED', [...snapshotPath(path), String(i), 'fallback']));
        }
        found = true;
      }
    });
  }
  const ok = errors.length === 0;
  return { ok, status: ok ? 200 : 422, code: ok ? null : errors[0].code, errors };
}

function nodeBehaviorCount(node) {
  let total = 0;
  if (Array.isArray(node.behaviors)) total += node.behaviors.length;
  if (record(node.meta) && Array.isArray(node.meta.behaviors)) total += node.meta.behaviors.length;
  return total;
}

function hasForbiddenShadow(node, light) {
  const params = node.params;
  return (light !== null && (
    (light.castShadow !== undefined && light.castShadow !== false)
    || (light.castShadows !== undefined && light.castShadows !== false)
    || (light.shadow !== undefined && light.shadow !== false)
    || (light.shadows !== undefined && light.shadows !== false)
  ))
  || (node.castShadow !== undefined && node.castShadow !== false)
  || (node.castShadows !== undefined && node.castShadows !== false)
  || (node.shadow !== undefined && node.shadow !== false)
  || (node.shadows !== undefined && node.shadows !== false)
  || (params != null && (
    (params.castShadow !== undefined && params.castShadow !== false)
    || (params.castShadows !== undefined && params.castShadows !== false)
    || (params.shadow !== undefined && params.shadow !== false)
    || (params.shadows !== undefined && params.shadows !== false)
  ));
}

function gridIdx(value, size) {
  const index = Math.floor(value / size);
  if (!Number.isFinite(value) || !Number.isSafeInteger(index)) {
    throw new RangeError('Invalid world coordinate');
  }
  return index || 0;
}

function computeNodeChunkRange(node, asset) {
  const transform = node.transform;
  let position = ZERO_VEC3;
  let scale = ONE_VEC3;
  let rotation = ZERO_VEC3;
  if (transform !== undefined) {
    if (!record(transform)) throw new RangeError('Invalid node transform');
    position = transform.p ?? transform.position ?? node.position ?? ZERO_VEC3;
    scale = transform.s ?? transform.scale ?? ONE_VEC3;
    rotation = transform.r ?? transform.rotation ?? ZERO_VEC3;
  } else if (node.position !== undefined) {
    position = node.position;
  }
  if (!vector(position) || !vector(scale) || !vector(rotation)) {
    throw new RangeError('Invalid node transform');
  }
  let minX = position[0];
  let maxX = position[0];
  let minZ = position[2];
  let maxZ = position[2];
  if (asset) {
    const aMin = asset.min;
    const aMax = asset.max;
    const x0 = aMin[0] * scale[0];
    const x1 = aMax[0] * scale[0];
    const lowX = x0 < x1 ? x0 : x1;
    const highX = x0 < x1 ? x1 : x0;
    const z0 = aMin[2] * scale[2];
    const z1 = aMax[2] * scale[2];
    const lowZ = z0 < z1 ? z0 : z1;
    const highZ = z0 < z1 ? z1 : z0;
    if (rotation[0] !== 0 || rotation[1] !== 0 || rotation[2] !== 0) {
      const y0 = aMin[1] * scale[1];
      const y1 = aMax[1] * scale[1];
      const rx = Math.max(Math.abs(lowX), Math.abs(highX));
      const ry = Math.max(Math.abs(y0), Math.abs(y1));
      const rz = Math.max(Math.abs(lowZ), Math.abs(highZ));
      const radius = Math.hypot(rx, ry, rz);
      minX -= radius;
      maxX += radius;
      minZ -= radius;
      maxZ += radius;
    } else {
      minX += lowX;
      maxX += highX;
      minZ += lowZ;
      maxZ += highZ;
    }
  }
  const cx0 = gridIdx(minX, CHUNK_SIZE_M);
  const cz0 = gridIdx(minZ, CHUNK_SIZE_M);
  const cx1 = gridIdx(maxX, CHUNK_SIZE_M);
  const cz1 = gridIdx(maxZ, CHUNK_SIZE_M);
  if ((cx1 - cx0 + 1) * (cz1 - cz0 + 1) > MAX_CHUNKS_PER_COMMIT) return null;
  return { cx0, cz0, cx1, cz1, px: position[0], pz: position[2] };
}

function addHavenBudget(budget, cost) {
  budget.havenTriangles = (budget.havenTriangles || 0) + cost.triangles;
  budget.havenDrawCalls = (budget.havenDrawCalls || 0) + cost.drawCalls;
}

function addChunkBudget(chunks, chunkId, triangles, drawCalls, dynamicLightCount, havenCost) {
  let budget = chunks.get(chunkId);
  if (!budget) {
    budget = { nodes: 0, triangles: 0, drawCalls: 0, dynamicLights: 0 };
    chunks.set(chunkId, budget);
  }
  budget.nodes++;
  budget.triangles += triangles;
  budget.drawCalls += drawCalls;
  budget.dynamicLights += dynamicLightCount;
  if (havenCost) addHavenBudget(budget, havenCost);
}

// M0+ manifests use flat world-space nodes. Geometry bounds and budget estimates
// are server catalog or builtin-kind data. Client chunk hints and cost estimates cannot move or discount a node.
export function validateSceneGeometry(scene, options = {}, assets = null) {
  const errors = [];
  const chunks = new Map();
  const stats = { nodes: 0, chunks: {} };
  if (!record(scene) || !Array.isArray(scene.nodes)) {
    return { ok: false, errors: [issue('INVALID_SCENE', ['nodes'])], stats };
  }
  const nodes = scene.nodes;
  errors.push(...checkLifeCounts(nodes));
  errors.push(...checkSignalCounts(nodes));
  nodes.forEach((node,i)=>{
    if(!validMachineLabels(node?.meta?.machine)) errors.push(issue('INVALID_MACHINE',['nodes',String(i),'meta','machine','labels']));
  });
  stats.nodes = nodes.length;
  let checkParcels = options?.enforceParcelBudget === true;
  if (!checkParcels && options?.enforceParcelBudget !== false) {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n && typeof n === 'object' && n.meta && typeof n.meta === 'object' && text(n.meta.parcelId)) {
        checkParcels = true;
        break;
      }
    }
  }
  const parcels = checkParcels ? new Map() : null;

  const nodeRef = { asset: null, multiple: false, inNode: false };
  const visitField = (flags, value, pathStack) => {
    if (flags & KEY_BEHAVIORS) {
      if (!Array.isArray(value)) {
        errors.push(issue('INVALID_BEHAVIORS', snapshotPath(pathStack)));
      } else {
        for (let b = 0; b < value.length; b++) {
          const behavior = value[b];
          if (behavior?.type === 'reaction' && (!normalizeReaction(behavior) || value.slice(0, b).some(x => x?.type === 'reaction'))) {
            errors.push(issue('INVALID_REACTION', [...snapshotPath(pathStack), String(b)]));
          }
          if (!record(behavior) || !BEHAVIORS.has(behavior.type)) {
            const p = snapshotPath(pathStack);
            p.push(String(b), 'type');
            errors.push(issue('BEHAVIOR_TYPE_NOT_ALLOWED', p));
          }
        }
      }
    }
    if (!(flags & KEY_ASSET)) return;
    if (!text(value) || assets?.forbidden(value)) {
      errors.push(issue('FORBIDDEN_ASSET_REFERENCE', snapshotPath(pathStack)));
      return;
    }
    const asset = assets?.index.get(value);
    if (!asset) {
      errors.push(issue('UNKNOWN_ASSET_REFERENCE', snapshotPath(pathStack)));
      return;
    }
    const failures = assets.sourceErrors(asset);
    if (failures.length > 0) {
      const basePath = snapshotPath(pathStack);
      for (let f = 0; f < failures.length; f++) {
        const failure = failures[f];
        errors.push({ ...failure, path: [...basePath, ...failure.path] });
      }
    }
    if (!nodeRef.inNode || pathStack.length < 3) {
      errors.push(issue('ASSET_OUTSIDE_NODE', snapshotPath(pathStack)));
    } else if (nodeRef.asset === null) {
      nodeRef.asset = asset;
    } else if (nodeRef.asset !== asset) {
      nodeRef.multiple = true;
    }
  };

  // Scan top-level scene fields (excluding `nodes`, which is scanned per-node in a single pass below).
  const pathStack = [];
  const sceneHasProto = Object.getPrototypeOf(scene) !== null;
  for (const key in scene) {
    if (sceneHasProto && !Object.hasOwn(scene, key)) continue;
    if (key === 'nodes') continue;
    const child = scene[key];
    pathStack.push(key);
    const flags = classifyKey(key);
    if (flags !== 0) {
      if (flags & KEY_PROTO) errors.push(issue('PROTOTYPE_PATH_FORBIDDEN', snapshotPath(pathStack)));
      if (flags & KEY_SCRIPT) errors.push(issue('EXECUTABLE_FIELD_FORBIDDEN', snapshotPath(pathStack)));
      if (flags & (KEY_ASSET | KEY_BEHAVIORS)) visitField(flags, child, pathStack);
    }
    scanValue(child, pathStack, 2, errors, visitField);
    pathStack.pop();
  }

  // Single-pass scan + budget accounting over scene.nodes.
  pathStack.push('nodes');
  nodeRef.inNode = true;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    nodeRef.asset = null;
    nodeRef.multiple = false;
    pathStack.push(i);
    scanValue(node, pathStack, 3, errors, visitField);
    pathStack.pop();

    if (!record(node) || node.parent != null || Object.hasOwn(node, 'children')) {
      errors.push(issue('INVALID_SCENE_NODE', ['nodes', String(i)]));
      continue;
    }
    if (nodeRef.multiple) {
      errors.push(issue('MULTIPLE_NODE_ASSETS', ['nodes', String(i)]));
      continue;
    }
    const asset = nodeRef.asset;
    const kind = node.kind ?? node.type ?? (asset ? 'asset' : node.light ? 'light' : 'group');
    const isBuiltin = BUILTIN_KINDS.has(kind);
    // Public projection must never silently change the authored dimensions.
    const width = node.params?.width;
    if (kind === 'path' && width !== undefined &&
      !inRange(width, 0.2, node.params.style === 'asphalt' ? 16 : 6)) {
      errors.push(issue('PATH_WIDTH_RANGE', ['nodes', String(i), 'params', 'width']));
    }
    const count = node.params?.count;
    if (kind === 'scatter' && count !== undefined && (!Number.isInteger(count) || !inRange(count,5,2000))) {
      errors.push(issue('SCATTER_COUNT_RANGE', ['nodes', String(i), 'params', 'count']));
    }
    if ((!isBuiltin && kind !== 'asset') || (kind === 'asset') !== Boolean(asset)) {
      errors.push(issue('NODE_KIND_NOT_ALLOWED', ['nodes', String(i)], { kind }));
      continue;
    }
    let cost;
    if (asset) {
      cost = assets.budget(asset);
      if (!cost) {
        errors.push(issue('MISSING_ASSET_BUDGET', ['nodes', String(i)]));
        continue;
      }
    } else {
      cost = BUILTIN_KIND_BUDGETS[kind];
    }
    if (kind === 'terrain') {
      const resolution = node.params?.resolution ?? 320, sea = node.params?.sea ?? 0.21;
      if (!inRange(resolution, 64, 512) || !inRange(sea, 0, 0.8)) {
        errors.push(issue('INVALID_TERRAIN_GRID', ['nodes', String(i), 'params']));
        continue;
      }
      const grid = stats.terrain ??= { nodes: 0, triangles: 0 };
      grid.nodes++;
      grid.triangles += 2 * (Math.round(resolution) ** 2 + (sea > 0.001 ? 96 ** 2 : 0));
      if (grid.nodes > 1 || grid.triangles > TERRAIN_GRID_LIMIT) {
        errors.push(issue('TERRAIN_GRID_LIMIT_EXCEEDED', ['nodes', String(i)], { ...grid }));
      }
    }
    let bounds = asset;
    let havenCost;
    if (node.params?.haven !== undefined) {
      const result = inspectHavenNode(node);
      if (!result.ok) {
        errors.push(issue(result.code, ['nodes', String(i), ...result.path]));
        continue;
      }
      havenCost = result.cost;
    } else if (kind === 'box' && node.params?.pack !== undefined) {
      const result = inspectAssembly(node.params);
      if (!result.ok) {
        errors.push(issue(result.code, ['nodes', String(i), 'params', 'pack', ...result.path]));
        continue;
      }
      cost = result.cost;
      const [w,h,d] = node.params.size;
      bounds = { min: [-w/2,0,-d/2], max: [w/2,h,d/2] };
    }
    const explicitLight = node.light ?? (kind === 'light' ? node.params ?? node : null);
    if (explicitLight !== null && !record(explicitLight)) {
      errors.push(issue('INVALID_LIGHT', ['nodes', String(i)]));
      continue;
    }
    const lampLightActive = kind === 'lamp' && node.params?.light !== false && node.params?.emissiveOnly !== true;
    const dynamicLightCount = explicitLight !== null ? 1 : (lampLightActive ? cost.dynamicLights : 0);
    if (dynamicLightCount > 0 && hasForbiddenShadow(node, explicitLight)) {
      errors.push(issue('DYNAMIC_SHADOW_FORBIDDEN', ['nodes', String(i)]));
    }
    let range;
    try {
      range = computeNodeChunkRange(node, bounds);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      errors.push(issue('INVALID_NODE_TRANSFORM', ['nodes', String(i)]));
      continue;
    }
    if (!range) {
      errors.push(issue('NODE_SPATIAL_SCOPE_EXCEEDED', ['nodes', String(i)], { limit: MAX_CHUNKS_PER_COMMIT }));
      continue;
    }
    if (range.cx0 === range.cx1 && range.cz0 === range.cz1) {
      addChunkBudget(chunks, `c_${range.cx0}_${range.cz0}`, cost.triangles, cost.drawCalls, dynamicLightCount, havenCost);
    } else {
      for (let cx = range.cx0; cx <= range.cx1; cx++) {
        for (let cz = range.cz0; cz <= range.cz1; cz++) {
          addChunkBudget(chunks, `c_${cx}_${cz}`, cost.triangles, cost.drawCalls, dynamicLightCount);
        }
      }
    }
    if (parcels !== null) {
      const explicitParcelId = record(node.meta) && text(node.meta.parcelId) ? node.meta.parcelId : null;
      if (explicitParcelId || !WORLD_BACKDROP_KINDS.has(kind)) {
        const parcelId = explicitParcelId
          ?? `p_${gridIdx(range.px, PARCEL_CELL_SIZE_M)}_${gridIdx(range.pz, PARCEL_CELL_SIZE_M)}`;
        let parcelBudget = parcels.get(parcelId);
        if (!parcelBudget) {
          parcelBudget = { nodes: 0, triangles: 0, drawCalls: 0, dynamicLights: 0, behaviors: 0 };
          parcels.set(parcelId, parcelBudget);
        }
        parcelBudget.nodes++;
        parcelBudget.triangles += cost.triangles;
        parcelBudget.drawCalls += cost.drawCalls;
        parcelBudget.dynamicLights += dynamicLightCount;
        parcelBudget.behaviors += nodeBehaviorCount(node);
        if (havenCost) addHavenBudget(parcelBudget, havenCost);
      }
    }
  }
  pathStack.pop();

  for (const [chunkId, budget] of chunks) {
    for (let l = 0; l < LIMITS.length; l++) {
      const [key, limit, code] = LIMITS[l];
      if (budget[key] > limit) errors.push(issue(code, ['nodes'], { chunkId, limit, actual: budget[key] }));
    }
  }
  if (parcels !== null) {
    for (const [parcelId, budget] of parcels) {
      for (let l = 0; l < PARCEL_LIMITS.length; l++) {
        const [key, limit, code] = PARCEL_LIMITS[l];
        if (budget[key] > limit) errors.push(issue(code, ['nodes'], { parcelId, limit, actual: budget[key] }));
      }
    }
    stats.parcels = Object.fromEntries(parcels);
  }
  stats.chunks = Object.fromEntries(chunks);
  return { ok: errors.length === 0, errors, stats };
}
