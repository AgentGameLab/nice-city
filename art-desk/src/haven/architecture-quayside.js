import { BOTH, TAU } from './architecture-mesh.js';
import { awning, herbBox, shutters } from './architecture-street.js';

// Preserve the timber joinery, but give each room a distinct lamp and curtains.
// The glass is in front of the drapes, behind the outside muntins. Derive the
// room from the window order without advancing the house's construction seed.
export function roomWindows(sash) {
  let room=0;
  return (m,x,y,z,w,h,detail,open=false)=>{
    if(open) return sash(m,x,y,z,w,h,detail,true);
    const k=room++;
    const heat=[
      [.638,.237,.061],[.124,.105,.081],[.397,.236,.122],
      [.144,.193,.208],[.942,.47,.165],[.218,.104,.055],[.45,.272,.132],
    ][(k*3+2)%7];
    const lamp=.57+.21*Math.cos(1.74*k+x*1.3);
    const curtain=k%4!==1;
    let pane=0;
    const face=(slot,shade,points,weights,offset,uvAt)=>{
      if(slot!=='lit') return m.face(slot,shade,points,weights,offset,uvAt);
      const row=pane%3, side=pane++<3?-1:1;
      const gain=(side*(k%2?1:-1)<0?.69:1)*(row===2?.59:1);
      const tint=heat.map(c=>c*gain);
      m.face('lit',tint,points,weights.map(v=>lamp*v+.043));
      // The glazing reflects the sky more strongly near the top reveal.
      m.face('glass',row===2?'#bed4da':'#768e91',
        points.map(([u,v])=>[u,v,z+.116]),[.32,.39,.74,.71]);
    };
    sash({...m,face},x,y,z,w,h,detail,false);
    if(k%3===2) {
      // Ink bottles on the inner ledge, between the drape and the daylight.
      for(const sign of BOTH) {
        const high=sign>0?.197:.139;
        m.turn('glaze',sign>0?'#453731':'#4d645b',x+sign*w*.143,y,z+.074,
          [[0,.032,.4],[.064,.039],[high-.062,.037],[high-.026,.017],[high,.021]],8);
      }
    }
    if(!curtain) return;
    for(const side of BOTH) {
      const depth=z+.05, edge=x+side*w*.495;
      const span=w*(side<0?.133:.201)*(.92+.39*Math.sin(k*2.77+side));
      const hem=[.82,.38,.6,1.11];
      for(let j=0;j<3;j++) for(let i=0;i<4;i++) {
        const p=(r,t)=>[edge-side*span*hem[r]*(t/4),y+h*r/3,depth+(t%2)*.029];
        const drape=[p(j,i),p(j,i+1),p(j+1,i+1),p(j+1,i)];
        if(side>0) drape.reverse();
        const fold=i%2?.65:.97;
        m.face('lit',heat.map(c=>c*(k%3===0?.163:.071)),drape,[.47,fold,fold,.47]);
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
  m.flue(x,y-height,y,z,.591,.636);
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
  box('wood',.84,x,.395,.245,3.258,.79,.522,.014);
  for(let i=0;i<3;i++) sash(m,x+1.071*(i-1),.89,.027,.887,1.587,false);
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
    sash(m,side*w*.51,belt+.381,.034,1.613,1.242,true);
    herbBox(m,side*w*.51,belt+.331,.32,1.576,false);
  }
}

function loggia(m,w,belt) {
  const {box,arch,turn,face,beam}=m;
  const x0=1.774;
  // An iron-bound pair of storm shutters below a carved stone lintel.
  box('wood',.48,x0,1.304,.056,1.887,2.608,.214);
  for(const s of BOTH) {
    for(let i=0;i<5;i++) box('wood',m.tint,x0+s*(i+.5)*.169,1.292,.192,.164,2.565,.091,.011);
    for(const y of [.288,2.166]) {
      box('metal',.646,x0+s*.48,y,.256,.73,.076,.045,.01);
      for(const a of [.181,.69]) box('brass','#debf74',x0+s*a,y,.293,.043,.043,.032,.009);
    }
    box('ashlar',1.09,x0+s*.957,1.373,.117,.202,2.746,.372,.015);
    box('metal',.76,x0+s*.179,1.334,.269,.089,.165,.079,.011);
    arch('brass','#dcaf6c',x0+s*.179,1.242,.321,.078,.087,.023,.032,13,0,TAU);
  }
  box('ashlar',1.12,x0,2.661,.091,2.276,.191,.421,.014);
  box('ashlar',.92,x0,2.801,.068,2.41,.113,.521,.013);
  for(const x of [-1.967,-.288]) {
    const r=.61,y=1.972;
    box('wood',.63,x,1.346,.04,r*2,1.257,.219);
    const glass=[[x-r,.732,.158],[x+r,.732,.158],[x+r,y,.158],[x-r,y,.158]];
    face('lit',x<-1?'#c6894d':'#74583e',glass,
      [.36,.63,.33,.09]);
    face('glass','#86a7af',glass.map(([u,v,z])=>[u,v,z+.009]),[.3,.38,.72,.72]);
    face('lit',x<-1?'#80512a':'#533928',Array.from({length:10},(_,j)=>[x+Math.cos(j*Math.PI/9)*r,y+Math.sin(j*Math.PI/9)*r,.158]));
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

function tavern(m,belt,sash,gallery) {
  const {box,beam,at}=m;
  box('wood',.71,0,1.436,.098,2.156,2.872,.216);
  for(let i=0;i<12;i++) box('plank',m.rand(.66,.91),(i-5.5)*.164,1.396,.211,.157,2.735,.118);
  for(const side of BOTH) {
    beam('wood',.78,[side*.94,.269,.289],[side*.082,2.54,.289],.091,.092);
    sash(m,side*2.021,1.08,0,1.073,1.435,true);
    box('wood',.87,side*2.472,belt/2,.81,.186,belt,.186,.02);
    beam('wood',.83,[side*2.472,belt-.894,.81],[side*1.656,belt,.81],.163,.15);
  }
  gallery(m,5.145,belt,.82,false);
  for(const x of [-1.8,0,1.8]) at(x,0,0,0,()=>sash(m,0,belt+.234,.018,1.331,1.928,false));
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
  box(inn?'wood':'wall',inn?.88:market?'#dfb383':'#d49775',0,(belt+.719)/2,0,2*w,belt-.719,2*d);
  box('wall',market?'#e4c6a1':inn?'#e3cdab':'#deb189',0,(belt+eave)/2,0,2*w,eave-belt,2*d);
  for(let i=0;i<4;i++) {
    const half=i%2?d:w,extent=i%2?w:d;
    at(0,0,0,i*Math.PI/2,()=>at(0,0,extent,0,()=>{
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
      if(!i && inn) return tavern(m,belt,sash,gallery);
      if(!i) loggia(m,w,belt);
      else for(const s of BOTH) sash(m,s*half*.491,1.016,.041,1.238,1.552,false);
      for(const s of BOTH) at(s*half*.492,0,0,0,()=>{
        sash(m,0,belt+.429,.046,1.161,eave-belt-.966,!i);
        if(!market || !i) shutters(m,.595,belt+.429,eave-belt-.966);
        if(!i) herbBox(m,0,belt+.373,.375,1.232,false);
      });
      box('wood',tint,0,.721,.012,2*half+.054,.093,.183,.012);
    }));
  }
  if(market) block(-w,w,d,d+.615);
  if(inn) block(-2.58,2.58,d,d+.93);
  const lip=market?.412:.441;
  tiledRoof(m,w+lip,d+.498,eave,height,-w+(market?-.289:.799),w-(inn?.27:1.293),market?-.75:.227);
  if(market || inn) {
    for(const side of BOTH) dormer(m,side*w*.49,eave+.365,market?1.942:2.494,sash);
    chimney(m,(inn?1:-1)*w*.606,eave+height+.478,-.838,2.637);
  } else {
    lookout(m,w-.931,eave-1.552,d-.885);
    chimney(m,-1.768,eave+height+.347,-.598,2.41);
  }
}
