import test from 'node:test';
import assert from 'node:assert/strict';
import { rehearseMachines } from '../../src/ugc/proposal.js';
import { nearbyMachines } from '../../src/ugc/machines.js';

test('proposed rules can be rehearsed locally without mutating the submitted blueprint', () => {
  const machine = { initial: 'dry', states: [
    { id: 'dry', on: { rain: 'wet' } }, { id: 'wet', visual: 'cloud', on: {} },
  ] };
  const nodes = [{ id: 'bird', meta: { machine, workId: 'sky' } }];
  const [track] = rehearseMachines(nodes, 'sky');
  assert.equal(track.signal, 'sky/dry');
  track.act('rain');
  assert.equal(track.signal, 'sky/cloud');
  assert.throws(() => track.act('rain'), /NOT_ALLOWED/);
  track.reset();
  assert.equal(rehearseMachines(nodes, 'sky')[0].signal, 'sky/dry');
  assert.equal(rehearseMachines(nodes, 'stranger').length, 0);
});

test('machine menus follow the player and selected work on negative chunk boundaries', () => {
  const nodes = new Map([['bird', { json: { transform:{ p:[-65,0,1] }, meta:{ interactive:true, workId:'sky' } } }]]);
  assert.deepEqual(nearbyMachines(nodes, {mode:'walk',x:-63,z:0},{}), {target:'bird',chunks:['c_-2_0']});
  assert.deepEqual(nearbyMachines(nodes, {mode:'walk',x:15,z:22},{}).chunks, []);
  assert.equal(nearbyMachines(nodes, {mode:'build'}, {nodeId:'bird',workId:'sky'}).target, 'bird');
});
