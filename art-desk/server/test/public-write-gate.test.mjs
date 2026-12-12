import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createUgcStore } from '../lib/ugc-store.mjs';

const worldSlug = 'build-budget';
function setup() {
  const store = createUgcStore({ allowDemoLogin: true, privateBetaLock: false });
  const login = userId => store.resolvePrincipalFromToken(store.demoLogin({ userId }).token);
  const owner = login('builder'), visitor = login('neighbor');
  store.createWorld({ slug: worldSlug, mode: 'open', ownerUserId: owner.userId });
  let seq = 0;
  const commit = (ops, principal = owner, collabGrantId = null) => store.commitOps({
    worldSlug, principal, requestId: `batch_${++seq}`, ops, collabGrantId,
  });
  return { store, owner, visitor, commit };
}
const box = (id, x = 6, workId = 'display') => ({ op: 'add', node: {
  id, kind: 'box', transform: { p: [x, 15, 6] }, meta: { workId },
} });
const patch = (id, patch) => ({ op: 'patch', id, patch });

test('public writes check final cell and chunk budgets across commits, including replacements', () => {
  const { commit } = setup();
  const batch = (count, x, prefix) => Array.from({ length: count }, (_, i) => box(prefix + i, x));
  commit(batch(19, 6, 'b'));
  assert.throws(() => commit([box('last'), box('over')]), { code: 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED' });
  commit([box('last')]);
  commit([box('replacement'), { op: 'remove', id: 'last' }]);
  assert.throws(() => commit([box('over')]), { code: 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED' });
  for (const x of [22, 38, 54]) commit(batch(20, x, `row${x}_`));
  const extra = box('next');
  extra.node.transform.p[2] = 23;
  assert.throws(() => commit([extra]), { code: 'CHUNK_DRAW_CALL_LIMIT_EXCEEDED' });
});

test('only local registered assets and declarative behaviors enter the public world', () => {
  const { commit } = setup();
  const item = box('asset');
  item.node.kind = 'asset';
  item.node.params = { asset: 'kaykit-city/base' };
  commit([item]);
  assert.throws(() => commit([patch('asset', { params: { asset: '../other' } })]), { code: 'FORBIDDEN_ASSET_REFERENCE' });
  assert.throws(() => commit([patch('asset', { params: { asset: 'unknown' } })]), { code: 'UNKNOWN_ASSET_REFERENCE' });
  assert.throws(() => commit([patch('asset', { overrides: { pbrMaps: { url: 'https://example.invalid' } } })]),
    { code: 'FORBIDDEN_ASSET_REFERENCE' });
  assert.throws(() => commit([patch('asset', { meta: { behaviors: [{ type: 'jump_pad', boostY: 70 }] } })]),
    { code: 'INVALID_BEHAVIOR_PARAM' });
});

test('budget changes after approval cannot consume a grant or partially install a remix', () => {
  const { store, owner, visitor, commit } = setup();
  store.claimParcel({ worldSlug, principal: owner, gx: 0, gz: 0 });
  store.claimParcel({ worldSlug, principal: visitor, gx: 1, gz: 0 });
  const original = box('original');
  original.node.meta.allowRemix = true;
  commit([original]);
  const ops = [box('helper')];
  const comment = store.createWorkComment({ worldSlug, principal: visitor, workId: 'display',
    body: 'Add one', kind: 'collab_request', proposedDiff: { ops } });
  const { collabGrant } = store.approveWorkComment({ worldSlug, principal: owner, commentId: comment.id, decision: 'approved' });
  commit(Array.from({ length: 19 }, (_, i) => box(`neighbor${i}`, 5, 'neighbor')));
  assert.throws(() => commit(ops, visitor, collabGrant.id), { code: 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED' });
  commit([{ op: 'remove', id: 'neighbor0' }]);
  commit(ops, visitor, collabGrant.id);
  commit(Array.from({ length: 19 }, (_, i) => box(`filler${i}`, 21, 'filler')), visitor);
  const remix = () => store.remixWork({ worldSlug, workId: 'display', principal: visitor,
    targetWorldSlug: worldSlug, targetParcelId: 'p_1_0' });
  assert.throws(remix, { code: 'PARCEL_DRAW_CALL_LIMIT_EXCEEDED' });
  commit([box('still_free', 23, 'filler')], visitor);
});

test('claims, actual node ownership, and signed proposal target survive partial updates', () => {
  const { store, owner, visitor, commit } = setup();
  store.claimParcel({ worldSlug, principal: owner, gx: 0, gz: 0 });
  store.claimParcel({ worldSlug, principal: visitor, gx: 1, gz: 0 });
  commit([box('a'), box('b')]);
  assert.throws(() => commit([box('foreign', 6, 'other')], visitor), { code: 'PARCEL_EDIT_FORBIDDEN' });
  assert.throws(() => commit([patch('a', { transform: { p: [23, 15, 5] } })]), { code: 'PARCEL_EDIT_FORBIDDEN' });
  assert.throws(() => commit([{ ...patch('a', { name: 'x' }), nodeId: 'b' }]), { code: 'INVALID_OP_ID' });
  const submit = ops => ({ worldSlug, principal: owner, commentId: store.createWorkComment({
    worldSlug, principal: visitor, workId: 'display', body: 'Revise', kind: 'collab_request', proposedDiff: { ops },
  }).id });
  const bad = submit([patch('a', { meta: { attribution: { ownerId: visitor.userId } } })]);
  assert.throws(() => store.previewWorkComment(bad), { code: 'WORK_BINDING_IMMUTABLE' });
  assert.throws(() => store.approveWorkComment({ ...bad, decision: 'approved' }), { code: 'WORK_BINDING_IMMUTABLE' });
  const ops = [patch('a', { name: 'Updated' })];
  const accepted = store.approveWorkComment({ ...submit(ops), decision: 'approved' });
  commit([patch('b', { name: 'New revision' })]);
  assert.throws(() => commit(ops, visitor, accepted.collabGrant.id), { code: 'COLLAB_BASE_CHANGED' });
  const loose = box('loose', 40);
  delete loose.node.meta;
  commit([loose]);
  assert.throws(() => commit([patch('loose', { name: 'x' })], visitor), { code: 'WORK_EDIT_REQUIRES_APPROVAL' });
});
