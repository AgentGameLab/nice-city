import * as T from 'three';
import { reflector, uniform, texture, vec3, vec2, sin, mix, dot, pow, normalize, cameraPosition,
  positionWorld, screenUV, max, length, smoothstep, clamp, float, cameraFar, cameraNear,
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
    texels[i*4+2]=byte(field[i]*.45);texels[i*4+3]=255;
  }
  const map=new T.DataTexture(texels,N,N);
  map.wrapS=map.wrapT=T.RepeatWrapping;map.anisotropy=4;
  map.generateMipmaps=true;map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.needsUpdate=true;
  return map;
}

export function makeTide(quality, sun, tint) {
  const high=quality.tier!=='low',t=uniform(0),sunDir=uniform(sun), base=uniform(tint);
  const light=uniform(1),ray=uniform(new T.Color(1,.86,.67));
  const color=new T.MeshBasicNodeMaterial(),tile=rippleField();
  const geometry=new T.PlaneGeometry(1780,1780);
  const water=new T.Mesh(geometry,color);
  water.rotation.x=-Math.PI/2;
  water.name='Tide';
  const centre=uniform(new T.Vector3());
  const chart=new T.DataTexture(new Uint8Array(chartSize*chartSize*4),chartSize,chartSize);
  chart.magFilter=chart.minFilter=T.LinearFilter;
  chart.needsUpdate=true;
  function survey(runtime,origin,datum,commons) {
    centre.value.set(origin.x,datum-1.4,origin.z);
    chartHarbor(chart.image.data,runtime,origin,datum,commons);
    chart.needsUpdate=true;
  }
  function illuminate(intensity,colour){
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
  const r1=texture(tile,p.mul(.055).sub(vec2(.022,.008).mul(t)));
  const r2=texture(tile,p.yx.mul(.084).add(vec2(.012,-.035).mul(t)));
  const r3=texture(tile,p.mul(.216).sub(vec2(.054,.022).mul(t)));
  const swell=sin(dot(p,vec2(1.25,.43)).sub(t.mul(1.6)).add(r1.z.mul(.54)));
  const cross=sin(dot(p,vec2(-.47,1.92)).sub(t.mul(1.28)).add(swell.mul(.56)));
  const wave=r1.xy.add(r2.yx.mul(.61)).add(r3.xy.mul(.29)).sub(.95);
  // The shore distance gradient bends short wavelets around piers and hulls.
  // Opposing ripples break into short arcs before reaching open water.
  const around=(x,z)=>texture(chart,uv.add(vec2(x/chartSize,z/chartSize))).a;
  const bankNormal=vec2(around(1,0).sub(around(-1,0)),around(0,1).sub(around(0,-1)));
  const roll=sin(edge.mul(36).add(t.mul(3.41)).add(r1.z.mul(1.75)).add(cross));
  const rebound=bankNormal.mul(roll).mul(smoothstep(.53,.99,edge)).mul(.54);
  const d=wave.mul(.54).add(vec2(swell,cross).mul(.065)).mul(edge.mul(-.22).add(1)).add(rebound);
  const n=normalize(vec3(d.x.mul(.24),1,d.y.mul(.27)));
  const fresnel=pow(dot(eye,n).clamp(0,1).oneMinus(),5).mul(.975).add(.025);
  const half=normalize(eye.add(sunDir));
  const glint=pow(max(dot(n,half),0),690).mul(sunlit);
  const depthMix=smoothstep(.06,3.1,bottom);
  const mottling=r1.z.mul(.25).add(.75);
  const blue=mix(vec3(.079,.186,.142),vec3(.026,.093,.088),depthMix).mul(base);
  const ambient=sky.mul(.45).mul(shelter.mul(-.59).add(1));
  const body=blue.mul(ambient.add(sunlit.mul(.69))).mul(mottling);
  let reflected,mirror;
  if(high) {
    mirror=reflector({resolutionScale:quality.tier==='high'?.48:.28,samples:0,bounces:false});
    const offset=d.mul(vec2(.047,.096)).mul(float(1).sub(forward.mul(.76)));
    mirror.uvNode=clamp(vec2(screenUV.x.oneMinus(),screenUV.y).add(offset),.001,.999);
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
      const warped=clamp(screenUV.add(d.mul(vec2(.016,.025)).mul(smoothstep(.02,.7,path))),.001,.999);
      const valid=linearDepth(depth.sample(warped)).greaterThan(z);
      const through=viewportSharedTexture(valid.select(warped,screenUV)).rgb;
      const pass=exp(vec3(-1.92,-.91,-.76).mul(path)).mul(.88);
      const minerals=through.mul(vec3(.79,.94,.92));
      return mix(body,minerals,pass);
    })();
  } else {
    color.opacityNode=float(1).sub(exp(bottom.mul(-1.63)).mul(reflection.oneMinus()).mul(.59));
  }
  const wash=smoothstep(0,.19,bottom.add(swell.mul(.036))).oneMinus().mul(edge);
  const fleck=smoothstep(.63,.9,r2.z.mul(.72).add(r3.z.mul(.28)));
  const foot=smoothstep(.87,.997,edge.add(wave.x.mul(.057)).add(r2.z.sub(.5).mul(.029)));
  color.colorNode=mix(refracted,reflected,reflection).mul(foot.mul(-.42).add(1))
    .add(vec3(.33,.43,.43).mul(wash.mul(fleck)).mul(sky))
    .add(ray.mul(5.1).mul(glint));
  return {water,t,survey,illuminate,dispose(){
    geometry.dispose();color.dispose();tile.dispose();chart.dispose();mirror?.dispose();
  }};
}
