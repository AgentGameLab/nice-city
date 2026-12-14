import { HAVEN_CAPABILITIES } from '../../tools/wishdesk-contract.mjs';

// Local metres, aligned to the foundations and shelf joints of the recipes.
// The assets and transforms are authored here. A publication never supplies
// an asset URL or a substitute material program.
const cask='wine_barrel_01',casework='wooden_crate_02';
const pot='antique_ceramic_vase_01',ewer='brass_vase_01';
const fixed=[cask,casework,pot,ewer];
function orders(kind,seed) {
  const side=seed&1?1:-1;
  if(kind==='lodge')return [[casework,side*2.29,0,4.375,1.747,.823]];
  if(kind==='tideway')return [[pot,4.285,2.482,-1.288,.57,.82]];
  if(kind!=='house')return [];
  const type=(seed^(seed>>>3))&3;
  if(type===0)return [[casework,-side*1.891,0,3.53,1.431,.82],[ewer,side*1.718,0,3.414,.84,1.04]];
  if(type===2)return [[cask,1.796,0,3.37,1.14,1],[cask,-1.89,0,3.43,-.27,.75]];
  if(type===3)return [[casework,-2.334,0,3.544,1.72,.728],[cask,-1.424,0,3.35,.18,.84]];
  return [];
}

// Reserve the real mesh cost including hidden poses and previous deliveries.
// Older or especially detailed seeds keep their clear entrance at the cap.
export function unload(T,group,stock,kind,seed) {
  const cap=HAVEN_CAPABILITIES.components[kind];
  const items=orders(kind,seed);
  if(!items.length||!cap)return [];
  let triangles=0,batches=0;
  group.traverse(o=>{
    if(!o.isMesh)return;
    triangles+=(o.geometry.index||o.geometry.attributes.position).count/3*(o.isInstancedMesh?o.count:1);
    batches+=Math.max(1,o.geometry.groups.length);
  });
  const loaded=[];
  for(const [name,x,y,z,yaw,k] of items){
    const {geometry,material}=stock.get(name);
    const t=geometry.index.count/3;
    if(triangles+t>cap.triangles||batches+1>cap.drawCalls)continue;
    geometry.computeBoundingBox();
    const mesh=new T.Mesh(geometry,material);
    mesh.scale.setScalar(k);
    mesh.rotation.y=yaw;
    mesh.position.set(x,y-geometry.boundingBox.min.y*k,z);
    mesh.updateMatrix();
    const b=geometry.boundingBox.clone().applyMatrix4(mesh.matrix);
    if(b.min.x<-.5*cap.size[0]||b.max.x>.5*cap.size[0]||
       b.min.z<-.5*cap.size[2]||b.max.z>.5*cap.size[2]||b.max.y>cap.size[1])continue;
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.userData.sharedGeometry=true;
    mesh.name=name;
    let hull;
    if(y===0) {
      hull={minX:b.min.x,maxX:b.max.x,minZ:b.min.z,maxZ:b.max.z};
      group.userData.colliders.push(hull);
    }
    group.add(mesh);
    loaded.push({mesh,hull});
    triangles+=t;batches++;
  }
  return loaded;
}

export function marketGoods(T,runtime,tier,signal){
  const stock=new Map(), mounted=new Map(),maps=[];
  function remove(group){
    for(const {mesh,hull} of mounted.get(group)){
      mesh.removeFromParent();
      const i=group.userData.colliders.indexOf(hull);
      if(i>=0)group.userData.colliders.splice(i,1);
    }
    mounted.delete(group);
  }
  function refresh(){
    if(stock.size!==fixed.length||signal.aborted)return;
    const old=new Set(mounted.keys());
    for(const rec of runtime.nodes.values()){
      const kind=rec.content?.userData.haven;
      const seed=rec.json?.params?.haven?.seed;
      if(!kind||!orders(kind,seed).length)continue;
      const group=rec.content.children[0];
      if(!group?.userData.colliders)continue;
      old.delete(group);
      if(!mounted.has(group))mounted.set(group,unload(T,group,stock,kind,seed));
    }
    for(const group of old)remove(group);
  }
  function dispose(){
    for(const group of mounted.keys())remove(group);
    for(const {material} of stock.values())material.dispose();
    stock.clear();
    for(const map of maps)map.dispose();
  }
  async function prepare(){
    if(tier!=='high')return;
    const {loadGltfCached}=await import('../objects/gltf-loader.js');
    const folder='art-desk/assets/showcase/haven/';
    const loader=new T.TextureLoader();
    for(const name of fixed) {
      if(signal.aborted)return;
      const source=await loadGltfCached(folder+name+'.glb');
      const geometry=source.scene.children[0].geometry;
      const tiles=[];
      for(const slot of ['diff','nor_gl','arm']){
        if(signal.aborted)return;
        const texture=await loader.loadAsync('/'+folder+name+'_'+slot+'_1k.jpg');
        if(signal.aborted){texture.dispose();return;}
        texture.flipY=false;
        if(slot==='diff')texture.colorSpace=T.SRGBColorSpace;
        texture.anisotropy=4;
        maps.push(texture);tiles.push(texture);
      }
      const material=new T.MeshStandardMaterial({
        map:tiles[0],normalMap:tiles[1],roughnessMap:tiles[2],metalnessMap:tiles[2],
        metalness:1,aoMap:tiles[2],aoMapIntensity:.76,roughness:.97,
      });
      material.userData.sharedMaterial=true;
      material.userData.managed=true;
      stock.set(name,{geometry,material});
    }
    refresh();
  }
  return {refresh,dispose,ready:prepare().catch(error=>{dispose();throw error;})};
}
