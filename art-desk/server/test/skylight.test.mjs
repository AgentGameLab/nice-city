import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from '../../vendor/three/build/three.webgpu.js';
import { skyVolume, shelter } from '../../src/haven/skylight.js';
import { moonSky } from '../../src/haven/moon-sky.js';
import { HAVEN_CAPABILITIES } from '../../tools/wishdesk-contract.mjs';

test('the same neighbourhood loses skylight under a roof and regains it through an aperture',()=>{
  const room=new T.Group();
  for(const [x,y,z,w,h,d] of [
    [0,4,0,5,.22,5],[-2.44,2,0,.1,4,5],[2.44,2,0,.1,4,5],
    [0,2,-2.44,5,4,.1],[0,2,2.44,5,4,.1],
  ]){
    const mesh=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshStandardMaterial());
    mesh.geometry.translate(x,y,z);
    mesh.castShadow=true;
    room.add(mesh);
  }
  const sample=()=>{
    const {data,w,h,d}=skyVolume(room.children,[6,6,6],6);
    return data[w/2+14*w+d/2*w*h];
  };
  const closed=sample();
  assert.ok(closed<64,closed);
  room.children[0].material.transparent=true;
  assert.ok(sample()>closed+52);
  shelter(T,room,[6,6,6],6);
  assert.equal(room.children[0].material.aoNode,undefined);
  for(const wall of room.children.slice(1))assert.ok(wall.material.aoNode.isNode);
  for(const mesh of room.children){ mesh.geometry.dispose();mesh.material.dispose(); }
});

// Historical component prices and cumulative limits are migration fixtures.
// Search every reachable pair of counters, including mixed-author parcels.
test('new geometry prices still admit every combination under the previous cumulative caps',()=>{
  const old={house:21000,lodge:48000,tideway:34000,boat:15000,relic:5000};
  const rows=Object.entries(HAVEN_CAPABILITIES.components).map(([k,c])=>
    [(old[k]??c.triangles)/200,c.drawCalls,c.triangles]);
  for(const [scope,prior,draws] of [['parcel',110000,80],['chunk',900000,720]]){
    const budget=HAVEN_CAPABILITIES[scope];
    assert.equal(draws,budget.havenDrawCalls);
    const T=prior/200,width=T+1, sums=new Int32Array((draws+1)*width);
    let worst=0;
    for(let d=0;d<=draws;d++)for(let t=0;t<=T;t++){
      const index=d*width+t;
      if(!sums[index]&&index!==0)continue;
      for(const [units,calls,price] of rows){
        if(d+calls>draws || t+units>T)continue;
        const j=index+calls*width+units;
        sums[j]=Math.max(sums[j],sums[index]+price);
        worst=Math.max(worst,sums[j]);
      }
    }
    assert.ok(worst<=budget.havenTriangles,scope+' needs '+worst);
  }
});

test('the final lamp moves the terminator over time, with or without a camera update',()=>{
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  const sky=moonSky(T,scene,camera,{cityTime:{night:true,tideM:-1.9}});
  const body=scene.children[0].children[0];
  // Weight the front hemisphere by the projected area of each sample.
  const facing=body.position.clone().normalize().negate(),normal=new T.Vector3();
  const {color,normal:n}=body.geometry.attributes;
  const total=()=>{
    let sum=0;
    for(let i=0;i<n.count;i++)sum+=Math.max(0,normal.fromBufferAttribute(n,i).dot(facing))*color.getY(i);
    return sum;
  };
  sky.step(false,1/24);
  const first=total();
  camera.position.z=20;
  sky.step(true);
  assert.equal(total(),first);
  assert.equal(body.parent.position.z,20);
  sky.step(true,1/24);
  const second=total();
  for(let i=0;i<72;i++)sky.step(true,1/24);
  const last=total();
  assert.ok(second>first && last>second);
  assert.ok((second-first)/(last-first)<.09);
  sky.dispose();
  assert.equal(scene.children.length,0);
});

test('a final light opens the sky, a reprise rearms it, and the last meteor leaves no persistent trail',()=>{
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  const env={cityTime:{night:true,tideM:-1.9}};
  const sky=moonSky(T,scene,camera,env);
  const shower=scene.getObjectByName('moon-meteor-shower');
  const run=(lit,n)=>{for(let i=0;i<n;i++)sky.step(lit,1/24)};
  run(false,96);
  assert.equal(shower.visible,false);
  run(true,96);
  assert.equal(shower.visible,true);
  for(const mesh of shower.children){
    assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite));
  }
  const body=shower.parent.children[0],version=body.geometry.attributes.color.version;
  run(true,96);
  assert.equal(shower.visible,false);
  assert.equal(body.geometry.attributes.color.version,version);
  run(false,72);
  run(true,96);
  assert.equal(shower.visible,true);
  env.cityTime.night=false;
  sky.step(true,.05);
  assert.equal(shower.parent.visible,false);
  sky.dispose();
  assert.equal(scene.children.length,0);
});
