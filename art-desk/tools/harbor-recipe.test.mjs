import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import * as T from '../vendor/three/build/three.webgpu.js';
import {harborLots, dressFurniture} from './harbor-recipe.mjs';
import {HAVEN_CAPABILITIES, LIFE_LIMITS, inspectAssembly, validateSceneGeometry} from './wishdesk-contract.mjs';
import {readSky,skyImage} from '../src/haven/daylight.js';
import {buildQuay,buildBridge,buildRelic,buildBoat,bridgeHeight,quayDeck} from '../src/haven/harbor.js';
import { unload } from '../src/haven/deliveries.js';
import {buildTideway} from '../src/haven/tideway-mesh.js';
import {buildBotany} from '../src/haven/botany.js';
import {buildArchitecture} from '../src/haven/architecture.js';
import {hearthSmoke,stackMouth} from '../src/haven/hearth-smoke.js';
import {tidalStone} from '../src/haven/surfaces.js';

test('quays share the stone graph without sharing the tide or material',()=>{
  const create=()=>{
    const quay=new T.Group();
    const stone=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial({map:new T.Texture()}));
    stone.name='quay-stone';
    quay.add(stone);
    tidalStone(T,quay);
    return {quay,stone};
  };
  const a=create(), b=create();
  a.quay.userData.waterline(.64);
  b.quay.userData.waterline(2.7);
  a.quay.userData.waterline(NaN);
  assert.equal(a.stone.userData.tidalLevel.height,.64);
  assert.equal(b.stone.userData.tidalLevel.height,2.7);
  assert.notEqual(a.stone.material,b.stone.material);
  assert.notEqual(a.stone.material.map,b.stone.material.map);
  assert.ok(a.stone.material.colorNode);
  assert.equal(a.stone.material.colorNode,b.stone.material.colorNode);
});

const nodes=Array.from(harborLots().values()).flatMap(l=>l.ops.map(o=>o.node));
const surface=(_,options)=>new T.MeshStandardMaterial(options);
const builders={quay:buildQuay,bridge:buildBridge,relic:buildRelic,basin:buildRelic,boat:buildBoat,
  grove:buildBotany,garden:buildBotany,crag:buildBotany,
  lodge:buildArchitecture,house:buildArchitecture,spire:buildArchitecture};

test('sails share only the weave and retire it after the last boat',()=>{
  const three={...T};
  const sail=seed=>buildBoat(three,{kind:'boat',seed,tint:'#854032'},surface).getObjectByName('boat-linen');
  const a=sail(121),b=sail(133),map=a.material.map;
  assert.equal(b.material.map,map);
  assert.notEqual(a.material,b.material);
  assert.notEqual(a.geometry,b.geometry);
  let releases=0;
  map.addEventListener('dispose',()=>releases++);
  a.material.dispose();
  a.material.dispose();
  assert.equal(releases,0);
  assert.equal(b.material.map,map);
  b.material.dispose();
  assert.equal(releases,1);
  const c=sail(121);
  assert.notEqual(c.material.map,map);
  assert.deepEqual(c.material.map.image.data,map.image.data);
  c.material.dispose();
});

test('second-edition furniture is portable and does not rewrite legacy poses or parcels',()=>{
  const next=dressFurniture(harborLots());
  const current=[...next.values()].flatMap(l=>l.ops.map(o=>o.node));
  assert.equal(validateSceneGeometry({nodes:current},{enforceParcelBudget:true}).ok,true);
  for(const [i,node] of current.entries()){
    const original=nodes[i];
    if(!['bay_bench','bay_lantern'].includes(node.id)){
      assert.deepEqual(node,original);
      continue;
    }
    const checked=inspectAssembly(node.params);
    assert.equal(checked.ok,true);
    assert.deepEqual(node.meta,original.meta);
    assert.deepEqual(node.transform,original.transform);
    assert.deepEqual(node.params.size,original.params.size);
    assert.notDeepEqual(node.params.pack,original.params.pack);
    if(node.id==='bay_lantern'){
      assert.ok(checked.cost.triangles<=LIFE_LIMITS.itemTriangles);
      const grip=node.meta.grips[0].p;
      assert.ok(node.params.pack.parts.some(part=>part.form==='rail'&&
        part.points.some(p=>Math.hypot(...p.map((a,i)=>a-grip[i]))<.001)));
    }
  }
  assert.deepEqual(dressFurniture(next),dressFurniture(harborLots()));
});

test('a deferred sail resolves once at the latest time for draws and picks',()=>{
  const make=()=>buildBoat(T,{kind:'boat',seed:121,tint:'#4e684b'},surface);
  const eager=make(),late=make();
  const ref=eager.getObjectByName('boat-linen').geometry,mesh=late.getObjectByName('boat-linen');
  const {attributes:a,boundingSphere:bounds}=mesh.geometry;
  const p=new T.Vector3(),ray=new T.Raycaster(new T.Vector3(12,3,0),new T.Vector3(-1,0,0));
  for(const t of [1.4,93.81,92.63,.55,1.81]){
    const version=a.position.version;
    eager.userData.havenTick(t);
    late.userData.havenTick(t-.097,true);
    late.userData.havenTick(t,true);
    assert.equal(a.position.version,version);
    if(t<1)ray.intersectObject(mesh,false);
    else mesh.onBeforeRender();
    assert.equal(a.position.version,version+1);
    mesh.onBeforeRender();
    assert.equal(a.position.version,version+1);
    for(const key of ['position','color','normal'])assert.deepEqual(a[key].array,ref.attributes[key].array);
    for(let i=0;i<a.position.count;i++)assert.ok(bounds.containsPoint(p.fromBufferAttribute(a.position,i)));
  }
});

test('grass roots stay on the raised bed and off intact paving',()=>{
  const cast=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0),0,.5);
  for(const seed of [317,726,836]){
    const root=buildBotany(T,{kind:'garden',seed,tint:'#88a655'},surface);
    const soil=root.getObjectByName('strata');
    const {position,flex}=root.getObjectByName('foliage').geometry.attributes;
    let roots=0;
    for(let i=0;i<position.count;i++){
      if(flex.getX(i)||position.getY(i)>.00001)continue;
      roots++;
      cast.ray.origin.set(position.getX(i),.5,position.getZ(i));
      const hit=cast.intersectObject(soil,false)[0];
      assert.ok(hit?.point.y>.003,'exposed grass foot '+seed+' '+i);
    }
    assert.ok(roots>100);
  }
});

test('the two runs of haulage line turn around the same capstan as the skiff heels',()=>{
  const root=buildTideway(T,{kind:'tideway',seed:19,tint:'#817364'},surface);
  const {boat,move,setLevel}=root.userData.passage;
  const cable=root.getObjectByName('skiff-haulage');
  const {position}=cable.geometry.attributes;
  for(const level of [1.47,2.41,3.85]){
    setLevel(level);
    for(const t of [.25,2.38,3.67]){
      move(Math.sin(t)*2.7,t,false,1.95);
      const inverse=boat.matrix.clone().invert(),p=new T.Vector3();
      const touched=new Set();
      for(let i=0;i<position.count;i++){
        p.fromBufferAttribute(position,i).applyMatrix4(inverse);
        const r=Math.hypot(p.x-.641,p.z);
        if(r<.074||r>.109||Math.abs(p.y-.5085)>.017)continue;
        touched.add(Math.floor((Math.atan2(p.z,p.x-.641)+Math.PI)*4/Math.PI)%8);
      }
      assert.equal(touched.size,8);
    }
  }
});

test('exhaust follows the placed chimney, has a fixed cost and leaves no traces after removal',()=>{
  const scene=new T.Scene(),district=new T.Group(),house=new T.Group();
  scene.add(district,house);
  district.position.set(-34,5,7);
  house.position.set(8,4,-8);
  house.rotation.y=.63;
  house.scale.setScalar(1.24);
  const lodge=buildArchitecture(T,{kind:'lodge',seed:4931,tint:'#394841'},surface);
  house.add(lodge);
  const smoke=hearthSmoke(T,district),batch=district.children[0];
  const foreign=new T.Group();
  scene.add(foreign);
  for(const outlet of ['shop',{at:[5,6,7],phase:3}]){
    foreign.userData.outlet=outlet;
    smoke.attach(foreign);
  }
  smoke.tick(2,false);
  assert.equal(batch.count,0);
  const hidden=new T.Group();
  hidden[stackMouth]=lodge[stackMouth];
  hidden.visible=false;
  scene.add(hidden);
  for(let i=0;i<8;i++)smoke.attach(hidden);
  smoke.attach(lodge);
  smoke.tick(2,false);
  assert.ok(batch.count>0);
  const first=batch.instanceMatrix.array.slice();
  const mouth=lodge.localToWorld(new T.Vector3(...lodge[stackMouth].at));
  const p=new T.Vector3(),mat=new T.Matrix4();
  let distance=Infinity;
  for(let i=0;i<batch.count;i++){
    batch.getMatrixAt(i,mat);
    distance=Math.min(distance,district.localToWorld(p.setFromMatrixPosition(mat)).distanceTo(mouth));
  }
  assert.ok(distance<.2);
  smoke.tick(3,false);
  assert.notDeepEqual(batch.instanceMatrix.array,first);
  smoke.tick(2,true);
  assert.deepEqual(batch.instanceMatrix.array,first);
  house.visible=false;
  smoke.tick(4,false);
  assert.equal(batch.count,0);
  house.visible=true;
  for(let i=0;i<50;i++)smoke.attach(lodge);
  smoke.tick(4,false);
  assert.equal(batch.count,batch.instanceMatrix.count);
  smoke.clear();
  smoke.tick(5,false);
  assert.equal(batch.count,0);
  smoke.dispose();
  assert.equal(district.children.length,0);
});

test('water under the rotated cutter drives both the wash and the weighted hull at author scale',()=>{
  const root=buildBoat(T,{kind:'boat',seed:8,tint:'#394841'},surface);
  const berth=new T.Group();
  berth.add(root);
  berth.scale.setScalar(.74);
  berth.position.set(-8,1.3,6.8);
  berth.rotation.y=Math.PI/2;
  const hull=root.getObjectByName('cutter-waterline');
  const wash=root.getObjectByName('boat-wash').geometry.attributes.position;
  const sites=[];
  const at=fn=>{
    sites.length=0;
    if(fn)root.userData.react('cutter',null,1.25,(x,z,lag)=>{
      sites.push([x,z,lag]);
      return fn(x,z);
    });
    root.userData.havenTick(1.25);
    return [hull.position.y,wash.getY(1),hull.rotation.x,hull.rotation.z];
  };
  const dry=at(),flat=at(()=>0),tall=at(()=>.13);
  for(let j=0;j<2;j++)assert.ok(Math.abs(.74*(tall[j]-flat[j])-.13)<1e-6);
  assert.deepEqual(flat.slice(2),tall.slice(2));
  const centre=hull.getWorldPosition(new T.Vector3());
  assert.ok(sites.some(([x,z,lag])=>lag>0&&Math.hypot(centre.x-x,centre.z-z)<1e-6));
  assert.ok(sites.some(([,,lag])=>lag===0));
  const slope=at((x,z)=>.045*x+.036*z);
  assert.ok(slope[2]<flat[2]-.03 && slope[3]<flat[3]-.018);
  berth.visible=false;
  at(()=>.13);
  assert.equal(sites.length,0);
  berth.visible=true;
  assert.deepEqual(at(),dry);
  assert.deepEqual(at(()=>.13),tall);
});

test('cutter shares its sail panels, keeps trim continuous and only rebuilds wash in motion',()=>{
  const root=buildBoat(T,{kind:'boat',seed:8,tint:'#394841'},surface);
  const {havenTick,waterline,lights:[lamp]}=root.userData;
  const hull=root.getObjectByName('cutter-waterline');
  const verifySocket=()=>{
    const p=new T.Vector3(0,1.889,2.881).applyMatrix4(hull.matrix);
    assert.ok(Math.hypot(p.x-lamp.x,p.y-lamp.y,p.z-lamp.z)<1e-6);
    assert.equal(lamp.moving,true);
  };
  const wash=root.getObjectByName('boat-wash'),rope=root.getObjectByName('boat-painter');
  const {position,color}=wash.geometry.attributes;
  const sail=root.getObjectByName('boat-linen').geometry;
  assert.ok(sail.attributes.position.count<sail.index.count/4);
  const {position:p,normal:n}=sail.attributes;
  for(const t of [.27,1.42,12.315]){
    const before=position.version;
    havenTick(t);
    assert.equal(position.version,before+1);
    const generation=color.version;
    waterline(1.21);
    verifySocket();
    const high=lamp.y;
    const tied=rope.geometry.attributes.position.version;
    waterline(1.21);
    assert.equal(rope.geometry.attributes.position.version,tied);
    waterline(-.4);
    verifySocket();
    assert.ok(Math.abs(high-lamp.y-1.61)<1e-6);
    assert.equal(wash.position.y,-.4);
    assert.equal(rope.geometry.attributes.position.version,tied+1);
    assert.equal(position.version,before+1);
    assert.equal(color.version,generation);
    assert.ok(rope.geometry.boundingSphere.radius>0);
    const seams=new Map();
    for(let i=0;i<p.count;i++){
      const uv=sail.attributes.uv;
      const face=i<sail.index.getX(sail.index.count/2)?0:1;
      const key=[face,uv.getX(i),uv.getY(i)].join('/');
      const values=[p.getX(i),p.getY(i),p.getZ(i),n.getX(i),n.getY(i),n.getZ(i)];
      if(seams.has(key))assert.deepEqual(values,seams.get(key));
      else seams.set(key,values);
      assert.ok(Math.abs(Math.hypot(...values.slice(3))-1)<1e-5);
    }
    assert.ok(seams.size<p.count);
  }
});

test('public finishes are capabilities, never network or local file paths',()=>{
  const ops=dressFurniture(harborLots()).get('p_0_1').ops;
  for(const [id,finish] of [['bay_lantern','wick'],['bay_bench','wood']]){
    const {params}=ops.find(o=>o.node.id===id).node;
    const material=params.pack.materials.find(m=>m.finish===finish);
    assert.ok(material);
    assert.equal(inspectAssembly(params).ok,true);
    for(const value of ['https://example.org','file:///material','stone.jpg',null,{}]){
      material.finish=value;
      assert.equal(inspectAssembly(params).code,'PACK_MATERIAL');
    }
  }
});

test('bridge lantern has a shaded core, a separate shell and exposed metal trim',()=>{
  const bridge=buildBridge(T,{kind:'bridge',seed:9},surface);
  const shade=bridge.getObjectByName('bridge-lit').geometry.attributes.color;
  const levels=new Set(Array.from({length:shade.count},(_,i)=>shade.getX(i)));
  assert.ok(levels.size>=4);
  assert.ok(bridge.getObjectByName('bridge-glass').material.transparent);
  assert.ok(bridge.getObjectByName('bridge-brass').material.roughnessMap);
  assert.equal(typeof buildQuay(T,{kind:'quay',seed:8},surface).userData.havenTick,'function');
});

test('harbor: each plot can publish independently and the combined snapshot fits',()=>{
  for (const lot of [...harborLots().values(),null]) {
    const chosen=lot?lot.ops.map(op=>op.node):nodes;
    const report=validateSceneGeometry({nodes:chosen},{enforceParcelBudget:true});
    assert.equal(report.ok,true,JSON.stringify(report.errors.slice(0,4)));
  }
  assert.equal(new Set(nodes.map(n=>n.id)).size,nodes.length);
  assert.deepEqual(new Set(nodes.map(n=>n.params.haven?.kind).filter(Boolean)),new Set(Object.keys(builders)));
});

test('harbor: finite mesh attributes and actual resource usage for every authored recipe',()=>{
  for(const {id,params:{haven:h}} of nodes) {
    if(!h)continue;
    const cost=HAVEN_CAPABILITIES.components[h.kind];
    const root=builders[h.kind](T,h,surface);
    root.userData.havenTick?.(1/60);
    let tris=0,draws=0;
    root.traverse(o=>{
      if(!o.isMesh)return;
      const g=o.geometry;
      for(const [key,a] of Object.entries(g.attributes))assert.ok(a.array.every(Number.isFinite),id+' '+key);
      const n=(g.index?.count||g.attributes.position.count)/3;
      tris+=n*(o.isInstancedMesh?o.count:1);
      draws+=Math.max(1,g.groups.length);
      if(h.kind==='quay'){
        const bounds=new T.Box3().setFromObject(o);
        for(const axis of ['x','z']){
          assert.ok(bounds.min[axis]>=-8.001 && bounds.max[axis]<=8.001,id+' '+o.name+' '+axis);
        }
      }
    });
    assert.ok(tris>0 && tris<=cost.triangles,id+' triangles '+tris);
    assert.ok(draws<=cost.drawCalls,id+' draws '+draws);
  }
});

test('delivered cargo fits actual recipe limits, including the shuttered shop',()=>{
  const stock=new Map();
  for(const key of ['wine_barrel_01','wooden_crate_02','antique_ceramic_vase_01','brass_vase_01']){
    const path=new URL('../assets/showcase/haven/'+key+'.glb',import.meta.url);
    const data=readFileSync(path);
    const src=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
    assert.equal(src.meshes.length,1);
    assert.equal(src.meshes[0].primitives.length,1);
    const p=src.meshes[0].primitives[0],pos=src.accessors[p.attributes.POSITION];
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute([...pos.min,...pos.max],3));
    geometry.setIndex(new T.Uint16BufferAttribute(new Uint16Array(src.accessors[p.indices].count),1));
    stock.set(key,{geometry,material:new T.MeshStandardMaterial()});
  }
  const seen=new Set();
  for(const kind of ['lodge','tideway','house'])for(const seed of kind==='house'?[0,2,3]:[4931]){
    const root=(kind==='tideway'?buildTideway:buildArchitecture)(T,{kind,seed,tint:'#a68c51'},surface);
    const list=unload(T,root,stock,kind,seed);
    for(const {mesh,hull} of list){
      seen.add(mesh.name);
      const b=new T.Box3().setFromObject(mesh);
      assert.ok(Math.abs(b.min.y-(hull?0:2.482))<.001);
      if(hull)assert.ok(hull.maxX<-.88||hull.minX>.39);
    }
    let tris=0,draws=0;
    root.traverse(o=>{
      if(!o.isMesh)return;
      tris+=(o.geometry.index||o.geometry.attributes.position).count/3*(o.isInstancedMesh?o.count:1);
      draws+=Math.max(1,o.geometry.groups.length);
    });
    const cap=HAVEN_CAPABILITIES.components[kind];
    assert.ok(tris<=cap.triangles&&draws<=cap.drawCalls);
  }
  assert.deepEqual(seen,new Set(stock.keys()));
});

test('harbor: both banks join the bridge and the shore cutouts cannot be walked',()=>{
  for (const z of [-8,8])assert.equal(bridgeHeight(z),4);
  assert.ok(bridgeHeight(0)>4);
  for(const [seed,sign] of [[4,1],[5,1],[6,1],[7,-1],[8,-1],[9,-1]]){
    assert.ok(quayDeck(seed,0,8*sign));
    assert.ok(quayDeck(seed,-7,5.58*sign));
    assert.ok(!quayDeck(seed,6,7*sign));
    assert.ok(quayDeck(seed,6,-7*sign));
  }
});

test('harbor: server visual signals affect only their bound work and are reversible',()=>{
  const root=buildRelic(T,{kind:'relic',tint:'#61faff',seed:16},surface);
  const r=root.userData;
  let t=0;
  const set=(key)=>{
    r.react('a',new Set([key]));
    for(let i=0;i<80;i++) r.havenTick(t+=.025);
    return r.lights[0].color.getHexString();
  };
  assert.equal(set('b/gold'),'61faff');
  const gem=root.getObjectByName('relic-lit');
  const blade=root.getObjectByName('relic-corolla').children[0];
  // Track the central rib on the front of each of sixteen two-sided
  // petals. The number of samples along the rib is a mesh detail.
  const pos=blade.geometry.attributes.position,skin=pos.count/(16*2);
  assert.ok(Number.isInteger(skin/3) && skin>=9);
  const point=i=>new T.Vector3().fromBufferAttribute(pos,i);
  const tip=i=>point(2*skin*i+skin-2),hinge=i=>point(2*skin*i+1);
  const folded=Array.from({length:16},(_,i)=>tip(i));
  const spans=folded.map((p,i)=>p.distanceTo(hinge(i)));
  assert.equal(set('a/gold'),'ffc344');
  assert.ok(gem.visible && gem.scale.equals(new T.Vector3(1,1,1)));
  assert.ok(tip(0).distanceTo(folded[0])>.14);
  for(let i=0;i<folded.length;i++){
    assert.ok(Math.abs(tip(i).distanceTo(hinge(i))-spans[i])<1e-5);
    assert.ok(point(2*skin*i+3).distanceTo(point(2*skin*i+3+skin))>.0001);
  }
  // Check the complete swing against the innermost gold ring at full bloom.
  const corolla=blade;
  const center=new T.Vector3(0,1.36,0), v=new T.Vector3();
  let reach=0;
  for(let i=0;i<180;i++){
    r.havenTick(t+=1/24);
    corolla.updateWorldMatrix(true,false);
    for(let j=0;j<pos.count;j++)reach=Math.max(reach,
      v.fromBufferAttribute(pos,j).applyMatrix4(corolla.matrixWorld).distanceTo(center));
  }
  assert.ok(reach>.32 && reach<.46,String(reach));
  assert.equal(set('a/blue'),'6c93ff');
  assert.equal(set('a/seed'),'61faff');
  for(let i=0;i<folded.length;i++)assert.ok(folded[i].distanceTo(tip(i))<.001);
});

test('harbor: shipped files match the CC0 inventory and the sky decoder rejects truncated data',()=>{
  const home=new URL('../assets/showcase/haven/',import.meta.url);
  const manifest=JSON.parse(readFileSync(new URL('../docs/haven-sources.json',import.meta.url),'utf8'));
  assert.equal(manifest.license,'CC0-1.0');
  assert.deepEqual(readdirSync(home).sort(),manifest.assets.map(a=>a.file).sort());
  for(const item of manifest.assets){
    const data=readFileSync(new URL(item.file,home));
    assert.equal(createHash('sha256').update(data).digest('hex'),item.sha256,item.file);
    if(item.file.endsWith('.hdr')){
      const {data: rgbe}=readSky(data);
      assert.equal(rgbe.length,2048*1024*4);
      const gain=1.23, texture=skyImage(T,data,gain);
      const pixels=texture.image.data;
      for(let i=0;i<rgbe.length;i+=4){
        const scale=gain*Math.pow(2,rgbe[i+3]-136);
        for(let c=0;c<3;c++){
          if(pixels[i+c]!==T.DataUtils.toHalfFloat(Math.min(rgbe[i+c]*scale,35)))
            assert.fail('sky channel mismatch at '+(i+c));
        }
        if(pixels[i+3]!==0x3c00)assert.fail('sky alpha mismatch at '+i);
      }
      texture.dispose();
      assert.throws(()=>readSky(data.subarray(0,800)));
    }
  }
});
