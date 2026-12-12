import assert from 'node:assert/strict';
import test from 'node:test';
import { createReactions } from '../../src/play/reaction.js';
import { normalizeReaction, validateOpsBatchPayload } from '../../tools/wishdesk-contract.mjs';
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
