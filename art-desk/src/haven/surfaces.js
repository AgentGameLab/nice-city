// One sampler set per scanned surface. All construction UVs are in metres.
// No user-supplied URLs, material programs or repeat factors.
const registry = new Map();
const tiles = Object.freeze({
  wood:[2.9,1.45,.32], plank:[2.5,1.7,.44], stone:[3.3,2.7,.88],
  grit:[1.65,1.65,.92], ashlar:[3.5,2.9,.82], wall:[2.1,2.1,.54], roof:[2.6,2.6,.82],
  cobble:[2.85,2.85,.76], rock:[5,5,1.15], ground:[3,3,.72],
});

export function scanned(THREE, name) {
  if (registry.has(name)) return registry.get(name);
  if (!Object.hasOwn(tiles,name)) return {};
  const [w,h,strength]=tiles[name];
  const mapOf=(slot)=>{
    const texture=new THREE.TextureLoader().load('/art-desk/assets/showcase/haven/'+name+'-'+slot+'.jpg');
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
