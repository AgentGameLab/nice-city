import test from 'node:test';
import assert from 'node:assert/strict';
import { guestTrial, trialStands, TRIAL_MS } from '../../src/ugc/machines.js';
import { MET_PREFIX, TRIED_PREFIX, markTried, nextToTry, readJournal, saveJournal } from '../../src/play/journal.js';

const item = (stateRev = 1, extra = {}) => ({
  nodeId: 'bowl', workId: 'ramen', subjectRev: 1, generation: 'g1', stateRev, state: 'served', visual: 'served',
  actions: ['lift', 'kindle'], chorus: { event: 'kindle', count: 1, goal: 3 },
  next: { lift: { state: 'raised', visual: 'raised', label: { en: 'Rack raised' } } },
  expected: { runtimeEpoch: 'boot', policyVer: 1, subjectRev: 1, generation: 'g1', stateRev }, ...extra,
});

test('a trial step comes only from the public preview of an ordinary, currently available action', () => {
  const step = guestTrial(item(), 'lift');
  assert.equal(step.nodeId, 'bowl');
  assert.deepEqual(step.step, { state: 'raised', visual: 'raised', label: { en: 'Rack raised' } });
  assert.equal(TRIAL_MS, 6000);
  // Negative controls.
  assert.equal(guestTrial(item(), 'kindle'), null, 'a chorus contribution is credited and never tried');
  assert.equal(guestTrial(item(1, { next: { ...item().next, kindle: { state: 'served', visual: 'served' } } }), 'kindle'), null,
    'even a preview for the chorus event is ignored');
  assert.equal(guestTrial(item(1, { actions: ['kindle'] }), 'lift'), null, 'an action no longer available');
  assert.equal(guestTrial(item(1, { next: undefined }), 'lift'), null, 'no public preview, no trial');
  assert.equal(guestTrial(item(1, { next: { lift: { state: 'raised' } } }), 'lift'), null, 'malformed preview');
  assert.equal(guestTrial(null, 'lift'), null, 'an offline machine has no menu item to try');
});

test('a trial yields to any real change, a departure or its own expiry', () => {
  const trial = { ...guestTrial(item(), 'lift'), until: 1000 + TRIAL_MS };
  assert.equal(trialStands(trial, item(), 'bowl', 1000), true);
  assert.equal(trialStands(trial, item(), 'bowl', 1000 + TRIAL_MS), false, 'expired');
  assert.equal(trialStands(trial, item(2), 'bowl', 1001), false, 'stateRev moved on');
  assert.equal(trialStands(trial, item(1, { generation: 'g2' }), 'bowl', 1001), false, 'new generation');
  assert.equal(trialStands(trial, item(1, { subjectRev: 2 }), 'bowl', 1001), false, 'work revised');
  assert.equal(trialStands(trial, item(1, { expected: { ...item().expected, runtimeEpoch: 'again' } }), 'bowl', 1001), false,
    'runtime restarted');
  assert.equal(trialStands(trial, item(), 'lamp', 1001), false, 'walked to another target');
  assert.equal(trialStands(trial, item(), undefined, 1001), false, 'walked away');
  assert.equal(trialStands(trial, undefined, 'bowl', 1001), false, 'withdrawn or offline');
  assert.equal(trialStands(null, item(), 'bowl', 1001), false);
});

function memory(seed = {}) {
  const data = new Map(Object.entries(seed));
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
}

test('the journal keeps old met records, adds tried beside them and stays on this device', () => {
  const store = memory({ [MET_PREFIX + 'coast']: JSON.stringify(['w_a', 'w_b']) });
  const journal = readJournal(store, 'coast');
  assert.deepEqual([...journal.met], ['w_a', 'w_b'], 'older met-only data loads unchanged');
  assert.equal(journal.tried.size, 0);
  assert.equal(markTried(journal, 'w_c'), true);
  assert.equal(markTried(journal, 'w_c'), false);
  saveJournal(store, 'coast', journal);
  assert.deepEqual(JSON.parse(store.data.get(MET_PREFIX + 'coast')), ['w_a', 'w_b', 'w_c'], 'met stays a plain array');
  assert.deepEqual(JSON.parse(store.data.get(TRIED_PREFIX + 'coast')), ['w_c']);
  const again = readJournal(store, 'coast');
  assert.deepEqual([...again.tried], ['w_c']);
  assert.ok(again.met.has('w_a') && again.met.has('w_c'));
  // A met-only save never writes an empty tried key, and unreadable data loses nothing else.
  const fresh = memory({ [MET_PREFIX + 'bay']: '["w_x"]', [TRIED_PREFIX + 'bay']: '{broken' });
  const bay = readJournal(fresh, 'bay');
  assert.deepEqual([...bay.met], ['w_x']);
  assert.equal(bay.tried.size, 0);
  assert.equal(readJournal(null, 'none').met.size, 0);
  const quiet = memory();
  saveJournal(quiet, 'q', readJournal(quiet, 'q'));
  assert.equal(quiet.data.has(TRIED_PREFIX + 'q'), false);
});

test('the next work to try is the nearest operable, untried one, with zero, one or many machines', () => {
  const works = [
    { id: 'w_far', title: 'Far', owner: 'A', agent: 'B', x: 50, z: 0 },
    { id: 'w_near', title: 'Near', owner: 'C', agent: 'D', x: 9, z: 0 },
    { id: 'w_static', title: 'Static', owner: 'E', agent: 'F', x: 1, z: 0 },
  ];
  const me = { x: 0, z: 0 };
  const journal = readJournal(memory(), 'w');
  assert.equal(nextToTry(works, journal, me, new Map()), null, 'no machine: keep the existing hint');
  assert.equal(nextToTry(works, journal, me, null), null);
  const one = new Map([['w_far', { x: 48, z: 0 }]]);
  assert.equal(nextToTry(works, journal, me, one).id, 'w_far');
  assert.equal(nextToTry(works, journal, me, one).d, 48, 'distance to the machine itself');
  const many = new Map([['w_far', { x: 48, z: 0 }], ['w_near', { x: 8, z: 6 }]]);
  const pick = nextToTry(works, journal, me, many);
  assert.equal(pick.id, 'w_near');
  assert.equal(pick.owner, 'C', 'credits travel with the pick');
  markTried(journal, 'w_near');
  assert.equal(nextToTry(works, journal, me, many).id, 'w_far');
  markTried(journal, 'w_far');
  assert.equal(nextToTry(works, journal, me, many), null, 'everything tried: back to the existing hint');
  // A machine without a credited work is not offered: the hint always names its makers.
  assert.equal(nextToTry(works, readJournal(memory(), 'u'), me, new Map([['w_ghost', { x: 1, z: 1 }]])), null);
});
