import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Box3, Matrix4, Quaternion, Vector3 } from '../../vendor/three/build/three.core.js';

export async function readGltf(file) {
  const data = await fs.readFile(file);
  if (path.extname(file).toLowerCase() !== '.glb') {
    return { data, gltf: JSON.parse(data.toString('utf8')) };
  }
  const jsonEnd = 20 + data.readUInt32LE(12);
  let bin;
  for (let offset = jsonEnd; offset + 8 <= data.length;) {
    const end = offset + 8 + data.readUInt32LE(offset);
    if (data.readUInt32LE(offset + 4) === 0x004E4942) {
      bin = data.subarray(offset + 8, end);
      break;
    }
    offset = end;
  }
  return { data, gltf: JSON.parse(data.toString('utf8', 20, jsonEnd)), bin };
}

export async function measureGltf(file, { surfaces = false, document, externalBuffers } = {}) {
  const { gltf, bin } = document ?? await readGltf(file);
  const bounds = new Box3();
  const faces = new Map();
  const buffers = new Map();

  async function reader(index) {
    const accessor = gltf.accessors[index];
    const view = gltf.bufferViews?.[accessor.bufferView];
    if (!view) return null;
    const { uri } = gltf.buffers[view.buffer];
    if (!buffers.has(view.buffer)) {
      let bytes;
      if (uri === undefined) bytes = view.buffer === 0 ? bin : undefined;
      else if (uri.startsWith('data:')) bytes = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
      else bytes = externalBuffers?.get(uri) ?? await fs.readFile(path.join(path.dirname(file), decodeURIComponent(uri)));
      if (!bytes) return null;
      buffers.set(view.buffer, bytes);
    }
    const bytes = buffers.get(view.buffer);
    const types = { 5121: [1, 'readUInt8'], 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] };
    const [width, method] = types[accessor.componentType];
    const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const stride = view.byteStride ?? width * (accessor.type === 'VEC3' ? 3 : 1);
    return (i, axis = 0) => bytes[method](start + i * stride + axis * width);
  }

  async function visit(index, parent) {
    const node = gltf.nodes[index];
    const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
      new Vector3(...(node.translation ?? [0, 0, 0])),
      new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
      new Vector3(...(node.scale ?? [1, 1, 1])),
    );
    const world = parent.clone().multiply(local);
    for (const primitive of gltf.meshes?.[node.mesh]?.primitives ?? []) {
      const position = primitive.attributes?.POSITION;
      if (position === undefined) continue;
      const accessor = gltf.accessors[position];
      bounds.union(new Box3(new Vector3(...accessor.min), new Vector3(...accessor.max)).applyMatrix4(world));
      if (!surfaces || (primitive.mode ?? 4) !== 4 || primitive.extensions?.KHR_draco_mesh_compression) continue;
      const read = await reader(position);
      if (!read) continue;
      const indexed = primitive.indices !== undefined;
      const element = indexed ? await reader(primitive.indices) : (i) => i;
      if (!element) continue;
      const vertices = Array.from({ length: accessor.count }, (_, i) =>
        new Vector3(read(i, 0), read(i, 1), read(i, 2)).applyMatrix4(world));
      const count = indexed ? gltf.accessors[primitive.indices].count : accessor.count;
      // Mirrored glTF nodes reverse raster winding as well as the geometric normal.
      const winding = Math.sign(world.determinant());
      for (let i = 0; i + 2 < count; i += 3) {
        const [a, b, c] = [vertices[element(i)], vertices[element(i + 1)], vertices[element(i + 2)]];
        if (Math.max(a.y, b.y, c.y) - Math.min(a.y, b.y, c.y) > 1e-5) continue;
        const area = ((b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)) * winding / 2;
        if (area <= 1e-10) continue;
        const y = Math.round((a.y + b.y + c.y) / 3 * 1e5);
        if (!faces.has(y)) faces.set(y, []);
        faces.get(y).push({ points: [a, b, c], area });
      }
    }
    for (const child of node.children ?? []) await visit(child, world);
  }

  for (const node of gltf.scenes[gltf.scene ?? 0].nodes ?? []) await visit(node, new Matrix4());
  if (bounds.isEmpty()) throw new Error(`模型没有可测量的 POSITION: ${file}`);
  return { min: bounds.min.toArray(), max: bounds.max.toArray(), surfaces: horizontalSurfaces(faces) };
}

// Triangle soup of a static model with its node hierarchy applied, for exact
// footprint slicing. Returns null when any primitive cannot be read exactly
// (non-float or compressed positions, non-triangle modes, external files), so
// callers fall back to the bounding box instead of guessing.
export function readGltfTrianglesSync(file) {
  const data = readFileSync(file);
  let gltf, bin;
  if (path.extname(file).toLowerCase() === '.glb') {
    const jsonEnd = 20 + data.readUInt32LE(12);
    gltf = JSON.parse(data.toString('utf8', 20, jsonEnd));
    for (let offset = jsonEnd; offset + 8 <= data.length;) {
      const end = offset + 8 + data.readUInt32LE(offset);
      if (data.readUInt32LE(offset + 4) === 0x004E4942) {
        bin = data.subarray(offset + 8, end);
        break;
      }
      offset = end;
    }
  } else {
    gltf = JSON.parse(data.toString('utf8'));
  }
  const buffer = (index) => {
    const { uri } = gltf.buffers?.[index] ?? {};
    if (uri === undefined) return index === 0 ? bin : null;
    if (uri.startsWith('data:')) return Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
    if (!/^[a-zA-Z0-9_.-]+$/.test(uri)) return null;
    return readFileSync(path.join(path.dirname(file), uri));
  };
  const reader = (index, components) => {
    const accessor = gltf.accessors?.[index];
    const view = gltf.bufferViews?.[accessor?.bufferView];
    if (!accessor || !view || accessor.sparse) return null;
    const bytes = buffer(view.buffer);
    const types = { 5121: [1, 'readUInt8'], 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] };
    if (!bytes || !types[accessor.componentType] || (components === 3 && accessor.componentType !== 5126)) return null;
    const [width, method] = types[accessor.componentType];
    const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const stride = view.byteStride ?? width * components;
    return { count: accessor.count, read: (i, axis = 0) => bytes[method](start + i * stride + axis * width) };
  };
  const points = [];
  let exact = true;
  const visit = (index, parent) => {
    const node = gltf.nodes[index];
    const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
      new Vector3(...(node.translation ?? [0, 0, 0])),
      new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
      new Vector3(...(node.scale ?? [1, 1, 1])),
    );
    const world = parent.clone().multiply(local);
    for (const primitive of gltf.meshes?.[node.mesh]?.primitives ?? []) {
      const position = primitive.attributes?.POSITION;
      if (position === undefined) continue;
      const positions = reader(position, 3);
      const indices = primitive.indices === undefined ? null : reader(primitive.indices, 1);
      if (!positions || (primitive.mode ?? 4) !== 4 || primitive.extensions?.KHR_draco_mesh_compression
        || (primitive.indices !== undefined && !indices)) {
        exact = false;
        continue;
      }
      const v = new Vector3();
      const count = indices ? indices.count : positions.count;
      for (let i = 0; i + 2 < count; i += 3) {
        for (let k = 0; k < 3; k++) {
          const at = indices ? indices.read(i + k) : i + k;
          v.set(positions.read(at, 0), positions.read(at, 1), positions.read(at, 2)).applyMatrix4(world);
          points.push(v.x, v.y, v.z);
        }
      }
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  for (const node of gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? []) visit(node, new Matrix4());
  return exact && points.length ? Float64Array.from(points) : null;
}

function horizontalSurfaces(planes) {
  const result = [];
  for (const faces of planes.values()) {
    const edges = new Map();
    const neighbors = faces.map(() => []);
    faces.forEach(({ points }, i) => {
      faces[i].edges = [];
      const keys = points.map(({ x, z }) => [x, z].map((v) => Math.round(v * 1e5)).join(','));
      for (let j = 0; j < 3; j++) {
        const key = [keys[j], keys[(j + 1) % 3]].sort().join('/');
        faces[i].edges.push(key);
        if (edges.has(key)) {
          const edge = edges.get(key);
          neighbors[i].push(edge.face);
          neighbors[edge.face].push(i);
          edge.shared = true;
        } else edges.set(key, { face: i, a: points[j], b: points[(j + 1) % 3], shared: false });
      }
    });
    const seen = new Set();
    for (let i = 0; i < faces.length; i++) {
      if (seen.has(i)) continue;
      const queue = [i];
      seen.add(i);
      const box = new Box3();
      let area = 0;
      for (const index of queue) {
        const face = faces[index];
        area += face.area;
        for (const point of face.points) box.expandByPoint(point);
        for (const next of neighbors[index]) {
          if (seen.has(next)) continue;
          seen.add(next);
          queue.push(next);
        }
      }
      if (area >= 0.04 - 1e-8) {
        const component = queue.map((index) => faces[index]);
        const boundary = component.flatMap((face) => face.edges.map((key) => edges.get(key))).filter((edge) => !edge.shared);
        result.push({ y: box.max.y, rect: surfaceRect(box, component, boundary) });
      }
    }
  }
  return result.sort((a, b) => b.y - a.y || a.rect[0] - b.rect[0] || a.rect[1] - b.rect[1]);
}

function surfaceRect(box, faces, boundary) {
  const mid = box.getCenter(new Vector3());
  const covers = ({ x, z }) => faces.some(({ points }) => {
    const cross = points.map((a, i) => {
      const b = points[(i + 1) % 3];
      return (b.x - a.x) * (z - a.z) - (b.z - a.z) * (x - a.x);
    });
    return cross.every((v) => v >= -1e-9) || cross.every((v) => v <= 1e-9);
  });
  if (!covers(mid)) {
    const face = faces.reduce((best, face) => face.area > best.area ? face : best);
    mid.set(0, 0, 0);
    for (const point of face.points) mid.addScaledVector(point, 1 / 3);
  }
  const w = Math.min(mid.x - box.min.x, box.max.x - mid.x);
  const d = Math.min(mid.z - box.min.z, box.max.z - mid.z);
  const rectangle = (scale) => [mid.x - w * scale, mid.z - d * scale, mid.x + w * scale, mid.z + d * scale];
  function supported(scale) {
    const [x0, z0, x1, z1] = rectangle(scale);
    // A fully supported rectangle has a covered center and no mesh boundary through its interior.
    return !boundary.some(({ a, b }) => {
      let from = 0;
      let to = 1;
      for (const [start, end, lo, hi] of [[a.x, b.x, x0 + 1e-6, x1 - 1e-6], [a.z, b.z, z0 + 1e-6, z1 - 1e-6]]) {
        const change = end - start;
        if (Math.abs(change) < 1e-10) {
          if (start < lo || start > hi) return false;
        } else {
          const t0 = (lo - start) / change;
          const t1 = (hi - start) / change;
          from = Math.max(from, Math.min(t0, t1));
          to = Math.min(to, Math.max(t0, t1));
        }
      }
      return from <= to;
    });
  }
  if (supported(1)) return rectangle(1);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (supported(mid)) lo = mid;
    else hi = mid;
  }
  return rectangle(lo);
}
