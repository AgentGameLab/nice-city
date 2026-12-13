// Standalone, replaceable world producer. Depends only on public creators' tools.
import {harborLots,harborName,dressFurniture} from '../../tools/harbor-recipe.mjs';
import {HAVEN_CAPABILITIES} from '../../tools/wishdesk-contract.mjs';
export {harborName};

const names={
  'bay_p_-1_-1': {"zh-CN":"暖炉茶肆","en":"Hearth Teahouse","ja":"暖炉の茶屋"},
  'bay_p_1_-1': {"zh-CN":"石拱市廊","en":"Stone Arcade","ja":"石アーチの市"},
  'bay_p_-1_0': {"zh-CN":"帆布木桌","en":"Sailcloth Table","ja":"帆布の卓"},
  'organ': {"zh-CN":"铜管潮琴","en":"Tide Organ","ja":"潮オルガン"},
  'beacon': {"zh-CN":"礁石灯塔","en":"Reef Lighthouse","ja":"沖の灯台"},
  'tideway': {"zh-CN":"下层石街","en":"Lower Street","ja":"下の石通り"},
  'ebb': {"zh-CN":"汐音","en":"Ebb Note","ja":"汐の音"},
  'swell': {"zh-CN":"澜音","en":"Swell Note","ja":"瀾の音"},
  'moon': {"zh-CN":"月音","en":"Moon Note","ja":"月の音"},
  'kindle': {"zh-CN":"点亮这盏灯","en":"Light this lantern","ja":"この灯りをともす"},

};

function organ() {
  const notes={quiet:'quiet',ebb:'low',swell:'mid',moon:'high'};
  return {
    initial:'quiet',
    chorus:{event:'kindle',goal:7},
    labels:Object.fromEntries([...Object.keys(notes),'kindle'].map(key=>[key,key==='quiet'?names.organ:names[key]])),
    states:Object.entries(notes).map(([id,visual])=>({id,visual,
      on:{ebb:'ebb',swell:'swell',moon:'moon',kindle:id}})),
  };
}

// The commons are environment, never an author or an implicit claim.
export function harborCommons() {
  const cells=[];
  for(let gz=-4;gz<=3;gz++)for(let gx=-4;gx<=2;gx++){
    if(gz===-4 && (gx===-4||gx===-3))continue;
    if(gz===0 && gx<=-2)continue; // Leave a navigable mouth to the west.
    if(gx<=-2 || gz<=-3 || gz===3 || (gz===2 && gx!==0) || (gz===-2 && gx===2))
      cells.push({gx,gz});
  }
  cells.push({gx:3,gz:-3});
  for(let gx=-1;gx<=2;gx++)cells.push({gx,gz:4});
  return {profile:'banks@1',deckM:4,cells};
}

export function openBanks(head) {
  const {commons}=head.template?.environment || {};
  if(commons?.profile!=='banks@1' || !Array.isArray(head.claimedParcels))return [];
  const taken=new Set(head.claimedParcels);
  return commons.cells.flatMap(({gx,gz})=>{
    const parcelId='p_'+gx+'_'+gz;
    return taken.has(parcelId)?[]:[{parcelId,gx,gz,center:[gx*16+8,commons.deckM,gz*16+8]}];
  });
}

export function moonLots(version=2) {
  const lots=harborLots();
  // Free the eastern channel for the crossing and reserve an unowned tidal lot
  // for the first settlers. Start from fresh public operations on every build.
  lots.delete('p_2_-1');
  const cutter=lots.get('p_1_0').ops.find(op=>op.node.id==='cutter');
  cutter.node.transform.p=[40,1.3,7.9];
  Object.assign(cutter.node.meta,{parcelId:'p_2_0',workId:'bay_p_2_0'});
  lots.set('p_2_0',{gx:2,gz:0,ops:[cutter]});
  lots.set('p_1_0',{gx:1,gz:0,ops:[]});
  const moves={
    tree_lean:[12.46,4,28.53],
    tree_grove_east:[28,4,19.55],
    flowers_lawn_east:[28.9,4,19.95],
    flowers_cafe_east:[20.8,4,-3.87],
  };
  for(const {ops} of lots.values()){
    for(let i=ops.length-1;i>=0;i--){
      const {node}=ops[i];
      if(['flowers_fall','flowers_path'].includes(node.id)){ ops.splice(i,1);continue; }
      if(Object.hasOwn(moves,node.id)) node.transform.p=moves[node.id];
      const label=names[node.meta.workId];
      if(label){node.name=label.en;node.meta.titleI18n=label}
    }
  }

  function add(kind,p,seed,tint,params={},meta={}) {
    const [x,,z]=p,parcelId='p_'+Math.floor(x/16)+'_'+Math.floor(z/16);
    const titleI18n=names[kind];
    const {size}=HAVEN_CAPABILITIES.components[kind];
    lots.get(parcelId).ops.push({op:'add',node:{
      id:'moon_'+kind,kind:'box',name:titleI18n.en,transform:{p},
      params:{size:[...size],haven:{kind,seed,tint,...params}},
      meta:{parcelId,workId:'bay_'+parcelId,titleI18n,...meta},
    }});
  }
  add('tideway',[24,0,8],820,'#637473');
  add('organ',[11,4,20],613,'#ab753b',{},
    {machine:organ(),approach:[11,22,Math.PI]});
  add('beacon',[13.94,4,-4.03],24,'#ce8839',{sourceWorkId:'bay_p_0_1'});
  if(version===2){
    dressFurniture(lots);
    lots.delete('p_-2_0');
    for(const {gx,gz} of harborCommons().cells){
      const key='p_'+gx+'_'+gz, lot=lots.get(key);
      if(!lot)continue;
      if(lot.ops.length!==1 || !lot.ops[0].node.id.startsWith('cliff_'))throw Error(key);
      lots.delete(key);
    }
  }else if(version!==1)throw RangeError('Unknown Moon Bay release');
  return structuredClone(lots);
}
