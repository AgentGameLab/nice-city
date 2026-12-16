// GAI v5 §3.2.3 homes. A building declares `meta.housing`; each human account may rent one private room
// per world. The room is an instance of a public plan, not scene geometry: the server keeps only the
// lease, the layout and pinned model snapshots. Layouts are private_strict data. They never enter the
// public render, a work export, the activity feed, vault telemetry or reputation (derivation/adoption).
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACTION_LIMITS } from './gai-machine.mjs';
import { HOME_ACTIONS, HOME_LIMITS as H, HOME_SLOT_TYPES, HOUSING_KINDS, housingPoint, inspectHomePlan,
  inspectHousingNode, inspectModelCost, record } from '../../tools/wishdesk-contract.mjs';

const MINUTE = 60_000, DAY = 86_400_000, LEASE_MS = H.leaseDays * DAY;
const PLAN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'worlds', 'home-plans');
const ARGS = {
  'home.rent': ['nodeId'], 'home.enter': [], 'home.place': ['slotId', 'workId'], 'home.move': ['slotId', 'toSlotId'],
  'home.stow': ['slotId'], 'home.leave': [], 'home.showcase': ['slotIds', 'credit', 'confirm'], 'home.unshowcase': [],
  'home.visit': ['workId', 'from'],
};
// Saving the layout counts as being home; so does entering the room. Nothing else renews.
const RENEWS = new Set(['home.enter', 'home.place', 'home.move', 'home.stow']);
const VISIT_FROM = ['room', 'showcase'];
const only = (obj, fields) => record(obj) && Object.keys(obj).every(k => fields.includes(k));
const id = () => randomBytes(12).toString('hex');
const utcDay = now => new Date(now).toISOString().slice(0, 10);

export function loadHomePlans(dir = PLAN_DIR) {
  const plans = new Map();
  for (const file of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
    const plan = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
    const check = inspectHomePlan(plan);
    if (!check.ok || `${plan.id}.json` !== file) throw new Error(`Invalid home plan ${file}: ${check.field ?? 'id'}`);
    plans.set(plan.id, structuredClone(plan));
  }
  return plans;
}

export function createHousingRuntime({ state, worldChunkNodes, assertWorldAccess, canonicalHash, boundedId, nowMs,
  schedulePersist, UgcError, displayNode, publicName, assetBudget, assetBox, openWorlds = () => [],
  revokedHashes = [], plans = loadHomePlans() }) {
  const planIds = [...plans.keys()];
  const disabled = new Set(revokedHashes);
  const reject = (status, code, details) => { throw new UgcError(status, code, code, details); };
  const invalid = field => reject(422, 'INVALID_HOME_ACTION', field ? { field } : undefined);
  const key = (slug, nodeId) => `${slug}:${nodeId}`;
  const homeKey = (slug, uid) => JSON.stringify([slug, uid]);
  const rates = new Map(), visits = new Set();
  let visitDay = null;

  // In-memory index of homes with a lease per building, rebuilt on first use after snapshot + WAL recovery.
  let tenants = null;
  function index() {
    if (tenants) return tenants;
    tenants = new Map();
    for (const home of state.homes.values()) track(home, true);
    return tenants;
  }
  function track(home, add) {
    if (!home?.lease) return;
    const k = key(home.slug, home.lease.nodeId);
    if (add) {
      if (!tenants.has(k)) tenants.set(k, new Set());
      tenants.get(k).add(home.uid);
    } else {
      tenants.get(k)?.delete(home.uid);
      if (!tenants.get(k)?.size) tenants.delete(k);
    }
  }
  function save(home) {
    index();
    track(state.homes.get(homeKey(home.slug, home.uid)), false);
    state.homes.set(homeKey(home.slug, home.uid), home);
    track(home, true);
    schedulePersist();
  }

  // World switch. Closed (default, every world): only works owned by that world's owner may declare.
  const allowed = (slug, owner) => openWorlds().includes(slug) || owner === state.worlds.get(slug)?.ownerId;
  // Declaration rules shared by the public projection and every read: valid shape, current work, switch.
  function declared(slug, node) {
    const check = node?.meta?.housing != null && inspectHousingNode(node, planIds);
    if (!check?.ok) return null;
    const work = state.works.get(key(slug, node.meta.workId));
    if (!work?.nodeIds.includes(node.id) || !allowed(slug, work.ownerId)) return null;
    return check.housing;
  }
  function building(slug, nodeId) {
    if (!boundedId(nodeId)) return null;
    const node = state.nodes.get(key(slug, nodeId));
    const housing = declared(slug, node);
    if (!housing || !displayNode(slug, node)) return null;
    return { node, housing, plan: plans.get(housing.plan), work: state.works.get(key(slug, node.meta.workId)) };
  }

  // Walkable check for the declared entry and exit: a 0.5 m radius, 1.85 m tall walker must stand
  // clear of every root box or asset collider in nearby chunks, the host included.
  function colliders(slug, point, changes) {
    const seen = new Set(), list = [];
    const cx = Math.floor(point[0] / 64), cz = Math.floor(point[2] / 64);
    const consider = node => {
      if (!node || seen.has(node.id)) return;
      seen.add(node.id);
      if (node.parent != null || node.overrides?.visible === false) return;
      const box = bounds(node);
      if (box) list.push(box);
    };
    for (const [nodeId, node] of changes) { seen.add(nodeId); if (node) { seen.delete(nodeId); consider(node); } }
    const chunks = worldChunkNodes.get(slug);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const node of chunks?.get(`c_${cx + dx}_${cz + dz}`) || []) consider(node);
    }
    return list;
  }
  function bounds(node) {
    const t = node.transform || {}, p = t.p, s = t.s ?? [1, 1, 1], yaw = (t.r?.[1] ?? 0) * Math.PI / 180;
    if (!Array.isArray(p)) return null;
    let min, max;
    if (node.kind === 'box') {
      const size = node.params?.size ?? [1, 1, 1];
      min = [-size[0] / 2, 0, -size[2] / 2]; max = [size[0] / 2, size[1], size[2] / 2];
    } else if (node.kind === 'asset') {
      const box = assetBox(node.params?.asset);
      if (!box) return null;
      ({ min, max } = box);
    } else return null;
    min = min.map((v, i) => v * s[i]); max = max.map((v, i) => v * s[i]);
    if (max[1] - min[1] < 0.7) return null;
    const c = Math.cos(yaw), d = Math.sin(yaw);
    const xs = [], zs = [];
    for (const x of [min[0], max[0]]) for (const z of [min[2], max[2]]) { xs.push(x * c + z * d); zs.push(-x * d + z * c); }
    return { min: [p[0] + Math.min(...xs), p[1] + min[1], p[2] + Math.min(...zs)], max: [p[0] + Math.max(...xs), p[1] + max[1], p[2] + Math.max(...zs)] };
  }
  function blocked(slug, point, changes) {
    return colliders(slug, point, changes).some(b => b.min[1] < point[1] + 1.85 && b.max[1] > point[1] + 0.3 &&
      b.min[0] < point[0] + 0.5 && b.max[0] > point[0] - 0.5 && b.min[2] < point[2] + 0.5 && b.max[2] > point[2] - 0.5);
  }

  // Public write gate: shape, one declaration per work, the world switch and a walkable entry and exit.
  function preflight(world, changes, owner) {
    const { slug } = world;
    for (const [nodeId, next] of changes) {
      if (next?.meta?.housing == null) continue;
      const check = inspectHousingNode(next, planIds);
      if (check.code) reject(422, 'INVALID_HOUSING', { nodeId, field: check.field });
      if (!allowed(slug, owner)) reject(403, 'HOUSING_DECLARATION_DENIED', { nodeId });
      const workId = next.meta.workId;
      const ids = new Set([...(state.works.get(key(slug, workId))?.nodeIds || []), ...changes.keys()]);
      let count = 0;
      for (const other of ids) {
        const node = changes.has(other) ? changes.get(other) : state.nodes.get(key(slug, other));
        if (node?.meta?.workId === workId && node.meta.housing != null) count++;
      }
      if (count > 1) reject(422, 'INVALID_HOUSING', { nodeId, field: 'work' });
      for (const field of ['entry', 'exit']) {
        if (blocked(slug, housingPoint(next, check.housing[field]), changes)) reject(422, 'HOUSING_POINT_BLOCKED', { nodeId, field });
      }
    }
  }
  // Seeded map declarations get the same checks once every index exists.
  function seed(world, nodes) {
    for (const node of nodes) {
      preflight(world, new Map([[node.id, node]]), state.works.get(key(world.slug, node.meta?.workId))?.ownerId ?? null);
    }
  }

  // ---- models ----
  function ref(hash, delta, snapshot) {
    const current = state.homePins.get(hash);
    const refs = (current?.refs ?? 0) + delta;
    if (refs > 0) state.homePins.set(hash, { snapshot: current?.snapshot ?? snapshot, refs });
    else state.homePins.delete(hash);
  }
  // A model is the public projection of one whole work, pinned by content hash and shown inert:
  // no behaviours, seats, slots, machine or drivable vehicle. Attribution stays the original's.
  function modelOf(slug, work) {
    const nodes = (work?.nodeIds ?? []).map(n => state.nodes.get(key(slug, n))).filter(n => n?.meta?.workId === work.id);
    const shown = nodes.map(n => displayNode(slug, n)).filter(Boolean);
    if (!shown.length) return null;
    const ids = new Set(shown.map(n => n.id));
    const head = shown.find(n => n.meta?.attribution)?.meta ?? shown[0].meta ?? {};
    const snapshot = { format: 'nc-model/1', sourceWorld: slug, workId: work.id, subjectRev: work.blueprintRev ?? 1,
      ...(head.titleI18n && { titleI18n: head.titleI18n }), attribution: head.attribution ?? null, cost: null,
      nodes: shown.map(({ id, kind, name, parent, transform, params, overrides }) => ({ id, kind, name,
        parent: ids.has(parent) ? parent : null, transform,
        params: kind === 'vehicle' ? { ...params, drivable: false } : params, overrides })) };
    return { nodes, snapshot };
  }
  // What a resident sees, without the version number and the cost estimate: a commit that only
  // changes a work's policy (allowHomeDisplay, allowRemix) advances the revision, not the model.
  const looks = snapshot => canonicalHash({ ...snapshot, subjectRev: 0, cost: null });
  function pinModel(slug, uid, workId) {
    if (!boundedId(workId)) invalid('workId');
    const work = state.works.get(key(slug, workId));
    if (!work?.ownerId || !work.nodeIds.some(n => state.nodes.get(key(slug, n))?.meta?.workId === workId)) {
      reject(404, 'HOME_MODEL_SOURCE_NOT_FOUND');
    }
    if (work.allowHomeDisplay !== true && work.ownerId !== uid) reject(403, 'HOME_MODEL_DENIED');
    const model = modelOf(slug, work);
    if (!model) reject(404, 'HOME_MODEL_SOURCE_NOT_FOUND');
    const cost = inspectModelCost(model.nodes, assetBudget);
    if (!cost.ok) reject(422, 'HOME_MODEL_TOO_LARGE', { field: cost.field, limit: cost.limit, actual: cost.actual });
    const snapshot = { ...model.snapshot, cost: cost.cost };
    const hash = canonicalHash(snapshot);
    if (disabled.has(hash)) reject(403, 'POLICY_DENIED');
    return { snapshot, hash };
  }
  function source(slug, workId) {
    const work = state.works.get(key(slug, workId));
    const root = work?.nodeIds.map(n => state.nodes.get(key(slug, n))).find(n => n && !n.parent && displayNode(slug, n));
    return root ? { work, root } : null;
  }
  // A newer version is offered only when the model itself changed and the resident could place it now.
  function newer(slug, uid, live, pin, placed) {
    const work = live?.work;
    if (!work || (work.blueprintRev ?? 1) <= placed.subjectRev) return false;
    if (work.allowHomeDisplay !== true && work.ownerId !== uid) return false;
    const current = modelOf(slug, work);
    return !!current && looks(current.snapshot) !== looks(pin.snapshot);
  }
  function renderItem(slug, slotId, placed, full, uid) {
    const pin = state.homePins.get(placed.hash);
    const live = source(slug, placed.workId);
    const base = { slotId, modelId: placed.modelId, workId: placed.workId, subjectRev: placed.subjectRev, hash: placed.hash };
    if (disabled.has(placed.hash) || !pin) {
      return { ...base, status: disabled.has(placed.hash) ? 'disabled' : 'missing', renderable: false,
        notice: disabled.has(placed.hash) ? 'HOME_MODEL_DISABLED' : 'HOME_MODEL_MISSING' };
    }
    const currentRev = live ? live.work.blueprintRev ?? 1 : null;
    return { ...base, status: 'ok', renderable: true, ...(full && { placedAt: placed.placedAt }),
      sourceAvailable: !!live, currentRev, updateAvailable: full ? newer(slug, uid, live, pin, placed) : false,
      attribution: pin.snapshot.attribution, ...(pin.snapshot.titleI18n && { titleI18n: pin.snapshot.titleI18n }),
      snapshot: pin.snapshot };
  }

  // ---- counters (aggregates only; never a resident list) ----
  function bump(slug, workId, field, sub) {
    const world = { moveIns: 0, homecomings: {}, firstPlacements: 0, showcases: 0, visits: { room: 0, showcase: 0 },
      ...structuredClone(state.homeStats.get(slug) ?? {}) };
    const add = target => { if (sub) target[field][sub] = (target[field][sub] ?? 0) + 1; else target[field] = (target[field] ?? 0) + 1; };
    add(world);
    if (field === 'homecomings') {
      for (const day of Object.keys(world.homecomings)) if (Date.parse(day) < Date.parse(sub) - 90 * DAY) delete world.homecomings[day];
    }
    state.homeStats.set(slug, world);
    if (workId) {
      const k = JSON.stringify([slug, workId]);
      const work = { firstPlacements: 0, visits: { room: 0, showcase: 0 }, ...structuredClone(state.homeWorkStats.get(k) ?? {}) };
      add(work);
      state.homeWorkStats.set(k, work);
    }
  }

  // ---- lease lifecycle ----
  function load(slug, uid, now) {
    let home = state.homes.get(homeKey(slug, uid));
    if (home?.lease && home.lease.until <= now) {
      // Expiry withdraws the public showcase. The layout and its models stay as they were.
      home = { ...structuredClone(home), rev: home.rev + 1, lease: null, showcase: null,
        ended: { nodeId: home.lease.nodeId, at: home.lease.until, reason: 'expired' } };
      save(home);
    }
    return home ? structuredClone(home) : null;
  }
  function view(slug, home, now) {
    const plan = home?.lease?.plan ?? home?.plan ?? null;
    return { ok: true, serverTime: now, worldSlug: slug, expected: { homeRev: home?.rev ?? 0 },
      plan, lease: home?.lease ? { ...home.lease } : null, ended: home?.ended ?? null,
      layout: Object.entries(home?.layout ?? {}).map(([slotId, placed]) => renderItem(slug, slotId, placed, true, home.uid)),
      showcase: home?.showcase ? { ...home.showcase, slotIds: [...home.showcase.slotIds] } : null };
  }
  function requireHuman(p) {
    if (!p) reject(401, 'UNAUTHORIZED');
    if (p.kind !== 'human' || !p.userId) reject(403, 'HUMAN_SESSION_REQUIRED');
    return p.userId;
  }
  function openWorld(slug, p, write) {
    if (state.worlds.get(slug)?.mode !== 'open') reject(404, 'PUBLIC_WORLD_NOT_FOUND');
    assertWorldAccess(slug, p, write ? { write: true } : undefined);
  }

  // Own room: only the account's own human session. Reading never renews.
  function readHome(slug, p) {
    const uid = requireHuman(p);
    openWorld(slug, p);
    const now = nowMs();
    return view(slug, load(slug, uid, now), now);
  }

  // Lobby showcase: public, anonymous included. Only works, versions, original credit and location;
  // a resident's display name only when that resident chose to sign the group.
  function readShowcase(slug, p, nodeId) {
    openWorld(slug, p);
    const b = building(slug, nodeId);
    if (!b) reject(404, 'HOUSING_NOT_FOUND');
    const now = nowMs(), groups = [];
    for (const uid of index().get(key(slug, nodeId)) || []) {
      const home = state.homes.get(homeKey(slug, uid));
      if (!home?.lease || home.lease.until <= now || home.lease.nodeId !== nodeId || !home.showcase) continue;
      const entries = [];
      for (const slotId of home.showcase.slotIds) {
        const placed = home.layout[slotId];
        const item = placed && renderItem(slug, slotId, placed, false);
        if (!item?.renderable) continue;
        const live = source(slug, item.workId);
        entries.push({ workId: item.workId, subjectRev: item.subjectRev, hash: item.hash, attribution: item.attribution,
          ...(item.titleI18n && { titleI18n: item.titleI18n }), snapshot: item.snapshot,
          origin: live ? { nodeId: live.root.id, parcelId: live.work.parcelId ?? null, p: live.root.transform?.p ?? null } : null });
      }
      if (entries.length) groups.push({ at: home.showcase.at, credit: home.showcase.credit ? publicName(uid) : null, entries });
    }
    groups.sort((a, b) => b.at - a.at);
    const anchor = b.housing.showcase ?? null;
    return { ok: true, serverTime: now, nodeId, total: groups.length,
      showcase: anchor && { p: housingPoint(b.node, anchor.p), yaw: (b.node.transform?.r?.[1] ?? 0) + (anchor.yaw ?? 0) },
      groups: groups.slice(0, H.showcaseGroups).map(({ credit, entries }) => ({ credit, entries })) };
  }

  // Creator view: aggregates for one's own work. World view: aggregates for the world owner.
  function readStats(slug, p, workId) {
    const uid = requireHuman(p);
    openWorld(slug, p);
    const now = nowMs();
    let placedNow = 0, showcasedNow = 0, leasedNow = 0, showcasesNow = 0;
    for (const home of state.homes.values()) {
      if (home.slug !== slug) continue;
      const live = home.lease && home.lease.until > now;
      if (live) leasedNow++;
      if (live && home.showcase) showcasesNow++;
      for (const [slotId, placed] of Object.entries(home.layout)) {
        if (placed.workId !== workId) continue;
        placedNow++;
        if (live && home.showcase?.slotIds.includes(slotId)) showcasedNow++;
      }
    }
    if (workId != null) {
      if (!boundedId(workId)) invalid('workId');
      const work = state.works.get(key(slug, workId));
      if (!work || work.ownerId !== uid) reject(403, 'HOME_STATS_DENIED');
      const stats = state.homeWorkStats.get(JSON.stringify([slug, workId])) ?? {};
      return { ok: true, serverTime: now, workId, firstPlacements: stats.firstPlacements ?? 0, placedNow, showcasedNow,
        visits: { room: stats.visits?.room ?? 0, showcase: stats.visits?.showcase ?? 0 } };
    }
    if (state.worlds.get(slug)?.ownerId !== uid) reject(403, 'HOME_STATS_DENIED');
    const stats = state.homeStats.get(slug) ?? {};
    return { ok: true, serverTime: now, moveIns: stats.moveIns ?? 0, homecomings: { ...(stats.homecomings ?? {}) },
      firstPlacements: stats.firstPlacements ?? 0, showcases: stats.showcases ?? 0,
      visits: { room: stats.visits?.room ?? 0, showcase: stats.visits?.showcase ?? 0 }, leasedNow, showcasesNow };
  }

  function charge(uid, now) {
    const history = (rates.get(uid) || []).filter(t => t > now - MINUTE);
    if (history.length >= H.actionsPerMinute) {
      reject(429, 'HOME_RATE_LIMIT', { retryAfterMs: Math.max(1, history[0] + MINUTE - now) });
    }
    return () => rates.set(uid, [...history, now]);
  }
  function remember(receiptKey, receipt, now) {
    for (const [k, entry] of state.homeReceipts) {
      if (entry.expires > now && state.homeReceipts.size < ACTION_LIMITS.receipts) break;
      state.homeReceipts.delete(k);
    }
    state.homeReceipts.set(receiptKey, receipt);
  }

  function act(slug, p, data, header, bytes) {
    if (bytes > ACTION_LIMITS.actionBytes) reject(413, 'PAYLOAD_TOO_LARGE', { limit: ACTION_LIMITS.actionBytes });
    openWorld(slug, p, true);
    const uid = requireHuman(p);
    if (!only(data, ['kind', 'args', 'expected', 'requestId']) || !HOME_ACTIONS.includes(data.kind) ||
        !only(data.args ?? {}, ARGS[data.kind]) || !boundedId(data.requestId) || data.requestId !== header) invalid();
    if (!record(data.expected) || !only(data.expected, ['homeRev']) || !Number.isSafeInteger(data.expected.homeRev)) invalid('expected');
    const { kind, requestId } = data, args = data.args ?? {}, now = nowMs();
    const receiptKey = JSON.stringify([slug, uid, requestId]), hash = canonicalHash(data);
    const prev = state.homeReceipts.get(receiptKey);
    if (prev && prev.expires > now) {
      if (prev.hash !== hash) reject(409, 'IDEMPOTENCY_CONFLICT');
      return structuredClone(prev.response);
    }
    const commit = charge(uid, now);
    let home = load(slug, uid, now);
    if (data.expected.homeRev !== (home?.rev ?? 0)) reject(409, 'HOME_STALE', { homeRev: home?.rev ?? 0 });
    const plan = home?.lease && plans.get(home.lease.plan);
    const leased = () => { if (!home?.lease) reject(403, 'HOME_LEASE_REQUIRED'); };
    const slot = slotId => {
      if (typeof slotId !== 'string' || !plan.slots.some(s => s.id === slotId)) reject(422, 'INVALID_HOME_SLOT', { slotId });
      return slotId;
    };
    const occupied = slotId => { if (!home.layout[slot(slotId)]) reject(409, 'HOME_SLOT_EMPTY', { slotId }); return home.layout[slotId]; };
    let extra = {};
    if (kind === 'home.visit') {
      if (!VISIT_FROM.includes(args.from)) invalid('from');
      if (!boundedId(args.workId)) invalid('workId');
      const live = source(slug, args.workId);
      if (!live) reject(404, 'HOME_MODEL_SOURCE_NOT_FOUND');
      // One count per account, work, origin and UTC day. The dedupe set is memory only.
      const day = utcDay(now);
      if (visitDay !== day) { visits.clear(); visitDay = day; }
      const seen = JSON.stringify([slug, uid, args.workId, args.from]);
      const counted = !visits.has(seen);
      if (counted && visits.size < 100_000) { visits.add(seen); bump(slug, args.workId, 'visits', args.from); }
      extra = { counted, origin: { nodeId: live.root.id, parcelId: live.work.parcelId ?? null, p: live.root.transform?.p ?? null } };
    } else if (kind === 'home.rent') {
      const b = building(slug, args.nodeId);
      if (!b) reject(404, 'HOUSING_NOT_FOUND');
      if (home?.lease) reject(409, home.lease.nodeId === args.nodeId ? 'HOME_ALREADY_RENTED' : 'HOME_LIMIT', { limit: H.homesPerWorld });
      home ??= { slug, uid, rev: 0, lease: null, ended: null, plan: null, layout: {}, showcase: null, lastHomeDay: null, works: [], everLeased: false };
      if (!home.everLeased) bump(slug, null, 'moveIns');
      // Re-renting restores the kept layout as it was.
      home.lease = { nodeId: b.node.id, workId: b.work.id, plan: b.housing.plan, since: now, until: now + LEASE_MS };
      home.plan = b.housing.plan; home.ended = null; home.everLeased = true;
    } else {
      if (kind !== 'home.unshowcase') leased();
      if (kind === 'home.enter') {
        if (!building(slug, home.lease.nodeId)) reject(404, 'HOUSING_NOT_FOUND');
        const day = utcDay(now);
        if (home.lastHomeDay !== day) { home.lastHomeDay = day; bump(slug, null, 'homecomings', day); }
      } else if (kind === 'home.place') {
        const slotId = slot(args.slotId), old = home.layout[slotId];
        const { snapshot, hash } = pinModel(slug, uid, args.workId);
        if (old?.hash !== hash) {
          ref(hash, 1, snapshot);
          if (old) ref(old.hash, -1);
          home.layout[slotId] = { modelId: 'model_' + id(), workId: args.workId, subjectRev: snapshot.subjectRev, hash, placedAt: now };
          if (!home.works.includes(args.workId)) {
            bump(slug, args.workId, 'firstPlacements');
            if (home.works.length < H.trackedWorks) home.works.push(args.workId);
          }
        }
      } else if (kind === 'home.move') {
        const from = occupied(args.slotId), to = slot(args.toSlotId);
        if (to === args.slotId) invalid('toSlotId');
        const target = home.layout[to];
        home.layout[to] = from;
        if (target) home.layout[args.slotId] = target; else delete home.layout[args.slotId];
        if (home.showcase) home.showcase.slotIds = home.showcase.slotIds.map(s => s === to ? args.slotId : s === args.slotId ? to : s)
          .filter(s => home.layout[s]);
      } else if (kind === 'home.stow') {
        const placed = occupied(args.slotId);
        ref(placed.hash, -1);
        delete home.layout[args.slotId];
        if (home.showcase) {
          home.showcase.slotIds = home.showcase.slotIds.filter(s => s !== args.slotId);
          if (!home.showcase.slotIds.length) home.showcase = null;
        }
      } else if (kind === 'home.leave') {
        home.ended = { nodeId: home.lease.nodeId, at: now, reason: 'left' };
        home.lease = null; home.showcase = null;
      } else if (kind === 'home.showcase') {
        // Publishing is an explicit, per-call confirmation. Unsigned unless the resident opts in.
        if (args.confirm !== true) reject(422, 'HOME_SHOWCASE_CONFIRM_REQUIRED');
        if (args.credit !== undefined && typeof args.credit !== 'boolean') invalid('credit');
        const ids = args.slotIds;
        if (!Array.isArray(ids) || !ids.length || ids.length > H.showcaseItems || new Set(ids).size !== ids.length) invalid('slotIds');
        for (const slotId of ids) {
          if (!renderItem(slug, slotId, occupied(slotId), false).renderable) reject(422, 'HOME_MODEL_DISABLED', { slotId });
        }
        home.showcase = { slotIds: [...ids], credit: args.credit === true, at: now };
        bump(slug, null, 'showcases');
      } else if (kind === 'home.unshowcase') {
        if (!home?.showcase) reject(409, 'HOME_SHOWCASE_EMPTY');
        home.showcase = null;
      }
      if (RENEWS.has(kind)) home.lease.until = now + LEASE_MS;
    }
    if (kind !== 'home.visit') { home.rev += 1; save(home); }
    const response = { ...view(slug, home, now), actionId: 'a_' + id(), kind, ...extra };
    commit();
    remember(receiptKey, { hash, response, expires: now + ACTION_LIMITS.receiptTtlMs }, now);
    schedulePersist();
    return structuredClone(response);
  }

  function capabilities() {
    return {
      version: 1, declare: 'meta.housing', kinds: HOUSING_KINDS, slotTypes: HOME_SLOT_TYPES,
      plans: [...plans.values()].map(plan => structuredClone(plan)), limits: H, actions: HOME_ACTIONS,
      act: 'worlds/{slug}/act', read: { home: 'worlds/{slug}/home', showcase: 'worlds/{slug}/showcase?nodeId={nodeId}',
        stats: 'worlds/{slug}/home/stats?workId={workId}' },
      permission: { field: 'allowHomeDisplay', default: false, setBy: 'work owner (human or own Agent commit)' },
      renew: [...RENEWS], declarers: { default: 'worldOwner', anyone: [...openWorlds()].sort() }, sessions: 'human', dataTier: 'private_strict',
      model: { format: 'nc-model/1', collision: false, interactive: false },
    };
  }

  return { preflight, seed, declared, readHome, readShowcase, readStats, act, capabilities };
}
