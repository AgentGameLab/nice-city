import test from 'node:test';
import assert from 'node:assert/strict';
import { mapEntries, pickMap, checkVisits } from '../../src/ugc/live-map.js';

const piece = (id, workId, x, rev = 1) => ({
  id, kind: 'box', name: 'private name excluded', transform: { p: [x, 0, 0] },
  meta: { workId, subjectRev: rev, attribution: { ownerId: 'secret' } },
});
const entries = (...nodes) => mapEntries({ nodes });

test('map selects distinct real works and empty ground using the same scale', () => {
  const frame = { x: 0, z: 0, ...entries(piece('a', 'one', -30), piece('b', 'two', 30), piece('c', 'one', -26)) };
  assert.equal(frame.works.size, 2);
  assert.deepEqual(pickMap(frame, 58, 112), { nodeIds: ['a'] });
  assert.deepEqual(pickMap(frame, 166, 112), { nodeIds: ['b'] });
  assert.deepEqual(pickMap(frame, 112, 94), { x: 0, z: -10 });
  assert.equal(entries().works.size, 0);
  assert.equal(entries({ ...piece('a', 'one', 4), overrides: { visible: false } }).works.size, 0);
});

test('local changes only follow visited public works and prune removed or invalid versions', () => {
  const map = new Map();
  const storage = { getItem: k => map.get(k), setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
  const { works } = entries(piece('n', 'one', 42), piece('other', 'two', -5));
  const check = id => checkVisits(storage, 'bay', works, works.get(id));
  assert.equal(check(), undefined);
  assert.equal(map.size, 0);
  check('one');
  assert.doesNotMatch([...map.values()][0], /42|secret|private name|two/);
  works.get('two').rev++;
  assert.equal(check(), undefined);
  works.get('one').rev++;
  assert.equal(checkVisits(storage, 'another', works), undefined);
  assert.equal(check().workId, 'one');
  assert.equal(check(), undefined);
  check('one');
  works.delete('one');
  assert.equal(check(), undefined);
  assert.equal(map.size, 0);
  assert.doesNotThrow(() => checkVisits({getItem() { throw Error('blocked'); }}, 'bay', works));
});
