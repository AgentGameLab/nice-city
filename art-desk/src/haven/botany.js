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
    alphaTest: .39,
  });
  material.name = 'haven-foliage';
  material.userData = { managed: true, sharedMaterial: true };
  material.positionNode = Fn(() => {
    const world = modelWorldMatrix.mul(vec4(positionGeometry, 1)).xyz;
    const gust = time.mul(1.76).sub(world.x.mul(.75)).sub(world.z.mul(.35));
    const lull = time.mul(.49).sub(world.x.mul(.23)).add(world.z.mul(.14)).sin().mul(.32).add(.68);
    const flutter = world.x.mul(5.3).add(world.z.mul(3.7)).add(world.y.mul(4.73)).sub(time.mul(5.18)).sin();
    const wave = gust.sin().mul(.52).add(gust.mul(2.38).add(world.y.mul(.94)).sin().mul(.23))
      .add(flutter.mul(.16)).add(.25);
    const amplitude = attribute('flex', 'float').mul(wave).mul(lull);
    const offset = vec3(amplitude, 0, amplitude.mul(.46));
    return positionGeometry.add(modelWorldMatrixInverse.mul(vec4(offset, 0)).xyz);
  })();
  // A sprig has many leaf normals. Shade by their mean, including the
  // transmitted skylight on the reverse, independent of card winding.
  // Needles grouped on one twig point in many directions. Only the
  // visible hemisphere contributes to the specular lobe. Using a mean
  // normal pointing behind the eye gave entire tufts white Fresnel.
  const view=T.TSL.positionViewDirection;
  const toward=normalViewGeometry.dot(view);
  const lit=normalViewGeometry.add(view.mul(toward.negate().add(.33).max(0))).normalize();
  material.normalNode = lit;
  const blades = new T.MeshStandardNodeMaterial({
    vertexColors: true, side: T.DoubleSide, roughness: .82,
  });
  blades.userData = { managed: true, sharedMaterial: true };
  blades.positionNode = material.positionNode;
  blades.normalNode = lit;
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

  // Trace the arc of a blade through its stem, broad shoulder and curling
  // tip. The twist at each station also changes the sky seen by its faces.
  function rosette(p, size, count) {
    const phase = detail() * TAU;
    for (let j = 0; j < count; j++) {
      const a = phase + j * 2.4 + detail() * .32;
      const reach = size * (.23 + detail() * .56);
      const height = size * (.55 + detail() * .56);
      const width = size * (.031 + .042 * detail());
      const dip = .21 + .79 * reach / size, twist = (detail()-.5)*1.29;
      const color = C(0x52763b).lerp(C(detail() < .15 ? 0xd4aa68 : 0x96a94a), detail());
      const n = radial(a + Math.PI, .54).normalize();
      const k = shoots.point(p, n, color.clone().multiplyScalar(.21), .5, 0, 0);
      for (let i = 1; i < 5; i++) {
        const t = i / 5, angle = a + .32*t*twist;
        const q = around(p, angle, reach * t**1.61, height * t * (1.42 - dip*t));
        const span = radial(angle + Math.PI / 2, twist*t).normalize();
        const normal = radial(angle, 1).multiplyScalar(dip*t*2-1.42);
        normal.y = Math.max(.28, reach/height*1.61*t**.61);
        normal.normalize();
        const light = color.clone().multiplyScalar(.32 + .78 * t);
        const r = width * sin(Math.PI * t) ** .74;
        for (const sign of [-1,1]) {
          const side = normal.clone().addScaledVector(span, sign*.34 - twist*t).normalize();
          shoots.point(q.clone().addScaledVector(span, r*sign), side, light,
            (sign+1)/2, t, height*.094*t*t);
        }
        const v = k + i*2;
        if (i === 1) shoots.indices.push(k, v - 1, v);
        else shoots.quad(v - 3, v - 1, v, v - 2);
      }
      const tip = around(p, a+.32*twist, reach, height*(1.42-dip));
      shoots.point(tip, radial(a,.94).normalize(), color.clone().lerp(C(0xc8ac63), .2),
        .5, 1, height * .094);
      shoots.indices.push(k + 7, k + 9, k + 8);
    }
  }

  let elbowBudget = 147;
  let ridges = h.kind==='grove' ? 1550 : h.kind==='crag' ? 362 : 0;
  function spray(p, q, span, n, tile, color, bend, anchor = 0, fork = false) {
    const u = (tile % 4) * .25, v = (tile >> 2) * .25;
    const base = color.clone().multiplyScalar(.61);
    const side = span.clone().normalize().multiplyScalar(.37);
    const left = n.clone().sub(side).normalize(), right = n.clone().add(side).normalize();
    if(fork && ridges>0){
      // Splay the sprays around the shoot itself. Both rows of needles
      // have depth at the root as well as at the tip, even seen edge-on.
      ridges--;
      const r=span.length(),axis=q.clone().sub(p).normalize();
      const normal=axis.clone().cross(span).normalize();
      if(normal.dot(n)<0)normal.negate();
      const wing=normal.clone().cross(axis);
      if(wing.dot(span)<0)wing.negate();
      const sag=r*(.46+.145*sin(q.y*13.62+p.x*39.7));
      const origin=p.clone().addScaledVector(normal,-sag*.82);
      const baseSpan=wing.clone().multiplyScalar(.89*r);
      const tip=q.clone().addScaledVector(wing,.12*r*cos(p.y*6.7+q.z)).addScaledVector(normal,.24*sag);
      const fold=wing.clone().multiplyScalar(r*(.71+.14*cos(8*p.z+q.x)));
      fold.addScaledVector(normal,.27*r*sin(p.x*7+q.y));
      const end=q.clone().addScaledVector(normal,-sag);
      const i=leaves.point(origin.clone().sub(baseSpan),left,base,u,v,anchor);
      leaves.point(p,n,base,u+.125,v,anchor);
      leaves.point(origin.add(baseSpan),right,base,u+.25,v,anchor);
      leaves.point(end.clone().sub(fold),left,color,u,v+.25,bend);
      leaves.point(tip,n,color.clone().multiplyScalar(1.24),u+.125,v+.25,bend*.87);
      leaves.point(end.add(fold),right,color,u+.25,v+.25,bend);
      leaves.quad(i,i+1,i+4,i+3);
      leaves.quad(i+1,i+2,i+5,i+4);
      return;
    }
    const i = leaves.point(p.clone().sub(span), left, base, u, v, anchor);
    leaves.point(p.clone().add(span), right, base, u + .25, v, anchor);
    // The thinner conifer tips curl around the stem. Leave the basal
    // pair seated on its branch and preserve the authored wind weights.
    let a=q.clone().addScaledVector(span,.693), b=q.clone().addScaledVector(span,-.852);
    if(h.kind==='grove' && tile<4){
      const tip=q.clone().addScaledVector(span,-.0795);
      const axis=tip.clone().sub(p).normalize();
      const twist=sin(q.y*11.73+p.x*7.48-q.z*15.6);
      const wing=span.clone().multiplyScalar(.7725).applyAxisAngle(axis,
        (twist<0?-1:1)*(.21+.083*Math.abs(twist)));
      a=tip.clone().add(wing);
      b=tip.sub(wing);
    }
    leaves.point(a, right, color, u + .25, v + .25, bend);
    leaves.point(b, left, color, u, v + .25, bend);
    leaves.quad(i, i + 1, i + 2, i + 3);
  }

  function tuft(p, height, herb = false, golden = false) {
    const a = angle(), width = height * range(.28, .56);
    const tile = (herb ? 12 : 8) + Math.floor(rng() * 4);
    const color = C(herb ? 0x98be65 : 0xb1bd6c)
      .lerp(C(golden ? 0xeab974 : 0x598753), rng()).multiplyScalar(range(.76, 1.3));
    const n = radial(a + Math.PI / 2, range(.85, 1.9)).normalize();
    const span=radial(a).multiplyScalar(width);
    if(h.kind==='garden'){
      // Keep both ends of a grass root in soil. Let the tips grow out
      // over the cobbles rather than clipping the whole blade at the kerb.
      const edge=Math.max(Math.hypot((p.x-span.x)/2.36,(p.z-span.z)/1.36),
        Math.hypot((p.x+span.x)/2.36,(p.z+span.z)/1.36));
      if(edge>.869){
        const fit=.869/edge;
        p.multiplyScalar(fit);
        span.multiplyScalar(fit);
      }
    }
    const top = around(p, a + Math.PI / 2, width * range(-.7, .7), height);
    spray(p, top, span, n, tile, color, height * .087);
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

  function spruce(p, height, levels, shoots, drift, share) {
    const path = [], radii = [], radius = height * range(.011, .016);
    const lean = range(-.38, .38), hue = C(0x375d49).lerp(C(0x7d8143), rng() * .63);
    const lost = range(.091,.264), sweep = range(.04,.23), crown = range(.67,1.14);
    const leanAngle=angle();
    for (let i = 0; i <= levels; i++) {
      const t = i / levels;
      path.push(V(p.x + drift * t ** 1.6 + sin(t * 7) * height * .008,
        p.y + height * t, p.z + lean * sin(t * 3)));
      radii.push(radius * ((1 - t) ** .8 + (i === 0 ? .45 : .018)));
    }
    limb(path, radii, 9);
    if (p.y === 0) roots(p, radius);
    const whorl = angle(), initial=ridges;
    const weights=share&&Array.from({length:shoots+1},(_,s)=>(s/shoots)**1.31);
    for (let i = 2; i < levels; i++) {
      const t = i / levels, tip = t > .78;
      const reach = height * (.018 + .238 * (1 - t) ** crown) * range(.65, 1.18);
      // Shade kills whole whorls on the sheltered side. Keep a visible
      // cambium and branch stubs through gaps in the older lower limbs.
      const bare = t<lost || (t<.72 && rng()<.094);
      for (let j = 0; j < 5; j++) {
        const a = whorl + i * 2.4 + j * TAU / 5 + range(-.27, .27);
        const dead = bare || (t < .72 && rng() < .31*(1-t)+.065);
        const length = reach * range(.69, 1.19) * (dead ? range(.08,.38) : 1)
          * (1 + sweep * cos(a - leanAngle));
        const root = path[i].clone().lerp(path[i + 1], rng() * .46);
        const pitch = -.33 + .49 * t + range(-.21, .18);
        const elbow = around(root, a, .55 * length, length * (pitch * .78 - .058));
        const end = around(root, a + range(-.11, .11), length,
          length * (pitch + (dead ? -.14 : .184)) + (tip ? height * .022 : 0));
        // Lay the load through the bend. Join the shoots to this same
        // centreline, so a drooping branch carries the needles with it.
        const bow=h.kind==='grove' && !dead && !tip && elbowBudget>0;
        let stem;
        if(bow){
          elbowBudget--;
          const axis=end.clone().sub(root),dip=elbow.clone().sub(root).addScaledVector(axis,-.55);
          stem=[0,1/3,2/3,1].map(t=>{
            const arc=root.clone().addScaledVector(axis,t).addScaledVector(dip,4*t*(1-t));
            arc.y+=.016*length*sin(t*Math.PI*2)*cos(5*a);
            return arc;
          });
          limb(stem,[length*.028,length*.019,length*.012,.0027],3);
        }else limb([root,elbow,end],[length*.025,length*.014,.003],4);
        if (dead) continue;
        const bough = hue.clone().lerp(C(0x88994a), .21 * t).multiplyScalar(range(.61, 1.19)*(.67+.51*t));
        // Apportion extra facets across crowns and whorls. Unspent
        // facets from dead branches pass up the same trunk. Favour the
        // exposed tips without putting a whole row on one side.
        const allowance=share ? Math.floor(share*((i-2)*5+j+1)/((levels-2)*5))-(initial-ridges) : 0;
        const limit=Math.min(shoots,allowance);
        const rank=s=>Math.floor(limit*weights[s]+.19*((i+j)%4));
        for (let s = 0; s < shoots; s++) {
          const u = .119 + .881*(s + rng()) / shoots;
          const station=Math.min(2,Math.floor(3*u));
          const from = bow?stem[station].clone().lerp(stem[station+1],3*u-station):u < .55 ? root.clone().lerp(elbow, u / .55) : elbow.clone().lerp(end, (u - .55) / .45);
          const side = s % 2 ? 1 : -1;
          const az = a + side * range(.63, 1.78) * (1 - .61 * u);
          const len = (length * .33 + height * .029) * range(.59, 1.38) * (1 - .34 * u);
          const fall = range(-1.167, .29) + .21 * u + (tip ? .32 : 0);
          const to = around(from, az, len * (.84 - .28 * Math.abs(fall)), fall * len);
          const span = radial(az + Math.PI / 2, range(-1.16, 1.16)).multiplyScalar((.302+.097*sin(a*7+u*14.6)) * len);
          const color = bough.clone().multiplyScalar((.61 + .69 * u) * range(.79, 1.21));
          spray(from, to, span, radial(az, 1.21+fall*.47).normalize(), Math.floor(rng() * 4),
            color, len * .084,0,share ? rank(s+1)>rank(s) : s%6===1);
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
    const phase = angle(), spanX = range(.79,1.26), spanY=range(.72,1.29);
    const wind = range(.03,.34);
    for (let i = 0; i < 12; i++) {
      const start = trunk[2 + Math.floor(i * .42)];
      const a = i * 2.4 + phase, reach = range(1.29, 2.64) * (1 - .41 * i / 12)
        * spanX * (1 + wind*cos(a));
      const elbow = around(start, a + range(-.32, .32), reach * .46, range(.53, 1.38) * spanY);
      const knee = around(elbow, a - .23, reach * .38, range(.29, .78));
      const end = around(knee, a + .34, reach * .16, range(.31, 1.21) * spanY);
      limb([start, elbow, knee, end], [.18, .123, .078, .037], 8);
      const hue = C(0x58834a).lerp(C(0xb2ae52), rng() * .71)
        .multiplyScalar(.72+.39*i/11);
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
          for (let l = 0; l < 11; l++) {
            const theta = angle();
            const from = node.clone().lerp(tip, range(.25, 1.03));
            const len = range(.37, .82), pitch = range(-.77, .86);
            const to = around(from, theta, len * sqrt(1 - pitch * pitch), len * pitch);
            const span = radial(theta + Math.PI / 2, range(-.96, .96)).multiplyScalar(.43 * len);
            const sun = Math.min(1, Math.hypot(to.x, to.z)*.19 + to.y*.068);
            const color = hue.clone().multiplyScalar(range(.78, 1.36) * (.98 + .28 * pitch) * (.41+.72*sun));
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
      spruce(V(-.74, 0, -.75), range(10.5, 12.3), 22, 22, range(.23, .99), 764);
      spruce(V(1.63, 0, .99), range(5.9, 9.45), 17, 19, range(.12, .58), 494);
      spruce(V(-2.26, 0, 1.5), range(2.7, 5.96), 14, 14, range(.12, .63), 292);
    }
    for (let i = 0; i < 48; i++) {
      const base = around(V(0, 0, 0), angle(), range(.5, 3.43), 0);
      const size = range(.24, .82);
      litter(base, size * .73, 12);
      rosette(base, size, 7);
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
    if (h.kind === 'garden') pale.lerp(C(0xe8d6b7), .37);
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
    const elbow=around(p.clone().lerp(tip,.53),a+1.74,height*.068*sin(a*2.3),0);
    const along=t=>t<.53?p.clone().lerp(elbow,t/.53):elbow.clone().lerp(tip,(t-.53)/.47);
    const edge=(q,r,theta,amount)=>{
      const k=point(around(q,theta,-r,0),stem,bend*amount);
      point(around(q,theta,r,0),stem,bend*amount);
      return k;
    };
    // Two twisted ribbons meet on the stem's elbow. Two extra faces per
    // plant also cover the underside of the flared receptacle.
    const foot=edge(p,.0043,a,0),joint=edge(elbow,.0031,a+.79,.53),end=edge(tip,.0023,a+1.15,1);
    flowers.quad(foot,foot+1,joint+1,joint);
    flowers.quad(joint,joint+1,end+1,end);
    for(const theta of [a,a+1.57]){
      const k=point(around(tip,theta,.014,.002),stem);
      point(around(tip,theta,-.014,.002),stem);
      point(around(tip,theta,0,-.023),stem);
      flowers.indices.push(k,k+1,k+2);
    }
    // Paired bracts remain attached to the stem as it bends. Their base
    // flex must interpolate the same two wind anchors as the stem.
    for (const t of [.39,.68]) {
      const theta = a + (t<.5 ? 0 : Math.PI);
      const root = along(t);
      const q = around(root,theta,.139*height,.113*height);
      spray(root,q,radial(theta+Math.PI/2).multiplyScalar(height*.061),
        radial(theta,1.2).normalize(),12+tile,C(0x839649),bend*(t+.13),bend*t);
    }
    const radius = range(.024, .053), tilt = range(.04, .87);
    const color = tint.clone().multiplyScalar(range(.69, 1.06));
    const u = .25 + .5 * (tile % 2), v = .25 + .5 * (tile >> 1);
    const disc = flowers.point(around(tip, 0, 0, .005), null, color, u, v, bend);
    for (const r of [.24, .61, 1]) {
      for (let j = 0; j < 8; j++) {
        const theta = j * TAU / 8 + a;
        const cup=tile===0?.64:tile===2?.22:.47;
        const rise = r * cos(theta - a) * tilt + r ** 1.44 * (cup+range(-.23,.23))
          + .17*sin(3*theta+a)*r + .09*cos(5*theta)*r*r;
        const q = around(tip, theta, radius * r, radius * rise);
        const k = flowers.point(q, null, color, u + .25 * r * cos(theta), v + .25 * r * sin(theta), bend);
        const next = j === 7 ? k - 7 : k + 1;
        if (r === .24) flowers.indices.push(disc, next, k);
        else flowers.quad(k - 8, next - 8, next, k);
      }
    }
  }

  function garden() {
    // The individual humps at the rosettes used to leave isolated
    // strands rooted in unbroken stone. Build one closed, scalloped bed
    // in the existing strata batch, tapering to the paving at the toe.
    const margin=mulberry32(h.seed^0x77d31),count=61;
    const centre=rock.point(V(0,.024,0),null,C(0x715538),0,0);
    const base=rock.point(V(0,0,0),null,C(0x433324),0,0);
    for(let i=0;i<count;i++){
      const a=TAU*(i+.46*(margin()-.5))/count;
      const x=2.36*cos(a),z=1.36*sin(a);
      const outer=.905+.092*margin(),inner=outer-.055-.092*margin();
      const point=(r,y,color)=>rock.point(V(x*r,y,z*r),null,C(color).lerp(C(0x796c4b),margin()*.62),x*r*4.3,z*r*4.3);
      point(inner,.013+.021*margin(),0x695532);
      point(outer,0,0x94714a);
      // Separate the buried cap so its normal cannot turn the lit rim black.
      point(outer,0,0x4a3929);
      const a0=base+1+3*i,b0=base+1+3*((i+1)%count);
      rock.indices.push(centre,b0,a0,base,a0+2,b0+2);
      rock.quad(a0,b0,b0+1,a0+1);
    }
    const bank = (r = 1) => {
      const a = angle(), d = r * sqrt(rng());
      return V(2.07 * d * cos(a), 0, 1.08 * d * sin(a));
    };
    for (let j = 0; j < 20; j++) {
      const d = range(.068, .236);
      slab(bank(), d, d * range(.53, 1), d * range(.69, 1.23), 7, false);
    }
    for (let j = 0; j < 52; j++) {
      const base = bank(), size = range(.14, .49);
      litter(base, size * .85, 8);
      rosette(base, size * 1.11, 6);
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
        // Keep the tall, wind-bent growth behind the edging. Low rosettes
        // and fallen leaves can spread into the adjoining furniture line.
        p.z = .546 * Math.tanh(p.z / .729);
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

// Roadside growth is part of a vacant environment. Assemble all of it into
// two batches. Positions stay in the owner's cell even at peak gust, and
// planting uses a local stream so a new house cannot change another grove.
export function buildHedgerows(T,root,cells,y,road,noise,surface,low) {
  if(!cells.length)return;
  const canopy=new Batch(), wood=new Batch();
  const V=(x,y,z)=>new T.Vector3(x,y,z);
  const local=(a,d,h=0)=>V(cos(a)*d,h,sin(a)*d);
  function twig(p,q,r,top,color,sides) {
    const dir=q.clone().sub(p).normalize();
    const side=dir.clone().cross(V(0,0,1)).normalize(),cross=dir.clone().cross(side);
    for(let j=0;j<=sides;j++) {
      const a=TAU*j/sides;
      const normal=side.clone().multiplyScalar(cos(a)).addScaledVector(cross,sin(a));
      const k=wood.point(p.clone().addScaledVector(normal,r),normal,color,a*r,p.y*1.8);
      wood.point(q.clone().addScaledVector(normal,top),normal,color,a*r,q.y*1.8);
      if(j)wood.quad(k-2,k,k+1,k-1);
    }
  }
  function frond(p,q,width,a,tile,color) {
    const span=local(a,width,.21*width*sin(a*5));
    const n=local(a+1.57,.44,.9).normalize();
    const u=(tile%4)*.25, v=(tile>>2)*.25;
    const base=color.clone().multiplyScalar(.43);
    const bend=Math.min(.089,.1*p.distanceTo(q));
    const k=canopy.point(p.clone().sub(span),n,base,u,v,0);
    canopy.point(p.clone().add(span),n,base,u+.25,v,0);
    canopy.point(q.clone().add(span),n,color,u+.25,v+.25,bend);
    canopy.point(q.clone().sub(span),n,color,u,v+.25,bend);
    canopy.quad(k,k+1,k+2,k+3);
  }
  for(const {gx,gz} of cells) {
    const random=mulberry32(74129^gx*127^gz*2213);
    const range=(a,b)=>a+(b-a)*random(),angle=()=>random()*TAU;
    const origin=V(gx*16+8,y-.024,gz*16+8);
    function stand(p,h,pine) {
      const yaw=angle();
      const trunk=p.clone().add(local(yaw,h*range(.012,.096),h));
      const bark=new T.Color(pine?0x957253:0xbeae88).multiplyScalar(range(.61,1.16));
      const leaf=new T.Color(pine?0x456346:0x668044)
        .lerp(new T.Color(pine?0x79855b:0xb89c51),random()*.72);
      const r=h*range(.012,.017);
      twig(p,trunk,r,.006,bark,6);
      const limbs=pine?22:15;
      const reach=range(.151,.215), rise=range(.21,.39);
      for(let i=0;i<limbs;i++) {
        const t=.18+.76*(i+random())/limbs,a=yaw+i*2.4+range(-.46,.46);
        const start=p.clone().lerp(trunk,t);
        const length=h*reach*range(.68,1.2)*(pine?(1-t)**.67:1-.67*t);
        const end=start.clone().add(local(a,length,h*(pine?range(-.067,.049):rise*(1-.48*t))));
        twig(start,end,.32*r,.003,bark,3);
        const n=low?6:pine?12:15;
        for(let j=0;j<n;j++) {
          const side=a+range(-1.69,1.69);
          const len=pine?.45*length+h*.054:range(.092,.151)*h;
          const base=start.clone().lerp(end,range(.17,1));
          const q=base.clone().add(local(side,(pine?.78:.68)*len,
            len*(pine?range(-.76,.24):range(-.51,.88))));
          const color=leaf.clone().multiplyScalar(range(.59,1.22)*(.61+.61*t));
          frond(base,q,len*(pine?.49:.56),side+1.57,Math.floor(random()*4)+(pine?0:4),color);
        }
      }
    }
    function thicket(p,height,n) {
      const room=8-Math.max(Math.abs(p.x-origin.x),Math.abs(p.z-origin.z));
      const h=Math.min(height,(room-.1)*.71);
      const sage=new T.Color(0x59733b).lerp(new T.Color(0xbba352),random()*.71);
      const a=angle();
      for(let j=0;j<n;j++){
        const theta=j*2.4+a;
        const base=p.clone().add(local(theta,h*random()*.37));
        const q=base.clone().add(local(theta,range(.19,.57)*h,h*range(.39,1.13)));
        const tile=random()<.65?12:4;
        frond(base,q,h*range(.19,.41),theta+1.57,tile+Math.floor(random()*4),
          sage.clone().multiplyScalar(range(.62,1.13)));
      }
    }
    // Wind-pruned thickets alternate with taller trees. Keep the middle
    // open for visitors and the dry path legible in both directions.
    const shoulder=angle(),distance=range(3.9,5.41);
    const bank=gx<-1&&Math.abs(gz)===1;
    const exposed=gx===-4||gx===2||gz<=-3||gz>=3;
    const density=noise(origin.x*.057,origin.z*.067);
    const baseCount=exposed?4:bank?2:3;
    for(let j=0;j<(low?1:baseCount);j++){
      const a=shoulder+j*(exposed?1.47:1.81)+range(-.27,.27);
      // On either side of the sailing lane keep the high branches on the
      // landward half and the exposed rock lip clear.
      const p=origin.clone().add(bank&&gx===-2
        ? V(range(2.9,4.1),0,Math.sign(gz)*range(2.6,3.8))
        : local(a,exposed?range(4.25,4.98):distance));
      if(road(p.x,p.z)<1.84)continue;
      const room=8-Math.max(Math.abs(p.x-origin.x),Math.abs(p.z-origin.z));
      // Screen the exposed edges with unequal crowns, leaving the
      // central grass and the stone path open when the lot is vacant.
      const pine=random()<(exposed?.66:.37);
      const h=Math.min(room*(pine?1.62:1.41),
        (j%3?range(3.9,7.7):range(7.1,11.4))*(.84+density*.49));
      stand(p,h,pine);
      thicket(p,range(.67,1.27),low?11:27);
    }
    for(let j=0;j<(low?4:exposed?8:12);j++){
      const a=angle(),d=range(4.59,6.32);
      const p=origin.clone().add(local(a,d));
      if(road(p.x,p.z)<1.76)continue;
      const patch=noise(p.x*.17,p.z*.19);
      const h=(.36+patch)*range(.57,1.04);
      thicket(p,h,low?7:19);
      if(low)continue;
      for(let k=0;k<3;k++){
        const q=p.clone().add(local(a+range(1.15,1.89),range(.09,.61)));
        thicket(q,h*range(.22,.59),8);
      }
    }
  }
  function add(batch,name,material) {
    if(!batch.indices.length){
      if(!material.userData.sharedMaterial)material.dispose();
      return;
    }
    root.add(batch.mesh(T,name,material));
  }
  add(wood,'meadow-wood',surface('wood',{vertexColors:true}));
  add(canopy,'meadow-growth',foliageMaterial(T).material);
}
