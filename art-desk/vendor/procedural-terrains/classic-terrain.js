// Classic Terrain height recipe — ported from ZyFou/ProceduralTerrains (MIT, see LICENSE)
// source: src/engine/terrain/TerrainHeightSampler.js (_legacyShape2D/_climateAt/_biomeWeights)
// @ 7eb6223a4301aab3342796f53631479d02a9e155 ; presets from src/engine/presets.js.
// Changes: f64 evaluation instead of f32 GPU emulation (no shader parity needed here),
// no noise-stack / erosion / tiles; params passed explicitly instead of live uniforms.

const fract = (v) => v - Math.floor(v);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
export function smoothstep(e0, e1, x) { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
const rx = (x, y) => 0.8 * x + 0.6 * y;
const ry = (x, y) => -0.6 * x + 0.8 * y;

function hash12(px, py) {
  let x = fract(px * 0.1031), y = fract(py * 0.1031), z = x;
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d; y += d; z += d;
  return fract((x + y) * z);
}
export function vnoise(px, py) {
  const ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  return mix(mix(hash12(ix, iy), hash12(ix + 1, iy), ux), mix(hash12(ix, iy + 1), hash12(ix + 1, iy + 1), ux), uy);
}

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function seedOffset(seed) { const r = mulberry32(seed >>> 0); return { x: r() * 2048 - 1024, y: r() * 2048 - 1024 }; }

export const DEFAULTS = { seed: 1337, noiseScale: 45, octaves: 7, persistence: 0.5, lacunarity: 2.05, ridge: 0.65, warp: 0.9, falloff: 0.2, moistScale: 1, moistBias: 0, biomeScale: 1, tempBias: 0, smoothing: 0, seaLevel01: 100 / 560 };
export const PRESETS = {
  highlands: {},
  archipelago: { ridge: 0.45, warp: 1.4, noiseScale: 60, moistBias: 0.25, tempBias: 0.25, falloff: 0.75 },
  alpine: { ridge: 0.92, warp: 0.6, noiseScale: 38, persistence: 0.52, moistBias: -0.1, tempBias: -0.3 },
  dunes: { ridge: 0.12, warp: 1.8, noiseScale: 55, persistence: 0.42, moistBias: -0.75, tempBias: 0.6, falloff: 0.35 },
  rolling: { ridge: 0.22, warp: 1.1, noiseScale: 50, persistence: 0.46, moistBias: 0.3 },
  volcanic: { ridge: 0.85, warp: 0.8, noiseScale: 30, moistBias: -0.2, falloff: 0.85 },
  canyon: { ridge: 0.55, warp: 2.4, noiseScale: 42, persistence: 0.58, lacunarity: 2.4, moistBias: -0.5, tempBias: 0.35, falloff: 0.3 },
};

export function createClassicTerrain(opts) {
  const p = { ...DEFAULTS, ...opts };
  const off = seedOffset(p.seed);
  const freq = (p.noiseScale * 0.1) / p.size;

  function fbm(x, y, oct) {
    let amp = 0.5, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) { sum += amp * vnoise(x, y); norm += amp; amp *= p.persistence; const nx = rx(x, y) * p.lacunarity; y = ry(x, y) * p.lacunarity; x = nx; }
    return sum / Math.max(norm, 1e-4);
  }
  function fbm3(x, y) {
    let v = vnoise(x, y) * 0.55; let nx = rx(x, y) * 2.13, ny = ry(x, y) * 2.13;
    v += vnoise(nx, ny) * 0.3; const mx = rx(nx, ny) * 2.13, my = ry(nx, ny) * 2.13;
    return v + vnoise(mx, my) * 0.15;
  }
  function ridged(x, y, oct) {
    let amp = 0.5, sum = 0, norm = 0, carry = 1;
    for (let i = 0; i < oct; i++) {
      let v = 1 - Math.abs(vnoise(x, y) * 2 - 1); v *= v;
      sum += amp * v * carry; carry = clamp(v * 1.4, 0, 1); norm += amp; amp *= p.persistence;
      const nx = rx(x, y) * p.lacunarity; y = ry(x, y) * p.lacunarity; x = nx;
    }
    return sum / Math.max(norm, 1e-4);
  }
  function climate(px, py) {
    const bx = px * p.biomeScale, by = py * p.biomeScale, ms = 0.13 * p.moistScale;
    return {
      cont: fbm3(bx * 0.085 + 211.3, by * 0.085 + 57.9),
      temp: clamp(fbm3(bx * 0.15 + 71.7, by * 0.15 + 313.1) * 1.5 - 0.25 + p.tempBias, 0, 1),
      moist: clamp(fbm3(bx * ms + 91.7, by * ms + 53.9) * 1.5 - 0.25 + p.moistBias, 0, 1),
      erosion: fbm3(bx * 0.19 + 157.1, by * 0.19 + 423.7),
      region: fbm3(px * 0.7 + 631.4, py * 0.7 + 199.2),
    };
  }
  function biomes(c) {
    const j = (c.region - 0.5) * 0.16;
    const hot = smoothstep(0.52, 0.74, c.temp + j), dry = smoothstep(0.55, 0.30, c.moist - j), wet = smoothstep(0.55, 0.78, c.moist + j);
    const lowC = smoothstep(0.55, 0.32, c.cont), eroded = smoothstep(0.40, 0.70, c.erosion + j * 0.5);
    return {
      desert: hot * dry * (1 - eroded * 0.55),
      canyon: dry * eroded * smoothstep(0.30, 0.55, c.cont),
      wetland: wet * lowC * (1 - hot * 0.4),
      mountains: smoothstep(0.38, 0.62, c.cont) * (1 - eroded * 0.7),
      temp: c.temp, moist: c.moist,
    };
  }
  const terrace = (h, s) => { const t = h * s; return (Math.floor(t) + smoothstep(0.2, 0.8, fract(t))) / s; };

  /** 0..~1.35 normalized height and biome weights at world (x, z), board centered at origin. */
  function sample(x, z) {
    const px = x * freq + off.x, py = z * freq + off.y;
    const bw = biomes(climate(px, py));
    const warp = p.warp * (1 - bw.canyon * 0.5);
    const qx = px + (fbm(px + 13.7, py + 41.3, 4) - 0.5) * warp;
    const qy = py + (fbm(px + 87.2, py + 9.1, 4) - 0.5) * warp;
    const base = fbm(qx, qy, p.octaves);
    let h = base * 0.30 * (1 - bw.desert * 0.45) * (1 - bw.wetland * 0.75) + 0.06;
    const dune = 1 - Math.abs(vnoise(qx * 2.2 + qy * 0.4 + 311.7, qy * 0.8 + 89.1) * 2 - 1);
    h += dune * dune * 0.05 * bw.desert;
    const r = ridged(qx * 1.7 + 31.4, qy * 1.7 + 27.2, p.octaves);
    const shape = mix(Math.pow(r, 1.35), Math.pow(r, 0.62) * 0.58, p.smoothing);
    const chain = smoothstep(0.34, 0.66, fbm(qx * 0.35 + 5.1, qy * 0.35 + 17.7, 4));
    const mountains = chain * mix(0.35, 1, bw.mountains) * (1 - bw.desert * 0.85) * (1 - bw.wetland);
    h += shape * mountains * p.ridge * mix(1.15, 0.82, p.smoothing);
    h = mix(h, p.seaLevel01 + 0.012 + base * 0.03, bw.wetland * 0.85);
    h = mix(h, terrace(h, 14), bw.canyon * 0.75);
    if (p.falloff > 0) {
      const half = p.size / 2, ex = Math.abs(x) / half, ey = Math.abs(z) / half;
      const edge = mix(Math.max(ex, ey), Math.hypot(ex, ey) * 0.7071, 0.5);
      const t = clamp((1 - edge) / p.falloff, 0, 1);
      h *= t * t * (3 - 2 * t);
    }
    return { h: clamp(h, 0, 1.35), bw };
  }
  return { sample, params: p };
}
