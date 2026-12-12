import { LIFE_LIMITS as L } from '../../tools/wishdesk-contract.mjs';
import { ACTION_LIMITS } from './gai-machine.mjs';

const minute=60000, hour=60*minute, day=24*hour;
const pair=(a,b)=>JSON.stringify([a,b]);
const archiveDays=L.invitationDays*day;

function index(map,key,id,add=true) {
  if (add) {
    if (!map.has(key)) map.set(key,new Set());
    map.get(key).add(id);
  } else {
    const set=map.get(key);
    set?.delete(id);
    if (!set?.size) map.delete(key);
  }
}

// Rebuild indexes only after snapshot + WAL recovery. Every persisted map is
// resolved from state on use, because recovery replaces the original Maps.
export function createLifeGuards({state,reject,schedulePersist,live,upgrade}) {
  const receiptsByActor=new Map(), byParty=new Map(), byPair=new Map(), bySender=new Map(), byWork=new Map();
  let nextRate=Infinity, nextInvite=Infinity, ready=false;
  const limited=(code,delay)=>reject(429,code,{retryAfterMs:Math.max(1,Math.ceil(delay))});
  function track(r,add) {
    const id=r.invitationId;
    index(byParty,pair(r.slug,r.fromId),id,add);
    index(byParty,pair(r.slug,r.toId),id,add);
    index(byPair,pair(r.fromId,r.toId),id,add);
    if (r.status==='pending') {
      index(bySender,r.fromId,id,add);
      if (r.kind==='slot.request') index(byWork,pair(r.slug,r.workId),id,add);
    }
    if (add) nextInvite=Math.min(nextInvite,r.endedAt===undefined?r.until:r.endedAt+archiveDays);
  }
  function save(r) {
    const old=state.lifeInvitations.get(r.invitationId);
    if (old) track(old,false);
    state.lifeInvitations.set(r.invitationId,r);
    track(r,true);
    schedulePersist();
  }
  function settle(id,status,endedAt) {
    const r=state.lifeInvitations.get(id);
    if (r?.status==='pending') save({...r,status,endedAt});
  }
  function forget(key) {
    const actor=JSON.parse(key)[1];
    index(receiptsByActor,actor,key,false);
    state.lifeReceipts.delete(key);
    schedulePersist();
  }
  function trimActor(actor,max) {
    const set=receiptsByActor.get(actor);
    while (set?.size>max) forget(set.values().next().value);
  }
  function prepare(now) {
    if (!ready) {
      for (const key of state.lifeReceipts.keys()) index(receiptsByActor,JSON.parse(key)[1],key);
      for (const actor of receiptsByActor.keys()) trimActor(actor,L.actorReceipts);
      for (const record of state.lifeInvitations.values()) track(record,true);
      upgrade(save);
      nextRate=0;
      ready=true;
    }
    for (const [key,entry] of state.lifeReceipts) {
      if (entry.expires>now) break;
      forget(key);
    }
    if (now>=nextRate) {
      nextRate=Infinity;
      for (const [key,times] of state.lifeRates) {
        const expiry=times.at(-1)+minute;
        if (expiry>now) nextRate=Math.min(nextRate,expiry);
        else {state.lifeRates.delete(key);schedulePersist();}
      }
    }
    if (now>=nextInvite) {
      nextInvite=Infinity;
      for (let r of state.lifeInvitations.values()) {
        if (r.status==='pending' && r.until<=now) {
          settle(r.invitationId,'expired',r.until);
          r=state.lifeInvitations.get(r.invitationId);
        }
        const expiry=r.status==='pending'?r.until:r.endedAt+archiveDays;
        if (expiry>now) nextInvite=Math.min(nextInvite,expiry);
        else {
          track(r,false);
          state.lifeInvitations.delete(r.invitationId);
          schedulePersist();
        }
      }
    }
  }

  // Only a committed action consumes quota or displaces another receipt.
  function charge(now,uid,actor,human,seat) {
    // Legacy owner-wide entries belong to the Agent bucket. They cannot block human consent.
    const lane=seat?pair('seat',actor):human?pair('human',uid):uid;
    const history=(state.lifeRates.get(lane)||[]).filter(t=>t>now-minute);
    const cap=seat?L.seatPerMinute:L.custodyPerMinute;
    if (history.length>=cap) limited('LIFE_RATE_LIMIT',history[0]+minute-now);
    return (key,receipt)=>{
      state.lifeRates.set(lane,[...history,now]);
      nextRate=Math.min(nextRate,now+minute);
      trimActor(actor,L.actorReceipts-1);
      const receipts=state.lifeReceipts;
      while (receipts.size>=ACTION_LIMITS.receipts) forget(receipts.keys().next().value);
      receipts.set(key,receipt);
      index(receiptsByActor,actor,key);
      schedulePersist();
    };
  }
  function records(ids,now) {
    const result=[];
    for (const id of [...ids||[]]) {
      const r=state.lifeInvitations.get(id);
      // Edits to a host or to the precise item can invalidate a pending request.
      if (r.status==='pending' && !live(r)) settle(id,'invalidated',now);
      result.push(state.lifeInvitations.get(id));
    }
    return result;
  }
  function invite(r,now) {
    const directed=records(byPair.get(pair(r.fromId,r.toId)),now);
    const sent=[];
    for (const prev of directed) {
      if (prev.status==='declined' || prev.status==='expired') {
        const wait=prev.endedAt+L.cooldownHours*hour-now;
        if (wait>0) limited('LIFE_INVITE_COOLDOWN',wait);
      }
      if (prev.sentAt>now-day) sent.push(prev.sentAt);
    }
    if (sent.length>=L.invitesPerDay) limited('LIFE_INVITE_RATE',Math.min(...sent)+day-now);
    function cap(list,limit) {
      const pending=list.filter(i=>i.status==='pending');
      if (pending.length>=limit) limited('LIFE_INVITE_LIMIT',Math.min(...pending.map(i=>i.until))-now);
    }
    cap(directed,L.pendingPerPair);
    cap(records(bySender.get(r.fromId),now),L.pendingPerSender);
    if (r.kind==='slot.request') cap(records(byWork.get(pair(r.slug,r.workId)),now),L.pendingPerWork);
    return ()=>save(r);
  }
  function proof(ref) {
    const r=state.lifeInvitations.get(ref.invitationId);
    if (!r) return null;
    const {invitationId,fromId,toId,snapshotHash,sentAt}=r;
    return {invitationId,fromId,toId,snapshotHash,sentAt};
  }
  function history(slug,uid,now) {
    return records(byParty.get(pair(slug,uid)),now)
      .sort((a,b)=>b.sentAt-a.sentAt).map(r=>({...r}));
  }
  return {prepare,charge,invite,proof,settle,history};
}
