// 程序化风格化海滨跑车节点（万物皆可由 Agent 声明式 Build，且在 Play 模式下可直接上车驾驶）。
// 遵循 CONTRACT.md 节点模块规范：导出 PARAMS / footprint / build / update。
export const PARAMS = [
  { key: 'style', label: '车型', type: 'select', default: 'convertible', options: [
    ['convertible', '海滨敞篷'], ['coupe', '霓虹轿跑'], ['buggy', '沙滩越野'],
  ] },
  { key: 'bodyColor', label: '车身色', type: 'color', default: '#ff5c8a' },
  { key: 'accentColor', label: '内饰/条纹色', type: 'color', default: '#f7efe3' },
  { key: 'neonColor', label: '底盘霓虹色', type: 'color', default: '#2ee6ff' },
  { key: 'neonOn', label: '霓虹底灯', type: 'boolean', default: true },
  { key: 'maxSpeed', label: '最高速(m/s)', type: 'number', min: 12, max: 42, step: 1, default: 26 },
  { key: 'drivable', label: '允许驾驶', type: 'boolean', default: true },
];

export function footprint() {
  return 2.4;
}

function makeMat(THREE, opts) {
  return new THREE.MeshStandardMaterial(opts);
}

export function build(params = {}, { THREE } = {}) {
  const style = params.style || 'convertible';
  const bodyColor = params.bodyColor || '#ff5c8a';
  const accentColor = params.accentColor || '#f7efe3';
  const neonColor = params.neonColor || '#2ee6ff';
  const neonOn = params.neonOn !== false;

  const root = new THREE.Group();
  root.name = `vehicle-${style}`;
  root.userData.isVehicle = true;
  root.userData.drivable = params.drivable !== false;
  root.userData.maxSpeed = Number.isFinite(params.maxSpeed) ? params.maxSpeed : 26;

  const bodyMat = makeMat(THREE, { color: bodyColor, roughness: 0.24, metalness: 0.35 });
  const accentMat = makeMat(THREE, { color: accentColor, roughness: 0.55, metalness: 0.08 });
  const darkMat = makeMat(THREE, { color: '#1b1d24', roughness: 0.65, metalness: 0.25 });
  const chromeMat = makeMat(THREE, { color: '#dce4ec', roughness: 0.18, metalness: 0.85 });
  const glassMat = makeMat(THREE, { color: '#7bd8f5', roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.55 });
  const headlightMat = makeMat(THREE, { color: '#fff8e6', emissive: '#ffe9b8', emissiveIntensity: 2.2, roughness: 0.2 });
  const taillightMat = makeMat(THREE, { color: '#ff3358', emissive: '#ff244c', emissiveIntensity: 2.5, roughness: 0.2 });
  const neonMat = makeMat(THREE, {
    color: neonColor,
    emissive: neonColor,
    emissiveIntensity: neonOn ? 2.6 : 0,
    roughness: 0.2,
  });
  neonMat.userData.noWeather = true;
  headlightMat.userData.noWeather = true;
  taillightMat.userData.noWeather = true;

  // 底盘与车体主体（朝向 +Z 为车头）
  const chassis = new THREE.Group();
  chassis.name = 'vehicle-chassis';
  root.add(chassis);

  const lowerW = style === 'buggy' ? 1.82 : 1.94;
  const lowerL = style === 'buggy' ? 3.7 : 4.25;
  const lowerH = style === 'buggy' ? 0.42 : 0.48;

  const lower = new THREE.Mesh(new THREE.BoxGeometry(lowerW, lowerH, lowerL), bodyMat);
  lower.position.set(0, 0.52, 0);
  lower.castShadow = lower.receiveShadow = true;
  lower.name = 'body-lower';
  chassis.add(lower);

  // 引擎盖微倾前鼻
  const hood = new THREE.Mesh(new THREE.BoxGeometry(lowerW - 0.14, 0.22, lowerL * 0.36), bodyMat);
  hood.position.set(0, 0.80, lowerL * 0.26);
  hood.rotation.x = 0.08;
  hood.castShadow = hood.receiveShadow = true;
  chassis.add(hood);

  // 贯穿复古白色赛车条纹
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.03, lowerL - 0.08), accentMat);
  stripe.position.set(0, 0.77, 0);
  chassis.add(stripe);

  // 车尾行李箱与扰流翼
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(lowerW - 0.14, 0.20, lowerL * 0.26), bodyMat);
  rearDeck.position.set(0, 0.80, -lowerL * 0.32);
  rearDeck.castShadow = rearDeck.receiveShadow = true;
  chassis.add(rearDeck);

  if (style === 'coupe') {
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(lowerW - 0.34, 0.56, lowerL * 0.42), bodyMat);
    cabin.position.set(0, 1.04, -0.18);
    cabin.castShadow = true;
    chassis.add(cabin);

    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(lowerW - 0.1, 0.06, 0.28), darkMat);
    spoiler.position.set(0, 1.02, -lowerL * 0.46);
    chassis.add(spoiler);
  } else {
    // 敞篷座舱凹槽 + 双座椅 + 防滚架
    const seatGeo = new THREE.BoxGeometry(0.56, 0.48, 0.44);
    for (const sx of [-0.42, 0.42]) {
      const seat = new THREE.Mesh(seatGeo, accentMat);
      seat.position.set(sx, 0.94, -0.35);
      seat.castShadow = true;
      chassis.add(seat);
    }
    const dash = new THREE.Mesh(new THREE.BoxGeometry(lowerW - 0.28, 0.24, 0.36), darkMat);
    dash.position.set(0, 0.88, 0.52);
    chassis.add(dash);

    const rollbar = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.045, 8, 20, Math.PI), chromeMat);
    rollbar.position.set(0, 0.82, -0.68);
    chassis.add(rollbar);
  }

  // 斜向前挡风玻璃
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(lowerW - 0.26, 0.50, 0.06), glassMat);
  windshield.position.set(0, 1.04, 0.62);
  windshield.rotation.x = -0.52;
  chassis.add(windshield);

  // 前后保险杠
  const bumperGeo = new THREE.BoxGeometry(lowerW + 0.06, 0.16, 0.18);
  const frontBumper = new THREE.Mesh(bumperGeo, chromeMat);
  frontBumper.position.set(0, 0.38, lowerL * 0.5 + 0.04);
  chassis.add(frontBumper);
  const rearBumper = new THREE.Mesh(bumperGeo, chromeMat);
  rearBumper.position.set(0, 0.38, -lowerL * 0.5 - 0.04);
  chassis.add(rearBumper);

  // 双车头灯 & 复古贯穿式霓虹尾灯
  const hlGeo = new THREE.BoxGeometry(0.36, 0.14, 0.08);
  for (const sx of [-0.62, 0.62]) {
    const hl = new THREE.Mesh(hlGeo, headlightMat);
    hl.position.set(sx, 0.60, lowerL * 0.5 + 0.01);
    chassis.add(hl);
  }
  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(lowerW - 0.26, 0.12, 0.08), taillightMat);
  tailBar.position.set(0, 0.62, -lowerL * 0.5 - 0.01);
  chassis.add(tailBar);

  // 底盘霓虹灯带（零额外阴影开销，靠自发光 + Bloom 营造海滨夜色）
  const underNeon = new THREE.Mesh(new THREE.BoxGeometry(lowerW - 0.32, 0.05, lowerL - 0.65), neonMat);
  underNeon.position.set(0, 0.24, 0);
  underNeon.visible = neonOn;
  underNeon.name = 'vehicle-neon';
  chassis.add(underNeon);

  // 4 个独立轮组（供 Play 模式旋转与前轮转向）
  const wheels = [];
  const wheelR = style === 'buggy' ? 0.42 : 0.36;
  const wheelW = 0.26;
  const tireGeo = new THREE.CylinderGeometry(wheelR, wheelR, wheelW, 18);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(wheelR * 0.56, wheelR * 0.56, wheelW + 0.02, 12);
  rimGeo.rotateZ(Math.PI / 2);

  const zFront = lowerL * 0.32;
  const zRear = -lowerL * 0.32;
  const xTrack = lowerW * 0.5 + 0.02;
  const wheelSpecs = [
    { x: -xTrack, z: zFront, front: true },
    { x: xTrack, z: zFront, front: true },
    { x: -xTrack, z: zRear, front: false },
    { x: xTrack, z: zRear, front: false },
  ];
  for (const spec of wheelSpecs) {
    const pivot = new THREE.Group();
    pivot.position.set(spec.x, wheelR, spec.z);
    const spinGroup = new THREE.Group();
    const tire = new THREE.Mesh(tireGeo, darkMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(rimGeo, chromeMat);
    spinGroup.add(tire, rim);
    pivot.add(spinGroup);
    root.add(pivot);
    wheels.push({ pivot, spinGroup, front: spec.front, radius: wheelR });
  }

  root.userData.wheels = wheels;
  root.userData.chassis = chassis;
  root.userData.underNeon = underNeon;
  return root;
}
