// The wall beside a flame must stay lit even when all nearby light slots
// have been lent to other buildings. Integrate its diffuse component in
// building space. Keep moving highlights and light on other objects pooled.
export function localLamps(T,group,individual) {
  if (!T.TSL?.diffuseColor) return;
  const {uniform,positionLocal,normalLocal,vec3,dot,materialEmissive,diffuseColor}=T.TSL;
  const sockets=individual??(group.userData.lights||[]).filter(s=>s.dayGain!=null&&!s.moving).slice(0,4);
  if(!sockets.length)return;
  let ambient=vec3(0);
  for(const s of sockets){
    const colour=new T.Color(s.color);
    const gain=s.localGain=uniform(s.intensity*s.dayGain);
    const origin=vec3(s.x,s.y,s.z);
    if(s.firebox)s.draught=uniform(new T.Vector3());
    const delta=(s.draught?origin.add(s.draught):origin).sub(positionLocal);
    const dd=dot(delta,delta);
    const falloff=dd.div(s.distance**2).pow2().oneMinus().clamp(0,1).pow2();
    const cosine=dot(normalLocal,delta).div(dd.add(.003).sqrt()).clamp(0,1);
    const irradiance=falloff.mul(cosine).mul(gain).div(dd.add(.082)).mul(.84/Math.PI);
    ambient=ambient.add(vec3(colour.r,colour.g,colour.b).mul(irradiance));
  }
  for(const mesh of group.children){
    const m=mesh.material;
    if(!m?.isMeshStandardMaterial||m.transparent||m.emissiveNode)continue;
    const irradiance=m.userData.wrap?ambient.add(m.userData.wrap.mul(ambient)):ambient;
    m.emissiveNode=materialEmissive.add(diffuseColor.rgb.mul(irradiance));
  }
}
