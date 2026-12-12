// 与美术台服务通信（接口见 ../CONTRACT.md）。页面不直连任何模型。
const SESSION_KEY = 'wishdesk:clientSessionId';

let cachedSessionId = null;
export function getClientSessionId() {
  if (cachedSessionId) return cachedSessionId;
  try {
    const existing = sessionStorage.getItem(SESSION_KEY);
    if (existing && /^cs_[a-z0-9_-]{6,48}$/i.test(existing)) {
      cachedSessionId = existing;
      return cachedSessionId;
    }
  } catch { /* 隐私模式忽略 */ }
  const rand = (typeof crypto !== 'undefined' && crypto.getRandomValues)
    ? Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  cachedSessionId = `cs_${Date.now().toString(36)}_${rand}`;
  try { sessionStorage.setItem(SESSION_KEY, cachedSessionId); } catch { /* 忽略 */ }
  return cachedSessionId;
}

let legacyEnabled = true;
export function setLegacyEnabled(enabled) {
  legacyEnabled = enabled;
}

let unauthorizedHandler = null;
export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

async function call(method, url, body, { ignoreUnauthorized = false } = {}) {
  if (!legacyEnabled) return { ok: false, status: 403, data: { error: 'Legacy collaboration is disabled' } };
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => null);
  if (!res) return { ok: false, status: 0, data: { error: '网络不可用' } };
  let data = null;
  try { data = await res.json(); } catch { /* 空响应 */ }
  if (res.status === 401 && !ignoreUnauthorized && unauthorizedHandler) {
    unauthorizedHandler(data);
  }
  return { ok: res.ok, status: res.status, data };
}

export const api = {
  // 登录与身份
  authMe: () => call('GET', '/api/auth/me', null, { ignoreUnauthorized: true }),
  authLogin: (body) => call('POST', '/api/auth/login', body, { ignoreUnauthorized: true }),
  authLogout: () => call('POST', '/api/auth/logout', null, { ignoreUnauthorized: true }),
  agentConnect: () => call('GET', '/api/auth/agent-connect'),

  // 场景与编辑
  scene: (id, lastGood = false) => call('GET', `/api/scene?id=${encodeURIComponent(id)}${lastGood ? '&lastGood=1' : ''}`),
  ops: (body) => call('POST', '/api/ops', body),
  scenes: () => call('GET', '/api/scenes'),
  newScene: (from) => call('POST', '/api/scenes', { from }),
  undo: (sceneId, force = false) => call('POST', '/api/undo', force ? { sceneId, force: true } : { sceneId }),
  redo: (sceneId) => call('POST', '/api/redo', { sceneId }),
  catalog: () => call('GET', '/api/catalog'),
  plans: () => call('GET', '/api/plans'),
  applyPlan: (body) => call('POST', '/api/plans/apply', body),
  history: (sceneId) => call('GET', `/api/history?sceneId=${encodeURIComponent(sceneId)}`),
  rollback: (sceneId, toRev) => call('POST', '/api/rollback', { sceneId, toRev }),

  // 工单与截图
  ticket: (body) => call('POST', '/api/tickets', body),
  tickets: (sceneId) => call('GET', `/api/tickets?sceneId=${encodeURIComponent(sceneId)}`),
  shotResult: (body) => call('POST', '/api/shot-result', body),
  status: () => call('GET', '/api/status'),

  // 实时协作 Presence
  presence: (body) => call('POST', '/api/presence', body),
  getPresence: (sceneId) => call('GET', `/api/presence?sceneId=${encodeURIComponent(sceneId)}`),

  // SSE 订阅（支持传参 sceneId / clientSessionId 并返回可关闭句柄）
  events(optsOrOnEvent, maybeOnState) {
    const opts = typeof optsOrOnEvent === 'function'
      ? { onEvent: optsOrOnEvent, onState: maybeOnState }
      : (optsOrOnEvent || {});
    const {
      sceneId = '',
      clientSessionId = getClientSessionId(),
      onEvent = () => {},
      onState = () => {},
      onUnauthorized = null,
    } = opts;

    const params = new URLSearchParams();
    if (sceneId) params.set('sceneId', sceneId);
    if (clientSessionId) params.set('clientSessionId', clientSessionId);
    const url = `/api/events${params.toString() ? `?${params.toString()}` : ''}`;

    let es = null;
    let closed = false;
    let retryTimer = null;
    let retryDelay = 1500;

    const open = () => {
      if (closed || !legacyEnabled) return;
      es = new EventSource(url, { withCredentials: true });
      es.onopen = () => {
        retryDelay = 1500;
        onState(true);
      };
      es.onmessage = (e) => {
        try { onEvent(JSON.parse(e.data)); } catch { /* 忽略坏消息 */ }
      };
      es.onerror = async () => {
        onState(false);
        if (es) { es.close(); es = null; }
        if (closed) return;
        // 断线时探测是否因未登录/会话过期被拒，避免 401 死循环
        try {
          const me = await api.authMe();
          if (closed) return;
          if (me.ok && me.data && !me.data.authenticated && !me.data.authDisabled) {
            closed = true;
            if (onUnauthorized) onUnauthorized(me.data);
            else if (unauthorizedHandler) unauthorizedHandler(me.data);
            return;
          }
        } catch { /* 网络离线，继续退避重连 */ }
        clearTimeout(retryTimer);
        retryTimer = setTimeout(open, retryDelay);
        retryDelay = Math.min(retryDelay * 1.5, 10000);
      };
    };

    open();
    return {
      close() {
        closed = true;
        clearTimeout(retryTimer);
        if (es) { es.close(); es = null; }
      },
    };
  },
};

export function newNodeId() {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = 'n_';
  for (let i = 0; i < 6; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s;
}
