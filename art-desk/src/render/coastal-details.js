// Detailed render meshes for the two public palm silhouettes. Stay inside
// the catalogue envelope so cells, edit handles and shadows still agree.
import * as T from 'three/webgpu';
import { attribute, materialEmissive, materialRoughness, modelWorldMatrix, positionLocal, sin, vec3 } from 'three/tsl';
import { WEATHER_UNIFORMS as weather } from './weather-uniforms.js';

const palmProfiles = new Map([
  ['kenney-nature/tree_palmDetailedTall', { lean: 0.05, reach: 0.64 }],
  ['kenney-nature/tree_palmBend', { lean: 0.115, reach: 0.39 }],
]);
const palmShapes = new Map();

export function palmHulls(item) {
  const profile = palmProfiles.get(item?.id);
  if (!profile) return null;
  return [{ minX: -0.065, maxX: profile.lean + 0.052, minZ: -0.07, maxZ: 0.07 }];
}

function palmGeometry({ lean, reach }, height) {
  const p = [], colors = [], bend = [];
  function vertex(v, c, weight) {
    p.push(...v);
    colors.push(c.r, c.g, c.b);
    bend.push(weight);
  }
  function quad(a, b, c, d, ca, cb, wa = 0, wb = 0, wc = wb, wd = wb) {
    vertex(a, ca, wa); vertex(b, ca, wb); vertex(c, cb, wc);
    vertex(c, cb, wc); vertex(d, cb, wd); vertex(a, ca, wa);
  }
  // The taper and the bend share an axis with the collision trunk. The
  // footprint stays narrow enough for the visitor to walk under the leaves.
  const tau = 2 * Math.PI;
  const top = height * 0.77;
  function ring(i, j) {
    const t = i / 28, a = j * tau / 8;
    const r = 0.041 - t * 0.014 + 0.033 * Math.exp(-t * 18) + (i % 2) * 0.003;
    return [lean * Math.sin(Math.PI * t) + Math.cos(a) * r, t * top, Math.sin(a) * r];
  }
  const bark = new T.Color('#945b40'), barkRim = new T.Color('#b87e57');
  for (let i = 0; i < 28; i++) {
    const shade = bark.clone().multiplyScalar(i === 0 ? 0.38 : 0.86 + 0.09 * Math.cos(i));
    for (let j = 0; j < 8; j++) {
      quad(ring(i,j), ring(i,j+1), ring(i+1,j+1), ring(i+1,j),
        i % 2 ? shade : barkRim, i % 2 ? barkRim : shade);
    }
  }
  // Each arch carries paired, swept pinnae. A separate rib keeps the
  // silhouette continuous while light passes between the blade tips.
  for (let k = 0; k < 18; k++) {
    const a = k * 2.399963, dx = Math.cos(a), dz = Math.sin(a);
    const layer = k / 17, length = reach * (0.84 + 0.09 * Math.sin(5*k) - 0.43 * layer ** 4);
    const lift = height * (0.20 + 0.31 * layer);
    const drop = height * (0.38 - 0.08 * layer);
    const green = new T.Color('#116353').lerp(new T.Color('#88bd47'), layer * 0.94);
    green.multiplyScalar(0.78 + 0.22 * Math.cos(13*k));
    const tip = green.clone().lerp(new T.Color('#cbdb62'), 0.33);
    const rib = green.clone().lerp(new T.Color('#cdab59'), 0.32);
    function at(t, side = 0, tipDrop = 0) {
      const r = length * t;
      return [dx * r - dz * side, top + lift * t - drop * t * t - tipDrop, dz * r + dx * side];
    }
    for (let j = 0; j < 15; j++) {
      const t = j / 15, u = (j+1) / 15;
      const w = t*t, v = u*u;
      quad(at(t,-0.007), at(t,0.007), at(u,0.006), at(u,-0.006), rib, rib, w, w, v, v);
      for (const side of [-1, 1]) {
        const fan = (0.24 + Math.sin(Math.PI * t) * 0.76) * reach;
        const width = side * fan * (0.13 + 0.035 * Math.sin(k+j*5));
        const arc = Math.min(0.12, (1-u) * 0.7);
        const col = side < 0 ? tip : green;
        quad(at(t), at(u), at(u + arc, width * 0.88, fan * 0.14),
          at(t + arc + 0.02, width, fan * 0.12), green, col, w, v, v, w);
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(p, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('flex', new T.Float32BufferAttribute(bend, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

let defaultSway;
function palmMotion(speed) {
  const phase = modelWorldMatrix.element(3).xz.dot(weather.uWindDir).mul(0.38);
  const gust = sin(weather.uTime.mul(1.65 * speed).add(phase).add(positionLocal.y.mul(3.2)));
  const sway = gust.mul(weather.uWindStrength).mul(attribute('flex', 'float')).mul(0.047);
  return positionLocal.add(vec3(sway.mul(weather.uWindDir.x), sway.mul(0.35), sway.mul(weather.uWindDir.y)));
}

export function detailedPalm(item, speed) {
  const profile = palmProfiles.get(item?.id);
  if (!profile) return null;
  if (!palmShapes.has(item.id)) palmShapes.set(item.id, palmGeometry(profile, item.size[1]));
  const material = new T.MeshStandardNodeMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.81 });
  material.userData.managed = true;
  if (speed > 0) {
    // Position still supplies each tree's wind phase. Do not cache arbitrary authored speeds.
    material.positionNode = speed === 1 ? (defaultSway ??= palmMotion(1)) : palmMotion(speed);
  }
  const root = new T.Group();
  root.userData.assetId = item.id;
  root.userData.sharedGeometry = true;
  root.userData.hulls = palmHulls(item);
  root.add(new T.Mesh(palmShapes.get(item.id), material));
  return root;
}

// The end walls of these freestanding city blocks are party walls in the
// original kit. Recess the walls just enough to fit sunshades inside the
// published bounds. All six elevations of windows share one draw per block.
const cityBlocks = new Set(['A', 'B', 'D', 'F'].map(k => 'kaykit-city/building_' + k + '_withoutBase'));
const ends = new Map();
function endGeometry([width, height, depth]) {
  const half = width / 2;
  const levels = Math.round(height / 0.75);
  const pitch = height / levels;
  const unit = new T.BoxGeometry().toNonIndexed();
  const corners = unit.getAttribute('position');
  const xyz = [], rgb = [], lit = [], glazingMask = [];
  const trim = new T.Color('#ffe9ba'), rail = new T.Color('#277477');
  const frame = new T.Color('#bd8862'), shadow = new T.Color('#3b2a3d');
  const glazing = ['#25516b', '#386884', '#376977', '#223951'].map(c => new T.Color(c));
  for (const side of [-1, 1]) {
    function block(y, z, h, w, thickness, tint, interior = null) {
      const x = half - 0.074;
      for (let v = 0; v < corners.count; v++) {
        // Mirroring X also flips winding. Keep the glass facing the street.
        const i = side < 0 ? v + 2 - 2 * (v % 3) : v;
        xyz.push(side * (x + thickness * (0.5 + corners.getX(i))),
          y + h * corners.getY(i), z + w * corners.getZ(i));
        const shade = interior == null ? 1 : 0.76 - corners.getY(i) * 0.45;
        rgb.push(tint.r * shade, tint.g * shade, tint.b * shade);
        lit.push(interior == null ? 0 : interior * shade);
        glazingMask.push(interior == null ? 0 : 1);
      }
    }
    block(0.061, 0, 0.12, depth * 0.87, 0.034, rail);
    for (let j = 0; j < levels; j++) {
      const sill = j * pitch + 0.165;
      const h = pitch * 0.49;
      const mid = sill + h * 0.5;
      for (const col of [-1, 1]) {
        const z = col * 0.305;
        const n = (j + 1 + side + col + 4) % 4;
        block(mid, z, h + 0.065, 0.384, 0.018, trim);
        block(mid, z, h + 0.012, 0.342, 0.024, shadow);
        block(mid, z, h - 0.017, 0.32, 0.027, glazing[n], n % 3 ? 0.64 : 0);
        block(mid, z, h, 0.014, 0.034, frame);
        block(mid + h * 0.24, z, 0.015, 0.34, 0.033, frame);
        block(sill - 0.022, z, 0.035, 0.41, 0.048, trim);
      }
      block(sill + h + 0.045, 0, 0.042, 1.17, 0.073, trim);
      block(sill + h + 0.071, 0, 0.012, 1.17, 0.071, rail);
    }
    for (const z of [-0.042, 0, 0.042]) block(height * 0.52, z, height * 0.94, 0.022, 0.046, trim);
  }
  unit.dispose();
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(xyz, 3));
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
  geo.setAttribute('roomLight', new T.Float32BufferAttribute(lit, 1));
  geo.setAttribute('glazed', new T.Float32BufferAttribute(glazingMask, 1));
  geo.computeVertexNormals();
  return geo;
}

export function dressCityBlock(root, item) {
  if (!cityBlocks.has(item?.id)) return;
  if (!ends.has(item.id)) ends.set(item.id, endGeometry(item.size));
  root.children[0].scale.x *= 1 - 0.14 / item.size[0];
  const material = new T.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.52 });
  material.userData.managed = true;
  material.roughnessNode = materialRoughness.mul(attribute('glazed', 'float').mul(-0.76).add(1));
  material.emissiveNode = materialEmissive.add(vec3(1.5, 0.63, 0.24)
    .mul(attribute('roomLight', 'float')).mul(weather.uNightFactor));
  root.add(new T.Mesh(ends.get(item.id), material));
}
