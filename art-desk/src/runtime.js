// 场景运行时：把 scenes/<id>.json 变成 three.js 场景，并按差异增量更新。
// 游戏与美术台共用这一份（美术台只是在它上面加编辑层），保证「美术台里看到的＝游戏里的」。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createKit } from './kit/index.js';
import { applyExternalPbr, isSafeTexturePath } from './kit/pbr/external-pbr.js';
import { createSkySystem, computeAtmosphere } from './render/sky.js';
import { syncLotSurface } from './render/lot-surface.js';
import { coastRoadParts } from './render/coast-road.js';
import { enhanceMaterialWithWeather, syncWeatherUniforms, tickWeatherUniforms } from './render/weather-uniforms.js';
import { createPrecipitationSystem } from './render/precipitation.js';
import { materialBases as matBases, materialBase } from './render/material-base.js';

const OBJECT_DIR = new URL('./objects/', import.meta.url);
const kindCache = new Map(); // kind -> { mod, version }

export const DEFAULT_OVERRIDES = Object.freeze({ tint: '#ffffff', roughnessMul: 1, metalnessMul: 1, brightness: 1, visible: true });

export async function loadKind(kind, version = 0) {
  const hit = kindCache.get(kind);
  if (hit && hit.version === version) return hit.mod;
  if (!/^[a-z][a-z0-9-]*$/.test(kind)) throw new Error(`非法 kind：${kind}`);
  const mod = await import(new URL(`${kind}.js?v=${version}`, OBJECT_DIR).href);
  if (typeof mod.build !== 'function') throw new Error(`${kind}.js 没有导出 build()`);
  kindCache.set(kind, { mod, version });
  return mod;
}

export function paramDefaults(mod) {
  const out = {};
  for (const p of mod.PARAMS || []) out[p.key] = structuredClone(p.default);
  return out;
}

const deg = THREE.MathUtils.degToRad;

export class SceneRuntime {
  constructor(root, { env = null, ...kitOptions } = {}) {
    this.root = root;            // THREE.Group，所有节点挂在这里
    this.nodes = new Map();      // id -> { group, content, json, geomKey, lookKey, kindVersion }
    this.kindVersions = new Map();
    this.kitOptions = kitOptions;
    this.env = env;
    this.qualityPreset = null;
    this.elapsed = 0;
    this._mutationListeners = new Set();
    if (typeof kitOptions.onNodeMutated === 'function') {
      this._mutationListeners.add(kitOptions.onNodeMutated);
    }
  }

  onNodeMutated(listener) {
    if (typeof listener !== 'function') return () => {};
    this._mutationListeners.add(listener);
    return () => {
      this._mutationListeners.delete(listener);
    };
  }

  #emitNodeMutated(nodeId, kind) {
    if (!this._mutationListeners.size) return;
    for (const listener of this._mutationListeners) {
      try {
        listener(nodeId, kind);
      } catch (err) {
        console.warn('[art-desk] onNodeMutated 回调异常:', err);
      }
    }
  }

  #terrainQueryFor(node) {
    if (node.kind === 'terrain') return null;
    for (const rec of this.nodes.values()) {
      const hAt = rec.content?.userData?.heightAt;
      if (!hAt) continue;
      const [ox, oy, oz] = node.transform?.p || [0, 0, 0];
      const [tx, ty, tz] = rec.json?.transform?.p || [0, 0, 0];
      const dx = ox - tx, dy = ty - oy, dz = oz - tz;
      const pads = Array.isArray(rec.json?.params?.pads) ? rec.json.params.pads : [];
      return {
        heightAt: (lx, lz) => hAt(lx + dx, lz + dz) + dy,
        slopeAt: (lx, lz) => {
          const e = 1.5;
          const x = lx + dx, z = lz + dz;
          return Math.hypot(hAt(x + e, z) - hAt(x - e, z), hAt(x, z + e) - hAt(x, z - e)) / (2 * e);
        },
        onPad: (lx, lz, margin = 0) => pads.some(([px, pz, r]) => Math.hypot(lx + dx - px, lz + dz - pz) <= r + margin),
      };
    }
    return null;
  }

  setQuality(preset) {
    this.qualityPreset = preset;
    for (const rec of this.nodes.values()) {
      const mod = rec.json?.kind ? kindCache.get(rec.json.kind)?.mod : null;
      if (rec.content && typeof mod?.update === 'function') {
        const params = { ...paramDefaults(mod), ...(rec.json.params || {}) };
        try {
          mod.update(rec.content, params, { THREE, quality: preset, env: this.env });
        } catch (err) {
          console.warn(`[art-desk] ${rec.json.kind}.update(quality) 失败:`, err);
        }
      }
    }
  }

  // Enforce per-tier local light & local shadow caster budgets (CONTRACT.md §11.1)
  enforceLightBudget(cameraPos, preset = this.qualityPreset) {
    if (!preset) return { active: 0, shadowCasters: 0 };
    const maxLights = preset.maxLocalLights ?? 8;
    const maxShadows = preset.maxShadowLights ?? 3;
    const locals = [];
    const tmpPos = new THREE.Vector3();
    for (const rec of this.nodes.values()) {
      if (!rec.content || !rec.content.visible) continue;
      rec.content.traverse((o) => {
        if (o.isPointLight || o.isSpotLight) {
          if (o.userData.baseIntensity === undefined) o.userData.baseIntensity = o.intensity;
          if (o.userData.wantsShadow === undefined) o.userData.wantsShadow = o.castShadow;
          o.getWorldPosition(tmpPos);
          const distSq = cameraPos ? tmpPos.distanceToSquared(cameraPos) : 0;
          locals.push({ light: o, distSq });
        }
      });
    }
    locals.sort((a, b) => a.distSq - b.distSq);
    let active = 0;
    let shadowCasters = 0;
    for (let i = 0; i < locals.length; i++) {
      const { light } = locals[i];
      const on = i < maxLights;
      light.visible = on;
      if (on) active++;
      const cast = on && light.userData.wantsShadow && shadowCasters < maxShadows;
      light.castShadow = cast;
      if (cast) shadowCasters++;
    }
    return { active, shadowCasters };
  }

  get kit() { return this._kit ||= createKit({ THREE, mergeGeometries, ...this.kitOptions }); }

  // 节点 id 从任意子物体反查
  static nodeIdOf(obj) {
    for (let o = obj; o; o = o.parent) if (o.userData && o.userData.nodeId) return o.userData.nodeId;
    return null;
  }

  async apply(scene) {
    const wanted = new Map(scene.nodes.map((n) => [n.id, n]));
    this.sceneId = scene.id;
    this.coastParts = coastRoadParts(this.sceneId, id => wanted.get(id));
    for (const id of [...this.nodes.keys()]) if (!wanted.has(id)) this.#remove(id);
    // L2 并发流水线：先并发预加载全部唯一 kind 模块，再并发构建全部节点（消除 95 节点/20 GLTF 串行 RTT 阻塞）
    const uniqueKinds = [...new Set(scene.nodes.map((n) => n.kind))];
    await Promise.all(uniqueKinds.map((k) => loadKind(k, this.kindVersions.get(k) || 0)));
    const mutated = new Map();
    await Promise.all(scene.nodes.map(async (n) => {
      const kind = await this.#upsert(n);
      if (kind) mutated.set(n.id, kind);
    }));
    for (const n of scene.nodes) {
      const rec = this.nodes.get(n.id);
      if (!rec) continue;
      const parent = n.parent && this.nodes.get(n.parent) ? this.nodes.get(n.parent).group : this.root;
      if (rec.group.parent !== parent) {
        parent.add(rec.group);
        if (!mutated.has(n.id)) mutated.set(n.id, 'update');
      }
    }
    this.lotSurface = syncLotSurface(this.env?.scene, this.nodes, this.lotSurface);
    if (mutated.size && this._mutationListeners.size) {
      for (const [id, kind] of mutated.entries()) {
        const rec = this.nodes.get(id);
        if (rec?.group) rec.group.updateMatrixWorld(true);
        this.#emitNodeMutated(id, kind);
      }
    }
  }

  async applyDelta({ upsertNodes = [], removeIds = [], allNodes = null } = {}) {
    const removedIds = [];
    for (const id of removeIds) {
      if (this.nodes.has(id)) {
        this.#remove(id);
        removedIds.push(id);
      }
    }

    const list = Array.isArray(upsertNodes) ? [...upsertNodes] : [];
    // A paint-only edit (including removal) also changes the deck material.
    // Resolve both roles against this batch before building either node.
    if (this.sceneId === 'polite-coast') {
      const batch = new Map(list.map(n => [n.id, n]));
      const parts = coastRoadParts(this.sceneId, id => batch.get(id) ?? this.nodes.get(id)?.json);
      for (const id of new Set([...this.coastParts.keys(), ...parts.keys()])) {
        if (parts.get(id) !== this.coastParts.get(id) && !batch.has(id) && this.nodes.has(id))
          list.push(this.nodes.get(id).json);
      }
      this.coastParts = parts;
    }
    if (list.length) {
      // 检查父依赖：若父节点既不在现有节点中也不在本批 upsert 中，且提供了全量快照则安全回退 apply()
      const batchIds = new Set(list.map((n) => n?.id).filter(Boolean));
      for (const n of list) {
        if (n?.parent && !this.nodes.has(n.parent) && !batchIds.has(n.parent)) {
          if (Array.isArray(allNodes)) {
            await this.apply({ id: this.sceneId, nodes: allNodes });
            return { addedIds: [], updatedIds: [], removedIds, fallbackFull: true };
          }
          break;
        }
      }

      const uniqueKinds = [...new Set(list.map((n) => n.kind))];
      await Promise.all(uniqueKinds.map((k) => loadKind(k, this.kindVersions.get(k) || 0)));
      const mutated = new Map();
      await Promise.all(list.map(async (n) => {
        const kind = await this.#upsert(n);
        if (kind) mutated.set(n.id, kind);
      }));

      for (const n of list) {
        const rec = this.nodes.get(n.id);
        if (!rec) continue;
        const parent = n.parent && this.nodes.get(n.parent) ? this.nodes.get(n.parent).group : this.root;
        if (rec.group.parent !== parent) {
          parent.add(rec.group);
          if (!mutated.has(n.id)) mutated.set(n.id, 'update');
        }
      }

      // 级联通知受父变换影响的子节点，确保世界矩阵与碰撞体完全一致
      const addedIds = [];
      const updatedIds = [];
      const notifyIds = new Map(mutated);
      for (const [id, kind] of mutated.entries()) {
        if (kind === 'add') addedIds.push(id);
        else updatedIds.push(id);
        const rec = this.nodes.get(id);
        if (rec?.group) {
          rec.group.updateMatrixWorld(true);
          rec.group.traverse((child) => {
            const cid = child?.userData?.nodeId;
            if (cid && cid !== id && !notifyIds.has(cid)) {
              notifyIds.set(cid, 'update');
            }
          });
        }
      }

      this.lotSurface = syncLotSurface(this.env?.scene, this.nodes, this.lotSurface);
      if (notifyIds.size && this._mutationListeners.size) {
        for (const [id, kind] of notifyIds.entries()) {
          this.#emitNodeMutated(id, kind);
        }
      }
      return { addedIds, updatedIds, removedIds, fallbackFull: false };
    }
    if (removedIds.length) this.lotSurface = syncLotSurface(this.env?.scene, this.nodes, this.lotSurface);
    return { addedIds: [], updatedIds: [], removedIds, fallbackFull: false };
  }

  async reloadKind(kind) {
    const v = (this.kindVersions.get(kind) || 0) + 1;
    this.kindVersions.set(kind, v);
    for (const [id, rec] of this.nodes) {
      if (rec.json?.kind === kind) {
        rec.kindVersion = -1;
        const mutKind = await this.#upsert(rec.json);
        if (mutKind) {
          rec.group?.updateMatrixWorld(true);
          this.#emitNodeMutated(id, mutKind);
        }
      }
    }
    this.lotSurface = syncLotSurface(this.env?.scene, this.nodes, this.lotSurface);
  }

  async #upsert(n) {
    const version = this.kindVersions.get(n.kind) || 0;
    let rec = this.nodes.get(n.id);
    const isNew = !rec;
    let changed = isNew;
    if (!rec) {
      const group = new THREE.Group();
      group.userData.nodeId = n.id;
      rec = { group, content: null, json: null, shapeKey: null, geomKey: null, lookKey: null, kindVersion: -1, metaKey: null };
      this.nodes.set(n.id, rec);
      this.root.add(group);
    }

    // Only sloped, unpatterned launch surfaces have a direction. A change
    // to the published behaviour or slope must invalidate the visual too.
    const rampDirection = n.kind === 'box' && Array.isArray(n.meta?.behaviors)
      && n.meta.behaviors.some(b => b?.type === 'jump_pad')
      ? Math.sign(n.transform?.r?.[0] || 0) : 0;
    const coastPart = this.coastParts?.get(n.id);
    const lookKey = JSON.stringify([n.kind, n.params, rampDirection, coastPart]);
    const needsCheck = rec.lookKey !== lookKey || rec.kindVersion !== version;
    if (needsCheck) {
      changed = true;
      const mod = await loadKind(n.kind, version);
      const params = { ...paramDefaults(mod), ...(n.params || {}) };
      const geomKey = typeof mod.geomKey === 'function'
        ? JSON.stringify([n.kind, mod.geomKey(params)])
        : lookKey;

      const canUpdateInPlace = !!rec.content
        && rec.kindVersion === version
        && rec.geomKey === geomKey
        && typeof mod.update === 'function';

      if (canUpdateInPlace) {
        try {
          const updated = mod.update(rec.content, params, { THREE, quality: this.qualityPreset, env: this.env });
          if (updated !== false) {
            rec.lookKey = lookKey;
            rec.shapeKey = lookKey;
          }
        } catch (err) {
          console.error(`[art-desk] ${n.kind}.update 失败，回退全量重建`, err);
          rec.geomKey = null;
        }
      }

      if (rec.geomKey !== geomKey || rec.kindVersion !== version || !rec.content) {
        let content;
        try {
          const runtime = this;
          if (n.kind === 'obelisk') await this.kit.pbr.preload('obsidianGold', 256);
          content = await mod.build(params, {
            THREE, quality: this.qualityPreset, env: this.env, terrain: this.#terrainQueryFor(n), rampDirection, coastPart,
            get kit() { return runtime.kit; },
          });
        } catch (err) {
          console.error(`[art-desk] ${n.kind}.build 失败，保留旧形状`, err);
          content = rec.content;
        }
        if (content && content !== rec.content) {
          if (n.kind === 'asset' || n.kind === 'model') content.userData.sharedGeometry = true;
          if (rec.content) { rec.group.remove(rec.content); dispose(rec.content); }
          captureBase(content);
          rec.group.add(content);
          rec.content = content;
        }
        rec.geomKey = geomKey;
        rec.lookKey = lookKey;
        rec.shapeKey = lookKey;
        rec.kindVersion = version;
      }
    }
    const t = n.transform || {};
    const [px, py, pz] = t.p || [0, 0, 0];
    const [rx, ry, rz] = t.r || [0, 0, 0];
    const [sx, sy, sz] = t.s || [1, 1, 1];
    const nextRot = [deg(rx), deg(ry), deg(rz)];
    if (!changed) {
      const bp = rec.basePos;
      const br = rec.baseRot;
      const bs = rec.baseScale;
      if (!bp || bp[0] !== px || bp[1] !== py || bp[2] !== pz
        || !br || br[0] !== nextRot[0] || br[1] !== nextRot[1] || br[2] !== nextRot[2]
        || !bs || bs[0] !== sx || bs[1] !== sy || bs[2] !== sz) {
        changed = true;
      }
    }
    const nextMetaKey = JSON.stringify([n.name || '', n.meta || null, n.overrides?.visible !== false]);
    if (rec.metaKey !== nextMetaKey) {
      rec.metaKey = nextMetaKey;
      changed = true;
    }
    rec.basePos = [px, py, pz];
    rec.baseRot = nextRot;
    rec.baseScale = [sx, sy, sz];
    rec.motion = n.overrides?.motion && typeof n.overrides.motion === 'object' ? n.overrides.motion : null;
    rec.group.position.set(px, py, pz);
    rec.group.rotation.set(rec.baseRot[0], rec.baseRot[1], rec.baseRot[2]);
    rec.group.scale.set(sx, sy, sz);
    rec.group.name = n.name || n.kind;
    rec.json = structuredClone(n);
    if (rec.content) {
      const runtime = this;
      const content = rec.content;
      const reapply = () => {
        if (this.nodes.get(n.id)?.content !== content) return;
        applyOverrides(content, { ...DEFAULT_OVERRIDES, ...(rec.json.overrides || {}) }, () => runtime.kit, () => {
          reapply();this.kitOptions?.onMaterialReady?.(n.id);
        });
      };
      reapply();
    }
    return changed ? (isNew ? 'add' : 'update') : null;
  }

  // 每帧推进有动画的物件（骨骼/关键帧动画、GPU 特效、以及轻量 overrides.motion）
  tick(dt, camera = null) {
    this.elapsed += dt;
    let upgraded = false;
    for (const rec of this.nodes.values()) {
      rec.content?.userData.tick?.(dt);
      // At most one assembly rebake per frame, including camera cuts.
      if (camera && !upgraded && rec.content?.userData.updateDetail) {
        upgraded = rec.content.userData.updateDetail(camera);
      }
      if (rec.motion) applyMotion(rec, this.elapsed);
    }
  }

  #remove(id) {
    const rec = this.nodes.get(id);
    if (!rec) return;
    rec.group.removeFromParent();
    if (rec.content) dispose(rec.content);
    this.nodes.delete(id);
    this.#emitNodeMutated(id, 'remove');
  }
}

// 轻量 overrides.motion（float / spin / sway / breathe / orbit）：只驱动 live Three.js transform，绝不污染持久化 JSON
export function applyMotion(rec, elapsed) {
  const m = rec?.motion;
  if (!m || !rec.group || !rec.basePos) return;
  const speed = Number.isFinite(m.speed) ? m.speed : 1.0;
  const amp = Number.isFinite(m.amp) ? m.amp : (m.type === 'breathe' ? 0.06 : (m.type === 'sway' ? 0.12 : 0.2));
  const phase = Number.isFinite(m.phase) ? m.phase : 0;
  const axis = m.axis === 'x' || m.axis === 'z' ? m.axis : 'y';
  const t = elapsed * speed + phase;
  const [bx, by, bz] = rec.basePos;
  const [rx, ry, rz] = rec.baseRot;
  const [sx, sy, sz] = rec.baseScale;

  if (m.type === 'float') {
    rec.group.position.set(bx, by + Math.sin(t) * amp, bz);
  } else if (m.type === 'spin') {
    rec.group.rotation.set(
      axis === 'x' ? rx + t : rx,
      axis === 'y' ? ry + t : ry,
      axis === 'z' ? rz + t : rz,
    );
  } else if (m.type === 'sway') {
    const s = Math.sin(t) * amp;
    const swAxis = m.axis === 'x' || m.axis === 'y' ? m.axis : 'z';
    rec.group.rotation.set(
      swAxis === 'x' ? rx + s : rx,
      swAxis === 'y' ? ry + s : ry,
      swAxis === 'z' ? rz + s : rz,
    );
  } else if (m.type === 'breathe') {
    const k = Math.max(0.1, 1 + Math.sin(t) * amp);
    rec.group.scale.set(sx * k, sy * k, sz * k);
  } else if (m.type === 'orbit') {
    rec.group.position.set(bx + Math.cos(t) * amp, by, bz + Math.sin(t) * amp);
  }
}

// 通用参数：任何物体都有，靠运行时覆盖实现，不需要模块配合。
// 部件 key：按遍历顺序编号＋名字，同一模型每次加载都一样；任何 kind 的网格都能单独调
export function partKeyOf(obj) { for (let o = obj; o; o = o.parent) if (o.userData?.partKey) return o.userData.partKey; return null; }

const sharedWeatherMatCache = new WeakMap();
// 派生材质（clone、天气增强）沿用源材质的同一份基准，与原先浅拷贝 userData 的语义一致
function inheritMatBase(from, to) {
  if (to && to !== from && !matBases.has(to) && matBases.has(from)) matBases.set(to, matBases.get(from));
  return to;
}

function captureMatBase(m) {
  if (!matBases.has(m)) {
    matBases.set(m, {
      color: m.color ? m.color.clone() : null,
      emissive: m.emissive ? m.emissive.clone() : null,
      emissiveIntensity: m.emissiveIntensity ?? 1,
      roughness: m.roughness,
      metalness: m.metalness,
      normalScale: m.normalScale ? m.normalScale.clone() : null,
      bumpScale: m.bumpScale,
      ...Object.fromEntries(pbrSlots.map((slot) => [slot, m[slot]])),
    });
  }
  return m;
}

function enhanceOneMat(m, allowShared) {
  if (!m) return m;
  if (m.userData?.managed) return captureMatBase(m);
  if (allowShared) {
    let cached = sharedWeatherMatCache.get(m);
    if (!cached) {
      cached = captureMatBase(inheritMatBase(m, enhanceMaterialWithWeather(m)));
      cached.userData.sharedMaterial = true;
      sharedWeatherMatCache.set(m, cached);
    }
    return cached;
  }
  const cloned = inheritMatBase(m, m.clone());
  return captureMatBase(inheritMatBase(cloned, enhanceMaterialWithWeather(cloned)));
}

function captureBase(root) {
  let index = 0;
  const allowShared = !!root.userData?.sharedGeometry;
  root.traverse((o) => {
    if (o.isMesh) {
      o.userData.partKey = `p${index++}_${(o.name || 'part').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32)}`;
      o.castShadow = !o.userData.noCastShadow && !o.userData.kitNoCastShadow;
      o.receiveShadow = true;
      o.material = Array.isArray(o.material)
        ? o.material.map((m) => enhanceOneMat(m, allowShared))
        : enhanceOneMat(o.material, allowShared);
    }
    if (o.isLight) o.userData.baseIntensity = o.intensity;
  });
}

function hasCustomOverrides(ov, po) {
  const tint = (ov.tint || '#ffffff').toLowerCase();
  const ptint = (po.tint || '#ffffff').toLowerCase();
  return tint !== '#ffffff'
    || ptint !== '#ffffff'
    || (ov.brightness ?? 1) !== 1
    || (po.brightness ?? 1) !== 1
    || (ov.roughnessMul ?? 1) !== 1
    || (po.roughnessMul ?? 1) !== 1
    || (ov.metalnessMul ?? 1) !== 1
    || (po.metalnessMul ?? 1) !== 1
    || !!ov.emit
    || !!po.emit;
}

function ensureOwnedMaterials(o) {
  const mats = Array.isArray(o.material) ? o.material : [o.material];
  if (!mats.some((m) => m?.userData?.sharedMaterial)) return mats;
  const cloned = mats.map((m) => {
    if (!m?.userData?.sharedMaterial) return m;
    const c = m.clone();
    c.userData = { ...m.userData, sharedMaterial: false };
    return captureMatBase(inheritMatBase(m, c));
  });
  o.material = Array.isArray(o.material) ? cloned : cloned[0];
  return cloned;
}

const tmp = new THREE.Color();
const partTint = new THREE.Color();
const emitTmp = new THREE.Color();
const pbrSlots = ['map', 'normalMap', 'aoMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'envMap'];
const bindings = new WeakMap();
const pendingMaps = new WeakMap();
const externalPbrBindings = new WeakMap();

function applyPbr(mesh, material, id, scale, getKit, onBake) {
  const old = bindings.get(material);
  if ((!id && !mesh.userData.kitProbe) || !getKit || !material.isMeshStandardMaterial) {
    if (!old) return null;
  }
  const kit = getKit?.() || old?.kit;
  const key = `${id}@${kit.pbr.size}:${scale}`;
  if (old?.key === key) return old;
  if (onBake && id && kit.pbr.recipeById(id) && !kit.pbr.isReady(id)) {
    if (pendingMaps.get(material) !== key) {
      pendingMaps.set(material,key);
      kit.pbr.preload(id).then(()=>{
        if(pendingMaps.get(material)===key){pendingMaps.delete(material);onBake();}
      },error=>{
        if(pendingMaps.get(material)===key)pendingMaps.delete(material);
        console.error(`PBR bake failed: ${id}`,error);
      });
    }
    return old;
  }
  pendingMaps.delete(material);
  const entry = id ? kit.pbr.acquire(id) : null;
  const maps = entry?.maps(scale / (mesh.geometry.userData.metreUV ? entry.recipe.metres : 1));
  const base = matBases.get(material);
  const next = {
    map: maps?.map, normalMap: maps?.normalMap, aoMap: maps?.orm, roughnessMap: maps?.orm, metalnessMap: maps?.orm,
  };
  old?.maps?.release(); old?.entry?.release(); old?.kit.envProbe.detach(material);
  for (const slot of pbrSlots) material[slot] = entry ? next[slot] ?? null : base[slot];
  if (entry && !mesh.geometry.attributes.uv) kit.forms.boxUV(mesh.geometry);
  if (entry || mesh.userData.kitProbe) kit.envProbe.attach(material);
  material.needsUpdate = true;
  const binding = { kit, entry, maps, key };
  bindings.set(material, binding);
  return binding;
}

function applyExternalPbrOverride(mesh, material, pbrMaps, pbrKey, getKit, onBake) {
  const prev = externalPbrBindings.get(material);
  if (!pbrMaps || typeof pbrMaps !== 'object') {
    if (!prev) return null;
    externalPbrBindings.delete(material);
    material.userData._extPbrToken = (material.userData._extPbrToken || 0) + 1;
    const clones = material.userData._extPbrClones;
    if (Array.isArray(clones)) {
      for (const tex of clones) { try { tex?.dispose?.(); } catch {} }
      material.userData._extPbrClones = [];
    }
    const base = matBases.get(material);
    if (base && !bindings.get(material)?.entry) {
      for (const slot of ['map', 'normalMap', 'roughnessMap', 'bumpMap']) {
        material[slot] = base[slot] ?? null;
      }
      if (base.normalScale && material.normalScale?.copy) material.normalScale.copy(base.normalScale);
      if (base.bumpScale !== undefined && 'bumpScale' in material) material.bumpScale = base.bumpScale;
      material.needsUpdate = true;
    }
    return null;
  }

  const key = `${pbrKey || ''}|${JSON.stringify(pbrMaps)}`;
  if (prev?.key === key) return prev;
  if (!mesh.geometry.attributes.uv && getKit) {
    try { getKit().forms.boxUV(mesh.geometry); } catch {}
  }
  const binding = { key, hasAlbedo: isSafeTexturePath(pbrMaps.map) };
  externalPbrBindings.set(material, binding);
  applyExternalPbr(material, pbrMaps, { THREE, onReady: onBake });
  return binding;
}

export function applyOverrides(root, ov, getKit, onBake) {
  // Also applies to inspector previews. Never revive the old point-light
  // socket or reapply the original glossy box multiplier to the asphalt.
  if (root.userData.paintOnly) { root.visible = false; return; }
  if (root.userData.coastDeck) ov = { ...ov, roughnessMul: 1 };
  tmp.set(ov.tint || '#ffffff');
  root.visible = ov.visible !== false;
  const parts = ov.parts || {};
  root.traverse((o) => {
    if (o.isMesh) {
      const po = parts[o.userData.partKey] || {};
      o.visible = po.visible !== false && (!o.userData.coastDeck || ov.visible !== false);
      const recipe = po.pbrRecipe ?? ov.pbrRecipe ?? o.userData.kitRecipe ?? '';
      const pbrMaps = po.pbrMaps ?? ov.pbrMaps ?? null;
      const custom = hasCustomOverrides(ov, po) || !!recipe || !!pbrMaps || !!o.userData.kitProbe;
      const mats = custom ? ensureOwnedMaterials(o) : (Array.isArray(o.material) ? o.material : [o.material]);
      if (!custom && mats.every((m) => m?.userData?.sharedMaterial)) return;

      partTint.copy(tmp).multiply(new THREE.Color(po.tint || '#ffffff'));
      const bright = (ov.brightness ?? 1) * (po.brightness ?? 1);
      const emitCfg = po.emit || ov.emit;
      for (const m of mats) {
        const b = materialBase(m);
        if (!b) continue;
        const requestedScale = Number(po.pbrScale ?? ov.pbrScale ?? 1);
        const scale = Number.isFinite(requestedScale) ? THREE.MathUtils.clamp(requestedScale, .1, 16) : 1;
        const pbr = applyPbr(o, m, recipe, scale, getKit, onBake);
        const extPbr = applyExternalPbrOverride(o, m, pbrMaps, pbr?.key, getKit, onBake);
        const fallback = pbr?.entry?.recipe;
        if (b.color) {
          if (pbr?.maps || extPbr?.hasAlbedo) m.color.set(0xffffff);
          else if (fallback) m.color.set(fallback.color);
          else m.color.copy(b.color);
          m.color.multiply(partTint).multiplyScalar(bright);
        }
        if (b.emissive) {
          if (root.userData.selfEmissive) m.userData.emitOverride = !!emitCfg;
          if (emitCfg && typeof emitCfg === 'object') {
            emitTmp.set(emitCfg.color || '#ffcf86');
            m.emissive.copy(emitTmp);
            m.emissiveIntensity = Number.isFinite(emitCfg.intensity) ? emitCfg.intensity : 1.8;
          } else {
            m.emissive.copy(b.emissive).multiply(partTint).multiplyScalar(bright);
            m.emissiveIntensity = b.emissiveIntensity ?? 1;
          }
        }
        if (b.roughness !== undefined) m.roughness = THREE.MathUtils.clamp((pbr?.maps ? 1 : fallback?.roughness ?? b.roughness) * (ov.roughnessMul ?? 1) * (po.roughnessMul ?? 1), 0, 1);
        if (b.metalness !== undefined) m.metalness = THREE.MathUtils.clamp((pbr?.maps ? 1 : fallback?.metalness ?? b.metalness) * (ov.metalnessMul ?? 1) * (po.metalnessMul ?? 1), 0, 1);
      }
    }
    if (o.isLight && o.userData.baseIntensity !== undefined) {
      o.intensity = o.userData.baseIntensity * (ov.brightness ?? 1);
      if (o.userData.baseColor === undefined) o.userData.baseColor = o.color.clone();
      o.color.copy(o.userData.baseColor).multiply(tmp);
    }
  });
}

function dispose(root) {
  const skipGeo = !!root.userData?.sharedGeometry;
  root.traverse((o) => {
    if (o.geometry && !skipGeo && !o.userData?.sharedGeometry) o.geometry.dispose();
    if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || m.userData?.sharedMaterial) continue;
      const binding = bindings.get(m);
      pendingMaps.delete(m);
      externalPbrBindings.delete(m);
      if (Array.isArray(m.userData?._extPbrClones)) {
        for (const tex of m.userData._extPbrClones) { try { tex?.dispose?.(); } catch {} }
        m.userData._extPbrClones = [];
      }
      binding?.maps?.release(); binding?.entry?.release(); binding?.kit.envProbe.detach(m);
      m.dispose();
    }
  });
}

// 环境：灯光、雾、TSL 天穹 + PMREM IBL、GPU TSL 降水、全局天气 uniform（全部运行时生成，遵循三档画质配置）。
export class Environment {
  constructor(scene, renderer, { onLookChange, onApply } = {}) {
    this.scene = scene;
    this.renderer = renderer;
    this.onLookChange = onLookChange || null;
    this.onApply = onApply || null;
    this.qualityPreset = null;
    this.lastEnv = {};
    this.lastAtmo = null;

    this.hemi = new THREE.HemisphereLight('#ffffff', '#444444', 0.55);
    this.sun = new THREE.DirectionalLight('#ffffff', 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1536, 1536);
    const c = this.sun.shadow.camera;
    c.left = -35; c.right = 35; c.top = 35; c.bottom = -35; c.near = 0.5; c.far = 160;
    this.sun.shadow.bias = -0.000065;
    this.sun.shadow.normalBias = 0.012;
    scene.add(this.hemi, this.sun, this.sun.target);
    scene.fog = new THREE.Fog('#9fb4c8', 30, 120);

    // 24h Rayleigh/Mie TSL 天穹 + 缓存 PMREM IBL
    this.sky = createSkySystem(scene, renderer);
    // 零 CPU 循环 GPU TSL 降水系统（替代旧 5,000 次 JS Matrix4 循环）
    this.precipSystem = createPrecipitationSystem(scene);
  }

  applyQuality(preset) {
    this.qualityPreset = preset;
    this.sky.setQuality(preset);
    this.precipSystem.setDensityScale(preset?.densityScale ?? 1.0);
    if (this.lastAtmo) syncWeatherUniforms(this.lastAtmo, preset);
  }

  // 阴影跟随焦点与视距：单阴影图档位自动缩放阴影框；CSM 档位保持太阳方向精准对齐
  follow(p, camDist = 30) {
    if (!this.sunDir) return;
    const hasCsm = !!this.sun.shadow.shadowNode;
    if (!hasCsm) {
      const span = THREE.MathUtils.clamp(camDist * 0.6, 18, 95);
      const c = this.sun.shadow.camera;
      if (Math.abs(c.right - span) > 2) {
        c.left = -span; c.right = span; c.top = span; c.bottom = -span;
        c.far = Math.max(140, span * 4.5);
        c.updateProjectionMatrix();
      }
      this.sun.target.position.copy(p);
      this.sun.position.copy(p).addScaledVector(this.sunDir, Math.max(45, span * 1.8));
    } else {
      this.sun.target.position.copy(p);
      this.sun.position.copy(p).addScaledVector(this.sunDir, 120);
    }
  }

  // 天穹跟镜头，雾随视距放宽，降水遮挡随局部建筑或所在网格更新。
  tick(dt, cam, target) {
    if (!cam) return;
    tickWeatherUniforms(dt);
    if (target && this.fogBase) {
      const d = cam.distanceTo(target);
      this.scene.fog.near = Math.max(this.fogBase.near, d * 0.5);
      this.scene.fog.far = Math.max(this.fogBase.far, d * 1.8);
    }
    this.sky.tick(dt, cam);
    this.precipSystem.update(cam);
  }

  apply(env = {}) {
    this.lastEnv = env;
    const atmo = computeAtmosphere(env);
    this.lastAtmo = atmo;

    this.scene.background = atmo.horizon.clone();
    this.hemi.color.copy(atmo.hemiSky);
    this.hemi.groundColor.copy(atmo.ground);
    this.hemi.intensity = atmo.ambient - 0.68 * atmo.skyKey;
    this.sun.color.copy(atmo.keyColor);
    this.sun.intensity = atmo.sunIntensity + 1.30 * atmo.skyKey;
    this.sun.shadow.radius = 1 + 3.5 * atmo.skyKey;
    for (const layer of this.sun.shadow.shadowNode?.lights || []) {
      layer.shadow.radius = this.sun.shadow.radius;
    }
    this.sunDir = atmo.keyDir;
    this.follow(this.sun.target.position.clone());

    this.scene.fog.color.copy(atmo.fogColor);
    this.scene.fog.near = atmo.fogNear;
    this.scene.fog.far = atmo.fogFar;
    this.fogBase = { near: atmo.fogNear, far: atmo.fogFar };
    this.renderer.toneMappingExposure = atmo.exposure;

    syncWeatherUniforms(atmo, this.qualityPreset);
    this.sky.update(atmo, this.qualityPreset);
    this.precipSystem.setWeather(atmo.weather, atmo);
    if (this.onLookChange) this.onLookChange(env.look);
    if (this.onApply) this.onApply(atmo);
  }
}
