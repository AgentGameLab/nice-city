// 开放世界地形：ProceduralTerrains（ZyFou，MIT）的 Classic Terrain 配方生成高度与气候群系，
// 渲染、TSL 地表/水体着色与植被散布是美术台自己的（遵循 CONTRACT.md §11 三档画质配置）。
// 重要：本文件顶层保持纯 JS（不 static import three），供服务端 server/lib/terrain.mjs 直接导入 heightField()。
import { createClassicTerrain, PRESETS, DEFAULTS, smoothstep } from '../../vendor/procedural-terrains/classic-terrain.js';

export const PARAMS = [
  { key: 'preset', label: '地貌', type: 'select', default: 'highlands', options: [
    ['highlands', '高地'], ['rolling', '缓丘'], ['alpine', '雪山'], ['archipelago', '群岛'],
    ['volcanic', '火山岛'], ['canyon', '峡谷'], ['dunes', '沙丘'],
  ] },
  { key: 'seed', label: '随机种子', type: 'number', min: 1, max: 9999, step: 1, default: 343 },
  { key: 'size', label: '边长（米）', type: 'number', min: 100, max: 2000, step: 10, default: 800 },
  { key: 'heightScale', label: '高差（米）', type: 'number', min: 10, max: 800, step: 5, default: 120 },
  { key: 'ridge', label: '山脊', type: 'number', min: 0, max: 1.5, step: 0.01, default: -1 },
  { key: 'smooth', label: '圆润度', type: 'number', min: 0, max: 1, step: 0.01, default: 0.5 },
  { key: 'warp', label: '扭曲', type: 'number', min: 0, max: 3, step: 0.01, default: -1 },
  { key: 'noiseScale', label: '地貌密度', type: 'number', min: 10, max: 120, step: 1, default: -1 },
  { key: 'tempBias', label: '冷 ↔ 热', type: 'number', min: -1, max: 1, step: 0.01, default: -2 },
  { key: 'moistBias', label: '干 ↔ 湿', type: 'number', min: -1, max: 1, step: 0.01, default: -2 },
  { key: 'falloff', label: '岛化边缘', type: 'number', min: 0, max: 1, step: 0.01, default: -1 },
  { key: 'sea', label: '水位', type: 'number', min: 0, max: 0.8, step: 0.005, default: 0.21 },
  { key: 'snowLine', label: '雪线', type: 'number', min: 0.05, max: 1.4, step: 0.01, default: 0.6 },
  { key: 'trees', label: '树木密度', type: 'number', min: 0, max: 12000, step: 100, default: 5000 },
  { key: 'rocks', label: '石头密度', type: 'number', min: 0, max: 4000, step: 50, default: 900 },
  { key: 'resolution', label: '网格精度', type: 'number', min: 64, max: 512, step: 32, default: 320 },
  { key: 'grass', label: '草地色', type: 'color', default: '#5f7f3c' },
  { key: 'forest', label: '林地色', type: 'color', default: '#3f6531' },
  { key: 'sand', label: '沙色', type: 'color', default: '#d6bf8a' },
  { key: 'rock', label: '岩石色', type: 'color', default: '#7d756b' },
  { key: 'canyonColor', label: '峡谷色', type: 'color', default: '#b0653f' },
  { key: 'snow', label: '雪色', type: 'color', default: '#f1f3f6' },
  { key: 'water', label: '水色', type: 'color', default: '#3d7fa3' },
  { key: 'leaf', label: '树叶色', type: 'color', default: '#4a8a3c' },
  // 地基：[x, z, 半径, 过渡宽, 高度, 可选铺装 surface('lawn'|'stone'|'wood'|'gravel'|'sand')]
  { key: 'pads', label: '地基', type: 'pads', hidden: true, default: [] },
  // 局部改地形：[模式, x, z, 半径, 量]。raise 抬高量米 / lower 压低量米 / flat 整平到量（高度米）
  { key: 'stamps', label: '地形笔刷', type: 'stamps', hidden: true, default: [] },
  // 河道：{ w: 河宽, d: 低于水面的深度, pts: [[x, z], …] }，河床挖到水面以下，水面自己漫进来
  { key: 'rivers', label: '河道', type: 'rivers', hidden: true, default: [] },
];

// 几何键：只有这些键变化才需要重算 heightField 与重建 205k 三角网格；
// 改草色/水色/雪线/树叶色等外观参数只走 update() 改 uniform，几何 uuid 保持不变（< 1 ms）！
const GEOM_KEYS = [
  'preset', 'seed', 'size', 'heightScale', 'ridge', 'smooth', 'warp', 'noiseScale',
  'tempBias', 'moistBias', 'falloff', 'sea', 'trees', 'rocks', 'resolution',
  'pads', 'stamps', 'rivers',
];

export function geomKey(params = {}) {
  const p = withDefaults(params);
  const out = {};
  for (const k of GEOM_KEYS) out[k] = p[k];
  return out;
}

export function withDefaults(p = {}) {
  const out = {};
  for (const d of PARAMS) out[d.key] = p[d.key] ?? structuredClone(d.default);
  return out;
}

// 负数＝跟随地貌预设（让「改成雪山」一个参数就够，手动拖哪个就覆盖哪个）
function recipe(p) {
  const pre = { ...DEFAULTS, ...(PRESETS[p.preset] || {}) };
  const pick = (k, unset) => (p[k] === undefined || p[k] <= unset ? pre[k] : p[k]);
  return {
    seed: p.seed | 0, size: p.size, octaves: 7,
    ridge: pick('ridge', -1), warp: pick('warp', -1), noiseScale: pick('noiseScale', -1),
    tempBias: pick('tempBias', -2), moistBias: pick('moistBias', -2), falloff: pick('falloff', -1),
    persistence: pre.persistence, lacunarity: pre.lacunarity, seaLevel01: p.sea, smoothing: p.smooth ?? 0.5,
  };
}

// 给检查器用：占位值换成当前地貌预设下的实际数
export function resolve(p) {
  const r = recipe(p);
  return { ...p, ridge: r.ridge, warp: r.warp, noiseScale: r.noiseScale, tempBias: r.tempBias, moistBias: r.moistBias, falloff: r.falloff };
}

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const SURFACE_CODE = Object.freeze({ auto: 0, lawn: 0, stone: 1, wood: 2, gravel: 3, sand: 4 });
function surfaceCodeOf(s) {
  if (typeof s === 'number' && Number.isFinite(s)) return s;
  return SURFACE_CODE[String(s || 'lawn').toLowerCase()] ?? 0;
}

// 地基压平（平滑加权混合）：单地基与原版高度逐点完全一致，多地基过渡带重叠时平滑无硬棱。
// 严格保持 CONTRACT.md:136 的 stamps -> rivers -> pads 优先级。
function padWeight(pads, x, z) {
  let maxW = 0, sumW = 0, sumWY = 0, topSurf = 0;
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    const px = pad[0], pz = pad[1], r = pad[2], blend = pad[3], py = pad[4];
    const d = Math.hypot(x - px, z - pz);
    const k = d <= r ? 1 : 1 - smoothstep(r, r + Math.max(blend, 0.01), d);
    if (k <= 0) continue;
    if (k > maxW) { maxW = k; topSurf = surfaceCodeOf(pad[5]); }
    sumW += k;
    sumWY += k * py;
  }
  return sumW > 0 ? [maxW, sumWY / sumW, topSurf] : [0, 0, 0];
}

const bell = (t) => (t >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * t)); // 1→0 的平滑钟形

function applyStamps(h, x, z, stamps) {
  for (const [mode, sx, sz, r, amount] of stamps) {
    const k = bell(Math.hypot(x - sx, z - sz) / r);
    if (!k) continue;
    if (mode === 'raise') h += amount * k;
    else if (mode === 'lower') h -= amount * k;
    else if (mode === 'flat') h += (amount - h) * Math.min(1, k * 1.6);
  }
  return h;
}

function segDist(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L));
  return Math.hypot(x - ax - dx * t, z - az - dz * t);
}

function applyRivers(h, x, z, rivers, seaY) {
  for (const { w = 12, d = 2, pts = [] } of rivers) {
    let dist = Infinity;
    for (let i = 1; i < pts.length; i++) dist = Math.min(dist, segDist(x, z, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]));
    // 河面宽 w，岸坡放缓到 max(3w, 40 米)：远看是一条水带，不是一道沟
    const half = w / 2, bank = Math.max(w * 3, 40);
    if (dist > half + bank) continue;
    const bed = seaY - d * (1 - smoothstep(half * 0.5, half * 1.3, dist));
    const k = 1 - smoothstep(half, half + bank, dist) ** 0.8;
    if (h > bed) h += (bed - h) * k;
  }
  return h;
}

/**
 * 纯数据高度场（页面与服务端共用）：网格高度、紧凑 TypedArray 群系与地基权重、双线性 hAt。
 * 高度数学段冻结，保证服务端 terrain.mjs 与前端 terrain.js 逐点一致。
 */
export function heightField(params) {
  const p = withDefaults(params);
  const terrain = createClassicTerrain(recipe(p));
  const n = Math.round(p.resolution), size = p.size, H = p.heightScale;
  const step = size / n, pads = Array.isArray(p.pads) ? p.pads : [];
  const stamps = Array.isArray(p.stamps) ? p.stamps : [], rivers = Array.isArray(p.rivers) ? p.rivers : [];
  const seaY = p.sea * H;
  const count = (n + 1) * (n + 1);
  const heights = new Float32Array(count);
  // 紧凑 TypedArray 取代 26.4 MB JS 对象数组：[moist, wetland, desert, canyon, mountains]
  const biomeData = new Float32Array(count * 5);
  // 紧凑地基数据：[padWeight, padSurfaceId]
  const padData = new Float32Array(count * 2);

  for (let j = 0; j <= n; j++) {
    const z = -size / 2 + j * step;
    for (let i = 0; i <= n; i++) {
      const x = -size / 2 + i * step;
      const s = terrain.sample(x, z);
      let h = s.h * H;
      if (stamps.length) h = applyStamps(h, x, z, stamps);
      if (rivers.length) h = applyRivers(h, x, z, rivers, seaY);
      const [w, py, surfId] = pads.length ? padWeight(pads, x, z) : [0, 0, 0];
      const idx = j * (n + 1) + i;
      heights[idx] = h * (1 - w) + py * w;
      const bw = s.bw;
      const b5 = idx * 5;
      biomeData[b5] = bw.moist;
      biomeData[b5 + 1] = bw.wetland;
      biomeData[b5 + 2] = bw.desert;
      biomeData[b5 + 3] = bw.canyon;
      biomeData[b5 + 4] = bw.mountains;
      const p2 = idx * 2;
      padData[p2] = w;
      padData[p2 + 1] = surfId;
    }
  }
  const hAt = (x, z) => {
    const fx = Math.min(Math.max((x + size / 2) / step, 0), n - 1e-6), fz = Math.min(Math.max((z + size / 2) / step, 0), n - 1e-6);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * (n + 1) + i;
    return (heights[k] * (1 - u) + heights[k + 1] * u) * (1 - v) + (heights[k + n + 1] * (1 - u) + heights[k + n + 2] * u) * v;
  };
  const onPad = (x, z, margin = 0) => pads.some(([px, pz, r]) => Math.hypot(x - px, z - pz) <= r + margin);
  return { p, terrain, n, size, step, heights, biomeData, padData, hAt, onPad, seaY, H };
}

// 合并三层有机树冠几何（单次 InstancedMesh，60 三角/树：4× 省面同时保持饱满层次，告别死黑圆锥）
function buildOrganicCrownGeometry(THREE) {
  const tiers = [
    { geo: new THREE.IcosahedronGeometry(2.35, 0), sx: 1.0, sy: 0.74, sz: 1.0, tx: 0.0, ty: 4.1, tz: 0.0 },
    { geo: new THREE.IcosahedronGeometry(1.92, 0), sx: 1.0, sy: 0.80, sz: 1.0, tx: 0.25, ty: 5.7, tz: -0.18 },
    { geo: new THREE.IcosahedronGeometry(1.38, 0), sx: 0.96, sy: 0.88, sz: 0.96, tx: -0.15, ty: 7.1, tz: 0.14 },
  ];
  const parts = tiers.map((t) => {
    const g = t.geo.index ? t.geo.toNonIndexed() : t.geo;
    if (g !== t.geo) t.geo.dispose();
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(
        i,
        pos.getX(i) * t.sx + t.tx,
        pos.getY(i) * t.sy + t.ty,
        pos.getZ(i) * t.sz + t.tz,
      );
    }
    g.computeVertexNormals();
    return g;
  });

  let totalVerts = 0;
  for (const g of parts) totalVerts += g.attributes.position.count;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;
  for (const g of parts) {
    positions.set(g.attributes.position.array, offset);
    normals.set(g.attributes.normal.array, offset);
    offset += g.attributes.position.array.length;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

function paintLeafInstances(THREE, crownMesh, leafHex) {
  if (!crownMesh) return;
  const count = crownMesh.userData.maxCount ?? crownMesh.count;
  const tint = new THREE.Color();
  const base = new THREE.Color(leafHex);
  // 适度提亮并保留树冠间自然暖绿/橄榄绿层次，配合 PMREM IBL 绝不死黑
  const hsl = {};
  base.getHSL(hsl);
  if (hsl.l < 0.34) base.setHSL(hsl.h, Math.min(0.68, hsl.s + 0.05), 0.34);
  for (let i = 0; i < count; i++) {
    tint.copy(base).offsetHSL(((i * 37) % 11 - 5) * 0.008, ((i * 23) % 7 - 3) * 0.015, ((i * 53) % 9 - 4) * 0.018);
    crownMesh.setColorAt(i, tint);
  }
  if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true;
}

export async function build(params, { THREE, quality, env } = {}) {
  const { p, terrain, n, size, step, heights, biomeData, padData, hAt, onPad, seaY, H } = heightField(params);
  const matsMod = await import('../render/terrain-materials.js');
  const terrainDetail = quality?.terrainDetail || 'high';
  const waterDetail = quality?.waterDetail || 'high';
  const densityScale = quality?.densityScale ?? 1.0;

  const geo = new THREE.PlaneGeometry(size, size, n, n);
  geo.rotateX(-Math.PI / 2); // 顶点顺序：行＝z 从 -size/2 到 +size/2，列＝x
  const pos = geo.attributes.position;
  const vCount = pos.count;
  for (let k = 0; k < vCount; k++) pos.setY(k, heights[k]);
  geo.computeVertexNormals();

  // 紧凑群系 & 地基属性（供 TSL 逐像素雪线/陡崖三平面/地基铺装采样）
  const aBiome = new Float32Array(vCount * 4);
  const aPad = new Float32Array(vCount * 4);
  const col = new Float32Array(vCount * 3);
  const C = (h) => new THREE.Color(h);
  const cGrass = C(p.grass), cForest = C(p.forest), cSand = C(p.sand), cRock = C(p.rock), cCanyon = C(p.canyonColor), cSnow = C(p.snow);
  const cWet = cForest.clone().lerp(C('#4b5a3a'), 0.5), cBeach = cSand.clone().lerp(C('#c9b98f'), 0.3);
  const tmp = new THREE.Color(), nrm = geo.attributes.normal;
  const snowY = p.snowLine * H;

  for (let k = 0; k < vCount; k++) {
    const b5 = k * 5;
    const moist = biomeData[b5], wetland = biomeData[b5 + 1], desert = biomeData[b5 + 2], canyon = biomeData[b5 + 3], mountains = biomeData[b5 + 4];
    const p2 = k * 2;
    const pw = padData[p2], ps = padData[p2 + 1];

    const v4 = k * 4;
    aBiome[v4] = moist;
    aBiome[v4 + 1] = wetland;
    aBiome[v4 + 2] = desert;
    aBiome[v4 + 3] = canyon;
    aPad[v4] = pw;
    aPad[v4 + 1] = ps;
    aPad[v4 + 2] = mountains;
    aPad[v4 + 3] = 0;

    // 保留回退 vertex color 便于诊断与旧材质兼容
    const y = heights[k], slope = 1 - nrm.getY(k);
    tmp.copy(cGrass).lerp(cForest, smoothstep(0.35, 0.75, moist));
    tmp.lerp(cWet, Math.min(1, wetland * 1.2));
    tmp.lerp(cSand, Math.min(1, desert * 1.4));
    tmp.lerp(cCanyon, Math.min(1, canyon * 1.3));
    tmp.lerp(cRock, smoothstep(0.18, 0.42, slope) * 0.9 + mountains * smoothstep(0.3, 0.7, y / Math.max(snowY, 1)) * 0.35);
    tmp.lerp(cBeach, (1 - smoothstep(seaY + 0.5, seaY + 3, y)) * (1 - wetland));
    tmp.lerp(cSnow, smoothstep(snowY * 0.92, snowY * 1.08, y) * (1 - smoothstep(0.35, 0.6, slope)) * (1 - desert));
    col[k * 3] = tmp.r; col[k * 3 + 1] = tmp.g; col[k * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aBiome', new THREE.BufferAttribute(aBiome, 4));
  geo.setAttribute('aPad', new THREE.BufferAttribute(aPad, 4));

  const terrainUniforms = matsMod.createTerrainUniforms(p, seaY, H);
  const groundMat = matsMod.createTerrainMaterial(terrainUniforms, terrainDetail);
  groundMat.userData.managed = true;
  const ground = new THREE.Mesh(geo, groundMat);
  ground.castShadow = false;
  ground.receiveShadow = true;
  ground.userData.noCastShadow = true;
  ground.userData.surface = true;
  ground.name = '地表';

  const root = new THREE.Group();
  root.add(ground);

  // —— 深度吸收 + 岸线白沫 + Fresnel TSL 水面 ——
  let water = null;
  let waterUniforms = null;
  if (p.sea > 0.001) {
    const wSegs = 96;
    const waterGeo = new THREE.PlaneGeometry(size, size, wSegs, wSegs);
    waterGeo.rotateX(-Math.PI / 2);
    const wPos = waterGeo.attributes.position;
    const bed = new Float32Array(wPos.count);
    for (let k = 0; k < wPos.count; k++) {
      bed[k] = hAt(wPos.getX(k), wPos.getZ(k));
    }
    waterGeo.setAttribute('aBedY', new THREE.BufferAttribute(bed, 1));
    waterUniforms = matsMod.createWaterUniforms(p, seaY, { heights, n, size });
    matsMod.syncWaterUniforms(waterUniforms, p, seaY, env?.lastAtmo);
    const waterMat = matsMod.createWaterMaterial(waterUniforms, waterDetail);
    waterMat.userData.managed = true;
    water = new THREE.Mesh(waterGeo, waterMat);
    water.position.y = seaY;
    water.castShadow = false;
    water.receiveShadow = true;
    water.userData.noCastShadow = true;
    water.name = '水面';
    root.add(water);
  }

  // —— 植被与石头：确定性同种子落位；按 quality.densityScale 做确定性前缀截断（O(1) 实时切档） ——
  const rand = rng((p.seed | 0) * 7919 + 17);
  const slopeAt = (x, z) => { const e = step; return Math.hypot(hAt(x + e, z) - hAt(x - e, z), hAt(x, z + e) - hAt(x, z - e)) / (2 * e); };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const margin = size * 0.48;

  const treeSpots = [];
  for (let i = 0; i < p.trees * 2; i++) {
    const x = (rand() * 2 - 1) * margin, z = (rand() * 2 - 1) * margin, roll = rand(), s = 0.7 + rand() * 0.7, a = rand() * Math.PI * 2;
    const y = hAt(x, z);
    if (y < seaY + 1.5 || y > snowY * 0.9 || slopeAt(x, z) > 0.55 || onPad(x, z, 3)) continue;
    const bw = terrain.sample(x, z).bw;
    const dens = (1 - bw.desert * 1.2) * (1 - bw.canyon * 1.1) * (0.35 + 0.65 * smoothstep(0.2, 0.7, bw.moist));
    if (roll > dens) continue;
    treeSpots.push([x, y, z, s, a]);
  }
  let crown = null;
  let trunk = null;
  if (treeSpots.length) {
    const crownGeo = buildOrganicCrownGeometry(THREE);
    const crownMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0.0 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#6b4e38', roughness: 0.94, metalness: 0.0 });
    crown = new THREE.InstancedMesh(crownGeo, crownMat, treeSpots.length);
    trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.26, 0.42, 3.6, 7).translate(0, 1.8, 0), trunkMat, treeSpots.length);
    treeSpots.forEach(([x, y, z, s, a], i) => {
      m4.compose(v.set(x, y - 0.35, z), q.setFromAxisAngle(up, a), sc.set(s, s * (0.85 + (i % 7) * 0.05), s));
      crown.setMatrixAt(i, m4);
      trunk.setMatrixAt(i, m4);
    });
    crown.userData.maxCount = treeSpots.length;
    trunk.userData.maxCount = treeSpots.length;
    paintLeafInstances(THREE, crown, p.leaf);
    const visibleTrees = Math.max(1, Math.round(treeSpots.length * densityScale));
    crown.count = visibleTrees;
    trunk.count = visibleTrees;
    crown.castShadow = trunk.castShadow = true;
    crown.receiveShadow = trunk.receiveShadow = true;
    crown.name = '树冠'; trunk.name = '树干';
    root.add(crown, trunk);
  }

  const rockSpots = [];
  const rand2 = rng((p.seed | 0) * 104729 + 31);
  for (let i = 0; i < p.rocks * 2; i++) {
    const x = (rand2() * 2 - 1) * margin, z = (rand2() * 2 - 1) * margin, roll = rand2(), sz = 0.6 + rand2() * rand2() * 3.5, a = rand2();
    const y = hAt(x, z);
    if (y < seaY - 0.5 || onPad(x, z, 2)) continue;
    const s = slopeAt(x, z), bw = terrain.sample(x, z).bw;
    if (roll > 0.15 + s * 0.9 + bw.mountains * 0.3 + bw.canyon * 0.4) continue;
    rockSpots.push([x, y, z, sz, a, s]);
  }
  let rocks = null;
  if (rockSpots.length) {
    rocks = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ color: p.rock, roughness: 0.92, flatShading: true }),
      rockSpots.length,
    );
    rockSpots.forEach(([x, y, z, s, a, slope], i) => {
      q.setFromEuler(new THREE.Euler(a * 2, a * 9, a * 5));
      // 陡坡深嵌（y - slope * s * 0.5），彻底消灭陡坡悬空石柱
      const embedY = y - slope * s * 0.5 - s * 0.12;
      m4.compose(v.set(x, embedY, z), q, sc.set(s * (1 + a * 0.6), s * 0.62, s));
      rocks.setMatrixAt(i, m4);
    });
    rocks.userData.maxCount = rockSpots.length;
    rocks.count = Math.max(1, Math.round(rockSpots.length * densityScale));
    rocks.castShadow = rocks.receiveShadow = true;
    rocks.name = '石头';
    root.add(rocks);
  }

  const state = {
    matsMod,
    ground,
    water,
    crown,
    trunk,
    rocks,
    terrainUniforms,
    waterUniforms,
    terrainDetail,
    waterDetail,
    seaY,
    H,
    leafHex: p.leaf,
    rockHex: p.rock,
    envRef: env || null,
  };
  root.userData.terrainState = state;
  root.userData.credit = 'Terrain recipe: ProceduralTerrains · ZyFou · MIT';
  root.userData.heightAt = hAt;
  root.userData.tick = (dt) => {
    terrainUniforms.uTime.value += dt;
    if (waterUniforms) {
      waterUniforms.uTime.value += dt;
      const level = seaY + (state.envRef?.cityTime?.tideM ?? 0);
      if (state.seaY !== level || waterUniforms.uSeaY.value !== level) {
        state.seaY = level;
        water.position.y = level;
        terrainUniforms.uSeaY.value = level;
        waterUniforms.uSeaY.value = level;
      }
      const atmo = state.envRef?.lastAtmo;
      if (atmo && state.lastWaterAtmo !== atmo) {
        matsMod.syncWaterLighting(waterUniforms, atmo);
        state.lastWaterAtmo = atmo;
      }
    }
  };
  return root;
}

// 零重建外观与画质档位实时更新（< 1 ms，保证 ground.geometry.uuid 绝不变！）
export function update(root, params, { THREE, quality, env } = {}) {
  const state = root?.userData?.terrainState;
  if (!state) return false;
  const p = withDefaults(params);
  const { matsMod, ground, water, crown, trunk, rocks, terrainUniforms, waterUniforms, seaY, H } = state;
  if (env) state.envRef = env;

  // 1. 实时同步地表 & 水体 TSL uniform（改草色/水色/雪线零重建）
  matsMod.syncTerrainUniforms(terrainUniforms, p, seaY, H);
  if (waterUniforms) {
    matsMod.syncWaterUniforms(waterUniforms, p, seaY, state.envRef?.lastAtmo);
  }

  // 2. 若画质档位变化，切换对应档位 TSL 材质（几何保持原样，uuid 不变）
  const nextTerrainDetail = quality?.terrainDetail || state.terrainDetail;
  if (nextTerrainDetail !== state.terrainDetail) {
    const oldMat = ground.material;
    const nextMat = matsMod.createTerrainMaterial(terrainUniforms, nextTerrainDetail);
    nextMat.userData.managed = true;
    ground.material = nextMat;
    oldMat?.dispose?.();
    state.terrainDetail = nextTerrainDetail;
  }

  const nextWaterDetail = quality?.waterDetail || state.waterDetail;
  if (water && waterUniforms && nextWaterDetail !== state.waterDetail) {
    const oldMat = water.material;
    const nextMat = matsMod.createWaterMaterial(waterUniforms, nextWaterDetail);
    nextMat.userData.managed = true;
    water.material = nextMat;
    oldMat?.dispose?.();
    state.waterDetail = nextWaterDetail;
  }

  // 3. 树叶色 / 石头色与植被密度（O(1) 截断，零重建）
  if (crown && p.leaf !== state.leafHex) {
    paintLeafInstances(THREE, crown, p.leaf);
    state.leafHex = p.leaf;
  }
  if (rocks && p.rock !== state.rockHex) {
    rocks.material.color.set(p.rock);
    state.rockHex = p.rock;
  }
  const densityScale = quality?.densityScale ?? 1.0;
  if (crown && crown.userData.maxCount) {
    const nTrees = Math.max(1, Math.round(crown.userData.maxCount * densityScale));
    crown.count = nTrees;
    if (trunk) trunk.count = nTrees;
  }
  if (rocks && rocks.userData.maxCount) {
    rocks.count = Math.max(1, Math.round(rocks.userData.maxCount * densityScale));
  }
  return true;
}
