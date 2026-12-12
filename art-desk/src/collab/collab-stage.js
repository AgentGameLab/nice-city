// 3D 实时协作画布模块：队友选区/软锁、3D 施工围栏（Ghost Zone）、视角跟随、Presence 节流上报。
import * as THREE from 'three';

const _v3 = new THREE.Vector3();
const _v3b = new THREE.Vector3();
const _box = new THREE.Box3();
const _corner = new THREE.Vector3();
const r2 = (v) => Math.round(v * 1000) / 1000;

function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function safeColor(hex, fallback = '#e6b45c') {
  return typeof hex === 'string' && /^#[0-9a-f]{3,8}$/i.test(hex.trim()) ? hex.trim() : fallback;
}

function projectToScreen(worldPos, camera, w, h) {
  _v3.copy(worldPos).project(camera);
  if (_v3.z > 1 || _v3.z < -1) return null;
  return {
    x: ((_v3.x + 1) / 2) * w,
    y: ((1 - _v3.y) / 2) * h,
  };
}

function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
    else if (o.material) o.material.dispose();
  });
}

export function createCollabStage({
  scene,
  camera,
  orbit,
  canvas,
  runtime,
  overlayEl,
  api,
  sceneId,
  clientSessionId,
  groundY,
  getLocalState,
  onUsersChange = () => {},
  onFollowChange = () => {},
  onLockChange = () => {},
}) {
  const root = new THREE.Group();
  root.name = 'collab-stage-root';
  scene.add(root);

  const selectionGroup = new THREE.Group();
  selectionGroup.name = 'collab-peer-selections';
  root.add(selectionGroup);

  const workzoneGroup = new THREE.Group();
  workzoneGroup.name = 'collab-workzones';
  root.add(workzoneGroup);

  let active = false;
  let overlayVisible = true;
  let users = []; // 完整在线列表（含他人与自己）
  let followingSessionId = null;
  let lastLockSignature = '';

  // key: `${clientSessionId}:${nodeId}` -> { helper: Box3Helper, labelEl: HTMLElement, user, nodeId, dragging }
  const peerBoxes = new Map();
  // key: ticketId -> { group, ringMat, discMat, pillarMat, labelEl, baseRadius, pos, phase, state: 'open'|'closing', closeT, data }
  const workzones = new Map();

  // ---------- 1. Presence 数据同步 ----------
  function remoteUsers() {
    return users.filter((u) => u && u.clientSessionId && u.clientSessionId !== clientSessionId);
  }

  function getLockOwner(nodeId) {
    if (!nodeId) return null;
    for (const u of remoteUsers()) {
      if (u.draggingNodeId === nodeId) return u;
    }
    return null;
  }

  function syncPeerSelections() {
    const wanted = new Set();
    const lockPairs = [];

    for (const u of remoteUsers()) {
      const color = safeColor(u.color, '#7fcec6');
      const ids = Array.isArray(u.selectedNodeIds) ? u.selectedNodeIds : [];
      const seenForUser = new Set(ids);
      if (u.draggingNodeId) seenForUser.add(u.draggingNodeId);

      for (const nodeId of seenForUser) {
        if (!nodeId) continue;
        const dragging = u.draggingNodeId === nodeId;
        if (dragging) lockPairs.push(`${nodeId}:${u.clientSessionId}`);
        const key = `${u.clientSessionId}:${nodeId}`;
        wanted.add(key);

        let entry = peerBoxes.get(key);
        if (!entry) {
          const helper = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(color));
          helper.visible = false;
          selectionGroup.add(helper);

          const labelEl = document.createElement('div');
          labelEl.className = 'collab-tag';
          labelEl.hidden = true;
          const dot = document.createElement('span');
          dot.className = 'collab-tag-dot';
          const nameSpan = document.createElement('span');
          nameSpan.className = 'collab-tag-name';
          const badgeSpan = document.createElement('span');
          badgeSpan.className = 'collab-tag-lock';
          badgeSpan.hidden = true;
          labelEl.append(dot, nameSpan, badgeSpan);
          overlayEl?.append(labelEl);

          entry = { helper, labelEl, dot, nameSpan, badgeSpan, user: u, nodeId, dragging };
          peerBoxes.set(key, entry);
        }

        entry.user = u;
        entry.dragging = dragging;
        entry.helper.material.color.set(color);
        entry.dot.style.background = color;
        entry.labelEl.style.borderColor = dragging ? color : '';
        entry.labelEl.classList.toggle('dragging', dragging);
        entry.nameSpan.textContent = u.name || u.userId || '队友';
        entry.badgeSpan.hidden = !dragging;
        entry.badgeSpan.textContent = dragging ? '拖拽中' : '';
      }
    }

    for (const [key, entry] of peerBoxes.entries()) {
      if (!wanted.has(key)) {
        selectionGroup.remove(entry.helper);
        disposeObject(entry.helper);
        entry.labelEl.remove();
        peerBoxes.delete(key);
      }
    }

    const sig = lockPairs.sort().join('|');
    if (sig !== lastLockSignature) {
      lastLockSignature = sig;
      onLockChange();
    }
  }

  function setUsers(list) {
    users = Array.isArray(list) ? list : [];
    syncPeerSelections();
    // 如果正在跟随的队友已离线，自动退出跟随
    if (followingSessionId && !remoteUsers().some((u) => u.clientSessionId === followingSessionId)) {
      stopFollowing('peer-left');
    }
    onUsersChange(users, followingSessionId);
  }

  // ---------- 2. 3D 施工围栏（Ghost Zone） ----------
  function resolveWorkzonePos(ev) {
    if (Array.isArray(ev.hit?.point) && ev.hit.point.length === 3) {
      return new THREE.Vector3(ev.hit.point[0], ev.hit.point[1], ev.hit.point[2]);
    }
    if (Array.isArray(ev.region?.center) && ev.region.center.length === 3) {
      return new THREE.Vector3(ev.region.center[0], ev.region.center[1], ev.region.center[2]);
    }
    const y = groundY ? (groundY(0, 0) ?? 0) : 0;
    return new THREE.Vector3(0, y, 0);
  }

  function formatWorkzoneText(ev) {
    const who = [ev.authorName || ev.authorId, ev.targetAgentName || ev.targetAgentId].filter(Boolean).join('·');
    const prefix = who || 'Agent';
    if (ev.status === 'queued') {
      const brief = ev.say ? `：${String(ev.say).slice(0, 18)}` : '';
      return `🚧 ${prefix}排队中${brief}`;
    }
    if (ev.progressText) {
      return `🚧 ${prefix}生成中：${ev.progressText}`;
    }
    return `🚧 ${prefix}生成中…`;
  }

  function upsertWorkzone(ev) {
    if (!ev || !ev.ticketId) return;
    const status = ev.status || 'claimed';

    if (status === 'done' || status === 'failed') {
      const existing = workzones.get(ev.ticketId);
      if (existing) {
        existing.state = 'closing';
        existing.closeT = prefersReducedMotion() ? 1 : 0;
        if (existing.textEl) {
          const who = [ev.authorName || ev.authorId, ev.targetAgentName || ev.targetAgentId].filter(Boolean).join('·');
          existing.textEl.textContent = status === 'done' ? `✓ ${who || 'Agent'}已完成` : `✕ ${who || 'Agent'}未完成`;
        }
      }
      return;
    }

    const color = safeColor(ev.authorColor, '#e6b45c');
    const pos = resolveWorkzonePos(ev);
    const radius = THREE.MathUtils.clamp(Number(ev.region?.radius) || 1.25, 0.7, 9);

    let wz = workzones.get(ev.ticketId);
    if (!wz) {
      const group = new THREE.Group();
      group.position.set(pos.x, pos.y + 0.04, pos.z);

      const ringGeo = new THREE.RingGeometry(0.86, 1.0, 64);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.renderOrder = 11;

      const discGeo = new THREE.CircleGeometry(0.86, 48);
      discGeo.rotateX(-Math.PI / 2);
      const discMat = new THREE.MeshBasicMaterial({
        color,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.renderOrder = 10;

      const pillarGeo = new THREE.CylinderGeometry(0.02, 0.02, 1.6, 8);
      pillarGeo.translate(0, 0.8, 0);
      const pillarMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
      const pillar = new THREE.Mesh(pillarGeo, pillarMat);
      pillar.renderOrder = 11;

      group.add(disc, ring, pillar);
      group.scale.set(radius, 1, radius);
      workzoneGroup.add(group);

      const labelEl = document.createElement('div');
      labelEl.className = 'workzone-tag';
      labelEl.hidden = true;
      const dotEl = document.createElement('span');
      dotEl.className = 'workzone-dot';
      const textEl = document.createElement('span');
      textEl.className = 'workzone-text';
      labelEl.append(dotEl, textEl);
      overlayEl?.append(labelEl);

      wz = {
        group,
        ringMat,
        discMat,
        pillarMat,
        labelEl,
        dotEl,
        textEl,
        baseRadius: radius,
        pos,
        phase: Math.random() * Math.PI * 2,
        state: 'open',
        closeT: 0,
        data: ev,
      };
      workzones.set(ev.ticketId, wz);
    } else {
      wz.state = 'open';
      wz.closeT = 0;
      const hasPos = (Array.isArray(ev.hit?.point) && ev.hit.point.length === 3)
        || (Array.isArray(ev.region?.center) && ev.region.center.length === 3);
      if (hasPos) {
        wz.pos.copy(pos);
        wz.group.position.set(pos.x, pos.y + 0.04, pos.z);
      }
      if (Number.isFinite(Number(ev.region?.radius))) {
        wz.baseRadius = radius;
        wz.group.scale.set(radius, 1, radius);
      }
      if (ev.authorColor) {
        wz.ringMat.color.set(color);
        wz.discMat.color.set(color);
        wz.pillarMat.color.set(color);
      }
      wz.data = { ...wz.data, ...ev };
    }

    wz.dotEl.style.background = color;
    wz.labelEl.style.borderColor = color;
    wz.textEl.textContent = formatWorkzoneText(wz.data);
  }

  function setWorkzones(list) {
    const keepIds = new Set();
    for (const item of Array.isArray(list) ? list : []) {
      if (!item?.ticketId) continue;
      if (item.status === 'queued' || item.status === 'claimed') {
        keepIds.add(item.ticketId);
        upsertWorkzone(item);
      }
    }
    for (const [ticketId, wz] of workzones.entries()) {
      if (!keepIds.has(ticketId) && wz.state !== 'closing') {
        wz.state = 'closing';
        wz.closeT = prefersReducedMotion() ? 1 : 0;
      }
    }
  }

  function removeWorkzone(ticketId) {
    const wz = workzones.get(ticketId);
    if (!wz) return;
    workzoneGroup.remove(wz.group);
    disposeObject(wz.group);
    wz.labelEl.remove();
    workzones.delete(ticketId);
  }

  // ---------- 3. 视角跟随 ----------
  function followUser(targetSessionId) {
    if (!targetSessionId || targetSessionId === clientSessionId) {
      stopFollowing('self');
      return false;
    }
    const target = remoteUsers().find((u) => u.clientSessionId === targetSessionId);
    if (!target) return false;
    followingSessionId = targetSessionId;
    onFollowChange(target);
    onUsersChange(users, followingSessionId);
    return true;
  }

  function stopFollowing() {
    if (!followingSessionId) return;
    followingSessionId = null;
    onFollowChange(null);
    onUsersChange(users, followingSessionId);
  }

  // 用户一旦自己拖拽或滚轮操作相机，立刻自动退出跟随
  orbit.addEventListener('start', () => {
    if (followingSessionId) stopFollowing('user-orbit');
  });
  canvas.addEventListener('wheel', () => {
    if (followingSessionId) stopFollowing('user-wheel');
  }, { passive: true });

  // ---------- 4. 每帧渲染更新 ----------
  function tick(dt) {
    const reduced = prefersReducedMotion();
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;

    // A) 视角跟随插值
    if (followingSessionId) {
      const targetUser = remoteUsers().find((u) => u.clientSessionId === followingSessionId);
      const cam = targetUser?.camera;
      if (cam && Array.isArray(cam.pos) && cam.pos.length === 3 && Array.isArray(cam.target) && cam.target.length === 3) {
        _v3.set(cam.pos[0], cam.pos[1], cam.pos[2]);
        _v3b.set(cam.target[0], cam.target[1], cam.target[2]);
        const alpha = reduced ? 1 : Math.min(1, dt * 8);
        camera.position.lerp(_v3, alpha);
        orbit.target.lerp(_v3b, alpha);
        if (Number.isFinite(cam.fov) && Math.abs(camera.fov - cam.fov) > 0.2) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, cam.fov, alpha);
          camera.updateProjectionMatrix();
        }
      }
    }

    // B) 队友选区包围盒与悬浮姓名胶囊
    for (const entry of peerBoxes.values()) {
      const rec = runtime.nodes.get(entry.nodeId);
      if (!rec || !rec.group || !overlayVisible) {
        entry.helper.visible = false;
        entry.labelEl.hidden = true;
        continue;
      }
      _box.setFromObject(rec.group);
      if (_box.isEmpty()) {
        entry.helper.visible = false;
        entry.labelEl.hidden = true;
        continue;
      }
      entry.helper.box.copy(_box);
      entry.helper.visible = true;

      // 投影包围盒顶部中心
      _corner.set((_box.min.x + _box.max.x) / 2, _box.max.y + 0.15, (_box.min.z + _box.max.z) / 2);
      const pt = projectToScreen(_corner, camera, w, h);
      if (!pt || pt.x < -60 || pt.x > w + 60 || pt.y < 10 || pt.y > h - 40) {
        entry.labelEl.hidden = true;
      } else {
        entry.labelEl.hidden = false;
        entry.labelEl.style.transform = `translate(${Math.round(pt.x)}px, ${Math.round(pt.y)}px) translate(-50%, -100%)`;
      }
    }

    // C) 3D 施工围栏呼吸与收起动画
    for (const [ticketId, wz] of workzones.entries()) {
      if (wz.state === 'closing') {
        wz.closeT = Math.min(1, wz.closeT + dt / 0.32);
        const k = 1 - wz.closeT;
        wz.group.scale.set(Math.max(0.01, wz.baseRadius * (0.4 + 0.6 * k)), Math.max(0.01, k), Math.max(0.01, wz.baseRadius * (0.4 + 0.6 * k)));
        wz.ringMat.opacity = 0.85 * k;
        wz.discMat.opacity = 0.14 * k;
        wz.pillarMat.opacity = 0.45 * k;
        wz.labelEl.style.opacity = String(k);
        if (wz.closeT >= 1) {
          removeWorkzone(ticketId);
          continue;
        }
      } else {
        wz.phase += dt * 2.4;
        const pulse = reduced ? 0 : Math.sin(wz.phase);
        const r = wz.baseRadius * (1 + pulse * 0.055);
        wz.group.scale.set(r, 1, r);
        wz.ringMat.opacity = 0.72 + pulse * 0.18;
        wz.discMat.opacity = 0.12 + pulse * 0.04;
        wz.pillarMat.opacity = 0.42 + pulse * 0.12;
        wz.labelEl.style.opacity = '1';
      }

      if (!overlayVisible) {
        wz.labelEl.hidden = true;
        continue;
      }
      _corner.set(wz.pos.x, wz.pos.y + 1.65, wz.pos.z);
      const pt = projectToScreen(_corner, camera, w, h);
      if (!pt || pt.x < -80 || pt.x > w + 80 || pt.y < 16 || pt.y > h - 48) {
        wz.labelEl.hidden = true;
      } else {
        wz.labelEl.hidden = false;
        wz.labelEl.style.transform = `translate(${Math.round(pt.x)}px, ${Math.round(pt.y)}px) translate(-50%, -100%)`;
      }
    }
  }

  // ---------- 5. Presence 节流上报 ----------
  let pushTimer = null;
  let heartbeatTimer = null;
  let lastPushMs = 0;

  async function pushPresenceNow() {
    if (!active) return;
    lastPushMs = performance.now();
    const state = getLocalState ? getLocalState() : {};
    const payload = {
      sceneId,
      clientSessionId,
      selectedNodeIds: Array.isArray(state.selectedNodeIds) ? state.selectedNodeIds : [],
      draggingNodeId: state.draggingNodeId || null,
      camera: {
        pos: camera.position.toArray().map(r2),
        target: orbit.target.toArray().map(r2),
        fov: Math.round(camera.fov * 10) / 10,
      },
    };
    try {
      await api.presence(payload);
    } catch { /* 网络偶发波动静默忽略 */ }
  }

  function schedulePush(immediate = false) {
    if (!active) return;
    const minInterval = immediate ? 120 : 420;
    const elapsed = performance.now() - lastPushMs;
    if (elapsed >= minInterval) {
      clearTimeout(pushTimer);
      pushTimer = null;
      pushPresenceNow();
      return;
    }
    if (!pushTimer) {
      pushTimer = setTimeout(() => {
        pushTimer = null;
        pushPresenceNow();
      }, minInterval - elapsed);
    }
  }

  // 监听本地相机移动（仅在非跟随状态下节流上报）
  orbit.addEventListener('change', () => {
    if (!active || followingSessionId) return;
    schedulePush(false);
  });

  async function start() {
    active = true;
    clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (active) pushPresenceNow();
    }, 8000);
    await pushPresenceNow();
    try {
      const res = await api.getPresence(sceneId);
      if (res.ok && res.data) {
        if (res.data.users) setUsers(res.data.users);
        if (res.data.workzones) setWorkzones(res.data.workzones);
      }
    } catch { /* 忽略初始拉取失败 */ }
  }

  function stop() {
    active = false;
    clearTimeout(pushTimer);
    clearInterval(heartbeatTimer);
    pushTimer = null;
    heartbeatTimer = null;
    stopFollowing('logout');
    setUsers([]);
    setWorkzones([]);
    for (const ticketId of [...workzones.keys()]) removeWorkzone(ticketId);
  }

  function setOverlayVisible(flag) {
    overlayVisible = !!flag;
    root.visible = overlayVisible;
    if (overlayEl) overlayEl.hidden = !overlayVisible;
  }

  return {
    root,
    start,
    stop,
    tick,
    setUsers,
    setWorkzones,
    upsertWorkzone,
    getLockOwner,
    followUser,
    stopFollowing,
    getFollowingId: () => followingSessionId,
    notifySelectionChange: () => schedulePush(true),
    notifyDragChange: () => schedulePush(true),
    setOverlayVisible,
  };
}
