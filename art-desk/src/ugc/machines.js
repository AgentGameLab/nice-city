import { CHUNK_SIZE_M } from '../../tools/wishdesk-contract.mjs';
import { safeFetchJson } from './request.js';
import { recordFunnelEvent } from './plot-hud.js';
import { t, getLang, resolveText } from './i18n.js';
import { msg } from './fluent.js';

function machineChunk(x, z) {
  return 'c_' + Math.floor(x / CHUNK_SIZE_M) + '_' + Math.floor(z / CHUNK_SIZE_M);
}

function sameInstance(a, b) {
  return a.nodeId === b.nodeId && a.workId === b.workId && a.subjectRev === b.subjectRev &&
    a.generation === b.generation && a.expected && b.expected && a.expected.runtimeEpoch === b.expected.runtimeEpoch &&
    a.expected.policyVer === b.expected.policyVer;
}

// A signed-out visitor can try one ordinary action locally. The step comes from the public menu's
// `next`; a chorus contribution is credited and never tried, and nothing here is ever written.
export const TRIAL_MS = 6000;
export function guestTrial(item, event) {
  if (!item || !Array.isArray(item.actions) || !item.actions.includes(event) || event === item.chorus?.event) return null;
  const step = item.next?.[event];
  if (!step || typeof step.state !== 'string' || typeof step.visual !== 'string') return null;
  return { nodeId: item.nodeId, workId: item.workId, item, event, step };
}

// A trial stands only while the visitor faces the same, unchanged instance it began from.
// Any real step, instance change, revision change, departure or expiry ends it at once.
export function trialStands(trial, current, target, now) {
  return !!trial && !!current && now < trial.until && target === trial.nodeId && current.nodeId === trial.nodeId &&
    sameInstance(trial.item, current) && current.stateRev === trial.item.stateRev;
}

// Only authoritative visual state enters the local presentation layer. It never grants write access.
export function nearbyMachines(nodes, player, focus) {
  const build = player.mode === 'build';
  const anchor = build && nodes.get(focus?.nodeId)?.json?.transform?.p;
  const x = anchor?.[0] ?? player.x, z = anchor?.[2] ?? player.z;
  const chunks = new Map();
  let target, nearest = Infinity;
  for (const [id, rec] of nodes) {
    const { meta, transform } = rec.json;
    if (!meta?.interactive || !transform?.p) continue;
    const [px,,pz] = transform.p;
    const d = (x - px) ** 2 + (z - pz) ** 2;
    const selected = build && meta.workId === focus?.workId;
    if (d > 64 ** 2 && !selected) continue;
    const key = machineChunk(px, pz);
    const rank = id === focus?.nodeId && selected ? -1 : d;
    if (rank < nearest && (build ? selected : d <= 10 ** 2)) {
      nearest = rank;
      target = id;
    }
    chunks.set(key, Math.min(chunks.get(key) ?? Infinity, selected ? -1 : d));
  }
  return { target, chunks: [...chunks].sort((a,b) => a[1] - b[1]).slice(0,4).map(([k]) => k) };
}

export function mountMachines({ nodes, slug, player, focus, revision, authenticated, viewer = () => null,
  login, toast, instrument = null, nearby = null, tried = null }) {
  const url = '/api/v4/gai/v5/worlds/' + encodeURIComponent(slug);
  const bar = document.createElement('section');
  bar.className = 'nc-machine-bar nc-visit-actions';
  bar.hidden = true;
  bar.setAttribute('aria-live', 'polite');
  bar.tabIndex = -1; // holds keyboard focus while a visitor's trial shows no controls
  document.getElementById('stage').append(bar);
  const signals = new Set(), cache = new Map(), visible = new Map();
  let busy = false, stopped = false, view = '', run = 0, lastRev, receipt;
  // trial: a visitor's local, unsaved step. note: the one line left beside a machine for a visitor.
  let trial = null, note = null, lastTarget;
  function render(item, offline = false) {
    const sameWork = item && item.nodeId === focus()?.nodeId;
    // A local receipt belongs to one session and one transition. A public read never names an actor.
    const user = authenticated() && viewer();
    if (receipt && (!item || !user || receipt.userId !== user.id ||
        !sameInstance(receipt.item, item) || receipt.item.stateRev !== item.stateRev)) receipt = null;
    const guest = !authenticated();
    const trying = !offline && item && trial?.nodeId === item.nodeId ? trial : null;
    if (note && (!guest || note.nodeId !== item?.nodeId)) note = null;
    const status = offline ? 'offline' : busy ? 'pending' : trying ? 'trial' : receipt ? 'applied' : 'synced';
    const key = JSON.stringify([item, status, getLang(), sameWork, receipt && user.displayName, guest,
      trying?.step, note]);
    if (key === view) return;
    view = key;
    // Keep keyboard focus in the bar when its controls are rebuilt.
    const active = document.activeElement;
    const focused = active && bar.contains?.(active) ? active.dataset?.event || 'any' : null;
    bar.hidden = !item && !offline;
    bar.replaceChildren();
    if (bar.hidden) return;
    const feedback = document.createElement('small');
    feedback.className = 'nc-machine-feedback';
    feedback.dataset.status = status;
    const rev = item ? ' · v' + item.stateRev : '';
    if (offline) feedback.textContent = '⚠ ' + t('machine.error');
    else if (busy) feedback.textContent = msg(getLang(), 'ui-wait');
    else if (trying) feedback.textContent = msg(getLang(), 'machine-trial-active');
    else if (receipt) {
      const name = user.displayName ? user.displayName + ' · ' : '';
      feedback.textContent = '✓ ' + name + t('gb.applied') + rev;
    } else feedback.textContent = t('toast.liveSyncBadge') + rev;
    bar.append(feedback);
    if (!item) return;
    const label = document.createElement('span');
    const node=nodes.get(item.nodeId)?.json;
    bar.dataset.instrument = node?.params?.haven?.kind==='organ' ? 'organ' : '';
    const text=id=>resolveText(item.labels?.[id]) || id.replaceAll('_',' ');
    const shown = trying ? resolveText(trying.step.label) || trying.step.state.replaceAll('_',' ') : text(item.state);
    label.textContent = sameWork ? shown : (resolveText(node?.meta?.titleI18n) || node?.name || item.nodeId) + ' · ' + shown;
    bar.append(label);
    if (trying) {
      // Nothing to press while the unsaved step is shown. The real controls return with the real state.
      if (focused) bar.focus({ preventScroll: true });
      return;
    }
    if (item.nodeId==='moon_organ' && item.state==='quiet' && bar.dataset.instrument==='organ') {
      const hint=document.createElement('small');
      hint.className='mb-hint';
      hint.textContent=msg(getLang(),'mb-first-approach-organ');
      bar.append(hint);
    }
    for (const event of item.actions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.disabled = busy;
      button.textContent = text(event);
      button.dataset.event = event;
      if (event===item.chorus?.event) {
        button.dataset.contribution='true';
        button.textContent+='  '+item.chorus.count+' / '+item.chorus.goal;
        if(item.nodeId==='moon_organ' && bar.dataset.instrument==='organ'){
          const target=document.createElement('small');
          target.textContent=msg(getLang(),'mb-work-harbor-lantern');
          button.prepend(target);
        }
      }
      button.addEventListener('click', () => act(item, event));
      bar.append(button);
    }
    if (note) {
      const line = document.createElement('small');
      line.className = 'nc-machine-note';
      line.textContent = msg(getLang(), 'machine-trial-' + note.kind);
      const signIn = document.createElement('button');
      signIn.type = 'button';
      signIn.dataset.event = 'login';
      signIn.className = 'nc-machine-login';
      signIn.textContent = msg(getLang(), 'ui-login');
      signIn.addEventListener('click', () => login());
      bar.append(line);
      bar.append(signIn);
    }
    if (focused) (bar.querySelector('[data-event="' + CSS.escape(focused) + '"]') || bar.querySelector('button') || bar)
      .focus({ preventScroll: true });
  }
  function endTrial(target) {
    // Back to the real state. A visitor still facing the machine keeps one line about signing in.
    note = !authenticated() && target === trial.nodeId ? { nodeId: trial.nodeId, kind: 'saved' } : null;
    trial = null;
  }
  function apply(target) {
    let selected;
    lastTarget = target;
    signals.clear();
    visible.clear();
    for (const { items } of cache.values()) for (const item of items) {
      const meta = nodes.get(item.nodeId)?.json.meta;
      if (!meta?.interactive || item.workId !== meta.workId || meta.subjectRev !== item.subjectRev) continue;
      visible.set(item.nodeId,item);
      if (target === item.nodeId) selected = item;
    }
    const point = nodes.get(target)?.json?.transform?.p;
    const entry = point && cache.get(machineChunk(point[0], point[2]));
    const offline = entry?.offline || entry?.floors?.has(target);
    if (trial && (offline || authenticated() || !trialStands(trial, selected, target, performance.now()))) endTrial(target);
    // The trial replaces only its own machine's signal, through the same reaction path as a real step.
    for (const item of visible.values()) {
      const visual = trial?.nodeId === item.nodeId ? trial.step.visual : item.visual;
      if (visual) signals.add(item.workId + '/' + visual);
    }
    render(selected, !!offline);
  }
  let pending = false;
  async function poll() {
    if (stopped || document.hidden || busy || pending) return;
    const epoch = ++run, rev = revision();
    if (lastRev !== rev) { cache.clear(); lastRev = rev; apply(null); }
    const { target, chunks } = nearbyMachines(nodes, player(), focus());
    for (const id of cache.keys()) if (!chunks.includes(id)) cache.delete(id);
    apply(target);
    if (!chunks.length) return;
    pending = true;
    try {
      await Promise.all(chunks.map(async key => {
        const previous = cache.get(key);
        if (previous && Date.now() - previous.time < 850) return;
        const res = await safeFetchJson(url + '/machines?chunkId=' + key, {
          cache: 'no-store', headers: previous?.etag ? { 'If-None-Match': previous.etag } : {},
        }, 10000);
        if (epoch !== run || revision() !== rev) return;
        if (res.notModified && previous) previous.time = Date.now();
        else if (res.ok && Array.isArray(res.data?.items)) {
          // A short-lived cached GET can predate an accepted POST. Do not roll the same
          // generation back, or carry an old entry over a withdrawal or restart.
          const prior = new Map(previous?.items.map(item => [item.nodeId, item]));
          const floors = new Map();
          let etag = res.etag;
          const items = res.data.items.flatMap(item => {
            const floor = previous?.floors?.get(item.nodeId);
            if (floor && sameInstance(floor, item) && item.stateRev < floor.stateRev) {
              floors.set(item.nodeId, floor);
              etag = '';
              return [];
            }
            const old = prior.get(item.nodeId);
            if (!old || !sameInstance(old, item) || item.stateRev >= old.stateRev) return item;
            etag = '';
            return old;
          });
          cache.set(key, { time: Date.now(), etag, items, floors });
        } else {
          // A disconnected machine has no visible state or actions. Retain only
          // its version fence until a fresh read, withdrawal or instance change.
          const offline = res.offline || res.status >= 500;
          const floors = new Map(offline ? previous?.floors : undefined);
          if (offline) for (const item of previous?.items ?? []) floors.set(item.nodeId, item);
          cache.set(key, { time: Date.now(), items: [], offline, floors });
        }
      }));
      if (epoch === run && revision() === rev) apply(target);
    } finally {
      if (epoch === run) pending = false;
    }
  }
  async function act(item, event) {
    if (busy || stopped) return;
    const published = visible.get(item.nodeId);
    if (lastRev !== revision() || !published || !sameInstance(published, item) || published.stateRev !== item.stateRev ||
        nearbyMachines(nodes, player(), focus()).target !== item.nodeId) {
      return poll();
    }
    if (instrument?.intercept(item,event,authenticated())) return;
    if (!authenticated()) {
      const step = guestTrial(item, event);
      if (step) {
        // Local only: no request, no receipt, no shared state and no credit.
        trial = { ...step, until: performance.now() + TRIAL_MS };
        note = null;
        tried?.(item);
      } else note = { nodeId: item.nodeId, kind: event === item.chorus?.event ? 'chorus' : 'login' };
      apply(item.nodeId);
      return;
    }
    const userId = viewer()?.id;
    busy = true;
    pending = false;
    ++run;
    render(item);
    const requestId = crypto.randomUUID();
    const options = { method: 'POST', headers: { 'Idempotency-Key': requestId, ...nearby?.actionHeaders() },
      body: JSON.stringify({ kind: 'world.interact', requestId, expected: item.expected, args: { nodeId: item.nodeId, event } }) };
    let response = await safeFetchJson(url + '/act', options);
    const current = () => !stopped && lastRev === revision() && authenticated() && viewer()?.id === userId;
    if (response.offline && current()) response = await safeFetchJson(url + '/act', options);
    if (stopped) return;
    busy = false;
    const accepted = response.data?.item;
    if (response.ok && accepted && current() && sameInstance(item, accepted) && accepted.stateRev > item.stateRev) {
      receipt = { userId, item: accepted };
      nearby?.acted(accepted);
      tried?.(accepted);
      for (const entry of cache.values()) {
        entry.items = entry.items.map(old => old.nodeId === item.nodeId ? accepted : old);
        entry.time = 0;
        entry.etag = '';
      }
      apply(nearbyMachines(nodes, player(), focus()).target);
      instrument?.acknowledge(accepted,event);
      void recordFunnelEvent('core_interaction_complete', {
        world_slug: slug,
        plot_id: item.parcelId || '',
        work_id: item.workId || item.nodeId || '',
        state_rev: accepted.stateRev,
      }, { onceKey: `core_interaction_complete:${item.nodeId}:${accepted.stateRev}` });
    } else {
      cache.clear();
      apply(null);
      if (!current()) return poll();
      if (response.status === 401) login();
      else if (response.errorCode === 'CHORUS_ALREADY_JOINED' && instrument?.owns(item)) {
        toast(msg(getLang(),'mb-work-harbor-lantern'),msg(getLang(),'mb-lantern-already-yours'),'info');
      }
      else toast(t('machine.error'), response.status === 409 ? t('machine.stale') : response.errorCode, 'bad');
    }
    poll();
  }
  // Presence hints can prompt an earlier read. Only the machine response
  // itself may change an object, its controls or the local receipt.
  function checkStep({nodeId, stateRev}) {
    if (busy || pending || stopped) return;
    for (const entry of cache.values()) {
      if (!entry.items?.some(i => i.nodeId === nodeId && i.stateRev < stateRev)) continue;
      entry.time = 0;
      void poll();
      break;
    }
  }
  // An offline read withdraws the controls. Its version fence can still
  // reject a late gesture without restoring any state or identifying a user.
  function knownVersion(nodeId) {
    if (stopped || lastRev !== revision()) return;
    const node = nodes.get(nodeId)?.json;
    if (!node?.meta?.interactive) return;
    if (visible.has(nodeId)) return visible.get(nodeId).stateRev;
    const [x,,z] = node.transform.p;
    const floor = cache.get(machineChunk(x,z))?.floors?.get(nodeId);
    if (floor && floor.subjectRev === node.meta.subjectRev && floor.workId === node.meta.workId) return floor.stateRev;
  }
  // A trial ends on time even while a read is still in flight.
  const timer = setInterval(() => {
    if (trial && performance.now() >= trial.until) apply(lastTarget);
    return poll();
  }, 250);
  document.addEventListener('visibilitychange', poll);
  poll();
  return { signals, visible, checkStep, knownVersion, dispose() {
    stopped = true; ++run; clearInterval(timer); trial = note = null;
    document.removeEventListener('visibilitychange', poll);
    signals.clear(); visible.clear(); bar.remove();
  } };
}
