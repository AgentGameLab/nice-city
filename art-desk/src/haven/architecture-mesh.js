import { stackMouth } from './hearth-smoke.js';
import { wrapLength } from './surfaces.js';
import { limewash } from './limewash.js';
import { floralMaterial } from './botany-planter.js';

// Emit the static structure directly into one indexed buffer per finish.
// The working coordinates are metres. Each façade uses its outward normal as local +z.
export const TAU = 2 * Math.PI;
export const BOTH = [-1, 1];
const length = ([x,y,z]) => Math.hypot(x,y,z);
const sub = (a,b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const cross = ([x,y,z],[a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a];
const scale = ([x,y,z],s) => [x*s,y*s,z*s];

// Dyed wool with repeating lozenges, a stepped selvedge and a worn centre.
// Built once for this strip of cloth, with mipmaps for long views down the hall.
function runner(T) {
  const w=256,h=512, data=new Uint8Array(w*h*4);
  const palette=[[106,49,35],[166,104,55],[51,61,56],[196,153,97],[53,34,26]];
  const zig=(k,n)=>Math.abs((k%n)-n/2);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const u=Math.abs(x-w/2),v=Math.abs(y-h/2);
    const edge=Math.min(w/2-u,h/2-v);
    const band=u+zig(y,128);
    let dye=0;
    if(edge<5) dye=4;
    else if(edge<8 || (edge>29 && edge<32)) dye=3;
    else if(edge<30) {
      const d=Math.abs(edge-18)+zig(u+v-edge,19);
      dye=d<3?0:d<6?3:d<9?1:2;
    } else if(band<73) {
      const d=band+Math.floor(zig(u+v,16)*.7);
      dye=d<9?2:d<24?3:d<43?2:d<50?1:d<54?4:d<66?0:1;
    } else {
      const d=zig(x,32)+zig(y,32);
      dye=d<4?3:d<7?1:d>28?4:0;
    }
    const i=(x+y*w)*4;
    const weave=.82+((x^y)&1)*.14+.09*Math.sin(x*13+y*11)+.089*Math.cos(y*.27);
    const fade=.24*Math.max(0,1-u/85);
    for(let j=0;j<3;j++) data[i+j]=weave*((1-fade)*palette[dye][j]+fade*palette[3][j]);
    data[i+3]=255;
  }
  const map=new T.DataTexture(data,w,h);
  map.colorSpace=T.SRGBColorSpace;
  map.generateMipmaps=true;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.magFilter=T.LinearFilter;
  map.anisotropy=8;
  map.repeat.set(1/1.73,1/3.55);
  map.needsUpdate=true;
  const material=new T.MeshStandardMaterial({map,vertexColors:true,roughness:1});
  // This texture belongs to the runner, unlike the shared surface scans.
  material.addEventListener('dispose',()=>map.dispose());
  return material;
}

// Reuse the samples across buildings, but keep the GPU resources owned by
// each material. Retiring a plot must never dispose another plot's glazing.
const finishes=new Map();
function handFinish(T,slot,peel=false) {
  const glass=slot==='glass', brass=slot==='brass', glaze=slot==='glaze';
  const size=128,key=glass?'glass':'grain';
  if(!finishes.has(key)) {
    const data=new Uint8Array(size*size*4);
    for(let i=0;i<size*size;i++) {
      const x=i%size,y=Math.floor(i/size),u=TAU*x/size,v=TAU*y/size;
      const grain=Math.sin(x*17.41+y*31.73+Math.cos(x*y*13.81)*7);
      if(glass) {
        // Slowly wandering ripples from the draw, with fine parallel cords.
        const wave=1.7*Math.cos(3*v-u)+.8*Math.sin(5*u-2*v);
        const warp=2*u+v+.57*Math.cos(3*v)+wave;
        data.set([128+11*Math.sin(warp)+4*Math.cos(19*u+v+wave)+grain,
          128+8*Math.sin(v*2-u+.86*wave)+3*Math.sin(warp)+grain,252,255],i*4);
      } else {
        const spots=Math.sin(6*u+4*v+Math.sin(17*v-2*u))*Math.cos(4*v-5*u);
        const value=225+11*grain+17*spots-29*Math.max(0,Math.cos(51*v+u)-.9)*10;
        data.set([value,value,value,255],i*4);
      }
    }
    finishes.set(key,data);
  }
  const map=new T.DataTexture(finishes.get(key),size,size);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.repeat.setScalar(glass?.62:4.35);
  map.minFilter=T.LinearMipmapLinearFilter;
  map.magFilter=T.LinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  const properties=glass?{
    normalMap:map,roughness:.076,metalness:.032,transparent:true,opacity:.172,
    depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
  }:{
    map,roughnessMap:map,roughness:brass?.389:glaze?.247:.696,metalness:brass?.73:0,
  };
  const Finish=(glass||peel) && T.MeshStandardNodeMaterial && T.TSL ? T.MeshStandardNodeMaterial : T.MeshStandardMaterial;
  const material=new Finish({vertexColors:true,...properties});
  if(glass && material.isNodeMaterial){
    const {normalViewGeometry,positionViewDirection,texture,uv}=T.TSL;
    // Thin drawn panes transmit the room straight on. The reflections
    // at grazing incidence have a longer path through dust and ripples.
    const rim=normalViewGeometry.dot(positionViewDirection).abs().oneMinus().pow(4);
    const deposit=texture(map,uv().mul(.67)).g.sub(.5);
    material.opacityNode=rim.mul(.68).add(.114).add(deposit.mul(.47)).clamp(.07,.88);
  }
  material.addEventListener('dispose',()=>map.dispose());
  return material;
}

export function workshopMesh(T, h, surface) {
  const group = new T.Group();
  group.name = h.kind;
  const lights = group.userData.lights = [];
  const localEmitters = group.userData.localEmitters = [];
  const colliders = group.userData.colliders = [];
  const block = (minX,maxX,minZ,maxZ) => colliders.push({minX,maxX,minZ,maxZ});
  let state = h.seed >>> 0;
  function rand(lo=0,hi=1) {
    state = (Math.imul(1664525,state) + 1013904223) >>> 0;
    return lo + (hi-lo)*state/4294967296;
  }

  const batches = new Map();
  const endGrain=new Map();
  // One phase for an oil lamp, its shade and all the walls it lights.
  // Cold openings never pulse. Keep the window batch and its vertices static.
  const rooms=[];
  function lamplit(phase,draw) {
    const first=(batches.get('window')?.positions.length||0)/3;
    draw();
    const end=(batches.get('window')?.positions.length||0)/3;
    if(end>first)rooms.push({first,end,phase});
  }
  const flames=[];
  function flicker(foot,phase,draw,slot='lit',drift=0) {
    const first=batches.get(slot)?.positions.length || 0;
    draw();
    const end=batches.get(slot).positions.length;
    flames.push({first,end,base:origin[1]+foot,phase,slot,drift});
  }
  const colors = new Map();
  function rgb(value) {
    if (typeof value === 'number') return [value,value,value];
    if (Array.isArray(value)) return value;
    if (!colors.has(value)) colors.set(value, new T.Color(value).toArray());
    return colors.get(value);
  }

  let origin = [0,0,0], c = 1, s = 0;
  const place = ([x,y,z]) => [origin[0]+x*c+z*s,origin[1]+y,origin[2]+z*c-x*s];
  function at(x,y,z,yaw,draw) {
    const prev = [origin,c,s];
    origin = place([x,y,z]);
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    [c,s] = [c*cos-s*sin,s*cos+c*sin];
    draw();
    [origin,c,s] = prev;
  }

  // Weathering noise belongs to each object's local coordinates. No clock,
  // parcel ID or camera dependence, including after a placement is rotated.
  const seed=h.seed??0;
  const season = (seed%997)*.18;
  function weather(x,y,z,slot) {
    const salt = y<.8 ? Math.max(0,1-y/.8) : 0;
    const wash = .34*Math.sin(1.91*x+.81*z+season)+.48*Math.sin(2.64*z-1.3*y+season)
      +.179*Math.cos(5.91*x-3.3*z+1.87*y);
    const streak = Math.cos(8.97*(x+.739*z)+.34*y+season);
    const stain=Math.max(0, .64*wash+.22*streak+.37*salt);
    const factor=slot==='wall'?.39:.25;
    return [1-factor*stain,1-factor*.81*stain,1-factor*1.13*stain];
  }

  // UVs follow the member's long axis, so end grain does not run across a brace.
  // Supply corner weights for undercuts, projecting eaves and furniture contacts.
  function face(slot, shade, points, weights, offset=0, uvAt) {
    let batch = batches.get(slot);
    if (!batch) {
      batch = {positions:[],uv:[],colors:[],indices:[]};
      batches.set(slot,batch);
    }
    const {positions,uv,colors,indices} = batch;
    const base = positions.length/3;
    const p0 = points[0], u = sub(points[1],p0), w = length(u);
    // A masonry scan has horizontal courses. Unlike the grain of long timber
    // members, they must not follow the tallest axis of a pier or chimney.
    if(!uvAt && slot==='glass'){
      const [a,b,c]=place(points[0]);
      const roll=+Math.sin(5.37*a+6.11*c+season);
      uvAt=([x,y,z])=>[x+.43*z+.17*y*roll+a*1.27+b,y+c-.079*roll*x+season];
    }
    if(!uvAt && slot==='grit') {
      // A dressed face in the small rubble course may have the same
      // dimensions as its neighbour. They are cut from different rock.
      const [x,y,z]=place(p0);
      offset+=.76*Math.sin(7.91*x-4.03*y+z+season)+.49*Math.sin(z*6.43-x*.31+season);
    }
    if(!uvAt && slot==='wall') {
      const [x,y,z]=cross(u,sub(points[2],p0));
      if(Math.hypot(x,z)>Math.abs(y)) {
        // Map in the workshop frame. A translated bay must still move
        // across the coat even if its own local points start at zero.
        const nx=x*c+z*s,nz=z*c-x*s,wall=Math.hypot(nx,nz);
        uvAt=p=>{
          const [a,b,d]=place(p);
          return [(a*nz-d*nx)/wall+season,b+season*.81];
        };
      }
    }
    if(!uvAt && (slot==='stone'||slot==='ashlar')) {
      const [nx,ny,nz]=cross(u,sub(points[2],p0)),lateral=Math.hypot(nx,nz);
      // Unit-length tangent and binormal even on a pitched face. A plain
      // x/y projection smears courses on the bearings of a shallow arch.
      if(lateral>.00000001) {
        const norm=Math.hypot(lateral,ny);
        // Decide the cut of each stone in building space, even when the
        // same window bay has been placed facing a different direction.
        const [a,b,c]=place(p0);
        const cut=Math.sin(a*2.47+c*3.52+b*.911+season);
        const scale=.92+.184*cut;
        uvAt=([x,y,z])=>[(x*nz-z*nx)/lateral*scale+offset+.91*cut+season,
          (lateral*y-ny*(x*nx+z*nz)/lateral)/norm+.24*cut];
      }
    }
    const [r,g,b] = rgb(shade);
    for (let i=0; i<points.length; i++) {
      const p = place(points[i]);
      const a = weights ? weights[i] : 1;
      positions.push(...p);
      if(!Array.isArray(a) && (slot==='wall' || slot==='stone' || slot==='ashlar' || slot==='wood' || slot==='grit')) {
        const [l,m,n]=weather(...p,slot);
        colors.push(r*a*l,g*a*m,b*a*n);
      } else if (Array.isArray(a)) colors.push(r*a[0],g*a[1],b*a[2]);
      else colors.push(r*a,g*a,b*a);
      if (uvAt) uv.push(...uvAt(points[i],i));
      else if (i<2) uv.push(offset+i*w,offset*.39);
      else {
        const v = sub(points[i],p0);
        uv.push(offset+(u[0]*v[0]+u[1]*v[1]+u[2]*v[2])/w, offset*.39+length(cross(u,v))/w);
      }
    }
    for (let j=2; j<points.length; j++) indices.push(base,base+j-1,base+j);
  }

  // Smooth a swept profile without rounding adjoining cut edges or end caps.
  function curvedFace(slot,shade,points,normals,weights,uvAt,scorch) {
    face(slot,shade,points,weights,0,uvAt);
    const batch=batches.get(slot), first=batch.positions.length/3-points.length;
    if(scorch) (batch.scorched??=[]).push([first,scorch]);
    normals.forEach(([x,y,z],i)=>{
      (batch.curved??=[]).push([first+i,x*c+z*s,y,z*c-x*s]);
    });
  }

  // Solid cut from a convex outline drawn counterclockwise on a front elevation.
  function slab(slot,shade,profile,z,depth,ao=1,phase=z,ends) {
    if(slot==='wood'||slot==='plank'){
      const [a,b,c]=place([profile[0][0],profile[0][1],z]);
      phase+=2.11*Math.sin(a*3.11+b*2.12+season)+1.62*Math.cos(c*7.71-a*6.48);
    }
    const front = profile.map(([x,y])=>[x,y,z+depth/2]);
    const back = profile.map(([x,y])=>[x,y,z-depth/2]);
    face(slot,shade,front,undefined,phase);
    for (let i=0; i<front.length; i++) {
      // Adjacent lengths of a continuous arch share the same radial cut.
      if (ends && ((i===0 && !ends[0]) || (i===2 && !ends[1]))) continue;
      const j = (i+1)%front.length;
      face(slot,shade,[front[j],front[i],back[i],back[j]],[1,1,ao,ao],phase);
    }
    face(slot,shade,back.reverse(),undefined,phase);
  }

  // A constant section between two points. Chamfers catch grazing light on close
  // joinery. The thin muntins share the cheaper square section.
  function beam(slot,shade,start,end,width,depth=width,bevel=0,contact=.88) {
    const axis = sub(end,start), size = length(axis);
    const u = scale(axis,1/size);
    let v = cross(Math.abs(u[2])>.999 ? [0,1,0] : [0,0,1],u);
    v = scale(v,1/length(v));
    const n = cross(u,v), w = width/2, d = depth/2, k = Math.min(w*.8,d*.8,bevel);
    const profile = k
      ? [[-w+k,-d],[w-k,-d],[w,-d+k],[w,d-k],[w-k,d],[-w+k,d],[-w,d-k],[-w,-d+k]]
      : [[-w,-d],[w,-d],[w,d],[-w,d]];
    const cut = p => profile.map(([a,b]) => [
      p[0]+v[0]*a+n[0]*b, p[1]+v[1]*a+n[1]*b, p[2]+v[2]*a+n[2]*b,
    ]);
    const a = cut(start), b = cut(end);
    const off = start[0]+start[1]*.75+start[2]*.63;
    // Run one cut of the scan over a projecting sill, including the bevel.
    // Start the seam at the back bed. Bay-local origins often coincide.
    const sill=slot==='stone' && k>0 && axis[0]>0 && axis[1]===0 && axis[2]===0;
    let strip,cap;
    if(sill){
      const [x,y,z]=place(start);
      const phase=x*4.73+y*8.07-z*3.96+season;
      const u0=.87*Math.sin(phase),v0=.74*Math.cos(phase*1.71);
      const arc=[0];
      profile.forEach(([s,t],i)=>{
        const [a,b]=profile[(i+1)%profile.length];
        arc.push(arc[i]+Math.hypot(s-a,t-b));
      });
      strip=i=>(_,q)=>[u0+(q===0||q===3?size:0),v0-arc[i+Number(q>=2)]];
      // Open the short ends about the two vertical front edges.
      cap=right=>([,a,b])=>[u0+(right?size:0)+(right?1:-1)*(d+start[2]-b),
        v0-arc[4]+a-start[1]-(w-k)];
    }
    for (let i=0; i<a.length; i++) {
      const j = (i+1)%a.length;
      face(slot,shade,[b[i],a[i],a[j],b[j]],[1,contact,contact,1],off,strip?.(i));
    }
    face(slot,shade,a.reverse(),undefined,off,cap?.(false));
    face(slot,shade,b,undefined,off+size,cap?.(true));
    if((slot==='wood'||slot==='plank')&&T.TSL&&Math.min(w,d)>.023) {
      // Crosscuts expose the rings. Register local tangent coordinates on
      // both ends; the two ends share the same eccentric heartwood.
      if(!endGrain.has(slot))endGrain.set(slot,[]);
      const start=batches.get(slot).positions.length/3-2*a.length;
      const u=.54*w*Math.sin(off*18),v=.61*d*Math.cos(off*37);
      const rows=endGrain.get(slot);
      profile.forEach(([x,y],i)=>{
        const coord=[x+u,y+v,.88+.16*Math.cos(off*9)];
        rows.push([start+a.length-1-i,...coord],[start+a.length+i,...coord]);
      });
    }
  }
  function box(slot,shade,x,y,z,w,h,d,bevel=0,contact=.88) {
    if (h>w && h>=d) beam(slot,shade,[x,y-h/2,z],[x,y+h/2,z],w,d,bevel,contact);
    else if (d>w) beam(slot,shade,[x,y,z-d/2],[x,y,z+d/2],w,h,bevel,contact);
    else beam(slot,shade,[x-w/2,y,z],[x+w/2,y,z],h,d,bevel,contact);
  }

  // A dressed, weathered block. The vertical sides share one continuous
  // strip of rock around all four corners. Place the UV seam at the back.
  // The largest losses are at the arris, not on the undamaged face.
  function cutStone(shade,x,y,z,w,h,d,bevel) {
    const [a,b,c]=place([x,y,z]);
    const phase=season+13.42*a-4.76*b+6.97*c, k=Math.min(w*.19,d*.19,bevel);
    const l=x-w*.5,r=x+w*.5,front=z+d*.5,back=z-d*.5;
    const shape=[[l+k,back],[l,back+k],[l,front-k],[l+k,front],
      [r-k,front],[r,front-k],[r,back+k],[r-k,back]];
    // Sample two independent offsets. Tying vertical stone placement
    // linearly to the course height repeats the same fossil up a jamb.
    const width=[0],bias=.7*Math.cos(7.819*phase);
    const u0=.825*Math.sin(3.71*phase+4.27*b+1.71*a),v0=.825*Math.cos(1.671*phase-7.73*c);
    const tilt=.61*Math.sin(4.156*phase);
    const map=(u,v)=>[u0+u*Math.cos(tilt)+v*Math.sin(tilt),v0+v*Math.cos(tilt)-u*Math.sin(tilt)];
    for(let i=0;i<8;i++){
      const [u,v]=shape[i],[s,t]=shape[(i+1)%8];
      width.push(width[i]+Math.hypot(u-s,v-t));
    }
    const row=level=>shape.map(([u,v],i)=>{
      const weather=.5+.5*Math.cos(phase*2.301+i*1.466);
      const chip=level===1?k*weather*.104:k*(.1+.31*weather+.32*Math.sin(phase+13*i+level*2)**8);
      const drill=level===1?(.218*bias+.126*Math.cos(i*1.97+phase))*h:
        (level-1)*(h*.5-Math.min(h*.062,.41*chip));
      return [u+Math.sign(x-u)*chip,y+drill,v+Math.sign(z-v)*chip];
    });
    const layers=[row(0),row(1),row(2)];
    // Matching coordinates on both sides of a chipped corner avoid a
    // jump in normal and roughness as the eye moves past it.
    for(let i=0;i<8;i++)for(let j=0;j<2;j++){
      const r=(i+1)%8,p=layers[j],q=layers[j+1];
      const tone=(i%2?.922:1)*(.936+.101*Math.cos(phase+1.82*i));
      face('grit',shade,[p[i],p[r],q[r],q[i]],j?[tone,tone,.914,1]:[.577,.613,tone,tone],
        0,([,h],v)=>map(width[i+Number(v===1||v===2)],h-y));
    }
    face('grit',shade,layers[0].slice().reverse(),undefined,0,([u,,v])=>[u+phase*.53,v]);
    face('grit',shade,layers[2],undefined,0,([u,,v])=>[u+phase*.53,v]);
  }

  // Finish a masonry stack with a charred upper course below the cap.
  function flue(x,base,top,z,width,depth,mouth) {
    // Record the outlet in building coordinates, including inset rooms.
    // Houses without a lit hearth remain cold.
    if(mouth && (h.kind!=='house'||Math.sin(seed*2.421)>.12)) {
      group[stackMouth]={at:place(mouth),phase:(seed%871)*.719};
    }
    const step=(top-base)/5;
    box('stone',.46,x,(base+top)/2,z,width-.031,top-base,depth-.031);
    for(let i=0;i<5;i++) {
      box('stone',[.71,.93,.85,.78,.49][i],x,base+step*(i+.5),z,
        width+.009*(i%2),step-.008,depth-.01*(i%2),.014,.65);
    }
  }

  // Turned ware, columns, roof drums and bells. The profile runs bottom to top.
  function turn(slot,shade,x,y,z,profile,sides=12,phase=0,cap=true,smooth=slot==='glaze') {
    const rings = profile.map(([height,radius])=>Array.from({length:sides},(_,i)=>{
      const a=phase+TAU*i/sides;
      return [x+radius*Math.sin(a), y+height, z+radius*Math.cos(a)];
    }));
    // Turned stone is unwrapped along its real meridian. In particular a
    // near-horizontal shoulder may be several times wider than its rise.
    let station=0;
    const spun=slot==='brass'&&(h.kind==='organ'||h.kind==='beacon');
    const courses=slot==='ashlar'||slot==='grit'?wrapLength(slot,TAU*profile.reduce((n,row)=>n+row[1],0)/profile.length):0;
    // Wrap the machining lines once around the mandrel. Each pipe and
    // ferrule picks up its own range on the polishing cloth.
    const spindle=spun?13.34*x+2.289*z+y*7.139+profile[0][0]*41:0;
    // The longest barrel stays within one length of sheet. Keep the
    // angular seam closed as each blank takes a different cut of it.
    const polish=spun?.469+.071*Math.cos(spindle):0;
    const bias=spun?.32*Math.sin(1.74*spindle+.67):0;
    for (let r=1;r<rings.length;r++) {
      const around=Math.PI*(profile[r][1]+profile[r-1][1]);
      const advance=(courses||spun) ? (spun?polish:courses/Math.max(around,.01))*
        Math.hypot(profile[r][0]-profile[r-1][0],profile[r][1]-profile[r-1][1]) : 0;
      const low=rings[r-1], high=rings[r], a=profile[r-1][2]??1, b=profile[r][2]??1;
      for (let i=0;i<sides;i++) {
        const j=(i+1)%sides;
        const lathe=spun ? (_,k)=>{
          const t=(i+Number(k===1||k===2))/sides;
          const along=station+(k>1?advance:0);
          return [t+spindle+bias*along,spindle*.423+along+.009*Math.sin(t*TAU+spindle)];
        } : courses ? (_,k)=>[
          (i+Number(k===1||k===2))*courses/sides+season,y+station+(k>1?advance:0)
        ]:undefined;
        face(slot,shade,[low[i],low[j],high[j],high[i]],[a,a,b,b],x+i*TAU*profile[r][1]/sides,lathe);
      }
      station+=advance;
      if (smooth || slot==='pottery' || slot==='brass' || slot==='glaze') {
        const batch=batches.get(slot);
        const dh=profile[r][0]-profile[r-1][0],dr=profile[r][1]-profile[r-1][1];
        const theta=phase+Math.atan2(s,c);
        const size=Math.hypot(dh,dr);
        const normal=[dh/size,-dr/size];
        const section={first:batch.positions.length/3-4*sides,theta,sides,foot:normal,lip:normal};
        if(smooth && r>1) {
          const prev=batch.turned.at(-1);
          const [u,v]=prev.lip,[a,b]=normal;
          // Smooth the shoulders, while retaining the sharp cut of a rim.
          if(u*a+v*b>.48) {
            const n=Math.hypot(u+a,v+b);
            prev.lip=section.foot=[(u+a)/n,(v+b)/n];
          }
        }
        (batch.turned??=[]).push(section);
      }
    }
    if (cap) {
      // A shoulder seated in a second component has only one free end.
      if(cap!=='lip')face(slot,shade,rings[0].slice().reverse());
      if(cap!=='foot')face(slot,shade,rings.at(-1));
    }
  }

  // Elliptical moulding in a wall plane. The inner and outer radii differ by trim.
  function arch(slot,shade,x,y,z,rx,ry,trim,depth,n=12,start=0,end=Math.PI) {
    const p = (i,t) => {
      const a = start+(end-start)*i/n;
      return [x+Math.cos(a)*(rx+t), y+Math.sin(a)*(ry+t)];
    };
    const closed=Math.abs(end-start-TAU)<1e-6;
    for (let i=0;i<n;i++) slab(slot,shade,[p(i,0),p(i,trim),p(i+1,trim),p(i+1,0)],
      z,depth,.62,z,[!closed && i===0,!closed && i===n-1]);
  }
  function finish() {
    const updates=[];
    for (const [slot,{positions,colors,uv,indices,turned=[],curved=[],scorched}] of batches) {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(positions,3));
      g.setAttribute('color', new T.Float32BufferAttribute(colors,3));
      g.setAttribute('uv', new T.Float32BufferAttribute(uv,2));
      g.setIndex(indices);
      if(scorched){
        const data=new Float32Array(positions.length/3);
        for(const [first,values] of scorched)data.set(values,first);
        g.setAttribute('scorch',new T.BufferAttribute(data,1));
      }
      g.computeVertexNormals();
      for (const [index,x,y,z] of curved) g.attributes.normal.setXYZ(index,x,y,z);
      // Smooth the circumference while keeping the lip and foot of turned
      // objects sharp. Each change of slope in the profile is its own surface.
      for (const {first,theta,foot,lip,sides} of turned) {
        for (let i=0;i<sides;i++) {
          const a=theta+TAU*i/sides;
          const sn=Math.sin(a),cs=Math.cos(a);
          const left=first+4*((i+sides-1)%sides), right=first+4*i;
          for (const index of [left+1,right]) g.attributes.normal.setXYZ(index,foot[0]*sn,foot[1],foot[0]*cs);
          for (const index of [left+2,right+3]) g.attributes.normal.setXYZ(index,lip[0]*sn,lip[1],lip[0]*cs);
        }
      }
      g.computeBoundingBox();
      g.computeBoundingSphere();
      const motion=flames.filter(part=>part.slot===slot);
      if(motion.length) {
        // Keep the roots fixed, bend only the luminous tips. Always sample
        // the rest pose so replay and live viewing use the same time origin.
        const p=g.attributes.position;
        p.setUsage(T.DynamicDrawUsage);
        if(slot==='ember') {
          g.boundingBox.max.y+=.75;
          g.boundingBox.min.z-=.15;
          g.boundingBox.max.z+=.15;
          g.boundingSphere.radius+=.75;
        }
        updates.push(time=>{
          for(const {first,end,base,phase,drift} of motion) {
            if(drift) {
              const t=(time*drift+phase)%1,scale=Math.sin(t*Math.PI);
              const u=.076*t*Math.sin(phase*11+t*7),v=.48*t+.15*t*t;
              for(let i=first;i<end;i+=3) {
                p.array[i]=positions[first]+(positions[i]-positions[first])*scale;
                p.array[i+1]=positions[first+1]+(positions[i+1]-positions[first+1])*scale+v;
                p.array[i+2]=positions[first+2]+(positions[i+2]-positions[first+2])*scale+u;
              }
              continue;
            }
            const lift=.118*Math.sin(15*time+phase)+.077*Math.cos(23*time+phase*3);
            const lean=.129*Math.sin(9*time+phase)+.058*Math.cos(18*time+phase*2);
            for(let i=first;i<end;i+=3) {
              const rise=Math.max(0,positions[i+1]-base);
              p.array[i+1]=positions[i+1]+rise*lift;
              const curl=slot==='ember' ? .12*Math.sin(rise*16-time*8+phase) : 0;
              p.array[i+2]=positions[i+2]+rise*(lean+curl);
            }
          }
          p.needsUpdate=true;
        });
      }
      let material;
      if (slot==='lit' || slot==='window') {
        const occupied=slot==='window'&&rooms.length>0&&T.TSL?.attribute&&T.MeshBasicNodeMaterial;
        const Glow=occupied||h.kind==='lodge'&&slot==='lit'&&T.MeshBasicNodeMaterial||T.MeshBasicMaterial;
        material=new Glow({vertexColors:true});
        if(occupied){
          const phase=new Float32Array(positions.length/3);
          for(const r of rooms)phase.fill(1+(r.phase%17+17)%17,r.first,r.end);
          g.setAttribute('lampPhase',new T.BufferAttribute(phase,1));
          const {attribute,uniform,sin,cos,materialColor}=T.TSL;
          const key=attribute('lampPhase','float'),clock=uniform(0);
          const breath=sin(clock.mul(3.14).add(key)).mul(.058);
          const draft=cos(clock.mul(8.61).add(key.mul(2.38)).add(breath.mul(14))).mul(.031);
          material.colorNode=materialColor.rgb.mul(breath.add(draft).mul(key.min(1)).add(1));
          updates.push(t=>{clock.value=t});
        }
        if(slot==='window') material.userData.dayGain=.148;
        else if(['bridge','tideway','ferry','house','spire'].includes(h.kind)) material.userData.dayGain=.082;
        else if(h.kind==='lodge') material.userData.dayGain=.341;
      }
      else if(slot==='ember') {
        const FireMaterial=T.MeshBasicNodeMaterial || T.MeshBasicMaterial;
        material=new FireMaterial({vertexColors:true,transparent:true,
          depthWrite:false,blending:T.AdditiveBlending});
        // Emission integrates over a shorter path near the edge of each
        // flame. The swept surfaces themselves provide the optical thickness.
        if(T.TSL) {
          const {normalViewGeometry,positionViewDirection}=T.TSL;
          material.opacityNode=normalViewGeometry.dot(positionViewDirection).abs().pow(1.63);
        }
      }
      else if (slot==='wall' && ['lodge','house','spire','tideway'].includes(h.kind)) material=limewash(T);
      else if (slot==='floral') material=floralMaterial(T);
      else if (slot==='wool') material = runner(T);
      else if (slot==='glass' || slot==='pottery' || slot==='brass' || slot==='glaze') material=handFinish(T,slot,h.kind==='tideway'&&slot==='pottery');
      else material = surface(slot,{color:'#ffffff',vertexColors:true});
      // Fruit and ceramics share a batch, but only fruit uses the
      // curved peel. Keep the wax response off the unglazed jars.
      if(h.kind==='tideway'&&slot==='pottery'&&T.TSL?.materialRoughness&&curved.length){
        const mask=new T.BufferAttribute(new Float32Array(positions.length/3),1);
        for(const [index] of curved)mask.setX(index,1);
        g.setAttribute('peel',mask);
        const {positionLocal,normalLocal,materialColor,texture,attribute,vec3,materialRoughness,
          mix,smoothstep,positionViewDirection,normalViewGeometry}=T.TSL;
        const skin=attribute('peel','float');
        const p=positionLocal;
        // Object-space pigments survive rotation, shelf shadows and
        // changes in the moving lamp. The small spots soften at distance.
        const q=p.xz.add(p.y.mul(T.TSL.vec2(.367,.723)));
        const pore=texture(material.map,q.mul(1.933)).r;
        const wash=texture(material.map,q.mul(.31)).r;
        // The grain in the shared glaze tile has a narrow value range.
        // Separate pinhead flecks from coarser patches of sun blush.
        const lenticel=smoothstep(.934,.961,pore);
        const warm=smoothstep(.834,.918,wash);
        const fleck=vec3(.48,.85,.37).mul(lenticel);
        const blush=mix(vec3(.84,.52,.4),vec3(1.28,1.46,.92),warm);
        const colour=blush.add(fleck).mul(pore.mul(1.52).sub(.189));
        const wax=material;
        wax.colorNode=materialColor.rgb.mul(mix(vec3(1),colour,skin));
        wax.roughnessNode=mix(materialRoughness,pore.mul(.61).sub(.264),skin);
        const rim=positionViewDirection.dot(normalViewGeometry).abs().oneMinus().pow(3);
        const turn=normalLocal.y.mul(.44).add(.56);
        const scatter=vec3(.127,.045,.009).mul(rim).mul(turn).mul(skin);
        wax.userData.wrap=scatter;
        wax.userData.managed=true;
      }
      if(endGrain.has(slot)&&material.map&&T.MeshStandardNodeMaterial) {
        const attr=new T.BufferAttribute(new Float32Array(positions.length),3);
        for(const [i,u,v,w] of endGrain.get(slot))attr.setXYZ(i,u,v,w);
        g.setAttribute('crosscut',attr);
        const {attribute,materialColor,sin,cos,mix,smoothstep}=T.TSL;
        const q=attribute('crosscut','vec3');
        // Growth changes between seasons. The same sapwood is exposed at
        // both cuts, with a trace of the sawn surface through the rings.
        const radius=q.xy.length();
        const lean=q.x.mul(q.y).mul(3.1).add(sin(q.y.mul(31)).mul(.0064));
        const lathe=radius.add(lean).mul(q.z).mul(946)
          .add(sin(radius.mul(247)).mul(1.04)).add(materialColor.g.mul(11.1));
        const ring=sin(lathe).mul(.5).add(.5).pow(3);
        const weight=smoothstep(0,.68,q.z);
        const cut=new T.MeshStandardNodeMaterial({map:material.map,roughness:material.roughness,
          roughnessMap:material.roughnessMap,normalMap:material.normalMap,vertexColors:true});
        cut.normalScale.copy(material.normalScale);
        cut.colorNode=materialColor.rgb.mul(mix(1,ring.mul(-.26).add(.918),weight));
        cut.userData.managed=true;
        material.dispose();
        material=cut;
      }
      const mesh = new T.Mesh(g,material);
      mesh.name = h.kind+'-'+slot;
      mesh.castShadow = mesh.receiveShadow = slot!=='lit' && slot!=='window' && slot!=='glass' && slot!=='ember';
      group.add(mesh);
    }
    if(updates.length) group.userData.react=(_id,_signals,time=0)=>{
      for(const update of updates) update(time);
    };
    return group;
  }
  return {seed,kind:h.kind,rand,at,place,face,curvedFace,slab,beam,box,cutStone,turn,arch,flicker,lamplit,flue,block,lights,localEmitters,finish,tint:h.tint||'#ffffff'};
}
