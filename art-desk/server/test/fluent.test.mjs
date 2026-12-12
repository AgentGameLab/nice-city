import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { t } from '../../src/ugc/i18n.js';
import { msg } from '../../src/ugc/fluent.js';
import { resources } from '../../src/ugc/locales/resources.generated.js';
import { checkFluent, validateCatalogs } from '../../tools/build-fluent.mjs';

const locales = ['en', 'zh-CN', 'ja'];
const plain = value => value.replace(/[\u2068\u2069]/gu, '');

test('the inline first paint follows the shipped catalog and guestbook translations carry the actual title',async()=>{
  const html = await readFile(new URL('../../index.html',import.meta.url),'utf8');
  for(const locale of locales) {
    assert.ok(html.includes(msg(locale,'life-arrival')));
    assert.match(t('gb.toastNoteSentBody',{title:'Bay'},locale),/Bay/);
    assert.equal(t('gb.title',null,locale),msg(locale,'gb-title'));
    assert.doesNotMatch(t('gb.commentsHeading',null,locale),/\(0\)|\{count\}/);
  }
});

test('Fluent · shipped modules match every source, including terms, attributes and variables', async () => {
  await checkFluent();
  for (const locale of locales) {
    assert.ok(resources[locale]);
    assert.ok(msg(locale, 'nav-reputation', {}, 'short'));
    assert.match(msg(locale, 'nav-reputation', {}, 'aria-label'), /Nice City/);
    const at = new Date(2026, 0, 2, 12);
    const expected = new Intl.DateTimeFormat(locale, { month:'short', day:'numeric' }).format(at);
    assert.equal(msg(locale, 'milestone-entry-meta', { at }), expected);
    assert.equal(msg(locale, 'milestone-entry-meta', { at: at.getTime() }), expected);
  }
});

test('Fluent · exact numeric cases, CLDR plurals, number formatting and locale negotiation', () => {
  for (const locale of locales) {
    for (const key of ['work-likes-count', 'work-players-count', 'work-interactions-count',
      'work-sessions-count', 'work-adoptions-count']) {
      const values = [0, 1, 2].map(count => plain(msg(locale, key, { count })));
      assert.equal(new Set(values).size, 3);
      assert.ok(values[2].includes('2'));
      const large = msg(locale, key, { count: 12345 });
      assert.ok(large.includes(new Intl.NumberFormat(locale).format(12345)));
    }
  }
  const likes = (lang, count) => plain(msg(lang, 'work-likes-count', { count }));
  assert.match(likes('en-GB', 1), /1 like$/);
  assert.match(likes('en', 2), /2 likes$/);
  assert.doesNotMatch(msg('en', 'work-players-count', { count: 1 }), /1/);
  assert.equal(likes('zh-TW', 2), likes('zh-CN', 2));
  assert.equal(likes('ja_JP', 0), likes('ja', 0));
  for (const lang of ['zz', null, '', 'not a language']) assert.equal(likes(lang, 1), likes('en', 1));
});

test('Fluent · isolated text, selective variables, nested selectors and message references', () => {
  for (const locale of locales) {
    const ownerName = '<b>&</b>';
    const solo = msg(locale, 'work-credit', { authorMode: 'solo', ownerName });
    assert.ok(solo.includes('\u2068' + ownerName + '\u2069'));
    const team = msg(locale, 'work-credit', { authorMode: 'team', ownerName, agentName: 'A', coAuthorCount: 2 });
    assert.ok(team.includes(ownerName) && team.includes('A') && team.includes('2'));
    const code = '000056';
    const otp = msg(locale, 'alert-otp-body', { purpose: 'login', code, expiresMin: 2 });
    assert.ok(otp.includes(code));
    for (const kind of ['likes', 'players', 'returners', 'adopters']) {
      for (const count of [1,3,10]) assert.ok(msg(locale, 'alert-'+kind, {count}));
    }
    assert.equal(msg(locale, 'ui-honors'), msg(locale, 'life-reputation'));
  }
});

test('Fluent · unknown keys, missing inputs and type errors fail instead of emitting placeholders', () => {
  assert.throws(() => msg('en', 'absent-key'), /Missing Fluent message/);
  assert.throws(() => msg('ja', '-city-name'), /Missing Fluent message/);
  assert.throws(() => msg('ja', 'nav-account', {}, 'constructor'), /Missing Fluent message/);
  assert.throws(() => msg('en', 'work-likes-count'), /Unknown variable: \$count/);
  assert.throws(() => msg('ja', 'work-credit', { authorMode: 'duo', ownerName: 'N' }), /\$agentName/);
  assert.throws(() => msg('zh-CN', 'work-likes-count', { count: {} }), /\$count/);
  assert.throws(() => msg('en', 'alert-players'), /\$count/);
});

test('Fluent · reject parser recovery, broken references, duplicate keys and per-pattern drift', () => {
  const en = '-term = T\nkey = { $v }\n    .attr = { -term }\n';
  const check = (ja) => validateCatalogs({ en, ja });
  check(en);
  assert.throws(() => check(en + 'other = {\n'), /Syntax|E0/);
  assert.throws(() => check(en + 'key = K\n'), /Duplicate/);
  assert.throws(() => check(en.replace('    .attr', '    .new')), /missing key.attr/);
  assert.throws(() => check(en.replace('$v', '$x')), /variables for key/);
  assert.throws(() => check(en.replace('{ -term }', '{ $x }')), /variables for key.attr/);
  assert.throws(() => check(en.replace('{ -term }', '{ -gone }')), /Missing reference/);
  assert.throws(() => check(en.replace('{ -term }', '{ key.attr }')), /Cyclic reference/);
  assert.throws(() => check(en + 'other = X\n'), /unexpected other/);
});
