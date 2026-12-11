import { readFile } from 'node:fs/promises';
import { CHUNK_SIZE_M, MAX_CHUNKS_PER_COMMIT, PARCEL_CELL_SIZE_M } from './spatial.mjs';

export const FORBIDDEN_ASSET_PATTERNS = Object.freeze([
  /polyfork|teardown-vault|mama-(?:chars|parts|refs)/i,
  /^(?:[/\\]|[a-z]:)/i,
  /(?:^|\/)\.(?:\/|$)|\/(?:\/|$)/,
  /\.\.|[\\%?#\p{C}\s]/u,
  /https?:\/\/|data:|javascript:|:/i,
]);
export const ALLOWED_PUBLIC_LICENSES = Object.freeze(['CC0', 'CC-BY-4.0', 'CC BY', 'MIT']);
export const ALLOWED_BEHAVIOR_TYPES = Object.freeze([
  'proximity_bubble', 'toggle_door', 'hover_spin', 'night_emissive', 'checkpoint_collect', 'jump_pad',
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
export const DEFAULT_CONSERVATIVE_ASSET_BUDGET = Object.freeze({ triangles: 2400, drawCalls: 2 });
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

const LICENSES = new Set(ALLOWED_PUBLIC_LICENSES);
const BEHAVIORS = new Set(ALLOWED_BEHAVIOR_TYPES);
const BUILTIN_KINDS = new Set(BUILTIN_PUBLIC_KINDS);
const WORLD_BACKDROP_KINDS = new Set(['terrain', 'ground']);
const CATEGORY_CONSERVATIVE_BUDGETS = Object.freeze({
  building: Object.freeze({ triangles: 2400, drawCalls: 2 }),
  character: Object.freeze({ triangles: 2500, drawCalls: 2 }),
  vehicle: Object.freeze({ triangles: 2000, drawCalls: 2 }),
  road: Object.freeze({ triangles: 400, drawCalls: 1 }),
  floor: Object.freeze({ triangles: 200, drawCalls: 1 }),
  light: Object.freeze({ triangles: 800, drawCalls: 1 }),
  prop: Object.freeze({ triangles: 800, drawCalls: 1 }),
  plant: Object.freeze({ triangles: 800, drawCalls: 1 }),
  chair: Object.freeze({ triangles: 800, drawCalls: 1 }),
  crate: Object.freeze({ triangles: 400, drawCalls: 1 }),
});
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
];
const PARCEL_LIMITS = [
  ['nodes', PARCEL_BUDGET_LIMITS.nodes, 'PARCEL_NODE_LIMIT_EXCEEDED'],
  ['triangles', PARCEL_BUDGET_LIMITS.triangles, 'PARCEL_TRIANGLE_LIMIT_EXCEEDED'],
  ['drawCalls', PARCEL_BUDGET_LIMITS.drawCalls, 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED'],
  ['dynamicLights', PARCEL_BUDGET_LIMITS.dynamicLights, 'PARCEL_LIGHT_LIMIT_EXCEEDED'],
  ['behaviors', PARCEL_BUDGET_LIMITS.behaviors, 'PARCEL_BEHAVIOR_LIMIT_EXCEEDED'],
];
const ZERO_VEC3 = Object.freeze([0, 0, 0]);
const ONE_VEC3 = Object.freeze([1, 1, 1]);
const EMPTY_ERRORS = Object.freeze([]);
const KEY_PROTO = 1;
const KEY_SCRIPT = 2;
const KEY_ASSET = 4;
const KEY_BEHAVIORS = 8;
const KEY_FLAGS_MAX_ENTRIES = 4096;
const KEY_FLAGS_CACHE = new Map();
const CATALOG_INDEX_CACHE = new WeakMap();
const SOURCE_ERRORS_CACHE = new WeakMap();

const record = (value) => value !== null && typeof value === 'object'
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
const own = (value, key) => Object.hasOwn(value ?? {}, key) ? value[key] : undefined;
const text = (value) => typeof value === 'string' && value.length > 0
  && (value.charCodeAt(0) > 32 && value.charCodeAt(value.length - 1) > 32 ? true : value.trim().length > 0);
const vector = (value) => Array.isArray(value) && value.length === 3
  && Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2]);
const count = (value) => Number.isSafeInteger(value) && value >= 0;
const forbidden = (value) => FORBIDDEN_ASSET_PATTERNS.some((pattern) => pattern.test(value));
const issue = (code, path, details) => ({ code, path, ...details });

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

function publicSourceUrl(value) {
  if (!text(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password && !FORBIDDEN_ASSET_PATTERNS[0].test(decodeURIComponent(value));
  } catch {
    return false;
  }
}

function lookupTrusted(trustedSources, key) {
  if (!trustedSources || typeof trustedSources !== 'object') return undefined;
  return trustedSources instanceof Map ? trustedSources.get(key) : own(trustedSources, key);
}

function computeSourceErrors(asset, trustedSources) {
  if (!record(asset)) return [issue('INVALID_ASSET_ENTRY', [])];
  const errors = [];
  for (const key of ['id', 'src', 'pack']) {
    if (key === 'pack' && !Object.hasOwn(asset, key)) continue;
    if (!text(asset[key])) errors.push(issue('INVALID_ASSET_ENTRY', [key]));
    else if (forbidden(asset[key])) errors.push(issue('FORBIDDEN_ASSET_REFERENCE', [key]));
  }
  if (!LICENSES.has(asset.license)) errors.push(issue('LICENSE_NOT_ALLOWED', ['license']));
  const key = asset.id;
  const observed = lookupTrusted(trustedSources, key);
  if (!record(observed) || observed.src !== asset.src || observed.license !== asset.license
    || !publicSourceUrl(observed.sourceUrl) || !text(observed.licenseHash) || !text(observed.verifiedBy)) {
    errors.push(issue('UNTRUSTED_ASSET_SOURCE', []));
  } else {
    for (const name of ['sourceUrl', 'licenseHash', 'verifiedBy']) {
      if (Object.hasOwn(asset, name) && asset[name] !== observed[name]) {
        errors.push(issue('ASSET_PROVENANCE_MISMATCH', [name]));
      }
    }
  }
  return errors.length === 0 ? EMPTY_ERRORS : Object.freeze(errors);
}

function sourceErrorsCached(asset, trustedSources) {
  if (!record(asset) || !trustedSources || typeof trustedSources !== 'object') {
    return computeSourceErrors(asset, trustedSources);
  }
  let perAsset = SOURCE_ERRORS_CACHE.get(trustedSources);
  if (!perAsset) {
    perAsset = new WeakMap();
    SOURCE_ERRORS_CACHE.set(trustedSources, perAsset);
  }
  const observed = lookupTrusted(trustedSources, asset.id);
  const hasPack = Object.hasOwn(asset, 'pack');
  const hasSourceUrl = Object.hasOwn(asset, 'sourceUrl');
  const hasLicenseHash = Object.hasOwn(asset, 'licenseHash');
  const hasVerifiedBy = Object.hasOwn(asset, 'verifiedBy');
  const cached = perAsset.get(asset);
  if (
    cached
    && cached.id === asset.id
    && cached.src === asset.src
    && cached.license === asset.license
    && cached.hasPack === hasPack
    && cached.pack === asset.pack
    && cached.hasSourceUrl === hasSourceUrl
    && cached.sourceUrl === asset.sourceUrl
    && cached.hasLicenseHash === hasLicenseHash
    && cached.licenseHash === asset.licenseHash
    && cached.hasVerifiedBy === hasVerifiedBy
    && cached.verifiedBy === asset.verifiedBy
    && cached.observed === observed
    && (!observed || (
      cached.obsSrc === observed.src
      && cached.obsLicense === observed.license
      && cached.obsSourceUrl === observed.sourceUrl
      && cached.obsLicenseHash === observed.licenseHash
      && cached.obsVerifiedBy === observed.verifiedBy
    ))
  ) {
    return cached.errors;
  }
  const errors = computeSourceErrors(asset, trustedSources);
  perAsset.set(asset, {
    id: asset.id,
    src: asset.src,
    license: asset.license,
    hasPack,
    pack: asset.pack,
    hasSourceUrl,
    sourceUrl: asset.sourceUrl,
    hasLicenseHash,
    licenseHash: asset.licenseHash,
    hasVerifiedBy,
    verifiedBy: asset.verifiedBy,
    observed,
    obsSrc: observed?.src,
    obsLicense: observed?.license,
    obsSourceUrl: observed?.sourceUrl,
    obsLicenseHash: observed?.licenseHash,
    obsVerifiedBy: observed?.verifiedBy,
    errors,
  });
  return errors;
}

// Server-owned registry, keyed by catalog ID. Each record binds the exact src,
// license, sourceUrl, licenseHash and verifiedBy. Catalog claims cannot enroll an asset.
export function validatePublicAssetSource(assetEntry, trustedSources) {
  const errors = sourceErrorsCached(assetEntry, trustedSources);
  return { ok: errors.length === 0, errors: errors.length === 0 ? [] : [...errors] };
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

export function validateOpsBatchPayload(payload, rawByteLength) {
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
    scanValue(payload, [], 1, errors, null);
  }
  const ok = errors.length === 0;
  return { ok, status: ok ? 200 : 422, code: ok ? null : errors[0].code, errors };
}

function buildCatalogIndex(items) {
  const index = new Map();
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const id = item?.id;
    const src = item?.src;
    if (text(id)) index.set(id, index.has(id) ? null : item);
    if (text(src) && src !== id) index.set(src, index.has(src) ? null : item);
  }
  return index;
}

function getCatalogIndex(items) {
  const len = items.length;
  const first = len > 0 ? items[0] : undefined;
  const mid = len > 2 ? items[len >> 1] : undefined;
  const last = len > 1 ? items[len - 1] : undefined;
  const cached = CATALOG_INDEX_CACHE.get(items);
  if (cached && cached.length === len && cached.first === first && cached.mid === mid && cached.last === last) {
    return cached.index;
  }
  const index = buildCatalogIndex(items);
  CATALOG_INDEX_CACHE.set(items, { length: len, first, mid, last, index });
  return index;
}

export function compileTrustedCatalog(catalogItems, trustedSources) {
  if (!Array.isArray(catalogItems)) throw new TypeError('Invalid asset catalog');
  const index = buildCatalogIndex(catalogItems);
  const verifiedErrors = new Map();
  for (let i = 0; i < catalogItems.length; i++) {
    const item = catalogItems[i];
    if (item && !verifiedErrors.has(item)) {
      verifiedErrors.set(item, sourceErrorsCached(item, trustedSources));
    }
  }
  return Object.freeze({ index, trustedSources, verifiedErrors });
}

function resolveAssetBudget(asset, options) {
  if (!vector(asset.min) || !vector(asset.max)
    || asset.min[0] > asset.max[0] || asset.min[1] > asset.max[1] || asset.min[2] > asset.max[2]) {
    return null;
  }
  const budgetMap = options?.budgetMap;
  if (budgetMap) {
    const mapped = budgetMap instanceof Map ? budgetMap.get(asset.id) : own(budgetMap, asset.id);
    if (mapped !== undefined) {
      return record(mapped) && count(mapped.triangles) && count(mapped.drawCalls)
        ? { triangles: mapped.triangles, drawCalls: mapped.drawCalls }
        : null;
    }
  }
  if (Object.hasOwn(asset, 'triangles') || Object.hasOwn(asset, 'drawCalls')) {
    return count(asset.triangles) && count(asset.drawCalls)
      ? { triangles: asset.triangles, drawCalls: asset.drawCalls }
      : null;
  }
  const fallback = options?.defaultAssetBudget;
  if (fallback === false) return null;
  if (record(fallback)) {
    return count(fallback.triangles) && count(fallback.drawCalls)
      ? { triangles: fallback.triangles, drawCalls: fallback.drawCalls }
      : null;
  }
  if (!LICENSES.has(asset.license)) return null;
  return own(CATEGORY_CONSERVATIVE_BUDGETS, asset.cat) ?? DEFAULT_CONSERVATIVE_ASSET_BUDGET;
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

function addChunkBudget(chunks, chunkId, triangles, drawCalls, dynamicLightCount) {
  let budget = chunks.get(chunkId);
  if (!budget) {
    budget = { nodes: 0, triangles: 0, drawCalls: 0, dynamicLights: 0 };
    chunks.set(chunkId, budget);
  }
  budget.nodes++;
  budget.triangles += triangles;
  budget.drawCalls += drawCalls;
  budget.dynamicLights += dynamicLightCount;
}

// M0+ manifests use flat world-space nodes. Geometry bounds and budget estimates
// are server catalog or builtin-kind data. Client chunk hints and cost estimates cannot move or discount a node.
export function validatePublicSceneManifest(scene, catalogItems, trustedSources, options = {}) {
  const errors = [];
  const chunks = new Map();
  const stats = { nodes: 0, chunks: {} };
  if (!record(scene) || !Array.isArray(scene.nodes)) {
    return { ok: false, errors: [issue('INVALID_SCENE', ['nodes'])], stats };
  }
  const compiled = options?.compiledCatalog;
  if (!compiled && !Array.isArray(catalogItems)) {
    return { ok: false, errors: [issue('INVALID_ASSET_CATALOG', [])], stats };
  }

  const nodes = scene.nodes;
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
  const index = compiled ? compiled.index : getCatalogIndex(catalogItems);
  const verifiedCache = compiled ? compiled.verifiedErrors : null;
  const effectiveTrusted = compiled ? compiled.trustedSources : trustedSources;

  const nodeRef = { asset: null, multiple: false, inNode: false };
  const visitField = (flags, value, pathStack) => {
    if (flags & KEY_BEHAVIORS) {
      if (!Array.isArray(value)) {
        errors.push(issue('INVALID_BEHAVIORS', snapshotPath(pathStack)));
      } else {
        for (let b = 0; b < value.length; b++) {
          const behavior = value[b];
          if (!record(behavior) || !BEHAVIORS.has(behavior.type)) {
            const p = snapshotPath(pathStack);
            p.push(String(b), 'type');
            errors.push(issue('BEHAVIOR_TYPE_NOT_ALLOWED', p));
          }
        }
      }
    }
    if (!(flags & KEY_ASSET)) return;
    if (!text(value) || forbidden(value)) {
      errors.push(issue('FORBIDDEN_ASSET_REFERENCE', snapshotPath(pathStack)));
      return;
    }
    const asset = index.get(value);
    if (!asset) {
      errors.push(issue('UNKNOWN_ASSET_REFERENCE', snapshotPath(pathStack)));
      return;
    }
    const failures = verifiedCache
      ? (verifiedCache.get(asset) ?? sourceErrorsCached(asset, effectiveTrusted))
      : sourceErrorsCached(asset, effectiveTrusted);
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
    if ((!isBuiltin && kind !== 'asset') || (kind === 'asset') !== Boolean(asset)) {
      errors.push(issue('NODE_KIND_NOT_ALLOWED', ['nodes', String(i)], { kind }));
      continue;
    }
    let cost;
    if (asset) {
      cost = resolveAssetBudget(asset, options);
      if (!cost) {
        errors.push(issue('MISSING_ASSET_BUDGET', ['nodes', String(i)]));
        continue;
      }
    } else {
      cost = BUILTIN_KIND_BUDGETS[kind];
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
      range = computeNodeChunkRange(node, asset);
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
      addChunkBudget(chunks, `c_${range.cx0}_${range.cz0}`, cost.triangles, cost.drawCalls, dynamicLightCount);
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

export function validateParcelSceneManifest(scene, catalogItems, trustedSources, options = {}) {
  return validatePublicSceneManifest(scene, catalogItems, trustedSources, { ...options, enforceParcelBudget: true });
}

export async function buildPublicManifestAllowlist(catalogPath, trustedSources) {
  const { items } = JSON.parse(await readFile(catalogPath, 'utf8'));
  if (!Array.isArray(items)) throw new TypeError('Invalid asset catalog');
  const index = buildCatalogIndex(items);
  const allowed = [];
  const quarantined = [];
  for (const asset of items) {
    const { ok, errors } = validatePublicAssetSource(asset, trustedSources);
    if (ok && (index.get(asset.id) !== asset || index.get(asset.src) !== asset)) {
      errors.push(issue('AMBIGUOUS_ASSET_REFERENCE', []));
    }
    if (errors.length) quarantined.push({ id: asset?.id ?? null, errors });
    else {
      const { id, src, license, author } = asset;
      const verified = lookupTrusted(trustedSources, id);
      const { sourceUrl, licenseHash, verifiedBy } = verified;
      allowed.push({ id, src, license, author, sourceUrl, licenseHash, verifiedBy });
    }
  }
  return { allowed, quarantined };
}
