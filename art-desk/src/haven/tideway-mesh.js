import { paveSlip } from './slipway-paving.js';
import { harvestBasket, parcels, scraps } from './tideway-goods.js';
import { BOTH, TAU, workshopMesh } from './architecture-mesh.js';
import { herbBox, shutters } from './architecture-street.js';

// Metres in authored space. The paving, keel clearance, landings and collision
// surface share this section. Both dry ends meet a full-size quay at y=4.
export const SILL=1.4, LAND=4, FLAT=3.6, END=8;
export const slope=(LAND-SILL)/(END-FLAT);
// Project both the ground mesh and walk queries onto the same six short
// chords at the foot of the slip. The middle, endpoints and clear width
// remain unchanged; at the outer join we meet the original tangent.
const toe=FLAT-.6, step=.2;
const transition=Array.from({length:7},(_,k)=>SILL+slope*(k*step)**2/2.4);
export function streetY(z) {
  const s=Math.abs(z),u=(s-toe)/step;
  if(u<=0)return SILL;
  if(u>=6)return SILL+slope*(s-FLAT);
  const i=Math.floor(u);
  return transition[i]+(u-i)*(transition[i+1]-transition[i]);
}
export const berth=level=>FLAT+Math.max(0,level-SILL)/slope-1.69;
const copper='#a56833', dark='#43342c', lime='#d5c3a2';

function paving(m) {
  const {box,face,beam,rand}=m;
  const stations=[0,.6,1.2,1.8,2.4,...transition.map((_,i)=>toe+i*step),4.7,5.25,5.8,6.35,6.9,7.45,END];
  const z=stations.slice(1).reverse().map(v=>-v).concat(stations);
  let distance=0;
  for(let i=0;i<z.length-1;i++){
    const a=z[i],b=z[i+1],u=streetY(a),v=streetY(b);
    const arc=Math.hypot(b-a,v-u);
    // Only the substrate appears between setts. Its analytic height is
    // the uninterrupted surface for walking and street depth probes.
    const x=1.92;
    face('cobble',[.118,.143,.156],[[-x,u,a],[-x,v,b],[x,v,b],[x,u,a]],
      [.72,.71,.77,.81],0,([u,,k])=>[u,distance+(k-a)*arc/(b-a)]);
    for(const side of BOTH) {
      const x=side*1.92;
      const wall=[[x,0,a],[x,u,a],[x,v,b],[x,0,b]];
      // Tidal staining varies independently of the masonry courses.
      const stain=([,y,z])=>{
        const damp=Math.max(0,1-y/3.47)*(.86+.14*Math.cos(3.29*z+side));
        return [1-.79*damp,1-.59*damp,1-.68*damp];
      };
      const edge=side>0?wall:wall.reverse();
      face('stone',rand(.74,.85),edge,edge.map(stain),0,([,y,z])=>[side*(z+2.39),y]);
      const start=a+(a===-END?.058:.006),end=b-(b===END?.058:.006);
      const warp=.017*Math.sin(i*12.17+side*9.3),rim=rand(.74,1.09);
      const section=(y,z,e)=>{
        const w=.084+e,h=y+.023+e;
        return [[x-side*w,y-.109,z],[x-side*w,h-.019,z],
          [x-side*(w-.018),h,z],[x+side*(w-.014),h+.004,z],
          [x+side*w,h-.012,z],[x+side*w,y-.109,z]];
      };
      const p=section(u,start,warp),q=section(v,end,-.47*warp);
      for(let j=0;j<5;j++){
        const band=[p[j],q[j],q[j+1],p[j+1]];
        face('grit',rim*(j===2?.84:.62),side>0?band:band.reverse(),[.69,.76,1,.89],i*.317);
      }
    }
    distance+=arc;
  }
  // Cross drains catch silt below the first ramp course. Their open bars
  // sit slightly proud of the stone and below the swept keel.
  for(const end of BOTH){
    const z=end*(toe+4*step);
    const p=(x,t,dy)=>[x,streetY(z+end*t)+dy,z+end*t];
    for(const flank of BOTH){
      const block=(x,w,depth,base,top,shade)=>{
        const row=(a,h)=>[p(x+a,-depth,h),p(x+a,depth,h)];
        const bands=[row(-w,base),row(-w,top),row(w,top),row(w,base)];
        for(let i=0;i<3;i++){
          const q=[...bands[i],bands[i+1][1],bands[i+1][0]];
          face('brass',shade,end>0?q:q.reverse());
        }
      };
      // Water drains into two short gratings behind the stair cheeks.
      // Leave the broad central bed continuous down to the channel.
      const x=flank*1.49;
      block(x,.327,.095,-.012,.023,'#362f26');
      for(let j=-4;j<=4;j++)block(x+j*.071,j%3?.009:.016,.093,.021,.039,j%3?'#796548':'#997552');
      for(const side of BOTH){
        beam('brass','#997041',p(x-.335,.095*side,.026),p(x+.335,.095*side,.026),.023,.031);
      }
    }
    for(let i=0;i<15;i++){
      const x=(i%2?-1:1)*(1.292+.367*Math.cos(i*4.73+end));
      const a=-.019-.101*(.5+.5*Math.sin(x*741));
      const q=[p(x-.018,a,.031),p(x+.011,a+.032,.034),p(x+.057,a+.067,.044),p(x+.036,a+.009,.032)];
      face('pottery',i%2?'#93753b':'#656e37',end>0?q:q.reverse(),[.34,.93,.96,.65]);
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
  for(let i=2;i<posts.length-1;i++){
    const p=t=>{
      const l=posts[i-1],r=posts[i];
      return [-1.86,streetY(l)*(1-t)+streetY(r)*t+.63-.13*Math.sin(Math.PI*t),l+(r-l)*t];
    };
    // One sagging, rounded line instead of separate capped timbers.
    const point=(j,k)=>{
      const [x,y,z]=p(j/6), a=k*TAU/5;
      const [,y0,z0]=p(j/6-.005),[,y1,z1]=p(j/6+.005);
      const d=Math.hypot(y1-y0,z1-z0);
      const n=[Math.cos(a),Math.sin(a)*(z1-z0)/d,-Math.sin(a)*(y1-y0)/d];
      return {p:[x+.022*n[0],y+.022*n[1],z+.022*n[2]],n};
    };
    for(let j=0;j<6;j++) for(let k=0;k<5;k++){
      const q=[point(j,k),point(j,k+1),point(j+1,k+1),point(j+1,k)];
      m.curvedFace('wood','#dfc599',q.map(a=>a.p),q.map(a=>a.n));
    }
  }
  // A turn toward the west gives a direct reading at the height of the water.
  const x=-1.695;
  box('wood',.69,x-.05,2.99,0,.14,3.32,.285,.01);
  box('wood',.52,x+.024,2.795,0,.027,2.802,.206);
  for(let i=0;i<28;i++){
    const y=SILL+i*.1+.045;
    // The chipped scale marks are painted directly on one continuous
    // backing. The longer marks are raised metal fasteners.
    const mark=(offset,h,z0,z1)=>[[x+offset,y-h,z0],[x+offset,y+h,z0],[x+offset,y+h,z1],[x+offset,y-h,z1]];
    face('pottery',i%5===0?'#a74932':'#e8dcc0',mark(.039,.0495,-.101,.101));
    if(i%5===0)box('brass',dark,x+.045,y-.018,0,.018,.024,.18);
    else face('brass',dark,mark(.041,.011,-.092,.002));
  }
  m.block(-2.37,-1.67,-7.6,7.6);
  m.block(1.82,6.25,-7.6,7.6);
}

function lantern(m,x,y,z,style='quay') {
  const {turn,beam}=m;
  const cabin=style==='skiff', hood=style==='sconce', oil=style==='counter';
  const metal=hood?'#47604f':cabin?'#987147':oil?'#c28444':dark;
  const r=cabin?.078:hood?.135:oil?.096:.115;
  const tone=oil?[7.24,2.902,.63]:cabin?[1.62,.83,.38]:hood?[1.19,.69,.283]:[2.15,1.02,.372];
  turn('brass',metal,x,y,z,[[0,r*.89],[.071,r*1.29],[.085,r*1.28],[.109,r*.52]],cabin||oil?26:18,0,'lip',true);
  const cover=cabin?[[.32,.091],[.339,.146],[.365,.146],[.387,.072],[.453,.047]]:
    hood?[[.347,.169],[.375,.223],[.421,.124],[.469,.083],[.511,.019]]:
    oil?[[.317,.087],[.34,.184],[.374,.129],[.415,.068],[.507,.027]]:
    [[.341,.106],[.359,.148],[.381,.148],[.458,.061],[.507,.034]];
  turn('brass',metal,x,y,z,cover,cabin?39:hood?35:oil?32:28,.171*x,true,true);
  const heat=.84+.18*Math.sin(x*4.37+y*9.37+z*7.21);
  const wick=hood?.239:oil?.224:.178;
  turn('lit',tone.map(v=>v*heat),x,y,z,[[.088,r*.768,.11],[.133,r,.35],
    [wick,r*(oil?.92:1),1.16],[.291,r*(hood?1.133:.77),hood?.87:.46],
    [.357,r*.61,.12]],oil||cabin?24:hood?21:16,0,false,true);
  if(cabin||hood) turn('brass',dark,x,y,z,[[.263,r*1.168],[.277,r*1.174]],12,0,false);
  for(let j=0;j<4;j++){
    const a=j*TAU/4+(cabin?.41:0),dx=r*Math.cos(a),dz=r*Math.sin(a);
    beam('brass',metal,[x+dx*1.047,y+.08,z+dz*1.047],[x+dx*1.22,y+.353,z+dz*1.22],.017);
  }
}

// The inside of the hanging brass eye is worn bright by the rope. Give
// each the same rounded section all the way around, including at the weld.
function mooringEye(m) {
  const point=(i,j)=>{
    const a=TAU*i/32,b=TAU*j/6,x=Math.cos(a),y=Math.sin(a);
    const n=[x*Math.cos(b),y*Math.cos(b),Math.sin(b)];
    const r=.0177+.0019*y+.00061*Math.sin(4*a);
    return {p:[x*.139+r*n[0],3.697+.16*y+r*n[1],.234+r*n[2]],n,
      wear:.67-.26*Math.cos(b)-.22*y+.038*Math.cos(5*a)};
  };
  for(let i=0;i<32;i++)for(let j=0;j<6;j++) {
    const q=[point(i,j),point(i+1,j),point(i+1,j+1),point(i,j+1)];
    m.curvedFace('brass','#e0b075',q.map(k=>k.p),q.map(k=>k.n),q.map(k=>k.wear));
  }
}

// The west handrail ends on the fender eyes, clear of the moving
// starboard haulage cable. Splice the return into the standing strand.
function belay(m,end){
  const low=streetY(5.43)+.63,high=streetY(7.38)+.63;
  const fore=[];
  for(let i=0;i<4;i++){
    const t=i/4;
    fore.push([end*.009*t,low+(3.577-low)*t-.062*Math.sin(t*Math.PI),1.05-.816*t]);
  }
  for(let i=0;i<=9;i++){
    // Join the forward and returning strands tangentially. Keep one
    // strand's diameter of axial advance across the throat of the eye.
    const a=-.83+3.75*i/9,x=.009+.029*i/9;
    const y=3.697-.16*Math.sqrt(1-(x/.139)**2);
    fore.push([end*x,y+.0376*Math.cos(a),.234-.0376*Math.sin(a)]);
  }
  // Seat the short end inside the standing part, along its tangent.
  const splice=t=>fore[3].map((v,i)=>v+t*(fore[2][i]-v));
  fore.push([end*.038,3.49,.293],[end*.044,3.448,.367],
    [end*.039,3.407,.439],splice(.55));
  const aft=Array.from({length:5},(_,i)=>{
    const t=i/4;
    return [0,3.846+(high-3.846)*t-.064*Math.sin(t*Math.PI),-.133-.767*t];
  });
  m.face('brass',copper,[[-.042,3.8,-.144],[-.042,3.892,-.144],[.042,3.892,-.144],[.042,3.8,-.144]]);
  for(const line of [fore,aft]){
    let length=0;
    const rings=line.map(([x,y,z],j)=>{
      const a=line[j-1]??line[j],b=line[j+1]??line[j];
      const dx=b[0]-a[0],dy=b[1]-a[1],dz=b[2]-a[2];
      const d=Math.hypot(dy,dz),l=Math.hypot(d,dx);
      length+=Math.hypot(x-a[0],y-a[1],z-a[2]);
      return Array.from({length:6},(_,k)=>{
        const angle=TAU*k/5,c=Math.cos(angle),s=Math.sin(angle);
        const n=[c*d/l,(s*dz-c*dx*dy/l)/d,(-s*dy-c*dx*dz/l)/d];
        const r=j>3&&line===fore?.019:.022;
        const p=[x+r*n[0],y+r*n[1],z+r*n[2]];
        return {p,n,uv:[length*1.27,.032*k-length*.48]};
      });
    });
    for(let i=1;i<rings.length;i++)for(let j=0;j<5;j++){
      const q=[rings[i-1][j],rings[i-1][j+1],rings[i][j+1],rings[i][j]];
      const occlusion=i>4&&i<14?.72:.94;
      m.curvedFace('wood','#dfc599',q.map(v=>v.p),q.map(v=>v.n),
        q.map(()=>occlusion),(_,k)=>q[k].uv);
    }
  }
}

function landings(m){
  const {box,beam,at,turn}=m;
  for(const end of BOTH)for(const side of BOTH){
    const z=end*6.48,x=side*1.86;
    // Two fender piles frame the opening. Their rings face the oncoming
    // visitor. Bridle and lamp stay clear of both the fairway and the skiff.
    at(x,0,z,end<0?0:Math.PI,()=>{
      box('wood',.7,0,2.066,0,.267,4.132,.285,.022);
      box('rock','#627664',0,3.187,0,.279,.205,.303,.014);
      box('ashlar',lime,0,3.309,0,.282,.045,.305,.014);
      for(let i=0;i<3;i++)box('wood','#d6ac76',0,3.401+i*.039,0,.312,.036,.327,i===0?.009:0);
      box('brass',dark,0,3.827,.161,.255,.265,.05,.011);
      beam('brass','#f4c874',[0,3.85,.167],[0,3.85,.258],.089,.066,.017);
      for(const u of BOTH)box('brass',copper,u*.085,3.89,.187,.035,.035,.025);
      mooringEye(m);
      if(side<0)belay(m,end);
      box('brass',copper,0,3.997,0,.307,.084,.316,.022);
      box('wood',.92,0,4.111,0,.368,.098,.371,.017);
      turn('brass',dark,0,4.158,0,[[0,.19],[.049,.163],[.073,.133]],20,0,false,true);
      lantern(m,0,4.229,0,side*end>0?'quay':'sconce');
    });
    m.lights.push({x,y:4.43,z,color:'#ffc277',intensity:2.35,distance:3.7,dayGain:.045});

    // Narrow stone steps for hauling a boat by hand on either side of
    // the slip. The noses stay clear of the 2.42 m wide sliding surface.
    const count=13, step=(END-3.91)/count;
    for(let i=0;i<count;i++) {
      const a=3.91+i*step, b=a+step;
      const worn=Math.sin(i*82.3+side*3.8+end);
      const front=a+.012*worn, toe=streetY(a)-.022;
      const height=streetY(b)+(i===count-1?.009:.023+.006*worn);
      const w=1.27+.026*worn, outside=1.825+.014*worn;
      const chisel=(x,k)=>[
        [side*x,toe,end*front],[side*x,height-.026+k,end*(front+.007)],
        [side*x,height-.008+k,end*(front+.031+.01*worn)],
        [side*x,height+k,end*(b-.002)],[side*x,toe,end*(b-.002)]
      ];
      const left=chisel(w,-.004+.004*worn), right=chisel(outside,.003);
      const shade=.786+.129*Math.sin(3.53*i+side+end);
      const stone=(v,l,reverse)=>m.face('grit',shade,reverse?v.reverse():v,
        reverse?l.reverse():l,i*.87+side);
      for(let j=0;j<3;j++){
        stone([left[j],left[j+1],right[j+1],right[j]],
          j===0?[.42,.78,.73,.34]:[.94,.89,.8,.93],side!==end);
      }
      stone(left,[.39,.67,.74,.69,.37],side===end);
      stone(right,[.42,.78,.82,.75,.53],side!==end);
    }
  }
}

// The fruit rests on the lowest spot of its own rotated skin. Ripe and
// unripe sides, stem angles and stem recesses follow this same local frame.
function produce(m,x,z,r,h,kind,tone,seed,withLeaf,bed=2.2835,fallen=false) {
  const pear=kind===1;
  const angle=fallen?Math.PI-.12:seed*12.331,offset=Math.cos(seed*8.46);
  const tilt=fallen?1.76:(pear?.385:.48)*offset;
  const neck=pear?.143*Math.sin(5.13*seed):.052*Math.cos(3.54*seed);
  const dx=Math.cos(angle),dz=Math.sin(angle),ct=Math.cos(tilt),st=Math.sin(tilt);
  const rotate=(u,v,w)=>{
    const a=u*ct+v*st;
    return [a*dx-w*dz,v*ct-u*st,a*dz+w*dx];
  };
  // Put the extra parallels where the neck turns and the dimple
  // rolls over. Fewer longitudes are needed at the two small poles.
  const profile=pear?
    [[.011,.213,5],[.043,.531,9],[.113,.815,14],[.219,.966,19],
      [.318,1,22],[.41,.974,23],[.526,.85,21],[.645,.668,20],
      [.756,.538,18],[.878,.46,16],[.964,.373,15],[1,.219,11],[.977,.053,7]]:
    [[.03,.17,6],[.011,.411,9],[.083,.669,12],[.202,.853,16],[.366,.982,18],
      [.52,1,19],[.686,.971,20],[.812,.888,19],[.909,.753,18],[.965,.637,14],
      [.989,.492,11],[.965,.332,7],[.857,.151,5]];
  // A short thick neck and a long tapered one have different slopes.
  // Change the meridian first so the normal follows the actual shoulder.
  for(const row of profile)row[1]*=1+neck*Math.sin(Math.PI*(row[0]-.4));
  const rings=profile.map(([v,u,count],j)=>{
    // Bisect the neighbouring unit tangents, independent of row spacing.
    const tangent=k=>{
      const [y1,r1]=profile[k], [y2,r2]=profile[k+1];
      const x=(y2-y1)*h,y=(r1-r2)*r,d=Math.hypot(x,y);
      return [x/d,y/d];
    };
    const [a,b]=tangent(Math.max(0,j-1)),[c,d]=tangent(Math.min(j,profile.length-2));
    const nx=a+c,ny=b+d,len=Math.hypot(nx,ny);
    const n=count+(kind===2 && j>=2 && j<=10 ? 5 : 0);
    return Array.from({length:n},(_,i)=>{
      // Lopsided growth is strongest around the calyx. Keep the foot
      // and the stem centred, and give each crown its own five lobes.
      const t=i*TAU/n, crown=Math.max(0,v-.47)*1.87;
      const fluting=Math.cos(5*t+angle+.457*v);
      const w=u*r*(1+(.013+crown*.035)*fluting+.026*Math.sin(t*2+v*3.7));
      const split=(pear?.009:.028)*crown**2*(fluting+.48*Math.sin(3*t+seed));
      const p=rotate(w*Math.cos(t)+.036*r*Math.sin(v*3.14+angle),h*(v+split),w*Math.sin(t));
      const rise=.065+crown*(pear?.112:.175);
      const turn=rise*Math.sin(5*t+angle+.457*v)-.052*Math.cos(t*2+v*3.7);
      const d=1/Math.hypot(len,turn*nx);
      const normal=rotate(nx*(Math.cos(t)-turn*Math.sin(t))*d,ny*d,nx*(Math.sin(t)+turn*Math.cos(t))*d);
      const shade=(.48+.56*Math.min(1,v*1.84))*(j===profile.length-1?.46:1);
      const ripe=.51+.385*Math.cos(angle+t)+.09*Math.sin(3*t+seed+2.1*v);
      return {p,normal,tint:[shade*(.77+.58*ripe),shade*(1.46-.91*ripe),shade*(1.21-.6*ripe)]};
    });
  });
  // A ripe skin flattens over a small patch of the tray. Follow
  // gravity after rotating the fruit, including the contact darkening.
  const low=rings.flat().reduce((a,b)=>a.p[1]<b.p[1]?a:b);
  const y=bed-low.p[1]-(pear?.006:.004);
  const foot={x:x+low.p[0],z:z+low.p[2]};
  for(const ring of rings)for(const point of ring){
    const d=Math.max(0,point.p[1]+y-bed);
    point.p[1]=bed-y+d;
    const shadow=.16+.84*Math.min(1,d/.047)**.68;
    point.tint=point.tint.map(c=>c*shadow);
  }
  const place=([a,b,c])=>[x+a,y+b,z+c];
  // Advance the next longitude on the narrower or wider ring, keeping
  // every edge shared. Spend the saved pole vertices on the shoulders.
  for(let j=1;j<rings.length;j++){
    const a=rings[j-1],b=rings[j];
    let i=0,k=0;
    while(i<a.length||k<b.length){
      const q=[a[i%a.length],b[k%b.length]];
      if((i+1)*b.length<(k+1)*a.length)q.push(a[++i%a.length]);
      else q.push(b[++k%b.length]);
      m.curvedFace('pottery',tone,q.map(v=>place(v.p)),q.map(v=>v.normal),q.map(v=>v.tint));
    }
  }
  m.face('pottery',tone,rings[0].map(q=>place(q.p)));
  m.face('pottery','#713f20',rings.at(-1).map(q=>place(q.p)).reverse());
  const P=(...a)=>place(rotate(...a));
  const tip=P(.016*offset,h+.018+.009*dx,.008*dz);
  const crook=P(.004*dx,h+.002,-.003*dz);
  m.beam('wood',.39,P(.003*dx,h*(pear?.953:.811),.002*dz),crook,.008);
  m.beam('wood',.65,crook,tip,.005);
  if(!withLeaf)return foot;
  // A bent midrib catches the counter light while the two laminae
  // curl away. The stem and narrow tip remain shared on both sides.
  const spans=8, length=.076+.012*dx;
  const leaf=(i,s)=>{
    const v=i/spans,arch=Math.sin(v*Math.PI),width=.019*arch**.75;
    if(i===0)return tip;
    return P(.016*offset+length*v+.005*arch,
      h+.018+.009*dx+.018*arch+.018*v*offset-Math.abs(s)*width*.46+s*width*(v-.51),
      s*width+.008*dz+.017*v*v*offset);
  };
  for(const side of BOTH)for(let i=0;i<spans;i++){
    const row=[leaf(i,0),leaf(i+1,0)];
    if(i<spans-1)row.push(leaf(i+1,side));
    if(i)row.push(leaf(i,side));
    const tone=row.map((_,j)=>j<2?.98:.54+.32*i/spans);
    if(side===1){row.reverse();tone.reverse()}
    m.face('pottery','#687536',row,tone);
    m.face('pottery','#849143',row.reverse(),tone.reverse().map(k=>k*.76));
  }
  return foot;
}

// One solid tray under the fruit. Split its actual top at the contact
// patches so the darkest area follows the soft underside, even if the
// fruit is leaning. Grain runs unbroken through the occupied cells.
function trayBoard(m,x,fruit) {
  const base=2.2205,top=2.2835;
  const uv=([a,,z])=>[a+.72,-z];
  const edge=(i,j)=>[x+[-.4425,-.187,0,.187,.4425][i],top,[-.79,-.592,-.428,-.23][j]];
  const board=[edge(0,0),edge(0,3),edge(4,3),edge(4,0)];
  const under=board.map(([x,,z])=>[x,base,z]);
  for(let i=0;i<4;i++){
    const j=(i+1)%4;
    m.face('wood',.59,[under[i],under[j],board[j],board[i]],[.38,.38,.76,.76]);
  }
  m.face('wood',.49,under.reverse());
  for(let i=0;i<4;i++)for(let j=0;j<3;j++){
    const cell=[edge(i,j),edge(i,j+1),edge(i+1,j+1),edge(i+1,j)];
    const obj=fruit[j*4+i];
    if(!obj){
      m.face('wood',.59,cell,undefined,0,uv);
      continue;
    }
    const {foot,r}=obj,center=[foot.x,top,foot.z];
    const ring=cell.map(([a,,b])=>{
      const t=Math.min(.81,.69*r/Math.hypot(a-foot.x,b-foot.z));
      return [foot.x+(a-foot.x)*t,top,foot.z+(b-foot.z)*t];
    });
    for(let k=0;k<4;k++){
      const l=(k+1)%4;
      m.face('wood',.59,[center,ring[k],ring[l]],[.068,.49,.49],0,uv);
      m.face('wood',.59,[ring[k],cell[k],cell[l],ring[l]],[.49,1,1,.49],0,uv);
    }
  }
}

function fruitTray(m,x,kind,bay) {
  const {box,rand}=m;
  const peel=[
    ['#c3712a','#a35a24','#c68331','#cb8039'],
    ['#93a33b','#db9639','#9dab4e','#d3c15a'],
    ['#c35423','#be3e21','#9d2720','#dfa641'],
  ][kind];
  const missing=[[2,6,10,11],[0,1,3,4,5,8,9,10],[0,1,4,5,7,9,11],[1,4,5,7,8,9,11],[1,3,4,6,7,8,10,11],[0,1,4,5,6,8]];
  const gaps=missing[kind+(bay>0?3:0)];
  for(const side of BOTH) {
    box('wood',.89,x,2.314,-.51+.268*side,.915,.1,.036,.006,.69);
    box('wood',.77,x+.426*side,2.325,-.51,.035,.128,.502,.006);
  }
  const fruit=[];
  for(let i=0;i<12;i++){
    const a=rand(-1,1),b=rand(-1,1);
    if(gaps.includes(i))continue;
    const row=Math.floor(i/4),u=x+(i%4-1.5)*.184+(row%2-.5)*.043+.019*a;
    const z=-.51+(row-1)*.164+.022*b, r=.065+.011*b;
    const h=r*(kind===1?2.418+.245*a:1.792+.191*a);
    const fallen=kind===1 && bay<0 && i===7; // The adjacent cell is empty.
    const foot=produce(m,u,z,r,h,kind,peel[(i+row+kind)%4],a+b*3.68,(i+kind)%3===1,2.2835,fallen);
    fruit[i]={u,z,r,h,foot};
  }
  trayBoard(m,x,fruit);
  if(kind!==1){
    // Nest the upper fruit between three neighbours. Its height comes
    // from the individual supporting radii, not an arbitrary row offset.
    const cluster=[2,3,6].map(i=>fruit[i]).filter(Boolean);
    if(cluster.length===3){
      const u=cluster.reduce((s,q)=>s+q.u,0)/3,z=cluster.reduce((s,q)=>s+q.z,0)/3,r=.073;
      const height=Math.max(...fruit.filter(Boolean).map(q=>{
        const d=(q.r+r)**2-(q.u-u)**2-(q.z-z)**2;
        return d>0?q.h*.5+Math.sqrt(d)-r:0;
      }));
      produce(m,u,z,r,.138,kind,peel[2],1.037,true,2.2835+height);
    }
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
      box('grit',.47,x,2.039,.069,.372,1.334,.468);
      box('ashlar',.93,x,2.739,.07,.62,.16,.718,.018);
      for(let i=0;i<5;i++) {
        const tone=rand(.72,.97)*(.64+.091*i);
        const wet=Math.max(0,.72-i*.19);
        const shade=[tone*(.83-.39*wet),tone*(.88-.15*wet),tone*(.92-.36*wet)];
        const offset=.008*Math.sin(2.7*x+4.091*i);
        box('grit',shade,x+offset,1.524+i*.253,.074-offset,.47,.246,.611,.011+Math.abs(offset),.61);
      }
    }
    box('wood',.65,0,3.56,-1.198,.215,.226,2.319,.011);
    for(const x of [-2,2]){
      const pts=(i,r=0)=>[x+(1.74+r)*Math.cos(i*Math.PI/16),2.805+(.855+r)*Math.sin(i*Math.PI/16)];
      for(let i=0;i<16;i++){
        const p=pts(i),q=pts(i+1);
        // Mortar lies behind individual voussoirs. The underside of each
        // wedge shares the front edge and runs the full depth of the vault.
        // Mortar closes the front, rear and intrados between blocks.
        // Only the two ends need radial faces.
        slab('grit',.29,[p,pts(i,.216),pts(i+1,.216),q],.105,.653,.42,i*.611,[!i,i===15]);
        const l=i+.018,u=i+.982,trim=i===8?.271:.216;
        const a=pts(l,-.017),b=pts(u,-.017),tone=rand(.69,1.08);
        slab('grit',tone,[a,pts(l,trim),pts(u,trim),b],.112,.696,.43,i*.511);
        const depth=.473+.009*Math.sin(i*7.83+x);
        const front=[a,pts(l,trim),pts(u,trim),b];
        const inner=[pts(l+.034,-.009),pts(l+.034,trim-.019),pts(u-.034,trim-.019),pts(u-.034,-.009)];
        const inset=inner.map(([x,y])=>[x,y,depth]);
        m.face('grit',tone,inset,[.71,.97,1,.84],i*.39);
        for(let k=0;k<4;k++){
          const j=(k+1)%4;
          m.face('grit',tone,[[...front[k],.459],[...front[j],.459],inset[j],inset[k]],[.54,.55,.9,.8],i*.39);
        }
        const top=3.94;
        slab('stone',.78,[p,[p[0],top],[q[0],top],q],-.098,.34,1,i*.617,[i===0,i===15]);
      }
      // Oak boards close the underside of the upper shop. Lift each end
      // onto a ledger so the rear of the vault has no exposed stone seams.
      for(let j=0;j<9;j++){
        const z=-.3545-j*.218;
        box('wood',.61+.11*Math.sin(j*9.237+x),x,3.662,z,3.872,.091,.214);
      }
      for(const dx of [-1.551,-.677,.677,1.551]) {
        box('wood',.71,x+dx,3.535,-1.237,.135,.183,2.101,.018);
      }
      box('wood',.65,x,2.505,-2.35,3.77,2.28,.36);
      // Shuffle a finite stock to keep both shelf variety and the maximum
      // lid count independent of the seed.
      const stock=[0,1,2,3,0,1,2,3,0,1,2,3,0,1,3];
      for(let i=stock.length-1;i>0;i--){
        const j=Math.floor(rand(0,i+1));
        [stock[i],stock[j]]=[stock[j],stock[i]];
      }
      let stacked=false;
      for(const y of [1.88,2.433,2.94]){
        box('plank',.77,x,y,-1.91,3.32,.098,.48);
        for(let j=0;j<6;j++){
          const k=rand(.658,1.184);
          const color=['#8c4829','#6d8478','#654139','#d3ac7b','#4e6069','#bc7033'][Math.floor(rand(0,6))];
          // A partly cleared shelf exposes more of the dark backboard.
          // The two counters have different stock and clearances.
          const row=y<2?0:y<2.8?1:2;
          const vacant=(x>0?[[1,4,5],[2,3,4],[0,5]]:[[2,3,4],[0,4],[1,2,5]])[row];
          if(vacant.includes(j))continue;
          const shift=.095*Math.sin(j*7.872+y*14+x*3.7)+(j===5?-.088:j===0?.084:0);
          const u=x-1.29+j*.509+shift,z=-1.91+.087*Math.cos(k*12+j*.52);
          const radiusScale=.899+.148*Math.cos(u*23.77+k*6.41);
          if(j===3 && y>2.9 && x>0){
            parcels(m,u,y+.049,z);
            continue;
          }
          const ware=stock.pop();
          // Leave space below the serving height for wrapping and returns.
          // The lower board sits directly behind the solid counter front.
          if(y<2 || (row===2 && j===(x>0?4:0)))continue;
          const shape=[
            [[0,.084,.42],[.049,.129],[.111,.151],[.178,.118],[.192,.13],[.192,.106],[.137,.103,.28]],
            [[0,.077,.42],[.153,.108],[.237,.063],[.333,.04],[.347,.05],[.367,.041],[.368,.022,.23]],
            [[0,.104,.42],[.109,.148],[.201,.141],[.27,.106],[.282,.121],[.303,.108],[.291,.101,.48]],
            [[0,.08,.42],[.096,.136],[.167,.148],[.245,.131],[.308,.065],[.338,.073],[.347,.059,.51]],
          ][ware];
          // Polished storage jars, porous jugs and matte bowls each catch
          // the oil lamp differently. Darken the tool ridges below the lip.
          const finish=ware===1 || (ware===0 && j%2===0) ? 'pottery' : 'glaze';
          const course=shape.map(([a,r,b],i)=>{
            const ridge=.91+.087*Math.sin(i*6.89+u*5.331+y*11.7);
            const wear=i===shape.length-2 && ware===1?.66:1;
            return [a*k,r*radiusScale*(1+.023*Math.sin(u*32+i*1.4)),(b??1)*ridge*wear];
          });
          // Spend the creases recovered from the circular lip on the
          // vessel's shoulders. The raised foot, thrown body and cut rim
          // meet with different tangents; leave the turn into the mouth crisp.
          const lip=[];
          const cuts=ware===3 ? [3,row===1?3:2,2,2]
            : ware===1 ? [4,3,row===1?2:1] : [3,row===1?3:2,3];
          for(let l=0;l<course.length;l++){
            const a=course[l],b=course[l+1];
            lip.push(a);
            if(!cuts[l]||!b||!course[l+2])continue;
            const p=course[l-1]??[a[0]-(b[0]-a[0]),a[1]*.39],q=course[l+2];
            const slope=(f,g)=>(g[1]-f[1])/Math.max(.003,g[0]-f[0]);
            const h=b[0]-a[0];
            const tangent=(f,g)=>f*g<0?0:2*f*g/(f+g||1);
            const mid=slope(a,b);
            const start=tangent(slope(p,a),mid),end=tangent(mid,slope(b,q));
            const steps=cuts[l];
            for(let k=1;k<steps;k++){
              const t=k/steps;
              const radius=a[1]+h*(mid*t*t*(3-2*t)+t*(1-t)*((1-t)*start-t*end));
              lip.push([a[0]+t*h,radius,a[2]+t*(b[2]-a[2])]);
            }
          }
          // The foot sits flush on a continuous shelf. Keep the interior
          // of the vessel closed without the coincident lower cap.
          const sides=row===1?25:19,angle=u*.711;
          turn(finish,color,u,y+.049,z,lip,sides,angle,false,true);
          const [rise,radius]=lip.at(-1);
          m.face(finish,color,Array.from({length:sides},(_,i)=>{
            const a=angle+i*TAU/sides;
            return [u+Math.sin(a)*radius,y+.049+rise,z+Math.cos(a)*radius];
          }),Array(sides).fill(.184));
          if(ware===1){
            turn('brass','#c1904c',u,y+.049+.245*k,z,[[0,.066*radiusScale],[.017,.065*radiusScale]],10,0,false);
            turn('wood',.724,u,y+.049+.36*k,z,[[0,.039*radiusScale],[.034,.032*radiusScale]],9);
          }
          if(ware===0 && k<.972 && !stacked){
            stacked=true;
            // The smaller bowl seats on the inside floor. Its narrow foot
            // clears the lower lip before the second belly flares out.
            const nested=[[0,.072,.22],[.026,.078,.28],[.054,.093,.42],[.078,.118,.79],
              [.102,.136],[.12,.139],[.139,.135],[.167,.116],[.179,.119],
              [.182,.104,.82],[.126,.092,.19]];
            turn('glaze','#6e594e',u,y+.049+rise,z,
              nested.map(([a,r,b])=>[a*k,r*radiusScale,b]),17,angle,'lip',true);
          }
          if(ware===2)turn('wood',.76,u,y+.049+.294*k,z,[[0,.109*radiusScale],[.024,.117*radiusScale],[.056,.069],[.071,.033]],17);
        }
      }
      // Empty recessed bays remain legible even when the lower shutters close.
      for(const u of BOTH)box('wood',.74,x+u*1.52,2.31,-1.04,.119,1.9,.13);
      box('wood',.75,x,3.225,-1.04,3.24,.125,.136);
      for(let j=0;j<3;j++){
        if(j===(x<0?0:2))continue;
        const y=3.161-rand(.042,.238),u=x-1.194+j*1.147+.112*Math.cos(x*3+j*2);
        if(j!==1){
          // A brass hook on the beam remains free for hanging stock.
          const eye=[u,3.152,-1.04],bend=[u,3.064-.037*Math.sin(y*32),-.998];
          beam('brass',dark,eye,bend,.014);
          beam('brass',copper,bend,[u+.044,bend[1]-.021,-.979],.015);
          beam('brass',dark,[u+.044,bend[1]-.021,-.979],[u+.071,bend[1]+.026,-.98],.013);
          turn('brass',copper,u,3.132,-1.04,[[0,.027],[.033,.033]],9);
          continue;
        }
        beam('brass',dark,[u,3.224,-1.04],[u,y,-1.04],.018);
        turn('brass',copper,u,3.132,-1.04,[[0,.027],[.033,.033]],8);
        lantern(m,u,y-.506,-1.04,'counter');
        const [lx,ly,lz]=m.place([u,y-.284,-1.04]);
        const lamp={x:lx,y:ly,z:lz,color:'#ffb965',intensity:3.19,distance:3.36,dayGain:.82};
        counterLamps.push(lamp);
        m.lights.push(lamp);
      }
      box('wood',.81,x,1.775,-.53,3.18,.787,.77,.024);
      for(const dx of [-1.495,-.763,-.041,.698,1.495]) {
        box('wood',.82,x+dx,1.754,-.125,.068,.741,.041,dx===-.041?.003:0);
        for(const y of [1.474,2.036])box('brass',dark,x+dx,y,-.102,.022,.022,.013);
      }
      box('plank',1,x,2.18,-.53,3.28,.093,.94,.017);
      for(let j=0;j<3;j++) {
        const center=x+.982*(j-1);
        if(x<0 && j===0)harvestBasket(m,center,2.227,-.48);
        else if(x>0 && j===2)parcels(m,center,2.227,-.42);
        else at(center,0,-.51+.066*Math.sin(x+j*4.27),.081*Math.sin(x*2.111+j*2.37),()=>{
          at(0,0,.51,0,()=>fruitTray(m,0,j,x));
        });
      }
      scraps(m,x,2.228,Math.sign(x));
    }
    box('wood',.78,0,4.023,-1.822,8.89,.256,4.94,.022);
    box('wall','#e9d7b8',0,5.34,-1.79,8.52,2.66,4.55);
    // Full-width ledger ties the outer knees into masonry above the arches.
    box('wood',.63,0,3.772,.395,8.61,.216,.27,.019);
    for(const u of [-4.21,-2.665,0,2.665,4.21]){
      for(const z of [.526,-4.107])box('wood',.68,u,5.384,z,.188,2.59,.188,z>0?.02:0);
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
        for(let i=0;i<4;i++)for(let j=0;j<4;j++) {
          const point=(a,b)=>[(a-2)*.335,5.39+(b-2)*.421,.011];
          const q=[point(i,j),point(i+1,j),point(i+1,j+1),point(i,j+1)];
          m.face('window',heat,q,q.map(([u,y])=>.086+.85/(1+7*(u+.34*side)**2+5*(y-5.14)**2)));
        }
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
        box('roof',rand(.6,.89),x,y,.964,.322,.149,.442);
      }
      box('wood',.63,side*4.542,6.56,-1.74,.125,.202,5.686,.015);
    }
    box('wood',.71,0,7.532,.54,.168,2.244,.144,.01);
    box('wood',.81,0,6.654,.54,8.52,.224,.186,.014);
    m.flue(2.145,7.5875,9.7145,-2.27,.54,.639,[2.145,9.805,-2.27]);
    box('ashlar',1,2.145,9.7,-2.27,.697,.209,.823);
    arch('brass',copper,0,7.444,.601,.419,.419,.076,.1,24,0,TAU);
    for(const side of BOTH)lampBracket(side);
    function lampBracket(side){
      const x=side*3.49;
      beam('brass',dark,[x,4.69,.56],[x,4.77,1.143],.062);
      beam('brass',copper,[x,4.43,.54],[x,4.738,.968],.037);
      lantern(m,x,4.235,1.064,'sconce');
      m.lights.push({x:1.34,y:4.443,z:x,color:'#ffd391',intensity:4,distance:5.06,dayGain:.043});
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

const thwartThickness=.067,thwartHeight=.331;
export const seatHeight=thwartHeight+thwartThickness/2;

function skiff(T,h,surface){
  const m=workshopMesh(T,{...h,kind:'ferry'},surface);
  const {box,face,beam}=m;
  const count=53,railSamples=83;
  const section=(j,i,inner=0)=>{
    const param=j*2/count-1;
    const t=param*(1.253-.253*param*param), flare=1-.91*Math.pow(Math.abs(t),2.45);
    const radii=[.21,.431,.551,.627,.672], lift=[-.159,-.032,.108,.248,.389];
    return [(radii[i]-inner)*flare,lift[i]+.149*t*t+inner*.42,1.46*t];
  };
  // Close the garboards below the loose rowing boards. The port and
  // starboard strakes used to terminate in two unconnected lower edges.
  for(let j=0;j<count;j++){
    const sole=(i,side)=>{
      const [x,y,z]=section(i,0);
      return [side*x,y,z];
    };
    face('wood',.27,[sole(j,-1),sole(j+1,-1),sole(j+1,1),sole(j,1)]);
  }
  for(const side of BOTH){
    const rib=(j,i,k=0)=>{const [x,y,z]=section(j,i,k);return [x*side,y,z]};
    // Sweep the rail as one continuous member rather than a chain of
    // overlapping boxes. Grain follows the keel across every subdivision.
    const crown=(j,k)=>{
      const a=k*TAU/7, index=j*count/railSamples;
      const start=rib(index-.003,4),end=rib(index+.003,4),center=rib(index,4);
      const [x,y,z]=end.map((v,i)=>v-start[i]);
      const len=Math.hypot(x,y,z),horizontal=Math.hypot(x,z);
      const right=[z/horizontal,0,-x/horizontal];
      const up=[-x*y/(horizontal*len),horizontal/len,-y*z/(horizontal*len)];
      const normal=right.map((v,i)=>v*Math.cos(a)+up[i]*Math.sin(a));
      return {p:center.map((v,i)=>v+.038*normal[i]),normal};
    };
    // The hard chine remains at the timber joint. Along its length, each
    // strake and inner lining has a continuous surface normal.
    const normal=(j,i,inner=0)=>{
      const [x0,y0]=rib(j,i,inner), [x1,y1]=rib(j,i+1,inner);
      const [a,b,c]=rib(j-.002,i,inner), [u,v,w]=rib(j+.002,i,inner);
      const dx=x1-x0,dy=y1-y0;
      const n=[dy*(w-c),-dx*(w-c),dx*(v-b)-dy*(u-a)];
      const k=side*(inner?-1:1)/Math.hypot(...n);
      return n.map(q=>q*k);
    };
    let length=0;
    for(let j=0;j<railSamples;j++){
      const p=rib(j*count/railSamples,4),q=rib((j+1)*count/railSamples,4);
      const distance=Math.hypot(...p.map((v,i)=>v-q[i]));
      for(let k=0;k<7;k++){
        const a=[crown(j,k),crown(j,k+1),crown(j+1,k+1),crown(j+1,k)];
        m.curvedFace('wood',1.24,a.map(v=>v.p),a.map(v=>v.normal),undefined,
          (_,idx)=>[length+(idx>1?distance:0),.034*(k+(idx===1||idx===2?1:0))]);
      }
      length+=distance;
    }
    const grain=([,y,z])=>[z,y];
    const trim=(j,i,k)=>{
      const [x,y,z]=rib(j,i);
      return [x+(k===1?.024:0)*side,y+(k-1)*.014,z];
    };
    for(let j=0;j<count;j++){
      for(let i=0;i<4;i++){
        const outer=[rib(j,i),rib(j,i+1),rib(j+1,i+1),rib(j+1,i)];
        const inner=[rib(j,i,.042),rib(j+1,i,.042),rib(j+1,i+1,.042),rib(j,i+1,.042)];
        const dark=[.27,.36,.63,.85][i],light=[.38,.59,.82,.96][i];
        const outerTone=[dark,light,light,dark];
        const left=normal(j,i),right=normal(j+1,i);
        const inside=normal(j,i,.042),next=normal(j+1,i,.042);
        const outerNormals=[left,left,right,right],innerNormals=[inside,next,next,inside];
        m.curvedFace('wood',i===2?h.tint:i===3?.93:.74,side>0?outer:outer.reverse(),
          side>0?outerNormals:outerNormals.reverse(),side>0?outerTone:outerTone.reverse(),grain);
        m.curvedFace('plank',.88,side>0?inner:inner.reverse(),
          side>0?innerNormals:innerNormals.reverse(),side>0?[.54,.54,.93,.93]:[.93,.93,.54,.54],grain);
        if(!i)continue;
        for(let k=0;k<2;k++){
          const q=[trim(j,i,k),trim(j,i,k+1),trim(j+1,i,k+1),trim(j+1,i,k)];
          face('wood',k?.87:.45,side>0?q:q.reverse(),undefined,0,grain);
        }
      }
      if(j%8===4){
        for(let i=0;i<4;i++)beam('wood',.61,rib(j,i,.06),rib(j,i+1,.06),.043,.06);
      }
    }
    const end=side*1.46;
    beam('wood',.88,[0,-.025,end*.94],[0,.618,end],.136,.107,.014);
    box('brass',copper,0,.557,end,.139,.085,.114,.013);
    // Rake the thwarts to fit inside the narrowing strakes. A rectangular
    // seat intersects both cheeks at its two outer corners.
    m.at(0,0,0,side>0?0:Math.PI,()=>{
      for(let j=0;j<3;j++){
        const z=.738+j*.087,r=.514*(1-.91*((z+.047)/1.46)**2.45);
        box('wood',1.16-j*.117,0,.273,z,r*2,.052,.085,.008);
      }
      for(const s of BOTH){
        beam('wood',.86,[s*.251,.04,.824],[s*.348,.251,.824],.054);
        for(const z of [.738,.911])box('brass',dark,s*.302,.301,z,.015,.004,.015);
      }
    });
    // Lay the two looms head to tail on the port rail. Their taper
    // seats the lower one on the rising rail at two points 0.964 m apart.
    // Neither the central passenger nor the hauling line crosses the oars.
    const rings=[[-1.065,.017,.017],[-1.046,.022,.022],[-.862,.019,.019],
      [-.786,.025,.025],[.613,.023,.023],[.741,.035,.02],[.888,.072,.017],
      [1.078,.081,.013],[1.161,.058,.012],[1.189,.017,.009]];
    const point=(j,i)=>{
      const [z,r,h]=rings[j],a=TAU*i/8;
      const dx=r*Math.cos(a), scoop=j<=4?0:(dx/r)**2*.012;
      const len=z-.062, base=.466078+(side<0?.047576:0);
      const pitch=.00143,c=Math.cos(pitch),s=Math.sin(pitch);
      const dy=h*Math.sin(a)+scoop;
      const norm=[side*Math.cos(a)*h,c*Math.sin(a)*r,s*Math.sin(a)*r];
      const size=Math.hypot(...norm);
      return {p:[-.64+side*dx,base+c*dy-s*side*len,s*dy+c*side*len],
        n:norm.map(v=>v/size),texture:[len,(i/8)*TAU*r]};
    };
    for(let j=0;j<rings.length-1;j++)for(let i=0;i<8;i++){
      const q=[point(j,i),point(j,i+1),point(j+1,i+1),point(j+1,i)];
      m.curvedFace('wood',j<2?.83:j>=6?1.19:1.31,q.map(k=>k.p),q.map(k=>k.n),
        [.84,.92,1,.97],(_,k)=>q[k].texture);
    }
    for(const j of [0,rings.length-1]){
      const cap=Array.from({length:8},(_,i)=>point(j,i).p);
      face('wood',.84,j?cap:cap.reverse());
    }
    // Continuous retaining strap. Share the bends so there are no
    // buried end faces or open mitres between adjoining lengths.
    const wrap=[[-.672,.408],[-.666,.514],[-.658,.532],[-.64,.54],[-.622,.532],[-.614,.514],[-.605,.408]];
    const seam=wrap.map(([x,y],j)=>{
      const a=wrap[Math.max(0,j-1)],b=wrap[Math.min(wrap.length-1,j+1)];
      const u=b[1]-a[1],v=a[0]-b[0],k=.004/Math.hypot(u,v),z=.482*side;
      return [[x,y,z-.016],[x+k*u,y+k*v,z-.016],[x+k*u,y+k*v,z+.016],[x,y,z+.016]];
    });
    for(let j=1;j<seam.length;j++)for(let i=0;i<4;i++){
      const n=(i+1)%4,p=seam[j-1],q=seam[j];
      face('wood',1.62,[p[i],q[i],q[n],p[n]]);
    }
  }
  for(let i=-2;i<=2;i++)box('plank',.88,.129*i,.043,0,.123,.054,2.213-.15*i*i,.007);
  for(let k=-1;k<=1;k++)box('wood',.94+.18*k,0,thwartHeight,.106*k,1.166,thwartThickness,.103,.015);
  // The haulage cable passes over the starboard rail. Oars are stowed
  // while the boat is guided between the two iron rings on shore.
  box('wood',.83,.618,.414,0,.326,.081,.257,.013);
  m.turn('brass',copper,.641,.449,0,[[0,.112],[.025,.11],[.04,.073],
    [.079,.073],[.092,.114],[.113,.113]],36,0,'lip',true);
  m.turn('brass',dark,.641,.562,0,[[0,.046],[.022,.046]],16,0,'lip');
  lantern(m,0,.598,1.381,'skiff');
  return m.finish();
}

function towline(T,surface){
  const g=new T.BufferGeometry(),wrap=6,span=11,turn=10,drop=3,steps=wrap+span+turn+drop,sides=5;
  const index=[],uv=[],color=[];
  for(const side of BOTH)for(let j=0;j<=steps;j++)for(let i=0;i<=sides;i++){
    const k=uv.length/2;
    uv.push(j*.112,i*.025);
    const fade=.71+.217*Math.cos(2*TAU*i/sides+1.36*j);
    color.push(.58*fade,.4*fade,.23*fade);
    if(i&&j)index.push(k-sides-2,k-1,k,k-sides-2,k,k-sides-1);
  }
  const p=new T.BufferAttribute(new Float32Array(color.length),3);
  p.setUsage(T.DynamicDrawUsage);
  g.setAttribute('position',p);
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new T.Float32BufferAttribute(color,3));
  g.setIndex(index);
  const cable=new T.Mesh(g,surface('wood',{vertexColors:true,side:T.DoubleSide}));
  cable.name='skiff-haulage';
  cable.castShadow=cable.receiveShadow=true;
  const fair=new T.Vector3(),end=new T.Vector3(),delta=new T.Vector3();
  const v=new T.Vector3(),w=new T.Vector3();
  function follow(boat,surge,t,motion,level){
    cable.visible=boat.visible;
    boat.updateMatrix();
    let k=0;
    for(const side of BOTH){
      // A continuous turn around the fairlead. Its 73 mm waist carries
      // a 16 mm radius line between the two lips. The two half turns
      // share a seam on the back and leave on opposite tangents.
      const drum=.091;
      for(let j=0;j<wrap;j++){
        const a=Math.PI*(j/wrap-1),c=Math.cos(a),s=Math.sin(a);
        for(let i=0;i<=sides;i++){
          const phi=TAU*i/sides,r=drum+side*.016*Math.sin(phi);
          const y=.5085+.016*Math.cos(phi);
          fair.set(.641+r*c,y,side*r*s).applyMatrix4(boat.matrix);
          p.setXYZ(k++,fair.x,fair.y,fair.z);
        }
      }
      fair.set(.641+drum,.5085,0).applyMatrix4(boat.matrix);
      // Pass the bight through the eye beside its inboard shank.
      // Tube centre clearance covers both timber tar and the rope radius.
      const eyeX=1.721,eyeZ=6.246,eyeR=.039;
      end.set(eyeX+eyeR,3.687,side*eyeZ);
      delta.subVectors(end,fair);
      const length=delta.length();
      const relief=motion*(.009*Math.sin(t*1.53+1.8*side)+.006*Math.cos(t*2.46+.34*length));
      // The loaded end straightens. The slack side sheds the load into
      // a travelling belly instead of stretching a straight segment.
      // The ferryman hauls in the loose end as the water rises. Limit the
      // sag using the clearance of both bearings. For a parabolic rope
      // the limiting sag is (sqrt(a) + sqrt(b))² / 4.
      const a=Math.max(0,fair.y-level-.089), b=Math.max(0,end.y-level-.068);
      const limit=.25*(Math.sqrt(a)+Math.sqrt(b))**2;
      const bow=Math.min(limit,length*(.042-.022*surge*side+relief)+Math.min(.074,.01*length));
      v.set(delta.z,0,-delta.x).normalize();
      for(let j=0;j<span;j++){
        const fraction=j/span;
        const lift=motion*Math.min(.048,.094*limit)*Math.sin(4.21*t-length*.98*fraction+side)*Math.sin(fraction*Math.PI);
        const h=4*bow*fraction*(1-fraction)+lift;
        const flutter=motion*.071*Math.sin(t*2.11-length*.51*fraction)*Math.sin(Math.PI*fraction);
        w.copy(delta);w.y-=4*bow*(1-2*fraction);w.cross(v).normalize();
        for(let i=0;i<=sides;i++){
          const a=i*TAU/sides,x=.016*Math.sin(a)+flutter,y=.016*Math.cos(a);
          p.setXYZ(k++,fair.x+fraction*delta.x+x*v.x+y*w.x,
            fair.y+fraction*delta.y-h+y*w.y,fair.z+fraction*delta.z+x*v.z+y*w.z);
        }
      }
      // Turn around the metal and double the end back down through
      // the aperture. Both ends of the line belong to this same mesh.
      for(let j=0;j<=turn+drop;j++){
        const a=TAU*Math.min(turn,j)/turn,ca=Math.cos(a),sa=Math.sin(a);
        const tail=Math.max(0,j-turn);
        const cx=eyeX+eyeR*ca+.012*tail;
        const cy=end.y-.045*Math.min(1,j/turn)-.029*tail*tail;
        const cz=eyeZ+eyeR*sa+.043*tail-.011*tail*tail;
        for(let i=0;i<=sides;i++){
          const phi=TAU*i/sides, radius=.016-tail*.00084;
          const u=radius*Math.sin(phi),h=radius*Math.cos(phi);
          const droop=Math.atan(tail*2.11);
          p.setXYZ(k++,cx+side*ca*u,cy+h*Math.cos(droop),side*cz+sa*u+side*h*Math.sin(droop));
        }
      }
    }
    p.needsUpdate=true;
    g.computeVertexNormals();
    g.computeBoundingSphere();
  }
  return {cable,follow};
}

export function buildTideway(T,h,surface){
  // Preserve the uninterrupted cobble collision batch but sample only
  // mortar grain in the exposed joints, never an entire second paving.
  const m=workshopMesh(T,h,(slot,options)=>surface(slot==='cobble'?'grit':slot,options));
  paving(m);
  landings(m);
  const counterLamps=arcade(m);
  const wetStone=workshopMesh(T,{...h,kind:'slip'},surface);
  paveSlip(m,wetStone,streetY);
  const root=m.finish(),boat=skiff(T,h,surface);
  root.add(...wetStone.finish().children.slice());
  root.add(boat);
  // The stallkeepers shutter the lower counter at the flood line.
  const slats=workshopMesh(T,{...h,kind:'storm'},surface);
  for(const z of [-2,2]){
    for(let j=0;j<22;j++){
      const x=.157*(j-10.5),top=2.805+.89*Math.sqrt(1-(x/1.74)**2);
      const dye=j%5===0?.83:.69;
      const rib=(u,t)=>[[u,1.37,z+x+t],[u,top,z+x+t]];
      const shape=[rib(2.405,-.076),rib(2.321,-.076),rib(2.315,-.068),
        rib(2.315,.069),rib(2.405,.076)];
      for(let k=0;k<shape.length;k++){
        const a=shape[k],b=shape[(k+1)%shape.length];
        slats.face('wood',dye,[a[1],a[0],b[0],b[1]],[1,.42,.48,.97],x);
      }
    }
    // Iron dogs pass through water-darkened oak ledgers.
    for(const y of [1.672,2.516]) {
      slats.box('wood',y<2?.47:.681,2.273,y,z,.096,.157,3.436,.016);
      for(const k of [-1.48,-.69,.37,1.48]){
        // Flush iron plate on the front face, with a separate raised dog.
        slats.face('wood','#443729',[[2.224,y-.061,z+k-.052],[2.224,y-.061,z+k+.052],
          [2.224,y+.061,z+k+.052],[2.224,y+.061,z+k-.052]]);
        slats.box('wood','#837965',2.207,y+.01*Math.cos(k*32),z+k,.04,.044,.042);
      }
    }
  }
  const gates=slats.finish();
  root.add(gates);
  const haul=towline(T,surface);
  gates.add(haul.cable);
  const pavingMat=root.getObjectByName('tideway-cobble').material;
  const wetFinish=root.getObjectByName('slip-grit').material;
  let wet=false,level=SILL;
  root.userData.deck={halfW:1.21,halfD:END,at:streetY,
    contains:(_x,z)=>!wet || streetY(z)>=level+.02};
  function setLevel(y){
    level=y;
    wet=level>SILL+.00001;
    boat.visible=wet && level<LAND-.09;
    haul.cable.visible=boat.visible;
    gates.visible=wet;
    for(const lamp of counterLamps)lamp.intensity=wet?0:(lamp.burn??3.19);
    pavingMat.roughness=wet?.32:.53;
    wetFinish.roughness=wet?.34:.56;
  }
  root.userData.havenTick=t=>{
    for(const lamp of counterLamps) {
      lamp.burn=3.19+.23*Math.cos(t*8.213+lamp.z)+.15*Math.sin(t*4.701+lamp.x);
      lamp.intensity=wet?0:lamp.burn;
    }
  };
  function move(z,t,reduced,speed=0,waveHeight){
    // The actual keel tapers to a shallow draft as the first inches of water
    // arrive. The rowing deck never descends into the stone surface.
    const lift=Math.max(0,SILL+.192-level);
    const surge=Math.max(-1,Math.min(1,speed/2.4));
    // The boat settles as the stem enters its shallow cradle. The berth
    // moves with tide, so damping must follow remaining travel as well.
    const reach=T.MathUtils.smoothstep(berth(level)-Math.abs(z),.05,1.42);
    const motion=reduced?0:Math.min(1,Math.max(.076,(level-SILL-.12)/.68))*(.39+.61*reach);
    // Sample the same long and short waves at bow and stern. The change of
    // immersion creates pitch, while the mean determines displacement.
    const e=root.matrixWorld.elements;
    const surfaceAt=(x,k,lag)=>waveHeight(e[12]+e[0]*x+e[8]*k,e[14]+e[2]*x+e[10]*k,lag)/Math.max(.1,e[5]);
    const height=k=>waveHeight?T.MathUtils.clamp(surfaceAt(0,k,.128)*1.18,-.124,.124)
      :.097*Math.sin(1.71*t+.66*k)+.034*Math.sin(2.71*t-1.17*k+.62)+.018*Math.sin(4.18*t+.67*k-1.63);
    const bow=height(z+1.05), stern=height(z-1.05);
    const trim=-.042*surge*Math.abs(surge);
    const pitch=motion*((stern-bow)/2.1+trim+.015*surge*Math.sin(3.81*t+.47*z));
    const list=waveHeight?T.MathUtils.clamp((surfaceAt(.51,z,.163)-surfaceAt(-.51,z,.163))*1.65,-.139,.139)
      :.117*Math.sin(1.53*t+.41*z);
    const roll=motion*(list+.036*Math.sin(2.46*t-z)+.024*surge*Math.cos(3.3*t));
    // An oblique wave crosses the starboard quarter. The line tugs
    // the gunwale before the mass settles back under the fairlead.
    const pull=Math.sin(2.76*t-.58*z+.71);
    const heave=motion*((bow+stern)*.5-.015*surge*surge+.029*pull*reach);
    boat.userData.surge=speed;
    // The cable constrains sideways translation, even while paused.
    boat.position.set(0,level+lift+heave,z);
    const yaw=.075*Math.sin(t*.86+.73*z)+.031*Math.sin(t*1.63+.31*z);
    boat.rotation.set(pitch+.021*reach*motion*pull,motion*(yaw+.042*pull),roll-.021*reach*motion*pull);
    haul.follow(boat,surge,t,motion,level);
  }
  setLevel(SILL);
  move(berth(SILL),0,true);
  root.userData.passage={boat,setLevel,move};
  return root;
}
