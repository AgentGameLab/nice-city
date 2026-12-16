import { safeFetchJson } from './request.js';

// Nearby human presence: data sync only, no rendering. Nothing is requested
// before start(). Every reply belongs to one epoch (account, world, revision,
// visibility); a reply from an older epoch is dropped. At most one request is
// in flight, so a slow network skips frames instead of queueing them.
const base = '/api/v4/gai/v5/worlds/';
export const NEARBY_STALE_MS = 2000;
const REQUEST_TIMEOUT_MS = 2500;
const DEFAULT_INTERVAL_MS = 200;
const MAX_PEERS = 16;
// The server answers these with the same result every time: stay quiet until start() again.
const HALT = new Set([403, 404, 405, 413, 415, 422]);

const finite = v => typeof v === 'number' && Number.isFinite(v);
const text = (v, max = 96) => typeof v === 'string' && v.length > 0 && v.length <= max;

function readSample(s) {
  if (!s || typeof s !== 'object') return null;
  const {x, y, z, yaw, paletteId, style, headwear, seat, vehicle} = s;
  if (![x, y, z, yaw].every(finite) || ![paletteId, style, headwear].every(v => text(v, 32))) return null;
  if (seat && vehicle) return null;
  const pose = {x, y, z, yaw, paletteId, style, headwear};
  if (seat) {
    if (!text(seat.nodeId) || !text(seat.gripId)) return null;
    pose.seat = {nodeId: seat.nodeId, gripId: seat.gripId};
  }
  // Driving: x/y/z/yaw are the vehicle root, and only the scene node id is sent.
  if (vehicle) {
    if (!text(vehicle.nodeId)) return null;
    pose.vehicle = {nodeId: vehicle.nodeId};
  }
  return pose;
}

function readPeer(p) {
  if (!p || typeof p !== 'object' || !/^p_[a-f0-9]{16}$/.test(p.avatar)) return null;
  const {x, y, z, yaw, paletteId, style, headwear, seat, act, vehicle} = p;
  if (![x, y, z, yaw].every(finite) || ![paletteId, style, headwear].every(v => text(v, 32))) return null;
  // A driver whose car cannot be read is not shown, never as a person walking on air.
  if (vehicle != null && (seat || !text(vehicle.nodeId))) return null;
  const peer = {avatar: p.avatar, x, y, z, yaw, paletteId, style, headwear, seat: null, act: null,
    vehicle: vehicle ? {nodeId: vehicle.nodeId} : null};
  if (seat && text(seat.nodeId) && text(seat.gripId) && text(seat.pose, 16) && text(seat.generation, 64)) {
    peer.seat = {nodeId: seat.nodeId, gripId: seat.gripId, pose: seat.pose, generation: seat.generation};
  }
  if (act && text(act.nodeId) && text(act.event, 32) && Number.isSafeInteger(act.stateRev) && finite(act.ageMs)) {
    peer.act = {nodeId: act.nodeId, event: act.event, stateRev: act.stateRev, ageMs: act.ageMs};
  }
  return peer;
}

// vehicles: this client draws drivers (peer.vehicle) and may send its own car.
// The server confirms the feature in the join reply. An older server rejects
// the unknown field once with 422; then nothing about vehicles is sent again
// and driving simply pauses presence, as before.
export function createNearbyPlayers({slug, revision, viewer, sample, onPeers, onError = () => {}, onConnected = () => {},
  vehicles = false,
  request = safeFetchJson, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
  doc = globalThis.document}) {
  const url = base + encodeURIComponent(slug) + '/nearby';
  let running = false, disposed = false, timer = null, epoch = 0, inflight = false;
  let session = null;          // {key, avatar, seq, viewerId, rev}
  let peers = [], peersAt = 0, shown = false;
  let interval = DEFAULT_INTERVAL_MS, backoffUntil = 0;
  let halted = false, yielded = false, blockedViewer = null, lastViewer;
  let serverVehicles = vehicles ? undefined : false;   // undefined until a reply says

  const viewerId = () => {
    const user = viewer?.();
    const id = user?.id ?? user?.userId;
    return typeof id === 'string' && id ? id : null;
  };
  function emit(list) {
    if (!list.length && !shown) return;
    shown = list.length > 0;
    onPeers(list.map(p => ({...p, seat: p.seat && {...p.seat}, act: p.act && {...p.act},
      vehicle: p.vehicle && {...p.vehicle}})));
  }
  function clearPeers() {
    peers = [];
    peersAt = 0;
    emit([]);
  }
  function post(body) {
    const offline = () => ({ok: false, status: 0, offline: true, errorCode: 'NETWORK_ERROR'});
    try {
      return Promise.resolve(request(url, {method: 'POST', body: JSON.stringify(body)}, REQUEST_TIMEOUT_MS)).catch(offline);
    } catch {
      return Promise.resolve(offline());
    }
  }
  // Best effort: the server also drops the entry after its idle window.
  function leave() {
    const old = session;
    session = null;
    epoch++;
    if (old?.key) post({op: 'leave', key: old.key});
  }
  function reset() {
    leave();
    clearPeers();
  }
  function schedule(delay) {
    if (timer !== null) clearTimer(timer);
    timer = running ? setTimer(tick, Math.max(0, delay)) : null;
  }

  async function tick() {
    timer = null;
    if (!running) return;
    schedule(interval);
    const t = now();
    if (peers.length && t - peersAt > NEARBY_STALE_MS) clearPeers();
    if (doc?.hidden) { if (session) reset(); else clearPeers(); return; }
    const id = viewerId();
    const rev = revision?.();
    if (id !== lastViewer) { lastViewer = id; blockedViewer = null; reset(); }
    if (!id || !Number.isSafeInteger(rev) || rev < 1) { if (session) reset(); else clearPeers(); return; }
    if (session && session.viewerId !== id) reset();
    if (halted || yielded || blockedViewer === id || inflight || t < backoffUntil) return;
    const pose = readSample(sample?.());
    if (!pose || (pose.vehicle && serverVehicles === false)) { if (session) reset(); else clearPeers(); return; }
    const mine = epoch;
    const join = !session;
    const probing = join && serverVehicles === undefined;
    const body = join ? {op: 'join', rev, pose, ...(serverVehicles !== false && {features: ['vehicle']})}
      : {op: 'pose', key: session.key, seq: ++session.seq, rev, pose};
    inflight = true;
    const result = await post(body);
    inflight = false;
    const data = result?.data;
    if (mine !== epoch || !running || id !== viewerId() || rev !== revision() || doc?.hidden) {
      // A hidden window may not have had its key yet when stop() ran.
      if (join && result?.ok && data?.ok && /^[a-f0-9]{32}$/.test(data.key)) post({op:'leave', key:data.key});
      if (mine === epoch) reset();
      return;
    }
    if (result?.ok && data?.ok) {
      if (join) {
        if (!/^[a-f0-9]{32}$/.test(data.key)) { halted = true; clearPeers(); return; }
        session = {key: data.key, avatar: data.avatar, seq: 0, viewerId: id, rev};
        if (Number.isSafeInteger(data.intervalMs)) interval = Math.min(2000, Math.max(100, data.intervalMs));
        if (serverVehicles === undefined) serverVehicles = Array.isArray(data.features) && data.features.includes('vehicle');
      }
      session.rev = rev;
      const list = Array.isArray(data.peers) ? data.peers.slice(0, MAX_PEERS).map(readPeer)
        .filter(p => p && p.avatar !== session.avatar) : [];
      peers = list;
      peersAt = now();
      onConnected(list);
      emit(list);
      return;
    }
    const status = result?.status ?? 0, code = result?.errorCode || data?.error?.code || '';
    try { onError({status, code}); } catch {}
    if (status === 0 || status >= 500) {
      if (status === 0) clearPeers();
      return;
    }
    if (status === 429) {
      const wait = data?.error?.retryAfterMs;
      backoffUntil = now() + (finite(wait) ? Math.min(60_000, Math.max(0, wait)) : 1000);
      return;
    }
    if (status === 401) { blockedViewer = id; reset(); return; }
    // An older server does not know the vehicle fields: fall back to walking presence.
    if (status === 422 && probing && data?.error?.details?.field === 'body') { serverVehicles = false; reset(); return; }
    if (status === 409) {
      if (code === 'NEARBY_SEAT_STALE') return;
      if (code === 'NEARBY_VEHICLE_STALE') {
        // The car is not a published drivable vehicle of this revision: stay unlisted, retry slowly.
        backoffUntil = now() + 1000;
        session = null;
        epoch++;
        clearPeers();
        return;
      }
      if (code === 'NEARBY_OUT_OF_ORDER') {
        const seq = data?.error?.details?.seq;
        if (session && Number.isSafeInteger(seq)) session.seq = Math.max(session.seq, seq);
        return;
      }
      if (code === 'NEARBY_SUPERSEDED') yielded = true;
      // Wait for the page to load the published revision instead of retrying at frame rate.
      if (code === 'NEARBY_REVISION_STALE') backoffUntil = now() + 2000;
      session = null;
      epoch++;
      clearPeers();
      return;
    }
    if (HALT.has(status)) halted = true;
    reset();
  }

  function onVisibility() {
    if (!running) return;
    if (doc.hidden) { reset(); schedule(interval); return; }
    yielded = false;      // the window the person looks at takes the place back
    schedule(0);
  }
  function onPageHide() { if (running) reset(); }

  function start() {
    if (disposed || running) return;
    running = true;
    halted = false;
    yielded = false;
    blockedViewer = null;
    backoffUntil = 0;
    doc?.addEventListener?.('visibilitychange', onVisibility);
    doc?.defaultView?.addEventListener?.('pagehide', onPageHide);
    schedule(0);
  }
  function stop() {
    if (!running) return;
    running = false;
    schedule(0);
    doc?.removeEventListener?.('visibilitychange', onVisibility);
    doc?.defaultView?.removeEventListener?.('pagehide', onPageHide);
    reset();
  }
  function dispose() {
    stop();
    disposed = true;
  }
  // Attach to world.interact requests so a successful step can be shown as
  // coming from this window. Without a live session it adds nothing.
  function actionHeaders() {
    return running && session?.key && !doc?.hidden ? {'x-nc-nearby': session.key} : {};
  }
  function status() {
    return {running, joined: !!session, avatar: session?.avatar ?? null, peers: peers.length, halted, yielded,
      vehicles: serverVehicles ?? null};
  }
  return {start, stop, dispose, actionHeaders, status};
}
