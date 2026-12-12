import { createHash } from 'node:crypto';
import { mod, sampleClock } from '../../src/ugc/world-clock.js';
import { UgcError } from './ugc-store.mjs';

const coastEpoch = Date.parse('2026-01-01T08:30:00Z');
const invalid = field => { throw new UgcError(422,'INVALID_WORLD_CLOCK','Invalid clock setting.',{field}); };
function fields(obj, allowed) {
  if (!obj || Array.isArray(obj) || typeof obj !== 'object' || Object.keys(obj).some(k=>!allowed.includes(k))) invalid('manifest');
}
function int(value, min, max, field) {
  if (!Number.isSafeInteger(value) || value < min || value > max) invalid(field);
  return value;
}
export function clockSettings(slug, input = {}) {
  fields(input,['cycleSec','phases','slotSec','rainPercent','seed','tide']);
  const {cycleSec=21600, seed=slug, tide={}} = input;
  int(cycleSec,3600,86400,'cycleSec');
  if (typeof seed !== 'string' || !seed.trim() || Buffer.byteLength(seed)>128 || /[\u0000-\u001f\u007f]/u.test(seed)) invalid('seed');
  let count = Math.min(12,Math.floor(cycleSec/600));
  while (cycleSec % count) count--;
  const slotSec = input.slotSec === undefined ? cycleSec/count : input.slotSec;
  int(slotSec,600,cycleSec,'slotSec');
  if (cycleSec%slotSec) invalid('slotSec');
  // Only new manifests resolve defaults here. Published tables retain their stored slots.
  const {rainPercent=slotSec===cycleSec ? 0 : 15} = input;
  int(rainPercent,0,slotSec===cycleSec ? 0 : 40,'rainPercent');
  const defaults = [1/6,5/12,1/4].map(r=>Math.round(cycleSec*r));
  const phases = input.phases === undefined ? [...defaults,cycleSec-defaults.reduce((a,b)=>a+b,0)] : input.phases;
  if (!Array.isArray(phases) || phases.length!==4 ||
    phases.reduce((a,b)=>a+int(b,Math.ceil(cycleSec*0.05),cycleSec,'phases'),0)!==cycleSec || phases[3]>cycleSec/2) invalid('phases');
  fields(tide,['periodSec','ampM']);
  const {periodSec=22500,ampM=0.4}=tide;
  int(periodSec,1800,172800,'periodSec');
  if (!Number.isFinite(ampM) || ampM<0 || ampM>2) invalid('ampM');
  const scale = s => Math.round(s*periodSec/22500);
  return {cycleSec,slotSec,seed,rainPercent,phases:[...phases],
    tide:{periodSec,ampM,offsetSec:scale(4050),lowWindow:[scale(8050),scale(14450)]}};
}
export function openManifest(slug,manifest) {
  fields(manifest,['version','template','clock']);
  if (manifest.version !== 1 || manifest.template !== 'blank') invalid('template');
  return {version:1,template:'blank',clock:clockSettings(slug,manifest.clock)};
}

const updateInterval = 86400000;
const original = world => ({clock:world.worldManifest?.clock ?? clockSettings(world.slug)});
function phaseAt(world,now) {
  const plan=world.clockSchedule;
  if (!plan) return original(world);
  return now>=plan.next.from ? plan.next : plan.previous;
}

// A table is derived from an immutable epoch. A change can fall inside a new
// slot; clip only the visible part, preserving deterministic hashes thereafter.
function tableAt(world,now,phase) {
  const settings = phase.clock;
  const {cycleSec,seed,slotSec,phases,rainPercent} = settings;
  const epoch = world.slug==='polite-coast' ? coastEpoch : Date.parse(world.createdAt);
  const count = cycleSec/slotSec;
  const first = Math.floor((now-epoch)/(1000*slotSec));
  const transition = Math.floor((phase.from-epoch)/(1000*slotSec));
  const sunset = Math.min(count-1,Math.floor((phases[0]+phases[1]+phases[2]/2)/slotSec));
  const weather=[];
  let rain=0;
  // Sunset is always dry, so it also seeds the consecutive-rain counter.
  for(let i=first-mod(first-sunset,count);i<first+3*count;i++){
    if (i===transition) rain=phase.wet;
    const cycle = Math.floor(i/count), slot = mod(i,count);
    const hash = createHash('sha256').update(seed+':'+cycle+':'+(slot+1)).digest().readUInt32BE(0)%100;
    let kind = cycle===0 || hash < 75-rainPercent ? 'clear' : hash < 100-rainPercent ? 'cloudy' : 'rain';
    if (kind==='rain' && (rain===2 || slot===sunset)) kind='cloudy';
    rain=kind==='rain'?rain+1:0;
    if(i<first) continue;
    const from=epoch+i*slotSec*1000;
    weather.push({from:i===transition?phase.from:from,to:from+slotSec*1000,kind});
  }
  const table={worldSlug:world.slug,serverNow:now,epoch,...settings,forecastCycles:3,weather};
  return {...table,...sampleClock(table,now)};
}

export function forecast(world,now) {
  if (!world || world.mode!=='open') throw new UgcError(404,'PUBLIC_WORLD_NOT_FOUND','Public world not found.');
  const plan=world.clockSchedule;
  const result=tableAt(world,now,phaseAt(world,now));
  result.schedule=null;
  result.nextAllowedAt=plan ? Math.max(plan.scheduledAt+updateInterval,plan.next.from) : null;
  if (plan && now<plan.next.from) {
    const effectiveAt=plan.next.from;
    result.weather=result.weather.filter(slot=>slot.to<=effectiveAt);
    result.schedule={scheduledAt:plan.scheduledAt,effectiveAt,clock:plan.next.clock};
    result.next=tableAt(world,effectiveAt,plan.next);
  }
  result.expected={revision:plan?.revision ?? 0,publishedThrough:result.weather.at(-1).to};
  return structuredClone(result);
}

// Persist only the two parameter sets at the boundary. No per-world timer,
// no invalidation of public scene revisions, no sliding activation date.
export function clockSchedule(world,now,body) {
  fields(body,['confirm','expected','clock']);
  if (body.confirm!==true) throw new UgcError(422,'CLOCK_CONFIRM_REQUIRED','CLOCK_CONFIRM_REQUIRED');
  if (!body.clock) invalid('clock');
  const clock=clockSettings(world.slug,body.clock);
  const plan=world.clockSchedule;
  if (plan && now<plan.scheduledAt+updateInterval) {
    throw new UgcError(429,'CLOCK_RATE_LIMIT','CLOCK_RATE_LIMIT',{retryAfterMs:plan.scheduledAt+updateInterval-now});
  }
  if (plan && now<plan.next.from) throw new UgcError(409,'CLOCK_ALREADY_SCHEDULED','CLOCK_ALREADY_SCHEDULED');
  const {expected,weather}=forecast(world,now);
  if (body.expected?.revision!==expected.revision || body.expected?.publishedThrough!==expected.publishedThrough) {
    throw new UgcError(409,'CLOCK_STALE','CLOCK_STALE');
  }
  let wet=0;
  while (weather.at(-1-wet)?.kind==='rain') wet++;
  return {revision:expected.revision+1,scheduledAt:now,previous:phaseAt(world,now),
    next:{clock,from:expected.publishedThrough,wet}};
}
