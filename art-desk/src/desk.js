// 美术台编辑层：点选、拖拽、通用参数、一句话工单、撤销。接口见 ../CONTRACT.md。
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { SceneRuntime, Environment, partKeyOf } from './runtime.js';
import { QualityManager } from './render/quality.js';
import { createRenderPipeline } from './render/pipeline.js';
import { captureContactSheet as buildContactSheet, computePixelTelemetry, findHeroBox, projectBoxCoverage } from './render/contact-sheet.js';
import { createLightPool } from './render/light-pool.js';
import { createShadowScheduler } from './render/shadow-scheduler.js';
import { createWarmScheduler, planWarm } from './render/prewarm.js';
import { createContactShadows } from './render/contact-shadows.js';
import { syncRoadReflections } from './render/street-materials.js';
import { createBuildShow } from './render/build-show.js';
import { WEATHER_UNIFORMS } from './render/weather-uniforms.js';
import { api, setLegacyEnabled, newNodeId, getClientSessionId, setUnauthorizedHandler } from './api.js?v=20261211h';
import { createView, viewModes } from './kit/view/views.js';
import { compileWish } from './wish/compiler.js';
import { mountKitControls } from './kit-controls.js';
import { mountStudioDrawer } from './ui/studio-drawer.js';
import { createInspector } from './ui/inspector.js';
import { createCollabStage } from './collab/collab-stage.js';
import { createCollabUI } from './ui/auth-gate.js?v=20261211h';
import { createPlayMode } from './play/play-mode.js';
import { mountTourHosts } from './play/tour-hosts.js';
import { mountMachines } from './ugc/machines.js';
import { mountLife } from './ugc/life.js';
import { mountPlayerVisibility } from './ugc/player-visibility.js';
import { mountHome } from './ugc/home.js';
import { buildHumanAvatar, buildAgentAvatar, HUMAN_PALETTES, disposeAvatar } from './play/avatar-builder.js';
import { mountWorldShell } from './ugc/world-shell.js';
import { buildHandbookCatalog, createWorldWarpController } from './ugc/world-handbook.js';
import { mountPlotHud, recordFunnelEvent, recordHumanCorrection, recordPlaySample } from './ugc/plot-hud.js';
import { createLivePulseStage } from './ugc/live-pulse-stage.js';

import { loadCatalogMap } from './objects/gltf-loader.js';
import { loadWorldScene, loadWorldHead, loadWorldDelta, loadWorldWindow, diffSceneNodes, prefetchPublicScene } from './ugc/world-scene.js';
import { CHUNK_SIZE_M, isMoonTemplate } from '../tools/wishdesk-contract.mjs';
import { safeFetchJson } from './ugc/request.js';
import { writeErrorText } from './ugc/write-errors.js';
import { t } from './ugc/i18n.js';
import { mountProposalReview, projectProposal, rehearseMachines } from './ugc/proposal.js';
import { resolveWorkLink } from './ugc/work-link.js';
import { followClock, tidePhase } from './ugc/world-clock.js';
import { mountBay } from './haven/bay-visit.js';
import { mountForecast } from './ugc/forecast.js';
import { mountBasin, deckAt, indexDecks } from './haven/basin.js';

const URL_PARAMS = new URLSearchParams(location.search);
const RAW_PATH_WORLD = location.pathname.match(/^\/worlds\/([a-z0-9][a-z0-9-]{1,48})\/?$/i)?.[1] || '';
const PATH_WORLD = RAW_PATH_WORLD === 'nice-city' ? 'polite-coast' : RAW_PATH_WORLD;
const requested = PATH_WORLD || URL_PARAMS.get('world') || URL_PARAMS.get('scene') || 'polite-coast';
let SCENE_ID = /^[a-z0-9][a-z0-9-]{1,48}$/.test(requested) ? requested : 'polite-coast';
const localScene = URL_PARAMS.has('scene') && !PATH_WORLD && !URL_PARAMS.has('world');
const bootFeatures = localScene ? await safeFetchJson('/api/v4/public/features') : null;
const legacy = bootFeatures?.ok && bootFeatures.data?.publicMode === false;
setLegacyEnabled(Boolean(legacy));
const FORCE_WEBGL = URL_PARAMS.get('renderer') === 'webgl' || URL_PARAMS.get('forceWebGL') === '1';
const CLIENT_SESSION_ID = getClientSessionId();
const $ = (id) => document.getElementById(id);
let collabStage = null;
let collabUI = null;
let playMode = null;
let initialWalk = false;
let tourHosts = null;
let machines = null;
let life = null;
let nearby = null;
let home = null;
// A single local welcome on confirmed token exchange. Never publish a presence or move a live worker.
let arrival = null;
function endArrival() {
  if (arrival?.model) {
    arrival.model.removeFromParent();
    disposeAvatar(arrival.model);
    arrival.label.remove();
    markShadowsDirty();
  }
  arrival = null;
}
function tickArrival(dt) {
  if (!arrival) return;
  const a = arrival;
  if (a.owner !== worldShell.getAuthState().user?.id || a.worldSlug !== activeWorld?.slug
    || performance.now() > a.deadline) return endArrival();
  if (!a.model) {
    if (document.hidden || document.querySelector('dialog[open]') || preloaderCovers() || warpCovers()) return;
    const spot = playMode?.isWalkingInWorld() && !home?.inside() && !proposalId;
    const {x,z} = playMode.getState();
    const forward = camera.getWorldDirection(new THREE.Vector3());
    const yaw = Math.atan2(forward.x,forward.z);
    const projected = new THREE.Vector3();
    const pos = spot && playMode.standSpot(x,z,x+Math.sin(yaw+.52),z+Math.cos(yaw+.52), {
      floating:true,
      inView(px,py,pz) {
        projected.set(px,py+1,pz).project(camera);
        if (Math.abs(projected.x) < .16 || Math.abs(projected.x) > .70 || Math.abs(projected.z) > 1) return false;
        if (Math.abs(projected.y) > .60) return false;
        return Math.abs(projected.set(px,py+2.05,pz).project(camera).y) < .74;
      },
    });
    if (!pos) {
      showToast(t('pair.done'),a.name,'done');
      return endArrival();
    }
    const style = worldShell.getWardrobeState();
    a.model = buildAgentAvatar({agentId:a.agentId,paletteId:style.agentPaletteId,expression:style.agentExpression,
      accessory:style.agentAccessory,visor:'pixel',antenna:'single'});
    a.model.position.set(pos.x,pos.y,pos.z);
    a.model.rotation.y = Math.atan2(camera.position.x-pos.x,camera.position.z-pos.z);
    a.label = document.createElement('div');
    a.label.className = 'nc-companion-arrival';
    a.label.setAttribute('role','status');
    a.label.textContent = a.caption;
    a.point = new THREE.Vector3();
    a.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    a.start = performance.now();
    a.deadline = a.start + 7000;
    scene.add(a.model);
    document.body.append(a.label);
    markShadowsDirty();
  }
  if (!playMode.isWalkingInWorld() || home?.inside()) return endArrival();
  const now = performance.now();
  const k = a.reduced ? 1 : Math.min(1,(now-a.start)/320,(a.deadline-now)/320);
  a.model.scale.setScalar(1-(1-k)**3);
  a.model.userData.avatarApi?.update(dt,runtime.elapsed,{reducedMotion:a.reduced});
  const p = a.point.copy(a.model.position);
  p.y += 2.05;
  p.project(camera);
  a.label.hidden = p.z < -1 || p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1;
  if (!a.label.hidden) {
    const rect = canvas.getBoundingClientRect();
    a.label.style.left = `${rect.left+(p.x+1)*rect.width/2}px`;
    a.label.style.top = `${rect.top+(1-p.y)*rect.height/2}px`;
  }
}
const previewSignals = new Set();
let worldShell = null;
let plotHud = null;
let livePulse = null;
let playSampleAccum = 0;
const r2 = (v) => Math.round(v * 1000) / 1000;
const rad2deg = THREE.MathUtils.radToDeg;

// ---------- 渲染底座（WebGPU，无 WebGPU 或 ?renderer=webgl / 已知残缺 WebGPU 壳浏览器时安全退 WebGL2） ----------
window.__ncPreloader?.setStage?.(36, 'engine');
const canvas = $('view');
const preferWebGL = FORCE_WEBGL || /Quark|UCBrowser/i.test(navigator.userAgent || '');
const createRenderer = (forceWebGL) => {
  const r = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    forceWebGL,
    powerPreference: 'high-performance',
  });
  r.toneMapping = THREE.AgXToneMapping;
  r.shadowMap.enabled = true;
  return r;
};
let renderer = createRenderer(preferWebGL);
try {
  await renderer.init();
} catch (initError) {
  if (!preferWebGL) {
    console.warn('WebGPU init failed, falling back to WebGL2:', initError);
    renderer = createRenderer(true);
    try {
      await renderer.init();
    } catch (webglError) {
      window.__ncPreloader?.failBrowser?.();
      throw webglError;
    }
  } else {
    window.__ncPreloader?.failBrowser?.();
    throw initError;
  }
}
const isWebGPU = !!renderer.backend?.isWebGPUBackend;

// 跨机型低/中/高三档画质配置（CONTRACT.md §11）
const quality = new QualityManager();
await quality.init(renderer);
renderer.setPixelRatio(quality.getEffectiveDpr());
window.__ncPreloader?.setStage?.(62, 'world');

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
let pipeline = null;
let lightPool = null;
let lastLightBudget = { active: 0, shadowCasters: 0, totalCandidates: 0, nightLitSockets: 0 };
const env = new Environment(scene, renderer, {
  onLookChange: (look) => pipeline?.setLook(basin && !look ? basin.look : look),
  onApply: () => {
    if (lightPool) lastLightBudget = lightPool.update(runtime, camera.position, quality.preset, WEATHER_UNIFORMS.uNightFactor.value);
  },
});
env.applyQuality(quality.preset);
const world = new THREE.Group();
scene.add(world);
const runtime = new SceneRuntime(world, {
  env,
  size: Number(URL_PARAMS.get('tex')),
  onFallback: message => showBanner(message, true),
  onMaterialReady: id => { if (id === selected && !$('tune').hidden) renderInspector(); },
});
runtime.setQuality(quality.preset);
env.precipSystem.bindRoofs(runtime);
const contacts = !legacy && createContactShadows(scene, runtime, groundY);
let basin = null;
let basinId = URL_PARAMS.get('basin');
let bayVisit = null, currentTide = null;
const basinAnchor = () => basinId && runtime.nodes.get(basinId)?.content?.userData?.haven === 'basin';
function shadowPreset(preset) {
  if (!basinAnchor()) return preset;
  return {...preset, csmCascades:0, shadowSize:({high:4096,medium:2048})[preset.tier] || 1024};
}
function syncBasin() {
  const anchor = basinId && runtime.nodes.get(basinId);
  const enabled = basinAnchor();
  const resume=!!basin && enabled;
  const anchorKey=enabled ? JSON.stringify([anchor.json.transform,anchor.json.params]) : null;
  if (basin && (!enabled || basin.anchor !== anchor || basin.tier !== quality.preset.tier ||
      basin.anchorKey !== anchorKey)) {
    bayVisit?.dispose();
    bayVisit = null;
    basin.dispose();
    basin = null;
    pipeline.setLook(current?.env?.look);
  }
  if (enabled && !basin) {
    basin = mountBasin({scene,env,camera,runtime,quality,anchor,playMode,resume,
      moonBay:isMoonTemplate(activeWorld?.template?.id),commons:activeWorld?.template?.environment?.commons});
    basin.anchorKey = anchorKey;
    if (!current?.env?.look) pipeline.setLook(basin.look);
  }
  basin?.refresh();
  if (basin && !legacy && !proposalId && !bayVisit) {
    bayVisit = mountBay({T:THREE,scene,env,camera,runtime,playMode,stage:$('stage'),
      world:activeWorld, tide:()=>currentTide, machines:()=>machines, toast:showToast});
  }
}

let lastSceneRadius = 0;
// 阴影按需重画：哪张阴影图这一帧要画由调度器统一决定（render/shadow-scheduler.js）。
// ?shadows=always 或 artDesk.shadows.setMode('always') 回到每帧全画。
// 港湾（basin）自己管单张太阳阴影图的节奏，调度器不接管太阳。
const shadows = createShadowScheduler({
  scene, camera,
  getCsm: () => pipeline?.getCsm?.() ?? null,
  getSun: () => env.sun,
  sunExternal: () => !!basin,
  mode: URL_PARAMS.get('shadows') === 'always' ? 'always' : 'ondemand',
});
function markShadowsDirty() {
  shadows.invalidate();
}
pipeline = createRenderPipeline(renderer, scene, camera, quality.preset);
env.sun = pipeline.configureShadows(env.sun, quality.preset, { sceneRadius: lastSceneRadius });
markShadowsDirty();
lightPool = createLightPool(scene);
function syncQualityUI() {
  const q = quality.getQuality();
  const tierLabel = q.preset.label;
  const btn = $('quality-btn');
  if (btn) {
    btn.textContent = q.requested === 'auto' ? `自动·${tierLabel}` : tierLabel;
    btn.title = `画质：${q.requested === 'auto' ? '自动' : '手动'}（当前 ${tierLabel} / ${q.backend.toUpperCase()}）· ${q.reason}`;
  }
  for (const b of document.querySelectorAll('#quality-menu [data-quality]')) {
    b.setAttribute('aria-checked', String(b.dataset.quality === q.requested));
  }
  $('backend').textContent = `${isWebGPU ? 'WebGPU' : 'WebGL2 兜底'} · 画质 ${tierLabel}（${q.requested}）`;
}
syncQualityUI();

function applyQualityTier(preset) {
  renderer.setPixelRatio(quality.getEffectiveDpr());
  env.applyQuality(preset);
  runtime.setQuality(preset);
  env.sun = pipeline.configureShadows(env.sun, shadowPreset(preset), { sceneRadius: lastSceneRadius });
  pipeline.rebuild(preset, current?.env?.look ?? basin?.look);
  if (basin) syncBasin();
  markShadowsDirty();
  resize();
  lastLightBudget = lightPool.update(runtime, camera.position, preset, WEATHER_UNIFORMS.uNightFactor.value);
  syncQualityUI();
}
quality.addEventListener('qualitychange', (e) => {
  // Pinning the active tier changes the selector, not the lighting graph.
  if (e.detail.prevTier === e.detail.tier) {
    syncQualityUI();
    return;
  }
  applyQualityTier(e.detail.preset);
  if (e.detail.mode === 'auto' && String(e.detail.reason || '').startsWith('auto:fps-downgrade')) {
    showToast('画质保护', `已自动切至${e.detail.preset.label}画质保流畅`, 'info', 5500);
  }
});

const orbit = new OrbitControls(camera, canvas);
orbit.maxPolarAngle = Math.PI * 0.495; // 不翻到地平线以下
orbit.enableDamping = !matchMedia('(prefers-reduced-motion: reduce)').matches;
const gizmo = new TransformControls(camera, canvas);
// 手柄只在建造模式且真的挂了目标时进场景：不可见的 helper 每帧仍会被 scene.updateMatrixWorld 遍历重算
function syncGizmoHelper() {
  const helper = gizmo.getHelper();
  const want = gizmo.object !== undefined && (playMode?.getMode?.() ?? 'build') === 'build';
  if (want && !helper.parent) scene.add(helper);
  else if (!want && helper.parent) helper.removeFromParent();
}
for (const name of ['attach', 'detach']) {
  const original = gizmo[name].bind(gizmo);
  gizmo[name] = (...args) => { original(...args); syncGizmoHelper(); return gizmo; };
}

// 落点标记：点地面时出现的贴地圆环
const marker = new THREE.Mesh(
  new THREE.RingGeometry(0.22, 0.3, 48),
  new THREE.MeshBasicMaterial({ color: '#e3b15c', side: THREE.DoubleSide, depthTest: false, transparent: true, opacity: 0.95 }),
);
marker.renderOrder = 10;
marker.visible = false;
scene.add(marker);

// 选中描边：用包围盒线框（与渲染后端无关，WebGPU 下可用）
const selBox = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color('#e3b15c'));
selBox.visible = false;
scene.add(selBox);
const views = createView({ THREE, renderer, scene, camera, world, renderFinal: pipeline.render,
  hide: () => [env.sky.dome, env.precip, gizmo.getHelper(), selBox, marker, collabStage?.root].filter(Boolean) });

let framed = false;            // 首次载入后自动取景一次
let cameraTouched = false;     // 人动过镜头后不再自动取景
let hasAuthoredCamera = false; // 场景 JSON 显式带了 camera 时尊重作者构图，不被首次取景覆盖
let capturingSheet = false;    // 拍 2x2 联系表期间暂停主循环，杜绝 WebGPU swapchain 争抢
function resize() {
  const { clientWidth: w, clientHeight: h } = canvas;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
  pipeline?.onResize(Math.round(w * quality.getEffectiveDpr()), Math.round(h * quality.getEffectiveDpr()));
  // 窗口尺寸变了而人还没动过镜头且场景没写死作者机位：重新取景，免得开场画面被裁
  if (framed && !cameraTouched && !hasAuthoredCamera) frameHero();
}
orbit.addEventListener('start', () => { cameraTouched = true; placeStep = 0; });
new ResizeObserver(resize).observe(canvas);
resize();

// 每次 renderer.render(scene, …) 都会在 scene.matrixWorldAutoUpdate 为真时遍历全场景重算世界矩阵，
// 一帧里阴影各 pass、后处理各 pass 加起来几十次。出图前显式算一次，出图期间关掉自动更新，结束（含抛错）恢复。
// 级联占位灯与点光阴影相机在引擎 updateBefore / renderShadow 里自己 updateMatrixWorld，不依赖这里。
// 主相机不在场景树里（parent 为 null），引擎每次 render 单独更新它，同样先算一次再关掉。
// 只管这个出图入口；联系表、分享卡等直接调 renderer.render 的路径保持自动更新。
let firstViewWarming = false; // 首屏并发预编译在途：不出图，未就绪的管线不进 draw
function renderFrame() {
  if (firstViewWarming) return;
  const sceneAuto = scene.matrixWorldAutoUpdate;
  const cameraAuto = camera.matrixWorldAutoUpdate;
  scene.updateMatrixWorld();
  if (camera.parent === null && cameraAuto) camera.updateMatrixWorld();
  scene.matrixWorldAutoUpdate = false;
  // A planar reflector clones the incoming camera on its first render.
  // Freezing the clone also freezes its reflected pose on later frames.
  // Keep the world frozen, but let a basin's cameras update independently.
  if (!basin) camera.matrixWorldAutoUpdate = false;
  const rides = nearby?.rides;
  try {
    if (rides) for (const {cover} of rides) if (cover) cover.visible = false;
    shadows.beforeRender();
    views.render();
    shadows.afterRender();
  } finally {
    if (rides) for (const {cover} of rides) if (cover) cover.visible = true;
    scene.matrixWorldAutoUpdate = sceneAuto;
    camera.matrixWorldAutoUpdate = cameraAuto;
  }
}

const buildShow = createBuildShow({
  runtime,
  onDirtyShadow: markShadowsDirty,
  onStateChange: (running) => {
    const btn = $('build-show-btn');
    if (btn) {
      btn.textContent = running ? '停止演示' : '盖房演示';
      btn.dataset.active = String(running);
    }
  },
});
$('build-show-btn')?.addEventListener('click', () => buildShow.start());

const clock = new THREE.Timer();
let lastFrameStamp = performance.now();
let cityTime = null, forecast = null;
function applyCityHour(sample, table) {
  if (!current) return;
  forecast?.update(sample, table);
  env.cityTime = sample;
  currentTide = tidePhase(table,sample?.serverNow);
  const base = current.env ?? {};
  env.apply(sample ? {...base,time:sample.hour,weather:sample.weatherKind} : base);
}
let budgetTick = 0, savedLens = null;
// 加载遮罩不透明地盖着时只推进逻辑、不出图：那些帧没人看得见。startWorld 在 done() 之前
// 显式 renderFrame() 出首帧，遮罩开始淡出（is-leaving）起主循环照常出图。
// 遮罩期间的帧也不计入自动画质：加载期的长任务不代表设备稳态帧时。
const preloaderEl = $('nc-preloader');
const preloaderCovers = () => !!preloaderEl && !preloaderEl.hidden && !preloaderEl.classList.contains('is-leaving');
const worldWarp = !legacy ? createWorldWarpController({ mountEl: document.body }) : null;
const warpCovers = () => Boolean(worldWarp?.isCovering());
const stageCovers = () => preloaderCovers() || warpCovers();
renderer.setAnimationLoop(() => {
  if (capturingSheet || savedLens || firstViewWarming) return;
  const covered = stageCovers();
  const now = performance.now();
  const rawFrameMs = now - lastFrameStamp;
  lastFrameStamp = now;
  if (!covered) quality.recordFrame(rawFrameMs, now, playMode?.getMode() === 'drive');
  clock.update(now);
  const dt = Math.min(clock.getDelta(), 0.1);
  cityTime?.tick();
  bayVisit?.step(dt);
  const night = env.cityTime ? Number(env.cityTime.night) : WEATHER_UNIFORMS.uNightFactor.value;
  if (playMode?.isPlaying()) {
    playMode.update(dt, runtime.elapsed, night);
    tourHosts?.update(dt, runtime.elapsed);
  } else {
    tourHosts?.update(dt, runtime.elapsed);
    orbit.update();
    keepAboveTerrain();
    playMode?.update(dt, runtime.elapsed, night);
  }
  home?.tick(night);
  drawWorld(dt, !covered);
});

// Deterministic local camera advance for creators recording a sequence. Use the
// same scene, simulations and passes. No player movement, play credit or edits.
function exposeFrame(pos, target, fov, dt, fStop=0, roll=0) {
  if (![pos,target].every(v => Array.isArray(v) && v.length===3 && v.every(Number.isFinite)) ||
      !Number.isFinite(roll) || Math.abs(roll)>.5 ||
      !Number.isFinite(fov) || !Number.isFinite(dt) || dt<0 || dt>.1 || fov<12 || fov>110)
    throw new RangeError('Invalid lens or time step');
  savedLens ??= {p:camera.position.clone(), t:orbit.target.clone(), fov:camera.fov};
  bayVisit?.step(dt);
  camera.position.set(...pos);
  orbit.target.set(...target);
  camera.fov=fov;
  pipeline.setLens(camera.position.distanceTo(orbit.target),fStop);
  camera.lookAt(orbit.target);
  if(roll)camera.rotateZ(roll);
  camera.updateProjectionMatrix();
  tourHosts?.layoutCaption();
  shadows.forceAll(); // 摆好机位出图：这一帧所有阴影都重画
  drawWorld(dt);
}

function releaseLens() {
  if (!savedLens) return;
  camera.position.copy(savedLens.p);
  orbit.target.copy(savedLens.t);
  camera.fov=savedLens.fov;
  camera.lookAt(orbit.target);
  camera.updateProjectionMatrix();
  pipeline.setLens();
  tourHosts?.layoutCaption();
  savedLens=null;
  lastFrameStamp=performance.now();
  clock.update(lastFrameStamp);
}
function drawWorld(dt, present = true) {
  // 远近裁面跟着镜头距离走：凑近摆小物件不被裁，拉远看整片开放世界也不被切
  const camDist = camera.position.distanceTo(orbit.target);
  const near = Math.min(Math.max(camDist / 400, 0.05), 2), far = Math.max(camDist * 20, 4000);
  if (Math.abs(camera.near - near) > near * 0.1 || camera.far !== far) { camera.near = near; camera.far = far; camera.updateProjectionMatrix(); }
  env.tick(dt, camera.position, orbit.target); // 天穹跟镜头、GPU 降水、雾随距离放宽
  // Sample the actuators, move each craft and instrument once, then
  // light the resulting surfaces and cast their ripples at the same time.
  basin?.react(runtime.elapsed+dt, bayVisit?.visuals(runtime.elapsed+dt) ?? machines?.signals);
  if (!basin) env.follow(orbit.target, camDist);
  if (marker.visible) marker.scale.setScalar(Math.max(1, camera.position.distanceTo(marker.position) / 25)); // 远看也看得见落点
  runtime.tick(dt, camera);
  basin?.tick(runtime.elapsed, !!savedLens);
  nearby?.tick(dt, runtime.elapsed);
  if (arrival) tickArrival(dt);
  syncRoadReflections(runtime, camera, nearby?.rides);
  life?.tick();
  if (contacts) contacts.update(camera, playMode?.getMode() === 'walk' ? playMode.getHumanAvatar() : null, nearby?.rides);
  lightPool.trackMobile();
  buildShow.update(dt);
  collabStage?.tick(dt);
  livePulse?.tick(dt);
  if (wardrobePreview.open && wardrobePreview.agent) {
    wardrobePreview.agent.userData?.avatarApi?.update?.(dt, runtime.elapsed, {
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    });
  }
  // A private room's position is nobody's business: no play samples from inside one.
  if (!legacy && playMode?.isPlaying() && !home?.inside()) {
    playSampleAccum += dt;
    if (playSampleAccum >= 3.0) {
      playSampleAccum = 0;
      const st = playMode.getState();
      recordPlaySample({
        world_slug: SCENE_ID,
        mode: st.mode,
        parcel_id: st.parcelId,
        pos: [r2(st.x), r2(st.y), r2(st.z)],
        speed: r2(st.speed),
        checkpoints: st.checkpoints,
      });
    }
  }
  if ((budgetTick & 63) === 7) followWarm();
  if ((budgetTick++ & 15) === 0) lastLightBudget = lightPool.update(runtime, camera.position, quality.preset, WEATHER_UNIFORMS.uNightFactor.value);
  if (selected && runtime.nodes.get(selected)) selBox.box.setFromObject(partMesh() || runtime.nodes.get(selected).group);
  placeObjbar();
  if (present) renderFrame();
}

// ---------- 场景状态 ----------
let rev = -1;
let current = null;      // 当前场景 JSON（与服务端同步）
let selected = null;     // 选中节点 id
let draggingNodeId = null; // 当前本地正在拖拽的节点 id（用于软锁上报）
const FIXED_KINDS = new Set(['ground', 'terrain']); // 只当落点、不挂拖拽手柄的大地
let hit = null;          // 最近一次点击的落点 { point, normal, nodeId, part }
let selectedPart = null; // 选中物体里点中的那个部件（网格）
let cameraInited = false;

// 取景：沿当前机位方向退到刚好把目标框进画面（窄屏也不裁掉）；不传目标＝全场
function frameAll(target = world) {
  const box = new THREE.Box3().setFromObject(target);
  if (box.isEmpty()) return;
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const dir = camera.position.clone().sub(orbit.target);
  if (dir.lengthSq() < 1e-4) dir.set(0.65, 0.34, 0.68);
  dir.normalize();
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const dist = sphere.radius / Math.sin(Math.min(vfov, hfov) / 2) * 0.96;
  orbit.target.copy(sphere.center);
  camera.position.copy(sphere.center).addScaledVector(dir, dist);
  camera.near = Math.min(Math.max(dist / 400, 0.05), 2);
  camera.far = Math.max(dist * 20, 4000);
  camera.updateProjectionMatrix();
}

// 电影级自动取景：主体占画幅 30%–60% 且保留地平线与天穹；
// 在有地形的场景上探测 8 个方位并做视线遮挡射线检测，绝不把镜头停在松树后面！
const _probeRay = new THREE.Raycaster();
const _probePos = new THREE.Vector3();
const _probeDir = new THREE.Vector3();
const AZIMUTH_OFFSETS = [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, Math.PI];

function isUnderTarget(obj, target) {
  if (!target) return false;
  for (let o = obj; o; o = o.parent) if (o === target) return true;
  return false;
}

function frameHero(target = null) {
  const box = target ? new THREE.Box3().setFromObject(target) : findHeroBox(runtime, world, selected);
  if (box.isEmpty()) { frameAll(world); return; }
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const size = box.getSize(new THREE.Vector3());
  const dir = camera.position.clone().sub(orbit.target);
  if (dir.lengthSq() < 1e-4) dir.set(0.65, 0.34, 0.68);
  dir.normalize();

  const horiz = Math.hypot(dir.x, dir.z);
  const elev = Math.asin(THREE.MathUtils.clamp(dir.y, -0.99, 0.99));
  const targetElev = THREE.MathUtils.clamp(elev, THREE.MathUtils.degToRad(14), THREE.MathUtils.degToRad(28));
  const baseYaw = horiz > 1e-3 ? Math.atan2(dir.x, dir.z) : Math.PI * 0.22;

  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
  const r = Math.max(sphere.radius, 0.6);
  const dist = (r / Math.sin(Math.min(vfov, hfov) / 2)) * 1.18;
  const aim = sphere.center.clone();
  aim.y += Math.min(size.y * 0.08, r * 0.12);

  // 检查地形树木/山石是否挡在镜头与主角之间，优先选视线完全通透的方位
  const hasTerrain = [...runtime.nodes.values()].some((rec) => !!rec.content?.userData.heightAt);
  let bestPos = null;
  let bestClearance = -1;

  for (const dYaw of (hasTerrain ? AZIMUTH_OFFSETS : [0])) {
    const yaw = baseYaw + dYaw;
    const candDir = new THREE.Vector3(
      Math.sin(yaw) * Math.cos(targetElev),
      Math.sin(targetElev),
      Math.cos(yaw) * Math.cos(targetElev),
    ).normalize();
    _probePos.copy(aim).addScaledVector(candDir, dist);
    const gy = groundY(_probePos.x, _probePos.z);
    if (gy !== null && _probePos.y < gy + 2.2) _probePos.y = gy + 2.2;

    if (!hasTerrain) { bestPos = _probePos.clone(); break; }

    _probeDir.copy(aim).sub(_probePos);
    const segLen = _probeDir.length();
    if (segLen < 0.1) continue;
    _probeDir.divideScalar(segLen);
    _probeRay.set(_probePos, _probeDir);
    _probeRay.near = 0.2;
    _probeRay.far = segLen * 0.78;
    const blockers = _probeRay.intersectObject(world, true).filter((h) => {
      if (!h.object.visible) return false;
      if (target && isUnderTarget(h.object, target)) return false;
      const nid = SceneRuntime.nodeIdOf(h.object);
      const kind = nid ? runtime.nodes.get(nid)?.json?.kind : null;
      return kind === 'terrain';
    });
    if (!blockers.length) {
      bestPos = _probePos.clone();
      break;
    }
    const clearance = blockers[0].distance;
    if (clearance > bestClearance) {
      bestClearance = clearance;
      bestPos = _probePos.clone();
    }
  }

  orbit.target.copy(aim);
  camera.position.copy(bestPos || aim.clone().add(new THREE.Vector3(dist * 0.65, dist * 0.35, dist * 0.68)));
  keepAboveTerrain();
  camera.near = Math.min(Math.max(dist / 400, 0.05), 2);
  camera.far = Math.max(dist * 20, 4000);
  camera.updateProjectionMatrix();
}

let activeWorld = null;
let adoptedRev = 0;
let publicSyncInFlight = null;
let viewerEpoch = 0;
const proposalId = !legacy && URL_PARAMS.get('proposal');

function focusLiveTarget({ nodeIds = [], center = null, parcelId = '', stroll = playMode?.isPlaying() } = {}) {
  for (let i = nodeIds.length - 1; i >= 0; i--) {
    const rec = runtime.nodes.get(nodeIds[i]);
    if (rec?.group) {
      if (playMode?.isPlaying()) playMode.setMode('build');
      if (stroll && playMode?.visit(nodeIds[i], { board: false })) {
        cameraTouched = true;
        plotHud?.setNearbyWork?.(nodeIds[i]);
        worldShell?.noteVisit?.(nodeIds[i]);
        return true;
      }
      frameHero(rec.group);
      cameraTouched = true;
      plotHud?.updateFocus?.(nodeIds[i]);
      plotHud?.setActiveWork?.(nodeIds[i]);
      worldShell?.noteVisit?.(nodeIds[i]);
      renderFrame();
      return true;
    }
  }
  let tx = null;
  let ty = null;
  let tz = null;
  if (Array.isArray(center) && center.length >= 3 && center.every(Number.isFinite)) {
    [tx, ty, tz] = center;
  } else if (typeof parcelId === 'string') {
    const m = /^p_(-?\d+)_(-?\d+)$/.exec(parcelId.trim());
    if (m) {
      tx = (Number(m[1]) + 0.5) * 16;
      tz = (Number(m[2]) + 0.5) * 16;
      ty = groundY(tx, tz) ?? 0;
    }
  }
  if (tx === null || tz === null) return false;
  if (playMode?.isPlaying()) playMode.setMode('build');
  const focusY = Number.isFinite(ty) ? ty + 1.5 : (groundY(tx, tz) ?? 0) + 1.5;
  orbit.target.set(tx, focusY, tz);
  camera.position.set(tx + 14, focusY + 11, tz + 14);
  orbit.update();
  cameraTouched = true;
  plotHud?.updateFocus?.([tx, focusY, tz]);
  renderFrame();
  return true;
}

const streamRequested = !legacy && URL_PARAMS.get('stream') === '1'
  && !proposalId && !URL_PARAMS.get('work') && !URL_PARAMS.get('plot');
function interestPoint() {
  // A private room is far from every map; streaming keeps following the building it belongs to.
  const anchor = home?.anchor();
  if (anchor) return anchor;
  const player = playMode?.getState();
  return player && player.mode !== 'build' ? player : orbit.target;
}
function followPublicWindow(epoch) {
  let cell = '';
  const timer = setInterval(() => {
    if (viewerEpoch !== epoch) { clearInterval(timer); return; }
    if (document.hidden || publicSyncInFlight || activeWorld?.visibility !== 'open') return;
    const { x, z } = interestPoint();
    const key = Math.floor(x / CHUNK_SIZE_M) + ',' + Math.floor(z / CHUNK_SIZE_M);
    if (key === cell) return;
    refreshPublicWorldDelta(null, null, { x, z }).then(result => {
      if (!result.error) cell = key;
    });
  }, 500);
}

async function refreshPublicWorldDelta(build = null, pulse = null, move = null) {
  if (legacy || proposalId || activeWorld?.visibility !== 'open') return { updated: false, changedIds: [] };
  if (publicSyncInFlight) return publicSyncInFlight;
  const epoch = viewerEpoch;
  publicSyncInFlight = (async () => {
    try {
      let latestWorld = { ...activeWorld };
      const pulseRev = Number(pulse?.publishedRev ?? build?.rev);
      try {
        const head = move ? null : await loadWorldHead(activeWorld.slug);
        if (head && typeof head === 'object') {
          const headRev = Number(head.publishedRev);
          if (Number.isFinite(headRev)) latestWorld.publishedRev = Math.max(latestWorld.publishedRev || 1, headRev);
        }
      } catch {
        if (Number.isFinite(pulseRev)) latestWorld.publishedRev = Math.max(latestWorld.publishedRev || 1, pulseRev);
      }
      if (Number.isFinite(pulseRev)) latestWorld.publishedRev = Math.max(latestWorld.publishedRev || 1, pulseRev);
      if (viewerEpoch !== epoch) return { updated: false, changedIds: [] };

      const authenticated = Boolean(worldShell?.getAuthState?.().authenticated);
      const position = move || interestPoint();
      const deltaRes = streamRequested
        ? await loadWorldWindow(latestWorld, { x: position.x, z: position.z, prevScene: current })
        : await loadWorldDelta(latestWorld, authenticated, { sinceRev: adoptedRev, prevScene: current });
      if (viewerEpoch !== epoch) return { updated: false, changedIds: [] };
      if (deltaRes.mode === 'noop') {
        adoptedRev = Math.max(adoptedRev, deltaRes.rev || adoptedRev);
        return { updated: false, rev: adoptedRev, changedIds: [] };
      }

      const nextScene = deltaRes.scene;
      const nextRev = deltaRes.rev || latestWorld.publishedRev || rev;
      let changedIds = [];
      let removedIds = [];
      if (deltaRes.mode === 'delta') {
        changedIds = deltaRes.upsertNodes.map((n) => n?.id).filter(Boolean);
        removedIds = deltaRes.removeIds;
      } else {
        const diff = diffSceneNodes(current, nextScene);
        changedIds = [...diff.addedIds, ...diff.updatedIds];
        removedIds = diff.removedIds;
      }

      if (changedIds.length || removedIds.length || nextRev > rev) {
        const deltaPayload = deltaRes.mode === 'delta'
          ? { mode: 'delta', upsertNodes: deltaRes.upsertNodes, removeIds: deltaRes.removeIds }
          : null;
        await adopt({ rev: nextRev, scene: nextScene, skipAutoFrame: true, delta: deltaPayload });
        if (viewerEpoch !== epoch) return { updated: false, changedIds: [] };
        if (warmState?.epoch === epoch) warmPlayMaterials(epoch);
        activeWorld = { ...latestWorld, publishedRev: nextRev };
        plotHud?.refreshLandmark?.();
        if (!move && changedIds.length && !playMode?.isPlaying()) {
          buildShow.start({ nodeIds: changedIds });
        }
      }

      if (move) return { updated: true, rev: nextRev, changedIds };
      const who = build?.agentName || build?.agentId || latestWorld.name || latestWorld.slug;
      const rawTitle = build?.summary || build?.title;
      const cleanTitle = rawTitle && rawTitle !== 'true' ? String(rawTitle) : '';
      const detail = cleanTitle || (build?.parcelId ? t('toast.updatedPlot', { id: build.parcelId }) : t('toast.syncedRev', { rev: nextRev }));
      const focusAction = (changedIds.length || build?.center || build?.parcelId)
        ? {
            label: t('toast.flyToSee'),
            onClick: () => focusLiveTarget({ nodeIds: changedIds, center: build?.center, parcelId: build?.parcelId }),
          }
        : null;
      showToast(who, String(detail).slice(0, 72), 'done', 6000, focusAction);
      return { updated: true, rev: nextRev, changedIds };
    } catch (err) {
      console.warn('[art-desk] 公网场景实时增量同步失败:', err);
      return { updated: false, changedIds: [], error: err?.message || String(err) };
    } finally {
      if (viewerEpoch === epoch) publicSyncInFlight = null;
    }
  })();
  return publicSyncInFlight;
}

async function pull({ notifyLive = false } = {}) {
  const res = await api.scene(SCENE_ID);
  if (res.status === 422) {
    const d = res.data || {};
    showBanner(`场景文件坏了：${d.error || '无法解析'}（第 ${d.line ?? '?'} 行，第 ${d.column ?? '?'} 列）。画面保留上一次可用的场景，修好文件后自动恢复。`, true);
    if (!current) {
      const lg = await api.scene(SCENE_ID, true);
      if (lg.ok) await adopt(lg.data);
    }
    return;
  }
  if (!res.ok) { showBanner(`读不到场景（HTTP ${res.status}）。本地服务没起？`); return; }
  hideBanner();
  const diff = current ? diffSceneNodes(current, res.data.scene) : { addedIds: [], updatedIds: [], removedIds: [] };
  const changedIds = [...diff.addedIds, ...diff.updatedIds];
  await adopt(res.data);
  if (notifyLive && changedIds.length) {
    if (!playMode?.isPlaying()) buildShow.start({ nodeIds: changedIds });
    showToast(t('toast.liveSyncBadge'), t('toast.syncedRev', { rev: res.data.rev }), 'done', 5000, {
      label: t('toast.flyToSee'),
      onClick: () => focusLiveTarget({ nodeIds: changedIds }),
    });
  }
}

function showCredits() {
  const list = [...new Set([...runtime.nodes.values()].map((rec) => rec.content?.userData.credit).filter(Boolean))];
  $('credits').hidden = !list.length;
  $('credits').textContent = list.join(' ｜ ');
}

async function adopt({ rev: r, scene: s, skipAutoFrame = false, delta = null }) {
  // 许愿长出来的整组（顶层 group）是新的：载入后飞过去，开放世界里一眼看到结果
  const prevScene = current;
  const before = prevScene ? new Set(prevScene.nodes.map((n) => n.id)) : null;
  const grown = before ? s.nodes.filter((n) => n.kind === 'group' && !n.parent && !before.has(n.id)).map((n) => n.id) : [];
  $('sm-title').textContent = `换底子 · 现在是「${s.name || s.id}」`;
  const useDelta = Boolean(delta?.mode === 'delta' && prevScene && typeof runtime.applyDelta === 'function');
  if (!useDelta) {
    env.apply(s.env);
    if (Number.isFinite(s.env?.wind)) WEATHER_UNIFORMS.uWindStrength.value = s.env.wind;
  }
  if (!cameraInited && s.camera?.pos && s.camera?.target) {
    camera.position.set(...s.camera.pos);
    orbit.target.set(...s.camera.target);
    camera.fov = s.camera.fov || 45;
    camera.lookAt(orbit.target);
    camera.updateProjectionMatrix();
    cameraInited = true;
    hasAuthoredCamera = true;
  }
  if (useDelta) {
    await runtime.applyDelta({
      upsertNodes: delta.upsertNodes,
      removeIds: delta.removeIds,
      allNodes: s.nodes,
    });
  } else {
    await runtime.apply(s);
    const sb = new THREE.Box3().setFromObject(world);
    if (!sb.isEmpty()) {
      const sp = new THREE.Sphere();
      sb.getBoundingSphere(sp);
      lastSceneRadius = sp.radius;
      env.sun = pipeline.configureShadows(env.sun, shadowPreset(quality.preset), { sceneRadius: lastSceneRadius });
    }
  }
  current = s;
  if (!useDelta) cityTime?.tick(true);
  rev = r;
  if (Number.isFinite(r)) adoptedRev = r;
  $('rev').textContent = `rev ${rev}`;
  markShadowsDirty();
  lastLightBudget = lightPool.update(runtime, camera.position, quality.preset, WEATHER_UNIFORMS.uNightFactor.value);
  if (!framed) { framed = true; if (!cameraTouched && !hasAuthoredCamera) frameHero(); }
  else if (!skipAutoFrame && grown.length) { const rec = runtime.nodes.get(grown.at(-1)); if (rec) { frameHero(rec.group); cameraTouched = true; } }
  showCredits();
  if (selected && !runtime.nodes.has(selected)) select(null);
  else { renderInspector(); studio?.syncSelection(); }
  indexDecks(runtime);
  if ((basinId || basin) && playMode) {
    if (useDelta && !!basin !== !!basinAnchor())
      env.sun = pipeline.configureShadows(env.sun, shadowPreset(quality.preset), { sceneRadius:lastSceneRadius });
    syncBasin();
  }
  if (!$('history').hidden) refreshHistory();
}

// 发一批操作；结构化 409 友好提示冲突对象与队友，普通 baseRev 过期拉新重放
function formatConflictMessage(data) {
  const namesById = new Map((current?.nodes || []).map((n) => [n.id, n.name || n.kind || n.id]));
  const authors = Array.isArray(data?.byAuthor) ? data.byAuthor : [];
  if (authors.length) {
    const parts = authors.map((a) => {
      const who = a.authorName || a.authorId || '队友';
      const nodes = (a.nodes || []).slice(0, 3).map((id) => namesById.get(id) || id).join('、');
      return `${who} 刚改过${nodes ? `「${nodes}」` : '相关物体'}${a.rev != null ? `（rev ${a.rev}）` : ''}`;
    });
    return `编辑冲突未写入：${parts.join('；')}。已同步最新画面，请确认后再试。`;
  }
  const ids = Array.isArray(data?.conflictNodes) ? data.conflictNodes : [];
  if (ids.length) {
    const nodes = ids.slice(0, 3).map((id) => namesById.get(id) || id).join('、');
    return `编辑冲突未写入：「${nodes}」刚被队友修改，已同步最新画面，请确认后再试。`;
  }
  return '场景刚刚被其他人更新，已同步最新画面，请重试。';
}

async function send(label, ops) {
  if (!legacy) return false;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await api.ops({ sceneId: SCENE_ID, baseRev: rev, label, source: 'desk', ops });
    if (res.ok) { rev = res.data.rev; $('rev').textContent = `rev ${rev}`; await pull(); return res.data; }
    if (res.status === 409) {
      const hasStructuredConflict = Boolean(res.data?.conflictNodes?.length || res.data?.byAuthor?.length);
      if (hasStructuredConflict) {
        const msg = formatConflictMessage(res.data);
        await pull();
        showBanner(msg);
        return false;
      }
      await pull();
      continue;
    }
    showBanner(`操作被拒：${res.data?.error || res.status}`);
    await pull();
    return false;
  }
  showBanner('连续冲突，操作未写入，请重试。');
  return false;
}

// ---------- 漫步时拖拽转镜头、滚轮调远近 ----------
// 第三人称与第一人称共用：拖拽转身并俯仰，滚轮推到最近进第一人称。
// 触屏：左下半屏按下就地出摇杆，其余位置拖动转视角，两根手指互不抢。
let gaze = null, thumb = null;
canvas.addEventListener('pointerdown', (e) => {
  if (legacy || e.button !== 0 || !playMode?.isPlaying()) return;
  const rect = canvas.getBoundingClientRect();
  if (thumb === null && e.pointerType !== 'mouse' &&
      e.clientX - rect.left < rect.width * .5 && e.clientY - rect.top > rect.height * .42) {
    thumb = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    playMode.stickStart(e.clientX, e.clientY);
    return;
  }
  if (gaze || playMode.getMode() !== 'walk') return;
  gaze = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
  try { canvas.setPointerCapture(e.pointerId); } catch {}
});
canvas.addEventListener('pointermove', (e) => {
  if (thumb === e.pointerId) return playMode.stickMove(e.clientX, e.clientY);
  if (gaze?.id !== e.pointerId) return;
  const dx = e.clientX - gaze.x, dy = e.clientY - gaze.y;
  if (!gaze.moved && Math.hypot(dx, dy) <= 4) return; // 留给点选
  if (!gaze.moved) { gaze.moved = true; playMode.setPanning(true); }
  playMode.panWalk(dx, dy);
  gaze.x = e.clientX; gaze.y = e.clientY;
});
const endGaze = (e) => {
  if (thumb === e.pointerId) { thumb = null; playMode?.stickEnd(); return; }
  if (gaze?.id !== e.pointerId) return;
  gaze = null;
  playMode?.setPanning(false);
};
canvas.addEventListener('pointerup', endGaze);
canvas.addEventListener('pointercancel', endGaze);
canvas.addEventListener('lostpointercapture', endGaze);
canvas.addEventListener('wheel', (e) => {
  if (legacy || playMode?.getMode() !== 'walk') return;
  e.preventDefault();
  playMode.zoomWalk(e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY);
}, { passive: false });

// ---------- 点选 ----------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let downAt = null;
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || gizmo.dragging) return;
  const moved = Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]);
  downAt = null;
  if (moved > 4) return; // 那是在转镜头
  const rect = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  // 骨骼动画网格的包围球停在绑定姿势，不重算就点不中（例：小东京屋顶招财猫）
  world.traverse((o) => { if (o.isSkinnedMesh) { o.computeBoundingSphere(); o.computeBoundingBox(); } });
  const hits = ray.intersectObject(world, true).filter((h) => h.object.visible);
  if (!legacy && playMode?.isPlaying()) {
    if (hits.length) {
      const id = SceneRuntime.nodeIdOf(hits[0].object);
      playMode.focusOnFoot(id, hits[0].point);
      worldShell?.noteVisit?.(id);
    }
    return;
  }
  if (!hits.length) { select(null); hit = null; marker.visible = false; return; }
  const h = hits[0];
  const id = SceneRuntime.nodeIdOf(h.object);
  const normal = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
  const part = partKeyOf(h.object);
  hit = { point: h.point.toArray().map(r2), normal: normal.toArray().map(r2), nodeId: id, part };
  placeStep = 0;
  // 任何朝上的面都能当落点（地面、桌面、屋顶）
  const isSurface = normal.y > 0.7;
  marker.visible = isSurface;
  if (isSurface) {
    marker.position.copy(h.point).addScaledVector(normal, 0.01);
    marker.lookAt(h.point.clone().add(normal));
  }
  select(id, part);
  worldShell?.noteVisit?.(id);
});

// 选中的部件网格：线框只框它，让人看清点中的是哪一块
function partMesh() {
  if (!selectedPart) return null;
  let found = null;
  runtime.nodes.get(selected)?.content?.traverse((o) => { if (!found && o.userData.partKey === selectedPart) found = o; });
  return found;
}
const partLabel = (key) => `部件 #${/^p(\d+)_/.exec(key || '')?.[1] ?? '?'}`;

function syncGizmoForSelection({ notify = false } = {}) {
  const rec = selected && runtime.nodes.get(selected);
  const kind = rec?.json.kind;
  if (!legacy || !rec || FIXED_KINDS.has(kind)) {
    gizmo.detach();
    return;
  }
  const lockOwner = collabStage?.getLockOwner(selected);
  if (lockOwner) {
    if (!gizmo.dragging) gizmo.detach();
    if (notify) {
      showToast('队友拖拽中', `${lockOwner.name || lockOwner.userId} 正在拖拽「${rec.json.name || kind}」，请稍候再拖`, 'info', 4000);
    }
  } else {
    gizmo.attach(rec.group);
  }
}

function select(id, part = null) {
  selected = id;
  selectedPart = id ? part : null;
  const rec = id && runtime.nodes.get(id);
  const kind = rec?.json.kind;
  // 地面只当落点用，不挂拖拽手柄；被队友软锁的物体防双人抢拖
  syncGizmoForSelection({ notify: !!rec });
  selBox.visible = !!rec && !FIXED_KINDS.has(kind);
  setTargetText(rec
    ? `${rec.json.name || kind}${selectedPart && !FIXED_KINDS.has(kind) ? ` · ${partLabel(selectedPart)}` : ''}${hit && marker.visible ? ' · 落点' : ''}`
    : '整个场景');
  // 大地类（地面、地形）只留「细调」，浮条贴着落点出现
  const fixed = !!rec && FIXED_KINDS.has(kind);
  $('objbar').classList.toggle('fixed', fixed);
  $('objbar').hidden = !legacy || !rec || (fixed && !(hit && marker.visible));
  renderInspector();
  studio?.syncSelection();
  updateWishHint();
  collabStage?.notifySelectionChange();
  if (legacy) playMode?.showAttributionCard(rec?.json || null, rec?.group?.position || null);
  plotHud?.updateFocus(selected && hit?.nodeId === selected ? hit.point : selected || null);
  if (selected) plotHud?.setActiveWork(selected);
}

// 地表高度（世界坐标）：场景里有地形就查它，没有返回 null
function groundY(x, z) {
  const deck = deckAt(runtime,x,z);
  if (deck !== null) return deck;
  for (const rec of runtime.nodes.values()) {
    const hAt = rec.content?.userData.heightAt;
    if (!hAt) continue;
    _local.set(x, 0, z); rec.group.worldToLocal(_local);
    const size = rec.json?.params?.size ?? 800;
    if (Math.abs(_local.x) > size / 2 || Math.abs(_local.z) > size / 2) continue;
    _local.y = hAt(_local.x, _local.z);
    return rec.group.localToWorld(_local).y;
  }
  return null;
}
// 贴地拖动：开拖时物件在地面上，水平拖（X / Z / XZ）就一路贴着地表走；拖 Y 轴照旧能抬高
let dragOnGround = false;
const _wp = new THREE.Vector3();
gizmo.addEventListener('objectChange', () => {
  shadows.markUrgent(); // 拖拽是编辑：这一帧的投影物变化不分频
  if (!dragOnGround || gizmo.mode !== 'translate' || !gizmo.axis || gizmo.axis.includes('Y')) return;
  const g = gizmo.object;
  g.getWorldPosition(_wp);
  const y = groundY(_wp.x, _wp.z);
  if (y === null) return;
  _wp.y = y - 0.03;
  g.position.copy(g.parent.worldToLocal(_wp));
});

// 拖拽：松手时一批写回（一次拖拽＝一次撤销），同时上报软锁防双人抢拖
gizmo.addEventListener('dragging-changed', async (e) => {
  orbit.enabled = !e.value;
  if (e.value && selected) {
    const lockOwner = collabStage?.getLockOwner(selected);
    if (lockOwner) {
      gizmo.detach();
      orbit.enabled = true;
      showToast('队友拖拽中', `${lockOwner.name || lockOwner.userId} 正在拖拽此物体，暂不能同时拖动`, 'info', 4000);
      return;
    }
    draggingNodeId = selected;
    collabStage?.notifyDragChange();
  }
  if (e.value && gizmo.object) {
    gizmo.object.getWorldPosition(_wp);
    const y = groundY(_wp.x, _wp.z);
    dragOnGround = y !== null && Math.abs(_wp.y - y) < 0.3;
  }
  if (e.value) return;
  draggingNodeId = null;
  collabStage?.notifyDragChange();
  if (!selected || !runtime.nodes.get(selected)) return;
  const rec = runtime.nodes.get(selected);
  const g = rec.group;
  const beforeTransform = structuredClone(rec.json?.transform || null);
  const afterTransform = {
    p: g.position.toArray().map(r2),
    r: [g.rotation.x, g.rotation.y, g.rotation.z].map((v) => r2(rad2deg(v))),
    s: g.scale.toArray().map(r2),
  };
  const name = rec.json.name || '物体';
  await send(`调整 ${name}`, [
    { op: 'set', id: selected, path: 'transform.p', value: afterTransform.p },
    { op: 'set', id: selected, path: 'transform.r', value: afterTransform.r },
    { op: 'set', id: selected, path: 'transform.s', value: afterTransform.s },
  ]);
  if (beforeTransform && !legacy) {
    recordHumanCorrection({
      world_slug: SCENE_ID,
      node_id: selected,
      work_id: rec.json?.meta?.workId || null,
      ai_state: { transform: beforeTransform },
      human_refined_state: { transform: afterTransform },
      correction_kind: gizmo.mode || 'translate',
    });
  }
  plotHud?.refreshBudget();
});

// ---------- 键盘 ----------
canvas.tabIndex = -1;
canvas.addEventListener('pointerdown', () => canvas.focus({ preventScroll: true }));
function hasOpenModalOrDrawer() {
  return Boolean(document.querySelector('[role="dialog"]:not([hidden])'));
}

addEventListener('keydown', async (e) => {
  if (preloaderCovers()) return;
  if (e.defaultPrevented || e.target?.closest?.('[role="dialog"], [role="tablist"]')) return;
  if (hasOpenModalOrDrawer()) return;
  if (e.key === 'Escape' && closeTopPanel()) { e.preventDefault(); return; }
  if (playMode?.handleKeyDown(e)) return;
  if (e.key === 'Escape' && collabUI?.closeMenus()) { e.preventDefault(); return; }
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target.isContentEditable;
  if (!legacy && !typing && e.key === '?') return $('help-btn').click();
  if (!legacy && (e.ctrlKey || e.metaKey || ['/', 'b', 'm', 'w', 'e', 'r', 'Delete', 'Backspace'].includes(e.key))) return;
  if (e.key === '/' && !typing) { e.preventDefault(); $('say-input').focus(); return; }
  if (typing) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); await undoRedo(e.shiftKey); return; }
  if (mod && e.key.toLowerCase() === 'd' && selected) { e.preventDefault(); await duplicate(selected); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { await removeSelected(); return; }
  if (!mod && !e.altKey && e.key.toLowerCase() === 'v' && (legacy || !playMode?.isPlaying())) { controls.setView(viewModes[(viewModes.indexOf(views.mode)+1)%viewModes.length]); return; }
  if (!mod && !e.altKey && e.key.toLowerCase() === 'b') { studio.toggle(); return; }
  if (!mod && !e.altKey && e.key.toLowerCase() === 'm') { studio.toggle('materials'); return; }
  if (e.key === 'Escape') { if (closeTopPanel()) return; select(null); marker.visible = false; hit = null; return; }
  if (e.key === 'f') { frameHero(frameTarget()); return; }
  if (e.key === 'w') setGizmoMode('translate');
  if (e.key === 'e') setGizmoMode('rotate');
  if (e.key === 'r') setGizmoMode('scale');
});

async function duplicate(id) {
  const src = current.nodes.find((n) => n.id === id);
  if (!src) return;
  const copy = structuredClone(src);
  copy.id = newNodeId();
  copy.name = `${src.name || src.kind} 副本`;
  // 往旁边挪一个自身宽度再留 0.2 米，否则副本和原件叠在一起看不出复制了
  const targetRec = runtime.nodes.get(id);
  const size = targetRec ? new THREE.Box3().setFromObject(targetRec.group).getSize(new THREE.Vector3()) : new THREE.Vector3(0.5, 0.5, 0.5);
  copy.transform.p = [src.transform.p[0] + Math.max(size.x, 0.3) + 0.2, src.transform.p[1], src.transform.p[2]];
  await send(`复制 ${src.name || src.kind}`, [{ op: 'add', node: copy }]);
  select(copy.id);
}

// ---------- 参数面板（委托给 src/ui/inspector.js） ----------
let placeStep = 0;
const PLACE_SPIRAL = [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2], [1.2, 1.2], [-1.2, -1.2], [1.2, -1.2], [-1.2, 1.2]];
function getPlacementPoint() {
  if (hit && marker.visible) return [...hit.point];
  const [ox, oz] = PLACE_SPIRAL[placeStep++ % PLACE_SPIRAL.length];
  const x = orbit.target.x + ox;
  const z = orbit.target.z + oz;
  const gy = groundY(x, z);
  return [r2(x), r2(gy ?? 0), r2(z)];
}

async function stampAtHit(node, mode, radius, amount) {
  if (!hit || !marker.visible) return;
  const rec = runtime.nodes.get(node.id);
  const local = rec.group.worldToLocal(new THREE.Vector3(...hit.point));
  const value = mode === 'flat' ? local.y : amount;
  const stamps = [...(node.params.stamps || []), [mode, r2(local.x), r2(local.z), radius, r2(value)]];
  await send({ raise: '抬高地形', lower: '压低地形', flat: '整平地形' }[mode], [{ op: 'set', id: node.id, path: 'params.stamps', value: stamps }]);
}

async function addAtHit(kind, name) {
  const p = getPlacementPoint();
  const node = { id: newNodeId(), kind, name, parent: null, transform: { p, r: [0, 0, 0], s: [1, 1, 1] }, params: {}, overrides: {} };
  await send(`放 ${name}`, [{ op: 'add', node }]);
  select(node.id);
}

let studio = null;
const inspector = createInspector({
  runtime,
  env,
  quality,
  fixedKinds: FIXED_KINDS,
  getCurrent: () => current,
  getSelected: () => selected,
  getSelectedPart: () => selectedPart,
  getHit: () => hit,
  isMarkerVisible: () => marker.visible,
  partLabel,
  send,
  addAtHit,
  stampAtHit,
  openStudio: (tab) => studio?.open(tab),
  showBanner,
  onWishSchema: (schema) => { wishSchema = schema; updateWishHint(); },
});
function renderInspector() { return inspector.render(); }

// ---------- 一句话工单 ----------
let wishSchema;
function wishObstacles() {
  const box = new THREE.Box3();
  const obstacles = [];
  for (const { json, content } of runtime.nodes.values()) {
    if (!content || !content.visible || FIXED_KINDS.has(json.kind)) continue;
    box.setFromObject(content);
    if (!box.isEmpty()) obstacles.push({ min: box.min.toArray(), max: box.max.toArray() });
  }
  return obstacles;
}

function localWish(text) {
  // 显式 @他人 Agent、跨人派单或手动切到非默认 Agent 时，走工单派给目标 Agent，不截胡到本地快捷执行
  const eff = collabUI?.getEffectiveAgent();
  const me = collabUI?.getUser();
  if (eff?.fromMention) return null;
  if (eff && me?.userId && eff.ownerUserId && eff.ownerUserId !== me.userId) return null;
  if (eff?.manual && me?.defaultAgentId && eff.agentId !== me.defaultAgentId) return null;
  const selection = current?.nodes.find(node=>node.id===selected);
  const focus=orbit.target.toArray();focus[1]=groundY(focus[0],focus[2])??0;
  return compileWish(text, { selected:selection, params:wishSchema?.id===selected?wishSchema?.params:undefined, ids:current?.nodes.map(node=>node.id), hit:marker.visible?hit:null, focus, groundY, getObstacles:wishObstacles });
}
function updateWishHint() { $('wish-hint').hidden = !localWish($('say-input').value); }
$('say-input').addEventListener('input', (e) => {
  collabUI?.syncMentionFromInput(e.target.value);
  updateWishHint();
});
$('say').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('say-input');
  const say = input.value.trim();
  if (!say) return;
  $('say-send').disabled = true;
  try {
    collabUI?.syncMentionFromInput(say);
    const local=localWish(say);
    if (local) {
      const result=local.ops?await send(local.label,local.ops):local.action?await undoRedo(local.action==='redo'):{rev};
      if (local.view) controls.setView(local.view);
      if (!result) return;
      input.value='';collabUI?.syncMentionFromInput('');updateWishHint();
      try {
        const history=await api.ticket({sceneId:SCENE_ID,say,local:true,reply:local.reply??'已即时完成',rev:result.rev,clientSessionId:CLIENT_SESSION_ID});
        if (!history.ok) throw Error(history.data?.error??history.status);
        await refreshTickets();
      } catch (error) { showBanner(`已即时完成，但历史未保存：${error.message}`); }
      return;
    }
    const effAgent = collabUI?.getEffectiveAgent();
    const shot = await captureShot();
    const payload = {
      sceneId: SCENE_ID,
      say,
      clientSessionId: CLIENT_SESSION_ID,
      target: { ids: selected ? [selected] : [], part: selectedPart, hit: hit && { ...hit }, region: null },
      layout: layoutSnapshot(),
      camera: { pos: camera.position.toArray().map(r2), target: orbit.target.toArray().map(r2), fov: camera.fov },
      shot,
    };
    if (effAgent?.agentId && !effAgent.fromMention) {
      payload.targetAgentId = effAgent.agentId;
    }
    const res = await api.ticket(payload);
    if (!res.ok) { showBanner(`工单没发出去：${res.data?.error || res.status}`); return; }
    input.value = '';
    collabUI?.syncMentionFromInput('');
    updateWishHint();
    lastReceipt = null;
    if (res.data?.targetAgentOnline === false) {
      const agentLabel = res.data.targetAgentName || effAgent?.name || '目标 Agent';
      showToast('已入队', `${agentLabel} 离线，上线后自动接手`, 'info', 5200);
    }
    await refreshTickets();
  } finally {
    $('say-send').disabled = false;
  }
});

// 当前画面＋落点红圈，给会话看「指的是哪」
async function captureShot(maxWidth = 1280) {
  shadows.forceAll();
  renderFrame();
  const src = renderer.domElement;
  const w = Math.min(Math.max(1, Math.floor(maxWidth) || 1280), src.width);
  const h = Math.round((src.height / src.width) * w);
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d');
  g.drawImage(src, 0, 0, w, h);
  if (hit) {
    const v = new THREE.Vector3(...hit.point).project(camera);
    const x = ((v.x + 1) / 2) * w;
    const y = ((1 - v.y) / 2) * h;
    g.strokeStyle = '#ff3b30';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(x, y, 26, 0, Math.PI * 2);
    g.stroke();
  }
  return c.toDataURL('image/png');
}

const STATUS_TEXT = { queued: '排队中', claimed: '处理中', done: '已完成', failed: '没做成' };
async function refreshTickets() {
  const res = await api.tickets(SCENE_ID);
  if (!res.ok) return;
  const list = $('tk-list');
  list.replaceChildren();
  const items = res.data.tickets || res.data || [];
  for (const t of items.slice(0, 20)) {
    const li = document.createElement('li');
    const say = Object.assign(document.createElement('span'), { className: 'say', textContent: `「${t.say}」` });
    const meta = document.createElement('div');
    meta.className = 'tk-meta';
    const st = Object.assign(document.createElement('span'), { className: `st ${t.status}`, textContent: STATUS_TEXT[t.status] || t.status });
    if (t.status === 'queued' || t.status === 'claimed') st.classList.add('pulse');
    meta.append(st);
    const route = [t.authorName || t.authorId, t.targetAgentName || t.targetAgentId].filter(Boolean).join(' → ');
    if (route) meta.append(Object.assign(document.createElement('span'), { textContent: route }));
    li.append(say, meta);
    if (t.progressText && (t.status === 'queued' || t.status === 'claimed')) {
      li.append(Object.assign(document.createElement('span'), { className: 'tk-progress', textContent: t.progressText }));
    }
    const replyText = t.reply || t.reason;
    if (replyText) li.append(Object.assign(document.createElement('span'), { className: 'reply', textContent: replyText }));
    list.append(li);
  }
  if (!list.children.length) list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: '还没许过愿。在下面说一句试试，比如「台子上开个咖啡馆」。' }));
  showReceipt(items[0]);
}

// ---------- 会话在线与推送 ----------
function updateAgentSessionDot(agents, sessionAlive = false) {
  const list = Array.isArray(agents) ? agents : [];
  const online = list.filter((a) => a?.online);
  if (online.length > 0) {
    const names = online.slice(0, 2).map((a) => a.name || a.agentId).join('、');
    const label = online.length <= 2 ? `${names} 在线` : `${names} 等 ${online.length} 个在线`;
    const fullNames = online.map((a) => (a.ownerName ? `${a.ownerName}·${a.name || a.agentId}` : (a.name || a.agentId))).join('、');
    setDot(label, 'ok', `当前在线：${fullNames}（点击查看或复制接入指令）`);
    return;
  }
  if (sessionAlive) {
    setDot('本地会话在线', 'ok', '本地 CLI 会话在线（点击查看或复制接入指令）');
    return;
  }
  setDot('Agent 离线 · 点击接入', 'bad', 'Agent 当前离线：愿望会先排队，点击一键复制指令让 Agent 接入');
}

let liveSessionAlive = false;
async function refreshStatus() {
  const res = await api.status();
  if (!res.ok) { setDot('服务未连接 · 点击接入', 'bad', '点击查看或复制 Agent 接入指令'); return; }
  liveSessionAlive = Boolean(res.data?.sessionAlive);
  if (Array.isArray(res.data?.agents)) {
    collabUI?.setAgentsStatus(res.data.agents);
  }
  updateAgentSessionDot(res.data?.agents, liveSessionAlive);
}

let pendingPull = Promise.resolve();
const queuePull = (opts) => {
  pendingPull = pendingPull.then(() => pull(opts), () => pull(opts));
  return pendingPull;
};

let sseHandle = null;
let statusTimer = null;

async function handleModuleHotReload(kind) {
  try {
    await runtime.reloadKind(kind);
    markShadowsDirty();
    lastLightBudget = lightPool.update(runtime, camera.position, quality.preset, WEATHER_UNIFORMS.uNightFactor.value);
    renderInspector();
    studio?.syncSelection?.();
    hideBanner();
    showToast('热重载', `模块 ${kind}.js 已实时刷新`, 'done', 3600);
  } catch (err) {
    console.error(`[art-desk] 模块 ${kind}.js 热重载失败，保留旧画面:`, err);
    const reason = err?.message || String(err);
    showBanner(`模块 ${kind}.js 热重载失败：${reason}。已保留旧画面，修复保存后将自动恢复。`, true);
    showToast('热重载失败', `${kind}.js 保留旧画面：${reason.slice(0, 60)}`, 'failed', 6000);
  }
}

function handleSSEEvent(ev) {
  if (!ev || !ev.type) return;
  if (ev.type === 'scene' && ev.sceneId === SCENE_ID && (ev.external || ev.rev !== rev)) {
    queuePull({ notifyLive: Boolean(ev.external || ev.rev > rev) });
  }
  if (ev.type === 'ticket') refreshTickets();
  if (ev.type === 'progress' && (!ev.sceneId || ev.sceneId === SCENE_ID)) {
    collabStage?.upsertWorkzone?.(ev);
    if (ev.ticketId) refreshTickets();
  }
  if (ev.type === 'status') refreshStatus();
  if (ev.type === 'agent_status' && Array.isArray(ev.agents)) {
    collabUI?.setAgentsStatus(ev.agents);
    updateAgentSessionDot(ev.agents, liveSessionAlive);
  }
  if (ev.type === 'presence' && (!ev.sceneId || ev.sceneId === SCENE_ID)) {
    if (Array.isArray(ev.users)) collabStage?.setUsers(ev.users);
  }
  if (ev.type === 'workzone' && (!ev.sceneId || ev.sceneId === SCENE_ID)) {
    collabStage?.upsertWorkzone(ev);
  }
  if (ev.type === 'file') {
    const m = /objects\/([a-z][a-z0-9-]*)\.js$/.exec(ev.path || '');
    if (m) handleModuleHotReload(m[1]);
  }
  if (ev.type === 'shot_request' && ev.sceneId === SCENE_ID && ev.requestId) {
    // 定向截图隔离：只响应发给本 Tab 的 shot_request，绝不劫持队友镜头
    if (ev.targetClientSessionId && ev.targetClientSessionId !== CLIENT_SESSION_ID) return;
    handleShotRequest(ev);
  }
}

async function handleShotRequest(ev) {
  try {
    await pendingPull;
    await queuePull();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    if (ev.contactSheet) {
      const res = await window.artDesk.captureContactSheet();
      await api.shotResult({ requestId: ev.requestId, dataUrl: res.dataUrl, telemetry: res.telemetry });
    } else {
      const prev = setHelpersVisible(false);
      capturingSheet = true;
      let dataUrl = '';
      let telemetry = null;
      try {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        shadows.forceAll();
        renderFrame();
        const src = renderer.domElement;
        const w = Math.min(1280, src.width || 1280);
        const h = Math.max(1, Math.round(((src.height || 720) / Math.max(1, src.width || 1280)) * w));
        const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
        const g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(src, 0, 0, w, h);
        dataUrl = c.toDataURL('image/png');
        const img = g.getImageData(0, 0, w, h);
        const q = quality.getQuality();
        telemetry = computePixelTelemetry(img.data, w, h, {
          heroCoverage: projectBoxCoverage(findHeroBox(runtime, world, selected), camera),
          qualityTier: q.active,
          backend: q.backend,
        });
      } finally {
        setHelpersVisible(prev);
        capturingSheet = false;
        renderFrame();
      }
      await api.shotResult({ requestId: ev.requestId, dataUrl, telemetry });
    }
  } catch (err) {
    console.warn('[art-desk] shot_request handler failed:', err);
  }
}

function setDot(text, cls, title) {
  const el = $('session');
  if (!el) return;
  el.className = `dot dot-btn ${cls || ''}`.trim();
  el.replaceChildren(Object.assign(document.createElement('span'), { className: 'dot-text', textContent: text }));
  el.title = title || text;
}
// sticky：场景文件坏了这类要一直挂着，直到修好
function showBanner(text, sticky = false) { const b = $('banner'); b.textContent = text; b.hidden = false; clearTimeout(showBanner.t); if (!sticky) showBanner.t = setTimeout(hideBanner, 8000); }
function hideBanner() { $('banner').hidden = true; }

window.__desk = { runtime, get scene() { return current; }, get rev() { return rev; }, select, renderer, camera };

// 工单附带布局快照：每个物体的世界包围盒（米），会话据此判断「放哪儿、多大、挨着谁」
function layoutSnapshot() {
  const box = new THREE.Box3();
  return [...runtime.nodes.entries()].map(([id, rec]) => {
    box.setFromObject(rec.group);
    if (box.isEmpty()) return { id, kind: rec.json.kind, name: rec.json.name || rec.json.kind, min: null, max: null };
    return { id, kind: rec.json.kind, name: rec.json.name || rec.json.kind, min: box.min.toArray().map((v) => Math.round(v * 100) / 100), max: box.max.toArray().map((v) => Math.round(v * 100) / 100) };
  });
}

// ---------- 界面：方向 B（场景铺满；对话框两翼；物体浮条） ----------
const ICONS = {
  layers: '<path d="M12 3 3 8l9 5 9-5-9-5Z"/><path d="m3 13 9 5 9-5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>',
  frame: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2.5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4Z"/><circle cx="12" cy="13" r="3.5"/>',
  send: '<path d="M21 3 10 14"/><path d="m21 3-7 18-4-7-7-4 18-7Z"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  move: '<path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
  scale: '<path d="M4 9V4h5M20 15v5h-5M4 4l7 7M20 20l-7-7"/><rect x="10" y="10" width="0" height="0"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
  studio: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><path d="M17 13.5v7M13.5 17h7"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><path d="M12 17.2v.1"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
};
for (const el of document.querySelectorAll('[data-icon]')) {
  el.insertAdjacentHTML('afterbegin', `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[el.dataset.icon] || ''}</svg>`);
}
function setTargetText(t) {
  const el = $('say-target');
  el.querySelector('.tt')?.remove();
  el.append(Object.assign(document.createElement('span'), { className: 'tt', textContent: t }));
}
setTargetText('整个场景');

// 性能读数：仅在画质菜单打开时每 500ms 刷新，零常驻开销
let qualityStatsTimer = null;
function formatTris(n) {
  if (!Number.isFinite(n)) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}
function updateQualityStats() {
  const el = $('quality-stats');
  if (!el) return;
  const s = getStats();
  el.replaceChildren(
    Object.assign(document.createElement('span'), { textContent: `${Math.round(s.fps)} fps` }),
    Object.assign(document.createElement('span'), { textContent: `${s.drawCalls} dc` }),
    Object.assign(document.createElement('span'), { textContent: `${formatTris(s.triangles)} tris` }),
    Object.assign(document.createElement('span'), { className: 'qs-backend', textContent: s.backend === 'webgpu' ? 'WebGPU' : 'WebGL2' }),
  );
}
function setQualityStatsActive(active) {
  clearInterval(qualityStatsTimer);
  qualityStatsTimer = null;
  if (active) {
    updateQualityStats();
    qualityStatsTimer = setInterval(updateQualityStats, 500);
  }
}

// 面板：同一位置的弹层只开一个；Esc 先关最上面的面板
const PANELS = {
  history: 'history-btn',
  'scene-menu': 'scene-btn',
  help: 'help-btn',
  'quality-menu': 'quality-btn',
  'view-menu': 'view-btn',
  studio: 'studio-btn',
  tune: null,
};
function setPanel(id, open) {
  const el = $(id);
  if (!el) return;
  el.hidden = !open;
  if (PANELS[id] && $(PANELS[id])) $(PANELS[id]).setAttribute('aria-expanded', String(open));
  if (id === 'tune') document.querySelector('#objbar [data-act=tune]')?.setAttribute('aria-expanded', String(open));
  if (id === 'quality-menu') setQualityStatsActive(open);
  if (open && el.classList.contains('pop')) for (const other of ['history', 'scene-menu']) if (other !== id) setPanel(other, false);
  if (open && (id === 'view-menu' || id === 'quality-menu')) {
    const other = id === 'view-menu' ? 'quality-menu' : 'view-menu';
    setPanel(other, false);
  }
}
function togglePanel(id) {
  const open = $(id).hidden;
  setPanel(id, open);
  if (open) $(id).querySelector('button, [tabindex]')?.focus();
  return open;
}
function closeTopPanel() {
  if (collabUI?.closeMenus()) return true;
  for (const id of ['view-menu', 'quality-menu', 'scene-menu', 'history', 'help', 'studio', 'tune']) {
    if (!$(id).hidden) {
      if (id === 'studio') studio.close();
      else setPanel(id, false);
      if (PANELS[id] && $(PANELS[id])) $(PANELS[id]).focus();
      return true;
    }
  }
  return false;
}
for (const b of document.querySelectorAll('[data-close]')) {
  b.addEventListener('click', () => {
    if (b.dataset.close === 'studio') studio.close();
    else setPanel(b.dataset.close, false);
  });
}
$('history-btn').addEventListener('click', () => {
  if (togglePanel('history')) {
    refreshHistory();
    refreshTickets();
  }
});
$('help-btn').addEventListener('click', () => {
  if (!legacy) {
    $('help-title').textContent = t('nav.help');
    $('help').querySelector('p').textContent = t('nav.driveHint');
    $('help').querySelector('.keys').textContent = t('nav.walkHint');
  }
  togglePanel('help');
});
$('view-btn').addEventListener('click', () => togglePanel('view-menu'));
$('view-modes').addEventListener('click', (e) => {
  if (e.target.closest('[role="radio"]')) setPanel('view-menu', false);
});
$('quality-btn').addEventListener('click', () => togglePanel('quality-menu'));
$('quality-menu').addEventListener('click', (e) => {
  const tier = e.target.closest('[data-quality]')?.dataset.quality;
  if (!tier) return;
  quality.setQuality(tier, { persist: true, reason: 'hud' });
  setPanel('quality-menu', false);
  $('quality-btn').focus();
});
$('env-btn').addEventListener('click', () => { select(null); setPanel('tune', true); $('tune').querySelector('button, input')?.focus(); });
addEventListener('pointerdown', (e) => {
  for (const id of ['view-menu', 'quality-menu', 'scene-menu', 'history', 'help']) {
    const el = $(id);
    if (!el.hidden && !el.contains(e.target) && !$(PANELS[id]).contains(e.target)) setPanel(id, false);
  }
});

// 历史面板双 Tab（操作版本 / 许过的愿）
const historyTabs = [...document.querySelectorAll('#history-tabs [role="tab"]')];
function setHistoryTab(tab, focusTab = false) {
  for (const btn of historyTabs) {
    const active = btn.dataset.htab === tab;
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
    if (active && focusTab) btn.focus();
  }
  $('history-pane-revs').hidden = tab !== 'revs';
  $('history-pane-wishes').hidden = tab !== 'wishes';
}
for (const [idx, btn] of historyTabs.entries()) {
  btn.addEventListener('click', () => setHistoryTab(btn.dataset.htab));
  btn.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const next = (idx + (e.key === 'ArrowRight' ? 1 : -1) + historyTabs.length) % historyTabs.length;
    setHistoryTab(historyTabs[next].dataset.htab, true);
  });
}

function formatRevTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

async function refreshHistory() {
  const list = $('rev-list');
  if (!list) return;
  try {
    const res = await api.history(SCENE_ID);
    if (!res.ok) throw new Error(res.data?.error || `HTTP ${res.status}`);
    const entries = res.data?.entries || [];
    const activeRev = res.data?.rev ?? rev;
    list.replaceChildren();
    if (!entries.length) {
      list.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: '暂无操作版本记录。做出任何改动后都会自动存档。' }));
      return;
    }
    for (const entry of entries) {
      const isCur = entry.rev === activeRev;
      const li = document.createElement('li');
      const main = document.createElement('div');
      main.className = 'rev-main';
      const top = document.createElement('div');
      top.className = 'rev-top';
      const badge = document.createElement('span');
      badge.className = `rev-badge${isCur ? ' current' : ''}`;
      badge.textContent = isCur ? `rev ${entry.rev} · 当前` : `rev ${entry.rev}`;
      const sum = document.createElement('span');
      sum.className = 'rev-summary';
      sum.textContent = entry.summary || '场景更新';
      top.append(badge, sum);
      const meta = document.createElement('span');
      meta.className = 'rev-meta';
      const parts = [formatRevTime(entry.time)];
      if (Number.isFinite(entry.touchedCount)) {
        parts.push(entry.touchedCount > 0 ? `${entry.touchedCount} 项变更` : '环境变更');
      }
      meta.textContent = parts.filter(Boolean).join(' · ');
      main.append(top, meta);
      li.append(main);
      if (!isCur) {
        const rb = document.createElement('button');
        rb.type = 'button';
        rb.className = 'rev-rollback';
        rb.textContent = '回到这版';
        rb.addEventListener('click', async () => {
          rb.disabled = true;
          rb.textContent = '恢复中…';
          try {
            const out = await api.rollback(SCENE_ID, entry.rev);
            if (!out.ok) { showBanner(`回滚失败：${out.data?.error || out.status}`); return; }
            await pull();
            await refreshHistory();
            showToast('已回到旧版', `已恢复至 rev ${entry.rev}（Ctrl+Z 可撤回）`, 'done');
          } finally {
            rb.disabled = false;
            rb.textContent = '回到这版';
          }
        });
        li.append(rb);
      }
      list.append(li);
    }
  } catch (err) {
    list.replaceChildren(Object.assign(document.createElement('li'), { className: 'empty', textContent: `版本历史暂不可用（${err.message}）` }));
  }
}

// 撤销/重做/取景/截图（支持 Per-User Undo 与冲突确认弹窗）
async function undoRedo(redo) {
  if (redo) {
    const res = await api.redo(SCENE_ID);
    if (!res.ok) showBanner(res.data?.error || '没有可重做的操作');
    await pull();
    return res.ok ? res.data : null;
  }
  const res = await api.undo(SCENE_ID);
  if (res.ok && res.data?.needsConfirm) {
    const confirmed = await collabUI.confirmUndo(res.data);
    if (!confirmed) return null;
    const forced = await api.undo(SCENE_ID, true);
    if (!forced.ok) showBanner(forced.data?.error || '撤销失败');
    else showToast('已撤销', `已连带撤回「${res.data.targetLabel || `rev ${res.data.targetRev}`}」`, 'done', 4000);
    await pull();
    return forced.ok ? forced.data : null;
  }
  if (!res.ok) showBanner(res.data?.error || '没有可撤销的操作');
  await pull();
  return res.ok ? res.data : null;
}
$('undo-btn').addEventListener('click', () => undoRedo(false));
$('redo-btn').addEventListener('click', () => undoRedo(true));
// 选中了物件就框它（开放世界里一眼找到刚搭的东西），否则由 frameHero 智能取主景
function frameTarget() {
  const rec = selected && runtime.nodes.get(selected);
  return rec && !FIXED_KINDS.has(rec.json?.kind) ? rec.group : null;
}
$('frame-btn').addEventListener('click', () => frameHero(frameTarget()));
$('shot-btn').addEventListener('click', () => {
  const keep = setHelpersVisible(false);
  renderFrame();
  renderer.domElement.toBlob((blob) => {
    setHelpersVisible(keep);
    if (!blob) { showBanner('截图失败'); return; }
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `美术台-${current?.name || SCENE_ID}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.png` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, 'image/png');
});

// 物体浮条
function setGizmoMode(mode) {
  gizmo.setMode(mode);
  for (const b of document.querySelectorAll('#objbar [data-act]')) if (['translate', 'rotate', 'scale'].includes(b.dataset.act)) b.setAttribute('aria-pressed', String(b.dataset.act === mode));
}
async function removeSelected() {
  const rec = runtime.nodes.get(selected);
  if (!rec) return;
  const id = selected;
  select(null);
  await send(`删除 ${rec.json.name || rec.json.kind}`, [{ op: 'remove', id }]);
}
$('objbar').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!act || !selected) return;
  if (['translate', 'rotate', 'scale'].includes(act)) setGizmoMode(act);
  else if (act === 'dup') await duplicate(selected);
  else if (act === 'del') await removeSelected();
  else if (act === 'tune') togglePanel('tune');
});
// 镜头别钻进地形：有 heightAt 的物件（地形）下方 2 米内不让镜头进去，焦点也抬到地表上
const _local = new THREE.Vector3();
function keepAboveTerrain() {
  for (const rec of runtime.nodes.values()) {
    const hAt = rec.content?.userData.heightAt;
    if (!hAt) continue;
    for (const [v, gap] of [[camera.position, 2], [orbit.target, 0]]) {
      _local.copy(v); rec.group.worldToLocal(_local);
      const floor = hAt(_local.x, _local.z) + gap;
      if (_local.y < floor) { _local.y = floor; v.copy(rec.group.localToWorld(_local)); }
    }
  }
}

// 每帧把浮条放到选中物体正上方（太靠顶就放到下方），屏幕内夹紧
const _corner = new THREE.Vector3();
function placeObjbar() {
  const bar = $('objbar');
  if (bar.hidden) return;
  if (bar.classList.contains('fixed')) {
    _corner.copy(marker.position).project(camera);
    bar.style.visibility = _corner.z > 1 ? 'hidden' : 'visible';
    const px = (_corner.x + 1) / 2 * canvas.clientWidth, py = (1 - _corner.y) / 2 * canvas.clientHeight;
    const w = bar.offsetWidth, h = bar.offsetHeight;
    const x = Math.max(8, Math.min(canvas.clientWidth - w - 8, px - w / 2)), y = Math.max(56, Math.min(canvas.clientHeight - h - 110, py - h - 18));
    bar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    return;
  }
  if (!selBox.visible) return;
  const b = selBox.box;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, behind = false;
  for (let i = 0; i < 8; i++) {
    _corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).project(camera);
    if (_corner.z > 1) behind = true;
    const x = (_corner.x + 1) / 2 * canvas.clientWidth, y = (1 - _corner.y) / 2 * canvas.clientHeight;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  bar.style.visibility = behind ? 'hidden' : 'visible';
  const w = bar.offsetWidth, h = bar.offsetHeight;
  let y = minY - h - 14;
  if (y < 56) y = Math.min(maxY + 14, canvas.clientHeight - h - 110);
  const x = Math.max(8, Math.min(canvas.clientWidth - w - 8, (minX + maxX) / 2 - w / 2));
  bar.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
}

// 回执 / 轻提示气泡
function showToast(badge, text, status = 'info', ms = 4800, action = null) {
  const el = $('receipt');
  if (!el) return;
  const st = Object.assign(document.createElement('span'), { className: `st ${status}`, textContent: badge });
  const txt = Object.assign(document.createElement('span'), { className: 'txt', textContent: text });
  const nodes = [st, txt];
  if (action && typeof action.onClick === 'function' && action.label) {
    const btn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'receipt-act',
      textContent: action.label,
    });
    btn.style.cssText = 'margin-left:8px;padding:2px 8px;border-radius:999px;border:1px solid currentColor;background:transparent;color:inherit;font-size:12px;cursor:pointer;pointer-events:auto;';
    btn.addEventListener('click', () => {
      try { action.onClick(); } catch {}
    });
    nodes.push(btn);
  }
  el.replaceChildren(...nodes);
  el.hidden = false;
  el.classList.remove('fade');
  clearTimeout(showReceipt.t);
  if (ms > 0) showReceipt.t = setTimeout(() => {
    el.classList.add('fade');
    showReceipt.t = setTimeout(() => { el.hidden = true; }, 380);
  }, ms);
}

let lastReceipt = 'init';
function showReceipt(t) {
  const el = $('receipt');
  if (!t) return;
  const key = `${t.id}:${t.status}`;
  if (lastReceipt === 'init') { lastReceipt = key; return; } // 刚打开页面不翻旧账
  if (key === lastReceipt) return;
  lastReceipt = key;
  const working = t.status === 'queued' || t.status === 'claimed';
  const st = Object.assign(document.createElement('span'), { className: `st ${t.status}${working ? ' pulse' : ''}`, textContent: STATUS_TEXT[t.status] || t.status });
  const tail = t.reply || t.reason;
  const txt = Object.assign(document.createElement('span'), { className: 'txt', textContent: `「${t.say}」${tail ? ` · ${tail}` : ''}${t.status === 'done' ? ' · Ctrl+Z 可撤回' : ''}` });
  el.replaceChildren(st, txt);
  el.hidden = false; el.classList.remove('fade');
  $('dock').classList.toggle('busy', working);
  clearTimeout(showReceipt.t);
  if (!working) showReceipt.t = setTimeout(() => {
    el.classList.add('fade');
    showReceipt.t = setTimeout(() => { el.hidden = true; }, 380);
  }, 7000);
}

// ---------- 场景与底子 ----------
function menuItem(title, blurb, onClick, isCurrent = false) {
  const li = document.createElement('li');
  const b = document.createElement('button');
  b.type = 'button';
  if (isCurrent) b.setAttribute('aria-current', 'true');
  b.append(Object.assign(document.createElement('span'), { textContent: title }));
  if (blurb) b.append(Object.assign(document.createElement('span'), { className: 'blurb', textContent: blurb }));
  b.addEventListener('click', onClick);
  li.append(b);
  return li;
}
async function openSceneMenu() {
  if (!togglePanel('scene-menu')) return;
  const res = await api.scenes();
  if (!res.ok) { showBanner('读不到场景列表'); return; }
  $('scene-list').replaceChildren(...res.data.scenes.map((sc) => menuItem(sc.name, sc.id === SCENE_ID ? '正在看' : sc.blurb, () => goScene(sc.id), sc.id === SCENE_ID)));
  $('base-list').replaceChildren(...res.data.bases.map((b) => menuItem(b.name, b.blurb, async () => {
    const made = await api.newScene(b.id);
    if (made.ok) goScene(made.data.id); else showBanner(made.data?.error || '新建失败');
  })));
  $('scene-list').querySelector('button')?.focus();
}
function goScene(id) { const u = new URL(location.href); u.searchParams.set('scene', id); location.href = u.href; }
$('scene-btn').addEventListener('click', openSceneMenu);

const controls = mountKitControls({
  views,
  getLibrary: () => runtime.kit.pbr,
  onChoose: async (id) => {
    if (!selected) { showToast('提示', '先点中场景里的物体，再点材质即可替换', 'info', 3500); return; }
    await send(`应用材质 ${id}`, [{ op: 'set', id: selected, path: 'overrides.pbrRecipe', value: id }]);
  },
  onSize: async (size) => { runtime.kit.pbr.size = size; if (current) await runtime.apply(current); renderInspector(); },
  onViewChange: (mode, label) => {
    const btn = $('view-btn');
    if (!btn) return;
    const lbl = btn.querySelector('.pill-label');
    if (lbl) lbl.textContent = mode === 'final' ? '视图' : `视图·${label}`;
    btn.dataset.active = String(mode !== 'final');
  },
});

studio = mountStudioDrawer({
  api,
  sceneId: SCENE_ID,
  newNodeId,
  getPlacementPoint,
  send,
  pull,
  select,
  frameHero,
  openInspector: () => setPanel('tune', true),
  openMaterialsLibrary: () => controls.openLibrary(),
  getSelectedNode: () => (selected ? current?.nodes.find((n) => n.id === selected) : null),
  showToast,
  showBanner,
  onOpenChange: (open) => { $('studio-btn')?.setAttribute('aria-expanded', String(open)); },
});
$('studio-btn').addEventListener('click', () => studio.toggle());
// ---------- 实时协作画布与登录门禁初始化 ----------
let pendingAgentArrival = null;
function flushAgentArrival() {
  if (!pendingAgentArrival || document.hidden || !document.hasFocus()) return;
  const toast = pendingAgentArrival;
  pendingAgentArrival = null;
  showToast(...toast);
}

function showAgentArrival(badge, text, status, duration) {
  pendingAgentArrival = [badge, text, status, duration];
  flushAgentArrival();
}

window.addEventListener('focus', flushAgentArrival);
document.addEventListener('visibilitychange', flushAgentArrival);

collabUI = createCollabUI({
  api,
  sceneId: SCENE_ID,
  clientSessionId: CLIENT_SESSION_ID,
  onAuthenticated: async () => {
    await startAuthenticatedSession();
  },
  onLoggedOut: () => {
    stopAuthenticatedSession();
  },
  onFollowToggle: (targetSessionId) => {
    if (!collabStage) return;
    if (collabStage.getFollowingId() === targetSessionId) collabStage.stopFollowing();
    else collabStage.followUser(targetSessionId);
  },
  onStopFollow: () => collabStage?.stopFollowing(),
  onAgentRouteChange: () => updateWishHint(),
  onAgentPresenceChange: ({ entered, left, isInitial, effectiveAgent }) => {
    if (isInitial) {
      if (effectiveAgent?.online && effectiveAgent.isOwn && $('receipt')?.hidden) {
        showAgentArrival('已就绪', `${effectiveAgent.name} 已在场待命，可直接许愿`, 'done', 4200);
      }
      return;
    }
    if (entered.length) {
      const own = entered.filter((a) => a.isOwn);
      if (own.length) {
        if (collabUI.closeConnectMenu()) $('say-input')?.focus();
        const names = own.map((a) => a.name).join('、');
        const targetTip = effectiveAgent?.agentId === own[0].agentId ? ` · 愿望将发给 ${effectiveAgent.name}` : '';
        showAgentArrival('已入场', `${names} 已接入画布${targetTip}`, 'done', 5200);
      } else {
        const names = entered.map((a) => (a.ownerName ? `${a.ownerName}·${a.name}` : a.name)).join('、');
        showAgentArrival('Agent 入场', `${names} 已上线（输入 @${entered[0].name} 可派单）`, 'info', 4600);
      }
      return;
    }
    if (left.length) {
      const names = left.map((a) => (a.isOwn ? a.name : (a.ownerName ? `${a.ownerName}·${a.name}` : a.name))).join('、');
      showToast('已离场', `${names} 已断开连接`, 'info', 3800);
    }
  },
});

collabStage = createCollabStage({
  scene,
  camera,
  orbit,
  canvas,
  runtime,
  overlayEl: $('collab-overlay'),
  api,
  sceneId: SCENE_ID,
  clientSessionId: CLIENT_SESSION_ID,
  groundY,
  getLocalState: () => ({
    selectedNodeIds: selected ? [selected] : [],
    draggingNodeId,
  }),
  onUsersChange: (allUsers, followingId) => collabUI.renderPeers(allUsers, followingId),
  onFollowChange: (targetUser) => collabUI.renderFollowBanner(targetUser),
  onLockChange: () => syncGizmoForSelection({ notify: false }),
});

function closePublicUtilityPopovers(exceptId = '') {
  for (const id of ['quality-menu', 'view-menu', 'tune', 'help']) {
    if (id === exceptId) continue;
    const el = $(id);
    if (el && !el.hidden) setPanel(id, false);
  }
}

playMode = createPlayMode({
  scene,
  camera,
  orbit,
  runtime,
  groundY,
  overlayEl: $('collab-overlay'),
  publicUi: !legacy,
  onToast: (title, msg, kind, ttl) => showToast(title, msg, kind, ttl),
  onHudUpdate: (telemetry) => worldShell?.updatePlayHud?.(telemetry),
  getSignals: () => proposalId ? previewSignals : machines?.signals,
  getTidePhase: () => proposalId ? null : currentTide?.name,
  getWorldSlug: () => activeWorld?.slug || SCENE_ID,
  onNearbyWork: (nodeId) => plotHud?.setNearbyWork?.(nodeId),
  onCustomizeAvatar: !legacy ? () => worldShell?.openWardrobe?.('human') : null,
  onViewChange: (eyes) => worldShell?.setWalkView?.(eyes),
  onModeChange: (nextMode) => {
    for (const btn of document.querySelectorAll('#play-mode-switch [data-play-mode]')) {
      btn.setAttribute('aria-checked', String(btn.dataset.playMode === nextMode));
    }
    worldShell?.setPlayMode?.(nextMode);
    plotHud?.setPlayMode?.(nextMode);
    const playing = nextMode !== 'build';
    document.body.dataset.playActive = String(playing);
    const dock = $('dock');
    if (dock) dock.hidden = !legacy || playing;
    if (playing) {
      select(null);
      marker.visible = false;
      gizmo.getHelper().visible = false;
      const studioEl = $('studio');
      if (studioEl) studioEl.hidden = true;
      closePublicUtilityPopovers();
      if (!legacy && !initialWalk) {
        worldShell?.closeDrawer?.({ restoreFocus: false });
        plotHud?.closeGuestbook?.();
      }
    } else {
      gizmo.getHelper().visible = legacy || Boolean(selected);
    }
    syncGizmoHelper();
  },
});

for (const btn of document.querySelectorAll('#play-mode-switch [data-play-mode]')) {
  btn.addEventListener('click', () => playMode.setMode(btn.dataset.playMode));
}
$('parcel-grid-btn')?.addEventListener('click', (e) => {
  const next = playMode.setParcelGridVisible(!playMode.isParcelGridVisible());
  e.currentTarget.setAttribute('aria-pressed', String(next));
});

const PUBLIC_WORLD_PATHS = { 'polite-coast': '/worlds/nice-city', 'moon-bay': '/worlds/moon-bay' };
const IS_EMBEDDED_STAGE = (() => {
  try { return Boolean(window.parent && window.parent !== window && URL_PARAMS.get('embed') === '1'); }
  catch { return false; }
})();

function hardNavigateWorld(slug) {
  if (!slug) return;
  const norm = slug === 'nice-city' ? 'polite-coast' : String(slug).trim();
  const url = new URL(location.href);
  for (const key of ['world', 'scene', 'plot', 'work', 'node', 'v', 'rev', 'proposal', 'device_code', 'basin']) url.searchParams.delete(key);
  if (PUBLIC_WORLD_PATHS[norm]) {
    url.pathname = PUBLIC_WORLD_PATHS[norm];
  } else {
    url.pathname = '/art-desk/index.html';
    url.searchParams.set('world', norm);
  }
  location.assign(url);
}

let switchingWorld = false;
async function hotSwapWorld(targetSlug, metaEntry = null, { pushHistory = true } = {}) {
  const normSlug = targetSlug === 'nice-city' ? 'polite-coast' : String(targetSlug || '').trim();
  if (!normSlug) return;
  if (legacy || proposalId || streamRequested || localScene || !PUBLIC_WORLD_PATHS[normSlug] || !worldShell) {
    hardNavigateWorld(normSlug);
    return;
  }
  if (switchingWorld || normSlug === SCENE_ID) return;
  switchingWorld = true;
  const prevSlug = SCENE_ID;
  const catalogEntry = buildHandbookCatalog().find((p) => p.slug === normSlug) || metaEntry || null;

  try {
    await worldWarp?.begin(catalogEntry);

    // Atomically tear down previous world runtime state without touching WebGPU renderer/pipeline
    viewerEpoch++;
    publicSyncInFlight = null;
    operableKey = '';
    operable.clear();
    playSampleAccum = 0;
    endArrival();
    buildShow.stop();
    if (wardrobePreview.open) worldShell?.closeWardrobe?.();
    closePublicUtilityPopovers();
    select(null);
    hit = null;
    selectedPart = null;
    marker.visible = false;
    selBox.visible = false;

    playMode?.resetVisitorVehicles();
    playMode?.resetWorldState?.();
    playMode?.setMode('build');
    tourHosts?.dispose();
    tourHosts = null;
    forecast?.dispose();
    forecast = null;
    machines?.dispose();
    machines = null;
    life?.dispose();
    life = null;
    home?.dispose();
    home = null;
    nearby?.dispose();
    nearby = null;
    cityTime?.close();
    cityTime = null;
    currentTide = null;
    env.cityTime = null;
    livePulse?.stop?.();
    bayVisit?.dispose();
    bayVisit = null;
    basinId = null;
    if (basin) {
      syncBasin();
      env.sun = pipeline.configureShadows(env.sun, shadowPreset(quality.preset), { sceneRadius: lastSceneRadius });
    }

    current = null;
    rev = -1;
    adoptedRev = 0;
    cameraInited = false;
    hasAuthoredCamera = false;
    framed = false;
    cameraTouched = false;

    const nextUrl = new URL(location.href);
    for (const key of ['world', 'scene', 'plot', 'work', 'node', 'v', 'rev', 'proposal', 'device_code', 'basin']) {
      URL_PARAMS.delete(key);
      nextUrl.searchParams.delete(key);
    }
    nextUrl.pathname = PUBLIC_WORLD_PATHS[normSlug];
    if (IS_EMBEDDED_STAGE) {
      try { history.replaceState({ worldSlug: normSlug }, '', nextUrl.pathname + nextUrl.search); } catch {}
    } else if (pushHistory) {
      try { history.pushState({ worldSlug: normSlug }, '', nextUrl.pathname + nextUrl.search); } catch {}
    }

    SCENE_ID = normSlug;
    cityTime = followClock({ slug: SCENE_ID, apply: applyCityHour });
    livePulse?.setWorldSlug(SCENE_ID);
    const targetWorld = await worldShell.setWorldSlug(SCENE_ID);
    plotHud?.setNearbyWork?.(null);
    plotHud?.setWorldSlug(SCENE_ID);
    if (!targetWorld || targetWorld.visibility !== 'open') {
      hardNavigateWorld(normSlug);
      return;
    }

    await startWorld(targetWorld, { isHotSwap: true });
    const publicSlug = SCENE_ID === 'polite-coast' ? 'nice-city' : SCENE_ID;
    void recordFunnelEvent('world_switch', { worldSlug: SCENE_ID, from_world: prevSlug });
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'agl:world_switched', worldSlug: publicSlug, pushHistory }, location.origin);
      }
    } catch {}
    await worldWarp?.reveal();
    canvas.focus({ preventScroll: true });
  } catch (err) {
    console.warn('[art-desk] hotSwapWorld fallback to full navigation:', err);
    hardNavigateWorld(normSlug);
  } finally {
    switchingWorld = false;
  }
}

function navigateWorld(slug, entry = null) {
  void hotSwapWorld(slug, entry);
}

if (!legacy) {
  window.addEventListener('popstate', () => {
    const raw = location.pathname.match(/^\/worlds\/([a-z0-9][a-z0-9-]{1,48})\/?$/i)?.[1]
      || new URLSearchParams(location.search).get('world')
      || '';
    const slug = raw === 'nice-city' ? 'polite-coast' : raw;
    if (slug && PUBLIC_WORLD_PATHS[slug] && slug !== SCENE_ID) {
      void hotSwapWorld(slug, null, { pushHistory: false });
    }
  });
  window.addEventListener('message', (ev) => {
    if (ev.origin !== location.origin || !ev.data || typeof ev.data !== 'object') return;
    if (ev.data.type === 'agl:warp_world' && ev.data.worldSlug) {
      void hotSwapWorld(ev.data.worldSlug, null, { pushHistory: ev.data.pushHistory !== false });
    } else if (ev.data.type === 'agl:open_handbook') {
      worldShell?.openHandbook?.(ev.data.worldSlug || '');
    }
  });
}

$('dock').hidden = !legacy;
if (!legacy) mountPlayground();


const wardrobePreview = {
  open: false,
  group: null,
  human: null,
  agent: null,
  savedCamPos: null,
  savedTarget: null,
  savedHumanAvatarVisible: true,
};

function rebuildWardrobePreviewModels(wState) {
  if (!wardrobePreview.group) return;
  if (wardrobePreview.human) {
    wardrobePreview.group.remove(wardrobePreview.human);
    disposeAvatar(wardrobePreview.human);
    wardrobePreview.human = null;
  }
  if (wardrobePreview.agent) {
    wardrobePreview.group.remove(wardrobePreview.agent);
    disposeAvatar(wardrobePreview.agent);
    wardrobePreview.agent = null;
  }
  const human = buildHumanAvatar({
    style: wState.humanStyle || 'bomber_street',
    paletteId: wState.humanPaletteId || 'sunset-coral',
    headwear: wState.humanHeadwear || 'headphones',
    mode: 'solid',
    pose: 'standing',
  });
  human.position.set(-0.66, 0, 0);
  human.rotation.y = 0.14;

  const agent = buildAgentAvatar({
    agentId: 'my-piblo-preview',
    paletteId: wState.agentPaletteId || 'cream-gold',
    visor: 'pixel',
    expression: wState.agentExpression || 'smile',
    antenna: 'single',
    accessory: wState.agentAccessory || 'ramen_hat',
  });
  agent.position.set(0.64, 0, 0.04);
  agent.rotation.y = -0.14;

  wardrobePreview.human = human;
  wardrobePreview.agent = agent;
  wardrobePreview.group.add(human, agent);
}

function setWardrobePreviewOpen(open, wState) {
  if (open) {
    if (!wardrobePreview.open) wardrobePreview.resumeWalk = playMode?.isPlaying();
    if (playMode?.isPlaying()) playMode.setMode('build');
    const playHuman = playMode?.getHumanAvatar?.();
    if (!wardrobePreview.open) {
      wardrobePreview.savedCamPos = camera.position.clone();
      wardrobePreview.savedTarget = orbit.target.clone();
      wardrobePreview.savedHumanAvatarVisible = playHuman ? playHuman.visible : true;
    }
    if (playHuman) {
      playHuman.userData.suppressedByWardrobe = true;
      playHuman.visible = false;
    }
    wardrobePreview.open = true;
    if (!wardrobePreview.group) {
      wardrobePreview.group = new THREE.Group();
      wardrobePreview.group.name = 'wardrobe-inworld-preview';
      scene.add(wardrobePreview.group);
    }
    // 摆放在东侧海岸观景台边缘，背景为海面落日与棕榈树，两人全身+脚底发光圆环完整入框居中偏左（对齐图 3）
    const anchorX = 11.2;
    const anchorZ = 18.6;
    const anchorY = Number.isFinite(groundY(anchorX, anchorZ)) ? groundY(anchorX, anchorZ) : 15.1;
    wardrobePreview.group.position.set(anchorX, anchorY, anchorZ);
    wardrobePreview.group.rotation.y = -0.35;
    wardrobePreview.group.visible = true;
    rebuildWardrobePreviewModels(wState);

    // 相机微偏右，把两人放在画面左半区，右侧衣橱面板零重叠
    const camYaw = -0.35;
    const fwdX = Math.sin(camYaw);
    const fwdZ = Math.cos(camYaw);
    const rightX = Math.cos(camYaw);
    const rightZ = -Math.sin(camYaw);
    const tx = anchorX + rightX * 0.92;
    const tz = anchorZ + rightZ * 0.92;
    orbit.target.set(tx, anchorY + 0.96, tz);
    camera.position.set(tx + fwdX * 4.55, anchorY + 1.38, tz + fwdZ * 4.55);
    camera.lookAt(orbit.target);
    orbit.update();
    cameraTouched = true;
    markShadowsDirty();
    return;
  }

  wardrobePreview.open = false;
  const playHuman = playMode?.getHumanAvatar?.();
  if (playHuman) {
    playHuman.userData.suppressedByWardrobe = false;
    playHuman.visible = wardrobePreview.savedHumanAvatarVisible;
  }
  if (wardrobePreview.group) {
    if (wardrobePreview.human) {
      wardrobePreview.group.remove(wardrobePreview.human);
      disposeAvatar(wardrobePreview.human);
      wardrobePreview.human = null;
    }
    if (wardrobePreview.agent) {
      wardrobePreview.group.remove(wardrobePreview.agent);
      disposeAvatar(wardrobePreview.agent);
      wardrobePreview.agent = null;
    }
    scene.remove(wardrobePreview.group);
    wardrobePreview.group = null;
  }
  if (wardrobePreview.savedCamPos && wardrobePreview.savedTarget) {
    camera.position.copy(wardrobePreview.savedCamPos);
    orbit.target.copy(wardrobePreview.savedTarget);
    camera.lookAt(orbit.target);
    orbit.update();
    if (wardrobePreview.resumeWalk) playMode?.setMode('walk');
    wardrobePreview.resumeWalk = false;
  }
}

function mountPlayground() {
  if (!legacy && !cityTime) cityTime = followClock({slug:SCENE_ID, apply:applyCityHour});
  worldShell = mountWorldShell({
    bootFeatures,
    // Proposals and streamed windows load differently; keep their own path.
    prefetchScene: proposalId || streamRequested ? null : prefetchPublicScene,
    mountEl: $('stage'),
    currentWorldSlug: SCENE_ID,
    onSwitchWorld: navigateWorld,
    onOpenStudio: (world) => navigateWorld(world.slug),
    onModeSelect: (nextMode) => {
      playMode?.setMode(nextMode);
      canvas.focus({ preventScroll: true });
    },
    onMoreAction: (act) => {
      if (act === 'walk') playMode?.setMode('walk');
      else if (act === 'walk-view') {
        if (playMode.getMode() !== 'walk') playMode.setMode('walk');
        playMode.toggleEyes();
        canvas.focus({ preventScroll: true });
      }
      else if (act === 'parcel-grid') {
        const next = playMode.setParcelGridVisible(!playMode.isParcelGridVisible());
        $('parcel-grid-btn')?.setAttribute('aria-pressed', String(next));
      } else if (act === 'build-show') buildShow.start();
      else if (act === 'quality') {
        closePublicUtilityPopovers('quality-menu');
        worldShell?.closeDrawer?.({ restoreFocus: false });
        plotHud?.closeGuestbook?.();
        $('quality-btn')?.click();
      } else if (act === 'view-mode') {
        closePublicUtilityPopovers('view-menu');
        worldShell?.closeDrawer?.({ restoreFocus: false });
        plotHud?.closeGuestbook?.();
        $('view-btn')?.click();
      } else if (act === 'lighting') {
        closePublicUtilityPopovers('tune');
        worldShell?.closeDrawer?.({ restoreFocus: false });
        plotHud?.closeGuestbook?.();
        $('env-btn')?.click();
      } else if (act === 'help') {
        closePublicUtilityPopovers('help');
        worldShell?.closeDrawer?.({ restoreFocus: false });
        plotHud?.closeGuestbook?.();
        $('help-btn')?.click();
      }
    },
    onOpenPostcard: () => plotHud?.openShareCard?.(),
    getFocus: () => plotHud?.getFocus(),
    onPairReturn: () => {
      URL_PARAMS.delete('device_code');
      nearby?.refresh();
    },
    onAgentArrival: event => {
      endArrival();
      arrival = {...event,deadline:performance.now()+60000};
    },
    onAgentRevoke: grantId => {
      if (arrival?.grantId === grantId) endArrival();
    },
    onAuthChange: () => {
      endArrival();
      viewerEpoch++;
      playMode?.resetVisitorVehicles();
      life?.reset();
      if (!new URLSearchParams(location.search).has('device_code')) nearby?.refresh();
      publicSyncInFlight = null;
      plotHud?.clearSessionLikes?.();
      if (activeWorld && activeWorld.visibility !== 'open') location.reload();
    },
    onLayerOpen: () => {
      closePublicUtilityPopovers();
      life?.close();
      home?.close?.();
      plotHud?.closeShareCard?.();
      plotHud?.closeGuestbook?.();
      document.querySelector('#fc-card:not([hidden])')?.closest('.nc-forecast')?.querySelector('.fc-close')?.click();
    },
    canUseGlobalHotkeys: () => !stageCovers() && !switchingWorld,
    onWardrobeToggle: (open, wState) => setWardrobePreviewOpen(open, wState),
    onWardrobeChange: (wState) => {
      if (wState?.humanStyle) playMode?.getHumanAvatar?.()?.userData?.avatarApi?.setStyle?.(wState.humanStyle);
      if (wState?.humanPaletteId) playMode?.setHumanAvatarPalette?.(wState.humanPaletteId);
      if (wState?.humanHeadwear) playMode?.setHumanAvatarHeadwear?.(wState.humanHeadwear);
      if (wardrobePreview.open) {
        rebuildWardrobePreviewModels(wState);
        markShadowsDirty();
      }
    },
    getMapScene: () => ({
      scene: current, records: runtime.nodes, slug: SCENE_ID, groundY,
      remember: !proposalId && activeWorld?.visibility === 'open' && worldShell?.canShare(),
      actor: playMode?.isPlaying() ? playMode.getState() : null, target: orbit.target,
    }),
    onMinimapFocus: focusLiveTarget,
    onToast: showToast,
  });
  worldShell.setWalkView?.(playMode.prefersEyes());

  plotHud = mountPlotHud({
    mountEl: $('stage'),
    worldSlug: SCENE_ID,
    renderer,
    scene,
    camera,
    buildTarget: () => orbit.target,
    runtime,
    onToast: (title, msg, kind, ttl) => showToast(title, msg, kind, ttl),
    onSwitchBuild: (_, result) => navigateWorld(result.work.worldSlug),
    onClaim: () => worldShell.refresh(),
    isAuthenticated: () => worldShell.getAuthState().authenticated,
    canShare: () => !proposalId && worldShell.canShare(),
    getRevision: () => adoptedRev,
    getGround: groundY,
    onConnect: () => worldShell.openConnectModal(),
    onVisit: (id) => {
      if (playMode.getMode() === 'walk' && runtime.nodes.get(id)?.json.kind === 'vehicle') {
        playMode.setMode('drive', id);
        canvas.focus({ preventScroll: true });
        return;
      }
      if (!focusLiveTarget({ nodeIds: [id], stroll: false })) return;
      playMode.visit(id);
    },
    onRequireAuth: (authReason = 'action') => worldShell?.openWelcomeModal?.({ focusAuth: true, authReason }),
    getViewerId: () => worldShell.getAuthState().user?.id ?? null,
    onOpenDrawer: () => {
      closePublicUtilityPopovers();
      worldShell?.closeDrawer?.({ restoreFocus: false });
    },
    getBetaCode: () => worldShell?.getFeatureState?.()?.betaCode || '',
    getClaimedParcels: () => worldShell?.getClaimedParcels?.() || [],
    getWorldHead: () => worldShell?.getWorldHead?.() || activeWorld || null,
    onFlyToParcel: (parcelId) => focusLiveTarget({ parcelId }),
  });

  livePulse = createLivePulseStage({
    scene,
    camera,
    overlayEl: $('collab-overlay'),
    worldSlug: SCENE_ID,
    onPulseUpdate: (pulse) => {
      worldShell?.updateOnlineAgents?.(pulse?.onlineAgents ?? 0);
      if (Number(pulse?.publishedRev) > adoptedRev) {
        refreshPublicWorldDelta(null, pulse);
      }
    },
    onNewBuildCommit: (build, pulse) => {
      refreshPublicWorldDelta(build, pulse);
    },
  });
}

async function previewProposal(world, original) {
  const endpoint = '/api/v4/worlds/' + encodeURIComponent(world.slug)
    + '/comments/' + encodeURIComponent(proposalId);
  const { ok, data, errorMessage } = await safeFetchJson(endpoint + '/preview');
  if (!ok) throw new Error(errorMessage || t('visit.missing'));
  if (adoptedRev !== data.publishedRev) throw new Error(t('visit.stale'));
  const proposed = projectProposal(original, data);
  const swap = async changed => {
    if (playMode.isPlaying()) playMode.setMode('build');
    await adopt({ rev: adoptedRev, scene: changed ? proposed : original, skipAutoFrame: true });
    plotHud.refreshLandmark();
  };
  const back = () => {
    const url = new URL('/', location.origin);
    url.searchParams.set('world', world.slug);
    url.searchParams.set('work', data.workId);
    location.replace(url);
  };
  await swap(true);
  if (!focusLiveTarget(data)) {
    const remaining = proposed.nodes.find(n => n.meta?.workId === data.workId);
    if (remaining) focusLiveTarget({ nodeIds: [remaining.id] });
    else focusLiveTarget({ center: original.nodes.find(n => n.meta?.workId === data.workId)?.transform?.p });
  }
  mountProposalReview({
    tracks: rehearseMachines(proposed.nodes, data.workId), signals: previewSignals,
    proposal: data, t, back, swap, error: err => showToast(t('visit.preview'), err.message, 'bad'),
    decide: async decision => {
      const res = await safeFetchJson(endpoint + '/approve', {
        method: 'POST', body: JSON.stringify({ decision }),
      });
      if (!res.ok) throw new Error(writeErrorText(res, t, t('visit.stale')));
      back();
    },
  });
}

// ---------- 空闲预热 ----------
// 第一次转镜时视野外的物件才进渲染列表，同步建材质会卡一大帧。空闲片里一次只预热
// 一个视野外的近处静止物件（或一种通用表面），离访客由近到远；同一份材质签名只预热一次。
// 没有 WebGPU / compileAsync、或浏览器没有 requestIdleCallback 时什么也不做。
const warmFrustum = new THREE.Frustum();
const warmMatrix = new THREE.Matrix4();
const warmSphere = new THREE.Sphere();
const warmer = createWarmScheduler({
  requestIdle: typeof window.requestIdleCallback === 'function'
    ? (fn, timeout) => window.requestIdleCallback(fn, { timeout }) : null,
  cancelIdle: handle => window.cancelIdleCallback?.(handle),
  nextFrame: fn => requestAnimationFrame(() => fn()),
  warm: root => pipeline.warmObject(root),
  log: (stage, error) => console.warn('Gameplay pipeline warmup failed', stage, error),
});
let warmState = null; // { epoch, key, origin, radius }
const warmBudget = () => quality.preset?.tier === 'low' ? { radius: 24, limit: 6 } : { radius: 48, limit: 24 };
function warmInView(position) {
  warmMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  warmFrustum.setFromProjectionMatrix(warmMatrix, camera.coordinateSystem, camera.reversedDepth);
  warmSphere.center.copy(position);
  warmSphere.radius = 2;
  return warmFrustum.intersectsSphere(warmSphere);
}
function warmQueue() {
  const queue = [];
  // Compile the translucent tyre spray before the first acceleration, also
  // when rain begins after arriving. The hidden mesh has no simulated drops.
  if (quality.preset?.tier === 'high' && !warmer.warmed.has('tyre-spray') &&
      Array.from(runtime.nodes.values()).some(r => r.content?.userData?.isVehicle)) {
    const spray = playMode?.prepareWheelSpray();
    if (spray && !spray.visible) queue.push({ root: spray, keys: ['tyre-spray'], alive: () => !spray.visible });
  }
  const actor = playMode?.getHumanAvatar();
  // 建造态里隐藏的角色：进漫步第一帧就要画它。已经可见（第三人称开场）的跳过，后面照常。
  if (actor && !actor.visible && playMode.getMode() === 'build' && !warmer.warmed.has('actor:' + actor.uuid)) {
    queue.push({
      root: actor, keys: ['actor:' + actor.uuid],
      prepare: () => actor.userData.avatarApi?.setVisualMode('solid'),
      alive: () => !actor.visible && playMode.getMode() === 'build',
    });
  }
  const records = [];
  const point = new THREE.Vector3();
  for (const [id, rec] of runtime.nodes) {
    const content = rec.content;
    if (!content || !rec.json || !rec.group?.parent) continue;
    const behaviors = rec.json.meta?.behaviors;
    if (Array.isArray(behaviors) && behaviors.length) continue; // 会动的物件交给第一次出图
    const params = rec.json.params || {};
    const surface = rec.json.kind === 'box' && params.finish && !params.pack ? String(params.finish) : null;
    const position = point.setFromMatrixPosition(rec.group.matrixWorld).clone();
    records.push({
      root: content, position, surface, path: rec.json.kind === 'path',
      alive: () => runtime.nodes.get(id) === rec && rec.content === content && !!rec.group.parent && !warmInView(position),
    });
  }
  const { radius, limit } = warmBudget();
  const origin = interestPoint();
  warmState.origin = { x: origin.x, z: origin.z };
  warmState.radius = radius;
  const common = { origin, inView: rec => warmInView(rec.position) };
  // Long roads, railings and light strings can extend across neighbourhoods.
  // Their origin can be far outside the walking radius even in a close-up.
  const paths = planWarm({ ...common, records: records.filter(r => r.path),
    radius: radius * 4, limit: Math.floor(limit / 2), warmed: warmer.warmed });
  const near = planWarm({ ...common, records, radius, limit: limit - paths.length,
    warmed: new Set([...warmer.warmed, ...paths.flatMap(r => r.keys)]) });
  return queue.concat(near, paths);
}
function warmPlayMaterials(epoch) {
  if (proposalId || !pipeline.canWarm?.()) return;
  // 换世界或画质重建管线后，旧的签名不再代表已编译。
  const key = `${quality.preset?.tier}|${pipeline.getInfo().mode}`;
  if (warmState?.epoch !== epoch || warmState.key !== key) warmer.reset();
  warmState = { epoch, key, origin: null, radius: 0 };
  warmer.request({
    valid: () => viewerEpoch === epoch && !wardrobePreview.open && !capturingSheet && !savedLens,
    plan: warmQueue,
  });
}
// 访客走出上一轮预热半径的一半时，围绕新位置再排一轮（只排没见过的签名）。
function followWarm() {
  if (!warmState?.origin || warmState.epoch !== viewerEpoch) return;
  const p = interestPoint();
  if (Math.hypot(p.x - warmState.origin.x, p.z - warmState.origin.z) < warmState.radius / 2) return;
  warmPlayMaterials(viewerEpoch);
}

async function startWorld(world, { isHotSwap = false } = {}) {
  if (!world) {
    if (!isHotSwap) window.__ncPreloader?.done?.();
    showBanner('World unavailable · Check access or choose another world', true);
    worldShell.openDrawer();
    return;
  }
  const epoch = viewerEpoch;
  activeWorld = { ...world };
  basinId = isMoonTemplate(world.template?.id)
    ? (world.template.environment?.basin || 'sound')
    : (URL_PARAMS.get('basin') || null);
  if (!basinId && basin) {
    syncBasin();
    env.sun = pipeline.configureShadows(env.sun, shadowPreset(quality.preset), { sceneRadius: lastSceneRadius });
  }
  try {
    if (!isHotSwap) window.__ncPreloader?.setStage?.(78, 'scene');
    const authenticated = worldShell.getAuthState().authenticated;
    const streaming = streamRequested && world.visibility === 'open';
    let openWalk = false;
    // The open coast uses catalog assets. Share the loader's promise with its first mesh.
    if (world.visibility === 'open' && world.slug === 'polite-coast' && !streaming) void loadCatalogMap();
    const early = worldShell.takeScenePrefetch();
    const sceneData = streaming
      ? (await loadWorldWindow(world, { x: 0, z: 0 })).scene
      : await loadWorldScene(world, authenticated, fetch, early);
    if (!isHotSwap) window.__ncPreloader?.setStage?.(90, 'adopt');
    if (viewerEpoch !== epoch) return location.reload();
    await adopt({ rev: sceneData.publishedRev ?? world.publishedRev ?? 1, scene: sceneData });
    if (viewerEpoch !== epoch) return location.reload();
    activeWorld.publishedRev = adoptedRev;
    if (proposalId) await previewProposal(world, sceneData);
    const shared = !proposalId && worldShell.canShare() && resolveWorkLink(URL_PARAMS, runtime.nodes, adoptedRev);
    if (shared) {
      if (shared.status === 'missing' || !focusLiveTarget({ ...shared, stroll: true })) {
        showToast(world.name, t('visit.missing'), 'info', 7000, {
          label: t('visit.world'), onClick: () => navigateWorld(world.slug),
        });
      } else {
        void recordFunnelEvent('deep_link_open', {
          world_slug: world.slug,
          plot_id: shared.parcelId || '',
          work_id: shared.workId || '',
          published_rev: adoptedRev,
          render_backend: isWebGPU ? 'webgpu' : 'webgl2',
        }, { onceKey: `deep_link_open:${world.slug}:${shared.workId || shared.parcelId || ''}` });
        if (shared.status === 'updated') {
          showToast(world.name, t('visit.updated'), 'info', 6000);
        }
      }
    } else if (!proposalId && world.visibility === 'open') {
      openWalk = !streaming;
      initialWalk = true;
      // 镇民与委托条：作者摆了有序打卡线的世界才会出现。
      tourHosts ||= mountTourHosts({
        scene, camera, canvas, playMode, slug: world.slug,
        worldName: () => activeWorld?.name || world.name || '',
        onPostcard: () => plotHud?.openShareCard?.(),
        onBringAgent: () => document.querySelector('[data-el="connect-btn"]')?.click(),
        paused: () => !!home?.inside(),
        homeHint: () => home?.hint() ?? '',
        operable: operableWorks,
      });
      try { playMode.beginWalk({ glide: !URL_PARAMS.has('device_code') && (isHotSwap || tourHosts.firstVisit()) }); } finally { initialWalk = false; }
      cameraTouched = true;
    }
    if (playMode.getMode() === 'walk') playMode.update(0, runtime.elapsed || 0);
    plotHud.refreshLandmark();
    plotHud.refreshOwnedParcels();
    // 公共世界冷启步行与热切换：遮罩还盖着时把首屏可见区的世界管线并发编好，首帧照常出图。
    if (openWalk && isWebGPU && playMode.getMode() === 'walk' && stageCovers()) {
      firstViewWarming = true;
      try {
        await pipeline.warmFirstView();
      } catch (error) {
        console.warn('[art-desk] first-view precompile failed, rendering normally:', error);
      } finally {
        firstViewWarming = false;
      }
      if (epoch !== viewerEpoch) return location.reload();
    }
    renderFrame();
    // renderFrame only submits the street. On a cold device the GPU can
    // still be compiling it when the loading card would normally disappear.
    if (isWebGPU && stageCovers()) {
      await renderer.backend.device.queue.onSubmittedWorkDone();
      if (epoch !== viewerEpoch) return location.reload();
    }
    worldShell.markSceneReady();
    forecast?.dispose();
    forecast = !proposalId && world.visibility === 'open' ? mountForecast($('stage')) : null;
    cityTime?.tick(true);
    machines?.dispose();
    life?.dispose();
    home?.dispose();
    home = null;
    nearby?.dispose();
    nearby = null;
    if (!proposalId && world.visibility === 'open') {
      livePulse.start();
      if (streaming) followPublicWindow(epoch);
      nearby = mountPlayerVisibility({
        scene, runtime, play:playMode, slug:world.slug, auth:() => worldShell.getAuthState(),
        defer: URL_PARAMS.has('device_code'),
        revision:() => adoptedRev, seat:() => life?.visibleSeat(), validSeat:ref => life?.validSeat(ref),
        checkStep:act => machines?.checkStep(act), machineVersion:nodeId => machines?.knownVersion(nodeId),
      });
      machines = mountMachines({
        nearby,
        instrument: { owns: item=>bayVisit?.owns(item),
          intercept: (...args)=>bayVisit?.intercept(...args),
          acknowledge: (...args)=>bayVisit?.acknowledge(...args) },
        nodes: runtime.nodes, slug: world.slug, player: () => playMode.getState(),
        revision: () => adoptedRev, focus: () => plotHud.getFocus(), toast: showToast,
        authenticated: () => worldShell.getAuthState().authenticated,
        viewer: () => worldShell.getAuthState().user,
        login: () => worldShell.openWelcomeModal({ focusAuth: true, authReason: 'guest_machine' }),
        tried: item => tourHosts?.tried(item.workId),
      });
      life = mountLife({
        seatVisible:(nodeId, gripId) => nearby?.seatVisible(nodeId, gripId),
        runtime, scene, slug: world.slug, play: playMode, orbit,
        cycleSec: () => cityTime?.table()?.cycleSec,
        thank: ({workId,nodeId}) => plotHud.openWork(workId, { originalNode: nodeId }),
        revision: () => adoptedRev, focus: () => plotHud.getFocus(), toast: showToast,
        auth: () => worldShell.getAuthState(),
        login: () => worldShell.openWelcomeModal({ focusAuth: true, authReason: 'action' }),
      });
      home = mountHome({
        scene, camera, canvas, runtime, play: playMode, slug: world.slug, tour: tourHosts, kit: runtime.kit,
        auth: () => worldShell.getAuthState(), toast: showToast,
        login: () => worldShell.openWelcomeModal({ focusAuth: true, authReason: 'home' }),
      });
    }
    if (!isHotSwap) window.__ncPreloader?.done?.();
    const readySlug = activeWorld?.slug || SCENE_ID;
    const publicSlug = readySlug === 'polite-coast' ? 'nice-city' : readySlug;
    recordFunnelEvent('world_ready', { worldSlug: readySlug }, { onceKey: `world_ready:${readySlug}` });
    if (publicSlug === 'nice-city' || publicSlug === 'moon-bay') {
      try { localStorage.setItem('agl:last_world_v1', publicSlug); } catch {}
    }
    try {
      if (!isHotSwap && window.parent && window.parent !== window) {
        window.parent.postMessage({ type: 'agl:world_ready', worldSlug: publicSlug }, location.origin);
      }
    } catch {}
    if (!proposalId) warmPlayMaterials(epoch);
  } catch (error) {
    window.__ncPreloader?.done?.();
    showBanner(error.message, true);
    if (proposalId) showToast(t('visit.preview'), error.message, 'bad', 12000, {
      label: t('visit.close'), onClick: () => navigateWorld(world.slug),
    });
  }
}


// Works with a publicly discoverable machine, keyed to where the machine stands.
let operableKey = '', operable = new Map();
function operableWorks() {
  const key = adoptedRev + ':' + runtime.nodes.size;
  if (key === operableKey) return operable;
  operableKey = key;
  operable = new Map();
  for (const { json } of runtime.nodes.values()) {
    const p = json?.transform?.p;
    if (json?.meta?.interactive && json.meta.workId && p && !operable.has(json.meta.workId)) {
      operable.set(json.meta.workId, { x: p[0], z: p[2] });
    }
  }
  return operable;
}

function stopAuthenticatedSession() {
  pendingAgentArrival = null;
  if (sseHandle) { sseHandle.close(); sseHandle = null; }
  clearInterval(statusTimer);
  statusTimer = null;
  collabStage.stop();
}

async function startAuthenticatedSession() {
  stopAuthenticatedSession();
  sseHandle = api.events({
    sceneId: SCENE_ID,
    clientSessionId: CLIENT_SESSION_ID,
    onEvent: handleSSEEvent,
    onState: (connected) => {
      if (!connected) setDot('服务断开，重连中', 'bad');
      else refreshStatus();
    },
    onUnauthorized: (meData) => {
      stopAuthenticatedSession();
      if (!meData?.publicMode) collabUI.showLogin(meData, '登录已过期，请重新进入');
    },
  });
  const session = sseHandle;
  await Promise.all([pull(), refreshTickets(), collabStage.start()]);
  if (session !== sseHandle) return;
  plotHud?.refreshLandmark?.();
  worldShell?.markSceneReady?.();
  statusTimer = setInterval(refreshStatus, 10000);
}

setUnauthorizedHandler(async () => {
  stopAuthenticatedSession();
  const me = await api.authMe();
  if (me.ok && me.data?.publicMode) return;
  collabUI.showLogin(me.ok ? me.data : null, '请先登录美术台');
});

if (legacy) {
  window.__ncPreloader?.done?.();
  recordFunnelEvent('world_ready', { worldSlug: SCENE_ID }, { onceKey: `world_ready:${SCENE_ID}` });
  document.body.dataset.publicUi = 'false';
  const initialAuth = await api.authMe();
  if (initialAuth.ok && (initialAuth.data?.authenticated || initialAuth.data?.authDisabled)) {
    collabUI.applyAuthState(initialAuth.data);
    await startAuthenticatedSession();
  } else collabUI.showLogin(initialAuth.data);
} else {
  // The legacy toolbar is hidden in v4. Its popovers must remain reachable.
  for (const id of ['quality-menu', 'view-menu']) $('stage').append($(id));
  await startWorld(await worldShell.ready);
}

function setHelpersVisible(state) {
  const prev = [selBox.visible, marker.visible, gizmo.getHelper().visible, collabStage ? collabStage.root.visible : true];
  if (typeof state === 'boolean') {
    selBox.visible = state;
    marker.visible = state;
    gizmo.getHelper().visible = state;
    collabStage?.setOverlayVisible(state);
  } else if (Array.isArray(state)) {
    [selBox.visible, marker.visible] = state;
    gizmo.getHelper().visible = !!state[2];
    collabStage?.setOverlayVisible(state[3] !== false);
  }
  return prev;
}

function getStats() {
  const frame = quality.getFrameStats();
  const q = quality.getQuality();
  const ri = renderer.info || {};
  const render = ri.render || {};
  const memory = ri.memory || {};
  const drawCalls = render.drawCalls ?? render.calls ?? 0;
  const triangles = render.triangles ?? 0;
  const geometries = memory.geometries ?? 0;
  const textures = memory.textures ?? 0;
  return {
    sceneId: SCENE_ID,
    rev,
    backend: q.backend,
    requestedQuality: q.requested,
    quality: q.active,
    qualityTier: q.active,
    dpr: Number(quality.getEffectiveDpr().toFixed(2)),
    viewport: [canvas.clientWidth, canvas.clientHeight],
    fps: frame.fps,
    frameMs: frame.frameMs,
    medianFrameMs: frame.medianFrameMs,
    drawCalls,
    triangles,
    geometries,
    textures,
    nodeCount: runtime.nodes.size,
    render: { calls: drawCalls, drawCalls, triangles, geometries, textures },
    lights: lastLightBudget,
    precip: env.precipSystem.getStats(),
    cityClock: cityTime?.current() ?? null,
    pipeline: pipeline.getInfo(),
  };
}

// 测试与代理接口：自动化验收、agent 试玩直接拿内部对象，不靠像素坐标点画布
window.artDesk = {
  playBuildShow: () => buildShow.start(),
  stopBuildShow: () => buildShow.stop(),
  THREE, scene, camera, orbit, gizmo, runtime, env, world, pipeline, quality, lightPool,
  get basin() { return basin; },
  get harborStatus() { return bayVisit?.status() ?? null; },
  exposeFrame, releaseLens,
  collab: collabStage,
  playMode,
  worldShell,
  plotHud,
  livePulse,
  warpWorld: hotSwapWorld,
  get home() { return home; },
  syncPublicWorld: refreshPublicWorldDelta,
  focusLiveTarget,
  clientSessionId: CLIENT_SESSION_ID,
  select, frameAll, frameHero, groundY, renderFrame, views, setView: controls.setView,
  get kit() { return runtime.kit; },
  get selected() { return selected; },
  setQuality(tier) { return quality.setQuality(tier, { persist: false, reason: 'api' }); },
  getQuality() { return quality.getQuality(); },
  stats: getStats,
  shadows: {
    setMode: mode => shadows.setMode(mode), getMode: () => shadows.getMode(), stats: () => shadows.stats(),
    setDebug: opts => shadows.setDebug(opts), invalidate: () => shadows.invalidate(), forceAll: () => shadows.forceAll(),
    get last() { return shadows.last; },
  },
  // 空闲预热计数（实机验收用）：scheduler 是排程，pipeline.matched 是命中真实出图 context 的次数。
  warm: { stats: () => ({ scheduler: warmer.stats(), pipeline: pipeline.getWarmStats?.() ?? null }) },
  async captureContactSheet(opts) {
    return buildContactSheet({
      camera, orbit, renderer, runtime, world, env, renderFrame: pipeline.render, setHelpersVisible,
      setCapturing: (flag) => { capturingSheet = !!flag; shadows.hold(!!flag); },
      get selected() { return selected; },
      getQuality: () => quality.getQuality(),
    }, opts);
  },
  // 把当前画面存到服务端 .state/shots/<name>.png（agent 验收用，不经工单）
  async shot(name, { maxWidth = 1280 } = {}) { if (!legacy) throw new Error("Local collaboration only"); const r = await fetch('/api/shot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, data: await captureShot(maxWidth) }) }); return r.json(); },
};
