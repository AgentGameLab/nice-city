// Draw once in paper coordinates. A resource belongs to its plot but the
// immutable ink samples are shared. No installed fonts or image downloads.
const W=1536,H=1392,fold=1100,TAU=2*Math.PI;
let samples;
function engrave() {
  let seed=741;
  const rand=()=>((seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296);
  const data=new Uint8Array(W*H*4);
  const umber=[70,43,33],red=[124,38,25],blue=[27,48,54],rust=[137,73,36];
  for(let y=0;y<H;y++) {
    const grain=3*rand();
    for(let x=0;x<W;x++) {
      const edge=Math.min(x,W-x,y,Math.abs(fold-y),H-y);
      const wear=grain+24*(rand()-.5)-Math.max(0,48-edge)*.87;
      const i=(x+y*W)*4;
      data[i]=217+wear; data[i+1]=193+wear; data[i+2]=144+wear; data[i+3]=255;
    }
  }
  function stain(x,y,r,dye,flow) {
    const lo=Math.max(0,Math.floor(x-r)),hi=Math.min(W-1,x+r);
    for(let v=Math.max(0,Math.floor(y-r));v<=Math.min(H-1,y+r);v++) for(let u=lo;u<=hi;u++) {
      const k=1-((x-u)**2+(y-v)**2)/(r*r);
      if(k<=0) continue;
      const opacity=k*flow;
      const i=(u+W*v)*4;
      for(let c=0;c<3;c++) data[i+c]+=opacity*(dye[c]-data[i+c]);
    }
  }
  function line(x,y,u,v,r,dye=umber,flow=.62) {
    const count=Math.ceil(Math.hypot(x-u,y-v)*1.21)+1;
    for(let i=0;i<=count;i++) {
      const t=i/count;
      stain(x+(u-x)*t,y+(v-y)*t,r*(.86+rand()*.25),dye,flow);
    }
  }
  for(let j=0;j<2680;j++) {
    const r=j<120?37+rand()*143:1+rand()**6*21;
    stain(rand()*W,rand()*H,r,rust,j<120?.096:.04+rand()*.34);
  }
  // Old folds and traces of a wet foot ring.
  for(const x of [374,769,1147]) {
    line(x,2,x+3,1090,6,rust,.046);
    line(x+3,2,x+7,1090,3,[246,226,169],.093);
  }
  for(let i=0;i<360;i++) {
    const a=TAU*i/360;
    if(Math.cos(4*a)>.67)continue;
    stain(1172+95*Math.cos(a),920+94*Math.sin(a),3+rand()*6,rust,.107);
  }
  // Compass, rhumb lines, sector ticks and double rules.
  for(const k of [32,37,55]) {
    for(const v of [k,fold-k]) line(k,v,W-k,v,1.7);
    for(const u of [k,W-k]) line(u,k,u,fold-k,1.7);
  }
  for(let k=56;k<W-54;k+=12) for(const z of [44,fold-44]) line(k,z-6,k,z+6,1.67,blue);
  const x0=489,y0=427;
  for(let i=0;i<32;i++) {
    const a=TAU*i/32,c=Math.cos(a),s=Math.sin(a);
    const n=Math.min(Math.abs(((c<0?56:W-56)-x0)/(c||1)),s===0?W:Math.abs(((s<0?56:fold-56)-y0)/s));
    line(x0,y0,x0+n*c,y0+n*s,1.38,i%4?blue:red,.173);
    const len=i%4===0?184:i%2===0?116:61;
    const x=x0+len*c,y=y0+len*s;
    for(let j=-14;j<15;j++) line(x0+21*c-j*s,y0+21*s+j*c,x,y,1.32,j<0?red:umber,.69);
  }
  for(const r of [28,31,94,98,148,155,162]) {
    for(let i=0;i<600;i++) {
      const a=i*TAU/600,c=Math.cos(a),s=Math.sin(a);
      stain(x0+c*r,y0+s*r,1.66,umber,.75);
      if(i%6===0 && r===148) line(x0+c*r,y0+s*r,x0+c*161,y0+s*161,i%30===0?2.5:1.17,blue);
    }
  }
  // Narrow cursive with broken ink, tide measurements and a running baseline.
  function cursive(x,y,w,h) {
    const start=x;
    while(x<start+w-7) {
      const u=x+2+rand()*h*.42,b=y+2*Math.sin((x-start)*.09);
      const lift=rand()<.23?h:h*(.2+.27*rand());
      const dye=rand()<.23?umber:blue;
      line(x,b,u+lift*.27,b-lift,1.54,dye);
      line(u+lift*.27,b-lift,u-.54,b+rand()*2,2.06,dye);
      if(rand()<.16)line(x-1,b-4,u+2,b-4,1.3,dye);
      x=u+(rand()<.2?h*.74:0);
    }
  }
  // Nested soundings follow eroded fingers of land. Inland hatching and
  // notes use a second scale rather than repeating the line of the coast.
  function shore(x,y,r,stretch) {
    const tilt=.7*Math.cos(x*.7)+.54*Math.sin(y*.5),cos=Math.cos(tilt),sin=Math.sin(tilt);
    const lobes=2+(x+3*y)%5, delta=stretch*(.783+.188*Math.sin(x+3*y));
    const point=(i,offset)=>{
      const a=i*TAU/400;
      const d=r*(1+.12*Math.cos((lobes+3)*a+x)+.19*Math.sin(lobes*a+y)+.101*Math.sin((13-lobes)*a+x)
        +.070*Math.cos(22*a+y)+.041*Math.sin(63*a+x)) +offset;
      const fjord=.32*(.5+.5*Math.cos(a*lobes+x+1))**23;
      const dx=delta*d*(Math.cos(a)*(1-fjord)+.24*Math.sin(a*2+y));
      const dy=d*Math.sin(a)*(1-fjord);
      return [x+dx*cos-dy*sin,y+dy*cos+dx*sin];
    };
    for(let i=0;i<400;i++) {
      if(i%4===0)line(x,y,...point(i,0),4,[131,123,87],.061);
      for(const d of [0,5,12,23,37]) {
        if(d>10&&rand()<.4)continue;
        line(...point(i,d),...point(i+1,d),d?1.34:2.46,d?blue:umber,d?.33:.94);
      }
      if(i%6===0)line(...point(i,0),...point(i,-rand()*.21*r),1.4,umber,.53);
    }
    if(r>51)cursive(x-r*.32,y,r*.67,13);
  }
  for(const island of [[930,279,166,.81],[1233,394,172,.75],[690,749,131,.68],[237,826,157,.65],
    [831,517,68,.81],[1240,705,47,.91],[1066,587,58,.61],[342,939,34,.67],[366,727,43,.79],
    [197,272,141,.63],[992,885,76,.71],[745,184,45,.87],[1122,213,53,.74]]) shore(...island);
  for(let i=0;i<128;i++) {
    const u=i/128;
    stain(484+771*u,989-374*u-115*Math.sin(4.93*u),i%5?2.43:5.79,red,.85);
  }
  for(const [x,y,n] of [[349,842,5],[419,115,3],[1015,686,4],[1284,833,8],[739,977,3],[538,652,4]]) {
    for(let j=0;j<n;j++) cursive(x,y+j*22,65+rand()*107,15);
  }
  for(let i=0;i<9;i++) {
    cursive(52,1159+i*23,339+rand()*145,18);
    cursive(593,1159+i*23,184+rand()*127,18);
    line(39,1163+i*23,872,1163+i*23,1.08,blue,.34);
  }
  line(559,1129,559,1363,1.57,red);
  return data;
}

export function layChart(T,root,x0,z0,yaw) {
  const points=[],uv=[],tint=[],indices=[];
  function sheet(x,z,w,d,a,u1,v0,v1,cols,rows,note) {
    const c=Math.cos(a),s=Math.sin(a);
    for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++) {
      const u=i/cols,v=j/rows,k=points.length/3;
      const dx=(u-.5)*w,dz=(v-.5)*d;
      const wave=.00081*Math.sin(u*28+v*2.9)+.00076*Math.sin(v*24+u*6);
      const curl=note?.011*(v*(1-u))**3:.0019*Math.cos(u*Math.PI*8)**10;
      points.push(-2.21+z+dz*c-dx*s,1.0026+wave+curl,-x-dx*c-dz*s);
      uv.push(u*u1/W,(v0+v*(v1-v0))/H);
      // The pin, lid hinge and worn rim sit on the sheet. Occlusion
      // follows their dimensions rather than a spot in the middle.
      const gap=Math.max(0,Math.hypot(dx-.115,dz-.16)-.104);
      const shadow=.49*Math.exp(-gap*41)+.22*Math.exp(-gap*12);
      const shade=note?.93:1-shadow-.34*Math.exp(-Math.min(u,1-u)*38);
      tint.push(shade,shade,shade);
      if(i>0&&j>0)indices.push(k-cols-2,k-1,k,k-cols-2,k,k-cols-1);
    }
  }
  sheet(x0,z0,1.018,.73,yaw,W,0,fold,42,23,false);
  sheet(.559,.197,.279,.196,-.226,917,fold,H,13,12,true);
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(points,3));
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new T.Float32BufferAttribute(tint,3));
  g.setIndex(indices);
  g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere();
  const map=new T.DataTexture(samples??=engrave(),W,H);
  map.colorSpace=T.SRGBColorSpace;
  map.generateMipmaps=true;map.magFilter=T.LinearFilter;
  map.minFilter=T.LinearMipmapLinearFilter;map.anisotropy=8;map.needsUpdate=true;
  const mat=new T.MeshStandardMaterial({vertexColors:true,map,roughness:.9,bumpMap:map,bumpScale:.00023});
  mat.addEventListener('dispose',()=>map.dispose());
  const mesh=new T.Mesh(g,mat);
  mesh.name='lodge-manuscripts';mesh.receiveShadow=true;
  root.add(mesh);
}
