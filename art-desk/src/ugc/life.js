import { getLang, onLangChange } from './i18n.js';
import { approachingReturns, createLifeClient, currentSeat, leasePlan, lifeNode, vicinity } from './life-state.js';
import { mountLifeScene, seatTransform } from './life-scene.js';
import { label, renderLifeMenu } from './life-menu.js';

export function mountLife({runtime, scene, slug, play, orbit, revision, focus, auth, login, toast, cycleSec, thank, seatVisible}) {
  const bar = document.createElement('div'), panel = document.createElement('aside');
  bar.className = 'life-bar';
  panel.className = 'life-panel';
  panel.setAttribute('role','dialog');
  panel.tabIndex = -1;
  bar.hidden = panel.hidden = true;
  document.getElementById('stage').append(bar,panel);
  const {nodes} = runtime;
  const owner = () => auth()?.authenticated ? auth().user?.id : null;
  let menu, equipped, desired, leaving, returning, lastInput = 0, stopped = false;
  let lastView = '', lastCheck = 0, lastScene, nearby = [], chunks = [], queued = false;
  let priorOwner = owner(), priorRevision = revision();
  let seatsShown = '[]', seatsUntil = 0, visibleSince = document.hidden ? Infinity : 0;
  const client = createLifeClient({slug,owner,revision,changed,failure,onReturn});
  let activeLoan = false, recentlyReturned = false, noticeUntil = 0;
  const visuals = mountLifeScene({runtime,scene,play,serverNow:client.serverNow,seatVisible});
  const getSeat = () => currentSeat(client.state.rows,client.serverNow());
  const sameSeat = (seat,ref) => !!seat && seat.row.nodeId === ref?.nodeId && seat.grip.id === ref.gripId &&
    seat.row.expected.generation === ref.generation;
  const seatRef = (row,id) => ({nodeId:row.nodeId,gripId:id,generation:row.expected.generation});

  // Only full seats someone else holds, from a fresh read of this account,
  // world revision and visible page; anything else clears the hints.
  function showSeats() {
    const {items,until} = stopped || document.hidden ? {items:[],until:0} : client.seats(nodes,visibleSince);
    seatsUntil = until;
    const key = JSON.stringify(items);
    if (key === seatsShown) return;
    seatsShown = key;
    visuals.setTakenSeats?.(items);
  }
  function setVicinity() {
    const scan = vicinity(nodes,play.getState(),focus(),orbit.target);
    if (chunks.join() !== scan.chunks.join()) lastCheck = 0;
    ({nearby,chunks} = scan);
  }
  function draw(force=false) {
    if (stopped) return;
    const {state} = client;
    const seat = getSeat();
    const soon = approachingReturns(state, client.serverNow(), cycleSec?.());
    const stamp = JSON.stringify([getLang(),owner(),nearby,seat?.grip.id,menu?.page,equipped,state.busy,state.unavailable,
      state.personal,soon,recentlyReturned,state.returns.map(r=>r.id),[...state.rows.values()].map(r=>[r.nodeId,r.expected])]);
    if (!force && lastView === stamp) return;
    lastView = stamp;
    panel.setAttribute('aria-label',label('life-pocket'));
    renderLifeMenu({bar,panel,menu,state,owner:owner(),nodes,nearby,equipped,seat,limits:client.limits,now:client.serverNow(),
      open,close,send,equip,login,slotPreview:visuals.showSlot,refresh,soon,recentlyReturned,
      dismiss:client.dismiss,thank:receipt=>{
        const current = client.state.returns.find(r=>r.id===receipt.id);
        if (priorOwner !== owner() || !current) return;
        close();
        if (!thank(current)) failure('fact-notFound');
      }});
    if (!menu || menu.page==='nearby') {
      for (const id of nearby) {
        const row = state.rows.get(id);
        if (!row?.slots.length || !lifeNode(nodes,row)) continue;
        const free = row.slots.find(slot=>slot.used<slot.max);
        if (free || menu) {
          visuals.showSlot(row.nodeId,free || row.slots[0],!free);
          break;
        }
      }
    }
  }
  function open(next) {
    menu = next;
    panel.scrollTop = 0;
    draw(true);
    (panel.querySelector('input') || panel).focus({preventScroll:true});
    refresh();
  }
  function close() {
    if (!menu) return;
    menu = null;
    draw(true);
    document.getElementById('view')?.focus({preventScroll:true});
  }
  function equip(next) {
    equipped = next;
    visuals.sync(client.state.rows,equipped,false);
    if (next && play.getMode()==='build') play.setMode('walk');
    close();
    draw(true);
  }
  function failure(key) {
    play.playLifeSound(43);
    toast(label('life-notice'),label(key),'bad');
    if (key === 'ui-expired') close();
  }
  function onReturn(receipts) {
    if (document.hidden || stopped || priorOwner !== owner()) return;
    recentlyReturned = true;
    noticeUntil = performance.now() + 5000;
    if (equipped && receipts.some(r=>r.nodeId===equipped.id)) visuals.collect(equipped.id);
    play.playLifeSound(69);
  }
  function changed(state) {
    if (stopped) return;
    const seat = getSeat();
    activeLoan = state.personal.some(id=>state.rows.get(id)?.item?.loanUntil);
    if (!state.returns.length) recentlyReturned = false;
    if (!state.ready && !state.busy) visuals.cancelCollection();
    if (state.ready) {
      if (!state.rows.get(equipped?.id)?.item?.held) equipped = null;
      if (!sameSeat(seat,desired)) desired = null;
      if (!sameSeat(seat,leaving)) leaving = null;
    }
    if (desired && sameSeat(seat,desired) && play.getMode()==='walk' && lifeNode(nodes,seat.row)) {
      const rec = nodes.get(seat.row.nodeId);
      if (rec) play.setRestSeat({...seatTransform(rec,seat.grip),leave});
    } else play.setRestSeat(null);
    visuals.sync(state.rows,equipped,state.busy && !returning);
    showSeats();
    draw();
  }
  async function refresh() {
    if (stopped || document.hidden) return;
    if (priorOwner !== owner()) return reset();
    setVicinity();
    lastCheck = Date.now();
    await client.refresh(chunks);
  }
  async function send(row,kind,args={},options={}) {
    if (stopped || !owner() || client.state.busy || !client.state.ready) return;
    const who = owner();
    const automatic = options.automatic;
    const grip = kind === 'world.grip';
    if (!automatic && (grip || kind === 'item.take') && play.getMode()==='build') {
      if (!play.visit(row.nodeId)) play.setMode('walk');
    }
    if (!automatic) {
      lastInput = client.serverNow();
      play.playLifeSound(kind === 'item.place' ? 57 : 62);
    }
    returning = automatic;
    const ok = await client.act(row,kind,args,options);
    returning = false;
    if (stopped || who !== owner()) return;
    if (ok) {
      if (grip && !automatic) {
        desired = seatRef(row,args.gripId);
        if (play.getMode()!=='walk') { leaving=desired; desired=null; }
      }
      if (kind === 'world.release') desired = leaving = null;
      if (kind === 'item.take' || (kind === 'item.accept' && row.item.offer?.kind === 'lend')) {
        equipped = {id:row.nodeId,pose:row.grips[0].pose};
      }
      if (!automatic) {
        if (menu?.page === 'consent') menu = menu.back;
        if (grip || ['world.release','item.place','item.take'].includes(kind)) close();
        else toast(label('life-notice'),label('life-saved'),'info',1900);
      }
    }
    if (options.keepalive) return;
    await refresh();
    if (queued) {queued=false;leave();}
  }
  function leave(keepalive=false) {
    if (desired) {leaving = desired; desired = null;}
    play.setRestSeat(null);
    if (!leaving) return;
    if (client.state.busy) {queued = true;return;}
    const seat = getSeat();
    if (sameSeat(seat,leaving)) {
      const args = {gripId:leaving.gripId};
      leaving = null;
      send(seat.row,'world.release',args,{automatic:true,keepalive});
    }
  }
  function reset() {
    priorOwner = owner();
    priorRevision = revision();
    menu = equipped = desired = leaving = null;
    lastView = '';
    client.reset();
    refresh();
  }
  function poll() {
    if (stopped || document.hidden) return;
    if (seatsUntil && Date.now() >= seatsUntil) showSeats();
    if (priorOwner !== owner()) return reset();
    if (priorRevision !== revision()) {
      priorRevision = revision();
      lastCheck = 0;
      return refresh();
    }
    const seat = getSeat();
    const now = client.serverNow();
    if (desired && !sameSeat(seat,desired)) play.setRestSeat(null);
    if (client.state.ready && !client.state.busy) {
      if (sameSeat(seat,leaving)) return leave();
      if (sameSeat(seat,desired)) {
        if (play.getMode()!=='walk') return leave();
        const op = leasePlan(seat,now,lastInput,client.limits);
        if (op?.kind === 'world.release') return leave();
        if (op) return send(seat.row,op.kind,{gripId:seat.grip.id,renew:op.renew},{automatic:true});
      }
    }
    const position = play.getState();
    const target = focus();
    if (recentlyReturned && performance.now() >= noticeUntil) { recentlyReturned=false; draw(); }
    const key = [position.mode,Math.floor(position.x),Math.floor(position.z),target?.nodeId,
      Math.floor(orbit.target.x),Math.floor(orbit.target.z)].join('/');
    if (lastScene !== key) {lastScene = key;setVicinity();draw();}
    if (Date.now()-lastCheck > (chunks.length || menu || desired || equipped || activeLoan ? 2200 : 12000)) refresh();
  }
  const input = () => {lastInput=client.serverNow();};
  function keys(event) {
    if (event.key === 'Escape' && menu) {
      event.preventDefault();event.stopPropagation();close();
    } else if (menu && event.key === 'Tab') {
      const focusable = [...panel.querySelectorAll('button:enabled,input')];
      const first = focusable[0], last = focusable.at(-1);
      if ((event.target===first && event.shiftKey) || (event.target===last && !event.shiftKey) || event.target===panel) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  }
  function hide() {
    visibleSince = Infinity;
    showSeats();
  }
  function visibility() {
    if (document.hidden) {hide();leave(true);}
    else {visibleSince = Date.now();refresh();}
  }
  const exit = () => {hide();leave(true);};
  const lang = onLangChange(()=>draw(true));
  const timer = setInterval(poll,400);
  window.addEventListener('keydown',keys,true);
  window.addEventListener('keydown',input);
  window.addEventListener('pointerdown',input);
  window.addEventListener('pagehide',exit);
  document.addEventListener('visibilitychange',visibility);
  visuals.sync(new Map(),null,false);
  visuals.setTakenSeats?.([]);
  refresh();
  function visibleSeat() {
    const held = getSeat();
    if (!desired || leaving || !sameSeat(held,desired) || !lifeNode(nodes,held.row)) return null;
    return {nodeId:held.row.nodeId,gripId:held.grip.id};
  }
  function validSeat(ref) {
    const row = client.state.rows.get(ref.nodeId);
    return row?.expected?.generation === ref.generation && !!lifeNode(nodes,row);
  }
  return {reset,close,tick:visuals.tick,visibleSeat,validSeat,dispose() {
    exit();
    stopped = true;
    clearInterval(timer);
    window.removeEventListener('keydown',keys,true);
    window.removeEventListener('keydown',input);
    window.removeEventListener('pointerdown',input);
    window.removeEventListener('pagehide',exit);
    document.removeEventListener('visibilitychange',visibility);
    client.dispose();visuals.dispose();lang();panel.remove();bar.remove();
  }};
}
