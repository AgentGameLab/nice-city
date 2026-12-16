// Quality-tiered local light pool + dusk/night auto-lit lamps (lightSocket + overrides.emit).
// Strictly enforces CONTRACT.md §11 per-tier budgets:
//   low:    <= 2 active local lights, 0 local shadow casters
//   medium: <= 6 active local lights, <= 1 local shadow caster
//   high:   <= 8 active local lights, <= 3 local shadow casters
import * as THREE from 'three';
import { QUALITY_PRESETS } from './quality.js';
import { materialBase } from './material-base.js';

const tiers = Object.values(QUALITY_PRESETS);
const MAX_POOL = Math.max(...tiers.map(t => t.maxLocalLights));
const MAX_CASTERS = Math.max(...tiers.map(t => t.maxShadowLights));
const LAMP_ASSET_RE = /(?:^|[/_\-.])(lamp|lantern|candle|torch|sconce|chandelier|streetlight|light|neon|fire|brazier)(?:$|[/_\-.\d])/i;
const DEFAULT_WARM_COLOR = '#ffcf86';


// Pure deterministic candidate budget allocator (exported for Node unit testing!)
export function allocateLightBudget(candidates, preset) {
  const maxLocal = Math.min(MAX_POOL, preset?.maxLocalLights ?? MAX_POOL);
  const maxShadow = Math.min(MAX_CASTERS, preset?.maxShadowLights ?? MAX_CASTERS);
  const sorted = [...candidates].sort((a, b) => a.distSq - b.distSq);
  const active = [];
  let shadowCount = 0;
  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    const enabled = i < maxLocal;
    const castShadow = enabled && !!c.wantsShadow && shadowCount < maxShadow;
    if (castShadow) shadowCount++;
    active.push({ ...c, enabled, castShadow });
  }
  return {
    items: active,
    activeCount: Math.min(sorted.length, maxLocal),
    shadowCount,
    totalCandidates: sorted.length,
  };
}

export function detectLightSocket(nodeJson, content) {
  // 1. Explicit catalog metadata lightSocket attached by asset.js
  const meta = content?.userData?.lightSocket;
  if (meta) {
    if (Array.isArray(meta)) return { offset: meta, color: DEFAULT_WARM_COLOR, intensity: 14, distance: 11, autoNight: true };
    return {
      offset: Array.isArray(meta.offset) ? meta.offset : (Array.isArray(meta.pos) ? meta.pos : null),
      color: meta.color || DEFAULT_WARM_COLOR,
      intensity: Number.isFinite(meta.intensity) ? meta.intensity : 14,
      distance: Number.isFinite(meta.distance) ? meta.distance : 11,
      autoNight: meta.autoNight !== false,
    };
  }
  // 2. Heuristic fallback for lamp/lantern/candle/torch asset IDs or names
  const idStr = String(nodeJson?.params?.asset || nodeJson?.name || '');
  if (nodeJson?.kind === 'asset' && LAMP_ASSET_RE.test(idStr)) {
    return { offset: null, color: DEFAULT_WARM_COLOR, intensity: 12, distance: 10, autoNight: true };
  }
  return null;
}

function makeGlowTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  if (!g) return null;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0.0, 'rgba(255, 240, 200, 1.0)');
  grad.addColorStop(0.3, 'rgba(255, 198, 118, 0.55)');
  grad.addColorStop(0.7, 'rgba(255, 165, 80, 0.14)');
  grad.addColorStop(1.0, 'rgba(255, 150, 60, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function createLightPool(scene) {
  const pool = [];
  const moving = new Map();
  function trackMobile() {
    for (const [light, source] of moving) {
      if (!source.group.visible || !source.group.parent?.visible || !source.group.parent.parent) {
        light.intensity = 0;
        continue;
      }
      source.group.localToWorld(light.position.set(0,source.height,0));
      light.intensity = source.intensity;
    }
  }
  const pointSources = new Map();
  function releaseSources() {
    for (const [light, state] of pointSources) {
      light.visible = state.visible;
      light.castShadow = state.castShadow;
      delete light.userData.poolActive;
    }
    pointSources.clear();
  }
  // A compiled WebGPU material keeps the point shadow node for its light
  // identity. Switching castShadow off disposes that node's depth texture.
  // Permanently separate identities for the two roles and hide idle ones.
  for (let i = 0; i < MAX_POOL + MAX_CASTERS; i++) {
    const l = new THREE.PointLight(DEFAULT_WARM_COLOR, 0, 12, 2);
    l.visible = false;
    l.castShadow = i >= MAX_POOL;
    l.shadow.mapSize.set(512, 512);
    l.shadow.bias = -0.002;
    l.name = `art-desk-pooled-light-${i}`;
    scene.add(l);
    pool.push(l);
  }

  const glowTex = makeGlowTexture();
  const halos = new Map(); // nodeId -> Sprite
  const tmpPos = new THREE.Vector3();
  const tmpBox = new THREE.Box3();
  const tmpEmitCol = new THREE.Color();

  function ensureHalo(nodeId, worldPos, colorHex, scale) {
    if (!glowTex) return;
    let sp = halos.get(nodeId);
    if (!sp) {
      const mat = new THREE.SpriteMaterial({
        map: glowTex,
        color: colorHex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.72,
      });
      sp = new THREE.Sprite(mat);
      sp.renderOrder = 3;
      sp.name = `art-desk-halo-${nodeId}`;
      scene.add(sp);
      halos.set(nodeId, sp);
    }
    sp.visible = true;
    sp.position.copy(worldPos);
    sp.material.color.set(colorHex);
    sp.scale.setScalar(scale);
  }

  function applySocketEmissive(content, colorHex, intensity) {
    // Nodes with selfEmissive (e.g. arch windows, path string_lights, neon signs) manage their own emissive cleanly
    if (content.userData?.selfEmissive) return;

    const allMeshes = [];
    const flaggedMeshes = [];
    content.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      allMeshes.push(o);
      if (o.userData?.nightAuto === true) flaggedMeshes.push(o);
    });
    if (!allMeshes.length) return;

    // If ANY descendant mesh is explicitly flagged userData.nightAuto === true, restrict boost ONLY to those!
    let targets = flaggedMeshes;
    if (!targets.length) {
      // Otherwise skip structural poles/posts/roofs/walls when non-structural meshes exist
      const nonStruct = allMeshes.filter((o) => !/(?:post|pole|stand|base|roof|wall|frame|deck|floor)/i.test(o.name || ''));
      targets = nonStruct.length ? nonStruct : allMeshes;
    }

    tmpEmitCol.set(colorHex);
    for (const o of targets) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m.emissive) continue;
        const base = materialBase(m);
        if (base?.emissive) {
          if (intensity > 0) {
            m.emissive.copy(tmpEmitCol);
            m.emissiveIntensity = intensity;
          } else {
            m.emissive.copy(base.emissive);
            m.emissiveIntensity = base.emissiveIntensity ?? 1;
          }
        }
      }
    }
  }

  let lastStats = { active: 0, shadowCasters: 0, totalCandidates: 0, nightLitSockets: 0 };

  function update(runtime, cameraPos, preset, nightFactor = 0) {
    releaseSources();
    const candidates = [];
    const seenHalos = new Set();
    let nightLitSockets = 0;
    let dormantSockets = 0;
    moving.clear();
    // A carried or shelved luminous object competes for the same camera-local
    // lights as street lamps. Moving it never creates another shadow pass.
    for (const [id,source] of runtime.mobileLights || []) {
      if (!source.group.visible || !source.group.parent?.visible) continue;
      const worldPos = source.group.localToWorld(new THREE.Vector3(0,source.height,0));
      candidates.push({kind:'portable',id,worldPos,color:source.color,intensity:source.intensity,
        distance:2.6,distSq:cameraPos ? worldPos.distanceToSquared(cameraPos) : 0,wantsShadow:false,source});
    }

    for (const [id, rec] of runtime.nodes.entries()) {
      const content = rec.content;
      if (!content || !content.visible || rec.group?.visible === false) continue;

      // 1. Collect explicit PointLight / SpotLight objects owned by nodes (e.g. `lamp` kind)
      let hasOwnLight = false;
      content.traverse((o) => {
        if (o.isPointLight || o.isSpotLight) {
          hasOwnLight = true;
          o.getWorldPosition(tmpPos);
          const distSq = cameraPos ? tmpPos.distanceToSquared(cameraPos) : 0;
          candidates.push({
            kind: 'owned',
            id,
            light: o,
            worldPos: tmpPos.clone(),
            distSq,
            wantsShadow: o.userData.wantsShadow !== false,
          });
        }
      });

      // 2. Check explicit overrides.emit OR catalog lightSocket / lamp asset heuristic
      const ovEmit = rec.json?.overrides?.emit;
      const socket = !hasOwnLight ? detectLightSocket(rec.json, content) : null;

      let emitActive = false;
      let emitColor = DEFAULT_WARM_COLOR;
      let emitIntensity = 0;
      let lightIntensity = 0;
      let lightDistance = 10;
      let socketOffset = null;

      if (ovEmit && typeof ovEmit === 'object') {
        const autoNight = ovEmit.autoNight === true;
        const factor = autoNight ? Math.max(0, (nightFactor - 0.22) / 0.55) : 1.0;
        if (factor > 0.02) {
          emitActive = true;
          emitColor = ovEmit.color || DEFAULT_WARM_COLOR;
          const baseI = Number.isFinite(ovEmit.intensity) ? ovEmit.intensity : 1.8;
          emitIntensity = baseI * Math.min(1, factor);
          lightIntensity = Math.min(26, emitIntensity * 7.5);
          lightDistance = Number.isFinite(ovEmit.distance) ? ovEmit.distance : 11;
        }
      } else if (socket) {
        const factor = socket.autoNight ? Math.max(0, (nightFactor - 0.25) / 0.50) : 1.0;
        if (factor > 0.02) {
          emitActive = true;
          nightLitSockets++;
          emitColor = socket.color;
          emitIntensity = 1.65 * Math.min(1, factor);
          lightIntensity = socket.intensity * Math.min(1, factor);
          lightDistance = socket.distance;
          socketOffset = socket.offset;
        }
        // Keep emissive synced on/off smoothly as time-of-day shifts
        applySocketEmissive(content, socket.color, emitActive ? emitIntensity : 0);
      }

      if (!emitActive && !hasOwnLight && (ovEmit?.autoNight || (!ovEmit && socket?.autoNight))) {
        dormantSockets++;
      }
      if (emitActive && !hasOwnLight) {
        if (socketOffset) {
          tmpPos.set(socketOffset[0], socketOffset[1], socketOffset[2]);
          rec.group.localToWorld(tmpPos);
        } else {
          tmpBox.setFromObject(rec.group);
          if (!tmpBox.isEmpty()) {
            tmpBox.getCenter(tmpPos);
            tmpPos.y = tmpBox.min.y + (tmpBox.max.y - tmpBox.min.y) * 0.78;
          } else {
            rec.group.getWorldPosition(tmpPos);
            tmpPos.y += 1.0;
          }
        }
        // Soft glow halo sprite ensures night scenes stay warm & inviting even on Low tier (<=2 lights)!
        if (!content.userData.noHalo) {
          ensureHalo(id, tmpPos, emitColor, 0.75 + Math.min(0.65, emitIntensity * 0.22));
          seenHalos.add(id);
        }

        const distSq = cameraPos ? tmpPos.distanceToSquared(cameraPos) : 0;
        candidates.push({
          kind: 'pooled',
          id,
          worldPos: tmpPos.clone(),
          color: emitColor,
          intensity: lightIntensity,
          distance: lightDistance,
          distSq,
          wantsShadow: true,
        });
      }
    }

    // Hide unused halos
    for (const [id, sp] of halos.entries()) {
      if (!seenHalos.has(id)) sp.visible = false;
    }

    // Reset all pooled lights before assigning top candidates
    for (const l of pool) {
      l.visible = false;
      l.intensity = 0;
    }

    const plan = allocateLightBudget(candidates, preset);
    let poolIdx = 0, casterIdx = MAX_POOL;
    for (const item of plan.items) {
      if (item.light?.isPointLight) {
        pointSources.set(item.light, { visible: item.light.visible, castShadow: item.light.castShadow });
        item.light.visible = false;
        item.light.castShadow = false;
        item.light.userData.poolActive = item.enabled;
      } else if (item.kind === 'owned') {
        item.light.visible = item.enabled;
        item.light.castShadow = item.castShadow;
        if (item.castShadow && item.light.shadow?.camera) {
          const far = Math.max(4, Math.min(item.light.distance || 12, 14));
          if (item.light.shadow.camera.far !== far) {
            item.light.shadow.camera.near = 0.25;
            item.light.shadow.camera.far = far;
            item.light.shadow.camera.updateProjectionMatrix();
          }
        }
        continue;
      }
      if (item.enabled) {
        const source = item.light || item;
        const pl = pool[item.castShadow ? casterIdx++ : poolIdx++];
        if (item.kind === 'portable') moving.set(pl,item.source);
        pl.visible = true;
        pl.position.copy(item.worldPos);
        pl.color.set(source.color);
        pl.intensity = source.intensity;
        pl.distance = source.distance;
        pl.decay = source.decay ?? 2;
        if (item.castShadow && pl.shadow?.camera) {
          const far = Math.max(4, Math.min(source.distance || 12, 14));
          if (pl.shadow.camera.far !== far) {
            pl.shadow.camera.near = 0.25;
            pl.shadow.camera.far = far;
            pl.shadow.camera.updateProjectionMatrix();
          }
        }
      }
    }

    // WebGPU includes visible light identities in every lit material graph.
    // A streetlight fading to zero must not invalidate the whole city. Reuse
    // spare unshadowed slots after ranking, without charging a shadow pass
    // or displacing emitters. A removed socket no longer holds a slot.
    const spare = Math.min(MAX_POOL, preset?.maxLocalLights ?? MAX_POOL) - plan.activeCount;
    const shadowLimit = Math.min(MAX_CASTERS, preset?.maxShadowLights ?? MAX_CASTERS);
    if (plan.shadowCount === shadowLimit && plan.activeCount > 0) {
      for (let i = 0; i < Math.min(spare, dormantSockets); i++) {
        pool[poolIdx++].visible = true; // intensity was reset above
      }
    }

    lastStats = {
      active: plan.activeCount,
      shadowCasters: plan.shadowCount,
      totalCandidates: plan.totalCandidates,
      nightLitSockets,
    };
    return lastStats;
  }

  function getStats() {
    return lastStats;
  }

  function dispose() {
    moving.clear();
    releaseSources();
    for (const l of pool) {
      scene.remove(l);
      l.dispose();
    }
    for (const sp of halos.values()) { scene.remove(sp); sp.material.dispose(); }
    halos.clear();
    glowTex?.dispose?.();
  }

  return { update, trackMobile, getStats, dispose };
}
