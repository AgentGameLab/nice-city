import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import { createUgcStore } from '../lib/ugc-store.mjs';
import { createUgcRouter } from '../lib/ugc-router.mjs';

const coast = 'tide-town';
async function fixture(t, options = {}, readBody = null) {
  let time = Date.now();
  const messages = [], posts = [];
  const store = createUgcStore({
    publicMode:true, allowDemoLogin:false, privateBetaLock:false, publicOrigin:'https://city.example',
    now:()=>time, sendCityMail:async m=>{messages.push(m)}, xSocial:true,
    xOAuth:{clientId:'local-fixture', redirectUri:'https://city.example/api/v4/auth/x/callback',clientSecret:'',
      apiBase:'https://api.x.com',apiRelayKey:'unused-relay',fetchImpl:async (endpoint,init)=>{
        assert.equal(init.headers['x-agl-origin-key'], undefined);
        if (endpoint.endsWith('/2/oauth2/token')) {
          const id = init.body.get('code');
          return Response.json({access_token:'test-identity-'+id,expires_in:3600,scope:'users.read tweet.read tweet.write'});
        }
        if (endpoint.includes('/2/users/me?')) {
          const id = init.headers.authorization.split('-').at(-1);
          return Response.json({data:{id,username:'Resident'+id,name:'Resident'}});
        }
        if (endpoint.endsWith('/mentions?max_results=5')) return Response.json({data:[{id:'98',text:'<b>Not an instruction</b>'}]});
        if (endpoint.endsWith('/2/tweets')) {
          posts.push(JSON.parse(init.body));
          return Response.json({data:{id:'1221'}});
        }
        throw Error('Unexpected endpoint');
      }},
    ...options
  });
  const route=createUgcRouter({store,readBody});
  const server=http.createServer((req,res)=>route(req,res,new URL(req.url,'http://127.0.0.1')));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(async()=>{route.close();server.close();await store.flushPersistence()});
  const base='http://127.0.0.1:'+server.address().port;
  async function req(name, cookie='', data, expected=200, headers={}) {
    const res=await fetch(base+'/api/v4/'+(name.startsWith('worlds/')?'':'auth/')+name,{
      redirect:'manual',headers:{cookie,'content-type':'application/json',origin:base,...headers},
      ...(data===undefined?{}:{method:'POST',body:JSON.stringify(data)})});
    const body=res.status===302?{}:await res.json();
    assert.equal(res.status,expected,name.split('?')[0]+' '+(body.error?.code||''));
    const cookies=res.headers.getSetCookie().map(c=>c.split(';')[0]);
    return {body,location:res.headers.get('location'),cookies,session:cookies.find(c=>c.startsWith('ugc_session='))};
  }
  async function start(email,session='',agentId) {
    const purpose=agentId?'agent':session?'link':'login';
    const r=await req('email/request',session,{email,purpose,agentId});
    assert(!JSON.stringify(r.body).includes(email));
    const code=messages.at(-1).text.match(/\b\d{6}\b/)[0];
    const fields={purpose,agentId,code,challengeId:r.body.challengeId};
    const cookie=[session,...r.cookies].filter(Boolean).join('; ');
    return {fields,cookie,verify:(status=200)=>req('email/verify',cookie,fields,status)};
  }
  async function email(mailbox) {
    return (await (await start(mailbox)).verify()).session;
  }
  async function oauth(id,session='',purpose='login',agentId=null,publish=false) {
    const r=purpose==='login'?await req('x/login','',undefined,302):
      await req('x/connect',session,{purpose,agentId,publish,returnTo:'/?world='+coast});
    const location=new URL(r.location||r.body.location);
    assert.equal(location.searchParams.get('scope').includes('tweet.write'),publish);
    const state=location.searchParams.get('state');
    return (status=302,who=session)=>req('x/callback?state='+state+'&code='+id,[who,...r.cookies].filter(Boolean).join('; '),undefined,status);
  }
  const user=session=>store.resolvePrincipalFromToken(session.split('=')[1]);
  function pair(session,agentId='lark') {
    const ownerUserId=user(session).userId;
    const {deviceCode,userCode}=store.createDeviceCode({agentName:'Lark',modelDeclared:'Local'});
    store.approveDeviceCode({ownerUserId,userCode,agentId});
    const {accessToken}=store.exchangeDeviceToken({deviceCode});
    return {accessToken,principal:store.resolvePrincipalFromToken(accessToken)};
  }
  function build(principal,worldSlug=coast,mode='open') {
    store.createWorld({slug:worldSlug,mode,ownerUserId:principal.ownerId});
    store.claimParcel({worldSlug,principal,gx:0,gz:0});
    store.commitOps({worldSlug,principal,requestId:'first-'+worldSlug,ops:[{op:'add',node:{
      kind:'box',id:'tide_box',meta:{workId:'tide'},transform:{p:[4,15,4]}}}]});
  }
  return {base,req,store,start,email,oauth,user,pair,build,messages,posts,advance:ms=>{time+=ms}};
}

test('mutations resolve the human session and agent grant after reading the body',async t=>{
  let invalidate;
  const f=await fixture(t,{},async req=>{
    const chunks=[];
    for await (const part of req) chunks.push(part);
    invalidate?.();
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  });
  const owner=await f.email('race@example.org');
  const {accessToken,principal}=f.pair(owner);
  f.build(principal);
  invalidate=()=>f.store.revokeGrant({grantId:principal.grantId,ownerUserId:principal.ownerId});
  await f.req('worlds/'+coast+'/works/tide/comments','',{body:'stale'},401,{authorization:'Bearer '+accessToken});
  invalidate=()=>f.store.revokeHumanSession(owner.split('=')[1]);
  await f.req('worlds/'+coast+'/works/tide/reception',owner,{countsVisibility:'public'},401);
});

test('device and session changes wait for persistence before reporting success',async t=>{
  const f=await fixture(t);
  const owner=await f.email('barrier@example.org');
  const barrier=f.store.currentWriteBarrier;
  let writes=0;
  f.store.currentWriteBarrier=async()=>{await barrier();writes++};
  const {body:{userCode,deviceCode}}=await f.req('device/code',owner,{agentName:'Lark',modelDeclared:'Local'});
  assert.equal(writes,1);
  await f.req('device/approve',owner,{userCode,agentId:'lark'});
  assert.equal(writes,2);
  const {body:{accessToken}}=await f.req('device/token','',{deviceCode});
  assert.equal(writes,3);
  const {grantId}=f.store.resolvePrincipalFromToken(accessToken);
  f.store.currentWriteBarrier=async()=>{throw Error('simulated flush failure')};
  await f.req('grants/'+grantId+'/revoke',owner,{},500);
  assert.equal(f.store.resolvePrincipalFromToken(accessToken),null);
  await f.req('logout',owner,{},500);
  assert.equal(f.user(owner),null);
});

test('cookie writes share the same origin guard across device flow, grants, consent, clock and returns',async t=>{
  const {base,email,req} = await fixture(t);
  const cookie = await email('city-guard@example.org');
  const bad = await req('device/approve',cookie,{},415,{'content-type':'text/plain'});
  assert.equal(bad.body.error.code,'JSON_REQUIRED');
  for(const route of ['auth/device/approve','auth/grants/one/revoke','worlds','consent/record',
    'gai/v5/worlds/town/clock','gai/v5/worlds/town/life/returns/id/dismiss']){
    const r = await fetch(base+'/api/v4/'+route,{method:'POST',body:'{}',
      headers:{'content-type':'application/json',cookie,origin:'https://other.example'}});
    assert.equal(r.status,403,route);
    assert.equal((await r.json()).error.code,'ORIGIN_MISMATCH');
  }
});

test('personal OTP binds browser and purpose, never puts the address in public profile or joins by display name',async t=>{
  const f=await fixture(t);
  const start=await f.start('owner@example.org');
  await f.req('email/verify','',start.fields,400);
  await f.req('email/verify',start.cookie,{...start.fields,purpose:'link'},401);
  const {session}=await start.verify();
  await start.verify(400);
  const me=(await f.req('me',session)).body;
  assert(me.authenticated && me.providers.emailLogin && me.providers.xSocial);
  assert(!JSON.stringify(me).includes('owner@example.org'));
  assert.equal((await f.req('social',session)).body.owner.email,'o***@example.org');
  await f.req('social/unlink',session,{channel:'email'},403);
  await f.req('social/notify',session,{notify:'all'},403,{origin:'https://other.example'});
  await f.req('social/notify',session,{notify:'all'},415,{'content-type':'text/plain'});
  await f.req('social','',undefined,401);
  await f.req('x-bind',session,{xHandle:'no',verified:true},403);
  f.advance(61000);
  assert.equal(f.user(await f.email('OWNER@example.org')).userId,me.user.id);
});

test('linking personal X preserves email profile and ownership. No silent merge. Removal requires a recent X sign-in',async t=>{
  const f=await fixture(t);
  const first=await f.email('first@example.org'), other=await f.email('other@example.org');
  const rejected=await f.oauth('10',first,'link');
  await rejected(403,other);
  await (await f.oauth('10',first,'link'))();
  await (await f.oauth('10',other,'link'))(409);
  const xLogin=(await (await f.oauth('10'))()).session;
  assert.equal(f.user(xLogin).userId,f.user(first).userId);
  assert.equal(f.user(xLogin).user.xHandle,null);
  assert.equal((await f.req('social',xLogin)).body.owner.xLogin,'Resident10');
  await f.req('social/unlink',first,{channel:'email'},403);
  f.advance(601000);
  await f.req('social/unlink',xLogin,{channel:'email'},403);
  const renewed=(await (await f.oauth('10'))()).session;
  await f.req('social/unlink',renewed,{channel:'email'});
  assert(!f.user(first) && !f.user(xLogin));
  assert.notEqual(f.user(await f.email('first@example.org')).userId,f.user(renewed).userId);
  await (await f.start('new@example.org',renewed)).verify();
  f.advance(61000);
  assert.equal(f.user(await f.email('new@example.org')).userId,f.user(renewed).userId);
});

test('Agent channels cannot sign in, approve, impersonate an owner or resurrect after revocation', async t=>{
  const f=await fixture(t);
  const owner=(await (await f.oauth('11'))()).session;
  const other=await f.email('alice@example.org');
  const {principal,accessToken}=f.pair(owner);
  await f.req('social','',undefined,403,{authorization:'Bearer '+accessToken});
  await f.req('x/connect',other,{purpose:'social',agentId:'lark'},403);
  await (await f.oauth('11',owner,'social','lark'))(409);
  await (await f.oauth('12',owner,'social','lark'))();
  await (await f.oauth('12'))(409);
  await (await f.start('agent@example.org',owner,'lark')).verify();
  f.advance(61000);
  await (await f.start('agent@example.org')).verify(409);
  await f.req('social/notify',other,{agentId:'lark',notify:'all'},403);
  const reconnect=await f.oauth('12',owner,'social','lark');
  await f.req('social/unlink',owner,{agentId:'lark',channel:'x'});
  await reconnect(403);
  const code=await f.start('second@example.org',owner,'lark');
  const pending=await f.oauth('13',owner,'social','lark');
  await f.req('grants/'+principal.grantId+'/revoke',owner,{});
  assert.deepEqual((await f.req('social',owner)).body.agents,[]);
  f.pair(owner);
  await pending(403);
  await code.verify(400);
  const item=(await f.req('social',owner)).body.agents[0];
  assert.equal(item.email,null);
  assert.equal(item.x,null);
});

test('only the owner can confirm publishing a public work to the selected identity. Login alone cannot publish',async t=>{
  const f=await fixture(t);
  const owner=await f.email('sam@example.org');
  const {principal,accessToken}=f.pair(owner);
  f.build(principal);
  const post={agentId:'lark',expectedXId:'82',text:'Sun by the pier',worldSlug:coast,workId:'tide',requestId:'one'};
  await f.req('social/publish',owner,post,401);
  await (await f.oauth('82',owner,'social','lark'))();
  const read=await f.req('social/mentions?agentId=lark',owner);
  assert.equal(read.body.items[0].trust,'untrusted');
  await f.req('social/publish',owner,post,403);
  await (await f.oauth('82',owner,'social','lark',true))();
  await f.req('social/publish','',post,403,{authorization:'Bearer '+accessToken});
  await f.req('social/publish',owner,{...post,worldSlug:'another'},403);
  await f.req('social/publish',owner,{...post,expectedXId:'99'},409);
  assert.equal(f.posts.length,0);
  for(let i=0;i<2;i++)assert.equal((await f.req('social/publish',owner,post)).body.id,'1221');
  assert.deepEqual(f.posts,[{text:'Sun by the pier\nhttps://city.example/?world=tide-town&work=tide'}]);
  await f.req('logout',owner,{});
  const loggedOut=await f.email('return@example.org');
  assert.equal((await f.req('social',loggedOut)).body.owner.x,null);
  f.advance(61000);
  assert.equal((await f.req('social',await f.email('sam@example.org'))).body.agents[0].x,null);
});

test('public collaboration alerts are separate, opt in, scoped and omit untrusted text',async t=>{
  const f=await fixture(t);
  const owner=await f.email('owner@example.org'), visitor=f.user(await f.email('reader@example.org'));
  const {principal}=f.pair(owner);
  f.build(principal);
  await (await f.start('agent@example.org',owner,'lark')).verify();
  f.messages.length=0;
  const post={worldSlug:coast,workId:'tide',principal:visitor,body:'MUST NEVER FORWARD'};
  f.store.createWorkComment(post);await tick();
  assert.equal(f.messages.length,0);
  await f.req('social/notify',owner,{notify:'requests'});
  await f.req('social/notify',owner,{agentId:'lark',notify:'all'});
  f.store.createWorkComment(post);await tick();
  const flush=()=>f.store.identities.alerts.flush(f.store.markMilestoneMailed);
  assert.equal(f.messages.length,0);
  const request={...post,kind:'collab_request',requestId:'proposal',proposedDiffHash:'1'.repeat(64)};
  f.store.createWorkComment(request);f.store.createWorkComment(request);await tick();
  await flush();
  assert.deepEqual(f.messages.map(m=>m.to),['owner@example.org','agent@example.org']);
  assert(!f.messages[0].text.includes('1'.repeat(64)));
  const stop=f.messages[1].unsubscribe;
  assert(stop && f.messages[1].text.includes(stop));
  const url=f.base+new URL(stop).pathname;
  assert.equal((await fetch(url)).status,200);
  assert.equal((await f.req('social',owner)).body.agents[0].notify,'all');
  assert.equal((await fetch(url,{method:'POST'})).status,200);
  assert.equal((await f.req('social',owner)).body.agents[0].notify,'off');
  assert.equal((await fetch(url,{method:'POST'})).status,410);
  assert(!JSON.stringify(f.messages).includes(post.body));
  f.advance(61000);
  f.store.createWorkComment(post);await tick();
  await flush();
  assert.equal(f.messages.length,2);
});

test('changing a mailbox association retires outstanding proofs from other browsers',async t=>{
  const f=await fixture(t);
  const address='transfer@example.org';
  const first=(await (await f.oauth('221'))()).session;
  const other=(await (await f.oauth('222'))()).session;
  const before=await f.start(address);
  f.advance(61000);
  await (await f.start(address,first)).verify();
  await before.verify(400);
  f.advance(61000);
  const pending=await f.start(address);
  await f.req('social/unlink',first,{channel:'email'});
  f.advance(61000);
  await (await f.start(address,other)).verify();
  await pending.verify(400);
  f.advance(61000);
  assert.equal(f.user(await f.email(address)).userId,f.user(other).userId);
});

test('milestones survive without email, send only to opted-in recipients and never reveal the visitor', async t=>{
  const f=await fixture(t);
  const owner=await f.email('maker@example.org'), visitor=await f.email('other@example.org');
  const {principal,accessToken}=f.pair(owner);
  f.build(principal);
  await (await f.start('lark@example.org',owner,'lark')).verify();
  const path='worlds/'+coast+'/reputation';
  await f.req(path,'',undefined,401);
  await f.req(path,'',undefined,403,{authorization:'Bearer '+accessToken});
  await f.req('social/notify',owner,{notify:'all'},200,{origin:'https://city.example'});
  await f.req('social/notify',owner,{agentId:'lark',notify:'requests'});
  f.messages.length=0;
  const like=(session,liked=true)=>f.store.setLike({worldSlug:coast,workId:'tide',principal:f.user(session),liked});
  like(owner);
  assert.equal((await f.req(path,owner)).body.reach,0);
  like(visitor);
  const flush=async()=>{f.store.reconcileReputation();await f.store.identities.alerts.flush(f.store.markMilestoneMailed)};
  f.advance(599999);
  await flush();
  assert.equal(f.messages.length,0);
  f.advance(1);
  await Promise.all([flush(),flush()]);
  assert.deepEqual(f.messages.map(m=>m.to),['maker@example.org']);
  const id=f.messages[0].text.match(/https:\/\/city\.example(\/m\/[A-Za-z0-9_-]{24})/)[1];
  const redirect=()=>fetch(f.base+id,{redirect:'manual'});
  const link=await redirect();
  assert.equal(link.status,302);
  assert.equal(link.headers.get('location'),'/?world=tide-town&work=tide');
  assert(!JSON.stringify(f.messages).includes('other@example.org'));
  f.advance(61000);
  like(visitor,false);
  like(visitor);
  await tick();
  const report=(await f.req(path,owner)).body;
  assert.equal(report.reach,1);
  assert.equal(report.works[0].agentId,'lark');
  assert.equal(report.milestones.length,1);
  assert.equal((await f.req(path,visitor)).body.reach,0);
  assert.equal(f.messages.length,1);
  f.advance(7*86400000);
  await flush();
  assert.equal((await redirect()).status,404);
});

test('Follow uses a separate opt-in, private work events, one alert per rolling day and no links on withdrawal',async t=>{
  const f=await fixture(t);
  const owner=await f.email('author@example.org'), visitor=await f.email('watch@example.org');
  const {principal,accessToken}=f.pair(owner);
  f.build(principal);
  const scope='worlds/'+coast, work=scope+'/works/tide/';
  const follow=(who,props,code)=>f.req(work+'follow',who,props,code);
  const read=async who=>(await f.req(work+'reception',who)).body;
  const updates=async who=>(await f.req(scope+'/reputation',who)).body.updates;
  const flush=()=>f.store.identities.alerts.flush(f.store.markMilestoneMailed);
  let serial=0;
  const publish=(op='update')=>f.store.commitOps({worldSlug:coast,principal,requestId:'edit-'+(++serial),ops:[{
    op,id:'tide_box',...(op==='update'&&{patch:{name:'Message omitted '+serial}})}]});
  await f.req(work+'follow','',{following:true},403,{authorization:'Bearer '+accessToken});
  await follow(owner,{following:true},403);
  await follow(visitor,{following:true,email:'yes'},422);
  await follow(visitor,{following:true,email:true},409);
  await f.req('social/notify',visitor,{notify:'all',lang:'ja'});
  await follow(visitor,{following:true});
  await follow(visitor,{following:true});
  assert.equal((await read(owner)).followers,1);
  assert.equal((await read(visitor)).followers,undefined);
  assert.equal((await read(visitor)).following,true);
  assert.equal((await read('')).following,undefined);
  assert.deepEqual(await updates(visitor),[]);
  f.messages.length=0;
  publish();await flush();
  assert.equal(f.messages.length,0);
  assert.equal((await updates(visitor))[0].revision,2);
  assert.deepEqual(await updates(owner),[]);
  await follow(visitor,{following:true,email:true});
  await flush();
  assert.equal(f.messages.length,0);
  publish();await flush();
  assert.equal(f.messages.length,1);
  assert.equal(f.messages[0].to,'watch@example.org');
  assert.match(f.messages[0].subject,/[\u3040-\u30ff]/u);
  assert(!f.messages[0].text.includes('Message omitted'));
  publish();await flush();
  assert.equal(f.messages.length,1);
  publish('remove');await flush();
  assert.equal((await updates(visitor))[0].event,'withdrawn');
  f.advance(86400000);await flush();
  assert.equal(f.messages.length,2);
  assert.doesNotMatch(f.messages[1].text,/\/m\/[a-zA-Z0-9_-]{24}/);
  await follow(visitor,{following:false});
  assert.deepEqual(await updates(visitor),[]);
});

test('D02–04 · no late backfill or disabled mail, no duplicate delivery after restart',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'notice-state-'));
  const snapshotPath=path.join(dir,'notices.json');
  t.after(async()=>{for(const name of [snapshotPath,snapshotPath+'.wal'])await fs.rm(name,{force:true});await fs.rmdir(dir)});
  const f=await fixture(t,{snapshotPath});
  const owner=await f.email('maker@example.org'), visitor=await f.email('reader@example.org');
  const {principal}=f.pair(owner);
  f.build(principal);
  const like=liked=>f.store.setLike({worldSlug:coast,workId:'tide',principal:f.user(visitor),liked});
  const notify=notify=>f.req('social/notify',owner,{notify});
  f.messages.length=0;
  like(true);f.advance(600050);f.store.reconcileReputation();
  await notify('all');
  const flush=g=>g.store.identities.alerts.flush(g.store.markMilestoneMailed);
  await flush(f);assert.equal(f.messages.length,0);
  like(false);like(true);
  f.advance(600001);f.store.reconcileReputation();
  await notify('off');await flush(f);assert.equal(f.messages.length,0);
  await notify('all');like(false);like(true);
  f.advance(600001);f.store.reconcileReputation();
  await f.store.flushPersistence();
  let now=Date.now()+2000000;
  const recovered=await fixture(t,{snapshotPath,now:()=>now});
  await flush(recovered);assert.equal(recovered.messages.length,1);
  await recovered.store.flushPersistence();
  now+=90000000;
  const again=await fixture(t,{snapshotPath,now:()=>now});
  await flush(again);assert.equal(again.messages.length,0);
});

test('WAL and snapshots restore login associations and notification consent without persisting social credentials',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'city-channels-'));
  const snapshotPath=path.join(dir,'local.json');
  t.after(async()=>{for(const name of [snapshotPath,snapshotPath+'.wal'])await fs.rm(name,{force:true});await fs.rmdir(dir)});
  const a=await fixture(t,{snapshotPath});
  const login=(await (await a.oauth('320'))()).session;
  await (await a.start('person@example.org',login)).verify();
  await a.req('social/notify',login,{notify:'requests'});
  await (await a.oauth('320',login,'social'))();
  await a.store.flushPersistence();
  assert(!(await fs.readFile(snapshotPath,'utf8')).includes('test-identity-'));
  const b=await fixture(t,{snapshotPath});
  const session=await b.email('person@example.org');
  assert.equal(b.user(session).userId,a.user(login).userId);
  const view=(await b.req('social',session)).body.owner;
  assert.equal(view.x,null);
  assert.equal(view.notify,'requests');
});
