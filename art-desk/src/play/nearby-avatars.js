import * as THREE from 'three';
import { animateBoarding, boardingTrack, buildHumanAvatar } from './human-avatar.js';
import { build as buildVehicle, placeDriver } from '../objects/vehicle.js';
import { createInteractionPoses } from './interaction-pose.js';
import { seatTransform } from '../ugc/life-scene.js';

const Y = new THREE.Vector3(0, 1, 0);

// Project only an existing local vehicle. Door buffers, wheels and suspension
// are private to this view. No vehicle or collider is added to the runtime.
function showRide(rec, sample, scene) {
  const car = buildVehicle(rec.json.params, {THREE});
  // Match this vehicle's published parts, including weather and creator
  // overrides. The source owns the materials for the lifetime of the ride.
  function borrow(part, source) {
    part.material = source.material;
    part.visible = source.visible;
  }
  const shell = rec.content.userData.chassis.children;
  car.userData.chassis.children.forEach((part, i) => borrow(part, shell[i]));
  borrow(car.getObjectByName('wheel-set'), rec.content.getObjectByName('wheel-set'));
  car.name = 'nearby-vehicle';
  car.traverse(o => { if (o.isMesh) o.raycast = () => {}; });
  rec.group.getWorldScale(car.scale);
  car.position.copy(sample);
  car.rotation.set(0, sample.yaw, 0, 'YXZ');
  scene.add(car);
  return { group: car, content: car, json: rec.json, source: rec.content,
    pose: {x:sample.x, y:sample.y, z:sample.z, yaw:sample.yaw, speed:0},
    from:car.position.clone(), turn:car.quaternion.clone(), age:0, duration:.2 };
}

function clearGuide(ride) {
  const bay = ride.guide;
  if (!bay) return;
  bay.hide();
  bay.removeFromParent();
  bay.geometry.dispose();
  bay.material.dispose();
  ride.guide = null;
}

function dropRide(person) {
  if (!person.ride) return;
  clearGuide(person.ride);
  const car = person.ride.group;
  car.removeFromParent();
  car.traverse(o => {
    if (!o.isMesh) return;
    // Geometry disposal alone leaves WebGPU render objects subscribed to
    // the borrowed material, which lives past this visitor.
    o.dispose();
    o.geometry.dispose();
  });
  person.root.scale.setScalar(1);
  person.ride = null;
}

function roll(ride, person, dt, reduced) {
  const {group:car, pose, from, turn} = ride;
  const {goal, facing} = person;
  const wheels = car.userData.wheels;
  const lastYaw = pose.yaw;
  // Interpolate between witnessed poses, never predict past a missing
  // sample. A large jump or a new turn in range must not drive across town.
  const u = reduced || from.distanceToSquared(goal) > 144 ? 1
    : Math.min(1, (ride.age += dt) / ride.duration);
  car.position.lerpVectors(from, goal, u);
  car.quaternion.slerpQuaternions(turn, facing, u);
  const yaw = Math.atan2(2 * car.quaternion.y * car.quaternion.w, 1 - 2 * car.quaternion.y ** 2);
  const travel = (car.position.x - pose.x) * Math.sin(yaw) + (car.position.z - pose.z) * Math.cos(yaw);
  const steering = Math.abs(travel) < .001 ? 0 : Math.sin(yaw - lastYaw) / travel;
  for (const w of wheels) {
    if (w.front) w.pivot.rotation.y = reduced ? 0 : THREE.MathUtils.damp(w.pivot.rotation.y,
      THREE.MathUtils.clamp(steering * 2.7, -.55, .55), 13, dt);
    if (!reduced) w.spinGroup.rotation.x += travel / w.radius;
  }
  car.userData.tick();
  Object.assign(pose, {x:car.position.x, y:car.position.y, z:car.position.z, yaw,
    speed:dt > 0 ? travel / dt : 0});
}

export function createNearbyAvatars({scene, runtime, play, validSeat, machineVersion = () => undefined,
  revision = () => undefined, now = () => performance.now()}) {
  const crowd = new THREE.Group();
  crowd.name = 'nearby-players';
  scene.add(crowd);
  const people = new Map();
  const rides = [];
  const motion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  let localAt = -Infinity, localTarget, localRev, sceneRev;
  const controls = createInteractionPoses(scene, runtime);

  function remove(person) {
    dropRide(person);
    person.root.removeFromParent();
    person.api.dispose();
  }

  // A republish can reuse a node id for a machine whose versions start over.
  // Gestures of the previous scene, the local receipt and the held peer
  // snapshot alike, end at once and never compare against the new versions.
  function retire() {
    const rev = revision();
    if (rev === sceneRev) return;
    sceneRev = rev;
    localAt = -Infinity;
    for (const person of people.values()) {
      person.actedAt = -Infinity;
      if (person.sample?.act) person.sample = {...person.sample, act:null};
    }
  }

  function receive(samples) {
    retire();
    rides.length = 0;
    const ids = new Set(samples.map(p => p.avatar));
    for (const [id, person] of people) {
      if (!ids.has(id)) {
        remove(person);
        people.delete(id);
      }
    }
    for (const sample of samples) {
      let person = people.get(sample.avatar);
      if (!person) {
        const root = buildHumanAvatar(sample);
        root.visible = false;
        crowd.add(root);
        person = {root, api:root.userData.avatarApi, goal:new THREE.Vector3(), facing:new THREE.Quaternion()};
        people.set(sample.avatar, person);
      }
      const {api, goal, facing, sample:prev} = person;
      if (prev) {
        if (prev.paletteId !== sample.paletteId) api.setPalette(sample.paletteId);
        if (prev.headwear !== sample.headwear) api.setHeadwear(sample.headwear);
        if (prev.style !== sample.style) api.setStyle(sample.style);
      }
      goal.set(sample.x, sample.y, sample.z);
      facing.setFromAxisAngle(Y, sample.yaw);
      if (person.ride && sample.vehicle) {
        const ride = person.ride;
        ride.from.copy(ride.group.position);
        ride.turn.copy(ride.group.quaternion);
        ride.duration = THREE.MathUtils.clamp(ride.age, .12, .25);
        ride.age = 0;
      }
      if (prev?.vehicle?.nodeId !== sample.vehicle?.nodeId) person.change = prev;
      person.sample = sample;
      const act = sample.act;
      if (!act) person.actedAt = -Infinity;
      else if (prev?.act?.nodeId !== act.nodeId || prev.act.stateRev !== act.stateRev)
        person.actedAt = now() - act.ageMs;
    }
  }

  function seatFrame(ref) {
    const rec = runtime.nodes.get(ref.nodeId);
    if (!rec?.group?.visible || rec.json.overrides?.visible === false || !validSeat(ref)) return null;
    const grip = rec.json.meta?.grips?.find(g => g.id === ref.gripId && g.pose === ref.pose);
    return grip && seatTransform(rec, grip);
  }

  function drive(person, dt, elapsed, reduced) {
    const { root, api, sample, change } = person;
    person.change = null;
    const ref = sample.vehicle;
    const rec = runtime.nodes.get(ref?.nodeId ?? person.ride?.id);
    const entering = !!ref;
    if (!rec?.group?.visible || !rec.content?.visible || !rec.content.userData.isVehicle ||
        rec.json.kind !== 'vehicle' || rec.json.params?.drivable === false || rec.json.overrides?.visible === false) {
      dropRide(person);
      root.visible = false;
      return entering;
    }
    if (person.ride && (person.ride.source !== rec.content || person.ride.json !== rec.json)) dropRide(person);
    if (entering && !person.ride) {
      person.ride = showRide(rec, sample, scene);
      person.ride.id = ref.nodeId;
    }
    const ride = person.ride;
    if (!ride) return false;
    const {group:car, pose} = ride;
    if (change) {
      const foot = entering ? change : sample;
      ride.parked = !entering && !rec.motion && !rec.json.parent &&
        Math.abs(pose.y - foot.y) < .55 && person.goal.distanceToSquared(car.position) < 16;
      ride.track = !foot.vehicle && !foot.seat && root.visible && !reduced
        ? boardingTrack(car, {...pose}, foot, entering, ride.track) : null;
    }
    // Keep the witnessed stop while the visible driver stands by the door.
    // A new observer cannot infer a parking position from a walking sample.
    if (!entering && (sample.seat || (!ride.parked && !ride.track) ||
        person.goal.distanceToSquared(car.position) > 4.5 ** 2)) {
      dropRide(person);
      root.visible = false;
      return false;
    }
    if (entering) roll(ride, person, dt, reduced);
    play.alignVehicle?.(car, pose, pose.yaw);
    // A mint parking bay marks the observer's pickup point. Only show the
    // translucent local shell within approach distance, before its collider.
    const separation = rec.group.position.distanceToSquared(car.position);
    const local = play.visibleVehicleId?.() === ride.id;
    if (local || rec.motion || rec.json.parent) clearGuide(ride);
    else if (!ride.guide && separation > .1) ride.guide = play.pickupGuide?.(ride.id, rec);
    if (ride.guide) {
      const bay = ride.guide;
      bay.visible = separation > .1 && !rides.some(other => other.guide?.visible && other.id === ride.id);
      const close = separation > 4.5 ** 2 && play.pickupInReach(rec.group.position);
      for (const part of bay.children) part.visible = close;
    }
    ride.cover = !local && (ride.guide || separation < 4.5 ** 2) ? rec.content : null;
    // Two visitors can pick the same car. At exactly the same wheel show
    // just one driver, with the local one taking priority over the replicas.
    car.visible = !(local && separation < .68 ** 2) &&
      !rides.some(r => r.id === ride.id && r.group.position.distanceToSquared(car.position) < .68 ** 2);
    if (car.visible) rides.push(ride);
    if (!car.visible) {
      if (ride.guide) ride.guide.visible = false;
      if (ride.track) car.userData.setDoor(ride.track.side, 0);
      ride.track = null;
      if (entering) { root.visible = false; return true; }
    }
    if (!entering && !ride.track) {
      root.scale.setScalar(1);
      return false;
    }
    root.visible = true;
    person.seated = person.atCounter = false;
    if (ride.track) {
      const state = entering ? pose : sample;
      if (!reduced && !animateBoarding(root, ride.track, state, entering, dt, elapsed)) return true;
      car.userData.setDoor(ride.track.side, 0);
      ride.track = null;
      if (!entering) return false;
    }
    placeDriver(root, pose, pose.yaw, car.userData.chassis);
    api.setPose('seated');
    api.update(dt, elapsed, {reducedMotion:reduced});
    return true;
  }

  // The confirmed machine window, the local receipt and presence acts
  // travel independently. A pose plays only while no source knows a newer
  // version of its node, so a hidden or anonymous operator still ends it.
  function superseded(nodeId, rev, t, own) {
    if (machineVersion(nodeId) > rev) return true;
    if (!own && t - localAt < 1250 && localTarget === nodeId && localRev >= rev) return true;
    for (const {sample:{act}} of people.values()) if (act?.nodeId === nodeId && act.stateRev > rev) return true;
    return false;
  }

  function tick(dt, elapsed) {
    retire();
    const t = now(), reduced = motion?.matches;
    rides.length = 0;
    const local = play.getHumanAvatar?.();
    let company = null, nearest = 3.25 ** 2;
    controls.begin();
    // A quick hand-off of one control must never light two hands at once.
    // A superseded pose stays dark; a cleared source cannot relight it.
    if (t - localAt < 1250 && superseded(localTarget, localRev, t, true)) localAt = -Infinity;
    if (t - localAt < 1250 && play.isWalkingInWorld()) controls.draw(local, localTarget, t-localAt, reduced);
    for (const person of people.values()) {
      const {root, api, goal, facing, sample} = person;
      if ((sample.vehicle || person.ride) && drive(person,dt,elapsed,reduced)) continue;
      const seat = sample.seat && seatFrame(sample.seat);
      if (sample.seat && !seat) { root.visible = false; continue; }
      let speed = 0;
      if (seat) {
        root.position.copy(seat.position);
        root.quaternion.copy(seat.orientation);
      } else if (!root.visible || person.seated || root.position.distanceToSquared(goal) > 9) {
        root.position.copy(goal);
        root.quaternion.copy(facing);
      } else {
        // Smooth the 5 Hz observations. Never extrapolate through a wall or
        // animate a walk across a new spawn, seat transition or reconnect.
        const distance = root.position.distanceTo(goal);
        const alpha = reduced ? 1 : 1 - Math.exp(-12 * dt);
        root.position.lerp(goal, alpha);
        root.quaternion.slerp(facing, alpha);
        speed = dt > 0 ? distance * alpha / dt : 0;
      }
      root.visible = true;
      const distance = local ? root.position.distanceToSquared(local.position) : Infinity;
      if (distance < nearest) {
        nearest = distance;
        company = person;
      }
      person.seated = !!seat;
      api.setPose(seat?.pose);
      const counterHeight = seat ? play.counterHeight(seat) : null;
      person.atCounter = counterHeight != null;
      api.update(dt, elapsed, {speed, reducedMotion:reduced, counterHeight});
      const act = sample.act;
      if (act && t - person.actedAt < 1250 && superseded(act.nodeId, act.stateRev, t)) person.actedAt = -Infinity;
      if (act) controls.draw(root, act.nodeId, t-person.actedAt, reduced);
    }
    controls.end();
    play.setCounterCompany?.(company);
  }

  function seatVisible(nodeId, gripId) {
    for (const {root, sample:{seat}} of people.values()) {
      if (root.visible && seat?.nodeId === nodeId && seat.gripId === gripId) return true;
    }
    return false;
  }
  function clear() {
    localAt = -Infinity;
    receive([]);
    controls.begin();
    controls.end();
    play.setCounterCompany?.(null);
  }
  return {receive, tick, rides, seatVisible, acted(item) {
    retire();
    localTarget = item.nodeId;
    localRev = item.stateRev;
    localAt = now();
  }, clear,
    dispose() { clear(); controls.dispose(); crowd.removeFromParent(); }};
}
