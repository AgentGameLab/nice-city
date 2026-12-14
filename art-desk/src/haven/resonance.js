import { BOTH, TAU, workshopMesh } from './architecture-mesh.js';
import { burnish } from './harbor.js';
import { localLamps } from './lamplight.js';

const bronze='#785334', gilding='#ddb16b', brass='#c7934d', iron='#362f27', patina='#487571';
const notes=['low','mid','high'];
// Linear radiance. Shape and height identify a note even without hue or sound.
const light=[[2.94,1.33,.42],[.58,1.32,1.45],[1.36,1.51,1.85]];
const notesAt=(signals,id)=>!signals || !id ? -1 : notes.findIndex(n=>signals.has(id+'/'+n));
function lampsAt(signals,id) {
  if (signals && id) for(let i=7;i>0;i--) if(signals.has(id+'/lamps_'+i)) return i;
  return 0;
}

function luminous(T,h,surface,name,draw) {
  const m=workshopMesh(T,h,surface);
  draw(m);
  const mesh=m.finish().children[0];
  mesh.name=name;
  return mesh;
}

// The open upper lip returns down the inside of the pipe, into shadow.
// A narrow dark throat and a worn labium interrupt the straight barrel.
function pipe(m,x,z,base,height,r,front) {
  const {turn,box,rand}=m;
  const metal=front ? (x<-.3?'#d0aa70':x>.3?'#bf894d':gilding) : brass;
  // Seat both swages on the same meridians as the barrel. A mismatched
  // pitch or phase cuts a sawtooth along the intersection of the two.
  const sides=front?35:18, seam=.49*Math.cos(17.32*x);
  turn('brass',bronze,x,base,z,[[0,r*.62],[.083,r*.62],[.11,r*.84],[.18,r*.84]],front?20:11,0,false);
  turn('brass',metal,x,base,z,[
    [.16,r*.95,.58],[.19,r*1.07],[.24,r*1.07],[.26,r,.65],
    [height-.16,r,rand(.74,.98)],[height-.06,r*1.12],[height-.041,r*1.24],
    [height-.012,r*1.24],[height,r*1.16],[height-.003,r*1.04,.57],
    ...(front?[[height-.094,r*.94,.15]]:[]),[height-.21,r*.92,.04],
  ],sides,seam,false);
  turn('brass',iron,x,base+height-.22,z,[[0,r*.94],[.011,r*.94]],9,0,'lip');
  for(const y of [.282,height-.175]){
    turn('brass',patina,x,base+y,z,[[0,r*.983],[.01,r*1.095],...(front?[[.044,r*1.095]]:[]),[.05,r*.987]],sides,seam,false);
  }
  if(front){
    // A lap joint, dark solder line and hammered rivets run between the two
    // retaining collars. Move the seam around the tube on adjacent ranks.
    m.at(x,base,z,x<0?1.03:-.87,()=>{
      const length=height-.526;
      box('brass',bronze,0,.338+length/2,r,.019,length,.006,.002);
      box('brass',iron,.009,.338+length/2,r+.002,.003,length,.004);
      for(let i=0;i<7;i++){
        const y=.36+(length-.045)*i/6;
        box('brass',gilding,0,y,r+.006,.011,.012,.008);
      }
    });
    for(const y of [.356,height-.204]){
      turn('brass',bronze,x,base+y,z,[[0,r*1.018],[.009,r*1.018]],26,0,false);
      turn('brass',gilding,x,base+y,z,[[.009,r*1.034],[.015,r*1.033]],26,0,false);
    }
    box('brass',iron,x,base+.439,z+r*.936,r*1.4,.121,.028,.005);
    box('brass',gilding,x,base+.518,z+r,r*1.54,.047,.049,.007);
    for(const s of BOTH)box('brass',bronze,x+s*r*.73,base+.438,z+r*.912,.013,.188,.081,.004);
    // A raised metal bezel carries a translucent slit down the sounding pipe.
    const length=height-.873;
    box('brass',bronze,x,base+.613+length/2,z+r*.974,.111,length+.037,.031,.012);
    box('brass',iron,x,base+.613+length/2,z+r+.014,.083,length+.008,.019,.007);
  }
}

// The lighthouse has a local repeater on the near side of the keyboard. Each
// Fresnel lens sits on a brass foot, with a dark hood to preserve contrast at noon.
function lampRail(T,h,surface,m,sources){
  const ports=[];
  let previous;
  for(let i=0;i<7;i++){
    const j=(i-3)/3, x=j*1.128, y=.734-.201*j*j+.016*Math.sin(i*5.203),z=.605-.038*j*j;
    const joint=[x,y-.123,z];
    if(previous)m.beam('brass',gilding,previous,joint,.044,.045);
    previous=joint;
    m.beam('brass',bronze,[x,y-.146,.369],joint,.058,.053);
    // The middle vessel is taller. Repaired hoods have a flared skirt,
    // one still carries its old copper finish. The braces meet the rim.
    const angle=.34*i, salt=.91+.12*Math.cos(i*3.1+.2);
    const k=[.84,1.03,.96,1.19,1.01,.9,.82][i],lip=[.115,.15,.128,.164,.146,.125,.111][i];
    const crown=y+.101*k, twist=.21*Math.sin(i*13.93-.4);
    sources.push({x,y,z,color:'#ffbb67',intensity:0,dayGain:1,distance:1.28,
      stops:{foot:[.088,.117],hood:[crown-y,lip],sourceRadius:.087}});
    const paint=['#625b40',patina,'#845638','#a27a46','#426362','#567670','#714d33'][i];
    m.turn('brass',bronze,x,y,z,[[-.144,.069],[-.124,.091],[-.093,.123],[-.079,.097]],34,angle,false,true);
    m.turn('brass',paint,x,crown,z,[[-.012,.098,.42],[-.004,lip,salt],[.005,lip],[.028*k,lip*(i%2?.89:.71)],[.059*k,.032]],30,angle,false,true);
    m.turn('brass',gilding,x,crown,z,[[.054*k,.029],[.076*k,.033],[.099*k,.011]],19,0,'lip',true);
    for(const side of BOTH){
      const dx=.108*side*Math.cos(twist),dz=.108*side*Math.sin(twist);
      m.beam('brass',bronze,[x+dx,y-.104,z+dz],[x+dx,crown,z+dz],.016,.017);
    }
    const port=luminous(T,h,surface,'organ-port-'+i,({turn})=>{
      // Each opal lens has a continuous swell from its socket to the
      // rolled lip. Offsets and blown radii belong to the individual piece.
      const swell=.104+.0041*Math.cos(3.37*i+.71);
      const middle=.012*Math.sin(4.29*i);
      turn('lit',1,x,y,z,[[-.091,.081,.21],[-.071,.094,.5],[-.038,swell*.978,.83],
        [middle,swell,1],[.032*k,swell*.989,1.12],[.068*k,swell*.947,.71],[.097*k,.083,.21]],25,angle,false,true);
    });
    opalGlass(T,port,y+.026*Math.cos(i*8.91),18/k,{x,z,twist});
    ports.push(port);
  }
  return ports;
}

function opalGlass(T,port,centre,falloff,lens) {
  // The opal glass stays reflective when the reed goes dark. Its
  // projected filament is shortest through the rim, fuller at the centre.
  if(T.TSL && T.MeshPhysicalNodeMaterial) {
    const {normalViewGeometry,positionViewDirection,materialColor,vertexColor,positionLocal}=T.TSL;
    const shell=new T.MeshPhysicalNodeMaterial({vertexColors:true,roughness:.24,clearcoat:.79,clearcoatRoughness:.16});
    shell.colorNode=materialColor.rgb.mul(.081);
    const path=normalViewGeometry.dot(positionViewDirection).abs().pow(.74);
    const hot=positionLocal.y.sub(centre).abs().mul(falloff).oneMinus().max(0).pow(2);
    let beam=path.mul(hot.mul(.89).add(.76)).add(.32);
    if(lens){
      const {x,z,twist,radius=.104}=lens;
      const q=positionLocal.x.sub(x).add(positionLocal.z.sub(z).mul(twist));
      const axis=q.mul(1.56/radius).pow2().negate().exp();
      const core=hot.mul(1.67).add(.33).mul(axis);
      const brace=q.abs().sub(.98*radius).mul(7.38/radius).pow2().negate().exp();
      beam=path.mul(.59).add(.17).mul(brace.mul(.82).oneMinus()).add(core);
    }
    shell.emissiveNode=materialColor.rgb.mul(vertexColor().rgb).mul(beam);
    port.material.dispose();
    port.material=shell;
  }
}

// The projecting nose takes foot traffic and salt. Two staggered beds,
// recessed pointing, individual dressed corners and a spalled top arris.
function footing({box,face,rand},width,depth,lo,hi,count){
  box('grit',.34,0,(lo+hi)/2,0,width-.102,hi-lo-.008,depth-.105,.01);
  for(const side of BOTH){
    let left=-width/2;
    for(let j=1;j<=count;j++){
      const right=j===count?width/2:-width/2+width*(j+rand(-.18,.18))/count;
      const x=(left+right)/2,z=side*depth/4;
      const w=(right-left)/2-.003,d=depth/4-.003;
      const taper=rand(.018,.042),tone=rand(.76,1.14),wear=rand(.011,.024);
      const corners=[[-w+taper,d],[-w*.61,d],[w*.21,d],[w-taper,d],
        [w,d-taper],[w,-d+taper],[w-taper,-d],[.17*w,-d],[-.35*w,-d],
        [-w+taper,-d],[-w,-d+taper],[-w,d-taper]];
      const chip=corners.map(()=>rand(.55,1.6));
      const seam=3.91*Math.sin(x*17.15+z*4.17+lo),turn=.18*Math.sin(5.39*x-z);
      const cs=Math.cos(turn),sn=Math.sin(turn);
      const grain=([u,h,v])=>[seam+u*cs-v*sn,-.34*seam+u*sn+v*cs];
      const ring=(y,b,slope=0)=>corners.map(([a,c],k)=>[
        x+a*(1-b*chip[k]/w),y+(slope+(y===lo?0:.007))*(chip[k]-1),z+c*(1-(b+.012)*chip[k]/d)]);
      const top=hi+rand(-.003,.001);
      const rows=[ring(lo,.013),ring(lo+.019,0,.009),ring(top-wear,.002,-wear),ring(top,wear,-.007)];
      const shades=[.37,.72,.91,1.08];
      // Unroll the rough arris with the riser. A projection down the
      // face would collapse at the returns and smear the chipped bevel.
      const dist=([a,b,c],[u,v,w])=>Math.hypot(a-u,b-v,c-w);
      const size=corners.length;
      let u=seam;
      for(let i=0;i<size;i++){
        const a=(i+6)%size,b=(a+1)%size;
        const end=u+dist(rows[1][a],rows[1][b]);
        let va=-.34*seam,vb=va;
        for(let k=1;k<rows.length;k++){
          const base=rows[k-1],cap=rows[k];
          const startA=va,startB=vb;
          va+=dist(base[a],cap[a]);vb+=dist(base[b],cap[b]);
          const heights=[startA,startB,vb,va];
          face('grit',tone,[base[a],base[b],cap[b],cap[a]],
            [shades[k-1],shades[k-1],shades[k],shades[k]],0,
            (_,j)=>[j===1||j===2?end:u,heights[j]]);
        }
        u=end;
      }
      const lid=rows[3];
      for(let a=0;a<lid.length;a++)face('grit',tone,[[x,top,z],lid[a],lid[(a+1)%lid.length]],
        [1.01,1.06,1.06],0,grain);
      left=right;
    }
  }
}

// Model the luminous inlay in the same frame as the receiver. Frosted
// glass scatters across its width; the gilded case returns a short coloured
// highlight over the lip and keyway before the broad point light reaches it.
function inlay(T,reed,position,height,radius){
  if(!T.TSL?.materialColor||!T.MeshPhysicalNodeMaterial)return;
  const {materialColor,positionLocal,normalViewGeometry,positionViewDirection,vec3,mix,smoothstep}=T.TSL;
  const glass=new T.MeshPhysicalNodeMaterial({roughness:.36,clearcoat:.69,clearcoatRoughness:.24});
  const heat=T.TSL.uniform(0);
  glass.userData.chamber=heat;
  const y=positionLocal.y;
  const across=positionLocal.x.sub(position).abs();
  const slot=positionLocal.z.sub(radius-.061).abs().max(across);
  const waist=slot.sub(.027).abs().mul(39).pow2().negate().exp();
  const lens=normalViewGeometry.dot(positionViewDirection).abs();
  const inlet=smoothstep(1.6,1.68,y).mul(smoothstep(1.628+height,1.68+height,y).oneMinus());
  const lit=mix(lens.mul(.61).add(.22),waist.mul(.64).add(.29),inlet);
  const grain=positionLocal.y.mul(216).add(positionLocal.z.mul(69)).sin().mul(.057).add(.913);
  glass.colorNode=vec3(.082,.059,.031);
  // The keyboard responds on contact. The glass and shoulder of each
  // resonator follow with a delay proportional to its actual height.
  const travel=y.sub(1.199).div(1.434+height).clamp(0,1);
  const fill=smoothstep(-.18,.16,heat.mul(1.41).sub(travel));
  glass.emissiveNode=materialColor.rgb.mul(lit).mul(grain).mul(fill.mul(.86).add(.14));
  reed.material.dispose();
  reed.material=glass;
}
function spillOnKeys(T,body,reeds) {
  if(!T.TSL?.materialColor)return;
  const {positionLocal,normalLocal,uniform,vec3,dot}=T.TSL;
  let tint=vec3(0);
  for(let i=0;i<reeds.length;i++){
    const x=(i-1)*.806, z=.116-i*.017,top=2.605-i*.301;
    const light=uniform(reeds[i].material.color);
    const glint=(target,r,amount)=>{
      const d=target.sub(positionLocal),square=dot(d,d);
      const receive=dot(normalLocal,d).div(square.add(.0001).sqrt()).abs().mul(.73).add(.27);
      return receive.mul(amount).div(square.div(r*r).add(1).pow2());
    };
    const slot=vec3(x,positionLocal.y.clamp(1.68,top),z);
    const key=vec3(positionLocal.x.clamp(x-.169,x+.169),1.194,.586);
    const port=vec3(x,1.49,z);
    const falloff=glint(slot,.053,.46).add(glint(key,.049,.34)).add(glint(port,.087,.44));
    tint=tint.add(light.mul(falloff));
  }
  for(const slot of ['organ-brass','organ-pottery']){
    const m=body.getObjectByName(slot).material;
    m.emissiveNode=m.emissiveNode.add(tint);
  }
}

function organ(T,h,surface) {
  const m=workshopMesh(T,h,surface);
  const {box,turn,beam,arch,rand}=m;
  const reeds=[];
  const sources=[],ports=lampRail(T,h,surface,m,sources);
  m.block(-1.37,1.37,-.59,.634);
  footing(m,2.86,1.32,0,.165,3);
  footing(m,2.708,1.164,.163,.251,3);
  box('wood',.85,0,.64,-.076,2.53,.798,.9,.018);
  for(const s of BOTH){
    const x=s*1.285;
    box('wood',.95,x,.62,-.051,.145,.82,1.024,.02);
    box('brass',bronze,x,.362,.451,.176,.201,.072,.015);
    box('brass',gilding,x,.91,.451,.163,.09,.073,.012);
    turn('brass',bronze,x,1.03,-.295,[[0,.103],[.071,.105],[.125,.056],[.464,.048],[.56,.094],[.66,.01]]);
    for(const z of [-.15,.132,.414])turn('brass',bronze,x,1.051,z,[[0,.038],[.063,.038],[.091,.026]],8);
  }
  box('wood',1,0,1.001,-.033,2.78,.124,1.058,.029);
  box('brass',brass,0,.965,.516,2.69,.023,.024,.004);
  box('brass',bronze,0,.282,.406,2.71,.073,.063,.009);
  box('wood',.73,0,1.056,.466,2.65,.092,.46,.019);
  box('brass',gilding,0,1.058,.693,2.49,.021,.021);
  for(let i=0;i<3;i++){
    const x=(i-1)*.806, height=1.817-i*.301, r=.151-i*.017;
    box('wood',m.tint,x,.614,.394,.717,.524,.06,.012);
    arch('brass',brass,x,.538,.432,.294,.292,.024,.049,16);
    for(let j=-3;j<=3;j++){
      const dx=j*.071, y=.475+Math.sqrt(.274**2-dx**2);
      box('brass',iron,x+dx,(y+.424)/2,.434,.044,y-.424,.024);
    }
    for (const s of BOTH) {
      beam('brass',bronze,[x+s*.277,1.135,-.324],[x,1.624,-.324],.038,.035,.009);
      pipe(m,x+s*.254,-.243,1.059,height-(s===1?.384:.3),.069,false);
      box('brass',bronze,x+s*.365,.556,.42,.034,.224,.065);
      turn('brass',brass,x+s*.365,.669,.428,[[0,.028],[.023,.028],[.077,.005]],8);
    }
    pipe(m,x,-.061,1.059,height,r,true);
    box('brass',iron,x,1.112,.484,.513,.048,.366,.01);
    box('pottery','#ebdcb8',x,1.157,.512,.438,.061,.31,.016);
    // Smoothed contact strip and the hairline wear left by fingertips.
    box('pottery','#c7a976',x,1.158,.666,.398,.009,.003);
    box('brass',bronze,x,1.127,.665,.419,.009,.008,.002);
    for(let j=0;j<26;j++){
      const dx=rand(-.176,.176), z=rand(.516,.642);
      const h=rand(.002,.015), w=rand(.00028,.0013);
      m.face('pottery',j%3?'#c7b590':'#fff0c7',[
        [x+dx-w,1.1877,z],[x+dx,1.1877,z+h],[x+dx+w,1.1877,z-.003],
      ]);
    }
    for(const s of BOTH){
      turn('brass',bronze,x+s*.186,1.187,.397,[[0,.013],[.004,.013],[.006,.01]],8);
      box('brass',iron,x+s*.186,1.193,.397,.016,.001,.003);
    }
    for(let j=0;j<=i;j++){
      const offset=(j-i/2)*.081;
      box('brass',rand(.07,.17),x+offset,1.189,.452,.023,.008,.072,.003);
    }
    const reed=luminous(T,h,surface,'organ-'+notes[i],({box,turn})=>{
      box('lit',1,x,1.487,-.061+r+.01,r*1.146,.046,.017);
      box('lit',1,x,1.191,.586,.344,.009,.047);
      const length=height-.873;
      box('lit',1,x,1.672+length/2,-.061+r+.025,.026,length,.014,.006);
      for(let j=0;j<=i;j++){
        const y=1.739+j*.096;
        turn('lit',1,x,y,-.061,[[0,r*1.013],[.025,r*1.024]],24,0,false,true);
      }
      // The three collars sit at different elevations in the skyline.
      turn('lit',1,x,1.059+height-.121,-.061,[[0,1.065*r],[.034,1.113*r]],28,0,false,true);
    });
    inlay(T,reed,x,height-.873,r);
    reeds.push(reed);
  }
  const body=m.finish();
  burnish(T,body.getObjectByName('organ-brass'),true);
  const keys=body.getObjectByName('organ-pottery').material;
  keys.roughness=.41;
  body.add(...reeds,...ports);
  localLamps(T,body,sources);
  spillOnKeys(T,body,reeds);
  // Two ordinary sockets, pooled with all other authored lights. The note
  // colours the sounding pipe and the seven pilot lamps spill onto the quay.
  const reed={moving:true,x:0,y:1.58,z:.36,color:new T.Color(),intensity:0,distance:2.8};
  const rail={moving:true,x:0,y:.62,z:.86,color:'#ffb45d',intensity:0,distance:3.67};
  body.userData.lights.push(reed,rail);
  const heat=[0,0,0], bulbs=new Float32Array(7), tint=new T.Color();
  return {body,update(note,lit,t,attack,dt){
    // The sounding reed responds immediately. The reflector and the brass
    // reservoir discharge more slowly. Pool their energy in the original
    // socket, placing it at the radiometric centre of the three valves.
    let energy=0,x=0,y=0;
    reed.color.setRGB(0,0,0);
    for(let i=0;i<3;i++){
      const hot=note===i;
      heat[i]=T.MathUtils.damp(heat[i],hot?1:0,hot?12.2:7.3,dt);
      // Below one part per thousand the old reed has cooled. Settle
      // exactly on the active reed so a quiet socket never drifts.
      if(heat[i]<.001 && !hot)heat[i]=0;
      const power=heat[i]*(hot?1+.24*attack:1);
      const gain=.021+.745*power+(hot?.27*attack:0);
      const chamber=reeds[i].material.userData.chamber;
      if(chamber)chamber.value=T.MathUtils.damp(chamber.value,hot?1:0,hot?3.56:6.9,dt);
      reeds[i].material.color.setRGB(...light[i]).multiplyScalar(gain);
      reed.color.add(tint.setRGB(...light[i]).multiplyScalar(power));
      energy+=power;
      x+=power*(i-1)*.806;
      y+=power*(1.944-i*.153);
    }
    if(energy>.0001){
      reed.x=note>=0 && energy===heat[note]*(1+.24*attack)?(note-1)*.806:x/energy;
      reed.y=y/energy;
      reed.color.multiplyScalar(.62/energy);
    }
    reed.intensity=1.29*energy;
    // Keep one pooled light just outside the lenses. Its centre of
    // energy follows the sequence, including the cooling previous note.
    rail.intensity=0;
    let rx=0,ry=0,rz=0;
    for(let i=0;i<7;i++){
      bulbs[i]=T.MathUtils.damp(bulbs[i],i<lit?1:0,i<lit?11.7:6.8,dt);
      const color=ports[i].material.color;
      const power=.968+.103*Math.sin(t*(1.71+.23*i)-i*.513)+.259*Math.cos(i*4.01+.25);
      const lamp=sources[i], watts=power*bulbs[i];
      if(lamp.localGain)lamp.localGain.value=.51*watts;
      const spill=.109*watts;
      rail.intensity+=spill;
      rx+=lamp.x*spill;
      ry+=lamp.y*spill;
      rz+=lamp.z*spill;
      color.setRGB(.113,.139,.143).lerp(tint.setRGB(2.54,.913+.264*Math.sin(4.61*i),.192+.083*Math.cos(1.51*i)).multiplyScalar(power),bulbs[i]);
    }
    if(rail.intensity>.0001){
      rail.x=rx/rail.intensity;
      rail.y=ry/rail.intensity;
      rail.z=rz/rail.intensity+.207;
    }
  }};
}

// The three glass patterns use different bearings, counts and outlines, so
// one can identify a note across the channel without inspecting a label.
function signalGlass(T,h,surface,i) {
  const part=luminous(T,h,surface,'beacon-ray-'+notes[i],({beam,arch})=>{
    const start=[0,3.215,.474];
    if (i===2) {
      // The glass sits in a channel carried by the brass fork.
      beam('lit',1,[0,3.416,.892],[0,4.083,.892],.033,.032,.009);
      arch('lit',1,0,4.419,.892,.334,.334,.032,.042,72,0,TAU);
    } else {
      for(const side of i===0?[1]:BOTH){
        const end=[1.742*side,i===0?3.066:3.946,1.232];
        beam('lit',1,start,end,.061,.052,.011);
      }
    }
  });
  // A spread in the mist loses intensity with distance from the lens.
  // Fade along the actual section, preserving all three readable signs.
  if(i!==2){
    const p=part.geometry.attributes.position,rgba=new Float32Array(p.count*4);
    for(let n=0;n<p.count;n++)rgba.set([1,1,1,(1-Math.min(1,Math.abs(p.getX(n))/1.716))**1.6],4*n);
    part.geometry.setAttribute('color',new T.BufferAttribute(rgba,4));
  }
  part.material.blending=T.AdditiveBlending;
  part.material.transparent=true;
  part.material.depthWrite=false;
  return part;
}

function beacon(T,h,surface) {
  const m=workshopMesh(T,h,surface);
  const {turn,box,beam,arch}=m;
  const lamps=[],ports=[];
  const z=-.247;
  m.block(-1,1,-1.15,.68);
  m.block(-1.77,1.77,.628,1.258);
  turn('stone',1,0,0,z,[[0,.99],[.15,.99],[.23,.855],[.29,.855],[.34,.72]],36);
  // Dressed drum and apron draw on the same stock. The foot beneath
  // the water table and the course below the gallery are sheltered.
  turn('grit',.84,0,0,z,[[.321,.705,.46],[.526,.668,.71],[2.25,.489],[2.39,.489,.43]],36,0,false,true);
  for(let j=0;j<8;j++){
    const a=j*TAU/8;
    m.at(0,0,z,a,()=>{
      beam('stone',m.rand(.77,.99),[0,.29,.685],[0,1.99,.482],.149,.132,.018);
      beam('brass',bronze,[0,1.95,.416],[0,2.4,.809],.069,.092,.009);
      box('brass',patina,0,2.038,.52,.109,.16,.067,.012);
      box('brass',bronze,0,3.215,.668,.06,1.214,.053,.011);
      box('brass',gilding,0,3.73,.674,.072,.151,.076,.009);
    });
  }
  turn('brass',bronze,0,0,z,[[2.309,.578],[2.443,.885],[2.495,.881],[2.53,.808]],36);
  turn('brass',gilding,0,0,z,[[2.535,.819],[2.587,.819],[2.66,.682]],36);
  turn('brass',m.tint,0,0,z,[[3.772,.681],[3.83,.938],[3.904,.93],[3.939,.808],
    [4.069,.632],[4.285,.364],[4.48,.232],[4.568,.083]],36);
  turn('brass',brass,0,0,z,[[3.846,.944],[3.884,.947]],36);
  turn('brass',gilding,0,0,z,[[4.526,.091],[4.63,.068],[4.707,.149],[4.789,.147],
    [4.857,.059],[4.974,.009]],12);
  arch('brass',brass,0,3.215,z+.703,.643,.643,.048,.072,36,0,TAU);
  for(const s of BOTH) {
    box('grit',.86,1.56*s,.217,.849,.393,.434,.459,.029);
    turn('brass',bronze,s*1.56,0,.84,[[.36,.209],[.442,.229],[.52,.119],[.81,.077],[.881,.129]],8);
    beam('brass',bronze,[s*1.513,.74,.884],[s*.51,.389,.322],.08,.077,.009);
  }
  // A paved footing under the rail catches the changing light locally.
  // It fits on the existing blocked strip and uses the pier stone batch.
  for(let j=0;j<2;j++)for(let i=0;i<8;i++){
    const x=(i-3.5)*.438, d=.788+j*.305;
    m.cutStone(.86+.068*Math.sin(i*13.19+j*4.41),x,.037,d,.433,.074,.3,.014);
  }
  // The metal baffles catch the lenses' contribution directly in their
  // own coordinate frame, without borrowing more dynamic light slots.
  let previous;
  for(let i=0;i<7;i++) {
    const j=(i-3)/3, x=j*1.536,y=1.225-j*j*.307,d=1.03-.194*j*j;
    if(previous)beam('brass',brass,previous,[x,y,d],.115,.115,.012);
    previous=[x,y,d];
    turn('brass',bronze,x,y,d,[[0,.192,.59],[.009,.201],[.021,.201],[.046,.193],
      [.082,.153],[.113,.136],[.134,.16],[.156,.153,.86]],31,0,'foot',true);
    turn('brass',patina,x,y,d,[[.517,.166,.48],[.542,.225],[.558,.224],[.579,.178],
      [.625,.127],[.672,.087],[.716,.065],[.746,.016]],31,0,true,true);
    for(const side of BOTH){
      const u=x+side*.166;
      box('brass',brass,u,y+.335,d,.026,.396,.04,.006);
      for(const h of [.146,.522]) box('brass',bronze,u-side*.02,y+h,d,.071,.036,.058,.006);
    }
    const lamp=luminous(T,h,surface,'beacon-port-'+i,({turn})=>{
      turn('lit',1,x,y,d,[[.126,.116,.4],[.177,.137,.69],[.221,.154],[.327,.159,1.18],
        [.441,.154,.97],[.486,.141,.74],[.531,.116,.47]],36,0,false,true);
    });
    opalGlass(T,lamp,y+.31+.023*Math.cos(i*7.39),5.77,{x,z:d,twist:0,radius:.159});
    lamps.push(lamp);
    ports.push({x,y:y+.327,z:d,color:'#ffb060',distance:3.09,intensity:0,dayGain:1,
      stops:{foot:[.203,.151],hood:[.215,.225],sourceRadius:.149}});
  }
  // Optical cage. Thin brass louvers receive spill from the live lens
  // and break up its reflection as the observer crosses the harbour.
  for(let i=-2;i<=2;i++) {
    const y=3.215+i*.192;
    turn('brass',i===0?brass:bronze,0,y,z,[[-.019,.588],[-.009,.633],[.011,.636],[.022,.589]],58,.183,false,true);
  }
  turn('brass',brass,0,2.62,z,[[0,.597],[.043,.624],[.076,.557],[.094,.498]],50);
  const iris=luminous(T,h,surface,'beacon-lens',({turn})=>{
    turn('lit',1,0,0,0,[[-.518,.124,.13],[-.493,.211,.21],[-.437,.287,.38],
      [-.339,.37,.59],[-.238,.431,.71],[-.133,.468,.97],[0,.481,1.2],
      [.133,.468,.98],[.238,.431,.79],[.339,.37,.63],[.437,.287,.36],
      [.493,.211,.21],[.518,.124,.13]],48,0,true,true);
  });
  opalGlass(T,iris,-.024,2.94);
  iris.position.set(0,3.212,z);
  const shutters=luminous(T,h,surface,'beacon-shutters',({turn})=>{
    for(const h of [-.283,0,.283]){
      turn('lit',1,0,h,0,[[-.048,.411,.27],[0,.558],[.048,.411,.27]],44);
    }
  });
  opalGlass(T,shutters,.013,3.9);
  shutters.position.copy(iris.position);
  // Enameled ring, crimped tabs and a hollow support belong to the
  // lantern even with the signal off. Glass is recessed between lips.
  beam('brass',bronze,[0,3.203,.794],[0,4.084,.862],.077,.069,.012);
  for(const r of [.312,.369]) arch('brass',bronze,0,4.419,.858,r,r,.019,.085,72,0,TAU);
  for(let j=0;j<8;j++){
    const a=j*TAU/8;
    m.at(.347*Math.cos(a),4.419+.347*Math.sin(a),.912,0,()=>{
      beam('brass',gilding,[-.047*Math.cos(a),-.047*Math.sin(a),0],[.047*Math.cos(a),.047*Math.sin(a),0],.035,.034,.008);
      box('brass',iron,0,0,.019,.024,.024,.018,.004);
    });
  }
  const rays=notes.map((_,i)=>signalGlass(T,h,surface,i));
  const body=m.finish();
  burnish(T,body.getObjectByName('beacon-brass'),true);
  body.add(iris,shutters,...lamps,...rays);
  const spill=[
    {x:0,y:3.213,z:z+.319,color:'#b7e1ff',distance:4.12,intensity:1,dayGain:.1},
    ...ports
  ];
  localLamps(T,body,spill);
  const filter=new T.Color(.53,.836,.895), next=new T.Color(), bulbs=new Float32Array(7);
  const irisTarget=new T.Vector3();
  let irisGain=1.21;
  return {body,update(note,lit,t,attack,dt){
    irisGain=T.MathUtils.damp(irisGain,(note<0?1.21:6.38)+attack*2.1,6.12,dt);
    if(spill[0].localGain)spill[0].localGain.value=irisGain;
    const tone=note<0?[.53,.836,.895]:light[note];
    filter.lerp(next.setRGB(...tone),1-Math.exp(-dt*8.83));
    iris.material.color.copy(filter).multiplyScalar(.322+attack*.39);
    shutters.material.color.copy(filter).multiplyScalar(.274+attack*.42);
    // The lens narrows to an upright shaft or opens to a disc. The three
    // flashing horizontal prisms make the change legible across the water.
    const width=[.93,.736,.469][note]??.674;
    iris.scale.lerp(irisTarget.set(width*(1+.05*attack),[.376,.73,1][note]??.68,width),1-Math.exp(-dt*10.6));
    shutters.rotation.z=T.MathUtils.damp(shutters.rotation.z,[0,Math.PI/4,Math.PI/2][note]??0,11.5,dt);
    shutters.rotation.y=t*.21;
    shutters.visible=note!==-1;
    for(let i=0;i<3;i++){
      const ray=rays[i];
      const goal=note===i ? i===2?.184+.037*Math.sin(t*3.73+.32*Math.sin(t*8.31)):.23 : 0;
      ray.material.opacity=dt>0 ? T.MathUtils.damp(ray.material.opacity,goal,12,dt) : goal;
      ray.material.color.setRGB(...light[i]).multiplyScalar(.593+attack*.61);
      ray.visible=ray.material.opacity>.005;
    }
    for(let i=0;i<7;i++) {
      const lamp=lamps[i];
      bulbs[i]=T.MathUtils.damp(bulbs[i],i<lit?1:0,8.19,dt);
      const power=.88+.137*Math.cos(t*1.9+i)+.097*Math.sin(t*(6.21+i*.22)+3.3*i);
      if(ports[i].localGain)ports[i].localGain.value=1.84*power*bulbs[i];
      lamp.material.color.setRGB(.104,.132,.11).lerp(next.setRGB(2.63,1.03,.213).multiplyScalar(power),bulbs[i]);
    }
  }};
}

export function buildResonance(T,h,surface) {
  const {body,update}=h.kind==='organ'?organ(T,h,surface):beacon(T,h,surface);
  const reduce=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let note=-1, lit=0, last=0, attack=0;
  body.userData.react=(workId,signals)=>{
    const id=h.sourceWorkId||workId;
    const next=notesAt(signals,id), count=lampsAt(signals,id);
    if(next!==note||count!==lit){
      attack=reduce?0:1;
      note=next;lit=count;
    }
  };
  body.userData.havenTick=t=>{
    const dt=Math.max(0,t-last);
    attack*=Math.exp(-dt*3.84);
    last=t;
    update(note,lit,reduce?0:t,attack,dt);
  };
  body.userData.havenTick(0);
  return body;
}

// A wind chest and its first echo. Sound is strictly local to the listener,
// activated by a gesture and capped even if another visitor repeats a note.
function organAudio(runtime,camera,sourceWorkId,onSound) {
  const controller=new AbortController();
  let context, wave, voices=0, lastTone=-1, lastAt=-1, closed=false;
  function enable(){
    if(closed||typeof AudioContext==='undefined')return;
    if(!context){
      try { context=new AudioContext(); }
      catch { controller.abort(); return; } // Muted or unsupported host; lamps still function.
      const partials=Float32Array.of(0,1,.28,.43,.148,.092,.046,.019);
      wave=context.createPeriodicWave(new Float32Array(partials.length),partials);
    }
    if(context.state==='suspended')context.resume().catch(()=>{});
  }
  for(const type of ['pointerdown','keydown'])globalThis.addEventListener?.(type,enable,{
    signal:controller.signal,capture:true,
  });
  function sound(note){
    const i=notes.indexOf(note);
    if(i<0||closed||context?.state!=='running'||voices>=8||globalThis.document?.hidden)return;
    const now=context.currentTime;
    if((lastTone===i&&now-lastAt<.2)||now-lastAt<.08)return;
    let nearest=24;
    for(const rec of runtime.nodes.values()){
      const obj=rec.json;
      if(obj?.meta?.workId!==sourceWorkId || obj.params?.haven?.kind!=='organ'||!rec.group.visible)continue;
      const [x,y,z]=obj.transform.p, p=camera.position;
      nearest=Math.min(nearest,Math.hypot(x-p.x,y+1.4-p.y,z-p.z));
    }
    if(nearest>=24)return;
    onSound?.();
    lastTone=i;
    lastAt=now;
    for(const echo of [false,true]){
      const voice=context.createOscillator(), envelope=context.createGain();
      const start=now+(echo?.252:0), end=start+(echo?1.94:1.57);
      const gain=(echo?.023:.117)*(1-nearest/24)**1.7;
      voice.setPeriodicWave(wave);
      voice.frequency.value=[196,293.665,440][i];
      voice.detune.setValueAtTime(-7,start);
      voice.detune.linearRampToValueAtTime(echo?3:0,start+.121);
      envelope.gain.setValueAtTime(0,start);
      envelope.gain.linearRampToValueAtTime(gain,start+.039);
      envelope.gain.linearRampToValueAtTime(gain*.77,start+.235);
      envelope.gain.exponentialRampToValueAtTime(.000001,end);
      voice.connect(envelope).connect(context.destination);
      voices++;
      voice.onended=()=>{
        voices--;
        voice.disconnect();
        envelope.disconnect();
      };
      voice.start(start);
      voice.stop(end+.052);
    }
  }
  return {sound, dispose(){
    controller.abort();
    closed=true;
    if(context && context.state!=='closed')context.close().catch(()=>{});
  }};
}

// Droplets form a soft bank from overlapping eddies. The geometry is curved
// and dispersed through the volume; nothing faces or follows the camera.
function seaMist(T){
  const size=128, pixels=new Uint8Array(size*size*4);
  const {sin,cos}=Math;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=(x+.5)*2/size-1,v=(y+.5)*2/size-1;
    const n=.53+.13*sin(5*u+4*v)*cos(5*v)+.17*cos(8*u-3*v+.6*sin(11*v))+
      .074*sin(17*u+3*v)*sin(11*u+21*v)+.048*cos(49*u)*sin(37*v-28*u);
    const a=Math.max(0,1-u*u-v*v);
    const offset=(x+y*size)*4;
    pixels[offset]=pixels[offset+1]=pixels[offset+2]=Math.round(211+44*n);
    pixels[offset+3]=Math.round(255*a*a*n);
  }
  const map=new T.DataTexture(pixels,size,size);
  map.generateMipmaps=true;
  map.minFilter=T.LinearMipmapLinearFilter;
  map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  const geometry=new T.PlaneGeometry(1,1,8,4);
  const pos=geometry.attributes.position;
  for(let i=0;i<pos.count;i++)pos.setZ(i,.09*Math.sin(pos.getX(i)*7+pos.getY(i)*2));
  const material=new T.MeshBasicMaterial({map,transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true});
  const mist=new T.InstancedMesh(geometry,material,72);
  const pose=new T.Object3D();
  for(let i=0;i<mist.count;i++){
    const angle=i*2.39996, r=Math.sqrt((i+.5)/mist.count)*10;
    pose.position.set(r*cos(angle),1.8+1.1*sin(7.1*i),r*sin(angle));
    pose.rotation.y=i*1.142;
    pose.scale.set(14.5+3*cos(1.61*i),8+2*sin(2.63*i),3.35);
    pose.updateMatrix();
    mist.setMatrixAt(i,pose.matrix);
  }
  mist.name='Moon Bay • mist';
  return mist;
}

// A flight of small warm glints leaves the pipe mouths and crests above the
// east quay. It is geometry in the same depth buffer as roofs and branches.
function wayLights(T,runtime,sourceWorkId){
  const mesh=new T.InstancedMesh(new T.IcosahedronGeometry(.044,1),
    new T.MeshBasicMaterial({color:0xffffff}),56);
  mesh.name='Moon Bay • eastward lights';
  mesh.visible=false;
  mesh.frustumCulled=false;
  const pose=new T.Object3D(), origin=new T.Vector3();
  let organ, size=-1;
  const departure=new T.Vector3();
  let lastPhase;
  for(let i=0;i<mesh.count;i++)mesh.setColorAt(i,new T.Color().setRGB(5.3,2.19+i%3*.19,.42));
  function tick(phase,lit,note,water){
    if(size!==runtime.nodes.size || (organ&&runtime.nodes.get(organ.json.id)!==organ)){
      size=runtime.nodes.size;
      organ=undefined;
      for(const rec of runtime.nodes.values()){
        if(rec.json?.meta?.workId===sourceWorkId && rec.json.params?.haven?.kind==='organ'){
          organ=rec;break;
        }
      }
    }
    mesh.visible=lit>0 && Boolean(organ?.group?.visible && organ.content?.localToWorld) &&
      organ.json.meta?.workId===sourceWorkId && organ.json.params?.haven?.kind==='organ';
    if(!mesh.visible)return;
    const pipe=note===-1?1:note;
    origin.set((pipe-1)*.806,2.876-pipe*.301,-.061);
    organ.content.localToWorld(origin);
    if(lastPhase===undefined || phase<lastPhase)departure.copy(origin);
    else departure.lerp(origin,1-Math.exp((lastPhase-phase)*7));
    lastPhase=phase;
    mesh.count=8*lit;
    for(let i=0;i<mesh.count;i++){
      const lane=Math.floor(i/8), tail=i%8;
      // Each note sheds a small cloud of embers. Lighter flecks leave
      // the stream, cool and drop behind the bright head of the packet.
      const scatter=Math.sin(i*9.812+lane)*Math.sin(71.837*i+.17);
      const u=(1.18+phase*(.119+.0087*Math.cos(14.7*lane))+lane/7-tail*(.0041+.004*scatter))%1;
      const a=phase*.53+lane*2.39996+u*10;
      const swell=Math.sin(u*Math.PI);
      const lift=swell*(5.62+.86*Math.sin(2.1*lane)-tail*.057);
      const spread=swell*(.36+tail*.162*scatter);
      pose.position.set(departure.x+(40-departure.x)*u+spread*Math.sin(a),
        departure.y+(water+2-departure.y)*u+lift+spread*Math.cos(a)+scatter*swell*.423,
        departure.z+(-8-departure.z)*u+spread*Math.sin(a*2)+scatter*swell*.52);
      const heat=.79+.21*Math.sin(phase*4+i*73.1);
      const k=Math.min(1,swell*5)*(.64+.46*u)*(tail===0?1.24:heat*(.157+.427*Math.abs(scatter)));
      pose.scale.set(k*.84,k*(tail===0?1.34:1),k*.84);
      pose.rotation.set(0,a,Math.cos(a)*.24);
      pose.updateMatrix();
      mesh.setMatrixAt(i,pose.matrix);
    }
    mesh.instanceMatrix.needsUpdate=true;
  }
  return {mesh,tick};
}

// Scene dressing only. The server grants access independently; no synthetic
// owner, land or collider occupies a player's plot when the sea clears.
export function mountVeil({T,scene,env,camera,runtime,sourceWorkId,onSound}){
  const audio=organAudio(runtime,camera,sourceWorkId,onSound);
  const mist=seaMist(T);
  const trail=wayLights(T,runtime,sourceWorkId);
  const sparks=new T.InstancedMesh(new T.OctahedronGeometry(.048),
    new T.MeshBasicMaterial({color:0xffdb91}),47);
  const reduce=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  sparks.name='Moon Bay • spindrift';
  sparks.frustumCulled=false;
  const pose=new T.Object3D(), noon=new T.Color('#c1d3db'), dusk=new T.Color('#405872');
  let time, gap, lastNote=-1, heardSource=false;
  function tick(t,signals,opened=false){
    const note=notesAt(signals,sourceWorkId);
    if(note!==lastNote&&note!==-1&&heardSource)audio.sound(notes[note]);
    if(!heardSource&&signals)for(const key of signals){
      if(key.startsWith(sourceWorkId+'/')&&!key.startsWith(sourceWorkId+'/lamps_')){heardSource=true;break}
    }
    lastNote=note;
    const lit=lampsAt(signals,sourceWorkId);
    const openness=opened ? 1 : lit/7;
    gap=time===undefined||reduce ? openness : T.MathUtils.damp(gap,openness,1.964,Math.max(0,t-time));
    time=t;
    const phase=reduce?0:t;
    const water=1.4+(env.cityTime?.tideM||0);
    trail.mesh.material.color.setScalar(env.cityTime?.night ? .48 : 1);
    trail.tick(phase,opened?7:lit,note,water);
    mist.position.set(40+gap*6+.73*Math.cos(phase*.146),water,-8+Math.sin(phase*.193));
    mist.rotation.y=.097*Math.sin(phase*.107);
    mist.visible=gap<.998;
    mist.material.color.copy(env.cityTime?.night?dusk:noon);
    mist.material.opacity=.35*(1-gap**3);
    if(note<0)sparks.material.color.setRGB(.845,1.149,1.298);
    else sparks.material.color.setRGB(...light[note]);
    sparks.position.set(40,water,-8);
    for(let i=0;i<sparks.count;i++){
      const a=i*2.39996+phase*.039, r=7.9+2.48*Math.cos(i*3.79);
      const life=(i*.421+.127*phase)%1;
      pose.position.set(r*Math.cos(a),.17+life*(1.41+2.6*gap),r*Math.sin(a));
      pose.rotation.set(i,phase*.57+i,a);
      pose.scale.setScalar(Math.sin(life*Math.PI)*(.484+.85*gap));
      pose.updateMatrix();
      sparks.setMatrixAt(i,pose.matrix);
    }
    sparks.instanceMatrix.needsUpdate=true;
  }
  scene.add(mist,sparks,trail.mesh);
  return {tick,sound:audio.sound,dispose(){
    audio.dispose();
    scene.remove(mist,sparks,trail.mesh);
    mist.material.map.dispose();
    for(const item of [mist,sparks,trail.mesh]){
      item.geometry.dispose();
      item.material.dispose();
      item.dispose();
    }
  }};
}
