import { HAVEN_CAPABILITIES } from '../../tools/wishdesk-contract.mjs';

// Survey of the currently published shoreline. Sample in world metres, never
// in a visitor's camera frame. The same survey serves distant LOD, overcast,
// night and low-power renderers without a second draw of the whole city.
export const chartSize=512, span=160;
const step=span/chartSize;
const byte=y=>Math.round(Math.min(255,Math.max(0,(y+4)*10)));
const types=new Set(['bridge','quay','tideway','crag','house','lodge','spire','grove','boat']);
export function chartHarbor(data,runtime,origin,datum,commons=[]) {
  const left=origin.x-span/2, top=origin.z-span/2, zero=datum-1.4;
  const pixel=x=>Math.min(chartSize,Math.max(0,Math.ceil(x/step-.5)));
  data.fill(0);
  function fill(x,z,r,measure) {
    const x1=pixel(x+r-left),z1=pixel(z+r-top),x0=pixel(x-r-left);
    for(let j=pixel(z-r-top);j<z1;j++)for(let i=x0;i<x1;i++){
      const a=left+(i+.5)*step-x, b=top+(j+.5)*step-z;
      measure(4*(i+j*chartSize),a,b);
    }
  }
  function raise(i,bed,cover=bed) {
    data[i]=Math.max(data[i],byte(bed-zero));
    data[i+1]=Math.max(data[i+1],byte(cover-zero));
  }
  for(const {gx,gz} of commons)fill(gx*16+8,gz*16+8,8,i=>raise(i,4));
  for(const {content,group} of runtime.nodes.values()){
    const kind=content?.userData?.haven;
    if(!group.visible||!types.has(kind))continue;
    content.updateWorldMatrix(true,false);
    const m=content.matrixWorld.elements;
    const det=m[0]*m[10]-m[8]*m[2];
    if(Math.abs(det)<1e-6)continue;
    const y=m[13],dy=m[5];
    const deck=content.userData.deck;
    const [w,h,d]=HAVEN_CAPABILITIES.components[kind].size;
    const sx=Math.hypot(m[0],m[2]),sz=Math.hypot(m[8],m[10]);
    fill(m[12],m[14],Math.hypot(w*sx,d*sz)*.56,(i,a,b)=>{
      const x=(a*m[10]-b*m[8])/det,z=(b*m[0]-a*m[2])/det;
      const u=Math.abs(x),v=Math.abs(z);
      if(kind==='boat') {
        // Project the floating chine, not the mast or the bounding box.
        const q=v/3.762;
        if(q<1 && u<.807*(.063+1.477*(1-q**1.86)**.81*(1-.074*z/3.762))){
          data[i+3]=255;
          raise(i,zero-4,zero+4.19);
        }
      }else if(kind==='quay') {
        if(u<7.9&&v<7.9&&(!deck.contains||deck.contains(x,z)))raise(i,y+dy*deck.at(z));
      }else if(kind==='bridge'){
        if(u<2.9&&v<8)raise(i,v>6.1?y+1.05*dy:zero-4,y+dy*deck.at(z));
      }else if(kind==='tideway'){
        if(v>8)return;
        // deck.contains() is false under water by design. The paving
        // survives submersion. Sample the same continuous ramp as walking.
        if(u<1.92)raise(i,y+dy*deck.at(z));
        if(x>=2&&x<6.2&&v<4.3){
          raise(i,y+1.3*dy,y+9*dy);
          data[i+3]=255;
        }
        if(Math.abs(u-1.86)<.206 && (Math.abs(v-6.48)<.221 || Math.abs(v-5.43)<.19))data[i+3]=255;
      }else if(kind==='crag'){
        const r=Math.hypot(x/6.25,z/6.25);
        if(r<1)raise(i,y+dy*7*(1-r*r));
      }else if(kind==='grove'){
        if(Math.hypot(x,z)<w*.31)raise(i,zero-4,y+dy*h*.62);
      }else if(u<w*.42&&v<d*.42)raise(i,zero-4,y+dy*h*.72);
    });
  }
  // Two small separable-like diagonal sweeps measure shelter towards the
  // harbor sun and the distance to a bank. Height channels remain in 0.1 m.
  const line=chartSize*4;
  for(let j=0;j<chartSize;j++)for(let i=chartSize-1;i>=0;i--){
    const q=j*line+4*i;
    let incoming=0;
    if(i<chartSize-1&&j>0)incoming=data[q+6]*.56+data[q+6-line]*.44-1.46;
    data[q+2]=Math.max(data[q+1],Math.round(incoming));
    data[q+3]=Math.max(data[q]>73?255:data[q+3],(i<chartSize-1?data[q+7]:0)-24,(j>0?data[q-line+3]:0)-24,
      (j>0&&i<chartSize-1?data[q-line+7]:0)-34,(j>0&&i?data[q-line-1]:0)-34);
  }
  for(let j=chartSize-1;j>=0;j--)for(let i=0;i<chartSize;i++){
    const q=j*line+4*i;
    data[q+3]=Math.max(data[q+3],(i?data[q-1]:0)-24,(j<chartSize-1?data[q+line+3]:0)-24,
      (j<chartSize-1&&i?data[q+line-1]:0)-34,(j<chartSize-1&&i<chartSize-1?data[q+line+7]:0)-34);
  }
}

// Plot rights and shape are independent. Explicitly authored decks replace only
// the corresponding cell. No generated land nodes are inserted into the scene.
export function bankCells(commons,runtime) {
  if(commons?.profile!=='banks@1')return [];
  const replace=new Set();
  for(const {json,group} of runtime.nodes.values()){
    if(!group.visible || !['quay','bridge','tideway'].includes(json.params?.haven?.kind))continue;
    const [x,,z]=json.transform.p;
    replace.add(Math.floor(x/16)+','+Math.floor(z/16));
  }
  return commons.cells.filter(({gx,gz})=>!replace.has(gx+','+gz));
}
