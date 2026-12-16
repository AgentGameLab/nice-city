import { safeFetchJson } from './request.js';
import { socialText as l, soloCredit } from './social-text.js';
import { workLink } from './work-link.js';
import { getLang, resolveText, t } from './i18n.js';
import { msg } from './fluent.js';

const esc = (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const btn = (name, key = name, primary = false) =>
  `<button type="button" class="ugc-btn${primary ? ' ugc-btn-primary' : ''}" data-person="${name}">${l(key)}</button>`;
const submit = (key) => `<button type="submit" class="ugc-btn ugc-btn-primary">${l(key)}</button>`;
const hint = (key) => `<p class="nc-id-note">${l(key)}</p>`;
const row = (...html) => `<div class="nc-id-row">${html.join('')}</div>`;
const handle = (name) => '@' + esc(String(name).replace(/^@/, ''));
const expiry = (x) => typeof x?.expiresAt === 'number' ? x.expiresAt : Date.parse(x?.expiresAt);
const active = (x) => Boolean(x?.xId && x?.handle && expiry(x) > Date.now());
const who = (identity) => identity.agentId ? { agentId: identity.agentId } : {};
const nameOf = (identity) => identity.agentId ? esc(identity.agentName || identity.agentId) : l('myIdentity');
const xLink = (url) => typeof url === 'string' && /^https:\/\/x\.com\/(?:i\/web|[\w]+)\/status\/\d+$/i.test(url)
  ? `<a href="${esc(url)}" target="_blank" rel="noreferrer noopener">${l('open')}</a>` : '';

export function eligiblePosters(settings, work) {
  if (!settings.canPublish || !settings.publicOrigin) return [];
  return [settings.owner, ...settings.agents.filter(a => a.agentId && a.agentId === work.agentId)]
    .filter(identity => active(identity.x) && identity.x.canPublish === true);
}

export function validPost(text) {
  return !!text.trim() && Array.from(text.trim()).length <= 110 && !/[@＠]|(?:https?:\/\/|www\.)/i.test(text);
}

export function localLink(url) {
  const host = new URL(url).hostname;
  return /^(?:localhost|127\..*|\[::1\]|0\.0\.0\.0|10\..*|192\.168\..*|172\.(?:1[6-9]|2\d|3[01])\..*)$/.test(host);
}

function errorText(result) {
  if (result.errorCode === 'RECENT_X_LOGIN_REQUIRED') return l('recentX');
  // Seed beta: a mailbox that never redeemed an invite goes back to the invite step in the welcome card.
  if (result.errorCode === 'SEED_INVITE_REQUIRED') return t('welcome.seedErrRequired');
  if (result.errorCode === 'INVALID_SEED_INVITE') {
    const reason = result.data?.error?.details?.reason;
    return t(reason === 'exhausted' ? 'welcome.seedErrLoginExhausted' : reason === 'expired' ? 'welcome.seedErrExpired' : 'welcome.seedErrInvalid');
  }
  if (result.status === 429) return l('slowDown');
  if (result.status === 401) return l('expired');
  if (/ALREADY_LINKED|IN_USE|CONFLICT/.test(result.errorCode)) return l('conflict');
  if (/CODE|CHALLENGE|OTP/.test(result.errorCode)) return l('otpError');
  return l('failure');
}

// Session storage is used only to reopen the selected pane after an OAuth redirect.
const restoreKey = 'nc:resume-account';
export function takeSocialReturn() {
  try {
    const value = sessionStorage.getItem(restoreKey);
    if (!value) return null;
    sessionStorage.removeItem(restoreKey);
    const { path, agentId, until } = JSON.parse(value);
    if (path === location.pathname + location.search && until > Date.now()) return agentId || '';
  } catch {}
  return null;
}

function emailForm(purpose, challenge) {
  const help = purpose === 'agent' ? 'agentInfo' : purpose === 'link' ? 'loginNote' : 'loginInfo';
  const field = challenge ? `
    <p class="nc-id-note">${esc(l('sent',getLang(),{email:challenge.email}))}</p>
    <label>${l('code')}
      <input name="code" class="ugc-input nc-otp" type="text" inputmode="numeric" pattern="[0-9]{6}" required maxlength="6" autocomplete="one-time-code" autofocus>
    </label>${hint('otpInfo')}` : `
    ${hint(help)}
    <label>${l('address')}
      <input name="email" class="ugc-input" type="email" required maxlength="254" autocomplete="email" placeholder="name@example.com" autofocus>
    </label>`;
  return `<form data-person-form="email" class="nc-id-section">
    ${field}
    ${row(btn(challenge ? 'change' : 'back'), submit(challenge ? 'verify' : 'send'))}
  </form>`;
}

function accountView(settings, person, providers) {
  const identities = [settings.owner, ...settings.agents];
  const isOwner = person === settings.owner;
  const choose = identities.length > 1 ? `<label>${l('choose')}<select class="ugc-input" data-person-select>
    ${identities.map((a,i) => `<option value="${i}" ${a === person ? 'selected' : ''}>${nameOf(a)}${a.agentId ? ' · '+esc(a.agentId) : ''}</option>`).join('')}
    </select></label>` : '';
  const methods = isOwner ? [
    person.email ? `<bdi>${esc(person.email)}</bdi>` : providers.emailLogin ? btn('addEmail') : '',
    person.xLogin ? `<bdi>X · ${handle(person.xLogin)}</bdi>` : providers.xOAuth ? btn('addX') : '',
    person.xLogin && person.email ? btn('removeLogin') : '',
  ].filter(Boolean) : [];
  const email = person.email
    ? `${!isOwner ? row(`<bdi>${esc(person.email)}</bdi>`,btn('unlink-mail','disconnect')) : ''}
       <form class="nc-id-row" data-person-form="notify">
        <select name="notify" class="ugc-input" aria-label="${l('alerts')}">
          ${['off','requests','all'].map(k => `<option value="${k}" ${k === person.notify ? 'selected' : ''} ${!providers.emailLogin && k !== 'off' ? 'disabled' : ''}>${l(k)}</option>`).join('')}
        </select>${submit('save')}
       </form>`
    : providers.emailLogin ? (isOwner ? hint('needEmail') : btn('addEmail','agentEmail')) : '';
  const x = person.x;
  return `${choose}
    ${methods.length ? `<section class="nc-id-section"><h3>${l('methods')}</h3>${row(...methods)}</section>` : ''}
    <section class="nc-id-section"><h3>${l('alerts')}</h3>
      ${person.email ? hint(isOwner ? 'ownerScope' : 'agentScope') : ''}
      ${email}${providers.emailLogin ? '' : hint('noMail')}
    </section>
    <section class="nc-id-section">
      <h3>${l('social')}</h3>
      ${isOwner ? '' : hint('separate')}
      ${x || person.xLinked ? row(`<strong>${handle(x?.handle || person.xLinked)}</strong>`,btn('unlink-x','disconnect')) : ''}
      ${x ? hint(active(x) ? (x.canPublish ? 'write' : 'read') : 'inactive') : person.xLinked ? hint('linked') : ''}
      ${providers.xSocial ? hint('scopes') + row(
        active(x) ? btn('mentions') : '',
        active(x) && !x.canPublish ? '' : btn('read'),
        settings.canPublish && !(active(x) && x.canPublish) ? btn('write') : '') : hint('noSocial')}
      <div data-mentions></div>
    </section>`;
}

const word = (key, vars) => esc(msg(getLang(), key, vars));
const count = n => Number.isSafeInteger(n) && n >= 0;
const fmt = n => n.toLocaleString(getLang());
const caption = work => esc(resolveText(work.titleI18n) || work.title || work.workId);
const credit = work => [work.ownerName, soloCredit(work) ? null : resolveText(work.agentNameI18n) || work.agentName || work.agentId]
  .filter(Boolean).map(v => `<bdi>${esc(v)}</bdi>`).join(' × ');

export function visitLink(slug, work) {
  return `<a class="nc-echo-visit" data-visit-work="${esc(work.workId)}" href="${esc(workLink(slug, null, { workId: work.workId }))}">${word('ui-visit')} ↗</a>`;
}

// Surface active dimensions first. Real zeros remain in the owner's details,
// separate from unavailable (null) or private fields.
const positive = n => n > 0;
const zero = n => n === 0;
function meters(entries, include = () => true) {
  const values = entries.filter(([, n]) => count(n) && include(n));
  if (!values.length) return '';
  return `<dl class="nc-meters ugc-tabular">${values.map(([label,n]) =>
    `<div${n===0?' class="nc-empty-meter"':''}><dt>${word(label)}</dt><dd>${fmt(n)}</dd></div>`).join('')}</dl>`;
}

function workMeters(data, own, include) {
  const fields = [['life-likes', data.likes]];
  if (own || data.players >= 5) fields.push(['life-players', data.players]);
  if (own) fields.push(['life-returners', data.returners], ['life-adopters', data.adoptions?.principals]);
  else fields.push(['fact-adoptions', data.adoptions?.works]);
  return meters(fields, include);
}

function diagnostics(data) {
  return `<details class="nc-echo-details">
    <summary>${word('life-ledger')}</summary>
    ${workMeters(data, true, zero)}
    ${data.followers === 0 ? `<p>${word('fact-followers',{count:0})}</p>` : ''}
    <h4>${word('fact-mature')}</h4>
    ${data.mature ? workMeters(data.mature, true) : ''}
    <p>${word('fact-matureNote')}</p>
    ${data.reason === 'INSUFFICIENT_SAMPLE' && count(data.players) ? `<p>${word('fact-byReturns')} · ${word('fact-insufficient')}</p>` : ''}
    ${meters([['fact-touched', data.touched], ['life-interactions', data.interactions], ['fact-adoptions', data.adoptions?.works]])}
    ${count(data.interactions) && count(data.selfInteractions) ? `<p>${word('fact-own')} · ${word('life-interactions')} ${fmt(data.selfInteractions)}</p>` : ''}
    <p>${word('fact-private')}</p>
    ${count(data.players) ? `<p>${word('fact-qualified')}</p>` : ''}
  </details>`;
}

export function receptionView(data, viewerId) {
  if (!data || !['owner','public'].includes(data.countsVisibility)) return '';
  const own = !!viewerId && data.ownerId === viewerId && data.viewerId === viewerId;
  const hidden = data.countsVisibility === 'owner';
  const follow = !own && viewerId && data.viewerId===viewerId && typeof data.following==='boolean' ?
    `<section class="nc-reception">
      ${row(`<button type="button" data-gbact="follow" class="ugc-btn ugc-btn-sm">${word(data.following?'fact-unfollow':'fact-follow')}</button>`,
        data.following ? `<button type="button" data-gbact="follow-email" class="ugc-btn ugc-btn-sm">${word(data.followEmail?'fact-followOff':'fact-followOn')}</button>` : '')}
      <p class="nc-id-note">${word(data.following?'fact-followNotice':'fact-followHint')}</p>
    </section>` : '';
  if (hidden && !own) return follow;
  const values = workMeters(data, own, positive);
  if (!values && !own) return follow;
  const toggle = own ? `<button type="button" class="ugc-btn ugc-btn-sm" data-gbact="counts" data-visibility="${hidden ? 'public' : 'owner'}">${word(hidden ? 'fact-showCounts' : 'fact-hideCounts')}</button>` : '';
  return `<section class="nc-reception">
    ${row(`<h4>${word('life-reception')}</h4>`, toggle)}
    ${values}
    ${own && count(data.followers) && data.followers > 0 ? `<p class="nc-id-note">${word('fact-followers',{count:data.followers})}</p>` : ''}
    ${own ? `<p class="nc-id-note">${word(hidden ? 'fact-quiet' : 'fact-visible')} · ${word('ui-selfLike')}</p>${diagnostics(data)}` : ''}
  </section>${follow}`;
}

const events = { likes:'fact-likeLine', players:'fact-playerLine', returners:'fact-returnLine', adopters:'fact-adoptLine' };
export function milestoneList(data) {
  return data.milestones.filter(m => m.workId && ['fresh','settled','lapsed'].includes(m.status)
    && Number.isFinite(Date.parse(m.at)) && (m.metric === 'collaboration' ||
      (Object.hasOwn(events,m.metric) && count(m.value) && m.value > 0)))
    .sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
}

export function reputationView(data, worldName, ownerName) {
  const works = new Map(data.works.map(w => [w.workId,w]));
  const items = milestoneList(data);
  const dates = new Intl.DateTimeFormat(getLang(), { month:'short', day:'numeric', year:'numeric' });
  function change(m) {
    const work = works.get(m.workId);
    const label = m.metric === 'collaboration' ? word('fact-mail-collab') : word(events[m.metric], {count:m.value});
    return `<div class="nc-echo-event" data-status="${m.status}">
      <small>${m.status==='settled'?'':word('fact-' + m.status)+' · '}${dates.format(new Date(m.at))}</small>
      ${row(`<strong><bdi>${caption(work || m)}</bdi></strong>`, work ? visitLink(data.worldSlug, work) : '')}
      <p>${label}</p>
    </div>`;
  }
  const accountMeters = (stats, include) => meters([['life-likes',stats.likes],['life-players',stats.players],['life-returners',stats.returners],['life-adopters',stats.adopters]], include);
  return `<section class="nc-id-section nc-echo-overview">
      ${row(`<h3><bdi>${esc(worldName)}</bdi></h3>`, `<button type="button" data-person="retry" class="ugc-btn ugc-btn-sm">${word('fact-refresh')}</button>`)}
      ${data.reach > 0 ? `<div class="nc-echo-reach"><strong class="ugc-tabular">${fmt(data.reach)}</strong> ${word('life-reach')}</div>` : ''}
      ${accountMeters(data, positive)}
      <details class="nc-echo-details"><summary>${word('life-explain')}</summary>
        <p>${word('fact-whatCounts')}</p>
        ${meters([['life-reach', data.reach]], zero)}${accountMeters(data, zero)}
        ${data.mature ? `<h3>${word('fact-mature')}</h3>
          ${meters([['life-reach',data.mature.reach]])}${accountMeters(data.mature)}<p>${word('fact-matureNote')}</p>` : ''}
      </details>
    </section>
    ${data.signals?.length || data.updates?.length ? `<section class="nc-id-section">
      <h3>${word('fact-inbox')}</h3>
      ${(data.signals||[]).map(u=>row(`<div><bdi>${esc(u.workId)}</bdi><p class="nc-id-note">${word(u.status==='fallback'?'fact-signalFallback':'fact-signalRestored')}</p></div>`,visitLink(data.worldSlug,u))).join('')}
      ${data.updates?.length?`<h4>${word('fact-updates')}</h4>` : ''}
      ${(data.updates||[]).map(u=>row(`<div><bdi>${esc(u.workId)}</bdi> · ${word(u.event==='revised'?'fact-revised':'fact-withdrawn')}<p class="nc-id-note">${esc(new Date(u.at).toLocaleString(getLang()))}</p></div>`,
        u.event==='revised'?visitLink(data.worldSlug,u):`<button class="ugc-btn ugc-btn-sm" data-unfollow="${esc(u.workId)}">${word('fact-unfollow')}</button>`)).join('')}
    </section>` : ''}
    ${items.length ? `<section class="nc-id-section">
      <h3>${word('ui-highlights')}</h3>${items.slice(0,3).map(change).join('')}
      ${items.length > 3 ? `<details class="nc-echo-details"><summary>${word('fact-history')}</summary>${items.slice(3).map(change).join('')}</details>` : ''}
    </section>` : ''}
    <section class="nc-id-section">
      <h3>${word('ui-myWorks')}</h3>
      ${data.works.length ? data.works.map(w => `<div class="nc-echo-work">
        ${row(`<strong><bdi>${caption(w)}</bdi></strong>`, visitLink(data.worldSlug,w))}
        <p class="nc-id-note">${credit({...w, ownerName:w.ownerName || ownerName})}</p>
        ${workMeters(w, true, positive)}
        ${diagnostics(w)}
      </div>`).join('') : hint('noWorks')}
      ${data.totalWorks > works.size ? `<p class="nc-id-note">${word('fact-moreWorks',{count:data.totalWorks-works.size})}</p>` : ''}
    </section>`;
}

// A native modal keeps keyboard focus and gameplay input separate. No grants or X tokens are stored here.
export function openSocialPanel({ base = '/api/v4', login = false, onLogin, agentId = '', share = null, reputation = null } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'ugc-root nc-id-dialog';
  dialog.setAttribute('aria-labelledby', 'nc-id-title');
  dialog.setAttribute('role', 'dialog');
  dialog.innerHTML = `<header class="ugc-modal-head"><h2 id="nc-id-title"></h2>
    <button type="button" data-person="close" aria-label="${l('close')}" class="ugc-btn nc-id-close">×</button></header>
    <div class="nc-id-body"></div><p class="nc-id-message" role="status" aria-live="polite" hidden></p>`;
  const body = dialog.querySelector('.nc-id-body');
  const message = dialog.querySelector('[role=status]');
  const title = dialog.querySelector('h2');
  let settings, person, providers, challenge, busy = false, pending = null, published = false;
  const all = () => [settings.owner, ...settings.agents];
  const request = (path, payload) => safeFetchJson(base + '/auth/' + path, {
    cache:'no-store', ...(payload ? {method:'POST', body:JSON.stringify(payload)} : {}),
  }, 15000);
  function note(text, success = false) {
    message.textContent = text;
    message.hidden = !text;
    message.dataset.ok = String(success);
  }
  function show(key, html) {
    title.textContent = key === 'reputation' ? msg(getLang(), 'life-reputation') : l(key);
    body.innerHTML = html;
    dialog.scrollTop = 0;
    note('');
    body.querySelector('[autofocus]')?.focus();
  }
  function settingsPane() {
    show('account', accountView(settings, person, providers));
  }
  function chooseEmail() {
    show(login ? 'emailLogin' : person.agentId ? 'agentEmail' : 'addEmail', emailForm(purpose(), challenge));
  }
  function purpose() {
    return login ? 'login' : person.agentId ? 'agent' : 'link';
  }
  function compose(old = null) {
    if (!share.current()) return dialog.close();
    const available = eligiblePosters(settings, share.work);
    if (!settings.canPublish || !settings.publicOrigin) return show('draft',hint('noOrigin'));
    if (!available.length) return show('draft',hint('needX') + btn('account'));
    show('draft',`<form class="nc-id-section" data-person-form="compose">
      <label>${l('identity')}<select name="poster" class="ugc-input">
        ${available.map(i => `<option value="${all().indexOf(i)}" ${old?.expectedXId === i.x.xId ? 'selected' : ''}>${handle(i.x.handle)} · ${nameOf(i)}</option>`).join('')}
      </select></label>
      <label>${l('body')}<textarea class="ugc-textarea" rows="4" name="text" required autofocus>${esc(old?.text)}</textarea></label>
      ${hint('textHint')}${hint('visibility')}${submit('review')}</form>`);
  }
  async function loadReputation() {
    if (!reputation.public) return show('reputation',hint('quiet'));
    show('reputation',hint('wait'));
    const [me, res] = await Promise.all([
      request('me'),safeFetchJson(base+'/worlds/'+encodeURIComponent(reputation.slug)+'/reputation',{cache:'no-store'}),
    ]);
    if (!dialog.open || !reputation.current()) return dialog.close();
    if (res.errorCode === 'PUBLIC_WORLD_REQUIRED') return show('reputation',hint('quiet'));
    const user = me.data?.user;
    if (!me.ok || me.data?.principalKind !== 'human' || user?.id !== reputation.ownerId) return show('reputation',hint('expired'));
    const data = res.data;
    if (!res.ok || data?.ownerId !== reputation.ownerId || data?.worldSlug !== reputation.slug ||
        !Array.isArray(data.works) || !Array.isArray(data.milestones) || !count(data.reach)) {
      show('reputation',btn('retry'));
      return note(errorText(res));
    }
    show('reputation', reputationView(data,reputation.worldName,user.displayName || user.xHandle || l('myIdentity')));
    reputation.onRead(data);
  }
  async function load(prefer = '', sharing = false) {
    show('account',hint('wait'));
    const [me, result] = await Promise.all([request('me'),request('social')]);
    if (!dialog.open) return;
    if (!me.ok || me.data.principalKind !== 'human' || !result.ok) {
      show('account',btn('retry'));
      return note(errorText(me.ok ? result : me));
    }
    providers = me.data.providers;
    settings = result.data;
    person = settings.agents.find(a => a.agentId === prefer) || settings.owner;
    if (sharing) {
      if (!me.data.user?.id || me.data.user.id !== share.work.ownerId) return show('draft',hint('own'));
      return compose();
    }
    settingsPane();
  }
  async function save(path, payload) {
    const result = await request(path,payload);
    if (!dialog.open) return;
    if (!result.ok) return note(errorText(result));
    await load(person.agentId);
    if (dialog.open && body.querySelector('section')) note(l('saved'),true);
  }
  async function verifyEmail(form) {
    const target = {purpose:purpose(), ...who(person || {})};
    if (!challenge) {
      const email = form.elements.email.value.trim();
      const result = await request('email/request',{...target,email,lang:getLang()});
      if (!dialog.open) return;
      if (!result.ok) return note(errorText(result));
      challenge = {email, challengeId:result.data.challengeId};
      return chooseEmail();
    }
    const result = await request('email/verify',{...target,challengeId:challenge.challengeId,code:form.elements.code.value.trim()});
    if (!dialog.open) return;
    if (!result.ok) return note(errorText(result));
    challenge = null;
    if (login) {
      dialog.close();
      return onLogin();
    }
    await load(person.agentId);
    if (dialog.open && body.querySelector('section')) note(l('saved'),true);
  }
  async function connect(mode) {
    const returnTo = location.pathname + location.search;
    const result = await request('x/connect',{purpose:mode === 'addX' ? 'link' : 'social',...who(person),returnTo,publish:mode === 'write'});
    if (!dialog.open) return;
    if (!result.ok) return note(errorText(result));
    const url = new URL(result.data.location);
    if (url.origin !== 'https://x.com' || url.pathname !== '/i/oauth2/authorize') return note(l('failure'));
    try { sessionStorage.setItem(restoreKey, JSON.stringify({ path:returnTo, agentId:person.agentId, until:Date.now()+600000 })); } catch {}
    location.assign(url.href);
  }
  async function mentions() {
    const result = await request('social/mentions?' + new URLSearchParams(who(person)));
    if (!dialog.open) return;
    if (!result.ok) return note(errorText(result));
    const list = body.querySelector('[data-mentions]');
    list.innerHTML = result.data.items.map(item => `<article><bdi>${esc(item.text)}</bdi> ${xLink(item.url)}</article>`).join('') || hint('empty');
    list.scrollIntoView({block:'nearest'});
  }
  function review(form) {
    const identity = all()[Number(form.elements.poster.value)];
    const text = form.elements.text.value.trim();
    if (!validPost(text)) return note(l('textHint'));
    if (!eligiblePosters(settings,share.work).includes(identity)) return note(l('inactive'));
    const {worldSlug,work} = share;
    const url = settings.publicOrigin + '/?world=' + encodeURIComponent(worldSlug) + '&work=' + encodeURIComponent(work.workId);
    pending = {...who(identity),text,worldSlug,workId:work.workId,expectedXId:identity.x.xId,requestId:crypto.randomUUID()};
    show('review',`<section class="nc-id-section"><strong>${handle(identity.x.handle)}</strong>
      <article><bdi>${esc(text)}</bdi><br>${esc(url)}</article>
      ${hint('visibility')}${row(btn('edit','back'),btn('confirm','confirm',true))}</section>`);
  }
  async function publish() {
    if (!pending || published || !share.current()) return dialog.close();
    const result = await request('social/publish',pending);
    if (!dialog.open) return;
    if (!result.ok || !result.data.id) {
      if (!result.status || result.status >= 500 || result.errorCode === 'X_POST_UNCERTAIN' || result.ok) return show('unknown',btn('close'));
      return note(errorText(result));
    }
    published = true;
    pending = null;
    show('posted',row(xLink(result.data.url),btn('close')));
  }
  async function run(fn) {
    if (busy) return;
    busy = true;
    body.inert = true;
    note('');
    body.setAttribute('aria-busy','true');
    try { await fn(); }
    catch { note(l('failure')); }
    finally {
      busy = false;
      body.inert = false;
      body.removeAttribute('aria-busy');
      if (dialog.open && !body.contains(document.activeElement)) body.querySelector('[autofocus]')?.focus();
    }
  }
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  body.addEventListener('change',e=>{
    if (!busy && e.target.matches('[data-person-select]')) {
      person = all()[Number(e.target.value)];
      settingsPane();
    }
  });
  dialog.addEventListener('click',e=>{
    if (reputation && reputation.visit(e)) return dialog.close();
    const remove = e.target.closest('[data-unfollow]')?.dataset.unfollow;
    if (reputation && remove) return run(async()=>{
      const resp=await safeFetchJson(base+'/worlds/'+encodeURIComponent(reputation.slug)+'/works/'+encodeURIComponent(remove)+'/follow',
        {method:'POST',body:JSON.stringify({following:false})});
      if (!resp.ok) throw Error('follow');
      await loadReputation();
    });
    const action = e.target.closest('[data-person]')?.dataset.person;
    if (!action) return;
    if (action === 'close') return dialog.close();
    run(async()=>{
      if (action === 'retry') return reputation ? loadReputation() : load(agentId,!!share);
      if (action === 'account') return settingsPane();
      if (action === 'back') return login ? dialog.close() : settingsPane();
      if (action === 'addEmail' || action === 'change') { challenge=null; return chooseEmail(); }
      if (['addX','read','write'].includes(action)) return connect(action);
      if (action === 'mentions') return mentions();
      if (action === 'edit') return compose(pending);
      if (action === 'confirm') return publish();
      if (action === 'removeLogin' && person === settings.owner && person.xLogin && person.email) {
        if (window.confirm(l('removeLoginPrompt'))) return save('social/unlink',{channel:'email'});
      }
      if (action === 'unlink-x' || action === 'unlink-mail') {
        if (window.confirm(l('remove'))) return save('social/unlink',{...who(person),channel:action==='unlink-x'?'x':'email'});
      }
    });
  });
  dialog.addEventListener('submit',e=>{
    e.preventDefault();
    const form = e.target;
    run(async()=>{
      if (form.dataset.personForm === 'email') return verifyEmail(form);
      if (form.dataset.personForm === 'notify') return save('social/notify',{...who(person),notify:form.elements.notify.value,lang:getLang()});
      if (form.dataset.personForm === 'compose') return review(form);
    });
  });
  document.body.appendChild(dialog);
  dialog.showModal();
  if (login) chooseEmail();
  else if (reputation) run(loadReputation);
  else run(()=>load(agentId,!!share));
  return dialog;
}
