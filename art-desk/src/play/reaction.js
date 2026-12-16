// Per-visitor, deterministic rules. Sources run first; bounded attenuated relays
// propagate up to SIGNAL_LIMITS.maxLevel (15) hops with >=1 drop per hop, so even
// cyclic subscriptions converge to a finite fixed point in at most 15 iterations.
import { normalizeReaction, SIGNAL_LIMITS } from '../../tools/wishdesk-contract.mjs';

const MAX_LEVEL = SIGNAL_LIMITS.maxLevel;

export function createReactions({ covered, playNote, solid = () => false }) {
  const items = new Map(), signals = new Map();
  const current = new Map(), denied = new Set(), windows = new Map(), declared = new Set();
  let fired = 0, time = 0;

  function remove(id) {
    const item = items.get(id);
    if (!item) return;
    item.root.position.y = item.y;
    item.root.rotation.y = item.yaw;
    items.delete(id);
  }

  function add(id, rule, work, position, root, signalStatus) {
    const spec = normalizeReaction(rule);
    if (!root || !spec) return;
    remove(id);
    items.set(id, {
      id, spec, signalStatus, position, root, y: root.position.y, yaw: root.rotation.y,
      channel: spec.emit && work ? work + '/' + spec.emit : '',
      relayChannel: spec.relay && work ? work + '/' + spec.relay : '',
      amount: 0, until: 0, active: false, level: 0, count: 0,
    });
  }

  function allowChannel(channel, desiredLevel) {
    if (desiredLevel <= 0) return false;
    const prev = signals.get(channel) || 0;
    if (prev > 0) {
      if (desiredLevel !== prev) {
        signals.set(channel, desiredLevel);
        return true;
      }
      return false;
    }
    if (denied.has(channel)) return false;
    const work = channel.slice(0, channel.indexOf('/'));
    const times = windows.get(work) || [];
    if (times.length >= SIGNAL_LIMITS.perSecond) {
      denied.add(channel);
      return false;
    }
    times.push(time);
    windows.set(work, times);
    signals.set(channel, desiredLevel);
    return true;
  }

  function isFallback(item) {
    const b = item.spec;
    return Boolean(b.listen && (item.signalStatus === 'fallback'
      || (!item.signalStatus && !declared.has(b.listen) && !signals.has(b.listen))));
  }

  function publish() {
    for (const [work, times] of windows) {
      while (times.length && time - times[0] >= 1) times.shift();
      if (!times.length) windows.delete(work);
    }

    // Recompute reachable levels from primary sources + bounded attenuated relays.
    // Keep edge rate-limiting stateful across frames for newly rising channels.
    const reachable = new Map(current);
    const activeRelays = [];
    for (const item of items.values()) {
      if (item.relayChannel && item.spec.listen) activeRelays.push(item);
    }
    if (activeRelays.length) {
      for (let hop = 0; hop < MAX_LEVEL; hop++) {
        let progressed = false;
        for (const item of activeRelays) {
          if (item.signalStatus === 'fallback') continue;
          const inLevel = reachable.get(item.spec.listen) || 0;
          const outLevel = inLevel - (item.spec.drop ?? 1);
          if (outLevel < 1) continue;
          if (outLevel > (reachable.get(item.relayChannel) || 0)) {
            reachable.set(item.relayChannel, outLevel);
            progressed = true;
          }
        }
        if (!progressed) break;
      }
    }

    for (const channel of [...signals.keys()]) {
      if (!reachable.has(channel)) signals.delete(channel);
    }
    for (const channel of [...denied]) {
      if (!reachable.has(channel)) denied.delete(channel);
    }
    for (const [channel, level] of current) {
      allowChannel(channel, level);
    }
    if (activeRelays.length) {
      for (let hop = 0; hop < MAX_LEVEL; hop++) {
        let progressed = false;
        for (const item of activeRelays) {
          if (item.signalStatus === 'fallback') continue;
          const inLevel = signals.get(item.spec.listen) || 0;
          const outLevel = inLevel - (item.spec.drop ?? 1);
          if (outLevel < 1) continue;
          if (outLevel > (signals.get(item.relayChannel) || 0)) {
            if (allowChannel(item.relayChannel, outLevel)) progressed = true;
          }
        }
        if (!progressed) break;
      }
    }
  }

  function step(dt, actor, mode, night, wet, reduced = false, published = null, tide = null) {
    if (!items.size) return;
    time += Math.max(0, dt);
    current.clear();
    declared.clear();
    if (published) {
      for (const entry of published) {
        if (Array.isArray(entry)) {
          const lvl = Math.min(MAX_LEVEL, Math.max(0, Math.trunc(entry[1] ?? MAX_LEVEL)));
          if (lvl > 0) current.set(entry[0], Math.max(current.get(entry[0]) || 0, lvl));
        } else if (typeof entry === 'string' && entry) {
          current.set(entry, MAX_LEVEL);
        }
      }
    }
    let roof;
    for (const item of items.values()) {
      const { spec: b, position: p } = item;
      if (item.relayChannel) declared.add(item.relayChannel);
      if (b.listen) continue;
      const dx = actor.x - p.x, dz = actor.z - p.z;
      let test = mode !== 'build' && dx * dx + dz * dz <= b.radius * b.radius &&
        (b.actor === 'any' || b.actor === mode) && Math.abs(actor.speed) >= b.minSpeed;
      if (test && b.when !== 'near') {
        if (['wet', 'dry', 'covered', 'exposed'].includes(b.when)) roof ??= covered(actor);
        switch (b.when) {
          case 'tide_low': case 'tide_high': case 'tide_falling': case 'tide_rising':
            test = tide != null && b.when === 'tide_' + tide; break;
          case 'day': test = night < 0.5; break;
          case 'night': test = night >= 0.5; break;
          case 'covered': test = roof; break;
          case 'exposed': test = !roof; break;
          case 'wet': test = wet > 0.1 && !roof; break;
          case 'dry': test = wet <= 0.1 || roof; break;
        }
      }
      item.until = test ? b.hold : Math.max(0, item.until - dt);
      item.triggered = test || item.until > 0;
      if (item.channel) {
        declared.add(item.channel);
        if (item.triggered) {
          const emitLevel = b.level ?? MAX_LEVEL;
          current.set(item.channel, Math.max(current.get(item.channel) || 0, emitLevel));
        }
      }
    }
    publish();
    for (const item of items.values()) {
      const { spec: b, root, position: p } = item;
      const fallback = isFallback(item);
      const outGate = item.channel ? signals.get(item.channel) || 0
        : item.relayChannel && signals.has(b.listen) && !signals.has(item.relayChannel) && denied.has(item.relayChannel) ? 0 : null;
      const rawLevel = fallback
        ? (b.fallback === 'active' ? MAX_LEVEL : 0)
        : b.listen
          ? (signals.get(b.listen) || 0)
          : (item.triggered ? (b.level ?? MAX_LEVEL) : 0);
      const level = item.channel ? (outGate ?? 0) : rawLevel;
      const next = level > 0;
      if (next && !item.active && !fallback) {
        item.count++;
        fired++;
        if (b.note) playNote(b.note, p, actor);
      }
      item.active = next;
      item.level = level;
      const goal = !next ? 0 : (b.scaleByLevel ? level / MAX_LEVEL : 1);
      if (goal === item.amount) continue;
      // A small machine used to complete half its travel in 99 ms, often
      // before the viewer could see the hand press. Ease the visible stroke
      // in and out without delaying the signal, sound or collision response.
      if (reduced) {
        item.amount = goal;
        item.stroke = null;
      } else if (!b.scaleByLevel && (item.stroke != null || (next && b.listen && !fallback && !declared.has(b.listen) &&
          item.amount === 0 && !solid(item.id)))) {
        const phase = Math.min(1, Math.max(0, (item.stroke ?? 0) + (next ? dt : -dt) / .62));
        item.amount = phase * phase * phase * (phase * (phase * 6 - 15) + 10);
        item.stroke = phase === 0 ? null : phase;
      } else {
        item.amount += (goal - item.amount) * (1 - Math.exp(-7 * dt));
        if (Math.abs(item.amount - goal) < 0.001) item.amount = goal;
      }
      root.position.y = item.y + item.amount * b.lift;
      root.rotation.y = item.yaw + item.amount * b.turn * Math.PI / 180;
    }
  }

  return {
    add, remove, step,
    clear() {
      for (const id of items.keys()) remove(id);
      signals.clear();
      denied.clear();
      windows.clear();
      current.clear();
      declared.clear();
    },
    height(id) { const item = items.get(id); return item ? item.spec.lift * item.amount : 0; },
    signalLevel(channel) { return signals.get(channel) || 0; },
    stats: () => ({ fired, nodes: [...items].map(([id, item]) => ({ id, active: item.active, level: item.level, count: item.count })) }),
  };
}

// Material foley presets inspired by Minecraft's block_sound_set: zero external
// audio assets, synthesized purely via short filtered noise + transient pulses.
const SURFACE_PROFILES = Object.freeze({
  asphalt: { filter: 'bandpass', freq: 680, q: 1.5, dur: 0.058, gain: 0.22, tone: 135, toneType: 'triangle', toneGain: 0.08 },
  stone:   { filter: 'bandpass', freq: 1180, q: 2.3, dur: 0.050, gain: 0.24, tone: 490, toneType: 'sine', toneGain: 0.07 },
  wood:    { filter: 'bandpass', freq: 340, q: 3.1, dur: 0.074, gain: 0.25, tone: 162, toneType: 'sine', toneGain: 0.14 },
  grass:   { filter: 'highpass', freq: 1950, q: 0.8, dur: 0.082, gain: 0.17, tone: 0, toneType: 'sine', toneGain: 0 },
  sand:    { filter: 'bandpass', freq: 1420, q: 0.9, dur: 0.086, gain: 0.16, tone: 0, toneType: 'sine', toneGain: 0 },
  water:   { filter: 'bandpass', freq: 860, sweepTo: 1340, q: 2.6, dur: 0.105, gain: 0.23, tone: 290, toneType: 'sine', toneGain: 0.06 },
  metal:   { filter: 'bandpass', freq: 1860, q: 5.2, dur: 0.066, gain: 0.21, tone: 740, toneType: 'triangle', toneGain: 0.11 },
});

// The context is created only after a local gesture. Distance and bearing follow the listener.
// enable() only records that play wants sound; an automatic entry into play (no input yet)
// must not construct the context on the mode-switch frame. The first real gesture does it.
const GESTURES = ['pointerdown', 'keydown', 'touchstart', 'touchend'];
export function createSoundField() {
  let context, master, noiseBuf = null, voices = 0, stepSeq = 0, wanted = false;
  let gestured = typeof navigator !== 'undefined' && !!navigator.userActivation?.hasBeenActive;
  const listening = typeof window !== 'undefined' && typeof AudioContext !== 'undefined';
  const listen = (on) => { if (listening) for (const type of GESTURES) window[on ? 'addEventListener' : 'removeEventListener'](type, onGesture, true); };
  function onGesture() {
    gestured = true;
    if (wanted) start();
  }
  function ensureNoiseBuffer() {
    if (noiseBuf || !context) return noiseBuf;
    const len = Math.max(1, Math.floor(context.sampleRate * 0.14));
    noiseBuf = context.createBuffer(1, len, context.sampleRate);
    const data = noiseBuf.getChannelData(0);
    let seed = 0x51f15e;
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 0x80000000) - 1;
    }
    return noiseBuf;
  }
  function start() {
    if (!context) {
      context = new AudioContext();
      master = context.createGain();
      master.gain.value = 0.1;
      master.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().then(() => { if (context.state === 'running') listen(false); }, () => {});
    else if (context.state === 'running') listen(false);
  }
  function enable() {
    if (typeof AudioContext === 'undefined') return;
    wanted = true;
    if (gestured) start();
  }
  listen(true);

  function playNote(note, pos, actor) {
    if (context?.state !== 'running' || voices >= 8) return;
    const dx = pos.x - actor.x, dz = pos.z - actor.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 36) return;
    const t = context.currentTime;
    const pan = context.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, (Math.sin(actor.yaw) * dz - Math.cos(actor.yaw) * dx) / Math.max(distance, 1)));
    const env = context.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.75 / (1 + distance * 0.14), t + 0.014);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    const voice = context.createOscillator();
    voice.frequency.value = 440 * (2 ** ((note - 69) / 12));
    voice.connect(env).connect(pan).connect(master);
    voices++;
    voice.onended = () => { voices--; voice.disconnect(); env.disconnect(); pan.disconnect(); };
    voice.start(t);
    voice.stop(t + 1.55);
  }

  function playSurface(material = 'asphalt', kind = 'step', intensity = 1) {
    if (context?.state !== 'running' || voices >= 7) return;
    const prof = SURFACE_PROFILES[material] || SURFACE_PROFILES.asphalt;
    const buf = ensureNoiseBuffer();
    if (!buf) return;
    stepSeq = (stepSeq + 1) & 1023;
    // Deterministic micro-pitch variation (+/- 6%) prevents robotic repetition.
    const jitter = 0.94 + (((stepSeq * 73) & 31) / 31) * 0.12;
    const isLand = kind === 'land';
    const dur = prof.dur * (isLand ? 1.28 : 1);
    const peak = Math.min(0.45, prof.gain * (isLand ? 1.35 : 1) * Math.max(0.35, Math.min(1.25, intensity)));
    const t = context.currentTime;

    const src = context.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = jitter * (isLand ? 0.88 : 1);
    const filt = context.createBiquadFilter();
    filt.type = prof.filter;
    filt.frequency.setValueAtTime(prof.freq * jitter * (isLand ? 0.86 : 1), t);
    if (prof.sweepTo) filt.frequency.exponentialRampToValueAtTime(prof.sweepTo * jitter, t + dur);
    filt.Q.value = prof.q;

    const env = context.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(peak, t + 0.006);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    src.connect(filt).connect(env).connect(master);
    voices++;
    src.onended = () => { voices--; src.disconnect(); filt.disconnect(); env.disconnect(); };
    src.start(t, 0, dur + 0.01);

    if (prof.tone > 0 && prof.toneGain > 0 && voices < 8) {
      const osc = context.createOscillator();
      const oEnv = context.createGain();
      osc.type = prof.toneType;
      const baseTone = prof.tone * jitter * (isLand ? 0.82 : 1);
      osc.frequency.setValueAtTime(baseTone, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(45, baseTone * 0.58), t + dur * 0.85);
      oEnv.gain.setValueAtTime(0.0001, t);
      oEnv.gain.linearRampToValueAtTime(prof.toneGain * (isLand ? 1.3 : 1), t + 0.004);
      oEnv.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.9);
      osc.connect(oEnv).connect(master);
      voices++;
      osc.onended = () => { voices--; osc.disconnect(); oEnv.disconnect(); };
      osc.start(t);
      osc.stop(t + dur);
    }
  }

  return { enable, playNote, playSurface, dispose: () => { listen(false); context?.close(); } };
}

const BENCH_BOOKMARK_PREFIX = 'nc:bench-once:';
const BENCH_BOOKMARK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const RECIPE_ORDER = Object.freeze(['relay', 'reaction', 'machine', 'jump_pad', 'vehicle', 'seat']);

export function inferNodeSurfaceMaterial(json, isJumpPad = false) {
  if (isJumpPad) return 'metal';
  const haven = String(json?.params?.haven?.kind || '').toLowerCase();
  if (haven === 'bridge' || haven === 'boat' || haven === 'ferry' || haven === 'dock' || haven === 'pier') return 'wood';
  if (haven === 'quay' || haven === 'spire' || haven === 'crag' || haven === 'arch' || haven === 'plaza') return 'stone';
  if (haven === 'garden' || haven === 'grove') return 'grass';
  if (haven === 'organ' || haven === 'beacon') return 'metal';
  if (haven === 'tideway') return 'water';
  const finish = String(json?.params?.finish || json?.params?.style || '').toLowerCase();
  if (finish.includes('wood') || finish.includes('plank') || finish.includes('timber') || finish.includes('bamboo')) return 'wood';
  if (finish.includes('metal') || finish.includes('steel') || finish.includes('iron') || finish.includes('brass')) return 'metal';
  if (finish.includes('grass') || finish.includes('moss') || finish.includes('turf')) return 'grass';
  if (finish.includes('sand') || finish.includes('beach')) return 'sand';
  if (finish.includes('water')) return 'water';
  if (finish.includes('asphalt')) return 'asphalt';
  if (finish.includes('stone') || finish.includes('marble') || finish.includes('tile') || finish.includes('brick') || finish.includes('concrete')) return 'stone';
  const kind = json?.kind;
  if (kind === 'path') return 'asphalt';
  if (kind === 'ground') return 'grass';
  if (kind === 'lamp' || kind === 'sign' || kind === 'vehicle') return 'metal';
  return 'stone';
}

export function collectNodeRecipes(json, out = new Set()) {
  if (!json || typeof json !== 'object') return out;
  if (json.kind === 'vehicle' && json.params?.drivable !== false) out.add('vehicle');
  if (Array.isArray(json.meta?.grips) && json.meta.grips.some(g => g?.pose === 'sit' || g?.pose === 'lie')) out.add('seat');
  if (json.meta?.machine && typeof json.meta.machine === 'object') out.add('machine');
  const behaviors = Array.isArray(json.meta?.behaviors) ? json.meta.behaviors : [];
  for (const b of behaviors) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'jump_pad') out.add('jump_pad');
    else if (b.type === 'reaction') out.add(b.relay ? 'relay' : 'reaction');
  }
  return out;
}

export function saveBenchBookmark(slug, point, yaw = 0, storage = globalThis.localStorage, now = Date.now()) {
  if (!slug || !storage || !point || !Number.isFinite(point.x) || !Number.isFinite(point.z)) return false;
  try {
    storage.setItem(BENCH_BOOKMARK_PREFIX + slug, JSON.stringify({
      x: Math.round(point.x * 100) / 100,
      y: Number.isFinite(point.y) ? Math.round(point.y * 100) / 100 : 0,
      z: Math.round(point.z * 100) / 100,
      yaw: Number.isFinite(yaw) ? Math.round(yaw * 1000) / 1000 : 0,
      at: now,
    }));
    return true;
  } catch {
    return false;
  }
}

export function consumeBenchBookmark(slug, storage = globalThis.localStorage, now = Date.now()) {
  if (!slug || !storage) return null;
  const key = BENCH_BOOKMARK_PREFIX + slug;
  let raw = null;
  try {
    raw = storage.getItem(key);
    if (raw !== null) storage.removeItem(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const { x, y, z, yaw, at } = parsed;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(at)) return null;
    if (now - at > BENCH_BOOKMARK_TTL_MS || at > now + 60_000) return null;
    return { x, y: Number.isFinite(y) ? y : 0, z, yaw: Number.isFinite(yaw) ? yaw : 0 };
  } catch {
    return null;
  }
}

export const WORK_RECIPE_SNIPPETS = Object.freeze({
  relay: (workId = 'neighbor_work') => ({
    meta: {
      behaviors: [{
        type: 'reaction',
        listen: `${/^[A-Za-z0-9_-]{1,64}$/.test(workId) ? workId : 'neighbor_work'}/bell`,
        fallback: 'idle',
        relay: 'ripple',
        drop: 2,
        scaleByLevel: true,
        lift: 0.4,
        note: 64,
        hold: 2.4,
      }],
    },
  }),
  reaction: () => ({
    meta: {
      behaviors: [{
        type: 'reaction',
        actor: 'walk',
        radius: 4,
        emit: 'bell',
        level: 15,
        lift: 0.35,
        note: 60,
        hold: 2.2,
      }],
    },
  }),
  machine: () => ({
    meta: {
      machine: {
        initial: 'off',
        states: [
          { id: 'off', on: { toggle: 'on' } },
          { id: 'on', on: { toggle: 'off' } },
        ],
      },
    },
  }),
  jump_pad: () => ({
    meta: {
      behaviors: [{
        type: 'jump_pad',
        boostY: 12,
        boostForward: 10,
        radius: 3.5,
      }],
    },
  }),
  vehicle: () => ({
    kind: 'vehicle',
    params: { style: 'convertible', drivable: true, maxSpeed: 28, neonOn: true },
  }),
  seat: () => ({
    meta: {
      grips: [{ id: 'seat_1', pose: 'sit', cap: 2, p: [0, 0.46, 0], r: [0, 0, 0] }],
    },
  }),
});

export function formatRecipeSnippet(tag, sourceWorkId = 'neighbor_work') {
  const build = Object.hasOwn(WORK_RECIPE_SNIPPETS, tag) ? WORK_RECIPE_SNIPPETS[tag] : null;
  return build ? JSON.stringify(build(sourceWorkId), null, 2) : '';
}
