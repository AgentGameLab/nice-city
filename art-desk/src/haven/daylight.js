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
