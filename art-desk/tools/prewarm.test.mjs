// 空闲预热单元测试：不依赖浏览器与 GPU。render context 部分直接用 vendor three 的
// RenderContexts 源码（截取后求值），保证适配器与当前 vendor 的键格式一致。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  observedContextDepth, compileInContext, meshSignature, rootSignatures, planWarm, createWarmScheduler,
} from '../src/render/prewarm.js';

const here = dirname(fileURLToPath(import.meta.url));
const vendor = readFileSync(join(here, '../vendor/three/build/three.webgpu.js'), 'utf8');

function vendorRenderContexts() {
  const start = vendor.indexOf('class RenderContexts {');
  const end = vendor.indexOf('const _size$3', start);
  assert.ok(start > 0 && end > start, 'vendor RenderContexts class not found');
  let ids = 0;
  class RenderContext { constructor() { this.id = ++ids; this.mrt = null; this.textures = null; } }
  // eslint-disable-next-line no-new-func
  return new Function('RenderContext', vendor.slice(start, end) + '\nreturn RenderContexts;')(RenderContext);
}
const RenderContexts = vendorRenderContexts();

function target(count = 2, extra = {}) {
  const textures = Array.from({ length: count }, (_, i) => ({ id: i, format: 1023, type: 1016 }));
  return { texture: textures[0], textures, samples: 4, depthBuffer: true, stencilBuffer: false, ...extra };
}
function fakeRenderer() {
  const renderer = { getClearDepth: () => 1, getClearStencil: () => 0 };
  renderer._renderContexts = new RenderContexts(renderer);
  return renderer;
}
// 模拟一次真实出图：在 callDepth 处取 context，并像 vendor 一样挂上 target 的纹理。
function liveRender(renderer, rt, mrt, depth) {
  const ctx = renderer._renderContexts.get(rt, mrt, depth);
  ctx.textures = rt.textures;
  return ctx;
}
// 模拟 compileAsync 的同步段：两个参数取 context。
const compileLike = (renderer, rt, mrt) => () => {
  const ctx = renderer._renderContexts.get(rt, mrt);
  return Promise.resolve(ctx);
};

test('vendor contract: compileAsync uses the two-argument context except for an explicit first view', async () => {
  const body = vendor.slice(vendor.indexOf('async compileAsync( scene, camera, targetScene = null'));
  const head = body.slice(0, body.indexOf('this._renderContexts.get('));
  assert.ok(head.length > 0 && head.length < 4000, 'compileAsync must select the context before collecting visible meshes');
  // 同步段只有未初始化时的 await init，之后才取 context；适配器靠这个在同步临界区内生效。
  assert.deepEqual(head.match(/await /g), ['await ']);
  assert.match(head, /if \( this\._initialized === false \) await this\.init\(\);/);
  assert.match(vendor, /const renderContext = this\._renderContexts\.get\( renderTarget, this\._mrt, this\._callDepth \);/);
  assert.match(vendor, /cacheKey \+= this\.context\.id \+ ',';/);

  // Exercise the actual lookup, including its arity and synchronous timing.
  const { Renderer } = await import('../vendor/three/build/three.webgpu.js');
  const rt = target(), mrt = { id: 42 }, stop = new Error('context observed');
  for (const [options, depth] of [
    [undefined], [{ callDepth: 2 }], [{ firstView: true, callDepth: -1 }],
    [{ firstView: true, callDepth: 0 }, 0], [{ firstView: true, callDepth: 2 }, 2],
  ]) {
    const calls = [];
    const renderer = {
      _initialized: true, shadowMap: {}, xr: {}, _nodes: { nodeFrame: {} }, _renderTarget: rt, _mrt: mrt,
      _renderContexts: { get(...args) { calls.push(args); throw stop; } },
    };
    const pending = Renderer.prototype.compileAsync.call(renderer, { isScene: true }, {}, null, null, options);
    const synchronous = calls.length;
    await assert.rejects(pending, error => error === stop);
    assert.equal(synchronous, 1);
    assert.deepEqual(calls, [depth === undefined ? [rt, mrt] : [rt, mrt, depth]]);
  }
});

test('finds the depth the live world pass used, by target and MRT', () => {
  const r = fakeRenderer();
  const rt = target();
  const mrt = { id: 77 };
  const live = liveRender(r, rt, mrt, 2);
  assert.equal(observedContextDepth(r, rt, mrt), 2);
  const { promise, depth, matched } = compileInContext(r, rt, mrt, compileLike(r, rt, mrt));
  assert.equal(depth, 2);
  assert.equal(matched, true);
  return promise.then(ctx => {
    assert.equal(ctx, live, 'warm-up compiled against the same render context as the live pass');
    assert.equal(Object.hasOwn(r._renderContexts, 'get'), false, 'instance patch removed');
    assert.notEqual(r._renderContexts.get(rt, mrt), live, 'later default lookups are untouched');
  });
});

test('depth is read, never hardcoded', () => {
  for (const d of [1, 3, 5]) {
    const r = fakeRenderer();
    const rt = target();
    const mrt = { id: 9 };
    liveRender(r, rt, mrt, d);
    assert.equal(observedContextDepth(r, rt, mrt), d);
  }
});

test('falls back to the default context when nothing matches', () => {
  const r = fakeRenderer();
  const rt = target();
  const mrt = { id: 1 };
  // 从没真实出过图
  let out = compileInContext(r, rt, mrt, compileLike(r, rt, mrt));
  assert.equal(out.depth, null);
  assert.equal(out.matched, false);
  // 别的 MRT 出过图
  liveRender(r, rt, { id: 2 }, 2);
  assert.equal(observedContextDepth(r, rt, mrt), null);
  // 同格式另一个 target 最后用了这个键
  const other = target();
  liveRender(r, other, mrt, 2);
  assert.equal(observedContextDepth(r, rt, mrt), null);
  // 旧 renderer / 非 WebGPU：没有 context 表
  out = compileInContext({}, rt, mrt, () => Promise.resolve('plain'));
  assert.equal(out.depth, null);
  assert.equal(observedContextDepth(null, rt, mrt), null);
  assert.equal(observedContextDepth(r, null, mrt), null);
});

test('ambiguous depths degrade to the default behaviour', () => {
  const r = fakeRenderer();
  const rt = target();
  const mrt = { id: 5 };
  liveRender(r, rt, mrt, 1);
  liveRender(r, rt, mrt, 2);
  assert.equal(observedContextDepth(r, rt, mrt), null);
});

test('explicit depths and other targets pass through the critical section unchanged', () => {
  const r = fakeRenderer();
  const rt = target();
  const mrt = { id: 3 };
  liveRender(r, rt, mrt, 2);
  const other = target(1);
  const seen = [];
  compileInContext(r, rt, mrt, () => {
    seen.push(r._renderContexts.get(rt, mrt, -1));
    seen.push(r._renderContexts.get(other, null));
    return Promise.resolve();
  });
  assert.equal(seen[0], r._renderContexts.get(rt, mrt, -1));
  assert.equal(seen[1], r._renderContexts.get(other, null, 0));
});

test('restores immediately even when compile throws, and when it resolves later', async () => {
  const r = fakeRenderer();
  const rt = target();
  const mrt = { id: 4 };
  liveRender(r, rt, mrt, 2);
  assert.throws(() => compileInContext(r, rt, mrt, () => { throw new Error('boom'); }), /boom/);
  assert.equal(Object.hasOwn(r._renderContexts, 'get'), false);
  // 未初始化：vendor 先 await init 再取 context → 这时补丁已经撤掉，走原行为。
  const lateCtx = compileInContext(r, rt, mrt, async () => {
    await null;
    return r._renderContexts.get(rt, mrt);
  });
  assert.equal(lateCtx.matched, false);
  assert.equal(Object.hasOwn(r._renderContexts, 'get'), false, 'restored before the promise settles');
  assert.equal(await lateCtx.promise, r._renderContexts.get(rt, mrt, 0));
  // 实例上原本就有 own get 的也要原样放回
  const own = r._renderContexts.get = function (...a) { return RenderContexts.prototype.get.apply(this, a); };
  compileInContext(r, rt, mrt, compileLike(r, rt, mrt));
  assert.equal(r._renderContexts.get, own);
});

// ---------- 签名与规划 ----------

let uid = 0;
const mat = () => ({ uuid: 'm' + (++uid) });
const geo = (attrs = ['position', 'normal', 'uv'], index = true) =>
  ({ attributes: Object.fromEntries(attrs.map(a => [a, {}])), index: index ? {} : null });
function mesh(material, geometry = geo(), extra = {}) {
  return { isMesh: true, visible: true, material, geometry, children: [], receiveShadow: true, castShadow: true, ...extra };
}
function group(...children) { return { visible: true, children }; }

test('signatures share across copies of the same material and layout only', () => {
  const m = mat();
  const a = meshSignature(mesh(m));
  assert.deepEqual(a, meshSignature(mesh(m)));
  assert.notDeepEqual(a, meshSignature(mesh(mat())));
  assert.notDeepEqual(a, meshSignature(mesh(m, geo(['position']))));
  assert.notDeepEqual(a, meshSignature(mesh(m, geo(), { isInstancedMesh: true })));
  assert.equal(meshSignature(mesh([mat(), mat()])).length, 2);
  const hiddenChild = mesh(mat(), geo(), { visible: false });
  assert.equal(rootSignatures(group(mesh(m), hiddenChild)).size, 1);
});

test('plan orders by distance, respects radius, limit, view and what was already warmed', () => {
  const shared = mat();
  const rec = (x, root, extra = {}) => ({ root, position: { x, z: 0 }, ...extra });
  const near = rec(5, group(mesh(shared)));
  const copy = rec(6, group(mesh(shared))); // 同一材质：只排一个
  const mid = rec(20, group(mesh(mat())));
  const visible = rec(3, group(mesh(mat())), { visibleNow: true });
  const far = rec(200, group(mesh(mat())));
  const surfaceFar = rec(300, group(mesh(mat())), { surface: 'brick' });
  const surfaceNear = rec(30, group(mesh(mat())), { surface: 'brick' });
  const warmed = new Set();
  const q = planWarm({
    records: [far, mid, copy, near, visible, surfaceFar, surfaceNear],
    origin: { x: 0, z: 0 }, radius: 48, limit: 10, warmed, inView: r => !!r.visibleNow,
  });
  assert.deepEqual(q.map(i => i.position.x), [5, 20, 30]);
  assert.deepEqual(q[2].keys, ['surface:brick']);
  for (const item of q) for (const k of item.keys) warmed.add(k);
  assert.deepEqual(planWarm({ records: [near, copy, mid, surfaceNear], origin: { x: 0, z: 0 }, radius: 48, limit: 10, warmed }), []);
  const limited = planWarm({ records: [mid, near, far], origin: { x: 0, z: 0 }, radius: 500, limit: 1, warmed: new Set() });
  assert.deepEqual(limited.map(i => i.position.x), [5]);
  // 远处的通用表面没有近处同款时也会排上
  assert.deepEqual(planWarm({ records: [surfaceFar], origin: { x: 0, z: 0 }, radius: 10, limit: 4, warmed: new Set() })
    .map(i => i.keys[0]), ['surface:brick']);
});

// ---------- 调度 ----------

function idleHarness() {
  let next = 1;
  const pending = new Map();
  return {
    requestIdle: (fn) => { const id = next++; pending.set(id, fn); return id; },
    cancelIdle: (id) => pending.delete(id),
    get pending() { return pending.size; },
    async slot(remaining = 50) {
      const [id, fn] = pending.entries().next().value || [];
      if (!fn) return false;
      pending.delete(id);
      fn({ timeRemaining: () => remaining, didTimeout: false });
      for (let i = 0; i < 10; i++) await null;
      return true;
    },
  };
}
const settle = async () => { for (let i = 0; i < 10; i++) await null; };

test('a run of short idle slots cannot postpone a root indefinitely', async () => {
  let time = 0;
  const idle = idleHarness(), delays = [], roots = [];
  const s = createWarmScheduler({
    ...idle, now: () => time, maxWaitMs: 100,
    requestIdle(fn, timeout) { delays.push(timeout); return idle.requestIdle(fn); },
    warm: async root => { roots.push(root); },
  });
  const done = s.request({ plan: () => [{ root: 1 }, { root: 2 }] });
  await settle();
  time = 75;
  await idle.slot(2);
  assert.deepEqual(delays, [100, 25]);
  time = 100;
  await idle.slot(1);
  assert.deepEqual(roots, [1]);
  assert.equal(delays.at(-1), 100);
  s.cancel();
  await done;
  assert.equal(idle.pending, 0);
});

test('warms at most one root per idle slot and yields on short slots', async () => {
  const idle = idleHarness();
  const warmedRoots = [];
  const s = createWarmScheduler({ ...idle, warm: async root => { warmedRoots.push(root); return { matched: true }; } });
  const items = ['a', 'b', 'c'].map(k => ({ root: k, keys: [k] }));
  const done = s.request({ plan: () => items });
  await settle();
  await idle.slot(2); // 太短：只让出，不做事
  assert.deepEqual(warmedRoots, []);
  await idle.slot(); // 生成计划 → 第一件
  assert.deepEqual(warmedRoots, ['a']);
  await idle.slot();
  assert.deepEqual(warmedRoots, ['a', 'b']);
  await idle.slot();
  await idle.slot();
  await done;
  assert.deepEqual(warmedRoots, ['a', 'b', 'c']);
  assert.equal(s.stats().matched, 3);
  assert.equal(idle.pending, 0, 'no idle work left scheduled');
});

test('cancel and re-request do not deadlock and never overlap compiles', async () => {
  const idle = idleHarness();
  let active = 0, maxActive = 0;
  const roots = [];
  let release;
  const s = createWarmScheduler({
    ...idle,
    warm: async root => {
      active++; maxActive = Math.max(maxActive, active); roots.push(root);
      if (root === 'slow') await new Promise(r => { release = r; });
      active--;
    },
  });
  s.request({ plan: () => [{ root: 'slow', keys: ['slow'] }, { root: 'stale', keys: ['stale'] }] });
  await settle();
  await idle.slot();
  assert.deepEqual(roots, ['slow']);
  const second = s.request({ plan: () => [{ root: 'fresh', keys: ['fresh'] }] });
  await settle();
  assert.deepEqual(roots, ['slow'], 'new pass waits for the in-flight compile');
  release();
  await settle();
  await idle.slot();
  await idle.slot();
  await second;
  assert.deepEqual(roots, ['slow', 'fresh'], 'the cancelled plan stopped before its next item');
  assert.equal(maxActive, 1);
  // 等空闲片时被取消：链不能卡死
  s.request({ plan: () => [{ root: 'never', keys: ['never'] }] });
  await settle();
  s.cancel();
  const third = s.request({ plan: () => [{ root: 'after', keys: ['after'] }] });
  await settle();
  await idle.slot();
  await idle.slot();
  await third;
  assert.deepEqual(roots, ['slow', 'fresh', 'after']);
});

test('failures are contained, counted and not retried; stale items are skipped', async () => {
  const idle = idleHarness();
  const logs = [];
  const tried = [];
  const s = createWarmScheduler({
    ...idle, log: (stage) => logs.push(stage),
    warm: async root => { tried.push(root); if (root === 'bad') throw new Error('compile failed'); },
  });
  const plan = () => [
    { root: 'gone', keys: ['gone'], alive: () => false },
    { root: 'bad', keys: ['bad'] },
    { root: 'good', keys: ['good'] },
  ].filter(i => !i.keys.every(k => s.warmed.has(k)));
  let p = s.request({ plan });
  await settle();
  for (let i = 0; i < 5; i++) await idle.slot();
  await p;
  assert.deepEqual(tried, ['bad', 'good']);
  assert.deepEqual(logs, ['warm']);
  assert.equal(s.stats().failed, 1);
  assert.equal(s.stats().skipped, 1);
  p = s.request({ plan });
  await settle();
  for (let i = 0; i < 3; i++) await idle.slot();
  await p;
  assert.deepEqual(tried, ['bad', 'good'], 'nothing is warmed twice');
  // 计划本身抛错也不会把调度器弄坏
  p = s.request({ plan: () => { throw new Error('plan'); } });
  await settle();
  await idle.slot();
  await p;
  assert.equal(logs.at(-1), 'plan');
  s.reset();
  assert.equal(s.stats().known, 0);
});

test('stops when the world changes and is inert without idle support', async () => {
  const idle = idleHarness();
  let world = 1;
  const tried = [];
  const s = createWarmScheduler({ ...idle, warm: async root => { tried.push(root); } });
  const p = s.request({ valid: () => world === 1, plan: () => [{ root: 'x', keys: ['x'] }, { root: 'y', keys: ['y'] }] });
  await settle();
  await idle.slot();
  world = 2;
  await idle.slot();
  await p;
  assert.deepEqual(tried, ['x']);
  const inert = createWarmScheduler({ requestIdle: null, warm: async () => {} });
  assert.equal(inert.request({ plan: () => [] }), null);
});
