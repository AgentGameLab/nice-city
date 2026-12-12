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

export function workshopMesh(T, h, surface) {
  const group = new T.Group();
  group.name = h.kind;
  const lights = group.userData.lights = [];
  const colliders = group.userData.colliders = [];
  const block = (minX,maxX,minZ,maxZ) => colliders.push({minX,maxX,minZ,maxZ});
  let state = h.seed >>> 0;
  function rand(lo=0,hi=1) {
    state = (Math.imul(1664525,state) + 1013904223) >>> 0;
    return lo + (hi-lo)*state/4294967296;
  }

  const batches = new Map();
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
    const [r,g,b] = rgb(shade);
    for (let i=0; i<points.length; i++) {
      const p = place(points[i]);
      const a = weights ? weights[i] : 1;
      positions.push(...p);
      if (Array.isArray(a)) colors.push(r*a[0],g*a[1],b*a[2]);
      else colors.push(r*a,g*a,b*a);
      if (uvAt) uv.push(...uvAt(points[i]));
      else if (i<2) uv.push(offset+i*w,offset*.39);
      else {
        const v = sub(points[i],p0);
        uv.push(offset+(u[0]*v[0]+u[1]*v[1]+u[2]*v[2])/w, offset*.39+length(cross(u,v))/w);
      }
    }
    for (let j=2; j<points.length; j++) indices.push(base,base+j-1,base+j);
  }

  // Smooth a swept profile without rounding adjoining cut edges or end caps.
  function curvedFace(slot,shade,points,normals,weights) {
    face(slot,shade,points,weights);
    const batch=batches.get(slot), first=batch.positions.length/3-points.length;
    normals.forEach(([x,y,z],i)=>{
      (batch.curved??=[]).push([first+i,x*c+z*s,y,z*c-x*s]);
    });
  }

  // Solid cut from a convex outline drawn counterclockwise on a front elevation.
  function slab(slot,shade,profile,z,depth,ao=1,phase=z) {
    const front = profile.map(([x,y])=>[x,y,z+depth/2]);
    const back = profile.map(([x,y])=>[x,y,z-depth/2]);
    face(slot,shade,front,undefined,phase);
    for (let i=0; i<front.length; i++) {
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
    for (let i=0; i<a.length; i++) {
      const j = (i+1)%a.length;
      face(slot,shade,[b[i],a[i],a[j],b[j]],[1,contact,contact,1],off);
    }
    face(slot,shade,a.reverse(),undefined,off);
    face(slot,shade,b,undefined,off+size);
  }
  function box(slot,shade,x,y,z,w,h,d,bevel=0,contact=.88) {
    if (h>w && h>=d) beam(slot,shade,[x,y-h/2,z],[x,y+h/2,z],w,d,bevel,contact);
    else if (d>w) beam(slot,shade,[x,y,z-d/2],[x,y,z+d/2],w,h,bevel,contact);
    else beam(slot,shade,[x-w/2,y,z],[x+w/2,y,z],h,d,bevel,contact);
  }

  // Turned ware, columns, roof drums and bells. The profile runs bottom to top.
  function turn(slot,shade,x,y,z,profile,sides=12,phase=0,cap=true) {
    const rings = profile.map(([height,radius])=>Array.from({length:sides},(_,i)=>{
      const a=phase+TAU*i/sides;
      return [x+radius*Math.sin(a), y+height, z+radius*Math.cos(a)];
    }));
    for (let r=1;r<rings.length;r++) {
      const low=rings[r-1], high=rings[r], a=profile[r-1][2]??1, b=profile[r][2]??1;
      for (let i=0;i<sides;i++) {
        const j=(i+1)%sides;
        face(slot,shade,[low[i],low[j],high[j],high[i]],[a,a,b,b],x+i*TAU*profile[r][1]/sides);
      }
      if (slot==='pottery' || slot==='brass') {
        const batch=batches.get(slot);
        const dh=profile[r][0]-profile[r-1][0],dr=profile[r][1]-profile[r-1][1];
        const theta=phase+Math.atan2(s,c);
        (batch.turned??=[]).push({first:batch.positions.length/3-4*sides,theta,dh,dr,sides});
      }
    }
    if (cap) {
      face(slot,shade,rings[0].slice().reverse());
      face(slot,shade,rings.at(-1));
    }
  }

  // Elliptical moulding in a wall plane. The inner and outer radii differ by trim.
  function arch(slot,shade,x,y,z,rx,ry,trim,depth,n=12,start=0,end=Math.PI) {
    const p = (i,t) => {
      const a = start+(end-start)*i/n;
      return [x+Math.cos(a)*(rx+t), y+Math.sin(a)*(ry+t)];
    };
    for (let i=0;i<n;i++) slab(slot,shade,[p(i,0),p(i,trim),p(i+1,trim),p(i+1,0)],z,depth,.62);
  }
  function finish() {
    for (const [slot,{positions,colors,uv,indices,turned=[],curved=[]}] of batches) {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(positions,3));
      g.setAttribute('color', new T.Float32BufferAttribute(colors,3));
      g.setAttribute('uv', new T.Float32BufferAttribute(uv,2));
      g.setIndex(indices);
      g.computeVertexNormals();
      for (const [index,x,y,z] of curved) g.attributes.normal.setXYZ(index,x,y,z);
      // Smooth the circumference while keeping the lip and foot of turned
      // objects sharp. Each change of slope in the profile is its own surface.
      for (const {first,theta,dh,dr,sides} of turned) {
        const n=Math.hypot(dh,dr);
        for (let i=0;i<sides;i++) {
          const a=theta+TAU*i/sides;
          const nx=dh*Math.sin(a)/n,ny=-dr/n,nz=dh*Math.cos(a)/n;
          const left=first+4*((i+sides-1)%sides), right=first+4*i;
          for (const index of [left+1,left+2,right,right+3]) g.attributes.normal.setXYZ(index,nx,ny,nz);
        }
      }
      g.computeBoundingBox();
      g.computeBoundingSphere();
      let material;
      if (slot==='lit') material = new T.MeshBasicMaterial({vertexColors:true});
      else if (slot==='wool') material = runner(T);
      else if (slot==='glass') material = new T.MeshStandardMaterial({
        vertexColors:true,roughness:.18,metalness:.12,transparent:true,opacity:.22,
        depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
      });
      else if (slot==='pottery' || slot==='brass') material = new T.MeshStandardMaterial({
        vertexColors:true,roughness:slot==='brass'?.37:.77,metalness:slot==='brass'?.68:0,
      });
      else material = surface(slot,{color:'#ffffff',vertexColors:true});
      const mesh = new T.Mesh(g,material);
      mesh.name = h.kind+'-'+slot;
      mesh.castShadow = mesh.receiveShadow = slot!=='lit' && slot!=='glass';
      group.add(mesh);
    }
    return group;
  }
  return {rand,at,place,face,curvedFace,slab,beam,box,turn,arch,block,lights,finish,tint:h.tint||'#ffffff'};
}
