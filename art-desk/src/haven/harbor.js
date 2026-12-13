import { workshopMesh, BOTH, TAU } from './architecture-mesh.js';
import { dressQuay } from './foreshore.js';

const iron = '#58483b', gilt = '#cb9858', bronze = '#806242';
const glass = [3.14,1.38,.38];
export function bridgeHeight(z) {return 4 + .82*(1-z*z/64);}

// The same brushed alloy on the lamps, instrument and resonator. Use
// object-space metres for the wear so seams don't repeat at each lathe facet.
const finishes=new WeakMap();
export function burnish(T,mesh) {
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
  for(let i=0;i<position.count;i++){
    const x=position.getX(i),y=position.getY(i),z=position.getZ(i);
    uv.setXY(i,1.84*x+1.13*z+.29*y,2.3*y-.84*z+.1*x);
  }
  Object.assign(mesh.material,finishes.get(T),{metalness:.86,roughness:.59,bumpScale:.00064,envMapIntensity:1.18});
}

function lamp(m,x,y,z,k=1) {
  const {turn,beam,lights}=m;
  m.at(x,y,z,0,()=>{
    const ring=(slot,shade,points,cap=true)=>turn(slot,shade,0,0,0,points.map(([y,r,a])=>[k*y,k*r,a]),8,Math.PI/8,cap);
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
    lights.push({x,y:y+1.56*k,z,color:'#ffae61',intensity:4.1,distance:4.45});
  });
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
    const borders=[-2.58,-1.5,-.38,.38,1.5,2.58];
    for(let k=1;k<borders.length;k++){
      const x=borders[k-1],x2=borders[k];
      const wear=x=>.72+.39*Math.sin((x+2.58)*Math.PI/5.16)+.046*Math.cos(x*6.1+a);
      face('cobble',1,[ [x,u,a],[x,v,b],[x2,v,b],[x2,u,a] ],
        [wear(x),wear(x),wear(x2),wear(x2)],0,([x,,z])=>[z*.93,x*.94]);
    }
    at(0,0,0,-Math.PI/2,()=>{
      slab('stone',rand(.71,1),[[a,lower(a)],[b,lower(b)],[b,v-.018],[a,u-.018]],0,5.06,.42,rand(0,9));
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
        slab('stone',.53,[p(0,-.02),p(0,trim),p(1,trim),p(1,-.02)],2.535*side,.154,.54,rand(1,8));
        slab('grit',rand(.88,1.31),[p(.012,-.041),p(.012,trim),p(.988,trim),p(.988,-.041)],front*side,.228,.61,rand(.1,5));
        slab('stone',rand(.89,1.3),[p(.009,trim),p(.009,trim+.074),p(.991,trim+.074),p(.991,trim)],2.566*side,.29,.64,rand(0,4));
      }
    });
    for(let i=0;i<32;i++){
      const z=-7.75+i*.5;
      box('grit',rand(.83,1.16),side*2.45,top(z)-.046,z,.63,.25,.494,.035);
      box('ashlar',rand(.94,1.29),side*2.49,top(z)-.34,z,.45,.32,.49,.026);
    }
    for(let i=0;i<7;i++){
      const x=side*2.45,z=(i-3)*2.45,y=top(z);
      box('grit',masonry*rand(.75,1.1),x,y+.48,z,.47,.98,.5,.036);
      box('stone',rand(.7,1),x,y+.158,z,.555,.25,.6,.025);
      box('ashlar',rand(.79,.93),x,y+.914,z,.53,.113,.55,.02);
      box('grit',rand(.92,1.21),x,y+1.01,z,.56,.15,.6,rand(.021,.044));
      turn('brass',i%3===0?bronze:iron,x,y+.82,z,[[0,.36],[.045,.36]],4,Math.PI/4);
      if(i===0||i===6) lamp(m,x,y+1.085,z,.79);
      else {
        const height=rand(.175,.234), phase=rand(0,TAU);
        turn('ashlar',rand(.63,.87),x,y+1.084,z,[[0,.206],[.021,.183],[.029,.17]],9,phase);
        // The stone's weathered crest is chipped independently of the
        // square bedding block. The narrow lip grows moss on its damp side.
        const rim=Array.from({length:13},(_,j)=>{
          const a=phase+j*TAU/13,c=Math.cos(a),s=Math.sin(a);
          const point=(r,h)=>[x+c*r,y+1.108+h,z+s*r];
          const chip=rand(0,1)>.84?.045:rand(0,.016);
          return [point(rand(.148,.17),0),point(.157-chip*.52,height*.34-chip),
            point(.102-chip,height*.76-chip*.5),point(rand(.028,.057),height-chip*.23)];
        });
        rim.forEach((a,j)=>{
          const b=rim[(j+1)%rim.length];
          for(let l=0;l<3;l++){
            const green=l===0&&rand(0,1)>.45;
            face('grit',green?'#9b9a62':rand(.83,1.06),[a[l],a[l+1],b[l+1],b[l]],
              [.79,1,1,.79],phase,([u,v,w])=>[u*1.7+w,v*1.3-w]);
          }
          face('grit',1.12,[a[3],[x,y+1.11+height,z],b[3]]);
        });
      }
      if(i===6)continue;
      const end=z+2.45;
      for(const dy of [.24,.86]) beam('wood',1.06,[x,y+dy,z],[x,top(end)+dy,end],.138,.131,.018);
      for(let j=0;j<2;j++){
        const a=z+.16+j*1.065,b=a+1.065;
        for(const d of [0,1])beam('wood',.95,[x,top(a)+(d?.25:.84),a],[x,top(b)+(d?.84:.25),b],.08,.075,.009);
        const zc=(a+b)/2;
        at(x,top(zc)+.545,zc,-Math.PI/2,()=>{
          for(const s of BOTH){
            turn('brass',bronze,0,-.035,s*.042,[[0,.044],[.064,.048]],10);
            box('brass',iron,0,0,s*.049,.135,.135,.016,.006);
          }
        });
      }
    }
  }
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
          box('ashlar',rand(.83,1.18),x,3.889,-.246,d-.008,.222,.479,.025);
          box('stone',rand(.73,.99),x,3.542,-.228,d-.008,.48,.414,.045);
          const a=x-d*.5,b=x+d*.5,z=-.102,low=rand(1.53,1.78);
          for(const [bottom,top,l,u] of [[.22,low,.16,.29],[low,low+.265,.29,.69],[low+.265,3.35,.69,.84]]){
            face('stone',rand(.77,1.05),[[a,bottom,z],[b,bottom,z],[b,top,z],[a,top,z]],
              [l,l,u,u],0,([x,y])=>[x,y]);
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
  if(growth){result.add(growth);result.userData.havenTick=growth.userData.havenTick;}
  return result;
}

export { buildBoat } from './cutter.js';

export function buildRelic(T,h,surface) {
  const m=workshopMesh(T,h,surface);
  const {turn,beam,face}=m;
  if(h.kind==='basin'){
    turn('ashlar',1,0,0,0,[[0,.43],[.23,.43],[.35,.3],[.69,.24],[.76,.4],[.83,.4]],10);
    turn('brass',gilt,0,0,0,[[.82,.46],[.86,.46],[.9,.33]],16);
    turn('lit',[.21,1.52,1.5],0,0,0,[[.91,.26],[.925,.26]],24);
    return m.finish();
  }
  turn('ashlar',1.35,0,0,0,[[0,.54],[.11,.54],[.17,.46],[.24,.43],[.29,.31],[.57,.26],[.65,.43],[.74,.47]],12);
  turn('brass',gilt,0,0,0,[[.74,.48],[.762,.49],[.782,.49],[.796,.459],[.816,.31],[.822,.26]],32);
  turn('pottery','#324445',0,0,0,[[.819,.27],[.825,.266],[.836,.24]],32);
  // Scribed scale follows the turned rim. The teeth and minute marks stay
  // on the same moving brass mesh so they remain registered as it rotates.
  for(let i=0;i<60;i++){
    const a=i*TAU/60, main=i%5===0, u=main?.011:.004;
    const tick=(r,t)=>[Math.cos(t)*r,.7985+(.459-r)*.134,Math.sin(t)*r];
    const inner=main?.333:.394;
    face('brass',iron,[tick(inner,a-u),tick(inner,a+u),tick(.445,a+u),tick(.445,a-u)]);
    if(main)beam('brass',i%15?gilt:bronze,[Math.cos(a)*.45,1.36+Math.sin(a)*.45,0],
      [Math.cos(a)*.502,1.36+Math.sin(a)*.502,0],.011,.027,.003);
  }
  const apex=[0,1.684,0],nadir=[0,1.045,0];
  const v=(i,y,r)=>[r*Math.cos(TAU*i/9),y,r*Math.sin(TAU*i/9)];
  for(let i=0;i<9;i++){
    const a=v(i,1.408,.154),b=v(i+1,1.408,.154),c=v(i+.5,1.292,.137);
    const light=[1,1,1],fall=m.rand(.27,1.05);
    face('lit',light,[apex,b,a],[.23,fall*1.16,fall*2.05]);
    face('lit',light,[a,b,c],[1.38,2.7,fall*.8]);
    face('lit',light,[a,c,v(i-.5,1.292,.137)],[1.86,fall*1.4,.47]);
    face('lit',light,[c,nadir,v(i-.5,1.292,.137)],[fall*1.83,.23,fall*.64]);
  }
  m.lights.push({x:0,y:1.41,z:-.22,color:h.tint,intensity:8.1,distance:4.6});
  const root=m.finish(),gem=root.children.find(c=>c.name==='relic-lit');
  gem.material.dispose();
  // A cut, transmitting shell with a small inner source. Keep the local
  // light separate from the gem so reflections on the rings stay legible.
  gem.material=new T.MeshPhysicalMaterial({
    vertexColors:true,roughness:.105,metalness:.04,transmission:.74,
    thickness:.181,ior:1.54,attenuationDistance:.36,clearcoat:.59,
    emissiveIntensity:.153,side:T.FrontSide,
  });
  const heart=new T.Mesh(new T.IcosahedronGeometry(.066),new T.MeshBasicMaterial());
  heart.scale.y=1.72;
  root.add(heart);
  const gears=root.children.find(c=>c.name==='relic-brass');
  burnish(T,gears);
  for(let j=0;j<3;j++) {
    const ring=new T.Mesh(new T.TorusGeometry(.483+j*.047,j===1?.009:.014,6,63),
      new T.MeshStandardMaterial({color:j===1?bronze:gilt,roughness:.285,metalness:.79}));
    ring.position.y=1.36;
    ring.rotation.y=j*TAU/6;
    ring.rotation.x=(j-1)*.105;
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
  const xyz=[],indices=[],rgb=[];
  for(let i=0;i<21;i++){
    const theta=i*2.39996323, r=.54-i*.009, k=i/20;
    const x=Math.cos(theta),z=Math.sin(theta);
    for(let j=0;j<=6;j++){
      const v=j/6,f=Math.sin(v*Math.PI)**.48;
      for(let l=0;l<5;l++){
        const side=(l-2)*f*(.049+.019*v);
        const y=(.59*k-.29)*v+.143*f+.155*v**4+side*side*2.17+Math.sin(theta)*side*.44;
        const a=xyz.length/3,q=.21+v*.77+.064*Math.cos(i*1.72+l*3.3);
        xyz.push(x*v*r-z*side,y,z*v*r+x*side);
        rgb.push(q*(l===2?1:.87),q*(.29+.75*v),q*(.55+.49*v));
        if(l>0&&j>0)indices.push(a-6,a-5,a,a-6,a,a-1);
      }
    }
  }
  petal.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  petal.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  petal.setIndex(indices);petal.computeVertexNormals();
  const leaves=new T.Mesh(petal,new T.MeshStandardMaterial({
    vertexColors:true,side:T.DoubleSide,roughness:.46,emissiveIntensity:.26,
  }));
  flower.name='relic-corolla';
  flower.add(leaves);
  const motes=new T.InstancedMesh(new T.OctahedronGeometry(.0065),new T.MeshBasicMaterial(),43);
  motes.frustumCulled=false;
  root.add(motes);
  const pose=new T.Object3D();
  const swatches={sun:'#ffad3c',rain:'#74cbff',gold:'#ffc344',blue:'#6c93ff'};
  let growth=0, bloom=false, last=0;
  const light=m.lights[0],goal=new T.Color(h.tint),present=goal.clone();
  gem.material.color.copy(present);
  root.userData.react=(workId,signals)=>{
    const stage=Object.keys(swatches).find(key=>signals?.has(workId+'/'+key));
    if(!stage && !signals?.has(workId+'/seed'))return;
    bloom=stage==='gold'||stage==='blue';
    goal.set(swatches[stage]||h.tint);
  };
  root.userData.havenTick=t=>{
    const dt=Math.max(0,Math.min(.1,t-last));last=t;
    growth=T.MathUtils.damp(growth,bloom?1:0,3,dt);
    present.lerp(goal,1-Math.exp(-5*dt));
    const y=Math.sin(t*1.6)*.044;
    light.color=present; light.intensity=(8.1-growth*3.4)*(1+.044*Math.sin(t*2.72));
    gem.position.y=y+growth*.032;
    gem.rotation.y=t*.52;
    gem.material.color.copy(present);
    gem.material.emissive.copy(present);
    gem.material.attenuationColor.copy(present);
    heart.position.y=1.36+gem.position.y;
    heart.material.color.copy(present).multiplyScalar(2.26+.39*Math.sin(t*2.72));
    heart.rotation.y=-gem.rotation.y;
    gears.rotation.y=t*.108+growth*.9;
    flower.visible=growth>.005;
    flower.scale.setScalar(growth * .692);
    flower.rotation.y=-t*.18+growth*1.03;
    flower.rotation.x=.23*Math.cos(t*.76);
    flower.position.y=1.35+y;
    leaves.material.color.copy(present).multiplyScalar(.53);
    leaves.material.emissive.copy(present);
    motes.material.color.copy(present).multiplyScalar(4.2);
    for(let i=0;i<motes.count;i++){
      const v=(t*(.22+.07*Math.cos(i))+i*.61803)%1;
      const r=.13+.47*(.5+.5*Math.sin(i*24.9+.75*t));
      const a=i*21.33+t*.36+v;
      pose.position.set(r*Math.cos(a),.82+1.15*v,r*Math.sin(a));
      pose.rotation.set(a,i*.41,v*4+i);
      pose.scale.setScalar(Math.sin(v*Math.PI)*(.68+growth*.61));
      pose.updateMatrix();
      motes.setMatrixAt(i,pose.matrix);
    }
    motes.instanceMatrix.needsUpdate=true;
  };
  return root;
}
