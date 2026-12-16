import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { BUILTIN_KIND_BUDGETS, DEFAULT_CONSERVATIVE_ASSET_BUDGET } from '../lib/public-asset-gate.mjs';
import { inspectAssembly, validateSceneGeometry } from '../../tools/wishdesk-contract.mjs';
import { pathExpand, roadRibbon } from '../../src/objects/generators-core.js';
import { countGeometry, summary } from '../../tools/measure-scene.cjs';

const desk = new URL('../../', import.meta.url);
const { nodes } = JSON.parse(await readFile(new URL('scenes/polite-coast.json', desk), 'utf8'));
const html = await readFile(new URL('index.html', desk), 'utf8');
const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
const hooks = registerHooks({ resolve(specifier, context, next) {
  const path = imports[specifier] ?? (specifier.startsWith('three/addons/')
    ? imports['three/addons/'] + specifier.slice('three/addons/'.length) : null);
  return next(path ? new URL(path, desk).href : specifier, context);
} });
const THREE = await import('three');
const { createLightPool } = await import('../../src/render/light-pool.js');
const { createContactShadows } = await import('../../src/render/contact-shadows.js');
const { createWheelSpray } = await import('../../src/render/precipitation.js');
const { createRenderPipeline } = await import('../../src/render/pipeline.js');
const { computeAtmosphere } = await import('../../src/render/sky.js');
const { detailedPalm, dressCityBlock } = await import('../../src/render/coastal-details.js');
const { syncLotSurface } = await import('../../src/render/lot-surface.js');
const { enhanceMaterialWithWeather, WEATHER_UNIFORMS } = await import('../../src/render/weather-uniforms.js');
const terrainModule = await import('../../src/objects/terrain.js');
await import('../../src/render/terrain-materials.js');
const kinds = ['vehicle', 'path', 'sign', 'arch', 'box', 'lamp'];
const modules = new Map(await Promise.all(kinds.map(async kind =>
  [kind, await import(`../../src/objects/${kind}.js`)])));
const { syncRoadReflections } = await import('../../src/render/street-materials.js');
const { bakeLevel, buildAssembly } = await import('../../src/render/assembly.js');
const { createNearbyAvatars } = await import('../../src/play/nearby-avatars.js');
const { createInteractionPoses } = await import('../../src/play/interaction-pose.js');
const { buildHumanAvatar } = await import('../../src/play/human-avatar.js');
const { createStylizedCharMaterial } = await import('../../src/render/stylized-char-material.js');
hooks.deregister();

test('a live driver keeps the walking rig and borrows no door buffers or physics', () => {
  const scene = new THREE.Scene(), group = new THREE.Group();
  const content = modules.get('vehicle').build({}, { THREE });
  const source = [...content.userData.chassis.children, content.getObjectByName('wheel-set')];
  const glass = source.find(p => p.material.transparent);
  glass.visible = false;
  let disposed = 0;
  for (const part of source) part.material.addEventListener('dispose', () => disposed++);
  const json = {kind:'vehicle', params:{}};
  group.add(content);
  scene.add(group);
  const runtime = {nodes:new Map([['car', {group, content, json}]])};
  let driving = false;
  const avatars = createNearbyAvatars({scene, runtime, play:{visibleVehicleId:() => driving ? 'car' : null}});
  const p = {avatar:'visitor', x:2, y:0, z:0, yaw:0, paletteId:'sunset-coral', headwear:'cap'};
  const drive = {...p, x:0, vehicle:{nodeId:'car'}};
  let time = 0;
  const step = (sample, ticks) => {
    avatars.receive([sample]);
    for (let i=0; i<ticks; ++i) avatars.tick(.05, time+=.05);
  };
  step(p,1);
  const crowd = scene.getObjectByName('nearby-players');
  const root = crowd.children[0];
  const pose = () => root.userData.avatarApi.getConfig().pose;
  step(drive,13);
  const car = scene.getObjectByName('nearby-vehicle');
  assert.equal(avatars.rides[0].cover, content);
  assert.ok(car.userData.doorHandle.x > content.userData.doorHandle.x + .3);
  assert.notEqual(car.userData.wheels, content.userData.wheels);
  const replicas = [...car.userData.chassis.children, car.getObjectByName('wheel-set')];
  const released = replicas.map(() => 0);
  replicas.forEach((part,i) => {
    part.addEventListener('dispose', () => released[i]++);
    assert.equal(part.material,source[i].material);
    assert.equal(part.visible,source[i].visible);
    assert.notEqual(part.geometry,source[i].geometry);
  });
  step(drive,16);
  assert.equal(crowd.children[0], root);
  assert.equal(pose(),'seated');
  assert.ok(Math.abs(root.position.y - .42) < 1e-6);
  driving = true;
  step(drive,1);
  assert.ok(!root.visible && !car.visible && !avatars.rides.length);
  step({...drive, z:7},1);
  assert.ok(root.visible && car.visible && car.position.z > 0 && car.position.z < 7);
  step({...drive, z:7},6);
  assert.equal(car.position.z,7);
  assert.equal(group.position.z,0);
  assert.equal(runtime.nodes.size,1);
  step({...p, z:7},16);
  assert.equal(pose(),'standing');
  assert.equal(root.scale.x,1);
  avatars.clear();
  assert.ok(!car.parent && !crowd.children.length && !avatars.rides.length);
  assert.deepEqual(released, replicas.map(() => 1));
  driving = false;
  step(drive,1);
  assert.equal(crowd.children[0].userData.avatarApi.getConfig().pose,'seated');
  runtime.nodes.clear();
  step(drive,1);
  assert.equal(scene.getObjectByName('nearby-vehicle'), undefined);
  assert.equal(crowd.children[0].visible, false);
  avatars.dispose();
  assert.equal(disposed,0);
});

test('visible humans use their own rig and the live seat, then leave no avatar or seat override', () => {
  let time = 0, valid = true;
  const scene = new THREE.Scene();
  const group = new THREE.Group();
  group.position.set(-5, 3, 1);
  group.rotation.y = Math.PI / 2;
  scene.add(group);
  const grip = {id:'chair', p:[0, .71, 1], r:[0, 0, 0], pose:'sit'};
  const runtime = {nodes:new Map([['shop', {group, json:{id:'shop', meta:{grips:[grip]}}}]])};
  let wide = false;
  const local = new THREE.Group();
  local.position.set(-3, 3, 1);
  const play = {counterHeight:() => .35, getHumanAvatar:() => local, setCounterCompany:v => { wide = !!v; }};
  const avatars = createNearbyAvatars({scene, runtime, play, now:() => time, validSeat:() => valid});
  const crowd = scene.getObjectByName('nearby-players');
  const p = {avatar:'anonymous', x:1, y:3, z:1, yaw:1, paletteId:'cobalt-volt',
    style:'bomber_street', headwear:'bucket_hat', act:null};
  const step = sample => { avatars.receive([sample]); avatars.tick(.05, time / 1000); };
  step(p);
  assert.equal(crowd.children.length, 1);
  const root = crowd.children[0], api = root.userData.avatarApi;
  assert.equal(api.getConfig().paletteId, p.paletteId);
  assert.ok(root.position.equals(new THREE.Vector3(1, 3, 1)));
  step({...p, x:2});
  assert.ok(root.position.x > 1 && root.position.x < 2);
  const target = new THREE.Group();
  target.position.set(-5, 4, 1);
  runtime.nodes.set('pot', {group:target, json:{}});
  const seated = {...p, seat:{nodeId:'shop', gripId:'chair', pose:'sit'}, headwear:'none',
    act:{nodeId:'pot', stateRev:4, ageMs:450}};
  step(seated);
  assert.equal(api.getConfig().headwear, 'none');
  assert.equal(api.getConfig().pose, 'sit');
  assert.ok(root.position.distanceTo(new THREE.Vector3(-4, 3.71, 1)) < 1e-6);
  assert.ok(avatars.seatVisible('shop', 'chair'));
  assert.ok(wide);
  const hand = api.socket('control');
  const tool = scene.getObjectByName('hand-control');
  const feedback = scene.getObjectByName('control-response');
  assert.notEqual(hand, api.socket('hand'), 'a carried item keeps its own hand');
  assert.ok(tool.visible && feedback.visible);
  const palm = hand.localToWorld(new THREE.Vector3(0,-.458,.009));
  assert.ok(tool.position.distanceTo(palm) < .09, 'the control stays in the operating hand');
  assert.ok(feedback.position.distanceTo(target.position) < .05, 'feedback is local to the affected object');
  assert.equal(scene.getObjectByName('nearby-action-trail'), undefined);
  time += 180;
  target.position.x -= 2;
  step(seated);
  assert.ok(feedback.position.distanceTo(target.position) < .05);
  assert.ok(tool.position.distanceTo(hand.getWorldPosition(new THREE.Vector3())) < .55);
  target.visible = false;
  step(seated);
  assert.ok(!feedback.visible && !tool.visible);
  target.visible = true;
  time += 1700;
  step(seated);
  assert.ok(!feedback.visible && !tool.visible);
  assert.ok(Math.abs(hand.rotation.z) < .1, 'a repeated state cannot replay the gesture');
  valid = false;
  step(seated);
  assert.equal(root.visible, false);
  assert.equal(avatars.seatVisible('shop', 'chair'), false);
  assert.equal(wide, false);
  step(p);
  assert.equal(api.getConfig().pose, 'standing');
  avatars.receive([]);
  assert.equal(crowd.children.length, 0);
  avatars.dispose();
  assert.equal(crowd.parent, null);
  assert.equal(tool.parent, null);
  assert.equal(feedback.parent, null);
});

test('the operating hand supports the switch and the other palm reaches its button unless occupied', () => {
  const scene = new THREE.Scene(), group = new THREE.Group(), visitor = buildHumanAvatar({});
  scene.add(visitor, group);
  const poses = createInteractionPoses(scene, {nodes:new Map([['radio', {group, json:{}}]])});
  const api = visitor.userData.avatarApi;
  visitor.position.set(3,1,-4);
  visitor.rotation.y = -1.2;
  group.position.set(0,1.4,-3);
  for (const pose of ['standing','sit']) for (const reduced of [false,true]) {
    api.setPose(pose);
    for (const holding of [false,true]) {
      api.update(.016, 0, {reducedMotion:reduced, counterHeight:.37, holding});
      const hand = api.socket('hand'), original = hand.quaternion.clone();
      poses.begin();
      poses.draw(visitor, 'radio', 300, reduced);
      poses.end();
      const tray = scene.getObjectByName('hand-control'), button = tray.getObjectByName('push-button');
      const palm = arm => arm.localToWorld(new THREE.Vector3(0,-.458,.009));
      assert.ok(tray.visible && scene.getObjectByName('control-response').visible);
      assert.ok(tray.position.distanceTo(palm(api.socket('control'))) < .09);
      if (holding) assert.ok(hand.quaternion.equals(original));
      else {
        const contact = button.worldToLocal(palm(hand));
        assert.ok(Math.hypot(contact.x,contact.z) < .04, 'palm over the button');
        assert.ok(contact.y > .065 && contact.y < .11, 'palm rests against the cap');
      }
    }
  }
  for (const reduced of [false,true]) {
    api.setPose('sit');
    api.update(.016,0,{reducedMotion:reduced,counterHeight:.65});
    poses.begin();
    poses.draw(visitor,'radio',300,reduced);
    poses.end();
    const button = scene.getObjectByName('push-button');
    assert.ok(button.getWorldPosition(new THREE.Vector3()).y > visitor.position.y+.65);
  }
  poses.dispose();
  api.dispose();
});

test('the newest accepted user keeps the control on quick hand-off and hiding clears it immediately', () => {
  const scene = new THREE.Scene(), group = new THREE.Group();
  const local = buildHumanAvatar({});
  scene.add(local,group);
  const runtime = {nodes:new Map([['bell',{group,json:{}}]])};
  const play = {getHumanAvatar:() => local, isWalkingInWorld:() => true};
  const avatars = createNearbyAvatars({scene,runtime,play,now:() => 113});
  const show = stateRev => {
    avatars.receive([{avatar:'visitor',x:3,y:0,z:0,yaw:0,act:{nodeId:'bell',stateRev,ageMs:190}}]);
    local.userData.avatarApi.update(.016,0,{});
    avatars.tick(.016,0);
    return scene.children.filter(c => c.name === 'hand-control' && c.visible).map(c => c.position.x < 1);
  };
  avatars.acted({nodeId:'bell',stateRev:6});
  assert.deepEqual(show(5),[true]);
  assert.deepEqual(show(7),[false]);
  avatars.clear();
  assert.ok(!scene.children.some(c => ['hand-control','control-response'].includes(c.name) && c.visible));
  avatars.dispose();
  local.userData.avatarApi.dispose();
});

test('a newer confirmed machine version ends older gestures even when its operator is hidden', () => {
  const scene = new THREE.Scene(), group = new THREE.Group();
  const local = buildHumanAvatar({});
  scene.add(local,group);
  const runtime = {nodes:new Map([['bell',{group,json:{}}]])};
  const play = {getHumanAvatar:() => local, isWalkingInWorld:() => true};
  let time = 500, confirmed;
  const avatars = createNearbyAvatars({scene,runtime,play,now:() => time,machineVersion:id => id === 'bell' ? confirmed : undefined});
  const show = (act, dt = 0) => {
    time += dt;
    avatars.receive([{avatar:'visitor',x:3,y:0,z:0,yaw:0,act}]);
    local.userData.avatarApi.update(.016,0,{});
    avatars.tick(.016,0);
    return scene.children.filter(c => c.name === 'hand-control' && c.visible).map(c => c.position.x < 1);
  };
  // The action arrives before the machine read: both hand-offs stay quick.
  confirmed = 5;
  avatars.acted({nodeId:'bell',stateRev:6});
  assert.deepEqual(show(null),[true]);
  confirmed = 6;
  assert.deepEqual(show(null,100),[true]);
  // A hidden or anonymous operator leaves no presence act, only a new version.
  confirmed = 7;
  assert.deepEqual(show(null,100),[]);
  confirmed = undefined;
  assert.deepEqual(show(null,100),[],'a cleared machine source cannot relight the old receipt');
  // A late receipt or a peer pose for an older version stays dark.
  confirmed = 9;
  avatars.acted({nodeId:'bell',stateRev:8});
  assert.deepEqual(show({nodeId:'bell',stateRev:8,ageMs:60},100),[]);
  confirmed = undefined;
  assert.deepEqual(show({nodeId:'bell',stateRev:8,ageMs:60},100),[]);
  // The confirmed operator still plays at once, and an earlier act still shows.
  confirmed = 9;
  assert.deepEqual(show({nodeId:'bell',stateRev:9,ageMs:60},100),[false]);
  assert.deepEqual(show({nodeId:'bell',stateRev:10,ageMs:30},100),[false]);
  avatars.dispose();
  local.userData.avatarApi.dispose();
});

test('a new scene revision retires every older gesture before the same node id plays again', () => {
  const scene = new THREE.Scene(), group = new THREE.Group();
  const local = buildHumanAvatar({});
  scene.add(local,group);
  const runtime = {nodes:new Map([['bell',{group,json:{}}]])};
  const play = {getHumanAvatar:() => local, isWalkingInWorld:() => true};
  let time = 500, rev = 1, confirmed;
  const avatars = createNearbyAvatars({scene,runtime,play,now:() => time,revision:() => rev,
    machineVersion:id => id === 'bell' ? confirmed : undefined});
  const lit = () => {
    local.userData.avatarApi.update(.016,0,{});
    avatars.tick(.016,0);
    return scene.children.filter(c => c.name === 'hand-control' && c.visible).map(c => c.position.x < 1);
  };
  const show = (act, dt = 0) => {
    time += dt;
    avatars.receive([{avatar:'visitor',x:3,y:0,z:0,yaw:0,act}]);
    return lit();
  };
  // Version A: a peer rang bell v8 and this window confirmed v8 too.
  confirmed = 8;
  assert.deepEqual(show({nodeId:'bell',stateRev:8,ageMs:60}),[false]);
  avatars.acted({nodeId:'bell',stateRev:8});
  assert.deepEqual(lit(),[true]);
  // Version B replaces bell under the same id; its machine read has not arrived.
  rev = 2;
  confirmed = undefined;
  time += 50;
  assert.deepEqual(lit(),[],'neither the old receipt nor the held peer snapshot plays on the new scene');
  // This window confirms B v2 while the last peer snapshot still names A v8.
  confirmed = 2;
  avatars.acted({nodeId:'bell',stateRev:2});
  time += 50;
  assert.deepEqual(lit(),[true],'an older scene\'s v8 cannot end the new v2');
  assert.deepEqual(show(null,100),[true]);
  // Normal gestures of version B continue: a newer peer act takes over.
  confirmed = 3;
  assert.deepEqual(show({nodeId:'bell',stateRev:3,ageMs:30},100),[false]);
  avatars.dispose();
  local.userData.avatarApi.dispose();
});

test('window shaders share a graph while each facade retains its dimensions, seed and paint', async () => {
  const box = (size, color) => modules.get('box').build({ size, color, roughness: .6, metalness: .1, finish: 'windows' }, { THREE });
  const small = await box([9, 18, 6], '#fedabe'), large = await box([21, 42, 8], '#9cdaba');
  const a = small.material, b = large.material;
  for (const node of ['colorNode', 'roughnessNode', 'emissiveNode']) {
    assert.ok(a[node]?.isNode);
    assert.equal(a[node], b[node]);
  }
  assert.equal(a.customProgramCacheKey(), b.customProgramCacheKey());
  for (const [mesh, w, h, d] of [[small, 9, 18, 6], [large, 21, 42, 8]]) {
    const { position, coastDimensions } = mesh.geometry.attributes;
    assert.equal(coastDimensions.count, position.count);
    for (let i = 0; i < position.count; i++) {
      assert.deepEqual(new THREE.Vector4().fromBufferAttribute(coastDimensions, i).toArray(),
        [w, h, d, Math.fround(w * 17.7 + h * 4.12 + d)]);
    }
    mesh.geometry.dispose();
  }
  assert.notEqual(a.color.getHex(), b.color.getHex());
  a.dispose();
  b.dispose();
});

test('boards and tiles retain local gauges without compiling a new graph per wall', async () => {
  const box = (finish, size) => modules.get('box').build({ size, color: '#b19785', roughness: .7, metalness: 0, finish }, { THREE });
  const front = await box('plank', [4, 3, .1]), side = await box('plank', [.3, 4, 9]), tile = await box('tile', [4, 3, .1]);
  assert.equal(front.material.customProgramCacheKey(), side.material.customProgramCacheKey());
  assert.notEqual(front.material.customProgramCacheKey(), tile.material.customProgramCacheKey());
  for (const mesh of [front, side, tile]) {
    const { width, height, depth } = mesh.geometry.parameters;
    const dims = mesh.geometry.attributes.coastDimensions;
    assert.deepEqual([dims.getX(0), dims.getY(0), dims.getZ(0)], [width, height, depth].map(Math.fround));
    mesh.geometry.dispose();
    mesh.material.dispose();
  }
});

test('weather keeps a reusable graph and independent material inputs for every paint', () => {
  const paint = (color, roughness) => enhanceMaterialWithWeather(
    new THREE.MeshStandardMaterial({ color, roughness }));
  const ivory = paint('#ffe6bd', .77), blue = paint('#245a70', .29);
  assert.equal(ivory.customProgramCacheKey(), blue.customProgramCacheKey());
  assert.equal(ivory.colorNode, blue.colorNode);
  assert.equal(ivory.roughnessNode, blue.roughnessNode);
  assert.notEqual(ivory.color, blue.color);
  ivory.color.set('#ee6532');
  ivory.roughness = .01;
  assert.equal(blue.color.getHexString(), '245a70');
  assert.equal(blue.roughness, .29);
  const glass = new THREE.MeshStandardMaterial({transparent: true, opacity: .24});
  assert.equal(enhanceMaterialWithWeather(glass), glass);
});

test('weather distinguishes UV channels and packed ORM from separate textures after overrides', () => {
  const paint = () => enhanceMaterialWithWeather(new THREE.MeshStandardMaterial());
  const a = paint(), b = paint();
  const key = m => m.customProgramCacheKey();
  assert.equal(key(a), key(b));
  const uv = new THREE.Texture();
  a.map = b.map = uv;
  assert.equal(key(a), key(b));
  const primary = key(a);
  uv.channel = 1;
  assert.notEqual(primary, key(a));
  const packed = new THREE.Texture();
  a.aoMap = a.roughnessMap = a.metalnessMap = packed;
  b.roughnessMap = b.metalnessMap = packed;
  b.aoMap = new THREE.Texture();
  assert.notEqual(key(a), key(b));
  b.aoMap = packed;
  assert.equal(key(a), key(b));
  assert.equal(key(a.clone()), key(a));
});

test('turned and scaled boards use the scan in metres at all three distances', () => {
  const part = { form: 'block', size: [.25, .15, 4], slot: 0, copies: [{ p: [0, 1, 0], scale: 1.5, yaw: 90 }] };
  for (const finish of ['plank', 'wood', 'stone', 'wick', undefined]) {
    for (const level of [0,1,2]) {
      const [{ geometry }] = bakeLevel(THREE, { materials: [{ finish }], parts: [part] }, level);
      const { normal, uv } = geometry.attributes;
      assert.equal(!!geometry.userData.metreUV, ['plank', 'wood', 'stone'].includes(finish));
      const top = Array.from({length: uv.count}, (_,i) => i).filter(i => normal.getY(i) === 1);
      const span = values => Math.max(...values) - Math.min(...values);
      const size = [span(top.map(i => uv.getX(i))), span(top.map(i => uv.getY(i)))];
      assert.deepEqual(size, finish === 'stone' ? [.375, 6] : finish && finish !== 'wick' ? [6, .375] : [1, 1]);
      geometry.dispose();
    }
  }
});

test('painted assemblies preserve pigments and pay for every real mesh at all three distances', t => {
  // Keep physical materials and the real mesh builder. Node has no DOM image loader.
  t.mock.method(THREE.TextureLoader.prototype, 'load', () => new THREE.Texture());
  const camera = new THREE.PerspectiveCamera();
  const paints = nodes.filter(n => n.params.pack?.vertexColors);
  assert.ok(paints.length);
  for (const { id, params } of paints) {
    const root = buildAssembly(params, THREE);
    const report = inspectAssembly(params);
    const used = new Set(params.pack.parts.map(part => params.pack.materials[part.slot].color.toLowerCase()));
    for (const [level, z] of [[2, 500], [1, 32], [0, 5], [2, 500]]) {
      camera.position.z = z * Math.max(1, Math.max(...params.size)/3);
      root.userData.updateDetail(camera);
      assert.equal(root.userData.detail.level, level, id);
      assert.equal(root.children.length, report.cost.drawCalls, id);
      const seen = new Set();
      let triangles = 0;
      for (const { geometry, material } of root.children) {
        triangles += geometry.index.count / 3;
        const colors = geometry.getAttribute('color');
        if (!colors) seen.add('#' + material.color.getHexString());
        else {
          assert.ok(material.vertexColors && material.color.getHex() === 0xffffff, id);
          assert.equal(colors.count, geometry.getAttribute('position').count);
          const c = new THREE.Color();
          for (let j=0; j<colors.count; j++) seen.add('#' + c.fromBufferAttribute(colors, j).getHexString());
        }
      }
      assert.deepEqual(seen, used, id);
      assert.equal(triangles, report.trianglesByLevel[level], id);
    }
    for (const m of root.children) { m.geometry.dispose(); m.material.dispose(); }
  }
});

test('wind and end-wall detail keep catalogue bounds and public asset costs', async () => {
  const { items } = JSON.parse(await readFile(new URL('assets/catalog.json', desk), 'utf8'));
  const used = new Set(nodes.map(n => n.params?.asset));
  const budget = DEFAULT_CONSERVATIVE_ASSET_BUDGET;
  const check = (mesh, item) => {
    const box = new THREE.Box3().setFromObject(mesh);
    assert.ok(new THREE.Box3(new THREE.Vector3(...item.min), new THREE.Vector3(...item.max))
      .expandByScalar(0.00001).containsBox(box), item.id);
    return countGeometry(mesh);
  };
  let palms = 0, buildings = 0;
  for (const item of items.filter(x => used.has(x.id))) {
    const palm = detailedPalm(item, 1);
    if (palm) {
      palms++;
      const count = check(palm, item);
      assert.ok(count.triangles <= budget.triangles && count.drawCalls === 1);
      const mesh = palm.children[0];
      const still = detailedPalm(item, 0).children[0];
      assert.equal(still.geometry, mesh.geometry);
      assert.ok(!still.material.positionNode && mesh.material.positionNode);
      assert.equal(mesh.material.positionNode, detailedPalm(item, 1).children[0].material.positionNode);
      assert.notEqual(mesh.material.positionNode, detailedPalm(item, .5).children[0].material.positionNode);
      const { flex, position } = mesh.geometry.attributes;
      for (let i = 0; i < flex.count; i++) {
        const displacement = flex.getX(i) * 0.047;
        assert.ok(Math.abs(position.getX(i)) + displacement <= item.max[0]);
        assert.ok(Math.abs(position.getZ(i)) + displacement <= item.max[2]);
        assert.ok(position.getY(i) + displacement * 0.35 <= item.max[1]);
        if (position.getY(i) < 0.4) assert.equal(displacement, 0);
      }
      continue;
    }
    const root = new THREE.Group();
    root.add(new THREE.Group());
    dressCityBlock(root, item);
    if (root.children.length === 1) continue;
    buildings++;
    const [width, height] = item.size;
    const paneY = .165 + .245 * height / Math.round(height / .75);
    for (const side of [-1, 1]) {
      const ray = new THREE.Raycaster(new THREE.Vector3(side * 2, paneY, .385),
        new THREE.Vector3(-side, 0, 0));
      const [glass] = ray.intersectObject(root.children[1]);
      assert.ok(glass?.face.normal.x * side > .99);
      assert.ok(Math.abs(glass.point.x * side - (width / 2 - .047)) < 1e-5, item.id);
    }
    const cost = check(root, item);
    const gltf = JSON.parse(await readFile(new URL('../' + item.src, desk), 'utf8'));
    for (const { primitives } of gltf.meshes) for (const p of primitives) {
      cost.triangles += gltf.accessors[p.indices].count / 3;
      cost.drawCalls++;
    }
    assert.ok(cost.triangles <= budget.triangles && cost.drawCalls <= budget.drawCalls, item.id);
  }
  assert.equal(palms, 2);
  assert.equal(buildings, 4);
});

test('only plain inclined launch boxes receive a road marking, at the ordinary box cost', async () => {
  const build = modules.get('box').build;
  const params = { size: [7.5, 0.4, 8.5], color: '#26283a', finish: 'plain', roughness: 0.7, metalness: 0 };
  assert.ok(!build(params, { THREE }).material.isNodeMaterial);
  for (const rampDirection of [-1, 1]) {
    const mesh = await build(params, { THREE, rampDirection });
    assert.ok(mesh.material.isNodeMaterial && mesh.material.emissiveNode);
    checkBudget(mesh, { kind: 'box', id: 'launch' });
  }
});

test('twilight lights the scene before sunrise and the shadow source crosses zero at handoff', () => {
  const sky = (time, weather) => computeAtmosphere({ time, weather });
  const night = sky(0), dawn = sky(5), day = sky(12), rain = sky(12, 'rain');
  assert.ok(dawn.horizon.r > night.horizon.r && dawn.ambient > night.ambient);
  assert.ok(day.sunIntensity > rain.sunIntensity && rain.ambient > day.ambient);
  assert.ok(rain.fogFar < day.fogFar && rain.fogFar > rain.fogNear);
  for (const atmo of [night, dawn, day, rain, sky(17.48)]) {
    assert.ok(atmo.fogColor.equals(atmo.horizon));
    assert.ok(Math.abs(atmo.sunDir.length() - 1) < 1e-6);
  }
  const handoff = 6 - Math.asin(0.10) * 12 / Math.PI;
  const before = sky(handoff - 0.001), after = sky(handoff + 0.001);
  assert.ok(before.sunDir.dot(after.sunDir) < 0);
  assert.ok(Math.max(before.sunIntensity, after.sunIntensity) < 1e-3);
  assert.ok(Math.abs(before.horizon.r - after.horizon.r) < 0.002);
  assert.ok(before.keyDir.dot(after.keyDir) > .999 && before.skyKey > .9);
  assert.ok(sky(5.5, 'rain').skyKey < sky(5.5).skyKey);
  assert.equal(day.skyKey, 0);
  assert.equal(night.skyKey, 0);
});

test('one non-pickable contact draw follows floors and visible supports without drawing floating shadows', () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), avatar = new THREE.Group();
  let dirty;
  const runtime = { nodes: new Map(), onNodeMutated(fn) { dirty = fn; return () => { dirty = null; }; } };
  function box(id, size, y) {
    const content = modules.get('box').build({ size }, { THREE });
    const group = new THREE.Group();
    group.add(content);
    group.position.y = y;
    scene.add(group);
    runtime.nodes.set(id, { group, content, json: { kind: 'box', params: { size } } });
    group.updateMatrixWorld(true);
    return group;
  }
  box('tiles', [9,.05,9], 0);
  const post = box('post', [.14,.6,.6], .05);
  const contacts = createContactShadows(scene, runtime, () => 0);
  const mesh = scene.getObjectByName('contact shade');
  const matrix = new THREE.Matrix4();
  avatar.position.x = 2;
  contacts.update(camera, avatar);
  assert.equal(mesh.count, 2);
  mesh.getMatrixAt(0, matrix);
  assert.ok(Math.abs(matrix.elements[13] - .053) < .0001);
  assert.equal(mesh.castShadow, false);
  assert.deepEqual(new THREE.Raycaster().intersectObject(mesh), []);
  post.position.y = .9;
  dirty();
  avatar.visible = false;
  contacts.update(camera, avatar);
  assert.equal(mesh.visible, false);
  avatar.visible = true;
  camera.position.z = 24;
  contacts.update(camera, avatar);
  assert.equal(mesh.count, 0);
  contacts.dispose();
  assert.equal(dirty, null);
  assert.equal(scene.getObjectByName('contact shade'), undefined);
});

test('the template surround is unpickable, bounded in cost and removed for authored ground or terrain', () => {
  const scene = new THREE.Scene();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40),
    enhanceMaterialWithWeather(new THREE.MeshStandardMaterial()));
  const json = {kind:'ground', params:{}, overrides:{}};
  const nodes = new Map([['n_ground', {json, content:floor}]]);
  const initial = floor.material.colorNode;
  const lot = syncLotSurface(scene, nodes);
  const ring = scene.getObjectByName('lot-surround');
  assert.equal(ring.material, floor.material);
  assert.equal(ring.geometry.index.count, 8 * 3);
  assert.equal(floor.geometry.parameters.width, 40);
  const ray = new THREE.Raycaster(new THREE.Vector3(32, 2, 0), new THREE.Vector3(0, -1, 0));
  assert.deepEqual(ray.intersectObject(ring), []);
  assert.equal(syncLotSurface(scene, nodes, lot), lot);
  assert.equal(scene.children.length, 1);
  nodes.set('land', {json:{kind:'terrain'}});
  assert.equal(syncLotSurface(scene, nodes, lot), null);
  assert.equal(scene.children.length, 0);
  assert.equal(floor.material.colorNode, initial);
  nodes.delete('land');
  for (const extra of [{params:{size:23}}, {overrides:{visible:false}}, {transform:{p:[0,1,0]}}, {meta:{workId:'main'}}]) {
    nodes.get('n_ground').json = {...json, ...extra};
    assert.equal(syncLotSurface(scene, nodes), null);
  }
});

test('the actual cloned sign material follows night light and honours explicit emission', () => {
  const sign = modules.get('sign').build({style:'neon',emissive:true}, {THREE});
  const face = sign.getObjectByName('sign-board');
  const old = WEATHER_UNIFORMS.uNightFactor.value;
  try {
    assert.equal(sign.userData.noHalo, true);
    face.material = face.material.clone();
    WEATHER_UNIFORMS.uNightFactor.value = 0;
    sign.userData.tick();
    const day = face.material.emissiveIntensity;
    WEATHER_UNIFORMS.uNightFactor.value = 1;
    sign.userData.tick();
    assert.ok(face.material.emissiveIntensity > day && face.material.emissiveIntensity < 1);
    face.material.userData.emitOverride = true;
    face.material.emissiveIntensity = 1.75;
    sign.userData.tick();
    assert.equal(face.material.emissiveIntensity, 1.75);
  } finally { WEATHER_UNIFORMS.uNightFactor.value = old; }
});

test('tide and weather change water shading without rebuilding either mesh or the bed', async () => {
  const env = {cityTime:{tideM:0.35}, lastAtmo:computeAtmosphere({time:12})};
  const params = {resolution:64, trees:0, rocks:0, sea:0.5, heightScale:30};
  const root = await terrainModule.build(params, {THREE, env});
  const state = root.userData.terrainState;
  const {water, waterUniforms, terrainUniforms} = state;
  const geo = water.geometry;
  const bed = geo.getAttribute('aBedY');
  assert.equal(bed.count, geo.getAttribute('position').count);
  const grid = waterUniforms.bedGrid;
  assert.equal(grid.n, params.resolution);
  assert.equal(grid.heights.length, (params.resolution + 1) ** 2);
  const maps = new Set();
  water.material.emissiveNode.traverse(node => {
    if (node.value?.name === 'Terrain bed and bank') maps.add(node.value);
  });
  assert.equal(maps.size, 1);
  const [terrainTexture] = maps;
  const image = terrainTexture.image;
  assert.equal(image.width, grid.n + 1);
  assert.equal(image.height, grid.n + 1);
  for (let i = 0; i < grid.heights.length; i++) {
    const h = THREE.DataUtils.fromHalfFloat(image.data[i * 2]);
    assert.ok(Math.abs(h - grid.heights[i]) < .04);
    assert.ok(THREE.DataUtils.fromHalfFloat(image.data[i * 2 + 1]) >= h);
  }
  let released = 0;
  terrainTexture.addEventListener('dispose', () => released++);
  root.userData.tick(0.1);
  const high = water.position.y, energy = waterUniforms.uSunEnergy.value;
  env.cityTime.tideM = -0.35;
  env.lastAtmo = computeAtmosphere({time:12, weather:'rain'});
  root.userData.tick(0.1);
  assert.ok(Math.abs(high - water.position.y - 0.70) < 1e-6);
  assert.equal(water.position.y, terrainUniforms.uSeaY.value);
  assert.equal(water.position.y, waterUniforms.uSeaY.value);
  assert.ok(waterUniforms.uSunEnergy.value < energy);
  terrainModule.update(root, params, {THREE, env, quality:{waterDetail:'low'}});
  assert.equal(water.geometry, geo);
  assert.equal(geo.getAttribute('aBedY'), bed);
  assert.equal(waterUniforms.bedGrid, grid);
  assert.equal(released, 1);
  assert.ok(water.material.emissiveNode);
});

test('terrain quality changes release the discarded material’s tiled normal texture', async () => {
  const params = {resolution:64, trees:0, rocks:0};
  const root = await terrainModule.build(params, {THREE});
  const {ground} = root.userData.terrainState;
  for (const terrainDetail of ['high', 'medium']) {
    terrainModule.update(root, params, {THREE, quality:{terrainDetail}});
    const map = ground.material.normalMap;
    let released = 0;
    map.addEventListener('dispose', () => released++);
    terrainModule.update(root, params, {THREE, quality:{terrainDetail:'low'}});
    assert.equal(ground.material.normalMap, null);
    assert.equal(released, 1);
  }
});

test('terrain grid budget counts both actual meshes and prevents stacking', () => {
  const terrain = nodes.find(n => n.kind === 'terrain');
  const check = list => validateSceneGeometry({ nodes: list });
  assert.equal(check([terrain]).stats.terrain.triangles, 149504);
  assert.ok(check([terrain, { ...terrain, id: 'second' }]).errors.some(e => e.code === 'TERRAIN_GRID_LIMIT_EXCEEDED'));
});

test('a visitor can cross the loading apron with room to turn in front of the freight', () => {
  const freight = nodes.filter(n => n.id === 'n_qp006' || n.id === 'n_qp007');
  assert.equal(freight.length, 2);
  // Half-metre pedestrian radius plus room for small course corrections.
  for (let x = 107.9; x <= 114.5; x += .1) {
    for (const { transform, params, id } of freight) {
      const dx = Math.abs(x - transform.p[0]) - params.size[0] / 2;
      const dz = Math.abs(3.125 - transform.p[2]) - params.size[2] / 2;
      assert.ok(Math.max(dx, dz) >= .8, id + ' obstructs the crossing');
    }
  }
});

test('the causeway, boarding turn and cabin aisle have a continuous load-bearing shoreline', () => {
  const { hAt, seaY } = terrainModule.heightField(nodes.find(n => n.kind === 'terrain').params);
  const [x, z] = nodes.find(n => n.meta?.workId === 'w_launch_cabin').meta.approach;
  const path = [[15,17.1875], [108,17.1875], [117.18,10.85], [117.18,z], [x,z], [111,z]];
  for (let i=1; i<path.length; i++) {
    const [ax,az]=path[i-1], dx=path[i][0]-ax, dz=path[i][1]-az;
    const steps=Math.ceil(Math.hypot(dx,dz)*5);
    for (let j=0; j<=steps; j++) {
      const px=ax+j*dx/steps, pz=az+j*dz/steps;
      for (const [u,v] of [[0,0],[.45,0],[-.45,0],[0,.45],[0,-.45]]) {
        const ground=hAt(px+u,pz+v);
        assert.ok(Math.abs(ground-15)<.02 && ground>seaY, `ground at ${px+u}, ${pz+v} = ${ground}`);
      }
    }
  }
  assert.ok(hAt(60,4)<seaY && hAt(111,-9)<seaY, 'the bay is still open water');
});

function checkBudget(content, { kind, id, params }) {
  const geometry = countGeometry(content);
  const maximum = params?.pack ? inspectAssembly(params).cost : BUILTIN_KIND_BUDGETS[kind];
  for (const key of ['drawCalls', 'triangles']) {
    assert.ok(geometry[key] > 0 && geometry[key] <= maximum[key],
      `${id} ${kind} ${key}: ${geometry[key]} / ${maximum[key]}`);
  }
}

test('seed road, vehicle, architecture and shop primitives fit their per-node geometry estimates', async t => {
  // Node has no DOM for image decoding. Keep real geometry, samplers and budgets,
  // and verify each texture requested by the assembly against the public files.
  const maps = new Set();
  t.mock.method(THREE.ImageLoader.prototype, 'load', url => {
    assert.match(url, /^\/art-desk\/assets\/showcase\/haven\/[a-z]+-(diff|rough|nor_gl)\.jpg$/);
    maps.add(url);
  });
  for (const node of nodes.filter(n => modules.has(n.kind))) {
    const mod = modules.get(node.kind);
    const defaults = Object.fromEntries(mod.PARAMS.map(p => [p.key, p.default]));
    const content = await mod.build({ ...defaults, ...node.params }, { THREE });
    checkBudget(content, node);
  }
  for (const url of maps) {
    const bytes = await readFile(new URL(url.slice('/art-desk/'.length), desk));
    assert.equal(bytes.readUInt16BE(0), 0xffd8, url);
    assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9, url);
  }
});

test('road strips are upward-facing and bounded, including tight loops at the sample cap', () => {
  const paths = nodes.filter(n => n.params.style === 'asphalt').map(n => n.params);
  const loop = { style: 'asphalt', width: 11, spacing: 0.25,
    points: [[0, 0], [100, 0], [100, 100], [0, 100], [0, 0]] };
  for (const params of [...paths, loop]) {
    const data = pathExpand(params);
    const { positions, indices, half } = roadRibbon(data);
    assert.equal(half, params.width / 2);
    assert.ok(indices.length <= 480 * 3);
    if (params === loop) {
      assert.equal(indices.length, 480 * 3);
      assert.deepEqual(positions.slice(-6), positions.slice(0, 6));
    }
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.slice(i, i + 3).map(j => new THREE.Vector3().fromArray(positions, j * 3));
      assert.ok(b.sub(a).cross(c.sub(a)).y > 0);
    }
  }
});

test('wet tyres throw spray from the road on impact and shed it before the next jump', t => {
  const { uWetness, uWeatherDetail } = WEATHER_UNIFORMS;
  const save = [uWetness.value, uWeatherDetail.value];
  const scene = new THREE.Scene();
  const vehicle = modules.get('vehicle').build({ neonOn: false }, { THREE });
  const params = { style: 'asphalt', points: [[0, -30], [0, 30]], width: 10, drape: false, spacing: 1, color: '#454545' };
  const content = modules.get('path').build(params, { THREE });
  scene.add(content, vehicle);
  const runtime = { nodes: new Map([['road', { json: { kind: 'path', params }, content }]]) };
  const spray = createWheelSpray(scene, runtime);
  t.after(() => { spray.dispose(); [uWetness.value, uWeatherDetail.value] = save; });
  const driving = { grounded: true, vy: 0, yaw: 0, speed: 20 };
  const frame = (state = driving, reduced = false) => spray.update(vehicle, state, 1 / 60, reduced);
  const mesh = () => scene.getObjectByName('wheel-spray');
  uWeatherDetail.value = 2;
  uWetness.value = 0;
  frame();
  assert.equal(mesh(), undefined);
  uWetness.value = .88;
  vehicle.position.x = 13;
  for (let i = 0; i < 20; i++) frame();
  assert.equal(mesh(), undefined);
  vehicle.position.x = 0;
  frame({ ...driving, grounded: false, vy: -11 });
  assert.equal(mesh(), undefined);
  frame();
  assert.ok(mesh().count >= 40 && mesh().visible);
  const point = new THREE.Vector3(), matrix = new THREE.Matrix4();
  const sides = new Set();
  for (let i = 0; i < mesh().count; ++i) {
    mesh().getMatrixAt(i, matrix);
    point.setFromMatrixPosition(matrix);
    assert.ok(point.y > 0 && Math.abs(point.x) > .8 && Math.abs(point.z) < 2);
    sides.add(Math.sign(point.x));
  }
  assert.equal(sides.size, 2);
  for (let i = 0; i < 48; i++) frame({ ...driving, grounded: false, vy: i < 20 ? 5 : -5 });
  assert.equal(mesh().visible, false);
  for (let i = 0; i < 90; i++) frame({ ...driving, speed: -16 });
  assert.ok(mesh().visible && mesh().count <= 192);
  frame(driving, true);
  assert.equal(mesh().visible, false);
  assert.equal(mesh().count, 0);
  uWeatherDetail.value = 1;
  for (let i = 0; i < 15; i++) frame();
  assert.equal(mesh().visible, false);
  spray.dispose();
  assert.equal(mesh(), undefined);
});

test('vehicle occlusion stays on road, softens with height and disappears off road', t => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera();
  const params = { style: 'asphalt', points: [[0, -30], [0, 30]], width: 10, drape: false, spacing: 1, color: '#454545' };
  const road = modules.get('path').build(params, { THREE }), car = modules.get('vehicle').build({}, { THREE });
  const group = new THREE.Group();
  group.add(car);
  scene.add(road, group);
  const nodes = [{ group: road, content: road, json: { kind: 'path', params } },
    { group, content: car, json: { kind: 'vehicle' } }];
  const contact = createContactShadows(scene, { nodes, onNodeMutated: () => () => {} }, () => 0);
  t.after(() => contact.dispose());
  const shadow = scene.getObjectByName('contact shade'), matrix = new THREE.Matrix4();
  contact.update(camera);
  assert.equal(shadow.count, 1);
  // Runtime registers the group before the first asynchronous build resolves.
  nodes.unshift({ group: new THREE.Group(), content: null, json: null });
  contact.update(camera);
  assert.equal(shadow.count, 1);
  const density = shadow.geometry.attributes.occlusion.getX(0);
  group.position.y = 3;
  contact.update(camera);
  shadow.getMatrixAt(0, matrix);
  assert.ok(matrix.elements[13] < .15 && shadow.geometry.attributes.occlusion.getX(0) < density);
  group.position.x = 8;
  contact.update(camera);
  assert.equal(shadow.count, 0);
});

test('wet asphalt budgets two live strips and drops disabled, hidden and distant sources', t => {
  const { uWetness, uWeatherDetail } = WEATHER_UNIFORMS;
  const wet = uWetness.value, quality = uWeatherDetail.value;
  t.after(() => { uWetness.value = wet; uWeatherDetail.value = quality; });
  const camera = new THREE.PerspectiveCamera();
  const cars = [false, true, true, true].map(neonOn =>
    modules.get('vehicle').build({ neonOn }, { THREE }));
  const runtime = { nodes: cars.map(content => ({ content })) };
  const sample = () => syncRoadReflections(runtime, camera);
  uWetness.value = 1;
  uWeatherDetail.value = 2;
  assert.equal(sample(), 2);
  cars[1].position.x = 31;
  cars[2].visible = false;
  assert.equal(sample(), 1);
  const paint = cars[3].userData.chassis.children.find(m => m.userData.neonStrip).material;
  paint.emissiveIntensity = 0;
  assert.equal(sample(), 0);
  cars[1].position.x = 5;
  assert.equal(sample(), 1);
  uWeatherDetail.value = 1;
  assert.equal(sample(), 0);
  uWeatherDetail.value = 2;
  uWetness.value = 0;
  assert.equal(sample(), 0);
});

test('steerable wheels stay grounded, rotate independently and contribute four instances', () => {
  for (const [style] of modules.get('vehicle').PARAMS.find(p => p.key === 'style').options) {
    const car = modules.get('vehicle').build({ style }, { THREE });
    checkBudget(car, { id: style, kind: 'vehicle' });
    const wheel = car.getObjectByName('wheel-set');
    assert.equal(wheel.count, 4);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(wheel).min.y) < 1e-6);
    const before = new THREE.Matrix4(), after = new THREE.Matrix4();
    wheel.getMatrixAt(0, before);
    car.userData.wheels[0].pivot.rotation.y = 0.3;
    car.userData.tick();
    wheel.getMatrixAt(0, after);
    assert.ok(!before.equals(after));
  }
});

test('raw timing summaries retain long stalls and do not invent unavailable GPU data', () => {
  assert.equal(summary([]), null);
  const values = [...Array(95).fill(9), 11, 12, 13, 20, 1240];
  assert.deepEqual(summary(values), { count: 100, p50: 9, p95: 9, p99: 20, max: 1240 });
});

test('an unlit dusk socket preserves the light layout without emitting or displacing a live light', () => {
  const scene = new THREE.Scene(), pool = createLightPool(scene);
  const runtime = { nodes: new Map() };
  for (const [id, x, autoNight] of [['day', 1, false], ['street', 3, true]]) {
    const group = new THREE.Group();
    group.position.x = x;
    group.userData.lightSocket = { offset: [0, 2, 0], intensity: 8, autoNight };
    scene.add(group);
    runtime.nodes.set(id, { group, content: group, json: {} });
  }
  const tier = { maxLocalLights: 2, maxShadowLights: 1 };
  const update = (time, preset = tier) => pool.update(runtime, new THREE.Vector3(), preset, time);
  const layout = () => scene.children.filter(o => o.isPointLight && o.visible);
  assert.equal(update(1).active, 2);
  const ids = layout().map(o => o.id);
  assert.equal(update(0).active, 1);
  assert.deepEqual(layout().map(o => o.id), ids);
  assert.deepEqual(layout().map(o => o.intensity).sort(), [0, 8]);
  assert.ok(layout().find(o => o.intensity === 0 && !o.castShadow));
  assert.equal(update(1).active, 2);
  assert.deepEqual(layout().map(o => o.id), ids);
  update(0, { maxLocalLights: 1, maxShadowLights: 0 });
  assert.equal(layout().length, 1);
  assert.equal(layout()[0].intensity, 8);
  runtime.nodes.clear();
  update(0);
  assert.equal(layout().length, 0);
  pool.dispose();
});

test('camera movement transfers point emission without replacing WebGPU shadow light identities', () => {
  const scene = new THREE.Scene();
  const pool = createLightPool(scene);
  const lamp = new THREE.PointLight('#ff9800', 19, 12, 1.5);
  lamp.position.set(1, 2, 0);
  const group = new THREE.Group();
  group.position.set(4, 0, 0);
  group.add(lamp);
  const socket = new THREE.Group();
  socket.position.set(-5, 0, 0);
  socket.userData.lightSocket = { offset: [0, 2, 0], color: '#33ddff', intensity: 7, distance: 8, autoNight: false };
  scene.add(group, socket);
  const runtime = { nodes: new Map([
    ['lamp', { group, content: group, json: {} }],
    ['socket', { group: socket, content: socket, json: {} }],
  ]) };
  const preset = { maxLocalLights: 2, maxShadowLights: 1 };
  const enabled = () => scene.children.filter(o => o.isPointLight && o.visible);
  const shadow = () => enabled().find(o => o.castShadow);
  pool.update(runtime, new THREE.Vector3(3, 1, 0), preset);
  const first = shadow();
  assert.deepEqual(first.position.toArray(), [5, 2, 0]);
  assert.ok(first.color.equals(lamp.color));
  assert.deepEqual([first.intensity, first.distance, first.decay], [19, 12, 1.5]);
  assert.equal(lamp.visible, false);
  assert.equal(lamp.userData.poolActive, true);
  pool.update(runtime, new THREE.Vector3(-3, 1, 0), preset);
  assert.equal(shadow(), first);
  assert.deepEqual(first.position.toArray(), [-5, 2, 0]);
  assert.deepEqual([first.intensity, first.distance, first.decay], [7, 8, 2]);
  assert.equal(enabled().length, 2);
  pool.update(runtime, new THREE.Vector3(-3, 1, 0), { maxLocalLights: 1, maxShadowLights: 0 });
  assert.equal(lamp.userData.poolActive, false);
  assert.equal(enabled().length, 1);
  assert.equal(shadow(), undefined);
  assert.equal(first.castShadow, true);
  assert.notEqual(enabled()[0], first);
  const plain = enabled()[0];
  pool.update(runtime, new THREE.Vector3(3, 1, 0), preset);
  assert.equal(shadow(), first);
  assert.equal(plain.castShadow, false);
  assert.equal(enabled().length, 2);
  pool.dispose();
  assert.equal(lamp.visible, true);
  assert.equal(lamp.userData.poolActive, undefined);
});

test('switching quality detaches previous shadow graphs and keeps one directional light and target', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const renderer = { backend: { isWebGPUBackend: true } };
  const pipeline = createRenderPipeline(renderer, scene, camera, { postFx: false });
  let sun = new THREE.DirectionalLight(0xffccdd, 1.73);
  sun.castShadow = true;
  const target = sun.target;
  scene.add(sun, target);
  for (const csmCascades of [3, 0, 3, 2, 3, 0, 3]) {
    const previous = sun;
    const preset = { csmCascades, shadowSize: [1024, 0, 1536, 2048][csmCascades] };
    const world = { sceneRadius: 90 };
    sun = pipeline.configureShadows(sun, preset, world);
    assert.equal(previous.parent, null);
    assert.equal(scene.children.filter(o => o.isDirectionalLight).length, 1);
    assert.equal(sun.target, target);
    assert.equal(sun.intensity, 1.73);
    assert.equal(sun.shadow.mapSize.width, preset.shadowSize);
    assert.equal(sun.shadow.shadowNode?.cascades || 0, csmCascades);
    assert.equal(pipeline.configureShadows(sun, preset, world), sun);
  }
  pipeline.dispose();
});

test('warming an unseen object restores the live pass and visibility before async compilation yields', async () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const actor = new THREE.Group();
  const mesh = new THREE.Mesh();
  actor.add(mesh);
  actor.visible = false;
  scene.add(actor);
  const oldTarget = {}, oldMrt = {};
  let target = oldTarget, mrt = oldMrt;
  const renderer = {
    backend: { isWebGPUBackend: true },
    getRenderTarget: () => target, setRenderTarget: value => { target = value; },
    getMRT: () => mrt, setMRT: value => { mrt = value; },
    async compileAsync(root, view, context) {
      assert.equal(root, actor);
      assert.equal(view, camera);
      assert.equal(context, scene);
      assert.notEqual(target, oldTarget);
      assert.equal(mrt, null);
      assert.equal(root.visible, true);
      assert.equal(mesh.frustumCulled, false);
      await Promise.resolve();
      throw Error('Test compilation failure');
    },
  };
  const pipeline = createRenderPipeline(renderer, scene, camera, { postFx: true, tier: 'high' });
  const compilation = pipeline.warmObject(actor);
  assert.equal(target, oldTarget);
  assert.equal(mrt, oldMrt);
  assert.equal(actor.visible, false);
  assert.equal(mesh.frustumCulled, true);
  await assert.rejects(compilation, /Test compilation failure/);
  pipeline.dispose();
});

test('avatar lighting expressions survive palette and hologram changes without sharing paint', t => {
  const first = buildHumanAvatar(), other = buildHumanAvatar();
  t.after(() => { first.userData.dispose(); other.userData.dispose(); });
  const paints = root => {
    const list = new Set();
    root.traverse(o => { if (o.material?.emissiveNode) list.add(o.material); });
    return [...list];
  };
  const a = paints(first), b = paints(other);
  const lights = a.map(m => m.emissiveNode);
  assert.ok(a.length > 3);
  assert.equal(new Set(lights).size, 3);
  assert.ok(b.length && b.every(m => !a.includes(m) && lights.includes(m.emissiveNode)));
  const palette = list => list.map(m => m.color.toArray());
  const original = palette(b);
  first.userData.avatarApi.cyclePalette();
  assert.notDeepEqual(palette(a), original);
  first.userData.avatarApi.setVisualMode('holo');
  assert.ok(a.every(m => m.emissiveNode === null));
  assert.ok(b.every(m => lights.includes(m.emissiveNode)));
  assert.deepEqual(palette(b), original);
  first.userData.avatarApi.setVisualMode('solid');
  assert.ok(a.every((m, i) => m.emissiveNode === lights[i]));
  const sunDir = [.6, .4, .5];
  const key = createStylizedCharMaterial({ sunDir });
  sunDir[0] = -.6;
  const back = createStylizedCharMaterial({ sunDir });
  assert.notEqual(key.emissiveNode, back.emissiveNode);
  key.dispose();
  back.dispose();
});

test('first-view warm compiles the FXAA world pass at depth 2 and restores live state before yielding', async () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const oldTarget = {}, oldMrt = {};
  let target = oldTarget, mrt = oldMrt, release = null;
  const calls = [];
  const renderer = {
    backend: { isWebGPUBackend: true, device: { createRenderPipelineAsync() {} } },
    _initialized: true,
    getRenderTarget: () => target, setRenderTarget: value => { target = value; },
    getMRT: () => mrt, setMRT: value => { mrt = value; },
    compileAsync(root, view, targetScene, onProgress, options) {
      calls.push({ root, view, targetScene, onProgress, options, target, mrt });
      return new Promise(resolve => { release = resolve; });
    },
  };
  const pipeline = createRenderPipeline(renderer, scene, camera, { postFx: true, tier: 'medium', fxaa: true });
  assert.equal(pipeline.getInfo().fxaa, true);
  let settled = false;
  const warm = pipeline.warmFirstView().then(value => { settled = true; return value; });
  assert.equal(target, oldTarget);
  assert.equal(mrt, oldMrt);
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.root, scene);
  assert.equal(call.view, camera);
  assert.equal(call.targetScene, null);
  assert.equal(call.onProgress, null);
  assert.deepEqual(call.options, { firstView: true, callDepth: 2 });
  assert.ok(call.target?.isRenderTarget);
  assert.notEqual(call.target, oldTarget);
  await Promise.resolve();
  assert.equal(settled, false);
  release();
  assert.equal(await warm, true);
  renderer.compileAsync = () => Promise.reject(Error('First view failure'));
  await assert.rejects(pipeline.warmFirstView(), /First view failure/);
  assert.equal(target, oldTarget);
  assert.equal(mrt, oldMrt);
  pipeline.dispose();
});

test('a direct low-quality world prepares only the default target at depth zero', async () => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), calls = [];
  let target = null, mrt = null;
  const renderer = {
    backend: { isWebGPUBackend: true, device: { createRenderPipelineAsync() {} } },
    _initialized: true,
    getRenderTarget: () => target, getMRT: () => mrt,
    compileAsync: async (...args) => calls.push(args),
  };
  const pipeline = createRenderPipeline(renderer, scene, camera, { tier: 'low', postFx: false });
  assert.equal(await pipeline.warmFirstView(), true);
  target = {};
  assert.equal(await pipeline.warmFirstView(), false);
  target = null;
  mrt = {};
  assert.equal(await pipeline.warmFirstView(), false);
  assert.deepEqual(calls, [[scene, camera, null, null, { firstView: true, callDepth: 0 }]]);
  pipeline.dispose();
});

test('first-view warm is skipped for unknown passes, uninitialised devices and unsupported backends', async () => {
  const fxaa = { postFx: true, tier: 'medium', fxaa: true };
  const cases = [
    [{ postFx: true, tier: 'medium' }, {}],
    [{ postFx: false, fxaa: true }, {}],
    [fxaa, { _initialized: false }],
    [fxaa, { backend: { isWebGPUBackend: true, device: {} } }],
    [fxaa, { backend: { isWebGPUBackend: false, device: { createRenderPipelineAsync() {} } } }],
  ];
  for (const [preset, patch] of cases) {
    let compiled = 0;
    const renderer = {
      backend: { isWebGPUBackend: true, device: { createRenderPipelineAsync() {} } },
      _initialized: true,
      getRenderTarget: () => null, setRenderTarget() {}, getMRT: () => null, setMRT() {},
      compileAsync: async () => { compiled++; },
      ...patch,
    };
    const pipeline = createRenderPipeline(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), preset);
    assert.equal(await pipeline.warmFirstView(), false);
    assert.equal(compiled, 0);
    pipeline.dispose();
  }
});

function firstViewRenderer({ failAt = -1, throwIn = 'pipelines' } = {}) {
  const pending = [], seen = [];
  const fake = {
    _isDeviceLost: false, _isPreCompiling: false,
    _objects: { get: (object, material) => ({ object, material }) },
    _nodes: {
      getForRender() { assert.equal(fake._isPreCompiling, false); },
      updateForRender() {
        assert.equal(fake._isPreCompiling, true);
        if (throwIn === 'nodes' && seen.length === failAt) throw Error('Node failure');
      },
      updateBefore() { throw Error('updateBefore must wait for the real frame'); },
      updateAfter() { throw Error('updateAfter must wait for the real frame'); },
    },
    _geometries: { updateForRender() { assert.equal(fake._isPreCompiling, true); } },
    _bindings: { updateForRender() { assert.equal(fake._isPreCompiling, true); } },
    _pipelines: {
      getForRender(ro, list) {
        assert.equal(fake._isPreCompiling, false);
        assert.equal(list.retrySync, true);
        if (throwIn === 'pipelines' && seen.length === failAt) throw Error('Pipeline failure');
        seen.push(ro);
        let resolve;
        list.push(new Promise(r => { resolve = r; }));
        pending.push(resolve);
      },
    },
  };
  const items = n => Array.from({ length: n }, (_, i) => ({
    object: { geometry: { drawRange: { start: 0, count: i } } }, material: {}, group: null,
  }));
  return { fake, pending, seen, items };
}

test('first-view compile prepares draws synchronously and creates pipelines in batches of 96', async () => {
  const { fake, pending, seen, items } = firstViewRenderer();
  let done = false;
  const run = THREE.Renderer.prototype._compileFirstView.call(fake, items(100), null).then(() => { done = true; });
  assert.equal(seen.length, 96);
  assert.equal(seen[5].drawRange.count, 5);
  await new Promise(setImmediate);
  assert.equal(seen.length, 96);
  for (const resolve of pending.splice(0, 96)) resolve();
  await new Promise(setImmediate);
  assert.equal(seen.length, 100);
  assert.equal(done, false);
  for (const resolve of pending.splice(0)) resolve();
  await run;
  assert.equal(fake._isPreCompiling, false);
});

test('a first-view compile failure restores pre-compiling state and waits for its tail batch', async () => {
  for (const throwIn of ['pipelines', 'nodes']) {
    const { fake, pending, items } = firstViewRenderer({ failAt: 2, throwIn });
    let settled = false;
    const run = THREE.Renderer.prototype._compileFirstView.call(fake, items(4), null)
      .finally(() => { settled = true; });
    assert.equal(pending.length, 2);
    assert.equal(fake._isPreCompiling, false);
    await new Promise(setImmediate);
    assert.equal(settled, false);
    for (const resolve of pending) resolve();
    await assert.rejects(run, throwIn === 'nodes' ? /Node failure/ : /Pipeline failure/);
  }
});

test('concurrent async pipelines pop their own error scopes and retry only non-validation first-view failures', async () => {
  const backend = new THREE.WebGPUBackend({});
  const utils = backend.pipelineUtils;
  utils._reportShaderDiagnostics = async () => {};
  const scopes = [], deferred = [];
  let syncCreated = 0;
  backend.device = {
    pushErrorScope(kind) { scopes.push(kind); },
    popErrorScope() {
      if (!scopes.length) return Promise.reject(Error('Error scope stack underflow'));
      scopes.pop();
      return Promise.resolve(null);
    },
    createPipelineLayout: () => ({}),
    createRenderPipeline: () => ({ sync: ++syncCreated }),
    createRenderPipelineAsync() {
      return new Promise((resolve, reject) => deferred.push({ resolve, reject }));
    },
  };
  backend.utils = {
    getCurrentColorFormat: () => 'bgra8unorm', getCurrentDepthStencilFormat: () => 'depth24plus',
    getSampleCountRenderContext: () => 1, getPrimitiveTopology: () => 'triangle-list',
  };
  backend.attributeUtils = { createShaderVertexBuffers: () => [] };
  const material = new THREE.MeshBasicMaterial();
  const geometry = new THREE.BoxGeometry();
  const object = new THREE.Mesh(geometry, material);
  const draw = () => {
    const vertexProgram = {}, fragmentProgram = {};
    backend.set(vertexProgram, { module: { module: {}, entryPoint: 'main' } });
    backend.set(fragmentProgram, { module: { module: {}, entryPoint: 'main' } });
    return {
      object, material, geometry, pipeline: { vertexProgram, fragmentProgram },
      getBindings: () => [], context: { textures: null, depth: true, stencil: false },
    };
  };
  const quietly = async (fn) => {
    const { warn, error } = console;
    console.warn = console.error = () => {};
    try { return await fn(); } finally { console.warn = warn; console.error = error; }
  };

  const batch = Object.assign([], { retrySync: true });
  const items = [draw(), draw(), draw()];
  for (const ro of items) {
    utils.createRenderPipeline(ro, batch);
    assert.equal(scopes.length, 0);
  }
  assert.equal(deferred.length, 3);
  deferred[0].reject(Object.assign(Error('Internal compiler failure'), { reason: 'internal' }));
  deferred[1].reject(Object.assign(Error('Bad pipeline'), { reason: 'validation' }));
  const ready = {};
  deferred[2].resolve(ready);
  await quietly(() => Promise.all(batch));
  const [retried, invalid, ok] = items.map(ro => backend.get(ro.pipeline));
  assert.deepEqual(retried.pipeline, { sync: 1 });
  assert.notEqual(retried.error, true);
  assert.equal(invalid.error, true);
  assert.equal(invalid.pipeline, undefined);
  assert.equal(ok.pipeline, ready);
  assert.notEqual(ok.error, true);
  assert.equal(scopes.length, 0);

  // The default sequential compile keeps its old failure semantics.
  const serial = [];
  const plain = draw();
  utils.createRenderPipeline(plain, serial);
  deferred[3].reject(Object.assign(Error('Internal compiler failure'), { reason: 'internal' }));
  await quietly(() => Promise.all(serial));
  assert.equal(backend.get(plain.pipeline).error, true);
  assert.equal(syncCreated, 1);

  // The retry must balance its validation scope even if the driver throws.
  backend.device.createRenderPipeline = () => { throw Error('Synchronous failure'); };
  const broken = draw();
  const last = Object.assign([], { retrySync: true });
  utils.createRenderPipeline(broken, last);
  deferred.at(-1).reject(Object.assign(Error('Internal failure'), { reason: 'internal' }));
  await quietly(() => Promise.all(last));
  assert.equal(backend.get(broken.pipeline).error, true);
  assert.equal(scopes.length, 0);
});
