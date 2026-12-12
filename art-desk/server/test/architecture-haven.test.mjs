import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import * as T from '../../vendor/three/build/three.core.js';
import { buildArchitecture } from '../../src/haven/architecture.js';

const caps={lodge:[5,12,48000],house:[4,12,21000],spire:[3.5,20,26000]};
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
  for(const {x,y,z} of g.userData.lights) {
    assert.ok(cast([x,y,z+.35],[0,0,-1],.7).some(i=>i.object.name==='lodge-lit'));
  }
});

test('retiring a workshop material releases its generated textile',()=>{
  const wool=build('lodge').getObjectByName('lodge-wool').material;
  let releases=0;
  wool.map.addEventListener('dispose',()=>releases++);
  wool.dispose();
  assert.equal(releases,1);
});
