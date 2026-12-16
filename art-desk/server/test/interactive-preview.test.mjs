import test from 'node:test';
import assert from 'node:assert/strict';
import { rehearseMachines } from '../../src/ugc/proposal.js';
import { mountMachines, nearbyMachines } from '../../src/ugc/machines.js';
import { getLang, setLang, t as translate } from '../../src/ugc/i18n.js';
import { msg } from '../../src/ugc/fluent.js';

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

async function signClient(t) {
  const saved = globalThis.document, lang = getLang();
  const element = () => ({
    children: [], dataset: {}, append(child) { this.children.push(child); },
    addEventListener(name, fn) { this[name] = fn; }, setAttribute() {}, remove() {},
    replaceChildren() { this.children.length = 0; },
  });
  const stage = element();
  globalThis.document = Object.assign(new EventTarget(), { createElement: element, getElementById: () => stage });
  let now = 2000, poll;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', callback => { poll = callback; return 1; });
  t.mock.method(globalThis, 'clearInterval', () => {});
  const item = stateRev => ({ nodeId:'sign', workId:'shore', subjectRev:1, generation:'coast', stateRev,
    visual: stateRev === 1 ? 'parked' : 'turned', state:'ready', actions:['turn'],
    expected:{ stateRev, subjectRev:1, generation:'coast', runtimeEpoch:'boot', policyVer:1 } });
  const scene = {
    user: { id:'one', displayName:'Wave' }, rev:1, item, posts:0, logins:0, acknowledgments:0, tried:[],
    get: () => Response.json({ items:[item(1)] }),
    post: () => Response.json({ item:item(2) }),
    async poll() { now += 1000; await poll(); },
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/act')) { scene.posts++; return scene.post(options); }
    return scene.get();
  });
  const nodes = new Map([['sign',{json:{transform:{p:[5,0,-8]},meta:{interactive:true,workId:'shore',subjectRev:1}}}]]);
  const client = mountMachines({
    nodes, slug:'coast', player:()=>({mode:'walk',x:5,z:-4}), focus:()=>null,
    revision:()=>scene.rev, authenticated:()=>!!scene.user, viewer:()=>scene.user,
    instrument:{intercept:()=>false, acknowledge:()=>scene.acknowledgments++},
    login:()=>scene.logins++, toast() {}, tried:item=>scene.tried.push(item.workId),
  });
  t.after(() => {
    client.dispose();
    if (saved === undefined) delete globalThis.document;
    else globalThis.document = saved;
    setLang(lang);
  });
  const [bar] = stage.children;
  await new Promise(setImmediate);
  return Object.assign(scene, { client, bar, feedback:()=>bar.children[0],
    button:()=>bar.children.find(child => child.dataset.event && child.dataset.event !== 'login'),
    signIn:()=>bar.children.find(child => child.dataset.event === 'login'),
    note:()=>bar.children.find(child => child.className === 'nc-machine-note') });
}

test('only an acknowledged local action names the operator; shared reads show the authoritative revision', async t => {
  const s = await signClient(t);
  for (const lang of ['zh-CN','ja','en']) {
    setLang(lang);
    await s.poll();
    assert.equal(s.feedback().textContent, translate('toast.liveSyncBadge') + ' · v1');
  }
  let finish;
  s.post = () => new Promise(resolve => { finish = resolve; });
  const pending = s.button().click();
  assert.equal(s.feedback().dataset.status, 'pending');
  assert.equal(s.feedback().textContent, msg(getLang(), 'ui-wait'));
  assert.equal(s.button().disabled, true);
  await s.button().click();
  assert.equal(s.posts, 1);
  assert.ok(s.client.signals.has('shore/parked'));
  finish(Response.json({ item:s.item(2) }));
  await pending;
  await new Promise(setImmediate); // the immediate poll still serves the old cache entry
  assert.equal(s.feedback().dataset.status, 'applied');
  assert.match(s.feedback().textContent, /Wave.*v2/);
  assert.ok(s.client.signals.has('shore/turned'));
  assert.equal(s.acknowledgments, 1);
  s.get = () => Response.json({ items:[s.item(3)] });
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.match(s.feedback().textContent, /v3/);
  assert.doesNotMatch(s.feedback().textContent, /Wave/);
  s.get = () => Response.json({ items:[] });
  await s.poll();
  assert.equal(s.bar.hidden, true);
  assert.equal(s.client.signals.size, 0);
});

test('unreachable machine falls back to static with no actionable stale menu; reconnect is not a new action', async t => {
  const s = await signClient(t);
  await s.button().click();
  await new Promise(setImmediate);
  const old = s.button();
  s.get = () => { throw new Error('offline'); };
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'offline');
  assert.ok(s.feedback().textContent.includes(translate('machine.error')));
  assert.equal(s.client.signals.size, 0);
  assert.equal(s.client.visible.size, 0);
  assert.equal(s.button(), undefined);
  await old.click();
  assert.equal(s.posts, 1);
  s.get = () => Response.json({ items:[s.item(2)] });
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.equal(s.acknowledgments, 1);
  assert.ok(s.client.signals.has('shore/turned'));
  s.get = () => Response.json({ok:false}, {status:403});
  await s.poll();
  assert.equal(s.bar.hidden, true);
  assert.equal(s.client.visible.size, 0);
});

test('a cached response after disconnect cannot re-enable a stale action on the same machine', async t => {
  const s = await signClient(t);
  s.get = () => { throw new Error('offline'); };
  await s.button().click();
  await new Promise(setImmediate);
  assert.equal(s.feedback().dataset.status, 'offline');
  await s.poll();
  s.get = () => Response.json({ items:[s.item(1)] });
  await s.poll();
  assert.equal(s.button(), undefined);
  assert.equal(s.client.visible.size, 0);
  assert.equal(s.client.knownVersion('sign'), 2, 'a late pose still compares against the last accepted version');
  assert.equal(s.feedback().dataset.status, 'offline');
  s.get = () => Response.json({ items:[s.item(2)] });
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.match(s.feedback().textContent, /v2/);
  assert.ok(s.button());
  assert.equal(s.client.knownVersion('sign'), 2);
  s.get = () => Response.json({ ok:false }, {status:503});
  await s.poll();
  const restarted = s.item(1);
  restarted.expected.runtimeEpoch = 'restart';
  s.get = () => Response.json({ items:[restarted] });
  await s.poll();
  assert.match(s.feedback().textContent, /v1/);
  assert.ok(s.button());
});

test('changing session or publication while awaiting the server discards local attribution and retries', async t => {
  const s = await signClient(t);
  s.post = () => { s.user = null; throw new Error('disconnected'); };
  await s.button().click();
  await new Promise(setImmediate);
  assert.equal(s.posts, 1);
  assert.equal(s.acknowledgments, 0);
  assert.equal(s.feedback().dataset.status, 'synced');
  await s.button().click();
  assert.equal(s.logins, 0, 'a visitor is never sent to sign in by pressing an action');
  assert.equal(s.note().textContent, msg(getLang(), 'machine-trial-login'));
  s.signIn().click();
  assert.equal(s.logins, 1);
  s.user = {id:'two',displayName:'River'};
  s.post = () => { s.rev++; return Response.json({item:s.item(2)}); };
  await s.button().click();
  await new Promise(setImmediate);
  assert.equal(s.acknowledgments, 0);
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.ok(s.client.signals.has('shore/parked'));
});

test('a new viewer and a restarted world cannot inherit a local receipt or a higher old revision', async t => {
  const s = await signClient(t);
  await s.button().click();
  await new Promise(setImmediate);
  assert.equal(s.feedback().dataset.status, 'applied');
  assert.deepEqual(s.tried, ['shore'], 'an accepted action counts as tried in the local journal');
  s.user = {id:'two', displayName:'River'};
  s.get = () => Response.json({ items:[s.item(2)] });
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.doesNotMatch(s.feedback().textContent, /Wave|River/);
  const restarted = s.item(1);
  restarted.expected.runtimeEpoch = 'new-boot';
  s.get = () => Response.json({items:[restarted]});
  await s.poll();
  assert.match(s.feedback().textContent, /v1/);
  assert.ok(s.client.signals.has('shore/parked'));
  s.get = () => Response.json({ok:false}, {status:503});
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'offline');
  assert.equal(s.button(), undefined);
  s.get = () => Response.json({ok:false}, {status:404});
  await s.poll();
  assert.equal(s.bar.hidden, true);
});

// A visitor's local trial: same signal path and labels, no request, and it yields to anything real.
function trialItem(s, stateRev, extra = {}) {
  return { ...s.item(stateRev), next:{ turn:{ state:'spun', visual:'spun', label:{ en:'Spun', 'zh-CN':'转起来了', ja:'回った' } } }, ...extra };
}
async function guest(t) {
  const s = await signClient(t);
  let clock = 50_000;
  t.mock.method(performance, 'now', () => clock);
  s.user = null;
  s.get = () => Response.json({ items:[trialItem(s, 1)] });
  await s.poll();
  return Object.assign(s, { wait(ms) { clock += ms; } });
}

test('a signed-out visitor tries an ordinary action locally for about six seconds without writing', async t => {
  const s = await guest(t);
  setLang('zh-CN');
  await s.button().click();
  assert.equal(s.posts, 0);
  assert.equal(s.logins, 0);
  assert.deepEqual(s.tried, ['shore']);
  assert.equal(s.feedback().dataset.status, 'trial');
  assert.equal(s.feedback().textContent, msg('zh-CN', 'machine-trial-active'));
  assert.ok(s.bar.children.some(c => c.textContent?.endsWith('转起来了')), 'the target state label is shown');
  assert.ok(s.client.signals.has('shore/spun'));
  assert.equal(s.client.signals.has('shore/parked'), false);
  assert.equal(s.button(), undefined, 'nothing to press while the unsaved step shows');
  assert.equal(s.client.visible.get('sign').stateRev, 1, 'the shared read model is untouched');
  assert.equal(s.client.knownVersion('sign'), 1);
  s.wait(5000);
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'trial');
  s.wait(1001);
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.ok(s.client.signals.has('shore/parked'));
  assert.equal(s.client.signals.has('shore/spun'), false);
  assert.equal(s.note().textContent, msg('zh-CN', 'machine-trial-saved'));
  s.signIn().click();
  assert.equal(s.logins, 1);
  await s.button().click();
  assert.equal(s.feedback().dataset.status, 'trial', 'a visitor can try again');
  assert.equal(s.posts, 0);
});

test('a real step, an instance change or going offline ends a trial at once with no residue', async t => {
  const s = await guest(t);
  await s.button().click();
  s.get = () => Response.json({ items:[trialItem(s, 2)] });
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.match(s.feedback().textContent, /v2/);
  assert.ok(s.client.signals.has('shore/turned'));
  assert.equal(s.client.signals.has('shore/spun'), false);

  await s.button().click();
  const restarted = trialItem(s, 2);
  restarted.expected = { ...restarted.expected, runtimeEpoch:'restart' };
  s.get = () => Response.json({ items:[restarted] });
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.equal(s.client.signals.has('shore/spun'), false);

  await s.button().click();
  s.rev++;
  await s.poll();
  assert.equal(s.client.signals.has('shore/spun'), false, 'a new publication ends the trial');
  s.get = () => Response.json({ items:[trialItem(s, 2)] });
  await s.poll();
  await s.button().click();
  s.get = () => { throw new Error('offline'); };
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'offline');
  assert.equal(s.client.signals.size, 0);
  assert.equal(s.button(), undefined, 'an offline machine offers no trial');
  assert.equal(s.posts, 0);
});

test('signing in during a trial shows the real state, and a chorus contribution is never tried', async t => {
  const s = await guest(t);
  await s.button().click();
  s.user = { id:'one', displayName:'Wave' };
  await s.poll();
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.equal(s.note(), undefined);
  assert.equal(s.client.signals.has('shore/spun'), false);

  s.user = null;
  const chorus = trialItem(s, 1, { actions:['turn','kindle'], chorus:{ event:'kindle', count:2, goal:7 } });
  s.get = () => Response.json({ items:[chorus] });
  await s.poll();
  const kindle = s.bar.children.find(c => c.dataset.event === 'kindle');
  await kindle.click();
  assert.equal(s.posts, 0);
  assert.equal(s.logins, 0);
  assert.equal(s.feedback().dataset.status, 'synced');
  assert.equal(s.note().textContent, msg(getLang(), 'machine-trial-chorus'));
  assert.equal(s.client.signals.has('shore/spun'), false);
  assert.deepEqual(s.tried, ['shore']);
  s.signIn().click();
  assert.equal(s.logins, 1);
});
