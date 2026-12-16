// A contact is private. Never project it onto a world, a public user, an Agent grant or an SSE event.
import { createCityMail, mailbox } from './city-mail.mjs';
import { createCityAlerts } from './city-alerts.mjs';
import { isIP } from 'node:net';
import { createCityX } from './city-x.mjs';
import { randomToken, UgcError } from './ugc-store.mjs';

const identityKey = (userId, agentId) => JSON.stringify([userId, agentId ?? null]);
const conflict = () => { throw new UgcError(409, 'IDENTITY_IN_USE', 'This identity is reserved for another account or role.'); };
const badTarget = () => { throw new UgcError(400, 'INVALID_IDENTITY_TARGET', 'Select a valid account and purpose.'); };
function publicSite(value) {
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash
        && !/^(?:localhost|127\.|\[::1\])/i.test(u.hostname)) return u.origin;
  } catch {}
  return null;
}

export function createCityIdentities({ state, options, xOptions, schedulePersist, nowMs, hasLiveWorkNodes }) {
  const mail = createCityMail(options);
  const x = createCityX({ ...xOptions, UgcError, nowMs });
  const publicOrigin = publicSite(options.publicOrigin ?? process.env.UGC_PUBLIC_ORIGIN);
  const byEmail = new Map(), byX = new Map();
  // Pending OAuth and OTP flows are in memory too. Re-pairing the same Agent must not revive old flows.
  const resets = new Map();
  function generation(userId,agentId) {
    return resets.get(identityKey(userId,agentId)) ?? null;
  }
  function invalidate(userId,agentId) {
    const key = identityKey(userId,agentId);
    const next = randomToken(16);
    resets.set(key,next);
    setTimeout(()=>{ if (resets.get(key) === next) resets.delete(key); }, 11*60_000).unref();
  }
  // Rebuild indexes from the single private record for each recipient after snapshot + WAL recovery.
  const rows = state.identityContacts;
  const subscriptions = new Map();
  function index(row) {
    const key = identityKey(row.userId, row.agentId);
    const before=rows.get(key)?.subscription;
    if(before)subscriptions.delete(before);
    if(row.notify!=='off' && row.subscription)subscriptions.set(row.subscription,key);
    for (const [map, value] of [[byEmail, row.email], [byX, row.xId]]) {
      if (!value) continue;
      if (map.has(value) && map.get(value) !== key) conflict();
      map.set(value, key);
    }
  }
  for (const row of rows.values()) index(row);
  function get(userId, agentId = null) {
    return rows.get(identityKey(userId, agentId)) ?? { userId, agentId, notify: 'off' };
  }
  function save(row) {
    const changed = row.email && !byEmail.has(row.email);
    index(row);
    if (changed) mail.invalidateAddress(row.email);
    rows.set(identityKey(row.userId, row.agentId), row);
    schedulePersist();
  }
  function unsubscribe(token,confirmed) {
    const key=subscriptions.get(token);
    const row=key && rows.get(key);
    if(!row?.email || row.subscription!==token || row.notify==='off')return null;
    if(confirmed)save({...row,subscription:null,notify:'off',optedAt:null});
    return {lang:row.lang || 'en'};
  }
  function releaseEmail(email) {
    if (!email) return;
    mail.invalidateAddress(email);
    byEmail.delete(email);
  }
  function active(userId, agentId, worldSlug) {
    if (!agentId || state.agents.get(agentId)?.ownerId !== userId) return false;
    for (const grant of state.agentGrants.values()) {
      if (grant.agentId === agentId && grant.ownerId === userId && !grant.revokedAt
          && (!worldSlug || !grant.worldSlug || grant.worldSlug === worldSlug)) return true;
    }
    return false;
  }
  function target(userId, agentId = null) {
    const user = state.users.get(userId);
    if (!user || !['x','email'].includes(user.provider)) {
      throw new UgcError(403, 'VERIFIED_OWNER_REQUIRED', 'Use a personal X or email login.');
    }
    if (agentId !== null && (typeof agentId !== 'string' || !active(userId, agentId))) {
      throw new UgcError(403, 'AGENT_NOT_LINKED', 'An active Agent grant under this owner is required.');
    }
    return { userId, agentId };
  }
  function emailTarget({purpose, userId, agentId, browser, session}) {
    if (!browser || typeof browser !== 'string' || browser.length > 96 || !['login','link','agent'].includes(purpose)) badTarget();
    if (purpose === 'login') {
      if (agentId != null || userId != null) badTarget();
    } else {
      if ((purpose === 'agent') !== (agentId != null)) badTarget();
      target(userId, agentId);
    }
    return JSON.stringify([purpose, userId, agentId, browser, session, generation(userId,agentId)]);
  }
  function requestEmail(args) {
    const trusted = options.trustedMailProxyIp ?? process.env.UGC_TRUSTED_MAIL_PROXY_IP;
    const ip = trusted && args.ip === trusted && typeof args.realIp === 'string' && isIP(args.realIp) ? args.realIp : args.ip;
    return mail.request({email:args.email, purpose:args.purpose, binding:emailTarget(args), ip, lang:args.lang});
  }
  function verifyEmail(args) {
    const {challengeId,code,purpose,agentId = null} = args;
    const email = mail.verify({challengeId,code,purpose,binding:emailTarget(args)});
    const existing = rows.get(byEmail.get(email));
    if (purpose === 'login') {
      if (existing) {
        if (existing.agentId || !state.users.has(existing.userId)) conflict();
        const user = state.users.get(existing.userId);
        // Seed invite gate: an account that was never activated redeems an invite before its session.
        const stamp = args.admit?.(user);
        if (stamp) state.users.set(user.id, Object.assign(user, stamp));
        return user;
      }
      const stamp = args.admit?.(null);
      // Never derive a public identifier or display name from an address.
      const user = { id:'mail:'+randomToken(16), provider:'email', displayName:'Creator '+randomToken(4),
        verifiedArchitect:false, createdAt:new Date(nowMs()).toISOString(), ...stamp };
      state.users.set(user.id,user);
      save({...get(user.id), email});
      return user;
    }
    const row = get(args.userId,agentId);
    if (existing && (existing.userId !== row.userId || existing.agentId !== row.agentId)) conflict();
    if (row.email && row.email !== email) conflict();
    save({...row,email});
    return null;
  }
  // Login owner for a mailbox, used only server-side by the seed invite gate. Never returned to clients.
  function emailOwner(raw) {
    const row = rows.get(byEmail.get(mailbox(raw)));
    return row && !row.agentId ? state.users.get(row.userId) ?? null : null;
  }
  function xOwner(xId) {
    // Accounts created before the contact table used the numeric X id as their immutable subject.
    const legacy = state.users.get('x:'+xId);
    const reserved = rows.get(byX.get(xId));
    if (reserved && (!reserved.login || reserved.agentId || (legacy && legacy.id !== reserved.userId))) conflict();
    return reserved?.userId || legacy?.id || 'x:'+xId;
  }
  function bindX({purpose,userId,agentId,xId,handle,accessToken,expiresIn,canPublish}) {
    const who = target(userId,agentId);
    const row = get(userId,agentId);
    const other = rows.get(byX.get(xId));
    const legacy = state.users.get('x:'+xId);
    if ((legacy && (legacy.id !== userId || agentId)) ||
        (other && (other.userId !== userId || other.agentId !== who.agentId)) ||
        (row.xId && row.xId !== xId) ||
        (!agentId && userId.startsWith('x:') && userId !== 'x:'+xId)) conflict();
    if (purpose === 'link' && !agentId) {
      save({...row,xId,login:true,loginHandle:handle});
    } else if (purpose === 'social') {
      x.connect({...who,xId,handle,accessToken,expiresIn,canPublish});
      save({...row,xId,linked:true,handle,login:Boolean(row.login || (!agentId && legacy))});
    } else badTarget();
  }
  function describe(userId,agentId = null) {
    const row = get(userId,agentId), user = state.users.get(userId);
    const email = row.email ? row.email[0]+'***@'+row.email.split('@')[1] : null;
    return {email, notify:row.notify, x:x.status({userId,agentId}), xLinked:row.linked ? row.handle : null,
      ...(!agentId ? {xLogin:user.provider === 'x' ? user.xHandle : row.loginHandle || null} :
        {agentId,agentName:state.agents.get(agentId).displayName})};
  }
  function view(userId) {
    const agents = new Set();
    for (const g of state.agentGrants.values()) {
      if (g.ownerId === userId && !g.revokedAt && state.agents.get(g.agentId)?.ownerId === userId) agents.add(g.agentId);
    }
    return {ok:true,owner:describe(userId),agents:[...agents].map(id=>describe(userId,id)),
      publicOrigin,canPublish:Boolean(x.enabled && publicOrigin)};
  }
  function notify(userId, {agentId,notify,lang='en'}) {
    target(userId,agentId);
    const row = get(userId,agentId);
    if (!['off','requests','all'].includes(notify)) badTarget();
    if (notify !== 'off' && !publicOrigin) throw new UgcError(503,'PUBLIC_ORIGIN_REQUIRED','Set a trusted public origin.');
    if (notify !== 'off' && (!row.email || !mail.enabled)) throw new UgcError(409,'EMAIL_REQUIRED','Verify a mailbox first.');
    const change=row.notify!==notify;
    save({...row,notify,lang,...(change && {optedAt:nowMs(),subscription:randomToken(16)})});
    return {ok:true};
  }
  function unlink(userId,{agentId,channel},sessionHash) {
    const who = target(userId,agentId);
    const row = {...get(userId,agentId)};
    if (channel === 'email') {
      if (!agentId) {
        const session = state.humanSessions.get(sessionHash);
        if (!(row.login || state.users.get(userId).provider === 'x') || session?.userId !== userId ||
            session.via !== 'x' || !(nowMs() - Date.parse(session.createdAt) < 600_000)) {
          throw new UgcError(403,'RECENT_X_LOGIN_REQUIRED','Sign in with your personal X account before removing email.');
        }
        for (const [key,other] of state.humanSessions) {
          if (key !== sessionHash && other.userId === userId) state.humanSessions.delete(key);
        }
        logout(userId);
      }
      releaseEmail(row.email);
      delete row.email;
      row.notify = 'off';
      delete row.subscription;
      delete row.optedAt;
    } else if (channel === 'x') {
      x.disconnect(who);
      if (!row.login && row.xId) { byX.delete(row.xId); delete row.xId; }
      delete row.linked;
      delete row.handle;
    } else badTarget();
    invalidate(userId,agentId);
    save(row);
    return {ok:true};
  }
  function revokeAgent(userId,agentId) {
    if (active(userId,agentId)) return;
    invalidate(userId,agentId);
    x.disconnect({userId,agentId});
    const key = identityKey(userId,agentId), row = rows.get(key);
    if (!row) return;
    releaseEmail(row.email);
    if (row.xId) byX.delete(row.xId);
    rows.delete(key);
    schedulePersist();
  }
  function logout(userId) {
    if (!userId) return;
    x.disconnect({userId,agentId:null});
    for (const g of state.agentGrants.values()) {
      if (g.ownerId === userId && !g.revokedAt) x.disconnect({userId,agentId:g.agentId});
    }
  }
  function workUrl(worldSlug,workId) {
    return publicOrigin+'/?world='+encodeURIComponent(worldSlug)+'&work='+encodeURIComponent(workId);
  }
  async function publish(userId,{agentId,text,worldSlug,workId,expectedXId,requestId}) {
    const who = target(userId,agentId);
    if (!publicOrigin) throw new UgcError(503,'PUBLIC_ORIGIN_REQUIRED','Set a trusted public origin.');
    if (typeof worldSlug !== 'string' || typeof workId !== 'string') badTarget();
    const work = state.works.get(worldSlug+':'+workId);
    if (state.worlds.get(worldSlug)?.mode !== 'open' || !hasLiveWorkNodes(work) || work.ownerId !== userId ||
        (agentId && (work.agentId !== agentId || !active(userId,agentId,worldSlug)))) {
      throw new UgcError(403,'PUBLIC_WORK_REQUIRED','Select a public work by the chosen creator.');
    }
    return x.publish({...who,text,expectedXId,requestId,url:workUrl(worldSlug,workId)});
  }

  const alerts = createCityAlerts({state,nowMs,schedulePersist,mail,publicOrigin,get,active,hasLiveWorkNodes});
  return {publicOrigin,requestEmail,verifyEmail,emailOwner,target,generation,xOwner,bindX,view,notify,unlink,logout,revokeAgent,
    alerts,interaction:alerts.interaction,milestone:alerts.milestone,publish,unsubscribe,
    mentions:(userId,agentId)=>x.mentions(target(userId,agentId)),
    providers:{...(mail.enabled && {emailLogin:true}),...(x.enabled && {xSocial:true})}};
}
