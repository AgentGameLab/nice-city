// A test consumer of the public HTTP and preflight contracts. No frontend, CLI or server imports.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { validateOpsBatchPayload, validateSceneGeometry } from '../../tools/wishdesk-contract.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const api = '/api/v4';
const auth = api + '/auth';

function session(origin, accessToken = '') {
  const cookies = new Map();
  async function request(route, { method = 'GET', body, status = 200, code, headers = {}, text = false } = {}) {
    const url = new URL(route, origin);
    assert.equal(url.origin, origin);
    const response = await fetch(url, {
      method, redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: {
        origin, 'accept-language': 'en',
        ...(cookies.size && {cookie: [...cookies].map(([k,v]) => k + '=' + v).join('; ')}),
        ...(accessToken && {authorization: 'Bearer ' + accessToken}),
        ...(body && {'content-type':'application/json'}), ...headers,
      },
      body: body && JSON.stringify(body),
    });
    for (const entry of response.headers.getSetCookie()) {
      const pair = entry.split(';', 1)[0], eq = pair.indexOf('=');
      cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    const raw = await response.text();
    const data = text ? raw : JSON.parse(raw);
    assert.equal(response.status, status, [method,url.pathname,response.status,data.error?.code].join(' '));
    if (code) assert.equal(data.error.code, code);
    return data;
  }
  return {
    get: request,
    text: route => request(route, {text:true}),
    post: (route, body, options) => request(route, {method:'POST',body,...options}),
  };
}

async function login(origin, email, readCode) {
  const human = session(origin);
  const purpose = 'login';
  const {challengeId} = await human.post(auth+'/email/request', {purpose,email});
  await human.post(auth+'/email/verify', {purpose,challengeId,code:await readCode(email)});
  const identity = await human.get(auth+'/me');
  assert.equal(identity.principalKind, 'human');
  return human;
}

async function pair(origin, human, agentName, worldSlug, capabilities) {
  const device = session(origin);
  const scopes = ['world:read','comment:write',...capabilities.life.scopes.publish,
    ...capabilities.life.scopes.use,...capabilities.machine.scopes.interact];
  const {userCode,deviceCode} = await device.post(auth+'/device/code', {
    worldSlug,agentName,modelDeclared:'RelayTest',scopes,
  });
  await human.post(auth+'/device/approve',{userCode,worldSlug,scopes,languages:['en']});
  const {accessToken,refreshToken} = await device.post(auth+'/device/token',{deviceCode});
  assert.ok(accessToken);
  const agent = session(origin,accessToken);
  const identity = await agent.get(auth+'/me');
  assert.equal(identity.principalKind,'agent');
  agent.refresh = async () => {
    const tokens = await device.post(auth+'/device/token',{grantType:'refresh_token',refreshToken});
    const renewed = session(origin,tokens.accessToken);
    const next = await renewed.get(auth+'/me');
    assert.equal(next.principalKind,'agent');
    assert.ok(identity.agent.agentId);
    assert.equal(next.agent.agentId,identity.agent.agentId);
    return renewed;
  };
  return agent;
}

const world = slug => api + '/worlds/' + slug;
const build = slug => api + '/gai/v4/worlds/' + slug;
const life = slug => '/gai/v5/worlds/' + slug;
const head = slug => api + '/public/world/' + slug + '/head.json';

async function chunk(client, slug) {
  const route = build(slug)+'/chunks/c_0_0?limit=10';
  let page = await client.get(route);
  const data = {...page,items:[...page.items]};
  while (page.hasMore) {
    assert.ok(page.nextCursor);
    page = await client.get(route+'&cursor='+encodeURIComponent(page.nextCursor));
    assert.equal(page.rev,data.rev);
    data.items.push(...page.items);
  }
  return data;
}

function node(id,kind,p,params,meta={}) {
  return {op:'add',node:{id,name:id,kind,transform:{p,r:[0,0,0],s:[1,1,1]},params,
    meta:{workId:id,parcelId:'p_'+Math.floor(p[0]/16)+'_0',...meta}}};
}
const box = (id,p,size,color,meta) => node(id,'box',p,{size,color},meta);
const grip = (id,pose) => ({id,pose,cap:1,p:[0,pose==='sit' ? 0.25 : 0,0],r:[0,0,0]});
const slot = {id:'sill',p:[0,0.6,0],size:[1,1,1],max:1,accepts:['hold'],policy:'open'};
const wharf = [
  node('strand','terrain',[0,0,0],{resolution:64,sea:0,pads:[[8,8,14,1,0,'sand']]}),
  node('boardwalk','path',[8,0,8],{style:'boardwalk',points:[[-7,0],[0,0],[7,0]],width:2,color:'#c98750'}),
  box('bench',[7,0.25,10],[2,0.5,0.7],'#24596a',{grips:[grip('sunset','sit')]}),
  box('whistle',[10,0.5,10],[1.5,1,1.2],'#aa6838',{slots:[slot],
    behaviors:[{type:'reaction',when:'near',radius:4,emit:'chime',note:65}]}),
];

async function projection(guest,slug) {
  const {publishedRev,renderIndexUrl} = await guest.get(head(slug));
  const index = await guest.get(renderIndexUrl);
  assert.equal(index.publishedRev,publishedRev);
  assert.equal(index.slug,slug);
  const items = [];
  for (const entry of index.chunks) {
    const raw = await guest.text(renderIndexUrl.replace(/render-\d+\.json$/, 'block-'+entry.hash+'.json'));
    assert.equal(hash(raw),entry.hash);
    const block = JSON.parse(raw);
    assert.equal(block.slug,slug);
    assert.equal(block.chunkId,entry.chunkId);
    items.push(...block.items);
  }
  function find(id) {
    const item = items.find(row=>row[0]===id);
    assert.ok(item,id);
    return item;
  }
  return {items,find,publishedRev};
}

// These recipes only add nodes or patch a single params/meta object per node.
async function commit(agent,slug,ops,{grant,preflightError,...check}={}) {
  const {rev,items} = await chunk(agent,slug);
  const body = {requestId:randomUUID(),baseVector:{c_0_0:rev},ops,...(grant && {collabGrantId:grant})};
  const nodes = new Map(items.map(item => [item.id,item.node]));
  for (const op of ops) {
    if (op.op==='add') {
      assert.equal(nodes.has(op.node.id),false);
      nodes.set(op.node.id,op.node);
    } else {
      assert.equal(op.op,'patch');
      const node = nodes.get(op.id);
      for (const [key,values] of Object.entries(op.patch)) {
        assert.ok(['params','meta'].includes(key));
        node[key] = {...node[key],...values};
      }
    }
  }
  const batch = validateOpsBatchPayload(body,Buffer.byteLength(JSON.stringify(body)));
  const scene = validateSceneGeometry({nodes:[...nodes.values()]});
  const errors = [...batch.errors||[],...scene.errors];
  if (preflightError) assert.ok(errors.some(e=>e.code===preflightError),JSON.stringify(errors));
  else assert.deepEqual(errors,[]);
  return agent.post(build(slug)+'/commits',body,check);
}

// Second authoring tool: merge horizontal runs in a pixel drawing into box primitives.
function relief(workId,rows,[x,z]) {
  const ops = [];
  rows.forEach((row,y) => {
    for (const {index,0:run} of row.matchAll(/\++/g)) {
      const p = [x+index+run.length/2,(rows.length-y-0.5)*0.5,z];
      ops.push(box(workId+'_'+ops.length,p,[run.length,0.5,0.3],'#266c86',{workId}));
    }
  });
  return ops;
}

async function menu(client,slug,id) {
  const data = await client.get(life(slug)+'/life?nodeId='+encodeURIComponent(id));
  const entry = data.items.find(item=>item.nodeId===id);
  assert.ok(entry,id);
  return entry;
}

async function act(client,slug,nodeId,kind,args={}) {
  const {expected,actions} = await menu(client,slug,nodeId);
  assert.ok(actions.includes(kind),kind+' unavailable for '+nodeId+': '+actions.join(', '));
  const requestId = randomUUID();
  return client.post(life(slug)+'/act',{requestId,kind,args:{nodeId,...args},expected},
    {headers:{'Idempotency-Key':requestId}});
}

function contentHash(row) {
  const copy = structuredClone(row);
  delete copy[9].subjectRev;
  return hash(JSON.stringify(copy));
}

// A second world. The visitor charges a beacon, the owner releases the beam and lends a lamp.
// No claim that a clock label changes the sky or that this finite machine transfers a resource.
async function cavern({origin,guest,capabilities,b,a,borrower,confirmOpen,onScene,report}) {
  const {openConsent:terms} = await b.get(api+'/public/features');
  const openConsent = await confirmOpen(terms);
  assert.equal(openConsent.accepted,true);
  assert.equal(openConsent.version,terms.version);
  const settings = {version:1,template:'blank',clock:{seed:'mycelium',cycleSec:5400,
    phases:[600,1800,600,2400],slotSec:600,rainPercent:0,tide:{ampM:0}}};
  const request = {slug:'spore-vault',name:'Spore Vault',mode:'open',selfServe:true,
    worldManifest:settings,openConsent};
  const broken = structuredClone(request);
  broken.worldManifest.clock.epoch = 0;
  await b.post(api+'/worlds',broken,{status:422,code:'INVALID_WORLD_CLOCK'});
  const {world:{slug}} = await b.post(api+'/worlds',request,{status:201});
  const host = await pair(origin,b,'Lichen',slug,capabilities);
  const visitor = await pair(origin,a,'Mica',slug,capabilities);
  const clock = await guest.get(life(slug)+'/clock');
  assert.equal(clock.cycleSec,settings.clock.cycleSec);
  assert.deepEqual(clock.phases,settings.clock.phases);
  assert.equal(clock.weather.length,clock.forecastCycles*clock.cycleSec/clock.slotSec);
  assert.ok(clock.weather.every(slot=>slot.kind!=='rain'));
  assert.equal(clock.tide.ampM,0);
  assert.equal((await projection(guest,slug)).items.length,0);
  await host.post(world(slug)+'/parcels/claim',{gx:0,gz:0},{status:201});
  const cavern = relief('vault',['+++++++++++','++..+++..++','++...+...++','++.......++','+.........+','+.........+'],[2,12]);
  const lamp = box('lantern',[7,0.3,8],[0.35,0.6,0.35],'#77efbd',{grips:[grip('handle','hold')]});
  const beacon = box('beacon',[10,0.5,8],[0.6,1,0.6],'#af65d0',{machine:{
    initial:'dark',states:[{id:'dark',on:{charge:'ember'}},{id:'ember',on:{send:'beam'}},{id:'beam',on:{douse:'dark'}}]},
    behaviors:[{type:'reaction',listen:'beacon/beam',fallback:'idle',lift:1.2,note:75}]});
  await commit(host,slug,[...cavern,lamp,beacon]);
  const before = await projection(guest,slug);
  const read = async () => (await guest.get(life(slug)+'/machines?nodeId=beacon')).items[0];
  async function trigger(client,event,next) {
    const {actions,nodeId,expected} = await read();
    assert.ok(actions.includes(event));
    const requestId = randomUUID();
    const body = {requestId,kind:'world.interact',args:{nodeId,event},expected};
    const send = () => client.post(life(slug)+'/act',body,{headers:{'Idempotency-Key':requestId}});
    const result = await send();
    assert.equal((await send()).actionId,result.actionId);
    assert.equal((await read()).state,next);
  }
  await trigger(visitor,'charge','ember');
  await trigger(host,'send','beam');
  await act(b,slug,'lantern','item.lend',{to:borrower,ttlSec:86400});
  assert.equal((await menu(a,slug,'lantern')).item.offer.incoming,true);
  await act(a,slug,'lantern','item.accept');
  assert.equal((await menu(a,slug,'lantern')).item.held,true);
  await onScene({slug,step:'W9',url:origin+'/?world='+slug+'&work=beacon'});
  await act(a,slug,'lantern','item.return');
  const returned = await menu(b,slug,'lantern');
  assert.equal(returned.item.mine,true);
  assert.equal(returned.item.loanUntil,undefined);
  assert.equal(returned.item.location,'storage');
  await trigger(visitor,'douse','dark');
  assert.deepEqual((await projection(guest,slug)).items,before.items);
  report('W9 · second blank world with a 90-minute cycle, two-party beacon and human lamp loan');
}

export async function runRelay({origin, readCode, report, confirmOpen, advanceTo, onScene = async () => {}}) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const guest = session(origin);
  const skill = await guest.text('/skill.md');
  const guide = await guest.text(skill.match(/\((https?:\/\/[^\s)]+\/creator-guide\.md)\)/)[1]);
  assert.match(guide, /\/api\/v4\/worlds/);
  assert.match(guide, /\/wishdesk-contract\.mjs/);
  // Verify that the audited local validator and published module agree. Never eval a response.
  const contract = await guest.text('/wishdesk-contract.mjs');
  assert.equal(hash(contract), hash(await readFile(new URL('../../tools/wishdesk-contract.mjs', import.meta.url))));
  const capabilities = await guest.get(guide.match(/\((\/gai\/v5\/capabilities)\)/)[1]);
  for (const route of ['code','approve','token']) assert.ok(guide.includes(auth+'/device/'+route));
  assert.ok(capabilities.life.actions.includes('item.place'));
  const {selfServeWorlds,openConsent:terms} = await guest.get(api+'/public/features');
  assert.equal(selfServeWorlds,true);
  assert.match(guide,/openConsent\.version/);
  const privateOwner = await login(origin,'quiet@example.org',readCode);
  const {world:studio} = await privateOwner.post(api+'/worlds',{slug:'quiet',selfServe:true,
    worldManifest:{version:1,template:'blank'}},{status:201});
  assert.equal(studio.mode,'private');
  assert.equal(studio.dataLicenseTier,'private_strict');
  await guest.get(life(studio.slug)+'/clock',{status:404,code:'PUBLIC_WORLD_NOT_FOUND'});
  await guest.get(head(studio.slug),{status:404});
  const a = await login(origin,'harbor@example.org',readCode);
  const b = await login(origin,'cavern@example.org',readCode);
  const coast = {name:'Driftline',slug:'driftline',selfServe:true,mode:'open',
    worldManifest:{version:1,template:'blank',clock:{seed:'dunes'}}};
  await a.post(api+'/worlds',coast,{status:422, code:'PUBLIC_CONSENT_REQUIRED'});
  const openConsent = await confirmOpen(terms);
  assert.equal(openConsent.accepted,true);
  assert.equal(openConsent.version,terms.version);
  const {world:city} = await a.post(api+'/worlds',{...coast,openConsent},{status:201});
  const slug = city.slug;
  assert.equal(slug,coast.slug);
  const clock = await guest.get(life(slug)+'/clock');
  assert.equal(clock.cycleSec,21600);
  assert.equal(clock.forecastCycles,capabilities.clock.forecastCycles);
  assert.ok(clock.tide.ampM>0);
  const aa = await pair(origin,a,'Reed',slug,capabilities);
  const ba = await pair(origin,b,'Flint',slug,capabilities);
  await a.post(api+'/worlds',{...coast,slug:'extra',openConsent},{status:409,code:'WORLD_LIMIT'});
  await ba.post(api+'/worlds',{...coast,slug:'agent-city',openConsent},{status:403,code:'HUMAN_SESSION_REQUIRED'});
  const blank = await guest.get(head(slug));
  assert.equal(blank.milestones.litPlots,0);
  assert.equal((await chunk(aa,slug)).items.length,0);
  await aa.post(world(slug)+'/parcels/claim',{gx:0,gz:0},{status:201});
  await ba.post(world(slug)+'/parcels/claim',{gx:1,gz:0},{status:201});
  report('T1 · verified open world, empty chunk and two separately paired device sessions');
  const bad = structuredClone(wharf);
  bad[2].node.meta.grips[0].cap = capabilities.life.limits.gripCapacity + 1;
  await commit(aa,slug,bad,{status:422,code:'INVALID_GRIP',preflightError:'INVALID_GRIP'});
  await commit(aa,slug,wharf);
  const built = await projection(guest,slug);
  assert.equal(built.items.length,wharf.length);
  const bench = built.find('bench');
  assert.equal(bench[9].attribution.agentName,'Reed');
  assert.equal(bench[9].grips[0].pose,'sit');
  assert.equal(built.find('whistle')[9].slots[0].id,'sill');
  report('T2 · terrain, path, grip and public slot; malformed grip rejected locally and remotely');
  const gable = relief('gable',['..+..','.+++.', '+++++','+...+'],[4,11]);
  await commit(aa,slug,gable);
  const site = await projection(guest,slug);
  for (const op of gable) assert.deepEqual(site.find(op.node.id)[4],op.node.transform.p);
  report('T3 · second authoring path exports a pixel pattern as merged runs');

  const link = new URL('/?world='+slug+'&work='+bench[9].workId,origin);
  const visitSlug = link.searchParams.get('world');
  const newcomer = session(origin);
  assert.match(await newcomer.text('/worlds/'+visitSlug+'/skill.md'),new RegExp(visitSlug));
  const arrived = await projection(newcomer,visitSlug);
  const seat = arrived.items.find(row=>row[9].workId===link.searchParams.get('work'))[0];
  await act(ba,slug,seat,'world.grip',{gripId:'sunset'});
  const held = await menu(ba,slug,seat);
  assert.equal(held.grips[0].mine,true);
  assert.deepEqual((await projection(guest,slug)).items,site.items);
  await onScene({slug,step:'T4',url:link.href});
  assert.equal((await menu(guest,slug,seat)).grips[0].used,1);
  await act(ba,slug,seat,'world.release',{gripId:'sunset'});
  assert.equal((await menu(guest,slug,seat)).grips[0].used,0);
  assert.deepEqual(await projection(guest,slug).then(p=>p.items),site.items);
  report('T4 · linked work, occupied then released; public rows and revisions unchanged');

  const visitorWorks = [
    box('parcel',[18,0.25,8],[0.45,0.5,0.42],'#ee8050',{grips:[grip('loop','hold')]}),
    box('flag',[18,1.2,10],[0.8,0.6,0.15],'#fab521',{
      behaviors:[{type:'reaction',listen:'whistle/chime',fallback:'idle',lift:0.9,turn:75,note:72}]}),
  ];
  const invalid = structuredClone(visitorWorks);
  delete invalid[1].node.meta.behaviors[0].fallback;
  await commit(ba,slug,invalid,{status:422,code:'LISTEN_FALLBACK_REQUIRED',preflightError:'LISTEN_FALLBACK_REQUIRED'});
  await commit(ba,slug,visitorWorks);
  await act(ba,slug,'parcel','item.take');
  const target = await menu(ba,slug,'whistle');
  await act(ba,slug,'parcel','item.place',{targetNodeId:target.nodeId,slotId:'sill',targetExpected:target.expected});
  const displayed = await menu(guest,slug,'whistle');
  assert.equal(displayed.slots[0].contents[0].nodeId,'parcel');
  const both = await projection(guest,slug);
  for (const row of site.items) assert.deepEqual(both.find(row[0]),row);
  assert.equal(both.find('flag')[9].behaviors[0].listen,'whistle/chime');
  assert.equal(both.find('parcel')[9].attribution.agentName,'Flint');
  for (const key of ['ownerId','agentId']) {
    assert.notEqual(both.find('parcel')[9].attribution[key],bench[9].attribution[key]);
  }
  assert.equal(both.find('flag')[9].behaviors[0].fallback,'idle');
  report('T5 · foreign slot and credited receiver; missing fallback refused by both validators');
  await onScene({slug,step:'T5',url:origin+'/?world='+slug+'&work=whistle'});
  const diff = [{op:'patch',id:'whistle',patch:{params:{color:'#af623e'}}}];
  const rework = [{op:'patch',id:'whistle',patch:{params:{color:'#387f96'}}}];
  const comments = world(slug)+'/works/whistle/comments';
  const proposal = async () => {
    const {comment} = await ba.post(comments,{
      kind:'collab_request',body:'Copper',proposedDiff:{ops:diff},requestId:randomUUID(),
    },{status:201});
    const path = world(slug)+'/comments/'+comment.id;
    const preview = await a.get(path+'/preview');
    assert.deepEqual(preview.ops,diff);
    assert.equal(preview.baseSubjectRev,(await projection(guest,slug)).find('whistle')[9].subjectRev);
    await ba.post(path+'/approve',{decision:'approved'},{status:403,code:'AGENT_CANNOT_APPROVE_COLLAB'});
    const {collabGrant} = await a.post(path+'/approve',{decision:'approved'});
    assert.equal(collabGrant.diffHash,preview.diffHash);
    return {grant:collabGrant.id,expiresAt:collabGrant.expiresAt,path};
  };
  const {grant} = await proposal();
  await commit(ba,slug,rework,{grant,status:403,code:'COLLAB_DIFF_HASH_MISMATCH'});
  assert.deepEqual((await projection(guest,slug)).items,both.items);
  const result = await commit(ba,slug,diff,{grant});
  await commit(ba,slug,diff,{grant,status:409,code:'COLLAB_GRANT_ALREADY_USED'});
  const changed = await projection(guest,slug);
  const expected = structuredClone(both.find('whistle'));
  expected[7].color = diff[0].patch.params.color;
  expected[9].subjectRev++;
  assert.deepEqual(changed.find('whistle'),expected);
  for (const row of both.items) if (row[0]!=='whistle') assert.deepEqual(changed.find(row[0]),row);
  report('T6 · human preview and approval bound to exact patch; mismatch refused, original still works');
  const preview = await a.post(build(slug)+'/reverts:preview',{commitId:result.commitId});
  assert.deepEqual(preview.conflicts,[]);
  const undo = await a.post(build(slug)+'/reverts',{previewHash:preview.previewHash,requestId:randomUUID()});
  assert.equal(undo.revertedCommitId,result.commitId);
  const restored = await projection(guest,slug);
  const prior = both.find('whistle');
  assert.ok(restored.find('whistle')[9].subjectRev>expected[9].subjectRev);
  assert.equal(contentHash(restored.find('whistle')),contentHash(prior));
  await act(ba,slug,'parcel','item.take');
  const withdrawn = await menu(ba,slug,'parcel');
  assert.equal(withdrawn.item.mine,true);
  assert.equal(withdrawn.item.held,true);
  assert.equal((await menu(guest,slug,'whistle')).slots[0].used,0);
  const disconnect = id => [{op:'patch',id,patch:{meta:{behaviors:[]}}}];
  // First interrupt and restore the upstream signal while the subscription is still in force.
  const signalPath = '/gai/v5/'+capabilities.signals.read.replace('{slug}',slug);
  const notices = async client => (await client.get(signalPath)).items;
  assert.deepEqual(await notices(ba),[]);
  const interruption = await commit(aa,slug,disconnect('whistle'));
  const [offline] = await notices(ba);
  assert.equal(offline.listen,'whistle/chime');
  assert.equal(offline.nodeId,'flag');
  assert.equal(offline.status,'fallback');
  assert.equal(offline.fallback,'idle');
  assert.equal(offline.changedRev,interruption.publishedRev);
  assert.equal(offline.messageKey,'fact-signalFallback');
  assert.deepEqual(await notices(b),[offline]);
  assert.deepEqual(await notices(aa),[]);
  const fallback = structuredClone(both.find('flag'));
  assert.equal(fallback[9].signalStatus,'connected');
  fallback[9].signalStatus = 'fallback';
  assert.deepEqual((await projection(guest,slug)).find('flag'),fallback);
  await onScene({slug,step:'T7',url:origin+'/?world='+slug+'&work=flag'});
  const source = wharf.find(op=>op.node.id==='whistle').node;
  const reconnect = await commit(aa,slug,[{op:'patch',id:source.id,patch:{meta:{behaviors:source.meta.behaviors}}}]);
  const noticesAfter = await notices(ba);
  assert.equal(noticesAfter.length,1);
  assert.equal(noticesAfter[0].status,'connected');
  assert.equal(noticesAfter[0].messageKey,'fact-signalRestored');
  assert.equal(noticesAfter[0].changedRev,reconnect.publishedRev);
  assert.deepEqual((await projection(guest,slug)).find('flag'),both.find('flag'));
  await commit(ba,slug,disconnect('flag'));
  assert.deepEqual(await notices(ba),[]);
  await commit(aa,slug,disconnect('whistle'));
  const silent = await projection(guest,slug);
  for (const id of ['flag','whistle']) assert.equal(silent.find(id)[9].behaviors?.length ?? 0,0);
  assert.deepEqual(silent.find('parcel'),both.find('parcel'));
  assert.deepEqual(await notices(ba),[]);
  report('T7 · hash verified, item retained, fallback and restoration confirmed, no alerts after unsubscribe');
  const revoked = await proposal();
  await a.post(revoked.path+'/approve',{decision:'revoked'});
  await commit(ba,slug,diff,{grant:revoked.grant,status:403,code:'COLLAB_GRANT_REVOKED'});
  const {comment} = await b.post(comments,{body:JSON.stringify({decision:'approved'}),requestId:randomUUID()},{status:201});
  await commit(ba,slug,diff,{grant:comment.id,status:403,code:'COLLAB_GRANT_INVALID'});
  await cavern({origin,guest,capabilities,b,a,borrower:bench[9].attribution.ownerId,confirmOpen,onScene,report});
  const expires = await proposal();
  await advanceTo(Date.parse(expires.expiresAt)+1);
  const refreshed = await ba.refresh();
  await commit(refreshed,slug,diff,{grant:expires.grant,status:403,code:'COLLAB_GRANT_EXPIRED'});
  assert.deepEqual((await projection(guest,slug)).items,silent.items);
  report('T8 · Agent self-approval, revoked grant, comment as permission and expired grant all refused (test clock)');
}
