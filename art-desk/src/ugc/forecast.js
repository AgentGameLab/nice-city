import { msg } from './fluent.js';
import { getLang, onLangChange } from './i18n.js';
import { mod, sampleClock } from './world-clock.js';

const tr = (key,vars) => msg(getLang(),'life-'+key,vars);
const skyText = kind => tr(kind === 'cloudy' ? 'cloud' : kind);
const clockText = hour => [Math.floor(hour),Math.floor(hour*60)%60].map(n=>String(n).padStart(2,'0')).join(':');

function nextTide(table,at,peak) {
  const {offsetSec,periodSec} = table.tide;
  const period = periodSec*1000;
  const first = table.epoch + offsetSec*1000 + (peak ? 0 : period/2);
  const time = at + (mod(first-at,period) || period);
  return time >= table.schedule?.effectiveAt ? null : time;
}

// Preview coordinates are read-only. The camera, sea, lighting and simulations
// keep following the current authoritative instant throughout scrubbing.
export function forecastView(table,now,preview) {
  const end = table?.weather?.at(-1)?.to;
  if (!Number.isFinite(now) || !(now<end)) return null;
  const at = preview > now && preview < end ? preview : now;
  const sample = sampleClock(table,at);
  if (!sample.weatherKind || !sampleClock(table,now).weatherKind) return null;
  const first = table.weather.findIndex(s=>s.to>now);
  let rainEnd, rain;
  for (let i=first;i<table.weather.length;i++) {
    const slot=table.weather[i];
    if (slot.kind!=='rain') continue;
    if (slot.from<=now || rainEnd===slot.from) rainEnd=slot.to;
    else {rain=slot.from; break;}
  }
  return {now,at,end,sample,rain,rainEnd,hasTide:table.tide.ampM>0,
    high:nextTide(table,now,true),low:nextTide(table,now,false)};
}

const glyph = {
  clear:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z',
  moon:'M20 15A9 9 0 0 1 9 3a9.3 9.3 0 1 0 11 12Z',
  cloudy:'M7 18h11a4 4 0 0 0 0-8A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9Z',
  rain:'M6 14h12a4 4 0 0 0 0-8A6 6 0 0 0 6 6a4 4 0 0 0 0 8Zm1 3-1 2m6-1-1 3m6-4-1 2',
};
function wave(table,start,end) {
  const {periodSec,offsetSec} = table.tide;
  const count = Math.max(144,Math.ceil((end-start)/(periodSec*1000))*12);
  const points=[];
  for (let i=0;i<=count;i++) {
    const t = (start-table.epoch+(end-start)*i/count)/1000;
    const y = 23-17*Math.cos(2*Math.PI*(t-offsetSec)/periodSec);
    points.push((300*i/count).toFixed(2)+','+y.toFixed(2));
  }
  return 'M'+points.join('L');
}

export function mountForecast(stage) {
  const host = document.createElement('div');
  host.className = 'nc-forecast';
  host.innerHTML = `
    <button class="fc-pill" type="button" aria-controls="fc-card" aria-expanded="false">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path/></svg>
      <b></b><span></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 10 6 6 6-6"/></svg>
    </button>
    <section id="fc-card" role="dialog" aria-labelledby="fc-heading" hidden>
      <header><strong id="fc-heading"></strong><button type="button" class="fc-close">×</button></header>
      <p class="fc-empty" role="status"></p>
      <div class="fc-details">
        <div class="fc-head"><time></time><output></output></div>
        <div class="fc-graph">
          <svg viewBox="0 0 300 48" preserveAspectRatio="none" aria-hidden="true"><path class="fc-fill"/><path class="fc-line"/></svg>
          <div class="fc-track"></div><i></i><input type="range" min="0" step="1" value="0">
        </div>
        <div class="fc-times"><button type="button"></button><small></small></div>
        <p class="fc-rain"></p>
        <div class="fc-tides"><button type="button"></button><button type="button"></button></div>
      </div>
    </section>`;
  stage.append(host);
  const find = selector=>host.querySelector(selector);
  const card = find('#fc-card'), pill = find('.fc-pill'), slider = find('input');
  const [high,low] = host.querySelectorAll('.fc-tides button');
  let table, current, preview = 0, graphKey = '', view, locale, fmt, meters;
  function fitCard() {
    if (card.hidden) return;
    // The landmark changes height with the language and content of a work.
    // Keep the forecast scrollable inside the actual space above the HUD.
    const {top,left,right} = card.getBoundingClientRect();
    let bottom = innerHeight;
    for (const el of stage.querySelectorAll('.nc-landmark-dock, .play-bubble, .nc-drive-bar, .nc-machine-bar, .nc-minimap')) {
      const box = el.getBoundingClientRect();
      if (box.width && box.left<right && box.right>left && box.top>top) bottom = Math.min(bottom,box.top);
    }
    card.style.setProperty('--fc-available',Math.max(84,bottom-top-10)+'px');
  }
  function render() {
    if (locale !== getLang()) {
      locale = getLang();
      fmt = new Intl.DateTimeFormat(locale,{weekday:'short',hour:'2-digit',minute:'2-digit',timeZoneName:'short'});
      meters = new Intl.NumberFormat(locale,{style:'unit',unit:'meter',maximumFractionDigits:2,minimumFractionDigits:2});
      find('#fc-heading').textContent = tr('forecast');
      find('.fc-close').setAttribute('aria-label',tr('close'));
      find('.fc-times button').textContent = tr('clock');
      find('.fc-empty').textContent = tr('clockPending');
      slider.setAttribute('aria-label',tr('forecast'));
    }
    const now = current?.serverNow;
    view = forecastView(table,now,preview);
    const valid = !!view;
    const clock = valid ? clockText(current.hour) : '';
    const text = valid ? skyText(current.weatherKind) : tr('forecast');
    const icon = valid && current.night && current.weatherKind==='clear' ? 'moon' : current?.weatherKind || 'cloudy';
    find('.fc-pill path').setAttribute('d',glyph[icon]);
    find('.fc-pill b').textContent = clock;
    find('.fc-pill span').textContent = text;
    pill.title = tr('forecast');
    pill.setAttribute('aria-label',[tr('forecast'),clock,text].join(' '));
    if (card.hidden) return;
    find('.fc-empty').hidden = valid;
    find('.fc-details').hidden = !valid;
    fitCard();
    if (!valid) return;
    const {at,end,sample,hasTide,rain,rainEnd} = view;
    const sky = skyText(sample.weatherKind);
    const simulated = clockText(sample.hour)+' · '+tr(sample.phase);
    const tide = hasTide ? tr('tide')+' '+meters.format(sample.tideM) : '';
    find('time').textContent = simulated;
    find('output').textContent = [sky,tide].filter(Boolean).join(' · ');
    const first = table.weather.find(s=>s.to>now);
    const begin = first.from;
    const duration = end-begin;
    slider.max = String(Math.ceil((end-now)/1000)-1);
    slider.value = String(Math.floor((at-now)/1000));
    const local = fmt.format(at);
    slider.setAttribute('aria-valuetext',[local,simulated,sky,tide].filter(Boolean).join(' · '));
    find('.fc-times button').textContent = preview>now ? tr('clock')+' ↶' : tr('clock');
    find('.fc-times button').title = local;
    find('.fc-times small').textContent = tr('forecastEnd',{time:fmt.format(end)});
    find('.fc-times small').title = fmt.format(end);
    const graph = find('.fc-graph');
    graph.style.setProperty('--cursor',100*(at-now)/(end-now)+'%');
    graph.style.setProperty('--start',100*(begin-now)/(end-now)+'%');
    const nextKey = [begin,end,table.worldSlug].join(':');
    if (graphKey !== nextKey) {
      graphKey = nextKey;
      find('.fc-graph svg').style.display = hasTide ? '' : 'none';
      if (hasTide) {
        const curve = wave(table,begin,end);
        find('.fc-fill').setAttribute('d',curve+'L300 48H0Z');
        find('.fc-line').setAttribute('d',curve);
      }
      const colors = [];
      for (const s of table.weather) if (s.to>now) {
        colors.push(({clear:'#ffd08a',cloudy:'#a4b3c6',rain:'#6ad5ff'})[s.kind]+' '+
          100*(s.from-begin)/duration+'% '+100*(s.to-begin)/duration+'%');
      }
      find('.fc-track').style.background = 'linear-gradient(to right,'+colors.join(',')+')';
    }
    find('#fc-heading').textContent = tr('forecast')+' · '+local;
    find('.fc-rain').textContent = rain ? tr('nextRain',{time:fmt.format(rain)}) : rainEnd ?
      tr('rain')+' · '+tr('forecastEnd',{time:fmt.format(rainEnd)}) : tr('noRain');
    find('.fc-tides').hidden = !hasTide || (view.high == null && view.low == null);
    if (hasTide) {
      for (const [button, time, key] of [[high,view.high,'nextHigh'],[low,view.low,'nextLow']]) {
        button.hidden = time == null;
        button.disabled = button.hidden || time>=end;
        button.textContent = button.hidden ? '' : tr(key,{time:fmt.format(time)});
      }
    }
  }
  function seek(at) { preview = at; render(); }
  function close(focus = false) {
    if (card.hidden) return;
    card.hidden = true;
    pill.setAttribute('aria-expanded','false');
    preview = 0;
    if (focus) pill.focus({preventScroll:true});
  }
  pill.onclick = () => {
    if (!card.hidden) return close();
    card.hidden = false;
    pill.setAttribute('aria-expanded','true');
    render();
    (view ? slider : find('.fc-close')).focus({preventScroll:true});
  };
  slider.oninput = () => seek(slider.value === '0' ? 0 : current.serverNow+Number(slider.value)*1000);
  slider.onkeydown = event => {
    if (!view || !['ArrowLeft','ArrowDown','ArrowRight','ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const forward = event.key==='ArrowRight' || event.key==='ArrowUp';
    const slot = forward ? table.weather.find(s=>s.from>view.at) : table.weather.findLast(s=>s.from<view.at);
    seek(slot?.from ?? (forward ? view.end-1 : 0));
  };
  high.onclick = ()=>seek(view.high);
  low.onclick = ()=>seek(view.low);
  find('.fc-times button').onclick = ()=>seek(0);
  find('.fc-close').onclick = ()=>close(true);
  const outside = e=>{if(!host.contains(e.target)) close();};
  const esc = e=>{
    if (e.key==='Escape' && !card.hidden) {e.stopPropagation();e.preventDefault();close(true);}
  };
  document.addEventListener('pointerdown',outside,true);
  document.addEventListener('focusin',outside,true);
  document.addEventListener('keydown',esc,true);
  window.addEventListener('resize',fitCard);
  const unsubscribe = onLangChange(render);
  render();
  return {
    update(sample,clock) { current = sample; table = clock; render(); },
    dispose() {
      unsubscribe();
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);
      document.removeEventListener('keydown',esc,true);
      window.removeEventListener('resize',fitCard);
      host.remove();
    },
  };
}
