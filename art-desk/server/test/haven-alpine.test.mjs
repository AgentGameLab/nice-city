import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFile} from 'node:fs/promises';
import {moonLots} from '../../worlds/moon-bay/recipe.mjs';
import {moonBearing} from '../../src/haven/moon-sky.js';
import tour from '../../worlds/moon-bay/path.cjs';

const desk=new URL('../../',import.meta.url);
const html=await readFile(new URL('index.html',desk),'utf8');
const {imports}=JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
const hooks=registerHooks({resolve(name,context,next){
  const path=imports[name]??(name.startsWith('three/addons/')?
    imports['three/addons/']+name.slice('three/addons/'.length):null);
  return next(path?new URL(path,desk).href:name,context);
}});
const T=await import('three');
const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {makeRanges,bedrock}=await import('../../src/haven/ranges.js');
hooks.deregister();
const basin=[...moonLots().values()].flatMap(lot=>lot.ops)
  .find(op=>op.node?.params?.haven?.kind==='basin').node;

for(const tier of ['low','high'])test(tier+' mountain air follows hollows and clears the lunar disc',async t=>{
  t.mock.method(T.TextureLoader.prototype,'load',()=>new T.Texture());
  const hills=makeRanges(basin.params.haven.seed,tier);
  hills.position.fromArray(basin.transform.p);
  hills.position.y-=2.6;
  hills.updateMatrixWorld(true);
  assert.equal(hills.children.length,2);
  let faces=0;
  for(const child of hills.children) {
    const {material,geometry}=child;
    const {position,hollow}=geometry.attributes;
    assert.ok(material.outputNode.isNode && !material.fog);
    assert.equal(position.count,hollow.count);
    assert.ok(hollow.array.every(x=>x>=0 && x<=1.3));
    faces+=geometry.index.count/3;
  }
  assert.ok(faces<=(tier==='low'?57000:234000));
  if(tier==='high'){
    let i=0;
    for(const name of ['rock_face_01','mountainside']){
      const bytes=await readFile(new URL('assets/showcase/haven/'+name+'.glb',desk));
      const asset=await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer,'');
      const geo=bedrock(hills,asset.scene.children[0].geometry,++i,basin.params.haven.seed);
      const p=geo.attributes.position;
      for(const attr of Object.values(geo.attributes)){
        assert.equal(attr.count,p.count);
        assert.ok(attr.array.every(Number.isFinite));
      }
      assert.ok(geo.index.count>6000 && geo.index.array.every(k=>k<p.count));
      for(let k=0;k<p.count;k++)assert.ok(Math.hypot(p.getX(k),p.getZ(k))>=163);
      faces+=geo.index.count/3;
      hills.add(new T.Mesh(geo,new T.MeshBasicMaterial({side:T.DoubleSide})));
    }
    assert.ok(faces<343000);
  }
  const {position,hollow,color}=hills.children[0].geometry.attributes;
  let snow=0,rock=0,peakMist=0,high=0,basinMist=0,low=0;
  for(let i=0;i<position.count;i++) {
    const y=position.getY(i);
    if(y>55) {
      high++;
      snow+=Number(color.getY(i)>.55);
      rock+=Number(color.getY(i)<.35);
      peakMist+=hollow.getX(i);
    }
    if(y>0 && y<15) {
      low++;
      basinMist+=hollow.getX(i);
    }
  }
  assert.ok(rock>high*.05 && snow>high*.05,'exposed stone and residual snow coexist');
  assert.ok(basinMist/low>peakMist/high+.2,'low air retains more moisture');
  const direction=moonBearing(T);
  const right=direction.clone().cross(new T.Vector3(0,1,0)).normalize();
  const up=right.clone().cross(direction);
  const ray=new T.Raycaster();
  for(const time of [55,57.5,60]) {
    const [eye]=tour.at(time);
    ray.ray.origin.fromArray(eye);
    // Trace the centre and the four limbs with extra room for the glow.
    for(const [x,y] of [[0,0],[1,0],[-1,0],[0,-1],[0,1]]) {
      ray.ray.direction.copy(direction).addScaledVector(right,x*.03)
        .addScaledVector(up,y*.03).normalize();
      assert.equal(ray.intersectObject(hills,true).length,0);
    }
  }
  for(const child of hills.children) {
    child.material.dispose();
    child.geometry.dispose();
  }
  t.diagnostic(faces+' triangles, '+hills.children.length+' landscape batches');
});
