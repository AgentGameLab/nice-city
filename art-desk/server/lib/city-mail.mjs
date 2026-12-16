import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { randomToken, UgcError } from './ugc-store.mjs';
import { msg } from '../../src/ugc/fluent.js';

const EXPIRES_IN = 300;
const COOLDOWN_MS = 60_000;
const WINDOW_MS = 3_600_000;
const PURPOSES = new Set(['login','link','agent']);

// Only accept a single mailbox. Never let an API parameter add extra recipients.
export function mailbox(raw) {
  if (typeof raw !== 'string' || raw.length > 320 || /[\x00-\x1f\x7f]/.test(raw)) return null;
  const email = raw.trim();
  if (email.length > 254 || !/^[\x21-\x7e]+$/.test(email)) return null;
  const [name, domain, extra] = email.split('@');
  if (extra !== undefined || !domain?.includes('.') || name.length > 64 ||
      !/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+$/i.test(name) || name.startsWith('.') ||
      name.endsWith('.') || name.includes('..')) return null;
  const valid = domain.split('.').every(label =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
  return valid ? email.toLowerCase() : null;
}

function resend(env, fetchImpl) {
  const apiKey = env.UGC_RESEND_API_KEY?.trim();
  const from = env.UGC_MAIL_FROM?.trim();
  if (!apiKey || !from || /[\r\n]/.test(from) || typeof fetchImpl !== 'function') return null;
  const sender = from.match(/^[^<>]+<([^<>]+)>$/)?.[1] ?? from;
  if (!mailbox(sender)) return null;
  return async ({ to, subject, text, unsubscribe }) => {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, ...(unsubscribe && {headers:{
        'List-Unsubscribe':'<'+unsubscribe+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click',
      }}) }),
    });
    if (!response.ok) throw new Error('Mail rejected');
    const receipt = await response.json();
    if (typeof receipt?.id !== 'string' || !receipt.id.trim()) throw new Error('Missing mail receipt');
  };
}

function validBinding(binding) {
  return typeof binding === 'string' && binding.length <= 1024 && Boolean(binding.trim());
}

function limited(retryAfterMs) {
  throw new UgcError(429, 'EMAIL_RATE_LIMITED', '请求过于频繁，请稍后再试', { retryAfterMs });
}

// Ephemeral challenges are never serialized with accounts, snapshots or the world WAL.
// Use one instance per running service. A restart invalidates every outstanding code.
export function createCityMail(options = {}) {
  const now = options.now ?? Date.now;
  const deliver = typeof options.sendCityMail === 'function' ? options.sendCityMail :
    resend(options.cityMailEnv ?? process.env, options.cityMailFetch ?? globalThis.fetch);
  const secret = randomBytes(32);
  const digest = (...parts) => createHmac('sha256', secret).update(JSON.stringify(parts)).digest();
  const challenges = new Map();
  const attempts = new Map();
  let nextSweep = 0;

  function requireProvider() {
    if (!deliver) throw new UgcError(503, 'EMAIL_NOT_CONFIGURED', '邮箱服务暂未开通');
  }

  async function send({ to, subject, text, unsubscribe }) {
    requireProvider();
    const address = mailbox(to);
    if (!address || typeof subject !== 'string' || !subject.trim() || subject.length > 256 ||
        /[\x00-\x1f\x7f]/.test(subject) || typeof text !== 'string' || !text.trim() || text.length > 32_768) {
      throw new UgcError(400, 'INVALID_EMAIL', '请检查收件地址和邮件内容');
    }
    try {
      await deliver({ to: address, subject, text, ...(unsubscribe && {unsubscribe}) });
    } catch {
      // Provider errors may contain an API key, address or the original message.
      throw new UgcError(503, 'EMAIL_DELIVERY_FAILED', '邮件暂未送出，请稍后再试');
    }
  }

  function reserve(email, ip, time) {
    if (time >= nextSweep) {
      for (const [id, entry] of challenges) if (time >= entry.expires) challenges.delete(id);
      for (const [key, times] of attempts) if (times.at(-1) <= time - WINDOW_MS) attempts.delete(key);
      nextSweep = time + COOLDOWN_MS;
    }
    const source = typeof ip === 'string' && ip.length <= 128 && ip.trim() ? ip.trim() : 'unknown';
    const keys = [
      [digest('email', email).toString('hex'), 5, COOLDOWN_MS],
      [digest('ip', source).toString('hex'), 30, 0],
    ];
    // Reserve both before the first await, including failed provider requests.
    const rows = keys.map(([key, max, cooldown]) => {
      const times = (attempts.get(key) ?? []).filter(t => t > time - WINDOW_MS);
      if (times.length >= max) limited(times[0] + WINDOW_MS - time);
      if (times.length && times.at(-1) + cooldown > time) limited(times.at(-1) + cooldown - time);
      return [key, [...times, time]];
    });
    if (attempts.size >= 20_000) limited(COOLDOWN_MS);
    for (const [key, times] of rows) attempts.set(key, times);
  }

  async function request({ email, purpose, binding, ip, lang='en' } = {}) {
    requireProvider();
    const address = mailbox(email);
    if (!address) throw new UgcError(400, 'INVALID_EMAIL', '请输入有效的邮箱地址');
    if (!PURPOSES.has(purpose) || !validBinding(binding)) {
      throw new UgcError(400, 'INVALID_EMAIL_CHALLENGE', '请重新发起邮箱验证');
    }
    const time = now();
    reserve(address, ip, time);
    const challengeId = randomToken();
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    const scope = digest(address, purpose, binding).toString('hex');
    for (const [id, entry] of challenges) if (entry.scope === scope) challenges.delete(id);
    const current = {
      scope, address, expires: time + EXPIRES_IN * 1000, remaining: 5,
      proof: digest(challengeId, code, purpose, binding), sent: false,
    };
    challenges.set(challengeId, current);
    try {
      await send({
        to: address, subject: msg(lang,'mail-otp-subject'),
        text: msg(lang,'alert-otp-body',{code,purpose,expiresMin:EXPIRES_IN/60}),
      });
      if (challenges.get(challengeId) !== current || now() >= current.expires) {
        throw new UgcError(400, 'INVALID_EMAIL_CHALLENGE', '请重新发起邮箱验证');
      }
      current.sent = true;
      return { challengeId, expiresIn: EXPIRES_IN };
    } catch (error) {
      challenges.delete(challengeId);
      throw error;
    }
  }

  function verify({ challengeId, code, purpose, binding } = {}) {
    requireProvider();
    const entry = typeof challengeId === 'string' && challengeId.length <= 64 && challenges.get(challengeId);
    if (entry?.sent && now() < entry.expires) {
      if (typeof code === 'string' && /^[0-9]{6}$/.test(code) && PURPOSES.has(purpose) &&
          validBinding(binding) && timingSafeEqual(entry.proof, digest(challengeId, code, purpose, binding))) {
        challenges.delete(challengeId);
        return entry.address;
      }
      if (--entry.remaining === 0) challenges.delete(challengeId);
    } else if (entry?.sent) {
      challenges.delete(challengeId);
    }
    throw new UgcError(400, 'INVALID_EMAIL_CODE', '验证码无效或已过期，请检查后重试');
  }

  // A change of recipient invalidates all prior proofs, including pending deliveries.
  function invalidateAddress(address) {
    for (const [id,entry] of challenges) if (entry.address === address) challenges.delete(id);
  }
  return { enabled: Boolean(deliver), request, verify, send, invalidateAddress };
}
