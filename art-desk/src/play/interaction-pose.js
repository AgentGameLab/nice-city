import * as THREE from 'three';

const ease = THREE.MathUtils.smoothstep;
const clamp = THREE.MathUtils.clamp;
const hand = new THREE.Vector3(0,-.458,.009).normalize();
const face = new THREE.Vector3(), axis = new THREE.Vector3(), palm = new THREE.Vector3();
const rotation = new THREE.Quaternion();

// Keep the switch flat in the supporting palm and both lights on their objects.
function makeControl(scene) {
  const control = new THREE.Group();
  control.name = 'hand-control';
  const shell = new THREE.MeshStandardMaterial({color:0x075159,roughness:.34,metalness:.12});
  const trim = new THREE.MeshStandardMaterial({color:0xffe9bc,roughness:.32,metalness:.22});
  const key = new THREE.MeshStandardMaterial({color:0xff3c12,roughness:.3});
  const lamp = new THREE.MeshBasicMaterial({color:0x43ffea,toneMapped:false});
  const add = (parent, geo, mat, x,y,z) => {
    const mesh = new THREE.Mesh(geo,mat);
    mesh.position.set(x,y,z);
    mesh.raycast = () => {};
    parent.add(mesh);
    return mesh;
  };
  const shape = new THREE.Shape();
  shape.moveTo(-.098,-.076).lineTo(.098,-.076).lineTo(.098,.076).lineTo(-.098,.076).closePath();
  const casing = (mat,y) => {
    const mesh = add(control,new THREE.ExtrudeGeometry(shape,{
      depth:.026,bevelSize:.042,bevelThickness:.023,bevelSegments:4,
    }),mat,-.081,y,-.053);
    mesh.rotation.x = -Math.PI/2;
  };
  casing(shell,-.041);
  casing(trim,-.015);
  const disc = (mat,r,h,y) => add(control,new THREE.CylinderGeometry(r,r,h,32),mat,-.152,y,-.065);
  disc(shell,.103,.026,.039);
  disc(lamp,.097,.026,.055);
  const button = disc(key,.076,.065,.094);
  button.name = 'push-button';
  const bezel = add(control,new THREE.TorusGeometry(.098,.014,8,40),lamp,-.152,.067,-.065);
  bezel.rotation.x = Math.PI/2;
  const stripe = add(control,new THREE.ExtrudeGeometry(shape,{
    depth:.012,bevelSize:.046,bevelThickness:.005,bevelSegments:2,
  }),lamp,-.081,-.02,-.053);
  stripe.rotation.x = -Math.PI/2;
  const answer = add(scene,new THREE.TorusGeometry(1,.05,8,56),lamp,0,0,0);
  answer.name = 'control-response';
  answer.rotation.x = Math.PI/2;
  scene.add(control);
  function hide() { control.visible = answer.visible = false; }
  hide();
  function apply(origin, frame, center, radius, age, reduced, weight, push) {
    control.position.copy(origin);
    control.quaternion.copy(frame);
    control.scale.setScalar(reduced ? 1 : Math.min(1,weight*1.8));
    control.visible = true;
    button.position.y = .094-.041*push;
    const lit = reduced || (age >= 128 && age < 950);
    lamp.color.setHex(lit ? 0x5effee : 0x11695e);
    answer.visible = lit;
    answer.position.copy(center);
    answer.position.y += .035;
    answer.scale.setScalar(radius * (reduced ? 1 : .83+.29*ease(age,128,430)));
  }
  function dispose() {
    control.traverse(obj => obj.geometry?.dispose());
    answer.geometry.dispose();
    for (const mat of [shell,trim,key,lamp]) mat.dispose();
    control.removeFromParent();
    answer.removeFromParent();
  }
  return {apply,hide,dispose};
}

// Pivot from each shoulder at the existing arm length. Resolve the supporting
// palm first, then bring the free hand down onto the button as it travels.
function swing(arm,x,y,z,weight) {
  rotation.setFromUnitVectors(hand,axis.set(x,y,z).normalize());
  arm.quaternion.slerp(rotation,weight);
}

export function createInteractionPoses(scene, runtime) {
  const controls = [];
  let used = 0;
  const target = new THREE.Vector3(), scale = new THREE.Vector3();
  function draw(root, nodeId, age, reduced) {
    if (!root || !(age >= 0 && age < 1250) || !root.visible) return;
    const rec = runtime.nodes.get(nodeId);
    if (!rec?.group?.visible || rec.json.overrides?.visible === false) return;
    const api = root.userData.avatarApi;
    const arm = api.socket('control');
    const upper = arm.parent;
    rec.group.getWorldPosition(target);
    rec.group.getWorldScale(scale);
    root.worldToLocal(face.copy(target));
    if (face.lengthSq() > 11*11) return;
    const weight = reduced ? 1 : ease(age+68,0,190) * (1-ease(age,910,1250));
    const push = reduced ? 1 : ease(age,85,200) * (1-ease(age,485,650));
    upper.rotation.y += clamp(Math.atan2(face.x,face.z),-1.15,1.15)*weight*.62;
    const free = api.freeHand();
    // Follow the idle wrist above the actual worktop. At a tall surface
    // the other arm cannot reach over the cap without stretching.
    const rise = axis.copy(hand).applyQuaternion(arm.quaternion).y;
    if (free && rise < .17) {
      upper.position.y += Math.max(0,.458*rise)*weight;
      swing(arm,-.16,.008,.43,weight);
      const lift = reduced ? 0 : 1-ease(age,64,208) + ease(age,485,745);
      swing(free,.22-.17*lift,.253-.041*push+.063*lift,.365-.042*lift,weight);
    } else {
      const y = clamp(rise,.39,.88)+.075*(1-push);
      swing(arm,.22,y,Math.sqrt(1-.22*.22-y*y),weight);
    }
    arm.localToWorld(palm.set(0,-.458,.009));
    upper.getWorldQuaternion(rotation);
    palm.add(axis.set(0,.067,0).applyQuaternion(rotation));
    const size = rec.json.params?.size;
    const span = Array.isArray(size) ? Math.max(size[0]*scale.x,size[2]*scale.z) : NaN;
    const radius = Number.isFinite(span) ? clamp(span*.56,.16,.78) : .3;
    const tool = controls[used] ??= makeControl(scene);
    tool.apply(palm,rotation,target,radius,age,reduced,weight,push);
    used++;
  }
  return {
    begin() { used = 0; },
    draw,
    end() { for (let i=used; i<controls.length; i++) controls[i].hide(); },
    dispose() { for (const tool of controls) tool.dispose(); controls.length = 0; },
  };
}
