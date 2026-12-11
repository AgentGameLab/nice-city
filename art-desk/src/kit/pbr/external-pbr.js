// 外部 PBR / Nano3 贴图通道（支持 Albedo / Normal / Roughness / Depth-Bump 无缝平铺与缓存池）。
// 仅允许加载 art-desk/assets/ 下的相对路径，失败时静默降级不抛错。

const ALLOWED_EXT = /\.(png|jpe?g|webp|ktx2|bmp|avif)$/i;
const textureCache = new Map(); // normalizedPath -> Promise<Texture | null>
const defaultLoaders = new WeakMap(); // THREE -> TextureLoader

export function isSafeTexturePath(src) {
  if (typeof src !== 'string') return false;
  const s = src.trim();
  if (!s.startsWith('art-desk/assets/')) return false;
  if (s.includes('\\') || s.includes('..') || s.includes('\0') || s.includes(':')) return false;
  if (s.toLowerCase().includes('teardown-vault')) return false;
  return ALLOWED_EXT.test(s);
}

function getLoader(THREE, customLoader) {
  if (customLoader) return customLoader;
  if (!THREE?.TextureLoader) return null;
  let loader = defaultLoaders.get(THREE);
  if (!loader) {
    loader = new THREE.TextureLoader();
    defaultLoaders.set(THREE, loader);
  }
  return loader;
}

function loadTextureCached(src, THREE, loader) {
  const key = src.trim();
  if (textureCache.has(key)) return textureCache.get(key);
  const url = `/${key}`;
  const promise = new Promise((resolve) => {
    try {
      if (typeof loader.loadAsync === 'function') {
        loader.loadAsync(url).then((tex) => resolve(tex || null), () => resolve(null));
      } else if (typeof loader.load === 'function') {
        loader.load(url, (tex) => resolve(tex || null), undefined, () => resolve(null));
      } else {
        resolve(null);
      }
    } catch {
      resolve(null);
    }
  });
  textureCache.set(key, promise);
  return promise;
}

function normalizeRepeat(repeat) {
  if (Array.isArray(repeat)) {
    const rx = Number(repeat[0]);
    const ry = Number(repeat[1] ?? repeat[0]);
    return [Number.isFinite(rx) && rx > 0 ? rx : 1, Number.isFinite(ry) && ry > 0 ? ry : 1];
  }
  const r = Number(repeat);
  if (Number.isFinite(r) && r > 0) return [r, r];
  return [1, 1];
}

function normalizeNormalScale(normalScale) {
  if (Array.isArray(normalScale)) {
    const sx = Number(normalScale[0]);
    const sy = Number(normalScale[1] ?? normalScale[0]);
    return [Number.isFinite(sx) ? sx : 1, Number.isFinite(sy) ? sy : 1];
  }
  const s = Number(normalScale);
  if (Number.isFinite(s)) return [s, s];
  return null;
}

function disposeClonedMaps(material) {
  const clones = material?.userData?._extPbrClones;
  if (Array.isArray(clones)) {
    for (const tex of clones) {
      try { tex?.dispose?.(); } catch {}
    }
    material.userData._extPbrClones = [];
  }
}

export function clearExternalPbrCache() {
  textureCache.clear();
}

/**
 * 将外部 PBR 贴图（含 Nano3 Dense Visual Perception 输出的 Normal/Depth-Bump）安全挂接到材质。
 * @param {object} material - THREE.MeshStandardMaterial / MeshPhysicalMaterial / NodeMaterial
 * @param {object} cfg - { map?, normalMap?, roughnessMap?, bumpMap?, repeat?: [rx, ry]|number, normalScale?: number|[sx, sy], bumpScale?: number }
 * @param {{ THREE?: object, loader?: object, onReady?: () => void }} opts
 * @returns {Promise<boolean>} 是否至少成功挂接了一张贴图
 */
export function applyExternalPbr(material, cfg, { THREE, loader, onReady } = {}) {
  if (!material || !cfg || typeof cfg !== 'object') return Promise.resolve(false);
  const texLoader = getLoader(THREE, loader);
  if (!texLoader) return Promise.resolve(false);

  const [rx, ry] = normalizeRepeat(cfg.repeat);
  const nScale = normalizeNormalScale(cfg.normalScale);
  const bumpScale = Number.isFinite(Number(cfg.bumpScale)) ? Number(cfg.bumpScale) : null;

  const slots = [
    { key: 'map', isSRGB: true },
    { key: 'normalMap', isSRGB: false },
    { key: 'roughnessMap', isSRGB: false },
    { key: 'bumpMap', isSRGB: false },
  ];

  material.userData ||= {};
  const token = (material.userData._extPbrToken || 0) + 1;
  material.userData._extPbrToken = token;

  const tasks = [];
  for (const { key, isSRGB } of slots) {
    const raw = cfg[key];
    if (!raw || !isSafeTexturePath(raw)) continue;
    tasks.push(
      loadTextureCached(raw, THREE, texLoader).then((baseTex) => ({ key, isSRGB, baseTex })),
    );
  }

  if (tasks.length === 0) return Promise.resolve(false);

  return Promise.all(tasks)
    .then((results) => {
      // 若材质在异步加载期间已被新的调用覆盖，则放弃本次过时结果
      if (material.userData._extPbrToken !== token) return false;
      disposeClonedMaps(material);
      const clones = [];
      let applied = false;

      for (const { key, isSRGB, baseTex } of results) {
        if (!baseTex) continue;
        const tex = typeof baseTex.clone === 'function' ? baseTex.clone() : baseTex;
        if (tex !== baseTex) clones.push(tex);
        if (THREE?.RepeatWrapping !== undefined) {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
        }
        if (tex.repeat?.set) tex.repeat.set(rx, ry);
        if (THREE) {
          tex.colorSpace = isSRGB
            ? (THREE.SRGBColorSpace ?? 'srgb')
            : (THREE.NoColorSpace ?? '');
        }
        tex.needsUpdate = true;
        material[key] = tex;
        applied = true;
      }

      if (nScale && material.normalScale?.set) {
        material.normalScale.set(nScale[0], nScale[1]);
      } else if (nScale && THREE?.Vector2) {
        material.normalScale = new THREE.Vector2(nScale[0], nScale[1]);
      }
      if (bumpScale !== null && 'bumpScale' in material) {
        material.bumpScale = bumpScale;
      }

      material.userData._extPbrClones = clones;
      if (applied) {
        material.needsUpdate = true;
        if (typeof onReady === 'function') {
          try { onReady(); } catch {}
        }
      }
      return applied;
    })
    .catch(() => false);
}
