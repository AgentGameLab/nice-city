import { workshopMesh, BOTH, TAU } from './architecture-mesh.js';
import { dressQuay } from './foreshore.js';
import { pavingRelief, tidalStone, wrapLength } from './surfaces.js';

const iron = '#58483b', gilt = '#cb9858', bronze = '#806242';
const glass = [2.65,1.06,.33];
export function bridgeHeight(z) {return 4 + .82*(1-z*z/64);}

// The same brushed alloy on the lamps, instrument and resonator. Use
// object-space metres for the wear so seams don't repeat at each lathe facet.
const finishes=new WeakMap();
export function burnish(T,mesh,turnedUV=false) {
  if(!finishes.has(T)){
    const size=256, rgb=new Uint8ClampedArray(size*size*4), grain=new Uint8ClampedArray(rgb.length);
    let seed=541;
    const noise=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
    for(let j=0;j<size;j++){
      const y=j*TAU/size, line=noise()-.5;
      for(let i=0;i<size;i++){
        const x=i*TAU/size, k=4*(j*size+i);
        const drift=Math.sin(x*3+Math.cos(4*y))+Math.cos(y*5+Math.sin(x*7)*1.8)
          +.41*Math.sin(x*15+y*23)+.32*Math.sin(x*31-y*19);
        const graininess=noise(), pit=graininess<.012?.42:0;
        const oxide=Math.max(0,drift-1.12)*.26+pit;
        const value=236+15*line+22*(graininess-.5)-148*oxide;
        rgb[k]=value-71*oxide;rgb[k+1]=value;rgb[k+2]=value+20*oxide;rgb[k+3]=255;
        grain[k]=121+14*line+33*graininess-135*pit;
        grain[k+1]=124+21*line+33*graininess+142*oxide;
        grain[k+2]=233-121*oxide;grain[k+3]=255;
      }
    }
    const texture=data=>{
      const t=new T.DataTexture(new Uint8Array(data.buffer),size,size);
      t.wrapS=t.wrapT=T.RepeatWrapping;
      t.generateMipmaps=true;
      t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;
      t.needsUpdate=true;
      return t;
    };
    const map=texture(rgb), surface=texture(grain);
    map.colorSpace=T.SRGBColorSpace;
    finishes.set(T,{map,roughnessMap:surface,metalnessMap:surface,bumpMap:surface});
  }
  const {position,uv}=mesh.geometry.attributes;
  if(!turnedUV)for(let i=0;i<position.count;i++){
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    // Rolled brass has polishing arcs as well as oxide. Break the
    // repeated diagonal scratches on neighbouring pipes and ferrules.
    const run=.19*Math.sin(5.13*x+2.806*z)+.13*Math.cos(7*z-1.21*y);
    const twist=.16*Math.cos(5.8*x+z+1.9*y)+.21*Math.sin(x*2.23-3.64*z);
    uv.setXY(i,1.84*x+1.13*z+.29*y+run,2.3*y-.84*z+.1*x+twist);
  }
  Object.assign(mesh.material,finishes.get(T),{metalness:.86,roughness:.59,bumpScale:.00064,envMapIntensity:1.18});
}

function lamp(m,x,y,z,k=1) {
  const {turn,beam,lights}=m;
  m.at(x,y,z,0,()=>{
    const ring=(slot,shade,points,cap=true)=>turn(slot,shade,0,0,0,points.map(([y,r,a])=>[k*y,k*r,a]),16,Math.PI/8,cap);
    ring('brass',iron,[[0,.24],[.08,.24],[.12,.16],[.19,.11],[1.04,.069],[1.09,.113],[1.22,.12],[1.32,.265],[1.36,.265]]);
    ring('brass',gilt,[[.36,.105],[.41,.108],[.425,.076]]);
    ring('lit',glass,[[1.365,.102,.17],[1.49,.116,.49],[1.567,.121,1.63],
      [1.617,.117,1.1],[1.74,.094,.32],[1.815,.084,.13]]);
    ring('glass','#f5d099',[[1.354,.158],[1.444,.178],[1.726,.215],[1.821,.226]]);
    ring('brass',iron,[[1.456,.185],[1.47,.187]],false);
    ring('brass',gilt,[[1.709,.222],[1.719,.223]],false);
    ring('brass',gilt,[[1.36,.19],[1.39,.195]]);
    ring('brass',iron,[[1.765,.247],[1.79,.251]]);
    ring('brass',bronze,[[1.81,.304],[1.845,.321],[1.9,.263],[2.04,.113],[2.07,.122],[2.165,.023]]);
    for(let i=0;i<6;i++) {
      const p=r=>Math.cos(i*TAU/6)*r*k,q=r=>Math.sin(i*TAU/6)*r*k;
      beam('brass',iron,[p(.18),1.33*k,q(.18)],[p(.256),1.85*k,q(.256)],.029*k);
    }
    lights.push({x,y:y+1.56*k,z,color:'#ffae61',intensity:4.1,distance:4.45,dayGain:.04,
      stops:{foot:[.2*k,.265*k],hood:[.25*k,.304*k],sourceRadius:.127*k}});
  });
}

// Turned limestone over a short bed joint. Worn spots at the widest
// shoulder affect the silhouette and shading but leave the bed seated.
function finial(m,x,y,z) {
  const {rand,turn,face,curvedFace}=m;
  const phase=rand(0,TAU), stone=rand(.74,1.11), high=rand(.912,1.084);
  // Reserve the globe for the crown of the arch. The lower posts
  // have turned coping and the iron eyes used to tie street bunting.
  if(Math.abs(z)>1){
    const light=Math.abs(z)>3;
    turn('grit',stone,x,y,z,[[0,.217,.41],[.019,.226,.87],[.041,.22,.94],
      [.058,.172,.76],[.065,.17,.92],[.105,.074,.87],[.11,.044,.91]],
      15,Math.PI/8+.016*Math.sin(phase),true,true);
    if(!light){
      const t=phase*.37;
      const point=(i,j)=>{
        const a=i*TAU/28,b=j*TAU/6,d=.076+.012*Math.cos(b),v=.012*Math.sin(b);
        const v0=d*Math.sin(a),u=Math.cos(b)*Math.sin(a),w=Math.sin(b);
        return {p:[x+v0*Math.cos(t)-v*Math.sin(t),y+.169+d*Math.cos(a),
          z+v0*Math.sin(t)+v*Math.cos(t)],
          n:[u*Math.cos(t)-w*Math.sin(t),Math.cos(b)*Math.cos(a),u*Math.sin(t)+w*Math.cos(t)],
          wear:.78-.23*Math.cos(b)+.11*Math.cos(a)};
      };
      for(let i=0;i<28;i++)for(let j=0;j<6;j++){
        const ring=[point(i,j),point(i,j+1),point(i+1,j+1),point(i+1,j)];
        curvedFace('brass','#705638',ring.map(k=>k.p),ring.map(k=>k.n),ring.map(k=>k.wear));
      }
      turn('brass','#504031',x,y,z,[[.092,.047],[.112,.041],[.123,.026]],22,0,true,true);
    }
    return;
  }
  // Turn the plinth and ball from one continuous section. The old open
  // neck separated from the upper ring when its height varied by seed.
  const controls=[[.079,.138],[.108,.12],[.133,.121],[.166,.141],[.207,.153],
    [.248,.153],[.291,.142],[.324,.118],[.35,.086],[.367,.046],[.372,.013]];
  const section=[[0,.2],[.029,.2],[.048,.17],[.067,.157],[.076,.16]];
  for(let n=0;n<controls.length-1;n++){
    const a=controls[n],b=controls[n+1],p=controls[n-1]??a,q=controls[n+2]??b;
    // Reuse the budget of the straight lower kerb on the exposed curve.
    // More rings at the broad shoulder, fewer near the nearly flat crown.
    const steps=n===1?2:3;
    for(let k=0;k<steps;k++){
      const t=k/steps;
      section.push(a.map((v,j)=>{
        const h=(b[j]-p[j])*.5,d=(q[j]-v)*.5;
        return v+(b[j]-v)*t*t*(3-2*t)+t*(1-t)*(h*(1-t)-d*t);
      }));
    }
  }
  section.push(controls.at(-1));
  const around=wrapLength('grit',TAU*.153),end=section.length-1,distance=[0];
  const sides=section.map(([,r],i)=>Math.round((i<5?56:72)*Math.min(1,Math.sqrt(r/.167))));
  for(let j=1;j<section.length;j++){
    distance.push(distance.at(-1)+Math.hypot((section[j][0]-section[j-1][0])*high,section[j][1]-section[j-1][1]));
  }
  const sample=(i,j)=>{
    const count=sides[i],a=phase+TAU*(j%count)/count, c=Math.cos(a), s=Math.sin(a);
    const [h,r]=section[i], [p,u]=section[Math.max(0,i-1)], [q,v]=section[Math.min(i+1,section.length-1)];
    const arc=distance[i]*44;
    const stain=Math.max(0,.61*Math.cos(3*a+.1395*arc+z)+.39*Math.sin(7*a+.755*arc+x*.93));
    const scour=Math.max(0,Math.sin(phase+a*2+z*.29)*Math.sin(phase*1.47+arc*.209));
    const wear=Math.max(0,Math.min(1,(i-4)*.32,(end-i)*.29));
    const gouge=wear*(.004*Math.max(0,stain-.36)+.0036*scour**4+.0011*(1+Math.cos(5*a+arc*.61)));
    const radius=r-gouge, chip=(i===0?.56:i===5?.47:1)*Math.max(.32,1-65*gouge);
    const dx=(q-p)*high,dy=u-v,n=Math.hypot(dx,dy);
    const moss=Math.min(.84,Math.max(0,(17-i)/14)*stain+.42*scour**2);
    return {
      p:[x+c*radius,y+h*high,z+s*radius],
      uv:[phase*.71+x*.48+z*.362+j/count*around,phase*.571+.81*z+distance[i]*1.93],
      n:[dx*c/n,dy/n,dx*s/n],
      tint:[(1-.72*moss)*chip,(1-.48*moss)*chip,(1-.83*moss)*chip],
    };
  };
  const rings=sides.map((n,i)=>Array.from({length:n+1},(_,j)=>sample(i,j)));
  for(let i=0;i<end;i++){
    const lower=rings[i],upper=rings[i+1];
    let a=0,b=0;
    while(a<sides[i] || b<sides[i+1]){
      const q=[lower[a],upper[b]];
      if((a+1)*sides[i+1]<(b+1)*sides[i])q.push(lower[++a]);
      else q.push(upper[++b]);
      curvedFace('grit',stone,q.map(k=>k.p),q.map(k=>k.n),q.map(k=>k.tint),(_,k)=>q[k].uv);
    }
  }
  for(let j=0;j<sides[end];j++){
    const a=rings[end][j],b=rings[end][j+1];
    curvedFace('grit',stone,[a.p,[x,y+.373*high,z],b.p],[a.n,[0,1,0],b.n]);
  }
}

// Uneven setts, with dressed faces above a continuous mortar bed. Centre
// heights stay within 12 mm of the analytic walk surface used by the client.
function setts(m) {
  const rows=43;
  for(let j=0;j<rows;j++){
    const lo=j*16/rows-8, hi=(j+1)*16/rows-8;
    const count=10+j%2;
    const edge=i=>{
      if(!i)return -2.204;
      if(i===count)return 2.204;
      const shift=j%2?.49:0;
      return (i-shift)*.441-2.204+.046*Math.sin(i*6.92+j*1.76);
    };
    for(let i=0;i<count;i++){
      const l=edge(i),r=edge(i+1),k=(l+r)*.5;
      const age=.5+.5*Math.sin(11*k+4.9*lo+.89*Math.cos(j*3.319));
      const worn=1-.205*Math.cos(k*3.1);
      const foot=Math.exp(-((k-.23*Math.sin(lo*.93))**2)*1.18);
      const seam=Math.min(1,Math.abs(k)/2.18);
      const lum=m.rand(.61,.96)*(.91+.164*foot-.34*seam**3);
      const tone=[lum*(.588+.235*age),lum*(.72+.163*age),lum*(.83+.16*age)];
      // The centre has been pressed level by traffic. A high, square
      // kerb at every joint casts a row of deep parallel slots at dawn.
      const h=.0065+m.rand(-.003,.0055)-.0028*foot,bed=[],cap=[];
      for(const [x,z,dx,dz] of [[l,lo,1,1],[l,hi,1,-1],[r,hi,-1,-1],[r,lo,-1,1]]){
        const chip=m.rand(.005,.021)*worn*(.67+.63*age);
        const a=x+dx*chip,b=z+dz*chip*(1+.32*Math.cos(k+j*4.73));
        bed.push([x+dx*.002,bridgeHeight(z)-.006,z+dz*.002]);
        cap.push([a,bridgeHeight(b)+h-m.rand(0,.0039),b]);
      }
      const off=m.rand(.1,4);
      m.face('grit',tone,cap,[.93,.97,1,.94],off,([x,,z])=>[off+x,z+off]);
      for(let t=0;t<4;t++) {
        const n=(t+1)%4;
        m.face('grit',tone,[bed[t],bed[n],cap[n],cap[t]],[.59,.53,.83,.85],off);
      }
    }
  }
}

export function buildBridge(T,h,surface) {
  const m=workshopMesh(T,h,surface);
  const {box,beam,turn,face,slab,rand,at,block}=m;
  const masonry=1.1;
  // Continuous vault. The inside is visible from the waterline.
  const lower=z=>1.05+2.77*Math.sqrt(Math.max(0,1-z*z/41));
  const top=z=>bridgeHeight(z);
  const deck=Array.from({length:33},(_,i)=>i*.5-8);
  for(let i=0;i<deck.length-1;i++){
    const a=deck[i],b=deck[i+1],u=top(a),v=top(b);
    const borders=[-2.58,0,2.58];
    for(let k=1;k<borders.length;k++){
      const x=borders[k-1],x2=borders[k];
      const wear=x=>.72+.39*Math.sin((x+2.58)*Math.PI/5.16)+.046*Math.cos(x*6.1+a);
      face('cobble',.381,[ [x,u-.0038,a],[x,v-.0038,b],[x2,v-.0038,b],[x2,u-.0038,a] ],
        [wear(x),wear(x),wear(x2),wear(x2)],0,([x,,z])=>[z*.93,x*.94]);
    }
    at(0,0,0,-Math.PI/2,()=>{
      slab('stone',rand(.71,1),[[b,lower(b)],[b,v-.018],[a,u-.018],[a,lower(a)]],0,5.06,.42,rand(0,9),[i===deck.length-2,i===0]);
    });
  }
  for (const side of BOTH) {
    box('stone',.83,0,.53,side*7.1,5.93,1.06,1.8,.06);
    block(side<0?-2.94:2.19,side<0?-2.19:2.94,-8,8);
    at(0,0,0,-Math.PI/2,()=>{
      for(let i=0;i<33;i++){
        const p=(j,t)=>{
          const angle=(i+j)*Math.PI/33;
          return [(6.4+t)*Math.cos(angle),1.03+(2.77+t)*Math.sin(angle)];
        };
        const trim=i===16?.74:rand(.5,.56);
        const front=2.547+rand(0,.033)+(i===16?.074:0);
        // Short radial blocks line the intrados. Unwrap along the span,
        // independent of the wedge height on the outer face of the arch.
        const point=(u,z)=>{
          const [x,y]=p(u,-.096);
          return [x,y,z*side];
        };
        for(let j=0;j<4;j++){
          const lo=j*.625,hi=lo+.619;
          const shape=[point(.006,lo),point(.006,hi),point(.994,hi),point(.994,lo)];
          if(side===-1)shape.reverse();
          const phase=rand(0,5);
          face('grit',rand(.57,.86),shape,[.8,.93,1,.85],phase);
        }
        slab('stone',.53,[p(0,-.02),p(0,trim),p(1,trim),p(1,-.02)],2.535*side,.154,.54,rand(1,8),[i===0,i===32]);
        slab('grit',rand(.88,1.31),[p(.012,-.041),p(.012,trim),p(.988,trim),p(.988,-.041)],front*side,.228,.61,rand(.1,5));
        slab('stone',rand(.89,1.3),[p(.009,trim),p(.009,trim+.074),p(.991,trim+.074),p(.991,trim)],2.566*side,.29,.64,rand(0,4));
      }
    });
    for(let i=0;i<32;i++){
      const z=-7.75+i*.5;
      box('grit',rand(.83,1.16),side*2.45,top(z)-.046,z,.63,.25,.494,.035);
      box('ashlar',rand(.94,1.29),side*2.49,top(z)-.34,z,.45,.32,.49);
    }
    for(let i=0;i<7;i++){
      const x=side*2.45,z=(i-3)*2.45,y=top(z);
      m.cutStone(masonry*rand(.75,1.1),x,y+.48,z,.47,.98,.5,.036);
      box('grit',rand(.53,.76),x,y+.158,z,.555,.25,.6,.025);
      box('grit',rand(.65,.83),x,y+.914,z,.53,.113,.55,.02);
      m.cutStone(rand(.92,1.21),x,y+1.01,z,.56,.15,.6,rand(.021,.044));
      turn('brass',i%3===0?bronze:iron,x,y+.82,z,[[0,.36],[.045,.36]],4,Math.PI/4);
      if(i===0||i===6) lamp(m,x,y+1.085,z,.79);
      else finial(m,x,y+1.084,z);
      if(i===6)continue;
      const end=z+2.45;
      for(const dy of [.24,.86]) beam('wood',1.06,[x,y+dy,z],[x,top(end)+dy,end],.138,.131,.018);
      for(let j=0;j<2;j++){
        const a=z+.16+j*1.065,b=a+1.065;
        for(const d of [0,1])beam('wood',.95,[x,top(a)+(d?.25:.84),a],[x,top(b)+(d?.84:.25),b],.08,.075,.009);
        const zc=(a+b)/2;
        at(x,top(zc)+.545,zc,-Math.PI/2,()=>{
          for(const s of BOTH){
            turn('brass',bronze,0,-.035,s*.042,[[0,.044],[.064,.048]],6);
            box('brass',iron,0,0,s*.049,.135,.135,.016);
          }
        });
      }
    }
  }
  setts(m);
  const bridge=m.finish();
  burnish(T,bridge.getObjectByName('bridge-brass'));
  return bridge;
}

export function quaySide(seed) {
  return seed>=4 && seed<=6 ? 1 : seed>=7 && seed<=9 ? -1 : 0;
}
export function quayDeck(seed,x,z){
  return !(z*quaySide(seed)>5.6 && Math.abs(x)>3.4);
}
export function buildQuay(T,h,surface) {
  const m=workshopMesh(T,h,surface);
  const {at,box,face,rand,turn}=m;
  const shore=quaySide(h.seed), tile=h.seed===3 || h.seed===7 || h.seed===9?'ground':'cobble';
  // The deck surface and the traversable polygon use the same notches.
  at(0,0,0,shore===-1?Math.PI:0,()=>{
    function paving(x0,x1,z0,z1) {
      box('stone',.63,(x0+x1)/2,1.96,(z0+z1)/2,x1-x0-.05,3.92,z1-z0-.05);
      const columns=Math.ceil((x1-x0)/1.28),rows=Math.ceil((z1-z0)/1.28);
      const stepX=(x1-x0)/columns,stepZ=(z1-z0)/rows;
      const corner=Array.from({length:columns+1},()=>Array.from({length:rows+1},()=>rand(.72,1.17)));
      for(let i=0;i<columns;i++)for(let j=0;j<rows;j++){
        const p=(a,b)=>[x0+a*stepX,3.997,z0+b*stepZ];
        face(tile,1,[p(i,j),p(i,j+1),p(i+1,j+1),p(i+1,j)],
          [corner[i][j],corner[i][j+1],corner[i+1][j+1],corner[i+1][j]],0,
          ([a,,b])=>[b+.095*a,a-.095*b]);
      }
    }
    paving(-7.88,7.88,-7.88,shore?5.6:7.88);
    if(shore)paving(-3.32,3.32,5.59,7.88);

    // Oriented masonry runs. The outermost bolt stays inside its parcel.
    function edge(cx,cz,yaw,width) {
      at(cx,0,cz,yaw,()=>{
        const n=Math.max(1,Math.round(width/.813)),d=width/n;
        for(let j=0;j<n;j++){
          const x=(j+.5)*d-width/2;
          const salt=.5+.5*Math.sin(j*1.894+cx*3.04+cz);
          const coping=rand(.78,1.18);
          box('ashlar',coping,x,3.889,-.246-.019*salt,d-.008,.222,.479,.018+.022*salt);
          box('grit',rand(.67,.94),x,3.542,-.228,d-.008,.48,.413+.017*salt,.035+.016*salt);
          const a=x-d*.5,b=x+d*.5,z=-.102,low=rand(1.53,1.78);
          for(const [bottom,top,l,u] of [[.22,low,.16,.29],[low,low+.265,.29,.69],[low+.265,3.35,.69,.84]]){
            const tone=(k,v)=>{
              const wet=Math.max(0,.36+.46*Math.sin(k*2.71+cz)+.17*Math.sin(k*6.713+cx));
              return [v*(1-.52*wet),v*(1-.25*wet),v*(1-.4*wet)];
            };
            face('stone',rand(.77,1.05),[[a,bottom,z],[b,bottom,z],[b,top,z],[a,top,z]],
              [tone(a,l),tone(b,l),tone(b,u),tone(a,u)],0,([x,y])=>[x+cx*.61+cz*.53,y]);
          }
          if(j%6===3){
            turn('wood',.56,x,0,-.091,[[.61,.077],[1.47,.086],[2.67,.086],[2.71,.071]],8);
            for(const y of [1.9,2.5])turn('brass',iron,x,y,-.091,[[0,.089],[.078,.089]],8);
          } else if(j%4===1){
            box('ashlar',.86,x,1.87,-.236,.56,2.83,.464,.04);
            box('ashlar',1.11,x,3.2,-.249,.72,.21,.49,.025);
          }
        }
      });
    }
    edge(0,-8,Math.PI,16);
    for(const s of BOTH){
      edge(8*s,shore?-1.2:0,s*Math.PI/2,shore?12.62:15.02);
      if(shore){
        edge(s*5.7,5.6,0,4.6);
        edge(s*3.4,6.56,s*Math.PI/2,1.91);
      }
    }
    edge(0,8,0,shore?6.8:16);
  });
  const growth=dressQuay(T,m,h,surface);
  const result=m.finish();
  pavingRelief(T,result.getObjectByName('quay-cobble'),h.seed%3!==0);
  tidalStone(T,result);
  if(growth){result.add(growth);result.userData.havenTick=growth.userData.havenTick;}
  return result;
}

export { buildBoat } from './cutter.js';

// A closed double-ended crystal is not a parallel pane. Follow the
// incident ray through the actual cut, accounting for the other facet's
// normal, a possible total internal reflection and the length in glass.
// Keep metal reflections and the inner pulse separate from the backdrop.
function cutGlass(T,geometry,params){
  if(!T.MeshPhysicalNodeMaterial || !T.TSL) return new T.MeshPhysicalMaterial(params);
  const {Fn,Loop,If,uniformArray,normalLocal,positionLocal,modelWorldMatrixInverse,
    modelWorldMatrix,cameraPosition,refract,reflect,dot,cross,normalize,float,
    vec3,vec4,mix,materialAttenuationColor,cameraProjectionMatrix,cameraViewMatrix,
    smoothstep,viewportTexture,screenUV}=T.TSL;
  const glass=new T.MeshPhysicalNodeMaterial({...params,transmission:0,transparent:true});
  const p=geometry.attributes.position,indices=geometry.index.array;
  const facets=uniformArray(Array.from(indices,i=>new T.Vector3().fromBufferAttribute(p,i)),'vec3');
  const count=indices.length/3;
  glass.backdropAlphaNode=float(.94);
  const backdrop=chamber=>Fn(()=>{
    const eye=modelWorldMatrixInverse.mul(vec4(cameraPosition,1)).xyz;
    const incoming=normalize(positionLocal.sub(eye));
    const ray=refract(incoming,normalize(normalLocal),float(1/params.ior)).toVar();
    const entry=positionLocal.toVar(), path=float(0).toVar(), escaped=float(0).toVar();
    for(let pass=0;pass<2;pass++)If(escaped.lessThan(.5),()=>{
      const depth=float(2).toVar(),normal=vec3(0,1,0).toVar();
      Loop({start:0,end:count},({i})=>{
        const k=i.mul(3);
        const a=facets.element(k),b=facets.element(k.add(1)),c=facets.element(k.add(2));
        const e=b.sub(a),f=c.sub(a),h=cross(ray,f);
        const det=dot(e,h);
        If(det.lessThan(-.000001),()=>{
          const v=entry.sub(a),q=cross(v,e);
          const u=dot(v,h).div(det),w=dot(ray,q).div(det),t=dot(f,q).div(det);
          If(u.greaterThanEqual(-.0001).and(w.greaterThanEqual(-.0001))
            .and(u.add(w).lessThanEqual(1.0001)).and(t.greaterThan(.0001)).and(t.lessThan(depth)),()=>{
              depth.assign(t);
              normal.assign(normalize(cross(e,f)));
          });
        });
      });
      If(depth.lessThan(1),()=>{
        path.addAssign(depth);
        entry.addAssign(ray.mul(depth));
        const exit=refract(ray,normal.negate(),float(params.ior)).toVar();
        If(dot(exit,exit).greaterThan(.5),()=>{
          ray.assign(exit);
          escaped.assign(1);
        }).Else(()=>ray.assign(reflect(ray,normal)));
      });
    });
    // The world beyond the glass is sampled from the current eye. Keep
    // rays that turn back towards the lens off the screen boundary.
    const project=x=>cameraProjectionMatrix.mul(cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(x,1))));
    const exit=project(entry.add(ray.mul(.634)));
    const uv=exit.xy.div(exit.w.max(.001)).mul(T.TSL.vec2(.5,-.5)).add(.5);
    const edge=uv.min(uv.oneMinus());
    const valid=smoothstep(.003,.061,edge.x.min(edge.y)).mul(escaped)
      .mul(smoothstep(.015,.37,dot(ray,incoming)));
    // The reflection, cube probes and main pass have different sizes.
    // A shared framebuffer would be resized while another pass still
    // references it, invalidating that submission on WebGPU.
    const through=viewportTexture(mix(screenUV,uv,valid)).rgb;
    const att=materialAttenuationColor.max(.013).pow(path.div(params.attenuationDistance));
    // Continue an off-screen ray into the actual surroundings of the
    // jewel. The reflected exit is in the rotating crystal frame.
    const direction=modelWorldMatrix.mul(vec4(ray,0)).xyz.normalize();
    const hemisphere=direction.y.mul(.5).add(.5);
    const ambient=chamber?T.TSL.cubeTexture(chamber,direction).level(path.mul(3.8).add(1.03).min(3.6)).rgb:
      mix(vec3(.015,.009,.003),vec3(.316,.412,.484),hemisphere.pow(2.1));
    return mix(ambient,through,valid).mul(att);
  })();
  glass.backdropNode=backdrop(null);
  glass.userData.bindChamber=texture=>{
    glass.backdropNode=backdrop(texture);
    glass.needsUpdate=true;
  };
  return glass;
}

export function buildRelic(T,h,surface) {
  const m=workshopMesh(T,h,surface);
  const {turn,beam,face}=m;
  if(h.kind==='basin'){
    turn('ashlar',1,0,0,0,[[0,.43],[.23,.43],[.35,.3],[.69,.24],[.76,.4],[.83,.4]],10);
    turn('brass',gilt,0,0,0,[[.82,.46],[.86,.46],[.9,.33]],16);
    turn('lit',[.21,1.52,1.5],0,0,0,[[.91,.26],[.925,.26]],24);
    return m.finish();
  }
  turn('grit',.85,0,0,0,[[0,.54],[.11,.54],[.17,.46],[.24,.43],[.29,.31],[.57,.26],[.65,.43],[.74,.47]],65,0,'foot',true);
  turn('brass',gilt,0,0,0,[[.74,.48],[.762,.49],[.782,.49],[.796,.459],[.816,.31],[.822,.26]],81,0,'lip',true);
  turn('pottery','#324445',0,0,0,[[.819,.27],[.825,.266],[.836,.24]],46,0,'lip',true);
  // Both axles bottom out in the central flanged bearing, clear of the
  // swept rim. The onyx point seats below the moving leaf pivots.
  turn('brass',bronze,0,0,0,[[.831,.103],[.849,.104],[.866,.055],[.881,.041],
    [.988,.03],[1.02,.058],[1.033,.074],[1.069,.065],[1.099,.086],
    [1.148,.095],[1.154,.094],[1.154,.071],[1.04,.012]],17,0,false,true);
  // The outer race sits on a shouldered collar. The three meridians
  // emerge from this rotating bronze seat clear of the enamel dial.
  turn('brass',bronze,0,0,0,[[.852,.054,.42],[.868,.092,.81],[.882,.098,1.12],
    [.905,.096,.83],[.924,.075,.61],[.937,.041,.86]],22,0,false,true);
  turn('brass',gilt,0,0,0,[[.947,.038],[.961,.038]],18,0,false);
  for(let i=0;i<16;i++){
    const a=i*2.39996323;
    turn('brass',i%3?gilt:'#64726a',.091*Math.cos(a),1.152,.091*Math.sin(a),[[0,.011],[.014,.009]],4,a,'lip');
  }
  // Scribed scale follows the turned rim. The teeth and minute marks stay
  // on the same moving brass mesh so they remain registered as it rotates.
  for(let i=0;i<60;i++){
    const a=i*TAU/60, main=i%5===0, u=main?.011:.004;
    const tick=(r,t)=>[Math.cos(t)*r,.7985+(.459-r)*.134,Math.sin(t)*r];
    const inner=main?.333:.394;
    face('brass',iron,[tick(inner,a-u),tick(inner,a+u),tick(.445,a+u),tick(.445,a-u)]);
    if(main)beam('brass',i%15?gilt:bronze,[Math.cos(a)*.42,1.395+Math.sin(a)*.42,0],
      [Math.cos(a)*.473,1.395+Math.sin(a)*.473,0],.011,.027,i%15?0:.003);
  }
  const apex=[0,1.684,0],nadir=[0,1.045,0];
  const v=(i,y,r)=>{
    const a=TAU*(i%9)/9;
    const cut=r*(1+.047*Math.cos(4*a+.69)+.031*Math.sin(3*a));
    return [cut*Math.cos(a),y+.014*Math.sin(2*a+1.9),cut*Math.sin(a)];
  };
  for(let i=0;i<9;i++){
    const a=v(i,1.408,.154),b=v(i+1,1.408,.154),c=v(i+.5,1.292,.137);
    const light=[1,1,1],fall=m.rand(.27,1.05);
    face('lit',light,[apex,b,a],[.74,.68+fall*.31,.81+fall*.15]);
    face('lit',light,[a,b,c],[.82,1,.78+fall*.19]);
    face('lit',light,[a,c,v(i-.5,1.292,.137)],[.86,.7+fall*.26,.82]);
    face('lit',light,[c,nadir,v(i-.5,1.292,.137)],[.78+fall*.15,.61,.84+fall*.13]);
  }
  m.lights.push({x:0,y:1.41,z:-.22,color:h.tint,intensity:8.1,distance:4.6});
  const root=m.finish(),gem=root.children.find(c=>c.name==='relic-lit');
  gem.material.dispose();
  // A cut, transmitting shell with a small inner source. Keep the local
  // light separate from the gem so reflections on the rings stay legible.
  gem.material=cutGlass(T,gem.geometry,{
    vertexColors:true,roughness:.103,metalness:0,transmission:.894,
    thickness:.171,ior:1.62,attenuationDistance:.314,clearcoat:.16,
    emissiveIntensity:.031,side:T.FrontSide,
  });
  const heart=new T.Mesh(new T.IcosahedronGeometry(.021,0),new T.MeshStandardMaterial({metalness:.76,roughness:.246,emissiveIntensity:.25}));
  heart.scale.set(1.16,2.23,1.324);
  root.add(heart);
  const gears=root.children.find(c=>c.name==='relic-brass');
  burnish(T,gears);
  for(let j=0;j<3;j++) {
    const ring=new T.Mesh(new T.TorusGeometry(.461+j*.027,j===1?.009:.012,5,106),
      new T.MeshStandardMaterial({color:j===1?bronze:gilt,roughness:.285,metalness:.79}));
    ring.position.y=1.395;
    ring.rotation.y=j*TAU/6;
    ring.rotation.x=(j-1)*.063;
    ring.castShadow=true;
    burnish(T,ring);
    gears.add(ring);
  }
  // Keep the flower in the same local frame as the instrument. A bloom is
  // the durable visual named by the public interaction, never a local score.
  const flower=new T.Group();
  flower.position.y=1.35;
  root.add(flower);
  const petal=new T.BufferGeometry();
  const xyz=[],indices=[],rgb=[],pivots=[];
  // Pressed brass retains a return along both edges. Use the same
  // samples on both sides so each leaf stays closed as it flexes.
  const steps=8, width=3, skin=width*(steps+1);
  for(let i=0;i<16;i++){
    const theta=i*2.39996323, r=.527-i*.011+.021*Math.sin(i*2.74), k=i/15;
    const x=Math.cos(theta),z=Math.sin(theta);
    pivots.push({x,z,first:xyz.length,k});
    for(let back=0;back<2;back++)for(let j=0;j<=steps;j++){
      const v=j/steps,f=j===steps?0:Math.sin(v*Math.PI)**.56;
      for(let col=0;col<width;col++){
        const l=col*2;
        const side=(l-2)*f*(.031+.023*v+.006*Math.cos(i));
        const y=(.53*k-.31)*v+.134*f+.119*v**4+side*side*4.06+Math.sin(theta+v)*side*.61
          +.013*f*Math.cos(4*v+i)-back*(col===1?.016:.009)*f;
        const a=xyz.length/3,q=.21+v*.77+.064*Math.cos(i*1.72+l*3.3);
        xyz.push(x*v*r-z*side,y,z*v*r+x*side);
        const g=back?.43:.65+.36*Math.sin(2.97*i+v)*Math.cos(l*.45+v);
        rgb.push(g*q*(l===2?1.41:.94),g*q*(.51+.6*v),g*q*(.51+.5*v));
        if(col>0&&j>0) {
          // The first and last rows taper to points.
          if(j>1)indices.push(a-width-1,back?a:a-width,back?a-width:a);
          if(j<steps)indices.push(a-width-1,back?a-1:a,back?a:a-1);
        }
      }
    }
    const first=xyz.length/3-2*skin;
    for(const col of [0,width-1])for(let j=1;j<=steps;j++){
      const a=first+col+(j-1)*width,b=a+width;
      if(j<steps)indices.push(a,col?b+skin:b,col?b:b+skin);
      if(j>1)indices.push(a,col?a+skin:b+skin,col?b+skin:a+skin);
    }
  }
  petal.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  petal.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  petal.setIndex(indices);petal.computeVertexNormals();
  // Each brass leaf hinges at the collar below the jewel. The outer
  // leaves lead the inner whorl. Length, thickness and colour stay fixed.
  let lastStroke=-1;
  function unfurl(stroke){
    if(Math.abs(lastStroke-stroke)<.0004)return;
    lastStroke=stroke;
    const p=petal.attributes.position;
    for(const {x,z,first,k} of pivots){
      // A helical cam picks up the leaves at different azimuths. A stop
      // catches the tip after a slight spring return at full travel.
      const bearing=.5+Math.atan2(x,z)/TAU;
      const delay=.112*k+.59*bearing+.049*Math.sin(x*17.31+z*3.79);
      // The cam has a short dwell before picking up the inner leaves.
      const sweep=.189+.081*(1-k)+.053*Math.cos(19*x+7*z);
      const phase=T.MathUtils.clamp((stroke-delay)/Math.min(1-delay,sweep),0,1);
      const eased=T.MathUtils.smootherstep(phase,0,1);
      const settle=.073*Math.sin(phase*3.7*Math.PI)*Math.sin(phase*Math.PI)**2;
      const tilt=(1-eased+settle)*(1.014-.642*k);
      const c=Math.cos(tilt),s=Math.sin(tilt);
      for(let j=first;j<first+skin*6;j+=3){
        const u=xyz[j]*x+xyz[j+2]*z, v=xyz[j+1], w=xyz[j+2]*x-xyz[j]*z;
        // The brass flexes most between the pinned foot and free tip.
        const section=Math.floor(((j-first)/3%skin)/width)/steps;
        const bend=-.035*Math.sin(Math.PI*section)*Math.sin(eased*Math.PI)*(.67+.33*k);
        const r=.091+(u*c-(v+bend)*s)*.465;
        p.setXYZ(j/3,r*x-z*w*.465,(u*s+(v+bend)*c)*.465,r*z+x*w*.465);
      }
    }
    p.needsUpdate=true;
    petal.computeVertexNormals();
    petal.computeBoundingSphere();
  }
  unfurl(0);
  const leaves=new T.Mesh(petal,new T.MeshStandardMaterial({
    color:'#d69e58',vertexColors:true,side:T.DoubleSide,roughness:.29,metalness:.739,
  }));
  flower.name='relic-corolla';
  flower.add(leaves);
  const motes=new T.InstancedMesh(new T.OctahedronGeometry(.0046),new T.MeshBasicMaterial(),21);
  motes.frustumCulled=false;
  root.add(motes);
  const pose=new T.Object3D();
  const swatches={sun:'#ffad3c',rain:'#74cbff',gold:'#ffc344',blue:'#6c93ff'};
  let growth=0, bloom=false, last=0;
  const neutral=new T.Color(1,1,1);
  const light=m.lights[0],goal=new T.Color(h.tint),present=goal.clone();
  const from=goal.clone(),core=goal.clone(),spill=goal.clone();
  let start=-5,previous=h.tint;
  const ease=x=>T.MathUtils.smootherstep(x,0,1);
  gem.material.color.copy(present).lerp(neutral,.47);
  root.userData.react=(workId,signals)=>{
    const stage=Object.keys(swatches).find(key=>signals?.has(workId+'/'+key));
    if(!stage && !signals?.has(workId+'/seed'))return;
    bloom=stage==='gold'||stage==='blue';
    const tone=swatches[stage]||h.tint;
    if(previous!==tone){
      previous=tone;
      start=last;
      from.copy(present);
      goal.set(tone);
    }
  };
  root.userData.havenTick=t=>{
    const dt=Math.max(0,Math.min(.1,t-last));last=t;
    // Use constant travel through the middle of the cam. Exponential
    // progress bunched the outer leaves together in the first tenth.
    growth=T.MathUtils.clamp(growth+dt*(bloom?.982:-1.32),0,1);
    // The core warms before light works through the coloured shell.
    // Keep the housing neutral until there is energy in the glass.
    const age=t-start;
    core.copy(from).lerp(goal,ease(age/.73));
    present.copy(from).lerp(goal,ease((age-.085)/1.29));
    spill.copy(from).lerp(goal,ease((age-.32)/1.59));
    const y=.0016*Math.sin(t*1.6);
    light.color=spill; light.intensity=(2.64-growth*.72)*(1+.044*Math.sin(t*2.72));
    gem.position.y=y;
    gem.rotation.y=t*.52;
    gem.material.color.copy(present).lerp(neutral,.47);
    gem.material.emissive.copy(present);
    gem.material.attenuationColor.copy(present);
    heart.position.y=1.36+y;
    heart.material.color.copy(core);
    heart.material.emissive.copy(core).multiplyScalar(.73+.22*Math.sin(t*2.72));
    heart.rotation.y=-gem.rotation.y;
    gears.rotation.y=t*.091+ease(growth)*.34;
    unfurl(growth);
    flower.rotation.y=gears.rotation.y;
    flower.position.y=1.157;
    // Only the light changes colour. The leaves keep their brass
    // reflectance from the folded position through the full opening.
    motes.material.color.copy(present).multiplyScalar(2.28);
    for(let i=0;i<motes.count;i++){
      const v=(t*(.22+.07*Math.cos(i))+i*.61803)%1;
      const r=.13+.47*(.5+.5*Math.sin(i*24.9+.75*t));
      const a=i*21.33+t*.36+v;
      pose.position.set(r*Math.cos(a),.82+1.15*v,r*Math.sin(a));
      pose.rotation.set(a,i*.41,v*4+i);
      pose.scale.set(.54+.41*Math.sin(i*3.51),.49+.55*Math.abs(Math.sin(i*4+1)),.61)
        .multiplyScalar(Math.sin(v*Math.PI)*(.53+growth*.64));
      pose.updateMatrix();
      motes.setMatrixAt(i,pose.matrix);
    }
    motes.instanceMatrix.needsUpdate=true;
  };
  return root;
}
