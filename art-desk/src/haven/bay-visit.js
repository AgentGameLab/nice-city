import { isMoonTemplate } from '../../tools/wishdesk-contract.mjs';
import {mountPassage} from './tideway.js';
import {mountVeil} from './resonance.js';
import {harborScore,movement} from './harbor-score.js';
import {moonSky} from './moon-sky.js';
import {getLang} from '../ugc/i18n.js';
import {msg} from '../ugc/fluent.js';

const tr=(key,args)=>msg(getLang(),'mb-'+key,args);
const notes=new Map([['ebb','low'],['swell','mid'],['moon','high']]);
const pad=n=>String(n).padStart(2,'0');
const mmss=s=>pad(Math.floor(s/60))+':'+pad(s%60);
const lampCount=7;

export function mountBay({T,scene,env,camera,runtime,playMode,stage,world,tide,machines,toast}) {
  const isBay=isMoonTemplate(world?.template?.id);
  const source='bay_p_0_1';
  const passage=mountPassage({runtime,playMode,env,camera});
  const sky=isBay?moonSky(T,scene,camera,env):null;
  const node=document.createElement('section');
  node.className='mb-harbor';
  node.hidden=true;
  node.innerHTML=`<div class="mb-top">
    <button type="button" data-score="play">
      <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" fill="none" stroke-linecap="round" stroke-width="1.7">
        <path d="M9 17V6l11-3v12M9 9l11-3"/>
        <g fill="currentColor"><ellipse cx="6" cy="17.5" rx="3" ry="2.5"/><ellipse cx="17" cy="15" rx="3" ry="2.5"/></g>
        <path class="mb-cut" d="M3 3l18 18"/>
      </svg>
    </button>
    <details><summary>
    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.5">
      <path d="M17 3a7 7 0 0 1-9 8 7 7 0 1 0 9-8Z"/>
      <path d="M2 17q2.5-2 5 0t5 0 5 0 5 0M3 21q2.5-2 5 0t5 0 5 0"/>
    </svg>
    <span data-tide></span><span data-lamps></span></summary>
    <div><p data-period></p><p data-route></p><p data-rite></p><p data-place></p>
    <div class="mb-mix">
      <span data-title></span><input data-level type="range" min="0" max="100" value="44">
      <select data-movement><option value="auto"></option><option value="ebb"></option><option value="flood"></option><option value="night"></option></select>
    </div>
    <button type="button" data-action="reprise"></button>
    <button type="button" data-action="home"></button></div></details></div>
    <aside hidden><b aria-hidden="true">↑</b><span></span></aside>
    <nav><button type="button" data-action="board"><b aria-hidden="true">↑</b><span></span></button>
    <button type="button" data-action="pause"></button>
    <button type="button" data-action="dock"></button></nav>`;
  const find=key=>node.querySelector('[data-'+key+']');
  const action=key=>node.querySelector('[data-action="'+key+'"]');
  const music=isBay?harborScore(node,tr):null;
  if(!music){find('score').remove();node.querySelector('.mb-mix').remove()}
  const veil=isBay?mountVeil({T,scene,env,camera,runtime,sourceWorkId:source,onSound:music.duck}):null;
  const details=node.querySelector('details');
  const buttons=node.querySelector('nav');
  const guide=node.querySelector('aside');
  const needle=guide.querySelector('b'), distance=guide.querySelector('span');
  const berth=camera.position.clone();
  const boatArrow=action('board').querySelector('b');
  const frontier=node.querySelector('aside').cloneNode(true);
  guide.after(frontier);
  const islandArrow=frontier.querySelector('b'), islandLabel=frontier.querySelector('span');
  function directions(s) {
    const lane=runtime.nodes.get('moon_tideway');
    const obj=lane?.content;
    const player=playMode.getState();
    function point(arrow,label,key,x,z){
      const dx=x-player.x, dz=z-player.z;
      arrow.style.transform='rotate('+(player.yaw-Math.atan2(dx,dz))+'rad)';
      if(!label)return;
      const text=tr(key)+' · '+Math.round(Math.hypot(dx,dz))+' m';
      if(label.textContent!==text)label.textContent=text;
    }
    frontier.hidden=!opened||details.open||s.aboard;
    // Bearing to the centre of the permanent p_2_-1 easement, independent
    // of what its eventual owner builds or moves there.
    if(!frontier.hidden)point(islandArrow,islandLabel,'area-shared-island',40,-8);
    const boat=obj?.userData.passage?.boat;
    boatArrow.hidden=!isBay||!s.available||!boat;
    if(!boatArrow.hidden){
      boat.getWorldPosition(berth);
      point(boatArrow,null,null,berth.x,berth.z);
    }
    guide.hidden=!isBay||s.near||details.open||!obj?.userData.passage||!lane.group.visible;
    if(guide.hidden)return;
    const side=obj.worldToLocal(berth.set(player.x,player.y,player.z)).z>0?1:-1;
    obj.localToWorld(berth.set(0,0,side*9.25));
    point(needle,distance,'place-lower-street',berth.x,berth.z);
  }
  let last='',preview=null,replayUntil=0,timeout=0;
  let opened=world?.firstMoon===true;
  const signals=new Set();
  const officialItem=()=>isBay && machines()?.visible.get('moon_organ');
  const owns=item=>item && runtime.nodes.get(item.nodeId)?.json.params?.haven?.kind==='organ';
  function previewNote(item,key) {
    const visual=notes.get(key);
    if (!visual) return;
    veil?.sound(visual);
    preview={source:item.workId,visual,until:performance.now()+3600};
  }
  function intercept(item,event,auth) {
    if (!owns(item))return false;
    if (!auth && notes.has(event)) {
      previewNote(item,event); // local audition only, no write or play credit
      return true;
    }
    if (!tide()){
      toast(tr('world-moon-bay-name'),tr('tide-clock-unsynced'),'info');
      return true;
    }
    return false;
  }
  function acknowledge(item,event) {
    if (owns(item) && notes.has(event)) {
      preview=null;
      veil?.sound(item.visual);
    }
    if (isBay && item.nodeId==='moon_organ' && item.chorus?.count===lampCount &&
        event===item.chorus.event) toast(tr('area-shared-island'),tr('area-shared-island-open'),'ok');
  }
  function update() {
    const s=passage.status(), phase=tide(), item=officialItem(), count=item?.chorus?.count;
    const hidden=playMode.getMode()!=='walk'||(!isBay&&!s.present);
    if(node.hidden!==hidden) node.hidden=hidden;
    music?.update(getLang(),movement(phase?.name,env.cityTime?.night,s.aboard));
    if(hidden)return;
    directions(s);
    if(count===lampCount)opened=true;
    const key=[getLang(),opened,phase?.name,phase?.seconds,count,s.aboard,s.paused,s.near,s.available,s.present,replayUntil].join('/');
    if(last===key)return;
    last=key;
    const label=phase?tr('tide-'+phase.name):tr('tide-clock-unsynced');
    find('tide').textContent=label;
    find('lamps').hidden=count==null;
    if(count!=null){
      const el=find('lamps');
      el.textContent=count+' / '+lampCount;
      el.setAttribute('aria-label',tr('work-harbor-lantern')+' '+el.textContent);
      el.title=tr('work-harbor-lantern');
    }
    find('period').textContent=phase?tr('tide-countdown-mmss',{nextPhase:tr('tide-'+phase.next),mmss:mmss(phase.seconds)}):label;
    find('route').textContent=tr('tide-no-wait-hint');
    find('rite').hidden=count==null || count>=lampCount;
    find('rite').textContent=tr('lantern-login-required');
    find('place').hidden=!isBay||(!opened&&count==null);
    find('place').textContent=opened ? tr('area-shared-island-open'):tr('area-shared-island')+' · '+tr('area-status-unopened');
    action('reprise').hidden=count!==lampCount;
    action('reprise').textContent=tr('lantern-reprise-title');
    action('reprise').disabled=!!replayUntil;
    action('home').textContent=tr('highland-return-action');
    action('home').hidden=!s.present;
    buttons.hidden=!s.available&&!s.aboard;
    action('board').hidden=!s.available;
    action('board').querySelector('span').textContent=tr('boat-action-board');
    action('pause').hidden=action('dock').hidden=!s.aboard;
    action('pause').textContent=tr(s.paused?'boat-action-resume':'boat-action-pause');
    action('dock').textContent=tr('boat-action-dock');
  }
  node.addEventListener('click',event=>{
    const a=event.target.closest('button')?.dataset.action;
    if (!a)return;
    if(a==='reprise'){
      if(officialItem()?.chorus?.count!==lampCount || replayUntil)return;
      replayUntil=performance.now()+7000;
    } else if(['home','board','pause','dock'].includes(a)) passage[a]();
    details.open=false;
    update();
  });
  node.addEventListener('keydown',e=>{
    if(e.key==='Escape'){details.open=false;node.querySelector('summary').focus()}
    e.stopPropagation();
  });
  stage.append(node);
  function visuals(t) {
    const pool=machines();
    if (!pool)return;
    signals.clear();
    const now=performance.now();
    if (preview && preview.until<=now) preview=null;
    if (replayUntil && now>=replayUntil)replayUntil=0;
    for(const signal of pool.signals){
      if(!preview || !signal.startsWith(preview.source+'/'))signals.add(signal);
    }
    if(preview)signals.add(preview.source+'/'+preview.visual);
    for(const item of pool.visible.values()){
      if(!item.chorus) continue;
      let n=item.chorus.count;
      if(item.nodeId==='moon_organ' && n===lampCount && isBay)opened=true;
      if(replayUntil && item.nodeId==='moon_organ' && n===lampCount)
        n=Math.max(0,lampCount-Math.ceil((replayUntil-now)/1000));
      signals.add(item.workId+'/lamps_'+n);
    }
    sky?.step(opened && !replayUntil);
    veil?.tick(t,signals,opened && !replayUntil);
    return signals;
  }
  return {
    status:passage.status,owns,intercept,acknowledge,visuals,
    step(dt) {
      sky?.step(opened && !replayUntil,dt);
      passage.tick(dt);
      timeout-=dt;
      if(timeout<=0){update();timeout=.1}
    },
    dispose(){music?.dispose();passage.dispose();sky?.dispose();veil?.dispose();node.remove()},
  };
}
