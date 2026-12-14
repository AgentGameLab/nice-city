// One sampler set per scanned surface. All construction UVs are in metres.
// No user-supplied URLs, material programs or repeat factors.
import { surfaceMips } from './surface-mips.js';
const registry = new Map();
const tiles = Object.freeze({
  wood:[2.9,1.45,.32], plank:[2.5,1.7,.44], stone:[3.3,2.7,.88],
  grit:[1.65,1.65,.92], ashlar:[3.5,2.9,.82], wall:[2.1,2.1,.54], roof:[2.6,2.6,.82],
  cobble:[2.31,2.31,.91], rock:[5,5,1.15], ground:[3,3,.72],
  moss:[3.13,3.13,.92],patina:[1,1,.66],
});

// Complete the texture period at a lathe seam without stretching a
// taper along its axis. Use the scanned surface dimensions above.
export function wrapLength(slot,perimeter) {
  const width=tiles[slot][0];
  return width*Math.max(1,Math.round(perimeter/width));
}

// One uncoloured relief for pressed metal. The rolled bead and the
// narrower crimp at the throat follow the cross section of each workpiece.
// Pack relief / polish / exposed metal together. Keep pigment, nominal
// roughness and metal fraction under the control of the author.
const enamelPress=new WeakMap();
export function pressedEnamel(T){
  if(enamelPress.has(T))return enamelPress.get(T);
  const w=512,h=256,rgba=new Uint8ClampedArray(w*h*4);
  let seed=131;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const lattice=Float32Array.from({length:128*128},()=>random()-.5);
  const field=(x,y)=>{
    const i=Math.floor(x),j=Math.floor(y),s=x-i,t=y-j;
    const a=s*s*(3-2*s),b=t*t*(3-2*t);
    const p=i&127,q=(i+1)&127,r=(j&127)<<7,u=((j+1)&127)<<7;
    return ((1-a)*lattice[p+r]+a*lattice[q+r])*(1-b)+((1-a)*lattice[p+u]+a*lattice[q+u])*b;
  };
  for(let j=0;j<h;j++){
    const v=(j+.5)/h;
    const band=(y,d)=>Math.exp(-(((v-y)/d)**2));
    const roll=band(.152,.019)+.61*band(.739,.015)+.38*band(.784,.009);
    const seam=band(.187,.009)+.73*band(.122,.009)+.72*band(.713,.008)+.62*band(.759,.008);
    const shoulder=band(.229,.032)+band(.076,.033)+band(.87,.021);
    const line=random()-.5;
    for(let i=0;i<w;i++){
      const u=i/w,k=4*(j*w+i);
      const a=field(u*8,5*v),b=field(32*u,13*v),c=field(128*u,45*v),dust=random()-.5;
      const grime=Math.min(1,Math.max(0,.13+a+.61*b+.53*c+.26*dust+.53*seam));
      const chips=Math.max(0,Math.min(1,5*(c+.55*b+.39*dust+.49*shoulder+.34*roll-.62)));
      const pits=dust>.465&&grime>.27?1:0;
      const buff=Math.max(0,.29+.65*b-.64*grime+.47*shoulder+.27*roll);
      rgba[k]=199+52*roll-113*seam-47*grime-93*chips-61*pits+9*line+14*dust+19*c;
      rgba[k+1]=239-87*buff+61*grime-83*chips+14*line+24*dust;
      rgba[k+2]=238+23*buff-169*grime-83*pits+55*chips;
      rgba[k+3]=255;
    }
  }
  const t=new T.DataTexture(new Uint8Array(rgba.buffer),w,h);
  t.wrapS=T.RepeatWrapping;
  t.generateMipmaps=true;
  t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;
  t.needsUpdate=true;
  enamelPress.set(T,t);
  return t;
}

// The alloy is manufactured once per Three instance. Share both maps
// between the quayside fixtures and lacquered workshop metal.
const finishes=new WeakMap();
export function burnishedMetal(T) {
  const TAU=2*Math.PI;
  if(!finishes.has(T)){
    const size=256, rgb=new Uint8ClampedArray(size*size*4), grain=new Uint8ClampedArray(rgb.length);
    let seed=541;
    const noise=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
    for(let j=0;j<size;j++){
      const y=j*TAU/size, line=noise()-.5;
      for(let i=0;i<size;i++){
        const x=i*TAU/size, k=4*(j*size+i);
        const drift=Math.sin(x*3+Math.cos(4*y))+Math.cos(y*5+Math.sin(x*7)*1.8)
          +.41*Math.sin(x*15+y*23)+.32*Math.sin(x*31-y*19);
        const graininess=noise(), pit=graininess<.012?.42:0;
        const oxide=Math.max(0,drift-1.12)*.26+pit;
        const value=236+15*line+22*(graininess-.5)-148*oxide;
        rgb[k]=value-71*oxide;rgb[k+1]=value;rgb[k+2]=value+20*oxide;rgb[k+3]=255;
        grain[k]=121+14*line+33*graininess-135*pit;
        grain[k+1]=124+21*line+33*graininess+142*oxide;
        grain[k+2]=233-121*oxide;grain[k+3]=255;
      }
    }
    const texture=data=>{
      const t=new T.DataTexture(new Uint8Array(data.buffer),size,size);
      t.wrapS=t.wrapT=T.RepeatWrapping;
      t.generateMipmaps=true;
      t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;
      t.needsUpdate=true;
      return t;
    };
    const map=texture(rgb), surface=texture(grain);
    map.colorSpace=T.SRGBColorSpace;
    finishes.set(T,{map,roughnessMap:surface,metalnessMap:surface,bumpMap:surface});
  }
  return finishes.get(T);
}

// A coarse mip of the same tile is available synchronously, even on a
// throttled connection. Diffuse uses the tile's mean chroma and 4-bit luma.
// Use a flat tangent normal until the full map arrives, never the black
// default texel (which would tilt the normal away from the sun).
function firstMip(name,slot){
  const [mipEdge,r,g,b,rough,low,step,data]=surfaceMips[name];
  const canvas=document.createElement('canvas');
  const size=slot==='diff'?mipEdge:1;
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext?.('2d');
  if(!ctx)return null;
  const image=ctx.createImageData(size,size);
  if(slot==='diff'){
    const packed=atob(data), mean=(r+2*g+b)/4;
    for(let i=0;i<size*size;i++){
      const q=(packed.charCodeAt(i>>1)>>((i&1)*4))&15;
      const gain=(low+step*q)/mean;
      image.data[4*i]=r*gain;
      image.data[4*i+1]=g*gain;
      image.data[4*i+2]=b*gain;
      image.data[4*i+3]=255;
    }
  }else{
    const grey=slot==='height'?128:rough;
    image.data.set(slot==='nor_gl'?[128,128,255,255]:[grey,grey,grey,255]);
  }
  ctx.putImageData(image,0,0);
  return canvas;
}

export function scanned(THREE, name) {
  if (registry.has(name)) return registry.get(name);
  if (!Object.hasOwn(tiles,name)) return {};
  const [w,h,strength]=tiles[name];
  const mapOf=(slot)=>{
    const url='/art-desk/assets/showcase/haven/'+name+'-'+slot+'.jpg';
    const mip=typeof document!=='undefined'&&firstMip(name,slot);
    // Release the small GPU allocation so r186 binds the new dimensions.
    const release=full=>full.dispose();
    let texture;
    if(slot==='diff'||!mip){
      texture=new THREE.TextureLoader().load(url,release);
    }else{
      // Submit the base colours from this turn before secondary maps.
      // Keep the browser's connection pool and Three's image cache.
      texture=new THREE.Texture();
      const load=()=>new THREE.ImageLoader().load(url,image=>{
        texture.image=image;
        texture.needsUpdate=true;
        release(texture);
      });
      // Normals establish relief before the smaller roughness refinements.
      if(slot==='rough'||slot==='height')queueMicrotask(()=>queueMicrotask(load));
      else queueMicrotask(load);
    }
    if(!texture.image&&mip){texture.image=mip;texture.needsUpdate=true;}
    if (slot==='diff') texture.colorSpace=THREE.SRGBColorSpace;
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.repeat.set(1/w,1/h);
    texture.anisotropy=8;
    return texture;
  };
  const result={map:mapOf('diff'),normalMap:mapOf('nor_gl'),normalScale:new THREE.Vector2(strength,strength),roughnessMap:mapOf('rough')};
  if(name==='cobble'||name==='moss')result.heightMap=mapOf('height');
  registry.set(name,result);
  return result;
}

export function createSurface(THREE) {
  return (name,options={})=>{
    const metal=name==='metal';
    const {heightMap,...optionsPBR}=scanned(THREE,name);
    const m=new THREE.MeshStandardMaterial({
      ...optionsPBR,color:metal?0x996644:0xffffff,
      roughness:metal?.44:.93,metalness:metal?.82:0,...options,
    });
    m.userData.managed=true;
    return m;
  };
}

// Reuse the shader graph, never a mutable material. Both sides of the
// basin see the same calibrated scan with independent transforms.
const pavements=new WeakMap();
function pavingNodes(T,moss){
  const name=moss?'moss':'cobble';
  if(!pavements.has(T))pavements.set(T,new Map());
  const cache=pavements.get(T);
  if(cache.has(name))return cache.get(name);
  const scan=scanned(T,name);
  const {texture,normalMap,uv,vec2,parallaxDirection,float,mix,smoothstep,positionView}=T.TSL;
  const [width,depth,strength]=tiles[name];
  const mat={};
  // Preserve continuous joints through a settling pavement. A few
  // centimetres of deviation gather over several metres of laid setts.
  const {sin,cos,positionWorld}=T.TSL;
  const q=uv();
  const warp=vec2(sin(q.y.mul(1.717).add(cos(q.x.mul(1.19)))),
    cos(q.x.mul(1.013).add(sin(q.y.mul(1.583))))).mul(.044);
  const start=q.add(warp).div(vec2(width,depth));
  const profile=texture(scan.heightMap);
  const view=parallaxDirection;
  const reach=smoothstep(2,21,positionView.z.negate()).oneMinus();
  const step=view.xy.div(view.z.abs().max(.24)).mul(reach)
    .mul(moss?.034:.042).div(vec2(width,depth)).toVar();
  const first=profile.sample(start).r;
  let before=first.sub(1),crossing=float(1);
  for(let i=1;i<=7;i++){
    const d=i/7;
    const h=profile.sample(start.sub(step.mul(d))).r.add(d-1).toVar();
    const hit=h.greaterThanEqual(0).and(before.lessThan(0));
    const fraction=h.div(h.sub(before).max(.0001)).clamp(0,1);
    const depth=float(d).sub(fraction.div(7));
    crossing=hit.select(crossing.min(depth),crossing).toVar();
    before=h;
  }
  const p=start.sub(step.mul(crossing)).toVar();
  const tint=texture(scan.map,p).rgb;
  const pocket=profile.sample(p).r;
  const joints=smoothstep(.074,.57,pocket);
  const base=texture(scan.roughnessMap,p).g;
  // Low places keep a film of water after high tide. Vary the
  // wetting area independently of the period of the height scan.
  const w=positionWorld.xz;
  const run=sin(w.x.mul(.77).add(w.y.mul(.84)).add(sin(w.y.mul(1.68))));
  const drift=cos(w.x.mul(1.549).sub(w.y.mul(.594)));
  const low=run.mul(.21).add(drift.mul(.18)).add(.46);
  const damp=smoothstep(.27,.567,low.sub(pocket.mul(.381)).add(base.mul(.107)));
  mat.colorNode=tint.mul(mix(.48,1.09,joints)).mul(damp.mul(-.34).add(1));
  mat.normalNode=normalMap(texture(scan.normalMap,p),vec2(strength));
  mat.roughnessNode=mix(base.mul(.7).add(.11),base.mul(.46).add(.11),joints.oneMinus())
    .mul(damp.mul(-.45).add(1)).max(.15);
  cache.set(name,mat);
  return mat;
}

// Walkable paving. The deck and foot contacts use the surveyed crown.
// The depth map lives in metres below that crown. Trace the sight line
// through the joints and interpolate the first crossing of the profile.
export function pavingRelief(T,mesh,moss){
  if(!mesh?.material.map||!T.TSL?.parallaxDirection)return;
  const mat=new T.MeshStandardNodeMaterial({vertexColors:true,roughness:.92});
  Object.assign(mat,pavingNodes(T,moss));
  mesh.geometry.computeTangents();
  mat.userData.managed=true;
  mesh.material.dispose();
  mesh.material=mat;
}

const shoreline=new WeakMap();
function tidalNodes(T){
  if(shoreline.has(T))return shoreline.get(T);
  const {positionLocal,materialColor,materialRoughness,uniform,smoothstep,mix,vec3,sin,cos}=T.TSL;
  const datum=uniform(1.4).onObjectUpdate(({object})=>object.userData.tidalLevel.height);
  const m={};
  const p=positionLocal, grain=materialColor.g;
  const w=p.x.add(p.z.mul(.963));
  const flood=sin(w.mul(3.74).add(sin(w.mul(1.35)))).mul(.031)
    .add(sin(w.mul(22.7)).mul(.009)).add(grain.mul(.128));
  const tide=p.y.sub(datum).sub(flood);
  const wet=smoothstep(.021,.24,tide).oneMinus();
  const edge=sin(w.mul(2.13).add(p.y.mul(.59))).mul(.091)
    .add(cos(w.mul(7.01)).mul(.038)).add(flood);
  const strip=p.y.sub(3.29).sub(edge);
  const salt=smoothstep(.008,.084,strip.abs()).oneMinus().mul(.59);
  const life=smoothstep(-.22,.29,strip).oneMinus().mul(sin(w.mul(4.73)).mul(.14).add(.71));
  const stain=mix(vec3(1),vec3(.31,.471,.203),life);
  const shade=materialColor.rgb.mul(stain).mul(wet.mul(-.52).add(1));
  m.colorNode=shade.add(vec3(.121,.106,.062).mul(salt).mul(wet.oneMinus()));
  m.roughnessNode=mix(materialRoughness,materialRoughness.mul(.25).add(.082),wet.mul(.97));
  shoreline.set(T,m);
  return m;
}

// The wetting front travels with the tide. Salt and the green high-water
// line persist on the substrate as the water falls. All ramps are in local
// metres, including on a rotated or scaled quay.
export function tidalStone(T,quay) {
  if(!T.TSL?.materialColor||!T.MeshStandardNodeMaterial)return;
  const level={height:1.4};
  for(const mesh of quay.children){
    if(!/^quay-(ashlar|stone|grit|wood)$/.test(mesh.name))continue;
    const old=mesh.material;
    if(!old.map)continue;
    const m=new T.MeshStandardNodeMaterial({map:old.map,roughness:old.roughness,normalMap:old.normalMap,
      roughnessMap:old.roughnessMap,vertexColors:true});
    m.normalScale.copy(old.normalScale);
    mesh.userData.tidalLevel=level;
    Object.assign(m,tidalNodes(T));
    m.userData.managed=true;
    mesh.material=m;
    old.dispose();
  }
  quay.userData.waterline=y=>{if(Number.isFinite(y))level.height=y;};
}
