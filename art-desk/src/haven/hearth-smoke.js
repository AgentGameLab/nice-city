// File metadata cannot supply this marker. It belongs to live recipe
// instances, never to the serialized scene or to glTF extras.
export const stackMouth=Symbol('stack mouth');

// Advect warm exhaust in world space. For a spherical density profile
// (1 - r²)^3 the optical thickness along a ray varies as cos(theta)^7.
// Integrate that column once on the near surface, with real depth testing.
// All sources share one bounded batch; no camera-facing smoke cards.
export function hearthSmoke(T,parent) {
  const capacity=8, packets=32;
  const g=new T.IcosahedronGeometry(1,1);
  const mass=new T.InstancedBufferAttribute(new Float32Array(capacity*packets),1);
  g.setAttribute('columnDensity',mass.setUsage(T.DynamicDrawUsage));
  const mat=new T.MeshBasicNodeMaterial({transparent:true,depthWrite:false});
  const {attribute,positionViewDirection,normalViewGeometry}=T.TSL;
  const axis=normalViewGeometry.dot(positionViewDirection).max(0);
  mat.opacityNode=axis.pow(7).mul(attribute('columnDensity','float')).negate().exp().oneMinus();
  const smoke=new T.InstancedMesh(g,mat,capacity*packets);
  smoke.name='Hearth exhaust';
  smoke.instanceMatrix.setUsage(T.DynamicDrawUsage);
  smoke.frustumCulled=false;
  smoke.count=0;
  parent.add(smoke);
  const matrix=new T.Matrix4(),mouth=new T.Vector3(),sources=[];
  function attach(node) {
    const outlet=node[stackMouth];
    if(!outlet)return;
    const {at,phase}=outlet;
    if(!Number.isFinite(phase)||!Array.isArray(at)||at.length!==3||!at.every(Number.isFinite))return;
    sources.push({node,at:new T.Vector3(...at),phase});
  }
  function tick(t,night) {
    if(night)mat.color.setRGB(.083,.098,.144);
    else mat.color.setRGB(.64,.627,.574);
    let count=0;
    for(const {node,at,phase} of sources) {
      if(count>=capacity*packets)break;
      let live=false;
      for(let o=node;o&&o.visible;o=o.parent)if(o.isScene)live=true;
      if(!live)continue;
      parent.worldToLocal(node.localToWorld(mouth.copy(at)));
      const cycle=t*(.177+.016*Math.sin(phase))+phase;
      // Each parcel inherits its gust at emission. A continuous fade at
      // both ends prevents a pop when the fixed-size ring turns over.
      for(let i=0;i<packets;i++) {
        const age=(cycle+i/packets)%1;
        const sent=(cycle-age)*5.49;
        const pulse=Math.sin(sent*2.53+phase)+.59*Math.sin(sent*5.36+1.71);
        const r=.179+age*(1.23+.26*pulse);
        const h=age*(5.78+.24*Math.sin(sent*1.81)-1.38*age);
        const cross=age*(.37*Math.sin(sent*1.42)+.17*Math.sin(2.06*t+sent*2.67));
        const run=age*(.24+3.05*age+.32*pulse);
        matrix.makeScale(r,r,r).setPosition(mouth.x+run-.46*cross,
          mouth.y+h,mouth.z+.47*run+cross);
        smoke.setMatrixAt(count,matrix);
        const fade=T.MathUtils.smoothstep(age,0,.072)*(1-T.MathUtils.smoothstep(age,.45,1));
        mass.setX(count++,fade*(.106+.045*pulse)/(.47+age*2.24));
      }
    }
    smoke.count=count;
    if(!count)return;
    smoke.instanceMatrix.needsUpdate=mass.needsUpdate=true;
  }
  return {attach,tick,clear(){sources.length=0;smoke.count=0},dispose(){
    parent.remove(smoke);
    smoke.dispose();g.dispose();mat.dispose();
  }};
}
