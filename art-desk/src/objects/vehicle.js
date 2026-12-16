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

// Use the same seat anchor from the chase camera and from the pavement.
export function placeDriver(avatar, position, yaw, chassis) {
  // Seat, suspension, then road. The avatar remains a sibling in world
  // space, so it never inherits an authored scale or a steering animation.
  avatar.rotation.set(0, yaw, 0, 'YXZ');
  const seat = avatar.position.set(0, .42, -.18);
  if (chassis) {
    avatar.quaternion.multiply(chassis.parent.quaternion);
    seat.applyQuaternion(chassis.quaternion).add(chassis.position);
  }
  seat.applyQuaternion(avatar.quaternion).add(position);
  if (chassis) {
    // The parent translates vertically in the car's yaw frame after tilting.
    seat.y += chassis.parent.position.y;
    avatar.quaternion.multiply(chassis.quaternion);
  }
  avatar.scale.setScalar(.86);
}

// Only the two bounded lighting passes use this view. A nearby driver's
// visual instance never enters the authored map, picking or physics.
export function* roadVehicles(runtime, nearby) {
  if (nearby?.length) yield* nearby;
  for (const rec of runtime.nodes.values()) {
    if (rec.content?.userData?.isVehicle && !nearby?.some(v => v.cover === rec.content)) yield rec;
  }
}

// Loft a closed section along +Z. Split the end caps so that the shoulders
// can catch a moving highlight without rolling the normals over the fascia.
function loft(THREE, rings) {
  const positions = rings.flat(2);
  const stride = rings[0].length, indices = [];
  for (let i = stride; i < rings.length * stride; i += stride) {
    for (let j = 0; j < stride; j++) {
      const a = i + j, b = i + (j + 1) % stride;
      indices.push(a - stride, b - stride, b, a - stride, b, a);
    }
  }
  for (const start of [0, (rings.length - 1) * stride * 3]) {
    const k = positions.length / 3;
    positions.push(...positions.slice(start, start + stride * 3));
    for (let j = 1; j < stride - 1; j++) {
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

function coachwork(THREE, width, length) {
  const rings = [
    [-1, 0.84, 0.295, 0.828], [-0.955, 0.93, 0.264, 0.88],
    [-0.79, 1.009, 0.238, 0.926], [-0.62, 1.025, 0.23, 0.929],
    [-0.36, 0.968, 0.232, 0.811], [0.19, 0.957, 0.232, 0.788],
    [0.48, 1.01, 0.23, 0.869], [0.67, 1.025, 0.239, 0.857],
    [0.91, 0.96, 0.248, 0.775], [1, 0.82, 0.281, 0.688],
  ];
  const sections = rings.map(([z, w, lo, hi]) => {
    const side = [[0.83, lo], [0.98, lo + 0.09], [1, hi - 0.17],
      [0.975, hi - 0.075], [0.89, hi - 0.02], [0.68, hi]];
    return [...side, ...side.slice().reverse().map(([x, y]) => [-x, y])]
      .map(([x, y]) => [x * w * width, y, z * length]);
  });
  return [loft(THREE, sections.slice(0, 5)), loft(THREE, sections.slice(5))];
}

// Doors share the two chassis draws. Always turn from the closed geometry
// so repeated entry does not accumulate error or affect the other door.
function hingeDoors(root, chassis, spans, width, hingeZ) {
  const parts = [];
  for (const { geometry, material } of chassis.children) {
    geometry.computeBoundingBox();
    // The open side window swings beyond the closed glazing's sphere.
    if (geometry.boundingSphere && material.transparent) {
      geometry.boundingSphere.radius = Math.max(geometry.boundingSphere.radius, 2.5);
    }
    for (const { mat, start, count, side } of spans) {
      if (mat !== material) continue;
      for (const attr of [geometry.attributes.position, geometry.attributes.normal]) {
        const point = attr === geometry.attributes.position;
        const offset = start * 3;
        parts.push({ attr, offset, side, pivotX: point ? side * width * .94 : 0,
          pivotZ: point ? hingeZ : 0, closed: attr.array.slice(offset, offset + count * 3) });
      }
    }
  }
  let last = 0;
  const handle = root.position.clone();
  root.userData.doorHandle = handle;
  const rail = root.position.clone();
  root.userData.doorRail = rail;
  root.userData.setDoor = (side, open) => {
    const c = Math.cos(-side * open * 1.39), s = Math.sin(-side * open * 1.39);
    handle.set(side * width * (.94 + .027*c) - s * (.41 + hingeZ),
      .673, hingeZ - side * width * .027*s - c * (.41 + hingeZ));
    rail.set(side * width * (.94 - .228*c) - s * (.18 + hingeZ),
      .8, hingeZ + side * width * .228*s - c * (.18 + hingeZ));
    if (last === side * open) return;
    last = side * open;
    for (const part of parts) {
      const { attr, closed, pivotX, pivotZ, offset } = part;
      if (part.side !== side || !open) attr.array.set(closed, offset);
      else {
        for (let i = 0; i < closed.length; i += 3) {
          const x = closed[i] - pivotX, z = closed[i + 2] - pivotZ;
          attr.array[offset + i] = pivotX + c * x + s * z;
          attr.array[offset + i + 2] = pivotZ - s * x + c * z;
        }
      }
      attr.needsUpdate = true;
    }
  };
}

// Bake the radial pattern once, even in a street full of different cars.
let rimPattern;
function bakeRim() {
  const size = 128, pixels = new Uint8Array(size * size * 4);
  const hub = [];
  for (let j = 0; j < size; ++j) for (let i = 0; i < size; ++i) {
    const x = (2 * i + 1) / size - 1, y = (2 * j + 1) / size - 1;
    const r = Math.hypot(x, y), index = 4 * (j * size + i);
    let color;
    if (r > 0.94) color = 0x1a1d28;
    else if (r > 0.855) color = 0x2a2d37;
    else if (r > 0.78) color = 0xe8e0c7;
    else if (r > 0.702) color = 0x181a22;
    else if (r > 0.641) color = 0xd8e8eb;
    else if (r < 0.281) color = 0xebf0f2;
    else color = Math.cos(Math.atan2(y, x) * 8) > 0.44 ? 0xbed6db : 0x27303e;
    pixels[index] = color >> 16;
    pixels[index + 1] = color >> 8;
    pixels[index + 2] = color;
    pixels[index + 3] = 255;
    if (r < 0.195) hub.push(index);
  }
  return { pixels, size, hub };
}

function rimTexture(THREE, bodyColor) {
  const { pixels: base, size, hub } = rimPattern ??= bakeRim();
  const pixels = base.slice();
  const cap = new THREE.Color(bodyColor).convertLinearToSRGB().toArray().map(c => Math.round(c * 255));
  for (const index of hub) pixels.set(cap, index);
  const map = new THREE.DataTexture(pixels, size, size);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

// Drive-only presentation. Neither the authored transform nor the physics
// root is animated. Grounded tires stay fixed while the body takes the load.
function attachSuspension(root, chassis, tires) {
  let flying = false, direction = 1, pitch = 0, lastVy = 0, impact = 0, age = 0;
  function resetSuspension() {
    flying = false;
    pitch = impact = lastVy = age = 0;
    chassis.position.y = chassis.rotation.x = tires.rotation.x = 0;
  }

  function updateSuspension({ dt, grounded, vy, speed, clearance = Infinity, reducedMotion }) {
    if (reducedMotion) return resetSuspension();
    if (!grounded) {
      if (!flying) direction = speed < 0 ? -1 : 1;
      flying = true;
      lastVy = vy;
      // Let the nose lead the arc and keep the leading axle above the road.
      // The suspension takes over at contact rather than levelling early.
      const angle = -direction * 0.68 * Math.atan2(vy, Math.max(10, Math.abs(speed)));
      const target = Math.max(-0.17, Math.min(0.17, angle));
      pitch += (target - pitch) * (1 - Math.exp(-18 * dt));
      const blend = Math.max(0, Math.min(1, clearance / Math.max(0.38, -0.073 * vy)));
      chassis.rotation.x = tires.rotation.x = pitch * blend;
      chassis.position.y = 0;
      return;
    }
    if (flying) {
      flying = false;
      pitch = tires.rotation.x = 0;
      // The controller has already zeroed vy on contact. Use the preceding
      // sample for the impulse, then evaluate a damped spring in seconds.
      impact = Math.max(0, Math.min(1, -lastVy / 12));
      age = 0;
      if (!impact) return resetSuspension();
    }
    if (!impact) return;
    age += dt;
    if (age >= 0.7) return resetSuspension();
    const travel = impact * Math.exp(-6.85 * age) * Math.sin(15.5 * age);
    chassis.position.y = -0.185 * travel;
    // The front axle loads before the rear. Resolve pitch separately so the
    // bonnet dips on impact, then the tail visibly settles over the tyres.
    chassis.rotation.x = direction * .081 * impact * Math.exp(-7.7 * age) * Math.cos(19 * age);
  }
  root.userData.updateSuspension = updateSuspension;
  root.userData.resetSuspension = resetSuspension;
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

  // The two aligned palettes encode emission and surface response by part.
  // Paint, lamps, brightwork and upholstery stay in one opaque draw.
  const neon = new THREE.Color(neonColor);
  const CHROME = 4, LEATHER = 5;
  const palette = new THREE.DataTexture(new Uint8Array([
    0, 0, 0, 255, 255, 211, 125, 255, 255, 6, 15, 255,
    ...neon.toArray().map(v => neonOn ? Math.round(v * 255) : 0), 255,
    0, 0, 0, 255, 0, 0, 0, 255,
  ]), 6, 1);
  const surface = new THREE.DataTexture(new Uint8Array([
    0, 63, 96, 255, 0, 46, 14, 255, 0, 46, 14, 255,
    0, 72, 26, 255, 0, 47, 196, 255, 0, 153, 8, 255,
  ]), 6, 1);
  palette.needsUpdate = surface.needsUpdate = true;
  const paint = makeMat(THREE, {
    vertexColors: true, roughness: 1, metalness: 1, roughnessMap: surface, metalnessMap: surface,
    emissive: 0xffffff, emissiveMap: palette, emissiveIntensity: 2,
  });
  const glass = makeMat(THREE, {
    color: '#5296ac', transparent: true, opacity: 0.52, depthWrite: false,
    roughness: 0.13, metalness: 0.26, side: THREE.DoubleSide, forceSinglePass: true,
  });
  // Both axles follow the road. The sprung body can still move relative
  // to the tyres without changing the editable transform or the yaw.
  const frame = new THREE.Group();
  frame.name = 'vehicle-road-frame';
  root.add(frame);
  root.userData.roadFrame = frame;
  const chassis = new THREE.Group();
  chassis.name = 'vehicle-chassis';
  frame.add(chassis);
  // The material merger preserves insertion order within each batch.
  const offsets = new Map(), hinges = [];
  const panel = (geometry, color, x, y, z, pitch = 0, swatch = 0, material = paint, side = 0) => {
    const tint = new THREE.Color(color);
    const count = geometry.attributes.position.count;
    const start = offsets.get(material) || 0;
    if (side) hinges.push({ mat: material, start, count, side });
    offsets.set(material, start + count);
    const colors = new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3);
    const uvs = new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2);
    for (let i = 0; i < count; i++) {
      colors.setXYZ(i, tint.r, tint.g, tint.b);
      uvs.setXY(i, (swatch + 0.5) / palette.image.width, 0.5);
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
  const outline = (w, h, d) => {
    const r = Math.min(w, h) * 0.24, a = w / 2, b = h / 2;
    return [
      [a - r, -b, d], [a, -b + r, d], [a, b - r, d], [a - r, b, d],
      [r - a, b, d], [-a, b - r, d], [-a, r - b, d], [r - a, -b, d],
    ];
  };
  const bevel = (color, x, y, z, w, h, depth, pitch = 0, swatch = 0) => {
    const geo = loft(THREE, [-depth / 2, depth / 2].map(d => outline(w, h, d)));
    return panel(geo, color, x, y, z, pitch, swatch);
  };
  // The back of the domed lens sits inside the fascia.
  const lens = (color, x, y, z, w, h, swatch) => {
    const geo = new THREE.BufferGeometry();
    const rim = outline(w, h, 0);
    if (z < 0) rim.reverse();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([...rim.flat(), 0, 0, Math.sign(z) * .021], 3));
    geo.setIndex(rim.flatMap((_, i) => [i, (i + 1) % rim.length, rim.length]));
    geo.computeVertexNormals();
    panel(geo, color, x, y, z, 0, swatch);
  };

  // +Z points forward. Cross sections narrow at the bumpers, flare around the
  // wheels and dip at the cockpit so a seated driver clears the roof.
  const sill = -.36 * halfLength, hinge = .19 * halfLength;
  for (const section of coachwork(THREE, width, halfLength)) panel(section, bodyColor, 0, 0, 0);
  trim(dark, 0, .278, (sill + hinge) / 2, 1.84 * width, .092, hinge - sill, 0, LEATHER);
  trim(accentColor, 0, .452, -.242, 1.13, .227, .58, 0, LEATHER);
  bevel(accentColor, 0, .822, -.514, 1.13, .659, .205, -.18, LEATHER);
  bevel(accentColor, 0, 1.208, -0.596, 0.48, 0.167, 0.177, -0.18, LEATHER);
  trim(dark, 0, 0.858, 0.48, 1.35, 0.155, 0.28, 0, LEATHER);
  panel(new THREE.TorusGeometry(.186, .024, 3, 8), dark, 0, .806, .194, .35, LEATHER);
  trim(bright, 0, .806, .194, .361, .039, .044, .35, CHROME);
  const windscreenH = coupe ? 0.75 : 0.53;
  const windscreenY = 0.87 + windscreenH / 2;
  panel(new THREE.PlaneGeometry(1.45, windscreenH / 0.83), bright, 0, windscreenY, 0.52, -0.59, 0, glass);
  // The wet road uses the same light centres as the actual lenses.
  const frontLamp = [halfLength, .571, .565];
  const rearLamp = [-halfLength - .039, .634, .535];
  for (const side of [-1, 1]) {
    trim(dark, side * 0.73, windscreenY, 0.52, 0.044, windscreenH / 0.83, 0.05, -0.59);
    bevel(bodyColor, side * 0.865, 0.925, 0.493, 0.285, 0.142, 0.16);
    trim(bright, side * 0.895, 0.925, 0.408, 0.178, 0.077, 0.014, 0, CHROME);
    trim(bright, side * width * 0.967, 0.34, 0, 0.056, 0.038, 1.93, 0, CHROME);
    const door = loft(THREE, [[sill + .012, .968, .811], [hinge - .012, .957, .788]].map(([z, w, top]) => {
      const profile = [[.76, .329], [.98, .329], [1, top - .17], [.975, top - .075],
        [.89, top - .02], [.74, top], [.74, .42]];
      if (side < 0) profile.reverse();
      return profile.map(([x, y]) => [side * width * w * x, y, z]);
    }));
    panel(door, bodyColor, 0, 0, 0, 0, 0, paint, side);
    trim(bright, side * width * .967, .673, -.41, .046, .04, .214, 0, CHROME, paint, side);
    lens('#fff9d5', side * frontLamp[2], frontLamp[1], frontLamp[0] + .003, .39, .125, 1);
    for (const offset of [-.121, .121]) {
      lens('#fc2549', side * (rearLamp[2] + offset), rearLamp[1], rearLamp[0], .176, .112, 2);
    }
    trim(bright, side * 0.54, 0.321, -halfLength - 0.018, 0.208, 0.065, 0.065, 0, CHROME);
    trim(dark, side * 0.54, 0.321, -halfLength - 0.053, 0.16, 0.039, 0.01);
  }
  bevel(dark, 0, 0.634, -halfLength, 1.565, 0.193, 0.064);
  trim(bright, 0, 0.497, -halfLength, 1.61, 0.033, 0.082, 0, CHROME);
  trim(dark, 0, 0.331, -halfLength, 1.41, 0.127, 0.03);
  trim(dark, 0, 0.425, halfLength, 1.19, 0.136, 0.03);
  trim('#f4e2bf', 0, 0.634, -halfLength - 0.034, 0.345, 0.124, 0.019);
  const strip = { width: width * 1.73, length: 2 * halfLength - .47, height: .223, color: neonOn ? neonColor : 0 };
  if (neonOn) trim(strip.color, 0, strip.height, 0, strip.width, .042, strip.length, 0, 3);

  if (coupe) {
    bevel(bodyColor, 0, 1.666, -0.255, 1.52, 0.107, 1.18);
    panel(new THREE.PlaneGeometry(1.39, 0.806), bright, 0, 1.262, -1.03, 0.5, 0, glass);
    for (const side of [-1, 1]) {
      trim(bodyColor, side * 0.71, 1.252, -1.035, 0.112, 0.845, 0.09, 0.5);
      // Fixed quarter lights flank the frameless drop glass.
      const pane = (points, moving = false) => {
        const window = new THREE.BufferGeometry();
        window.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap(([z, y]) => [0, y, z]), 3));
        window.setIndex(points.length === 3 ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]);
        window.computeVertexNormals();
        panel(window, bright, side * .72, 0, 0, 0, 0, glass, moving ? side : 0);
      };
      pane([[-1.24, .81], [-.835, 1.62], [sill, 1.62], [sill, .81]]);
      pane([[sill, .81], [sill, 1.62], [.27, 1.62], [hinge, .788]], true);
      pane([[hinge, .788], [.27, 1.62], [.81, .81]]);
      trim(dark, side * 0.52, 0.968, -1.86, 0.066, 0.232, 0.125);
    }
    trim(dark, 0, 1.094, -1.86, 1.74, 0.074, 0.22);
  } else {
    trim(bright, 0, 1.408, 0.345, 1.51, 0.036, 0.053, 0, CHROME);
    for (const side of [-1, 1]) {
      trim(bodyColor, side * 0.405, 0.971, -0.65, 0.057, 0.288, 0.025, -0.18);
    }
    // The deck slopes in front of the tail. Place vents on its level crown.
    for (let i = 0; i < 3; ++i) {
      trim(dark, 0, 0.929, -halfLength * (0.645 + 0.064 * i), 0.866 - 0.065 * i, 0.028, 0.061, 0, LEATHER);
    }
    trim(bright, 0, 0.886, -halfLength * 0.945, 1.37, 0.026, 0.049, 0, CHROME);
  }
  mergeStaticGroupByMaterial(THREE, chassis);
  hingeDoors(root, chassis, hinges, width, hinge);
  for (const child of chassis.children) {
    if (child.material === paint) {
      if (neonOn) child.userData.neonStrip = strip;
      child.userData.roadLights = { strip, front: frontLamp, rear: rearLamp };
    }
    if (child.material === glass) child.userData.noCastShadow = true;
    else child.geometry.addEventListener('dispose', () => {
      palette.dispose();
      surface.dispose();
    });
  }

  // Use a single instanced wheel mesh while preserving the independent steer
  // and spin groups consumed by the existing vehicle controller.
  const radius = buggy ? 0.42 : 0.36;
  const track = width + 0.02;
  const rim = rimTexture(THREE, bodyColor);
  const wheelMat = makeMat(THREE, { map: rim, roughness: 0.47, metalness: 0.28 });
  const wheelGeo = new THREE.CylinderGeometry(radius, radius, 0.26, 20);
  // Preserve the cylinder's radial UVs on both faces. Crown the hub and
  // tilt the side normals to catch light just where the tread rolls over.
  const { uv, normal, position } = wheelGeo.attributes;
  for (let i = 0; i < uv.count; i++) {
    const x = position.getX(i) / radius, z = position.getZ(i) / radius;
    const side = Math.sign(position.getY(i));
    if (!normal.getY(i)) {
      uv.setXY(i, 0, 0);
      normal.setXYZ(i, x * 0.96, 0.28 * side, z * 0.96);
    } else if (x === 0 && z === 0) {
      position.setY(i, 0.15 * side);
    } else {
      normal.setXYZ(i, x * 0.28, 0.96 * side, z * 0.28);
    }
  }
  wheelGeo.rotateZ(Math.PI / 2);
  wheelGeo.addEventListener('dispose', () => rim.dispose());
  const wheelMesh = new THREE.InstancedMesh(wheelGeo, wheelMat, 4);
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
  frame.add(wheelMesh);
  root.userData.tick = syncWheels;
  root.userData.wheels = wheels;
  root.userData.chassis = chassis;
  attachSuspension(root, chassis, wheelMesh);
  return root;
}
