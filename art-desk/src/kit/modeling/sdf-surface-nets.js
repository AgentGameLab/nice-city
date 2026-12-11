// Pure-JS Zero-Blender SDF Smooth-Union + Surface Nets Iso-Surface Extractor with Analytical Gradient Normals & Co-Blended Vertex Colors.
// Designed for real-time stylized organic character & prop sculpting inside art-desk (WebGPU / WebGL2 / Node).

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function hexToLinearRGB(hex) {
  const s = String(hex || '#cccccc').replace('#', '');
  const n = parseInt(s.length === 3 ? s.split('').map((c) => c + c).join('') : s, 16);
  const toLin = (c) => (c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92);
  return [toLin(((n >> 16) & 255) / 255), toLin(((n >> 8) & 255) / 255), toLin((n & 255) / 255)];
}

// ---------- SDF Primitives ----------
function sdSphere(px, py, pz, cx, cy, cz, r) {
  const dx = px - cx, dy = py - cy, dz = pz - cz;
  return Math.hypot(dx, dy, dz) - r;
}

function sdEllipsoid(px, py, pz, cx, cy, cz, rx, ry, rz) {
  const dx = px - cx, dy = py - cy, dz = pz - cz;
  const k0 = Math.hypot(dx / rx, dy / ry, dz / rz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(dx / (rx * rx), dy / (ry * ry), dz / (rz * rz));
  return (k0 * (k0 - 1.0)) / k1;
}

function sdCapsule(px, py, pz, ax, ay, az, bx, by, bz, r) {
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz;
  const h = denom > 1e-8 ? clamp((pax * bax + pay * bay + paz * baz) / denom, 0, 1) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

function sdRoundCone(px, py, pz, ax, ay, az, bx, by, bz, r1, r2) {
  const bax = bx - ax, bay = by - ay, baz = bz - az;
  const l2 = bax * bax + bay * bay + baz * baz;
  if (l2 < 1e-8) return sdSphere(px, py, pz, ax, ay, az, Math.max(r1, r2));
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1.0 / l2;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  const y = pax * bax + pay * bay + paz * baz;
  const z = y - l2;
  const x2 = (pax * l2 - bax * y) ** 2 + (pay * l2 - bay * y) ** 2 + (paz * l2 - baz * y) ** 2;
  const y2 = y * y * l2;
  const z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(Math.max(0, x2 * a2 * il2)) + y * rr) * il2 - r1;
}

function sdRoundBox(px, py, pz, cx, cy, cz, bx, by, bz, r) {
  const qx = Math.abs(px - cx) - bx;
  const qy = Math.abs(py - cy) - by;
  const qz = Math.abs(pz - cz) - bz;
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
  const inside = Math.min(Math.max(qx, qy, qz), 0);
  return out + inside - r;
}

function sdTorus(px, py, pz, cx, cy, cz, majorR, minorR) {
  const dx = px - cx, dy = py - cy, dz = pz - cz;
  const qx = Math.hypot(dx, dz) - majorR;
  return Math.hypot(qx, dy) - minorR;
}

/**
 * Compile an array of SDF primitive descriptors into a fast evaluator.
 * Each primitive: { type, ..., color: '#rrggbb', k?: smoothBlend, op?: 'union'|'sub' }
 */
export function compileSdfField(primitives) {
  const ops = primitives.map((pr) => ({
    ...pr,
    rgb: hexToLinearRGB(pr.color || '#ffffff'),
    k: pr.k ?? 0.06,
    op: pr.op || 'union',
  }));

  function evalDist(px, py, pz) {
    let d = 1e9;
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i];
      let di;
      if (o.type === 'sphere') di = sdSphere(px, py, pz, o.c[0], o.c[1], o.c[2], o.r);
      else if (o.type === 'ellipsoid') di = sdEllipsoid(px, py, pz, o.c[0], o.c[1], o.c[2], o.r[0], o.r[1], o.r[2]);
      else if (o.type === 'capsule') di = sdCapsule(px, py, pz, o.a[0], o.a[1], o.a[2], o.b[0], o.b[1], o.b[2], o.r);
      else if (o.type === 'cone') di = sdRoundCone(px, py, pz, o.a[0], o.a[1], o.a[2], o.b[0], o.b[1], o.b[2], o.r1, o.r2);
      else if (o.type === 'box') di = sdRoundBox(px, py, pz, o.c[0], o.c[1], o.c[2], o.b[0], o.b[1], o.b[2], o.r ?? 0.02);
      else if (o.type === 'torus') di = sdTorus(px, py, pz, o.c[0], o.c[1], o.c[2], o.R, o.r);
      else continue;

      if (i === 0) {
        d = di;
      } else if (o.op === 'sub') {
        const k = o.k;
        if (k > 1e-5) {
          const h = clamp(0.5 - (0.5 * (d + di)) / k, 0, 1);
          d = d * (1 - h) + (-di) * h + k * h * (1 - h);
        } else {
          d = Math.max(d, -di);
        }
      } else {
        const k = o.k;
        if (k > 1e-5) {
          const h = clamp(0.5 + (0.5 * (di - d)) / k, 0, 1);
          d = di * (1 - h) + d * h - k * h * (1 - h);
        } else if (di < d) {
          d = di;
        }
      }
    }
    return d;
  }

  function evalDistAndColor(px, py, pz, outRgb) {
    let d = 1e9;
    let r = 0.8, g = 0.8, b = 0.8;
    for (let i = 0; i < ops.length; i++) {
      const o = ops[i];
      let di;
      if (o.type === 'sphere') di = sdSphere(px, py, pz, o.c[0], o.c[1], o.c[2], o.r);
      else if (o.type === 'ellipsoid') di = sdEllipsoid(px, py, pz, o.c[0], o.c[1], o.c[2], o.r[0], o.r[1], o.r[2]);
      else if (o.type === 'capsule') di = sdCapsule(px, py, pz, o.a[0], o.a[1], o.a[2], o.b[0], o.b[1], o.b[2], o.r);
      else if (o.type === 'cone') di = sdRoundCone(px, py, pz, o.a[0], o.a[1], o.a[2], o.b[0], o.b[1], o.b[2], o.r1, o.r2);
      else if (o.type === 'box') di = sdRoundBox(px, py, pz, o.c[0], o.c[1], o.c[2], o.b[0], o.b[1], o.b[2], o.r ?? 0.02);
      else if (o.type === 'torus') di = sdTorus(px, py, pz, o.c[0], o.c[1], o.c[2], o.R, o.r);
      else continue;

      if (i === 0) {
        d = di;
        r = o.rgb[0]; g = o.rgb[1]; b = o.rgb[2];
      } else if (o.op === 'sub') {
        const k = o.k;
        if (k > 1e-5) {
          const h = clamp(0.5 - (0.5 * (d + di)) / k, 0, 1);
          d = d * (1 - h) + (-di) * h + k * h * (1 - h);
        } else {
          d = Math.max(d, -di);
        }
      } else {
        const k = o.k;
        if (k > 1e-5) {
          const h = clamp(0.5 + (0.5 * (di - d)) / k, 0, 1);
          d = di * (1 - h) + d * h - k * h * (1 - h);
          // Sharper color transition than geometry blend so clothing borders stay crisp!
          const ch = o.crispColor ? (di < d + 0.002 ? 0 : 1) : clamp((h - 0.5) * 3.0 + 0.5, 0, 1);
          r = o.rgb[0] * (1 - ch) + r * ch;
          g = o.rgb[1] * (1 - ch) + g * ch;
          b = o.rgb[2] * (1 - ch) + b * ch;
        } else if (di < d) {
          d = di;
          r = o.rgb[0]; g = o.rgb[1]; b = o.rgb[2];
        }
      }
    }
    outRgb[0] = r; outRgb[1] = g; outRgb[2] = b;
    return d;
  }

  return { evalDist, evalDistAndColor };
}

// 12 cube edges as pairs of corner indices (corner bitmask: x=1, y=2, z=4)
const CUBE_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

/**
 * Extract a smooth quad-triangulated mesh from an SDF field using Naive Surface Nets
 * + Analytical SDF Gradient Normals + Co-Blended Vertex Colors.
 * Returns plain typed arrays { positions, normals, colors, indices } (zero Three.js dependency).
 */
export function extractSurfaceNets(field, bounds, resolution = 40) {
  const [minX, minY, minZ] = bounds.min;
  const [maxX, maxY, maxZ] = bounds.max;
  const spanX = maxX - minX, spanY = maxY - minY, spanZ = maxZ - minZ;
  const maxSpan = Math.max(spanX, spanY, spanZ);
  const step = maxSpan / Math.max(12, resolution);

  const nx = Math.max(6, Math.ceil(spanX / step)) + 2;
  const ny = Math.max(6, Math.ceil(spanY / step)) + 2;
  const nz = Math.max(6, Math.ceil(spanZ / step)) + 2;
  const ox = minX - step, oy = minY - step, oz = minZ - step;

  // 1. Sample scalar SDF grid
  const strideY = nx;
  const strideZ = nx * ny;
  const grid = new Float32Array(nx * ny * nz);
  for (let z = 0; z < nz; z++) {
    const pz = oz + z * step;
    const zOff = z * strideZ;
    for (let y = 0; y < ny; y++) {
      const py = oy + y * step;
      const yzOff = zOff + y * strideY;
      for (let x = 0; x < nx; x++) {
        grid[yzOff + x] = field.evalDist(ox + x * step, py, pz);
      }
    }
  }

  // 2. For each active cell (containing both + and - corners), compute one shared vertex at edge-crossing centroid
  const cellVert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cStrideY = nx - 1;
  const cStrideZ = (nx - 1) * (ny - 1);

  const positions = [];
  const normals = [];
  const colors = [];
  const rgb = [0, 0, 0];
  const eps = step * 0.35;
  const vals = new Float32Array(8);

  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const i000 = z * strideZ + y * strideY + x;
        vals[0] = grid[i000];
        vals[1] = grid[i000 + 1];
        vals[2] = grid[i000 + strideY];
        vals[3] = grid[i000 + strideY + 1];
        vals[4] = grid[i000 + strideZ];
        vals[5] = grid[i000 + strideZ + 1];
        vals[6] = grid[i000 + strideZ + strideY];
        vals[7] = grid[i000 + strideZ + strideY + 1];

        let mask = 0;
        for (let c = 0; c < 8; c++) if (vals[c] < 0) mask |= (1 << c);
        if (mask === 0 || mask === 255) continue;

        let sx = 0, sy = 0, sz = 0, count = 0;
        for (let e = 0; e < 12; e++) {
          const [a, b] = CUBE_EDGES[e];
          const va = vals[a], vb = vals[b];
          if ((va < 0) === (vb < 0)) continue;
          const t = va / (va - vb);
          const ax = a & 1, ay = (a >> 1) & 1, az = (a >> 2) & 1;
          const bx = b & 1, by = (b >> 1) & 1, bz = (b >> 2) & 1;
          sx += ax + (bx - ax) * t;
          sy += ay + (by - ay) * t;
          sz += az + (bz - az) * t;
          count++;
        }
        if (count === 0) continue;

        const vx = ox + (x + sx / count) * step;
        const vy = oy + (y + sy / count) * step;
        const vz = oz + (z + sz / count) * step;

        // Analytical SDF Gradient Normal (ceramic-smooth shading!)
        const gx = field.evalDist(vx + eps, vy, vz) - field.evalDist(vx - eps, vy, vz);
        const gy = field.evalDist(vx, vy + eps, vz) - field.evalDist(vx, vy - eps, vz);
        const gz = field.evalDist(vx, vy, vz + eps) - field.evalDist(vx, vy, vz - eps);
        const gl = Math.hypot(gx, gy, gz) || 1;

        // Co-blended vertex color directly from the continuous SDF!
        field.evalDistAndColor(vx, vy, vz, rgb);

        const vid = positions.length / 3;
        cellVert[z * cStrideZ + y * cStrideY + x] = vid;
        positions.push(vx, vy, vz);
        normals.push(gx / gl, gy / gl, gz / gl);
        colors.push(rgb[0], rgb[1], rgb[2]);
      }
    }
  }

  // 3. Emit quads across every sign-changing interior grid edge
  const indices = [];
  const pushQuad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) indices.push(a, c, b, a, d, c);
    else indices.push(a, b, c, a, c, d);
  };

  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const gIdx = z * strideZ + y * strideY + x;
        const v0 = grid[gIdx] < 0;

        // X-aligned edge (x -> x+1)
        if (x < nx - 2) {
          const v1 = grid[gIdx + 1] < 0;
          if (v0 !== v1) {
            const c0 = (z - 1) * cStrideZ + (y - 1) * cStrideY + x;
            const c1 = (z - 1) * cStrideZ + y * cStrideY + x;
            const c2 = z * cStrideZ + y * cStrideY + x;
            const c3 = z * cStrideZ + (y - 1) * cStrideY + x;
            pushQuad(cellVert[c0], cellVert[c1], cellVert[c2], cellVert[c3], !v0);
          }
        }
        // Y-aligned edge (y -> y+1)
        if (y < ny - 2) {
          const v1 = grid[gIdx + strideY] < 0;
          if (v0 !== v1) {
            const c0 = (z - 1) * cStrideZ + y * cStrideY + (x - 1);
            const c1 = z * cStrideZ + y * cStrideY + (x - 1);
            const c2 = z * cStrideZ + y * cStrideY + x;
            const c3 = (z - 1) * cStrideZ + y * cStrideY + x;
            pushQuad(cellVert[c0], cellVert[c1], cellVert[c2], cellVert[c3], !v0);
          }
        }
        // Z-aligned edge (z -> z+1)
        if (z < nz - 2) {
          const v1 = grid[gIdx + strideZ] < 0;
          if (v0 !== v1) {
            const c0 = z * cStrideZ + (y - 1) * cStrideY + (x - 1);
            const c1 = z * cStrideZ + (y - 1) * cStrideY + x;
            const c2 = z * cStrideZ + y * cStrideY + x;
            const c3 = z * cStrideZ + y * cStrideY + (x - 1);
            pushQuad(cellVert[c0], cellVert[c1], cellVert[c2], cellVert[c3], !v0);
          }
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
  };
}
