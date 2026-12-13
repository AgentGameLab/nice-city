import * as T from 'three';
import { scanned } from './surfaces.js';
import { mulberry32 } from '../objects/generators-core.js';

export function rockNoise(seed){
  const random=(x,z)=>{
    let n=Math.imul(x,1597334677)^Math.imul(z,3812015801)^seed;
    n=Math.imul(n^(n>>>16),0x7feb352d);
    n=Math.imul(n^(n>>>15),0x846ca68b);
    return ((n^(n>>>16))>>>0)/4294967296;
  };
  return (x,z)=>{
    const ix=Math.floor(x), iz=Math.floor(z);
    let a=x-ix, b=z-iz;
    a*=a*(3-2*a);b*=b*(3-2*b);
    return (random(ix,iz)*(1-a)+random(ix+1,iz)*a)*(1-b)+
      (random(ix,iz+1)*(1-a)+random(ix+1,iz+1)*a)*b;
  };
}

const TAU = 2 * Math.PI;
const { sin, cos, abs, max, sqrt } = Math;
const { smoothstep } = T.MathUtils;

// Reserve disjoint depths for each ridge. The water breaks through the low
// saddles of the inner islands, revealing a second shore and the alpine divide.
// Shore and end radii, relief (metres), azimuth samples, rows, tree count.
const bands = [
  [88, 169, 37, 624, 29, 4530],
  [174, 249, 68, 670, 18, 1500],
  [254, 384, 101, 885, 13, 0],
];

// A distant tree is a small volume of forked, overlapping branch sprays.
// Eight silhouettes share one texture. Branch attachment, sag, exposed
// leaders, irregular gaps and the brighter tips are baked only once.
let sprays;
function needleTexture() {
  if (sprays) return sprays;
  const w = 128, h = 256, data = new Uint8ClampedArray(8 * w * h * 4);
  const rand = mulberry32('haven.ridge.sprays');
  for (let tile = 0; tile < 8; tile++) {
    const lean = (rand() - .5) * 22;
    const breadth = 37 + 17 * rand();
    const trunk = t => 64 + lean * t ** 2 + sin(t * 7) * 1.55;
    function stroke(x, y, dx, dy, radius, light) {
      const steps = Math.ceil(Math.hypot(dx, dy));
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const cx = Math.round(x + dx * t), cy = Math.round(y + dy * t);
        const r = Math.round(radius * (1 - .7 * t));
        const shade = light * (.68 + .49 * t);
        for (let xx = cx - r; xx <= cx + r; xx++) {
          if (xx < 2 || xx >= w - 2) continue;
          for (let yy = cy - r; yy <= cy + r; yy++) {
            if (yy < 0 || yy >= h - 2) continue;
            const j = 4 * (tile * w + xx + yy * w * 8);
            data[j] = shade;
            data[j + 1] = shade;
            data[j + 2] = shade * .95;
            data[j + 3] = 255;
          }
        }
      }
    }
    for (let i = 0; i < 24; i++) {
      stroke(trunk(i / 24), 10.3 * i, trunk((i + 1) / 24) - trunk(i / 24), 10.4, 2.4 - .082 * i, 87);
    }
    const count = 42 + Math.floor(rand() * 32);
    const clear = 18 + rand() * 47;
    for (let i = 0; i < count; i++) {
      const t = (i + rand()) / count, y = clear + t * (244 - clear);
      const direction = i % 2 ? -1 : 1;
      const width = breadth * (.49 + .69 * rand()) * (1 - .96 * t) ** (.58 + .12 * (tile % 4));
      const dx = width * direction, dy = width * (t * .64 - .49 + .19 * rand());
      const x = trunk(y / 247);
      const light = 146 + 39 * t + rand() * 64;
      stroke(x, y, dx, dy, 2.2, light);
      for (let j = 0; j < 13; j++) {
        const u = rand(), fall = (.45 - rand()) * (1.2 - t);
        stroke(x + dx * u, y + dy * u, dx * .27 * (1 - u) + direction * 3.7,
          fall * width * .62 + 3, 1.35 + rand() * 2, light * (.72 + rand() * .42));
      }
    }
  }
  for (let k = 0; k < data.length; k += 4) {
    if (!data[k + 3]) data.fill(177, k, k + 3);
  }
  sprays = new T.DataTexture(new Uint8Array(data.buffer), 8 * w, h);
  sprays.colorSpace = T.SRGBColorSpace;
  sprays.generateMipmaps = true;
  sprays.magFilter = T.LinearFilter;
  sprays.minFilter = T.LinearMipmapLinearFilter;
  sprays.needsUpdate = true;
  return sprays;
}

function forestBatch(rand) {
  const pos = [], colors = [], normals = [], uv = [], index = [];
  function plant(x, y, z, height, shade) {
    const turn = TAU * rand(), radius = height * (.143 + .109 * rand());
    const lean = height * (rand() - .31) * .13;
    const hue = rand(), k = shade * (.77 + .54 * rand());
    // Soften contrast across the channel before global sun and fog. This
    // keeps the second treeline in the same air as the ridge underneath.
    const air = smoothstep(Math.hypot(x, z), 95, 236);
    const red = k * (.079 + .081 * hue), green = k * (.165 + .084 * hue), blue = k * (.114 - .04 * hue);
    const foot = .45 + .21 * air;
    for (let j = 0; j < 3; j++) {
      const a = turn + j * (Math.PI / 3) + (rand() - .5) * .27;
      const dx = radius * cos(a), dz = radius * sin(a);
      const top = height * (.87 + .13 * rand()), i = pos.length / 3;
      const tile = Math.floor(rand() * 8) / 8;
      for (const side of [-1, 1]) {
        const xx = x + dx * side, zz = z + dz * side;
        const u = side === -1 ? tile : tile + .125;
        pos.push(xx, y, zz, xx + lean, y + top, zz);
        colors.push(red * foot + .042 * air, green * foot + .056 * air, blue * foot + .079 * air,
          red + .03 * air, green + .04 * air, blue + .083 * air);
        normals.push(side * cos(a) * .8, .6, side * sin(a) * .8,
          side * cos(a) * .6, .8, side * sin(a) * .6);
        uv.push(u, 0, u, 1);
      }
      index.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
    }
  }
  function mesh() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    const material = new T.MeshLambertNodeMaterial({
      map: needleTexture(), alphaTest: .37, vertexColors: true, side: T.DoubleSide,
    });
    material.normalNode = T.TSL.normalViewGeometry;
    return new T.Mesh(g, material);
  }
  return { plant, mesh };
}

export function makeRanges(seed, tier) {
  const root = new T.Group(), noise = rockNoise(seed), low = tier === 'low';
  const rand = mulberry32(seed), forest = forestBatch(rand);
  const pos = [], rgb = [], tex = [], indices = [];
  const bearing = (noise(13, 33) - .5) * .57;
  for (const [band, spec] of bands.entries()) {
    const [inner, outer, relief, segments, rows, quota] = spec;
    const count = low ? Math.floor(segments * .61) : segments;
    const steps = low ? Math.ceil(rows * .65) : rows;
    const base = pos.length / 3, stride = steps + 1;
    const trees = low ? Math.floor(.44 * quota) : quota;
    const wrap = 5 * Math.round((inner + outer) * Math.PI / 5);
    for (let i = 0; i <= count; i++) {
      const a = (i % count) / count * TAU, dx = sin(a), dz = -cos(a);
      const arc = (scale, offset) => noise(dx * scale + band * 53, dz * scale + offset);
      const waterway = abs(sin(a - bearing + .21 * sin(2 * a + band * 1.6)));
      const headland = smoothstep(waterway, .08, .83);
      const main = .64 * arc(3.7, 13) + .36 * arc(7.4, 67);
      const saddle = .204 * (arc(13.4, 84) - .5) + .08 * (arc(31.6, 23) - .5)
        + .049 * (arc(63.9, 115) - .5) + .018 * (arc(141.6, 26) - .5);
      const crest = .46 + .26 * (arc(6, 163) - .5);
      const edge = inner + (outer - inner) * arc(3.4, 77) * .16;
      const span = outer - edge;
      const profile = [.06, .26, .48][band] + .36 * headland + .84 * (main - .33);
      let v = 0;
      for (let j = 0; j <= steps; j++) {
        // More samples on the exposed escarpment, but preserve its reverse
        // slope and the completely submerged ends of each cross section.
        const u = j / steps;
        const f = u < .74 ? crest * (u / .74) : crest + (1 - crest) * (u - .74) / .26;
        const r = edge + span * f, x = dx * r, z = dz * r;
        const s = f < crest ? f / crest : (1 - f) / (1 - crest);
        const ridge = Math.pow(max(0, s), .77);
        const gully = noise(x * .033, z * .041 + 17) - .5;
        const warp = arc(8.4, 31 + f * .9) * .69 + .21 * f;
        let erosion = 0, freq = 8.6, weight = .121;
        for (let k = 0; k < 5; k++) {
          const n = noise(dx * freq + warp + 51 * band, dz * freq + f * freq * .132 + 28 * k);
          erosion += weight * (.49 - abs(2 * n - 1));
          freq *= 2.07;
          weight *= .54;
        }
        const ledge = sin(8 * f * Math.PI + 3 * arc(5, 17)) * (.021 + arc(9, 3) * .017);
        const spur = saddle * ridge ** 2 + .22 * gully * (1 - ridge ** 2);
        const y = relief * (ridge * max(.024, profile + spur) + (erosion + ledge) * sqrt(ridge)) - 4;
        const moisture = noise(x * .069 + 18, z * .069);
        const scree = .31 + .83 * moisture + .19 * arc(47, 41);
        const wet = .4 + .6 * smoothstep(y, -.4, 5.1);
        const turf = smoothstep(moisture + erosion, .38, .85) * (1 - smoothstep(y, 29, 56));
        const snow = smoothstep(y - erosion * 164 + moisture * 29 + 19 * gully, 79, 114);
        const shade = wet * scree * (.85 + 1.3 * erosion);
        rgb.push(shade * (.68 - .42 * turf) + 3.42 * snow,
          shade * (.86 - .19 * turf) + 4.08 * snow, shade * (1.05 - .63 * turf) + 4.57 * snow);
        if (j) v += Math.hypot(y - pos.at(-2), x - pos.at(-3), z - pos.at(-1));
        tex.push(wrap * i / count + 2.1 * arc(11, f * 4), v + 2.6 * arc(9, f * 3));
        pos.push(x, y, z);
        if (j < steps && i < count) {
          const p = base + i * stride + j;
          indices.push(p, p + stride, p + 1, p + 1, p + stride, p + stride + 1);
        }
      }
    }

    // Sample the actual triangles, not a second height function: larger
    // branches stay attached even as the low-detail tessellation changes.
    let planted = 0;
    for (let attempt = 0; planted < trees && attempt < trees * 12; attempt++) {
      const col = Math.floor(rand() * count), row = Math.floor(rand() * steps * .81);
      const p = 3 * (base + col * stride + row);
      const lower = rand() < .5;
      const a = lower ? p : p + 3 * (stride + 1), b = p + 3, c = p + 3 * stride;
      const t = sqrt(rand()), k = rand() * t;
      const point = axis => pos[a + axis] * (1 - t) + pos[b + axis] * k + pos[c + axis] * (t - k);
      const y = point(1);
      if (y < .5 || y > 42) continue;
      const x = point(0), z = point(2);
      const grove = noise(x * .068, z * .068) * .65 + noise(x * .17, z * .17) * .35;
      const run = Math.hypot(pos[b] - pos[c], pos[b + 2] - pos[c + 2]);
      const slope = abs(pos[b + 1] - pos[c + 1]) / run;
      if (slope > 1.96 || grove < .26 + rand() * .26 + slope * .084) continue;
      const shelter = noise(x * .037 - 13, z * .039 + 9) * (1 - smoothstep(y, 21, 42));
      const height = (1.37 + 3.63 * rand()) * (.61 + .54 * grove + .53 * shelter);
      forest.plant(x, y - height * .17, z, height, .59 + .73 * grove + .13 * shelter);
      planted++;
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new T.Float32BufferAttribute(rgb, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(tex, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // Keep the measured rock texture at the waterline. Resolve the alpine
  // terrain into larger exposed faces and snow fields above the tree line.
  const stone = scanned(T, 'rock');
  const material = new T.MeshStandardNodeMaterial({
    map: stone.map, normalMap: stone.normalMap, normalScale: new T.Vector2(.63, .63),
    roughnessMap: stone.roughnessMap, vertexColors: true,
  });
  const { mix, smoothstep: smooth, materialColor, materialNormal, materialRoughness,
    normalViewGeometry, positionLocal, vec3, uv, texture } = T.TSL;
  const distance = smooth(96, 296, positionLocal.xz.length());
  const outcrop = texture(stone.map, uv().yx.mul(.032).add(positionLocal.xz.mul(.017))).rgb;
  const albedo = mix(materialColor.rgb, outcrop, .42);
  const lowMist = smooth(5, 74, positionLocal.y).oneMinus();
  const haze = distance.mul(lowMist.mul(.24).add(.38));
  material.colorNode = mix(albedo, vec3(.162, .199, .247), haze);
  material.normalNode = mix(materialNormal, normalViewGeometry, distance.mul(.64).add(.13)).normalize();
  material.roughnessNode = mix(materialRoughness, .91, .74);
  root.add(new T.Mesh(geometry, material), forest.mesh());
  return root;
}
