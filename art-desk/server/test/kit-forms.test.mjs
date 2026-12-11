import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import * as THREE from '../../vendor/three/build/three.core.js';
import { createKit } from '../../src/kit/index.js';

const hooks=registerHooks({resolve(specifier,context,next){return next(specifier==='three'?new URL('../../vendor/three/build/three.core.js',import.meta.url).href:specifier,context);}});
const {mergeGeometries}=await import('../../vendor/three/addons/utils/BufferGeometryUtils.js');
hooks.deregister();
const kit=createKit({THREE,mergeGeometries});
const context={THREE,kit};

function inspect(root) {
  const bounds=new THREE.Box3().setFromObject(root), hash=createHash('sha256');
  let triangles=0;
  assert.ok(Math.abs(bounds.min.y)<1e-4,`base is at ${bounds.min.y}`);
  root.traverse(mesh=>{
    if(!mesh.isMesh)return;
    const {geometry}=mesh, {position,normal,uv}=geometry.attributes;
    for(const attribute of [position,normal,uv]){
      assert.equal(attribute.count,position.count);
      assert.ok(attribute.array.every(Number.isFinite));
      hash.update(new Uint8Array(attribute.array.buffer,attribute.array.byteOffset,attribute.array.byteLength));
    }
    if(geometry.index) assert.ok(geometry.index.array.every(index=>index<position.count));
    if(mesh.isInstancedMesh)hash.update(new Uint8Array(mesh.instanceMatrix.array.buffer));
    triangles+=(geometry.index?.count??position.count)/3*(mesh.isInstancedMesh?mesh.count:1);
  });
  assert.ok(triangles>0&&triangles<=60000,`triangles=${triangles}`);
  return {hash:hash.digest('hex'),triangles};
}
for(const id of ['obelisk','armillary','tholos','flacon','procedural-form'])test(`${id}: ground origin, valid geometry, budget and deterministic output`,async(t)=>{
  const module=await import(`../../src/objects/${id}.js`);
  const params=Object.fromEntries(module.PARAMS.map(param=>[param.key,structuredClone(param.default)]));
  const start=performance.now(), first=module.build(params,context), elapsed=performance.now()-start;
  const result=inspect(first);
  assert.deepEqual(inspect(module.build(params,context)),result);
  assert.ok(module.footprint(params,context)>0);
  t.diagnostic(`${result.triangles} triangles, ${elapsed.toFixed(2)} ms`);
});
test('form graph rejects unknown shapes and supports every allowed op',()=>{
  assert.throws(()=>kit.forms.graph([{op:'constructor'}]),/Invalid/);
  assert.throws(()=>kit.forms.graph([{op:'box',height:'4'}]),/Invalid/);
  inspect(kit.forms.graph([
    ...['block','shaft','ring','box','cyl','sphere'].map(op=>({op})),
    {op:'lathe',profile:[[.1,0],[.4,1]],faceted:true},
    {op:'tube',points:[[0,0,0],[1,1,0],[1,1,1]]},
  ]));
});
