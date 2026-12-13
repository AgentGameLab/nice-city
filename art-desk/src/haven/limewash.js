// Mineral render with lime bloom, sand grains and fine shrinkage fissures.
// Tile in physical metres. The colour and relief share the same blemishes,
// while only the fine relief contributes to the tangent-space normal.
const size=384;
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
  const body=lattice(4),wash=lattice(9),sand=lattice(31),grit=lattice(92);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const i=y*size+x,u=x/size,v=y/size,a=body(u,v),b=wash(u,v);
    const c=sand(u,v),d=grit(u,v),g=grain()-.5;
    const fault=Math.abs(b+.204*c+.064*d+.027*g);
    const crack=Math.max(0,1-fault*19)*Math.max(0,(a-.18)*1.6);
    const weather=Math.max(0,-a*.83+.31*b+.49*c+.39*d+.21*g-.52);
    const value=222+11*a+8*b+9*c+7*d+19*g-52*weather-87*crack;
    pigment.set([value+8,value-3*weather,value-11-9*weather,255],4*i);
    relief[i]=.45*c+.42*d+.27*g-.79*weather-crack;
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
    t.repeat.setScalar(1/3.731);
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
