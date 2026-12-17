import { getLang, t, resolveText } from './i18n.js';
import { safeFetchJson } from './request.js';

const labels = new Map([
  ['world:read','read'], ['wish:read','wishes'], ['ticket:claim','claim'],
  ['scene:commit','commit'], ['comment:write','comment'],
  ['play.act','play'], ['mod.publish','publish'], ['life.act','life'],
]);
const optional = new Set(['play.act','mod.publish','life.act']);

export function pairingCode(value) {
  const code = String(value ?? '').trim().toUpperCase();
  return /^AGL-[A-HJ-NP-Z2-9]{6}$/.test(code) ? code : '';
}

export function verifyPreview(data, slug, now = Date.now()) {
  if (!data?.ok || data.worldSlug !== slug || !data.agentName || typeof data.agentName !== 'string'
    || !Number.isFinite(data.expiresAt) || data.expiresAt <= now
    || !Array.isArray(data.scopes) || !data.scopes.length
    || !data.scopes.every(key => labels.has(key))) return null;
  return { name:data.agentName, expiresAt:data.expiresAt, scopes:[...new Set(data.scopes)] };
}

function available(preview, key) {
  if (!optional.has(key)) return true;
  return preview.mode === 'open' && (key !== 'mod.publish' || preview.scopes.includes('scene:commit'));
}

export function selectedScopes(preview, choices) {
  return preview.scopes.filter(key => !optional.has(key) || (available(preview,key) && choices.has(key)));
}

function timeLeft(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2,'0')}`;
}

export function mountAgentPairing({
  card, modal, trigger, auth, world, slug, login, profile, saveProfile,
  invite, command, copy, base, consentVersion, onArrival, onLeave, onRevoke, refresh, escapeHtml, iconSvg,
}) {
  const tr = (key, args) => t('pair.' + key, args);
  const esc = escapeHtml;
  const icon = key => iconSvg(key, 'ugc-ic');
  const post = (action, data) => safeFetchJson(`${base}/auth/device/${action}`, {
    method:'POST', body:JSON.stringify(data), cache:'no-store',
  });
  const linkCode = new URLSearchParams(location.search).get('device_code');
  let pendingLink = linkCode !== null;
  let entered = pairingCode(linkCode);
  let view = pendingLink ? (entered ? 'start' : 'error') : 'invite';
  let problem = 'failed';
  let review = null, receipt = null;
  let busy = false, generation = 0, timer, returnFocus;
  const choices = new Set();
  const field = selector => card.querySelector(selector);
  const isOpen = () => !modal.hidden;
  const isCurrent = ctx => ctx && ctx.owner === auth.user?.id && ctx.world === slug()
    && ctx.tier === world()?.dataLicenseTier && ctx.mode === world()?.visibility;
  const ready = () => review && isCurrent(review) && review.expiresAt > Date.now()
    && review.code === entered && selectedScopes(review,choices).length > 0;
  const btn = (action, label, primary = false, symbol = '', extra = '') =>
    `<button type="button" class="ugc-btn${primary ? ' ugc-btn-primary' : ''}" data-dact="${action}"
      ${busy ? 'disabled' : ''} ${extra}>${symbol ? icon(symbol) : ''}${esc(label)}</button>`;
  const note = (key, cls = '') => `<p class="pair-note ${cls}">${esc(tr(key))}</p>`;
  const row = (...items) => `<div class="pair-actions">${items.join('')}</div>`;
  const decline = () => btn('close',tr('later'));
  const scope = key => esc(tr(labels.get(key)));
  const badge = `<span class="pair-badge" aria-hidden="true">
    <svg viewBox="0 0 56 56" fill="none"><path d="M28 19V9" stroke="#ffcea5" stroke-width="3"/><circle cx="28" cy="8" r="3.2" fill="#fff2bd"/>
    <rect x="5" y="26" width="46" height="12" rx="5" fill="#ec8058"/>
    <rect x="9" y="15" width="38" height="31" rx="13" fill="#ffe7c4"/>
    <rect x="13" y="21" width="30" height="18" rx="8" fill="#282339"/>
    <path d="M22 28v4m12-4v4" stroke="#7df2da" stroke-width="3.5" stroke-linecap="round"/></svg></span>`;
  function grantList() {
    const grants = auth.grants.filter(g=>g.grantId && g.grantId !== receipt?.grantId);
    return !grants.length ? '' : `<details class="pair-fold"><summary>${esc(tr('manage'))} · ${grants.length}</summary>
      ${grants.map(g=>`<div class="pair-grant"><span>${esc(g.agentName)} · ${esc(g.worldSlug || '*')}</span>
      ${btn('revoke', t('connect.revoke'),false,'',`data-grant="${esc(g.grantId)}"`)}</div>`).join('')}</details>`;
  }
  function invitation() {
    const zh = getLang() === 'zh-CN';
    const curSlug = slug() === 'polite-coast' ? 'nice-city' : (slug() || 'nice-city');
    const guestGateBanner = !auth.authenticated
      ? `<div class="pair-note" style="padding:10px 12px;border-radius:12px;background:rgba(240,180,90,.12);border:1px solid rgba(240,180,90,.36);margin-bottom:10px">
          <strong>${esc(zh ? '先确认种子资格，避免白跑一趟' : 'Seed invite required before pairing')}</strong><br>
          ${esc(zh ? '游客可免码逛城；带自己的 AI 搭档认领地块并写入公网世界需要种子邀请码。' : 'Guests explore free without a code; pairing your own AI agent to claim plots & build requires a seed invite.')}
          <div style="margin-top:8px"><a class="ugc-btn ugc-btn-primary ugc-btn-sm" href="/apply?world=${esc(curSlug)}" style="text-decoration:none">${esc(zh ? '申请种子邀请码 →' : 'Request Seed Invite →')}</a></div>
        </div>`
      : '';
    return `${guestGateBanner}${note('intro')}
      ${btn('copy-prompt', tr('copy'), Boolean(auth.authenticated), 'copy')}
      <div class="pair-feedback" role="status" hidden></div>
      <details class="pair-fold"><summary>${esc(tr('manual'))}</summary>
        <form class="pair-entry"><input class="ugc-input" aria-label="${esc(tr('code'))}" data-pfield="userCode"
          autocomplete="off" autocapitalize="characters" placeholder="AGL-XXXXXX" maxlength="12" required>
          <button type="submit" class="ugc-btn" disabled>${esc(tr('view'))}</button></form></details>
      <details class="pair-fold"><summary>${esc(tr('advanced'))}</summary>
        <div class="pair-stack">
        ${['agentName','persona'].map(key=>`<label>${esc(tr(key === 'agentName' ? 'nickname' : 'persona'))}
          <input class="ugc-input" data-pfield="${key}" maxlength="${key === 'agentName'?40:140}" value="${esc(profile[key])}"></label>`).join('')}
        <pre class="ugc-cmd-pre" data-el="connect-cmd">${esc(command())}</pre>
        ${btn('copy-cmd',t('connect.copyCmd'),false,'copy')}</div></details>
      ${grantList()}<div class="pair-fine">${icon('lock')}${note('noKey')}</div>`;
  }
  function permissions() {
    const basic = review.scopes.filter(key=>!optional.has(key));
    const extra = review.scopes.filter(key=>optional.has(key) && available(review,key));
    const unavailable = review.scopes.filter(key=>!available(review,key));
    return `<div class="pair-match"><strong dir="auto">${esc(review.name)}</strong>
      <span><span class="pair-code">${esc(review.code)}</span>
      <small data-countdown>${esc(tr('remaining',{time:timeLeft(review.expiresAt-Date.now())}))}</small></span></div>
      ${note('match')}
      ${basic.length ? `<ul class="pair-scopes">${basic.map(key=>`<li>${icon('check')}${scope(key)}</li>`).join('')}</ul>` : ''}
      ${extra.length ? `<fieldset class="pair-options"><legend>${esc(tr('optional'))}</legend>
        ${extra.map(key=>`<label><input type="checkbox" data-scope="${key}" ${choices.has(key)?'checked':''}>${scope(key)}</label>`).join('')}
      </fieldset>` : ''}
      ${unavailable.length ? `<p class="pair-note pair-small">${esc(tr('unavailable'))} · ${unavailable.map(scope).join(' · ')}</p>` : ''}
      ${note('until')}${note('grantNotice','pair-small')}
      <p class="pair-note" data-empty ${ready()?'hidden':''}>${esc(tr('noScopes'))}</p>
      ${row(decline(),btn('terms',tr('terms'),true,'',ready()?'':'disabled'))}`;
  }
  function license() {
    const strict = review.tier === 'private_strict';
    const open = review.mode === 'open' && !strict;
    const terms = t(strict ? 'consent.strictCheck' : open ? 'consent.openLabel' : 'consent.privateCheck');
    return `<div class="pair-summary"><strong dir="auto">${esc(review.name)}</strong> · ${esc(review.code)}
      <p>${selectedScopes(review,choices).map(scope).join(' · ')}</p></div>
      <p class="pair-note">${esc(tr('holder',{name:auth.user.displayName || auth.user.xHandle || auth.user.id}))}</p>
      <p class="pair-note pair-rights">${esc(terms)}</p>
      ${strict ? '' : note(open?'train':'privateTrain','pair-training')}
      <label class="pair-consent"><input type="checkbox" data-consent="connect" ${busy ? 'checked disabled':''}>
        ${esc(tr('accept'))}</label>
      ${row(btn('back',tr('back')),btn('approve-device',tr('allow'),true,'check','disabled'))}`;
  }

  function render(focus = true) {
    if (!isOpen()) return;
    let title, body;
    switch (view) {
      case 'invite':
        title = 'invite'; body = invitation(); break;
      case 'login':
        title = 'request';
        body = `${note('match')}<div class="pair-code">${esc(entered)}</div>${row(decline(),btn('login',tr('login'),true))}`; break;
      case 'review':
        title = 'request'; body = permissions(); break;
      case 'license':
        title = 'license'; body = license(); break;
      case 'waiting':
      case 'timeout':
      case 'done':
        title = view === 'done' ? 'done' : 'waiting';
        body = `<strong class="pair-name" dir="auto">${esc(receipt.name)}</strong>
          ${view === 'done' ? '' : note(view === 'timeout' ? 'noResponse' : 'waitHint')}
          ${view === 'waiting' ? '<progress class="pair-wait" aria-hidden="true"></progress>' : ''}
          ${row(btn('revoke', t('connect.revoke')),view === 'timeout' ? btn('again',tr('again'),true) : btn('close',tr('return'),view==='done'))}
          ${view === 'waiting' ? '' : btn('invite',tr('inviteAgain'))}${grantList()}`; break;
      case 'error':
        title = 'request';
        body = `${note(problem,'pair-error')}${grantList()}
          ${row(btn('reset',tr('other')),entered && ['failed','confirmError'].includes(problem) ?
            btn('retry',tr('retry'),true) : decline())}`; break;
      default:
        title = 'loading'; body = note('match');
    }
    const city = world();
    card.dataset.state = view;
    card.innerHTML = `<header class="pair-head">${badge}<div>
      <div class="pair-world">${icon('pin')}${esc(slug() === 'polite-coast' ? tr('coast') : resolveText(city?.nameI18n) || city?.name || slug())}</div>
      <h2 id="ugc-connect-title">${esc(tr(title))}</h2></div>
      <button class="pair-close" type="button" data-dact="close" aria-label="${esc(t('connect.closeAria'))}" ${busy?'disabled':''}>${icon('close')}</button></header>
      ${body}`;
    if (focus) {
      card.scrollTop = 0;
      card.focus({preventScroll:true});
    }
  }

  function stop() {
    generation++;
    clearTimeout(timer);
    busy = false;
  }
  function reset() {
    stop();
    review = receipt = null;
    choices.clear();
    view = 'invite';
    entered = '';
  }
  function fail(key) {
    stop();
    review = receipt = null;
    view = 'error';
    problem = key;
    render();
  }
  function watchExpiry() {
    if (!review) return;
    const ms = review.expiresAt - Date.now();
    if (ms <= 0) return fail('expired');
    const label = field('[data-countdown]');
    if (label) label.textContent = tr('remaining',{time:timeLeft(ms)});
    timer = setTimeout(watchExpiry, Math.min(ms,1000));
  }
  async function preview() {
    stop();
    choices.clear();
    review = null;
    if (!entered) return fail('failed');
    if (!auth.loaded || !auth.authenticated) {
      view = auth.loaded || auth.fetchFailed ? 'login' : 'start';
      return render();
    }
    const id = generation;
    const current = {world:slug(),owner:auth.user?.id,tier:world()?.dataLicenseTier,mode:world()?.visibility,code:entered};
    if (!current.owner || !current.tier) return fail('wrong');
    view = 'loading';
    render();
    const result = await post('preview',{userCode:entered,worldSlug:current.world});
    if (id !== generation) return;
    if (!isCurrent(current)) return fail('failed');
    const data = result.ok && verifyPreview(result.data,current.world);
    if (!data) {
      if (result.status === 409) {
        await refresh();
        if (generation !== id) return;
      }
      return fail(errorKey(result));
    }
    review = {...data,...current};
    view = 'review';
    render();
    watchExpiry();
  }
  function errorKey(result) {
    return ({DEVICE_CODE_EXPIRED:'expired',DEVICE_CODE_ALREADY_USED:'used',DEVICE_WORLD_MISMATCH:'wrong',RATE_LIMITED:'rate'})[result.errorCode] || 'failed';
  }
  async function approve() {
    if (busy || view !== 'license' || !field('[data-consent]')?.checked) return;
    if (!ready()) return fail('failed');
    stop();
    busy = true;
    const id = generation, request = review;
    render(false);
    const result = await post('approve',{
      worldSlug:request.world, userCode:request.code, scopes:selectedScopes(request,choices),
      pairingConsent:{accepted:true,version:consentVersion,tier:request.tier},
    });
    if (id !== generation) return;
    busy = false;
    if (!isCurrent(request)) return fail('failed');
    const data = result.data;
    if (!result.ok || !data?.grantId || !data.agentId || !data.consentRecordId) {
      if (!result.status || result.status >= 500 || result.status === 409 || result.ok) {
        await refresh();
        if (generation !== id) return;
        return fail('confirmError');
      }
      return fail(errorKey(result));
    }
    entered = '';
    review = null;
    receipt = {world:request.world, owner:request.owner, tier:request.tier, mode:request.mode,
      grantId:data.grantId, agentId:data.agentId, name:data.agentName || request.name, expiresAt:request.expiresAt};
    auth.grants.push({grantId:receipt.grantId,worldSlug:receipt.world,agentName:receipt.name});
    clearLink();
    waitForExchange();
  }
  function waitForExchange() {
    stop();
    const id = generation;
    const end = Date.now() + 60000;
    view = 'waiting';
    render();
    async function poll() {
      const status = await post('status',{grantId:receipt.grantId});
      if (id !== generation) return;
      if (!isCurrent(receipt) || [401,403,404,410].includes(status.status)) {
        auth.grants = auth.grants.filter(g=>g.grantId !== receipt.grantId);
        void refresh();
        return fail('cancelled');
      }
      if (status.ok && status.data?.connected === true) {
        if (status.data.agentId !== receipt.agentId || status.data.worldSlug !== receipt.world) return fail('failed');
        view = 'done';
        const {name, agentId, world:worldSlug,owner,grantId} = receipt;
        if (isOpen()) close();
        onArrival({name,agentId,worldSlug,owner,grantId,caption:tr('arrived',{name})});
        return;
      }
      if (status.ok && status.data.connected === false && Date.now() >= receipt.expiresAt) return fail('expired');
      if (Date.now() >= end) {
        view = 'timeout';
        return render();
      }
      timer = setTimeout(poll, status.ok ? 1600 : 3500);
    }
    timer = setTimeout(poll,700);
  }
  function clearLink() {
    const url = new URL(location.href);
    if (!url.searchParams.has('device_code')) return;
    url.searchParams.delete('device_code');
    history.replaceState(history.state,'',url);
  }
  function open() {
    if (!isOpen()) returnFocus = document.activeElement;
    modal.hidden = false;
    if (view === 'start' || (view === 'login' && auth.authenticated)) return void preview();
    render();
  }
  function close() {
    if (busy || !isOpen()) return;
    if (!receipt) reset();
    modal.hidden = true;
    card.replaceChildren();
    clearLink();
    (returnFocus?.isConnected && returnFocus !== document.body ? returnFocus : trigger)?.focus();
    if (pendingLink) {
      pendingLink = false;
      onLeave();
    }
  }
  function sync() {
    if ((receipt || review) && !isCurrent(receipt || review)) {
      reset();
      render();
    }
    if (!isOpen() || busy) return;
    if (view === 'start' || (view === 'login' && auth.authenticated)) void preview();
    else if ((view === 'invite' && !card.contains(document.activeElement)) || view === 'error') render(false);
  }
  async function revoke(button) {
    const grantId = button.dataset.grant || receipt?.grantId;
    if (!grantId) return;
    const waiting = view === 'waiting';
    stop();
    const id = generation;
    busy = true;
    button.disabled = true;
    const result = await safeFetchJson(`${base}/auth/grants/${encodeURIComponent(grantId)}/revoke`,{method:'POST',body:'{}'});
    if (generation !== id) return;
    busy = false;
    if (!result.ok) {
      if (waiting) waitForExchange();
      else render();
      const error = document.createElement('p');
      error.className = 'pair-note pair-error';
      error.textContent = tr('confirmError');
      card.append(error);
      return;
    }
    auth.grants = auth.grants.filter(g=>g.grantId!==grantId);
    onRevoke(grantId);
    if (receipt?.grantId === grantId) reset();
    else if (waiting) return waitForExchange();
    render();
  }
  modal.addEventListener('input', e=>{
    const key = e.target.dataset.pfield;
    if (key === 'userCode') {
      field('[type="submit"]').disabled = !pairingCode(e.target.value);
    } else if (key === 'agentName' || key === 'persona') {
      profile[key] = e.target.value;
      saveProfile(profile);
      field('[data-el="connect-cmd"]').textContent = command();
    }
  });
  modal.addEventListener('submit', e=>{
    e.preventDefault();
    if (view !== 'invite' || busy) return;
    entered = pairingCode(field('[data-pfield="userCode"]').value);
    if (entered) void preview();
  });
  modal.addEventListener('change', e=>{
    const key = e.target.dataset.scope;
    if (view === 'review' && optional.has(key)) {
      if (e.target.checked) choices.add(key);
      else choices.delete(key);
      field('[data-dact="terms"]').disabled = !ready();
      field('[data-empty]').hidden = ready();
    }
    if (view === 'license' && e.target.dataset.consent === 'connect') {
      field('[data-dact="approve-device"]').disabled = !e.target.checked || !ready();
    }
  });
  modal.addEventListener('click',async e=>{
    const button = e.target.closest('[data-dact]');
    if (busy) return;
    if (e.target === modal) return close();
    if (!button) return;
    switch (button.dataset.dact) {
      case 'close': return close();
      case 'retry': return preview();
      case 'invite':
        reset();
        return render();
      case 'reset':
        clearLink();
        reset();
        render();
        field('.pair-fold').open = true;
        field('[data-pfield="userCode"]').focus();
        return;
      case 'login': {
        // Preserve manually entered codes through an external login redirect too.
        const url = new URL(location.href);
        url.searchParams.set('device_code',entered);
        history.replaceState(history.state,'',url);
        pendingLink = true;
        login();
        return;
      }
      case 'terms':
        if (!ready()) return fail('failed');
        view = 'license';
        return render();
      case 'back': view = 'review'; return render();
      case 'approve-device': return approve();
      case 'again': return waitForExchange();
      case 'revoke': return revoke(button);
      case 'copy-prompt':
      case 'copy-cmd': {
        const manual = button.dataset.dact === 'copy-cmd';
        const value = manual ? command() : invite();
        const ok = await copy(value);
        if (!card.contains(button)) return;
        const info = field('.pair-feedback');
        info.hidden = false;
        info.textContent = ok ? tr(manual ? 'cmdCopied' : 'copied') : t('toast.manualCopy');
        if (!ok) {
          const area = document.createElement('textarea');
          area.readOnly = true;
          area.value = value;
          area.setAttribute('aria-label',tr('reveal'));
          info.append(area);
          area.select();
        }
      }
    }
  });
  modal.addEventListener('keydown',e=>{
    if (e.key !== 'Tab') return;
    const items = [...card.querySelectorAll('a[href], button:enabled, input:enabled, summary, textarea')].filter(el=>el.getClientRects().length);
    if (!items.length) return;
    if (e.shiftKey && [items[0],card].includes(e.target)) {
      e.preventDefault();
      items.at(-1).focus();
    } else if (!e.shiftKey && e.target === items.at(-1)) {
      e.preventDefault();
      items[0].focus();
    }
  });
  return {open,close,isOpen,sync,reset,initial:pendingLink,render,dispose:stop};
}
