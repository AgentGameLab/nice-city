import {writeFileSync} from 'node:fs';
import {inspectAssembly} from './wishdesk-contract.mjs';

// Public nc-assembly/1. A west-facing little octopus in a pool of sunset.
const ops = [];
const workId = 'star_tide';
const tau = Math.PI*2, {sin,cos}=Math;
const sample=(n,f)=>Array.from({length:n+1},(_,i)=>f(i/n));
const round=v=>JSON.parse(JSON.stringify(v,(_,n)=>typeof n==='number'?+n.toFixed(5):n));
const enamel=(color,emit=0,metalness=.05)=>({color,emit,metalness,roughness:.33,clearcoat:.48});
const gold=enamel('#ffb340',.28,.56), cream=enamel('#fff1be',.46), ink=enamel('#222346');
const aqua=enamel('#14c6c2',.18), foam=enamel('#b1fff6',.37), navy=enamel('#154168',.08,.32);
const at=(x=0,y=0,z=0,scale=1,yaw=0)=>({p:[x,y,z],scale,yaw});
const ring=(n,y,r,scale=1,start=0)=>Array.from({length:n},(_,i)=>{
  const a=i*tau/n+start;
  return at(-cos(a)*r,y,sin(a)*r,scale,a*360/tau);
});
const near=(radius,lift,turn,note,emit)=>({type:'reaction',when:'near',actor:'any',radius,lift,turn,note,emit,hold:1.35});
function assembly(id,position,size,materials,behaviors=[],meta={}) {
  const parts=[];
  const pack={format:'nc-assembly/1',materials,parts};
  const node={id:workId+'_'+id,kind:'box',transform:{p:position,r:[0,0,0],s:[1,1,1]},
    params:{size,color:materials[0].color,pack},meta:{workId,parcelId:'p_1_0',allowRemix:true,...meta}};
  if (behaviors.length) node.meta.behaviors=behaviors;
  if (!ops.length) node.name='Star Tide';
  ops.push({op:'add',node});
  function lathe(slot,points,segments=24,copies=[at()]) {parts.push({form:'lathe',slot,points,segments,copies});}
  function tube(slot,points,radius,segments=8,copies=[at()]) {parts.push({form:'rail',slot,points,radius,segments,copies});}
  function pearl(slot,r,h,copies,steps=6,segs=10) {
    lathe(slot,sample(steps,t=>[r*sin(t*Math.PI),-h*cos(t*Math.PI)]),segs,copies);
  }
  function halo(slot,x,y,z,r,width,n=40,copies=[at()]) {
    tube(slot,sample(n,t=>[x,y+r*sin(t*tau),z+r*cos(t*tau)]),width,8,copies);
  }
  return {lathe,tube,pearl,halo};
}
{
  const {lathe,tube,pearl,halo}=assembly('lagoon',[19,15,9.5],[3.64,4.57,4.48],
    [navy,aqua,foam,gold,cream],[],{approach:[13,9.5,Math.PI/2],
    titleI18n:{en:'Star Tide','zh-CN':'星潮小章鱼',ja:'星潮のタコ'}});
  // Navy pedestal with stepped golden pinstripes, turquoise foam and shell studs.
  lathe(0,[[0,0],[1.53,0],[1.69,.07],[1.69,.19],[1.53,.23],[1.56,.42],[1.69,.5],[1.67,.6],[0,.6]],40);
  lathe(3,[[1.49,.1],[1.73,.11],[1.73,.165],[1.49,.185]],40);
  lathe(3,[[1.55,.435],[1.7,.47],[1.71,.525],[1.55,.54]],40);
  lathe(1,[[0,.53],[1.69,.54],[1.69,.61],[1.48,.78],[.8,.84],[0,.85]],40);
  pearl(4,.061,.072,ring(18,.325,1.54),4,6);
  tube(2,sample(72,t=>[-1.59*cos(t*tau),.675+.068*sin(12*t*tau),1.59*sin(t*tau)]),.047,6);
  // Staggered curling wave crests behind and beside the leaping octopus.
  for (const sign of [-1,1]){
    const wave=[[0,.66,.99],[-.1,.8,1.35],[-.15,1,1.56],[-.15,1.25,1.6],[-.12,1.38,1.48],[-.16,1.35,1.36]]
      .map(([x,y,z])=>[x,y,sign*z]);
    tube(1,wave,.135,10);
    tube(2,wave.slice(2).map(([x,y,z])=>[x-.093,y+.044,z]),.071,8);
  }
  pearl(2,.083,.107,[-1,1].flatMap(s=>[at(-.54,1.17,1.51*s),at(-.6,.98,1.66*s,.53),at(-.25,1.54,1.23*s,.5)]));
  // Brass sunset hoop casting a silhouette behind the crown.
  halo(3,1.04,2.4,0,1.78,.071,56);
  halo(4,1.04,2.4,0,1.64,.022,48);
  const glints=[];
  for(let i=0;i<13;i++){
    const a=(i-6)*Math.PI/12, r=i%2?1.96:2.1;
    const point=r=>[1.04,2.4+cos(a)*r,sin(a)*r];
    tube(3,[point(1.79),point(r)],i%2?.025:.037);
    glints.push(at(...point(r),i%2?.62:1));
  }
  pearl(4,.062,.062,glints,4,6);
}
{
  const {lathe,tube,pearl}=assembly('pip',[18.92,15.68,9.5],[3.17,2.79,3.17],
    [enamel('#ff5f45',.17),enamel('#c72f52',.14),cream,ink,gold,enamel('#ffab86',.21)],
    [near(4.25,1.03,-17,67,'leap')]);
  // Eight rounded tentacles with contrasting little suction cups.
  const arms=ring(8,0,0,1,Math.PI/8);
  const line=[[-.35,.63,0],[-.64,.58,.02],[-.83,.4,.06],[-1.05,.29,.12],[-1.22,.34,.17],[-1.29,.5,.19]];
  tube(0,line,.183,12,arms);
  const rotated=(x,y,z)=>arms.map(({yaw})=>{
    const a=yaw*tau/360;
    return at(x*cos(a)+z*sin(a),y,z*cos(a)-x*sin(a));
  });
  pearl(0,.183,.183,rotated(-1.29,.5,.19),6,10);
  pearl(5,.074,.048,rotated(-1.31,.282,.17),4,6);
  pearl(2,.051,.036,rotated(-1.13,.123,.13),4,6);
  // Rounded head, apricot lower edge and cheeks. Facing the pier entrance (-X).
  lathe(5,[[0,.32],[.51,.38],[.74,.48],[.83,.59],[.89,.7],[.86,.75],[0,.76]],32);
  lathe(0,[[0,.64],[.87,.67],[.97,.86],[1.01,1.1],[1,1.38],[.94,1.58],[.81,1.78],[.64,1.92],[.42,2.03],[.16,2.07],[0,2.08]],40);
  const mirrored=(x,y,z)=>[at(x,y,z),at(x,y,-z)];
  pearl(3,.142,.189,mirrored(-.931,1.227,.374),8,14);
  pearl(2,.045,.051,[at(-1.05,1.294,.405),at(-1.054,1.294,-.34)]);
  pearl(5,.119,.068,mirrored(-.817,.988,.558));
  tube(3,sample(12,t=>[-1.011,1.052-.075*sin(t*Math.PI),.155*(2*t-1)]),.024);
  pearl(2,.055,.067,[at(-.766,1.683,-.39),at(-.667,1.766,-.42,.55)]);
  // Tiny 5-point royal coronet perched between the rays.
  lathe(4,[[.29,1.987],[.36,1.984],[.42,2.06],[.48,2.28],[.406,2.28],[.3,2.02]],30);
  lathe(1,[[.39,2.057],[.437,2.069],[.455,2.159],[.4,2.165]],30);
  const tips=ring(5,0,0);
  tube(4,[[-.397,2.223,-.227],[-.543,2.546,0],[-.397,2.223,.227]],.065,8,tips);
  pearl(2,.085,.085,ring(5,2.557,.55));
  pearl(2,.053,.067,ring(5,2.116,.438),5,8);
}
for (const s of [-1,1]){
  const lead=s<0;
  const {tube,pearl,halo}=assembly(lead?'dawn':'dusk',[18.7,16.25,9.5+s*1.81],[.89,1.14,1.02],
    [gold,cream,foam],[lead?near(5.8,.98,168,60,'first'):near(3.25,1.35,-168,76,'last')]);
  const star=sample(10,i=>{
    const r=Math.round(i*10)%2?.203:.427;
    return [0,.615+cos(i*tau)*r,sin(i*tau)*r];
  });
  tube(0,star,.055,8);
  pearl(1,.156,.156,[at(0,.615,0)],8,12);
  pearl(2,.047,.063,[at(0,.08,0),at(.05,.215,.35,.6),at(-.08,.936,-.29,.66)]);
  halo(1,.011,.615,0,.303,.013,24);
}
for (const {node} of round(ops)){
  const result=inspectAssembly(node.params);
  console.log(node.id,result);
  if(!result.ok) throw Error('Invalid assembly '+node.id);
}
writeFileSync('ops.json',JSON.stringify(round({ops}),null,1)+'\n',{encoding:'utf8',flag:'wx'});
