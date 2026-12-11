// 环境特效生成器：零 CPU 循环 GPU TSL 实例化粒子（篝火火星、炊烟、萤火虫、樱花瓣、泡泡、热气）。
// 严格遵循 CONTRACT.md §10 & §11，支持 O(1) densityScale 画质档位缩放，兼容 WebGPU 与 WebGL2。
import * as THREE_WGPU from 'three/webgpu';
import {
  Fn, uniform, float, vec3,
  positionLocal, attribute, uv,
  fract, sin, cos, length, smoothstep, clamp, mix,
} from 'three/tsl';
import { FX_PARAMS as PARAMS, fxShape as shape, fxExpand as expand } from './generators-core.js';
import { WEATHER_UNIFORMS } from '../render/weather-uniforms.js';

export { PARAMS, shape, expand };

function buildCrossedSpriteGeo(THREE, sz) {
  const h = sz * 0.5;
  const pos = new Float32Array([
    -h, -h, 0,   h, -h, 0,   h, h, 0,    -h, -h, 0,   h, h, 0,   -h, h, 0,
    0, -h, -h,   0, -h, h,   0, h, h,     0, -h, -h,   0, h, h,   0, h, -h,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1,   0, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1,   0, 0, 1, 1, 0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

export function build(params, { THREE, quality } = {}) {
  const data = expand(params, params.seed, { densityScale: 1.0 });
  const densityScale = quality?.densityScale ?? 1.0;
  const cfg = data.cfg;
  const root = new THREE.Group();
  root.name = `fx-${data.preset}`;

  const geo = buildCrossedSpriteGeo(THREE, cfg.size);
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(data.seeds, 4));

  const uRadius = uniform(data.radius);
  const uHeight = uniform(data.height);
  const uRise = uniform(cfg.riseSpeed);
  const uSway = uniform(cfg.sway);
  const uColor = uniform(new THREE.Color(data.color));
  const uHdr = uniform(cfg.hdr * data.intensity);
  const uBaseOpacity = uniform(cfg.opacity);
  const isFloatMode = cfg.mode === 'float';
  const isFireflies = data.preset === 'fireflies';
  const isSmokeLike = data.preset === 'smoke' || data.preset === 'steam';

  const mat = new THREE_WGPU.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE_WGPU.DoubleSide,
    blending: (data.preset === 'campfire' || isFireflies) ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  mat.userData.managed = true;

  mat.positionNode = Fn(() => {
    const seed = attribute('aSeed', 'vec4');
    const t = WEATHER_UNIFORMS.uTime;
    const wind = WEATHER_UNIFORMS.uWindDir.mul(WEATHER_UNIFORMS.uWindStrength);

    let px, py, pz, scaleMod;
    if (isFloatMode) {
      // Gentle 3D wandering orbit inside volume (fireflies)
      const ph = seed.w;
      px = seed.x.mul(uRadius).add(sin(t.mul(0.85).add(ph)).mul(uSway));
      py = seed.y.mul(uHeight).add(cos(t.mul(1.15).add(ph.mul(1.3))).mul(0.35)).add(0.25);
      pz = seed.z.mul(uRadius).add(cos(t.mul(0.72).add(ph.mul(1.7))).mul(uSway));
      scaleMod = float(0.65).add(sin(t.mul(3.2).add(ph.mul(2.1))).mul(0.35));
    } else {
      // Continuous looping rise/fall lifecycle [0..1] in GPU vertex stage (0 CPU loops!)
      const speedNorm = uRise.div(uHeight);
      const life = fract(seed.y.add(t.mul(speedNorm)));
      const swayX = sin(t.mul(1.6).add(seed.w)).mul(uSway).mul(life);
      const swayZ = cos(t.mul(1.3).add(seed.w.mul(1.4))).mul(uSway).mul(life);
      const spread = isSmokeLike ? float(0.45).add(life.mul(1.15)) : float(1.0);
      px = seed.x.mul(uRadius).mul(spread).add(swayX).add(wind.x.mul(life).mul(1.2));
      py = life.mul(uHeight);
      pz = seed.z.mul(uRadius).mul(spread).add(swayZ).add(wind.y.mul(life).mul(1.2));
      scaleMod = isSmokeLike ? float(0.55).add(life.mul(1.35)) : float(1.0).sub(life.mul(0.35));
    }
    return vec3(px, py, pz).add(positionLocal.mul(scaleMod));
  })();

  mat.colorNode = Fn(() => {
    const nightBoost = isFireflies ? mix(float(0.65), float(1.55), WEATHER_UNIFORMS.uNightFactor) : float(1.0);
    return uColor.mul(uHdr).mul(nightBoost);
  })();

  mat.opacityNode = Fn(() => {
    const d = length(uv().sub(0.5));
    const radial = float(1.0).sub(smoothstep(0.12, 0.48, d));
    if (isFloatMode) {
      const seed = attribute('aSeed', 'vec4');
      const pulse = float(0.45).add(sin(WEATHER_UNIFORMS.uTime.mul(2.8).add(seed.w.mul(2.0))).mul(0.45).add(0.10));
      return clamp(radial.mul(uBaseOpacity).mul(pulse), 0.0, 1.0);
    }
    const seed = attribute('aSeed', 'vec4');
    const life = fract(seed.y.add(WEATHER_UNIFORMS.uTime.mul(uRise.div(uHeight))));
    const fadeIn = smoothstep(0.0, 0.16, life);
    const fadeOut = smoothstep(1.0, 0.72, life);
    return clamp(radial.mul(uBaseOpacity).mul(fadeIn).mul(fadeOut), 0.0, 1.0);
  })();

  const mesh = new THREE.InstancedMesh(geo, mat, data.maxCount);
  mesh.count = Math.max(6, Math.round(data.maxCount * densityScale));
  mesh.userData.maxCount = data.maxCount;
  mesh.userData.noCastShadow = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  root.add(mesh);

  if (cfg.emitsLight) {
    root.userData.lightSocket = {
      offset: [0, 0.45, 0],
      color: data.color,
      intensity: 18 * data.intensity,
      distance: Math.max(8, data.radius * 3.5),
      autoNight: false,
    };
  }
  root.userData.fxMesh = mesh;
  return root;
}

export function update(root, _params, { quality } = {}) {
  const mesh = root?.userData?.fxMesh;
  if (!mesh || !mesh.userData.maxCount) return false;
  const densityScale = quality?.densityScale ?? 1.0;
  mesh.count = Math.max(6, Math.round(mesh.userData.maxCount * densityScale));
  return true;
}
