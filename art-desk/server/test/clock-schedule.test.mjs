import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createUgcStore, DEFAULT_CONSENT_VERSION } from '../lib/ugc-store.mjs';
import { createServer } from '../server.mjs';
import { sampleClock, followClock } from '../../src/ugc/world-clock.js';

const base=Date.parse('2026-01-01T08:30:00Z'), day=86400000;
const slug='forecast-harbor';
const config={cycleSec:5400,seed:'harbor',rainPercent:20,tide:{periodSec:4500,ampM:.7}};
async function verified(s,inbox,email) {
  const login={purpose:'login',email,browser:'sim',ip:'127.0.0.1'};
  const {challengeId}=await s.identities.requestEmail(login);
  return s.completeEmail({...login,challengeId,code:inbox.at(-1).text.match(/\d{6}/)[0]});
}
async function fixture(clock={},snapshotPath=null) {
  let now=base;
  const inbox=[];
  const open=()=>createUgcStore({selfServeWorlds:true,publicMode:true,allowDemoLogin:true,privateBetaLock:false,
    now:()=>now,sendCityMail:async m=>inbox.push(m),snapshotPath});
  const s=open(), owner=await verified(s,inbox,'creator@example.org');
  const other=await verified(s,inbox,'visitor@example.org');
  s.createWorld({slug,mode:'open',ownerUserId:owner.user.id,selfServe:true,worldManifest:{version:1,template:'blank',clock},
    openConsent:{accepted:true,version:DEFAULT_CONSENT_VERSION}});
  const {userCode,deviceCode}=s.createDeviceCode({scopes:['world:read']});
  s.approveDeviceCode({ownerUserId:owner.user.id,worldSlug:slug,userCode,scopes:['world:read']});
  const agent=s.exchangeDeviceToken({deviceCode}).accessToken;
  return {s,owner,other,agent,open,set:t=>{now=t},read:()=>s.worldClock(slug),
    proposal:()=>({clock:config,confirm:true,expected:s.worldClock(slug).expected})};
}

test('only the verified human owner can confirm a new public clock, using either endpoint and a live version',async t=>{
  const {s,owner,other,agent,set,proposal}=await fixture();
  const server=await createServer({publicMode:true,ugcStore:s,vaultSink:{}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise(r=>{server.close(r);server.closeAllConnections()}));
  const origin='http://127.0.0.1:'+server.address().port;
  const url='/gai/v5/worlds/'+slug+'/clock';
  const post=async(token,body,status,prefix='')=>{
    const res=await fetch(origin+prefix+url,{method:'POST',headers:{'content-type':'application/json',
      ...(token && {authorization:'Bearer '+token})},body:JSON.stringify(body)});
    const data=await res.json();
    assert.equal(res.status,status,data.error?.code);
    return data.error || data;
  };
  const request=proposal();
  assert.equal((await post(null,request,401)).code,'UNAUTHORIZED');
  assert.equal((await post(agent,request,403)).code,'HUMAN_SESSION_REQUIRED');
  assert.equal((await post(other.token,request,403)).code,'WORLD_OWNER_REQUIRED');
  assert.equal((await post(owner.token,{...request,confirm:false},422)).code,'CLOCK_CONFIRM_REQUIRED');
  for (const value of [{epoch:base},{cycleSec:10},{slotSec:21600,rainPercent:1},{clockOwner:'other'}]) {
    assert.equal((await post(owner.token,{...request,clock:value},422)).code,'INVALID_WORLD_CLOCK');
  }
  const demo=s.demoLogin({userId:'demo-owner'});
  s.createWorld({slug:'demow',mode:'open',ownerUserId:demo.user.id});
  s.createWorld({slug:'isolated',mode:'private',ownerUserId:owner.user.id});
  assert.throws(()=>s.scheduleWorldClock('demow',demo.token,request),{code:'VERIFIED_OWNER_REQUIRED'});
  assert.throws(()=>s.scheduleWorldClock('isolated',owner.token,request),{code:'PUBLIC_WORLD_NOT_FOUND'});
  set(base+1800001);
  assert.equal((await post(owner.token,request,409)).code,'CLOCK_STALE');
  const fresh=proposal();
  const planned=await post(owner.token,fresh,200,'/api/v4');
  const clock=await (await fetch(origin+url)).json();
  assert.deepEqual(clock.schedule,planned.schedule);
  assert.equal(clock.expected.revision,1);
  assert.equal(clock.schedule.effectiveAt,fresh.expected.publishedThrough);
  assert.equal(JSON.stringify(clock).includes(owner.user.id),false);
  assert.equal((await post(owner.token,fresh,429)).code,'CLOCK_RATE_LIMIT');
});

test('published slots survive polling, WAL restart and a switch inside the next clock’s first slot',async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'clock-plan-'));
  const snapshotPath=path.join(dir,'state.json');
  t.after(async()=>{
    for(const p of [snapshotPath,snapshotPath+'.wal']) await rm(p,{force:true});
    await rmdir(dir);
  });
  const {s,owner,open,set,read,proposal}=await fixture({},snapshotPath);
  set(base+2000000);
  const before=read();
  await s.flushPersistence();
  const clock={...config,cycleSec:8400,slotSec:700};
  const scheduled=s.scheduleWorldClock(slug,owner.token,{...proposal(),clock});
  const cut=before.weather.at(-1).to;
  assert.equal(scheduled.schedule.effectiveAt,cut);
  await s.flushPersistence({checkpoint:false});
  const restarted=open();
  const after=()=>restarted.worldClock(slug);
  const queued=after();
  assert.deepEqual(queued.weather,before.weather);
  assert.equal(queued.next.weather[0].from,cut);
  assert.equal(queued.next.epoch,before.epoch);
  assert(queued.next.weather[0].to-cut<700000);
  for (const {from,to} of before.weather) {
    const now=Math.max(from,base+2000000);
    set(now);
    const rolling=after();
    assert.equal(rolling.weather.at(-1).to,cut);
    assert.deepEqual(rolling.weather,before.weather.filter(slot=>slot.to>now));
    assert.deepEqual(sampleClock(rolling,to-1),sampleClock(before,to-1));
  }
  set(cut);
  const applied=after();
  assert.equal(applied.schedule,null);
  assert.equal(applied.cycleSec,8400);
  assert.equal(applied.epoch,base);
  assert.deepEqual(applied.weather,queued.next.weather);
  assert.deepEqual(sampleClock(queued,cut),sampleClock(applied,cut));
  assert.throws(()=>restarted.scheduleWorldClock(slug,owner.token,proposal()),{code:'CLOCK_RATE_LIMIT'});
  set(base+day+2000000);
  const next=restarted.scheduleWorldClock(slug,owner.token,proposal());
  assert.equal(next.expected.revision,2);
  await restarted.flushPersistence();
});

test('two rainy slots before the cut suppress a third at the beginning of the new table',async()=>{
  // This seed produces three raw rain hashes straddling the boundary.
  const clock={cycleSec:5400,slotSec:600,rainPercent:40,seed:'10'};
  const {s,owner,read,set,proposal}=await fixture(clock);
  const {effectiveAt}=s.scheduleWorldClock(slug,owner.token,{...proposal(),clock:{...clock,tide:config.tide}}).schedule;
  const queued=read();
  assert.deepEqual(queued.weather.slice(-2).map(slot=>slot.kind),['rain','rain']);
  assert.equal(queued.next.weather[0].kind,'cloudy');
  for (const slot of queued.next.weather) {
    set(slot.from);
    assert.deepEqual(read().weather[0],slot);
  }
  assert.equal(queued.next.weather[0].from,effectiveAt);
});

test('the original transition cannot be overwritten after the cooldown when three forecast days are still pending',async()=>{
  const {s,owner,read,set,proposal}=await fixture({cycleSec:86400});
  const request=proposal();
  s.scheduleWorldClock(slug,owner.token,request);
  set(base+day);
  assert.throws(()=>s.scheduleWorldClock(slug,owner.token,proposal()),{code:'CLOCK_ALREADY_SCHEDULED'});
  assert.equal(read().schedule.effectiveAt,base+3*day);
  set(base+3*day);
  assert.equal(read().cycleSec,config.cycleSec);
  assert.throws(()=>s.scheduleWorldClock(slug,owner.token,request),{code:'CLOCK_STALE'});
});

test('offline simulation: a synchronized client changes lighting and tide at the published cut even without another response',async t=>{
  const {s,owner,read,proposal,set}=await fixture();
  s.scheduleWorldClock(slug,owner.token,proposal());
  const cut=read().schedule.effectiveAt;
  set(cut-1000);
  const table=read();
  let mono=0,sample;
  const old=globalThis.document;
  globalThis.document=new EventTarget();
  const client=followClock({slug,get:async()=>({ok:true,json:async()=>table,headers:new Headers()}),
    mono:()=>mono,apply:value=>{sample=value}});
  t.after(()=>{client.close();if(old)globalThis.document=old;else delete globalThis.document});
  await new Promise(setImmediate);
  client.tick();
  assert.equal(client.table().cycleSec,21600);
  mono=1000;
  client.tick();
  assert.equal(client.table().cycleSec,config.cycleSec);
  assert.deepEqual(sample,{...sampleClock(table.next,cut),serverNow:cut});
  mono=table.next.weather.at(-1).to-cut+1000;
  client.tick();
  assert.equal(sample,null);
});
