import { BOTH, TAU } from './architecture-mesh.js';

function dial(m) {
  const {arch,beam,face}=m;
  const gold='#e7bd71';
  const disk=Array.from({length:40},(_,j)=>[Math.cos(j*TAU/40),Math.sin(j*TAU/40),0]);
  face('pottery','#193034',disk);
  arch('brass',gold,0,0,0,1,1,.085,.15,32,0,TAU);
  arch('brass',gold,0,0,.029,.62,.62,.028,.04,24,0,TAU);
  for(let i=0;i<12;i++) {
    const x=Math.sin(i*TAU/12), y=Math.cos(i*TAU/12);
    beam('brass',gold,[x*.716,y*.716,.054],[x*.931,y*.931,.054],i%3?.049:.104,.046);
  }
  beam('brass',gold,[.137,-.132,.087],[-.396,.415,.087],.092,.061);
  beam('brass',gold,[-.16,-.083,.153],[.755,.392,.153],.064,.04);
}

function westDoor(m) {
  const {box,arch,beam,face,rand}=m;
  box('wood',.52,0,1.074,2.861,1.582,2.143,.199);
  for(let i=0;i<10;i++) box('wood',rand(.74,1.1),.144*(i-4.5),1.065,2.974,.141,2.122,.053,.009,.67);
  const fan=Array.from({length:13},(_,i)=>[.733*Math.cos(i*Math.PI/12),2.11+.705*Math.sin(i*Math.PI/12),2.932]);
  face('lit','#b7763b',fan);
  for(let i=1;i<6;i++) beam('wood',.86,[0,2.11,2.959],[fan[2*i][0],fan[2*i][1],2.959],.05,.064);
  box('wood',.81,0,2.103,2.955,1.53,.112,.179,.011);
  arch('ashlar',.87,0,2.11,2.876,.737,.7,.269,.398,15);
  arch('stone',.95,0,2.11,2.754,1.006,.973,.097,.569,15);
  for(const s of BOTH) {
    for(let j=0;j<6;j++) box('ashlar',rand(.79,1),s*.889,.176+j*.352,2.888,.314,.352,.428,.018);
    for(const y of [.27,1.77]) {
      box('metal',.53,.423*s,y,3.042,.628,.086,.074,.018);
      for(const x of [.201,.528]) box('brass','#c59959',x*s,y,3.087,.037,.037,.027,.009);
    }
    box('metal',.63,.112*s,1.185,3.024,.112,.204,.064,.012);
    arch('brass','#c18847',.112*s,1.085,3.063,.071,.089,.02,.026,12,0,TAU);
    box('stone',.93,s*.891,.18,2.893,.377,.36,.52,.027);
  }
  box('ashlar',1.06,0,.053,3.029,1.505,.106,.462,.023);
}

export function buildBelfry(m) {
  const {turn,at,arch,beam,box,slab,tint}=m;
  const metal='#bd8a4d';
  const drum=(slot,shade,y,r,h)=>turn(slot,shade,0,y,0,[[0,r,.68],[h,r]],8,TAU/16);
  m.block(-2.91,2.91,-2.91,2.91);
  m.block(-1.07,1.07,2.91,3.125);
  turn('stone',1,0,0,0,[[0,3.17,.54],[.52,3.17],[.77,2.986],[2.3,2.986],[2.57,2.72]],8,TAU/16);
  drum('wall',tint,2.57,2.675,6.54);
  drum('stone',.91,8.97,2.94,.3);
  drum('wood',.8,9.27,3.14,.23);
  westDoor(m);
  for(let j=0;j<8;j++) at(0,0,0,j*TAU/8,()=>{
    const x=2.675*Math.sin(TAU/16);
    box('stone',.85,x,5.8,2.461,.28,6.68,.32,.027,.62);
    box('wood',.77,x,10.97,2.47,.33,3.29,.33,.018);
    box('stone',.92,x,9.72,2.47,.468,.46,.46,.026);
    box('stone',.94,x,11.83,2.47,.489,.136,.41,.023);
    arch('stone',1,0,11.74,2.47,x-.16,.784,.207,.303,12);
    beam('wood',.72,[x,8.1,2.43],[x,9.35,2.91],.169,.233,.016);
    // The gallery's rails turn into the corner piers, leaving the bell visible.
    box('wood',.92,0,10.211,2.556,2.07,.087,.105,.012);
    box('wood',.7,0,9.656,2.556,2.07,.091,.102);
    for(let k=-4;k<=4;k++) {
      box('wood',.97,k*.185,9.924,2.556,.067,.537,.066);
      box('wood',.87,k*.185,10.114,2.556,.091,.086,.085);
    }
    for(const sign of BOTH) {
      beam('wood',.8,[sign*x,11.26,2.36],[0,12.65,2.36],.18,.185,.015);
      box('stone',.93,sign*.391,4.357,2.524,.1,1.83,.19,.012);
    }
    box('wood',.52,0,4.353,2.469,.761,1.8,.059);
    // Recess the amber glazing in the jamb. The light source sits on
    // one side of the spiral stair, with unlit landings between bays.
    const phase=m.seed*.513+j*TAU/8,lit=.5+.5*Math.cos(phase);
    const lamp=lit>.31,offset=.237*Math.sin(phase*2.7);
    const center=4.18+.52*Math.sin(phase+.81);
    const flux=([x,y])=>{
      const fall=1/(1+((x-offset)/.42)**2+((y-center)/.51)**2);
      const reveal=.57+.43*Math.max(0,1-(x/.33)**4);
      return reveal*(lamp?.078+(.4+1.2*lit)*fall:.011+.031*fall);
    };
    const pane=points=>{
      m.face('lit','#e6a455',points.map(([x,y])=>[x,y,2.513]),points.map(flux));
    };
    for(let i=0;i<4;i++)for(let k=0;k<9;k++){
      const a=(i-2)*.169,b=3.49+.196*k;
      pane([[a,b],[a+.169,b],[a+.169,b+.196],[a,b+.196]]);
    }
    pane([[-.338,5.254],[.338,5.254],[0,5.86]]);
    m.face('glass','#9fb2bb',[[-.337,3.5,2.544],[.337,3.5,2.544],[.337,5.25,2.544],
      [0,5.86,2.544],[-.337,5.25,2.544]]);
    box('wood',.7,0,4.383,2.58,.079,1.795,.079);
    for(const y of [4.06,4.7,5.246])box('wood',.71,0,y,2.58,.72,.049,.07);
    box('stone',.95,0,3.463,2.538,1.01,.15,.377,.015);
    for(const sign of BOTH) beam('stone',.96,[0,5.97,2.542],[sign*.396,5.216,2.542],.123,.176);
    if(j%2===0) at(0,7.37,2.673,0,()=>dial(m));
    else {
      box('wood',.53,0,7.39,2.502,.52,1.44,.09);
      for(let i=-4;i<=4;i++) box('wood',.96,0,7.39+i*.14,2.565,.44,.084,.098,.012);
      box('stone',.96,0,6.677,2.549,.72,.132,.245,.014);
      arch('stone',.83,0,8.071,2.497,.225,.24,.159,.198,9);
    }
  });
  turn('brass',metal,0,9.87,0,[[0,1.21,.56],[.15,1.21],[.19,1.06],[.58,.795],[1.49,.574],[1.63,.392],[1.71,.132]],24);
  turn('metal',.69,0,9.63,0,[[0,.109],[.17,.224],[.36,.14]],12);
  box('wood',.7,0,12,0,.38,.94,.31);
  box('wood',.76,0,12.26,0,5.06,.357,.43,.03);
  drum('stone',.74,12.5,2.96,.31);
  drum('wood',.87,12.81,3.3,.23);
  const slope=[[13,3.407],[13.56,2.245],[14.2,1.634],[14.93,1.216],[16.32,.693],[18.28,.125]];
  turn('roof',.92,0,0,0,slope,8,TAU/16);
  for(let i=1;i<slope.length;i++) {
    const [a,r]=slope[i-1], [b,q]=slope[i], n=Math.ceil((b-a)/.245);
    for(let j=0;j<n;j++) {
      const u=j/n, v=(j+1)/n;
      const z=r+(q-r)*u;
      turn('roof',m.rand(.74,1.06),0,0,0,
        [[a+(b-a)*u,z-.025,.33],[a+(b-a)*u,z+.057],[a+(b-a)*v,r+(q-r)*v+.013,.57]],8,TAU/16,false);
    }
  }
  for(let i=0;i<8;i++) at(0,0,0,(i+.5)*TAU/8,()=>{
    for(let j=1;j<slope.length;j++) {
      const [y0,r0]=slope[j-1], [y1,r1]=slope[j];
      beam('brass',metal,[0,y0,r0],[0,y1,r1],.082,.077);
    }
    box('wood',.87,0,12.735,2.86,.221,.57,.269);
    turn('roof',.82,0,12.93,2.86,[[0,.359],[.157,.263],[1.283,.031]],8);
    turn('brass',metal,0,14.18,2.86,[[0,.061],[.145,.124],[.277,.047]],8);
  });
  turn('brass',metal,0,18.17,0,[[0,.139],[.15,.235],[.33,.312],[.52,.24],[.63,.051],[1.7,.027]],14);
  arch('brass',metal,0,19.34,0,.315,.315,.056,.062,18,0,TAU);
}
