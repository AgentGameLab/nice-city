// 灯：一盏点光源，带一个可点中的灯泡。
export const PARAMS = [
  { key: 'color', label: '光色', type: 'color', default: '#ffd6a0' },
  { key: 'intensity', label: '亮度', type: 'number', min: 0, max: 80, step: 0.5, default: 20 },
  { key: 'distance', label: '照射距离（米）', type: 'number', min: 1, max: 60, step: 0.5, default: 12 },
  { key: 'height', label: '灯高（米）', type: 'number', min: 0.2, max: 6, step: 0.05, default: 2.2 },
];

export function build(p, { THREE }) {
  const g = new THREE.Group();
  const light = new THREE.PointLight(p.color, p.intensity, p.distance, 2);
  light.position.y = p.height;
  // Shadow assignment is owned by src/render/light-pool.js per CONTRACT.md §11 tier budgets
  light.castShadow = false;
  light.userData.wantsShadow = true;
  light.shadow.mapSize.set(512, 512);
  light.shadow.bias = -0.002;
  const bulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 24, 16),
    new THREE.MeshStandardMaterial({ color: '#fff8ee', emissive: p.color, emissiveIntensity: 2.5, roughness: 0.4 }),
  );
  bulb.position.y = p.height;
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.025, 0.04, p.height, 12),
    new THREE.MeshStandardMaterial({ color: '#2c2a27', roughness: 0.6, metalness: 0.5 }),
  );
  pole.position.y = p.height / 2;
  pole.castShadow = true;
  g.add(light, bulb, pole);
  return g;
}
