import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalHash, createUgcStore } from '../lib/ugc-store.mjs';

function setup() {
  const store = createUgcStore({ allowDemoLogin: true, privateBetaLock: false });
  const human = userId => store.resolvePrincipalFromToken(store.demoLogin({ userId }).token);
  const host = human('team-host'), member = human('member'), other = human('guest');
  const worldSlug = 'team-space';
  store.createWorld({ mode: 'team', slug: worldSlug, ownerUserId: host.userId });
  const { inviteCode } = store.createTeamInvite({ worldSlug, ownerUserId: host.userId });
  for (const person of [member, other]) store.redeemTeamInvite({ worldSlug, inviteCode, userId: person.userId });
  let seq = 0;
  const commit = (principal, ops, extras) => store.commitOps({
    worldSlug, principal, requestId: `r${++seq}`, ops, ...extras,
  });
  const preview = (principal, commitId) => store.previewRevert({ worldSlug, principal, commitId });
  const undo = (principal, previewHash) => store.applyRevert({ worldSlug, principal, previewHash });
  const add = id => ({ op: 'add', node: { id, kind: 'box', meta: { workId: 'studio' }, transform: { p: [2, 0, 2] } } });
  const original = commit(member, [add('first')]);
  const propose = (principal, detail) => store.createWorkComment({
    worldSlug, workId: 'studio', principal, kind: 'collab_request', body: 'Proposed edit', ...detail,
  });
  const decide = (commentId, detail) => store.approveWorkComment({ worldSlug, principal: member, commentId, ...detail });
  return { store, worldSlug, host, member, other, commit, preview, undo, original, propose, decide, add };
}
const denied = { code: 'REVERT_ACCESS_DENIED' };

test('team management conveys no authority to preview or execute a member’s compensation', () => {
  const { host, member, other, preview, undo, original, commit } = setup();
  const { previewHash, compensatingOps } = preview(member, original.commitId);
  for (const stranger of [host, other]) {
    assert.throws(() => preview(stranger, original.commitId), denied);
    assert.throws(() => undo(stranger, previewHash), denied);
    assert.throws(() => commit(stranger, compensatingOps, { authorizedRevert: true }),
      { code: 'WORK_EDIT_REQUIRES_APPROVAL' });
  }
  // A caller cannot mutate server-side compensation through the preview response.
  compensatingOps[0].id = 'different';
  const done = undo(member, previewHash);
  assert.equal(done.ops[0].id, 'first');
  assert.equal(undo(member, previewHash).commitId, done.commitId);
});

test('the work owner can undo a guest’s approved deletion even when the last node is gone', () => {
  const { host, member, other, preview, undo, propose, decide, commit } = setup();
  const ops = [{ op: 'remove', id: 'first' }];
  const { id } = propose(other, { proposedDiff: { ops } });
  for (const decision of [undefined, null, '', false]) {
    assert.throws(() => decide(id, { decision }), { code: 'INVALID_DECISION' });
  }
  const { collabGrant } = decide(id, { decision: 'approved' });
  const changed = commit(other, ops, { collabGrantId: collabGrant.id });
  const { previewHash } = preview(member, changed.commitId);
  for (const stranger of [host, other]) {
    assert.throws(() => preview(stranger, changed.commitId), denied);
    assert.throws(() => undo(stranger, previewHash), denied);
  }
  assert.equal(undo(member, previewHash).ops[0].node.meta.workId, 'studio');
});

test('hash-only legacy proposals require the exact complete SHA-256 and reviewed operations', () => {
  const { member, other, add, propose, decide, commit, preview, undo } = setup();
  const ops = [add('lamp')];
  const proposedDiffHash = canonicalHash({ ops });
  for (const n of [16, 32, 63]) {
    assert.throws(() => propose(other, { proposedDiffHash: proposedDiffHash.slice(0, n) }),
      { code: 'MISSING_PROPOSED_DIFF_HASH' });
  }
  assert.throws(() => propose(other, { proposedDiffHash, proposedDiff: { ops: [add('other')] } }),
    { code: 'COLLAB_OPS_REQUIRED' });
  const { id } = propose(other, { proposedDiffHash });
  assert.throws(() => decide(id, { decision: 'approved' }), { code: 'COLLAB_OPS_REQUIRED' });
  const { collabGrant } = decide(id, { decision: 'approved', proposedDiff: { ops } });
  const changed = commit(other, ops, { collabGrantId: collabGrant.id });
  const { previewHash } = preview(member, changed.commitId);
  assert.throws(() => undo(other, previewHash), denied);
  assert.equal(undo(member, previewHash).ops[0].id, 'lamp');
});

test('team membership is checked again between preview and execution', () => {
  const { host, member, store, worldSlug, preview, undo, original } = setup();
  const { previewHash } = preview(member, original.commitId);
  store.revokeTeamMember({ worldSlug, ownerUserId: host.userId, targetUserId: member.userId });
  assert.throws(() => undo(member, previewHash), { code: 'WORLD_ACCESS_DENIED' });
});
