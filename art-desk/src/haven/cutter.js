import { workshopMesh, BOTH, TAU } from './architecture-mesh.js';

const bronze='#9f7444', hemp='#ab8b59';
const stations=46, draft=.47, mast=.56;
const jibSheetBend=[.354,1.914,1.239];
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
// Interpolate along a bent strake. Keep the true hard lip between planks,
// rather than a hard edge every time the hull crosses a modelling station.
function strakeNormal(t,sign,j,lining=false) {
  const p=hullPoint(t,sign,j,lining),q=hullPoint(t,sign,j+1,lining);
  const a=hullPoint(Math.max(-1,t-.002),sign,j,lining);
  const b=hullPoint(Math.min(1,t+.002),sign,j,lining);
  const up=q.map((n,i)=>n-p[i]),forward=b.map((n,i)=>n-a[i]);
  const x=up[1]*forward[2]-up[2]*forward[1];
  const y=up[2]*forward[0]-up[0]*forward[2];
  const z=up[0]*forward[1]-up[1]*forward[0];
  const k=(lining?-sign:sign)/Math.hypot(x,y,z);
  return [x*k,y*k,z*k];
}
function plankHull(m) {
  const {face,beam,box,rand}=m;
  const top=levels.length-1;
  const plankUV=([,y,z])=>[z,y];
  const deckUV=([x,,z])=>[z,x];
  // Sweep each continuous moulding through the same rings as the hull.
  // End caps belong at the two stems only. Shared corners remove the open
  // mitres and wedge-shaped glints of independent straight rails.
  function moulding(slot,shade,j,w,h,bevel,side,a,b) {
    const outline=bevel
      ? [[w,-h+bevel],[w,h-bevel],[w-bevel,h],[-w+bevel,h],[-w,h-bevel],[-w,-h+bevel],[-w+bevel,-h],[w-bevel,-h]]
      : [[w,-h],[w,h],[-w,h],[-w,-h]];
    function ring(t) {
      const [x,y,z]=hullPoint(t,side,j);
      return outline.map(([u,v])=>[x+u,y+v,z]);
    }
    const p=ring(a),q=ring(b),length=p.length;
    for(let k=0;k<length;k++) {
      const n=(k+1)%length;
      face(slot,shade,[p[k],p[n],q[n],q[k]],undefined,0,
        ([x,y,z])=>[z,(k+1)*.314+x*.79+y*.88]);
    }
    if(a===-1)face(slot,shade,p.reverse());
    if(b===1)face(slot,shade,q);
  }
  const wet=[.33,.385,.459,.532,.684,.945,1,.96,.88,.982,1,.81];
  const timbers=levels.map(()=>rand(.725,1.059));
  for(let i=0;i<stations;i++) {
    const station=k=>{const t=k*2/stations-1;return t*(1.24-.24*t*t)};
    const a=station(i),b=station(i+1);
    for(const s of BOTH) {
      const A=(j,k)=>hullPoint(a,s,j,k), B=(j,k)=>hullPoint(b,s,j,k);
      for(let j=0;j<top;j++) {
        const planks=[A(j),A(j+1),B(j+1),B(j)];
        const shade=j===9?m.tint:j===8?1.36:timbers[j];
        const moisture=t=>1-Math.max(0,1-Math.abs(j-4)*.24)*(.078+.096*Math.sin(t*19+s)+.071*Math.cos(t*35));
        const factors=[wet[j]*.87*moisture(a),wet[j+1]*moisture(a),wet[j+1]*moisture(b),wet[j]*.87*moisture(b)];
        if(s<0) {planks.reverse();factors.reverse();}
        const na=strakeNormal(a,s,j),nb=strakeNormal(b,s,j);
        m.curvedFace('wood',shade,planks,s>0?[na,na,nb,nb]:[nb,nb,na,na],factors,plankUV);
        if(j>=5) {
          // A separate inset skin avoids the competing diagonals of a flipped
          // non-planar quad showing through the outside at grazing angles.
          const lining=[A(j,true),B(j,true),B(j+1,true),A(j+1,true)];
          const c=strakeNormal(a,s,j,true),d=strakeNormal(b,s,j,true);
          m.curvedFace('plank',.635,s>0?lining:lining.reverse(),[c,d,d,c],undefined,plankUV);
        }
      }
      const rim=[A(top),A(top,true),B(top,true),B(top)];
      face('wood',1.16,s>0?rim:rim.reverse(),undefined,0,deckUV);
      moulding('wood',1.13,top,.058,.0635,.018,s,a,b);
      moulding('wood',.65,7,.0255,.028,0,s,a,b);
      moulding('brass',bronze,9,.017,.023,0,s,a,b);
      if(i%3===0 && i>1) {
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
  m.lights.push({x:0,y:1.889,z,color:'#ffae58',intensity:2.3,distance:3.5,dayGain:.08});
}

function canvasPoint(fore,u,v) {
  const b=Math.sin(Math.PI*u),a=Math.sin(Math.PI*v);
  const twist=(fore?.233:-.482)*u*v;
  if(fore) return [
    .055+twist-.418*b*(.41+.59*a)-.029*b*Math.cos(v*16+u*(2+v*4))-.058*a*(1-u),
    6.119-v*3.589-.11*u*v-.104*a*b,
    .881+u*(.069+2.723*v)+.169*v,
  ];
  return [
    -.091+twist-.638*b*(.25+.75*a)-.108*u-.089*u*a-.041*b*Math.cos(v*20-u*(4+v*4))-.052*a*u*u,
    5.698-3.29*v+u*(.684-.637*v)-.145*b*a,
    .396-u*(1.926+1.707*v)-.041*v+.107*a*b+.096*a*u,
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
  const stem=hullPoint(.992,1,11,true);
  beam('pottery',hemp,[0,6.547,mast],stem,.029);
  beam('pottery',hemp,[0,6.532,mast],canvasPoint(false,1,0),.021);
  beam('pottery',hemp,[.02,6.381,mast],canvasPoint(true,0,0),.026);
  beam('pottery',hemp,canvasPoint(true,1,1),stem,.029);
  // The jib sheet belays to the forward thwart. Its load bends the
  // free span but never lifts the cleat or the two turns at the foot.
  const pin=[.757,1.331,1.518];
  box('wood',.61,.757,1.286,1.518,.067,.104,.076,.012);
  box('brass',bronze,...pin,.169,.037,.046);
  beam('pottery',hemp,canvasPoint(true,0,1),jibSheetBend,.027);
  beam('pottery',hemp,jibSheetBend,pin,.027);
  beam('pottery',hemp,[.7,1.308,1.518],[.812,1.354,1.518],.023);
  beam('pottery',hemp,[-.697,2.392,-3.515],hullPoint(-.977,-1,11,true),.024);
  // Lash the two outer corners to the gaff and boom, with a short
  // outhaul down to the end of the boom. All topsides swing together.
  const clew=canvasPoint(false,1,1);
  beam('pottery',hemp,clew,[-.63,2.378,-3.242],.038);
  beam('pottery',hemp,clew,[-.697,2.39,-3.511],.031);
  beam('pottery',hemp,canvasPoint(false,1,0),[-.199,6.412,-1.618],.035);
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
// The sheet lets the boom and gaff pivot around the same mast. The jib's
// clew moves on a shorter sheet, dying out towards the bow stay. Cache the
// rest pose so the rail, deadeyes and foredeck light never drift.
function runningRigging(T,hull) {
  const batches=[];
  for(const mesh of hull.children) {
    if(mesh.name!=='boat-wood'&&mesh.name!=='boat-pottery')continue;
    const {position:p,normal:n}=mesh.geometry.attributes;
    const points=[];
    for(let i=0;i<p.count;i++) {
      const z=p.getZ(i)-mast;
      const w=T.MathUtils.smoothstep(p.getY(i),2.077,2.271)*(1-T.MathUtils.smoothstep(z,.77,3.24));
      const sheet=mesh.name==='boat-pottery'&&Math.abs(p.getY(i)-jibSheetBend[1])<.02&&
        Math.abs(p.getX(i)-jibSheetBend[0])<.02&&Math.abs(p.getZ(i)-jibSheetBend[2])<.02;
      if(w>0||sheet)points.push({i,x:p.getX(i),z,w:sheet?.48:w,nx:n.getX(i),nz:n.getZ(i)});
    }
    if(points.length)batches.push({p,n,points});
  }
  return (c,s)=>{
    for(const {p,n,points} of batches) {
      for(const {i,x,z,w,nx,nz} of points){
        const a=1+(c-1)*w,b=s*w;
        p.setX(i,x*a+z*b); p.setZ(i,mast+z*a-x*b);
        n.setX(i,nx*a+nz*b); n.setZ(i,nz*a-nx*b);
      }
      p.needsUpdate=n.needsUpdate=true;
    }
  };
}

function sails(T,h,surface,hull) {
  const swing=runningRigging(T,hull),sheet=[];
  const xyz=[],uv=[],colors=[],index=[],weight=[],phase=[],seams=[];
  const edge=new T.Color(h.tint).toArray();
  const steps=34,rows=43;
  // Share one vertex across neighbouring panels. The dyed border has a
  // second colour at the same knot, but moves with the rest of the cloth.
  const panel=[],border=[],jointOf=[];
  const leech=[],belly=[],gores=[];
  for(const fore of [false,true]) {
    for(let i=0;i<steps;i++) for(let j=0;j<rows;j++) {
      const corners=[];
      const trim=fore?j===rows-2:i===steps-2||j===rows-2;
      const stripe=trim?edge:fore?[.918,.832,.658]:[1,.892,.721];
      for(const [a,b] of [[0,0],[1,0],[1,1],[0,1]]) {
        const joint=((fore?rows+1:0)+j+b)*(steps+1)+i+a;
        const group=trim?border:panel;
        const k=group[joint]??weight.length;
        corners.push(k);
        if(group[joint]!==undefined)continue;
        group[joint]=k;
        jointOf.push(joint);
        (seams[joint]??=[]).push(k);
        const u=(i+a)/steps,v=(j+b)/rows,p=canvasPoint(fore,u,v);
        const flutter=Math.sin(Math.PI*u)*(.37+.63*Math.sin(Math.PI*v));
        const shade=(.78+.204*flutter+.057*Math.sin(8*u-3*v))*(1-.061*Math.pow(Math.cos(23*u+1.5*v),8));
        xyz.push(...p);
        uv.push(u*3,v*3.5);
        colors.push(...stripe.map(x=>x*shade));
        weight.push(flutter*(fore?.214:.271));
        // Knots move with their own spar and have no free flutter.
        sheet.push(fore?1-T.MathUtils.smoothstep(p[2]-mast,.77,3.24):1);
        leech.push(Math.sin(Math.PI*v)**.85*(fore?1-u:u)**2.3*(fore?.63:1));
        // Signed camber relative to the straight line between the spars.
        // A released panel transfers this length to shorter folds.
        belly.push((fore?.418:.638)*Math.sin(Math.PI*u)*Math.sin(Math.PI*v));
        gores.push((fore?.82:1)*Math.sin(Math.PI*v)**.84*(.39+.61*Math.sin(Math.PI*u)));
        phase.push(3*u+4*v+.34*Math.sin(7*v-u)+(fore?1.75:0));
      }
      const [a,b,c,d]=corners;
      index.push(a,b,c,a,c,d);
    }
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setIndex(index);
  // Preserve the fabric shading across the contrasting trim. Each panel
  // contributes one unit normal at each of its four corners. Both triangles
  // contribute on the diagonal. Round face sums at buffer precision.
  const normals=new T.Float32BufferAttribute(new Float32Array(xyz.length),3);
  g.setAttribute('normal',normals);
  const sums=new Float64Array(seams.length*3);
  const ab=new T.Vector3(),cb=new T.Vector3(),diagonal=new T.Vector3();
  const fr=Math.fround;
  function triangle(a,b,c){
    const p=g.attributes.position.array;
    a*=3;b*=3;c*=3;
    ab.set(p[a]-p[b],p[a+1]-p[b+1],p[a+2]-p[b+2]);
    return cb.set(p[c]-p[b],p[c+1]-p[b+1],p[c+2]-p[b+2]).cross(ab);
  }
  function add(k,n){
    const i=jointOf[k]*3;
    const x=fr(n.x),y=fr(n.y),z=fr(n.z);
    const scale=1/(Math.sqrt(x*x+y*y+z*z)||1);
    sums[i]+=fr(x*scale);sums[i+1]+=fr(y*scale);sums[i+2]+=fr(z*scale);
  }
  const smooth=()=>{
    sums.fill(0);
    for(let i=0;i<index.length;i+=6){
      const a=index[i],b=index[i+1],c=index[i+2],d=index[i+5];
      const first=triangle(a,b,c);
      diagonal.set(fr(first.x),fr(first.y),fr(first.z));
      add(b,first);
      const second=triangle(a,c,d);
      diagonal.add(second);
      add(a,diagonal);add(c,diagonal);add(d,second);
    }
    for(let j=0;j<seams.length;j++){
      const i=j*3,x=sums[i],y=sums[i+1],z=sums[i+2];
      const r=1/Math.hypot(x,y,z);
      for(const k of seams[j])normals.setXYZ(k,x*r,y*r,z*r);
    }
    normals.needsUpdate=true;
  };
  smooth();
  const cloth=surface('wall',{color:'#fff4e1',vertexColors:true,roughness:1}).clone();
  const map=bindWeave(T,cloth);
  cloth.normalMap=null;
  cloth.roughnessMap=null;
  cloth.emissiveMap=map;
  cloth.emissive.setRGB(.073,.054,.031);
  cloth.bumpMap=map;
  cloth.bumpScale=.0016;
  cloth.side=T.DoubleSide;
  cloth.forceSinglePass=true;
  const mesh=new T.Mesh(g,cloth);
  mesh.name='boat-linen';
  mesh.castShadow=mesh.receiveShadow=true;
  // Rotation about the mast preserves radius. Bound the full range of
  // camber, slack and free-edge motion before frustum or ray tests,
  // independent of the last pose that happened to reach a render pass.
  const centre=new T.Vector3(0,4.4,mast);
  let reach=0;
  for(const same of seams){
    const i=same[0],u=uv[2*i]/3,v=uv[2*i+1]/3.5;
    const foot=Math.sin(Math.PI*u)*v**5*(jointOf[i]>=(rows+1)*(steps+1)?.158:.067);
    const fold=gores[i]*.155,edge=leech[i]*.36,ripple=weight[i]*.36;
    const tension=belly[i]*.60+weight[i]*.25+foot*.5+fold*.27;
    reach=Math.max(reach,Math.hypot(Math.abs(xyz[3*i])+tension+ripple+edge+fold,
      Math.abs(xyz[3*i+1]-centre.y)+foot*1.67+.64*ripple+.24*edge+.127*tension+.027*leech[i],
      Math.abs(xyz[3*i+2]-mast)+.156*leech[i]+.381*edge+.228*tension));
  }
  g.boundingSphere=new T.Sphere(centre,reach+.002);
  // The rigging is part of other meshes, so always swing the spars.
  // A sail has no history: the first draw (including a shadow or mirror)
  // or pick can evaluate the latest absolute time without replaying ticks.
  let requested=null,painted=null,c=1,s=0;
  function wind(t,defer) {
    requested=t;
    const yaw=.192*(sailLoad(t-.28)-.44)+.019*Math.cos(.61*t);
    c=Math.cos(yaw);s=Math.sin(yaw);
    swing(c,s);
    if(!defer)resolveCloth();
  }
  mesh.onBeforeRender=resolveCloth;
  const pick=mesh.raycast;
  mesh.raycast=function(ray,hits){
    resolveCloth();
    return pick.call(this,ray,hits);
  };
  function resolveCloth(){
    if(requested===painted)return;
    const t=requested,drive=sailLoad,pressure=drive(t);
    const p=g.attributes.position,albedo=g.attributes.color;
    for(const same of seams) {
      const i=same[0];
      // A light headsail fills first. The heavier main filters the high
      // frequencies of the same gust and loses tension in the wake.
      const jib=jointOf[i]>=(rows+1)*(steps+1);
      const clock=jib?t:t-.36,fold=phase[i],u=uv[i*2]/3,v=uv[i*2+1]/3.5;
      const curl=jib?7.53*t+v*12.31-u*4.53:4.37*t-v*7.71-u*9.35;
      const gust=.74*Math.sin(1.37*clock+fold*.54)+.26*Math.sin((jib?3.92:2.37)*t+fold*1.83);
      const filling=drive(clock-(jib?1-u:u)*.28-.12*v);
      const slack=1-T.MathUtils.smoothstep(filling,-.06,.78);
      const twist=.14+.86*Math.max(0,Math.sin(1.81*clock-.376+1.117*v))**2;
      const ripple=(jib?.31:.22)*Math.sin(curl)*(.23+.92*slack);
      // Small short waves depart from the luff, curving towards the foot
      // as the free edge snaps open and the load returns to the spar.
      const travel=(jib?1-u:u)*21.61+v*3.74+2.35*Math.sin(v*3+u)-(jib?10.03:7.21)*t;
      const foldHeight=gores[i]*(slack*.86+.21*twist)*(.093*Math.sin(travel)+.017*Math.sin(travel*1.79+v*4));
      const pulse=.41+.59*Math.cos(t*(jib?1.82:1.11)+fold*.41)**4;
      const edge=leech[i]*(.08*gust+(.064+.154*slack+.061*twist)*pulse*Math.sin(curl+fold*.63));
      // The footprint of a filling sail shrinks in both the chord
      // and vertical directions. A slack leech curls alternately in
      // and out before the belly is loaded. Corners have zero weight.
      const foot=Math.sin(Math.PI*u)*v**5*(jib?.158:.067);
      const sheetLift=foot*(.33+.67*slack+.31*Math.sin(curl+1.2)+.36*twist);
      const tension=belly[i]*(.64*slack-.043)+weight[i]*(.18*gust-.056*pressure)
        +foot*(slack-.5)+foldHeight*.27;
      const pull=leech[i]*Math.sin(curl*.47+v*2.8)*(.059+.097*slack*pulse);
      const x=xyz[3*i]+tension+weight[i]*ripple+edge+foldHeight;
      const z=xyz[3*i+2]+pull+.381*edge+(jib?.164:-.228)*tension-mast;
      const a=1+(c-1)*sheet[i],b=s*sheet[i];
      const gather=1-(.073+leech[i]*.17)*Math.max(0,-Math.sin(curl))**3*slack
        -.16*Math.max(0,-foldHeight*9);
      for(const k of same){
        p.setX(k,x*a+z*b);
        p.setY(k,xyz[3*i+1]+sheetLift+weight[i]*ripple*.64-.24*edge+.127*tension-.17*pull);
        p.setZ(k,mast+z*a-x*b);
        albedo.setXYZ(k,colors[3*k]*gather,colors[3*k+1]*gather,colors[3*k+2]*gather);
      }
    }
    p.needsUpdate=true;
    albedo.needsUpdate=true;
    smooth();
    painted=t;
  }
  return {mesh,wind};
}

// Lapping bands meet the chine and thin out across the first half metre of
// water. They stay level with the tide independently of the vessel's heel.
function wash(T) {
  const xyz=[],rgba=[],uv=[],index=[],nodes=[];
  const samples=96;
  for(const s of BOTH) for(let row=0;row<4;row++) {
    const first=xyz.length/3;
    for(let j=0;j<=samples;j++) {
      const t=2*j/samples-1;
      const taper=Math.max(.024,1-Math.abs(t)**4);
      const width=breadth(t),spread=Math.sqrt(taper);
      nodes.push({s,row,q:1.7*row+8*t+2.37*s,t,width,spread,
        lift:.115*Math.abs(t)**3.45,fade:Math.pow(taper,.25)});
      for(let k=0;k<3;k++) {
        const radius=row===0?[-.16,.039,.27][k]:[-.052,.036,.083][k]+(row-1)*.096;
        const x=s*(width*.807+radius*spread),z=t*3.762;
        xyz.push(x,.011,z);
        uv.push(x,z);
        rgba.push(...(row===0?[.002,.009,.008]:row===2?[.051,.173,.147]:[.434,.56,.528]),0);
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
  // The four ribbons intersect the same two sets of hull stations.
  // Sample once per station and share the result across the ribbons.
  const waves=new Float32Array((samples+1)*2);
  function lap(t,heave,heel,pitch,sample) {
    if(sample)for(let j=0;j<waves.length;j++){
      const i=(j<samples+1?j:j+3*(samples+1))*9;
      waves[j]=sample(xyz[i+3],xyz[i+5],0);
    }
    const {position,color}=g.attributes;
    // Three vertices cross the same ripple. Only the crest has opacity.
    for(let j=0;j<nodes.length;j++) {
      const i=j*3;
      const {s,row,q,t:u,spread,width,lift,fade}=nodes[j];
      const swell=Math.sin(1.62*t+q*2.27)+.51*Math.sin(2.82*t+5.41*q);
      const foam=Math.sin(q*13.07-t*2.04)+.55*Math.cos(q*22.34+t*1.41);
      const at=(j>=4*(samples+1)?samples+1:0)+j%(samples+1);
      const height=sample?waves[at]:0;
      let depth;
      for(let k=0;k<3;k++){
        const x=xyz[(i+k)*3];
        const immersion=height-heave-heel*x+pitch*u*3.762-lift;
        if(k===1)depth=immersion;
        const line=width*(immersion<0?.47:.406)*immersion;
        const offset=(.013+row*.018)*swell+(.009+row*.016)*foam+line;
        position.setX(i+k,x+s*offset*spread);
        position.setY(i+k,height+.013+(k===1?.012:0)+.009*swell+.006*foam);
      }
      const crest=Math.max(0,.28+.21*swell+.363*foam);
      const breaking=Math.max(0,depth*4.1+.18*swell);
      const froth=crest*(.31-.064*row+breaking*.51);
      const gap=Math.max(0,.47+.86*Math.sin(q*3.51+t*2.45)+.42*Math.cos(2.29*q-t*.791));
      const contact=.087+.47*T.MathUtils.smoothstep(depth,.022,.22);
      const bright=row===0?.142-.041*foam:froth*gap*(.52+.28*swell)*contact;
      color.setW(i+1,Math.min(.818,bright)*fade);
    }
    position.needsUpdate=true;
    color.needsUpdate=true;
  }
  return {mesh,lap};
}

// A wet line runs through the bow fairlead to a submerged mooring.
// The last point stays at the same bed coordinate. The eye travels
// with hull rotation and heave, taking up slack before the hull heels.
function ridingLine(T,surface) {
  const g=new T.BufferGeometry(),loops=19,sides=7,uv=[],index=[],color=[];
  for(let j=0;j<=loops;j++)for(let i=0;i<=sides;i++){
    const k=color.length/3;
    uv.push(.143*j,.32*i/sides);
    const thread=.95+.21*Math.sin(3.87*i+2.14*j);
    color.push(.54*thread,.38*thread,.23*thread);
    if(i&&j)index.push(k-sides-2,k-1,k,k-sides-2,k,k-sides-1);
  }
  const p=new T.BufferAttribute(new Float32Array(color.length),3);
  p.setUsage(T.DynamicDrawUsage);
  g.setAttribute('position',p);
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new T.Float32BufferAttribute(color,3));
  g.setIndex(index);
  const rope=new T.Mesh(g,surface('wood',{vertexColors:true,side:T.DoubleSide}));
  rope.name='boat-painter';
  rope.castShadow=rope.receiveShadow=true;
  const eye=new T.Vector3(),line=new T.Vector3(),u=new T.Vector3(),v=new T.Vector3();
  function follow(hull){
    hull.updateMatrix();
    eye.set(.092,2.22,4.592).applyMatrix4(hull.matrix);
    const depth=.024;
    line.set(1.708,depth,4.873).sub(eye);
    const sag=T.MathUtils.clamp(.085*(3.77-line.length()),.032,.241);
    u.set(line.z,0,-line.x).normalize();
    let k=0;
    for(let j=0;j<=loops;j++){
      const r=j/loops;
      v.copy(line);v.y-=4*sag*(1-2*r);
      v.cross(u).normalize();
      for(let i=0;i<=sides;i++){
        const theta=i*TAU/sides;
        const a=.024*Math.cos(theta),b=.024*Math.sin(theta);
        p.setXYZ(k++,eye.x+r*line.x+a*u.x+b*v.x,
          eye.y+r*line.y-4*sag*r*(1-r)+b*v.y,eye.z+r*line.z+a*u.z+b*v.z);
      }
    }
    p.needsUpdate=true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
  return {rope,follow};
}

// A film of water retains a reflection as a plank lifts clear of a
// wave. Its height is measured in boat space against the instantaneous
// water plane. The weathering above the draft stays fixed to the wood.
function wettedPlanks(T,hull){
  const mesh=hull.getObjectByName('boat-wood'),old=mesh?.material;
  if(!old?.map || !T.TSL?.materialRoughness || !T.MeshStandardNodeMaterial)return;
  const {positionLocal,uniform,smoothstep,sin,mix,materialColor,materialRoughness}=T.TSL;
  const plane=uniform(new T.Vector4(0,1,0,-draft));
  const m=new T.MeshStandardNodeMaterial({map:old.map,roughness:old.roughness,
    roughnessMap:old.roughnessMap,normalMap:old.normalMap,vertexColors:true});
  m.normalScale.copy(old.normalScale);
  const p=positionLocal,w=p.z.add(p.x.mul(.81));
  const resin=materialColor.r.mul(.181).add(sin(w.mul(16.73)).mul(.018))
    .add(sin(w.mul(37.11).add(sin(w.mul(6.78)).mul(4.3))).mul(.013));
  const clear=p.dot(plane.xyz).add(plane.w).sub(resin);
  const film=smoothstep(.041,.198,clear).oneMinus();
  const wick=smoothstep(.57,.84,p.y.sub(resin).add(sin(w.mul(4.83)).mul(.054))).oneMinus();
  m.roughnessNode=materialRoughness.mul(wick.mul(-.28).add(1))
    .mul(mix(1,.166,film)).add(film.mul(.081));
  m.colorNode=materialColor.rgb.mul(film.mul(-.16).add(1));
  m.userData.managed=true;
  mesh.material=m;
  old.dispose();
  return height=>{
    const e=hull.matrix.elements;
    plane.value.set(e[1],e[5],e[9],e[13]-height);
  };
}

const sailLoad=t=>.44+.45*Math.sin(1.43*t-.57*Math.cos(2.31*t))+.19*Math.sin(3.46*t+.35);

export function buildBoat(T,h,surface) {
  const m=workshopMesh(T,h,surface);
  plankHull(m);
  deckGear(m);
  rig(m);
  const root=new T.Group(),hull=m.finish(),cloth=sails(T,h,surface,hull),water=wash(T);
  hull.name='cutter-waterline';
  root.name=h.kind;
  const wick=hull.getObjectByName('boat-lit');
  if(wick)wick.material.userData.dayGain=.13;
  hull.add(cloth.mesh);
  const line=ridingLine(T,surface),wet=wettedPlanks(T,hull);
  root.add(hull,water.mesh,line.rope);
  root.userData.lights=m.lights;
  // The navigation light is a fitting on the cutter. Store the authored
  // socket once so a tide update never reapplies yesterday's transform.
  const [lamp]=m.lights, mount=new T.Vector3(lamp.x,lamp.y,lamp.z);
  const current=new T.Vector3();
  lamp.moving=true;
  const phase=m.rand(0,TAU);
  let level=draft,heave=0,heel=0,seconds=0;
  // A surface sampler is valid for one simulation step only. When an
  // author previews the boat out of water it has no ocean dependency.
  let field=null;
  root.userData.react=(_id,_signals,_t,surfaceAt)=>{field=surfaceAt};
  let sx,sz,xx,xz,zx,zz,vertical;
  function sample(x,z,lag) {
    return field(sx+xx*x+zx*z,sz+xz*x+zz*z,lag)/vertical;
  }
  function place(motion=true) {
    hull.position.y=level-draft+heave;
    line.follow(hull);
    current.copy(mount).applyMatrix4(hull.matrix);
    lamp.x=current.x;lamp.y=current.y;lamp.z=current.z;
    wet?.(level);
    // Tide changes translate the wash, while only the hull motion
    // changes its profile. The rope and the wet line use both.
    water.mesh.position.y=level;
    if(motion)water.lap(seconds,heave,heel,hull.rotation.x,field?sample:null);
  }
  root.userData.waterline=y=>{
    if(!Number.isFinite(y)||level===y)return;
    level=y;
    place(false);
  };
  root.userData.havenTick=(t,deferCloth=false)=>{
    // Pose is an absolute-time evaluation, so an invisible parent can
    // skip the entire sampling pass without a backlog on re-entry.
    for(let o=root;o;o=o.parent)if(!o.visible){
      field=null;
      return;
    }
    seconds=t+phase;
    // Pressure moves the sheet, then loads the mast and rolls the hull.
    // A second, delayed term carries momentum through the lull.
    const load=sailLoad(seconds-.54)-.32;
    const returnLoad=sailLoad(seconds-1.16)-.44;
    heel=.124*Math.tanh(.47*Math.sin(seconds*1.71)+1.1*load+.435*returnLoad+.141*Math.cos(seconds*2.7));
    heave=.106*Math.sin(seconds*1.57)+.045*Math.sin(seconds*2.04)+.026*Math.sin(seconds*3.58);
    hull.rotation.z=heel;
    hull.rotation.x=.031*Math.sin(seconds*1.24)+.009*Math.cos(seconds*1.97);
    // The boat yaws around the riding point, drifting across the wind
    // a little before the line takes up. Keep the wash on the same skin.
    const yaw=.053*Math.sin(seconds*.81)+.063*load;
    hull.position.x=.127*Math.tanh(.34*Math.sin(.91*seconds)-13.3*Math.sin(yaw));
    hull.position.z=.174*Math.sin(.78*seconds+.71)+.042*Math.sin(seconds*1.77);
    hull.rotation.y=yaw;
    if(field){
      // Transform the footprint through the author's scale, yaw and
      // mooring drift. Heave uses a weighted waterplane integral; opposing
      // samples produce pitch and roll. Sail pressure can still heel it.
      root.updateWorldMatrix(true,false);
      const e=root.matrixWorld.elements,c=Math.cos(yaw),s=Math.sin(yaw);
      sx=e[12]+e[0]*hull.position.x+e[8]*hull.position.z;
      sz=e[14]+e[2]*hull.position.x+e[10]*hull.position.z;
      xx=e[0]*c-e[8]*s; xz=e[2]*c-e[10]*s;
      zx=e[8]*c+e[0]*s; zz=e[10]*c+e[2]*s;
      vertical=Math.max(.1,Math.abs(e[5]));
      const starboard=sample(.91,0,.205),port=sample(-.91,0,.205);
      const forward=sample(0,2.17,.158),aft=sample(0,-2.17,.158);
      heave=.28*sample(0,0,.23)+.2*(starboard+port)+.16*(forward+aft);
      heel=.61*heel+.39*(starboard-port);
      hull.rotation.z=heel;
      hull.rotation.x=(aft-forward)/4.34+.008*load;
    }
    water.mesh.position.x=hull.position.x;
    water.mesh.position.z=hull.position.z;
    water.mesh.rotation.y=hull.rotation.y;
    cloth.wind(seconds,deferCloth);
    place();
    field=null;
  };
  place();
  return root;
}
