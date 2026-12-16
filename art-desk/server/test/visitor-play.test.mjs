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
const THREE = await import('three');
const { SceneRuntime, applyOverrides } = await import('../../src/runtime.js');
const { createPlayMode } = await import('../../src/play/play-mode.js');
const { nodes } = JSON.parse(await readFile(new URL('scenes/polite-coast.json', desk), 'utf8'));
const car = nodes.find(n => n.id === 'n_pc0004');

function originalBoulevard() {
  const box = (id, y, size, color, overrides) => ({ id, kind: 'box', parent: null, params: { size, color },
    transform: { p: [0, y, 0], r: [0, 0, 0], s: [1, 1, 1] }, overrides });
  return { id: 'polite-coast', nodes: [
    box('n_pc0002', 15.04, [11.5, .12, 140], '#2b2d38', { roughnessMul: .45 }),
    box('n_pc0003', 15.12, [.24, .04, 134], '#ff9e5e', {
      emit: { color: '#ff9e5e', intensity: 1.6, autoNight: false },
    }),
  ] };
}

test('original boulevard has one matte road surface, no raised stripe or light socket, and untouched scene data', async t => {
  const { createLightPool } = await import('../../src/render/light-pool.js');
  const scene = new THREE.Scene(), runtime = new SceneRuntime(scene), pool = createLightPool(scene);
  t.after(() => pool.dispose());
  const initial = originalBoulevard();
  const [deck, stripe] = initial.nodes;
  await runtime.apply(initial);
  for (const kind of [null, 'box']) {
    if (kind) await runtime.reloadKind(kind);
    const slab = runtime.nodes.get(deck.id).content, mark = runtime.nodes.get(stripe.id).content;
    applyOverrides(mark, stripe.overrides);
    applyOverrides(slab, deck.overrides);
    assert.ok(slab.isMesh && slab.userData.surface && slab.receiveShadow);
    assert.ok(slab.material.colorNode && slab.material.roughnessNode && slab.material.emissiveNode);
    assert.ok(slab.material.roughness >= .85 && !slab.material.polygonOffset);
    scene.updateMatrixWorld(true);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(slab).max.y - 15.16) < 1e-5);
    assert.ok(mark.isGroup && !mark.visible && mark.children.length === 0);
    assert.equal(pool.update(runtime, new THREE.Vector3(0, 17, 0), {maxLocalLights:4}).totalCandidates, 0);
    assert.deepEqual(initial, originalBoulevard());
    for (const node of initial.nodes) assert.deepEqual(runtime.nodes.get(node.id).json, node);
  }
});

test('paint tracks either half of a streamed pair without absorbing edits or another city', async () => {
  const runtime = new SceneRuntime(new THREE.Scene());
  const scene = originalBoulevard(), [deck, stripe] = scene.nodes;
  const surface = () => runtime.nodes.get(deck.id).content.material;
  const marker = () => runtime.nodes.get(stripe.id).content;
  await runtime.apply({ ...scene, nodes: [stripe] });
  assert.ok(marker().isMesh);
  await runtime.applyDelta({upsertNodes:[deck]});
  assert.ok(marker().isGroup && surface().emissiveNode);
  await runtime.applyDelta({upsertNodes:[{...deck, overrides:{...deck.overrides, visible:false}}]});
  assert.ok(!runtime.nodes.get(deck.id).content.visible && !marker().visible);
  await runtime.applyDelta({upsertNodes:[deck]});
  assert.ok(runtime.nodes.get(deck.id).content.visible && marker().isGroup);
  await runtime.applyDelta({removeIds:[stripe.id]});
  assert.ok(!surface().emissiveNode && surface().roughness >= .85);
  await runtime.applyDelta({upsertNodes:[{...stripe, overrides:{...stripe.overrides, visible:false}}]});
  assert.ok(!surface().emissiveNode && !marker().visible);
  await runtime.applyDelta({upsertNodes:[stripe]});
  assert.ok(surface().emissiveNode);
  await runtime.applyDelta({removeIds:[deck.id]});
  assert.ok(marker().isMesh && marker().visible);
  await runtime.applyDelta({upsertNodes:[deck]});
  const moved = {...deck, transform:{...deck.transform, p:[0, 20, 0]}};
  await runtime.applyDelta({upsertNodes:[moved]});
  assert.ok(marker().isMesh && surface().roughness < .4);
  await runtime.applyDelta({upsertNodes:[deck]});
  assert.ok(marker().isGroup);
  await runtime.applyDelta({upsertNodes:[{...stripe, meta:{workId:'owned'}}]});
  assert.ok(marker().isMesh && !surface().emissiveNode);
  await runtime.apply(scene);
  await runtime.apply({...scene, id:'moon-bay'});
  assert.ok(marker().isMesh && surface().roughness < .4);
  await runtime.apply({id:scene.id, nodes:nodes.filter(n => n.id === stripe.id || n.id === deck.id)});
  assert.equal(marker().name, 'path-string_lights');
  assert.ok(marker().visible && marker().children.length > 0);
  assert.equal(runtime.nodes.get(deck.id).content.name, 'path-asphalt');
});

test('rain stays outside the shop and follows rotated, removed and streamed roofs', async t => {
  const { roofField } = await import('../../src/render/precipitation.js');
  const field = roofField();
  t.after(() => field.dispose());
  const slab = structuredClone(nodes.find(n => n.name === '店面檐口' && n.transform.p[2] === 14));
  const runtime = new SceneRuntime(new THREE.Scene());
  field.bind(runtime);
  const cam = new THREE.Vector3(-17,17,14);
  const sample = (x,z) => {
    field.update(cam);
    const {data,width} = field.map.image;
    return data[Math.floor((z-field.origin.y)*width/96)*width+Math.floor((x-field.origin.x)*width/96)];
  };
  await runtime.apply({nodes:[slab]});
  assert.ok(sample(-17,14)>19.5);
  assert.ok(sample(-11,14)<0);
  const version = field.map.version;
  field.update(cam);
  assert.equal(field.map.version,version);
  const moved = structuredClone(slab);
  moved.transform.r[1]=45;
  await runtime.apply({nodes:[moved]});
  assert.ok(sample(-12.5,19)<0);
  assert.ok(sample(-17,14)>19.5);
  cam.x=80;
  assert.ok(sample(81,14)<0);
  cam.x=-17;
  assert.ok(sample(-17,14)>19.5);
  // The frame encloses a courtyard. Only its real overhang blocks the rain.
  const overhang = structuredClone(slab);
  overhang.transform = {p:[-17,18,14],r:[0,0,0],s:[1,1,1]};
  overhang.params = {size:[10,2,10],color:'#ffffff',pack:{
    format:'nc-assembly/1',materials:[{color:'#ffffff'}],
    parts:[{form:'block',slot:0,size:[3,.2,1],copies:[{p:[3,1,0],scale:1.5,yaw:90}]}],
  }};
  await runtime.apply({nodes:[overhang]});
  assert.ok(Math.abs(sample(-14,15.75)-19.15)<.001);
  assert.ok(sample(-17,14)<0);
  assert.ok(sample(-12.75,14)<0);
  const turned = structuredClone(overhang);
  turned.transform.r[1]=90;
  await runtime.apply({nodes:[turned]});
  assert.ok(sample(-14,15.75)<0);
  assert.ok(sample(-17,11)>19);
  await runtime.apply({nodes:[]});
  assert.ok(sample(-17,11)<0);
  assert.ok(sample(-17,14)<0);
});

// Keep the real coast objects, controller, collision index and runtime mutations.
// Only the display and keyboard DOM are absent in the test runner.
const bubble = {};
const element = () => ({
  getContext: () => null,
  style: {}, dataset: {}, addEventListener() {}, remove() {}, setAttribute() {},
  appendChild() {}, querySelector: s => s === '#play-bubble-toast' ? bubble : element(),
});
globalThis.document = { createElement: element, createElementNS: element, body: element() };
const events = new EventTarget();
globalThis.addEventListener = events.addEventListener.bind(events);
globalThis.removeEventListener = events.removeEventListener.bind(events);
globalThis.HTMLInputElement = globalThis.HTMLTextAreaElement = globalThis.HTMLSelectElement = class {};

async function controller(t, objects, onHudUpdate) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const runtime = new SceneRuntime(scene);
  await runtime.apply({ nodes: objects });
  const orbit = { target: new THREE.Vector3(), update() {} };
  const play = createPlayMode({ scene, runtime, camera, orbit, groundY: () => 15, publicUi: true, onHudUpdate });
  t.after(() => play.dispose());
  const press = code => play.handleKeyDown({ code, preventDefault() {} });
  return { play, runtime, camera, orbit, press, scene };
}

test('townsfolk clear both sides of a transformed road but can stand under a high crossing', async t => {
  const road = structuredClone(nodes.find(n => n.kind === 'path' && n.params.style === 'asphalt'));
  road.params.points = [[0, 21], [0, -21]];
  road.params.width = 10;
  road.transform = { p: [30, 15, -5], r: [0, 90, 0], s: [1.1, 1, 1] };
  const { play, runtime } = await controller(t, [road]);
  const spot = play.standSpot(30, -5, 35, -5);
  assert.ok(spot && Math.abs(spot.z + 5) > 5.9);
  const bridge = structuredClone(road);
  bridge.transform.p[1] += 5;
  await runtime.apply({ nodes: [bridge] });
  assert.equal(play.standSpot(30, -5, 35, -5).x, 32.6);
});

async function visit(t, drive = true, scenery = [], onHudUpdate) {
  const { play, runtime, orbit, press, scene } = await controller(t, [car, ...scenery], onHudUpdate);
  const rec = runtime.nodes.get(car.id);
  orbit.target.copy(rec.group.position);
  play.setMode('walk');
  if (drive) {
    press('KeyF');
    press('KeyW');
    for (let i = 0; i < 15; i++) play.update(.1);
    assert.ok(play.getState().z < 0);
  }
  return { play, runtime, orbit, rec, press, scene, position: rec.group.position.clone() };
}

test('both approaches to the gangway clear the flag and life ring across the planked width', async t => {
  const approach = nodes.filter(n => ['n_ap008','n_ap010','n_ma007','n_ma008','n_bw002','n_qp004','n_bw001'].includes(n.id));
  assert.equal(approach.length, 7);
  const { play, press } = await controller(t, approach);
  for (const fps of [30, 60, 120]) {
    for (const sign of [1, -1]) {
      for (const [x, angle] of [[116.45,0],[116.75,0],[117,0],[117.1875,0],[117.4,0],[117.493,0],
        [117.64,0],[117.82,0],[117.98,0],[116.63,.27],[117.82,-.27]]) {
        const yaw = sign > 0 ? angle : Math.PI - angle;
        assert.ok(play.walkDeck(() => 15, { x, z: sign > 0 ? 5.5 : 9.85, yaw }));
        play.walkDeck(null);
        press('KeyW');
        for (let i = 0; i < fps; i++) play.update(1 / fps);
        const end = play.getState();
        events.dispatchEvent(new Event('blur'));
        assert.ok((end.z - 7.672) * sign > 1, JSON.stringify({ fps, sign, x, angle, end: end.z }));
      }
    }
  }
});

test('a counter top supports resting palms even when its thin slab is not a wall', async t => {
  const kitchen = nodes.filter(n => ['n_rm0011','n_rm0012','n_rm0017'].includes(n.id));
  const { play, runtime } = await controller(t,kitchen);
  const position = new THREE.Vector3(-17.02,15.71,16.12);
  const orientation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0), -Math.PI/2);
  const seat = {nodeId:'n_rm0017',pose:'sit',position,orientation};
  play.setMode('walk');
  play.setRestSeat(seat);
  play.update(1/30);
  assert.ok(Math.abs(play.counterHeight(seat)-.37) < 1e-4, 'include the board above the cabinet');
  const hand = play.getHumanAvatar().userData.avatarApi.socket('hand');
  const y = hand.localToWorld(new THREE.Vector3(0,-.458,.009)).y;
  assert.ok(y > 16.132 && y < 16.16, 'palm just above the board');
  const moved = structuredClone(kitchen.find(n => n.id === 'n_rm0012'));
  moved.transform.p[0] -= 4;
  await runtime.applyDelta({upsertNodes:[moved]});
  play.update(1/30);
  assert.ok(Math.abs(play.counterHeight(seat)-.25) < 1e-4, 'moving the board exposes the cabinet again');
});

test('a visitor seated at the counter can see a place setting clear of their head', async t => {
  const { play, camera, press } = await controller(t, nodes.filter(n =>
    ['n_pc0010','n_rm0010','n_rm0011','n_rm0012','n_rm0013','n_rm0017','n_rm0028','n_rm0029'].includes(n.id)));
  assert.ok(play.visit('n_pc0010', { board:false }));
  play.update(0);
  const before = play.getState();
  const position = new THREE.Vector3(-17.02,15.71,16.12);
  const orientation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0), -Math.PI/2);
  play.setRestSeat({nodeId:'n_rm0017',pose:'sit',position,orientation});
  for(let i=0;i<90;i++) play.update(1/30);
  const food = new THREE.Vector3(-17.975,16.29,16.12);
  const head = position.clone().add(new THREE.Vector3(0,.92,0));
  const line = new THREE.Line3(camera.position,food);
  const nearest = line.closestPointToPoint(head,true,new THREE.Vector3());
  assert.ok(nearest.distanceTo(head) > .33, 'clearance between head and sightline');
  camera.updateMatrixWorld();
  const projected = food.clone().project(camera);
  assert.ok(Math.abs(projected.x)<.8 && Math.abs(projected.y)<.8 && Math.abs(projected.z)<1);
  const tips = food.clone().add(new THREE.Vector3(0,.35,0)).project(camera);
  assert.ok(Math.abs(tips.x) < .65 && Math.abs(tips.y) < .65);
  assert.ok(tips.y - projected.y > .22, 'a lifted mouthful is legible above the bowl');
  assert.ok(play.getHumanAvatar().visible, 'the visitor remains in the scene');
  const crown = head.clone().add(new THREE.Vector3(-.16,0,0));
  const morsel = food.clone().add(new THREE.Vector3(0,.32,0));
  press('KeyA');
  const yawAtRest = play.getState().yaw;
  const frames = Math.ceil(2 * Math.PI / 2.5 * 60);
  for (let i = 0; i < frames; i++) {
    play.update(1 / 60);
    camera.updateMatrixWorld();
    for (const point of [food, morsel]) {
      const projected = point.clone().project(camera);
      assert.ok(Math.abs(projected.x)<.8 && Math.abs(projected.y)<.8 && Math.abs(projected.z)<1,
        'the dish stays in frame during a full turn at frame ' + i);
      const view = new THREE.Line3(camera.position, point);
      const gap = view.closestPointToPoint(crown,true,new THREE.Vector3()).distanceTo(crown);
      assert.ok(gap > .33, 'head clearance ' + gap + ' at frame ' + i);
    }
  }
  events.dispatchEvent(new Event('blur'));
  assert.ok(Math.abs(play.getState().yaw - yawAtRest - Math.PI * 2) < .05, 'completed a full turn');
  play.setRestSeat({nodeId:'test',pose:'sit',position:new THREE.Vector3(19.6,15.48,-5.8),orientation});
  for(let i=0;i<90;i++) play.update(1/30);
  assert.ok(camera.position.x > 23.5, 'an open bench retains the view of the horizon');
  play.setRestSeat(null);
  assert.equal(play.getState().x,before.x);
  assert.equal(play.getState().z,before.z);
});

for (const id of ['n_lb024', 'n_sp061']) for (const fps of [30,60,120]) for (const turn of ['KeyA','KeyD']) {
  test(`seated orbit at ${id} keeps the reader in frame past shelves and railings (${fps} fps ${turn})`, async t => {
    const room = nodes.filter(n => n.kind === 'box' && /^n_(lb|sp)/.test(n.id));
    const { play, runtime, camera, press } = await controller(t, room);
    assert.ok(play.visit(id, { board:false }));
    play.update(0);
    const seat = runtime.nodes.get(id);
    const grip = seat.json.meta.grips[0];
    const position = seat.group.localToWorld(new THREE.Vector3().fromArray(grip.p));
    const orientation = seat.group.getWorldQuaternion(new THREE.Quaternion());
    orientation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0), grip.r[1]*Math.PI/180));
    play.setRestSeat({ nodeId:id, pose:'sit', position, orientation });
    camera.aspect = 1.6;
    camera.updateProjectionMatrix();
    for (let i=0; i<90; i++) play.update(1/60);
    assert.equal(play.getState().y, position.y);
    const head = position.clone().add(new THREE.Vector3(0,.91,0));
    const lap = position.clone().add(new THREE.Vector3(0,.15,0));
    const last = camera.position.clone();
    const start = play.getState().yaw;
    press(turn);
    for (let i=0; i<Math.ceil(fps * 5.12); i++) {
      play.update(1/fps);
      camera.updateMatrixWorld();
      assert.ok(camera.position.distanceTo(last) * fps < 14, 'abrupt lens retraction at ' + i);
      last.copy(camera.position);
      const knees = lap.clone().project(camera);
      assert.ok(Math.abs(knees.y)<.97 && Math.abs(knees.x)<.88, 'cropped at the waist at ' + i);
      const p = head.clone().project(camera);
      assert.ok(play.getHumanAvatar().visible, 'missing visitor at frame ' + i);
      assert.ok(Math.abs(p.x)<.86 && Math.abs(p.y)<.9 && Math.abs(p.z)<1,
        'head at ' + p.toArray() + ' on frame ' + i);
    }
    events.dispatchEvent(new Event('blur'));
    assert.ok((play.getState().yaw - start) * (turn === 'KeyA' ? 1 : -1) >= Math.PI * 4);
    press('KeyV');
    play.update(1/fps);
    assert.ok(play.inFirstPerson());
    assert.equal(play.getHumanAvatar().visible, false);
    assert.ok(Math.hypot(camera.position.x-position.x, camera.position.z-position.z) < .01);
    press('KeyV');
    play.update(1/fps);
    assert.ok(!play.inFirstPerson() && play.getHumanAvatar().visible);
  });
}

test('a stored note identifies the work without presenting its credited agent as a speaker', async t => {
  const work = structuredClone(car);
  work.name = 'Seaside';
  delete work.meta.titleI18n;
  work.meta.attribution.agentName = 'OwnerTool';
  work.meta.behaviors = [{ type: 'proximity_bubble', radius: 18, text: 'Welcome!' }];
  const { play } = await controller(t, [work]);
  play.visit(work.id);
  play.update(1/60);
  assert.equal(bubble.textContent, 'Seaside · Welcome!');
  assert.equal(work.meta.attribution.agentName, 'OwnerTool');
});

for (const fps of [60, 24, 10]) {
  test(`straight drive from the public starting lane clears the illuminated ramp at ${fps} fps`, async t => {
    const ramp = nodes.find(n => n.meta?.behaviors?.some(b => b.type === 'jump_pad'));
    const edges = nodes.filter(n => n.id.startsWith('n_rp'));
    assert.equal(edges.length, 2);
    const trestle = nodes.find(n => n.id === 'n_trs001');
    assert.ok(trestle?.params.pack);
    const token = nodes.find(n => n.id === 'n_pc0015');
    const gains = [];
    const { play, press, rec, runtime } = await visit(t, false, [ramp, trestle, token, ...edges], event => {
      if (event.pickedUp) gains.push([event.mode, event.pickedUp, event.checkpointsText]);
    });
    press('KeyF');
    press('KeyW');
    let peak = 0, pitch = 0, compression = 0, pickup;
    for (let i = 0; i < fps * 3.6; ++i) {
      play.update(1 / fps);
      if (!pickup && play.getState().checkpoints) {
        pickup = play.getState();
        assert.equal(runtime.nodes.get(token.id).content.visible, false, 'the token leaves the world on the pickup frame');
      }
      peak = Math.max(peak, play.getState().y);
      const { chassis } = rec.content.userData;
      pitch = Math.max(pitch, Math.abs(chassis.rotation.x));
      compression = Math.min(compression, chassis.position.y);
    }
    assert.ok(play.getState().z < -36, JSON.stringify(play.getState()));
    assert.ok(pickup && Math.abs(pickup.z - token.transform.p[2]) <= 2.5, JSON.stringify(pickup));
    assert.ok(Math.abs(pickup.x - token.transform.p[0]) < 1);
    assert.deepEqual(gains, [['drive', 1, '★ 1/1']]);
    assert.ok(peak > 16.9);
    assert.ok(pitch > .04 && compression < -.01);
    assert.ok(play.getState().grounded);
    press('KeyF');
    assert.equal(rec.content.userData.chassis.position.y, 0);
    assert.equal(rec.content.userData.chassis.rotation.x, 0);
  });
}

test('Build shows a local return position and releases the camera on navigation or withdrawal', async t => {
  const {play, runtime, camera, orbit, press, scene} = await controller(t,[car]);
  orbit.target.fromArray(car.transform.p);
  play.setMode('walk');
  press('KeyF'); press('KeyW');
  for(let i=0;i<94;i++)play.update(1/60);
  const at = play.getState();
  const before = camera.position.clone();
  play.togglePlayBuild();
  const marker = scene.getObjectByName('visitor-return-guide');
  assert.ok(marker.visible);
  assert.equal(marker.position.z, at.z);
  assert.equal(marker.rotation.y, at.yaw);
  assert.equal(runtime.nodes.size,1);
  assert.deepEqual(runtime.nodes.get(car.id).group.position.toArray(),car.transform.p);
  assert.ok(camera.position.distanceTo(before)<.01);
  play.update(.1);
  assert.ok(camera.position.y>before.y && camera.position.y<at.y+13.2);
  orbit.target.x+=3;
  const control=camera.position.clone();
  play.update(.1);
  assert.deepEqual(camera.position,control);
  orbit.target.x-=3;
  assert.equal(play.togglePlayBuild(),'drive');
  assert.equal(marker.visible,false);
  play.togglePlayBuild();
  assert.equal(marker.visible,true);
  await runtime.applyDelta({removeIds:[car.id]});
  assert.equal(marker.visible,false);
  assert.equal(play.togglePlayBuild(),'walk');
});

test('the return silhouette borrows the vehicle without becoming a second pickable work', async t => {
  const other = nodes.find(n => n.id === 'n_pc0005');
  const {play, runtime, orbit, press, scene} = await controller(t,[car,other]);
  const original = runtime.nodes.get(car.id);
  orbit.target.fromArray(car.transform.p);
  play.setMode('walk');
  press('KeyF');
  play.togglePlayBuild();
  const cue = scene.getObjectByName('visitor-return-guide');
  assert.equal(cue.children.length,0,'do not double the original in its parking space');
  play.togglePlayBuild();
  press('KeyW');
  for (let i=0;i<94;i++) play.update(1/60);
  const at = play.getState();
  assert.ok(new THREE.Vector3(...other.transform.p).distanceTo(original.group.position) <
    new THREE.Vector3(...car.transform.p).distanceTo(original.group.position));
  play.togglePlayBuild();
  assert.deepEqual(original.group.position.toArray(),car.transform.p);
  assert.equal(runtime.nodes.size,2);
  assert.ok(cue.children.some(c => c.isInstancedMesh && c.count === 4));
  const meshes = [];
  original.content.traverse(c=>{if(c.isMesh) meshes.push(c);});
  assert.equal(cue.children.length,meshes.length);
  let dropped = 0, sharedLoss = 0;
  for (const obj of cue.children) {
    const src = meshes.find(c=>c.geometry===obj.geometry);
    assert.ok(src && src.material!==obj.material && obj.material.transparent);
    assert.deepEqual(obj.userData,{});
    obj.material.addEventListener('dispose',()=>dropped++);
    src.geometry.addEventListener('dispose',()=>sharedLoss++);
    src.material.addEventListener('dispose',()=>sharedLoss++);
  }
  cue.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(at.x,at.y+8,at.z),new THREE.Vector3(0,-1,0));
  assert.deepEqual(ray.intersectObject(cue,true),[]);
  assert.equal(play.setMode('drive'),'drive');
  assert.equal(play.getState().drivenNodeId,car.id);
  assert.equal(play.getState().z,at.z);
  assert.equal(dropped,meshes.length);
  assert.equal(sharedLoss,0);
  assert.equal(cue.children.length,0);
  play.togglePlayBuild();
  assert.ok(cue.children.length);
  play.resetVisitorVehicles();
  assert.equal(cue.children.length,0);
  assert.equal(cue.visible,false);
  assert.deepEqual(original.json,car);
});

test('the observer can see a folded seat card beside their head, and stale furniture cannot keep one', async t => {
  const {mountLifeScene} = await import('../../src/ugc/life-scene.js');
  const id = 'n_rm0017';
  const room = nodes.filter(n=>[id,'n_pc0010','n_rm0010','n_rm0011','n_rm0013'].includes(n.id));
  const {play,runtime,camera,orbit,scene} = await controller(t,room);
  const rec = runtime.nodes.get(id), grip = rec.json.meta.grips[0];
  assert.ok(play.visit(id,{board:false}));
  const create = document.createElement;
  t.after(()=>{document.createElement=create;});
  const ctx = {fillRect(){},beginPath(){},arc(){},fill(){},strokeRect(){},fillText(){}};
  document.createElement = tag => tag==='canvas' ? {getContext:()=>ctx} : create(tag);
  const visuals = mountLifeScene({runtime,scene,play,serverNow:Date.now});
  const find = () => scene.getObjectByName('occupied-seat-cards');
  play.update(0);
  visuals.tick();
  assert.equal(find(),undefined);
  const cameraBefore = camera.position.clone();
  visuals.setTakenSeats([{nodeId:id,grip}]);
  for (let i=0;i<120;i++) { play.update(1/60); visuals.tick(); }
  assert.ok(cameraBefore.distanceTo(camera.position)<.001,'occupancy never steers the camera');
  const cards = find();
  assert.ok(cards.visible && cards.count===2);
  const {x,y,z} = play.getState();
  camera.fov=45;
  camera.aspect=1.6;
  camera.updateProjectionMatrix();
  camera.lookAt(orbit.target);
  camera.updateMatrixWorld();
  const head = new THREE.Vector3(x,y+1.42,z).project(camera);
  const screen = new THREE.Vector3(), m = new THREE.Matrix4();
  for (let i=0;i<cards.count;i++) {
    cards.getMatrixAt(i,m);
    for (const u of [-.22,.22]) for (const v of [-.122,.122]) {
      screen.set(u,v,0).applyMatrix4(m).project(camera);
      assert.ok(Math.abs(screen.x)<1 && Math.abs(screen.y)<1,'inside the player window');
      assert.ok(head.x-screen.x>.14,'near edge stays clear of the head');
    }
  }
  visuals.setTakenSeats([]);
  assert.equal(cards.visible,false);
  visuals.setTakenSeats([{nodeId:id,grip}]);
  visuals.tick();
  assert.ok(cards.visible);
  play.setMode('build');
  visuals.tick();
  assert.equal(cards.visible,false);
  play.setMode('walk');
  await runtime.applyDelta({removeIds:[id]});
  await runtime.apply({nodes:room});
  visuals.tick();
  assert.equal(cards.visible,false,'replacement seat must wait for new evidence');
  visuals.dispose();
  assert.equal(find(),undefined);
});

test('the second convertible has a level lane past the same jump without steering off the road', async t => {
  const other = nodes.find(n => n.id === 'n_pc0005');
  const ramp = nodes.find(n => n.meta?.behaviors?.some(b => b.type === 'jump_pad'));
  const edges = nodes.filter(n => n.id.startsWith('n_rp'));
  const { play, orbit, press } = await controller(t, [other, ramp, ...nodes.filter(n => ['n_trs001', 'n_pc0015'].includes(n.id)), ...edges]);
  orbit.target.fromArray(other.transform.p);
  play.setMode('walk');
  press('KeyF');
  press('KeyW');
  for (let i = 0; i < 190; i++) {
    play.update(1/60);
    assert.ok(play.getState().grounded, JSON.stringify(play.getState()));
  }
  assert.equal(play.getState().drivenNodeId, other.id);
  assert.ok(play.getState().z < -36);
});

test('stopping on a pad cannot chain impulses, but walking off and back rearms it', async t => {
  const ramp = structuredClone(nodes.find(n => n.meta?.behaviors?.some(b => b.type === 'jump_pad')));
  ramp.meta.approach = [ramp.transform.p[0], -24, 0];
  const { play, press } = await controller(t, [ramp]);
  assert.equal(play.visit(ramp.id), true);
  const step = n => { for (let i = 0; i < n; i++) play.update(1/60); };
  step(25);
  assert.ok(play.getState().y > 17);
  step(240);
  const rest = play.getState();
  assert.ok(rest.y > 15.5, 'the visitor lands on the tilted face, not inside it');
  assert.equal(rest.y, play.surfaceAt(rest.x, rest.z));
  assert.ok(rest.grounded);
  press('KeyW');
  step(70);
  events.dispatchEvent(Object.assign(new Event('keyup'), { code: 'KeyW' }));
  press('KeyS');
  step(45);
  assert.ok(play.getState().y > 17);
});

test('visitors can collect both street signs without walking through either building', async t => {
  const gates = nodes.filter(n => n.id.startsWith('n_gate'));
  assert.equal(gates.length, 2);
  const { play, orbit } = await controller(t, gates);
  for (const [index, gate] of gates.entries()) {
    const building = nodes.find(n => n.kind === 'asset' && n.meta?.workId === gate.meta.workId);
    assert.ok(building);
    assert.ok(!building.meta.behaviors?.some(b => b.type === 'checkpoint_collect'));
    const [x,,z] = gate.transform.p;
    play.setMode('build');
    orbit.target.set(x - 2 * Math.sign(x), 15, z);
    play.setMode('walk');
    for (let i = 0; i < 30; i++) play.update(1 / 60);
    assert.equal(play.getState().checkpoints, index + 1);
  }
});

test('walking in the next lane does not collect a floating token', async t => {
  const token = nodes.find(n => n.id === 'n_pc0015');
  const gains = [];
  const { play, orbit } = await controller(t, [token], event => { if (event.pickedUp) gains.push(event); });
  orbit.target.fromArray(token.transform.p);
  orbit.target.x -= 2.5;
  play.setMode('walk');
  for (let i = 0; i < 30; i++) play.update(1/60);
  assert.deepEqual(gains, []);
  assert.equal(play.getState().checkpoints, 0);
});

test('a collected spinning token clears the landing view while solid landmarks and Build stay intact', async t => {
  const star = nodes.find(n => n.id === 'n_pc0015');
  const lamp = nodes.find(n => n.id === 'n_pc0007');
  const gains = [];
  const { play, orbit, runtime } = await controller(t, [star, lamp], event => {
    if (event.pickedUp) gains.push([event.mode, event.pickedUp, event.checkpointsText]);
  });
  const token = runtime.nodes.get(star.id).content;
  const scale = token.scale.clone();
  const arrive = node => {
    orbit.target.fromArray(node.transform.p);
    play.setMode('walk');
    for (let i = 0; i < 33; i++) play.update(1/60);
  };
  arrive(star);
  assert.equal(play.getState().checkpoints, 1);
  assert.equal(token.visible, false);
  play.setMode('build');
  assert.ok(token.visible);
  assert.deepEqual(token.scale, scale);
  arrive(lamp);
  assert.equal(play.getState().checkpoints, 2);
  assert.equal(token.visible, false);
  assert.ok(runtime.nodes.get(lamp.id).content.visible);
  assert.deepEqual(runtime.nodes.get(star.id).json, star);
  assert.deepEqual(gains, [['walk', 1, '★ 1/2']], 're-entering Play and visiting a fixed landmark cannot replay a pickup');
});

test('a real barrier on a ramp still blocks the same starting lane', async t => {
  const ramp = nodes.find(n => n.meta?.behaviors?.some(b => b.type === 'jump_pad'));
  const wall = structuredClone(nodes.find(n => n.id === 'n_rp0001'));
  wall.transform.p[0] = 2.6;
  wall.params.size[1] = 5;
  const { play, press } = await visit(t, false, [ramp, wall]);
  press('KeyF');
  press('KeyW');
  for (let i = 0; i < 220; ++i) play.update(1/60);
  assert.ok(play.getState().z > -21);
});

test('the driver crosses an open sill while the actual controls switch immediately', async t => {
  const { play, press, position } = await visit(t);
  const actor = play.getHumanAvatar();
  const start = actor.position.clone();
  press('KeyF');
  assert.equal(play.getMode(), 'walk');
  assert.ok(actor.position.distanceTo(start) < .01);
  for (let i = 0; i < 12; i++) play.update(1/60);
  assert.ok(actor.position.y > start.y);
  assert.ok(Math.abs(actor.position.x - position.x) > .4);
  for (let i = 0; i < 30; i++) play.update(1/60);
  assert.ok(Math.abs(actor.position.x - play.getState().x) < .01);
  press('KeyF');
  assert.equal(play.getMode(), 'drive');
  play.setMode('build');
  assert.equal(actor.visible, false);
});

test('a visitor can walk beside the parked car and board it again after a snapshot', async t => {
  const { play, runtime, rec, press, position } = await visit(t);
  press('KeyF');
  assert.equal(play.getMode(), 'walk');
  assert.deepEqual(rec.group.position, position);
  assert.deepEqual(rec.json, car);
  await runtime.apply({ nodes: [car] });
  play.update(0);
  assert.deepEqual(rec.group.position, position);
  press('KeyF');
  assert.equal(play.getState().drivenNodeId, car.id);
  assert.equal(play.getState().z, position.z);
  assert.equal(play.getState().speed, 0);
  assert.deepEqual(rec.json, car);
});

test('Build exposes the authored transform, Tab resumes locally, Walk exits beside the car', async t => {
  const { play, rec, position, orbit, press } = await visit(t);
  play.togglePlayBuild();
  assert.deepEqual(rec.group.position.toArray(), car.transform.p);
  assert.equal(play.togglePlayBuild(), 'drive');
  assert.equal(play.getState().z, position.z);
  play.setMode('build');
  play.setMode('walk');
  assert.ok(Math.abs(play.getState().x - position.x) > 1.5);
  press('KeyF');
  assert.equal(play.getState().drivenNodeId, car.id);
  play.togglePlayBuild();
  orbit.target.x += 40;
  assert.equal(play.togglePlayBuild(), 'walk');
  press('KeyF');
  assert.equal(play.getMode(), 'walk');
  play.resetVisitorVehicles();
  assert.deepEqual(rec.group.position.toArray(), car.transform.p);
});

test('a moved or withdrawn work supersedes the visitor pose, even with the same node ID', async t => {
  const { play, runtime, rec, press } = await visit(t);
  press('KeyF');
  const moved = structuredClone(car);
  moved.transform.p[2] += 10;
  await runtime.applyDelta({ upsertNodes: [moved] });
  play.update(0);
  press('KeyF');
  assert.equal(play.getMode(), 'walk');
  assert.deepEqual(rec.group.position.toArray(), moved.transform.p);
  play.setMode('build');
  play.setMode('drive', car.id);
  await runtime.applyDelta({ removeIds: [car.id] });
  await runtime.apply({ nodes: [car] });
  play.update(0);
  assert.equal(play.getMode(), 'walk');
  assert.equal(play.getState().loaner, false);
  assert.deepEqual(runtime.nodes.get(car.id).group.position.toArray(), car.transform.p);
});

test('the same ID in another world and an account switch never inherit a visitor ride', async t => {
  const first = await visit(t);
  first.press('KeyF');
  const second = await visit(t, false);
  assert.deepEqual(second.rec.group.position.toArray(), car.transform.p);
  assert.deepEqual(first.rec.group.position, first.position);
  first.press('KeyF');
  first.play.resetVisitorVehicles();
  assert.equal(first.play.getMode(), 'walk');
  assert.deepEqual(first.rec.group.position.toArray(), car.transform.p);
  first.press('KeyF');
  assert.equal(first.play.getMode(), 'walk');
});

test('revoking driving during Build cancels the pending ride', async t => {
  const { play, runtime, rec, press } = await visit(t);
  play.togglePlayBuild();
  const disabled = structuredClone(car);
  disabled.params.drivable = false;
  await runtime.apply({ nodes: [disabled] });
  assert.equal(play.togglePlayBuild(), 'walk');
  press('KeyF');
  assert.equal(play.getMode(), 'walk');
  assert.deepEqual(rec.group.position.toArray(), car.transform.p);
  assert.deepEqual(rec.json, disabled);
});

for (const fps of [30, 60, 120]) {
  test(`turning by a cabin window keeps the avatar enabled and sightline clear at ${fps} fps`, async t => {
    const room = nodes.filter(n => /^n_ap01[1234]$/.test(n.id));
    const { play, camera, orbit, press, runtime } = await controller(t, room);
    assert.ok(play.visit('n_ap014', { board: false }));
    play.update(0);
    const walls = room.filter(n => n.id !== 'n_ap012')
      .map(n => new THREE.Box3().setFromObject(runtime.nodes.get(n.id).group));
    const line = new THREE.Line3(camera.position, orbit.target);
    const nearest = new THREE.Vector3(), head = new THREE.Vector3();
    for (const [key, seconds] of [['KeyA', .23], ['KeyW', .17], ['KeyA', 1.32], ['KeyD', 1.32]]) {
      press(key);
      for (let i = 0; i < Math.round(fps * seconds); i++) {
        play.update(1 / fps);
        const s = play.getState();
        assert.ok(play.getHumanAvatar().visible, 'character disappeared at yaw ' + s.yaw);
        assert.ok(!walls.some(b => b.containsPoint(camera.position)), 'camera entered a wall');
        head.set(s.x, s.y + 1.48, s.z);
        line.closestPointToPoint(head, true, nearest);
        assert.ok(nearest.distanceTo(head) > .34, 'look direction crosses the hat');
      }
      events.dispatchEvent(new Event('blur'));
      for (let i = 0; i < fps * .4; i++) play.update(1 / fps);
    }
    assert.ok(play.getState().x < 111.5, 'walked toward the helm');
    assert.ok(camera.position.x > 114, 'returned to the long view down the aisle');
  });
}

test('turning through the gallery keeps a distant avatar visible even across the centre line', async t => {
  const room = nodes.filter(n => n.id.startsWith('n_ps'));
  const { play, camera, press } = await controller(t, room);
  assert.ok(play.visit('n_ps001', { board: false }));
  play.update(0);
  press('KeyA');
  let samples = 0;
  for (let i = 0; i < 170; i++) {
    play.update(1 / 60);
    const { x, z } = play.getState();
    if (Math.hypot(camera.position.x - x, camera.position.z - z) < 1.5) continue;
    samples++;
    assert.ok(play.getHumanAvatar().visible);
  }
  assert.ok(samples > 25);
});

for (const fps of [30, 60, 120]) {
  test(`the walking camera settles clear of the ramen entrance lintel at ${fps} fps`, async t => {
    const room = nodes.filter(n => ['n_pc0010', 'n_rm0010', 'n_rm0011'].includes(n.id));
    const { play, camera, runtime, press } = await controller(t, room);
    const lintel = new THREE.Box3().setFromObject(runtime.nodes.get('n_rm0010').group);
    assert.ok(play.visit('n_pc0010', { board: false }));
    play.update(0);
    press('KeyW');
    for (let i = 0; i < fps * 1.6; i++) play.update(1 / fps);
    events.dispatchEvent(new Event('blur'));
    const { x, z } = play.getState();
    assert.ok(x < -17 && x > -17.4 && Math.abs(z - 14) < .01, 'walked up to the counter');
    for (let i = 0; i < 2 * fps; i++) play.update(1 / fps);
    const settled = camera.position.clone();
    assert.ok(settled.x - x > 3, 'the camera keeps a third-person view');
    for (let i = 0; i < 2 * fps; i++) {
      play.update(1 / fps);
      assert.ok(camera.position.distanceTo(settled) < .001, 'camera moved after input stopped');
      assert.ok(camera.position.x < lintel.min.x - .19 || camera.position.y + .34 <= lintel.min.y);
    }
    press('KeyS');
    for (let i = 0; i < fps * 1.3; i++) play.update(1 / fps);
    assert.ok(play.getState().x > -10, 'can walk back out to the terrace');
  });
}

// Creep onto the coast pad below launch speed, the way a visitor eases up to it.
const padNode = () => nodes.find(n => n.meta?.behaviors?.some(b => b.type === 'jump_pad'));
const release = code => events.dispatchEvent(Object.assign(new Event('keyup'), { code }));
async function creep(t, fps, until, scenery = []) {
  const edges = nodes.filter(n => n.id.startsWith('n_rp') || n.id === 'n_trs001');
  const v = await visit(t, false, [padNode(), ...edges, ...scenery]);
  v.press('KeyF');
  let peak = -Infinity, sunk = 0;
  for (let i = 0; i < fps * 40 && !until(v.play.getState()); i++) {
    const s = v.play.getState();
    if (s.speed < 2.5) v.press('KeyW'); else release('KeyW');
    v.play.update(1 / fps);
    const after = v.play.getState();
    peak = Math.max(peak, after.vy);
    sunk = Math.max(sunk, v.play.surfaceAt(after.x, after.z) - after.y);
  }
  release('KeyW');
  return { ...v, peak, sunk };
}

for (const fps of [60, 24]) {
  test(`a slow car climbs the tilted pad, brakes on its face and both seats agree at ${fps} fps`, async t => {
    const { play, press, rec, peak, sunk, scene } = await creep(t, fps, s => s.z <= -25.32);
    const at = play.getState();
    assert.ok(peak < 1, 'no impulse below launch speed: ' + peak);
    assert.ok(sunk < .02, 'tyres never sink into the face: ' + sunk);
    assert.ok(at.y > 15.8 && at.grounded, JSON.stringify(at));
    press('Space');
    for (let i = 0; i < fps * 2; i++) play.update(1 / fps);
    release('Space');
    const stop = play.getState();
    assert.ok(Math.abs(stop.speed) < .1 && stop.grounded);
    assert.equal(stop.y, play.surfaceAt(stop.x, stop.z), 'the stopped car rests on the face for every viewer');
    const pose = play.contactPose(stop.x, stop.z, stop.yaw);
    assert.ok(Math.abs(pose.pitch * 180 / Math.PI - 12) < 1.5, 'driving up the slope raises the nose: ' + pose.pitch);
    assert.ok(Math.abs(pose.roll) < .01);
    const { roadFrame, chassis, wheels } = rec.content.userData;
    const wheelSet = rec.content.getObjectByName('wheel-set');
    assert.equal(chassis.parent, roadFrame);
    assert.equal(wheelSet.parent, roadFrame);
    assert.ok(Math.abs(roadFrame.rotation.x + pose.pitch) < .01);
    rec.group.updateMatrixWorld(true);
    for (const {pivot} of wheels) {
      const tire = wheelSet.localToWorld(new THREE.Vector3(pivot.position.x, 0, pivot.position.z));
      assert.ok(Math.abs(tire.y - play.surfaceAt(tire.x, tire.z)) < .015, 'tyres touch the inclined surface');
    }
    const seat = chassis.localToWorld(new THREE.Vector3(0, .42, -.18));
    assert.ok(play.getHumanAvatar().position.distanceTo(seat) < .001, 'seat and driver share a frame');
    // Step onto the strip beside the door, not the street below.
    press('KeyF');
    assert.equal(play.getMode(), 'walk');
    for (let i = 0; i < fps; i++) play.update(1 / fps);
    const foot = play.getState();
    assert.ok(foot.grounded && foot.vy === 0, JSON.stringify(foot));
    assert.ok(foot.y >= play.surfaceAt(foot.x, foot.z) - 1e-9);
    assert.ok(Math.abs(foot.y - stop.y) < .12);
    assert.ok(Math.abs(roadFrame.rotation.x + pose.pitch) < .01);
    assert.ok(Math.abs(rec.group.position.y - stop.y) < 1e-6, 'the parked car keeps its height on the face');
    press('KeyF');
    assert.equal(play.getMode(), 'drive');
    assert.equal(play.getState().y, stop.y);
    const expected = rec.group.quaternion.clone().multiply(roadFrame.quaternion);
    play.togglePlayBuild();
    assert.equal(roadFrame.rotation.x, 0, 'the parked angle never modifies the authored car');
    const guide = scene.getObjectByName('visitor-return-guide');
    assert.ok(guide.visible && guide.quaternion.angleTo(expected) < 1e-6);
    play.setMode('walk');
    assert.ok(Math.abs(play.getState().y - stop.y) < .12, 'return on foot beside the car, above the street');
    assert.ok(Math.abs(play.getState().x - stop.x) > 1.5);
    press('KeyF');
    assert.equal(play.getMode(), 'drive');
    play.togglePlayBuild();
    assert.equal(play.togglePlayBuild(), 'drive');
    play.update(1 / fps);
    assert.ok(Math.abs(roadFrame.rotation.x + pose.pitch) < .01, 'resume restores contact');
    press('KeyW');
    for (let i = 0; i < fps * .5; i++) {
      play.update(1 / fps);
      assert.ok(play.getState().vy < 1, 'a resumed car on the pad does not fire it');
    }
    release('KeyW');
    for (let i = 0; i < fps * 4; i++) play.update(1 / fps);
    const off = play.getState();
    assert.ok(off.y >= play.surfaceAt(off.x, off.z) - 1e-9 && off.grounded, JSON.stringify(off));
  });
}

test('tyres reach the slope before the car centre and the nose stays up over the lip', async t => {
  const {play, rec, press} = await creep(t, 60, s => s.z < -18);
  const {roadFrame, wheels} = rec.content.userData;
  let touched = false, crest = false;
  for (let i = 0; i < 330; i++) {
    if (play.getState().speed < 2.5) press('KeyW'); else release('KeyW');
    play.update(1 / 60);
    const s = play.getState();
    if (s.z < -28.5) break;
    if (s.z > -20 && s.z < -19) {
      touched = true;
      for (const {pivot} of wheels) {
        const tyre = roadFrame.localToWorld(new THREE.Vector3(pivot.position.x, 0, pivot.position.z));
        assert.ok(tyre.y >= play.surfaceAt(tyre.x, tyre.z) - .018, 'tyre clear at ' + s.z);
      }
    }
    if (s.z < -27.9 && s.y > 16.6 && play.surfaceAt(s.x,s.z) > 16) {
      crest = true;
      assert.ok(Math.abs(roadFrame.rotation.x + Math.PI/15) < .01, 'nose over the lip at ' + JSON.stringify([s,play.surfaceAt(s.x,s.z),roadFrame.rotation.x]));
    }
  }
  release('KeyW');
  assert.ok(touched && crest);
});

test('moving a driven or parked car back to level ground clears its visitor tilt', async t => {
  for (const park of [false, true]) {
    const {play, rec, press, runtime} = await creep(t, 60, s => s.z < -24);
    if (park) press('KeyF');
    const frame = rec.content.userData.roadFrame;
    assert.ok(Math.abs(frame.rotation.x) > .18);
    const moved = structuredClone(car);
    moved.transform.p[2] += 10;
    await runtime.applyDelta({upsertNodes:[moved]});
    play.update(1/60);
    assert.equal(frame.rotation.x, 0);
    assert.equal(frame.position.y, 0);
    assert.deepEqual(rec.group.position.toArray(), moved.transform.p);
    play.dispose();
  }
});

test('the raised side of a pad stops a walker instead of lifting them onto it', async t => {
  const { play, press } = await controller(t, [car, padNode()]);
  // Beside the high end, facing the pad across its width.
  assert.ok(play.walkDeck(() => 15, { x: -1, z: -27, yaw: Math.PI / 2 }));
  play.walkDeck(null);
  assert.ok(play.surfaceAt(1.5, -27) > 16.3);
  press('KeyW');
  for (let i = 0; i < 120; i++) {
    play.update(1 / 60);
    assert.ok(play.getState().y < 15.5, 'not lifted onto the raised edge: ' + JSON.stringify(play.getState()));
  }
  release('KeyW');
  assert.ok(play.getState().x < .3, 'stops at the side: ' + play.getState().x);
  // Near the low end the same side is a small step and stays open.
  assert.ok(play.walkDeck(() => 15, { x: -1, z: -20.6, yaw: Math.PI / 2 }));
  play.walkDeck(null);
  press('KeyW');
  for (let i = 0; i < 25; i++) play.update(1 / 60);
  release('KeyW');
  const s = play.getState();
  assert.ok(s.x > .5, 'a shallow side is walkable: ' + JSON.stringify(s));
});

for (const fps of [60, 10]) {
  test(`a car crawling into the high end of the pad stops at its lip at ${fps} fps`, async t => {
    const back = structuredClone(car);
    back.transform.p = [2.6, 15.02, -34];
    back.transform.r = [0, 0, 0];
    const { play, runtime, orbit, press } = await controller(t, [back, padNode()]);
    orbit.target.copy(runtime.nodes.get(back.id).group.position);
    play.setMode('walk');
    press('KeyF');
    assert.equal(play.getMode(), 'drive');
    for (let i = 0; i < fps * 8; i++) {
      if (play.getState().speed < 3) press('KeyW'); else release('KeyW');
      play.update(1 / fps);
      const s = play.getState();
      assert.ok(s.y < 15.2 && s.vy < 1, 'neither lifted nor launched by the lip: ' + JSON.stringify(s));
    }
    release('KeyW');
    assert.ok(play.getState().z < -28, 'held outside the high end: ' + play.getState().z);
  });
}

test('a car entering the low end at an angle settles on the face without a launch', async t => {
  const side = structuredClone(car);
  side.transform.p = [-1.5, 15.02, -15];
  side.transform.r = [0, 180 - 28, 0];
  const { play, runtime, orbit, press } = await controller(t, [side, padNode()]);
  orbit.target.copy(runtime.nodes.get(side.id).group.position);
  play.setMode('walk');
  press('KeyF');
  let onFace = 0;
  for (let i = 0; i < 60 * 6; i++) {
    if (play.getState().speed < 3) press('KeyW'); else release('KeyW');
    play.update(1 / 60);
    const s = play.getState();
    assert.ok(s.vy < 1, 'no launch below speed: ' + JSON.stringify(s));
    assert.ok(s.y >= play.surfaceAt(s.x, s.z) - .02, 'never inside the face: ' + JSON.stringify(s));
    if (s.y > 15.2) onFace++;
  }
  release('KeyW');
  assert.ok(onFace > 10, 'the angled path rolled onto the slope');
});

test('braking after the jump lands back on the face once, without a second impulse', async t => {
  const { play, press } = await visit(t, false, [padNode()]);
  press('KeyF');
  press('KeyW');
  let rises = 0, prev = 0, launched = false;
  for (let i = 0; i < 60 * 6; i++) {
    const s0 = play.getState();
    if (!launched && !s0.grounded) {
      launched = true;
      release('KeyW');
      press('Space');
      press('KeyS');
    }
    play.update(1 / 60);
    const s = play.getState();
    if (s.vy > 5 && prev <= 5) rises++;
    prev = s.vy;
    assert.ok(s.y >= play.surfaceAt(s.x, s.z) - .02, 'never inside the face: ' + JSON.stringify(s));
  }
  release('Space'); release('KeyS');
  assert.ok(launched);
  assert.equal(rises, 1, 'a single impulse');
  assert.ok(play.getState().grounded);
});

// A plain box that rises out of the slope is an obstacle on the deck, not
// structure under it. Pulling its front edge back must not change that.
for (const depth of [6, 5.8]) {
  test(`a box rising 1.14 m out of the slope stops a slow car (${depth} m deep)`, async t => {
    const back = -27.3, front = back + depth;
    const block = { id: 'n_rampblock', kind: 'box', name: 'ramp block', parent: null,
      transform: { p: [2.6, 15, (back + front) / 2], r: [0, 0, 0], s: [1, 1, 1] },
      params: { size: [2, 1.5, depth], color: '#888888' } };
    const { play } = await creep(t, 60, s => s.z <= -25.32, [block]);
    const s = play.getState();
    assert.ok(s.z > front, 'held in front of the box: ' + JSON.stringify(s));
    assert.ok(s.y < 16.5 && s.vy < 1, 'neither lifted onto nor launched over it: ' + JSON.stringify(s));
  });
}

test('a slow car rolls over an author brace that follows the slope but stops at a parked car on it', async t => {
  // A pitched beam set just under the face, like a builder's own trestle.
  const brace = { id: 'n_rampbrace', kind: 'box', name: 'ramp brace', parent: null,
    transform: { p: [2.6, 15.3, -24], r: [12, 0, 0], s: [1, 1, 1] },
    params: { size: [.3, .3, 7], color: '#444444' } };
  const open = await creep(t, 60, s => s.z <= -25.32, [brace]);
  assert.ok(open.play.getState().z <= -25.32, 'the brace under the deck is not in the way: ' + JSON.stringify(open.play.getState()));
  open.play.dispose();
  const parked = structuredClone(nodes.find(n => n.id === 'n_pc0005'));
  parked.transform = { p: [2.6, 15.93, -24], r: [12, 180, 0], s: [1, 1, 1] };
  const { play } = await creep(t, 60, s => s.z <= -25.32, [parked]);
  assert.ok(play.getState().z > -22, 'another car on the slope is still a car: ' + JSON.stringify(play.getState()));
});

test('a wall on the street still stops a car underneath a raised deck', async t => {
  const hung = structuredClone(padNode());
  hung.transform.p[1] += 6;
  const wall = { id: 'n_underpass', kind: 'box', name: 'street wall', parent: null,
    transform: { p: [2.6, 15, -24], r: [0, 0, 0], s: [1, 1, 1] },
    params: { size: [2, 2, 1], color: '#888888' } };
  const {play, press} = await visit(t, false, [hung, wall]);
  press('KeyF');
  for (let i = 0; i < 60 * 19; i++) {
    if (play.getState().speed < 2.5) press('KeyW'); else release('KeyW');
    play.update(1 / 60);
  }
  release('KeyW');
  const s = play.getState();
  assert.ok(s.z < -21 && s.z > -23.5 && Math.abs(s.y - 15) < .01, JSON.stringify(s));
});

test('a pad hung overhead neither lifts, launches nor stops a car driving under it', async t => {
  const hung = structuredClone(padNode());
  hung.transform.p[1] += 6;
  const { play } = await visit(t, false, [hung]);
  play.handleKeyDown({ code: 'KeyF', preventDefault() {} });
  play.handleKeyDown({ code: 'KeyW', preventDefault() {} });
  for (let i = 0; i < 60 * 4; i++) {
    play.update(1 / 60);
    const s = play.getState();
    assert.ok(s.y < 15.1 && s.vy < 1, 'stays on the street under the pad: ' + JSON.stringify(s));
  }
  release('KeyW');
  assert.ok(play.getState().z < -30, 'drove right under it: ' + JSON.stringify(play.getState()));
  assert.equal(play.surfaceAt(2.35, -24, 15), 15, 'the foothold from the street is the street');
  assert.ok(play.surfaceAt(2.35, -24) > 21, 'from above, the hung face is there to land on');
});

// Turn a node about the world vertical through the origin, keeping its own tilt.
function turnedY(node, degrees) {
  const n = structuredClone(node), a = THREE.MathUtils.degToRad(degrees);
  const [x, y, z] = n.transform.p;
  n.transform.p = [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a)
    .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...n.transform.r.map(THREE.MathUtils.degToRad))));
  // A plain heading stays a heading: the controller reads a car's yaw from rotation.y.
  n.transform.r = n.transform.r[0] || n.transform.r[2] ? new THREE.Euler().setFromQuaternion(q).toArray().slice(0, 3).map(THREE.MathUtils.radToDeg)
    : [0, n.transform.r[1] + degrees, 0];
  return n;
}

for (const degrees of [15, 30, 45]) {
  test(`a slow car still climbs the pad and trestle turned ${degrees}° with its lane`, async t => {
    const a = THREE.MathUtils.degToRad(degrees);
    const set = [car, padNode(), nodes.find(n => n.id === 'n_trs001')].map(n => turnedY(n, degrees));
    const { play, runtime, orbit, press } = await controller(t, set);
    orbit.target.copy(runtime.nodes.get(car.id).group.position);
    play.setMode('walk');
    press('KeyF');
    assert.equal(play.getMode(), 'drive');
    // Distance along the original lane, which runs toward -z before turning.
    const along = s => s.x * Math.sin(a) + s.z * Math.cos(a);
    let peak = -Infinity;
    for (let i = 0; i < 60 * 19; i++) {
      if (play.getState().speed < 2.5) press('KeyW'); else release('KeyW');
      play.update(1 / 60);
      peak = Math.max(peak, play.getState().vy);
    }
    release('KeyW');
    const s = play.getState();
    assert.ok(along(s) < -28.5, 'drove over the turned pad: ' + along(s) + ' ' + JSON.stringify(s));
    assert.ok(peak < 1, 'no launch below speed: ' + peak);
  });
}

test('stepping out beside a pad takes the level door instead of climbing onto the face', async t => {
  const beside = structuredClone(car);
  beside.transform.p = [6, 15.02, -27];
  const { play, runtime, orbit, press } = await controller(t, [beside, padNode()]);
  orbit.target.copy(runtime.nodes.get(beside.id).group.position);
  play.setMode('walk');
  press('KeyF');
  assert.equal(play.getMode(), 'drive');
  play.update(1 / 60);
  press('KeyF');
  assert.equal(play.getMode(), 'walk');
  const s = play.getState();
  assert.ok(Math.abs(s.y - 15) < .05 && s.x > 7, 'out on the street side: ' + JSON.stringify(s));
});

test('boarding a car parked on the slope straight from a cold start does not fire the pad', async t => {
  const parked = structuredClone(car);
  parked.transform = { p: [2.6, 15.93, -24], r: [12, 180, 0], s: [1, 1, 1] };
  for (const warm of [false, true]) {
    const { play, press, runtime } = await controller(t, [parked, padNode()]);
    if (warm) play.update(1 / 60);
    assert.equal(play.visit(parked.id), true);
    assert.equal(play.getMode(), 'drive');
    play.update(1/60);
    const rec = runtime.nodes.get(parked.id);
    assert.equal(rec.group.rotation.x, 0, 'the authored pitch is not applied twice');
    assert.ok(Math.abs(rec.content.userData.roadFrame.rotation.x + Math.PI/15) < .01);
    press('KeyW');
    let peak = -Infinity;
    for (let i = 0; i < 60; i++) { play.update(1 / 60); peak = Math.max(peak, play.getState().vy); }
    release('KeyW');
    assert.ok(peak < 1, `${warm ? 'warm' : 'cold'} start fired the pad: ${peak}`);
    play.setMode('build');
    assert.ok(Math.abs(rec.group.rotation.x - Math.PI/15) < .001, 'editing recovers the authored pitch');
    play.dispose();
  }
});

test('a pad beside the lane does not fire for a car that only rolls onto the next pad', async t => {
  const lane = structuredClone(car);
  lane.transform.p = [3.9, 15.02, 18];
  const copy = structuredClone(padNode());
  copy.id = 'n_padcopy';
  copy.transform.p = [7.2, copy.transform.p[1], -14];
  copy.meta.behaviors = copy.meta.behaviors.map(b => b.type === 'jump_pad' ? { ...b, boostY: 5 } : b);
  const { play, runtime, orbit, press } = await controller(t, [lane, copy, padNode()]);
  orbit.target.copy(runtime.nodes.get(lane.id).group.position);
  play.setMode('walk');
  press('KeyF');
  press('KeyW');
  let first = null, prev = 0;
  for (let i = 0; i < 60 * 4 && first === null; i++) {
    play.update(1 / 60);
    const s = play.getState();
    if (s.vy > 1 && prev <= 1) first = s;
    prev = s.vy;
  }
  release('KeyW');
  assert.ok(first, 'the lane pad fires');
  assert.ok(first.vy > 10, 'fired by the pad it rolled onto (boostY 12.5), not the one beside it (5): ' + JSON.stringify(first));
});

// How deep any vertex of the car, its body meshes and its instanced tyres,
// lies inside the pad's own box. Vertices within 1 cm of the street are
// left out: a tyre touching the street beside the low end is not inside.
function padDepth(runtime, carId) {
  let pad = null;
  runtime.nodes.get(padNode().id).group.traverse(o => { if (o.isMesh && !pad) pad = o; });
  pad.updateWorldMatrix(true, false);
  if (!pad.geometry.boundingBox) pad.geometry.computeBoundingBox();
  const { min, max } = pad.geometry.boundingBox, inverse = pad.matrixWorld.clone().invert();
  const group = runtime.nodes.get(carId).group, m = new THREE.Matrix4(), v = new THREE.Vector3();
  group.updateWorldMatrix(true, true);
  let depth = 0;
  group.traverse(o => {
    const pos = o.isMesh && o.geometry?.attributes?.position;
    if (!pos) return;
    for (let k = 0; k < (o.isInstancedMesh ? o.count : 1); k++) {
      if (o.isInstancedMesh) o.getMatrixAt(k, m).premultiply(o.matrixWorld); else m.copy(o.matrixWorld);
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(m);
        if (v.y < 15.01) continue;
        v.applyMatrix4(inverse);
        depth = Math.max(depth, Math.min(v.x - min.x, max.x - v.x, v.y - min.y, max.y - v.y, v.z - min.z, max.z - v.z));
      }
    }
  });
  return depth;
}

for (const fps of [60, 24]) {
  test(`a slow car crawling over the high end tips off it without entering the pad at ${fps} fps`, async t => {
    const { play, runtime } = await creep(t, fps, s => s.z <= -25.32);
    let deepest = 0, at = null, peak = -Infinity;
    const frame = runtime.nodes.get(car.id).content.userData.roadFrame;
    let pitch = frame.rotation.x;
    for (let i = 0; i < fps * 12 && play.getState().z > -32; i++) {
      if (play.getState().speed < 2.5) play.handleKeyDown({ code: 'KeyW', preventDefault() {} }); else release('KeyW');
      play.update(1 / fps);
      const depth = padDepth(runtime, car.id);
      assert.ok(Math.abs(frame.rotation.x - pitch) * fps < 4.1, 'no snap at the lip or on landing');
      pitch = frame.rotation.x;
      if (depth > deepest) { deepest = depth; at = play.getState(); }
      peak = Math.max(peak, play.getState().vy);
    }
    release('KeyW');
    const s = play.getState();
    assert.ok(s.z <= -32, 'drove on past the high end: ' + JSON.stringify(s));
    assert.ok(deepest < .02, `body or tyre ${deepest.toFixed(3)} m inside the pad at ${JSON.stringify(at)}`);
    assert.ok(peak < 1, 'no launch below speed: ' + peak);
    assert.ok(s.grounded && Math.abs(s.y - 15) < .01, 'back on the street: ' + JSON.stringify(s));
  });
}

test('a car leaving the face across its side and entering the low end at an angle stays out of the pad', async t => {
  const side = structuredClone(car);
  side.transform.p = [-1.5, 15.02, -15];
  side.transform.r = [0, 180 - 28, 0];
  const { play, runtime, orbit, press } = await controller(t, [side, padNode()]);
  orbit.target.copy(runtime.nodes.get(side.id).group.position);
  play.setMode('walk');
  press('KeyF');
  let deepest = 0, at = null, crossed = false;
  for (let i = 0; i < 60 * 6; i++) {
    if (play.getState().speed < 3) press('KeyW'); else release('KeyW');
    play.update(1 / 60);
    const s = play.getState();
    if (s.x > 4.6) crossed = true;
    const depth = padDepth(runtime, side.id);
    if (depth > deepest) { deepest = depth; at = s; }
  }
  release('KeyW');
  assert.ok(crossed, 'the centre left the face across its +x side');
  assert.ok(deepest < .02, `body or tyre ${deepest.toFixed(3)} m inside the pad at ${JSON.stringify(at)}`);
});

test('an observer first arriving behind the lip can see a stationary car tail-up', async t => {
  const {play, rec, press} = await creep(t, 60, s => s.z < -29.72);
  press('Space');
  for (let i = 0; i < 120; i++) play.update(1/60);
  release('Space');
  const s = play.getState(), angle = rec.content.userData.roadFrame.rotation.x;
  assert.ok(s.grounded && Math.abs(s.speed) < .1 && angle > .32, 'rear still rests on the deck');
  const observer = await visit(t, false, [padNode()]);
  const replica = observer.rec;
  replica.group.position.copy(s);
  replica.group.rotation.set(0, s.yaw, 0);
  for (let i = 0; i < 60; i++) {
    observer.play.alignVehicle(replica.content, s, s.yaw);
    assert.ok(padDepth(observer.runtime, car.id) < .02);
    assert.ok(Math.abs(replica.content.userData.roadFrame.rotation.x - angle) < .06);
  }
});

test('returning from Build on foot beside a car stopped on the face does not fire the pad', async t => {
  const { play, press } = await creep(t, 60, s => s.z <= -25.32);
  press('Space');
  for (let i = 0; i < 120; i++) play.update(1 / 60);
  release('Space');
  assert.equal(play.getMode(), 'drive');
  play.setMode('build');
  play.setMode('walk');
  assert.equal(play.getMode(), 'walk');
  for (let i = 0; i < 30; i++) {
    play.update(1 / 60);
    const s = play.getState();
    assert.ok(s.vy < 1 && s.grounded, 'no launch without any input: ' + JSON.stringify(s));
  }
});
