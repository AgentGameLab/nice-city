// Short-range contact occlusion for opaque street props. The sun still
// supplies their long, time-dependent cast shadows. One draw on every tier.
import * as T from 'three/webgpu';
import { attribute, dot, float, max, uv } from 'three/tsl';
import { roadVehicles } from '../objects/vehicle.js';

const LIMIT = 48, RANGE = 16;
function supports({ size, pack }) {
  if (!pack) return size && size[1] > .08 ? [[0, 0, size[0], size[2], 0]] : [];
  const out = [];
  for (const part of pack.parts) {
    let y, width, depth;
    if (part.form === 'block') {
      [width, y, depth] = part.size;
      if (y < .045) continue;
      y *= -.5;
    } else if (part.form === 'lathe') {
      y = Math.min(...part.points.map(p => p[1]));
      width = depth = 2 * Math.max(...part.points.filter(p => p[1] < y + .04).map(p => p[0]));
    } else continue;
    // Local assembly origins are on the support surface. Ignore upper
    // shelves, hovering details, paving slabs and oversized foundations.
    for (const { p, yaw = 0, scale = 1 } of part.copies) {
      if (Math.abs(p[1] + y * scale) > .012 || Math.max(width, depth) * scale > 4) continue;
      out.push([p[0], p[2], width * scale, depth * scale, yaw * Math.PI / 180]);
      if (out.length >= 12) return out;
    }
  }
  return out;
}

export function createContactShadows(scene, runtime, groundY) {
  const geometry = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const opacity = new T.InstancedBufferAttribute(new Float32Array(LIMIT), 1);
  geometry.setAttribute('occlusion', opacity);
  const material = new T.MeshBasicNodeMaterial({
    color: '#22182c', transparent: true, depthWrite: false, fog: false,
  });
  const st = uv().sub(0.5).mul(2);
  const edge = max(float(1).sub(dot(st, st)), 0);
  material.opacityNode = edge.mul(edge).mul(attribute('occlusion', 'float'));
  const mesh = new T.InstancedMesh(geometry, material, LIMIT);
  mesh.name = 'contact shade';
  mesh.raycast = () => {};
  mesh.castShadow = mesh.receiveShadow = mesh.frustumCulled = mesh.visible = false;
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(mesh);
  const ray = new T.Raycaster(undefined, new T.Vector3(0, -1, 0), 0, .18);
  const anchors = new WeakMap(), surfaces = [], hits = [];
  const point = new T.Vector3(), scale = new T.Vector3(), matrix = new T.Matrix4();
  const normal = new T.Vector3(), lastFoot = new T.Vector3();
  const roadRay = new T.Raycaster(undefined, new T.Vector3(0, -1, 0), 0, 4.65);
  const roads = [];
  let heights = new WeakMap();
  const unsubscribe = runtime.onNodeMutated(() => { heights = new WeakMap(); });

  // Find the actual receiver, including raised floor tiles. Do not draw in
  // mid-air or on steep surfaces. Static support probes survive camera moves.
  function receiver(exclude) {
    ray.ray.origin.copy(point).y += .10;
    hits.length = 0;
    for (const root of surfaces) if (root !== exclude) ray.intersectObject(root, true, hits);
    if (hits.length) {
      const { face, object, point: hit } = hits[0];
      if (!face || normal.copy(face.normal).transformDirection(object.matrixWorld).y < .98) return null;
      return hit.y;
    }
    const bed = groundY(point.x, point.z);
    if (!Number.isFinite(bed) || Math.abs(bed - point.y) > .06) return null;
    const slope = (x, z) => Math.abs(groundY(x, z) - bed) > .035;
    return slope(point.x + .3, point.z) || slope(point.x, point.z + .3) ? null : bed;
  }
  function add(width, depth, yaw, y, distance, density) {
    if (y === null || mesh.count >= LIMIT || Math.max(width, depth) > 4 || Math.min(width, depth) < .06) return;
    const bleed = Math.min(.7, .38 + .45 * Math.min(width, depth));
    matrix.makeRotationY(yaw).scale(scale.set(width * 1.28 + bleed, 1, depth * 1.28 + bleed));
    matrix.setPosition(point.x, y + .003, point.z);
    opacity.setX(mesh.count, density * Math.min(1, (RANGE - distance) / 5));
    mesh.setMatrixAt(mesh.count++, matrix);
  }

  function update(camera, avatar, nearby) {
    mesh.count = 0;
    let probes = 6, scanned = false;
    function probe(exclude) {
      if (!scanned) {
        scanned = true;
        surfaces.length = 0;
        for (const rec of runtime.nodes.values()) {
          if (!rec.json || !rec.content?.visible || !rec.group.visible || rec.motion) continue;
          const { kind } = rec.json;
          if (kind === 'box' || kind === 'ground' || kind === 'path') surfaces.push(rec.content);
        }
      }
      return receiver(exclude);
    }
    if (avatar?.visible && avatar.position.distanceTo(camera.position) < RANGE) {
      point.copy(avatar.position);
      if (!heights.has(avatar) || point.distanceToSquared(lastFoot) > .0004) {
        lastFoot.copy(point);
        heights.set(avatar, probe());
      }
      add(.55, .46, avatar.rotation.y, heights.get(avatar), point.distanceTo(camera.position), .52);
    }
    // A wider, fainter penumbra on the actual asphalt gives the driver
    // a height cue under overcast skies. Bound the moving probes per frame.
    roads.length = 0;
    for (const rec of runtime.nodes.values()) {
      if (rec.json?.kind === 'path' && rec.json.params?.style === 'asphalt' && rec.content?.visible && rec.group.visible) roads.push(rec.content);
    }
    let vehicles = 0;
    if (roads.length) for (const rec of roadVehicles(runtime, nearby)) {
      if (!rec.json || !rec.content.visible || !rec.group.visible || rec.json.parent) continue;
      point.copy(rec.group.position);
      const distance = point.distanceTo(camera.position);
      if (distance >= RANGE) continue;
      if (++vehicles > 4) break;
      roadRay.ray.origin.copy(point).y += .16;
      hits.length = 0;
      roadRay.intersectObjects(roads, true, hits);
      const hit = hits[0];
      if (!hit?.face || normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld).y < .995) continue;
      const gap = Math.max(0, point.y - hit.point.y);
      const density = .76 / (1 + .41 * gap) * (1 - T.MathUtils.smoothstep(gap, 3.2, 4.4));
      add(2.24 * rec.group.scale.x + gap * .29, Math.min(4, 3.7 * rec.group.scale.z + gap * .1),
        rec.group.rotation.y, hit.point.y, distance, density);
    }
    for (const rec of runtime.nodes.values()) {
      if (!rec.content?.visible || !rec.group.visible || rec.json?.kind !== 'box' || rec.motion || rec.json.parent) continue;
      const distance = rec.group.position.distanceTo(camera.position);
      if (distance >= RANGE || Math.abs(rec.group.rotation.x) + Math.abs(rec.group.rotation.z) > .01) continue;
      if (rec.json.params?.pack && !rec.content.userData.detail) continue;
      let bases = anchors.get(rec.content);
      if (!bases) anchors.set(rec.content, bases = supports(rec.json.params || {}));
      for (const base of bases) {
        const [x, z, width, depth, yaw] = base;
        rec.group.localToWorld(point.set(x, 0, z));
        let y = heights.get(base);
        if (y === undefined) {
          if (probes-- <= 0) continue;
          heights.set(base, y = probe(rec.content));
        }
        add(width * rec.group.scale.x, depth * rec.group.scale.z, yaw + rec.group.rotation.y, y, distance, .59);
        if (mesh.count === LIMIT) break;
      }
      if (mesh.count === LIMIT) break;
    }
    mesh.visible = mesh.count > 0;
    opacity.needsUpdate = mesh.instanceMatrix.needsUpdate = mesh.visible;
  }

  return { update, dispose() {
    unsubscribe();
    mesh.removeFromParent();
    mesh.dispose();
    geometry.dispose();
    material.dispose();
  } };
}
