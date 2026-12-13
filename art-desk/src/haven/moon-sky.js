export const moonBearing=T=>new T.Vector3(-.203,.444,-1).normalize();

// A distant body with a varying terminator, plus a fixed field of stars.
// The tide drives its phase. No screen space geometry or camera-facing quads.
export function moonSky(T,scene,camera,env) {
  const sphere=new T.SphereGeometry(12,88,64);
  const n=sphere.attributes.normal;
  const colour=new T.BufferAttribute(new Float32Array(n.count*3),3);
  const stone=new Float32Array(n.count);
  sphere.setAttribute('color',colour);
  const body=new T.Mesh(sphere,new T.MeshBasicMaterial({vertexColors:true,fog:false}));
  body.renderOrder=202;
  const {sin,cos,sqrt}=Math;
  const light=new T.Vector3(), dir=moonBearing(T);
  const tangent=new T.Vector3(1,0,-.203).normalize();
  for(let i=0;i<n.count;i++){
    const x=n.getX(i),y=n.getY(i),z=n.getZ(i);
    const s=sin(x*7+y*3)*cos(y*6+z*2)+.45*sin(16*z-9*x)*sin(13*y+x)
      +.25*sin(x*27-z)*cos(29*y+6*x)+.14*cos(x*73+y*19)*sin(y*59);
    stone[i]=.91+.19*s-.22*Math.max(0,-s-.24);
  }
  const stars=new T.InstancedMesh(new T.OctahedronGeometry(1,0),
    new T.MeshBasicMaterial({fog:false,color:0xc6d9ff}),1750);
  const dummy=new T.Object3D();
  stars.renderOrder=201;
  for(let i=0;i<stars.count;i++){
    const y=(i+.5)/stars.count,r=sqrt(1-y*y),a=2.39996323*i;
    dummy.position.set(cos(a)*r,y,sin(a)*r).multiplyScalar(1610);
    dummy.scale.setScalar(.28+.86*((i*.61803399)%1)**9);
    dummy.updateMatrix();
    stars.setMatrixAt(i,dummy.matrix);
  }
  const heavens=new T.Group();
  heavens.add(body,stars);
  body.position.copy(dir).multiplyScalar(1250);
  scene.add(heavens);
  let phase=-1;
  function step(opened,dt=0) {
    heavens.visible=!!env.cityTime?.night;
    if (!heavens.visible) return;
    heavens.position.copy(camera.position);
    const target=opened?1:.46+.26*(env.cityTime.tideM||0)/1.9;
    const move=Math.max(0,Math.min(.1,dt))*.0135;
    const next=phase<0?target:phase+T.MathUtils.clamp(target-phase,-move,move);
    if(next===phase)return;
    phase=next;
    const f=2*phase-1;
    light.copy(dir).multiplyScalar(-f).addScaledVector(tangent,sqrt(1-f*f));
    for(let i=0;i<n.count;i++){
      const t=light.x*n.getX(i)+light.y*n.getY(i)+light.z*n.getZ(i);
      const l=stone[i]*(.012+2.61*sqrt(Math.max(0,t))+.76*Math.min(1,Math.max(0,t*15)));
      colour.setXYZ(i,l*.81+.254,l*.951+.341,l*1.12+.437);
    }
    colour.needsUpdate=true;
  }
  return {step,dispose(){
    scene.remove(heavens);
    body.material.dispose();sphere.dispose();
    stars.geometry.dispose();stars.material.dispose();stars.dispose();
  }};
}
