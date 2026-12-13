// 零加载一键切换 Play ↔ Build 运行时（驱动 Drive 飙车 / Walk 漫游 / 声明式微交互 / 16m 地块网格 / 双署名铭牌）。
// 设计原则：与 Build 共享同一份 SceneRuntime 场景树，切换零重载、零重建几何体；遵守 prefers-reduced-motion 与 AA 对比度。
import { createReactions, createSoundField } from './reaction.js';
import { WEATHER_UNIFORMS } from '../render/weather-uniforms.js';
import * as THREE from 'three';
import { build as buildVehicleMesh } from '../objects/vehicle.js';
import { getLang, onLangChange, t, resolveText } from '../ugc/i18n.js';
import { buildHumanAvatar, buildAgentAvatar, HUMAN_PALETTES, disposeAvatar } from './avatar-builder.js';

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
  publicUi = false,
  onModeChange = () => {},
  onHudUpdate = null,
  onNearbyWork = null,
  getSignals = null,
  getTidePhase = null,
  onCustomizeAvatar = null,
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
  const humanAvatar = buildHumanAvatar({ mode: 'holo', pose: 'standing' });
  let restSeat = null, returnPoint = null, lifeHolding = false, reaching = false;
  function setRestSeat(next) {
    if (next && mode !== 'walk') return;
    if (!next && !restSeat) return;
    if (next && !restSeat) {
      returnPoint = {x:state.x,y:state.y,z:state.z};
      keys.clear();
    }
    if (next) {
      const {x,y,z} = next.position;
      Object.assign(state, {x,y,z,speed:0,vy:0,grounded:true});
    } else if (returnPoint) {
      Object.assign(state,returnPoint);
      returnPoint = null;
    }
    restSeat = next;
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

  // 键盘输入状态
  const keys = new Set();
  const likedWorks = new Set();
  const collectedCheckpoints = new Set();
  // L1 空间哈希分桶碰撞索引（16m cell -> collider[]）与脏节点增量维护（稳态零全城遍历）
  const colliderBuckets = new Map();
  const colliderCache = []; // { id, box, isJumpPad, jumpParams, kind }
  const colliderById = new Map(); // id -> { entry, bucketKeys, cacheIdx }
  const behaviorByNode = new Map(); // id -> Set<'hoverSpin'|'nightEmissive'|'bubbles'|'checkpoints'|'attributions'>
  const dirtyNodes = new Map(); // id -> 'add' | 'update' | 'remove'
  const sounds = createSoundField();
  const responses = createReactions({
    playNote: sounds.playNote,
    covered: ({ x, y, z }) => queryNearbyColliders(x, z).some(({ id, box }) => {
      const h = box.min.y + responses.height(id);
      return h >= y + 1.85 && h <= y + 10 && x >= box.min.x && x <= box.max.x && z >= box.min.z && z <= box.max.z;
    }),
  });
  const behaviorIndex = {
    hoverSpin: [],      // { nodeId, content, axis, speedRad, bobAmp }
    nightEmissive: [],  // { nodeId, mats: Material[], intensity }
    bubbles: [],        // { nodeId, x, z, radiusSq, speaker, speakerI18n, text, textI18n, renderedText }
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
  let onDeck = null, eyeView = false, pitch = 0, stride = 0;
  // A map may supply traversable decks, but never gets control of the camera.
  // Only a visitor requesting the immersive view opts in to the arrival pose.
  function walkDeck(deck, point) {
    onDeck = deck;
    eyeView = !!deck;
    if (!deck || !point) return;
    return landOnDeck(point);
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
    if (!eyeView || mode!=='walk') return;
    state.yaw-=dx*.004;
    pitch=clamp(pitch-dy*.003,-1.25,1.22);
  }
  let arrivalFocus = null;
  const boardReach = 5.5;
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
  for (const [code, glyph] of [['KeyA','←'], ['KeyD','→'], ['Space','●'], ['KeyS','↓'], ['KeyW','↑']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = glyph;
    button.setAttribute('aria-label', code);
    button.addEventListener('pointerdown', e => {
      e.preventDefault();
      button.setPointerCapture(e.pointerId);
      keys.add(code);
    });
    for (const event of ['lostpointercapture', 'pointerup', 'pointercancel']) {
      button.addEventListener(event, () => keys.delete(code));
    }
    touch.appendChild(button);
  }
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
    const speaker = resolveText(entry.speakerI18n || entry.speaker) || 'Agent';
    const body = resolveText(entry.textI18n || entry.text);
    if (publicUi && runtime.nodes.get(entry.nodeId)?.json?.meta?.interactive) return escapeText(body);
    const sep = getLang() === 'en' ? ': ' : '：';
    return `${escapeText(speaker)}${sep}${escapeText(body)}`;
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

  function removeNodeFromIndex(id) {
    responses.remove(id);
    const colMeta = colliderById.get(id);
    if (colMeta) {
      const { entry, bucketKeys, cacheIdx } = colMeta;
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
          const speaker = json.meta?.attribution?.agentName || json.name || 'Agent';
          const speakerI18n = json.meta?.attribution?.agentNameI18n || json.meta?.titleI18n || json.meta?.i18n?.title || null;
          const bubbleEntry = {
            nodeId: id,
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
          trackCat('bubbles');
        } else if (b.type === 'checkpoint_collect') {
          behaviorIndex.checkpoints.push({
            nodeId: id,
            id,
            x: wx,
            z: wz,
            label: b.label || json.name || '',
            labelI18n: b.labelI18n || b.i18n?.label || b.i18n || json.meta?.titleI18n || null,
          });
          trackCat('checkpoints');
        }
      }
    }

    if (json.kind === 'terrain' || json.kind === 'group' || json.kind === 'path' || json.kind === 'scatter' || json.kind === 'fx') return;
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
    const roof = size.y < 0.7 && size.x > 1 && size.z > 1
      && _tmpBox.min.y >= groundY(rec.group.position.x, rec.group.position.z) + 1.85;
    if (!jumpBeh && ((!roof && size.y < 0.7) || (size.x > 60 && size.z > 60))) return;
    const entry = {
      id,
      box: _tmpBox.clone(),
      hulls: hulls?.map(h => {
        const shape = new THREE.Box3(new THREE.Vector3(h.minX,0,h.minZ), new THREE.Vector3(h.maxX,3.5,h.maxZ));
        return shape.applyMatrix4(rec.content.matrixWorld);
      }),
      // Fabric canopies have two narrow posts with walkable space in between.
      awning: json.kind === 'arch' && json.params?.preset === 'awning',
      isJumpPad: Boolean(jumpBeh),
      jumpParams: jumpBeh || null,
      kind: json.kind,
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
    ? runtime.onNodeMutated((nodeId, kind) => markNodeDirty(nodeId, kind || 'update'))
    : null;

  function rebuildColliders() {
    colliderCache.length = 0;
    colliderBuckets.clear();
    colliderById.clear();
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
    if (!indexedInitialized) {
      if (runtime.nodes.size > 0) rebuildColliders();
      return;
    }
    if (!unsubNodeMutated && runtime.nodes.size !== lastIndexNodeCount) {
      rebuildColliders();
      return;
    }
    if (dirtyNodes.size === 0) return;
    for (const [id, kind] of dirtyNodes.entries()) {
      removeNodeFromIndex(id);
      if (kind !== 'remove') indexSingleNode(id);
      incrementalUpdateCount++;
    }
    dirtyNodes.clear();
    lastIndexNodeCount = runtime.nodes.size;
  }

  function queryNearbyColliders(x, z) {
    const gx = Math.floor(x / PARCEL_SIZE);
    const gz = Math.floor(z / PARCEL_SIZE);
    return colliderBuckets.get(`${gx},${gz}`) || [];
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

  function releaseDrivenVehicle() {
    if (drivenNodeId) {
      const prevId = drivenNodeId;
      const rec = runtime.nodes.get(prevId);
      if (rec?.group && drivenOriginalPos) {
        rec.group.position.copy(drivenOriginalPos);
        rec.group.rotation.y = drivenOriginalRotY;
        rec.group.updateMatrixWorld(true);
      }
      drivenNodeId = null;
      drivenOriginalPos = null;
      markNodeDirty(prevId, 'update');
    }
    if (fallbackCar) fallbackCar.visible = false;
  }

  function getActiveEntityGroup() {
    if (mode === 'walk') return humanAvatar;
    if (drivenNodeId) {
      const rec = runtime.nodes.get(drivenNodeId);
      if (rec?.group) return rec.group;
    }
    return ensureFallbackCar();
  }

  function syncHumanAvatarTransform(dt = 0, elapsed = 0) {
    if (humanAvatar.userData.suppressedByWardrobe || (mode === 'build' && publicUi)) {
      humanAvatar.visible = false;
      return;
    }
    const api = humanAvatar.userData.avatarApi;
    const rm = reducedMotion();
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
      humanAvatar.scale.setScalar(0.86);
      const seatBack = 0.18;
      humanAvatar.position.set(
        state.x - Math.sin(state.yaw) * seatBack,
        state.y + 0.42,
        state.z - Math.cos(state.yaw) * seatBack,
      );
      humanAvatar.rotation.y = state.yaw;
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
    api.update(dt, elapsed, { speed: state.speed, reducedMotion: rm, holding: lifeHolding, reaching });
  }

  function setParcelGridVisible(next) {
    gridVisible = Boolean(next);
    parcelGrid.visible = gridVisible;
    const baseY = groundY(0, 0);
    if (Number.isFinite(baseY)) parcelGrid.position.y = baseY + 0.14;
    return gridVisible;
  }

  function blocks(col, x, y, z, radius, height) {
    const { box } = col;
    const lift = responses.height(col.id);
    if (y + height <= box.min.y + lift || y >= box.max.y + lift - 0.35
      || x <= box.min.x - radius || x >= box.max.x + radius
      || z <= box.min.z - radius || z >= box.max.z + radius) return false;
    if (col.hulls) return col.hulls.some(b=>x>b.min.x-radius && x<b.max.x+radius &&
      z>b.min.z-radius && z<b.max.z+radius && y+height>b.min.y && y<b.max.y);
    if (!col.awning) return true;
    return Math.min(Math.abs(box.min.x - x), Math.abs(box.max.x - x)) < radius + 0.1
      && Math.min(Math.abs(box.min.z - z), Math.abs(box.max.z - z)) < radius + 0.1;
  }

  // Start at the closest authored activity in the arrival view, or step back
  // along the creator's camera axis until both feet have clear ground.
  function beginWalk() {
    if (mode !== 'build') return;
    flushDirtyNodes();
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
    if (publicUi && targetMode === 'drive') {
      const { x, z } = mode === 'walk' ? state : orbit.target;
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
    if (prevMode === 'build') {
      savedOrbitPos = camera.position.clone();
      savedOrbitTarget = orbit.target.clone();
    }

    if (targetMode === 'build') {
      releaseDrivenVehicle();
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

    if (prevMode === 'build') {
      // 从 Build 进入 Play：优先接管最近的 Agent 载具，否则落点在当前注视点
      const refX = orbit.target.x;
      const refZ = orbit.target.z;
      if (targetMode === 'drive') {
        const nearest = findNearestDrivableVehicle(refX, refZ, preferredId);
        if (!nearest && preferredId) { orbit.enabled = true; return mode; }
        if (nearest) {
          drivenNodeId = nearest.id;
          markNodeDirty(drivenNodeId, 'update');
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
        state.y = groundY(refX, refZ) ?? 0;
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
      const nearest = findNearestDrivableVehicle(state.x, state.z, preferredId);
      if (nearest && (publicUi || Math.hypot(nearest.pos.x - state.x, nearest.pos.z - state.z) < 28)) {
        drivenNodeId = nearest.id;
        markNodeDirty(drivenNodeId, 'update');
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

    mode = targetMode;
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
    if (mode === 'build') return setMode(publicUi ? 'walk' : lastPlaySubMode);
    return setMode('build');
  }

  // L0/L1 安全声明式微交互每帧更新：仅消费脏节点增量队列 + 预分桶缓存 + DOM 脏检查零回流
  let totalCheckpoints = 0;
  function updateBehaviors(dt, elapsed, nightFactor) {
    flushDirtyNodes();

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
    } else if (!$cpVal.hidden) {
      $cpVal.hidden = true;
    }
  }

  function update(dt, elapsed = 0, nightFactor = 0) {
    updateBehaviors(dt, elapsed, nightFactor);
    responses.step(dt, state, mode, nightFactor, WEATHER_UNIFORMS.uWetness.value, reducedMotion(), getSignals?.(), getTidePhase?.());
    if (mode === 'build') {
      syncHumanAvatarTransform(dt, elapsed);
      return;
    }

    if (state.jumpCooldown > 0) state.jumpCooldown = Math.max(0, state.jumpCooldown - dt);

    const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const turn = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0);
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
        if (blocks(col, nextX, state.y, nextZ, 1.1, 1.65)) {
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
      let fromY=onDeck?.(state.x,state.z), blocked=false;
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

    // Grip height, including elevated decks, comes from the object's local frame.
    const gY = groundY(state.x, state.z) ?? 0;
    if (restSeat) {
      state.y = restSeat.position.y;
      state.vy = 0;
    } else if (!state.grounded || state.y > gY + 0.08) {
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
    syncHumanAvatarTransform(dt, elapsed);

    // 丝滑追尾电影相机（遵守 reduced-motion）
    let backDist = mode === 'drive' ? 9.5 + Math.min(3.5, Math.abs(state.speed) * 0.12) : 4.6;
    if (mode === 'walk') {
      const sx = Math.sin(state.yaw), sz = Math.cos(state.yaw);
      // Shorten the boom before it can cross a wall. Test segments across cell boundaries.
      for (let d = 0.45; d < backDist; d += 0.3) {
        const x = state.x - sx * d, z = state.z - sz * d;
        if (queryNearbyColliders(x, z).some(c => c.id !== restSeat?.nodeId && !c.isJumpPad && blocks(c, x, state.y + eye + .1, z, 0.15, 0.55))) {
          backDist = Math.max(0.28, d - 0.35);
          break;
        }
      }
    }
    const upDist = mode === 'drive' ? 3.8 : eye + .17 + backDist * 0.13;
    // Offset the walking shoulder without crossing either edge of a doorway.
    let shoulder = mode === 'walk' ? Math.min(0.69, Math.max(0, backDist - 1.2) * 0.26) : 0;
    if (shoulder) {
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
      Math.max(state.y + upDist, groundY(state.x - Math.sin(state.yaw) * backDist, state.z - Math.cos(state.yaw) * backDist) + 1.4),
      state.z - Math.cos(state.yaw) * backDist - Math.sin(state.yaw) * shoulder,
    );
    _lookGoal.set(
      state.x + Math.cos(state.yaw) * shoulder * 0.64 + Math.sin(state.yaw) * (mode === 'drive' ? 5.5 : 2.5),
      state.y + (mode === 'drive' ? 1.4 : eye),
      state.z - Math.sin(state.yaw) * shoulder * 0.64 + Math.cos(state.yaw) * (mode === 'drive' ? 5.5 : 2.5),
    );
    const camSmooth = snapWalk || reducedMotion() ? 1 : Math.min(1, dt * 6.5);
    snapWalk = false;
    if (mode === 'walk' && backDist < 1.2) camera.position.copy(_camGoal);
    else camera.position.lerp(_camGoal, camSmooth);
    if (mode === 'walk') {
      // Smoothing can cut a corner across a post even when both endpoints are clear.
      const dx = camera.position.x - state.x, dz = camera.position.z - state.z;
      const distance = Math.hypot(dx, dz);
      for (let d = 0.28; d < distance; d += 0.18) {
        const ratio = d / distance, x = state.x + dx * ratio, z = state.z + dz * ratio;
        const y = state.y + eye + (camera.position.y - state.y - eye) * ratio;
        if (queryNearbyColliders(x, z).some(c => c.id !== restSeat?.nodeId && !c.isJumpPad && blocks(c, x, y - 0.1, z, 0.19, 0.44))) {
          const safe = Math.max(0.13, d - 0.24) / distance;
          camera.position.set(state.x + dx * safe, state.y + eye + .11, state.z + dz * safe);
          break;
        }
      }
      if (Math.hypot(camera.position.x - state.x, camera.position.z - state.z) < 1.85) humanAvatar.visible = false;
    }
    orbit.target.lerp(_lookGoal, camSmooth);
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
    let hudChanged = false;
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
        checkpointsText: totalCheckpoints > 0 ? lastHudCpText : '',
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
      if (!e.repeat) setMode(mode === 'drive' ? 'walk' : 'drive');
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
    removeEventListener('keyup', handleKeyUp);
    removeEventListener('blur', handleBlur);
    if (typeof unsubLang === 'function') unsubLang();
    if (typeof unsubNodeMutated === 'function') unsubNodeMutated();
    releaseDrivenVehicle();
    humanAvatar.removeFromParent();
    disposeAvatar(humanAvatar);
    if (fallbackCar) {
      fallbackCar.removeFromParent();
      disposeAvatar(fallbackCar);
      fallbackCar = null;
    }
    parcelGrid.removeFromParent();
    parcelGrid.geometry?.dispose?.();
    parcelGrid.material?.dispose?.();
    sounds.dispose();
    touch.remove();
    hudRoot.remove();
  }

  return {
    beginWalk,
    walkDeck, panWalk, inFirstPerson:()=>eyeView && mode==='walk',
    toggleEyes:()=>{ if(onDeck){eyeView=!eyeView;snapWalk=true;} },
    visit,
    focusOnFoot,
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
    markNodeDirty,
    setHumanAvatarPalette,
    cycleHumanAvatarPalette,
    randomizeHumanAvatarPalette,
    setHumanAvatarHeadwear,
    getHumanAvatarConfig: () => humanAvatar.userData.avatarApi.getConfig(),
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
    getState: () => ({ ...state, mode, drivenNodeId, loaner: mode === 'drive' && !drivenNodeId, parcelId: parcelIdOf(state.x, state.z), checkpoints: collectedCheckpoints.size, totalCheckpoints }),
  };
}
