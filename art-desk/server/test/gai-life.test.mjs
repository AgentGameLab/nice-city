import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { createServer } from '../server.mjs';
import { LIFE_LIMITS, validateSceneGeometry } from '../../tools/wishdesk-contract.mjs';
import { createLifeGuards } from '../lib/gai-life-guards.mjs';
import { ACTION_LIMITS } from '../lib/gai-machine.mjs';

const worldSlug='life-harbor', day=86_400_000;
const grip=(pose,id='point')=>({id,pose,cap:1,p:[0,0.4,0],r:[0,0,0]});
const slot=(policy='open')=>({id:'shelf',p:[0,1,0],size:[0.5,0.6,0.5],max:1,accepts:['hold'],policy});
function add(id,meta={},workId=id,size=[0.25,0.3,0.25]) {
  return {op:'add',node:{id,kind:'box',transform:{p:[5,16,5]},params:{size},meta:{workId,...meta}}};
}
const chair=(id='chair',w=id)=>add(id,{grips:[grip('sit')]},w);
const cup=(id='cup')=>add(id,{grips:[grip('hold')],notes:'private notes'});
const shelf=(policy='open')=>add('display',{slots:[slot(policy)]});
const remove=id=>({op:'remove',id});
const patch=(id,patch)=>({op:'patch',id,patch});
function fixture(options={}) {
  let ts=1_830_000_000_000, seq=0;
  const store=createUgcStore({privateBetaLock:false,allowDemoLogin:true,now:()=>ts,...options});
  const login=userId=>store.resolvePrincipalFromToken(store.demoLogin({userId}).token);
  const owner=login('writer'), user=login('visitor'), third=login('other');
  if (!options.reload) store.createWorld({slug:worldSlug,ownerUserId:owner.userId,mode:'open'});
  const request=()=> (options.reload?'again-':'first-')+(++seq);
  function agent(p,scopes=['life.act'],slug=worldSlug) {
    const {userCode,deviceCode}=store.createDeviceCode({scopes});
    store.approveDeviceCode({ownerUserId:p.userId,userCode,scopes,worldSlug:slug});
    return store.resolvePrincipalFromToken(store.exchangeDeviceToken({deviceCode}).accessToken);
  }
  const publish=(principal,...ops)=>store.commitOps({worldSlug,principal,requestId:request(),ops});
  const menu=(p,id)=>store.readLife(worldSlug,p,id).items[0];
  const inventory=p=>store.readLife(worldSlug,p).items;
  const build=(p,id,kind,args={})=>({kind,requestId:request(),args:{nodeId:id,...args},expected:menu(p,id).expected});
  const execute=(p,data)=>store.actLife(worldSlug,p,data,data.requestId,Buffer.byteLength(JSON.stringify(data)));
  const act=(p,id,kind,args={})=>execute(p,build(p,id,kind,args)).item;
  const target=(p,id='display')=>({slotId:'shelf',targetNodeId:id,targetExpected:menu(p,id).expected});
  return {store,owner,user,third,publish,agent,menu,inventory,build,execute,act,target,advance:ms=>{ts+=ms}};
}

test('shared geometry validation, cumulative authoring budgets, publication grants and hidden state',()=>{
  const f=fixture(), {publish,owner,user,agent,menu}=f;
  for (const [bad,code] of [
    [add('x',{grips:[grip('script')]}),'INVALID_GRIP'],
    [add('x',{grips:[grip('sit'),grip('sit')]}),'INVALID_GRIP'],
    [add('x',{slots:[{...slot(),ttlSec:1}]}),'INVALID_SLOT'],
    [add('x',{slots:[{...slot(),owner:'other'}]}),'INVALID_SLOT'],
    [add('x',{slots:[{...slot(),accepts:['invalid']}]}),'INVALID_SLOT'],
    [add('x',{grips:[grip('hold')],slots:[slot()]}),'INVALID_GRIP'],
  ]) {
    assert.equal(validateSceneGeometry({nodes:[bad.node]}).errors[0].code,code);
    assert.throws(()=>publish(owner,bad),{code});
  }
  const unprivileged=agent(owner,['scene:commit']);
  assert.throws(()=>publish(unprivileged,chair()),{code:'SCOPE_DENIED'});
  const credited=agent(owner,['scene:commit','mod.publish']);
  publish(credited,...Array.from({length:6},(_,i)=>chair('seat'+i,'room')));
  assert.throws(()=>publish(owner,chair('seat7','room')),{code:'INVALID_GRIP'});
  assert.throws(()=>publish(unprivileged,remove('seat0')),{code:'SCOPE_DENIED'});
  assert.throws(()=>menu(unprivileged,'seat1'),{code:'SCOPE_DENIED'});
  assert.throws(()=>publish(user,remove('seat0')),{code:'WORK_EDIT_REQUIRES_APPROVAL'});
  assert.equal(f.store.readLife(worldSlug,null,null,'c_0_0').items.length,6);
  assert.throws(()=>f.inventory(null),{code:'UNAUTHORIZED'});
  f.store.createWorld({slug:'quiet',ownerUserId:owner.userId,mode:'private'});
  assert.throws(()=>f.store.readLife('quiet',user,'seat0'),{code:'PUBLIC_WORLD_NOT_FOUND'});
});

test('seats use exact revisions, idempotency, voluntary release, bounded idle lease and grant revocation',()=>{
  const f=fixture(), {owner,user,agent,build,execute,act,menu}=f;
  f.publish(owner,chair(),chair('other-seat'));
  const args={gripId:'point'}, ride='world.grip', leave='world.release';
  const a=build(user,'chair',ride,args), b=build(owner,'chair',ride,args);
  const first=execute(user,a);
  assert.deepEqual(execute(user,a),first);
  assert.equal(first.item.grips[0].mine,true);
  assert.throws(()=>execute(owner,b),{code:'CUSTODY_STALE'});
  assert.throws(()=>act(owner,'chair',ride,args),{code:'SEAT_TAKEN'});
  assert.throws(()=>act(owner,'chair',leave,args),{code:'CUSTODY_DENIED'});
  assert.throws(()=>execute(user,{...a,kind:leave}),{code:'IDEMPOTENCY_CONFLICT'});
  assert.equal(menu(null,'chair').grips[0].used,1);
  assert(!JSON.stringify(menu(null,'chair')).includes(user.userId));
  act(user,'other-seat',ride,args);
  assert.equal(menu(null,'chair').grips[0].used,0);
  act(user,'other-seat',leave,args);
  const delegated=agent(user);
  const claim=build(delegated,'chair',ride,args);
  execute(delegated,claim);
  f.store.revokeGrant({grantId:delegated.grantId,ownerUserId:user.userId});
  assert.throws(()=>execute(delegated,claim),{code:'SCOPE_DENIED'});
  assert.equal(menu(null,'chair').grips[0].used,0);
  act(user,'chair',ride,args);
  f.advance(90000);
  assert.equal(menu(user,'chair').grips[0].used,0);
  act(user,'chair',ride,args);
  for(let i=0;i<29;i++){
    f.advance(30000);
    act(user,'chair',ride,{...args,renew:true});
  }
  f.advance(30000);
  assert.equal(menu(user,'chair').grips[0].used,0);
  assert.throws(()=>act(user,'chair',ride,{...args,renew:true}),{code:'CUSTODY_STALE'});
});

test('one seat per owner per work and two per city: another grant cannot preempt, renew or move either seat',()=>{
  const {owner,user,third,publish,agent,act,menu,build,execute,advance,store}=fixture();
  const sit='world.grip',leave='world.release',args={gripId:'point'};
  const bench=add('bench',{grips:[{...grip('sit'),cap:4}]},'garden');
  publish(owner,bench,chair('stool','garden'),chair('a','station'),chair('b','station'),chair('c'),chair('d'));
  const first=agent(user), second=agent(user);
  const available=(p,id)=>menu(p,id).actions.includes(sit);
  const mine=(p,id)=>menu(p,id).grips[0].mine;
  const beforeFirst=build(second,'c',sit,args);
  act(user,'bench',sit,args);
  for(const id of ['bench','stool']) {
    assert.equal(available(first,id),false);
    assert.throws(()=>act(first,id,sit,args),{code:'SEAT_TAKEN'});
  }
  assert.equal(available(user,'stool'),true);
  assert.equal(available(third,'bench'),true);
  act(third,'bench',sit,args);
  assert.equal(menu(null,'bench').grips[0].used,2);
  act(first,'a',sit,args);
  // The racing request targets an untouched node in another work.
  assert.throws(()=>execute(second,beforeFirst),{code:'SEAT_TAKEN'});
  assert.equal(available(second,'d'),false);
  assert.equal(available(user,'b'),false);
  assert.throws(()=>act(user,'b',sit,args),{code:'SEAT_TAKEN'});
  assert.throws(()=>act(second,'a',sit,{...args,renew:true}),{code:'CUSTODY_STALE'});
  assert.throws(()=>act(second,'a',leave,args),{code:'CUSTODY_DENIED'});
  assert.equal(mine(user,'bench'),true);
  assert.equal(mine(first,'a'),true);
  act(first,'b',sit,args);
  assert.equal(mine(first,'a'),false);
  assert.equal(mine(first,'b'),true);
  act(user,'stool',sit,args);
  assert.equal(mine(third,'bench'),true);
  advance(30000);
  act(user,'stool',sit,{...args,renew:true});
  act(first,'b',sit,{...args,renew:true});
  store.revokeGrant({grantId:first.grantId,ownerUserId:user.userId});
  assert.equal(available(second,'c'),true);
  act(second,'c',sit,args);
  advance(90000);
  const fresh=agent(user);
  assert.equal(available(fresh,'d'),true);
  act(fresh,'d',sit,args);
  assert.throws(()=>act(second,'c',sit,{...args,renew:true}),{code:'CUSTODY_STALE'});
  assert.equal(mine(fresh,'d'),true);
});

test('another city may reuse work and node ids without borrowing the first city’s seat pool',()=>{
  const {store,agent,owner,user,act,publish,menu}=fixture();
  const other='other-city', kind='world.grip', args={gripId:'point'};
  publish(owner,chair());
  const first=agent(user);
  act(first,'chair',kind,args);
  store.createWorld({slug:other,ownerUserId:owner.userId,mode:'open'});
  store.commitOps({worldSlug:other,principal:owner,requestId:'other-publish',ops:[chair()]});
  const second=agent(user,['life.act'],other);
  const item=store.readLife(other,second,'chair').items[0];
  assert.ok(item.actions.includes(kind));
  const body={kind,args:{nodeId:'chair',...args},expected:item.expected,requestId:'other-seat'};
  assert.equal(store.actLife(other,second,body,body.requestId,Buffer.byteLength(JSON.stringify(body))).item.grips[0].mine,true);
  assert.equal(menu(first,'chair').grips[0].mine,true);
});

test('legacy overbooking is resolved before a public read, preserves the human, and cannot revive on WAL replay',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'life-seats-'));
  const snapshotPath=path.join(dir,'state.json');
  t.after(async()=>{
    for (const p of [snapshotPath,snapshotPath+'.wal']) await rm(p,{force:true});
    await rmdir(dir);
  });
  const args={gripId:'point'}, sit='world.grip';
  const a=fixture({snapshotPath});
  a.publish(a.owner,chair('human','park'),chair('same','park'),chair('first'),chair('last'));
  const first=a.agent(a.user), same=a.agent(a.user), last=a.agent(a.user);
  a.act(a.user,'human',sit,args);
  a.act(first,'first',sit,args);
  await a.store.flushPersistence();
  // Recreate two additional, unexpired reservations accepted by older authorities.
  const legacy=JSON.parse(await readFile(snapshotPath,'utf8'));
  const row=id=>legacy.lifeRows.find(([,r])=>r.nodeId===id)[1];
  const old=row('first').seats[0];
  for (const [node,p,delta] of [['same',same,-1000],['last',last,1000]]) {
    row(node).seats.push({...old,actor:JSON.stringify([old.uid,p.grantId]),grant:p.grantId,idle:old.idle+delta});
  }
  await writeFile(snapshotPath,JSON.stringify(legacy),'utf8');
  const b=fixture({snapshotPath,reload:true});
  assert.equal(b.menu(null,'same').grips[0].used,0);
  assert.equal(b.menu(null,'last').grips[0].used,0);
  assert.equal(b.menu(b.user,'human').grips[0].mine,true);
  assert.equal(b.menu(first,'first').grips[0].mine,true);
  assert.throws(()=>b.act(last,'last',sit,{...args,renew:true}),{code:'CUSTODY_STALE'});
  b.act(first,'first','world.release',args);
  await b.store.flushPersistence({checkpoint:false});
  const c=fixture({snapshotPath,reload:true});
  assert.equal(c.menu(null,'last').grips[0].used,0);
  assert.equal(c.menu(c.user,'human').grips[0].mine,true);
  assert.equal(c.act(last,'last',sit,args).grips[0].mine,true);
  await c.store.flushPersistence();
});

test('offline simulation: loss bursts at each heartbeat retain a seat below 90s and expire it exactly at 90s',t=>{
  const beat=LIFE_LIMITS.renewSec*1000, ttl=LIFE_LIMITS.seatSec*1000;
  assert.equal(beat,30000);
  assert.equal(ttl,90000);
  const args={gripId:'point'}, renew={...args,renew:true};
  for (const dropped of [1,2]) {
    let released=0;
    for (let offset=0;offset<12;offset++) {
      const {publish,owner,user,third,act,advance,menu,build,execute}=fixture();
      publish(owner,chair());
      const heartbeat=()=>act(user,'chair','world.grip',renew);
      act(user,'chair','world.grip',args);
      for(let i=0;i<offset;i++) {advance(beat);heartbeat()}
      const late=build(user,'chair','world.grip',renew);
      advance((dropped+1)*beat-1);
      assert.equal(menu(user,'chair').grips[0].mine,true);
      advance(1);
      if (!menu(user,'chair').grips[0].mine) released++;
      if (dropped===1) {
        const receipt=execute(user,late);
        assert.equal(receipt.item.grips[0].mine,true);
        advance(beat);
        // Lost response. A duplicate receipt cannot buy a fresh lease.
        assert.deepEqual(execute(user,late),receipt);
        assert.equal(menu(user,'chair').grips[0].until,receipt.item.grips[0].until);
        heartbeat();
      } else {
        act(third,'chair','world.grip',args);
        assert.throws(()=>execute(user,late),{code:'CUSTODY_STALE'});
        assert.throws(heartbeat,{code:'CUSTODY_STALE'});
        assert.equal(menu(third,'chair').grips[0].mine,true);
      }
    }
    t.diagnostic('offline simulation: '+dropped+' missed renewals, '+released+'/12 expired');
    assert.equal(released,dropped===1 ? 0 : 12);
  }
});

test('offline simulation: a delayed heartbeat just before expiry wins over an older in-flight renewal',()=>{
  const {publish,owner,user,act,advance,menu,build,execute}=fixture();
  publish(owner,chair());
  const args={gripId:'point'}, renew={...args,renew:true};
  const first=act(user,'chair','world.grip',args);
  advance(30000);
  const older=build(user,'chair','world.grip',renew);
  advance(30000);
  const recent=build(user,'chair','world.grip',renew);
  advance(29999);
  const extended=execute(user,recent).item.grips[0];
  assert.equal(extended.until,first.grips[0].until+89999);
  advance(1);
  assert.throws(()=>execute(user,older),{code:'CUSTODY_STALE'});
  assert.deepEqual(menu(user,'chair').grips[0],extended);
});

test('open slots do not let a host or passerby take the item. Host edits and expiry return it to storage',()=>{
  const f=fixture(), {owner,user,third,publish,menu,act,target,advance}=f;
  publish(owner,shelf());
  publish(user,cup(),cup('second'));
  const rev=f.store.getPublicHead(worldSlug).publishedRev;
  assert.throws(()=>act(third,'cup','item.take'),{code:'CUSTODY_DENIED'});
  const get=act(user,'cup','item.take');
  assert.equal(get.item.held,true);
  assert.equal(menu(null,'cup').item.location,'away');
  const old=target(user);
  act(user,'cup','item.place',old);
  assert.equal(menu(null,'display').slots[0].contents[0].nodeId,'cup');
  assert.equal(menu(null,'cup').item.location,'slot');
  act(user,'second','item.take');
  assert.throws(()=>act(user,'second','item.place',old),{code:'CUSTODY_STALE'});
  assert.throws(()=>act(user,'second','item.place',target(user)),{code:'SLOT_FULL'});
  assert.throws(()=>act(owner,'cup','item.take'),{code:'CUSTODY_DENIED'});
  act(owner,'cup','item.return');
  assert.equal(menu(user,'cup').item.location,'storage');
  assert.equal(menu(null,'display').slots[0].used,0);
  act(user,'second','item.place',target(user));
  assert.equal(f.store.getPublicHead(worldSlug).publishedRev,rev);
  advance(7*day);
  assert.equal(menu(null,'display').slots[0].used,0);
  assert.equal(menu(user,'second').item.location,'storage');
  act(user,'cup','item.take');
  act(user,'cup','item.place',target(user));
  assert.throws(()=>publish(user,remove('cup')),{code:'ITEM_IN_USE'});
  publish(owner,remove('display'));
  assert.equal(menu(user,'cup').item.location,'storage');
  act(user,'cup','item.return');
  publish(user,remove('cup'));
  assert(!menu(user,'cup'));
});

test('key and item-specific approval are scoped, revocable and bound to the reviewed work revision',()=>{
  const f=fixture(), {owner,user,publish,agent,act,target,menu}=f;
  publish(owner,shelf('key'));
  publish(user,cup(),cup('other'));
  act(user,'cup','item.take');
  const key={slotId:'shelf',to:user.userId};
  assert.throws(()=>act(user,'cup','item.place',target(user)),{code:'SLOT_POLICY_DENIED'});
  assert.throws(()=>act(agent(owner),'display','slot.grant',key),{code:'HUMAN_SESSION_REQUIRED'});
  act(owner,'display','slot.grant',key);
  assert.equal(menu(null,'display').slots[0].rights.length,0);
  act(owner,'display','slot.revoke',key);
  assert.throws(()=>act(user,'cup','item.place',target(user)),{code:'SLOT_POLICY_DENIED'});
  act(owner,'display','slot.grant',key);
  act(user,'cup','item.place',target(user));
  act(user,'cup','item.return');
  publish(owner,patch('display',{meta:{slots:[slot('approve')]}}));
  const approve=()=>act(owner,'display','slot.grant',{...key,...target(owner,'cup')});
  assert.throws(approve,{code:'SLOT_POLICY_DENIED'});
  act(user,'display','slot.request',target(user,'cup'));
  assert.equal(menu(owner,'display').slots[0].rights[0].pending,true);
  assert.equal(menu(null,'display').slots[0].rights.length,0);
  approve();
  publish(user,patch('cup',{name:'edited'}));
  assert.equal(menu(owner,'display').slots[0].rights.length,0);
  act(user,'cup','item.take');
  assert.throws(()=>act(user,'cup','item.place',target(user)),{code:'SLOT_POLICY_DENIED'});
  f.advance(day);
  act(user,'display','slot.request',target(user,'cup'));
  approve();
  act(user,'other','item.take');
  assert.throws(()=>act(user,'other','item.place',target(user)),{code:'SLOT_POLICY_DENIED'});
  act(user,'cup','item.place',target(user));
  assert.equal(menu(owner,'display').slots[0].rights.length,0);
});

test('loans need individual human consent, expire from acceptance and cannot be chained or hidden',()=>{
  const f=fixture(), {owner,user,third,agent,publish,menu,act,target,advance}=f;
  publish(owner,cup(),shelf());
  assert.throws(()=>act(agent(owner),'cup','item.lend',{to:user.userId}),{code:'HUMAN_SESSION_REQUIRED'});
  act(owner,'cup','item.lend',{to:user.userId});
  assert.equal(menu(user,'cup').item.offer.incoming,true);
  assert(!menu(third,'cup').item.offer);
  assert.throws(()=>act(third,'cup','item.accept'),{code:'CUSTODY_DENIED'});
  assert.throws(()=>act(agent(user),'cup','item.accept'),{code:'HUMAN_SESSION_REQUIRED'});
  assert.throws(()=>act(owner,'cup','item.take'),{code:'ITEM_IN_USE'});
  assert.throws(()=>publish(owner,remove('cup')),{code:'ITEM_IN_USE'});
  advance(day);
  assert(!menu(user,'cup').item.offer);
  assert.throws(()=>act(owner,'cup','item.lend',{to:user.userId}),{code:'LIFE_INVITE_COOLDOWN'});
  advance(day);
  act(owner,'cup','item.lend',{to:user.userId});
  advance(day/2);
  const accept=act(user,'cup','item.accept');
  assert(accept.item.held);
  assert.equal(accept.item.loanUntil-f.store.readLife(worldSlug,owner).serverTime,3*day);
  assert.throws(()=>act(user,'cup','item.gift',{to:third.userId}),{code:'CUSTODY_DENIED'});
  assert.throws(()=>act(user,'cup','item.place',target(user)),{code:'SLOT_POLICY_DENIED'});
  assert.throws(()=>act(owner,'cup','item.take'),{code:'CUSTODY_DENIED'});
  advance(3*day);
  assert.equal(menu(owner,'cup').item.location,'storage');
  assert(!menu(user,'cup').item.held);
  act(owner,'cup','item.lend',{to:user.userId,ttlSec:3600});
  act(user,'cup','item.accept');
  act(agent(user),'cup','item.return');
  assert.equal(menu(owner,'cup').item.location,'storage');
});

test('automatic returns reach only the borrowing human on both v5 paths, and dismissal is private and idempotent',async t=>{
  const {owner,user,third,agent,store,publish,act,advance,menu}=fixture();
  publish(owner,cup());
  const delegated=agent(user);
  act(owner,'cup','item.lend',{to:user.userId,ttlSec:60});
  assert.equal(menu(delegated,'cup').item.offer.from,undefined);
  const due=act(user,'cup','item.accept').item.loanUntil;
  assert.equal(menu(delegated,'cup').item.loanFrom,undefined);
  assert.ok(menu(user,'cup').item.loanFrom);
  store.createWorld({slug:'elsewhere',mode:'open',ownerUserId:owner.userId});
  store.createWorld({slug:'secret',mode:'private',ownerUserId:owner.userId});
  const token=id=>store.demoLogin({userId:id}).token;
  const borrower=token('visitor'), stranger=token('other');
  const {userCode,deviceCode}=store.createDeviceCode({scopes:['life.act']});
  store.approveDeviceCode({ownerUserId:user.userId,userCode,scopes:['life.act'],worldSlug});
  const bot=store.exchangeDeviceToken({deviceCode}).accessToken;
  const server=await createServer({publicMode:true,ugcStore:store,vaultSink:{}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections()}));
  const url='http://127.0.0.1:'+server.address().port;
  async function call(token,status=200,{slug=worldSlug,path='',body,prefix=''}={}) {
    const res=await fetch(url+prefix+'/gai/v5/worlds/'+slug+'/life'+path,{
      method:body?'POST':'GET',body:body&&JSON.stringify(body),
      headers:{'content-type':'application/json',...(token&&{authorization:'Bearer '+token})}});
    assert.equal(res.status,status);
    if (status===200) assert.match(res.headers.get('cache-control'),/private, no-store/);
    return res.json();
  }
  advance(59999);
  assert.deepEqual((await call(borrower)).returns,[]);
  advance(1);
  const online=await call(borrower,200,{prefix:'/api/v4'});
  assert.equal(online.serverTime,due);
  assert.equal(online.viewerId,user.userId);
  assert.equal(online.worldSlug,worldSlug);
  assert.deepEqual(online.items,[]);
  const id=online.returns[0].id;
  assert.match(id,/^[0-9a-f]{24}$/);
  assert.deepEqual(online.returns,[{id,nodeId:'cup',workId:'cup',returnedAt:due,destination:'ownerStorage'}]);
  assert.deepEqual(store.readLife(worldSlug,owner).returns,[]);
  assert.deepEqual(store.readLife(worldSlug,third).returns,[]);
  const robot=await call(bot);
  assert.equal('returns' in robot,false);
  assert.equal('viewerId' in robot,false);
  for (const path of ['?nodeId=cup','?chunkId=c_0_0']) {
    assert.equal('returns' in await call(borrower,200,{path}),false);
    assert.equal('returns' in await call(null,200,{path}),false);
  }
  const dismiss={path:'/returns/'+id+'/dismiss',body:{}};
  await call(null,401,dismiss);
  assert.equal((await call(bot,403,dismiss)).error.code,'HUMAN_SESSION_REQUIRED');
  await call(borrower,404,{...dismiss,slug:'secret'});
  await call(borrower,422,{...dismiss,body:{userId:user.userId}});
  await call(borrower,422,{...dismiss,path:'/returns/unknown/dismiss'});
  assert.deepEqual(await call(stranger,200,dismiss),{ok:true});
  assert.deepEqual(await call(borrower,200,{...dismiss,slug:'elsewhere'}),{ok:true});
  assert.deepEqual((await call(borrower)).returns,online.returns);
  assert.deepEqual(await call(borrower,200,{...dismiss,prefix:'/api/v4'}),{ok:true});
  assert.deepEqual(await call(borrower,200,dismiss),{ok:true});
  assert.deepEqual((await call(borrower)).returns,[]);
});

test('offline expiry survives WAL, first read by someone else, another loan, an early return and dismissal',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'life-return-'));
  const snapshotPath=path.join(dir,'state.json');
  t.after(async()=>{
    for (const p of [snapshotPath,snapshotPath+'.wal']) await rm(p,{force:true});
    await rmdir(dir);
  });
  const a=fixture({snapshotPath});
  a.publish(a.owner,cup());
  a.act(a.owner,'cup','item.lend',{to:a.user.userId,ttlSec:60});
  const due=a.act(a.user,'cup','item.accept').item.loanUntil;
  await a.store.flushPersistence();
  const b=fixture({snapshotPath,reload:true});
  b.advance(2*day);
  assert.equal(b.menu(null,'cup').item.location,'away');
  assert.equal(b.menu(b.owner,'cup').item.location,'storage');
  const read=f=>f.store.readLife(worldSlug,f.user).returns;
  const events=read(b);
  assert.equal(events.length,1);
  assert.equal(events[0].returnedAt,due);
  b.act(b.owner,'cup','item.lend',{to:b.user.userId,ttlSec:60});
  b.act(b.user,'cup','item.accept');
  b.act(b.agent(b.user),'cup','item.return');
  await b.store.flushPersistence({checkpoint:false});
  const c=fixture({snapshotPath,reload:true});
  c.advance(3*day);
  assert.deepEqual(read(c),events);
  assert.deepEqual(read(c),events);
  c.store.dismissLifeReturn(worldSlug,c.user,events[0].id,{});
  await c.store.flushPersistence({checkpoint:false});
  const d=fixture({snapshotPath,reload:true});
  d.advance(4*day);
  assert.deepEqual(read(d),[]);
  await d.store.flushPersistence();
});

test('return receipts retain the latest bounded list only, expiring from the due date even when never seen',()=>{
  const {store,user,owner,act,publish,advance}=fixture();
  publish(owner,cup());
  const read=()=>store.readLife(worldSlug,user).returns;
  const lend=()=>{
    act(owner,'cup','item.lend',{to:user.userId,ttlSec:1});
    return act(user,'cup','item.accept').item.loanUntil;
  };
  const deadlines=[];
  for (let n=0;n<35;n++) {
    deadlines.push(lend());
    advance(day/3+1);
    read();
  }
  const list=read();
  assert.equal(list.length,32);
  assert.equal(new Set(list.map(e=>e.id)).size,32);
  assert.deepEqual(list.map(e=>e.returnedAt),deadlines.slice(-32).reverse());
  const latest=list[0].returnedAt, now=store.readLife(worldSlug,user).serverTime;
  advance(latest+30*day-now-1);
  assert.deepEqual(read(),[list[0]]);
  advance(1);
  assert.deepEqual(read(),[]);
  lend();
  advance(30*day+1000);
  assert.deepEqual(read(),[]);
});

test('gift recall, no duplicate instance, frozen public snapshot after a permanent gift and author deletion',()=>{
  const f=fixture(), {owner,user,third,agent,publish,menu,act,target,advance,inventory}=f;
  publish(owner,cup());
  publish(user,shelf());
  const gift=()=>act(owner,'cup','item.gift',{to:user.userId});
  assert.throws(()=>act(agent(owner),'cup','item.gift',{to:user.userId}),{code:'HUMAN_SESSION_REQUIRED'});
  gift();
  advance(3*day);
  assert(!menu(user,'cup').item.offer);
  assert.throws(gift,{code:'LIFE_INVITE_COOLDOWN'});
  advance(day);
  gift();
  assert.throws(()=>act(agent(user),'cup','item.accept'),{code:'HUMAN_SESSION_REQUIRED'});
  const saved=act(user,'cup','item.accept');
  const node=saved.nodeId;
  assert.notEqual(node,'cup');
  assert.equal(saved.item.snapshot.id,'cup');
  assert(!JSON.stringify(saved.item.snapshot).includes('private notes'));
  assert.equal(menu(null,node),undefined);
  assert(!inventory(third).length);
  assert.throws(()=>act(owner,'cup','item.take'),{code:'CUSTODY_DENIED'});
  assert.throws(()=>publish(owner,remove('cup')),{code:'ITEM_IN_USE'});
  act(user,node,'item.take');
  act(user,node,'item.place',target(user));
  assert.equal(menu(null,node).item.snapshot.id,'cup');
  const recall=act(owner,node,'item.revoke');
  assert.equal(recall.nodeId,'cup');
  assert.equal(recall.item.location,'storage');
  assert.equal(menu(user,'display').slots[0].used,0);
  assert(!menu(user,node));
  gift();
  const instance=act(user,'cup','item.accept');
  advance(day);
  assert.equal(menu(owner,instance.nodeId),undefined);
  publish(owner,remove('cup'));
  assert.equal(inventory(user)[0].nodeId,instance.nodeId);
  assert.deepEqual(menu(user,instance.nodeId).item.snapshot,instance.item.snapshot);
  act(user,instance.nodeId,'item.take');
  assert.throws(()=>f.execute(owner,f.build(user,instance.nodeId,'item.take')),{code:'CUSTODY_DENIED'});
  assert.throws(()=>f.execute(owner,f.build(user,instance.nodeId,'item.revoke')),{code:'CUSTODY_DENIED'});
  act(user,instance.nodeId,'item.gift',{to:third.userId});
  const received=act(third,instance.nodeId,'item.accept');
  assert.equal(received.nodeId,instance.nodeId);
  act(user,instance.nodeId,'item.revoke');
  assert.equal(menu(user,instance.nodeId).item.location,'storage');
  assert(!inventory(third).length);
});

test('separate human and Agent quota lanes still share one owner pocket and slot capacity',()=>{
  const f=fixture(), {owner,agent,publish,act,target,build,execute,advance}=f;
  const delegated=agent(owner);
  publish(owner,shelf(),...Array.from({length:7},(_,i)=>cup('small'+i)),
    add('big',{grips:[grip('hold')]},'large',[1,1,1]));
  const first=build(owner,'big','item.take');
  assert.throws(()=>execute(owner,{...first,args:{...first.args,uid:'other'}}),{code:'INVALID_LIFE_ACTION'});
  execute(owner,first);
  assert.throws(()=>act(owner,'big','item.place',target(owner)),{code:'SLOT_CONTENT_REJECTED'});
  for(let i=0;i<5;i++) act(delegated,'small'+i,'item.take');
  assert.throws(()=>act(owner,'small5','item.take'),{code:'POCKET_FULL'});
  act(delegated,'small4','item.return');
  assert.throws(()=>act(agent(owner),'small5','item.take'),{code:'LIFE_RATE_LIMIT'});
  act(owner,'small4','item.take');
  advance(60000);
  assert.throws(()=>act(owner,'small5','item.take'),{code:'POCKET_FULL'});
});

test('WAL preserves pending consent, rate state, frozen ownership and slot expiry across restarts',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'life-ledger-'));
  const snapshotPath=path.join(dir,'state.json');
  t.after(async()=>{
    for (const p of [snapshotPath,snapshotPath+'.wal']) await rm(p,{force:true});
    await rmdir(dir);
  });
  const a=fixture({snapshotPath});
  a.publish(a.owner,cup(),cup('loan'));
  a.publish(a.user,shelf());
  await a.store.flushPersistence();
  a.act(a.owner,'cup','item.gift',{to:a.user.userId});
  const gifted=a.act(a.user,'cup','item.accept');
  a.act(a.owner,'loan','item.lend',{to:a.user.userId});
  const old=a.build(a.user,'loan','item.accept');
  await a.store.flushPersistence({checkpoint:false});
  const b=fixture({snapshotPath,reload:true});
  assert.throws(()=>b.execute(b.user,old),{code:'RUNTIME_EPOCH_STALE'});
  assert.deepEqual(b.menu(b.user,gifted.nodeId).item.snapshot,gifted.item.snapshot);
  assert.equal(b.menu(b.user,'loan').item.offer.incoming,true);
  b.act(b.user,'loan','item.accept');
  b.act(b.user,'loan','item.place',b.target(b.user));
  await b.store.flushPersistence();
  const c=fixture({snapshotPath,reload:true});
  c.advance(4*day);
  assert.equal(c.menu(c.owner,'loan').item.location,'storage');
  assert.equal(c.menu(c.user,'display').slots[0].used,0);
  await c.store.flushPersistence();
});

test('life grants cannot spend a human’s ability to refuse an invitation or recall a gift',()=>{
  const {owner,user,publish,agent,act,advance,menu}=fixture();
  publish(owner,cup('gift'),cup('held'));
  publish(user,cup('loan'));
  const delegated=agent(owner);
  act(owner,'gift','item.gift',{to:user.userId});
  const given=act(user,'gift','item.accept');
  act(user,'loan','item.lend',{to:owner.userId});
  advance(60000);
  for(let i=0;i<LIFE_LIMITS.custodyPerMinute;i++) act(delegated,'held',i%2?'item.return':'item.take');
  assert.throws(()=>act(delegated,'held','item.take'),{code:'LIFE_RATE_LIMIT'});
  assert.throws(()=>act(delegated,'loan','item.decline'),{code:'HUMAN_SESSION_REQUIRED'});
  act(owner,'loan','item.decline');
  act(owner,given.nodeId,'item.revoke');
  assert.equal(menu(owner,'gift').item.location,'storage');
  assert.equal(menu(user,'loan').item.offer,undefined);
});

test('a declined invitation cannot be immediately resent, including after a restart',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'life-refusal-'));
  const snapshotPath=path.join(dir,'state.json');
  t.after(async()=>{
    for (const p of [snapshotPath,snapshotPath+'.wal']) await rm(p,{force:true});
    await rmdir(dir);
  });
  const a=fixture({snapshotPath});
  a.publish(a.owner,cup(),cup('other'));
  a.publish(a.user,shelf('approve'));
  await a.store.flushPersistence();
  const to=a.user.userId;
  a.act(a.owner,'cup','item.gift',{to});
  a.act(a.owner,'display','slot.request',a.target(a.owner,'other'));
  a.act(a.user,'cup','item.decline');
  a.act(a.user,'display','slot.revoke',{slotId:'shelf',to:a.owner.userId});
  await a.store.flushPersistence({checkpoint:false});
  const b=fixture({snapshotPath,reload:true});
  const invite=()=>b.act(b.owner,'cup','item.gift',{to});
  const request=()=>b.act(b.owner,'display','slot.request',b.target(b.owner,'other'));
  assert.throws(invite,{code:'LIFE_INVITE_COOLDOWN'});
  assert.throws(request,{code:'LIFE_INVITE_COOLDOWN'});
  assert.throws(()=>b.act(b.owner,'other','item.lend',{to}),{code:'LIFE_INVITE_COOLDOWN'});
  assert.equal(b.menu(b.user,'cup').item.offer,undefined);
  assert.equal(b.menu(b.user,'display').slots[0].rights.length,0);
  b.advance(day);
  invite();
  request();
  await b.store.flushPersistence();
});

test('life matches on both v5 routes, no anonymous inventory, no-store account reads, guest projection and action response',async t=>{
  const f=fixture();
  f.publish(f.owner,chair());
  const server=await createServer({publicMode:true,ugcStore:f.store,vaultSink:{}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections()}));
  const base='http://127.0.0.1:'+server.address().port;
  const prefix='/gai/v5/worlds/'+worldSlug;
  const get=(p,opts)=>fetch(base+p,opts);
  assert.equal((await get(prefix+'/life')).status,401);
  assert.equal((await get(prefix+'/life?nodeId=a&nodeId=b')).status,400);
  const anonymous=await get(prefix+'/life?nodeId=chair');
  assert.match(anonymous.headers.get('cache-control'),/private, no-store/);
  assert.equal((await anonymous.json()).items[0].actions.length,0);
  const {token}=f.store.demoLogin({userId:'visitor'});
  const headers={authorization:'Bearer '+token,'content-type':'application/json','idempotency-key':'take-seat'};
  const item=(await (await get('/api/v4'+prefix+'/life?nodeId=chair',{headers})).json()).items[0];
  const body=JSON.stringify({kind:'world.grip',requestId:'take-seat',args:{nodeId:'chair',gripId:'point'},expected:item.expected});
  const result=await get(prefix+'/act',{method:'POST',headers,body});
  assert.equal(result.status,200);
  assert.equal((await result.json()).item.grips[0].mine,true);
  const inventory=(await (await get(prefix+'/life',{headers})).json()).items;
  assert.equal(inventory[0].nodeId,'chair');
  assert.equal(inventory[0].grips[0].mine,true);
});

test('world receipt replay is free, actor bursts are bounded and old evicted requests fail stale',()=>{
  const {owner,user,publish,act,build,execute,advance,agent}=fixture();
  publish(owner,chair(),chair('other'));
  const kind='world.grip', args={gripId:'point'};
  const first=build(user,'chair',kind,args);
  const receipt=execute(user,first);
  for (let i=1;i<LIFE_LIMITS.actorReceipts;i++) {
    if (i===LIFE_LIMITS.seatPerMinute) {
      assert.deepEqual(execute(user,first),receipt);
      assert.throws(()=>act(user,'chair',kind,args),{code:'LIFE_RATE_LIMIT'});
      act(agent(user),'other',kind,args);
    }
    if (i%LIFE_LIMITS.seatPerMinute===0) advance(60000);
    act(user,'chair',kind,{...args,renew:true});
  }
  assert.deepEqual(execute(user,first),receipt);
  act(user,'chair','world.release',args);
  assert.throws(()=>execute(user,first),{code:'CUSTODY_STALE'});
});

test('server-built invitation evidence excludes text and unrelated accounts, pending requests share a directed pair budget',()=>{
  const {owner,user,third,publish,act,target,menu,agent,store,advance}=fixture();
  publish(owner,cup('a'),cup('b'),cup('c'));
  publish(user,shelf('approve'));
  const to=user.userId;
  const offer=act(owner,'a','item.lend',{to}).item.offer;
  act(owner,'display','slot.request',target(owner,'b'));
  assert.throws(()=>act(owner,'c','item.gift',{to}),{code:'LIFE_INVITE_LIMIT'});
  const records=p=>store.readLife(worldSlug,p).invitations;
  const list=records(user);
  assert.equal(list.length,2);
  assert.deepEqual(records(owner),list);
  assert.deepEqual(records(third),[]);
  assert.equal(records(agent(owner)),undefined);
  assert.equal(menu(agent(owner),'a').item.offer.fromId,undefined);
  assert.equal(menu(third,'a').item.offer,undefined);
  assert.equal(menu(user,'display').slots[0].rights[0].fromId,owner.userId);
  assert.equal(menu(user,'a').item.offer.snapshotHash,offer.snapshotHash);
  for(const r of list) {
    assert.match(r.snapshotHash,/^[a-f0-9]{64}$/);
    assert.equal(r.fromId,owner.userId);
    assert.equal(r.toId,to);
    assert.equal(r.status,'pending');
    assert.equal(r.sentAt,store.readLife(worldSlug,user).serverTime);
    assert(!('name' in r || 'text' in r || 'snapshot' in r));
  }
  act(owner,'a','item.revoke');
  act(owner,'c','item.gift',{to});
  act(owner,'c','item.revoke');
  assert.throws(()=>act(owner,'a','item.gift',{to}),{code:'LIFE_INVITE_RATE'});
  act(user,'display','slot.grant',{to:owner.userId,...target(user,'b')});
  assert.deepEqual(records(user).map(r=>r.status).sort(),['accepted','revoked','revoked']);
  advance(LIFE_LIMITS.invitationDays*day);
  assert.deepEqual(records(user),[]);
});

test('the sender cap spans recipients and the pending work cap spans its slots',()=>{
  const {store,owner,user,third,publish,act,target,advance}=fixture();
  const visitor=n=>store.resolvePrincipalFromToken(store.demoLogin({userId:'person'+n}).token);
  const people=Array.from({length:LIFE_LIMITS.pendingPerWork+1},(_,i)=>visitor(i));
  publish(owner,...Array.from({length:7},(_,i)=>cup('pkg'+i)));
  for(let i=0;i<LIFE_LIMITS.pendingPerSender;i++) act(owner,'pkg'+i,'item.gift',{to:people[i].userId});
  advance(60000);
  assert.throws(()=>act(owner,'pkg6','item.gift',{to:third.userId}),{code:'LIFE_INVITE_LIMIT'});
  act(owner,'pkg0','item.revoke');
  act(owner,'pkg6','item.gift',{to:third.userId});
  publish(user,add('display',{slots:[slot('approve'),{...slot('approve'),id:'shelf2'}]}));
  const request=(p,i)=>act(p,'display','slot.request',{...target(p,'piece'+i),slotId:i%2?'shelf2':'shelf'});
  for (const [i,p] of people.entries()) {
    const op=cup('piece'+i);
    op.node.transform.p=[5+i*16,16,5];
    publish(p,op);
    if (i<LIFE_LIMITS.pendingPerWork) request(p,i);
    else assert.throws(()=>request(p,i),{code:'LIFE_INVITE_LIMIT'});
  }
  act(user,'display','slot.revoke',{slotId:'shelf',to:people[0].userId});
  request(people.at(-1),people.length-1);
});

test('full receipt table retires its oldest receipt, and empty rate buckets are pruned on the next read',()=>{
  const lifeReceipts=new Map();
  const state={lifeReceipts,lifeRates:new Map(),lifeInvitations:new Map()};
  const now=1700000000000;
  const guards=createLifeGuards({state,schedulePersist(){},upgrade(){},live(){return true}});
  const key=i=>JSON.stringify([worldSlug,'participant-'+Math.floor(i/LIFE_LIMITS.actorReceipts),'r'+i]);
  for(let i=0;i<ACTION_LIMITS.receipts;i++) lifeReceipts.set(key(i),{expires:now+day});
  guards.prepare(now);
  const commit=guards.charge(now,'new-user',JSON.parse(key(ACTION_LIMITS.receipts))[1],true,true);
  commit(key(ACTION_LIMITS.receipts),{expires:now+day});
  assert.equal(lifeReceipts.size,ACTION_LIMITS.receipts);
  assert.equal(lifeReceipts.has(key(0)),false);
  assert.equal(lifeReceipts.has(key(1)),true);
  assert.equal(state.lifeRates.size,1);
  guards.prepare(now+60000);
  assert.equal(state.lifeRates.size,0);
});

test('pre-ledger invitations recover their original deadline and acquire matching evidence for both human participants',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'life-upgrade-'));
  const snapshotPath=path.join(dir,'state.json');
  t.after(async()=>{
    for (const p of [snapshotPath,snapshotPath+'.wal']) await rm(p,{force:true});
    await rmdir(dir);
  });
  const a=fixture({snapshotPath});
  a.publish(a.owner,cup(),cup('extra'));
  a.publish(a.user,shelf('approve'));
  const first=a.act(a.owner,'cup','item.lend',{to:a.user.userId}).item.offer;
  a.act(a.owner,'display','slot.request',a.target(a.owner,'extra'));
  await a.store.flushPersistence();
  const old=JSON.parse(await readFile(snapshotPath,'utf8'));
  delete old.lifeInvitations;
  for(const [,row] of old.lifeRows) {
    if (row.offer) delete row.offer.invitationId;
    for(const k of row.rights) delete k.invitationId;
  }
  await writeFile(snapshotPath,JSON.stringify(old),'utf8');
  const b=fixture({snapshotPath,reload:true});
  const incoming=b.menu(b.user,'cup').item.offer;
  assert.equal(incoming.until,first.until);
  assert.equal(incoming.snapshotHash,first.snapshotHash);
  assert.equal(incoming.invitationId,b.menu(b.owner,'cup').item.offer.invitationId);
  assert.equal(b.store.readLife(worldSlug,b.user).invitations.length,2);
  b.act(b.user,'cup','item.accept');
  b.act(b.user,'display','slot.grant',{to:b.owner.userId,...b.target(b.user,'extra')});
  await b.store.flushPersistence();
  const c=fixture({snapshotPath,reload:true});
  const actions=c.store.readLife(worldSlug,c.owner).invitations;
  assert.equal(actions.length,2);
  assert.ok(actions.every(v=>v.status==='accepted'));
  c.advance(LIFE_LIMITS.invitationDays*day);
  assert.equal(c.store.readLife(worldSlug,c.user).invitations.length,0);
  await c.store.flushPersistence();
  assert.deepEqual(JSON.parse(await readFile(snapshotPath,'utf8')).lifeInvitations,[]);
});
