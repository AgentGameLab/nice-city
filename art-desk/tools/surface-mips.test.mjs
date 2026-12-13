import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as T from '../vendor/three/build/three.core.js';
import { surfaceMips } from '../src/haven/surface-mips.js';
import { scanned } from '../src/haven/surfaces.js';

test('every scanned diffuse has a bounded local mip and shares one set of full textures', t => {
  const inventory = JSON.parse(readFileSync(new URL('../docs/haven-sources.json', import.meta.url), 'utf8'));
  const expected = inventory.assets.filter(a=>a.file.endsWith('-diff.jpg')).map(a=>a.file.slice(0,-9)).sort();
  assert.deepEqual(Object.keys(surfaceMips).sort(),expected);
  const pending = [];
  t.mock.method(T.TextureLoader.prototype, 'load', (url, done)=>{
    const texture = new T.Texture();
    pending.push({texture, url, done});
    return texture;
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
    for(const name of expected){
      const [size,,,,rough,,,b64] = surfaceMips[name];
      assert.ok([32,64].includes(size));
      assert.equal(Buffer.from(b64,'base64').length*2,size*size);
      const tiles=scanned(T,name);
      assert.equal(scanned(T,name),tiles);
      assert.equal(tiles.map.image.width,size);
      assert.equal(tiles.map.colorSpace,T.SRGBColorSpace);
      assert.deepEqual([...tiles.normalMap.image.pixels],[128,128,255,255]);
      assert.deepEqual([...tiles.roughnessMap.image.pixels],[rough,rough,rough,255]);
      assert.ok(tiles.map.image.pixels.some((x,i)=>i%4!==3 && x>0));
    }
    assert.equal(pending.length,expected.reduce((n,name)=>n+3+Number(inventory.assets.some(a=>a.file===name+'-height.jpg')),0));
    for(const {texture,url,done} of pending){
      assert.ok(inventory.assets.some(a=>url==='/art-desk/assets/showcase/haven/'+a.file));
      const image={width:1024,height:1024};
      let disposals=0;
      texture.addEventListener('dispose',()=>disposals++);
      texture.image=image;
      texture.needsUpdate=true;
      done(texture);
      assert.equal(disposals,1);
      assert.equal(texture.image,image);
    }
  } finally {
    delete globalThis.document;
  }
});
