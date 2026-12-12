import * as THREE from 'three';
import { lifeNode } from './life-state.js';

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
export function mountLifeScene({runtime, scene, play, serverNow}) {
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
  return {collect,cancelCollection,sync,tick,showSlot,dispose};
}
