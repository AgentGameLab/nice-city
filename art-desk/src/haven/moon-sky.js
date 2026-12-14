export const moonBearing=T=>new T.Vector3(-.203,.444,-1).normalize();

// A distant body with a varying terminator, plus a fixed field of stars.
// The tide drives its phase. No screen space geometry or camera-facing quads.
export function moonSky(T,scene,camera,env) {
  const sphere=new T.SphereGeometry(65,160,112);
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
    stone[i]=.87+.24*s-.32*Math.max(0,-s-.24)+.026*sin(x*163+y*48)*cos(x*91-z*74);
  }
  const up=tangent.clone().cross(dir).normalize();
  const shower=shootingStars(T,dir,tangent,up);
  // Very bright stars scatter along two diffraction axes. Build the
  // faint tips into the star geometry, leaving most stars unresolved.
  const gleam=new T.BufferGeometry(), xyz=[], rgb=[];
  const halo = (x,y) => {
    for(let j=0;j<12;j++){
      xyz.push(0,0,0);
      rgb.push(1,1,1);
      for(const i of [j,j+1]){
        const a=i*Math.PI/6;
        xyz.push(x*cos(a),y*sin(a),0);
        rgb.push(0,0,0);
      }
    }
  };
  halo(4.8,.29);halo(.32,6.2);halo(2.67,2.67);
  gleam.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  gleam.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  const skyLights=new T.InstancedMesh(gleam,new T.MeshBasicMaterial({vertexColors:true,
    blending:T.AdditiveBlending,transparent:true,side:T.DoubleSide,depthWrite:false,fog:false}),240);
  skyLights.material.forceSinglePass=true;
  let bright=0;
  const stars=new T.InstancedMesh(new T.OctahedronGeometry(1,0),
    new T.MeshBasicMaterial({fog:false,color:0xffffff}),14200);
  const dummy=new T.Object3D(), tone=new T.Color();
  let seed=912531;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  stars.renderOrder=201;
  for(let i=0;i<stars.count;i++){
    const y=rand(),r=sqrt(1-y*y),a=rand()*2*Math.PI;
    dummy.position.set(cos(a)*r,y,sin(a)*r);
    const b=rand()**7, warmth=rand();
    const elevation=Math.min(1,y*4), glare=Math.min(1,Math.max(0,(.997-dummy.position.dot(dir))*67));
    const gain=(.32+b*4.8)*elevation*glare;
    tone.setRGB(.65+warmth*.63,.85+.12*warmth,1.26-.62*warmth).multiplyScalar(gain);
    stars.setColorAt(i,tone);
    dummy.position.multiplyScalar(1610);
    dummy.scale.setScalar((.44+rand()*.44+1.41*b)*Math.sqrt(glare));
    dummy.updateMatrix();
    stars.setMatrixAt(i,dummy.matrix);
    if(bright<240&&b>.892&&glare>.95&&elevation>.7){
      dummy.lookAt(0,0,0);
      dummy.scale.setScalar(1.46+1.73*b);
      dummy.updateMatrix();
      skyLights.setMatrixAt(bright,dummy.matrix);
      skyLights.setColorAt(bright++,tone.multiplyScalar(.043));
    }
  }
  skyLights.count=bright;
  const heavens=new T.Group();
  heavens.add(body,stars,skyLights,shower.group);
  const cloudBank=starClouds(T,heavens);
  body.position.copy(dir).multiplyScalar(1250);
  scene.add(heavens);
  let phase=-1, age=-1;
  function step(opened,dt=0) {
    heavens.visible=!!env.cityTime?.night;
    if (!heavens.visible) return;
    heavens.position.copy(camera.position);
    cloudBank.ensure(phase<0?(opened?1:.3):phase);
    const elapsed=Math.max(0,Math.min(.1,dt));
    age=opened?Math.max(age,0)+elapsed:-1;
    if(dt>0||!opened)shower.tick(age-.55);
    const target=opened?1:T.MathUtils.clamp(.46+.26*(env.cityTime.tideM||0)/1.9,0,1);
    const move=elapsed*(opened?.71:.244);
    const next=phase<0?target:phase+T.MathUtils.clamp(target-phase,-move,move);
    if(next===phase)return;
    phase=next;
    const f=2*phase-1;
    light.copy(dir).multiplyScalar(-f).addScaledVector(tangent,sqrt(1-f*f));
    for(let i=0;i<n.count;i++){
      const t=light.x*n.getX(i)+light.y*n.getY(i)+light.z*n.getZ(i);
      const l=stone[i]*(.012+1.48*sqrt(Math.max(0,t))+.61*Math.min(1,Math.max(0,t*15)));
      colour.setXYZ(i,l*1.57+.079,l*1.24+.099,l*.87+.128);
    }
    colour.needsUpdate=true;
  }
  return {step,dispose(){
    scene.remove(heavens);
    shower.dispose();
    cloudBank.dispose();
    body.material.dispose();sphere.dispose();
    gleam.dispose();skyLights.material.dispose();skyLights.dispose();
    stars.geometry.dispose();stars.material.dispose();stars.dispose();
  }};
}

// A shower is fixed in the same celestial frame as the moon. Each trail is
// a tapered volume. Both eyes, the harbour camera and reflections see the
// same path. The final lamp starts a new pass, as does a local reprise.
function shootingStars(T, axis, right, up) {
  const group = new T.Group();
  group.name='moon-meteor-shower';
  const tracks = [
    // start, flight, origin (east, altitude), end, bend, radiant width
    [2.06,1.07,-.16,.16,-.54,-.07,.025,.51],
    [2.89,2.23,.76,.24,-.415,-.14,.171,1.06],
    [3.63,1.41,.84,.269,.4,.063,.024,.49],
  ];
  const segments=64, sides=16, grains=472;
  const dust=new T.InstancedMesh(new T.OctahedronGeometry(1,0),
    new T.MeshBasicMaterial({color:0xffffff,fog:false,transparent:true,
      blending:T.AdditiveBlending,depthWrite:false}),grains*tracks.length);
  const obj=new T.Object3D(), center=new T.Vector3(), tint=new T.Color();
  const cross=new T.Vector3(),depth=new T.Vector3(),direction=new T.Vector3();
  // The two limbs of each emitting tube should fade to zero. Weight
  // its circumference by the light integrated across the gas column.
  const ring=Array.from({length:sides},(_,j)=>{
    const angle=j*2*Math.PI/sides,x=Math.cos(angle);
    return {x,y:Math.sin(angle),brightness:(1-x*x)**2};
  });
  const index=[];
  for(let i=0;i<segments;i++)for(let j=0;j<sides;j++){
    const a=i*sides+j, b=i*sides+(j+1)%sides;
    index.push(a,b,a+sides,b,b+sides,a+sides);
  }
  const shells=[1.21,4.18,10.6].map((width,k)=>{
    const geo=new T.BufferGeometry();
    const count=(segments+1)*sides;
    const attr=()=>new T.BufferAttribute(new Float32Array(3*count*tracks.length),3);
    geo.setAttribute('position',attr());
    geo.setAttribute('color',attr());
    geo.setIndex(tracks.flatMap((_,i)=>index.map(n=>n+i*count)));
    const mesh=new T.Mesh(geo,new T.MeshBasicMaterial({vertexColors:true,fog:false,
      transparent:true,blending:T.AdditiveBlending,depthWrite:false,side:T.DoubleSide}));
    mesh.material.forceSinglePass=true;
    mesh.frustumCulled=false;
    group.add(mesh);
    return {width,geo,mesh,p:geo.attributes.position,c:geo.attributes.color,power:[3.8,.12,.017][k]};
  });
  dust.frustumCulled=false;
  group.add(dust);
  const clamp=x=>Math.max(0,Math.min(1,x));
  const frac=x=>x-Math.floor(x);
  const curve=(line,u)=>center.copy(axis).addScaledVector(right,line[2]+(line[4]-line[2])*u)
    .addScaledVector(up,line[3]+(line[5]-line[3])*u+line[6]*4*u*(1-u)).multiplyScalar(849);
  function tick(age){
    const time=age%58;
    group.visible=age>=0 && time>=tracks[0][0] && time<6.4;
    if(!group.visible)return;
    for(let id=0;id<tracks.length;id++){
      const line=tracks[id],t=(time-line[0])/line[1],w=line[7];
      const strength=u=>clamp(u*9)*clamp((1-u)*4.5);
      for(let i=0;i<=segments;i++){
        const f=(i/segments)**1.43,u=t-.566*f;
        curve(line,u);
        direction.copy(right).multiplyScalar(line[4]-line[2])
          .addScaledVector(up,line[5]-line[3]+4*line[6]*(1-2*u)).normalize();
        cross.crossVectors(center,direction).normalize();
        depth.crossVectors(direction,cross);
        const taper=strength(u)*(1-f)**1.8;
        const light=taper*(.75+.39*Math.exp(-f*21));
        for(const shell of shells){
          const radius=w*1.31*shell.width*taper*(1+1.27*Math.exp(-f*58))*Math.sqrt(clamp(f*59));
          const l=light*shell.power*(.48+w*.52);
          for(let j=0;j<sides;j++){
            const x=ring[j].x*radius,y=ring[j].y*radius;
            const flux=l*ring[j].brightness;
            const m=(id*(segments+1)+i)*sides+j;
            shell.p.setXYZ(m,center.x+x*cross.x+y*depth.x,center.y+x*cross.y+y*depth.y,center.z+x*cross.z+y*depth.z);
            shell.c.setXYZ(m,flux*3.03,flux*(1.26-.74*f),flux*(.52-.48*Math.sqrt(f)));
          }
        }
      }
      for(let i=0;i<grains;i++){
        const offset=(i+.33)/grains;
        const delay=(t-offset)*line[1];
        const life=.47+1.46*frac(i*.75487766);
        const fade=clamp(delay*12)*clamp(1-delay/life)*strength(offset);
        const a=frac(i*.41421356)*6.283;
        obj.position.copy(curve(line,offset)).addScaledVector(up,delay*(22*Math.sin(a)-14*delay))
          .addScaledVector(right,delay*16*Math.cos(a));
        obj.scale.setScalar(w*fade*(1.34+2.12*frac(.31+i*.32633)));
        obj.updateMatrix();
        dust.setMatrixAt(id*grains+i,obj.matrix);
        const fire=fade*(1.18+10.11*Math.cos(i+time*6)**6);
        dust.setColorAt(id*grains+i,tint.setRGB(fire,fire*.56,fire*.114));
      }
    }
    for(const s of shells)s.p.needsUpdate=s.c.needsUpdate=true;
    dust.instanceMatrix.needsUpdate=dust.instanceColor.needsUpdate=true;
  }
  group.visible=false;
  return {group,tick,dispose(){
    for(const {geo,mesh} of shells){geo.dispose();mesh.material.dispose()}
    dust.geometry.dispose();dust.material.dispose();dust.dispose();
  }};
}

// A celestial shell below the distant sky and behind the moon. Repeat
// in longitude only. The poles taper into the common atmospheric sky.
// Original painted star field for Moon Bay, generated with OpenAI ImageGen.
function starClouds(T,parent) {
  let requested=false,disposed=false,shell;
  function ensure(illumination) {
    if(shell)shell.material.opacity=.24+.76*T.MathUtils.smoothstep(illumination,.19,1);
    if(requested || typeof document==='undefined')return;
    requested=true;
    new T.TextureLoader().load('/art-desk/assets/showcase/moon-bay/star-clouds.png?v=1a6abc2ec23c',map=>{
      if(disposed){map.dispose();return}
      map.colorSpace=T.SRGBColorSpace;
      map.wrapS=T.MirroredRepeatWrapping;
      const sphere=new T.SphereGeometry(1790,144,80);
      const uv=sphere.attributes.uv;
      const colours=new T.BufferAttribute(new Float32Array(uv.count*3),3);
      for(let i=0;i<uv.count;i++){
        const a=(uv.getY(i)-.5)*Math.PI;
        const gain=T.MathUtils.smoothstep(a,.026,.20)*(1-T.MathUtils.smoothstep(a,.72,.837));
        const longitude=(.75-uv.getX(i))*4;
        const bend=.021*Math.sin(longitude*Math.PI*1.5)*Math.sin(7*a);
        uv.setXY(i,.48+longitude+.022*Math.sin(12*a+Math.PI*longitude),
          T.MathUtils.clamp((a-.04+bend)/.786,0,1));
        const exposure=gain*(1-.21*T.MathUtils.smoothstep(Math.abs(longitude),.28,.48));
        colours.setXYZ(i,exposure*1.24,exposure*.91,exposure*.76);
      }
      sphere.setAttribute('color',colours);
      const ink=new T.MeshBasicNodeMaterial({map,opacity:.24,
        side:T.BackSide,blending:T.AdditiveBlending,transparent:true,depthWrite:false,fog:false});
      const {texture,attribute,vec3}=T.TSL;
      ink.colorNode=texture(map).rgb.pow(vec3(1.35,1.46,1.52)).mul(attribute('color','vec3'));
      shell=new T.Mesh(sphere,ink);
      shell.renderOrder=-1200;
      parent.add(shell);
    },undefined,()=>{if(!disposed)console.warn('Moon Bay: using the atmospheric sky alone')});
  }
  return {ensure,dispose(){
    disposed=true;
    if(!shell)return;
    shell.geometry.dispose();shell.material.map.dispose();shell.material.dispose();
  }};
}
