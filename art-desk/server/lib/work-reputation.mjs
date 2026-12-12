// Private ledger. Only the projections at the bottom of this file leave the store.
// One authoritative card per (work, account); no actor identifiers in a read model.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const day = at => Math.floor(at / DAY);
const iso = at => new Date(at).toISOString();
const keyOf = work => work.worldSlug + ':' + work.id;
const pair = (key, actor) => JSON.stringify([key, actor]);
const thresholds = {
  likes: [1, 10, 50, 100, 500, 1000],
  players: [1, 10, 50, 100, 500, 1000],
  returners: [1, 3, 10, 30, 100],
  adopters: [1, 3, 10, 30],
  collaboration: [1],
};

export function reputationTables() {
  return {
    receptionMeta: new Map(), receptionCards: new Map(), receptionJournal: new Map(),
    receptionWorks: new Map(), receptionDays: new Map(), receptionVoids: new Map(),
    receptionAdoptions: new Map(), reputationVisibility: new Map(),
  };
}

export function wilsonLowerBound(returners, players) {
  if (players < 8) return { rate: null, reason: 'INSUFFICIENT_SAMPLE' };
  if (returners===0) return {rate:0,reason:null};
  const p = returners / players;
  const z = 1.28;
  const rate = (p + z ** 2 / (2 * players)
    - z * Math.sqrt((p * (1 - p) + z ** 2 / (4 * players)) / players)) / (1 + z ** 2 / players);
  return { rate, reason: null };
}

function emptyFacts() {
  return { likes: new Set(), players: new Set(), touched: new Set(), returners: new Set(),
    adopters: new Set(), works: 0, interactions: 0, selfInteractions: 0 };
}

function counts(facts, interactive) {
  return {
    likes: facts.likes.size,
    players: interactive ? facts.players.size : null,
    touched: interactive ? facts.touched.size : null,
    returners: interactive ? facts.returners.size : null,
    adoptions: { works: facts.works, principals: facts.adopters.size },
  };
}

function union(rows, track, publicView=false) {
  const groups = { likes: new Set(), players: new Set(), adopters: new Set(), returners:new Set() };
  const all = new Set();
  for (const b of rows) {
    for (const [metric, group] of Object.entries(groups)) {
      if (publicView && (metric==='returners'||(metric==='players' && b.mature.players.size<5)))continue;
      for (const actor of (publicView && metric==='players'?b.mature:b[track])[metric]) {
        group.add(actor);
        all.add(actor);
      }
    }
  }
  return { likes: groups.likes.size, players: publicView && !groups.players.size ? null : groups.players.size,
    ...(!publicView && {returners:groups.returners.size}), adopters: groups.adopters.size, reach: all.size };
}

export function createReputation({ state, nowMs, schedulePersist, options, UgcError, getWorldOrThrow,
  assertWorldAccess, hasLiveWorkNodes, machines, workAttribution, sanitizePublicText,
  sanitizePublicI18nMap, canonicalHash, bumpLeaderboard, top20 }) {
  const { receptionMeta: meta, receptionCards: cards, receptionJournal: journal,
    receptionWorks: records, receptionAdoptions: adoptions, receptionDays: activity,
    receptionVoids: voided, reputationVisibility: visibility } = state;
  const ledgerEpoch = meta.get('ledgerEpoch') ?? iso(nowMs());
  const byWork = new Map();
  const byWorld = new Map();
  const byActor = new Map();
  const pending = new Set();
  let seq = meta.get('seq') || 0;

  function fail(status, code) { throw new UgcError(status, code, code); }
  function human(principal) {
    if (!principal) fail(401, 'UNAUTHORIZED');
    if (principal.kind !== 'human' || !principal.userId) fail(403, 'HUMAN_SESSION_REQUIRED');
    return principal.userId;
  }
  function open(slug, principal) {
    if (getWorldOrThrow(slug).mode !== 'open') fail(403, 'PUBLIC_WORLD_REQUIRED');
    assertWorldAccess(slug, principal);
  }
  function published(work) {
    if (!work || !work.ownerId || state.worlds.get(work.worldSlug)?.mode !== 'open'
      || !hasLiveWorkNodes(work)) return false;
    const source = state.remixes.get(keyOf(work));
    return !source || state.worlds.get(source.sourceWorldSlug)?.mode === 'open';
  }
  function live(work) { return published(work) && !voided.has(work.ownerId); }
  function record(b, type, detail, at) {
    if (anonymous.has(type)) detail={};
    journal.set(++seq, { seq, type, ...(b ? { key: b.key } : {}), at, ...detail });
    meta.set('seq', seq);
  }
  const anonymous=new Set(['touch.first','qualified','returned','like.set','like.unset']);
  let prunedDay=-1;
  function prune(now,initial=false) {
    if(!initial && day(now)===prunedDay)return;
    prunedDay=day(now);
    let changed=false;
    for(const [id,event] of journal) {
      if(event.at<=now-90*DAY){journal.delete(id);changed=true;}
      else if(initial && anonymous.has(event.type) && Object.hasOwn(event,'actor')){
        const {actor,...clean}=event;
        journal.set(id,clean);changed=true;
      }
    }
    if(changed)schedulePersist();
  }
  function remember(b) { records.set(b.key, b.row); }
  function getBucket(work) {
    const key = keyOf(work);
    let b = byWork.get(key);
    if (!b) {
      const row = records.get(key) || { contributors: [], milestones: [] };
      b = { key, row, work, cards: new Map(), likes: new Map(), remixes: new Map(),
        current: emptyFacts(), mature: emptyFacts(), next: Infinity };
      byWork.set(key, b);
      if (!byWorld.has(work.worldSlug)) byWorld.set(work.worldSlug, new Set());
      byWorld.get(work.worldSlug).add(b);
    }
    b.work = work;
    return b;
  }
  function observe(b, actor) {
    if (!byActor.has(actor)) byActor.set(actor, new Set());
    byActor.get(actor).add(b);
  }
  function self(b, actor) {
    return b.work.ownerId === actor || b.row.contributors.includes(actor);
  }
  function due(b, when) {
    if (when < b.next) {
      b.next = when;
      pending.add(b);
    }
  }
  function matureAt(b, actor, at, now) {
    if (!activity.get(actor)?.qualified) return false;
    const created = Date.parse(state.users.get(actor)?.createdAt);
    const ready = Math.max(created + 72 * HOUR, at + DAY);
    if (ready > now) due(b, ready);
    return ready <= now;
  }

  // Incremental update of one actor's membership. Full folds and the action path
  // share these exact predicates; card timestamps, not TTL receipts, are the inputs.
  function includeActor(b, actor, now) {
    const card = b.cards.get(actor);
    if (voided.has(actor)) return;
    if (self(b, actor)) {
      b.current.selfInteractions += card?.n ?? 0;
      return;
    }
    const like = b.likes.get(actor);
    if (like) {
      b.current.likes.add(actor);
      if (like.preLedger || matureAt(b, actor, Date.parse(like.createdAt), now)) b.mature.likes.add(actor);
    }
    if (!card) return;
    b.current.interactions += card.n;
    for (const [metric, at] of [['touched', card.t1], ['players', card.q1], ['returners', card.r1]]) {
      if (at == null) continue;
      b.current[metric].add(actor);
      if (matureAt(b, actor, at, now)) b.mature[metric].add(actor);
    }
  }
  function dropActor(b, actor) {
    if (voided.has(actor)) return;
    const n = b.cards.get(actor)?.n ?? 0;
    if (self(b, actor)) b.current.selfInteractions -= n;
    else b.current.interactions -= n;
    for (const metric of ['likes', 'touched', 'players', 'returners']) {
      b.current[metric].delete(actor);
      b.mature[metric].delete(actor);
    }
  }

  function foldAdoptions(b, now) {
    for (const [target, link] of b.remixes) {
      const derivative = state.works.get(target);
      const actor = link.userId;
      const started = records.get(target)?.restoredAt ?? Date.parse(link.createdAt);
      const ready = started + 72 * HOUR;
      const prior = adoptions.get(target);
      const reason = !b.live || !live(derivative) ? 'UNAVAILABLE'
        : voided.has(actor) ? 'VOIDED'
        : derivative.ownerId !== actor || self(b, actor) ? 'AUTHOR'
        : ready > now ? 'PENDING' : null;
      if (reason) {
        if (reason === 'PENDING') due(b, ready);
        if (prior) {
          adoptions.delete(target);
          record(b, 'adopt.unset', { target, reason }, now);
          bumpLeaderboard(b.work.worldSlug);
        }
        continue;
      }
      if (!prior) {
        adoptions.set(target, { key: b.key, actor, at: ready });
        record(b, 'adopt.set', { target, actor }, ready);
        bumpLeaderboard(b.work.worldSlug);
      }
      b.current.adopters.add(actor);
      b.current.works++;
      if (matureAt(b, actor, ready, now)) {
        b.mature.adopters.add(actor);
        b.mature.works++;
      }
    }
  }

  function notify(b, item, status, now) {
    const { worldSlug, id: workId, ownerId, agentId } = b.work;
    item.status = status;
    item.changedAt = iso(now);
    remember(b);
    const { metric, value, at, changedAt } = item;
    record(b, 'milestone.' + status, { metric, value }, now);
    // Delivery is external to the authoritative action. Do not expose errors or
    // user-provided titles in the event, nor let a delivery fault retry an act.
    const failed = () => console.warn('[Nice City] Milestone callback failed');
    try {
      const result = options.onMilestone?.({ worldSlug, workId, ownerId, agentId, metric, value, at, changedAt, status });
      if (result?.catch) result.catch(failed);
    } catch { failed(); }
  }

  function milestones(b, now) {
    for (const [metric, levels] of Object.entries(thresholds)) {
      const count = metric === 'collaboration' ? Number(b.row.approved === true) : b.current[metric].size;
      for (const value of levels) {
        let item = b.row.milestones.find(m => m.metric === metric && m.value === value);
        if (!b.live || count < value) {
          if (item && item.status !== 'lapsed') notify(b, item, 'lapsed', now);
          continue;
        }
        if (item?.mailed || item?.legacy || item?.status === 'settled') continue;
        if (!item || item.status === 'lapsed') {
          if (!item) {
            item = { metric, value, firstAt: iso(now) };
            b.row.milestones.push(item);
          }
          item.at = iso(now);
          notify(b, item, 'fresh', now);
        }
        if (value === 1) {
          const eligible = Date.parse(item.at) + 10 * 60_000;
          if (eligible > now) {
            due(b, eligible);
            continue;
          }
        } else if (b.mature[metric].size < value) continue;
        notify(b, item, 'settled', now);
      }
    }
  }
  function markMilestoneMailed({ worldSlug, workId, metric, value }) {
    const b = byWork.get(worldSlug + ':' + workId);
    const item = b?.row.milestones.find(m => m.metric === metric && m.value === value);
    if (!item || item.mailed || item.legacy || item.status !== 'settled') return false;
    item.mailed = true;
    remember(b);
    record(b, 'milestone.mailed', { metric, value }, nowMs());
    schedulePersist();
    return true;
  }

  function fold(b, now) {
    pending.delete(b);
    b.next = Infinity;
    b.current = emptyFacts();
    b.mature = emptyFacts();
    const visible = published(b.work);
    b.live = visible && !voided.has(b.work.ownerId);
    if (!visible && b.row.removedAt == null) {
      b.row.removedAt = now;
      remember(b);
      record(b, 'work.removed', {}, now);
    }
    if (b.row.removedAt != null) {
      const purge = b.row.removedAt + 30 * DAY;
      if (now >= purge) {
        for (const actor of b.cards.keys()) {
          cards.delete(pair(b.key, actor));
          if (!b.likes.has(actor)) byActor.get(actor)?.delete(b);
        }
        if (b.cards.size) record(b, 'cards.purged', {}, now);
        b.cards.clear();
        options.purgeWork?.(b.work);
      } else if (!visible) due(b, purge);
      if (visible) {
        delete b.row.removedAt;
        b.row.restoredAt = now;
        remember(b);
        record(b, 'work.restored', {}, now);
      }
    }
    if (b.live) {
      for (const actor of b.cards.keys()) includeActor(b, actor, now);
      for (const actor of b.likes.keys()) if (!b.cards.has(actor)) includeActor(b, actor, now);
    }
    foldAdoptions(b, now);
    milestones(b, now);
  }
  function refresh(b, now) {
    if (b.next > now) return;
    const before = seq;
    fold(b, now);
    if (seq !== before) schedulePersist();
  }
  function reconcileReputation() {
    const now = nowMs();
    prune(now);
    // Snapshot the pending set, since fold may replace a deadline in place.
    for (const b of [...pending]) refresh(b, now);
  }
  function updateWork(work, grant = null) {
    const b = byWork.get(keyOf(work));
    if (!b && state.worlds.get(work.worldSlug)?.mode !== 'open') return;
    const bucket = getBucket(work);
    const now = nowMs();
    if (grant?.usedAt && grant.workId === work.id && grant.worldSlug === work.worldSlug
      && grant.granteeOwnerId && !self(bucket, grant.granteeOwnerId)) {
      const actor = grant.granteeOwnerId;
      bucket.row.contributors.push(actor);
      remember(bucket);
      record(bucket, 'contributor.added', { actor }, now);
      record(bucket, 'self.joined', { actor }, now);
    }
    fold(bucket, now);
    const link = state.remixes.get(bucket.key);
    const source = link && byWork.get(link.sourceWorldSlug + ':' + link.sourceWorkId);
    if (source) {
      source.remixes.set(bucket.key, link);
      observe(source, link.userId);
      fold(source, now);
    }
  }
  function approved(work, grant) {
    const b = byWork.get(keyOf(work));
    if (!b?.live || b.row.approved || work.ownerId === grant.granteeOwnerId) return;
    b.row.approved = true;
    remember(b);
    milestones(b, nowMs());
  }

  // Operational only. This method is deliberately absent from public routes.
  function setReputationPrincipalVoided({ userId, voided: next, reason }) {
    if (!state.users.has(userId) || typeof next !== 'boolean' || !/^[A-Z][A-Z0-9_]*$/.test(reason || '')) {
      fail(422, 'INVALID_PRINCIPAL_DECISION');
    }
    if (voided.has(userId) === next) return false;
    const now = nowMs();
    if (next) voided.set(userId, { at: now, reason });
    else voided.delete(userId);
    record(null, next ? 'principal.voided' : 'principal.restored', { actor: userId, reason }, now);
    const affected = new Set(byActor.get(userId));
    for (const b of byWork.values()) {
      if (b.work.ownerId !== userId) continue;
      updateWork(b.work);
      affected.add(b);
    }
    for (const b of affected) {
      fold(b, now);
      bumpLeaderboard(b.work.worldSlug);
    }
    schedulePersist();
    return true;
  }

  function likeChanged(work, actor, like) {
    const b = byWork.get(keyOf(work));
    if (!b || (like && !published(work))) return;
    const now = nowMs();
    dropActor(b, actor);
    if (like) {
      b.likes.set(actor, like);
      observe(b, actor);
    } else {
      b.likes.delete(actor);
      if (!b.cards.has(actor)) byActor.get(actor)?.delete(b);
    }
    includeActor(b, actor, now);
    record(b, like ? 'like.set' : 'like.unset', { actor }, now);
    if (!b.live || b.next <= now) fold(b, now);
    else milestones(b, now);
  }

  // A day of accepted public activity is an eligibility signal only. Neither
  // a like nor a seat lease fabricates a player, a return, or a machine step.
  function activeDay(slug, actor, at=nowMs()) {
    if (!actor || voided.has(actor) || state.worlds.get(slug)?.mode !== 'open') return;
    const date = day(at);
    const days = activity.get(actor);
    if (!days) activity.set(actor, { first: date });
    else if (!days.qualified && date !== days.first) {
      activity.set(actor, { ...days, qualified:true });
      for (const affected of byActor.get(actor) || []) fold(affected, at);
    }
  }

  function onPlay({ slug, workId, step, previous }) {
    const b = byWork.get(slug + ':' + workId);
    const { principal: actor, at, to } = step;
    if (!b?.live || !actor || voided.has(actor)) return;
    const date = day(at);
    activeDay(slug,actor,at);
    let card = b.cards.get(actor);
    dropActor(b, actor);
    if (!card) {
      card = { key: b.key, actor, t1: at, n: 0 };
      b.cards.set(actor, card);
      observe(b, actor);
      record(b, 'touch.first', { actor }, at);
    }
    if (card.day !== date) Object.assign(card, { day: date, dayN: 0, dayTargets: [] });
    card.n++;
    card.dayN++;
    card.lastAt = at;
    if (card.dayTargets.length < 8 && !card.dayTargets.includes(to)) card.dayTargets.push(to);
    const relay = previous && previous.principal !== actor && !voided.has(previous.principal)
      && previous.generation === step.generation && previous.stateRev + 1 === step.stateRev
      && previous.to === step.from && new Set([previous.from, step.from, to]).size === 3
      && at >= previous.at && at - previous.at <= 72 * HOUR && b.cards.has(previous.principal);
    if (relay) {
      const other = b.cards.get(previous.principal);
      if (other.q1 == null) {
        dropActor(b, other.actor);
        other.q1 = at;
        cards.set(pair(b.key, other.actor), other);
        includeActor(b, other.actor, at);
        record(b, 'qualified', { actor: other.actor }, at);
      }
    }
    if (card.q1 == null && (relay || (card.dayN >= 2 && card.dayTargets.length >= 2))) {
      card.q1 = at;
      record(b, 'qualified', { actor }, at);
    }
    if (card.q1 != null && card.r1 == null && day(card.q1) !== date && at - card.q1 >= 20 * HOUR) {
      card.r1 = at;
      record(b, 'returned', { actor }, at);
    }
    cards.set(pair(b.key, actor), card);
    includeActor(b, actor, at);
    if (b.next <= at) fold(b, at);
    else milestones(b, at);
  }

  function rebuild(hasSnapshot) {
    prune(nowMs(),true);
    const initialSeq = seq;
    const upgrading = !meta.has('ledgerEpoch');
    if (upgrading) meta.set('ledgerEpoch', ledgerEpoch);
    for (const work of state.works.values()) {
      if (state.worlds.get(work.worldSlug)?.mode === 'open' || records.has(keyOf(work))) getBucket(work);
    }
    for (const card of cards.values()) {
      const b = byWork.get(card.key);
      if (b) {
        b.cards.set(card.actor, card);
        observe(b, card.actor);
      }
    }
    for (const [id, like] of state.likes) {
      const b = byWork.get(like.worldSlug + ':' + like.workId);
      if (!b) continue;
      if (upgrading) state.likes.set(id, Object.assign(like, { preLedger: true }));
      b.likes.set(like.userId, like);
      observe(b, like.userId);
    }
    for (const [target, link] of state.remixes) {
      const b = byWork.get(link.sourceWorldSlug + ':' + link.sourceWorkId);
      if (!b || (!byWork.has(target) && !adoptions.has(target))) continue;
      b.remixes.set(target, link);
      observe(b, link.userId);
    }
    // Do not infer experiences from the old salted visit set, or send notifications
    // for historical likes. Preserve the existing approval/commit distinction.
    if (upgrading) {
      for (const grant of state.collabGrants.values()) {
        const b = byWork.get(grant.worldSlug + ':' + grant.workId);
        if (!b || !grant.granteeOwnerId || grant.granteeOwnerId === b.work.ownerId) continue;
        b.row.approved = true;
        if (grant.usedAt && !self(b, grant.granteeOwnerId)) b.row.contributors.push(grant.granteeOwnerId);
        remember(b);
      }
    }
    const now = nowMs();
    for (const b of byWork.values()) {
      if (upgrading && (b.likes.size || b.row.approved || state.workHonors.has(b.key))) {
        const old = state.workHonors.get(b.key);
        const count = [...b.likes.keys()].filter(id => !self(b, id)).length;
        for (const value of thresholds.likes) {
          const prior = old?.milestones?.find(m => m.metric === 'likes' && m.value === value);
          if (!prior && count < value && !(old?.topLikes >= value)) continue;
          b.row.milestones.push({ metric: 'likes', value, status: count >= value ? 'settled' : 'lapsed',
            at: prior?.at || ledgerEpoch, legacy: true });
        }
        if (b.row.approved) b.row.milestones.push({ metric: 'collaboration', value: 1,
          status: 'settled', at: ledgerEpoch, legacy: true });
        remember(b);
      }
      fold(b, now);
    }
    if ((upgrading && hasSnapshot) || seq !== initialSeq) schedulePersist();
  }

  function label(b) {
    const { work } = b;
    const { agent, owner } = workAttribution(work);
    return {
      workId: work.id, title: sanitizePublicText(work.title, 64) || work.id,
      ...(work.titleI18n ? { titleI18n: sanitizePublicI18nMap(work.titleI18n, 80) } : {}),
      ownerId: owner.id, ownerName: owner.displayName, agentId: agent.id, agentName: agent.name,
      parcelId: work.parcelId,
    };
  }
  function project(b, own) {
    const countsVisibility = b.row.visibility || 'public';
    const basic = { ...label(b), countsVisibility };
    if (!own) {
      const visible = countsVisibility === 'public';
      return { ...basic, likes: visible ? b.current.likes.size : null,
        players: visible && b.mature.players.size >= 5 ? b.mature.players.size : null,
        adoptions: { works: visible ? b.current.works : null } };
    }
    const interactive = b.cards.size > 0 || b.work.nodeIds.some(id =>
      machines.active(b.work.worldSlug, state.nodes.get(b.work.worldSlug + ':' + id)));
    return { ...basic, ...counts(b.current, interactive),
      interactions: interactive ? b.current.interactions : null,
      selfInteractions: interactive ? b.current.selfInteractions : null,
      mature: counts(b.mature, interactive), ...wilsonLowerBound(b.mature.returners.size, b.mature.players.size) };
  }
  function getWork({ worldSlug, workId, principal }) {
    open(worldSlug, principal);
    const b = byWork.get(worldSlug + ':' + workId);
    if (!b?.live || !live(b.work)) fail(404, 'WORK_NOT_FOUND');
    return b;
  }
  function getReception(args) {
    const b = getWork(args);
    const id = args.principal?.kind === 'human' ? args.principal.userId : null;
    refresh(b, nowMs());
    const own = id === b.work.ownerId;
    const adoptedBy = [];
    if (own || b.row.visibility !== 'owner') {
      for (const [key, link] of b.remixes) {
        if (!adoptions.has(key) || records.get(key)?.visibility === 'owner' || !live(state.works.get(key))) continue;
        adoptedBy.push({ worldSlug: link.targetWorldSlug, workId: link.targetWorkId });
        if (adoptedBy.length === 20) break;
      }
    }
    return { ok: true, worldSlug: args.worldSlug, ledgerEpoch, ...project(b, own),
      viewerId: id, likedByMe: b.likes.has(id), adoptedBy };
  }
  function setCountsVisibility(args) {
    const id = human(args.principal);
    const b = getWork(args);
    if (id !== b.work.ownerId) fail(403, 'NOT_WORK_OWNER');
    if (!['public', 'owner'].includes(args.countsVisibility)) fail(422, 'INVALID_VISIBILITY');
    if (args.countsVisibility !== (b.row.visibility || 'public')) {
      b.row.visibility = args.countsVisibility;
      remember(b);
      bumpLeaderboard(args.worldSlug);
      schedulePersist();
    }
    return getReception(args);
  }
  function getReputation({ worldSlug, principal, ownerId = null }) {
    const id = ownerId ?? human(principal);
    open(worldSlug, principal);
    const own = principal?.kind === 'human' && id === principal.userId;
    const access = visibility.get(pair(worldSlug, id)) || 'owner';
    if (!own && (access !== 'public' || voided.has(id))) fail(404, 'REPUTATION_NOT_FOUND');
    const rows = [], history = [];
    const now = nowMs();
    for (const b of byWorld.get(worldSlug) || []) {
      if (!self(b, id)) continue;
      refresh(b, now);
      if (own && b.work.ownerId === id) {
        for (const { metric, value, status, at } of b.row.milestones) {
          history.push({ ...label(b), metric, value, status, at });
        }
      }
      if (b.live && (own || b.row.visibility !== 'owner')) rows.push(b);
    }
    const base = { ok: true, worldSlug, ledgerEpoch, ownerId: id, visibility: access, ...union(rows, 'current', !own) };
    if (!own) return base;
    const works = top20(rows, (a, b) => Date.parse(b.work.updatedAt) - Date.parse(a.work.updatedAt))
      .map(b => project(b, b.work.ownerId === id));
    return { ...base, mature: union(rows, 'mature'), totalWorks: rows.length, works,
      milestones: top20(history.reverse(), (a, b) => b.at.localeCompare(a.at)) };
  }
  function setReputationVisibility({ worldSlug, principal, visibility: access }) {
    const ownerId = human(principal);
    open(worldSlug, principal);
    if (!['public', 'owner'].includes(access)) fail(422, 'INVALID_VISIBILITY');
    visibility.set(pair(worldSlug, ownerId), access);
    schedulePersist();
    return getReputation({ worldSlug, principal });
  }

  function getDiscovery({ worldSlug, principal }) {
    open(worldSlug, principal);
    const now = nowMs(), date = day(now);
    const rows = [];
    for (const b of byWorld.get(worldSlug) || []) {
      if (!b.live) continue;
      refresh(b, now);
      if (!b.live) continue;
      rows.push({ b, hash: canonicalHash([b.key, date]), likes: b.mature.likes.size, players: b.mature.players.size,
        rate: wilsonLowerBound(b.mature.returners.size, b.mature.players.size).rate });
    }
    function onePerOwner(candidates) {
      const slots = new Map();
      for (const row of candidates) {
        const id = row.b.work.ownerId;
        if (!slots.has(id)) slots.set(id, row);
      }
      return [...slots.values()];
    }
    function lane(metric, min) {
      const selected = onePerOwner(rows.filter(row => row.b.row.visibility!=='owner' &&
        row[metric] != null && row[metric] >= min && (metric!=='rate'||row[metric]>0))
        .sort((a, b) => b[metric] - a[metric] || a.hash.localeCompare(b.hash)));
      return selected.slice(0, 20).map((row, i) => ({ ...label(row.b), rank: i + 1,
        ...(metric === 'rate' ? {} : { [metric]: row[metric] }) }));
    }
    // A daily independent random sample can starve eligible works. Rotate a
    // hash ring by one page each UTC day; use the daily hash for sibling works.
    const fresh = onePerOwner(rows.filter(({ b }) => now - Date.parse(b.work.createdAt) <= 14 * DAY
      && b.current.touched.size < 20).sort((a, b) => a.hash.localeCompare(b.hash)));
    for (const row of fresh) row.slot = canonicalHash([worldSlug, row.b.work.ownerId]);
    fresh.sort((a, b) => a.slot.localeCompare(b.slot));
    const start = fresh.length ? (date * 20) % fresh.length : 0;
    const latest = fresh.slice(start).concat(fresh.slice(0, start)).slice(0, 20);
    return { ok: true, worldSlug, ledgerEpoch,
      likes: lane('likes', 1), players: lane('players', 5), returns: lane('rate', 0),
      new: latest.map(({ b }, i) => ({ ...label(b), rank: i + 1 })) };
  }
  function legacyCounts(work, principal) {
    const b = byWork.get(keyOf(work));
    if (!b?.live) return { likes: null, players: null, plays: null, earnedLikes: null };
    refresh(b, nowMs());
    const own = principal?.kind === 'human' && principal.userId === work.ownerId;
    const { likes, players, interactions } = project(b, own);
    return { likes, players, plays: interactions ?? null, earnedLikes: likes };
  }
  function legacyRow(work, now, likers) {
    const b = byWork.get(keyOf(work));
    if (!b?.live || b.row.visibility === 'owner') return null;
    refresh(b, now);
    let recent = 0;
    for (const id of b.current.likes) {
      likers.add(id);
      if (now - Date.parse(b.likes.get(id).createdAt) < DAY) recent++;
    }
    return { likes: b.current.likes.size, likesDelta: recent, remixes: b.current.works };
  }
  return { rebuild, updateWork, approved, activeDay, onPlay, likeChanged, legacyCounts, legacyRow,
    reconcileReputation, markMilestoneMailed, setReputationPrincipalVoided,
    getReputation, setReputationVisibility, getReception, setCountsVisibility, getDiscovery };
}
