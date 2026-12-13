// Render-only wire format. Every value crossing this boundary has a renderer
// consumer. In particular, never copy a whole meta/params/overrides object.
import { normalizeReaction, inspectAssembly, inspectHavenNode, CHUNK_SIZE_M } from '../../tools/wishdesk-contract.mjs';
import { createHash } from 'node:crypto';
import { ARCH_PARAMS, FX_PARAMS, PATH_PARAMS, SCATTER_PARAMS, SIGN_PARAMS } from '../../src/objects/generators-core.js';
import { PARAMS as terrain } from '../../src/objects/terrain.js';
import { PARAMS as ground } from '../../src/objects/ground.js';
import { PARAMS as vehicle } from '../../src/objects/vehicle.js';
import { PARAMS as lamp } from '../../src/objects/lamp.js';
import { PARAMS as obelisk } from '../../src/objects/obelisk.js';
import { PARAMS as plinth } from '../../src/objects/plinth.js';
import { PARAMS as tholos } from '../../src/objects/tholos.js';
import { ALLOWED_BEHAVIOR_TYPES, CHUNK_BUDGET_LIMITS, PARCEL_BUDGET_LIMITS } from './public-asset-gate.mjs';

const MAX_BYTES = 256 * 1024;
const schemas = new Map(Object.entries({
  terrain, ground, vehicle, lamp, obelisk, plinth, tholos, group: [], asset: [],
  arch: ARCH_PARAMS, fx: FX_PARAMS, path: PATH_PARAMS, scatter: SCATTER_PARAMS, sign: SIGN_PARAMS,
  box: [{ key: 'color', type: 'color' }, { key: 'roughness', type: 'number' }, { key: 'metalness', type: 'number' }],
}));
const vector = (v, length = 3) => Array.isArray(v) && v.length === length && v.every(Number.isFinite);
const color = (v) => typeof v === 'string' && /^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(v);
const points = (v) => Array.isArray(v) && v.every((p) => vector(p, 2) || vector(p));

function numbers(src, keys) {
  const out = {};
  for (const key of keys) if (Number.isFinite(src?.[key])) out[key] = src[key];
  return out;
}

function appearance(kind, src, { text, i18n, assets }) {
  const out = {};
  for (const { key, type, min, max, options } of schemas.get(kind)) {
    const v = src[key];
    if (v == null) continue;
    if (type === 'number' && Number.isFinite(v)) {
      const upper = kind === 'path' && key === 'width' && src.style === 'asphalt' ? 16 : max;
      out[key] = Math.min(upper ?? Infinity, Math.max(min ?? -Infinity, v));
    } else if ((type === 'bool' || type === 'boolean') && typeof v === 'boolean') out[key] = v;
    else if (type === 'select' && options.some(([value]) => value === v)) out[key] = v;
    else if ((type === 'color' || key === 'color') && color(v)) out[key] = v;
  }
  if (kind === 'box') {
    if (vector(src.size)) out.size = src.size;
    if (src.pack && inspectAssembly(src).ok) out.pack = src.pack;
    if (['windows', 'tile', 'plank'].includes(src.finish)) out.finish = src.finish;
  } else if (kind === 'asset') {
    if (!assets.has(src.asset)) return null;
    out.asset = src.asset;
    if (typeof src.animate === 'boolean') out.animate = src.animate;
    if (Number.isFinite(src.speed)) out.speed = Math.min(3, Math.max(0, src.speed));
  } else if (kind === 'sign') {
    if (typeof src.text === 'string') out.text = text(src.text, 512);
    const localized = i18n(src.textI18n, 512);
    if (localized) out.textI18n = localized;
  } else if (kind === 'path' && points(src.points)) out.points = src.points;
  else if (kind === 'arch' && src.palette) {
    out.palette = {};
    for (const key of ['main', 'trim', 'roof', 'stripe', 'wall', 'window']) {
      if (color(src.palette[key])) out.palette[key] = src.palette[key];
    }
  } else if (kind === 'scatter') {
    if (vector(src.bounds, 2)) out.bounds = src.bounds;
    if (Array.isArray(src.palette) && src.palette.length && src.palette.every(color)) out.palette = src.palette;
  } else if (kind === 'terrain') {
    if (Array.isArray(src.pads)) out.pads = src.pads.filter((pad) =>
      Array.isArray(pad) && (pad.length === 5 || (pad.length === 6 && (Number.isFinite(pad[5])
        || ['auto', 'lawn', 'stone', 'wood', 'gravel', 'sand'].includes(pad[5])))) && vector(pad.slice(0, 5), 5));
    if (Array.isArray(src.stamps)) out.stamps = src.stamps.filter((s) =>
      Array.isArray(s) && ['raise', 'lower', 'flat'].includes(s[0]) && vector(s.slice(1), 4));
    if (Array.isArray(src.rivers)) out.rivers = src.rivers.filter((r) => points(r?.pts))
      .map((r) => ({ ...numbers(r, ['w', 'd']), pts: r.pts }));
  }
  return out;
}

function material(src) {
  const out = numbers(src, ['brightness', 'roughnessMul', 'metalnessMul']);
  if (color(src?.tint)) out.tint = src.tint;
  if (src?.visible === false) out.visible = false;
  if (color(src?.emit?.color)) {
    out.emit = { color: src.emit.color, ...numbers(src.emit, ['intensity']) };
    if (typeof src.emit.autoNight === 'boolean') out.emit.autoNight = src.emit.autoNight;
  }
  return out;
}

function surface(src) {
  const out = material(src);
  const m = src?.motion;
  if (['float', 'spin', 'sway', 'breathe', 'orbit'].includes(m?.type)) {
    out.motion = { type: m.type, ...numbers(m, ['speed', 'amp', 'phase']) };
    if (['x', 'y', 'z'].includes(m.axis)) out.motion.axis = m.axis;
  }
  if (src?.parts && typeof src.parts === 'object') {
    out.parts = {};
    for (const [key, value] of Object.entries(src.parts)) {
      if (/^p\d{1,5}_[a-zA-Z0-9_-]{1,32}$/.test(key)) out.parts[key] = material(value);
    }
  }
  return out;
}

function behavior(b, { text, i18n }) {
  const type = b.type;
  if (type === 'reaction') return normalizeReaction(b);
  const item = { type };
  if (type === 'checkpoint_collect' || type === 'proximity_bubble') {
    const key = type === 'checkpoint_collect' ? 'label' : 'text';
    if (typeof b[key] === 'string') item[key] = text(b[key], 160);
    const localized = i18n(b[key + 'I18n'] || b.i18n?.[key] || b.i18n, 160);
    if (localized) item[key + 'I18n'] = localized;
    if (type === 'checkpoint_collect' && typeof b.group === 'string') item.group = text(b.group, 64);
  }
  if (type === 'hover_spin' && ['x', 'y', 'z'].includes(b.axis)) item.axis = b.axis;
  const keys = {
    proximity_bubble: ['radius'], toggle_door: ['radius', 'angleDeg'], checkpoint_collect: ['order'],
    hover_spin: ['speedDegPerSec', 'bobAmp'], night_emissive: ['intensity'], jump_pad: ['boostY', 'boostForward', 'radius'],
  };
  return { ...item, ...numbers(b, keys[type]) };
}

function packNode(node, project) {
  const kind = node.kind === 'light' ? 'lamp' : node.kind;
  if (!schemas.has(kind) || !project.validId(node.id)) return null;
  const params = appearance(kind, node.params || {}, project);
  if (!params) return null;
  if (node.params?.haven && inspectHavenNode(node).ok) {
    const { kind, seed, tint, sourceWorkId } = node.params.haven;
    params.haven = { kind, seed, tint, ...(kind==='beacon' && sourceWorkId && {sourceWorkId}) };
  }
  const meta = project.workMeta(node);
  if (!meta) return null;
  const title = project.i18n(node.meta?.titleI18n || node.meta?.i18n?.title, 80);
  if (title) meta.titleI18n = title;
  if (vector(node.meta?.approach)) meta.approach = node.meta.approach;
  const list = node.meta?.behaviors;
  if (Array.isArray(list)) meta.behaviors = list.filter((b) => ALLOWED_BEHAVIOR_TYPES.includes(b?.type))
    .slice(0, PARCEL_BUDGET_LIMITS.behaviors).map((b) => behavior(b, project)).filter(Boolean);
  const { r, s } = node.transform || {};
  return [node.id, kind, typeof node.name === 'string' ? project.text(node.name, 128) : '',
    project.validId(node.parent) ? node.parent : null, project.position(node),
    vector(r) ? r : [0, 0, 0], vector(s) ? s : [1, 1, 1], params, surface(node.overrides), meta];
}

// GAI reads and server-side copies retain the legacy JSON shape, but readers
// of another owner's work receive exactly the same projection as the CDN.
export function publicDisplayNode(node, project) {
  const item = packNode(node, project);
  if (!item) return null;
  const [id, kind, name, parent, p, r, s, params, overrides, meta] = item;
  return { id, kind, name, parent, transform: { p, r, s }, params, overrides, meta };
}

function encoded(json, onOverflow) {
  const buffer = Buffer.from(json, 'utf8');
  if (buffer.length > MAX_BYTES) throw onOverflow();
  const hash = createHash('sha256').update(buffer).digest('hex');
  return { buffer, byteLength: buffer.length, hash, etag: `"${hash}"` };
}

function compileChunk(slug, chunkId, nodes, project) {
  const prefix = JSON.stringify({ format: 1, slug, chunkId }).slice(0, -1) + ',"items":[';
  const overhead = Buffer.byteLength(prefix) + 2;
  const pages = [];
  // Store dependency edges alongside the cache, never inside a downloadable block.
  const links = [];
  let surface = false;
  let items = [], bytes = overhead;
  function flush() {
    if (items.length) pages.push(encoded(prefix + items.join(',') + ']}', project.onOverflow));
    items = [];
    bytes = overhead;
  }
  for (const node of nodes) {
    const tuple = packNode(node, project);
    if (!tuple) continue;
    if (tuple[1] === 'terrain' || tuple[1] === 'ground') surface = true;
    links.push([tuple[0], tuple[3]]);
    const item = JSON.stringify(tuple);
    const size = Buffer.byteLength(item);
    if (bytes + size + 1 > MAX_BYTES || items.length >= CHUNK_BUDGET_LIMITS.nodes) flush();
    bytes += size + (items.length ? 1 : 0);
    items.push(item);
  }
  flush();
  return Object.assign(pages, { links, surface });
}

// Resolve references on the projected tuples only. A hidden parent must never be exposed in the index.
function renderWindow(pages) {
  const hosts = new Map(), global = [], adjacent = new Map();
  for (const [chunk, data] of pages) {
    if (data.surface) global.push(chunk);
    for (const [id] of data.links) hosts.set(id, chunk);
  }
  const connect = (a, b) => {
    if (!adjacent.has(a)) adjacent.set(a, new Set());
    adjacent.get(a).add(b);
  };
  for (const [chunk, data] of pages) for (const [, parent] of data.links) {
    if (!parent) continue;
    const host = hosts.get(parent);
    if (!host) return undefined;
    if (host !== chunk) { connect(chunk, host); connect(host, chunk); }
  }
  const groups = [], visited = new Set();
  for (const start of adjacent.keys()) {
    if (visited.has(start)) continue;
    const queue = [start];
    visited.add(start);
    for (const key of queue) for (const next of adjacent.get(key)) {
      if (!visited.has(next)) { visited.add(next); queue.push(next); }
    }
    groups.push(queue.sort());
  }
  return { chunkSize: CHUNK_SIZE_M, global, groups };
}

// Cache only the current index and blocks. Dirty chunks include sibling nodes
// of a revised work even if those siblings did not move.
export function compilePublicScene({ slug, publishedRev }, byChunk, cached, project) {
  const blocks = new Map();
  const pages = new Map();
  const chunks = [];
  for (const [chunkId, nodes] of byChunk || []) {
    const items = cached?.pages.get(chunkId) || compileChunk(slug, chunkId, nodes, project);
    pages.set(chunkId, items);
    for (const entry of items) {
      blocks.set(entry.hash, entry);
      chunks.push({ chunkId, hash: entry.hash });
    }
  }
  const manifest = { format: 1, slug, publishedRev, chunks };
  const withWindow = JSON.stringify({ ...manifest, window: renderWindow(pages) });
  const index = encoded(Buffer.byteLength(withWindow) <= MAX_BYTES ? withWindow : JSON.stringify(manifest), project.onOverflow);
  return { publishedRev, index, blocks, pages };
}
