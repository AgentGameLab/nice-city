// The standard Radiance RLE layout used by the bundled, checksum-pinned sky.
// Bounded dimensions and exact scanlines keep malformed data out of textures.
export function readSky(bytes) {
  const header = new TextDecoder().decode(bytes.subarray(0, 240));
  const match = /^#\?RADIANCE\n[\s\S]*?FORMAT=32-bit_rle_rgbe\n[\s\S]*?-Y (\d+) \+X (\d+)\n/.exec(header);
  if (!match || match[1] !== '1024' || match[2] !== '2048') throw Error('Invalid sky dimensions');
  const height = +match[1], width = +match[2], data = new Uint8Array(width * height * 4);
  let i = match[0].length;
  for (let y = 0; y < height; y++) {
    if (bytes[i++] !== 2 || bytes[i++] !== 2 || bytes[i++] * 256 + bytes[i++] !== width) throw Error('Invalid sky scanline');
    for (let c = 0; c < 4; c++) {
      let x = 0;
      while (x < width) {
        const tag = bytes[i++], count = tag > 128 ? tag - 128 : tag;
        if (!count || x + count > width) throw Error('Invalid sky packet');
        const repeat = tag > 128 ? bytes[i++] : 0;
        for (let j=0; j<count; j++) data[4 * (y * width + x++) + c] = tag > 128 ? repeat : bytes[i++];
      }
    }
  }
  if (i > bytes.length) throw Error('Incomplete sky');
  return {data,width,height};
}

// Mirror the sphere's longitude into Three's equirectangular convention.
// Limit the direct solar disc: it is already sampled by the shadowed key.
export function skyLighting(T,sky) {
  const w=512,h=256,data=new Uint16Array(w*h*4);
  const src=sky.image, {toHalfFloat:encode,fromHalfFloat:decode}=T.DataUtils;
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const offset=(i+w*j)*4;
    const k=((w-1-i)*4+2+(j*4+2)*src.width)*4;
    for(let c=0;c<3;c++)data[offset+c]=encode(Math.min(2.3,decode(src.data[k+c]))*(j>h*.5?.28:1));
    data[offset+3]=0x3c00;
  }
  const t=new T.DataTexture(data,w,h,T.RGBAFormat,T.HalfFloatType);
  t.mapping=T.EquirectangularReflectionMapping;
  t.colorSpace=T.LinearSRGBColorSpace;
  t.flipY=true;
  t.wrapS=T.RepeatWrapping;
  t.magFilter=t.minFilter=T.LinearFilter;
  t.needsUpdate=true;
  return t;
}

// Reuse only the measured cloud modulation. A new vertical profile and a
// lunar aureole replace the solar disc, including in the water reflection.
export function afterglow(T,day,bearing,yaw) {
  const w=1024,h=512,data=new Uint16Array(w*h*4);
  const dir=bearing.clone().applyAxisAngle(new T.Vector3(0,1,0),-yaw);
  const {toHalfFloat:pack,fromHalfFloat:read}=T.DataUtils;
  const east=new T.Vector3(-dir.z,0,dir.x).normalize();
  const zenith=east.clone().cross(dir);
  // A tilted stellar band crosses the whole dome, with a dark dust lane.
  const pole=zenith.addScaledVector(east,-.51).addScaledVector(dir,-.16).normalize();
  for(let y=0;y<h;y++){
    const theta=(y+.5)*Math.PI/h;
    const up=Math.cos(theta),flat=Math.sin(theta);
    const twilight=.006+.138*Math.exp(-Math.abs(up)*5.1);
    for(let x=0;x<w;x++){
      const phi=(x+.5)*2*Math.PI/w;
      const d=1-(dir.y*up+flat*(dir.z*Math.sin(phi)-dir.x*Math.cos(phi)));
      const j=(x+y*w)*4;
      const cloud=read(day.image.data[4*(2*x+2*y*day.image.width)+1]);
      // The broad aureole is scattered light. Break up its edge with
      // measured high-cloud variation but retain a small clear core.
      const column=cloud/(.21+cloud);
      const veil=Math.sin(16*phi+5*Math.sin(7*theta))+Math.cos(41*theta-7*phi)+
        .56*Math.sin(109*theta+15*phi+2.41*Math.cos(phi*22));
      const v=.38*twilight*(.54+.47*column+.032*veil*flat);
      const latitude=pole.y*up+flat*(pole.z*Math.sin(phi)-pole.x*Math.cos(phi));
      const filament=Math.sin(34*phi+Math.sin(77*theta)*2.1)+Math.cos(116*phi+59*theta);
      const lane=latitude+.017*veil+.007*filament;
      const band=.18*Math.min(1,Math.max(0,(up-.065)*5))*(.58+.36*column+.092*veil+.064*filament)
        *(.037/(1+68*lane*lane)+.026/(1+655*lane*lane)-.032/(1+2880*(lane+.016)**2));
      const scatter=(.41+.78*column+.157*veil*flat);
      const halo=.00071*scatter/(.028+d);
      const corona=(.78+.22*scatter)*.0091/(.004+16*d);
      const rim=Math.exp(-Math.abs(d-.00135)*930)*.17;
      data[j]=pack(.13*v+.48*halo+.84*corona+1.18*rim+.48*band);
      data[j+1]=pack(.45*v+.77*halo+.94*corona+.84*rim+.34*band);
      data[j+2]=pack(1.35*v+1.83*halo+1.46*corona+.38*rim+1.29*band);
      data[j+3]=0x3c00;
    }
  }
  const t=new T.DataTexture(data,w,h,T.RGBAFormat,T.HalfFloatType);
  t.colorSpace=T.LinearSRGBColorSpace;
  t.flipY=true;t.wrapS=T.RepeatWrapping;
  t.magFilter=t.minFilter=T.LinearFilter;
  t.needsUpdate=true;
  return t;
}

export function skyImage(THREE, bytes, gain) {
  const {data,width,height}=readSky(bytes);
  const pixels=new Uint16Array(data.length);
  const half=THREE.DataUtils.toHalfFloat;
  // Each RGBE channel depends only on its byte and the shared exponent.
  // Keep Three's exact clamping and half-float conversion, once per pair.
  const lut=new Uint16Array(256*256);
  for(let e=0;e<256;e++){
    const scale=gain*Math.pow(2,e-136);
    for(let v=0;v<256;v++) lut[(e<<8)+v]=half(Math.min(v*scale,35));
  }
  for(let i=0;i<data.length;i+=4){
    const base=data[i+3]<<8;
    pixels[i]=lut[base+data[i]];
    pixels[i+1]=lut[base+data[i+1]];
    pixels[i+2]=lut[base+data[i+2]];
    pixels[i+3]=0x3c00;
  }
  const t=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat,THREE.HalfFloatType);
  t.flipY=true;
  t.colorSpace=THREE.LinearSRGBColorSpace;
  t.wrapS=THREE.RepeatWrapping;
  t.magFilter=t.minFilter=THREE.LinearFilter;
  t.needsUpdate=true;
  return t;
}
