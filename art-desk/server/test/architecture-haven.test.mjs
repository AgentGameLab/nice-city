import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as T from '../../vendor/three/build/three.core.js';
import { buildArchitecture } from '../../src/haven/architecture.js';

import { HAVEN_CAPABILITIES } from '../../tools/wishdesk-contract.mjs';
const caps=Object.fromEntries(['lodge','house','spire'].map(k=>{
  const {size,triangles}=HAVEN_CAPABILITIES.components[k];
  return [k,[size[0]/2,size[1],triangles]];
}));
function build(kind,seed=4931,tint='#d2ac83') {
  const g=buildArchitecture(T,{kind,seed,tint},(name,options)=>{
    assert.equal(options.vertexColors,true);
    return new T.MeshStandardMaterial(options);
  });
  g.updateMatrixWorld();
  return g;
}
function digest(group) {
  const hash=createHash('sha256');
  for(const {geometry} of group.children) {
    for(const a of Object.values(geometry.attributes)) hash.update(a.array);
    hash.update(geometry.index.array);
  }
  return hash.digest('hex');
}
for(const [kind,[extent,height,budget]] of Object.entries(caps)) {
  test(kind+' has bounded metric geometry, unit normals and stable seeding',t=>{
    let max=0,draws=0;
    for(const seed of [0,1,9,102,-743,1489,91745,819152,23182753,2147483647,33,821,228,230,2122,2123]) {
      const g=build(kind,seed);
      const bounds=new T.Box3().setFromObject(g,true);
      const {min,max:upper}=bounds;
      assert.ok(Math.abs(min.y)<1e-5 && upper.y<=height,kind+' height '+upper.y);
      for(const axis of ['x','z']) assert.ok(min[axis]>=-extent && upper[axis]<=extent,
        kind+' '+seed+' '+axis+' '+min[axis]+'..'+upper[axis]);
      let triangles=0;
      for(const mesh of g.children) {
        const {attributes,index}=mesh.geometry;
        assert.equal(mesh.material.vertexColors,true);
        for(const a of Object.values(attributes)) {
          assert.equal(a.count,attributes.position.count);
          assert.ok(a.array.every(Number.isFinite));
        }
        assert.ok(index.array.every(i=>i<attributes.position.count));
        const n=attributes.normal.array;
        for(let i=0;i<n.length;i+=3) {
          const norm=n[i]**2+n[i+1]**2+n[i+2]**2;
          if(Math.abs(norm-1)>1e-4) assert.fail(mesh.name+' normal at vertex '+i/3+' = '+norm);
        }
        triangles+=index.count/3;
      }
      draws=Math.max(draws,g.children.length);
      max=Math.max(triangles,max);
    }
    t.diagnostic('sample peak '+max+' triangles and '+draws+' geometry batches');
    assert.ok(max<=budget);
    assert.ok(draws<20);
    assert.equal(digest(build(kind)),digest(build(kind)));
    if(kind==='house') assert.notEqual(digest(build(kind,2)),digest(build(kind,3)));
    assert.notEqual(digest(build(kind)),digest(build(kind,4931,'#8e5545')));
  });
}

test('street shops flank the gabled workshop with different roof silhouettes',()=>{
  const profile=seed=>{
    const g=build('house',seed);
    const roof=g.getObjectByName('house-roof');
    const y=roof.geometry.boundingBox.max.y;
    const crown=[];
    const p=roof.geometry.attributes.position;
    for(let i=0;i<p.count;i++) if(p.getY(i)>y-.3) crown.push(new T.Vector3().fromBufferAttribute(p,i));
    const size=new T.Box3().setFromPoints(crown).getSize(new T.Vector3());
    return {width:size.x,depth:size.z,height:y};
  };
  const market=profile(33),lookout=profile(821),warehouse=profile(228),inn=profile(230);
  // The market's two dormers project past the main ridge on the street side.
  assert.ok(market.width>5 && market.depth>2 && market.height<8);
  assert.ok(lookout.width<1 && lookout.depth<1);
  assert.ok(warehouse.depth>warehouse.width*2);
  assert.ok(inn.width>inn.depth*2 && inn.height>market.height+1.5);
});

test('brackets are bedded into both entrance piers below the arms',()=>{
  const lodge=build('lodge');
  const brass=lodge.getObjectByName('lodge-brass');
  brass.material.side=T.DoubleSide;
  for(const x of [-1.83,1.83]){
    const ray=new T.Raycaster(new T.Vector3(x,3.18,3.69),new T.Vector3(0,0,1),0,.2);
    const hits=ray.intersectObject(brass);
    assert.ok(hits.length>=2 && hits[0].point.z<3.82 && hits.at(-1).point.z>3.84);
  }
});

test('front opening, view to the water and floor agree with the collision envelope',()=>{
  const g=build('lodge');
  function cast(p,d,limit) {
    return new T.Raycaster(new T.Vector3(...p),new T.Vector3(...d),0,limit).intersectObjects(g.children);
  }
  for(const x of [-1.19,0,1.19]) {
    for(const y of [.12,1.68,3.011]) {
      assert.equal(cast([x,y,5.3],[0,0,-1],7.3).length,0,'front to back '+x+' '+y);
      assert.equal(cast([x,y,-2],[0,0,1],7.3).length,0,'back to front '+x+' '+y);
    }
  }
  for(const x of [-.68,0,.68]) assert.equal(cast([x,1.65,3.12],[0,0,-1],9).length,0);
  for(const z of [3.74,-1.46,-2.23]) {
    const hit=cast([0,1.64,z],[0,-1,0],2)[0];
    assert.ok(Math.abs(hit.point.y-.05)<.0001);
  }
  for(const b of g.userData.colliders) {
    assert.ok(b.minX<b.maxX && b.minZ<b.maxZ);
    assert.ok(b.minX>=1.19 || b.maxX<=-1.19 || b.maxZ<=-2 || b.minZ>=5);
    const x=Math.max(b.minX,Math.min(0,b.maxX));
    const z=Math.max(b.minZ,Math.min(-2.3,b.maxZ));
    assert.ok(Math.hypot(x,z+2.3)>.78);
  }
  assert.equal(g.userData.lights.length,4);
  const sockets=g.userData.lights;
  assert.equal(sockets.filter(s=>s.y<1).length,1);
  for(const {x,y,z} of sockets) {
    // The low fireplace socket must intersect the moving emitter inside
    // the firebox. The three elevated fixtures must intersect lamp glass.
    const emitter=y<1?'lodge-ember':'lodge-lit';
    assert.ok(cast([x,y,z+.35],[0,0,-1],.7).some(i=>i.object.name===emitter));
  }
});

test('glass and hand-finished ware survive retirement of a neighbouring plot',()=>{
  const a=build('lodge'),b=build('house',821);
  for(const slot of ['pottery','brass','glass','glaze']) {
    const property=slot==='glass'?'normalMap':'roughnessMap';
    const own=a.getObjectByName('lodge-'+slot).material;
    const neighbour=b.getObjectByName('house-'+slot).material;
    assert.ok(own[property]?.isDataTexture);
    assert.notEqual(own[property],neighbour[property]);
    assert.deepEqual(own[property].image.data,neighbour[property].image.data);
    let released=0;
    own[property].addEventListener('dispose',()=>released++);
    neighbour[property].addEventListener('dispose',()=>assert.fail('retired live neighbour'));
    own.dispose();
    assert.equal(released,1);
  }
});

test('workshop hearth occupies its own footprint and replays at fixed time',()=>{
  const g=build('lodge');
  const {react,lights,colliders}=g.userData;
  const fire=lights.find(l=>l.y<1);
  assert.ok(fire && colliders.some(({minX,maxX,minZ,maxZ})=>
    minX<=fire.x && maxX>=fire.x && minZ<=fire.z && maxZ>=fire.z));
  const lit=g.getObjectByName('lodge-lit').geometry.attributes.position;
  const read=t=>{
    react(null,null,t);
    return lit.array.slice();
  };
  const a=read(1.5),b=read(2.75);
  assert.notDeepEqual(a,b);
  assert.deepEqual(a,read(1.5));
  for(let i=0;i<a.length;i+=3) if(a[i+1]!==b[i+1]) {
    assert.ok(a[i+1]<1.55 && Math.abs(a[i])>1.5);
    assert.ok(Math.abs(a[i+1]-b[i+1])<.21);
  }
});

test('a ray enters the hollow chart roll and crosses a single sheet at the crown',()=>{
  const paper=build('lodge').getObjectByName('lodge-pottery');
  const yaw=-.097;
  const center=new T.Vector3(-2.21+.047-.509*Math.sin(yaw),1.03482,.144-.509*Math.cos(yaw));
  const axis=new T.Vector3(Math.cos(yaw),0,-Math.sin(yaw));
  const core=new T.Raycaster(center.clone().addScaledVector(axis,-.385),axis,0,.77);
  assert.equal(core.intersectObject(paper).length,0);
  const ray=new T.Raycaster(center.clone().addScaledVector(axis,.137),new T.Vector3(0,1,0),0,.06);
  paper.material.side=T.DoubleSide;
  const hits=ray.intersectObject(paper);
  assert.ok(hits.length>=2);
  const thickness=hits.at(-1).distance-hits.at(-2).distance;
  assert.ok(thickness>.0004 && thickness<.001);
});

test('WebGPU embers use a soft edge and return to their prior state on seek', async()=>{
  const GPU=await import('../../vendor/three/build/three.webgpu.js');
  const g=buildArchitecture(GPU,{kind:'lodge',seed:4931},(_,options)=>new GPU.MeshStandardMaterial(options));
  const ember=g.getObjectByName('lodge-ember');
  assert.ok(ember.material.opacityNode.isNode);
  assert.equal(ember.material.depthWrite,false);
  assert.equal(ember.material.blending,GPU.CustomBlending);
  assert.equal(ember.material.blendSrc,GPU.OneFactor);
  assert.equal(ember.material.blendDst,GPU.OneMinusSrcAlphaFactor);
  assert.equal(ember.material.blendSrcAlpha,GPU.ZeroFactor);
  assert.equal(ember.material.blendDstAlpha,GPU.OneFactor);
  const read=t=>{
    g.userData.react(null,null,t);
    return ember.geometry.attributes.position.array.slice();
  };
  const pose=read(.3);
  assert.notDeepEqual(read(6.1),pose);
  assert.deepEqual(read(.3),pose);
});

test('retiring a workshop material releases its generated textile',()=>{
  const wool=build('lodge').getObjectByName('lodge-wool').material;
  let releases=0;
  wool.map.addEventListener('dispose',()=>releases++);
  wool.dispose();
  assert.equal(releases,1);
});
