import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../vendor/three/build/three.core.js';
import { surfaceMips } from '../src/haven/surface-mips.js';
import { scanned } from '../src/haven/surfaces.js';

test('every scanned diffuse has a bounded local mip and shares one set of full textures', async t => {
  const inventory = JSON.parse(readFileSync(new URL('../docs/haven-sources.json', import.meta.url), 'utf8'));
  const expected = inventory.assets.filter(a=>a.file.endsWith('-diff.jpg')).map(a=>a.file.slice(0,-9)).sort();
  assert.deepEqual(Object.keys(surfaceMips).sort(),expected);
  const pending = [],textures = new Map();
  // Exercise Three's own TextureLoader too. Only the actual DOM image
  // load is stubbed, so the two paths share the same completion probes.
  t.mock.method(T.ImageLoader.prototype, 'load', (url, done)=>{
    pending.push({url,done});
  });
  globalThis.document = {
    createElement(tag){
      assert.equal(tag,'canvas');
      return {
        getContext(){
          return {
            createImageData: (w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
            putImageData: img=>{this.pixels=img.data},
          };
        },
      };
    },
  };
  try {
    const heights=expected.filter(name=>inventory.assets.some(a=>a.file===name+'-height.jpg'));
    for(const name of expected){
      const [size,,,,rough,,,b64] = surfaceMips[name];
      assert.ok([32,64].includes(size));
      assert.equal(Buffer.from(b64,'base64').length*2,size*size);
      const tiles=scanned(T,name);
      textures.set(name+'-diff.jpg',tiles.map);
      textures.set(name+'-nor_gl.jpg',tiles.normalMap);
      textures.set(name+'-rough.jpg',tiles.roughnessMap);
      if(heights.includes(name)){
        textures.set(name+'-height.jpg',tiles.heightMap);
        assert.deepEqual([...tiles.heightMap.image.pixels],[128,128,128,255]);
      }
      assert.equal(scanned(T,name),tiles);
      assert.equal(tiles.map.image.width,size);
      assert.equal(tiles.map.colorSpace,T.SRGBColorSpace);
      assert.deepEqual([...tiles.normalMap.image.pixels],[128,128,255,255]);
      assert.deepEqual([...tiles.roughnessMap.image.pixels],[rough,rough,rough,255]);
      assert.ok(tiles.map.image.pixels.some((x,i)=>i%4!==3 && x>0));
    }
    assert.equal(pending.length,expected.length);
    assert.ok(pending.every(({url})=>url.endsWith('-diff.jpg')));
    await Promise.resolve();
    assert.equal(pending.length,2*expected.length);
    assert.ok(pending.slice(expected.length).every(({url})=>url.endsWith('-nor_gl.jpg')));
    await Promise.resolve();
    assert.equal(pending.length,3*expected.length+heights.length);
    assert.ok(pending.slice(2*expected.length).every(({url})=>/-(rough|height)\.jpg$/.test(url)));
    assert.equal(new Set(pending.map(p=>p.url)).size,pending.length);
    for(const {url,done} of pending){
      const texture=textures.get(url.split('/').pop());
      assert.ok(inventory.assets.some(a=>url==='/art-desk/assets/showcase/haven/'+a.file));
      const image={width:1024,height:1024};
      let disposals=0;
      texture.addEventListener('dispose',()=>disposals++);
      const version=texture.version;
      done(image);
      assert.equal(texture.version,version+1);
      assert.equal(disposals,1);
      assert.equal(texture.image,image);
    }
  } finally {
    delete globalThis.document;
  }
});
