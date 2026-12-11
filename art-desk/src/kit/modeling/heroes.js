import { createAthenaHeroes } from './athena-heroes.js';
import { createTholos } from './arch/tholos.js';

export function createHeroes(THREE, forms, pbr) {
  const greek = createAthenaHeroes(THREE, forms, pbr), temple = createTholos(THREE);
  const make = (geometry, name, options, recipe, probe = true) => {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ ...options, vertexColors: !!geometry.attributes.color }));
    mesh.name=name;mesh.userData.kitRecipe=recipe;mesh.userData.kitProbe=probe;
    return mesh;
  };
  const gold = { color: '#e3aa4f', metalness: 1, roughness: .26 };
  return {
    obelisk(params = {}) {
      const [body,trim]=greek.obelisk(params), root=new THREE.Group();
      root.add(make(body,'body',{color:'#383136',roughness:.55},params.material??'obsidianGold'),make(trim,'trim',gold));
      return root;
    },
    armillary(params = {}) {
      return make(greek.armillary(params),'bronze',{color:'#987553',metalness:1,roughness:.43},params.material??'patinaBronze');
    },
    tholos(params) {
      const building=temple({...params,foundation:0,tread:1.6/params.steps,ribs:Math.min(20,params.columns*2)});
      const root=new THREE.Group(), lift=params.steps*.3;
      const stone={color:'#c7baa3',roughness:.57}, gilt={...gold, color:new THREE.Color('#c7baa3').lerp(new THREE.Color(gold.color),params.gild),metalness:params.gild};
      for (const [key,builder] of Object.entries(building.mb)) {
        if (builder.empty) continue;
        const metal=key==='gilt'||key==='gold', geometry=forms.boxUV(builder.geometry().translate(0,lift,0));
        root.add(make(geometry, key==='gold'?'trim':key==='marble'?'stone':key,metal?gilt:stone,metal&&params.gild>0?undefined:params.material??'marble'));
      }
      const geometry=forms.boxUV(building.column);
      const mesh=new THREE.InstancedMesh(geometry,new THREE.MeshStandardMaterial({...stone,vertexColors:true}),building.columns.length);
      mesh.name='columns';mesh.userData.kitRecipe=params.material??'marble';mesh.position.y=lift;
      building.columns.forEach((matrix,index)=>mesh.setMatrixAt(index,matrix));mesh.instanceMatrix.needsUpdate=true;root.add(mesh);
      return root;
    },
    flacon({height,facets,glass,liquid,cap}) {
      const root=new THREE.Group(), scale=height/((cap?1.595:1.213)-.02);
      const crystal=new THREE.MeshPhysicalMaterial({color:glass,transmission:1,thickness:.08*scale,dispersion:.034,ior:1.51,roughness:.055,flatShading:true,clearcoat:.85,envMapIntensity:2.4,attenuationColor:new THREE.Color(glass),attenuationDistance:1.4*scale});
      const metal=new THREE.MeshPhysicalMaterial({...gold,clearcoat:.72});
      const cutOctagon = profile => {
        const corners=Array.from({length:8},(_,index)=>[Math.sin(index*Math.PI/4),Math.cos(index*Math.PI/4)]);
        const perimeter=corners.flatMap(([x,z],index)=>[.075,.925].map(t=>[THREE.MathUtils.lerp(x,corners[(index+1)%8][0],t),THREE.MathUtils.lerp(z,corners[(index+1)%8][1],t)]));
        const points=[];
        const vertex=(row,index)=>{
          const [x,z]=perimeter[index%16], [radius,y]=profile[row];
          return [x*radius*scale,(y-.02)*scale,z*radius*scale];
        };
        for(let row=0;row<profile.length-1;row++)for(let index=0;index<16;index++){
          const a=vertex(row,index),b=vertex(row,index+1),c=vertex(row+1,index),d=vertex(row+1,index+1);
          points.push(...a,...b,...c,...b,...d,...c);
        }
        const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));geometry.computeVertexNormals();
        return geometry;
      };
      const lathe=(name,profile,sides,material,faceted=false)=>{
        let geometry=faceted&&sides===8?cutOctagon(profile):new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r*scale,(y-.02)*scale)),sides);
        if(faceted&&geometry.index){const flat=geometry.toNonIndexed();geometry.dispose();geometry=flat;geometry.computeVertexNormals();}
        const mesh=new THREE.Mesh(forms.boxUV(geometry),material);mesh.name=name;mesh.userData.kitProbe=true;mesh.userData.kitNoCastShadow=material.transmission>0;root.add(mesh);
      };
      lathe('crystal',[[0,.02],[.284,.02],[.342,.06],[.365,.142],[.37,.188],[.37,.69],[.348,.795],[.29,.918],[.15,1.05],[.098,1.16],[.078,1.16],[.078,1.08],[.26,.87],[.328,.70],[.328,.18],[.27,.12],[0,.12]],facets,crystal,true);
      lathe('liquid',[[0,.128],[.27,.128],[.324,.19],[.327,.56],[.326,.568],[0,.568]],facets,new THREE.MeshPhysicalMaterial({color:liquid,roughness:.24,clearcoat:.24,emissive:liquid,emissiveIntensity:.12}));
      lathe('gold',[[.06,1.025],[.126,1.025],[.131,1.052],[.113,1.074],[.117,1.159],[.138,1.181],[.126,1.213],[.083,1.213]],32,metal);
      if(cap){lathe('stopper',[[0,1.207],[.086,1.207],[.149,1.277],[.113,1.402],[.064,1.489],[0,1.595]],facets,crystal,true);lathe('gold-collar',[[.10,1.198],[.163,1.217],[.156,1.254],[.103,1.251]],24,metal);}
      return root;
    },
  };
}
