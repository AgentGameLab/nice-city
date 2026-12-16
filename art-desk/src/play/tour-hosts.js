// A visitor's way into a world through the works people made there.
//
// Every credited work in the scene is something to meet: walk up to it and it
// goes into the visitor's journal with the names of the person and the Agent
// who made it. Where creators also placed an ordered group of
// `checkpoint_collect` behaviors, townsfolk stand along that route, say whose
// work each stop is, and hand out the next errand.
//
// Townsfolk are scripted figures with fixed lines. They are labelled as
// townsfolk and never stand in for a person or an Agent. The journal lives in
// this browser only and grants nothing.
import * as THREE from 'three';
import { getLang, onLangChange, t } from '../ugc/i18n.js';
import { msg } from '../ugc/fluent.js';
import { buildHumanAvatar, HUMAN_PALETTES } from './avatar-builder.js';
import { markTried, nextToTry, readJournal, saveJournal } from './journal.js';
import { WORK_RECIPE_SNIPPETS, formatRecipeSnippet } from './reaction.js';

const LOOKS = [
  { style: 'coastal_resort', headwear: 'bucket_hat' },
  { style: 'hoodie_chill', headwear: 'headphones' },
  { style: 'techwear_neon', headwear: 'sunglasses' },
  { style: 'bomber_street', headwear: 'beanie' },
  { style: 'coastal_resort', headwear: 'none' },
  { style: 'hoodie_chill', headwear: 'cap' },
];
const MAX_HOSTS = 6, HEAR = 9, MEET = 7, RIDE_REACH = 24;
const DONE_PREFIX = 'nc:tour-done:';
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const _head = new THREE.Vector3();

async function copyText(text) {
  if (!text) return false;
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
  }
  const prev = document.activeElement;
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
    document.body.append(area);
    area.focus({ preventScroll: true });
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    prev?.focus?.({ preventScroll: true });
    return ok;
  } catch {
    prev?.focus?.({ preventScroll: true });
    return false;
  }
}

export function mountTourHosts({ scene, camera, canvas, playMode, slug, worldName, onPostcard, onBringAgent,
  paused = () => false, homeHint = () => '', operable = () => null }) {
  const hosts = [];
  let tour = [], works = [], ride = null, signature = '';
  let greeted = false, finished = false, rode = false, lastHud = '', lastLine = '', lastBook = '';
  let flash = '', flashUntil = 0, bookOpen = false;
  let done = false;
  // A one-off destination someone asked for (an original work, the way home). It borrows the errand
  // arrow until it is reached or cancelled; the tour itself keeps its place.
  let guide = null;
  let store = null;
  try {
    store = localStorage;
    done = store.getItem(DONE_PREFIX + slug) === '1';
  } catch {}
  // Met and tried works. Older journals hold met ids only and load unchanged.
  const journal = readJournal(store, slug), met = journal.met;
  rode = done;

  const $track = document.createElement('div');
  $track.className = 'nc-errand glass';
  $track.hidden = true;
  $track.innerHTML = `
    <i class="nc-errand-arrow" aria-hidden="true"></i>
    <span class="nc-errand-text" role="status" aria-live="polite"></span>
    <span class="nc-errand-actions">
      <button type="button" class="nc-errand-btn" data-act="postcard" hidden></button>
      <button type="button" class="nc-errand-btn nc-errand-btn-quiet" data-act="agent" hidden></button>
      <button type="button" class="nc-errand-btn nc-errand-btn-quiet" data-act="book" aria-expanded="false"></button>
    </span>`;
  const $arrow = $track.querySelector('.nc-errand-arrow');
  const $text = $track.querySelector('.nc-errand-text');
  const $postcard = $track.querySelector('[data-act="postcard"]');
  const $agent = $track.querySelector('[data-act="agent"]');
  const $bookBtn = $track.querySelector('[data-act="book"]');

  const $book = document.createElement('aside');
  $book.className = 'nc-journal glass';
  $book.setAttribute('role', 'dialog');
  $book.hidden = true;
  $book.innerHTML = '<header><b></b><button type="button" data-act="close">×</button></header><p></p><ol></ol>';
  const $bookTitle = $book.querySelector('b'), $bookNote = $book.querySelector('p'), $bookList = $book.querySelector('ol');
  const $bookClose = $book.querySelector('[data-act="close"]');

  function openBook(open) {
    bookOpen = open;
    $book.hidden = !open;
    $bookBtn.setAttribute('aria-expanded', String(open));
    if (open) { lastBook = ''; renderBook(); $bookClose.focus(); } else $bookBtn.focus();
  }
  $track.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'postcard') onPostcard?.();
    else if (act === 'agent') onBringAgent?.();
    else if (act === 'book') openBook(!bookOpen);
  });
  $bookClose.addEventListener('click', () => openBook(false));
  $book.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); openBook(false); } });
  $bookList.addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-recipe]');
    if (!btn) return;
    const tag = btn.dataset.recipe;
    const text = formatRecipeSnippet(tag, btn.dataset.work);
    if (!await copyText(text)) return;
    btn.dataset.copied = 'true';
    btn.textContent = t('tour.recipeCopied');
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      if (!btn.isConnected) return;
      delete btn.dataset.copied;
      btn.textContent = t(`tour.recipe.${tag}`);
    }, 1500);
  });

  const $say = document.createElement('div');
  $say.className = 'nc-host-say';
  $say.hidden = true;
  $say.innerHTML = '<b></b><span></span>';
  const $sayName = $say.firstChild, $sayLine = $say.lastChild;
  // Keyboard visitors get the controls once, until they have found their feet.
  const $keys = document.createElement('div');
  $keys.className = 'nc-keys';
  $keys.hidden = true;
  let walked = 0, lastAt = null;
  const keyboard = typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
  (canvas.parentElement || document.body).append($track, $book, $say, $keys);

  function labels() {
    $postcard.textContent = t('tour.postcard');
    $agent.textContent = t('tour.bringAgent');
    $keys.textContent = t('tour.keys');
    $bookClose.setAttribute('aria-label', t('tour.close'));
    $book.setAttribute('aria-label', t('tour.journal'));
    for (const h of hosts) h.name = t(`tour.name${h.index % 6}`);
    lastHud = lastLine = lastBook = '';
  }
  labels();
  const offLang = onLangChange(labels);
  const by = (work) => t('tour.by', { owner: work.owner, agent: work.agent });

  function renderBook() {
    const key = works.map(w => w.id + (journal.tried.has(w.id) ? 2 : met.has(w.id) ? 1 : 0) + w.title + (w.recipes?.join('.') || '')).join();
    if (key === lastBook) return;
    lastBook = key;
    const known = works.filter(w => met.has(w.id));
    $bookBtn.textContent = t('tour.journalCount', { n: known.length, total: works.length });
    if (!bookOpen) return;
    const lang = getLang();
    $bookTitle.textContent = t('tour.journal');
    $bookNote.textContent = t('tour.journalNote', { world: worldName(), left: works.length - known.length }) + ' ' +
      msg(lang, 'tour-tried-count', { n: known.filter(w => journal.tried.has(w.id)).length });
    $bookList.textContent = '';
    for (const w of known) {
      const li = document.createElement('li'), name = document.createElement('b'), who = document.createElement('span');
      const tag = document.createElement('small');
      const tried = journal.tried.has(w.id);
      li.dataset.journal = tried ? 'tried' : 'met';
      tag.className = 'nc-journal-tag';
      tag.textContent = msg(lang, tried ? 'tour-tag-tried' : 'tour-tag-met');
      name.textContent = w.title;
      who.textContent = by(w);
      li.append(name, tag, who);
      if (Array.isArray(w.recipes) && w.recipes.length) {
        const row = document.createElement('div');
        row.className = 'nc-journal-recipes';
        for (const recipeTag of w.recipes) {
          if (!Object.hasOwn(WORK_RECIPE_SNIPPETS, recipeTag)) continue;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'nc-recipe-pill';
          btn.dataset.recipe = recipeTag;
          btn.dataset.work = w.id;
          btn.title = t('tour.recipeHint');
          btn.textContent = t(`tour.recipe.${recipeTag}`);
          row.append(btn);
        }
        if (row.childElementCount) li.append(row);
      }
      $bookList.append(li);
    }
  }

  function meet(work, quiet = false) {
    if (!work || met.has(work.id)) return;
    met.add(work.id);
    saveJournal(store, slug, journal);
    if (quiet) return;
    flash = t('tour.met', { work: work.title, by: by(work) });
    flashUntil = performance.now() + 3600;
  }

  function clear() {
    for (const h of hosts) {
      h.figure.removeFromParent();
      h.figure.userData.dispose?.();
    }
    hosts.length = 0;
  }

  function addHost(spot, index, stop) {
    const look = LOOKS[index % LOOKS.length];
    const figure = buildHumanAvatar({
      mode: 'solid', pose: 'standing', style: look.style, headwear: look.headwear,
      paletteId: HUMAN_PALETTES[(index * 2 + 1) % HUMAN_PALETTES.length].id,
    });
    figure.name = 'tour-host';
    figure.position.set(spot.x, spot.y, spot.z);
    figure.userData.tourHost = true;
    scene.add(figure);
    hosts.push({ figure, index, stop, yaw: 0, wave: 0, name: t(`tour.name${index % 6}`) });
  }

  // Rebuild only when the authored tour itself changes.
  function sync() {
    works = playMode.getWorks();
    const next = playMode.getTour().slice(0, MAX_HOSTS - 1);
    const key = next.map(s => `${s.id}@${Math.round(s.x)},${Math.round(s.z)}`).join('|');
    tour = next;
    if (key === signature) return;
    signature = key;
    clear();
    greeted = false;
    ride = null;
    if (tour.length < 2) return;
    const me = playMode.getState();
    // A car parked by the arrival point is the first thing to try.
    for (const w of works) {
      const d = Math.hypot(w.x - me.x, w.z - me.z);
      if (w.vehicle && d < RIDE_REACH && (!ride || d < ride.d)) ride = { ...w, d };
    }
    // A few steps ahead and to the side, so the greeter is in view on arrival.
    const greet = playMode.standSpot(me.x, me.z,
      me.x + Math.sin(me.yaw - .5), me.z + Math.cos(me.yaw - .5));
    if (greet) addHost(greet, 0, null);
    tour.forEach((stop, i) => {
      const from = i ? tour[i - 1] : me;
      const spot = playMode.standSpot(stop.x, stop.z, from.x, from.z);
      if (spot) addHost(spot, i + 1, stop);
    });
  }

  function lineFor(host, next, count, riding) {
    const total = tour.length;
    if (!host.stop) {
      if (count >= total) return `${t('tour.greeterDone', { world: worldName() })} ${homeHint()}`.trim();
      if (done) return t('tour.greeterBack', { world: worldName() });
      if (riding) return t('tour.greeterRide', { world: worldName(), work: ride.title, by: by(ride) });
      if (!count) return t('tour.greeterIntro', { world: worldName(), stop: next.label, total });
      return t('tour.greeterNext', { stop: next.label });
    }
    const stop = host.stop, at = tour.indexOf(stop);
    const made = stop.work ? t('tour.madeBy', { work: stop.work.title, by: by(stop.work) }) : '';
    if (!stop.collected) return done ? t('tour.hostHello', { stop: stop.label }) : made || t('tour.hostWaiting', { stop: stop.label });
    const fact = t(`tour.fact${Math.min(Math.max(at, 0), 3)}`);
    if (count >= total) return `${made} ${t('tour.hostLast')} ${homeHint()}`.trim();
    return `${made} ${fact} ${t('tour.hostNext', { next: next.label })}`.trim();
  }

  function update(dt, elapsed) {
    if (!playMode.isPlaying() || paused()) {
      $track.hidden = $say.hidden = $keys.hidden = true;
      if (bookOpen) openBook(false);
      for (const h of hosts) h.figure.visible = false;
      return;
    }
    sync();
    const me = playMode.getState();
    if (lastAt) walked += Math.min(2, Math.hypot(me.x - lastAt.x, me.z - lastAt.z));
    lastAt = { x: me.x, z: me.z };
    $keys.hidden = !keyboard || done || walked > 30;
    const guided = tour.length >= 2;
    if (guide) {
      const m = Math.hypot(guide.x - me.x, guide.z - me.z);
      if (m <= guide.reach) {
        flash = t('tour.guideArrived', { place: guide.label });
        flashUntil = performance.now() + 3200;
        guide = null;
        lastHud = '';
      }
    }
    if (!guided && works.length < 2 && !guide) { $track.hidden = $say.hidden = true; return; }
    const count = tour.filter(s => s.collected).length;
    const next = tour.find(s => !s.collected) || null;
    const still = reducedMotion();
    if (ride && !rode && me.mode === 'drive') { rode = true; meet(ride); }
    const riding = guided && ride && !rode && !count;

    // Walking up to a work is how a visitor gets to know it.
    let nearestNew = null, newDist = Infinity;
    for (const w of works) {
      if (met.has(w.id)) continue;
      const d = Math.hypot(w.x - me.x, w.z - me.z);
      if (d < MEET && !(riding && w.id === ride.id)) meet(w);
      else if (d < newDist) { newDist = d; nearestNew = w; }
    }
    for (const s of tour) if (s.collected && s.work) meet(works.find(w => w.id === s.work.id) || s.work);

    let speaker = null, nearest = HEAR;
    for (const h of hosts) {
      h.stop = h.stop ? tour.find(s => s.id === h.stop.id) || h.stop : null;
      const f = h.figure;
      f.visible = true;
      const dx = me.x - f.position.x, dz = me.z - f.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 14) {
        // Turn to face whoever walks up.
        const want = Math.atan2(dx, dz);
        const turn = Math.atan2(Math.sin(want - h.yaw), Math.cos(want - h.yaw));
        h.yaw += still ? turn : turn * Math.min(1, dt * 5);
        f.rotation.y = h.yaw;
      }
      const api = f.userData.avatarApi;
      api.update(dt, elapsed + h.index * 1.7, { moving: false, speed: 0 });
      h.wave += ((dist < HEAR && !still ? 1 : 0) - h.wave) * Math.min(1, dt * 6);
      if (h.wave > .02) {
        const arm = api.socket('hand');
        arm.rotation.x = -2.55 * h.wave;
        arm.rotation.z += Math.sin(elapsed * 8 + h.index) * .3 * h.wave;
      }
      if (dist < nearest) { nearest = dist; speaker = h; }
    }
    // Before the first errand the greeter is heard from the arrival point.
    if (!speaker && !greeted && !done && hosts[0] && !hosts[0].stop) speaker = hosts[0];
    if (speaker && !speaker.stop && nearest < HEAR) greeted = true;
    if (count) greeted = true;

    if (speaker && me.mode === 'walk') {
      const line = lineFor(speaker, next, count, riding);
      const key = speaker.name + line;
      if (key !== lastLine) {
        lastLine = key;
        $sayName.textContent = `${speaker.name} · ${t('tour.townsfolk')}`;
        $sayLine.textContent = line;
      }
      _head.set(speaker.figure.position.x, speaker.figure.position.y + 2.05, speaker.figure.position.z).project(camera);
      const shown = _head.z < 1 && Math.abs(_head.x) < 1.05 && Math.abs(_head.y) < 1.05;
      $say.hidden = false;
      $say.classList.toggle('nc-host-say-docked', !shown);
      if (shown) {
        const rect = canvas.getBoundingClientRect();
        const x = rect.left + (_head.x * .5 + .5) * rect.width;
        const y = rect.top + (-_head.y * .5 + .5) * rect.height;
        const half = $say.offsetWidth / 2 + 10;
        $say.style.transform = `translate(${Math.round(Math.max(rect.left + half, Math.min(rect.right - half, x)))}px,${Math.round(Math.max(rect.top + $say.offsetHeight + 96, y))}px) translate(-50%,-100%)`;
      }
    } else $say.hidden = true;

    if (guided && count >= tour.length && !finished) {
      finished = true;
      done = true;
      try { localStorage.setItem(DONE_PREFIX + slug, '1'); } catch {}
    }
    // One line: the errand while the tour runs, then whatever work is still unmet.
    const steps = tour.length + (ride ? 1 : 0);
    let hud, goal = null, tryNext = null;
    if (performance.now() < flashUntil) hud = flash;
    else if (guide) { goal = guide; hud = t('tour.guide', { place: guide.label, m: Math.round(Math.hypot(guide.x - me.x, guide.z - me.z)) }); }
    else if (riding) { goal = ride; hud = t('tour.errandRide', { n: 1, total: steps, work: ride.title, by: by(ride) }); }
    else if (guided && !done && next) {
      goal = next;
      hud = t('tour.errand', { n: count + 1 + (ride ? 1 : 0), total: steps, stop: next.label, m: Math.round(Math.hypot(next.x - me.x, next.z - me.z)) });
    } else if ((tryNext = nextToTry(works, journal, me, operable()))) {
      // A work the visitor can operate but has not tried comes before one merely unmet.
      goal = tryNext;
      hud = msg(getLang(), 'tour-try-next', { left: works.length - works.filter(w => met.has(w.id)).length,
        work: tryNext.title, by: by(tryNext), m: Math.round(tryNext.d) });
    } else if (nearestNew) {
      goal = nearestNew;
      hud = t('tour.unmet', { left: works.length - works.filter(w => met.has(w.id)).length, work: nearestNew.title, m: Math.round(newDist) });
    } else hud = t('tour.allMet', { total: works.length });
    $track.hidden = false;
    if (hud !== lastHud) {
      lastHud = hud;
      $text.textContent = hud;
    }
    const wrapUp = guided && finished;
    if ($postcard.hidden === wrapUp) {
      $postcard.hidden = $agent.hidden = !wrapUp;
      $track.classList.toggle('nc-errand-done', wrapUp);
    }
    $arrow.hidden = !goal || performance.now() < flashUntil;
    if (goal) $arrow.style.transform = `rotate(${(me.yaw - Math.atan2(goal.x - me.x, goal.z - me.z)).toFixed(2)}rad)`;
    renderBook();
    layoutCaption();
  }

  // The recording lens and the player camera can differ. Only move the
  // caption here, without advancing a host, the journal or a simulation.
  function layoutCaption() {
    if ($say.hidden || !$say.classList.contains('nc-host-say-docked')) return;
    if (window.innerWidth > 680) {
      $say.style.removeProperty('transform');
      return;
    }
    const rect = canvas.getBoundingClientRect();
    let top = $track.getBoundingClientRect().bottom + 7;
    const head = playMode.getHumanAvatar()?.userData.avatarApi?.socket('wear');
    if (head && !playMode.inFirstPerson() && $say.offsetWidth > rect.width / 2) {
      camera.updateMatrixWorld();
      head.getWorldPosition(_head).applyMatrix4(camera.matrixWorldInverse);
      if (_head.z < -camera.near) {
        const radius = .29 * rect.height * camera.projectionMatrix.elements[5] / (-2 * _head.z);
        const face = rect.top + (1 - _head.applyMatrix4(camera.projectionMatrix).y) * rect.height / 2;
        const h = $say.offsetHeight;
        // Keep the coat visible if only the crown of the hat would overlap.
        if (top + h > face - radius * .55 && top < face + radius) {
          const below = face + radius + 8;
          const dock = document.querySelector('.nc-landmark-dock:not([hidden])');
          const limit = Math.min(rect.bottom - 152, dock?.getBoundingClientRect().top || rect.bottom);
          if (below + h < limit) top = below;
        }
      }
    }
    $say.style.transform = `translateY(${Math.round(top)}px)`;
  }

  return {
    update,
    layoutCaption,
    // True while a first-time visitor still has the whole tour ahead.
    firstVisit: () => !done,
    // Works met in this browser, newest last. The journal stays local and grants nothing.
    metIds: () => [...met],
    // A local trial or an accepted action. Recorded in this browser only, never uploaded.
    tried(workId) {
      if (!markTried(journal, workId)) return;
      saveJournal(store, slug, journal);
      lastBook = lastHud = '';
    },
    // Point the errand arrow at a place until the visitor is within `reach` metres.
    setGuide(next) {
      guide = next && Number.isFinite(next.x) && Number.isFinite(next.z)
        ? { x: next.x, z: next.z, label: String(next.label || ''), reach: next.reach ?? 6 } : null;
      flashUntil = 0;
      lastHud = '';
    },
    guiding: () => guide && { ...guide },
    dispose() {
      clear();
      offLang?.();
      $track.remove();
      $book.remove();
      $keys.remove();
      $say.remove();
    },
  };
}
