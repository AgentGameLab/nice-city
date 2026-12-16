// Shared glTF/GLB loader for BOTH `asset` and `model` kinds (Slice M4).
// Unifies caching, Draco decoding, SkeletonUtils.clone (rigged characters + Littlest Tokyo),
// AnimationMixer playback, sharedGeometry dispose protection, and credit/lightSocket metadata.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { mergeStaticGroupByMaterial } from '../kit/modeling/merge-by-material.js';

const draco = new DRACOLoader().setDecoderPath(
  new URL('../../vendor/three/addons/libs/draco/gltf/', import.meta.url).href,
);
const loader = new GLTFLoader().setDRACOLoader(draco).register(sharedTexturePlugin);
const gltfCache = new Map(); // src -> Promise<gltf>
const textureCache = new Map(); // 规范化贴图 URL + 采样参数 + 色彩空间 -> Promise<Texture|null>
const creditCache = new Map(); // src -> Promise<string>
let catalogPromise = null;

// 多个 glTF 引用同一张外部贴图时（KayKit 一整套模型共用一张图集），GLTFLoader 的每个解析器
// 各自请求、解码并新建一个 Texture，GPU 上也各传一份。这里跨文件共享同一个 Texture。
// 键＝规范化 URL＋采样参数＋本文件里该贴图的色彩空间（assignTexture 会把 colorSpace 写在
// Texture 上，颜色用途与数据用途不能共用一个对象）。glTF 贴图不会被释放：gltfCache 常驻，
// runtime 删节点只 dispose 克隆出来的材质，Material.dispose 不会连带贴图，所以共享是安全的。
const SRGB_TEXTURE_SLOTS = new Set(['baseColorTexture', 'emissiveTexture', 'sheenColorTexture', 'specularColorTexture']);

function textureColorSpaces(json) {
  const uses = new Map(); // textureIndex -> Set<'srgb'|'linear'>
  const walk = (obj, key) => {
    if (Number.isInteger(obj.index) && /Texture$/.test(key || '')) {
      if (!uses.has(obj.index)) uses.set(obj.index, new Set());
      uses.get(obj.index).add(SRGB_TEXTURE_SLOTS.has(key) ? 'srgb' : 'linear');
    }
    for (const [k, v] of Object.entries(obj)) if (v && typeof v === 'object') walk(v, k);
  };
  for (const material of json.materials || []) walk(material, null);
  return uses;
}

function sharedTexturePlugin(parser) {
  let colorSpaces = null;
  return {
    name: 'NC_shared_external_texture',
    loadTexture(textureIndex) {
      const json = parser.json;
      const textureDef = json.textures?.[textureIndex];
      const sourceDef = json.images?.[textureDef?.source];
      // 只接管普通外部图片；内嵌图片和带扩展（basisu、webp 等）的贴图走 GLTFLoader 原路径
      if (!sourceDef?.uri || /^(data|blob):/i.test(sourceDef.uri)) return null;
      if (textureDef.extensions && Object.keys(textureDef.extensions).length) return null;
      colorSpaces ??= textureColorSpaces(json);
      const spaces = colorSpaces.get(textureIndex);
      if (spaces?.size !== 1) return null; // 本文件里既作颜色又作数据：保持原行为
      const url = new URL(sourceDef.uri, new URL(parser.options.path || './', location.href)).href;
      const sampler = json.samplers?.[textureDef.sampler] || {};
      const key = [url, sampler.magFilter, sampler.minFilter, sampler.wrapS, sampler.wrapT, ...spaces].join('|');
      let promise = textureCache.get(key);
      if (!promise) {
        const handler = parser.options.manager.getHandler(sourceDef.uri);
        promise = parser.loadTextureImage(textureIndex, textureDef.source, handler || parser.textureLoader).then((texture) => {
          if (!texture) textureCache.delete(key); // 加载失败不缓存，下一个文件照常重试
          return texture;
        });
        textureCache.set(key, promise);
      }
      return promise;
    },
  };
}

export function assertSafeAssetPath(src) {
  if (
    typeof src !== 'string'
    || !src.startsWith('art-desk/assets/')
    || src.includes('\\')
    || src.includes('..')
    || src.includes('teardown-vault')
    || !/\.(glb|gltf)$/i.test(src)
  ) {
    throw new Error(`资产路径无效（必须在 art-desk/assets/ 下且为 glb/gltf）：${src}`);
  }
}

export async function loadCatalogMap() {
  catalogPromise ??= fetch('/art-desk/assets/catalog.json')
    .then((r) => (r.ok ? r.json() : { items: [] }))
    .then((c) => new Map((c.items || []).map((i) => [i.id, i])), () => new Map());
  return catalogPromise;
}

export function resetCatalogCache() {
  catalogPromise = null;
}

export async function loadGltfCached(src) {
  assertSafeAssetPath(src);
  if (!gltfCache.has(src)) {
    gltfCache.set(
      src,
      loader.loadAsync(`/${src}`).catch((err) => {
        gltfCache.delete(src);
        throw err;
      }),
    );
  }
  return gltfCache.get(src);
}

export async function loadCreditText(src) {
  if (!creditCache.has(src)) {
    const url = `/${src.replace(/\.(glb|gltf)$/i, '.credit.txt')}`;
    creditCache.set(
      src,
      fetch(url).then((r) => (r.ok ? r.text() : ''), () => '').then((t) => t.trim()),
    );
  }
  return creditCache.get(src);
}

export async function buildGltfNode({
  THREE,
  src,
  alignBottomCenter = false,
  animate = true,
  speed = 1,
  clip = null,
  credit = '',
  assetId = null,
  lightSocket = null,
}) {
  const gltf = await loadGltfCached(src);
  const model = cloneSkinned(gltf.scene);

  if (alignBottomCenter) {
    const box = new THREE.Box3().setFromObject(model);
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      model.position.set(-center.x, -box.min.y, -center.z);
    }
  }

  // 非骨骼、非动画静态 GLB 按材质自动合批（20 个 KayKit 家具与静态模型 Draw Call 直降 3x–5x）
  let hasSkinned = false;
  model.traverse((o) => { if (o.isSkinnedMesh) hasSkinned = true; });
  if (!hasSkinned && !gltf.animations?.length) {
    mergeStaticGroupByMaterial(THREE, model, { recursive: true });
  }

  const root = new THREE.Group();
  root.add(model);
  root.userData.sharedGeometry = hasSkinned || !!gltf.animations?.length;
  if (assetId) root.userData.assetId = assetId;
  if (lightSocket) root.userData.lightSocket = lightSocket;
  root.userData.credit = credit || '';

  if (gltf.animations?.length && animate !== false) {
    const mixer = new THREE.AnimationMixer(model);
    const clips = clip
      ? gltf.animations.filter((c, idx) => c.name === clip || String(idx) === String(clip))
      : gltf.animations;
    const toPlay = clips.length ? clips : [gltf.animations[0]];
    for (const c of toPlay) mixer.clipAction(c).play();
    const rate = Number.isFinite(speed) ? speed : 1;
    root.userData.mixer = mixer;
    root.userData.tick = (dt) => mixer.update(dt * rate);
  }
  return root;
}
