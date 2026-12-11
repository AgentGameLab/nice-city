// 零件：按目录 id 加载 art-desk/assets 下的 glTF/GLB（共用 gltf-loader，支持蒙皮克隆、骨骼动画与底面居中）。
import { loadCatalogMap, resetCatalogCache, buildGltfNode } from './gltf-loader.js';

export const PARAMS = [
  { key: 'asset', label: '零件', type: 'text', default: 'kaykit-furniture/table_round_A' },
  { key: 'animate', label: '播放动画', type: 'bool', default: true },
  { key: 'speed', label: '动画速度', type: 'number', min: 0, max: 3, step: 0.05, default: 1 },
];

export const resetCatalog = resetCatalogCache;

export async function build(p, { THREE }) {
  const item = (await loadCatalogMap()).get(p.asset);
  // 目录里没有：按 id 猜路径（pack/name → assets/pack/name.gltf），仍然只允许 assets 下
  const src = item?.src || `art-desk/assets/${p.asset}.gltf`;
  const credit = item && item.license && !/^CC0\b/i.test(item.license)
    ? `${item.id} · ${item.author} · ${item.license}`
    : '';
  return buildGltfNode({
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
}
