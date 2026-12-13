import { workshopMesh, BOTH, TAU } from './architecture-mesh.js';

const bronze='#9f7444', hemp='#ab8b59';
const stations=28, draft=.47, mast=.56;
const breadth=t=>.063+1.477*Math.pow(Math.max(0,1-Math.abs(t)**1.86),.81)*(1-.074*t);
// Rising sheer, raked stem and stern. The bottom remains immersed along its
// length. Every strake, the deck and the inside of the rail share stations.
const levels=[
  [0,.29],[.13,.534],[.261,.692],[.398,.777],[.551,.841],[.723,.91],
  [.907,.966],[1.074,.995],[1.248,1.005],[1.316,1.005],[1.498,1],[1.553,1],
];
function hullPoint(t,s,j,inside=false) {
  const [y,r]=levels[j], v=y/1.553;
  const beam=breadth(t)*r;
  return [
    s*(beam-(inside?Math.min(.074,beam*.51):0)),
    y+Math.abs(t)**3.45*(.067+(.509+.087*t)*v*v),
    t*(3.61+.958*v**1.55),
  ];
}
function plankHull(m) {
  const {face,beam,box,rand}=m;
  const top=levels.length-1;
  const plankUV=([,y,z])=>[z,y];
  const deckUV=([x,,z])=>[z,x];
  const wet=[.17,.22,.256,.275,.415,.869,1,.91,.81,.96,1,.74];
  const timbers=levels.map(()=>rand(.725,1.059));
  for(let i=0;i<stations;i++) {
    const a=i*2/stations-1,b=(i+1)*2/stations-1;
    for(const s of BOTH) {
      const A=(j,k)=>hullPoint(a,s,j,k), B=(j,k)=>hullPoint(b,s,j,k);
      for(let j=0;j<top;j++) {
        const planks=[A(j),A(j+1),B(j+1),B(j)];
        const shade=j===9?m.tint:j===8?1.36:timbers[j];
        const moisture=t=>1-Math.max(0,1-Math.abs(j-4)*.24)*(.15+.16*Math.sin(t*19+s)+.116*Math.cos(t*35));
        const factors=[wet[j]*.87*moisture(a),wet[j+1]*moisture(a),wet[j+1]*moisture(b),wet[j]*.87*moisture(b)];
        if(s<0) {planks.reverse();factors.reverse();}
        face('wood',shade,planks,factors,0,plankUV);
        if(j>=5) {
          // A separate inset skin avoids the competing diagonals of a flipped
          // non-planar quad showing through the outside at grazing angles.
          const lining=[A(j,true),B(j,true),B(j+1,true),A(j+1,true)];
          face('plank',.635,s>0?lining:lining.reverse(),undefined,0,plankUV);
        }
      }
      const rim=[A(top),A(top,true),B(top,true),B(top)];
      face('wood',1.16,s>0?rim:rim.reverse(),undefined,0,deckUV);
      beam('wood',1.13,A(top),B(top),.116,.127,.018);
      beam('wood',.65,A(7),B(7),.051,.056);
      beam('brass',bronze,A(9),B(9),.034,.046);
      if(i%2===0 && i>1) {
        beam('wood',.862,A(5,true),A(8,true),.079,.091,.011);
        beam('wood',.968,A(8,true),A(11,true),.081,.091,.011);
        const [x,y,z]=A(9);
        box('brass',bronze,x+s*.022,y+.096,z,.029,.036,.036,.008);
      }
    }
    face('wood',.264,[hullPoint(a,-1,0),hullPoint(a,1,0),hullPoint(b,1,0),hullPoint(b,-1,0)]);
    const deck=[hullPoint(a,-1,5,true),hullPoint(b,-1,5,true),hullPoint(b,1,5,true),hullPoint(a,1,5,true)];
    face('plank',.734,deck,[.63,.71,.74,.7],0,deckUV);
  }
  for(const t of BOTH) {
    for(let j=0;j<top;j++) {
      const cap=[hullPoint(t,-1,j),hullPoint(t,1,j),hullPoint(t,1,j+1),hullPoint(t,-1,j+1)];
      const moisture=[wet[j],wet[j],wet[j+1],wet[j+1]];
      face('wood',.849,t>0?cap:cap.reverse(),t>0?moisture:moisture.reverse());
      if(j>=5) {
        const lining=[hullPoint(t,-1,j,true),hullPoint(t,1,j,true),hullPoint(t,1,j+1,true),hullPoint(t,-1,j+1,true)];
        face('wood',.743,t<0?lining:lining.reverse());
      }
    }
    const prow=hullPoint(t,1,top);
    box('wood',.82,0,prow[1]+.023,prow[2],.214,.138,.173,.027);
    // A short brass shoe follows the rake rather than hanging below the keel.
    for(let j=6;j<top;j++) {
      const edge=k=>{const [,y,z]=hullPoint(t,1,k);return [0,y,z+t*.016];};
      beam('brass',bronze,edge(j),edge(j+1),.034,.077);
    }
  }
}

function deckGear(m) {
  const {box,beam,turn,rand}=m;
  for(const z of [-3.146,-1.521,1.511,2.881]) {
    // Fit all four corners at the underside of the seat. The hull is narrower
    // there than it is at the rail, especially near the raked ends.
    const edge=z+Math.sign(z)*.185;
    const r=breadth(edge/4.005)*.969-.104;
    box('plank',.927,0,1.218,z,2*r,.098,.349,.014);
    for (const s of BOTH) {
      beam('wood',.73,[s*r*.761,.715,z],[s*r*.899,1.213,z],.086,.112);
      box('brass',bronze,s*r*.886,1.269,z,.046,.008,.046);
    }
  }
  // Coopered casks wedged between the aft thwarts.
  for(const s of BOTH) {
    const x=s*.427,z=-2.277,h=s>0?.746:.64;
    turn('wood',rand(.68,.94),x,.752,z,[[0,.249,.38],[.12,.288],[h*.53,.309],[h-.09,.277],[h,.257]],14);
    for(const [dy,r] of [[.116,.297],[h*.51,.32],[h-.094,.289]]) {
      turn('metal',.54,x,.752+dy,z,[[-.025,r],[.025,r]],14,0,false);
    }
    turn('wood',.91,x+.103,.751+h,z,[[0,.036],[.021,.036]],8);
  }
  box('wood',.85,-.713,.973,-.611,.698,.422,.519);
  for(const y of [.789,1.143]) box('wood',1,-.713,y,-.611,.731,.075,.57);
  for(const dx of BOTH) box('metal',.55,-.713+dx*.228,.978,-.611,.059,.479,.601);
  // Coiled line, with the free end returning to the mast step.
  for(let j=0;j<3;j++) {
    const p=i=>{
      const a=i*TAU/14,r=.325-j*.04;
      return [.537+Math.sin(a)*r,.754+.013*j,-.407+Math.cos(a)*r*.79];
    };
    for(let i=0;i<14;i++) beam('pottery',hemp,p(i),p(i+1),.038);
  }
  beam('pottery',hemp,[.534,.77,-.204],[.131,.799,.553],.032);
  const z=2.881;
  turn('brass',bronze,0,1.265,z,[[0,.142],[.073,.118],[.382,.044],[.416,.158],[.491,.163]],10);
  turn('lit',[4.4,1.88,.559],0,1.265,z,[[.487,.097,.4],[.726,.124],[.753,.109,.6]],8);
  turn('brass',bronze,0,1.265,z,[[.747,.169],[.776,.181],[.868,.054],[.895,.045]],10);
  for(let i=0;i<6;i++) {
    const a=TAU*i/6;
    beam('metal',.62,[.105*Math.cos(a),1.733,z+.105*Math.sin(a)],[.136*Math.cos(a),2.026,z+.136*Math.sin(a)],.016);
  }
  m.lights.push({x:0,y:1.889,z,color:'#ffae58',intensity:2.3,distance:3.5});
}

function canvasPoint(fore,u,v) {
  const b=Math.sin(Math.PI*u),a=Math.sin(Math.PI*v);
  const twist=(fore?.233:-.482)*u*v;
  if(fore) return [
    .055+twist-.269*b*a,
    6.119-v*3.589-.11*u*v-.104*a*b,
    .881+u*(.069+2.723*v)+.169*v,
  ];
  return [
    -.091+twist-.521*b*a-.108*u-.089*u*a,
    5.698-3.29*v+u*(.684-.637*v)-.145*b*a,
    .396-u*(1.926+1.707*v)-.041*v+.107*a*b,
  ];
}

function rig(m) {
  const {beam,turn,box}=m;
  turn('wood',1.019,0,.711,mast,[[0,.146],[.461,.122],[5.483,.079],[5.968,.068]],12);
  for(const y of [1.045,2.356,5.73,6.325,6.594]) {
    const r=y>5?.096:.138;
    turn('brass',bronze,0,y,mast,[[0,r],[.072,r]],10);
  }
  for(const side of BOTH) {
    const foot=hullPoint(.122,side,11,true);
    box('wood',.8,...foot,.122,.142,.231,.018);
    beam('pottery',hemp,[0,6.318,mast],foot,.027);
  }
  beam('wood',.983,[0,2.321,mast],[-.699,2.389,-3.546],.095,.105,.016);
  beam('wood',1.092,[0,5.673,mast],[-.209,6.472,-1.763],.09,.105,.014);
  beam('pottery',hemp,[0,6.547,mast],[0,2.189,4.523],.029);
  beam('pottery',hemp,[0,6.532,mast],canvasPoint(false,1,0),.021);
  beam('pottery',hemp,[.02,6.381,mast],canvasPoint(true,0,0),.026);
  beam('pottery',hemp,canvasPoint(true,1,1),[0,2.146,4.51],.029);
  beam('pottery',hemp,canvasPoint(true,0,1),[.757,1.56,1.518],.024);
  beam('pottery',hemp,[-.697,2.392,-3.515],[0,2.008,-4.42],.024);
  for(let i=0;i<=6;i++) {
    const p=canvasPoint(false,0,i/6);
    beam('pottery',hemp,p,[0,p[1],mast],.026);
  }
}

// Woven gores with a raised, twice-stitched seam. Warp follows the cloth
// coordinates so the stitching flexes with the sail instead of sliding.
function canvasWeave(T) {
  const n=512,data=new Uint8Array(n*n*4);
  for(let y=0;y<n;y++) for(let x=0;x<n;x++) {
    const u=x/n,v=y/n;
    const d=Math.abs(x-64*Math.round(x/64)+.84*Math.sin(v*9+.5*u));
    const border=Math.min(x,y,n-1-x,n-1-y);
    const stitch=(y%5<3 && Math.abs(d-2.4)<.55) || (Math.abs(border-6)<1 && (x+y)%6<3);
    const noise=Math.sin(x*13.67+y*19.31)*.033+Math.sin(y*.063+x*.021)*.022;
    const light=stitch?.44:d<1.15?.73:d<2?1.12:border<7?.69:.94+.027*Math.cos(x*.196);
    const c=Math.min(255,Math.round((light+noise)*227));
    const offset=4*(y*n+x);
    data[offset]=c; data[offset+1]=c*.974; data[offset+2]=c*.931; data[offset+3]=255;
  }
  const tex=new T.DataTexture(data,n,n);
  tex.colorSpace=T.SRGBColorSpace;
  tex.generateMipmaps=true;
  tex.minFilter=T.LinearMipmapLinearFilter;
  tex.magFilter=T.LinearFilter;
  tex.repeat.set(1/3,1/3.5);
  tex.anisotropy=8;
  tex.needsUpdate=true;
  return tex;
}

// The cloth weave is fixed. Each sail owns its material, tint and
// movement, but shares the immutable texels until the last owner leaves.
const weaves=new WeakMap();
function bindWeave(T,cloth) {
  let pool=weaves.get(T);
  if(!pool){
    pool={map:canvasWeave(T),users:0};
    weaves.set(T,pool);
  }
  pool.users++;
  cloth.map=pool.map;
  function release(){
    cloth.removeEventListener('dispose',release);
    if(--pool.users)return;
    weaves.delete(T);
    pool.map.dispose();
  }
  cloth.addEventListener('dispose',release);
  return pool.map;
}

// Shared surface vertices let the cloth billow without face cracks. Hem and
// seam colours have separate vertices but use the same envelope on each side.
function sails(T,h,surface) {
  const xyz=[],uv=[],colors=[],index=[],weight=[],phase=[],seams=[];
  const edge=new T.Color(h.tint).toArray();
  const steps=12,rows=14;
  for(const fore of [false,true]) {
    for(let i=0;i<steps;i++) for(let j=0;j<rows;j++) {
      const start=xyz.length/3;
      const trim=fore?j===rows-2:i===steps-2||j===rows-2;
      const stripe=trim?edge:fore?[.918,.832,.658]:[1,.892,.721];
      for(const [a,b] of [[0,0],[1,0],[1,1],[0,1]]) {
        const u=(i+a)/steps,v=(j+b)/rows,p=canvasPoint(fore,u,v);
        const flutter=Math.sin(Math.PI*u)*Math.sin(Math.PI*v);
        const shade=(.79+.194*flutter)*((i+a)%3===0?.91:1);
        xyz.push(...p);
        uv.push(u*3,v*3.5);
        const joint=((fore?rows+1:0)+j+b)*(steps+1)+i+a;
        (seams[joint]??=[]).push(weight.length);
        colors.push(...stripe.map(x=>x*shade));
        weight.push(flutter*(fore?.137:.212));
        phase.push(3*u+4*v+(fore?1.75:0));
      }
      index.push(start,start+1,start+2,start,start+2,start+3);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(index);
  const smooth=()=>{
    g.computeVertexNormals();
    const n=g.attributes.normal;
    for(const same of seams) {
      let x=0,y=0,z=0;
      for(const k of same) {x+=n.getX(k);y+=n.getY(k);z+=n.getZ(k);}
      const r=1/Math.hypot(x,y,z);
      for(const k of same) n.setXYZ(k,x*r,y*r,z*r);
    }
  };
  smooth();
  const cloth=surface('wall',{color:'#fff4e1',vertexColors:true,roughness:1}).clone();
  bindWeave(T,cloth);
  cloth.side=T.DoubleSide;
  cloth.forceSinglePass=true;
  const mesh=new T.Mesh(g,cloth);
  mesh.name='boat-linen';
  mesh.castShadow=mesh.receiveShadow=true;
  function wind(t) {
    const p=g.attributes.position;
    for(let i=0;i<p.count;i++) {
      const gust=.78*Math.sin(1.85*t+phase[i])+.22*Math.sin(3.43*t+2.72*phase[i]);
      const ripple=.19*Math.sin(5.31*t-3.5*phase[i]);
      p.setX(i,xyz[3*i]+weight[i]*(gust+ripple));
      p.setY(i,xyz[3*i+1]+weight[i]*ripple*.71);
    }
    p.needsUpdate=true;
    smooth();
  }
  return {mesh,wind};
}

// Lapping bands meet the chine and thin out across the first half metre of
// water. They stay level with the tide independently of the vessel's heel.
function wash(T) {
  const xyz=[],rgba=[],uv=[],index=[],nodes=[];
  const samples=96;
  for(const s of BOTH) for(let row=0;row<4;row++) {
    const first=nodes.length;
    for(let j=0;j<=samples;j++) {
      const t=2*j/samples-1;
      const taper=Math.max(.024,1-Math.abs(t)**4);
      for(let k=0;k<3;k++) {
        const radius=row===0?[-.16,.039,.34][k]:[-.054,.042,.112][k]+(row-1)*.141;
        const x=s*(breadth(t)*.807+radius*Math.sqrt(taper)),z=t*3.762;
        const q=1.7*row+8*t+2.37*s;
        xyz.push(x,.011,z);
        uv.push(x,z);
        rgba.push(...(row===0?[.002,.009,.008]:row===2?[.051,.173,.147]:[.434,.56,.528]),0);
        nodes.push({x,s,row,q,k,taper,t});
        if(j&&k) {
          const d=first+j*3+k;
          if(s>0) index.push(d-4,d-1,d,d-4,d,d-3);
          else index.push(d-4,d,d-1,d-4,d-3,d);
        }
      }
    }
  }
  const g=new T.BufferGeometry();
  g.setIndex(index);
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('color',new T.Float32BufferAttribute(rgba,4));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.computeVertexNormals();
  const mesh=new T.Mesh(g,new T.MeshBasicMaterial({transparent:true,depthWrite:false,vertexColors:true}));
  mesh.name='boat-wash';
  function lap(t,level,heave,heel,pitch) {
    const {position,color}=g.attributes;
    mesh.position.y=level;
    for(let i=0;i<nodes.length;i++) {
      const {x,s,row,q,k,taper,t:u}=nodes[i];
      const swell=Math.sin(1.62*t+q*2.27)+.51*Math.sin(2.82*t+5.41*q);
      const foam=Math.sin(q*13.07-t*2.04)+.55*Math.cos(q*22.34+t*1.41);
      const immersion=-heave-heel*x+pitch*u*3.762-.115*Math.abs(u)**3.45;
      const line=breadth(u)*(immersion<0?.47:.406)*immersion;
      const offset=(.013+row*.018)*swell+(.009+row*.016)*foam+line;
      position.setX(i,x+s*offset*Math.sqrt(taper));
      position.setY(i,.013+(k===1?.012:0)+.009*swell+.006*foam);
      const crest=Math.max(0,.28+.21*swell+.363*foam);
      const bright=row===0?.58-.083*foam:crest*(.455-.086*row);
      color.setW(i,k===1?Math.min(.818,bright)*Math.pow(taper,.25):0);
    }
    position.needsUpdate=true;
    color.needsUpdate=true;
  }
  return {mesh,lap};
}

export function buildBoat(T,h,surface) {
  const m=workshopMesh(T,h,surface);
  plankHull(m);
  deckGear(m);
  rig(m);
  const root=new T.Group(),hull=m.finish(),cloth=sails(T,h,surface),water=wash(T);
  root.name=h.kind;
  hull.add(cloth.mesh);
  root.add(hull,water.mesh);
  root.userData.lights=m.lights;
  const phase=m.rand(0,TAU);
  let level=draft,heave=0,heel=0,seconds=0;
  function place() {
    hull.position.y=level-draft+heave;
    water.lap(seconds,level,heave,heel,hull.rotation.x);
  }
  root.userData.waterline=y=>{
    if(Number.isFinite(y)) level=y;
    place();
  };
  root.userData.havenTick=t=>{
    seconds=t+phase;
    heel=.023*Math.sin(seconds*.92);
    heave=.038*Math.sin(seconds*1.17)+.013*Math.sin(seconds*2.03);
    hull.rotation.z=heel;
    hull.rotation.x=.009*Math.sin(seconds*.66);
    cloth.wind(seconds);
    place();
  };
  place();
  return root;
}
