// Contact with the upper face of any oriented box, such as a tilted or turned
// jump pad. Pure math without renderer state so the controller, the parked
// vehicle and a remote visitor's car can all sample the same surface.

const EPS = 1e-9;

// `inverse` is a column-major world-to-local matrix (Matrix4.elements).
// `min` and `max` are the local bounds of the box. Returns where the world
// vertical through (x, z) enters (`bottom`) and leaves (`y`) the box, or
// null when the vertical misses it.
export function rampTop(inverse, min, max, x, z) {
  const e = inverse;
  const o = [e[0]*x + e[8]*z + e[12], e[1]*x + e[9]*z + e[13], e[2]*x + e[10]*z + e[14]];
  const d = [e[4], e[5], e[6]];
  const lo = [min.x, min.y, min.z], hi = [max.x, max.y, max.z];
  let enter = -Infinity, exit = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < EPS) {
      if (o[k] < lo[k] || o[k] > hi[k]) return null;
      continue;
    }
    const a = (lo[k] - o[k]) / d[k], b = (hi[k] - o[k]) / d[k];
    enter = Math.max(enter, Math.min(a, b));
    exit = Math.min(exit, Math.max(a, b));
  }
  if (!Number.isFinite(exit) || enter > exit) return null;
  return { y: exit, bottom: enter };
}

// What the faces of `ramps` (each { inverse, min, max, lift? }) mean at
// (x, z) for a body whose feet are at `ref` and which is `height` tall.
// `y` is the highest face it can stand on, at most `step` above its feet.
// `on` is the ramp that face belongs to. `wall` is set when a higher face
// reaches down into the body. A face entirely above the body's head is
// overhead and neither holds nor stops it.
export function rampContact(ramps, x, z, ref = Infinity, step = 0, height = 0) {
  let y = null, on = null, wall = false;
  for (const r of ramps) {
    const hit = rampTop(r.inverse, r.min, r.max, x, z);
    if (!hit) continue;
    const lift = r.lift || 0, top = hit.y + lift;
    if (top <= ref + step) {
      if (y === null || top > y) { y = top; on = r; }
    } else if (hit.bottom + lift < ref + height) wall = true;
  }
  return { y, on, wall };
}

// Walk the straight path from (x0, z0) to (x1, z1) in short samples.
// `sample(x, z, ref)` answers like rampContact for feet at `ref`. Each
// sample is judged from the highest foothold so far, so a continuous slope
// stays open at any frame rate while a side, a raised lip or the gap below
// a high end is a wall. `faces` collects the ramps (`on`) whose face any
// sample, including the start, stands on.
export function rampPath(sample, x0, z0, x1, z1, y, spacing = .25) {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / spacing));
  let ref = y;
  const faces = new Set();
  for (let j = 0; j <= n; j++) {
    const u = j / n;
    const s = sample(x0 + (x1 - x0) * u, z0 + (z1 - z0) * u, ref);
    if (s.wall && j) return { wall: true, faces };
    if (s.y === null) continue;
    if (s.on) faces.add(s.on);
    ref = Math.max(y, s.y);
  }
  return { wall: false, faces };
}

// A body resting on a surface: the support height at its centre plus pitch
// and roll from samples under its four corners. Body forward is
// (sin yaw, cos yaw) and its +side is (cos yaw, -sin yaw), matching a
// three.js group with rotation.y = yaw. Positive pitch raises the front
// (apply as rotation.x = -pitch in 'YXZ' order); positive roll raises the
// +side (apply as rotation.z = roll). `support(x, z)` returns a height.
export function restingPose(support, x, z, yaw, halfLength, halfWidth) {
  const s = Math.sin(yaw), c = Math.cos(yaw);
  const at = (f, l) => support(x + s * f + c * l, z + c * f - s * l);
  const y = support(x, z);
  const fl = at(halfLength, halfWidth), fr = at(halfLength, -halfWidth);
  const rl = at(-halfLength, halfWidth), rr = at(-halfLength, -halfWidth);
  const corners = [fl, fr, rl, rr];
  if (y == null || corners.some(v => v == null)) return { y, pitch: 0, roll: 0, wheels: corners };
  const pitch = Math.atan2((fl + fr) - (rl + rr), 4 * halfLength);
  const roll = Math.atan2((fl + rl) - (fr + rr), 4 * halfWidth);
  return { y, pitch, roll, wheels: corners };
}

// Sample points under a rigid car, in its own frame (`s` forward, `l`
// toward +side). Each tyre is sampled across its tread width and along
// its arc, so a lip lifts the tyre before its lowest point reaches it.
// `drop` is how far above the contact plane that point of the car is:
// the arc rise for a tyre, the ground clearance for the body. Place the
// points with placeFootprint before sampling the ground under them.
export function vehicleFootprint({ axle, track, radius, tread = .26, halfLength, halfWidth, clearance }) {
  const points = [];
  for (const s0 of [axle, -axle]) {
    for (const l0 of [track, -track]) {
      for (const l of [l0 - tread / 2, l0 + tread / 2]) {
        for (let i = -6; i <= 6; i++) {
          const d = i * .16 * radius;
          points.push({ s: s0 + d, l, drop: radius - Math.sqrt(radius * radius - d * d) });
        }
      }
    }
  }
  // Between the axles the underside is taken as a rocker: level with the
  // tyres under the centre, rising to the body's clearance at each axle.
  // The car's own centre then never sits below the face every viewer
  // samples there, and it rolls over a crest instead of dropping off it
  // in one frame when the centre crosses the edge.
  const rocker = clearance > 0 ? axle * axle / (2 * clearance) : Infinity;
  const ribs = Math.max(1, Math.ceil(axle / .1));
  for (let i = -ribs; i <= ribs; i++) {
    const s = axle * i / ribs;
    points.push({ s, l: 0, drop: Number.isFinite(rocker) ? rocker - Math.sqrt(rocker * rocker - s * s) : 0 });
  }
  const stations = Math.max(2, Math.ceil(2 * halfLength / .25));
  for (let i = 0; i <= stations; i++) {
    const s = -halfLength + (2 * halfLength * i) / stations;
    for (const l of [-halfWidth, 0, halfWidth]) points.push({ s, l, drop: clearance });
  }
  return points;
}

// The lowest line v = c + k·u over every (u, v), evaluated at u = 0, with
// any slope that keeps it above them all. `prefer` breaks ties so the pose
// stays continuous when the car balances on a single point.
function lowestLine(u, v, n, prefer) {
  let c = -Infinity;
  for (let i = 0; i < n; i++) {
    if (Math.abs(u[i]) < 1e-9) { c = Math.max(c, v[i]); continue; }
    if (u[i] > 0) continue;
    for (let j = 0; j < n; j++) {
      if (u[j] < 1e-9) continue;
      c = Math.max(c, v[i] + (v[j] - v[i]) * (-u[i]) / (u[j] - u[i]));
    }
  }
  if (c === -Infinity) {
    for (let i = 0; i < n; i++) c = Math.max(c, v[i]);
    return { c, k: 0 };
  }
  let lo = -Infinity, hi = Infinity;
  for (let i = 0; i < n; i++) {
    if (u[i] > 1e-9) lo = Math.max(lo, (v[i] - c) / u[i]);
    else if (u[i] < -1e-9) hi = Math.min(hi, (v[i] - c) / u[i]);
  }
  const k = Math.min(hi, Math.max(lo, prefer));
  return { c, k: Number.isFinite(k) ? k : 0 };
}

// Where each footprint point lies once the car is pitched and rolled by the
// slopes `pitch` and `roll` (see restRigid), rotating about its centre on
// the contact plane like alignVehicle. Sets `u`, `v`: horizontal offsets
// forward and toward +side, and `lift`: the point's height above the
// plane through the centre along those slopes, at most its true height.
export function placeFootprint(points, pitch = 0, roll = 0) {
  const r = Math.atan(roll), a = Math.atan(pitch * Math.cos(r));
  const ca = Math.cos(a), sa = Math.sin(a), cr = Math.cos(r), sr = Math.sin(r);
  for (const p of points) {
    p.u = p.s * ca - p.drop * sa;
    p.v = p.l * cr - (p.drop * ca + p.s * sa) * sr;
    p.lift = p.drop * ca * cr;
  }
  return points;
}

// Rest a rigid car on sampled supports: `points` from placeFootprint with
// `h`, the support height under (u, v), filled in. Returns the height of
// the contact plane under the car centre and its slopes per metre forward
// (`pitch`) and toward +side (`roll`), over horizontal distance. No sample
// ends above the plane, so a car whose centre has left a face still leans
// on the tyres or body that remain on it, and tips off the edge instead
// of sinking through it.
const _u = [], _v = [];
export function restRigid(points, prefer = {}) {
  let n = 0;
  for (const p of points) {
    if (!Number.isFinite(p.h)) continue;
    _u[n] = p.u ?? p.s; _v[n] = p.h - (p.lift ?? p.drop); n++;
  }
  if (!n) return null;
  const a = lowestLine(_u, _v, n, prefer.pitch || 0);
  n = 0;
  for (const p of points) {
    if (!Number.isFinite(p.h)) continue;
    const u = p.u ?? p.s;
    _u[n] = p.v ?? p.l; _v[n] = p.h - (p.lift ?? p.drop) - a.c - a.k * u; n++;
  }
  const b = lowestLine(_u, _v, n, prefer.roll || 0);
  return { y: a.c + b.c, pitch: a.k, roll: b.k };
}

// The pose of a car whose contact plane is at height `y` over the centre,
// for points already placed and sampled for `rest` (restRigid). When the
// car is above the lowest plane it keeps the slopes of `prefer`, its last
// pose, as far as no point would end above the plane; at `rest.y` it takes
// the rest slopes. A car passing a crest therefore tips as it falls, not
// in one frame.
export function poseAt(points, rest, y, prefer) {
  const dp = (prefer?.pitch || 0) - rest.pitch, dr = (prefer?.roll || 0) - rest.roll;
  let t = y > rest.y ? 1 : 0;
  for (const p of points) {
    if (!t) break;
    if (!Number.isFinite(p.h)) continue;
    const u = p.u ?? p.s, v = p.v ?? p.l;
    // Height the point needs above the plane at rest slopes, and how fast
    // that need grows as the slopes move toward `prefer`.
    const a = p.h - (p.lift ?? p.drop) - rest.pitch * u - rest.roll * v;
    const b = -dp * u - dr * v;
    if (b > 1e-12) t = Math.min(t, Math.max(0, (y - a) / b));
  }
  return { pitch: rest.pitch + t * dp, roll: rest.roll + t * dr };
}

// Lowest height over the centre at which a plane with these slopes clears
// every placed point (see restRigid).
export function heightFor(points, pitch, roll) {
  let y = -Infinity;
  for (const p of points) {
    if (!Number.isFinite(p.h)) continue;
    y = Math.max(y, p.h - (p.lift ?? p.drop) - pitch * (p.u ?? p.s) - roll * (p.v ?? p.l));
  }
  return y;
}
