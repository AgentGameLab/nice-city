// 方块：最基础的可摆件，也当「搭」的灰盒占位。
export const PARAMS = [
  { key: 'size', label: '尺寸（宽 高 深，米）', type: 'vec3', min: 0.02, max: 20, step: 0.01, default: [1, 1, 1] },
  { key: 'color', label: '颜色', type: 'color', default: '#b9b2a6' },
  { key: 'roughness', label: '粗糙度', type: 'number', min: 0, max: 1, step: 0.01, default: 0.7 },
  { key: 'metalness', label: '金属度', type: 'number', min: 0, max: 1, step: 0.01, default: 0 },
  { key: 'finish', label: '饰面', type: 'select', default: 'plain', options: [
    ['plain', '素面'], ['windows', '玻璃窗墙'], ['tile', '釉面砖'], ['plank', '拼缝木板'],
  ] },
];

export function build(p, { THREE }) {
  if (p.haven) return import('../haven/components.js').then(({ buildHaven }) => buildHaven(THREE, p));
  if (p.pack) return import('../render/assembly.js').then(({ buildAssembly }) => buildAssembly(p, THREE));
  if (p.finish === 'windows' || p.finish === 'tile' || p.finish === 'plank') {
    return import('../render/street-materials.js').then(({ windowMaterial, panelMaterial }) =>
      boxMesh(p, THREE, p.finish === 'windows' ? windowMaterial(p) : panelMaterial(p)));
  }
  return boxMesh(p, THREE, new THREE.MeshStandardMaterial({ color: p.color, roughness: p.roughness, metalness: p.metalness }));
}

function boxMesh(p, THREE, material) {
  const [w, h, d] = p.size;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.y = h / 2; // 原点在底面中心，放下即贴地
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.surface = true;
  return mesh;
}
