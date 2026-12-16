import { CHUNK_SIZE_M, inspectLifeNode, LIFE_LIMITS } from '../../tools/wishdesk-contract.mjs';
import { safeFetchJson } from './request.js';

const base = '/api/v4/gai/v5';
const enc = encodeURIComponent;
const sameVersion = (a,b) => a && b && ['runtimeEpoch','generation','subjectRev','stateRev','policyVer'].every(k => a[k] === b[k]);
export const allows = (row, kind) => !!row?.actions.includes(kind);
export const lifeNode = (nodes, row) => {
  const json = row.item?.snapshot || nodes.get(row.nodeId)?.json;
  return json?.meta?.workId === row.workId && json.meta.subjectRev === row.expected.subjectRev ? json : null;
};

export function vicinity(nodes, player, focus, target) {
  const build = player.mode === 'build';
  const anchor = build && nodes.get(focus?.nodeId)?.json.transform?.p;
  const x = anchor?.[0] ?? (build ? target.x : player.x);
  const z = anchor?.[2] ?? (build ? target.z : player.z);
  const chunks = new Map(), distance = new Map();
  for (const [id, rec] of nodes) {
    const {meta,transform} = rec.json;
    if ((!meta?.grips && !meta?.slots) || !transform?.p) continue;
    const [px,,pz] = transform.p;
    const chunk = 'c_' + Math.floor(px / CHUNK_SIZE_M) + '_' + Math.floor(pz / CHUNK_SIZE_M);
    const rank = build && focus?.workId === meta.workId ? (focus.nodeId === id ? -2 : -1) : Math.hypot(x-px,z-pz);
    chunks.set(chunk, Math.min(rank,chunks.get(chunk) ?? Infinity));
    if (rank <= 6) distance.set(id,rank);
  }
  return {chunks:[...chunks].sort((a,b)=>a[1]-b[1]).slice(0,4).map(([key])=>key),
    nearby:[...distance].sort((a,b)=>a[1]-b[1]).map(([id])=>id)};
}

export function slotChoice(host, slot, row, node, now) {
  const portable = inspectLifeNode(node)?.portable;
  if (!portable || !row?.item?.held || !allows(row,'item.place')) return {error:'life-unavailable'};
  if (slot.used >= slot.max) return {error:'life-full'};
  if (!slot.accepts.some(k=>portable.poses.includes(k))) return {error:'life-notAllowed'};
  if (slot.size.some((d,i)=>d<portable.size[i])) return {error:'life-tooLarge'};
  if (!slot.mine) {
    if (row.item.loanUntil || row.item.recallUntil) return {error:'fact-noPermission'};
    if (slot.policy !== 'open') {
      const right = slot.rights.find(k=>k.until>now);
      if (right?.pending) return {error:'fact-pendingApproval'};
      if (!right && slot.policy === 'approve' && allows(host,'slot.request')) return {kind:'slot.request'};
      if (!right || (slot.policy === 'approve' && right.targetNodeId !== row.nodeId)) return {error:'fact-keyOnly'};
    }
  }
  return {kind:'item.place'};
}

export function currentSeat(rows, now) {
  for (const row of rows.values()) {
    const grip = row.grips.find(g=>g.mine && g.until>now && g.idleUntil>now);
    if (grip && allows(row,'world.release')) return {row,grip};
  }
  return null;
}

// Evidence from one read stays usable from the moment it was requested, so a
// late reply or a stalled poll can never keep a seat looking taken. Polls run
// every 2.2s with a 3.2s read timeout, so steady reads never lapse.
export const SEAT_EVIDENCE_MS = 5500;
const sameVec = (a,b) => Array.isArray(a) && Array.isArray(b) && a.length === 3 && b.length === 3 &&
  a.every((n,i) => Number.isFinite(n) && n === b[i]);

// Seats the reply reports as full and not held by this viewer. Only the local
// declaration of the same node, work, revision and grip may steer rendering,
// and only its sit pose. The result carries no information about who sits.
export function takenSeats(nodes, rows) {
  const items = [];
  for (const [nodeId,row] of rows) {
    if (!row || row.nodeId !== nodeId || row.item || !Array.isArray(row.grips)) continue;
    const meta = nodes.get(nodeId)?.json?.meta;
    if (!meta?.workId || meta.workId !== row.workId || !Number.isInteger(meta.subjectRev)
        || meta.subjectRev !== row.expected?.subjectRev || !Array.isArray(meta.grips)) continue;
    const declared = meta.grips;
    const seen = new Set();
    for (const g of row.grips) {
      if (!g || seen.has(g.id)) continue;
      seen.add(g.id);
      const own = declared.find(d => d?.id === g.id);
      if (g.pose !== 'sit' || own?.pose !== 'sit' || g.mine !== false || !Number.isInteger(g.used) ||
          !Number.isInteger(g.cap) || g.cap < 1 || g.cap !== own.cap || g.used < g.cap ||
          !sameVec(g.p,own.p) || !sameVec(g.r,own.r)) continue;
      items.push({nodeId,grip:{id:own.id,pose:own.pose,p:[...own.p],r:[...own.r]}});
    }
  }
  return items;
}

export function leasePlan(seat, now, lastInput, limits = LIFE_LIMITS) {
  if (!seat || seat.grip.until <= now || seat.grip.idleUntil <= now) return null;
  if (now-lastInput >= limits.idleSec*1000) return {kind:'world.release'};
  const issued = seat.grip.until - limits.seatSec*1000;
  if (now < issued + limits.renewSec*1000 || seat.grip.until === seat.grip.idleUntil && lastInput <= issued) return null;
  return {kind:'world.grip', renew:lastInput <= issued};
}

export function lifeError(code, status) {
  return ({
    SEAT_TAKEN:'life-taken', SLOT_FULL:'life-full', POCKET_FULL:'life-full',
    LIFE_INVITE_COOLDOWN:'life-waitBeforeInvite', LIFE_INVITE_LIMIT:'life-personLimit',
    LIFE_INVITE_RATE:'life-limited', LIFE_RATE_LIMIT:'life-limited',
    SLOT_CONTENT_REJECTED:'life-notAllowed', SLOT_POLICY_DENIED:'fact-noPermission',
    CUSTODY_DENIED:'fact-noPermission', LIFE_NODE_NOT_FOUND:'fact-workRemoved',
    INVALID_LIFE_ACTION:'fact-inputInvalid', ITEM_IN_USE:'fact-occupied',
  })[code] || ({401:'ui-expired',403:'fact-noPermission',409:'life-changed',429:'fact-rateLimit'})[status] || 'ui-failure';
}

// Use the world's published cycle and server time, never a local calendar day.
export function approachingReturns(state, now, cycleSec) {
  if (!Number.isFinite(cycleSec) || cycleSec <= 0) return [];
  return state.personal.filter(id => {
    const item = state.rows.get(id)?.item;
    return item?.mine === false && item.loanUntil > now && item.loanUntil - now <= cycleSec * 1000;
  });
}

function receipts(data, account, slug) {
  if (data.viewerId !== account || data.worldSlug !== slug || !Array.isArray(data.returns)) return [];
  const seen = new Set();
  return data.returns.filter(r => {
    if (!r || typeof r.id !== 'string' || !/^[a-f0-9]{24}$/.test(r.id) || seen.has(r.id)
        || typeof r.nodeId !== 'string' || !r.nodeId || typeof r.workId !== 'string' || !r.workId
        || r.destination !== 'ownerStorage' || !Number.isSafeInteger(r.returnedAt)
        || r.returnedAt <= 0 || !(r.returnedAt <= data.serverTime)) return false;
    seen.add(r.id);
    return true;
  });
}

// Every read belongs to one account, world revision and request epoch. Neither
// anonymous replies nor an old account's delayed replies can restore a pocket.
export function createLifeClient({slug, owner, revision, request = safeFetchJson, now = Date.now, changed, failure, onReturn}) {
  const url = base + '/worlds/' + enc(slug);
  const empty = () => ({rows:new Map(), personal:[], returns:[], ready:false, busy:false, unavailable:false, observedAt:0});
  let state = empty(), epoch = 0, account = owner(), rev = revision(), polling = false, stopped = false;
  let capabilities, offset = 0, authExpired = false;
  const serverNow = () => now()+offset;
  function reset() {
    ++epoch;
    account = owner();
    rev = revision();
    polling = false;
    authExpired = false;
    state = empty();
    changed(state);
  }
  const valid = token => !stopped && token === epoch && owner() === account && revision() === rev;
  const read = query => request(url+'/life'+query,{cache:'no-store'},3200);
  async function refresh(chunks) {
    if (stopped) return;
    if (account !== owner() || rev !== revision()) reset();
    if (state.busy || polling) return;
    const token = ++epoch;
    polling = true;
    let returned;
    try {
      if (!capabilities) {
        const r = await request(base+'/capabilities');
        if (!valid(token)) return;
        if (!r.ok || !r.data?.life?.actions) throw r;
        capabilities = r.data.life;
      }
      const observedAt = now();
      const replies = await Promise.all([...(account ? [read('')] : []), ...chunks.map(id=>read('?chunkId='+enc(id)))]);
      if (!valid(token)) return;
      const personalData = account ? replies[0]?.data : null;
      if (personalData && (('viewerId' in personalData && personalData.viewerId !== account)
          || ('worldSlug' in personalData && personalData.worldSlug !== slug))) throw {status:401};
      const rows = new Map(), personal = [];
      let time = 0;
      function merge(result) {
        if (!result.ok || !Array.isArray(result.data?.items)) throw result;
        // Public chunks omit these fields; when present they must be this view's.
        if (('worldSlug' in result.data && result.data.worldSlug !== slug)
            || ('viewerId' in result.data && result.data.viewerId !== account)) throw {status:0};
        time = Math.max(time,result.data.serverTime);
        for (const row of result.data.items) {
          const prior = rows.get(row.nodeId);
          if (!prior || row.expected.stateRev >= prior.expected.stateRev) rows.set(row.nodeId,row);
        }
      }
      for (const r of replies) merge(r);
      if (account) for (const r of replies[0].data.items) personal.push(r.nodeId);
      // A display may refer to a frozen gift or a root outside the streamed window.
      const extra = new Set();
      for (const row of rows.values()) for (const slot of row.slots) {
        for (const c of slot.contents) if (!rows.has(c.nodeId)) extra.add(c.nodeId);
        for (const k of slot.rights) if (k.pending && k.to && k.targetNodeId && !k.targetExpected && !rows.has(k.targetNodeId)) {
          extra.add(k.targetNodeId);
        }
      }
      const keys = [...extra];
      for (let i=0; i<keys.length; i+=4) {
        const page = await Promise.all(keys.slice(i,i+4).map(id=>read('?nodeId='+enc(id))));
        if (!valid(token)) return;
        for (const r of page) merge(r);
      }
      if (time) offset = time-now();
      authExpired = false;
      const returns = personalData ? receipts(personalData,account,slug) : [];
      // A late login shows receipts silently. Only ring for a transition seen
      // by the same borrower in this world, once even if several items returned.
      returned = returns.filter(r => {
        const prior = state.rows.get(r.nodeId);
        return state.personal.includes(r.nodeId) && prior?.workId === r.workId
          && prior.item?.mine === false && prior.item.loanUntil === r.returnedAt
          && !state.returns.some(previous => previous.id === r.id);
      });
      state = {rows,personal,returns,ready:true,busy:false,unavailable:false,observedAt};
    } catch (error) {
      if (!valid(token)) return;
      state = {...empty(),unavailable:true};
      if (error?.status === 401 && !authExpired) {
        authExpired = true;
        failure('ui-expired');
      }
    } finally {
      if (token === epoch) polling = false;
    }
    if (valid(token)) {
      if (returned?.length) onReturn?.(returned);
      changed(state);
    }
  }

  async function dismiss(id) {
    if (!account || !valid(epoch) || !state.ready || state.busy || !state.returns.some(r=>r.id===id)) return false;
    const token = ++epoch;
    polling = false;
    state = {...state,busy:true};
    changed(state);
    const result = await request(url+'/life/returns/'+enc(id)+'/dismiss', {method:'POST',body:'{}'});
    if (!valid(token)) return false;
    state = {...state,busy:false};
    if (result.ok) state.returns = state.returns.filter(r=>r.id!==id);
    else if (result.status === 401) state = {...empty(),unavailable:true};
    changed(state);
    if (!result.ok) failure(lifeError(result.errorCode,result.status));
    return result.ok;
  }

  async function act(row,kind,args = {},{keepalive=false} = {}) {
    if (stopped || state.busy || !state.ready || !account || owner() !== account || revision() !== rev) return false;
    const current = state.rows.get(row.nodeId);
    // A non-public frozen gift is visible to the host only through the pending
    // authorization proof. Never use a declaration in the request as proof.
    const proof = kind === 'slot.grant' && current?.slots.find(s=>s.id===args.slotId && s.mine)?.rights
      .find(k=>k.to===args.to && k.pending && k.targetNodeId===args.targetNodeId)?.targetExpected;
    const target = state.rows.get(args.targetNodeId)?.expected || proof;
    if (!allows(current,kind) || !capabilities?.actions.includes(kind) || !sameVersion(row.expected,current.expected) ||
        (args.targetNodeId && !sameVersion(args.targetExpected,target))) {
      failure('life-changed');
      return false;
    }
    const token = ++epoch;
    polling = false;
    state = {...state,busy:true};
    changed(state);
    const requestId = crypto.randomUUID();
    const options = {method:'POST',keepalive,headers:{'Idempotency-Key':requestId},
      body:JSON.stringify({requestId,kind,args:{nodeId:row.nodeId,...args},expected:row.expected})};
    let result = await request(url+'/act',options);
    if (!valid(token)) return false;
    if (result.offline && !keepalive) result = await request(url+'/act',options);
    if (!valid(token)) return false;
    // Never infer a transfer or a new seat from a cached POST receipt.
    state = {...state,busy:false,ready:false};
    if (!result.ok) failure(lifeError(result.errorCode,result.status));
    return result.ok;
  }
  // Taken seats from the current account's fresh read, never one requested
  // before `since` (the page last became visible) or older than the bound.
  function seats(nodes, since = 0) {
    const at = state.observedAt, until = at + SEAT_EVIDENCE_MS;
    if (stopped || !at || at < since || state.unavailable || owner() !== account || revision() !== rev || now() >= until) {
      return {items:[],until:0};
    }
    const items = takenSeats(nodes,state.rows);
    return {items,until:items.length ? until : 0};
  }
  return {refresh,act,dismiss,reset,serverNow,seats,get state(){return state},get limits(){return capabilities?.limits || LIFE_LIMITS},
    dispose(){stopped=true; ++epoch; state=empty()}};
}
