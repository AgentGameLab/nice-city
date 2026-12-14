import { mulberry32 } from '../objects/generators-core.js';

const TAU = 2 * Math.PI;
const { sin, cos, abs, max, min, sqrt } = Math;
const unit = (x,y,z) => {
  const len = Math.hypot(x,y,z);
  return [x/len,y/len,z/len];
};

// Botanical masks are shared as bytes. Every building owns its GPU sampler.
// The first row carries leaf forms, the second row two different corollas.
let atlas;
function draw() {
  const rng = mulberry32('haven.window.garden');
  const image = new Uint8ClampedArray(512 * 512 * 4);
  for (let py=0; py<512; py++) for (let px=0; px<512; px++) {
    const x = ((px & 255) - 127.5) / 128, y = ((py & 255) - 127.5) / 128;
    const i = (px + py*512)*4, r = Math.hypot(x,y), a = Math.atan2(y,x);
    const wide = px >= 256, grain = rng();
    if (py < 256) {
      const t = (y + 1)*.5;
      const curve = x + .062*sin(6*t)*sin(Math.PI*t);
      const w = abs(curve);
      const lobes = wide ? .12*cos(7*a) + .035*sin(23*a) : .019*sin(43*t);
      const width = (.8 + lobes + .017*cos(64*a)) * sin(Math.PI*t)**(wide ? .38 : .68);
      const rib = abs(sin((t - .37*w + .09*w*w)*26 + .37*sin(10*t)));
      const vein = .17*max(0,1-rib*6) + .24*max(0,1-w*41);
      const light = 166 + 35*t + 24*grain + 40*w + 188*vein + (curve<0 ? -15 : 0)
        - (wide ? 29*max(0,1-abs(r-.53)*12) : 0);
      image[i] = light*(1.035+vein*.49);
      image[i+1] = light;
      image[i+2] = light*(.87+vein*.43);
      image[i+3] = w<width ? 255 : 0;
    } else {
      const angle = (wide?7:5)*a + .28*sin(3*a) - .64*r;
      const crease = abs(Math.atan2(sin(angle),cos(angle)))/Math.PI;
      const lip = .863 + .056*sin(3*a) - .38*crease**5 + .017*cos(33*a);
      const shade = (.65+.43*r+.11*grain-.21*crease**4+.057*sin(23*crease+r*2));
      const pollen = (grain*.5+.51)*(r<.14 ? .77 : 1);
      const centre = r < .22 + .04*grain;
      image[i] = centre ? 254*pollen : 247*shade;
      image[i+1] = centre ? 181*pollen : (wide ? 228 : 119)*shade;
      image[i+2] = centre ? 59*pollen : (wide ? 196 : 145)*shade;
      image[i+3] = r<lip ? 255 : 0;
    }
  }
  return new Uint8Array(image.buffer);
}

export function floralMaterial(T) {
  const map = new T.DataTexture(atlas ??= draw(),512,512);
  map.colorSpace = T.SRGBColorSpace;
  map.generateMipmaps = true;
  map.magFilter = T.LinearFilter;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.needsUpdate = true;
  const options = {map,vertexColors:true,alphaTest:.39,side:T.DoubleSide,roughness:.76};
  const material = T.MeshStandardNodeMaterial
    ? new T.MeshStandardNodeMaterial(options) : new T.MeshStandardMaterial(options);
  if (T.TSL) material.normalNode = T.TSL.normalViewGeometry;
  material.addEventListener('dispose',()=>map.dispose());
  return material;
}

export function plantBox(m,width,full) {
  const [east,,south]=m.place([0,0,0]);
  const rng = mulberry32([Math.floor(m.rand()*4294967296),east,south].join('/'));
  // Established vines grow into the shade below the sill. A newly potted
  // box has bare soil between upright clusters and fewer old runners.
  const mature = east<0;
  const rand = (a,b)=>a+(b-a)*rng();
  const shade = ['#7d9947','#61833a','#90a551','#b6b264','#558754','#709550'];
  const cultivar = Math.floor(rng()*3);
  const cream = cultivar===1 || (cultivar===2 && rng()<.49);
  const tint = cream ? '#ffedd7' : (cultivar===2 ? '#d85241' : '#eb6189');
  const green = () => shade[Math.floor(rng()*shade.length)];
  function face(color,...row) {
    m.curvedFace('floral',color,row.map(k=>k.p),row.map(k=>k.n),row.map(k=>k.light),
      (_,i)=>row[i].uv);
  }
  function stalk(a,b) {
    for (const [x,z] of [[.002,0],[0,.002]]) {
      const p = (t,s)=>[t[0]+x*s,t[1],t[2]+z*s];
      m.face('floral','#70883a',[p(a,-1),p(a,1),p(b,1),p(b,-1)],
        [.48,.48,.87,.87],0,()=>[.125,.25]);
    }
  }

  // Vary pitch independently of azimuth. A curved transverse section and
  // a downward turn at the tip make the veins catch the light in motion.
  function leaf([x,y,z],angle,length,rise,curl,wide) {
    const u = cos(angle), v = sin(angle);
    const w = length * (wide ? .54 : .32) * (mature ? 1.05 : .77);
    const roll = rand(-.43,.43), color = green();
    const vertex = (t,s) => {
      const tilt = rise - curl*(2*t-1);
      const side = s*w;
      const p = [x + length*u*t - side*v,
        y + t*(rise + curl*(1-t)) + side*(roll+.18*s),z + length*v*t + side*u];
      const lateral = roll+.43*s;
      const n = unit(-tilt*u/length + lateral*v,1,-tilt*v/length-lateral*u);
      return {p,n,light:(.41 + .72*t)*(1-.07*abs(s)),
        uv:[(wide?.75:.25)+.25*s,.5*t]};
    };
    for (const k of [0,.5]) for (const j of [-1,0])
      face(color,vertex(k,j),vertex(k,j+1),vertex(k+.5,j+1),vertex(k+.5,j));
  }

  function bloom([x,y,z],radius,azimuth,bud) {
    const az = rand(.09,3.05)+.31*sin(azimuth);
    let tilt = mature?rand(.73,1.97):rand(.17,1.34);
    if(bud){radius*=.61;tilt*=.81;}
    const dx = cos(az), dz = sin(az), c=cos(tilt), s=sin(tilt);
    const phase = rand(0,TAU);
    const pale = rng()<.13 ? !cream : cream;
    const color = cream===pale ? tint : '#ffdba6';
    const centre = {p:[x,y,z],n:unit(dx*s,c,dz*s),light:.78,uv:[pale?.75:.25,.75]};
    function ring(i,d) {
      // Rotate the corolla, not its paint. Young buds cup inward and
      // the open petals settle unevenly around the seed head.
      const theta=(i%8)*TAU/8, a=phase+theta, u=cos(a), v=sin(a);
      const cup=(bud?1.12:.61)+.19*cos(phase-azimuth)+.106*cos(5*a+phase);
      const arc=bud?.084:.39;
      const h=d*(cup-arc*d);
      const slope=cup-2*arc*d;
      const p = [x+radius*(dx*(d*u*c+h*s)-d*v*dz),y+radius*(h*c-d*u*s),
        z+radius*(dz*(d*u*c+h*s)+d*v*dx)];
      const n = unit(dx*(s-slope*u*c)+dz*slope*v,c+slope*u*s,dz*(s-slope*u*c)-dx*slope*v);
      return {p,n,light:.82+(bud?.13:.36)*d,uv:[(pale?.75:.25)+.25*cos(theta)*d,.75+.25*sin(theta)*d]};
    }
    for (let i=0;i<8;i++) {
      face(color,centre,ring(i+1,.46),ring(i,.46));
      face(color,ring(i,.46),ring(i+1,.46),ring(i+1,1),ring(i,1));
    }
  }

  const n=full?(mature?10:8):(mature?6:5);
  const offset = rand(0,TAU);
  const draught=sin(east*.583+south*4.139);
  const spread=rand(.67,.93),centre=rand(-.09,.09);
  for(let j=0;j<n;j++) {
    const f=(j+rand(.12,.94))/n-.5;
    const x = (mature?f*.95:f*spread+centre*.67+.064*sin(f*12))*width, z = rand(-.065,.069);
    const height = max(.185,rand(.21,.37)+.041*draught+.06*sin(j*2.791+offset)+(mature?-.036:.05));
    const top=[x+rand(-.047,.047)+.064*draught,height,z+.036];
    stalk([x,.147,z],top);
    for(let k=0;k<7;k++) {
      const a = k*2.4+j*1.29+offset;
      const p = top.map((v,i)=>[x,.15,z][i]*k/8 + v*(1-k/8));
      leaf(p,a,rand(.094,.183),rand(-.047,.104),rand(.084,.189),mature?k%4!==0:k%4===0);
    }
    if(mature ? j%4>1 : j%3===2)continue;
    const spray=[top[0]+rand(-.048,.061)+.056*draught,height+rand(.085,.185)+.085*draught,top[2]+rand(-.03,.094)];
    stalk(top,spray);
    const size=mature?2+(j%3===1?1:0):3;
    for(let k=0;k<size;k++) {
      const a=offset+k*TAU/size+j*1.34;
      const tip=[spray[0]+.046*cos(a),spray[1]+rand(-.009,.055),spray[2]+.048*sin(a)];
      stalk(spray,tip);
      bloom(tip,mature?rand(.039,.061):rand(.026,.047),a,k===size-1);
    }
  }
  const runners=mature?(full?5:3):1;
  for(let j=0;j<runners;j++) {
    const x = width*(mature?((j+rand(.15,.8))/runners-.5)*.88:rand(.26,.41));
    let p = [x,.149,.081];
    const drop = rand(.035,.088)*(1-.32*draught);
    const length=mature?(full?5:4)+j%3:3;
    for(let k=0;k<length;k++) {
      const q=[p[0]+rand(-.057,.044),k===0?.214:p[1]-drop,k===0?.2:p[2]+rand(.003,.031)];
      stalk(p,q);
      leaf(q,k%2?.32:2.7,rand(.056,.115),rand(-.076,.008),.072,true);
      p=q;
    }
  }
}
