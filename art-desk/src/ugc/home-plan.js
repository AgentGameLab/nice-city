// Private homes, client side: pure layout and decision helpers shared by the room, the lobby showcase
// and their tests. No three.js and no DOM here. The plan file is the public `nc-home-plan/1` document
// the server serves in capabilities.homes.plans; the room is generated from it on this device only.

// A room is a private instance. It is built far outside every map, where no work, seat, tour host or
// other visitor can be near it, and where the open world is beyond the camera's far plane.
export const HOME_ORIGIN = Object.freeze({ x: 0, y: 900, z: 9000 });
export const ENTRY_REACH = 2.2, SLOT_REACH = 1.35, DOOR_REACH = 1.1, SHOWCASE_REACH = 4.5;
const WALL = 0.2;

const rotate = (x, z, yawDeg) => {
  const a = yawDeg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return [x * c + z * s, -x * s + z * c];
};
const box = (id, role, center, size, extra = {}) => ({ id, role, center, size, collide: true, ...extra });

// Shell, window, door, basic furniture and the slot fixtures, in room coordinates (floor centre at the
// origin, the window wall at -z, the door wall at +z). Furniture is placed around the plan's slots.
export function roomSpec(plan) {
  const [w, h, d] = plan.size, hw = w / 2, hd = d / 2;
  const boxes = [];
  boxes.push(box('floor', 'floor', [0, -WALL / 2, 0], [w + 2 * WALL, WALL, d + 2 * WALL], { collide: false }));
  boxes.push(box('ceiling', 'ceiling', [0, h + WALL / 2, 0], [w + 2 * WALL, WALL, d + 2 * WALL], { collide: false }));
  boxes.push(box('wall-left', 'wall', [-hw - WALL / 2, h / 2, 0], [WALL, h, d + 2 * WALL]));
  boxes.push(box('wall-right', 'wall', [hw + WALL / 2, h / 2, 0], [WALL, h, d + 2 * WALL]));
  // The window wall is cut around the window opening; the pane sits in the opening.
  const [wx, wy] = [plan.window.p[0], plan.window.p[1]], [ww, wh] = plan.window.size;
  const left = wx - ww / 2, right = wx + ww / 2, bottom = wy - wh / 2, top = wy + wh / 2;
  const front = -hd - WALL / 2;
  boxes.push(box('wall-front-left', 'wall', [(-hw + left) / 2, h / 2, front], [left + hw, h, WALL]));
  boxes.push(box('wall-front-right', 'wall', [(hw + right) / 2, h / 2, front], [hw - right, h, WALL]));
  boxes.push(box('wall-front-below', 'wall', [wx, bottom / 2, front], [ww, bottom, WALL]));
  boxes.push(box('wall-front-above', 'wall', [wx, (top + h) / 2, front], [ww, h - top, WALL]));
  // The door wall is cut around a closed door leaf the visitor can walk up to.
  const dx = plan.door.p[0], dw = plan.door.width, doorH = Math.min(2.1, h - 0.3), back = hd + WALL / 2;
  boxes.push(box('wall-back-left', 'wall', [(-hw + dx - dw / 2) / 2, h / 2, back], [dx - dw / 2 + hw, h, WALL]));
  boxes.push(box('wall-back-right', 'wall', [(hw + dx + dw / 2) / 2, h / 2, back], [hw - dx - dw / 2, h, WALL]));
  boxes.push(box('wall-back-above', 'wall', [dx, (doorH + h) / 2, back], [dw, h - doorH, WALL]));
  boxes.push(box('door', 'door', [dx, doorH / 2, hd + 0.02], [dw - 0.06, doorH, 0.06]));
  // Fixtures that carry slots: a sill under the window, a desk, wall shelves and a low cabinet.
  for (const slot of plan.slots) {
    const [sx, sy, sz] = slot.p, [a, b, c] = slot.size;
    if (slot.type === 'sill') boxes.push(box(`sill:${slot.id}`, 'sill', [sx, sy - 0.03, sz - 0.02], [a + 0.3, 0.06, c + 0.12]));
    if (slot.type === 'wall') {
      // A shelf from the wall the slot backs onto out to the slot's front edge.
      const [bx, bz] = rotate(0, -1, slot.yaw ?? 0), alongX = Math.abs(bx) > 0.5;
      const wallAt = alongX ? Math.sign(bx) * hw : Math.sign(bz) * hd, from = alongX ? sx : sz;
      const front = from - (alongX ? bx : bz) * c / 2, depth = Math.abs(wallAt - front), mid = (wallAt + front) / 2;
      boxes.push(box(`shelf:${slot.id}`, 'shelf', alongX ? [mid, sy - 0.03, sz] : [sx, sy - 0.03, mid],
        alongX ? [depth, 0.05, a + 0.2] : [a + 0.2, 0.05, depth]));
    }
  }
  const desks = plan.slots.filter(s => s.type === 'desk');
  if (desks.length) {
    const z0 = Math.min(...desks.map(s => s.p[2] - s.size[2] / 2)) - 0.25, z1 = Math.max(...desks.map(s => s.p[2] + s.size[2] / 2)) + 0.25;
    const x0 = -hw, x1 = Math.max(...desks.map(s => s.p[0] + s.size[0] / 2)) + 0.15, top = desks[0].p[1];
    boxes.push(box('desk-top', 'desk', [(x0 + x1) / 2, top - 0.03, (z0 + z1) / 2], [x1 - x0, 0.06, z1 - z0], { collide: false }));
    boxes.push(box('desk-body', 'desk-leg', [(x0 + x1) / 2, (top - 0.06) / 2, (z0 + z1) / 2], [x1 - x0 - 0.1, top - 0.06, z1 - z0 - 0.1]));
    // The chair is tucked in, so both desk slots stay in reach.
    boxes.push(box('chair-seat', 'chair', [x1, 0.225, (z0 + z1) / 2], [0.46, 0.45, 0.46]));
    boxes.push(box('chair-back', 'chair', [x1 + 0.2, 0.7, (z0 + z1) / 2], [0.06, 0.5, 0.46], { collide: false }));
  }
  // A low cabinet against the door wall, deep enough to carry the whole slot on its top.
  for (const slot of plan.slots.filter(s => s.type === 'cabinet')) {
    const [sx, sy, sz] = slot.p, width = slot.size[0] + 0.2, depth = Math.min(1.2, hd - (sz - slot.size[2] / 2) + 0.05);
    boxes.push(box(`cabinet:${slot.id}`, 'cabinet', [sx, sy / 2, hd - depth / 2], [width, sy, depth]));
  }
  // A bed in the back corner opposite the cabinet, a floor lamp by the window, a rug.
  boxes.push(box('bed', 'bed', [-hw + 0.75, 0.22, hd - 1.05], [1.5, 0.44, 2.0]));
  boxes.push(box('pillow', 'pillow', [-hw + 0.75, 0.52, hd - 0.3], [1.1, 0.16, 0.4], { collide: false }));
  boxes.push(box('blanket', 'blanket', [-hw + 0.75, 0.46, hd - 1.25], [1.52, 0.06, 1.4], { collide: false }));
  boxes.push(box('lamp-pole', 'lamp', [hw - 0.35, 0.8, -hd + 0.45], [0.06, 1.6, 0.06]));
  boxes.push(box('lamp-shade', 'lamp-light', [hw - 0.35, 1.68, -hd + 0.45], [0.36, 0.3, 0.36], { collide: false }));
  boxes.push(box('rug', 'rug', [0.2, 0.006, -0.4], [2.2, 0.012, 2.6], { collide: false }));
  return {
    size: [w, h, d], boxes,
    window: { center: [wx, wy, -hd - 0.02], size: [ww, wh] },
    door: { center: [dx, 0, hd], width: dw },
    spawn: { p: plan.spawn.p, yaw: plan.spawn.yaw },
    slots: plan.slots.map(s => ({ ...s, yaw: s.yaw ?? 0 })),
  };
}

// Axis-aligned world boxes for the walker and the lens. Room shells are always axis aligned.
export function roomColliders(spec, origin = HOME_ORIGIN) {
  return spec.boxes.filter(b => b.collide).map(b => ({
    id: 'home:' + b.id,
    min: { x: origin.x + b.center[0] - b.size[0] / 2, y: origin.y + b.center[1] - b.size[1] / 2, z: origin.z + b.center[2] - b.size[2] / 2 },
    max: { x: origin.x + b.center[0] + b.size[0] / 2, y: origin.y + b.center[1] + b.size[1] / 2, z: origin.z + b.center[2] + b.size[2] / 2 },
  }));
}

export const toRoom = (p, origin = HOME_ORIGIN) => ({ x: p.x - origin.x, y: p.y - origin.y, z: p.z - origin.z });
export const inRoom = (spec, p, origin = HOME_ORIGIN) => {
  const r = toRoom(p, origin);
  return Math.abs(r.x) <= spec.size[0] / 2 + 0.5 && Math.abs(r.z) <= spec.size[2] / 2 + 0.5 && r.y > -2 && r.y < spec.size[1] + 2;
};

export function nearestSlot(spec, p, origin = HOME_ORIGIN, reach = SLOT_REACH) {
  const r = toRoom(p, origin);
  let best = null;
  for (const slot of spec.slots) {
    const dist = Math.hypot(slot.p[0] - r.x, slot.p[2] - r.z);
    if (dist <= reach + Math.max(slot.size[0], slot.size[2]) / 2 && (!best || dist < best.dist)) best = { slot, dist };
  }
  return best?.slot ?? null;
}
export const atDoor = (spec, p, origin = HOME_ORIGIN) => {
  const r = toRoom(p, origin);
  return Math.abs(r.x - spec.door.center[0]) <= spec.door.width / 2 + 0.6 && spec.door.center[2] - r.z <= DOOR_REACH;
};

// Uniform scale so the whole model stands inside the slot volume, never enlarged past its own size.
// A model whose long side runs across a long slot (a car on a sill) is turned a quarter so it shows
// as large as the slot allows. Returns the scale, the quarter turn and the offset that puts the
// footprint centre on the slot and the base on the surface, in the slot's own frame.
export function slotFit(slot, bounds) {
  const size = [bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, bounds.max.z - bounds.min.z];
  if (!size.every(v => Number.isFinite(v) && v >= 0) || size.every(v => v === 0)) return null;
  const turn = Math.abs(slot.size[0] - slot.size[2]) > 1e-6 && Math.abs(size[0] - size[2]) > 1e-6 &&
    (size[0] > size[2]) !== (slot.size[0] > slot.size[2]);
  const fitted = turn ? [size[2], size[1], size[0]] : size;
  const scale = Math.min(1, ...[0, 1, 2].map(i => fitted[i] > 1e-6 ? slot.size[i] / fitted[i] : Infinity));
  const cx = (bounds.min.x + bounds.max.x) / 2, cz = (bounds.min.z + bounds.max.z) / 2;
  // A quarter turn about y maps (x, z) to (z, -x).
  const offset = turn ? [-cz * scale, -bounds.min.y * scale, cx * scale] : [-cx * scale, -bounds.min.y * scale, -cz * scale];
  return { scale, turn, offset };
}

// The pick list: works met in this browser's journal that allow home display, and the viewer's own
// works whether met or not. Everything else met stays out, counted so the reason can be said.
export function pickable(works, metIds, viewerId) {
  const met = new Set(metIds);
  const items = [], seen = new Set();
  let closed = 0;
  for (const w of works) {
    if (!w?.id || seen.has(w.id)) continue;
    seen.add(w.id);
    const own = !!viewerId && w.ownerId === viewerId;
    if (own || (met.has(w.id) && w.allowHomeDisplay)) items.push({ ...w, own });
    else if (met.has(w.id)) closed++;
  }
  items.sort((a, b) => Number(b.own) - Number(a.own) || String(a.title).localeCompare(String(b.title)));
  return { items, closed, met: [...met].filter(id => seen.has(id)).length };
}

// What the entry prompt offers at a declared building.
export function entryState({ signedIn, home, nodeId }) {
  if (!signedIn) return 'guest';
  if (!home) return 'loading';
  if (home.lease) return home.lease.nodeId === nodeId ? 'home' : 'elsewhere';
  if (home.ended && home.layout?.length) return 'return';
  return 'rent';
}

// Error codes from the server → message ids. Unknown codes keep a readable generic line.
const ERRORS = {
  HOME_STALE: 'home-error-stale', HOME_MODEL_TOO_LARGE: 'home-error-too-large', HOME_MODEL_DENIED: 'home-error-denied',
  HOME_RATE_LIMIT: 'home-error-rate', HOME_LEASE_REQUIRED: 'home-error-lease', POLICY_DENIED: 'home-error-disabled',
  HOME_MODEL_DISABLED: 'home-error-disabled', HOME_MODEL_SOURCE_NOT_FOUND: 'home-error-missing',
  HOUSING_NOT_FOUND: 'home-error-building', HOME_LIMIT: 'home-error-limit', HOME_ALREADY_RENTED: 'home-error-rented',
  UNAUTHORIZED: 'home-error-login', HUMAN_SESSION_REQUIRED: 'home-error-login', NETWORK_ERROR: 'home-error-network',
  HOME_SLOT_EMPTY: 'home-error-stale', HOME_SHOWCASE_EMPTY: 'home-error-stale', HOME_TRIAL_TOO_LARGE: 'home-error-too-large',
};
export const errorKey = code => ERRORS[code] ?? 'home-error-generic';

// Whole days left on a lease, rounded up, never negative.
export const leaseDaysLeft = (until, now) => Math.max(0, Math.ceil((until - now) / 86_400_000));

// The lobby showcase: up to `groups` cells in rows of four, three items per cell, all in the
// showcase's own frame (front faces +z). Each item has a fit box like a room slot.
export function showcaseLayout(groups, { columns = 4, cell = 0.86, row = 0.62, item = 0.25 } = {}) {
  const rows = Math.max(1, Math.ceil(groups / columns));
  const width = columns * cell;
  const cells = [];
  for (let i = 0; i < groups; i++) {
    const c = i % columns, r = Math.floor(i / columns);
    const x = -width / 2 + cell * (c + 0.5), y = (rows - 1 - r) * row;
    cells.push({ x, y, items: [-1, 0, 1].map(k => ({ id: `cell-${i}-${k + 1}`, p: [x + k * item * 1.08, y + 0.04, 0], size: [item, item * 1.5, item], yaw: 0 })) });
  }
  return { width, height: rows * row, rows, cells };
}
