import test from 'node:test';
import assert from 'node:assert/strict';
import { createCityAlerts } from '../lib/city-alerts.mjs';

const DAY=86400000, marker='ZZ_USER_TEXT';
function sample(publicOrigin='https://city.example'){
  let now=Date.UTC(2026,1,1,9);
  const state={works:new Map(),worlds:new Map([[marker,{mode:'open',name:marker}]]),
    alertQueue:new Map(),alertLimits:new Map(),alertLinks:new Map()};
  const letters=[];
  const to=(email,agentId)=>({userId:marker,agentId,notify:'all',optedAt:now-1,subscription:email,lang:'zh-CN',email});
  const owner=to('u@example.org',null),agent=to('a@example.org',marker);
  const mail={enabled:true,async send(msg){letters.push(msg)}};
  const alerts=createCityAlerts({state,nowMs:()=>now,schedulePersist:async()=>{},mail,
    publicOrigin,get:(uid,aid)=>aid?agent:owner,active:()=>true,hasLiveWorkNodes:w=>!!w});
  function queue(n,value=1,metric='likes',status='settled'){
    const workId=marker+n;
    state.works.set(marker+':'+workId,{name:marker,ownerId:marker});
    alerts.milestone({worldSlug:marker,workId,ownerId:marker,agentId:marker,metric,value,status,
      at:new Date(now).toISOString(),changedAt:new Date(now).toISOString()});
  }
  return {advance:n=>{now+=n},queue,owner,agent,alerts,state,letters};
}
test('D02–D03 · 5 works, 2 addresses, one quota, 3 deliveries per address; merge overflow next day, expire after 7',async()=>{
  const {advance,queue,owner,agent,alerts,state,letters}=sample();
  for(let i=1;i<=5;i++)queue(i);
  queue(1,1,'players');queue(1,1,'collaboration');
  advance(600001);
  for(let i=0;i<5;i++)await alerts.flush();
  for(const address of [agent.email,owner.email]){
    const deliveries=letters.filter(m=>m.to===address);
    assert.equal(deliveries.length,3);
    assert.equal((deliveries[0].text.match(/\/m\/[a-zA-Z0-9_-]{24}/g)||[]).length,1);
    assert(deliveries.every(m=>m.unsubscribe && m.text.includes(m.unsubscribe)));
  }
  advance(DAY);
  await alerts.flush();
  assert.equal(letters.length,8);
  assert.equal((letters.at(-1).text.match(/\/m\/[a-zA-Z0-9_-]{24}/g)||[]).length,2);
  assert(!JSON.stringify(letters).includes(marker));
  advance(7*DAY);
  await alerts.flush();
  assert.equal(state.alertQueue.size+state.alertLimits.size+state.alertLinks.size,0);
  owner.notify=agent.notify='off';
  queue(10);advance(DAY);await alerts.flush();
  assert.equal(letters.length,8);
});
test('no address without a trusted one-click exit, and unsolicited comments cannot exhaust request capacity',async()=>{
  const offline=sample('');
  offline.queue(1);
  offline.advance(DAY);
  await offline.alerts.flush();
  assert.equal(offline.alerts.canFollow(marker),false);
  assert.equal(offline.letters.length,0);
  const {alerts,state,letters,advance}=sample();
  for(let i=0;i<5;i++){
    const work={id:marker+i,ownerId:marker};
    state.works.set(marker+':'+work.id,work);
    alerts.interaction({worldSlug:marker,authorOwnerId:'guest',kind:i<3?'comment':'collab_request'},work);
    await alerts.flush();
  }
  assert.equal(letters.length,3);
  assert.equal(letters.filter(row=>row.subject===letters[0].subject).length,1);
  advance(DAY);
  await alerts.flush();
  assert.equal(letters.length,4);
});

test('High thresholds including 3 only mail after settlement. Duplicate queue events do not resend.',async()=>{
  const {advance,queue,alerts,letters}=sample();
  queue(1,3,'returners','fresh');
  advance(DAY);await alerts.flush();assert.equal(letters.length,0);
  queue(1,3,'returners');queue(1,3,'adopters');
  await Promise.all([alerts.flush(),alerts.flush()]);
  assert.equal(letters.length,2);
  queue(1,3,'returners');advance(60001);await alerts.flush();
  assert.equal(letters.length,2);
});
