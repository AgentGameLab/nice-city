import { BOTH, TAU } from './architecture-mesh.js';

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
    [.114,.099],[.127,.093],[.129,.087,1.22],[.077,.079,.48]],18,0,false);
  m.turn('glaze','#6c351c',x,y,z,[[.078,.081,.48],[.089,.082,.76]],18);
  m.turn('brass','#ba7d41',x,y,z,[[.109,.098],[.113,.1]],18,0,false);
  const handle=a=>[x+.084+.051*Math.sin(a),y+.074+.042*Math.cos(a),z];
  for(let i=0;i<9;i++) m.beam('glaze',glaze,handle(i*.38),handle((i+1)*.38),.014);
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
  const brass='#b27b3a';
  turn('brass',brass,x,y,z,[[-.37,.035],[-.29,.084],[-.26,.21],[-.2,.21],[-.18,.143]],8);
  turn('lit',[2.8,1.23,.38],x,y,z,[[-.18,.134,.19],[-.09,.157,.63],[.043,.185,1.2],[.122,.191,.78],[.19,.186,.31]],8);
  turn('brass',brass,x,y,z,[[-.12,.152],[-.103,.16]],8,0,false);
  for(let i=0;i<8;i++) {
    const dx=Math.sin(i*TAU/8),dz=Math.cos(i*TAU/8);
    beam('metal',.58,[x+.15*dx,y-.22,z+.15*dz],[x+.214*dx,y+.21,z+.214*dz],.023);
  }
  turn('brass',brass,x,y,z,[[.16,.21],[.21,.244],[.31,.086],[.37,.053]],8);
  m.lights.push({x,y,z,color:'#ffac58',intensity,distance:6});
}

function doorPull(m,x,side) {
  // A cast loop, worn bright on the lower grip and held by a folded strap.
  const samples=28, section=6;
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
  box('pottery','#42261b',0,.057,(z0+z1)/2,1.732,.014,3.552,.004);
  for(let i=0;i<8;i++) {
    const x=.21625*i-.865, u=x+.21625;
    face('wool',1,[[x,.065,z0],[x,.065,z1],[u,.065,z1],[u,.065,z0]],
      [.84,.96,1,.94],0,([a,,b])=>[a+.865,b-z0]);
  }
  for(const z of [z0,z1]) for(let i=0;i<76;i++) {
    const x=i*1.72/76-.85, len=rand(.051,.098);
    // The free ends droop onto the boards. Only the top of the weave shows.
    const d=Math.sign(z),tip=x+.009*Math.sin(i*2.1);
    const thread=(u,h,v,w)=>[[u-d*w,h,z+d*v],[u+d*w,h,z+d*v]];
    const [a,b]=thread(x,.062,0,.0065), [c,e]=thread(x,.06,len*.53,.006);
    const [f,g]=thread(tip,.051,len,.004);
    face('pottery','#b6976d',[a,c,e,b],[.58,1,.89,.51]);
    face('pottery','#b6976d',[c,f,g,e],[1,.64,.54,.89]);
  }
}

function rolledEdge(m,side,r) {
  // The actual sheet winds into a hollow roll. A narrow rim joins both skins,
  // leaving the centre open to the room and the light at the far end.
  const count=41, half=.00032;
  const angle=t=>t*TAU*(side<0?1.22:1.41);
  function p(t,end,skin) {
    const a=angle(t), bend=Math.sin(a*.83+end)*t;
    const radius=r*(1-.34*t+.061*bend)+half*skin;
    return [side*(.509+radius*Math.sin(a)+.003*bend),.005+r-half-radius*Math.cos(a),
      end*(.365-.005*t+.0021*bend)];
  }
  const normal=(t,skin)=>[skin*side*Math.sin(angle(t)),-skin*Math.cos(angle(t)),0];
  for(let i=0;i<count;i++) {
    const a=i/count,b=(i+1)/count;
    for(const skin of BOTH) {
      const q=[p(a,-1,skin),p(b,-1,skin),p(b,1,skin),p(a,1,skin)];
      const n=[normal(a,skin),normal(b,skin),normal(b,skin),normal(a,skin)];
      if(side!==skin) {q.reverse();n.reverse();}
      const fade=(skin>0?1:.63)*(1-a*.46);
      m.curvedFace('pottery','#d5b983',q,n,[fade,fade*.954,fade,fade*.951]);
    }
    for(const end of BOTH) {
      const rim=[p(a,end,1),p(b,end,1),p(b,end,-1),p(a,end,-1)];
      m.face('pottery','#e4cd9d',side===end?rim:rim.reverse(),[1,.94,.86,.83]);
    }
  }
  const cut=[p(1,-1,1),p(1,-1,-1),p(1,1,-1),p(1,1,1)];
  m.face('pottery','#bf9963',side>0?cut:cut.reverse());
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
    if(q.length>=3) m.face('plank',dye,q,q.map(p=>p[3]),0,grain);
  }
}

function chart(m) {
  const {at,beam,face,arch,turn,box,rand}=m;
  const gold='#c39259',ink='#62432c';
  at(chartX,.99614,chartZ,chartYaw,()=>{
    box('pottery','#c9ac74',0,.00468,0,1.018,.00064,.73);
    // A rolled edge, inked soundings and the half-open brass navigator's compass.
    for(const side of BOTH) {
      rolledEdge(m,side,side<0?.019:.034);
      box('pottery',ink,0,.0058,side*.326,.952,.001,.004);
      box('pottery',ink,side*.437,.0058,0,.004,.001,.652);
      for(let k=-14;k<=14;k++) {
        const x=k*.03, z=side*.326, d=side*(k%5?.009:.02);
        face('pottery','#815a34',[[x,.0067,z],[x,.0067,z-d],[x-side*.002,.0067,z-d],[x-side*.002,.0067,z]]);
      }
    }
    for(let i=0;i<16;i++) {
      const a=i*TAU/16, r=i%2?.097:.154;
      const p=(d,k)=>[-.207+Math.sin(k)*d,.007,-.068+Math.cos(k)*d];
      face('pottery',i%2?ink:'#7b3421',[p(.018,a-.88),p(r,a),p(.018,a+.88)]);
    }
    for(const x0 of [-.377,.25]) {
      let x=x0;
      for(let j=0;j<23;j++) {
        const next=x+rand(-.044,.044)+(x0-x)*.17;
        const z=.027*j-.303;
        face('pottery',ink,[[x-.002,.007,z],[next-.002,.007,z+.027],[next+.002,.007,z+.027],[x+.002,.007,z]]);
        x=next;
      }
    }
    // Washed islands and a broken line of bearings in the open chart quadrant.
    for(const [x,z,r] of [[.047,-.155,.066],[.114,-.221,.027],[.074,-.067,.023],[-.108,.18,.043]]) {
      const point=(i,scale)=>{
        const a=i*TAU/17,d=r*scale*(1+.18*Math.sin(3*a+x*27)+.16*Math.cos(7*a));
        return [x+.708*d*Math.sin(a),.0071,z+d*Math.cos(a)];
      };
      for(let i=0;i<17;i++) {
        face('pottery','#8b784c',[[x,.0071,z],point(i,1),point(i+1,1)],[1.14,.84,.88]);
        face('pottery','#5a4936',[point(i,1),point(i,1.08),point(i+1,1.08),point(i+1,1)]);
      }
    }
    for(let i=0;i<31;i++) {
      const x=-.044+.008*i,z=.169-.013*i-.067*Math.sin(i*.187);
      face('pottery','#88391f',[[x-.003,.0076,z],[x,.0076,z+.005],[x+.003,.0076,z],[x,.0076,z-.005]]);
    }
    turn('brass',gold,.115,.007,.16,[[0,.106],[.037,.112],[.049,.106],[.049,.093],[.035,.093]],24,0,false);
    turn('pottery','#313739',.115,.038,.16,[[0,.094],[.007,.094]],24);
    for(let j=0;j<12;j++) {
      const a=j*TAU/12;
      const p=d=>[.115+Math.sin(a)*d,.048,.16+Math.cos(a)*d];
      beam('brass',gold,p(.064),p(.09),.005);
    }
    beam('brass','#e4c774',[.061,.055,.193],[.17,.055,.125],.012);
    arch('brass',gold,.115,.142,.052,.081,.081,.014,.017,20,0,TAU);
    const disc=Array.from({length:20},(_,i)=>[.115+.083*Math.cos(i*TAU/20),.142+.083*Math.sin(i*TAU/20),.049]);
    face('brass','#7e5939',disc);
    face('brass',gold,disc.reverse());
    // Chased compass rose inside the lid, with a tiny domed pivot on the dial.
    const mark=(a,r)=>[.115+Math.cos(a)*r,.142+Math.sin(a)*r,.0503];
    for(let i=0;i<32;i++) {
      const a=i*TAU/32,b=(i+1)*TAU/32;
      face('brass','#cfab69',[mark(a,.059),mark(a,.064),mark(b,.064),mark(b,.059)]);
      if(i%4===0) {
        const tip=mark(a,i%8?.034:.056);
        face('brass','#e3ba6e',[mark(a,0),mark(a-.44,.016),tip],[.84,.62,1]);
        face('brass','#bd8243',[mark(a,0),tip,mark(a+.44,.016)]);
      }
    }
    turn('brass','#d6aa5a',.115,.055,.16,[[0,.011],[.007,.009],[.011,.004]],10);
    turn('brass','#a5793d',.115,.03,.276,[[0,.013],[.013,.015],[.018,.011]],10);
    for(const x of [-.09,.063]) beam('brass',gold,[x,.018,.212],[-.22,.018,.304],.011);
  });
  for(let j=0;j<4;j++) {
    const h=rand(.156,.313),x=-1.317+j*.179;
    turn('glaze',j%2?'#384943':'#6d3a22',x,1,-.313,
      [[0,.066,.44],[.019,.078,.68],[h*.33,.082],[h*.51,.08],[h*.61,.071],[h*.68,.055,.77],
       [h*.73,.036],[h*.81,.03],[h,.029],[h+.008,.04],[h+.015,.04]],16);
    turn('wood',1.12,x,1+h,-.313,[[0,.022],[.05,.023]],8);
  }
  turn('brass',gold,.515,1,-.267,[[0,.092],[.034,.099],[.174,.074],[.186,.097],[.209,.094]],12);
  for(let j=0;j<5;j++) {
    const x=.405+.062*j, h=1.43+rand(0,.145);
    beam('wood',1.17,[.515,1.13,-.267],[x,h,-.269+.023*j],.022,.022,.006);
  }
}

function flame(m,x,y,z,index) {
  const height=[.073,.105,.088][index], lean=[.014,.022,-.009][index];
  // A pinched blue foot, hot belly and trailing amber tongue. Vary the
  // centreline and width independently so the three wicks catch the draught.
  const rings=[
    [0,.004,0,[.24,.19,.37]],
    [.09,.011,.02,[.85,.35,.18]],
    [.24,.017,-.1,[3.6,1.62,.39]],
    [.39,.018,.04,[4.9,2.6,.92]],
    [.61,.011,.42,[3.5,1.39,.23]],
    [.84,.005,.55,[1.97,.53,.075]],
    [1,.0005,1,[1.12,.22,.013]],
  ];
  const point=([t,r,bend],i)=>{
    const a=i*TAU/10, drift=Math.sin(index+5*t);
    return [x+lean*bend+r*Math.cos(a), y+t*height, z+.005*drift*t-r*.84*Math.sin(a)];
  };
  for(let j=1;j<rings.length;j++) for(let i=0;i<10;i++) {
    const a=rings[j-1],b=rings[j];
    m.face('lit',1,[point(a,i),point(a,i+1),point(b,i+1),point(b,i)],[a[3],a[3],b[3],b[3]]);
  }
}

function ledgers(m) {
  // Width, depth, thickness, cover, paper, offset and binding bands.
  const books=[
    [.424,.321,.089,'#472820','#bea272',.949,.15,-.08,[.162,.072]],
    [.383,.283,.052,'#405351','#dcc498',.978,.14,.14,[.154]],
    [.402,.305,.107,'#783c28','#be9669',.944,.169,.024,[.169,.131]],
    [.342,.248,.063,'#5c352b','#d4b882',.967,.128,-.195,[.104]],
  ];
  let base=1.001;
  books.forEach(([w,d,h,cover,paper,x,z,yaw,bands],index)=>{
    m.at(x,base+h/2,z,yaw+m.rand(-.025,.025),()=>{
      const half=w/2, spine=d/2-.014, edge=half-.013, pages=h/2-.011;
      for(const s of BOTH) m.box('pottery',cover,0,s*(h/2-.0055),0,w,.011,d,.004);
      // Each signature is the paper surface itself. No subpixel lines
      // floating over the page block when viewed at a grazing angle.
      const signatures=Math.floor(pages*190);
      for(const s of BOTH) {
        const cut=(u,v)=>{
          const lift=.0023*Math.sin(v*471+index)+.0017*Math.cos(v*853+u);
          return [s*(edge+lift),v,u*s*spine];
        };
        for(let k=0;k<signatures;k++) {
          const y=pages*(2*k/signatures-1), high=pages*(2*(k+1)/signatures-1);
          const mid=y+.003+.0008*Math.sin(k*7+index);
          const tone=.91+.085*Math.sin(3*k+index);
          m.face('pottery',paper,[cut(-1,y),cut(-1,mid),cut(1,mid),cut(1,y)],[.58,tone,tone,.53]);
          m.face('pottery',paper,[cut(-1,mid),cut(-1,high),cut(1,high),cut(1,mid)],[tone,.82,.79,tone]);
        }
      }
      for(let k=0;k<signatures;k++) {
        const y=pages*(2*k/signatures-1),high=pages*(2*(k+1)/signatures-1);
        const fore=(s,v)=>[s*(edge+.0023*Math.sin(v*471+index)+.0017*Math.cos(v*853-s)),v,-spine];
        m.face('pottery',paper,[fore(-1,y),fore(-1,high),fore(1,high),fore(1,y)],[.49,.93,1,.67]);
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
        const fold=[[-edge,.006],[-half-.018,.006],[-half-.034,-.009],[-half-.044,-.064]];
        for(let k=1;k<fold.length;k++) {
          const [a,b]=fold[k-1],[u,v]=fold[k];
          m.face('pottery','#9a3425',[[a,b,.034],[u,v,.034],[u,v,.057],[a,b,.057]],[.84,.72,.96,1]);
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
          m.face('pottery','#6a472d',[line(z,-.072),line(z+.002,-.072),line(z+.002,right),line(z,right)]);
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
      turn('brass','#be8b50',x,1,.29,[[0,.08],[.02,.08],[.058,.033],[.081,.068]],12);
      turn('pottery','#dfc793',x,1.08,.29,[[0,.047,.58],[height-.017,.042],[height,.044],[height+.006,.033],[height-.008,.027]],12);
      for (let k=0;k<3;k++) {
        const a=k*2+j,dx=.042*Math.cos(a),dz=.042*Math.sin(a);
        turn('pottery','#d5be90',x+dx,1.08+height,.29+dz,[[-.053-k*.024,.002],[-.047-k*.024,.008],[-.028,.006],[-.002,.01]],6);
      }
      turn('lit',[.88,.482,.157],x,1.08+height,.29,[[-.006,.025],[-.001,.024]],12);
      beam('pottery','#413126',[x,1.077+height,.29],[x+.003,1.099+height,.29],.005);
      m.flicker(1.094+height,j*1.82,()=>flame(m,x+.003,1.094+height,.29,j));
    }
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

// The right half of the reading room has a masonry stove, open at the front.
// Its light is inside the bowl of coals, so it can also be found by a camera
// looking back from the window. The hood and cheeks close off the firebox.
function hearth(m) {
  const {box,beam,turn,face}=m;
  box('stone',.68,0,.116,.297,2.006,.134,1.146,.02);
  for(let i=0;i<5;i++) {
    const soot=[.09,.117,.068,.051,.027][i];
    box('stone',soot,0,.304+i*.252,-.184,1.711,.252,.164,.005,.68);
  }
  box('stone',.19,0,.204,.246,1.301,.064,.68);
  for(const s of BOTH) {
    for(let j=0;j<5;j++) {
      const brown=[.71,.91,.8,.68,.87][j];
      box('ashlar',brown,s*.781,.296+j*.223,.207,.397,.22,.83+(j%2)*.029,.02,.68);
    }
    box('stone',.73,s*.783,1.314,.242,.442,.164,.945,.021);
    box('stone',.61,s*.783,.248,.251,.453,.132,.944,.01);
    box('pottery','#342822',s*.336,.306,.259,.053,.144,.563);
    turn('pottery','#544036',s*.336,.236,.526,[[0,.054],[.21,.026],[.234,.048],[.277,.019]],9);
  }
  box('stone',.62,0,1.465,.211,1.959,.221,.902,.022);
  box('stone',.78,0,1.619,.233,2.025,.115,1.012,.023);
  m.slab('wall','#aa9073',[[-.922,1.674],[.922,1.674],[.461,2.932],[-.461,2.932]],.044,.568);
  box('ashlar',.84,0,3.306,.017,.922,.804,.539,.018);
  for(let j=0;j<7;j++) {
    const a=(j-3)*.159,b=.4+.067*Math.sin(j*1.85);
    box('ashlar',.84-j%3*.056,a,1.41,.667,.155,.23,.065,.011,.48);
    // Carbon and embers beneath the grate, with brighter fractures in the centre.
    const glow=.52+.31*Math.sin(j*4.71);
    turn('lit',[2.3,.263,.019],a*.93,.215+.029*Math.sin(j*3.61),b,[[0,.076,.038],[.045,.092,glow],[.086,.073,.11],[.106,.051,.022]],6,j);
  }
  for(let j=0;j<3;j++) {
    const z=.103+j*.158;
    beam('wood',[.109,.056,.033],[-.473,.428,z],[.456,.433,z+.018],.127,.134,.023);
  }
  beam('wood',[.153,.068,.032],[-.34,.509,.19],[.382,.585,.438],.104,.105,.02);
  // Warm fissures along the grain. The log and each narrow splinter share
  // the same slope, so the glow stops exactly at the charred surface.
  for(let j=0;j<26;j++) {
    const x=-.44+j*.033,y=.396+.053*(.5+.5*Math.sin(j*7.56));
    const tip=x+.032+.045*Math.sin(j*3.74)**2;
    const crack=(u,v)=>[u,v,.487+(u+.473)*.018/.929];
    const strength=.13+1.9*Math.sin(j*3.81)**4;
    face('lit',[strength,strength*.119,.01],[crack(x,y),crack(tip,y+.008*Math.sin(j)),crack(x+.017,y+.006)],[.16,.58,1]);
  }
  for(let j=0;j<28;j++) {
    const x=.533*Math.sin(j*5.19),z=.628+.173*(.5+.5*Math.cos(j*2.41));
    const r=.006+.026*Math.sin(j*.963)**2;
    const a=[x-r,.184,z],b=[x+r,.184,z-.017],c=[x+.021,.184,z+.023],d=[x,.186+r*.52,z];
    const dye=['#513b31','#806a58','#b7a596','#302622'][j%4];
    for(const q of [[a,d,b],[b,d,c],[c,d,a]]) face('pottery',dye,q,[.43,1,.59]);
  }
  // Low tongues of flame roll around the top split. Each has a hot lower
  // belly, a cool transparent root and a long, thinning trail of gases.
  for(let j=-3;j<=3;j++) {
    const h=[.18,.323,.206,.397,.277,.16,.21][j+3],x=j*.114+.016*Math.cos(3.87*j),z=.392+.081*Math.sin(j*2);
    const p=(r,t,i)=>[x+r*Math.sin(i*TAU/6)+.049*t*Math.sin(6.2*t+j),.437+t*h*1.16,
      z+r*.79*Math.cos(i*TAU/6)-.053*t*t+.043*t*Math.cos(7.1*t+j)];
    const normal=i=>[Math.sin(i*TAU/6),0,Math.cos(i*TAU/6)];
    const layers=[[.042,0,[.14,.015,0]],[.072,.191,[2.84,.776,.104]],
      [.073,.36,[2.21,.478,.049]],[.052,.578,[1.53,.31,.028]],
      [.043,.751,[.362,.049,.004]],[.022,.914,[.084,.014,.001]],[.011,1,[0,0,0]]];
    m.flicker(.437,j*2.85,()=>{
      for(let k=1;k<layers.length;k++) for(let i=0;i<6;i++) {
        const [r,t,a]=layers[k-1],[q,u,b]=layers[k];
        m.curvedFace('ember',1,[p(r,t,i),p(r,t,i+1),p(q,u,i+1),p(q,u,i)],
          [normal(i),normal(i+1),normal(i+1),normal(i)],[a,a,b,b]);
      }
    },'ember');
  }
  for(let j=1;j<=13;j++) {
    const x=.34*Math.cos(j*4.17),z=.364+.11*Math.sin(j*6.76);
    m.flicker(.476,j*.618,()=>{
      const a=[x,.476,z-.005],b=[x-.005,.476,z+.004],c=[x+.005,.476,z+.004],d=[x+.004,.492,z];
      for(const points of [[a,b,d],[b,c,d],[c,a,d],[a,c,b]]) {
        face('ember',[2.98,.638,.043],points,[.91,1,.171]);
      }
    },'ember',.541+.173*Math.sin(j*1.71));
  }
  const [x,y,z]=m.place([0,.531,.341]);
  m.lights.push({x,y,z,color:'#ff913b',intensity:4.85,distance:5.3});
  // Brush, rake and long-handled iron shovel hung from the mantel.
  for(let j=0;j<3;j++) {
    const x=.669+j*.108;
    beam('metal',.72,[x,1.566,.716],[x,1.566,.851],.026);
    m.arch('brass','#c08342',x,1.514,.811,.041,.059,.012,.016,9,0,TAU);
    beam('metal',.77,[x,.537+j*.089,.81],[x,1.46,.811],.017);
    box('wood',.84,x,1.335,.811,.034,.234,.034,.005);
  }
  m.slab('metal',.77,[[.611,.349],[.727,.349],[.708,.548],[.628,.548]],.81,.017);
  box('metal',.81,.78,.625,.805,.028,.029,.156);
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
          turn('glaze',colors[i],x,y,0,[[0,.094,.45],[.04,.137],[h-.1,.125],[h-.04,.049],[h,.057]],12);
          turn('wood',1.23,x,y+h,0,[[0,.037],[.037,.041]],8);
        }
      } else {
        let x=x0;
        for(let book=0;book<19 && x<x0+1.81;book++) {
          const w=rand(.067,.149),h=rand(.247,.432),z=rand(0,.046);
          box('pottery',colors[Math.floor(rand(0,6))],x+w/2,y+h/2,z,w-.006,h,.326,.008,.62);
          if(rand()>.3) {
            const l=x+.008,r=x+w-.008,t=y+h-.062,u=z+.164;
            for(const b of [t-.016,y+.037]) {
              m.face('brass','#ba8d57',[[l,b,u],[r,b,u],[r,b+.013,u],[l,b+.013,u]],[.55,.79,1,.9]);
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
    for(let j=0;j<10;j++) {
      const a=(j-5)*.765,b=a+.765;
      face('plank',color,[[x0,.05,a],[x0,.05,b],[x1,.05,b],[x1,.05,a]],
        [ao(x0,a),ao(x0,b),ao(x1,b),ao(x1,a)],0,([x,,z])=>[z,x]);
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
    beam('metal',.56,[1.83*sign,3.32,3.92],[1.83*sign,3.32,4.356],.052);
    beam('metal',.58,[1.83*sign,3.32,4.31],[1.83*sign,2.902,4.31],.03);
    lantern(m,sign*1.83,2.55,4.31,4.5);
  }
  beam('metal',.8,[-1.84,3.89,0],[-1.84,2.62,0],.036);
  lantern(m,-1.84,2.25,0,13);
  rearWindow(m);
  openDoors(m);
  wovenRunner(m);
  bench(m);
  cabinet(m);
}
