import * as THREE from 'three';
import { lifeNode } from './life-state.js';
import { label } from './life-menu.js';

function frameOf(group, p, rotation) {
  const position = group.localToWorld(new THREE.Vector3(...p));
  const orientation = group.getWorldQuaternion(new THREE.Quaternion());
  if (rotation) orientation.multiply(new THREE.Quaternion().setFromEuler(
    new THREE.Euler(...rotation.map(THREE.MathUtils.degToRad))));
  return {position,orientation};
}

export function seatTransform(rec, grip) {
  return {...frameOf(rec.group,grip.p,grip.r),pose:grip.pose,nodeId:rec.json.id};
}

// A folded enamel card reads from either side of a bench. It describes the
// seat, never the visitor or their actions. Both faces use the same print.
function printSeatCard(canvas, text) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#a65825';
  ctx.fillRect(0,0,512,288);
  ctx.fillStyle = '#e3ab54';
  ctx.fillRect(2,3,508,282);
  ctx.fillStyle = '#fff1ca';
  ctx.fillRect(10,13,492,260);
  ctx.strokeStyle = '#995022';
  ctx.lineWidth = 3;
  ctx.strokeRect(24,28,464,230);
  // Use the same closed mark at a distance and the menu's words up close.
  ctx.fillStyle = '#c2371f';
  ctx.beginPath();
  ctx.arc(256,86,49,0,Math.PI*2);
  ctx.fill();
  for (const x of [81,330]) {
    ctx.fillRect(x,87,101,4);
    ctx.fillRect(x+22,99,57,3);
  }
  ctx.fillStyle = '#fff8e8';
  ctx.fillRect(223,76,66,20);
  ctx.fillStyle = '#162f2f';
  ctx.font = 'bold 76px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text,256,195,428);
}

function seatCards(runtime,scene,play,seatVisible) {
  const max = 12, slope = .43, h = .244;
  const face = new THREE.Object3D(), matrix = new THREE.Matrix4();
  const sides = [0,Math.PI].map(yaw=>{
    face.rotation.set(-slope,yaw,0,'YXZ');
    face.position.set(0,.004+h*Math.cos(slope)/2, Math.cos(yaw)*h*Math.sin(slope)/2);
    face.updateMatrix();
    return face.matrix.clone();
  });
  const position = new THREE.Vector3(), orientation = new THREE.Quaternion(), scale = new THREE.Vector3();
  let cards, caption, text, pending = [];
  function create() {
    const paper = document.createElement('canvas');
    paper.width = 512;
    paper.height = 288;
    const map = new THREE.CanvasTexture(paper);
    map.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.MeshStandardMaterial({map,roughness:.49,metalness:.08,
      emissiveMap:map,emissive:0xffffff,emissiveIntensity:.18});
    const geo = new THREE.BoxGeometry(.434,h,.012);
    const uv = geo.getAttribute('uv');
    // The folds and the inside use only the brass trim.
    for (let i=0;i<uv.count;i++) if (geo.attributes.normal.getZ(i)<.9) uv.setXY(i,.005,.5);
    cards = new THREE.InstancedMesh(geo,material,max*2);
    cards.name = 'occupied-seat-cards';
    cards.raycast = () => {};
    cards.castShadow = cards.receiveShadow = true;
    cards.frustumCulled = false;
    cards.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(cards);
  }
  function set(items) {
    pending = [];
    if (cards) cards.visible = false;
    if (!items.length) return;
    text = label('life-taken');
    const {x,y,z} = play.getState();
    for (const {nodeId,grip} of items) {
      const rec = runtime.nodes.get(nodeId);
      if (!rec?.group || grip.pose!=='sit') continue;
      const {position:p} = seatTransform(rec,grip);
      const distance = Math.hypot(p.x-x,p.y-y,p.z-z);
      const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...grip.r.map(THREE.MathUtils.degToRad)));
      pending.push({nodeId,grip,rec,json:rec.json,rotation,distance});
    }
    pending.sort((a,b)=>a.distance-b.distance);
  }
  function tick() {
    if (!pending.length) return;
    if (cards) cards.visible = false;
    if (play.getMode() === 'build') return;
    const player = play.getState();
    let count = 0;
    for (const {nodeId,rec,grip,json,rotation} of pending) {
      if (runtime.nodes.get(nodeId)!==rec || rec.json!==json || !rec.group.visible || json.overrides?.visible === false) continue;
      if (seatVisible?.(nodeId, grip.id)) continue;
      rec.group.localToWorld(position.fromArray(grip.p));
      if (Math.hypot(position.x-player.x,position.y-player.y,position.z-player.z)>12) continue;
      if (!cards) create();
      rec.group.getWorldQuaternion(orientation).multiply(rotation);
      rec.group.getWorldScale(scale);
      scale.setScalar(Math.min(1,Math.abs(scale.x),Math.abs(scale.z)));
      matrix.compose(position,orientation,scale);
      for (const side of sides) cards.setMatrixAt(count++,face.matrix.multiplyMatrices(matrix,side));
      if (count === max*2) break;
    }
    if (!count) return;
    if (caption !== text) {
      caption = text;
      printSeatCard(cards.material.map.image,text);
      cards.material.map.needsUpdate = true;
    }
    cards.instanceMatrix.needsUpdate = true;
    cards.count = count;
    cards.visible = true;
  }
  function dispose() {
    pending = [];
    if (!cards) return;
    cards.removeFromParent();
    cards.dispose();
    cards.geometry.dispose();
    cards.material.map.dispose();
    cards.material.dispose();
  }
  return {set,tick,dispose};
}

export function handTransform(avatar, group, grip) {
  const wear = grip.pose === 'wear';
  const joint = avatar.userData.avatarApi.socket(grip.pose);
  const p = joint.localToWorld(new THREE.Vector3(...(wear ? [0,.255,0] : [0,-.49,.04])));
  const q = (wear ? joint : avatar).getWorldQuaternion(new THREE.Quaternion());
  q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(...grip.r.map(THREE.MathUtils.degToRad))).invert());
  p.sub(new THREE.Vector3(...grip.p).multiply(group.scale).applyQuaternion(q));
  group.position.copy(p);
  group.quaternion.copy(q);
}

export function displayPlan(nodes, rows, equipped, now) {
  const plan = new Map();
  for (const row of rows.values()) {
    const item = row.item;
    if (!item || (item.loanUntil && item.loanUntil <= now)) continue;
    const json = lifeNode(nodes,row);
    if (!json || json.kind !== 'box' || json.params?.haven !== undefined || json.parent || json.overrides?.visible === false) continue;
    if (item.held && row.nodeId === equipped?.id) {
      const grip = row.grips.find(g=>g.pose === equipped.pose);
      if (grip) plan.set(row.nodeId,{json,grip});
    } else if (item.slot?.until > now && item.location === 'slot') {
      const host = rows.get(item.slot.nodeId);
      const slot = host?.slots.find(s=>s.id === item.slot.slotId);
      const index = slot?.contents.findIndex(c=>c.nodeId === row.nodeId && c.until === item.slot.until);
      if (index >= 0 && nodes.has(host.nodeId) && lifeNode(nodes,host)) {
        plan.set(row.nodeId,{json,host:host.nodeId,slot,index});
      }
    }
  }
  return plan;
}

// A second SceneRuntime owns only the currently shown instances. This keeps
// the original transforms, attribution, materials and serialized scene intact.
export function mountLifeScene({runtime, scene, play, serverNow, seatVisible}) {
  const occupied = seatCards(runtime,scene,play,seatVisible);
  const root = new THREE.Group();
  scene.add(root);
  const mobile = new Map();
  runtime.mobileLights = mobile;
  const models = new runtime.constructor(root,{env:runtime.env});
  models.setQuality(runtime.qualityPreset);
  const hidden = new Set();
  let plan = new Map(), revision = '', loading = Promise.resolve(), disposed = false, slotView;
  const box = new THREE.BoxGeometry(1,1,1);
  const frame = new THREE.LineSegments(new THREE.EdgesGeometry(box),
    new THREE.LineDashedMaterial({color:0xadefd6,dashSize:.12,gapSize:.07,transparent:true,opacity:.9,depthWrite:false}));
  box.dispose();
  frame.computeLineDistances();
  frame.visible = false;
  scene.add(frame);

  function showSlot(nodeId,slot,blocked) {
    slotView = slot && {nodeId,slot};
    frame.material.color.setHex(blocked ? 0xffb85c : 0xadefd6);
    frame.material.gapSize = blocked ? .11 : .045;
    if (!slot) frame.visible = false;
  }

  // Only the temporary in-hand copy scales back towards its actual grip.
  // Keep its existing material and restore its scale before reuse.
  let collection;
  function collect(id) {
    const group = models.nodes.get(id)?.group;
    if (!plan.get(id)?.grip || !group?.visible || !root.visible || play.getMode()!=='walk'
        || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    collection = {group,scale:group.scale.clone(),start:performance.now()};
  }
  function cancelCollection() {
    if (collection) collection.group.scale.copy(collection.scale);
    collection = null;
  }

  function sync(rows, equipped, pending) {
    if (collection) {
      if (!equipped && !pending) {
        collection.rows = rows;
        return;
      }
      cancelCollection();
    }
    for (const [id,rec] of runtime.nodes) {
      const portable = rec.json.meta?.grips?.some(g=>g.pose === 'hold' || g.pose === 'wear');
      if (!portable && !hidden.has(id)) continue;
      const row = rows.get(id);
      const hide = portable && !(row && lifeNode(runtime.nodes,row) && row.item?.location === 'home');
      if (!!hide !== hidden.has(id) || (hide && rec.group.visible)) {
        if (hide) hidden.add(id);
        else hidden.delete(id);
        rec.group.visible = !hide;
        play.markNodeDirty(id);
      }
    }
    const next = displayPlan(runtime.nodes,rows,equipped,serverNow());
    const held = next.get(equipped?.id)?.grip;
    play.setLifeHands(held?.pose === 'hold',pending);
    plan = next;
    const signature = JSON.stringify([...plan].map(([id,x])=>[id,x.json]));
    if (signature === revision) return;
    revision = signature;
    root.visible = false;
    mobile.clear();
    const nodes = [...plan].map(([id,{json}])=>({
      id,kind:'box',params:json.params,transform:{s:json.transform.s},overrides:{...json.overrides,motion:null},
    }));
    loading = loading.then(async () => {
      if (signature !== revision || disposed) return;
      await models.apply({nodes});
      if (signature !== revision || disposed) return;
      for (const [id,{json}] of plan) {
        const group = models.nodes.get(id)?.group;
        const source = json.params.pack?.materials.reduce((m,n)=>(n.emit||0)>(m?.emit||0)?n:m,null);
        if (source?.emit >= 1 && group) {
          mobile.set(id,{group,color:source.color,height:json.params.size[1]*.4,intensity:Math.min(1.6,source.emit*.62)});
        }
      }
      root.visible = true;
    }).catch(error=>{ console.warn('Life model unavailable',error); revision = ''; });
  }

  function tick() {
    occupied.tick();
    if (collection) {
      const t = Math.min(1,(performance.now()-collection.start)/360);
      if (t < 1) collection.group.scale.copy(collection.scale).multiplyScalar(1-t*t*(3-2*t));
      else {
        const rows = collection.rows;
        cancelCollection();
        if (rows) sync(rows,null,false);
      }
    }
    const host = slotView && runtime.nodes.get(slotView.nodeId);
    frame.visible = !!host;
    if (host) {
      const {slot} = slotView;
      const [x,y,z] = slot.p;
      const anchor = frameOf(host.group,[x,y+slot.size[1]/2,z]);
      frame.position.copy(anchor.position);
      frame.quaternion.copy(anchor.orientation);
      host.group.getWorldScale(frame.scale).multiply(new THREE.Vector3(...slot.size));
    }
    if (!root.visible || !plan.size) return;
    const avatar = play.getHumanAvatar();
    for (const [id, {grip,host,slot,index}] of plan) {
      const group = models.nodes.get(id)?.group;
      if (!group) continue;
      if (grip) {
        group.visible = play.getMode() === 'walk' && avatar.visible;
        if (group.visible) handTransform(avatar,group,grip);
      } else {
        const rec = runtime.nodes.get(host);
        group.visible = !!rec && rec.group.visible;
        if (!group.visible) continue;
        const [x,y,z] = slot.p;
        const spacing = slot.size[0] / slot.contents.length;
        const anchor = frameOf(rec.group,[x+(index+.5-slot.contents.length/2)*spacing,y,z]);
        group.position.copy(anchor.position);
        group.quaternion.copy(anchor.orientation);
      }
    }
  }
  function dispose() {
    disposed = true;
    occupied.dispose();
    cancelCollection();
    mobile.clear();
    if (runtime.mobileLights === mobile) delete runtime.mobileLights;
    for (const id of hidden) {
      const rec = runtime.nodes.get(id);
      if (rec) {rec.group.visible = true;play.markNodeDirty(id);}
    }
    loading.then(()=>models.apply({nodes:[]}));
    root.removeFromParent();
    frame.removeFromParent();
    frame.geometry.dispose();
    frame.material.dispose();
    play.setRestSeat(null);
    play.setLifeHands(false);
  }
  return {collect,cancelCollection,sync,tick,showSlot,dispose,setTakenSeats:occupied.set};
}
