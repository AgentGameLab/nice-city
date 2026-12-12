// Per-visitor, deterministic rules. Sources run first; subscribers only affect their own node.
import { normalizeReaction } from '../../tools/wishdesk-contract.mjs';

export function createReactions({ covered, playNote }) {
  const items = new Map(), signals = new Set();
  let fired = 0;
  function remove(id) {
    const item = items.get(id);
    if (!item) return;
    item.root.position.y = item.y;
    item.root.rotation.y = item.yaw;
    items.delete(id);
  }
  function add(id, rule, work, position, root) {
    const spec = normalizeReaction(rule);
    if (!root || !spec) return;
    remove(id);
    items.set(id, { spec, position, root, y: root.position.y, yaw: root.rotation.y,
      channel: spec.emit && work ? work + '/' + spec.emit : '', amount: 0, until: 0, active: false, count: 0 });
  }
  function step(dt, actor, mode, night, wet, reduced = false, published = null) {
    if (!items.size) return;
    signals.clear();
    if (published) for (const name of published) signals.add(name);
    let roof;
    for (const item of items.values()) {
      const { spec: b, position: p } = item;
      if (b.listen) continue;
      const dx = actor.x - p.x, dz = actor.z - p.z;
      let test = mode !== 'build' && dx * dx + dz * dz <= b.radius * b.radius &&
        (b.actor === 'any' || b.actor === mode) && Math.abs(actor.speed) >= b.minSpeed;
      if (test && b.when !== 'near') {
        if (['wet', 'dry', 'covered', 'exposed'].includes(b.when)) roof ??= covered(actor);
        switch (b.when) {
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
      if (item.triggered && item.channel) signals.add(item.channel);
    }
    for (const item of items.values()) {
      const { spec: b, root, position: p } = item;
      const next = b.listen ? signals.has(b.listen) : item.triggered;
      if (next && !item.active) {
        item.count++;
        fired++;
        if (b.note) playNote(b.note, p, actor);
      }
      item.active = next;
      const goal = next ? 1 : 0;
      if (goal === item.amount) continue;
      item.amount += (goal - item.amount) * (reduced ? 1 : 1 - Math.exp(-7 * dt));
      if (Math.abs(item.amount - goal) < 0.001) item.amount = goal;
      root.position.y = item.y + item.amount * b.lift;
      root.rotation.y = item.yaw + item.amount * b.turn * Math.PI / 180;
    }
  }
  return {
    add, remove, step,
    clear() { for (const id of items.keys()) remove(id); },
    height(id) { const item = items.get(id); return item ? item.spec.lift * item.amount : 0; },
    stats: () => ({ fired, nodes: [...items].map(([id, item]) => ({ id, active: item.active, count: item.count })) }),
  };
}

// The context is created only after a local gesture. Distance and bearing follow the listener.
export function createSoundField() {
  let context, master, voices = 0;
  function enable() {
    if (typeof AudioContext === 'undefined') return;
    if (!context) {
      context = new AudioContext();
      master = context.createGain();
      master.gain.value = 0.1;
      master.connect(context.destination);
    }
    if (context.state === 'suspended') context.resume().catch(() => {});
  }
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
  return { enable, playNote, dispose: () => context?.close() };
}
