import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs, clamp, dot, float, floor, fract, fwidth, materialColor, materialEmissive, materialRoughness,
  max, mix, normalGeometry, sin, smoothstep, texture, uniform, uv, vec2, vec3,
} from 'three/tsl';
import { getProceduralTextureSet } from './textures.js';
import { WEATHER_UNIFORMS as weather } from './weather-uniforms.js';

// Markings use metres across the carriageway. Paint wears in the aggregate,
// and rain collects first at the low shoulders and in the wheel tracks.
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
  return mat;
}

// BoxGeometry maps the same UV square onto each face. Scale the pattern by
// the corresponding local dimensions so a cabinet and a wall share a gauge.
export function panelMaterial({ size: [w, h, d], color, roughness, metalness, finish }) {
  const mat = new MeshStandardNodeMaterial({ color, roughness, metalness });
  mat.userData.managed = true;
  const wood = finish === 'plank';
  const depth = uniform(d);
  const faceSize = vec2(mix(uniform(w), depth, abs(normalGeometry.x)),
    mix(uniform(h), depth, abs(normalGeometry.y)));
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
  mat.colorNode = mix(grout, face, coverage);
  mat.roughnessNode = mix(float(0.84), clamp(materialRoughness.add(tone.mul(0.4)), 0.1, 1), coverage);
  return mat;
}

// A twelve-triangle facade finish for solid blocks. The UV grid wraps all
// vertical faces, leaving the roof free. Window panes participate in the
// environment reflection and change brightness with the actual sky.
export function windowMaterial({ size: [w, h, d], color, roughness, metalness }) {
  const mat = new MeshStandardNodeMaterial({ color, roughness, metalness });
  mat.userData.managed = true;
  const bay = h < 11 ? 2.85 : h < 17 ? 2.24 : 1.84;
  const columns = mix(uniform(Math.max(1, Math.round(w / bay))),
    uniform(Math.max(1, Math.round(d / bay))), abs(normalGeometry.x));
  const grid = uv().mul(vec2(columns, uniform(Math.max(1, Math.round(h / 3.1)))));
  const cell = fract(grid);
  const border = abs(cell.sub(0.5));
  const vertical = float(1).sub(abs(normalGeometry.y));
  const feather = clamp(fwidth(grid).mul(0.5), 0.005, 0.15);
  const inside = (a, r, aa) => float(1).sub(smoothstep(float(r).sub(aa), float(r).add(aa), a));
  const opening = inside(border.x, 0.415, feather.x).mul(inside(border.y, 0.305, feather.y)).mul(vertical);
  const pane = inside(border.x, 0.382, feather.x).mul(inside(border.y, 0.27, feather.y))
    .mul(float(1).sub(inside(border.x, 0.018, feather.x))).mul(vertical);
  const seed = dot(floor(grid), vec2(47.71, 19.17)).add(dot(normalGeometry, vec3(15.2, 0, 6.9)));
  const room = fract(sin(seed.add(uniform(w * 17.7 + h * 4.12 + d))).mul(4178.42));
  const on = smoothstep(0.73, 0.78, room.add(weather.uNightFactor.mul(0.22)));
  const transom = smoothstep(0.62, 0.7, cell.y);
  const finish = materialColor.rgb.mul(float(1).sub(vertical.mul(smoothstep(0.85, 0.99, cell.y)).mul(0.28)));
  const base = float(1).sub(smoothstep(0.025, 0.17, grid.y)).mul(vertical);
  const sill = inside(abs(cell.y.sub(0.175)), 0.028, feather.y).mul(opening.add(0.5)).mul(vertical);
  const fascia = inside(abs(cell.y.sub(0.91)), 0.025, feather.y).mul(vertical);
  const plaster = mix(finish.mul(float(1).sub(base.mul(0.55))), vec3(0.95, 0.765, 0.56), sill.add(fascia.mul(0.56)));
  const wall = mix(plaster, vec3(0.032, 0.025, 0.048), opening);
  const lowered = smoothstep(0.35, 0.41, room).mul(smoothstep(0.0, 0.055,
    cell.y.sub(room.mul(0.55).add(0.12))));
  const slats = sin(cell.y.mul(90)).mul(float(1).sub(smoothstep(0.018, 0.06, feather.y))).mul(0.11).add(0.68);
  const drape = mix(vec3(0.65, 0.32, 0.14), vec3(0.94, 0.84, 0.65), room).mul(slats);
  const glass = mix(mix(vec3(0.018, 0.035, 0.055), vec3(0.082, 0.18, 0.22), room), drape, lowered.mul(0.75));
  const snow = weather.uSnowAmount.mul(max(normalGeometry.y, 0));
  mat.colorNode = mix(mix(wall, glass, pane), vec3(0.85, 0.91, 0.98), snow);
  mat.roughnessNode = mix(materialRoughness, float(0.18).add(lowered.mul(0.19)), pane);
  const warm = mix(vec3(1, 0.39, 0.14), vec3(1, 0.72, 0.42), room);
  mat.emissiveNode = materialEmissive.add(warm.mul(pane).mul(on).mul(weather.uNightFactor)
    .mul(float(1.6).sub(transom.mul(0.82))));
  return mat;
}
