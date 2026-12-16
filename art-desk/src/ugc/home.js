// Private homes in the public world (GAI v5 §3.2.4): the entry prompt at a declared building, the
// private room on this device, placing whole works as scale models, the lease, the lobby showcase
// and the way home. The server keeps leases and layouts; nothing here is shared with other visitors.
import * as THREE from 'three';
import { getLang, onLangChange, resolveText, t } from './i18n.js';
import { msg } from './fluent.js';
import { safeFetchJson } from './request.js';
import { housingPoint } from '../../tools/wishdesk-contract.mjs';
import { ENTRY_REACH, HOME_ORIGIN, SHOWCASE_REACH, atDoor, entryState, errorKey, nearestSlot, pickable,
  roomColliders, roomSpec, showcaseLayout } from './home-plan.js';
import { buildModel, buildRoom, buildShowcase, seatModel } from './home-room.js';

const base = '/api/v4/gai/v5';
const L = (key, vars = {}) => msg(getLang(), key, vars);
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const deg = THREE.MathUtils.degToRad;
const SHOWCASE_LOAD = 60, SHOWCASE_DROP = 120, SHOWCASE_TTL = 45_000;

export function mountHome({ scene, camera, canvas, runtime, play, slug, auth, login, toast, tour, kit }) {
  const url = base + '/worlds/' + encodeURIComponent(slug);
  const stage = document.getElementById('stage') || document.body;
  const el = (tag, cls, parent) => { const n = document.createElement(tag); if (cls) n.className = cls; parent?.append(n); return n; };
  const strip = el('div', 'home-strip glass', stage);
  const bar = el('div', 'home-bar', stage);
  const panel = el('aside', 'home-panel', stage);
  const fade = el('div', 'home-fade', stage);
  strip.hidden = bar.hidden = panel.hidden = true;
  strip.setAttribute('role', 'region');
  bar.setAttribute('role', 'group');
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.tabIndex = -1;
  const status = el('p', 'home-live', stage);
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const corner = el('div', 'home-corner', document.querySelector('.nc-corner-tl') || stage);
  corner.hidden = true;
  const goBtn = el('button', 'home-go', corner), guideBtn = el('button', 'home-guide', corner);
  goBtn.type = guideBtn.type = 'button';

  let caps = null, capsLoading = null, buildings = [], buildingScan = -1, account = undefined;
  let home = null, homeFor = null, homeLoading = null, busy = false;
  let inside = null; // { mode: 'own'|'preview'|'sample', building, spec, room, trials: Map }
  let page = null, opener = null, lastBar = '', lastStrip = '', lastCorner = '', nearShowcase = null;
  const placed = new Map(); // slotId -> { key, holder, model, born }
  const showcases = new Map(); // nodeId -> { at, data, shelf, items: [] , key }
  let night = 0, disposed = false, buildToken = 0;

  const signedIn = () => !!auth()?.authenticated && !!auth()?.user?.id;
  const viewerId = () => signedIn() ? auth().user.id : null;
  const say = text => { status.textContent = ''; status.textContent = text; };
  const notify = (text, kind = 'info') => { say(text); toast?.(L('home-room-title'), text, kind, 4200); };
  const failure = r => {
    const vars = r.code === 'HOME_RATE_LIMIT' ? { seconds: Math.ceil((r.details?.retryAfterMs ?? 5000) / 1000) }
      : errorKey(r.code) === 'home-error-generic' ? { code: r.code || 'ERROR' } : {};
    notify(L(errorKey(r.code), vars), 'bad');
  };
  const titleOf = (item) => resolveText(item?.titleI18n || item?.title) || t('gb.unnamedWork');
  const creditOf = (attr) => ({
    owner: attr?.ownerName || attr?.ownerId || 'Creator',
    agent: resolveText(attr?.agentNameI18n || attr?.agentName) || attr?.agentId || 'Agent',
  });
  const dateOf = ms => new Intl.DateTimeFormat(getLang(), { year: 'numeric', month: 'short', day: 'numeric' }).format(ms);

  // ---------- data ----------
  async function loadCaps() {
    if (caps) return caps;
    capsLoading ??= safeFetchJson(base + '/capabilities').then(r => { caps = r.ok ? r.data.homes ?? null : null; capsLoading = null; return caps; });
    return capsLoading;
  }
  const planOf = id => caps?.plans?.find(p => p.id === id) ?? null;
  async function loadHome() {
    const who = viewerId();
    if (!who) { home = null; homeFor = null; return null; }
    homeLoading ??= safeFetchJson(url + '/home').then(r => {
      homeLoading = null;
      if (viewerId() !== who) return home;
      if (r.ok) { home = r.data; homeFor = who; }
      return home;
    });
    return homeLoading;
  }
  function applyHome(view) {
    if (!view?.expected) return;
    home = view;
    homeFor = viewerId();
    if (inside?.mode === 'own') renderLayout();
    draw(true);
  }
  async function act(kind, args = {}) {
    const requestId = crypto.randomUUID();
    const body = { requestId, kind, args, expected: { homeRev: home?.expected?.homeRev ?? 0 } };
    const r = await safeFetchJson(url + '/act', { method: 'POST', headers: { 'Idempotency-Key': requestId }, body: JSON.stringify(body) });
    if (r.ok) {
      if (kind !== 'home.visit') applyHome(r.data);
      return { ok: true, data: r.data };
    }
    const code = r.errorCode || (r.offline ? 'NETWORK_ERROR' : 'HTTP_' + r.status);
    if (code === 'HOME_STALE' || code === 'HOME_LEASE_REQUIRED') { await loadHome(); renderLayout(); draw(true); }
    return { ok: false, code, details: r.data?.error?.details };
  }
  async function run(task) {
    if (busy) return;
    busy = true;
    draw(true);
    try { return await task(); } finally { busy = false; draw(true); }
  }

  // Declared buildings in the current scene, with world points for entry, exit and showcase.
  function scanBuildings() {
    const list = [];
    for (const rec of runtime.nodes.values()) {
      const node = rec.json, h = node?.meta?.housing;
      if (!h || !rec.group?.visible || node.parent) continue;
      const point = p => { const [x, y, z] = housingPoint(node, p); return { x, y, z }; };
      const entry = point(h.entry), exit = point(h.exit);
      list.push({
        nodeId: node.id, workId: node.meta.workId, plan: h.plan, entry,
        exit: { ...exit, yaw: Math.atan2(exit.x - entry.x, exit.z - entry.z) },
        showcase: h.showcase ? { ...point(h.showcase.p), yaw: (node.transform?.r?.[1] ?? 0) + (h.showcase.yaw ?? 0) } : null,
        name: resolveText(node.meta.titleI18n) || node.name || node.id,
      });
    }
    buildings = list;
    buildingScan = performance.now();
  }
  const buildingOf = nodeId => buildings.find(b => b.nodeId === nodeId) ?? null;
  const myBuilding = () => home?.lease ? buildingOf(home.lease.nodeId) : null;

  // Works that may go into the pick list, with the two names each carries.
  function worksForPick() {
    const extra = new Map();
    for (const rec of runtime.nodes.values()) {
      const meta = rec.json?.meta;
      if (!meta?.workId || extra.has(meta.workId) || !meta.attribution) continue;
      extra.set(meta.workId, { ownerId: meta.attribution.ownerId ?? null, allowHomeDisplay: meta.allowHomeDisplay === true });
    }
    return play.getWorks().map(w => ({ ...w, ...(extra.get(w.id) ?? {}) }));
  }
  // The current public projection of one work, as the local preview model.
  function localNodes(workId) {
    const nodes = [];
    for (const rec of runtime.nodes.values()) if (rec.json?.meta?.workId === workId && rec.group?.visible !== false) nodes.push(rec.json);
    return nodes;
  }
  function localOrigin(workId) {
    for (const rec of runtime.nodes.values()) {
      if (rec.json?.meta?.workId === workId && !rec.json.parent) return { x: rec.group.position.x, z: rec.group.position.z };
    }
    return null;
  }

  // ---------- the room ----------
  const slotLabel = (slotId) => {
    const slot = inside?.spec.slots.find(s => s.id === slotId) ?? planOf(inside?.building?.plan || 'studio-v1')?.slots.find(s => s.id === slotId);
    if (!slot) return slotId;
    const same = (inside?.spec.slots ?? []).filter(s => s.type === slot.type);
    const label = L('home-slot-' + slot.type);
    return same.length > 1 ? `${label} ${same.indexOf(slot) + 1}` : label;
  };
  const savedAt = slotId => (inside?.mode === 'own' ? home?.layout?.find(i => i.slotId === slotId) : null) ?? null;
  const trialAt = slotId => inside?.trials.get(slotId) ?? null;

  async function enterRoom(building, mode) {
    if (inside || !building) return;
    await loadCaps();
    const plan = planOf(building.plan);
    if (!plan) return notify(L('home-error-building'), 'bad');
    if (!play.isPlaying() || play.getMode() !== 'walk') play.setMode('walk');
    const spec = roomSpec(plan);
    const room = buildRoom(spec);
    room.group.position.set(HOME_ORIGIN.x, HOME_ORIGIN.y, HOME_ORIGIN.z);
    const animate = !reduced();
    if (animate) { fade.classList.add('on'); await wait(200); }
    scene.add(room.group);
    const ok = play.setInterior({
      floorY: HOME_ORIGIN.y, colliders: roomColliders(spec),
      spawn: { x: HOME_ORIGIN.x + spec.spawn.p[0], z: HOME_ORIGIN.z + spec.spawn.p[2], yaw: deg(spec.spawn.yaw) },
      onLeave: () => leaveRoom({ quiet: true }),
    });
    if (!ok) { room.dispose(); fade.classList.remove('on'); return; }
    inside = { mode, building, spec, room, trials: new Map() };
    room.setNight(night);
    renderLayout();
    page = null;
    panel.hidden = true;
    draw(true);
    if (animate) fade.classList.remove('on');
    if (mode === 'own') {
      const r = await act('home.enter');
      if (!r.ok && inside?.mode === 'own') {
        if (r.code === 'HOME_LEASE_REQUIRED') { inside.mode = 'preview'; draw(true); }
        failure(r);
      }
    }
  }
  async function leaveRoom({ quiet = false, guide = null } = {}) {
    if (!inside) return;
    const was = inside;
    const animate = !reduced() && !quiet;
    if (animate) { fade.classList.add('on'); await wait(200); }
    inside = null;
    closePanel(false);
    for (const slotId of [...placed.keys()]) unseat(slotId);
    was.room.dispose();
    const b = was.building;
    if (play.inInterior()) play.setInterior(null, b.exit);
    if (guide) tour?.setGuide?.(guide);
    draw(true);
    if (animate) fade.classList.remove('on');
  }
  function unseat(slotId) {
    const entry = placed.get(slotId);
    if (!entry) return;
    entry.holder?.removeFromParent();
    entry.model?.dispose();
    placed.delete(slotId);
  }
  // Keep each slot showing the trial (if any) or the saved model, building only what changed.
  function renderLayout() {
    if (!inside) return;
    const token = ++buildToken;
    for (const slot of inside.spec.slots) {
      const trial = trialAt(slot.id), item = savedAt(slot.id);
      const want = trial ? { key: 'trial:' + trial.workId, nodes: () => localNodes(trial.workId), trial }
        : item?.renderable ? { key: 'pin:' + item.hash, nodes: () => item.snapshot.nodes, item } : null;
      inside.room.showMarker(slot.id, !want);
      const have = placed.get(slot.id);
      if (have?.key === (want?.key ?? null)) continue;
      unseat(slot.id);
      if (!want) continue;
      placed.set(slot.id, { key: want.key, pending: true });
      buildModel(want.nodes(), { kit, quality: runtime.qualityPreset }).then(model => {
        const entry = placed.get(slot.id);
        if (disposed || !inside || entry?.key !== want.key || !entry.pending) { model.dispose(); return; }
        const limit = caps?.limits?.modelTriangles ?? Infinity;
        // A preview is held to the same budget the server checks when saving.
        if (want.trial && model.triangles > limit) {
          model.dispose();
          inside.trials.delete(slot.id);
          placed.delete(slot.id);
          inside.room.showMarker(slot.id, true);
          notify(L('home-trial-too-big', { limit }), 'bad');
          draw(true);
          return;
        }
        const holder = seatModel(model, slot);
        if (!holder) { model.dispose(); placed.delete(slot.id); return; }
        holder.position.add(inside.room.group.position);
        holder.name = 'home-model:' + slot.id;
        if (!reduced()) holder.scale.setScalar(0.01);
        scene.add(holder);
        placed.set(slot.id, { key: want.key, holder, model, born: performance.now() });
        draw(true);
      }, () => { if (placed.get(slot.id)?.key === want.key) placed.delete(slot.id); });
    }
    return token;
  }

  // ---------- actions ----------
  function startTrial(slotId, work) {
    if (!inside) return;
    inside.trials.set(slotId, { workId: work.id, title: work.title, owner: work.owner, agent: work.agent });
    closePanel(false);
    renderLayout();
    say(L(inside.mode === 'sample' ? 'home-trial-sample' : 'home-trial', { work: work.title }));
    draw(true);
    focusBar();
  }
  function cancelTrial(slotId) {
    inside?.trials.delete(slotId);
    renderLayout();
    draw(true);
  }
  const confirmTrial = slotId => run(async () => {
    const trial = trialAt(slotId);
    if (!trial || inside?.mode !== 'own') return;
    const r = await act('home.place', { slotId, workId: trial.workId });
    if (!r.ok) return failure(r); // the trial stays on the slot, the saved layout is untouched
    inside?.trials.delete(slotId);
    renderLayout();
    say(L('home-saved'));
  });
  const rent = (building, { trials = null } = {}) => run(async () => {
    const r = await act('home.rent', { nodeId: building.nodeId });
    if (!r.ok) return failure(r);
    const restored = (r.data.layout ?? []).length > 0;
    notify(L(restored ? 'home-restored' : 'home-rented', { date: dateOf(r.data.lease.until) }), 'done');
    if (inside) {
      inside.mode = 'own';
      // Keep what was tried in the preview: save each, stop at the first refusal.
      for (const [slotId, trial] of trials ?? []) {
        const placedNow = await act('home.place', { slotId, workId: trial.workId });
        if (!placedNow.ok) { failure(placedNow); break; }
        inside.trials.delete(slotId);
      }
      renderLayout();
      act('home.enter');
    } else {
      await enterRoom(building, 'own');
    }
  });
  const move = (slotId, toSlotId) => run(async () => {
    const r = await act('home.move', { slotId, toSlotId });
    if (!r.ok) return failure(r);
    closePanel();
    say(L('home-saved'));
  });
  const stow = slotId => run(async () => {
    const r = await act('home.stow', { slotId });
    if (!r.ok) return failure(r);
    closePanel();
    say(L('home-saved'));
  });
  const update = (slotId, workId) => run(async () => {
    const r = await act('home.place', { slotId, workId });
    if (!r.ok) return failure(r);
    closePanel();
    say(L('home-updated'));
  });
  const leaveLease = () => run(async () => {
    const r = await act('home.leave');
    if (!r.ok) return failure(r);
    notify(L('home-left'), 'info');
    await leaveRoom();
  });
  const publish = (slotIds, credit) => run(async () => {
    const r = await act('home.showcase', { slotIds, credit, confirm: true });
    if (!r.ok) return failure(r);
    notify(L('home-showcase-live', { count: slotIds.length, signed: credit ? 'yes' : 'no' }), 'done');
    resetShowcases();
    openPanel({ name: 'room' });
  });
  const withdraw = () => run(async () => {
    const r = await act('home.unshowcase');
    if (!r.ok) return failure(r);
    notify(L('home-showcase-withdrawn'));
    resetShowcases();
    openPanel({ name: 'room' });
  });
  // Leave the room (if inside) and point the errand arrow at the original. Signed-in visits count once.
  const visitOriginal = (workId, title, from) => run(async () => {
    let origin = null;
    if (signedIn()) {
      const r = await act('home.visit', { workId, from });
      if (r.ok && r.data.origin?.p) origin = { x: r.data.origin.p[0], z: r.data.origin.p[2] };
      else if (!r.ok && r.code !== 'HOME_MODEL_SOURCE_NOT_FOUND') failure(r);
    }
    origin ??= localOrigin(workId);
    if (!origin) return notify(L('home-error-missing'), 'bad');
    const guide = { ...origin, label: title, reach: 7 };
    closePanel(false);
    if (inside) await leaveRoom({ guide });
    else tour?.setGuide?.(guide);
  });
  function goHome() {
    const b = myBuilding();
    if (!b || inside) return;
    enterRoom(b, 'own');
  }
  function guideHome() {
    const b = myBuilding() ?? buildings[0];
    if (!b) return;
    tour?.setGuide?.({ x: b.entry.x, z: b.entry.z, label: b.name, reach: ENTRY_REACH });
    say(L('home-guide-home', { name: b.name }));
  }

  // ---------- panel ----------
  function button(parent, text, onClick, { primary = false, disabled = false, label = null } = {}) {
    const b = el('button', primary ? 'home-primary' : '', parent);
    b.type = 'button';
    b.textContent = text;
    if (label) b.setAttribute('aria-label', label);
    b.disabled = disabled || busy;
    b.addEventListener('click', onClick);
    return b;
  }
  function openPanel(next) {
    if (!panel.hidden && page && document.activeElement && !panel.contains(document.activeElement)) opener = document.activeElement;
    else if (panel.hidden) opener = document.activeElement;
    page = next;
    renderPanel();
    panel.hidden = false;
    (panel.querySelector('input,button:enabled:not([data-close])') || panel).focus({ preventScroll: true });
  }
  function closePanel(restore = true) {
    if (panel.hidden) return;
    page = null;
    panel.hidden = true;
    panel.textContent = '';
    if (restore && opener?.isConnected) opener.focus({ preventScroll: true });
    else if (restore) focusBar();
    opener = null;
  }
  function header(title) {
    const row = el('div', 'home-head', panel);
    const h = el('strong', '', row);
    h.textContent = title;
    h.id = 'home-panel-title';
    panel.setAttribute('aria-labelledby', h.id);
    const x = button(row, '×', () => closePanel(), { label: L('home-close') });
    x.dataset.close = '1';
    x.disabled = false;
  }
  const line = (text, cls = '') => { const p = el('p', cls, panel); p.textContent = text; return p; };
  function renderPanel() {
    panel.textContent = '';
    const p = page;
    if (!p) return;
    if (p.name === 'pick') {
      header(L('home-pick-title', { slot: slotLabel(p.slotId) }));
      line(L('home-pick-note'), 'home-note');
      const { items, closed } = pickable(worksForPick(), tour?.metIds?.() ?? [], viewerId());
      const list = el('div', 'home-list', panel);
      for (const w of items) {
        const b = button(list, '', () => startTrial(p.slotId, w));
        const name = el('b', '', b); name.textContent = w.title;
        const who = el('span', '', b); who.textContent = (w.own ? L('home-pick-own') + ' · ' : '') + L('home-credit', { owner: w.owner, agent: w.agent });
      }
      if (!items.length) line(L('home-pick-empty'), 'home-empty');
      if (closed) line(L('home-pick-closed', { count: closed }), 'home-note');
    } else if (p.name === 'manage') {
      const item = savedAt(p.slotId), trial = trialAt(p.slotId);
      header(slotLabel(p.slotId));
      if (!item && !trial) { line(L('home-slot-empty', { slot: slotLabel(p.slotId) })); return; }
      if (item?.renderable) {
        const { owner, agent } = creditOf(item.attribution);
        line(L('home-item', { work: titleOf(item), owner, agent }), 'home-credit');
        if (!item.sourceAvailable) line(L('home-source-gone'), 'home-note');
        const row = el('div', 'home-row', panel);
        if (item.updateAvailable) button(row, L('home-update'), () => update(p.slotId, item.workId), { primary: true });
        button(row, L('home-move'), () => openPanel({ name: 'move', slotId: p.slotId }));
        button(row, L('home-stow'), () => stow(p.slotId));
        if (item.sourceAvailable) button(row, L('home-visit'), () => visitOriginal(item.workId, titleOf(item), 'room'));
      } else if (item) {
        line(L(item.status === 'disabled' ? 'home-disabled' : 'home-missing'), 'home-warn');
        const row = el('div', 'home-row', panel);
        button(row, L('home-stow'), () => stow(p.slotId), { primary: true });
      }
    } else if (p.name === 'move') {
      const item = savedAt(p.slotId);
      header(L('home-move-title', { work: titleOf(item) }));
      const list = el('div', 'home-list', panel);
      for (const slot of inside?.spec.slots ?? []) {
        if (slot.id === p.slotId) continue;
        const other = savedAt(slot.id);
        button(list, other ? `${L('home-move-to', { slot: slotLabel(slot.id) })} · ${L('home-move-swap', { work: titleOf(other) })}`
          : L('home-move-to', { slot: slotLabel(slot.id) }), () => move(p.slotId, slot.id));
      }
    } else if (p.name === 'room') {
      header(L('home-room-title'));
      if (inside?.mode === 'own' && home?.lease) line(L('home-lease', { date: dateOf(home.lease.until) }), 'home-note');
      else if (inside?.mode === 'sample') line(L('home-sample-gain'), 'home-note');
      else line(L('home-preview-banner'), 'home-note');
      const list = el('div', 'home-list', panel);
      for (const slot of inside?.spec.slots ?? []) {
        const item = savedAt(slot.id), trial = trialAt(slot.id);
        const text = trial ? `${slotLabel(slot.id)} · ${trial.title}` : item ? `${slotLabel(slot.id)} · ${item.renderable ? titleOf(item) : L(item.status === 'disabled' ? 'home-disabled' : 'home-missing')}`
          : L('home-slot-empty', { slot: slotLabel(slot.id) });
        button(list, text, () => (item ? openPanel({ name: 'manage', slotId: slot.id }) : openPanel({ name: 'pick', slotId: slot.id })));
      }
      if (inside?.mode === 'own') {
        const row = el('div', 'home-row', panel);
        if (home?.showcase) {
          line(L('home-showcase-live', { count: home.showcase.slotIds.length, signed: home.showcase.credit ? 'yes' : 'no' }), 'home-note');
          button(row, L('home-showcase-withdraw'), withdraw);
        } else button(row, L('home-showcase'), () => openPanel({ name: 'showcase-pick', chosen: [], credit: false }));
        button(row, L('home-leave'), () => openPanel({ name: 'leave' }));
      }
    } else if (p.name === 'showcase-pick') {
      const max = caps?.limits?.showcaseItems ?? 3;
      header(L('home-showcase-title', { max }));
      line(L('home-showcase-note'), 'home-note');
      const items = (home?.layout ?? []).filter(i => i.renderable);
      if (!items.length) { line(L('home-showcase-none'), 'home-empty'); return; }
      const form = el('div', 'home-list', panel);
      for (const item of items) {
        const label = el('label', 'home-check', form);
        const box = el('input', '', label);
        box.type = 'checkbox';
        box.checked = p.chosen.includes(item.slotId);
        box.disabled = !box.checked && p.chosen.length >= max;
        box.addEventListener('change', () => {
          p.chosen = box.checked ? [...p.chosen, item.slotId].slice(0, max) : p.chosen.filter(s => s !== item.slotId);
          renderPanel();
          panel.querySelector(`input[data-slot="${item.slotId}"]`)?.focus();
        });
        box.dataset.slot = item.slotId;
        const text = el('span', '', label);
        text.textContent = `${titleOf(item)} · ${slotLabel(item.slotId)}`;
      }
      const sign = el('label', 'home-check home-sign', panel);
      const signBox = el('input', '', sign);
      signBox.type = 'checkbox';
      signBox.checked = p.credit === true;
      signBox.addEventListener('change', () => { p.credit = signBox.checked; });
      el('span', '', sign).textContent = L('home-showcase-sign');
      const row = el('div', 'home-row', panel);
      button(row, L('home-showcase-next'), () => openPanel({ name: 'showcase-confirm', chosen: p.chosen, credit: p.credit }),
        { primary: true, disabled: !p.chosen.length });
      button(row, L('home-cancel'), () => openPanel({ name: 'room' }));
    } else if (p.name === 'showcase-confirm') {
      header(L('home-showcase'));
      line(L('home-showcase-confirm-body', { count: p.chosen.length, signed: p.credit ? 'yes' : 'no' }));
      const row = el('div', 'home-row', panel);
      button(row, L('home-showcase-confirm'), () => publish(p.chosen, !!p.credit), { primary: true });
      button(row, L('home-cancel'), () => openPanel({ name: 'showcase-pick', chosen: p.chosen, credit: p.credit }));
    } else if (p.name === 'leave') {
      header(L('home-leave-title'));
      line(L('home-leave-body'));
      const row = el('div', 'home-row', panel);
      button(row, L('home-leave-confirm'), leaveLease, { primary: true });
      button(row, L('home-cancel'), () => openPanel({ name: 'room' }));
    } else if (p.name === 'lobby') {
      const data = showcases.get(p.nodeId)?.data;
      header(L('home-lobby'));
      if (!data?.groups?.length) { line(L('home-lobby-empty'), 'home-empty'); return; }
      line(L('home-lobby-count', { count: data.total }), 'home-note');
      data.groups.forEach((group, gi) => {
        const section = el('section', '', panel);
        const h = el('strong', '', section);
        h.textContent = group.credit ? L('home-lobby-group-credit', { name: group.credit }) : L('home-lobby-group');
        const list = el('div', 'home-list', section);
        group.entries.forEach((entry, ei) => {
          const { owner, agent } = creditOf(entry.attribution);
          const b = button(list, '', () => openPanel({ name: 'lobby-item', nodeId: p.nodeId, gi, ei }));
          el('b', '', b).textContent = titleOf(entry);
          el('span', '', b).textContent = L('home-credit', { owner, agent });
        });
      });
    } else if (p.name === 'lobby-item') {
      const group = showcases.get(p.nodeId)?.data?.groups?.[p.gi], entry = group?.entries?.[p.ei];
      if (!entry) return closePanel();
      header(titleOf(entry));
      const { owner, agent } = creditOf(entry.attribution);
      line(L('home-credit', { owner, agent }), 'home-credit');
      line(group.credit ? L('home-lobby-group-credit', { name: group.credit }) : L('home-lobby-group'), 'home-note');
      const row = el('div', 'home-row', panel);
      if (entry.origin?.p) button(row, L('home-visit'), () => visitOriginal(entry.workId, titleOf(entry), 'showcase'), { primary: true });
      button(row, L('home-lobby-open'), () => openPanel({ name: 'lobby', nodeId: p.nodeId }));
    }
  }
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePanel(); }
    else if (event.key === 'Tab') {
      const focusable = [...panel.querySelectorAll('button:enabled,input:enabled')];
      const first = focusable[0], last = focusable.at(-1);
      if ((event.target === first && event.shiftKey) || (event.target === last && !event.shiftKey) || event.target === panel) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  });

  // ---------- bar, strip and corner ----------
  function focusBar() {
    requestAnimationFrame(() => (bar.querySelector('button.home-primary:enabled') || bar.querySelector('button:enabled'))?.focus({ preventScroll: true }));
  }
  function fill(target, stamp, build, last) {
    if (stamp === last) return last;
    const hadFocus = target.contains(document.activeElement);
    const focusedText = hadFocus ? document.activeElement.textContent : null;
    target.textContent = '';
    build();
    target.hidden = !target.childElementCount;
    if (hadFocus) ([...target.querySelectorAll('button')].find(b => b.textContent === focusedText) || target.querySelector('button'))?.focus({ preventScroll: true });
    return stamp;
  }
  function barContent() {
    const me = play.getState();
    if (!play.isPlaying() || me.mode !== 'walk') return null;
    if (inside) {
      const p = { x: me.x, y: me.y, z: me.z };
      const trialSlot = [...inside.trials.keys()][0];
      // At the door, leaving is the obvious thing to offer, even beside the cabinet.
      if (!trialSlot && atDoor(inside.spec, p)) return { text: '', buttons: [[L('home-exit'), () => leaveRoom(), true]] };
      const slot = trialSlot ? inside.spec.slots.find(s => s.id === trialSlot) : nearestSlot(inside.spec, p);
      if (slot) {
        const trial = trialAt(slot.id), item = savedAt(slot.id);
        if (trial) {
          const sample = inside.mode !== 'own';
          return { text: L(sample ? 'home-trial-sample' : 'home-trial', { work: trial.title }) + ' · ' + L('home-credit', { owner: trial.owner, agent: trial.agent }),
            buttons: [
              inside.mode === 'own' ? [L('home-confirm-place'), () => confirmTrial(slot.id), true]
                : inside.mode === 'preview' ? [L('home-save-trials'), () => rent(inside.building, { trials: new Map(inside.trials) }), true]
                  : [L('home-login'), () => login?.(), true],
              [L('home-try-other'), () => openPanel({ name: 'pick', slotId: slot.id })],
              [L('home-cancel'), () => cancelTrial(slot.id)],
            ] };
        }
        if (item?.renderable) {
          const { owner, agent } = creditOf(item.attribution);
          return { text: L('home-item', { work: titleOf(item), owner, agent }) + (item.updateAvailable ? ' · ' + L('home-update') : ''),
            buttons: [[L('home-manage'), () => openPanel({ name: 'manage', slotId: slot.id }), true],
              ...(item.sourceAvailable ? [[L('home-visit'), () => visitOriginal(item.workId, titleOf(item), 'room')]] : [])] };
        }
        if (item) return { text: L(item.status === 'disabled' ? 'home-disabled' : 'home-missing'), warn: true,
          buttons: [[L('home-manage'), () => openPanel({ name: 'manage', slotId: slot.id }), true]] };
        return { text: L('home-slot-empty', { slot: slotLabel(slot.id) }), buttons: [[L('home-place'), () => openPanel({ name: 'pick', slotId: slot.id }), true]] };
      }
      return null;
    }
    for (const b of buildings) {
      const d = Math.hypot(b.entry.x - me.x, b.entry.z - me.z);
      if (d > ENTRY_REACH || Math.abs(b.entry.y - me.y) > 3) continue;
      const state = entryState({ signedIn: signedIn(), home: homeFor === viewerId() ? home : null, nodeId: b.nodeId });
      const text = L('home-entry', { name: b.name });
      if (state === 'guest') return { text, note: L('home-sample-gain'), buttons: [[L('home-sample-open'), () => enterRoom(b, 'sample'), true], [L('home-login'), () => login?.()]] };
      if (state === 'loading') return { text: L('home-loading'), buttons: [] };
      if (state === 'home') return { text, buttons: [[L('home-go'), () => enterRoom(b, 'own'), true]] };
      if (state === 'elsewhere') return { text: L('home-elsewhere'), buttons: [[L('home-go'), goHome, true]] };
      if (state === 'return') return { text, note: L('home-return-note'), buttons: [[L('home-return-rent'), () => rent(b), true], [L('home-look'), () => enterRoom(b, 'preview')]] };
      return { text, buttons: [[L('home-look'), () => enterRoom(b, 'preview')], [L('home-rent'), () => rent(b), true]] };
    }
    for (const b of buildings) {
      if (!b.showcase) continue;
      const d = Math.hypot(b.showcase.x - me.x, b.showcase.z - me.z);
      if (d > SHOWCASE_REACH) continue;
      const data = showcases.get(b.nodeId)?.data;
      nearShowcase = b.nodeId;
      if (!data) return null;
      return { text: data.groups.length ? L('home-lobby-count', { count: data.total }) : L('home-lobby-empty'),
        buttons: data.groups.length ? [[L('home-lobby-open'), () => openPanel({ name: 'lobby', nodeId: b.nodeId }), true]] : [] };
    }
    return null;
  }
  function draw(force = false) {
    if (disposed) return;
    if (force) lastBar = lastStrip = lastCorner = '';
    nearShowcase = null;
    const content = barContent();
    const barStamp = JSON.stringify([getLang(), busy, content && [content.text, content.note, content.warn, content.buttons.map(b => b[0])]]);
    lastBar = fill(bar, barStamp, () => {
      if (!content) return;
      if (content.text) { const p = el('p', content.warn ? 'home-warn' : '', bar); p.textContent = content.text; }
      if (content.note) { const p = el('p', 'home-note', bar); p.textContent = content.note; }
      const row = el('div', 'home-row', bar);
      content.buttons.forEach(([text, onClick, primary]) => {
        const b = button(row, text, onClick, { primary: !!primary });
        if (primary) b.setAttribute('aria-keyshortcuts', 'E');
      });
    }, lastBar);
    const stripStamp = JSON.stringify([getLang(), busy, inside?.mode, home?.lease?.until, home?.showcase?.slotIds?.length]);
    lastStrip = fill(strip, stripStamp, () => {
      if (!inside) return;
      const p = el('p', '', strip);
      p.textContent = inside.mode === 'own' && home?.lease ? L('home-lease', { date: dateOf(home.lease.until) })
        : inside.mode === 'sample' ? L('home-sample-banner') : L('home-preview-banner');
      const row = el('div', 'home-row', strip);
      if (inside.mode === 'sample') button(row, L('home-login'), () => login?.(), { primary: true });
      if (inside.mode === 'preview') button(row, inside.trials.size ? L('home-save-trials') : L('home-rent'),
        () => rent(inside.building, { trials: new Map(inside.trials) }), { primary: true });
      button(row, L('home-room'), () => openPanel({ name: 'room' }));
      button(row, L('home-exit'), () => leaveRoom());
    }, lastStrip);
    const mine = !inside && home?.lease && homeFor === viewerId() ? myBuilding() : null;
    const cornerStamp = JSON.stringify([getLang(), mine?.nodeId]);
    if (cornerStamp !== lastCorner) {
      lastCorner = cornerStamp;
      corner.hidden = !mine;
      if (mine) {
        goBtn.textContent = '⌂ ' + L('home-go');
        goBtn.setAttribute('aria-label', L('home-go-aria', { name: mine.name }));
        guideBtn.textContent = L('home-guide');
        guideBtn.setAttribute('aria-label', L('home-guide-aria', { name: mine.name }));
      }
    }
    if (!panel.hidden && page && force) {
      const focused = document.activeElement?.textContent;
      renderPanel();
      ([...panel.querySelectorAll('button')].find(b => b.textContent === focused) || panel.querySelector('button:enabled:not([data-close])') || panel).focus({ preventScroll: true });
    }
  }
  goBtn.addEventListener('click', goHome);
  guideBtn.addEventListener('click', guideHome);

  // ---------- the lobby showcase in the world ----------
  async function refreshShowcase(b) {
    const entry = showcases.get(b.nodeId) ?? { at: -Infinity, data: null, shelf: null, items: [], key: '' };
    showcases.set(b.nodeId, entry);
    if (entry.loading || performance.now() - entry.at < SHOWCASE_TTL) return;
    entry.loading = true;
    const r = await safeFetchJson(url + '/showcase?nodeId=' + encodeURIComponent(b.nodeId));
    entry.loading = false;
    entry.at = performance.now();
    if (!r.ok || disposed) return;
    entry.data = r.data;
    const key = JSON.stringify(r.data.groups.map(g => g.entries.map(e => e.hash)));
    if (key === entry.key && entry.shelf) { draw(true); return; }
    entry.key = key;
    dropShowcase(entry);
    const layout = showcaseLayout(r.data.groups.length);
    const anchor = r.data.showcase ?? b.showcase;
    const p = Array.isArray(anchor.p) ? { x: anchor.p[0], y: anchor.p[1], z: anchor.p[2] } : anchor;
    const ground = play.surfaceAt?.(p.x, p.z);
    const shelf = buildShowcase(layout, Number.isFinite(ground) ? p.y - ground : 0.9);
    shelf.group.position.set(p.x, p.y, p.z);
    shelf.group.rotation.y = deg(anchor.yaw ?? 0);
    scene.add(shelf.group);
    entry.shelf = shelf;
    r.data.groups.forEach((group, gi) => group.entries.forEach((item, ei) => {
      const cell = layout.cells[gi]?.items[ei];
      if (!cell) return;
      buildModel(item.snapshot.nodes, { kit, quality: runtime.qualityPreset }).then(model => {
        if (disposed || entry.shelf !== shelf) return model.dispose();
        const holder = seatModel(model, cell);
        if (!holder) return model.dispose();
        holder.userData.lobby = { nodeId: b.nodeId, gi, ei };
        shelf.group.add(holder);
        entry.items.push({ holder, model });
      });
    }));
    draw(true);
  }
  // After publishing or withdrawing, read the lobby again instead of waiting for the next refresh.
  function resetShowcases() {
    for (const entry of showcases.values()) dropShowcase(entry);
    showcases.clear();
  }
  function dropShowcase(entry) {
    for (const { holder, model } of entry.items) { holder.removeFromParent(); model.dispose(); }
    entry.items = [];
    entry.shelf?.dispose();
    entry.shelf = null;
  }
  // Clicking a piece on the shelf opens its card, like the list in the panel.
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
  function onCanvasClick(event) {
    if (inside || !canvas) return;
    const me = play.getState();
    const near = [...showcases.entries()].find(([nodeId, e]) => {
      const b = buildingOf(nodeId);
      return e.shelf && b?.showcase && Math.hypot(b.showcase.x - me.x, b.showcase.z - me.z) < 12;
    });
    if (!near) return;
    const rect = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects(near[1].items.map(i => i.holder), true)[0];
    let o = hit?.object;
    while (o && !o.userData.lobby) o = o.parent;
    if (o) openPanel({ name: 'lobby-item', ...o.userData.lobby });
  }
  canvas?.addEventListener('click', onCanvasClick);

  // ---------- keyboard ----------
  function onKey(event) {
    const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target?.isContentEditable;
    if (typing || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyE' && !bar.hidden && play.isPlaying()) {
      const primary = bar.querySelector('button.home-primary:enabled') || bar.querySelector('button:enabled');
      if (!primary) return;
      event.preventDefault();
      if (document.activeElement === primary) primary.click();
      else primary.focus({ preventScroll: true });
    }
  }
  window.addEventListener('keydown', onKey);
  const offLang = onLangChange(() => draw(true));

  // ---------- per frame ----------
  let lastTick = 0;
  function tick(nightFactor = 0) {
    if (disposed) return;
    night = nightFactor;
    const now = performance.now();
    // Models grow in over a quarter second, unless the visitor asked for less motion.
    for (const entry of placed.values()) {
      if (!entry.holder || !entry.born) continue;
      const k = reduced() ? 1 : Math.min(1, (now - entry.born) / 250);
      entry.holder.scale.setScalar(Math.max(0.01, 1 - (1 - k) ** 3));
      if (k >= 1) entry.born = 0;
    }
    if (now - lastTick < 120) return;
    lastTick = now;
    inside?.room.setNight(night);
    if (now - buildingScan > 2000) scanBuildings();
    const who = viewerId();
    if (who !== account) {
      account = who;
      home = null; homeFor = null;
      loadCaps();
      if (who) loadHome().then(() => draw(true));
      if (inside?.mode === 'sample' && who) { inside.mode = 'preview'; }
      if (inside?.mode === 'own' && !who) leaveRoom({ quiet: true });
      draw(true);
    }
    if (!inside) {
      const me = play.getState();
      for (const b of buildings) {
        if (!b.showcase) continue;
        const d = Math.hypot(b.showcase.x - me.x, b.showcase.z - me.z);
        if (d < SHOWCASE_LOAD) refreshShowcase(b);
        else if (d > SHOWCASE_DROP && showcases.get(b.nodeId)?.shelf) { dropShowcase(showcases.get(b.nodeId)); showcases.delete(b.nodeId); }
      }
    }
    draw();
  }

  return {
    tick,
    inside: () => !!inside,
    // Where the visitor counts as being for world streaming while in a room: the building's exit.
    anchor: () => inside ? { x: inside.building.exit.x, z: inside.building.exit.z } : null,
    // The wrap-up line in the tour points at the first building that takes residents.
    hint: () => buildings[0] ? t('tour.homeHint', { place: buildings[0].name }) : '',
    stats: () => ({
      inside: inside?.mode ?? null, buildings: buildings.map(b => b.nodeId),
      room: inside ? { triangles: inside.room.triangles } : null,
      models: [...placed.entries()].map(([slotId, e]) => ({ slotId, key: e.key, triangles: e.model?.triangles ?? null, drawCalls: e.model?.drawCalls ?? null, scale: e.holder?.children[0]?.scale.x ?? null })),
      showcases: [...showcases.entries()].map(([nodeId, e]) => ({ nodeId, groups: e.data?.groups.length ?? null, models: e.items.length })),
      limits: caps?.limits ?? null,
    }),
    enter: (mode = 'sample') => enterRoom(buildings[0], mode),
    leave: () => leaveRoom(),
    dispose() {
      disposed = true;
      if (inside) { play.setInterior(null, inside.building.exit); inside.room.dispose(); inside = null; }
      for (const slotId of [...placed.keys()]) unseat(slotId);
      for (const entry of showcases.values()) dropShowcase(entry);
      window.removeEventListener('keydown', onKey);
      canvas?.removeEventListener('click', onCanvasClick);
      offLang?.();
      for (const n of [strip, bar, panel, fade, status, corner]) n.remove();
    },
  };
}
