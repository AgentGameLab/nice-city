import { marketGoods } from './deliveries.js';
import { makeBanks } from './banks.js';
const shorelines=new WeakMap();
import * as T from 'three';
import { moonBearing } from './moon-sky.js';
import { skyImage, skyLighting, afterglow } from './daylight.js';
import { makeRanges, exposeRock } from './ranges.js';
import { makeTide } from './tide.js';
import { hearthSmoke } from './hearth-smoke.js';

const skyURL='/art-desk/assets/showcase/haven/atmosphere.hdr?v=a24bde75b46707fb';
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
  const yaw=-.997, moonDir=moonBearing(T);
  let daySky,nightSky;
  const rotation=scene.environmentRotation.clone();
  let reflection, prior=scene.environment;
  const emitters=new Map();
  // Two small, local HDR captures for nearby turned glass and its frame.
  // Sample the built neighbourhood once per address. No camera-aligned
  // reflection layers, and no permanent GPU cost per published lamp.
  const probes=[], interiors=[], jewels=[];
  const releaseProbe=probe=>{
    probe.item?.gem?.material.userData.bindChamber(null);
    for(const [m,gain] of probe.materials){
      m.envMap=null;m.envMapIntensity=gain;m.needsUpdate=true;
    }
    probe.materials.clear();
    probe.item=null;
  };
  function reflectLamps(night){
    if(tier!=='high'||!reflection||!env.renderer.initialized)return;
    const visible=candidates.filter(a=>a.score<81&&a.root.userData.detail&&a.root.visible&&
      a.root.children.some(o=>o.material?.userData.mantle)).slice(0,2);
    // One additional room sample for polished metal and glazed ceramics.
    // It stays above the real desk, so looking past the map picks up a
    // nearby mullion or bookcase instead of the unoccluded mountain sky.
    let close=null, radius=14**2;
    for(const room of interiors){
      const r=room.p.distanceToSquared(camera.position);
      if(r<radius&&room.root.visible&&room.root.parent?.visible){close=room;radius=r}
    }
    if(close)visible.push(close);
    let jewel=null;
    radius=8**2;
    for(const item of jewels){
      const r=item.p.distanceToSquared(camera.position);
      if(r<radius&&item.root.visible&&item.root.parent?.visible){jewel=item;radius=r}
    }
    if(jewel)visible.push(jewel);
    for(const probe of probes)if(probe.item&&(!visible.includes(probe.item)||probe.night!==night))releaseProbe(probe);
    const item=visible.find(a=>!probes.some(probe=>probe.item===a));
    if(!item)return;
    let probe=probes.find(p=>!p.item);
    if(!probe) {
      const map=new T.CubeRenderTarget(128,{type:T.HalfFloatType});
      probe={map,eye:new T.CubeCamera(.025,2400,map),materials:new Map()};
      probes.push(probe);
    }
    const renderer=env.renderer;
    const mrt=renderer.getMRT(),wet=tide.water.visible;
    probe.eye.position.copy(item.p);
    try {
      // Water uses a planar camera of its own. Exclude it from nested
      // passes and exclude the emitting object from its own radiance.
      if(item.gem)item.gem.visible=false;
      else if(!item.room)item.root.visible=false;
      tide.water.visible=false;
      renderer.setMRT(null);
      // Set the near plane outside the core, inside the moving collar.
      for(const eye of probe.eye.children){
        eye.near=item.gem?.069:.025;
        eye.updateProjectionMatrix();
      }
      probe.eye.update(renderer,scene);
    } finally {
      renderer.setMRT(mrt);
      if(item.gem)item.gem.visible=true;
      item.root.visible=true;
      tide.water.visible=wet;
    }
    probe.item=item;probe.night=night;
    if(item.gem){
      item.gem.material.userData.bindChamber(probe.map.texture);
      return;
    }
    const subjects=item.room?item.room:item.root.children;
    for(const o of subjects){
      const m=o.material;
      if(!m?.isMeshStandardMaterial||m.envMap)continue;
      probe.materials.set(m,m.envMapIntensity);
      m.envMap=probe.map.texture;
      m.envMapIntensity=item.room?1.65:1;
      m.needsUpdate=true;
    }
  }
  function restoreLamps(){
    for(const probe of probes)releaseProbe(probe);
    for(const [m,c] of emitters) {
      if(c)m.color.copy(c);
      else {
        m.emissiveIntensity=m.userData.wickIntensity;
        if(m.userData.mantle)m.userData.mantle.value=0;
        if(m.userData.drift)m.userData.drift.value=0;
      }
    }
    emitters.clear();
  }
  const sunDir=new T.Vector3(.63892,.61523,-.46181).normalize().applyAxisAngle(up,yaw);
  const tide=makeTide(quality.preset,sunDir,new T.Color(spec.tint));
  root.add(tide.water);
  const smoke=tier==='high'?hearthSmoke(T,root):null;
  const banks=moonBay?makeBanks(scene,tier,commons):null;
  if(banks)shorelines.set(runtime,banks);
  const datum=origin.y-2.6;
  const passageStage={datum,arrival:null,lanes:[],waveHeight:tide.waveHeight};
  env.passageStage=passageStage;
  root.position.set(origin.x,datum,origin.z);
  const sky=new T.Mesh(new T.SphereGeometry(1930,64,32),new T.MeshBasicMaterial({
    color:0x243447,side:T.BackSide,depthWrite:false,fog:false,
  }));
  sky.renderOrder=200;
  sky.rotation.y=yaw;
  sky.visible=true;
  scene.add(sky);
  const skyReady=fetch(skyURL,{signal}).then(r=>{
    if(!r.ok) throw Error('Sky map unavailable');
    return r.arrayBuffer();
  }).then(data=>{
    if(signal.aborted)return;
    sky.material.map=daySky=skyImage(T,new Uint8Array(data),1.29);
    if(tier!=='low')reflection=skyLighting(T,sky.material.map);
    sky.material.needsUpdate=true;
    sky.visible=true;
  }).catch(e=>{if(!signal.aborted)console.warn('Basin daylight fallback',e.message)});
  const goods=marketGoods(T,runtime,tier,signal);
  const ready=Promise.all([skyReady,banks?.settle(runtime,signal).catch(e=>{
    if(!signal.aborted)console.warn('Basin shore not loaded',e.message);
  }),goods.ready.catch(e=>{
    if(!signal.aborted)console.warn('Basin stock not loaded',e.message);
  }),exposeRock(ranges,spec.seed,tier,signal).catch(e=>{
    if(!signal.aborted){ranges.userData.scanError=e.message;console.warn('Basin cliffs unavailable',e.message);}
  })]);
  const count=tier==='low'?2:8;
  const bulbs=Array.from({length:count},()=>{
    const bulb=new T.PointLight(0xffb260,0,5,2);
    scene.add(bulb);
    return bulb;
  });
  if(tier==='high') {
    const key=bulbs[0];
    key.castShadow=true;
    key.shadow.mapSize.set(512,512);
    key.shadow.normalBias=.003;
    key.shadow.bias=-.00032;
    key.shadow.radius=2.4;
    key.shadow.camera.near=.112;
    key.shadow.autoUpdate=false;
  }
  let hulls=[], reactions=[], lastScan=-10, candidates=[],walked=false;
  let blank=null, surround=null;
  function syncBlankGround() {
    // Only suppress the stock blank-lot plane. A published ground carries
    // metadata and must keep its author's visibility even below the datum.
    const n=runtime.nodes.get('n_ground'), json=n?.json;
    const stock=json?.kind==='ground' && json.name==='空地' && !json.meta &&
      Object.keys(json.params||{}).length===0 && Object.keys(json.overrides||{}).length===0;
    const next=stock && passageStage.lanes.length ? n.content : null;
    if(blank!==next){
      if(blank)blank.visible=true;
      blank=next?.visible ? next : null;
      if(blank)blank.visible=false;
    }
    // The starter plane's flat extension lives outside the editable
    // hierarchy. At low tide it would otherwise dam the open channel.
    const ring=blank && runtime.lotSurface?.floor===blank ? runtime.lotSurface.surround : null;
    if(surround!==ring){
      if(surround)surround.visible=true;
      surround=ring?.visible ? ring : null;
      if(surround)surround.visible=false;
    }
  }
  function scan() {
    candidates=[];reactions=[];hulls=[];
    smoke?.clear();
    interiors.length=0;
    jewels.length=0;
    restoreLamps();
    passageStage.lanes=[];

    for(const node of runtime.nodes.values()){
      if(tier==='high' && node.content?.userData?.haven==='lodge' && node.group.visible){
        const root=node.content,p=root.localToWorld(new T.Vector3(-1.99,1.46,.12));
        const room=[];
        root.traverse(o=>{
          if(o.name==='lodge-brass'||o.name==='lodge-glaze')room.push(o);
        });
        if(room.length)interiors.push({root,p,room});
      }
      if(node.content?.userData?.passage)passageStage.lanes.push(node);
      if(tier==='high'&&node.content?.userData?.haven==='relic'&&node.group.visible){
        const root=node.content,gem=root.getObjectByName('relic-lit');
        if(gem?.material?.userData.bindChamber){
          const p=gem.localToWorld(new T.Vector3(0,1.36,0));
          jewels.push({root,gem,p});
        }
      }
      const waterline=node.content?.userData?.waterline;
      if(waterline){
        const start=node.content.localToWorld(new T.Vector3()).y;
        const scale=node.content.localToWorld(new T.Vector3(0,1,0)).y-start;
        hulls.push({waterline,start,scale});
      }
      const react=node.content?.userData?.react;
      if(react)reactions.push({react,workId:node.json.meta?.workId});
      node.content?.traverse?.(o=>{
        smoke?.attach(o);
        const m=o.material;
        if(m?.color && Number.isFinite(m.userData.dayGain))emitters.set(m,m.color.clone());
        else if(m?.userData?.wickIntensity)emitters.set(m,null);
      });
      const list=node.content?.userData?.lights;
      if(!list?.length||!node.group.visible)continue;
      for(const l of list) {
        const p=node.content.localToWorld(new T.Vector3(l.x,l.y,l.z));
        candidates.push({p,l,root:node.content,score:0});
      }
    }
    syncBlankGround();
    tide.survey(runtime,origin,datum,banks?.sync(runtime)||[]);
    lastScan=-10;
  }
  const prevFov=camera.fov;
  function refresh() {
    goods.refresh();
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
  let lastTick=-1, shadowMix=0;
  const slots=bulbs.map(()=>({item:null,gain:0}));
  function updateLights(t,night) {
    const initial=lastTick<0;
    for(const [m,c] of emitters) {
      if(c)m.color.copy(c).multiplyScalar(night?1:m.userData.dayGain);
      else {
        const a=t*8.23+m.color.g*17,b=t*5.1-m.color.b*19;
        const pulse=.61*Math.sin(a+.53*Math.cos(b))+.39*Math.cos(b*2.36);
        if(m.userData.mantle)m.userData.mantle.value=.74*pulse+.25*Math.sin(2.12*a+.87*Math.cos(b));
        if(m.userData.drift)m.userData.drift.value=.53*Math.cos(b*2.331+.739*Math.cos(2.93*a))+.32*Math.sin(a*1.549);
        m.emissiveIntensity=m.userData.wickIntensity*(night?1:.101)*(1+.081*pulse);
      }
    }
    for(const {l} of candidates)if(l.localGain)l.localGain.value=l.intensity*(night?1.05:l.dayGain);
    const dt=initial ? 1 : T.MathUtils.clamp(t-lastTick,0,.1);
    lastTick=t;
    if(t-lastScan>.12 || t<lastScan) {
      lastScan=t;
      for(const a of candidates){
        if(a.l.moving)a.p.set(a.l.x,a.l.y,a.l.z).applyMatrix4(a.root.matrixWorld);
        a.score=a.p.distanceToSquared(camera.position);
        const gain=a.l.intensity*(night?1.05:a.l.dayGain??.378)*(a.l.localGain?.22:1);
        a.projected=(2+a.score)/(.18+Math.sqrt(Math.max(0,gain)));
      }
      candidates.sort((a,b)=>a.projected-b.projected);
      for(let i=0;i<candidates.length;i++)candidates[i].wanted=i<slots.length;
      for(const slot of slots)if(slot.item && !candidates.includes(slot.item))slot.item.wanted=false;
    }
    // Assign the existing cube shadow to the largest close emitter.
    // Swap whole sockets, including ramp state, with the shadow fully
    // withdrawn. No extra point lights or intermediate light positions.
    const key=bulbs[0];
    if(key.castShadow){
      const nearest=candidates.find(a=>a.wanted&&a.score<48&&!a.l.moving&&!a.l.fixedShadow);
      const target=slots.findIndex(s=>s.item && s.item===nearest);
      const change=target>0 && (!slots[0].item?.wanted || slots[0].item.l.fixedShadow || slots[0].item.l.moving ||
        nearest.projected<slots[0].item.projected*.69);
      shadowMix=T.MathUtils.clamp(shadowMix+dt*(change?-4.2:3.4),0,1);
      if(change&&shadowMix===0)[slots[0],slots[target]]=[slots[target],slots[0]];
      const near=slots[0].item?.l.localGain?.259:.112;
      if(key.shadow.camera.near!==near){
        key.shadow.camera.near=near;
        key.shadow.camera.updateProjectionMatrix();
        key.shadow.needsUpdate=true;
      }
    }
    bulbs.forEach((b,i)=>{
      const slot=slots[i];
      if(!slot.item?.wanted){
        slot.gain=Math.max(0,slot.gain-1.71*dt);
        if(slot.gain===0){
          const free=a=>a.wanted && !slots.some(s=>s.item===a);
          // Reserve the cube for a stationary socket if one is available.
          // A boat can still use the last free bulb without casting a cube.
          slot.item=(b.castShadow&&candidates.find(a=>!a.l.moving&&free(a)))||candidates.find(free);
        }
      }
      const a=slot.item;
      if(!a){b.intensity=0;return}
      if(a.l.moving)a.p.set(a.l.x,a.l.y,a.l.z).applyMatrix4(a.root.matrixWorld);
      if(a.wanted)slot.gain=Math.min(1,slot.gain+dt*1.17);
      if(b.castShadow){
        b.shadow.intensity=a.l.moving||a.l.fixedShadow?0:shadowMix;
        if(!b.shadow.map||(!a.l.moving&&(!b.position.equals(a.p)||b.distance!==a.l.distance)))
          b.shadow.needsUpdate=true;
      }
      b.position.copy(a.p);
      b.color.set(a.l.color);
      b.distance=a.l.distance;
      // Replace the close lamp's unoccluded local diffuse with the
      // shadowed contribution. Retain some fill from the chimney.
      // Do not exchange a baked penumbra for a sharp cube shadow as the eye moves.
      const direct=b.castShadow && a.l.localGain && !a.l.fixedShadow ? shadowMix*slot.gain : 0;
      if(direct)a.l.localGain.value*=1-.527*direct;
      b.intensity=a.l.intensity*(a.l.fixedShadow?.112:a.l.localGain?.22+.56*direct:1)*(night?1.05:(a.l.dayGain??.378))*(.99+.015*Math.sin(t*3.2+i)+.017*Math.sin(t*6.3-i*.8))*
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

  const sunColor=new T.Color('#ffdfb4'),moonColor=new T.Color('#94b6ff');
  const mist=new T.Color('#b1c7d2'),nightFog=new T.Color('#263750');
  const white=new T.Color(1,1,1);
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
    env.follow(shadowTarget,63);
    s.autoUpdate=false;
    if(t>=nextShadow || t<nextShadow-.12) {
      s.needsUpdate=true;
      nextShadow=t+(playMode.inFirstPerson()?.116:.05);
    }
  }
  function react(t,signals) {
    if(!anchor.group.visible)return;
    // Use the approaching frame's wave phase before runtime.tick applies
    // the rig and hull transforms. Reflections sample this same instant.
    tide.t.value=t;
    for(const item of reactions)item.react(item.workId,signals,t,tide.waveHeight);
  }
  function tick(t, recording) {
    if(!anchor.group.visible)return;
    const night=env.cityTime?.night?1:0;
    const cloud=env.lastAtmo?.overcast||0;
    if(!recording&&playMode.inFirstPerson()&&camera.fov!==61){
      camera.fov=61;camera.updateProjectionMatrix();
    }
    env.sky.dome.visible=!sky.visible;
    sky.position.copy(camera.position);
    if(daySky){
      if(night && !nightSky)nightSky=afterglow(T,daySky,moonDir,yaw);
      sky.material.map=night?nightSky:daySky;
    }
    if(daySky)sky.material.color.copy(white).multiplyScalar(1-.44*cloud);
    env.hemi.color.set('#bdd4f1');
    env.hemi.groundColor.set('#cfac8b');
    if(reflection){
      if(scene.environment!==reflection)prior=scene.environment;
      scene.environment=reflection;
      scene.environmentRotation.set(0,yaw,0);
    }
    env.hemi.intensity=night?.276:reflection?.32:.62;
    scene.environmentIntensity=night?.157:reflection?.552:.45;
    env.sunDir=night?moonDir:sunDir;
    env.sun.intensity=(night?.52:6.9)*(1-cloud*.69);
    env.sun.color.copy(sunColor).lerp(moonColor,night);
    env.sun.shadow.radius=2.1;
    shadow(t);
    if(recording)env.sun.shadow.needsUpdate=true;
    env.renderer.toneMappingExposure=night?1.21:1.09;
    scene.fog.near=3;
    scene.fog.far=443-cloud*126;
    scene.fog.color.copy(mist).lerp(nightFog,night);
    tide.water.position.y=env.cityTime?.tideM||0;
    for(const {waterline,start,scale} of hulls)waterline((datum+tide.water.position.y-start)/scale);
    tide.t.value=t;
    tide.interact(camera.position,t);
    tide.illuminate(env.sun.intensity,env.sun.color,env.sunDir);
    smoke?.tick(t,night);
    updateLights(t,night);
    reflectLamps(night);
  }
  function dispose(){
    controller.abort();
    goods.dispose();
    restoreLamps();
    for(const probe of probes)probe.map.dispose();
    if(scene.environment===reflection)scene.environment=prior;
    scene.environmentRotation.copy(rotation);
    reflection?.dispose();
    if(env.passageStage===passageStage)delete env.passageStage;
    if(blank)blank.visible=true;
    if(surround)surround.visible=true;
    playMode.walkDeck(null);
    camera.fov=prevFov;camera.updateProjectionMatrix();
    scene.remove(sky,root,...bulbs);
    for(const bulb of bulbs)bulb.dispose();
    smoke?.dispose();
    tide.dispose();
    banks?.dispose();
    shorelines.delete(runtime);
    ranges.traverse(o=>{o.geometry?.dispose();o.material?.dispose()});
    nightSky?.dispose();daySky?.dispose();sky.material.dispose();sky.geometry.dispose();
    env.sky.dome.visible=true;
    env.sun.shadow.autoUpdate=true;
    env.apply(env.lastEnv);
  }
  const look={preset:'natural',saturation:.974,contrast:1,vignette:.16,coastal:true};
  return {react,tick,refresh,dispose,anchor,tier,ready,look};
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
