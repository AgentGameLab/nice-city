import { CHUNK_SIZE_M } from '../../tools/wishdesk-contract.mjs';
import { safeFetchJson } from './request.js';
import { t, getLang, resolveText } from './i18n.js';
import { msg } from './fluent.js';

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
    const key = 'c_' + Math.floor(px / CHUNK_SIZE_M) + '_' + Math.floor(pz / CHUNK_SIZE_M);
    const rank = id === focus?.nodeId && selected ? -1 : d;
    if (rank < nearest && (build ? selected : d <= 10 ** 2)) {
      nearest = rank;
      target = id;
    }
    chunks.set(key, Math.min(chunks.get(key) ?? Infinity, selected ? -1 : d));
  }
  return { target, chunks: [...chunks].sort((a,b) => a[1] - b[1]).slice(0,4).map(([k]) => k) };
}

export function mountMachines({ nodes, slug, player, focus, revision, authenticated, login, toast, instrument = null }) {
  const url = '/api/v4/gai/v5/worlds/' + encodeURIComponent(slug);
  const bar = document.createElement('section');
  bar.className = 'nc-machine-bar nc-visit-actions';
  bar.hidden = true;
  bar.setAttribute('aria-live', 'polite');
  document.getElementById('stage').append(bar);
  const signals = new Set(), cache = new Map(), visible = new Map();
  let busy = false, stopped = false, view = '', run = 0, lastRev;
  function render(item) {
    const sameWork = item && item.nodeId === focus()?.nodeId;
    const key = JSON.stringify([item, busy, getLang(), sameWork]);
    if (key === view) return;
    view = key;
    bar.hidden = !item;
    bar.replaceChildren();
    if (!item) return;
    const label = document.createElement('span');
    const node=nodes.get(item.nodeId)?.json;
    bar.dataset.instrument = node?.params?.haven?.kind==='organ' ? 'organ' : '';
    const text=id=>resolveText(item.labels?.[id]) || id.replaceAll('_',' ');
    label.textContent = sameWork ? text(item.state) :
      (resolveText(node?.meta?.titleI18n) || node?.name || item.nodeId) + ' · ' + text(item.state);
    bar.append(label);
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
  }
  function apply(target) {
    let selected;
    signals.clear();
    visible.clear();
    for (const { items } of cache.values()) for (const item of items) {
      const meta = nodes.get(item.nodeId)?.json.meta;
      if (!meta?.interactive || item.workId !== meta.workId || meta.subjectRev !== item.subjectRev) continue;
      if (item.visual) signals.add(item.workId + '/' + item.visual);
      visible.set(item.nodeId,item);
      if (target === item.nodeId) selected = item;
    }
    render(selected);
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
        }, 3000);
        if (epoch !== run || revision() !== rev) return;
        if (res.notModified && previous) previous.time = Date.now();
        else if (res.ok && Array.isArray(res.data?.items)) {
          cache.set(key, { time: Date.now(), etag: res.etag, items: res.data.items });
        } else cache.set(key, { time: Date.now(), items: [] });
      }));
      if (epoch === run && revision() === rev) apply(target);
    } finally {
      if (epoch === run) pending = false;
    }
  }
  async function act(item, event) {
    if (busy || stopped) return;
    if (lastRev !== revision() || nearbyMachines(nodes, player(), focus()).target !== item.nodeId) {
      return poll();
    }
    if (instrument?.intercept(item,event,authenticated())) return;
    if (!authenticated()) return login();
    busy = true;
    pending = false;
    ++run;
    render(item);
    const requestId = crypto.randomUUID();
    const options = { method: 'POST', headers: { 'Idempotency-Key': requestId },
      body: JSON.stringify({ kind: 'world.interact', requestId, expected: item.expected, args: { nodeId: item.nodeId, event } }) };
    let response = await safeFetchJson(url + '/act', options);
    if (response.offline && !stopped) response = await safeFetchJson(url + '/act', options);
    if (stopped) return;
    busy = false;
    if (response.ok && response.data?.item && lastRev === revision()) {
      for (const entry of cache.values()) {
        entry.items = entry.items.map(old => old.nodeId === item.nodeId ? response.data.item : old);
        entry.time = 0;
        entry.etag = '';
      }
      apply(item.nodeId);
      instrument?.acknowledge(response.data.item,event);
    } else {
      cache.clear();
      apply(null);
      if (response.status === 401) login();
      else if (response.errorCode === 'CHORUS_ALREADY_JOINED' && instrument?.owns(item)) {
        toast(msg(getLang(),'mb-work-harbor-lantern'),msg(getLang(),'mb-lantern-already-yours'),'info');
      }
      else toast(t('machine.error'), response.status === 409 ? t('machine.stale') : response.errorCode, 'bad');
    }
    poll();
  }
  const timer = setInterval(poll, 250);
  document.addEventListener('visibilitychange', poll);
  poll();
  return { signals, visible, dispose() {
    stopped = true; ++run; clearInterval(timer);
    document.removeEventListener('visibilitychange', poll);
    signals.clear(); visible.clear(); bar.remove();
  } };
}
