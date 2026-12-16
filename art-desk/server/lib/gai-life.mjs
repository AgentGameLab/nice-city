import { randomBytes } from 'node:crypto';
import { ACTION_LIMITS } from './gai-machine.mjs';
import { createLifeGuards } from './gai-life-guards.mjs';
import { LIFE_ACTIONS, LIFE_LIMITS as L, checkLifeCounts, inspectLifeNode, record } from '../../tools/wishdesk-contract.mjs';

const DAY = 86_400_000, HOUR = 3_600_000;
const id = () => randomBytes(12).toString('hex');
const only = (obj, fields) => record(obj) && Object.keys(obj).every(k=>fields.includes(k));
const duration = (n,max) => Number.isInteger(n) && n >= 1 && n <= max*86400;
const published = n => n?.meta?.grips != null || n?.meta?.slots != null;
const keys = {
  'world.grip':['gripId','renew'], 'world.release':['gripId'],
  'item.take':[], 'item.place':['targetNodeId','slotId','targetExpected'], 'item.return':[],
  'item.lend':['to','ttlSec'], 'item.gift':['to'], 'item.accept':[], 'item.decline':[], 'item.revoke':[],
  'slot.grant':['slotId','to','ttlSec','targetNodeId','targetExpected'],
  'slot.request':['slotId','targetNodeId','targetExpected'], 'slot.revoke':['slotId','to'],
};
const publicAgentActions = new Set(['world.grip','world.release','item.take','item.return','item.place','slot.request']);

// Every action stages affected rows and commits only after all access, revision,
// capacity and policy checks. The regular store's write barrier covers the entire batch.
export function createLifeRuntime({state, worldChunkNodes, assertWorldAccess, canonicalHash, boundedId, nowMs,
  schedulePersist, UgcError, displayNode, onWrite, revokedLifeHashes = []}) {
  const runtimeEpoch = id();
  const disabled = new Set(revokedLifeHashes);
  const reject = (status,code,details) => { throw new UgcError(status,code,code,details); };
  const invalid = () => reject(422,'INVALID_LIFE_ACTION');
  const denied = () => reject(403,'CUSTODY_DENIED');
  const stale = () => reject(409,'CUSTODY_STALE');
  const locked = () => reject(409,'ITEM_IN_USE');
  const slotDenied = () => reject(403,'SLOT_POLICY_DENIED');
  const key = (slug,nodeId) => slug+':'+nodeId;
  const keyForUser = (slug,uid) => JSON.stringify([slug,uid]);
  const who = p => p?.kind === 'agent' ? p.ownerId : p?.userId;
  const actor = p => JSON.stringify([who(p),p?.grantId ?? null]);
  const rowFor = (slug,nodeId) => state.lifeRows.get(key(slug,nodeId));
  const workFor = r => state.works.get(key(r.slug,r.workId));
  const subjectRev = r => r.frozenRev ?? workFor(r)?.blueprintRev ?? 1;
  const generation = r => canonicalHash([r.serial,subjectRev(r)]).slice(0,24);
  const expected = r => ({runtimeEpoch,policyVer:state.worlds.get(r.slug).policyVersion ?? 1,
    generation:generation(r),subjectRev:subjectRev(r),stateRev:r.rev});

  function authorize(slug,principal,scope) {
    if (principal?.kind !== 'agent') return;
    const grant = state.agentGrants.get(principal.grantId);
    if (!grant || grant.revokedAt || grant.agentId !== principal.agentId || grant.ownerId !== principal.ownerId ||
        (grant.worldSlug && grant.worldSlug !== slug) || !grant.scopes.includes(scope) || !principal.scopes.includes(scope)) {
      reject(403,'SCOPE_DENIED',{scope});
    }
  }

  // Index by world and owner, so an inventory read does not scan every city object.
  let byUser;
  const bySeat=new Map();
  function index(row,add) {
    if (!byUser || !row) return;
    const uids = [row.portable && row.owner, row.loan?.to, row.offer?.to, row.gift?.from,
      ...row.seats.map(x=>x.uid), ...row.rights.map(x=>x.uid), row.rights.length && row.owner];
    function link(map,uid) {
      const k = keyForUser(row.slug,uid);
      if (add) {
        if (!map.has(k)) map.set(k,new Set());
        map.get(k).add(row.nodeId);
      } else {
        map.get(k)?.delete(row.nodeId);
        if (!map.get(k)?.size) map.delete(k);
      }
    }
    for (const uid of new Set(uids.filter(Boolean))) link(byUser,uid);
    for (const seat of row.seats) link(bySeat,seat.uid);
  }
  function personal(slug,uid,seatsOnly=false) {
    if (!byUser) {
      byUser = new Map();
      for (const r of state.lifeRows.values()) index(r,true);
    }
    return (seatsOnly?bySeat:byUser).get(keyForUser(slug,uid)) || [];
  }
  function put(slug,nodeId,row) {
    const k = key(slug,nodeId);
    index(state.lifeRows.get(k),false);
    if (row) {state.lifeRows.set(k,row);index(row,true)}
    else state.lifeRows.delete(k);
  }
  function registered(slug,node) {
    if (!published(node)) return false;
    const r = rowFor(slug,node.id);
    return !!r && !r.pin && r.workId === node.meta.workId && !disabled.has(r.hash);
  }
  // A bundled static seat may opt into the public write gate. Never create
  // custody, slot rights or a portable inventory during city initialization.
  function seedSeat(node) {
    const {grips, slots} = node.meta || {};
    return slots == null && Array.isArray(grips) && grips.length > 0 &&
      grips.every(g => ['sit','lie','lean'].includes(g?.pose)) && !disabled.has(canonicalHash(node));
  }
  function visible(r) {
    if (!r || disabled.has(r.hash)) return false;
    if (r.pin) return state.lifePins.has(r.pin) && !disabled.has(r.pin);
    const w = workFor(r);
    if (!w?.ownerId || !w.nodeIds.includes(r.nodeId) || !registered(r.slug,state.nodes.get(key(r.slug,r.nodeId)))) return false;
    const from = state.remixes.get(key(r.slug,r.workId));
    return !from || state.worlds.get(from.sourceWorldSlug)?.mode === 'open';
  }

  function validSeat(s,slug,now) {
    if (!(s.until>now && s.idle>now)) return false;
    if (!s.grant) return true;
    const grant=state.agentGrants.get(s.grant);
    return grant && grant.ownerId===s.uid && !grant.revokedAt && grant.scopes.includes('life.act') &&
      (!grant.worldSlug || grant.worldSlug===slug);
  }
  // One person and all of their grants share a per-work limit. Only this
  // actor's previous reservation can be exchanged for another seat.
  function seatRights(slug,p,now) {
    const uid=who(p), a=actor(p), mine=[], occupied=new Set();
    let peer=false;
    if (uid) for (const nodeId of personal(slug,uid,true)) {
      const row=rowFor(slug,nodeId);
      if (!row?.seats.length || !visible(row)) continue;
      for (const s of row.seats) {
        if (s.uid!==uid || !validSeat(s,slug,now)) continue;
        if (s.actor===a) mine.push(nodeId);
        else {
          occupied.add(row.workId);
          if (Boolean(s.grant)===(p.kind==='agent')) peer=true;
        }
      }
    }
    return {mine,allows:workId=>!!uid && !peer && !occupied.has(workId)};
  }
  // Older snapshots could hold one seat per grant. Resolve once after WAL
  // recovery, independently of which participant or guest reads first.
  function recoverSeats(rows,now) {
    const active=[], kept=new Set(), owners=new Map();
    for (const row of rows) {
      if (!visible(row)) continue;
      for (const seat of row.seats) if (validSeat(seat,row.slug,now)) {
        active.push({row,seat,key:JSON.stringify([row.nodeId,seat.id,seat.actor])});
      }
    }
    active.sort((a,b)=>Number(!!a.seat.grant)-Number(!!b.seat.grant) || a.seat.idle-b.seat.idle ||
      (a.key<b.key?-1:a.key>b.key?1:0));
    for (const {row,seat} of active) {
      const id=keyForUser(row.slug,seat.uid), held=owners.get(id) || {};
      const role=seat.grant?'agent':'human';
      if (held[role] || held.human===row.workId) continue;
      held[role]=row.workId;
      owners.set(id,held);
      kept.add(seat);
    }
    for (const row of rows) {
      const seats=row.seats.filter(s=>kept.has(s));
      if (seats.length===row.seats.length) continue;
      put(row.slug,row.nodeId,{...row,rev:row.rev+1,seats});
      schedulePersist();
    }
  }

  // The invitation only keeps references, stable account ids and the public
  // snapshot digest. It never stores a title, display name or private metadata.
  function evidence(host,ref,item=host) {
    const request=!!ref.slotId;
    const hours=request?L.approvalHours:ref.kind==='lend'?L.loanOfferHours:L.giftOfferHours;
    const {slug,nodeId,workId}=host;
    const snapshot=item && !item.pin && displayNode(slug,state.nodes.get(key(slug,item.nodeId)));
    return {
      invitationId:id(),slug,nodeId,workId,
      kind:request?'slot.request':'item.'+ref.kind,
      ...(request && {slotId:ref.slotId,targetNodeId:ref.nodeId}),
      fromId:request?ref.uid:host.owner,toId:request?host.owner:ref.to,
      snapshotHash:item?.pin || (snapshot && canonicalHash(snapshot)) || item?.hash || null,
      sentAt:ref.until-hours*HOUR,until:ref.until,status:'pending',
    };
  }
  const guards=createLifeGuards({state,reject,schedulePersist,
    live(invite) {
      const host=rowFor(invite.slug,invite.nodeId);
      if (!visible(host)) return false;
      if (invite.kind!=='slot.request') return host.offer?.invitationId===invite.invitationId;
      const target=rowFor(invite.slug,invite.targetNodeId);
      return visible(target) && !target.transferred && target.owner===invite.fromId &&
        host.rights.some(k=>k.pending && k.invitationId===invite.invitationId && k.generation===generation(target));
    },
    upgrade(save) {
      const seated=[];
      for (const [key,row] of state.lifeRows) {
        if (row.seats.length) seated.push(key);
        if ((!row.offer || row.offer.invitationId) && !row.rights.some(k=>k.pending && !k.invitationId)) continue;
        const copy=structuredClone(row);
        for (const ref of [copy.offer,...copy.rights.filter(k=>k.pending)]) {
          if (!ref || ref.invitationId) continue;
          const record=evidence(copy,ref,ref.slotId?rowFor(copy.slug,ref.nodeId):copy);
          ref.invitationId=record.invitationId;
          save(record);
        }
        state.lifeRows.set(key,copy);
      }
      recoverSeats(seated.map(k=>state.lifeRows.get(k)),nowMs());
    },
  });

  // Personal notices are independent of the loan and the shared invitation:
  // the original item may already be on another trip when the borrower returns.
  let nextReturnSweep=-Infinity;
  const maxReturnAgeMs=L.returnDays*DAY;
  function saveReturns(k,list) {
    if (list.length) {
      state.lifeReturns.set(k,list);
      nextReturnSweep=Math.min(nextReturnSweep,list.at(-1).returnedAt+maxReturnAgeMs);
    } else state.lifeReturns.delete(k);
    schedulePersist();
  }
  function pruneReturns(now) {
    if (now<nextReturnSweep) return;
    nextReturnSweep=Infinity;
    for (const [k,list] of state.lifeReturns) {
      const keep=list.filter(e=>e.returnedAt+maxReturnAgeMs>now);
      if (!keep.length || keep.length!==list.length) saveReturns(k,keep);
      else nextReturnSweep=Math.min(nextReturnSweep,list.at(-1).returnedAt+maxReturnAgeMs);
    }
  }
  function autoReturn(row,loan,now) {
    if (loan.until+maxReturnAgeMs<=now) return;
    const k=keyForUser(row.slug,loan.to);
    const event={id:id(),returnedAt:loan.until,nodeId:row.nodeId,workId:row.workId,destination:'ownerStorage'};
    const list=[event,...(state.lifeReturns.get(k)||[])].sort((a,b)=>b.returnedAt-a.returnedAt);
    saveReturns(k,list.slice(0,L.returnReceipts));
  }
  function dismissReturn(slug,p,noticeId,data) {
    if (!p?.userId || p.kind!=='human') reject(403,'HUMAN_SESSION_REQUIRED');
    if (state.worlds.get(slug)?.mode!=='open') reject(404,'PUBLIC_WORLD_NOT_FOUND');
    assertWorldAccess(slug,p);
    if (!only(data,[]) || typeof noticeId!=='string' || !/^[a-f0-9]{24}$/.test(noticeId)) invalid();
    pruneReturns(nowMs());
    const k=keyForUser(slug,p.userId), list=state.lifeReturns.get(k);
    if (list?.some(e=>e.id===noticeId)) saveReturns(k,list.filter(e=>e.id!==noticeId));
    return {ok:true};
  }

  // expiry is evaluated once against the same clock as validation and the write
  function transaction(slug,now) {
    pruneReturns(now);
    const copies = new Map(), dirty = new Set(), pins = new Map();
    const updates=[];
    function invite(host,ref,target) {
      const record=evidence(host,ref,target);
      updates.push(guards.invite(record,now));
      ref.invitationId=record.invitationId;
    }
    function settle(ref,status) {
      if (ref?.invitationId) updates.push(()=>guards.settle(ref.invitationId,status,now));
    }
    function edit(r) { r.rev++; dirty.add(r.nodeId); }
    function get(nodeId) {
      if (copies.has(nodeId)) return copies.get(nodeId);
      const old = rowFor(slug,nodeId);
      if (!old) return null;
      const r = structuredClone(old);
      copies.set(nodeId,r);
      const seats = r.seats.filter(s=>validSeat(s,slug,now));
      if (seats.length !== r.seats.length) {r.seats=seats;edit(r)}
      const rights = r.rights.filter(k=>{
        if (k.until<=now || !k.nodeId) return k.until>now;
        const subject=rowFor(slug,k.nodeId);
        return visible(subject) && !subject.transferred && subject.owner===k.uid && k.generation===generation(subject);
      });
      if (rights.length !== r.rights.length) {r.rights=rights;edit(r)}
      if (r.offer && now>=r.offer.until) {delete r.offer;edit(r)}
      if (r.gift && now>=r.gift.until) {delete r.gift;edit(r)}
      if (r.loan && now>=r.loan.until) {
        const loan=r.loan;
        delete r.loan;
        move(r,'storage');
        updates.push(()=>autoReturn(r,loan,now));
      }
      if (r.slot && now>=r.slot.until) move(r,'storage');
      for (const c of [...r.contents]) {
        if (now>=c.until) get(c.nodeId);
        const other = copies.has(c.nodeId) ? copies.get(c.nodeId) : rowFor(slug,c.nodeId);
        if (!other || disabled.has(other.pin || other.hash)) {
          r.contents = r.contents.filter(x=>x.nodeId!==c.nodeId);
          edit(r);
        }
      }
      return r;
    }
    function move(r,location,host,slot) {
      if (r.slot) {
        const oldHost = get(r.slot.nodeId);
        if (oldHost) {
          oldHost.contents = oldHost.contents.filter(c=>c.nodeId!==r.nodeId);
          edit(oldHost);
        }
        delete r.slot;
      }
      r.location = location;
      if (host) {
        const until = now + 1000*(slot.ttlSec ?? L.defaultDays*86400);
        r.slot={nodeId:host.nodeId,slotId:slot.id,until};
        host.contents.push({slotId:slot.id,nodeId:r.nodeId,workId:r.workId,until});
        edit(host);
      }
      edit(r);
    }
    function instance(original,owner) {
      const n = state.nodes.get(key(slug,original.nodeId));
      const snapshot = displayNode(slug,n);
      if (!snapshot) denied();
      const pin = canonicalHash(snapshot);
      if (disabled.has(pin)) denied();
      const nodeId = 'instance_'+id();
      const r = {...original,nodeId,serial:id(),rev:1,pin,sourceId:original.nodeId,frozenRev:subjectRev(original),owner};
      pins.set(pin,{snapshot,refs:(state.lifePins.get(pin)?.refs ?? 0)+1});
      original.transferred = nodeId;
      move(original,'away');
      copies.set(nodeId,r);
      move(r,'storage');
      return r;
    }
    function restore(r) {
      const src = get(r.sourceId);
      if (src?.transferred !== r.nodeId) stale();
      delete src.transferred;
      move(src,'storage');
      const pin = state.lifePins.get(r.pin);
      pins.set(r.pin,pin.refs > 1 ? {...pin,refs:pin.refs-1} : null);
      copies.set(r.nodeId,null);
      dirty.add(r.nodeId);
      return src;
    }
    function flush() {
      for (const nodeId of dirty) put(slug,nodeId,copies.get(nodeId));
      for (const [hash,pin] of pins) pin ? state.lifePins.set(hash,pin) : state.lifePins.delete(hash);
      for (const update of updates) update();
      if (dirty.size || pins.size) schedulePersist();
    }
    return {get,move,edit,instance,restore,flush,invite,settle};
  }

  // A slot or grip is registered only as part of a successful public write.
  // Revisions invalidate rights and release occupants without deleting their items.
  function preflight(world,changes,principal,owner) {
    const {slug} = world, workIds = new Set(), affected = new Map();
    for (const [nodeId,next] of changes) {
      const prev = state.nodes.get(key(slug,nodeId));
      if (next?.meta?.workId || prev?.meta?.workId) workIds.add(next?.meta?.workId || prev.meta.workId);
      if (rowFor(slug,nodeId)?.pin) locked();
      if (!published(next) && !published(prev)) continue;
      authorize(slug,principal,'mod.publish');
      authorize(slug,principal,'scene:commit');
      const spec = inspectLifeNode(next);
      if (spec?.code) reject(422,spec.code,{nodeId,field:spec.field});
      affected.set(nodeId,spec);
    }
    const nodes = new Map();
    for (const workId of workIds) for (const nodeId of state.works.get(key(slug,workId))?.nodeIds || []) {
      if (rowFor(slug,nodeId)) nodes.set(nodeId,state.nodes.get(key(slug,nodeId)));
    }
    if (!nodes.size && !affected.size) return ()=>{};
    for (const nodeId of affected.keys()) nodes.set(nodeId,changes.get(nodeId));
    const [error] = checkLifeCounts(nodes.values());
    if (error) reject(422,error.code,{field:error.path.at(-1)});
    const now=nowMs(), tx=transaction(slug,now), registrations=new Map();
    for (const [nodeId,node] of nodes) {
      const current = tx.get(nodeId);
      if (current) {
        if (current.offer || current.loan || (current.transferred && tx.get(current.transferred)?.gift?.initial) ||
            (affected.has(nodeId) && current.portable && !current.transferred && current.location!=='home')) locked();
        if (current.seats.length || current.rights.length) {current.seats=[];current.rights=[];tx.edit(current)}
        for (const c of [...current.contents]) tx.move(tx.get(c.nodeId),'storage');
      }
      if (!affected.has(nodeId)) continue;
      const spec=affected.get(nodeId);
      const hash=spec && canonicalHash(node);
      if (hash && disabled.has(hash)) reject(403,'POLICY_DENIED');
      registrations.set(nodeId,!spec ? null : {...spec,slug,nodeId,workId:node.meta.workId,hash,
        owner,serial:id(),rev:1,seats:[],contents:[],rights:[],location:'home'});
    }
    return ()=>{
      tx.flush();
      for (const [nodeId,row] of registrations) put(slug,nodeId,row);
    };
  }
  function relevant(r,uid) {
    return uid && ((r.portable && !r.transferred && (r.owner===uid || r.loan?.to===uid || r.offer?.to===uid || r.gift?.from===uid)) ||
      r.seats.some(s=>s.uid===uid) || r.rights.some(k=>k.uid===uid || r.owner===uid));
  }
  const holds = (r,uid) => (r.loan?.to ?? r.owner) === uid;
  function view(r,p,seating) {
    const uid=who(p), human=p?.kind==='human', mine=uid===r.owner;
    const actions = new Set();
    const grips=r.grips.map(g=>{
      const seats=r.seats.filter(s=>s.id===g.id);
      const seat=seats.find(s=>s.actor===actor(p));
      if (!r.portable && seating.allows(r.workId) && (seat || seats.length<g.cap)) actions.add('world.grip');
      if (seat) actions.add('world.release');
      return {...g,used:seats.length,mine:!!seat,...(seat && {until:seat.until,idleUntil:seat.idle})};
    });
    const slots=r.slots.map(s=>{
      const contents=r.contents.filter(c=>c.slotId===s.id).map(({nodeId,workId,until})=>({nodeId,workId,until}));
      const rights=r.rights.filter(k=>k.slotId===s.id && ((mine && human) || k.uid===uid));
      if (human && mine && s.policy!=='open') {
        if (s.policy==='key' || rights.some(k=>k.pending)) actions.add('slot.grant');
        if (rights.length) actions.add('slot.revoke');
      }
      if (uid && !mine && s.policy==='approve') actions.add('slot.request');
      return {...s,used:contents.length,contents,mine,rights:rights.map(k=>{
        const item=k.nodeId && rowFor(r.slug,k.nodeId);
        const proof=mine && human && item && k.pending && item.pin && state.lifePins.get(item.pin);
        return {...(mine && human && {to:k.uid}),targetNodeId:k.nodeId,pending:k.pending,until:k.until,
          ...(human && k.pending && guards.proof(k)),
          ...(proof && {snapshot:proof.snapshot,targetExpected:expected(item)})};
      })};
    });
    let item=null;
    if (r.portable) {
      const holder=holds(r,uid), known=relevant(r,uid);
      const held=holder && r.location==='pocket';
      const location=known || ['home','slot'].includes(r.location) ? r.location : 'away';
      item={location,mine:mine && !r.transferred,held,custodyRev:r.rev,
        ...(r.slot && {slot:r.slot})};
      if (known || r.slot) {
        if (r.pin) Object.assign(item,{snapshot:state.lifePins.get(r.pin)?.snapshot,hash:r.pin});
        else item.snapshot=displayNode(r.slug,state.nodes.get(key(r.slug,r.nodeId)));
      }
      if (!r.transferred && uid) {
        if (r.offer && (mine || uid===r.offer.to)) {
          const {kind,until,ttlSec}=r.offer;
          item.offer={kind,until,ttlSec,incoming:!mine,...(human && !mine && {from:state.users.get(r.owner)?.displayName}),
            ...(human && guards.proof(r.offer))};
          if (human && mine) actions.add('item.revoke');
          if (human && !mine) {actions.add('item.accept');actions.add('item.decline')}
        }
        if (r.loan && (mine || holder)) item.loanUntil=r.loan.until;
        if (human && r.loan && holder) item.loanFrom=state.users.get(r.owner)?.displayName;
        if (r.gift && (mine || uid===r.gift.from)) {
          item.recallUntil=r.gift.until;
          if (human && uid===r.gift.from) actions.add('item.revoke');
        }
        if (holder && !r.offer) {
          if (held) actions.add('item.place');
          else actions.add('item.take');
          if (r.location!=='home' && !(r.pin && r.location==='storage' && !r.loan)) actions.add('item.return');
          if (human && mine && !r.loan && !r.gift) {actions.add('item.gift');actions.add('item.lend')}
        }
        if (r.slot && rowFor(r.slug,r.slot.nodeId)?.owner===uid) actions.add('item.return');
      }
    }
    return {nodeId:r.nodeId,workId:r.workId,expected:expected(r),actions:[...actions],grips,slots,item};
  }

  function read(slug,principal,nodeId=null,chunkId=null) {
    if (state.worlds.get(slug)?.mode!=='open') reject(404,'PUBLIC_WORLD_NOT_FOUND');
    const inventory = nodeId===null && chunkId===null, uid=who(principal);
    if (inventory && !uid) reject(401,'UNAUTHORIZED');
    if ((nodeId!=null && (!boundedId(nodeId) || chunkId!=null)) ||
        (chunkId!=null && !/^c_-?\d{1,16}_-?\d{1,16}$/.test(chunkId))) reject(400,'INVALID_LIFE_QUERY');
    assertWorldAccess(slug,principal);
    authorize(slug,principal,'life.act');
    const ids=inventory ? [...personal(slug,uid)] : nodeId!=null ? [nodeId] :
      [...(worldChunkNodes.get(slug)?.get(chunkId)||[])].map(n=>n.id);
    const serverTime=nowMs(), tx=transaction(slug,serverTime), items=[];
    guards.prepare(serverTime);
    const seating=seatRights(slug,principal,serverTime);
    for (const node of ids) {
      const r=tx.get(node);
      if (!visible(r)) continue;
      const involved=relevant(r,uid);
      if ((inventory && !involved) || (r.pin && !involved && !r.slot)) continue;
      items.push(view(r,principal,seating));
    }
    tx.flush();
    return {ok:true,serverTime,items,...(inventory && principal.kind==='human' && {
      viewerId:uid,worldSlug:slug,returns:structuredClone(state.lifeReturns.get(keyForUser(slug,uid)) || []),
      invitations:guards.history(slug,uid,serverTime),
    })};
  }

  function assertRevision(r,snapshot) {
    if (!record(snapshot) || snapshot.runtimeEpoch!==runtimeEpoch) reject(409,'RUNTIME_EPOCH_STALE');
    if (canonicalHash(expected(r))!==canonicalHash(snapshot)) stale();
  }
  function pocket(tx,r,uid) {
    let n=1,triangles=r.portable.triangles;
    for (const k of personal(r.slug,uid)) {
      const other=tx.get(k);
      if (other && other!==r && holds(other,uid) && other.location==='pocket') {
        n++;triangles+=other.portable.triangles;
      }
    }
    if (n>L.items || triangles>L.pocketTriangles) reject(422,'POCKET_FULL',{items:n,triangles});
    tx.move(r,'pocket');
  }
  function seat(tx,r,p,kind,args,now,seating) {
    const grip=r.grips.find(g=>g.id===args.gripId);
    if (!grip || r.portable || (args.renew!==undefined && typeof args.renew!=='boolean')) invalid();
    const uid=who(p), a=actor(p);
    const old = r.seats.find(s=>s.id===grip.id && s.actor===a);
    if (kind==='world.release') {
      if (!old) denied();
      r.seats.splice(r.seats.indexOf(old),1);
    } else {
      if (args.renew && !old) stale();
      if (!seating.allows(r.workId) || (!old && r.seats.filter(s=>s.id===grip.id).length>=grip.cap)) reject(409,'SEAT_TAKEN');
      if (!old) for (const nodeId of seating.mine) {
        const other=tx.get(nodeId);
        if (other?.seats.some(s=>s.actor===a)) {
          other.seats = other.seats.filter(s=>s.actor!==a);
          tx.edit(other);
        }
      }
      const seats = old || {uid,actor:a,grant:p.grantId,id:grip.id};
      if (!args.renew) seats.idle = now+L.idleSec*1000;
      seats.until = Math.min(now+L.seatSec*1000,seats.idle);
      if (!old) r.seats.push(seats);
    }
    tx.edit(r);
  }

  function matchSlot(host,slotId,r) {
    const s=host.slots.find(slot=>slot.id===slotId);
    if (!s || !r?.portable || r.transferred) invalid();
    if (!s.accepts.some(k=>r.portable.poses.includes(k)) || s.size.some((d,i)=>d<r.portable.size[i])) {
      reject(422,'SLOT_CONTENT_REJECTED');
    }
    return s;
  }
  function rights(tx,host,target,uid,kind,args,now) {
    const s=host.slots.find(slot=>slot.id===args.slotId);
    if (!s || s.policy==='open') invalid();
    const request=kind==='slot.request', to=request ? uid : args.to;
    if (!request && host.owner!==uid) slotDenied();
    if (!boundedId(to) || to===host.owner || !state.users.has(to)) invalid();
    const previous = host.rights.find(k=>k.slotId===s.id && k.uid===to);
    if (kind==='slot.revoke') {
      if (!previous) slotDenied();
      if (previous.pending) tx.settle(previous,'declined');
      host.rights.splice(host.rights.indexOf(previous),1);
    } else {
      const ttlSec=request ? L.approvalHours*3600 : args.ttlSec ?? L.defaultDays*86400;
      if (!duration(ttlSec,L.keyDays)) invalid();
      if (s.policy==='approve') {
        matchSlot(host,s.id,target);
        if (target.owner!==to || target.loan || target.gift || target.offer) slotDenied();
        if (!request && !(previous?.pending && previous.nodeId===target.nodeId && previous.generation===generation(target))) slotDenied();
        if (request && previous) locked();
      } else if (request || target) invalid();
      if (previous) host.rights.splice(host.rights.indexOf(previous),1);
      const right={slotId:s.id,uid:to,nodeId:target?.nodeId,generation:target && generation(target),
        pending:request,until:now+ttlSec*1000};
      if (request) tx.invite(host,right,target);
      else if (previous?.pending) tx.settle(previous,'accepted');
      host.rights.push(right);
    }
    tx.edit(host);
  }

  function place(tx,r,host,uid,slotId,now) {
    const s=matchSlot(host,slotId,r);
    if (host.owner!==uid) {
      if (r.loan || r.gift) slotDenied();
      if (s.policy!=='open') {
        const grant=host.rights.find(k=>k.slotId===s.id && k.uid===uid && !k.pending && k.until>now);
        if (!grant) slotDenied();
        if (s.policy==='approve') {
          if (grant.nodeId!==r.nodeId || grant.generation!==generation(r)) slotDenied();
          host.rights.splice(host.rights.indexOf(grant),1);
        }
      }
    }
    if (host.contents.filter(c=>c.slotId===s.id).length>=s.max) reject(409,'SLOT_FULL');
    tx.move(r,'slot',host,s);
  }

  function transfer(tx,r,uid,kind,args,now) {
    if (kind==='item.revoke') {
      if (r.owner===uid && r.offer) {tx.settle(r.offer,'revoked');delete r.offer;tx.edit(r);return r}
      if (r.gift?.from!==uid) denied();
      const initial=r.gift.initial;
      delete r.gift;
      r.owner=uid;
      tx.move(r,'storage');
      return initial ? tx.restore(r) : r;
    }
    if (kind==='item.accept' || kind==='item.decline') {
      const offer=r.offer;
      if (!offer || offer.to!==uid) denied();
      tx.settle(offer,kind==='item.decline'?'declined':'accepted');
      delete r.offer;
      tx.edit(r);
      if (kind==='item.decline') return r;
      if (offer.kind==='lend') {
        r.loan={to:uid,until:now+offer.ttlSec*1000};
        pocket(tx,r,uid);
        return r;
      }
      const initial=!r.pin, from=r.owner;
      tx.move(r,'storage');
      if (initial) r=tx.instance(r,uid);
      else r.owner=uid;
      r.gift={from,initial,until:now+L.recallHours*HOUR};
      return r;
    }
    if (r.owner!==uid) denied();
    if (r.offer || r.loan || r.gift) locked();
    const to=args.to, loan=kind==='item.lend';
    if (!boundedId(to) || to===uid || !state.users.has(to)) invalid();
    const ttlSec=loan ? args.ttlSec ?? L.defaultLoanDays*86400 : undefined;
    if (loan && !duration(ttlSec,L.loanDays)) invalid();
    r.offer={kind:loan ? 'lend' : 'gift',to,ttlSec,until:now+(loan ? L.loanOfferHours : L.giftOfferHours)*HOUR};
    tx.invite(r,r.offer);
    tx.edit(r);
    return r;
  }

  function carry(tx,r,target,uid,kind,args,now) {
    if (!r.portable || r.transferred) denied();
    if (kind==='item.return' && r.slot && tx.get(r.slot.nodeId)?.owner===uid && !holds(r,uid)) {
      tx.move(r,'storage');
    } else if (kind==='item.take' || kind==='item.place' || kind==='item.return') {
      if (!holds(r,uid)) denied();
      if (r.offer) locked();
      if (kind==='item.take') {
        if (r.location==='pocket') locked();
        pocket(tx,r,uid);
      } else if (kind==='item.place') {
        if (r.location!=='pocket' || !target) denied();
        place(tx,r,target,uid,args.slotId,now);
      } else {
        if (r.loan) {delete r.loan;tx.move(r,'storage')}
        else if (r.location==='home' || (r.pin && r.location==='storage')) denied();
        else tx.move(r,r.pin ? 'storage' : 'home');
      }
    } else return transfer(tx,r,uid,kind,args,now);
    return r;
  }
  function act(slug,p,data,header,bytes) {
    if (bytes>ACTION_LIMITS.actionBytes) reject(413,'PAYLOAD_TOO_LARGE',{limit:ACTION_LIMITS.actionBytes});
    if (state.worlds.get(slug)?.mode!=='open') reject(404,'PUBLIC_WORLD_NOT_FOUND');
    assertWorldAccess(slug,p,{write:true});
    authorize(slug,p,'life.act');
    const uid=who(p);
    if (!uid || !['human','agent'].includes(p.kind)) denied();
    if (!only(data,['kind','args','expected','requestId']) || !LIFE_ACTIONS.includes(data.kind) ||
        !only(data.args,['nodeId',...keys[data.kind]]) || !boundedId(data.args.nodeId) ||
        !boundedId(data.requestId) || data.requestId!==header) invalid();
    const {args,kind,requestId}=data, now=nowMs();
    if (p.kind!=='human' && !publicAgentActions.has(kind)) reject(403,'HUMAN_SESSION_REQUIRED');
    if (args.targetNodeId!==undefined && (!boundedId(args.targetNodeId) || args.targetNodeId===args.nodeId)) invalid();
    if ((args.targetNodeId!=null)!==(args.targetExpected!=null)) invalid();
    const receipts=state.lifeReceipts, receiptKey=JSON.stringify([slug,actor(p),requestId]);
    guards.prepare(now);
    const prev=receipts.get(receiptKey), hash=canonicalHash(data);
    if (prev && prev.hash!==hash) reject(409,'IDEMPOTENCY_CONFLICT');
    if (data.expected?.runtimeEpoch!==runtimeEpoch) reject(409,'RUNTIME_EPOCH_STALE');
    const tx=transaction(slug,now);
    const source=tx.get(args.nodeId), target=args.targetNodeId && tx.get(args.targetNodeId);
    if (!visible(source) || (args.targetNodeId && !visible(target))) reject(404,'LIFE_NODE_NOT_FOUND');
    if (prev) {
      if (data.expected.generation!==generation(source) || (target && args.targetExpected.generation!==generation(target))) stale();
      return structuredClone(prev.response);
    }
    assertRevision(source,data.expected);
    if (target) assertRevision(target,args.targetExpected);
    const custody=!kind.startsWith('world.');
    const commitCharge=guards.charge(now,uid,actor(p),p.kind==='human',!custody);
    const seating=seatRights(slug,p,now);
    let result=source;
    if (!custody) seat(tx,source,p,kind,args,now,seating);
    else if (kind.startsWith('slot.')) rights(tx,source,target,uid,kind,args,now);
    else result=carry(tx,source,target,uid,kind,args,now);
    tx.flush();
    const response={ok:true,actionId:'a_'+id(),item:view(result,p,seating)};
    onWrite?.(slug,uid);
    commitCharge(receiptKey,{hash,response,expires:now+ACTION_LIMITS.receiptTtlMs});
    return structuredClone(response);
  }
  // Read-only anchor for nearby presence: only this account's own human seat
  // (never an Agent grant) on a declared grip, with a live lease and current version.
  function seatAnchor(slug,uid,nodeId,gripId,now) {
    if (state.worlds.get(slug)?.mode!=='open' || !uid) return null;
    const r=rowFor(slug,nodeId);
    if (!visible(r) || r.portable) return null;
    const grip=r.grips?.find(g=>g.id===gripId);
    const a=JSON.stringify([uid,null]);
    const s=grip && r.seats.find(x=>x.id===grip.id && x.actor===a && x.uid===uid && !x.grant);
    if (!s || !validSeat(s,slug,now)) return null;
    return {nodeId:r.nodeId,gripId:grip.id,pose:grip.pose,generation:generation(r)};
  }
  return {preflight,registered,seedSeat,read,act,dismissReturn,seatAnchor};
}
