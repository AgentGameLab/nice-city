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
  const integral=wgslFn(`
    fn hearthLight(entry:vec3<f32>,eye:vec3<f32>,phase:f32,blue:f32,power:f32) -> vec3<f32> {
      if(blue<.5 || entry.x<0.){return vec3f(1.);}
      let d=normalize(entry-eye);
      let origin=entry-vec3f(3.09,.702,1.135);
      let exit=(select(-1.,1.,d.x>0.)*vec3f(.245,0.,0.)+
        vec3f(0.,select(-.495,.403,d.y>0.),0.)+
        select(-1.,1.,d.z>0.)*vec3f(0.,0.,.536)-origin)/(d+vec3f(.000001));
      let far=max(.0,min(exit.x,min(exit.y,exit.z)));
      let dt=far/40.;
      var rgb=vec3f(0.);
      var throughput=1.;
      for(var j=0; j<40; j++){
        let p=origin+d*((f32(j)+.5)*dt);
        let h=p.y+.288;
        // Opaque splits terminate the ray. Their irregular outer skins are
        // slightly wider than these cores and still pick up light at the edges.
        let t=(p.z+.464)/.918;
        let dx=vec3f(.226,.069,-.088)-.021*t-p.x;
        let dy=p.y+.283-.012*t-.021*sin(vec3f(0.,2.,4.)+4.4*t);
        let distances=sqrt(dx*dx+dy*dy);
        let nearest=select(1.,min(distances.x,min(distances.y,distances.z))-.067,t>0. && t<1.);
        let uLog=(p.z+.33)/.694;
        let crossDistance=select(1.,length(p.xy-vec2f(.158-.283*uLog,-.167+.081*uLog))-.055,
          uLog>0. && uLog<1.);
        let bark=min(nearest,crossDistance);
        let fuel=1.-smoothstep(.31,.51,abs(p.z));
        let r=vec3f(p.x*12.,h*6.7-phase*3.41,p.z*11.6);
        let roll=hearthNoise(r*.62+vec3f(0.,phase*1.6,0.));
        let u=r+vec3f(roll,roll*.3,roll*1.7)*(.46+1.7*h);
        let plume=hearthNoise(u);
        let curl=hearthNoise(u*2.43+vec3f(phase*.35,-phase,0.));
        let edge=hearthNoise(u*5.4-vec3f(0.,phase,0.));
        if(bark<.018){
          let grain=hearthNoise(p*vec3f(119.,213.,93.));
          let underside=1.-smoothstep(-.099,.011,h);
          let shell=1.-smoothstep(.0,.018,bark+grain*.012);
          let contact=smoothstep(-.174,-.036,p.x)+underside*.51;
          rgb+=throughput*vec3f(.099,.012,.001)*shell*contact*fuel;
          if(bark+grain*.012<.004){break;}
        }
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
          smoothstep(-.082-.053*rise,-.019-.047*rise,p.x)*(1.-smoothstep(.178,.24,p.x));
        let heat=smoothstep(.00,.58,front+.143-.28*h+.13*sheet);
        let fire=mix(vec3f(1.42,.122,.005),vec3f(9.14,3.78,.637),heat);
        let ash=vec3f(.41,.031,.002)*cinders*smoothstep(.04,.17,-h+plume*.103+.038)
          *smoothstep(-.197,-.135,h);
        let opacity=1.-exp(-dt*gate*flares*26.7);
        rgb+=throughput*(opacity*fire+dt*(ash*core*fuel*5.2+
          vec3f(.22,.019,.004)*smoothstep(-.12,.09,body)*gate));
        throughput*=1.-opacity*.927;
      }
      return rgb*power;
    }
  `,[noise]);
  const eye=modelWorldMatrixInverse.mul(vec4(cameraPosition,1)).xyz;
  mesh.material.colorNode=integral(positionLocal,eye,clock,vertexColor().b,power);
  mesh.material.maskNode=T.TSL.frontFacing;
  const path=T.TSL.normalViewGeometry.dot(T.TSL.positionViewDirection).abs().pow(1.79);
  const particle=vertexColor().b.lessThan(.4).select(path.pow(1.56),float(1));
  mesh.material.opacityNode=positionLocal.x.lessThan(0).select(path,particle);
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
    if(socket.draught)socket.draught.value.set(.036*Math.cos(time*3.37),.41*(power.value-1),
      .15*Math.sin(5.1*time-.28*Math.cos(9.62*time))+.063*Math.cos(7.51*time));
  };
}
