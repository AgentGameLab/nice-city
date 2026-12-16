import { randomBytes } from 'node:crypto';

// Ephemeral human presence for open worlds. Nothing here is written to the
// store snapshot, WAL, history, telemetry or the public pulse: a restart drops
// every entry. Positions are self-reported and only ever displayed.
export const NEARBY_LIMITS = Object.freeze({
  bodyBytes: 512, radiusM: 24, peers: 8, perWorld: 64, total: 1024,
  intervalMs: 200, updatesPerSecond: 8, joinsPerMinute: 6,
  idleMs: 3000, maxAgeMs: 600_000, actTtlMs: 8000, revisionGraceMs: 20_000,
  coordM: 8192, minY: -512, maxY: 4096,
});

// Snapshot of the public wardrobe in src/play/human-avatar.js
// (HUMAN_PALETTES / HUMAN_STYLES / HUMAN_HEADWEAR ids). nearby.test.mjs pins equality.
export const NEARBY_APPEARANCE = Object.freeze({
  paletteId: Object.freeze(['sunset-coral', 'miami-mint', 'amber-street', 'cobalt-volt', 'terracotta-sage', 'violet-cream']),
  style: Object.freeze(['bomber_street', 'hoodie_chill', 'techwear_neon', 'coastal_resort']),
  headwear: Object.freeze(['cap', 'headphones', 'beanie', 'cyber_visor', 'sunglasses', 'bucket_hat', 'none']),
});

// Optional wire features. A client opts in with join/pose `features`; a peer
// driving a vehicle is only ever listed to a viewer that declared 'vehicle'.
export const NEARBY_FEATURES = Object.freeze(['vehicle']);

export function nearbyCapabilities() {
  return { path: 'worlds/{slug}/nearby', principal: 'human', ops: ['join', 'pose', 'leave'],
    actionHeader: 'x-nc-nearby', appearance: NEARBY_APPEARANCE, features: NEARBY_FEATURES, limits: NEARBY_LIMITS };
}

const L = NEARBY_LIMITS;
const KEY = /^[a-f0-9]{32}$/;
const record = o => !!o && typeof o === 'object' && !Array.isArray(o);
const only = (o, keys) => record(o) && Object.keys(o).every(k => keys.includes(k));
const num = v => typeof v === 'number' && Number.isFinite(v);
const round = (v, scale) => Math.round(v * scale) / scale || 0;

export function createNearbyRuntime({ state, seatAnchor, vehicleAnchor = () => false, boundedId, nowMs, UgcError }) {
  const reject = (status, code, details) => { throw new UgcError(status, code, code, details); };
  const invalid = field => reject(422, 'INVALID_NEARBY', { field });
  const entries = new Map();      // private key -> entry
  const worlds = new Map();       // slug -> Set<entry>
  const people = new Map();       // [slug, userId] -> entry (one window per account and world)
  const superseded = new Map();   // private key -> until
  const joins = new Map();        // userId -> {start, count}
  const revisions = new Map();    // slug -> {rev, since}
  const sources = new Map();      // [slug, nodeId] -> {key, stateRev, until}
  let nextSweep = 0;

  function drop(entry) {
    if (entries.get(entry.key) !== entry) return;
    entries.delete(entry.key);
    worlds.get(entry.slug)?.delete(entry);
    if (!worlds.get(entry.slug)?.size) worlds.delete(entry.slug);
    const person = JSON.stringify([entry.slug, entry.userId]);
    if (people.get(person) === entry) people.delete(person);
  }

  // The session is read again on every request and projection, so a logout
  // or expiry removes the avatar from everyone's next reply.
  function live(entry, now) {
    const session = state.humanSessions.get(entry.tokenHash);
    return entries.get(entry.key) === entry && entry.seenAt + L.idleMs > now && entry.joinedAt + L.maxAgeMs > now
      && !!session && session.userId === entry.userId && now < session.expiresAt;
  }

  function sweep(now) {
    if (now < nextSweep) return;
    nextSweep = now + 1000;
    for (const entry of [...entries.values()]) if (!live(entry, now)) drop(entry);
    for (const [key, until] of superseded) if (until <= now) superseded.delete(key);
    for (const [uid, w] of joins) if (w.start + 60_000 <= now) joins.delete(uid);
    for (const [key, s] of sources) if (s.until <= now) sources.delete(key);
  }

  // The client draws the revision it loaded. A new publish leaves a short
  // grace for clients still fetching it; a future revision is forged.
  function acceptedRevision(world, now) {
    let seen = revisions.get(world.slug);
    if (seen?.rev !== world.publishedRev) revisions.set(world.slug, seen = { rev: world.publishedRev, since: now });
    return rev => rev === world.publishedRev || (rev >= 1 && rev < world.publishedRev && now - seen.since <= L.revisionGraceMs);
  }

  function pose(raw) {
    if (!only(raw, ['x', 'y', 'z', 'yaw', 'paletteId', 'style', 'headwear', 'seat', 'vehicle'])) invalid('pose');
    for (const k of ['x', 'y', 'z', 'yaw']) if (!num(raw[k])) invalid(k);
    if (Math.abs(raw.x) > L.coordM || Math.abs(raw.z) > L.coordM) invalid('x');
    if (raw.y < L.minY || raw.y > L.maxY) invalid('y');
    if (Math.abs(raw.yaw) > 2 * Math.PI + 1e-6) invalid('yaw');
    for (const k of ['paletteId', 'style', 'headwear']) if (!NEARBY_APPEARANCE[k].includes(raw[k])) invalid(k);
    let seat = null;
    if (raw.seat != null) {
      if (!only(raw.seat, ['nodeId', 'gripId']) || !boundedId(raw.seat.nodeId) || !boundedId(raw.seat.gripId)) invalid('seat');
      seat = { nodeId: raw.seat.nodeId, gripId: raw.seat.gripId };
    }
    // Driving: x/y/z/yaw are the vehicle root. Only the node id crosses the
    // wire; the look of the car always comes from the published node.
    let vehicle = null;
    if (raw.vehicle != null) {
      if (seat || !only(raw.vehicle, ['nodeId']) || !boundedId(raw.vehicle.nodeId)) invalid('vehicle');
      vehicle = { nodeId: raw.vehicle.nodeId };
    }
    const yaw = Math.atan2(Math.sin(raw.yaw), Math.cos(raw.yaw));
    return { x: round(raw.x, 100), y: round(raw.y, 100), z: round(raw.z, 100), yaw: round(yaw, 1000),
      paletteId: raw.paletteId, style: raw.style, headwear: raw.headwear, seat, vehicle };
  }

  function features(raw) {
    if (raw === undefined) return null;
    if (!Array.isArray(raw) || raw.length > 8 || !raw.every(f => typeof f === 'string' && f.length <= 32)) invalid('features');
    return new Set(raw.filter(f => NEARBY_FEATURES.includes(f)));
  }

  // A published, visible, drivable vehicle of this world at the current
  // revision. Re-read on every projection, so a removed or hidden car
  // takes its driver out of everyone's next reply.
  function ride(slug, rev, pose, now) {
    const v = pose.vehicle;
    if (!v) return null;
    const world = state.worlds.get(slug);
    if (world?.mode !== 'open' || rev !== world.publishedRev) return null;
    return vehicleAnchor(slug, v.nodeId, now) ? { nodeId: v.nodeId } : null;
  }

  // Only a valid, unexpired human seat of this account on a current grip.
  function anchor(slug, userId, seat, now) {
    return seat ? seatAnchor(slug, userId, seat.nodeId, seat.gripId, now) : null;
  }

  // An act belongs to the scene revision that accepted it. A republish can
  // reuse a node id for a new machine whose versions start over, so an older
  // act is never projected into another revision, whatever its stateRev.
  function projectAct(entry, rev, now) {
    const act = entry.act;
    if (!act || act.until <= now || act.rev !== rev) return null;
    const source = sources.get(JSON.stringify([entry.slug, act.nodeId]));
    if (source?.key !== entry.key || source.stateRev !== act.stateRev) return null;
    return { nodeId: act.nodeId, event: act.event, stateRev: act.stateRev, ageMs: now - act.at };
  }

  function peers(self, accepted, now) {
    const near = [];
    for (const other of worlds.get(self.slug) || []) {
      if (other === self || other.userId === self.userId || other.rev !== self.rev || !live(other, now) || !accepted(other.rev)) continue;
      // An older client would draw a driver as a person sliding along the road.
      if (other.pose.vehicle && !self.features.has('vehicle')) continue;
      const d = Math.hypot(other.pose.x - self.pose.x, other.pose.y - self.pose.y, other.pose.z - self.pose.z);
      if (d <= L.radiusM) near.push([d, other]);
    }
    near.sort((a, b) => a[0] - b[0] || (a[1].avatar < b[1].avatar ? -1 : 1));
    const out = [];
    for (const [, other] of near) {
      if (out.length >= L.peers) break;
      const { x, y, z, yaw, paletteId, style, headwear } = other.pose;
      const peer = { avatar: other.avatar, x, y, z, yaw, paletteId, style, headwear,
        seat: anchor(other.slug, other.userId, other.pose.seat, now),
        act: projectAct(other, self.rev, now), ageMs: now - other.seenAt };
      if (other.pose.vehicle) {
        // Never invent a driver: no valid car, no peer.
        const vehicle = ride(other.slug, other.rev, other.pose, now);
        if (!vehicle) continue;
        peer.vehicle = vehicle;
      }
      out.push(peer);
    }
    return out;
  }

  function meter(entry, now) {
    if (now - entry.window.start >= 1000) entry.window = { start: now, count: 0 };
    if (entry.window.count >= L.updatesPerSecond) {
      reject(429, 'NEARBY_RATE_LIMIT', { retryAfterMs: entry.window.start + 1000 - now });
    }
    entry.window.count++;
  }

  function update(slug, principal, tokenHash, data, bytes) {
    if (principal?.kind !== 'human' || !principal.userId) reject(403, 'HUMAN_SESSION_REQUIRED');
    if (bytes > L.bodyBytes) reject(413, 'PAYLOAD_TOO_LARGE', { limit: L.bodyBytes });
    const world = state.worlds.get(slug);
    if (world?.mode !== 'open') reject(404, 'PUBLIC_WORLD_NOT_FOUND');
    const session = tokenHash && state.humanSessions.get(tokenHash);
    if (!session || session.userId !== principal.userId) reject(401, 'UNAUTHORIZED');
    const now = nowMs();
    sweep(now);
    const op = data?.op;
    if (op === 'leave') {
      if (!only(data, ['op', 'key']) || typeof data.key !== 'string' || !KEY.test(data.key)) invalid('key');
      const entry = entries.get(data.key);
      if (entry && entry.slug === slug && entry.userId === principal.userId && entry.tokenHash === tokenHash) drop(entry);
      return { ok: true };
    }
    const accepted = acceptedRevision(world, now);
    if (op === 'join') {
      if (!only(data, ['op', 'rev', 'pose', 'features'])) invalid('body');
      if (!Number.isSafeInteger(data.rev) || data.rev < 1 || data.rev > world.publishedRev) invalid('rev');
      if (!accepted(data.rev)) reject(409, 'NEARBY_REVISION_STALE', { rev: world.publishedRev });
      const wants = features(data.features) ?? new Set();
      const next = pose(data.pose);
      const seat = anchor(slug, principal.userId, next.seat, now);
      if (next.seat && !seat) reject(409, 'NEARBY_SEAT_STALE');
      if (next.vehicle && !ride(slug, data.rev, next, now)) reject(409, 'NEARBY_VEHICLE_STALE');
      const w = joins.get(principal.userId);
      if (w && w.start + 60_000 > now && w.count >= L.joinsPerMinute) {
        reject(429, 'NEARBY_RATE_LIMIT', { retryAfterMs: w.start + 60_000 - now });
      }
      const person = JSON.stringify([slug, principal.userId]);
      const previous = people.get(person);
      const crowd = (worlds.get(slug)?.size ?? 0) - (previous ? 1 : 0);
      if (crowd >= L.perWorld || entries.size - (previous ? 1 : 0) >= L.total) {
        reject(429, 'NEARBY_FULL', { retryAfterMs: 5000 });
      }
      if (w && w.start + 60_000 > now) w.count++;
      else joins.set(principal.userId, { start: now, count: 1 });
      if (previous) {
        drop(previous);
        superseded.set(previous.key, now + 60_000);
        while (superseded.size > L.total) superseded.delete(superseded.keys().next().value);
      }
      const entry = { key: randomBytes(16).toString('hex'), avatar: 'p_' + randomBytes(8).toString('hex'),
        slug, userId: principal.userId, tokenHash, rev: data.rev, seq: 0, pose: next, features: wants,
        joinedAt: now, seenAt: now, act: null, window: { start: now, count: 1 } };
      entries.set(entry.key, entry);
      if (!worlds.has(slug)) worlds.set(slug, new Set());
      worlds.get(slug).add(entry);
      people.set(person, entry);
      return { ok: true, key: entry.key, avatar: entry.avatar, serverTime: now, intervalMs: L.intervalMs,
        idleMs: L.idleMs, radiusM: L.radiusM, features: [...NEARBY_FEATURES], seat,
        ...(next.vehicle && { vehicle: next.vehicle }), peers: peers(entry, accepted, now) };
    }
    if (op !== 'pose' || !only(data, ['op', 'key', 'seq', 'rev', 'pose', 'features'])) invalid('op');
    if (typeof data.key !== 'string' || !KEY.test(data.key)) invalid('key');
    if (!Number.isSafeInteger(data.seq) || data.seq < 1) invalid('seq');
    if (!Number.isSafeInteger(data.rev) || data.rev < 1 || data.rev > world.publishedRev) invalid('rev');
    const entry = entries.get(data.key);
    // Another account, session or world gets the same answer as an unknown key.
    if (!entry || entry.slug !== slug || entry.userId !== principal.userId || entry.tokenHash !== tokenHash || !live(entry, now)) {
      if (entry && entry.slug === slug && entry.userId === principal.userId && entry.tokenHash === tokenHash) drop(entry);
      if (superseded.has(data.key) && !entry) reject(409, 'NEARBY_SUPERSEDED');
      reject(409, 'NEARBY_EXPIRED');
    }
    meter(entry, now);
    if (data.seq <= entry.seq) reject(409, 'NEARBY_OUT_OF_ORDER', { seq: entry.seq });
    if (!accepted(data.rev)) {
      drop(entry);
      reject(409, 'NEARBY_REVISION_STALE', { rev: world.publishedRev });
    }
    const wants = features(data.features);
    const next = pose(data.pose);
    const seat = anchor(slug, principal.userId, next.seat, now);
    if (next.seat && !seat) reject(409, 'NEARBY_SEAT_STALE');
    if (next.vehicle && !ride(slug, data.rev, next, now)) {
      // A driver without a valid car is not listed, not left standing at the last spot.
      drop(entry);
      reject(409, 'NEARBY_VEHICLE_STALE');
    }
    Object.assign(entry, { seq: data.seq, rev: data.rev, pose: next, seenAt: now });
    if (wants) entry.features = wants;
    return { ok: true, seq: entry.seq, serverTime: now, seat, ...(next.vehicle && { vehicle: next.vehicle }),
      peers: peers(entry, accepted, now) };
  }

  // Called once per freshly accepted world.interact (never for replays).
  // Only a header bound to the acting human's own window and session
  // attributes the step; any other step on the node overwrites the source.
  function notePlay(slug, { nodeId, stateRev }, principal, event, key, tokenHash) {
    const now = nowMs();
    const node = JSON.stringify([slug, nodeId]);
    const entry = typeof key === 'string' && KEY.test(key) ? entries.get(key) : null;
    if (principal?.kind !== 'human' || !entry || entry.slug !== slug || entry.userId !== principal.userId
        || entry.tokenHash !== tokenHash || !live(entry, now)) {
      sources.delete(node);
      return;
    }
    entry.act = { nodeId, event, stateRev, rev: state.worlds.get(slug)?.publishedRev, at: now, until: now + L.actTtlMs };
    sources.set(node, { key: entry.key, stateRev, until: entry.act.until });
    while (sources.size > L.total) sources.delete(sources.keys().next().value);
  }

  function dropSession(tokenHash) {
    for (const entry of [...entries.values()]) if (entry.tokenHash === tokenHash) drop(entry);
  }

  return { update, notePlay, dropSession, size: () => entries.size };
}
