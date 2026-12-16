import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { builtinShape, GENERATOR_KINDS, kindShape, PATH_PARAMS } from '../../src/objects/generators-core.js';
import { applyBatch } from './ops.mjs';
import { validateGenerator } from './scene.mjs';
import { desk, root } from './common.mjs';
import { measureGltf, readGltfTrianglesSync } from './gltf-bounds.mjs';

const EPS = 1e-5;
const AISLE = 0.6;
const CELL = 0.5;
const MAX_ITEM_EVALUATIONS = 768;
const FLOOR_SAMPLES = 80;
const EDGE_SAMPLES = 64;
const RING_DIRECTIONS = 16;
const SUPPORT_SAMPLES = 64;
export const drapePlan = Symbol('drapePlan');
const rad = Math.PI / 180;
const round = (n) => (Number.isInteger(n) ? n : Number(n.toFixed(6))) || 0;
const vec = (v, size) => Array.isArray(v) && v.length === size && v.every(Number.isFinite);
const rect = ([a, b, c, d]) => [[a, b], [c, b], [c, d], [a, d]];
const xz = ([x, , z]) => [x, z];
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const sides = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0] };
const namedSides = { ...sides, '+x': sides.right, '-x': sides.left, '+z': sides.front, '-z': sides.back };
const sideOf = (name) => Object.hasOwn(namedSides, name) ? namedSides[name] : null;
const angle = ([x, z]) => Math.atan2(x, z) / rad;
const turn = (degrees) => [Math.sin(degrees * rad), Math.cos(degrees * rad)];
const front = (asset) => angle(sideOf(asset.front) ?? sides.front);
const defaultPathPoints = PATH_PARAMS.find(({ key }) => key === 'points').default;

const catalogIndexCache = new WeakMap();
function catalogMap(catalog) {
  const cached = catalogIndexCache.get(catalog);
  const { items } = catalog;
  if (cached && cached.items === items && cached.size === items.length) return cached.index;
  const index = new Map(items.map((item) => [item.id, item]));
  catalogIndexCache.set(catalog, { items, size: items.length, index });
  return index;
}

export async function readCatalog() {
  const catalog = JSON.parse(await fs.readFile(path.join(desk, 'assets/catalog.json'), 'utf8'));
  if (catalog.version !== 1 || !Array.isArray(catalog.items)) throw new Error('零件目录版本或 items 无效');
  return catalog;
}

export function searchCatalog(catalog, word, { cat, tags = [], limit = 20 } = {}) {
  const terms = word.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return catalog.items.filter((item) => {
    if (cat && item.cat !== cat) return false;
    if (!tags.every((tag) => item.tags?.includes(tag))) return false;
    const fields = [item.id, ...(item.alias ?? []), ...(item.tags ?? [])].map((s) => s.toLowerCase());
    return terms.every((term) => fields.some((field) => field.includes(term)));
  }).slice(0, limit);
}

export async function readSceneModels(scene) {
  const models = new Map();
  for (const node of scene.nodes) {
    if (node.kind !== 'model') continue;
    const src = node.params.src ?? 'art-desk/assets/showcase/littlest-tokyo.glb';
    if (!models.has(src)) models.set(src, await measureGltf(path.join(root, src), { surfaces: src.endsWith('.gltf') }));
  }
  return models;
}

function toMatrix({ p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
  if (![p, r, s].every((v) => vec(v, 3))) throw new Error('节点 transform 无效');
  const half = r.map((v) => v * rad / 2);
  const [cx, cy, cz] = half.map(Math.cos);
  const [sx, sy, sz] = half.map(Math.sin);
  // XYZ Euler rotation, stored as scaled basis columns and a translation.
  const x = sx * cy * cz + cx * sy * sz, y = cx * sy * cz - sx * cy * sz;
  const z = cx * cy * sz + sx * sy * cz, w = cx * cy * cz - sx * sy * sz;
  const xx = x * (x + x), xy = x * (y + y), xz = x * (z + z);
  const yy = y * (y + y), yz = y * (z + z), zz = z * (z + z);
  const wx = w * (x + x), wy = w * (y + y), wz = w * (z + z);
  const [a, b, c] = s;
  return [[(1 - (yy + zz)) * a, (xy + wz) * a, (xz - wy) * a],
    [(xy - wz) * b, (1 - (xx + zz)) * b, (yz + wx) * b],
    [(xz + wy) * c, (yz - wx) * c, (1 - (xx + yy)) * c], p];
}

function transformPoint(matrix, [x, y, z], translate = true) {
  const [a, b, c, p] = matrix;
  return [
    a[0] * x + b[0] * y + c[0] * z + (translate ? p[0] : 0),
    a[1] * x + b[1] * y + c[1] * z + (translate ? p[1] : 0),
    a[2] * x + b[2] * y + c[2] * z + (translate ? p[2] : 0),
  ];
}

function sceneShape(node, catalog, models) {
  const p = node.params ?? {};
  switch (node.kind) {
    case 'asset': {
      const item = catalog.get(p.asset);
      if (!item) throw new Error(`场景零件未入库: ${p.asset}`);
      return item;
    }
    case 'model': return models.get(p.src ?? 'art-desk/assets/showcase/littlest-tokyo.glb') ?? null;
    default: return GENERATOR_KINDS.includes(node.kind) ? kindShape(node.kind, p) : builtinShape(node.kind, p);
  }
}

function bounds2(poly) {
  // Pairwise Math.min/max keeps the spread form's NaN and signed-zero results without temporary arrays.
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [x, z] = poly[i];
    x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z);
  }
  return [x0, z0, x1, z1];
}

function geometry(id, kind, shape, matrix) {
  const project = ([x, z], y) => transformPoint(matrix, [x, y, z]);
  const [u, v, w] = matrix;
  const aligned = u[0] > 0 && v[1] > 0 && w[2] > 0 && u[1] === 0 && u[2] === 0 &&
    v[0] === 0 && v[2] === 0 && w[0] === 0 && w[1] === 0;
  const points = [];
  let min, max;
  if (aligned) {
    min = transformPoint(matrix, shape.min);
    max = transformPoint(matrix, shape.max);
  } else {
    const base = rect([...xz(shape.min), ...xz(shape.max)]);
    min = [Infinity, Infinity, Infinity];
    max = [-Infinity, -Infinity, -Infinity];
    for (const y of [shape.min[1], shape.max[1]]) {
      for (const corner of base) {
        const point = project(corner, y);
        points.push(point);
        for (let i = 0; i < 3; i++) {
          min[i] = Math.min(min[i], point[i]);
          max[i] = Math.max(max[i], point[i]);
        }
      }
    }
  }
  const flat = Math.abs(matrix[0][1]) + Math.abs(matrix[2][1]) < EPS;
  const upright = flat && Math.abs(matrix[1][0]) + Math.abs(matrix[1][2]) < EPS;
  const poly = upright && !aligned
    ? points.slice(0, 4).map(xz)
    : rect([...xz(min), ...xz(max)]);
  const surfaces = flat && matrix[1][1] > EPS ? (shape.surfaces ?? []).map((surface) => {
    const corners = rect(surface.rect).map((p) => project(p, surface.y));
    const poly = corners.map(xz);
    const center = xz(project([0, 0], surface.y));
    const radius = surface.radius && surface.radius * Math.min(distance(center, xz(project([1, 0], surface.y))), distance(center, xz(project([0, 1], surface.y))));
    const [a, b, , d] = poly;
    const area = radius ? Math.PI * radius ** 2 : Math.abs((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]));
    return { y: corners[0][1], poly, rect: bounds2(poly), center, radius, area };
  }) : [];
  const direction = turn(front(shape));
  const origin = xz(project([0, 0], 0));
  const target = xz(project(direction, 0));
  const heading = [target[0] - origin[0], target[1] - origin[1]];
  return { id, kind, min, max, minY: min[1], maxY: max[1], poly,
    rect: aligned || !upright ? [min[0], min[2], max[0], max[2]] : bounds2(poly), surfaces, center: origin,
    base: project([0, 0], shape.min[1]), solid: shape.solid !== false, tiltedPoints: upright ? null : points,
    yaw: angle(heading), floor: kind === 'ground' || kind === 'plinth' };
}

function sceneGeometry(scene, catalog, models, nodes = new Map(scene.nodes.map((node) => [node.id, node]))) {
  const matrices = new Map();
  function world(node) {
    if (!matrices.has(node.id)) {
      let matrix = toMatrix(node.transform);
      if (node.parent) {
        const parent = world(nodes.get(node.parent));
        matrix = matrix.map((column, i) => transformPoint(parent, column, i === 3));
      }
      matrices.set(node.id, matrix);
    }
    return matrices.get(node.id);
  }
  return scene.nodes.map((node) => {
    const shape = sceneShape(node, catalog, models);
    const body = shape ? nodeGeometry(node, shape, world(node)) : null;
    return { id: node.id, kind: node.kind, body };
  });
}

function nodeGeometry(node, shape, matrix) {
  const body = geometry(node.id, node.kind, shape, matrix);
  if (node.kind === 'path') {
    // The renderer follows a polyline and projects either point format onto local XZ.
    body.path = (node.params.points ?? defaultPathPoints).map(([x, y, z]) =>
      xz(transformPoint(matrix, [x, 0, z ?? y])));
  }
  return body;
}

// ---------- Road clearance (open-world public roads) ----------
// The rule and its constants live in the public contract (ROAD_CLEARANCE in
// tools/wishdesk-contract.mjs). This module owns the geometry, reusing the same
// kind shapes and footprint projection as lintOps. Deterministic: plain f64 math
// over the stored nodes and the bundled model files.
function chainMatrix(node, get) {
  const local = (n) => {
    const t = n.transform ?? {};
    return toMatrix({ p: t.p ?? t.position ?? n.position, r: t.r ?? t.rotation, s: t.s ?? t.scale });
  };
  let matrix = local(node);
  const seen = new Set([node.id]);
  for (let id = node.parent; id != null;) {
    const parent = get(id);
    if (!parent || seen.has(id) || seen.size > 16) throw new Error('节点父链无效');
    seen.add(id);
    const outer = local(parent);
    matrix = matrix.map((column, i) => transformPoint(outer, column, i === 3));
    id = parent.parent;
  }
  return matrix;
}

// Ground band of one asphalt road: the polyline in world XZ, half width in metres
// and the surface height. drape:true roads follow terrain, so they carry no height.
export function roadBand(node, get = () => null) {
  const matrix = chainMatrix(node, get);
  const raw = Array.isArray(node.params?.points) && node.params.points.length >= 2
    ? node.params.points : defaultPathPoints;
  const points = raw.map((pt) => {
    const [x, z] = Array.isArray(pt) ? [Number(pt[0]) || 0, Number(pt[pt.length === 3 ? 2 : 1]) || 0] : [0, 0];
    return transformPoint(matrix, [x, 0, z]);
  });
  const width = Number.isFinite(node.params?.width) ? Math.min(16, Math.max(0.2, node.params.width)) : 1.4;
  const [u, , w] = matrix;
  const half = (width / 2) * Math.sqrt(Math.abs(u[0] * w[2] - u[2] * w[0]));
  const path = points.map(xz);
  const segments = [];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const length = distance(a, b);
    if (length < EPS) continue;
    const dx = (b[0] - a[0]) / length, dz = (b[1] - a[1]) / length;
    const nx = -dz * half, nz = dx * half;
    segments.push({ a, b, length, dx, dz,
      quad: [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]] });
  }
  const joints = path.slice(1, -1);
  const xs = path.map(([x]) => x), zs = path.map(([, z]) => z);
  return {
    id: node.id, half, segments, joints,
    drape: node.params?.drape !== false,
    y: Math.max(...points.map(([, y]) => y)),
    rect: [Math.min(...xs) - half, Math.min(...zs) - half, Math.max(...xs) + half, Math.max(...zs) + half],
  };
}

// World footprint of any node from the shared kind shapes and the catalog bounds.
// A node without a registered shape is judged at its origin point.
export function roadFootprint(node, get = () => null, catalog = new Map()) {
  const matrix = chainMatrix(node, get);
  let shape = null;
  try {
    shape = sceneShape(node, catalog, new Map());
  } catch {
    shape = null;
  }
  if (shape) {
    const body = geometry(node.id, node.kind, shape, matrix);
    return { id: node.id, kind: node.kind, poly: body.poly, rect: body.rect, minY: body.minY, maxY: body.maxY, point: null };
  }
  const [x, y, z] = matrix[3];
  return { id: node.id, kind: node.kind, poly: null, rect: [x, z, x, z], minY: y, maxY: y, point: [x, z] };
}

function pointOnBand(point, band) {
  for (const { a, length, dx, dz } of band.segments) {
    const t = (point[0] - a[0]) * dx + (point[1] - a[1]) * dz;
    const n = Math.abs((point[0] - a[0]) * -dz + (point[1] - a[1]) * dx);
    if (t > EPS && t < length - EPS && n < band.half - EPS) return true;
  }
  return band.joints.some((joint) => distance(joint, point) < band.half - EPS);
}

// True when the footprint overlaps the road band with positive area, below the
// clearance. Touching edges, objects wholly at or below the surface and objects
// whose lowest point is at least clearanceM above the surface do not count.
export function roadBlocked(body, band, clearanceM) {
  if (!band.drape) {
    if (body.maxY <= band.y + EPS) return false;
    if (body.minY >= band.y + clearanceM - EPS) return false;
  }
  const [x0, z0, x1, z1] = body.rect;
  if (x1 <= band.rect[0] || x0 >= band.rect[2] || z1 <= band.rect[1] || z0 >= band.rect[3]) return false;
  if (body.point) return pointOnBand(body.point, band);
  for (const segment of band.segments) if (intersects(body.poly, segment.quad)) return true;
  return band.joints.some((joint) => pointDistance(body.poly, joint) < band.half - EPS);
}

// Catalog models cut at a height: only the part below road + clearance is ground
// footprint. Triangles come from the bundled model file itself, aligned to the
// catalog bounds exactly as the client aligns them (bottom centre). A model that
// cannot be read exactly yields null and keeps its full bounding box.
const modelTriangles = new Map();
function catalogTriangles(item) {
  if (typeof item?.src !== 'string' || !/^art-desk\/assets\/[\w./-]+\.gl(?:tf|b)$/i.test(item.src) || item.src.includes('..')) {
    return null;
  }
  if (modelTriangles.has(item.src)) return modelTriangles.get(item.src);
  let triangles = null;
  try {
    const raw = readGltfTrianglesSync(path.join(root, item.src));
    if (raw && vec(item.min, 3) && vec(item.max, 3)) {
      const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < raw.length; i++) {
        const axis = i % 3;
        if (raw[i] < low[axis]) low[axis] = raw[i];
        if (raw[i] > high[axis]) high[axis] = raw[i];
      }
      const shift = [(item.min[0] + item.max[0] - low[0] - high[0]) / 2, item.min[1] - low[1],
        (item.min[2] + item.max[2] - low[2] - high[2]) / 2];
      triangles = raw.map((v, i) => v + shift[i % 3]);
    }
  } catch {
    triangles = null;
  }
  modelTriangles.set(item.src, triangles);
  return triangles;
}

function belowCut(node, get, item, cutY) {
  const triangles = catalogTriangles(item);
  if (!triangles) return null;
  const matrix = chainMatrix(node, get);
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, y0 = Infinity;
  const take = (x, y, z) => {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
    if (y < y0) y0 = y;
  };
  const corner = [];
  for (let t = 0; t < triangles.length; t += 9) {
    for (let k = 0; k < 3; k++) {
      corner[k] = transformPoint(matrix, [triangles[t + k * 3], triangles[t + k * 3 + 1], triangles[t + k * 3 + 2]]);
    }
    if (corner[0][1] >= cutY && corner[1][1] >= cutY && corner[2][1] >= cutY) continue;
    for (let k = 0; k < 3; k++) {
      const a = corner[k], b = corner[(k + 1) % 3];
      if (a[1] < cutY) take(a[0], a[1], a[2]);
      if ((a[1] < cutY) !== (b[1] < cutY)) {
        const u = (cutY - a[1]) / (b[1] - a[1]);
        take(a[0] + (b[0] - a[0]) * u, cutY, a[2] + (b[2] - a[2]) * u);
      }
    }
  }
  if (x0 > x1) return { empty: true };
  return { poly: rect([x0, z0, x1, z1]), rect: [x0, z0, x1, z1], minY: y0, maxY: cutY, point: null };
}

const hasBehavior = (node, type) => Array.isArray(node?.meta?.behaviors) && node.meta.behaviors.some((b) => b?.type === type);
const within = (inner, outer) => inner[0] >= outer[0] - EPS && inner[1] >= outer[1] - EPS
  && inner[2] <= outer[2] + EPS && inner[3] <= outer[3] + EPS;

// Every (node, road) pair that blocks, in subject order then road order. `rule`
// is the public ROAD_CLEARANCE contract; `ramps` are the jump_pad nodes of the
// final state, used for ramp attachments.
export function roadConflicts(subjects, bands, { get = () => null, catalog = new Map(), rule, ramps = [],
  limit = Infinity } = {}) {
  const conflicts = [];
  if (!bands.length || !Number.isFinite(rule?.clearanceM)) return conflicts;
  const { clearanceM, jumpPad, checkpoint } = rule;
  const skip = new Set([...rule.exemptKinds, ...rule.noFootprintKinds]);
  const rampBodies = new Map();
  const rampBody = (ramp) => {
    if (!rampBodies.has(ramp.id)) rampBodies.set(ramp.id, roadFootprint(ramp, get, catalog));
    return rampBodies.get(ramp.id);
  };
  const rise = (body, band) => body.maxY - (band.drape ? body.minY : band.y);
  const isRamp = (node, body, band) => hasBehavior(node, 'jump_pad') && rise(body, band) <= jumpPad.maxRiseM + EPS;
  for (const node of subjects) {
    if (!node || skip.has(node.kind)) continue;
    const body = roadFootprint(node, get, catalog);
    const slices = new Map();
    for (const band of bands) {
      if (!roadBlocked(body, band, clearanceM)) continue;
      if (isRamp(node, body, band)) continue;
      if (hasBehavior(node, 'checkpoint_collect') && body.rect[2] - body.rect[0] <= checkpoint.maxExtentM + EPS
        && body.rect[3] - body.rect[1] <= checkpoint.maxExtentM + EPS
        && body.maxY - body.minY <= checkpoint.maxExtentM + EPS) continue;
      if (ramps.some((ramp) => ramp.id !== node.id && (() => {
        const outer = rampBody(ramp);
        return isRamp(ramp, outer, band) && within(body.rect, outer.rect)
          && body.maxY <= outer.maxY + jumpPad.attachmentTopM + EPS;
      })())) continue;
      if (node.kind === 'asset' && !band.drape) {
        const cutY = band.y + clearanceM;
        if (!slices.has(cutY)) slices.set(cutY, belowCut(node, get, catalog.get(node.params?.asset), cutY));
        const slice = slices.get(cutY);
        if (slice && (slice.empty || !roadBlocked(slice, band, clearanceM))) continue;
      }
      conflicts.push({ nodeId: node.id, roadId: band.id });
      if (conflicts.length >= limit) return conflicts;
    }
  }
  return conflicts;
}

function* alongCandidates(targets, { side, offset = 0, spacing = 2 }, used, floorY, surfaces, fixed) {
  const sides = offset === 0 ? [0] : side === 'both' ? [-1, 1] : [side === 'right' ? 1 : -1];
  const heights = fixed ? [fixed[1]] : surfaces ? [...new Set(surfaces.map(({ y }) => y))] : [floorY];
  for (const target of targets) {
    let start = 0;
    let station = 0;
    for (let i = 1; i < target.path.length; i++) {
      const [x, z] = target.path[i - 1];
      const [endX, endZ] = target.path[i];
      const length = Math.hypot(endX - x, endZ - z);
      if (length < EPS) continue;
      const dx = (endX - x) / length, dz = (endZ - z) / length;
      // Increasing arc length carries spacing across corners. Each station offers left, then right.
      const end = start + length;
      const last = Math.min(MAX_ITEM_EVALUATIONS - 1, Math.floor(end / spacing + Number.EPSILON * 1024));
      for (; station <= last; station++) {
        const distance = Math.min(length, station * spacing - start);
        for (const sign of sides) {
          const key = `${target.id}/${station}/${sign}`;
          if (used.has(key)) continue;
          const tangent = sign ? [-dz * sign, dx * sign] : [dx, dz];
          const px = x + distance * dx - tangent[0] * offset;
          const pz = z + distance * dz - tangent[1] * offset;
          yield { key, points: heights.map((y) => [px, y, pz, null, 0, tangent]) };
        }
      }
      start = end;
    }
  }
}

function regionOf(region) {
  const { center = [0, 0, 0], shape, radius, size, floorY = center[1] } = region;
  const width = region.width ?? size?.[0];
  const depth = region.depth ?? size?.at(-1) ?? width;
  if (!vec(center, 3) || !Number.isFinite(floorY)) throw new Error('region center/floorY 无效');
  const circle = shape === 'circle';
  const valid = (v) => Number.isFinite(v) && v > 0;
  if (circle ? !valid(radius) : !(['rect', 'rectangle', 'box'].includes(shape) && valid(width) && valid(depth))) {
    throw new Error('region 需要 circle/radius 或 rect/width/depth');
  }
  const [x, , z] = center;
  const [w, d] = circle ? [radius, radius] : [width / 2, depth / 2];
  const rect = [x - w, z - d, x + w, z + d];
  const clearanceAt = (px, pz) => circle ? radius - Math.hypot(px - x, pz - z)
    : Math.min(px - rect[0], pz - rect[1], rect[2] - px, rect[3] - pz);
  return { center: [x, z], floorY, rect, circle, radius, clearanceAt, clearance: (point) => clearanceAt(point[0], point[1]) };
}

function inside(poly, point) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0]);
    if (Math.abs(cross) < EPS) continue;
    const current = Math.sign(cross);
    if (sign && sign !== current) return false;
    sign = current;
  }
  return true;
}

function segmentDistance(point, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dz));
}

function pointDistance(poly, point) {
  if (inside(poly, point)) return 0;
  let gap = Infinity;
  for (let i = 0; i < poly.length; i++) gap = Math.min(gap, segmentDistance(point, poly[i], poly[(i + 1) % poly.length]));
  return gap;
}

function projection(poly, x, z, min) {
  const first = poly[0][0] * x + poly[0][1] * z;
  const second = poly[1][0] * x + poly[1][1] * z;
  const third = poly[2][0] * x + poly[2][1] * z;
  const fourth = poly[3][0] * x + poly[3][1] * z;
  return min ? Math.min(first, second, third, fourth) : Math.max(first, second, third, fourth);
}

function projectionOverlap(a, b, x, z) {
  return Math.min(projection(a, x, z, false), projection(b, x, z, false)) -
    Math.max(projection(a, x, z, true), projection(b, x, z, true));
}

function intersects(a, b) {
  for (let side = 0; side < 2; side++) {
    const poly = side === 0 ? a : b;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const x = p[1] - q[1];
      const z = q[0] - p[0];
      const length = Math.hypot(x, z);
      if (length >= EPS && !(projectionOverlap(a, b, x, z) > EPS * length)) return false;
    }
  }
  return true;
}

function tiltedOverlap(a, b) {
  // A slope changes the 3D box, while its projected AABB is only a broad-phase bound.
  const pointsOf = (body) => body.tiltedPoints ??
    [body.minY, body.maxY].flatMap((y) => body.poly.map(([x, z]) => [x, y, z]));
  const axesOf = (points) => [1, 4, 3].map((i) => {
    const edge = points[i].map((v, j) => v - points[0][j]);
    const length = Math.hypot(...edge) || 1;
    return edge.map((v) => v / length);
  });
  const cross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];
  const pointsA = pointsOf(a), pointsB = pointsOf(b);
  const axesA = axesOf(pointsA), axesB = axesOf(pointsB);
  const normals = (axes) => axes.map((axis, i) => cross(axis, axes[(i + 1) % 3]));
  const separatingAxes = [...normals(axesA), ...normals(axesB), ...axesA.flatMap((axis) => axesB.map((other) => cross(axis, other)))];
  return separatingAxes.every(([x, y, z]) => {
    const length = Math.hypot(x, y, z);
    if (length < EPS) return true;
    const project = ([px, py, pz]) => px * x + py * y + pz * z;
    const u = pointsA.map(project), v = pointsB.map(project);
    return Math.min(Math.max(...u), Math.max(...v)) - Math.max(Math.min(...u), Math.min(...v)) > EPS * length;
  });
}

function overlap(a, b, tolerance = EPS) {
  return a.solid !== false && b.solid !== false &&
    Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) > EPS && intersects(a.poly, b.poly) &&
    !supportedBy(a, b, tolerance) && !supportedBy(b, a, tolerance) &&
    (!(a.tiltedPoints || b.tiltedPoints) || tiltedOverlap(a, b));
}

function supports(body, surface, tolerance = EPS) {
  if (!(Math.abs(body.minY - surface.y) <= tolerance)) return false;
  for (let i = 0; i < body.poly.length; i++) {
    const point = body.poly[i];
    if (!(surface.radius ? distance(surface.center, point) <= surface.radius + EPS : inside(surface.poly, point))) return false;
  }
  return true;
}

function supportedBy(body, other, tolerance) {
  for (const surface of other.surfaces ?? []) if (supports(body, surface, tolerance)) return true;
  return false;
}

function floating(body, region, neighbors, supportTolerance) {
  const offGround = body.terrainY === undefined ? Math.abs(body.minY - region.floorY) > EPS
    : body.base[1] - body.terrainY > supportTolerance;
  return offGround && !neighbors.some((other) => other.id !== body.id && supportedBy(body, other, supportTolerance));
}

function nearFloor(body, region) {
  const floorY = body.terrainY ?? region.floorY;
  return body.solid !== false && body.minY <= floorY + AISLE && body.maxY > floorY + EPS && !body.floor;
}

function narrowGap(a, b, region) {
  if (!nearFloor(a, region) || !nearFloor(b, region)) return false;
  // A world-axis gap already at aisle width rules out a narrow passage.
  if (a.rect[0] - b.rect[2] >= AISLE || b.rect[0] - a.rect[2] >= AISLE ||
      a.rect[1] - b.rect[3] >= AISLE || b.rect[1] - a.rect[3] >= AISLE) return false;
  // Only facing footprints define a passage. Diagonal corners alone do not.
  for (let side = 0; side < 2; side++) {
    const from = side === 0 ? a.poly : b.poly;
    const to = side === 0 ? b.poly : a.poly;
    for (let i = 0; i < 2; i++) {
      const p = from[i];
      const q = from[i + 1];
      const len = distance(p, q);
      if (len < EPS) continue;
      const x = (q[0] - p[0]) / len;
      const z = (q[1] - p[1]) / len;
      if (projectionOverlap(from, to, x, z) <= EPS) continue;
      const gap = Math.max(projection(from, -z, x, true) - projection(to, -z, x, false),
        projection(to, -z, x, true) - projection(from, -z, x, false));
      if (gap >= -EPS && gap < AISLE - EPS) return true;
    }
  }
  return false;
}

// SAT skips short edges. Without all separating axes even distant footprints can pass.
function needsFullScan(poly) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], c = poly[(i + 2) % poly.length];
    const x = b[0] - a[0], z = b[1] - a[1];
    const turn = Math.sign(x * (c[1] - b[1]) - z * (c[0] - b[0]));
    if (!turn || (sign && turn !== sign) || (Math.abs(x) < EPS && Math.abs(z) < EPS)) return true;
    sign = turn;
  }
  return false;
}

function occupancy(prefix) {
  const grid = new Map();
  const wide = [];
  const nearby = [];
  let stamp = 0;
  return {
    nearby,
    add(body, alwaysWide = false) {
      const [x0, z0, x1, z1] = body.rect;
      const entry = { body, stamp: 0 };
      nearby.push(null);
      if (alwaysWide || (x1 - x0) * (z1 - z0) > 100 || body.floor) {
        wide.push(entry);
        return;
      }
      const firstZ = Math.floor(z0 / CELL), lastZ = Math.floor(z1 / CELL);
      for (let x = Math.floor(x0 / CELL), lastX = Math.floor(x1 / CELL); x <= lastX; x++) {
        let column = grid.get(x);
        if (!column) grid.set(x, column = new Map());
        for (let z = firstZ; z <= lastZ; z++) {
          const cell = column.get(z);
          if (cell) cell.push(entry);
          else column.set(z, [entry]);
        }
      }
    },
    near(rect, fullScan = false) {
      const firstX = Math.floor((rect[0] - AISLE) / CELL);
      const lastX = Math.floor((rect[2] + AISLE) / CELL);
      const firstZ = Math.floor((rect[1] - AISLE) / CELL);
      const lastZ = Math.floor((rect[3] + AISLE) / CELL);
      // lint inserts in scene order. Only the inserted prefix is eligible.
      const cells = (lastX - firstX + 1) * (lastZ - firstZ + 1);
      if (prefix && (fullScan || cells > nearby.length)) {
        for (let i = 0; i < nearby.length; i++) nearby[i] = prefix[i];
        return nearby.length;
      }
      stamp++;
      let count = 0;
      for (let i = 0; i < wide.length; i++) nearby[count++] = wide[i].body;
      for (let x = firstX; x <= lastX; x++) {
        const column = grid.get(x);
        if (!column) continue;
        for (let z = firstZ; z <= lastZ; z++) {
          const cell = column.get(z);
          if (!cell) continue;
          for (let i = 0; i < cell.length; i++) {
            const entry = cell[i];
            if (entry.stamp === stamp) continue;
            entry.stamp = stamp;
            nearby[count++] = entry.body;
          }
        }
      }
      return count;
    },
  };
}

const pairKey = (a, b) => [a, b].sort().join('/');

function blocksAisle(body, other, region, adjacent) {
  return narrowGap(body, other, region) && (!adjacent.size || !adjacent.has(pairKey(body.id, other.id)));
}

export function lintOps(scene, ops, catalog, rawRegion, {
  models = new Map(), adjacent = new Set(), reservations = [], terrainHeight, terrainTolerance = EPS,
} = {}) {
  const region = regionOf(rawRegion);
  const after = applyBatch(scene, ops).scene;
  const nodeById = new Map(after.nodes.map((node) => [node.id, node]));
  const bodies = [];
  for (const { body } of sceneGeometry(after, catalogMap(catalog), models, nodeById)) {
    if (body) bodies.push(body);
  }
  const supportTolerance = terrainHeight ? 0.001 + EPS : EPS; // Drape rounds each Y to millimeters.
  if (terrainHeight) for (const body of bodies) {
    const [x, , z] = body.base;
    const y = terrainHeight(x, z);
    if (Number.isFinite(y)) body.terrainY = y;
  }
  const changed = new Set(ops.map((op) => op.node?.id ?? op.id));
  for (const node of after.nodes) {
    for (let current = node; current; current = nodeById.get(current.parent)) {
      if (changed.has(current.id)) {
        changed.add(node.id);
        break;
      }
    }
  }
  const lint = { overlap: 0, floating: 0, outOfRegion: 0, aisle: 0 };
  const occupied = occupancy(bodies);
  for (const body of bodies) {
    const modified = changed.has(body.id);
    if (modified && !body.floor) {
      if (floating(body, region, bodies, supportTolerance)) lint.floating++;
      if (body.solid && body.terrainY !== undefined && body.terrainY - body.base[1] > terrainTolerance) lint.overlap++;
      if (body.poly.some((point) => region.clearance(point) < -EPS)) lint.outOfRegion++;
      for (const reservation of reservations) {
        if (body.id !== reservation.target && nearFloor(body, region) && intersects(body.poly, reservation.poly)) lint.aisle++;
      }
    }
    // Long thin bodies can span many cells despite a small area.
    const [x0, z0, x1, z1] = body.rect;
    const fullScan = needsFullScan(body.poly) || (x1 - x0 + CELL) * (z1 - z0 + CELL) > 100;
    const count = occupied.near(body.rect, fullScan);
    for (let i = 0; i < count; i++) {
      const other = occupied.nearby[i];
      if (!modified && !changed.has(other.id)) continue;
      if (overlap(body, other, supportTolerance)) lint.overlap++;
      if (blocksAisle(body, other, region, adjacent)) lint.aisle++;
    }
    occupied.add(body, fullScan);
  }
  return lint;
}

function inferredRegion(entries) {
  const base = entries.find(({ body }) => body?.kind === 'plinth' && body.surfaces[0]?.radius)
    ?? entries.find(({ body }) => body?.kind === 'ground' && body.surfaces[0]);
  if (base) {
    const { body } = base;
    const { y, center, radius, rect } = body.surfaces[0];
    return { center: [center[0], y, center[1]], floorY: y,
      ...(radius ? { shape: 'circle', radius } : { shape: 'rect', width: rect[2] - rect[0], depth: rect[3] - rect[1] }) };
  }
  const bodies = entries.flatMap(({ body }) => body ? [body] : []);
  if (!bodies.length) return { center: [0, 0, 0], shape: 'circle', radius: 4 };
  const [x0, z0, x1, z1] = bounds2(bodies.flatMap((body) => body.poly));
  const floorY = Math.min(...bodies.map((body) => body.min[1]));
  return { center: [(x0 + x1) / 2, floorY, (z0 + z1) / 2], shape: 'rect', width: x1 - x0 + 2, depth: z1 - z0 + 2 };
}

class MaxHeap {
  cells = [];

  push(cell) {
    const a = this.cells;
    let i = a.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent].max >= cell.max) break;
      a[i] = a[parent];
      i = parent;
    }
    a[i] = cell;
  }

  pop() {
    const a = this.cells;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      let i = 0;
      while (2 * i + 1 < a.length) {
        let child = 2 * i + 1;
        if (child + 1 < a.length && a[child + 1].max > a[child].max) child++;
        if (last.max >= a[child].max) break;
        a[i] = a[child];
        i = child;
      }
      a[i] = last;
    }
    return top;
  }
}

function obstacleClearance(region, obstacles) {
  if (!obstacles.length) return region.clearanceAt;
  const [left, bottom, right, top] = region.rect;
  // Power-of-two cells keep ring boundaries exact and bound the grid for sparse scenes.
  const size = 2 ** Math.ceil(Math.log2(Math.max(CELL, (right - left) / 128, (top - bottom) / 128,
    Math.sqrt((right - left) * (top - bottom) / obstacles.length) / 2)));
  const x0 = Math.floor(left / size), z0 = Math.floor(bottom / size);
  const cols = Math.floor(right / size) - x0 + 1, rows = Math.floor(top / size) - z0 + 1;
  const grid = new Array(cols * rows);
  const wide = [];
  for (const body of obstacles) {
    const [a, b, , d] = body.poly;
    const area = Math.abs((b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]));
    // inside() accepts cross products within EPS. Expand the parallelogram by EPS/area
    // in each local coordinate, and always test degenerate footprints.
    const [l, btm, h, t] = body.rect;
    const pad = area > EPS ? EPS / area : Infinity;
    const dx = Number.isFinite(pad) ? (h - l) * pad : Infinity;
    const dz = Number.isFinite(pad) ? (t - btm) * pad : Infinity;
    const aligned = area > EPS && ((a[0] === b[0] && a[1] === d[1]) || (a[1] === b[1] && a[0] === d[0]));
    const entry = { body, stamp: 0, dx, dz, aligned };
    const minX = Math.floor((l - dx) / size), maxX = Math.floor((h + dx) / size);
    const minZ = Math.floor((btm - dz) / size), maxZ = Math.floor((t + dz) / size);
    if (!Number.isFinite(pad) || (maxX - minX + 1) * (maxZ - minZ + 1) > 64) {
      wide.push(entry);
      continue;
    }
    for (let z = Math.max(z0, minZ); z <= Math.min(z0 + rows - 1, maxZ); z++) {
      for (let x = Math.max(x0, minX); x <= Math.min(x0 + cols - 1, maxX); x++) {
        (grid[(z - z0) * cols + x - x0] ??= []).push(entry);
      }
    }
  }

  let stamp = 0;
  const point = [0, 0];
  function scan(entries, minDist) {
    if (!entries) return minDist;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.stamp === stamp) continue;
      entry.stamp = stamp;
      const { rect, poly } = entry.body;
      const dx = Math.max(rect[0] - point[0], point[0] - rect[2], 0);
      const dz = Math.max(rect[1] - point[1], point[1] - rect[3], 0);
      if (dx > entry.dx || dz > entry.dz) {
        const squared = dx * dx + dz * dz;
        if (squared >= minDist * minDist) continue;
        // For an axis-aligned footprint the box distance is exact.
        if (entry.aligned) {
          minDist = Math.hypot(dx, dz);
          continue;
        }
      }
      minDist = Math.min(minDist, pointDistance(poly, point));
      if (minDist <= 0) return 0;
    }
    return minDist;
  }

  return (px, pz) => {
    let minDist = region.clearanceAt(px, pz);
    if (minDist <= 0) return minDist;
    point[0] = px;
    point[1] = pz;
    stamp++;
    if (wide.length) minDist = scan(wide, minDist);
    if (minDist <= 0) return 0;
    const x = Math.floor(px / size), z = Math.floor(pz / size);
    const center = (z - z0) * cols + x - x0;
    minDist = scan(grid[center], minDist);
    if (minDist <= 0) return 0;
    // Ring r starts at the nearest edge of the square covered through r - 1.
    const edge = Math.min(px - x * size, (x + 1) * size - px, pz - z * size, (z + 1) * size - pz);
    for (let r = 1; ; r++) {
      const ringMinDist = edge + (r - 1) * size;
      if (ringMinDist >= minDist) break;
      for (let i = -r; i <= r; i++) {
        minDist = scan(grid[center - r * cols + i], minDist);
        if (minDist <= 0) return 0;
        minDist = scan(grid[center + r * cols + i], minDist);
        if (minDist <= 0) return 0;
      }
      for (let i = 1 - r; i < r; i++) {
        minDist = scan(grid[center + i * cols - r], minDist);
        if (minDist <= 0) return 0;
        minDist = scan(grid[center + i * cols + r], minDist);
        if (minDist <= 0) return 0;
      }
    }
    return minDist;
  };
}

function searchCircle(region, obstacles) {
  const clearance = obstacleClearance(region, obstacles);
  const initial = { point: region.center, radius: Math.max(0, clearance(...region.center)) };
  let best = initial;
  const heap = new MaxHeap();
  const tolerance = 0.025;
  const sample = (x0, z0, x1, z1) => {
    const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    const radius = clearance(x, z);
    const max = radius + Math.hypot((x1 - x0) / 2, (z1 - z0) / 2);
    return { x0, z0, x1, z1, x, z, radius, max, children: null };
  };
  const split = ({ x0, z0, x1, z1, x, z }) => [
    sample(x0, z0, x, z), sample(x, z0, x1, z),
    sample(x0, z, x, z1), sample(x, z, x1, z1),
  ];
  const enqueue = (cell) => {
    if (cell.radius > best.radius) best = { point: [cell.x, cell.z], radius: cell.radius };
    if (cell.max > best.radius + tolerance) heap.push(cell);
  };
  const [left, bottom, right, top] = region.rect;
  const width = right - left, depth = top - bottom;
  const limit = Math.min(width, depth) / 2;
  let root;
  if (limit > best.radius + tolerance) {
    if (Math.max(width, depth) <= 8 * limit) {
      root = sample(left, bottom, right, top);
      enqueue(root);
    } else {
      // Tile only the long axis to avoid a loose diagonal bound in corridors.
      const count = Math.floor(Math.max(width, depth) / (2 * limit));
      for (let i = 0; i < count && best.radius < limit; i++) {
        enqueue(width > depth
          ? sample(left + width * i / count, bottom, left + width * (i + 1) / count, top)
          : sample(left, bottom + depth * i / count, right, bottom + depth * (i + 1) / count));
      }
    }
  }
  while (heap.cells.length) {
    const cell = heap.pop();
    if (cell.max <= best.radius + tolerance) break;
    const children = split(cell);
    if (root) cell.children = children;
    for (const child of children) enqueue(child);
  }

  // The tolerance makes the historical winner order-dependent even for unequal radii.
  // Reuse the heap's samples in quadrant order, filling only missing branches.
  if (root && best !== initial) {
    let ordered = initial;
    const pending = [root];
    while (pending.length) {
      const cell = pending.pop();
      if (cell.radius > ordered.radius) ordered = { point: [cell.x, cell.z], radius: cell.radius };
      if (cell.max <= ordered.radius + tolerance) continue;
      const children = cell.children ?? split(cell);
      pending.push(children[3], children[2], children[1], children[0]);
    }
    best = ordered;
  }
  return { center: [round(best.point[0]), region.floorY, round(best.point[1])], radius: round(best.radius) };
}

// Descriptions often change only metadata or elevated objects. Compare actual floor
// footprints, since nodes, transforms and even catalog entries can mutate in place.
const circleCache = new WeakMap();
function largestCircle(region, bodies, scene) {
  const obstacles = bodies.filter((body) => nearFloor(body, region));
  if (!scene) return searchCircle(region, obstacles);
  const key = [...region.rect, ...region.center, region.floorY, region.circle, region.radius];
  for (const body of obstacles) {
    for (const point of body.poly) key.push(point[0], point[1]);
  }
  let cached = circleCache.get(scene);
  if (!cached || cached.key.length !== key.length || !key.every((value, i) => value === cached.key[i])) {
    cached = { key, ...searchCircle(region, obstacles) };
    circleCache.set(scene, cached);
  }
  return { center: [...cached.center], radius: cached.radius };
}

export function describeScene(scene, catalog, models = new Map()) {
  const entries = sceneGeometry(scene, catalogMap(catalog), models);
  const region = scene.region ?? inferredRegion(entries);
  return {
    sceneId: scene.id,
    region,
    nodes: entries.map(({ id, kind, body }) => ({
      id, kind, bounds: body ? { min: body.min.map(round), max: body.max.map(round) } : null,
      surfaces: body?.surfaces.map(({ y, rect, poly, radius }) => ({
        y: round(y), rect: rect.map(round), polygon: poly.map((point) => point.map(round)), ...(radius ? { radius: round(radius) } : {}),
      })) ?? [],
    })),
    emptyCircle: largestCircle(regionOf(region), entries.flatMap(({ body }) => body ? [body] : []), scene),
  };
}

const referenceRelations = new Set(['on', 'around', 'facing', 'near', 'beside', 'in_front_of', 'behind', 'keep_clear', 'along']);
const localRelations = new Set(['at', 'in_zone', 'against_edge', 'center', 'corner', 'scatter_in', 'line_along', 'facing_view']);
const intentionalPairs = new Set(['around', 'beside', 'in_front_of', 'behind']);

function orderItems(items, existing) {
  const remaining = new Map();
  for (const item of items) {
    if (typeof item?.ref !== 'string' || !item.ref || existing.has(item.ref) || remaining.has(item.ref) ||
        !Number.isSafeInteger(item.count ?? 1) || (item.count ?? 1) < 1) {
      throw new Error('plan item ref 重复或无效，或 count 不是正整数');
    }
    const rel = item.rel ?? [];
    if (!Array.isArray(rel) || rel.some((r) => !Array.isArray(r) || !(referenceRelations.has(r[0]) || localRelations.has(r[0])))) {
      throw new Error(`关系无效: ${item.ref}`);
    }
    remaining.set(item.ref, { ...item, rel });
  }
  const dependencies = new Map([...remaining].map(([ref, item]) => [ref,
    new Set([item.per, ...item.rel.filter(([verb]) => referenceRelations.has(verb)).map(([, target]) => target)]
      .filter((dep) => dep !== undefined)),
  ]));
  for (const [ref, deps] of dependencies) {
    for (const dep of deps) if (!remaining.has(dep) && !existing.has(dep)) throw new Error(`未知关系目标: ${ref} → ${dep}`);
  }
  const ordered = [];
  while (remaining.size) {
    const ready = [...remaining.values()].filter((item) => [...dependencies.get(item.ref)].every((ref) => !remaining.has(ref)));
    ready.sort((a, b) => Number(Boolean(a.optional)) - Number(Boolean(b.optional)) ||
      Number(b.role === 'hero') - Number(a.role === 'hero'));
    if (!ready.length) throw new Error(`关系依赖形成环: ${[...remaining.keys()].join(', ')}`);
    const item = ready[0];
    ordered.push(item);
    remaining.delete(item.ref);
  }
  return ordered;
}

function intersectBounds(a, b) {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
}

function halton(index, base) {
  let value = 0;
  let scale = 1 / base;
  while (index > 0) {
    value += (index % base) * scale;
    index = Math.floor(index / base);
    scale /= base;
  }
  return value;
}

function sampleRect([x0, z0, x1, z1], u, v) {
  return [x0 + (x1 - x0) * u, z0 + (z1 - z0) * v];
}

function* floorCandidates(bounds, y, refine = false, anchor = null) {
  const [x0, z0, x1, z1] = bounds;
  if (x0 > x1 || z0 > z1) return;
  if (!refine) {
    const [x, z] = sampleRect(bounds, 0.5, 0.5);
    yield [x, y, z];
    for (const [cx, cz] of rect(bounds)) yield [cx, y, cz];
  }
  const start = refine && !anchor ? FLOOR_SAMPLES + 1 : 1;
  for (let i = start; i < start + (refine ? 16 : FLOOR_SAMPLES); i++) {
    const u = halton(i, 2);
    const v = halton(i, 3);
    const [x, z] = anchor
      ? [anchor[0] + (u - 0.5) * (x1 - x0) / 5, anchor[2] + (v - 0.5) * (z1 - z0) / 5]
      : sampleRect(bounds, u, v);
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) yield [x, y, z];
  }
}

function* supportCandidates(surfaces, bounds) {
  const areas = surfaces.map((surface) => {
    const [x, z] = surface.center;
    const r = surface.radius;
    return { surface, bounds: intersectBounds(bounds, r ? [x - r, z - r, x + r, z + r] : surface.rect) };
  }).filter(({ bounds: [a, b, c, d] }) => a <= c && b <= d);
  if (!areas.length) return;
  for (let i = 0; i < SUPPORT_SAMPLES; i++) {
    const { surface, bounds: clipped } = areas[i % areas.length];
    const sample = Math.floor(i / areas.length);
    const u = sample ? halton(sample, 2) : 0.5;
    const v = sample ? halton(sample, 3) : 0.5;
    const [x, z] = sampleRect(clipped, u, v);
    const [a, b, , d] = surface.poly;
    // Alternate the clipped bounds and the host's own axes for rotated supports.
    if (!surface.radius && sample % 2) {
      const px = a[0] + (b[0] - a[0]) * u + (d[0] - a[0]) * v;
      const pz = a[1] + (b[1] - a[1]) * u + (d[1] - a[1]) * v;
      if (px >= clipped[0] && px <= clipped[2] && pz >= clipped[1] && pz <= clipped[3]) {
        yield [px, surface.y, pz];
        continue;
      }
    }
    if (surface.radius ? distance(surface.center, [x, z]) <= surface.radius : inside(surface.poly, [x, z])) {
      yield [x, surface.y, z];
    }
  }
}

function* edgeCandidates(bounds, y, side) {
  const cross = side[0] ? 1 : 0;
  const lo = bounds[cross];
  const hi = bounds[cross + 2];
  if (lo > hi) return;
  for (let i = 0; i < EDGE_SAMPLES; i++) {
    const crossPosition = lo + (hi - lo) * (i === 0 ? 0.5 : (i - 1) / (EDGE_SAMPLES - 2));
    yield cross === 0 ? [crossPosition, y, 0] : [0, y, crossPosition];
  }
}

function* ringCandidates(guides, y) {
  // Interleave targets so each gets a direction before adding more angles or gaps.
  for (let sample = 0; sample < 4 * RING_DIRECTIONS; sample++) {
    const [verb, , extra, targets] = guides[sample % guides.length];
    const index = Math.floor(sample / guides.length);
    const target = targets[index % targets.length];
    const step = Math.floor(index / targets.length);
    const heading = verb === 'behind' ? 180 : verb === 'beside' ? 90 : 0;
    const gaps = verb === 'near' ? [AISLE, Math.max(AISLE, extra ?? 1), AISLE + 0.25, AISLE + 1]
      : [verb === 'around' ? 0.15 : 0.1, 0.35, 0.65, 1.05];
    const direction = turn(target.yaw + heading + (step % RING_DIRECTIONS) * 360 / RING_DIRECTIONS);
    const [dx, dz] = direction;
    const edge = projection(target.poly, dx, dz, false) - dot(target.center, direction);
    yield [target.center[0], y, target.center[1], direction, edge + gaps[Math.floor(step / RING_DIRECTIONS)]];
  }
}

function fitEdgeCoordinate(point, poly, region, side, translated = false) {
  const axis = side[0] ? 0 : 1;
  const cross = 1 - axis;
  const sign = side[axis];
  const originAxis = translated ? point[axis] : 0;
  const originCross = translated ? point[cross] : 0;
  let coordinate = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const offset = poly[i];
    let edge = sign * region.rect[axis + (sign > 0 ? 2 : 0)];
    if (region.circle) {
      const sideways = point[cross] + (offset[cross] - originCross) - region.center[cross];
      if (Math.abs(sideways) > region.radius) return NaN;
      edge = sign * region.center[axis] + Math.sqrt(region.radius ** 2 - sideways ** 2);
    }
    coordinate = Math.min(coordinate, edge - sign * (offset[axis] - originAxis));
  }
  return sign * coordinate;
}

function clearanceReservation(body, side) {
  const direction = turn(body.yaw + angle(side));
  const across = [direction[1], -direction[0]];
  const edge = Math.max(...body.poly.map((p) => dot(p, direction)));
  const widths = body.poly.map((p) => dot(p, across));
  const center = (Math.min(...widths) + Math.max(...widths)) / 2;
  const half = Math.max(AISLE, Math.max(...widths) - Math.min(...widths)) / 2;
  return {
    target: body.id,
    poly: rect([center - half, edge, center + half, edge + AISLE]).map(([x, z]) =>
      [x * across[0] + z * direction[0], x * across[1] + z * direction[1]]),
  };
}

function scoreRelation(verb, arg, extra, body, targets, same, region) {
  const point = body.center;
  if (verb === 'center') return distance(point, region.center);
  if (verb === 'corner') {
    const [x0, z0, x1, z1] = region.rect;
    return Math.min(Math.hypot(point[0] - x0, point[1] - z0), Math.hypot(point[0] - x1, point[1] - z0),
      Math.hypot(point[0] - x1, point[1] - z1), Math.hypot(point[0] - x0, point[1] - z1));
  }
  if (verb === 'line_along') {
    const side = sideOf(arg) ?? sides.back;
    const axis = side[0] ? 0 : 1;
    const edge = region.rect[axis + (side[axis] > 0 ? 2 : 0)];
    return Math.abs(edge - point[axis]);
  }
  if (verb === 'scatter_in') {
    let gap = Infinity;
    for (let i = 0; i < same.length; i++) gap = Math.min(gap, distance(point, same[i].center));
    return 4 * Math.max(0, (arg?.minGap ?? 0) - gap) - 0.15 * Math.min(region.radius ?? 4, gap);
  }
  if (!targets?.length || (!intentionalPairs.has(verb) && verb !== 'near' && verb !== 'facing')) return 0;
  let best = Infinity;
  for (let i = 0; i < targets.length; i++) {
    const target = targets[i];
    const dx = target.center[0] - point[0];
    const dz = target.center[1] - point[1];
    if (verb === 'facing') {
      const direction = (Math.atan2(dx, dz) / rad) * rad;
      const heading = body.yaw * rad;
      best = Math.min(best, 1 - (Math.sin(heading) * Math.sin(direction) + Math.cos(heading) * Math.cos(direction)));
      continue;
    }
    let gap = Infinity;
    for (let j = 0; j < body.poly.length; j++) gap = Math.min(gap, pointDistance(target.poly, body.poly[j]));
    for (let j = 0; j < target.poly.length; j++) gap = Math.min(gap, pointDistance(body.poly, target.poly[j]));
    let score;
    if (verb === 'near') score = Math.max(0, gap - (extra ?? 1)) + gap * 0.1;
    else if (verb === 'around') score = Math.abs(gap - 0.15);
    else {
      const heading = target.yaw * rad;
      const facing = (dx * Math.sin(heading) + dz * Math.cos(heading)) / (Math.hypot(dx, dz) || 1);
      score = verb === 'beside' ? Math.abs(facing) + Math.abs(gap - 0.1)
        : 1 + (verb === 'in_front_of' ? facing : -facing) + Math.abs(gap - 0.1);
    }
    best = Math.min(best, score);
  }
  return best;
}

function roundCandidate(value) {
  const scaled = value * 1e6;
  if (Math.abs(scaled) >= 2 ** 52) return round(value);
  const lower = Math.floor(scaled);
  if (scaled - lower === 0.5) {
    const split = value * (2 ** 27 + 1);
    const high = split - (split - value);
    const error = (high * 1e6 - scaled) + (value - high) * 1e6;
    return (error < 0 || (error === 0 && value < 0) ? lower : lower + 1) / 1e6 || 0;
  }
  return Math.round(scaled) / 1e6 || 0;
}

const corners = () => [[0, 0], [0, 0], [0, 0], [0, 0]];
const yawBox = () => ({ cx: 0, cz: 0, hw: 0, hd: 0, cosY: 1, sinY: 0, poly: corners(), fx: 0, fz: 0 });

function orientFootprint(box, asset, yaw, fx, fz) {
  const half = yaw * rad / 2;
  const sin = Math.sin(half);
  const cosY = box.cosY = 1 - sin * (sin + sin);
  const sinY = box.sinY = Math.cos(half) * (sin + sin);
  box.hw = (asset.max[0] - asset.min[0]) / 2;
  box.hd = (asset.max[2] - asset.min[2]) / 2;
  const localX = asset.min[0] + box.hw;
  const localZ = asset.min[2] + box.hd;
  box.cx = cosY * localX + sinY * localZ;
  box.cz = -sinY * localX + cosY * localZ;
  for (let i = 0; i < 4; i++) {
    const x = (i === 0 || i === 3 ? asset.min : asset.max)[0];
    const z = (i < 2 ? asset.min : asset.max)[2];
    box.poly[i][0] = cosY * x + sinY * z;
    box.poly[i][1] = -sinY * x + cosY * z;
  }
  box.fx = cosY * fx + sinY * fz;
  box.fz = -sinY * fx + cosY * fz;
}

function outsideObb(oriented, x, z, region) {
  const cx = oriented.cx + x;
  const cz = oriented.cz + z;
  const cosY = Math.abs(oriented.cosY);
  const sinY = Math.abs(oriented.sinY);
  const hx = cosY * oriented.hw + sinY * oriented.hd;
  const hz = sinY * oriented.hw + cosY * oriented.hd;
  const scale = Math.abs(x) + Math.abs(z) + Math.abs(oriented.cx) + Math.abs(oriented.cz) + hx + hz;
  const margin = EPS + scale * Number.EPSILON * 16;
  if (region.circle) return region.clearanceAt(cx, cz) < -margin;
  const bounds = region.rect;
  return cx - hx < bounds[0] - margin || cz - hz < bounds[1] - margin ||
    cx + hx > bounds[2] + margin || cz + hz > bounds[3] + margin;
}

function positionFootprint(box, oriented, asset, x, y, z) {
  box.center[0] = x;
  box.center[1] = z;
  box.minY = asset.min[1] + y;
  box.maxY = asset.max[1] + y;
  for (let i = 0; i < 4; i++) {
    box.poly[i][0] = oriented.poly[i][0] + x;
    box.poly[i][1] = oriented.poly[i][1] + z;
  }
  const poly = box.poly;
  box.rect[0] = Math.min(poly[0][0], poly[1][0], poly[2][0], poly[3][0]);
  box.rect[1] = Math.min(poly[0][1], poly[1][1], poly[2][1], poly[3][1]);
  box.rect[2] = Math.max(poly[0][0], poly[1][0], poly[2][0], poly[3][0]);
  box.rect[3] = Math.max(poly[0][1], poly[1][1], poly[2][1], poly[3][1]);
}

function fitsRegion(body, region) {
  if (!region.circle) {
    const rect = body.rect;
    const bounds = region.rect;
    return !(Math.min(rect[0] - bounds[0], rect[1] - bounds[1], bounds[2] - rect[2], bounds[3] - rect[3]) < -EPS);
  }
  for (let i = 0; i < body.poly.length; i++) {
    const point = body.poly[i];
    if (region.clearanceAt(point[0], point[1]) < -EPS) return false;
  }
  return true;
}

function inRegion(body, region, zones) {
  if (!fitsRegion(body, region)) return false;
  for (let i = 0; i < zones.length; i++) if (!fitsRegion(body, zones[i])) return false;
  return true;
}

function atEdges(body, edges, region) {
  for (let i = 0; i < edges.length; i++) {
    const side = edges[i];
    const axis = side[0] ? 0 : 1;
    const coordinate = fitEdgeCoordinate(body.center, body.poly, region, side, true);
    if (Number.isNaN(coordinate) || Math.abs(coordinate - body.center[axis]) > EPS) return false;
  }
  return true;
}

function onArea(body, on) {
  let area = Infinity;
  for (let i = 0; i < on.length; i++) {
    let largest = -Infinity;
    for (const target of on[i]) for (const surface of target.surfaces) {
      if (supports(body, surface)) largest = Math.max(largest, surface.area);
    }
    area = Math.min(area, largest);
    if (area === -Infinity) break;
  }
  return area;
}

function clearOfReservations(body, reservations, id) {
  for (let i = 0; i < reservations.length; i++) {
    const reservation = reservations[i];
    if (reservation.target !== id && intersects(body.poly, reservation.poly)) return false;
  }
  return true;
}

function clearanceBlocked({ target, poly }, region, occupied) {
  if (poly.some((point) => region.clearance(point) < -EPS)) return true;
  const count = occupied.near(bounds2(poly));
  for (let i = 0; i < count; i++) {
    const body = occupied.nearby[i];
    if (body.id !== target && nearFloor(body, region) && intersects(body.poly, poly)) return true;
  }
  return false;
}

function validNeighbors(body, region, occupied, intentional) {
  const count = occupied.near(body.rect);
  const nearby = occupied.nearby;
  if (Math.abs(body.minY - region.floorY) > EPS) {
    let supported = false;
    for (let i = 0; i < count && !supported; i++) supported = supportedBy(body, nearby[i]);
    if (!supported) return false;
  }
  for (let i = 0; i < count; i++) {
    const other = nearby[i];
    if (overlap(body, other) || (!intentional.has(other.id) && narrowGap(body, other, region))) return false;
  }
  return true;
}

function validateRelations(item, zones) {
  for (const [verb, arg, extra] of item.rel) {
    const nonnegative = (v) => Number.isFinite(v) && v >= 0;
    if ((verb === 'at' && (!vec(arg, 3) || (extra !== undefined && !vec(extra, 3) && !Number.isFinite(extra)))) ||
        (verb === 'in_zone' && !zones.has(arg)) ||
        (['against_edge', 'line_along'].includes(verb) && !sideOf(arg)) ||
        (verb === 'keep_clear' && !sideOf(extra)) ||
        (verb === 'scatter_in' && arg?.minGap !== undefined && !nonnegative(arg.minGap)) ||
        (verb === 'along' && (extra !== undefined && (!extra || typeof extra !== 'object' || Array.isArray(extra) ||
          (extra.side !== undefined && !['left', 'right', 'both'].includes(extra.side)) ||
          (extra.offset !== undefined && !nonnegative(extra.offset)) ||
          (extra.spacing !== undefined && (!Number.isFinite(extra.spacing) || extra.spacing <= 0))))) ||
        (verb === 'facing_view' && arg !== undefined && !vec(arg, 2) && !vec(arg, 3)) ||
        (verb === 'near' && extra !== undefined && !nonnegative(extra))) throw new Error(`关系参数无效: ${item.ref}/${verb}`);
  }
}

export function solvePlan(scene, plan, catalog, models = new Map()) {
  if (!plan?.region || !Array.isArray(plan.items)) throw new Error('plan 需要 region 与 items');
  const region = regionOf(plan.region);
  const zones = new Map(Object.entries(plan.zones ?? plan.region.zones ?? {}).map(([name, spec]) =>
    [name, regionOf({ floorY: region.floorY, ...spec })]));
  const assets = catalogMap(catalog);
  const existing = sceneGeometry(scene, assets, models).flatMap(({ body }) => body ? [body] : []);
  const refs = new Map(existing.map((body) => [body.id, [body]]));
  const ordered = orderItems(plan.items, refs);
  const kinds = new Map([...existing.map(({ id, kind }) => [id, kind]), ...ordered.map(({ ref, kind }) => [ref, kind])]);
  for (const item of ordered) {
    validateRelations(item, zones);
    if (item.kind !== undefined && item.kind !== 'asset') {
      if (!GENERATOR_KINDS.includes(item.kind) || item.asset !== undefined || item.query !== undefined) {
        throw new Error(`plan item kind 无效: ${item.ref}`);
      }
      validateGenerator(item.kind, item.params === undefined ? {} : item.params);
    }
    for (const [verb, ref] of item.rel) {
      if (verb === 'along' && kinds.get(ref) !== 'path') throw new Error(`along 目标必须是 path: ${ref}`);
    }
  }

  const taken = new Set(scene.nodes.map((node) => node.id));
  const digest = (sequence) => createHash('sha256').update(JSON.stringify([plan.seed ?? '', scene.id, sequence])).digest();
  let sequence = 0;
  function nextId() {
    let id;
    do { id = 'n_' + digest(sequence++).toString('hex').slice(0, 6); } while (taken.has(id));
    taken.add(id);
    return id;
  }
  let state = digest('placements').readUInt32LE() || 1;
  function random() {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  }
  const group = nextId();
  const ops = [{ op: 'add', node: { id: group, kind: 'group', name: plan.group?.name ?? '许愿造景', parent: null, params: {},
    transform: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] } } }];
  const report = { placed: 0, dropped: [], relaxed: [], substituted: [], lint: null };
  const occupied = occupancy();
  for (const body of existing) occupied.add(body);
  const reservations = [];
  const adjacent = new Set();

  for (const item of ordered) {
    const generated = GENERATOR_KINDS.includes(item.kind);
    const kind = generated ? item.kind : 'asset';
    const options = generated ? [kindShape(kind, item.params)] : item.asset ? [assets.get(item.asset)].filter(Boolean) : item.query
      ? searchCatalog(catalog, item.query.word ?? '', { cat: item.query.cat, tags: item.query.tags ?? [], limit: Infinity }) : [];
    const same = [];
    const usedSlots = new Set();
    refs.set(item.ref, same);
    const parents = item.per === undefined ? [null] : refs.get(item.per);
    if (!parents.length) {
      report.dropped.push({ ref: item.ref, why: `依赖未摆放: ${item.per}` });
      continue;
    }
    const variants = new Map();
    if (!item.asset && parents.length * (item.count ?? 1) > 1) for (const asset of options) {
      if (!asset.variantGroup) continue;
      if (!variants.has(asset.variantGroup)) variants.set(asset.variantGroup, []);
      variants.get(asset.variantGroup).push(asset);
    }
    const offsets = new Map([...variants].filter(([, group]) => group.length > 1).map(([name, group]) =>
      [name, digest(['variants', item.ref, name]).readUInt32LE() % group.length]));
    for (const parent of parents) {
      for (let i = 0; i < (item.count ?? 1); i++) {
        const id = nextId();
        const targetsFor = (ref) => parent && ref === item.per ? [parent] : refs.get(ref);
        const hardTargets = item.rel.filter(([verb]) => verb === 'on' || verb === 'keep_clear' || verb === 'along');
        const missing = hardTargets.find(([, ref]) => !targetsFor(ref)?.length);
        const on = item.rel.filter(([verb]) => verb === 'on').map(([, ref]) => targetsFor(ref) ?? []);
        const fixed = item.rel.filter(([verb]) => verb === 'at');
        const edges = item.rel.filter(([verb]) => verb === 'against_edge').map(([, side]) => sideOf(side));
        const requiredZones = item.rel.filter(([verb]) => verb === 'in_zone').map(([, name]) => zones.get(name));
        const bounds = requiredZones.reduce((area, zone) => intersectBounds(area, zone.rect), region.rect);
        const intentional = new Set(item.rel.filter(([verb]) => intentionalPairs.has(verb)).flatMap(([, ref]) => targetsFor(ref).map((target) => target.id)));
        const addedReservations = item.rel.filter(([verb]) => verb === 'keep_clear').flatMap(([, ref, side]) =>
          targetsFor(ref).map((target) => clearanceReservation(target, sideOf(side))));
        const blocked = addedReservations.some((reservation) => clearanceBlocked(reservation, region, occupied));
        let best;
        const groupBest = new Map();
        const surfaces = on[0]?.flatMap((body) => body.surfaces);

        const fixedTransforms = fixed.map(([, position, rotation]) => [position,
          rotation === undefined || Array.isArray(rotation) ? rotation : [0, rotation, 0]]);
        const relations = item.rel.map(([verb, arg, extra]) => [verb, arg, extra, targetsFor(arg)]);
        const edgeSide = edges[0];
        const line = relations.find(([verb]) => verb === 'line_along');
        const sampleSide = edgeSide ?? (line && sideOf(line[1]));
        const secondaryEdge = edgeSide && !region.circle && edges.find((side) => dot(edgeSide, side) === 0);
        const guides = relations.filter(([verb, , , targets]) => targets?.length && (intentionalPairs.has(verb) || verb === 'near'));
        const fixedRotation = fixed.find((relation) => relation[2] !== undefined)?.[2];
        const along = relations.find(([verb]) => verb === 'along');
        const view = relations.find(([verb]) => verb === 'facing_view');
        const viewPoint = view && (view[1] ?? scene.camera?.pos);
        const viewTarget = vec(viewPoint, 3) ? xz(viewPoint) : vec(viewPoint, 2) ? viewPoint : null;
        const autoHeading = fixedRotation === undefined && (viewTarget || along);
        const rotations = fixedRotation !== undefined ? [fixedRotation] : [0, 90, 180, 270];
        const facing = fixedRotation !== undefined || edgeSide || autoHeading ? []
          : item.rel.filter(([verb]) => verb === 'facing').flatMap(([, ref]) => targetsFor(ref));
        const scoreHeading = edgeSide || relations.some(([verb, , , targets]) => verb === 'facing' && targets.length);
        const candidate = { poly: corners(), rect: [0, 0, 0, 0], center: [0, 0], minY: 0, maxY: 0, yaw: 0, kind, floor: false };
        const dynamic = yawBox();
        const point = [0, 0];
        let evaluated = 0;
        if (!missing && !blocked && (!view || viewTarget)) for (const [optionIndex, asset] of options.entries()) {
          if (evaluated === MAX_ITEM_EVALUATIONS) break;
          // Share one item budget across catalog alternatives and both sampling stages.
          const limit = evaluated + Math.max(1, Math.floor((MAX_ITEM_EVALUATIONS - evaluated) / (options.length - optionIndex)));
          let localScore = Infinity;
          let anchor = null;
          const group = variants.get(asset.variantGroup);
          const offset = offsets.get(asset.variantGroup);
          const rank = offset === undefined ? 0 :
            (group.indexOf(asset) - offset + group.length) % group.length;
          const assetFront = front(asset);
          candidate.solid = asset.solid;
          const [fx, fz] = turn(assetFront);
          const oriented = autoHeading ? [] : rotations.map((rotation) => {
            const r = (Array.isArray(rotation) ? rotation : [0, rotation, 0]).map(round);
            const box = r[0] || r[2] ? null : yawBox();
            if (box) orientFootprint(box, asset, r[1], fx, fz);
            return { r, box };
          });
          function yawAt(x, z, pathHeading) {
            const dx = viewTarget ? viewTarget[0] - x : pathHeading[0];
            const dz = viewTarget ? viewTarget[1] - z : pathHeading[1];
            const yaw = Math.hypot(dx, dz) > EPS ? angle([dx, dz]) : pathHeading ? angle(pathHeading) : assetFront;
            return roundCandidate(yaw - assetFront);
          }
          function sample(points, snapSide = null, fitFloor = false, slot) {
            for (const [px, y, pz, direction, radius, pathHeading] of points) {
              const py = roundCandidate(fixed.length ? y : y - asset.min[1]);
              point[0] = px + (direction ? direction[0] * radius : 0);
              point[1] = pz + (direction ? direction[1] * radius : 0);
              if (snapSide && facing.length) {
                const axis = snapSide[0] ? 0 : 1;
                point[axis] = fitEdgeCoordinate(point, oriented[0].box.poly, region, snapSide);
              }
              let facingTarget;
              let nearest = Infinity;
              for (const target of facing) {
                const gap = distance(point, target.center);
                if (gap < nearest) { nearest = gap; facingTarget = target; }
              }
              const rotationCount = autoHeading ? 1 : rotations.length + Number(Boolean(facingTarget));
              for (let index = 0; index < rotationCount; index++) {
                if (evaluated === limit) return;
                evaluated++;
                const preset = autoHeading ? null : oriented[index];
                const rx = preset ? preset.r[0] : 0;
                const rz = preset ? preset.r[2] : 0;
                let ry = autoHeading ? yawAt(point[0], point[1], pathHeading) : preset ? preset.r[1]
                  : roundCandidate(Math.atan2(facingTarget.center[0] - point[0], facingTarget.center[1] - point[1]) / rad - assetFront);
                if (!preset) orientFootprint(dynamic, asset, ry, fx, fz);
                const box = preset ? preset.box : dynamic;
                const separation = direction ? radius - projection(box.poly, ...direction, true) : 0;
                let x = px + (direction ? direction[0] * separation : 0);
                let z = pz + (direction ? direction[1] * separation : 0);
                if (fitFloor) {
                  const loX = bounds[0] - projection(box.poly, 1, 0, true);
                  const loZ = bounds[1] - projection(box.poly, 0, 1, true);
                  const hiX = bounds[2] - projection(box.poly, 1, 0, false);
                  const hiZ = bounds[3] - projection(box.poly, 0, 1, false);
                  if (loX > hiX + EPS || loZ > hiZ + EPS) continue;
                  // Leave room for coordinate rounding, including in tight zones.
                  const insetX = Math.min(EPS, (hiX - loX) / 2);
                  const insetZ = Math.min(EPS, (hiZ - loZ) / 2);
                  x = Math.max(loX + insetX, Math.min(hiX - insetX, x));
                  z = Math.max(loZ + insetZ, Math.min(hiZ - insetZ, z));
                }
                if (snapSide) {
                  const [nx, nz] = snapSide;
                  const coordinate = fitEdgeCoordinate([x, z], box.poly, region, snapSide);
                  if (nx) x = coordinate;
                  if (nz) z = coordinate;
                  // A rectangular corner can satisfy two perpendicular hard edges.
                  if (secondaryEdge) {
                    const corner = fitEdgeCoordinate([x, z], box.poly, region, secondaryEdge);
                    if (nx) z = corner;
                    else x = corner;
                  }
                }
                if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
                x = roundCandidate(x);
                z = roundCandidate(z);
                if (autoHeading && viewTarget) {
                  const yaw = yawAt(x, z, pathHeading);
                  if (yaw !== ry) {
                    ry = yaw;
                    orientFootprint(box, asset, ry, fx, fz);
                  }
                }
                let matches = true;
                for (let j = 0; j < fixedTransforms.length && matches; j++) {
                  const [position, r] = fixedTransforms[j];
                  matches = !(Math.abs(position[0] - x) > EPS || Math.abs(position[1] - py) > EPS || Math.abs(position[2] - z) > EPS ||
                    (r && (Math.abs(r[0] - rx) > EPS || Math.abs(r[1] - ry) > EPS || Math.abs(r[2] - rz) > EPS)));
                }
                if (!matches) continue;
                let body = candidate;
                if (rx || rz) body = geometry(id, kind, asset, toMatrix({ p: [x, py, z], r: [rx, ry, rz] }));
                else {
                  if (outsideObb(box, x, z, region)) continue;
                  positionFootprint(body, box, asset, x, py, z);
                }
                const area = onArea(body, on);
                if (area === -Infinity || !inRegion(body, region, requiredZones) || !atEdges(body, edges, region) ||
                  !validNeighbors(body, region, occupied, intentional)) continue;
                if (nearFloor(body, region) && (!clearOfReservations(body, reservations, id) ||
                  !clearOfReservations(body, addedReservations, id))) continue;
                if (box && scoreHeading) body.yaw = Math.atan2(box.fx + x - x, box.fz + z - z) / rad;
                let relationScore = 0;
                for (let j = 0; j < relations.length; j++) {
                  const relation = relations[j];
                  relationScore += scoreRelation(relation[0], relation[1], relation[2], body, relation[3], same, region);
                }
                const heading = body.yaw * rad;
                const score = relationScore +
                  (edgeSide ? 0.1 * (1 + (Math.sin(heading) * edgeSide[0] + Math.cos(heading) * edgeSide[1])) : 0) +
                  0.001 * distance(body.center, region.center) + random() * 1e-6;
                if (score < localScore) {
                  localScore = score;
                  anchor = [x, py, z];
                }
                const wins = !best || area > best.area || (area === best.area && score < best.score);
                const previous = offset === undefined ? undefined : groupBest.get(asset.variantGroup);
                const winsGroup = offset !== undefined && (!previous || area > previous.area || (area === previous.area &&
                  (rank < previous.rank || (rank === previous.rank && score < previous.score))));
                if (wins || winsGroup) {
                  const choice = { asset, area, score, rank, p: [x, py, z], r: [rx, ry, rz], slot };
                  if (wins) best = choice;
                  if (winsGroup) groupBest.set(asset.variantGroup, choice);
                }
              }
            }
          }
          const y = region.floorY;
          if (along) {
            for (const { key, points } of alongCandidates(along[3], along[2] ?? {}, usedSlots, y, surfaces, fixed[0]?.[1])) {
              sample(points, null, false, key);
              if (anchor || evaluated === limit) break;
            }
          } else if (fixed.length) sample([fixed[0][1]]);
          else if (surfaces) sample(supportCandidates(surfaces, bounds), edgeSide);
          else {
            if (sampleSide) sample(edgeCandidates(bounds, y, sampleSide), sampleSide);
            if (!edgeSide && guides.length) sample(ringCandidates(guides, y));
          }

          // Position relations are soft except for fixed positions, support and hard edges.
          if (!along && !fixed.length && !surfaces && !edgeSide && !anchor) {
            sample(floorCandidates(bounds, y), null, true);
            sample(floorCandidates(bounds, y, true, anchor), null, true);
          }
        }
        if (!best) {
          const why = missing ? `依赖未摆放: ${missing[1]}`
            : !options.length ? '目录中没有匹配零件'
              : view && !viewTarget ? 'facing_view 缺少可用的相机位置'
              : blocked ? '无法保留 0.6m 通道' : '无满足硬约束与净空的候选';
          report.dropped.push({ ref: item.ref, why });
          continue;
        }
        const groupName = best.asset.variantGroup;
        if (groupBest.has(groupName)) {
          best = groupBest.get(groupName);
          const group = variants.get(groupName);
          offsets.set(groupName, (group.indexOf(best.asset) + 1) % group.length);
        }
        for (const target of intentional) adjacent.add(pairKey(id, target));
        reservations.push(...addedReservations);
        const params = generated ? { ...item.params, seed: item.params?.seed ?? digest(id).readUInt32LE() % 9999 + 1 }
          : { asset: best.asset.id };
        const node = { id, kind, name: item.ref, parent: group, params, transform: { p: best.p, r: best.r, s: [1, 1, 1] } };
        const body = nodeGeometry(node, best.asset, toMatrix(best));
        const scatter = item.rel.find(([verb]) => verb === 'scatter_in');
        if (scatter && same.some((other) => distance(body.center, other.center) < (scatter[1]?.minGap ?? 0) - EPS)) {
          report.relaxed.push({ ref: item.ref, relation: 'scatter_in', why: '可行域无法达到期望间距' });
        }
        same.push(body);
        if (best.slot) usedSlots.add(best.slot);
        occupied.add(body);
        ops.push({ op: 'add', node });
        report.placed++;
      }
    }
  }
  report.lint = lintOps(scene, ops, catalog, plan.region, { models, adjacent, reservations });
  if (Object.values(report.lint).some(Boolean)) throw new Error(`求解结果未通过 lint: ${JSON.stringify(report.lint)}`);
  if (plan[drapePlan]) report.postDrapeLint = plan[drapePlan](ops, catalog, { models, adjacent, reservations });
  return { ops, report };
}
