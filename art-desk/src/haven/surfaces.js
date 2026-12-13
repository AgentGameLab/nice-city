// One sampler set per scanned surface. All construction UVs are in metres.
// No user-supplied URLs, material programs or repeat factors.
const registry = new Map();
const tiles = Object.freeze({
  wood:[2.9,1.45,.32], plank:[2.5,1.7,.44], stone:[3.3,2.7,.88],
  grit:[1.65,1.65,.92], ashlar:[3.5,2.9,.82], wall:[2.1,2.1,.54], roof:[2.6,2.6,.82],
  cobble:[2.31,2.31,.91], rock:[5,5,1.15], ground:[3,3,.72],
  moss:[3.13,3.13,.92],patina:[1,1,.66],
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

// Walkable paving. The deck and foot contacts use the surveyed crown.
// The depth map lives in metres below that crown. Trace the sight line
// through the joints and interpolate the first crossing of the profile.
export function pavingRelief(T,mesh,moss){
  if(!mesh?.material.map||!T.TSL?.parallaxDirection)return;
  const name=moss?'moss':'cobble';
  const scan=scanned(T,name);
  const {texture,normalMap,uv,vec2,parallaxDirection,float,mix,smoothstep,positionView}=T.TSL;
  const [width,depth,strength]=tiles[name];
  const mat=new T.MeshStandardNodeMaterial({vertexColors:true,roughness:.92});
  const start=uv().div(vec2(width,depth));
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
  mat.colorNode=tint.mul(mix(.48,1.09,joints));
  mat.normalNode=normalMap(texture(scan.normalMap,p),vec2(strength));
  mat.roughnessNode=mix(base.mul(.7).add(.11),base.mul(.46).add(.11),joints.oneMinus());
  mesh.geometry.computeTangents();
  mat.userData.managed=true;
  mesh.material.dispose();
  mesh.material=mat;
}
