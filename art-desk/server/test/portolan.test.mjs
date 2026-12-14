import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as T from '../../vendor/three/build/three.webgpu.js';
import {workshopMesh} from '../../src/haven/architecture-mesh.js';
import {furnishWorkshop,finishWorkshop} from '../../src/haven/architecture-interior.js';
import {hearthPower} from '../../src/haven/firebox.js';

function interior() {
  const m=workshopMesh(T,{kind:'lodge',seed:4931},(_,options)=>new T.MeshStandardMaterial(options));
  furnishWorkshop(m);
  const root=m.finish();
  finishWorkshop(T,root);
  return root;
}

test('chart and sounding slip rest on the desk and own their individual ink textures',()=>{
  const first=interior().getObjectByName('lodge-manuscripts');
  const second=interior().getObjectByName('lodge-manuscripts');
  const {position,normal,uv}=first.geometry.attributes;
  let min=Infinity,max=-Infinity;
  for(let i=0;i<position.count;i++) {
    assert.ok(normal.getY(i)>.8);
    assert.ok(uv.getX(i)>=0&&uv.getX(i)<=1&&uv.getY(i)>=0&&uv.getY(i)<=1);
    min=Math.min(min,position.getY(i));max=Math.max(max,position.getY(i));
  }
  assert.ok(min>1.0005&&min<1.002);
  assert.ok(max>1.008&&max<1.017);
  assert.notEqual(first.material.map,second.material.map);
  assert.equal(first.material.map.image.data,second.material.map.image.data);
  let releases=0;
  first.material.map.addEventListener('dispose',()=>releases++);
  second.material.map.addEventListener('dispose',()=>assert.fail('retired a live neighbour'));
  first.material.dispose();
  assert.equal(releases,1);
});

test('each split carries its own grain direction into the glowing fissures',()=>{
  const root=interior();
  const wood=root.getObjectByName('lodge-wood');
  const {position,scorch}=wood.geometry.attributes;
  assert.equal(scorch.count,position.count);
  const samples=new Set();
  for(let i=0;i<scorch.count;i++){
    const heat=scorch.getX(i);
    if(!heat)continue;
    assert.ok(Math.abs(heat)>=1 && Math.abs(heat)<=2);
    assert.ok(position.getX(i)>2.8 && position.getY(i)<.65 && position.getZ(i)>.53);
    if(Math.abs(heat)>1.6)samples.add(Math.sign(heat));
  }
  assert.equal(samples.size,2);
  assert.ok(wood.material.userData.coals.isNode);
  assert.ok(root.getObjectByName('lodge-lit').material.colorNode.isNode);
});

test('the firebox encloses its socket and exposes only one emitting boundary to a camera',()=>{
  const root=interior(),ember=root.getObjectByName('lodge-ember');
  assert.ok(ember.material.colorNode.isNode);
  assert.equal(ember.material.maskNode,T.TSL.frontFacing);
  assert.equal(ember.material.forceSinglePass,true);
  const socket=root.userData.lights.find(p=>p.y<1);
  for(const dir of [new T.Vector3(-1,0,0),new T.Vector3(1,0,0),new T.Vector3(0,0,-1)]) {
    const probe=new T.Raycaster(new T.Vector3(socket.x,socket.y,socket.z),dir,0,.59);
    assert.ok(probe.intersectObject(ember).length>0);
  }
  const probe=new T.Raycaster(new T.Vector3(2,.73,1.081),new T.Vector3(1,0,0),0,2);
  const hits=probe.intersectObject(ember);
  assert.equal(hits.length,2);
  // The integration bounds in the shader must match the gas volume.
  // The brass finials (including their backs) must be in front of it.
  assert.ok(Math.abs(hits[0].point.x-(3.09-.047))<.0001);
  assert.ok(Math.abs(hits[1].point.x-(3.09+.245))<.0001);
  const brass=root.getObjectByName('lodge-brass');
  for(const sign of [-1,1]){
    const ray=new T.Raycaster(new T.Vector3(2,.486,1.135+sign*.336),new T.Vector3(1,0,0),0,2);
    const knob=ray.intersectObject(brass)[0];
    assert.ok(knob && knob.point.x+.084<hits[0].point.x);
  }
  const lightAt=t=>{
    root.userData.react(null,null,t);
    return socket.intensity;
  };
  const first=lightAt(3.8);
  assert.notEqual(lightAt(4.2),first);
  assert.equal(lightAt(3.8),first);
});

test('a candle has a moving luminous mantle enclosing a smaller independent wick',()=>{
  const root=interior();
  const mantle=root.getObjectByName('lodge-ember').geometry.attributes;
  const wick=root.getObjectByName('lodge-lit').geometry.attributes.position;
  const bounds=attr=>{
    const box=new T.Box3();
    for(let i=0;i<attr.count;i++){
      const p=new T.Vector3().fromBufferAttribute(attr,i);
      if(Math.abs(p.x+1.92)<.075 && Math.abs(p.z-.977)<.06 && p.y>1.218) box.expandByPoint(p);
    }
    return box;
  };
  root.userData.react(null,null,2.41);
  const gas=bounds(mantle.position),core=bounds(wick);
  assert.ok(!gas.isEmpty() && !core.isEmpty());
  assert.ok(gas.max.y>core.max.y+.01 && gas.min.z<core.min.z && gas.max.z>core.max.z);
  const t0=mantle.position.array.slice();
  root.userData.react(null,null,8.13);
  assert.notEqual(bounds(mantle.position).max.y,gas.max.y);
  root.userData.react(null,null,2.41);
  assert.deepEqual(mantle.position.array,t0);
});

test('both skins keep the thickness of the chart across the bent crown',()=>{
  const root=interior(),paper=root.getObjectByName('lodge-pottery');
  paper.material.side=T.DoubleSide;
  const yaw=-.097;
  const center=new T.Vector3(-2.21+.047-.509*Math.sin(yaw),1.03482,.144-.509*Math.cos(yaw));
  const axis=new T.Vector3(Math.cos(yaw),0,-Math.sin(yaw));
  for(const offset of [-.315,-.204,-.01,.137,.332]) {
    const ray=new T.Raycaster(center.clone().addScaledVector(axis,offset),new T.Vector3(0,1,0),0,.06);
    const hits=ray.intersectObject(paper);
    assert.ok(hits.length>=2);
    const thickness=hits.at(-1).distance-hits.at(-2).distance;
    assert.ok(thickness>.00056 && thickness<.00072);
  }
});

test('shared draught drives fire, coals and masonry light smoothly on replay',()=>{
  const root=interior(),socket=root.userData.lights.find(p=>p.y<1);
  const nominal=socket.intensity;
  const colour=root.getObjectByName('lodge-lit').geometry.attributes.color;
  const rest=colour.array.slice();
  const gas=root.getObjectByName('lodge-ember').material.colorNode;
  for(const time of [1.27,4.13,2.04,1.27]) {
    const power=hearthPower(time);
    root.userData.react(null,null,time);
    assert.equal(socket.intensity,nominal*power);
    let uniformFound=false;
    gas.traverse(n=>{if(n.isUniformNode && n.value===power)uniformFound=true;});
    assert.ok(uniformFound);
    assert.equal(colour.updateRanges.length,1);
    const {start,count}=colour.updateRanges[0];
    assert.ok(start>0 && count>0);
    assert.equal(colour.array[start-1],rest[start-1]);
    assert.equal(colour.array[start],Math.fround(rest[start]*(.56+.44*power)));
  }
  let previous=hearthPower(0);
  for(let frame=1;frame<=1440;frame++) {
    const power=hearthPower(frame/24);
    assert.ok(power>.67 && power<1.33);
    assert.ok(Math.abs(power-previous)<.09);
    previous=power;
  }
});

test('the runner follows the floor without clipping and the lamp mantle sits inside the glass',()=>{
  const root=interior();
  root.updateMatrixWorld();
  const wool=root.getObjectByName('lodge-wool');
  const pos=wool.geometry.attributes.position;
  let bottom=Infinity,top=0;
  for(let i=0;i<pos.count;i++) {
    if(pos.getY(i)>.24)continue; // hanging tapestry
    bottom=Math.min(bottom,pos.getY(i));
    top=Math.max(top,pos.getY(i));
  }
  assert.ok(bottom>.052 && top-bottom>.02 && top<.13);
  for(const {x,y,z} of root.userData.lights.filter(s=>s.y>1)) {
    const probe=new T.Raycaster(new T.Vector3(x,y,z+.31),new T.Vector3(0,0,-1),0,.5);
    const glass=probe.intersectObject(root.getObjectByName('lodge-glass'))[0];
    const wick=probe.intersectObject(root.getObjectByName('lodge-lit'))[0];
    assert.ok(glass && wick && glass.distance+.08<wick.distance);
  }
});
