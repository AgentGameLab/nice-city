// One durable, private subscription per human account and work. No feed ranking.
export function createFollows({state,alerts,hasLiveWorkNodes,nowMs,schedulePersist,assertWorldAccess,UgcError,onWrite}) {
  const byWork=new Map(),byViewer=new Map(),accounts=new Map(),rows=state.workFollows;
  const pair=(a,b)=>JSON.stringify([a,b]);
  function index(row,key,add) {
    for (const [map,id] of [[byWork,pair(row.worldSlug,row.workId)],[byViewer,pair(row.worldSlug,row.uid)],[accounts,row.uid]]) {
      const list=map.get(id)??new Set();
      if(add){list.add(key);map.set(id,list);}
      else{list.delete(key);if(!list.size)map.delete(id);}
    }
  }
  for(const [key,row] of rows)index(row,key,true);
  function follow({worldSlug,workId,principal,following,email=false}) {
    if(principal?.kind!=='human')throw new UgcError(403,'HUMAN_REQUIRED','Human account required.');
    const world=assertWorldAccess(worldSlug,principal);
    const uid=principal.userId,key=JSON.stringify([worldSlug,workId,uid]);
    const previous=rows.get(key);
    if(typeof following!=='boolean'||typeof email!=='boolean'||world.mode!=='open'){
      throw new UgcError(422,'INVALID_FOLLOW','Invalid subscription.');
    }
    const work=state.works.get(worldSlug+':'+workId);
    if(following){
      if(!work || !hasLiveWorkNodes(work))throw new UgcError(404,'WORK_NOT_FOUND','Public work required.');
      if(work.ownerId===uid)throw new UgcError(403,'OWN_WORK','Another author required.');
      const keys=accounts.get(uid)??new Set();
      if(email && !alerts.canFollow(uid))throw new UgcError(409,'EMAIL_NOT_ENABLED','Verify and enable mail.');
      if((!previous && keys.size>=256) || (email && !previous?.email && [...keys].filter(k=>rows.get(k)?.email).length>=32)){
        throw new UgcError(429,'FOLLOW_LIMIT','Subscription limit reached.');
      }
      const row=previous?{...previous,email}:{uid,worldSlug,workId,email};
      rows.set(key,row);index(row,key,true);
    }else if(previous){
      rows.delete(key);index(previous,key,false);
    }
    if(!following || !email)alerts.cancelFollow(key);
    if (!!previous!==following || (following && previous?.email!==email)) onWrite?.(worldSlug,uid);
    schedulePersist();
    return {ok:true,following,followEmail:following && email};
  }
  function publish(work){
    const {id:workId,worldSlug,blueprintRev:revision}=work;
    if(state.worlds.get(worldSlug)?.mode!=='open')return;
    const event=hasLiveWorkNodes(work)?'revised':'withdrawn';
    const at=new Date(nowMs()).toISOString();
    for(const key of byWork.get(pair(worldSlug,workId))||[]){
      const row=rows.get(key);
      if(row.event===event && (row.revision===revision || event==='withdrawn'))continue;
      const next={...row,event,revision,at};
      rows.set(key,next);
      alerts.follow(next,key);
    }
  }
  function forViewer(data) {
    const {workId,worldSlug,ownerId,viewerId}=data;
    if(!viewerId)return data;
    if(ownerId===viewerId)return {...data,followers:byWork.get(pair(worldSlug,workId))?.size??0};
    const row=rows.get(JSON.stringify([worldSlug,workId,viewerId]));
    return {...data,following:!!row,followEmail:!!row?.email && alerts.canFollow(viewerId)};
  }
  function updates(worldSlug,uid) {
    const list=[];
    for(const key of byViewer.get(pair(worldSlug,uid))||[]) {
      const {workId,revision,at,event}=rows.get(key);
      if(event)list.push({workId,event,revision,at});
    }
    return list.sort((a,b)=>b.at.localeCompare(a.at));
  }
  function purge(work){
    const audience=byWork.get(pair(work.worldSlug,work.id));
    if(!audience)return;
    for(const key of audience){
      index(rows.get(key),key,false);rows.delete(key);alerts.cancelFollow(key);
    }
    schedulePersist();
  }
  return {forViewer,updates,follow,publish,purge};
}
