import { BOTH, TAU } from './architecture-mesh.js';

// A rib bends up out of the central vein. Dry leaves on the counter have
// the same midrib as those tied up in the basket, with much less lift.
function leaf(m,x,y,z,a,length,rise,width,dry=false){
  const dx=Math.cos(a),dz=Math.sin(a),v=[0,.51,.845,1];
  const p=(j,s)=>{
    const q=v[j],l=q*length,w=width*[.15,.93,.67,.037][j]*s;
    const fold=width*Math.abs(s)*.21;
    return [x+l*dx+w*dz,y+q*rise+fold+Math.sin(Math.PI*q)*width,z+l*dz-w*dx];
  };
  const shade=dry?'#a18139':Math.cos(a*3)>.05?'#70823f':'#3e592d';
  for(const side of BOTH)for(let j=0;j<3;j++){
    const q=[p(j,0),p(j+1,0),p(j+1,side),p(j,side)];
    const offset=dry?.5:0;
    const sample=(i,s)=>[offset+.25+.167*s,.018+.461*v[i]];
    const uv=[sample(j,0),sample(j+1,0),sample(j+1,side),sample(j,side)];
    if(side<0){q.reverse();uv.reverse();}
    m.face('floral',shade,q,[.75,.93,.77,.55],0,(_,k)=>uv[k]);
  }
}

export function harvestBasket(m,x,y,z) {
  const {turn,beam}=m;
  // Irregular, nested wicker courses catch light below the handle.
  turn('wood','#bf996c',x,y,z,[[0,.16,.43],[.064,.212],[.216,.247],[.239,.224],[.122,.173,.21]],18);
  for(let j=0;j<8;j++){
    const r=.213+j*.0051,h=.062+j*.021;
    turn('pottery',j%3?'#927248':'#b1884e',x,y,z,[[h,r,.61],[h+.009,r+.006],[h+.017,r+.003,.63]],18,0,false);
  }
  for(let j=0;j<19;j++){
    const a=TAU*j/19,r=.257+.006*Math.cos(j*2);
    beam('pottery','#916c44',[x+.21*Math.cos(a),y+.06,z+.21*Math.sin(a)],
      [x+r*Math.cos(a),y+.223,z+r*Math.sin(a)],.012);
  }
  const handle=i=>{
    const a=Math.PI*i/16;
    return [x+.249*Math.cos(a),y+.203+.353*Math.sin(a),z+.04*Math.cos(a)];
  };
  for(let i=0;i<16;i++)beam('wood','#d4ab72',handle(i),handle(i+1),.027);
  for(let j=0;j<38;j++){
    const a=j*2.39996,reach=.11+.227*j/37;
    leaf(m,x,y+.17,z,a,reach,.054+.232*(1-j/37)+.055*Math.cos(j*8.25),.042+.011*Math.sin(j));
  }
}

// A wrapping station in the second bay. The tied ends sit proud of the folds.
export function parcels(m,x,y,z) {
  const {box}=m;
  for(let i=0;i<3;i++) {
    const w=[.421,.374,.241][i],h=.131,d=.234;
    m.at(x+Math.sin(i*2.721)*.081,y+(i+.5)*h,z-.02*i,i*.263-.19,()=>{
      box('pottery',i===2?'#915c44':'#b49268',0,0,0,w,h,d,.021,.58);
      for(const side of BOTH)box('pottery','#695239',side*w*.254,0,0,.014,h+.004,d+.004);
      box('pottery','#624727',0,0,.022,w+.003,h+.005,.013);
    });
  }
}

export function scraps(m,x,y,side) {
  // Pulled from a bunch at the basket, with a few by the spent stems.
  for(const [u,z,a,l] of [[1.172,-.118,.29,.101],[1.169,-.118,-.74,.069],
    [1.059,-.134,2.83,.127],[.482,-.132,1.25,.062],[.402,-.138,.15,.092],[-.819,-.095,3.46,.081]]){
    leaf(m,x+side*u,y,z,side>0?a:Math.PI-a,l,.004,.173*l,u<1);
  }
  for(let j=0;j<16;j++){
    const u=x+side*(.638-.041*j+.071*Math.sin(1.333*j)),z=-.119+.052*Math.cos(j*3.74);
    const r=.0047+.0034*Math.sin(j*1.98);
    m.face('pottery',j%2?'#a27a42':'#655138',[[u-r,y,z-r],[u-r,y,z+r],[u+r,y+r,z+.001]]);
  }
}
