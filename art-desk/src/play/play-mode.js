// 零加载一键切换 Play ↔ Build 运行时（驱动 Drive 飙车 / Walk 漫游 / 声明式微交互 / 16m 地块网格 / 双署名铭牌）。
// 设计原则：与 Build 共享同一份 SceneRuntime 场景树，切换零重载、零重建几何体；遵守 prefers-reduced-motion 与 AA 对比度。
import {
  createReactions,
  createSoundField,
  RECIPE_ORDER,
  inferNodeSurfaceMaterial,
  collectNodeRecipes,
  saveBenchBookmark,
  consumeBenchBookmark,
} from './reaction.js';
import { WEATHER_UNIFORMS } from '../render/weather-uniforms.js';
import { createWheelSpray } from '../render/precipitation.js';
import * as THREE from 'three';
import { build as buildVehicleMesh, placeDriver } from '../objects/vehicle.js';
import { boardingTrack, animateBoarding } from './human-avatar.js';
import { onLangChange, t, resolveText } from '../ugc/i18n.js';
import { buildHumanAvatar, buildAgentAvatar, HUMAN_PALETTES, disposeAvatar } from './avatar-builder.js';
import { rampTop, rampContact, rampPath, restingPose, vehicleFootprint, placeFootprint, restRigid, poseAt, heightFor } from './ramp-contact.js';

const PARCEL_SIZE = 16;
const GRAVITY = 24;
// Highest rise a tyre or a shoe takes in one stride onto a ramp face, and
// the height of the body that a lower edge of a ramp can strike.
const DRIVE_STEP = .5, WALK_STEP = .42, DRIVE_HEIGHT = 1.65, WALK_HEIGHT = 1.85;
// A face this far above the feet can still catch a landing or a climb.
// Anything higher is overhead and must not pull a body up to it.
const RAMP_REACH = 1;
// How quickly a car tipping off an edge picks up its swing, and its
// fastest swing, both in slope per second.
const TIP_ACCEL = 10, TIP_SPIN = 4;
const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _camGoal = new THREE.Vector3();
const _lookGoal = new THREE.Vector3();
const _box = new THREE.Box3();
const _tmpBox = new THREE.Box3();
const _tmpMatrix = new THREE.Matrix4();

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }


function parcelIdOf(x, z) {
  return `p_${Math.floor(x / PARCEL_SIZE)}_${Math.floor(z / PARCEL_SIZE)}`;
}

function escapeText(s) {
  return String(s ?? '').slice(0, 240);
}

function createParcelGridHelper(radiusCells = 6, baseY = 0.08) {
  const half = radiusCells * PARCEL_SIZE;
  const verts = [];
  for (let i = -radiusCells; i <= radiusCells; i++) {
    const p = i * PARCEL_SIZE;
    verts.push(p, 0, -half, p, 0, half);
    verts.push(-half, 0, p, half, 0, p);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const mat = new THREE.LineBasicMaterial({
    color: '#e6b45c',
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.position.y = baseY;
  lines.name = 'parcel-grid-16m';
  lines.visible = false;
  return lines;
}

// The copy is a location cue. Keep the livery but give it a translucent,
// mint-edged silhouette so the solid, editable car is still identifiable.
function returnMaterial(part) {
  const {attribute, dot, mix, normalView, normalWorld, positionViewDirection, texture, vec3} = THREE.TSL;
  const mat = new THREE.MeshBasicNodeMaterial({transparent:true, depthWrite:true, toneMapped:false});
  const source = part.material;
  const paint = source.map ? texture(source.map).rgb :
    part.geometry.hasAttribute('color') ? attribute('color','vec3') : vec3(source.color);
  const rim = dot(normalView,positionViewDirection).abs().oneMinus().pow(2);
  const ink = mix(paint.mul(normalWorld.y.mul(.25).add(.76)),vec3(.065,.56,.71),.24);
  mat.colorNode = mix(ink,vec3(.41,1,.93),rim);
  mat.opacityNode = rim.mul(.45).add(source.transparent ? .24 : .55);
  return mat;
}

// Personal return point on the road. No author node, hit target or collision
// proxy. A dark surround keeps the direction visible against pale paving.
function makeParkingGuide() {
  const xyz = [], colors = [];
  function triangle(a, b, c, ink, h) {
    for (const [x,z] of [a,b,c]) {
      xyz.push(x, h, z);
      colors.push(ink.r, ink.g, ink.b);
    }
  }
  function rect(x,z,w,d,ink,h) {
    const a=[x-w/2,z-d/2], b=[x+w/2,z-d/2], c=[x+w/2,z+d/2], e=[x-w/2,z+d/2];
    triangle(a,e,b,ink,h); triangle(b,e,c,ink,h);
  }
  const navy = new THREE.Color('#112e40'), mint = new THREE.Color('#8df1e2');
  for (const x of [-1,1]) for (const z of [-1,1]) {
    rect(x*.99,z*2.35,.84,.24,navy,.002);
    rect(x*1.29,z*1.97,.24,1,navy,.002);
    rect(x*.99,z*2.35,.72,.12,mint,.009);
    rect(x*1.29,z*1.97,.12,.88,mint,.009);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(xyz,3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  const mesh = new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({vertexColors:true,toneMapped:false}));
  mesh.name = 'visitor-return-guide';
  mesh.raycast = () => {};
  // Borrow the vehicle's meshes. Never move the editor's subject or copy its
  // scripts, author data, lights or picking callbacks into the return guide.
  mesh.hide = () => {
    mesh.visible = false;
    for (const child of mesh.children) {
      child.material.dispose();
      if (child.isInstancedMesh) child.dispose();
    }
    mesh.clear();
  };
  mesh.hide();
  mesh.show = ({rec,pos,yaw, grade, lift = 0, bay = false}) => {
    mesh.hide();
    mesh.position.copy(pos);
    mesh.position.y += lift;
    mesh.rotation.set(0, yaw, 0);
    if (grade && grade.w !== 1) mesh.quaternion.multiply(grade);
    mesh.translateY(.09);
    mesh.scale.copy(rec.group.scale);
    mesh.visible = true;
    // When parked at the author's location the real car is already visible.
    const car = rec.content;
    if (!car?.userData.isVehicle) return;
    rec.group.updateWorldMatrix(true,true);
    const bounds = new THREE.Box3().setFromObject(car);
    const inverse = rec.group.matrixWorld.clone().invert();
    const destination = new THREE.Matrix4().compose(pos,mesh.quaternion,mesh.scale);
    if (!bay && bounds.intersectsBox(bounds.clone().applyMatrix4(destination.multiply(inverse)))) return;
    const local = new THREE.Matrix4().makeTranslation(0,-.09/mesh.scale.y,0).multiply(inverse);
    car.traverseVisible(part => {
      if (!part.isMesh) return;
      const mat = returnMaterial(part);
      const copy = part.isInstancedMesh
        ? new THREE.InstancedMesh(part.geometry,mat,part.count)
        : new THREE.Mesh(part.geometry,mat);
      if (part.isInstancedMesh) copy.instanceMatrix.copy(part.instanceMatrix);
      copy.matrixAutoUpdate = false;
      copy.matrix.multiplyMatrices(local,part.matrixWorld);
      copy.renderOrder = part.isInstancedMesh ? 2 : part.material.transparent ? 1 : 0;
      copy.raycast = mesh.raycast;
      mesh.add(copy);
    });
  };
  return mesh;
}

export function createPlayMode({
  scene,
  camera,
  orbit,
  runtime,
  groundY: worldGroundY,
  overlayEl,
  publicUi = false,
  onModeChange = () => {},
  onHudUpdate = null,
  onNearbyWork = null,
  getSignals = null,
  getTidePhase = null,
  getWorldSlug = null,
  onCustomizeAvatar = null,
  onViewChange = () => {},
  onToast = () => {},
}) {
  let mode = 'build'; // 'build' | 'drive' | 'walk'
  // A private interior (a home room) replaces the world's floor and colliders for the walker and the
  // lens while it is set. Nothing in the world is moved or rebuilt.
  let interior = null;
  const groundY = (x, z) => interior ? interior.floorY : worldGroundY(x, z);
  let gridVisible = false;
  let pullback = null;
  let lastPlaySubMode = 'drive';

  // 运行时玩家实体状态
  const state = {
    x: 0,
    y: 0,
    z: 0,
    vy: 0,
    yaw: 0,
    speed: 0,
    steer: 0,
    grounded: true,
    hornTimer: 0,
    jumpCooldown: 0,
  };

  // 正在驾驶的场景载具节点（零拷贝直接驱动 Agent 建造的 vehicle 节点；若场景无车则自动启用试驾车）
  let drivenNodeId = null;
  let boarding = null;
  let padLatched = false;
  // Contact plane of the driven car on a ramp, from the last frame, and how
  // fast it is tipping toward a lower rest (slope per second).
  let driveRest = null, tipSpin = 0;
  const withinPad = (col, x, z, margin) => col.isJumpPad
    && x >= col.box.min.x - margin && x <= col.box.max.x + margin
    && z >= col.box.min.z - margin && z <= col.box.max.z + margin;
  // Play-only poses. Build and all publication paths keep the author's transforms.
  const parked = new Map();
  let resumeRide = null;
  let fallbackCar = null;
  const spray = createWheelSpray(scene, runtime);
  const humanAvatar = buildHumanAvatar({ mode: 'holo', pose: 'standing' });
  let restSeat = null, returnPoint = null, lifeHolding = false, reaching = false;
  function setRestSeat(next) {
    if (next && mode !== 'walk') return;
    if (!next && !restSeat) return;
    if (next && !restSeat) {
      returnPoint = {x:state.x,y:state.y,z:state.z};
      keys.clear();
      if (publicUi && !next.passage && !interior) {
        const slug = typeof getWorldSlug === 'function' ? getWorldSlug() : '';
        if (slug) saveBenchBookmark(slug, returnPoint, state.yaw);
      }
    }
    if (next) {
      const {x,y,z} = next.position;
      // An instant move to another seat must not sweep the lens across town.
      if (restSeat && Math.hypot(x - state.x, y - state.y, z - state.z) > 5) snapWalk = true;
      Object.assign(state, {x,y,z,speed:0,vy:0,grounded:true});
    } else if (returnPoint) {
      Object.assign(state,returnPoint);
      returnPoint = null;
    }
    restSeat = next;
    if (!next) arcValid = false;
    // Avoid carrying a tilted pose over into driving or the wardrobe.
    humanAvatar.rotation.set(0,state.yaw,0);
  }
  function leaveSeat() {
    const prev = restSeat;
    if (!prev) return;
    setRestSeat(null);
    prev.leave();
  }
  // A local crossing does not claim a shared furniture grip. Keeping the seat
  // object stable also lets an unrelated life refresh leave the rider alone.
  function passageSeat(next) {
    if (!next) {
      if (restSeat?.passage) setRestSeat(null);
      return true;
    }
    if (mode !== 'walk' || (restSeat && next !== restSeat)) return false;
    if (!restSeat) {
      state.yaw = next.yaw;
      pitch = 0;
      snapWalk = true;
    }
    setRestSeat(next);
    return true;
  }
  const initGy = groundY(state.x, state.z);
  if (Number.isFinite(initGy)) state.y = initGy;
  humanAvatar.position.set(state.x, state.y, state.z);
  humanAvatar.visible = !publicUi;
  scene.add(humanAvatar);

  const parcelGrid = createParcelGridHelper(6, 0.12);
  scene.add(parcelGrid);
  const parkingGuide = publicUi ? makeParkingGuide() : null;
  if (parkingGuide) scene.add(parkingGuide);
  const interruptPullback = () => { pullback = null; };
  orbit.addEventListener?.('start', interruptPullback);

  // 键盘输入状态
  const keys = new Set();
  const likedWorks = new Set();
  const collectedCheckpoints = new Set();
  // Only floating collectibles disappear. A shop or beacon with a
  // checkpoint stays available to the visitor after the stamp.
  const pickups = new Map();
  function hidePickup(id, project = false) {
    const mesh = runtime.nodes.get(id)?.content;
    if (!mesh || !mesh.visible) return;
    if (!pickups.has(id)) pickups.set(id, { mesh, visible: mesh.visible });
    mesh.visible = false;
    if (!project || reducedMotion()) return;
    // Hand the last visible position to the overlay before the chase camera
    // advances. Never fly a token in from behind the viewer.
    const point = mesh.userData.proxy?.getCenter(_v3) ?? _v3.set(0, 0, 0);
    mesh.localToWorld(point).project(camera);
    if (Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1 && Math.abs(point.z) <= 1) {
      return { x: .5 + point.x * .5, y: .5 - point.y * .5 };
    }
  }
  function restorePickup(id) {
    const p = pickups.get(id);
    if (!p) return;
    p.mesh.visible = p.visible;
    pickups.delete(id);
  }
  function restorePickups() {
    for (const id of pickups.keys()) restorePickup(id);
  }
  // L1 空间哈希分桶碰撞索引（16m cell -> collider[]）与脏节点增量维护（稳态零全城遍历）
  const colliderBuckets = new Map();
  const colliderCache = []; // { id, box, isJumpPad, jumpParams, kind, surface }
  const colliderById = new Map(); // id -> { entry, bucketKeys, cacheIdx }
  const counterTops = new Map(); // thin boards can support a hand without blocking a walker
  const groundSurfaces = new Map(); // id -> { box, surface }
  const terrainNodes = new Set();
  let seaLevel = null;
  let stepDist = 0;
  let worksCacheValid = false;
  let worksCache = [];
  const behaviorByNode = new Map(); // id -> Set<'hoverSpin'|'nightEmissive'|'bubbles'|'checkpoints'|'attributions'>
  const dirtyNodes = new Map(); // id -> 'add' | 'update' | 'remove'
  const sounds = createSoundField();
  const responses = createReactions({
    playNote: sounds.playNote,
    solid: id => colliderById.has(id),
    covered: ({ x, y, z }) => queryNearbyColliders(x, z).some(({ id, box }) => {
      const h = box.min.y + responses.height(id);
      return h >= y + 1.85 && h <= y + 10 && x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z;
    }),
  });
  const behaviorIndex = {
    hoverSpin: [],      // { nodeId, content, axis, speedRad, bobAmp }
    nightEmissive: [],  // { nodeId, mats: Material[], intensity }
    bubbles: [],        // Stored notes on works, independent of creator presence.
    checkpoints: [],    // { nodeId, id, x, z, label, labelI18n }
    attributions: [],   // { nodeId, json, x, z, pos }
  };
  let indexedInitialized = false;
  let fullRebuildCount = 0;
  let incrementalUpdateCount = 0;
  let lastIndexNodeCount = -1;
  let lastHudSpeedText = '';
  let lastHudParcelText = '';
  let lastHudCpText = '';
  let lastBubbleText = '';
  let lastAttrId = null;
  let snapWalk = false;
  let lensInsideAvatar = false;
  // Every world opens over the shoulder. The eye view is the visitor's own
  // choice and follows them between worlds and visits.
  const VIEW_KEY = 'nc:walk-view';
  const EYE_FOV = 61, BOOM_MIN = .74, BOOM_MAX = 1.75;
  let onDeck = null, pitch = 0, stride = 0, boom = 1, panning = false, restFov = null;
  let counterCompany = null, counterWide = 0, walkWide = 0, counterSide = 0;
  let eyeView = false;
  try { eyeView = publicUi && localStorage.getItem(VIEW_KEY) === 'eye'; } catch {}
  // A map may supply traversable decks, but never gets control of the camera.
  function walkDeck(deck, point) {
    onDeck = deck;
    if (!deck || !point) return;
    return landOnDeck(point);
  }
  function syncEyeFov() {
    const eyes = eyeView && mode === 'walk';
    if (eyes && restFov === null) {
      restFov = camera.fov;
      camera.fov = EYE_FOV;
    } else if (!eyes && restFov !== null) {
      camera.fov = restFov;
      restFov = null;
    } else return;
    camera.updateProjectionMatrix();
  }
  function setEyes(next, persist = true) {
    next = !!next;
    if (next === eyeView) return eyeView;
    eyeView = next;
    // Keep the gaze when stepping in or out, within what each view can frame.
    pitch = clamp(pitch, eyeView ? -1.25 : -.55, eyeView ? 1.22 : .8);
    snapWalk = true;
    syncEyeFov();
    // A room that is too tight steps into the eyes for the visitor without changing their choice.
    if (persist) try { localStorage.setItem(VIEW_KEY, eyeView ? 'eye' : 'shoulder'); } catch {}
    onViewChange(eyeView);
    return eyeView;
  }
  const preferredEyes = () => {
    try { return publicUi && localStorage.getItem(VIEW_KEY) === 'eye'; } catch { return false; }
  };
  // Enter: the room's colliders, floor and arrival pose. Leave (null): back to the world at `exit`,
  // in the view and zoom the visitor had before, or the one they chose with V or the wheel inside.
  function setInterior(next, exit = null) {
    if (next) {
      if (mode !== 'walk') setMode('walk');
      if (mode !== 'walk') return false;
      leaveSeat();
      endBoarding();
      const v = (p) => new THREE.Vector3(p.x, p.y, p.z);
      interior = {
        floorY: next.floorY, onLeave: next.onLeave ?? null, outsideBoom: interior?.outsideBoom ?? boom,
        colliders: next.colliders.map(c => ({ id: c.id, box: new THREE.Box3(v(c.min), v(c.max)), kind: 'box' })),
        manual: interior?.manual ?? false, auto: interior?.auto ?? false, tight: 0, roomy: 0,
      };
      const { x, z, yaw } = next.spawn;
      Object.assign(state, { x, y: next.floorY, z, yaw, speed: 0, vy: 0, grounded: true });
      keys.clear();
      pitch = 0;
      // A first-visit glide still easing would chase the room at walking-camera speed.
      arriveLeft = 0;
      snapWalk = true;
      return true;
    }
    if (!interior) return false;
    const was = interior;
    interior = null;
    boom = was.outsideBoom;
    if (eyeView !== preferredEyes()) setEyes(preferredEyes(), false);
    if (exit) {
      const y = groundY(exit.x, exit.z);
      Object.assign(state, { x: exit.x, y: Number.isFinite(y) ? y : exit.y, z: exit.z, yaw: exit.yaw ?? state.yaw,
        speed: 0, vy: 0, grounded: true });
    }
    keys.clear();
    pitch = 0;
    arriveLeft = 0;
    snapWalk = true;
    return true;
  }
  // Anything that takes the visitor out of walking (a car, build mode) first leaves the room.
  function leaveInterior() {
    const was = interior;
    if (!was) return;
    if (was.onLeave) was.onLeave();
    if (interior) setInterior(null);
  }
  // Rolling in past the nearest shoulder distance steps into the eyes, and
  // rolling back out returns to the shoulder.
  function zoomWalk(delta) {
    if (mode !== 'walk' || restSeat || !delta) return;
    if (interior) interior.manual = true;
    if (eyeView) { if (delta > 0) { boom = BOOM_MIN; setEyes(false); } return; }
    const next = boom * Math.exp(clamp(delta, -240, 240) * .0016);
    if (next < BOOM_MIN * .97 && boom <= BOOM_MIN + 1e-3) { setEyes(true); return; }
    boom = clamp(next, BOOM_MIN, BOOM_MAX);
  }
  function landOnDeck(point) {
    if (!onDeck || !point || restSeat?.passage) return false;
    flushDirtyNodes();
    const {x,z,yaw} = point;
    const y=onDeck(x,z);
    if (!Number.isFinite(y) || queryNearbyColliders(x,z).some(c=>blocks(c,x,y,z,.5,1.85))) return false;
    if (restSeat) leaveSeat();
    if (mode!=='walk') setMode('walk');
    Object.assign(state,{x,y,z,yaw,grounded:true,speed:0,vy:0});
    keys.clear();
    pitch=0;
    snapWalk = true;
    return true;
  }
  function panWalk(dx,dy) {
    if (mode!=='walk' || restSeat?.passage) return;
    state.yaw-=dx*.004;
    pitch=eyeView ? clamp(pitch-dy*.003,-1.25,1.22) : clamp(pitch-dy*.003,-.55,.8);
  }
  function setPanning(next) { panning = !!next; }
  let arrivalFocus = null, arriveLeft = 0;
  const boardReach = 5.5;
  // Every credited work in the scene, once, with the two names and unlocked recipe tags it carries.
  function getWorks() {
    flushDirtyNodes();
    if (worksCacheValid) return worksCache;
    const recipesByWork = new Map();
    for (const rec of runtime.nodes.values()) {
      const json = rec?.json;
      const wid = json?.meta?.workId;
      if (!wid || !rec.group?.visible || json.overrides?.visible === false) continue;
      let set = recipesByWork.get(wid);
      if (!set) { set = new Set(); recipesByWork.set(wid, set); }
      collectNodeRecipes(json, set);
    }
    const seen = new Map();
    for (const a of behaviorIndex.attributions) {
      const { kind, params, meta, name } = a.json;
      const attr = meta?.attribution;
      if (!meta?.workId || !attr || seen.has(meta.workId)) continue;
      if (['terrain', 'ground', 'path', 'scatter', 'fx'].includes(kind)) continue;
      const rset = recipesByWork.get(meta.workId);
      seen.set(meta.workId, {
        id: meta.workId, x: a.x, z: a.z,
        title: resolveText(meta.titleI18n || meta.i18n?.title || name) || t('gb.unnamedWork'),
        owner: attr.ownerName || attr.ownerId || 'Creator',
        agent: resolveText(attr.agentNameI18n || attr.agentName) || attr.agentId || 'Agent',
        vehicle: kind === 'vehicle' && params?.drivable !== false,
        recipes: rset ? RECIPE_ORDER.filter(r => rset.has(r)).slice(0, 3) : [],
      });
    }
    worksCache = [...seen.values()];
    worksCacheValid = true;
    return worksCache;
  }
  // The longest authored checkpoint group, in its authored order.
  function getTour() {
    const works = getWorks();
    const groups = new Map();
    for (const cp of behaviorIndex.checkpoints) {
      if (!cp.group) continue;
      if (!groups.has(cp.group)) groups.set(cp.group, []);
      groups.get(cp.group).push(cp);
    }
    let best = [];
    for (const list of groups.values()) if (list.length > best.length) best = list;
    return best.slice().sort((a, b) => a.order - b.order).map(cp => ({
      id: cp.id, x: cp.x, z: cp.z, floating: cp.floating,
      // The stop's own work, or the credited work it stands beside.
      work: works.find(w => w.id === cp.workId)
        || works.reduce((near, w) => {
          const d = Math.hypot(w.x - cp.x, w.z - cp.z);
          return d < 18 && (!near || d < near.d) ? { ...w, d } : near;
        }, null),
      label: resolveText(cp.labelI18n || cp.label) || t('play.checkpointDefault'),
      collected: collectedCheckpoints.has(cp.id),
    }));
  }
  // Nearest clear standing room around a point, preferring the given side.
  function standSpot(x, z, towardX = x, towardZ = z + 1, { floating = false, inView } = {}) {
    flushDirtyNodes();
    // Hosts are positioned once per tour. Test the actual bent, transformed
    // carriageway under their feet, without blocking the player's own path.
    const roads = [], seas = [];
    for (const { json, content } of runtime.nodes.values()) {
      if (!floating && json?.kind === 'path' && json.params?.style === 'asphalt' && content) {
        content.updateWorldMatrix(true, true);
        roads.push(content);
      }
      if (content?.userData.terrainState?.water) seas.push(content);
    }
    const feet = new THREE.Vector3(), down = new THREE.Raycaster(undefined, new THREE.Vector3(0, -1, 0), 0, 1.15);
    const footprint = [[0,0], [.48,0], [-.48,0], [0,.48], [0,-.48]];
    const base = Math.atan2(towardX - x, towardZ - z);
    for (const reach of [2.6, 3.6, 1.8, 4.8, 6.5, 7.7, 8.5]) {
      for (const swing of [0, .7, -.7, 1.4, -1.4, 2.3, -2.3, Math.PI]) {
        const sx = x + Math.sin(base + swing) * reach, sz = z + Math.cos(base + swing) * reach;
        const y = groundY(sx, sz);
        if (!Number.isFinite(y)) continue;
        if (inView && !inView(sx, y, sz)) continue;
        if (queryNearbyColliders(sx, sz).some(c => blocks(c, sx, y, sz, .45, 1.85))) continue;
        if (seas.some(terrain => {
          terrain.worldToLocal(feet.set(sx, y, sz));
          const state = terrain.userData.terrainState;
          const { width, height } = state.water.geometry.parameters;
          return Math.abs(feet.x) <= width / 2 && Math.abs(feet.z) <= height / 2 && feet.y <= state.seaY;
        })) continue;
        if (roads.length && footprint.some(([dx, dz]) => {
          down.ray.origin.set(sx + dx, y + .6, sz + dz);
          return down.intersectObjects(roads, true).length > 0;
        })) continue;
        return { x: sx, y, z: sz };
      }
    }
    return null;
  }
  let lastNightFactor = -1;

  // 顶部与底部悬浮 UI（全部挂载在 overlayEl 中，遵守 Warm Atelier 风格）
  const hudRoot = document.createElement('div');
  hudRoot.className = 'play-hud-layer';
  hudRoot.innerHTML = `
    <div id="play-speed-bar" class="glass play-speed-bar" role="status" aria-live="polite" hidden>
      <span id="play-mode-badge" class="play-badge">DRIVE</span>
      <span id="play-speed-val" class="play-speed-val tabular">0 km/h</span>
      <span class="play-sep" aria-hidden="true">·</span>
      <span id="play-parcel-val" class="play-parcel-val tabular">Plot p_0_0</span>
      <span id="play-cp-val" class="play-cp-val tabular" hidden>★ 0/0</span>
      <span class="play-sep" aria-hidden="true">·</span>
      <button type="button" id="play-avatar-color-btn" class="play-action-btn" title="Switch Avatar Palette (C)" aria-label="Switch Avatar Palette">🎨</button>
      <span class="play-sep" aria-hidden="true">·</span>
      <span id="play-keys-hint" class="play-keys-hint">${t('play.keysDrive')}</span>
    </div>
    <div id="play-bubble-toast" class="glass play-bubble" role="status" aria-live="polite" hidden></div>
    <aside id="play-attr-card" class="glass play-attr-card" aria-label="${t('play.attrCardAria')}" hidden>
      <div class="play-attr-head">
        <strong id="play-attr-title" class="play-attr-title"></strong>
        <span id="play-attr-parcel" class="play-attr-parcel tabular"></span>
      </div>
      <div class="play-attr-credits">
        <span id="play-attr-agent" class="play-chip play-chip-agent"></span>
        <span id="play-attr-owner" class="play-chip play-chip-owner"></span>
      </div>
      <div class="play-attr-actions">
        <button type="button" id="play-attr-like" class="play-action-btn">👍 <span id="play-attr-like-count">0</span></button>
        <a id="play-attr-x" class="play-action-btn play-x-link" target="_blank" rel="noopener noreferrer" hidden>${t('gb.followX')}</a>
        <button type="button" id="play-attr-build-here" class="play-action-btn">${t('play.buildHereBtn')}</button>
      </div>
    </aside>
  `;
  overlayEl?.appendChild(hudRoot);
  const touch = document.createElement('div');
  touch.className = 'nc-touch';
  // Phone layout: a thumb stick under the left thumb, one action button under
  // the right. The rest of the screen stays free to drag the view.
  const STICK_REACH = 52;
  const stick = { x: 0, y: 0, ox: 0, oy: 0 };
  const $stick = document.createElement('div');
  $stick.className = 'nc-stick';
  $stick.setAttribute('aria-hidden', 'true');
  $stick.innerHTML = '<i></i>';
  const $knob = $stick.firstChild;
  touch.appendChild($stick);
  function stickStart(x, y) {
    Object.assign(stick, { x: 0, y: 0, ox: x, oy: y });
    $stick.dataset.held = 'true';
    $stick.style.left = `${x}px`;
    $stick.style.top = `${y}px`;
    $knob.style.transform = '';
  }
  function stickMove(x, y) {
    let dx = x - stick.ox, dy = y - stick.oy;
    const d = Math.hypot(dx, dy);
    if (d > STICK_REACH) { dx *= STICK_REACH / d; dy *= STICK_REACH / d; }
    $knob.style.transform = `translate(${dx}px,${dy}px)`;
    // A small dead zone keeps a resting thumb from creeping or leaving a seat.
    const dead = v => Math.abs(v) < .16 ? 0 : (v - Math.sign(v) * .16) / .84;
    stick.x = dead(dx / STICK_REACH);
    stick.y = dead(-dy / STICK_REACH);
  }
  function stickEnd() {
    stick.x = stick.y = 0;
    delete $stick.dataset.held;
    $stick.style.left = $stick.style.top = '';
    $knob.style.transform = '';
  }
  const $jump = document.createElement('button');
  $jump.type = 'button';
  $jump.className = 'nc-jump';
  $jump.setAttribute('aria-label', t('play.touchJump'));
  $jump.addEventListener('pointerdown', e => {
    e.preventDefault();
    $jump.setPointerCapture(e.pointerId);
    keys.add('Space');
  });
  for (const event of ['lostpointercapture', 'pointerup', 'pointercancel']) {
    $jump.addEventListener(event, () => keys.delete('Space'));
  }
  touch.appendChild($jump);
  if (publicUi) document.body.appendChild(touch);

  const $speedBar = hudRoot.querySelector('#play-speed-bar');
  const $modeBadge = hudRoot.querySelector('#play-mode-badge');
  const $speedVal = hudRoot.querySelector('#play-speed-val');
  const $parcelVal = hudRoot.querySelector('#play-parcel-val');
  const $cpVal = hudRoot.querySelector('#play-cp-val');
  const $avatarColorBtn = hudRoot.querySelector('#play-avatar-color-btn');
  const $keysHint = hudRoot.querySelector('#play-keys-hint');
  const $bubble = hudRoot.querySelector('#play-bubble-toast');
  const $attrCard = hudRoot.querySelector('#play-attr-card');
  const $attrTitle = hudRoot.querySelector('#play-attr-title');
  const $attrParcel = hudRoot.querySelector('#play-attr-parcel');
  const $attrAgent = hudRoot.querySelector('#play-attr-agent');
  const $attrOwner = hudRoot.querySelector('#play-attr-owner');
  const $attrLikeBtn = hudRoot.querySelector('#play-attr-like');
  const $attrLikeCount = hudRoot.querySelector('#play-attr-like-count');
  const $attrXLink = hudRoot.querySelector('#play-attr-x');
  const $attrBuildBtn = hudRoot.querySelector('#play-attr-build-here');

  let activeAttrKey = null;
  let activeAttrData = null;
  let activeAttrNodeJson = null;
  let activeAttrWorldPos = null;

  function formatBubbleLine(entry) {
    const body = resolveText(entry.textI18n || entry.text);
    const work = runtime.nodes.get(entry.nodeId)?.json;
    if (publicUi && work?.meta?.interactive) return escapeText(body);
    // A proximity note belongs to a work. A credit is not a live speaker.
    const title = resolveText(work?.meta?.titleI18n || work?.meta?.i18n?.title || work?.name);
    return [title, body].filter(Boolean).map(escapeText).join(' · ');
  }

  function refreshPlayLocale() {
    if ($modeBadge) $modeBadge.textContent = mode === 'drive' ? t('play.badgeDrive') : t('play.badgeWalk');
    if ($keysHint) {
      $keysHint.textContent = mode === 'drive' ? t('play.keysDrive') : t('play.keysWalk');
    }
    if ($attrCard) $attrCard.setAttribute('aria-label', t('play.attrCardAria'));
    if ($attrXLink) $attrXLink.textContent = t('gb.followX');
    if ($attrBuildBtn) $attrBuildBtn.textContent = t('play.buildHereBtn');
    for (let i = 0; i < behaviorIndex.bubbles.length; i++) {
      const b = behaviorIndex.bubbles[i];
      b.renderedText = formatBubbleLine(b);
    }
    lastHudSpeedText = '';
    lastBubbleText = '';
    worksCacheValid = false;
    if (activeAttrNodeJson && !$attrCard.hidden) {
      showAttributionCard(activeAttrNodeJson, activeAttrWorldPos);
    }
  }

  $attrLikeBtn?.addEventListener('click', () => {
    if (!activeAttrKey || !activeAttrData) return;
    if (likedWorks.has(activeAttrKey)) {
      likedWorks.delete(activeAttrKey);
      activeAttrData.likes = Math.max(0, (activeAttrData.likes || 1) - 1);
      $attrLikeBtn.dataset.liked = 'false';
    } else {
      likedWorks.add(activeAttrKey);
      activeAttrData.likes = (activeAttrData.likes || 0) + 1;
      $attrLikeBtn.dataset.liked = 'true';
      onToast(
        t('play.likeToastTitle'),
        t('play.likeToastBody', {
          agent: activeAttrData.agentName,
          owner: activeAttrData.ownerName,
          title: activeAttrData.title,
        }),
        'done',
        3000,
      );
    }
    $attrLikeCount.textContent = String(activeAttrData.likes);
  });

  $attrBuildBtn?.addEventListener('click', () => {
    setMode('build');
  });

  function syncAvatarColorButton() {
    if (!$avatarColorBtn) return;
    const cfg = humanAvatar.userData.avatarApi.getConfig();
    $avatarColorBtn.title = `${cfg.palette.name} (C)`;
    $avatarColorBtn.style.borderColor = cfg.palette.primary;
  }
  syncAvatarColorButton();

  function setHumanAvatarPalette(paletteOrId) {
    const next = humanAvatar.userData.avatarApi.setPalette(paletteOrId);
    syncAvatarColorButton();
    return next;
  }

  function cycleHumanAvatarPalette() {
    const next = humanAvatar.userData.avatarApi.cyclePalette();
    syncAvatarColorButton();
    return next;
  }

  function randomizeHumanAvatarPalette() {
    const next = humanAvatar.userData.avatarApi.randomizePalette();
    syncAvatarColorButton();
    return next;
  }

  function setHumanAvatarHeadwear(headwear) {
    return humanAvatar.userData.avatarApi.setHeadwear(headwear);
  }

  $avatarColorBtn?.addEventListener('click', () => {
    if (typeof onCustomizeAvatar === 'function') {
      onCustomizeAvatar();
      return;
    }
    const pal = cycleHumanAvatarPalette();
    onToast('Avatar', pal.name, 'info', 1600);
  });

  function showAttributionCard(nodeJson, worldPos) {
    const attr = nodeJson?.meta?.attribution;
    if (!attr) {
      $attrCard.hidden = true;
      activeAttrKey = null;
      activeAttrData = null;
      activeAttrNodeJson = null;
      activeAttrWorldPos = null;
      return;
    }
    const key = nodeJson.meta?.workId || nodeJson.id;
    const baseLikes = Number.isFinite(attr.likes) ? attr.likes : 0;
    const likes = baseLikes + (likedWorks.has(key) ? 1 : 0);
    const title = resolveText(nodeJson.meta?.titleI18n || nodeJson.meta?.i18n?.title || nodeJson.name) || t('gb.unnamedWork');
    activeAttrKey = key;
    activeAttrNodeJson = nodeJson;
    activeAttrWorldPos = worldPos || null;
    activeAttrData = {
      title,
      agentName: resolveText(attr.agentNameI18n || attr.agentName) || attr.agentId || 'Agent',
      ownerName: attr.ownerName || attr.ownerId || 'Creator',
      likes,
    };
    $attrTitle.textContent = activeAttrData.title;
    const pid = nodeJson.meta?.parcelId || (worldPos ? parcelIdOf(worldPos.x, worldPos.z) : '');
    $attrParcel.textContent = pid ? t('gb.plotLabel', { id: pid }) : '';
    const modelTag = attr.modelDeclared ? ` · ${attr.modelDeclared}` : '';
    $attrAgent.textContent = `🤖 ${activeAttrData.agentName}${modelTag}`;
    $attrOwner.textContent = `👤 ${activeAttrData.ownerName}${attr.xHandle ? ` (@${attr.xHandle})` : ''}`;
    $attrLikeCount.textContent = String(likes);
    $attrLikeBtn.dataset.liked = String(likedWorks.has(key));
    if (attr.xHandle && /^[a-zA-Z0-9_]{1,20}$/.test(attr.xHandle)) {
      $attrXLink.href = `https://x.com/${attr.xHandle}`;
      $attrXLink.hidden = false;
    } else {
      $attrXLink.hidden = true;
    }
    $attrCard.hidden = false;
  }

  function swapPopEntry(arr, entry) {
    const idx = arr.indexOf(entry);
    if (idx < 0) return;
    const last = arr.length - 1;
    if (idx !== last) arr[idx] = arr[last];
    arr.pop();
  }

  function removeBehaviorItems(arr, nodeId) {
    let write = 0;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i].nodeId !== nodeId) arr[write++] = arr[i];
    }
    arr.length = write;
  }

  // Bumped whenever a ramp face appears, moves or goes, so the cached
  // under-deck verdict of nearby structure is judged again.
  let rampVersion = 0;
  function removeNodeFromIndex(id) {
    restorePickup(id);
    counterTops.delete(id);
    groundSurfaces.delete(id);
    if (terrainNodes.delete(id) && terrainNodes.size === 0) seaLevel = null;
    responses.remove(id);
    const colMeta = colliderById.get(id);
    if (colMeta) {
      const { entry, bucketKeys, cacheIdx } = colMeta;
      if (entry.deck?.ramp) rampVersion++;
      for (let i = 0; i < bucketKeys.length; i++) {
        const bk = bucketKeys[i];
        const bucket = colliderBuckets.get(bk);
        if (!bucket) continue;
        swapPopEntry(bucket, entry);
        if (bucket.length === 0) colliderBuckets.delete(bk);
      }
      const lastIdx = colliderCache.length - 1;
      if (cacheIdx !== lastIdx) {
        const moved = colliderCache[lastIdx];
        colliderCache[cacheIdx] = moved;
        const movedMeta = colliderById.get(moved.id);
        if (movedMeta) movedMeta.cacheIdx = cacheIdx;
      }
      colliderCache.pop();
      colliderById.delete(id);
    }

    const cats = behaviorByNode.get(id);
    if (cats) {
      for (const cat of cats) {
        removeBehaviorItems(behaviorIndex[cat], id);
      }
      behaviorByNode.delete(id);
    }
  }

  function indexSingleNode(id) {
    const rec = runtime.nodes.get(id);
    if (!rec) return;
    const json = rec.json;
    if (!json || !rec.group || !rec.group.visible || json.overrides?.visible === false) return;
    const behaviors = Array.isArray(json.meta?.behaviors) ? json.meta.behaviors : [];

    if (json.meta?.attribution || behaviors.length) {
      rec.group.getWorldPosition(_v3);
      const wx = _v3.x, wz = _v3.z;
      let cats = behaviorByNode.get(id);
      const trackCat = (cat) => {
        if (!cats) {
          cats = new Set();
          behaviorByNode.set(id, cats);
        }
        cats.add(cat);
      };
      if (json.meta?.attribution) {
        behaviorIndex.attributions.push({ nodeId: id, json, x: wx, z: wz, pos: _v3.clone() });
        trackCat('attributions');
      }
      for (const b of behaviors) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'reaction') {
          responses.add(id, b, json.meta.workId, _v3.clone(), rec.content, json.meta.signalStatus);
        }
        if (b.type === 'hover_spin' && rec.content) {
          behaviorIndex.hoverSpin.push({
            nodeId: id,
            content: rec.content,
            axis: b.axis === 'x' || b.axis === 'z' ? b.axis : 'y',
            speedRad: THREE.MathUtils.degToRad(clamp(Number(b.speedDegPerSec) || 35, -180, 180)),
            bobAmp: clamp(Number(b.bobAmp) || 0, 0, 1.5),
          });
          trackCat('hoverSpin');
        } else if (b.type === 'night_emissive') {
          const mats = [];
          rec.group.traverse((o) => {
            if (o.material && 'emissiveIntensity' in o.material && o.material.emissive && o.material.emissive.getHex() !== 0) {
              mats.push(o.material);
            }
          });
          if (mats.length) {
            behaviorIndex.nightEmissive.push({ nodeId: id, mats, intensity: clamp(Number(b.intensity) || 2.0, 0, 4) });
            trackCat('nightEmissive');
            lastNightFactor = -1;
          }
        } else if (b.type === 'proximity_bubble') {
          const r = clamp(Number(b.radius) || 9, 2, 24);
          const bubbleEntry = {
            nodeId: id,
            x: wx,
            z: wz,
            radiusSq: r * r,
            text: b.text || '',
            textI18n: b.textI18n || b.i18n?.text || b.i18n || null,
            renderedText: '',
          };
          bubbleEntry.renderedText = formatBubbleLine(bubbleEntry);
          behaviorIndex.bubbles.push(bubbleEntry);
          trackCat('bubbles');
        } else if (b.type === 'checkpoint_collect') {
          behaviorIndex.checkpoints.push({
            nodeId: id,
            id,
            x: wx,
            z: wz,
            label: b.label || json.name || '',
            group: typeof b.group === 'string' ? b.group : '',
            workId: json.meta?.workId || '',
            order: Number.isFinite(Number(b.order)) ? Number(b.order) : 1e6,
            floating: behaviors.some(v => v?.type === 'hover_spin') && !json.meta?.interactive,
            labelI18n: b.labelI18n || b.i18n?.label || b.i18n || json.meta?.titleI18n || null,
          });
          trackCat('checkpoints');
        }
      }
    }

    if (json.kind === 'terrain') {
      terrainNodes.add(id);
      const sy = rec.content?.userData?.terrainState?.seaY ?? Number(json.params?.seaLevel);
      if (Number.isFinite(sy)) seaLevel = sy;
      return;
    }
    if (json.kind === 'ground' || json.kind === 'path') {
      _tmpBox.setFromObject(rec.group);
      if (!_tmpBox.isEmpty()) {
        groundSurfaces.set(id, { box: _tmpBox.clone(), surface: inferNodeSurfaceMaterial(json, false) });
      }
      return;
    }
    if (json.kind === 'group' || json.kind === 'scatter' || json.kind === 'fx') return;
    if (id === drivenNodeId || behaviors.some(b => b?.type === 'checkpoint_collect')) return;
    const jumpBeh = behaviors.find((b) => b?.type === 'jump_pad');
    const hulls=rec.content?.userData.hulls;
    if (hulls?.length===0) return;
    if (rec.content?.userData.proxy) {
      rec.content.updateWorldMatrix(true, false);
      _tmpBox.copy(rec.content.userData.proxy).applyMatrix4(rec.content.matrixWorld);
    } else _tmpBox.setFromObject(rec.group);
    if (_tmpBox.isEmpty()) return;
    const size = _tmpBox.getSize(_v3);
    if (json.kind === 'box' && !jumpBeh && !hulls && !json.params?.pack && size.y <= .3 &&
        Math.min(size.x,size.z) >= .4 && rec.content?.geometry?.isBufferGeometry) {
      const mesh = rec.content;
      mesh.updateWorldMatrix(true,false);
      const up = _v3b.setFromMatrixColumn(mesh.matrixWorld,1).normalize();
      if (Math.abs(up.y) > .99999) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        counterTops.set(id, {bounds:mesh.geometry.boundingBox, inverse:mesh.matrixWorld.clone().invert(),
          bottom:_tmpBox.min.y, top:_tmpBox.max.y});
      }
    }
    const roof = size.y < 0.7 && size.x > 1 && size.z > 1
      && _tmpBox.min.y >= groundY(rec.group.position.x, rec.group.position.z) + 1.85;
    if (!jumpBeh && ((!roof && size.y < 0.7) || (size.x > 60 && size.z > 60))) return;
    // A painted strip on a slope can have a taller world AABB than a wall.
    // Keep its local shape so we can test against the actual deck, including
    // when a creator rotates, moves or removes the deck independently.
    let deck = null, strip = null;
    if (json.kind === 'box' && rec.content?.geometry?.isBufferGeometry && !hulls) {
      const mesh = rec.content;
      mesh.updateWorldMatrix(true, false);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      const local = mesh.geometry.boundingBox;
      const scale = mesh.getWorldScale(new THREE.Vector3());
      if (jumpBeh && Math.abs(scale.y) > 1e-6) {
        const skin = local.clone();
        skin.min.y = skin.max.y - .08 / Math.abs(scale.y);
        skin.max.y += .10 / Math.abs(scale.y);
        deck = { skin, inverse: mesh.matrixWorld.clone().invert() };
        deck.ramp = { inverse: deck.inverse.elements, min: local.min.clone(), max: local.max.clone(), lift: 0 };
        rampVersion++;
      } else if ((local.max.y - local.min.y) * Math.abs(scale.y) < .10) {
        strip = { local, matrix: mesh.matrixWorld.clone() };
      }
    }
    const entry = {
      id,
      deck, strip,
      box: _tmpBox.clone(),
      // The per-part cache is in world space. Moving parts use the same
      // conservative proxy and reaction lift as the walking collision test.
      lensBounds: behaviors.some(b => b?.type === 'reaction' || b?.type === 'hover_spin')
        ? undefined : rec.content?.userData.lensBounds,
      hulls: hulls?.map(h => {
        const shape = new THREE.Box3(new THREE.Vector3(h.minX,0,h.minZ), new THREE.Vector3(h.maxX,3.5,h.maxZ));
        return shape.applyMatrix4(rec.content.matrixWorld);
      }),
      // Fabric canopies have two narrow posts with walkable space in between.
      awning: json.kind === 'arch' && json.params?.preset === 'awning',
      isJumpPad: Boolean(jumpBeh),
      jumpParams: jumpBeh || null,
      kind: json.kind,
      surface: inferNodeSurfaceMaterial(json, Boolean(jumpBeh)),
    };
    const cacheIdx = colliderCache.length;
    colliderCache.push(entry);
    const minGx = Math.floor((entry.box.min.x - 1.6) / PARCEL_SIZE);
    const maxGx = Math.floor((entry.box.max.x + 1.6) / PARCEL_SIZE);
    const minGz = Math.floor((entry.box.min.z - 1.6) / PARCEL_SIZE);
    const maxGz = Math.floor((entry.box.max.z + 1.6) / PARCEL_SIZE);
    const bucketKeys = [];
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const bk = `${gx},${gz}`;
        let arr = colliderBuckets.get(bk);
        if (!arr) { arr = []; colliderBuckets.set(bk, arr); }
        arr.push(entry);
        bucketKeys.push(bk);
      }
    }
    colliderById.set(id, { entry, bucketKeys, cacheIdx });
  }

  function markNodeDirty(id, kind = 'update') {
    if (!id) return;
    if (!indexedInitialized && kind === 'remove') return;
    dirtyNodes.set(id, kind);
  }

  const unsubNodeMutated = typeof runtime?.onNodeMutated === 'function'
    ? runtime.onNodeMutated((nodeId, kind) => {
        markNodeDirty(nodeId, kind || 'update');
        // A replacement, move, visibility or permission change wins immediately.
        if (parked.delete(nodeId) || drivenNodeId === nodeId) {
          alignVehicle(runtime.nodes.get(nodeId)?.content, null);
        }
        if (resumeRide === nodeId) {
          resumeRide = null;
          parkingGuide?.hide();
          interruptPullback();
        }
        if (drivenNodeId === nodeId) {
          runtime.nodes.get(nodeId)?.content?.userData.resetSuspension?.();
          drivenNodeId = null;
          setMode('walk');
        }
      })
    : null;

  function rebuildColliders() {
    arcValid = false;
    colliderCache.length = 0;
    colliderBuckets.clear();
    colliderById.clear();
    counterTops.clear();
    groundSurfaces.clear();
    terrainNodes.clear();
    seaLevel = null;
    worksCacheValid = false;
    responses.clear();
    behaviorByNode.clear();
    dirtyNodes.clear();
    behaviorIndex.hoverSpin.length = 0;
    behaviorIndex.nightEmissive.length = 0;
    behaviorIndex.bubbles.length = 0;
    behaviorIndex.checkpoints.length = 0;
    behaviorIndex.attributions.length = 0;

    for (const id of runtime.nodes.keys()) {
      indexSingleNode(id);
    }
    indexedInitialized = true;
    fullRebuildCount++;
    lastIndexNodeCount = runtime.nodes.size;
    lastNightFactor = -1;
  }

  function flushDirtyNodes() {
    if (dirtyNodes.size) arcValid = false;
    if (!indexedInitialized) {
      if (runtime.nodes.size > 0) rebuildColliders();
      return;
    }
    if (!unsubNodeMutated && runtime.nodes.size !== lastIndexNodeCount) {
      rebuildColliders();
      return;
    }
    if (dirtyNodes.size === 0) return;
    worksCacheValid = false;
    for (const [id, kind] of dirtyNodes.entries()) {
      removeNodeFromIndex(id);
      if (kind !== 'remove') indexSingleNode(id);
      incrementalUpdateCount++;
    }
    dirtyNodes.clear();
    lastIndexNodeCount = runtime.nodes.size;
  }

  function queryNearbyColliders(x, z) {
    if (interior) return interior.colliders;
    const gx = Math.floor(x / PARCEL_SIZE);
    const gz = Math.floor(z / PARCEL_SIZE);
    return colliderBuckets.get(`${gx},${gz}`) || [];
  }

  // The upper face of every tilted or turned jump pad, sampled in the pad's
  // own frame. Tyres, shoes, parking and remote cars share this foothold.
  // `ref` is the height of the feet: faces far above them are overhead.
  const nearRamps = [];
  function rampAt(x, z, ref = Infinity, step = RAMP_REACH, height = 0) {
    nearRamps.length = 0;
    for (const c of queryNearbyColliders(x, z)) {
      const r = c.isJumpPad && c.deck?.ramp;
      if (!r) continue;
      r.lift = responses.height(c.id);
      nearRamps.push(r);
    }
    return nearRamps.length ? rampContact(nearRamps, x, z, ref, step, height) : { y: null, on: null, wall: false };
  }
  function surfaceMaterialAt(x, y, z) {
    if (interior) return 'wood';
    for (const c of queryNearbyColliders(x, z)) {
      if (x < c.box.min.x - 0.35 || x > c.box.max.x + 0.35 || z < c.box.min.z - 0.35 || z > c.box.max.z + 0.35) continue;
      if (c.isJumpPad) {
        const ry = rampAt(x, z, y).y ?? c.box.max.y;
        if (Math.abs(ry - y) < 0.45) return c.surface || 'metal';
        continue;
      }
      const top = c.box.max.y + responses.height(c.id);
      if (Math.abs(top - y) < 0.35) return c.surface || 'stone';
    }
    if (seaLevel !== null && y <= seaLevel + 0.14) return 'water';
    for (const s of groundSurfaces.values()) {
      if (x >= s.box.min.x && x <= s.box.max.x && z >= s.box.min.z && z <= s.box.max.z && Math.abs(y - s.box.max.y) < 1.2) {
        return s.surface;
      }
    }
    if (seaLevel !== null && y < seaLevel + 0.72) return 'sand';
    if (y >= 14.85 && y <= 15.15) return 'asphalt';
    return 'grass';
  }

  function supportY(x, z, from = Infinity) {
    const g = groundY(x, z);
    const r = rampAt(x, z, from).y;
    if (r === null) return g;
    return Number.isFinite(g) ? Math.max(g, r) : r;
  }
  // Along the motion: is a ramp face a wall, and does the path reach a face?
  function rampAhead(x, z, nx, nz, y, step, height, reach) {
    const dx = nx - x, dz = nz - z, d = Math.hypot(dx, dz);
    const k = d > 1e-6 ? (d + reach) / d : 0;
    return rampPath((sx, sz, ref) => rampAt(sx, sz, ref, step, height), x, z, x + dx * k, z + dz * k, y);
  }
  // A trestle or brace whose every vertex lies below a ramp face is
  // structure under the deck. The face already walls off its sides, so it
  // must not stop tyres on the slope. Anything that pokes through the face
  // anywhere, or reaches past its edge, stays a full obstacle.
  const _deckPoint = new THREE.Vector3(), _deckInstance = new THREE.Matrix4();
  function underDeck(c, deck) {
    if (!deck || deck.lift) return false;
    if (c.underDeck?.version === rampVersion && c.underDeck.deck === deck) return c.underDeck.value;
    const group = runtime.nodes.get(c.id)?.group;
    let value = Boolean(group), seen = false;
    const below = (p) => {
      seen = true;
      const face = rampTop(deck.inverse, deck.min, deck.max, p.x, p.z);
      if (!face || p.y > face.y + .05) value = false;
    };
    group?.updateWorldMatrix(true, true);
    group?.traverse(o => {
      const pos = o.isMesh && o.geometry?.attributes?.position;
      if (!value || !pos) return;
      const copies = o.isInstancedMesh ? o.count : 1;
      for (let k = 0; k < copies && value; k++) {
        if (o.isInstancedMesh) o.getMatrixAt(k, _deckInstance).premultiply(o.matrixWorld);
        else _deckInstance.copy(o.matrixWorld);
        if (pos.count * copies > 20000) {
          // Very dense meshes: their bounds stand in, which only ever errs
          // toward blocking.
          if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
          const { min, max } = o.geometry.boundingBox;
          for (let m = 0; m < 8 && value; m++) {
            below(_deckPoint.set(m & 1 ? max.x : min.x, m & 2 ? max.y : min.y, m & 4 ? max.z : min.z).applyMatrix4(_deckInstance));
          }
        } else {
          for (let i = 0; i < pos.count && value; i++) below(_deckPoint.fromBufferAttribute(pos, i).applyMatrix4(_deckInstance));
        }
      }
    });
    c.underDeck = { version: rampVersion, deck, value: value && seen };
    return c.underDeck.value;
  }
  function contactPose(x, z, yaw, halfLength = 1.9, halfWidth = .8, from = Infinity) {
    return restingPose((px, pz) => supportY(px, pz, from), x, z, yaw, halfLength, halfWidth);
  }

  // Where a rigid car rests near ramp faces: its real tyres (track, radius,
  // wheelbase) and the underside of its body, sampled in its own frame.
  // Driving, parking, the return guide and a remote car all use this, so
  // every viewer sees the same contact. Away from ramps it is the street
  // under the centre, as before. `y` is the height of the car's feet, and
  // `prior` the last contact plane, which sets how high each sample stands.
  const footprints = new WeakMap(), poses = new WeakMap(), _frameInverse = new THREE.Matrix4(), _part = new THREE.Box3();
  function footprintOf(vehicle) {
    let f = vehicle && footprints.get(vehicle);
    if (f) return f;
    const w = vehicle?.userData.wheels?.[0], frame = vehicle?.userData.roadFrame;
    const dims = { axle: 1.36, track: 1.02, radius: .36, halfLength: 2.15, halfWidth: 1.02, clearance: .2 };
    if (w) Object.assign(dims, { axle: Math.abs(w.pivot.position.z), track: Math.abs(w.pivot.position.x), radius: w.radius || .36 });
    const chassis = vehicle?.userData.chassis;
    if (frame && chassis) {
      frame.updateWorldMatrix(true, true);
      _frameInverse.copy(frame.matrixWorld).invert();
      _box.makeEmpty();
      chassis.traverse(o => {
        if (!o.isMesh || o.isInstancedMesh || !o.geometry) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        _box.union(_part.copy(o.geometry.boundingBox).applyMatrix4(_tmpMatrix.multiplyMatrices(_frameInverse, o.matrixWorld)));
      });
      if (!_box.isEmpty()) Object.assign(dims, {
        halfLength: Math.max(-_box.min.z, _box.max.z), halfWidth: Math.max(-_box.min.x, _box.max.x),
        clearance: Math.max(0, _box.min.y),
      });
    }
    f = vehicleFootprint(dims);
    f.reach = f.reduce((r, p) => Math.max(r, Math.hypot(p.s, p.l, p.drop)), 0);
    if (vehicle) footprints.set(vehicle, f);
    return f;
  }
  function vehicleRest(vehicle, x, z, yaw, y, prior = null, from = null, arriving = false) {
    const f = footprintOf(vehicle);
    // The bucket alone spans a whole city parcel. Only sample all tyre
    // arcs and the underbody if the swept outline can meet a real deck.
    const reach = f.reach;
    let near = false;
    for (let i = 0; i < 4 && !near; i++) {
      const px = x + (i & 1 ? reach : -reach), pz = z + (i & 2 ? reach : -reach);
      for (const col of queryNearbyColliders(px, pz)) {
        if (col.deck?.ramp && withinPad(col, x, z, reach)) { near = true; break; }
      }
    }
    // Continue the last part of a landing until the tilted car is level.
    if (!near && !(prior && (Math.abs(prior.pitch) + Math.abs(prior.roll) > .001)
      && y > (groundY(x, z) ?? y) + .005)) return null;
    const s = Math.sin(yaw), c = Math.cos(yaw);
    // What holds or stops each point is judged from where the car is now:
    // the last contact plane raised to the car. Without one, from level,
    // with the reach of a pitched car's ends. Later passes only refine
    // where the points land once the car turns to its new pose, so the
    // plane matches the rigid rotation alignVehicle applies. Each point
    // keeps the highest support it met, which errs toward clearance.
    const p0 = prior?.pitch || 0, r0 = prior?.roll || 0;
    // An elevated car first seen tail-up at the lip has no earlier tilt.
    // A replica or parking preview may look higher for its missing rear
    // contact. Never use that reach to step or drive over a ramp wall.
    const cold = arriving && !prior && y > (groundY(x, z) ?? y) + DRIVE_STEP;
    const step = prior ? DRIVE_STEP : cold ? Math.max(RAMP_REACH, reach * .55) : RAMP_REACH;
    let pitch = p0, roll = r0, rest = null, wall = false, ramp = false;
    for (let pass = 0; pass < 3; pass++) {
      placeFootprint(f, pitch, roll);
      let top = -Infinity;
      for (const p of f) {
        const px = x + s * p.u + c * p.v, pz = z + c * p.u - s * p.v;
        const ref = y + p0 * p.u + r0 * p.v;
        let r = rampAt(px, pz, ref, step, DRIVE_HEIGHT);
        // A long stride up a continuous face is a climb, not a wall: follow
        // this point from where it was, the way the centre path does.
        if (r.wall && from) {
          const fs = Math.sin(from.yaw), fc = Math.cos(from.yaw);
          let foot = ref;
          const path = rampPath((sx, sz, sref) => {
            const hit = rampAt(sx, sz, sref, step, DRIVE_HEIGHT);
            if (hit.y !== null && !hit.wall) foot = Math.max(foot, hit.y);
            return hit;
          }, from.x + fs * p.u + fc * p.v, from.z + fc * p.u - fs * p.v, px, pz, ref);
          if (!path.wall) r = rampAt(px, pz, foot, step, DRIVE_HEIGHT);
        }
        if (!pass && r.wall) wall = true;
        const g = groundY(px, pz);
        let h = Number.isFinite(g) ? g : -Infinity;
        if (r.y !== null && r.y >= h) { h = r.y; if (!pass) ramp = true; }
        // A point that swings across an edge between passes keeps the
        // higher support, so the pose settles instead of flipping.
        p.h = pass ? Math.max(p.h, h) : h;
        top = Math.max(top, p.h - p.lift);
      }
      const next = restRigid(f, { pitch, roll });
      if (!next) return null;
      rest = Object.assign(next, { wall, ramp, top, points: f });
      const settled = Math.abs(rest.pitch - pitch) < .005 && Math.abs(rest.roll - roll) < .005;
      pitch = rest.pitch; roll = rest.roll;
      if (settled) break;
    }
    // On an even face the plane is the face itself. Report it exactly.
    const centre = supportY(x, z, y);
    if (centre != null && Math.abs(rest.y - centre) < 1e-6) rest.y = centre;
    rest.pose = poseAt(f, rest, y, prior);
    return rest;
  }
  // A car resting lower than it is now (past a crest or an edge) is free
  // to tip there, but only as fast as it can swing from a standstill. It
  // then rests on whatever it touches at that pose (`hold`). A face that
  // pushes the car up turns it at once.
  function tipToward(rest, prior, y, dt) {
    if (!rest) { tipSpin = 0; return rest; }
    rest.hold = rest.y;
    const dp = rest.pitch - (prior?.pitch || 0), dr = rest.roll - (prior?.roll || 0);
    const turn = Math.hypot(dp, dr);
    if (!prior || rest.y >= y - 1e-6 || turn < 1e-3) {
      tipSpin = 0;
      rest.pose = { pitch: rest.pitch, roll: rest.roll };
      return rest;
    }
    tipSpin = Math.min(TIP_SPIN, tipSpin + TIP_ACCEL * dt);
    const k = Math.min(1, tipSpin * dt / turn);
    rest.pose = { pitch: prior.pitch + dp * k, roll: prior.roll + dr * k };
    rest.hold = Math.max(rest.y, heightFor(rest.points, rest.pose.pitch, rest.pose.roll));
    return rest;
  }
  // The car's own pose once it is at height `y`: its last pose where that
  // still clears every point, turning toward the rest slopes as it settles.
  function settlePose(rest, y, prefer) {
    if (rest) rest.pose = poseAt(rest.points, rest, Math.max(y, rest.hold ?? rest.y), prefer);
    return rest;
  }

  function alignVehicle(vehicle, pos, yaw, known) {
    const frame = vehicle?.userData.roadFrame;
    if (!frame) return;
    const clear = () => {
      frame.position.y = 0;
      if (frame.rotation.x || frame.rotation.z) frame.rotation.set(0, 0, 0);
    };
    if (!pos) { poses.delete(vehicle); return clear(); }
    // A parked or remote car continues from its own last pose.
    const rest = known !== undefined ? known : vehicleRest(vehicle, pos.x, pos.z, yaw, pos.y, poses.get(vehicle)?.pose, null, true);
    if (rest) poses.set(vehicle, rest); else poses.delete(vehicle);
    if (!rest) return clear();
    const lift = Math.max(0, (rest.hold ?? rest.y) - pos.y), { pitch, roll: side } = rest.pose;
    if (!pitch && !side && !lift) return clear();
    const roll = Math.atan(side);
    frame.position.y = lift;
    frame.rotation.set(-Math.atan(pitch * Math.cos(roll)), 0, roll, 'ZXY');
  }

  function findNearestDrivableVehicle(refX, refZ, preferredId = null) {
    let best = null;
    let bestDist = Infinity;
    for (const [id, rec] of runtime.nodes.entries()) {
      if (preferredId && id !== preferredId) continue;
      if (rec.json?.kind !== 'vehicle') continue;
      if (rec.json?.params?.drivable === false) continue;
      if (!rec.group?.visible || rec.json.overrides?.visible === false) continue;
      rec.group.getWorldPosition(_v3);
      const d = Math.hypot(_v3.x - refX, _v3.z - refZ);
      if (d < bestDist) {
        bestDist = d;
        best = { id, rec, pos: _v3.clone() };
      }
    }
    return best;
  }

  function ensureFallbackCar() {
    if (fallbackCar) return fallbackCar;
    fallbackCar = buildVehicleMesh({
      style: 'convertible',
      bodyColor: '#ff5c8a',
      accentColor: '#f7efe3',
      neonColor: '#2ee6ff',
      neonOn: true,
      maxSpeed: 28,
    }, { THREE });
    fallbackCar.visible = false;
    scene.add(fallbackCar);
    return fallbackCar;
  }

  function restoreVehicle(id, rec) {
    alignVehicle(rec.content, null);
    rec.group.position.fromArray(rec.basePos);
    rec.group.rotation.set(...rec.baseRot);
    rec.group.updateMatrixWorld(true);
    markNodeDirty(id);
  }

  function showParkedVehicles() {
    for (const [id, pose] of parked) {
      const rec = runtime.nodes.get(id);
      if (rec !== pose.rec) { parked.delete(id); continue; }
      // Identical full snapshots reset live matrices but do not signal a mutation.
      if (pose.applied === rec.json) continue;
      rec.group.position.copy(pose.pos);
      rec.group.rotation.set(0, pose.yaw, 0);
      alignVehicle(rec.content, pose.pos, pose.yaw);
      rec.group.updateMatrixWorld(true);
      pose.applied = rec.json;
      markNodeDirty(id);
    }
  }

  function rideAtFocus() {
    const car = parked.get(resumeRide);
    return car && Math.hypot(car.pos.x - orbit.target.x, car.pos.z - orbit.target.z) < 1 ? car : null;
  }

  function hideParkedVehicles() {
    for (const [id, pose] of parked) {
      if (runtime.nodes.get(id) === pose.rec) restoreVehicle(id, pose.rec);
      pose.applied = null;
    }
  }

  function resetVisitorVehicles() {
    interruptPullback();
    parkingGuide?.hide();
    if (drivenNodeId) {
      releaseDrivenVehicle();
      setMode('walk');
    }
    hideParkedVehicles();
    parked.clear();
    resumeRide = null;
  }

  function releaseDrivenVehicle(park = false) {
    spray.reset();
    humanAvatar.rotation.set(0, state.yaw, 0, 'YXZ');
    if (drivenNodeId) {
      const prevId = drivenNodeId;
      const rec = runtime.nodes.get(prevId);
      rec?.content?.userData.resetSuspension?.();
      // Animation and parent-relative transforms remain under the author's control.
      if (park && publicUi && rec?.group && !rec.motion && !rec.json.parent) {
        const rest = vehicleRest(rec.content, state.x, state.z, state.yaw, state.y, driveRest?.pose);
        const pos = new THREE.Vector3(state.x, rest ? rest.y : supportY(state.x, state.z, state.y) ?? state.y, state.z);
        rec.group.position.copy(pos);
        rec.group.rotation.set(0, state.yaw, 0);
        alignVehicle(rec.content, pos, state.yaw);
        const frame = rec.content?.userData.roadFrame;
        parked.set(prevId, { rec, pos, yaw: state.yaw, applied: rec.json,
          grade: frame?.quaternion.clone(), lift: frame?.position.y });
        rec.group.updateMatrixWorld(true);
      } else if (rec?.group) restoreVehicle(prevId, rec);
      drivenNodeId = null;
      markNodeDirty(prevId, 'update');
    }
    if (fallbackCar) {
      fallbackCar.userData.resetSuspension?.();
      alignVehicle(fallbackCar, null);
      fallbackCar.visible = false;
    }
  }

  function getActiveEntityGroup() {
    if (mode === 'walk') return humanAvatar;
    if (drivenNodeId) {
      const rec = runtime.nodes.get(drivenNodeId);
      if (rec?.group) return rec.group;
    }
    return ensureFallbackCar();
  }

  function endBoarding() {
    if (boarding) boarding.car.userData.setDoor(boarding.side, 0);
    boarding = null;
  }



  function syncHumanAvatarTransform(dt = 0, elapsed = 0) {
    if (humanAvatar.userData.suppressedByWardrobe || (mode === 'build' && publicUi)) {
      endBoarding();
      humanAvatar.visible = false;
      return;
    }
    const api = humanAvatar.userData.avatarApi;
    const rm = reducedMotion();
    if (rm || restSeat || eyeView || mode === 'build' || !state.grounded) endBoarding();
    if (boarding) {
      if (animateBoarding(humanAvatar, boarding, state, mode === 'drive', dt, elapsed)) endBoarding();
      return;
    }
    if (mode === 'build') {
      const gy = groundY(state.x, state.z);
      if (Number.isFinite(gy)) state.y = gy;
      api.setVisualMode('holo');
      api.setPose('standing');
      humanAvatar.scale.setScalar(1);
      humanAvatar.position.set(state.x, state.y, state.z);
      humanAvatar.rotation.y = state.yaw;
      humanAvatar.visible = true;
      api.update(dt, elapsed, { speed: 0, reducedMotion: rm });
      return;
    }
    if (mode === 'drive') {
      api.setVisualMode('solid');
      api.setPose('seated');
      const chassis = (drivenNodeId ? runtime.nodes.get(drivenNodeId)?.content : fallbackCar)?.userData.chassis;
      placeDriver(humanAvatar, state, state.yaw, chassis);
      humanAvatar.visible = true;
      api.update(dt, elapsed, { speed: 0, reducedMotion: rm });
      return;
    }
    api.setVisualMode('solid');
    api.setPose(restSeat?.pose || 'standing');
    humanAvatar.scale.setScalar(1);
    humanAvatar.position.set(state.x, state.y, state.z);
    if (restSeat) humanAvatar.quaternion.copy(restSeat.orientation);
    else humanAvatar.rotation.y = state.yaw;
    humanAvatar.visible = true;
    api.update(dt, elapsed, { speed: state.speed, reducedMotion: rm, holding: lifeHolding, reaching,
      counterHeight: counterHeight(),
      airborne: !state.grounded && !restSeat, vy: state.vy });
  }

  function setParcelGridVisible(next) {
    gridVisible = Boolean(next);
    parcelGrid.visible = gridVisible;
    const baseY = groundY(0, 0);
    if (Number.isFinite(baseY)) parcelGrid.position.y = baseY + 0.14;
    return gridVisible;
  }

  const deckTransform = new THREE.Matrix4(), deckBounds = new THREE.Box3();
  function blocks(col, x, y, z, radius, height) {
    const { box } = col;
    const lift = responses.height(col.id);
    if (y + height <= box.min.y + lift || y >= box.max.y + lift - 0.35
      || x <= box.min.x - radius || x >= box.max.x + radius
      || z <= box.min.z - radius || z >= box.max.z + radius) return false;
    // Only the deck within reach of these feet can shield its supports.
    // A bridge overhead must not disable walls on the street below it.
    if (!col.isJumpPad && !lift) {
      // The front of the collider can reach the low edge before its centre.
      const deck = rampAt(x, z, y).on ??
        rampAt(clamp(x, box.min.x, box.max.x), clamp(z, box.min.z, box.max.z), y).on;
      if (underDeck(col, deck)) return false;
    }
    if (col.strip && !lift) {
      for (const { deck, id } of queryNearbyColliders(x, z)) {
        if (!deck || responses.height(id)) continue;
        deckTransform.multiplyMatrices(deck.inverse, col.strip.matrix);
        if (deck.skin.containsBox(deckBounds.copy(col.strip.local).applyMatrix4(deckTransform))) return false;
      }
    }
    if (col.hulls) return col.hulls.some(b=>x>b.min.x-radius && x<b.max.x+radius &&
      z>b.min.z-radius && z<b.max.z+radius && y+height>b.min.y && y<b.max.y);
    if (!col.awning) return true;
    return Math.min(Math.abs(box.min.x - x), Math.abs(box.max.x - x)) < radius + 0.1
      && Math.min(Math.abs(box.min.z - z), Math.abs(box.max.z - z)) < radius + 0.1;
  }

  function stepOut() {
    flushDirtyNodes();
    const sx = Math.sin(state.yaw), sz = Math.cos(state.yaw);
    // A rotated car can have a wide AABB. Try either door before the bumpers.
    // A door is only open if a walker could get there from the seat: down a
    // drop is fine, but the side or lip of a ramp face is not a stair.
    const doors = [[2.4,0],[-2.4,0],[3.8,0],[-3.8,0],[0,-4],[0,4],[5,0],[-5,0]];
    // On a narrow deck, prefer the strip beside a door over a drop to
    // street level. Keep the ordinary door clearance on a level road.
    const deck = rampAt(state.x, state.z, state.y).on;
    if (deck) doors.unshift([1.74,0],[-1.74,0]);
    for (const [side, along] of doors) {
      const x = state.x + sz * side + sx * along, z = state.z - sx * side + sz * along;
      if (Math.abs(side) < 2 && side && rampAt(x, z, state.y).on !== deck) continue;
      if (rampAhead(state.x, state.z, x, z, state.y, WALK_STEP, WALK_HEIGHT, 0).wall) continue;
      const y = supportY(x, z, state.y) ?? 0;
      if (queryNearbyColliders(x, z).some(c => !c.isJumpPad && blocks(c, x, y, z, .5, 1.85))) continue;
      Object.assign(state, { x, y, z, speed: 0, vy: 0, grounded: true });
      return;
    }
    state.speed = 0;
  }

  // Start at the closest authored activity in the arrival view, or step back
  // along the creator's camera axis until both feet have clear ground.
  function beginWalk({ glide = false } = {}) {
    if (mode !== 'build') return;
    arriveLeft = glide && publicUi && !reducedMotion() ? 3.4 : 0;
    flushDirtyNodes();
    const slug = publicUi && !glide && typeof getWorldSlug === 'function' ? getWorldSlug() : '';
    const bench = slug ? consumeBenchBookmark(slug) : null;
    if (bench) {
      const by = groundY(bench.x, bench.z);
      if (Number.isFinite(by) && !queryNearbyColliders(bench.x, bench.z).some(c => !c.isJumpPad && blocks(c, bench.x, by, bench.z, .5, 1.85))) {
        orbit.target.set(bench.x, by + 1.5, bench.z);
        setMode('walk');
        state.yaw = bench.yaw;
        return;
      }
    }
    const { x, z } = orbit.target;
    let arrival = null, distance = 24;
    for (const [id, { json, group }] of runtime.nodes) {
      if (!group?.visible || !json?.meta?.interactive || !Array.isArray(json.meta.approach)) continue;
      const [ax, az] = json.meta.approach;
      const d = Math.hypot(ax - x, az - z);
      if (d < distance) { arrival = id; distance = d; }
    }
    if (arrival && visit(arrival, { board: false })) return;
    const dx = camera.position.x - x, dz = camera.position.z - z;
    const back = Math.min(.45, 6.3 / (Math.hypot(dx, dz) || 1));
    for (const factor of [back, 0, back / 2, back * 1.5, -back]) {
      const tx = x + dx * factor, tz = z + dz * factor;
      const y = groundY(tx, tz) ?? 0;
      if (queryNearbyColliders(tx, tz).some(c => !c.isJumpPad && blocks(c, tx, y, tz, .55, 1.85))) continue;
      orbit.target.set(tx, y + 1.5, tz);
      break;
    }
    setMode('walk');
  }

  function focusOnFoot(id, hitPoint) {
    const rec = runtime.nodes.get(id);
    if (mode !== 'walk' || !rec?.group?.visible || !rec.json.meta?.workId) return;
    rec.group.getWorldPosition(_v3);
    const vehicle = rec.json.kind === 'vehicle' && rec.json.params?.drivable !== false;
    const from = vehicle || !hitPoint ? _v3 : hitPoint;
    const distance = Math.hypot(from.x - state.x, from.z - state.z);
    if ((vehicle && distance > boardReach) || (hitPoint && distance > 10)) return;
    arrivalFocus = { id, x: state.x, z: state.z };
  }

  function visit(id, { board = true } = {}) {
    const rec = runtime.nodes.get(id);
    if (!rec?.group || mode !== 'build') return false;
    if (board && rec.json.kind === 'vehicle' && rec.json.params?.drivable !== false) {
      return setMode('drive', id) === 'drive' && drivenNodeId === id;
    }
    // Approach from the camera side, outside solid geometry even for buildings.
    flushDirtyNodes();
    const box = _tmpBox.setFromObject(rec.group);
    if (box.isEmpty()) return false;
    const center = box.getCenter(new THREE.Vector3());
    const approach = rec.json.meta?.approach;
    if (Array.isArray(approach) && approach.length === 3 && approach.every(Number.isFinite)) {
      const [x, z, yaw] = approach;
      const y = groundY(x, z);
      if (Math.hypot(x - center.x, z - center.z) <= 24 &&
          !queryNearbyColliders(x, z).some(c => !c.isJumpPad && blocks(c, x, y, z, 0.5, 1.85))) {
        orbit.target.set(x, y + 1.5, z);
        setMode('walk');
        state.yaw = yaw;
        focusOnFoot(id);
        return true;
      }
    }
    const from = Math.atan2(camera.position.x - center.x, camera.position.z - center.z);
    for (const angle of [0, 1, -1, 2, -2, 3, -3, 4]) {
      const yaw = from + angle * Math.PI / 4;
      const dx = Math.sin(yaw), dz = Math.cos(yaw);
      const dist = Math.min((box.max.x - center.x) / Math.max(0.001, Math.abs(dx)),
        (box.max.z - center.z) / Math.max(0.001, Math.abs(dz))) + 2.4;
      const x = center.x + dx * dist, z = center.z + dz * dist;
      const y = groundY(x, z);
      if (queryNearbyColliders(x, z).some(c => !c.isJumpPad && blocks(c, x, y, z, 0.55, 1.85))) continue;
      orbit.target.set(x, y + 1, z);
      setMode('walk');
      state.yaw = yaw + Math.PI;
      focusOnFoot(id);
      return true;
    }
    return false;
  }

  function setMode(nextMode, preferredId = null) {
    const targetMode = ['build', 'drive', 'walk'].includes(nextMode) ? nextMode : 'build';
    if (targetMode === mode) return mode;
    if (interior && targetMode !== 'walk') leaveInterior();
    if (publicUi && targetMode === 'drive') {
      const { x, z } = mode === 'walk' ? state : orbit.target;
      // The editor still sees the authored parking spaces at this point.
      if (mode === 'build' && preferredId == null && rideAtFocus()) preferredId = resumeRide;
      const car = findNearestDrivableVehicle(x, z, preferredId);
      if (!car || (mode === 'walk' && Math.hypot(car.pos.x - x, car.pos.z - z) > boardReach)) return mode;
      preferredId = car.id;
    }
    if (publicUi && targetMode !== 'build') {
      if (gridVisible) setParcelGridVisible(false);
      arrivalFocus = null;
      lastAttrId = undefined;
      snapWalk = targetMode === 'walk';
    }
    leaveSeat();

    const prevMode = mode;
    const ride = runtime.nodes.get(targetMode === 'drive' ? preferredId : drivenNodeId);
    const prior = boarding;
    endBoarding();
    const crossing = publicUi && !eyeView && mode !== 'build' && targetMode !== 'build'
      && ride?.content?.userData.setDoor && !ride.motion && !ride.json.parent
      && state.grounded && !reducedMotion() && !humanAvatar.userData.suppressedByWardrobe;
    const from = crossing && { x: state.x, y: state.y, z: state.z, yaw: state.yaw };
    if (prevMode === 'build') {
      showParkedVehicles();
      interruptPullback();
      parkingGuide?.hide();
    }

    if (targetMode === 'build') {
      restorePickups();
      resumeRide = drivenNodeId;
      releaseDrivenVehicle(true);
      hideParkedVehicles();
      orbit.enabled = true;
      keys.clear();
      // The editing focus changes immediately. Only the camera moves over time.
      const focusX = state.x;
      const focusZ = state.z;
      const focusY = Math.max(state.y + 1.2, groundY(focusX, focusZ) + 1.2);
      orbit.target.set(focusX, focusY, focusZ);
      const goal = new THREE.Vector3(
        focusX - Math.sin(state.yaw) * 18,
        focusY + 12,
        focusZ - Math.cos(state.yaw) * 18,
      );
      const parkedHere = parkingGuide && rideAtFocus();
      if (parkedHere) parkingGuide.show(parkedHere);
      if (parkedHere && !reducedMotion()) {
        pullback = {start:camera.position.clone(), goal, focus:orbit.target.clone(), elapsed:0};
      } else camera.position.copy(goal);
      orbit.update();
      $speedBar.hidden = true;
      $bubble.hidden = true;
      mode = 'build';
      syncEyeFov();
      syncHumanAvatarTransform(0, runtime.elapsed || 0);
      flushDirtyNodes();
      lastBubbleText = null;
      onModeChange(mode, prevMode);
      return mode;
    }

    // 进入 Play 模式（drive 或 walk）
    sounds.enable();
    lastPlaySubMode = targetMode;
    orbit.enabled = false;
    keys.clear();

    let leftCar = false;
    if (prevMode === 'build') {
      // 从 Build 进入 Play：优先接管最近的 Agent 载具，否则落点在当前注视点
      const refX = orbit.target.x;
      const refZ = orbit.target.z;
      if (targetMode === 'drive') {
        const nearest = findNearestDrivableVehicle(refX, refZ, preferredId);
        if (!nearest && preferredId) { orbit.enabled = true; return mode; }
        if (nearest) {
          drivenNodeId = nearest.id;
          parked.delete(drivenNodeId);
          markNodeDirty(drivenNodeId, 'update');
          state.x = nearest.pos.x;
          state.z = nearest.pos.z;
          state.y = nearest.pos.y;
          state.yaw = nearest.rec.group.rotation.y;
        } else {
          const car = ensureFallbackCar();
          car.visible = true;
          state.x = refX;
          state.z = refZ;
          state.y = supportY(refX, refZ, groundY(refX, refZ) ?? Infinity);
          state.yaw = Math.atan2(orbit.target.x - camera.position.x, orbit.target.z - camera.position.z);
          car.position.set(state.x, state.y, state.z);
          car.rotation.y = state.yaw;
        }
      } else {
        state.x = refX;
        state.z = refZ;
        state.y = supportY(refX, refZ, groundY(refX, refZ) ?? Infinity) ?? 0;
        state.yaw = Math.atan2(orbit.target.x - camera.position.x, orbit.target.z - camera.position.z);
        const car = rideAtFocus();
        if (car) {
          state.x = car.pos.x;
          state.z = car.pos.z;
          state.y = supportY(state.x, state.z, car.pos.y) ?? car.pos.y;
          state.yaw = car.yaw;
          stepOut();
          leftCar = true;
        }
      }
      resumeRide = null;
      state.speed = 0;
      state.vy = 0;
      state.grounded = true;
    } else if (prevMode === 'drive' && targetMode === 'walk') {
      releaseDrivenVehicle(true);
      stepOut();
    } else if (prevMode === 'walk' && targetMode === 'drive') {
      const nearest = findNearestDrivableVehicle(state.x, state.z, preferredId);
      if (nearest && (publicUi || Math.hypot(nearest.pos.x - state.x, nearest.pos.z - state.z) < 28)) {
        drivenNodeId = nearest.id;
        parked.delete(drivenNodeId);
        markNodeDirty(drivenNodeId, 'update');
        state.x = nearest.pos.x;
        state.z = nearest.pos.z;
        state.y = nearest.pos.y;
        state.yaw = nearest.rec.group.rotation.y;
      } else {
        const car = ensureFallbackCar();
        car.visible = true;
        car.position.set(state.x, state.y, state.z);
        car.rotation.y = state.yaw;
      }
      state.speed = 0;
    }

    // Each ride starts its contact afresh from where the car now stands.
    driveRest = null;
    tipSpin = 0;
    // Getting in or out, or resuming a car, on a pad must not fire it,
    // including stepping out of the parked car on the way back from Build. It
    // re-arms only after leaving the footprint, like a stop on the pad.
    if (targetMode === 'drive' || prevMode !== 'build' || leftCar) {
      flushDirtyNodes();
      padLatched ||= queryNearbyColliders(state.x, state.z).some(c => withinPad(c, state.x, state.z, 1.5));
    }
    if (crossing) {
      const entering = targetMode === 'drive';
      const origin = entering ? { x: state.x, y: state.y, z: state.z, yaw: state.yaw } : from;
      const foot = entering ? from : { x: state.x, y: state.y, z: state.z, yaw: state.yaw };
      boarding = boardingTrack(ride.content, origin, foot, entering, prior);
      if (boarding) {
        boarding.cam = camera.position.clone();
        boarding.look = orbit.target.clone();
        snapWalk = false;
      }
    }
    mode = targetMode;
    syncEyeFov();
    syncHumanAvatarTransform(0, runtime.elapsed || 0);
    flushDirtyNodes();
    $speedBar.hidden = publicUi;
    $modeBadge.textContent = mode === 'drive' ? t('play.badgeDrive') : t('play.badgeWalk');
    $keysHint.textContent = mode === 'drive' ? t('play.keysDrive') : t('play.keysWalk');
    if (typeof onHudUpdate === 'function') {
      const pid = parcelIdOf(state.x, state.z);
      const initSpeed = mode === 'drive' ? '0 km/h' : t('play.walkIdle');
      onHudUpdate({ mode, speedText: initSpeed, parcelId: pid, checkpointsText: lastHudCpText });
    }
    onModeChange(mode, prevMode);
    return mode;
  }

  function togglePlayBuild() {
    if (mode === 'build' && rideAtFocus()) return setMode('drive', resumeRide);
    if (mode === 'build') return setMode(publicUi ? 'walk' : lastPlaySubMode);
    return setMode('build');
  }

  // L0/L1 安全声明式微交互每帧更新：仅消费脏节点增量队列 + 预分桶缓存 + DOM 脏检查零回流
  let totalCheckpoints = 0;
  function updateBehaviors(dt, elapsed, nightFactor) {
    flushDirtyNodes();
    let gain;

    if (!reducedMotion()) {
      const spins = behaviorIndex.hoverSpin;
      for (let i = 0; i < spins.length; i++) {
        const s = spins[i];
        s.content.rotation[s.axis] += s.speedRad * dt;
        if (s.bobAmp > 0) s.content.position.y = Math.sin(elapsed * 2.2) * s.bobAmp;
      }
    }

    if (Math.abs(nightFactor - lastNightFactor) > 0.01 && behaviorIndex.nightEmissive.length) {
      lastNightFactor = nightFactor;
      const factor = 0.35 + 0.65 * nightFactor;
      for (let i = 0; i < behaviorIndex.nightEmissive.length; i++) {
        const item = behaviorIndex.nightEmissive[i];
        const targetI = item.intensity * factor;
        for (let j = 0; j < item.mats.length; j++) item.mats[j].emissiveIntensity = targetI;
      }
    }

    totalCheckpoints = behaviorIndex.checkpoints.length;
    if (mode === 'build') return;

    for (let i = 0; i < totalCheckpoints; i++) {
      const cp = behaviorIndex.checkpoints[i];
      if (collectedCheckpoints.has(cp.id)) {
        if (cp.floating) hidePickup(cp.id);
        continue;
      }
      const dx = cp.x - state.x, dz = cp.z - state.z;
      // Stationary landmarks reward a visit. A floating pickup should meet
      // the player or the body of the car, even when approached sideways.
      const along = dx * Math.sin(state.yaw) + dz * Math.cos(state.yaw);
      const across = dx * Math.cos(state.yaw) - dz * Math.sin(state.yaw);
      const reached = !cp.floating ? dx * dx + dz * dz < 20.25
        : mode === 'drive' ? Math.abs(along) < 2.4 && Math.abs(across) < 1.53
        : dx * dx + dz * dz < 1.44;
      if (reached) {
        collectedCheckpoints.add(cp.id);
        if (cp.floating) {
          const origin = hidePickup(cp.id, true);
          if (gain) gain.count++;
          else gain = { count: 1, origin };
        }
        const cpLabel = resolveText(cp.labelI18n || cp.label) || t('play.checkpointDefault');
        let nearest, distance = Infinity;
        // An authored tour names its own next stop. Loose checkpoints point to the closest.
        const onward = getTour().find(stop => !stop.collected);
        for (const other of behaviorIndex.checkpoints) {
          if (collectedCheckpoints.has(other.id) || (onward && other.id !== onward.id)) continue;
          const d = Math.hypot(other.x - state.x, other.z - state.z);
          if (d < distance) { distance = d; nearest = other; }
        }
        const next = nearest && resolveText(nearest.labelI18n || nearest.label);
        const hint = next ? `  ·  ☆ ${next} ${Math.round(distance)} m` : '';
        onToast(t('play.checkpointToastTitle'), `${cpLabel} (${collectedCheckpoints.size}/${totalCheckpoints})${hint}`, 'done', 3700);
      }
    }

    let closestBubble = '';
    let closestBubbleDistSq = Infinity;
    for (let i = 0; i < behaviorIndex.bubbles.length; i++) {
      const b = behaviorIndex.bubbles[i];
      const dx = b.x - state.x, dz = b.z - state.z;
      const d2 = dx * dx + dz * dz;
      if (d2 <= b.radiusSq && d2 < closestBubbleDistSq) {
        closestBubbleDistSq = d2;
        closestBubble = b.renderedText;
      }
    }
    if (publicUi && (restSeat || lifeHolding)) closestBubble = '';
    if (closestBubble !== lastBubbleText) {
      lastBubbleText = closestBubble;
      if (closestBubble) {
        $bubble.textContent = closestBubble;
        $bubble.hidden = false;
      } else {
        $bubble.hidden = true;
      }
    }

    let closestAttr = null;
    const nearbyReach = 10;
    let closestScore = 18;
    if (arrivalFocus && (Math.hypot(state.x - arrivalFocus.x, state.z - arrivalFocus.z) > 2
      || !runtime.nodes.get(arrivalFocus.id)?.group?.visible)) arrivalFocus = null;
    for (const a of behaviorIndex.attributions) {
      if (publicUi && mode !== 'walk') break;
      const { kind, params, meta } = a.json;
      const d = Math.hypot(a.x - state.x, a.z - state.z);
      const vehicle = kind === 'vehicle' && params?.drivable !== false;
      let score = d;
      if (publicUi) {
        if (!meta?.workId || ['terrain', 'ground', 'path', 'scatter', 'fx'].includes(kind)) continue;
        if (d > (vehicle ? boardReach : nearbyReach)) continue;
        // Keep a usable activity ahead of incidental scenery in the same parcel.
        if (vehicle) score -= nearbyReach + boardReach;
        else if (meta.interactive || meta.approach) score -= nearbyReach;
      }
      if (score < closestScore) {
        closestScore = score;
        closestAttr = a;
      }
    }
    const nextAttrId = publicUi && mode === 'drive' ? drivenNodeId : arrivalFocus?.id ?? closestAttr?.nodeId ?? null;
    if (nextAttrId !== lastAttrId) {
      lastAttrId = nextAttrId;
      if (publicUi) {
        $attrCard.hidden = true;
        onNearbyWork?.(nextAttrId);
      } else if (closestAttr) {
        showAttributionCard(closestAttr.json, closestAttr.pos);
      } else {
        $attrCard.hidden = true;
      }
    }

    if (totalCheckpoints > 0) {
      const cpText = `★ ${collectedCheckpoints.size}/${totalCheckpoints}`;
      if (cpText !== lastHudCpText) {
        lastHudCpText = cpText;
        $cpVal.textContent = cpText;
      }
      if ($cpVal.hidden) $cpVal.hidden = false;
    } else {
      lastHudCpText = '';
      if (!$cpVal.hidden) $cpVal.hidden = true;
    }
    return gain;
  }

  // Keep the conservative movement proxy. Only the lens may look through
  // the spaces between the components of an assembled object.
  function blocksLens(c, x, y, z) {
    if (c.id === restSeat?.nodeId || c.isJumpPad || !blocks(c, x, y - .1, z, .19, .44)) return false;
    if (!c.lensBounds) return true;
    c.lensParts ??= c.lensBounds();
    const h = y - responses.height(c.id);
    return c.lensParts.some(({min,max}) =>
      x > min.x - .19 && x < max.x + .19 && z > min.z - .19 && z < max.z + .19 &&
      h > min.y - .16 && h < max.y + .16);
  }

  // Sweep the sloped eye-to-lens segment, including the lens itself. Keep the
  // last safe point on that segment instead of snapping down to a fixed height.
  function constrainWalkCamera(point, eyeY) {
    const dx = point.x - state.x, dy = point.y - eyeY, dz = point.z - state.z;
    const distance = Math.hypot(dx, dz);
    if (distance < .13) return;
    const blockedAt = d => {
      const ratio = d / distance;
      const x = state.x + dx * ratio, y = eyeY + dy * ratio, z = state.z + dz * ratio;
      return queryNearbyColliders(x, z).some(c => blocksLens(c, x, y, z));
    };
    // Find the actual edge instead of stepping the camera in 18 cm notches.
    let near = 0;
    while (near < distance) {
      let far = Math.min(distance, near + .18);
      if (!blockedAt(far)) { near = far; continue; }
      for (let i = 0; i < 4; i++) {
        const mid = (near + far) * .5;
        if (blockedAt(mid)) far = mid;
        else near = mid;
      }
      const safe = Math.max(0, near - .035) / distance;
      point.set(state.x + dx * safe, eyeY + dy * safe, state.z + dz * safe);
      return;
    }
  }

  // An orbit can clear a post at both ends yet hit it halfway through a
  // turn. Measure the free arc on sitting down. Limit the rate of radius
  // change in both directions, including across the seam. The live sweep
  // below is still authoritative for motion and small gaps between samples.
  const seatArc = new Float32Array(128);
  const arcStep = 2 * Math.PI / seatArc.length;
  let arcValid = false;
  const arcOrigin = new THREE.Vector3();
  function easeSeatOrbit(point, eyeY) {
    const n = seatArc.length;
    if (!arcValid || !arcOrigin.equals(restSeat.position)) {
      const probe = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        probe.set(state.x + 4.75 * Math.sin(i * arcStep), eyeY + 1.13,
          state.z + 4.75 * Math.cos(i * arcStep));
        constrainWalkCamera(probe, eyeY);
        seatArc[i] = Math.hypot(probe.x - state.x, probe.z - state.z);
      }
      const slope = 2.65 * arcStep;
      for (let i = 0; i < n * 2; i++) {
        seatArc[i % n] = Math.min(seatArc[i % n], seatArc[(i + n - 1) % n] + slope);
      }
      for (let i = n * 2 - 1; i >= 0; i--) {
        seatArc[i % n] = Math.min(seatArc[i % n], seatArc[(i + 1) % n] + slope);
      }
      arcOrigin.copy(restSeat.position);
      arcValid = true;
    }
    const dx = point.x - state.x, dz = point.z - state.z;
    const f = Math.atan2(dx, dz) / arcStep + n;
    const j = Math.floor(f);
    const limit = THREE.MathUtils.lerp(seatArc[j % n], seatArc[(j + 1) % n], f - j);
    const scale = Math.min(1, limit / Math.max(.001, Math.hypot(dx, dz)));
    if (scale < 1) point.set(state.x + dx * scale, eyeY + (point.y - eyeY) * scale, state.z + dz * scale);
    const near = 1 - THREE.MathUtils.smoothstep(limit, 1, 3);
    point.y = Math.max(point.y, eyeY + .86 * near);
  }

  // Check in the furniture's own direction, independent of a visitor turning
  // their head. An open bench should keep the long view out to the horizon.
  // Shared links put arrivals at the same mark. Only the newcomer takes a
  // free spot. Keep the whole step on walkable ground and off jump pads.
  function shareArrival(people) {
    if (restSeat || mode !== 'walk' || !state.grounded || state.speed || boarding) return;
    const free = (x, z, radius) => people.every(p =>
      Math.abs(p.y-state.y) > 1.5 || Math.hypot(p.x-x,p.z-z) > radius);
    if (free(state.x, state.z, .46)) return;
    for (const angle of [1.57, -1.57, 2.75, -2.75, .6, -.6]) {
      const dx = Math.sin(state.yaw+angle), dz = Math.cos(state.yaw+angle);
      for (let i = 1; i <= 4; i++) {
        const x = state.x + dx*i*.29, z = state.z + dz*i*.29;
        const y = groundY(x,z);
        if (!Number.isFinite(y) || Math.abs(y-state.y) > .15 || queryNearbyColliders(x,z).some(c =>
          c.isJumpPad ? withinPad(c,x,z,.8) : blocks(c,x,y,z,.5,1.85))) break;
        if (i === 4 && free(x,z,.92)) {
          Object.assign(state,{x,y,z});
          return;
        }
      }
    }
  }

  function counterHeight(seat = restSeat) {
    if (seat?.pose !== 'sit' || seat.passage || !seat.orientation) return null;
    const p = _v3.set(0, 0, .85).applyQuaternion(seat.orientation).add(seat.position);
    const surface = queryNearbyColliders(p.x, p.z).find(({ id, box, isJumpPad }) =>
      id !== seat.nodeId && !isJumpPad &&
      box.max.y > p.y + .08 && box.max.y < p.y + .72 &&
      p.x >= box.min.x && p.x <= box.max.x && p.z >= box.min.z && p.z <= box.max.z);
    if (!surface) return null;
    let height = surface.box.max.y;
    for (const {bounds,inverse,bottom,top} of counterTops.values()) {
      if (Math.abs(bottom-surface.box.max.y) > .015 || top <= height || top > p.y+.72) continue;
      const q = _v3b.copy(p).applyMatrix4(inverse);
      if (q.x >= bounds.min.x && q.x <= bounds.max.x && q.z >= bounds.min.z && q.z <= bounds.max.z) height = top;
    }
    return height - p.y;
  }

  // Looking straight at a close stool used to put the visitor's head over
  // the entire seat. Frame the furniture the same way whether free or taken.
  function seatInFront() {
    const rec = runtime.nodes.get(arrivalFocus?.id ?? lastAttrId);
    const grips = rec?.json.meta?.grips;
    if (!grips || !rec.group.visible) return 0;
    const x = Math.sin(state.yaw), z = Math.cos(state.yaw);
    let weight = 0;
    for (const grip of grips) {
      if (grip.pose !== 'sit') continue;
      const p = rec.group.localToWorld(_v3.fromArray(grip.p));
      const dx = p.x-state.x, dz = p.z-state.z;
      const forward = dx*x + dz*z;
      if (forward <= 0 || forward > 2.6 || Math.abs(p.y-state.y-.63) > .52) continue;
      const a = clamp((2.6-forward)/.95,0,1) * clamp(forward/.8,0,1);
      const b = clamp(1-Math.abs(dx*z-dz*x)/.9,0,1);
      weight = Math.max(weight,a*b);
    }
    return weight*weight*(3-2*weight);
  }

  function update(dt, elapsed = 0, nightFactor = 0) {
    if (mode !== 'build' && parked.size) showParkedVehicles();
    const previousCount = lastHudCpText;
    const gain = updateBehaviors(dt, elapsed, nightFactor);
    responses.step(dt, state, mode, nightFactor, WEATHER_UNIFORMS.uWetness.value, reducedMotion(), getSignals?.(), getTidePhase?.());
    if (mode === 'build') {
      if (pullback) {
        const p = pullback;
        if (orbit.target.distanceToSquared(p.focus) > .0001) interruptPullback();
        else {
          p.elapsed += dt;
          const t = reducedMotion() ? 1 : Math.min(1,p.elapsed/.48);
          camera.position.lerpVectors(p.start, p.goal, t*t*(3-2*t));
          camera.lookAt(orbit.target);
          if (t === 1) interruptPullback();
        }
      }
      syncHumanAvatarTransform(dt, elapsed);
      return;
    }

    if (state.jumpCooldown > 0) state.jumpCooldown = Math.max(0, state.jumpCooldown - dt);
    // Re-arm by leaving the footprint, not by waiting in midair above it.
    if (padLatched && !queryNearbyColliders(state.x, state.z).some(c => withinPad(c, state.x, state.z, 1.5))) {
      padLatched = false;
    }

    const fwd = clamp((keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) + stick.y, -1, 1);
    const turn = clamp((keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - stick.x * .8, -1, 1);
    const brake = keys.has('Space');
    if (restSeat && !restSeat.passage && (fwd || brake)) leaveSeat();
    const eye = restSeat?.pose === 'lie' ? .45 : restSeat?.pose === 'sit' ? .96 : 1.5;
    const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');

    const entity = getActiveEntityGroup();

    if (mode === 'drive') {
      const maxSpd = Number(entity?.userData?.maxSpeed) || 26;
      const accel = fwd > 0 ? 22 : (fwd < 0 ? 18 : 0);
      if (fwd !== 0) {
        state.speed += fwd * accel * dt;
      } else {
        // 自然滑行阻尼
        state.speed *= Math.max(0, 1 - 2.4 * dt);
      }
      if (brake) {
        state.speed *= Math.max(0, 1 - 6.5 * dt);
      }
      state.speed = clamp(state.speed, -maxSpd * 0.45, maxSpd);
      if (Math.abs(state.speed) < 0.08 && fwd === 0) state.speed = 0;

      const fromYaw = state.yaw;
      const steerRate = brake ? 2.8 : 2.1;
      const speedFactor = clamp(Math.abs(state.speed) / 6, 0, 1);
      const dirSign = state.speed >= -0.1 ? 1 : -1;
      state.steer += (turn * 0.45 - state.steer) * Math.min(1, 10 * dt);
      state.yaw += turn * steerRate * speedFactor * dirSign * dt;

      const nextX = state.x + Math.sin(state.yaw) * state.speed * dt;
      const nextZ = state.z + Math.cos(state.yaw) * state.speed * dt;

      // 空间哈希邻域碰撞 + 跳台检测（O(1) 替代 O(N)）
      // The side, raised lip and underside of a ramp stop the car like a
      // wall. Only a path that actually rolls onto the face can launch.
      const dir = Math.sign(state.speed);
      const ramp = rampAhead(state.x, state.z, nextX, nextZ, state.y, DRIVE_STEP, DRIVE_HEIGHT, 0);
      const ahead = ramp.wall ? ramp : rampAhead(state.x, state.z,
        state.x + Math.sin(state.yaw) * dir, state.z + Math.cos(state.yaw) * dir, state.y, DRIVE_STEP, DRIVE_HEIGHT, 1.5);
      let blocked = ramp.wall;
      // Every tyre and the body share the rule: the car may tip off or roll
      // onto a face, but a corner meeting a side, lip or low edge stops it.
      // A pose already touching one (after a teleport) may still move out.
      const vehicle = drivenNodeId ? runtime.nodes.get(drivenNodeId)?.content : entity;
      // Airborne, the remembered pose slowly levels out.
      const prior = driveRest && (state.grounded ? driveRest.pose
        : { pitch: driveRest.pose.pitch * Math.max(0, 1 - dt), roll: driveRest.pose.roll * Math.max(0, 1 - dt) });
      let rest = blocked ? null : vehicleRest(vehicle, nextX, nextZ, state.yaw, state.y, prior, { x: state.x, z: state.z, yaw: fromYaw });
      if (rest?.wall && !vehicleRest(vehicle, state.x, state.z, fromYaw, state.y, prior)?.wall) {
        blocked = true;
        state.yaw = fromYaw;
      }
      if (blocked) {
        state.speed = -state.speed * 0.32;
        rest = vehicleRest(vehicle, state.x, state.z, state.yaw, state.y, prior);
      }
      driveRest = tipToward(rest, prior, state.y, dt);
      const nearby = blocked ? [] : queryNearbyColliders(nextX, nextZ);
      for (let i = 0; i < nearby.length; i++) {
        const col = nearby[i];
        if (col.isJumpPad) {
          if (!padLatched && state.grounded && withinPad(col, nextX, nextZ, 1.5) &&
              (!col.deck?.ramp || (ahead.faces.has(col.deck.ramp) && !ahead.wall)) &&
              state.jumpCooldown <= 0 && Math.abs(state.speed) > 4) {
            padLatched = true;
            state.vy = clamp(Number(col.jumpParams?.boostY) || 11.5, 4, 18);
            const boostF = clamp(Number(col.jumpParams?.boostForward) || 8, 0, 24);
            state.speed = clamp(state.speed + boostF, -maxSpd, maxSpd * 1.25);
            state.grounded = false;
            state.jumpCooldown = 1.0;
            onToast(t('play.jumpPadToastTitle'), t('play.jumpPadToastBody'), 'info', 2200);
          }
          continue;
        }
        // 建筑 AABB 简易碰撞（高出屋顶时允许飞跃掠过）
        if (blocks(col, nextX, state.y, nextZ, 1.1, 1.65)) {
          blocked = true;
          state.speed = -state.speed * 0.32;
          driveRest = tipToward(vehicleRest(vehicle, state.x, state.z, state.yaw, state.y, prior), prior, state.y, dt);
          break;
        }
      }
      if (!blocked) {
        state.x = nextX;
        state.z = nextZ;
      }

      // 车轮滚动与前轮转向动画
      const wheels = drivenNodeId ? runtime.nodes.get(drivenNodeId)?.content?.userData?.wheels : entity?.userData?.wheels;
      if (Array.isArray(wheels)) {
        for (const w of wheels) {
          if (w.front) w.pivot.rotation.y = state.steer;
          w.spinGroup.rotation.x += (state.speed * dt) / Math.max(0.2, w.radius || 0.36);
        }
      }
    } else if (restSeat) {
      state.yaw += turn * 2.5 * dt;
    } else {
      // Walk 模式
      const moveSpd = eyeView ? (sprint ? 5.1 : 2.72) : (sprint ? 11.5 : 6.4);
      state.yaw += turn * (eyeView ? 1.68 : 2.5) * dt;
      state.speed = fwd * moveSpd;
      const nextX = state.x + Math.sin(state.yaw) * state.speed * dt;
      const nextZ = state.z + Math.cos(state.yaw) * state.speed * dt;
      let fromY=interior ? null : onDeck?.(state.x,state.z), blocked=false;
      // Keep a fast third-person stride on a continuous ramp, while still
      // rejecting cliffs or gaps. Ordinary first-person frames sample once.
      if(fromY!=null){
        const steps=Math.max(1,Math.ceil(Math.abs(state.speed)*dt/.52));
        for(let j=1;j<=steps;j++){
          const u=j/steps;
          const toY=onDeck(state.x+(nextX-state.x)*u,state.z+(nextZ-state.z)*u);
          if(toY==null || Math.abs(toY-fromY)>.42){blocked=true;break;}
          fromY=toY;
        }
      }
      const ramp = rampAhead(state.x, state.z, nextX, nextZ, state.y, WALK_STEP, WALK_HEIGHT, 0);
      const ahead = ramp.wall ? ramp : rampAhead(state.x, state.z, nextX, nextZ, state.y, WALK_STEP, WALK_HEIGHT, .8);
      if (ramp.wall) blocked = true;
      const nearbyWalk = blocked ? [] : queryNearbyColliders(nextX, nextZ);
      for (let i = 0; i < nearbyWalk.length; i++) {
        const col = nearbyWalk[i];
        if (col.isJumpPad) {
          if (!padLatched && state.grounded && withinPad(col, nextX, nextZ, 0.8) &&
              (!col.deck?.ramp || (ahead.faces.has(col.deck.ramp) && !ahead.wall)) &&
              state.jumpCooldown <= 0) {
            padLatched = true;
            state.vy = clamp(Number(col.jumpParams?.boostY) || 12, 4, 18);
            state.grounded = false;
            state.jumpCooldown = 0.8;
          }
          continue;
        }
        if (blocks(col, nextX, state.y, nextZ, 0.5, 1.85)) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        state.x = nextX;
        state.z = nextZ;
      }
      if (brake && state.grounded) {
        state.vy = 9.5;
        state.grounded = false;
      }
    }

    // Grip height, including elevated decks and ramp faces, comes from the
    // object's local frame. Rolling down a ramp keeps the tyres on its face.
    // A car rests on its tyres and body, so near a ramp its height is the
    // contact plane under all of them rather than the point under its centre.
    const wasGrounded = state.grounded, fallVy = state.vy;
    const carRest = mode === 'drive' && !restSeat ? driveRest : null;
    const gY = carRest ? carRest.hold : supportY(state.x, state.z, state.y) ?? 0;
    const onFace = carRest ? carRest.ramp : rampAt(state.x, state.z, state.y).y === gY;
    const hold = state.grounded && onFace ? Math.abs(state.speed) * dt * .3 : 0;
    if (restSeat) {
      state.y = restSeat.position.y;
      state.vy = 0;
    } else if (!state.grounded || state.y > gY + 0.08 + hold) {
      state.grounded = false;
      state.vy -= GRAVITY * dt;
      state.y += state.vy * dt;
      if (state.y <= gY) {
        state.y = gY;
        state.vy = 0;
        state.grounded = true;
      }
    } else {
      state.y = gY;
      state.vy = 0;
      state.grounded = true;
    }
    if (mode === 'walk' && !restSeat && !boarding) {
      if (!wasGrounded && state.grounded && fallVy < -2.4) {
        sounds.playSurface(surfaceMaterialAt(state.x, state.y, state.z), 'land', clamp(-fallVy / 10.5, 0.45, 1.25));
        stepDist = 0;
      } else if (state.grounded && Math.abs(state.speed) > 0.35) {
        stepDist += Math.abs(state.speed) * dt;
        const strideLen = eyeView ? (sprint ? 1.45 : 1.22) : (sprint ? 2.55 : 2.05);
        if (stepDist >= strideLen) {
          stepDist = Math.min(stepDist - strideLen, strideLen * 0.5);
          sounds.playSurface(surfaceMaterialAt(state.x, state.y, state.z), 'step', clamp(Math.abs(state.speed) / (eyeView ? 4.5 : 9.5), 0.45, 1.15));
        }
      } else if (Math.abs(state.speed) <= 0.1) {
        stepDist = 0;
      }
    }

    entity.position.set(state.x, state.y, state.z);
    if (mode === 'drive') entity.rotation.set(0, state.yaw, 0);
    else entity.rotation.y = state.yaw;
    let heave = 0;
    if (mode === 'drive') {
      const vehicle = drivenNodeId ? runtime.nodes.get(drivenNodeId)?.content : entity;
      settlePose(driveRest, state.y, driveRest?.pose);
      alignVehicle(vehicle, state, state.yaw, driveRest);
      vehicle?.userData.updateSuspension?.({
        dt, grounded: state.grounded, vy: state.vy, speed: state.speed, reducedMotion: reducedMotion(),
        clearance: Math.max(0, state.y - gY),
      });
      spray.update(vehicle, state, dt, reducedMotion());
      heave = vehicle?.userData.chassis?.position.y || 0;
    }
    syncHumanAvatarTransform(dt, elapsed);

    // 丝滑追尾电影相机（遵守 reduced-motion）
    // Give stationary seats a view across the shoulder to the surface in reach.
    // Passage rides and the first-person eye retain their own framing.
    const seated = mode === 'walk' && counterHeight() !== null;
    const wide = seated && counterCompany ? 1 : 0;
    counterWide = !seated || reducedMotion() ? wide : THREE.MathUtils.damp(counterWide, wide, 5, dt);
    const resting = mode === 'walk' && restSeat?.pose === 'sit' && !restSeat.passage && !seated && !eyeView;
    // A trailing camera already pays a distance proportional to speed from
    // smoothing. Keep the wheels readable at the fastest point of an arc.
    let backDist = mode === 'drive' ? 8.45 + Math.min(1.3, Math.abs(state.speed) * .05) : seated ? .42 : 4.6 * (restSeat ? 1 : boom);
    if (mode === 'walk' && !resting) {
      const sx = Math.sin(state.yaw), sz = Math.cos(state.yaw);
      // Shorten the boom before it can cross a wall. Test segments across cell boundaries.
      for (let d = 0.45; d < backDist; d += 0.3) {
        const x = state.x - sx * d, z = state.z - sz * d;
        if (queryNearbyColliders(x, z).some(c => c.id !== restSeat?.nodeId && !c.isJumpPad && blocks(c, x, state.y + eye + .1, z, 0.15, 0.55))) {
          backDist = Math.max(0.28, d - 0.35);
          break;
        }
      }
      // Inside a room the shoulder view needs about a metre behind the visitor. Where there is less
      // for a moment, step into the eyes; once there is room again, step back out. A visitor who
      // pressed V or used the wheel in this room keeps their own choice.
      if (interior && !restSeat && !interior.manual) {
        interior.tight = backDist < 1.05 ? interior.tight + dt : 0;
        interior.roomy = backDist > 2.1 ? interior.roomy + dt : 0;
        if (!eyeView && interior.tight > .45) { setEyes(true, false); interior.auto = true; }
        else if (eyeView && interior.auto && interior.roomy > .7) { setEyes(false, false); interior.auto = false; }
      }
    }
    const shoulderView = mode === 'walk' && !restSeat && !eyeView && !boarding;
    // A dragged gaze swings the boom over the head or down toward the ground.
    const tilt = shoulderView ? pitch : 0;
    // Ease over the shoulder to look out from above the brow. The visor
    // falls below the frame before the boom reaches the wall, keeping the
    // facing direction centred without switching modes or hiding the visitor.
    const approach = shoulderView ? Math.min(1, Math.max(0, (3.35 - backDist) / 2.15)) : 0;
    const close = approach * approach * (3 - 2 * approach);
    // A link can bring two people shoulder to shoulder. Ease the lens off
    // the stool and centre the space between them, without steering the walk.
    let pair = 0, side = 0, across = 0;
    if (shoulderView && counterCompany) {
      const dx = counterCompany.root.position.x-state.x, dz = counterCompany.root.position.z-state.z;
      const forward = dx * Math.sin(state.yaw) + dz * Math.cos(state.yaw);
      side = dx * Math.cos(state.yaw) - dz * Math.sin(state.yaw);
      const near = (1 - THREE.MathUtils.smoothstep(Math.hypot(dx,dz), 1.7, 2.8)) *
        THREE.MathUtils.smoothstep(forward, -1.4, -.5) * (1-close);
      if (!counterCompany.seated) pair = near;
      // Let a visitor looking over a diner's shoulder see the counter
      // between them. Release the view as they turn or leave the seat.
      else if (counterCompany.atCounter) across = near *
        THREE.MathUtils.smoothstep(forward, .35, 1) *
        (1 - THREE.MathUtils.smoothstep(Math.abs(side), .24, 1));
    }
    counterSide = !shoulderView || reducedMotion() ? across : THREE.MathUtils.damp(counterSide, across, 5, dt);
    walkWide = !shoulderView || reducedMotion() ? pair : THREE.MathUtils.damp(walkWide, pair, 6, dt);
    const inspect = publicUi && shoulderView ? seatInFront() * (1-close) * (1-walkWide) : 0;
    if (close) backDist += (.12 - backDist) * close;
    if (inspect) backDist -= Math.max(0,backDist-2.12)*inspect;
    // An open bench keeps the long view. Use the sloping lens sweep below
    // so a low bookcase or railing can pass underneath during a seated turn.
    const upDist = mode === 'drive' ? 3.22 : seated ? eye + .57 + backDist * .48
      : resting ? eye + 1.13 : eye + .17 + backDist * .13 + close * .435;
    // Offset the walking shoulder without crossing either edge of a doorway.
    let shoulder = seated ? Math.min(1.02, backDist * 2.45) : resting ? .94
      : shoulderView ? (.69 + 1.05*inspect) * (1 - close * close * .94)
      : mode === 'walk' ? Math.min(.69, Math.max(0, backDist - 1.2) * .26) : 0;
    // Keep straight approaches centred. Parallax while lining up a jump
    // makes even a perfectly aligned car look as if it will miss the ramp.
    if (mode === 'drive' && !state.grounded && !reducedMotion()) {
      shoulder = 2.04 * THREE.MathUtils.smoothstep(state.y - gY, 0, 2.7);
    }
    if (resting && restSeat.orientation) {
      // When looking back at the sitter, clear the shoulder on the other
      // side. Blend the offset through the profile to avoid a camera cut.
      const front = _v3.set(0, 0, 1).applyQuaternion(restSeat.orientation);
      const facing = front.x * Math.sin(state.yaw) + front.z * Math.cos(state.yaw);
      shoulder = 1.3 - 3.2 * THREE.MathUtils.smoothstep(-facing, .4, 1);
    }
    if (shoulder && !shoulderView && !seated && !resting) {
      const sx = Math.sin(state.yaw), sz = Math.cos(state.yaw);
      for (let d = 0.4; d <= backDist + 0.12; d += 0.25) {
        const x = state.x - sx * d + sz * shoulder, z = state.z - sz * d - sx * shoulder;
        if (queryNearbyColliders(x, z).some(c => c.id !== restSeat?.nodeId && !c.isJumpPad && blocks(c, x, state.y + eye + .1, z, 0.16, 0.65))) {
          shoulder = 0;
          break;
        }
      }
    }
    _camGoal.set(
      state.x - Math.sin(state.yaw) * backDist + Math.cos(state.yaw) * shoulder,
      Math.max(state.y + upDist - tilt * backDist * .82, groundY(state.x - Math.sin(state.yaw) * backDist, state.z - Math.cos(state.yaw) * backDist) + (tilt > 0 ? .45 : 1.4)),
      state.z - Math.cos(state.yaw) * backDist - Math.sin(state.yaw) * shoulder,
    );
    const lead = mode === 'drive' ? 4.8 : seated ? .85 : resting ? .62 : 2.5;
    const bias = shoulder * (seated ? .065 : mode === 'drive' ? .14 : .64-.35*inspect)
      + walkWide * (clamp(side,-1.5,1.5)*.65 - shoulder*.9);
    _lookGoal.set(
      state.x + Math.cos(state.yaw) * bias + Math.sin(state.yaw) * lead,
      state.y + (mode === 'drive' ? 1.18 : seated ? eye - .22 : resting ? eye - .17 : eye + close * .07-.46*inspect) + tilt * lead * 1.15,
      state.z - Math.sin(state.yaw) * bias + Math.cos(state.yaw) * lead,
    );
    if (shoulderView && counterSide > .001) {
      const sx = Math.sin(state.yaw), sz = Math.cos(state.yaw);
      // Look across the hands, not through the seated visitor's hat.
      _camGoal.lerp(_v3b.set(state.x + (sz * 3.68 + sx * .52) * boom, state.y + 2.7 - tilt * 1.85,
        state.z - (sx * 3.68 - sz * .52) * boom), counterSide);
      _lookGoal.lerp(_v3b.set(state.x + sx * 1.05, state.y + 1.12 + tilt * 1.23,
        state.z + sz * 1.05), counterSide);
    }
    if (mode === 'drive' && !reducedMotion()) {
      // Let the car rise past the horizon before the boom catches it.
      // A short extension from the damper load settles with the chassis.
      const rise = Math.min(4, Math.max(0, state.y - gY));
      _camGoal.y += 1.65 * heave - .38 * rise;
      _lookGoal.y += .64 * heave - .3 * rise;
    }
    if (seated) {
      // Orbit the place setting. Crest above the visitor only on the arc
      // where the line of sight would otherwise cross the back of the head.
      const forward = _v3.set(0, 0, 1).applyQuaternion(restSeat.orientation);
      const dx = (forward.x - Math.sin(state.yaw)) * .81;
      const dz = (forward.z - Math.cos(state.yaw)) * .81;
      _lookGoal.x += dx;
      _lookGoal.z += dz;
      _camGoal.x += dx;
      _camGoal.z += dz;
      const behind = (state.x - _camGoal.x) * forward.x + (state.z - _camGoal.z) * forward.z;
      const rise = Math.max(0, Math.min(1, (behind - .42) / .36));
      _camGoal.y += .86 * rise * rise * (3 - 2 * rise);
      // Leave the close view of the bowl for a two-shot across the counter.
      // Keep both the player's orbit and the walk camera's collision sweep.
      if (counterWide > .001) {
        const sx = Math.sin(state.yaw), sz = Math.cos(state.yaw);
        _camGoal.lerp(_v3b.set(state.x + sx * .23 + sz * 3.79, state.y + 2.01,
          state.z + sz * .23 - sx * 3.79), counterWide);
        _lookGoal.lerp(_v3b.set(state.x - sx * .31, state.y + .56, state.z - sz * .31), counterWide);
      }
    }
    if (arriveLeft > 0) {
      // Any input ends the approach. The visitor is never held for it.
      arriveLeft = keys.size || panning || stick.x || stick.y || mode !== 'walk' ? 0 : arriveLeft - dt;
    }
    if (boarding) {
      const hold = mode === 'drive' ? 1 - THREE.MathUtils.smoothstep(boarding.t, .56, .99)
        : THREE.MathUtils.smoothstep(boarding.t, .01, .8);
      _camGoal.lerp(boarding.cam, hold);
      _lookGoal.lerp(boarding.look, hold);
      if (mode === 'walk') {
        const { t, side, origin } = boarding;
        const offset = side * 2.65 * Math.sin(t * Math.PI);
        _camGoal.x += offset * Math.cos(origin.yaw);
        _camGoal.z -= offset * Math.sin(origin.yaw);
      }
    }
    const camSmooth = arriveLeft > 0 ? 1 - Math.exp(-1.7 * Math.min(dt, .055)) : snapWalk || reducedMotion() ? 1 :
      shoulderView ? 1 - Math.exp(-(panning ? 24 : 6.5) * Math.min(dt, .055)) : Math.min(1, dt * 6.5);
    snapWalk = false;
    // An obstructed goal would otherwise pull the camera back into the lintel
    // on every frame, even while both the player and the doorway stand still.
    if (resting) {
      easeSeatOrbit(_camGoal, state.y + eye);
      const radius = Math.hypot(_camGoal.x - state.x, _camGoal.z - state.z);
      _lookGoal.y -= .28 * (1 - THREE.MathUtils.smoothstep(radius, 1, 3));
    }
    if (mode === 'walk') constrainWalkCamera(_camGoal, state.y + eye);
    if (!shoulderView && mode === 'walk' && backDist < 1.2) camera.position.copy(_camGoal);
    else {
      // Limit a sudden retraction at a corner. The safety test below can
      // still pull the camera in further if an intervening wall requires it.
      const step = (shoulderView || resting) && camSmooth < 1
        ? Math.min(camSmooth, (resting ? 13 : 17) * dt / Math.max(.01, camera.position.distanceTo(_camGoal))) : camSmooth;
      camera.position.lerp(_camGoal, step);
    }
    orbit.target.lerp(_lookGoal, camSmooth);
    if (mode === 'walk') {
      // Smoothing can cut a corner across a post even when both endpoints are clear.
      constrainWalkCamera(camera.position, state.y + eye);
      const range = Math.hypot(camera.position.x - state.x, camera.position.z - state.z);
      if (shoulderView) {
        // Protect the actual sight line through the hair and brim, even
        // between two unobstructed poses during an abrupt turn.
        const head = _v3.set(state.x, state.y + 1.48, state.z).sub(camera.position);
        const ray = _v3b.subVectors(orbit.target, camera.position).normalize();
        head.addScaledVector(ray, -Math.max(0, ray.dot(head)));
        lensInsideAvatar = range < (lensInsideAvatar ? 1.05 : .86) &&
          head.length() < (lensInsideAvatar ? .44 : .365);
      } else lensInsideAvatar = false;
      const closeToSeat = (seated || resting) && range < (resting ? .68 : .46) && camera.position.y < state.y + 1.6;
      if (shoulderView ? lensInsideAvatar : seated || resting ? closeToSeat : range < 1.85) {
        humanAvatar.visible = false;
      }
    }
    if (mode==='walk' && eyeView) {
      humanAvatar.visible=false;
      const moving=state.grounded && !restSeat && !reducedMotion();
      stride+=Math.abs(state.speed)*dt*3.3;
      const sway=moving?Math.min(1,Math.abs(state.speed)*.4)*.021:0;
      camera.position.set(state.x,state.y+eye+.13+Math.sin(stride*2)*sway,state.z);
      orbit.target.set(state.x+Math.sin(state.yaw)*Math.cos(pitch)*4,
        camera.position.y+Math.sin(pitch)*4,state.z+Math.cos(state.yaw)*Math.cos(pitch)*4);
    }
    camera.lookAt(orbit.target);

    // 更新底部 HUD 读数（脏检查零冗余 DOM 写入）
    const kmh = Math.round(Math.abs(state.speed) * 3.6);
    const speedStr = mode === 'drive' ? `${kmh} km/h` : (kmh > 2 ? t('play.walkMoving') : t('play.walkIdle'));
    const curParcelId = parcelIdOf(state.x, state.z);
    const parcelStr = `Plot ${curParcelId}`;
    let hudChanged = previousCount !== lastHudCpText || !!gain;
    if (speedStr !== lastHudSpeedText) {
      lastHudSpeedText = speedStr;
      $speedVal.textContent = speedStr;
      hudChanged = true;
    }
    if (parcelStr !== lastHudParcelText) {
      lastHudParcelText = parcelStr;
      $parcelVal.textContent = parcelStr;
      hudChanged = true;
    }
    if (hudChanged && typeof onHudUpdate === 'function') {
      onHudUpdate({
        mode,
        speedText: speedStr,
        parcelId: curParcelId,
        checkpointsText: lastHudCpText,
        pickedUp: gain?.count ?? 0, pickupOrigin: gain?.origin,
      });
    }
  }

  function handleKeyDown(e) {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target?.isContentEditable;
    if (typing || e.defaultPrevented || e.target?.closest?.('[role="dialog"], [role="tablist"]')) return false;
    if (e.target?.closest?.('button, a') && ['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.code)) return false;

    if (e.key === 'Tab' && e.target?.id === 'view' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      togglePlayBuild();
      return true;
    }
    if (mode === 'build') return false;

    if (e.code === 'KeyF') {
      e.preventDefault();
      // There is no car to board inside a room.
      if (!e.repeat && !interior) setMode(mode === 'drive' ? 'walk' : 'drive');
      return true;
    }
    if (publicUi && e.code === 'KeyV' && mode === 'walk' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (interior) interior.manual = true;
      if (!e.repeat && !restSeat?.passage) setEyes(!eyeView);
      return true;
    }
    if (e.code === 'KeyC') {
      e.preventDefault();
      if (typeof onCustomizeAvatar === 'function') {
        onCustomizeAvatar();
        return true;
      }
      const pal = cycleHumanAvatarPalette();
      onToast('Avatar', pal.name, 'info', 1600);
      return true;
    }
    if (e.key === 'Escape' && (!publicUi || mode === 'drive')) {
      e.preventDefault();
      setMode(publicUi ? 'walk' : 'build');
      return true;
    }
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight'].includes(e.code)) {
      e.preventDefault();
      keys.add(e.code);
      return true;
    }
    return false;
  }

  function handleKeyUp(e) {
    keys.delete(e.code);
  }

  function handleBlur() {
    keys.clear();
  }

  addEventListener('keyup', handleKeyUp);
  addEventListener('blur', handleBlur);
  const unsubLang = onLangChange(refreshPlayLocale);

  function dispose() {
    endBoarding();
    removeEventListener('keyup', handleKeyUp);
    removeEventListener('blur', handleBlur);
    if (typeof unsubLang === 'function') unsubLang();
    if (typeof unsubNodeMutated === 'function') unsubNodeMutated();
    restorePickups();
    releaseDrivenVehicle();
    hideParkedVehicles();
    parked.clear();
    humanAvatar.removeFromParent();
    spray.dispose();
    disposeAvatar(humanAvatar);
    if (fallbackCar) {
      fallbackCar.removeFromParent();
      disposeAvatar(fallbackCar);
      fallbackCar = null;
    }
    parcelGrid.removeFromParent();
    parcelGrid.geometry?.dispose?.();
    parcelGrid.material?.dispose?.();
    orbit.removeEventListener?.('start',interruptPullback);
    if (parkingGuide) {
      parkingGuide.hide();
      parkingGuide.removeFromParent();
      parkingGuide.geometry.dispose();
      parkingGuide.material.dispose();
    }
    sounds.dispose();
    touch.remove();
    hudRoot.remove();
  }

  return {
    beginWalk,
    prepareWheelSpray: () => reducedMotion() ? null : spray.prepare(),
    // Shared contact for tyres and shoes on ground, decks and ramp faces.
    // surfaceAt(x, z, feetY?) and contactPose(x, z, yaw, halfLength,
    // halfWidth, feetY?) return the foothold; pass the body's own height as
    // feetY so a pad hung overhead is not taken as its support.
    surfaceAt: supportY, contactPose, alignVehicle,
    walkDeck, panWalk, setPanning, zoomWalk, stickStart, stickMove, stickEnd, getTour, getWorks, standSpot, inFirstPerson:()=>eyeView && mode==='walk',
    prefersEyes:()=>eyeView,
    toggleEyes:()=>mode==='walk' && !restSeat?.passage ? setEyes(!eyeView) : eyeView,
    visit,
    focusOnFoot,
    getMode: () => mode,
    isPlaying: () => mode !== 'build',
    setMode,
    togglePlayBuild,
    resetVisitorVehicles,
    setParcelGridVisible,
    isParcelGridVisible: () => gridVisible,
    showAttributionCard,
    handleKeyDown,
    update,
    rebuildColliders,
    markNodeDirty,
    setHumanAvatarPalette,
    cycleHumanAvatarPalette,
    randomizeHumanAvatarPalette,
    setHumanAvatarHeadwear,
    getHumanAvatarConfig: () => humanAvatar.userData.avatarApi.getConfig(),
    counterHeight,
    shareArrival,
    visibleVehicleId: () => mode === 'drive' && !humanAvatar.userData.suppressedByWardrobe ? drivenNodeId : null,
    // Keep the local pickup point discoverable while the other visitor
    // drives. Never replace a vehicle the observer has moved or parked.
    pickupGuide(id, rec) {
      if (!publicUi || parked.has(id) || drivenNodeId === id || rec.motion || rec.json.parent) return null;
      const bay = makeParkingGuide();
      bay.name = 'nearby-pickup';
      bay.show({rec, pos:rec.group.position, yaw:rec.group.rotation.y, bay:true});
      scene.add(bay);
      return bay;
    },
    pickupInReach(pos) {
      return Math.hypot(pos.x - state.x, pos.z - state.z) <= boardReach + 1.5;
    },
    setCounterCompany(value) { counterCompany = value; },
    isWalkingInWorld: () => mode === 'walk' && !interior && !restSeat?.passage && !humanAvatar.userData.suppressedByWardrobe,
    setInterior, inInterior: () => !!interior,
    getHumanAvatar: () => humanAvatar,
    setRestSeat(next) { if(!restSeat?.passage)setRestSeat(next); },
    passageSeat, landOnDeck,
    setLifeHands(holding, pending = false) { lifeHolding = holding; reaching = pending; },
    playLifeSound(note) { sounds.playNote(note, state, state); },
    getHumanPalettes: () => HUMAN_PALETTES,
    buildAgentAvatar,
    getReactions: responses.stats,
    getIndexStats: () => ({
      colliderCount: colliderCache.length,
      bucketCount: colliderBuckets.size,
      fullRebuildCount,
      incrementalUpdateCount,
      dirtyPending: dirtyNodes.size,
    }),
    dispose,
    resetWorldState() {
      leaveSeat();
      restorePickups();
      keys.clear();
      likedWorks.clear();
      collectedCheckpoints.clear();
      pickups.clear();
      terrainNodes.clear();
      seaLevel = null;
      onDeck = null;
      interior = null;
      counterCompany = null;
      pullback = null;
      boarding = null;
      padLatched = false;
      driveRest = null;
      tipSpin = 0;
      lastHudSpeedText = '';
      lastHudParcelText = '';
      lastHudCpText = '';
      lastBubbleText = '';
      lastAttrId = null;
      activeAttrKey = null;
      activeAttrData = null;
      activeAttrNodeJson = null;
      activeAttrWorldPos = null;
      indexedInitialized = false;
      dirtyNodes.clear();
      if ($cpVal) { $cpVal.textContent = ''; $cpVal.hidden = true; }
      if ($bubble) { $bubble.textContent = ''; $bubble.hidden = true; }
      if ($attrCard) $attrCard.hidden = true;
      onHudUpdate?.({ mode: 'build', speedText: '', checkpointsText: '' });
    },
    getState: () => ({ ...state, mode, interior: !!interior, drivenNodeId, loaner: mode === 'drive' && !drivenNodeId, parcelId: parcelIdOf(state.x, state.z), checkpoints: collectedCheckpoints.size, totalCheckpoints }),
  };
}
