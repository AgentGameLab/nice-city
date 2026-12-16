// 零件：按目录 id 加载 art-desk/assets 下的 glTF/GLB（共用 gltf-loader，支持蒙皮克隆、骨骼动画与底面居中）。
import { loadCatalogMap, resetCatalogCache, buildGltfNode } from './gltf-loader.js';

export const PARAMS = [
  { key: 'asset', label: '零件', type: 'text', default: 'kaykit-furniture/table_round_A' },
  { key: 'animate', label: '播放动画', type: 'bool', default: true },
  { key: 'speed', label: '动画速度', type: 'number', min: 0, max: 3, step: 0.05, default: 1 },
];

export const resetCatalog = resetCatalogCache;

// The city streetlight is a single atlas mesh. Its diffuser has a separate
// UV island. Keep the pole, cap and arm unlit while the light pool fades
// the bulb with the sky. Only the immutable mask is shared across instances.
let diffuserMask;
function fitStreetlight(root, THREE) {
  if (!diffuserMask) {
    const pixels = new Uint8Array(32 * 32 * 4);
    for (let y = 8; y < 13; y++) pixels.fill(255, (y * 32 + 12) * 4, (y * 32 + 16) * 4);
    diffuserMask = new THREE.DataTexture(pixels, 32, 32);
    diffuserMask.needsUpdate = true;
  }
  root.traverse(mesh => {
    if (!mesh.isMesh || mesh.name !== 'streetlight' || !mesh.material?.map) return;
    mesh.material = mesh.material.clone();
    mesh.material.emissiveMap = diffuserMask;
    // Socket space is bottom-centred. Place the emitter just below the lens.
    root.userData.lightSocket = [-.094, .883, 0];
  });
}

export async function build(p, { THREE, quality }) {
  const item = (await loadCatalogMap()).get(p.asset);
  let hulls;
  if (item?.id.startsWith('kenney-nature/tree_palm')) {
    const { detailedPalm, palmHulls } = await import('../render/coastal-details.js');
    hulls = palmHulls(item);
    if (hulls && quality?.tier === 'high') {
      return detailedPalm(item, p.animate === false ? 0 : p.speed ?? 1);
    }
  }
  // 目录里没有：按 id 猜路径（pack/name → assets/pack/name.gltf），仍然只允许 assets 下
  const src = item?.src || `art-desk/assets/${p.asset}.gltf`;
  const credit = item && item.license && !/^CC0\b/i.test(item.license)
    ? `${item.id} · ${item.author} · ${item.license}`
    : '';
  const root = await buildGltfNode({
    THREE,
    src,
    alignBottomCenter: true,
    animate: p.animate !== false,
    speed: p.speed ?? 1,
    clip: p.clip || null,
    credit,
    assetId: p.asset,
    lightSocket: item?.lightSocket || null,
  });
  if (item?.id === 'kaykit-city/streetlight') fitStreetlight(root, THREE);
  if (hulls) root.userData.hulls = hulls;
  if (quality?.tier === 'high' && item?.cat === 'building') {
    const { dressCityBlock } = await import('../render/coastal-details.js');
    dressCityBlock(root, item);
  }
  return root;
}
