import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { createServer } from '../server.mjs';
import { approachingReturns, currentSeat, createLifeClient, leasePlan, slotChoice, vicinity } from '../../src/ugc/life-state.js';

import { LIFE_ACTIONS, LIFE_LIMITS } from '../../tools/wishdesk-contract.mjs';

const url = new URL('../../vendor/three/build/three.core.js',import.meta.url).href;
registerHooks({resolve(specifier, context, next) {
  if (specifier === 'three') return {url,shortCircuit:true};
  return next(specifier,context);
}});
const THREE = await import('three');
const {displayPlan, handTransform, seatTransform} = await import('../../src/ugc/life-scene.js');
const {buildHumanAvatar} = await import('../../src/play/human-avatar.js');
test('warm portable light follows the actual hand inside the shared low-tier budget',async()=>{
  const {createLightPool} = await import('../../src/render/light-pool.js');
  const scene = new THREE.Scene(), root = new THREE.Group(), group = new THREE.Group();
  scene.add(root);
  root.add(group);
  const pool = createLightPool(scene);
  const mobileLights = new Map([['lamp',{group,color:'#ffc049',intensity:1,height:.3}]]);
  const tier = {maxLocalLights:1,maxShadowLights:0};
  const runtime = {mobileLights,nodes:new Map()};
  const stats = pool.update(runtime,null,tier);
  assert.equal(stats.active,1);
  assert.equal(stats.shadowCasters,0);
  const bulb = scene.children.find(l=>l.isPointLight && l.visible);
  group.position.set(4,2,-1);
  pool.trackMobile();
  assert.deepEqual(bulb.position.toArray(),[4,2.3,-1]);
  root.removeFromParent();
  pool.trackMobile();
  assert.equal(bulb.intensity,0);
  mobileLights.clear();
  assert.equal(pool.update(runtime,null,tier).active,0);
  pool.dispose();
});
const hold = {pose:'hold',id:'hand',p:[0,.15,0],r:[0,90,0],cap:1};
const sit = {...hold,pose:'sit',p:[0,.5,0]};
const slot = {id:'ledge',policy:'open',p:[0,1,0],size:[1,1,1],max:1,accepts:['hold']};
const box = (id,meta) => ({op:'add',node:{id,kind:'box',name:id,params:{size:[.2,.3,.2]},
  transform:{p:[3,16,3]},meta:{workId:id,...meta}}});
const slug = 'harbor-test';
const context = {slug,owner:()=> 'writer',revision:()=>1,failure:()=>{},changed:()=>{}};
const caps = {ok:true,data:{life:{actions:LIFE_ACTIONS,limits:LIFE_LIMITS}}};
const response = (items=[]) => ({ok:true,data:{items,serverTime:Date.now()}});
const version = {runtimeEpoch:'a',stateRev:1,subjectRev:1,generation:'a',policyVer:1};

test('W7 uses the public protocol: two owners compete, release and recover a carried item after consent and recall',async t=>{
  let offset=0;
  const store = createUgcStore({now:()=>Date.now()+offset,privateBetaLock:false,allowDemoLogin:true});
  const login = userId=>store.demoLogin({userId}).token;
  const a = login('writer'), b = login('visitor');
  const owner = store.resolvePrincipalFromToken(a), guest = store.resolvePrincipalFromToken(b);
  store.createWorld({slug,ownerUserId:owner.userId,mode:'open'});
  const ops = [box('cup',{grips:[hold]}),box('bench',{grips:[sit]}),box('host',{slots:[slot]})];
  store.commitOps({worldSlug:slug,principal:owner,requestId:'add',ops});
  const server = await createServer({publicMode:true,ugcStore:store,vaultSink:{}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections()}));
  const errors=[], events=[];
  function connect(token) {
    return createLifeClient({...context,owner:()=>token && store.resolvePrincipalFromToken(token).userId,
      failure:code=>errors.push(code),
      onReturn:receipts=>events.push(receipts),
      request:async (url,opts={})=>{
        const res = await fetch('http://127.0.0.1:'+server.address().port+url,{...opts,headers:{
          ...opts.headers,'content-type':'application/json',...(token && {authorization:'Bearer '+token}),
        }});
        const data = await res.json();
        return {ok:res.ok,data,status:res.status,errorCode:data.error?.code};
      }});
  }
  const me=connect(a), other=connect(b), spectator=connect(null);
  const refresh = ()=>Promise.all([me,other,spectator].map(c=>c.refresh(['c_0_0'])));
  const row = (c,id)=>c.state.rows.get(id);
  const send = (c,id,kind,args)=>c.act(row(c,id),kind,args);
  const seat = {gripId:sit.id};
  await refresh();
  assert.equal(row(spectator,'cup').actions.length,0);
  assert.ok(await send(me,'bench','world.grip',seat));
  assert.equal(await send(other,'bench','world.grip',seat),false);
  assert.deepEqual(errors,['life-changed']);
  await refresh();
  assert.ok(currentSeat(me.state.rows,me.serverNow()));
  assert.equal(currentSeat(other.state.rows,other.serverNow()),null);
  assert.ok(await send(me,'bench','world.release',seat));
  await refresh();
  assert.ok(await send(other,'bench','world.grip',seat));
  assert.ok(await send(me,'cup','item.take'));
  await refresh();
  assert.equal(row(spectator,'cup').item.location,'away');
  assert.deepEqual(spectator.state.personal,[]);
  const host = row(me,'host');
  assert.ok(await send(me,'cup','item.place',{slotId:slot.id,targetNodeId:'host',targetExpected:host.expected}));
  await refresh();
  assert.equal(row(spectator,'host').slots[0].contents[0].nodeId,'cup');
  assert.ok(await send(me,'cup','item.gift',{to:guest.userId}));
  await refresh();
  assert.ok(await send(other,'cup','item.accept'));
  await refresh();
  const instance = other.state.personal.find(id=>id.startsWith('instance_'));
  assert.ok(instance);
  assert.ok(await send(other,instance,'item.take'));
  await refresh();
  assert.equal(row(other,instance).item.held,true);
  assert.equal(row(spectator,instance),undefined);
  assert.ok(await send(me,instance,'item.revoke'));
  await refresh();
  assert.equal(row(other,instance),undefined);
  assert.equal(row(me,'cup').item.location,'storage');
  assert.ok(await send(me,'cup','item.take'));
  await refresh();
  assert.ok(await send(me,'cup','item.return'));
  await refresh();
  assert.equal(row(spectator,'cup').item.location,'home');

  offset+=LIFE_LIMITS.cooldownHours*3600000;
  await refresh();
  assert.ok(await send(me,'cup','item.lend',{to:guest.userId,ttlSec:120}),errors.join());
  await refresh();
  assert.ok(await send(other,'cup','item.accept'));
  await refresh();
  const due=row(other,'cup').item.loanUntil;
  assert.deepEqual(approachingReturns(other.state,due-60001,60),[]);
  assert.deepEqual(approachingReturns(other.state,due-60000,60),['cup']);
  assert.deepEqual(approachingReturns(other.state,due-10,undefined),[]);
  assert.deepEqual(approachingReturns(other.state,due,60),[]);
  assert.deepEqual(approachingReturns(me.state,due-10,60),[]);
  offset+=121000;
  await refresh();
  const receipt=other.state.returns[0];
  assert.equal(receipt.returnedAt,due);
  assert.equal(receipt.workId,'cup');
  assert.equal(receipt.destination,'ownerStorage');
  assert.deepEqual(me.state.returns,[]);
  assert.deepEqual(spectator.state.returns,[]);
  await refresh();
  const rejoined=connect(b);
  await rejoined.refresh([]);
  assert.deepEqual(events,[[receipt]],'one online chime only, never on a fresh login');
  assert.deepEqual(rejoined.state.returns,[receipt]);
  assert.equal(await me.dismiss(receipt.id),false);
  assert.equal(await rejoined.dismiss(receipt.id),true);
  await refresh();
  assert.deepEqual(other.state.returns,[]);
  assert.equal(await other.dismiss(receipt.id),false);
});

test('only a current, world-scoped personal read can add or dismiss a return receipt',async()=>{
  let owner='writer', data, resolve;
  const receipt={id:'a'.repeat(24),returnedAt:100,nodeId:'cup',workId:'ceramics',destination:'ownerStorage'};
  const valid={serverTime:101,viewerId:owner,worldSlug:slug,items:[],returns:[receipt]};
  const c=createLifeClient({...context,owner:()=>owner,request:async(url,opts)=>{
    if (url.endsWith('capabilities')) return caps;
    if (opts.method==='POST') return new Promise(r=>{resolve=r;});
    if (url.includes('?')) return {ok:true,data:valid};
    return {ok:true,data};
  }});
  for (data of [{...valid,viewerId:'another'}, {...valid,worldSlug:'another'}, {...valid,returns:[]},
      {...valid,returns:[{...receipt,id:'../wrong'}]}, {items:[],serverTime:101,returns:[receipt]}]) {
    await c.refresh(['c_0_0']);
    assert.deepEqual(c.state.returns,[]);
    assert.equal(await c.dismiss(receipt.id),false);
  }
  data=valid;
  await c.refresh([]);
  const pending=c.dismiss(receipt.id);
  owner='another';
  data={...valid,viewerId:owner,returns:[]};
  await c.refresh([]);
  resolve({ok:true});
  assert.equal(await pending,false);
  assert.deepEqual(c.state.returns,[]);
});

test('an old account cannot restore a late pocket or submit an old consent, retry uses one exact request',async()=>{
  let who='writer', resolve;
  const posts=[];
  const row={nodeId:'cup',expected:version,actions:['item.gift'],slots:[],grips:[]};
  const old = new Promise(r=>{resolve=r;});
  const c=createLifeClient({...context,owner:()=>who,request:async(url,opts)=>{
    if (url.endsWith('capabilities')) return caps;
    if (url.endsWith('act')) {
      posts.push(opts);
      return posts.length===1 ? {offline:true} : {ok:true};
    }
    if (who==='writer') return old;
    return response([row]);
  }});
  const pending=c.refresh([]);
  await new Promise(setImmediate);
  who=null;
  c.reset();
  resolve(response([row]));
  await pending;
  assert.equal(c.state.rows.size,0);
  assert.equal(await c.act(row,'item.gift',{to:'a'}),false);
  who='visitor';
  await c.refresh([]);
  assert.equal(await c.act({...row,expected:{...version,stateRev:0}},'item.gift',{to:'a'}),false);
  assert.equal(posts.length,0);
  assert.ok(await c.act(row,'item.gift',{to:'writer'}));
  assert.equal(posts.length,2);
  assert.deepEqual(posts[0],posts[1]);
  const body=JSON.parse(posts[0].body);
  assert.equal(body.requestId,posts[0].headers['Idempotency-Key']);
  assert.deepEqual(body.args,{nodeId:'cup',to:'writer'});
});

test('lease renews at 30s, idle releases, revoked and expired seats do not renew',()=>{
  const now = 1_800_000_000_000;
  const grip={...sit,mine:true,until:now+90000,idleUntil:now+900000};
  const row={grips:[grip],actions:['world.release']};
  const rows=new Map([['chair',row]]);
  const seat=currentSeat(rows,now);
  assert.equal(leasePlan(seat,now+29999,now),null);
  assert.deepEqual(leasePlan(seat,now+30000,now),{kind:'world.grip',renew:true});
  assert.deepEqual(leasePlan(seat,now+30000,now+1000),{kind:'world.grip',renew:false});
  assert.deepEqual(leasePlan(seat,now+30000,now-870000),{kind:'world.release'});
  assert.equal(currentSeat(rows,now+90000),null);
  row.actions=[];
  assert.equal(currentSeat(rows,now),null);
});

test('an unavailable inventory drops equipped models and a new read recovers only the latest rights',async()=>{
  let offline=false;
  const item={nodeId:'cup',expected:version,grips:[hold],slots:[],item:{held:true},actions:['item.place']};
  const session=createLifeClient({...context,request:async url=>{
    if (url.endsWith('capabilities')) return caps;
    return offline ? {offline:true} : response([structuredClone(item)]);
  }});
  await session.refresh([]);
  const old=session.state.rows.get('cup');
  assert.equal(old.item.held,true);
  offline=true;
  await session.refresh([]);
  assert.ok(session.state.unavailable);
  assert.equal(session.state.rows.size,0);
  assert.equal(await session.act(old,'item.place'),false);
  offline=false;
  item.actions=[];
  item.item.held=false;
  item.expected={...version,stateRev:2};
  await session.refresh([]);
  assert.equal(session.state.rows.get('cup').item.held,false);
  assert.equal(await session.act(old,'item.place'),false);
});

test('only valid server rights allow placing, and an exact private approval proof is required',async()=>{
  const host={nodeId:'shelf',actions:['slot.request'],slots:[],expected:version};
  const node = box('cup',{grips:[hold]}).node;
  const row={nodeId:'cup',actions:['item.place'],item:{held:true}};
  const s={...slot,used:0,policy:'approve',mine:false,rights:[],contents:[]};
  const choice=()=>slotChoice(host,s,row,node,0);
  assert.equal(choice().kind,'slot.request');
  s.rights=[{until:1000,targetNodeId:'b',pending:true}];
  assert.equal(choice().error,'fact-pendingApproval');
  s.rights[0].pending=false;
  assert.equal(choice().error,'fact-keyOnly');
  s.rights[0].targetNodeId='cup';
  assert.equal(choice().kind,'item.place');
  row.item.loanUntil=500;
  assert.equal(choice().error,'fact-noPermission');
  s.mine=true;
  assert.equal(choice().kind,'item.place');
  s.size=[.1,.1,.1];
  assert.equal(choice().error,'life-tooLarge');
  host.actions=['slot.grant'];
  host.slots=[{...s,rights:[{targetNodeId:'private',pending:true,to:'guest',targetExpected:version}]}];
  const c=createLifeClient({...context,request:async url=>url.endsWith('capabilities')?caps:response([host])});
  await c.refresh([]);
  const args={to:'guest',slotId:s.id,targetNodeId:'private',targetExpected:version};
  assert.equal(await c.act(host,'slot.grant',{...args,to:'other'}),false);
  assert.ok(await c.act(host,'slot.grant',args));
});

test('visual projection anchors hand and seat at local rotations, has bent knees and no displaced duplicate',()=>{
  const body=buildHumanAvatar({mode:'solid'}), api=body.userData.avatarApi;
  const bench = new THREE.Group(), cup = new THREE.Group();
  bench.position.set(3,5,7);
  bench.rotation.y=Math.PI/2;
  bench.scale.setScalar(2);
  const transform=seatTransform({group:bench,json:{id:'bench'}},sit);
  assert.deepEqual(transform.position.toArray(),[3,6,7]);
  for (const pose of ['sit','lie','lean','standing']) {
    api.setPose(pose);
    api.update(.016,1,{speed:1,reducedMotion:true,holding:true});
    assert.equal(api.getConfig().pose,pose);
    assert.equal(body.getObjectByName('knee').rotation.x>1,pose==='sit');
    cup.scale.setScalar(.5);
    handTransform(body,cup,hold);
    const expected=api.socket('hold').localToWorld(new THREE.Vector3(0,-.49,.04));
    assert.ok(cup.localToWorld(new THREE.Vector3(...hold.p)).distanceTo(expected)<1e-8);
  }
  const node=box('cup',{grips:[hold]}).node;
  node.meta.subjectRev=1;
  const nodes=new Map([['cup',{json:node,group:cup}]]);
  const row={nodeId:'cup',workId:'cup',item:{held:true,location:'pocket'},expected:version,grips:[hold]};
  const rows=new Map([['cup',row]]);
  const equip={id:'cup',pose:'hold'};
  assert.equal(displayPlan(nodes,rows,equip,0).size,1);
  row.item.held=false;
  assert.equal(displayPlan(nodes,rows,equip,0).size,0);
  assert.deepEqual(vicinity(nodes,{mode:'walk',x:3,z:4}).nearby,['cup']);
  assert.deepEqual(vicinity(nodes,{mode:'walk',x:100,z:100}).nearby,[]);
  api.dispose();
});
