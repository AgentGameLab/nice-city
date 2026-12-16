import test from 'node:test';
import assert from 'node:assert/strict';
import { rampTop, rampContact, rampPath, restingPose } from '../../src/play/ramp-contact.js';

// Column-major world-to-local matrix for a box at p, pitched by rx then yawed by ry (YXZ-free: R = Ry * Rx).
function inverseOf(p, rx, ry) {
  const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry);
  // R = Ry * Rx (rows)
  const R = [
    [cy, sy * sx, sy * cx],
    [0, cx, -sx],
    [-sy, cy * sx, cy * cx],
  ];
  // inverse rotation = R^T, translation = -R^T p
  const e = new Array(16).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) e[j * 4 + i] = R[j][i];
  for (let i = 0; i < 3; i++) e[12 + i] = -(R[0][i] * p[0] + R[1][i] * p[1] + R[2][i] * p[2]);
  e[15] = 1;
  return e;
}
const box = { min: { x: -2, y: 0, z: -4 }, max: { x: 2, y: .4, z: 4 } };
const deg = Math.PI / 180;

test('a level box reports its top and bottom, and misses outside', () => {
  const inv = inverseOf([1, 10, 2], 0, 0);
  const hit = rampTop(inv, box.min, box.max, 1.5, 3);
  assert.ok(Math.abs(hit.y - 10.4) < 1e-9);
  assert.ok(Math.abs(hit.bottom - 10) < 1e-9);
  assert.equal(rampTop(inv, box.min, box.max, 3.1, 2), null);
});

test('a pitched pad rises toward -z by tan(angle)', () => {
  const inv = inverseOf([0, 15, -24], 12 * deg, 0);
  const a = rampTop(inv, box.min, box.max, 0, -24);
  const b = rampTop(inv, box.min, box.max, 0, -26);
  assert.ok(Math.abs(a.y - (15 + .4 / Math.cos(12 * deg))) < 1e-9);
  assert.ok(Math.abs((b.y - a.y) / 2 - Math.tan(12 * deg)) < 1e-9);
  assert.ok(Math.abs(a.bottom - 15) < 1e-9);
});

test('a turned pad is sampled in its own frame', () => {
  const inv = inverseOf([0, 15, 0], 12 * deg, 90 * deg);
  const up = rampTop(inv, box.min, box.max, -2, 0), down = rampTop(inv, box.min, box.max, 2, 0);
  assert.ok(up.y > down.y, 'turned 90° the slope runs along x');
  assert.ok(Math.abs(rampTop(inv, box.min, box.max, 0, -1.9).y - rampTop(inv, box.min, box.max, 0, 1.9).y) < 1e-9);
  assert.equal(rampTop(inv, box.min, box.max, 0, 2.2), null, 'its narrow side is now across z');
});

test('the highest reachable face wins, a lift raises it, an overhead face is ignored', () => {
  const lo = { inverse: inverseOf([0, 15, 0], 0, 0), ...box };
  const hi = { inverse: inverseOf([0, 15.2, 0], 0, 0), ...box, lift: .1 };
  assert.ok(Math.abs(rampContact([lo, hi], 0, 0).y - 15.7) < 1e-9);
  assert.equal(rampContact([lo, hi], 9, 9).y, null);
  const hung = { inverse: inverseOf([0, 25, 0], 0, 0), ...box };
  assert.deepEqual(rampContact([lo, hung], 0, 0, 15.4, .5, 1.85), { y: 15.4, on: lo, wall: false }, 'stands on the low one, passes under the high one');
  assert.deepEqual(rampContact([hung], 0, 0, 24, .5, 1.85), { y: null, on: null, wall: true }, 'a body at its height strikes its side');
});

test('a path up a continuous slope is open at any spacing; a raised side is a wall', () => {
  const r = { inverse: inverseOf([0, 15, -24], 12 * deg, 0), ...box };
  const sample = (x, z, ref) => rampContact([r], x, z, ref, .5, 1.65);
  for (const spacing of [.1, .25, 1]) {
    const up = rampPath(sample, 0, -19, 0, -27.5, 15, spacing);
    assert.equal(up.wall, false);
    assert.deepEqual([...up.faces], [r], 'the path is on this face');
  }
  assert.equal(rampPath(sample, 0, -30, 0, -26, 15).wall, true, 'the high end is a lip');
  assert.equal(rampPath(sample, -3, -27, 0, -27, 15).wall, true, 'the high side is a wall');
  assert.equal(rampPath(sample, -3, -27, 0, -27, 17).wall, false, 'flying over the side is free');
  assert.deepEqual(rampPath(sample, -3, -27, -3, -20, 15), { wall: false, faces: new Set() });
  // The faces are told apart, so a launch can be bound to the pad it rolls onto.
  const next = { inverse: inverseOf([5, 15, -24], 12 * deg, 0), ...box };
  const both = (x, z, ref) => rampContact([next, r], x, z, ref, .5, 1.65);
  assert.deepEqual([...rampPath(both, 0, -18, 0, -21, 15).faces], [r]);
  const hung = { inverse: inverseOf([0, 25, -24], 12 * deg, 0), ...box };
  const under = (x, z, ref) => rampContact([hung], x, z, ref, .5, 1.65);
  assert.deepEqual(rampPath(under, 0, -15, 0, -33, 15), { wall: false, faces: new Set() }, 'a pad hung overhead is passed under');
});

test('a resting body on the slope pitches by the slope, level ground gives zero', () => {
  const r = { inverse: inverseOf([0, 15, -24], 12 * deg, 0), ...box };
  const support = (x, z) => Math.max(15, rampContact([r], x, z).y ?? -Infinity);
  const climbing = restingPose(support, 0, -24, Math.PI, 1.2, .8);
  assert.ok(Math.abs(climbing.pitch - 12 * deg) < 1e-6, 'facing -z the nose is up');
  assert.ok(Math.abs(climbing.roll) < 1e-9);
  const across = restingPose(support, 0, -24, Math.PI / 2, 1.2, .8);
  assert.ok(Math.abs(across.pitch) < 1e-9 && Math.abs(Math.abs(across.roll) - 12 * deg) < 1e-6);
  const flat = restingPose(() => 15, 0, 0, .3, 1.9, .8);
  assert.deepEqual([flat.y, flat.pitch, flat.roll], [15, 0, 0]);
});
