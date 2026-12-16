import * as THREE from '../../vendor/three/build/three.core.js';

// The browser supplies three/webgpu and three/tsl via its import map. The
// standalone Node tools ship only the vendored core, without npm resolution.
const { createStylizedCharMaterial } = await import('../render/stylized-char-material.js')
  .catch(error => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.message.includes("'three'")) throw error;
    return { createStylizedCharMaterial: ({ baseColor, roughness, metalness }) =>
      new THREE.MeshStandardMaterial({ color: baseColor, roughness, metalness }) };
  });

export const HUMAN_STYLES = Object.freeze([
  { id: 'bomber_street', name: 'Street Bomber', label: '飞行员夹克' },
  { id: 'hoodie_chill', name: 'Chill Hoodie', label: '宽松连帽卫衣' },
  { id: 'techwear_neon', name: 'Neon Techwear', label: '霓虹机能外套' },
  { id: 'coastal_resort', name: 'Coastal Resort', label: '海滨度假开衫' },
].map(Object.freeze));

export const HUMAN_PALETTES = Object.freeze([
  { id: 'sunset-coral', name: 'Sunset Coral', primary: '#df776b', secondary: '#fff0d9', accent: '#68c6bd', skin: '#f2cbb0', hair: '#452b26' },
  { id: 'miami-mint', name: 'Miami Mint', primary: '#86cbb3', secondary: '#283446', accent: '#f68b96', skin: '#e8bc9c', hair: '#36272b' },
  { id: 'amber-street', name: 'Amber Street', primary: '#e6b45c', secondary: '#293958', accent: '#fff1cb', skin: '#f1c7a8', hair: '#573831' },
  { id: 'cobalt-volt', name: 'Cobalt Volt', primary: '#5078ce', secondary: '#e4edf8', accent: '#c5dc72', skin: '#d9a482', hair: '#272332' },
  { id: 'terracotta-sage', name: 'Terracotta Sage', primary: '#c96c4d', secondary: '#85aa94', accent: '#ffedce', skin: '#ecc2a6', hair: '#65412c' },
  { id: 'violet-cream', name: 'Violet Cream', primary: '#9476cf', secondary: '#faf3e6', accent: '#ffb669', skin: '#e7ba9b', hair: '#392936' },
].map(Object.freeze));

export const HUMAN_HEADWEAR = Object.freeze([
  'cap', 'headphones', 'beanie', 'cyber_visor', 'sunglasses', 'bucket_hat', 'none',
]);

const sides = [-1, 1];
const halfPi = Math.PI / 2;
const clamp = THREE.MathUtils.clamp;

// One mipmapped swatch for all wardrobe instances. The diagonals lift
// alternate threads. Keep the roll and the stitch spacing on the garment
// as it turns, rather than projecting the grain along a fixed world axis.
let swatch;
function twill() {
  if (swatch) return swatch;
  const n = 128, data = new Uint8Array(n*n*4);
  let seed = 4215;
  const fiber = () => ((seed = Math.imul(seed,1664525)+1013904223 >>> 0) / 4294967296) - .5;
  const warp = Array.from({length:n}, fiber), weft = Array.from({length:n}, fiber);
  for (let y=0; y<n; y++) for (let x=0; x<n; x++) {
    const yarn = ((x-y)&7)<4 ? warp[x]*38 + (x&1)*20 : weft[y]*36 + (y&1)*19;
    const light = Math.min(255, 196 + yarn + 48*fiber() + 11*warp[x>>2] + 9*weft[y>>3]);
    const i = (x+y*n)*4;
    data[i]=data[i+1]=data[i+2]=light;
    data[i+3]=255;
  }
  swatch = new THREE.DataTexture(data,n,n);
  swatch.wrapS = swatch.wrapT = THREE.RepeatWrapping;
  swatch.magFilter = THREE.LinearFilter;
  swatch.minFilter = THREE.LinearMipmapLinearFilter;
  swatch.generateMipmaps = true;
  swatch.needsUpdate = true;
  return swatch;
}

// LatheGeometry duplicates its last meridian. Weld only its shading
// normals after fitting the cloth, keeping both UVs at the join.
function fitted(mesh, rows, adjust, open = false) {
  const geo=mesh.geometry, {position:p,uv}=geo.attributes;
  const columns=p.count/rows - 1;
  const tint = geo.attributes.color.array;
  for (let i=0; i<p.count; i++) {
    const k=i%rows, x=p.getX(i), z=p.getZ(i);
    const a=Math.atan2(x,z), y=p.getY(i);
    const [r,dy,shade,dz=0,dx=0] = adjust(k,a,y);
    p.setXYZ(i,x*r+dx,y+dy,z*r+dz);
    tint.fill(shade,i*3,i*3+3);
    uv.setY(i,(y+dy)*4);
  }
  geo.computeVertexNormals();
  if (!open) {
    const normal=geo.attributes.normal, join=new THREE.Vector3(), end=new THREE.Vector3();
    for(let i=0; i<rows; i++) {
      const j=i+columns*rows;
      join.fromBufferAttribute(normal,i).add(end.fromBufferAttribute(normal,j)).normalize();
      normal.setXYZ(i,join.x,join.y,join.z);
      normal.setXYZ(j,join.x,join.y,join.z);
    }
  }
  return mesh;
}

function lerpAngle(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

// Both views evaluate the same crossing from a foot pose and a vehicle pose.
// Observers only start it on a witnessed change, never on arrival in range.
export function boardingTrack(car, origin, foot, entering, prior) {
  const dx = foot.x - origin.x, dz = foot.z - origin.z;
  const c = Math.cos(origin.yaw), s = Math.sin(origin.yaw);
  const lateral = dx*c - dz*s, along = dx*s + dz*c;
  if (Math.abs(lateral) <= 1.1 || Math.hypot(dx,dz) >= 3.5 || Math.abs(foot.y - origin.y) >= .55) return null;
  const side = Math.sign(lateral);
  const resume = prior?.car === car && prior.side === side;
  return { car, origin, foot, side, t: resume ? prior.t : entering ? 0 : 1,
    tilt: new THREE.Quaternion(), grip: new THREE.Vector3(),
    stride: Math.min(1, Math.hypot(Math.abs(lateral) - 1.36, along + .82)) };
}

export function animateBoarding(humanAvatar, rig, state, entering, dt, elapsed) {
  const api = humanAvatar.userData.avatarApi;
  const rate = 1 + Math.min(4, Math.abs(state.speed ?? 0) * .82);
  const t = rig.t = clamp(rig.t + dt * rate / (entering ? 1.24 : -.69), 0, 1);
  const { side, car } = rig;
  const ramp = (a,b) => THREE.MathUtils.smoothstep(t,a,b);
  car.userData.setDoor(side, ramp(.25,.49) - ramp(.79,1));
  const base = entering ? state : rig.origin;
  const foot = entering ? rig.foot : state;
  const c = Math.cos(base.yaw), s = Math.sin(base.yaw);
  const approach = ramp(0,.265), pivot = ramp(.39,.59);
  const transfer = ramp(.51,.835), seated = ramp(.53,.79);
  // Pause clear of the door sweep before crossing the sill. Lead with
  // the inboard foot, then turn the hips forward as the weight comes off.
  const x = side * (1.36 + .39 * ramp(.25,.39) - .43 * pivot) * (1 - transfer);
  const z = -.82 - .17 * ramp(.25,.33) + .774 * pivot + .036 * transfer;
  const squat = ramp(.43,.57) - ramp(.66,.79);
  const y = .42 * seated + .162 * squat;
  const road = car.userData.roadFrame?.quaternion;
  const lift = car.userData.roadFrame?.position.y || 0;
  const point = rig.grip.set(x, y, z);
  if (road) point.applyQuaternion(road);
  humanAvatar.position.set(base.x + point.x*c + point.z*s, base.y + lift + point.y, base.z - point.x*s + point.z*c)
    .lerp(foot, 1 - approach);
  const facing = base.yaw - side * (.85 + .37 * ramp(.12,.26) - .28 * ramp(.3,.43)) * (1 - ramp(.46,.75));
  humanAvatar.rotation.set(0, lerpAngle(foot.yaw, facing, ramp(0,.21)), 0, 'YXZ');
  if (road && seated) humanAvatar.quaternion.multiply(rig.tilt.identity().slerp(road, seated));
  humanAvatar.scale.setScalar(1 - seated * .14);
  humanAvatar.visible = true;
  api.setVisualMode('solid');
  api.setPose('standing');
  const pull = ramp(.14,.29) - ramp(.34,.44);
  const brace = ramp(.44,.5) - ramp(.6,.69);
  const h = pull ? car.userData.doorHandle : car.userData.doorRail;
  point.copy(h);
  if (road) point.applyQuaternion(road);
  const grip = point.set(base.x + point.x*c + point.z*s, base.y + lift + point.y, base.z - point.x*s + point.z*c);
  api.update(dt, elapsed, { boarding: { t, side, seated, stride: rig.stride, grip, pull, brace, squat } });
  return t === (entering ? 1 : 0);
}

function group(parent, name, x = 0, y = 0, z = 0) {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(x, y, z);
  parent?.add(g);
  return g;
}

function part(parent, material, geometry, x = 0, y = 0, z = 0) {
  if (material.vertexColors && !geometry.hasAttribute('color')) {
    const tint = new Float32Array(geometry.attributes.position.count*3).fill(1);
    geometry.setAttribute('color',new THREE.BufferAttribute(tint,3));
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function oval(parent, mat, x, y, z, rx, ry, rz, n = 8, rows = 5) {
  const m = part(parent, mat, new THREE.SphereGeometry(1, n, rows), x, y, z);
  m.scale.set(rx, ry, rz);
  return m;
}

// Profiles run from sole to crown. Depth is an independent sagittal scale.
function turn(parent, mat, x, y, z, depth, profile, n = 12, gap = 0) {
  const points = profile.map(([r, h]) => new THREE.Vector2(r, h));
  const m = part(parent, mat, new THREE.LatheGeometry(points, n, gap, 2 * Math.PI - 2 * gap), x, y, z);
  if (mat.map === swatch && swatch) {
    const {uv,position}=m.geometry.attributes;
    const repeats=Math.max(1,Math.round(Math.max(...profile.map(row=>row[0]))*24));
    for(let i=0; i<uv.count; i++)uv.setXY(i,uv.getX(i)*repeats,position.getY(i)*4);
  }
  m.scale.z = depth;
  return m;
}

function cord(parent, mat, radius, points, steps = 5, closed = false) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p)), closed);
  return part(parent, mat, new THREE.TubeGeometry(curve, steps, radius, 5, closed));
}

function rib(parent, mat, y, r, h, depth = 1) {
  const bevel=Math.min(.007,h*.24);
  return turn(parent, mat, 0, y, 0, depth, [
    [r * .82, 0], [r, bevel], [r, h - bevel], [r * .9, h],
  ]);
}

function sculptFace(head, m) {
  turn(head, m.skin, 0, 0, 0, .93, [
    [0, -.22], [.084, -.211], [.155, -.183], [.205, -.132],
    [.231, -.074], [.237, 0], [.23, .084], [.19, .157], [.11, .204], [0, .22],
  ], 20);
  oval(head, m.skin, 0, -.067, .214, .017, .014, .014);
  cord(head, m.ink, .005, [[-.04, -.101, .203], [-.021, -.111, .203], [0, -.114, .201], [.021, -.111, .203], [.04, -.101, .203]], 8);
  for (const s of sides) {
    oval(head, m.skin, s * .231, -.042, 0, .046, .056, .037);
    oval(head, m.rose, s * .245, -.043, .029, .019, .026, .009, 6, 4);
    const eye = group(head, 'eye', s * .089, -.026, .203);
    eye.rotation.y = s * .36;
    oval(eye, m.ink, 0, 0, 0, .027, .039, .014, 10, 7);
    oval(eye, m.glint, -.008, .013, .012, .008, .009, .004, 6, 4);
    oval(eye, m.glint, .009, -.012, .013, .004, .004, .003, 6, 4);
    oval(eye, m.rose, s * .046, -.053, -.012, .032, .012, .006).rotation.y = s * .26;
    cord(eye, m.hair, .008, [[-.035*s, .068, -.001], [0, .078, .001], [.032*s, .07, -.004]]);
  }
}

function dressHead(g, m, id) {
  const hat = ['cap', 'beanie', 'bucket_hat'].includes(id);
  const phones = id === 'headphones';
  // Shorter occipital mass and compressed fringe under the three hat shells.
  const locks=[[0,-.166],[.108,-.153],[.152,-.136],[.195,-.103],
    [.223,-.059],[.238,-.014],[.246,.032],[.236,.078],[.187,.139],[0,.188]];
  fitted(turn(g,m.hair,0,.004,-.071,.755,locks,38),locks.length,(k,a,y)=>{
    const t=(y+.166)/.354;
    const curl=Math.sin(a*13+4*t+.52*Math.cos(6*a));
    const density=.5+.5*Math.cos(4*a-3*t);
    const strand=(.018+.014*density)*curl+.012*Math.sin(7*a+t*9);
    return [1+strand, (1-t)*(.01*curl+.015*Math.sin(3*a+1)),.78+strand*5+.16*density];
  }).scale.y=hat?1:1.14;
  if (!hat) oval(g, m.hair, 0, .112, -.014, .256, .139, .237, 16, 7);
  for (const s of sides) {
    oval(g, m.hair, s * .202, .052, .087, .042, .104, .067).rotation.z = s * .23;
    if (!hat) oval(g, m.hair, s * .17, .121, .133, .074, .102, .057).rotation.z = s * .61;
  }
  for (const [x, y, width, angle] of [[-.137,.113,.076,.6],[-.046,.132,.10,.42],[.083,.13,.078,-.44],[.154,.112,.058,-.68]]) {
    const lock = oval(g, m.hair, x, hat ? .095 : y, .19 - x*x*1.75, width, hat ? .031 : .059, hat ? .034 : .054, 10, 5);
    lock.rotation.set(0, x * 3.7, hat ? angle * .53 : angle);
  }
  if (hat) {
    const knit = id === 'beanie';
    const cap = id === 'cap';
    const fabric = cap ? m.dark : m.primary;
    turn(g, fabric, 0, 0, -.009, 1, [
      [.238,.081],[.266,.084],[.266,.128],[.252,.177],[.209,.222],[.137,.252],[.067,.266],[0,knit ? .287 : .271],
    ], 20);
    if (cap) {
      oval(g, m.dark, 0, .1, -.246, .211, .018, .136, 16, 6).rotation.x = .11;
      oval(g, m.accent, 0, .271, -.009, .023, .012, .023);
      cord(g, m.primary, .012, [[-.097,.106,.241],[0,.106,.259],[.097,.106,.241]], 8);
      for (const s of sides) {
        cord(g, m.pants, .004, [[s*.18,.09,.19],[s*.15,.201,.17],[s*.075,.256,.082],[0,.27,0]], 8);
      }
    } else if (knit) {
      turn(g, m.primary, 0, 0, -.009, 1, [[.248,.076],[.277,.083],[.278,.14],[.269,.153],[.247,.151]], 20);
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12;
        oval(g, m.primary, .275*Math.sin(a), .114, .275*Math.cos(a)-.009, .007,.031,.007, 5, 3);
      }
      oval(g, m.secondary, .084,.114,.258,.033,.029,.009).rotation.y = .31;
    } else {
      turn(g, m.primary, 0, 0, -.009, 1, [[.25,.088],[.321,.05],[.335,.053],[.333,.064],[.257,.122]], 20);
      turn(g, m.secondary, 0,0,-.009,1, [[.257,.117],[.273,.119],[.264,.157],[.249,.158]],20);
    }
  } else if (phones) {
    cord(g, m.dark, .023, [[-.273,0,0],[-.24,.154,0],[-.133,.246,0],[0,.272,0],[.133,.246,0],[.24,.154,0],[.273,0,0]], 20);
    for (const s of sides) {
      const cup = group(g, 'earcup', s*.264, -.026, 0);
      cup.rotation.z = -s * halfPi;
      turn(cup, m.dark, 0,0,0,.91, [[.05,-.038],[.094,-.026],[.098,.006],[.084,.023],[0,.023]]);
      turn(cup, m.secondary, 0,0,0,.94, [[.082,.014],[.089,.031],[.078,.052],[0,.055]]);
      oval(cup, m.accent, 0,.056,0,.045,.006,.045);
    }
  } else if (id === 'cyber_visor' || id === 'sunglasses') {
    const cyber = id === 'cyber_visor';
    for (const s of sides) {
      cord(g, m.dark, .009, [[s*.17,0,.21],[s*.24,.006,.137],[s*.254,.002,0]]);
      if (cyber) continue;
      const lens = group(g, 'lens', s*.099,-.022,.233);
      lens.rotation.y = s*.29;
      oval(lens, m.shade, 0,0,0,.084,.067,.011, 14, 5);
      const frame = part(lens, m.dark, new THREE.TorusGeometry(.084,.009,5,16));
      frame.scale.y = .8;
      cord(lens, m.silver, .004, [[-.051,.016,.009],[-.034,.037,.009]], 2);
    }
    if (cyber) {
      const glass = part(g, m.lens, new THREE.CylinderGeometry(.27,.27,.122,18,1,true,-1,2));
      glass.position.set(0,-.019,-.013);
      for (const y of [-.08,.042]) {
        cord(g, y > 0 ? m.dark : m.light, .008, Array.from({length: 9}, (_, i) =>
          [.27*Math.sin(i/4-1),y,.27*Math.cos(i/4-1)-.013]), 16);
      }
    } else cord(g, m.dark, .009, [[-.023,-.011,.254],[0,-.005,.25],[.023,-.011,.254]]);
  }
}

function jacket(g, m, { hoodie, tech, beach }) {
  const waist = hoodie ? .625 : beach ? .659 : .703;
  const width = hoodie ? .263 : .238;
  const gap = beach ? .43 : hoodie || tech ? 0 : .16;
  // The hem gathers under the shell, with a wider fold above the
  // waistband. Relief tapers out near the open zip and at the neck.
  const profile = [
    [width-.026,waist],[width-.009,waist+.019],[width+.009,waist+.027],
    [width+.016,waist+.046],[width+.01,waist+.067],[width+.002,waist+.079],
    [width+.009,waist+.104],[width,.944],[width+.002,1.045],
    [.227,1.108],[.19,1.144],[.105,1.177],[0,1.173],
  ];
  const shell = turn(g,m.primary,0,0,0,.8,profile,24,gap);
  fitted(shell,profile.length,(k,a,y) => {
    const t=(y-waist)/(1.173-waist);
    const w = Math.min(1,t*12,(1-t)*5)*Math.min(1,Math.max(0,Math.abs(a)-gap)*2.6);
    const drape = Math.sin(6*a+2*t) + .58*Math.sin(9*a-4*t+.4);
    const sag = Math.sin(a+.7)*.008 + Math.cos(3*a+t*3)*.014;
    const pleat = .027*drape*(1-t) + .019*Math.sin(a*3-t*7);
    const contact = .32*Math.abs(Math.sin(a))**6 + .38*t**6;
    const gather = Math.sin(a)**2;
    const seam = k===1 ? .7 : k===5 ? 1-.27*gather : 1;
    const pinch = (k===5 ? .022 : k===4 ? .01 : 0)*gather;
    return [1+w*(pleat-pinch),w*sag,seam*(1-contact+pleat*2.4)];
  },gap>0);
  if (gap) {
    turn(g, m.secondary, 0,0,0,.8, profile.map(([r,y]) => [Math.max(0,r-.019),y-.004]), 16);
    for (const s of sides) {
      cord(g, beach ? m.accent : m.silver, beach ? .012 : .007, profile.slice(0,-1).map(([r,y]) =>
        [s*r*Math.sin(gap),y,r*.8*Math.cos(gap)]), 12);
    }
  }
  if (!beach) {
    rib(g, hoodie ? m.primary : m.dark, waist-.031,width-.009,.061,.84);
    if (!hoodie) rib(g, m.accent, waist-.018,width-.005,.012,.84);
  }
  if (hoodie) {
    oval(g, m.primary, 0,1.094,-.15,.239,.149,.132, 14, 7);
    cord(g, m.primary, .052, [[-.036,1.125,.14],[-.172,1.183,.042],[-.159,1.193,-.147],
      [0,1.195,-.225],[.159,1.193,-.147],[.172,1.183,.042],[.036,1.125,.14]], 20);
    oval(g, m.primary, 0,.787,.188,.174,.097,.052, 14, 6);
    for (const s of sides) {
      cord(g, m.secondary,.009, [[s*.062,1.158,.167],[s*.072,1.054,.21],[s*.081,.962,.207]]);
      oval(g,m.silver,s*.081,.956,.207,.012,.021,.012);
      cord(g,m.secondary,.006, [[s*.093,.855,.212],[s*.13,.809,.222],[s*.154,.758,.206]]);
    }
  } else if (tech) {
    turn(g, m.dark, 0,0,0,.93, [[.136,1.103],[.173,1.14],[.176,1.217],[.164,1.23],[.096,1.216]]);
    rib(g, m.light,1.184,.178,.022,.93);
    cord(g, m.dark,.027, [[-.206,.796,.086],[-.124,.874,.175],[.07,1.027,.188],[.177,1.128,.098],[.176,1.139,-.071],[-.147,.838,-.158],[-.226,.79,0]], 20);
    const bag = group(g, 'sling', 0,.935,.206);
    bag.rotation.z = .44;
    turn(bag,m.dark,0,0,0,.31, [[0,-.084],[.132,-.082],[.159,-.055],[.159,.058],[.136,.083],[0,.084]], 14);
    cord(bag,m.light,.006,[[-.128,.032,.032],[0,.032,.051],[.128,.032,.032]], 8);
    oval(bag,m.silver,.107,.014,.043,.012,.024,.01);
    for (const s of sides) cord(g,m.light,.007,[[s*.18,.738,.126],[s*.2,.82,.124],[s*.195,.891,.11]]);
  } else if (beach) {
    for (const s of sides) {
      oval(g,m.primary,s*.112,1.104,.131,.048,.099,.024).rotation.z = s*.36;
      cord(g,m.silver,.005,[[s*.081,1.179,.072],[s*.056,1.119,.148],[0,1.03,.178]], 8);
      for (let i = 0; i < 3; i++) {
        oval(g,m.accent,s*.153,.772+i*.086,.158,.014,.033,.008).rotation.z = s*.61;
      }
    }
    oval(g,m.accent,0,1.014,.181,.022,.027,.011);
  } else {
    cord(g,m.dark,.031,[[-.05,1.116,.16],[-.138,1.174,.04],[0,1.182,-.134],[.138,1.174,.04],[.05,1.116,.16]], 18);
    oval(g,m.silver,-.039,1.068,.198,.015,.036,.009).rotation.z = -.17;
    const badge = group(g,'wing-badge',.119,1.021,.165);
    badge.rotation.y = .43;
    oval(badge,m.dark,0,0,0,.05,.05,.012, 12);
    oval(badge,m.accent,0,0,.009,.034,.034,.008);
    cord(badge,m.secondary,.008,[[-.021,0,.017],[0,-.012,.018],[.027,.017,.017]], 4);
    for (const s of sides) cord(g,m.dark,.009,[[s*.177,.783,.141],[s*.141,.87,.156]]);
  }
}

function limbs(arm, leg, m, s, { hoodie, tech, beach }) {
  const cuff = beach ? -.196 : -.379;
  const r = hoodie ? .118 : .103;
  if (beach) part(arm,m.skin,new THREE.CapsuleGeometry(.063,.171,3,9),0,-.291,0);
  const sleeve = [
    [.072,cuff],[r-.026,cuff*.953],[r-.004,cuff*.926],[r+.001,cuff*.856],
    [r-.011,cuff*.785],[r-.004,cuff*.736],[r-.003,cuff*.66],
    [r-.016,cuff*.58],[r-.007,cuff*.508],[r-.012,cuff*.43],
    [r,-.033],[r,.018],[r*.94,.061],[r*.62,.086],[0,.105],
  ];
  fitted(turn(arm,tech ? m.dark : m.primary,0,0,0,1,sleeve,16),sleeve.length,(k,a,y) => {
    const t = y/cuff;
    const w = Math.max(0,Math.min(1,(1-t)*6,(t+.1)*4));
    const p = a*s + t*1.5 + .14*s;
    const pinch = Math.sin(4*p+.9)*.04 + Math.cos(5*a-2*t)*.023;
    const rise = Math.cos(p*2+t*4)*.013+Math.sin(p)*.018;
    const side = Math.sin(a)*s, join = clamp((y+.115)/.225,0,1);
    const seam = k===4 || k===7 ? -.2 : k===1 ? -.24 : 0;
    const pit = Math.max(0,-side);
    const fall = -.027*side*join;
    return [1+w*pinch,w*rise*(beach?.4:1)+fall,1+w*pinch*2+seam-.47*pit**3,-.016*w,-s*.064*join**2];
  });
  rib(arm,m.secondary,cuff-.03,beach ? .098 : .079,.054);
  rib(arm,tech ? m.light : m.accent,cuff-.016,beach ? .102 : .083,.013);
  turn(arm,m.skin,0,-.458,.009,1.1,[
    [0,-.079],[.027,-.074],[.043,-.06],[.05,-.029],
    [.053,.009],[.046,.038],[.044,.054],[.047,.078],[0,.08],
  ],12).rotation.x=-.095;
  oval(arm,m.skin,-s*.043,-.459,.042,.029,.042,.029).rotation.z=-s*.26;

  // Hip pivot is at 0.69 m. Keep the outsole plane exact even with toe-out.
  const hem = beach ? .319 : tech ? .226 : .177;
  const pants = beach ? m.secondary : m.pants;
  const ankle = hoodie || beach ? .103 : .081;
  const knee = group(leg,'knee',0,-.31,0);
  const shin = group(knee,'shin',0,.31,0);
  // The two pieces follow their respective pivots but the drape
  // runs diagonally across the knee, above the overlap on the calf.
  const calf = [
    [.067,hem],[ankle-.004,hem+.012],[ankle+.012,hem+.026],
    [ankle+.014,hem+.041],[ankle+.003,hem+.053],[ankle+.012,hem+.069],
    [.096,.341],[.097,.382],[.082,.417],[.042,.44],[0,.451],
  ];
  const shorts=[[.082,hem],[ankle,hem+.01],[ankle+.006,.369],[ankle,.41],[0,.435]];
  const lower = beach ? shorts : calf;
  fitted(turn(shin,pants,0,-.69,0,1.12,lower,14),lower.length,(k,a,h)=>{
    const v = Math.min(1,(h-hem)*32), ripple = Math.sin(3*a+s+h*15);
    const back = Math.max(0,-Math.cos(a));
    const drag = Math.sin(a+.9*s)*.021 + ripple*.009;
    const shade = k===4&&!beach ? .76 : 1;
    return [1+.034*ripple,drag*v,shade*(k<2?.68:1)-.22*back*(h>.33),-.009*v];
  });
  const thigh = [
    [0,.302],[.087,.326],[.099,.353],[.102,.381],[.099,.393],
    [.109,.412],[.104,.437],[.114,.47],[.117,.549],[.121,.673],[.096,.728],[0,.75],
  ];
  fitted(turn(leg,pants,0,-.69,0,1.12,thigh,14),thigh.length,(k,a,h)=>{
    const weight=Math.max(0,1-Math.abs(h-.403)*7);
    const back=Math.max(0,-Math.cos(a));
    const fold=Math.sin(2*a+s+.7*h)*.012+Math.sin(a-.6*s)*.023;
    return [1+.027*Math.sin(4*a-h*8),fold*weight,(k===4?1-back*.34:1)-.23*(h>.64),-.009*weight];
  });
  rib(shin,beach ? m.primary : m.dark,hem-.719,ankle,.048,1.1);
  if (beach) rib(shin,m.skin,-.566,.068,.225);
  if (!beach && !hoodie) {
    oval(leg,m.dark,s*.106,-.205,0,.032,.092,.096);
    cord(leg,tech ? m.light : m.primary,.008,[[s*.126,-.178,-.066],[s*.14,-.178,0],[s*.126,-.178,.066]]);
  }
  const shoe = group(shin,'sneaker',0,-.69,0);
  shoe.rotation.y = s*.078;
  const sole = tech ? .079 : hoodie || beach ? .044 : .061;
  const top = tech ? .221 : .154;
  turn(shoe,tech ? m.dark : m.cream,0,0,.047,1.54,[
    [0,0],[.091,0],[.11,.012],[.112,sole-.012],[.106,sole],[0,sole],
  ]);
  rib(shoe,tech ? m.light : m.accent,.006,.115,.025,1.54).position.z = .047;
  turn(shoe,hoodie || beach ? m.primary : m.secondary,0,sole,.044,1.53,[
    [.106,-.006],[.105,.023],[.091,.049],[.074,.062],[0,.067],
  ]);
  turn(shoe,tech ? m.dark : m.cream,0,0,-.008,1.17,[
    [.098,sole],[.097,sole+.035],[.083,top],[.06,top+.006],
  ], 10);
  oval(shoe,m.primary,0,sole+.067,.079,.055,.064,.029).rotation.x = -.46;
  for (let i=0; i<3; i++) {
    const y = sole+.086-i*.016;
    const z = .099+i*.012;
    cord(shoe,m.cream,.006,[[-.043,y,z-.01],[0,y+.003,z+.005],[.043,y,z-.01]], 4);
  }
  cord(shoe,tech ? m.light : m.accent,.011,[[s*.087,sole+.035,-.047],[s*.105,sole+.017,.047],[s*.091,sole+.029,.105]]);
  return knee;
}

function releaseGeometry(g) {
  const geometries = new Set();
  g.traverse(o => { if (o.geometry) geometries.add(o.geometry); });
  for (const geometry of geometries) geometry.dispose();
  g.clear();
}

export function buildHumanAvatar(config = {}) {
  const root = group(null,'human-street-avatar');
  const body = group(root,'human-body-root');
  const upper = group(body,'upper-body');
  const head = group(upper,'head',0,1.452,0);
  const hair = group(head,'hair-and-headwear');
  const coat = group(upper,'outerwear');
  const arms = sides.map(s => group(upper,'arm',s*.266,1.04,0));
  const legs = sides.map(s => group(body,'leg',s*.124,.69,0));
  const knees = [];
  const palette = { ...HUMAN_PALETTES[0] };
  let paletteIndex = 0;
  let style, headwear;
  let visualMode = (config.mode ?? config.visualMode) === 'holo' ? 'holo' : 'solid';
  let pose = config.pose === 'seated' ? 'seated' : 'standing';
  let phase = 0, time = 0, disposed = false;
  let handBusy = false;

  function vinyl(baseColor, roughness = .62, metalness = .02, sssWarmth = .025) {
    return createStylizedCharMaterial({
      baseColor, roughness, metalness, sssWarmth,
      clearcoat: roughness > .58 ? .015 : .16, rimStrength: .025, bounceWarmth: .012,
    });
  }
  const cloth = (color,roughness=.84) => new THREE.MeshStandardMaterial({
    color, roughness, map:twill(), vertexColors:true,
  });
  const m = {
    primary: cloth(palette.primary,.72), secondary: cloth(palette.secondary),
    accent: cloth(palette.accent,.61), skin: vinyl(palette.skin,.66,.01,.038),
    hair: cloth(palette.hair,.57), pants: cloth('#384153'), dark: cloth('#212839'),
    silver: vinyl('#efdbc0',.29,.69), cream: vinyl('#fff7e9',.76),
    rose: vinyl('#eb917e'), ink: vinyl('#271925',.19),
    shade: vinyl('#273041',.14,.33),
    lens: new THREE.MeshStandardMaterial({ color: '#53dbe7', transparent: true, opacity: .32, depthWrite: false, roughness: .14 }),
    light: new THREE.MeshStandardMaterial({ color: palette.accent, emissive: palette.accent, emissiveIntensity: .58 }),
    glint: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  };
  const originals = new Map();
  for (const mat of Object.values(m)) {
    const base = { color: mat.color.clone(), emissiveNode: mat.emissiveNode,
      opacity: mat.opacity, transparent: mat.transparent, depthWrite: mat.depthWrite,
      intensity: mat.emissiveIntensity };
    originals.set(mat,base);
  }
  const ring = part(root,new THREE.MeshBasicMaterial({
    color: '#3be8ff', transparent: true, opacity: .4, side: THREE.DoubleSide, depthWrite: false,
  }),new THREE.RingGeometry(.46,.56,36),0,.06,0);
  ring.name = 'human-holo-ring';
  ring.material.userData.noWeather = true;
  ring.rotation.x = -halfPi;
  const tint = new THREE.Color('#4be8ff');

  function shadows(g) {
    g.traverse(o => { if (o.isMesh) o.castShadow = visualMode === 'solid' && o.material !== m.lens; });
  }
  function paint() {
    const holo = visualMode === 'holo';
    ring.visible = holo;
    for (const [mat,base] of originals) {
      mat.color.copy(base.color);
      if (holo) mat.color.lerp(tint,.62);
      if (mat.emissive) {
        if (mat.isNodeMaterial) mat.emissiveNode = holo ? null : base.emissiveNode;
        mat.emissive.set(holo ? '#2ad8f0' : mat === m.light ? palette.accent : 0);
        mat.emissiveIntensity = holo ? .65 : base.intensity;
      }
      const transparent = holo || base.transparent;
      if (mat.transparent !== transparent) mat.needsUpdate = true;
      mat.transparent = transparent;
      mat.opacity = holo ? .36 : base.opacity;
      mat.depthWrite = !holo && base.depthWrite;
      mat.userData.noWeather = holo || mat === m.light || mat === m.lens;
    }
  }

  function setPalette(value) {
    if (typeof value === 'string') {
      const index = HUMAN_PALETTES.findIndex(p => p.id === value);
      if (index < 0) return { ...palette };
      paletteIndex = index;
      Object.assign(palette,HUMAN_PALETTES[index]);
    } else if (value && typeof value === 'object') {
      palette.id = typeof value.id === 'string' ? value.id : 'custom';
      palette.name = typeof value.name === 'string' ? value.name : 'Custom';
      for (const key of ['primary','secondary','accent','skin','hair']) {
        const color = value[key];
        if (Number.isFinite(color)) palette[key] = color;
        else if (typeof color === 'string' && /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(color.trim())) palette[key] = color.trim();
      }
    } else return { ...palette };
    for (const key of ['primary','secondary','accent','skin','hair']) originals.get(m[key]).color.set(palette[key]);
    originals.get(m.light).color.set(palette.accent);
    paint();
    return { ...palette };
  }

  function setHeadwear(id) {
    if (!disposed && id !== headwear && HUMAN_HEADWEAR.includes(id)) {
      releaseGeometry(hair);
      dressHead(hair,m,id);
      shadows(hair);
      headwear = id;
    }
    return headwear;
  }

  function setStyle(id) {
    if (!disposed && id !== style && HUMAN_STYLES.some(item => item.id === id)) {
      const cut = { hoodie: id === 'hoodie_chill', tech: id === 'techwear_neon', beach: id === 'coastal_resort' };
      hips.material = cut.beach ? m.secondary : m.pants;
      for (const g of [coat,...arms,...legs]) releaseGeometry(g);
      jacket(coat,m,cut);
      sides.forEach((s,i) => { knees[i] = limbs(arms[i],legs[i],m,s,cut); });
      shadows(body);
      style = id;
    }
    return style;
  }

  function rest() {
    const seated = pose === 'seated';
    const sit = pose === 'sit', lie = pose === 'lie', lean = pose === 'lean';
    body.rotation.x = lie ? -halfPi : lean ? -.22 : 0;
    body.position.set(0, seated ? -.42 : sit ? -.565 : lie ? .19 : 0, lie ? .69 : 0);
    upper.position.set(0, 0, 0);
    upper.rotation.set(0, 0, 0);
    head.rotation.set(0,0,0);
    ring.rotation.z = 0;
    ring.material.opacity = .4;
    for (let i=0; i<2; i++) {
      legs[i].rotation.x = seated ? -1.61 : sit ? -1.48 : lean && i ? -.18 : 0;
      knees[i].rotation.x = seated ? 1.4 : sit ? 1.38 : lean && i ? .4 : 0;
      arms[i].rotation.set(seated ? -1.19 : sit ? -.73 : 0,0,sides[i]*(seated ? -.12 : .148));
    }
  }

  // Keep the trailing foot on the pavement while the leading knee comes
  // through the opening. Bend from the pelvis, not the rig origin.
  const down = new THREE.Vector3(0,-1,0), toHandle = new THREE.Quaternion();
  function mount({ t, side, seated, stride, grip, pull, brace, squat }) {
    const ramp = (a,b) => THREE.MathUtils.smoothstep(t,a,b);
    const duck = ramp(.38,.56) - ramp(.66,.86);
    const bend = .27 * pull + .31 * duck;
    const yaw = side * (-.13 * pull - .16 * duck);
    const swing = Math.sin(t * Math.PI * 7) * stride * (1 - ramp(.18,.33));
    body.position.y = -.42 * seated + .036 * Math.abs(swing) - .047 * pull - .156 * squat;
    upper.rotation.set(bend, yaw, side * .54 * duck, 'YXZ');
    upper.position.set(0,.69,0).applyQuaternion(upper.quaternion).multiplyScalar(-1);
    upper.position.y += .69;
    for (let i=0; i<2; i++) {
      const s = sides[i], outer = s === side;
      const fold = outer ? ramp(.57,.79) : ramp(.4,.63);
      const tuck = outer ? ramp(.54,.67) - ramp(.68,.81) : ramp(.39,.54) - ramp(.57,.7);
      const reach = outer ? pull : duck;
      legs[i].rotation.x = -1.61 * fold - .27 * tuck - .23 * pull - s * swing * .62;
      knees[i].rotation.x = 1.4 * fold + .79 * tuck + .46 * pull + Math.max(0,s * swing) * .48;
      arms[i].rotation.x = -1.19 * seated - reach * (1.19 - seated) + s * swing * .45;
      arms[i].rotation.z = s * (.148 - .268 * seated + (outer ? .55 : .08) * duck);
      if (outer && (pull || brace)) {
        const aim = upper.worldToLocal(grip).sub(arms[i].position).normalize();
        arms[i].quaternion.slerp(toHandle.setFromUnitVectors(down, aim), Math.min(1, pull * 1.5 + brace));
      }
    }
  }

  // Both play-mode's (dt, elapsed, options) and the wardrobe's (dt, options).
  function update(dt = 0, elapsed, options = {}) {
    if (elapsed && typeof elapsed === 'object') options = elapsed;
    handBusy = !!(options.holding || options.reaching);
    animate(dt, elapsed, options);
    if (pose === 'sit' && Number.isFinite(options.counterHeight)) {
      // Pitch at the waist and bring the palms to the nearest reachable height.
      upper.rotation.x = .112;
      const pitch = -Math.acos(clamp((.408 - options.counterHeight) / .458, -.7, .32));
      for (const arm of arms) arm.rotation.set(pitch - upper.rotation.x, 0, 0);
    }
    if (options.holding) arms[0].rotation.set(pose === 'sit' ? -1.69 : -1.33,0,-.16);
    else if (options.reaching && !options.reducedMotion) arms[0].rotation.x = -.79;
  }
  function animate(dt, elapsed, options) {
    time = typeof elapsed === 'number' ? elapsed : options.time ?? time + dt;
    const reduced = options.reducedMotion ?? globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    rest();
    if (reduced) return;
    if (visualMode === 'holo') {
      body.position.y += Math.sin(time*2.1)*.05;
      ring.rotation.z = time*.65;
      ring.material.opacity += .06*Math.sin(time*2.8);
      return;
    }
    if (pose !== 'standing') return;
    if (options.boarding) return mount(options.boarding);
    if (options.airborne) {
      const rise = clamp((options.vy ?? 0) / 12, -1, 1);
      upper.rotation.y = .19;
      for (let i = 0; i < 2; i++) {
        const leading = sides[i] === 1;
        legs[i].rotation.x = leading ? -.83 : -.21;
        knees[i].rotation.x = leading ? .74 : .56;
        arms[i].rotation.x = leading ? .32 : -.67;
        arms[i].rotation.z += sides[i] * (.53 - rise * .23);
      }
      return;
    }
    const speed = options.moving === false ? 0 : Math.abs(options.speed ?? (options.moving ? 3 : 0));
    if (speed < .15) {
      const breath=Math.sin(time*2.45+.26*Math.sin(time*.89));
      upper.position.y = breath*.005;
      // Shift at the shoulders without skating the feet or displacing
      // any carried item. Ease back to the walk pose at the speed gate.
      if (!options.holding && !options.reaching) {
        const weight=(1-speed/.15), sway=Math.sin(.94*time+.62*Math.sin(time*1.46));
        upper.rotation.z = weight*.012*sway;
        upper.rotation.y = weight*.036*Math.sin(time*.87);
        head.rotation.y = weight*(.139*sway+.027*breath);
        head.rotation.x = weight*(.066+.084*Math.sin(time*1.32+.8));
        arms[0].rotation.x = weight*(-.13+.04*breath);
        arms[1].rotation.x = weight*(.064+.045*sway);
      }
      return;
    }
    phase += dt*clamp(speed*1.45,4,14);
    const swing = Math.sin(phase)*clamp(speed/8,.25,.72);
    upper.rotation.y = swing*.14;
    body.position.y = Math.abs(Math.cos(phase))*.045;
    for (let i=0; i<2; i++) {
      legs[i].rotation.x = -sides[i]*swing;
      arms[i].rotation.x = sides[i]*swing*.75;
    }
  }

  sculptFace(head,m);
  part(upper,m.skin,new THREE.CapsuleGeometry(.079,.121,3,12),0,1.21,0);
  const hips = oval(body,m.pants,0,.672,0,.231,.102,.135,14,6);
  const preset = HUMAN_PALETTES.find(p => p.id === config.paletteId);
  if (config.random) setPalette(HUMAN_PALETTES[Math.floor(Math.random()*HUMAN_PALETTES.length)].id);
  else setPalette(preset?.id ?? config.palette ?? palette.id);
  paletteIndex = Math.max(0,HUMAN_PALETTES.findIndex(p => p.id === palette.id));
  setHeadwear(config.headwear) ?? setHeadwear('cap');
  setStyle(config.style ?? config.styleId) ?? setStyle(HUMAN_STYLES[0].id);
  rest();

  const api = {
    setPalette, setHeadwear, setStyle, update,
    freeHand() { return handBusy ? null : arms[0]; },
    socket(kind) { return kind === 'wear' ? head : kind === 'control' ? arms[1] : arms[0]; },
    cyclePalette() {
      return setPalette(HUMAN_PALETTES[(paletteIndex+1)%HUMAN_PALETTES.length].id);
    },
    randomizePalette() {
      const offset = 1 + Math.floor(Math.random()*(HUMAN_PALETTES.length-1));
      return setPalette(HUMAN_PALETTES[(paletteIndex+offset)%HUMAN_PALETTES.length].id);
    },
    cycleStyle() {
      const index = HUMAN_STYLES.findIndex(item => item.id === style);
      return setStyle(HUMAN_STYLES[(index+1)%HUMAN_STYLES.length].id);
    },
    setVisualMode(value) {
      const next = value === 'holo' ? 'holo' : 'solid';
      if (next !== visualMode) {
        visualMode = next;
        paint();
        shadows(body);
        rest();
      }
      return visualMode;
    },
    setPose(value) {
      const next = ['seated','sit','lie','lean'].includes(value) ? value : 'standing';
      if (next !== pose) {
        pose = next;
        rest();
      }
      return pose;
    },
    getConfig() {
      return { paletteId: palette.id, palette: { ...palette }, headwear, style, visualMode, pose };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      releaseGeometry(root);
      for (const mat of originals.keys()) mat.dispose();
      originals.clear();
      ring.material.dispose();
    },
  };
  root.userData.avatarKind = 'human';
  root.userData.avatarApi = api;
  root.userData.dispose = api.dispose;
  return root;
}
