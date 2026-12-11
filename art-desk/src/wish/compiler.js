import { kinds, materials, times, weather, views, parameters } from './lexicon.js';

const digits = '零一二三四五六七八九';
function number(text) {
  if (/^[+-]?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if (text==='个'||text==='两') return text==='个'?1:2;
  if (text.length===1&&digits.includes(text)) return digits.indexOf(text);
  const match=/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(text);
  return match ? (match[1]?digits.indexOf(match[1]):1)*10+(match[2]?digits.indexOf(match[2]):0) : NaN;
}

export function compileWish(text, ctx = {}) {
  if (typeof text!=='string'||text.length>300) return null;
  const normalized=text.normalize('NFKC').trim().replace(/[。.!！?？]+$/u,'').trim();
  if (!normalized) return null;
  const clauses=normalized.split(/[,，；;、。\n]+|然后/u).map(clause=>clause.trim());
  if (clauses.length>12||clauses.some(clause=>!clause)) return null;
  const ops=[];
  const selection=ctx.selected;
  const used=new Set(ctx.ids??[]);
  let obstacles;
  let generated=0;
  function allocate() {
    let id;
    do { id=`n_l${(generated++).toString(36).padStart(5,'0')}`; } while(used.has(id));
    used.add(id);return id;
  }
  const add=(kind,name,parent,p)=>({op:'add',node:{id:allocate(),kind,name,parent,transform:{p,r:[0,0,0],s:[1,1,1]},params:{},overrides:{}}});
  for (const clause of clauses) {
    if (clause==='撤销'||clause==='重做') return clauses.length===1?{action:clause==='撤销'?'undo':'redo'}:null;
    const view=/^(?:切到|打开|开|查看)(\S+)$/u.exec(clause);
    if(view&&Object.hasOwn(views,view[1]))return clauses.length===1?{view:views[view[1]]}:null;
    const place=/^(?:这儿|这里)?(?:放置|放|立|摆)([0-9一二两三四五六七八九十]*)(?:个|座|件|瓶)?\s*(方尖碑|浑天仪|圆神庙|香水瓶|组合形体)$/u.exec(clause);
    if(place){
      const count=place[1]?number(place[1]):1;
      if(!Number.isInteger(count)||count<1||count>12) return null;
      const [kind,module]=kinds.get(place[2]);const label=place[2];
      const focus=ctx.hit?.point??ctx.focus;
      if(!Array.isArray(focus)||focus.length!==3||!focus.every(Number.isFinite))return null;
      const [x,y,z]=focus;
      const radius=module.footprint({});
      const step=Math.max(radius*2.2,ctx.spacing??0);
      const offsets=Array.from({length:count},(_,index)=>(index-(count-1)/2)*step);
      obstacles??=[...(ctx.getObstacles?.()??[])];
      let rowZ;
      for(let shift=0;shift<=8;shift++){
        const candidate=z+Math.ceil(shift/2)*(shift%2?step:-step);
        if(offsets.every(dx=>!obstacles.some(({min,max})=>
          x+dx+radius>min[0]&&x+dx-radius<max[0]&&candidate+radius>min[2]&&candidate-radius<max[2]
        ))){rowZ=candidate;break;}
      }
      if(rowZ===undefined)return null;
      const keepHit=rowZ===z&&ctx.hit?.point;
      const height=keepHit?y:ctx.groundY?.(x,rowZ)??ctx.focus?.[1]??y;
      if(!Number.isFinite(height))return null;
      const origin=height-.03,group=add('group',`${label} × ${count}`,null,[x,origin,rowZ]);
      ops.push(group);
      for(const dx of offsets){
        const floor=dx===0?height:ctx.groundY?.(x+dx,rowZ)??height;
        if(!Number.isFinite(floor))return null;
        ops.push(add(kind,label,group.node.id,[dx,floor-height,0]));
        obstacles.push({min:[x+dx-radius,0,rowZ-radius],max:[x+dx+radius,0,rowZ+radius]});
      }
      continue;
    }
    const material=/^换成\s*([^\s]+)$/u.exec(clause);
    if(material&&materials.has(material[1].toLowerCase())&&selection){ops.push({op:'set',id:selection.id,path:'overrides.pbrRecipe',value:materials.get(material[1].toLowerCase())});continue;}
    const time=/^改成\s*(\S+)$/u.exec(clause);
    if(time&&Object.hasOwn(times,time[1])){ops.push({op:'env',path:'time',value:times[time[1]]});continue;}
    const climate=time?.[1]??clause;
    if(Object.hasOwn(weather,climate)){ops.push({op:'env',path:'weather',value:weather[climate]});continue;}
    if(selection&&/^(删掉它|删除它)$/.test(clause)){ops.push({op:'remove',id:selection.id});continue;}
    const setting=/^([\p{Script=Han}]+?)\s*(?:调到|改成|为|[:=])?\s*([+-]?\d+(?:\.\d+)?|[零一二两三四五六七八九十]+)$/u.exec(clause);
    if(setting&&selection&&Object.hasOwn(parameters,setting[1])){
      const key=parameters[setting[1]],value=number(setting[2]);
      const schema=ctx.params?.find(param=>param.key===key&&param.type==='number');
      if(!schema||!Number.isFinite(value))return null;
      const clamped=Math.min(schema.max,Math.max(schema.min,schema.step===1?Math.round(value):value));
      ops.push({op:'set',id:selection.id,path:`params.${key}`,value:clamped});continue;
    }
    return null;
  }
  return { ops, label:`许愿：${normalized}`, reply:`已即时完成：${normalized}` };
}
