// Deterministic 2x2 contact sheet generator & PNG pixel telemetry (CONTRACT.md §11.3).
// Renders Hero 3/4, Eye-Level, Top-Down, and Close-Up views with gizmos hidden, restores camera & UI cleanly.
import * as THREE from 'three';

const FIXED_KINDS = new Set(['ground', 'terrain']);

// Deterministic pixel luminance & framing telemetry (Rec.709 sRGB [0, 1]).
export function computePixelTelemetry(rgba, width, height, extra = {}) {
  const total = Math.max(1, width * height);
  let sum = 0;
  let sumSq = 0;
  let crushed = 0;
  let clipped = 0;

  // Estimate sky pixels in upper 55% of frame via smooth low-gradient high/mid-sky luminance heuristic when not provided
  const skyRows = Math.floor(height * 0.55);
  let skyEst = 0;
  let skySampled = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = rgba[i] / 255;
      const g = rgba[i + 1] / 255;
      const b = rgba[i + 2] / 255;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sum += lum;
      sumSq += lum * lum;
      if (lum < 0.02) crushed++;
      if (lum > 0.98) clipped++;

      if (y < skyRows && (x & 1) === 0 && (y & 1) === 0 && x + 1 < width) {
        skySampled++;
        const j = i + 4;
        const dr = Math.abs(r - rgba[j] / 255);
        const dg = Math.abs(g - rgba[j + 1] / 255);
        const db = Math.abs(b - rgba[j + 2] / 255);
        const isSmooth = (dr + dg + db) < 0.025;
        const skyishHue = b >= r * 0.78 || (r > 0.55 && g > 0.38); // blue/grey/sunset sky
        if (isSmooth && skyishHue) skyEst++;
      }
    }
  }

  const meanLuma = sum / total;
  const variance = Math.max(0, sumSq / total - meanLuma * meanLuma);
  const contrast = Math.sqrt(variance);
  const skyRatio = Number.isFinite(extra.skyRatio)
    ? extra.skyRatio
    : (skySampled > 0 ? (skyEst / skySampled) * (skyRows / Math.max(1, height)) : 0);

  return {
    width,
    height,
    meanLuma: Number(meanLuma.toFixed(4)),
    contrast: Number(contrast.toFixed(4)),
    crushedBlackPct: Number((crushed / total).toFixed(4)),
    clippedWhitePct: Number((clipped / total).toFixed(4)),
    skyRatio: Number(Math.min(1, Math.max(0, skyRatio)).toFixed(4)),
    heroCoverage: Number(Math.min(1, Math.max(0, extra.heroCoverage ?? 0)).toFixed(4)),
    qualityTier: extra.qualityTier ?? 'unknown',
    backend: extra.backend ?? 'unknown',
  };
}

// Compute projected screen-space bounding rectangle coverage [0..1] of a Box3.
export function projectBoxCoverage(box, camera) {
  if (!box || box.isEmpty()) return 0;
  const v = new THREE.Vector3();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let visibleCorners = 0;
  for (let i = 0; i < 8; i++) {
    v.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z,
    ).project(camera);
    if (v.z >= -1 && v.z <= 1) visibleCorners++;
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y);
    maxY = Math.max(maxY, v.y);
  }
  if (!visibleCorners) return 0;
  const x0 = Math.max(-1, minX), x1 = Math.min(1, maxX);
  const y0 = Math.max(-1, minY), y1 = Math.min(1, maxY);
  if (x1 <= x0 || y1 <= y0) return 0;
  return ((x1 - x0) * (y1 - y0)) / 4;
}

// Find the primary hero subject Box3 (selected non-fixed -> combined top-level non-fixed groups & models -> whole world).
export function findHeroBox(runtime, world, selectedId = null) {
  const box = new THREE.Box3();
  if (selectedId) {
    const rec = runtime?.nodes?.get(selectedId);
    if (rec && !FIXED_KINDS.has(rec.json?.kind)) {
      box.setFromObject(rec.group);
      if (!box.isEmpty()) return box;
    }
  }
  if (runtime?.nodes) {
    const combined = new THREE.Box3();
    for (const rec of runtime.nodes.values()) {
      if (FIXED_KINDS.has(rec.json?.kind) || rec.json?.parent) continue;
      combined.expandByObject(rec.group);
    }
    if (!combined.isEmpty()) return combined;
  }
  if (world) box.setFromObject(world);
  return box;
}

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const _ray = new THREE.Raycaster();
const _cand = new THREE.Vector3();
const _dir = new THREE.Vector3();
const PROBE_ANGLES = [0, 0.55, -0.55, 1.1, -1.1, 1.8, -1.8, Math.PI];

function nodeIdOf(obj) {
  for (let o = obj; o; o = o.parent) if (o.userData?.nodeId) return o.userData.nodeId;
  return null;
}

// Probe 8 azimuths around a camera view position so terrain trees/rocks never block Hero or Close-Up tiles
function resolveUnobstructedPos(basePos, target, world, runtime) {
  if (!world || !runtime?.nodes) return basePos;
  const hasTerrain = [...runtime.nodes.values()].some((r) => !!r.content?.userData?.heightAt);
  if (!hasTerrain) return basePos;

  const off = basePos.clone().sub(target);
  const horiz = Math.hypot(off.x, off.z);
  const dy = off.y;
  const baseYaw = Math.atan2(off.x, off.z);
  let best = basePos;
  let bestClear = -1;

  for (const dYaw of PROBE_ANGLES) {
    const yaw = baseYaw + dYaw;
    _cand.set(target.x + Math.sin(yaw) * horiz, target.y + dy, target.z + Math.cos(yaw) * horiz);
    _dir.copy(target).sub(_cand);
    const dist = _dir.length();
    if (dist < 0.1) continue;
    _dir.divideScalar(dist);
    _ray.set(_cand, _dir);
    _ray.near = 0.2;
    _ray.far = dist * 0.82;
    const blockers = _ray.intersectObject(world, true).filter((h) => {
      if (!h.object.visible) return false;
      const nid = nodeIdOf(h.object);
      return nid && runtime.nodes.get(nid)?.json?.kind === 'terrain';
    });
    if (!blockers.length) return _cand.clone();
    if (blockers[0].distance > bestClear) {
      bestClear = blockers[0].distance;
      best = _cand.clone();
    }
  }
  return best;
}

export async function captureContactSheet(desk, options = {}) {
  const size = Math.max(512, Math.min(2048, Number(options.size) || 1024));
  const half = Math.floor(size / 2);
  const { camera, orbit, renderer, runtime, world, env, renderFrame } = desk;

  // Save camera & editor helper visibility; pause live loop so WebGPU swapchain never races
  const prevPos = camera.position.clone();
  const prevTarget = orbit.target.clone();
  const prevFov = camera.fov;
  const prevNear = camera.near;
  const prevFar = camera.far;
  const prevHelpers = desk.setHelpersVisible ? desk.setHelpersVisible(false) : null;
  desk.setCapturing?.(true);

  const heroBox = findHeroBox(runtime, world, desk.selected);
  const sphere = heroBox.isEmpty()
    ? new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 5)
    : heroBox.getBoundingSphere(new THREE.Sphere());
  const center = sphere.center.clone();
  const r = Math.max(sphere.radius, 1.2);
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const baseDist = (r / Math.sin(vfov / 2)) * 1.12;
  const floorY = heroBox.isEmpty() ? 0 : heroBox.min.y;

  const views = [
    {
      id: 'hero',
      label: '1 Hero 3/4',
      x: 0,
      y: 0,
      pos: resolveUnobstructedPos(
        new THREE.Vector3(center.x + baseDist * 0.68, center.y + baseDist * 0.34, center.z + baseDist * 0.68),
        center, world, runtime,
      ),
      target: center.clone(),
    },
    {
      id: 'eye',
      label: '2 Eye-Level',
      x: half,
      y: 0,
      pos: new THREE.Vector3(center.x + baseDist * 0.18, Math.max(floorY + 1.65, center.y), center.z + baseDist * 0.92),
      target: new THREE.Vector3(center.x, Math.max(floorY + 1.4, center.y), center.z),
    },
    {
      id: 'top',
      label: '3 Top-Down',
      x: 0,
      y: half,
      pos: new THREE.Vector3(center.x, center.y + baseDist * 1.55, center.z + baseDist * 0.18),
      target: center.clone(),
    },
    {
      id: 'closeup',
      label: '4 Close-Up',
      x: half,
      y: half,
      pos: resolveUnobstructedPos(
        new THREE.Vector3(center.x - baseDist * 0.42, center.y + baseDist * 0.22, center.z + baseDist * 0.46),
        center, world, runtime,
      ),
      target: center.clone(),
    },
  ];

  const sheet = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = sheet.getContext('2d');
  ctx.fillStyle = '#0e1014';
  ctx.fillRect(0, 0, size, size);

  const tileCanvas = Object.assign(document.createElement('canvas'), { width: half, height: half });
  const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
  let heroImageData = null;
  let heroCoverage = 0;

  try {
    const src = renderer.domElement;
    for (const v of views) {
      // Wait for a fresh animation frame per tile so WebGPU RenderPipeline acquires a fresh
      // swapchain texture and drawImage reads the freshly rendered frame (not a stale buffer!)
      await nextFrame();
      camera.position.copy(v.pos);
      orbit.target.copy(v.target);
      const camDist = camera.position.distanceTo(orbit.target);
      camera.near = Math.min(Math.max(camDist / 400, 0.05), 2);
      camera.far = Math.max(camDist * 20, 4000);
      camera.lookAt(orbit.target);
      camera.updateMatrixWorld();
      camera.updateProjectionMatrix();

      env?.follow?.(orbit.target, camDist);
      env?.tick?.(0, camera.position, orbit.target);
      renderFrame();

      // Center-crop source canvas to 1:1 square for distortion-free tile
      const sw = src.width, sh = src.height;
      const side = Math.min(sw, sh);
      const sx = Math.floor((sw - side) / 2);
      const sy = Math.floor((sh - side) / 2);
      tileCtx.drawImage(src, sx, sy, side, side, 0, 0, half, half);

      if (v.id === 'hero') {
        heroImageData = tileCtx.getImageData(0, 0, half, half);
        heroCoverage = projectBoxCoverage(heroBox, camera);
      }

      ctx.drawImage(tileCanvas, v.x, v.y);

      // Subtle readable badge on each tile
      ctx.fillStyle = 'rgba(14, 16, 20, 0.68)';
      ctx.fillRect(v.x + 10, v.y + 10, 118, 24);
      ctx.fillStyle = '#f1eee6';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillText(v.label, v.x + 18, v.y + 26);
    }

    // Thin divider lines between tiles
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(half, 0); ctx.lineTo(half, size);
    ctx.moveTo(0, half); ctx.lineTo(size, half);
    ctx.stroke();
  } finally {
    // Restore exact camera & editor helper state
    camera.position.copy(prevPos);
    orbit.target.copy(prevTarget);
    camera.fov = prevFov;
    camera.near = prevNear;
    camera.far = prevFar;
    camera.lookAt(orbit.target);
    camera.updateProjectionMatrix();
    const restoredDist = camera.position.distanceTo(orbit.target);
    env?.follow?.(orbit.target, restoredDist);
    env?.tick?.(0, camera.position, orbit.target);
    if (desk.setHelpersVisible && prevHelpers) desk.setHelpersVisible(prevHelpers);
    desk.setCapturing?.(false);
    renderFrame();
  }

  const q = desk.getQuality?.() || {};
  const telemetry = heroImageData
    ? computePixelTelemetry(heroImageData.data, half, half, {
        heroCoverage,
        qualityTier: q.active || 'unknown',
        backend: q.backend || 'unknown',
      })
    : {
        width: size,
        height: size,
        meanLuma: 0,
        contrast: 0,
        crushedBlackPct: 0,
        clippedWhitePct: 0,
        skyRatio: 0,
        heroCoverage: 0,
        qualityTier: q.active || 'unknown',
        backend: q.backend || 'unknown',
      };

  return {
    dataUrl: sheet.toDataURL('image/png'),
    width: size,
    height: size,
    views: views.map((v) => v.id),
    telemetry,
  };
}
