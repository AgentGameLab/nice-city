// Private homes, client side: the generated room, slot fitting, the pick list, entry states and the
// walker and lens inside a room. The real play controller runs; only display DOM is stubbed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';

const desk = new URL('../../', import.meta.url);
const html = await readFile(new URL('index.html', desk), 'utf8');
const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
registerHooks({ resolve(name, context, next) {
  const path = imports[name] ?? (name.startsWith('three/addons/') ? imports['three/addons/'] + name.slice('three/addons/'.length) : null);
  return next(path ? new URL(path, desk).href : name, context);
} });

const element = () => ({
  style: {}, dataset: {}, addEventListener() {}, remove() {}, setAttribute() {},
  appendChild() {}, querySelector: () => element(),
});
globalThis.document = { createElement: element, createElementNS: element, body: element() };
const events = new EventTarget();
globalThis.addEventListener = events.addEventListener.bind(events);
globalThis.removeEventListener = events.removeEventListener.bind(events);
globalThis.HTMLInputElement = globalThis.HTMLTextAreaElement = globalThis.HTMLSelectElement = class {};
const stored = new Map([['nc:walk-view', 'shoulder']]);
globalThis.localStorage = { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)) };

const THREE = await import('three');
const { SceneRuntime } = await import('../../src/runtime.js');
const { createPlayMode } = await import('../../src/play/play-mode.js');
const { HOME_ORIGIN, roomSpec, roomColliders, slotFit, pickable, entryState, errorKey, nearestSlot, atDoor, showcaseLayout } =
  await import('../../src/ugc/home-plan.js');
const { msg } = await import('../../src/ugc/fluent.js');
const { HOME_LIMITS, CHUNK_BUDGET_LIMITS } = await import('../../tools/wishdesk-contract.mjs');
const plan = JSON.parse(await readFile(new URL('worlds/home-plans/studio-v1.json', desk), 'utf8'));
const spec = roomSpec(plan);
const [W, H, D] = plan.size;

test('the generated room: a closed shell with a window and a door, and every slot rests on a fixture', () => {
  const ids = spec.boxes.map(b => b.id);
  for (const id of ['floor', 'ceiling', 'wall-left', 'wall-right', 'door', 'bed', 'desk-top', 'chair-seat', 'lamp-shade', 'wall-front-below', 'wall-front-above'])
    assert.ok(ids.includes(id), id);
  // The window wall leaves exactly the window open; the door wall leaves the door open.
  const front = spec.boxes.filter(b => b.id.startsWith('wall-front'));
  const covered = front.reduce((sum, b) => sum + b.size[0] * b.size[1], 0);
  assert.ok(Math.abs(W * H - covered - plan.window.size[0] * plan.window.size[1]) < 1e-9);
  const tops = spec.boxes.filter(b => ['sill', 'shelf', 'desk', 'cabinet'].includes(b.role));
  for (const slot of plan.slots) {
    const [x, y, z] = slot.p;
    assert.ok(Math.abs(x) < W / 2 && Math.abs(z) < D / 2 && y < H, `${slot.id} inside the room`);
    const under = tops.find(b => Math.abs(b.center[1] + b.size[1] / 2 - y) < 0.011 &&
      Math.abs(b.center[0] - x) <= b.size[0] / 2 && Math.abs(b.center[2] - z) <= b.size[2] / 2);
    assert.ok(under, `${slot.id} has a surface under it`);
    // The slot volume stays clear of the walls.
    const yaw = (slot.yaw ?? 0) * Math.PI / 180;
    const hx = Math.abs(Math.cos(yaw)) * slot.size[0] / 2 + Math.abs(Math.sin(yaw)) * slot.size[2] / 2;
    const hz = Math.abs(Math.sin(yaw)) * slot.size[0] / 2 + Math.abs(Math.cos(yaw)) * slot.size[2] / 2;
    assert.ok(Math.abs(x) + hx <= W / 2 + 1e-9 && Math.abs(z) + hz <= D / 2 + 1e-9, `${slot.id} clear of the walls`);
  }
  // Arrival, door and every slot are reachable on foot: no collider covers a 0.5 m walker there.
  const solid = roomColliders(spec, { x: 0, y: 0, z: 0 });
  const free = (x, z) => !solid.some(c => c.min.y < 1.85 && c.max.y > 0.35 &&
    x + 0.5 > c.min.x && x - 0.5 < c.max.x && z + 0.5 > c.min.z && z - 0.5 < c.max.z);
  assert.ok(free(spec.spawn.p[0], spec.spawn.p[2]), 'arrival is clear');
  assert.ok(free(spec.door.center[0], spec.door.center[2] - 0.6), 'the door can be reached');
  const origin = { x: 0, y: 0, z: 0 };
  assert.ok(atDoor(spec, { x: 0, y: 0, z: spec.door.center[2] - 0.6 }, origin));
  for (const slot of plan.slots) {
    const stand = [0.9, 1.05, 1.2, 1.35].flatMap(r => [[r, 0], [-r, 0], [0, r], [0, -r], [r, r * .3], [r, -r * .3], [-r, r * .3], [-r, -r * .3], [r * .3, -r], [-r * .3, -r]])
      .map(([dx, dz]) => [slot.p[0] + dx, slot.p[2] + dz]).find(([x, z]) => free(x, z) && Math.abs(x) < W / 2 - 0.5 && Math.abs(z) < D / 2 - 0.5);
    assert.ok(stand, `${slot.id} can be walked up to`);
    assert.equal(nearestSlot(spec, { x: stand[0], y: 0, z: stand[1] }, origin)?.id, slot.id, `${slot.id} prompts from there`);
  }
});

test('a model fits its slot by uniform scale, never grows, and stands on the surface', () => {
  const slot = plan.slots.find(s => s.id === 'desk-1');
  const car = { min: { x: -2, y: 0.2, z: -1 }, max: { x: 2, y: 1.8, z: 1 } };
  const fit = slotFit(slot, car);
  assert.ok(Math.abs(fit.scale - slot.size[0] / 4) < 1e-9, 'the long side sets the scale');
  assert.ok(4 * fit.scale <= slot.size[0] + 1e-9 && 1.6 * fit.scale <= slot.size[1] + 1e-9 && 2 * fit.scale <= slot.size[2] + 1e-9);
  assert.deepEqual(fit.offset.map(v => +v.toFixed(6)), [0, +(-0.2 * fit.scale).toFixed(6), 0]);
  const pebble = { min: { x: 10, y: 5, z: 10 }, max: { x: 10.1, y: 5.1, z: 10.1 } };
  const small = slotFit(slot, pebble);
  assert.equal(small.scale, 1);
  assert.deepEqual(small.offset.map(v => +v.toFixed(6)), [-10.05, -5, -10.05]);
  assert.equal(slotFit(slot, { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } }), null);
  // A car lying along z on a wide, shallow sill is turned to run along the sill.
  const sill = plan.slots.find(s => s.id === 'sill-1');
  const lengthwise = { min: { x: -1, y: 0, z: -2.2 }, max: { x: 1, y: 1.2, z: 2.2 } };
  const turned = slotFit(sill, lengthwise);
  assert.equal(turned.turn, true);
  assert.ok(Math.abs(turned.scale - Math.min(sill.size[0] / 4.4, sill.size[2] / 2, sill.size[1] / 1.2)) < 1e-9);
  assert.ok(turned.scale > sill.size[2] / 4.4 + 1e-6, 'larger than it would be lengthwise across');
  // The footprint centre still lands on the slot after the quarter turn: R(90°)·(s·c) + offset = 0.
  const off = { min: { x: 3, y: 0, z: 5 }, max: { x: 4, y: 1, z: 9 } };
  const f = slotFit(sill, off), c = [3.5 * f.scale, 7 * f.scale];
  assert.ok(Math.abs(c[1] + f.offset[0]) < 1e-9 && Math.abs(-c[0] + f.offset[2]) < 1e-9);
  assert.equal(slotFit(slot, car).turn, false);
});

test('the pick list: journal works that allow homes, own works always, the rest counted', () => {
  const works = [
    { id: 'w_a', title: 'Arcade', ownerId: 'u1', allowHomeDisplay: true },
    { id: 'w_b', title: 'Bench', ownerId: 'u1', allowHomeDisplay: false },
    { id: 'w_c', title: 'Car', ownerId: 'me', allowHomeDisplay: false },
    { id: 'w_d', title: 'Dock', ownerId: 'u2', allowHomeDisplay: true },
  ];
  const guest = pickable(works, ['w_a', 'w_b', 'w_c'], null);
  assert.deepEqual(guest.items.map(w => w.id), ['w_a']);
  assert.equal(guest.closed, 2);
  const mine = pickable(works, ['w_a', 'w_b'], 'me');
  assert.deepEqual(mine.items.map(w => [w.id, w.own]), [['w_c', true], ['w_a', false]], 'own works first, met or not');
  assert.equal(mine.closed, 1);
  assert.deepEqual(pickable(works, [], null), { items: [], closed: 0, met: 0 });
});

test('entry states and readable errors in every language', () => {
  assert.equal(entryState({ signedIn: false, home: null, nodeId: 't' }), 'guest');
  assert.equal(entryState({ signedIn: true, home: null, nodeId: 't' }), 'loading');
  assert.equal(entryState({ signedIn: true, home: { lease: null, layout: [] }, nodeId: 't' }), 'rent');
  assert.equal(entryState({ signedIn: true, home: { lease: { nodeId: 't' } }, nodeId: 't' }), 'home');
  assert.equal(entryState({ signedIn: true, home: { lease: { nodeId: 'u' } }, nodeId: 't' }), 'elsewhere');
  assert.equal(entryState({ signedIn: true, home: { lease: null, ended: { reason: 'expired' }, layout: [{}] }, nodeId: 't' }), 'return');
  const codes = ['HOME_STALE', 'HOME_MODEL_TOO_LARGE', 'HOME_MODEL_DENIED', 'HOME_RATE_LIMIT', 'HOME_LEASE_REQUIRED', 'POLICY_DENIED',
    'HOME_MODEL_DISABLED', 'HOME_MODEL_SOURCE_NOT_FOUND', 'HOUSING_NOT_FOUND', 'HOME_LIMIT', 'HOME_ALREADY_RENTED', 'UNAUTHORIZED',
    'HUMAN_SESSION_REQUIRED', 'NETWORK_ERROR', 'SOMETHING_NEW'];
  for (const lang of ['en', 'zh-CN', 'ja']) {
    for (const code of codes) {
      const text = msg(lang, errorKey(code), { seconds: 3, code });
      assert.ok(text.length > 4 && !/\{|\}/.test(text), `${lang} ${code}`);
    }
    assert.match(msg(lang, 'home-error-generic', { code: 'SOMETHING_NEW' }), /SOMETHING_NEW/);
    assert.match(msg(lang, 'home-showcase-confirm-body', { count: 2, signed: 'no' }), /2/);
    assert.notEqual(msg(lang, 'home-showcase-confirm-body', { count: 2, signed: 'yes' }), msg(lang, 'home-showcase-confirm-body', { count: 2, signed: 'no' }));
    assert.match(msg(lang, 'home-lease', { date: 'D-DAY' }), /D-DAY/);
  }
  assert.equal(errorKey('HOME_STALE'), 'home-error-stale');
  assert.equal(errorKey('SOMETHING_NEW'), 'home-error-generic');
});

test('the lobby showcase fits one page of groups inside a chunk budget', () => {
  const layout = showcaseLayout(HOME_LIMITS.showcaseGroups);
  assert.equal(layout.cells.length, HOME_LIMITS.showcaseGroups);
  assert.equal(layout.rows, 2);
  const items = layout.cells.flatMap(c => c.items);
  assert.equal(items.length, HOME_LIMITS.showcaseGroups * HOME_LIMITS.showcaseItems);
  assert.ok(items.length * HOME_LIMITS.modelTriangles <= CHUNK_BUDGET_LIMITS.triangles);
  // Items in a cell do not overlap.
  for (const cell of layout.cells) {
    const xs = cell.items.map(i => i.p[0]).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= cell.items[0].size[0]);
  }
});

async function controller(t) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const runtime = new SceneRuntime(scene);
  const orbit = { target: new THREE.Vector3(), update() {} };
  const play = createPlayMode({ scene, runtime, camera, orbit, groundY: () => 15, publicUi: true });
  t.after(() => play.dispose());
  const press = code => play.handleKeyDown({ code, preventDefault() {} });
  const release = code => events.dispatchEvent(Object.assign(new Event('keyup'), { code }));
  play.setMode('walk');
  return { play, camera, press, release };
}
const enterRoom = (play, extra = {}) => play.setInterior({
  floorY: HOME_ORIGIN.y, colliders: roomColliders(spec),
  spawn: { x: HOME_ORIGIN.x + spec.spawn.p[0], z: HOME_ORIGIN.z + spec.spawn.p[2], yaw: spec.spawn.yaw * Math.PI / 180 }, ...extra,
});
// Stand somewhere in the room (room coordinates) facing `yaw`, without leaving the room.
const standAt = (play, x, z, yaw = Math.PI) => enterRoom(play, { spawn: { x: HOME_ORIGIN.x + x, z: HOME_ORIGIN.z + z, yaw } });
const within = (p, margin = 0) => Math.abs(p.x - HOME_ORIGIN.x) <= W / 2 - margin && Math.abs(p.z - HOME_ORIGIN.z) <= D / 2 - margin &&
  p.y >= HOME_ORIGIN.y - 1e-6 && p.y <= HOME_ORIGIN.y + H;

test('inside a room: its floor and walls hold the walker and the lens, and nobody nearby is told', async t => {
  const { play, camera, press, release } = await controller(t);
  assert.equal(play.isWalkingInWorld(), true);
  assert.ok(enterRoom(play));
  assert.equal(play.inInterior(), true);
  assert.equal(play.getState().interior, true);
  assert.equal(play.isWalkingInWorld(), false, 'presence sharing sees the visitor leave the street');
  assert.equal(play.getState().y, HOME_ORIGIN.y);
  // Walk into each wall in turn: the walker stays inside and the lens never leaves the room.
  for (const yaw of [Math.PI, 0, Math.PI / 2, -Math.PI / 2, 2.4, -0.7]) {
    standAt(play, 0.3, 0.2, yaw);
    press('KeyW');
    for (let i = 0; i < 120; i++) {
      play.update(1 / 30, i / 30);
      assert.ok(within(play.getState(), 0.45), 'the walker stays inside');
      assert.ok(within(camera.position, 0.12), `the lens stays inside (${camera.position.toArray().map(v => v.toFixed(2))})`);
    }
    release('KeyW');
  }
  // No car can be boarded inside.
  press('KeyF');
  play.update(1 / 30);
  assert.equal(play.getMode(), 'walk');
});

test('a tight spot steps into the eyes without changing the visitor\'s choice; leaving restores the view', async t => {
  const { play, press } = await controller(t);
  stored.set('nc:walk-view', 'shoulder');
  enterRoom(play);
  // Back against the door wall, facing the window: under a metre behind.
  standAt(play, 0, D / 2 - 0.55);
  for (let i = 0; i < 30; i++) play.update(1 / 30, i / 30);
  assert.equal(play.inFirstPerson(), true, 'cramped: first person');
  assert.equal(stored.get('nc:walk-view'), 'shoulder', 'the preference is untouched');
  // Room behind again: back to the shoulder.
  standAt(play, 0, -0.2);
  for (let i = 0; i < 40; i++) play.update(1 / 30, 1 + i / 30);
  assert.equal(play.inFirstPerson(), false, 'roomy again: over the shoulder');
  // Leave at the building's exit: world ground, previous view, sharing resumes.
  standAt(play, 0, D / 2 - 0.55);
  for (let i = 0; i < 30; i++) play.update(1 / 30, 3 + i / 30);
  assert.equal(play.inFirstPerson(), true);
  assert.ok(play.setInterior(null, { x: 17, y: 15, z: -17.3, yaw: 0 }));
  const out = play.getState();
  assert.deepEqual([out.x, out.y, out.z, out.interior], [17, 15, -17.3, false]);
  assert.equal(play.inFirstPerson(), false);
  assert.equal(play.isWalkingInWorld(), true);
  // V in the room is the visitor's own choice, as outdoors: it is kept and auto switching stops.
  enterRoom(play);
  press('KeyV');
  assert.equal(stored.get('nc:walk-view'), 'eye');
  standAt(play, 0, -0.2);
  for (let i = 0; i < 40; i++) play.update(1 / 30, i / 30);
  assert.equal(play.inFirstPerson(), true, 'a chosen eye view is not undone');
  play.setInterior(null, { x: 17, y: 15, z: -17.3, yaw: 0 });
  assert.equal(play.inFirstPerson(), true, 'the chosen view continues outside');
  press('KeyV');
  assert.equal(stored.get('nc:walk-view'), 'shoulder');
});

test('switching to build or a car leaves the room through the room\'s own exit', async t => {
  const { play } = await controller(t);
  let left = 0;
  enterRoom(play, { onLeave: () => { left++; play.setInterior(null, { x: 17, y: 15, z: -17.3, yaw: 0 }); } });
  play.setMode('build');
  assert.equal(left, 1);
  assert.equal(play.inInterior(), false);
  assert.equal(play.getMode(), 'build');
});
