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
