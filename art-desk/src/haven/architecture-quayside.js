import { BOTH, TAU } from './architecture-mesh.js';
import { awning, herbBox, shutters, rainwater } from './architecture-street.js';

// Build an upper floor around the actual openings. The window fittings
// stay in the elevations' local frame. Each recess closes on all five
// sides, so it reads correctly from the street, another house or above.
export function upperWall(m,half,belt,eave,shade,openings,slot='wall') {
  const [_,width,sill,height]=openings[0];
  const a=belt+sill,b=a+height;
  const panel=(l,r,lo,hi)=>{
    if(r-l<.0001||hi-lo<.0001)return;
    // A single coat across the whole facade. Let the eaves darken just
    // the strip above the heads, without restarting AO at every opening.
    const shadeAt=(x,y)=>(y===eave?.568:y===belt?.697:y===a?.831:.871)+.048*x/half;
    const corners=[[l,lo,0],[r,lo,0],[r,hi,0],[l,hi,0]];
    m.face(slot,shade,corners,corners.map(([x,y])=>shadeAt(x,y)));
  };
  panel(-half,half,belt,a);
  panel(-half,half,b,eave);
  let left=-half;
  for(const [x] of openings){
    panel(left,x-width/2,a,b);
    left=x+width/2;
  }
  panel(left,half,a,b);
}

function chamber(m,x,y,z,w,h,heat,pick,source,level,cold,depth) {
  const near=z+.043,far=z-depth;
  const l=x-w/2,r=x+w/2,b=y+h;
  const spot=x+(source-.5)*w, high=y+(.31+pick(9)*.27)*h;
  const pos=far+Math.min(.21+depth*.26,depth*.59);
  // Irradiance on the sides, rear and horizontal boards from an interior
  // source. Adjacent panes see the same room from different directions.
  const patch=(q,k)=>{
    const exposure=([a,b,c])=>{
      const range=(a-spot)**2+(b-high)**2+(c-pos)**2;
      const corner=Math.max(0,1-.76*Math.abs(a-x)/w-.33*Math.abs(b-y-h*.5)/h);
      return k*level*(.045+.119/(.051+range))*(.52+.45*(b-y)/h)*corner;
    };
    m.face('window',heat,q,q.map(exposure));
  };
  const nx=4,ny=4;
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    const p=(a,b)=>[l+w*(i+a)/nx,y+h*(j+b)/ny,far];
    patch([p(0,0),p(1,0),p(1,1),p(0,1)],1.56);
  }
  patch([[l,y,near],[l,y,far],[l,b,far],[l,b,near]],.73);
  patch([[r,y,far],[r,y,near],[r,b,near],[r,b,far]],.64);
  patch([[l,y,near],[r,y,near],[r,y,far],[l,y,far]],.43);
  patch([[l,b,far],[r,b,far],[r,b,near],[l,b,near]],.81);
  const shelf=y+h*(.081+.103*pick(5));
  m.box('wood',.61,x,shelf-.028,pos,w,.056,.31);
  if(!cold){
    const base=shelf+.013,stem=high-base;
    m.turn('brass','#776140',spot,base,pos,
      [[-.013,.073],[.029,.061],[.091,.027],[stem-.047,.031]],9);
    m.turn('window',heat.map(c=>c*level*3.32),spot,high,pos,
      [[-.055,.041,.41],[-.008,.068,1.57],[.094,.054],[.156,.042,.49]],12);
    m.turn('brass','#695542',spot,high,pos,[[.151,.081],[.212,.036]],10);
  }
  const sign=source>.5?-1:1;
  const jars=pick(14)>.43&&m.kind==='house';
  for(let j=0;j<(jars?2:3);j++){
    const tall=h*(.096+.197*pick(33+j)),thick=.036+.046*pick(53+j);
    const a=x+sign*(w*.381-j*(jars?.169:.091)),front=pos+.031*pick(29+j);
    if(jars){
      const radius=.058+.022*pick(53+j);
      m.turn('glaze',j?'#6c5549':'#344740',a,shelf+.028,front,
        [[0,radius*.74],[tall*.27,radius],[tall*.49,radius],[tall*.79,radius*.47],[tall,radius*.46]],9,0,false);
    }else m.box('pottery',['#5d3927','#413535','#40453a'][j],a,shelf+.028+tall*.5,front,thick,tall,.163);
  }
}

// The reveal, side curtains, panes and furnishings occupy separate planes.
// A single light source behind each window falls off across the whole opening,
// instead of restarting a gradient on each pane or every new wall.
export function roomWindows(sash) {
  return (m,x,y,z,w,h,detail,open=false)=>{
    if(open) return sash(m,x,y,z,w,h,detail,true);
    const [u,v,d]=m.place([x,y,z]);
    const key=u*7.315+v*3.29+d*2.67+(m.seed%473)*.821;
    const pick=k=>.5+.5*Math.sin(key+k*3.191+Math.sin(k*7.358));
    const cold=pick(4)<.358;
    const warmth=pick(13);
    const heat=cold?[.049,.069,.094]:[.943,.288+.223*warmth,.062+.151*warmth*warmth];
    const source=.23+.56*pick(19);
    const level=cold?.37:.246+1.19*pick(7)**1.4;
    const depth=m.chamberDepth;
    const fall=([a,b])=>{
      const dx=(a-x)/w+.5-source,dy=(b-y)/h-.38;
      return level*(.068+1/(1+18*dx*dx+11*dy*dy));
    };
    const face=(slot,shade,points,weights,offset,uvAt)=>{
      if(slot!=='lit') return m.face(slot,shade,points,weights,offset,uvAt);
      if(!depth)m.face('window',heat,points,points.map(fall));
      const tilt=.0017*Math.sin(points[0][0]+points[0][1]*3.71);
      m.face('glass','#8fa9b3',points.map(([a,b],i)=>[a,b,z+.118+tilt*(i%2)]),
        points.map(([,b])=>.32+.48*(b-y)/h));
    };
    const furnish=()=>{
      if(depth)chamber(m,x,y,z,w,h,heat,pick,source,level,cold,depth);
      sash({...m,face},x,y,z,w,h,detail,false);
    };
    if(cold)furnish();
    else m.lamplit(key,furnish);
    // A single occupied room per house may light the outside edge of its
    // sill. This uses the same finite pool of local lights as the street.
    if(!cold && m.kind==='house' && !m.lights.length && y<2) {
      const [a,b,c]=m.place([x+w*(source-.5),y+.37*h,z+.318]);
      m.lights.push({x:a,y:b,z:c,color:'#efb372',intensity:level*1.54,distance:2.83,dayGain:.035});
    }
    for(const side of BOTH) {
      const edge=x+side*w*.498;
      const span=w*(depth?.046+.323*pick(side*3):.126+.374*pick(side*3));
      const hem=[.96,.694,.574,.839,1];
      const drape=(j,i)=>{
        const ripple=.5+.5*Math.cos(i*2.677+j*.136);
        return [edge-side*span*hem[j]*i/10,y+.019+(h-.019)*(j/4),
          z+.047+.029*ripple+.013*Math.sin(i*.87+j*.673)];
      };
      const dye=pick(6)<.27?'#7d7670':pick(6)<.66?'#bbaa91':'#744032';
      for(let j=0;j<4;j++) for(let i=0;i<10;i++) {
        const q=[drape(j,i),drape(j,i+1),drape(j+1,i+1),drape(j+1,i)];
        if(side>0) q.reverse();
        m.face('pottery',dye,q,q.map(([,b,a])=>.36+12*(a-z-.037)*(.6+.32*Math.sin((b-y)*Math.PI/h))));
      }
      const outside=x+side*(w/2+.014);
      // The far jamb is dark even when the glass catches the sky.
      m.box('wood',.54,outside,y+h/2,z+.084,.054,h,.166,.007,.53);
    }
    if(!depth&&pick(10)>.44) {
      const hand=pick(11)>.5?1:-1;
      m.box('wood',.74,x,y+.009,z+.077,w,.034,.089);
      for(let i=0;i<(pick(16)<.5?1:3);i++) {
        const high=.117+.149*pick(20+i),a=x+hand*(w*.174-.105*i);
        const r=.026+.014*pick(24+i);
        m.turn('glaze',['#453731','#4d645b','#935334'][i],a,y+.026,z+.076,
          [[0,r*.84,.4],[high*.321,r],[high*.68,r],[high*.85,r*.54],[high,r*.61]],10);
      }
    }
  };
}

// A ridge parallel to the quay. Its two ends can be drawn inward independently
// so the four pitches meet over offset rooms. Each course follows the hip.
function tiledRoof(m,w,d,y,rise,left,right,setback) {
  const {face,box,beam,rand}=m;
  const corners=[[-w,y,d],[w,y,d],[w,y,-d],[-w,y,-d]];
  const west=[left,y+rise,setback],east=[right,y+rise,setback];
  const peaks=[west,east,east,west];
  box('wood',.8,0,y-.096,0,2*w,.201,2*d,.02);
  for(let side=0;side<4;side++) {
    const j=(side+1)%4, a=corners[side],b=corners[j],p=peaks[side],q=peaks[j];
    const point=(u,t,lip=0)=>[
      (a[0]*(1-u)+b[0]*u)*(1-t)+(p[0]*(1-u)+q[0]*u)*t,
      y+rise*t+lip,
      (a[2]*(1-u)+b[2]*u)*(1-t)+(p[2]*(1-u)+q[2]*u)*t,
    ];
    const rows=Math.ceil(Math.hypot(rise,side%2?1:d)/.378);
    const columns=Math.ceil((side%2?d:w)*4.53);
    const end=p===q?.984:1;
    // The continuous board beneath the irregular slate lips closes their joints.
    face('wood',.41,p===q?[a,b,p]:[a,b,q,p]);
    for(let v=0;v<rows;v++) {
      const t=v/rows,top=(v+1)/rows*end;
      const n=p===q?Math.max(1,Math.ceil(columns*(1-t))):columns;
      for(let u=0;u<n;u++) {
        const seam=i=>i===0?0:i===n?1:(i+.27*Math.sin(v*2.648)+.092*Math.sin(i*3.57+v))/n;
        const lo=seam(u),hi=seam(u+1),h=rand(.041,.074);
        const c=point(lo,t*end,h),f=point(hi,t*end,h+.014*Math.sin(u*11+v*1.17));
        const damp=Math.max(0,Math.sin(lo*22.1+t+side)*.54+Math.cos(lo*13.7-t*2.11)*.46);
        const tone=rand(.768,1.04),shade=[tone*(1-.32*damp),tone*(1-.142*damp),tone*(1-.25*damp)];
        face('roof',shade,[c,f,point(hi,top,.01),point(lo,top,.01)],[1,.93,.49,.52],v+u*.37);
        face('roof',shade,[f,c,point(lo,t*end,-.003),point(hi,t*end,-.003)],[1,.87,.52,.39],v-u*.41);
      }
    }
    beam('roof',1.12,a,p,.172,.196,.042);
    if(p===q) face('roof',.91,[point(0,end),point(1,end),p]);
  }
  beam('roof',1.19,west,east,.175,.223,.052);
}

function chimney(m,x,y,z,height) {
  const {box,turn}=m;
  m.flue(x,y-height,y,z,.591,.636,[x-.142,y+.311,z]);
  for(const h of [y-.32,y-.083]) box('ashlar',.86,x,h,z,.749,.153,.797,.016);
  for(const side of BOTH) turn('pottery','#985638',x+.142*side,y-.013,z,
    [[0,.132],[.204,.105],[.261,.141],[.324,.141],[.324,.089,.18]],9);
}

function dormer(m,x,y,z,sash) {
  const {box,beam,slab,at}=m;
  at(x,y,z,0,()=>{
    box('wood',.79,0,.552,-.689,1.445,1.133,1.416);
    slab('wood',.83,[[-.736,1.1],[.736,1.1],[0,1.774]],-.669,1.408);
    for(const side of BOTH) {
      const e=side*.893;
      const outline=[[0,1.753],[e,.967],[e,1.129],[0,1.915]];
      slab('roof',.94,side===1?outline:outline.reverse(),-.606,1.903);
      beam('wood',.85,[0,1.781,.314],[e,1.003,.314],.138,.115,.011);
    }
    box('roof',1,0,1.902,-.608,.131,.134,1.969,.026);
    sash(m,0,.135,.033,.957,.878,false);
  });
}

function parcels(m,x,y,z) {
  // Criss-crossed cord wraps each individual bale. The lower folds are
  // compressed and darker where one pack rests on the other.
  let base=y;
  for(let i=0;i<2;i++) {
    const width=.413-i*.104,height=.14-i*.031,depth=.178-i*.033;
    m.at(x+.041*i,base+height/2,z,-.046+i*.133,()=>{
      m.box('pottery',i?'#ac764c':'#ad925c',0,0,0,width,height,depth,.019,.64);
      for(const s of BOTH) m.box('pottery','#65442d',s*width*.294,0,0,.013,height+.005,depth+.005);
      m.box('pottery','#6a4531',0,0,.022,width+.004,height+.006,.011);
    });
    base+=height+.005;
  }
}

function bayTrade(m,w,d,belt,sash,portal) {
  const {box,at,beam,rand,turn}=m;
  const order=rand()>.5?1:-1;
  at(order*-2.012,0,0,0,()=>portal(m,false));
  const x=order*1.142;
  upperWall(m,w,.724,belt,'#dfb383',[-1,0,1].map(i=>[x+1.071*i,.887,.166,1.587]));
  box('wood',.84,x,.395,.245,3.258,.79,.522,.014);
  for(let i=0;i<3;i++) sash({...m,chamberDepth:.666},x+1.071*(i-1),.89,.027,.887,1.587,false);
  box('wood',.98,x,.832,.346,3.562,.117,.694,.016);
  for(const side of BOTH) {
    box('wood',.73,x+side*1.72,1.43,.114,.128,2.86,.215,.017);
    beam('wood',.74,[x+side*1.72,1.866,.139],[x+side*1.72,2.383,.937],.074,.078);
  }
  for(let k=-3;k<=3;k++) {
    const h=rand(.173,.326);
    if(k===-2) parcels(m,x-.833,.89,.502);
    if(k===-1 || k===-2) continue;
    const u=x+k*.393+.036*Math.sin(k*2),z=.503+.028*Math.cos(k*3);
    turn('glaze',['#46352b','#a66242','#5f6447'][(k+3)%3],u,.89,z,
      [[0,.108,.45],[.098,.146],[h,.095],[h+.039,.109],[h+.044,.092],[h+.008,.087,.43]],12);
    if(k%2) turn('wood',.88,u,.89+h,z,[[.017,.083],[.061,.089],[.077,.037]],10);
  }
  awning(m,x,belt-.303,3.724,Math.min(1.01,3.86-d));
  for(const side of BOTH) {
    sash({...m,chamberDepth:.923},side*w*.51,belt+.381,.034,1.613,1.242,true);
    herbBox(m,side*w*.51,belt+.331,.32,1.576,false);
  }
}

function loggia(m,w,belt) {
  const {box,arch,turn,face,beam}=m;
  const x0=1.774;
  const bays=[-1.967,-.288];
  upperWall(m,w,.724,belt,'#d49775',bays.map(x=>[x,1.22,.008,1.85]));
  // An iron-bound pair of storm shutters below a carved stone lintel.
  box('wood',.48,x0,1.304,.056,1.887,2.608,.214);
  for(const s of BOTH) {
    for(let i=0;i<5;i++) box('wood',m.tint,x0+s*(i+.5)*.169,1.292,.192,.164,2.565,.091,.011);
    for(const y of [.288,2.166]) {
      box('metal','#7c6858',x0+s*.48,y,.256,.73,.076,.045,.01);
      for(const a of [.181,.69]) box('brass','#debf74',x0+s*a,y,.293,.043,.043,.032,.009);
    }
    box('ashlar',1.09,x0+s*.957,1.373,.117,.202,2.746,.372,.015);
    box('metal','#7c6858',x0+s*.179,1.334,.269,.089,.165,.079,.011);
    arch('brass','#dcaf6c',x0+s*.179,1.242,.321,.078,.087,.023,.032,13,0,TAU);
  }
  box('ashlar',1.12,x0,2.661,.091,2.276,.191,.421,.014);
  box('ashlar',.92,x0,2.801,.068,2.41,.113,.521,.013);
  for(const x of bays) {
    const r=.61,y=1.972;
    const pick=n=>.5+.5*Math.sin(m.seed*3.17+n*5.71+x*2.41);
    chamber(m,x,.732,.055,2*r,1.85,[.98,.429,.146],pick,x<-1?.32:.71,x<-1?.96:.43,false,.617);
    const glass=[[x-r,.732,.158],[x+r,.732,.158],[x+r,y,.158],[x-r,y,.158]];
    face('glass','#86a7af',glass.map(([u,v,z])=>[u,v,z+.009]),[.3,.38,.72,.72]);
    const arc=Array.from({length:11},(_,j)=>[x+Math.cos(j*Math.PI/10)*r,y+Math.sin(j*Math.PI/10)*r,.167]);
    face('glass','#86a7af',arc);
    for(let i=0;i<10;i++){
      const corner=[x+(i<5?r:-r),y+r,0],p=k=>[arc[k][0],arc[k][1],0];
      face('wall','#d49775',[p(i),corner,p(i+1)]);
    }
    arch('ashlar',1.07,x,y,.08,.648,.648,.104,.181,16);
    for(const dx of [-.32,0,.32]) box('wood',.71,x+dx,1.36,.181,.062,1.241,.083);
    for(let i=1;i<6;i++) {
      const a=TAU*i/12;
      beam('wood',.92,[x,y,.202],[x+r*Math.cos(a),y+r*Math.sin(a),.202],.034,.047);
    }
    arch('brass','#c39451',x,y,.246,.185,.185,.029,.05,10);
    box('wood',.78,x,1.395,.204,1.232,.057,.08);
    box('wood',.81,x,y,.163,1.257,.117,.151);
    box('stone',1.03,x,.703,.196,1.59,.128,.477,.012);
    if(x<-1) parcels(m,x+.156,.767,.326);
    else for(let i=0;i<3;i++) {
      const h=.112+i*.043;
      turn('glaze',['#5e7971','#5b4131','#9f613c'][i],x-.358+i*.192,.767,.331,
        [[0,.056,.48],[.061,.079],[h,.067],[h+.04,.033],[h+.052,.043],[h+.064,.034]],12);
    }
    arch('ashlar',1.06,x,y,.224,r,r,.209,.373,12);
  }
  for(const x of [-2.813,-1.121,.548]) {
    turn('ashlar',1,x,.071,.244,[[0,.241,.54],[.64,.241],[.753,.174],[1.731,.157],[1.83,.224],[1.944,.22]],10);
    box('ashlar',1.07,x,1.942,.247,.496,.13,.469,.023);
  }
  for(const y of [belt-.231,belt+.06]) box('ashlar',.98,0,y,.119,w*2+.35,.129,.467,.015);
}

function lookout(m,x,y,z) {
  const {turn,at,box,beam,arch}=m;
  at(x,y,z,0,()=>{
    const n=8,phase=TAU/16;
    turn('ashlar',.87,0,0,0,[[0,.661],[1.299,.743],[1.528,.86],[1.666,.869]],n,phase);
    turn('roof',.82,0,0,0,[[1.666,.753],[2.819,.753]],n,phase);
    for(let j=0;j<n;j++) at(0,0,0,j*TAU/n,()=>{
      box('wood',.84,.311,2.216,.712,.098,1.192,.133);
      box('lit',j%3?'#ae743e':'#754922',0,2.196,.709,.432,.762,.031);
      arch('wood',.96,0,2.393,.729,.197,.211,.069,.076,6);
      box('wood',.8,0,2.131,.751,.043,.771,.046);
      beam('wood',.76,[.298,2.392,.681],[.411,2.784,.917],.066,.069);
    });
    turn('roof',1,0,0,0,[[2.73,1.056],[2.89,1.058],[3.133,.636],[4.172,.087]],n,phase);
    turn('brass','#d7a65c',0,0,0,[[4.153,.046],[4.25,.118],[4.378,.063],[4.591,.018]],10);
  });
}

function tavern(m,w,belt,sash,gallery) {
  const {box,beam,at}=m;
  upperWall(m,w,.724,belt,.88,BOTH.map(s=>[s*2.021,1.073,.356,1.435]),'wood');
  box('wood',.71,0,1.436,.098,2.156,2.872,.216);
  for(let i=0;i<12;i++) box('plank',m.rand(.66,.91),(i-5.5)*.164,1.396,.211,.157,2.735,.118);
  for(const side of BOTH) {
    beam('wood',.78,[side*.94,.269,.289],[side*.082,2.54,.289],.091,.092);
    sash({...m,chamberDepth:.642},side*2.021,1.08,0,1.073,1.435,true);
    box('wood',.87,side*2.472,belt/2,.81,.186,belt,.186,.02);
    beam('wood',.83,[side*2.472,belt-.894,.81],[side*1.656,belt,.81],.163,.15);
  }
  gallery(m,5.145,belt,.82,false);
  for(const x of [-1.8,0,1.8]) at(x,0,0,0,()=>sash({...m,chamberDepth:.69},0,belt+.234,.018,1.331,1.928,false));
}

// Two forged brackets bolted into the upper posts. Compute all the
// sagged attachment points here so pegs, line and cloth use one curve.
function washingLine(m,w,d,eave,inn) {
  const half=w-.208, z=d+(inn?.884:.766), y=eave-(inn?.75:.622);
  const seed=(m.seed%113)*.783;
  const point=x=>[x,y-(.184+.054*Math.sin(seed))*(1-(x/half)**2),z];
  for(const side of BOTH){
    const x=half*side;
    m.beam('brass','#56402f',[x,y,d+.017],[x,y,z+.046],.039,.038);
    m.beam('brass','#493b2d',[x,y-.391,d+.059],[x,y,z-.083],.029,.029);
    m.box('wood',.78,x,y-.166,d+.137,.111,.564,.119,.009);
    m.turn('brass','#ad8051',x,y,z,[[-.043,.036],[.071,.029]],8);
  }
  const pieces=inn?[
    [-1.935,-1.528,.69,'#beae8b'],[-1.307,-.42,1.12,'#786c58'],
    [.686,1.464,.853,'#c8ac81'],[1.545,1.929,.615,'#a67354']
  ]:[
    [-2.52,-1.579,.72,'#9e674c'],[-1.475,-1.015,.493,'#c9b595'],[-.537,.631,.797,'#dbd2b2']
  ];
  const pins=[-half,half];
  for (const [a,b] of pieces){
    for(const x of [a,b]){
      pins.push(x);
      const [,h]=point(x);
      m.box('wood',1.13,x,h-.012,z,.023,.118,.046);
    }
  }
  pins.sort((a,b)=>a-b);
  // Subdivide long free runs to retain their own weight.
  for(let i=1;i<pins.length;i++){
    const a=pins[i-1],b=pins[i],n=Math.ceil((b-a)/.43);
    for(let j=0;j<n;j++)m.beam('wood','#876952',point(a+(b-a)*j/n),point(a+(b-a)*(j+1)/n),.014);
  }
  return (T,root)=>{
    const positions=[],colors=[],uv=[],indices=[],panels=[];
    for (const [a,b,drop,hue] of pieces) {
      const first=positions.length/3,cols=Math.ceil(13*(b-a)),rows=11;
      const pigment=new T.Color(hue),band=inn?new T.Color('#87493a'):new T.Color('#526658');
      for(let j=0;j<=rows;j++)for(let i=0;i<=cols;i++){
        const t=i/cols,v=j/rows,x=a+(b-a)*t, [,top]=point(x);
        const u=t*(1-t)*4, pleat=Math.sin(24.51*x+seed+.723*v);
        const depth=drop*v+.084*u*(1-v)+.025*v*Math.sin(x*6.78+seed);
        const slack=.005+.058*v+.039*u;
        positions.push(x,top-depth,z);
        const thread=1+.117*Math.cos(x*17.42+seed)+.047*Math.sin(83*x-7.23*v);
        const shade=thread*(.81+.131*pleat+.086*v-.16*u*(1-v));
        colors.push(...pigment.clone().lerp(band,j===rows-1?.67:j===rows-2?.27:.03)
          .multiplyScalar(shade).toArray());
        uv.push(x,depth);
        panels.push({x,y:top-depth,z,v,u,slack,pleat,drop});
        if(j<rows&&i<cols){
          const k=first+i+j*(cols+1);
          indices.push(k,k+cols+1,k+1,k+1,k+cols+1,k+cols+2);
        }
      }
    }
    const g=new T.BufferGeometry();
    const p=new T.Float32BufferAttribute(positions,3);
    p.setUsage(T.DynamicDrawUsage);
    g.setAttribute('position',p);
    g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
    g.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    g.setIndex(indices);
    const mat=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.98});
    const linen=new T.Mesh(g,mat);
    linen.name='house-linen';
    linen.castShadow=linen.receiveShadow=true;
    root.add(linen);
    const tick=seconds=>{
      const gust=.58*Math.sin(seconds*1.79+seed)+.33*Math.sin(seconds*.72+4.6+seed);
      for (let k=0;k<panels.length;k++) {
        const {x,y,z,v,u,pleat,slack,drop}=panels[k];
        const a=seconds*3.31+seed-x*2.672-v*3.86;
        const breeze=(.121*gust+.057*Math.sin(a)+.035*Math.sin(a*1.79+x*11.12))*v;
        const travel=slack*(.61*pleat+.38*Math.sin(a*.51+9*x))*(u+v)*.58+breeze;
        // Lift the lower hem as it deflects. Both upper corners remain
        // fixed, while the hems flutter independently.
        const height=.51*travel*travel/Math.max(.23,drop*v);
        p.setXYZ(k,x+v*(gust*.083+.029*Math.sin(.76*a)),y+height,z+travel);
      }
      p.needsUpdate=true;
      g.computeVertexNormals();
    };
    root.userData.havenTick=tick;
    tick(0);
    g.computeBoundingSphere();
    g.boundingSphere.radius+=.36;
  };
}

export function waterfrontHouse(m,type,{sash:timberSash,portal,gallery}) {
  const sash=roomWindows(timberSash);
  const market=type===1,inn=type===2;
  const {at,box,rand,block,tint}=m;
  const w=rand(3.061,3.359),d=rand(2.555,2.846);
  const belt=market?3.164:inn?3.358:3.248;
  const eave=belt+(market?2.379:inn?3.07:2.693)+rand(-.083,.083);
  const height=market?1.977:inn?3.448:1.856;
  block(-w,w,-d,d);
  box('stone',.91,0,.362,0,2*w,.724,2*d);
  const upper={...m,chamberDepth:.73};
  for(let i=0;i<4;i++) {
    const half=i%2?d:w,extent=i%2?w:d;
    at(0,0,0,i*Math.PI/2,()=>at(0,0,extent,0,()=>{
      const openings=!i&&market?BOTH.map(s=>[s*w*.51,1.613,.381,1.242]):
        !i&&inn?[-1.8,0,1.8].map(x=>[x,1.331,.234,1.928]):
        BOTH.map(s=>[s*half*.492,1.161,.429,eave-belt-.966]);
      upperWall(m,half,belt,eave,market?'#e4c6a1':inn?'#e3cdab':'#deb189',openings);
      for(const y of [belt,eave-.212]) box('wood',.83,0,y,.033,2*half+.2,.191,.212,.013);
      for(const s of BOTH) {
        if(market || inn) {
          box('wood',.85,s*(half-.056),eave/2+.183,.039,.204,eave-.366,.216,.013);
          box('wood',.964,s*half*.276,(belt+eave)/2,.043,.138,eave-belt,.116);
        } else {
          for(let k=0;k<14;k++) box('ashlar',rand(.73,1.049),s*(half-.108),.219+k*.414,.037,
            k%2?.393:.566,.408,.181,.018);
        }
      }
      if(!i && market) return bayTrade(m,w,d,belt,sash,portal);
      if(!i && inn) return tavern(m,w,belt,sash,gallery);
      if(!i) loggia(m,w,belt);
      else {
        upperWall(m,half,.724,belt,inn?.88:market?'#dfb383':'#d49775',
          BOTH.map(s=>[s*half*.491,1.238,.292,1.552]),inn?'wood':'wall');
        for(const s of BOTH)sash({...m,chamberDepth:.69},s*half*.491,1.016,.041,1.238,1.552,false);
      }
      for(const s of BOTH) at(s*half*.492,0,0,0,()=>{
        sash(upper,0,belt+.429,.046,1.161,eave-belt-.966,!i);
        if(!market || !i) shutters(m,.595,belt+.429,eave-belt-.966);
        if(!i) herbBox(m,0,belt+.373,.375,1.232,false);
      });
      box('wood',tint,0,.721,.012,2*half+.054,.093,.183,.012);
    }));
  }
  if(market) block(-w,w,d,d+.615);
  if(inn) block(-2.58,2.58,d,d+.93);
  const lip=market?.412:.441;
  if(!inn) rainwater(m,w,d,eave-.177,.498);
  tiledRoof(m,w+lip,d+.498,eave,height,-w+(market?-.289:.799),w-(inn?.27:1.293),market?-.75:.227);
  if(market || inn) {
    for(const side of BOTH) dormer(m,side*w*.49,eave+.365,market?1.942:2.494,sash);
    chimney(m,(inn?1:-1)*w*.606,eave+height+.478,-.838,2.637);
  } else {
    lookout(m,w-.931,eave-1.552,d-.885);
    chimney(m,-1.768,eave+height+.347,-.598,2.41);
  }
  if(inn||market)return washingLine(m,w,d,eave,inn);
}
