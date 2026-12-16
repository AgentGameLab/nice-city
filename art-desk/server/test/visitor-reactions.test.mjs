import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createReactions,
  createSoundField,
  inferNodeSurfaceMaterial,
  collectNodeRecipes,
  saveBenchBookmark,
  consumeBenchBookmark,
  WORK_RECIPE_SNIPPETS,
  formatRecipeSnippet,
} from '../../src/play/reaction.js';
import {
  normalizeReaction,
  checkSignalCounts,
  inspectLifeNode,
  validMachineLabels,
  validateOpsBatchPayload,
  SIGNAL_LIMITS,
} from '../../tools/wishdesk-contract.mjs';
import { createSignals } from '../lib/gai-signals.mjs';
import { projectProposal } from '../../src/ugc/proposal.js';

const root = () => ({ position: { y: 0 }, rotation: { y: 0 } });
const point = { x: 2, z: 2, speed: 0 };
test('a roof changes the wet outcome, a second work opts in, and departure lowers the gate', () => {
  let roof = true;
  const notes = [];
  const effects = createReactions({ covered: () => roof, playNote: n => notes.push(n) });
  const gate = root();
  effects.add('gate', { type: 'reaction', listen: 'garden/drop', lift: 3, note: 48 }, 'other', point, gate);
  effects.add('wind', { type: 'reaction', when: 'wet', emit: 'drop', hold: 1 }, 'garden', point, root());
  const tick = (actor = point, dt = 0.5) => effects.step(dt, actor, 'walk', 0, 1, true);
  tick();
  assert.equal(gate.position.y, 0);
  roof = false;
  tick(); tick();
  assert.equal(gate.position.y, 3);
  assert.deepEqual(notes, [48]);
  tick({ ...point, x: 8 });
  assert.equal(gate.position.y, 3);
  tick({ ...point, x: 8 });
  assert.equal(gate.position.y, 0);
  tick();
  assert.deepEqual(notes, [48, 48]);
  effects.remove('gate');
  assert.equal(gate.position.y, 0);
});

test('speed, time, actor and distance all matter, changes remain local', () => {
  const responses = createReactions({ playNote: assert.fail });
  const node = root();
  responses.add('n', { type: 'reaction', when: 'night', turn: 90, minSpeed: 2, actor: 'drive' }, 'a', point, node);
  responses.step(1, point, 'drive', 1, 0, true);
  const moving = { ...point, speed: 3 };
  responses.step(1, moving, 'walk', 1, 0, true);
  responses.step(1, moving, 'drive', 0, 0, true);
  responses.step(1, { ...moving, z: 15 }, 'drive', 1, 0, true);
  assert.equal(node.rotation.y, 0);
  responses.step(1, moving, 'drive', 1, 0, true);
  assert.equal(node.rotation.y, Math.PI / 2);
  responses.clear();
  assert.equal(node.rotation.y, 0);
});

test('a published mechanism eases into a reversible stroke without slowing colliders or sound', () => {
  const notes = [];
  const fx = createReactions({playNote:n=>notes.push(n), solid:id=>id==='door'});
  const bell = root(), door = root();
  const rule = {type:'reaction', listen:'mill/pull', lift:1, turn:90};
  fx.add('bell',{...rule,note:60},'mill',point,bell,'connected');
  fx.add('door',rule,'mill',point,door,'connected');
  const move = (dt,on,reduced=false) => fx.step(dt,point,'walk',0,0,reduced,on ? ['mill/pull'] : []);
  move(.1,true);
  assert.deepEqual(notes,[60]);
  assert.ok(bell.position.y > 0 && bell.position.y < .05);
  assert.ok(Math.abs(door.position.y - (1-Math.exp(-.7))) < 1e-6);
  const early = bell.position.y;
  move(.21,true);
  assert.ok(Math.abs(bell.position.y-.5) < 1e-6);
  assert.ok(Math.abs(bell.rotation.y-Math.PI/4) < 1e-6);
  move(.21,false);
  assert.ok(Math.abs(bell.position.y-early) < 1e-6);
  move(.7,true);
  assert.equal(bell.position.y,1);
  move(.1,false);
  assert.ok(bell.position.y > .95 && bell.position.y < 1);
  move(.01,false,true);
  assert.equal(bell.position.y,0);
  move(.01,true,true);
  assert.equal(bell.position.y,1);
});

test('the public check rejects unbounded, cyclic and duplicate reactions', () => {
  const check = behaviors => validateOpsBatchPayload({ ops: [{
    op: 'patch', id: 'ok', patch: { meta: { behaviors } },
  }] }, 200);
  for (const data of [{ actor: 'bad' }, { listen: 'a/b', emit: 'b' }, { note: 1000 }, { radius: 25 }]) {
    const item = { type: 'reaction', ...data };
    assert.equal(normalizeReaction(item), null);
    assert.equal(check([item]).ok, false);
  }
  assert.equal(check([{ type: 'reaction' }, { type: 'reaction' }]).ok, false);
  assert.equal(check([{ type: 'reaction', turn: 120 }]).ok, true);
});

test('signal fallback is silent, connected inactivity rests and mixed visual/local pulses share the source cap', () => {
  const notes = [];
  const effects = createReactions({playNote:n=>notes.push(n)});
  const gate = root();
  const rule = {type:'reaction', listen:'garden/drop', fallback:'active', lift:1, note:60};
  const tick = (dt, published = []) => effects.step(dt, point, 'walk', 0, 0, true, published);
  effects.add('gate', rule, 'own', point, gate, 'fallback');
  tick(.01);
  assert.equal(gate.position.y, 1);
  assert.deepEqual(notes, []);
  effects.add('gate', rule, 'own', point, gate, 'connected');
  tick(.01);
  assert.equal(gate.position.y, 0);
  tick(.01,['garden/drop']);
  tick(.01);
  tick(.01,['garden/other']);
  tick(.01);
  effects.add('source',{type:'reaction',emit:'drop'},'garden',point,root());
  tick(.01);
  assert.equal(gate.position.y, 0);
  tick(2);
  assert.equal(gate.position.y, 0);
  effects.remove('source');
  tick(.01);
  tick(.01,['garden/drop']);
  assert.deepEqual(notes, [60,60]);
  effects.remove('gate');
  assert.equal(gate.position.y, 0);
});

test('preview alternation leaves original geometry intact', () => {
  const original = { nodes: [{ id: 'left', meta: { workId: 'book' }, params: { size: 2 } }] };
  const ops = [{ op: 'patch', id: 'left', patch: { params: { size: 4 } } }];
  assert.equal(projectProposal(original, { workId: 'book', ops }).nodes[0].params.size, 4);
  assert.equal(original.nodes[0].params.size, 2);
  assert.throws(() => projectProposal(original, { workId: 'no', ops }));
});

test('15-level attenuated signal relays cascade across works, scale motion proportionally, and cut off at zero', () => {
  assert.equal(SIGNAL_LIMITS.maxLevel, 15);
  const notes = [];
  const fx = createReactions({ playNote: n => notes.push(n) });
  const source = root(), hop1 = root(), hop2 = root(), deadHop = root();

  fx.add('src', { type: 'reaction', actor: 'walk', emit: 'bell', level: 15, hold: 0.5 }, 'w1', point, source);
  fx.add('r1', { type: 'reaction', listen: 'w1/bell', fallback: 'idle', relay: 'wave', drop: 3, lift: 1.5, scaleByLevel: true, note: 60 }, 'w2', point, hop1, 'connected');
  fx.add('r2', { type: 'reaction', listen: 'w2/wave', fallback: 'idle', relay: 'tail', drop: 9, lift: 3, turn: 90, scaleByLevel: true, note: 64 }, 'w3', point, hop2, 'connected');
  fx.add('r3', { type: 'reaction', listen: 'w3/tail', fallback: 'idle', lift: 2, note: 67 }, 'w4', point, deadHop, 'connected');
  // Add another attenuation drop that reaches 0 (level 3 - drop 3 = 0 -> must not trigger!)
  const zeroHop = root();
  fx.add('r_cut', { type: 'reaction', listen: 'w2/wave', fallback: 'idle', relay: 'dead', drop: 12 }, 'w5', point, root(), 'connected');
  fx.add('r_after_cut', { type: 'reaction', listen: 'w5/dead', fallback: 'idle', lift: 5, note: 72 }, 'w6', point, zeroHop, 'connected');

  fx.step(0.1, point, 'walk', 0, 0, true);
  assert.equal(fx.signalLevel('w1/bell'), 15);
  assert.equal(fx.signalLevel('w2/wave'), 12);
  assert.equal(fx.signalLevel('w3/tail'), 3);
  assert.equal(fx.signalLevel('w5/dead'), 0);
  // hop1 receives 15 -> 15/15 * 1.5 = 1.5; hop2 receives 12 -> 12/15 * 3 = 2.4, turn = 12/15 * 90deg
  assert.ok(Math.abs(hop1.position.y - 1.5) < 1e-6);
  assert.ok(Math.abs(hop2.position.y - 2.4) < 1e-6);
  assert.ok(Math.abs(hop2.rotation.y - (12 / 15) * (Math.PI / 2)) < 1e-6);
  assert.equal(deadHop.position.y, 2);
  assert.equal(zeroHop.position.y, 0);
  assert.deepEqual(notes, [60, 64, 67]);

  // Step away past hold -> entire cascade drops cleanly to 0
  fx.step(0.6, { ...point, x: 40 }, 'walk', 0, 0, true);
  fx.step(0.1, { ...point, x: 40 }, 'walk', 0, 0, true);
  assert.equal(fx.signalLevel('w1/bell'), 0);
  assert.equal(fx.signalLevel('w2/wave'), 0);
  assert.equal(fx.signalLevel('w3/tail'), 0);
  assert.equal(hop1.position.y, 0);
  assert.equal(hop2.position.y, 0);
  assert.equal(deadHop.position.y, 0);
});

test('cyclic mutual relays converge to a finite fixed point in one step and decay immediately without latching', () => {
  const fx = createReactions({ playNote: () => {} });
  const nodeA = root(), nodeB = root();
  // Source S drives wA/in at 6; wA relays wB/back -> wA/loop (drop 2), wB relays wA/loop -> wB/back (drop 2),
  // plus wA also listens to S/seed via published signal on wB/back.
  fx.add('a', { type: 'reaction', listen: 'wB/back', fallback: 'idle', relay: 'loop', drop: 2, lift: 1.5, scaleByLevel: true }, 'wA', point, nodeA, 'connected');
  fx.add('b', { type: 'reaction', listen: 'wA/loop', fallback: 'idle', relay: 'back', drop: 2, lift: 1.5, scaleByLevel: true }, 'wB', point, nodeB, 'connected');

  // External signal injects wA/loop at strength 9: wB/back becomes 7; wA/loop stays max(9, 7-2=5) = 9!
  fx.step(0.1, point, 'walk', 0, 0, true, [['wA/loop', 9]]);
  assert.equal(fx.signalLevel('wA/loop'), 9);
  assert.equal(fx.signalLevel('wB/back'), 7);
  assert.ok(Math.abs(nodeA.position.y - (7 / 15) * 1.5) < 1e-6);
  assert.ok(Math.abs(nodeB.position.y - (9 / 15) * 1.5) < 1e-6);

  // Once external driver stops, mutual loop cannot self-sustain because reachable starts empty!
  fx.step(0.1, point, 'walk', 0, 0, true, []);
  assert.equal(fx.signalLevel('wA/loop'), 0);
  assert.equal(fx.signalLevel('wB/back'), 0);
  assert.equal(nodeA.position.y, 0);
  assert.equal(nodeB.position.y, 0);
});

test('contract enforces relay bounds, forbids self-relay, counts relay toward emit budget, and preserves default-omission shape', () => {
  // Default omission keeps canonical JSON identical for pre-existing works/templates
  const classic = normalizeReaction({ type: 'reaction', actor: 'walk', emit: 'bell', level: 15, lift: 0.4 });
  assert.equal(Object.hasOwn(classic, 'level'), false);
  assert.equal(Object.hasOwn(classic, 'scaleByLevel'), false);
  assert.equal(Object.hasOwn(classic, 'drop'), false);

  const custom = normalizeReaction({
    type: 'reaction',
    listen: 'peer/bell',
    fallback: 'idle',
    relay: 'echo',
    drop: 3,
    scaleByLevel: true,
    lift: 0.5,
  });
  assert.equal(custom.relay, 'echo');
  assert.equal(custom.drop, 3);
  assert.equal(custom.scaleByLevel, true);

  // Invalid combinations rejected
  for (const bad of [
    { type: 'reaction', listen: 'peer/bell', emit: 'echo' },
    { type: 'reaction', emit: 'bell', relay: 'echo' },
    { type: 'reaction', listen: 'peer/bell', fallback: 'idle', drop: 2 },
    { type: 'reaction', listen: 'peer/bell', fallback: 'idle', relay: 'echo', drop: 0 },
    { type: 'reaction', listen: 'peer/bell', fallback: 'idle', relay: 'echo', drop: 16 },
    { type: 'reaction', emit: 'bell', level: 0 },
    { type: 'reaction', emit: 'bell', level: 16 },
    { type: 'reaction', emit: 'bell', level: 3.5 },
    { type: 'reaction', emit: 'bell', scaleByLevel: 'yes' },
  ]) {
    assert.equal(normalizeReaction(bad), null);
  }

  // Self-relay rejected by checkSignalCounts
  const selfErrs = checkSignalCounts([{
    id: 'n_self',
    meta: {
      workId: 'w_echo',
      behaviors: [{ type: 'reaction', listen: 'w_echo/bell', fallback: 'idle', relay: 'bell' }],
    },
  }]);
  assert.ok(selfErrs.some(e => e.code === 'SELF_RELAY_FORBIDDEN'));

  // Relay counts toward SIGNAL_LIMITS.emit (4 per work)
  const overEmitNodes = ['r1', 'r2', 'r3', 'r4', 'r5'].map((ch, idx) => ({
    id: `n_${idx}`,
    meta: {
      workId: 'w_busy',
      behaviors: [idx === 0
        ? { type: 'reaction', emit: ch }
        : { type: 'reaction', listen: `upstream/s${idx}`, fallback: 'idle', relay: ch }],
    },
  }));
  const budgetErrs = checkSignalCounts(overEmitNodes);
  assert.ok(budgetErrs.some(e => e.code === 'SIGNAL_EMIT_LIMIT_EXCEEDED'));
});

test('server gai-signals connects downstream subscribers to relayed channels and triggers fallback on relay removal', () => {
  const slug = 'polite-coast';
  const world = { slug, mode: 'open', publishedRev: 1 };
  const state = {
    worlds: new Map([[slug, world]]),
    works: new Map([
      [`${slug}:w_src`, { id: 'w_src', worldSlug: slug, ownerId: 'u1', agentId: 'a1', parcelId: 'p_0_0', nodeIds: ['n1'] }],
      [`${slug}:w_mid`, { id: 'w_mid', worldSlug: slug, ownerId: 'u2', agentId: 'a2', parcelId: 'p_1_0', nodeIds: ['n2'] }],
      [`${slug}:w_end`, { id: 'w_end', worldSlug: slug, ownerId: 'u3', agentId: 'a3', parcelId: 'p_2_0', nodeIds: ['n3'] }],
    ]),
    remixes: new Map(),
    nodes: new Map([
      [`${slug}:n1`, { id: 'n1', meta: { workId: 'w_src', behaviors: [{ type: 'reaction', emit: 'chime' }] } }],
      [`${slug}:n2`, { id: 'n2', meta: { workId: 'w_mid', behaviors: [{ type: 'reaction', listen: 'w_src/chime', fallback: 'idle', relay: 'ripple' }] } }],
      [`${slug}:n3`, { id: 'n3', meta: { workId: 'w_end', behaviors: [{ type: 'reaction', listen: 'w_mid/ripple', fallback: 'active', lift: 1 }] } }],
    ]),
    signalNotices: new Map(),
  };
  const events = [];
  const sig = createSignals({
    state,
    machines: { active: () => false },
    emitEvent: e => events.push(e),
    nowIso: () => '2026-12-14T00:00:00.000Z',
    assertWorldAccess: () => world,
    UgcError: Error,
  });

  sig.sync(world, ['n1', 'n2', 'n3']);
  assert.equal(sig.status(slug, 'n2'), 'connected');
  assert.equal(sig.status(slug, 'n3'), 'connected');
  assert.equal(events.length, 0);

  // Remove the middle relay node -> downstream w_end transitions to fallback and emits signal notice
  world.publishedRev = 2;
  state.nodes.delete(`${slug}:n2`);
  state.works.get(`${slug}:w_mid`).nodeIds = [];
  sig.sync(world, ['n2']);
  assert.equal(sig.status(slug, 'n3'), 'fallback');
  assert.equal(events.length, 1);
  assert.equal(events[0].data.workId, 'w_end');
  assert.equal(events[0].data.state, 'fallback');
});

test('procedural surface foley respects gesture discipline and synthesizes all 7 material profiles', () => {
  const prevAudio = globalThis.AudioContext;
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let constructed = 0, oscCount = 0, bufSrcCount = 0;
  const filters = [];

  class FakeAudioContext {
    constructor() {
      constructed++;
      this.state = 'running';
      this.sampleRate = 22050;
      this.currentTime = 1.0;
      this.destination = {};
    }
    createGain() {
      return {
        gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect(dest) { return dest; },
        disconnect() {},
      };
    }
    createBuffer(_ch, len, sr) {
      const arr = new Float32Array(len);
      return { sampleRate: sr, getChannelData: () => arr };
    }
    createBufferSource() {
      bufSrcCount++;
      return {
        buffer: null,
        playbackRate: { value: 1 },
        connect(dest) { return dest; },
        disconnect() {},
        start() { if (this.onended) this.onended(); },
      };
    }
    createBiquadFilter() {
      const f = {
        type: 'bandpass',
        Q: { value: 1 },
        frequency: {
          value: 0,
          setValueAtTime(v) { this.value = v; },
          exponentialRampToValueAtTime(v) { this.sweep = v; },
        },
        connect(dest) { return dest; },
        disconnect() {},
      };
      filters.push(f);
      return f;
    }
    createOscillator() {
      oscCount++;
      return {
        type: 'sine',
        frequency: { value: 440, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect(dest) { return dest; },
        disconnect() {},
        start() {},
        stop() { if (this.onended) this.onended(); },
      };
    }
    close() {}
  }

  try {
    globalThis.AudioContext = FakeAudioContext;
    Object.defineProperty(globalThis, 'navigator', {
      value: { userActivation: { hasBeenActive: false } },
      configurable: true,
    });
    const silentField = createSoundField();
    silentField.enable();
    silentField.playSurface('wood', 'step', 1);
    assert.equal(constructed, 0, 'must not construct AudioContext before user gesture');
    silentField.dispose();

    Object.defineProperty(globalThis, 'navigator', {
      value: { userActivation: { hasBeenActive: true } },
      configurable: true,
    });
    const activeField = createSoundField();
    activeField.enable();
    assert.equal(constructed, 1);
    for (const mat of ['asphalt', 'stone', 'wood', 'grass', 'sand', 'water', 'metal']) {
      activeField.playSurface(mat, 'step', 0.8);
    }
    activeField.playSurface('water', 'land', 1.1);
    assert.equal(bufSrcCount, 8);
    assert.ok(oscCount >= 5);
    assert.ok(filters.some(f => f.type === 'highpass'), 'grass uses highpass rustle');
    assert.ok(filters.some(f => f.frequency.sweep > 0), 'water uses upward splash sweep');
    activeField.dispose();
  } finally {
    globalThis.AudioContext = prevAudio;
    if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav);
  }

  assert.equal(inferNodeSurfaceMaterial({ kind: 'box' }, true), 'metal');
  assert.equal(inferNodeSurfaceMaterial({ kind: 'box', params: { haven: { kind: 'bridge' } } }), 'wood');
  assert.equal(inferNodeSurfaceMaterial({ kind: 'box', params: { haven: { kind: 'quay' } } }), 'stone');
  assert.equal(inferNodeSurfaceMaterial({ kind: 'box', params: { haven: { kind: 'garden' } } }), 'grass');
  assert.equal(inferNodeSurfaceMaterial({ kind: 'box', params: { finish: 'beach_sand' } }), 'sand');
  assert.equal(inferNodeSurfaceMaterial({ kind: 'path', params: { style: 'asphalt' } }), 'asphalt');
});

test('bench bookmark saves once, consumes once with immediate self-destruct, and expires cleanly', () => {
  const map = new Map();
  const storage = {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
  };
  const now = 1_700_000_000_000;
  assert.equal(saveBenchBookmark('polite-coast', { x: 42.345, y: 15, z: -18.129 }, 1.5708, storage, now), true);
  assert.equal(map.has('nc:bench-once:polite-coast'), true);

  const first = consumeBenchBookmark('polite-coast', storage, now + 60_000);
  assert.deepEqual(first, { x: 42.35, y: 15, z: -18.13, yaw: 1.571 });
  assert.equal(map.has('nc:bench-once:polite-coast'), false, 'must self-destruct immediately on first consume');
  assert.equal(consumeBenchBookmark('polite-coast', storage, now + 61_000), null);

  // Expired (> 7 days) bookmark returns null and deletes stale entry
  saveBenchBookmark('moon-bay', { x: 10, y: 4, z: 12 }, 0, storage, now);
  assert.equal(consumeBenchBookmark('moon-bay', storage, now + 8 * 86_400_000), null);
  assert.equal(map.has('nc:bench-once:moon-bay'), false);
});

test('journal Play-to-Unlock recipe detection and every recipe JSON snippet pass GAI v4/v5 contract validation', () => {
  const tags = collectNodeRecipes({
    kind: 'vehicle',
    params: { drivable: true },
    meta: {
      grips: [{ id: 's1', pose: 'sit', cap: 1, p: [0, 0.5, 0], r: [0, 0, 0] }],
      machine: { initial: 'off', states: [{ id: 'off', on: { toggle: 'on' } }, { id: 'on', on: { toggle: 'off' } }] },
      behaviors: [
        { type: 'jump_pad', boostY: 10 },
        { type: 'reaction', listen: 'peer/a', fallback: 'idle', relay: 'b' },
        { type: 'reaction', emit: 'c' },
      ],
    },
  });
  for (const expected of ['relay', 'reaction', 'machine', 'jump_pad', 'vehicle', 'seat']) {
    assert.equal(tags.has(expected), true, `missing recipe tag ${expected}`);
  }

  for (const tag of Object.keys(WORK_RECIPE_SNIPPETS)) {
    const raw = formatRecipeSnippet(tag, 'w_harbor_bell');
    assert.ok(raw.length > 10);
    const parsed = JSON.parse(raw);
    const node = {
      id: `n_recipe_${tag}`,
      kind: parsed.kind || 'box',
      transform: { p: [56, 15, -24] },
      params: parsed.params || { size: [2, 1, 1] },
      meta: {
        workId: 'w_demo_recipe',
        parcelId: 'p_3_-2',
        ...(parsed.meta || {}),
      },
    };
    const payload = { ops: [{ op: 'add', node }] };
    const batch = validateOpsBatchPayload(payload, Buffer.byteLength(JSON.stringify(payload)));
    assert.equal(batch.ok, true, `recipe ${tag} failed ops validation: ${JSON.stringify(batch.errors)}`);
    if (node.meta.grips) {
      const life = inspectLifeNode(node);
      assert.ok(life && !life.code, `recipe ${tag} failed inspectLifeNode: ${JSON.stringify(life)}`);
    }
    if (node.meta.machine) {
      assert.equal(validMachineLabels(node.meta.machine), true);
    }
  }
});
