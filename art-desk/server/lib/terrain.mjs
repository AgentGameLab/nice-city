// 地形贴地：求解器只会在平地（floorY）上摆，这一层在求解前后把它接到开放世界地形上。
//  - pad（默认）：在许愿区域压出一块地基（区域内高度中位数，填挖平衡，低于水面就垫到水面上），
//    地基作为 terrain 的 params.pads 一条 set op 写进场景（可撤销），求解器照常在地基上摆。
//  - drape：不压地，求解完逐件落到地表（野外零散物件：帐篷、篝火、路牌）。
// 高度与页面用同一份 heightField（src/objects/terrain.js），服务端算的就是画面上的地。
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { desk } from './common.mjs';
import { drapePlan, lintOps } from './solver.mjs';

const DRAPE_DEPTH = 0.03;

let terrainModule = null;
const fields = new Map(); // JSON(params) -> field
async function fieldOf(node) {
  terrainModule ??= await import(pathToFileURL(path.join(desk, 'src', 'objects', 'terrain.js')).href);
  const key = JSON.stringify(node.params ?? {});
  if (!fields.has(key)) {
    if (fields.size > 8) fields.clear();
    fields.set(key, terrainModule.heightField(node.params ?? {}));
  }
  return fields.get(key);
}

const identity = (t = {}) => (t.r ?? [0, 0, 0]).every((v) => Math.abs(v) < 1e-9) && (t.s ?? [1, 1, 1]).every((v) => Math.abs(v - 1) < 1e-9);

/** 场景里覆盖 (x, z) 的地形节点及其高度场；没有返回 null。只支持未旋转、未缩放的顶层地形。 */
export async function terrainAt(scene, x, z) {
  for (const node of scene.nodes) {
    if (node.kind !== 'terrain' || node.parent) continue;
    if (!identity(node.transform)) throw new Error(`地形 ${node.id} 有旋转或缩放，贴地暂不支持`);
    const [ox, oy, oz] = node.transform?.p ?? [0, 0, 0];
    const field = await fieldOf(node);
    const lx = x - ox, lz = z - oz, half = field.size / 2;
    if (Math.abs(lx) > half || Math.abs(lz) > half) continue;
    return { node, field, origin: [ox, oy, oz], local: [lx, lz], y: oy + field.hAt(lx, lz) };
  }
  return null;
}

function slopeAt(field, lx, lz) {
  const e = field.step;
  return Math.hypot(field.hAt(lx + e, lz) - field.hAt(lx - e, lz), field.hAt(lx, lz + e) - field.hAt(lx, lz - e)) / (2 * e);
}

/** 一点的地表信息：高度、坡度、是否在水下、离水边多远（粗估） */
export async function groundInfo(scene, x, z) {
  const hit = await terrainAt(scene, x, z);
  if (!hit) return { terrain: null };
  const { field, local: [lx, lz], origin, node } = hit;
  const h = field.hAt(lx, lz);
  let shore = null;
  for (let r = 4; r <= 160 && shore === null; r += 4) {
    for (let a = 0; a < 16; a++) {
      const t = (a / 16) * Math.PI * 2;
      if ((field.hAt(lx + Math.sin(t) * r, lz + Math.cos(t) * r) < field.seaY) !== (h < field.seaY)) { shore = r; break; }
    }
  }
  return { terrain: node.id, y: round(origin[1] + h), slope: round(slopeAt(field, lx, lz)), underwater: h < field.seaY,
    waterY: round(origin[1] + field.seaY), shoreWithin: shore };
}

const round = (v) => Number(v.toFixed(3));
function footprintRadius(region) {
  if (region.shape === 'circle') return region.radius;
  const w = region.width ?? region.size?.[0], d = region.depth ?? region.size?.at(-1) ?? w;
  return Math.hypot(w, d) / 2;
}

function discSamples(field, lx, lz, r, minHeight = -Infinity) {
  const out = [];
  const step = Math.max(field.step / 2, r / 24);
  for (let dx = -r; dx <= r + 1e-9; dx += step) for (let dz = -r; dz <= r + 1e-9; dz += step) {
    if (dx * dx + dz * dz <= r * r) {
      const h = field.hAt(lx + dx, lz + dz);
      if (h < minHeight) return null;
      out.push(h);
    }
  }
  return out.sort((a, b) => a - b);
}

/** 找平坦的陆地：返回若干候选中心（世界坐标）、地基高度、填挖量，按「最少填挖」排序 */
export async function findFlat(scene, radius, { limit = 6, near = null } = {}) {
  const out = [];
  for (const node of scene.nodes) {
    if (node.kind !== 'terrain' || node.parent || !identity(node.transform)) continue;
    const field = await fieldOf(node);
    const [ox, oy, oz] = node.transform?.p ?? [0, 0, 0];
    const half = field.size / 2 - radius - 8, grid = Math.max(radius, 12);
    // With NaN samples the first sorted value need not be the minimum.
    const threshold = field.seaY + 0.3;
    const minHeight = field.heights.every(Number.isFinite) ? threshold : -Infinity;
    for (let lx = -half; lx <= half; lx += grid) for (let lz = -half; lz <= half; lz += grid) {
      if (field.onPad(lx, lz, radius)) continue;
      const hs = discSamples(field, lx, lz, radius, minHeight);
      if (!hs || hs[0] < threshold) continue;
      const mid = hs[hs.length >> 1];
      const cost = (hs.at(-1) - mid) + (mid - hs[0]);
      const pos = [ox + lx, oy + mid, oz + lz];
      const dist = near ? Math.hypot(pos[0] - near[0], pos[2] - near[2]) : 0;
      out.push({ center: pos.map(round), relief: round(cost), distance: near ? round(dist) : undefined, terrain: node.id });
    }
  }
  out.sort((a, b) => (a.relief + (a.distance ?? 0) * 0.05) - (b.relief + (b.distance ?? 0) * 0.05));
  return out.slice(0, limit);
}

// 坡面倾斜：地表法线贴合 70%、最多 20°，再叠原来的朝向（绕 Y）。返回 three.js XYZ 欧拉角（度）
const TILT_FOLLOW = 0.7, TILT_MAX = 20 * Math.PI / 180;
function qMul([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
}
export function tiltOnSlope(field, lx, lz, yawDeg) {
  const e = field.step;
  const gx = (field.hAt(lx + e, lz) - field.hAt(lx - e, lz)) / (2 * e), gz = (field.hAt(lx, lz + e) - field.hAt(lx, lz - e)) / (2 * e);
  const nx = -gx, ny = 1, nz = -gz, nl = Math.hypot(nx, ny, nz);
  const angle = Math.min(Math.acos(ny / nl) * TILT_FOLLOW, TILT_MAX);
  const ax = nz, az = -nx, al = Math.hypot(ax, az); // 轴 = up × n
  const tilt = al < 1e-9 ? [0, 0, 0, 1] : [ax / al * Math.sin(angle / 2), 0, az / al * Math.sin(angle / 2), Math.cos(angle / 2)];
  const yaw = yawDeg * Math.PI / 180;
  const [x, y, z, w] = qMul(tilt, [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)]);
  // 四元数 → XYZ 欧拉（与 three.js Euler.setFromQuaternion 'XYZ' 一致）
  const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - w * z), m13 = 2 * (x * z + w * y);
  const m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - w * x), m32 = 2 * (y * z + w * x), m33 = 1 - 2 * (x * x + y * y);
  const ey = Math.asin(Math.max(-1, Math.min(1, m13)));
  const [ex, ez] = Math.abs(m13) < 0.9999999 ? [Math.atan2(-m23, m33), Math.atan2(-m12, m11)] : [Math.atan2(m32, m22), 0];
  return [ex, ey, ez].map((v) => round(v * 180 / Math.PI));
}

const round2 = (v) => Math.round(v * 100) / 100;
function shiftPlanY(plan, dy) {
  if (!dy || Math.abs(dy) < 1e-6) return plan;
  const shiftRel = (rel) => {
    if (!Array.isArray(rel)) return rel;
    const [kind, arg, ...rest] = rel;
    if ((kind === 'at' || kind === 'facing_view') && Array.isArray(arg) && arg.length === 3) {
      return [kind, [arg[0], round2(arg[1] + dy), arg[2]], ...rest];
    }
    return rel;
  };
  const items = Array.isArray(plan.items)
    ? plan.items.map((item) => (Array.isArray(item?.rel) ? { ...item, rel: item.rel.map(shiftRel) } : item))
    : plan.items;
  const camera = plan.camera && typeof plan.camera === 'object' ? {
    ...plan.camera,
    ...(Array.isArray(plan.camera.pos) && plan.camera.pos.length === 3
      ? { pos: [plan.camera.pos[0], round2(plan.camera.pos[1] + dy), plan.camera.pos[2]] }
      : {}),
    ...(Array.isArray(plan.camera.target) && plan.camera.target.length === 3
      ? { target: [plan.camera.target[0], round2(plan.camera.target[1] + dy), plan.camera.target[2]] }
      : {}),
  } : plan.camera;
  return { ...plan, items, ...(camera !== undefined ? { camera } : {}) };
}

/**
 * 求解前：区域落在地形上就按模式改 plan（floorY）并给出前置 ops；求解后用 finish(ops) 贴地。
 * plan.region.terrain：'pad'（默认）| 'drape' | false（照旧，不碰地形）
 */
export async function prepareTerrainPlan(scene, plan) {
  const mode = plan?.region?.terrain ?? 'pad';
  const center = plan?.region?.center;
  const pass = { plan, preOps: [], finish: (ops) => ops, info: null };
  if (mode === false || !Array.isArray(center)) return pass;
  if (!['pad', 'drape'].includes(mode)) throw new Error("region.terrain 只能是 'pad' / 'drape' / false");
  const hit = await terrainAt(scene, center[0], center[2]);
  if (!hit) return pass;
  const { node, field, origin, local: [lx, lz] } = hit;
  const r = footprintRadius(plan.region);
  const hs = discSamples(field, lx, lz, r);
  const median = hs[hs.length >> 1];

  if (mode === 'pad') {
    const padY = round2(Math.max(median, field.seaY + 0.3));
    const blend = Math.min(30, Math.max(6, r * 0.8));
    const pad = [round(lx), round(lz), round(r + 0.5), round(blend), padY];
    const pads = [...(node.params?.pads ?? []), pad];
    const floorY = round2(origin[1] + padY);
    const prevFloorY = plan.region.floorY ?? center[1] ?? 0;
    const shifted = shiftPlanY(plan, floorY - prevFloorY);
    const next = { ...shifted, region: { ...shifted.region, center: [center[0], floorY, center[2]], floorY } };
    return {
      plan: next,
      preOps: [{ op: 'set', id: node.id, path: 'params.pads', value: pads }],
      finish: (ops) => ops,
      info: { mode, terrain: node.id, floorY: round(floorY), cut: round(hs.at(-1) - padY), fill: round(Math.max(0, padY - hs[0])), radius: pad[2], blend: pad[3] },
    };
  }

  // drape：先在 y=0 的虚拟平地上求解，再把每件挪到地表；叠放的（桌上的杯子）跟着它下面那件走
  const flat = { ...plan, region: { ...plan.region, center: [center[0], 0, center[2]], floorY: 0 } };
  const terrainHeight = (x, z) => origin[1] + field.hAt(x - origin[0], z - origin[2]);
  const lint = (ops, catalog, options) => lintOps(scene, ops, catalog, flat.region, {
    ...options, terrainHeight, terrainTolerance: DRAPE_DEPTH + 0.001,
  });
  const finished = new WeakSet();
  const finish = (ops) => {
    if (finished.has(ops)) return ops;
    const groupId = ops.find((o) => o.op === 'add' && o.node.kind === 'group' && !o.node.parent)?.node.id;
    const pieces = ops.filter((o) => o.op === 'add' && o.node.parent === groupId);
    const floorPieces = pieces.filter((o) => Math.abs(o.node.transform.p[1]) < 1e-3);
    const delta = new Map();
    for (const o of floorPieces) {
      const [x, , z] = o.node.transform.p;
      delta.set(o.node.id, terrainHeight(x, z) - DRAPE_DEPTH);
    }
    const supports = new Set(); // 上面叠了东西的落地件：保持水平，不让东西滑下来
    for (const o of pieces) {
      const [x, y, z] = o.node.transform.p;
      let d = delta.get(o.node.id);
      if (d === undefined) { // 叠放件：取水平最近的落地件的抬升量
        let best = Infinity, holder = null;
        for (const f of floorPieces) { const dist = Math.hypot(f.node.transform.p[0] - x, f.node.transform.p[2] - z); if (dist < best) { best = dist; d = delta.get(f.node.id); holder = f.node.id; } }
        if (holder) supports.add(holder);
        d ??= terrainHeight(x, z);
      }
      o.node.transform.p = [x, round(y + d), z];
    }
    for (const o of floorPieces) {
      if (supports.has(o.node.id)) continue;
      const [x, , z] = o.node.transform.p;
      o.node.transform.r = tiltOnSlope(field, x - origin[0], z - origin[2], o.node.transform.r?.[1] ?? 0);
    }
    finished.add(ops);
    return ops;
  };
  // Apply the same finish step when solvePlan has the catalog and relationship context.
  flat[drapePlan] = (ops, catalog, options) => lint(finish(ops), catalog, options);
  return { plan: flat, preOps: [], finish, lint, info: { mode, terrain: node.id, relief: round(hs.at(-1) - hs[0]) } };
}

/** (x, z) 周围 radius 内的最高点（世界坐标）：「这座山再高点」先找到山头再下笔刷 */
export async function findPeak(scene, x, z, radius = 60) {
  const hit = await terrainAt(scene, x, z);
  if (!hit) return { terrain: null };
  const { field, origin, local: [lx, lz], node } = hit;
  let best = { h: -Infinity, x: lx, z: lz };
  const step = Math.max(field.step, radius / 40);
  for (let dx = -radius; dx <= radius; dx += step) for (let dz = -radius; dz <= radius; dz += step) {
    if (dx * dx + dz * dz > radius * radius) continue;
    const h = field.hAt(lx + dx, lz + dz);
    if (h > best.h) best = { h, x: lx + dx, z: lz + dz };
  }
  return { terrain: node.id, peak: [round(origin[0] + best.x), round(origin[1] + best.h), round(origin[2] + best.z)],
    local: [round(best.x), round(best.z)], rise: round(best.h - field.hAt(lx, lz)) };
}
