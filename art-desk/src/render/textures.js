// Procedural 512x512 seamless noise + Sobel tangent-space normal LUTs (MIT, zero external files).
// Cached as a singleton so terrain, water, and procedural generators share the same GPU textures.
import * as THREE from 'three';

const cache = new Map();

function hash2(ix, iy, seed) {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function periodicNoise(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const gx = Math.floor(x);
  const gy = Math.floor(y);
  const fx = x - gx;
  const fy = y - gy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const x0 = ((gx % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y0 = ((gy % period) + period) % period;
  const y1 = (y0 + 1) % period;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

export function createProceduralTextureSet(size = 512) {
  const noiseData = new Uint8Array(size * size * 4);
  const heightField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;

      // R: multi-octave soft macro FBM (meadow/soil/moisture variation)
      const n1 = periodicNoise(u, v, 4, 11) * 0.50
        + periodicNoise(u, v, 8, 29) * 0.30
        + periodicNoise(u, v, 16, 53) * 0.20;

      // G: crisp high-frequency stone/gravel micro-grain
      const n2 = periodicNoise(u, v, 24, 71) * 0.62
        + periodicNoise(u, v, 48, 97) * 0.38;

      // B: sedimentary cliff strata + rock fracture ridges (triplanar cliffs)
      const strata = 0.5 + 0.5 * Math.sin((v * 10 + n1 * 1.65) * Math.PI * 2);
      const ridge = 1.0 - Math.abs(periodicNoise(u, v, 12, 131) * 2 - 1);
      const n3 = strata * 0.54 + ridge * ridge * 0.46;

      // A: patchy organic moss / water ripple / snow breakup field
      const n4 = periodicNoise(u, v, 6, 163) * 0.62
        + periodicNoise(u, v, 12, 197) * 0.38;

      const idx = y * size + x;
      heightField[idx] = n1 * 0.42 + n2 * 0.38 + n3 * 0.20;

      const p = idx * 4;
      noiseData[p] = Math.round(Math.min(1, Math.max(0, n1)) * 255);
      noiseData[p + 1] = Math.round(Math.min(1, Math.max(0, n2)) * 255);
      noiseData[p + 2] = Math.round(Math.min(1, Math.max(0, n3)) * 255);
      noiseData[p + 3] = Math.round(Math.min(1, Math.max(0, n4)) * 255);
    }
  }

  // Tileable Sobel tangent-space normal map derived from seamless heightField
  const normalData = new Uint8Array(size * size * 4);
  const strength = 3.0;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      const tl = heightField[ym * size + xm];
      const tc = heightField[ym * size + x];
      const tr = heightField[ym * size + xp];
      const ml = heightField[y * size + xm];
      const mr = heightField[y * size + xp];
      const bl = heightField[yp * size + xm];
      const bc = heightField[yp * size + x];
      const br = heightField[yp * size + xp];

      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      let nx = -gx * strength * 0.25;
      let ny = -gy * strength * 0.25;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      const p = (y * size + x) * 4;
      normalData[p] = Math.round((nx * 0.5 + 0.5) * 255);
      normalData[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normalData[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normalData[p + 3] = 255;
    }
  }

  const makeTex = (data) => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    size,
    noiseTex: makeTex(noiseData),
    normalTex: makeTex(normalData),
  };
}

export function getProceduralTextureSet(size = 512) {
  if (!cache.has(size)) {
    cache.set(size, createProceduralTextureSet(size));
  }
  return cache.get(size);
}
