import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import * as T from '../../vendor/three/build/three.core.js';
import { tideClock, assemble, inspectAssembly } from '../../tools/wishdesk-pack.mjs';
import { validateSceneGeometry } from '../../tools/wishdesk-contract.mjs';

const hooks = registerHooks({ resolve(name, context, next) {
  if (name === 'three') return next(new URL('../../vendor/three/build/three.core.js', import.meta.url).href, context);
  if (name.startsWith('three/addons/')) return next(new URL('../../vendor/' + name, import.meta.url).href, context);
  return next(name,context);
} });
const { buildAssembly } = await import('../../src/render/assembly.js');
hooks.deregister();

test('wick optics require a single hollow diffuser and never repaint another slot', async()=>{
  const GPU=await import('../../vendor/three/build/three.webgpu.js');
  const {dressFurniture,harborLots}=await import('../../tools/harbor-recipe.mjs');
  const {params}=dressFurniture(harborLots()).get('p_0_1').ops.find(({node})=>node.id==='bay_lantern').node;
  const stem=params.pack.parts.find(p=>params.pack.materials[p.slot].finish==='wick');
  const plain=group=>{
    const metal=group.children.find(o=>o.material.color.getHexString()==='335e54').material;
    assert.equal(metal.isMeshPhysicalMaterial,true);
    assert.equal(metal.roughness,.39);
    assert.equal(metal.metalness,.64);
    assert.ok(!metal.map && !metal.normalMap && !metal.colorNode);
    assert.ok(metal.bumpMap?.isDataTexture && metal.clearcoatRoughnessMap===metal.bumpMap);
    const wire=group.children.find(o=>o.material.color.getHexString()==='bb8846').material;
    assert.equal(wire.bumpMap,null);
  };
  const bulb=group=>group.children.find(o=>o.material.userData.wickIntensity).material;
  const single=buildAssembly(params,GPU);
  plain(single);
  assert.ok(bulb(single).backdropNode && bulb(single).userData.mantle);
  const simple=part=>{
    const pack={...params.pack,parts:params.pack.parts.filter(p=>p!==stem).concat(part?[part]:[])};
    const group=buildAssembly({...params,pack},GPU);
    plain(group);
    if(!part)return;
    assert.ok(!bulb(group).transparent && !bulb(group).backdropNode && !bulb(group).userData.mantle);
  };
  simple(null);
  simple({slot:stem.slot,form:'block',size:[.12,.12,.12],copies:[{p:[0,.2,0]}]});
  simple({...stem,points:[[0,.11],...stem.points.slice(1)]});
  simple({...stem,copies:[{p:[-.08,.19,0],scale:.4},{p:[.08,.19,0],scale:.4}]});
});

test('refining a custom handle cannot spend the folded metal lip',()=>{
  const copies=[{p:[0,0,0]}];
  const params={size:[1,1,1],pack:{format:tideClock().pack.format,
    materials:[{color:'#aa5544'},{color:'#ffbb55',emit:.9,finish:'wick'},{color:'#666666',metalness:.7}],
    parts:[
      {form:'rail',slot:0,radius:.006,segments:6,copies,points:Array.from({length:9},(_,i)=>
        [i*.04,.2+i*.01+(i%2)*.0005,0])},
      {form:'lathe',slot:1,segments:6,copies,points:[[.1,.1],[.1,.11],[.1,.12],[.1,.13]]},
      {form:'lathe',slot:2,segments:12,copies,points:[[.09,.1],[.12,.11],[.11,.12]]},
    ]}};
  const budget=inspectAssembly(params);
  assert.ok(budget.ok,JSON.stringify(budget));
  const group=buildAssembly(params,T);
  group.userData.updateDetail(new T.PerspectiveCamera());
  const collar=group.children.find(o=>o.material.color.getHexString()==='666666');
  const hit=new T.Raycaster(new T.Vector3(.095,.16,0),new T.Vector3(0,-1,0)).intersectObject(collar)[0];
  assert.ok(hit&&Math.abs(hit.point.y-.12)<1e-5);
  assert.ok(group.children.reduce((sum,m)=>sum+m.geometry.index.count/3,0)<=budget.trianglesByLevel[0]);
});

test('one near diffuser can reuse fine wire triangles without overspending any LOD',async()=>{
  const {dressFurniture,harborLots}=await import('../../tools/harbor-recipe.mjs');
  const {params}=dressFurniture(harborLots()).get('p_0_1').ops.find(({node})=>node.id==='bay_lantern').node;
  const group=buildAssembly(params,T),camera=new T.PerspectiveCamera();
  const budget=inspectAssembly(params);
  for(const z of [4,32,60,4]){
    camera.position.z=z;
    group.userData.updateDetail(camera);
    const level=group.userData.detail.level;
    const tris=group.children.reduce((sum,m)=>sum+m.geometry.index.count/3,0);
    assert.ok(tris<=budget.trianglesByLevel[level]);
    assert.ok(group.userData.proxy.containsBox(new T.Box3().setFromObject(group,true)));
    if(level===0){
      const caps=group.children.find(m=>m.material.color.getHexString()==='335e54');
      const {uv,position}=caps.geometry.attributes;
      assert.ok(uv.array.every(Number.isFinite));
      // Bound chord error at the visible foot and chimney. Ignore the
      // centre of the fan and the repeated UV vertex at the seam.
      for(const [y,r] of [[0,.153],[.511,.04]]){
        const angles=new Set();
        for(let i=0;i<position.count;i++){
          if(Math.abs(position.getY(i)-y)>.00001)continue;
          const x=position.getX(i),z=position.getZ(i);
          if(Math.hypot(x,z)<r*.99)continue;
          angles.add(Math.round(Math.atan2(x,z)*10000));
        }
        assert.ok(angles.size>0 && r*(1-Math.cos(Math.PI/angles.size))<.003);
      }
      const mantle=group.children.find(m=>m.material.userData.wickIntensity);
      const y=new Set(Array.from(mantle.geometry.attributes.position.array).filter((_,i)=>i%3===1));
      assert.ok(y.size>params.pack.parts.find(p=>params.pack.materials[p.slot].finish==='wick').points.length);
      // Rotated rails retain the authored radius at both rings across LOD changes.
      const rod=group.children.find(m=>m.material.color.getHexString()==='bb8846');
      const p=rod.geometry.attributes.position;
      for(let j=0;j<4;j++){
        const a=(90*j+28)*Math.PI/180;
        const spans=[0,0];
        for(let i=0;i<p.count;i++){
          const x=p.getX(i),z=p.getZ(i),y=p.getY(i);
          if(x*Math.sin(a)+z*Math.cos(a)<.1||y>.17)continue;
          const k=Number(y>.08);
          spans[k]=Math.max(spans[k],Math.abs(x*Math.cos(a)-z*Math.sin(a)));
        }
        assert.ok(spans.every(r=>Math.abs(r-.006)<1e-6));
      }
      // Look straight down onto the annulus where glass meets the fuel
      // tank. The return must close the opening all the way around.
      group.updateMatrixWorld(true);
      const ray=new T.Raycaster();
      for(let j=0;j<36;j++){
        const a=j*Math.PI/18;
        ray.set(new T.Vector3(.12*Math.cos(a),.129,.12*Math.sin(a)),new T.Vector3(0,-1,0));
        const hit=ray.intersectObject(group)[0];
        assert.ok(hit&&Math.abs(hit.point.y-.11)<.00001);
      }
    }
  }
});

test('an external assembly pays the measured near geometry even when viewed at distance', () => {
  const params = tideClock(), result = inspectAssembly(params);
  const group = buildAssembly(params,T);
  const proxy = group.userData.proxy.clone();
  assert.deepEqual(result.cost,{triangles:14000,drawCalls:5,dynamicLights:0});
  const camera = new T.PerspectiveCamera();
  for (const [z,level] of [[100,2],[40,1],[10,0],[25,0],[40,1],[150,2]]) {
    camera.position.z = z;
    group.userData.updateDetail(camera);
    assert.equal(group.userData.detail.level,level);
    assert.equal(group.children.length,5);
    assert.equal(group.children.reduce((n,m)=>n+m.geometry.index.count/3,0),result.trianglesByLevel[level]);
    assert.ok(proxy.containsBox(new T.Box3().setFromObject(group)));
    assert.ok(group.userData.proxy.equals(proxy));
  }
});

test('server and standalone checker meter rotated assemblies across chunk edges', () => {
  const node = assemble(tideClock(),{workId:'check',position:[63,1,30]}).ops[0].node;
  node.transform.r[1] = 1.2;
  const result = validateSceneGeometry({nodes:[node]},{enforceParcelBudget:true});
  assert.equal(result.ok,true);
  assert.equal(Object.keys(result.stats.chunks).length,2);
  assert.equal(result.stats.chunks.c_1_0.triangles,14000);
  assert.equal(result.stats.parcels.p_3_1.drawCalls,5);
  assert.equal(validateSceneGeometry({nodes:[node,node]},{enforceParcelBudget:true}).ok,false);
});

test('reject nonfinite, unsupported, oversized or invisible payloads and report projection changes', () => {
  for (const change of [
    p=>p.pack.parts[0].copies[0].p[2]=5, p=>p.pack.materials[0].url='file',
    p=>p.pack.parts[0].segments=1000, p=>p.pack.parts[0].points[0][1]=Infinity,
    p=>p.pack.parts[0].copies=Array(90).fill({p:[0,0,0]}),
    p=>p.pack.parts[1].slot=10, p=>p.pack.parts[0].copies.push({p:[0,0,0],scale:30}),
  ]) {
    const params=tideClock();
    change(params);
    assert.equal(inspectAssembly(params).ok,false);
    assert.equal(validateSceneGeometry({nodes:[{kind:'box',params}]}).ok,false);
  }
  for (const [kind,params] of [['path',{width:0.12}],['scatter',{count:4}]]) {
    assert.equal(validateSceneGeometry({nodes:[{kind,params}]}).ok,false);
  }
});
