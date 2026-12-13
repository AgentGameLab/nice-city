// Distance from each static socket to the first opaque surface. Pack up to
// four lights into the channels of one atlas. Columns are the dominant axis,
// rows its sign. Visibility is shared by the eye, reflections and probes.
// Building a new module (including a different seed) rebuilds the atlas.
const resolution=144;
function lampDepth(T,objects,sockets) {
  const n=resolution,w=3*n;
  const pixels=new Uint8Array(w*2*n*4).fill(255);
  function raster(a,b,c,face,channel,limit) {
    const left=face%3*n,top=(face>=3?n:0);
    const ax=(a[0]/a[2]+1)*n*.5-.5,ay=(a[1]/a[2]+1)*n*.5-.5;
    const bx=(b[0]/b[2]+1)*n*.5-.5,by=(b[1]/b[2]+1)*n*.5-.5;
    const cx=(c[0]/c[2]+1)*n*.5-.5,cy=(c[1]/c[2]+1)*n*.5-.5;
    const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),x1=Math.min(n-1,Math.floor(Math.max(ax,bx,cx)));
    const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy))),y1=Math.min(n-1,Math.floor(Math.max(ay,by,cy)));
    if(x0>x1||y0>y1)return;
    const det=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    if(Math.abs(det)<1e-7)return;
    const ua=(cy-ay)/det,ub=(ax-cx)/det,va=(ay-by)/det,vb=(bx-ax)/det;
    const ia=1/a[2],ib=1/b[2]-ia,ic=1/c[2]-ia;
    for(let j=y0;j<=y1;j++){
      let u=(x0-ax)*ua+(j-ay)*ub,v=(x0-ax)*va+(j-ay)*vb;
      let offset=4*(left+x0+(top+j)*w)+channel;
      for(let i=x0;i<=x1;i++,u+=ua,v+=va,offset+=4){
        if(u<-.00001||v<-.00001||u+v>1.00001)continue;
        const distance=255/(limit*(ia+u*ib+v*ic));
        if(pixels[offset]>distance)pixels[offset]=Math.round(distance);
      }
    }
  }
  // Clip to the near plane of a cube face. A plank crossing the light
  // plane must not project backwards onto the opposite wall.
  const triangle=[[],[],[]],clipped=[[],[],[],[]];
  sockets.forEach((s,ch)=>{
    const origin=[s.x,s.y,s.z],near=s.near??(s.firebox?.101:.246);
    for(const o of objects){
      if(!o.castShadow||!o.geometry?.index||o.material.transparent||o.material.isMeshBasicMaterial)continue;
      const p=o.geometry.attributes.position.array,ids=o.geometry.index.array;
      for(let axis=0;axis<3;axis++)for(const sign of [1,-1]){
        const u=(axis+1)%3,v=(axis+2)%3,face=axis+(sign<0?3:0);
        for(let k=0;k<ids.length;k+=3){
          let mask=63;
          for(let a=0;a<3;a++){
            const i=ids[k+a]*3,q=triangle[a];
            const z=q[2]=(p[i+axis]-origin[axis])*sign;
            const x=q[0]=p[i+u]-origin[u],y=q[1]=p[i+v]-origin[v];
            mask&=(z<near?1:0)|(z>s.distance?2:0)|(x< -z?4:0)|(x>z?8:0)|(y< -z?16:0)|(y>z?32:0);
          }
          if(mask)continue;
          let count=0;
          for(let j=0;j<3;j++){
            const a=triangle[j],b=triangle[(j+1)%3];
            if(a[2]>=near){
              const r=clipped[count++];r[0]=a[0];r[1]=a[1];r[2]=a[2];
            }
            if((a[2]>=near)!==(b[2]>=near)){
              const d=(near-a[2])/(b[2]-a[2]),r=clipped[count++];
              r[0]=a[0]+(b[0]-a[0])*d;r[1]=a[1]+(b[1]-a[1])*d;r[2]=near;
            }
          }
          for(let i=2;i<count;i++)raster(clipped[0],clipped[i-1],clipped[i],face,ch,s.distance);
        }
      }
    }
  });
  const depth=new T.DataTexture(pixels,w,2*n,T.RGBAFormat);
  depth.minFilter=depth.magFilter=T.NearestFilter;
  depth.needsUpdate=true;
  return depth;
}

function lampVisibility(T,map,origin,s,index) {
  const {Fn,vec2,texture,positionLocal,normalLocal,smoothstep}=T.TSL;
  const lookup=texture(map);
  return Fn(()=>{
    const delta=positionLocal.sub(origin).add(normalLocal.mul(.021)).toConst();
    const a=delta.abs(),m=a.x.max(a.y).max(a.z).max(.001).toConst();
    const x=a.x.equal(m),y=a.y.equal(m);
    const offset=x.select(delta.yz,y.select(delta.zx,delta.xy)).div(m);
    const sign=x.select(delta.x,y.select(delta.y,delta.z));
    const face=vec2(x.select(0,y.select(1,2)),sign.lessThan(0).select(1,0));
    const center=offset.mul(.5).add(.5).mul(resolution).toConst();
    // Compare first, filter second. Clamp inside the selected face so
    // every sample is a depth along the same axis, even on a diagonal.
    const radius=m.mul(.004).add(.014);
    const distance=m.sub(radius).toConst();
    let flux;
    for(const [i,j] of [[-.84,.21],[.27,.91],[.79,-.39],[-.32,-.76]]){
      const q=center.add(vec2(i,j)).clamp(.5,resolution-.5).div(resolution);
      const z=lookup.sample(q.add(face).div(vec2(3,2)))['rgba'[index]].mul(s.distance);
      const response=smoothstep(distance.sub(radius),distance.add(radius),z);
      flux=flux?flux.add(response):response;
    }
    return flux.mul(.21).add(.16);
  })();
}

// Project the receiver back onto the two turned stops. Compare lengths
// multiplied by the axial distance so the horizon has no singularity.
// The opal's projected extent sets the penumbra beyond the first surface.
function stopTransmission({smoothstep},delta,{foot,hood,sourceRadius}){
  const below=delta.y.greaterThan(0), dy=delta.y.abs();
  const h=below.select(foot[0],hood[0]), r=below.select(foot[1],hood[1]);
  const clearance=delta.xz.length().mul(h).sub(dy.mul(r));
  const behind=dy.sub(h);
  const penumbra=behind.max(.007).mul(sourceRadius);
  const occulted=smoothstep(penumbra.negate(),penumbra,clearance).oneMinus();
  return occulted.mul(smoothstep(.002,.032,behind)).mul(-.83).add(1);
}

// The wall beside a flame must stay lit even when all nearby light slots
// have been lent to other buildings. Integrate its diffuse component in
// building space. Keep moving highlights and light on other objects pooled.
export function localLamps(T,group,individual) {
  if (!T.TSL?.diffuseColor) return;
  const {uniform,positionLocal,normalLocal,vec3,dot,materialEmissive,diffuseColor}=T.TSL;
  const sockets=individual??[...group.userData.lights||[],...group.userData.localEmitters||[]].filter(s=>s.dayGain!=null&&!s.moving)
    .sort((a,b)=>b.dayGain*b.intensity-a.dayGain*a.intensity).slice(0,4);
  if(!sockets.length)return;
  const room=!individual&&(group.name==='lodge'||group.name==='tideway');
  const map=room?lampDepth(T,group.children,sockets):null;
  let users=0,ambient=vec3(0);
  const {normalView,positionViewDirection,modelNormalMatrix,materialRoughness,specularColorBlended}=T.TSL;
  const highlights=[];
  const polished=room&&normalView&&positionViewDirection&&modelNormalMatrix&&materialRoughness&&specularColorBlended;
  for(const s of sockets){
    if(map)s.fixedShadow=true;
    const colour=new T.Color(s.color);
    const gain=s.localGain=uniform(s.intensity*s.dayGain);
    const origin=vec3(s.x,s.y,s.z);
    if(s.firebox)s.draught=uniform(new T.Vector3());
    const delta=(s.draught?origin.add(s.draught):origin).sub(positionLocal);
    const dd=dot(delta,delta);
    const falloff=dd.div(s.distance**2).pow2().oneMinus().clamp(0,1).pow2();
    const cosine=dot(normalLocal,delta).div(dd.add(.003).sqrt()).clamp(0,1);
    const visibility=map?lampVisibility(T,map,origin,s,sockets.indexOf(s)):
      s.stops?stopTransmission(T.TSL,delta,s.stops):1;
    const irradiance=falloff.mul(cosine).mul(gain).mul(visibility).div(dd.add(.082)).mul((map?1.19:.84)/Math.PI);
    const tint=vec3(colour.r,colour.g,colour.b);
    ambient=ambient.add(tint.mul(irradiance));
    if(polished){
      // A shaded socket still has a finite extent in a polished surface.
      // Broaden the GGX lobe by the source's angular radius and use the
      // same per-texel visibility as the diffuse term, including the bezel.
      const n=normalView,v=positionViewDirection,l=modelNormalMatrix.mul(delta).normalize();
      const h=l.add(v).normalize();
      const nl=n.dot(l).clamp(0,1),nv=n.dot(v).clamp(.025,1);
      const nh=n.dot(h).clamp(0,1),vh=v.dot(h).clamp(0,1);
      const a=materialRoughness.clamp(.11,1).pow2();
      const radius=s.firebox?.15:s.near ? .038 : .071;
      const aa=a.pow2().add(dd.add(.024).reciprocal().mul(.25*radius*radius)).min(1);
      const distribution=aa.div(nh.pow2().mul(aa.sub(1)).add(1).pow2().max(.000001));
      const smith=nl.mul(nv.mul(a.oneMinus()).add(a)).add(nv.mul(nl.mul(a.oneMinus()).add(a)));
      const f=specularColorBlended.add(specularColorBlended.oneMinus().mul(vh.oneMinus().pow(5)));
      const intensity=gain.mul(falloff).mul(visibility).mul(nl).div(dd.add(.039));
      // The light pool already contributes part of the direct reflection.
      highlights.push(tint.mul(f).mul(distribution).mul(intensity).div(smith.max(.02)).mul(.84/(2*Math.PI)));
    }
  }
  for(const mesh of group.children){
    const m=mesh.material;
    if(!m?.isMeshStandardMaterial||m.transparent||m.emissiveNode)continue;
    if(map) {
      users++;
      const release=()=>{
        m.removeEventListener('dispose',release);
        if(--users===0)map.dispose();
      };
      m.addEventListener('dispose',release);
    }
    const irradiance=m.userData.wrap?ambient.add(m.userData.wrap.mul(ambient)):ambient;
    let radiance=materialEmissive.add(diffuseColor.rgb.mul(irradiance));
    if(m.metalness>.48||mesh.name==='lodge-glaze'){
      for(const specular of highlights)radiance=radiance.add(specular);
    }
    if(m.userData.coals)radiance=radiance.add(m.userData.coals);
    m.emissiveNode=radiance;
  }
  if(map&&!users)map.dispose();
}
