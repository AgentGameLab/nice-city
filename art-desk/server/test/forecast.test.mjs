import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { forecast, openManifest } from '../lib/city-clock.mjs';
import { forecastView } from '../../src/ugc/forecast.js';
import { sampleClock } from '../../src/ugc/world-clock.js';

const at = Date.parse('2026-01-01T08:30:00Z');
const coast = {slug:'polite-coast',mode:'open'};
test('forecast preview tracks the public tide phase, including exact peak and trough boundaries',()=>{
  const table = forecast(coast,at);
  const v = forecastView(table,at);
  assert.equal(v.high,at+4050000);
  assert.equal(v.low,at+15300000);
  assert.equal(forecastView(table,v.high).high,v.high+22500000);
  assert.equal(forecastView(table,v.low).low,v.low+22500000);
  assert.equal(forecastView(table,at,v.high).sample.tideM,.4);
  assert.equal(forecastView(table,at,v.low).sample.tideM,-.4);
  assert.deepEqual(forecastView(table,at).sample,sampleClock(table,at));
});

test('the last forecast before a scheduled change cannot promise tides beyond the cutover',()=>{
  const table = forecast(coast,at);
  const before = forecastView(table,at);
  table.schedule = {effectiveAt:before.low};
  assert.equal(forecastView(table,at).high,before.high);
  assert.equal(forecastView(table,at).low,null);
  assert.equal(forecastView(table,before.high).high,null);
});

test('clock scrubbing does not mutate the supplied table or invent weather after forecast expiry',()=>{
  const table = forecast(coast,at);
  const copy = structuredClone(table);
  assert.equal(forecastView(undefined,undefined),null);
  const end = table.weather.at(-1).to;
  assert.equal(forecastView(table,at-1),null);
  assert.equal(forecastView(table,end),null);
  assert.equal(forecastView(table,at,end).at,at);
  for(const {from,to,kind} of table.weather) {
    assert.equal(forecastView(table,at,from).sample.weatherKind,kind);
    assert.equal(forecastView(table,at,to-1).sample.weatherKind,kind);
  }
  assert.deepEqual(table,copy);
});

test('consecutive rain is one event. A custom world with tides disabled never displays tide controls',()=>{
  const manifest = openManifest('quiet',{version:1,template:'blank',clock:{tide:{ampM:0},rainPercent:0}});
  const table = forecast({slug:'quiet',mode:'open',createdAt:new Date(at).toISOString(),worldManifest:manifest},at);
  assert.equal(forecastView(table,at).hasTide,false);
  assert.equal(forecastView(table,at).rain,undefined);
  const [a,b,c,d]=table.weather;
  a.kind=b.kind=d.kind='rain';
  c.kind='clear';
  assert.equal(forecastView(table,at).rainEnd,c.from);
  assert.equal(forecastView(table,at).rain,d.from);
  assert.equal(forecastView(table,c.from).rain,d.from);
  assert.equal(forecastView(table,d.from).rain,undefined);
});
