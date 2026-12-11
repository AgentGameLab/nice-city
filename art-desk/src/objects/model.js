// 模型件：加载 art-desk/assets/ 下的 glTF/GLB（共用 gltf-loader，支持 Draco、蒙皮动画与 .credit.txt 署名）。
import { buildGltfNode, loadCreditText } from './gltf-loader.js';

export const PARAMS = [
  { key: 'src', label: '模型文件', type: 'text', default: 'art-desk/assets/showcase/littlest-tokyo.glb' },
  { key: 'animate', label: '播放动画', type: 'bool', default: true },
  { key: 'speed', label: '动画速度', type: 'number', min: 0, max: 3, step: 0.05, default: 1 },
];

export async function build(p, { THREE }) {
  const credit = await loadCreditText(p.src);
  return buildGltfNode({
    THREE,
    src: p.src,
    alignBottomCenter: false,
    animate: p.animate !== false,
    speed: p.speed ?? 1,
    clip: p.clip || null,
    credit,
  });
}
