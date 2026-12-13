import { BOTH, TAU, workshopMesh } from './architecture-mesh.js';
import { herbBox, shutters } from './architecture-street.js';

// Metres in authored space. The paving, keel clearance, landings and collision
// surface share this section. Both dry ends meet a full-size quay at y=4.
export const SILL=1.4, LAND=4, FLAT=3.6, END=8;
export const slope=(LAND-SILL)/(END-FLAT);
export const streetY=z=>SILL+slope*Math.max(0,Math.abs(z)-FLAT);
export const berth=level=>FLAT+Math.max(0,level-SILL)/slope-1.69;
const copper='#a56833', dark='#43342c', lime='#d5c3a2';

function paving(m) {
  const {box,face,beam,rand}=m;
  const cuts=[-END,-FLAT,FLAT,END];
  for(let run=0;run<3;run++){
    const n=run===1?12:8;
    const z=i=>cuts[run]+(cuts[run+1]-cuts[run])*i/n;
    for(let i=0;i<n;i++){
      const a=z(i),b=z(i+1),u=streetY(a),v=streetY(b);
      const ash=x=>.67-.18*Math.pow(x/1.9,2);
      for(let j=0;j<6;j++){
        const x=-1.92+j*.64;
        const cell=(x,z)=>[x,streetY(z),z];
        // Three tidal zones, running across the grain of the stone. The
        // pale scoured lip stays in place as the water recedes below it.
        const tone=(x,y)=>{
          const v=ash(x)*rand(.88,1.09)*(.43+.6*Math.min(1,(y-SILL)/2));
          const salt=3.34+.049*Math.sin(7*x+a);
          if(Math.abs(y-salt)<.094)return [1.42*v,1.38*v,1.24*v];
          return y<salt?[v*.71,v*.85,v*.79]:v;
        };
        face('cobble',1,[cell(x,a),cell(x,b),cell(x+.64,b),cell(x+.64,a)],
          [tone(x,u),tone(x,v),tone(x+.64,v),tone(x+.64,u)],0,([x,,z])=>[x*.96+.118*z,z*.96-.118*x]);
      }
      for(const side of BOTH) {
        const x=side*1.92;
        const wall=[[x,0,a],[x,u,a],[x,v,b],[x,0,b]];
        face('stone',.78,side>0?wall:wall.reverse(),[.29,.74,.74,.29],rand(0,8));
        const start=a+(a===-END?.058:.006),end=b-(b===END?.058:.006);
        beam('ashlar',rand(.74,1.09),[x,u-.046,start],[x,v-.046,end],.136,.174,.015);
      }
    }
  }
  // The water has worn a dark stripe in the wood and left a pale salt lip.
  for(const side of BOTH)for(const z of [-7.38,-5.43,-3.58,-1.88,0,1.88,3.58,5.43,7.38]){
    if(side>0 && Math.abs(z)<5)continue;
    const y=streetY(z),x=side*1.86;
    const top=y+(Math.abs(z)<4?.87:.79);
    box('wood',.58,x,top*.5,z,.17,top,.18,.017);
    box('brass',copper,x,top-.071,z,.181,.06,.195);
    for(const dy of [.18,.23])box('wood',.95,x,top-dy,z,.177,.035,.19);
    if(top>3.51) {
      box('rock','#738168',x,3.165,z,.18,.21,.186);
      box('ashlar',lime,x,3.289,z,.18,.038,.187);
    }
  }
  // A slack handline follows the open west side; the east edge is the arcade.
  const posts=[-7.38,-5.43,-3.58,-1.88,0,1.88,3.58,5.43,7.38];
  for(let i=1;i<posts.length;i++){
    const p=t=>{
      const l=posts[i-1],r=posts[i];
      return [-1.86,streetY(l)*(1-t)+streetY(r)*t+.63-.13*Math.sin(Math.PI*t),l+(r-l)*t];
    };
    for(let j=0;j<5;j++)beam('wood','#d5b992',p(j/5),p((j+1)/5),.046,.046,.009);
  }
  // A turn toward the west gives a direct reading at the height of the water.
  const x=-1.695;
  box('wood',.69,x-.05,2.99,0,.14,3.32,.285,.01);
  for(let i=0;i<28;i++){
    const y=SILL+i*.1+.045;
    box('pottery',i%5===0?'#a74932':'#e8dcc0',x+.027,y,0,.025,.099,.202);
    box('brass',dark,x+.045,y-.018,i%5===0?0:-.044,.018,.024,i%5===0?.18:.092);
  }
  m.block(-2.37,-1.67,-7.6,7.6);
  m.block(1.82,6.25,-7.6,7.6);
}

function lantern(m,x,y,z) {
  const {turn,beam}=m;
  turn('brass',dark,x,y,z,[[0,.094],[.056,.149],[.085,.119],[.363,.12],[.396,.17],[.507,.034]],8);
  turn('lit',[2.25,.98,.34],x,y,z,[[.09,.133],[.353,.133]],8);
  for(let j=0;j<4;j++){
    const a=j*TAU/4,dx=x+.132*Math.cos(a),dz=z+.132*Math.sin(a);
    beam('brass',dark,[dx,y+.08,dz],[dx,y+.37,dz],.021);
  }
}

function landings(m){
  const {box,beam,at,arch,turn}=m;
  for(const end of BOTH)for(const side of BOTH){
    const z=end*6.48,x=side*1.86;
    // Two fender piles frame the opening. Their rings face the oncoming
    // visitor. Bridle and lamp stay clear of both the fairway and the skiff.
    at(x,0,z,end<0?0:Math.PI,()=>{
      box('wood',.7,0,2.066,0,.267,4.132,.285,.022);
      box('rock','#627664',0,3.187,0,.279,.205,.303,.014);
      box('ashlar',lime,0,3.309,0,.282,.045,.305,.014);
      for(let i=0;i<3;i++)box('wood','#d6ac76',0,3.401+i*.039,0,.312,.036,.327,.016);
      box('brass',dark,0,3.827,.161,.255,.265,.05,.011);
      beam('brass','#f4c874',[0,3.85,.167],[0,3.85,.258],.089,.066,.017);
      for(const u of BOTH)box('brass',copper,u*.085,3.89,.187,.035,.035,.025);
      arch('brass','#fdce78',0,3.697,.234,.123,.142,.039,.043,24,0,TAU);
      box('brass',copper,0,3.997,0,.307,.084,.316,.022);
      box('wood',.92,0,4.111,0,.368,.098,.371,.017);
      turn('brass',dark,0,4.158,0,[[0,.19],[.049,.163],[.073,.133]],12);
      lantern(m,0,4.229,0);
    });
    m.lights.push({x,y:4.43,z,color:'#ffc277',intensity:2.35,distance:3.7});

    // Scarred oak boat runners and brass straps lead from the mud to the
    // quay. They sit on the non-walkable shoulders, outside the deck polygon.
    const along=(a,b,material,tone,w,lift,d)=>{
      const p=q=>[side*1.505,streetY(q)+lift,end*q];
      beam(material,tone,p(a),p(b),w,d,.007);
    };
    along(3.73,7.951,'wood','#c0a475',.245,.005,.043);
    for(const a of [3.87,4.915,5.93,6.99,7.795]){
      along(a-.044,a+.044,'brass','#deaf66',.256,.021,.035);
    }
  }
}

function fruitTray(m,x,kind,bay) {
  const {box,turn,beam,face,rand}=m;
  const peel=[
    ['#c3712a','#a35a24','#c68331','#cb8039'],
    ['#ada04a','#c8a045','#9f9a4e','#c4b163'],
    ['#9c432f','#ac5230','#812d29','#ad593d'],
  ][kind];
  const missing=[[2,6,10,11],[0,3,4,5,8,9,10],[5,9],[1,8,9],[6,7,10,11],[0,1,4,5,6,8]];
  const gaps=missing[kind+(bay>0?3:0)];
  box('wood',.59,x,2.252,-.51,.885,.063,.56);
  for(const side of BOTH) {
    box('wood',.89,x,2.314,-.51+.268*side,.915,.1,.036,.006,.69);
    box('wood',.77,x+.426*side,2.325,-.51,.035,.128,.502,.006);
  }
  for(let i=0;i<12;i++){
    const a=rand(-1,1),b=rand(-1,1);
    if(gaps.includes(i))continue;
    const row=Math.floor(i/4),u=x+(i%4-1.5)*.178+(row%2-.5)*.055+.015*a;
    const z=-.51+(row-1)*.157+.006*b, r=.065+.005*b;
    const h=r*(kind===1?2.42:1.87)+.006*a;
    const y=2.2835;
    const profile=[[0,r*.31,.37],[h*.143,r*.755,.66],[h*.412,r,1],
      [h*.728,r*(kind===1?.648:.916),1.08],[h*.961,r*.472],[h*.935,r*.142,.57]];
    turn('pottery',peel[(i+row+kind)%4],u,y,z,profile,9,b,true,true);
    if(kind===0 && i%3)continue;
    const tip=[u+.014*a,y+h+.026,z-.008*b];
    beam('wood',.44,[u,y+h*.92,z],tip,.007);
    if((i+kind)%3===1)continue;
    const vein=[u+.043*a,y+h+.035,z+.057];
    const leaf=[tip,[u+.014*a-.021,y+h+.024,z+.028],vein,[u+.018*a+.021,y+h+.031,z+.032]];
    face('pottery','#586429',leaf,[.65,.94,.8,.56]);
    face('pottery','#748338',leaf.reverse(),[.56,.88,.75,.5]);
  }
}

function arcade(m) {
  const {box,beam,arch,slab,turn,at,rand}=m;
  const counterLamps=[];
  // The two bays have deep, open reveals. The upper floor cantilevers over
  // the lower stalls, its glass reflects the water in front of the warm liner.
  at(2.42,0,0,-Math.PI/2,()=>{
    box('stone',.84,0,.685,-1.87,8.6,1.37,4.6);
    box('stone',.71,0,2.715,-3.93,8.53,2.7,.4);
    for(const side of BOTH)box('stone',.79,side*4.04,2.68,-1.85,.43,2.65,4.39);
    box('stone',.86,0,3.876,-1.84,8.6,.335,4.49);
    for(const x of [-3.99,0,3.99]){
      box('ashlar',.57,x,2.11,.07,.46,1.47,.53,.033);
      box('ashlar',.93,x,2.739,.07,.62,.16,.718,.018);
      for(let i=0;i<5;i++) {
        const tone=rand(.72,.97)*(.64+.091*i);
        box('stone',[tone*.94,tone,tone*.91],x,1.52+i*.247,.327,.47,.235,.106,.014,.64);
      }
    }
    for(const x of [-2,2]){
      const pts=(i,r=0)=>[x+(1.74+r)*Math.cos(i*Math.PI/16),2.805+(.855+r)*Math.sin(i*Math.PI/16)];
      for(let i=0;i<16;i++){
        const p=pts(i),q=pts(i+1);
        slab('stone',.28,[p,pts(i,.216),pts(i+1,.216),q],.149,.548,.42,i*.611);
        const l=i+.024,u=i+.976;
        slab('ashlar',rand(.77,1.1),[pts(l),pts(l,.216),pts(u,.216),pts(u)],.183,.56,.48,i*.611);
        const top=3.94;
        slab('stone',.78,[q,p,[p[0],top],[q[0],top]],-.098,.34);
      }
      box('wood',.65,x,2.505,-2.35,3.77,2.28,.36);
      for(const y of [1.88,2.433,2.94]){
        box('plank',.77,x,y,-1.91,3.32,.098,.48);
        for(let j=0;j<6;j++){
          const k=rand(.8,1.18),color=['#ae6234','#758866','#986953','#caaa7b'][j%4];
          if((j+Math.round(7*y)+x)%4===0) continue;
          const u=x-1.32+j*.508+.097*Math.sin(j*7.872+y*14),z=-1.91+.055*Math.cos(k*12);
          turn('glaze',color,u,y+.049,z,[[0,.08,.42],[.096*k,.136],[.167*k,.148],
            [.245*k,.131],[.308*k,.065],[.338*k,.073],[.347*k,.059,.51]],10);
        }
      }
      // Empty recessed bays remain legible even when the lower shutters close.
      for(const u of BOTH)box('wood',.74,x+u*1.52,2.22,-1.04,.119,1.72,.13);
      box('wood',.75,x,3.064,-1.04,3.24,.125,.136);
      for(let j=0;j<3;j++){
        const y=2.977-rand(.041,.203),u=x-1.197+j*1.147;
        beam('wood',.9,[u,3.06,-1.04],[u,y,-1.04],.017);
        lantern(m,u,y-.506,-1.04);
        if(j===1) {
          const [lx,ly,lz]=m.place([u,y-.284,-1.04]);
          const lamp={x:lx,y:ly,z:lz,color:'#ffbd7d',intensity:2.15,distance:3.1};
          counterLamps.push(lamp);
          m.lights.push(lamp);
        }
      }
      box('wood',.9,x,1.775,-.53,3.18,.787,.77,.025);
      box('plank',1,x,2.18,-.53,3.28,.093,.94,.017);
      for(let j=0;j<3;j++) fruitTray(m,x+.96*(j-1),j,x);
    }
    box('wood',.78,0,4.023,-1.822,8.89,.256,4.94,.022);
    box('wall','#e9d7b8',0,5.34,-1.79,8.52,2.66,4.55);
    // Full-width ledger ties the outer knees into masonry above the arches.
    box('wood',.63,0,3.772,.395,8.61,.216,.27,.019);
    for(const u of [-4.21,-2.665,0,2.665,4.21]){
      for(const z of [.526,-4.107])box('wood',.68,u,5.384,z,.188,2.59,.188,.02);
      beam('wood',.72,[u,3.698,.449],[u,3.975,.868],.135,.135,.026);
      box('wood',.97,u,4.057,.51,.219,.229,.933,.026);
    }
    slab('wall',lime,[[-4.25,6.595],[4.25,6.595],[0,8.71]],-1.8,4.45);
    for(const side of BOTH){
      for(const y of [4.265,6.6])box('wood',.77,0,y,side>0?.535:-4.107,8.82,.146,.17,.011);
      beam('wood',.77,[side*2.68,6.566,.529],[side*4.2,4.298,.529],.13,.142,.014);
    }
    for(const side of BOTH){
      at(side*1.33,0,.53,0,()=>{
        shutters(m,.674,4.56,1.698);
        const heat=side<0?[.79,.335,.126]:[.38,.211,.096];
        box('lit',heat,0,5.39,-.011,1.35,1.697,.041);
        box('glass','#ecdebd',0,5.39,.037,1.335,1.68,.034);
        for(let i=-2;i<=2;i++)box('wood',.68,.338*i,5.39,.07,i%2?.031:.076,1.756,.103);
        for(let j=-2;j<=2;j++)box('wood',.69,0,5.39+j*.419,.079,1.37,j%2?.035:.057,.075);
        box('ashlar',.9,0,4.517,.139,1.74,.146,.402,.016);
        if(side>0)herbBox(m,0,4.71,.36,1.404,true);
      });
    }
    for(const side of BOTH){
      // Clay roof, layered verge tiles and carved eave brackets.
      const a=[0,8.797],b=[side*4.625,6.527];
      const p=[a,[0,8.962],[b[0],b[1]+.184],b];
      slab('roof',.968,side>0?p.reverse():p,-1.72,5.61,.74);
      for(const z of [1.106,-4.578])beam('wood',.74,[0,8.76,z],[b[0],6.484,z],.198,.221,.024);
      for(let i=0;i<14;i++){
        const x=side*(.12+.324*i),y=8.925-.49*Math.abs(x);
        box('roof',rand(.6,.89),x,y,.964,.322,.149,.442,.016);
      }
      box('wood',.63,side*4.542,6.56,-1.74,.125,.202,5.686,.015);
    }
    box('wood',.71,0,7.532,.54,.168,2.244,.144,.01);
    box('wood',.81,0,6.654,.54,8.52,.224,.186,.014);
    m.flue(2.145,7.5875,9.7145,-2.27,.54,.639);
    box('ashlar',1,2.145,9.7,-2.27,.697,.209,.823);
    arch('brass',copper,0,7.444,.601,.419,.419,.076,.1,24,0,TAU);
    for(const side of BOTH)lampBracket(side);
    function lampBracket(side){
      const x=side*3.49;
      beam('brass',dark,[x,4.69,.56],[x,4.77,1.143],.062);
      beam('brass',copper,[x,4.43,.54],[x,4.738,.968],.037);
      lantern(m,x,4.235,1.064);
      m.lights.push({x:1.34,y:4.443,z:x,color:'#ffd391',intensity:4,distance:5.06});
    }
    // Keep both sides substantial when the visitor sails past the back.
    for(const side of BOTH) {
      for(let i=0;i<3;i++){
        const u=side*(i+1)*.886;
        box('wood',.75,u,5.24,-4.107,.094,2.25,.104);
      }
      for(const y of [4.27,6.54])box('wood',.8,4.261*side,y,-1.8,.13,.165,4.815);
      for(let j=-1;j<=1;j++)box('wood',.91,4.26*side,5.386,-1.74+j*1.76,.108,2.484,.146);
    }
  });
  return counterLamps;
}

function skiff(T,h,surface){
  const m=workshopMesh(T,{...h,kind:'ferry'},surface);
  const {box,face,beam}=m;
  const section=(j,i,inner=0)=>{
    const t=j/10-1, flare=1-.91*Math.pow(Math.abs(t),2.45);
    const radii=[.21,.431,.551,.627,.672], lift=[-.159,-.032,.108,.248,.389];
    return [(radii[i]-inner)*flare,lift[i]+.149*t*t+inner*.42,1.46*t];
  };
  for(const side of BOTH){
    const rib=(j,i,k=0)=>{const [x,y,z]=section(j,i,k);return [x*side,y,z]};
    for(let j=0;j<20;j++){
      for(let i=0;i<4;i++){
        const outer=[rib(j,i),rib(j,i+1),rib(j+1,i+1),rib(j+1,i)];
        const inner=[rib(j,i,.042),rib(j+1,i,.042),rib(j+1,i+1,.042),rib(j,i+1,.042)];
        face('wood',i===2?h.tint:i===3?.91:.69,side>0?outer:outer.reverse(),undefined,j*.147);
        face('plank',.89,side>0?inner:inner.reverse(),undefined,j*.147);
        if(i)beam('wood',.71,rib(j,i),rib(j+1,i),.029,.03);
      }
      beam('wood',1,rib(j,4),rib(j+1,4),.077,.068,.016);
      if(j%4===2){
        for(let i=0;i<4;i++)beam('wood',.61,rib(j,i,.06),rib(j,i+1,.06),.043,.06);
      }
    }
    const end=side*1.46;
    beam('wood',.88,[0,-.025,end*.94],[0,.618,end],.136,.107,.014);
    box('brass',copper,0,.557,end,.139,.085,.114,.013);
    // Symmetric seats let either end lead.
    box('plank',1,0,.273,side*.824,.92,.062,.275,.014);
    for(const s of BOTH)beam('wood',.86,[s*.261,.04,side*.824],[s*.4,.251,side*.824],.068);
    beam('wood',1,[side*.34,.387,-1.19],[side*.595,.461,.857],.039,.039,.009);
    beam('wood',.93,[side*.595,.461,.832],[side*.414,.537,1.157],.122,.037,.013);
  }
  for(let i=-2;i<=2;i++)box('plank',.88,.129*i,.043,0,.123,.054,2.213-.15*i*i,.007);
  box('plank',.8,0,.355,0,1.232,.087,.337,.016);
  lantern(m,0,.598,1.381);
  return m.finish();
}

export function buildTideway(T,h,surface){
  const m=workshopMesh(T,h,surface);
  paving(m);
  landings(m);
  const counterLamps=arcade(m);
  const root=m.finish(),boat=skiff(T,h,surface);
  root.add(boat);
  // The stallkeepers shutter the lower counter at the flood line.
  const slats=workshopMesh(T,{...h,kind:'storm'},surface);
  for(const z of [-2,2]){
    for(let j=0;j<22;j++){
      const x=.157*(j-10.5),top=2.805+.89*Math.sqrt(1-(x/1.74)**2);
      slats.box('wood',j%5===0?.83:.69,2.36,(1.37+top)/2,z+x,.09,top-1.37,.153,.009);
    }
    for(const y of [1.672,2.516])slats.box('metal',.56,2.29,y,z,.062,.084,3.436);
  }
  const gates=slats.finish();
  root.add(gates);
  const pavingMat=root.getObjectByName('tideway-cobble').material;
  let wet=false,level=SILL;
  root.userData.deck={halfW:1.21,halfD:END,at:streetY,
    contains:(_x,z)=>!wet || streetY(z)>=level+.02};
  function setLevel(y){
    level=y;
    wet=level>SILL+.00001;
    boat.visible=wet && level<LAND-.09;
    gates.visible=wet;
    for(const lamp of counterLamps)lamp.intensity=wet?0:2.15;
    pavingMat.roughness=wet?.32:.53;
  }
  function move(z,t,reduced){
    // The actual keel tapers to a shallow draft as the first inches of water
    // arrive. The rowing deck never descends into the stone surface.
    const lift=Math.max(0,SILL+.192-level);
    const wave=reduced?0:Math.sin(t*1.73);
    boat.position.set(0,level+lift+.013*wave,z);
    boat.rotation.z=.013*wave;
  }
  setLevel(SILL);
  move(berth(SILL),0,true);
  root.userData.passage={boat,setLevel,move};
  return root;
}
