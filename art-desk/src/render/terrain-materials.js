// Quality-tiered TSL Terrain & Water materials (CONTRACT.md §11).
// Supports live uniform updates (< 1 ms, geometry UUID unchanged) & clean Low/Medium/High shader variants.
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, float, vec2, vec3, texture,
  positionWorld, positionLocal, normalWorld, attribute, cameraPosition, cameraViewMatrix,
  smoothstep, mix, clamp, dot, pow, max, min, sin, exp, abs, fract, floor, fwidth, normalize, reflect,
} from 'three/tsl';
import { getProceduralTextureSet } from './textures.js';
import { WEATHER_UNIFORMS } from './weather-uniforms.js';

export const PAD_SURFACE_IDS = Object.freeze({
  auto: 0,
  lawn: 0,
  stone: 1,
  wood: 2,
  gravel: 3,
  sand: 4,
});

export function padSurfaceIdOf(surface) {
  if (typeof surface === 'number' && Number.isFinite(surface)) return surface;
  return PAD_SURFACE_IDS[String(surface || 'lawn').toLowerCase()] ?? 0;
}

export function createTerrainUniforms(p, seaY, H) {
  return {
    uGrass: uniform(new THREE.Color(p.grass)),
    uForest: uniform(new THREE.Color(p.forest)),
    uSand: uniform(new THREE.Color(p.sand)),
    uRock: uniform(new THREE.Color(p.rock)),
    uCanyon: uniform(new THREE.Color(p.canyonColor)),
    uSnow: uniform(new THREE.Color(p.snow)),
    uSnowY: uniform(p.snowLine * H),
    uSeaY: uniform(seaY),
    uTime: uniform(0),
  };
}

export function syncTerrainUniforms(u, p, seaY, H) {
  u.uGrass.value.set(p.grass);
  u.uForest.value.set(p.forest);
  u.uSand.value.set(p.sand);
  u.uRock.value.set(p.rock);
  u.uCanyon.value.set(p.canyonColor);
  u.uSnow.value.set(p.snow);
  u.uSnowY.value = p.snowLine * H;
  u.uSeaY.value = seaY;
}

// Compute procedural pad paving color (lawn / stone / wood / gravel / sand) in world XZ
function buildPadSurfaceNode(wp, padSurfaceId, nMacro, nMicro, u) {
  // 0: manicured lawn (subtle mowing bands + lush tuft micro-variation)
  const lawnBand = float(0.95).add(sin(wp.x.mul(0.85).add(wp.z.mul(0.35))).mul(0.035));
  const lawnCol = u.uGrass.mul(vec3(1.06, 1.10, 0.96)).mul(lawnBand).mul(float(0.92).add(nMicro.mul(0.16)));

  // 1: flagstone paving (warm limestone blocks with clean mortar lines)
  // Filter joints by their projected width before cross-fading subpixel
  // patterns. Using raw fract edges produces dotted lines when moving.
  const joints = (pos, shift, gap) => {
    const aa = max(fwidth(pos).mul(0.58), vec2(0.003));
    const edge = float(0.5).sub(abs(fract(pos.add(shift)).sub(0.5)));
    const face = smoothstep(gap.sub(aa), gap.add(aa), edge);
    const coverage = mix(face, vec2(1), smoothstep(vec2(0.065), vec2(0.25), aa));
    return coverage.x.mul(coverage.y);
  };
  const tileMask = joints(wp.xz.mul(0.85), vec2(0), vec2(0.019));
  const stoneBase = vec3(0.48, 0.37, 0.29).mul(float(0.80).add(nMicro.mul(0.34)));
  const stoneCol = mix(vec3(0.23, 0.18, 0.17), stoneBase, tileMask);

  // 2: warm cedar wood boardwalk planks
  const plank = wp.xz.mul(vec2(3.6, 0.28));
  const seam = joints(plank, vec2(0, sin(floor(plank.x).mul(2.38))), vec2(0.024, 0.003));
  const woodGrain = float(0.88).add(nMacro.mul(0.18)).add(sin(wp.z.mul(3.5).add(nMicro.mul(4.0))).mul(0.04));
  const woodCol = mix(vec3(0.15, 0.09, 0.07), vec3(0.425, 0.24, 0.155).mul(woodGrain), seam);

  // 3: crisp pea gravel
  const gravelCol = vec3(0.58, 0.56, 0.52).mul(float(0.76).add(nMicro.mul(0.46)));

  // 4: warm raked sand
  const sandCol = u.uSand.mul(float(0.92).add(nMicro.mul(0.16)));

  // Select surface cleanly by smoothstep ranges around 0, 1, 2, 3, 4
  let col = lawnCol;
  col = mix(col, stoneCol, smoothstep(0.5, 1.0, padSurfaceId).mul(float(1.0).sub(smoothstep(1.5, 2.0, padSurfaceId))));
  col = mix(col, woodCol, smoothstep(1.5, 2.0, padSurfaceId).mul(float(1.0).sub(smoothstep(2.5, 3.0, padSurfaceId))));
  col = mix(col, gravelCol, smoothstep(2.5, 3.0, padSurfaceId).mul(float(1.0).sub(smoothstep(3.5, 4.0, padSurfaceId))));
  col = mix(col, sandCol, smoothstep(3.5, 4.0, padSurfaceId));
  return col;
}

export function createTerrainMaterial(u, detailTier = 'high') {
  const detail = detailTier === 'low' || detailTier === 'medium' ? detailTier : 'high';
  const { noiseTex, normalTex } = getProceduralTextureSet(512);

  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.90,
    metalness: 0.0,
  });

  // Attach procedural normal map on medium & high tiers (world-tiled via UV)
  if (detail !== 'low') {
    const uvScale = detail === 'high' ? 48 : 32;
    const nMap = normalTex.clone();
    nMap.repeat.set(uvScale, uvScale);
    nMap.needsUpdate = true;
    mat.normalMap = nMap;
    // Only the tiled clone belongs to this material. The source remains shared.
    mat.addEventListener('dispose', () => nMap.dispose());
    mat.normalScale = new THREE.Vector2(detail === 'high' ? 0.65 : 0.45, detail === 'high' ? 0.65 : 0.45);
  }

  mat.colorNode = Fn(() => {
    const wp = positionWorld;
    const lp = positionLocal;
    const wn = normalize(normalWorld);
    const slope = clamp(float(1.0).sub(wn.y), 0.0, 1.0);

    // Compact typed vertex attributes: aBiome=(moist, wetland, desert, canyon), aPad=(padWeight, padSurfaceId, mountains, reserved)
    const aBiome = attribute('aBiome', 'vec4');
    const aPad = attribute('aPad', 'vec4');
    const moist = aBiome.x;
    const wetland = aBiome.y;
    const desert = aBiome.z;
    const canyon = aBiome.w;
    const padWeight = aPad.x;
    const padSurfaceId = aPad.y;
    const mountains = aPad.z;

    // Procedural LUT sampling scaled by quality tier
    const tMacro = texture(noiseTex, wp.xz.mul(0.015));
    const nMacro = tMacro.x; // soft FBM
    const nPatch = tMacro.w; // mossy/organic patch

    let nMicro = nMacro;
    let rockStrata = tMacro.z;
    if (detail === 'medium') {
      const tMicro = texture(noiseTex, wp.xz.mul(0.095));
      nMicro = tMicro.y;
      rockStrata = tMicro.z.mul(0.6).add(tMacro.z.mul(0.4));
    } else if (detail === 'high') {
      const tMicro = texture(noiseTex, wp.xz.mul(0.11));
      nMicro = tMicro.y;
      // Triplanar steep-cliff strata projection (eliminates UV stretching on steep walls!)
      const triW = pow(abs(wn), vec3(4.0, 4.0, 4.0));
      const triSum = max(triW.x.add(triW.y).add(triW.z), float(0.001));
      const tw = triW.div(triSum);
      const sx = texture(noiseTex, wp.zy.mul(0.042)).z;
      const sy = tMicro.z;
      const sz = texture(noiseTex, wp.xy.mul(0.042)).z;
      rockStrata = sx.mul(tw.x).add(sy.mul(tw.y)).add(sz.mul(tw.z));
    }

    // Per-pixel biome albedo blend (driven by live uniforms -> zero geometry rebuild on color change!)
    const cWet = mix(u.uForest, vec3(0.24, 0.30, 0.18), float(0.48));
    const cBeach = mix(u.uSand, vec3(0.76, 0.69, 0.54), float(0.32));

    let col = mix(u.uGrass, u.uForest, smoothstep(0.32, 0.76, moist));
    col = mix(col, cWet, clamp(wetland.mul(1.2), 0.0, 1.0));
    col = mix(col, u.uSand, clamp(desert.mul(1.35), 0.0, 1.0));
    col = mix(col, u.uCanyon, clamp(canyon.mul(1.25), 0.0, 1.0));

    // Micro organic tint breakup (kills Play-Doh flatness)
    const microTint = float(0.86).add(nMacro.mul(0.18)).add(nMicro.mul(0.10)).sub(nPatch.mul(0.06));
    col = col.mul(microTint);

    // Rock & cliff strata on slopes and alpine heights
    const rockMask = clamp(
      smoothstep(0.17, 0.40, slope).mul(0.92).add(mountains.mul(smoothstep(0.28, 0.72, lp.y.div(max(u.uSnowY, float(1.0))))).mul(0.38)),
      0.0,
      1.0,
    );
    const rockCol = u.uRock.mul(float(0.72).add(rockStrata.mul(0.46)).add(nMicro.mul(0.12)));
    col = mix(col, rockCol, rockMask);

    // Shoreline beach + darkened wet shoreline rim right above water level
    const heightAboveSea = lp.y.sub(u.uSeaY);
    const beachMask = float(1.0).sub(smoothstep(0.4, 3.2, heightAboveSea)).mul(float(1.0).sub(wetland));
    col = mix(col, cBeach.mul(float(0.90).add(nMicro.mul(0.18))), clamp(beachMask, 0.0, 1.0));
    const wetShore = float(1.0).sub(smoothstep(-0.2, 1.35, heightAboveSea));
    col = col.mul(mix(float(1.0), float(0.68), wetShore));

    // Feathered pad.surface paving (replaces bald sand circle!)
    const padCol = buildPadSurfaceNode(wp, padSurfaceId, nMacro, nMicro, u);
    // Paving belongs on the level deck. Expose the natural bank on steep
    // faces and let the tide wet and cover the lower courses.
    const deck = smoothstep(0.42, 0.94, wn.y).mul(smoothstep(-0.28, 0.30, heightAboveSea));
    const padEdge = smoothstep(0.06, 0.85, padWeight).mul(deck);
    col = mix(col, padCol, padEdge);

    // Razor-crisp per-pixel organic snowline + global weather snow cover (uSnowAmount)
    const snowNoise = nMacro.sub(0.5).mul(5.5).add(nMicro.sub(0.5).mul(2.0));
    const snowH = lp.y.add(snowNoise);
    const altSnow = smoothstep(u.uSnowY.mul(0.94), u.uSnowY.mul(1.06), snowH)
      .mul(float(1.0).sub(smoothstep(0.34, 0.58, slope)))
      .mul(float(1.0).sub(desert))
      .mul(float(1.0).sub(padEdge.mul(0.65)));
    const weatherSnow = smoothstep(0.42, 0.78, wn.y).mul(WEATHER_UNIFORMS.uSnowAmount).mul(float(0.88).add(nMacro.mul(0.12)));
    const snowMask = clamp(max(altSnow, weatherSnow), 0.0, 1.0);
    const snowCol = u.uSnow.mul(float(0.95).add(nMicro.mul(0.08)));

    // Rain darkening on upward terrain surfaces (uWetness)
    const rainWet = smoothstep(0.35, 0.80, wn.y).mul(WEATHER_UNIFORMS.uWetness);
    col = col.mul(mix(float(1.0), float(0.76), rainWet));
    col = mix(col, snowCol, snowMask);

    return col;
  })();

  mat.roughnessNode = Fn(() => {
    const lp = positionLocal;
    const wp = positionWorld;
    const wn = normalize(normalWorld);
    const slope = clamp(float(1.0).sub(wn.y), 0.0, 1.0);
    const aPad = attribute('aPad', 'vec4');
    const padEdge = smoothstep(0.1, 0.85, aPad.x);

    const n = texture(noiseTex, wp.xz.mul(0.08)).y;
    const wetShore = float(1.0).sub(smoothstep(-0.1, 1.25, lp.y.sub(u.uSeaY)));
    const altSnow = smoothstep(u.uSnowY.mul(0.94), u.uSnowY.mul(1.06), lp.y).mul(float(1.0).sub(smoothstep(0.34, 0.58, slope)));
    const weatherSnow = smoothstep(0.42, 0.78, wn.y).mul(WEATHER_UNIFORMS.uSnowAmount);
    const snowMask = clamp(max(altSnow, weatherSnow), 0.0, 1.0);
    const rainWet = smoothstep(0.40, 0.85, wn.y).mul(WEATHER_UNIFORMS.uWetness);

    let rough = float(0.86).add(n.sub(0.5).mul(0.14));
    rough = mix(rough, float(0.76), padEdge);
    rough = mix(rough, float(0.58), snowMask);
    rough = mix(rough, float(0.24), clamp(max(wetShore, rainWet), 0.0, 1.0));
    return clamp(rough, 0.14, 0.98);
  })();

  return mat;
}

export function createWaterUniforms(p, seaY, bedGrid = null) {
  const base = new THREE.Color(p.water);
  const deep = base.clone().multiplyScalar(0.32);
  const shallow = base.clone().offsetHSL(-0.025, 0.12, 0.14);
  return {
    uWaterColor: uniform(base),
    uShallowColor: uniform(shallow),
    uDeepColor: uniform(deep),
    bedGrid,
    uSkyReflect: uniform(new THREE.Color('#9ec4e6')),
    uSunDir: uniform(new THREE.Vector3(0.42, 0.82, 0.38).normalize()),
    uSunColor: uniform(new THREE.Color('#fff1d4')),
    uSunEnergy: uniform(1),
    uSeaY: uniform(seaY),
    uTime: uniform(0),
  };
}

export function syncWaterUniforms(u, p, seaY, envAtmo = null) {
  const base = new THREE.Color(p.water);
  u.uWaterColor.value.copy(base);
  u.uShallowColor.value.copy(base).offsetHSL(-0.025, 0.12, 0.14);
  u.uDeepColor.value.copy(base).multiplyScalar(0.32);
  u.uSeaY.value = seaY;
  if (envAtmo) syncWaterLighting(u, envAtmo);
}

export function syncWaterLighting(u, atmo) {
  u.uSkyReflect.value.copy(atmo.horizon).lerp(atmo.zenith, 0.30);
  u.uSunDir.value.copy(atmo.sunDir);
  u.uSunColor.value.copy(atmo.sunColor);
  u.uSunEnergy.value = Math.min(1.3, atmo.sunIntensity * 0.52) * (1 - atmo.overcast * 0.85);
}

// The 96-interval water plane skips narrow inlets and exaggerates foam at a
// steep bank. Sample the *ground* grid in local metres, including its endpoints.
// A second channel records the nearest bank height for sheltered reflections.
function bedSample(mat, { heights, n, size }) {
  const side = n + 1;
  const pixels = new Uint16Array(heights.length * 2);
  for (let z = 0; z < side; z++) {
    for (let x = 0; x < side; x++) {
      const i = z * side + x;
      const high = Math.max(heights[i], heights[x ? i - 1 : i], heights[x < n ? i + 1 : i],
        heights[z ? i - side : i], heights[z < n ? i + side : i]);
      pixels[2*i] = THREE.DataUtils.toHalfFloat(heights[i]);
      pixels[2*i+1] = THREE.DataUtils.toHalfFloat(high);
    }
  }
  const bed = new THREE.DataTexture(pixels, side, side, THREE.RGFormat, THREE.HalfFloatType);
  bed.name = 'Terrain bed and bank';
  bed.minFilter = bed.magFilter = THREE.LinearFilter;
  bed.needsUpdate = true;
  mat.addEventListener('dispose', () => bed.dispose());
  return texture(bed, positionLocal.xz.mul(n / (size * side)).add(0.5));
}

export function createWaterMaterial(u, detailTier = 'high') {
  const detail = detailTier === 'low' || detailTier === 'medium' ? detailTier : 'high';
  const { noiseTex } = getProceduralTextureSet(512);

  const mat = new THREE.MeshStandardNodeMaterial({
    roughness: detail === 'low' ? 0.24 : 0.21,
    metalness: 0.035,
    envMapIntensity: 0.26,
    transparent: true,
    opacity: 0.90,
  });

  // Keep Fresnel and direct specular on the same animated wave field. The
  // secondary swell remains visible at grazing angles when fine noise mips out.
  const t = u.uTime;
  const wind = float(0.65).add(WEATHER_UNIFORMS.uWindStrength);
  const uv1 = positionWorld.xz.mul(vec2(0.044, 0.095)).add(vec2(t.mul(0.012), t.mul(0.018)));
  const uv2 = positionWorld.xz.mul(vec2(0.084, 0.036)).sub(vec2(t.mul(0.009), t.mul(0.014)));
  const n1 = texture(noiseTex, uv1);
  const n2 = texture(noiseTex, uv2);
  const swell = sin(positionWorld.z.mul(2.45).add(positionWorld.x.mul(0.82)).sub(t.mul(1.6))
    .add(n2.x.mul(6.7)).add(n1.w.mul(4.2)));
  // Break the long swell into shorter crossing wavelets near the camera.
  // Oblique coordinates keep the surface independent of the street grid.
  const crossUV = vec2(
    positionWorld.x.mul(.127).sub(positionWorld.z.mul(.091)),
    positionWorld.z.mul(.29).add(positionWorld.x.mul(.21)),
  ).add(vec2(t.mul(.031), t.mul(-.073))).add(n2.xw.mul(.032));
  const wavelets = detail === 'high' ? texture(noiseTex, crossUV) : null;
  const chop = wavelets ? wavelets.yw.sub(.5).mul(
    float(1).sub(smoothstep(12, 65, cameraPosition.sub(positionWorld).length())).mul(wind),
  ) : vec2(0);
  const wNorm = detail === 'low' ? normalize(vec3(
    n1.x.sub(0.5).mul(wind).mul(0.28), float(1), n1.y.sub(0.5).mul(wind).mul(0.34),
  )) : normalize(vec3(
    n2.y.sub(0.5).mul(0.38).add(n1.w.sub(0.5).mul(0.28)).mul(wind).add(chop.x.mul(.4)),
    float(1),
    n1.y.sub(0.5).mul(0.32).add(swell.mul(0.058)).mul(wind).add(chop.y.mul(.29)),
  ));
  mat.normalNode = wNorm.transformDirection(cameraViewMatrix);
  const bed = detail === 'high' && u.bedGrid ? bedSample(mat, u.bedGrid) : null;
  const depth = max(u.uSeaY.sub(bed ? bed.r : attribute('aBedY', 'float')), float(0));
  const shelter = bed ? smoothstep(-1.6, 0.42, bed.g.sub(u.uSeaY)) : float(0);
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const ndv = clamp(dot(wNorm, viewDir), 0.0, 1.0);
  // Resolve subpixel ripples as a broader specular lobe at grazing angles.
  // A mirror-like horizon otherwise flares across the shoreline at low sun.
  const grazing = float(1).sub(smoothstep(.04, .32, abs(viewDir.y)));
  mat.roughnessNode = float(mat.roughness).add(grazing.mul(.21));
  const fresnel = pow(float(1).sub(ndv), float(wavelets ? 5.0 : 4.0)).mul(wavelets ? .61 : .51).add(0.022);
  const reflDir = reflect(u.uSunDir.negate(), wNorm);
  const specPow = detail === 'high' ? 220 : (detail === 'low' ? 68 : 144);
  const glint = pow(max(dot(viewDir, reflDir), 0), float(specPow)).mul(u.uSunEnergy);
  // Reflected sky and glints are outgoing radiance. Putting them into
  // albedo would light and tint them a second time, especially at dusk.
  const scatter = u.uWaterColor.mul(vec3(0.18, 0.48, 0.33)).mul(u.uSunEnergy)
    .mul(float(0.75).add(n1.y.mul(0.50)));
  mat.emissiveNode = u.uSkyReflect.mul(fresnel).add(u.uSunColor.mul(glint)).add(scatter)
    .mul(float(1).sub(shelter.mul(0.66)));

  mat.colorNode = Fn(() => {
    // Beer-Lambert depth absorption: shallow turquoise -> mid water -> rich deep navy-teal
    const depthFactor = float(1.0).sub(exp(depth.negate().mul(0.26)));
    let waterCol = mix(u.uShallowColor, u.uWaterColor, smoothstep(0.0, 0.45, depthFactor));
    waterCol = mix(waterCol, u.uDeepColor, smoothstep(0.35, 1.0, depthFactor));

    waterCol = waterCol.mul(float(1).sub(fresnel));
    if (detail === 'low') {
      const shoreFoam = float(1.0).sub(smoothstep(0.05, 0.75, depth)).mul(0.45);
      return waterCol.add(vec3(shoreFoam));
    }

    // Medium & High tiers: animated dual-layer wave normals + Fresnel + shore foam + sparkling sun glint
    const ripple = n1.x.mul(0.55).add(n2.y.mul(0.45)).add(chop.x.mul(.29));

    // Shoreline animated white foam where water meets land (depth < ~1.1m)
    const foamWave = sin(depth.mul(6.5).sub(t.mul(2.4)).add(ripple.mul(4.0))).mul(0.5).add(0.5);
    const shoreBand = float(1.0).sub(smoothstep(0.04, bed ? 0.52 : 1.15, depth));
    const shoreFoam = shoreBand.mul(smoothstep(0.32, 0.78, foamWave.mul(0.65).add(ripple.mul(0.45)))).mul(detail === 'high' ? 0.78 : 0.55);
    const crestFoam = detail === 'high' ? smoothstep(0.76, 0.90, ripple).mul(0.16) : float(0.0);

    const tinted = waterCol.mul(float(0.92).add(ripple.mul(0.16))).mul(float(1).sub(shelter.mul(0.44)));
    return tinted.add(vec3(0.94, 0.97, 1.0).mul(shoreFoam.add(crestFoam)));
  })();

  mat.opacityNode = Fn(() => {
    // Soft feathered transparent shoreline edge -> solid rich depth further out
    return clamp(smoothstep(0.0, 0.55, depth).mul(0.55).add(0.38), 0.35, 0.94);
  })();

  return mat;
}
