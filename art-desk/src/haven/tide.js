import * as T from 'three';
import { reflector, uniform, texture, vec3, vec2, sin, mix, dot, pow, normalize, cameraPosition,
  positionLocal, positionWorld, screenUV, max, length, smoothstep, clamp, float, cameraFar, cameraNear,
  viewportDepthTexture, viewportSharedTexture, linearDepth, exp, abs, reflect, Fn } from 'three/tsl';
import { chartHarbor, chartSize, span } from './water-survey.js';

// Sample one periodic slope field at three scales and independent wind speeds.
function rippleField() {
  const N=256, texels=new Uint8Array(N*N*4);
  const field=new Float32Array(N*N);
  // Integer phase indices repeat after N texels. Borrow the first
  // row's worth of doubles from the still-empty output buffer.
  const wave=new Float64Array(texels.buffer,0,N);
  let seed=93;
  for(let j=0;j<39;j++){
    seed=Math.imul(seed,1664525)+1013904223>>>0;
    const m=(seed%67)+4,n=(seed>>12)%34-10,phase=(seed%10)*.9;
    const norm=Math.sqrt(m*m+n*n);
    for(let q=0;q<N;q++)wave[q]=Math.sin(q*2*Math.PI/N+phase)/norm;
    for(let y=0;y<N;y++){
      let q=y*n;
      for(let i=y*N,end=i+N;i<end;i++,q+=m)field[i]+=wave[q&(N-1)];
    }
  }
  const byte=v=>T.MathUtils.clamp(128+v*1060,0,255);
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){
    const i=x+N*y;
    texels[i*4]=byte(field[(x+1)%N+y*N]-field[i]);
    texels[i*4+1]=byte(field[(y+1)%N*N+x]-field[i]);
    texels[i*4+2]=byte(field[i]*.45);texels[i*4+3]=0;
  }
  // Suspended bubbles need their own footprint. Reuse alpha, independent
  // of the wind-aligned height derivatives. Wrap even the edge clusters.
  const sample=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)>>>8)/16777216;
  for(let j=0;j<5700;j++){
    const x=sample()*N,y=sample()*N,r=.72+sample()**3*1.87;
    const strength=147+108*sample(),r2=r*r;
    for(let a=Math.ceil(y-r);a<=y+r;a++)for(let b=Math.ceil(x-r);b<=x+r;b++){
      const q=((a-y)**2+(b-x)**2)/r2;
      if(q>1)continue;
      const k=4*((a&(N-1))*N+(b&(N-1)))+3;
      texels[k]=Math.max(texels[k],strength*Math.min(1,(1-q)*2.7)*(.69+.47*q));
    }
  }
  const map=new T.DataTexture(texels,N,N);
  map.wrapS=map.wrapT=T.RepeatWrapping;map.anisotropy=4;
  map.generateMipmaps=true;map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true;
  return map;
}

// Stamp pressure pulses into a metre-locked patch. Once released, their
// centres remain in the water, including when the skiff stops or turns.
// R/G encode horizontal normal perturbation, B lift, A entrained air.
export function displacementPatch() {
  const side=192, spacing=.124, span=side*spacing, period=.29;
  const data=new Uint8Array(side*side*4),work=new Float32Array(data.length);
  const map=new T.DataTexture(data,side,side);
  map.magFilter=map.minFilter=T.LinearFilter;
  const origin=new T.Vector2(), pulses=[];
  let previous=-1,active=false;
  function neutral(){
    data.fill(128);
    for(let i=3;i<data.length;i+=4)data[i]=0;
    map.needsUpdate=true;
    active=false;
  }
  neutral();
  function clear(){
    if(active)neutral();
    pulses.length=0;
    previous=-1;
  }
  function stamp(x,z,radius,width,energy,phase,frontX=0,frontZ=0){
    const reach=radius+width*2.6;
    const u=(x-origin.x)/spacing+side/2-.5,v=(z-origin.y)/spacing+side/2-.5;
    const n=reach/spacing;
    for(let j=Math.max(0,Math.ceil(v-n));j<=Math.min(side-1,v+n);j++){
      const dz=(j-v)*spacing;
      for(let i=Math.max(0,Math.ceil(u-n));i<=Math.min(side-1,u+n);i++){
        const dx=(i-u)*spacing,r=Math.sqrt(dx*dx+dz*dz);
        const q=(r-radius)/width;
        if(Math.abs(q)>2.6||r<.006)continue;
        const facing=(frontX*dx+frontZ*dz)/r;
        const a=energy*Math.exp(-q*q)*(1-.71*facing*facing);
        const angle=2.6*q+phase;
        const slope=a*Math.sin(angle),lift=a*Math.cos(angle);
        const k=4*(i+j*side);
        work[k]+=slope*dx/r;
        work[k+1]+=slope*dz/r;
        work[k+2]+=lift;
        // The slope can propagate below the breaking threshold.
        const breaking=Math.max(0,lift-.223);
        work[k+3]=Math.max(work[k+3],breaking);
      }
    }
  }
  function update(eye,now,boats,posts){
    if(now<previous||now-previous>.5)clear();
    // The wave grid moves by whole texels only. Approaching the next
    // mooring must not change the phase of a departing wave packet.
    origin.set(Math.round(eye.x/spacing)*spacing,Math.round(eye.z/spacing)*spacing);
    for(let i=pulses.length-1;i>=0;i--)if(now-pulses[i].at>=2.5)pulses.splice(i,1);
    if(previous>=0){
      const at=Math.floor(now/period)*period;
      if(at>previous)for(const body of boats){
        const {p,speed,object}=body;
        if(body.distance>400)continue;
        const e=object.matrixWorld.elements,scale=Math.hypot(e[8],e[10]);
        if(scale<.001)continue;
        const dx=e[8]/scale,dz=e[10]/scale;
        // Plunging sections radiate across their tangent even at a
        // mooring. Each pulse stays in the water when the craft rolls back.
        if(body.strikes)for(const point of body.strikes){
          if(point.rate<.046)continue;
          pulses.push({x:point.x,z:point.z,at,stern:true,
            dx:point.side?dx:dz,dz:point.side?dz:-dx,
            energy:Math.min(.71,point.rate*1.61)});
        }
        if(Math.abs(speed)<.13)continue;
        const bow=Math.sign(speed)*body.s*scale*.86-speed*(now-at);
        const impulse=.74+.21*Math.sin(5.13*at+.57*p.x)+.16*Math.sin(11.31*at-.97*p.z);
        pulses.push({x:p.x+dx*bow,z:p.z+dz*bow,dx,dz,at,
          energy:T.MathUtils.smoothstep(Math.abs(speed),.12,1.91)*impulse});
        // Release a second wake from each quarter. Store the world
        // position so foam separates from a moving or turning hull.
        const aft=Math.sign(speed)*body.s*scale*-.65-speed*(now-at);
        for(const sign of [-1,1]){
          const heel=object.rotation.z;
          const width=sign*(body.r??.47)*scale*(.86-sign*heel);
          pulses.push({x:p.x+dx*aft+dz*width,z:p.z+dz*aft-dx*width,
            dx,dz,at,stern:true,energy:T.MathUtils.smoothstep(Math.abs(speed),.12,2.03)*(.57-.88*sign*heel)*impulse});
        }
      }
    }
    previous=now;
    const near=post=>Math.abs(post.x-origin.x)<=span*.5+1&&Math.abs(post.z-origin.y)<=span*.5+1;
    if(!pulses.length&&!posts.some(near)){
      if(active)neutral();
      return;
    }
    active=true;
    work.fill(0);
    for(const wave of pulses){
      const age=now-wave.at;
      const energy=wave.energy*T.MathUtils.smoothstep(age,0,.19)*Math.exp(-age*.67)
        *(1-T.MathUtils.smoothstep(age,1.74,2.5));
      const reach=wave.stern?.09+.65*age:.18+age*1.46;
      const width=wave.stern?.19+age*.027:.24+age*.065;
      stamp(wave.x,wave.z,reach,width,energy*1.46,-age*2.7,wave.dx,wave.dz);
    }
    for(const post of posts){
      if(!near(post))continue;
      const phase=post.x*1.73+post.z*2.18-now*6.8;
      stamp(post.x,post.z,post.radius+.092,.24,.29+.09*Math.sin(phase*.47),phase);
    }
    for(let k=0;k<data.length;k+=4){
      const i=k/4,j=Math.floor(i/side),x=i-j*side;
      const fade=Math.min(1,Math.min(x,j,side-1-x,side-1-j)*.14);
      for(let c=0;c<3;c++)data[k+c]=128+Math.round(T.MathUtils.clamp(work[k+c]*fade*107,-127,127));
      data[k+3]=Math.min(255,work[k+3]*fade*253);
    }
    map.needsUpdate=true;
  }
  return {map,origin,span,update,clear};
}

// Sum metre-scale components in world space. Use the same phases in the
// vertex displacement and in its analytical gradient for specular transport.
// The last two, shorter components only contribute below the mesh spacing.
const waves=[
  [5.71,.12,.021,2.17],[4.26,.58,.016,0],[3.09,-.44,.012,4.18],
  [2.54,1.68,.0081,5.73],[2.08,-2.39,.0061,2.01],[1.69,.84,.0049,4.73],
  [1.33,-.86,.0036,3.11],[.95,.32,.0021,1.34],[.785,1.227,.0017,.72],
].map(([metres,angle,amplitude,origin])=>{
  const k=2*Math.PI/metres;
  return {metres,x:k*Math.cos(angle),z:k*Math.sin(angle),omega:Math.sqrt(9.81*k),amplitude,origin};
});
function displacement(x,z,t){
  let y=0;
  for(const wave of waves){
    if(wave.metres<1.1)continue;
    y+=wave.amplitude*Math.sin(x*wave.x+z*wave.z-t*wave.omega+wave.origin);
  }
  return y*(1-T.MathUtils.smoothstep(Math.hypot(x,z),46,86));
}
// Relative entry speed of each hull station. Rising water has the
// same effect as a dipping gunwale. Seeks must not spray the new berth.
export function loadWaterline(point,x,y,z,surface,dt) {
  const gap=y-surface;
  // Calling an idle skiff to the other landing moves it in one tick.
  // Allow normal travel and roll, but never difference two remote waves.
  const valid=dt>0 && dt<.25 && Number.isFinite(point.gap)
    && (point.x-x)**2+(point.z-z)**2<(.1+8*dt)**2;
  const rate=valid?(point.gap-gap)/dt:0;
  const air=T.MathUtils.smoothstep(rate,.059,.243);
  point.air=valid?Math.max(air,(point.air||0)*Math.exp(-5.8*dt)):0;
  point.x=x;point.z=z;point.gap=gap;point.rate=rate;
}

function chop(q, seconds, differential) {
  let value=differential?vec2(0):float(0);
  for(const {x,z,omega,metres,amplitude,origin} of waves){
    if(!differential && metres<1.1)continue;
    const vector=vec2(x,z);
    const a=dot(q,vector).sub(seconds.mul(omega)).add(origin);
    value=value.add(differential?vector.mul(T.TSL.cos(a)).mul(-amplitude):sin(a).mul(amplitude));
  }
  return value.mul(smoothstep(46,86,length(q)).oneMinus());
}

export function makeTide(quality, sun, tint) {
  const high=quality.tier!=='low',t=uniform(0),sunDir=uniform(sun.clone()), base=uniform(tint);
  const light=uniform(1),ray=uniform(new T.Color(1,.86,.67));
  const color=new T.MeshBasicNodeMaterial(),tile=rippleField();
  // Resolve the central channel to about 50 cm, then open out the grid
  // gradually so the distant lake needs no second mesh or horizon seam.
  const grid=quality.tier==='high'?288:high?128:1;
  const patch=high?displacementPatch():null;
  const patchOrigin=uniform(new T.Vector2()),waterOrigin=uniform(new T.Vector2());
  const patchUV=q=>q.sub(patchOrigin).div(patch.span).add(.5);
  const geometry=new T.PlaneGeometry(2,2,grid,grid);
  const expand=u=>u*49+37*u**5+804*Math.pow(u,15);
  const vertices=geometry.attributes.position;
  for(let i=0;i<vertices.count;i++)vertices.setXY(i,expand(vertices.getX(i)),expand(vertices.getY(i)));
  if(high){
    const surface=vec2(positionLocal.x,positionLocal.y.negate());
    const lift=chop(surface,t,false);
    const displacement=texture(patch.map,patchUV(surface.add(waterOrigin))).level(0).b.sub(128/255);
    color.positionNode=positionLocal.add(vec3(0,0,lift.add(displacement.mul(.114))));
  }
  const water=new T.Mesh(geometry,color);
  water.rotation.x=-Math.PI/2;
  water.name='Tide';
  const centre=uniform(new T.Vector3());
  const chart=new T.DataTexture(new Uint8Array(chartSize*chartSize*4),chartSize,chartSize);
  chart.magFilter=chart.minFilter=T.LinearFilter;
  chart.needsUpdate=true;
  // Drive capillary rings with the nearest four hulls. Compute the contact
  // ellipse in the moving boat's own space, even for a rotated/scaled parcel.
  const wakes=high?Array.from({length:4},()=>({
    position:uniform(new T.Vector4(0,0,0,0)),
    axis:uniform(new T.Vector4(1,0,1,1)),
    bilge:uniform(new T.Matrix4()),skiff:uniform(0),air:uniform(new T.Vector4()),
  })):[];
  const bodies=[],posts=[],at=new T.Vector3();
  function interact(eye,now) {
    if(!high)return;
    water.getWorldPosition(at);
    waterOrigin.value.set(at.x,at.z);
    for(const body of bodies){
      const {object,p}=body;
      object.getWorldPosition(p);
      body.distance=object.visible ? eye.distanceToSquared(p) : Infinity;
    }
    bodies.sort((a,b)=>a.distance-b.distance);
    // Only bodies with a wake slot can contribute contact ripples.
    // Distant hulls still retain their transform for motion tracking.
    for(let i=0;i<bodies.length;i++){
      const body=bodies[i],{object,p}=body;
      const sample=i<wakes.length && body.distance<=3025;
      const dt=now-body.stamp;
      const axis=object.matrixWorld.elements;
      const moved=((p.x-body.previous.x)*axis[8]+(p.z-body.previous.z)*axis[10])/
        Math.max(.01,Math.hypot(axis[8],axis[10]));
      const speed=Number.isFinite(object.userData.surge)?object.userData.surge:
        dt>0 && dt<.25 ? T.MathUtils.clamp(moved/dt,-3,3) : 0;
      body.speed+=Math.min(1,Math.max(dt,0)*6)*(speed-body.speed);
      if(sample)for(const point of body.strikes){
        const {u,v}=point;
        const y=p.y+axis[1]*u+axis[9]*v;
        const x=p.x+axis[0]*u+axis[8]*v,z=p.z+axis[2]*u+axis[10]*v;
        const surface=at.y+displacement(x-at.x,z-at.z,now);
        loadWaterline(point,x,y,z,surface,body.sampled?dt:0);
      }
      body.sampled=sample;
      body.previous.copy(p);
      body.stamp=now;
    }
    patch.update(eye,now,bodies.slice(0,wakes.length),posts);
    patchOrigin.value.copy(patch.origin);
    for(let i=0;i<wakes.length;i++){
      const wake=wakes[i],b=bodies[i];
      wake.skiff.value=0;
      if(!b||b.distance>3025){wake.position.value.w=0;continue}
      const e=b.object.matrixWorld.elements,side=Math.hypot(e[0],e[2]),reach=Math.hypot(e[8],e[10]);
      if(side<1e-4||reach<1e-4){wake.position.value.w=0;continue}
      wake.position.value.set(b.p.x,b.p.z,b.speed,1-T.MathUtils.smoothstep(b.distance,1200,3025));
      wake.axis.value.set(e[0]/side,e[2]/side,b.r*side,b.s*reach);
      wake.skiff.value=b.skiff?1:0;
      const [aft,portA,portF,bow,starA,starF]=b.strikes;
      wake.air.value.set(Math.max(aft.air,portA.air),Math.max(bow.air,portF.air),
        Math.max(aft.air,starA.air),Math.max(bow.air,starF.air));
      wake.bilge.value.copy(b.object.matrixWorld).invert();
    }
  }
  function survey(runtime,origin,datum,commons) {
    bodies.length=posts.length=0;
    patch?.clear();
    for(const node of runtime.nodes.values()){
      const {haven,passage}=node.content?.userData||{};
      if(!node.group.visible||(!passage&&haven!=='boat'))continue;
      if(high&&passage){
        // Gauge and four heavy fender piles in tideway-mesh local metres.
        const pile=(x,z,r)=>{
          const point=node.content.localToWorld(new T.Vector3(x,0,z));
          const scale=node.content.matrixWorld.elements;
          posts.push({x:point.x,z:point.z,radius:r*Math.hypot(scale[0],scale[2])});
        };
        pile(-1.745,0,.13);
        for(const end of [-1,1])for(const side of [-1,1]) {
          pile(side*1.86,end*6.48,.15);
          pile(side*1.86,end*5.43,.095);
        }
      }
      const object=passage?.boat||node.content.getObjectByName('cutter-waterline')||node.content;
      const r=passage?.47:1.26,s=passage?1.46:3.76;
      const strikes=[];
      for(const sign of [-1,1]){
        strikes.push({u:0,v:sign*.915*s,side:false});
        for(const fore of [-1,1])strikes.push({u:sign*.88*r,v:fore*.32*s,side:true});
      }
      bodies.push({object,p:new T.Vector3(),previous:new T.Vector3(),stamp:-1,
        speed:0,skiff:!!passage,r,s,strikes});
    }
    centre.value.set(origin.x,datum-1.4,origin.z);
    chartHarbor(chart.image.data,runtime,origin,datum,commons);
    chart.needsUpdate=true;
  }
  function illuminate(intensity,colour,direction=sun){
    sunDir.value.copy(direction);
    light.value=Math.min(1.6,Math.max(0,intensity/8.4));
    ray.value.copy(colour);
  }
  const p=positionWorld.xz;
  const eye=normalize(cameraPosition.sub(positionWorld));
  const distance=length(cameraPosition.sub(positionWorld));
  const forward=smoothstep(5,62,distance);
  const local=positionWorld.sub(centre);
  const uv=local.xz.div(span).add(.5);
  const inside=smoothstep(.46,.5,max(abs(uv.x.sub(.5)),abs(uv.y.sub(.5)))).oneMinus();
  const bank=texture(chart,uv).mul(inside);
  const y=local.y.add(4);
  const bottom=max(y.sub(bank.r.mul(25.5)),0);
  const shade=smoothstep(-.69,.81,bank.b.mul(25.5).sub(y));
  const shelter=smoothstep(-.4,1.5,bank.g.mul(25.5).sub(y));
  const edge=bank.a;
  const sky=light.mul(.89).add(.033);
  const sunlit=light.mul(shade.oneMinus());
  // Vary the chop with the wind shadow and avoid coherent, tiled combs.
  const carrier=p.mul(.055).sub(vec2(.025,.011).mul(t));
  // Advect packets through a changing, much larger field. Rotate both
  // axes of each sample, including the gradient, back to basin metres.
  const wind=texture(tile,p.mul(.008).sub(vec2(.0033,.0017).mul(t)));
  const r1=texture(tile,carrier.add(wind.yz.sub(.5).mul(.019)));
  const other=p.mul(.084), cs=.545, sn=.83842;
  const r2=texture(tile,vec2(other.x.mul(cs).add(other.y.mul(sn)),other.y.mul(cs).sub(other.x.mul(sn)))
    .sub(vec2(.043,-.009).mul(t)).add(wind.zx.sub(.5).mul(.027)));
  const r3=texture(tile,p.yx.mul(.216).sub(vec2(.038,.079).mul(t)).add(r1.yz.sub(.5).mul(.021)));
  const gust=smoothstep(.093,.86,wind.b.mul(.816).add(wind.r.mul(.184)));
  const swell=sin(dot(p,vec2(1.25,.43)).sub(t.mul(1.6)).add(r1.z.mul(.54)));
  const cross=sin(dot(p,vec2(-.47,1.92)).sub(t.mul(1.28)).add(swell.mul(.56)));
  const d2=r2.xy.sub(.5);
  const oblique=vec2(d2.x.mul(cs).sub(d2.y.mul(sn)),d2.y.mul(cs).add(d2.x.mul(sn)));
  const wave=r1.xy.sub(.5).mul(gust.mul(.93).add(.27)).add(oblique.mul(gust.mul(-.47).add(.91)))
    .add(r3.yx.sub(.5).mul(.34));
  // The shore distance gradient bends short wavelets around piers and hulls.
  // Opposing ripples break into short arcs before reaching open water.
  const around=(x,z)=>texture(chart,uv.add(vec2(x/chartSize,z/chartSize))).a;
  const bankNormal=vec2(around(1,0).sub(around(-1,0)),around(0,1).sub(around(0,-1)));
  const roll=sin(edge.mul(36).add(t.mul(3.41)).add(r1.z.mul(1.75)).add(cross));
  const rebound=bankNormal.mul(roll).mul(smoothstep(.53,.99,edge)).mul(.54);
  let contact=vec2(0),occlusion=float(0),pearls=float(0),spindrift=float(0);
  const smoothLinear=(a,lo,hi)=>a.sub(lo).div(hi-lo).clamp(0,1);
  let solid=float(0);
  for(const wake of wakes){
    const a=wake.axis,b=wake.position;
    // Work in the skiff's actual heeled frame. Clip between the timber
    // skins only where a wave meets the hull, including when it grounds.
    const q=wake.bilge.mul(T.TSL.vec4(positionWorld,1)).xyz;
    const keel=abs(q.z).div(1.46);
    const lift=q.y.sub(keel.mul(keel).mul(.149));
    const r=float(.21).add(smoothLinear(lift,-.159,-.032).mul(.221))
      .add(smoothLinear(lift,-.032,.108).mul(.12)).add(smoothLinear(lift,.108,.248).mul(.076));
    const shell=r.sub(.016).mul(pow(keel,2.45).mul(-.91).add(1));
    const inside=abs(q.x).lessThan(shell).and(keel.lessThan(1)).and(lift.greaterThan(-.158));
    solid=max(solid,inside.select(wake.skiff,0));
    const axis=a.xy,along=vec2(axis.y.negate(),axis.x),offset=p.sub(b.xy);
    const u=dot(offset,axis).div(a.z),v=dot(offset,along).div(a.w);
    // Follow the steep closing shapes at bow and stern. At the
    // tips blend back to radial distance to keep the wave continuous.
    const end=abs(v);
    const beam=pow(float(1).sub(pow(end,1.86)).max(0),.81).mul(v.mul(-.074).add(1)).mul(.953).add(.047);
    const standard=mix(abs(u).sub(beam),length(vec2(u,v)).sub(1),smoothstep(.88,1.13,end)).mul(a.z);
    // Measure the wet perimeter at the instantaneous wave height. The
    // closing stem blends into the outer ellipse beyond the timber.
    const chine=abs(q.x).sub(shell).mul(a.z.div(.47));
    // The big boat's strakes widen with draught. At the waterline a
    // roll of only a few degrees shifts the contact by several centimetres.
    // Invert the raked stations in cutter.js at the displaced water point.
    const immersion=q.y.clamp(0,1.553).div(1.553);
    const station=q.z.div(immersion.pow(1.55).mul(.958).add(3.61)).clamp(-1,1);
    const aft=abs(station);
    const rise=aft.pow(3.45).mul(immersion.mul(immersion).mul(station.mul(.087).add(.509)).add(.067));
    const height=q.y.sub(rise);
    const width=float(.29).add(smoothLinear(height,0,.13).mul(.244))
      .add(smoothLinear(height,.13,.261).mul(.158)).add(smoothLinear(height,.261,.398).mul(.085))
      .add(smoothLinear(height,.398,.551).mul(.064)).add(smoothLinear(height,.551,.723).mul(.069))
      .add(smoothLinear(height,.723,.907).mul(.056));
    const halfBeam=aft.pow(1.86).oneMinus().max(0).pow(.81)
      .mul(station.mul(-.074).add(1)).mul(1.477).add(.063).mul(width);
    const cutter=abs(q.x).sub(halfBeam).mul(a.z.div(1.26));
    const seam=mix(cutter,chine,wake.skiff);
    const gap=mix(seam,standard,smoothstep(.91,1.04,mix(end,keel,wake.skiff)));
    const radial=axis.mul(u).add(along.mul(v.mul(a.z).div(a.w)));
    const grad=radial.div(length(radial).max(.001));
    const envelope=b.w.mul(smoothstep(-.42,-.04,gap)).mul(exp(gap.max(0).mul(-1.43)));
    const quarters=mix(wake.air.xy,wake.air.zw,smoothstep(-.5,.5,u));
    const entrain=mix(quarters.x,quarters.y,smoothstep(-.64,.64,v));
    const eddy=sin(q.z.mul(6.67).add(t.mul(3.3)).add(r2.z.mul(5.61)).add(r3.y.mul(3.7)));
    const curled=gap.sub(.017).add(r3.z.sub(.5).mul(.043));
    const curl=abs(curled).mul(-16.4).exp().mul(b.w);
    const runup=height.sub(.423).mul(4.71).clamp(0,1);
    const aeration=runup.mul(.94).mul(entrain).mul(smoothstep(.22,.78,r2.z.add(eddy.mul(.18))));
    spindrift=max(spindrift,curl.mul(aeration).mul(wake.skiff.oneMinus()));
    const compression=smoothstep(.61,1.28,eddy.add(r1.z)).mul(curl);
    spindrift=max(spindrift,compression.mul(.46).mul(entrain));
    contact=contact.add(grad.mul(curl).mul(.22).mul(wake.skiff.oneMinus()));
    contact=contact.add(grad.mul(curl).mul(eddy.mul(.22).add(.19)));
    const phase=gap.mul(22.8).sub(t.mul(5.6)).add(v.mul(2.3)).add(r2.z.mul(2.34)).add(r1.z.mul(2.73));
    const pulse=sin(phase).add(sin(phase.mul(.62).add(t.mul(1.05))).mul(.55));
    contact=contact.add(grad.mul(envelope).mul(pulse).mul(abs(b.z).mul(.146).add(high?.064:.211)));
    // Stern waves travel along a widening wedge behind the moving hull.
    const speed=abs(b.z),dx=dot(offset,axis);
    const run=dot(offset,along).negate().mul(b.z.div(speed.max(.03))).add(a.w.mul(.64));
    const drive=smoothstep(.09,1.81,speed).mul(b.w);
    // Trace the advancing shoulders of the displacement wave from the
    // forefoot. The water piles up just outside each bow, then peels
    // away. Spent bubbles and the slower radiating train move separately.
    const behind=run.add(a.w.mul(.38));
    const sweep=behind.max(0).div(a.w.max(.2)).add(.012).pow(.67).mul(a.z.mul(1.33));
    const plume=abs(dx).sub(sweep).add(r3.z.sub(.5).mul(.147)).sub(.064);
    const mass=drive.mul(smoothstep(-.24,.081,behind))
      .mul(smoothstep(.53,2.58,behind).oneMinus());
    const bowWave=mass.mul(exp(plume.mul(plume).mul(-23.6)));
    const lip=sin(plume.mul(12.8).sub(r1.z.mul(1.34)).add(t.mul(.59)));
    const outward=axis.mul(dx.div(abs(dx).max(.01))).add(along.mul(b.z.div(speed.max(.03))).mul(.48));
    contact=contact.add(outward.mul(lip).mul(bowWave).mul(.88));
    spindrift=max(spindrift,bowWave.mul(r2.z.mul(.13).add(.021)).mul(smoothstep(.13,.68,r3.r.add(pulse.mul(.16)))));
    const flank=abs(dx).sub(a.z.mul(.94)).sub(run.mul(.31));
    const range=smoothstep(-.5,.42,run).mul(smoothstep(2.21,6.7,run).oneMinus());
    const wakeEnergy=range.mul(b.w).mul(smoothstep(.08,1.21,speed))
      .mul(exp(abs(flank).mul(-2.05)));
    const crest=sin(flank.mul(27).sub(t.mul(3.12)).add(r1.z.mul(3.61)).add(r3.z.mul(1.86)).add(run.mul(2.8)));
    contact=contact.add(axis.mul(dx.div(abs(dx).max(.01))).mul(crest).mul(wakeEnergy).mul(.39));
    pearls=max(pearls,wakeEnergy.mul(.28).mul(smoothstep(.65,.93,r2.z.add(crest.mul(.21)))));
    occlusion=max(occlusion,exp(gap.max(0).mul(-4.5)).mul(b.w));
    pearls=max(pearls,smoothstep(1.12,1.55,pulse).mul(entrain).mul(envelope).mul(smoothstep(.53,.89,r3.z)));
  }
  if(high){
    color.maskNode=solid.lessThan(.5);
    const train=texture(patch.map,patchUV(p));
    // Break the capillary line with wind chop, leaving the packet itself
    // at its world position. The slope bends the actual reflected scene.
    contact=contact.add(train.rg.sub(128/255).mul(r3.z.mul(.38).add(1.11)));
    spindrift=max(spindrift,train.a.mul(r3.z.mul(.94).add(.13)));
    pearls=max(pearls,train.a.mul(.39).mul(r3.z.mul(.52).add(.59)));
  }
  const slope=high?chop(p.sub(waterOrigin),t,true).mul(3.92):vec2(swell,cross).mul(.082);
  const d=wave.mul(.52).add(slope).mul(edge.mul(-.22).add(1)).add(rebound).add(contact);
  const n=normalize(vec3(d.x.mul(.24),1,d.y.mul(.27)));
  const fresnel=pow(dot(eye,n).clamp(0,1).oneMinus(),5).mul(.975).add(.025);
  const half=normalize(eye.add(sunDir));
  const glint=pow(max(dot(n,half),0),690).mul(sunlit);
  const depthMix=smoothstep(.06,3.1,bottom);
  const mottling=r1.z.mul(.25).add(.75);
  const blue=mix(vec3(.133,.177,.118),vec3(.034,.065,.055),depthMix).mul(base);
  const ambient=sky.mul(.45).mul(shelter.mul(-.59).add(1));
  const body=blue.mul(ambient.add(sunlit.mul(.69))).mul(mottling);
  let reflected,mirror;
  if(high) {
    // The reflected room can compile before the main view. Both passes
    // must expose opaque depth, including to the firebox ray integral.
    mirror=reflector({resolutionScale:quality.tier==='high'?.48:.28,samples:0,depth:true,bounces:false});
    // Derive the distortion from the change in the reflected ray in
    // camera space. A wave travelling across a boat must not rotate
    // with the viewer. Compress the footprint at the far shoreline.
    const incoming=eye.negate();
    const change=reflect(incoming,n).sub(reflect(incoming,vec3(0,1,0)));
    const view=T.TSL.cameraViewMatrix.mul(T.TSL.vec4(change,0));
    // The distance a reflected ray can travel falls to zero as the
    // reflecting point reaches the hull. Keep wave slopes for Fresnel
    // and specular light but don't sample sky across that silhouette.
    const reach=smoothstep(.15,.64,occlusion).oneMinus();
    const offset=view.xy.mul(vec2(-.113,-.174)).mul(float(1).sub(forward.mul(.74))).mul(reach);
    // The reflected camera is clipped at mean level. On crests the
    // object in contact is already above it. Reproject this height in
    // the mirrored view instead of looking into the clipped half-space.
    const {cameraProjectionMatrix, cameraViewMatrix, vec4, positionView}=T.TSL;
    const shift=cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(0,positionLocal.z.max(0).mul(2),0,0)));
    const baseUV=vec2(screenUV.x.oneMinus(),screenUV.y);
    const lift=shift.xy.mul(.5).add(baseUV.sub(.5).mul(shift.w))
      .div(positionView.z.negate().sub(shift.w).max(.08));
    mirror.uvNode=clamp(baseUV.add(offset).add(lift.mul(reach.oneMinus())),.001,.999);
    water.add(mirror.target);
    // Subpixel ripple glints should not turn a reflected sky into a solid white stripe.
    reflected=mirror.rgb.div(mirror.rgb.mul(.139).add(1));
  }else{
    // Jittered height probes supply rough sky occlusion on devices where drawing
    // the reflected city would double the number of calls.
    const dir=reflect(eye.negate(),n);
    const blur=r1.z.sub(.5).mul(.5).add(1);
    const trace=distance=>{
      const metres=blur.mul(distance);
      const q=uv.add(dir.xz.mul(metres.div(span)));
      const obstruction=texture(chart,q).g.mul(25.5).mul(inside);
      return smoothstep(-.49,.82,obstruction.sub(y.add(dir.y.mul(metres))));
    };
    const blocked=trace(.69).add(trace(1.68)).add(trace(3.4)).add(trace(5.6)).mul(.29).min(.91);
    const atmosphere=mix(vec3(.12,.209,.248),vec3(.42,.5,.59),fresnel);
    reflected=mix(atmosphere,vec3(.056,.048,.038),blocked)
      .mul(sky).mul(edge.mul(-.25).add(1)).mul(shade.mul(-.15).add(1));
  }
  const reflection=fresnel.add(.062).min(.94);
  // Draw the surface only after opaque banks, timbers, paving and floors.
  // The transmitted path is shortened at real intersections. Never refract
  // a foreground object into the water, even as the skiff clips the viewport.
  color.transparent=true; color.depthWrite=true; water.renderOrder=-15;
  let refracted=body;
  if(high){
    refracted=Fn((_,builder)=>{
      const target=builder.renderer.getRenderTarget();
      if(!target||target.samples>0||!target.depthTexture)return body;
      const z=linearDepth(), range=cameraFar.sub(cameraNear);
      const depth=viewportDepthTexture();
      const path=linearDepth(depth).sub(z).mul(range).clamp(0,10);
      // Compare the transmitted ray to a flat patch. Project their
      // difference in view space, not along the world axes of the basin.
      // The depth gates below still reject a foreground hull or piling.
      const {refract,cameraProjectionMatrix,cameraViewMatrix,vec4}=T.TSL;
      const incident=eye.negate(),eta=float(1/1.333);
      const delta=refract(incident,n,eta).sub(refract(incident,vec3(0,1,0),eta));
      const deflection=cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(delta,0)));
      const travelRatio=path.div(distance.add(path).max(.1)).min(.29);
      const offset=deflection.xy.mul(vec2(.5,-.5)).mul(travelRatio);
      const warped=clamp(screenUV.add(offset),.001,.999);
      // At the bow the undistorted ray can hit the nearby keel while
      // the bent ray misses it by metres. Absorption must use the depth
      // at the *same* sample as radiance or a square of sky leaks through.
      const bent=linearDepth(depth.sample(warped)).sub(z).mul(range);
      const halfway=mix(screenUV,warped,.5);
      const mid=linearDepth(depth.sample(halfway)).sub(z).mul(range);
      const useBent=bent.greaterThan(.002),useMid=mid.greaterThan(.002);
      const sample=useBent.select(warped,useMid.select(halfway,screenUV));
      const travel=useBent.select(bent,useMid.select(mid,path)).clamp(0,10);
      const through=viewportSharedTexture(sample).rgb;
      const pass=exp(vec3(-1.72,-1.11,-.97).mul(travel)).mul(.88);
      const minerals=through.mul(vec3(.79,.94,.92));
      return mix(body,minerals,pass);
    })();
  } else {
    color.opacityNode=float(1).sub(exp(bottom.mul(-1.63)).mul(reflection.oneMinus()).mul(.59));
  }
  const wash=smoothstep(0,.19,bottom.add(swell.mul(.036))).oneMinus().mul(edge);
  const fleck=smoothstep(.63,.9,r2.z.mul(.72).add(r3.z.mul(.28)));
  // Carry aerated patches with the current. Larger fragments survive
  // under the bow, while the finer ones drift across their boundaries.
  const tiny=texture(tile,p.mul(.924).add(r3.xy.mul(.006)).sub(vec2(.087,.034).mul(t)));
  const foam=tiny.a.mul(.78).add(r3.a.mul(.42)).mul(r2.a.mul(.7).add(.84));
  const bubbles=foam.add(.048).mul(shade.mul(-.61).add(1));
  const entrained=foam.mul(1.12).add(.067)
    .mul(spindrift).mul(shade.mul(-.44).add(1));
  const foot=smoothstep(.87,.997,edge.add(wave.x.mul(.057)).add(r2.z.sub(.5).mul(.029)));
  color.colorNode=mix(refracted,reflected,reflection).mul(foot.mul(-.42).add(1))
    .add(vec3(.33,.43,.43).mul(wash.mul(fleck)).mul(sky))
    .mul(occlusion.mul(-.6).add(1))
    .add(vec3(.28,.32,.29).mul(pearls).mul(bubbles).mul(.74).mul(sky))
    .add(vec3(.481,.546,.501).mul(entrained).mul(sky))
    .add(ray.mul(7.1).mul(glint));
  const waveHeight=high?(x,z,lag)=>displacement(x-waterOrigin.value.x,z-waterOrigin.value.y,t.value-lag):null;
  return {water,t,survey,interact,illuminate,waveHeight,dispose(){
    geometry.dispose();color.dispose();tile.dispose();chart.dispose();patch?.map.dispose();mirror?.dispose();
  }};
}
