// Private homes, three.js side: the room shell from a plan, inert scale models of whole works, and
// the lobby showcase shelf. Plain boxes and the existing object builders only; no new assets.
import * as THREE from 'three';
import { SceneRuntime } from '../runtime.js';
import { slotFit } from './home-plan.js';

const COLORS = {
  floor: '#b98a5e', ceiling: '#fbf5ec', wall: '#efe4d2', door: '#5f87a3', sill: '#dcb88e', shelf: '#dcb88e',
  desk: '#c59c6e', 'desk-leg': '#a98058', chair: '#9c7550', cabinet: '#e2c59d', bed: '#8b6a4d', pillow: '#fff6e8',
  blanket: '#6fb1c4', lamp: '#4a4a4f', 'lamp-light': '#ffd99e', rug: '#e39f78',
};

// One material per role, shared by every room and released with it.
function roomMaterials() {
  const cache = new Map();
  return {
    get(role) {
      if (!cache.has(role)) {
        const color = new THREE.Color(COLORS[role] ?? '#dddddd');
        const light = role === 'lamp-light';
        cache.set(role, new THREE.MeshStandardMaterial({
          color, roughness: role === 'door' ? 0.55 : 0.85, metalness: 0,
          // A faint glow keeps the room readable at night without adding a light to every shader.
          emissive: color, emissiveIntensity: light ? 1.4 : role === 'wall' || role === 'ceiling' ? 0.16 : 0.08,
        }));
      }
      return cache.get(role);
    },
    dispose() { for (const m of cache.values()) m.dispose(); cache.clear(); },
  };
}

// The view through the window: sky, a horizon, the sea and a low sun, painted once.
function windowMaterial() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return new THREE.MeshBasicMaterial({ color: '#8fc6ea' });
  }
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return new THREE.MeshBasicMaterial({ color: '#8fc6ea' });
  canvas.width = 256; canvas.height = 192;
  const sky = ctx.createLinearGradient(0, 0, 0, 118);
  sky.addColorStop(0, '#6fb2e6'); sky.addColorStop(0.75, '#bfe0f2'); sky.addColorStop(1, '#ffe3bd');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, 256, 118);
  ctx.fillStyle = '#fff1cf'; ctx.beginPath(); ctx.arc(176, 104, 15, 0, Math.PI * 2); ctx.fill();
  const sea = ctx.createLinearGradient(0, 118, 0, 192);
  sea.addColorStop(0, '#3d8fb4'); sea.addColorStop(1, '#1d5878');
  ctx.fillStyle = sea; ctx.fillRect(0, 118, 256, 74);
  ctx.fillStyle = '#ffe9c4';
  for (let i = 0; i < 9; i++) ctx.fillRect(150 + (i % 3) * 14 - i * 2, 124 + i * 6, 34 - i * 3, 2);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: texture, toneMapped: false });
}

const triangles = (geometry) => (geometry.index ? geometry.index.count : geometry.attributes.position?.count ?? 0) / 3;

// The room shell. `spec` comes from roomSpec(plan); everything is in room coordinates under `group`.
export function buildRoom(spec) {
  const group = new THREE.Group();
  group.name = 'home-room';
  const mats = roomMaterials();
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  let count = 0;
  for (const b of spec.boxes) {
    const mesh = new THREE.Mesh(geometry, mats.get(b.role));
    mesh.position.set(...b.center);
    mesh.scale.set(...b.size);
    mesh.name = 'home:' + b.id;
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
    count += 12;
  }
  const pane = windowMaterial();
  const view = new THREE.Mesh(new THREE.PlaneGeometry(spec.window.size[0], spec.window.size[1]), pane);
  view.position.set(...spec.window.center);
  view.name = 'home:window';
  group.add(view);
  // A slim frame and a cross bar so the opening reads as a window at a glance.
  const frame = mats.get('door');
  const [ww, wh] = spec.window.size, [wx, wy, wz] = spec.window.center;
  for (const [x, y, sx, sy] of [[wx, wy + wh / 2, ww + 0.1, 0.06], [wx, wy - wh / 2, ww + 0.1, 0.06],
    [wx - ww / 2, wy, 0.06, wh], [wx + ww / 2, wy, 0.06, wh], [wx, wy, 0.04, wh], [wx, wy + 0.12, ww, 0.04]]) {
    const bar = new THREE.Mesh(geometry, frame);
    bar.position.set(x, y, wz + 0.03);
    bar.scale.set(sx, sy, 0.05);
    group.add(bar);
    count += 12;
  }
  // Empty slots glow faintly so a visitor sees where things can go.
  const markerMat = new THREE.MeshBasicMaterial({ color: '#86efff', transparent: true, opacity: 0.38, depthWrite: false });
  const markers = new Map();
  for (const slot of spec.slots) {
    const marker = new THREE.Mesh(new THREE.PlaneGeometry(slot.size[0], slot.size[2]), markerMat);
    marker.rotation.set(-Math.PI / 2, 0, 0);
    const holder = new THREE.Group();
    holder.position.set(slot.p[0], slot.p[1] + 0.012, slot.p[2]);
    holder.rotation.y = THREE.MathUtils.degToRad(slot.yaw);
    holder.add(marker);
    holder.name = 'home-slot:' + slot.id;
    group.add(holder);
    markers.set(slot.id, holder);
    count += 2;
  }
  return {
    group, markers, triangles: count + 2,
    showMarker(slotId, on) { const m = markers.get(slotId); if (m) m.children[0].visible = on; },
    setNight(night) { pane.color?.setScalar(1 - 0.62 * night); },
    dispose() {
      group.removeFromParent();
      geometry.dispose();
      view.geometry.dispose();
      pane.map?.dispose();
      pane.dispose();
      markerMat.dispose();
      for (const m of markers.values()) m.children[0].geometry.dispose();
      mats.dispose();
    },
  };
}

// Nodes of one work as a model: the public projection's own nodes, with no meta, no motion, no
// drivable vehicle. Used for the local preview before the server pins the same projection.
export function modelNodes(nodes) {
  const ids = new Set(nodes.map(n => n.id));
  return nodes.map(({ id, kind, name, parent, transform, params, overrides }) => ({
    id, kind, name, parent: ids.has(parent) ? parent : null, transform: structuredClone(transform ?? {}),
    params: kind === 'vehicle' ? { ...structuredClone(params ?? {}), drivable: false } : structuredClone(params ?? {}),
    overrides: overrides ? (({ motion, ...rest }) => structuredClone(rest))(overrides) : undefined,
  }));
}

// Builds an inert model with the same object builders as the world and the world's material kit.
// Lights inside a work are dropped: a model never lights the room. Returns the measured cost.
export async function buildModel(nodes, { kit, quality = null } = {}) {
  const inner = new THREE.Group();
  const models = new SceneRuntime(inner, { env: null });
  if (kit) models._kit = kit;
  models.qualityPreset = quality;
  await models.apply({ nodes: modelNodes(nodes) });
  const lights = [];
  inner.traverse(o => { if (o.isLight) lights.push(o); });
  for (const light of lights) light.removeFromParent();
  inner.updateMatrixWorld(true);
  let tris = 0, draws = 0;
  inner.traverse(o => {
    if (!o.isMesh || !o.geometry) return;
    const copies = o.isInstancedMesh ? o.count : 1;
    tris += triangles(o.geometry) * copies;
    draws += Array.isArray(o.material) ? o.material.length : 1;
    o.raycast = THREE.Mesh.prototype.raycast;
  });
  const bounds = new THREE.Box3().setFromObject(inner);
  return {
    inner, triangles: Math.round(tris), drawCalls: draws, bounds,
    dispose() { models.apply({ nodes: [] }); inner.removeFromParent(); },
  };
}

// Places a built model in a slot (room or showcase): scaled down uniformly to fit, base on the
// surface, facing the slot's front. Returns the holder group, or null for an empty model.
export function seatModel(model, slot) {
  const fit = slotFit(slot, model.bounds);
  if (!fit) return null;
  const holder = new THREE.Group();
  holder.position.set(...slot.p);
  holder.rotation.y = THREE.MathUtils.degToRad(slot.yaw ?? 0);
  const scaled = new THREE.Group();
  scaled.scale.setScalar(fit.scale);
  if (fit.turn) scaled.rotation.y = Math.PI / 2;
  scaled.position.set(...fit.offset);
  scaled.add(model.inner);
  holder.add(scaled);
  holder.userData.fit = fit;
  return holder;
}

// The lobby showcase: a plinth and shelf rows sized for the groups on show, front facing +z.
export function buildShowcase(layout, height) {
  const group = new THREE.Group();
  group.name = 'home-showcase';
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const wood = new THREE.MeshStandardMaterial({ color: '#d7b086', roughness: 0.8, emissive: '#d7b086', emissiveIntensity: 0.06 });
  const back = new THREE.MeshStandardMaterial({ color: '#2f5d78', roughness: 0.9 });
  const add = (mat, p, s) => {
    const m = new THREE.Mesh(geometry, mat);
    m.position.set(...p); m.scale.set(...s); m.receiveShadow = true;
    group.add(m);
  };
  const w = Math.max(layout.width, 1.2) + 0.2, rows = layout.rows;
  add(wood, [0, -Math.max(0.05, height) / 2, 0], [w, Math.max(0.05, height), 0.5]);
  for (let r = 0; r < rows; r++) add(wood, [0, r * 0.62 - 0.02, 0], [w, 0.04, 0.46]);
  add(back, [0, rows * 0.62 / 2 - 0.05, -0.24], [w, rows * 0.62 + 0.1, 0.03]);
  return {
    group,
    dispose() { group.removeFromParent(); geometry.dispose(); wood.dispose(); back.dispose(); },
  };
}
