import * as T from 'three';
import { reflector, uniform, texture, vec3, vec2, sin, mix, dot, pow, normalize, cameraPosition, positionWorld, screenUV, max, length, smoothstep, clamp, float } from 'three/tsl';

// Periodic slope field, sampled in metres at two wind speeds. Reuse one tiny
// noise tile across all basins. Large swells and capillary ripples stay distinct.
function rippleField() {
  const N=256, texels=new Uint8Array(N*N*4);
  const field=new Float32Array(N*N);
  let seed=93;
  for(let j=0;j<39;j++){
    seed=Math.imul(seed,1664525)+1013904223>>>0;
    const m=(seed%67)+4,n=(seed>>12)%34-10,phase=(seed%10)*.9;
    for(let y=0;y<N;y++)for(let x=0;x<N;x++){
      field[x+y*N]+=Math.sin((x*m+y*n)*2*Math.PI/N+phase)/Math.sqrt(m*m+n*n);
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
  const color=new T.MeshBasicNodeMaterial(),tile=rippleField();
  const geometry=new T.PlaneGeometry(1780,1780);
  const water=new T.Mesh(geometry,color);
  water.rotation.x=-Math.PI/2;
  water.name='Tide';
  const p=positionWorld.xz;
  const r1=texture(tile,p.mul(.045).sub(vec2(.025,.009).mul(t)));
  const r2=texture(tile,p.yx.mul(.088).add(vec2(.012,-.039).mul(t)));
  const r3=texture(tile,p.mul(.26).sub(vec2(.055,.02).mul(t)));
  const swells=sin(p.x.mul(.92).add(p.y.mul(.29)).sub(t.mul(1.15)));
  const d=r1.xy.add(r2.yx.mul(.53)).add(r3.xy.mul(.25)).sub(.89).add(swells.mul(.08));
  const n=normalize(vec3(d.x.mul(.17),1,d.y.mul(.19)));
  const eye=normalize(cameraPosition.sub(positionWorld));
  const fresnel=pow(dot(eye,n).clamp(0,1).oneMinus(),4.7).mul(.88).add(.09);
  const distance=length(cameraPosition.sub(positionWorld));
  const glint=pow(max(dot(n,normalize(eye.add(sunDir))),0),470);
  const forward=smoothstep(5,62,distance);
  const body=mix(vec3(.012,.104,.094),vec3(.007,.053,.067),r1.z.mul(.52).add(forward.mul(.47))).mul(base);
  let reflected=vec3(.42,.66,.81), mirror;
  if(high) {
    mirror=reflector({resolutionScale:quality.tier==='high'?.45:.28,samples:0, bounces:false});
    const uv=vec2(screenUV.x.oneMinus(),screenUV.y).add(d.mul(vec2(.054,.112)).mul(float(1).sub(forward.mul(.72))));
    mirror.uvNode=clamp(uv,.003,.997);
    water.add(mirror.target);
    reflected=mirror.rgb;
  }
  color.colorNode=mix(body,reflected,fresnel.add(.19).min(.96)).add(vec3(5.5,3.5,1.9).mul(glint));
  return {water,t,dispose(){geometry.dispose();color.dispose();tile.dispose();mirror?.dispose()}};
}
