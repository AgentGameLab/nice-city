// 台座：许愿长出来的东西都摆在它上面（圆形微缩展台，顶面是落点）。
export const PARAMS = [
  { key: 'radius', label: '半径（米）', type: 'number', min: 1, max: 12, step: 0.1, default: 4.5 },
  { key: 'height', label: '台高（米）', type: 'number', min: 0.05, max: 2, step: 0.01, default: 0.35 },
  { key: 'top', label: '台面色', type: 'color', default: '#d9cfbf' },
  { key: 'side', label: '台身色', type: 'color', default: '#3b3631' },
  { key: 'rim', label: '包边色', type: 'color', default: '#b08d57' },
];

export function build(p, { THREE }) {
  const root = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.CylinderGeometry(p.radius, p.radius * 1.04, p.height, 96),
    new THREE.MeshStandardMaterial({ color: p.side, roughness: 0.75 }),
  );
  body.position.y = p.height / 2;
  const top = new THREE.Mesh(
    new THREE.CircleGeometry(p.radius * 0.985, 96),
    new THREE.MeshStandardMaterial({ color: p.top, roughness: 0.9 }),
  );
  top.rotation.x = -Math.PI / 2;
  top.position.y = p.height + 0.002;
  top.userData.surface = true;
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(p.radius * 0.99, 0.025, 8, 128),
    new THREE.MeshStandardMaterial({ color: p.rim, roughness: 0.35, metalness: 0.6 }),
  );
  rim.rotation.x = Math.PI / 2;
  rim.position.y = p.height;
  root.add(body, top, rim);
  return root;
}
