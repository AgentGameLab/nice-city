import test from 'node:test';
import assert from 'node:assert/strict';
import { eligiblePosters, validPost, localLink, receptionView, reputationView } from '../../src/ugc/social-panel.js';
import { discoveryView } from '../../src/ugc/world-shell.js';
import { msg } from '../../src/ugc/fluent.js';
import { getLang } from '../../src/ugc/i18n.js';
import { socialText } from '../../src/ugc/social-text.js';
import { soloCredit } from '../../src/ugc/social-text.js';

test('solo credit is collapsed by identity, independent owners and Agents can share a display name',()=>{
  const credit = {ownerId:'author',agentId:'author',ownerName:'Fern',agentName:'Fern'};
  assert(soloCredit(credit));
  assert(!soloCredit({...credit,agentId:'builder'}));
  assert(!soloCredit({...credit,agentName:'Builder'}));
});
import { plotXIntent } from '../../src/ugc/plot-hud.js';

test('X picker only presents currently linked publishing identities for this work', () => {
  const x = {xId:'1',handle:'harbor',expiresAt:new Date(Date.now()+60000).toISOString(),canPublish:true};
  const agent = {agentId:'ferry',x:{...x,xId:'2',handle:'boat'}};
  const settings = {canPublish:true,publicOrigin:'https://example.org',owner:{x},agents:[agent,{agentId:'other',x}]};
  const work = {agentId:'ferry'};
  assert.deepEqual(eligiblePosters(settings,work),[settings.owner,agent]);
  assert.deepEqual(eligiblePosters({...settings,canPublish:false},work),[]);
  assert.deepEqual(eligiblePosters({...settings,publicOrigin:null},work),[]);
  assert.deepEqual(eligiblePosters(settings,{}),[settings.owner]);
  x.canPublish = false;
  assert.deepEqual(eligiblePosters(settings,work),[agent]);
  agent.x.expiresAt = new Date(Date.now()-1).toISOString();
  assert.deepEqual(eligiblePosters(settings,work),[]);
  agent.x = null;
  agent.xLinked = 'boat';
  assert.deepEqual(eligiblePosters(settings,work),[]);
});

test('X confirmation counts Unicode code points and rejects direct links and mentions', () => {
  assert.ok(validPost('🏝'.repeat(110)));
  for (const text of ['  ','🏝'.repeat(111),'https://example.org','@a','＠test','www.example.org']) {
    assert.equal(validPost(text),false);
  }
  const draft = new URL(plotXIntent('world','p_1_0',{title:'New @stranger #shoutout https://example.org',agent:'@lighthouse'}));
  assert.doesNotMatch(draft.searchParams.get('text'),/@(stranger|lighthouse)|example\.org|#shoutout/);
});

test('local preview links are not distributed and sign-in controls have all three locales', () => {
  for (const host of ['localhost','127.0.0.1','[::1]','192.168.0.54','10.2.3.4','172.16.1.2']) {
    assert.equal(localLink('http://'+host+':8000/?plot=p_1_0'),true);
  }
  assert.equal(localLink('https://example.org/'),false);
  for (const key of ['emailLogin','account','confirm','inactive','unknown','separate','recentX','visit','newMilestone','all']) {
    assert.equal(new Set(['en','zh-CN','ja'].map(lang=>socialText(key,lang))).size,3);
  }
});

const work = {
  workId:'boat&plot=1',title:'<img>',agentName:'<agent>',ownerName:'<owner>',ownerId:'u1',viewerId:'u1',
  countsVisibility:'public',likes:31,players:11,touched:59,interactions:87,returners:42,
  adoptions:{principals:27,works:28},mature:{likes:22,players:5,returners:3},selfInteractions:93,
};

test('work reception keeps private counters out of public markup, including after hiding counts', () => {
  assert.equal(receptionView(undefined, null),'');
  assert.equal(receptionView({...work,countsVisibility:'owner'}, 'u2'),'');
  const guest = receptionView(work,null);
  assert.match(guest,/>31<|>28</);
  assert.doesNotMatch(guest,/>59<|>87<|>42<|>27<|93|data-gbact="counts"/);
  const minimal = receptionView({...work,players:4},'u2');
  assert.doesNotMatch(minimal,/>4</);
  const owner = receptionView({...work,countsVisibility:'owner',likes:0},'u1');
  assert.match(owner,/data-visibility="public"/);
  assert.match(owner,/>0<\/dd>/);
  assert.match(owner,/>87<\/dd>/);
  assert.doesNotMatch(receptionView({...work,viewerId:'old'},'u1'),/data-visibility=/);
  const staticWork = { ...work, players:null,touched:null,interactions:null,returners:null,selfInteractions:0,mature:null };
  assert.ok(!receptionView(staticWork,'u1').includes('<dt>'+msg(getLang(),'life-interactions')+'</dt>'));
});

test('new work stays visitable without exposing a grid of zeros, and exact owner counts remain available', () => {
  const first = { ...work,likes:0,players:null,returners:null,followers:0,adoptions:{principals:0,works:0},mature:null };
  const data = { worldSlug:'harbor',reach:0,likes:0,players:0,returners:0,adopters:0,works:[first],milestones:[] };
  const main = html => html.replace(/<details\b[^>]*>[\s\S]*?<\/details>/g, '');
  const html = reputationView(data,'Coast','Owner');
  assert.match(main(html),/data-visit-work/);
  assert.doesNotMatch(main(html),/nc-meters|nc-echo-reach/);
  // Five account dimensions plus likes, distinct adopters and adopted works.
  assert.equal((html.match(/>0<\/dd>/g) || []).length, 8);
  const partial = reputationView({ ...data, likes:1,reach:1 },'Coast','Owner');
  assert.match(main(partial),/>1<\/dd>/);
  assert.doesNotMatch(main(partial),/>0<\/dd>/);
  assert.equal(receptionView(first,null),'');
  const owner = receptionView(first,'u1');
  assert.match(owner,/>0<\/dd>/);
  assert.doesNotMatch(main(owner),/>0<\/dd>/);
  assert.match(main(owner),/data-gbact="counts"/);
});

test('account echoes preserve each dimension and the server union with no fallback score', () => {
  const data = { worldSlug:'harbor',likes:31,players:11,reach:38,adopters:27,works:[work],milestones:[
    {workId:work.workId,status:'fresh',metric:'likes',value:31,at:'2026-01-30T14:00:00Z'},
    {workId:'unknown',metric:'other',value:500,at:'2026-01-31T14:00:00Z'},
    {workId:'other-work',title:'<New work>',status:'lapsed',metric:'players',value:1,at:'2026-02-01T14:00:00Z'},
  ]};
  const html = reputationView(data,'Coast','<owner>');
  assert.match(html,/world=harbor&amp;work=boat%26plot%3D1/);
  assert.match(html,/&lt;owner&gt;.*&lt;agent&gt;/);
  assert.doesNotMatch(html,/<img>|<owner>|<agent>|500|undefined|NaN/);
  assert.match(html,/>38<\/strong>/);
  assert.match(html,/data-status="lapsed"/);
  assert.match(html,/&lt;New work&gt;/);
  assert.doesNotMatch(reputationView({...data,works:[]},'Coast','Owner'),/href/);
});

test('discovery never derives ranks, displays ratios or discloses another channel’s metrics', () => {
  const data = { worldSlug:'harbor' };
  for (const channel of ['likes','players','returns','new']) {
    data[channel] = [{...work,rank:37,rate:0.99}];
    const html = discoveryView(data, channel);
    assert.match(html,/world=harbor&amp;work=boat%26plot%3D1/);
    assert.doesNotMatch(html,/<img>|<owner>|<agent>|0\.99|99%|87<|42</);
    assert.equal(html.includes('#37'),channel !== 'new');
    assert.doesNotMatch(html,/· 31|· 11/);
  }
  assert.doesNotMatch(discoveryView({...data,returns:[work]},'returns'), /href|#1/);
  assert.doesNotMatch(discoveryView({...data,players:[{...work,players:4}]},'players'), /href/);
});
