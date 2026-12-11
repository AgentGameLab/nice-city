import { bake } from './baker.js';
import { recipes, recipeById } from './registry.js';

export function createLibrary(THREE, { size = 512, onFallback = () => {} } = {}) {
  const entries = new Map();
  const pending = new Map();
  const listeners = new Set();
  const warned = new Set();
  const dimensions = [256, 512, 1024];
  if (!dimensions.includes(size)) size = 512;
  function trim() {
    while (entries.size > 8) {
      const free = [...entries].find(([, entry]) => entry.refs === 0);
      if (!free) break;
      for (const map of free[1].maps?.values() || []) map.textures.forEach(texture => texture.dispose());
      entries.delete(free[0]);
    }
  }
  function acquire(id, resolution = size) {
    const recipe = recipeById(id);
    if (!recipe) {
      if (!warned.has(id)) { warned.add(id); console.warn(`Unknown PBR recipe: ${id}`); }
      return null;
    }
    if (!dimensions.includes(resolution)) throw RangeError('Unsupported PBR resolution');
    const key = `${id}@${resolution}`;
    let entry = entries.get(key);
    if (!entry) {
      const data = bake(recipe, resolution);
      entry = { data, refs: 0, maps: new Map() };
      if (!data) onFallback('离屏 WebGL2 浮点烘焙不可用，使用平色材质。');
    }
    entries.delete(key); entries.set(key, entry);
    entry.refs++; trim();
    let released = false;
    return {
      key, recipe, data: entry.data,
      maps(repeat = 1) {
        if (!entry.data || released) return null;
        const create = (channel, colorSpace) => {
          const texture = new THREE.DataTexture(entry.data[channel], resolution, resolution);
          texture.name = `kit:${id}`;
          Object.assign(texture, { colorSpace, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 8 });
          texture.repeat.setScalar(repeat); texture.needsUpdate = true;
          return texture;
        };
        if (!entry.maps.has(repeat)) {
          const map = create('albedo', THREE.SRGBColorSpace), normalMap = create('normal', THREE.NoColorSpace), orm = create('orm', THREE.NoColorSpace);
          entry.maps.set(repeat, { refs: 0, textures: [map, normalMap, orm], map, normalMap, orm });
        }
        const maps = entry.maps.get(repeat); maps.refs++;
        let freed = false;
        return { map: maps.map, normalMap: maps.normalMap, orm: maps.orm, release() {
          if (freed) return;
          freed = true;
          if (--maps.refs === 0) { maps.textures.forEach(texture => texture.dispose()); entry.maps.delete(repeat); }
        } };
      },
      release() { if (!released) { released = true; entry.refs--; trim(); } },
    };
  }
  return {
    recipes, recipeById, acquire,
    isReady(id,resolution=size) { return entries.has(`${id}@${resolution}`); },
    preload(id,resolution=size) {
      if (!recipeById(id) || this.isReady(id,resolution)) return Promise.resolve();
      const key=`${id}@${resolution}`;
      if (!pending.has(key)) pending.set(key,new Promise((resolve,reject)=>setTimeout(()=>{
        try {
          const lease=acquire(id,resolution);
          resolve();queueMicrotask(()=>lease?.release());
        }
        catch(error){reject(error);}
        finally{pending.delete(key);}
      },0)));
      return pending.get(key);
    },
    get size() { return size; },
    set size(value) { if (dimensions.includes(value) && value !== size) { size = value; for (const listener of listeners) listener(); } },
    onResize(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    heightSampler(id) {
      const data = entries.get(`${id}@${size}`)?.data || entries.get(`${id}@256`)?.data;
      if (!data) return () => .5;
      return (u, v) => data.aux[(Math.floor((v-Math.floor(v))*data.size)*data.size+Math.floor((u-Math.floor(u))*data.size))*4]/255;
    },
    selfTest() {
      const start = performance.now();
      const results = recipes.map(recipe => {
        try {
          const data = bake(recipe, 256);
          if (!data) return { id: recipe.id, ok: false, error: 'Float framebuffer unavailable' };
          const variance = Object.fromEntries(['albedo', 'normal', 'orm', 'aux'].map(key => {
            const bytes = data[key], count = bytes.length/4;
            const channels = key === 'aux' ? 1 : 3;
            let variance = 0;
            for (let channel = 0; channel < channels; channel++) {
              let sum = 0, squared = 0;
              for (let offset = channel; offset < bytes.length; offset += 4) { const value = bytes[offset]; sum += value; squared += value*value; }
              variance += squared/count-(sum/count)**2;
            }
            return [key, variance];
          }));
          return { id: recipe.id, ok: Object.values(variance).every(value=>value>0), variance };
        } catch (error) { return { id: recipe.id, ok: false, error: error.message }; }
      });
      return { ok: results.every(result => result.ok), elapsedMs: performance.now()-start, results };
    },
  };
}
