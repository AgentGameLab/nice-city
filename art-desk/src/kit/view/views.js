export const viewModes = ['final', 'wire', 'clay', 'albedo', 'split'];

export function createView({ THREE, renderer, scene, camera, world, hide = () => [], renderFinal = () => renderer.render(scene, camera) }) {
  const wire = new THREE.MeshBasicMaterial({ color: '#93b5d1', wireframe: true });
  const clay = new THREE.MeshStandardMaterial({ color: '#c8c2b0', roughness: .82 });
  const albedos = new WeakMap();
  const background = new THREE.Scene();
  const bgCamera = new THREE.OrthographicCamera(-1,1,1,-1,.01,2);
  bgCamera.position.z = 1;
  const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2,2), new THREE.MeshBasicMaterial({ depthTest:false,depthWrite:false,toneMapped:false }));
  background.add(backdrop);
  const colors = { wire:'#101722', clay:'#363739', albedo:'#262e34' };
  const bounds = new THREE.Vector2(), scissor = new THREE.Vector4();
  function materialFor(source, mode) {
    if (mode === 'wire') return wire;
    if (mode === 'clay') return clay;
    let flat = albedos.get(source);
    if (!flat) {
      flat = new THREE.MeshBasicMaterial({ toneMapped:false });
      albedos.set(source,flat);
      source.addEventListener('dispose',()=>flat.dispose());
    }
    if (flat.map !== (source.map??null) || flat.vertexColors !== source.vertexColors || flat.side !== source.side) {
      flat.map=source.map??null;flat.vertexColors=!!source.vertexColors;flat.side=source.side;flat.needsUpdate=true;
    }
    if (source.color) flat.color.copy(source.color); else flat.color.set(0xffffff);
    return flat;
  }
  function renderChannel(mode) {
    const replaced=[], hidden=hide().filter(Boolean).map(object=>[object,object.visible]);
    const oldBackground=scene.background, oldFog=scene.fog;
    try {
      for(const [object] of hidden)object.visible=false;
      scene.background=null;scene.fog=null;
      backdrop.material.color.set(colors[mode]);renderer.render(background,bgCamera);
      renderer.clearDepth();
      world.traverse(object=>{
        if(!object.isMesh)return;
        replaced.push([object,object.material]);
        object.material=Array.isArray(object.material)?object.material.map(source=>materialFor(source,mode)):materialFor(object.material,mode);
      });
      renderer.render(scene,camera);
    } finally {
      for(const [object,value] of replaced)object.material=value;
      for(const [object,value] of hidden)object.visible=value;
      scene.background=oldBackground;scene.fog=oldFog;
    }
  }
  return {
    mode:'final', cuts:[.25,.5,.75],
    render() {
      if(this.mode==='final')return renderFinal();
      const auto=renderer.autoClear, test=renderer.getScissorTest();renderer.getScissor(scissor);
      try {
        if(this.mode==='split'){
          renderFinal();renderer.autoClear=false;renderer.setScissorTest(true);
          renderer.getSize(bounds);
          const edges=[0,...this.cuts.map(cut=>Math.round(cut*bounds.x))];
          for(const [index,mode] of ['wire','clay','albedo'].entries()){
            renderer.setScissor(edges[index],0,edges[index+1]-edges[index],bounds.y);renderChannel(mode);
          }
        } else {
          renderer.clear();renderer.autoClear=false;renderChannel(this.mode);
        }
      } finally {renderer.autoClear=auto;renderer.setScissorTest(test);renderer.setScissor(scissor);}
    },
  };
}
