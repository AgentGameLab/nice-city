import test from 'node:test';
import assert from 'node:assert/strict';
import { createCityMail } from '../lib/city-mail.mjs';
import { UgcError } from '../lib/ugc-store.mjs';

const request = {
  email: '  Person+tag@EXAMPLE.org  ', binding: 'test-browser:1', purpose: 'login', ip: '192.0.2.1',
};
const address = 'person+tag@example.org';
const error = (status, code) => e => e instanceof UgcError && e.status === status && e.code === code;
const expired = error(400, 'INVALID_EMAIL_CODE');
const limited = error(429, 'EMAIL_RATE_LIMITED');

function fixture() {
  let ms = 0;
  const sent = [];
  const mail = createCityMail({ now: () => ms, sendCityMail: async message => { sent.push(message); } });
  const evidence = ({ challengeId }) => ({
    challengeId, code: sent.at(-1).text.match(/[0-9]{6}/)[0], binding: request.binding, purpose: request.purpose,
  });
  return { mail, sent, evidence, advance: delta => { ms += delta; } };
}

test('city mail · a successful proof is scoped, single-use, and contains no address or code in its response', async () => {
  const { mail, sent, evidence } = fixture();
  assert.equal(mail.enabled, true);
  const result = await mail.request(request);
  assert.deepEqual(Object.keys(result).sort(), ['challengeId', 'expiresIn']);
  assert.equal(result.expiresIn, 300);
  assert.equal(sent[0].to, address);
  const proof = evidence(result);
  assert.throws(() => mail.verify({ ...proof, binding: 'test-browser:2' }), expired);
  assert.throws(() => mail.verify({ ...proof, purpose: 'agent' }), expired);
  assert.throws(() => mail.verify({ ...proof, purpose: 'link' }), expired);
  assert.throws(() => mail.verify({ ...proof, code: [proof.code] }), expired);
  assert.equal(mail.verify(proof), address);
  assert.throws(() => mail.verify(proof), expired);
});

test('city mail · six digits, five attempts, exact expiry and single-browser resend', async () => {
  const { mail, evidence, advance } = fixture();
  const first = evidence(await mail.request(request));
  for (let i = 0; i < 5; i++) {
    const incorrect = first.code === '000000' ? '111111' : '000000';
    assert.throws(() => mail.verify({ ...first, code: incorrect }), expired);
  }
  assert.throws(() => mail.verify(first), expired);
  advance(60_000);
  const second = evidence(await mail.request(request));
  advance(60_000);
  const third = evidence(await mail.request(request));
  assert.notEqual(second.challengeId, third.challengeId);
  assert.throws(() => mail.verify(second), expired);
  advance(300_000);
  assert.throws(() => mail.verify(third), expired);
  const link = evidence(await mail.request({ ...request, purpose: 'link' }));
  assert.equal(mail.verify({ ...link, purpose: 'link' }), address);
});

test('city mail · reserve before awaiting delivery, apply address limit across browsers and purposes', async () => {
  const { mail, sent, advance } = fixture();
  const first = mail.request(request);
  await assert.rejects(mail.request({ ...request, email: address, ip: '192.0.2.2', purpose: 'agent' }), limited);
  await first;
  advance(59_999);
  await assert.rejects(mail.request(request), e => limited(e) && e.details.retryAfterMs === 1);
  advance(1);
  for (let i = 1; i < 5; i++) {
    await mail.request({ ...request, binding: 'other-browser-' + i });
    advance(60_000);
  }
  await assert.rejects(mail.request(request), limited);
  assert.equal(sent.length, 5);
  advance(55 * 60_000);
  await mail.request(request);
});

test('city mail · throttle the same IP across addresses and reject malformed inputs before sending', async () => {
  const { mail, sent, advance } = fixture();
  for (const email of [null, [], 'a..b@example.org', 'Test\r\nBcc: a@example.org', 'a@b', 'a@-foo.net',
    'a@b.net,b@c.net', 'a'.repeat(65) + '@example.org']) {
    await assert.rejects(mail.request({ ...request, email }), error(400, 'INVALID_EMAIL'));
  }
  for (const extra of [{ purpose: 'ugc' }, { binding: '' }, { binding: null }]) {
    await assert.rejects(mail.request({ ...request, ...extra }), error(400, 'INVALID_EMAIL_CHALLENGE'));
  }
  assert.equal(sent.length, 0);
  for (let i = 0; i < 30; i++) await mail.request({ ...request, email: i + '@example.org' });
  await assert.rejects(mail.request(request), limited);
  assert.equal(sent.length, 30);
  advance(3_600_000);
  await mail.request(request);
});

test('city mail · missing config and rejected delivery fail closed, with no provider detail or code in errors', async () => {
  const disabled = createCityMail({ cityMailEnv: {} });
  assert.equal(disabled.enabled, false);
  await assert.rejects(disabled.request(request), error(503, 'EMAIL_NOT_CONFIGURED'));
  assert.throws(() => disabled.verify({}), error(503, 'EMAIL_NOT_CONFIGURED'));
  const unavailable = createCityMail({
    sendCityMail: async message => { throw new Error(JSON.stringify(message)); },
  });
  await assert.rejects(unavailable.request(request), e => error(503, 'EMAIL_DELIVERY_FAILED')(e)
    && !e.message.includes(address) && !/\d{6}/.test(e.message) && !e.cause);
  await assert.rejects(unavailable.request(request), limited);
});

test('city mail · verify Resend request and require an actual receipt before accepting delivery', async () => {
  const from = 'Nice City <notify@example.org>';
  const delivery = { to: address, subject: 'Nice City', text: 'There is a new invitation.' };
  const env = { UGC_RESEND_API_KEY: 'mock-for-local-test', UGC_MAIL_FROM: from };
  const requests = [];
  const mail = createCityMail({
    cityMailEnv: env,
    cityMailFetch: async (url, options) => {
      requests.push({ url, options });
      return Response.json({ id: 'local-receipt' });
    },
  });
  await mail.send(delivery);
  const [{ url, options }] = requests;
  assert.equal(url, 'https://api.resend.com/emails');
  assert.equal(options.redirect, 'error');
  assert.equal(options.method, 'POST');
  assert.equal(options.headers.authorization, 'Bearer ' + env.UGC_RESEND_API_KEY);
  assert.deepEqual(JSON.parse(options.body), { ...delivery, from, to: [address] });
  await assert.rejects(mail.send({ ...delivery, subject: 'Nice City\nBcc: b@example.org' }), error(400, 'INVALID_EMAIL'));
  assert.equal(requests.length, 1);
  for (const response of [Response.json({}), Response.json({ id: 'ignored' }, { status: 429 })]) {
    const adverse = createCityMail({ cityMailEnv: env, cityMailFetch: async () => response });
    await assert.rejects(adverse.send(delivery), error(503, 'EMAIL_DELIVERY_FAILED'));
  }
});
