import { Color, MeshStandardNodeMaterial, Vector4 } from 'three/webgpu';
import {
  abs, attribute, clamp, dot, float, floor, fract, fwidth, materialColor, materialEmissive, materialRoughness,
  max, mix, modelScale, normalGeometry, sin, smoothstep, texture, uniform, uv, vec2, vec3,
  cameraPosition, normalWorld, positionWorld, modelWorldMatrixInverse, positionLocal, vec4, Fn, If,
} from 'three/tsl';
import { getProceduralTextureSet } from './textures.js';
import { roadVehicles } from '../objects/vehicle.js';
import { WEATHER_UNIFORMS as weather } from './weather-uniforms.js';

// BoxGeometry maps +Y to UV with v increasing towards local -Z. Put
// road markings on the uphill face only. No extra surface or z-fighting.
export function rampMaterial({ color, roughness, metalness }, direction) {
  const mat = new MeshStandardNodeMaterial({ color, roughness, metalness });
  mat.userData.managed = true;
  const cross = abs(uv().x.sub(0.5));
  const forward = direction > 0 ? uv().y : float(1).sub(uv().y);
  const row = forward.add(cross.mul(0.53)).mul(4);
  const aa = clamp(fwidth(row).mul(0.6), 0.005, 0.19);
  const stripe = float(1).sub(smoothstep(float(0.13).sub(aa), float(0.13).add(aa), abs(fract(row).sub(0.5))));
  const lane = float(1).sub(smoothstep(0.275, 0.29, cross));
  const mask = stripe.mul(lane).mul(max(normalGeometry.y, 0))
    .mul(smoothstep(0.9, 1.15, row)).mul(float(1).sub(smoothstep(3.85, 4, row)));
  const paint = vec3(0.99, 0.69, 0.27);
  // Caution stripes across the high lip read from the return lane.
  const edge = max(normalGeometry.z.mul(direction > 0 ? -1 : 1), 0);
  const band = uv().x.mul(9).add(uv().y.mul(.52));
  const feather = clamp(fwidth(band).mul(.55), .005, .23);
  const bars = edge.mul(float(1).sub(smoothstep(float(.21).sub(feather), float(.21).add(feather), abs(fract(band).sub(.5)))));
  mat.colorNode = mix(materialColor.rgb, paint, mask.max(bars));
  mat.emissiveNode = materialEmissive.add(paint.mul(mask).mul(weather.uNightFactor.add(0.13)));
  // A gritty non-slip deck scatters the low sun. A smooth clear coat here
  // used to erase all three chevrons on the approach.
  const surface = max(normalGeometry.y, 0);
  mat.roughnessNode = mix(materialRoughness, mix(float(.91),float(.74),mask), surface);
  return mat;
}

// Reflect the two nearest light clusters in the asphalt itself. Resolve
// the actual mesh transform after suspension; no light, card or extra draw.
const reflections = new WeakMap();
function stripSource() {
  return {
    centre: uniform(new Vector4(0, 0, 0, 0)),
    axes: uniform(new Vector4(1, 0, 0, 0)),
    radiance: uniform(new Color(0)),
    lampTint: uniform(new Color(0)),
    front: uniform(new Vector4()),
    rear: uniform(new Vector4()),
  };
}

function bindStrip(source, mesh, d2) {
  const rgb = source.radiance.value;
  const lampTint = source.lampTint.value;
  if (!mesh) { rgb.setRGB(0, 0, 0); lampTint.setRGB(0, 0, 0); return; }
  const { strip, front, rear } = mesh.userData.roadLights, m = mesh.matrixWorld.elements;
  const width = Math.hypot(m[0], m[2]), length = Math.hypot(m[8], m[10]);
  const h = strip.height;
  source.centre.value.set(m[12] + m[4] * h, m[13] + m[5] * h, m[14] + m[6] * h, strip.width * width * .5);
  source.axes.value.set(m[0] / width, m[2] / width, strip.length * length * .5, Math.hypot(m[4], m[5], m[6]));
  lampTint.copy(mesh.material.emissive).multiplyScalar(mesh.material.emissiveIntensity * Math.min(1, (900 - d2) / 450));
  rgb.set(strip.color).multiply(lampTint);
  // Axle offsets relative to the live undertray. Include dive and rebound.
  const bind = (v, [z, y, spacing]) => {
    const tx = (y - h) * m[4] + z * m[8], tz = (y - h) * m[6] + z * m[10];
    v.set((tz * m[0] - tx * m[2]) / width, (y - h) * m[5] + z * m[9], spacing * width, width);
  };
  bind(source.front.value, front);
  bind(source.rear.value, rear);
}

export function syncRoadReflections(runtime, camera, nearby) {
  if (weather.uWetness.value <= 0 || weather.uWeatherDetail.value <= 1.5) return 0;
  let first, second, near = 900, far = 900;
  for (const { content } of roadVehicles(runtime, nearby)) {
    const mesh = content.userData.chassis?.children.find(o => o.userData.roadLights);
    if (!mesh?.material?.emissiveMap || !mesh.material.visible || mesh.material.opacity <= 0) continue;
    const emission = mesh.material.emissive;
    if (mesh.material.emissiveIntensity <= 0 || !emission || !(emission.r || emission.g || emission.b)) continue;
    let o = mesh;
    while (o?.visible) o = o.parent;
    if (o) continue;
    mesh.updateWorldMatrix(true, false);
    const m = mesh.matrixWorld.elements;
    if (Math.hypot(m[0], m[2]) < .01 || Math.hypot(m[8], m[10]) < .01 || m[5] <= 0) continue;
    const p = camera.position;
    const d2 = (p.x - m[12]) ** 2 + (p.y - m[13]) ** 2 + (p.z - m[14]) ** 2;
    if (d2 < near || (d2 === near && first && mesh.userData.neonStrip && !first.userData.neonStrip)) {
      second = first; far = near; near = d2; first = mesh;
    } else if (d2 < far || (d2 === far && second && mesh.userData.neonStrip && !second.userData.neonStrip)) {
      far = d2; second = mesh;
    }
  }
  for (const rec of runtime.nodes.values()) {
    if (rec.json?.kind !== 'path' || rec.json.params?.style !== 'asphalt') continue;
    for (const child of rec.content?.children || []) {
      const slots = reflections.get(child.material);
      if (!slots) continue;
      bindStrip(slots[0], first, near);
      bindStrip(slots[1], second, far);
    }
  }
  // Keep reporting undertray count. A car with the strip switched off still has lamps.
  return Number(!!first?.userData.neonStrip) + Number(!!second?.userData.neonStrip);
}

function reflectedStrip({ centre, axes, radiance, lampTint, front, rear }, detail, pool) {
  // Continue the view ray through the road to the mirrored underside. Only
  // near-horizontal, damp asphalt can receive a reflection within reach.
  const eye = cameraPosition.sub(positionWorld);
  const lift = centre.y.sub(positionWorld.y);
  const ray = eye.xz.div(max(eye.y, .12));
  const road = positionWorld.xz.sub(centre.xz);
  const local = v => vec2(dot(v, axes.xy), dot(v, vec2(axes.y.negate(), axes.x)));
  const ripple = detail.sub(.5).mul(.24);
  const hit = local(road.sub(ray.mul(lift.add(ripple))));
  const delta = abs(hit).sub(vec2(centre.w, axes.z));
  // The visible strip is the exposed rim. Shadow the ray where the tyres
  // interrupt it, including at grazing angles and on the far shoulder.
  const blur = mix(float(.36), float(.13), pool);
  const edge = max(delta.x, delta.y);
  const rim = float(1).sub(smoothstep(.012, blur, abs(edge)));
  const offset = abs(local(road));
  const tyre = vec2(centre.w.mul(1.18), axes.z.mul(.72));
  const wheel = abs(local(road).add(hit).mul(.5)).sub(tyre);
  const view = local(eye.xz).div(max(eye.xz.length(), .01));
  const facing = hit.mul(view);
  const exposed = smoothstep(-.02, .69, mix(facing.y, facing.x, smoothstep(-.09, .09, delta.x.sub(delta.y))));
  const open = smoothstep(.235, .52, wheel.length());
  const reach = float(1).sub(smoothstep(1.7, 4.8, ray.length().mul(lift)));
  const mirror = rim.mul(open).mul(reach).mul(exposed);
  // Diffuse spill is fixed to the underside even when the eye moves.
  // Retain a dark contact patch at each wheel.
  const side = abs(offset.x.sub(centre.w));
  const skirt = float(1).sub(smoothstep(.015, .54, side))
    .mul(float(1).sub(smoothstep(.68, .98, offset.y.div(max(.05, axes.z)))));
  const spill = skirt.mul(smoothstep(.23, .48, offset.sub(tyre).length())).mul(.35);
  const mask = mirror.mul(.48).add(spill.mul(.65));
  const contact = smoothstep(.01, .12, lift).mul(float(1).sub(smoothstep(.36, .85, lift.div(max(.08, axes.w)))));
  // Project the paired lamps onto the same plane as the strip. Break up
  // the highlights along the viewing ray with the existing wet aggregate.
  const nose = smoothstep(-.05, .05, view.y);
  const lamps = mix(rear, front, nose);
  const sign = nose.mul(2).sub(1);
  const glassY = lift.add(lamps.y);
  const beam = local(road.sub(ray.mul(glassY.add(ripple.mul(1.6)))));
  const dx = abs(abs(beam.x).sub(lamps.z));
  const dz = abs(beam.y.sub(lamps.x));
  const cone = smoothstep(.13, .64, abs(view.y));
  const outside = smoothstep(-.015, .28, local(road).y.sub(lamps.x).mul(sign));
  const soft = mix(float(.48), float(.23), pool).mul(lamps.w);
  const flare = soft.add(clamp(ray.length(), 0, 5).mul(.24));
  const falloff = vec2(dx.div(max(.08, soft)), dz.div(max(.08, flare))).length();
  const lens = float(1).sub(smoothstep(.09, 1.13, falloff));
  const colour = mix(vec3(1, .024, .059), vec3(1, .827, .49), nose);
  const glow = colour.mul(lampTint).mul(lens).mul(cone).mul(outside).mul(.79);
  return radiance.mul(mask).add(glow).mul(contact).mul(smoothstep(.05, .38, eye.y));
}

// Markings use metres across the carriageway. Paint wears in the aggregate,
// and rain collects first at the low shoulders and in the wheel tracks.
// Pixel coverage for a finite band in metres. Integrating both edges keeps
// the line from widening or glittering when it becomes narrower than a pixel.
function paintBand(coord, half) {
  const pixel = max(fwidth(coord), .0001);
  const edge = float(half).sub(abs(coord));
  return clamp(edge.div(pixel).add(.5), 0, float(half * 2).div(pixel).min(1));
}

export function coastDeckMaterial(color, stripe) {
  const mat = new MeshStandardNodeMaterial({ color, roughness: .91 });
  mat.userData.managed = true;
  const { noiseTex } = getProceduralTextureSet();
  const grain = texture(noiseTex, positionLocal.xz.mul(.68)).y.sub(.5);
  const patch = texture(noiseTex, positionLocal.xz.mul(vec2(.16, .055))).x.sub(.5);
  const top = max(normalGeometry.y, 0);
  const wet = weather.uWetness.mul(top);
  const snow = weather.uSnowAmount.mul(top);
  let road = materialColor.rgb.mul(grain.mul(.55).add(patch.mul(.32)).add(1));
  if (stripe) {
    const mask = paintBand(positionLocal.x, stripe.width / 2)
      .mul(paintBand(positionLocal.z, stripe.length / 2)).mul(top);
    const paint = vec3(...new Color(stripe.color).toArray()).mul(grain.mul(.24).add(.95));
    road = mix(road, paint, mask);
    mat.emissiveNode = paint.mul(mask).mul(weather.uNightFactor.mul(.12)).mul(float(1).sub(snow));
  }
  mat.colorNode = mix(road.mul(float(1).sub(wet.mul(.25))), vec3(.87, .92, .99), snow);
  const dry = materialRoughness.add(grain.mul(.12));
  mat.roughnessNode = mix(mix(dry, patch.mul(.22).add(.56), wet), float(.8), snow);
  return mat;
}

export function asphaltMaterial(color, halfWidth) {
  const mat = new MeshStandardNodeMaterial({ color, roughness: 0.66 });
  mat.userData.managed = true;
  const { noiseTex } = getProceduralTextureSet();
  const width = uniform(halfWidth);
  const cross = abs(uv().x);
  const edge = width.sub(cross);
  const detail = texture(noiseTex, uv().mul(0.7)).y;
  const patches = texture(noiseTex, uv().mul(vec2(0.14, 0.065))).x;
  const aa = max(fwidth(uv().x).mul(0.65), 0.009);
  const band = (d, r) => float(1).sub(smoothstep(float(r).sub(aa), float(r).add(aa), abs(d)));
  const doubleYellow = band(cross.sub(0.124), 0.052).mul(smoothstep(1.4, 2.1, width));
  const edgeWhite = band(edge.sub(0.32), 0.071).mul(smoothstep(0.55, 1.2, width));
  const tracks = abs(cross.sub(width.mul(0.49))).sub(0.79);
  const wear = band(tracks, 0.23);
  const drainage = float(1).sub(smoothstep(0.03, 0.64, edge));
  const pool = smoothstep(0.53, 0.75, patches.add(drainage.mul(0.22)).add(wear.mul(0.08)));
  const wet = weather.uWetness.mul(float(0.48).add(pool.mul(0.52)));
  let road = materialColor.rgb.mul(float(0.54).add(detail.mul(0.76)).add(patches.mul(0.26)));
  road = road.mul(float(1).sub(wear.mul(0.19)).sub(wet.mul(0.34)));
  const coverage = smoothstep(0.06, 0.29, detail);
  road = mix(road, vec3(0.97, 0.49, 0.072), doubleYellow.mul(coverage));
  road = mix(road, vec3(0.84, 0.79, 0.65), edgeWhite.mul(coverage));
  const snow = weather.uSnowAmount.mul(float(1).sub(wear.mul(0.78)));
  mat.colorNode = mix(road, vec3(0.87, 0.92, 0.99), snow);
  const dry = materialRoughness.add(detail.sub(0.5).mul(0.34)).sub(wear.mul(0.09));
  mat.roughnessNode = clamp(mix(mix(dry, float(0.08), wet), float(0.68), snow), 0.07, 0.98);
  const sources = [stripSource(), stripSource()];
  reflections.set(mat, sources);
  mat.emissiveNode = Fn(() => {
    const result = materialEmissive.rgb.toVar();
    If(weather.uWetness.greaterThan(0).and(weather.uWeatherDetail.greaterThan(1.5)), () => {
      const reflection = reflectedStrip(sources[0], detail, pool).add(reflectedStrip(sources[1], detail, pool));
      const film = wet.mul(wet).mul(detail.add(.04)).mul(smoothstep(.95, .995, normalWorld.y)).mul(.49);
      result.addAssign(reflection.mul(film));
    });
    return result;
  })();
  return mat;
}

// BoxGeometry maps the same UV square onto each face. Scale the pattern by
// the corresponding local dimensions so a cabinet and a wall share a gauge.
let plankNodes, tileNodes;
export function panelMaterial({ color, roughness, metalness, finish }) {
  const mat = new MeshStandardNodeMaterial({ color, roughness, metalness });
  mat.userData.managed = true;
  return Object.assign(mat, finish === 'plank' ? (plankNodes ??= makePanelNodes(true))
    : (tileNodes ??= makePanelNodes(false)));
}

function makePanelNodes(wood) {
  const dims = attribute('coastDimensions', 'vec4').toVarying().setInterpolation('flat');
  const faceSize = vec2(mix(dims.x, dims.z, abs(normalGeometry.x)),
    mix(dims.y, dims.z, abs(normalGeometry.y)));
  const pos = uv().mul(faceSize);
  const grid = pos.mul(wood ? vec2(0.48, 4.6) : vec2(2.5, 5));
  const row = floor(grid.y);
  const staggered = vec2(grid.x.add(fract(row.mul(wood ? 0.382 : 0.5))), grid.y);
  const cell = floor(staggered);
  const variation = fract(sin(dot(cell, vec2(47.71, 19.17))).mul(4178.42));
  const edge = float(0.5).sub(abs(fract(staggered).sub(0.5)));
  const joint = wood ? vec2(0.002, 0.013) : vec2(0.008, 0.015);
  // Derivatives before the row offset avoid visible seams along staggered ends.
  const aa = max(fwidth(grid).mul(0.55), vec2(0.001));
  const interior = smoothstep(joint.sub(aa), joint.add(aa), edge);
  const coverage = mix(interior.x.mul(interior.y), float(1), smoothstep(0.13, 0.45, max(aa.x, aa.y)));
  const { noiseTex } = getProceduralTextureSet();
  const grain = texture(noiseTex, pos.mul(wood ? vec2(0.19, 2.1) : vec2(0.7))).y;
  const tone = variation.sub(0.5).mul(wood ? 0.38 : 0.2).add(grain.sub(0.5).mul(wood ? 0.35 : 0.1));
  const face = materialColor.rgb.mul(tone.add(1));
  const grout = wood ? materialColor.rgb.mul(0.24) : mix(materialColor.rgb, vec3(0.69, 0.62, 0.57), 0.48);
  const colorNode = mix(grout, face, coverage);
  const roughnessNode = mix(float(0.84), clamp(materialRoughness.add(tone.mul(0.4)), 0.1, 1), coverage);
  return { colorNode, roughnessNode };
}

let windowNodes;
// A twelve-triangle facade finish for solid blocks. The UV grid wraps all
// vertical faces, leaving the roof free. Window panes participate in the
// environment reflection and change brightness with the actual sky.
export function windowMaterial({ color, roughness, metalness }) {
  const mat = new MeshStandardNodeMaterial({ color, roughness, metalness });
  mat.userData.managed = true;
  return Object.assign(mat, windowNodes ??= makeWindowNodes());
}

function makeWindowNodes() {
  // Fractional interpolation error in a light seed would sparkle on camera moves.
  const dims = attribute('coastDimensions', 'vec4').toVarying().setInterpolation('flat');
  // Measure the finished building, including a parent's nonuniform scale.
  // Wide and narrow bays have different framing, constant across camera LODs.
  const height = modelScale.y.mul(dims.y);
  const span = mix(modelScale.x.mul(dims.x), modelScale.z.mul(dims.z), abs(normalGeometry.x));
  const wide = smoothstep(13.2, 14.8, span);
  const gallery = smoothstep(24, 38, height).mul(wide);
  const roundCount = v => max(floor(v.add(0.5)), 1);
  const columns = roundCount(span.div(wide.mul(0.83).add(2.2)));
  const floors = roundCount(height.div(3.24));
  const grid = uv().mul(vec2(columns, floors));
  const cell = fract(grid);
  const border = abs(cell.sub(0.5));
  const vertical = float(1).sub(abs(normalGeometry.y));
  const feather = clamp(fwidth(grid).mul(0.5), 0.005, 0.15);
  const inside = (a, r, aa) => float(1).sub(smoothstep(float(r).sub(aa), float(r).add(aa), a));
  // Narrow elevations have a taller central bay. Broad fronts group panes
  // along continuous horizontal rails. Keep the room grid stable on rotation.
  const tall = smoothstep(14,24,height).mul(vertical);
  const pier = tall.mul(gallery.oneMinus());
  const first = tall.mul(inside(grid.y,1,feather.y));
  const top = tall.mul(inside(floors.sub(grid.y),1,feather.y));
  const middle = abs(floor(grid.x).add(.5).sub(columns.mul(.5)));
  const centre = pier.mul(inside(middle,.65,.05));
  const halfWidth = mix(gallery.mul(.135).add(.35).sub(centre.mul(.067)),float(.414),first);
  const halfHeight = mix(centre.mul(.072).sub(wide.mul(.06)).add(.312),float(.397),first);
  const opening = inside(border.x,halfWidth,feather.x).mul(inside(border.y,halfHeight,feather.y)).mul(vertical);
  const frameX = inside(border.x,.017,feather.x);
  const frameY = inside(abs(cell.y.sub(.643)),.014,feather.y).mul(max(first,centre));
  const pane = inside(border.x,halfWidth.sub(.025),feather.x).mul(inside(border.y,halfHeight.sub(.03),feather.y))
    .mul(max(frameX,frameY).oneMinus()).mul(vertical);
  const seed = dot(floor(grid), vec2(47.71, 19.17)).add(dot(normalGeometry, vec3(15.2, 0, 6.9)))
    .add(dot(materialColor.rgb, vec3(8.7, 3.4, 5.8)));
  const room = fract(sin(seed.add(dims.w)).mul(4178.42));
  // Glazing, the recessed frame and the blinds sit on three planes. Trace
  // the view in the box's own metre scale, including rotated modular walls.
  const localEye = modelWorldMatrixInverse.mul(vec4(cameraPosition,1)).xyz;
  const ray = positionLocal.sub(localEye).mul(modelScale);
  const across = ray.x.mul(normalGeometry.z).sub(ray.z.mul(normalGeometry.x));
  const slope = vec2(across,ray.y).div(max(.1,abs(dot(ray,normalGeometry))));
  const travel = clamp(slope,-4,4).mul(vec2(columns,floors)).div(max(vec2(span,height),vec2(.5)));
  const recess = cell.sub(.5).add(travel.mul(.16));
  const clear = inside(abs(recess.x), halfWidth.sub(.044),feather.x)
    .mul(inside(abs(recess.y),halfHeight.sub(.042),feather.y));
  const fabric = cell.add(travel.mul(.39));
  const pattern = fract(room.mul(39.78).add(.126));
  const on = smoothstep(.765,.81,room.add(weather.uNightFactor.mul(.205)));
  const transom = smoothstep(.58,.73,fabric.y);
  const finish = materialColor.rgb.mul(float(1).sub(vertical.mul(smoothstep(0.85, 0.99, cell.y)).mul(0.28)));
  const base = float(1).sub(smoothstep(0.025, 0.17, grid.y)).mul(vertical);
  const sill = inside(abs(cell.y.add(halfHeight).sub(0.477)), 0.027, feather.y)
    .mul(inside(border.x, halfWidth.add(0.044), feather.x)).mul(vertical);
  const endBand = max(first,top);
  const fascia = inside(abs(cell.y.sub(.922)),.038,feather.y).mul(vertical)
    .mul(max(endBand,gallery.mul(.66).add(.19)));
  const rib = inside(abs(border.x.sub(.432)),.033,feather.x).mul(pier);
  const ribbon = inside(border.y,.313,feather.y).mul(gallery).mul(vertical);
  const baseCoat = finish.mul(float(1).sub(base.mul(.57)).sub(first.mul(.26)));
  const enamel = mix(baseCoat,materialColor.rgb.mul(.16).add(vec3(.01,.044,.064)),max(ribbon,centre).mul(.8));
  const trim = mix(materialColor.rgb,vec3(.99,.845,.62),.71);
  const plaster = mix(enamel,trim,max(max(sill,fascia),rib));
  const wall = mix(plaster,vec3(.036,.034,.046),opening);
  const sideCurtains = smoothstep(.48,.53,pattern);
  const edge = mix(fabric.y,abs(fabric.x.sub(.5)).add(.27),sideCurtains);
  const lowered = smoothstep(.31,.39,pattern).mul(smoothstep(-.024,.024,
    edge.sub(fract(pattern.mul(4.71)).mul(.35).add(.34))));
  const slats = sin(edge.mul(74)).mul(smoothstep(.012,.06,max(feather.x,feather.y)).oneMinus()).mul(.13).add(.7);
  const drape = mix(vec3(.49,.23,.12),vec3(.91,.79,.64),fract(pattern.mul(11.1))).mul(slats);
  const reflection = mix(vec3(.014,.03,.053),vec3(.073,.174,.2),room);
  const shade = smoothstep(.48,.82,recess.y.add(.5)).mul(.51).oneMinus();
  const glass = mix(vec3(.026,.023,.036),mix(reflection,drape,lowered.mul(.72)).mul(shade),clear);
  const snow = weather.uSnowAmount.mul(max(normalGeometry.y, 0));
  const colorNode = mix(mix(wall, glass, pane), vec3(0.85, 0.91, 0.98), snow);
  const roughnessNode = mix(materialRoughness, float(0.18).add(lowered.mul(0.19)), pane);
  const light = mix(vec3(1,.34,.12),vec3(1,.72,.41),pattern);
  const tone = mix(light,vec3(.55,.77,.96),smoothstep(.81,.88,pattern));
  const lightFalloff = smoothstep(.13,.32,cell.y).mul(smoothstep(.56,.83,cell.y).oneMinus());
  const spill = mix(vec3(1),drape,lowered.mul(.84)).mul(transom.mul(.38).oneMinus())
    .mul(lightFalloff.mul(.43).add(.82));
  const emissiveNode = materialEmissive.add(tone.mul(spill).mul(pane).mul(clear).mul(on).mul(weather.uNightFactor)
    .mul(fract(pattern.mul(7.33)).mul(1.18).add(.43)));
  return { colorNode, roughnessNode, emissiveNode };
}
