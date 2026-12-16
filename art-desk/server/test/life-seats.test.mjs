import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { createServer } from '../server.mjs';
import { createLifeClient, SEAT_EVIDENCE_MS, takenSeats } from '../../src/ugc/life-state.js';
import { LIFE_ACTIONS, LIFE_LIMITS } from '../../tools/wishdesk-contract.mjs';

// life.js is wired against a mock visuals interface: the scene and menu are
// replaced only for imports made from life.js itself.
const stub = source => ({url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true});
registerHooks({resolve(specifier, context, next) {
  if (context.parentURL?.endsWith('/src/ugc/life.js')) {
    if (specifier === './life-scene.js') {
      return stub('export const mountLifeScene=(...a)=>globalThis.__lifeVisuals(...a);export const seatTransform=()=>({});');
    }
    if (specifier === './life-menu.js') return stub('export const label=k=>k;export const renderLifeMenu=()=>{};');
  }
  return next(specifier,context);
}});

const sit = {id:'view',pose:'sit',cap:1,p:[0,.48,0],r:[0,90,0]};
const lie = {id:'nap',pose:'lie',cap:2,p:[0,.4,.6],r:[0,0,0]};
const version = {runtimeEpoch:'a',stateRev:1,subjectRev:1,generation:'a',policyVer:1};
const node = (workId, grips, subjectRev = 1) => ({json:{kind:'box',transform:{p:[3,16,3]},meta:{workId,subjectRev,grips}}});
const nodes = new Map([['bench',node('bench',[sit,lie])],['sofa',node('sofa',[{...sit,id:'left',cap:2}])]]);
// A server grip view: the declaration plus occupancy for this viewer only.
const view = (g, used, mine = false, extra = {}) => ({...g,used,mine,...extra});
const row = (nodeId, grips, extra = {}) => ({nodeId,workId:nodeId,expected:version,actions:[],grips,slots:[],item:null,...extra});
const rows = list => new Map(list.map(r=>[r.nodeId,r]));

test('only a full sit someone else holds, as declared locally, is reported without identity', () => {
  const leak = {uid:'writer',displayName:'Writer',actor:'human:writer',until:9e12,idleUntil:9e12};
  const items = takenSeats(nodes, rows([row('bench',[view(sit,1,false,leak),view(lie,2)])]));
  assert.deepEqual(items,[{nodeId:'bench',grip:{id:'view',pose:'sit',p:[0,.48,0],r:[0,90,0]}}]);
  assert.doesNotMatch(JSON.stringify(items),/writer|Writer|until|used|mine|cap/);
  // The result never aliases the local declaration.
  items[0].grip.p[1] = 9;
  assert.equal(sit.p[1],.48);
  const none = list => assert.deepEqual(takenSeats(nodes,rows(list)),[]);
  none([row('bench',[view(sit,1,true)])]);                                  // mine
  none([row('sofa',[view({...sit,id:'left',cap:2},1)])]);                   // free place left
  none([row('sofa',[view({...sit,id:'left',cap:2},2,true)])]);              // full, one is mine
  none([row('bench',[view(sit,0)])]);                                       // empty
  none([row('bench',[view(lie,2)])]);                                       // lie is not a sit
  for (const pose of ['hold','wear','stand','lean']) none([row('bench',[view({...sit,pose},1)])]);
  none([row('bench',[view({...lie,pose:'sit'},2)])]);                       // declared pose differs
  none([row('bench',[view({...sit,id:'ghost'},1)])]);                       // grip not declared here
  none([row('bench',[view({...sit,p:[0,2,0]},1)])]);                        // another declaration's place
  none([row('bench',[view({...sit,r:[0,0,0]},1)])]);
  none([row('bench',[view({...sit,cap:2},2)])]);                            // another declaration's capacity
  none([row('bench',[{...sit,used:1}])]);                                   // no explicit mine
  none([row('bench',[view(sit,'1')])]);
  none([row('bench',[view(sit,1)],{workId:'other'})]);                     // same node id, another work
  none([row('bench',[view(sit,1)],{expected:{...version,subjectRev:2}})]); // another revision
  none([row('bench',[view(sit,1)],{item:{location:'home'}})]);             // a carried item is no seat
  none([row('missing',[view(sit,1)])]);
  none([row('missing',[view(sit,1)],{workId:undefined})]);
  const unversioned = new Map([['bench',{json:{meta:{...nodes.get('bench').json.meta,subjectRev:undefined}}}]]);
  assert.deepEqual(takenSeats(unversioned,rows([row('bench',[view(sit,1)],{expected:{}})])),[]);
  assert.deepEqual(takenSeats(nodes,new Map([['sofa',row('bench',[view(sit,1)])]])),[]);
  assert.equal(takenSeats(nodes,rows([row('bench',[view(sit,1),view(sit,1)])])).length,1);
});

const caps = {ok:true,data:{life:{actions:LIFE_ACTIONS,limits:LIFE_LIMITS}}};
const slug = 'harbor-test';
function harness({who = 'visitor', rev = 1} = {}) {
  const t = {clock:1000, who, rev, reply:null, pending:[]};
  t.client = createLifeClient({slug,owner:()=>t.who,revision:()=>t.rev,now:()=>t.clock,changed:()=>{},failure:()=>{},
    request:async url=>{
      if (url.endsWith('capabilities')) return caps;
      if (t.hold) return new Promise(r=>t.pending.push(r));
      return t.reply(url);
    }});
  t.seats = (since) => t.client.seats(nodes,since).items;
  return t;
}
const full = [row('bench',[view(sit,1)])];
const ok = (items, extra = {}) => ({ok:true,data:{items,serverTime:5000,...extra}});
const personal = (t, extra = {}) => ok([],{viewerId:t.who,worldSlug:slug,returns:[],...extra});

test('evidence expires a bounded time after its request, however late the reply', async () => {
  const t = harness();
  t.reply = url => url.includes('?') ? ok(full) : personal(t);
  await t.client.refresh(['c_0_0']);
  assert.equal(t.seats().length,1);
  assert.deepEqual(t.client.seats(nodes).until,1000+SEAT_EVIDENCE_MS);
  t.clock += SEAT_EVIDENCE_MS-1;
  assert.equal(t.seats().length,1);
  t.clock += 1;
  assert.deepEqual(t.client.seats(nodes),{items:[],until:0});
  // A reply that took longer than the bound never shows a seat.
  t.hold = true;
  const late = t.client.refresh(['c_0_0']);
  await new Promise(setImmediate);
  t.clock += SEAT_EVIDENCE_MS;
  t.pending.forEach((r,i)=>r(i ? ok(full) : personal(t)));
  await late;
  assert.equal(t.client.state.ready,true);
  assert.deepEqual(t.seats(),[]);
  // Free and own seats clear the hint on the next fresh read.
  t.hold = false;
  t.reply = url => url.includes('?') ? ok([row('bench',[view(sit,1,true)])]) : personal(t);
  await t.client.refresh(['c_0_0']);
  assert.deepEqual(t.seats(),[]);
  // A page that became visible after the read does not reuse it.
  t.reply = url => url.includes('?') ? ok(full) : personal(t);
  await t.client.refresh(['c_0_0']);
  assert.equal(t.seats(t.clock).length,1);
  assert.deepEqual(t.seats(t.clock+1),[]);
});

test('offline, account, revision and out-of-order replies never keep or restore a seat', async () => {
  const t = harness();
  t.reply = url => url.includes('?') ? ok(full) : personal(t);
  await t.client.refresh(['c_0_0']);
  assert.equal(t.seats().length,1);
  t.reply = () => ({ok:false,status:0,offline:true});
  await t.client.refresh(['c_0_0']);
  assert.equal(t.client.state.unavailable,true);
  assert.deepEqual(t.seats(),[]);
  t.reply = url => url.includes('?') ? ok(full) : personal(t);
  await t.client.refresh(['c_0_0']);
  assert.equal(t.seats().length,1);
  t.who = 'writer';
  assert.deepEqual(t.seats(),[], 'another account sees nothing before the reset');
  t.who = 'visitor';
  t.rev = 2;
  assert.deepEqual(t.seats(),[], 'a new world revision sees nothing before the reset');
  t.rev = 1;
  // A request from before a reset, answered afterwards, is discarded.
  t.hold = true;
  const old = t.client.refresh(['c_0_0']);
  await new Promise(setImmediate);
  t.who = 'writer';
  t.client.reset();
  t.pending.splice(0).forEach((r,i)=>r(i ? ok(full) : ok([],{viewerId:'visitor',worldSlug:slug})));
  await old;
  assert.equal(t.client.state.rows.size,0);
  assert.deepEqual(t.seats(),[]);
  // Logging out, and the old account's late reply, also restore nothing.
  t.hold = false;
  t.reply = url => url.includes('?') ? ok(full) : personal(t);
  await t.client.refresh(['c_0_0']);
  assert.equal(t.seats().length,1);
  t.who = null;
  assert.deepEqual(t.seats(),[]);
  t.client.dispose();
  assert.deepEqual(t.seats(),[]);
});

test('a reply scoped to another world or viewer is rejected, public chunks without scope are accepted', async () => {
  for (const who of ['visitor',null]) {
    const t = harness({who});
    const chunk = extra => url => url.includes('?') ? ok(full,extra) : personal(t);
    t.reply = chunk({});
    await t.client.refresh(['c_0_0']);
    assert.equal(t.seats().length,1, String(who));
    for (const extra of [{worldSlug:'other-world'},{viewerId:'someone'},{viewerId:'visitor',worldSlug:'other-world'}]) {
      if (who && extra.viewerId === who && !extra.worldSlug) continue;
      t.reply = chunk(extra);
      await t.client.refresh(['c_0_0']);
      assert.equal(t.client.state.unavailable,true, JSON.stringify(extra));
      assert.deepEqual(t.seats(),[]);
    }
    t.reply = chunk({worldSlug:slug});
    await t.client.refresh(['c_0_0']);
    assert.equal(t.seats().length,1);
  }
  // The same node id in another world's map: different work, never a seat here.
  const t = harness();
  t.reply = url => url.includes('?') ? ok([{...full[0],workId:'other-bench'}]) : personal(t);
  await t.client.refresh(['c_0_0']);
  assert.equal(t.client.state.ready,true);
  assert.deepEqual(t.seats(),[]);
});

test('over the public protocol a visitor learns a seat is full only while someone else holds it', async t => {
  const store = createUgcStore({privateBetaLock:false,allowDemoLogin:true});
  const login = userId=>store.demoLogin({userId}).token;
  const a = login('writer'), b = login('visitor');
  const owner = store.resolvePrincipalFromToken(a);
  const world = 'seat-test', other = 'seat-other';
  for (const s of [world,other]) store.createWorld({slug:s,ownerUserId:owner.userId,mode:'open'});
  const add = {op:'add',node:{id:'bench',kind:'box',name:'bench',params:{size:[1,.8,2]},transform:{p:[3,16,3]},
    meta:{workId:'bench',grips:[sit]}}};
  for (const s of [world,other]) store.commitOps({worldSlug:s,principal:owner,requestId:'add-'+s,ops:[add]});
  const server = await createServer({publicMode:true,ugcStore:store,vaultSink:{}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections()}));
  const local = new Map([['bench',{json:{...add.node,meta:{...add.node.meta,subjectRev:1}}}]]);
  function connect(token, s = world) {
    return createLifeClient({slug:s,owner:()=>token && store.resolvePrincipalFromToken(token).userId,revision:()=>1,
      changed:()=>{},failure:()=>{},request:async (url,opts={})=>{
        const res = await fetch('http://127.0.0.1:'+server.address().port+url,{...opts,headers:{
          ...opts.headers,'content-type':'application/json',...(token && {authorization:'Bearer '+token})}});
        const data = await res.json();
        return {ok:res.ok,data,status:res.status,errorCode:data.error?.code};
      }});
  }
  const sitter = connect(a), visitor = connect(b), spectator = connect(null), elsewhere = connect(b,other);
  const all = [sitter,visitor,spectator,elsewhere];
  const refresh = () => Promise.all(all.map(c=>c.refresh(['c_0_0'])));
  await refresh();
  const bench = sitter.state.rows.get('bench');
  assert.equal(local.get('bench').json.meta.subjectRev,bench.expected.subjectRev);
  for (const c of all) assert.deepEqual(c.seats(local).items,[]);
  assert.ok(await sitter.act(bench,'world.grip',{gripId:'view'}));
  await refresh();
  const expected = [{nodeId:'bench',grip:{id:'view',pose:'sit',p:sit.p,r:sit.r}}];
  assert.deepEqual(sitter.seats(local).items,[], 'my own seat is not someone else\'s');
  assert.deepEqual(visitor.seats(local).items,expected);
  assert.deepEqual(elsewhere.seats(local).items,[], 'the same bench in another world is free');
  // Anonymous readers see exactly what the public chunk discloses.
  assert.equal(spectator.state.ready,true);
  assert.deepEqual(spectator.seats(local).items,expected);
  assert.doesNotMatch(JSON.stringify(visitor.seats(local)),/writer|uid|actor|displayName/);
  assert.ok(await sitter.act(sitter.state.rows.get('bench'),'world.release',{gripId:'view'}));
  await refresh();
  for (const c of all) assert.deepEqual(c.seats(local).items,[]);
});

test('life.js hands the scene only fresh taken seats and clears them on expiry, hiding, logout and exit', async () => {
  const listeners = {doc:{},win:{}}, calls = [];
  const el = () => ({hidden:false,setAttribute(){},append(){},remove(){},focus(){},querySelector:()=>null,
    querySelectorAll:()=>[],contains:()=>false});
  const saved = {document:globalThis.document,window:globalThis.window,fetch:globalThis.fetch,
    setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval,now:Date.now};
  let poll, clock = 50_000, who = 'visitor', hold = false;
  const pending = [], requests = [];
  globalThis.document = {hidden:false,activeElement:null,createElement:el,getElementById:el,
    addEventListener:(k,f)=>{listeners.doc[k]=f},removeEventListener:()=>{}};
  globalThis.window = {addEventListener:(k,f)=>{listeners.win[k]=f},removeEventListener:()=>{}};
  globalThis.setInterval = f => {poll = f; return 1;};
  globalThis.clearInterval = () => {poll = null;};
  Date.now = () => clock;
  globalThis.__lifeVisuals = () => ({sync(){},showSlot(){},cancelCollection(){},collect(){},tick(){},dispose(){},
    setTakenSeats:items => calls.push(structuredClone(items))});
  const body = url => url.endsWith('capabilities') ? {ok:true,life:caps.data.life}
    : url.includes('?') ? {ok:true,items:full,serverTime:clock}
    : {ok:true,items:[],serverTime:clock,viewerId:who,worldSlug:slug,returns:[]};
  globalThis.fetch = async url => {
    requests.push(url);
    const respond = () => ({ok:true,status:200,headers:{get:()=>''},text:async()=>JSON.stringify(body(url))});
    return hold && !url.endsWith('capabilities') ? new Promise(r=>pending.push(()=>r(respond()))) : respond();
  };
  const settle = async () => {for (let i=0;i<20;i++) await new Promise(setImmediate);};
  try {
    const {mountLife} = await import('../../src/ugc/life.js');
    const play = {getState:()=>({mode:'walk',x:3,z:3}),getMode:()=>'walk',setRestSeat(){},playLifeSound(){},visit(){},setMode(){}};
    const life = mountLife({runtime:{nodes},scene:{},slug,play,orbit:{target:{x:3,z:3}},revision:()=>1,focus:()=>null,
      auth:()=>who ? {authenticated:true,user:{id:who}} : null,login(){},toast(){},cycleSec:()=>0,thank(){}});
    const seat = [{nodeId:'bench',grip:{id:'view',pose:'sit',p:sit.p,r:sit.r}}];
    assert.deepEqual(calls,[[]]);
    await settle();
    assert.deepEqual(calls.at(-1),seat);
    assert.ok(requests.every(u=>u.startsWith('/api/v4/gai/v5/')));
    // Polling without new data neither repeats the handoff nor requests early.
    const sent = calls.length, asked = requests.length;
    poll();
    await settle();
    assert.equal(calls.length,sent);
    assert.equal(requests.length,asked);
    // A stalled read: the hint goes away at the bound, the late reply stays dead.
    hold = true;
    clock += 2300;
    poll();
    await settle();
    assert.equal(requests.length,asked+2);
    clock += SEAT_EVIDENCE_MS;
    poll();
    assert.deepEqual(calls.at(-1),[]);
    pending.splice(0).forEach(r=>r());
    await settle();
    assert.deepEqual(calls.at(-1),[]);
    hold = false;
    clock += 2300;
    poll();
    await settle();
    assert.deepEqual(calls.at(-1),seat);
    // Hidden: cleared at once, a reply answered while hidden shows nothing,
    // and a fresh read after the page returns shows the seat again.
    hold = true;
    clock += 2300;
    poll();
    await settle();
    document.hidden = true;
    listeners.doc.visibilitychange();
    assert.deepEqual(calls.at(-1),[]);
    clock += 100;
    pending.splice(0).forEach(r=>r());
    await settle();
    assert.deepEqual(calls.at(-1),[]);
    hold = false;
    document.hidden = false;
    clock += 100;
    listeners.doc.visibilitychange();
    await settle();
    assert.deepEqual(calls.at(-1),seat);
    // A read issued before hiding and answered after the page returns is not revived.
    hold = true;
    clock += 2300;
    poll();
    await settle();
    document.hidden = true;
    listeners.doc.visibilitychange();
    clock += 100;
    document.hidden = false;
    listeners.doc.visibilitychange();
    pending.splice(0).forEach(r=>r());
    await settle();
    assert.deepEqual(calls.at(-1),[], 'a read issued before the page came back stays hidden');
    hold = false;
    clock += 2300;
    poll();
    await settle();
    assert.deepEqual(calls.at(-1),seat);
    // Logout: the next tick resets and clears before any new read.
    who = null;
    poll();
    assert.deepEqual(calls.at(-1),[]);
    await settle();
    assert.deepEqual(calls.at(-1),seat, 'a public chunk still shows the bench is full');
    life.dispose();
    assert.deepEqual(calls.at(-1),[]);
    assert.equal(poll,null);
  } finally {
    Object.assign(globalThis,{document:saved.document,window:saved.window,fetch:saved.fetch,
      setInterval:saved.setInterval,clearInterval:saved.clearInterval});
    Date.now = saved.now;
    delete globalThis.__lifeVisuals;
  }
});
