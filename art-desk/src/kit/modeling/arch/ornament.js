// athenaion-fast@ffa53ea.
export function createOrnament(geom) {
  const {MeshBuilder,extrudeOutline,ellipsoid,surface,box,boxC,lathe,tube,lerp,clamp,smooth}=geom;
  function palmetteOutline(h, lobes = 9, n = 120) {
    const pts = [];
    const cy = h * 0.32;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const a = lerp(-0.15 * Math.PI, 1.15 * Math.PI, t); // from right going over the top to left
      const lob = Math.pow(Math.abs(Math.cos(((a - Math.PI / 2) * lobes) / 2.3)), 0.6);
      const fan = smooth(-0.1 * Math.PI, 0.1 * Math.PI, a) * smooth(1.1 * Math.PI, 0.9 * Math.PI, a);
      const r = h * (0.36 + 0.32 * lob) * (0.55 + 0.45 * fan) * (0.82 + 0.18 * Math.sin(a));
      pts.push([Math.cos(a) * r * 0.9, cy + Math.sin(a) * r]);
    }
    // base: two volute bumps and a stem
    pts.push([-h * 0.3, h * 0.12], [-h * 0.22, h * 0.02], [-h * 0.08, h * 0.0], [h * 0.08, h * 0.0], [h * 0.22, h * 0.02], [h * 0.3, h * 0.12]);
    // ensure CCW
    let area = 0;
    for (let i = 0; i < pts.length; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length]; area += x0 * y1 - x1 * y0; }
    return area < 0 ? pts.reverse() : pts;
  }

  const _tpl = new Map();
  /** cached template builder: key → MeshBuilder built once by fn(mb) */
  function template(key, fn) {
    let t = _tpl.get(key);
    if (!t) { t = new MeshBuilder(); fn(t); _tpl.set(key, t); }
    return t;
  }


  function rosette(mb, r, petals = 8, o = {}) {
    const depth = o.depth ?? r * 0.25;
    const nA = o.detail === 'low' ? 24 : 64, nR = o.detail === 'low' ? 5 : 10;
    surface(mb, (u, v, out) => {
      const a = u * Math.PI * 2, rr = v * r;
      const pet = Math.pow(Math.abs(Math.cos((a * petals) / 2)), 0.8);
      const edge = r * (0.72 + 0.28 * pet);
      const inside = smooth(edge, edge * 0.92, rr);
      const h = depth * (inside * (0.55 + 0.45 * pet) * Math.sin(Math.min(1, rr / edge) * Math.PI * 0.9)
        + 0.9 * Math.max(0, 1 - rr / (r * 0.18)) + 0.2 * Math.sin((rr / r) * Math.PI * 2 * 2) * inside);
      out[0] = Math.cos(a) * rr; out[1] = Math.sin(a) * rr; out[2] = h;
    }, nA, nR, { closedU: true, flip: true, aux: (u, v) => { const a = u * Math.PI * 2; const pet = Math.pow(Math.abs(Math.cos((a * petals) / 2)), 0.8); return [0.5 * (1 - pet) * v, 0.2, 0.1, 0]; } });
  }

  /** laurel wreath relief facing +Z (ring of leaf pairs + tie ribbon) */

  function plaque(mbG, w, h, o = {}) {
    const dz0 = o.depth ?? 0.05;
    const key = w.toFixed(3) + ':' + h.toFixed(3) + ':' + dz0;
    mbG.merge(template('plaqueG:' + key, (m) => plaqueRaw(m, null, w, h, o)));
    // dark bronze field behind (two-tone like ref 5); falls back to gold if no field builder given
    const field = o.field || mbG;
    field.merge(template('plaqueF:' + key, (m) => plaqueField(m, w, h, o)), mbG === field ? null : field.m.clone().invert().multiply(mbG.m));
  }
  function plaqueField(m, w, h, o = {}) {
    const fr = Math.min(w, h) * 0.12, dz = o.depth ?? 0.05;
    box(m, [-w / 2 + fr, fr, -dz], [w / 2 - fr, h - fr, -0.012], 0, [0.55, 0, 0.2, 0]);
  }
  function plaqueRaw(mbG, _f, w, h, o = {}) {
    const fr = Math.min(w, h) * 0.1, dz = o.depth ?? 0.05;
    const a = [0.25, 0.4, 0.2, 0];
    // stepped outer frame (two fasciae) — crisp shadow lines that read at 4K
    box(mbG, [-w / 2, 0, -dz], [w / 2, fr, 0.02], 0, a);
    box(mbG, [-w / 2, h - fr, -dz], [w / 2, h, 0.02], 0, a);
    box(mbG, [-w / 2, fr, -dz], [-w / 2 + fr, h - fr, 0.02], 0, a);
    box(mbG, [w / 2 - fr, fr, -dz], [w / 2, h - fr, 0.02], 0, a);
    const f2 = fr * 0.45;
    box(mbG, [-w / 2 + fr, fr, -dz], [-w / 2 + fr + f2, h - fr, 0.0], 0, [0.35, 0.3, 0.2, 0]);
    box(mbG, [w / 2 - fr - f2, fr, -dz], [w / 2 - fr, h - fr, 0.0], 0, [0.35, 0.3, 0.2, 0]);
    box(mbG, [-w / 2 + fr, fr, -dz], [w / 2 - fr, fr + f2, 0.0], 0, [0.35, 0.3, 0.2, 0]);
    box(mbG, [-w / 2 + fr, h - fr - f2, -dz], [w / 2 - fr, h - fr, 0.0], 0, [0.35, 0.3, 0.2, 0]);
    // oval medallion: moulded ring + relief owl of Athena inside (ref 5: gilded medallions with figures)
    const R = Math.min(w * 0.33, h * 0.27), ry = 1.3;
    mbG.push(); mbG.translate(0, h / 2, -0.012);
    tube(mbG, (t, out) => { const an = t * Math.PI * 2; out[0] = Math.cos(an) * R; out[1] = Math.sin(an) * R * ry; out[2] = 0.006; }, R * 0.085, 28, 5, { aux: [0.3, 0.6, 0.1, 0] });
    // small laurel sprigs left and right under the ring
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) {
      const an = -Math.PI / 2 + s * (0.35 + i * 0.32);
      mbG.push(); mbG.translate(Math.cos(an) * R * 1.0, Math.sin(an) * R * ry * 1.0, 0.012); mbG.rotateZ(an + (s > 0 ? 0.6 : Math.PI - 0.6));
      ellipsoid(mbG, R * 0.06, R * 0.16, R * 0.03, 4, 3, [0.2, 0.3, 0.1, 0]); mbG.pop();
    }
    owlRelief(mbG, R * 1.75, -R * ry * 0.8);
    mbG.pop();
  }

  /** small relief owl (Athena's owl, frontal) of height s whose feet stand at y = y0, facing +Z */
  function owlRelief(mb, s, y0 = 0) {
    const A = [0.2, 0.35, 0.1, 0];
    const E = (x, y, z, rx, ryy, rz, rot = 0, nu = 8, nv = 5, aux = A) => { mb.push(); mb.translate(x * s, y0 + y * s, z * s); if (rot) mb.rotateZ(rot); ellipsoid(mb, rx * s, ryy * s, rz * s, Math.min(nu,5), Math.min(nv,3), aux); mb.pop(); };
    E(0, 0.36, 0.0, 0.25, 0.31, 0.1);                 // body
    for (const k of [-1, 1]) E(k * 0.19, 0.34, 0.03, 0.1, 0.27, 0.07, k * 0.12, 6, 5, [0.3, 0.4, 0.1, 0]); // folded wings
    E(0, 0.75, 0.01, 0.22, 0.17, 0.1);                // head
    for (const k of [-1, 1]) {
      E(k * 0.095, 0.77, 0.085, 0.075, 0.075, 0.03, 0, 8, 4, [0.1, 0.6, 0.1, 0]);  // eye discs
      E(k * 0.095, 0.77, 0.11, 0.032, 0.032, 0.02, 0, 5, 3, [0.6, 0.2, 0.1, 0]);    // pupils (dark cavity)
      E(k * 0.16, 0.9, 0.0, 0.035, 0.07, 0.03, -k * 0.5, 5, 4);                     // ear tufts
      E(k * 0.07, 0.03, 0.06, 0.05, 0.03, 0.03, 0, 6, 4);                            // talons
    }
    E(0, 0.69, 0.1, 0.025, 0.045, 0.025, 0, 5, 4);    // beak
    // chest feather rows (shallow chevrons)
    for (let r = 0; r < 3; r++) for (let c = -1; c <= (r % 2 ? 0 : 1); c++) E(c * 0.08 + (r % 2) * 0.04, 0.42 - r * 0.09, 0.085, 0.035, 0.022, 0.018, 0, 4, 3, [0.35, 0.3, 0.1, 0]);
    // perch
    mb.push(); mb.translate(0, y0, 0.02 * s); mb.rotateZ(Math.PI / 2); ellipsoid(mb, 0.025 * s, 0.32 * s, 0.025 * s, 6, 4, A); mb.pop();
  }

  return { plaque, palmetteOutline };
}
