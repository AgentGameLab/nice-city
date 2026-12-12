// 人类 + Agent 同屏双形象程序化构建器（零外部 GLB 依赖、0 秒默认可用、WebGPU/WebGL2 兼容）。
// 视觉区分原则：
// - 人类：街头潮人风格化几何化身（3 色配色盘 + 鸭舌帽/针织帽/耳机头饰 + 实体/全息建造双态）。
// - Agent：Piblo 风格悬浮机甲化身（L0 确定性变体 / L1 参数化换装 / L2 受控程序化挂件），带清晰可辨的天线与脚底微光环。
import * as THREE from 'three';

export const MAX_AGENT_CUSTOM_PRIMITIVES = 16;
export const MAX_AGENT_ATTACHMENT_EXTENT = 1.2;
export const MAX_AGENT_EMISSIVE_INTENSITY = 2.5;

const ALLOWED_PRIMITIVE_SHAPES = new Set([
  'box',
  'sphere',
  'cylinder',
  'cone',
  'torus',
  'capsule',
  'octahedron',
]);

export const HUMAN_HEADWEAR = Object.freeze(['cap', 'headphones', 'cyber_visor', 'beanie', 'none']);

export const AGENT_ACCESSORY_PRESETS = Object.freeze({
  none: Object.freeze([]),
  cyber_visor: Object.freeze([
    { shape: 'box', size: [0.46, 0.13, 0.12], position: [0, 1.39, 0.27], color: '#38e8ff', emissive: '#38e8ff', emissiveIntensity: 2.1, roughness: 0.12, metalness: 0.4 },
    { shape: 'box', size: [0.50, 0.03, 0.06], position: [0, 1.45, 0.28], color: '#ff5c93', emissive: '#ff5c93', emissiveIntensity: 1.8, roughness: 0.2, metalness: 0.3 },
  ]),
  ramen_hat: Object.freeze([
    { shape: 'cylinder', size: [0.42, 0.16, 0.42], position: [0, 1.76, 0], color: '#f7f3eb', roughness: 0.35, metalness: 0.05 },
    { shape: 'cylinder', size: [0.45, 0.045, 0.45], position: [0, 1.84, 0], color: '#e65a4c', roughness: 0.3, metalness: 0.08 },
    { shape: 'cylinder', size: [0.36, 0.04, 0.36], position: [0, 1.85, 0], color: '#f4d378', roughness: 0.5, metalness: 0.02 },
    { shape: 'box', size: [0.09, 0.08, 0.12], position: [-0.09, 1.9, 0.03], rotation: [0.1, 0.3, 0.25], color: '#45b868', roughness: 0.55 },
    { shape: 'cylinder', size: [0.025, 0.38, 0.025], position: [0.12, 1.98, 0.02], rotation: [0.12, 0, -0.52], color: '#d49a6a', roughness: 0.6 },
    { shape: 'cylinder', size: [0.025, 0.38, 0.025], position: [0.16, 1.96, -0.02], rotation: [-0.08, 0, -0.44], color: '#c98c5b', roughness: 0.6 },
  ]),
  mini_jetpack: Object.freeze([
    { shape: 'box', size: [0.34, 0.36, 0.18], position: [0, 0.86, -0.34], color: '#eef4ff', roughness: 0.28, metalness: 0.35 },
    { shape: 'cylinder', size: [0.13, 0.34, 0.13], position: [-0.12, 0.86, -0.38], color: '#ff6b57', roughness: 0.25, metalness: 0.4 },
    { shape: 'cylinder', size: [0.13, 0.34, 0.13], position: [0.12, 0.86, -0.38], color: '#ff6b57', roughness: 0.25, metalness: 0.4 },
    { shape: 'cone', size: [0.10, 0.16, 0.10], position: [-0.12, 0.62, -0.38], rotation: [Math.PI, 0, 0], color: '#38e8ff', emissive: '#ffaa44', emissiveIntensity: 2.2 },
    { shape: 'cone', size: [0.10, 0.16, 0.10], position: [0.12, 0.62, -0.38], rotation: [Math.PI, 0, 0], color: '#38e8ff', emissive: '#ffaa44', emissiveIntensity: 2.2 },
  ]),
  companion_cube: Object.freeze([
    { shape: 'box', size: [0.24, 0.24, 0.24], position: [0.56, 1.56, 0.04], rotation: [0.18, -0.32, 0.12], color: '#f4f7fc', roughness: 0.22, metalness: 0.25 },
    { shape: 'box', size: [0.16, 0.11, 0.04], position: [0.56, 1.56, 0.16], rotation: [0.18, -0.32, 0.12], color: '#1b2436', roughness: 0.2, metalness: 0.3 },
    { shape: 'box', size: [0.045, 0.055, 0.03], position: [0.52, 1.57, 0.175], color: '#38e8ff', emissive: '#38e8ff', emissiveIntensity: 2.2 },
    { shape: 'box', size: [0.045, 0.055, 0.03], position: [0.60, 1.57, 0.175], color: '#38e8ff', emissive: '#38e8ff', emissiveIntensity: 2.2 },
  ]),
});

export const HUMAN_PALETTES = Object.freeze([
  Object.freeze({
    id: 'sunset-coral',
    name: 'Sunset Coral',
    primary: '#ff6b57',
    secondary: '#f6efe4',
    accent: '#2ee6d6',
    skin: '#f2cbb0',
  }),
  Object.freeze({
    id: 'miami-mint',
    name: 'Miami Mint',
    primary: '#34d8a7',
    secondary: '#1f2533',
    accent: '#ff5c93',
    skin: '#e8bc9c',
  }),
  Object.freeze({
    id: 'amber-street',
    name: 'Amber Street',
    primary: '#e6b45c',
    secondary: '#23314c',
    accent: '#f3efe6',
    skin: '#f1c7a8',
  }),
  Object.freeze({
    id: 'cobalt-volt',
    name: 'Cobalt Volt',
    primary: '#3b73f5',
    secondary: '#e8ecf5',
    accent: '#d4ff47',
    skin: '#d9a482',
  }),
  Object.freeze({
    id: 'terracotta-sage',
    name: 'Terracotta Sage',
    primary: '#d96b43',
    secondary: '#7da88b',
    accent: '#f4ead8',
    skin: '#ecc2a6',
  }),
  Object.freeze({
    id: 'violet-cream',
    name: 'Violet Cream',
    primary: '#8b5cf6',
    secondary: '#faf3e6',
    accent: '#ff9f43',
    skin: '#e7ba9b',
  }),
]);

const AGENT_PALETTES = Object.freeze([
  Object.freeze({ primary: '#eef4ff', secondary: '#2a364d', accent: '#38e8ff', emissive: '#38e8ff' }),
  Object.freeze({ primary: '#f5f0ff', secondary: '#34294f', accent: '#c084fc', emissive: '#c084fc' }),
  Object.freeze({ primary: '#ecfff8', secondary: '#1d3c36', accent: '#34f5c5', emissive: '#34f5c5' }),
  Object.freeze({ primary: '#fff7eb', secondary: '#3f2e22', accent: '#ffb347', emissive: '#ffb347' }),
  Object.freeze({ primary: '#f0f7ff', secondary: '#243548', accent: '#60a5fa', emissive: '#60a5fa' }),
  Object.freeze({ primary: '#fff0f6', secondary: '#3f2438', accent: '#ff6ba8', emissive: '#ff6ba8' }),
]);

const AGENT_VISORS = Object.freeze(['pixel', 'bar', 'cyclops', 'dual', 'chevron']);
const AGENT_ANTENNAS = Object.freeze(['single', 'twin', 'halo', 'dish']);
const AGENT_BACKPACKS = Object.freeze(['thruster', 'fin', 'core', 'none']);

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function hashString(input) {
  const s = String(input || 'agent-default');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function nextHash(h) {
  let x = (h + 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

function safeColorHex(value, fallback) {
  if (typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value.trim())) {
    return value.trim();
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return fallback;
}

function isReducedMotionDefault() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function resolveHumanPalette(config = {}) {
  if (config.random) {
    const idx = Math.floor(Math.random() * HUMAN_PALETTES.length);
    return { ...HUMAN_PALETTES[idx] };
  }
  if (typeof config.paletteId === 'string') {
    const found = HUMAN_PALETTES.find((p) => p.id === config.paletteId);
    if (found) return { ...found };
  }
  if (config.palette && typeof config.palette === 'object') {
    const base = HUMAN_PALETTES[0];
    return {
      id: typeof config.palette.id === 'string' ? config.palette.id : 'custom',
      name: typeof config.palette.name === 'string' ? config.palette.name : 'Custom',
      primary: safeColorHex(config.palette.primary, base.primary),
      secondary: safeColorHex(config.palette.secondary, base.secondary),
      accent: safeColorHex(config.palette.accent, base.accent),
      skin: safeColorHex(config.palette.skin, base.skin),
    };
  }
  return { ...HUMAN_PALETTES[0] };
}

export function disposeAvatar(root) {
  if (!root) return;
  const geos = new Set();
  const mats = new Set();
  root.traverse((obj) => {
    if (obj.geometry && !obj.geometry.userData?.sharedTemplate) geos.add(obj.geometry);
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) {
        if (m && !m.userData?.sharedTemplate) mats.add(m);
      }
    }
  });
  for (const g of geos) {
    try { g.dispose(); } catch {}
  }
  for (const m of mats) {
    try { m.dispose(); } catch {}
  }
}

/**
 * 构建人类街头潮人风格化几何化身（零 GLB、0 秒默认可用）。
 * 支持 3 色配色盘热切换、基础头饰切换、以及 Walk/Drive 实体态与 Build 半透明全息建造态。
 */
export function buildHumanAvatar(config = {}) {
  const palette = resolveHumanPalette(config);
  let paletteIndex = Math.max(0, HUMAN_PALETTES.findIndex((p) => p.id === palette.id));
  let headwear = HUMAN_HEADWEAR.includes(config.headwear) ? config.headwear : 'cap';
  let visualMode = config.mode === 'holo' ? 'holo' : 'solid';
  let pose = config.pose === 'seated' ? 'seated' : 'standing';
  let walkPhase = 0;

  const root = new THREE.Group();
  root.name = 'human-street-avatar';

  const bodyRoot = new THREE.Group();
  bodyRoot.name = 'human-body-root';
  root.add(bodyRoot);

  // 实体材质（全息态复用同一批材质并平滑切换透明属性，零重建几何体）
  const primaryMat = new THREE.MeshStandardMaterial({ color: palette.primary, roughness: 0.42, metalness: 0.08 });
  const secondaryMat = new THREE.MeshStandardMaterial({ color: palette.secondary, roughness: 0.52, metalness: 0.06 });
  const accentMat = new THREE.MeshStandardMaterial({ color: palette.accent, roughness: 0.3, metalness: 0.2 });
  const skinMat = new THREE.MeshStandardMaterial({ color: palette.skin, roughness: 0.55, metalness: 0.02 });
  const shadesMat = new THREE.MeshStandardMaterial({ color: '#171b24', roughness: 0.16, metalness: 0.65 });
  const soleMat = new THREE.MeshStandardMaterial({ color: '#f8f5ef', roughness: 0.48, metalness: 0.05 });

  const solidMaterials = [primaryMat, secondaryMat, accentMat, skinMat, shadesMat, soleMat];
  for (const m of solidMaterials) {
    m.userData.solidBase = {
      color: m.color.clone(),
      roughness: m.roughness,
      metalness: m.metalness,
    };
  }

  // 全息态地面建造锚环（仅 Build 全息态显示）
  const holoRingMat = new THREE.MeshBasicMaterial({
    color: '#3be8ff',
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  holoRingMat.userData.noWeather = true;
  const holoRing = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.56, 36), holoRingMat);
  holoRing.rotation.x = -Math.PI / 2;
  holoRing.position.y = 0.04;
  holoRing.visible = false;
  holoRing.name = 'human-holo-ring';
  root.add(holoRing);

  // 腿部与潮鞋（左右独立 pivot，支持步行摆动）
  const legGeo = new THREE.CapsuleGeometry(0.105, 0.34, 5, 10);
  const shoeGeo = new THREE.BoxGeometry(0.18, 0.12, 0.32);
  const soleGeo = new THREE.BoxGeometry(0.19, 0.045, 0.34);

  function makeLeg(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.145, 0.66, 0);
    const leg = new THREE.Mesh(legGeo, secondaryMat);
    leg.position.y = -0.25;
    leg.castShadow = true;
    const shoe = new THREE.Mesh(shoeGeo, accentMat);
    shoe.position.set(0, -0.54, 0.05);
    shoe.castShadow = true;
    const sole = new THREE.Mesh(soleGeo, soleMat);
    sole.position.set(0, -0.61, 0.05);
    pivot.add(leg, shoe, sole);
    return pivot;
  }

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  bodyRoot.add(leftLeg, rightLeg);

  // 宽松卫衣/夹克躯干 + 胸前撞色背带/下摆
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.42, 6, 14), primaryMat);
  torso.position.y = 1.02;
  torso.scale.set(1.06, 1.0, 0.86);
  torso.castShadow = true;
  bodyRoot.add(torso);

  const hemBand = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.28, 0.11, 14), secondaryMat);
  hemBand.position.y = 0.72;
  hemBand.scale.set(1.06, 1, 0.86);
  bodyRoot.add(hemBand);

  const slingStrap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.56, 0.06), accentMat);
  slingStrap.position.set(0.02, 1.04, 0.23);
  slingStrap.rotation.z = -0.48;
  bodyRoot.add(slingStrap);

  const hoodieCollar = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.055, 8, 16), primaryMat);
  hoodieCollar.rotation.x = Math.PI / 2;
  hoodieCollar.position.set(0, 1.33, -0.02);
  bodyRoot.add(hoodieCollar);

  // 左右手臂
  const armGeo = new THREE.CapsuleGeometry(0.085, 0.34, 5, 10);
  const cuffGeo = new THREE.CylinderGeometry(0.086, 0.082, 0.07, 10);
  const handGeo = new THREE.SphereGeometry(0.072, 10, 10);

  function makeArm(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.36, 1.24, 0);
    const arm = new THREE.Mesh(armGeo, primaryMat);
    arm.position.y = -0.22;
    arm.castShadow = true;
    const cuff = new THREE.Mesh(cuffGeo, accentMat);
    cuff.position.y = -0.41;
    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.y = -0.48;
    pivot.add(arm, cuff, hand);
    return pivot;
  }

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  bodyRoot.add(leftArm, rightArm);

  // 头部 + 潮流墨镜
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.56;
  bodyRoot.add(headGroup);

  const headMesh = new THREE.Mesh(new THREE.SphereGeometry(0.235, 18, 16), skinMat);
  headMesh.castShadow = true;
  headGroup.add(headMesh);

  const shades = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.095, 0.09), shadesMat);
  shades.position.set(0, 0.02, 0.205);
  const shadesBridge = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.025, 0.04), accentMat);
  shadesBridge.position.set(0, 0.055, 0.225);
  headGroup.add(shades, shadesBridge);

  // 基础头饰容器（cap / beanie / headphones / none）
  const headwearGroups = {};

  // 1) 街头鸭舌帽
  const capGroup = new THREE.Group();
  const capCrown = new THREE.Mesh(
    new THREE.SphereGeometry(0.248, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    secondaryMat,
  );
  capCrown.position.y = 0.03;
  capCrown.castShadow = true;
  const capBrim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.035, 0.24), accentMat);
  capBrim.position.set(0, 0.06, 0.21);
  capBrim.rotation.x = 0.08;
  capGroup.add(capCrown, capBrim);
  headGroup.add(capGroup);
  headwearGroups.cap = capGroup;

  // 2) 针织冷帽
  const beanieGroup = new THREE.Group();
  const beanieDome = new THREE.Mesh(
    new THREE.SphereGeometry(0.252, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.62),
    primaryMat,
  );
  beanieDome.position.y = 0.05;
  beanieDome.scale.set(1, 1.15, 1);
  const beanieCuff = new THREE.Mesh(new THREE.TorusGeometry(0.235, 0.045, 8, 18), accentMat);
  beanieCuff.rotation.x = Math.PI / 2;
  beanieCuff.position.y = 0.06;
  beanieGroup.add(beanieDome, beanieCuff);
  headGroup.add(beanieGroup);
  headwearGroups.beanie = beanieGroup;

  // 3) 头戴潮牌耳机
  const hpGroup = new THREE.Group();
  const hpBand = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.028, 8, 20, Math.PI), secondaryMat);
  hpBand.position.y = 0.02;
  const earCupGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.06, 14);
  const earCupL = new THREE.Mesh(earCupGeo, accentMat);
  earCupL.rotation.z = Math.PI / 2;
  earCupL.position.set(-0.25, 0.0, 0);
  const earCupR = new THREE.Mesh(earCupGeo, accentMat);
  earCupR.rotation.z = Math.PI / 2;
  earCupR.position.set(0.25, 0.0, 0);
  hpGroup.add(hpBand, earCupL, earCupR);
  headGroup.add(hpGroup);
  headwearGroups.headphones = hpGroup;

  // 4) 赛博发光护目镜
  const cyberVisorGroup = new THREE.Group();
  const cyberFrameMat = new THREE.MeshStandardMaterial({
    color: '#38e8ff',
    emissive: '#38e8ff',
    emissiveIntensity: 1.75,
    roughness: 0.15,
    metalness: 0.35,
  });
  cyberFrameMat.userData.noWeather = true;
  const cyberLens = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.11), cyberFrameMat);
  cyberLens.position.set(0, 0.02, 0.215);
  const cyberTrim = new THREE.Mesh(new THREE.BoxGeometry(0.41, 0.03, 0.06), accentMat);
  cyberTrim.position.set(0, 0.075, 0.23);
  cyberVisorGroup.add(cyberLens, cyberTrim);
  headGroup.add(cyberVisorGroup);
  headwearGroups.cyber_visor = cyberVisorGroup;

  function applyHeadwear() {
    for (const [key, grp] of Object.entries(headwearGroups)) {
      grp.visible = key === headwear;
    }
  }

  function applyPaletteColors() {
    primaryMat.userData.solidBase.color.set(palette.primary);
    secondaryMat.userData.solidBase.color.set(palette.secondary);
    accentMat.userData.solidBase.color.set(palette.accent);
    skinMat.userData.solidBase.color.set(palette.skin);
    applyVisualMode();
  }

  function applyVisualMode() {
    const isHolo = visualMode === 'holo';
    const holoTint = new THREE.Color('#4be8ff');
    for (const m of solidMaterials) {
      const base = m.userData.solidBase;
      if (isHolo) {
        m.color.copy(base.color).lerp(holoTint, 0.62);
        m.emissive.set('#2ad8f0');
        m.emissiveIntensity = 0.65;
        m.transparent = true;
        m.opacity = 0.36;
        m.depthWrite = false;
        m.roughness = 0.2;
        m.metalness = 0.1;
        m.userData.noWeather = true;
      } else {
        m.color.copy(base.color);
        m.emissive.set('#000000');
        m.emissiveIntensity = 0;
        m.transparent = false;
        m.opacity = 1;
        m.depthWrite = true;
        m.roughness = base.roughness;
        m.metalness = base.metalness;
        m.userData.noWeather = false;
      }
      m.needsUpdate = true;
    }
    holoRing.visible = isHolo;
    bodyRoot.traverse((o) => {
      if (o.isMesh) o.castShadow = !isHolo;
    });
  }

  function applyPose() {
    const seated = pose === 'seated';
    leftLeg.visible = !seated;
    rightLeg.visible = !seated;
    if (seated) {
      bodyRoot.position.y = -0.42;
      leftArm.rotation.x = -0.85;
      rightArm.rotation.x = -0.85;
      leftArm.rotation.z = 0.12;
      rightArm.rotation.z = -0.12;
    } else {
      bodyRoot.position.y = 0;
      leftArm.rotation.z = 0;
      rightArm.rotation.z = 0;
    }
  }

  applyHeadwear();
  applyPaletteColors();
  applyPose();

  const api = {
    setPalette(paletteOrId) {
      if (typeof paletteOrId === 'string') {
        const idx = HUMAN_PALETTES.findIndex((p) => p.id === paletteOrId);
        if (idx >= 0) {
          paletteIndex = idx;
          Object.assign(palette, HUMAN_PALETTES[idx]);
          applyPaletteColors();
          return { ...palette };
        }
      } else if (paletteOrId && typeof paletteOrId === 'object') {
        palette.id = typeof paletteOrId.id === 'string' ? paletteOrId.id : 'custom';
        palette.name = typeof paletteOrId.name === 'string' ? paletteOrId.name : 'Custom';
        palette.primary = safeColorHex(paletteOrId.primary, palette.primary);
        palette.secondary = safeColorHex(paletteOrId.secondary, palette.secondary);
        palette.accent = safeColorHex(paletteOrId.accent, palette.accent);
        palette.skin = safeColorHex(paletteOrId.skin, palette.skin);
        applyPaletteColors();
        return { ...palette };
      }
      return { ...palette };
    },
    cyclePalette() {
      paletteIndex = (paletteIndex + 1) % HUMAN_PALETTES.length;
      Object.assign(palette, HUMAN_PALETTES[paletteIndex]);
      applyPaletteColors();
      return { ...palette };
    },
    randomizePalette() {
      let nextIdx = Math.floor(Math.random() * HUMAN_PALETTES.length);
      if (HUMAN_PALETTES.length > 1 && nextIdx === paletteIndex) {
        nextIdx = (nextIdx + 1) % HUMAN_PALETTES.length;
      }
      paletteIndex = nextIdx;
      Object.assign(palette, HUMAN_PALETTES[paletteIndex]);
      applyPaletteColors();
      return { ...palette };
    },
    setHeadwear(nextHeadwear) {
      if (HUMAN_HEADWEAR.includes(nextHeadwear)) {
        headwear = nextHeadwear;
        applyHeadwear();
      }
      return headwear;
    },
    setVisualMode(nextMode) {
      const normalized = nextMode === 'holo' ? 'holo' : 'solid';
      if (normalized !== visualMode) {
        visualMode = normalized;
        applyVisualMode();
      }
      return visualMode;
    },
    setPose(nextPose) {
      const normalized = nextPose === 'seated' ? 'seated' : 'standing';
      if (normalized !== pose) {
        pose = normalized;
        applyPose();
      }
      return pose;
    },
    update(dt = 0, elapsed = 0, { speed = 0, reducedMotion = isReducedMotionDefault() } = {}) {
      if (visualMode === 'holo') {
        if (reducedMotion) {
          bodyRoot.position.y = pose === 'seated' ? -0.42 : 0;
          holoRing.rotation.z = 0;
          holoRingMat.opacity = 0.4;
        } else {
          bodyRoot.position.y = (pose === 'seated' ? -0.42 : 0) + Math.sin(elapsed * 2.1) * 0.05;
          holoRing.rotation.z = elapsed * 0.65;
          holoRingMat.opacity = 0.34 + 0.12 * (0.5 + 0.5 * Math.sin(elapsed * 2.8));
        }
        leftLeg.rotation.x = 0;
        rightLeg.rotation.x = 0;
        if (pose !== 'seated') {
          leftArm.rotation.x = 0;
          rightArm.rotation.x = 0;
        }
        return;
      }

      if (pose === 'seated') {
        bodyRoot.position.y = -0.42;
        return;
      }

      const absSpd = Math.abs(speed);
      if (reducedMotion || absSpd < 0.15) {
        leftLeg.rotation.x = 0;
        rightLeg.rotation.x = 0;
        leftArm.rotation.x = 0;
        rightArm.rotation.x = 0;
        bodyRoot.position.y = 0;
        return;
      }

      walkPhase += dt * clamp(absSpd * 1.45, 4, 14);
      const swing = Math.sin(walkPhase) * clamp(absSpd / 8, 0.25, 0.72);
      leftLeg.rotation.x = swing;
      rightLeg.rotation.x = -swing;
      leftArm.rotation.x = -swing * 0.75;
      rightArm.rotation.x = swing * 0.75;
      bodyRoot.position.y = Math.abs(Math.cos(walkPhase)) * 0.045;
    },
    getConfig() {
      return {
        paletteId: palette.id,
        palette: { ...palette },
        headwear,
        visualMode,
        pose,
      };
    },
    dispose() {
      disposeAvatar(root);
    },
  };

  root.userData.avatarKind = 'human';
  root.userData.avatarApi = api;
  root.userData.dispose = api.dispose;
  return root;
}
function buildPrimitiveGeometry(shape, rawSize) {
  const arr = Array.isArray(rawSize) ? rawSize : [rawSize, rawSize, rawSize];
  const sx = clamp(Number(arr[0]) || 0.24, 0.04, MAX_AGENT_ATTACHMENT_EXTENT);
  const sy = clamp(Number(arr[1] ?? arr[0]) || 0.24, 0.04, MAX_AGENT_ATTACHMENT_EXTENT);
  const sz = clamp(Number(arr[2] ?? arr[0]) || 0.24, 0.04, MAX_AGENT_ATTACHMENT_EXTENT);

  switch (shape) {
    case 'box':
      return { geo: new THREE.BoxGeometry(sx, sy, sz), bounds: [sx, sy, sz] };
    case 'sphere': {
      const r = Math.min(sx, sy, sz) * 0.5;
      return { geo: new THREE.SphereGeometry(r, 14, 12), bounds: [r * 2, r * 2, r * 2] };
    }
    case 'cylinder': {
      const r = Math.min(sx, sz) * 0.5;
      return { geo: new THREE.CylinderGeometry(r, r, sy, 14), bounds: [r * 2, sy, r * 2] };
    }
    case 'cone': {
      const r = Math.min(sx, sz) * 0.5;
      return { geo: new THREE.ConeGeometry(r, sy, 14), bounds: [r * 2, sy, r * 2] };
    }
    case 'torus': {
      const tube = clamp(Math.min(sx, sy, sz) * 0.16, 0.02, 0.18);
      const radius = clamp(Math.max(sx, sz) * 0.5 - tube, 0.05, MAX_AGENT_ATTACHMENT_EXTENT * 0.5 - tube);
      const d = (radius + tube) * 2;
      return { geo: new THREE.TorusGeometry(radius, tube, 10, 20), bounds: [d, d, tube * 2] };
    }
    case 'capsule': {
      const r = clamp(Math.min(sx, sz) * 0.5, 0.03, MAX_AGENT_ATTACHMENT_EXTENT * 0.45);
      const len = clamp(sy - r * 2, 0.02, MAX_AGENT_ATTACHMENT_EXTENT - r * 2);
      return { geo: new THREE.CapsuleGeometry(r, len, 6, 12), bounds: [r * 2, len + r * 2, r * 2] };
    }
    case 'octahedron': {
      const r = Math.min(sx, sy, sz) * 0.5;
      return { geo: new THREE.OctahedronGeometry(r, 0), bounds: [r * 2, r * 2, r * 2] };
    }
    default:
      return null;
  }
}

/**
 * 校验并规范化 Agent L2 自定义程序化挂件数组：
 * - 硬限最多 16 个原语
 * - 单挂件局部包围盒严格 <= 1.2m
 * - emissiveIntensity 严格 <= 2.5
 */
export function validateAgentAttachments(rawList) {
  const accepted = [];
  const warnings = [];
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return { accepted, rejectedCount: 0, warnings };
  }

  let rejectedCount = 0;
  for (let i = 0; i < rawList.length; i++) {
    if (accepted.length >= MAX_AGENT_CUSTOM_PRIMITIVES) {
      rejectedCount += rawList.length - i;
      warnings.push(`Attachment count exceeded hard cap (${MAX_AGENT_CUSTOM_PRIMITIVES}); truncated.`);
      break;
    }
    const item = rawList[i];
    if (!item || typeof item !== 'object') {
      rejectedCount++;
      warnings.push(`Attachment[${i}] is not an object.`);
      continue;
    }
    const shape = String(item.shape || item.type || 'box').toLowerCase();
    if (!ALLOWED_PRIMITIVE_SHAPES.has(shape)) {
      rejectedCount++;
      warnings.push(`Attachment[${i}] unsupported shape "${shape}".`);
      continue;
    }

    const rawSize = Array.isArray(item.size)
      ? item.size
      : [item.width ?? item.size ?? 0.24, item.height ?? item.size ?? 0.24, item.depth ?? item.size ?? 0.24];
    const scaleArr = Array.isArray(item.scale) ? item.scale : [1, 1, 1];
    const sx = clamp(Number(scaleArr[0]) || 1, 0.1, 2.5);
    const sy = clamp(Number(scaleArr[1] ?? scaleArr[0]) || 1, 0.1, 2.5);
    const sz = clamp(Number(scaleArr[2] ?? scaleArr[0]) || 1, 0.1, 2.5);

    const effSize = [
      (Number(rawSize[0]) || 0.24) * sx,
      (Number(rawSize[1] ?? rawSize[0]) || 0.24) * sy,
      (Number(rawSize[2] ?? rawSize[0]) || 0.24) * sz,
    ];
    const maxDim = Math.max(effSize[0], effSize[1], effSize[2]);
    let shrink = 1;
    if (maxDim > MAX_AGENT_ATTACHMENT_EXTENT) {
      shrink = MAX_AGENT_ATTACHMENT_EXTENT / maxDim;
      warnings.push(`Attachment[${i}] local bbox ${maxDim.toFixed(2)}m clamped to ${MAX_AGENT_ATTACHMENT_EXTENT}m.`);
    }

    const posArr = Array.isArray(item.position || item.pos) ? (item.position || item.pos) : [0, 1.1, 0];
    const rotArr = Array.isArray(item.rotation || item.rot) ? (item.rotation || item.rot) : [0, 0, 0];
    const rawEmit = Number(item.emissiveIntensity ?? 0);
    const clampedEmit = clamp(Number.isFinite(rawEmit) ? rawEmit : 0, 0, MAX_AGENT_EMISSIVE_INTENSITY);
    if (Number.isFinite(rawEmit) && rawEmit > MAX_AGENT_EMISSIVE_INTENSITY) {
      warnings.push(`Attachment[${i}] emissiveIntensity ${rawEmit} clamped to ${MAX_AGENT_EMISSIVE_INTENSITY}.`);
    }

    accepted.push({
      shape,
      size: [
        clamp(effSize[0] * shrink, 0.04, MAX_AGENT_ATTACHMENT_EXTENT),
        clamp(effSize[1] * shrink, 0.04, MAX_AGENT_ATTACHMENT_EXTENT),
        clamp(effSize[2] * shrink, 0.04, MAX_AGENT_ATTACHMENT_EXTENT),
      ],
      position: [
        clamp(Number(posArr[0]) || 0, -0.9, 0.9),
        clamp(Number(posArr[1]) || 1.1, 0.15, 2.35),
        clamp(Number(posArr[2]) || 0, -0.9, 0.9),
      ],
      rotation: [
        Number(rotArr[0]) || 0,
        Number(rotArr[1]) || 0,
        Number(rotArr[2]) || 0,
      ],
      color: safeColorHex(item.color, '#7ce8ff'),
      emissive: item.emissive ? safeColorHex(item.emissive, '#38e8ff') : null,
      emissiveIntensity: clampedEmit,
      roughness: clamp(Number(item.roughness ?? 0.32), 0.05, 1),
      metalness: clamp(Number(item.metalness ?? 0.35), 0, 1),
    });
  }

  return { accepted, rejectedCount, warnings };
}

/**
 * 构建 Agent 化身（Piblo 风格化机器人）：
 * - L0：仅靠 agentId 确定性生成 Piblo 变体
 * - L1：支持配色 / 护目镜 / 天线 / 背饰参数化换装
 * - L2：支持受控程序化自定义挂件数组（<=16 原语、单挂件局部包围盒 <=1.2m、emissive <=2.5）
 */
export function buildAgentAvatar(genome = {}) {
  const g = genome && typeof genome === 'object' ? genome : {};
  const agentId = String(g.agentId || g.id || 'piblo-0');
  const h0 = hashString(agentId);
  const h1 = nextHash(h0);
  const h2 = nextHash(h1);
  const h3 = nextHash(h2);

  const basePalette = AGENT_PALETTES[h0 % AGENT_PALETTES.length];
  const palOverride = g.palette && typeof g.palette === 'object' ? g.palette : {};
  const primaryColor = safeColorHex(g.primaryColor ?? palOverride.primary, basePalette.primary);
  const secondaryColor = safeColorHex(g.secondaryColor ?? palOverride.secondary, basePalette.secondary);
  const accentColor = safeColorHex(g.accentColor ?? palOverride.accent, basePalette.accent);
  const emissiveColor = safeColorHex(g.emissiveColor ?? palOverride.emissive ?? accentColor, basePalette.emissive);
  const emissiveIntensity = clamp(
    Number.isFinite(Number(g.emissiveIntensity)) ? Number(g.emissiveIntensity) : 1.65,
    0,
    MAX_AGENT_EMISSIVE_INTENSITY,
  );

  const visorStyle = AGENT_VISORS.includes(g.visor) ? g.visor : 'pixel';
  const antennaStyle = AGENT_ANTENNAS.includes(g.antenna) ? g.antenna : AGENT_ANTENNAS[h2 % AGENT_ANTENNAS.length];
  const backpackStyle = AGENT_BACKPACKS.includes(g.backpack) ? g.backpack : AGENT_BACKPACKS[h3 % AGENT_BACKPACKS.length];
  const avatarScale = clamp(Number(g.scale) || 1, 0.75, 1.35);

  const presetKey = typeof g.accessory === 'string' && Object.prototype.hasOwnProperty.call(AGENT_ACCESSORY_PRESETS, g.accessory)
    ? g.accessory
    : 'none';
  const presetPrims = AGENT_ACCESSORY_PRESETS[presetKey] || [];
  const customInput = Array.isArray(g.attachments)
    ? g.attachments
    : (Array.isArray(g.customAttachments) ? g.customAttachments : (Array.isArray(g.primitives) ? g.primitives : []));
  const rawAttachments = presetPrims.length ? [...presetPrims, ...customInput] : customInput;
  const validation = validateAgentAttachments(rawAttachments);
  const hasL1Overrides = Boolean(
    g.palette || g.primaryColor || g.secondaryColor || g.accentColor || g.emissiveColor
    || g.visor || g.antenna || g.backpack,
  );
  const tier = validation.accepted.length > 0 ? 'L2' : (hasL1Overrides ? 'L1' : 'L0');

  const root = new THREE.Group();
  root.name = `agent-piblo-${agentId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24)}`;
  root.scale.setScalar(avatarScale);

  const shellMat = new THREE.MeshStandardMaterial({ color: primaryColor, roughness: 0.24, metalness: 0.32 });
  const frameMat = new THREE.MeshStandardMaterial({ color: secondaryColor, roughness: 0.44, metalness: 0.45 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.28, metalness: 0.35 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: emissiveColor,
    emissive: emissiveColor,
    emissiveIntensity,
    roughness: 0.18,
    metalness: 0.1,
  });
  glowMat.userData.noWeather = true;

  // 清晰区分于真人的特征 #1：微弱地面悬浮光环
  const haloMat = new THREE.MeshBasicMaterial({
    color: emissiveColor,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  haloMat.userData.noWeather = true;
  const haloRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 32), haloMat);
  haloRing.rotation.x = -Math.PI / 2;
  haloRing.position.y = 0.05;
  haloRing.name = 'agent-halo-ring';
  root.add(haloRing);

  const hoverGroup = new THREE.Group();
  hoverGroup.name = 'agent-hover-body';
  root.add(hoverGroup);

  // Piblo 悬浮机身（圆润胶囊底座 + 胸口能量核）
  const baseThruster = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.11, 0.14, 16), frameMat);
  baseThruster.position.y = 0.34;
  const thrusterGlow = new THREE.Mesh(new THREE.CircleGeometry(0.1, 14), haloMat);
  thrusterGlow.rotation.x = Math.PI / 2;
  thrusterGlow.position.y = 0.265;
  hoverGroup.add(baseThruster, thrusterGlow);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.28, 0.34, 8, 16), shellMat);
  torso.position.y = 0.78;
  torso.castShadow = true;
  hoverGroup.add(torso);

  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.285, 0.032, 8, 20), frameMat);
  belt.rotation.x = Math.PI / 2;
  belt.position.y = 0.68;
  hoverGroup.add(belt);

  const chestCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), glowMat);
  chestCore.position.set(0, 0.86, 0.26);
  hoverGroup.add(chestCore);

  // 悬浮小臂（无刚性肩膀连杆，强调 AI 机甲辨识度）
  const podGeo = new THREE.CapsuleGeometry(0.065, 0.2, 6, 10);
  const leftPod = new THREE.Mesh(podGeo, shellMat);
  leftPod.position.set(-0.4, 0.78, 0.02);
  leftPod.castShadow = true;
  const rightPod = new THREE.Mesh(podGeo, shellMat);
  rightPod.position.set(0.4, 0.78, 0.02);
  rightPod.castShadow = true;
  hoverGroup.add(leftPod, rightPod);

  // 头部 + 面罩底板
  const headGroup = new THREE.Group();
  headGroup.position.y = 1.38;
  hoverGroup.add(headGroup);

  const headShell = new THREE.Mesh(new THREE.SphereGeometry(0.29, 20, 16), shellMat);
  headShell.scale.set(1.06, 0.94, 0.98);
  headShell.castShadow = true;
  headGroup.add(headShell);

  const facePlate = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.19, 0.12), frameMat);
  facePlate.position.set(0, 0.01, 0.21);
  headGroup.add(facePlate);

  // L1 护目镜（visor，默认图 2/图 3 像素双圆角方眼 + 微笑弧）
  if (visorStyle === 'pixel') {
    const eyeGeo = new THREE.BoxGeometry(0.072, 0.088, 0.035);
    const eyeL = new THREE.Mesh(eyeGeo, glowMat);
    eyeL.position.set(-0.09, 0.02, 0.268);
    const eyeR = new THREE.Mesh(eyeGeo, glowMat);
    eyeR.position.set(0.09, 0.02, 0.268);
    const smile = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.011, 6, 12, Math.PI), glowMat);
    smile.rotation.z = Math.PI;
    smile.position.set(0, -0.025, 0.268);
    headGroup.add(eyeL, eyeR, smile);
  } else if (visorStyle === 'cyclops') {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 12), glowMat);
    eye.position.set(0, 0.01, 0.255);
    headGroup.add(eye);
  } else if (visorStyle === 'dual') {
    const eyeGeo = new THREE.SphereGeometry(0.052, 12, 10);
    const eyeL = new THREE.Mesh(eyeGeo, glowMat);
    eyeL.position.set(-0.095, 0.01, 0.265);
    const eyeR = new THREE.Mesh(eyeGeo, glowMat);
    eyeR.position.set(0.095, 0.01, 0.265);
    headGroup.add(eyeL, eyeR);
  } else if (visorStyle === 'chevron') {
    const vL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.045, 0.04), glowMat);
    vL.position.set(-0.07, 0.01, 0.27);
    vL.rotation.z = -0.22;
    const vR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.045, 0.04), glowMat);
    vR.position.set(0.07, 0.01, 0.27);
    vR.rotation.z = 0.22;
    headGroup.add(vL, vR);
  } else {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.075, 0.045), glowMat);
    bar.position.set(0, 0.01, 0.265);
    headGroup.add(bar);
  }

  // 清晰区分于真人的特征 #2：头顶天线（L1 参数化）
  const antennaGroup = new THREE.Group();
  antennaGroup.position.y = 0.27;
  headGroup.add(antennaGroup);

  if (antennaStyle === 'twin') {
    const stemGeo = new THREE.CylinderGeometry(0.016, 0.022, 0.26, 8);
    const tipGeo = new THREE.SphereGeometry(0.042, 10, 10);
    for (const side of [-1, 1]) {
      const stem = new THREE.Mesh(stemGeo, frameMat);
      stem.position.set(side * 0.11, 0.11, 0);
      stem.rotation.z = -side * 0.22;
      const tip = new THREE.Mesh(tipGeo, glowMat);
      tip.position.set(side * 0.14, 0.24, 0);
      antennaGroup.add(stem, tip);
    }
  } else if (antennaStyle === 'halo') {
    const crownHalo = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.022, 8, 22), glowMat);
    crownHalo.rotation.x = Math.PI / 2;
    crownHalo.position.y = 0.16;
    antennaGroup.add(crownHalo);
  } else if (antennaStyle === 'dish') {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.18, 8), frameMat);
    stem.position.y = 0.08;
    const dish = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.08, 14), accentMat);
    dish.rotation.x = Math.PI + 0.35;
    dish.position.set(0, 0.18, 0.02);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 10), glowMat);
    tip.position.set(0, 0.23, 0.05);
    antennaGroup.add(stem, dish, tip);
  } else {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.024, 0.28, 8), frameMat);
    stem.position.y = 0.12;
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 10), glowMat);
    tip.position.y = 0.27;
    antennaGroup.add(stem, tip);
  }

  // L1 背饰（backpack）
  if (backpackStyle === 'thruster') {
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.16), frameMat);
    pack.position.set(0, 0.84, -0.32);
    const nozzleGeo = new THREE.CylinderGeometry(0.055, 0.075, 0.14, 10);
    const nL = new THREE.Mesh(nozzleGeo, accentMat);
    nL.position.set(-0.09, 0.65, -0.34);
    const nR = new THREE.Mesh(nozzleGeo, accentMat);
    nR.position.set(0.09, 0.65, -0.34);
    hoverGroup.add(pack, nL, nR);
  } else if (backpackStyle === 'fin') {
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.48, 4), accentMat);
    fin.position.set(0, 0.94, -0.33);
    fin.rotation.x = -0.38;
    hoverGroup.add(fin);
  } else if (backpackStyle === 'core') {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.026, 8, 18), glowMat);
    ring.position.set(0, 0.88, -0.34);
    hoverGroup.add(ring);
  }

  // L2 受控程序化自定义挂件数组
  const customGroup = new THREE.Group();
  customGroup.name = 'agent-l2-attachments';
  hoverGroup.add(customGroup);

  for (let i = 0; i < validation.accepted.length; i++) {
    const spec = validation.accepted[i];
    const built = buildPrimitiveGeometry(spec.shape, spec.size);
    if (!built) continue;
    const mat = new THREE.MeshStandardMaterial({
      color: spec.color,
      roughness: spec.roughness,
      metalness: spec.metalness,
      ...(spec.emissive && spec.emissiveIntensity > 0
        ? { emissive: spec.emissive, emissiveIntensity: spec.emissiveIntensity }
        : {}),
    });
    if (spec.emissive && spec.emissiveIntensity > 0) {
      mat.userData.noWeather = true;
    }
    const mesh = new THREE.Mesh(built.geo, mat);
    mesh.position.set(spec.position[0], spec.position[1], spec.position[2]);
    mesh.rotation.set(spec.rotation[0], spec.rotation[1], spec.rotation[2]);
    mesh.castShadow = true;
    mesh.name = `l2-prim-${i}-${spec.shape}`;
    customGroup.add(mesh);
  }

  const api = {
    update(dt = 0, elapsed = 0, { reducedMotion = isReducedMotionDefault() } = {}) {
      if (reducedMotion) {
        hoverGroup.position.y = 0;
        haloRing.rotation.z = 0;
        haloMat.opacity = 0.42;
        return;
      }
      hoverGroup.position.y = Math.sin(elapsed * 2.4 + (h0 & 15)) * 0.075;
      haloRing.rotation.z = elapsed * 0.55;
      haloMat.opacity = 0.32 + 0.14 * (0.5 + 0.5 * Math.sin(elapsed * 2.4));
    },
    getGenome() {
      return {
        agentId,
        tier,
        palette: {
          primary: primaryColor,
          secondary: secondaryColor,
          accent: accentColor,
          emissive: emissiveColor,
        },
        visor: visorStyle,
        antenna: antennaStyle,
        backpack: backpackStyle,
        scale: avatarScale,
        emissiveIntensity,
        attachmentCount: validation.accepted.length,
      };
    },
    dispose() {
      disposeAvatar(root);
    },
  };

  root.userData.avatarKind = 'agent';
  root.userData.agentId = agentId;
  root.userData.validation = {
    tier,
    primitiveCount: validation.accepted.length,
    rejectedCount: validation.rejectedCount,
    maxPrimitives: MAX_AGENT_CUSTOM_PRIMITIVES,
    maxExtentMeters: MAX_AGENT_ATTACHMENT_EXTENT,
    maxEmissiveIntensity: MAX_AGENT_EMISSIVE_INTENSITY,
    warnings: validation.warnings,
  };
  root.userData.avatarApi = api;
  root.userData.dispose = api.dispose;
  return root;
}

// ============================================================================
// 方案 L：500 Agent Avatar 跨实例共享几何模板池 + 3 级距离 LOD 合批渲染器
// 预算红线（v5 规范）：500 同屏 Agent -> DrawCalls <= 16，总三角面 <= 37,168
// ============================================================================

function mergeTemplateGeometries(parts) {
  const prepared = [];
  let totalVerts = 0;
  let totalIndices = 0;

  for (const part of parts) {
    const src = part.geo;
    const posAttr = src.attributes.position;
    if (!posAttr) continue;
    const g = src.clone();
    if (part.scale) g.scale(part.scale[0], part.scale[1], part.scale[2]);
    if (part.rot) {
      if (part.rot[0]) g.rotateX(part.rot[0]);
      if (part.rot[1]) g.rotateY(part.rot[1]);
      if (part.rot[2]) g.rotateZ(part.rot[2]);
    }
    if (part.pos) g.translate(part.pos[0], part.pos[1], part.pos[2]);
    if (!g.attributes.normal) g.computeVertexNormals();
    const vCount = g.attributes.position.count;
    const idx = g.index;
    const iCount = idx ? idx.count : vCount;
    prepared.push({ g, vCount, iCount, idx });
    totalVerts += vCount;
    totalIndices += iCount;
    src.dispose();
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const indices = totalVerts > 65535 ? new Uint32Array(totalIndices) : new Uint16Array(totalIndices);

  let vOffset = 0;
  let iOffset = 0;
  for (const { g, vCount, iCount, idx } of prepared) {
    positions.set(g.attributes.position.array, vOffset * 3);
    normals.set(g.attributes.normal.array, vOffset * 3);
    if (idx) {
      const arr = idx.array;
      for (let i = 0; i < iCount; i++) indices[iOffset + i] = arr[i] + vOffset;
    } else {
      for (let i = 0; i < vCount; i++) indices[iOffset + i] = vOffset + i;
    }
    vOffset += vCount;
    iOffset += iCount;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingSphere();
  merged.userData.sharedTemplate = true;
  return merged;
}

function geometryTriangleCount(geo) {
  if (!geo) return 0;
  if (geo.index) return Math.floor(geo.index.count / 3);
  const pos = geo.attributes?.position;
  return pos ? Math.floor(pos.count / 3) : 0;
}

let _sharedCrowdTemplates = null;

export function getSharedAgentTemplates() {
  if (_sharedCrowdTemplates) return _sharedCrowdTemplates;

  // Near LOD（每 Agent 4 个共享模板合批，合计约 600 tris，远低于 2,000 tris 单体预算）
  const nearShell = mergeTemplateGeometries([
    { geo: new THREE.CapsuleGeometry(0.28, 0.34, 4, 10), pos: [0, 0.78, 0] },
    { geo: new THREE.SphereGeometry(0.29, 10, 8), pos: [0, 1.38, 0], scale: [1.06, 0.94, 0.98] },
    { geo: new THREE.CapsuleGeometry(0.065, 0.2, 3, 6), pos: [-0.4, 0.78, 0.02] },
    { geo: new THREE.CapsuleGeometry(0.065, 0.2, 3, 6), pos: [0.4, 0.78, 0.02] },
  ]);
  const nearFrame = mergeTemplateGeometries([
    { geo: new THREE.CylinderGeometry(0.16, 0.11, 0.14, 10), pos: [0, 0.34, 0] },
    { geo: new THREE.TorusGeometry(0.285, 0.032, 6, 12), pos: [0, 0.68, 0], rot: [Math.PI / 2, 0, 0] },
    { geo: new THREE.BoxGeometry(0.42, 0.19, 0.12), pos: [0, 1.39, 0.21] },
    { geo: new THREE.CylinderGeometry(0.018, 0.024, 0.28, 6), pos: [0, 1.77, 0] },
    { geo: new THREE.BoxGeometry(0.3, 0.32, 0.14), pos: [0, 0.84, -0.32] },
  ]);
  const nearGlow = mergeTemplateGeometries([
    { geo: new THREE.BoxGeometry(0.34, 0.075, 0.045), pos: [0, 1.39, 0.265] },
    { geo: new THREE.OctahedronGeometry(0.085, 0), pos: [0, 0.86, 0.26] },
    { geo: new THREE.SphereGeometry(0.048, 8, 6), pos: [0, 1.92, 0] },
  ]);
  const nearHalo = mergeTemplateGeometries([
    { geo: new THREE.RingGeometry(0.42, 0.5, 16), pos: [0, 0.05, 0], rot: [-Math.PI / 2, 0, 0] },
  ]);

  // Mid LOD（每 Agent 3 个共享模板合批，合计 <= 256 tris）
  const midShell = mergeTemplateGeometries([
    { geo: new THREE.CylinderGeometry(0.26, 0.22, 0.72, 8), pos: [0, 0.78, 0] },
    { geo: new THREE.SphereGeometry(0.28, 8, 6), pos: [0, 1.38, 0] },
  ]);
  const midGlow = mergeTemplateGeometries([
    { geo: new THREE.BoxGeometry(0.34, 0.08, 0.05), pos: [0, 1.39, 0.26] },
    { geo: new THREE.OctahedronGeometry(0.055, 0), pos: [0, 1.88, 0] },
  ]);
  const midHalo = mergeTemplateGeometries([
    { geo: new THREE.RingGeometry(0.42, 0.5, 8), pos: [0, 0.05, 0], rot: [-Math.PI / 2, 0, 0] },
  ]);

  // Far LOD（每 Agent 1 个 2-tris 远景代理，440 个仅 880 tris、1 DrawCall）
  const farProxy = mergeTemplateGeometries([
    { geo: new THREE.PlaneGeometry(0.72, 1.55), pos: [0, 0.92, 0] },
  ]);

  _sharedCrowdTemplates = {
    nearShell,
    nearFrame,
    nearGlow,
    nearHalo,
    midShell,
    midGlow,
    midHalo,
    farProxy,
    triCounts: {
      near: geometryTriangleCount(nearShell) + geometryTriangleCount(nearFrame) + geometryTriangleCount(nearGlow) + geometryTriangleCount(nearHalo),
      mid: geometryTriangleCount(midShell) + geometryTriangleCount(midGlow) + geometryTriangleCount(midHalo),
      far: geometryTriangleCount(farProxy),
    },
  };
  return _sharedCrowdTemplates;
}

function resolveAgentColors(agentId, genome = {}) {
  const g = genome && typeof genome === 'object' ? genome : {};
  const h0 = hashString(agentId || g.agentId || g.id || 'piblo-0');
  const basePalette = AGENT_PALETTES[h0 % AGENT_PALETTES.length];
  const pal = g.palette && typeof g.palette === 'object' ? g.palette : {};
  const primary = safeColorHex(g.primaryColor ?? pal.primary, basePalette.primary);
  const secondary = safeColorHex(g.secondaryColor ?? pal.secondary, basePalette.secondary);
  const accent = safeColorHex(g.accentColor ?? pal.accent, basePalette.accent);
  const emissive = safeColorHex(g.emissiveColor ?? pal.emissive ?? accent, basePalette.emissive);
  return { primary, secondary, emissive, hash: h0 };
}

/**
 * 500 同屏 Agent 跨实例合批渲染器（3 级距离 LOD：12 近 / 48 中 / 440 远）。
 * 硬预算：DrawCalls <= 16（实际最多 8），总三角面 <= 37,168；60fps 热路径零分配。
 */
export function createAgentCrowdRenderer(scene, {
  maxAgents = 512,
  nearBudget = 12,
  midBudget = 48,
  nearDist = 26,
  midDist = 78,
} = {}) {
  const templates = getSharedAgentTemplates();
  const capNear = Math.max(1, Math.min(maxAgents, nearBudget));
  const capMid = Math.max(1, Math.min(maxAgents, midBudget));
  const capFar = Math.max(1, maxAgents);
  const nearDistSq = nearDist * nearDist;
  const midDistSq = midDist * midDist;

  const root = new THREE.Group();
  root.name = 'agent-crowd-instanced-root';
  if (scene && typeof scene.add === 'function') scene.add(root);

  const materials = {
    nearShell: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.24, metalness: 0.32 }),
    nearFrame: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.44, metalness: 0.45 }),
    nearGlow: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
    nearHalo: new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }),
    midShell: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.3, metalness: 0.28 }),
    midGlow: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
    midHalo: new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }),
    farProxy: new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide }),
  };
  materials.nearGlow.userData.noWeather = true;
  materials.nearHalo.userData.noWeather = true;
  materials.midGlow.userData.noWeather = true;
  materials.midHalo.userData.noWeather = true;
  materials.farProxy.userData.noWeather = true;

  function makeInstanced(geo, mat, capacity, name, castShadow = false) {
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.name = name;
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);
    return mesh;
  }

  const meshes = {
    nearShell: makeInstanced(templates.nearShell, materials.nearShell, capNear, 'crowd-near-shell', true),
    nearFrame: makeInstanced(templates.nearFrame, materials.nearFrame, capNear, 'crowd-near-frame', false),
    nearGlow: makeInstanced(templates.nearGlow, materials.nearGlow, capNear, 'crowd-near-glow', false),
    nearHalo: makeInstanced(templates.nearHalo, materials.nearHalo, capNear, 'crowd-near-halo', false),
    midShell: makeInstanced(templates.midShell, materials.midShell, capMid, 'crowd-mid-shell', false),
    midGlow: makeInstanced(templates.midGlow, materials.midGlow, capMid, 'crowd-mid-glow', false),
    midHalo: makeInstanced(templates.midHalo, materials.midHalo, capMid, 'crowd-mid-halo', false),
    farProxy: makeInstanced(templates.farProxy, materials.farProxy, capFar, 'crowd-far-proxy', false),
  };

  const agents = new Map(); // id -> record
  let agentList = [];
  let listDirty = false;
  let lastNearCount = 0;
  let lastMidCount = 0;
  let lastFarCount = 0;

  // 预分配复用临时对象，确保 update() 60fps 热路径零分配
  const _camPos = new THREE.Vector3();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _mat4 = new THREE.Matrix4();
  const _haloMat4 = new THREE.Matrix4();
  const _haloQuat = new THREE.Quaternion();
  const _haloEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  function upsertAgent(id, spec = {}) {
    const key = String(id || spec.agentId || '');
    if (!key) return null;
    let rec = agents.get(key);
    const posArr = Array.isArray(spec.position) ? spec.position : null;
    const x = posArr ? (Number(posArr[0]) || 0) : (Number(spec.x) || 0);
    const y = posArr ? (Number(posArr[1]) || 0) : (Number(spec.y) || 0);
    const z = posArr ? (Number(posArr[2]) || 0) : (Number(spec.z) || 0);
    const rotY = Number(spec.rotationY) || 0;
    const scale = clamp(Number(spec.scale) || 1, 0.75, 1.35);

    if (!rec) {
      if (agents.size >= maxAgents) return null;
      const colors = resolveAgentColors(spec.agentId || key, spec.genome);
      rec = {
        id: key,
        agentId: String(spec.agentId || key),
        x,
        y,
        z,
        rotationY: rotY,
        scale,
        phase: Number.isFinite(spec.phase) ? spec.phase : (colors.hash & 255) * 0.025,
        primaryColor: new THREE.Color(colors.primary),
        secondaryColor: new THREE.Color(colors.secondary),
        emissiveColor: new THREE.Color(colors.emissive),
        distSq: 0,
      };
      agents.set(key, rec);
      listDirty = true;
    } else {
      rec.x = x;
      rec.y = y;
      rec.z = z;
      rec.rotationY = rotY;
      rec.scale = scale;
      if (spec.genome) {
        const colors = resolveAgentColors(spec.agentId || rec.agentId, spec.genome);
        rec.primaryColor.set(colors.primary);
        rec.secondaryColor.set(colors.secondary);
        rec.emissiveColor.set(colors.emissive);
      }
    }
    return rec;
  }

  function removeAgent(id) {
    if (agents.delete(String(id))) {
      listDirty = true;
      return true;
    }
    return false;
  }

  function clear() {
    agents.clear();
    agentList = [];
    listDirty = false;
    lastNearCount = 0;
    lastMidCount = 0;
    lastFarCount = 0;
    for (const m of Object.values(meshes)) {
      m.count = 0;
      m.visible = false;
    }
  }

  function compareDistSq(a, b) {
    return a.distSq - b.distSq;
  }

  function update(dt = 0, elapsed = 0, cameraOrPos = null, { reducedMotion = isReducedMotionDefault() } = {}) {
    if (listDirty) {
      agentList = Array.from(agents.values());
      listDirty = false;
    }
    const total = agentList.length;
    if (total === 0) {
      if (lastNearCount || lastMidCount || lastFarCount) clear();
      return;
    }

    if (cameraOrPos?.position) _camPos.copy(cameraOrPos.position);
    else if (cameraOrPos && Number.isFinite(cameraOrPos.x)) _camPos.set(cameraOrPos.x, cameraOrPos.y || 0, cameraOrPos.z || 0);
    else _camPos.set(0, 0, 0);

    for (let i = 0; i < total; i++) {
      const a = agentList[i];
      const dx = a.x - _camPos.x;
      const dy = a.y - _camPos.y;
      const dz = a.z - _camPos.z;
      a.distSq = dx * dx + dy * dy + dz * dz;
    }
    if (total > 1) agentList.sort(compareDistSq);

    let nearCount = 0;
    let midCount = 0;
    let farCount = 0;

    for (let i = 0; i < total; i++) {
      const a = agentList[i];
      const s = a.scale;
      const bob = reducedMotion ? 0 : Math.sin(elapsed * 2.4 + a.phase) * 0.075;
      const yaw = reducedMotion ? a.rotationY : a.rotationY + Math.sin(elapsed * 0.65 + a.phase) * 0.35;

      // 3 级 LOD 分桶：近景 <= capNear 且距离合格（或总数 <= capNear 直接进近景），中景 <= capMid，其余远景
      if (nearCount < capNear && (a.distSq <= nearDistSq || total <= capNear)) {
        const idx = nearCount++;
        _pos.set(a.x, a.y + bob, a.z);
        _euler.set(0, yaw, 0);
        _quat.setFromEuler(_euler);
        _scale.set(s, s, s);
        _mat4.compose(_pos, _quat, _scale);

        meshes.nearShell.setMatrixAt(idx, _mat4);
        meshes.nearFrame.setMatrixAt(idx, _mat4);
        meshes.nearGlow.setMatrixAt(idx, _mat4);

        _pos.set(a.x, a.y, a.z);
        _haloEuler.set(0, reducedMotion ? 0 : elapsed * 0.55 + a.phase, 0);
        _haloQuat.setFromEuler(_haloEuler);
        _haloMat4.compose(_pos, _haloQuat, _scale);
        meshes.nearHalo.setMatrixAt(idx, _haloMat4);

        meshes.nearShell.setColorAt(idx, a.primaryColor);
        meshes.nearFrame.setColorAt(idx, a.secondaryColor);
        meshes.nearGlow.setColorAt(idx, a.emissiveColor);
        meshes.nearHalo.setColorAt(idx, a.emissiveColor);
      } else if (midCount < capMid && a.distSq <= midDistSq) {
        const idx = midCount++;
        _pos.set(a.x, a.y + bob, a.z);
        _euler.set(0, yaw, 0);
        _quat.setFromEuler(_euler);
        _scale.set(s, s, s);
        _mat4.compose(_pos, _quat, _scale);

        meshes.midShell.setMatrixAt(idx, _mat4);
        meshes.midGlow.setMatrixAt(idx, _mat4);

        _pos.set(a.x, a.y, a.z);
        _haloQuat.identity();
        _haloMat4.compose(_pos, _haloQuat, _scale);
        meshes.midHalo.setMatrixAt(idx, _haloMat4);

        meshes.midShell.setColorAt(idx, a.primaryColor);
        meshes.midGlow.setColorAt(idx, a.emissiveColor);
        meshes.midHalo.setColorAt(idx, a.emissiveColor);
      } else if (farCount < capFar) {
        const idx = farCount++;
        const billboardYaw = Math.atan2(_camPos.x - a.x, _camPos.z - a.z);
        _pos.set(a.x, a.y, a.z);
        _euler.set(0, billboardYaw, 0);
        _quat.setFromEuler(_euler);
        _scale.set(s, s, s);
        _mat4.compose(_pos, _quat, _scale);

        meshes.farProxy.setMatrixAt(idx, _mat4);
        meshes.farProxy.setColorAt(idx, a.emissiveColor);
      }
    }

    const syncBucket = (mesh, count) => {
      mesh.count = count;
      mesh.visible = count > 0;
      if (count > 0) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    };

    syncBucket(meshes.nearShell, nearCount);
    syncBucket(meshes.nearFrame, nearCount);
    syncBucket(meshes.nearGlow, nearCount);
    syncBucket(meshes.nearHalo, nearCount);
    syncBucket(meshes.midShell, midCount);
    syncBucket(meshes.midGlow, midCount);
    syncBucket(meshes.midHalo, midCount);
    syncBucket(meshes.farProxy, farCount);

    lastNearCount = nearCount;
    lastMidCount = midCount;
    lastFarCount = farCount;
  }

  function getStats() {
    const drawCalls = (lastNearCount > 0 ? 4 : 0) + (lastMidCount > 0 ? 3 : 0) + (lastFarCount > 0 ? 1 : 0);
    const triangles = lastNearCount * templates.triCounts.near
      + lastMidCount * templates.triCounts.mid
      + lastFarCount * templates.triCounts.far;
    return {
      agentCount: agents.size,
      nearCount: lastNearCount,
      midCount: lastMidCount,
      farCount: lastFarCount,
      drawCalls,
      triangles,
      uniqueGeometries: 8,
      uniqueMaterials: 8,
      maxDrawCallBudget: 16,
      maxTriangleBudget: 37168,
    };
  }

  function dispose() {
    clear();
    for (const m of Object.values(meshes)) {
      root.remove(m);
      m.dispose?.();
    }
    for (const mat of Object.values(materials)) {
      mat.dispose();
    }
    if (scene && typeof scene.remove === 'function') scene.remove(root);
  }

  return {
    root,
    upsertAgent,
    removeAgent,
    clear,
    update,
    getStats,
    dispose,
  };
}
