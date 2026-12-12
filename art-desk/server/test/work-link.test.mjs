import test from 'node:test';
import assert from 'node:assert/strict';
import { workLink, resolveWorkLink, worldPrompt } from '../../src/ugc/work-link.js';

const node = (workId, subjectRev) => ({ json: { meta: { workId, subjectRev } } });
const parts = new Map([['x', node('first', 1)], ['y', node('second', 2)], ['z', node('second', 2)]]);
const link = new URL(workLink('coast', 'p_1_1', {
  workId: 'second', nodeId: 'z', subjectRev: 2, publishedRev: 9,
}, 'http://localhost:1234/?device_code=private#invitation'));

test('self-hosted public work links locate the right part across unrelated changes', () => {
  assert.equal(link.href, 'http://localhost:1234/?world=coast&plot=p_1_1&work=second&node=z&rev=9&v=2');
  assert.equal(resolveWorkLink(link.searchParams, parts, 13).status, 'current');
  assert.deepEqual(resolveWorkLink(link.searchParams, parts, 13).nodeIds, ['z']);
  assert.equal(resolveWorkLink(new URLSearchParams('plot=p_-1_2'), parts).status, 'plot');
  assert.equal(resolveWorkLink(new URLSearchParams('work=second&v=1'), parts).status, 'updated');
});

test('withdrawals never redirect to a neighbor, recycled id, or a stale parcel', () => {
  const next = new Map([['z', node('first', 3)]]);
  assert.deepEqual(resolveWorkLink(link.searchParams, next, 10), { status: 'missing' });
  next.set('new', node('second', 3));
  assert.deepEqual(resolveWorkLink(link.searchParams, next, 10).nodeIds, ['new']);
  assert.equal(resolveWorkLink(link.searchParams, next, 10).status, 'updated');
  for (const q of ['plot=p_1_1&work=', 'node=&plot=p_2_1', 'plot=p_1_1&node=nope']) {
    assert.equal(resolveWorkLink(new URLSearchParams(q), parts).status, 'missing');
  }
});

test('handoff carries the selected position, no template task', () => {
  const text = worldPrompt({ skill: 'https://example.org/skill.md', slug: 'bay', focus: { point: [1, 3, 5], workId: 'y' } });
  assert.match(text, /"point":\[1,3,5\]/);
  assert.doesNotMatch(text, /landmark|neon vehicle/);
  assert.match(text, /human owner/);
});
