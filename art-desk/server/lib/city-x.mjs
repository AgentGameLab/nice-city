import { createHash } from 'node:crypto';

// Social authorization is distinct from login. Only the authenticated owner's
// HTTP routes may select an identity and supply the canonical public work URL.
const TTL = 2 * 60 * 60 * 1000;
const WRITE_WINDOW = 10 * 60 * 1000;
const READ_WINDOW = 60 * 1000;
const numericId = value => typeof value === 'string' && /^\d{1,24}$/.test(value);
const boundedId = value => typeof value === 'string' && /^[\p{L}\p{N}_:.~-]+$/u.test(value) && Buffer.byteLength(value) <= 96;

function validPost(text, url) {
  if (typeof text !== 'string' || !text.trim() || text.length > 220 || !text.isWellFormed()
    || Array.from(text).length > 110 || /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text)) return false;
  // Reject embedded links and mentions, including full-width lookalikes.
  const normalized = text.normalize('NFKC').replace(/\p{Cf}/gu, '');
  if (!normalized.trim() || /@|\/\/|(?:https?|ftp|mailto):|[\p{L}\p{N}-]\.(?:[a-z]{2,}|xn--|\p{L}{2,}\/)|[a-z\d]。[a-z]{2,}|\d+(?:\.\d+){3}/iu.test(normalized)) return false;
  if (typeof url !== 'string' || url.length > 2048 || !/^https:\/\//.test(url) || /[\s\\<>"'@]/.test(url)) return false;
  if (!URL.canParse(url)) return false;
  const link = new URL(url);
  return !link.username && !link.password && !link.hash
    && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(link.hostname)
    && !/\.(?:localhost|local|internal|invalid)$/.test(link.hostname);
}

export function createCityX({
  enabled = false, fetchImpl = globalThis.fetch, xApiBase = 'https://api.x.com',
  xApiRelayKey, nowMs = Date.now, UgcError,
} = {}) {
  const api = URL.canParse(xApiBase) ? new URL(xApiBase) : null;
  const available = enabled === true && typeof fetchImpl === 'function' && api?.protocol === 'https:'
    && !api.username && !api.password && !api.search && !api.hash;
  const connections = new Map();
  const usage = new Map();
  const invalid = () => new UgcError(400, 'INVALID_X_CONNECTION', 'X 账号授权信息无效');
  const reconnect = () => new UgcError(401, 'X_RECONNECT_REQUIRED', '请重新连接 X 社交账号');
  const limited = () => new UgcError(429, 'X_RATE_LIMITED', 'X 操作过于频繁，请稍后再试');
  const failed = () => new UgcError(502, 'X_SOCIAL_UPSTREAM_FAILED', '暂时无法读取 X 提及');
  const uncertain = () => new UgcError(502, 'X_POST_UNCERTAIN', '无法确认发布结果。请先检查 X 主页，切勿自动重发');

  function identity({ userId, agentId = null }) {
    if (!boundedId(userId) || (agentId !== null && !boundedId(agentId))) throw invalid();
    return JSON.stringify([userId, agentId]);
  }

  function remove(connection) {
    if (!connection || connections.get(connection.key) !== connection) return false;
    connections.delete(connection.key);
    clearTimeout(connection.timer);
    connection.controller.abort();
    return true;
  }

  function current(target) {
    const link = connections.get(identity(target));
    if (link && link.expires <= nowMs()) {
      remove(link);
      return null;
    }
    return link;
  }

  function requireEnabled() {
    if (!available) throw new UgcError(503, 'X_SOCIAL_DISABLED', '本站尚未启用 X 社交功能');
  }

  function requireLink(target) {
    requireEnabled();
    const link = current(target);
    if (!link) throw reconnect();
    return link;
  }

  function connect({ userId, agentId, xId, handle, accessToken, expiresIn, canPublish = false }) {
    requireEnabled();
    const key = identity({ userId, agentId });
    if (!numericId(xId) || typeof handle !== 'string' || !/^@?[a-zA-Z0-9_]{1,32}$/.test(handle)
      || typeof accessToken !== 'string' || !/^[\x21-\x7e]{1,8192}$/.test(accessToken)
      || !Number.isSafeInteger(expiresIn) || expiresIn <= 0) throw invalid();
    remove(connections.get(key));
    const ttl = Math.min(TTL, expiresIn * 1000);
    const expires = nowMs() + ttl;
    const view = Object.freeze({
      xId, handle: handle.replace(/^@/, ''), expiresAt: new Date(expires).toISOString(), canPublish: canPublish === true,
    });
    const link = { key, view, accessToken, expires, controller: new AbortController() };
    link.timer = setTimeout(() => remove(link), ttl).unref();
    connections.set(key, link);
    return view;
  }

  // Usage belongs to the actual X account and survives disconnect/reconnect.
  // No credentials or post text are retained in this short-lived ledger.
  function budget(xId) {
    let entry = usage.get(xId);
    if (!entry) {
      entry = { lastRead: -Infinity, writes: new Map() };
      usage.set(xId, entry);
    }
    const cutoff = nowMs() - TTL;
    for (const [id, record] of entry.writes) if (record.at <= cutoff) entry.writes.delete(id);
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => usage.delete(xId), TTL).unref();
    return entry;
  }

  async function request(link, path, text) {
    const posting = text !== undefined;
    const headers = { authorization: 'Bearer ' + link.accessToken };
    if (xApiRelayKey && api.hostname !== 'api.x.com') headers['x-agl-origin-key'] = xApiRelayKey;
    if (posting) headers['content-type'] = 'application/json';
    const signal = AbortSignal.any([link.controller.signal, AbortSignal.timeout(8000)]);
    let response;
    try {
      response = await fetchImpl(api.href.replace(/\/+$/, '') + path, {
        method: posting ? 'POST' : 'GET', headers, redirect: 'error', cache: 'no-store', signal,
        ...(posting ? { body: JSON.stringify({ text }) } : {}),
      });
      if (!response.ok && !response.bodyUsed) await response.body?.cancel();
    } catch {
      throw posting ? uncertain() : failed();
    }
    if (!response.ok) {
      if (response.status === 401) {
        remove(link);
        throw reconnect();
      }
      if (response.status === 402) throw new UgcError(402, 'X_CREDITS_REQUIRED', 'X API 额度不足');
      if (response.status === 403) throw new UgcError(403, 'X_API_FORBIDDEN', 'X 拒绝了本次操作，请检查账号权限');
      if (response.status === 429) throw limited();
      if (!posting) throw failed();
      if (response.status < 400 || response.status === 408 || response.status >= 500) throw uncertain();
      throw new UgcError(422, 'X_POST_REJECTED', 'X 拒绝了这条帖子，请检查内容');
    }
    try {
      const body = await response.json();
      if (posting) {
        if (!numericId(body?.data?.id)) throw uncertain();
        return Object.freeze({ id: body.data.id, url: 'https://x.com/' + link.view.handle + '/status/' + body.data.id });
      }
      if (!body?.data && body?.meta?.result_count === 0 && !body.errors?.length) return { items: [] };
      if (!Array.isArray(body?.data)) throw failed();
      return { items: body.data.slice(0, 5).map(({ id, text: raw }) => {
        if (!numericId(id) || typeof raw !== 'string') throw failed();
        const text = Array.from(raw.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')).slice(0, 220).join('');
        return { id, text, url: 'https://x.com/i/status/' + id, trust: 'untrusted' };
      }) };
    } catch {
      // Do not propagate upstream payloads, headers or exception messages.
      throw posting ? uncertain() : failed();
    }
  }

  async function mentions(target) {
    const link = requireLink(target);
    const account = budget(link.view.xId);
    const now = nowMs();
    if (now - account.lastRead < READ_WINDOW) throw limited();
    account.lastRead = now;
    const result = await request(link, '/2/users/' + link.view.xId + '/mentions?max_results=5');
    if (current(target) !== link) throw reconnect();
    return result;
  }

  async function publish(target) {
    const link = requireLink(target);
    const { requestId, expectedXId, text, url } = target;
    if (expectedXId !== link.view.xId) throw new UgcError(409, 'X_ACCOUNT_CHANGED', 'X 账号已变更，请重新核对');
    if (!link.view.canPublish) throw new UgcError(403, 'X_WRITE_NOT_GRANTED', '请先授权本账号在 X 发布');
    if (!boundedId(requestId)) throw new UgcError(422, 'INVALID_REQUEST_ID', '需要有效的请求标识');
    if (!validPost(text, url)) throw new UgcError(422, 'INVALID_X_POST', '正文限 1 至 110 字，不得包含链接或 @ 提及，作品地址须为公开 HTTPS 链接');

    const account = budget(expectedXId);
    const content = text.trim() + '\n' + url;
    const hash = createHash('sha256').update(content).digest('hex');
    const previous = account.writes.get(requestId);
    if (previous) {
      if (previous.key !== link.key || previous.hash !== hash) {
        throw new UgcError(409, 'IDEMPOTENCY_CONFLICT', '同一请求标识已用于其他内容或身份');
      }
      return previous.result;
    }
    const now = nowMs();
    const recent = [...account.writes.values()].filter(record => record.at > now - WRITE_WINDOW);
    if (recent.some(record => record.hash === hash && !record.rejected)) {
      throw new UgcError(409, 'X_DUPLICATE_POST', '相同内容刚刚提交，请先在 X 查看');
    }
    if (recent.length >= 3) throw limited();

    // Reserve before dispatch so parallel confirmations share exactly one result.
    const record = { key: link.key, hash, at: now };
    account.writes.set(requestId, record);
    record.result = Promise.resolve().then(() => {
      if (current(target) !== link) throw reconnect();
      return request(link, '/2/tweets', content);
    }).catch(error => {
      record.rejected = error.code !== 'X_POST_UNCERTAIN';
      throw error;
    });
    return record.result;
  }

  return Object.freeze({
    enabled: available, connect, mentions, publish,
    status: target => current(target)?.view ?? null,
    disconnect: target => remove(current(target)),
  });
}
