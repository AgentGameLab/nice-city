import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { forecast, openManifest } from '../lib/city-clock.mjs';
import { sampleClock } from '../../src/ugc/world-clock.js';
import {createUgcStore,DEFAULT_CONSENT_VERSION} from '../lib/ugc-store.mjs';

const base=Date.parse('2026-01-01T08:30:00Z');
const world={slug:'polite-coast',mode:'open'};
const hour=3600000;
test('shared clock • exact dawn, dusk, night, tide and renderer parity across time zones',()=>{
  const table=forecast(world,base);
  assert.equal(table.weather.length,36);
  for (const [sec,phase,h] of [[0,'dawn',5],[3600,'day',8],[12600,'sunset',16.5],[18000,'night',19.5],[21600,'dawn',5]]) {
    const at = base+sec*1000;
    const now=sampleClock(table,at);
    const snapshot=forecast(world,at);
    assert.equal(now.phase,phase);
    assert.equal(now.hour,h);
    assert.equal(now.night,phase==='night');
    for (const key of Object.keys(now)) assert.equal(now[key],snapshot[key]);
  }
  assert.equal(sampleClock(table,base+15300000).lowTide,true);
  assert.equal(sampleClock(table,base+15300000).tideM,-0.4);
  assert.equal(sampleClock(table,base+18*hour).weatherKind,null);
  assert.throws(()=>forecast({...world,mode:'private'},base),{status:404});
});

test('a 90-minute world with default slots and rain enabled has rainy periods after the first cycle',()=>{
  const worldManifest=openManifest('short-world',{version:1,template:'blank',clock:{cycleSec:5400,rainPercent:40}});
  const city={slug:'short-world',mode:'open',createdAt:new Date(base).toISOString(),worldManifest};
  const table=forecast(city,base);
  assert.equal(table.slotSec,600);
  assert.equal(table.weather.length,9*table.forecastCycles);
  assert.equal(table.cycleSec%table.slotSec,0);
  assert.ok(table.slotSec>=600);
  const rainy=Array.from({length:20},(_,i)=>forecast(city,base+i*5400000).weather).flat().filter(slot=>slot.kind==='rain');
  assert.ok(rainy.length>0);
  assert.ok(rainy.every(slot=>slot.from>=base+5400000));
  assert.ok(table.weather.every(slot=>slot.kind===sampleClock(table,slot.from).weatherKind));
});

test('new clocks resolve the largest legal count. Existing single-slot manifests retain their exact weather',()=>{
  const settings=clock=>openManifest('sky',{version:1,template:'blank',clock}).clock;
  for(const [cycleSec,slotSec] of [[3600,600],[5400,600],[21600,1800],[6600,600],[9000,750],[3607,3607]]) {
    assert.equal(settings({cycleSec}).slotSec,slotSec);
  }
  for(const clock of [{cycleSec:3607},{cycleSec:5400,slotSec:5400}]) {
    assert.equal(settings(clock).rainPercent,0);
    assert.throws(()=>settings({...clock,rainPercent:15}),{code:'INVALID_WORLD_CLOCK'});
  }
  const legacy={...settings({cycleSec:5400}),slotSec:5400,rainPercent:40};
  const old=forecast({slug:'sky',mode:'open',createdAt:new Date(base).toISOString(),worldManifest:{clock:legacy}},base);
  assert.equal(old.slotSec,5400);
  assert.equal(old.rainPercent,40);
  assert.equal(old.weather.length,old.forecastCycles);
  assert(old.weather.every(x=>x.kind!=='rain'));
});

test('shared clock • rolling forecasts match, no three rainy periods, no rain at sunset',()=>{
  const count={clear:0,cloudy:0,rain:0};
  let next, streak=0;
  for(let i=0;i<4*365;i++) {
    const {weather}=forecast(world,base+i*6*hour);
    if(next) assert.deepEqual(weather.slice(0,24),next);
    next=weather.slice(12);
    for(const {kind} of weather.slice(0,12)){
      count[kind]++;
      streak=kind==='rain'?streak+1:0;
      assert.ok(streak<3);
      if(!i)assert.equal(kind,'clear');
    }
    assert.notEqual(weather[8].kind,'rain');
  }
  assert.ok(Object.values(count).every(v=>v>0));
  console.log('Coast annual deterministic forecast:',count);
});

test('personal cities • verified owner, explicit visibility, budget isolation and private-by-default',async()=>{
  const inbox=[];
  const s=createUgcStore({allowDemoLogin:true,publicMode:true,privateBetaLock:true,
    selfServeWorlds:true,now:()=>base,sendCityMail:async m=>inbox.push(m)});
  async function owner(email) {
    const request={purpose:'login',email,browser:'local',ip:'127.0.0.1'};
    const {challengeId}=await s.identities.requestEmail(request);
    const code=inbox.at(-1).text.match(/\d{6}/)[0];
    return s.completeEmail({...request,code,challengeId}).user.id;
  }
  const ownerUserId=await owner('owner@example.org');
  assert.equal(s.publicFeatures().features.privateStudio,'private_beta');
  assert.equal(s.publicFeatures().features.createOpenWorld,'open');
  const user = {ownerUserId,selfServe:true,slug:'new-city'};
  assert.throws(()=>s.createWorld({...user,mode:'open'}),{code:'PUBLIC_CONSENT_REQUIRED'});
  assert.throws(()=>s.createWorld({...user,mode:'team'}),{code:'WORLD_TEMPLATE_DENIED'});
  assert.throws(()=>s.createWorld({...user,ownerUserId:s.demoLogin({userId:'demo'}).user.id}),{code:'VERIFIED_OWNER_REQUIRED'});
  const created=s.createWorld(user);
  assert.equal(created.mode,'private');
  assert.equal(created.dataLicenseTier,'private_strict');
  assert.throws(()=>s.worldClock(created.slug),{status:404});
  assert.throws(()=>s.createWorld({...user,slug:'elsewhere'}),{code:'WORLD_LIMIT'});
  const second=await owner('another@example.org');
  const opened=s.createWorld({...user,ownerUserId:second,slug:'new-sky',mode:'open',
    openConsent:{accepted:true,version:DEFAULT_CONSENT_VERSION},
    worldManifest:{version:1,template:'blank',clock:{seed:'plain',cycleSec:3600,slotSec:600,rainPercent:0,tide:{ampM:0}}}});
  assert.equal(opened.mode,'open');
  const clock=s.worldClock(opened.slug);
  assert.equal(clock.epoch,base);
  assert.equal(clock.cycleSec,3600);
  assert.equal(clock.weather.length,18);
  assert.equal(clock.lowTide,false);
  assert(clock.weather.every(x=>x.kind!=='rain'));
  for (const clock of [{epoch:base},{slotSec:1},{seed:{}},{phases:[1,2,3,4]},{rainPercent:41},{tide:{ampM:3}}]){
    assert.throws(()=>openManifest('new-sky',{version:1,template:'blank',clock}),{code:'INVALID_WORLD_CLOCK'});
  }
});
