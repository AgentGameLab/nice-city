// 阴影按需重画调度器：决定每一帧哪张阴影图要重画，其余沿用上一帧的阴影图。
//
// 引擎机制（three r186 ShadowNode.updateBefore）：shadow.needsUpdate || shadow.autoUpdate 为真才重画，
// 画完把 needsUpdate 置回 false；没重画时 shadow.matrix 也不更新，采样与旧阴影图自洽。
// 所以这里把所有受管阴影的 autoUpdate 关掉，只在需要的那一帧置 needsUpdate。
//
// 失效来源（任何一项都会让罩得住它的阴影图变脏）：
//   content         投影物变了：每帧扫一遍可见且 castShadow 的物体，和上一帧签名比较
//                   （世界矩阵、几何体与 position 版本、材质与版本、实例数与 instanceMatrix 版本）。
//                   这是「未识别的变更一律标脏」的兜底，不依赖各改场景调用点加钩子。
//   deforming       蒙皮或 morph 网格，签名看不出顶点变化，可见即每帧脏。
//   vertexAnimated  材质带 positionNode / castShadowPositionNode（风里摆动的植被等），可见即每帧脏。
//   camera          级联占位灯被引擎按主相机挪了位置（按纹素取整，相机不动就不变）；单张太阳阴影图跟随焦点移动。
//   coverage        推迟重画的级联旧阴影图已罩不住当前这一段视锥，当帧必须画。
//   sun             太阳方向累计转过的角度让影子在这一级图上移动超过约 1 个纹素。
//   lights          灯的位置、照射距离、阴影相机投影、阴影贴图尺寸变了。
//   unseen          调度器没见过（或刚重新出现）的阴影对象。
//   explicit        invalidate() / forceAll()。
//
// 分频（A梦 批准的唯一观感让步）：离相机 65 米以外的动态物影子最多滞后 4 帧，中段最多 2 帧，近处不滞后。
// 只用于「动态物引起的失效」和「相机移动」；编辑、画质、显式请求、太阳、灯变化当帧全部画完。
//
// 本模块不依赖 three：只读对象上的 matrixWorld.elements 等字段，便于 node:test 用假对象测试。

export const NEAR_M = 20;
export const FAR_M = 65;
// 太阳阈值：方向转过 Δθ 时，影子在阴影图上相对受影面的位移约为「投影物到受影点沿光线的长度 L × Δθ」。
// 取 L = 40 米作保守估计（20 米高的楼在 30° 太阳高度角下，楼顶到地面影子沿光线约 40 米）。
// 位移不超过这一级阴影图的 1 个纹素（世界尺寸 = 阴影相机宽度 / 贴图边长）就不重画：Δθ ≤ 纹素 / L。
export const SUN_CASTER_SPAN_M = 40;
// 连续几帧内都在变的物体算「动态物」（可分频）；静止后第一次变化算一次性事件（当帧画）。
export const DYNAMIC_WINDOW_FRAMES = 4;
// 风摆顶点动画的包围球外扩（米）。
export const VERTEX_SWAY_MARGIN_M = 2;

const REASONS = ['unseen', 'explicit', 'content', 'deforming', 'vertexAnimated', 'camera', 'coverage', 'sun', 'lights'];
const KIND_RIGID = 0, KIND_DEFORMING = 1, KIND_VERTEX = 2;
const KIND_NAMES = ['rigid', 'deforming', 'vertexAnimated'];
const SIG = 22;

export function cascadePeriod(startMeters) {
  if (startMeters >= FAR_M) return 4;
  if (startMeters >= NEAR_M) return 2;
  return 1;
}
export function lightPeriod(distanceMeters) {
  if (distanceMeters > FAR_M) return 4;
  if (distanceMeters >= NEAR_M) return 2;
  return 1;
}
// 同一帧号上错开：周期 2 的取奇偶，周期 4 的取余 2（与周期 2 的奇数相位不撞）。
export function dueThisFrame(frame, period, phase) {
  return period <= 1 || frame % period === phase % period;
}
export function sunAngleThreshold(texelWorld) {
  return texelWorld / SUN_CASTER_SPAN_M;
}

// 4×4 列主序矩阵作用于点
function xform(e, x, y, z, out) {
  out[0] = e[0] * x + e[4] * y + e[8] * z + e[12];
  out[1] = e[1] * x + e[5] * y + e[9] * z + e[13];
  out[2] = e[2] * x + e[6] * y + e[10] * z + e[14];
  return out;
}
function maxScale(e) {
  const sx = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
  const sy = e[4] * e[4] + e[5] * e[5] + e[6] * e[6];
  const sz = e[8] * e[8] + e[9] * e[9] + e[10] * e[10];
  return Math.sqrt(Math.max(sx, sy, sz));
}
function materialKey(m) {
  if (!m) return 0;
  return m.id * 131 + m.version * 7 + (m.side ?? 0) * 3 + (m.shadowSide ?? 3) * 17 + (m.alphaTest || 0) * 1009
    + (m.visible === false ? 1 : 0) + (m.alphaMap ? m.alphaMap.version * 53 + 11 : 0);
}
function isVertexAnimated(m) {
  return !!m && !!(m.positionNode || m.castShadowPositionNode);
}

export function createShadowScheduler({ scene, camera, getCsm = () => null, getSun = () => null, sunExternal = () => false, now = () => performance.now(), mode = 'ondemand' } = {}) {
  let currentMode = mode === 'always' ? 'always' : 'ondemand';
  let frame = 0;
  let held = false;
  let urgent = false;
  let forceReason = null;
  const skip = new Set();

  // ---- 投影物签名（类型化数组，按槽位复用，稳态不分配） ----
  let cap = 0;
  let sig = new Float64Array(0);
  let sph = new Float64Array(0); // 当前世界包围球 cx,cy,cz,r
  let seenGen = new Int32Array(0);
  let lastChange = new Int32Array(0);
  let kinds = new Uint8Array(0);
  const objs = [], geoms = [], posAttrs = [], mats = [], instAttrs = [], instCopies = [];
  const slotOf = new Map();
  const free = [];
  function grow() {
    const n = Math.max(64, cap * 2);
    const s2 = new Float64Array(n * SIG); s2.set(sig); sig = s2;
    const p2 = new Float64Array(n * 4); p2.set(sph); sph = p2;
    const g2 = new Int32Array(n); g2.set(seenGen); seenGen = g2;
    const l2 = new Int32Array(n).fill(-1000); l2.set(lastChange); lastChange = l2;
    const k2 = new Uint8Array(n); k2.set(kinds); kinds = k2;
    for (let i = cap; i < n; i++) free.push(n - 1 - (i - cap));
    cap = n;
  }

  // ---- 阴影目标 ----
  const states = new Map(); // shadow -> state
  const targets = [];
  let gen = 0;
  const tmp = [0, 0, 0];
  const tmp2 = [0, 0, 0];

  function stateFor(shadow, light, kind, index) {
    let st = states.get(shadow);
    if (!st) {
      st = { shadow, light, kind, index, gen: 0, drawn: false, requested: false,
        imm: true, immReason: 'unseen', defer: false, deferReason: null,
        period: 1, phase: 0, lastDrawFrame: -1, lastReason: null, draws: 0,
        viewInv: new Float64Array(16), box: new Float64Array(6), proj: new Float64Array(16),
        lightPos: new Float64Array(3), targetPos: new Float64Array(3), sunDir: new Float64Array(3), range: 0, mapW: 0, mapH: 0,
        decidedFrame: -1, invalidatedBy: [0, 0, 0] };
      states.set(shadow, st);
    }
    st.light = light; st.kind = kind; st.index = index; st.gen = gen;
    return st;
  }

  function lightRange(light) {
    return light.distance || light.shadow?.camera?.far || 0;
  }

  // 球是否落在上次画这张图时的覆盖范围内（新旧位置都要测：旧影子也要擦掉）
  function sphereHits(st, cx, cy, cz, r) {
    if (!st.drawn) return true;
    if (st.kind === 'point' || st.kind === 'spot') {
      const dx = cx - st.lightPos[0], dy = cy - st.lightPos[1], dz = cz - st.lightPos[2];
      const R = st.range + r;
      return dx * dx + dy * dy + dz * dz <= R * R;
    }
    const p = xform(st.viewInv, cx, cy, cz, tmp);
    const b = st.box; // left,right,bottom,top,near,far
    return p[0] >= b[0] - r && p[0] <= b[1] + r && p[1] >= b[2] - r && p[1] <= b[3] + r && -p[2] >= b[4] - r && -p[2] <= b[5] + r;
  }

  function touch(cx, cy, cz, r, kind, isUrgent) {
    for (let t = 0; t < targets.length; t++) {
      const st = targets[t];
      if (r < 0 || sphereHits(st, cx, cy, cz, r)) {
        st.invalidatedBy[kind]++;
        const reason = kind === KIND_RIGID ? 'content' : KIND_NAMES[kind];
        if (isUrgent) { if (!st.imm) { st.imm = true; st.immReason = reason; } }
        else if (!st.defer) { st.defer = true; st.deferReason = reason; }
      }
    }
  }

  // ---- 扫描 ----
  let scanCasters = 0;
  const dynCount = [0, 0, 0];
  const casterList = [];
  const gather = o => {
    if (o.isLight) { if (o.castShadow && o.shadow) collectLight(o); }
    else if (o.castShadow && (o.isMesh || o.isLine || o.isPoints || o.isSprite)) casterList.push(o);
  };
  const gatherLights = o => { if (o.isLight && o.castShadow && o.shadow) collectLight(o); };
  const visit = o => {
    scanCasters++;
    let slot = slotOf.get(o);
    let fresh = false;
    if (slot === undefined) {
      if (!free.length) grow();
      slot = free.pop();
      slotOf.set(o, slot);
      objs[slot] = o;
      fresh = true;
    }
    seenGen[slot] = gen;
    const m = o.material;
    let kind = KIND_RIGID, matKey = 0;
    if (Array.isArray(m)) {
      for (let i = 0; i < m.length; i++) { matKey += materialKey(m[i]) * (i + 1); if (isVertexAnimated(m[i])) kind = KIND_VERTEX; }
    } else {
      matKey = materialKey(m);
      if (isVertexAnimated(m)) kind = KIND_VERTEX;
    }
    const g = o.geometry;
    if (o.isSkinnedMesh || (o.morphTargetInfluences && g?.morphAttributes?.position)) kind = KIND_DEFORMING;
    const pos = g?.attributes?.position;
    const inst = o.isInstancedMesh ? o.instanceMatrix : null;
    const e = o.matrixWorld.elements;
    const base = slot * SIG;
    // 运动类变化（世界矩阵、实例矩阵内容、顶点版本）：连续在变算动态物；结构类变化（换几何、换材质、改实例数等）：一次性事件
    let matrixChanged = fresh, otherChanged = fresh, instChanged = false;
    if (!fresh) {
      for (let i = 0; i < 16; i++) if (sig[base + i] !== e[i]) { matrixChanged = true; break; }
      if (sig[base + 16] !== (pos ? pos.version : -1)) matrixChanged = true;
      if (geoms[slot] !== g || posAttrs[slot] !== pos || mats[slot] !== m || instAttrs[slot] !== inst
        || sig[base + 17] !== matKey || sig[base + 19] !== (o.isInstancedMesh ? o.count : -1)
        || sig[base + 20] !== (g?.index ? g.index.version : -1) || kinds[slot] !== kind) otherChanged = true;
    }
    if (inst && (fresh || otherChanged || sig[base + 18] !== inst.version)) {
      // instanceMatrix.needsUpdate 每帧都置的物体（例如停着的车轮）版本号一直涨但内容没变：比内容，不比版本
      const n = Math.min(inst.array.length, (o.count ?? inst.count) * 16);
      let copy = instCopies[slot];
      if (!copy || copy.length !== n) { copy = instCopies[slot] = new Float32Array(n); instChanged = true; }
      else for (let i = 0; i < n; i++) if (copy[i] !== inst.array[i]) { instChanged = true; break; }
      if (instChanged) copy.set(inst.array.subarray(0, n));
      sig[base + 18] = inst.version;
      if (instChanged && !fresh) matrixChanged = true;
    }
    if (matrixChanged || otherChanged) {
      for (let i = 0; i < 16; i++) sig[base + i] = e[i];
      sig[base + 16] = pos ? pos.version : -1;
      sig[base + 17] = matKey;
      sig[base + 19] = o.isInstancedMesh ? o.count : -1;
      sig[base + 20] = g?.index ? g.index.version : -1;
      geoms[slot] = g; posAttrs[slot] = pos; mats[slot] = m; instAttrs[slot] = inst; kinds[slot] = kind;
      const s4 = slot * 4;
      const oldX = sph[s4], oldY = sph[s4 + 1], oldZ = sph[s4 + 2], oldR = sph[s4 + 3];
      // 新包围球
      let bs = null;
      if (o.isInstancedMesh) {
        if (!o.boundingSphere || instChanged || otherChanged) o.computeBoundingSphere?.();
        bs = o.boundingSphere;
      } else if (g) {
        if (!g.boundingSphere && g.computeBoundingSphere) g.computeBoundingSphere();
        bs = g.boundingSphere;
      }
      if (bs && Number.isFinite(bs.radius) && bs.radius >= 0) {
        xform(e, bs.center.x, bs.center.y, bs.center.z, tmp2);
        // InstancedMesh.boundingSphere 已含实例矩阵、仍在物体局部空间，和普通几何体一样乘世界矩阵
        let r = bs.radius * maxScale(e);
        if (kind === KIND_DEFORMING) r = r * 1.5 + 0.5;
        if (kind === KIND_VERTEX) r += VERTEX_SWAY_MARGIN_M;
        sph[s4] = tmp2[0]; sph[s4 + 1] = tmp2[1]; sph[s4 + 2] = tmp2[2]; sph[s4 + 3] = r;
      } else {
        sph[s4 + 3] = -1; // 拿不到包围球：全部失效
      }
      if (!skip.has('content')) {
        // 静止后的第一次变化、出现、几何或材质变化：一次性事件，当帧画；连续在动：动态物，可分频
        const dynamic = !otherChanged && frame - lastChange[slot] <= DYNAMIC_WINDOW_FRAMES;
        const isUrgent = urgent || !dynamic;
        if (!fresh && oldR !== 0) touch(oldX, oldY, oldZ, oldR, kind === KIND_RIGID ? KIND_RIGID : kind, isUrgent);
        touch(sph[s4], sph[s4 + 1], sph[s4 + 2], sph[s4 + 3], kind === KIND_RIGID ? KIND_RIGID : kind, isUrgent);
      }
      if (!fresh) lastChange[slot] = frame; // 出现不算运动：出现后紧接着的第一次变化仍按一次性事件处理
    }
    if (kind !== KIND_RIGID) {
      dynCount[kind]++;
      if (!skip.has('content')) { const s4 = slot * 4; touch(sph[s4], sph[s4 + 1], sph[s4 + 2], sph[s4 + 3], kind, urgent); }
    }
  };

  let csmSeen = null;
  const lightList = [];
  function collectLight(light) {
    const sun = getSun();
    if (light === sun) return; // 太阳另行处理（级联或单张图）
    lightList.push(light);
  }

  function buildTargets() {
    targets.length = 0;
    const csm = getCsm();
    const sun = getSun();
    if (csm && csm.lights && csm.lights.length && sun && sun.shadow?.shadowNode === csm) {
      wrapCsm(csm);
      for (let i = 0; i < csm.lights.length; i++) targets.push(stateFor(csm.lights[i].shadow, csm.lights[i], 'cascade', i));
    } else if (sun && sun.castShadow && sun.shadow && !sun.shadow.shadowNode && !sunExternal() && isVisibleChain(sun)) {
      targets.push(stateFor(sun.shadow, sun, 'sun', 0));
    }
    for (let i = 0; i < lightList.length; i++) {
      const l = lightList[i];
      targets.push(stateFor(l.shadow, l, l.isPointLight ? 'point' : l.isSpotLight ? 'spot' : 'directional', i));
    }
  }
  function isVisibleChain(o) {
    for (let p = o; p; p = p.parent) if (!p.visible) return false;
    return true;
  }

  // ---- 级联：包一层 csmNode.updateBefore，引擎摆完占位灯后逐级决定 ----
  const wrapped = new WeakSet();
  function wrapCsm(csm) {
    if (wrapped.has(csm)) return;
    wrapped.add(csm);
    csmSeen = csm;
    const original = csm.updateBefore;
    csm.updateBefore = function (...args) {
      const result = original.apply(this, args);
      if (currentMode === 'ondemand' && !held) decideCascades(this);
      return result;
    };
  }

  function sunDirection(light, out) {
    // 与引擎一致：方向 = target.position - light.position（局部坐标）
    let x = light.target.position.x - light.position.x, y = light.target.position.y - light.position.y, z = light.target.position.z - light.position.z;
    const l = Math.hypot(x, y, z) || 1;
    out[0] = x / l; out[1] = y / l; out[2] = z / l;
    return out;
  }
  const curDir = [0, 0, 0];

  function cascadeRange(csm, i) {
    const cam = csm.camera || camera;
    const near = cam.near, F = Math.min(csm.maxFar, cam.far);
    const c = csm._cascades?.[i];
    if (!c) return null;
    const last = i === csm.cascades - 1;
    let lo = c.x, hi = c.y;
    if (csm.fade) {
      if (i > 0) lo = c.x - 0.25 * c.x * c.x / 2;
      if (!last) hi = c.y + 0.25 * c.y * c.y / 2;
    }
    const m = x => near + x * (F - near);
    return { start: m(lo), end: m(hi), ratioLo: m(lo) / m(c.x), ratioHi: m(hi) / m(c.y) };
  }

  // 推迟重画是否安全：当前这一段视锥（含淡入淡出边）里，引擎此刻新画一张图能罩住的部分，旧图都罩得住。
  // 引擎自己只保证罩住不含淡入淡出边的分段视锥（阴影相机宽度 = 分段对角线 + 淡出余量），所以拿「新图范围 ∩ 需要的范围」
  // 和旧图比，而不是要求旧图罩住新图也罩不住的部分。旧图和新图朝向相同（太阳转动另有阈值），在旧图的光空间里比较。
  const box6 = new Float64Array(6);
  function covered(st, csm, i, lw) {
    if (!st.drawn) return false;
    const fr = csm.frustums?.[i];
    if (!fr) return false;
    const range = cascadeRange(csm, i);
    const cam = csm.camera || camera;
    const ce = cam.matrixWorld.elements;
    const b = st.box;
    box6[0] = box6[2] = box6[4] = Infinity; box6[1] = box6[3] = box6[5] = -Infinity;
    for (let k = 0; k < 8; k++) {
      const v = k < 4 ? fr.vertices.near[k] : fr.vertices.far[k - 4];
      const s = k < 4 ? (range ? Math.min(1, range.ratioLo) : 1) : (range ? Math.max(1, range.ratioHi) : 1);
      xform(ce, v.x * s, v.y * s, v.z * s, tmp);
      const p = xform(st.viewInv, tmp[0], tmp[1], tmp[2], tmp2);
      for (let a = 0; a < 3; a++) { if (p[a] < box6[a * 2]) box6[a * 2] = p[a]; if (p[a] > box6[a * 2 + 1]) box6[a * 2 + 1] = p[a]; }
    }
    // 新图（引擎刚摆好的占位灯位置 + 当前阴影相机范围）在旧光空间里的盒子
    const le = lw.matrixWorld.elements;
    const fc = xform(st.viewInv, le[12], le[13], le[14], tmp);
    const sc = lw.shadow.camera;
    const lo0 = Math.max(box6[0], fc[0] + sc.left), hi0 = Math.min(box6[1], fc[0] + sc.right);
    const lo1 = Math.max(box6[2], fc[1] + sc.bottom), hi1 = Math.min(box6[3], fc[1] + sc.top);
    const lo2 = Math.max(box6[4], fc[2] - sc.far), hi2 = Math.min(box6[5], fc[2] - sc.near);
    if (lo0 > hi0 || lo1 > hi1 || lo2 > hi2) return true; // 新图也罩不住任何需要的部分
    const eps = 1e-4;
    return lo0 >= b[0] - eps && hi0 <= b[1] + eps && lo1 >= b[2] - eps && hi1 <= b[3] + eps && lo2 >= -b[5] - eps && hi2 <= -b[4] + eps;
  }

  function decideCascades(csm) {
    if (!csm.lights?.length) return;
    const sun = csm.light;
    sunDirection(sun, curDir);
    for (let i = 0; i < csm.lights.length; i++) {
      const lw = csm.lights[i];
      const st = states.get(lw.shadow) || stateFor(lw.shadow, lw, 'cascade', i);
      lw.shadow.autoUpdate = false;
      if (st.decidedFrame === frame) continue;
      st.decidedFrame = frame;
      const range = cascadeRange(csm, i);
      st.period = i === 0 ? 1 : cascadePeriod(range ? range.start : 0);
      st.phase = st.period === 2 ? (i % 2) : st.period === 4 ? 2 : 0;
      st.startM = range ? range.start : null;
      let imm = st.imm, immReason = st.immReason;
      if (!st.drawn || mapReplaced(st)) { if (!imm) { imm = true; immReason = 'unseen'; } }
      else if (!imm && !skip.has('lights') && (lw.shadow.mapSize.width !== st.mapW || lw.shadow.mapSize.height !== st.mapH || projChanged(lw.shadow.camera, st))) { imm = true; immReason = 'lights'; }
      if (!imm && st.drawn && !skip.has('sun')) {
        const dot = curDir[0] * st.sunDir[0] + curDir[1] * st.sunDir[1] + curDir[2] * st.sunDir[2];
        const angle = Math.acos(Math.min(1, Math.max(-1, dot)));
        const cam = lw.shadow.camera;
        const texel = (cam.right - cam.left) / lw.shadow.mapSize.width;
        if (angle > sunAngleThreshold(texel)) { imm = true; immReason = 'sun'; }
      }
      let defer = st.defer, deferReason = st.deferReason;
      if (st.drawn && !skip.has('camera')) {
        const e = lw.matrixWorld.elements;
        if (e[12] !== st.lightPos[0] || e[13] !== st.lightPos[1] || e[14] !== st.lightPos[2]) {
          if (!defer) { defer = true; deferReason = 'camera'; }
        }
      }
      let draw = false, reason = null;
      if (imm) { draw = true; reason = immReason; }
      else if (defer) {
        if (st.period <= 1) { draw = true; reason = deferReason; }
        else if (!skip.has('camera') && !covered(st, csm, i, lw)) { draw = true; reason = 'coverage'; }
        else if (dueThisFrame(frame, st.period, st.phase)) { draw = true; reason = deferReason; }
      }
      if (draw) { lw.shadow.needsUpdate = true; st.requested = true; st.pendingReason = reason; }
      else if (defer) { st.defer = true; st.deferReason = deferReason; }
    }
  }

  function projChanged(cam, st) {
    const e = cam.projectionMatrix.elements;
    for (let i = 0; i < 16; i++) if (e[i] !== st.proj[i]) return true;
    return false;
  }

  function decideOther(st) {
    const shadow = st.shadow, light = st.light;
    shadow.autoUpdate = false;
    let imm = st.imm, immReason = st.immReason;
    let defer = st.defer, deferReason = st.deferReason;
    const e = light.matrixWorld.elements;
    if (!st.drawn || mapReplaced(st)) { if (!imm) { imm = true; immReason = 'unseen'; } }
    else if (!imm && st.kind === 'sun') {
      // 单张太阳阴影图（无级联的档位）：跟随焦点移动或太阳转动都会挪阴影相机，没有分频与阈值，变了就画（同改前）
      const t = light.target?.matrixWorld?.elements;
      const moved = e[12] !== st.lightPos[0] || e[13] !== st.lightPos[1] || e[14] !== st.lightPos[2]
        || (t && (t[12] !== st.targetPos[0] || t[13] !== st.targetPos[1] || t[14] !== st.targetPos[2]));
      if (moved && !skip.has('camera')) { imm = true; immReason = 'camera'; }
      else if (!skip.has('lights') && (shadow.mapSize.width !== st.mapW || shadow.mapSize.height !== st.mapH || projChanged(shadow.camera, st))) { imm = true; immReason = 'lights'; }
    } else if (!imm && !skip.has('lights')) {
      if (e[12] !== st.lightPos[0] || e[13] !== st.lightPos[1] || e[14] !== st.lightPos[2] || lightRange(light) !== st.range
        || shadow.mapSize.width !== st.mapW || shadow.mapSize.height !== st.mapH || (st.kind !== 'point' && projChanged(shadow.camera, st))) {
        imm = true; immReason = 'lights';
      }
    }
    if (st.kind === 'point' || st.kind === 'spot') {
      const cp = camera.matrixWorld.elements;
      const d = Math.hypot(e[12] - cp[12], e[13] - cp[13], e[14] - cp[14]);
      st.period = lightPeriod(d);
      st.phase = st.period === 2 ? (st.index % 2) : st.period === 4 ? (st.index % 2 ? 3 : 1) : 0;
      st.distM = d;
    } else { st.period = 1; st.phase = 0; }
    let draw = false, reason = null;
    if (imm) { draw = true; reason = immReason; }
    else if (defer && dueThisFrame(frame, st.period, st.phase)) { draw = true; reason = deferReason; }
    if (draw) { shadow.needsUpdate = true; st.requested = true; st.pendingReason = reason; }
    st.decidedFrame = frame;
  }

  // ---- 统计 ----
  const reasonCounts = Object.fromEntries(REASONS.map(r => [r, 0]));
  const scanMs = new Float64Array(240);
  let scanIdx = 0, scanN = 0;
  const last = { frame: 0, maps: 0, passes: 0, reasons: {}, mode: currentMode };
  const history = { maps: new Uint16Array(240), passes: new Uint16Array(240), idx: 0, n: 0 };

  function beforeRender() {
    frame++;
    gen++;
    lightList.length = 0;
    if (currentMode === 'always' || held) {
      // 每帧全画：恢复引擎默认 autoUpdate（即改前行为），不扫描。
      scene.traverseVisible(gatherLights);
      buildTargets();
      for (const st of targets) st.shadow.autoUpdate = true;
      const sun = getSun();
      if (sun?.shadow && !sunExternal()) sun.shadow.autoUpdate = true;
      prune();
      return;
    }
    const t0 = now();
    scanCasters = 0; dynCount[0] = dynCount[1] = dynCount[2] = 0;
    // 一次遍历收集灯和投影物；先建好这一帧的目标（阴影图），再逐个比签名，因为失效要知道去哪些图里测
    casterList.length = 0;
    scene.traverseVisible(gather);
    buildTargets();
    for (const st of targets) {
      if (forceReason) { st.imm = true; st.immReason = forceReason; }
      st.invalidatedBy[0] = st.invalidatedBy[1] = st.invalidatedBy[2] = 0;
    }
    for (let i = 0; i < casterList.length; i++) visit(casterList[i]);
    casterList.length = 0;
    // 消失的投影物：用旧包围球失效
    for (const [o, slot] of slotOf) {
      if (seenGen[slot] === gen) continue;
      const s4 = slot * 4;
      if (!skip.has('content')) touch(sph[s4], sph[s4 + 1], sph[s4 + 2], sph[s4 + 3], KIND_RIGID, true);
      slotOf.delete(o);
      objs[slot] = geoms[slot] = posAttrs[slot] = mats[slot] = instAttrs[slot] = instCopies[slot] = null;
      sph[s4 + 3] = 0; lastChange[slot] = -1000;
      free.push(slot);
    }
    for (const st of targets) if (st.kind !== 'cascade') decideOther(st);
    prune();
    forceReason = null;
    urgent = false;
    const dt = now() - t0;
    scanMs[scanIdx] = dt; scanIdx = (scanIdx + 1) % scanMs.length; if (scanN < scanMs.length) scanN++;
  }

  function prune() {
    // 本帧没被当成目标的阴影（灯熄灭、换了一套级联）：忘掉，下次出现按没见过处理
    for (const [shadow, st] of states) if (st.gen !== gen) states.delete(shadow);
  }

  // 引擎重建阴影节点（例如阴影类型变了）会换一张空的阴影贴图：贴图对象变了就按没见过处理，不让空图一直留着。
  function mapReplaced(st) {
    return (st.shadow.map ?? null) !== st.map;
  }

  function snapshot(st) {
    const shadow = st.shadow, cam = shadow.camera, light = st.light;
    st.drawn = true;
    st.map = shadow.map ?? null;
    st.viewInv.set(cam.matrixWorldInverse.elements);
    st.box[0] = cam.left ?? 0; st.box[1] = cam.right ?? 0; st.box[2] = cam.bottom ?? 0; st.box[3] = cam.top ?? 0;
    st.box[4] = cam.near ?? 0; st.box[5] = cam.far ?? 0;
    st.proj.set(cam.projectionMatrix.elements);
    st.mapW = shadow.mapSize.width; st.mapH = shadow.mapSize.height;
    const e = light.matrixWorld.elements;
    st.lightPos[0] = e[12]; st.lightPos[1] = e[13]; st.lightPos[2] = e[14];
    const t = light.target?.matrixWorld?.elements;
    if (t) { st.targetPos[0] = t[12]; st.targetPos[1] = t[13]; st.targetPos[2] = t[14]; }
    st.range = lightRange(light);
    const sun = st.kind === 'cascade' ? getCsm()?.light : st.kind === 'sun' ? light : null;
    if (sun) sunDirection(sun, st.sunDir);
  }

  function afterRender() {
    let maps = 0, passes = 0;
    const reasons = last.reasons;
    for (const k in reasons) delete reasons[k];
    if (currentMode === 'always' || held) {
      for (const st of targets) {
        maps++; passes += st.kind === 'point' ? 6 : 1;
        st.draws++; st.lastDrawFrame = frame; st.lastReason = 'always';
        st.drawn = false; // 恢复按需时重新当作没见过（快照在 always 下不维护）
      }
      reasons.always = maps;
    } else {
      for (const st of targets) {
        if (!st.requested) continue;
        if (st.shadow.needsUpdate) continue; // 本帧节点没跑（例如同一帧号的额外出图），下帧再试
        st.requested = false;
        snapshot(st);
        maps++; passes += st.kind === 'point' ? 6 : 1;
        const reason = st.pendingReason || 'explicit';
        reasons[reason] = (reasons[reason] || 0) + 1;
        reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
        st.draws++; st.lastDrawFrame = frame; st.lastReason = reason;
        st.imm = false; st.defer = false; st.deferReason = null; st.immReason = null;
      }
    }
    last.frame = frame; last.maps = maps; last.passes = passes; last.mode = held ? 'held' : currentMode;
    history.maps[history.idx] = maps; history.passes[history.idx] = passes;
    history.idx = (history.idx + 1) % history.maps.length; if (history.n < history.maps.length) history.n++;
  }

  function markAll(reason) {
    forceReason = reason;
    for (const st of states.values()) { st.imm = true; st.immReason = reason; st.shadow.needsUpdate = true; st.requested = true; st.pendingReason = reason; }
    const sun = getSun();
    if (sun?.shadow) sun.shadow.needsUpdate = true;
  }

  function median(arr, n) {
    if (!n) return null;
    const s = Array.from(arr.subarray(0, n)).sort((a, b) => a - b);
    return s[Math.floor(n / 2)];
  }

  return {
    beforeRender,
    afterRender,
    // 显式请求（编辑、热重载、画质切换等一次性事件）：当帧全部画完
    invalidate() { markAll('explicit'); },
    // 拍照与固定机位出图：保证这一帧所有阴影都是新的
    forceAll() { markAll('explicit'); },
    // 本帧的内容变化按一次性事件处理（拖拽手柄等编辑操作）
    markUrgent() { urgent = true; },
    // 联系表等暂停主循环、直接调 pipeline.render 的路径：期间回到每帧全画
    hold(flag) {
      held = !!flag;
      for (const st of states.values()) st.shadow.autoUpdate = held || currentMode === 'always';
      if (!held) markAll('explicit');
    },
    setMode(next) {
      if (next !== 'always' && next !== 'ondemand') throw new RangeError('shadows mode must be always or ondemand');
      currentMode = next;
      for (const st of states.values()) st.shadow.autoUpdate = next === 'always';
      if (next === 'ondemand') { for (const st of states.values()) st.drawn = false; markAll('explicit'); }
      return currentMode;
    },
    getMode() { return currentMode; },
    setDebug({ skip: s = null } = {}) {
      skip.clear();
      for (const k of [].concat(s || [])) {
        if (!['content', 'camera', 'sun', 'lights'].includes(k)) throw new RangeError('unknown skip ' + k);
        skip.add(k);
      }
      return [...skip];
    },
    last,
    stats() {
      const csm = getCsm();
      const maps = [];
      for (const st of states.values()) {
        maps.push({ kind: st.kind, index: st.index, name: st.light?.name || null, drawnLastFrame: st.lastDrawFrame === frame,
          lastReason: st.lastReason, draws: st.draws, period: st.period, startM: st.startM ?? null, distM: st.distM != null ? +st.distM.toFixed(1) : null,
          invalidatedBy: { rigid: st.invalidatedBy[0], deforming: st.invalidatedBy[1], vertexAnimated: st.invalidatedBy[2] } });
      }
      const dyn = { rigid: 0, deforming: dynCount[1], vertexAnimated: dynCount[2] };
      let movingRigid = 0;
      const samples = { rigid: [], deforming: [], vertexAnimated: [] };
      const label = o => { const parts = []; for (let p = o; p && parts.length < 3; p = p.parent) if (p.name) parts.push(p.name); return parts.join('<') || o.type; };
      for (const [o, slot] of slotOf) {
        const k = kinds[slot];
        const moving = k !== KIND_RIGID || (frame - lastChange[slot] <= DYNAMIC_WINDOW_FRAMES && lastChange[slot] > 0);
        if (!moving) continue;
        if (k === KIND_RIGID) movingRigid++;
        const list = samples[KIND_NAMES[k]];
        if (list.length < 12) list.push(label(o));
      }
      dyn.rigid = movingRigid;
      dyn.samples = samples;
      const recent = n => { const out = []; for (let i = 0; i < Math.min(n, history.n); i++) { const k = (history.idx - 1 - i + history.maps.length) % history.maps.length; out.push([history.maps[k], history.passes[k]]); } return out.reverse(); };
      return {
        mode: currentMode, held, frame, skip: [...skip],
        lastFrame: { maps: last.maps, passes: last.passes, reasons: { ...last.reasons } },
        maps, reasons: { ...reasonCounts },
        scan: { casters: scanCasters, medianMs: median(scanMs, scanN), samples: scanN },
        dynamic: dyn,
        cascades: csm?.lights?.length ? {
          count: csm.lights.length, maxFar: csm.maxFar, near: (csm.camera || camera).near, far: Math.min(csm.maxFar, (csm.camera || camera).far), fade: !!csm.fade,
          breaks: csm.breaks?.slice?.() ?? null,
          rangesM: csm.lights.map((_, i) => { const r = cascadeRange(csm, i); return r ? [+r.start.toFixed(2), +r.end.toFixed(2)] : null; }),
        } : null,
        recent: recent(60),
      };
    },
    _debugState: () => ({ states, targets, slotOf }),
  };
}
