import { mulberry32 } from '../objects/generators-core.js';
import { foliageMaterial } from './botany.js';

const TAU = Math.PI * 2;
const { cos, sin, min, max } = Math;
const quayEnds = [3.42, 7.98];
const inlet = [5.61, 7.98];

// Each recessed wing extends from the abutment to the parcel edge. Construct
// a north bank in metres, then turn the entire arrangement on the south bank.
export function dressQuay(T, m, h, surface) {
  if (!Number.isInteger(h.seed) || h.seed < 4 || h.seed > 9) return null;
  const random = mulberry32(h.seed * 811 + 23);
  const detail = mulberry32(h.seed ^ 0x1631);
  const rand = (a, b) => a + (b - a) * random();
  const group = new T.Group();
  group.name = 'foreshore';
  const south = h.seed >= 7;
  const rock = { p: [], c: [], uv: [], index: [] };
  const grass = { p: [], c: [], uv: [], index: [], n: [], flex: [] };
  const rushes = { p: [], c: [], uv: [], index: [], n: [], flex: [] };
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const C = hex => new T.Color(hex);
  const vec = v => [v.x, v.y, v.z];

  function vertex(batch, p, color, u, v, normal) {
    batch.p.push(p.x, p.y, p.z);
    batch.c.push(color.r, color.g, color.b);
    batch.uv.push(u, v);
    if (normal) batch.n.push(normal.x, normal.y, normal.z);
    return batch.p.length / 3 - 1;
  }

  // A low fringe of reeds in the wash, broader leafy rosettes in the
  // crevices. Keep even the outer corners of the sprays off the bridge.
  function tuft(p, height, herb) {
    const a = rand(0, TAU);
    const room = min(Math.abs(p.x) - quayEnds[0], quayEnds[1] - Math.abs(p.x),
      p.z - inlet[0], inlet[1] - p.z);
    const breadth = min(room * .61, height * rand(.22, .55));
    if (breadth < .033) return;
    const span = V(cos(a) * breadth, 0, sin(a) * breadth);
    const lean = rand(-.37,.37);
    const tip = p.clone().add(V(breadth * .39, min(3.96 - p.y, height), breadth * lean));
    const n = V(-sin(a), rand(.71, 1.63), cos(a)).normalize();
    const color = C(0x779449).lerp(C(herb ? 0xa9c068 : 0xe5be76), random()).multiplyScalar(rand(.82, 1.28));
    const shade = color.clone().multiplyScalar(.52);
    const u = Math.floor(4 * random()) * .25, v = herb ? .75 : .5;
    const k = vertex(grass, p.clone().sub(span), shade, u, v, n);
    vertex(grass, p.clone().add(span), shade, u + .25, v, n);
    const flex = min(room * .12, height * .09);
    grass.flex.push(0,0);
    // Salt-stressed broad leaves arc over the parapet. Long sedges stay
    // erect so the change in profile also reads from the opposite shore.
    let lower=k;
    if(herb && breadth>.057) {
      const elbow=p.clone().lerp(tip,.58).add(V(-.16*breadth,.11*breadth,-.15*breadth));
      const medium=shade.clone().lerp(color,.57);
      vertex(grass,elbow.clone().sub(span),medium,u,v+.145,n);
      vertex(grass,elbow.clone().add(span),medium,u+.25,v+.145,n);
      grass.index.push(k,k+1,k+2,k+1,k+3,k+2);
      grass.flex.push(flex*.41,flex*.41);
      lower+=2;
    }
    const normal=n.clone().add(V(.36,.48,lean)).normalize();
    vertex(grass,tip.clone().sub(span),color,u,v+.25,normal);
    vertex(grass,tip.clone().add(span),color,u+.25,v+.25,normal);
    grass.index.push(lower,lower+1,lower+2,lower+1,lower+3,lower+2);
    grass.flex.push(flex,flex);
  }

  function riprap(x, z, rx, rz, height, count, plants) {
    const cap = V(x, height, z);
    const phase = rand(0, TAU), tilt = rand(-.27, .23);
    const shade = C(0xb0bfcb).lerp(C(0xf1d5ac), random()).multiplyScalar(rand(.66, 1.03));
    const moss = C(0x728840).lerp(C(0x455435), random());
    const wet = shade.clone().multiply(C(0x82969b));
    const edges = [];
    const radiusX = min(rx, Math.abs(x) - quayEnds[0], quayEnds[1] - Math.abs(x));
    const radiusZ = min(rz, z - inlet[0], inlet[1] - z);
    for (let i = 0; i < count; i++) {
      const a = phase + TAU * (i + rand(-.18, .18)) / count;
      const dx = radiusX * sin(a) * rand(.79, 1), dz = radiusZ * cos(a) * rand(.77, 1);
      const point = (r, y) => V(x + r * dx, y, z + r * dz);
      const high = min(3.6, height + dx * tilt - dz * .22 + rand(-.075, .075));
      const water = min(high - .17, 1.59 + dz * .05 + rand(-.055, .09));
      const bottom = point(rand(.88, 1), 0);
      const tidemark = point(1, water);
      const shoulder = point(rand(.72, .96), water + .69 * (high - water));
      const lip = point(rand(.42, .71), high);
      const up = tidemark.distanceTo(shoulder);
      edges.push({ bottom, tidemark, shoulder, lip,
        levels: [-bottom.distanceTo(tidemark), 0, up, up + shoulder.distanceTo(lip)] });
    }
    const bed = V(x, 0, z);
    const off = rand(0, 5);
    // Open at the sheltered side, where the block meets the bank.
    // Measure around the waterline and up each arris so the same grain
    // continues through the change of surface finish, even on edge-on cuts.
    const seam = edges.reduce((k,e,i)=>e.tidemark.z < edges[k].tidemark.z ? i : k,0);
    const topUV = ([x, , z]) => [x * 1.46 + off, z * 1.46];
    const tideV = .77*x - 1.24*z;
    let run = off;
    const spans = [];
    for(let k=0;k<count;k++){
      const i=(k+seam)%count, a=edges[i].tidemark, b=edges[(i+1)%count].tidemark;
      const next = run + 1.46*Math.hypot(b.x-a.x,b.z-a.z);
      spans[i] = [run,next];
      run = next;
    }
    for (let j = 0; j < count; j++) {
      const a = edges[j], b = edges[(j + 1) % count];
      const gray = shade.clone().multiplyScalar(rand(.78, 1.03));
      const lichen = gray.clone().lerp(moss, rand(.16, .82));
      // The high-water stain has a lower roughness and continues underwater.
      const bottom = wet.clone().multiplyScalar(.52);
      const pts = [a.bottom, b.bottom, b.tidemark, a.tidemark, bed];
      const k = rock.p.length / 3;
      const [left,right] = spans[j];
      const strip = level => (_,i) => {
        const far = i === 1 || i === 2;
        return [far ? right : left, tideV + 1.46*(far ? b : a).levels[level + Number(i>=2)]];
      };
      const baseUV = strip(0);
      for (const [i, p] of pts.entries()) {
        const [u, v] = i===4 ? [(left+right)*.5, tideV-1.46*(a.tidemark.y+radiusZ)] : baseUV(p,i);
        vertex(rock, p, i === 2 || i === 3 ? wet : bottom, u, v);
      }
      rock.index.push(k, k + 1, k + 2, k, k + 2, k + 3, k + 4, k + 1, k);
      m.face('rock', gray.toArray(), [a.tidemark, b.tidemark, b.shoulder, a.shoulder].map(vec),
        [.38, .42, .75, .81], off, strip(1));
      m.face('rock', lichen.toArray(), [a.shoulder, b.shoulder, b.lip, a.lip].map(vec),
        [.71, .74, 1, .88], off, strip(2));
      m.face('rock', lichen.toArray(), [vec(cap), vec(a.lip), vec(b.lip)], [1, .87, .91], off, topUV);
      // Trailing herbs wind down the exposed shoulder. Attach at the top
      // seam, follow the facet to its outer edge and let only the ends sway.
      if (height > 2.21 && a.lip.z > z && detail() < .49) {
        for (let i = 0; i < 3; i++) {
          const t = detail(), width = .075 + .083 * detail();
          const p = a.lip.clone().lerp(b.lip, t);
          const mid = a.shoulder.clone().lerp(b.shoulder, t);
          const lower = a.tidemark.clone().lerp(b.tidemark, t);
          const outward = V(mid.x - x, 0, mid.z - z).normalize();
          mid.addScaledVector(outward, .041);
          lower.lerp(mid, .12 + .56 * detail()).addScaledVector(outward, .064);
          const side = V(-outward.z, 0, outward.x);
          const color = C(0x769447).lerp(C(0xc5bb63), detail());
          const u = Math.floor(4 * detail()) * .25, k = grass.p.length / 3;
          for (const [q, v, flex] of [[p, 0, 0], [mid, .44, .009], [lower, 1, .039]]) {
            const margin = min(.03, width) + flex;
            if (flex) {
              q.x = Math.sign(x) * max(quayEnds[0] + margin, min(quayEnds[1] - margin, Math.abs(q.x)));
              q.z = max(inlet[0] + margin, min(inlet[1] - margin, q.z));
            }
            // Narrow both sides equally near the boundary. Clamping only
            // one side moves the sprig's centre off the rock seam.
            const room = min(Math.abs(q.x) - quayEnds[0], quayEnds[1] - Math.abs(q.x),
              q.z - inlet[0], inlet[1] - q.z) - flex;
            for (const sign of [-1, 1]) {
              const pos = q.clone().addScaledVector(side, sign * min(room, width));
              vertex(grass, pos, color, sign < 0 ? u : u + .25, .75 + .25 * v, outward);
              grass.flex.push(flex);
            }
          }
          grass.index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2,
            k + 2, k + 3, k + 4, k + 3, k + 5, k + 4);
        }
      }
    }
    function rooted() {
      const j = Math.floor(random() * count);
      const edge = edges[j].lip.clone().lerp(edges[(j + 1) % count].lip, random());
      const base = cap.clone().lerp(edge, Math.sqrt(random()));
      base.y -= .034;
      return base;
    }
    for (let i = 0; i < plants; i++) tuft(rooted(), rand(.13, .64), random() > .42);
    return rooted;
  }

  function reeds(x, z) {
    // Sample the actual rock cap at the roots. At ebb even the shortest
    // tuft remains seated, and stems can lean out over the wash.
    const rooted = riprap(x, z, .54, .41, rand(1.12, 1.39), 8, 0);
    for (let i = 0; i < 26; i++) {
      const p = rooted();
      const h = rand(.54, 1.31);
      tuft(p, h, false);
      if (i % 3) continue;
      const tip = p.clone().add(V(rand(-.09, .16), h + .12, rand(-.09, .09)));
      // Reed heads retain depth when viewed from the bridge above.
      const r = rand(.014, .023);
      const stem = C(0x939347), head = C(0x723b22).lerp(C(0xdaa259), random());
      const phase = rand(0, TAU), bend = h * .074;
      const row = (v, w, color, flex) => {
        const k = rushes.p.length / 3;
        for (let j = 0; j < 4; j++) {
          const a = phase + j * TAU / 4;
          const n = V(cos(a), .32, sin(a)).normalize();
          vertex(rushes, v.clone().addScaledVector(n, w), color, j / 4, v.y, n);
          rushes.flex.push(flex);
          if (flex) {
            const s = k + j, t = k + (j + 1) % 4;
            rushes.index.push(s - 4, s, t, s - 4, t, t - 4);
          }
        }
      };
      row(p, .007, stem, 0);
      row(tip, .004, stem, bend);
      row(tip.clone().add(V(0, .023, 0)), r, head, bend);
      row(tip.clone().add(V(.009, .142, 0)), r * .84, head, bend);
      row(tip.clone().add(V(.012, .181, 0)), .002, head, bend);
    }
  }

  function fenders(side, centre) {
    const span = rand(.76, 1.04), z = rand(7.39, 7.61);
    const timber = rand(.52, .76), iron = '#493f36';
    const high = rand(2.94, 3.54);
    for (const shift of [-span, span]) {
      const x = side * (centre + shift);
      const height = high + rand(-.14, .19);
      const axis = rand(0, TAU);
      m.turn('wood', timber, x, 0, z,
        [[0, .152, .22], [1.58, .153, .34], [1.81, .14, .78],
          [height - .025, .139], [height, .115]], 10, axis);
      for (const y of [1.94, height - .18]) {
        m.turn('brass', iron, x, y, z, [[0, .148], [.084, .149]], 10, axis);
      }
      for (let n = 0; n < 3; n++) {
        m.turn('wood', '#e2c28f', x, high - .48 + .038 * n, z,
          [[0, .139], [.016, .159], [.036, .142]], 10);
      }
    }
    m.box('wood', timber, side * centre, 2.26, z - .156, 2 * span + .44, .26, .163, .027);
    m.beam('wood', timber, [side * (centre - span), 1.49, z - .185],
      [side * (centre + span), 2.16, z - .185], .116, .129, .015);
    const slack = rand(.19, .36);
    const warp = t => [side * (centre + (2 * t - 1) * (span - .092)),
      high - .43 - 4 * slack * t * (1 - t), z + .092];
    for (let j = 0; j < 10; j++) {
      m.beam('wood', '#e2c28f', warp(j / 10), warp((j + 1) / 10), .04, .04, .009);
    }
  }

  // Landings occupy the recessed, inundated wing only. Each tread
  // bears on the masonry underneath it, with deeper wet stone below.
  function landing(side) {
    const x=side*5.76;
    const blocks=(step,count,width,top,z)=>{
      const dx=width/count;
      for(let i=0;i<count;i++){
        const nick=.5+.5*cos(step*4.91+i*23.737);
        const u=x+dx*(i+.5-count/2);
        m.box('grit',.83+.23*nick-.053*step,u,top-.116,z,
          dx-.006,.225-.007*nick,.308-.011*nick,.017+.013*nick);
        m.box('stone',.58-.031*step,u,top*.5-.12,z-.031,dx-.004,top-.23,.273);
      }
    };
    for(let i=0;i<8;i++)blocks(i,3+i%2,2.52,3.816-.184*i,5.733+.288*i);
    for(const sign of [-1,1]) {
      const u=x+sign*1.48;
      for(let i=0;i<4;i++){
        const top=3.97-.358*i,z=5.872+.583*i;
        m.box('ashlar',.81-i*.098,u,top/2,z,.422,top,.569,.034);
      }
      const height=3.72+.135*sign;
      m.turn('wood',.67,u,0,7.814,[[0,.127],[2.86,.127],[height-.019,.116],[height,.101]],12);
      for(const y of [height-.429,height-.083])
        m.turn('brass','#584834',u,y,7.814,[[0,.13],[.061,.128]],12);
      for(let i=0;i<4;i++)
        m.turn('wood','#c6a57a',u,height-.36+.043*i,7.814,[[0,.117],[.021,.144],[.042,.118]],10);
      riprap(x+sign*1.966,6.264,.427,.558,3.399,8,16);
      riprap(x+sign*1.897,7.246,.448,.491,2.81,8,11);
    }
  }
  // The landing below a working quay is also a place to hang the gear
  // when the tide recedes. Pegs and top ropes stay below the walkable lip.
  function fishingGear(side) {
    const orientation=h.seed===6||h.seed===9?-1:1;
    const net=h.seed===7 || h.seed===4 || h.seed===9;
    const center=side*(5.41+.24*sin(h.seed*5.43));
    const x=t=>center+orientation*(t-.5)*2.649;
    const z=5.743, oak='#76533d', tar='#352f24', cord='#c0a276';
    for (const t of [0,1]){
      const u=x(t), top=3.871-.117*t;
      m.box('wood',oak,u,2.385,z,.183,2.954-t*.262,.343,.026,.49);
      for (const v of [2.98,top-.18]){
        m.box('brass',tar,u,v,z,.196,.102,.366,.012);
        m.turn('brass','#876449',u,v,5.933,[[-.023,.026],[.023,.026]],7);
      }
      for(let i=0;i<3;i++)
        m.turn('wood',cord,u,top-.346+.044*i,z+.061,[[0,.14],[.021,.152],[.043,.143]],9);
    }
    if(net){
      const n=19, rows=6;
      const tie=(t,v)=>{
        const edge=4*t*(1-t);
        const b=sin(13.5*t+h.seed+v*1.35);
        const length=.18+.79*edge+.144*b;
        return [x(t)+.087*v*b,3.563-.117*t-edge*(.268+.066*b)-v*length,
          5.929+v*(.15+.117*b)+edge*(.116+.048*b)];
      };
      // Intersecting hemp lines, real holes, lead weights along the
      // gathered edge and corks on the float line. No alpha plane.
      for (let i=0;i<n;i++) {
        const t=i/n;
        const dye=i%3===1?'#74573b':cord;
        const a=tie(t,0),b=tie((i+1)/n,0);
        m.beam('wood',cord,a,b,.031);
        if(i%3===1)m.turn('wood',oak,...a,[[-.048,.041],[.031,.046],[.049,.031]],6);
        for(let j=0;j<rows;j++){
          const v=j/rows, p=tie(t,v),q=tie((i+1)/n,v);
          const u=tie(t,(j+1)/rows),w=tie((i+1)/n,(j+1)/rows);
          const line=(a,b)=>{
            const s=.0068;
            m.face('wood',dye,[[a[0]-s,a[1],a[2]],[a[0]+s,a[1],a[2]],
              [b[0]+s,b[1],b[2]],[b[0]-s,b[1],b[2]]].reverse());
          };
          line(p,w);
          if((i*37+j*13+h.seed)%47>0)line(q,u);
          if(j===rows-1){
            m.beam('wood',tar,u,w,.016);
            if(i%4===0)m.turn('brass',tar,...w,[[-.046,.016],[.009,.026]],6);
          }
        }
      }
    }else{
      // Split oak rubbing strakes. A worn and a replacement plank overlap.
      for(const [a,b,y,dy,d] of [[-.038,1.046,3.403,-.133,.139],[-.041,.767,3.147,-.012,.171],
        [.653,1.054,3.017,.024,.168]]){
        m.beam('wood',a<0?.69:1.09,[x(a),y,5.961],[x(b),y+dy,5.961],d,.091,.016);
      }
      for (const [t,reach] of [[.223,.781],[.843,1.326]]) {
        const u=x(t);
        const warp=k=>[u+.109*cos(k*TAU),3.377-reach*k,6.037+.12*sin(k*Math.PI)];
        for(let n=0;n<7;n++)m.beam('wood',cord,warp(n/7),warp((n+1)/7),.035);
        m.turn('wood',oak,...warp(1),[[-.326,.072],[-.241,.143],[.207,.138],[.262,.091]],11,0,true,true);
        for(const v of [-.21,.124]){
          const [a,b,c]=warp(1);
          for(let n=0;n<2;n++)m.turn('wood',cord,a,b+v+n*.046,c,[[0,.141],[.022,.151],[.044,.14]],9);
        }
      }
    }
  }
  m.at(0, 0, 0, south ? Math.PI : 0, () => {
    for (const side of [-1, 1]) {
      if((h.seed===4 && side===-1)||(h.seed===8 && side===1)){
        landing(side);
        continue;
      }
      const postSide = h.seed !== 5 && h.seed !== 8 && side === (h.seed % 2 ? 1 : -1);
      if (side===(h.seed===8||h.seed===6||h.seed===7?-1:1)) fishingGear(side);
      const focus = rand(4.53, 6.93);
      for (let i = 0; i < 7; i++) {
        const x = 3.91 + i * .586 + rand(-.074, .077);
        const rise = max(0, 1 - Math.abs(x - focus) * .55);
        const height = 2.03 + rise * rand(.72, 1.41) + rand(-.16, .13);
        riprap(side * x, rand(6.08, 6.38), rand(.51, .86), rand(.55, .8), height, 8, 15);
      }
      for (let i = 0; i < 7; i++) {
        riprap(side * rand(3.74, 7.65), rand(6.51, 7.05), rand(.28, .77),
          rand(.39, .68), rand(1.77, 2.46), 7, 9);
      }
      for (let i = 0; i < 11; i++) {
        riprap(side * rand(3.68, 7.72), rand(6.95, 7.71), rand(.17, .41),
          rand(.18, .39), rand(1.44, 1.89), 6, 2);
      }
      const patches = postSide ? 2 : 4;
      for (let i = 0; i < patches; i++) {
        reeds(side * rand(4.03, 7.33), rand(7.09, 7.63));
      }
      if (postSide) fenders(side, rand(5.13, 6.25));
    }
  });

  function add(name, batch, material) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(batch.p, 3));
    geometry.setAttribute('color', new T.Float32BufferAttribute(batch.c, 3));
    geometry.setAttribute('uv', new T.Float32BufferAttribute(batch.uv, 2));
    geometry.setIndex(batch.index);
    if (batch.flex) geometry.setAttribute('flex', new T.Float32BufferAttribute(batch.flex, 1));
    if (batch.n) geometry.setAttribute('normal', new T.Float32BufferAttribute(batch.n, 3));
    else geometry.computeVertexNormals();
    const mesh = new T.Mesh(geometry, material);
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  add('tidemark', rock, surface('rock', { vertexColors: true, roughness: .39 }));
  const { material, blades, time } = foliageMaterial(T);
  group.userData.havenTick = seconds => { time.value = seconds; };
  add('reeds', grass, material);
  add('rushes', rushes, blades);
  if (south) group.rotation.y = Math.PI;
  return group;
}
