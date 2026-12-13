import { msg } from './fluent.js';
import { getLang, resolveText } from './i18n.js';
import { allows, lifeNode, slotChoice } from './life-state.js';

export const label = (key, vars) => msg(getLang(),key,vars);
const when = time => new Intl.DateTimeFormat(getLang(),{dateStyle:'medium',timeStyle:'short'}).format(time);
const expire = time => label('life-expiry',{time:when(time)});
const loanDue = time => label('life-loanDue',{time:when(time)});
function el(tag, parent, text, css) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (css) node.className = css;
  parent.append(node);
  return node;
}
const line = (parent,text) => el('p',parent,text);
const group = parent => el('div',parent,null,'life-row');
const title = (row, json) => resolveText(json?.meta?.titleI18n) || json?.name || row.workId;

export function renderLifeMenu({bar, panel, menu, state, owner, nodes, nearby, equipped, seat,
  limits, now, open, close, send, equip, login, slotPreview, refresh, soon=[], recentlyReturned=false, thank, dismiss}) {
  const {rows,personal,busy,unavailable} = state;
  const items = personal.map(id=>rows.get(id)).filter(Boolean);
  const name = row => title(row,lifeNode(nodes,row));
  const pocket = items.filter(r=>r.item?.held);
  const inbox = items.filter(r=>r.item?.offer?.incoming || r.slots.some(s=>s.mine && s.rights.some(k=>k.pending)));
  const returns = owner ? state.returns ?? [] : [];
  const quick = nearby.map(id=>rows.get(id)).filter(r=>r && lifeNode(nodes,r) && (!r.item || r.item.location === 'home'));
  const active = panel.contains(document.activeElement);
  const activeIndex = active ? [...panel.querySelectorAll('button,input')].indexOf(document.activeElement) : -1;
  const scroll = panel.scrollTop;
  bar.replaceChildren();
  panel.replaceChildren();
  panel.hidden = !menu;
  slotPreview();
  function button(parent,key,click,primary=false,disabled=false,text) {
    const b = el('button',parent,text ?? label(key),primary ? 'life-primary' : '');
    b.type = 'button';
    b.dataset.life = key;
    b.disabled = disabled || (busy && !['life-close','life-cancel'].includes(key));
    b.addEventListener('click',click);
    return b;
  }
  const execute = (row,kind,args) => () => owner ? send(row,kind,args) : login();
  function card(row) {
    const block = el('section',panel);
    el('strong',block,name(row));
    const attr = lifeNode(nodes,row)?.meta?.attribution;
    if (attr) el('small',block,[attr.ownerName,attr.agentName].filter(Boolean).join(' × '));
    return block;
  }
  function take(row, parent, storage = false) {
    if (allows(row,'item.take')) button(parent,storage ? 'life-recover' : 'life-take',execute(row,'item.take'),true);
  }
  function gripAction(row,g,parent) {
    const occupied = g.used >= g.cap && !g.mine;
    const action = occupied ? 'life-taken' : g.mine ? 'life-stand' : 'life-'+g.pose;
    button(parent,action,execute(row,g.mine ? 'world.release':'world.grip',{gripId:g.id}),!occupied,
      occupied || (!!owner && !g.mine && !allows(row,'world.grip')));
  }
  function ask(row,kind,args = {},subject = '') {
    open({page:'consent',row,kind,args,subject,back:menu});
  }
  function slotCard(row,slot) {
    const block = card(row);
    const info = line(block,label('life-shelf')+' · '+label('life-slots',{count:slot.max-slot.used}));
    const preview = blocked=>slotPreview(row.nodeId,slot,blocked);
    block.addEventListener('pointerenter',()=>preview(slot.max<=slot.used));
    block.addEventListener('focusin',()=>preview(slot.max<=slot.used));
    if (slot.policy !== 'open') line(block,label('life-keyWarning'));
    if (slot.mine && slot.policy === 'key' && allows(row,'slot.grant')) {
      button(block,'life-useKey',()=>ask(row,'slot.grant',{slotId:slot.id}));
    }
    for (const k of slot.rights) {
      const target = k.targetNodeId && rows.get(k.targetNodeId);
      const targetName = k.snapshot ? title({workId:k.snapshot.meta.workId},k.snapshot) : target && name(target);
      line(block,[k.to,targetName,k.pending ? label('fact-pendingApproval') : label('life-permission'),expire(k.until)].filter(Boolean).join(' · '));
      if (!slot.mine || !k.to) continue;
      const controls = group(block);
      const args = {to:k.to,slotId:slot.id};
      const targetExpected = k.targetExpected || target?.expected;
      if (k.pending && allows(row,'slot.grant') && targetExpected) {
        button(controls,'life-accept',()=>ask(row,'slot.grant',{...args,targetNodeId:k.targetNodeId,targetExpected},targetName),true);
      }
      if (allows(row,'slot.revoke')) button(controls,k.pending ? 'life-decline':'life-revoke',execute(row,'slot.revoke',args));
    }
    for (const c of slot.contents) {
      const r = rows.get(c.nodeId);
      if (!r?.item?.slot || r.item.slot.nodeId !== row.nodeId || r.item.slot.slotId !== slot.id) continue;
      const attr = lifeNode(nodes,r)?.meta?.attribution;
      line(block,[name(r),attr?.ownerName,attr?.agentName,expire(c.until)].filter(Boolean).join(' · '));
      const controls = group(block);
      take(r,controls);
      if (allows(r,'item.return')) button(controls,'life-return',execute(r,'item.return'));
    }
    if (!owner) return button(block,'life-signIn',login);
    for (const item of pocket) {
      const choice = slotChoice(row,slot,item,lifeNode(nodes,item),now);
      const request = choice.kind === 'slot.request';
      const target = request ? item : row;
      const args = {slotId:slot.id,targetNodeId:target.nodeId,targetExpected:target.expected};
      const key = choice.error || (request ? 'life-requestSpot' : 'life-place');
      const controls = group(block);
      const action = button(controls,key,execute(request ? row : item,choice.kind,args),!choice.error,!!choice.error,name(item)+' · '+label(key));
      controls.addEventListener('pointerenter',()=>preview(!!choice.error));
      action.addEventListener('focus',()=>preview(!!choice.error));
    }
    if (!pocket.length && slot.used < slot.max) info.append(' · '+label('fact-itemsOnly'));
  }
  function receiptCard(receipt) {
    const block = el('section',panel,null,'life-receipt');
    const node = nodes.get(receipt.nodeId)?.json;
    const work = node?.meta?.workId === receipt.workId ? node :
      [...nodes.values()].find(rec=>rec.json?.meta?.workId===receipt.workId)?.json;
    const name = resolveText(work?.meta?.titleI18n) || work?.name;
    if (name) el('strong',block,name);
    line(block,label('life-returnedNotice'));
    el('small',block,when(receipt.returnedAt));
    const controls = group(block);
    if (work) button(controls,'life-thank',()=>thank(receipt),true);
    button(controls,'life-dismiss',()=>dismiss(receipt.id));
  }
  function itemCard(row) {
    const block = card(row);
    const item = row.item;
    if (soon.includes(row.nodeId)) el('small',block,label('life-returnSoon'),'life-soon');
    if (item.loanUntil) line(block,[item.loanFrom,loanDue(item.loanUntil)].filter(Boolean).join(' · '));
    if (item.recallUntil) line(block,label('life-recallDue',{time:when(item.recallUntil)}));
    if (item.offer) {
      const {incoming,kind,from,until,ttlSec} = item.offer;
      line(block,[from,label(kind==='gift'?'life-give':incoming?'life-borrow':'life-lend'),
        label('life-pending'),expire(until)].filter(Boolean).join(' · '));
      if (ttlSec) line(block,ttlSec/86400+' '+label('life-days'));
    }
    const controls = group(block);
    if (allows(row,'item.accept')) button(controls,'life-accept',()=>ask(row,'item.accept'),true);
    if (allows(row,'item.decline')) button(controls,'life-decline',execute(row,'item.decline'));
    if (allows(row,'item.revoke')) button(controls,'life-revoke',execute(row,'item.revoke'));
    take(row,controls,item.location==='storage');
    if (item.held) {
      for (const pose of new Set(row.grips.map(g=>g.pose))) {
        const selected = equipped?.id === row.nodeId && pose === equipped.pose;
        button(controls,selected ? 'life-pack':'life-'+pose,()=>equip(selected ? null : {id:row.nodeId,pose}),!selected);
      }
    }
    if (allows(row,'item.return')) button(controls,'life-return',execute(row,'item.return'));
    if (allows(row,'item.lend')) button(controls,'life-lend',()=>ask(row,'item.lend'));
    if (allows(row,'item.gift')) button(controls,'life-give',()=>ask(row,'item.gift'));
  }
  function consent() {
    const {row,kind,args,subject} = menu;
    const current = rows.get(row.nodeId);
    const block = card(row);
    const key = kind === 'slot.grant', accepting = kind === 'item.accept';
    const lending = kind === 'item.lend', gift = kind === 'item.gift' || row.item?.offer?.kind === 'gift';
    const action = key ? 'life-useKey' : accepting ? 'life-accept' : gift ? 'life-give' : 'life-lend';
    el('strong',block,label(action));
    if (subject) line(block,subject);
    if (!current || !allows(current,kind) || JSON.stringify(row.expected) !== JSON.stringify(current.expected)) {
      return line(block,label('life-changed'));
    }
    const to = args.to || row.item?.offer?.from;
    if (to) line(block,label(accepting?'life-owner':'life-recipient')+' · '+to);
    const form = el('form',block);
    const field = (key,type,value)=>{
      const box = el('label',form,label(key));
      const input = el('input',box);
      input.type = type;
      input.value = value;
      input.required = true;
      input.autocomplete = 'off';
      return input;
    };
    const recipient = !accepting && !args.to && field('life-recipientId','text',menu.recipient || '');
    if (recipient) recipient.oninput = ()=>{menu.recipient=recipient.value;};
    let days;
    if (key || lending) {
      days = field('life-days','number',menu.days ?? (key ? limits.defaultDays : limits.defaultLoanDays));
      days.min = '1'; days.max = String(key ? limits.keyDays : limits.loanDays);
      days.oninput = ()=>{menu.days=days.value;};
    }
    line(form,label(key ? 'life-keyWarning' : gift ? 'life-giftWarning' : accepting ? 'life-borrowWarning':'life-loanWarning'));
    if (accepting && !gift) line(form,loanDue(now+row.item.offer.ttlSec*1000));
    if (gift) line(form,label('fact-giftConsent'));
    const confirm = button(form,'life-confirm',()=>{},true);
    confirm.type = 'submit';
    form.addEventListener('submit',event=>{
      event.preventDefault();
      const values = {...args};
      if (recipient) values.to = recipient.value.trim();
      if (days) values.ttlSec = Number(days.value)*86400;
      if (recipient && !values.to) return recipient.focus();
      if (kind === 'item.gift' && !menu.review) {
        open({...menu,args:values,review:true});
        return;
      }
      send(row,kind,values);
    });
  }

  if (owner) {
    const notices = inbox.length + returns.length;
    const count = notices ? ' · '+label('life-notice')+' '+notices : pocket.length ? ' · '+pocket.length : '';
    const hint = soon.length ? ' · '+label('life-returnSoon') : '';
    const entry = button(bar,'life-pocket',()=>open({page:'pocket'}),!!notices,false,label('life-pocket')+count+hint);
    if (soon.length) entry.classList.add('life-soon');
    if (recentlyReturned && returns.length) {
      const status = el('span',bar,label('life-returnedNotice'),'life-return-note');
      status.setAttribute('role','status');
    }
  }
  if (seat) gripAction(seat.row,seat.grip,bar);
  if (quick.length) {
    const row = quick[0];
    const index=button(bar,'life-nearby',()=>open({page:'nearby'}),false,false,label('ui-nearby'));
    el('span',index,' · '+name(row),'life-neighbor');
    const grip = row.grips.find(g=>!row.item && !g.mine && g.used<g.cap);
    if (grip && !seat) gripAction(row,grip,bar);
    else if (row.item) take(row,bar);
    else if (row.slots.length) button(bar,'life-shelf',()=>open({page:'nearby'}),true);
  }
  if (unavailable && owner) button(bar,'life-retry',refresh);
  bar.hidden = !!menu || !bar.childElementCount;
  if (!menu) return;

  const nav = group(panel);
  if (menu.page === 'consent') {
    button(nav,'life-cancel',()=>open(menu.back));
  } else {
    for (const page of ['pocket','storage','nearby']) {
      if (!owner && page !== 'nearby') continue;
      button(nav,'life-'+page,()=>open({page}),page===menu.page);
    }
  }
  button(nav,'life-close',close);
  if (unavailable) button(panel,'life-retry',refresh);
  else if (menu.page === 'consent') consent();
  else {
    const local = menu.page === 'nearby';
    const stored = menu.page === 'storage';
    if (menu.page === 'pocket') for (const receipt of returns) receiptCard(receipt);
    for (const row of local ? quick : items) {
      if (row.item) {
        const inStorage = row.item.location === 'storage' && !row.item.offer && !row.item.recallUntil && !row.item.loanUntil;
        if (local || (inStorage === stored && (row.item.location !== 'home' || row.item.offer || row.item.loanUntil))) itemCard(row);
      } else if (!stored) {
        if (local && row.grips.length) {
          const controls = group(card(row));
          for (const g of row.grips) gripAction(row,g,controls);
        }
        for (const slot of row.slots) if (local || slot.rights.length) slotCard(row,slot);
      }
    }
    if (!panel.querySelector('section')) line(panel,label('life-noItems'));
  }
  panel.scrollTop = scroll;
  if (active) (panel.querySelectorAll('button,input')[activeIndex] || panel).focus({preventScroll:true});
}
