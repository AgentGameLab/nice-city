import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { canonicalHash, createUgcStore } from '../lib/ugc-store.mjs';
import { lifeNode, vicinity } from '../../src/ugc/life-state.js';
import { LIFE_LIMITS } from '../../tools/wishdesk-contract.mjs';

const {nodes} = JSON.parse(await readFile(new URL('../../scenes/polite-coast.json', import.meta.url), 'utf8'));
const anchor = nodes.find(n => n.id === 'n_pc0007');
const slug = 'polite-coast';
const id = 'test_seat';
const grip = {id:'view', pose:'sit', cap:1, p:[0,.48,0], r:[0,90,0]};
const bench = {
  id, kind:'box', transform:{p:[19.6,15,-5.8], r:[0,0,0], s:[1,1,1]}, params:{size:[1,.8,2]},
  meta:{workId:'test_view', parcelId:anchor.meta.parcelId, attribution:anchor.meta.attribution, grips:[grip]},
};
function city(extra = [bench], options = {}) {
  return createUgcStore({allowDemoLogin:true, privateBetaLock:false,
    sceneLoader: () => ({nodes:[anchor,...extra]}), ...options});
}
const login = (store,userId) => store.resolvePrincipalFromToken(store.demoLogin({userId}).token);
const menu = (store,who) => store.readLife(slug,who,id).items[0];
function act(store,who,requestId,kind='world.grip') {
  const data = {requestId,kind,args:{nodeId:id,gripId:grip.id},expected:menu(store,who).expected};
  return store.actLife(slug,who,data,requestId,Buffer.byteLength(JSON.stringify(data))).item;
}

test('the first public coast advertises a real seat without granting edit or plot rights', () => {
  let now = Date.now();
  const store = city([bench], {now:()=>now});
  const visitor = login(store,'visitor'), next = login(store,'next');
  const guest = menu(store,null);
  assert.deepEqual(guest.actions, []);
  assert.throws(() => act(store,null,'guest'), {code:'UNAUTHORIZED'});
  const render = file => JSON.parse(store.getPublicRenderEncoded(slug,file).buffer);
  const [chunk] = render('render-1.json').chunks;
  const packed = render('block-'+chunk.hash+'.json').items.find(([key])=>key===id);
  assert.deepEqual(packed[9].grips,[grip]);
  const client = new Map([[id,{json:{meta:packed[9],transform:{p:packed[4]}}}]]);
  assert.ok(lifeNode(client,guest));
  const scan = vicinity(client,{mode:'walk',x:19,z:-6});
  assert.deepEqual(scan.nearby,[id]);
  assert.equal(store.readLife(slug,visitor,null,scan.chunks[0]).items[0].nodeId,id);
  assert.equal(act(store,visitor,'sit').grips[0].mine,true);
  assert.throws(() => act(store,next,'taken'), {code:'SEAT_TAKEN'});
  assert.throws(() => act(store,next,'other','world.release'), {code:'CUSTODY_DENIED'});
  act(store,visitor,'leave','world.release');
  act(store,next,'next');
  now += LIFE_LIMITS.seatSec*1000;
  assert.equal(menu(store,null).grips[0].used,0);
  assert.equal(store.getPublicHead(slug).publishedRev,1);
  assert.equal(store.getWorld(slug).litPlots,city([]).getWorld(slug).litPlots);
  assert.deepEqual(store.listOwnedParcelIds(slug,visitor),[]);
  assert.throws(() => store.claimParcel({worldSlug:slug,principal:visitor,gx:1,gz:-1}), {code:'PARCEL_OCCUPIED'});
  assert.throws(() => store.commitOps({worldSlug:slug,principal:visitor,requestId:'erase',ops:[{op:'remove',id}]}),
    {code:'WORK_EDIT_REQUIRES_APPROVAL'});
});

test('a seat checks the live Agent grant, including revocation and world scope', () => {
  const store = city();
  const user = login(store,'visitor');
  function pair(scopes,worldSlug=slug) {
    const {userCode,deviceCode} = store.createDeviceCode({scopes});
    store.approveDeviceCode({ownerUserId:user.userId,userCode,scopes,worldSlug});
    return store.resolvePrincipalFromToken(store.exchangeDeviceToken({deviceCode}).accessToken);
  }
  const readOnly = pair(['world:read']), otherWorld = pair(['life.act'],'moon-bay');
  assert.throws(()=>menu(store,readOnly),{code:'SCOPE_DENIED'});
  assert.throws(()=>menu(store,otherWorld),{code:'WORLD_ACCESS_DENIED'});
  const agent = pair(['life.act']);
  assert.equal(act(store,agent,'sit').grips[0].mine,true);
  store.revokeGrant({grantId:agent.grantId,ownerUserId:user.userId});
  assert.throws(()=>menu(store,agent),{code:'SCOPE_DENIED'});
  assert.equal(menu(store,null).grips[0].used,0);
});

test('seed registration checks identity, policy, valid declarations and cumulative work limits', () => {
  const copy = meta => ({...bench,meta:{...bench.meta,...meta}});
  assert.equal(menu(city([bench],{revokedLifeHashes:[canonicalHash(bench)]}),null), undefined);
  assert.equal(menu(city([copy({grips:[{...grip,pose:'hold'}]})]),null), undefined);
  assert.throws(()=>city([copy({attribution:undefined})]),{code:'WORK_EDIT_REQUIRES_APPROVAL'});
  assert.throws(()=>city([copy({attribution:{...bench.meta.attribution,ownerId:'visitor'}})]),
    {code:'WORK_EDIT_REQUIRES_APPROVAL'});
  assert.throws(()=>city([{...bench,params:{size:[0,0,0]}}]),{code:'BOX_SIZE_EXPECTED'});
  assert.throws(()=>city([copy({grips:[{...grip,cap:0}]})]),{code:'INVALID_GRIP'});
  assert.throws(()=>city(Array.from({length:LIFE_LIMITS.grips+1},(_,i)=>({...bench,id:id+i}))),
    {code:'INVALID_GRIP'});
});

async function snapshot(t) {
  const dir=await mkdtemp(path.join(tmpdir(),'coast-seats-'));
  const snapshotPath=path.join(dir,'snapshot.json');
  t.after(async()=>{
    for(const file of [snapshotPath,snapshotPath+'.wal']) await rm(file,{force:true});
    await rmdir(dir);
  });
  return snapshotPath;
}

test('restart resumes the saved world and never promotes unregistered legacy grips', async t => {
  const snapshotPath=await snapshot(t);
  const first=city([bench],{snapshotPath,revokedLifeHashes:[canonicalHash(bench)]});
  login(first,'visitor');
  await first.flushPersistence();
  const second=city([bench],{snapshotPath});
  assert.equal(menu(second,null),undefined);
  await second.flushPersistence();
});

test('a saved seat keeps its lease on restart but not beyond its original expiry', async t => {
  let now=Date.now();
  const options={snapshotPath:await snapshot(t),now:()=>now};
  const first=city([bench],options);
  const held=act(first,login(first,'visitor'),'sit').grips[0];
  await first.flushPersistence();
  const restored=city([],options);
  assert.equal(menu(restored,null).grips[0].used,1);
  now=held.until;
  assert.equal(menu(restored,null).grips[0].used,0);
  await restored.flushPersistence();
});
