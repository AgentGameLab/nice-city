import './isolate-state.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { once } from 'node:events';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server.mjs';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { ACTION_LIMITS } from '../lib/gai-machine.mjs';

const slug='shared-chime';
const chime={
  initial:'quiet',
  states:[{id:'quiet',on:{strike:'ring',kindle:'quiet'}},{id:'ring',on:{mute:'quiet',kindle:'ring'}}],
};
const chorus={event:'kindle',goal:7};
const install=(machine={...chime,chorus},id='bell')=>({op:'add',node:{
  id,kind:'box',transform:{p:[6,15,6]},meta:{workId:'tune',machine},
}});

function fixture({snapshotPath,reload=false,tickStep=60}={}){
  let seq=0, now=1_830_000_000_000;
  const store=createUgcStore({allowDemoLogin:true,privateBetaLock:false,snapshotPath,now:()=>now});
  const login=userId=>store.resolvePrincipalFromToken(store.demoLogin({userId}).token);
  const maker=login('maker');
  if(!reload)store.createWorld({slug,mode:'open',ownerUserId:maker.userId});
  function delegate(owner,scopes=['play.act'],worldSlug=slug){
    const {deviceCode,userCode}=store.createDeviceCode({scopes});
    store.approveDeviceCode({userCode,ownerUserId:owner.userId,worldSlug,scopes});
    return store.resolvePrincipalFromToken(store.exchangeDeviceToken({deviceCode}).accessToken);
  }
  const publish=(...ops)=>store.commitOps({worldSlug:slug,principal:maker,requestId:'publish-'+(++seq),ops});
  const menu=(id='bell')=>JSON.parse(store.getMachineMenuEncoded(slug,id,null).buffer).items[0];
  const request=(event='kindle',id='bell')=>({kind:'world.interact',requestId:'play-'+(++seq),
    expected:menu(id).expected,args:{nodeId:id,event}});
  function act(actor,input=request()){
    now+=tickStep;
    return store.interactMachine(slug,actor,input,input.requestId,Buffer.byteLength(JSON.stringify(input)));
  }
  return {store,login,delegate,publish,menu,request,act,advance:ms=>{now+=ms}};
}

test('chorus counts an owner once across grants, keeps the chosen note, and replays only identical requests',()=>{
  const {login,delegate,publish,menu,act,request}=fixture();
  publish(install(),install(chime,'solo'));
  const visitor=login('traveller'), a=delegate(visitor), b=delegate(visitor);
  assert.notEqual(a.agentId,b.agentId);
  assert.equal(menu().chorus.count,0);
  // A credited contribution is never previewed for a local visitor trial.
  assert.deepEqual(menu().next,{strike:{state:'ring',visual:'ring'}});
  assert.throws(()=>act(delegate(visitor,['world:read'])),{code:'SCOPE_DENIED'});
  const stale=request();
  act(visitor,request('strike'));
  assert.throws(()=>act(a,stale),{code:'MACHINE_STATE_STALE'});
  const call=request(), first=act(a,call);
  assert.deepEqual(first.item.chorus,{...chorus,count:1});
  assert.equal(first.item.state,'ring');
  assert.deepEqual(act(a,call),first);
  assert.throws(()=>act(a,{...call,args:{nodeId:'bell',event:'mute'}}),{code:'IDEMPOTENCY_CONFLICT'});
  for(const actor of [b,visitor,a])assert.throws(()=>act(actor),{code:'CHORUS_ALREADY_JOINED'});
  assert.deepEqual(menu(),first.item);
  assert.equal(act(visitor,request('mute')).item.chorus.count,1);
  // The same self-edge on an ordinary switch is still repeatable.
  for(const actor of [visitor,b]){
    const {item}=act(actor,request('kindle','solo'));
    assert.equal(Object.hasOwn(item,'chorus'),false);
    assert.ok(item.actions.includes('kindle'));
  }
  assert.equal(menu('solo').stateRev,3);
});

test('seven distinct owners complete a public chorus, suppress only its action, and never expose owner IDs',async t=>{
  const {store,publish,act,login,request,menu}=fixture();
  publish(install());
  const server=await createServer({publicMode:true,ugcStore:store,vaultSink:{}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve); server.closeAllConnections();}));
  const url='http://127.0.0.1:'+server.address().port+'/api/v4/gai/v5';
  assert.deepEqual((await (await fetch(url+'/capabilities')).json()).machine.chorus,
    {field:'meta.machine.chorus',maxOwners:7,perOwner:1,projection:'item.chorus'});
  const path=url+'/worlds/'+slug+'/machines?chunkId=c_0_0';
  const before=await fetch(path);
  assert.equal((await before.json()).items[0].chorus.count,0);
  for(let i=1;i<=7;i++){
    const holder=login('participant-'+i);
    const call=request(), done=act(holder,call);
    assert.equal(done.item.chorus.count,i);
    assert.equal(done.item.actions.includes('kindle'),i<7);
    assert.deepEqual(act(holder,call),done);
  }
  const after=await fetch(path,{headers:{'If-None-Match':before.headers.get('etag')}});
  assert.equal(after.status,200);
  const page=await after.json();
  assert.deepEqual(page.items,[menu()]);
  assert.doesNotMatch(JSON.stringify(page),/participant-|contributors|ownerId|agentId/);
  const late=login('late');
  assert.throws(()=>act(late),{code:'CHORUS_COMPLETE'});
  const {item}=act(late,request('strike'));
  assert.deepEqual(item.chorus,{...chorus,count:7});
  assert.deepEqual(item.actions,['mute']);
});

test('a chorus accepts only a bounded self-edge in every state and rejects client-supplied participation',()=>{
  const {publish,login,act,request,menu}=fixture();
  for(const invalid of [null,[],{},...[-1,0,.5,8,'7'].map(goal=>({...chorus,goal})),
    {...chorus,event:'missing'},{...chorus,count:6},{...chorus,contributors:['other']}]){
    assert.throws(()=>publish(install({...chime,chorus:invalid})),{code:'INVALID_MACHINE'});
  }
  for(const on of [{mute:'quiet'},{mute:'quiet',kindle:'quiet'}]){
    const states=[chime.states[0],{id:'ring',on}];
    assert.throws(()=>publish(install({...chime,states,chorus})),{code:'INVALID_MACHINE'});
  }
  publish(install({...chime,chorus:{...chorus,goal:1}}));
  const guest=login('guest'), valid=request();
  for(const data of [{...valid,ownerId:'extra'},{...valid,args:{...valid.args,contributors:['extra']}},
    {...valid,expected:{...valid.expected,count:7}}]){
    assert.throws(()=>act(guest,data),{code:'INVALID_ACTION'});
  }
  assert.equal(menu().chorus.count,0);
  assert.deepEqual(act(guest,valid).item.chorus,{event:'kindle',goal:1,count:1});
});

test('WAL replay restores contributions and the restart fence rejects old interactions',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'chime-')), snapshotPath=join(dir,'state.json');
  t.after(()=>{
    rmSync(snapshotPath,{force:true});
    rmSync(snapshotPath+'.wal',{force:true});
    rmdirSync(dir);
  });
  const first=fixture({snapshotPath});
  first.publish(install());
  const visitor=first.login('returning');
  await first.store.flushPersistence();
  const call=first.request();
  first.act(visitor,call);
  await first.store.flushPersistence({checkpoint:false});
  const second=fixture({snapshotPath,reload:true});
  const same=second.login('returning');
  assert.equal(second.menu().chorus.count,1);
  assert.throws(()=>second.act(same,call),{code:'RUNTIME_EPOCH_STALE'});
  assert.throws(()=>second.act(second.delegate(same)),{code:'CHORUS_ALREADY_JOINED'});
  assert.equal(second.act(second.login('newcomer')).item.chorus.count,2);
  await second.store.flushPersistence();
});

test('a wrong-world grant or a full tick cannot silently consume a contribution',()=>{
  const {store,login,publish,delegate,act,request,menu,advance}=fixture({tickStep:0});
  publish(install());
  const visitor=login('player');
  store.createWorld({slug:'second-chime',mode:'open',ownerUserId:visitor.userId});
  assert.throws(()=>act(delegate(visitor,['play.act'],'second-chime')),{code:'WORLD_ACCESS_DENIED'});
  for(let i=0;i<ACTION_LIMITS.instancePerTick;i++)act(visitor,request(i%2?'mute':'strike'));
  const call=request();
  assert.throws(()=>act(visitor,call),{code:'MACHINE_RATE_LIMIT'});
  assert.equal(menu().chorus.count,0);
  advance(ACTION_LIMITS.tickMs);
  assert.equal(act(visitor,call).item.chorus.count,1);
});
