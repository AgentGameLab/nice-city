// 零加载一键切换 Play ↔ Build 运行时（驱动 Drive 飙车 / Walk 漫游 / 声明式微交互 / 16m 地块网格 / 双署名铭牌）。
// 设计原则：与 Build 共享同一份 SceneRuntime 场景树，切换零重载、零重建几何体；遵守 prefers-reduced-motion 与 AA 对比度。
import * as THREE from 'three';
import { build as buildVehicleMesh } from '../objects/vehicle.js';
import { getLang, onLangChange, t, resolveText } from '../ugc/i18n.js';

const PARCEL_SIZE = 16;
const GRAVITY = 24;
const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _camGoal = new THREE.Vector3();
const _lookGoal = new THREE.Vector3();
const _box = new THREE.Box3();
const _tmpBox = new THREE.Box3();

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerpAngle(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function parcelIdOf(x, z) {
  return `p_${Math.floor(x / PARCEL_SIZE)}_${Math.floor(z / PARCEL_SIZE)}`;
}

function escapeText(s) {
  return String(s ?? '').slice(0, 240);
}

function makeWalkAvatar() {
  const g = new THREE.Group();
  g.name = 'play-walk-avatar';
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#e6b45c', roughness: 0.35, metalness: 0.15 });
  const headMat = new THREE.MeshStandardMaterial({ color: '#f3efe6', roughness: 0.3, metalness: 0.1 });
  const visorMat = new THREE.MeshStandardMaterial({ color: '#2ee6ff', emissive: '#2ee6ff', emissiveIntensity: 1.8, roughness: 0.2 });
  visorMat.userData.noWeather = true;

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.56, 6, 12), bodyMat);
  torso.position.y = 0.88;
  torso.castShadow = true;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 16, 14), headMat);
  head.position.y = 1.56;
  head.castShadow = true;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.12), visorMat);
  visor.position.set(0, 1.58, 0.22);
  g.add(torso, head, visor);
  return g;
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

export function createPlayMode({
  scene,
  camera,
  orbit,
  runtime,
  groundY,
  overlayEl,
  onModeChange = () => {},
  onToast = () => {},
}) {
  let mode = 'build'; // 'build' | 'drive' | 'walk'
  let gridVisible = false;
  let savedOrbitPos = null;
  let savedOrbitTarget = null;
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
  let drivenOriginalPos = null;
  let drivenOriginalRotY = 0;
  let fallbackCar = null;
  const walkAvatar = makeWalkAvatar();
  walkAvatar.visible = false;
  scene.add(walkAvatar);

  const parcelGrid = createParcelGridHelper(6, 0.12);
  scene.add(parcelGrid);

  // 键盘输入状态
  const keys = new Set();
  const likedWorks = new Set();
  const collectedCheckpoints = new Set();
  // L1 空间哈希分桶碰撞索引（16m cell -> collider[]）与按行为类型分桶索引（消除每帧 O(N) 全图 traverse/getWorldPosition）
  const colliderBuckets = new Map();
  const colliderCache = []; // { id, box, isJumpPad, jumpParams }
  const behaviorIndex = {
    hoverSpin: [],      // { content, axis, speedRad, bobAmp }
    nightEmissive: [],  // { mats: Material[], intensity }
    bubbles: [],        // { x, z, radiusSq, speaker, text, textI18n, renderedText }
    checkpoints: [],    // { id, x, z, label, labelI18n }
    attributions: [],   // { json, x, z, pos }
  };
  let lastIndexNodeCount = -1;
  let lastHudSpeedText = '';
  let lastHudParcelText = '';
  let lastHudCpText = '';
  let lastBubbleText = '';
  let lastAttrId = null;
  let lastNightFactor = -1;
  let colliderDirtyAt = 0;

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

  const $speedBar = hudRoot.querySelector('#play-speed-bar');
  const $modeBadge = hudRoot.querySelector('#play-mode-badge');
  const $speedVal = hudRoot.querySelector('#play-speed-val');
  const $parcelVal = hudRoot.querySelector('#play-parcel-val');
  const $cpVal = hudRoot.querySelector('#play-cp-val');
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
    const speaker = resolveText(entry.speakerI18n || entry.speaker) || 'Agent';
    const body = resolveText(entry.textI18n || entry.text);
    const sep = getLang() === 'en' ? ': ' : '：';
    return `💬 ${escapeText(speaker)}${sep}${escapeText(body)}`;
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

  function rebuildColliders() {
    colliderCache.length = 0;
    colliderBuckets.clear();
    behaviorIndex.hoverSpin.length = 0;
    behaviorIndex.nightEmissive.length = 0;
    behaviorIndex.bubbles.length = 0;
    behaviorIndex.checkpoints.length = 0;
    behaviorIndex.attributions.length = 0;

    for (const [id, rec] of runtime.nodes.entries()) {
      const json = rec.json;
      if (!json || !rec.group || !rec.group.visible) continue;
      const behaviors = Array.isArray(json.meta?.behaviors) ? json.meta.behaviors : [];

      if (json.meta?.attribution || behaviors.length) {
        rec.group.getWorldPosition(_v3);
        const wx = _v3.x, wz = _v3.z;
        if (json.meta?.attribution) {
          behaviorIndex.attributions.push({ json, x: wx, z: wz, pos: _v3.clone() });
        }
        for (const b of behaviors) {
          if (!b || typeof b !== 'object') continue;
          if (b.type === 'hover_spin' && rec.content) {
            behaviorIndex.hoverSpin.push({
              content: rec.content,
              axis: b.axis === 'x' || b.axis === 'z' ? b.axis : 'y',
              speedRad: THREE.MathUtils.degToRad(clamp(Number(b.speedDegPerSec) || 35, -180, 180)),
              bobAmp: clamp(Number(b.bobAmp) || 0, 0, 1.5),
            });
          } else if (b.type === 'night_emissive') {
            const mats = [];
            rec.group.traverse((o) => {
              if (o.material && 'emissiveIntensity' in o.material && o.material.emissive && o.material.emissive.getHex() !== 0) {
                mats.push(o.material);
              }
            });
            if (mats.length) {
              behaviorIndex.nightEmissive.push({ mats, intensity: clamp(Number(b.intensity) || 2.0, 0, 4) });
            }
          } else if (b.type === 'proximity_bubble') {
            const r = clamp(Number(b.radius) || 9, 2, 24);
            const speaker = json.meta?.attribution?.agentName || json.name || 'Agent';
            const speakerI18n = json.meta?.attribution?.agentNameI18n || json.meta?.titleI18n || json.meta?.i18n?.title || null;
            const bubbleEntry = {
              x: wx,
              z: wz,
              radiusSq: r * r,
              speaker,
              speakerI18n,
              text: b.text || '',
              textI18n: b.textI18n || b.i18n?.text || b.i18n || null,
              renderedText: '',
            };
            bubbleEntry.renderedText = formatBubbleLine(bubbleEntry);
            behaviorIndex.bubbles.push(bubbleEntry);
          } else if (b.type === 'checkpoint_collect') {
            behaviorIndex.checkpoints.push({
              id,
              x: wx,
              z: wz,
              label: b.label || json.name || '',
              labelI18n: b.labelI18n || b.i18n?.label || b.i18n || json.meta?.titleI18n || null,
            });
          }
        }
      }

      if (json.kind === 'terrain' || json.kind === 'group' || json.kind === 'path' || json.kind === 'scatter' || json.kind === 'fx') continue;
      if (id === drivenNodeId) continue;
      const jumpBeh = behaviors.find((b) => b?.type === 'jump_pad');
      _tmpBox.setFromObject(rec.group);
      if (_tmpBox.isEmpty()) continue;
      const size = _tmpBox.getSize(_v3);
      if (!jumpBeh && (size.y < 0.7 || (size.x > 60 && size.z > 60))) continue;
      const entry = {
        id,
        box: _tmpBox.clone(),
        isJumpPad: Boolean(jumpBeh),
        jumpParams: jumpBeh || null,
        kind: json.kind,
      };
      colliderCache.push(entry);
      const minGx = Math.floor((entry.box.min.x - 1.6) / PARCEL_SIZE);
      const maxGx = Math.floor((entry.box.max.x + 1.6) / PARCEL_SIZE);
      const minGz = Math.floor((entry.box.min.z - 1.6) / PARCEL_SIZE);
      const maxGz = Math.floor((entry.box.max.z + 1.6) / PARCEL_SIZE);
      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gz = minGz; gz <= maxGz; gz++) {
          const bk = `${gx},${gz}`;
          let arr = colliderBuckets.get(bk);
          if (!arr) { arr = []; colliderBuckets.set(bk, arr); }
          arr.push(entry);
        }
      }
    }
    lastIndexNodeCount = runtime.nodes.size;
    lastNightFactor = -1;
    colliderDirtyAt = performance.now();
  }

  function queryNearbyColliders(x, z) {
    const gx = Math.floor(x / PARCEL_SIZE);
    const gz = Math.floor(z / PARCEL_SIZE);
    return colliderBuckets.get(`${gx},${gz}`) || [];
  }

  function findNearestDrivableVehicle(refX, refZ) {
    let best = null;
    let bestDist = Infinity;
    for (const [id, rec] of runtime.nodes.entries()) {
      if (rec.json?.kind !== 'vehicle') continue;
      if (rec.json?.params?.drivable === false) continue;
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

  function releaseDrivenVehicle() {
    if (drivenNodeId) {
      const rec = runtime.nodes.get(drivenNodeId);
      if (rec?.group && drivenOriginalPos) {
        rec.group.position.copy(drivenOriginalPos);
        rec.group.rotation.y = drivenOriginalRotY;
      }
      drivenNodeId = null;
      drivenOriginalPos = null;
    }
    if (fallbackCar) fallbackCar.visible = false;
  }

  function getActiveEntityGroup() {
    if (mode === 'walk') return walkAvatar;
    if (drivenNodeId) {
      const rec = runtime.nodes.get(drivenNodeId);
      if (rec?.group) return rec.group;
    }
    return ensureFallbackCar();
  }

  function setParcelGridVisible(next) {
    gridVisible = Boolean(next);
    parcelGrid.visible = gridVisible;
    const baseY = groundY(0, 0);
    if (Number.isFinite(baseY)) parcelGrid.position.y = baseY + 0.14;
    return gridVisible;
  }

  function setMode(nextMode) {
    const targetMode = ['build', 'drive', 'walk'].includes(nextMode) ? nextMode : 'build';
    if (targetMode === mode) return mode;

    const prevMode = mode;
    if (prevMode === 'build') {
      savedOrbitPos = camera.position.clone();
      savedOrbitTarget = orbit.target.clone();
    }

    if (targetMode === 'build') {
      releaseDrivenVehicle();
      walkAvatar.visible = false;
      orbit.enabled = true;
      keys.clear();
      // 丝滑停留在当前漫游位置上方，方便「玩到哪、就在哪原地 Build」
      const focusX = state.x;
      const focusZ = state.z;
      const focusY = Math.max(state.y + 1.2, groundY(focusX, focusZ) + 1.2);
      orbit.target.set(focusX, focusY, focusZ);
      camera.position.set(
        focusX - Math.sin(state.yaw) * 18,
        focusY + 12,
        focusZ - Math.cos(state.yaw) * 18,
      );
      orbit.update();
      $speedBar.hidden = true;
      $bubble.hidden = true;
      mode = 'build';
      onModeChange(mode, prevMode);
      return mode;
    }

    // 进入 Play 模式（drive 或 walk）
    lastPlaySubMode = targetMode;
    orbit.enabled = false;
    keys.clear();

    if (prevMode === 'build') {
      // 从 Build 进入 Play：优先接管最近的 Agent 载具，否则落点在当前注视点
      const refX = orbit.target.x;
      const refZ = orbit.target.z;
      if (targetMode === 'drive') {
        const nearest = findNearestDrivableVehicle(refX, refZ);
        if (nearest) {
          drivenNodeId = nearest.id;
          drivenOriginalPos = nearest.rec.group.position.clone();
          drivenOriginalRotY = nearest.rec.group.rotation.y;
          state.x = nearest.pos.x;
          state.z = nearest.pos.z;
          state.y = nearest.pos.y;
          state.yaw = nearest.rec.group.rotation.y;
        } else {
          const car = ensureFallbackCar();
          car.visible = true;
          state.x = refX;
          state.z = refZ;
          state.y = groundY(refX, refZ);
          state.yaw = Math.atan2(orbit.target.x - camera.position.x, orbit.target.z - camera.position.z);
          car.position.set(state.x, state.y, state.z);
          car.rotation.y = state.yaw;
        }
      } else {
        state.x = refX;
        state.z = refZ;
        state.y = groundY(refX, refZ);
        state.yaw = Math.atan2(orbit.target.x - camera.position.x, orbit.target.z - camera.position.z);
      }
      state.speed = 0;
      state.vy = 0;
      state.grounded = true;
    } else if (prevMode === 'drive' && targetMode === 'walk') {
      // 下车步行：留在车旁 2.5m
      const carX = state.x;
      const carZ = state.z;
      releaseDrivenVehicle();
      state.x = carX + Math.cos(state.yaw) * 2.4;
      state.z = carZ - Math.sin(state.yaw) * 2.4;
      state.y = groundY(state.x, state.z);
      state.speed = 0;
    } else if (prevMode === 'walk' && targetMode === 'drive') {
      const nearest = findNearestDrivableVehicle(state.x, state.z);
      if (nearest && Math.hypot(nearest.pos.x - state.x, nearest.pos.z - state.z) < 28) {
        drivenNodeId = nearest.id;
        drivenOriginalPos = nearest.rec.group.position.clone();
        drivenOriginalRotY = nearest.rec.group.rotation.y;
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

    walkAvatar.visible = targetMode === 'walk';
    if (targetMode === 'walk') {
      walkAvatar.position.set(state.x, state.y, state.z);
      walkAvatar.rotation.y = state.yaw;
    }

    mode = targetMode;
    rebuildColliders();
    $speedBar.hidden = false;
    $modeBadge.textContent = mode === 'drive' ? t('play.badgeDrive') : t('play.badgeWalk');
    $keysHint.textContent = mode === 'drive' ? t('play.keysDrive') : t('play.keysWalk');
    onModeChange(mode, prevMode);
    return mode;
  }

  function togglePlayBuild() {
    if (mode === 'build') return setMode(lastPlaySubMode);
    return setMode('build');
  }

  // L0/L1 安全声明式微交互每帧更新：仅遍历预分桶缓存 + DOM 脏检查零回流
  let totalCheckpoints = 0;
  function updateBehaviors(dt, elapsed, nightFactor) {
    if (runtime.nodes.size !== lastIndexNodeCount) rebuildColliders();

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
      if (collectedCheckpoints.has(cp.id)) continue;
      const dx = cp.x - state.x, dz = cp.z - state.z;
      if (dx * dx + dz * dz < 20.25) {
        collectedCheckpoints.add(cp.id);
        const cpLabel = resolveText(cp.labelI18n || cp.label) || t('play.checkpointDefault');
        onToast(t('play.checkpointToastTitle'), `${cpLabel} (${collectedCheckpoints.size}/${totalCheckpoints})`, 'done', 3000);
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
    let closestAttrDistSq = 324;
    for (let i = 0; i < behaviorIndex.attributions.length; i++) {
      const a = behaviorIndex.attributions[i];
      const dx = a.x - state.x, dz = a.z - state.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < closestAttrDistSq) {
        closestAttrDistSq = d2;
        closestAttr = a;
      }
    }
    const nextAttrId = closestAttr ? closestAttr.json.id : null;
    if (nextAttrId !== lastAttrId) {
      lastAttrId = nextAttrId;
      if (closestAttr) showAttributionCard(closestAttr.json, closestAttr.pos);
      else $attrCard.hidden = true;
    }

    if (totalCheckpoints > 0) {
      const cpText = `★ ${collectedCheckpoints.size}/${totalCheckpoints}`;
      if (cpText !== lastHudCpText) {
        lastHudCpText = cpText;
        $cpVal.textContent = cpText;
      }
      if ($cpVal.hidden) $cpVal.hidden = false;
    } else if (!$cpVal.hidden) {
      $cpVal.hidden = true;
    }
  }

  function update(dt, elapsed = 0, nightFactor = 0) {
    updateBehaviors(dt, elapsed, nightFactor);
    if (mode === 'build') return;

    if (performance.now() - colliderDirtyAt > 2500) rebuildColliders();
    if (state.jumpCooldown > 0) state.jumpCooldown = Math.max(0, state.jumpCooldown - dt);

    const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const turn = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
    const brake = keys.has('Space');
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

      const steerRate = brake ? 2.8 : 2.1;
      const speedFactor = clamp(Math.abs(state.speed) / 6, 0, 1);
      const dirSign = state.speed >= -0.1 ? 1 : -1;
      state.steer += (turn * 0.45 - state.steer) * Math.min(1, 10 * dt);
      state.yaw += turn * steerRate * speedFactor * dirSign * dt;

      const nextX = state.x + Math.sin(state.yaw) * state.speed * dt;
      const nextZ = state.z + Math.cos(state.yaw) * state.speed * dt;

      // 空间哈希邻域碰撞 + 跳台检测（O(1) 替代 O(N)）
      let blocked = false;
      const nearby = queryNearbyColliders(nextX, nextZ);
      for (let i = 0; i < nearby.length; i++) {
        const col = nearby[i];
        if (col.isJumpPad) {
          if (nextX >= col.box.min.x - 1.5 && nextX <= col.box.max.x + 1.5 &&
              nextZ >= col.box.min.z - 1.5 && nextZ <= col.box.max.z + 1.5 &&
              state.jumpCooldown <= 0 && Math.abs(state.speed) > 4) {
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
        if (state.y < col.box.max.y - 0.3 &&
            nextX > col.box.min.x - 1.1 && nextX < col.box.max.x + 1.1 &&
            nextZ > col.box.min.z - 1.1 && nextZ < col.box.max.z + 1.1) {
          blocked = true;
          state.speed = -state.speed * 0.32;
          break;
        }
      }
      if (!blocked) {
        state.x = nextX;
        state.z = nextZ;
      }

      // 车轮滚动与前轮转向动画
      const wheels = entity?.userData?.wheels;
      if (Array.isArray(wheels)) {
        for (const w of wheels) {
          if (w.front) w.pivot.rotation.y = state.steer;
          w.spinGroup.rotation.x += (state.speed * dt) / Math.max(0.2, w.radius || 0.36);
        }
      }
    } else {
      // Walk 模式
      const moveSpd = sprint ? 11.5 : 6.4;
      state.yaw += turn * 2.5 * dt;
      state.speed = fwd * moveSpd;
      const nextX = state.x + Math.sin(state.yaw) * state.speed * dt;
      const nextZ = state.z + Math.cos(state.yaw) * state.speed * dt;
      let blocked = false;
      const nearbyWalk = queryNearbyColliders(nextX, nextZ);
      for (let i = 0; i < nearbyWalk.length; i++) {
        const col = nearbyWalk[i];
        if (col.isJumpPad) {
          if (nextX >= col.box.min.x - 0.8 && nextX <= col.box.max.x + 0.8 &&
              nextZ >= col.box.min.z - 0.8 && nextZ <= col.box.max.z + 0.8 &&
              state.jumpCooldown <= 0) {
            state.vy = clamp(Number(col.jumpParams?.boostY) || 12, 4, 18);
            state.grounded = false;
            state.jumpCooldown = 0.8;
          }
          continue;
        }
        if (state.y < col.box.max.y - 0.4 &&
            nextX > col.box.min.x - 0.5 && nextX < col.box.max.x + 0.5 &&
            nextZ > col.box.min.z - 0.5 && nextZ < col.box.max.z + 0.5) {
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

    // 垂直地形贴合与滞空重力
    const gY = groundY(state.x, state.z);
    if (!state.grounded || state.y > gY + 0.08) {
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

    entity.position.set(state.x, state.y, state.z);
    entity.rotation.y = state.yaw;

    // 丝滑追尾电影相机（遵守 reduced-motion）
    const backDist = mode === 'drive' ? 9.5 + Math.min(3.5, Math.abs(state.speed) * 0.12) : 5.4;
    const upDist = mode === 'drive' ? 3.8 : 2.6;
    _camGoal.set(
      state.x - Math.sin(state.yaw) * backDist,
      Math.max(state.y + upDist, groundY(state.x - Math.sin(state.yaw) * backDist, state.z - Math.cos(state.yaw) * backDist) + 1.4),
      state.z - Math.cos(state.yaw) * backDist,
    );
    _lookGoal.set(
      state.x + Math.sin(state.yaw) * (mode === 'drive' ? 5.5 : 2.5),
      state.y + (mode === 'drive' ? 1.4 : 1.5),
      state.z + Math.cos(state.yaw) * (mode === 'drive' ? 5.5 : 2.5),
    );
    const camSmooth = reducedMotion() ? 1 : Math.min(1, dt * 6.5);
    camera.position.lerp(_camGoal, camSmooth);
    orbit.target.lerp(_lookGoal, camSmooth);
    camera.lookAt(orbit.target);

    // 更新底部 HUD 读数（脏检查零冗余 DOM 写入）
    const kmh = Math.round(Math.abs(state.speed) * 3.6);
    const speedStr = mode === 'drive' ? `${kmh} km/h` : (kmh > 2 ? t('play.walkMoving') : t('play.walkIdle'));
    if (speedStr !== lastHudSpeedText) {
      lastHudSpeedText = speedStr;
      $speedVal.textContent = speedStr;
    }
    const parcelStr = `Plot ${parcelIdOf(state.x, state.z)}`;
    if (parcelStr !== lastHudParcelText) {
      lastHudParcelText = parcelStr;
      $parcelVal.textContent = parcelStr;
    }
  }

  function handleKeyDown(e) {
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target?.isContentEditable;
    if (typing) return false;

    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      togglePlayBuild();
      return true;
    }
    if (mode === 'build') return false;

    if (e.code === 'KeyF') {
      e.preventDefault();
      setMode(mode === 'drive' ? 'walk' : 'drive');
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setMode('build');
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

  addEventListener('keyup', handleKeyUp);
  addEventListener('blur', () => keys.clear());
  onLangChange(refreshPlayLocale);

  return {
    getMode: () => mode,
    isPlaying: () => mode !== 'build',
    setMode,
    togglePlayBuild,
    setParcelGridVisible,
    isParcelGridVisible: () => gridVisible,
    showAttributionCard,
    handleKeyDown,
    update,
    rebuildColliders,
    getState: () => ({ ...state, mode, parcelId: parcelIdOf(state.x, state.z), checkpoints: collectedCheckpoints.size, totalCheckpoints }),
  };
}
