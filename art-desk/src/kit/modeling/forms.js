// athenaion-fast@ffa53ea.
export function createForms(THREE, mergeGeometries) {
  const TAU = Math.PI * 2;

  function attributes(geometry, layer, band = 0, aux = [0, 0, 0, 0]) {
    const position = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    const wb = [], extra = [];
    for (let i = 0; i < position.count; i++) {
      wb.push(uv ? uv.getX(i) : position.getX(i), uv ? uv.getY(i) : position.getY(i), band, layer);
      extra.push(...aux);
    }
    geometry.deleteAttribute('uv');
    geometry.setAttribute('wbp', new THREE.Float32BufferAttribute(wb, 4));
    geometry.setAttribute('aux', new THREE.Float32BufferAttribute(extra, 4));
    return geometry;
  }

  function grid(columns, rows, sample, { flip = false, closed = false } = {}) {
    const p = [], wb = [], aux = [], index = [];
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
      const [position, param, detail] = sample(i / columns, j / rows);
      p.push(...position); wb.push(...param); aux.push(...detail);
      if (i && j) {
        const d = j * (columns + 1) + i, c = d - 1, b = d - columns - 1, a = b - 1;
        if (flip) index.push(a, c, b, b, c, d);
        else index.push(a, b, c, b, d, c);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geometry.setAttribute('wbp', new THREE.Float32BufferAttribute(wb, 4));
    geometry.setAttribute('aux', new THREE.Float32BufferAttribute(aux, 4));
    geometry.setIndex(index);
    geometry.computeVertexNormals();
    if (closed) {
      const normal = geometry.attributes.normal, a = new THREE.Vector3(), b = new THREE.Vector3();
      for (let j = 0; j <= rows; j++) {
        const i = j * (columns + 1), end = i + columns;
        a.fromBufferAttribute(normal, i).add(b.fromBufferAttribute(normal, end)).normalize();
        normal.setXYZ(i, ...a); normal.setXYZ(end, ...a);
      }
    }
    return geometry;
  }

  function combine(parts) {
    const geometry = mergeGeometries(parts);
    for (const part of parts) part.dispose();
    return geometry;
  }

  // The straight sides retain planar normals. Analytic arcs join them tangentially.
  function roundedSection(u, half, bevel) {
    const side = 2 * (half - bevel), arc = Math.PI * bevel / 2, quarter = side + arc;
    const distance = ((u % 1 + 1) % 1) * quarter * 4;
    const face = Math.min(3, Math.floor(distance / quarter));
    const along = distance - face * quarter;
    const angle = face * Math.PI / 2;
    const curl = Math.max(0, (along - side) / bevel);
    const x = along < side ? -half + bevel + along : half - bevel + bevel * Math.sin(curl);
    const z = half - bevel + bevel * Math.cos(curl);
    const s = Math.sin(angle), c = Math.cos(angle);
    return [x*c+z*s, z*c-x*s, Math.sin(angle+curl), Math.cos(angle+curl), curl > 0 ? .8 : .08];
  }

  function steppedBlock(width, depth, height, bevel, layer) {
    const profile = [
      [0, bevel], [.29*bevel, .29*bevel], [bevel, 0],
      [height-bevel, 0], [height-.29*bevel,.29*bevel], [height,bevel],
    ];
    const side = grid(40, profile.length - 1, (u, v) => {
      const [y, inset] = profile[Math.round(v * (profile.length - 1))];
      const [x,z,,,edge] = roundedSection(u, width/2 - inset, bevel);
      return [[x,y,z*depth/width], [u*width*4,y,0,layer], [inset === 0 ? 0 : .13,edge,.15,0]];
    }, { closed: true });
    const cap = (y, top) => grid(40, 1, (u, v) => {
      const [x,z] = roundedSection(u,width/2-bevel,bevel);
      return [[x*v,y,z*v*depth/width],[x*v,z*v,0,layer],[0,.1,0,0]];
    }, { flip: top });
    return combine([side, cap(height, true), cap(0, false)]);
  }
  function surfaceUV(geometry) {
    const result = boxUV(THREE, geometry), { wbp, uv } = result.attributes;
    if (!wbp) return result;
    for (let index=0;index<uv.count;index++) uv.setXY(index,wbp.getX(index),wbp.getY(index));
    result.deleteAttribute('wbp');
    return result;
  }
  return { attributes, combine, grid, roundedSection, steppedBlock, surfaceUV, boxUV: geometry => boxUV(THREE, geometry) };
}

export function boxUV(THREE, geometry) {
  geometry.computeBoundingBox();
  const {min}=geometry.boundingBox, {position,normal}=geometry.attributes;
  const uv=new Float32Array(position.count*2), color=new Float32Array(position.count*3);
  for(let index=0;index<position.count;index++) {
    const x=position.getX(index)-min.x,y=position.getY(index)-min.y,z=position.getZ(index)-min.z;
    const nx=Math.abs(normal?.getX(index)||0),ny=Math.abs(normal?.getY(index)||0),nz=Math.abs(normal?.getZ(index)||0);
    uv[index*2]=nx>nz&&nx>ny?z:x;uv[index*2+1]=ny>=nx&&ny>=nz?z:y;
    const ao=1-.48*Math.max(0,Math.min(1,geometry.attributes.aux?.getX(index)||0));
    color.fill(ao,index*3,index*3+3);
  }
  geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  if(geometry.attributes.aux) geometry.setAttribute('color',new THREE.BufferAttribute(color,3));
  geometry.userData.metreUV=true;
  return geometry;
}
