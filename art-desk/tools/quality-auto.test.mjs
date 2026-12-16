import assert from 'node:assert/strict';
import test from 'node:test';
import { QualityManager } from '../src/render/quality.js';

function manager() {
  const q = new QualityManager();
  assert.equal(q.mode, 'auto');
  q.tier = 'high';
  q.caps = { ...q.caps, recommendedTier: 'high' };
  q._lastSwitchMs = 0;
  const changes = [];
  q.addEventListener('qualitychange', (e) => changes.push(e.detail));
  return { q, changes };
}

function feed(q, frames, now, driving) {
  for (const ms of frames) {
    now += ms;
    q.recordFrame(ms, now, driving);
  }
  return now;
}

// 逐帧喂入，返回首次切档发生时的时间戳（无切档为 null）
function firstSwitchAt(q, changes, ms, count, now, driving) {
  const before = changes.length;
  for (let i = 0; i < count; i++) {
    now += ms;
    q.recordFrame(ms, now, driving);
    if (changes.length > before) return now;
  }
  return null;
}

test('sustained 300ms frames step the tier down', () => {
  const { q, changes } = manager();
  feed(q, Array(100).fill(300), 0); // 30 s of 300ms frames
  assert.equal(changes.length, 1);
  assert.equal(changes[0].prevTier, 'high');
  assert.equal(q.tier, 'medium');
  assert.match(q.reason, /^auto:fps-downgrade\(250\.0ms\)$/);
});

test('one isolated 5 s stall among smooth frames does not step down', () => {
  const { q, changes } = manager();
  let now = feed(q, Array(1200).fill(16), 0);
  now = feed(q, [5000], now);
  feed(q, Array(1200).fill(16), now);
  assert.equal(changes.length, 0);
  assert.equal(q.tier, 'high');
});

test('driving blocks general step-down on moderately slow frames', () => {
  const { q, changes } = manager();
  feed(q, Array(1200).fill(50), 0, true); // 60 s of 50ms frames while driving
  assert.equal(changes.length, 0);
  assert.equal(q.tier, 'high');
});

test('driving blocks step-up even with plenty of headroom', () => {
  const { q, changes } = manager();
  q.tier = 'medium';
  feed(q, Array(6000).fill(10), 0, true); // 60 s of 10ms frames while driving
  assert.equal(changes.length, 0);
  assert.equal(q.tier, 'medium');
});

test('driving keeps the severe slow-frame protection after 3 s', () => {
  const { q, changes } = manager();
  let now = feed(q, Array(200).fill(16), 0, true); // warmup, still inside cooldown
  now = feed(q, Array(800).fill(16), now, true); // past the 15 s cooldown
  const start = now;
  const at = firstSwitchAt(q, changes, 100, 600, now, true);
  assert.ok(at !== null, 'severe slow frames while driving must step down');
  assert.ok(at - start >= 3000, `switched after ${at - start}ms`);
  assert.equal(q.tier, 'medium');
  assert.match(q.reason, /^auto:fps-downgrade\(100\.0ms\)$/);
});

test('leaving the vehicle re-accumulates the 3 s step-down window', () => {
  const { q, changes } = manager();
  const exitAt = feed(q, Array(1200).fill(50), 0, true);
  assert.equal(changes.length, 0);
  const at = firstSwitchAt(q, changes, 50, 600, exitAt, false);
  assert.ok(at !== null, 'sustained slow frames on foot must still step down');
  assert.ok(at - exitAt >= 3000, `switched ${at - exitAt}ms after exit`);
  assert.equal(q.tier, 'medium');
});

test('leaving the vehicle re-accumulates the 12 s step-up window', () => {
  const { q, changes } = manager();
  q.tier = 'medium';
  const exitAt = feed(q, Array(6000).fill(10), 0, true);
  assert.equal(changes.length, 0);
  const at = firstSwitchAt(q, changes, 10, 2000, exitAt, false);
  assert.ok(at !== null, 'headroom on foot must still step up');
  assert.ok(at - exitAt >= 12000, `switched ${at - exitAt}ms after exit`);
  assert.equal(q.tier, 'high');
});

test('re-entering the vehicle mid-window cancels a pending step-down', () => {
  const { q, changes } = manager();
  let now = feed(q, Array(400).fill(50), 0, false); // 20 s: one step-down after cooldown
  assert.equal(changes.length, 1);
  q._lastSwitchMs = 0; // lift cooldown for this check
  now = feed(q, Array(40).fill(50), now, false); // 2 s of a fresh slow window
  feed(q, Array(1200).fill(50), now, true); // then drive for 60 s
  assert.equal(changes.length, 1);
  assert.equal(q.tier, 'medium');
});

test('manual mode ignores the driving signal entirely', () => {
  const { q, changes } = manager();
  q.mode = 'high';
  feed(q, Array(600).fill(250), 0, true);
  assert.equal(changes.length, 0);
  assert.equal(q.tier, 'high');
});
