import { plantBox } from './botany-planter.js';
import { BOTH, TAU } from './architecture-mesh.js';

export function shutters(m,radius,y,height) {
  const {box,beam,tint}=m;
  const w=radius*.56;
  for(const side of BOTH) {
    const pivot=side*(radius+.151), x=side*w/2;
    const [a,b,d]=m.place([pivot,y,.208]);
    const opening=Math.sin(a*1.43+b*4.13+d+(m.seed%985)*2.87);
    m.at(pivot,0,.192,-side*(.042+.67*Math.max(0,opening)**3),()=>{
      for(let j=-1;j<=1;j++) box('wood',tint,x+j*w/3,y+height/2,0,w/3-.006,height,.061);
      for(const f of [.19,.81]) {
        box('wood',.87,x,y+height*f,.045,w+.016,.074,.049);
        box('metal','#786558',x-side*w*.36,y+height*f,.084,w*.45,.046,.028);
      }
      beam('wood',.9,[x-side*w*.4,y+height*.2,.043],[x+side*w*.4,y+height*.8,.043],.068,.04);
    });
  }
}

// A rolled zinc trough slopes to one drain. Each bracket grips the pipe
// and returns to the timber behind it instead of ending in empty space.
export function rainwater(m,w,d,base,lip) {
  const {beam,turn,box,face}=m;
  const hand=(m.seed&1)?1:-1;
  const neck=hand*(w-.18);
  const copper='#5d5e50', joint='#80795e';
  const profile=(i,s)=>{
    const a=Math.PI*(i/9-.5);
    return [s*(w+.091),base-.048*s*hand-.123*Math.cos(a),d+lip+.074+.128*Math.sin(a)];
  };
  for(let i=0;i<9;i++) {
    const q=[profile(i,-1),profile(i,1),profile(i+1,1),profile(i+1,-1)];
    face('brass',copper,q,[.89,.93,1,.91]);
    face('brass',copper,q.reverse(),[.47,.45,.36,.41]);
  }
  for(const i of [0,9]) beam('brass',joint,profile(i,-1),profile(i,1),.019);
  for(let j=0;j<=7;j++) {
    const x=(2*j/7-1)*(w-.087),y=base-.048*hand*x/w-.092;
    beam('brass',copper,[x,y-.031,d+lip-.234],[x,y-.031,d+lip+.136],.035);
    beam('brass',joint,[x,y-.031,d+lip+.136],[x,y+.101,d+lip+.213],.031);
  }
  const z=d+.241;
  turn('brass',copper,neck,.239,z,[[0,.084],[.17,.066],[base-.711,.066]],12);
  beam('brass',copper,[neck,base-.49,z],[neck,base-.162,d+lip+.074],.127,.127,.044);
  turn('brass',joint,neck,base-.246,d+lip+.074,[[0,.071],[.055,.071],[.134,.117]],12);
  for(const y of [.446,base*.411,base*.757,base-.528]) {
    turn('brass',joint,neck,y,z,[[0,.073],[.051,.073]],12,0,false);
    box('brass',copper,neck,y+.017,d+.104,.046,.033,.218);
  }
  beam('brass',copper,[neck,.278,z],[neck,.118,z+.204],.153,.149,.044);
}

export function herbBox(m,x,y,z,width,full) {
  const {box,at}=m;
  at(x,y,z,0,()=>{
    box('wood',.86,0,0,0,width,.242,.272,.02);
    box('wood',.94,0,.107,0,width+.053,.074,.325,.012);
    box('pottery','#2a2119',0,.146,0,width-.049,.021,.243);
    for(const side of BOTH) {
      const u=side*width*.33;
      box('metal','#786558',u,-.077,.147,.046,.373,.042);
      box('metal','#786558',u,-.254,-.085,.046,.043,.491);
    }
    plantBox(m,width,full);
  });
}

function shopSign(m,x,y) {
  const {at,beam,box,arch,slab}=m;
  const gold='#ddb576';
  at(x,y,0,-Math.PI/2,()=>{
    box('metal','#786558',.144,.09,0,.116,.79,.135,.012);
    beam('metal','#776652',[.145,.286,0],[1.093,.286,0],.076,.061);
    beam('metal','#776652',[.135,.477,0],[.892,.29,0],.041);
    arch('metal','#8e735c',.94,.367,0,.076,.076,.021,.044,24,0,TAU);
    const outline=Array.from({length:42},(_,i)=>[.658+.378*Math.cos(TAU*i/42),-.347+.397*Math.sin(TAU*i/42)]);
    slab('wood',.52,outline,0,.092);
    for(const side of BOTH) {
      const x=.658+.2*side;
      box('brass',gold,x,.092,0,.031,.341,.031);
      // Inlay the brass into both faces of the wooden blank. The fine
      // rings and the rose are flush instead of hovering over the board.
      const inlay=(rx,ry,width,n)=>{
        const rim=(i,t)=>[.658+(rx+t)*Math.cos(i*TAU/n),-.347+(ry+t)*Math.sin(i*TAU/n),.04645*side];
        for(let i=0;i<n;i++){
          const q=[rim(i,0),rim(i,width),rim(i+1,width),rim(i+1,0)];
          m.face('brass',gold,side===1?q:q.reverse(),[.81,1,.98,.82]);
        }
      };
      inlay(.322,.345,.025,42);
      inlay(.169,.169,.011,25);
      // Engraved eight-point compass rose, legible edge-on from the street.
      for(let k=0;k<8;k++) {
        const a=TAU*k/8, r=k%2?.173:.273;
        const p=(l,t)=>[.658+l*Math.cos(t),-.347+l*Math.sin(t),.04693*side];
        const pts=[p(.073,a-.66),p(r,a),p(.073,a+.66),p(.009,a)];
        m.face('brass',gold,side===1?pts:pts.reverse(),[.52,1,.78,.58]);
      }
    }
  });
}

export function awning(m,x,y,width,reach) {
  const {box,beam,face,slab}=m;
  for(const side of BOTH) {
    const u=x+side*width*.47;
    beam('wood',.76,[u,y-.82,.082],[u,y-.47,reach],.071,.071);
    beam('wood',.84,[u,y,.088],[u,y-.45,reach],.076,.076);
  }
  box('wood',.68,x,y-.447,reach,width+.111,.073,.092);
  const n=11;
  for(let i=0;i<n;i++) {
    const a=x+width*(i/n-.5), b=a+width/n;
    const shade=i%2?'#d5b27d':'#86412e';
    for(let j=0;j<3;j++) {
      const p=(t,u)=>[u,y-.41*t-.061*Math.sin(t*Math.PI),.049+(reach-.049)*t];
      const quad=[p(j/3,a),p((j+1)/3,a),p((j+1)/3,b),p(j/3,b)];
      face('pottery',shade,quad,[.75,1,.88,.72]);
      face('pottery',shade,quad.reverse(),[.5,.71,.57,.49]);
    }
    slab('pottery',shade,[[a,y-.55],[(a+b)/2,y-.613],[b,y-.55],[b,y-.406],[a,y-.406]],reach+.025,.017);
  }
}

export function streetDetails(m,lodge,w,belt,withGallery) {
  if(lodge) {
    for(const sign of BOTH) herbBox(m,sign*w*.69,1.109,.308,1.51,true);
    shopSign(m,-w+.158,belt-.63);
    herbBox(m,.76,belt+1.201,.785,1.4,true);
  } else {
    const side=m.rand()>.5?1:-1;
    if(!withGallery || m.rand()>.5) awning(m,w*.69*side,belt-.451,1.72,.728);
    herbBox(m,-w*.69*side,1.126,.31,1.16,false);
    if(m.rand()>.4) herbBox(m,w*.69*side,1.126,.31,1.16,false);
  }
}
