import * as T from 'three';
import { scanned } from './surfaces.js';
import { mulberry32 } from '../objects/generators-core.js';

export function rockNoise(seed){
  const random=(x,z)=>{
    let n=Math.imul(x,1597334677)^Math.imul(z,3812015801)^seed;
    n=Math.imul(n^(n>>>16),0x7feb352d);
    n=Math.imul(n^(n>>>15),0x846ca68b);
    return ((n^(n>>>16))>>>0)/4294967296;
  };
  return (x,z)=>{
    const ix=Math.floor(x), iz=Math.floor(z);
    let a=x-ix, b=z-iz;
    a*=a*(3-2*a);b*=b*(3-2*b);
    return (random(ix,iz)*(1-a)+random(ix+1,iz)*a)*(1-b)+
      (random(ix,iz+1)*(1-a)+random(ix+1,iz+1)*a)*b;
  };
}

const TAU = 2 * Math.PI;
const { sin, cos, abs, max, sqrt } = Math;
const { smoothstep } = T.MathUtils;

// Reserve disjoint depths for each ridge. The water breaks through the low
// saddles of the inner islands, revealing a second shore and the alpine divide.
// Shore and end radii, relief (metres), azimuth samples, rows, tree count.
const bands = [
  [88, 169, 26, 1088, 27, 6120],
  [174, 249, 47, 1458, 20, 2380],
  [254, 384, 86, 2048, 16, 0],
];

// A distant tree is a small volume of forked, overlapping branch sprays.
// Eight silhouettes share one texture. Branch attachment, sag, exposed
// leaders, irregular gaps and the brighter tips are baked only once.
let sprays;
function needleTexture() {
  if (sprays) return sprays;
  const w = 128, h = 256, data = new Uint8ClampedArray(8 * w * h * 4);
  const rand = mulberry32('haven.ridge.sprays');
  for (let tile = 0; tile < 8; tile++) {
    const lean = (rand() - .5) * 22;
    const broad=tile===1||tile===4||tile===7;
    const breadth = (broad?45:29) + 14 * rand();
    const trunk = t => 64 + lean * t ** 2 + sin(t * 7) * 1.55;
    function stroke(x, y, dx, dy, radius, light) {
      const steps = Math.ceil(Math.hypot(dx, dy));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const cx = Math.round(x + dx * t), cy = Math.round(y + dy * t);
        const r = Math.round(radius * (1 - .7 * t));
        const shade = light * (.68 + .49 * t);
        for (let xx = cx - r; xx <= cx + r; xx++) {
          if (xx < 2 || xx >= w - 2) continue;
          for (let yy = cy - r; yy <= cy + r; yy++) {
            if (yy < 0 || yy >= h - 2) continue;
            const j = 4 * (tile * w + xx + yy * w * 8);
            data[j] = shade;
            data[j + 1] = shade;
            data[j + 2] = shade * .95;
            data[j + 3] = 255;
          }
        }
      }
    }
    for (let i = 0; i < 24; i++) {
      stroke(trunk(i / 24), 10.3 * i, trunk((i + 1) / 24) - trunk(i / 24), 10.4, 2.4 - .082 * i, 87);
    }
    const count = 42 + Math.floor(rand() * 32);
    const clear = (broad?58:14) + rand() * 47;
    for (let i = 0; i < count; i++) {
      const t = (i + rand()) / count, y = clear + t * (244 - clear);
      const direction = i % 2 ? -1 : 1;
      const crown=broad?.23+.706*sqrt(max(0,1-(2*t-1)**2)):(1-.976*t)**(.48+.15*(tile%4));
      const width=breadth*(.46+.679*rand())*crown;
      const dx = width * direction, dy = width * (broad?.42+.51*rand():t*.64-.49+.19*rand());
      const x = trunk(y / 247);
      const light = 146 + 39 * t + rand() * 64;
      stroke(x, y, dx, dy, 2.2, light);
      for (let j = 0; j < 13; j++) {
        const u = rand(), fall = (.45 - rand()) * (1.2 - t);
        stroke(x + dx * u, y + dy * u, dx * .27 * (1 - u) + direction * 3.7,
          fall * width * .62 + 3, 1.35 + rand() * 2, light * (.72 + rand() * .42));
      }
    }
  }
  for (let k = 0; k < data.length; k += 4) {
    if (!data[k + 3]) data.fill(177, k, k + 3);
  }
  sprays = new T.DataTexture(new Uint8Array(data.buffer), 8 * w, h);
  sprays.colorSpace = T.SRGBColorSpace;
  sprays.generateMipmaps = true;
  sprays.magFilter = T.LinearFilter;
  sprays.minFilter = T.LinearMipmapLinearFilter;
  sprays.needsUpdate = true;
  return sprays;
}

// A distant ridge spans several hundred metres. Integrate extinction
// through the clearer air above the valley instead of fading the entire
// massif to a single colour at scene.fog.far. The same optical density
// drives its terrain and trees, including in the reflected camera.
function mountainAir() {
  const { uniform, output, mix, smoothstep: smooth, vec4, vec3, positionView,
    positionWorld, cameraPosition, attribute, diffuseColor } = T.TSL;
  const fallback = new T.Color('#aac4d8');
  const fog = uniform(fallback).onRenderUpdate(({scene}) => scene.fog?.color ?? fallback);
  const reach = uniform(443).onRenderUpdate(({scene}) => scene.fog?.far ?? 443);
  const column = attribute('hollow','float');
  const height = smooth(2,79,positionWorld.y.add(cameraPosition.y.mul(.39)));
  const d = positionView.length().div(reach);
  const opticalDepth = d.mul(d.mul(.52).add(.61)).mul(
    mix(1.04,.68,height).add(column.mul(.94)));
  const transmission = opticalDepth.negate().exp();
  const haze = fog.mul(mix(vec3(1.04,1.015,.96),vec3(.79,.91,1.08),height));
  // Diffuse light scattered back from the surrounding slopes. The valley
  // floor sees a smaller slice of sky than an exposed headwall.
  const bounce = diffuseColor.rgb.mul(fog).mul(height.mul(.29).add(.076));
  return material => {
    material.fog=false;
    material.outputNode=vec4(mix(haze,output.rgb.add(bounce),transmission),output.a);
  };
}

// Use the circumferential neighbours at roughly 5 m and 14 m. Sampling
// by metres instead of column count keeps the same gullies at lower LOD.
// Positive shelter indicates a hollow beneath the local horizon.
function weatherSlope(positions,colors,hollows,base,count,stride,noise) {
  const altitude = p => positions[3*p+1];
  for(let i=0;i<=count;i++)for(let j=0;j<stride;j++){
    const p=base+i*stride+j, x=positions[3*p],y=altitude(p),z=positions[3*p+2];
    const scale=count/(TAU*Math.hypot(x,z));
    const relief = m => {
      const k=max(1,Math.round(m*scale));
      const left=base+((i-k+count)%count)*stride+j, right=base+((i+k)%count)*stride+j;
      return (.5*(altitude(left)+altitude(right))-y)/m;
    };
    const hollow = smoothstep(.59*relief(5)+.41*relief(14),-.38,.42);
    const uphill = j+1<stride ? p+1 : p, downhill = j ? p-1 : p;
    const pitch = abs(altitude(uphill)-altitude(downhill))/max(.01,
      Math.hypot(positions[3*uphill]-positions[3*downhill],positions[3*uphill+2]-positions[3*downhill+2]));
    const ledge = 1-smoothstep(pitch,.84,2.9);
    const rain = noise(x*.069+18,z*.069);
    const run = noise(x*.021+32,z*.025-71);
    const erosion = noise(x*.153+y*.046,z*.167);
    const mist = 1-smoothstep(y+8*rain,5,58);
    hollows.push(mist*(.19+.47*hollow+.61*run));
    const turf = smoothstep(rain+.28*hollow,.41,.91)*ledge*(1-smoothstep(y+14*run,33,58));
    const shore = .39+.61*smoothstep(y,-.4,5.1);
    const cracks = .54+.4*rain+.42*erosion;
    const light = shore*cracks*(1.13-.43*hollow);
    const clay = smoothstep(run+.4*rain,.59,1.21);
    const sheltered = hollow*.42 + ledge*.58;
    // Snow collects in lee gullies and on sloping shelves, with exposed
    // rock on steeper faces and streaks of scree cutting the lower edge.
    const melt = y+32*(run-.5)+15*(erosion-.5)+23*(sheltered-.5);
    const snow = smoothstep(melt,57,85)*(.12+.88*ledge);
    const rock = light*(1-snow);
    colors.push(rock*(.198+.069*clay-.126*turf)+.738*snow,
      rock*(.218+.021*clay-.082*turf)+.803*snow,
      rock*(.248-.046*clay-.167*turf)+.864*snow);
  }
}

function forestBatch(rand) {
  const pos = [], colors = [], normals = [], uv = [], index = [], hollows=[];
  function plant(x, y, z, height, shade, pocket) {
    // Mixed stands, with deciduous crowns descending into sheltered
    // hollows. Keep a species consistent across the full branch volume.
    const deciduous=sin(.17*x+.088*z+1.47*sin(.19*z))+.83*pocket>.57&&y<27;
    const family=deciduous?[1,4,7]:[0,2,3,5,6];
    const turn=TAU*rand(),radius=height*(deciduous?.34+.227*rand():.126+.16*rand());
    const lean = height * (rand() - .42) * .24;
    const hue = rand(), k = shade * (.77 + .54 * rand());
    // Soften contrast across the channel before global sun and fog. This
    // keeps the second treeline in the same air as the ridge underneath.
    const air = smoothstep(Math.hypot(x, z), 99, 241);
    const red=k*(deciduous?.163+.142*hue:.061+.066*hue);
    const green=k*(deciduous?.273+.093*hue:.141+.069*hue),blue=k*(.095-.039*hue);
    const foot = .45 + .21 * air;
    for (let j = 0; j < 3; j++) {
      const a = turn + j * (Math.PI / 3) + (rand() - .5) * .27;
      const dx = radius * cos(a), dz = radius * sin(a);
      const top = height * (.87 + .13 * rand()), i = pos.length / 3;
      const tile=family[Math.floor(rand()*family.length)]/8;
      for (const side of [-1, 1]) {
        const xx = x + dx * side, zz = z + dz * side;
        const u = side === -1 ? tile : tile + .125;
        pos.push(xx, y, zz, xx + lean, y + top, zz);
        colors.push(red * foot + .042 * air, green * foot + .056 * air, blue * foot + .079 * air,
          red + .03 * air, green + .04 * air, blue + .083 * air);
        normals.push(side * cos(a) * .8, .6, side * sin(a) * .8,
          side * cos(a) * .6, .8, side * sin(a) * .6);
        uv.push(u, 0, u, 1);
        hollows.push(pocket,pocket*.93);
      }
      index.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
    }
  }
  function mesh() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setAttribute('hollow',new T.Float32BufferAttribute(hollows,1));
    g.setIndex(index);
    const material = new T.MeshLambertNodeMaterial({
      map: needleTexture(), alphaTest: .37, vertexColors: true, side: T.DoubleSide,
    });
    material.normalNode = T.TSL.normalViewGeometry;
    return new T.Mesh(g, material);
  }
  return { plant, mesh };
}

// Survey the inner ridge after drainage. The centres follow real vertices
// above the flood line and never move with the viewer. No parcel is used.
function foothills(pos, count, stride, bearing, seed) {
  const sites = [], rand = mulberry32(seed ^ 0xa5123);
  for (let i=0; i<2300 && sites.length<36; i++) {
    const cluster = i%9;
    const centre = (cluster+.47)*TAU/9;
    const a = centre + (rand()+rand()-1)*.331;
    if (abs(sin(a-bearing)) < .14) continue;
    const column = Math.floor(count * a/TAU);
    const row = 4+Math.floor(11*rand());
    const at = (dc, dr) => 3 * (((column+dc+count)%count)*stride + row+dr);
    const v = at(0,0), x=pos[v], y=pos[v+1], z=pos[v+2];
    if (y<2.1 || y>17 || sites.some(p=>Math.hypot(p.x-x,p.z-z)<10.45)) continue;
    const corners = [-5,5].flatMap(k=>[-2,2].map(j=>pos[at(k,j)+1]));
    const hi = max(...corners), lo = Math.min(...corners);
    if (hi-lo>5.6 || hi-y>3 || lo<-.8) continue;
    sites.push({x, z, y:max(y,.55*hi+.45*y), a:a+(rand()-.5)*.41, low:lo-2.3, v});
  }
  return sites;
}

// Solid volumes with separate shaded soffits, end walls and lit openings.
// A shared terrain batch and a corresponding reduction in distant sprays
// keep the same number of draws and the same upper bound on triangles.
function hillsideRoofs(sites, seed, pos, rgb, tex, indices, hollows) {
  const light=new Array(hollows.length).fill(0);
  const rand=mulberry32(seed ^ 0x7a291);
  for(const {x,y,z,a,low,v} of sites) {
    const dye=mulberry32(v^seed);
    const theta=a+(rand()<.46?Math.PI/2:0)+.28*(dye()-.5), c=cos(theta), s=sin(theta);
    const w=2.43+rand()*1.34,d=2.46+rand()*1.37;
    const h=(rand()<.71?5.21:3.03)+rand()*1.15, peak=h+w*(.46+.61*rand());
    const wall=rand()<.21?[.177,.116,.079]:rand()<.72?[.62,.536,.409]:[.49,.322,.203];
    const roof=rand()<.22?[.23,.104,.064]:[.074,.068,.063];
    const stone=[.215,.192,.164], dark=[.061,.041,.031], pane=[.052,.066,.075];
    const patina=.56+rand()*.47;
    const retired=dye()<.213, occupied=.23+.5*dye();
    const reach=.29+dye()*.52, stack=(dye()-.5)*2.86, rise=.18+.74*dye();
    const face=(tint,points,glow=0)=>{
      const first=pos.length/3;
      for (const [u,b,r] of points) {
        pos.push(x+c*u-s*r,y+b,z+s*u+c*r);
        const k=(b<0?.51:b===h?.64:1)*patina;
        rgb.push(k*tint[0],k*tint[1],k*tint[2]);
        tex.push((u+r)*.28,b*.23+r*.15);
        hollows.push(hollows[v/3]);
        // Shade the head and the shuttered side of each opening. Keep
        // the source on the same side of the room as its facade turns.
        const level=pos.length/3-first>2?.39:1;
        light.push(glow?glow*level*(.65+.49*sin(.73*x+.29*z+u*.91+r*.72)):0);
      }
      for(let k=2;k<points.length;k++)indices.push(first,first+k-1,first+k);
    };
    for(const f of [-1,1]) {
      const end=(b,r,q,l,t)=>[[f*b,l,f*r],[f*q,l,f*r],[f*q,t,f*r],[f*b,t,f*r]];
      const side=(b,r,q,l,t)=>[[f*r,l,-f*b],[f*r,l,-f*q],[f*r,t,-f*q],[f*r,t,-f*b]];
      for(const [plane,width,depth] of [[end,w,d],[side,d,w]]) {
        face(stone,plane(-width,depth,width,low-y,.31));
        face(wall,plane(-width,depth,width,.31,h));
        face(dark,plane(-width,depth+.025,width,h-.29,h));
        if(h>5)face(dark,plane(-width,depth+.038,width,2.69,2.892));
        for(const j of [-1,1])face(dark,plane(j*(width-.105)-.095,depth+.048,j*(width-.105)+.095,.26,h));
        const openings=dye()<.35?[-1,1]:[-1,0,1], spacing=.48+.21*dye();
        const breadth=.412+.279*dye();
        for(let k=0;k<(h>5?2:1);k++)for(const j of (k?openings:[-1,0,1])) {
          const u=j*width*spacing, level=.89+k*2.61;
          const entry=plane===end && j===0 && k===0;
          const l=level-.113*dye(),t=level+.89+.47*dye();
          const source=!entry && rand()<.51?.21+rand()*.96:0;
          const glow=!entry&&!retired&&dye()<occupied?.18+source*.67+.34*dye():0;
          // A hood and shutters make a dark reveal. A partly drawn
          // curtain changes the width of the actual emitting surface.
          face(dark,plane(u-breadth,depth+.078,u+breadth,entry?.25:l-.084,t+.14));
          if(entry)continue;
          const r=breadth*(dye()<.46?.13+.45*dye():.73);
          face(pane,plane(u-breadth*.736,depth+.105,u+r,l,t),glow*.74);
          if(glow)face(dark,plane(u-.093,depth+.134,u+.015,l,t));
        }
      }
      face(wall,[[-f*w,h,f*d],[f*w,h,f*d],[0,peak,f*d]]);
      const r=d+reach,b=w+.43, e=h-.43*(peak-h)/w;
      face(roof,[[0,peak,-f*r],[0,peak,f*r],[f*b,e,f*r],[f*b,e,-f*r]]);
      face(dark,side(-r,b,r,e-.19,e));
      for(const j of [-1,1]) {
        const p=[[0,peak-.16,f*r],[f*j*b,e-.16,f*r],[f*j*b,e,f*r],[0,peak,f*r]];
        face(dark,j>0?p:p.reverse());
      }
      const p=stack;
      face(stone,end(-.26,.3+f*p,.26,h-.23,peak+rise).map(([l,t,u])=>[l+.98,t,u]));
      face(stone,side(-.3,.26+f*.98,.3,h-.23,peak+rise).map(([l,t,u])=>[l,t,u+p]));
    }
    face(dark,[[.72,peak+rise,stack-.3],[.72,peak+rise,stack+.3],[1.24,peak+rise,stack+.3],[1.24,peak+rise,stack-.3]]);
  }
  return light;
}

// Broad broken shoulders, rather than a row of radial cones. The two
// orientations meet at creases. Smaller gullies are carried in the same
// tilted frame as their parent instead of running straight down the grid.
function massif(noise,x,z,ridge,h,band) {
  const skew=noise(x*.015+43,z*.015+32)-.5;
  const rake=noise(z*.031-11,x*.027+3)-.5;
  const u=.87*x+.49*z+13*skew+3*rake;
  const v=.87*z-.49*x+9*rake;
  const n=(m,k,b)=>noise(u*m+k,v*m*b+48)-.5;
  const serration=(f,k,stretch)=>.23-abs(n(f,k,stretch));
  const divide=serration(.0107,20,.47)+.36*serration(.023,14,1.1);
  const face=serration(.047,10,.54);
  const scree=serration(.115,2,.78)+.48*serration(.228,61,.85);
  const fault=.043*smoothstep(n(.021,8,1.28),-.091,.017);
  // Fractures become strongest on high faces. The slower envelope keeps
  // the mountain pass open even on the lowest tessellation.
  const high=smoothstep(h,.22,.64);
  // Long oblique strata continue across points of the divide. Vary
  // their dip over a catchment, not once per tooth on the skyline.
  const layer=u*.47+v*.192+31*skew;
  const slab=.61*sin(layer*.073+1.1)+.33*sin(layer*.151+.26)+.06*sin(layer*.56);
  const outcrop=.26*divide+.132*face+.071*scree+.7*fault-.024+.081*slab;
  const bench=smoothstep(ridge,.08,.88);
  // Flatten parts of the crest and let the flank break into buttresses.
  // Wind-eroded shelves are broad enough to retain a patch of snow.
  const benchWeight=.197+.316*smoothstep(rake,-.37,.27);
  // Change the strike of the ridge through each pass. Long buttresses
  // fan out into scree at the foot instead of a row of upright ribs.
  const talus=1.86*ridge-ridge*ridge*.86;
  const apron=.27+.19*sin(.028*u-.053*v+skew);
  const shoulder=h*((1-apron)*((1-benchWeight)*ridge+benchWeight*bench)+apron*talus);
  return shoulder+(.51+.59*high)*(band===1?.79:1)*outcrop*sqrt(ridge);
}

export function makeRanges(seed, tier) {
  const root = new T.Group(), noise = rockNoise(seed), low = tier === 'low';
  const rand = mulberry32(seed), forest = forestBatch(rand);
  const pos = [], rgb = [], tex = [], indices = [], crests = [], hollows = [];
  let sites=[];
  const bearing = (noise(13, 33) - .5) * .57;
  for (const [band, spec] of bands.entries()) {
    const [inner, outer, relief, segments, rows, quota] = spec;
    const count = low ? Math.floor(segments * .33) : segments;
    const steps = low ? Math.ceil(rows * .65) : rows;
    const base = pos.length / 3, stride = steps + 1;
    let trees = low ? Math.floor(.32 * quota) : quota;
    const wrap = 5 * Math.round((inner + outer) * Math.PI / 5);
    for (let i = 0; i <= count; i++) {
      const a = (i % count) / count * TAU, dx = sin(a), dz = -cos(a);
      const arc = (scale, offset) => noise(dx * scale + band * 53, dz * scale + offset);
      const waterway = abs(sin(a - bearing + .21 * sin(2 * a + band * 1.6)));
      const headland = smoothstep(waterway, .08, .83);
      const main = .64 * arc(3.7, 13) + .36 * arc(7.4, 67);
      const saddle = .204 * (arc(13.4, 84) - .5) + .08 * (arc(31.6, 23) - .5)
        + .049 * (arc(63.9, 115) - .5) + .018 * (arc(141.6, 26) - .5);
      const crest = .476 + .204 * (arc(6, 163) - .5) + .041 * (arc(19, 24) - .5);
      const edge = inner + (outer - inner) * arc(3.4, 77) * .16;
      const span = outer - edge;
      const shoulder=arc(2.3,174)*.61+arc(4.5,36)*.39;
      const broad=arc(1.91,133);
      const profile=band===0?.06+.25*headland+.65*(main-.4)+.69*(shoulder-.37):
        [.06,.143,.203][band]+.21*headland+.47*(main-.4)+.47*(shoulder-.37)+.36*(broad-.27);
      for (let j = 0; j <= steps; j++) {
        // More samples on the exposed escarpment, but preserve its reverse
        // slope and the completely submerged ends of each cross section.
        // Match the two tangents at the summit. The reverse face has fewer
        // rows, so crowd those rows nearer the crest to avoid a broad
        // averaged normal that catches sunlight along the entire skyline.
        const peak = Math.round(steps * .7);
        const f = j < peak ? crest * (1-(1-j/peak)**1.19)
          : crest + (1-crest)*((j-peak)/(steps-peak))**1.53;
        const r = edge + span * f, x = dx * r, z = dz * r;
        const s = f < crest ? f / crest : (1 - f) / (1 - crest);
        if (j === peak) crests.push(pos.length/3);
        const ridge = Math.pow(max(0, s), 1.26) * (1 + .068 * sin(s * Math.PI));
        // Narrow channels fork and veer down the face. Work in metres in
        // both axes, so the same angular crease cannot run from the top to
        // the water and no high-frequency ridge exceeds the sample density.
        const gully = noise(x * .033, z * .041 + 17) - .5;
        const run = arc(7.4, 32) - .5;
        const shift = (f-crest)*(9*run+8*gully);
        const px=x+dz*shift, pz=z-dx*shift;
        const flute = noise(px*.068+73,pz*.059-11)-.5;
        const fan = noise(px*.177+27,pz*.181-63)-.5;
        const ridgelet = 1-abs(2*noise(dx*21+f*run*2,dz*21+51*band+f*gully*2)-1);
        const incision = (-.032*ridgelet**3 + .009 + .035*flute + .025*fan)*(band?.66:1);
        const ledge = sin(7*f*Math.PI+3.4*arc(5,17)+gully)*(.002+.008*arc(9,3));
        // The incoming folds cross the coast obliquely. Sampling the
        // divide along meridians alone leaves vertical ribs when viewed
        // from the basin. Use metres in the plane of the massif instead.
        const foldX=x+.68*z+12*gully,foldZ=z-.37*x+6*flute;
        const fold=(scale,offset)=>.5-abs(noise(foldX*scale+offset,foldZ*scale)-.5)*2;
        const bluff=.334*fold(.014,3)+.158*fold(.039,83)+.046*fold(.093,12);
        const spur=saddle*ridge**5*.55+.21*gully*(1-ridge**2)+bluff;
        const dome=band===0?ridge*max(.024,profile+spur):
          massif(noise,x,z,ridge,max(.047,profile+saddle*.47+spur*.237),band);
        const y=relief*(dome+(incision+ledge)*sqrt(ridge))-4;
        // Project the cliff onto the local cylindrical wall. Cumulative
        // arc lengths diverge on neighbouring scree channels, stretching
        // a single rock layer into kilometres of horizontal striping.
        tex.push(wrap*i/count+2.1*arc(11,f*4),y*.84+(x*dx+z*dz)*.42);
        pos.push(x, y, z);
        if (j < steps && i < count) {
          const p = base + i * stride + j;
          indices.push(p, p + stride, p + 1, p + 1, p + stride, p + stride + 1);
        }
      }
    }

    drain(pos,base,count,stride);
    if(band>0){
      // Talus moves along the steepest neighbouring contour. Bound
      // each transfer and copy the seam before computing drainage tint.
      const elevation=new Float32Array(count*stride);
      for(let pass=0;pass<2;pass++){
        for(let i=0;i<count*stride;i++)elevation[i]=pos[3*(base+i)+1];
        for(let i=0;i<=count;i++)for(let j=1;j<steps;j++){
          const p=(i%count)*stride+j;
          const span=1+pass;
          const prev=elevation[(p+(count-span)*stride)%elevation.length];
          const next=elevation[(p+span*stride)%elevation.length];
          const mean=(next+prev)*.5;
          const delta=T.MathUtils.clamp(mean-elevation[p],-3.8,3.8);
          pos[3*(base+i*stride+j)+1]+=delta*(.36-.07*pass);
        }
      }
    }
    weatherSlope(pos,rgb,hollows,base,count,stride,noise);

    if (!low && band===0) {
      sites=foothills(pos,count,stride,bearing,seed);
      trees-=sites.length*37;
    }
    // Sample the actual triangles, not a second height function: larger
    // branches stay attached even as the low-detail tessellation changes.
    let planted = 0;
    for (let attempt = 0; planted < trees && attempt < trees * 12; attempt++) {
      const col = Math.floor(rand() * count), row = Math.floor(rand() * steps * .81);
      const p = 3 * (base + col * stride + row);
      const lower = rand() < .5;
      const a = lower ? p : p + 3 * (stride + 1), b = p + 3, c = p + 3 * stride;
      const t = sqrt(rand()), k = rand() * t;
      const point = axis => pos[a + axis] * (1 - t) + pos[b + axis] * k + pos[c + axis] * (t - k);
      const y = point(1);
      if (y < .5 || y > 53) continue;
      const x = point(0), z = point(2);
      if(band===0 && sites.some(q=> (q.x-x)**2+(q.z-z)**2 < 27))continue;
      const grove = noise(x * .068, z * .068) * .65 + noise(x * .17, z * .17) * .35;
      const run = Math.hypot(pos[b] - pos[c], pos[b + 2] - pos[c + 2]);
      const slope = abs(pos[b + 1] - pos[c + 1]) / run;
      const pocket=hollows[a/3]*(1-t)+hollows[b/3]*k+hollows[c/3]*(t-k);
      if (slope > 1.71 || grove+.083*pocket < .33 + rand() * .25 + slope * .095) continue;
      const shelter = noise(x * .037 - 13, z * .039 + 9) * (1 - smoothstep(y, 21, 42));
      const height = (.91 + 5.73 * rand()**1.49) * (.41 + .54 * grove + .63 * shelter)
        * (1 - smoothstep(y, 24, 56) * .69);
      forest.plant(x, y - height * .17, z, height, .59 + .73 * grove + .13 * shelter,pocket);
      planted++;
    }
  }
  const glints=hillsideRoofs(sites,seed,pos,rgb,tex,indices,hollows);
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(tex, 2));
  geometry.setAttribute('hollow',new T.Float32BufferAttribute(hollows,1));
  geometry.setAttribute('firelight',new T.Float32BufferAttribute(glints,1));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // Long triangles on the far side of a divide must not turn the
  // inward-facing ridge into a sunlit stripe. Match its visible shoulder.
  const normal = geometry.attributes.normal;
  const n = new T.Vector3(), shoulder = new T.Vector3();
  for (const k of crests) {
    shoulder.fromBufferAttribute(normal,k-1);
    n.fromBufferAttribute(normal,k).lerp(shoulder,.79).normalize();
    normal.setXYZ(k,n.x,n.y,n.z);
  }
  // Keep the measured rock texture at the waterline. Resolve the alpine
  // terrain into larger exposed faces and snow fields above the tree line.
  const stone = scanned(T, 'rock');
  const material = new T.MeshStandardNodeMaterial({
    map: stone.map, normalMap: stone.normalMap, normalScale: new T.Vector2(.63, .63),
    roughnessMap: stone.roughnessMap, vertexColors: true,
  });
  const { mix, smoothstep: smooth, materialColor, materialNormal, materialRoughness,
    normalViewGeometry, positionLocal, vec3, texture } = T.TSL;
  const distance = smooth(96, 296, positionLocal.xz.length());
  // Preserve measured grain and a second oblique layer at outcrop scale.
  // The elevation tint is a reflectance. Modulate around unity instead of
  // multiplying it by another near-black reflectance in deep shade.
  const slopeUV=positionLocal.xz.mul(.043).add(positionLocal.y.mul(T.TSL.vec2(.017,.036)));
  const stratum=texture(stone.map,slopeUV).g;
  const breaks=texture(stone.map,positionLocal.xy.mul(.082).sub(slopeUV.yx)).g;
  const coarse = smooth(.047,.33,stratum.mul(.65).add(breaks.mul(.35)));
  // Metre-space projection across the two cliff aspects. A steep
  // escarpment can span many more metres vertically than in the map.
  const aspect=T.TSL.normalLocal.x.abs().div(T.TSL.normalLocal.xz.length().max(.12));
  const f=positionLocal.y.mul(.065).add(positionLocal.x.mul(.018)).sub(positionLocal.z.mul(.014))
    .add(T.TSL.sin(positionLocal.x.mul(.116).add(positionLocal.z.mul(.086))).mul(.113));
  const a=texture(stone.map,T.TSL.vec2(positionLocal.x.mul(.057),f)).g;
  const b=texture(stone.map,T.TSL.vec2(positionLocal.z.mul(.057),f)).g;
  const fracture=mix(a,b,smooth(.21,.947,aspect));
  const detail=materialColor.g.mul(.42).add(fracture.mul(2.18)).add(.69);
  material.colorNode = vec3(detail.mul(coarse.mul(.86).add(.673)).min(1.53));
  material.normalNode = mix(materialNormal, normalViewGeometry, distance.mul(.73).add(.23)).normalize();
  material.roughnessNode = mix(materialRoughness, .91, .74);
  if(sites.length) {
    const lamps=T.TSL.uniform(0).onRenderUpdate(({scene})=>scene.fog?.color.g<.11?.61:0);
    material.emissiveNode=vec3(1,.456,.161).mul(T.TSL.attribute('firelight','float')).mul(lamps);
  }
  const trees=forest.mesh(), air=mountainAir();
  air(material);
  air(trees.material);
  root.add(new T.Mesh(geometry, material),trees);
  return root;
}

// Bed real, UV-preserving rock meshes in the inward slopes. Each scan spans
// a strip of the terrain rather than a camera bearing. Its free boundaries
// turn into the hillside, never into the sky, a street or a buildable cell.
export function bedrock(root,scan,band,seed) {
  const terrain=root.children[0].geometry.attributes.position;
  const [, , ,cols,rows]=bands[band];
  const stride=rows+1,peak=Math.round(.7*rows);
  const base=bands.slice(0,band).reduce((v,[,,,n,r])=>v+(n+1)*(r+1),0);
  const random=mulberry32(seed+7043*band);
  const position=[],shade=[],humidity=[],tex=[],ids=[];
  const count=band===2?13:18;
  const src=scan.attributes.position,uv=scan.attributes.uv;
  scan.computeBoundingBox();
  const {min,max:hi}=scan.boundingBox;
  const offset=(i,j)=>base+((i%cols+cols)%cols)*stride+j;
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3(),d=new T.Vector3();
  const here=new T.Vector3(),tangent=new T.Vector3(),rise=new T.Vector3(),normal=new T.Vector3();
  for(let l=0;l<count;l++){
    const col=Math.round((l+.23+random()*.54)*cols/count);
    const start=(.06+.32*random())*peak, finish=(.75+.245*random())*peak;
    const top=terrain.getY(offset(col,peak));
    if(top<(band===2?21:6))continue;
    const span=(.29+.62*random())*cols/count;
    const strength=(band===2?7.46:5.11)*(.84+.42*random());
    const first=position.length/3,tint=.78+random()*.38;
    for(let k=0;k<src.count;k++){
      const u=(src.getX(k)-min.x)/(hi.x-min.x),v=(src.getY(k)-min.y)/(hi.y-min.y);
      const rake=.147*(v-.5)+.036*sin(7*v+l)+.019*sin(23*v+.17*l);
      const x=col+span*(u-.5+rake),y=start+(finish-start)*v;
      const i=Math.floor(x),j=Math.floor(y),f=x-i,g=y-j;
      a.fromBufferAttribute(terrain,offset(i,j));b.fromBufferAttribute(terrain,offset(i+1,j));
      c.fromBufferAttribute(terrain,offset(i,j+1));d.fromBufferAttribute(terrain,offset(i+1,j+1));
      if(f+g<1){
        tangent.subVectors(b,a);rise.subVectors(c,a);
        here.copy(a).addScaledVector(tangent,f).addScaledVector(rise,g);
      }else{
        tangent.subVectors(d,c);rise.subVectors(d,b);
        here.copy(d).addScaledVector(tangent,f-1).addScaledVector(rise,g-1);
      }
      const angle=x*TAU/cols;
      normal.set(-sin(angle),.58,cos(angle)).normalize();
      const boundary=smoothstep(Math.min(u,1-u,v,1-v),.015,.22);
      const exposed=(src.getZ(k)-min.z)/(hi.z-min.z);
      const fractured=.14*sin(13*u+v*19+.7*l)+.05*sin(37*v+17*u);
      const delta=boundary*(.49+.67*exposed+fractured)-.41;
      here.addScaledVector(normal,strength*delta);
      position.push(...here.toArray());
      const light=tint*(.56+.56*boundary)*(.71+.41*v);
      shade.push(.81*light,.887*light,.984*light);
      humidity.push((1-smoothstep(here.y,5,58))*(.24+.29*(1-boundary)));
      tex.push(uv.getX(k),uv.getY(k));
    }
    for(const k of scan.index.array)ids.push(first+k);
  }
  const geo=new T.BufferGeometry();
  for(const [name,size,data] of [['position',3,position],['uv',2,tex],['color',3,shade],['hollow',1,humidity]])
    geo.setAttribute(name,new T.Float32BufferAttribute(data,size));
  geo.setIndex(ids);geo.computeVertexNormals();
  return geo;
}

export async function exposeRock(root,seed,tier,signal){
  if(tier!=='high')return;
  const {loadGltfCached}=await import('../objects/gltf-loader.js');
  const loader=new T.TextureLoader();
  const folder='art-desk/assets/showcase/haven/';
  await Promise.all(['rock_face_01','mountainside'].map(async(name,i)=>{
    const asset=await loadGltfCached(folder+name+'.glb');
    if(signal.aborted)return;
    const maps=[];
    let mesh;
    try {
      const files=await Promise.allSettled(['diff','nor_gl','arm'].map(async(slot,k)=>{
        const t=await loader.loadAsync('/'+folder+name+'_'+slot+'_1k.jpg');
        t.flipY=false;t.anisotropy=4;
        if(!k)t.colorSpace=T.SRGBColorSpace;
        maps[k]=t;
      }));
      if(signal.aborted)return;
      const missing=files.find(f=>f.status==='rejected');
      if(missing)throw missing.reason;
      const shape=bedrock(root,asset.scene.children[0].geometry,i+1,seed);
      const rock=new T.MeshStandardNodeMaterial({map:maps[0],normalMap:maps[1],
        roughnessMap:maps[2],vertexColors:true,normalScale:new T.Vector2(.71,.71)});
      // The mountain scan is stretched to fit a different escarpment.
      // Keep its mineral colour at low frequency and resolve the fractures
      // in metres, using the same tile as the terrain beneath it.
      if(name==='mountainside'){
        const {normalLocal,positionLocal,texture,materialNormal,
          normalViewGeometry,mix}=T.TSL;
        const tile=scanned(T,'rock').map, q=positionLocal.mul(.074);
        const axis=normalLocal.pow2().pow2();
        const w=axis.div(axis.x.add(axis.y).add(axis.z).max(.001));
        const tone=texture(tile,q.zy).g.mul(w.x).add(texture(tile,q.xz).g.mul(w.y))
          .add(texture(tile,q.xy).g.mul(w.z));
        const diffuse=texture(maps[0],T.TSL.uv()).bias(2.1).rgb;
        rock.colorNode=diffuse.mul(tone.mul(3.1).add(.655).clamp(.69,1.55));
        rock.normalNode=mix(materialNormal,normalViewGeometry,.64).normalize();
      }
      mountainAir()(rock);
      rock.addEventListener('dispose',()=>maps.forEach(t=>t.dispose()));
      mesh=new T.Mesh(shape,rock);
      mesh.name=name;
      root.add(mesh);
    }finally{
      if(!mesh)maps.forEach(t=>t.dispose());
    }
  }));
}

// Route a rainfall pulse down the measured slopes. The azimuth samples
// are closer together than the radial ones. Compare gradients per metre,
// then spread part of each cut across its banks. No water crosses a saddle
// uphill. The last meridian duplicates the first only for the UV seam.
function drain(pos,base,count,stride) {
  const total=count*stride, start=base*3+1;
  const flow=new Float32Array(total).fill(1), bed=new Float32Array(total);
  const at=i=>pos[start+i*3];
  const order=Uint32Array.from({length:total},(_,i)=>i);
  order.sort((i,j)=>at(j)-at(i));
  const column=(i,delta)=>(i+total+delta*stride)%total;
  for(const i of order){
    const h=at(i),j=i%stride;
    if(h<=0||!j||j===stride-1)continue;
    const x=start+3*i;
    let best=0,sink=-1;
    for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
      if(!dx&&!dz)continue;
      const k=column(i,dx)+dz, y=start+3*k;
      const len=Math.sqrt((pos[x-1]-pos[y-1])**2+(pos[x+1]-pos[y+1])**2);
      const grade=(h-at(k))/max(.1,len);
      if(grade>best){best=grade;sink=k;}
    }
    if(sink>=0)flow[sink]+=flow[i];
    const discharge=Math.log1p(flow[i]-1);
    bed[i]=Math.min(4.8,.73*discharge*sqrt(best))*smoothstep(h,1,13);
  }
  for(let i=0;i<total;i++){
    const a=column(i,-1), b=column(i,1), c=column(i,-2), d=column(i,2);
    pos[start+3*i]-=.46*bed[i]+.29*(bed[a]+bed[b])+.13*(bed[c]+bed[d]);
  }
  for(let j=0;j<stride;j++)pos[start+3*(total+j)]=at(j);
}
