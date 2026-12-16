import test from 'node:test';
import assert from 'node:assert/strict';
import { pairingCode, verifyPreview, selectedScopes } from '../../src/ugc/agent-pairing.js';
import { worldPrompt } from '../../src/ugc/work-link.js';
import { t } from '../../src/ugc/i18n.js';

const slug = 'polite-coast';
const request = {ok:true,worldSlug:slug,agentName:'Bay',scopes:['world:read','scene:commit'],expiresAt:12000};
const choices = new Set(['mod.publish','play.act','life.act']);

test('manual codes and returned links use the same format, never a partial code', () => {
  assert.equal(pairingCode('  agl-test22 '), 'AGL-TEST22');
  for (const code of [undefined, 'AGL-TEST', 'AGL-TEST22X', 'AGL-100000']) assert.equal(pairingCode(code),'');
});

test('pairing is bound to the requested city, exact rights, name and time', () => {
  for (const change of [{ok:false},{worldSlug:'moon-bay'},{agentName:''},{expiresAt:1000},{expiresAt:'12000'},
    {scopes:[]},{scopes:['unsupported']},{scopes:null}]) {
    assert.equal(verifyPreview({...request,...change},slug,1000),null);
  }
  const preview = verifyPreview(request,slug,1000);
  assert.deepEqual(selectedScopes(preview, choices), request.scopes);
  assert.deepEqual(selectedScopes({...preview,scopes:['scene:commit']}, new Set()), ['scene:commit']);
});

test('optional powers are off by default, limited to the request, public worlds and prerequisites', () => {
  const full = {...verifyPreview(request,slug,1000),mode:'open',scopes:[...request.scopes,...choices]};
  assert.deepEqual(selectedScopes(full,new Set()),request.scopes);
  assert.deepEqual(selectedScopes(full,new Set(['life.act'])),[...request.scopes,'life.act']);
  assert.deepEqual(selectedScopes(full,choices),full.scopes);
  for (const mode of ['team','private']) assert.deepEqual(selectedScopes({...full,mode},choices),request.scopes);
  assert.deepEqual(selectedScopes({...full,scopes:['mod.publish']},choices),[]);
});

test('a new invitation asks the external agent for a verification link and keeps publication separate', () => {
  const text = worldPrompt({skill:'https://example.org/skill.md',slug});
  assert.match(text,/verification link and matching pairing code/);
  assert.match(text,/Keep credentials local/);
  assert.match(text,/Do not publish without my go-ahead/);
  for (const lang of ['zh-CN','en','ja']) {
    for (const key of ['invite','request','commit','train','privateTrain','waiting','unavailable','rate','holder','remaining','arrived']) {
      const label = t('pair.'+key,{name:'Snow',time:'4:15'},lang);
      assert.ok(label && !label.startsWith('pair.'));
      if (key === 'arrived' || key === 'holder') assert.match(label,/Snow/);
    }
  }
});
