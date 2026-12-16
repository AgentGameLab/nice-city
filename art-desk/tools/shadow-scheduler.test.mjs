// 阴影调度器单元测试：不依赖浏览器与 three，用假对象模拟引擎「needsUpdate || autoUpdate 才重画、画完清 needsUpdate」。
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createShadowScheduler, cascadePeriod, lightPeriod, dueThisFrame, sunAngleThreshold,
  NEAR_M, FAR_M, SUN_CASTER_SPAN_M,
} from '../src/render/shadow-scheduler.js';

const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const translate = (x, y, z) => { const e = ident(); e[12] = x; e[13] = y; e[14] = z; return e; };
let ids = 1;

function obj3d(props = {}) {
  return { id: ids++, visible: true, children: [], parent: null, matrixWorld: { elements: ident() }, ...props };
}
function add(parent, child) { child.parent = parent; parent.children.push(child); return child; }
function mesh(x, y, z, r = 1, extra = {}) {
  const m = obj3d({ isMesh: true, castShadow: true, name: 'mesh', ...extra });
  m.matrixWorld.elements = translate(x, y, z);
  m.geometry = extra.geometry || { id: ids++, attributes: { position: { version: 0 } }, index: null, boundingSphere: { center: { x: 0, y: 0, z: 0 }, radius: r } };
  m.material = extra.material || { id: ids++, version: 0, side: 0, visible: true };
  return m;
}
function shadowObj(size = 1024, cam = {}) {
  return { autoUpdate: true, needsUpdate: false, mapSize: { width: size, height: size },
    camera: { left: -50, right: 50, bottom: -50, top: 50, near: 0.5, far: 360,
      projectionMatrix: { elements: ident() }, matrixWorldInverse: { elements: ident() }, ...cam } };
}
function pointLight(x, y, z, distance = 10) {
  const l = obj3d({ isLight: true, isPointLight: true, castShadow: true, distance, name: 'lamp' });
  l.matrixWorld.elements = translate(x, y, z);
  l.shadow = shadowObj(512, { far: distance });
  return l;
}
function makeScene() {
  const scene = obj3d({ isScene: true });
  scene.traverseVisible = function (cb) {
    const walk = o => { if (!o.visible) return; cb(o); for (const c of o.children) walk(c); };
    walk(this);
  };
  return scene;
}

// 级联：太阳在 +z 方向，光沿 -z 照下来；光空间 = 世界坐标平移（占位灯位置为原点）。
function makeCsm(scene, camera, { cascades = 3, texel = 0.05 } = {}) {
  const sun = obj3d({ isLight: true, isDirectionalLight: true, castShadow: true, name: 'sun',
    position: { x: 0, y: 0, z: 100 }, target: { position: { x: 0, y: 0, z: 0 }, matrixWorld: { elements: ident() } } });
  sun.matrixWorld.elements = translate(0, 0, 100);
  sun.shadow = shadowObj(2048);
  add(scene, sun);
  const csm = {
    light: sun, camera, maxFar: 160, cascades, fade: false,
    _cascades: [], frustums: [], lights: [],
    updateBefore() {
      // 和引擎一样：按主相机把占位灯摆到按纹素取整的位置
      const c = camera.matrixWorld.elements;
      for (let i = 0; i < this.lights.length; i++) {
        const lw = this.lights[i];
        const half = 10 * (i + 1);
        lw.matrixWorld.elements = translate(Math.floor(c[12] / texel) * texel, Math.floor(c[13] / texel) * texel, 100);
        lw.shadow.camera.left = -half; lw.shadow.camera.right = half; lw.shadow.camera.bottom = -half; lw.shadow.camera.top = half;
      }
    },
  };
  const bounds = [[0, 0.2], [0.2, 0.45], [0.45, 1]];
  for (let i = 0; i < cascades; i++) {
    const lw = obj3d({ castShadow: true, name: '' });
    lw.shadow = shadowObj(2048);
    csm.lights.push(lw);
    csm._cascades.push({ x: bounds[i][0], y: bounds[i][1] });
    // 摄像机朝 -z 看太阳反方向不重要，这里只要视锥顶点落在 xy 小范围、z 在光空间深度范围内
    const s = 2 * (i + 1);
    const near = [[-s, -s, -1], [s, -s, -1], [s, s, -1], [-s, s, -1]].map(([x, y, z]) => ({ x, y, z }));
    const far = [[-s, -s, -5], [s, -s, -5], [s, s, -5], [-s, s, -5]].map(([x, y, z]) => ({ x, y, z }));
    csm.frustums.push({ vertices: { near, far } });
  }
  sun.shadow.shadowNode = csm;
  return { sun, csm };
}

// 模拟一帧：调度器决定 → 引擎（级联 updateBefore、各阴影 updateBefore）→ 统计
function frame(s, world) {
  s.beforeRender();
  if (world.csm) world.csm.updateBefore();
  const drawn = [];
  const all = [...(world.csm ? world.csm.lights.map((l, i) => ['c' + i, l]) : []), ...world.lights.map((l, i) => ['p' + i, l])];
  for (const [name, l] of all) {
    if (!l.visible && !world.csm?.lights.includes(l)) continue;
    const sh = l.shadow;
    if (sh.needsUpdate || sh.autoUpdate) {
      // 画完：阴影相机移到灯的位置
      const e = l.matrixWorld.elements;
      sh.camera.matrixWorldInverse.elements = translate(-e[12], -e[13], -e[14]);
      sh.needsUpdate = false;
      drawn.push(name);
    }
  }
  s.afterRender();
  return drawn;
}

function setup({ csm = true, lights = [] } = {}) {
  const scene = makeScene();
  const camera = obj3d({ near: 0.1, far: 4000 });
  const world = { scene, camera, lights: [], csm: null, sun: null };
  if (csm) { const r = makeCsm(scene, camera); world.csm = r.csm; world.sun = r.sun; }
  for (const l of lights) world.lights.push(add(scene, l));
  const s = createShadowScheduler({ scene, camera, getCsm: () => world.csm, getSun: () => world.sun, now: () => 0 });
  return { s, world, scene, camera };
}

test('pure policy helpers', () => {
  assert.equal(cascadePeriod(0), 1);
  assert.equal(cascadePeriod(NEAR_M), 2);
  assert.equal(cascadePeriod(FAR_M - 0.1), 2);
  assert.equal(cascadePeriod(FAR_M), 4);
  assert.equal(lightPeriod(NEAR_M - 0.1), 1);
  assert.equal(lightPeriod(NEAR_M), 2);
  assert.equal(lightPeriod(FAR_M), 2);
  assert.equal(lightPeriod(FAR_M + 0.1), 4);
  assert.equal(sunAngleThreshold(0.04), 0.04 / SUN_CASTER_SPAN_M);
  // 周期 2 的两个相位与周期 4 的相位 2 在任意帧上：奇偶相位互斥
  for (let f = 0; f < 16; f++) {
    assert.ok(!(dueThisFrame(f, 2, 1) && dueThisFrame(f, 2, 0)));
    assert.ok(!(dueThisFrame(f, 2, 1) && dueThisFrame(f, 4, 2)));
  }
});

test('unseen shadows are drawn once, then a static scene draws nothing', () => {
  const lamp = pointLight(0, 0, 3);
  const { s, world, scene } = setup({ lights: [lamp] });
  add(scene, mesh(1, 1, 0));
  const first = frame(s, world);
  assert.deepEqual(first.sort(), ['c0', 'c1', 'c2', 'p0']);
  for (const sh of [lamp.shadow, ...world.csm.lights.map(l => l.shadow)]) assert.equal(sh.autoUpdate, false);
  for (let i = 0; i < 6; i++) assert.deepEqual(frame(s, world), []);
  assert.equal(s.stats().reasons.unseen, 4);
});

test('a shadow whose map texture was replaced by the engine is redrawn once', () => {
  const lamp = pointLight(0, 0, 3);
  lamp.shadow.map = { id: 'first' };
  const { s, world, scene } = setup({ lights: [lamp] });
  add(scene, mesh(1, 1, 0));
  frame(s, world);
  assert.deepEqual(frame(s, world), []);
  lamp.shadow.map = { id: 'rebuilt' };
  assert.deepEqual(frame(s, world), ['p0']);
  assert.deepEqual(frame(s, world), []);
});

test('a shadow object the scheduler has not seen is dirty (new or re-shown light)', () => {
  const lamp = pointLight(0, 0, 3);
  const { s, world, scene } = setup({ csm: false, lights: [lamp] });
  frame(s, world);
  assert.deepEqual(frame(s, world), []);
  const lamp2 = add(scene, pointLight(30, 0, 3)); world.lights.push(lamp2);
  assert.deepEqual(frame(s, world), ['p1']);
  lamp.visible = false; frame(s, world);
  lamp.visible = true;
  assert.deepEqual(frame(s, world), ['p0']);
});

test('moved object invalidates maps covering its old or new position', () => {
  const near = pointLight(0, 0, 0, 5);
  const far = pointLight(100, 0, 0, 5);
  const { s, world, scene } = setup({ csm: false, lights: [near, far] });
  const box = add(scene, mesh(2, 0, 0, 0.5));
  frame(s, world); frame(s, world);
  // 从近灯范围内挪到两灯都罩不住的地方：旧位置在近灯里，近灯必须重画（擦掉旧影子）
  box.matrixWorld.elements = translate(50, 0, 0);
  assert.deepEqual(frame(s, world), ['p0']);
  // 静止几帧后再挪进远灯范围（一次性编辑，不分频）：新位置触发远灯
  for (let i = 0; i < 6; i++) frame(s, world);
  box.matrixWorld.elements = translate(101, 0, 0);
  assert.deepEqual(frame(s, world).sort(), ['p1']);
  // 删除（不可见）也要擦掉
  frame(s, world);
  box.visible = false;
  assert.deepEqual(frame(s, world), ['p1']);
});

test('geometry, material version and instance content changes are detected; version bumps without content change are not', () => {
  const lamp = pointLight(0, 0, 0, 10);
  const { s, world, scene } = setup({ csm: false, lights: [lamp] });
  const m = add(scene, mesh(1, 0, 0));
  const inst = add(scene, mesh(-1, 0, 0, 1, { isInstancedMesh: true, count: 2 }));
  inst.instanceMatrix = { version: 0, array: new Float32Array(32), count: 2 };
  inst.computeBoundingSphere = function () { this.boundingSphere = { center: { x: 0, y: 0, z: 0 }, radius: 1 }; };
  frame(s, world); frame(s, world);
  m.material.version++;
  assert.deepEqual(frame(s, world), ['p0']);
  m.geometry.attributes.position.version++;
  assert.deepEqual(frame(s, world), ['p0']);
  inst.instanceMatrix.version++; // needsUpdate 但内容没变
  assert.deepEqual(frame(s, world), []);
  inst.instanceMatrix.array[12] = 0.5; inst.instanceMatrix.version++;
  assert.deepEqual(frame(s, world), ['p0']);
  m.castShadow = false;
  assert.deepEqual(frame(s, world), ['p0']);
});

test('continuously moving objects: cascade 0 every frame, farther cascades by period and staggered', () => {
  const { s, world, scene } = setup();
  const mover = add(scene, mesh(0, 0, 0, 0.5));
  frame(s, world); frame(s, world);
  const log = [];
  for (let i = 0; i < 12; i++) {
    mover.matrixWorld.elements = translate(0.01 * i + 0.01, 0, 0);
    log.push(frame(s, world));
  }
  // 头一次变化（静止后的第一帧）是一次性事件，全画
  assert.deepEqual(log[0].sort(), ['c0', 'c1', 'c2']);
  const steady = log.slice(2);
  for (const d of steady) {
    assert.ok(d.includes('c0'), 'cascade 0 is never deferred');
    assert.ok(!(d.includes('c1') && d.includes('c2')), 'cascades 1 and 2 are staggered');
  }
  const c1 = steady.filter(d => d.includes('c1')).length, c2 = steady.filter(d => d.includes('c2')).length;
  assert.ok(c1 >= 4 && c1 <= 6, 'cascade 1 about every 2 frames: ' + c1);
  // 假级联 2 起点 = 0.1 + 0.45 × (160 − 0.1) ≈ 72 m ≥ 65 m：每 4 帧一次
  assert.ok(c2 >= 2 && c2 <= 3, 'cascade 2 about every 4 frames (starts beyond 65 m): ' + c2);
  for (let i = 3; i < steady.length; i++) assert.ok([0, 1, 2, 3].some(k => steady[i - k].includes('c2')), 'cascade 2 lags at most 3 frames');
  // 最多滞后 1 帧：任意相邻两帧里 c1 至少画一次
  for (let i = 1; i < steady.length; i++) assert.ok(steady[i].includes('c1') || steady[i - 1].includes('c1'));
});

test('markUrgent turns a dynamic change into an immediate redraw', () => {
  const { s, world, scene } = setup();
  const mover = add(scene, mesh(0, 0, 0, 0.5));
  frame(s, world); frame(s, world);
  for (let i = 0; i < 4; i++) { mover.matrixWorld.elements = translate(0.01 * (i + 1), 0, 0); frame(s, world); }
  for (let i = 0; i < 4; i++) {
    mover.matrixWorld.elements = translate(0.1 + 0.01 * i, 0, 0);
    s.markUrgent();
    assert.deepEqual(frame(s, world).sort(), ['c0', 'c1', 'c2']);
  }
});

test('camera move defers far cascades, but draws immediately when the old map no longer covers the view', () => {
  const { s, world, camera } = setup();
  frame(s, world); frame(s, world);
  // 小幅移动：占位灯换了位置，旧图仍罩得住 → 远级联按周期画
  const small = [];
  for (let i = 1; i <= 6; i++) { camera.matrixWorld.elements = translate(0.1 * i, 0, 0); small.push(frame(s, world)); }
  assert.ok(small.every(d => d.includes('c0')));
  assert.ok(small.some(d => !d.includes('c1')), 'cascade 1 deferred at least once');
  assert.equal(s.stats().reasons.coverage, 0);
  // 大幅跳转：旧图罩不住当前视锥 → 不等周期，当帧全画
  camera.matrixWorld.elements = translate(500, 0, 0);
  assert.deepEqual(frame(s, world).sort(), ['c0', 'c1', 'c2']);
  assert.ok(s.stats().reasons.coverage >= 1);
  // 相机不动就不画
  assert.deepEqual(frame(s, world).filter(x => x.startsWith('c')).length <= 2, true);
  frame(s, world); frame(s, world); frame(s, world);
  assert.deepEqual(frame(s, world), []);
});

test('sun rotation below about one texel is ignored, above it redraws', () => {
  const { s, world } = setup();
  frame(s, world); frame(s, world);
  const sun = world.sun;
  // 级联 0 纹素 = 20 m / 2048 ≈ 0.0098 m；阈值 ≈ 0.0098 / 40 rad
  const tiny = 0.5 * (20 / 2048) / SUN_CASTER_SPAN_M;
  sun.target.position.x = Math.tan(tiny) * 100;
  assert.deepEqual(frame(s, world), []);
  const big = 3 * (20 / 2048) / SUN_CASTER_SPAN_M;
  sun.target.position.x = Math.tan(big) * 100;
  const d = frame(s, world);
  assert.ok(d.includes('c0'), 'cascade 0 (finest texels) redraws');
  assert.ok(s.stats().reasons.sun >= 1);
});

test('light changes (position, range, map size) redraw that light only', () => {
  const a = pointLight(0, 0, 0, 5), b = pointLight(50, 0, 0, 5);
  const { s, world } = setup({ csm: false, lights: [a, b] });
  frame(s, world); frame(s, world);
  a.matrixWorld.elements = translate(1, 0, 0);
  assert.deepEqual(frame(s, world), ['p0']);
  b.distance = 7;
  assert.deepEqual(frame(s, world), ['p1']);
  b.shadow.mapSize.width = b.shadow.mapSize.height = 256;
  assert.deepEqual(frame(s, world), ['p1']);
  assert.equal(s.stats().reasons.lights, 3);
});

test('point lights farther from the camera redraw dynamic changes less often', () => {
  const near = pointLight(0, 0, 0, 30), mid = pointLight(40, 0, 0, 30), far = pointLight(100, 0, 0, 80);
  const { s, world, scene } = setup({ csm: false, lights: [near, mid, far] });
  const mover = add(scene, mesh(20, 0, 0, 0.5));
  frame(s, world); frame(s, world);
  const log = [];
  for (let i = 0; i < 20; i++) { mover.matrixWorld.elements = translate(20 + 0.01 * (i + 1), 0, 0); log.push(frame(s, world)); }
  const steady = log.slice(2);
  const count = n => steady.filter(d => d.includes(n)).length;
  assert.equal(count('p0'), steady.length);
  assert.ok(count('p1') >= 8 && count('p1') <= 10, 'mid ' + count('p1'));
  assert.ok(count('p2') >= 4 && count('p2') <= 5, 'far ' + count('p2'));
});

test('forceAll redraws everything this frame; invalidate likewise', () => {
  const lamp = pointLight(0, 0, 0);
  const { s, world } = setup({ lights: [lamp] });
  frame(s, world); frame(s, world);
  s.forceAll();
  assert.deepEqual(frame(s, world).sort(), ['c0', 'c1', 'c2', 'p0']);
  assert.deepEqual(frame(s, world), []);
  s.invalidate();
  assert.deepEqual(frame(s, world).sort(), ['c0', 'c1', 'c2', 'p0']);
});

test('always mode draws every shadow every frame and returns to on-demand cleanly', () => {
  const lamp = pointLight(0, 0, 0);
  const { s, world } = setup({ lights: [lamp] });
  frame(s, world);
  s.setMode('always');
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(frame(s, world).sort(), ['c0', 'c1', 'c2', 'p0']);
    assert.equal(s.last.maps, 4);
    assert.equal(s.last.passes, 3 + 6);
  }
  s.setMode('ondemand');
  assert.deepEqual(frame(s, world).sort(), ['c0', 'c1', 'c2', 'p0']);
  assert.deepEqual(frame(s, world), []);
  assert.throws(() => s.setMode('sometimes'));
});

test('debug skips suppress exactly their invalidation source (negative controls)', () => {
  const lamp = pointLight(0, 0, 0, 10);
  const { s, world, scene, camera } = setup({ lights: [lamp] });
  const box = add(scene, mesh(1, 0, 0));
  frame(s, world); frame(s, world);
  // 每一步：打开一种漏失效 → 对应变化被漏掉；关掉后同一变化（仍与上次画的不同）被补画，证明来源本身是真的
  const steps = [
    ['content', () => { box.matrixWorld.elements = translate(2, 0, 0); }, ['c0', 'c1', 'c2', 'p0']],
    ['lights', () => { lamp.matrixWorld.elements = translate(0, 1, 0); }, ['p0']],
    ['camera', () => { camera.matrixWorld.elements = translate(500, 0, 0); }, ['c0', 'c1', 'c2']],
    ['sun', () => { world.sun.target.position.x = 30; }, ['c0', 'c1', 'c2']],
  ];
  for (const [skip, change, healed] of steps) {
    assert.deepEqual(s.setDebug({ skip }), [skip]);
    change();
    assert.deepEqual(frame(s, world), [], 'skip ' + skip);
    assert.deepEqual(s.setDebug({}), []);
    // 内容变化在静止后补不回来（签名已更新）——负控工具靠「按需 vs 每帧全画」对比抓它；其余三类补画
    const after = frame(s, world).sort();
    if (skip !== 'content') assert.deepEqual(after, healed, 'healed ' + skip);
  }
  assert.throws(() => s.setDebug({ skip: 'everything' }));
});

test('steady-state scan does not grow its signature storage', () => {
  const { s, world, scene } = setup({ csm: false, lights: [pointLight(0, 0, 0)] });
  for (let i = 0; i < 100; i++) add(scene, mesh(i, 0, 0));
  frame(s, world);
  const slots = s._debugState().slotOf.size;
  for (let i = 0; i < 10; i++) frame(s, world);
  assert.equal(s._debugState().slotOf.size, slots);
  assert.equal(s.stats().scan.casters, 100);
});
