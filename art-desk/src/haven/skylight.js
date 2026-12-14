// Local diffuse visibility, in metres. A probe never depends on the player or
// camera. Rebuild from the actual masonry, furniture and beams of each recipe.
// Coarse accessibility handles overhangs, fine contacts stay in the depth pass.
export function skyVolume(objects, size, density) {
  const [sx,sy,sz]=size;
  const w=Math.ceil(sx*density)+4,h=Math.ceil(sy*density)+4,d=Math.ceil(sz*density)+4;
  const plane=w*h, count=plane*d, solid=new Uint8Array(count);
  for(const o of objects) {
    if(!o.castShadow || !o.geometry?.index || o.material.transparent || o.material.isMeshBasicMaterial) continue;
    const pos=o.geometry.attributes.position.array, ind=o.geometry.index.array;
    // Barycentric scan lines on the actual triangle, including tilted roofs,
    // keep doors and other negative space open to the sky.
    for(let i=0;i<ind.length;i+=3) {
      const a=ind[i]*3,b=ind[i+1]*3,c=ind[i+2]*3;
      const x=w*.5+density*pos[a],y=2+density*pos[a+1],z=d*.5+density*pos[a+2];
      const bx=(pos[b]-pos[a])*density,by=(pos[b+1]-pos[a+1])*density,bz=(pos[b+2]-pos[a+2])*density;
      const cx=(pos[c]-pos[a])*density,cy=(pos[c+1]-pos[a+1])*density,cz=(pos[c+2]-pos[a+2])*density;
      const n=Math.max(1,Math.ceil(Math.max(Math.abs(bx),Math.abs(by),Math.abs(bz),Math.abs(cx),Math.abs(cy),Math.abs(cz))*1.3));
      for(let j=0;j<=n;j++) {
        const u=j/n,ox=x+bx*u,oy=y+by*u,oz=z+bz*u;
        for(let k=0;k<=n-j;k++) {
          const v=k/n;
          solid[(ox+cx*v|0)+(oy+cy*v|0)*w+(oz+cz*v|0)*plane]=1;
        }
      }
    }
  }
  // Propagate five lobes in a single sweep per lobe. The footprint widens
  // along the ray so narrow gaps project soft pools instead of hard streaks.
  const sky=new Float32Array(count), sweep=new Float32Array(count);
  // Signed first moment of the unoccluded sky. A window edge casts
  // light onto a page turned towards it, not onto the back of the book.
  const light=new Uint8Array(count*4);
  const side=new Float32Array(count);
  for(const stride of [-w,1,-1,plane,-plane]) {
    const vertical=stride===-w;
    // A lobe may only read the completed previous plane. A linear walk
    // through storage would sample unwritten values for transverse taps.
    const axis=Math.abs(stride);
    const [a,b,cols,rows,slices]=vertical?[1,plane,w,d,h]:
      axis===1?[plane,w,d,h,w]:[1,w,w,h,d];
    const weight=vertical?.32:.17;
    sweep.fill(1);
    const channel=vertical?1:axis===1?0:2;
    if(!vertical&&stride>0)side.fill(0);
    for(let slice=1;slice<slices-1;slice++){
      const offset=axis*(stride<0?slices-1-slice:slice);
      for(let y=1;y<rows-1;y++)for(let x=1;x<cols-1;x++) {
        const i=offset+x*a+y*b, p=i-stride;
        const flux=sweep[p]*.42+.13*(sweep[p-a]+sweep[p+a])+
          (vertical ? .16*(sweep[p-b]+sweep[p+b]) : .07*sweep[p-b]+.25*sweep[p+b]);
        sky[i]+=flux*weight;
        if(stride>0)side[i]=flux;
        else light[i*4+channel]=Math.round(128+127*(vertical?flux:flux-side[i]));
        sweep[i]=solid[i] ? .036+.095*flux : flux;
      }
    }
  }
  // Gather a first diffuse return from the room-facing side of a reveal,
  // desk or wall. Do not borrow light through the solid. Reuse the sweep
  // buffer and fold the result into the same single-channel light volume.
  const returned=side.fill(0);
  for(const stride of [-w,w,1,-1,plane,-plane]){
    const axis=Math.abs(stride);
    const [a,b,cols,rows,slices]=axis===w?[1,plane,w,d,h]:
      axis===1?[plane,w,d,h,w]:[1,w,w,h,d];
    sweep.fill(0);
    for(let slice=1;slice<slices-1;slice++){
      const offset=axis*(stride<0?slices-1-slice:slice);
      for(let y=1;y<rows-1;y++)for(let x=1;x<cols-1;x++){
        const i=offset+x*a+y*b,p=i-stride;
        if(solid[i])continue;
        const flux=solid[p] ? .44*sky[i] :
          .34*sweep[p]+.16*(sweep[p-a]+sweep[p+a]+sweep[p-b]+sweep[p+b]);
        sweep[i]=flux;
        returned[i]+=flux/6;
      }
    }
  }
  const data=new Uint8Array(count);
  for(let i=0;i<count;i++){
    if(i<plane+w||i>=count-plane-w||i%w===0||i%w===w-1||i%plane<w||i%plane>=plane-w)data[i]=255;
    else data[i]=Math.round(255*Math.min(1,.057+.985*Math.pow(sky[i]+returned[i],.83)));
  }
  for(let i=0;i<count;i++) {
    const j=i*4;
    if(!light[j+1]){
      light[j]=128;light[j+1]=255;light[j+2]=128;
    }
    light[j+3]=data[i];
  }
  return {data,w,h,d,light};
}

export function shelter(T, group, size, density) {
  if (!T.TSL?.texture3D) return;
  const {light,w,h,d}=skyVolume(group.children,size,density);
  const volume=new T.Data3DTexture(light,w,h,d);
  volume.format=T.RGBAFormat;
  volume.minFilter=volume.magFilter=T.LinearFilter;
  volume.unpackAlignment=1;
  volume.needsUpdate=true;
  const {positionLocal,normalLocal,vec3,texture3D}=T.TSL;
  const coord=positionLocal.mul(density).add(normalLocal.mul(1.35))
    .add(vec3(w*.5,2,d*.5)).div(vec3(w,h,d));
  const field=texture3D(volume,coord);
  const direction=field.rgb.mul(255/127).sub(128/127);
  const roof=direction.y.oneMinus();
  const facing=normalLocal.dot(direction);
  const lateral=direction.xz.length().min(1);
  // Restore diffuse lift under a roof, especially near large openings.
  // Exterior surfaces exposed to the full hemisphere retain the old gain.
  const opening=field.a.oneMinus();
  const receiver=facing.mul(.68).add(lateral.mul(.44)).add(roof.mul(.41));
  const visibility=field.a.mul(opening.mul(receiver).add(1)).clamp(.036,1);
  let users=0;
  for(const mesh of group.children) {
    const m=mesh.material;
    if(!m?.isMeshStandardMaterial || m.transparent || m.aoNode) continue;
    users++;
    // A local room probe already includes the loss at the roof. Keep
    // smaller contact losses without screening the same aperture twice.
    const polished=mesh.name==='lodge-brass'||mesh.name==='lodge-glaze';
    m.aoNode=polished?visibility.sqrt():visibility;
    const release=()=>{
      m.removeEventListener('dispose',release);
      if(--users===0)volume.dispose();
    };
    m.addEventListener('dispose',release);
  }
  if(!users) volume.dispose();
}
