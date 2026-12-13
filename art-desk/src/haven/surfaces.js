// One sampler set per scanned surface. All construction UVs are in metres.
// No user-supplied URLs, material programs or repeat factors.
import { surfaceMips } from './surface-mips.js';
const registry = new Map();
const tiles = Object.freeze({
  wood:[2.9,1.45,.32], plank:[2.5,1.7,.44], stone:[3.3,2.7,.88],
  grit:[1.65,1.65,.92], ashlar:[3.5,2.9,.82], wall:[2.1,2.1,.54], roof:[2.6,2.6,.82],
  cobble:[2.85,2.85,.76], rock:[5,5,1.15], ground:[3,3,.72],
});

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
    image.data.set(slot==='nor_gl'?[128,128,255,255]:[rough,rough,rough,255]);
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
      if(slot==='rough')queueMicrotask(()=>queueMicrotask(load));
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
  registry.set(name,result);
  return result;
}

export function createSurface(THREE) {
  return (name,options={})=>{
    const metal=name==='metal';
    const m=new THREE.MeshStandardMaterial({
      ...scanned(THREE,name),color:metal?0x996644:0xffffff,
      roughness:metal?.44:.93,metalness:metal?.82:0,...options,
    });
    m.userData.managed=true;
    return m;
  };
}
