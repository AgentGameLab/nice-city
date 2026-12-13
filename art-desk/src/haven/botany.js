import { mulberry32 } from '../objects/generators-core.js';
import { foliageAtlas, flowerAtlas } from './botany-atlas.js';

const TAU = 2 * Math.PI;
const { sin, cos, sqrt } = Math;
const shared = new WeakMap();

// Only the outer tips yield to the wind. Sample in world space so adjacent
// plants stay in phase even when their parents have different yaw and scale.
export function foliageMaterial(T) {
  if (shared.has(T)) return shared.get(T);
  const { Fn, uniform, positionGeometry, attribute, vec3, vec4, modelWorldMatrix,
    modelWorldMatrixInverse, normalViewGeometry } = T.TSL;
  const time = uniform(0);
  const material = new T.MeshStandardNodeMaterial({
    map: foliageAtlas(T), vertexColors: true, side: T.DoubleSide, roughness: .88,
    alphaTest: .31,
  });
  material.name = 'haven-foliage';
  material.userData = { managed: true, sharedMaterial: true };
  material.positionNode = Fn(() => {
    const world = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz;
    const gust = time.mul(1.76).sub(world.x.mul(.75)).sub(world.z.mul(.35));
    const lull = time.mul(.49).sub(world.x.mul(.23)).add(world.z.mul(.14)).sin().mul(.32).add(.68);
    const wave = gust.sin().mul(.52).add(gust.mul(2.38).add(world.y.mul(.94)).sin().mul(.23)).add(.25);
    const amplitude = attribute('flex', 'float').mul(wave).mul(lull);
    const offset = vec3(amplitude, 0, amplitude.mul(.46));
    return positionGeometry.add(modelWorldMatrixInverse.mul(vec4(offset, 0)).xyz);
  })();
  // A sprig has many leaf normals. Shade by their mean, including the
  // transmitted skylight on the reverse, independent of card winding.
  material.normalNode = normalViewGeometry;
  const blades = new T.MeshStandardNodeMaterial({
    vertexColors: true, side: T.DoubleSide, roughness: .82,
  });
  blades.userData = { managed: true, sharedMaterial: true };
  blades.positionNode = material.positionNode;
  blades.normalNode = normalViewGeometry;
  const result = { material, blades, time };
  shared.set(T, result);
  return result;
}

function flowersMaterial(T) {
  const cache = foliageMaterial(T);
  if (!cache.petals) {
    cache.petals = new T.MeshStandardNodeMaterial({
      map: flowerAtlas(T), vertexColors: true, roughness: .85, side: T.DoubleSide,
      alphaTest: .36,
    });
    cache.petals.userData = { managed: true, sharedMaterial: true };
    cache.petals.positionNode = cache.material.positionNode;
  }
  return cache.petals;
}

// Build directly into one indexed mesh per surface, including colour/AO
// gradients. The only persistent data per plant is the GPU geometry.
class Batch {
  positions = [];
  normals = [];
  colors = [];
  uvs = [];
  indices = [];
  flex = [];

  point(p, n, c, u, v, bend) {
    this.positions.push(p.x, Math.max(0, p.y), p.z);
    if (n) this.normals.push(n.x, n.y, n.z);
    this.colors.push(c.r, c.g, c.b);
    this.uvs.push(u, v);
    if (bend !== undefined) this.flex.push(bend);
    return this.positions.length / 3 - 1;
  }

  quad(a, b, c, d) {
    this.indices.push(a, b, d, b, c, d);
  }

  mesh(T, name, material) {
    const g = new T.BufferGeometry();
    const attr = (key, data, count) => g.setAttribute(key, new T.Float32BufferAttribute(data, count));
    attr('position', this.positions, 3);
    attr('color', this.colors, 3);
    attr('uv', this.uvs, 2);
    g.setIndex(this.indices);
    if (this.normals.length) attr('normal', this.normals, 3);
    else g.computeVertexNormals();
    if (this.flex.length) attr('flex', this.flex, 1);
    const mesh = new T.Mesh(g, material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  }
}

export function buildBotany(THREE, h, surface) {
  const T = THREE, group = new T.Group();
  const rng = mulberry32(h.seed);
  const range = (a, b) => a + (b - a) * rng();
  const angle = () => TAU * rng();
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const C = hex => new T.Color(hex);
  const tint = C(h.tint ?? '#ffffff');
  const around = (p, a, r, dy) => V(p.x + cos(a) * r, p.y + dy, p.z + sin(a) * r);
  const radial = (a, y = 0) => V(cos(a), y, sin(a));
  const rock = new Batch(), bark = new Batch(), leaves = new Batch(), flowers = new Batch();
  const trunks = [], shoots = new Batch();
  const detail = mulberry32(h.seed ^ 0x810b7);

  // Raised leaf litter covers the paving immediately below the crown. The
  // occluded centre shades into scattered lighter moss at the broken margin.
  function litter(p, radius, count) {
    const top = p.clone();
    top.y += Math.min(.087, radius * .16);
    const k = rock.point(top, null, C(0x453823), p.x, p.z);
    const phase = detail() * TAU;
    for (let j = 0; j < count; j++) {
      const angle = phase + TAU * (j + .41 * detail()) / count;
      const edge = around(p, angle, radius * (.61 + .39 * detail()), 0);
      const hue = C(0x8a774c).lerp(C(0x73853c), detail());
      rock.point(edge, null, hue, edge.x, edge.z);
      rock.indices.push(k, k + 1 + (j + 1) % count, k + 1 + j);
    }
  }

  // Fold each blade lengthwise. Differently tilted halves catch alternating
  // strips of skylight as the viewer moves around the clump.
  function rosette(p, size, count) {
    const phase = detail() * TAU;
    for (let j = 0; j < count; j++) {
      const a = phase + j * 2.4 + detail() * .32;
      const reach = size * (.23 + detail() * .56);
      const height = size * (.55 + detail() * .56);
      const mid = around(p, a, reach * .35, height * .57);
      const tip = around(p, a + detail() * .21, reach, height * (1 - .65 * reach / size));
      const span = radial(a + Math.PI / 2).multiplyScalar(size * (.035 + .067 * detail()));
      const ridge = mid.clone().add(V(0, span.length() * .47, 0));
      const color = C(0x598549).lerp(C(detail() < .15 ? 0xd4aa68 : 0xacbc61), detail());
      const n = radial(a + Math.PI, 1.33).normalize();
      const bend = height * .096;
      const k = shoots.point(p, n, color.clone().multiplyScalar(.31), .5, 0, 0);
      for (const sign of [-1, 1]) {
        const normal = n.clone().addScaledVector(span, sign * .51 / span.length()).normalize();
        shoots.point(mid.clone().addScaledVector(span, sign), normal, color, (sign + 1) / 2, .5, bend * .34);
      }
      shoots.point(ridge, n, color.clone().multiplyScalar(1.22), .5, .5, bend * .34);
      shoots.point(tip, V(0, 1, 0), color.clone().lerp(C(0xe0c478), .27), .5, 1, bend);
      shoots.indices.push(k, k + 1, k + 3, k, k + 3, k + 2, k + 1, k + 4, k + 3, k + 3, k + 4, k + 2);
    }
  }

  function spray(p, q, span, n, tile, color, bend) {
    const u = (tile % 4) * .25, v = (tile >> 2) * .25;
    const base = color.clone().multiplyScalar(.61);
    const side = span.clone().normalize().multiplyScalar(.37);
    const left = n.clone().sub(side).normalize(), right = n.clone().add(side).normalize();
    const i = leaves.point(p.clone().sub(span), left, base, u, v, 0);
    leaves.point(p.clone().add(span), right, base, u + .25, v, 0);
    leaves.point(q.clone().add(span), right, color, u + .25, v + .25, bend);
    leaves.point(q.clone().sub(span), left, color, u, v + .25, bend);
    leaves.quad(i, i + 1, i + 2, i + 3);
  }

  function tuft(p, height, herb = false, golden = false) {
    const a = angle(), width = height * range(.28, .56);
    const tile = (herb ? 12 : 8) + Math.floor(rng() * 4);
    const color = C(herb ? 0x98be65 : 0xb1bd6c)
      .lerp(C(golden ? 0xeab974 : 0x598753), rng()).multiplyScalar(range(.76, 1.3));
    const n = radial(a + Math.PI / 2, range(.85, 1.9)).normalize();
    const top = around(p, a + Math.PI / 2, width * range(-.7, .7), height);
    spray(p, top, radial(a).multiplyScalar(width), n, tile, color, height * .087);
  }

  function limb(path, radii, sides) {
    const normal = V(1, 0, 0), tangent = V(), cross = V();
    const wood = C(0x9ca5a0).multiplyScalar(range(.63, 1.06));
    let distance = 0;
    for (let i = 0; i < path.length; i++) {
      const p = path[i], prev = path[i - 1] ?? p;
      tangent.subVectors(path[i + 1] ?? p, prev).normalize();
      if (Math.abs(normal.dot(tangent)) > .98) normal.set(0, 1, 0);
      cross.crossVectors(tangent, normal).normalize();
      normal.crossVectors(cross, tangent).normalize();
      distance += p.distanceTo(prev);
      for (let j = 0; j <= sides; j++) {
        const a = TAU * j / sides;
        const n = normal.clone().multiplyScalar(cos(a)).addScaledVector(cross, sin(a));
        const r = radii[i] * (1 + .075 * sin(3 * a + i * .48));
        const c = wood.clone().multiplyScalar((.8 + .22 * sin(5 * a)) * Math.min(1, .39 + p.y));
        const k = bark.point(p.clone().addScaledVector(n, r), n, c, distance * 1.37, a * radii[0] * 1.52);
        if (i && j) bark.quad(k - sides - 2, k - sides - 1, k, k - 1);
      }
    }
  }

  function roots(p, r) {
    trunks.push({ p, r });
    litter(p, r * 4.26, 27);
    for (let j = 0; j < 8; j++) {
      const a = j * .785 + range(-.2, .2);
      limb([around(p, a, .5 * r, 1.7 * r), around(p, a, r, .49 * r),
        around(p, a + .15, range(2.4, 4.4) * r, 0)], [.48 * r, .53 * r, .024 * r], 6);
    }
  }

  function spruce(p, height, levels, shoots, drift) {
    const path = [], radii = [], radius = height * range(.013, .018);
    const lean = range(-.18, .18), hue = C(0x4c7352).lerp(C(0x859151), rng() * .57);
    for (let i = 0; i <= levels; i++) {
      const t = i / levels;
      path.push(V(p.x + drift * t ** 1.6 + sin(t * 7) * height * .008,
        p.y + height * t, p.z + lean * sin(t * 3)));
      radii.push(radius * ((1 - t) ** .8 + (i === 0 ? .45 : .018)));
    }
    limb(path, radii, 9);
    if (p.y === 0) roots(p, radius);
    const whorl = angle();
    for (let i = 2; i < levels; i++) {
      const t = i / levels, tip = t > .78;
      const reach = height * (.015 + .239 * (1 - t) ** .73) * range(.88, 1.09);
      for (let j = 0; j < 5; j++) {
        const a = whorl + i * 2.4 + j * TAU / 5 + range(-.27, .27);
        const dead = t < .27 && rng() < .38;
        const length = reach * range(.75, 1.13) * (dead ? .29 : 1);
        const root = path[i].clone().lerp(path[i + 1], rng() * .46);
        const pitch = -.29 + .43 * t + range(-.14, .14);
        const elbow = around(root, a, .55 * length, length * pitch * .78);
        const end = around(root, a + range(-.11, .11), length,
          length * (pitch + (dead ? -.14 : .1)) + (tip ? height * .022 : 0));
        limb([root, elbow, end], [length * .025, length * .014, .003], 4);
        if (dead) continue;
        const bough = hue.clone().lerp(C(0x88994a), .26 * t).multiplyScalar(range(.65, 1.16));
        for (let s = 0; s < shoots; s++) {
          const u = (s + rng()) / shoots;
          const from = u < .55 ? root.clone().lerp(elbow, u / .55) : elbow.clone().lerp(end, (u - .55) / .45);
          const side = s % 2 ? 1 : -1;
          const az = a + side * range(.67, 1.64) * (1 - .68 * u);
          const len = (length * .46 + height * .046) * range(.73, 1.13) * (1 - .36 * u);
          const fall = range(-.91, .21) + .21 * u + (tip ? .34 : 0);
          const to = around(from, az, len * (.84 - .28 * Math.abs(fall)), fall * len);
          const span = radial(az + Math.PI / 2, range(-1.12, 1.12)).multiplyScalar(.4 * len);
          const color = bough.clone().multiplyScalar((.61 + .69 * u) * range(.79, 1.21));
          spray(from, to, span, radial(az, 1.65).normalize(), Math.floor(rng() * 4), color, len * .063);
        }
      }
    }
    for (let j = 0; j < 5; j++) {
      const a = angle();
      spray(path[levels - 1], around(path[levels], a, height * .01, height * .019),
        radial(a + Math.PI / 2).multiplyScalar(height * .015), radial(a, 1).normalize(), j % 4,
        C(0x93a65e), .025);
    }
  }

  function broadleaf(p) {
    roots(p, .47);
    const trunk = [p, V(-.07, .65, 0), V(.08, 1.7, -.08), V(.41, 2.67, -.2),
      V(.43, 3.75, -.05), V(.16, 4.88, -.2), V(.38, 6.1, -.24), V(.57, 7.2, .04)];
    limb(trunk, [.62, .45, .39, .36, .29, .21, .15, .03], 13);
    const phase = angle();
    for (let i = 0; i < 12; i++) {
      const start = trunk[2 + Math.floor(i * .42)];
      const a = i * 2.4 + phase, reach = range(1.55, 2.46) * (1 - .41 * i / 12);
      const elbow = around(start, a + range(-.32, .32), reach * .46, range(.63, 1.3));
      const knee = around(elbow, a - .23, reach * .38, range(.29, .78));
      const end = around(knee, a + .34, reach * .16, range(.51, 1.11));
      limb([start, elbow, knee, end], [.18, .123, .078, .037], 8);
      const hue = C(0x719447).lerp(C(0xb9bd57), rng() * .72);
      for (let j = 0; j < 6; j++) {
        const base = j < 2 ? elbow : j < 4 ? knee : end;
        const az = a + range(.29, 1.72) * (j % 2 ? 1 : -1);
        const crook = around(base, az, range(.3, .75), range(.21, .69));
        const fork = around(crook, az + .32, range(.27, .58), range(.29, 1.13));
        limb([base, crook, fork], [.062, .035, .011], 5);
        for (let k = 0; k < 5; k++) {
          const b = az + k * 2.4;
          const node = k < 2 ? crook : fork;
          const tip = around(node, b, range(.45, .95), range(-.02, .89));
          limb([node, tip], [.021, .003], 3);
          for (let l = 0; l < 14; l++) {
            const theta = angle();
            const from = node.clone().lerp(tip, range(.25, 1.03));
            const len = range(.58, 1.05), pitch = range(-.71, .85);
            const to = around(from, theta, len * sqrt(1 - pitch * pitch), len * pitch);
            const span = radial(theta + Math.PI / 2, range(-.96, .96)).multiplyScalar(.43 * len);
            const color = hue.clone().multiplyScalar(range(.74, 1.36) * (.89 + .35 * pitch));
            spray(from, to, span, radial(theta, 1.4 + pitch).normalize(), 4 + Math.floor(rng() * 4),
              color, len * .078);
          }
        }
      }
    }
  }

  function grove() {
    if (h.seed & 1) broadleaf(V(0, 0, 0));
    else {
      spruce(V(-.74, 0, -.75), range(10.5, 12.3), 24, 24, range(.23, .99));
      spruce(V(1.63, 0, .99), range(6.8, 9.65), 19, 21, range(.12, .58));
      spruce(V(-2.26, 0, 1.5), range(3.8, 6.45), 15, 15, range(.12, .63));
    }
    for (let i = 0; i < 48; i++) {
      const base = around(V(0, 0, 0), angle(), range(.5, 3.43), 0);
      const size = range(.24, .82);
      litter(base, size * .73, 12);
      rosette(base, size, 9);
      for (let j = 0; j < 18; j++) {
        tuft(around(base, angle(), rng() * .6, 0), size * range(.39, 1.05), j % 4 === 0);
      }
    }
  }

  // Broken prisms share a fracture direction. The inset rings darken the
  // joints, while a disjoint UV island keeps the sloping cap in metre space.
  function slab(p, rx, rz, height, sides, large) {
    const yaw = range(-.38, .38), start = angle();
    const slope = range(-.22, .22), tilt = range(-.15, .15);
    const lean = large ? height * .079 : 0;
    const cap = V(p.x + lean, p.y + height, p.z);
    const pale = C(0xc9cfe3).lerp(C(0x8394b4), rng()).multiply(tint);
    const moss = C(0x839c56).lerp(C(0x425d3e), rng());
    const corners = [];
    for (let j = 0; j < sides; j++) {
      const a = start + TAU * (j + range(-.18, .18)) / sides;
      const x = cos(a) * rx * range(.8, 1.17), z = sin(a) * rz * range(.82, 1.19);
      corners.push(V(x * cos(yaw) - z * sin(yaw), 0, x * sin(yaw) + z * cos(yaw)));
    }
    const profile = large
      ? [[0, 1.06, .33], [.21, 1, .7], [.24, .91, .41], [.27, 1, .81],
        [.56, .91, .81], [.6, .84, .33], [.62, .9, .64], [.86, .87, .99], [.96, .76, 1], [1, .65, 1]]
      : [[0, .95, .34], [.42, 1.05, .8], [.84, .72, 1], [1, .33, .91]];
    const cuts = large ? 3 : 1, count = sides * cuts;
    const rings = profile.map(() => []);
    for (let j = 0; j < count; j++) {
      const k = Math.floor(j / cuts);
      const vertex = corners[k].clone().lerp(corners[(k + 1) % sides], (j % cuts) / cuts);
      const ridge = range(.89, 1.08);
      const rise = (slope * vertex.x + tilt * vertex.z) * 1.08 + range(-.068, .069) * height;
      const seam = range(-.029, .029);
      for (let i = 0; i < profile.length; i++) {
        const [level, width, light] = profile[i];
        const t = level + (i === 0 || level === 1 ? 0 : seam + range(-.007, .007));
        const r = width * ridge + range(-.035, .035);
        const y = height * t + Math.max(-height * .23, rise) * t;
        const pos = V(p.x + vertex.x * r + lean * t, p.y + y, p.z + vertex.z * r);
        const green = level < .85 ? 0 : range(.13, .89);
        const color = pale.clone().lerp(moss, green).multiplyScalar(light * range(.8, 1.13));
        rings[i].push({ pos, color });
      }
    }

    let u = rng() * 5;
    const offset = rng() * 5;
    const density = h.kind === 'garden' ? 2.7 : 1;
    for (let j = 0; j < count; j++) {
      const next = (j + 1) % count;
      const du = rings[0][j].pos.distanceTo(rings[0][next].pos);
      let left = offset, right = offset;
      for (let i = 0; i < rings.length; i++) {
        const a = rings[i][j], b = rings[i][next];
        if (i) {
          left += a.pos.distanceTo(rings[i - 1][j].pos);
          right += b.pos.distanceTo(rings[i - 1][next].pos);
        }
        const k = rock.point(a.pos, null, a.color, u * density, left * density);
        rock.point(b.pos, null, b.color, (u + du) * density, right * density);
        if (i) rock.quad(k - 2, k, k + 1, k - 1);
        if (i === rings.length - 1) {
          const c = rock.point(cap, null, pale.clone().lerp(moss, .59), cap.x * density, cap.z * density);
          rock.point(b.pos, null, b.color, b.pos.x * density, b.pos.z * density);
          rock.point(a.pos, null, a.color, a.pos.x * density, a.pos.z * density);
          rock.indices.push(c, c + 1, c + 2);
        }
      }
      u += du;
    }
    // Close the underside too: creators can stack or cantilever these slabs.
    const center = rock.point(p, null, pale.clone().multiplyScalar(.3), p.x, p.z);
    for (const { pos, color } of rings[0]) rock.point(pos, null, color, pos.x, pos.z);
    for (let i = 0; i < count; i++) rock.indices.push(center, center + 1 + i, center + 1 + (i + 1) % count);
    return { cap, rim: rings.at(-1) };
  }

  function crag() {
    const p = V(0, 0, 0);
    const summit = slab(p, 4.16, 3.94, range(5.27, 6.68), 10, true);
    for (let i = 0; i < 12; i++) {
      const d = range(.53, 1.09);
      const pos = around(summit.cap, angle(), range(.62, 2.19), -.89);
      slab(pos, d, .86 * d, range(.84, 1.54), 7, false);
    }
    const hummocks = [summit];
    for (let j = 0; j < 15; j++) {
      const a = j * TAU / 15 + range(-.07, .07);
      const r = range(2.73, 4.26);
      const d = range(.86, 1.82);
      const top = slab(around(p, a, r, 0), d, d * range(.68, 1.22),
        range(3.19, 6.32) - r * .21 + 1.26 * sin(a * 2), 7, true);
      hummocks.push(top);
    }
    for (let j = 0; j < 24; j++) {
      const a = angle(), r = range(4.19, 5.48), d = range(.45, 1.12);
      hummocks.push(slab(around(p, a, r, 0), d, d * .82,
        range(1.23, 3.57) * (6.25 - r) * .68, 6, false));
    }
    for (let j = 0; j < 46; j++) {
      const d = range(.13, .68);
      slab(around(p, angle(), range(4.58, 6.21), 0), d, .86 * d, d * range(.75, 1.69), 6, false);
    }
    for (const [i, { cap, rim }] of hummocks.entries()) {
      for (let j = 0; j < (i ? 15 : 178); j++) {
        const k = Math.floor(rng() * rim.length);
        const edge = rim[k].pos.clone().lerp(rim[(k + 1) % rim.length].pos, rng());
        const pt = cap.clone().lerp(edge, sqrt(rng()));
        pt.y -= .041;
        tuft(pt, range(.21, .75), j % 3 === 0, j % 7 === 0);
      }
    }
    for (const i of [0, 3, 11]) {
      const base = hummocks[i].cap.clone();
      base.y -= .08;
      spruce(base, i ? range(2.3, 4.33) : range(4.16, 5.15), i ? 13 : 17, i ? 14 : 17, range(.28, .75));
    }
  }

  function bloom(p, height, tile) {
    const a = angle();
    const tip = around(p, a, height * range(.024, .26), height);
    const bend = height * .081;
    const stem = C(0x6c8435);
    const point = (pos, c, w = bend) => flowers.point(pos, null, c, .012, .012, w);
    for (let j = 0; j < 2; j++) {
      const theta = a + j * Math.PI / 2;
      const k = point(around(p, theta, -.003, 0), stem, 0);
      point(around(p, theta, .003, 0), stem, 0);
      point(around(tip, theta, .002, 0), stem);
      point(around(tip, theta, -.002, 0), stem);
      flowers.quad(k, k + 1, k + 2, k + 3);
    }
    const radius = range(.024, .053), tilt = range(.04, .87);
    const color = tint.clone().multiplyScalar(range(.69, 1.06));
    const u = .25 + .5 * (tile % 2), v = .25 + .5 * (tile >> 1);
    const disc = flowers.point(around(tip, 0, 0, .005), null, color, u, v, bend);
    for (const r of [.24, .61, 1]) {
      for (let j = 0; j < 8; j++) {
        const theta = j * TAU / 8 + a;
        const rise = r * cos(theta - a) * tilt + r ** 2 * range(.08, .41);
        const q = around(tip, theta, radius * r, radius * rise);
        const k = flowers.point(q, null, color, u + .25 * r * cos(theta), v + .25 * r * sin(theta), bend);
        const next = j === 7 ? k - 7 : k + 1;
        if (r === .24) flowers.indices.push(disc, next, k);
        else flowers.quad(k - 8, next - 8, next, k);
      }
    }
  }

  function garden() {
    const bank = (r = 1) => {
      const a = angle(), d = r * sqrt(rng());
      return V(2.07 * d * cos(a), 0, 1.08 * d * sin(a));
    };
    for (let j = 0; j < 20; j++) {
      const d = range(.083, .37);
      slab(bank(), d, d * range(.53, 1), d * range(.69, 1.23), 7, false);
    }
    for (let j = 0; j < 72; j++) {
      const base = bank(), size = range(.14, .49);
      litter(base, size * .85, 12);
      rosette(base, size * 1.17, 7);
      for (let k = 0; k < 13; k++) {
        const p = around(base, angle(), rng() * .32, 0);
        const edge = Math.hypot(p.x / 2.43, p.z / 1.34);
        tuft(p, size * range(.34, 1.2) * Math.min(1, 3 * (1.09 - edge)), j % 6 === 0, j % 5 === 0);
      }
    }
    for (let j = 0; j < 14; j++) {
      const base = bank(.89), height = range(.39, .94);
      for (let k = 0; k < 6; k++) {
        const p = around(base, angle(), rng() * .29, 0);
        tuft(p, height * .77, true);
        bloom(p, height * range(.78, 1.12), j % 4);
      }
    }
  }

  if (h.kind === 'grove') grove();
  else if (h.kind === 'crag') crag();
  else if (h.kind === 'garden') garden();
  else throw new RangeError('Unknown botanical component');

  const { material, blades, time } = foliageMaterial(T);
  group.userData.havenTick = seconds => { time.value = seconds; };
  if (rock.indices.length) group.add(rock.mesh(T, 'strata', surface('rock', { vertexColors: true })));
  if (bark.indices.length) group.add(bark.mesh(T, 'bark', surface('wood', { vertexColors: true })));
  group.add(leaves.mesh(T, 'foliage', material));
  if (shoots.indices.length) group.add(shoots.mesh(T, 'blades', blades));
  if (flowers.indices.length) group.add(flowers.mesh(T, 'petals', flowersMaterial(T)));

  // A leaning crown can overshoot a lot by one or two branches. Fit the
  // entire rooted composition uniformly, retaining its proportions.
  const { min, max } = new T.Box3().setFromObject(group);
  const [x, y, z] = h.kind === 'grove' ? [5, 13, 5] : h.kind === 'crag' ? [7, 12, 7] : [2.5, 2.5, 1.5];
  const scale = Math.min(1, (x - .1) / Math.max(-min.x, max.x),
    y / max.y, (z - .1) / Math.max(-min.z, max.z));
  if (scale < 1) for (const mesh of group.children) mesh.geometry.scale(scale, scale, scale);
  if (h.kind !== 'crag') group.userData.colliders = trunks.map(({ p, r }) => ({
    minX: (p.x - r) * scale, maxX: (p.x + r) * scale,
    minZ: (p.z - r) * scale, maxZ: (p.z + r) * scale,
  }));
  return group;
}
