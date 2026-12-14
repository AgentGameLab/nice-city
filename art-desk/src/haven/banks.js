import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from 'three';
import { createSurface } from './surfaces.js';
import { mulberry32 } from '../objects/generators-core.js';
import { quaySide } from './harbor.js';
import { rockNoise } from './ranges.js';
import { bankCells } from './water-survey.js';
import { buildBotany, foliageMaterial, buildHedgerows } from './botany.js';

// Plant in the actual triangles of the eroded shoulder. A tuft is a
// handspan across, regardless of the distance from the turf to the water.
function sewVerge(rim,dx,dz,blades,leaves,rnd,low){
  const n=rim.length-1;
  const sample=(s,d)=>{
    const i=Math.floor(s),u=s-i;
    const a=rim[i],b=rim[i+1];
    const start=d+u<=1?a[0]:b[1];
    const t=d+u<=1?1-d-u:u+d-1;
    return start.map((p,j)=>p*t+b[0][j]*Math.min(u,1-d)+a[1][j]*Math.min(d,1-u));
  };
  for(let i=0;i<(low?15:44);i++){
    const s=(.043+.914*rnd())*n;
    if(rim[Math.floor(s)][2]<.28)continue;
    const beard=rnd()<.32;
    const [x,y,z]=sample(s,beard?.98:.23+.75*rnd());
    const h=.117+.48*rnd()**1.59, dry=rnd()<.26;
    if(beard){
      // Secondary rootlets split off the parent, exposed by a washout.
      // Only the free ends deflect in the wind.
      const fall=.12+rnd()*.61,reach=.084+.39*rnd(),sweep=rnd()-.5;
      const at=t=>{
        const a=reach*t**.64,b=t*sweep+.037*Math.sin(t*9);
        return [x+dx*a-dz*b,y-.011-fall*t*t,z+dz*a+dx*b];
      };
      for(let j=0;j<3;j++){
        const begin=j?.16+rnd()*.51:0;
        const [u,v,w]=at(begin);
        const lateral=j?(j-1.4)*.32:0,drop=.074+.19*rnd();
        const a=j?.006:.015;
        let prev;
        for(let k=0;k<=4;k++){
          const t=k/4;
          const [px,py,pz]=j?[u+(.087*dx-dz*lateral)*t,v-t**1.42*drop,w+(.087*dz+dx*lateral)*t]:at(t);
          const width=a*(1-.88*t),tint=.041+.12*t;
          const front=[tint,tint*.73,tint*.39],back=[tint*.37,tint*.28,tint*.17];
          const g=j?.014*t*t:0;
          const k0=blades.point(px+dz*width,py,pz-dx*width,back,0,0,g,dx,.37,dz);
          blades.point(px+dx*width,py,pz+dz*width,front,0,0,g,dx,.51,dz);
          blades.point(px-dz*width,py,pz+dx*width,back,0,0,g,dx,.37,dz);
          if(k){
            blades.quad(prev,k0,k0+1,prev+1);
            blades.quad(prev+1,k0+1,k0+2,prev+2);
          }
          prev=k0;
        }
      }
      continue;
    }
    const az=rnd()*Math.PI*2;
    for(let j=0;j<(low?3:6);j++){
      const a=az+2.4*j,tall=h*(.56+.65*rnd()),over=.16+.84*rnd();
      const ux=Math.cos(a),uz=Math.sin(a),w=.005+.013*rnd();
      const px=ux*tall*over,pz=uz*tall*over;
      const l=.097+.19*rnd();
      const color=dry?[l*1.3,l,l*.48]:[l*.65,l,l*.23];
      const k=blades.point(x,y-.029,z,[.027,.036,.013],0,0,0,-ux,.36,-uz);
      for(const t of [.36,.73]){
        for(const sign of [-1,1]){
          const b=w*sign*(1.49-t);
          blades.point(x+px*t*t-uz*b,y+t*tall*(1.46-t*over),z+pz*t*t+ux*b,
            color.map(c=>c*(t+.16)),0,0,t*t*h*.106,ux*(over*t*2-1.46)-uz*.3*sign,.41+t*over,uz*(over*t*2-1.46)+ux*.3*sign);
        }
      }
      blades.point(x+px,y+tall*(1.46-over),z+pz,color,0,0,h*.106,ux*(over*2-1.46),1,uz*(over*2-1.46));
      blades.tri(k,k+1,k+2);blades.quad(k+1,k+3,k+4,k+2);blades.tri(k+3,k+5,k+4);
    }
    if(low||dry)continue;
    const u=.25*Math.floor(rnd()*4),v=.75;
    const ax=Math.cos(az)*h*.35,az0=Math.sin(az)*h*.35;
    const base=[.037,.049,.013],green=[.127,.206,.047];
    const k=leaves.point(x-ax,y-.016,z-az0,base,u,v,0,-az0,.23,ax);
    leaves.point(x+ax,y-.016,z+az0,base,u+.25,v,0,az0,.23,-ax);
    leaves.point(x+ax*.81,y+h,z+az0*.81,green,u+.25,v+.25,h*.073,dx,.8,dz);
    leaves.point(x-ax*.81,y+h,z-az0*.81,green,u,v+.25,h*.073,-dx,.83,-dz);
    leaves.quad(k,k+1,k+2,k+3);
  }
}

function batch(root,material,blades=false) {
  const position=[],color=[],uv=[],indices=[],flex=[],normals=[];
  return {
    point(x,y,z,c,u,v,f,nx,ny,nz){
      position.push(x,y,z);
      color.push(...c);
      if(blades){
        flex.push(f);
        if(nx===undefined){
          const angle=x*1.43+z*.89+2.97*Math.sin(z*3.43+x*3.79);
          nx=Math.cos(angle);nz=Math.sin(angle);ny=.89+.47*Math.sin(1.91*x-1.79*z);
        }
        const length=Math.hypot(nx,ny,nz);
        normals.push(nx/length,ny/length,nz/length);
      }
      if(!blades || blades==='sprig')uv.push(u,v);
      return position.length/3-1;
    },
    quad(a,b,c,d){indices.push(a,b,c,a,c,d)},
    tri(a,b,c){indices.push(a,b,c)},
    finish(){
      if(!indices.length)return;
      const g=new T.BufferGeometry();
      const attr=(k,p,n)=>g.setAttribute(k,new T.Float32BufferAttribute(p,n));
      attr('position',position,3);attr('color',color,3);
      g.setIndex(indices);
      if(blades){attr('flex',flex,1);attr('normal',normals,3)}
      else g.computeVertexNormals();
      if(uv.length)attr('uv',uv,2);
      const m=new T.Mesh(g,material);
      m.receiveShadow=true;
      if(!blades&&material.userData.outcrop)m.castShadow=true;
      else m.userData.noCastShadow=true;
      root.add(m);
    },
  };
}

// Six weathered rocks share a single measured surface atlas.
// Only the fixed, locally distributed bank kit is loaded. An authored
// cell may suppress its shoreline, but never supplies a texture URL.
async function loadShoreStone(signal){
  const {loadGltfCached}=await import('../objects/gltf-loader.js');
  const base='art-desk/assets/showcase/haven/rock_moss_set_01';
  const scan=await loadGltfCached(base+'.glb');
  if(signal.aborted)return;
  const shapes=[];
  scan.scene.traverse(o=>{
    if(o.isMesh&&o.geometry.index?.count<=456*3)shapes.push(o.geometry);
  });
  if(shapes.length!==6)throw Error('Incomplete bank kit');
  const loader=new T.TextureLoader(),tiles=[];
  const loaded=await Promise.allSettled(['diff','nor_gl','rough'].map(async(role,i)=>{
    const tile=await loader.loadAsync('/'+base+'_'+role+'_1k.jpg');
    if(!i)tile.colorSpace=T.SRGBColorSpace;
    tile.flipY=false;tile.anisotropy=4;
    tiles[i]=tile;
  }));
  const failure=loaded.find(x=>x.status==='rejected');
  if(signal.aborted||failure){
    tiles.forEach(tile=>tile.dispose());
    if(failure)throw failure.reason;
    return;
  }
  const material=new T.MeshStandardMaterial({map:tiles[0],normalMap:tiles[1],
    roughnessMap:tiles[2],vertexColors:true,roughness:.91,normalScale:new T.Vector2(.91,.91)});
  material.userData.sharedMaterial=true;
  return {material,shapes,dispose(){material.dispose();tiles.forEach(tile=>tile.dispose())}};
}

function bedStone(kit,pieces,verge,dx,dz,y,seed){
  const rnd=mulberry32(seed^0x71ad60);
  // Four scans and fourteen joint blocks cost fewer faces than the
  // thirty-seven procedural blocks they replace at full detail.
  // Expose different faces of a torn bed, including its submerged toe.
  // Deal the scans without replacement within each sixteen-metre reach.
  const pool=kit.shapes.slice();
  const pitch=.91*(rnd()-.5),lean=.6*(rnd()-.5);
  for(let i=0;i<4;i++){
    const u=-5.82+3.88*i+2.31*(rnd()-.5);
    const {x,z,spread,shelf}=verge(u);
    if(spread<.47)continue;
    const g=pool.splice(Math.floor(rnd()*pool.length),1)[0].clone();
    g.rotateZ(pitch+1.47*(rnd()-.5));
    g.rotateX(lean+1.64*(rnd()-.5));
    g.rotateY(Math.atan2(-dz,dx)+Math.PI*2*rnd());
    g.scale(.81+.4*rnd(),.8+.58*rnd(),.81+.4*rnd());
    g.computeBoundingBox();
    const size=g.boundingBox.getSize(new T.Vector3());
    const c=g.boundingBox.getCenter(new T.Vector3());
    const foot=dx?size.x:size.z;
    const reach=Math.min(2.42,spread*.73+.76);
    const span=Math.min(3.29,15.86-2*Math.abs(u));
    const k=Math.min(reach/foot,span/(dx?size.z:size.x),.73+.39*rnd());
    const h=k*(.78+.71*rnd());
    const out=Math.min(foot*k*.5+.002,spread*.316);
    const drift=rnd();
    const wet=drift<.26;
    // Sink the shoulder into its own ledge. On a narrow shelf the toe
    // needs to sit lower than the cap of the adjoining cliff.
    const rise=wet?1.05+1.42*rnd():Math.min(y-.54+size.y*h,
      y+.41*shelf-(.07+.37*rnd())*size.y*h-1.67*(1-drift)**2);
    g.translate(-c.x,-g.boundingBox.max.y,-c.z);
    g.scale(k,h,k);
    const reachD=wet?spread*.76:out;
    g.translate(x+dx*reachD,rise,z+dz*reachD);
    const pos=g.attributes.position;
    const color=new T.Float32BufferAttribute(new Float32Array(pos.count*3),3);
    const hue=.78+.43*rnd();
    for(let j=0;j<pos.count;j++){
      const v=T.MathUtils.smoothstep(pos.getY(j),rise-size.y*h,rise);
      const d=hue*(.263+.91*v);
      color.setXYZ(j,d*.93,d,d*.92);
    }
    g.setAttribute('color',color);
    pieces.push(g);
  }
}

const key=(x,z)=>x+','+z;
export function makeBanks(scene,tier,commons){
  const root=new T.Group(),surface=createSurface(T),noise=rockNoise(1509);
  root.name='banks@1';
  scene.add(root);
  let grid=new Set(),cache,kit;
  async function settle(runtime,signal){
    if(tier!=='high')return;
    const stone=await loadShoreStone(signal);
    if(!stone)return;
    if(signal.aborted){stone.dispose();return}
    kit=stone;cache=null;
    sync(runtime);
  }
  function clear(){
    for(const child of root.children){
      child.geometry.dispose();
      if(!child.material.userData.sharedMaterial)child.material.dispose();
    }
    root.clear();
  }
  function sync(runtime){
    const cells=bankCells(commons,runtime);
    const walls=[];
    for(const n of runtime.nodes.values()){
      if(n.content?.userData.haven!=='quay'||!n.group.visible)continue;
      n.content.updateWorldMatrix(true,false);
      walls.push([n.content.matrixWorld.clone(),quaySide(n.json.params.haven.seed)]);
    }
    const used=new Set();
    for(const n of runtime.nodes.values()){
      const p=n.json.transform?.p;
      if(p && n.json.meta?.parcelId)used.add(key(Math.floor(p[0]/16),Math.floor(p[2]/16)));
    }
    const signature=JSON.stringify([cells,walls,[...used]]);
    if(signature===cache)return cells;
    cache=signature;
    clear();
    grid=new Set(cells.map(({gx,gz})=>key(gx,gz)));
    // Submerged foundations follow the actual oriented, scaled quay footprint
    // and its two insets, including at the lowest equilibrium of the tide.
    const mat=name=>surface(name,{vertexColors:true,side:T.DoubleSide});
    const foot=batch(root,mat('stone'));
    for(const [matrix,side] of walls){
      const s=side || 1,e=side?5.57:7.87;
      const outline=[[-7.87,-7.87],[7.87,-7.87],[7.87,e],...(side?
        [[3.35,e],[3.35,7.87],[-3.35,7.87],[-3.35,e]]:[]),[-7.87,e]];
      for(const [i,[x,z]] of outline.entries()){
        const [a,b]=outline[(i+1)%outline.length];
        const v=(x,y,z,u,g)=>foot.point(...new T.Vector3(x,y,z*s).applyMatrix4(matrix).toArray(),[g*.81,g,g*.89],u,y);
        const w=Math.hypot(x-a,z-b);
        foot.quad(v(x,.3,z,0,.32),v(x,-2,z,0,.09),v(a,-2,b,w,.09),v(a,.3,b,w,.32));
      }
    }
    foot.finish();
    if(!grid.size)return cells;
    const pieces=[];
    const rock=mat('rock');
    rock.userData.outcrop=tier==='high';
    const turf=batch(root,mat('ground')),edge=batch(root,rock);
    const shoots=batch(root,foliageMaterial(T).blades,true);
    const creepers=batch(root,foliageMaterial(T).material,'sprig');
    const y=commons.deckM;
    const low=tier==='low',n=low?12:28;
    const road=(x,z)=>Math.min(Math.abs(x+27+2.4*Math.sin(z*.19)),Math.abs(z+39+3*Math.sin(x*.13)),
      Math.abs(z-43+2*Math.cos(x*.19)),x<-28?Math.abs(z-9-2*Math.cos(x*.28)):90);
    for(const {gx,gz} of cells){
      const random=mulberry32(292223^(gx*4919)^(gz*4273));
      for(let i=0;i<=n;i++)for(let j=0;j<=n;j++){
        const x=16*(gx+i/n),z=16*(gz+j/n);
        const patch=noise(x*.16,z*.16),dirt=noise(x*.57,z*.57);
        const path=1-T.MathUtils.smoothstep(road(x,z)+dirt*.6,.78,1.93);
        const wet=noise(x*.064,z*.079);
        // Damp hollows, straw at the shoulder and bare patches on the path.
        const ruts=noise(.46*x-.19*z,.33*z+.22*x);
        const straw=(1-path)*T.MathUtils.smoothstep(dirt+.34*patch,.81,1.17);
        const a=(.36+patch*.72+dirt*.36)*(.84+.36*ruts);
        const c=[a*(.31+path*1.07+patch*.16+wet*.19+.41*straw),a*(.88+.22*path+.14*wet),a*(.29+.39*path+.14*straw)];
        const k=turf.point(x,y,z,c,x+.145*z+.48*patch,z-.145*x+.39*patch);
        if(i&&j)turf.quad(k-n-2,k-n-1,k,k-1);
      }
      // Keep the surveyed deck level. Along unoccupied shores, the bank
      // slopes seaward through sod, exposed roots, rock and the wet band.
      const vacant=!used.has(key(gx,gz));
      for(const [dx,dz] of [[-1,0],[1,0],[0,-1],[0,1]]){
        if(grid.has(key(gx+dx,gz+dz)))continue;
        const open=vacant&&!used.has(key(gx+dx,gz+dz));
        const steps=low?22:62;
        const centreX=16*gx+8+8*dx,centreZ=16*gz+8+8*dz;
        const verge=u=>{
          const x=centreX-u*dz,z=centreZ+u*dx;
          const f=noise(x*.42,z*.47),v=noise(x*.16,z*.138);
          // Recessed joints and projecting noses follow several metres
          // of one rock seam. Preserve the full commons and keep a clear
          // channel between opposite shores even at the lowest water.
          const fold=noise(.124*x-1.13,.146*z+3.1);
          const shelf=T.MathUtils.smoothstep(fold+.41*f,.42,1.14);
          const head=.11+f*.48+v*.28+noise(x*1.31,z*1.17)*.21+1.62*shelf;
          const spread=(open?head:0)*T.MathUtils.smoothstep(8-Math.abs(u),0,.95);
          return {x,z,f,v,spread,shelf};
        };
        const rim=[];
        let walk=0,prev=0;
        for(let j=0;j<=steps;j++){
          const u=16*(j/steps-.5),{x,z,f,v,spread,shelf}=verge(u);
          walk+=Math.hypot(16/steps,.64*(spread-prev))*(.77+.36*v);
          prev=spread;
          const salt=noise(x*1.41,z*1.23);
          const pocket=noise(.317*x-.171*z,.226*z+.43*x);
          const runoff=.14+.51*shelf-.47*f-.24*salt+.58*(pocket-.5);
          const seat=3.08-f*.56+.55*(pocket-.5);
          const shoulder=open ? T.MathUtils.smoothstep(8-Math.abs(u),0,2.4) : 0;
          const crown=Math.max(seat+.19,y-.14+runoff*shoulder);
          const lip=[[x,y,z],null,spread];
          rim.push(lip);
          // Unroll uphill from the shoulder. Share the correction between
          // the slope and wall to keep the texture continuous around the lip.
          const slope=.89+.19*pocket, slide=.39*v+.32*Math.sin(u*.6+f*1.8);
          const high=noise(.39*x+.25*crown,.4*z-.17*crown);
          const ledge=(.36+.21*shelf)*spread*(.83+.27*high);
          const correction=crown-y+Math.hypot(crown-y,ledge);
          let i=0;
          for(const [alt,r,w,green] of [[y,0,.72,.89],[crown,.36+.21*shelf,.94,.72],
            [seat,.53+pocket*.28,.83,.39],[2.14-v*.47,.68+.23*salt-.14*f,.59,.2],[1.26-f*.41,.97,.36,.12],[-1.65,1.05,.19,0]]){
            const b=w*(.66+f*.51+random()*.24);
            const seam=i===1?high:noise(.39*x+.25*alt,.4*z-.17*alt);
            const out=r*spread*(.83+.27*seam);
            const rise=(i===0?correction:alt-y-.22*Math.max(0,out-ledge))-.43*correction;
            if(i===1)lip[1]=[x+dx*out,alt,z+dz*out];
            const k=edge.point(x+dx*out,alt,z+dz*out,
              [b*(.94-.34*green),b*(1+.13*green),b*(.97-.53*green)],walk*1.34+centreX*.21+centreZ*.31-.136*rise+.22*seam,
              y+1.49*rise*slope+slide);
            if(i++ && j)edge.quad(k-7,k-6,k,k-1);
          }
        }
        if(!open)continue;
        sewVerge(rim,dx,dz,shoots,creepers,mulberry32(gx*71723^gz*29267^dx*417^dz*1697),low);
        // Angular blocks with worn shoulders and dark, submerged feet.
        // A belt of smaller fragments breaks up the larger escarpments.
        const r=mulberry32((gx*38191+gz*3671)^((dx+dz*3)*9871));
        if(kit)bedStone(kit,pieces,verge,dx,dz,y,gx*193+gz*1871+dx*86473+dz*1877);
        for(let j=0;j<(low?16:kit?14:37);j++){
          const u=(r()-.5)*15.8,{x,z,f,v,spread,shelf}=verge(u);
          const toe=j%4===0;
          const size=(.21+.95*r())*(.51+.71*f+.31*shelf);
          const top=toe?1.04+r()*1.2:y+(.12+.68*r())*(.31+v*.61+shelf*.45)-r()**1.74*2.29;
          const centre=spread*(toe?.94+.14*r():.13+r()*.57);
          const wide=Math.min(7.99-Math.abs(u),size*.92);
          const thick=.22+.49*size;
          const count=low?7:12,phase=r()*Math.PI;
          const slate=.57+.58*r(),wind=.48*r()-.24;
          const lean=.51*Math.sin(x*.38-z*.27+3.4*f);
          const px=x+dx*centre,pz=z+dz*centre;
          const u0=px*1.56+.72*pz+2.27*Math.sin(phase*5.41),v0=pz*1.31+top*1.37+1.76*Math.cos(phase);
          // Lay the crust flat across the crown. Above the shoulder an
          // independent ring shares positions with the vertical joint faces.
          const band=Math.sin(2.87*phase+u*.63);
          const cap=edge.point(px,top,pz,[.43,.55,.31],u0,v0);
          const crown=[];
          let distance=0,previous;
          for(let h=0;h<=count;h++){
            const a=phase+2*Math.PI*(h%count)/count;
            const face=Math.sin(a)*thick*(.86+.13*Math.cos(3*a+band)+.11*Math.sin(7*a+u));
            const run=Math.cos(a)*wide*(.92+.08*Math.sin(4*a-phase));
            if(previous)distance+=Math.hypot(face-previous[0],run-previous[1]);
            previous=[face,run];
            let i=0;
            for(const [yy,s,k] of [[-.93,.94,.21],[top*.4,1.04,.48],[top-.39+.072*band,.82+.16*band,.83],[top-.073,.43-.2*band,.98]]){
              const shear=lean*(1-yy/top);
              const reach=centre+face*s+shear+.203*band*Math.sin(yy*2.83+phase+run);
              const bx=x+dx*reach-dz*run*s,bz=z+dz*reach+dx*run*s;
              const tint=slate*k*(.78+.32*noise(bx*2,bz*2));
              const moss=i>=3?.32+.48*v:.17*f;
              const height=yy+wind*run+face*.17+.063*Math.sin(a*3+phase)+.13*Math.sin(face*4.1+run*2.7+yy*.67);
              const id=edge.point(bx,height,bz,[tint*(.96-.43*moss),tint*(.94+.13*moss),tint*(.92-.56*moss)],
                u0+distance*1.46,v0+(height-top)*1.52+(1-s)*size);
              if(i===3)crown.push([bx,height,bz,[tint*.61,tint*1.01,tint*.47],
                u0+(bx-px)*1.46,v0+(bz-pz)*1.46]);
              if(h&&i)edge.quad(id-5,id-4,id,id-1);
              i++;
            }
          }
          const rim=crown.slice(0,-1).map(p=>edge.point(...p));
          for(let h=0;h<count;h++)edge.tri(cap,rim[h],rim[(h+1)%count]);
        }
        // Clumps taper out on paths and reach slightly over the water.
        // Root them on the level deck rather than on the changing tide.
        for(let i=0;i<(low?113:219);i++){
          const u=(r()-.5)*15.5,{x,z,f,v}=verge(u);
          const patch=noise(x*.29+97,z*.27+34);
          const d=(.11+2.89*patch**1.29)*r()**1.55;
          const baseX=x-dx*d,baseZ=z-dz*d;
          if(road(baseX,baseZ)<1.27||r()>.28+patch)continue;
          const h=(.167+1.02*patch**1.87)*(.46+1.08*r());
          const wind=.49*noise(x*.34,z*.27);
          if(i%3!==0){
            const a=r()*Math.PI*2;
            const ax=Math.cos(a)*h*.48,az=Math.sin(a)*h*.48;
            const u0=Math.floor(r()*4)*.25,v0=r()<.54?.75:.5;
            const hue=noise(x*.21,z*.24+66);
            const light=.19+.24*r();
            const shade=[.041,.049,.015],color=[light*(.63+.33*hue),light,light*.31];
            const x0=baseX,y0=y-.017,z0=baseZ,x1=x0+dx*h*wind,y1=y+h,z1=z0+dz*h*wind;
            const k=creepers.point(x0-ax,y0,z0-az,shade,u0,v0,0);
            creepers.point(x0+ax,y0,z0+az,shade,u0+.25,v0,0);
            creepers.point(x1+ax,y1,z1+az,color,u0+.25,v0+.25,.082*h);
            creepers.point(x1-ax,y1,z1-az,color,u0,v0+.25,.082*h);
            creepers.quad(k,k+1,k+2,k+3);
          }
          const autumn=r()<.077;
          for(let j=0;j<3;j++){
            const a=r()*Math.PI*2,bx=baseX+.06*Math.cos(a),bz=baseZ+.06*Math.sin(a);
            const L=h*(.52+.67*r()),side=.014+.017*r();
            const light=.11+.26*v+.18*r();
            const ux=side*Math.cos(a),uz=side*Math.sin(a);
            const k=shoots.point(bx-uz,y-.018,bz+ux,[.048,.056,.016],0,0,0);
            shoots.point(bx+uz,y-.018,bz-ux,[.035,.044,.021],0,0,0);
            shoots.point(bx+L*(.066+.41*Math.cos(a)),y+L,bz+.46*L*Math.sin(a),
              [light*(autumn?1.3:.61+f*.18),light*.94,light*(autumn?.44:.23)],0,0,L*.22);
            shoots.tri(k,k+1,k+2);
          }
        }
      }
      // Published ground-level structures can have a thin or open floor.
      // Clear their grass with the shrubs while preserving the walkable soil.
      if(used.has(key(gx,gz)))continue;
      // Short meadow grasses below ankle height, in seeded drifts.
      for(let i=0;i<(low?203:551);i++){
        const x=(gx+random())*16,z=(gz+random())*16;
        const d=noise(x*.32,z*.32);
        if(road(x,z)<1.48||random()>.19+d)continue;
        const f=.34+.44*random(),a=.07+.19*d;
        if(i%3===0){
          const h=(.14+.47*d)*(.61+.88*random());
          const az=random()*Math.PI*2;
          const margin=h*.73;
          const bx=gx*16+T.MathUtils.clamp(x-gx*16,margin,16-margin);
          const bz=gz*16+T.MathUtils.clamp(z-gz*16,margin,16-margin);
          const u=.25*Math.floor(random()*4),v=d>.67?.75:.5;
          const green=noise(x*.43+12,z*.71);
          const blade=[f*(.34+.19*green),f*.72,f*.19];
          const left=Math.cos(az)*h*.37,right=Math.sin(az)*h*.37;
          const k=creepers.point(bx-left,y-.011,bz-right,[.032,.043,.011],u,v,0);
          creepers.point(bx+left,y-.011,bz+right,[.042,.055,.014],u+.25,v,0);
          creepers.point(bx+left+h*.204,y+h,bz+right,blade,u+.25,v+.25,h*.106);
          creepers.point(bx-left+h*.204,y+h,bz-right,blade,u,v+.25,h*.106);
          creepers.quad(k,k+1,k+2,k+3);
          continue;
        }
        for(let j=0;j<4;j++){
          const h=a*(.5+1.18*random()),u=Math.min(gx*16+15.81,x+random()*.25),v=Math.min(gz*16+15.71,z+random()*.25);
          const k=shoots.point(Math.max(gx*16,u-.019),y-.015,v,[.04,.055,.01],0,0,0);
          shoots.point(u+.019,y-.015,v+.02,[.055,.06,.018],0,0,0);
          shoots.point(u+.17*random()-.055,y+h,v+random()*.11,[f*.51,f*.62,f*.19],0,0,h*.28);
          shoots.tri(k,k+1,k+2);
        }
      }
    }
    if(pieces.length){
      const mesh=new T.Mesh(mergeGeometries(pieces),kit.material);
      mesh.name='weathered-outcrops';
      for(const piece of pieces)piece.dispose();
      mesh.receiveShadow=mesh.castShadow=true;
      root.add(mesh);
    }
    turf.finish();edge.finish();shoots.finish();creepers.finish();
    // Break the geometric rim with small wind-swept pockets. A first publication
    // in that lot clears its pockets without removing the continuous ground.
    const border=[];
    for(const {gx,gz} of cells){
      if(used.has(key(gx,gz)))continue;
      const rng=mulberry32(1471+gx*1367-gz*349);
      const x=gx*16,z=gz*16;
      const portal=gx<-1 && Math.abs(gz)===1;
      if((portal&&(!low||gx===-2))||(!low&&rng()<.106)){
        const sign=Math.sign(gz),r=portal?(gz>0?1.52:14.48):3;
        border.push([x+4+rng()*8,z+r+.74*rng(),.57+rng()*.44,(rng()-.46)*.98]);
        if(portal&&!low&&gx===-2){
          border.push([x+12+rng(),z+r+sign*.18,.94+rng()*.19,Math.PI-sign*rng()*.42]);
          border.push([x+2.62,z+r+sign*.46,.68+rng()*.29,sign*rng()*.54]);
        }
      }
    }
    buildHedgerows(T,root,cells.filter(({gx,gz})=>!used.has(key(gx,gz))),y,road,noise,surface,low);
    function grow(placements){
      if(!placements.length)return;
      const variants=[14871,23193,89501].slice(0,low?1:Math.min(3,placements.length)).map(seed=>
        buildBotany(T,{kind:'garden',seed,tint:'#e5daab'},surface));
      const shrub=variants[0];
      const obj=new T.Object3D();
      for(const [part,m] of shrub.children.entries()){
        // A node material can replace the instancing transform when computing
        // wind. Bake each static placement before bending its tips, otherwise
        // rocks appear on the bank while the flowers collect at world zero.
        const pieces=placements.map(([x,z,k,yaw],i)=>{
          // Keep the rotated box (including wind) in this vacant lot so
          // a neighbouring publisher never inherits a branch indoors.
          const margin=3.05*k;
          const inset=t=>{
            const base=Math.floor(t/16)*16;
            return Math.min(base+16-margin,Math.max(base+margin,t));
          };
          obj.position.set(inset(x),y-.012,inset(z));
          obj.rotation.y=yaw;
          obj.scale.setScalar(k);
          obj.updateMatrix();
          return variants[i%variants.length].children[part].geometry.clone().applyMatrix4(obj.matrix);
        });
        const mesh=new T.Mesh(mergeGeometries(pieces),m.material);
        for(const g of pieces)g.dispose();
        for(const variant of variants){
          const original=variant.children[part];
          original.geometry.dispose();
          if(original!==m&&!original.material.userData.sharedMaterial)original.material.dispose();
        }
        mesh.receiveShadow=true;
        mesh.userData.noCastShadow=true;
        root.add(mesh);
      }
    }
    grow(border);
    return cells;
  }
  return {settle,sync,at:(x,z)=>grid.has(key(Math.floor(x/16),Math.floor(z/16)))?commons.deckM:null,
    dispose(){scene.remove(root);clear();kit?.dispose()}};
}
