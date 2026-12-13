import { SILL, LAND, END, streetY, berth, seatHeight } from './tideway-mesh.js';

const duration=8, landing=END-.15;
const ease=t=>t*t*(3-2*t);
const prefersStill=()=>typeof matchMedia==='function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Traversal is local to a visitor, like walk mode. The published crossing is
// never moved, a trip does not write a node or award shared game progress.
export function mountPassage({runtime,playMode,env,camera}) {
  const p=camera.position.clone(),up=p.clone().set(0,1,0);
  let closed=false,elapsed=0,choice=null,ride=null;
  let clockReady=false,present=false;
  const still=prefersStill();
  const moored=new WeakMap();
  const valid=lane=>lane?.group.visible && lane.content?.userData.passage &&
    runtime.nodes.get(lane.json.id)===lane;
  const status=()=>({
    present, clockReady, near:!!(ride||choice), available:!!(!ride&&choice?.canBoard),
    aboard:!!ride, paused:!!ride?.paused, progress:ride?.progress??0,
    atShore:!!choice?.shore && !ride,
  });

  function land(lane,side) {
    if(!valid(lane))return false;
    const obj=lane.content;
    const forward=obj.localToWorld(p.set(0,0,side));
    const m=obj.matrixWorld.elements;
    const yaw=Math.atan2(forward.x-m[12],forward.z-m[14])-side*1.16;
    // Try the public quay, then the in-parcel dry lip. Never bypass colliders
    // or use a stale berth if another author has moved the crossing.
    for(const z of [END+1.25,landing]){
      for(const x of [0,-.64,.64]){
        const dest=obj.localToWorld(p.set(x,0,z*side));
        if(playMode.landOnDeck({x:dest.x,z:dest.z,yaw}))return true;
      }
    }
    return false;
  }
  function home(){
    if(closed)return false;
    if(ride)stop();
    choice=null;
    const arrival=env.passageStage?.arrival;
    return !!arrival && playMode.landOnDeck(arrival);
  }
  function stop(){
    ride=null;
    playMode.passageSeat(null);
  }
  function dock(){
    if(!ride)return false;
    const {lane,side,progress}=ride;
    const end=progress<.5?side:-side;
    moored.set(lane,end);
    stop();
    choice=null;
    return land(lane,end)||land(lane,-end)||home();
  }
  function pause(){
    if(!ride)return false;
    ride.paused=!ride.paused;
    return true;
  }
  function board(){
    if(closed||ride)return false;
    tick(0);
    if(!choice?.canBoard)return false;
    const {lane,side}=choice;
    const obj=lane.content, matrix=obj.matrixWorld.clone();
    const f=obj.localToWorld(p.set(0,0,-side)),e=matrix.elements;
    const yaw=Math.atan2(f.x-e[12],f.z-e[14]);
    const seat={position:p.clone(),orientation:camera.quaternion.clone().setFromAxisAngle(up,yaw),
      nodeId:lane.json.id,pose:'sit',passage:true,yaw:yaw-side*.34,leave:dock};
    ride={lane,side,progress:0,paused:false,seat,matrix};
    tick(0);
    return !!ride;
  }
  function tick(dt){
    if(closed)return;
    const stage=env.passageStage;
    const lanes=stage?.lanes||[];
    elapsed+=dt;
    present=false;
    choice=null;
    const tide=env.cityTime?.tideM;
    clockReady=!!stage&&Number.isFinite(tide);
    const water=stage?.datum+(clockReady?tide:0);
    const player=playMode.getState();
    if(ride && (!valid(ride.lane) || !lanes.includes(ride.lane) || player.mode!=='walk'))dock();
    if(!lanes.length)return;
    if(ride && !ride.paused)ride.progress=Math.min(1,ride.progress+dt/duration);
    let rescue=null;
    for(const lane of lanes){
      if(!valid(lane))continue;
      present=true;
      const obj=lane.content, passage=obj.userData.passage;
      const local=obj.worldToLocal(p.set(player.x,water,player.z));
      const {x,y:level,z}=local;
      const side=z>=0?1:-1, distance=Math.hypot(x,Math.max(0,Math.abs(z)-END));
      const wet=level>SILL+.00001, safe=level<LAND-.09;
      passage.setLevel(level);
      const here=ride?.lane===lane;
      if(here && (!wet||!safe||!clockReady||!obj.matrixWorld.equals(ride.matrix))){
        dock();
        continue;
      }
      if(!ride && player.mode==='walk' && distance<=3.2 && Math.abs(x)<=2.84){
        const surface=streetY(Math.min(END,Math.abs(z)));
        const floor=obj.matrixWorld.elements[13]+surface*obj.matrixWorld.elements[5];
        const shore=Math.abs(z)>=END-.46;
        if(Math.abs(player.y-floor)<.62 && (!choice||distance<choice.distance)){
          choice={lane,side,distance,shore,canBoard:wet&&safe&&clockReady&&player.grounded};
          moored.set(lane,side);
        }
        if(Math.abs(z)<END && Math.abs(x)<=1.22 && wet &&
            surface<level+.02 && player.y<water+.49)rescue={lane,side};
      }
      if(!passage.boat.visible)continue;
      const f=here ? ride.side*(1-2*ease(ride.progress)) : (moored.get(lane)||1);
      // Differentiate the trip's actual ease curve. Replaying or seeking
      // the same clock time cannot introduce a spurious velocity spike.
      const speed=here && !ride.paused ? -ride.side*12*ride.progress*(1-ride.progress)/duration : 0;
      passage.move(f*berth(level),elapsed,still,speed*berth(level),stage.waveHeight);
      if(here){
        const {seat}=ride;
        // This pose uses the same matrix and water sample as the actual mesh.
        passage.boat.localToWorld(seat.position.set(0,seatHeight,0));
        if(ride.progress>=1||!playMode.passageSeat(seat))dock();
      }
    }
    if(rescue && !ride){
      const {lane,side}=rescue;
      if(!land(lane,side)&&!land(lane,-side))home();
    }
  }
  function dispose(){
    if(ride)dock();
    closed=true;
    present=false;
    choice=null;
    clockReady=false;
  }
  return {tick,status,board,pause,dock,home,dispose};
}
