import { localLamps } from './lamplight.js';
import { shelter } from './skylight.js';
import { HAVEN_CAPABILITIES } from '../../tools/wishdesk-contract.mjs';
import { buildArchitecture } from './architecture.js';
import { buildBotany } from './botany.js';
import { buildBridge, buildQuay, buildBoat, buildRelic, bridgeHeight, quayDeck } from './harbor.js';
import { createSurface } from './surfaces.js';
import { buildTideway } from './tideway-mesh.js';
import { buildResonance } from './resonance.js';

const builders = Object.freeze({
  house:buildArchitecture, lodge:buildArchitecture, spire:buildArchitecture,
  grove:buildBotany, crag:buildBotany, garden:buildBotany,
  bridge:buildBridge, quay:buildQuay, boat:buildBoat, relic:buildRelic, basin:buildRelic,
  tideway:buildTideway,
  organ:buildResonance, beacon:buildResonance,
});

// A recipe is data only. Keep the ground, hull and render transforms identical.
export function buildHaven(T,p) {
  const h=p.haven;
  if(!h || !Object.hasOwn(builders,h.kind)) throw Error('Unknown haven component');
  const shape=HAVEN_CAPABILITIES.components[h.kind].size;
  const g=builders[h.kind](T,h,createSurface(T));
  if(h.kind==='lodge'||h.kind==='house'||h.kind==='tideway')
    shelter(T,g,shape,h.kind==='lodge'?8:h.kind==='house'?4:3);
  if(['lodge','house','spire','bridge','tideway'].includes(h.kind))localLamps(T,g);
  const root=new T.Group();
  root.scale.set(...shape.map((v,i)=>p.size[i]/v));
  root.add(g);
  let elapsed=0;
  const animation=g.userData.havenTick;
  if(h.kind==='boat')root.userData.tick=dt=>animation(elapsed+=dt,true);
  else if(animation)root.userData.tick=dt=>animation(elapsed+=dt);
  const data=root.userData;
  data.lights=g.userData.lights||[];
  data.haven=h.kind;
  data.react=g.userData.react;
  data.waterline=g.userData.waterline;
  data.hulls=g.userData.colliders;
  if(g.userData.passage) {
    data.passage=g.userData.passage;
    data.deck=g.userData.deck;
  }else if(h.kind==='quay'||h.kind==='bridge'){
    const [w,,d]=shape;
    data.deck={halfW:w*.5,halfD:d*.5,at:h.kind==='bridge'?bridgeHeight:()=>4};
    if(h.kind==='quay') {
      data.hulls=[];
      data.deck.contains=(x,z)=>quayDeck(h.seed,x,z);
    }
  }else if(!data.hulls?.length && h.kind!=='garden')data.hulls=null;
  root.traverse(o=>{
    if(!o.isMesh)return;
    o.userData.noCastShadow=!o.castShadow;
    o.material.userData.managed=true;
  });
  return root;
}
