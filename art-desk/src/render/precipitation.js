// Zero-CPU-loop GPU TSL instanced precipitation system (rain streaks & soft swaying snow).
// Replaces runtime.js's 5,000-iteration CPU Matrix4.compose loop completely!
// Scales cleanly across Low/Medium/High via O(1) densityScale count truncation; works on WebGPU & WebGL2.
import * as THREE from 'three/webgpu';
import {
  Fn, uniform, float, vec2, vec3,
  positionLocal, positionWorld, attribute, uv, texture,
  fract, sin, cos, length, smoothstep, clamp, mix,
} from 'three/tsl';
import { WEATHER_UNIFORMS } from './weather-uniforms.js';

const MAX_RAIN = 4000;
const MAX_SNOW = 3000;
const VOL_W = 64;
const VOL_H = 34;

// A local height field lets precipitation continue beyond windows and open
// doors. Rebuild on structural edits or crossing a grid cell, never per drop.
const FIELD = 96;
const RES = 384;
const SCALE = RES / FIELD;
const SKY = -1e6;
export function roofField() {
  const data = new Float32Array(RES * RES).fill(SKY);
  const origin = new THREE.Vector2();
  const local = new THREE.Matrix4();
  let runtime, unsubscribe, dirty = true;
  const map = new THREE.DataTexture(data, RES, RES, THREE.RedFormat, THREE.FloatType);
  map.magFilter = map.minFilter = THREE.NearestFilter;
  map.needsUpdate = true;
  function bind(next) {
    unsubscribe?.();
    runtime = next;
    unsubscribe = next?.onNodeMutated(() => { dirty = true; });
    dirty = true;
  }
  function update(cam) {
    const ox = Math.round(cam.x / 16) * 16 - FIELD / 2;
    const oz = Math.round(cam.z / 16) * 16 - FIELD / 2;
    if (!dirty && ox === origin.x && oz === origin.y) return;
    origin.set(ox, oz);
    dirty = false;
    data.fill(SKY);
    function slab(m, width, height, depth) {
      // Flat box roofs and slabs, including rotated and scaled ones. Never
      // cover a whole group using a loose bounding box around its children.
      if (Math.abs(m[1]) + Math.abs(m[9]) > 1e-5 || Math.abs(m[5]) * height > 1.25) return;
      const a = m[0]*width/2, b = m[2]*width/2, c = m[8]*depth/2, d = m[10]*depth/2;
      const det = a*d - b*c;
      if (Math.abs(det)<.25 || Math.min(a*a + b*b,c*c + d*d) < .25) return;
      const top = m[13] + Math.abs(m[5])*height/2;
      const ex = Math.abs(a)+Math.abs(c), ez = Math.abs(b)+Math.abs(d);
      const x0 = Math.max(0, Math.floor((m[12]-ex-ox)*SCALE)), x1 = Math.min(RES, Math.ceil((m[12]+ex-ox)*SCALE));
      const z0 = Math.max(0, Math.floor((m[14]-ez-oz)*SCALE)), z1 = Math.min(RES, Math.ceil((m[14]+ez-oz)*SCALE));
      for (let z=z0;z<z1;z++) for (let x=x0;x<x1;x++) {
        const dx = ox+(x+.5)/SCALE-m[12], dz = oz+(z+.5)/SCALE-m[14];
        if (Math.abs(dx*d-dz*c)>Math.abs(det) || Math.abs(dz*a-dx*b)>Math.abs(det)) continue;
        const i = z*RES+x;
        data[i] = Math.max(data[i],top);
      }
    }
    if (runtime) for (const {json, content, group} of runtime.nodes.values()) {
      if (json.kind !== 'box' || !group.visible || !content?.visible) continue;
      if (content.geometry?.type === 'BoxGeometry') {
        content.updateWorldMatrix(true, false);
        const {width, height, depth} = content.geometry.parameters;
        slab(content.matrixWorld.elements, width, height, depth);
      } else if (json.params?.pack && content.userData.detail) {
        // Match bakeLevel's scale → yaw → translation. A merged mesh can
        // contain several unconnected roofs with sky between them.
        content.updateWorldMatrix(true, false);
        for (const part of json.params.pack.parts) {
          if (part.form !== 'block') continue;
          const [w,h,d] = part.size;
          for (const copy of part.copies) {
            const s = copy.scale ?? 1;
            local.makeRotationY((copy.yaw ?? 0) * Math.PI / 180).setPosition(...copy.p);
            local.premultiply(content.matrixWorld);
            slab(local.elements, w*s, h*s, d*s);
          }
        }
      }
    }
    map.needsUpdate = true;
  }
  return {map, origin, bind, update, dispose() {unsubscribe?.();map.dispose();}};
}

function makeSeedAttr(count, seedBase) {
  const arr = new Float32Array(count * 4);
  let a = seedBase >>> 0;
  const rnd = () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    arr[i * 4] = rnd();
    arr[i * 4 + 1] = rnd();
    arr[i * 4 + 2] = rnd();
    arr[i * 4 + 3] = rnd() * Math.PI * 2;
  }
  return new THREE.InstancedBufferAttribute(arr, 4);
}

// Crossed two-quad ribbon so streaks/flakes are visible from every azimuth without per-frame CPU billboarding
function buildCrossedQuad(w, h) {
  const hw = w / 2, hh = h / 2;
  const pos = new Float32Array([
    // Plane XY
    -hw, -hh, 0,   hw, -hh, 0,   hw, hh, 0,
    -hw, -hh, 0,   hw, hh, 0,   -hw, hh, 0,
    // Plane ZY
    0, -hh, -hw,   0, -hh, hw,   0, hh, hw,
    0, -hh, -hw,   0, hh, hw,    0, hh, -hw,
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,   0, 0,  1, 1,  0, 1,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

export function createPrecipitationSystem(scene) {
  const roofs = roofField();
  const fieldOrigin = uniform(roofs.origin);
  function exposure() {
    const cover = texture(roofs.map, positionWorld.xz.sub(fieldOrigin).div(FIELD)).r;
    return smoothstep(0, .1, positionWorld.y.sub(cover));
  }
  const uCameraPos = uniform(new THREE.Vector3());
  const uRainColor = uniform(new THREE.Color('#c8d9eb'));
  const uSnowColor = uniform(new THREE.Color('#f4f7fb'));

  let activeKind = 'none';
  let densityScale = 1.0;
  let rainMesh = null;
  let snowMesh = null;

  function buildRainMesh() {
    const geo = buildCrossedQuad(0.028, 0.85);
    geo.setAttribute('aSeed', makeSeedAttr(MAX_RAIN, 9187));

    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });

    mat.positionNode = Fn(() => {
      const seed = attribute('aSeed', 'vec4');
      const t = WEATHER_UNIFORMS.uTime;
      const wind = WEATHER_UNIFORMS.uWindDir.mul(WEATHER_UNIFORMS.uWindStrength);
      const speed = float(21.0).add(seed.w.mul(1.2));

      // Continuous wrap inside camera-centered 3D volume (ZERO CPU loops!)
      const rawX = seed.x.mul(VOL_W).add(wind.x.mul(t).mul(5.0)).sub(uCameraPos.x);
      const rawY = seed.y.mul(VOL_H).sub(t.mul(speed)).sub(uCameraPos.y);
      const rawZ = seed.z.mul(VOL_W).add(wind.y.mul(t).mul(5.0)).sub(uCameraPos.z);

      const cx = fract(rawX.div(VOL_W)).sub(0.5).mul(VOL_W).add(uCameraPos.x);
      const cy = fract(rawY.div(VOL_H)).sub(0.32).mul(VOL_H).add(uCameraPos.y);
      const cz = fract(rawZ.div(VOL_W)).sub(0.5).mul(VOL_W).add(uCameraPos.z);

      // Slant streak slightly along wind direction
      const local = positionLocal;
      const slantX = local.y.mul(wind.x.mul(-0.18));
      const slantZ = local.y.mul(wind.y.mul(-0.18));
      return vec3(cx.add(local.x).add(slantX), cy.add(local.y), cz.add(local.z).add(slantZ));
    })();

    mat.colorNode = uRainColor;
    mat.opacityNode = Fn(() => {
      const st = uv();
      // Soft tapered rain streak (no hard rectangular chopsticks!)
      const vFade = smoothstep(0.0, 0.25, st.y).mul(smoothstep(1.0, 0.55, st.y));
      const hFade = float(1.0).sub(smoothstep(0.0, 0.5, length(vec2(st.x.sub(0.5), float(0.0)))));
      const nightDim = mix(float(0.38), float(0.24), WEATHER_UNIFORMS.uNightFactor);
      return clamp(vFade.mul(hFade).mul(nightDim), 0.0, 0.55).mul(exposure());
    })();

    const mesh = new THREE.InstancedMesh(geo, mat, MAX_RAIN);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    mesh.name = 'gpu-rain';
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  }

  function buildSnowMesh() {
    const geo = buildCrossedQuad(0.11, 0.11);
    geo.setAttribute('aSeed', makeSeedAttr(MAX_SNOW, 4271));

    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    });

    mat.positionNode = Fn(() => {
      const seed = attribute('aSeed', 'vec4');
      const t = WEATHER_UNIFORMS.uTime;
      const wind = WEATHER_UNIFORMS.uWindDir.mul(WEATHER_UNIFORMS.uWindStrength);
      const fallSpeed = float(1.65).add(sin(seed.w).mul(0.35));

      const swayX = sin(t.mul(0.85).add(seed.w)).mul(1.35);
      const swayZ = cos(t.mul(0.68).add(seed.w.mul(1.7))).mul(1.35);

      const rawX = seed.x.mul(VOL_W).add(wind.x.mul(t).mul(1.4)).add(swayX).sub(uCameraPos.x);
      const rawY = seed.y.mul(VOL_H).sub(t.mul(fallSpeed)).sub(uCameraPos.y);
      const rawZ = seed.z.mul(VOL_W).add(wind.y.mul(t).mul(1.4)).add(swayZ).sub(uCameraPos.z);

      const cx = fract(rawX.div(VOL_W)).sub(0.5).mul(VOL_W).add(uCameraPos.x);
      const cy = fract(rawY.div(VOL_H)).sub(0.32).mul(VOL_H).add(uCameraPos.y);
      const cz = fract(rawZ.div(VOL_W)).sub(0.5).mul(VOL_W).add(uCameraPos.z);

      const flakeScale = float(0.65).add(fract(seed.w.mul(3.7)).mul(0.75));
      return vec3(cx, cy, cz).add(positionLocal.mul(flakeScale));
    })();

    mat.colorNode = uSnowColor;
    mat.opacityNode = Fn(() => {
      const d = length(uv().sub(0.5));
      const softCircle = float(1.0).sub(smoothstep(0.18, 0.48, d));
      const nightDim = mix(float(0.86), float(0.58), WEATHER_UNIFORMS.uNightFactor);
      return clamp(softCircle.mul(nightDim), 0.0, 0.92).mul(exposure());
    })();

    const mesh = new THREE.InstancedMesh(geo, mat, MAX_SNOW);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 2;
    mesh.name = 'gpu-snow';
    mesh.visible = false;
    scene.add(mesh);
    return mesh;
  }

  function applyCounts() {
    if (rainMesh) rainMesh.count = Math.max(200, Math.round(MAX_RAIN * densityScale));
    if (snowMesh) snowMesh.count = Math.max(200, Math.round(MAX_SNOW * densityScale));
  }

  function setWeather(weather, atmo = null) {
    const next = (weather === 'rain' || weather === 'snow') ? weather : 'none';
    activeKind = next;

    if (next === 'rain' && !rainMesh) rainMesh = buildRainMesh();
    if (next === 'snow' && !snowMesh) snowMesh = buildSnowMesh();

    if (rainMesh) rainMesh.visible = next === 'rain';
    if (snowMesh) snowMesh.visible = next === 'snow';

    if (atmo) {
      const night = atmo.night ?? 0;
      uRainColor.value.set('#c4d6ea').lerp(new THREE.Color('#5a6d8a'), night * 0.7);
      uSnowColor.value.set('#f5f8fc').lerp(new THREE.Color('#7f94b8'), night * 0.65);
    }
    applyCounts();
  }

  function setDensityScale(scale) {
    densityScale = Math.min(1, Math.max(0.15, Number(scale) || 1.0));
    applyCounts();
  }

  // No per-particle JS work.
  function update(cameraPos) {
    if (cameraPos) uCameraPos.value.copy(cameraPos);
    if (cameraPos && activeKind !== 'none') roofs.update(cameraPos);
  }

  function getStats() {
    return {
      active: activeKind,
      count: activeKind === 'rain' ? (rainMesh?.count ?? 0) : (activeKind === 'snow' ? (snowMesh?.count ?? 0) : 0),
      cpuIterationsPerFrame: 0,
    };
  }

  function dispose() {
    roofs.dispose();
    for (const m of [rainMesh, snowMesh]) {
      if (!m) continue;
      scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    rainMesh = null;
    snowMesh = null;
  }

  return { setWeather, setDensityScale, update, getStats, bindRoofs: roofs.bind, dispose };
}

// Small, world-space droplets from the driven vehicle's tyre patches. An
// airborne wheel cannot emit. Drops already in flight keep their own momentum.
export function createWheelSpray(scene, runtime) {
  const limit = 192;
  const ray = new THREE.Raycaster(undefined, new THREE.Vector3(0, -1, 0), 0, .66);
  const foot = new THREE.Vector3(), travel = new THREE.Vector3(), axis = new THREE.Vector3(0, 1, 0);
  const transform = new THREE.Object3D(), hits = [], roads = [], drops = [];
  let mesh, alpha, head = 0, residue = 0, lastVy = 0, seed = 427;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  function init() {
    const geometry = new THREE.OctahedronGeometry(1, 0);
    alpha = new THREE.InstancedBufferAttribute(new Float32Array(limit), 1);
    geometry.setAttribute('sprayOpacity', alpha);
    const material = new THREE.MeshBasicNodeMaterial({
      color: '#c4def4', transparent: true, depthWrite: false, fog: true,
    });
    material.opacityNode = attribute('sprayOpacity', 'float')
      .mul(mix(float(1), float(.58), WEATHER_UNIFORMS.uNightFactor));
    mesh = new THREE.InstancedMesh(geometry, material, limit);
    mesh.name = 'wheel-spray';
    mesh.visible = false;
    mesh.userData.noCastShadow = true;
    mesh.castShadow = mesh.frustumCulled = false;
    mesh.raycast = () => {};
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.renderOrder = 1;
    scene.add(mesh);
  }
  function reset() {
    if (mesh) { mesh.visible = false; mesh.count = 0; }
    head = residue = lastVy = 0;
    drops.length = 0;
  }
  function emit(vehicle, state, dt, wet) {
    const impact = state.grounded ? Math.min(1, Math.max(0, -lastVy - 2) / 9) : 0;
    lastVy = state.vy;
    const speed = Math.abs(state.speed);
    if (!state.grounded || speed < 2 && !impact) { residue = 0; return; }
    const drive = Math.min(1, speed / 22);
    // Sample the swept path at equal distances, independently of display rate.
    residue += Math.min(speed * dt, 1.4) * 3.7 * wet;
    const scatter = Math.floor(residue);
    residue -= scatter;
    const count = scatter + Math.round(impact * 21);
    if (!count) return;
    roads.length = 0;
    for (const { json, content } of runtime.nodes.values()) {
      if (json?.kind !== 'path' || json.params?.style !== 'asphalt' || !content?.visible || !content.parent?.visible) continue;
      content.updateWorldMatrix(true, true);
      roads.push(content);
    }
    if (!roads.length) return;
    const sinY = Math.sin(state.yaw), cosY = Math.cos(state.yaw);
    vehicle.updateWorldMatrix(true, false);
    for (const { pivot, radius } of vehicle.userData.wheels) {
      foot.copy(pivot.position);
      foot.y -= radius;
      foot.applyMatrix4(vehicle.matrixWorld);
      ray.ray.origin.copy(foot);
      ray.ray.origin.y += .34;
      hits.length = 0;
      ray.intersectObjects(roads, true, hits);
      if (!hits.length) continue;
      const side = Math.sign(pivot.position.x);
      for (let i = 0; i < count; ++i) {
        const drop = drops[head] ??= { p: new THREE.Vector3(), v: new THREE.Vector3() };
        head = (head + 1) % limit;
        const burst = i >= scatter;
        const force = burst ? impact : drive;
        const out = side * (burst ? 1.45 + random() * 4.35 : .18 + random() * 2.35) * force;
        const back = state.speed * (.015 + random() * .13);
        // At impact, water fans out at the edge of the tread over the
        // current step. Starting at the hub conceals that first frame.
        const edge = burst ? side * .115 : 0;
        const age = burst ? Math.min(.04, dt) * random() : dt * (i + random()) / scatter;
        drop.floor = hits[0].point.y;
        drop.v.set(out*cosY - back*sinY, (.88 + 2.6 * random()) * force, -out*sinY - back*cosY);
        drop.p.set(foot.x + cosY * edge - sinY * state.speed * age, drop.floor + .055, foot.z - sinY * edge - cosY * state.speed * age)
          .addScaledVector(drop.v, age);
        drop.p.y -= 4.9 * age * age;
        drop.v.y -= 9.8 * age;
        drop.radius = burst ? .016 + .025 * random() : .009 + .019 * random();
        drop.age = age;
        drop.light = ((burst ? .51 : .28) + random() * .49) * force;
      }
    }
  }
  function update(vehicle, state, dt, reduced) {
    const wet = WEATHER_UNIFORMS.uWetness.value;
    if (reduced || wet < .5 || WEATHER_UNIFORMS.uWeatherDetail.value < 1.5 ||
        !vehicle?.userData?.wheels?.length) { reset(); return; }
    for (const drop of drops) {
      if (drop.age >= .55) continue;
      drop.age += dt;
      drop.p.addScaledVector(drop.v, dt);
      drop.p.y -= 4.9 * dt * dt;
      drop.v.y -= 9.8 * dt;
    }
    emit(vehicle, state, dt, wet);
    if (!drops.length) return;
    if (!mesh) init();
    let n = 0;
    for (const drop of drops) {
      if (drop.age >= .55 || drop.p.y <= drop.floor) continue;
      transform.position.copy(drop.p);
      transform.quaternion.setFromUnitVectors(axis, travel.copy(drop.v).normalize());
      const r = drop.radius;
      transform.scale.set(r, r + .014 * drop.v.length(), r);
      transform.updateMatrix();
      mesh.setMatrixAt(n, transform.matrix);
      alpha.setX(n++, drop.light * (1 - drop.age / .55));
    }
    mesh.count = n;
    mesh.visible = n > 0;
    if (n) alpha.needsUpdate = mesh.instanceMatrix.needsUpdate = true;
    else { drops.length = 0; head = 0; }
  }
  return { update, reset, prepare() {
    if (!mesh) init();
    return mesh;
  }, dispose() {
    if (!mesh) return;
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh.dispose();
  } };
}
