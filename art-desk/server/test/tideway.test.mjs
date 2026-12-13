import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../vendor/three/build/three.core.js';
import { buildTideway, berth, SILL, streetY } from '../../src/haven/tideway-mesh.js';
import { mountPassage } from '../../src/haven/tideway.js';
import { HAVEN_CAPABILITIES, inspectHaven, inspectHavenNode, normalizeReaction } from '../../tools/wishdesk-contract.mjs';

const build=(seed=39)=>buildTideway(T,{kind:'tideway',seed,tint:'#4d7260'},()=>new T.MeshStandardMaterial());
const laneSpec=HAVEN_CAPABILITIES.components.tideway;
const close=(a,b,eps=1e-5)=>assert.ok(Math.abs(a-b)<eps,a+' != '+b);

test('public tideway and tide signals are bounded, only beacons reference a work',()=>{
  const node={kind:'box',transform:{p:[24,0,8]},meta:{workId:'lane',parcelId:'p_1_0'},params:{size:[16,12,16],haven:{kind:'tideway',seed:30,tint:'#abc888'}}};
  assert.equal(inspectHavenNode(node).ok,true);
  node.transform.p[0]-=.01;
  assert.equal(inspectHavenNode(node).code,'HAVEN_BOUNDS');
  const params={size:[4,5,3],haven:{kind:'beacon',sourceWorkId:'tune_1',seed:3,tint:'#ef8052'}};
  assert.equal(inspectHaven(params).ok,true);
  for(const id of ['a/b','',null,{},'x'.repeat(81)]){
    params.haven.sourceWorkId=id;
    assert.equal(inspectHaven(params).ok,false);
  }
  node.params.haven.sourceWorkId='tune_1';
  assert.equal(inspectHaven(node.params).ok,false);
  for(const when of ['tide_low','tide_rising','tide_high','tide_falling'])
    assert.equal(normalizeReaction({type:'reaction',when}).when,when);
  assert.equal(normalizeReaction({type:'reaction',when:'tide_default'}),null);
});

test('both haulage lines start at the moving drum and return at their own landing',()=>{
  const root=build(),{passage}=root.userData;
  const {geometry}=root.getObjectByName('skiff-haulage');
  const p=geometry.attributes.position,indices=geometry.index.array;
  const point=i=>new T.Vector3().fromBufferAttribute(p,i);
  for(const level of [1.45,2.44,3.3,3.8]){
    passage.setLevel(level);
    for(const z of [-berth(level),0,berth(level)]){
      passage.move(z,1.32,false,1.2);
      const drum=new T.Vector3(.55,.5085,0).applyMatrix4(passage.boat.matrix);
      for(const side of [-1,1]){
        const first=side<0?0:p.count/2;
        assert.ok(point(first).distanceTo(drum)<.017);
        const tail=point(first+p.count/2-1);
        assert.ok(Math.abs(tail.z-side*6.246)<.07 && tail.y<3.5 && tail.y>3.3);
      }
      // With a span below 13 m, no single cable facet should cross
      // a whole berth, even when the boat is at the opposite end.
      for(let j=0;j<indices.length;j+=3){
        const a=point(indices[j]);
        assert.ok(a.distanceTo(point(indices[j+1]))<1.5 && a.distanceTo(point(indices[j+2]))<1.5);
      }
    }
  }
});

test('a full parcel crossing fits its reserve, including boat and shutter batches',t=>{
  for(const seed of [0,113,999]){
    const root=build(seed),{passage}=root.userData;
    let triangles=0,draws=0;
    root.traverse(mesh=>{
      if(!mesh.isMesh)return;
      const {index,attributes}=mesh.geometry;
      assert.ok(index.array.every(i=>i<attributes.position.count));
      for(const a of Object.values(attributes))assert.ok(a.array.every(Number.isFinite));
      const n=attributes.normal;
      for(let i=0;i<n.count;i++)close(n.getX(i)**2+n.getY(i)**2+n.getZ(i)**2,1,.0001);
      draws++;triangles+=index.count/3;
    });
    if(seed===0)t.diagnostic(triangles+' triangles, '+draws+' batches including hidden parts');
    assert.ok(triangles<=laneSpec.triangles && draws<=laneSpec.drawCalls);
    for(const level of [1.4001,2.44,3.3,3.9]){
      passage.setLevel(level);
      for(const side of [-1,1]){
        passage.move(side*berth(level),1,false);
        const bounds=new T.Box3().setFromObject(root);
        assert.ok(bounds.min.x>=-8 && bounds.max.x<=8 && bounds.min.z>=-8 && bounds.max.z<=8);
        assert.ok(bounds.min.y>=0 && bounds.max.y<=12);
        const v=new T.Vector3();
        passage.boat.traverse(mesh=>{
          if(!mesh.geometry)return;
          const p=mesh.geometry.attributes.position;
          for(let i=0;i<p.count;i++){
            v.fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);
            if(v.y<streetY(v.z))assert.fail('keel below ramp');
          }
        });
      }
    }
  }
});

test('arcade lamps warm the counters at low tide and stop lighting the closed shutters',()=>{
  const {passage,lights}=build().userData;
  const counters=lights.filter(light=>light.y<3);
  assert.equal(counters.length,2);
  for(const level of [SILL,3.3,SILL]) {
    passage.setLevel(level);
    for(const lamp of counters) {
      assert.equal(lamp.intensity>0,level===SILL);
      assert.ok(lamp.x>3 && Math.abs(Math.abs(lamp.z)-2)<.3);
    }
  }
});

test('both landings show their guide lights and brass eyes above high water from mid-channel',()=>{
  const root=build(),water=3.3,eye=new T.Vector3(0,water+1.09,0);
  const {passage}=root.userData;
  passage.setLevel(water);
  passage.move(0,0,true);
  root.updateMatrixWorld();
  for(const end of [-1,1])for(const side of [-1,1]){
    for(const [y,z,batch] of [[4.45,6.48,'lit'],[3.537,6.246,'brass']]){
      const target=new T.Vector3(side*1.86,y,end*z);
      const ray=new T.Raycaster(eye,target.clone().sub(eye).normalize());
      const hit=ray.intersectObject(root)[0];
      assert.equal(hit?.object.name,'tideway-'+batch);
      assert.ok(hit.point.y>water && hit.point.distanceTo(target)<.18);
    }
  }
});

test('deck ray and collision agree on both slopes and ebb landing',()=>{
  const root=build(),{deck,passage}=root.userData;
  root.updateMatrixWorld();
  const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
  passage.setLevel(SILL-1.9);
  assert.equal(passage.boat.visible,false);
  for(let i=-80;i<=80;i++){
    const z=i/10;
    assert.ok(deck.contains(0,z));
    if(i===-80||i===80){close(deck.at(z),4);continue;}
    ray.ray.origin.set(.36,8,z);
    const hit=ray.intersectObject(root.getObjectByName('tideway-cobble'))[0];
    assert.ok(hit);
    close(hit.point.y,deck.at(z));
  }
  passage.setLevel(SILL+1.9);
  assert.ok(passage.boat.visible);
  assert.ok(!deck.contains(0,0));
  assert.ok(deck.contains(0,7.85));
});

function setup(yaw=0){
  const content=build(),group=new T.Group();
  group.add(content);
  group.position.set(24,0,8);
  group.rotation.y=yaw;
  const node={json:{id:'street'},group,content};
  const runtime={nodes:new Map([['street',node]])};
  const env={cityTime:{tideM:1.9},passageStage:{datum:1.4,lanes:[node],arrival:{x:8,z:26,yaw:Math.PI}}};
  const player={mode:'walk',grounded:true,y:4};
  const localPoint=z=>group.localToWorld(new T.Vector3(0,4,z));
  Object.assign(player,localPoint(9.25));
  const playMode={
    getState:()=>({...player}),
    passageSeat(s){if(s)Object.assign(player,s.position);return true;},
    landOnDeck(p){Object.assign(player,p,{y:4});return true;},
  };
  const f=mountPassage({runtime,env,playMode,camera:new T.PerspectiveCamera()});
  f.tick(0);
  return {f,player,env,runtime,localPoint};
}

test('a rider can pause, land at either bank, ride back and use high ground',()=>{
  for(const yaw of [0,Math.PI/2]){
    const {f,player,localPoint,runtime}=setup(yaw);
    assert.ok(f.status().available && f.board());
    assert.equal(f.board(),false);
    f.tick(1);
    f.dock();
    close(player.z,localPoint(9.25).z);
    close(player.x,localPoint(9.25).x);
    assert.ok(f.board());
    f.tick(4);
    f.pause();
    f.tick(20);
    assert.ok(f.status().paused);
    // Locate the actual top of the centre board independently of its
    // authored height. Test in hull space so roll cannot mask a bad seat.
    const boat=runtime.nodes.get('street').content.userData.passage.boat;
    boat.updateWorldMatrix(true,true);
    const local=boat.worldToLocal(new T.Vector3().copy(player));
    close(local.x,0);close(local.z,0);
    const ray=new T.Raycaster(boat.localToWorld(new T.Vector3(0,1,0)),
      new T.Vector3(0,-1,0).transformDirection(boat.matrixWorld));
    const hit=ray.intersectObject(boat)[0];
    assert.ok(hit);
    close(local.y,boat.worldToLocal(hit.point).y);
    close(boat.getWorldPosition(new T.Vector3()).z,8,.001);
    close(boat.getWorldPosition(new T.Vector3()).x,24,.001);
    close(f.status().progress,.5);
    f.pause();f.tick(4);
    assert.equal(f.status().aboard,false);
    close(player.z,localPoint(-9.25).z);
    close(player.x,localPoint(-9.25).x);
    assert.ok(f.board());
    f.tick(1);
    assert.ok(f.home());
    close(player.x,8);close(player.z,26);
    assert.ok(!f.status().aboard);
    f.dispose();f.tick(1);assert.equal(f.status().present,false);
  }
});

test('rising water, disappearing clock and removed crossing cannot strand a rider',()=>{
  const {f,env,player,runtime}=setup();
  env.cityTime.tideM=-1.9;
  Object.assign(player,{x:24,y:1.4,z:8});
  f.tick(1);
  assert.equal(f.board(),false);
  env.cityTime.tideM=.15;
  f.tick(1);close(player.z,17.25);
  assert.ok(f.board());
  f.tick(1);
  env.cityTime=null;
  f.tick(.1);
  assert.equal(f.status().aboard,false);
  assert.equal(f.board(),false);
  close(player.z,17.25);
  env.cityTime={tideM:.87};
  assert.ok(f.board());
  runtime.nodes.clear();
  f.tick(.1);
  assert.equal(f.status().aboard,false);
  close(player.x,8);
  close(player.z,26);
});
