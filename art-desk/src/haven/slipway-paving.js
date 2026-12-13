// Unmortared setts over the original continuous stone bed. Walk height,
// navigation and the tide survey all use that bed; the weathered crown has
// less than 20 mm of relief. All offsets use the slope's local elevation.
export function paveSlip(m,damp,streetY) {
  const {rand}=damp;
  const width=1.876,phase=rand(0,6.28);
  // Settlement is continuous across adjoining rows. Keep the joints on
  // the exact grade transitions while following the settling of the slip.
  const settle=(x,z)=>{
    const v=Math.abs(z);
    if(v>=7.95)return z;
    // The boundary is affine across x. Two stones of different widths
    // sharing a bed joint must meet even when their corners do not align.
    const bow=v>=2.94&&v<=4.22?.52:1;
    return z+bow*(.051*Math.sin(1.31*z+phase)+.034*x*Math.cos(2.23*z+phase));
  };
  const wash=(x,z)=>{
    const run=.52+.29*Math.sin(z*2.47+x*3.82+phase)+.21*Math.cos(x*5.1-z*4.61);
    const extent=.18+.32*run+.19*Math.cos(z*1.61+phase+x*3.75);
    return Math.max(0,Math.min(1,1-(width-Math.abs(x))/Math.max(.07,extent)))*run;
  };
  function course(low,high,row) {
    const mid=(low+high)*.5, onSlip=Math.abs(mid)>3;
    // Long, through-bonded slabs at the short transition courses.
    // No change to the measured grade breaks or the clear keel width.
    const count=(onSlip&&high-low>.35?5:4)+(row%2);
    const span=Array.from({length:count},()=>rand(.52,1.51));
    const scale=2*width/span.reduce((a,b)=>a+b,0);
    const cut=[-width];
    for(const v of span)cut.push(cut.at(-1)+v*scale);
    const damage=new Map();
    for(let j=0;j<2;j++)if(rand()<.73){
      damage.set(Math.floor(rand(0,count)),Math.floor(rand(0,4)));
    }
    const place=(x,z,rise)=>[x,streetY(z)+rise,z];
    for(let i=0;i<count;i++){
      const a=cut[i],b=cut[i+1],outer=i===0||i===count-1;
      const slot='grit';
      const soaked=Math.abs(mid)<6.32+rand(-.54,.53);
      const layer=soaked?damp:m;
      const chalk=rand(-.12,.15),ochre=rand(-.14,.17);
      const value=rand(.64,1.14)*(soaked?.734:1);
      const tone=[value*(.54+ochre),value*(.661+ochre*.49+chalk*.4),value*(.77+chalk)];
      const left=outer&&i===0?a+rand(-.029,.042):a;
      const right=outer&&i===count-1?b+rand(-.042,.029):b;
      const height=rand(.008,.016), offset=rand(0,7), lip=[],bed=[];
      const corner=(u,v,s,t,broken=false)=>{
        const z=settle(u,v),eased=broken?.015:rand(.009,.028);
        bed.push(place(u+s*.002,z+t*.002,-.002));
        lip.push(place(u+s*eased,z+t*(broken?.016:rand(.011,.031)),height+rand(-.006,.003)));
      };
      const shape=[[left,low,1,1],[left,high,1,-1],[right,high,-1,-1],[right,low,-1,1]];
      shape.forEach(([x,z,dx,dz],j)=>{
        if(j!==damage.get(i))return corner(x,z,dx,dz);
        const chipX=Math.min((right-left)*.32,rand(.047,.124));
        const chipZ=Math.min((high-low)*.34,rand(.043,.127));
        const q=[[x+dx*chipX,z,dx,dz],[x,z+dz*chipZ,dx,dz]];
        if(j%2)q.reverse();
        q.forEach(p=>corner(...p,true));
      });
      const angle=rand(-3.14,3.14),c=Math.cos(angle),s=Math.sin(angle);
      const uv=([u,,z])=>[offset+u*c-z*s,offset*.438+u*s+z*c];
      const weights=lip.map(([u,,z])=>{
        const moss=wash(u,z),light=rand(.891,1.052)*(1-.16*Math.abs(u/width)**4);
        return [light*(1-.56*moss),light*(1-.32*moss),light*(1-.68*moss)];
      });
      layer.face(slot,tone,lip,weights,0,uv);
      for(let j=0;j<lip.length;j++){
        const next=(j+1)%lip.length;
        layer.face(slot,tone,[bed[j],bed[next],lip[next],lip[j]],[.27,.32,.85,.73],offset);
      }
      if(!outer || Math.abs(mid)<4.75 || Math.abs(low)>=7.93 || rand()<.46)continue;
      // Small clumps follow the side joint, outside the swept keel.
      const tufts=Math.floor(rand(3,8));
      for(let j=0;j<tufts;j++){
        const x=Math.sign(a)*(1.21+rand(0,.043));
        const z=settle(x,low)+rand(-.006,.008),h=rand(.045,.173);
        const f=rand(-.062,.062),g=rand(-.048,.048),w=rand(.007,.021);
        const q=[place(x-w,z,.001),place(x+w,z,.001),
          place(x+w+f,z+g,h),place(x-w+f,z+g,h)];
        m.face('floral',rand()>.45?'#7b8134':'#526329',q,[.33,.29,1,.87],0,
          (_,i)=>[[0,0],[.495,0],[.495,.495],[0,.495]][i]);
      }
    }
  }

  // Keep every change in the physical grade as a course boundary.
  const stations=[0,.51,1.04,1.529,1.968,2.469,3,3.2,3.4,3.6,3.8,4,4.2,
    4.584,4.941,5.305,5.708,6.132,6.504,6.867,7.244,7.631,8];
  const z=stations.slice(1).reverse().map(v=>-v).concat(stations);
  for(let i=1;i<z.length;i++){
    course(z[i-1],z[i],i);
  }
}
