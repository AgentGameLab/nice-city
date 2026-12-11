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
const loader = new GLTFLoader().setDRACOLoader(draco);
const gltfCache = new Map(); // src -> Promise<gltf>
const creditCache = new Map(); // src -> Promise<string>
let catalogPromise = null;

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
