import { scanned } from '../haven/surfaces.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { inspectAssembly, PACK_CAPABILITIES } from '../../tools/wishdesk-contract.mjs';

// A small neck does not need as many vertices as a flared skirt.
// Distribute segments by projected chord error in object space and
// stitch adjacent meridians by angle, never by the observing camera.
function rollMetal(T,points,sides,returned) {
  const last=points.length-1, radius=Math.max(...points.map(p=>p.x));
  if(!radius||points.length<3||points.slice(1,-1).some(p=>!p.x))return;
  const n=points.map(p=>p.x?Math.min(8,sides):0);
  const cost=i=>!i||i===last?1:2;
  let left=n.reduce((total,k,i)=>total+cost(i)*(k?sides-k:0),0);
  while(left){
    let winner,score=0;
    for(let i=0;i<=last;i++){
      if(!n[i]||n[i]>=64||cost(i)>left)continue;
      const delta=1-Math.cos(Math.PI/n[i]);
      // On an inturned lip the two ends are seated under other parts.
      // Spend the available perimeter samples on the outer shoulder.
      const error=points[i].x*delta*(returned&&(i===0||i===last)?.27:1);
      if(error>score){score=error;winner=i}
    }
    if(!score)break;
    n[winner]++;
    left-=cost(winner);
  }
  const position=[],normal=[],uv=[],indices=[];
  const slope=points.slice(1).map((p,i)=>new T.Vector2(p.y-points[i].y,points[i].x-p.x).normalize());
  const ring=(i,j)=>{
    const p=points[i],steps=n[i]||n[j];
    let axis=slope[Math.min(i,j)];
    if(i && i<last && slope[i].dot(slope[i-1])>.23)
      axis=slope[i].clone().add(slope[i-1]).normalize();
    const start=position.length/3;
    for(let k=0;k<=steps;k++){
      const a=k*2*Math.PI/steps,x=Math.sin(a),z=Math.cos(a);
      position.push(p.x*x,p.y,p.x*z);
      normal.push(axis.x*x,axis.y,axis.x*z);
      uv.push(k/steps,i/last);
    }
    return start;
  };
  for(let k=0;k<last;k++){
    const a=ring(k,k+1),b=ring(k+1,k),lo=n[k],hi=n[k+1];
    if(!lo||!hi){
      for(let j=0;j<(lo||hi);j++){
        if(!lo)indices.push(a+j,b+j+1,b+j);
        else indices.push(a+j,a+j+1,b+j);
      }
      continue;
    }
    let i=0,j=0;
    while(i<lo||j<hi){
      if(j===hi || i<lo&&(2*i+1)*hi<=(2*j+1)*lo){
        indices.push(a+i,a+i+1,b+j);i++;
      }else{
        indices.push(a+i,b+j+1,b+j);j++;
      }
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(position,3));
  g.setAttribute('normal',new T.Float32BufferAttribute(normal,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  return g;
}

function surface(T, part, level, finish, refinement) {
  const chosen=refinement?.get(part);
  const slices = chosen?.sides??Math.max(6, Math.round(part.segments * PACK_CAPABILITIES.levels[level]));
  if (part.form === 'block') {
    const box=new T.BoxGeometry(...part.size);
    if(finish==='wood'||finish==='plank') {
      const {position,normal,uv}=box.attributes;
      for(let i=0;i<position.count;i++){
        const face=Math.abs(normal.getX(i))>.5?0:Math.abs(normal.getY(i))>.5?1:2;
        const a=(face+1)%3,b=(face+2)%3,swap=part.size[b]>part.size[a];
        uv.setXY(i,position.getComponent(i,swap?b:a),position.getComponent(i,swap?a:b));
      }
    }
    return box;
  }
  if (part.form === 'lathe') {
    const points=part.points.map(v=>new T.Vector2(...v));
    if(chosen?.returnRadius){
      const edge=points.at(-1);
      points.push(new T.Vector2(chosen.returnRadius,edge.y));
    }
    if(chosen?.price){
      const collar=rollMetal(T,points,slices,chosen.returnRadius);
      if(collar)return collar;
    }
    // Centred differences on a monotone run, clamped at a shoulder.
    // The cut profile stays inside its author-supplied box.
    if(chosen?.insert){
      const refined=[];
      for(let i=0;i<points.length-1;i++){
        const a=points[i],b=points[i+1];
        refined.push(a);
        if(!chosen.insert.has(i))continue;
        const p=points[i-1]??a,q=points[i+2]??b;
        const r=(9*(a.x+b.x)-p.x-q.x)/16;
        refined.push(new T.Vector2(Math.max(Math.min(a.x,b.x),Math.min(Math.max(a.x,b.x),r)),(a.y+b.y)/2));
      }
      refined.push(points.at(-1));
      return new T.LatheGeometry(refined,slices);
    }
    // A ring on the axis contributes only one real triangle per sector.
    // Reinvest those zero-area faces in the curved outline where the
    // replacement divides exactly. Every submitted LOD keeps its cost.
    const pairs=2*(points.length-1);
    if(chosen?.open){
      const g=new T.LatheGeometry(points,slices);
      const ids=g.index.array, kept=[];
      for(let i=0;i<ids.length;i+=3){
        const sector=i/3%pairs;
        if((!sector&&points[0].x===0)||(sector===pairs-1&&points.at(-1).x===0))continue;
        kept.push(ids[i],ids[i+1],ids[i+2]);
      }
      g.setIndex(kept);
      return g;
    }
    const refined=slices*pairs/(pairs-2);
    if(points.length>2&&slices>=18&&points[0].x===0&&points.at(-1).x===0
      && Number.isInteger(refined)&&refined<=96) {
      const g=new T.LatheGeometry(points,refined);
      const ids=g.index.array, closed=[];
      for(let i=0;i<ids.length;i+=3){
        const side=i/3%pairs;
        if(side!==0&&side!==pairs-1)closed.push(ids[i],ids[i+1],ids[i+2]);
      }
      g.setIndex(closed);
      return g;
    }
    return new T.LatheGeometry(points,slices);
  }
  // A ring at every authored control point, no spline overshoot outside the paid proxy.
  const path = part.points.map(v => new T.Vector3(...v));
  if(chosen?.socket){
    const seat=path[0].clone().lerp(path[1],3.91*part.radius/path[0].distanceTo(path[1]));
    path.splice(1,0,seat);
  }
  const vertices = [], normals = [], uv = [], indices = [];
  const n = new T.Vector3(), b = new T.Vector3(), dir = new T.Vector3();
  const side = new T.Vector3();
  for (let i = 0; i < path.length; i++) {
    const point = path[i];
    dir.subVectors(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]).normalize();
    if (dir.lengthSq() < 0.5) dir.subVectors(point, path[i - 1]).normalize();
    if (!i || Math.abs(n.dot(dir)) > 0.999) {
      if (Math.abs(dir.y) < 0.9) n.set(0,1,0);
      else n.set(1,0,0);
    }
    b.crossVectors(dir,n).normalize();
    n.crossVectors(b,dir).normalize();
    for (let j = 0; j <= slices; j++) {
      const a = j * 2 * Math.PI / slices;
      side.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a));
      normals.push(side.x, side.y, side.z);
      side.multiplyScalar(chosen?.socket&&i===0?part.radius*2.47:part.radius).add(point);
      vertices.push(side.x, side.y, side.z);
      uv.push(j / slices, i / (path.length-1));
      if (i && j) {
        const d = i * (slices+1) + j, a0 = d - slices - 2;
        indices.push(a0, a0+1, d, a0, d, d-1);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  return g;
}

// The carrying wire has a very small projected radius. Keep all its
// control points, and redistribute sides only inside the same near mesh.
// The first extra ring goes to the diffuser. Use any triangles left
// over for round metal collars and for the edges of the shade.
function refineWicks(pack){
  const chosen=new Map();
  let credit=0;
  for(const p of pack.parts){
    if(p.form!=='rail'||p.radius>.009||p.segments<6)continue;
    // Keep at least four sides at the ends of the fine cage rods.
    const reduction=2;
    chosen.set(p,{sides:p.segments-reduction});
    credit+=2*reduction*(p.points.length-1)*p.copies.length;
  }
  let lit=false;
  for(const p of pack.parts){
    if(p.form!=='lathe'||pack.materials[p.slot].finish!=='wick'||p.points.length<4||
       p.points.some(([r,h],i)=>r<=0||i>0&&h<=p.points[i-1][1]))continue;
    const fee=2*p.segments*p.copies.length;
    if(credit<fee)continue;
    const intervals=p.points.slice(1).map(([x,y],i)=>[i,Math.hypot(x-p.points[i][0],y-p.points[i][1])]);
    const insert=new Set([intervals.sort((a,b)=>b[1]-a[1])[0][0]]);
    chosen.set(p,{insert,sides:p.segments});
    credit-=fee;
    lit=true;
  }
  if(!lit)return null;
  const collars=pack.parts.filter(p=>p.form==='lathe'&&pack.materials[p.slot].metalness>=.55&&p.segments<28);
  for(const p of collars){
    const open=Number(p.points[0][0]===0)+Number(p.points.at(-1)[0]===0);
    const price=(2*(p.points.length-1)-open)*p.copies.length;
    if(!price)continue;
    credit+=open*p.segments*p.copies.length;
    chosen.set(p,{sides:p.segments,open,price});
  }
  // A single turned wick diffuser can expose its fuel cup. Keep the
  // burner within the inscribed radius and use the existing metal draw.
  // Multiple bulbs in one draw keep their original, diffuse finish.
  const casing=collars.find(p=>!pack.materials[p.slot].finish);
  if(casing && credit>=60){
    for(const [part,item] of chosen){
      if(!item.insert||part.copies.length!==1||
         pack.parts.some(p=>p!==part&&p.slot===part.slot))continue;
      item.burner=casing.slot;
      credit-=60;
      break;
    }
  }
  // Turn the flange back to the foot of a flared retaining band.
  // A broad open rim otherwise exposes a culled inside wall. Do this
  // only for short collars that overlap a coaxial glass at the return.
  for(const p of collars){
    const item=chosen.get(p);
    if(!item||item.open||p.points.length!==3)continue;
    const [[base,lo],[belly,mid],[rim,hi]]=p.points;
    const fee=2*p.copies.length;
    if(!(lo<mid&&mid<hi&&belly>rim&&rim>base&&hi-lo<rim*.4)||fee*item.sides>credit)continue;
    const seated=p.copies.every(({p:[x,y,z],scale=1})=>pack.parts.some(g=>{
      if(!chosen.get(g)?.insert)return false;
      return g.copies.some(({p:[u,v,w],scale:k=1})=>{
        if(x!==u||z!==w)return false;
        const h=(y+hi*scale-v)/k;
        if(h<g.points[0][1]||(y+lo*scale-v)/k>g.points.at(-1)[1])return false;
        const j=g.points.findIndex(q=>q[1]>h);
        const [r,a]=g.points[j<0?g.points.length-1:j-1];
        const contact=j<0?r:r+(g.points[j][0]-r)*(h-a)/(g.points[j][1]-a);
        return contact*k<=rim*scale&&contact*k>=base*.89*scale;
      });
    }));
    if(!seated)continue;
    item.returnRadius=base*.89;
    credit-=fee*item.sides;
    item.price+=fee;
  }
  // A short swaged foot seats each guard in the fuel tank. Charge one
  // extra section per rod. Keep its expanded ring inside the bounds of
  // an actual coaxial shell, including every scaled or rotated copy.
  for(const [p,item] of chosen){
    if(p.form!=='rail'||!(pack.materials[p.slot].metalness>=.55)||p.copies.length<2)continue;
    const fee=2*item.sides*p.copies.length;
    if(credit<fee)continue;
    const [[x,y,z],[u,v,w]]=p.points,r=p.radius;
    const radial=Math.hypot(x,z),length=Math.hypot(u-x,v-y,w-z);
    if(v-y<.9*length||length<7*r)continue;
    const supported=p.copies.every(({p:[cx,cy,cz],scale=1})=>collars.some(c=>
      c.copies.some(({p:[a,b,d],scale:k=1})=>{
        if(cx!==a||cz!==d)return false;
        const h=(cy+scale*y-b)/k, gauge=r*scale/k;
        const j=c.points.findIndex((q,i)=>i&&c.points[i-1][1]<h&&q[1]>h);
        if(j<1)return false;
        const [rim,hi]=c.points[j],[base,lo]=c.points[j-1];
        const edge=base+(rim-base)*(h-lo)/(hi-lo);
        return base>rim&&h-lo>gauge&&hi-h>gauge&&
          radial*scale/k+2.49*gauge<=base&&Math.abs(radial*scale/k-edge)<1.7*gauge;
      })));
    if(supported){
      item.socket=true;
      credit-=fee;
    }
  }
  for(let i=0;i<28;i++){
    let spent=0;
    for(const p of collars){
      const item=chosen.get(p);
      if(!item||item.sides>=28||item.price>credit)continue;
      item.sides++;
      spent+=item.price;
      credit-=item.price;
    }
    if(!spent)break;
  }
  return chosen;
}

// On a coated service the screw heads and incised lines are a small
// part of the silhouette. Keep their centre lines, spend two sides
// of each fine rail and the degenerate pole fans on the turned rims.
function refineGlaze(pack){
  // Colour-packed groups have fixed vertex spans and exact LOD billing.
  if(pack.vertexColors)return null;
  if(!pack.parts.some(p=>p.form==='lathe' && p.segments>=24 &&
      pack.materials[p.slot].clearcoat>=.32 && !pack.materials[p.slot].finish))return null;
  const chosen=new Map(),edges=[];
  let credit=0;
  for(const p of pack.parts){
    const scale=Math.max(...p.copies.map(c=>c.scale??1));
    if(p.form==='rail' && p.radius*scale<.005 && p.segments>=6){
      chosen.set(p,{sides:p.segments-2});
      credit+=4*p.copies.length*(p.points.length-1);
    }
    if(p.form!=='lathe'||p.segments<24||pack.materials[p.slot].finish)continue;
    const open=Number(!p.points[0][0])+Number(!p.points.at(-1)[0]);
    const perTurn=p.copies.length*(2*(p.points.length-1)-open);
    if(!perTurn)continue;
    const radius=Math.max(...p.points.map(v=>v[0]))*scale;
    if(!radius)continue;
    credit+=open*p.segments*p.copies.length;
    const gloss=pack.materials[p.slot].clearcoat??0;
    const edge={open,sides:p.segments,perTurn,radius:radius*(1+12*gloss)};
    chosen.set(p,edge);
    edges.push(edge);
  }
  // Increase the edge with the largest remaining chord error. Rolled
  // porcelain receives more light along its grazing edge than a dark foot.
  while(credit>0){
    let choice,error=0;
    for(const e of edges){
      const loss=e.radius*(1-Math.cos(Math.PI/e.sides));
      if(e.perTurn<=credit && e.sides<80 && loss>error){choice=e;error=loss}
    }
    if(!choice)break;
    choice.sides++;
    credit-=choice.perTurn;
  }
  return chosen;
}

// Static instances share one draw per material even across different surface types.
export function bakeLevel(T, pack, level) {
  const groups = new Map();
  const refinement=level===0?(refineWicks(pack)??refineGlaze(pack)):null;
  for (const part of pack.parts) {
    let list = groups.get(part.slot);
    if (!list) groups.set(part.slot, list = []);
    const template = surface(T, part, level, pack.materials[part.slot].finish,refinement);
    for (const copy of part.copies) {
      const scale = copy.scale ?? 1;
      const instance=template.clone();
      if(part.form==='block' && ['wood','plank'].includes(pack.materials[part.slot].finish)){
        const uv=instance.attributes.uv, [a,b,c]=copy.p;
        for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*scale+a-.21*c,uv.getY(i)*scale+b+1.71*c);
      }
      list.push(instance.scale(scale,scale,scale).rotateY((copy.yaw ?? 0) * Math.PI / 180).translate(...copy.p));
    }
    template.dispose();
  }
  if(refinement)for(const [part,detail] of refinement){
    if(detail.burner==null)continue;
    const glass=groups.get(part.slot)[0];
    glass.computeBoundingBox();
    const center=glass.boundingBox.getCenter(new T.Vector3());
    const span=glass.boundingBox.getSize(new T.Vector3());
    const bore=Math.min(...part.points.map(p=>p[0]))*(part.copies[0].scale??1);
    const offsetX=.041*span.x,offsetZ=-.074*span.z;
    const room=bore*Math.cos(Math.PI/detail.sides)-Math.hypot(offsetX,offsetZ);
    if(room<.095*span.x)continue;
    const radius=Math.min(room,.288*span.x),width=.08*span.x;
    const shape=[[radius,-.5],[radius*.924,-.413],[width,-.352],
      [width*1.826,-.231],[width*.636,-.193],[width*.43,-.093]];
    const burner=new T.LatheGeometry(shape.map(([r,h])=>new T.Vector2(r,h*span.y)),6);
    burner.translate(center.x+offsetX,center.y,center.z+offsetZ);
    groups.get(detail.burner).push(burner);
  }
  return [...groups].map(([slot, list]) => {
    const geometry = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    geometry.computeBoundingSphere();
    return { slot, geometry };
  });
}

let diffuser;
function finishMap(T,finish) {
  if(!finish)return {};
  if(finish!=='wick')return scanned(T,finish);
  if(!diffuser){
    // Scattered light through a frosted cylinder with a hot lower core.
    const rgba=new Uint8Array(128*128*4);
    for(let j=0;j<128;j++)for(let i=0;i<128;i++){
      const v=j/127,theta=i/128*2*Math.PI;
      const grain=.016*Math.sin(317*theta+j*191)*Math.sin(i*49-j*3);
      const sway=.021*Math.cos(theta*3)+.024*Math.sin(theta+v*4);
      const heat=Math.exp(-((v-.393-sway)**2)*7.3);
      const core=Math.exp(-((v-.386)**2)*59-1.3*(1+Math.cos(theta+v*4)));
      const patina=.59+.12*Math.cos(theta*3+v)+.14*Math.cos(theta*2-v)+.043*Math.sin(theta*47+v*6);
      const soot=Math.sin(12*theta+v*1.3+Math.sin(theta*6-v*3))*Math.cos(theta*29+7*v);
      const dust=.37*(1-heat)**2+.16*Math.exp(-((v-.86)**2)*141)*(.5+.5*soot);
      const g=Math.min(1,Math.max(0,.437+heat*.21*patina+grain+core*.074+.035*soot-dust));
      rgba.set([255*g,255*g**1.28,255*g**1.88,255],(j*128+i)*4);
    }
    diffuser=new T.DataTexture(rgba,128,128);
    diffuser.magFilter=T.LinearFilter;
    diffuser.minFilter=T.LinearMipmapLinearFilter;
    diffuser.generateMipmaps=true;
    diffuser.wrapS=T.RepeatWrapping;
    diffuser.needsUpdate=true;
  }
  return {map:diffuser,emissiveMap:diffuser,bumpMap:diffuser,bumpScale:.00058};
}

// Ray distance to a warm, upright light inside a turned diffuser. Compute
// this after object transforms so the hot region follows the view through
// the shell. Separate rays keep the narrow flame and the broader mantle.
function lightMantle(T,material,geometry) {
  if(!T.TSL?.cameraPosition || !T.MeshPhysicalNodeMaterial)return;
  geometry.computeBoundingBox();
  const center=geometry.boundingBox.getCenter(new T.Vector3());
  const size=geometry.boundingBox.getSize(new T.Vector3());
  if(Math.min(size.x,size.y,size.z)<.001)return;
  const {positionLocal,modelWorldMatrixInverse,cameraPosition,vec4,vec3,dot,materialEmissive,
    materialReference,uniform}=T.TSL;
  if(!modelWorldMatrixInverse)return;
  const p=positionLocal.sub(vec3(...center.toArray())).div(vec3(...size.toArray()));
  const eye=modelWorldMatrixInverse.mul(vec4(cameraPosition,1)).xyz;
  const {normalViewGeometry,positionViewDirection,sin}=T.TSL;
  // The light and the metalwork inside the chimney pass through the
  // same irregular glass. Bend the ignition column above the fixed wick.
  const grain=vec3(sin(p.z.mul(16).add(p.y.mul(57))),sin(p.y.mul(34).add(p.x.mul(11))),
    sin(p.x.mul(39).sub(p.z.mul(7))));
  const incident=positionLocal.sub(eye).div(vec3(...size.toArray())).normalize();
  const ray=incident.add(grain.mul(.0084));

  const curl=uniform(0);
  const drift=uniform(0);
  material.userData.drift=drift;
  const kernel=(radius,height,shift,lean,offset=0)=>{
    // Convection carries a pulse up the chimney. A delayed response
    // changes the curvature and height as the base stays on the wick.
    const phase=lean*13.46;
    const sway=curl.mul(Math.cos(phase)).add(drift.mul(Math.sin(phase)));
    const draw=drift.mul(Math.cos(phase)).sub(curl.mul(Math.sin(phase)));
    const scale=vec3(radius,draw.mul(lean*2.41).add(1).mul(height),radius);
    const x=sway.mul(lean*.72).add(curl.mul(lean*.318)).add(.041+offset);
    const y=drift.mul(lean*.513).add(draw.mul(lean*.247)).add(shift);
    const z=draw.mul(lean*.418).sub(sway.mul(lean*.31)).sub(.074+offset*.77);
    const d=ray.div(scale).normalize(),o=p.sub(vec3(x,y,z)).div(scale);
    const miss=o.sub(d.mul(dot(o,d).min(0)));
    return dot(miss,miss).negate().exp();
  };
  const warm=kernel(.134,.193,-.046,.016).mul(.18)
    .add(kernel(.024,.026,-.081,.006).mul(10.2))
    .add(kernel(.033,.043,-.057,.019,-.003).mul(6.9))
    .add(kernel(.028,.053,-.024,.027,.003).mul(curl.mul(1.21).add(5.7)))
    .add(kernel(.023,.045,.008,.051,.007).mul(drift.mul(1.31).add(4.3)))
    .add(kernel(.019,.039,.041,.082,.007).mul(curl.mul(.97).add(3.81)))
    .add(kernel(.014,.035,.072,.107,.003).mul(drift.mul(1.18).add(2.96)))
    .add(kernel(.008,.029,.103,.132,-.002).mul(curl.mul(1.23).add(2.19)));
  material.userData.mantle=curl;
  material.emissiveNode=materialEmissive.mul(.312).add(vec3(1,.507,.153).mul(warm)
    .mul(materialReference('emissiveIntensity','float')));
  // At an air/glass/air cylinder, the ray diverges at the two inner
  // surfaces. First order Snell deviation for two walls of gauge h:
  // 2 h/r sin(i) [1/cos(i) - 1/sqrt(n²-sin²(i))]. Do not fill the
  // entire chimney with glass. The wick is inside the hollow centre.
  const {vec2,screenUV,cameraProjectionMatrix,viewportTexture,smoothstep,mix}=T.TSL;
  const ripple=T.TSL.modelNormalMatrix.mul(grain).normalize();
  const n=normalViewGeometry.add(ripple.mul(.018)).normalize();
  const v=positionViewDirection,c=n.dot(v).clamp(.015,1);
  const rib=sin(p.y.mul(39).add(p.x.mul(2.51))).mul(.074)
    .add(sin(p.x.mul(43).sub(p.z.mul(17)).add(p.y.mul(9))).mul(.061));
  const ratio=p.y.abs().pow2().mul(.021).add(.014).mul(rib.add(1));
  const inside=c.pow2().add(1.509**2-1).sqrt();
  const bend=c.max(.246).reciprocal().sub(inside.reciprocal()).mul(ratio).mul(2);
  const delta=n.sub(v.mul(c)).mul(bend);
  const q=cameraProjectionMatrix.mul(vec4(delta,0));
  const margin=screenUV.min(screenUV.oneMinus());
  const valid=smoothstep(.001,.084,margin.x.min(margin.y));
  const uv=screenUV.add(q.xy.mul(vec2(.5,-.5)).mul(valid)).clamp(.001,.999);
  const distance=ratio.mul(Math.min(size.x,size.z)*1.509).div(inside);
  const fresnel=c.oneMinus().pow(5).mul(.94).add(.042);
  const attenuation=vec3(.745,.318,.104).pow(distance.div(.009));
  // The guard wires in front of the chimney do not have a refracted
  // image. A flame or burner inside only sees the front wall.
  const {Fn,viewportDepthTexture,linearDepth,cameraFar,cameraNear}=T.TSL;
  material.backdropNode=Fn((_,builder)=>{
    const target=builder.renderer.getRenderTarget();
    let sample=uv;
    if(target?.depthTexture && !target.samples){
      const depth=viewportDepthTexture();
      const gap=q=>linearDepth(depth.sample(q)).sub(linearDepth()).mul(cameraFar.sub(cameraNear));
      const sizeZ=Math.min(size.x,size.z);
      const far=smoothstep(sizeZ*.93,sizeZ*2,gap(screenUV));
      const projected=mix(screenUV,uv,far);
      sample=gap(projected).greaterThan(sizeZ*1.14).select(projected,screenUV);
    }
    return viewportTexture(sample).rgb.mul(attenuation).mul(fresnel.oneMinus());
  })();
  material.backdropAlphaNode=mix(.945,.656,fresnel);
  material.transparent=true;
  material.normalNode=n;
  material.ior=1.509;
  material.clearcoat=.48;
  material.clearcoatRoughness=.079;
  material.roughness=.047;
  material.envMapIntensity=1.53;
}

// A painted alloy can share the same calibrated finish as its glass.
// Keep the author's base colour. Use photographed pits as loss of paint,
// down to a rough brown substrate, rather than a second tint over the model.
function weatheredMetal(T,m,slot){
  const scan=scanned(T,'patina');
  const {materialColor,uv,texture,mix,smoothstep,vec2,vec3,normalMap}=T.TSL;
  const p=uv().add(vec2(slot*.327,slot*.419));
  const coat=texture(scan.map,p).rgb;
  const bare=smoothstep(.002,.062,coat.r.sub(coat.g.mul(.589)));
  const roughness=texture(scan.roughnessMap,p).g;
  const wear=coat.g.mul(13.1).add(.15).min(1.52);
  m.colorNode=mix(materialColor.rgb.mul(wear),vec3(.32,.128,.04).mul(wear),bare);
  m.metalnessNode=bare.oneMinus().mul(m.metalness);
  m.roughnessNode=mix(roughness.mul(.74).add(m.roughness*.19),.78,bare);
  m.normalNode=normalMap(texture(scan.normalMap,p),vec2(.89));
}

export function buildAssembly(params, T) {
  const result = inspectAssembly(params);
  if (!result.ok) throw new Error(result.code);
  const group = new T.Group();
  const { pack, size } = params;
  const lantern=pack.materials.some(m=>m.finish==='wick');
  let current = 2;
  for (const { slot, geometry } of bakeLevel(T, pack, current)) {
    const m = pack.materials[slot];
    const painted=lantern && !m.finish && m.metalness>=.55 && T.TSL?.normalMap;
    const Finish=((painted||m.finish==='wick') && T.MeshPhysicalNodeMaterial)||T.MeshPhysicalMaterial;
    const material = new Finish({
      ...finishMap(T,m.finish),
      color: m.color, roughness: m.roughness ?? 0.65, metalness: m.metalness ?? 0,
      emissive: m.color, emissiveIntensity: m.emit ?? 0, clearcoat: m.clearcoat ?? 0,
    });
    if(painted)weatheredMetal(T,material,slot);
    if(m.finish==='wick' && m.emit>0){
      material.userData.wickIntensity=m.emit;
      if(pack.parts.filter(p=>p.slot===slot).reduce((n,p)=>n+p.copies.length,0)===1)
        lightMantle(T,material,geometry);
    }
    if(m.finish==='wick' && m.emit>0 && !group.userData.lights){
      geometry.computeBoundingBox();
      const c=geometry.boundingBox.getCenter(new T.Vector3());
      group.userData.lights=[{x:c.x,y:c.y,z:c.z,color:m.color,intensity:m.emit*.41,dayGain:.06,distance:2.3}];
    }
    const obj = new T.Mesh(geometry, material);
    obj.castShadow = obj.receiveShadow = true;
    group.add(obj);
  }
  const anchor = new T.Vector3();
  group.userData.proxy = new T.Box3(new T.Vector3(-size[0]/2,0,-size[2]/2), new T.Vector3(size[0]/2,size[1],size[2]/2));
  group.userData.detail = { level: current, ...result };
  group.userData.updateDetail = (camera) => {
    group.getWorldPosition(anchor);
    const distance = camera.position.distanceTo(anchor) / Math.max(1, Math.max(...size) / 3);
    const next = distance < (current === 0 ? 21 : 17) ? 0
      : distance < (current === 2 ? 48 : 57) ? 1 : 2;
    if (current === next) return false;
    const generated = bakeLevel(T, pack, next);
    for (let i = 0; i < generated.length; i++) {
      const mesh = group.children[i];
      mesh.geometry.dispose();
      mesh.geometry = generated[i].geometry;
    }
    current = group.userData.detail.level = next;
    return true;
  };
  return group;
}
