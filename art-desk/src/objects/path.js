// 路径生成器：贴地石板路、木栈道、篱笆、悬垂暖光小灯串（CONTRACT.md §10）。
import { PATH_PARAMS as PARAMS, pathShape as shape, pathExpand as expand } from './generators-core.js';
import { WEATHER_UNIFORMS } from '../render/weather-uniforms.js';

export { PARAMS, shape, expand };

export function build(params, { THREE, terrain } = {}) {
  const data = expand(params, params.seed, terrain || {});
  const root = new THREE.Group();
  root.name = `path-${data.style}`;

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  if (data.style === 'stone') {
    const n = data.samples.length;
    const geo = new THREE.CylinderGeometry(data.width * 0.44, data.width * 0.48, 0.08, 7);
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88, metalness: 0.0 });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const baseCol = new THREE.Color(data.color);
    const tint = new THREE.Color();
    data.samples.forEach((s, i) => {
      q.setFromAxisAngle(up, s.yaw + s.jitter * 3);
      sc.set(s.scaleVar, 1, 0.72 + (i % 3) * 0.14);
      m4.compose(v.set(s.x, s.y + 0.03, s.z), q, sc);
      mesh.setMatrixAt(i, m4);
      tint.copy(baseCol).offsetHSL(0, 0, ((i * 29) % 9 - 4) * 0.015);
      mesh.setColorAt(i, tint);
    });
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    mesh.userData.surface = true;
    mesh.userData.noCastShadow = true;
    root.add(mesh);
  } else if (data.style === 'wood') {
    const n = data.samples.length;
    const plankW = data.width;
    const plankD = Math.min(0.45, Math.max(0.22, (params.spacing ?? 0.9) * 0.75));
    const geo = new THREE.BoxGeometry(plankW, 0.07, plankD);
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82, metalness: 0.0 });
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    const baseCol = new THREE.Color(data.color === '#9b9387' ? '#8b623f' : data.color);
    const tint = new THREE.Color();
    data.samples.forEach((s, i) => {
      q.setFromAxisAngle(up, s.yaw + s.jitter * 0.4);
      m4.compose(v.set(s.x, s.y + 0.05, s.z), q, sc.set(1, 1, 1));
      mesh.setMatrixAt(i, m4);
      tint.copy(baseCol).offsetHSL(0, 0, ((i * 19) % 7 - 3) * 0.014);
      mesh.setColorAt(i, tint);
    });
    mesh.receiveShadow = true;
    mesh.userData.surface = true;
    root.add(mesh);
  } else if (data.style === 'fence') {
    const postH = Math.max(0.5, data.height);
    const woodColor = data.color === '#9b9387' ? '#7a5536' : data.color;
    const mat = new THREE.MeshStandardMaterial({ color: woodColor, roughness: 0.86, metalness: 0.0 });

    const postGeo = new THREE.CylinderGeometry(0.055, 0.068, postH, 8).translate(0, postH / 2, 0);
    const postMesh = new THREE.InstancedMesh(postGeo, mat, data.posts.length);
    data.posts.forEach((s, i) => {
      m4.compose(v.set(s.x, s.y - 0.05, s.z), q.setFromAxisAngle(up, s.yaw), sc.set(1, 1, 1));
      postMesh.setMatrixAt(i, m4);
    });
    postMesh.castShadow = postMesh.receiveShadow = true;
    root.add(postMesh);

    // Double horizontal timber rails connecting consecutive posts
    const railCount = Math.max(0, (data.posts.length - 1) * 2);
    if (railCount > 0) {
      const railGeo = new THREE.BoxGeometry(0.05, 0.075, 1.0);
      const railMesh = new THREE.InstancedMesh(railGeo, mat, railCount);
      const aVec = new THREE.Vector3(), bVec = new THREE.Vector3(), mid = new THREE.Vector3();
      let ri = 0;
      for (let i = 0; i < data.posts.length - 1; i++) {
        const a = data.posts[i], b = data.posts[i + 1];
        for (const frac of [0.38, 0.78]) {
          aVec.set(a.x, a.y + postH * frac, a.z);
          bVec.set(b.x, b.y + postH * frac, b.z);
          const len = aVec.distanceTo(bVec);
          mid.copy(aVec).add(bVec).multiplyScalar(0.5);
          m4.lookAt(aVec, bVec, up);
          q.setFromRotationMatrix(m4);
          m4.compose(mid, q, sc.set(1, 1, len));
          railMesh.setMatrixAt(ri++, m4);
        }
      }
      railMesh.castShadow = railMesh.receiveShadow = true;
      root.add(railMesh);
    }
  } else if (data.style === 'string_lights') {
    const postH = Math.max(2.2, data.height);
    const postMat = new THREE.MeshStandardMaterial({ color: '#3b322b', roughness: 0.72, metalness: 0.25 });
    const postGeo = new THREE.CylinderGeometry(0.04, 0.055, postH, 8).translate(0, postH / 2, 0);
    const postMesh = new THREE.InstancedMesh(postGeo, postMat, data.posts.length);
    data.posts.forEach((s, i) => {
      m4.compose(v.set(s.x, s.y - 0.05, s.z), q.identity(), sc.set(1, 1, 1));
      postMesh.setMatrixAt(i, m4);
    });
    postMesh.castShadow = true;
    root.add(postMesh);

    // Thin wire connecting posts through catenary curve
    if (data.bulbs.length) {
      const bulbMat = new THREE.MeshStandardMaterial({
        color: '#fff9ed',
        emissive: data.emit,
        emissiveIntensity: 2.2,
        roughness: 0.25,
      });
      bulbMat.userData.noWeather = true;
      const bulbMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.075, 10, 8), bulbMat, data.bulbs.length);
      data.bulbs.forEach((b, i) => {
        m4.compose(v.set(b.x, b.y, b.z), q.identity(), sc.set(1, 1, 1));
        bulbMesh.setMatrixAt(i, m4);
      });
      bulbMesh.userData.noCastShadow = true;
      bulbMesh.userData.nightAuto = true;
      root.add(bulbMesh);

      // Expose midpoint warm lightSocket so light-pool.js casts warm night pools automatically
      root.userData.selfEmissive = true;
      const midBulb = data.bulbs[Math.floor(data.bulbs.length / 2)];
      root.userData.lightSocket = {
        offset: [midBulb.x, midBulb.y - 0.15, midBulb.z],
        color: data.emit,
        intensity: 16,
        distance: 14,
        autoNight: true,
      };
      root.userData.tick = () => {
        const night = WEATHER_UNIFORMS.uNightFactor.value;
        bulbMat.emissiveIntensity = 0.65 + night * 3.0;
      };
    }

    // Catenary cable line
    const cablePts = [];
    for (let i = 0; i < data.posts.length - 1; i++) {
      const a = data.posts[i], b = data.posts[i + 1];
      for (let k = 0; k <= 8; k++) {
        const u = k / 8;
        const drop = 4 * u * (1 - u) * (params.sag ?? 0.45);
        cablePts.push(new THREE.Vector3(
          a.x + (b.x - a.x) * u,
          (a.y + (b.y - a.y) * u) + postH - drop,
          a.z + (b.z - a.z) * u,
        ));
      }
    }
    if (cablePts.length >= 2) {
      const lineGeo = new THREE.BufferGeometry().setFromPoints(cablePts);
      const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: '#22201e' }));
      root.add(line);
    }
  }

  return root;
}
