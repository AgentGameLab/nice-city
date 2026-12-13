import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFile} from 'node:fs/promises';
import {mulberry32} from '../../src/objects/generators-core.js';
import {plantBox,floralMaterial} from '../../src/haven/botany-planter.js';
import {buildHedgerows} from '../../src/haven/botany.js';

const desk = new URL('../../',import.meta.url);
const html = await readFile(new URL('index.html',desk),'utf8');
const {imports} = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
const hooks = registerHooks({resolve(name,context,next) {
  const path = imports[name] ?? (name.startsWith('three/addons/')
    ? imports['three/addons/'] + name.slice('three/addons/'.length) : null);
  return next(path ? new URL(path,desk).href : name,context);
}});
const T=await import('three');
const {makeBanks}=await import('../../src/haven/banks.js');
const {makeRanges,rockNoise}=await import('../../src/haven/ranges.js');
hooks.deregister();

test('window flowers use bounded, reproducible curved petals and isolated samplers',()=>{
  for(const full of [true,false]){
    const grow=(seed,east=-2)=>{
      let count=0;
      const tips=[];
      plantBox({rand:mulberry32(seed),place:()=>[east,2,4],
        face(slot,_,points){
          assert.equal(slot,'floral');
          count+=points.length-2;
        },
        curvedFace(slot,_,points,normals,weights,uv){
          assert.equal(slot,'floral');
          count+=points.length-2;
          points.forEach((p,i)=>{
            assert.ok(p.every(Number.isFinite));
            assert.ok(Math.abs(Math.hypot(...normals[i])-1)<1e-6);
            assert.ok(weights[i]>0 && uv(p,i).every(x=>x>=0 && x<=1));
          });
          tips.push(...points[0]);
        },
      },1.51,full);
      assert.ok(count<=(full?1500:850));
      return tips;
    };
    assert.deepEqual(grow(123),grow(123));
    assert.notEqual(grow(123,-2).length,grow(123,2).length);
    assert.notDeepEqual(grow(123),grow(221));
  }
  const a=floralMaterial(T),b=floralMaterial(T);
  assert.ok(a.alphaTest>0 && a.map.isDataTexture);
  assert.notEqual(a.map,b.map);
  assert.equal(a.map.image.data,b.map.image.data);
  let released=0,other=0;
  a.map.addEventListener('dispose',()=>released++);
  b.map.addEventListener('dispose',()=>other++);
  a.dispose();
  assert.equal(released,1);
  assert.equal(other,0);
  b.dispose();
  assert.equal(other,1);
});

test('a new building clears the windbreak, grasses and protruding shoreline above its floor',t=>{
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
  const scene=new T.Scene(),runtime={nodes:new Map()};
  const commons={profile:'banks@1',deckM:4,cells:[{gx:-4,gz:-1}]};
  const bank=makeBanks(scene,'high',commons);
  const box=()=>new T.Box3().setFromObject(scene,true);
  bank.sync(runtime);
  const empty=box();
  assert.ok(empty.max.y>5);
  assert.equal(bank.at(-56,-8),4);
  runtime.nodes.set('cottage',{json:{transform:{p:[-56,4,-8]},meta:{parcelId:'p_-4_-1'}},
    group:{visible:true}});
  bank.sync(runtime);
  assert.equal(box().max.y,4);
  assert.equal(bank.at(-56,-8),4);
  runtime.nodes.clear();
  bank.sync(runtime);
  assert.deepEqual(box(),empty);
  bank.dispose();
  assert.equal(scene.children.length,0);
});

test('low detail terrain retains finite, continuous shore and treeline geometry',t=>{
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
  const ranges=makeRanges(31337,'low');
  for(const child of ranges.children) {
    const {attributes,index}=child.geometry;
    const n=attributes.position.count;
    assert.ok(n>1000);
    for(const attr of Object.values(attributes)) {
      assert.equal(attr.count,n);
      assert.ok(attr.array.every(Number.isFinite));
    }
    assert.ok(index.array.every(i=>i<n));
    child.geometry.dispose();
    child.material.dispose();
  }
});

test('hedgerows stay inside their vacant parcel at maximum wind and preserve the open middle',t=>{
  const noise=rockNoise(1509), road=()=>100;
  const material=(_,options)=>new T.MeshStandardMaterial(options);
  const make=(lots,low=false)=>{
    const root=new T.Group();
    buildHedgerows(T,root,lots,4,road,noise,material,low);
    return root;
  };
  const vacant=[];
  let peak=0;
  for(let gx=-4;gx<=3;gx++)for(let gz=-4;gz<=4;gz++) {
    const root=make([{gx,gz}]);
    if(root.children.length)vacant.push({gx,gz});
    let cost=0;
    for(const mesh of root.children) {
      const {index,attributes:{position,flex}}=mesh.geometry;
      cost+=index.count/3;
      for(let i=0;i<position.count;i++) {
        const gust=flex?.getX(i)??0;
        const x=position.getX(i)-16*gx-8,z=position.getZ(i)-16*gz-8;
        assert.ok(Math.abs(x)+gust<8 && Math.abs(z)+gust<8,'growth crosses the parcel');
        if(position.getY(i)<4.8)assert.ok(Math.hypot(x,z)>2.1,'ground cover on the central floor');
      }
      mesh.geometry.dispose();
      if(!mesh.material.userData.sharedMaterial)mesh.material.dispose();
    }
    peak=Math.max(peak,cost);
  }
  assert.ok(peak<3700);
  t.diagnostic('peak '+peak+' triangles per planted cell');
  const cells=vacant.slice(2,6);
  const a=make(cells,true),b=make(cells.slice(1),true);
  assert.equal(a.children.length,2);
  for(const mesh of b.children) {
    const newer=mesh.geometry.attributes.position.array;
    const prior=a.getObjectByName(mesh.name).geometry.attributes.position.array;
    assert.deepEqual(prior.slice(-newer.length),newer);
  }
});
