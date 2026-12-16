// Global reactive weather uniforms & TSL material weather injection (Slice M3).
// Shared across terrain, assets, models, boxes, plinths, and procedural generators.
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, float, vec2, vec3,
  materialColor, materialRoughness, normalWorld, positionWorld,
  smoothstep, mix, clamp, sin, cos,
} from 'three/tsl';

export const WEATHER_UNIFORMS = Object.freeze({
  uTime: uniform(0),
  uWetness: uniform(0),
  uSnowAmount: uniform(0),
  uWindStrength: uniform(0.22),
  uWindDir: uniform(new THREE.Vector2(0.75, 0.35)),
  uNightFactor: uniform(0),
  uWeatherDetail: uniform(2), // 0 = low, 1 = medium, 2 = high
});

export function computeWeatherTargets(atmo, qualityPreset) {
  const weather = atmo?.weather || 'clear';
  const wetness = weather === 'rain' ? 0.88 : (weather === 'fog' ? 0.22 : 0.0);
  const snowAmount = weather === 'snow' ? 0.86 : 0.0;
  const windStrength = {
    clear: 0.20,
    cloudy: 0.42,
    fog: 0.25,
    rain: 0.92,
    snow: 0.52,
  }[weather] ?? 0.22;
  const nightFactor = Math.min(1, Math.max(0, (atmo?.night ?? 0) + (atmo?.dusk ?? 0) * 0.55));
  const detail = qualityPreset?.tier === 'low' ? 0 : (qualityPreset?.tier === 'medium' ? 1 : 2);
  return { wetness, snowAmount, windStrength, nightFactor, detail };
}

export function syncWeatherUniforms(atmo, qualityPreset) {
  const t = computeWeatherTargets(atmo, qualityPreset);
  WEATHER_UNIFORMS.uWetness.value = t.wetness;
  WEATHER_UNIFORMS.uSnowAmount.value = t.snowAmount;
  WEATHER_UNIFORMS.uWindStrength.value = t.windStrength;
  WEATHER_UNIFORMS.uNightFactor.value = t.nightFactor;
  WEATHER_UNIFORMS.uWeatherDetail.value = t.detail;
  return t;
}

export function tickWeatherUniforms(dt) {
  WEATHER_UNIFORMS.uTime.value += dt;
}

const PBR_COPY_KEYS = [
  'name', 'color', 'map', 'normalMap', 'normalScale', 'bumpMap', 'bumpScale',
  'roughness', 'roughnessMap', 'metalness', 'metalnessMap',
  'emissive', 'emissiveMap', 'emissiveIntensity',
  'aoMap', 'aoMapIntensity', 'alphaMap', 'envMap', 'envMapIntensity',
  'transparent', 'opacity', 'alphaTest', 'side', 'vertexColors', 'flatShading',
  'depthWrite', 'depthTest', 'polygonOffset', 'polygonOffsetFactor', 'polygonOffsetUnits',
];

const textureSlots = PBR_COPY_KEYS.filter(k => k === 'map' || k.endsWith('Map'));

class WeatherMaterial extends THREE.MeshStandardNodeMaterial {
  // The renderer compares by identity. This graph only tints rgb without
  // discard or alpha, so an opaque depth-only shadow can keep its black node.
  static get opaqueShadowColorNode() { return weatherGraph.color; }

  customProgramCacheKey() {
    // r186's material key includes sampler state but omits UV channels and
    // can alias a packed ORM binding with three individual texture inputs.
    // Re-evaluate on overrides too. Share only identical texture bindings.
    let key = super.customProgramCacheKey();
    for (const slot of textureSlots) {
      const map = this[slot];
      if (map?.isTexture) key += '|' + slot + '=' + map.id + '/' + map.channel;
    }
    return key;
  }
}

// Upgrade a MeshStandardMaterial into a weather-reactive MeshStandardNodeMaterial while
// preserving all PBR textures/colors and 100% compatibility with applyOverrides().
export function enhanceMaterialWithWeather(mat) {
  if (!mat) return mat;
  if (mat.userData?.weatherEnhanced || mat.userData?.managed || mat.userData?.noWeather) return mat;
  if (!mat.isMeshStandardMaterial || mat.isNodeMaterial) return mat;
  if (mat.transparent && mat.opacity < 0.75) return mat; // keep glass/water untouched

  const nm = new WeatherMaterial();
  for (const k of PBR_COPY_KEYS) {
    const v = mat[k];
    if (v === undefined) continue;
    if (v && typeof v.clone === 'function' && !v.isTexture) nm[k] = v.clone();
    else nm[k] = v;
  }
  nm.userData = { ...(mat.userData || {}), weatherEnhanced: true };
  nm.colorNode = weatherGraph.color;
  nm.roughnessNode = weatherGraph.roughness;
  return nm;
}

// Fn calls have identity in Three's node builder cache. Build the expressions
// once. materialColor and materialRoughness still read the current draw's own
// maps, pigment and roughness. No material, texture or override is shared here.
const weatherGraph = createWeatherGraph();

function createWeatherGraph() {
  // Albedo: rain darkening on upward surfaces + crisp snow accumulation on upward normals (normalWorld.y > 0.55)
  const color = Fn(() => {
    const base = materialColor;
    const ny = normalWorld.y;
    const wp = positionWorld;

    const upWet = smoothstep(0.35, 0.78, ny).mul(WEATHER_UNIFORMS.uWetness);
    let rgb = base.rgb.mul(mix(float(1.0), float(0.74), upWet));

    // Organic world-space breakup so snow settles naturally on roofs, benches, tables, rocks
    const breakup = sin(wp.x.mul(1.7).add(wp.z.mul(1.3))).mul(cos(wp.z.mul(2.1).sub(wp.x.mul(0.9)))).mul(0.08);
    const snowMask = smoothstep(0.55, 0.80, ny.add(breakup)).mul(WEATHER_UNIFORMS.uSnowAmount);
    const snowCol = vec3(0.93, 0.96, 1.0);
    rgb = mix(rgb, snowCol, clamp(snowMask.mul(0.90), 0.0, 0.92));

    return rgb;
  })();

  // Roughness: rain-wet specular sheen (with subtle animated ripple glint on high tier) & snow roughness
  const roughness = Fn(() => {
    const baseR = materialRoughness;
    const ny = normalWorld.y;
    const wp = positionWorld;

    const upWet = smoothstep(0.40, 0.82, ny).mul(WEATHER_UNIFORMS.uWetness);
    // Cheap zero-texture rain ripple micro-modulation active only on high tier (uWeatherDetail > 1.5)
    const highMask = smoothstep(1.2, 1.8, WEATHER_UNIFORMS.uWeatherDetail);
    const ripple = sin(wp.x.mul(6.5).add(WEATHER_UNIFORMS.uTime.mul(7.0)))
      .mul(cos(wp.z.mul(6.5).sub(WEATHER_UNIFORMS.uTime.mul(6.2))))
      .mul(0.06).mul(highMask);
    const wetRough = clamp(float(0.16).add(ripple), 0.08, 0.32);

    // Preserve broad highlights on coarse surfaces. The same shower leaves
    // a much smoother film on glazed paint than on a rough stone block.
    const film = upWet.mul(float(1).sub(smoothstep(.44, .91, baseR).mul(.68)));
    let r = mix(baseR, wetRough, film);
    const snowMask = smoothstep(0.55, 0.80, ny).mul(WEATHER_UNIFORMS.uSnowAmount);
    r = mix(r, float(0.58), clamp(snowMask, 0.0, 1.0));
    return clamp(r, 0.06, 0.98);
  })();

  return { color, roughness };
}
