// Original seamless performances, rendered with the CC0 VSCO 2 CE instruments.
// https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e
const revisions = { ebb:'477ddad80671', flood:'02b96c74569e', night:'d7f25a9304c9' };
const key = 'nice-city.moon-bay.music.v1';

export function movement(phase, night, aboard) {
  if (aboard) return 'flood';
  if (night) return 'night';
  return phase === 'high' || phase === 'rising' ? 'flood' : 'ebb';
}

// Only the playing performance and its incoming replacement are decoded.
// Leave the first paint, inactive visitors and other worlds free of music I/O.
export function harborScore(node, tr) {
  const toggle = node.querySelector('[data-score]');
  const pick = node.querySelector('[data-movement]');
  const volume = node.querySelector('[data-level]');
  const caption = node.querySelector('[data-title]');
  const life = new AbortController();
  const listen = (el, type, fn) => el.addEventListener(type, fn, {signal:life.signal});
  let prefs;
  try { prefs = JSON.parse(localStorage.getItem(key)); } catch { /* private window */ }
  let muted = prefs?.muted === true;
  if (Number.isInteger(prefs?.level)) volume.value = String(prefs.level);
  const save = () => {
    try { localStorage.setItem(key, JSON.stringify({muted,level:Number(volume.value)})); }
    catch { /* preferences remain local to this visit */ }
  };
  let context, master, duck, current, request, failure = false, paused = true;
  let scene = 'ebb', language, suspendTimer;
  const desired = () => pick.value === 'auto' ? scene : pick.value;
  function show() {
    const state = failure ? 'failed' : paused ? 'play' : 'pause';
    const name = tr('music-'+state);
    toggle.title = name;
    toggle.setAttribute('aria-label', name);
    toggle.dataset.score = state;
    const title = failure ? name : request ? tr('music-loading') : tr('music-'+desired());
    caption.textContent = title;
    caption.title = title;
  }
  function fade(param, value, seconds) {
    param.setTargetAtTime(value, context.currentTime, seconds / 4);
  }
  function changeLevel() {
    if (master) fade(master.gain, paused || document.hidden ? 0 : Number(volume.value)/100, .23);
  }
  function cancelLoad() {
    request?.abort();
    request = null;
  }
  function fail() {
    cancelLoad();
    paused = failure = true;
    changeLevel();
    show();
    scheduleSuspend();
  }
  async function switchTo() {
    cancelLoad();
    const id = desired();
    if (paused || current?.id === id) return show();
    const task = request = new AbortController();
    show();
    const deadline = setTimeout(() => { if (request === task) fail(); }, 45000);
    try {
      const response = await fetch('/art-desk/assets/showcase/moon-bay/'+id+'.ogg?v='+revisions[id],
        {signal:task.signal});
      if (!response.ok) throw Error('music '+response.status);
      const buffer = await context.decodeAudioData(await response.arrayBuffer());
      if (task !== request) return;
      const source = context.createBufferSource(), level = context.createGain();
      source.buffer = buffer;
      source.loop = true;
      source.connect(level).connect(duck);
      source.onended = () => { source.disconnect(); level.disconnect(); };
      const now = context.currentTime;
      const end = now + (current ? 3.6 : 1.4);
      level.gain.setValueAtTime(0, now);
      level.gain.linearRampToValueAtTime(1, end);
      source.start(now);
      if (current) {
        const out = current.level.gain;
        if (out.cancelAndHoldAtTime) out.cancelAndHoldAtTime(now);
        else {
          const value = out.value;
          out.cancelScheduledValues(now);
          out.setValueAtTime(value, now);
        }
        out.linearRampToValueAtTime(0, end);
        current.source.stop(end + .05);
      }
      current = {id,source,level};
      request = null;
      show();
    } catch (error) {
      if (task !== request) return;
      console.warn('Moon Bay music unavailable', error.message);
      fail();
    } finally { clearTimeout(deadline); }
  }
  function scheduleSuspend() {
    clearTimeout(suspendTimer);
    suspendTimer = setTimeout(() => {
      if ((paused || document.hidden) && context?.state === 'running') context.suspend().catch(()=>{});
    }, 330);
  }
  function resume() {
    clearTimeout(suspendTimer);
    try {
      if (!context) {
        context = new AudioContext({latencyHint:'playback'});
        master = context.createGain();
        master.gain.value = 0;
        duck = context.createGain();
        duck.connect(master).connect(context.destination);
      }
      paused = failure = false;
      context.resume().catch(() => { if (!life.signal.aborted && !paused) fail(); });
      changeLevel();
      switchTo();
    } catch { fail(); }
  }
  listen(toggle, 'click', () => {
    muted = !paused;
    if (muted) {
      paused = true;
      cancelLoad();
      changeLevel();
      scheduleSuspend();
      show();
    } else resume();
    save();
  });
  listen(pick, 'change', () => {
    if (paused) { muted = false; save(); resume(); }
    else switchTo();
  });
  listen(volume, 'input', () => { changeLevel(); save(); });
  // A guest can just start walking. A deliberate pause survives map revisits.
  listen(window, 'keydown', event => {
    if (muted || !paused || failure || event.repeat || node.hidden || document.hidden ||
        !node.getClientRects().length || event.altKey || event.metaKey || event.ctrlKey ||
        event.target.closest?.('input,select,textarea,[contenteditable=true],[role=dialog]')) return;
    if (/^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(event.code)) resume();
  });
  listen(window, 'pointerdown', event => {
    if (muted || !paused || failure || node.hidden || document.hidden || !node.getClientRects().length) return;
    if (event.target.tagName === 'CANVAS' && event.button === 0) resume();
  });
  listen(document,'visibilitychange', () => {
    if (paused) return;
    if (document.hidden) {
      fade(master.gain, 0, .18);
      scheduleSuspend();
    } else {
      clearTimeout(suspendTimer);
      context.resume().catch(() => { if (!life.signal.aborted) fail(); });
      changeLevel();
    }
  });
  return {
    update(lang, next) {
      if (language !== lang) {
        language = lang;
        volume.setAttribute('aria-label',tr('music-volume'));
        pick.setAttribute('aria-label',tr('music-auto'));
        for (const option of pick.options) option.textContent = tr('music-'+option.value);
        show();
      }
      if (next !== scene) {
        scene = next;
        if (pick.value === 'auto') switchTo();
      }
    },
    duck() {
      if (!duck || paused) return;
      const time = context.currentTime;
      duck.gain.cancelScheduledValues(time);
      fade(duck.gain, .32, .14);
      duck.gain.setTargetAtTime(1, time+1.65, .52);
    },
    dispose() {
      life.abort();
      cancelLoad();
      clearTimeout(suspendTimer);
      if (context && context.state !== 'closed') context.close().catch(()=>{});
    },
  };
}
