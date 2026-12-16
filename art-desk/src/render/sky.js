// Procedural 24h Rayleigh/Mie TSL sky dome + throttled cached PMREM IBL.
// Eliminates black tree canopies & flat solid-blue void across ALL 3 quality tiers (low/medium/high).
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, float, vec2, vec3,
  positionGeometry, dot, max, min, clamp, pow, mix, smoothstep,
  sin, fract, floor, texture,
} from 'three/tsl';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const DOME_R = 2800;
const sstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const C = (hex) => new THREE.Color(hex);
const lerpC = (a, b, t) => a.clone().lerp(b, Math.min(1, Math.max(0, t)));

// 24h atmospheric palette (calibrated for AgX tone mapping)
const HORIZON_DAY = C('#9ae0fa');
const HORIZON_SET = C('#ff9362');
const HORIZON_NIGHT = C('#344975');
const HORIZON_GREY = C('#92a9c0');
const ZENITH_DAY = C('#1160c4');
const ZENITH_SET = C('#363075');
const ZENITH_NIGHT = C('#101c40');
const SUN_NOON = C('#fff5e6');
const SUN_LOW = C('#ffaa5c');
const MOON_COL = C('#9eb8ff');

// Deterministic tileable 256x256 procedural cloud noise DataTexture (zero external files)
function createCloudNoiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const hash = (ix, iy, seed) => {
    let n = ((ix & 255) * 374761393 + (iy & 255) * 668265263 + seed * 1442695041) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const vnoise = (x, y, period, seed) => {
    const gx = Math.floor(x), gy = Math.floor(y);
    const fx = x - gx, fy = y - gy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const x0 = ((gx % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y0 = ((gy % period) + period) % period;
    const y1 = (y0 + 1) % period;
    const a = hash(x0, y0, seed), b = hash(x1, y0, seed);
    const c = hash(x0, y1, seed), d = hash(x1, y1, seed);
    return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
  };
  const fbm = (u, v, baseFreq, seed) => {
    let sum = 0, amp = 0.52, freq = baseFreq;
    for (let o = 0; o < 4; o++) {
      sum += vnoise(u * freq, v * freq, freq, seed + o * 17) * amp;
      freq *= 2;
      amp *= 0.5;
    }
    return Math.min(1, Math.max(0, sum));
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const base = fbm(u, v, 6, 11);
      const erode = fbm(u, v, 12, 37);
      const wisp = fbm(u, v, 16, 73);
      const i = (y * size + x) * 4;
      data[i] = Math.round(erode * 255);
      data[i + 1] = Math.round(wisp * 255);
      data[i + 2] = Math.round(((base + erode) * 0.5) * 255);
      data[i + 3] = Math.round(base * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Compute coherent lighting, sky colors, sun/moon directions, fog & weather parameters.
export function computeAtmosphere(env = {}) {
  const timed = Number.isFinite(env.time) && env.time >= 0;
  const weather = env.weather || 'clear';
  const overcast = { clear: 0, cloudy: 0.58, rain: 0.84, snow: 0.68, fog: 0.74 }[weather] ?? 0;

  let horizon = C(env.sky || '#9fb4c8');
  let zenith = horizon.clone().offsetHSL(0.015, 0.14, -0.18);
  let ground = C(env.ground || '#6f7468');
  let sunColor = C(env.sun?.color || '#fff3e0');
  let sunIntensity = env.sun?.intensity ?? 2.2;
  let ambient = env.ambient ?? 0.55;
  let night = 0;
  let dusk = 0;
  let twilight = 0;
  let sunVis = 1;
  let sunDir = new THREE.Vector3(...(env.sun?.dir || [0.42, 0.82, 0.38])).normalize();
  let moonDir = new THREE.Vector3(-sunDir.x, 0.55, -sunDir.z).normalize();
  let skyKey = 0, keyDir, keyColor;

  if (timed) {
    const a = ((env.time - 6) / 12) * Math.PI;
    const elev = Math.sin(a);
    const rawSun = new THREE.Vector3(Math.cos(a), elev * 0.95, 0.35).normalize();
    // A scene can orient its sunset along an authored horizontal bearing.
    // Preserve the old ephemeris if no azimuth was authored. Elevation still
    // comes from the clock, shared by direct light, IBL and water.
    if (env.sun?.dir && Math.hypot(sunDir.x, sunDir.z) > 1e-6) {
      const turn = Math.atan2(sunDir.x, sunDir.z) - Math.atan2(-1, 0.35);
      rawSun.applyAxisAngle(new THREE.Vector3(0, 1, 0), turn);
    }
    const day = sstep(-0.22, 0.30, elev);
    dusk = sstep(0.42, 0.0, Math.abs(elev)) * sstep(-0.28, 0.02, elev);
    // Skylight precedes the direct sun. Preserve cool shadows and the last
    // warm strip above the horizon through both ends of civil twilight.
    twilight = sstep(-0.47, -0.08, elev) * (1 - sstep(-0.08, 0.08, elev));
    night = 1 - sstep(-0.44, 0.04, elev);
    sunVis = sstep(-0.08, 0.08, elev);

    horizon = lerpC(lerpC(HORIZON_NIGHT, HORIZON_DAY, day), HORIZON_SET, dusk);
    zenith = lerpC(lerpC(ZENITH_NIGHT, ZENITH_DAY, day), ZENITH_SET, dusk * 0.88);
    horizon = lerpC(horizon, C('#ffaf99'), twilight);
    zenith = lerpC(zenith, C('#605797'), twilight);
    moonDir = new THREE.Vector3(-rawSun.x, 0.62, -rawSun.z).normalize();

    if (elev > -0.10) {
      sunDir = rawSun.y < 0.08 ? rawSun.clone().setY(0.08).normalize() : rawSun;
      sunColor = lerpC(SUN_LOW, SUN_NOON, sstep(0.05, 0.52, elev));
      sunIntensity = Math.max(3.65 * sstep(-0.10, 0.24, elev), 1.85 * dusk) * sstep(-0.10, 0, elev);
    } else {
      sunDir = moonDir.clone();
      sunColor = MOON_COL.clone();
      // Fade the single shadow-casting light through zero as it swaps sides.
      sunIntensity = 0.72 * (1 - sstep(-0.38, -0.10, elev));
    }
    ambient = 0.87 + 0.15 * day + 0.20 * dusk + 0.50 * twilight;

    // The sun and moon vanish at handoff, but the eastern/western sky is
    // still bright. Reuse the shadow light for that broad lobe. It crosses
    // the zenith continuously, independently of the visible solar disc.
    const handoff = sstep(-0.42, -0.14, elev) * (1 - sstep(-0.02, 0.24, elev));
    skyKey = handoff * (1 - 0.80 * overcast);
    const lobe = rawSun.clone().setY(1.16).normalize();
    const fromMoon = sstep(-0.42, -0.13, elev);
    keyDir = moonDir.clone().lerp(lobe, fromMoon).normalize()
      .lerp(sunDir, sstep(-0.09, 0.20, elev)).normalize();
    keyColor = lerpC(sunColor, lerpC(C('#d2daff'), C('#ffddb8'), fromMoon), handoff);
  } else {
    // Manual sky mode: still synthesize a rich, non-flat atmospheric sky gradient
    const hsl = {};
    horizon.getHSL(hsl);
    if (hsl.l < 0.22) {
      night = sstep(0.24, 0.08, hsl.l);
      sunVis = 1 - night;
    }
    zenith = horizon.clone().offsetHSL(0.01, Math.min(0.22, 0.35 - hsl.s * 0.2), -0.18);
  }

  if (overcast > 0) {
    const grey = lerpC(HORIZON_GREY, C('#32405b'), night);
    const targetSky = weather === 'snow' ? lerpC(grey, C('#cad4df'), 1 - night) : grey;
    horizon = lerpC(horizon, targetSky, overcast * 0.9);
    zenith = lerpC(zenith, targetSky.clone().multiplyScalar(0.52), overcast * 0.88);
    sunIntensity *= 1 - overcast * 0.90;
    ambient *= 1 + overcast * 0.50;
    sunVis *= 1 - overcast * 0.88;
  }

  let fogNear = env.fog?.near ?? 30;
  let fogFar = env.fog?.far ?? 120;
  if (weather === 'rain') { fogNear *= 0.34; fogFar *= 0.65; }
  else if (weather === 'snow') { fogNear *= 0.32; fogFar *= 0.44; }
  else if (weather === 'fog') { fogNear = Math.min(fogNear, 15); fogFar = Math.min(fogFar, 180); }

  const fogColor = (timed || overcast > 0) ? horizon.clone() : C(env.fog?.color || `#${horizon.getHexString()}`);
  const hemiSky = lerpC(lerpC(horizon, C('#c9d8ec'), timed ? 0.64 : 0.4), C('#778dcb'), night * 0.86);
  const bounce = timed ? lerpC(ground, C('#e2c1ae'), 0.20 + twilight * 0.18) : ground;
  const hemiGround = lerpC(bounce, C('#475576'), night * 0.86);

  return {
    timed,
    time: timed ? env.time : -1,
    weather,
    overcast,
    night,
    dusk,
    sunVis,
    horizon,
    zenith,
    ground: hemiGround,
    groundKey: ground.getHexString(),
    hemiSky,
    sunColor,
    sunIntensity,
    skyKey,
    keyDir: keyDir || sunDir,
    keyColor: keyColor || sunColor,
    ambient,
    sunDir,
    moonDir,
    fogColor,
    fogNear,
    fogFar,
    exposure: env.exposure ?? 1.0,
    cloudCover: weather === 'clear' ? (timed ? 0.32 : 0.24) : Math.min(0.95, 0.42 + overcast * 0.6),
  };
}

function createSkyNodeMaterial(u, noiseTex, { forIbl = false } = {}) {
  const mat = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });

  mat.colorNode = Fn(() => {
    const dir = positionGeometry.normalize();
    const h = clamp(dir.y, 0.0, 1.0);

    // Rayleigh vertical gradient: zenith -> mid -> horizon -> warm sunward horizon scatter
    // A street camera sees mostly the bottom fifteen degrees of the sky.
    // Concentrate marine haze there and leave room for blue above it.
    const tHor = pow(float(1.0).sub(h), float(9.5));
    const tMid = pow(float(1.0).sub(h), float(1.35));
    const midSky = mix(u.zenith, u.horizon, float(0.16));
    let col = mix(u.zenith, midSky, tMid);
    col = mix(col, u.horizon, tHor);
    const sunset = mix(u.horizon, vec3(0.68, 0.19, 0.24), smoothstep(0.0, 0.22, h));
    col = mix(col, mix(sunset, u.zenith, smoothstep(0.14, 0.54, h)), u.dusk.mul(float(1).sub(u.overcast)));

    // Warm sunward Rayleigh/Mie horizon glow
    const mu = max(dot(dir, u.sunDir), 0.0);
    const sunGlowTint = mix(u.sunColor, vec3(1.65, 0.61, 0.20), u.dusk);
    const horWarm = pow(mu, float(2.6)).mul(tHor).mul(float(0.45).add(u.dusk.mul(0.55))).mul(u.sunVis);
    col = mix(col, sunGlowTint, clamp(horWarm, 0.0, 0.78));

    // Mie aureole + solar disc (clamped lower in IBL bake to avoid fireflies)
    const broadGlow = sunGlowTint.mul(pow(mu, float(7.0)).mul(0.24).mul(u.sunVis));
    const tightGlow = sunGlowTint.mul(pow(mu, float(56.0)).mul(forIbl ? 0.35 : 0.72).mul(u.sunVis));
    const sunDisk = vec3(1.0, 0.83, 0.55).mul(smoothstep(0.99947, 0.99961, mu).mul(forIbl ? 1.4 : 9.0).mul(u.sunVis));
    col = col.add(broadGlow).add(tightGlow).add(sunDisk);

    // Night moon disc & soft halo
    const muMoon = max(dot(dir, u.moonDir), 0.0);
    const moonHalo = vec3(0.45, 0.60, 0.95).mul(pow(muMoon, float(18.0)).mul(0.28).mul(u.night).mul(float(1.0).sub(u.overcast.mul(0.8))));
    const moonDisk = vec3(1.15, 1.25, 1.45).mul(smoothstep(0.9985, 0.9994, muMoon).mul(u.night).mul(float(1.0).sub(u.overcast.mul(0.9))));
    col = col.add(moonHalo).add(moonDisk);

    if (!forIbl) {
      // Procedural stars in TSL (zero 1px Points issues under WebGPU!)
      const starVis = u.night.mul(float(1.0).sub(u.overcast.mul(1.15))).mul(smoothstep(0.05, 0.35, h));
      const starGrid = dir.mul(165.0);
      const cell = floor(starGrid);
      const cellHash = fract(sin(dot(cell, vec3(127.1, 311.7, 74.7))).mul(43758.5453));
      const local = fract(starGrid).sub(0.5);
      const starMask = smoothstep(0.976, 0.999, cellHash)
        .mul(float(1).sub(smoothstep(0.002, 0.093, dot(local, local))));
      const twinkle = float(0.8).add(float(0.2).mul(sin(u.time.mul(2.4).add(cellHash.mul(1782.83)))));
      const starCol = mix(vec3(0.78, 0.86, 1.0), vec3(1.0, 0.92, 0.78), fract(cellHash.mul(19.3)));
      col = col.add(starCol.mul(starMask).mul(twinkle).mul(starVis).mul(1.25));

      // Procedural clouds: 2-layer lit cumulus on medium/high, lightweight 1-layer veil on low
      const invH = float(1.0).div(max(dir.y, 0.08));
      const wind = vec2(u.time.mul(0.0022), u.time.mul(0.0009));
      const uv1 = dir.xz.mul(invH).mul(0.10).add(wind);
      const n1 = texture(noiseTex, uv1).w;

      // Second detail layer blended in via u.cloudDetail (0 on low, 1 on medium/high)
      const uv2 = dir.xz.mul(invH).mul(0.23).sub(wind.mul(1.35));
      const n2 = texture(noiseTex, uv2).x;
      const shape = mix(n1, n1.mul(0.70).add(n2.mul(0.30)), u.cloudDetail);

      const thresh = mix(float(0.56), float(0.24), u.cloudCover);
      const dens = smoothstep(thresh, thresh.add(0.28), shape);

      // Sun-offset pseudo self-shadowing on medium/high
      const uvSun = uv1.add(u.sunDir.xz.mul(0.022));
      const nSun = texture(noiseTex, uvSun).w;
      const lit = mix(float(0.75), clamp(float(1.0).sub(nSun.sub(n1).mul(2.3)), 0.25, 1.12), u.cloudDetail);

      const dayCloudTop = mix(vec3(0.95, 0.96, 0.98), vec3(1.07, 0.46, 0.35), u.dusk);
      const nightCloudTop = vec3(0.16, 0.22, 0.34);
      const cloudTop = mix(dayCloudTop, nightCloudTop, u.night);
      const cloudBot = mix(mix(vec3(0.50, 0.56, 0.66), vec3(0.48, 0.36, 0.38), u.dusk), vec3(0.07, 0.10, 0.17), u.night);
      const silver = sunGlowTint.mul(pow(mu, float(9.0)).mul(float(1.0).sub(dens.mul(0.45))).mul(0.38).mul(u.sunVis).mul(u.cloudDetail));
      const light = clamp(lit.sub(dens.mul(0.30)).sub(u.overcast.mul(0.34)), 0, 1);
      const cloudCol = mix(cloudBot, cloudTop, light).add(silver);

      const horizonFade = smoothstep(0.02, 0.22, h);
      col = mix(col, cloudCol, dens.mul(horizonFade).mul(mix(float(0.55), float(0.86), u.cloudCover)));
    }

    // At the fog limit use exactly the same radiance as distant geometry.
    // Only the lighting probe sees the ground bounce below the horizon.
    const lower = forIbl ? mix(u.ground, u.horizon, smoothstep(-0.24, 0, dir.y)) : u.horizon;
    return mix(lower, col, smoothstep(-0.022, 0.014, dir.y));
  })();

  return mat;
}

export function createSkySystem(scene, renderer) {
  const noiseTex = createCloudNoiseTexture(256);

  const u = {
    sunDir: uniform(new THREE.Vector3(0.42, 0.82, 0.38).normalize()),
    moonDir: uniform(new THREE.Vector3(-0.42, 0.62, -0.38).normalize()),
    zenith: uniform(ZENITH_DAY.clone()),
    horizon: uniform(HORIZON_DAY.clone()),
    ground: uniform(C('#6f7468')),
    sunColor: uniform(SUN_NOON.clone()),
    time: uniform(0),
    overcast: uniform(0),
    night: uniform(0),
    dusk: uniform(0),
    sunVis: uniform(1),
    cloudCover: uniform(0.3),
    cloudDetail: uniform(1.0),
  };

  // Visual sky dome attached to main scene
  const domeGeo = new THREE.SphereGeometry(DOME_R, 48, 28);
  const domeMat = createSkyNodeMaterial(u, noiseTex, { forIbl: false });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.name = 'art-desk-sky-dome';
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  scene.add(dome);

  // Offscreen lightweight IBL baking scene (radius 40 fits safely inside PMREM near=0.1, far=100)
  const iblScene = new THREE.Scene();
  const iblDomeGeo = new THREE.SphereGeometry(40, 24, 16);
  const iblDomeMat = createSkyNodeMaterial(u, noiseTex, { forIbl: true });
  const iblDome = new THREE.Mesh(iblDomeGeo, iblDomeMat);
  iblScene.add(iblDome);

  let pmrem = null;
  // WebGPU keys its scene environment node by texture identity. Replacing
  // that texture on every clock tick invalidates every lit material graph.
  // Bake into the same PMREM surface until the actual resolution changes.
  let iblTarget = null;
  let iblSize = 0;
  let activeIblKey = '';
  let lastBakeMs = 0;
  let pendingBakeTimer = null;
  let pendingBakeArgs = null;
  let roomFallbackRT = null;

  function ensurePmrem() {
    if (!pmrem && typeof THREE.PMREMGenerator === 'function') {
      pmrem = new THREE.PMREMGenerator(renderer);
    }
    return pmrem;
  }

  function applyFallbackRoomIbl(pmremSize) {
    try {
      const gen = ensurePmrem();
      if (!gen) return;
      if (!roomFallbackRT) {
        const room = new RoomEnvironment();
        roomFallbackRT = gen.fromScene(room, 0.04, 0.1, 100, { size: pmremSize });
        room.dispose();
      }
      scene.environment = roomFallbackRT.texture;
      scene.environmentIntensity = 0.7;
    } catch (err) {
      console.warn('[art-desk] RoomEnvironment PMREM fallback failed:', err);
    }
  }

  function bakeIblNow(atmo, pmremSize) {
    const timeBucket = atmo.timed ? Math.round(atmo.time * 4) : -1;
    const azimuth = Math.round(Math.atan2(atmo.sunDir.x, atmo.sunDir.z) * 32);
    // Animated twilight changes RGB every second. Cache the clock buckets,
    // retaining exact colour keys only for manually authored skies.
    const palette = atmo.timed ? atmo.groundKey : atmo.horizon.getHexString() + atmo.ground.getHexString();
    const key = `${timeBucket}|${azimuth}|${atmo.weather}|${pmremSize}|${palette}`;
    if (key === activeIblKey && iblTarget && scene.environment === iblTarget.texture) return;

    try {
      const gen = ensurePmrem();
      if (!gen) return;
      const previous = iblTarget;
      const rt = gen.fromScene(iblScene, 0.04, 0.1, 100, {
        size: pmremSize, renderTarget: iblSize === pmremSize ? previous : null,
      });
      iblTarget = rt;
      iblSize = pmremSize;
      activeIblKey = key;
      scene.environment = rt.texture;
      if (previous && previous !== rt) previous.dispose();
      lastBakeMs = performance.now();
    } catch (err) {
      console.warn('[art-desk] Sky PMREM bake failed, falling back to RoomEnvironment:', err);
      applyFallbackRoomIbl(pmremSize);
    }
  }

  function scheduleIblBake(atmo, pmremSize, immediate = false) {
    const now = performance.now();
    if (immediate || !scene.environment || now - lastBakeMs >= 260) {
      clearTimeout(pendingBakeTimer);
      pendingBakeTimer = null;
      pendingBakeArgs = null;
      bakeIblNow(atmo, pmremSize);
      return;
    }
    pendingBakeArgs = { atmo, pmremSize };
    if (!pendingBakeTimer) {
      pendingBakeTimer = setTimeout(() => {
        pendingBakeTimer = null;
        if (pendingBakeArgs) {
          const { atmo: a, pmremSize: sz } = pendingBakeArgs;
          pendingBakeArgs = null;
          bakeIblNow(a, sz);
        }
      }, 260);
    }
  }

  let lastAtmo = null;
  let lastPmremSize = 256;

  function update(atmo, qualityPreset, { immediateIbl = false } = {}) {
    lastAtmo = atmo;
    const pmremSize = qualityPreset?.pmremSize ?? 256;
    lastPmremSize = pmremSize;

    u.sunDir.value.copy(atmo.sunDir);
    u.moonDir.value.copy(atmo.moonDir);
    u.zenith.value.copy(atmo.zenith);
    u.horizon.value.copy(atmo.horizon);
    u.ground.value.copy(atmo.ground);
    u.sunColor.value.copy(atmo.sunColor);
    u.overcast.value = atmo.overcast;
    u.night.value = atmo.night;
    u.dusk.value = atmo.dusk;
    u.sunVis.value = atmo.sunVis;
    u.cloudCover.value = atmo.cloudCover;
    u.cloudDetail.value = qualityPreset?.tier === 'low' ? 0.0 : 1.0;

    dome.visible = true;
    const clearDay = atmo.timed ? (1 - atmo.night) * (1 - atmo.dusk) * (1 - atmo.overcast) : 0;
    scene.environmentIntensity = 0.92 - atmo.night * 0.16 - atmo.skyKey * 0.18 - 0.25 * clearDay;
    scheduleIblBake(atmo, pmremSize, immediateIbl);
  }

  function setQuality(qualityPreset) {
    u.cloudDetail.value = qualityPreset?.tier === 'low' ? 0.0 : 1.0;
    const pmremSize = qualityPreset?.pmremSize ?? 256;
    if (lastAtmo && pmremSize !== lastPmremSize) {
      lastPmremSize = pmremSize;
      scheduleIblBake(lastAtmo, pmremSize, true);
    }
  }

  function tick(dt, cameraPos) {
    u.time.value += dt;
    if (cameraPos) dome.position.copy(cameraPos);
  }

  function dispose() {
    clearTimeout(pendingBakeTimer);
    scene.remove(dome);
    domeGeo.dispose();
    domeMat.dispose();
    iblDomeGeo.dispose();
    iblDomeMat.dispose();
    noiseTex.dispose();
    iblTarget?.dispose();
    iblTarget = null;
    roomFallbackRT?.dispose?.();
    pmrem?.dispose?.();
  }

  return { dome, uniforms: u, update, setQuality, tick, dispose };
}
