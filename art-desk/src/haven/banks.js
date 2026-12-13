import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from 'three';
import { createSurface } from './surfaces.js';
import { mulberry32 } from '../objects/generators-core.js';
import { quaySide } from './harbor.js';
import { rockNoise } from './ranges.js';
import { bankCells } from './water-survey.js';
import { buildBotany, foliageMaterial } from './botany.js';

function batch(root,material,blades=false) {
  const position=[],color=[],uv=[],indices=[],flex=[],normals=[];
  return {
    point(x,y,z,c,u,v,f){
      position.push(x,y,z);
      color.push(...c);
      if(blades){flex.push(f);normals.push(.19,.97,.15)}
      else uv.push(u,v);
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
      else {attr('uv',uv,2);g.computeVertexNormals()}
      const m=new T.Mesh(g,material);
      m.receiveShadow=true;
      m.userData.noCastShadow=true;
      root.add(m);
    },
  };
}

const key=(x,z)=>x+','+z;
export function makeBanks(scene,tier,commons){
  const root=new T.Group(),surface=createSurface(T),noise=rockNoise(1509);
  root.name='banks@1';
  scene.add(root);
  let grid=new Set(),cache;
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
    const turf=batch(root,mat('ground')),edge=batch(root,mat('rock'));
    const shoots=batch(root,foliageMaterial(T).blades,true);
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
        const a=.45+patch*.82+dirt*.32;
        const c=[a*(.32+path*1.12+patch*.12),a*(.94+.25*path),a*(.34+.41*path)];
        const k=turf.point(x,y,z,c,x+.145*z+.48*patch,z-.145*x+.39*patch);
        if(i&&j)turf.quad(k-n-2,k-n-1,k,k-1);
      }
      // Feather the cliffs towards the sea. A continuous wet band follows
      // the chart datum, not the instantaneous position of the camera.
      for(const [dx,dz] of [[-1,0],[1,0],[0,-1],[0,1]]){
        if(grid.has(key(gx+dx,gz+dz)))continue;
        const steps=low?16:36;
        for(let j=0;j<=steps;j++){
          const u=16*(j/steps-.5),x=16*gx+8+8*dx-u*dz,z=16*gz+8+8*dz+u*dx;
          const f=noise(x*.43,z*.47),v=noise(x*.13,z*.16);
          const spread=(.17+f*.51+v*.44)*Math.sin(Math.PI*j/steps);
          let i=0;
          for(const [alt,r,w] of [[y,0,.76],[3.7-f*.67,.49,.81],[2.24-v*.55,.78,.53],[1.35-f*.48,1.12,.36],[-1.65,1.47,.19]]){
            const b=w*(.68+f*.51+random()*.28);
            const k=edge.point(x+dx*r*spread,alt,z+dz*r*spread,[b*.9,b,b*.91],u,alt+v);
            if(i++ && j)edge.quad(k-6,k-5,k,k-1);
          }
        }
      }
      // Published ground-level structures can have a thin or open floor.
      // Clear their grass with the shrubs while preserving the walkable soil.
      if(used.has(key(gx,gz)))continue;
      // Short meadow grasses below ankle height, in seeded drifts.
      for(let i=0;i<(low?178:630);i++){
        const x=(gx+random())*16,z=(gz+random())*16;
        const d=noise(x*.32,z*.32);
        if(road(x,z)<1.48||random()>.19+d)continue;
        const f=.34+.44*random(),a=.05+.16*d;
        for(let j=0;j<4;j++){
          const h=a*(.5+1.18*random()),u=x+random()*.25,v=z+random()*.25;
          const k=shoots.point(u-.019,y-.015,v,[.04,.055,.01],0,0,0);
          shoots.point(u+.019,y-.015,v+.02,[.055,.06,.018],0,0,0);
          shoots.point(u+.17*random()-.055,y+h,v+random()*.11,[f*.51,f*.62,f*.19],0,0,h*.28);
          shoots.tri(k,k+1,k+2);
        }
      }
    }
    turf.finish();edge.finish();shoots.finish();
    // Break the geometric rim with small wind-swept pockets. A first publication
    // in that lot clears its pockets without removing the continuous ground.
    const border=[],windbreak=[];
    for(const {gx,gz} of cells){
      if(used.has(key(gx,gz)))continue;
      const rng=mulberry32(1471+gx*1367-gz*349);
      const x=gx*16,z=gz*16;
      const portal=gx<-1 && Math.abs(gz)===1;
      if(portal||(!low&&rng()<.26)){
        const sign=Math.sign(gz),r=portal?(gz>0?1.32:14.68):3;
        border.push([x+3+rng()*8,z+r,.81+rng()*.38,sign*rng()*.16]);
        if(portal&&!low){
          border.push([x+13.1,z+r+sign*.15,.78+rng()*.21,-sign*rng()*.32]);
          border.push([x+2.62,z+r+sign*.46,.71+rng()*.32,sign*rng()*.41]);
        }
      }
      if(!low && (gx===-4 && Math.abs(gz)===1 || gx===-3&&gz===1 || gx===-1&&gz===4 || gx===-2&&gz===-4 || gx===2&&gz===-3)){
        windbreak.push([x+5.25,z+5.11,.51+rng()*.36,rng()*4]);
      }
    }
    function grow(kind,placements){
      if(!placements.length)return;
      const shrub=buildBotany(T,{kind,seed:14871,tint:'#8d9f67'},surface);
      const obj=new T.Object3D();
      for(const m of shrub.children){
        // A node material can replace the instancing transform when computing
        // wind. Bake each static placement before bending its tips, otherwise
        // rocks appear on the bank while the flowers collect at world zero.
        const pieces=placements.map(([x,z,k,yaw])=>{
          obj.position.set(x,y-.012,z);
          obj.rotation.y=yaw;
          obj.scale.setScalar(k);
          obj.updateMatrix();
          return m.geometry.clone().applyMatrix4(obj.matrix);
        });
        const mesh=new T.Mesh(mergeGeometries(pieces),m.material);
        for(const g of pieces)g.dispose();
        m.geometry.dispose();
        mesh.receiveShadow=true;
        mesh.castShadow=kind==='grove';
        mesh.userData.noCastShadow=!mesh.castShadow;
        root.add(mesh);
      }
    }
    grow('garden',border);
    grow('grove',windbreak);
    return cells;
  }
  return {sync,at:(x,z)=>grid.has(key(Math.floor(x/16),Math.floor(z/16)))?commons.deckM:null,
    dispose(){scene.remove(root);clear()}};
}
