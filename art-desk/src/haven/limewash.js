// Mineral render with lime bloom, sand grains and fine shrinkage fissures.
// Tile in physical metres. The colour and relief share the same blemishes,
// while only the fine relief contributes to the tangent-space normal.
// A continuous coat spans a whole façade. A panel in the other storey
// must not inherit its neighbour's fault lines or patches of salt.
const size=1024;
let samples;
function makeRender() {
  const count=size*size;
  const pigment=new Uint8ClampedArray(count*4),normal=new Uint8ClampedArray(count*4);
  const relief=new Float32Array(count);
  let state=2490757;
  const grain=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296);
  const lattice=n=>{
    const table=Float32Array.from({length:n*n},()=>2*grain()-1);
    const at=(x,y)=>table[(y%n)*n+(x%n)];
    const ease=t=>t*t*(3-2*t);
    return (u,v)=>{
      const x=Math.floor(u*n),y=Math.floor(v*n);
      const dx=ease(u*n-x),dy=ease(v*n-y);
      return (at(x,y)*(1-dx)+at(x+1,y)*dx)*(1-dy)
        +(at(x,y+1)*(1-dx)+at(x+1,y+1)*dx)*dy;
    };
  };
  const body=lattice(11),wash=lattice(24),sand=lattice(77),grit=lattice(239);
  const damp=lattice(5),tear=lattice(37),fleck=lattice(139);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const i=y*size+x,u=x/size,v=y/size,a=body(u,v),b=wash(u,v);
    const c=sand(u,v),d=grit(u,v),g=grain()-.5;
    const runoff=damp(u,v);
    const seam=b+.161*c+.059*d+.034*g, fault=Math.abs(seam);
    const split=Math.abs(tear(u,v)+.174*fleck(u,v)+.06*g);
    const hair=Math.max(0,1-split*12)*Math.max(0,.28-fault)*2.8;
    const crack=(Math.max(0,1-fault*16)+hair)*Math.max(0,a-.32*runoff-.24);
    const rim=Math.min(1,7*fault)*Math.max(0,.24-fault)*Math.max(0,a+.3);
    const washout=Math.max(0,.61*runoff-.51*a+.26*d-.29);
    const weather=Math.max(0,-a*.83+.31*b+.49*c+.39*d+.21*g-.52);
    const value=221+12*a+10*b+10*c+7*d+24*g-57*weather-81*crack+49*rim-32*washout;
    pigment.set([value+8,value-3*weather,value-11-9*weather-13*washout,255],4*i);
    relief[i]=.56*c+.47*d+.31*g-.91*weather-1.17*crack+.46*rim;
  }
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const i=y*size+x;
    const read=(dx,dy)=>relief[((y+dy+size)%size)*size+(x+dx+size)%size];
    const a=.153*(read(-1,0)-read(1,0)),b=.153*(read(0,-1)-read(0,1));
    const k=127/Math.hypot(a,b,1);
    normal.set([128+a*k,128+b*k,128+k,255],4*i);
  }
  return {pigment:new Uint8Array(pigment.buffer),normal:new Uint8Array(normal.buffer)};
}

export function limewash(T) {
  samples??=makeRender();
  const tile=data=>{
    const t=new T.DataTexture(data,size,size);
    t.wrapS=t.wrapT=T.RepeatWrapping;
    t.repeat.setScalar(1/12.391);
    t.minFilter=T.LinearMipmapLinearFilter;
    t.magFilter=T.LinearFilter;
    t.generateMipmaps=t.needsUpdate=true;
    t.anisotropy=4;
    return t;
  };
  const map=tile(samples.pigment),normalMap=tile(samples.normal);
  map.colorSpace=T.SRGBColorSpace;
  const material=new T.MeshStandardMaterial({vertexColors:true,map,normalMap,roughness:.963});
  material.addEventListener('dispose',()=>{map.dispose();normalMap.dispose();});
  return material;
}
