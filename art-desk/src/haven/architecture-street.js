import { BOTH, TAU } from './architecture-mesh.js';

export function shutters(m,radius,y,height) {
  const {box,beam,tint}=m;
  const w=radius*.56;
  for(const side of BOTH) {
    const x=side*(radius+.164+w/2);
    for(let j=-1;j<=1;j++) box('wood',tint,x+j*w/3,y+height/2,.191,w/3-.009,height,.069);
    for(const f of [.19,.81]) {
      box('wood',.87,x,y+height*f,.24,w+.016,.074,.049);
      box('metal',.66,x-side*w*.36,y+height*f,.271,w*.45,.046,.028);
    }
    beam('wood',.9,[x-side*w*.4,y+height*.2,.238],[x+side*w*.4,y+height*.8,.238],.076,.04);
  }
}

export function herbBox(m,x,y,z,width,full) {
  const {box,face,rand,at}=m;
  at(x,y,z,0,()=>{
    box('wood',.86,0,0,0,width,.242,.272,.02);
    box('wood',.94,0,.107,0,width+.053,.074,.325,.012);
    box('pottery','#2a2119',0,.146,0,width-.049,.021,.243);
    for(const side of BOTH) {
      const u=side*width*.33;
      box('metal',.61,u,-.077,.147,.046,.373,.042);
      box('metal',.64,u,-.254,-.085,.046,.043,.491);
    }
    const n=full?18:8;
    for(let j=0;j<n;j++) {
      const u=rand(-.46,.46)*width,v=rand(-.085,.085);
      for(let k=0;k<6;k++) {
        const a=rand(0,TAU),dx=Math.sin(a),dz=Math.cos(a),l=rand(.129,.303);
        const top=rand(.212,.399), end=top-rand(.009,.156);
        const root=[u,.152,v], tip=[u+dx*l,end,v+dz*l];
        const mid=side=>[u+dx*l*.53+side*.05*dz,top,v+dz*l*.53-side*.05*dx];
        const green=rand()>.47?'#526630':'#818344';
        for(const side of BOTH) {
          face('pottery',green,[root,mid(side),tip],[.33,1,.7]);
          face('pottery',green,[tip,mid(side),root],[.6,.89,.32]);
        }
      }
      const bloom=rand()>.45?'#aa3b25':'#f3bf7d';
      const h=rand(.29,.449);
      face('pottery','#465925',[[u-.008,.15,v],[u+.008,.15,v],[u+.003,h+.006,v]]);
      face('pottery','#465925',[[u+.008,.15,v],[u-.008,.15,v],[u-.003,h+.006,v]]);
      face('pottery','#465925',[[u,.15,v-.008],[u,.15,v+.008],[u,h+.006,v]]);
      for(let k=0;k<5;k++){
        const a=TAU*k/5;
        const rim=t=>[u+.056*Math.cos(t),h+.049,v+.056*Math.sin(t)];
        face('pottery',bloom,[[u,h,v],rim(a+.52),rim(a-.52)],[.4,1,.78]);
        face('pottery',bloom,[[u,h,v],rim(a-.52),rim(a+.52)],[.36,.86,.71]);
      }
    }
  });
}

function shopSign(m,x,y) {
  const {at,beam,box,arch,slab}=m;
  const gold='#ddb576';
  at(x,y,0,-Math.PI/2,()=>{
    box('metal',.66,.144,.09,0,.116,.79,.135,.012);
    beam('metal',.65,[.145,.286,0],[1.093,.286,0],.076,.061);
    beam('metal',.62,[.135,.477,0],[.892,.29,0],.041);
    arch('metal',.81,.94,.367,0,.076,.076,.021,.044,9,0,TAU);
    const outline=Array.from({length:12},(_,i)=>[.658+.378*Math.cos(TAU*i/12),-.347+.397*Math.sin(TAU*i/12)]);
    slab('wood',.52,outline,0,.092);
    for(const side of BOTH) {
      const x=.658+.2*side;
      box('brass',gold,x,.092,0,.031,.341,.031);
      arch('brass',gold,.658,-.347,.052*side,.322,.345,.031,.027,16,0,TAU);
      arch('brass',gold,.658,-.347,.062*side,.168,.168,.016,.017,16,0,TAU);
      // Engraved eight-point compass rose, legible edge-on from the street.
      for(let k=0;k<8;k++) {
        const a=TAU*k/8, r=k%2?.173:.273;
        const p=(l,t)=>[.658+l*Math.cos(t),-.347+l*Math.sin(t),.071*side];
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
