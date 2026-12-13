import { mulberry32 } from '../objects/generators-core.js';

// Each quadrant row contains four different sprigs, rooted at bottom centre.
// Generate in texel space so the exact same coverage can be checked headlessly.
const CELL = 256;
const SIDE = CELL * 4;
const maps = new WeakMap();

function drawAtlas() {
  const rng = mulberry32('haven.sprigs');
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  const range = (a, b) => a + (b - a) * rng();
  let origin;

  // A tapered stroke with a raised midrib, shaded on one side.
  function stroke(x, y, u, v, start, end, value, warm = 0) {
    const dx = u - x, dy = v - y, length = Math.hypot(dx, dy) || 1;
    const nx = -dy / length, ny = dx / length;
    for (let i = 0; i <= Math.ceil(length); i++) {
      const t = Math.min(i / length, 1);
      const radius = start + (end - start) * t;
      const cx = x + dx * t, cy = y + dy * t;
      const light = value * (.85 + .15 * t);
      for (let j = -Math.ceil(radius); j <= Math.ceil(radius); j++) {
        const px = Math.round(cx + nx * j), py = Math.round(cy + ny * j);
        if (px < 3 || py < 3 || px >= CELL - 3 || py >= CELL - 3) continue;
        const k = origin + (px + SIDE * py) * 4;
        const alpha = Math.min(255, 255 * (radius + 1 - Math.abs(j)));
        if (alpha < data[k + 3] && alpha < 240) continue;
        const shade = light * (j < 0 ? .88 : j === 0 ? 1.13 : 1);
        data[k] = shade * (1 + warm);
        data[k + 1] = shade;
        data[k + 2] = shade * (1 - warm);
        data[k + 3] = alpha;
      }
    }
  }

  function needles(x, y, u, v, light) {
    stroke(x, y, u, v, 2.2, .8, 120, .3);
    const a = Math.atan2(v - y, u - x);
    for (let i = 0; i < 39; i++) {
      // Pair opposing rows along the twig. Distribute their bases
      // monotonically so isolated clumps do not dissolve at the first mip.
      const t=(i+1.36*rng())/39.36;
      const theta=a+(i%2?-1:1)*range(.46,1.34)*(1-.52*t);
      const r = range(8, 17) * (1 - .28 * t);
      const p = x + t * (u - x), q = y + t * (v - y);
      stroke(p, q, p + Math.cos(theta) * r, q + Math.sin(theta) * r,
        range(.81, 1.38), .177, light * range(.65, 1.2) + t * 18, range(-.08, .08));
    }
  }

  function leaf(x, y, theta, radius, value, width) {
    const dx = Math.cos(theta) * radius, dy = Math.sin(theta) * radius;
    const warm = range(-.04, .13);
    const curl = range(-.16,.16);
    const sample = t => {
      const sway = Math.sin(t*Math.PI)*curl;
      return [x+dx*t+dy*sway,y+dy*t-dx*sway];
    };
    let previous = [x,y], w = .67;
    for (let k=1;k<=5;k++) {
      const t=k*.2, next=sample(t);
      const wide=width*Math.sin(t*Math.PI)**.71;
      stroke(...previous,...next,w,wide,value*(.78+.33*t),warm);
      stroke(...previous,...next,.76-.51*t,.74-.51*t,value*1.13,.18);
      previous=next;
      w=wide;
    }
  }

  for (let tile = 0; tile < 16; tile++) {
    origin = 4 * CELL * ((tile % 4) + SIDE * (tile >> 2));
    const lean = range(-26, 26);
    if (tile < 8) {
      stroke(128, 3, 128 + lean, 224, 4, .8, 113, .35);
      for (let j = 0; j < 15; j++) {
        const t = j / 15;
        const x = 128 + lean * t, y = 18 + t * 175 + range(-6, 6);
        const dx = (j % 2 ? -1 : 1) * range(42, 91) * (1 - t * .56);
        const dy = range(42, 94) * (1 - t * .6);
        const value = range(156, 219) + t * 20;
        if (tile < 4) {
          needles(x, y, x + dx, y + dy, value);
          if ((j+tile) % 3===1) needles(x + dx * .4, y + dy * .4, x + dx * .65, y + dy * 1.25, value);
        } else {
          stroke(x, y, x + dx, y + dy, 1.5, .6, 135, .32);
          for (let k = 0; k < 9; k++) {
            const s = range(.08, 1);
            const a = Math.atan2(dy, dx) + range(-1.6, 1.6);
            leaf(x + dx * s, y + dy * s, a, range(16, 32), value * range(.75, 1.19), range(3.1, 8.8));
          }
        }
      }
      if (tile < 4) needles(128 + lean * .8, 175, 128 + lean, 233, 225);
    } else if (tile < 12) {
      for (let j = 0; j < 37; j++) {
        const x = range(78, 178), drift = range(-48, 48) + (x - 128) * .64;
        const h = range(65, 235) - Math.abs(drift) * .52;
        const width = range(.64, 2.93), shade = range(124, 250);
        const straw = rng() < .15 ? .24 : -.05;
        let px = x, py = 3;
        for (let k = 1; k <= 7; k++) {
          const s = k / 7;
          const qx = x + s * (s * drift + lean), qy = h * (1.55 * s - .55 * s * s);
          stroke(px, py, qx, qy, width * (1.15 - s), width * (1 - s),
            shade * (.55 + .55 * s), straw);
          px = qx;
          py = qy;
        }
      }
    } else {
      // Herb rosettes and their flowering stalks.
      for (let j = 0; j < 9; j++) {
        const x = range(102, 154), h = range(72, 219);
        const dx = range(-63, 63);
        stroke(x, 3, x + dx, h, 2, .7, 178, .1);
        const a = Math.atan2(h, dx);
        for (let k = 0; k < 16; k++) {
          const t = .16 + k * .05;
          leaf(x + dx * t, h * t, a + (k % 2 ? 1 : -1) * range(.62, 1.36),
            range(25, 54) * (1 - t * .55), range(145, 240), range(3, 9) * (1 - t * .42));
        }
        if (tile % 2) for (let k = 0; k < 12; k++) {
          const offset = range(-5, 5), level = range(0, 18);
          stroke(x + dx, h, x + dx + offset, h + level, 1, 1.7, 250, .16);
        }
      }
    }
  }
  // Straight-alpha mipmaps also average the RGB outside the silhouette.
  // Leave coverage untouched, but continue the blade colour into the gutter.
  for (let k = 0; k < data.length; k += 4) {
    if (data[k + 3]) continue;
    data[k] = 177;
    data[k + 1] = 182;
    data[k + 2] = 163;
  }
  return new Uint8Array(data.buffer);
}

export function foliageAtlas(T) {
  if (!maps.has(T)) {
    const map = new T.DataTexture(drawAtlas(), SIDE, SIDE);
    map.name = 'haven-foliage';
    map.colorSpace = T.SRGBColorSpace;
    map.generateMipmaps = true;
    map.magFilter = T.LinearFilter;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.anisotropy = 4;
    map.needsUpdate = true;
    maps.set(T, map);
  }
  return maps.get(T);
}

// Flower heads use curved, tilted geometry. A radial petal mask supplies the
// fine serrations, translucent margins, pollen and veins inside each lobe.
export function flowerAtlas(T) {
  const data = new Uint8ClampedArray(4 * (CELL * 2) ** 2);
  const rng = mulberry32('haven.corolla');
  const palette = [[255, 249, 228], [255, 182, 57], [235, 91, 64], [180, 139, 231]];
  // Seed the four quadrants in the original scan order. Each random
  // value is a uint32 fraction. Replace it in place with the final RGBA.
  const grainMap = new Uint32Array(data.buffer), unit = 4294967296;
  for(let i=0;i<grainMap.length;i++) grainMap[i]=rng()*unit;
  const lobes=[14,10,7,9];
  for(let y=0;y<CELL;y++) for(let x=0;x<CELL;x++) {
    const dx=(x-127.5)/128,dy=(y-127.5)/128;
    const r=Math.hypot(dx,dy), a=Math.atan2(dy,dx);
    const twist=Math.sin(5*a)*.26, core=.225+Math.sin(19*a)*.01;
    const outline=.91+Math.sin(3*a)*.046+Math.sin(37*a)*.011;
    const falloff=.53+Math.min(.64,r*.8);
    for(let tile=0;tile<4;tile++){
      const pos=(y+(tile>>1)*CELL)*2*CELL+x+(tile%2)*CELL;
      const i=pos*4, grain=grainMap[pos]/unit;
      if(!tile && x<14 && y<14) {
        data.fill(255,i,i+4); // neutral swatch for stems
      } else if(r<core+grain*.021) {
        // The disc is always inside even the deepest notch.
        const pollen=(.35+.48*grain+.29*Math.sin(r*89)**2)*(1.18-r*1.2);
        data[i]=245*pollen;data[i+1]=159*pollen;data[i+2]=42*pollen;data[i+3]=255;
      } else {
        const wave=a*lobes[tile]+twist+r*.71;
        // Distance to the nearest full turn, in half turns.
        const u=Math.abs(wave-Math.round(wave/(2*Math.PI))*(2*Math.PI))/Math.PI;
        const shade=(.83+Math.sin(u*18+r)*.052+grain*.096)*falloff*(1-.21*u**3);
        const [red,green,blue]=palette[tile];
        data[i]=red*shade;data[i+1]=green*shade;data[i+2]=blue*shade;
        data[i+3]=r<outline-.5*u**4?255:0;
      }
    }
  }
  const map = new T.DataTexture(new Uint8Array(data.buffer), 2 * CELL, 2 * CELL);
  map.name = 'haven-flowers';
  map.colorSpace = T.SRGBColorSpace;
  map.generateMipmaps = true;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}
