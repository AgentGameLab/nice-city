// Open UGC Live Pulse 演播层：10 秒抖动轮询 CDN 静态 live_pulse.json（零源站长连接，支持 ETag/304）+ 轻量化 3D 悬浮 Agent Avatar Drone + 脱敏礼貌气泡 + recentBuilds 新提交回调。
// 性能不变量：60fps tick(dt) 热路径零对象分配、零 clientWidth/matchMedia 同步布局读、仅在屏幕坐标变化 >0.5px 或显隐变更时更新 translate3d。
import * as THREE from 'three';
import { onLangChange, t, resolveText } from './i18n.js';

const BASE_POLL_MS = 10000;
const JITTER_RATIO = 0.15; // 8.5s .. 11.5s
const MAX_BACKOFF_MS = 30000;
const HOVER_HEIGHT_M = 4.8;
const SCREEN_POS_EPS_PX = 0.5;

const _proj = new THREE.Vector3();
const _worldPos = new THREE.Vector3();

function safeColor(hex, fallback = '#e6b45c') {
  return typeof hex === 'string' && /^#[0-9a-f]{3,8}$/i.test(hex.trim()) ? hex.trim() : fallback;
}

function safeHandle(handle) {
  const clean = String(handle ?? '').replace(/^@+/, '').trim();
  return /^[a-zA-Z0-9_]{1,20}$/.test(clean) ? clean : '';
}

function sanitizePoliteBubble(text) {
  const raw = String(text ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted]')
    .replace(/\b(?:Bearer|sk-|ghp_|xoxb-)[A-Za-z0-9._-]{8,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim();
  if (!raw) return t('pulse.defaultBubble');
  return raw.length > 120 ? `${raw.slice(0, 119)}…` : raw;
}

function jitteredDelay(baseMs) {
  const spread = baseMs * JITTER_RATIO;
  return Math.round(baseMs - spread + Math.random() * spread * 2);
}

function createBubbleElement(overlayEl) {
  if (!overlayEl || typeof document === 'undefined') return null;
  const el = document.createElement('div');
  el.className = 'ugc-pulse-bubble';
  el.hidden = true;

  const head = document.createElement('div');
  head.className = 'ugc-pulse-bubble-head';

  const dot = document.createElement('span');
  dot.className = 'ugc-pulse-dot';

  const agent = document.createElement('span');
  agent.className = 'ugc-pulse-agent';

  const owner = document.createElement('span');
  owner.className = 'ugc-pulse-owner';

  const plot = document.createElement('span');
  plot.className = 'ugc-pulse-plot ugc-tabular';

  const text = document.createElement('div');
  text.className = 'ugc-pulse-text';

  head.append(dot, agent, owner, plot);
  el.append(head, text);
  overlayEl.append(el);
  return { el, dot, agent, owner, plot, text };
}

export function createLivePulseStage({
  scene,
  camera,
  overlayEl = null,
  worldSlug = 'polite-coast',
  apiBase = '/api/v4',
  onNewBuildCommit = () => {},
  onPulseUpdate = () => {},
  triggerInitialCommits = false,
} = {}) {
  const base = String(apiBase || '/api/v4').replace(/\/+$/, '');
  let activeSlug = String(worldSlug || 'polite-coast');
  let worldGen = 0;
  let activeFetchController = null;
  let running = false;
  let overlayVisible = true;
  let pollTimer = null;
  let inFlight = false;
  let failCount = 0;
  let hydrated = false;
  let elapsed = 0;
  let lastPulse = null;
  let lastEtag = '';

  // 缓存 reduced-motion 与视口尺寸，彻底消灭每帧 matchMedia() / clientWidth 布局回流
  let reducedMotion = false;
  let motionMql = null;
  const onMotionChange = (e) => { reducedMotion = Boolean(e.matches); };
  if (typeof matchMedia === 'function') {
    motionMql = matchMedia('(prefers-reduced-motion: reduce)');
    reducedMotion = Boolean(motionMql.matches);
    if (typeof motionMql.addEventListener === 'function') {
      motionMql.addEventListener('change', onMotionChange);
    }
  }

  let viewW = overlayEl?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0);
  let viewH = overlayEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0);
  const syncViewportSize = () => {
    viewW = overlayEl?.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0);
    viewH = overlayEl?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0);
  };
  let resizeObserver = null;
  if (overlayEl && typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        viewW = rect.width;
        viewH = rect.height;
      } else {
        syncViewportSize();
      }
    });
    resizeObserver.observe(overlayEl);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncViewportSize, { passive: true });
  }

  const seenCommitIds = new Set();
  // key: parcelId -> drone entry; 同步维护稠密数组 droneList 供热循环零迭代器分配遍历
  const drones = new Map();
  let droneList = [];

  const root = new THREE.Group();
  root.name = 'ugc-live-pulse-root';
  if (scene && typeof scene.add === 'function') {
    scene.add(root);
  }

  // 所有无人机共享轻量化几何体（单实例低三角形、零阴影投影）
  const sharedGeos = {
    core: new THREE.OctahedronGeometry(0.42, 0),
    outerRing: new THREE.TorusGeometry(0.88, 0.052, 8, 28),
    innerRing: new THREE.TorusGeometry(0.6, 0.028, 6, 24),
    beam: new THREE.ConeGeometry(1.65, HOVER_HEIGHT_M, 20, 1, true),
    groundRing: new THREE.RingGeometry(1.32, 1.56, 32),
  };
  sharedGeos.outerRing.rotateX(Math.PI / 2);
  sharedGeos.innerRing.rotateX(Math.PI / 2);
  sharedGeos.groundRing.rotateX(-Math.PI / 2);

  function rebuildDroneList() {
    droneList = Array.from(drones.values());
  }

  function createDroneEntry(zone) {
    const color = safeColor(zone.color, '#e6b45c');
    const cx = Number(zone.center?.[0]) || 0;
    const cy = Number(zone.center?.[1]) || 0;
    const cz = Number(zone.center?.[2]) || 0;

    const group = new THREE.Group();
    group.name = `pulse-drone-${zone.parcelId || 'zone'}`;
    group.position.set(cx, cy, cz);

    const dronePivot = new THREE.Group();
    dronePivot.position.y = HOVER_HEIGHT_M;

    const coreMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.94,
    });
    const coreMesh = new THREE.Mesh(sharedGeos.core, coreMat);
    coreMesh.renderOrder = 10;

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(sharedGeos.outerRing, ringMat);
    outerRing.rotation.z = 0.24;
    outerRing.renderOrder = 10;

    const innerRingMat = new THREE.MeshBasicMaterial({
      color: '#f5dfa9',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const innerRing = new THREE.Mesh(sharedGeos.innerRing, innerRingMat);
    innerRing.rotation.x = 0.35;
    innerRing.renderOrder = 10;

    dronePivot.add(coreMesh, outerRing, innerRing);

    const beamMat = new THREE.MeshBasicMaterial({
      color: '#f2cc7e',
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beamMesh = new THREE.Mesh(sharedGeos.beam, beamMat);
    beamMesh.position.y = HOVER_HEIGHT_M * 0.5;
    beamMesh.renderOrder = 9;

    const groundMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const groundRing = new THREE.Mesh(sharedGeos.groundRing, groundMat);
    groundRing.position.y = 0.08;
    groundRing.renderOrder = 9;

    group.add(beamMesh, groundRing, dronePivot);
    root.add(group);

    const bubbleUi = createBubbleElement(overlayEl);
    return {
      group,
      dronePivot,
      outerRing,
      innerRing,
      beamMesh,
      beamMat,
      groundRing,
      groundMat,
      coreMat,
      ringMat,
      innerRingMat,
      bubbleUi,
      basePos: new THREE.Vector3(cx, cy, cz),
      targetPos: new THREE.Vector3(cx, cy, cz),
      phase: Math.random() * Math.PI * 2,
      zone,
      // 脏比较缓存（零冗余 DOM 写入）
      lastHidden: true,
      lastScreenX: Number.NaN,
      lastScreenY: Number.NaN,
      lastContentSig: '',
      lastColor: color,
    };
  }

  function disposeDroneEntry(entry) {
    root.remove(entry.group);
    entry.coreMat.dispose();
    entry.ringMat.dispose();
    entry.innerRingMat.dispose();
    entry.beamMat.dispose();
    entry.groundMat.dispose();
    entry.bubbleUi?.el?.remove();
  }

  function syncBubbleContent(entry, zone) {
    if (!entry.bubbleUi) return;
    const color = safeColor(zone.color, '#e6b45c');
    const handle = safeHandle(zone.ownerHandle || zone.xHandle);
      const agentText = String(resolveText(zone.agentNameI18n || zone.i18n?.agentName || zone.agentName) || 'Agent').slice(0, 24);
    const plotText = zone.parcelId ? t('pulse.plotLabel', { id: String(zone.parcelId).slice(0, 16) }) : '';
    const resolvedBubble = resolveText(zone.bubbleI18n || zone.i18n?.bubble || zone.bubble);
    const bubbleText = sanitizePoliteBubble(resolvedBubble);
    const sig = `${color}|${agentText}|${handle}|${plotText}|${bubbleText}`;
    if (sig === entry.lastContentSig) return;
    entry.lastContentSig = sig;

    entry.bubbleUi.dot.style.background = color;
    entry.bubbleUi.el.style.borderColor = `${color}88`;
    entry.bubbleUi.agent.textContent = agentText;
    entry.bubbleUi.owner.textContent = handle ? `@${handle}` : '';
    entry.bubbleUi.owner.hidden = !handle;
    entry.bubbleUi.plot.textContent = plotText;
    entry.bubbleUi.text.textContent = bubbleText;
  }

  const unsubscribeLang = onLangChange(() => {
    for (let i = 0; i < droneList.length; i++) {
      const entry = droneList[i];
      if (entry?.zone) syncBubbleContent(entry, entry.zone);
    }
  });

  function applyPulseData(data, { forceTriggerCommits = false } = {}) {
    if (!data || typeof data !== 'object') return;
    lastPulse = data;

    // 1. 同步 activeZones 悬浮 Agent Avatar Drone
    const zones = Array.isArray(data.activeZones) ? data.activeZones : [];
    const keepKeys = new Set();
    let listDirty = false;

    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      if (!z || typeof z !== 'object') continue;
      const key = `${z.parcelId || 'plot'}::${z.agentId || z.agentName || i}`;
      keepKeys.add(key);

      let entry = drones.get(key);
      if (!entry) {
        entry = createDroneEntry(z);
        drones.set(key, entry);
        listDirty = true;
      } else {
        const color = safeColor(z.color, '#e6b45c');
        if (color !== entry.lastColor) {
          entry.lastColor = color;
          entry.coreMat.color.set(color);
          entry.ringMat.color.set(color);
          entry.groundMat.color.set(color);
        }
        if (Array.isArray(z.center) && z.center.length >= 3) {
          entry.targetPos.set(Number(z.center[0]) || 0, Number(z.center[1]) || 0, Number(z.center[2]) || 0);
        }
        entry.zone = z;
      }
      syncBubbleContent(entry, z);
    }

    for (const [key, entry] of drones.entries()) {
      if (!keepKeys.has(key)) {
        disposeDroneEntry(entry);
        drones.delete(key);
        listDirty = true;
      }
    }
    if (listDirty) rebuildDroneList();

    // 2. 检测 recentBuilds 新 commitId 并触发 onNewBuildCommit
    const builds = Array.isArray(data.recentBuilds) ? data.recentBuilds : [];
    for (let i = 0; i < builds.length; i++) {
      const build = builds[i];
      const cid = build?.commitId;
      if (!cid || seenCommitIds.has(cid)) continue;
      seenCommitIds.add(cid);
      if (hydrated || triggerInitialCommits || forceTriggerCommits) {
        try {
          onNewBuildCommit(build, data);
        } catch {
          // 防止外部回调异常打断轮询循环
        }
      }
    }
    hydrated = true;
    try {
      onPulseUpdate(data);
    } catch {
      // isolate subscriber errors
    }
  }

  async function pollNow() {
    if (inFlight || typeof fetch !== 'function') return lastPulse;
    inFlight = true;
    const reqGen = worldGen;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeFetchController = controller;
    const timeout = controller ? setTimeout(() => controller.abort(), 5000) : null;
    try {
      const url = `${base}/public/world/${encodeURIComponent(activeSlug)}/live_pulse.json`;
      const headers = lastEtag ? { 'if-none-match': lastEtag } : undefined;
      const res = await fetch(url, {
        method: 'GET',
        cache: 'no-cache',
        headers,
        signal: controller?.signal,
      });
      if (reqGen !== worldGen) return lastPulse;
      if (res.status === 304) {
        failCount = 0;
        return lastPulse;
      }
      if (res.ok) {
        const etag = res.headers?.get?.('etag');
        if (etag) lastEtag = etag;
        const json = await res.json();
        if (reqGen !== worldGen) return lastPulse;
        failCount = 0;
        applyPulseData(json);
        return json;
      }
      failCount = Math.min(failCount + 1, 5);
    } catch {
      if (reqGen === worldGen) failCount = Math.min(failCount + 1, 5);
    } finally {
      if (timeout) clearTimeout(timeout);
      if (activeFetchController === controller) activeFetchController = null;
      inFlight = false;
    }
    return lastPulse;
  }

  function scheduleNextPoll() {
    if (!running) return;
    if (pollTimer) clearTimeout(pollTimer);
    const baseDelay = failCount > 0
      ? Math.min(MAX_BACKOFF_MS, BASE_POLL_MS * (1 + failCount * 0.5))
      : BASE_POLL_MS;
    pollTimer = setTimeout(async () => {
      if (!running) return;
      if (typeof document === 'undefined' || !document.hidden) {
        await pollNow();
      }
      scheduleNextPoll();
    }, jitteredDelay(baseDelay));
  }

  function handleVisibilityChange() {
    if (!running) return;
    if (typeof document !== 'undefined' && !document.hidden) {
      pollNow();
    }
  }

  function start() {
    if (running) return;
    running = true;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    pollNow().finally(scheduleNextPoll);
  }

  function stop() {
    running = false;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  // 60fps 热路径：零对象分配、零布局读、>0.5px 脏更新 translate3d
  function update(dt = 0.016) {
    const count = droneList.length;
    if (count === 0) return;

    const safeDt = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    elapsed += safeDt;
    const lerpAlpha = safeDt * 4.5 < 1 ? safeDt * 4.5 : 1;
    const canProject = Boolean(camera) && viewW > 0 && viewH > 0;
    const showOverlay = overlayVisible && root.visible;

    for (let i = 0; i < count; i++) {
      const entry = droneList[i];
      if (reducedMotion) {
        entry.basePos.copy(entry.targetPos);
        entry.dronePivot.position.y = HOVER_HEIGHT_M;
        entry.beamMat.opacity = 0.16;
      } else {
        entry.basePos.lerp(entry.targetPos, lerpAlpha);
        const bob = Math.sin(elapsed * 2.1 + entry.phase) * 0.26;
        entry.dronePivot.position.y = HOVER_HEIGHT_M + bob;
        entry.outerRing.rotation.y += safeDt * 1.15;
        entry.innerRing.rotation.y -= safeDt * 1.75;
        entry.innerRing.rotation.z = Math.sin(elapsed * 1.4 + entry.phase) * 0.28;
        entry.beamMat.opacity = 0.13 + Math.sin(elapsed * 2.4 + entry.phase) * 0.04;
      }
      entry.group.position.copy(entry.basePos);

      const ui = entry.bubbleUi;
      if (!ui || !canProject) continue;

      if (!showOverlay) {
        if (!entry.lastHidden) {
          ui.el.hidden = true;
          entry.lastHidden = true;
        }
        continue;
      }

      _worldPos.set(
        entry.basePos.x,
        entry.basePos.y + entry.dronePivot.position.y + 1.45,
        entry.basePos.z,
      );
      _proj.copy(_worldPos).project(camera);

      if (_proj.z < -1 || _proj.z > 1 || _proj.x < -1.15 || _proj.x > 1.15 || _proj.y < -1.15 || _proj.y > 1.15) {
        if (!entry.lastHidden) {
          ui.el.hidden = true;
          entry.lastHidden = true;
        }
        continue;
      }

      const sx = ((_proj.x + 1) * 0.5) * viewW;
      const sy = ((1 - _proj.y) * 0.5) * viewH;
      const dx = sx - entry.lastScreenX;
      const dy = sy - entry.lastScreenY;
      const moved = entry.lastHidden || dx > SCREEN_POS_EPS_PX || dx < -SCREEN_POS_EPS_PX || dy > SCREEN_POS_EPS_PX || dy < -SCREEN_POS_EPS_PX || Number.isNaN(dx);

      if (entry.lastHidden) {
        ui.el.hidden = false;
        entry.lastHidden = false;
      }
      if (moved) {
        entry.lastScreenX = sx;
        entry.lastScreenY = sy;
        // 仅用 GPU 合成属性 transform: translate3d，严禁触碰 left/top
        ui.el.style.transform = `translate3d(${Math.round(sx * 2) * 0.5}px, ${Math.round(sy * 2) * 0.5}px, 0) translate(-50%, -100%)`;
      }
    }
  }

  function setWorldSlug(nextSlug) {
    if (!nextSlug || nextSlug === activeSlug) return;
    worldGen += 1;
    try { activeFetchController?.abort(); } catch {}
    activeFetchController = null;
    activeSlug = String(nextSlug);
    hydrated = false;
    lastEtag = '';
    lastPulse = null;
    seenCommitIds.clear();
    failCount = 0;
    for (let i = 0; i < droneList.length; i++) disposeDroneEntry(droneList[i]);
    drones.clear();
    droneList = [];
    if (running) pollNow();
  }

  function setOverlayVisible(visible) {
    overlayVisible = Boolean(visible);
    root.visible = overlayVisible;
    if (!overlayVisible) {
      for (let i = 0; i < droneList.length; i++) {
        const entry = droneList[i];
        if (entry.bubbleUi && !entry.lastHidden) {
          entry.bubbleUi.el.hidden = true;
          entry.lastHidden = true;
        }
      }
    }
  }

  function injectPulse(pulseData, { triggerCommits = true } = {}) {
    applyPulseData(pulseData, { forceTriggerCommits: triggerCommits });
  }

  function destroy() {
    unsubscribeLang();
    stop();
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', syncViewportSize);
    }
    if (motionMql && typeof motionMql.removeEventListener === 'function') {
      motionMql.removeEventListener('change', onMotionChange);
    }
    for (let i = 0; i < droneList.length; i++) disposeDroneEntry(droneList[i]);
    drones.clear();
    droneList = [];
    if (scene && typeof scene.remove === 'function') {
      scene.remove(root);
    }
    for (const g of Object.values(sharedGeos)) {
      g.dispose();
    }
  }

  return {
    root,
    start,
    stop,
    pollNow,
    update,
    tick: update,
    setWorldSlug,
    setOverlayVisible,
    injectPulse,
    getState: () => ({
      worldSlug: activeSlug,
      running,
      activeDroneCount: droneList.length,
      seenCommitCount: seenCommitIds.size,
      onlineAgents: Number(lastPulse?.onlineAgents) || 0,
      lastPulseTs: lastPulse?.ts || null,
    }),
    destroy,
  };
}
