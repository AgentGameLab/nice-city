import { BufferGeometry, Float32BufferAttribute, Mesh } from 'three';
import {
  abs, dot, float, floor, fract, fwidth, max, mix, positionWorld, sin, smoothstep, texture, vec2, vec3,
} from 'three/tsl';
import { getProceduralTextureSet } from './textures.js';
import { WEATHER_UNIFORMS as weather } from './weather-uniforms.js';

// Only the empty template's unmodified plane needs a surround. Authored
// ground, terrain, transforms and overrides keep their own silhouette.
function templateFloor(nodes) {
  const rec = nodes.get('n_ground');
  const n = rec?.json;
  if (n?.kind !== 'ground' || n.parent || n.meta?.workId || !rec.content?.material?.colorNode
    || Object.keys(n.params || {}).length || Object.keys(n.overrides || {}).length
    || n.transform?.p?.some(v => v !== 0) || n.transform?.r?.some(v => v !== 0)
    || n.transform?.s?.some(v => v !== 1)) return null;
  for (const r of nodes.values()) if (r.json?.kind === 'terrain') return null;
  return rec.content;
}

// Four coplanar trapezoids, meeting the existing plane exactly at its rim.
// Keep this outside the editable group, its pick targets and framing bounds.
function surroundGeometry(half) {
  const geometry = new BufferGeometry();
  const vertices = [], normals = [], indices = [];
  for (const d of [half, 2048]) {
    vertices.push(-d, 0, -d, -d, 0, d, d, 0, d, d, 0, -d);
    for (let i = 0; i < 4; i++) normals.push(0, 1, 0);
  }
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    indices.push(i, i + 4, j + 4, i, j + 4, j);
  }
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setIndex(indices);
  return geometry;
}

function finish(material) {
  const { colorNode, roughnessNode } = material;
  const { noiseTex } = getProceduralTextureSet(128);
  const pos = positionWorld.xz;
  const grid = pos.mul(vec2(0.8, 1.25));
  const block = vec2(grid.x.add(fract(floor(grid.y).mul(0.5))), grid.y);
  const edge = float(0.5).sub(abs(fract(block).sub(0.5)));
  const aa = max(fwidth(grid).mul(0.55), vec2(0.002));
  const seam = vec2(0.006, 0.009);
  const face = smoothstep(seam.sub(aa), seam.add(aa), edge);
  const fade = smoothstep(0.04, 0.20, max(aa.x, aa.y));
  const mortar = float(1).sub(face.x.mul(face.y)).mul(float(1).sub(fade));
  const grain = texture(noiseTex, pos.mul(0.34)).y;
  const pool = texture(noiseTex, pos.mul(0.083)).x;
  const stone = mix(fract(sin(dot(floor(block), vec2(47.71, 19.17))).mul(4178.42)), float(0.5), fade);
  const value = stone.sub(0.5).mul(0.12)
    .add(grain.sub(0.5).mul(0.32)).add(pool.sub(0.5).mul(0.28)).add(1);
  const tint = mix(vec3(1.70, 1.65, 2.01), vec3(1.97, 1.65, 1.74), stone);
  const paved = colorNode.mul(value).mul(tint).mul(float(1).sub(mortar.mul(0.31)));
  material.colorNode = mix(paved, colorNode, weather.uSnowAmount);
  const damp = weather.uWetness.mul(smoothstep(0.30, 0.75, pool));
  material.roughnessNode = mix(roughnessNode.mul(0.84), float(0.12), damp).add(mortar.mul(0.1));
  material.needsUpdate = true;
  return () => {
    material.colorNode = colorNode;
    material.roughnessNode = roughnessNode;
    material.needsUpdate = true;
  };
}

export function syncLotSurface(scene, nodes, previous) {
  if (!scene) return null;
  const floor = templateFloor(nodes);
  if (previous?.floor === floor) return previous;
  previous?.dispose();
  if (!floor) return null;
  const restore = finish(floor.material);
  const ring = new Mesh(surroundGeometry(floor.geometry.parameters.width / 2), floor.material);
  ring.name = 'lot-surround';
  ring.receiveShadow = true;
  ring.raycast = () => {};
  scene.add(ring);
  return { floor, surround:ring, dispose() {
    ring.removeFromParent();
    ring.geometry.dispose();
    restore();
  } };
}
