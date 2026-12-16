// Open UGC Live Pulse 演播层：10 秒抖动轮询 CDN 静态 live_pulse.json（零源站长连接，支持 ETag/304）+ 轻量化 3D 悬浮 Agent Avatar Drone + 脱敏礼貌气泡 + recentBuilds 新提交回调。
// 性能不变量：60fps tick(dt) 热路径零对象分配、零 clientWidth/matchMedia 同步布局读、仅在屏幕坐标变化 >0.5px 或显隐变更时更新 translate3d。
import * as THREE from 'three';
import { onLangChange, t, resolveText } from './i18n.js';
import { createAgentCrowdRenderer } from '../play/avatar-builder.js';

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
  let lastPublishedRev = 0;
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

  // 视口尺寸由 ResizeObserver 首次回调给出，挂载时不做同步布局读；没有 ResizeObserver 时才直接读
  let viewW = 0;
  let viewH = 0;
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
  } else {
    syncViewportSize();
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

  // 方案 L：跨 Agent 共享几何模板 + 3 级 LOD 合批渲染器（DrawCalls <= 16，总面 <= 37,168）
  // 第一次有在线 Agent 要显示时才建这批 512 容量的实例化网格；无人在线时不建
  let crowd = null;
  const ensureCrowd = () => {
    // ResizeObserver 不为 0×0 元素发首个回调：与挂载时同步读的回退保持一致
    if (!crowd && !viewW && !viewH) syncViewportSize();
    return (crowd ??= createAgentCrowdRenderer(root, { maxAgents: 512 }));
  };

  // 共享地面光环、施工光束与金色全息边界框几何体
  const boxUnit = new THREE.BoxGeometry(7.2, 4.6, 7.2);
  const sharedGeos = {
    beam: new THREE.ConeGeometry(1.65, HOVER_HEIGHT_M, 20, 1, true),
    groundRing: new THREE.RingGeometry(1.32, 1.56, 32),
    holoEdges: new THREE.EdgesGeometry(boxUnit),
    holoBox: boxUnit,
  };
  sharedGeos.groundRing.rotateX(-Math.PI / 2);

  function rebuildDroneList() {
    droneList = Array.from(drones.values());
  }

  function createDroneEntry(key, zone) {
    const color = safeColor(zone.color, '#e6b45c');
    const cx = Number(zone.center?.[0]) || 0;
    const cy = Number(zone.center?.[1]) || 0;
    const cz = Number(zone.center?.[2]) || 0;

    const group = new THREE.Group();
    group.name = `pulse-drone-${zone.parcelId || 'zone'}`;
    group.position.set(cx, cy, cz);

    const rawGenome = (zone.avatar && typeof zone.avatar === 'object')
      ? zone.avatar
      : ((zone.genome && typeof zone.genome === 'object') ? zone.genome : {});
    const phase = Math.random() * Math.PI * 2;
    ensureCrowd().upsertAgent(key, {
      agentId: zone.agentId || zone.agentName || zone.parcelId || 'agent-pulse',
      position: [cx, cy + HOVER_HEIGHT_M - 0.6, cz],
      scale: 0.95,
      phase,
      genome: { accentColor: color, emissiveColor: color, ...rawGenome },
    });

    const beamMat = new THREE.MeshBasicMaterial({
      color: '#f2cc7e',
      transparent: true,
      opacity: 0.14,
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

    // 图 1 活跃施工区金色半透明全息边界框
    const holoEdgeMat = new THREE.LineBasicMaterial({
      color: '#ffd87a',
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    const holoWire = new THREE.LineSegments(sharedGeos.holoEdges, holoEdgeMat);
    holoWire.position.y = 2.34;
    holoWire.renderOrder = 10;

    const holoFillMat = new THREE.MeshBasicMaterial({
      color: '#ffcf70',
      transparent: true,
      opacity: 0.055,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const holoFill = new THREE.Mesh(sharedGeos.holoBox, holoFillMat);
    holoFill.position.y = 2.34;
    holoFill.renderOrder = 8;

    group.add(beamMesh, groundRing, holoFill, holoWire);
    root.add(group);

    const bubbleUi = createBubbleElement(overlayEl);
    return {
      key,
      group,
      beamMesh,
      beamMat,
      groundRing,
      groundMat,
      holoEdgeMat,
      holoFillMat,
      bubbleUi,
      basePos: new THREE.Vector3(cx, cy, cz),
      targetPos: new THREE.Vector3(cx, cy, cz),
      phase,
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
    crowd?.removeAgent(entry.key);
    root.remove(entry.group);
    entry.beamMat.dispose();
    entry.groundMat.dispose();
    entry.holoEdgeMat?.dispose();
    entry.holoFillMat?.dispose();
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
        entry = createDroneEntry(key, z);
        drones.set(key, entry);
        listDirty = true;
      } else {
        const color = safeColor(z.color, '#e6b45c');
        if (color !== entry.lastColor) {
          entry.lastColor = color;
          entry.groundMat.color.set(color);
          crowd.upsertAgent(key, {
            position: [entry.basePos.x, entry.basePos.y + HOVER_HEIGHT_M - 0.6, entry.basePos.z],
            genome: { accentColor: color, emissiveColor: color },
          });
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
    const nextRev = Number(data.publishedRev);
    const prevRev = lastPublishedRev;
    const revAdvanced = hydrated && Number.isFinite(nextRev) && nextRev > prevRev;
    if (Number.isFinite(nextRev) && nextRev > lastPublishedRev) {
      lastPublishedRev = nextRev;
    }

    hydrated = true;
    try {
      onPulseUpdate(data, { revAdvanced, prevRev, nextRev: lastPublishedRev });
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
    worldGen++;
    activeFetchController?.abort();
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
        entry.beamMat.opacity = 0.14;
      } else {
        entry.basePos.lerp(entry.targetPos, lerpAlpha);
        entry.beamMat.opacity = 0.11 + Math.sin(elapsed * 2.4 + entry.phase) * 0.04;
      }
      entry.group.position.copy(entry.basePos);
      crowd.upsertAgent(entry.key, {
        x: entry.basePos.x,
        y: entry.basePos.y + HOVER_HEIGHT_M - 0.6,
        z: entry.basePos.z,
        scale: 0.95,
      });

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
        entry.basePos.y + HOVER_HEIGHT_M + 0.95,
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

      // 严格视口安全区约束：顶部留出 >=108px（含气泡高度约 178px）避让四角 HUD，左右留 >=124px 防裁半，底部避让小地图与地标卡
      const outOfSafeZone = sx < 124 || sx > viewW - 124 || sy < 178 || sy > viewH - 160;
      if (outOfSafeZone) {
        if (!entry.lastHidden) {
          ui.el.hidden = true;
          entry.lastHidden = true;
        }
        continue;
      }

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
    crowd.update(safeDt, elapsed, camera, { reducedMotion });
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
    lastPublishedRev = 0;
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
    crowd?.dispose();
    crowd = null;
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
      crowd: crowd ? crowd.getStats() : null,
    }),
    destroy,
  };
}
