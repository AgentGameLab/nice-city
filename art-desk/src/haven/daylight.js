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
  for(let i=0;i<data.length;i+=4){
    const scale=gain*Math.pow(2,data[i+3]-136);
    for(let c=0;c<3;c++) pixels[i+c]=half(Math.min(data[i+c]*scale,35));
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
