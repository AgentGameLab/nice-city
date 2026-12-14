import { BOTH, TAU } from './architecture-mesh.js';
import { lightFirebox } from './firebox.js';
import { layChart } from './portolan.js';

export function finishWorkshop(T,root) {
  layChart(T,root,chartX,chartZ,chartYaw);
  lightFirebox(T,root);
  const wool=root.getObjectByName('lodge-wool').material;
  wool.bumpMap=wool.map;
  wool.bumpScale=.005;
}

function tea(m,x,y,z) {
  const glaze='#729189';
  // A broken ochre ring remains where the cup was set down earlier.
  const p=(a,r)=>[x-.153+r*Math.sin(a),y+.001,z+.043+r*Math.cos(a)];
  for(let i=0;i<29;i++) {
    if(i%9===3) continue;
    const a=i*TAU/33,b=(i+1)*TAU/33;
    m.face('pottery','#6c422a',[p(a,.071),p(a,.075),p(b,.076),p(b,.071)],[.93,.66,.72,1]);
  }
  m.turn('glaze',glaze,x,y,z,[[0,.051,.42],[.012,.056,.54],[.043,.079,.81],
    [.082,.093],[.114,.099],[.125,.098],[.129,.094,1.22],[.128,.089],[.077,.079,.48]],34,0,false);
  // Only the free surface of the tea is exposed inside the opaque bowl.
  m.face('glaze','#62361e',Array.from({length:34},(_,i)=>{
    const a=TAU*i/34;
    return [x+.082*Math.sin(a),y+.089,z+.082*Math.cos(a)];
  }),Array(34).fill(.76));
  m.turn('brass','#ba7d41',x,y,z,[[.109,.099],[.113,.1]],34,0,false);
  // Sweep one continuous loop into the clay at both ends. Capping each
  // link separately put a row of flat seams through the glazed highlight.
  const steps=15,sides=7;
  const handle=(i,j)=>{
    const a=.167+3.29*i/steps,b=j*TAU/sides;
    const u=.042*Math.sin(a),v=.051*Math.cos(a),r=Math.hypot(u,v);
    const dx=u/r,dy=v/r,h=Math.cos(b),w=Math.sin(b);
    const p=[x+.084+.051*Math.sin(a)+.007*dx*h,y+.074+.042*Math.cos(a)+.007*dy*h,z+.009*w];
    const len=Math.hypot(.009*h,.007*w);
    return {p,n:[.009*dx*h/len,.009*dy*h/len,.007*w/len]};
  };
  for(let i=0;i<steps;i++) for(let j=0;j<sides;j++) {
    const q=[handle(i,j),handle(i,j+1),handle(i+1,j+1),handle(i+1,j)];
    m.curvedFace('glaze',glaze,q.map(k=>k.p),q.map(k=>k.n));
  }
}

function windowStudy(m) {
  // A notebook left under the open light, its loose folds held by a stone.
  m.at(-1.417,.915,.104,.118,()=>{
    m.box('pottery','#4b3231',0,.025,0,.441,.05,.307,.011);
    m.box('pottery','#bd9e72',0,.031,.008,.428,.038,.301,.007);
    for(let j=0;j<4;j++) m.at(j*.016,.052+j*.003,.017,.081*j,()=>{
      m.box('pottery',j===3?'#e5cc9a':'#b8a075',0,0,0,.382,.003,.281);
      if(j<3) return;
      for(let i=0;i<9;i++) {
        const v=i*.021-.095, w=.254+.022*Math.sin(i*7);
        m.face('pottery','#73432f',[[-.149,.002,v],[-.149,.002,v+.004],[w-.149,.002,v+.004],[w-.149,.002,v]]);
      }
    });
    m.turn('stone',.67,.094,.063,-.043,[[0,.058,.52],[.029,.079],[.061,.052],[.067,.033]],9);
  });
  tea(m,1.516,.915,.134);
  // Suspended dried bay boughs. All stems converge at a tied loop on the jamb.
  m.beam('metal',.47,[1.988,2.336,.173],[1.988,2.336,.343],.021);
  m.arch('brass','#bc955b',1.988,2.26,.267,.037,.079,.01,.011,11,0,TAU);
  for(let j=0;j<7;j++) {
    const dx=.204*Math.cos(j*2.4),dy=-.376-.043*j,dz=.091*Math.sin(j*2.4);
    const stem=t=>[1.988+dx*t,2.194+dy*t,.267+dz*t];
    m.beam('wood',.63,stem(0),stem(1),.008);
    for(let k=1;k<12;k++) {
      const [x,y,z]=stem(k/13),a=2.4*k+j;
      const u=.097*Math.sin(a),v=.097*Math.cos(a);
      const root=[x,y,z],tip=[x+u,y-.095,z+v];
      const mid=[x+.54*u,y-.024,z+.54*v];
      for(const s of BOTH) {
        const edge=[mid[0]+.203*s*v,mid[1]-.013,mid[2]-.203*s*u];
        const leaf=[root,edge,tip,mid];
        m.face('pottery',j%2?'#737339':'#55603b',leaf,[.28,.77,.92,.55]);
        m.face('pottery','#8b7838',leaf.reverse(),[.49,.89,.7,.41]);
      }
    }
  }
}

function rearWindow(m) {
  const {at,box,beam,arch}=m;
  at(0,0,-3.62,0,()=>{
    for(const side of BOTH) {
      box('wood',.85,side*2.02,2.13,0,.19,2.66,.39,.022);
      box('wood',.95,side*.85,2.14,0,.096,2.63,.17,.018);
      box('brass','#b38345',side*.85,2.51,0,.127,.08,.18,.01);
      box('wood',.84,side*2.87,.871,.184,1.572,.135,.146,.022);
      box('wood',.73,side*2.87,.143,.184,1.572,.184,.129,.021);
    }
    box('wood',1,0,.83,0,4.38,.17,.72,.03);
    windowStudy(m);
    box('wood',.84,0,3.46,0,4.21,.15,.39,.02);
    box('wood',.81,0,2.51,0,4.06,.084,.144,.013);
    // A wall hanging shares the runner's weave. Its folds stand clear of the
    // plaster and are fixed at the top to a rod with turned brass end stops.
    at(-2.804,2.876,.257,0,()=>{
      box('wood',.87,0,0,0,1.143,.052,.052,.017);
      for(const s of BOTH) {
        box('brass','#c19b5d',s*.534,0,0,.069,.087,.084,.024);
        box('metal',.56,s*.488,.01,-.046,.042,.045,.139);
      }
      const folds=30;
      const p=(t,y)=>[.84*(t-.5),-1.716*y+.019*y*Math.sin(t*7),.024+.039*Math.sin(t*29+y*.91)];
      for(let i=0;i<folds;i++) {
        const a=i/folds,b=(i+1)/folds;
        m.face('wool','#9da8bb',[p(a,0),p(a,1),p(b,1),p(b,0)],[.67,.85,.91,.64],0,
          ([x,y])=>[(x/.84+.5)*1.73,-y/1.72*3.55]);
        const [x,y,z]=p(a,1);
        m.face('pottery','#b39a73',[[x-.005,y,z],[x-.004,y-.044,z+.006],[x+.004,y-.044,z+.006],[x+.005,y,z]],
          [.65,.95,.82,.54]);
      }
    });
    at(2.819,2.384,.225,0,()=>{
      box('wood',.81,0,-.43,.164,1.13,.083,.371,.017);
      for(const s of BOTH) beam('wood',.75,[s*.379,-.756,-.038],[s*.379,-.475,.278],.067,.077,.01);
      for(let j=-1;j<=1;j++) {
        const h=.45-j*.068;
        const dye=['#853f29','#3f6460','#896d42'][j+1];
        m.turn('glaze',dye,j*.343,-.389,.162,
          [[0,.098,.32],[h*.045,.114,.59],[h*.15,.132,.84],[h*.32,.146],[h*.48,.144,.96],
           [h*.5,.143,.49],[h*.53,.142,1.44],[h*.55,.139,.5],[h*.59,.132],
           [h*.69,.109,.8],[h*.76,.078,.73],[h*.82,.06],[h*.88,.055],
           [h*.95,.058],[h*.97,.068,1.16],[h,.066],[h,.049],[h-.042,.049,.17]],18);
        if(j<0) m.turn('wood',.83,j*.343,h-.389,.162,[[-.017,.047],[.026,.055],[.041,.051]],10);
        if(j===1) {
          const grip=a=>[.433+.118*Math.sin(a),-.389+h*.711+.079*Math.cos(a),.162];
          for(let n=0;n<10;n++) m.beam('glaze',dye,grip(n*.34-.34),grip(n*.34),.031);
        }
      }
    });
    for(const i of [-1,0,1]) {
      const x=i*1.41, r=i?.49:.797;
      arch('wood',.93,x,2.52,0,r,.81,.072,.143,15);
      arch('wood',.97,x,2.52,0,r-.104,.72,.029,.092,15);
      for (let j=1;j<6;j++) beam('wood',.87,[x,2.52,0],
        [x+Math.cos(j*Math.PI/6)*r,2.52+Math.sin(j*Math.PI/6)*.82,0],.028,.068);
      arch('brass','#bf8b4d',x,2.53,.078,.18,.18,.037,.035,10);
    }
  });
}

function lantern(m,x,y,z,intensity) {
  const {turn,beam}=m;
  const brass=x>0?'#82714d':'#b48146';
  turn('brass',brass,x,y,z,[[-.37,.035],[-.29,.084],[-.26,.21],[-.2,.21],[-.18,.143,.41]],z>4?45:31,0,true,true);
  // A small luminous mantle offset inside an actual glass chimney. The outer
  // bell reflects the room while the mantle falls off towards the chimney cap.
  turn('brass','#876340',x,y,z,[[-.186,.084],[-.138,.093],[-.113,.043],[-.079,.058]],12);
  turn('lit',[3.32,1.52,.42],x,y,z,[[-.084,.034,.031],[-.053,.046,.21],[-.018,.063,1.19],
    [.023,.062,2.91],[.065,.045,1.19],[.109,.032,.46],[.138,.018,.071],[.146,.002,.025]],11);
  turn('glass','#d7bd87',x,y,z,[[-.18,.134,.42],[-.09,.157,.77],[.043,.176,1],
    [.122,.17,.67],[.165,.149,.29]],22,0,false,true);
  turn('brass',brass,x,y,z,[[-.125,.153],[-.113,.157]],22,0,false);
  for(let i=0;i<8;i++) {
    const dx=Math.sin(i*TAU/8),dz=Math.cos(i*TAU/8);
    beam('brass','#624b36',[x+.15*dx,y-.22,z+.15*dz],[x+.214*dx,y+.21,z+.214*dz],.014);
  }
  turn('brass',brass,x,y,z,[[.16,.21],[.194,.241],[.21,.244],[.31,.086],[.37,.053]],30,0,true,true);
  m.lights.push({x,y,z,color:'#ffac58',intensity,distance:6,dayGain:z>4?.115:.35});
}

function doorPull(m,x,side) {
  // A cast loop, worn bright on the lower grip and held by a folded strap.
  const samples=25, section=6;
  const point=(i,j)=>{
    const a=i*TAU/samples,b=j*TAU/section, u=Math.cos(a),v=Math.sin(a);
    const thick=.014-.003*v;
    const normal=[u*Math.cos(b),v*Math.cos(b),Math.sin(b)];
    const p=[x+.088*u+thick*normal[0],1.13+.105*v+thick*normal[1],side*.149+thick*normal[2]];
    return {p,normal,wear:.89-.3*v+.03*Math.cos(7*a)};
  };
  for(let i=0;i<samples;i++) for(let j=0;j<section;j++) {
    const q=[point(i,j),point(i+1,j),point(i+1,j+1),point(i,j+1)];
    m.curvedFace('brass','#b78042',q.map(k=>k.p),q.map(k=>k.normal),q.map(k=>k.wear));
  }
  m.box('brass','#956335',x,1.234,side*.141,.046,.058,.061,.013);
  for(const y of [1.161,1.288]) m.box('brass','#c49553',x,y,side*.127,.025,.025,.011,.008);
}

function hingeStrap(m,x,y,side) {
  // Rough-forged flats, brighter hammered bevels and peened rivets.
  const shade='#574e45';
  const strip=(i,v)=>{
    const h=[-.041,-.031,.032,.041][v];
    const bevel=v===0||v===3;
    const t=i/8, d=bevel?.117:.134;
    return [x+side*(t-.5)*.987,y+h+(bevel?.0015:0)*Math.sin(i*13.5+y),
      side*(d+.0016*Math.cos(i*4.3+v+y))];
  };
  for(let i=0;i<8;i++) for(let k=0;k<3;k++) {
    const fade=.8+.18*Math.sin(i*4+y);
    m.face('brass',k===1?shade:'#948267',[strip(i,k),strip(i+1,k),strip(i+1,k+1),strip(i,k+1)],
      [fade,1,.81,.66]);
  }
  for(const i of [0,8]) {
    const cap=[strip(i,0),strip(i,1),strip(i,2),strip(i,3)];
    m.face('brass',shade,i===0?cap:cap.reverse());
  }
}

function rivet(m,x,y,side) {
  const head=(i,r,z)=>[x+side*r*Math.cos(i*TAU/10),y+r*Math.sin(i*TAU/10),side*z];
  for(let i=0;i<10;i++) {
    m.face('brass','#b78145',[head(i,.024,.129),head(i+1,.024,.129),head(i+1,.014,.15),head(i,.014,.15)],
      [.43,.43,1,.88]);
  }
  m.face('brass','#c08e53',Array.from({length:10},(_,i)=>head(i,.014,.15)));
}

function openDoors(m) {
  const {at,box,beam,arch,rand,block}=m;
  for(const s of BOTH) {
    const x=1.446*s;
    block(x-.123,x+.123,2.124,3.476);
    at(x,0,2.799,-s*Math.PI/2,()=>{
      for(let j=0;j<7;j++) box('wood',rand(.72,1),1.303*((j+.5)/7-.5),1.572,0,.184,2.985,.106,.012,.62);
      for(const t of BOTH) {
        const z=t*.078;
        for(const y of [.31,1.414,2.843]) {
          box('wood',.91,0,y,z,1.313,.17,.076,.018);
          hingeStrap(m,s*.157,y,t);
          for(const u of [-.276,.14,.51]) rivet(m,s*u,y,t);
        }
        for(const [y0,y1] of [[.394,1.33],[1.5,2.756]]) {
          beam('wood',.84,[s*.531,y0,z],[-s*.531,y1,z],.125,.072,.014);
        }
        box('brass','#50473e',-s*.491,1.219,t*.086,.115,.199,.079,.018);
        doorPull(m,-s*.491,t);
      }
      for(const y of [.31,1.414,2.843]) m.turn('metal',.61,s*.663,y,0,[[-.1,.068],[.1,.068]],8);
    });
  }
  // A fixed fanlight closes the segment of the arch above the rectangular leaves.
  box('wood',.71,0,3.099,3.614,2.698,.092,.277,.016);
  arch('wood',.79,0,3.07,3.424,1.31,.56,.112,.13,15);
  for(let j=1;j<9;j++) {
    const a=Math.PI*j/9;
    beam('wood',.86,[0,3.13,3.601],[1.31*Math.cos(a),3.07+.56*Math.sin(a),3.601],.044,.074);
  }
}

function wovenRunner(m) {
  const {face,box,rand}=m;
  const z0=-1.048,z1=z0+3.55;
  const nx=17,nz=33;
  const point=(u,v)=>{
    const x=u*1.73-.865,z=z0+v*3.55;
    const crease=.044*Math.exp(-((z-1.92+.62*x)**2)/.012)*u**4;
    const fold=.029*Math.exp(-((z-.671+.23*x)**2)/.019)*(1-u)**5;
    const corner=.056*u**12*v**18;
    const wrinkle=(.0023+.0018*Math.cos(x*23+z*7)+.00048*Math.sin(54*x-28*z));
    const height=.063+wrinkle+corner+crease+fold;
    return [x+.009*Math.sin(z*3.32)+.016*v*v,height,z+.012*Math.sin(x*6.1)];
  };
  const age=([x,y,z])=>{
    const dust=Math.exp(-((z-.32)**2*3+(x-.17)**2*15));
    const mark=.34*Math.exp(-((z-1.66)**2*42+(x+.41)**2*73));
    const track=Math.exp(-((x-.22*Math.sin(z*1.197))**2)*6.5);
    const heel=Math.sin(z*6.67+Math.sin(x*10)*2.16);
    const q=.876+track*(.247+.151*heel)-.16*dust-mark+.074*Math.sin(x*27-z*4.7)*Math.cos(z*16);
    return [q,q-.141*mark,q-.26*mark-.077*dust];
  };
  const selvage=(a,b)=>{
    const foot=([x,,z])=>[x,.051,z];
    face('pottery','#4f3328',[b,a,foot(a),foot(b)],[.86,.75,.24,.28]);
  };
  for(let i=0;i<nx;i++)for(let j=0;j<nz;j++) {
    const a=point(i/nx,j/nz),b=point(i/nx,(j+1)/nz);
    const c=point((i+1)/nx,(j+1)/nz),d=point((i+1)/nx,j/nz);
    const q=[a,b,c,d];
    face('wool',1,q,q.map(age),0,([x,,z])=>[
      Math.max(0,Math.min(1.73,x+.865-.009*Math.sin(z*3.32)-.016*((z-z0)/3.55)**2)),
      Math.max(0,Math.min(3.55,z-z0-.012*Math.sin(x*6.1)))]);
    if(!i)selvage(a,b);
    if(!j)selvage(d,a);
    if(i===nx-1)selvage(c,d);
    if(j===nz-1)selvage(b,c);
  }
  for(const z of [z0,z1]) for(let i=0;i<76;i++) {
    const [x,y,start]=point((i+.5)/76,z===z0?0:1),len=rand(.051,.098);
    // The free ends droop onto the boards. Only the top of the weave shows.
    const d=Math.sign(z),tip=x+.027*Math.sin(i*2.1)+.012*Math.cos(i*.71);
    const thread=(u,h,v,w)=>[[u-d*w,h,start+d*v],[u+d*w,h,start+d*v]];
    const [a,b]=thread(x,y-.001,0,.0065), [c,e]=thread(x+.007*Math.sin(i),y*.57+.023,len*.53,.005);
    const [f,g]=thread(tip,.051+.002*Math.cos(i*.66),len,.003);
    face('pottery','#b6976d',[a,c,e,b],[.58,1,.89,.51]);
    face('pottery','#b6976d',[c,f,g,e],[1,.64,.54,.89]);
  }
}

function rolledEdge(m,side,r) {
  // The actual sheet winds into a hollow roll. A narrow rim joins both skins,
  // leaving the centre open to the room and the light at the far end.
  const count=side>0?103:74, half=.00032;
  const sections=[-1,.074,1];
  const angle=t=>(.647*t+.353*t*t)*TAU*(side<0?1.64:2.24);
  function p(t,end,skin) {
    const a=angle(t),bend=Math.sin(a*.83+end)*t;
    const oldFold=t*Math.sin(a*2+end*1.7+side);
    const radius=r*(1-.67*t+.046*bend+.058*oldFold)+half*skin;
    const edge=t*(.00071*Math.cos(5*a+end)+.00016*Math.cos(9*a-end));
    const curl=t*(1-end*end)*(.0048*Math.sin(.49*a+side)+.0067);
    const taper=1+(.061*side-.116)*end+.076*Math.sin(end*5);
    return [side*(.509+radius*taper*Math.sin(a)+.003*bend+curl),
      .006+(r-half-radius*Math.cos(a))*taper+.002*oldFold+curl*.41,
      end*(.365-.003*t+.0039*bend+edge)+t*(.005+.006*side)];
  }
  const normal=(t,skin)=>[skin*side*Math.sin(angle(t)),-skin*Math.cos(angle(t)),0];
  for(let i=0;i<count;i++) {
    const a=i/count,b=(i+1)/count;
    for(const skin of BOTH)for(let j=0;j<sections.length-1;j++) {
      const u=sections[j],v=sections[j+1];
      const q=[p(a,u,skin),p(b,u,skin),p(b,v,skin),p(a,v,skin)];
      const n=[normal(a,skin),normal(b,skin),normal(b,skin),normal(a,skin)];
      const shade=(t,k)=>(skin>0?1.31:.79)*(1-t*.48)*
        (.94+.11*Math.sin(angle(t)*1.55+side+k)-.133*k*k);
      const tint=[shade(a,u),shade(b,u),shade(b,v),shade(a,v)];
      // The same diagonal must span both skins on a non-planar fold.
      // Reversing all four corners would pinch the paper through itself.
      if(side!==skin) for(const row of [q,n,tint]) [row[1],row[3]]=[row[3],row[1]];
      m.curvedFace('pottery','#f9d895',q,n,tint,([x,y,z])=>[z*.39,x*.72+y*.61]);
    }
    for(const end of BOTH) {
      const rim=[p(a,end,1),p(b,end,1),p(b,end,-1),p(a,end,-1)];
      m.face('pottery','#ffe0ab',side===end?rim:rim.reverse(),[1.27,1.21,1.03,1.24]);
    }
  }
  for(let j=1;j<sections.length;j++) {
    const u=sections[j-1],v=sections[j];
    const cut=[p(1,u,1),p(1,u,-1),p(1,v,-1),p(1,v,1)];
    m.face('pottery','#bc9963',side>0?cut:cut.reverse());
  }
}

const chartX=-.144,chartZ=.047,chartYaw=-.097;

function deskPlank(m,z,dye) {
  // A plank's upper surface is cut along the edges of the rotated chart.
  // The contact falloff is in the wood itself and shares its grain across cuts.
  const lo=z-.098, hi=z+.098, top=1.0005;
  const offset=-1.66+.936*.75+z*.63;
  const grain=([x,,v])=>[offset+1.66-x,offset*.39+v-lo];
  const profile=[[.107,.992],[hi-z,top],[lo-z,top],[-.107,.992],[-.107,.872],[.107,.872]];
  const end=x=>profile.map(([v,y])=>[x,y,z+v]);
  const a=end(-1.66), b=end(1.66);
  m.face('plank',dye,a);
  m.face('plank',dye,b.slice().reverse());
  for(let i=0;i<profile.length;i++) if(i!==1) {
    const j=(i+1)%profile.length;
    m.face('plank',dye,[a[i],b[i],b[j],a[j]],[.8,.92,.89,.74],offset);
  }
  const c=Math.cos(chartYaw), s=Math.sin(chartYaw);
  const clip=(points,axis,floor,sign)=>{
    const out=[];
    for(let i=0;i<points.length;i++) {
      const a=points[i],b=points[(i+1)%points.length];
      const p=(a[axis]-floor)*sign,q=(b[axis]-floor)*sign;
      if(p>=0) out.push(a);
      if(p*q<0) {
        const t=p/(p-q);
        out.push(a.map((v,j)=>v+t*(b[j]-v)));
      }
    }
    return out;
  };
  const xs=[-2,-.583,-.528,-.499,.493,.534,.61,2];
  const zs=[-1,-.391,-.365,.365,.391,1];
  const weights=[1,1,.46,.24,.24,.43,1,1];
  const point=(i,j)=>{
    const x=xs[i],v=zs[j];
    const shade=j===2 || j===3 ? weights[i] : 1;
    return [chartX+x*c+v*s,top,chartZ+v*c-x*s,shade];
  };
  for(let i=1;i<xs.length;i++) for(let j=1;j<zs.length;j++) {
    let q=[point(i-1,j-1),point(i-1,j),point(i,j),point(i,j-1)];
    for(const [axis,bound,sign] of [[2,lo,1],[2,hi,-1],[0,-1.66,1],[0,1.66,-1]]) {
      q=clip(q,axis,bound,sign);
    }
    if(q.length>=3) m.face('plank',dye,q,q.map(([x,,v,w])=>{
      const nearBottle=Math.max(0,Math.min(1,1-Math.hypot(x+.992,v+.31)+.013));
      const wear=.055*Math.sin(7.83*x+12*v)-.21*nearBottle-.12*Math.max(0,1-Math.abs(x-.95)*2);
      return w*(.89+wear);
    }),0,grain);
  }
}

function chart(m) {
  const {at,beam,face,turn,rand}=m;
  const gold='#dfae6e';
  at(chartX,.99614,chartZ,chartYaw,()=>{
    for(const side of BOTH) rolledEdge(m,side,side<0?.019:.034);
    // Brass bezel with a stepped lip, a chased lid, a pin hinge and a thin
    // balanced needle, rather than a bar standing proud of the dial.
    turn('brass',gold,.115,.007,.16,[[0,.102,.46],[.004,.107,.92],[.009,.111],[.029,.111,.72],
      [.033,.113,1.11],[.038,.111],[.04,.105,.63],[.048,.105],[.05,.101,1.3],
      [.05,.093,.87],[.035,.093,.5]],96,0,false,true);
    turn('glaze','#d8c294',.115,.038,.16,[[0,.094,.37],[.007,.094]],68,0,'lip');
    // A shallow, clear cover above the balanced needle.
    // The previous chimney had a central hole above the bearing. Close
    // it with a clear crown that seats inside the metal rebate all round.
    turn('glass','#e8f1ed',.115,.055,.16,[[0,.094,.34],[.005,.0925,.71],
      [.012,.042,.9],[.013,.002,.89]],77,0,'lip',true);
    for(let j=0;j<96;j++) {
      const a=j*TAU/96,w=j%4?.007:.019;
      const p=(d,t)=>[.115+Math.sin(t)*d,.0455,.16+Math.cos(t)*d];
      const r=j%8?j%4?.084:.075:.061;
      face('brass',j%8?'#352c20':'#5a321c',[p(r,a-w),p(.09,a-w),p(.09,a+w),p(r,a+w)]);
    }
    for(const side of BOTH) {
      const tip=[.115+side*.071,.053,.16-side*.045];
      const hub=[.115,.055,.16],left=[.115-.006,.051,.149],right=[.121,.051,.171];
      const needle=[left,hub,tip],tail=[tip,hub,right];
      face('brass',side>0?'#c24626':'#d7c3a5',side>0?needle:needle.reverse());
      face('brass',side>0?'#863d28':'#9d967e',side>0?tail:tail.reverse());
    }
    beam('brass',gold,[.085,.051,.052],[.145,.051,.052],.017,.02,.007);
    const mark=(a,r,z)=>[.115+Math.cos(a)*r,.142+Math.sin(a)*r,z];
    const rim=[[.078,.056,.5],[.082,.059,1.21],[.085,.059,.88],[.086,.057,.47],
      [.09,.057,1.06],[.093,.055,.68],[.093,.047,.61],[.09,.042,.86],[.076,.04,.79]];
    // Reinvest the small winding knob and needle-pin subdivisions in
    // the much larger outer rim, including its matching inner seam.
    // Roll the lid over the shoulder. Follow the length of the actual
    // profile, including the straight wall where the radius is constant.
    const rimSteps=116, run=[0];
    const slopes=rim.slice(1).map(([q,w],i)=>{
      const [r,z]=rim[i], d=Math.hypot(q-r,w-z);
      run.push(run[i]+d);
      return [(z-w)/d,(q-r)/d];
    });
    function shoulder([a,b],adjacent) {
      if(!adjacent)return [a,b];
      const [c,d]=adjacent, dot=a*c+b*d;
      const mix=dot>.32?1:dot>-.12?.15:0;
      const scale=Math.hypot(a+c*mix,b+d*mix);
      return [(a+c*mix)/scale,(b+d*mix)/scale];
    }
    for(let k=1;k<rim.length;k++) {
      const [r,z,f]=rim[k-1],[q,w,g]=rim[k];
      const near=shoulder(slopes[k-1],slopes[k-2]),far=shoulder(slopes[k-1],slopes[k]);
      const n=([u,v],t)=>[u*Math.cos(t),u*Math.sin(t),v];
      for(let j=0;j<rimSteps;j++) {
        const a=j*TAU/rimSteps,b=(j+1)*TAU/rimSteps;
        m.curvedFace('brass',gold,[mark(a,r,z),mark(a,q,w),mark(b,q,w),mark(b,r,z)],
          [n(near,a),n(far,a),n(far,b),n(near,b)],[f,g,g,f],
          (_,i)=>[(i>1?b:a)*.09,.078+run[i===1||i===2?k:k-1]]);
      }
    }
    const disc=(r,z)=>Array.from({length:rimSteps},(_,i)=>mark(i*TAU/rimSteps,r,z));
    face('brass','#705339',disc(.078,.056));
    face('brass',gold,disc(.076,.04).reverse());
    for(let i=0;i<96;i++) {
      const a=i*TAU/96,b=(i+1)*TAU/96,p=(t,r)=>mark(t,r,.0563);
      face('brass','#cfab69',[p(a,.059),p(a,.061),p(b,.061),p(b,.059)]);
      if(i%2===0)face('brass',gold,[p(a,.064),p(a,i%8?.068:.075),p(b,.064)]);
      if(i%6===0) {
        const tip=p(a,i%12?.029:.056);
        face('brass','#e3ba6e',[p(a,0),p(a-.38,.012),tip],[.84,.62,1]);
        face('brass','#bd8243',[p(a,0),tip,p(a+.38,.012)]);
      }
    }
    turn('brass','#d6aa5a',.115,.055,.16,[[0,.011],[.002,.0113],[.005,.0107],[.008,.0085],[.01,.006],[.0112,.002]],21,0,'lip',true);
    turn('brass','#a5793d',.115,.03,.276,[[0,.013],[.002,.014],[.009,.015],[.015,.014],[.018,.011]],29,0,'lip',true);
    for(const x of [-.241,.046]) {
      const a=[x,.0112,.181],b=[-.157,.0112,.288];
      const q=a.map((v,i)=>v+(b[i]-v)*.23);
      beam('brass','#6c6354',a,q,.0035,.0035);
      beam('brass',gold,q,b,.01,.008,.002);
    }
    turn('brass',gold,-.157,.008,.288,[[0,.012],[.008,.014],[.012,.009]],20);
  });
  for(let j=0;j<4;j++) {
    const h=rand(.156,.313),x=-1.317+j*.179;
    turn('glaze',j%2?'#384943':'#6d3a22',x,1,-.313,
      [[0,.066,.44],[.019,.078,.68],[h*.33,.082],[h*.51,.08],[h*.61,.071],[h*.68,.055,.77],
       [h*.73,.036],[h*.81,.03],[h,.029],[h+.008,.04],[h+.015,.04]],21,0,'lip');
    turn('wood',1.12,x,1+h,-.313,[[0,.022],[.046,.023],[.05,.021]],10);
    // Broken tide marks and pools of dried ink on this plank only. They stop
    // at the join, and are dark beneath the foot of the actual bottle.
    const rim=(a,r)=>[x+r*Math.cos(a),1.00084,-.313+Math.min(.078,r*Math.sin(a))];
    for(let i=0;i<29;i++) {
      const a=i*TAU/29,b=(i+1)*TAU/29;
      if(Math.sin(a)>.9 || Math.sin(b)>.9)continue;
      const w=.076+.011*Math.sin(j+i*4.613)**4;
      face('pottery','#5a352a',[rim(b,.059),rim(b,w),rim(a,w),rim(a,.059)],[.16,.92,.84,.14]);
    }
    for(let i=0;i<4;i++) {
      const h=.005+.011*Math.sin(i*6.85+j*7.13)**6;
      const u=x+.061*Math.cos(i+j*1.71),v=-.277+.051*Math.sin(i*3.17+j);
      if(v+h>-.226||v-h<-.524)continue;
      face('pottery','#382c27',Array.from({length:8},(_,k)=>[u+h*Math.cos(k*TAU/8),1.0011,v-h*.68*Math.sin(k*TAU/8)]));
    }
  }
  turn('brass','#957240',.515,1.0005,-.267,[[0,.091,.42],[.006,.095,.67],[.013,.094,.921],
    [.017,.085,.67],[.027,.084,1.16],[.164,.074],[.172,.073,.52],[.179,.081,1],
    [.184,.082],[.19,.078],[.19,.073,.64],[.177,.068,.28],[.059,.069,.061]],38);
  for(let j=0;j<5;j++) {
    const x=.393+.069*j,h=1.352+rand(0,.115),z=-.311+.019*j;
    if(j%2) {
      // Different lengths of cut reed with a sharpened tip and dark ferrule.
      const start=[.515,1.101,-.267],end=[x,h,z];
      const rest=end.map((v,k)=>v+(v-start[k])*.083);
      beam('wood',.91,start,end,.012,.012,.004);
      beam('brass','#5b4035',end,rest,.012,.012,.004);
      beam('pottery','#453834',rest,rest.map((v,k)=>v+(v-start[k])*.049),.006);
      continue;
    }
    // Split vanes, stripped shaft, worn tips. Both sides are actual surfaces
    // with different fibres, visible through the rear glazing from the quay.
    const shaft=t=>[.515+(x-.515)*t+.016*Math.sin(3.7*t+j)*t,1.09+t*(h-1.09),-.267+(z+.267)*t+.033*t*t];
    const azimuth=[.57,0,-.579,0,-1.18][j];
    for(let i=0;i<8;i++)beam('pottery','#c8b181',shaft(i*.155),shaft((i+1)*.155),.0055-.0005*i);
    for(const side of BOTH) {
      const edge=(t,span)=>{
        const [u,v,w]=shaft(t+.166*span*Math.min(.86,1.24-t));
        const vane=Math.sin(Math.PI*(t-.479)/.761)**.63;
        const width=side*span*vane*(side>0?.033:.022);
        const angle=azimuth+1.13*(t-.84)+.29*Math.sin(6.72*t+j);
        // A feather has a cupped cross-section. Its outer barbs wrap away
        // from the rachis and twist gradually along the shaft.
        const bow=(.012*Math.sin(2.24*span)-.018*span*span)*vane;
        return [u+width*Math.cos(angle)-bow*Math.sin(angle),v,
          w+width*Math.sin(angle)+bow*Math.cos(angle)];
      };
      const dye=j===2?'#805e47':j===0?'#b4a78b':'#d4c9ad';
      const strips=24,step=.756/strips;
      for(let i=0;i<strips;i++) {
        const t=.48+step*i,splinter=Math.sin(i*6.95+j+side)*.5+.5;
        const f=.97-.169*splinter**8+.037*Math.sin(i*32.71+side);
        const b=t+step*(.981-.136*splinter**11);
        const a=.81+.128*Math.cos(i*4.58+side*7.23);
        const inner=edge(t,0),next=edge(b,0),mid=edge(t,.47),rib=edge(b,.47);
        const blade=(q,shades)=>{
          face('pottery',dye,q,shades);
          face('pottery',dye,q.reverse(),shades.reverse().map(v=>v*.73));
        };
        blade([inner,mid,rib,next],[.52,a,.9,.5]);
        blade([mid,edge(t,f),edge(b,.926+.059*Math.sin(3.16*i+j)),rib],[a,1.04,.82,.9]);
        if(splinter>.82) {
          const q=[edge(t,.67),edge(t-.00057,1.041),edge(t+.004,.88)];
          blade(q,[.62,1.14,.87]);
        }
      }
      for(let i=0;i<6;i++) {
        const t=.447+i*.018,a=azimuth+Math.sin(i*9.71+side);
        const q=shaft(t),[u,v,w]=shaft(t+.056);
        const p=[u+side*.014*Math.cos(a),v+.009*Math.sin(i),w+side*.014*Math.sin(a)];
        const fiber=[q,p,shaft(t+.013)];
        face('pottery',dye,fiber,[.58,1,.76]);
        face('pottery',dye,fiber.reverse(),[.61,.92,.52]);
      }
    }
  }
}

function flame(m,x,y,z,index) {
  const height=[.061,.078,.066][index],lean=[.008,.011,-.006][index];
  // A white wick and its incandescent vapour occupy different volumes.
  // The mantle is additive and loses optical thickness at grazing angles.
  const rings=[
    [0,.004,0,[.089,.084,.154]],
    [.08,.009,.02,[.35,.22,.23]],
    [.21,.015,-.06,[2.4,.66,.071]],
    [.36,.016,.09,[5.2,1.84,.36]],
    [.56,.012,.31,[3.1,.99,.18]],
    [.79,.008,.51,[1.36,.29,.036]],
    [1,.0004,1,[.004,.001,0]],
  ];
  const sample=([t,r,bend],i)=>{
    const a=i*TAU/10,drift=Math.sin(index+5*t);
    const pt=[x+lean*bend+r*Math.cos(a),y+t*height,z+.003*drift*t-r*.91*Math.sin(a)];
    return {pt,n:[Math.cos(a),0,-Math.sin(a)]};
  };
  m.flicker(y,index*1.82,()=>{
    for(let j=1;j<rings.length;j++) for(let i=0;i<10;i++) {
      const a=rings[j-1],b=rings[j];
      const q=[sample(a,i),sample(a,i+1),sample(b,i+1),sample(b,i)];
      m.curvedFace('ember',1,q.map(k=>k.pt),q.map(k=>k.n),[a[3],a[3],b[3],b[3]]);
    }
  },'ember');
  m.flicker(y,index*1.82,()=>m.turn('lit',[5.2,2.88,.94],x,y,z,
    [[0,.0012,.027],[.009,.0037,.26],[.017,.0056,.94],[.023,.0041,1],[.033,.0006,.21]],7,0,false));
}

function ledgers(m) {
  // Width, depth, thickness, cover, paper, offset and binding bands.
  const books=[
    [.424,.321,.077,'#472820','#bda477',.949,.15,-.08,[.162,.072]],
    [.383,.283,.041,'#405351','#dcc498',.984,.143,.252,[.154]],
    [.402,.305,.071,'#683e2d','#c7ac82',.944,.169,.024,[.169,.131]],
    [.342,.248,.052,'#50372b','#d4b882',.901,.182,-.422,[.104]],
  ];
  let base=1.001;
  books.forEach(([w,d,h,cover,paper,x,z,yaw,bands],index)=>{
    m.at(x,base+h/2,z,yaw+m.rand(-.025,.025),()=>{
      const half=w/2, spine=d/2-.014, edge=half-.009, pages=h/2-.006;
      for(const s of BOTH) m.box('pottery',cover,0,s*(h/2-.003),0,w,.006,d,.002);
      // Each signature is the paper surface itself. No subpixel lines
      // floating over the page block when viewed at a grazing angle.
      const signatures=Math.max(8,Math.floor(pages*683));
      const hash=i=>Math.sin(i*74.931+index*137.457+Math.sin(i*97.341));
      const trim=(s,v,u)=>s*(edge+.00109*Math.sin(v*821+index)+.00072*Math.cos(v*2057+u)+.0037*Math.cos(v*53+index)+.00113*Math.sin(u*3.81+v*133));
      const seam=k=>pages*(2*(k+(k>0&&k<signatures?.377*hash(k):0))/signatures-1);
      for(const s of BOTH) {
        const cut=(u,k)=>{
          const v=seam(k),relative=v/pages;
          const wrinkle=(1-relative*relative)*(.0012*hash(k+3)*(1-u*u)+.0017*u*Math.cos(v*64+index));
          return [trim(s,v,u),v+wrinkle,u*s*spine];
        };
        for(let k=0;k<signatures;k++) {
          const tone=(.927+.131*hash(k+12))*(1-.36*(seam(k)/pages)**4);
          // Shade the deckled cut with the broad fore-edge normal rather than
          // catching a separate highlight on every paper-thin ridge.
          const tilt=.094*hash(k)+.133*seam(k)/pages;
          const n=[s*Math.sqrt(1-tilt*tilt),tilt,0];
          for(let j=-1;j<1;j++) {
            const u=j,v=u+1;
            const q=[cut(u,k),cut(u,k+1),cut(v,k+1),cut(v,k)];
            const foxing=(t,i)=>tone*(.97-.15*t*t-.126*Math.exp(-((t-.44)**2*9+(i/signatures-.63)**2*22))+
              .029*hash(i+t*43));
            m.curvedFace('pottery',paper,q,[n,n,n,n],
              [foxing(u,k),foxing(u,k+1),foxing(v,k+1),foxing(v,k)],
              ([,y,z])=>[z*.68+index,y*2.79+.0065*Math.sin(z*16+index)]);
          }
        }
      }
      for(let k=0;k<signatures;k++) {
        const y=seam(k),high=seam(k+1);
        const fore=(s,v)=>[trim(s,v,-s),v,-spine];
        m.face('pottery',paper,[fore(-1,y),fore(-1,high),fore(1,high),fore(1,y)],[.54,.87,.97,.66]);
      }
      if(index===0||index===2) {
        // Folded scraps of paper, caught between signatures.
        for(let i=0;i<3;i++) {
          const z=-spine*.72+.038*i+.021*hash(i);
          const lift=.0071*hash(i+11),h=pages*.56*hash(i+14);
          const p=(t,k)=>[-edge-t*(.034+.018*hash(i)+.011*k),
            h+lift*t*t+.002*k*t,z+.021*k+.008*t];
          const q=[p(0,0),p(1,0),p(1,1),p(0,1)];
          m.face('pottery','#c7b48b',q,[.31,.92,.98,.33]);
          m.face('pottery','#b89f74',q.reverse(),[.27,.77,.88,.39]);
        }
      }
      // Convex leather back with raised bands following the sewn sections.
      const arc=(i,x,extra=0)=>{
        const a=i*Math.PI/8-Math.PI/2;
        return [x,(h/2-.004)*Math.sin(a),spine+(.021+extra)*Math.cos(a)];
      };
      const normal=i=>{
        const a=i*Math.PI/8-Math.PI/2, y=.021*Math.sin(a), z=(h/2-.004)*Math.cos(a);
        const length=Math.hypot(y,z);
        return [0,y/length,z/length];
      };
      const band=(u,v,extra,slot,shade)=>{
        for(let j=0;j<8;j++) {
          m.curvedFace(slot,shade,[arc(j,u,extra),arc(j,v,extra),arc(j+1,v,extra),arc(j+1,u,extra)],
            [normal(j),normal(j),normal(j+1),normal(j+1)],[.87,.98,.98,.87]);
        }
      };
      band(-half,half,0,'pottery',cover);
      for(const side of BOTH) {
        const cap=Array.from({length:9},(_,i)=>arc(i,half*side));
        m.face('pottery',cover,side<0?cap:cap.reverse());
        for(const pos of bands) band(side*pos-.004,side*pos+.004,.0024,'brass','#bf9651');
        // Corners polished through to the lighter leather grain.
        const x=side*(half+.0006), y=h/2-.006, worn=[.048,.017,.065,.032][index];
        m.face('pottery','#ad7645',[[x,y,spine*side],[x,y+.003,spine*side],[x,y+.002,side*(spine-worn)]].reverse());
        const top=h/2+.0005;
        const scuff=[[x,top,spine],[x,top,spine-worn],[x-side*worn*.34,top,spine]];
        m.face('pottery','#98643b',side>0?scuff:scuff.reverse());
      }
      if(index===2 || index===0) {
        m.box('pottery','#362321',0,0,spine+.021,.103,.03,.004,.001);
        for(const y of [-.012,.012]) m.box('brass','#c59851',0,y,spine+.023,.097,.002,.002);
      }
      if(index===2) {
        const strip=(i,j)=>{
          const t=i/17,angle=.65*Math.sin(t*3.51)+.17*t;
          const width=.0097*j;
          const fray=i===17?.007*Math.cos(j*131.097):0;
          const x=-edge-.029*Math.sin(Math.min(1,t*4.9)*1.57)-.008*Math.sin(7.32*t);
          return [x+width*Math.sin(angle),.007-.069*t**1.55+fray,
            .059-.039*t+.009*Math.sin(t*5.87)+width*Math.cos(angle)];
        };
        for(let i=0;i<17;i++)for(let j=0;j<5;j++) {
          const a=j*.4-1,b=a+.4;
          const q=[strip(i,a),strip(i+1,a),strip(i+1,b),strip(i,b)];
          const tone=j===4||j===0?'#b57242':'#883225';
          m.face('pottery',tone,q,[.63,.82,.93,.74]);
          m.face('pottery',tone,q.reverse(),[.61,.77,.69,.56]);
        }
      }
      if(index===3) {
        // A reading slip bows off the top cover and bends over its fore-edge.
        const rows=[[-.181,-.019],[-.148,.005],[-.092,.014],[-.032,.009],[.013,0],[.089,.002]];
        const note=([z,lift],s)=>[s*.096+.29*z,h/2+.0005+lift+(s+1)*.0009,z-.011*s];
        for(let i=1;i<rows.length;i++) {
          const a=rows[i-1],b=rows[i],q=[note(a,-1),note(b,-1),note(b,1),note(a,1)];
          m.face('pottery','#e0c48c',q,[.84,1,.96,.89]);
          m.face('pottery','#ac9168',q.reverse(),[.58,.79,.71,.54]);
        }
        for(let k=0;k<7;k++) {
          const z=.024+k*.008;
          const line=(u,s)=>[s+.29*u,h/2+.0026+.002*(u-.013)/.076+.0093*s,u-.1146*s];
          const right=.049+.023*Math.sin(k*4.6);
          for(let j=0;j<15;j++) {
            const stroke=j+15*k;
            if(hash(stroke)<-.77)continue;
            const x=-.072+(right+.072)*j/15,end=x+.006+.0027*hash(stroke+51);
            const baseline=z+.0014*hash(stroke+22),rise=.0031*hash(stroke+17);
            m.face('pottery','#5e3d2b',[line(baseline,x),line(baseline+.002,x),
              line(baseline+rise+.001,end),line(baseline+rise,end)]);
          }
        }
      }
    });
    base+=h;
  });
}

function bench(m) {
  const {at,box,beam,turn,rand}=m;
  at(-2.21,0,0,Math.PI/2,()=>{
    for(const side of BOTH) {
      for(const s of BOTH) box('wood',.94,side*1.44,.47,s*.391,.154,.84,.16,.023,.57);
      box('wood',.85,side*1.44,.29,0,.109,.12,.96,.013);
      box('wood',.78,0,.795,.39*side,3.16,.164,.14,.012);
      beam('wood',.96,[side*1.44,.3,0],[side*.92,.81,0],.098,.12,.012);
    }
    box('wood',.92,0,.29,0,3.19,.13,.125,.012);
    for(let j=0;j<5;j++) deskPlank(m,(j-2)*.216,rand(.81,1.14));
    for(let j=0;j<3;j++) {
      const x=-.98-j*.15, height=[.128,.192,.272][j];
      const r=[.042,.039,.044][j];
      turn('brass','#be8b50',x,1,.29,[[0,.08],[.02,.08],[.058,.033],[.081,.068]],17,0,true,true);
      const wax=['#ecd6a9','#c5aa74','#ecdcb8'][j];
      turn('pottery',wax,x,1.08,.29,[[0,r+.003,.58],[height-.017,r],[height,r+.002],
        [height+.006,r-.009],[height-.008,.027]],17,.82*j,true,true);
      // Channels leave a thicker droplet at the freeze line. Offset
      // neighbouring runs to keep them coalesced in the upper pool.
      const runs=[[-1.1,.2,.38],[1.46,2.51],[.02,.49,2.04,2.19]][j];
      for(const [k,a] of runs.entries()){
        const len=height*(.47+.32*Math.sin(2.71*j+4.19*k+.081));
        const d=.005+.002*Math.sin(2.77*j+1.353*k);
        const dx=(r-.001)*Math.cos(a),dz=(r-.001)*Math.sin(a);
        turn('pottery',wax,x+dx,1.08+height,.29+dz,
          [[-len,.0012],[-len+.004,d],[-len*.64,d*.59],[-.006,d*1.48]],6,a,true,true);
      }
      turn('lit',[.88,.482,.157],x,1.08+height,.29,[[-.006,.025],[-.001,.024]],12);
      beam('pottery','#413126',[x,1.077+height,.29],[x+.003,1.099+height,.29],.005);
      flame(m,x+.003,1.094+height,.29,j);
    }
    // The three small flames illuminate the chart together. Their combined
    // centre of light is inside the cluster and below the hanging lamp.
    const [x,y,z]=m.place([-1.127,1.322,.29]);
    m.localEmitters.push({x,y,z,color:'#ffae56',intensity:1.37,distance:1.69,dayGain:.88,near:.076});
    tea(m,1.393,1.0005,-.187);
    ledgers(m);
    chart(m);
  });
  m.block(-2.77,-1.65,-1.67,1.67);
  at(-3.173,0,.61,.176,()=>{
    turn('wood',1.09,0,.597,0,[[-.06,.244],[0,.263],[.025,.251]],14);
    for(const s of BOTH) for (const t of BOTH)
      beam('wood',.9,[s*.195,.054,t*.191],[s*.132,.554,t*.132],.065,.065,.014,.49);
    box('wood',.82,0,.218,0,.338,.045,.042);
  });
  m.block(-3.463,-2.9,.32,.9);
}

// Unequal courses laid over a mortar bed. Each stone has a scooped inner
// face, a setback on its arris and an independently worn exposed rim.
function jamb(m,side) {
  const levels=side<0?[.185,.419,.692,.913,1.244]:[.185,.361,.628,.876,1.066,1.244];
  m.box('stone',.23,side*.792,.708,.171,.347,1.096,.729);
  const course=(j,k)=>levels[j]+.009*Math.sin(3.86*k+j*4.13+side);
  for(let j=0;j<levels.length-1;j++) {
    const seed=side*7.64+j*41.23;
    const ring=k=>{
      const end=k===3,nibble=end?.013+.008*Math.sin(seed*2.49):0;
      const lo=course(j,k)+.002+nibble,hi=course(j+1,k)-.002-nibble;
      const x=.582+.012*Math.cos(seed+4.71*k)+nibble;
      const w=.981+.009*Math.sin(seed*4.74+k)-nibble;
      const a=.009+.008*Math.sin(seed+3.8*k),b=.014+.009*Math.cos(seed*3.89+k);
      const lip=.616+.011*Math.sin(6.57*seed)+.015*Math.sin(3.42*seed);
      const z=[-.205,.229+.051*Math.sin(seed),lip-.031,lip][k];
      return [[x+a,lo],[w-b,lo],[w,lo+b],[w,hi-a],[w-a,hi],[x+b,hi],[x,hi-b],[x,lo+a]]
        .map(([u,v],i)=>[side*u,v,z+(k===2?.009*Math.sin(8.43*i+seed):0)]);
    };
    const emit=(points,weights,uvAt=([x,y])=>[x+seed*.13,y])=>{
      if(side<0){points.reverse();weights.reverse();}
      m.face('ashlar',.79+.15*Math.sin(seed),points,weights,0,uvAt);
    };
    const colour=([x,y,z])=>{
      const inner=Math.max(0,1-(Math.abs(x)-.56)*4.8);
      const soot=inner*(.29+.33*y+.23*Math.cos(y*8+z*7.47+seed));
      return Math.max(.14,1-soot*(1-.66*Math.max(0,z*1.6)));
    };
    const rows=[ring(0),ring(1),ring(2),ring(3)];
    for(let k=0;k<3;k++)for(let i=0;i<8;i++) {
      const a=rows[k],b=rows[k+1],n=(i+1)%8;
      const points=[a[i],a[n],b[n],b[i]];
      const wear=(i===0||i===4)?.57:1;
      const grain=i===0||i===4?([x,,z])=>[x+seed*.13,z]:([,y,z])=>[z+seed*.13,y];
      emit(points,points.map(p=>colour(p)*wear),grain);
    }
    emit(rows[0].slice().reverse(),Array(8).fill(.38));
    emit(rows[3],rows[3].map(colour));
  }
}

// The right half of the reading room has a masonry stove, open at the front.
// Its light is inside the bowl of coals, so it can also be found by a camera
// looking back from the window. The hood and cheeks close off the firebox.
function hearth(m) {
  const {box,beam,turn,face}=m;
  box('stone',.68,0,.116,.297,2.006,.134,1.146,.02);
  // The fireback is a second skin in front of the black mortar bed.
  // Stagger the joints and leave an asymmetric soot fan above the grate.
  box('stone',.053,0,.808,-.191,1.711,1.26,.154);
  for(let i=0;i<5;i++) {
    const cuts=i%2?[-.855,-.32,.272,.855]:[-.855,.052,.855];
    for(let j=1;j<cuts.length;j++){
      const l=cuts[j-1]+.003,r=cuts[j]-.004;
      const b=.181+i*.252,t=b+.245;
      const z=-.103+.003*Math.cos(7.52*i+2.1*j);
      const tint=[.149,.291,.305,.222,.124][i]*(1+.105*Math.sin(4.23*j+i));
      const corners=(d,h)=>[[l+d,b+d,h],[r-d,b+d,h],[r-d,t-d,h],[l+d,t-d,h]];
      const front=corners(.005,z),back=corners(0,-.116);
      const weight=front.map(([x,y])=>{
        const plume=(x+.137-.081*y)*1.84;
        return 1-.79*Math.exp(-plume*plume)*Math.min(1,y*y);
      });
      const uv=([x,y])=>[x+1.47*i,y+.73*j];
      face('stone',tint,front,weight,0,uv);
      for(let k=0;k<4;k++){
        const n=(k+1)%4;
        face('stone',tint,[back[k],back[n],front[n],front[k]],
          [.34,.29,weight[n],weight[k]],0,uv);
      }
    }
  }
  box('stone',.19,0,.204,.246,1.301,.064,.68);
  for(const s of BOTH) {
    jamb(m,s);
    box('stone',.73,s*.783,1.314,.242,.442,.164,.945,.021);
    box('stone',.61,s*.783,.248,.251,.453,.132,.944,.01);
    box('pottery','#342822',s*.336,.306,.259,.053,.144,.563);
    // Sample the meridian of the cast finial as well as its azimuth.
    // A smooth normal alone leaves a straight chord above the shoulder.
    const crown=Array.from({length:10},(_,i)=>{
      const a=-.84+i*.249;
      return [.244+.045*Math.sin(a),.042*Math.cos(a),.93+.07*Math.cos(a)];
    });
    turn('brass','#50433d',s*.336,.236,.526,[[0,.054,.38],[.016,.061],[.026,.058],
      [.033,.043],[.189,.023],[.198,.039],...crown],22,0,'lip',true);
  }
  box('stone',.62,0,1.465,.211,1.959,.221,.902,.022);
  box('stone',.78,0,1.619,.233,2.025,.115,1.012,.023);
  m.slab('wall','#aa9073',[[-.922,1.674],[.922,1.674],[.461,2.932],[-.461,2.932]],.044,.568);
  box('ashlar',.84,0,3.306,.017,.922,.804,.539,.018);
  for(let j=0;j<7;j++) {
    const a=(j-3)*.159,b=.4+.067*Math.sin(j*1.85);
    box('ashlar',.84-j%3*.056,a,1.41,.667,.155,.23,.065,.011,.48);
  }
  // A loose layer of ash below the grate. Bright gaps between the clinker
  // carry the glow all the way down to the hearth instead of levitating.
  const bed=(i,j)=>{
    const edge=Math.min(1,(13-j)*.39,(21-Math.abs(21-i))*.38);
    const n=Math.sin(i*7.134+j*23.7+Math.cos(j*31+i*17));
    const fold=Math.cos(i*.61+j*.72+Math.sin(j*1.31-i*.47)+1.48*n);
    const age=.5+.48*Math.cos(i*13.814+j*8.791+2.93*Math.sin(i*2.5-j*.86));
    const heat=(.439+.28*n+.15*fold+.118*Math.sin(age*11.12+i))*edge;
    const ash=(1-heat)*age*.091;
    const p=[(i-21)*.02629+.009*n,.238+(.037+.021*fold+.016*n+.009*age)*edge,
      .071+.03923*j*(1.46-.46*j/13)+.008*fold+.005*age];
    return {p,c:[.015+heat**6*1.74+ash,.005+.173*heat**7+ash*.74,.003+ash*.51]};
  };
  for(let i=0;i<42;i++) for(let j=0;j<13;j++) {
    const q=[bed(i,j),bed(i,j+1),bed(i+1,j+1),bed(i+1,j)];
    face('lit',1,q.map(t=>t.p),q.map(t=>t.c));
    if(j===12) {
      const b=q[1],c=q[2];
      const foot=t=>[t.p[0],.234,t.p[2]+.026];
      face('lit',1,[b.p,foot(b),foot(c),c.p],[b.c,.017,.025,c.c]);
    }
  }
  // The bark twists and flakes; on the inside of the split only the portions
  // close to the rising hot gas receive the fluctuating red light.
  for(let j=0;j<4;j++) {
    const cross=j===3,knots=[10,12,18,17][j],sides=[13,13,19,16][j];
    // Bark cracks along the stem. Use a different knot and split for
    // each billet, and keep the inner splinter on the edge of the split.
    const seam=2.37*j+.51;
    const barkAngle=(a,u)=>a+.119*Math.sin(4.7*u+seam)+.067*Math.cos(7*u+3*a-seam);
    const section=(k,i)=>{
      const a=i*TAU/sides,u=(k+(k===knots||!k?0:.185*Math.sin(4.73*k+3*a+j)))/knots;
      const broken=Math.sin(3*a+.7*j)+.54*Math.cos(6*a+j*.671);
      const x=u*(cross?.694:.918)-(cross?.33:.464)+.008*broken*(.19+.77*(2*u-1)**6)
        +(.009*Math.sin(5*a+seam)-.006*Math.cos(2*a+seam))*(u**8-(1-u)**6);
      const b=barkAngle(a,u);
      const knot=Math.exp(-((u-.213-.131*j)**2)*116)*Math.max(0,Math.cos(a-seam))**6;
      const split=Math.max(0,Math.sin(a*2.0+seam+.142*Math.cos(u*11+j)))**18;
      const r=(cross?.063:.078)*(.958+.103*Math.sin(a*3+j)+.17*knot-.18*split
        +.041*Math.cos(14.7*u+a*4+j)+.052*Math.sin(a*5-5*u+seam));
      // Span the back and front billets. The high end used to clear
      // the front log. Seat both ends at the wood-to-wood contact.
      const lift=cross?.549-.018*u:.419+.012*u+.021*Math.sin(4.4*u+2*j);
      return {p:[x,lift+r*Math.sin(b),(cross?.106+.338*u:.084+j*.157+.021*u)+r*Math.cos(b)],
        scorch:(cross?-1:1)*(1+split)};
    };
    const rings=Array.from({length:knots+1},(_,k)=>Array.from({length:sides},(_,i)=>section(k,i)));
    // Central differences follow the actual undercuts at knots and splits.
    // The first and last ring use one-sided tangents, independent of the cap.
    for(let k=0;k<=knots;k++)for(let i=0;i<sides;i++){
      const delta=(a,b)=>a.p.map((v,j)=>v-b.p[j]);
      const [x,y,z]=delta(rings[Math.min(k+1,knots)][i],rings[Math.max(k-1,0)][i]);
      const [u,v,w]=delta(rings[k][(i+1)%sides],rings[k][(i+sides-1)%sides]);
      const n=[y*w-z*v,z*u-x*w,x*v-y*u],len=Math.hypot(...n);
      rings[k][i].n=n.map(q=>q/len);
    }
    for(let i=0;i<sides;i++) {
      const next=(i+1)%sides;
      for(let k=0;k<knots;k++) {
        const corners=[rings[k][i],rings[k+1][i],rings[k+1][next],rings[k][next]];
        const dye=['#64534b','#938b79','#483734','#7a6a61'][j];
        // Char runs along the grain. Share corner values between
        // neighbouring sections so each quad cannot read as a scale.
        const burn=(k,i)=>{
          const t=TAU*i/sides,crack=Math.cos(4*t+j*3.49+.34*Math.sin(k*.39+t)+.28*Math.cos(k*.8-seam));
          const soot=.21+.26*Math.sin(3*t+Math.cos(k*.7+j))+.071*Math.cos(3.41*k+t);
          const fleck=(.622+.184*Math.cos(k*.41+j*4.72+2*t)-.27*soot)*(1-.51*crack**16);
          const coal=fleck*(1.39-.39*Math.abs(rings[k][i].scorch));
          return [coal,coal*.96,coal*.87];
        };
        m.curvedFace('wood',dye,corners.map(v=>v.p),corners.map(v=>v.n),
          [burn(k,i),burn(k+1,i),burn(k+1,next),burn(k,next)],([x,y,z])=>[x*(1.19+j*.21)+j*1.347+.28*y,
            (y-z*.44)*2.69+x*(.19+.084*j)+j*.734],corners.map(v=>v.scorch));
      }
    }
    for(const k of [0,knots]) {
      const ring=rings[k].map(v=>v.p);
      // Burnt end grain. Keep the black core inside the uneven rim,
      // without triangles spanning the entire width of a split.
      if(k)ring.reverse();
      const centre=ring.reduce((p,a)=>p.map((v,i)=>v+a[i]/sides),[0,0,0]);
      const sign=k?-1:1;
      centre[0]+=sign*(j<2?.006:.018);
      const core=j<2?ring:ring.map((p,i)=>{
        const fraction=.69+.085*Math.cos(3.4*i+seam);
        const point=p.map((v,a)=>centre[a]+fraction*(v-centre[a]));
        point[0]+=sign*(.004+.008*Math.sin(3*i+j));
        return point;
      });
      for(let i=0;i<sides;i++){
        const next=(i+1)%sides,p=core[i],q=core[next];
        if(j>=2)face('pottery','#6e564a',[p,ring[i],ring[next],q],
          [.41,.76+.34*Math.cos(i*4.13),.83,.5]);
        const c=(i+5*j)%7===0?.16:.68+.3*Math.cos(2.17*i+seam);
        face('pottery','#493329',[centre,p,q],[.34,c,1.24*c]);
      }
    }
  }
  for(let j=0;j<57;j++) {
    const x=.547*Math.sin(j*5.19),z=.528+.313*(.5+.5*Math.cos(j*2.41));
    const r=.002+.017*Math.sin(j*.963)**2;
    const a=[x-r,.184,z],b=[x+r,.184,z-r*.7],c=[x+r*.63,.184,z+r],d=[x,.186+r*.38,z];
    const dye=['#513b31','#806a58','#b7a596','#302622'][j%4];
    for(const q of [[a,d,b],[b,d,c],[c,d,a]]) face('pottery',dye,q,[.43,1,.59]);
  }
  // White vertices mark the integration domain. Sparks use a low blue channel
  // and move independently in the same dynamic draw.
  // Contain the luminous volume behind the front iron and its knobs.
  // The front plane sits in the gap between the first pair of logs.
  box('ember',1,0,.656,.211,1.072,.898,.292);
  for(let j=1;j<=13;j++) {
    const x=.34*Math.cos(j*4.17),z=.364+.11*Math.sin(j*6.76);
    m.flicker(.476,j*.618,()=>{
      const size=.00176+.00213*Math.sin(j*.84)**2, tilt=Math.sin(2.41*j)*.38;
      const axis=[tilt,.9,-.195], length=Math.hypot(...axis);
      const corner=(i,sign)=>{
        const t=i*TAU/4+j*1.83;
        const n=sign?axis.map(a=>sign*a/length):[Math.cos(t),0,-Math.sin(t)];
        const s=size*(sign?1.28+.45*Math.cos(j):1);
        return {n,p:[x+s*n[0],.481+s*n[1],z+s*n[2]]};
      };
      for(let i=0;i<4;i++)for(const sign of BOTH){
        const q=[corner(i,0),corner(i+1,0),corner(i,sign)];
        if(sign<0)q.reverse();
        m.curvedFace('ember',[3.18,.72,.066],q.map(a=>a.p),q.map(a=>a.n),[.81,1,.79]);
      }
    },'ember',.541+.173*Math.sin(j*1.71));
  }
  // Offset the light toward the left fork, above the grate and away from
  // the polished centreline of the metalwork.
  const [x,y,z]=m.place([-.212,.601,.234]);
  m.lights.push({x,y,z,color:'#ff9c48',intensity:5.33,distance:4.8,dayGain:.89,firebox:true});
  // Brush, rake and long-handled iron shovel hung from the mantel.
  for(let j=0;j<3;j++) {
    const x=.669+j*.108;
    beam('brass','#604634',[x,1.566,.716],[x,1.566,.851],.026,.026,.005);
    m.arch('brass','#9e6f46',x,1.514,.811,.041,.059,.01,.014,16,0,TAU);
    beam('brass','#4d4034',[x,.537+j*.089,.81],[x,1.46,.811],.017,.017,.005);
    box('wood',.84,x,1.335,.811,.034,.234,.034,.005);
  }
  m.slab('brass','#68554b',[[.611,.349],[.727,.349],[.708,.548],[.628,.548]],.81,.017);
  box('brass','#675748',.78,.625,.805,.028,.029,.156);
  for(let i=0;i<8;i++) {
    const x=.848+.009*i;
    beam('pottery',i%2?'#78604a':'#584337',[x,.627,.812],[x-.006,.49+.013*Math.cos(i*3),.82],.01,.044);
  }
  box('wood',.61,.884,.673,.811,.08,.105,.039);
}

function cabinet(m) {
  const {box,rand,at,turn}=m;
  const colors=['#64362b','#7e532c','#4b3431','#4a5543','#354a4e','#6e3d29'];
  at(3.4,0,0,-Math.PI/2,()=>{
    at(1.135,0,0,0,()=>hearth(m));
    box('plank',.47,-1.09,1.51,-.27,2.298,2.92,.108,.014);
    for(const k of [-1,0]) box('wood',.77,k*2.18,1.51,0,.134,2.91,.53,.018,.63);
    for(let j=0;j<=5;j++) box('wood',.96,-1.09,.175+.542*j,0,2.246,.077,.56,.012);
    for(let row=0;row<5;row++) {
      const y=.214+row*.542;
      const x0=-2.095;
      if(row%3===1) {
        for(let i=0;i<5;i++) {
          const h=rand(.26,.39);
          if(i===1 || (i===4 && row===4)) continue;
          const x=x0+.213+i*.39;
          const r=.091+.033*Math.cos(i*4.31+row);
          turn('glaze',colors[i],x,y,0,[[0,r*.74,.36],[.018,r*.83],[.056,r],[h*.55,r*.98],
            [h*.69,r*.92],[h*.77,r*.76],[h*.83,r*.48],[h*.88,.038],[h-.017,.038],
            [h-.012,.046],[h,.045]],15,0,'lip');
          turn('wood',1.09,x,y+h,0,[[0,.032],[.019,.036],[.023,.033]],8,0,'lip');
        }
      } else {
        let x=x0;
        for(let book=0;book<19 && x<x0+1.81;book++) {
          const w=rand(.067,.149),h=rand(.247,.432),z=rand(0,.046);
          const dye=colors[Math.floor(rand(0,6))],lettered=rand()>.3;
          // Some volumes are on the worktable. Leave different gaps on
          // each shelf, preserving the order and widths of the remaining set.
          if((book+row*3)%6<2){x+=w;continue}
          box('pottery',dye,x+w/2,y+h/2,z,w-.006,h,.326,book%4===0?.009:0,.48);
          if(lettered) {
            const l=x+.008,r=x+w-.008,t=y+h-.062,u=z+.164;
            for(const b of [t-.016,y+.037]) {
              m.face('brass','#ba8d57',[[l,b,u],[r,b,u],[r,b+.013,u],[l,b+.013,u]],[.55,.79,1,.9]);
            }
            const paper=book%4===2?'#bfa173':'#382a24';
            m.face('pottery',paper,[[l,t-.104,u],[r,t-.104,u],[r,t-.028,u],[l,t-.028,u]],[.41,.64,.93,.81]);
            for(let i=0;i<2+book%2;i++) {
              const a=l+.007,b=r-.009-.004*Math.sin(i*7+book),c=t-.045-.012*i;
              m.face('brass',paper==='#382a24'?'#b27f4b':'#533d2c',
                [[a,c,u+.001],[b,c,u+.001],[b,c+.002,u+.001],[a,c+.002,u+.001]]);
            }
          }
          x+=w;
        }
      }
    }
    box('wood',.96,-1.09,2.988,0,2.402,.14,.69,.026);
    for(const i of [-1,0]) {
      const x=i*2.18;
      box('wood',1.08,x,1.536,.296,.071,2.863,.059,.014,.65);
      for(const y of [.24,2.804]) box('wood',1.1,x,y,.299,.173,.136,.107,.023);
    }
  });
  m.block(3.04,3.76,-2.37,2.37);
  m.block(2.53,3.04,.132,2.138);
}

export function furnishWorkshop(m) {
  const {box,beam,face,rand}=m;
  // Centre walkway, darker wall margins and contact areas below furniture.
  box('plank',.38,0,.013,0,7.6,.026,7.65);
  for(let i=0;i<32;i++) {
    const x0=(i-16)*.235, x1=x0+.235;
    const color=rand(.91,1.03);
    const ao=(x,z)=>Math.min(1,.53+(3.76-Math.abs(x))*.75,.58+(3.85-Math.abs(z))*.77,
      .38+Math.max(0,2.67-x,Math.abs(z-1.135)-.94)*1.08,
      .46+Math.max(0,3.15-x,Math.abs(z+1.09)-1.08)*1.17,
      .52+Math.max(0,Math.abs(x+2.21)-.21,Math.abs(z)-1.45)*1.04);
    // Along a continuous board the joints between floorboards do not
    // change. Keep stations at the rug, workbench, walls and threshold.
    const marks=Math.abs(x0)>1.92?[-3.825,-1.453,.081,1.482,3.825]
      :[-3.825,-2.917,-1.453,.081,1.482,2.917,3.825];
    for(let j=1;j<marks.length;j++) {
      const a=marks[j-1],b=marks[j];
      const finish=(x,z)=>{
        const track=x-.237*Math.sin(z*1.197);
        const lane=Math.exp(-track*track*1.86);
        const stain=Math.exp(-((z-3.75)**2)*.97-track*track*2.94);
        const scuff=Math.cos(17*x+1.32*z)*.031;
        return ao(x,z)*(.81+.286*lane+scuff-.33*stain+.04*Math.sin(i*2.78+z*.4)+.08*Math.cos(z*1.37+i*.8));
      };
      const uv=([x,,z])=>[z+.17*Math.sin(4.76*i),x+.21*Math.cos(6.71*i)];
      const point=(x,z)=>{
        const high=.05+.0022*Math.sin(i*7.56+z*1.21)*Math.min(1,Math.abs(x)*2);
        return [x,high,z];
      };
      const left=x0+(x0===0?0:.0031),right=x1-(x1===0?0:.0031);
      const p=point(left,a),q=point(left,b),r=point(right,b),s=point(right,a);
      face('plank',color,[p,q,r,s],[finish(x0,a),finish(x0,b),finish(x1,b),finish(x1,a)],0,uv);
      if(x0!==0) face('plank',color,[[x0,.046,a],[x0,.046,b],q,p],
        [.13,.14,.61*finish(x0,b),.75*finish(x0,a)],0,uv);
      if(x1!==0) face('plank',color,[s,r,[x1,.046,b],[x1,.046,a]],
        [.67*finish(x1,a),.74*finish(x1,b),.14,.15],0,uv);
    }
  }
  box('plank',.61,0,4,0,7.58,.138,6.95);
  for(let i=-3;i<=3;i++) {
    const z=i*1.055;
    box('wood',.85,0,3.824,z,7.56,.225,.22,.027);
    for(const side of BOTH) {
      if(i%2!==0) {
        box('wood',.83,side*3.669,1.95,z,.249,3.81,.236,.026,.54);
        beam('wood',.94,[side*3.65,2.88,z],[side*2.8,3.79,z],.173,.188,.021);
      }
    }
  }
  for(const sign of BOTH) {
    box('wood',.87,sign*3.724,.82,0,.12,.16,6.93,.021);
    box('wood',.71,sign*3.716,.154,0,.133,.19,6.93,.014);
    box('wood',.74,sign*1.44,1.56,3.476,.231,3.104,.19,.02);
    const drop=sign>0?.089:0,depth=sign>0?4.34:4.28;
    // The back plate beds into the timber above the spring line.
    const x=1.83*sign;
    box('brass','#49382d',x,3.183,3.839,.124,.49,.058);
    for(const y of [2.993,3.383])box('brass','#a98755',x,y,3.874,.036,.036,.026);
    beam('brass','#564331',[x,3.32,3.84],[x,3.32,depth+.037],.052);
    beam('brass','#624b36',[x,3.05,3.849],[x,3.315,depth-.08],.041);
    beam('brass','#55402e',[1.83*sign,3.32,depth],[1.83*sign,2.902-drop,depth],.03);
    lantern(m,sign*1.83,2.55-drop,depth,sign>0?3.27:4.5);
  }
  beam('metal',.8,[-1.84,3.89,0],[-1.84,2.62,0],.036);
  lantern(m,-1.84,2.25,0,13);
  rearWindow(m);
  openDoors(m);
  wovenRunner(m);
  bench(m);
  cabinet(m);
}
