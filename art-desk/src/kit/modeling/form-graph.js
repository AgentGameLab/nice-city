export const defaultParts = [{ op: 'block', width: 1.6, depth: 1.1, height: .35, bevel: .08 }, { op: 'sphere', radius: .42, at: [0, .35, 0] }];

export function createFormGraph(THREE, forms) {
  const number = (value, fallback, min, max) => {
    const n = value ?? fallback;
    if (typeof n !== 'number' || !Number.isFinite(n)) throw TypeError('Invalid form dimension');
    return Math.min(max, Math.max(min, n));
  };
  const tuple = (value, length = 3) => {
    if (!Array.isArray(value) || value.length !== length) throw TypeError('Invalid form vector');
    return value.map(item => number(item, 0, -100, 100));
  };
  const builders = {
    box: (p, w, d, h) => new THREE.BoxGeometry(w, h, d).translate(0,h/2,0),
    block: (p, w, d, h) => forms.steppedBlock(w,d,h,number(p.bevel,.04,.001,Math.min(w,d,h)*.24),0),
    cyl: (p,w,d,h,sides) => new THREE.CylinderGeometry(number(p.top,p.radius??.5,.01,24),number(p.radius,.5,.01,24),h,sides).translate(0,h/2,0),
    sphere: (p,w,d,h,sides) => new THREE.SphereGeometry(number(p.radius,.5,.01,24),sides,Math.round(sides/2)),
    ring: (p,w,d,h,sides) => new THREE.TorusGeometry(number(p.radius,.5,.01,24),number(p.thickness,.08,.005,4),6,sides).rotateX(-Math.PI/2),
    shaft: (p,w,d,h,sides) => forms.grid(sides,12,(u,v)=>{
      const half=THREE.MathUtils.lerp(number(p.bottom,w/2,.03,24),number(p.top,w/3,.03,24),v);
      const [x,z]=forms.roundedSection(u,half,Math.min(.06,half*.2)), angle=number(p.twist,0,-1.5,1.5)*v*2*Math.PI;
      return [[x*Math.cos(angle)+z*Math.sin(angle),v*h,z*Math.cos(angle)-x*Math.sin(angle)],[u*w*4,v*h,0,0],[0,0,0,0]];
    },{closed:true}),
    lathe: (p,w,d,h,sides) => {
      if (!Array.isArray(p.profile)||p.profile.length<2||p.profile.length>16) throw TypeError('Invalid lathe profile');
      const geo=new THREE.LatheGeometry(p.profile.map(point=>{
        const [radius,y]=tuple(point,2);return new THREE.Vector2(Math.max(0,radius),y);
      }),sides);
      if (!p.faceted) return geo;
      const facet=geo.toNonIndexed();geo.dispose();facet.computeVertexNormals();return facet;
    },
    tube: (p,w,d,h,sides) => {
      if (!Array.isArray(p.points)||p.points.length<2||p.points.length>12) throw TypeError('Invalid tube points');
      const path=new THREE.CatmullRomCurve3(p.points.map(point=>new THREE.Vector3(...tuple(point))));
      return new THREE.TubeGeometry(path,sides,number(p.radius,.08,.005,4),6,false);
    },
  };
  return (parts, recipe) => {
    if (!Array.isArray(parts)||!parts.length||parts.length>64) throw TypeError('Invalid form parts (1–64)');
    const root = new THREE.Group();
    let triangles = 0;
    for (const [index,p] of parts.entries()) {
      if (!p||!Object.hasOwn(builders,p.op)||p.recipe!==undefined&&typeof p.recipe!=='string') throw TypeError('Invalid form operation');
      const at=tuple(p.at??[0,0,0]),rot=tuple(p.rot??[0,0,0]);
      const geometry=builders[p.op](p,number(p.width,1,.02,48),number(p.depth,1,.02,48),number(p.height,1,.02,48),Math.round(number(p.sides,16,3,32)));
      triangles+=(geometry.index?.count??geometry.attributes.position.count)/3;
      if (triangles>60000) throw RangeError('Form exceeds triangle budget');
      geometry.computeBoundingBox();geometry.translate(0,-geometry.boundingBox.min.y,0);
      forms.boxUV(geometry);
      const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:'#c4bba9',vertexColors:!!geometry.attributes.color}));
      mesh.name=`${p.op}-${index+1}`;mesh.userData.kitRecipe=p.recipe??recipe;mesh.position.set(...at);mesh.rotation.set(...rot);
      root.add(mesh);
    }
    const box=new THREE.Box3().setFromObject(root),cx=(box.min.x+box.max.x)/2,cz=(box.min.z+box.max.z)/2;
    for (const child of root.children) child.position.sub(new THREE.Vector3(cx,box.min.y,cz));
    return root;
  };
}
