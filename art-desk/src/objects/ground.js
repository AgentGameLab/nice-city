// 地面：一块可调大小与颜色的平地。
export const PARAMS = [
  { key: 'size', label: '边长（米）', type: 'number', min: 4, max: 200, step: 1, default: 40 },
  { key: 'color', label: '颜色', type: 'color', default: '#6f7468' },
  { key: 'roughness', label: '粗糙度', type: 'number', min: 0, max: 1, step: 0.01, default: 0.92 },
];

export function build(p, { THREE }) {
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(p.size, p.size),
    new THREE.MeshStandardMaterial({ color: p.color, roughness: p.roughness, metalness: 0 }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.userData.surface = true; // 可承托：点它给出落点
  return mesh;
}
