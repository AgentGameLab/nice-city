import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../vendor/three/build/three.core.js';
import { chartHarbor, chartSize, span } from '../../src/haven/water-survey.js';
import { streetY } from '../../src/haven/tideway-mesh.js';
import { quayDeck } from '../../src/haven/harbor.js';

const step=span/chartSize;
const pixel=x=>Math.floor((x+span/2)/step);
function fixture(kind,deck){
  const content=new T.Group(), group=new T.Group();
  group.add(content);
  Object.assign(content.userData,{haven:kind,deck});
  const runtime={nodes:new Map([[kind,{content,group}]])};
  const data=new Uint8Array(chartSize*chartSize*4);
  const sample=(x,z,channel=0)=>data[4*(pixel(x)+pixel(z)*chartSize)+channel];
  const scan=commons=>chartHarbor(data,runtime,{x:0,z:0},1.4,commons);
  return {content,group,scan,sample};
}
test('flooded paving survives a closed walking surface, parent rotation and rescale',()=>{
  const {group,content,sample,scan}=fixture('tideway',{at:streetY,contains:()=>false});
  group.rotation.y=Math.PI/2;
  content.scale.set(.5,1,.5);
  scan();
  assert.equal(sample(0,0),54);
  const localZ=(3.125+step/2)*2;
  assert.equal(sample(3.125,0),Math.round((4+streetY(localZ))*10));
  assert.equal(sample(5,0),0);
});
test('player quays retain notches, adjoining commons and no residual data on removal',()=>{
  const {group,sample,scan}=fixture('quay',{at:()=>4,contains:(x,z)=>quayDeck(5,x,z)});
  scan([{gx:-2,gz:1}]);
  assert.equal(sample(5,7),0);
  assert.equal(sample(1,7),80);
  assert.equal(sample(-24,24),80);
  assert.equal(sample(-15,24),0);
  assert.ok(sample(-15,24,3)>sample(-13,24,3));
  group.visible=false;
  scan();
  assert.equal(sample(-24,24),0);
  assert.equal(sample(1,7),0);
  assert.equal(sample(-15,24,3),0);
});
test('an arch shades the channel without sealing the navigable water beneath it',()=>{
  const {scan,sample}=fixture('bridge',{at:()=>4.8});
  scan();
  assert.equal(sample(0,0),0);
  assert.equal(sample(0,0,1),88);
  assert.ok(sample(0,7)>0);
  assert.ok(sample(-4,0,2)>sample(-10,0,2));
  assert.equal(sample(4,0,2),0);
});
