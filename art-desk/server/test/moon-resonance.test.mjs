import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../vendor/three/build/three.core.js';
import { buildResonance, mountVeil } from '../../src/haven/resonance.js';

const build=(kind,fields={})=>buildResonance(T,
  {seed:983,kind,tint:'#5b827a',...fields},(_,options)=>new T.MeshStandardMaterial(options));
const notes=['low','mid','high'];
const excite=(g,n,t,i=0)=>{
  g.userData.react('source',new Set(['source/'+n,'source/lamps_'+i]));
  g.userData.havenTick(t);
};

test('organ and beacon stay inside their cells with indexed unit-normal geometry in all three poses', t=>{
  for(const [kind,w,h,d,maxTris,maxBatches] of [['organ',3,3,1.6,20000,14],['beacon',4,5,3,22000,16]]){
    const g=build(kind);
    let triangles=0;
    assert.equal(g.userData.lights.length,kind==='organ'?2:0);
    for(const socket of g.userData.lights)assert.equal(socket.intensity,0);
    for(const {geometry} of g.children){
      const a=geometry.attributes;
      const index=geometry.index;
      assert.ok(index.array.every(i=>i<a.position.count));
      triangles+=index.count/3;
      for(const attr of Object.values(a))assert.ok(attr.array.every(Number.isFinite));
      for(let i=0;i<a.normal.count;i++){
        const v=new T.Vector3().fromBufferAttribute(a.normal,i).length();
        if(Math.abs(1-v)>1e-4)assert.fail(kind+' normal '+i);
      }
    }
    t.diagnostic(kind+' '+triangles+' triangles / '+g.children.length+' mesh batches');
    assert.ok(triangles<=maxTris);
    assert.ok(g.children.length<=maxBatches);
    for(const [i,n] of notes.entries()){
      excite(g,n,i+1,i);
      if(kind==='organ'){
        const [reed,rail]=g.userData.lights;
        assert.equal(reed.x,(i-1)*.806);
        assert.ok(reed.intensity>0 && reed.intensity<=1.86);
        assert.equal(rail.intensity>0,i>0);
      }
      const {min,max}=new T.Box3().setFromObject(g,true);
      assert.ok(min.x>=-w/2&&max.x<=w/2&&min.z>=-d/2&&max.z<=d/2);
      assert.ok(min.y===0&&max.y<=h);
    }
  }
});

test('the tread of each dressed footstone preserves distances across the fan',()=>{
  const {attributes:{position,uv,normal},index}=build('organ',{seed:613}).getObjectByName('organ-grit').geometry;
  let treads=0;
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1);
    if(normal.getY(a)<.99999||position.getY(a)<.16)continue;
    const p=j=>new T.Vector3().fromBufferAttribute(position,j);
    const t=j=>new T.Vector2().fromBufferAttribute(uv,j);
    assert.ok(Math.abs(t(a).distanceTo(t(b))-p(a).distanceTo(p(b)))<.00001);
    treads++;
  }
  assert.ok(treads>=144);
});

test('pooled light follows the lit end of the rail and settles as the lenses cool',()=>{
  const g=build('organ');
  const rail=g.userData.lights[1];
  assert.ok(rail.moving);
  let x=-Infinity, power=0;
  for(const n of [1,4,7]){
    excite(g,'low',n,n);
    assert.ok(rail.x>x && rail.intensity>power);
    assert.ok(rail.y>.5 && rail.y<.76 && rail.z>.75 && rail.z<.83);
    if(n===1)assert.ok(Math.abs(rail.x+1.128)<1e-5);
    if(n===7)assert.ok(Math.abs(rail.x)<.15);
    x=rail.x;
    power=rail.intensity;
  }
  excite(g,'low',7.08,0);
  assert.ok(rail.intensity>0 && rail.intensity<power);
  excite(g,'low',10,0);
  assert.ok(rail.intensity<1e-6 && Number.isFinite(rail.x+rail.y+rail.z));
});

test('the curved repeater exposes each of its seven lenses from the first-person arrival point',()=>{
  const organ=build('organ');
  organ.position.set(11,4,20);
  organ.updateMatrixWorld();
  const eye=new T.Vector3(8,5.63,26);
  for(let i=0;i<7;i++){
    const port=organ.getObjectByName('organ-port-'+i);
    const center=new T.Box3().setFromObject(port,true).getCenter(new T.Vector3());
    const sight=new T.Raycaster(eye,center.sub(eye).normalize());
    assert.equal(sight.intersectObject(organ)[0]?.object.name,port.name);
  }
});

test('one work drives the sounding pipe, three distinct signal shapes and seven individual ports',()=>{
  const organ=build('organ');
  const beacon=build('beacon',{sourceWorkId:'source'});
  const get=(key)=>beacon.getObjectByName('beacon-'+key);
  for(const [i,n] of notes.entries()){
    const lit=1+i*3;
    excite(organ,n,i+1,lit);
    beacon.userData.react('other',new Set(['source/'+n,'source/lamps_'+lit,'other/low']));
    beacon.userData.havenTick(i+1);
    for(const key of notes){
      assert.equal(organ.getObjectByName('organ-'+key).material.color.toArray().some(v=>v>1),key===n);
      assert.equal(get('ray-'+key).visible,key===n);
    }
    for(let j=0;j<7;j++){
      assert.equal(get('port-'+j).material.color.r>1,j<lit);
      assert.equal(organ.getObjectByName('organ-port-'+j).material.color.r>1,j<lit);
    }
  }
  beacon.userData.react('other',new Set(['other/lamps_7','other/high']));
  beacon.userData.havenTick(5);
  for(const key of notes)assert.ok(!get('ray-'+key).visible);
  assert.ok(get('port-0').material.color.r<1);
});

test('the mist fades at the seventh lamp, follows the water and releases both particle batches',()=>{
  const scene=new T.Scene(),env={cityTime:{tideM:1.9}};
  const veil=mountVeil({T,scene,env,camera:new T.Camera(),runtime:{nodes:new Map()},sourceWorkId:'source'});
  const [mist,glow,trail]=scene.children;
  veil.tick(0,new Set(['unrelated/lamps_7']));
  assert.ok(mist.visible&&mist.material.opacity>.2);
  assert.equal(glow.position.y,3.3);
  env.cityTime.tideM=-1.9;
  veil.tick(10,new Set(['source/lamps_7']));
  assert.equal(glow.position.y,-.5);
  assert.ok(!mist.visible);
  let count=0;
  for(const resource of [mist,glow,mist.material,mist.geometry,mist.material.map,glow.material,glow.geometry,
    trail,trail.material,trail.geometry]){
    resource.addEventListener('dispose',()=>count++);
  }
  veil.dispose();
  assert.equal(scene.children.length,0);
  assert.equal(count,10);
});

test('seven flights leave the live organ and keep the eastern water clear across blueprint changes',()=>{
  const scene=new T.Scene(), content=new T.Group();
  content.position.set(11,4,20);
  const rec={group:content,content,json:{id:'pipe',meta:{workId:'tide'},params:{haven:{kind:'organ'}}}};
  const runtime={nodes:new Map([['pipe',rec]])};
  const veil=mountVeil({T,scene,runtime,env:{},camera:new T.Camera(),sourceWorkId:'tide'});
  const [mist,,trail]=scene.children;
  veil.tick(0,new Set(['tide/lamps_1']));
  assert.equal(trail.count,8);
  const signals=new Set(['tide/lamps_0']);
  veil.tick(10,signals,true);
  assert.equal(mist.visible,false);
  assert.equal(trail.visible,true);
  assert.equal(trail.count,56);
  const p=new T.Vector3(), transform=new T.Matrix4();
  let near=false, far=false;
  for(let i=0;i<trail.count;i++){
    trail.getMatrixAt(i,transform);
    p.setFromMatrixPosition(transform);
    near ||= p.x<15 && p.z>16 && p.y>6;
    far ||= p.x>33 && p.z<0;
  }
  assert.ok(near && far);
  veil.tick(20,signals,false);
  assert.ok(mist.visible && !trail.visible);
  runtime.nodes.clear();
  veil.tick(30,signals,true);
  assert.ok(!mist.visible && !trail.visible);
  veil.dispose();
});

test('organ audio unlocks only after a gesture, limits echo pairs and ignores distant or dismounted sources',t=>{
  const events=new EventTarget(), notes=[];
  const prop={setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}};
  let active;
  const host={
    addEventListener:events.addEventListener.bind(events),
    AudioContext:class {
      constructor(){active=this; this.currentTime=0; this.state='running'}
      createPeriodicWave(){}
      createOscillator(){
        const frequency={};
        return {
          frequency,detune:prop,setPeriodicWave(){},connect:arg=>arg,disconnect(){},
          start(s){notes.push([s,frequency.value])},stop(){},
        };
      }
      createGain(){return {gain:prop,connect(){},disconnect(){}}}
      async close(){ this.state='closed'; }
    },
  };
  for(const [name,stub] of Object.entries(host)){
    const saved=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value:stub,configurable:true});
    t.after(()=>saved ? Object.defineProperty(globalThis,name,saved) : delete globalThis[name]);
  }
  const rec={group:{visible:true},json:{
    meta:{workId:'source'},params:{haven:{kind:'organ'}},transform:{p:[11,4,20]},
  }};
  const runtime={nodes:new Map([['a',rec]])},camera=new T.Camera();
  camera.position.set(8,5.63,26);
  const veil=mountVeil({T,scene:new T.Scene(),env:{},runtime,camera,sourceWorkId:'source'});
  veil.tick(0,new Set(['source/idle']));
  veil.sound('low');
  assert.equal(active,undefined);
  events.dispatchEvent(new Event('pointerdown'));
  veil.tick(.1,new Set(['source/low']));
  veil.sound('low');
  assert.deepEqual(notes,[[0,196],[.252,196]]);
  active.currentTime+=1;
  veil.sound('mid');
  active.currentTime+=1;
  veil.sound('high');
  assert.deepEqual(notes.map(n=>n[1]),[196,196,293.665,293.665,440,440]);
  active.currentTime+=1;
  camera.position.x=49;
  veil.sound('low');
  camera.position.x=8;
  rec.group.visible=false;
  veil.sound('low');
  assert.equal(notes.length,6);
  veil.dispose();
  assert.equal(active.state,'closed');
  events.dispatchEvent(new Event('keydown'));
  assert.equal(active.state,'closed');
});
