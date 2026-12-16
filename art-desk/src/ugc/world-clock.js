// Pure clock projection. The same routine runs in the authority and in the renderer.
export const mod = (a, b) => ((a % b) + b) % b;
const names = ['dawn','day','sunset','night'];
const hours = [5,8,16.5,19.5,29];
// Quarter-cycle labels centred on the extrema. Direction is determined by
// phase, not by comparing two frames, so a late joiner sees the same tide.
export function tidePhase(table, at) {
  if (!table || !Number.isFinite(at)) return null;
  if (table.next && at>=table.schedule.effectiveAt) return tidePhase(table.next,at);
  const {periodSec:p,ampM,offsetSec} = table.tide;
  if (!(ampM>0) || !(p>0)) return null;
  const pos=mod(Math.floor((at-table.epoch)/1000)-offsetSec,p);
  const slot=Math.floor((pos+p/8)/(p/4));
  const names=['high','falling','low','rising'];
  return {name:names[slot%4],next:names[(slot+1)%4],seconds:Math.ceil((slot+.5)*p/4-pos)};
}
export function sampleClock(table, at) {
  if (table.next && at>=table.schedule.effectiveAt) return sampleClock(table.next,at);
  const elapsed = Math.floor((at - table.epoch)/1000);
  let part = mod(elapsed, table.cycleSec), index = 0;
  while (index < 3 && part >= table.phases[index]) part -= table.phases[index++];
  const hour = (hours[index]+part/table.phases[index]*(hours[index+1]-hours[index]))%24;
  const {periodSec,ampM,offsetSec,lowWindow} = table.tide;
  const tp = mod(elapsed-offsetSec,periodSec);
  const slot = table.weather.find(item => at >= item.from && at < item.to);
  return {hour, phase:names[index], night:index === 3, weatherKind:slot?.kind ?? null,
    lowTide:ampM > 0 && tp >= lowWindow[0] && tp <= lowWindow[1],
    tideM:ampM * Math.cos((2*Math.PI*tp)/periodSec)};
}

// Cache lifetime is covered by the forecast. A stale table never invents a forecast.
export function followClock({slug, apply, get = fetch, mono = () => performance.now()}) {
  let anchor, table, last, deadline = -Infinity, loading = false, closed = false;
  async function sync() {
    if (loading || closed) return;
    loading = true;
    const start = mono();
    try {
      const sig = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(8000) : undefined;
      const res = await get('/api/v4/gai/v5/worlds/'+encodeURIComponent(slug)+'/clock', {cache:'no-store',signal:sig});
      if (!res.ok) return;
      const value = await res.json();
      if (closed || value.worldSlug !== slug || !Number.isFinite(value.serverNow) || !Array.isArray(value.weather)) return;
      const age = Number(res.headers.get('age') ?? 0);
      const next = value.serverNow + (Number.isFinite(age) ? age*1000 : 0) - (start + mono()) / 2;
      if (!sampleClock(value,next+mono()).weatherKind) return;
      anchor = next;
      table = value;
      deadline = -Infinity;
    } catch {
      // Offline: continue the signed-in world's last forecast only until its end.
    } finally { loading = false; }
  }
  function tick(force = false) {
    const now = mono();
    if (!table || closed || (!force && now < deadline)) return;
    if (table.next && anchor+now>=table.schedule.effectiveAt) table=table.next;
    deadline = now+1000;
    const sample = sampleClock(table, anchor+now);
    last = sample.weatherKind ? {...sample,serverNow:anchor+now} : null;
    apply(last,table);
  }
  const resume = () => { if (!document.hidden) { tick(true); void sync(); } };
  const timer = setInterval(sync,60000);
  document.addEventListener('visibilitychange', resume);
  void sync();
  return { tick, current:()=>last, table:()=>table, close(){
    closed = true; clearInterval(timer); document.removeEventListener('visibilitychange',resume);
  }};
}
