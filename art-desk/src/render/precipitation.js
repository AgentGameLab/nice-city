// Zero-CPU-loop GPU TSL instanced precipitation system (rain streaks & soft swaying snow).
// Replaces runtime.js's 5,000-iteration CPU Matrix4.compose loop completely!
// Scales cleanly across Low/Medium/High via O(1) densityScale count truncation; works on WebGPU & WebGL2.
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, float, vec2, vec3,
  positionLocal, attribute, uv,
  fract, sin, cos, length, smoothstep, clamp, mix,
} from 'three/tsl';
import { WEATHER_UNIFORMS } from './weather-uniforms.js';

const MAX_RAIN = 4000;
const MAX_SNOW = 3000;
const VOL_W = 64;
const VOL_H = 34;

function makeSeedAttr(count, seedBase) {
  const arr = new Float32Array(count * 4);
  let a = seedBase >>> 0;
  const rnd = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    arr[i * 4] = rnd();
    arr[i * 4 + 1] = rnd();
    arr[i * 4 + 2] = rnd();
    arr[i * 4 + 3] = rnd() * Math.PI * 2;
  }
  return new THREE.InstancedBufferAttribute(arr, 4);
}

// Crossed two-quad ribbon so streaks/flakes are visible from every azimuth without per-frame CPU billboarding
function buildCrossedQuad(w, h) {
  const hw = w / 2, hh = h / 2;
  const pos = new Float32Array([
    // Plane XY
    -hw, -hh, 0,   hw, -hh, 0,   hw, hh, 0,
    -hw, -hh, 0,   hw, hh, 0,   -hw, hh, 0,
    // Plane ZY
    0, -hh, -hw,   0, -hh, hw,   0, hh, hw,
    0, -hh, -hw,   0, hh, hw,    0, hh, -hw,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

export function createPrecipitationSystem(scene) {
  const uCameraPos = uniform(new THREE.Vector3());
  const uRainColor = uniform(new THREE.Color('#c8d9eb'));
  const uSnowColor = uniform(new THREE.Color('#f4f7fb'));

  let activeKind = 'none';
  let densityScale = 1.0;
  let rainMesh = null;
  let snowMesh = null;

  function buildRainMesh() {
    const geo = buildCrossedQuad(0.028, 0.85);
    geo.setAttribute('aSeed', makeSeedAttr(MAX_RAIN, 9187));

    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });

    mat.positionNode = Fn(() => {
      const seed = attribute('aSeed', 'vec4');
      const t = WEATHER_UNIFORMS.uTime;
      const wind = WEATHER_UNIFORMS.uWindDir.mul(WEATHER_UNIFORMS.uWindStrength);
      const speed = float(21.0).add(seed.w.mul(1.2));

      // Continuous wrap inside camera-centered 3D volume (ZERO CPU loops!)
      const rawX = seed.x.mul(VOL_W).add(wind.x.mul(t).mul(5.0)).sub(uCameraPos.x);
      const rawY = seed.y.mul(VOL_H).sub(t.mul(speed)).sub(uCameraPos.y);
      const rawZ = seed.z.mul(VOL_W).add(wind.y.mul(t).mul(5.0)).sub(uCameraPos.z);

      const cx = fract(rawX.div(VOL_W)).sub(0.5).mul(VOL_W).add(uCameraPos.x);
      const cy = fract(rawY.div(VOL_H)).sub(0.32).mul(VOL_H).add(uCameraPos.y);
      const cz = fract(rawZ.div(VOL_W)).sub(0.5).mul(VOL_W).add(uCameraPos.z);

      // Slant streak slightly along wind direction
      const local = positionLocal;
      const slantX = local.y.mul(wind.x.mul(-0.18));
      const slantZ = local.y.mul(wind.y.mul(-0.18));
      return vec3(cx.add(local.x).add(slantX), cy.add(local.y), cz.add(local.z).add(slantZ));
    })();

    mat.colorNode = uRainColor;
    mat.opacityNode = Fn(() => {
      const st = uv();
      // Soft tapered rain streak (no hard rectangular chopsticks!)
      const vFade = smoothstep(0.0, 0.25, st.y).mul(smoothstep(1.0, 0.55, st.y));
      const hFade = float(1.0).sub(smoothstep(0.0, 0.5, length(vec2(st.x.sub(0.5), float(0.0)))));
      const nightDim = mix(float(0.38), float(0.24), WEATHER_UNIFORMS.uNightFactor);
      return clamp(vFade.mul(hFade).mul(nightDim), 0.0, 0.55);
    })();

    const mesh = new THREE.InstancedMesh(geo, mat, MAX_RAIN);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    mesh.name = 'gpu-rain';
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  }

  function buildSnowMesh() {
    const geo = buildCrossedQuad(0.11, 0.11);
    geo.setAttribute('aSeed', makeSeedAttr(MAX_SNOW, 4271));

    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });

    mat.positionNode = Fn(() => {
      const seed = attribute('aSeed', 'vec4');
      const t = WEATHER_UNIFORMS.uTime;
      const wind = WEATHER_UNIFORMS.uWindDir.mul(WEATHER_UNIFORMS.uWindStrength);
      const fallSpeed = float(1.65).add(sin(seed.w).mul(0.35));

      const swayX = sin(t.mul(0.85).add(seed.w)).mul(1.35);
      const swayZ = cos(t.mul(0.68).add(seed.w.mul(1.7))).mul(1.35);

      const rawX = seed.x.mul(VOL_W).add(wind.x.mul(t).mul(1.4)).add(swayX).sub(uCameraPos.x);
      const rawY = seed.y.mul(VOL_H).sub(t.mul(fallSpeed)).sub(uCameraPos.y);
      const rawZ = seed.z.mul(VOL_W).add(wind.y.mul(t).mul(1.4)).add(swayZ).sub(uCameraPos.z);

      const cx = fract(rawX.div(VOL_W)).sub(0.5).mul(VOL_W).add(uCameraPos.x);
      const cy = fract(rawY.div(VOL_H)).sub(0.32).mul(VOL_H).add(uCameraPos.y);
      const cz = fract(rawZ.div(VOL_W)).sub(0.5).mul(VOL_W).add(uCameraPos.z);

      const flakeScale = float(0.65).add(fract(seed.w.mul(3.7)).mul(0.75));
      return vec3(cx, cy, cz).add(positionLocal.mul(flakeScale));
    })();

    mat.colorNode = uSnowColor;
    mat.opacityNode = Fn(() => {
      const d = length(uv().sub(0.5));
      const softCircle = float(1.0).sub(smoothstep(0.18, 0.48, d));
      const nightDim = mix(float(0.86), float(0.58), WEATHER_UNIFORMS.uNightFactor);
      return clamp(softCircle.mul(nightDim), 0.0, 0.92);
    })();

    const mesh = new THREE.InstancedMesh(geo, mat, MAX_SNOW);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    mesh.name = 'gpu-snow';
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  }

  function applyCounts() {
    if (rainMesh) rainMesh.count = Math.max(200, Math.round(MAX_RAIN * densityScale));
    if (snowMesh) snowMesh.count = Math.max(200, Math.round(MAX_SNOW * densityScale));
  }

  function setWeather(weather, atmo = null) {
    const next = (weather === 'rain' || weather === 'snow') ? weather : 'none';
    activeKind = next;

    if (next === 'rain' && !rainMesh) rainMesh = buildRainMesh();
    if (next === 'snow' && !snowMesh) snowMesh = buildSnowMesh();

    if (rainMesh) rainMesh.visible = next === 'rain';
    if (snowMesh) snowMesh.visible = next === 'snow';

    if (atmo) {
      const night = atmo.night ?? 0;
      uRainColor.value.set('#c4d6ea').lerp(new THREE.Color('#5a6d8a'), night * 0.7);
      uSnowColor.value.set('#f5f8fc').lerp(new THREE.Color('#7f94b8'), night * 0.65);
    }
    applyCounts();
  }

  function setDensityScale(scale) {
    densityScale = Math.min(1, Math.max(0.15, Number(scale) || 1.0));
    applyCounts();
  }

  // O(1) per frame — updates a single vec3 uniform; ZERO JS loops!
  function update(cameraPos) {
    if (cameraPos) uCameraPos.value.copy(cameraPos);
  }

  function getStats() {
    return {
      active: activeKind,
      count: activeKind === 'rain' ? (rainMesh?.count ?? 0) : (activeKind === 'snow' ? (snowMesh?.count ?? 0) : 0),
      cpuIterationsPerFrame: 0,
    };
  }

  function dispose() {
    for (const m of [rainMesh, snowMesh]) {
      if (!m) continue;
      scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    rainMesh = null;
    snowMesh = null;
  }

  return { setWeather, setDensityScale, update, getStats, dispose };
}
