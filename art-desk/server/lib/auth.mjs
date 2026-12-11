import crypto from 'node:crypto';
import fsSync from 'node:fs';

const COOKIE_NAME = 'wishdesk_session';
const SESSION_TTL_SEC = 7 * 24 * 3600;
const LOOPBACK_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export function hashSecret(plain, { algorithm = 'scrypt', salt } = {}) {
  if (typeof plain !== 'string' || !plain) throw new Error('待哈希密钥不能为空');
  if (algorithm === 'sha256') {
    const hex = crypto.createHash('sha256').update(plain, 'utf8').digest('hex');
    return `sha256:${hex}`;
  }
  const saltHex = salt ?? crypto.randomBytes(16).toString('hex');
  const keyHex = crypto.scryptSync(plain, saltHex, 32).toString('hex');
  return `scrypt:${saltHex}:${keyHex}`;
}

export function verifySecret(plain, storedHash) {
  if (typeof plain !== 'string' || typeof storedHash !== 'string' || !plain || !storedHash) return false;
  if (storedHash.startsWith('sha256:') || storedHash.startsWith('sha256$')) {
    const expectedHex = storedHash.slice(7);
    if (!/^[0-9a-f]{64}$/i.test(expectedHex)) return false;
    const actual = crypto.createHash('sha256').update(plain, 'utf8').digest();
    const expected = Buffer.from(expectedHex, 'hex');
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }
  if (storedHash.startsWith('scrypt:') || storedHash.startsWith('scrypt$')) {
    const sep = storedHash[6];
    const parts = storedHash.split(sep);
    if (parts.length !== 3) return false;
    const [, saltHex, expectedHex] = parts;
    if (!saltHex || !/^[0-9a-f]+$/i.test(expectedHex)) return false;
    const expected = Buffer.from(expectedHex, 'hex');
    const actual = crypto.scryptSync(plain, saltHex, expected.length);
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }
  return false;
}

function defaultDevConfig() {
  const devPass = process.env.WISHDESK_DEV_TEAM_KEY || process.env.WISHDESK_DEV_PASSCODE;
  const passHash = devPass ? hashSecret(devPass, { algorithm: 'sha256' }) : null;
  const makeAgent = (agentId, name) => ({
    agentId,
    name,
    tokenHash: process.env[`WISHDESK_DEV_TOKEN_${agentId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`]
      ? hashSecret(process.env[`WISHDESK_DEV_TOKEN_${agentId.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`], { algorithm: 'sha256' })
      : null,
  });
  return {
    sessionSecret: process.env.WISH_SESSION_SECRET || process.env.WISHDESK_SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    teamKeyHash: passHash,
    feishu: null,
    members: [
      {
        userId: 'ameng',
        name: 'A梦',
        color: '#f97316',
        defaultAgentId: 'xiaomeng',
        passwordHash: passHash,
        agents: [makeAgent('xiaomeng', '小梦'), makeAgent('ameng-codex', '阿梦')],
      },
      {
        userId: 'xiaotian',
        name: '小天',
        color: '#3b82f6',
        defaultAgentId: 'qianxia',
        passwordHash: passHash,
        agents: [makeAgent('qianxia', '千夏')],
      },
      {
        userId: 'fangzhou',
        name: '方舟',
        color: '#10b981',
        defaultAgentId: 'xiaomao',
        passwordHash: passHash,
        agents: [makeAgent('xiaomao', '小毛')],
      },
    ],
  };
}

export function loadAuthConfig(override = null) {
  let raw = override;
  const cfgPath = process.env.WISH_AUTH_CONFIG || process.env.WISHDESK_AUTH_CONFIG;
  const cfgJson = process.env.WISH_AUTH_JSON || process.env.WISHDESK_AUTH_JSON;
  if (!raw && cfgPath) {
    raw = JSON.parse(fsSync.readFileSync(cfgPath, 'utf8'));
  } else if (!raw && cfgJson) {
    raw = JSON.parse(cfgJson);
  }
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('生产环境必须配置 WISH_AUTH_CONFIG / WISHDESK_AUTH_CONFIG 或 WISH_AUTH_JSON');
    }
    raw = defaultDevConfig();
  }
  if (!Array.isArray(raw.members) || !raw.members.length) {
    throw new Error('鉴权配置缺少有效的 members 列表');
  }
  const sessionSecret = raw.sessionSecret || process.env.WISH_SESSION_SECRET || process.env.WISHDESK_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  const teamKeyHash = raw.teamKeyHash || process.env.WISHDESK_TEAM_KEY_HASH || process.env.WISH_TEAM_KEY_HASH || null;
  const feishuAppId = process.env.FEISHU_OAUTH_APP_ID || process.env.FEISHU_APP_ID;
  const feishuAppSecret = process.env.FEISHU_OAUTH_APP_SECRET || process.env.FEISHU_APP_SECRET;
  const feishuRedirect = process.env.FEISHU_OAUTH_REDIRECT_URI || process.env.FEISHU_REDIRECT_URI;
  const feishu = raw.feishu && raw.feishu.appId && raw.feishu.appSecret && raw.feishu.redirectUri
    ? { appId: String(raw.feishu.appId), appSecret: String(raw.feishu.appSecret), redirectUri: String(raw.feishu.redirectUri) }
    : (feishuAppId && feishuAppSecret && feishuRedirect
      ? { appId: feishuAppId, appSecret: feishuAppSecret, redirectUri: feishuRedirect }
      : null);
  return { sessionSecret, teamKeyHash, feishu, members: raw.members };
}

function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string' || !header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

function isSecureRequest(request) {
  const proto = String(request?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https' || Boolean(request?.socket?.encrypted);
}

function isLoopbackRequest(request) {
  const addr = request?.socket?.remoteAddress || '';
  return LOOPBACK_ADDRS.has(addr);
}

function sanitizeMember(member) {
  return {
    userId: member.userId,
    name: member.name,
    color: member.color || '#64748b',
    defaultAgentId: member.defaultAgentId || member.agents?.[0]?.agentId || null,
    agents: (member.agents ?? []).map((a) => ({ agentId: a.agentId, name: a.name || a.agentId })),
  };
}

export function createAuthService(options = {}) {
  const config = loadAuthConfig(options.authConfig ?? null);
  const authDisabledFlag = options.authDisabled ?? (process.env.WISH_AUTH_DISABLED === '1');
  const memberById = new Map();
  const memberByFeishuOpenId = new Map();
  const agentById = new Map();
  const agentRefMap = new Map(); // lower(agentId | name) -> agent record
  const revokedJtis = new Set();
  const oauthStates = new Map();

  for (const member of config.members) {
    if (!member?.userId || !member?.name) throw new Error('成员配置缺少 userId 或 name');
    memberById.set(member.userId, member);
    if (member.feishuOpenId) memberByFeishuOpenId.set(member.feishuOpenId, member);
    for (const agent of member.agents ?? []) {
      if (!agent?.agentId) continue;
      const record = {
        agentId: agent.agentId,
        name: agent.name || agent.agentId,
        tokenHash: agent.tokenHash || null,
        ownerUserId: member.userId,
        ownerName: member.name,
        ownerColor: member.color || '#64748b',
      };
      agentById.set(record.agentId, record);
      agentRefMap.set(record.agentId.toLowerCase(), record);
      agentRefMap.set(record.name.toLowerCase(), record);
    }
  }

  function signSession(userId) {
    const payload = {
      uid: userId,
      jti: crypto.randomBytes(12).toString('hex'),
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SEC,
    };
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', config.sessionSecret).update(body).digest('base64url');
    return `${body}.${sig}`;
  }

  function parseSessionToken(token) {
    if (typeof token !== 'string') return null;
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const body = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const expected = crypto.createHmac('sha256', config.sessionSecret).update(body).digest('base64url');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    let payload;
    try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
    if (!payload?.uid || !payload?.jti || !Number.isFinite(payload.exp)) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    if (revokedJtis.has(payload.jti)) return null;
    return payload;
  }

  function isAuthDisabled(request) {
    return Boolean(authDisabledFlag && isLoopbackRequest(request));
  }

  function defaultDevUser() {
    const first = config.members[0];
    return first ? sanitizeMember(first) : null;
  }

  function getSessionUser(request) {
    const cookies = parseCookies(request?.headers?.cookie);
    const token = cookies[COOKIE_NAME];
    const parsed = parseSessionToken(token);
    if (!parsed) return null;
    const member = memberById.get(parsed.uid);
    return member ? sanitizeMember(member) : null;
  }

  function resolveUser(request) {
    const user = getSessionUser(request);
    if (user) return { authenticated: true, authDisabled: false, user };
    if (isAuthDisabled(request)) return { authenticated: true, authDisabled: true, user: defaultDevUser() };
    return { authenticated: false, authDisabled: false, user: null };
  }

  function authenticateLogin(userId, secret) {
    const id = typeof userId === 'string' ? userId.trim() : '';
    const member = memberById.get(id);
    if (!member) return null;
    const okTeamKey = Boolean(config.teamKeyHash && verifySecret(secret, config.teamKeyHash));
    const okMemberPass = Boolean(member.passwordHash && verifySecret(secret, member.passwordHash));
    if (!okTeamKey && !okMemberPass) return null;
    return { user: sanitizeMember(member), token: signSession(member.userId) };
  }

  function revokeSession(request) {
    const cookies = parseCookies(request?.headers?.cookie);
    const parsed = parseSessionToken(cookies[COOKIE_NAME]);
    if (parsed?.jti) revokedJtis.add(parsed.jti);
  }

  function buildSessionCookie(token, request, { clear = false } = {}) {
    const parts = [
      `${COOKIE_NAME}=${clear ? '' : encodeURIComponent(token)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      clear ? 'Max-Age=0' : `Max-Age=${SESSION_TTL_SEC}`,
    ];
    if (isSecureRequest(request)) parts.push('Secure');
    return parts.join('; ');
  }

  function authenticateAgent(request) {
    const authHeader = String(request?.headers?.authorization || '');
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const token = match?.[1]?.trim() || '';
    const agentId = String(request?.headers?.['x-agent-id'] || '').trim();
    if (!token || !agentId) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', message: '缺少 Authorization: Bearer <token> 或 X-Agent-Id' };
    }
    const target = agentById.get(agentId);
    if (!target) {
      return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Agent 未注册' };
    }
    const okAgentToken = Boolean(target.tokenHash && verifySecret(token, target.tokenHash));
    const okTeamKey = Boolean(config.teamKeyHash && verifySecret(token, config.teamKeyHash));
    if (okAgentToken || okTeamKey) {
      return {
        ok: true,
        agent: {
          agentId: target.agentId,
          name: target.name,
          ownerUserId: target.ownerUserId,
          ownerName: target.ownerName,
          ownerColor: target.ownerColor,
        },
      };
    }
    // 区分越权（用了其他合法 Agent 的独立 token）与无效 token
    for (const other of agentById.values()) {
      if (other.agentId !== agentId && other.tokenHash && verifySecret(token, other.tokenHash)) {
        return { ok: false, status: 403, code: 'FORBIDDEN', message: `Token 归属 ${other.agentId}，无权冒用 ${agentId}` };
      }
    }
    return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Agent token 或团队 Key 无效' };
  }

  function publicMembers() {
    return config.members.map(sanitizeMember);
  }

  function listAgents() {
    return [...agentById.values()].map(({ agentId, name, ownerUserId, ownerName, ownerColor }) => ({
      agentId, name, ownerUserId, ownerName, ownerColor,
    }));
  }

  function getAgent(agentId) {
    const a = agentById.get(agentId);
    if (!a) return null;
    return { agentId: a.agentId, name: a.name, ownerUserId: a.ownerUserId, ownerName: a.ownerName, ownerColor: a.ownerColor };
  }

  function getMember(userId) {
    const m = memberById.get(userId);
    return m ? sanitizeMember(m) : null;
  }

  function resolveAgentReference(ref) {
    if (typeof ref !== 'string' || !ref.trim()) return null;
    const found = agentRefMap.get(ref.trim().toLowerCase());
    if (!found) return null;
    return { agentId: found.agentId, name: found.name, ownerUserId: found.ownerUserId, ownerName: found.ownerName, ownerColor: found.ownerColor };
  }

  function resolveTargetAgentFromSay(say, fallbackAgentId) {
    if (typeof say === 'string') {
      const mentions = say.matchAll(/@([\p{L}\p{N}_-]+)/gu);
      for (const m of mentions) {
        const hit = resolveAgentReference(m[1]);
        if (hit) return hit;
      }
    }
    return fallbackAgentId ? getAgent(fallbackAgentId) : null;
  }

  function createFeishuAuthorizeUrl() {
    if (!config.feishu) return null;
    const state = crypto.randomBytes(16).toString('hex');
    oauthStates.set(state, Date.now() + 300_000);
    const params = new URLSearchParams({
      app_id: config.feishu.appId,
      redirect_uri: config.feishu.redirectUri,
      state,
    });
    return `https://open.feishu.cn/open-apis/authen/v1/authorize?${params.toString()}`;
  }

  async function completeFeishuCallback(code, state) {
    if (!config.feishu) throw Object.assign(new Error('飞书 OAuth 未配置'), { status: 501 });
    const exp = oauthStates.get(state);
    oauthStates.delete(state);
    if (!exp || exp < Date.now()) throw Object.assign(new Error('OAuth state 无效或已过期'), { status: 400 });
    const appResp = await fetch('https://open.feishu.cn/open-apis/auth/v3/app_access_token/internal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ app_id: config.feishu.appId, app_secret: config.feishu.appSecret }),
    });
    const appData = await appResp.json();
    if (!appData?.app_access_token) throw Object.assign(new Error('获取飞书 app_access_token 失败'), { status: 502 });
    const userResp = await fetch('https://open.feishu.cn/open-apis/authen/v1/oidc/access_token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${appData.app_access_token}` },
      body: JSON.stringify({ grant_type: 'authorization_code', code }),
    });
    const userData = await userResp.json();
    const openId = userData?.data?.open_id;
    const member = openId ? memberByFeishuOpenId.get(openId) : null;
    if (!member) throw Object.assign(new Error('当前飞书账号未绑定许愿台成员'), { status: 403 });
    return { user: sanitizeMember(member), token: signSession(member.userId) };
  }

  function getTeamKey() {
    if (typeof options.teamKey === 'string' && options.teamKey.trim()) return options.teamKey.trim();
    const keyFile = process.env.WISHDESK_TEAM_KEY_FILE || process.env.WISH_TEAM_KEY_FILE;
    if (keyFile) {
      try {
        const content = fsSync.readFileSync(keyFile, 'utf8').trim();
        if (content) return content;
      } catch {
        // 文件不可读时继续尝试环境变量兜底
      }
    }
    const envKey = process.env.WISHDESK_TEAM_KEY || process.env.WISH_TEAM_KEY;
    if (typeof envKey === 'string' && envKey.trim()) return envKey.trim();
    return null;
  }

  return {
    COOKIE_NAME,
    authMode: config.teamKeyHash ? 'team_key' : 'password',
    feishuEnabled: Boolean(config.feishu),
    getTeamKey,
    isAuthDisabled,
    getSessionUser,
    resolveUser,
    authenticateLogin,
    revokeSession,
    buildSessionCookie,
    authenticateAgent,
    publicMembers,
    listAgents,
    getAgent,
    getMember,
    resolveAgentReference,
    resolveTargetAgentFromSay,
    createFeishuAuthorizeUrl,
    completeFeishuCallback,
  };
}
