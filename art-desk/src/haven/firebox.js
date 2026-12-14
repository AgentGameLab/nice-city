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
    fn hearthLight(entry:vec3<f32>,eye:vec3<f32>,phase:f32,blue:f32,power:f32,solid:f32,pixel:vec2<f32>) -> vec4<f32> {
      if(blue<.5 || entry.x<0.){return vec4f(1.,1.,1.,0.);}
      let d=normalize(entry-eye);
      let origin=entry-vec3f(3.09,.702,1.135);
      let exit=(vec3f(select(-.047,.245,d.x>0.),0.,0.)+
        vec3f(0.,select(-.495,.403,d.y>0.),0.)+
        select(-1.,1.,d.z>0.)*vec3f(0.,0.,.536)-origin)/(d+vec3f(.000001));
      let bounds=max(.0,min(exit.x,min(exit.y,exit.z)));
      let far=select(bounds,min(bounds,solid),solid>=0.);
      let dt=far/40.;
      // Stratify the entry phase over the pixel grid. Hold it fixed
      // in time to avoid a moving moiré pattern on a drifting flame.
      let jitter=fract(52.982*fract(dot(floor(pixel),vec2f(.06711056,.00583715))));
      var rgb=vec3f(0.);
      var throughput=1.;
      for(var j=0; j<40; j++){
        let p=origin+d*((f32(j)+.05+.9*jitter)*dt);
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
        // The gas rises in two opposed draughts from the gaps between
        // billets. Accelerating advection stretches the top of a curl
        // without tying its root to a sideways sweep of the chimney.
        let rise=smoothstep(.01,.36,h);
        let age=sqrt(.1+max(h,-.084))-.316;
        let buoy=age-.94*phase;
        let flow=vec3f(6.7*p.x,5.9*buoy,7.3*p.z);
        let roll=hearthNoise(flow+vec3f(.61,phase*1.47,4.73));
        let shear=hearthNoise(flow.zyx*1.32+vec3f(.71,.68*phase,.59));
        let x=p.x+(.017+.144*rise)*shear;
        let z=p.z+.018*shear+(.024+.206*rise)*roll;
        let fade=1.-smoothstep(.31,.489,abs(p.z));
        let stream=vec3f(x*10.,buoy*6.9,z*12.3);
        let tuft=hearthNoise(stream+vec3f(3.52,phase*.97,.75));
        let curl=hearthNoise(stream*2.37+vec3f(tuft*.82,phase*1.86,.5*roll));
        let edge=hearthNoise(stream*5.1+vec3f(curl*.47,phase*5.3,tuft*.4));
        let spread=.019+.004*rise;
        let dx=abs(vec2f(x+.011-.026*rise,x-.143+.044*rise)+(.018*tuft+.013*curl));
        let core=1.-smoothstep(.003,spread*1.76,min(dx.x,dx.y));
        let side=select(3.1,.0,dx.x<dx.y);
        let gaps=sin(z*23.+roll*3.31+side+tuft*1.45);
        let draft=.071*gaps+.072*roll+.116*shear;
        let mixdown=tuft*.247+curl*.128+edge*.054;
        let heat=.002+.176*core+1.31*draft+1.36*mixdown-.695*max(0.,h)/sqrt(power)
          -.173*abs(p.z)+.105*(power-1.);
        let body=heat-1.71*min(dx.x,dx.y);
        // Separate the narrow reaction zone from the hot luminous soot.
        // A cool, optically thin base gives way to a golden mantle and
        // then dark orange filaments. Density is not a proxy for hue.
        let ribbon=1.-smoothstep(.002,.064,abs(body-.036));
        let soot=smoothstep(-.008,.105,body)*(1.-smoothstep(.079,.244,body));
        let air=smoothstep(-.127,-.045,h+tuft*.038+.031*roll);
        let cinders=smoothstep(-.5,.32,tuft+curl*.73+sin(z*48.+x*31.)*.77);
        let gate=fade*air*mix(.056+.67*cinders,1.,smoothstep(-.076,.067,h))*
          (1.-smoothstep(.54,.678,h))*smoothstep(-.047,-.024,p.x)*(1.-smoothstep(.188,.239,p.x));
        let base=1.-smoothstep(.011,.13,h+mixdown*.55);
        let flicker=smoothstep(-.19,.22,tuft+.29*edge+.33*shear-.127*roll);
        let hot=smoothstep(.022,.234,heat+.038*ribbon+.043*curl-.097*h);
        let amber=vec3f(1.57,.13,.003)+vec3f(13.2,6.24,.54)*hot;
        let blueCore=vec3f(.24,.41,1.23)*ribbon*base*(.25+.23*cinders);
        let ash=vec3f(.48,.039,.003)*cinders*smoothstep(.048,.142,-h+tuft*.09+.039)
          *smoothstep(-.197,-.135,h);
        let opacity=1.-exp(-dt*gate*soot*8.13);
        let flame=amber*(soot*.52+ribbon*(.09+.26*flicker))*(1.-.53*base);
        rgb+=throughput*dt*(gate*(flame+blueCore)*22.46+ash*core*fade*6.);
        throughput*=1.-opacity;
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
  const gas=integral(positionLocal,eye,clock,vertexColor().b,power,solid,T.TSL.viewportCoordinate.xy);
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
