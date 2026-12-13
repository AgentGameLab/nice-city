import { makeBanks } from './banks.js';
const shorelines=new WeakMap();
import * as T from 'three';
import { skyImage } from './daylight.js';
import { makeRanges } from './ranges.js';
import { makeTide } from './tide.js';

const skyURL='/art-desk/assets/showcase/haven/atmosphere.hdr';
const up=new T.Vector3(0,1,0);

// An explicit visitor choice. A scene containing another author's marker alone
// cannot replace the sky. All coordinates, tint and terrain seeds are ordinary data.
export function mountBasin({ scene, env, camera, runtime, quality, anchor, canvas, playMode, resume, firstPerson, moonBay=false,commons }) {
  const root=new T.Group(), controller=new AbortController(), signal=controller.signal;
  const spec=anchor.json.params.haven;
  const origin=anchor.group.getWorldPosition(new T.Vector3());
  const tier=quality.preset.tier;
  const ranges=makeRanges(spec.seed,tier);
  root.name='Basin'; root.add(ranges); scene.add(root);
  const yaw=.59;
  const sunDir=new T.Vector3(.87,.385,.167).normalize().applyAxisAngle(up,yaw);
  const tide=makeTide(quality.preset,sunDir,new T.Color(spec.tint));
  root.add(tide.water);
  const banks=moonBay?makeBanks(scene,tier,commons):null;
  if(banks)shorelines.set(runtime,banks);
  const datum=origin.y-2.6;
  const passageStage={datum,arrival:null,lanes:[]};
  env.passageStage=passageStage;
  root.position.set(origin.x,datum,origin.z);
  const sky=new T.Mesh(new T.SphereGeometry(1930,64,32),new T.MeshBasicMaterial({
    side:T.BackSide,depthWrite:false,fog:false,
  }));
  sky.renderOrder=200;
  sky.rotation.y=yaw;
  sky.visible=false;
  scene.add(sky);
  const ready=fetch(skyURL,{signal}).then(r=>{
    if(!r.ok) throw Error('Sky map unavailable');
    return r.arrayBuffer();
  }).then(data=>{
    if(signal.aborted)return;
    sky.material.map=skyImage(T,new Uint8Array(data),1.23);
    sky.material.needsUpdate=true;
    sky.visible=true;
  }).catch(e=>{if(!signal.aborted)console.warn('Basin daylight fallback',e.message)});
  const count=tier==='low'?2:8;
  const bulbs=Array.from({length:count},()=>{
    const bulb=new T.PointLight(0xffb260,0,5,2);
    scene.add(bulb);
    return bulb;
  });
  let hulls=[], reactions=[], lastScan=-10, candidates=[],walked=false;
  let blank=null;
  function syncBlankGround() {
    // Only suppress the stock blank-lot plane. A published ground carries
    // metadata and must keep its author's visibility even below the datum.
    const n=runtime.nodes.get('n_ground'), json=n?.json;
    const stock=json?.kind==='ground' && json.name==='空地' && !json.meta &&
      Object.keys(json.params||{}).length===0 && Object.keys(json.overrides||{}).length===0;
    const next=stock && passageStage.lanes.length ? n.content : null;
    if(blank===next)return;
    if(blank)blank.visible=true;
    blank=next?.visible ? next : null;
    if(blank)blank.visible=false;
  }
  function scan() {
    candidates=[];reactions=[];hulls=[];
    passageStage.lanes=[];

    for(const node of runtime.nodes.values()){
      if(node.content?.userData?.passage)passageStage.lanes.push(node);
      const waterline=node.content?.userData?.waterline;
      if(waterline){
        const start=node.content.localToWorld(new T.Vector3()).y;
        const scale=node.content.localToWorld(new T.Vector3(0,1,0)).y-start;
        hulls.push({waterline,start,scale});
      }
      const react=node.content?.userData?.react;
      if(react)reactions.push({react,workId:node.json.meta?.workId});
      const list=node.content?.userData?.lights;
      if(!list?.length||!node.group.visible)continue;
      for(const l of list) {
        const p=node.content.localToWorld(new T.Vector3(l.x,l.y,l.z));
        candidates.push({p,l,score:0});
      }
    }
    syncBlankGround();
    tide.survey(runtime,origin,datum,banks?.sync(runtime)||[]);
    lastScan=-10;
  }
  const prevFov=camera.fov;
  function refresh() {
    scan();
    if(!walked){
      const front=anchor.group.getWorldQuaternion(new T.Quaternion());
      const arrive=new T.Vector3(1.6,0,3).applyQuaternion(front).add(origin);
      const forward=new T.Vector3(0,0,-1).applyQuaternion(front);
      const decks=(x,z)=>deckAt(runtime,x,z);
      passageStage.arrival={x:arrive.x,z:arrive.z,yaw:Math.atan2(forward.x,forward.z)};
      playMode.walkDeck(decks,resume ? null : passageStage.arrival);
      if(resume && !firstPerson)playMode.toggleEyes();
      walked=true;
    }
  }
  // Keep each socket in the same slot while it is in view. Fade a departing
  // light to zero before lending its slot to a new socket. The camera never
  // carries a lit point across the room when two candidates exchange rank.
  let lastTick=-1;
  const slots=bulbs.map(()=>({item:null,gain:0}));
  function updateLights(t,night) {
    const initial=lastTick<0;
    const dt=initial ? 1 : T.MathUtils.clamp(t-lastTick,0,.1);
    lastTick=t;
    if(t-lastScan>.12 || t<lastScan) {
      lastScan=t;
      for(const a of candidates)a.score=a.p.distanceToSquared(camera.position);
      candidates.sort((a,b)=>a.score-b.score);
      for(let i=0;i<candidates.length;i++)candidates[i].wanted=i<slots.length;
      for(const slot of slots)if(slot.item && !candidates.includes(slot.item))slot.item.wanted=false;
    }
    bulbs.forEach((b,i)=>{
      const slot=slots[i];
      if(!slot.item?.wanted){
        slot.gain=Math.max(0,slot.gain-2.4*dt);
        if(slot.gain===0){
          slot.item=candidates.find(a=>a.wanted && !slots.some(s=>s.item===a));
        }
      }
      const a=slot.item;
      if(!a){b.intensity=0;return}
      if(a.wanted)slot.gain=Math.min(1,slot.gain+dt*1.8);
      b.position.copy(a.p);
      b.color.set(a.l.color);
      b.distance=a.l.distance;
      b.intensity=a.l.intensity*(1+.3*night)*(.99+.015*Math.sin(t*3.2+i)+.017*Math.sin(t*6.3-i*.8))*
        T.MathUtils.smoothstep(slot.gain,0,1)*(1-T.MathUtils.smoothstep(a.score,196,676));
    });
  }
  let previous=null;
  canvas.addEventListener('pointerdown',e=>{
    if(!playMode.inFirstPerson()||e.button!==0)return;
    previous={x:e.clientX,y:e.clientY,id:e.pointerId};
    canvas.setPointerCapture(e.pointerId);
  },{signal});
  canvas.addEventListener('pointermove',e=>{
    if(previous?.id!==e.pointerId)return;
    playMode.panWalk(e.clientX-previous.x,e.clientY-previous.y);
    previous.x=e.clientX;previous.y=e.clientY;
  },{signal});
  canvas.addEventListener('lostpointercapture',()=>{previous=null},{signal});
  window.addEventListener('keydown',e=>{
    if(e.code==='KeyV'&&!e.repeat&&!e.ctrlKey&&!e.metaKey&&!e.altKey &&
      playMode.getMode()==='walk' && !e.target?.closest?.('input,textarea,select,dialog,[contenteditable]')){
      playMode.toggleEyes();
      if(!playMode.inFirstPerson()){camera.fov=prevFov;camera.updateProjectionMatrix()}
    }
  },{signal});

  const sunColor=new T.Color('#ffdeaf'),moonColor=new T.Color('#94b6ff');
  const mist=new T.Color('#8ab0d2'),nightFog=new T.Color('#28445f');
  const white=new T.Color(1,1,1),blue=new T.Color(.023,.054,.11);
  // Local, stationary shadow volume. Water and camera motion don't invalidate
  // the sun map. Move the centre in large steps, never slide it with the eye.
  const shadowTarget = new T.Vector3(Infinity,0,Infinity);
  let nextShadow=-1;
  function shadow(t) {
    const p=camera.position, s=env.sun.shadow;
    if(Math.abs(p.x-shadowTarget.x)>19 || Math.abs(p.z-shadowTarget.z)>19 ||
        Math.abs(p.y-shadowTarget.y)>30) {
      shadowTarget.set(Math.round(p.x/16)*16,Math.round(p.y/20)*20,Math.round(p.z/16)*16);
      s.needsUpdate=true;
    }
    env.follow(shadowTarget,85);
    s.autoUpdate=false;
    if(t>=nextShadow || t<nextShadow-.12) {
      s.needsUpdate=true;
      nextShadow=t+(playMode.inFirstPerson()?.116:.05);
    }
  }
  function tick(t, recording, signals) {
    if(!anchor.group.visible)return;
    const night=env.cityTime?.night?1:0;
    const cloud=env.lastAtmo?.overcast||0;
    if(!recording&&playMode.inFirstPerson()&&camera.fov!==61){
      camera.fov=61;camera.updateProjectionMatrix();
    }
    env.sky.dome.visible=!sky.visible;
    sky.position.copy(camera.position);
    sky.material.color.copy(white).lerp(blue,night).multiplyScalar(1-.44*cloud);
    env.hemi.color.set('#b4d2ff');
    env.hemi.groundColor.set('#bb9478');
    env.hemi.intensity=(1-night*.81)*.86;
    scene.environmentIntensity=night?.08:.33;
    if(night && moonBay){
      env.hemi.intensity=.29;
      scene.environmentIntensity=.15;
    }
    env.sunDir=sunDir;
    env.sun.intensity=(night?.63:6.75)*(1-cloud*.69);
    env.sun.color.copy(sunColor).lerp(moonColor,night);
    env.sun.shadow.radius=1.6;
    shadow(t);
    if(recording)env.sun.shadow.needsUpdate=true;
    env.renderer.toneMappingExposure=1;
    scene.fog.near=5;
    scene.fog.far=409-cloud*110;
    scene.fog.color.copy(mist).lerp(nightFog,night);
    tide.water.position.y=env.cityTime?.tideM||0;
    for(const {waterline,start,scale} of hulls)waterline((datum+tide.water.position.y-start)/scale);
    tide.t.value=t;
    tide.illuminate(env.sun.intensity,env.sun.color);
    for(const item of reactions)item.react(item.workId,signals,t);
    updateLights(t,night);
  }
  function dispose(){
    controller.abort();
    if(env.passageStage===passageStage)delete env.passageStage;
    if(blank)blank.visible=true;
    playMode.walkDeck(null);
    camera.fov=prevFov;camera.updateProjectionMatrix();
    scene.remove(sky,root,...bulbs);
    tide.dispose();
    banks?.dispose();
    shorelines.delete(runtime);
    ranges.traverse(o=>{o.geometry?.dispose();o.material?.dispose()});
    sky.material.map?.dispose();sky.material.dispose();sky.geometry.dispose();
    env.sky.dome.visible=true;
    env.sun.shadow.autoUpdate=true;
    env.apply(env.lastEnv);
  }
  const look={preset:'cool',saturation:.993,contrast:1.014,vignette:.214};
  return {tick,refresh,dispose,anchor,tier,ready,look};
}

// Only walkable components need a local-space query. Reindex once per revision.
const decks = new WeakMap();
export function indexDecks(runtime) {
  const entries=[];
  for (const n of runtime.nodes.values()) if(n.content?.userData.deck) entries.push(n);
  decks.set(runtime,entries);
}
const local=new T.Vector3();
export function deckAt(runtime,x,z) {
  let highest=shorelines.get(runtime)?.at(x,z)??null;
  for(const {content,group} of decks.get(runtime)||[]){
    const surface=content?.userData.deck;
    if(!surface || !group.visible)continue;
    local.set(x,0,z);
    content.worldToLocal(local);
    if(Math.abs(local.x)>surface.halfW+.001||Math.abs(local.z)>surface.halfD+.001)continue;
    if(surface.contains && !surface.contains(local.x,local.z))continue;
    local.y=surface.at(local.z);
    const y=content.localToWorld(local).y;
    if(highest===null||y>highest)highest=y;
  }
  return highest;
}
