// A replaceable producer. These are ordinary, separately addressable public nodes.
// Users can author a single lot with any compatible client. No engine imports.
import { HAVEN_CAPABILITIES as kit } from './wishdesk-contract.mjs';

const titles={
  "world": {
    "zh-CN": "月湾",
    "en": "Moon Bay",
    "ja": "月の入り江"
  },
  "bay_bench": {
    "zh-CN": "铜木长椅",
    "en": "Timber & Brass Bench",
    "ja": "木と真鍮のベンチ"
  },
  "bay_lantern": {
    "zh-CN": "海蓝玻璃提灯",
    "en": "Teal Glass Lantern",
    "ja": "海色のガラスランタン"
  },
  "moon_terrace": {
    "zh-CN": "月光露台",
    "en": "Moonlit Terrace",
    "ja": "月あかりのテラス"
  },
  "bay_p_0_0": {
    "zh-CN": "海岸漫步道",
    "en": "Seaside Promenade",
    "ja": "海辺のプロムナード"
  },
  "bay_p_-1_-1": {
    "zh-CN": "珊瑚咖啡屋",
    "en": "Coral Cafe",
    "ja": "さんごカフェ"
  },
  "bay_p_1_-1": {
    "zh-CN": "鲜果拱廊",
    "en": "Juice Veranda",
    "ja": "ジュースのアーチ通り"
  },
  "bay_p_0_-2": {
    "zh-CN": "白帆码头",
    "en": "Sailboat Pier",
    "ja": "白帆の桟橋"
  },
  "bay_p_1_-2": {
    "zh-CN": "礁石灯塔",
    "en": "Reef Lighthouse",
    "ja": "沖の灯台"
  },
  "bay_p_-1_0": {
    "zh-CN": "薄荷伞桌",
    "en": "Mint Parasol Table",
    "ja": "ミント傘のテーブル"
  }
};
export const harborName=titles.world;
const letter={
  "approach": [
    8,
    -8,
    3.141592653589793
  ],
  "titleI18n": {
    "en": "Borrowed Sky",
    "zh-CN": "借你一小片天",
    "ja": "空のおすそわけ"
  },
  "machine": {
    "labels": {
      "seed": {
        "zh-CN": "新芽待天",
        "en": "Sprout waiting",
        "ja": "お天気待ち"
      },
      "sun": {
        "zh-CN": "一轮暖阳",
        "en": "Warm sun",
        "ja": "おひさま"
      },
      "rain": {
        "zh-CN": "一阵小雨",
        "en": "Soft rain",
        "ja": "やさしい雨"
      },
      "gold": {
        "zh-CN": "金盏花开",
        "en": "Marigold bloom",
        "ja": "金色の花"
      },
      "blue": {
        "zh-CN": "蓝铃花开",
        "en": "Bluebell bloom",
        "ja": "青い花"
      },
      "send_sun": {
        "zh-CN": "寄一片晴",
        "en": "Send sun",
        "ja": "晴れを贈る"
      },
      "send_rain": {
        "zh-CN": "寄一场雨",
        "en": "Send rain",
        "ja": "雨を贈る"
      },
      "grow_gold": {
        "zh-CN": "种朵金盏花",
        "en": "Grow marigold",
        "ja": "金色の花を咲かせる"
      },
      "grow_blue": {
        "zh-CN": "种朵蓝铃花",
        "en": "Grow bluebell",
        "ja": "青い花を咲かせる"
      }
    },
    "initial": "seed",
    "states": [
      {
        "id": "seed",
        "visual": "seed",
        "on": {
          "send_sun": "sun",
          "send_rain": "rain"
        }
      },
      {
        "id": "sun",
        "visual": "sun",
        "on": {
          "grow_gold": "gold"
        }
      },
      {
        "id": "rain",
        "visual": "rain",
        "on": {
          "grow_blue": "blue"
        }
      },
      {
        "id": "gold",
        "visual": "gold",
        "on": {
          "send_sun": "sun",
          "send_rain": "rain"
        }
      },
      {
        "id": "blue",
        "visual": "blue",
        "on": {
          "send_sun": "sun",
          "send_rain": "rain"
        }
      }
    ]
  },
  "behaviors": [
    {
      "type": "proximity_bubble",
      "radius": 8,
      "text": "Send sun or rain for the next passerby. Sky already waiting? Grow a flower in return.",
      "textI18n": {
        "zh-CN": "给下一位寄一片晴或一场雨。头顶已有天气？种朵花当作回礼吧。",
        "en": "Send sun or rain for the next passerby. Sky already waiting? Grow a flower in return.",
        "ja": "次の人へ晴れか雨を贈ろう。空が届いていたら、お礼に花を咲かせてね。"
      }
    }
  ]
};
const seq=(n,f)=>Array.from({length:n},(_,i)=>f(i)),pi=Math.PI;
const at=(x=0,y=0,z=0,scale=1,yaw=0)=>({p:[x,y,z],scale,yaw});
const paint=(color,emit=.19,metalness=.035)=>({color,emit,metalness,roughness:.42,clearcoat:.34});
const honey=paint('#ffe89d',1.55);

export function harborLots() {
  const lots=new Map();
  function add(id,p,kind,params,meta={},yaw=0){
    const [x,,z]=p, gx=Math.floor(x/16),gz=Math.floor(z/16),parcelId='p_'+gx+'_'+gz;
    if(!lots.has(parcelId))lots.set(parcelId,{gx,gz,ops:[]});
    const workId='bay_'+parcelId;
    const titleI18n=meta.titleI18n||titles[id]||titles[workId]||titles.moon_terrace;
    lots.get(parcelId).ops.push({op:'add',node:{id,kind,transform:{p,r:[0,yaw,0],s:[1,1,1]},
      params,name:titleI18n.en,meta:{workId,parcelId,titleI18n,...meta}}});
  }
  function put(kind,id,p,seed,scale=1,yaw=0,tint='#ffffff',meta={}){
    const size=kit.components[kind].size.map((n,i)=>+(n*(Array.isArray(scale)?scale[i]:scale)).toFixed(4));
    add(id,p,'box',{size,haven:{kind,seed,tint}},meta,yaw);
  }
  const quay=(i,j,seed=0)=>put('quay','shore_'+i+'_'+j,[8+16*i,0,8+16*j],seed);
  const grove=(id,x,z,seed,s=1,y=4)=>put('grove','tree_'+id,[x,y,z],seed,s);
  const flowers=(id,x,z,seed,s=1,y=4)=>put('garden','flowers_'+id,[x,y,z],seed,s);
  const stone=(id,gx,gz,seed,v=1,y=0)=>put('crag','cliff_'+id,[8+16*gx,y,8+16*gz],seed,[1.12,v,1.12]);
  const colors=['#537466','#923d2b','#b78352','#36606c','#7f5033','#77818d'];
  // North court. The hearth keeps its state across visits. Spare space in
  // front of the workbench is left free for an owner's own creation.
  quay(0,-1,5);
  put('lodge','hearth',[8,4,-8],4931,1,0,'#8c553c');
  put('relic','orrery',[8,4.06,-10.3],24,1,0,'#64f4ff',letter);
  flowers('verge',3.55,-3.38,836,1.05);
  flowers('path',12.54,-3.27,719,1.12);
  // The crossing has stone voussoirs, rails, and a non-flat walking surface.
  put('bridge','crossing',[8,0,8],9);
  quay(0,1,8);
  put('basin','sound',[6.4,4,23],103,1,0,'#e7ffff');
  grove('cedar',3.5,25.48,127,.682);
  grove('lean',12.46,26.8,264,.68);
  flowers('spring',4.05,19.28,726,1.31);
  flowers('fall',11.48,19.82,317,1.23);
  function pack(id,p,size,swatches,meta={},yaw=0) {
    const materials=swatches.map(m=>typeof m==='string'?paint(m):m);
    const parts=[];
    add(id,p,'box',{size,color:materials[0].color,pack:{format:'nc-assembly/1',materials,parts}},meta,yaw);
    const block=(slot,size,...copies)=>parts.push({form:'block',size,slot,copies});
    const rail=(slot,radius,points,...copies)=>parts.push({form:'rail',points,radius,slot,copies:copies.length?copies:[at()],segments:7});
    const lathe=(slot,segments,points,...copies)=>parts.push({form:'lathe',segments,points,slot,copies:copies.length?copies:[at()]});
    const oval=(slot,r,h,...copies)=>lathe(slot,10,seq(7,i=>[r*Math.sin(pi*i/6),-h*Math.cos(pi*i/6)]),...copies);
    return {block,rail,lathe,oval};
  }
  // Assembly origins lie on the floor. Each public life pose is in the host's local frame.
  {
    const {block,rail,lathe,oval}=pack('bay_bench',[3.21,4.0,20.88],[4.8,1.28,1.35],
      [paint('#432414',.03,.04),paint('#372b23',.02,.61)],{
        grips:[{id:'seat',pose:'sit',cap:1,p:[0,.518,.105],r:[0,0,0]}],
        slots:[{id:'saucer',p:[1.35,.828,0],size:[.57,.85,.57],max:1,accepts:['hold'],policy:'open'}],
      });
    block(0,[2.26,.079,.14],...seq(4,i=>at(0,.47,-.21+i*.16)));
    block(0,[2.26,.115,.086],...seq(3,i=>at(0,.695+i*.153,-.282-i*.032)));
    for (const side of [-.9,.9]) {
      rail(1,.062,[[side,.067,-.4],[side,.49,-.21],[side,1.08,-.36]]);
      rail(1,.055,[[side,.056,.36],[side,.48,.24],[side,.71,.24],[side,.75,-.3]]);
      oval(1,.078,.078,at(side,1.08,-.36));
      block(0,[.14,.08,.96],at(side,.04,0));
    }
    rail(0,.043,[[-1.13,1.06,-.36],[-.48,1.12,-.36],[0,1.15,-.36],[.48,1.12,-.36],[1.13,1.06,-.36]]);
    const legs=[at(1.35),at(2)];
    lathe(1,14,[[0,0],[.26,0],[.26,.05],[.18,.08],[.082,.16],[.061,.68],[.18,.73],[0,.73]],...legs);
    block(0,[1.35,.087,.64],at(1.675,.7665,0));
    lathe(1,20,[[0,.81],[.22,.81],[.245,.828],[0,.828]],...legs);
  }
  {
    const {lathe,rail}=pack('bay_lantern',[5.21,4.828,20.88],[.39,.72,.39],
      [paint('#235048',.24,.51),honey],{grips:[{id:'ring',pose:'hold',cap:1,p:[0,.674,0],r:[0,0,0]}]});
    lathe(0,14,[[0,0],[.149,0],[.17,.032],[.147,.077],[.107,.105],[0,.105]]);
    lathe(1,16,[[0,.09],[.1,.09],[.133,.14],[.133,.329],[.105,.38],[0,.38]]);
    lathe(0,14,[[0,.36],[.16,.36],[.174,.386],[.106,.46],[.058,.485],[.04,.512],[0,.512]]);
    rail(0,.012,seq(13,i=>[-.125*Math.cos(pi*i/12),.422+.254*Math.sin(pi*i/12),0]));
    rail(0,.01,[[0,.057,.119],[0,.16,.147],[0,.314,.147],[0,.409,.115]],...seq(5,i=>at(0,0,0,1,72*i)));
  }
  // Boat channel and a second quay, both accessible in reverse.
  put('boat','cutter',[22.86,1.3,7.9],121,.96,-13,'#854032');
  put('boat','tender',[-8.5,1.23,6.8],133,.74,54,'#5f7b7d');
  for(const i of [-1,1]) {
    const tag=i<0?'west':'east';
    quay(i,-1,5+i);
    put('house','shop_'+tag,[8+16*i,4,-8.6],i<0?33:821,1.32,i<0?8:-12,colors[i+2]);
    grove('shade_'+tag,8+16*i+5*i,-3.38,i<0?84:323,.53);
    flowers('cafe_'+tag,8+16*i,-1.76,721+i,.96);
    quay(i,1,8+i);
    put('house','inn_'+tag,[8+16*i,4,25.75],229+i,1.12,180,colors[i+1]);
    grove('grove_'+tag,8+16*i,19.55,i<0?131:250,i<0?.64:.705);
    flowers('lawn_'+tag,8+16*i,18,721+i);
  }
  for(const i of [-1,0,1]){
    quay(i,-2,3);
    put(i===1?'spire':'house','upper_'+(i+1),[8+16*i,4,-24],2123+i, i===1?[1.12,1.5,1.12]:1.22,12,colors[3-i]);
    grove('hill_'+i,8+16*i+5,-18.92,672+i,.56);
    flowers('hill_'+i,8+16*i-3,-18,44+i);
  }
  quay(0,2,3);
  put('spire','observatory',[8,4,40],78,1.2,180,colors[1]);
  grove('spire',3.7,36,326,.71);
  stone('w',-2,0,625,1.39);
  stone('nw',-2,-1,427,1.13);
  stone('sw',-2,1,880,1);
  stone('s',-1,2,981,.81);
  stone('se',1,2,355,.95);
  stone('e',2,-1,183,.83);
  stone('ne',2,-2,623,1.42);
  stone('n',1,-3,861,1.42);
  stone('north',-1,-3,821,1.3);
  stone('rock',3,1,98,.43);
  stone('island',4,0,947,1.03);
  stone('breakwater',2,2,127,.45,-.35);
  stone('skerry',-2,2,459,.51,-.22);
  stone('dawn',0,3,116,.72,-.15);
  return lots;
}

// Apply only to a newly generated second-edition map. Both items are plain
// nc-assembly/1, including the optical stack. No client-side ID substitution.
export function dressFurniture(lots) {
  const ops=lots.get('p_0_1').ops;
  function assembly(id,materials){
    const {params}=ops.find(({node})=>node.id===id).node;
    const parts=[];
    params.color=materials[0].color;
    params.pack={format:'nc-assembly/1',materials,parts};
    // Pin computed curves at sub-micron precision across JS math libraries.
    const quantize=(_,v)=>typeof v==='number'?Math.round(v*1e8)/1e8:v;
    const add=(slot,form,spec,copies)=>parts.push(JSON.parse(JSON.stringify(
      {form,slot,...spec,copies:copies.length?copies:[at()]},quantize)));
    const block=(slot,size,...copies)=>add(slot,'block',{size},copies);
    const rail=(slot,radius,points,...copies)=>add(slot,'rail',{radius,points,segments:6},copies);
    const lathe=(slot,segments,points,...copies)=>add(slot,'lathe',{points,segments},copies);
    return {block,rail,lathe};
  }
  {
    const {lathe,rail}=assembly('bay_lantern',[
      {color:'#335e54',metalness:.64,roughness:.39,clearcoat:.17},
      {color:'#f49845',emit:.58,roughness:.26,clearcoat:.8},
      {color:'#ffba5b',emit:1.16,roughness:.21,clearcoat:.92},
      {color:'#ffcf83',emit:2.54,roughness:.26,clearcoat:1,finish:'wick'},
      {color:'#bb8846',metalness:.82,roughness:.29},
      {color:'#473725',metalness:.76,roughness:.43},
    ]);
    // The handle's top coincides with the original portable grip. Spend
    // segments along the arch rather than around the thin wire section.
    rail(5,.0085,seq(27,i=>{
      const t=pi*i/26+.153*Math.sin(pi*i/13);
      return [-.139*Math.cos(t),.406+.268*Math.sin(t),0];
    }));
    lathe(0,14,[[0,0],[.153,0],[.17,.019],[.165,.034],[.119,.084],[.11,.108]]);
    lathe(0,14,[[.108,.356],[.17,.37],[.169,.388],[.05,.471],[.04,.511],[0,.511]]);
    lathe(5,12,[[.116,.08],[.137,.093],[.135,.11]],at(),at(0,.263));
    lathe(3,16,[[.11,.103],[.128,.154],[.133,.211],[.134,.252],[.127,.319],[.11,.366]]);
    rail(4,.006,[[0,.068,.127],[0,.151,.145],[0,.313,.145],[0,.391,.156]],
      ...seq(4,i=>at(0,0,0,1,90*i+28)));
  }
  {
    const {block,rail,lathe}=assembly('bay_bench',[
      {color:'#dab397',roughness:.8,clearcoat:.065,finish:'wood'},
      {color:'#46362a',metalness:.69,roughness:.49},
      {color:'#c59755',metalness:.76,roughness:.32},
      {color:'#d3e1d1',roughness:.23,clearcoat:.53},
      {color:'#57321e',roughness:.43,clearcoat:.18},
      {color:'#d0b885',roughness:.89},
    ]);
    const legs=[at(1.35),at(2)],sides=[at(-.9),at(.9)];
    block(0,[2.26,.079,.14],...seq(4,i=>at(0,.47,-.21+i*.16)));
    block(0,[2.26,.115,.086],...seq(3,i=>at(0,.695+i*.153,-.282-i*.032)));
    rail(1,.062,[[0,.067,-.4],[0,.49,-.21],[0,1.08,-.36]],...sides);
    rail(1,.055,[[0,.056,.36],[0,.48,.24],[0,.71,.24],[0,.75,-.3]],...sides);
    lathe(2,12,[[.049,1.028],[.068,1.061],[.064,1.103],[.048,1.136],[0,1.146]],
      at(-.9,0,-.36),at(.9,0,-.36));
    block(0,[.14,.08,.96],at(-.9,.04),at(.9,.04));
    rail(0,.043,seq(13,i=>[(i-6)*.188,1.15-.09*((i-6)/6)**2,-.36]));
    lathe(1,24,[[0,0],[.26,0],[.26,.05],[.18,.08],[.082,.16],[.061,.68],[.18,.73],[0,.73]],...legs);
    lathe(2,24,[[.069,.22],[.089,.231],[.085,.256],[.067,.268]],...legs);
    // Four joined boards with rounded lips, dark end grain and hand wear.
    block(0,[1.35,.087,.157],...seq(4,i=>at(1.675,.7665,-.24+i*.16)));
    rail(0,.007,[[1.004,.804,0],[2.344,.804,0]],...seq(8,i=>at(0,0,Math.floor(i/2)*.16-.24+(i%2?.073:-.073))));
    rail(4,.0023,[[0,0,0],[.21,.002,.001],[.49,-.002,0],[.68,0,0]],
      ...seq(9,i=>at(1.024+.31*(1+Math.sin(i*7)),.734+i*.008,.318,1-.05*(i%4))));
    rail(4,.002,[[0,0,0],[.08,0,.002],[.139,0,-.001],[.24,0,0]],
      ...seq(10,i=>at(1.014+.116*i,.809,.287-.061*i,.44+(i%3)*.14)));
    lathe(2,10,[[.008,0],[.007,.003],[0,.004]],...seq(8,i=>at(1.025+1.29*(i%2),.81,-.24+.16*Math.floor(i/2))));
    // Keep the open saucer's entire 57 cm square clear for other owners.
    lathe(1,36,[[0,.81],[.236,.81],[.243,.819],[.24,.825],[.21,.828],[0,.828]],...legs);
    lathe(2,36,[[.24,.82],[.243,.824],[.237,.828],[.227,.828]],...legs);
    // A used porcelain cup with a foot ring, flared rim and a tea meniscus.
    const cup=at(1.732,.811,.201);
    lathe(3,32,[[0,0],[.052,0],[.074,.006],[.081,.014],[.077,.016],[.049,.006],[0,.006]],cup);
    lathe(3,32,[[0,.006],[.031,.006],[.033,.013],[.045,.027],[.052,.087],
      [.054,.1],[.05,.101],[.047,.089],[.042,.038],[.029,.021],[0,.021]],cup);
    lathe(2,32,[[.053,.093],[.054,.097],[.055,.1],[.05,.102]],cup);
    lathe(4,32,[[.045,.055],[.042,.053],[0,.053]],cup);
    rail(3,.0065,seq(17,i=>[-.045-.031*Math.sin(pi*i/16),.06+.028*Math.cos(pi*i/16),0]),cup);
    // The folded ledger has a ruled spine and two skewed sheets sticking out.
    const book=at(2.263,.81,.219,1,-15);
    block(4,[.142,.014,.164],at(2.263,.817,.219,1,-15));
    block(5,[.137,.003,.154],at(2.264,.826,.221,1,-11),at(2.263,.829,.219,1,-17));
    rail(4,.003,[[-.066,.02,-.076],[-.066,.02,.076]],book);
    block(4,[.086,.002,.002],...seq(5,i=>at(2.277-i*.004,.831,.176+i*.014,1,-15)));
    rail(2,.004,seq(19,i=>[.021*Math.cos(pi*i/9),.026,.042+.018*Math.sin(pi*i/9)]),book);
    rail(2,.004,[[0,.026,.026],[-.015,.026,-.046]],book);
    block(2,[.017,.007,.006],at(2.267,.836,.177),at(2.266,.836,.188));
  }
  return lots;
}
