// A slow intake of air builds the same fire in the coal bed, the gas
// integral and the point light. Sample absolute time rather than integrating
// per display frame so a seek and a live visit have the same brightness.
export function hearthPower(t) {
  const draft=.161*Math.sin(3.17*t-.72*Math.sin(1.93*t))+.097*Math.sin(6.27*t+.19);
  // The short, fast curls do not change the output of the entire fuel bed.
  const inlet=draft+.021*Math.sin(9.38*t+.91)+.008*Math.sin(13.61*t+.48);
  return 1+.327*Math.tanh(3.86*inlet);
}

function bedGlow(T,root) {
  const {position,color}=root.getObjectByName('lodge-lit').geometry.attributes;
  // All clinker vertices are submitted together. Keep the mantle and candle
  // part of the shared emission batch untouched.
  let first=position.count,last=0;
  for(let i=0;i<position.count;i++) {
    if(position.getY(i)<.34 && position.getX(i)>2.6 && position.getZ(i)>.53) {
      first=Math.min(first,i); last=i+1;
    }
  }
  const offset=first*3,rest=color.array.slice(offset,last*3);
  color.setUsage(T.DynamicDrawUsage);
  const phase=new Float32Array(last-first);
  for(let k=first;k<last;k++){
    const z=position.getZ(k),x=position.getX(k);
    phase[k-first]=17.8*z+12.7*x+2.3*Math.sin(32.6*z-43*x);
  }
  return (power,clock)=>{
    const intensity=.56+.44*power;
    for(let j=0;j<phase.length;j++){
      // Bright clinker draws air through separate pockets. Dark ash
      // follows the mean temperature and never flashes with the gas.
      const i=j*3,p=phase[j],lit=Math.min(1,Math.max(0,rest[i]-.17)*2);
      const wave=.43*Math.sin(clock*3.51+p)+.37*Math.cos(clock*5.3-.71*p);
      const feed=intensity*(1+lit*wave);
      for(let c=0;c<3;c++)color.array[offset+i+c]=rest[i+c]*feed;
    }
    color.clearUpdateRanges();
    color.addUpdateRange(offset,rest.length);
    color.needsUpdate=true;
  };
}

// The ray starts on the actual front surface of the firebox volume. Entry,
// travel and extinction are measured in lodge metres, also on a rotated plot.
// Only its visible pixels run the integral. The spark mesh uses the same draw.
export function lightFirebox(T,root) {
  const mesh=root.getObjectByName('lodge-ember');
  // A light probe can start inside the gas. Trace both sides for queries,
  // and shade only the entry surface for cameras outside the fireplace.
  mesh.material.side=T.DoubleSide;
  mesh.material.forceSinglePass=true;
  if(!T.TSL) return;
  const {wgslFn,positionLocal,modelWorldMatrixInverse,cameraPosition,vec4,vertexColor,uniform,float}=T.TSL;
  const clock=uniform(0),power=uniform(hearthPower(0)),feedBed=bedGlow(T,root);
  const noise=wgslFn(`
    fn hearthNoise(q:vec3<f32>) -> f32 {
      let cell=floor(q);
      let s=fract(q);
      let w=s*s*(3.-2.*s);
      let index=vec4f(dot(cell,vec3f(1.,53.,157.)))+vec4f(0.,1.,53.,54.);
      var a=fract(index*0.1031);
      var b=fract((index+157.)*0.1031);
      a=fract((a+19.19)*(a+3.17)*a*71.19);
      b=fract((b+19.19)*(b+3.17)*b*71.19);
      let v=mix(a,b,w.z);
      let u=mix(v.xz,v.yw,w.x);
      return mix(u.x,u.y,w.y)-.5;
    }
  `);
  // Resolve dark flakes between the live coals inside each triangle.
  // Leave the other lights and their day/night multiplier alone.
  const clinker=wgslFn(`
    fn clinker(at:vec3<f32>,red:f32) -> f32 {
      if(at.y>=.34 || at.x<=2.6 || at.z<=.53){return 1.;}
      let a=hearthNoise(at*vec3f(72.,34.,64.));
      let b=hearthNoise(at*vec3f(201.,155.,178.));
      let c=hearthNoise(at*vec3f(472.,254.,419.));
      let edge=abs(a+.27*b+.113*c);
      let gap=1.-smoothstep(.017,.085,edge);
      let crust=smoothstep(.073,.31,edge+.25*c);
      let glow=.47+.89*gap+.83*crust+.46*b+.21*c;
      return mix(1.,glow,smoothstep(.012,.22,red));
    }
  `,[noise]);
  const bed=root.getObjectByName('lodge-lit').material;
  bed.colorNode=T.TSL.materialColor.rgb.mul(clinker(positionLocal,vertexColor().r));
  // Fissures glow on the same opaque wood seen by a visitor, the brass
  // reflections and the depth pass. Measure the bands along the two grain
  // directions, with a slower bed response than the rising gas.
  const embers=wgslFn(`
    fn scorchedWood(at:vec3<f32>,normal:vec3<f32>,scorch:f32,phase:f32,power:f32) -> vec3<f32> {
      let p=at-vec3f(3.09,.702,1.135);
      if(abs(scorch)<.5){return vec3f(0.);}
      let across=scorch<0.;
      let groove=smoothstep(.099,.84,abs(scorch)-1.);
      let x=select(p.x+.023*p.z,p.x+.487*p.z,across);
      let v=vec3f(x,p.y,p.z);
      let a=hearthNoise(v*vec3f(66.,59.,14.));
      let b=hearthNoise(v*vec3f(131.,161.,61.));
      let c=hearthNoise(v*vec3f(357.,397.,155.));
      let d=hearthNoise(v*vec3f(18.,14.,6.));
      let ridge=abs(a+.29*b+.14*c);
      let line=1.-smoothstep(.009,.058,ridge);
      let cross=1.-smoothstep(.004,.037,abs(hearthNoise(v*vec3f(28.,34.,30.))+.16*b));
      let breakage=smoothstep(-.22,.27,b+.55*c-.22*a);
      let split=max(line,.66*cross)*breakage*(.37+1.18*groove);
      let under=1.-smoothstep(-.71,.74,normal.y);
      let heat=smoothstep(-.13,.41,d+.113*under+.081*sin(phase*1.91+p.z*9.)+.061*a);
      let age=mix(.53,1.,1.-smoothstep(-.34,-.13,p.y));
      let charred=.41+.74*b+.27*c;
      let ash=vec3f(.109,.068,.044)*max(0.,charred)*smoothstep(.038,.26,ridge)*(.71+.51*d)*(1.-groove);
      let hot=(.007+heat*(.044+.15*max(-.24,a)+.157*groove)+split*heat*(.26+1.53*heat))*
          (.21+.49*age+.53*under)*(.83+.17*power);
      return ash+vec3f(1.,.107+.073*heat,.007)*hot;
    }
  `,[noise]);
  const bark=root.getObjectByName('lodge-wood');
  bark.material.userData.coals=embers(positionLocal,T.TSL.normalLocal,T.TSL.attribute('scorch','float'),clock,power);
  const integral=wgslFn(`
    fn hearthLight(entry:vec3<f32>,eye:vec3<f32>,phase:f32,blue:f32,power:f32,solid:f32) -> vec4<f32> {
      if(blue<.5 || entry.x<0.){return vec4f(1.,1.,1.,0.);}
      let d=normalize(entry-eye);
      let origin=entry-vec3f(3.09,.702,1.135);
      let exit=(vec3f(select(-.047,.245,d.x>0.),0.,0.)+
        vec3f(0.,select(-.495,.403,d.y>0.),0.)+
        select(-1.,1.,d.z>0.)*vec3f(0.,0.,.536)-origin)/(d+vec3f(.000001));
      let bounds=max(.0,min(exit.x,min(exit.y,exit.z)));
      let far=select(bounds,min(bounds,solid),solid>=0.);
      let dt=far/40.;
      var rgb=vec3f(0.);
      var throughput=1.;
      for(var j=0; j<40; j++){
        let p=origin+d*((f32(j)+.5)*dt);
        let h=p.y+.288;
        // The solid depth is the actual split, including its bark and
        // splintered ends. For probes without opaque depth keep a
        // conservative core to avoid lighting straight through a billet.
        if(solid<0.){
          let t=(p.z+.464)/.918;
          let dx=vec3f(.226,.069,-.088)-.021*t-p.x;
          let dy=p.y+.283-.012*t-.021*sin(vec3f(0.,2.,4.)+4.4*t);
          let d2=dx*dx+dy*dy;
          let uLog=(p.z+.33)/.694;
          let side=p.xy-vec2f(.204-.338*uLog,-.153-.018*uLog);
          if((t>.04 && t<.96 && min(d2.x,min(d2.y,d2.z))<.0032) ||
            (uLog>.07 && uLog<.93 && dot(side,side)<.0016)){break;}
        }
        let fuel=1.-smoothstep(.31,.51,abs(p.z));
        let r=vec3f(p.x*12.,h*6.7-phase*3.41,p.z*11.6);
        let roll=hearthNoise(r*.62+vec3f(0.,phase*1.6,0.));
        let u=r+vec3f(roll,roll*.3,roll*1.7)*(.46+1.7*h);
        let plume=hearthNoise(u);
        let curl=hearthNoise(u*2.43+vec3f(phase*.35,-phase,0.));
        let edge=hearthNoise(u*5.4-vec3f(0.,phase,0.));
        let stream=sin(p.z*32.+roll*6.+plume*3.);
        let holes=hearthNoise(u*3.7+vec3f(5.,phase*.57,.7));
        let curtain=hearthNoise(u*1.37+vec3f(.7,phase*.33,2.9));
        // Combustion starts in the air channels between the three splits.
        // There is no luminous layer across the front of the nearest log.
        let rise=smoothstep(.017,.293,h);
        let drift=roll*(.037+.168*rise)+stream*.027;
        let channel=min(abs(p.x+.012),abs(p.x-.145));
        let spread=mix(channel,abs(p.x-.043+drift),rise);
        let core=1.-smoothstep(.004,.083+.079*rise,spread);
        let turbulence=.076*stream+.56*plume+.31*roll+.26*curl+.122*edge;
        let height=1.22*max(h,0.)/sqrt(power)+.28*abs(p.z);
        let body=.39*core+.31*fuel+turbulence-height-1.32*spread-.39+.29*(power-1.);
        // The reaction front is brightest along a thin band where
        // draught mixes fuel vapour with air. In its wake, soot gives
        // a softer orange core that breaks up well before the tip.
        let front=body+(.058+.13*rise)*edge-.037*curl+.131*curtain;
        let sheet=1.-smoothstep(.008,.123,abs(front+.029));
        let licks=smoothstep(-.081,.19,plume+.78*curtain+.29*holes+.068);
        let flares=(sheet*.81+.43*smoothstep(-.016,.084,front))*mix(.33,1.,licks);
        let intake=smoothstep(-.126,-.032,h+.03*roll+.038*plume);
        let cinders=smoothstep(-.45,.35,plume+curl*.63+sin(p.z*49.+p.x*31.)*.76);
        let gate=fuel*intake*mix(.079+.67*cinders,1.,smoothstep(-.068,.059,h))*(1.-smoothstep(.55,.68,h))*
          smoothstep(-.041,.007-.038*rise,p.x)*(1.-smoothstep(.178,.24,p.x));
        let heat=smoothstep(.00,.58,front+.143-.28*h+.13*sheet);
        let fire=mix(vec3f(1.42,.122,.005),vec3f(9.14,3.78,.637),heat);
        let ash=vec3f(.41,.031,.002)*cinders*smoothstep(.04,.17,-h+plume*.103+.038)
          *smoothstep(-.197,-.135,h);
        let opacity=1.-exp(-dt*gate*flares*26.7);
        rgb+=throughput*(opacity*fire+dt*(ash*core*fuel*5.2+
          vec3f(.22,.019,.004)*smoothstep(-.12,.09,body)*gate));
        throughput*=1.-opacity*.927;
      }
      return vec4f(rgb*power,1.-throughput);
    }
  `,[noise]);
  const eye=modelWorldMatrixInverse.mul(vec4(cameraPosition,1)).xyz;
  const {Fn,positionView,linearDepth,viewportDepthTexture,cameraNear,cameraFar}=T.TSL;
  const solid=Fn((_,builder)=>{
    const target=builder.renderer.getRenderTarget();
    if(!target||target.samples>0||!target.depthTexture)return float(-1);
    // Convert the separation along the optical axis to the length of this
    // camera ray in room metres, including a scaled or rotated workshop.
    const depth=linearDepth(viewportDepthTexture()).sub(linearDepth());
    const scale=positionLocal.sub(eye).length().div(positionView.z.negate().max(.0001));
    return depth.mul(cameraFar.sub(cameraNear)).mul(scale).max(0);
  })();
  // The ray already accumulated emission front to back. Only the unabsorbed
  // fraction of the fireback reaches the eye. Sparks and candles emit
  // without extinguishing the brick behind them in the same draw.
  const gas=integral(positionLocal,eye,clock,vertexColor().b,power,solid);
  mesh.material.blending=T.CustomBlending;
  mesh.material.blendSrc=T.OneFactor;
  mesh.material.blendDst=T.OneMinusSrcAlphaFactor;
  mesh.material.blendSrcAlpha=T.ZeroFactor;
  mesh.material.blendDstAlpha=T.OneFactor;
  mesh.material.maskNode=T.TSL.frontFacing;
  const path=T.TSL.normalViewGeometry.dot(T.TSL.positionViewDirection).abs().pow(1.79);
  const particle=vertexColor().b.lessThan(.4).select(path.pow(1.56),float(1));
  const weight=positionLocal.x.lessThan(0).select(path,particle);
  mesh.material.colorNode=gas.mul(vec4(weight,weight,weight,1));
  mesh.material.opacityNode=float(1);
  mesh.material.fog=false;
  const react=root.userData.react;
  const socket=root.userData.lights.find(l=>l.y<1);
  const nominal=socket.intensity;
  root.userData.react=(id,signals,time=0)=>{
    react(id,signals,time);
    clock.value=time;
    power.value=hearthPower(time);
    feedBed(power.value,time);
    socket.intensity=nominal*power.value;
    // Tilting flames move the centre of emission across the fireback.
    if(socket.draught)socket.draught.value.set(.064*Math.cos(time*3.37),.57*(power.value-1),
      .15*Math.sin(5.1*time-.28*Math.cos(9.62*time))+.063*Math.cos(7.51*time));
  };
}
