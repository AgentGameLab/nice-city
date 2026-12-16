import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../../vendor/three/build/three.core.js';
import { build, placeDriver } from '../../src/objects/vehicle.js';

test('a partly lifted and banked axle keeps the driver at the actual suspended seat', () => {
  const car = build({}, { THREE }), avatar = new THREE.Group();
  const { chassis, roadFrame } = car.userData;
  car.position.set(-3, 15, 6);
  car.rotation.y = 2.4;
  roadFrame.rotation.set(-.2, 0, .1, 'ZXY');
  roadFrame.position.y = .15;
  chassis.rotation.x = .03;
  chassis.position.y = -.04;
  placeDriver(avatar, car.position, car.rotation.y, chassis);
  assert.ok(avatar.position.distanceTo(chassis.localToWorld(new THREE.Vector3(0,.42,-.18))) < 1e-6);
  assert.ok(avatar.quaternion.angleTo(chassis.getWorldQuaternion(new THREE.Quaternion())) < 1e-6);
});

function inspect(params) {
  const car = build(params, { THREE });
  const hull = car.userData.chassis.children.find(child => !child.material.transparent);
  const glazing = car.userData.chassis.children.find(child => child.material.transparent);
  return { car, hull, glazing, wheels: car.getObjectByName('wheel-set') };
}

test('repainting a second car preserves the first car’s rotating rim and its controls', () => {
  const first = inspect({ bodyColor: '#ff5c8a', drivable: false, maxSpeed: 19 });
  const second = inspect({ bodyColor: '#29d3c6', style: 'coupe' });
  for (const [vehicle, expected] of [[first, [255, 92, 138]], [second, [41, 211, 198]]]) {
    const { data, width, height } = vehicle.wheels.material.map.image;
    const center = 4 * ((height >> 1) * width + (width >> 1));
    assert.deepEqual([...data.subarray(center, center + 3)], expected);
    assert.equal(vehicle.wheels.material.map.colorSpace, THREE.SRGBColorSpace);
    assert.ok(vehicle.glazing.userData.noCastShadow);
    assert.ok(vehicle.glazing.material.forceSinglePass);
  }
  assert.equal(first.car.userData.drivable, false);
  assert.equal(first.car.userData.maxSpeed, 19);
  const before = new THREE.Matrix4(), after = new THREE.Matrix4();
  first.wheels.getMatrixAt(2, before);
  first.car.userData.wheels[2].spinGroup.rotation.x += 0.45;
  first.car.userData.tick();
  first.wheels.getMatrixAt(2, after);
  assert.ok(!after.equals(before));
  assert.ok(new THREE.Vector3().setFromMatrixPosition(after).equals(new THREE.Vector3().setFromMatrixPosition(before)));
});

test('paint, trim and upholstery keep distinct surface responses and release their textures', () => {
  const { car, hull, wheels } = inspect({ neonOn: false });
  const { emissiveMap, metalnessMap, roughnessMap } = hull.material;
  assert.equal(roughnessMap, metalnessMap);
  const { width, data } = roughnessMap.image;
  const uv = hull.geometry.attributes.uv;
  const finishes = new Set();
  for (let i = 0; i < uv.count; i++) {
    const index = Math.floor(uv.getX(i) * width);
    if (emissiveMap.image.data[4 * index] === 0) finishes.add(data[4 * index + 1]);
  }
  assert.ok(finishes.size >= 3);
  const released = [];
  for (const map of [emissiveMap, roughnessMap, wheels.material.map]) {
    map.addEventListener('dispose', () => released.push(map));
  }
  car.traverse(child => child.geometry?.dispose());
  assert.equal(new Set(released).size, 3);
  assert.equal(released.length, 3);
});

test('airborne pitch follows travel, then the body compresses and rebounds over grounded tires', () => {
  for (const hz of [30, 60, 120]) {
    const { car, wheels } = inspect({ style: 'coupe' });
    const { chassis, updateSuspension } = car.userData;
    const dt = 1 / hz;
    const sample = t => updateSuspension({
      dt, grounded: false, speed: 28, vy: 12 - 24 * t, clearance: 12 * t * (1 - t),
    });
    // +Z is the nose. A negative X rotation lifts it relative to the tail.
    car.position.set(7, 15, 9);
    car.rotation.y = 1;
    for (let i = 1; i < hz; ++i) {
      const t = i * dt;
      sample(t);
      assert.equal(wheels.rotation.x, chassis.rotation.x);
      assert.ok(Math.abs(chassis.rotation.x) < 0.18);
      if (i === Math.round(0.2 * hz)) assert.ok(chassis.rotation.x < -0.08);
      if (i === Math.round(0.8 * hz)) assert.ok(chassis.rotation.x > 0.07);
      car.updateMatrixWorld(true);
      const low = new THREE.Box3().setFromObject(wheels).min.y;
      assert.ok(low + 12 * t * (1 - t) >= 15 - 1e-5);
    }
    const heights = [];
    for (let i = 0; i < hz; ++i) {
      updateSuspension({ dt, grounded: true, speed: 28, vy: 0, clearance: 0 });
      assert.equal(wheels.rotation.x, 0);
      assert.equal(wheels.position.y, 0);
      heights.push(chassis.position.y);
    }
    const low = Math.min(...heights), high = Math.max(...heights);
    assert.ok(low < -0.065 && low >= -0.11 && high > 0.01 && high < 0.04);
    assert.ok(heights.indexOf(low) < heights.indexOf(high));
    assert.equal(chassis.position.y, 0);
    assert.equal(chassis.rotation.x, 0);
    assert.deepEqual(car.position.toArray(), [7, 15, 9]);
    assert.equal(car.rotation.y, 1);
  }
});

test('parking or reduced motion drops all suspension history, even mid-flight', () => {
  const { car, wheels } = inspect({});
  const { chassis, updateSuspension, resetSuspension } = car.userData;
  const step = { dt: 1 / 60, grounded: false, speed: -10, vy: 9, clearance: 1 };
  for (const cancel of [resetSuspension, () => updateSuspension({ ...step, reducedMotion: true })]) {
    updateSuspension(step);
    assert.ok(chassis.rotation.x > 0);
    updateSuspension({ ...step, vy: -11 });
    cancel();
    assert.equal(chassis.rotation.x, 0);
    assert.equal(wheels.rotation.x, 0);
    updateSuspension({ ...step, grounded: true, vy: 0 });
    assert.equal(chassis.position.y, 0);
  }
});
