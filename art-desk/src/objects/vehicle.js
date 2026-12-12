import { mergeStaticGroupByMaterial } from '../kit/modeling/merge-by-material.js';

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

// Closed octagonal rings. End caps have separate vertices to maintain a
// crisp sill and bumper edge under grazing light.
function coachwork(THREE, width, length) {
  const rings = [
    [-1, 0.82, 0.295, 0.8], [-0.87, 0.99, 0.248, 0.883],
    [-0.59, 1.025, 0.23, 0.94], [-0.31, 0.965, 0.232, 0.76],
    [0.24, 0.965, 0.232, 0.76], [0.5, 1.025, 0.23, 0.895],
    [0.83, 0.965, 0.232, 0.82], [1, 0.8, 0.273, 0.682],
  ];
  const positions = [], indices = [];
  for (const [z, w, lo, hi] of rings) {
    const k = positions.length / 3;
    for (const [x, y] of [[0.86, lo], [1, lo + 0.105], [1, hi - 0.135], [0.785, hi],
      [-0.785, hi], [-1, hi - 0.135], [-1, lo + 0.105], [-0.86, lo]]) {
      positions.push(x * w * width, y, z * length);
    }
    if (k) for (let j = 0; j < 8; j++) {
      const a = k + j, b = k + (j + 1) % 8;
      indices.push(a - 8, b - 8, b, a - 8, b, a);
    }
  }
  for (const start of [0, (rings.length - 1) * 24]) {
    const k = positions.length / 3;
    positions.push(...positions.slice(start, start + 24));
    for (let j = 1; j < 7; j++) {
      if (start) indices.push(k, k + j, k + j + 1);
      else indices.push(k, k + j + 1, k + j);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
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

  const buggy = style === 'buggy';
  const coupe = style === 'coupe';
  const halfLength = buggy ? 1.85 : 2.125;
  const width = buggy ? 0.87 : 1;
  const dark = '#172031';
  const bright = '#c6d5d9';

  // UV.x indexes the four emission swatches. All opaque trim, lamps and seats
  // share a single body mesh even with different player-selected paint colours.
  const neon = new THREE.Color(neonColor);
  const palette = new THREE.DataTexture(new Uint8Array([
    0, 0, 0, 255, 255, 211, 125, 255, 255, 6, 15, 255,
    ...neon.toArray().map(v => neonOn ? Math.round(v * 255) : 0), 255,
  ]), 4, 1);
  palette.needsUpdate = true;
  const paint = makeMat(THREE, {
    vertexColors: true, roughness: 0.29, metalness: 0.27,
    emissive: 0xffffff, emissiveMap: palette, emissiveIntensity: 2,
  });
  const glass = makeMat(THREE, {
    color: '#5296ac', transparent: true, opacity: 0.52, depthWrite: false,
    roughness: 0.13, metalness: 0.26,
  });
  const chassis = new THREE.Group();
  chassis.name = 'vehicle-chassis';
  root.add(chassis);
  const panel = (geometry, color, x, y, z, pitch = 0, lamp = 0, material = paint) => {
    const tint = new THREE.Color(color);
    const count = geometry.attributes.position.count;
    const colors = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3);
    const uvs = new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2);
    for (let i = 0; i < count; i++) {
      colors.setXYZ(i, tint.r, tint.g, tint.b);
      uvs.setXY(i, (lamp + 0.5) / 4, 0.5);
    }
    geometry.setAttribute('color', colors);
    geometry.setAttribute('uv', uvs);
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x, y, z);
    part.rotation.x = pitch;
    part.castShadow = material !== glass;
    part.receiveShadow = true;
    chassis.add(part);
    return part;
  };
  const trim = (color, x, y, z, w, h, d, ...rest) =>
    panel(new THREE.BoxGeometry(w, h, d), color, x, y, z, ...rest);

  // +Z points forward. Cross sections narrow at the bumpers, flare around the
  // wheels and dip at the cockpit so a seated driver clears the roof.
  panel(coachwork(THREE, width, halfLength), bodyColor, 0, 0, 0);
  trim(dark, 0, 0.78, -0.13, 1.4, 0.035, 1.5);
  trim(accentColor, 0, 0.91, -0.56, 0.64, 0.49, 0.17, -0.14);
  trim(accentColor, 0, 1.17, -0.61, 0.42, 0.18, 0.15);
  trim(dark, 0, 0.858, 0.48, 1.35, 0.155, 0.28);
  const windscreenH = coupe ? 0.75 : 0.53;
  const windscreenY = 0.87 + windscreenH / 2;
  trim(bright, 0, windscreenY, 0.52, 1.45, windscreenH / 0.83, 0.042, -0.59, 0, glass);
  for (const side of [-1, 1]) {
    trim(dark, side * 0.73, windscreenY, 0.52, 0.044, windscreenH / 0.83, 0.05, -0.59);
    trim(bodyColor, side * 0.93, 0.94, 0.48, 0.25, 0.12, 0.15);
    trim(dark, side * width * 0.98, 0.3, 0, 0.075, 0.09, 1.78);
    trim('#fff9d5', side * 0.58, 0.602, halfLength, 0.38, 0.088, 0.04, 0, 1);
    trim('#fc2549', side * 0.553, 0.638, -halfLength - 0.013, 0.44, 0.065, 0.054, 0, 2);
    trim(bright, side * 0.54, 0.34, -halfLength - 0.018, 0.22, 0.082, 0.055);
  }
  trim(dark, 0, 0.64, -halfLength, 1.56, 0.18, 0.034);
  trim(dark, 0, 0.345, -halfLength, 1.44, 0.14, 0.034);
  trim(dark, 0, 0.425, halfLength, 1.18, 0.136, 0.03);
  trim(accentColor, 0, 0.514, -halfLength - 0.017, 0.34, 0.102, 0.024);
  trim(bodyColor, 0, 0.86, -halfLength + 0.18, 1.68, 0.068, 0.28);
  if (neonOn) trim(neonColor, 0, 0.234, 0, width * 1.82, 0.042, 2 * halfLength - 0.24, 0, 3);

  if (coupe) {
    trim(bodyColor, 0, 1.67, -0.28, 1.49, 0.11, 1.14);
    trim(bright, 0, 1.262, -1.03, 1.39, 0.806, 0.05, 0.5, 0, glass);
    for (const side of [-1, 1]) {
      trim(bodyColor, side * 0.71, 1.252, -1.035, 0.112, 0.845, 0.09, 0.5);
      trim(bright, side * 0.71, 1.225, -0.28, 0.035, 0.76, 1.04, 0, 0, glass);
      trim(dark, side * 0.52, 0.968, -1.86, 0.066, 0.232, 0.125);
    }
    trim(dark, 0, 1.094, -1.86, 1.74, 0.074, 0.22);
  } else {
    trim(bright, 0, 1.408, 0.345, 1.51, 0.036, 0.053);
    for (const side of [-1, 1]) {
      trim(bright, side * 0.41, 1.068, -0.775, 0.068, 0.423, 0.076);
    }
    trim(bright, 0, 1.28, -0.775, 0.884, 0.074, 0.076);
  }
  mergeStaticGroupByMaterial(THREE, chassis);
  for (const child of chassis.children) {
    if (child.material === glass) child.userData.noCastShadow = true;
    else child.geometry.addEventListener('dispose', () => palette.dispose());
  }

  // Use a single instanced wheel mesh while preserving the independent steer
  // and spin groups consumed by the existing vehicle controller.
  const radius = buggy ? 0.42 : 0.36;
  const track = width + 0.02;
  const wheelMat = makeMat(THREE, { vertexColors: true, roughness: 0.51, metalness: 0.24 });
  const wheelParts = new THREE.Group();
  for (const [r, thickness, color] of [[1, 0.26, '#131522'], [0.62, 0.28, bright], [0.36, 0.295, dark]]) {
    const geo = new THREE.CylinderGeometry(radius * r, radius * r, thickness, r === 1 ? 16 : 12);
    geo.rotateZ(Math.PI / 2);
    const part = panel(geo, color, 0, 0, 0, 0, 0, wheelMat);
    wheelParts.add(part);
  }
  mergeStaticGroupByMaterial(THREE, wheelParts);
  const wheelMesh = new THREE.InstancedMesh(wheelParts.children[0].geometry, wheelMat, 4);
  wheelMesh.name = 'wheel-set';
  wheelMesh.castShadow = wheelMesh.receiveShadow = true;
  const wheels = [];
  for (const front of [true, false]) {
    for (const side of [-1, 1]) {
      const pivot = new THREE.Group(), spinGroup = new THREE.Group();
      pivot.position.set(side * track, radius, halfLength * (front ? 0.64 : -0.64));
      pivot.add(spinGroup);
      wheels.push({ pivot, spinGroup, front, radius });
    }
  }
  const matrix = new THREE.Matrix4();
  function syncWheels() {
    for (let i = 0; i < wheels.length; i++) {
      const { pivot, spinGroup } = wheels[i];
      pivot.updateMatrix();
      spinGroup.updateMatrix();
      wheelMesh.setMatrixAt(i, matrix.multiplyMatrices(pivot.matrix, spinGroup.matrix));
    }
    wheelMesh.instanceMatrix.needsUpdate = true;
  }
  syncWheels();
  root.add(wheelMesh);
  root.userData.tick = syncWheels;
  root.userData.wheels = wheels;
  root.userData.chassis = chassis;
  return root;
}
