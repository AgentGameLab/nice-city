import { burnish } from './harbor.js';
import { BOTH, TAU, workshopMesh } from './architecture-mesh.js';
import * as interior from './architecture-interior.js';
import { buildBelfry } from './architecture-spire.js';
import { streetDetails, shutters, rainwater } from './architecture-street.js';
import { waterfrontHouse, roomWindows, upperWall } from './architecture-quayside.js';

function roof(m,w,d,eave,ridge,lodge) {
  const {box,beam,face,slab,rand,at} = m;
  const run = w+(lodge?.72:.48), span=d+(lodge?.89:.55), slope=(ridge-eave)/w;
  const rise=run*slope, rows=Math.ceil(Math.hypot(run,rise)/(lodge?.31:.4));
  const count=Math.ceil(2*span/(lodge?.395:.42)), step=2*span/count;
  for (const sign of BOTH) {
    at(0,0,sign*(d-.16),sign===1?0:Math.PI,()=>{
      slab('wall',.82,[[-w,eave-.02],[w,eave-.02],[0,ridge]],0,.32);
      box('wood',.88,0,eave+.04,.19,2*w-.346,.24,.24,.018);
      for (const side of BOTH) {
        const x=side*w*.47;
        box('wood',.86,x,eave+(ridge-eave)*.25,.19,.18,(ridge-eave)*.53,.16);
        beam('wood',.85,[side*w*.67,eave,.21],[0,ridge-.28,.21],.17,.17);
        beam('wood',.8,[0,ridge-.1,span-d+.03],[side*run,ridge-rise-.1,span-d+.03],.29,.24,.018);
        beam('wood',.75,[side*w*.83,eave-.85,.2],[side*w*.83,eave,span-d+.03],.14,.14);
        box('wood',.82,side*w*.83,eave,.16,.24,.23,(span-d)*2+.44,.016);
      }
      box('wood',.76,0,(eave+ridge)/2,.18,.2,ridge-eave,.2,.014);
      const cy=eave+(ridge-eave)*.38;
      if(!lodge) {
        const height=(ridge-eave)*.46;
        const y=eave+.24+height/2;
        box('wood',.47,0,y,.286,1.46,height,.124);
        for(let i=0;i<8;i++) box('plank',rand(.68,.89),(i-3.5)*.156,y,.381,.152,height*.92,.072);
        for(const fy of [-.31,.31]) box('metal','#725643',0,y+fy*height,.432,1.28,.063,.044);
        box('wood',.93,0,eave+.211,.36,1.69,.151,.571,.014);
        box('wood',.79,0,y+height*.61,.48,.158,.157,.89,.013);
        m.arch('metal',.81,0,y+height*.54,.827,.113,.113,.033,.067,10,0,TAU);
        return;
      }
      const r=Math.min(.72,(ridge-eave)*.17);
      const divisions=48;
      const circle=Array.from({length:divisions},(_,i)=>[r*Math.cos(i*TAU/divisions),cy+r*Math.sin(i*TAU/divisions),.288]);
      // The loft lamp stands below and to one side of the oculus.
      // Separate the linen shade from the thin pane and the leadwork.
      const lampX=r*.42*sign,lampY=cy-r*.56;
      const through=([x,y])=>{
        const d=((x-lampX)**2+(y-lampY)**2)/(r*r);
        return (sign===1?1:.217)*(.049+1.12/(1+4.9*d));
      };
      const bulb=[lampX,lampY,.288];
      for(let j=0;j<divisions;j++){
        const wedge=[bulb,circle[j],circle[(j+1)%divisions]];
        face('window','#e9ac65',wedge,wedge.map(through));
      }
      face('glass','#afc8cd',circle.map(([x,y])=>[x,y,.312]));
      m.arch('wood',.77,0,cy,.271,r,r,.11,.25,divisions,0,TAU);
      m.arch('brass','#c28d53',0,cy,.352,r*.82,r*.82,.035,.056,divisions,0,TAU);
      for (let i=0;i<6;i++) {
        const dx=r*Math.cos(i*TAU/6),dy=r*Math.sin(i*TAU/6);
        beam('wood',.7,[0,cy,.34],[dx,cy+dy,.34],.055,.07);
      }
    });
    at(0,0,0,sign>0?0:Math.PI,()=>{
      const y=ridge-rise;
      const point=(t,z,h=0)=>[run*t,ridge-rise*t+h,z];
      slab('wood',.63,[[0,ridge-.19],[run,y-.19],[run,y],[0,ridge]],0,span*2);
      box('wood',.82,run-.08,y-.18,0,.21,.25,span*2+.1,.02);
      // The exposed lower lip and staggered slate courses cast their own shadow.
      for(let j=0;j<rows;j++) {
        const top=j/rows, bottom=(j+1)/rows;
        const shift=j%2*.5;
        for(let i=0;i<count+(j%2);i++) {
          const seam=k=>{
            const allot=k<=0||k>=count?0:.162*Math.sin(4.16*k+1.39*j+sign)+.065*Math.cos(2.34*k-.61*j);
            return Math.max(-span,Math.min(span,(k+allot)*step-span));
          };
          const a=seam(i-shift)+.003;
          const b=seam(i+1-shift)-.003;
          const foot=bottom+rand(-.0023,.0026);
          const lip=rand(.025,.059), dye=rand(.622,1.176);
          const wet=Math.max(0,Math.sin(a*2.11+top*1.7+sign)*.62+Math.cos(a*4.9-top*1.22)*.38);
          const shade=[dye*(1-.33*wet),dye*(1-.167*wet),dye*(1-.26*wet)];
          const skew=.0027*Math.sin(31*a+j*3.71);
          const left=point(foot-skew,a,lip+.007*wet),right=point(foot+skew,b,lip);
          face('roof',shade,[point(top-.001,a,.018),point(top-.001,b,.018),right,left],[.78,.74,1,.96],a+j*.73);
          face('roof',shade,[left,right,point(foot+skew,b,-.004),point(foot-skew,a,-.004)],[.81,.87,.35,.32],a);
        }
      }
      for(let i=0;i<=10;i++) {
        const z=(2*i/10-1)*(span-.15);
        beam('wood',.82,point(.72,z,-.28),point(.995,z,-.28),.16,.16);
      }
    });
  }
  if(lodge) for(const side of BOTH) m.at(0,0,0,side*Math.PI/2,()=>{
    rainwater(m,d,w,ridge-rise-.131,run-w-.081);
  });
  for(let i=0;i<count;i++) box('roof',rand(.82,1.14),0,ridge+.076,(i+.5)*step-span,.35,.23,step-.004,.065);
  const cx=rand(.4,.6)*w*(rand()>.5?-1:1), cz=rand(-.76,-.26)*d;
  const base=ridge-Math.abs(cx)*slope-.64, top=ridge+rand(.12,.36);
  m.flue(cx,base,top,cz,.69,.8,[cx,top+.37,cz+.22]);
  box('stone',.9,cx,top-.13,cz,.8,.09,.91);
  box('stone',.78,cx,top,cz,.87,.16,1,.025);
  for(const side of BOTH) m.turn('pottery','#8d5440',cx,top+.05,cz+side*.22,
    [[0,.18,.5],[.24,.14],[.26,.175],[.32,.175],[.32,.12,.24],[.17,.12,.08]],8);
}

function sash(m,x,y,z,width,height,detail,open=false) {
  const {box,face,beam,arch,rand} = m;
  const w=width/2;
  const depth=z+(open?.103:.029);
  const glow=rand()>.24?rand(.72,1.42):rand(.09,.34);
  if (!open) {
    if(!m.chamberDepth) box('wood',.35,x,y+height/2,z-.045,width+.2,height+.15,.12);
  }
  else {
    for(const side of BOTH) box('wood',.86,x+side*(w-.008),y+height/2,z-.14,.123,height+.2,.51,.014);
    box('wood',.91,x,y+height,z-.14,width+.32,.13,.51,.015);
    box('wood',.87,x,y-.052,z-.2,width+.26,.133,.65,.015);
  }
  for(const side of BOTH) {
    box('wood',.87,x+side*(w+.04),y+height/2,z+.135,.105,height+.1,.16,.012);
    const a=x+side*w*.5;
    for(let j=0;j<3;j++) {
      const y0=y+height*j*.325,y1=j===2?y+height:y0+height*.325;
      const g=glow*rand(.74,1.06);
      face(open?'glass':'lit',open?'#cae0d9':'#ffad59',
        [[a-w/2,y0,depth],[a+w/2,y0,depth],[a+w/2,y1,depth],[a-w/2,y1,depth]],
        open?[.7,1,1,.8]:[[g*.26,g*.46,g*.9,g*.52],[g*.61,g*.97,g*.58,g*.38],[g*.55,g*.36,g*.09,g*.19]][j]);
    }
    if(detail) {
      const r=w*.46;
      arch('wood',.72,a,y+height-r-.03,z+.142,r,r,.052,.07,7);
      for(const dir of BOTH) beam('wood',.72,[a+dir*r,y+height*.65,z+.14],[a,y+height-.04,z+.14],.036);
    }
  }
  box('wood',.82,x,y+height/2,z+.16,.085,height,.105);
  box('wood',.85,x,y+height,z+.135,width+.22,.12,.175);
  box('wood',.91,x,y+height*.65,z+.165,width,.065,.08);
  box('stone',1,x,y-.07,z+.145,width+.38,.14,.4,.018);
  if (detail) {
    for(const side of BOTH) box('wood',.7,x+side*w*.5,y+height*.32,z+.14,.033,height*.65,.046);
    box('wood',.81,x,y+height+.095,z+.12,width+.34,.09,.32,.013);
    box('wood',.78,x,y+.325*height,z+.14,width,.035,.05);
  }
}

function gallery(m,width,y,reach,lodge) {
  const {box,beam,tint}=m;
  box('plank',.9,0,y,reach/2,width,.18,reach,.012);
  box('wood',.74,0,y-.075,reach,width+.1,.22,.17,.016);
  for(const side of BOTH) {
    const x=side*(width/2-.1);
    box('wood',.83,x,y+.48,reach/2,.105,.085,reach);
    box('wood',.95,x,y+.98,reach/2,.15,.1,reach,.015);
    box('wood',.76,x,y+.53,reach,.14,1.27,.14,.02);
    // The diagonal seats on a jack stud by the portal, clear of the glazing.
    const stud=lodge?side*1.605:x;
    if(lodge)box('wood',.71,stud,y-.54,.063,.205,.832,.217,.012);
    beam('wood',.91,[stud,y-.782,.085],[x,y-.14,reach],.15,.16,.017);
  }
  const count=Math.round(width/.26);
  for(let i=1;i<count;i++) {
    const x=(i/count-.5)*width;
    box('wood',tint,x,y+.49,reach,.095,.87,.08);
    // Group the pierced balusters above the two braces and doorway.
    if(lodge&&(i<=2||i>=count-2||Math.abs(i-count/2)<=1)) {
      const nick=Math.cos(x*7.3+m.seed),q=.107+.0041*nick;
      m.slab('wood',.864+.131*nick,[[x-q,y+.65],[x+.004*nick,y+.37],[x+q,y+.65],[x,y+.79]],reach+.015,.085);
    }
  }
  for(const h of [.21,.82,.97]) box('wood',.83,0,y+h,reach,width+.05,.095,h===.97?.18:.107,.011);
}

function portal(m,lodge) {
  const {box,arch,slab,beam,rand}=m;
  const radius=lodge?1.31:.77, spring=lodge?3.07:2.37, rise=lodge?.56:.49;
  if(lodge) {
    for(let i=0;i<12;i++) {
      const p=i=>[radius*Math.cos(i*Math.PI/12),spring+.071+rise*Math.sin(i*Math.PI/12)];
      const [x,a]=p(i+1), [u,b]=p(i);
      slab('wall',.84,[[x,a],[u,b],[u,4],[x,4]],-.18,.36);
    }
  } else {
    for(let i=0;i<9;i++) box('plank',rand(.62,.86),radius*(2*(i+.5)/9-1),spring/2,.082,radius*2/9-.007,spring,.115,.01);
    for (const y of [.28,1.93]) box('metal','#725643',0,y,.15,radius*2,.103,.044);
    const fan=Array.from({length:13},(_,i)=>[radius*Math.cos(i*Math.PI/12),spring+rise*Math.sin(i*Math.PI/12),.08]);
    m.face('window','#c68a4b',fan);
    for(let i=1;i<6;i++) beam('wood',.85,[0,spring,.11],[fan[i*2][0],fan[i*2][1],.11],.046);
  }
  for (const sign of BOTH) {
    const x=sign*(radius+(lodge?.087:.116));
    const joints=lodge?8:6;
    const joint=i=>spring*i/joints+(i && i<joints?.046*Math.sin(i*7.77+sign*3.47):0);
    for(let j=0;j<joints;j++) {
      const wear=.5+.5*Math.sin(j*5.717+x*7.342);
      const base=joint(j),cap=joint(j+1);
      m.cutStone(rand(.79,1.024),x+.004*sign*wear,(base+cap)*.5,(lodge?-.107:.007)+.018*wear,
        (lodge?.291:.25)+.011*wear,cap-base-.004,(lodge?.582:.338)+.024*wear,.012+.014*wear);
    }
    for(const y of [.2,spring-.09]) m.cutStone(.92,x,y,lodge?-.104:.01,.34,.18,lodge?.618:.4,.02);
    // A recessed bedding strip fills the irregular arris. The timber
    // stops at the outside bearing of the projecting cap and shoe.
    box('stone',.36,x+sign*.157,spring/2,.031,.068,spring,.179);
    box('wood',.8,x+sign*.243,spring/2,.058,.139,spring,.23,.013);
  }
  arch('ashlar',1,0,spring,lodge?-.085:.014,radius,rise,.23,lodge?.604:.35,15);
  arch('wood',.87,0,spring,.023,radius+.235,rise+.235,.065,.24,15);
  slab('ashlar',1.17,[[-.092,spring+rise-.07],[.092,spring+rise-.07],[.154,spring+rise+.28],[-.154,spring+rise+.28]],.11,.31);
}

// The back faces are plaster, exposed inside between the beams. Sample the
// shelf, hanging and jamb margins in wall space, preserving continuous UVs.
function rearPlaster(m,sign,gap,edge,top) {
  const x0=sign>0?gap:-edge,x1=sign>0?edge:-gap,y0=.82;
  const outside=[[x0,y0,0],[x1,y0,0],[x1,top,0],[x0,top,0]];
  const inside=outside.map(([x,y])=>[x,y,-.36]);
  m.face('wall',1,outside,[.68,.63,.77,.75]);
  for(let i=0;i<4;i++) {
    const j=(i+1)%4;
    m.face('wall',.8,[outside[j],outside[i],inside[i],inside[j]]);
  }
  const shelf=sign<0;
  const xs=[gap,2.153,2.279,2.443,3.171,3.363,3.533,3.677,edge].map(x=>x*sign);
  const ys=[y0,1.031,1.179,1.427,1.824,1.972,2.114,2.867,3.044,3.591,top];
  const shade=([x,y])=>{
    const dx=Math.abs(x)-gap, u=Math.abs(Math.abs(x)-2.815);
    const dist=shelf?Math.hypot(Math.max(0,u-.531),Math.abs(y-1.951)):
      Math.hypot(Math.max(0,u-.381),Math.max(0,Math.abs(y-2.018)-.862));
    return Math.min(1,.47+dx*2.48,.41+(edge-Math.abs(x))*1.53,
      .38+Math.abs(3.67-Math.abs(x))*2.44,.47+(top-y)*.91,.34+dist*2.46,.48+(y-y0)*1.55);
  };
  for(let i=1;i<xs.length;i++) for(let j=1;j<ys.length;j++) {
    const a=xs[i-1],b=xs[i],u=ys[j-1],v=ys[j];
    const q=[[a,u,-.36],[a,v,-.36],[b,v,-.36],[b,u,-.36]];
    if(sign<0) q.reverse();
    m.face('wall',1,q,q.map(shade),0,([x,y])=>[x,y]);
  }
}

// The workshop openings run through the wall. At the other houses the shutters
// and fanlights are closed, with the rooms behind the glazing left unmodelled.
// Individual split faces bedded into lime mortar. Keep both jambs clear,
// and leave the backing solid for passage, lighting and collision queries.
function fieldstone(m,left,right) {
  const noise=k=>.5+.5*Math.sin((m.seed%499)*1.37+left*5.782+k*16.911+Math.cos(k*32.7)*6);
  const grain=([x,y,z])=>[x*.81+y*.22+left,(y+.45*z)*.81-.22*x];
  let k=1;
  for(let row=0;row<4;row++){
    const count=5+((row+(left>0?1:0))%3);
    const seam=u=>.015+.177*row+.009*Math.sin(u*3.89+row);
    let x=left;
    for(let i=1;i<=count;i++){
      const end=i===count?right:left+(right-left)*(i+.42*(noise(k++)-.5))/count;
      const l=x+.004,r=end-.004,b=seam(l),t=b+.168;
      const d=.047+.024*noise(k++),v=.73+.47*noise(k++);
      const profile=[[l,b+.028],[l+.034,b],[r-.046,seam(r)],[r,seam(r)+.028],
        [r,seam(r)+.135],[r-.043,seam(r)+.169],[l+.067,t],[l,t-.022]];
      const front=profile.map(([a,h])=>[a,h+.009*(noise(k++)-.5),d-.019*noise(k++)]);
      const rear=profile.map(([a,h])=>[a+(a>x+(r-x)/2?.003:-.003),h,.013]);
      const mid=[(l+r)*.5,b+.081,d+.007];
      for(let j=0;j<8;j++){
        const a=(j+1)%8;
        const shade=h=>h<b+.054?.66:.94;
        m.face('grit',v,[mid,front[j],front[a]],[1,shade(front[j][1]),shade(front[a][1])],0,grain);
        m.face('grit',v,[front[a],front[j],rear[j],rear[a]],[.8,.78,.33,.27]);
      }
      x=end;
    }
  }
}

// The stone foundation exposed below the workshop window uses longer,
// split-faced blocks inside. The sill and floor close the top and bottom.
function windowApron(m,span) {
  const cut=t=>Math.sin(47.33*t+.71*(m.seed%257)+1.51*Math.cos(11*t));
  for(let row=0;row<3;row++){
    const n=[6,8,5][row], y=.017+.257*row;
    const seam=i=>i===0?-span:i===n?span:span*(2*(i+.231*cut(i+row*3.8))/n-1);
    for(let i=0;i<n;i++){
      const seed=row*13+i, l=seam(i)+.004, r=seam(i+1)-.004;
      const b=y+.008*cut(seed), t=y+.246+.005*cut(seed+.3);
      const d=.041+.012*cut(seed+1.6),chip=.037+.024*cut(seed-1.8);
      const shape=[[l,b+chip],[l+.034,b],[r,b+.011],[r,t-chip],[r-.053,t],[l,t-.013]];
      const front=shape.map(([x,y],k)=>[x,y,d+.007*cut(seed+.81*k)]);
      const rear=shape.map(([x,y])=>[x,y,-.003]);
      const grain=([x,y,z])=>[x+cut(seed)+y*.077,y+z*.44+cut(seed+.42)];
      const shade=.83+.184*cut(seed+.91);
      m.face('grit',shade,front,[.67,.63,.68,1,.96,.91],0,grain);
      for(let k=0;k<6;k++){
        const j=(k+1)%6;
        m.face('grit',shade,[front[j],front[k],rear[k],rear[j]],[.86,.81,.29,.38]);
      }
    }
  }
}

function lowerStorey(m,{front,back,side,lodge,half,faceWidth,belt,through}) {
  const varied=roomWindows(sash);
  const {box}=m;
  const gap=lodge?(front?1.31:back?2.04:0):0;
  const pier=faceWidth-gap;
  const count=side?3:2;
  const pane=front?(lodge?1.6:1.2):1.18;
  const center=j=>front?(j?1:-1)*half*(lodge?.69:.63):half*(lodge?1.28:1.081)*(j/(count-1)-.5);
  for (const sign of BOTH) {
    const x=sign*(gap+pier/2);
    if(lodge && front){
      box('stone',.38,x,.41,-.17,pier,.82,.38);
      fieldstone(m,x-pier*.5,x+pier*.5);
    }else box('stone',.88,x,.41,-.17,pier,.82,.38);
    box('stone',.92,x,.78,-.157,pier,.12,.45,.013);
    if(through||!lodge) {
      box('wall',.87,x,.975,-.18,pier,.31,.36);
      box('wall',.78,x,belt-.325,-.18,pier,.65,.36);
    } else if(back && lodge) rearPlaster(m,sign,gap,faceWidth,belt);
    else box('wall',1,x,(belt+.82)/2,-.18,pier,belt-.82,.36);
  }
  if(back && lodge) {
    box('stone',.69,0,.4,-.19,gap*2,.8,.36);
    m.at(0,0,-.37,Math.PI,()=>windowApron(m,gap));
    box('wall',.81,0,3.76,-.18,gap*2,.48,.36);
    return;
  }
  if(front) portal(m,lodge);
  if(through||!lodge) {
    const panel=(a,b)=>box('wall',.96,(a+b)/2,1.13+(belt-1.78)/2,-.18,b-a,belt-1.78,.36);
    for(let j=0;j<=count;j++) {
      const a=j===0?-faceWidth:center(j-1)+pane/2;
      const b=j===count?faceWidth:center(j)-pane/2;
      if(front && j===1) {
        panel(a,-gap);
        panel(gap,b);
      } else panel(a,b);
    }
  }
  const lower=lodge?m:{...m,chamberDepth:side?.58:.729};
  for(let j=0;j<count;j++) varied(lower,center(j),1.13,0,pane,belt-1.78,front||lodge,through);
}

function dwelling(m,lodge) {
  const varied=roomWindows(sash);
  const {rand,block,box,beam,at}=m;
  const w=lodge?4.12:rand(2.96,3.3), d=lodge?3.82:rand(2.88,3.04);
  const belt=lodge?4:rand(3.36,3.86), eave=belt+(lodge?2.77:rand(2.3,3.14));
  const ridge=lodge?11.03:Math.min(11.1,eave+rand(2.85,4.25));
  if (lodge) {
    block(-w,-1.3,d-.36,d);
    block(1.3,w,d-.36,d);
    block(-w,w,-d,-d+.36);
    block(-w,-w+.36,-d+.36,d-.36);
    block(w-.36,w,-d+.36,d-.36);
  } else block(-w,w,-d,d);
  const withGallery=lodge || rand()>.35;
  for(let i=0;i<4;i++) {
    const front=i===0, side=i%2===1, back=i===2;
    const half=side?d:w, extent=side?w:d;
    const faceWidth=half-(side?.36:0);
    at(0,0,0,i*Math.PI/2,()=>at(0,0,extent,0,()=>{
      lowerStorey(m,{front,back,side,lodge,half,faceWidth,belt,through:lodge&&(front||i===3)});
      const upper={...m,chamberDepth:side?.96:1.35};
      const opening=side?[0,1.54,.46,eave-belt-1.06]:[0,half*.61,.31,eave-belt-.87];
      upperWall(m,half,belt,eave,.97,[opening]);
      // The slate plane descends past the side wall. Seat the wall plate
      // and posts below it, and stop the gable tie inside the two slopes.
      const seat=eave-(side?.173*(ridge-eave)/w+.032:0);
      for(const y of [belt,seat-.14]) {
        box('wood',.8,0,y,.055,half*2+.16,.237,.22,.024);
        box('wood',.93,0,y-.145,.065,half*2+.18,.072,.25,.011);
      }
      for(const sign of BOTH) {
        box('wood',.77,sign*(half-.073),seat/2+.34,.024,.248,seat-.68,.255,.021,.55);
        const x=half*.37;
        box('wood',.87,sign*x,(belt+seat)/2,.046,.157,seat-belt,.152,.014);
        const dir=sign<0 && side?-1:1;
        beam('wood',.79,[sign*(half-.12),dir>0?belt:seat,.04],[sign*x,dir>0?seat:belt,.04],.16,.127,.011);
        if(lodge||front) {
          // Both ends are seated behind the chamfers of the post and
          // the binder. Keep the midspan proud of the plaster.
          beam('wood',.82,[sign*(half-.08),belt-.73,.044],[sign*(half-.85),belt-.03,.044],.17,.17,.015);
        }
      }
      if(front || back) {
        varied(upper,0,belt+.31,0,half*.61,eave-belt-.87,front);
        if(lodge || !withGallery) shutters(m,half*.305,belt+.31,eave-belt-.87);
        if(front && withGallery) gallery(m,half*1.13,belt+.06,lodge?.915:.77,lodge);
      } else {
        varied(upper,0,belt+.46,0,1.54,eave-belt-1.06,false);
        shutters(m,.77,belt+.46,eave-belt-1.06);
      }
      if(front) streetDetails(m,lodge,w,belt,withGallery);
    }));
  }
  roof(m,w,d,eave,ridge,lodge);
  if(lodge) interior.furnishWorkshop(m);
}

export function buildArchitecture(THREE,h,surface) {
  const m=workshopMesh(THREE,h,surface);
  let hang;
  if(h.kind==='spire') buildBelfry(m);
  else if(h.kind==='lodge') dwelling(m,true);
  else if(h.kind==='house') {
    const type=(h.seed^(h.seed>>>3))&3;
    if (type===0) dwelling(m,false);
    else hang=waterfrontHouse(m,type,{sash,portal,gallery});
  }
  else throw new RangeError('Unknown architecture kind');
  const root=m.finish();
  hang?.(THREE,root);
  if(h.kind==='lodge')interior.finishWorkshop(THREE,root);
  const metal=root.getObjectByName(h.kind+'-brass');
  if(metal&&(h.kind==='lodge'||h.kind==='house')){
    // Each address can be retired independently. Only share the immutable
    // field samples with the bridge and the neighbouring workshops.
    burnish(THREE,metal);
    const m=metal.material, colour=m.map.clone(), grain=m.roughnessMap.clone();
    m.map=colour;
    m.roughnessMap=m.metalnessMap=m.bumpMap=grain;
    m.roughness=.498;
    m.metalness=.948;
    m.addEventListener('dispose',()=>{colour.dispose();grain.dispose()});
  }
  return root;
}
