import { scanned } from '../haven/surfaces.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { inspectAssembly, PACK_CAPABILITIES } from '../../tools/wishdesk-contract.mjs';

function surface(T, part, level) {
  const slices = Math.max(6, Math.round(part.segments * PACK_CAPABILITIES.levels[level]));
  if (part.form === 'block') return new T.BoxGeometry(...part.size);
  if (part.form === 'lathe') {
    return new T.LatheGeometry(part.points.map(v => new T.Vector2(...v)), slices);
  }
  // A ring at every authored control point, no spline overshoot outside the paid proxy.
  const path = part.points.map(v => new T.Vector3(...v));
  const vertices = [], normals = [], uv = [], indices = [];
  const n = new T.Vector3(), b = new T.Vector3(), dir = new T.Vector3();
  const side = new T.Vector3();
  for (let i = 0; i < path.length; i++) {
    const point = path[i];
    dir.subVectors(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]).normalize();
    if (dir.lengthSq() < 0.5) dir.subVectors(point, path[i - 1]).normalize();
    if (!i || Math.abs(n.dot(dir)) > 0.999) {
      if (Math.abs(dir.y) < 0.9) n.set(0,1,0);
      else n.set(1,0,0);
    }
    b.crossVectors(dir,n).normalize();
    n.crossVectors(b,dir).normalize();
    for (let j = 0; j <= slices; j++) {
      const a = j * 2 * Math.PI / slices;
      side.copy(n).multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a));
      normals.push(side.x, side.y, side.z);
      side.multiplyScalar(part.radius).add(point);
      vertices.push(side.x, side.y, side.z);
      uv.push(j / slices, i / (path.length-1));
      if (i && j) {
        const d = i * (slices+1) + j, a0 = d - slices - 2;
        indices.push(a0, a0+1, d, a0, d, d-1);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setIndex(indices);
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  return g;
}

// Static instances share one draw per material even across different surface types.
export function bakeLevel(T, pack, level) {
  const groups = new Map();
  for (const part of pack.parts) {
    let list = groups.get(part.slot);
    if (!list) groups.set(part.slot, list = []);
    const template = surface(T, part, level);
    for (const copy of part.copies) {
      const scale = copy.scale ?? 1;
      list.push(template.clone().scale(scale,scale,scale).rotateY((copy.yaw ?? 0) * Math.PI / 180).translate(...copy.p));
    }
    template.dispose();
  }
  return [...groups].map(([slot, list]) => {
    const geometry = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    geometry.computeBoundingSphere();
    return { slot, geometry };
  });
}

let diffuser;
function finishMap(T,finish) {
  if(!finish)return {};
  if(finish!=='wick')return scanned(T,finish);
  if(!diffuser){
    // Scattered light through a frosted cylinder with a hot lower core.
    const rgba=new Uint8Array(128*128*4);
    for(let j=0;j<128;j++)for(let i=0;i<128;i++){
      const v=j/127,theta=i/128*2*Math.PI;
      const grain=.016*Math.sin(317*theta+j*191)*Math.sin(i*49-j*3);
      const heat=Math.exp(-((v-.435-.023*Math.cos(theta*3))**2)*13.7);
      const core=Math.exp(-((v-.386)**2)*75-.95*(1+Math.cos(theta*4)));
      const g=.087+heat*.64+grain+core*.25;
      rgba.set([255*g,255*g**1.28,255*g**1.88,255],(j*128+i)*4);
    }
    diffuser=new T.DataTexture(rgba,128,128);
    diffuser.magFilter=diffuser.minFilter=T.LinearFilter;
    diffuser.wrapS=T.RepeatWrapping;
    diffuser.needsUpdate=true;
  }
  return {map:diffuser,emissiveMap:diffuser};
}

export function buildAssembly(params, T) {
  const result = inspectAssembly(params);
  if (!result.ok) throw new Error(result.code);
  const group = new T.Group();
  const { pack, size } = params;
  let current = 2;
  for (const { slot, geometry } of bakeLevel(T, pack, current)) {
    const m = pack.materials[slot];
    const material = new T.MeshPhysicalMaterial({
      ...finishMap(T,m.finish),
      color: m.color, roughness: m.roughness ?? 0.65, metalness: m.metalness ?? 0,
      emissive: m.color, emissiveIntensity: m.emit ?? 0, clearcoat: m.clearcoat ?? 0,
    });
    if(m.finish==='wick' && m.emit>0 && !group.userData.lights){
      geometry.computeBoundingBox();
      const c=geometry.boundingBox.getCenter(new T.Vector3());
      group.userData.lights=[{x:c.x,y:c.y,z:c.z,color:m.color,intensity:m.emit*.41,distance:2.3}];
    }
    const obj = new T.Mesh(geometry, material);
    obj.castShadow = obj.receiveShadow = true;
    group.add(obj);
  }
  const anchor = new T.Vector3();
  group.userData.proxy = new T.Box3(new T.Vector3(-size[0]/2,0,-size[2]/2), new T.Vector3(size[0]/2,size[1],size[2]/2));
  group.userData.detail = { level: current, ...result };
  group.userData.updateDetail = (camera) => {
    group.getWorldPosition(anchor);
    const distance = camera.position.distanceTo(anchor) / Math.max(1, Math.max(...size) / 3);
    const next = distance < (current === 0 ? 21 : 17) ? 0
      : distance < (current === 2 ? 48 : 57) ? 1 : 2;
    if (current === next) return false;
    const generated = bakeLevel(T, pack, next);
    for (let i = 0; i < generated.length; i++) {
      const mesh = group.children[i];
      mesh.geometry.dispose();
      mesh.geometry = generated[i].geometry;
    }
    current = group.userData.detail.level = next;
    return true;
  };
  return group;
}
