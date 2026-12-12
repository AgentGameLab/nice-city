import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createUgcStore, canonicalHash } from '../lib/ugc-store.mjs';
import { canApplyGuestbookProposal, mountPlotHud, parseGuestbookProposal } from '../../src/ugc/plot-hud.js';

const worldSlug = 'guestbook', workId = 'exhibit';
const ops = [{ op: 'patch', id: 'lamp', patch: { name: '夕陽' } }];
const source = JSON.stringify({ ops });

test('guestbook requires a full single-work operations file and rejects supplied authority', () => {
  assert.deepEqual(parseGuestbookProposal(source, workId), { ops });
  for (const bad of ['{', 'a'.repeat(64), JSON.stringify({ proposedDiffHash: canonicalHash({ ops }) }),
    JSON.stringify(ops), JSON.stringify({ ops, collabGrantId: 'foreign' }), '{"ops":[]}',
    JSON.stringify({ ops: [{ op: 'patch', id: 'lamp' }] }),
    JSON.stringify({ ops: [{ op: 'add', node: { id: 'new', kind: 'box', meta: { workId: 'other' } } }] }),
    JSON.stringify({ ops: [{ op: 'patch', id: 'lamp', patch: { script: 'run' } }] }),
    JSON.stringify({ ops: Array(129).fill(ops[0]) }), ' '.repeat(262144) + source]) {
    assert.equal(parseGuestbookProposal(bad, workId), null);
  }
});

test('only the signed-in human applicant may see an active approval of this version by this owner', () => {
  const me = { authenticated: true, principalKind: 'human', user: { id: 'visitor' } };
  const work = { workId, ownerId: 'artist', subjectRev: 2 };
  const approval = { id: 'proposal', worldSlug, workId, status: 'approved', kind: 'collab_request', canApprove: false,
    authorId: 'visitor', authorKind: 'human', approvedByOwnerId: 'artist', used: false, hasPreview: true,
    collabGrantId: 'grant', baseSubjectRev: 2, proposedDiffHash: canonicalHash({ ops }),
    grantExpiresAt: new Date(Date.now() + 60000).toISOString() };
  assert.equal(canApplyGuestbookProposal(approval, work, worldSlug, me), true);
  for (const diff of [{ authorKind: 'agent' }, { authorId: 'other' }, { status: 'revoked' }, { status: 'open' },
    { approvedByOwnerId: 'another' }, { approvedByOwnerId: null }, { worldSlug: 'elsewhere' }, { workId: 'other' },
    { baseSubjectRev: 1 }, { hasPreview: false }, { canApprove: true }, { grantExpiresAt: new Date(0).toISOString() },
    { used: true }, { used: undefined }, { collabGrantId: null }, { proposedDiffHash: '' }]) {
    assert.equal(canApplyGuestbookProposal({ ...approval, ...diff }, work, worldSlug, me), false, Object.keys(diff)[0]);
  }
  for (const session of [null, { ...me, authenticated: false }, { ...me, principalKind: 'agent' },
    { ...me, user: { id: 'artist' } }]) assert.equal(canApplyGuestbookProposal(approval, work, worldSlug, session), false);
});

function element() {
  const children = new Map();
  return {
    dataset: {}, style: {}, parentElement: {}, events: {}, value: '',
    querySelector(selector) {
      if (!children.has(selector)) children.set(selector, element());
      return children.get(selector);
    },
    addEventListener(name, handler) { this.events[name] = handler; },
    getAttribute(name) { return this[name]; },
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { delete this[name]; },
    append() {}, appendChild() {}, focus() {}, remove() {},
  };
}

test('guestbook submits a previewable proposal and requires fresh manual confirmation before a one-time commit', async t => {
  const store = createUgcStore({ allowDemoLogin: true, privateBetaLock: false });
  const login = userId => store.resolvePrincipalFromToken(store.demoLogin({ userId }).token);
  const owner = login('artist'), visitor = login('visitor');
  store.createWorld({ slug: worldSlug, mode: 'open', ownerUserId: owner.userId });
  const node = { id: 'lamp', kind: 'box', meta: { workId }, transform: { p: [6, 15, 6] } };
  store.commitOps({ worldSlug, principal: owner, requestId: 'install', ops: [{ op: 'add', node }] });
  const runtime = { nodes: new Map([['lamp', { json: { ...node, meta: { workId, subjectRev: 1,
    attribution: { ownerId: owner.userId } } } }]]) };
  const writes = [];
  const request = { worldSlug, workId, principal: visitor };
  const list = () => store.listWorkComments({ ...request, all: true });
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('/auth/me')) return Response.json({ authenticated: true, principalKind: 'human', user: visitor.user });
    if (url.endsWith('/comments?all=1')) return Response.json(list());
    if (!opts.body) return Response.json({});
    const body = JSON.parse(opts.body);
    writes.push(body);
    if (url.endsWith('/comments?compact=1')) return Response.json(store.createWorkComment({ ...request, ...body }));
    if (url.endsWith('/commits?compact=1')) return Response.json(store.commitOps({ ...request, ...body }));
    throw new Error('Unexpected write');
  });
  const previous = { document: globalThis.document, window: globalThis.window };
  globalThis.document = { createElement: element };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  const hud = mountPlotHud({ worldSlug, runtime, mountEl: element(), isAuthenticated: () => true });
  t.after(() => {
    hud.destroy();
    Object.assign(globalThis, previous);
  });
  const form = hud.el.querySelector('[data-el="gb-form"]');
  const board = hud.el.querySelector('[data-el="gb-body"]');
  const draft = form.querySelector('[name="proposal"]');
  const file = form.querySelector('[name="proposalFile"]');
  const click = dataset => ({ target: { closest: () => ({ dataset }) } });
  const submit = () => form.events.submit({ preventDefault() {} });
  hud.openWork(workId);
  await setImmediate();
  form.events.click(click({ kind: 'collab_request' }));
  form.querySelector('textarea').value = 'Rename the lamp';
  draft.value = source;
  await submit();
  assert.deepEqual(writes, [{ kind: 'collab_request', body: 'Rename the lamp', proposedDiff: { ops } }]);
  const decision = { worldSlug, principal: owner, commentId: list().items[0].id };
  assert.deepEqual(store.previewWorkComment(decision).ops, ops);
  const { collabGrant } = store.approveWorkComment({ ...decision, decision: 'approved' });
  hud.openWork(workId);
  await setImmediate();
  assert.match(board.innerHTML, /data-gbact="apply-collab"/);
  assert.equal(board.innerHTML.includes(collabGrant.id), false);
  await board.events.click(click({ gbact: 'apply-collab', commentId: decision.commentId }));
  assert.equal(draft.value, '');
  draft.value = source.replace('夕陽', 'other');
  await submit();
  file.files = [new Blob([JSON.stringify({ ops: [{ patch: ops[0].patch, id: 'lamp', op: 'patch' }] })])];
  await file.events.change();
  assert.equal(writes.length, 1);
  await submit();
  assert.deepEqual(writes[1], { ops, collabGrantId: collabGrant.id, requestId: 'guestbook-' + decision.commentId });
  assert.equal(list().items[0].used, true);
  assert.doesNotMatch(board.innerHTML, /data-gbact="apply-collab"/);
});
