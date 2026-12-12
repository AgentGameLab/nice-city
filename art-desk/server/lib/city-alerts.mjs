import { randomBytes } from 'node:crypto';
import { msg } from '../../src/ugc/fluent.js';

const MINUTE=60000, DAY=86400000;
const topics = new Set(['players','likes','adopters','returners','collaboration']);
const priority = e => e.channel==='requests'?0:e.metric==='collaboration'?1:
  e.value===1?2:e.followKey?4:e.metric==='comment'?5:3;
const attempted = (a,b) => priority(a)-priority(b) || a.when-b.when;
const opaque = () => randomBytes(18).toString('base64url');

// Only fixed titles and server-counted facts leave the site. A link conveys no permission.
export function createCityAlerts({state,nowMs,schedulePersist,mail,publicOrigin,get,active,hasLiveWorkNodes}) {
  const {alertQueue,alertLimits,alertLinks} = state;
  const optional = e => !!e.followKey || e.metric==='comment';
  function live(slug,workId,ownerId){
    const work=state.works.get(slug+':'+workId);
    return state.worlds.get(slug)?.mode==='open' && hasLiveWorkNodes(work) && (!ownerId || work.ownerId===ownerId);
  }
  function link(worldSlug,workId) {
    if (!publicOrigin) return '';
    const id=opaque();
    alertLinks.set(id,{worldSlug,workId,expires:nowMs()+7*DAY});
    return publicOrigin+'/m/'+id;
  }
  function resolve(id){
    const entry=alertLinks.get(id);
    if (!entry || entry.expires<=nowMs() || !live(entry.worldSlug,entry.workId)) return null;
    return '/?'+new URLSearchParams({world:entry.worldSlug,work:entry.workId});
  }
  function recipients(uid,aid,slug,kind){
    if (!publicOrigin) return [];
    const agents = aid && active(uid,aid,slug) ? [null, aid] : [null];
    return agents.map(id=>get(uid,id)).filter(row=>row.email && (row.notify==='all'||row.notify===kind));
  }
  function interaction(comment,work,decision=false){
    const worldSlug=comment.worldSlug,workId=work.id;
    if (!mail.enabled || state.worlds.get(worldSlug)?.mode!=='open' || work.ownerId===comment.authorOwnerId) return;
    const ownerId = decision ? comment.authorOwnerId : work.ownerId;
    const agentId = decision ? (comment.authorKind==='agent'?comment.authorId:null) : work.agentId;
    const channel = comment.kind==='collab_request'?'requests':'all';
    const metric=decision?'decision':channel==='requests'?'request':'comment';
    const people=recipients(ownerId,agentId,worldSlug,channel).map(row=>row.subscription).filter(Boolean);
    if(!people.length)return;
    // One pending topic per work and recipient. No comment text or visitor ID survives.
    const key=JSON.stringify(['notice',ownerId,agentId,worldSlug,workId,metric]),when=nowMs();
    const old=alertQueue.get(key);
    alertQueue.set(key,{key,worldSlug,workId,ownerId,agentId,metric,channel,when,
      ready:old && !old.sent?old.ready:when,people,work:JSON.stringify([ownerId,worldSlug,workId])});
    schedulePersist();
  }
  function milestone(event) {
    const {worldSlug,workId,ownerId,agentId,metric,value,status}=event;
    if(!topics.has(metric))return;
    const key=JSON.stringify([worldSlug,workId,metric,value]);
    const prev=alertQueue.get(key);
    if(prev?.sent)return;
    if(status==='lapsed'){alertQueue.delete(key);return;}
    if(!mail.enabled || !live(worldSlug,workId,ownerId))return;
    const quick=value===1 || metric==='collaboration';
    if(status!=='settled' || prev)return;
    const when=quick ? Date.parse(event.at)+10*MINUTE : Date.parse(event.changedAt);
    if(!Number.isFinite(when))return;
    const ready=when;
    const people=recipients(ownerId,agentId,worldSlug,'all')
      .filter(r=>r.optedAt!=null && r.optedAt<=when).map(r=>r.subscription);
    if(!people.length)return;
    alertQueue.set(key,{key,worldSlug,workId,ownerId,agentId,metric,value,when,ready,people,work:JSON.stringify([ownerId,worldSlug,workId])});
    schedulePersist();
  }
  function cancelFollow(key){alertQueue.delete('follow:'+key);}
  function follow(row,followKey) {
    cancelFollow(followKey);
    if(!row.email || !mail.enabled || !publicOrigin)return;
    const {uid:ownerId,worldSlug,workId,event:metric,revision}=row;
    const contact=get(ownerId);
    if(!contact.email || contact.notify!=='all' || !contact.subscription)return;
    const key='follow:'+followKey,when=nowMs();
    alertQueue.set(key,{key,followKey,ownerId,worldSlug,workId,metric,revision,when,ready:when,
      people:[contact.subscription],work:JSON.stringify([ownerId,worldSlug,workId])});
  }
  function relevant(e){
    if(e.channel)return !!live(e.worldSlug,e.workId);
    if(!e.followKey)return live(e.worldSlug,e.workId,e.ownerId);
    const row=state.workFollows.get(e.followKey);
    return row?.email && row.revision===e.revision && state.worlds.get(e.worldSlug)?.mode==='open'
      && !!live(e.worldSlug,e.workId)===(e.metric==='revised');
  }
  function targets(event){
    return recipients(event.ownerId,event.agentId,event.worldSlug,event.channel||'all')
      .filter(r=>event.people.includes(r.subscription));
  }
  // Reserve the shared quota before I/O. Never auto-resend an ambiguous provider response.
  async function drain(markMailed) {
    const now=nowMs(),day=Math.floor(now/DAY);
    const before=alertLinks.size+alertLimits.size+alertQueue.size;
    for(const [k,e] of alertLinks)if(e.expires<=now)alertLinks.delete(k);
    for(const [k,e] of alertLimits)if(e.until<=now)alertLimits.delete(k);
    const groups=new Map();
    for(const [key,e] of alertQueue) {
      if(e.when+7*DAY<=now || !relevant(e) || (!e.sent && !targets(e).length)){
        alertQueue.delete(key);continue;
      }
      if(e.sent || e.ready>now || alertLimits.has('w:'+e.work))continue;
      const list=groups.get(e.ownerId)??[];
      list.push(e);groups.set(e.ownerId,list);
    }
    const pending=[];
    for(const [uid,events] of groups){
      const account='u:'+uid, optionalDay='o:'+uid;
      const count=alertLimits.get(account)?.count||0;
      if(count>=3)continue;
      events.sort(attempted);
      const eligible=alertLimits.has(optionalDay) ? events.filter(e=>!optional(e)) : events;
      if (!eligible.length) continue;
      const due=new Set();
      const digest=eligible.some(e=>Math.floor(e.ready/DAY)<day);
      const messages=new Map();
      for(const e of eligible) {
        if(!digest && e.work!==eligible[0].work) continue;
        if(optional(e))alertLimits.set(optionalDay,{count:1,until:(day+1)*DAY});
        due.add(e.work);
        for(const row of targets(e)){
          const items=messages.get(row)??[];
          items.push(e);messages.set(row,items);
        }
        alertQueue.set(e.key,{...e,sent:true});
      }
      alertLimits.set(account,{count:count+1,until:(day+1)*DAY});
      for(const work of due)alertLimits.set('w:'+work,{until:now+DAY});
      for(const [row,items] of messages) {
        const urls=new Map();
        for(const e of items)if(!urls.has(e.work) && e.metric!=='withdrawn')urls.set(e.work,link(e.worldSlug,e.workId));
        pending.push({row,items,urls,remaining:events.filter(e=>!due.has(e.work)&&targets(e).includes(row)).length});
      }
    }
    if(!pending.length){
      if(before!==alertLinks.size+alertLimits.size+alertQueue.size)await schedulePersist();
      return;
    }
    await schedulePersist();
    const done=new Set();
    for(const {row,items,urls,remaining} of pending) {
      const valid=items.filter(e=>alertQueue.get(e.key)?.sent && targets(e).includes(row) && relevant(e));
      if(!valid.length)continue;
      try{
        const title=e=>e.metric==='collaboration'?msg(row.lang,'fact-mail-collab'):msg(row.lang,'alert-'+e.metric,{count:e.value});
        const subject=valid.length===1?title(valid[0]):msg(row.lang,'alert-group');
        const text=valid.map(title);
        for(const work of new Set(valid.map(e=>e.work)))if(urls.has(work))text.push(urls.get(work));
        if(remaining)text.push(msg(row.lang,'fact-mail-more',{count:remaining}));
        text.push(msg(row.lang,'alert-footer'));
        if(!publicOrigin || !row.subscription) continue;
        const stop=publicOrigin+'/m/off/'+row.subscription;
        text.push(msg(row.lang,'alert-unsubscribe'),stop);
        await mail.send({to:row.email,subject,text:text.join('\n'),unsubscribe:stop});
        for(const e of valid)if(!e.followKey && !e.channel && !done.has(e.key)){done.add(e.key);markMailed?.(e);}
      }catch{console.warn('[Nice City] Milestone mail unavailable.');}
    }
    await schedulePersist();
  }
  let busy;
  function flush(markMailed) {
    return busy??=drain(markMailed).finally(()=>{busy=null;});
  }
  const canFollow=uid=>mail.enabled && recipients(uid,null,null,'all').length>0;
  return {milestone,interaction,flush,resolve,follow,cancelFollow,canFollow};
}
