import { test } from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFile} from 'node:fs/promises';
const desk=new URL('../../',import.meta.url);
const html=await readFile(new URL('index.html',desk),'utf8');
const {imports}=JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
const hooks=registerHooks({resolve(name,context,next){
  return next(imports[name]?new URL(imports[name],desk).href:name,context);
}});
const T=await import('three');
const {loadWaterline,displacementPatch,makeTide}=await import('../../src/haven/tide.js');
hooks.deregister();

test('only a closing gap entrains air and old foam decays without seek impulses',()=>{
  const left={},right={};
  for(const sample of [left,right]){
    loadWaterline(sample,0,3,1,2,1/24);
    loadWaterline(sample,0,3.1,1,2.1,1/24);
    assert.equal(sample.air,0);
  }
  loadWaterline(left,0,3.086,1,2.1,1/24);
  loadWaterline(right,0,3.114,1,2.1,1/24);
  assert.equal(left.air,1);
  assert.equal(right.air,0);
  for(let i=0;i<24;i++)loadWaterline(left,0,3.086,1,2.1,1/24);
  assert.ok(left.air<.004);
  loadWaterline(left,0,3.086,1,2.118,1/24);
  assert.equal(left.air,1);
  loadWaterline(left,0,3.086,-5,2.14,1/60);
  assert.equal(left.air,0);
  assert.equal(left.rate,0);
  loadWaterline(left,0,3.086,-4.963,2.15,1/60);
  assert.equal(left.air,1);
  loadWaterline(left,0,0,-4.963,2.118,-1);
  assert.equal(left.air,0);
});

test('water packets propagate after stopping, dissipate, and reset on seek',()=>{
  const patch=displacementPatch(),eye=new T.Vector3();
  const body={object:new T.Group(),p:new T.Vector3(),speed:2.3,s:1.46,distance:1};
  const read=()=>{
    const {data,width}=patch.map.image;
    let sum=0,travel=0;
    for(let j=0;j<width;j++)for(let i=0;i<width;i++){
      const k=4*(j*width+i);
      const slope=Math.hypot(data[k]-128,data[k+1]-128);
      sum+=slope;
      travel+=slope*Math.hypot((i+.5-width/2)*patch.span/width+patch.origin.x,
        (j+.5-width/2)*patch.span/width-1.46*.77);
    }
    return {sum,radius:travel/sum};
  };
  patch.update(eye,.18,[body],[]);
  patch.update(eye,.29,[body],[]);
  patch.update(eye,.53,[],[]);
  const early=read();
  assert.ok(early.sum>0);
  eye.x=1;
  patch.update(eye,.53,[],[]);
  assert.ok(Math.abs(read().radius-early.radius)<.002);
  patch.update(eye,.92,[],[]);
  assert.ok(read().radius>early.radius+.21);
  for(let i=1;i<=6;i++)patch.update(eye,.92+i*.36,[],[]);
  assert.equal(read().sum,0);
  patch.update(eye,3.4,[body],[]);
  patch.update(eye,3.6,[],[]);
  assert.ok(read().sum>0);
  patch.update(eye,.4,[],[]);
  assert.equal(read().sum,0);
  patch.map.dispose();
});

test('pile disturbance stays local and the high and low materials build',()=>{
  const patch=displacementPatch(), eye=new T.Vector3();
  patch.update(eye,.7,[],[{x:0,z:0,radius:.13}]);
  const {data,width}=patch.map.image;
  assert.equal(data[0],128);
  assert.equal(data[3],0);
  assert.ok(data.some((v,i)=>i%4===2 && v!==128));
  assert.equal(data[4*(width/2*width+width/2+18)],128);
  patch.map.dispose();
  for(const tier of ['high','low']){
    const tide=makeTide({tier},new T.Vector3(0,1,0),new T.Color());
    tide.survey({nodes:new Map()},eye,1.4,[]);
    tide.interact(eye,.7);
    assert.equal(!!tide.water.material.positionNode,tier==='high');
    assert.ok(tide.water.material.colorNode.isNode);
    tide.dispose();
  }
});
