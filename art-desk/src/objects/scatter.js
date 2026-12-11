// 群落散布生成器：有机多簇树林、风吹草海、野花、乱石、灌木（CONTRACT.md §10 & §11）。
// 支持 O(1) densityScale 画质档位实时缩放（low 0.35x / med 0.70x / high 1.0x）。
import * as THREE_WGPU from 'three/webgpu';
import { Fn, positionLocal, positionWorld, float, vec3, sin, clamp } from 'three/tsl';
import { SCATTER_PARAMS as PARAMS, scatterShape as shape, scatterExpand as expand } from './generators-core.js';
import { WEATHER_UNIFORMS } from '../render/weather-uniforms.js';

export { PARAMS, shape, expand };

function buildOrganicTreeGeo(THREE) {
  const parts = [
    { g: new THREE.DodecahedronGeometry(1.75, 1), sy: 0.74, tx: 0, ty: 3.1, tz: 0 },
    { g: new THREE.DodecahedronGeometry(1.40, 1), sy: 0.80, tx: 0.2, ty: 4.3, tz: -0.15 },
    { g: new THREE.DodecahedronGeometry(0.95, 1), sy: 0.88, tx: -0.12, ty: 5.3, tz: 0.12 },
  ].map((t) => {
    const g = t.g.index ? t.g.toNonIndexed() : t.g;
    if (g !== t.g) t.g.dispose();
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setXYZ(i, pos.getX(i) + t.tx, pos.getY(i) * t.sy + t.ty, pos.getZ(i) + t.tz);
    }
    g.computeVertexNormals();
    return g;
  });
  let verts = 0;
  for (const g of parts) verts += g.attributes.position.count;
  const positions = new Float32Array(verts * 3);
  const normals = new Float32Array(verts * 3);
  let off = 0;
  for (const g of parts) {
    positions.set(g.attributes.position.array, off);
    normals.set(g.attributes.normal.array, off);
    off += g.attributes.position.array.length;
    g.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  return merged;
}

function buildGrassTuftGeo(THREE) {
  // Crossed 3-blade curved grass tuft (visible from any azimuth, zero 1px artifacts)
  const positions = [];
  const normals = [];
  const angles = [0, Math.PI / 3, (2 * Math.PI) / 3];
  for (const a of angles) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const w0 = 0.055, w1 = 0.025, h1 = 0.24, h2 = 0.46, lean = 0.05;
    const p = (u, y, bend) => [u * ca + bend * sa, y, u * sa - bend * ca];
    const v0 = p(-w0, 0, 0), v1 = p(w0, 0, 0), v2 = p(w1, h1, lean * 0.4), v3 = p(-w1, h1, lean * 0.4), v4 = p(0, h2, lean);
    for (const tri of [[v0, v1, v2], [v0, v2, v3], [v3, v2, v4]]) {
      for (const pt of tri) {
        positions.push(pt[0], pt[1], pt[2]);
        normals.push(0, 1, 0);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geo;
}

function createWindGrassMaterial() {
  const mat = new THREE_WGPU.MeshStandardNodeMaterial({
    color: '#ffffff',
    roughness: 0.78,
    metalness: 0.0,
    side: THREE_WGPU.DoubleSide,
  });
  mat.userData.managed = true;
  mat.positionNode = Fn(() => {
    const lp = positionLocal;
    const wp = positionWorld;
    const bendW = clamp(lp.y.mul(2.2), 0.0, 1.0);
    const sway = sin(WEATHER_UNIFORMS.uTime.mul(2.4).add(wp.x.mul(0.45)).add(wp.z.mul(0.35)))
      .mul(0.14).mul(WEATHER_UNIFORMS.uWindStrength).mul(bendW).mul(bendW);
    return lp.add(vec3(sway.mul(WEATHER_UNIFORMS.uWindDir.x), float(0.0), sway.mul(WEATHER_UNIFORMS.uWindDir.y)));
  })();
  return mat;
}

export function build(params, { THREE, quality, terrain } = {}) {
  // Always expand at densityScale=1.0 once so live quality tier switches truncate InstancedMesh.count in O(1)!
  const data = expand(params, params.seed, { ...(terrain || {}), densityScale: 1.0 });
  const densityScale = quality?.densityScale ?? 1.0;
  const root = new THREE.Group();
  root.name = `scatter-${data.preset}`;

  const n = data.instances.length;
  if (!n) return root;

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();
  const managedMeshes = [];

  if (data.preset === 'trees') {
    const pal = data.palette || ['#4e8f42', '#5b9a47', '#3f7d3b', '#6ea34e'];
    const crown = new THREE.InstancedMesh(buildOrganicTreeGeo(THREE), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78 }), n);
    const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.20, 0.34, 2.8, 7).translate(0, 1.4, 0), new THREE.MeshStandardMaterial({ color: '#6b4e38', roughness: 0.94 }), n);
    data.instances.forEach((inst, i) => {
      m4.compose(v.set(inst.x, inst.y - 0.15, inst.z), q.setFromAxisAngle(up, inst.yaw), sc.set(inst.scale, inst.scale * (0.9 + inst.variant * 0.1), inst.scale));
      crown.setMatrixAt(i, m4);
      trunk.setMatrixAt(i, m4);
      tint.set(pal[inst.variant % pal.length]).offsetHSL((inst.tint - 0.5) * 0.04, 0, (inst.tint - 0.5) * 0.08);
      crown.setColorAt(i, tint);
    });
    crown.castShadow = trunk.castShadow = true;
    crown.receiveShadow = trunk.receiveShadow = true;
    managedMeshes.push(crown, trunk);
    root.add(crown, trunk);
  } else if (data.preset === 'grass') {
    const pal = data.palette || ['#5f9440', '#70a448', '#4f8236'];
    const grass = new THREE.InstancedMesh(buildGrassTuftGeo(THREE), createWindGrassMaterial(), n);
    data.instances.forEach((inst, i) => {
      m4.compose(v.set(inst.x, inst.y - 0.02, inst.z), q.setFromAxisAngle(up, inst.yaw), sc.set(inst.scale, inst.scale * (0.8 + inst.tint * 0.55), inst.scale));
      grass.setMatrixAt(i, m4);
      tint.set(pal[inst.variant % pal.length]).offsetHSL((inst.tint - 0.5) * 0.03, 0, (inst.tint - 0.5) * 0.08);
      grass.setColorAt(i, tint);
    });
    grass.userData.noCastShadow = true;
    grass.receiveShadow = true;
    managedMeshes.push(grass);
    root.add(grass);
  } else if (data.preset === 'flowers') {
    const pal = data.palette || ['#f6d55c', '#f28482', '#ffffff', '#c792ea', '#f4a261'];
    const stems = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.015, 0.02, 0.28, 5).translate(0, 0.14, 0), new THREE.MeshStandardMaterial({ color: '#4f8238', roughness: 0.85 }), n);
    const blooms = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.085, 0).translate(0, 0.30, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 }), n);
    data.instances.forEach((inst, i) => {
      m4.compose(v.set(inst.x, inst.y - 0.02, inst.z), q.setFromAxisAngle(up, inst.yaw), sc.setScalar(inst.scale));
      stems.setMatrixAt(i, m4);
      blooms.setMatrixAt(i, m4);
      tint.set(pal[i % pal.length]);
      blooms.setColorAt(i, tint);
    });
    stems.userData.noCastShadow = true;
    blooms.userData.noCastShadow = true;
    managedMeshes.push(stems, blooms);
    root.add(stems, blooms);
  } else if (data.preset === 'rocks') {
    const pal = data.palette || ['#7f7a72', '#6e6a64', '#8d877c'];
    const rocks = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.55, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92, flatShading: true }), n);
    data.instances.forEach((inst, i) => {
      q.setFromEuler(new THREE.Euler(inst.tint * 2, inst.yaw, inst.variant));
      m4.compose(v.set(inst.x, inst.y - 0.15 * inst.scale, inst.z), q, sc.set(inst.scale * 1.25, inst.scale * 0.65, inst.scale));
      rocks.setMatrixAt(i, m4);
      tint.set(pal[inst.variant % pal.length]);
      rocks.setColorAt(i, tint);
    });
    rocks.castShadow = rocks.receiveShadow = true;
    managedMeshes.push(rocks);
    root.add(rocks);
  } else {
    // bushes
    const pal = data.palette || ['#497d3b', '#568d43', '#3e6e33'];
    const bushes = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.65, 1).translate(0, 0.45, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82 }), n);
    data.instances.forEach((inst, i) => {
      m4.compose(v.set(inst.x, inst.y - 0.05, inst.z), q.setFromAxisAngle(up, inst.yaw), sc.set(inst.scale * 1.15, inst.scale * 0.78, inst.scale));
      bushes.setMatrixAt(i, m4);
      tint.set(pal[inst.variant % pal.length]).offsetHSL((inst.tint - 0.5) * 0.03, 0, (inst.tint - 0.5) * 0.08);
      bushes.setColorAt(i, tint);
    });
    bushes.castShadow = bushes.receiveShadow = true;
    managedMeshes.push(bushes);
    root.add(bushes);
  }

  const visibleCount = Math.max(1, Math.round(n * densityScale));
  for (const m of managedMeshes) {
    m.userData.maxCount = n;
    m.count = visibleCount;
  }
  root.userData.scatterMeshes = managedMeshes;
  return root;
}

export function update(root, _params, { quality } = {}) {
  const meshes = root?.userData?.scatterMeshes;
  if (!meshes?.length) return false;
  const densityScale = quality?.densityScale ?? 1.0;
  for (const m of meshes) {
    if (m.userData.maxCount) m.count = Math.max(1, Math.round(m.userData.maxCount * densityScale));
  }
  return true;
}
