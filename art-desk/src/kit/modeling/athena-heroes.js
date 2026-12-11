// athenaion-fast@ffa53ea.
export function createAthenaHeroes(THREE, forms, pbr) {
  const {attributes,combine,grid,roundedSection,steppedBlock,surfaceUV}=forms;
  const TAU = Math.PI * 2;
  const clamp = THREE.MathUtils.clamp;

  function obelisk({ height = 10.2, twist = .43, broken = 0, detail=.5 } = {}, heightMap=pbr.heightSampler('obsidianGold')) {
    height = clamp(height,4,18);
    twist = clamp(twist,-1.5,1.5);
    broken = clamp(broken,0,.55);
    const parts = [
      steppedBlock(4.2,4.2,.46,.13,1),
      steppedBlock(4.1,4.1,.46,.09,1).translate(0,.46,0),
      steppedBlock(3.45,3.45,.61,.1,1).translate(0,.92,0),
      steppedBlock(3.02,3.02,.09,.035,1).translate(0,1.49,0),
    ];
    const shaft = (u, v, lift = 0) => {
      const half = THREE.MathUtils.lerp(1.37,.60,v), angle = v * TAU * twist;
      const [x,z,nx,nz,edge] = roundedSection(u, half, .095);
      const c = Math.cos(angle), s = Math.sin(angle);
      const y = 1.53 + height * v - broken * v**8 * (.33 + .18*Math.sin(u*TAU*3)) * height;
      return [[(x+nx*lift)*c+(z+nz*lift)*s,y,(z+nz*lift)*c-(x+nx*lift)*s],edge];
    };
    parts.push(grid(Math.round(40+48*detail),Math.round(28+40*detail),(u,v) => {
      const [p,edge] = shaft(u,v);
      return [p,[u*6,v*height,0,1],[.04,edge,.36,0]];
    }, { closed: true }));
    const width = .43;
    const length = Math.hypot(height,9.5);
    parts.push(grid(Math.round(108+90*detail),Math.round(8+12*detail),(s,v) => {
      const u = s * 1.72;
      const t = .063 + .84*s + (v-.5)*width/height;
      const uv = [s*length*.40,v + .5];
      const grain = heightMap(uv[0]/2,uv[1]/2);
      const border = Math.min(v,1-v);
      const [p] = shaft(u,t,.008+.017*grain+.013*Math.exp(-((border-.06)**2)*2000));
      return [p,[...uv,1,1],[.18,.25,.18,0]];
    }));
    const body = combine(parts.splice(0));
    for (const band of [.14,.52,.88]) {
      parts.push(grid(56,5,(u,v) => {
        const lift = .003+.062*Math.min(1,v*5,(1-v)*5);
        const [p] = shaft(u,band+(v-.5)*.56/height,lift);
        return [p,[u*6,v,2,1],[.16*Math.abs(v*2-1),.36,0,0]];
      }, { closed:true }));
    }
    parts.push(grid(56,7,(u,v) => {
      const [rim] = shaft(u,1,.008), s = 1-v;
      const y = rim[1]+v*(broken > 0 ? .11 : 1.05);
      return [[rim[0]*s,y,rim[2]*s],[u*4,v,broken > 0 ? 0 : 2,broken > 0 ? 3 : 1],[.03,.59,.1,0]];
    }, { closed: true }));
    return [surfaceUV(body),surfaceUV(combine(parts))];
  }

  function ring(radius, width, thickness, span, rotation, layer) {
    const profile = [
      [-1,-.66],[-.66,-1],[.66,-1],[1,-.66],[1,.66],[.66,1],[-.66,1],[-1,.66],[-1,-.66],
    ];
    const vector = new THREE.Vector3();
    const segments = Math.ceil(75 * radius / 3);
    const section = (u,j) => {
      const [r,z] = profile[j];
      const a = u*span + (TAU-span)*.54, R = radius + r*thickness*.5;
      return vector.set(R*Math.cos(a),R*Math.sin(a),z*width*.5).applyEuler(rotation).toArray();
    };
    const strip = grid(segments,8,(u,v) => {
      const j = Math.round(v*8);
      const length = span === TAU ? Math.round(span*radius/2)*2 : span*radius;
      const recess = j === 1 || j === 2 || j === 5 || j === 6 ? .27 : .04;
      return [section(u,j),[u*length,v*2,.5,layer],[recess,.38,.12,0]];
    }, { closed: span === TAU });
    if (span === TAU) return strip;
    const cap = (u, flip) => grid(8,1,(j,v) => {
      const tip = section(u, Math.round(j*8)), opposite = section(u,(Math.round(j*8)+4)%8);
      return [tip.map((x,i) => THREE.MathUtils.lerp((x+opposite[i])*.5,x,v)),[j,v,0,layer],[.25,.8,0,0]];
    }, { flip });
    return combine([strip, cap(0,true), cap(1,false)]);
  }

  function armillary({ rings = 6, broken = false } = {}) {
    const parts = [
      steppedBlock(3.42,3.42,.28,.065,2),
      steppedBlock(2.83,2.83,.38,.09,2).translate(0,.25,0),
    ];
    const center = 4.3;
    const count = clamp(Math.round(rings),5,7);
    for (let i=0;i<count;i++) {
      const radius = 3.17-i*.32;
      const rotation = new THREE.Euler(.22+i*.51,i*.67,i*.22);
      const span = broken && i === 0 ? TAU-.62 : TAU;
      parts.push(ring(radius,.40-i*.028,.14,span,rotation,2).translate(0,center,0));
      // Worn graduations alternate minute and major marks along the bronze bands.
      const ticks = 48-i*4;
      for (let j=0;j<ticks;j++) {
        const a = (j+.5)/ticks*span + (TAU-span)*.54;
        const tick = attributes(new THREE.BoxGeometry(j%4===0 ? .075 : .036,.025,j%4===0 ? .27 : .13),2,1,[0,.6,0,0]);
        tick.rotateZ(a-Math.PI/2).translate((radius+.075)*Math.cos(a),(radius+.075)*Math.sin(a),0);
        parts.push(tick.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(rotation)).translate(0,center,0));
      }
    }
    const axis = new THREE.Euler(.35,0,-.55);
    parts.push(attributes(new THREE.CylinderGeometry(.105,.105,6.72,24),2,2)
      .applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(axis)).translate(0,center,0));
    parts.push(attributes(new THREE.SphereGeometry(.53,40,20),2,1.9).translate(0,center,0));
    for (const side of [-1,1]) {
      const outerRotation = new THREE.Euler(.22,0,0);
      const pin = new THREE.Vector3(side*2.32,-2.16,0).applyEuler(outerRotation).add(new THREE.Vector3(0,center,0));
      const brace = new THREE.CubicBezierCurve3(new THREE.Vector3(side*.56,2.03,0),
        new THREE.Vector3(side*1.42,1.28,0),new THREE.Vector3(side*2.28,1.5,pin.z),pin);
      parts.push(attributes(new THREE.TubeGeometry(brace,24,.14,12),2,0,[.2,.4,0,0]));
      parts.push(attributes(new THREE.CylinderGeometry(.20,.20,.51,20),2,1,[.18,.45,0,0])
        .rotateX(Math.PI/2).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(outerRotation)).translate(...pin));
    }
    for (let i=0;i<4;i++) {
      const a = Math.PI/4 + i*Math.PI/2, matrix = new THREE.Matrix4().makeRotationY(a);
      const foot = attributes(new THREE.SphereGeometry(.45,24,16),2,0,[.13,.75,0,0]);
      parts.push(foot.scale(.88,.62,1.24).translate(0,.79,1.28).applyMatrix4(matrix));
      const leg = attributes(new THREE.CylinderGeometry(.19,.32,1.57,24),2,0,[.34,.5,0,0]);
      parts.push(leg.rotateX(-.43).translate(0,1.37,.99).applyMatrix4(matrix));
      for (let toe=-1;toe<=1;toe++) {
        parts.push(attributes(new THREE.SphereGeometry(.13,12,8),2,1.65)
          .scale(.8,.7,1.4).translate(toe*.16,.67,1.62-Math.abs(toe)*.06).applyMatrix4(matrix));
      }
    }
    parts.push(attributes(new THREE.CylinderGeometry(.76,.97,.25,48),2,1.9).translate(0,2.07,0));
    return surfaceUV(combine(parts));
  }
  return { obelisk, armillary };
}
