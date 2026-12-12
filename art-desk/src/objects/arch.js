// 建筑骨架生成器：木栈台、条纹遮阳棚、凉亭、林间木屋、集市摊位（CONTRACT.md §10）。
// 屋顶自动响应全局天气（湿地/积雪），窗格黄昏/夜间自动亮暖光并挂载 lightSocket。
import { ARCH_PARAMS as PARAMS, archShape as shape, archExpand as expand } from './generators-core.js';
import { WEATHER_UNIFORMS } from '../render/weather-uniforms.js';

export { PARAMS, shape, expand };

function buildPitchedRoofGeo(THREE, w, h, d) {
  // Clean extruded triangular gable prism centered at origin
  const hw = w / 2, hh = h / 2, hd = d / 2;
  const s = new THREE.Shape();
  s.moveTo(-hw, -hh);
  s.lineTo(hw, -hh);
  s.lineTo(0, hh);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false });
  geo.translate(0, 0, -hd);
  geo.computeVertexNormals();
  return geo;
}

export function build(params, { THREE } = {}) {
  const data = expand(params, params.seed);
  const root = new THREE.Group();
  root.name = `arch-${data.preset}`;
  const nightWindowMats = [];

  // Keep the deck and counter separate for picking. Posts, walls and roof
  // stripes all share one draw, with colour and tilt stored per part.
  const frame = data.parts.filter(p => !p.surface && !p.nightAuto && p.role !== 'roof-pitched');
  if (frame.length) {
    const material = new THREE.MeshStandardMaterial({ roughness: 0.82 });
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, frame.length);
    const part = new THREE.Object3D();
    const color = new THREE.Color();
    frame.forEach(({ box, tiltX, color: tint }, i) => {
      part.position.fromArray(box);
      part.scale.fromArray(box, 3);
      part.rotation.x = tiltX || 0;
      part.updateMatrix();
      mesh.setMatrixAt(i, part.matrix);
      mesh.setColorAt(i, color.set(tint));
    });
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'arch-frame';
    root.add(mesh);
  }
  for (const part of data.parts) {
    if (frame.includes(part)) continue;
    const [x, y, z, w, h, d] = part.box;
    const geo = part.role === 'roof-pitched'
      ? buildPitchedRoofGeo(THREE, w, h, d)
      : new THREE.BoxGeometry(w, h, d);

    let mat;
    if (part.nightAuto) {
      mat = new THREE.MeshStandardMaterial({
        color: '#2b2c35',
        emissive: part.color,
        emissiveIntensity: 0.15,
        roughness: 0.25,
        metalness: 0.1,
      });
      mat.userData.noWeather = true;
      nightWindowMats.push(mat);
    } else {
      mat = new THREE.MeshStandardMaterial({
        color: part.color,
        roughness: part.role.startsWith('roof') ? 0.78 : 0.84,
        metalness: 0.0,
      });
    }

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    if (part.tiltX) mesh.rotation.x = part.tiltX;
    mesh.castShadow = !part.nightAuto;
    mesh.receiveShadow = true;
    if (part.surface) mesh.userData.surface = true;
    if (part.nightAuto) mesh.userData.nightAuto = true;
    mesh.name = part.role;
    root.add(mesh);
  }

  root.userData.selfEmissive = true;
  if (data.lightSockets.length) {
    root.userData.lightSocket = data.lightSockets[0];
  }
  if (nightWindowMats.length) {
    root.userData.tick = () => {
      const night = WEATHER_UNIFORMS.uNightFactor.value;
      const glow = 0.08 + Math.max(0, (night - 0.18) / 0.65) * 2.4;
      for (const m of nightWindowMats) m.emissiveIntensity = glow;
    };
  }
  return root;
}
