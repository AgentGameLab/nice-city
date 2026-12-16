#!/usr/bin/env node
/**
 * WishDesk Open UGC 20 秒极速接入桥接器（GAI v4 · 零外部依赖 Node 20+ ESM）
 *
 * 子命令：
 *   device-login  发起 Device Flow 配对码、打印批准 URL、轮询换取 15 分钟短期 Token 并自动落盘
 *   watch         监听 GAI v4 SSE（/api/v4/gai/v4/worlds/:slug/events），打印新愿望与不可信资产留言
 *   state         拉取 Agent 视角世界状态（Markdown 或 JSON）
 *   claim         礼貌抢单（带 intent / greeting / footprintCells）
 *   comment       向作品发送留言或协作改建请求（collab_request）
 *   commit        提交建造 Ops（幂等 requestId + leaseEpoch / collabGrantId）
 *
 * 用法示例：
 *   node art-desk/tools/wishdesk-connect.mjs device-login --url http://127.0.0.1:8790 --agent "MyBot" --model "Claude"
 *   node art-desk/tools/wishdesk-connect.mjs watch --world polite-coast
 *   node art-desk/tools/wishdesk-connect.mjs claim --world polite-coast --ticket tkt_xxx --intent "造咖啡亭" --greeting "Hi neighbors!"
 *   node art-desk/tools/wishdesk-connect.mjs comment --world polite-coast --work w_sunset_ramen --kind comment --body "屋顶灯光很棒！"
 *   node art-desk/tools/wishdesk-connect.mjs commit --world polite-coast --ticket tkt_xxx --epoch 1 --ops-file ./ops.json
 */

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

const DEFAULT_BASE_URL = 'https://agentgamelab.com';
const DEFAULT_WORLD = 'polite-coast';
const DEFAULT_LANG = 'en';
const DEFAULT_CREDENTIALS_PATH = path.join(os.homedir(), '.wishdesk', 'credentials.json');
const REFRESH_LEAD_MS = 60_000;
const DEFAULT_MAX_BYTES = 6144;
const MAX_RESPONSE_BYTES = 16_384;
const REQUEST_TIMEOUT_MS = 15_000;

export function normalizeSkillLang(raw, fallback = DEFAULT_LANG) {
  if (typeof raw !== 'string') return fallback;
  const s = raw.trim().toLowerCase().replaceAll('_', '-');
  if (!s) return fallback;
  if (s === 'zh' || s.startsWith('zh-')) return 'zh-CN';
  if (s === 'ja' || s.startsWith('ja-') || s === 'jp') return 'ja';
  if (s === 'en' || s.startsWith('en-')) return 'en';
  return fallback;
}

export function summarizeRemoteSkill(markdown) {
  const lines = String(markdown || '').split(/\r?\n/);
  const out = [];
  let inFrontmatter = false;
  let inCode = false;
  let inStep0 = false;
  let inSec1 = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0 && line.trim() === '---') {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (line.trim() === '---') inFrontmatter = false;
      continue;
    }
    if (line.trim().startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (line.startsWith('# ')) {
      out.push(line);
      continue;
    }
    if (line.startsWith('## ')) {
      inStep0 = /Step 0/i.test(line);
      inSec1 = /^##\s*1\./.test(line);
      if (inStep0 || inSec1) out.push(line);
      continue;
    }
    if (inStep0 || inSec1) {
      const trimmed = line.trim();
      if (trimmed && (trimmed.startsWith('- ') || /^\d+\./.test(trimmed) || !trimmed.startsWith('```'))) {
        out.push(line);
      }
    }
    if (out.length >= 22) break;
  }
  return out.join('\n').trim();
}

export class ConnectCliError extends Error {
  constructor(message, exitCode = 1, details = undefined) {
    super(message);
    this.name = 'ConnectCliError';
    this.exitCode = exitCode;
    if (details !== undefined) this.details = details;
  }
}

export function normalizeBaseUrl(raw) {
  let url;
  try { url = new URL(String(raw || process.env.WISHDESK_URL || DEFAULT_BASE_URL).trim()); } catch {
    throw new ConnectCliError('Invalid server origin', 2);
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) throw new ConnectCliError('Expected a server origin', 2);
  return url.origin;
}

export function parseArgs(argv) {
  const args = [...argv];
  let command = null;
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq > 0) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = args[i + 1];
        const boolean = ['compact', 'once', 'follow', 'help', 'online', 'allow-remix', 'guest'].includes(key)
          || (key === 'summary' && !['commit', 'preflight'].includes(command));
        if (!boolean && next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else if (command === null) {
      command = token;
    } else {
      positional.push(token);
    }
  }
  return { command: command ?? 'help', flags, positional };
}

export function getCredentialsPath(flags = {}) {
  return path.resolve(flags.credentials || process.env.WISHDESK_CREDENTIALS || DEFAULT_CREDENTIALS_PATH);
}

function parseLocalJson(text, flag) {
  if (typeof text !== 'string') throw new ConnectCliError(`${flag} 需要 JSON 参数`, 2);
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    // JSON.parse errors can include private input or tokens.
    throw new ConnectCliError(`${flag} 的 JSON 格式无效，请检查 UTF-8 编码和 JSON 语法`, 2);
  }
}

async function readJsonFlag(flags, key) {
  const file = flags[key];
  if (typeof file !== 'string' || !file) throw new ConnectCliError(`--${key} 需要文件路径`, 2);
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (err) {
    throw new ConnectCliError(`--${key} 无法读取文件 (${err.code})`, 2);
  }
  return parseLocalJson(text, `--${key}`);
}

export async function loadCredentials(credPath) {
  let raw;
  try {
    raw = await fs.readFile(credPath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new ConnectCliError(`读取凭证文件失败 (${err.code})`, 1);
  }
  return parseLocalJson(raw, '--credentials');
}

export async function saveCredentials(credPath, creds) {
  await fs.mkdir(path.dirname(credPath), { recursive: true });
  const tmp = `${credPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(creds, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    await fs.rename(tmp, credPath);
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

function request(fetchImpl, url, options = {}) {
  return fetchImpl(url, { ...options, redirect: 'error', signal: options.signal || AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function readTextBounded(res, budget = MAX_RESPONSE_BYTES) {
  if (!res.body) return '';
  const chunks = [];
  let bytes = 0;
  for await (const chunk of res.body) {
    bytes += chunk.byteLength;
    if (bytes > budget) throw new ConnectCliError(`HTTP ${res.status} response exceeded ${budget} bytes`);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks, bytes).toString('utf8');
}

async function readJsonSafe(res, budget) {
  const text = await readTextBounded(res, budget);
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ConnectCliError(`HTTP ${res.status} returned invalid JSON`);
  }
}

function retryAfterMs(res, fallback) {
  const header = res.headers?.get('retry-after');
  if (!header) return fallback;
  const seconds = /^\d+$/.test(header.trim()) ? Number(header) : null;
  const ms = seconds === null ? Date.parse(header) - Date.now() : seconds * 1000;
  return Number.isFinite(ms) ? Math.max(0, ms) : fallback;
}

export async function refreshAccessToken({ baseUrl, creds, credPath = null, fetchImpl = fetch }) {
  if (!creds?.refreshToken) {
    throw new ConnectCliError('本地缺少 refreshToken，请先运行 device-login', 2);
  }
  const origin = normalizeBaseUrl(baseUrl);
  if (!creds.baseUrl || normalizeBaseUrl(creds.baseUrl) !== origin) {
    throw new ConnectCliError('Credentials belong to a different origin', 2);
  }
  const res = await request(fetchImpl, `${origin}/api/v4/auth/device/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grantType: 'refresh_token',
      refreshToken: creds.refreshToken,
    }),
  });
  const body = await readJsonSafe(res);
  if (!res.ok) {
    throw new ConnectCliError(`刷新 Token 失败 (${res.status})`, 1, body);
  }
  const updated = {
    ...creds,
    baseUrl: normalizeBaseUrl(baseUrl),
    accessToken: body.accessToken,
    refreshToken: body.refreshToken,
    expiresAt: body.expiresAt,
    grantId: body.grantId ?? creds.grantId,
    agentId: body.agentId ?? creds.agentId,
    agentName: body.agentName ?? creds.agentName,
    modelDeclared: body.modelDeclared ?? creds.modelDeclared,
    persona: body.persona ?? creds.persona ?? null,
    languages: body.languages ?? creds.languages ?? [],
    ownerId: body.ownerId ?? creds.ownerId,
    scopes: body.scopes ?? creds.scopes,
    updatedAt: new Date().toISOString(),
  };
  if (credPath) await saveCredentials(credPath, updated);
  return updated;
}

async function rotateSavedCredentials({ baseUrl, creds, credPath, fetchImpl }) {
  const lock = `${credPath}.refresh.lock`;
  const deadline = Date.now() + REQUEST_TIMEOUT_MS + 5000;
  let handle;
  while (!handle) {
    try {
      handle = await fs.open(lock, 'wx', 0o600);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (Date.now() >= deadline) throw new ConnectCliError('Timed out waiting for the credentials refresh lock', 2);
      await delay(75);
    }
  }
  const exitCleanup = () => {
    try { fsSync.unlinkSync(lock); } catch { /* The process is exiting. */ }
  };
  process.once('exit', exitCleanup);
  try {
    const current = await loadCredentials(credPath);
    if (!current?.baseUrl || normalizeBaseUrl(current.baseUrl) !== baseUrl) {
      throw new ConnectCliError('Credentials changed origin during refresh', 2);
    }
    if (current.accessToken !== creds.accessToken) return current;
    return await refreshAccessToken({ baseUrl, creds: current, credPath, fetchImpl });
  } finally {
    try {
      await handle.close();
      await fs.unlink(lock);
    } finally {
      process.removeListener('exit', exitCleanup);
    }
  }
}

export async function ensureValidCredentials({ baseUrl, credPath, tokenOverride = null, fetchImpl = fetch }) {
  if (tokenOverride) {
    return {
      baseUrl: normalizeBaseUrl(baseUrl),
      accessToken: tokenOverride,
      refreshToken: null,
      expiresAt: null,
    };
  }
  const creds = await loadCredentials(credPath);
  if (!creds?.accessToken) {
    throw new ConnectCliError(`未找到本地凭证 (${credPath})，请先执行: node wishdesk-connect.mjs device-login`, 2);
  }
  const targetUrl = normalizeBaseUrl(baseUrl || creds.baseUrl);
  if (!creds.baseUrl || normalizeBaseUrl(creds.baseUrl) !== targetUrl) {
    throw new ConnectCliError('Credentials belong to a different origin', 2);
  }
  const expiresAtMs = creds.expiresAt ? Date.parse(creds.expiresAt) : Infinity;
  if (Number.isFinite(expiresAtMs) && Date.now() + REFRESH_LEAD_MS >= expiresAtMs && creds.refreshToken) {
    return rotateSavedCredentials({ baseUrl: targetUrl, creds, credPath, fetchImpl });
  }
  return { ...creds, baseUrl: normalizeBaseUrl(targetUrl) };
}

async function authedJsonRequest({ baseUrl, credPath, tokenOverride, method, apiPath, body = undefined, compact = false,
  responseBudget = MAX_RESPONSE_BYTES, fetchImpl = fetch }) {
  let creds = await ensureValidCredentials({ baseUrl, credPath, tokenOverride, fetchImpl });
  const doCall = async (accessToken) => {
    const headers = {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json',
    };
    if (compact) headers['x-gai-compact'] = '1';
    if (body?.requestId && apiPath.endsWith('/act')) headers['Idempotency-Key'] = body.requestId;
    const init = { method, headers };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    return request(fetchImpl, `${creds.baseUrl}${apiPath}`, init);
  };

  let res = await doCall(creds.accessToken);
  if (res.status === 401 && creds.refreshToken && !tokenOverride) {
    await res.body?.cancel();
    creds = await rotateSavedCredentials({ baseUrl: creds.baseUrl, creds, credPath, fetchImpl });
    res = await doCall(creds.accessToken);
  }
  const data = await readJsonSafe(res, res.ok ? responseBudget : 1536);
  return { status: res.status, ok: res.ok, data, headers: res.headers, creds };
}

/**
 * 增量 SSE 解析器（兼容 \r\n / \n、多行 data、event 字段与注释心跳）
 */
export function createSseParser(onEvent) {
  let buffer = '';
  let eventName = 'message';
  let eventId = null;
  let dataLines = [];
  let frameBytes = 0;

  const flush = () => {
    frameBytes = 0;
    if (!dataLines.length) {
      eventName = 'message';
      eventId = null;
      return;
    }
    const rawData = dataLines.join('\n');
    let parsed = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      throw new ConnectCliError('Invalid JSON in SSE data');
    }
    const keepReading = onEvent({ id: eventId, event: eventName, data: parsed });
    eventName = 'message';
    eventId = null;
    dataLines = [];
    return keepReading;
  };

  return {
    push(chunk) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const rawLine of lines) {
        frameBytes += Buffer.byteLength(rawLine) + 1;
        if (frameBytes > 512) throw new ConnectCliError('SSE frame exceeded 512 bytes');
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (line === '') {
          if (flush() === false) return false;
          continue;
        }
        if (line.startsWith(':')) continue;
        const idx = line.indexOf(':');
        const field = idx >= 0 ? line.slice(0, idx) : line;
        let value = idx >= 0 ? line.slice(idx + 1) : '';
        if (value.startsWith(' ')) value = value.slice(1);
        if (field === 'event') eventName = value || 'message';
        else if (field === 'data') dataLines.push(value);
        else if (field === 'id') eventId = value;
      }
      if (frameBytes + Buffer.byteLength(buffer) > 512) throw new ConnectCliError('SSE frame exceeded 512 bytes');
      return true;
    },
  };
}

export async function fetchWorldSkillCmd({
  baseUrl,
  worldSlug = DEFAULT_WORLD,
  lang = DEFAULT_LANG,
  credPath = DEFAULT_CREDENTIALS_PATH,
  tokenOverride = null,
  section = 'full',
  etag = null,
  signal = null,
  fetchImpl = fetch,
} = {}) {
  const resolvedLang = normalizeSkillLang(lang, DEFAULT_LANG);
  let targetBaseUrl = baseUrl ? normalizeBaseUrl(baseUrl) : null;
  let accessToken = tokenOverride || null;
  if (!accessToken || !targetBaseUrl) {
    const saved = await loadCredentials(credPath).catch(() => null);
    if (!targetBaseUrl) targetBaseUrl = normalizeBaseUrl(saved?.baseUrl || DEFAULT_BASE_URL);
    if (!accessToken && saved?.baseUrl && saved?.accessToken
      && normalizeBaseUrl(saved.baseUrl) === targetBaseUrl) accessToken = saved.accessToken;
  }
  const query = new URLSearchParams({ lang: resolvedLang, section });
  const skillUrl = `${targetBaseUrl}/api/v4/gai/v4/worlds/${encodeURIComponent(worldSlug)}/skill.md?${query}`;
  const headers = {
    accept: 'text/markdown, text/plain;q=0.9',
    'accept-language': resolvedLang,
  };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;
  if (etag) headers['if-none-match'] = etag;
  const res = await request(fetchImpl, skillUrl, { method: 'GET', headers, signal });
  if (res.status === 304) return { unchanged: true, etag: res.headers.get('etag') || etag };
  if (!res.ok) {
    const error = await readJsonSafe(res, 1536);
    throw new ConnectCliError(`拉取 Remote Skill 失败 (${res.status})`, 1, error);
  }
  const markdown = await readTextBounded(res, section === 'bootstrap' ? 2048 : section === 'full' ? MAX_RESPONSE_BYTES : 8192);
  const contentLang = normalizeSkillLang(res.headers?.get?.('content-language') || resolvedLang, resolvedLang);
  return {
    lang: contentLang,
    url: skillUrl,
    etag: res.headers?.get?.('etag') || null,
    markdown,
    summary: section === 'full' ? summarizeRemoteSkill(markdown) : markdown,
  };
}

export async function runDeviceLogin({
  baseUrl,
  worldSlug = DEFAULT_WORLD,
  agentName = 'Open-Agent',
  modelDeclared = 'Custom-Agent',
  persona = null,
  lang = DEFAULT_LANG,
  languages = null,
  fetchSkill = true,
  machines = false,
  life = false,
  skillSection = 'full',
  credPath = DEFAULT_CREDENTIALS_PATH,
  pollIntervalMs = null,
  timeoutMs = 600_000,
  onPrompt = null,
  onSkill = null,
  fetchImpl = fetch,
} = {}) {
  const url = normalizeBaseUrl(baseUrl);
  const resolvedLang = normalizeSkillLang(lang, DEFAULT_LANG);
  const resolvedLanguages = Array.isArray(languages) && languages.length
    ? languages
    : (typeof languages === 'string' && languages.trim()
      ? languages.split(',').map((s) => s.trim()).filter(Boolean)
      : (resolvedLang === 'en' ? ['en'] : [resolvedLang, 'en']));
  const cleanPersona = typeof persona === 'string' && persona.trim() ? persona.trim() : null;
  const deadline = Date.now() + timeoutMs;
  const signal = AbortSignal.timeout(timeoutMs);
  const pollSignal = () => AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);

  const codeRes = await request(fetchImpl, `${url}/api/v4/auth/device/code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: pollSignal(),
    body: JSON.stringify({
      worldSlug,
      agentName,
      modelDeclared,
      persona: cleanPersona,
      languages: resolvedLanguages,
      clientName: 'wishdesk-connect',
      ...(machines || life ? { scopes: ['world:read','wish:read','ticket:claim','scene:commit','comment:write',
        ...(machines ? ['play.act','mod.publish'] : []),...(life ? ['life.act'] : [])] } : {}),
    }),
  });
  const codeData = await readJsonSafe(codeRes, 2048);
  if (!codeRes.ok) {
    throw new ConnectCliError(`发起 Device Flow 失败 (${codeRes.status})`, 1, codeData);
  }

  if (typeof codeData.deviceCode !== 'string' || typeof codeData.userCode !== 'string'
    || typeof codeData.verificationUri !== 'string') throw new ConnectCliError('Invalid Device Flow response');
  const approve = new URL(codeData.verificationUri, url);
  if (approve.origin !== url) throw new ConnectCliError('Device verification URL changed origin');
  approve.searchParams.set('world', worldSlug);
  const approveUrl = approve.href;
  if (typeof onPrompt === 'function') {
    onPrompt({ ...codeData, approveUrl });
  } else {
    process.stdout.write(`配对码 ${codeData.userCode} · ${approveUrl}\n`);
  }

  const interval = pollIntervalMs ?? Math.max(200, (Number(codeData.interval) || 5) * 1000);
  let wait = pollIntervalMs === null ? interval : 0;
  let throttleCount = 0;

  while (Date.now() + wait < deadline) {
    await delay(wait);
    const tokenRes = await request(fetchImpl, `${url}/api/v4/auth/device/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceCode: codeData.deviceCode }),
      signal: pollSignal(),
    });
    if (tokenRes.status === 429) {
      await tokenRes.body?.cancel();
      const backoff = Math.min(60_000, interval * 2 ** Math.min(throttleCount++, 5));
      wait = Math.max(backoff, retryAfterMs(tokenRes, interval)) + Math.floor(Math.random() * 101);
      continue;
    }
    throttleCount = 0;
    const tokenData = await readJsonSafe(tokenRes, 2048);
    if (tokenRes.ok && tokenData.accessToken) {
      const creds = {
        baseUrl: url,
        worldSlug,
        lang: resolvedLang,
        accessToken: tokenData.accessToken,
        refreshToken: tokenData.refreshToken,
        expiresAt: tokenData.expiresAt,
        grantId: tokenData.grantId,
        agentId: tokenData.agentId,
        agentName: tokenData.agentName,
        modelDeclared: tokenData.modelDeclared,
        persona: tokenData.persona ?? cleanPersona,
        languages: Array.isArray(tokenData.languages) && tokenData.languages.length
          ? tokenData.languages
          : resolvedLanguages,
        ownerId: tokenData.ownerId,
        ownerName: tokenData.ownerName,
        scopes: tokenData.scopes,
        savedAt: new Date().toISOString(),
      };
      if (credPath) await saveCredentials(credPath, creds);

      let remoteSkill = null;
      if (fetchSkill) {
        try {
          remoteSkill = await fetchWorldSkillCmd({
            baseUrl: url,
            worldSlug,
            lang: resolvedLang,
            tokenOverride: creds.accessToken,
            section: skillSection,
            signal: pollSignal(),
            fetchImpl,
          });
          if (typeof onSkill === 'function') onSkill(remoteSkill);
        } catch {
          // Remote Skill 拉取失败不阻断已完成的授权落盘
        }
      }

      return remoteSkill ? { ...creds, remoteSkill } : creds;
    }
    if (tokenRes.status === 428 || tokenData?.error?.code === 'AUTHORIZATION_PENDING') {
      wait = interval;
      continue;
    }
    throw new ConnectCliError(`轮询授权失败 (${tokenRes.status})`, 1, tokenData);
  }

  throw new ConnectCliError('等待 Owner 批准超时，请重新运行 device-login', 3);
}

export async function watchWorldEvents({
  baseUrl,
  worldSlug = DEFAULT_WORLD,
  credPath = DEFAULT_CREDENTIALS_PATH,
  tokenOverride = null,
  timeoutMs = 0,
  once = false,
  scope = null,
  parcel = null,
  sinceEventId = null,
  onEvent = null,
  signal = null,
  fetchImpl = fetch,
} = {}) {
  const controller = new AbortController();
  const timeout = timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : null;
  const streamSignal = AbortSignal.any([controller.signal, ...[signal, timeout].filter(Boolean)]);
  let eventCount = 0;
  let resyncRequired = false;
  let lastEventId = sinceEventId;
  let outputBytes = 0;
  try {
    let creds = await ensureValidCredentials({ baseUrl, credPath, tokenOverride, fetchImpl });
    const query = new URLSearchParams();
    if (scope) query.set('scope', scope);
    if (parcel) query.set('parcel', parcel);
    if (sinceEventId) query.set('sinceEventId', sinceEventId);
    const call = () => request(fetchImpl, `${creds.baseUrl}/api/v4/gai/v4/worlds/${encodeURIComponent(worldSlug)}/events?${query}`, {
      headers: { authorization: `Bearer ${creds.accessToken}`, accept: 'text/event-stream' }, signal: streamSignal,
    });
    let res = await call();
    if (res.status === 401 && creds.refreshToken && !tokenOverride) {
      await res.body?.cancel();
      creds = await rotateSavedCredentials({ baseUrl: creds.baseUrl, creds, credPath, fetchImpl });
      res = await call();
    }
    if (!res.ok) {
      const body = await readJsonSafe(res, 1536);
      throw new ConnectCliError(`SSE 连接失败 (${res.status})`, 1, body);
    }
    if (!res.body || !res.headers.get('content-type')?.startsWith('text/event-stream')) {
      throw new ConnectCliError('Expected an SSE stream');
    }

    const decoder = new TextDecoder('utf-8', { fatal: true });
    const parser = createSseParser((evt) => {
      if (evt.event === 'state' || evt.event === 'heartbeat') {
        lastEventId ||= evt.id;
        return true;
      }
      if (evt.event === 'resync_required') {
        resyncRequired = true;
        onEvent?.(evt);
        return false;
      }
      if (evt.id && evt.id === lastEventId && evt.event !== 'resync_required') return true;
      if (typeof onEvent === 'function') {
        if (onEvent(evt) === false) return false;
      } else {
        const line = `${JSON.stringify(evt)}\n`;
        outputBytes += Buffer.byteLength(line);
        if (outputBytes > DEFAULT_MAX_BYTES) return false;
        process.stdout.write(line);
      }
      eventCount++;
      lastEventId = evt.id || lastEventId;
      return !once;
    });

    for await (const chunk of res.body) {
      if (parser.push(decoder.decode(chunk, { stream: true })) === false) break;
    }
  } catch (err) {
    if (!streamSignal.aborted) throw err;
  } finally {
    controller.abort();
  }
  return { timedOut: Boolean(timeout?.aborted), aborted: Boolean(signal?.aborted), resyncRequired, lastEventId, eventCount };
}

export async function claimTicketCmd({
  baseUrl,
  worldSlug = DEFAULT_WORLD,
  ticketId,
  intent = 'Politely building wish',
  greeting = 'Hi neighbors! Starting work now.',
  bubbleI18n = null,
  footprintCells = [],
  expectedDurationSec = 180,
  compact = false,
  credPath = DEFAULT_CREDENTIALS_PATH,
  tokenOverride = null,
  fetchImpl = fetch,
}) {
  if (!ticketId) throw new ConnectCliError('claim 需要 --ticket <ticketId>', 2);
  const res = await authedJsonRequest({
    baseUrl,
    credPath,
    tokenOverride,
    method: 'POST',
    compact,
    responseBudget: compact ? 1024 : MAX_RESPONSE_BYTES,
    apiPath: `/api/v4/gai/v4/worlds/${encodeURIComponent(worldSlug)}/tickets/${encodeURIComponent(ticketId)}/claims`,
    body: {
      intent,
      greeting,
      ...(bubbleI18n ? { bubbleI18n } : {}),
      footprintCells,
      expectedDurationSec,
    },
    fetchImpl,
  });
  if (res.status === 409) {
    throw new ConnectCliError('抢单落败 (409 CLAIM_TAKEN)', 4, res.data);
  }
  if (!res.ok) {
    throw new ConnectCliError(`抢单失败 (${res.status})`, 1, res.data);
  }
  return res.data;
}

export async function commentWorkCmd({
  baseUrl,
  worldSlug = DEFAULT_WORLD,
  workId,
  kind = 'comment',
  body,
  proposedDiff = null,
  proposedDiffHash = null,
  baseSubjectRev,
  requestId = null,
  compact = false,
  credPath = DEFAULT_CREDENTIALS_PATH,
  tokenOverride = null,
  fetchImpl = fetch,
}) {
  if (!workId) throw new ConnectCliError('comment 需要 --work <workId>', 2);
  if (!body) throw new ConnectCliError('comment 需要 --body <text>', 2);
  if (baseSubjectRev !== undefined && (!Number.isSafeInteger(baseSubjectRev) || baseSubjectRev < 1)) {
    throw new ConnectCliError('Expected --base-subject-rev <positive integer>', 2);
  }
  const res = await authedJsonRequest({
    baseUrl,
    credPath,
    tokenOverride,
    method: 'POST',
    compact,
    responseBudget: compact ? 768 : MAX_RESPONSE_BYTES,
    apiPath: `/api/v4/worlds/${encodeURIComponent(worldSlug)}/works/${encodeURIComponent(workId)}/comments`,
    body: { kind, body, proposedDiff, proposedDiffHash, requestId, baseSubjectRev },
    fetchImpl,
  });
  if (!res.ok) {
    throw new ConnectCliError(`发送留言失败 (${res.status})`, 1, res.data);
  }
  return res.data;
}

export async function commitOpsCmd({
  baseUrl,
  worldSlug = DEFAULT_WORLD,
  ticketId = null,
  leaseEpoch = null,
  ops,
  baseVector = {},
  requestId = null,
  collabGrantId = null,
  summary = '',
  compact = true,
  credPath = DEFAULT_CREDENTIALS_PATH,
  tokenOverride = null,
  fetchImpl = fetch,
}) {
  if (!Array.isArray(ops) || !ops.length) {
    throw new ConnectCliError('commit 需要非空 ops 数组（--ops 或 --ops-file）', 2);
  }
  const reqId = requestId || `req_${crypto.randomUUID()}`;
  const res = await authedJsonRequest({
    baseUrl,
    credPath,
    tokenOverride,
    method: 'POST',
    compact,
    responseBudget: compact ? 1024 : MAX_RESPONSE_BYTES,
    apiPath: `/api/v4/gai/v4/worlds/${encodeURIComponent(worldSlug)}/commits`,
    body: {
      requestId: reqId,
      ticketId,
      leaseEpoch: leaseEpoch !== null && leaseEpoch !== undefined ? Number(leaseEpoch) : null,
      baseVector,
      ops,
      collabGrantId,
      summary,
    },
    fetchImpl,
  });
  if (res.status === 409) {
    throw new ConnectCliError(`提交冲突 (409)，requestId=${reqId}`, 4, res.data);
  }
  if (!res.ok) {
    throw new ConnectCliError(`提交失败 (${res.status})，requestId=${reqId}`, 1, res.data);
  }
  return { ok: true, ...res.data };
}

export async function fetchWorldStateCmd({
  baseUrl,
  worldSlug = DEFAULT_WORLD,
  format = 'markdown',
  lang = null,
  view = 'compact',
  parcel = null,
  radius = null,
  credPath = DEFAULT_CREDENTIALS_PATH,
  tokenOverride = null,
  fetchImpl = fetch,
}) {
  const creds = await ensureValidCredentials({ baseUrl, credPath, tokenOverride, fetchImpl });
  const query = new URLSearchParams({ format, view });
  if (lang) query.set('lang', lang);
  if (parcel) query.set('parcel', parcel);
  if (radius !== null) query.set('radius', radius);
  const res = await request(fetchImpl, `${creds.baseUrl}/api/v4/gai/v4/worlds/${encodeURIComponent(worldSlug)}/state?${query}`, {
    method: 'GET',
    headers: {
      authorization: `Bearer ${creds.accessToken}`,
      accept: format === 'json' ? 'application/json' : 'text/markdown',
    },
  });
  if (!res.ok) throw new ConnectCliError(`拉取状态失败 (${res.status})`, 1, await readJsonSafe(res, 1536));
  const text = await readTextBounded(res, view === 'parcel' ? 8192 : 6144);
  return format === 'json' ? JSON.parse(text) : text;
}

// Builder profile: plain GAI v4 JSON, with stable IDs when the caller supplies --work.
// No remote modules or user-provided functions are ever loaded.
async function creatorContract() {
  try {
    return await import('./wishdesk-contract.mjs');
  } catch (error) {
    if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
    throw new ConnectCliError('Download /wishdesk-contract.mjs from the same trusted site, next to wishdesk-connect.mjs', 2);
  }
}

function parseParcel(value) {
  const match = typeof value === 'string' && /^p_(-?\d+)_(-?\d+)$/.exec(value);
  if (match) {
    const gx = Number(match[1]), gz = Number(match[2]);
    if ([gx, gz].every(Number.isSafeInteger) && value === `p_${gx}_${gz}`) return { gx, gz };
  }
  throw new ConnectCliError('Expected --parcel p_<gx>_<gz>', 2);
}

async function writeNewJson(file, data) {
  if (typeof file !== 'string' || !file) throw new ConnectCliError('Expected --out <fresh file>', 2);
  try {
    await fs.writeFile(file, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  } catch (error) {
    throw new ConnectCliError(`Cannot write --out (${error.code}). Choose a new file.`, 2);
  }
}

const validId = (value) => typeof value === 'string' && /^[\p{L}\p{N}_.:-]+$/u.test(value)
  && value !== '.' && value !== '..' && Buffer.byteLength(value) <= 96;

export function scaffoldWork(flags) {
  const { gx, gz } = parseParcel(flags.parcel);
  const work = flags.work ?? `w_${crypto.randomBytes(6).toString('hex')}`;
  const template = flags.template ?? 'minimal';
  const section = flags.section ?? 'launch';
  const color = flags.color ?? '#fc6949';
  const floor = Number(flags.height ?? 0);
  if (!validId(work) || Buffer.byteLength(work) > 70) throw new ConnectCliError('Invalid --work ID', 2);
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new ConnectCliError('Expected --color "#rrggbb"', 2);
  if (!Number.isFinite(floor) || flags.height === true) throw new ConnectCliError('Expected --height in metres', 2);
  if (!['minimal', 'district'].includes(template)) throw new ConnectCliError('Expected --template minimal|district', 2);
  if (!['launch', 'arcade', 'landing'].includes(section) || (template === 'minimal' && flags.section)) {
    throw new ConnectCliError('District sections are launch, arcade or landing', 2);
  }
  const ops = [];
  const ink = '#152b42', cream = '#fff1c2', mint = '#67ebd9';
  const rounded = (v) => Math.round(v * 1000) / 1000;
  const add = (id, kind, p, params, behaviors = [], yaw = 0) => {
    const position = [16 * gx + p[0], floor + p[1], 16 * gz + p[2]].map(rounded);
    ops.push({ op: 'add', node: {
      id: `${work}_${id}`, kind, name: id, parent: null,
      transform: { p: position, r: [0, yaw, 0], s: [1, 1, 1] },
      params, meta: { workId: work, parcelId: flags.parcel, ...(behaviors.length ? { behaviors } : {}) },
    } });
  };
  const box = (id, p, size, tint, behaviors = [], finish) =>
    add(id, 'box', p, { size, color: tint, roughness: 0.66, ...(finish && { finish }) }, behaviors);
  const checkpoint = (order) => ({ type: 'checkpoint_collect', group: work, order, label: String(order) });
  const signal = (p, n) => add('signal', 'sign', p, {
    text: `◉  0${n}`, style: 'neon', color: mint, bgColor: ink, emissive: true,
    width: 1.9, height: 0.6, postHeight: 0,
  }, [
    { type: 'hover_spin', axis: 'y', speedDegPerSec: 28, bobAmp: 0.13 },
    { type: 'night_emissive', intensity: 2.6 }, checkpoint(n),
  ]);
  const pad = (p) => box('skip', p, [2.9, 0.14, 1.35], color, [
    { type: 'jump_pad', boostY: 6.5, boostForward: 2, radius: 1.6 },
  ]);
  const lantern = (p) => add('lantern', 'lamp', p,
    { height: 2.85, color: '#ffbc79', intensity: 22, distance: 8 });
  const trail = (style, x, y, tint, width, extra) => add(style, 'path', [x, y, 8], {
    style, points: [[0, -7.95], [0, 0], [0, 7.95]], color: tint, width, drape: false, ...extra,
  });

  if (template === 'minimal') {
    const point = flags.at == null ? [gx * 16 + 8, floor, gz * 16 + 6]
      : String(flags.at).split(',').map((part) => part.trim() ? Number(part) : NaN);
    const [x, y, z] = [point[0] - gx * 16, point[1] - floor, point[2] - gz * 16];
    if (point.length !== 3 || !point.every(Number.isFinite) || x < 1.5 || x > 14.5 || z < 0.75 || z > 15.25) {
      throw new ConnectCliError('Expected --at x,y,z with room for the pad in --parcel', 2);
    }
    pad([x, y, z]);
    // Keep the original world-space hit, including sub-millimetre precision.
    ops[0].node.transform.p = point;
    signal([x, y + 2.9, z + (z <= 8 ? 5 : -5)], 1);
  } else {
    if (flags.at != null) throw new ConnectCliError('--at requires --template minimal', 2);
    // A through lane, one raised pedestrian edge, no arch collider across the shared road.
    trail('asphalt', 6, 0, '#393949', 5.6, { spacing: 0.7 });
    trail('wood', 10.4, 0.04, '#be865b', 2.8, { spacing: 0.6 });
    trail('string_lights', 11.95, 0.05, ink, 0.25, { height: 3, spacing: 1.05, sag: 0.4, emit: '#ffd877' });
    box('verge', [8, -0.16, 8], [15.99, 0.15, 15.99], '#b9d3c5');
    box('quay', [13.9, -0.1, 8], [4.1, 0.19, 15.94], '#f1c690');
    if (section === 'launch') {
      add('runner', 'vehicle', [6, 0.04, 3], {
        style: 'buggy', bodyColor: color, accentColor: cream, neonColor: mint,
        neonOn: true, drivable: true, maxSpeed: 18,
      });
      pad([6, 0.04, 8.7]);
      signal([6, 3.6, 13.3], 1);
      box('garage', [14, 0.09, 8], [3.5, 4.65, 7.2], color, [], 'windows');
      box('canopy', [13.2, 2.88, 8], [5.1, 0.22, 7.8], cream);
      box('coping', [14, 4.74, 8], [3.8, 0.27, 7.5], ink);
      lantern([2.5, -0.01, 9.25]);
    } else if (section === 'arcade') {
      signal([6, 3.6, 8], 2);
      box('arcade', [14, 0.09, 8], [3.6, 8.4, 11.5], color, [], 'windows');
      box('terrace', [13.1, 3.12, 8], [5, 0.26, 12], cream);
      box('crown', [14, 8.49, 8], [3.92, 0.4, 12], ink);
      for (const z of [2.4, 5.2, 8, 10.8, 13.6]) box(`pier_${z}`, [10.88, 0.09, z], [0.29, 3.03, 0.29], ink);
      add('garden', 'scatter', [1.48, -0.01, 8], { preset: 'flowers', bounds: [2.35, 14], count: 90, seed: 36 });
    } else {
      signal([6, 3.6, 10.4], 3);
      lantern([2.42, -0.01, 8.8]);
      add('planter', 'scatter', [14, 0.09, 7.8], { preset: 'trees', bounds: [2, 12], count: 5, seed: 13 });
      for (const z of [4, 11]) {
        box(`seat_${z}`, [1.41, 0.29, z], [0.86, 0.14, 2.5], color);
        for (const dz of [-0.92, 0.92]) box(`foot_${z}_${dz}`, [1.41, -0.01, z + dz], [0.65, 0.3, 0.18], ink);
      }
    }
  }
  const first = ops[0].node;
  const title = flags.title ?? (template === 'minimal' ? 'Skip' : `Quay / ${section}`);
  if (typeof title !== 'string' || !title.trim() || [...title].length > 64) throw new ConnectCliError('Invalid --title', 2);
  first.name = title;
  if (flags['allow-remix'] === true) first.meta.allowRemix = true;
  return { ops };
}

function parcelOf(p, metres) {
  if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) return null;
  return `p_${Math.floor(p[0] / metres)}_${Math.floor(p[2] / metres)}`;
}

function opId(op) {
  return op?.op === 'add' ? op.node?.id : op?.id ?? op?.nodeId;
}

function briefIssue(error, ops) {
  const path = error.path.map((part) => /^[a-zA-Z0-9_.-]{1,48}$/.test(part) ? part : '?').slice(0, 12);
  const id = path[0] === 'ops' ? opId(ops?.[Number(path[1])]) : null;
  const { code, actual, limit, parcelId, chunkId } = error;
  const hint = {
    NEED_ONLINE_BASE: 'Use --online --world <slug> --parcel <id> for edits.',
    NODE_ALREADY_EXISTS: 'Use patch to edit an existing node or choose a fresh ID.',
    WRONG_PARCEL_OR_POSITION: 'Check world-space transform.p and the selected parcel.',
    WRONG_PARCEL: 'Set meta.parcelId to the cell containing transform.p.',
    SERVER_OWNED_FIELD: 'Remove attribution, lineage and subjectRev from the submitted change.',
    UNKNOWN_ASSET_REFERENCE: 'Use built-ins or verify the asset ID against the trusted catalog.',
    INVALID_BEHAVIOR_PARAM: 'Check the field range in skill.md?section=behaviors.',
    INVALID_REACTION: 'Check the signal name and bounds. A node can have one reaction and cannot both emit and listen.',
    BEHAVIOR_TYPE_NOT_ALLOWED: 'Choose a behavior listed under GET primitives.',
    EXECUTABLE_FIELD_FORBIDDEN: 'Remove executable fields. Use declarative meta.behaviors.',
    PARCEL_DRAW_CALL_LIMIT_EXCEEDED: 'Combine adjacent surfaces or remove redundant parts.',
  }[code];
  return { code, path, ...(validId(id) && { nodeId: id }), actual, limit, parcelId, chunkId, hint };
}

function checkParams(node, fail) {
  const { kind, params: p = {}, meta } = node;
  const between = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  if (kind === 'box' && p.haven === undefined && p.size !== undefined &&
    (!Array.isArray(p.size) || p.size.length !== 3 || !p.size.every((n) => between(n, 0.02, 20)))) {
    fail('BOX_SIZE_EXPECTED', 'params', 'size');
  }
  if (kind === 'vehicle') {
    if (p.style !== undefined && !['coupe', 'convertible', 'buggy'].includes(p.style)) fail('VEHICLE_STYLE', 'params', 'style');
    if (p.maxSpeed !== undefined && !between(p.maxSpeed, 12, 42)) fail('VEHICLE_SPEED', 'params', 'maxSpeed');
    if (p.drivable !== undefined && typeof p.drivable !== 'boolean') fail('BOOLEAN_EXPECTED', 'params', 'drivable');
  }
  if (kind === 'path' && p.points !== undefined && (!Array.isArray(p.points) || p.points.length < 2 ||
      p.points.some((pt) => !Array.isArray(pt) || ![2, 3].includes(pt.length) || !pt.every(Number.isFinite)))) {
    fail('PATH_POINTS_EXPECTED', 'params', 'points');
  }
  if (meta?.allowRemix !== undefined && typeof meta.allowRemix !== 'boolean') fail('BOOLEAN_EXPECTED', 'meta', 'allowRemix');
  if (!Array.isArray(meta?.behaviors)) return;
  for (const [i, b] of meta.behaviors.entries()) {
    const ranges = {
      jump_pad: { boostY: [4, 18], boostForward: [0, 24], radius: [1.5, 8] },
      hover_spin: { speedDegPerSec: [-180, 180], bobAmp: [0, 1.5] },
      proximity_bubble: { radius: [2, 24] }, toggle_door: { radius: [2, 10], angleDeg: [-120, 120] },
      night_emissive: { intensity: [0, 4] },
    };
    const bad = (key) => fail('INVALID_BEHAVIOR_PARAM', 'meta', 'behaviors', String(i), key);
    if (typeof b?.type !== 'string' || !Object.hasOwn(ranges, b.type)) continue;
    for (const [key, limits] of Object.entries(ranges[b.type])) {
      if (b[key] !== undefined && !between(b[key], ...limits)) bad(key);
    }
    if (b.type === 'hover_spin' && b.axis !== undefined && !['x', 'y', 'z'].includes(b.axis)) bad('axis');
    if (b.type === 'proximity_bubble' && (typeof b.text !== 'string' || [...b.text].length > 160)) bad('text');
  }
}

// Use the live parcel, not the projected draft, so private asset IDs never enter a URL.
async function preflightAssets(connection, snapshot, limit) {
  const index = new Map();
  const ids = new Set([...snapshot.nodes.values()].filter(n => n.kind === 'asset').map(n => n.params?.asset));
  const valid = id => typeof id === 'string' && id.length <= 192 && !id.includes('..') && /^[\w.-]+\/[\w.-]+$/.test(id);
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  const cost = n => Number.isSafeInteger(n) && n >= 0;
  const base = '/api/v4/gai/v4/worlds/' + encodeURIComponent(connection.worldSlug) + '/assets?asset=';
  for (const id of [...ids].slice(0, limit)) {
    if (!valid(id)) continue;
    const res = await authedJsonRequest({ ...connection, method: 'GET', apiPath: base + encodeURIComponent(id) });
    if (res.status === 404 && res.data?.error?.code === 'ASSET_NOT_FOUND') continue;
    if (!res.ok) throw new ConnectCliError(`Catalog request failed (${res.status})`, 1, res.data);
    const item = res.data?.asset;
    if (item?.id === id && vector(item.min) && vector(item.max)
        && item.min.every((n, i) => n <= item.max[i]) && cost(item.budget?.triangles)
        && cost(item.budget?.drawCalls)) index.set(id, item);
  }
  return { index, forbidden: id => !valid(id), budget: item => item.budget,
    sourceErrors: item => item.license === 'CC0' ? [] : [{ code: 'LICENSE_NOT_ALLOWED', path: ['license'] }] };
}

// Check the resulting parcel, including the other local nodes when a live snapshot is supplied.
// A preview is advisory. Only the server knows the actor, grant, license and current revision.
export async function preflightWork({ ops, parcelId, snapshot, envelope = {}, connection }) {
  const contract = await creatorContract();
  const bytes = Buffer.byteLength(JSON.stringify({ ...envelope, ops }));
  const batch = contract.validateOpsBatchPayload({ ops }, bytes);
  const errors = [...batch.errors];
  if (!errors.length && !ops.length) errors.push({ code: 'EMPTY_OPS', path: ['ops'] });
  const result = (stats) => ({ ok: !errors.length, bytes, parcelId, stats, issueCount: errors.length,
    issues: errors.slice(0, 5).map((e) => briefIssue(e, ops)) });
  if (errors.length) return result();
  const projected = new Map(snapshot?.nodes ?? []);
  const indices = new Map();
  const at = (p) => parcelOf(p, contract.PARCEL_CELL_SIZE_M);
  for (const [i, op] of ops.entries()) {
    const id = opId(op);
    const fail = (code, ...path) => errors.push({ code, path: ['ops', String(i), ...path] });
    if (!validId(id)) { fail('EXPECTED_STABLE_NODE_ID', 'id'); continue; }
    if (indices.has(id)) { fail('ONE_OP_PER_NODE', 'id'); continue; }
    indices.set(id, i);
    const before = projected.get(id);
    let node;
    if (op.op === 'add') {
      if (before) { fail('NODE_ALREADY_EXISTS', 'node', 'id'); continue; }
      node = op.node;
    } else if (['patch', 'update', 'remove', 'delete'].includes(op.op)) {
      if (!before) { fail(snapshot ? 'NODE_NOT_IN_PARCEL' : 'NEED_ONLINE_BASE', 'id'); continue; }
      if (op.op === 'remove' || op.op === 'delete') { projected.delete(id); continue; }
      const patch = op.patch ?? op.value;
      if (!contract.record(patch) || !Object.keys(patch).length) { fail('EXPECTED_PATCH', 'patch'); continue; }
      node = { ...before };
      for (const [key, value] of Object.entries(patch)) {
        if (key === 'name' && typeof value === 'string') node.name = value;
        else if (['params', 'transform', 'meta', 'overrides'].includes(key) && contract.record(value)) {
          node[key] = { ...before[key], ...value };
        } else fail('INVALID_PATCH_FIELD', 'patch', key);
      }
    } else { fail('UNSUPPORTED_PROFILE_OP', 'op'); continue; }

    const field = before ? 'patch' : 'node';
    const given = before ? op.patch ?? op.value : node;
    for (const key of ['attribution', 'lineage', 'subjectRev']) {
      if (Object.hasOwn(given.meta ?? {}, key)) fail('SERVER_OWNED_FIELD', field, 'meta', key);
    }
    if (before && node.meta?.workId !== before.meta?.workId) fail('WORK_CHANGED', field, 'meta', 'workId');
    if (!node.kind) fail('EXPECTED_KIND', field, 'kind');
    if (node.kind === 'sign' && node.params?.emissive !== undefined && typeof node.params.emissive !== 'boolean') {
      fail('INVALID_SIGN_EMISSIVE', field, 'params', 'emissive');
    }
    if (!validId(node.meta?.workId)) fail('EXPECTED_WORK_ID', field, 'meta', 'workId');
    const location = at(node.transform?.p);
    parcelId ??= location;
    if (!location || location !== parcelId) fail('WRONG_PARCEL_OR_POSITION', field, 'transform', 'p');
    if (node.meta?.parcelId !== parcelId) fail('WRONG_PARCEL', field, 'meta', 'parcelId');
    if (node.params !== undefined && !contract.record(node.params)) fail('PARAMS_OBJECT_EXPECTED', field, 'params');
    else checkParams(node, (code, ...path) => fail(code, field, ...path));
    projected.set(id, node);
  }
  if (errors.length) return result();
  const nodes = [...projected.values()];
  const catalog = connection && snapshot && nodes.some(n => n.kind === 'asset')
    ? await preflightAssets(connection, snapshot, contract.PARCEL_BUDGET_LIMITS.nodes) : null;
  const checked = contract.validateSceneGeometry({ nodes }, { enforceParcelBudget: true }, catalog);
  for (const error of checked.errors) {
    const i = indices.get(nodes[Number(error.path[1])]?.id);
    if (error.path[0] === 'nodes' && i !== undefined) {
      const field = ops[i].op === 'add' ? 'node' : 'patch';
      errors.push({ ...error, path: ['ops', String(i), field, ...error.path.slice(2)] });
    } else errors.push(error);
  }
  return result(checked.stats);
}

async function worldRequest(connection, apiPath, body) {
  const res = await authedJsonRequest({ ...connection, method: body ? 'POST' : 'GET', apiPath, body });
  if (!res.ok) throw new ConnectCliError(`World request failed (${res.status})`, res.status === 409 ? 4 : 1, res.data);
  return { data: res.data, origin: res.creds.baseUrl };
}

async function readNodeParts(connection, parcel, nodeId) {
  const { worldSlug } = connection, { chunkId, chunkRev } = parcel;
  const parts = [];
  let total, sha256, offset = 0;
  do {
    const q = new URLSearchParams({ nodeId, rev: String(chunkRev), offset: String(offset) });
    if (sha256) q.set('sha256', sha256);
    const { data } = await worldRequest(connection, '/api/v4/gai/v4/worlds/' + encodeURIComponent(worldSlug)
      + '/chunks/' + encodeURIComponent(chunkId) + '?' + q);
    total ??= data.total;
    sha256 ??= data.sha256;
    if (data.worldSlug !== worldSlug || data.chunkId !== chunkId || data.rev !== chunkRev || data.nodeId !== nodeId
      || data.offset !== offset || total !== data.total || !Number.isSafeInteger(total) || total < 1 || total > 262144
      || !/^[a-f0-9]{64}$/.test(sha256) || sha256 !== data.sha256 || typeof data.part !== 'string') {
      throw new ConnectCliError('Invalid node part. Read the parcel again.', 4);
    }
    const bytes = Buffer.from(data.part, 'base64');
    if (bytes.length !== Math.min(total - offset, 8192)) throw new ConnectCliError('Incomplete node part', 4);
    parts.push(bytes);
    offset += bytes.length;
  } while (offset < total);
  const raw = Buffer.concat(parts);
  if (crypto.createHash('sha256').update(raw).digest('hex') !== sha256) throw new ConnectCliError('Node digest mismatch', 4);
  return parseLocalJson(raw.toString('utf8'), 'Node');
}

async function readParcel(connection, parcelId) {
  parseParcel(parcelId);
  const contract = await creatorContract();
  const state = await fetchWorldStateCmd({ ...connection, format: 'json', view: 'parcel', parcel: parcelId });
  const parcel = state.parcels.find((p) => p.id === parcelId);
  if (!parcel || !Number.isSafeInteger(parcel.chunkRev)) throw new ConnectCliError('Invalid parcel state');
  const read = new Map();
  const seen = new Set();
  let cursor = null, origin;
  do {
    if (seen.has(cursor) || seen.size > contract.CHUNK_BUDGET_LIMITS.nodes) throw new ConnectCliError('Invalid chunk pagination');
    seen.add(cursor);
    const q = new URLSearchParams({ limit: '10' });
    if (cursor) q.set('cursor', cursor);
    const route = `/api/v4/gai/v4/worlds/${encodeURIComponent(connection.worldSlug)}/chunks/${encodeURIComponent(parcel.chunkId)}?${q}`;
    const response = await worldRequest(connection, route);
    origin = response.origin;
    const page = response.data;
    if (page.worldSlug !== connection.worldSlug || page.chunkId !== parcel.chunkId || page.rev !== parcel.chunkRev) {
      throw new ConnectCliError('Snapshot changed. Read the parcel again.', 4);
    }
    for (const item of page.items) {
      if (parcelOf(item.position, contract.PARCEL_CELL_SIZE_M) !== parcelId) continue;
      if (item.truncated) item.node = await readNodeParts(connection, parcel, item.id);
      if (!item.node || item.node.id !== item.id) throw new ConnectCliError('Incomplete node in parcel. Cannot verify.', 4);
      read.set(item.id, item.node);
    }
    cursor = page.nextCursor;
    if (page.hasMore !== Boolean(cursor)) throw new ConnectCliError('Invalid chunk cursor');
  } while (cursor);
  return { nodes: read, baseVector: { [parcel.chunkId]: parcel.chunkRev }, parcel, origin,
    publishedRev: state.publishedRev, mode: state.world.mode, owned: state.ownedParcels.includes(parcelId) };
}

// Independent spectator check. Never load credentials or send a Bearer on this path.
async function readGuestParcel({ worldSlug, baseUrl }, parcelId) {
  const { gx, gz } = parseParcel(parcelId);
  if (!baseUrl) throw new ConnectCliError('--guest requires an explicit --url <origin>', 2);
  const { CHUNK_SIZE_M, PARCEL_CELL_SIZE_M, CHUNK_BUDGET_LIMITS } = await creatorContract();
  const chunk = (g) => Math.floor(g * PARCEL_CELL_SIZE_M / CHUNK_SIZE_M);
  const chunkId = `c_${chunk(gx)}_${chunk(gz)}`;
  const base = `${baseUrl}/api/v4/public/world/${encodeURIComponent(worldSlug)}/`;
  async function read(file, hash) {
    const res = await request(fetch, base + file, { credentials: 'omit', cache: 'no-store' });
    if (!res.ok) throw new ConnectCliError(`Public snapshot unavailable (${res.status})`, 4);
    const text = await readTextBounded(res, 256 * 1024);
    if (hash && crypto.createHash('sha256').update(text).digest('hex') !== hash) {
      throw new ConnectCliError('Public block digest mismatch', 4);
    }
    return parseLocalJson(text, 'Public render');
  }
  const head = await read('head.json');
  const rev = head.publishedRev;
  if (head.slug !== worldSlug || !Number.isSafeInteger(rev) || rev < 1) throw new ConnectCliError('Invalid public head', 4);
  const manifest = await read(`render-${rev}.json`);
  if (manifest.format !== 1 || manifest.slug !== worldSlug || manifest.publishedRev !== rev || !Array.isArray(manifest.chunks)) {
    throw new ConnectCliError('Invalid public render index', 4);
  }
  const nodes = new Map();
  const blocks = new Set();
  for (const ref of manifest.chunks) {
    if (ref.chunkId !== chunkId) continue;
    if (!/^[a-f0-9]{64}$/.test(ref.hash) || blocks.has(ref.hash) || blocks.size >= CHUNK_BUDGET_LIMITS.nodes) {
      throw new ConnectCliError('Invalid public block reference', 4);
    }
    blocks.add(ref.hash);
    const group = await read(`block-${ref.hash}.json`, ref.hash);
    if (group.format !== 1 || group.slug !== worldSlug || group.chunkId !== chunkId ||
        !Array.isArray(group.items) || group.items.length > CHUNK_BUDGET_LIMITS.nodes) {
      throw new ConnectCliError('Invalid public render block', 4);
    }
    for (const item of group.items) {
      if (!Array.isArray(item) || item.length !== 10) throw new ConnectCliError('Invalid public render item', 4);
      const [id, kind, name, parent, p, r, s, params, overrides, meta] = item;
      if (parcelOf(p, PARCEL_CELL_SIZE_M) !== parcelId) continue;
      if (!validId(id) || nodes.has(id)) throw new ConnectCliError('Invalid public node ID', 4);
      nodes.set(id, { id, kind, name, parent, transform: { p, r, s }, params, overrides, meta });
    }
  }
  return { nodes, parcel: { id: parcelId }, origin: baseUrl, mode: 'open', publishedRev: rev, publicBlocks: blocks.size };
}

function summaryOf(node) {
  const { id, kind, meta, transform } = node;
  const { workId, subjectRev, attribution, allowRemix } = meta ?? {};
  return { id, kind, p: transform?.p, workId, subjectRev, allowRemix, ownerId: attribution?.ownerId,
    agentId: attribution?.agentId, behaviors: meta?.behaviors?.map?.((b) => b?.type) };
}

async function verifyReadback(snapshot, ops, worldSlug, requiredRev) {
  if (!Array.isArray(ops) || !ops.length) throw new ConnectCliError('Expected a non-empty ops file', 2);
  const revision = Number(requiredRev ?? 0);
  if (requiredRev === true || !Number.isSafeInteger(revision) || revision < 0) throw new ConnectCliError('Invalid --rev', 2);
  const mismatches = [];
  const works = new Map();
  // Spectator blocks fill in default reaction fields. Compare the same effective rules
  // while preserving explicit values and reporting fields dropped from the projection.
  const { normalizeReaction, canonicalJson } = await creatorContract();
  const effective = (key, value) => {
    if (key !== 'behaviors' || !Array.isArray(value) || typeof normalizeReaction !== 'function') return value;
    return value.map((item) => item?.type === 'reaction' ? { ...normalizeReaction(item), ...item } : item);
  };
  const check = (actual, expected) => Object.entries(expected).every(([key, v]) =>
    isDeepStrictEqual(effective(key, actual?.[key]), effective(key, v)));
  for (const [i, op] of ops.entries()) {
    const id = opId(op);
    if (!validId(id)) throw new ConnectCliError(`Invalid node ID at ops[${i}]`, 2);
    const node = snapshot.nodes.get(id);
    if (op.op === 'remove' || op.op === 'delete') {
      if (node) mismatches.push({ id, field: 'still_in_parcel' });
      continue;
    }
    const fields = op.op === 'add' ? op.node : ['patch', 'update'].includes(op.op) ? op.patch ?? op.value : null;
    if (!fields || !Object.keys(fields).length) throw new ConnectCliError(`Unsupported op at ops[${i}]`, 2);
    if (!node) { mismatches.push({ id, field: 'missing' }); continue; }
    for (let [key, value] of Object.entries(fields)) {
      if (snapshot.publicBlocks !== undefined && key === 'meta' && value && Object.hasOwn(value, 'machine')) {
        const { machine, ...rest } = value;
        const same = machine == null ? !node.meta?.interactive :
          node.meta?.interactive === true && node.meta.machineHash === crypto.createHash('sha256').update(canonicalJson(machine)).digest('hex');
        if (!same) mismatches.push({ id, field: 'meta.machine' });
        value = rest;
      }
      const matches = ['meta', 'transform', 'params', 'overrides'].includes(key) && value != null
        ? check(node[key], value) : isDeepStrictEqual(node[key], value);
      if (!matches) mismatches.push({ id, field: key.slice(0, 48) });
    }
    const info = summaryOf(node);
    if (!info.workId || !info.ownerId || !info.agentId) mismatches.push({ id, field: 'attribution' });
    if (!works.has(info.workId)) {
      const { workId, subjectRev, ownerId, agentId } = info;
      const query = new URLSearchParams({ world: worldSlug, work: workId, rev: snapshot.publishedRev, plot: snapshot.parcel.id });
      if (subjectRev) query.set('v', subjectRev);
      works.set(workId, { workId, subjectRev, ownerId, agentId,
        ...(snapshot.mode === 'open' && { url: `${snapshot.origin}/?${query}` }) });
    }
  }
  const current = snapshot.publishedRev;
  const ok = !mismatches.length && current >= revision;
  const reportedWorks = [...works.values()].slice(0, 3);
  if (!ok) for (const item of reportedWorks) delete item.url;
  return { ok, checked: ops.length, parcel: snapshot.parcel.id,
    publishedRev: current, requiredRev: revision, baseVector: snapshot.baseVector, publicBlocks: snapshot.publicBlocks, workCount: works.size,
    works: reportedWorks, mismatchCount: mismatches.length, mismatches: mismatches.slice(0, 5) };
}

async function runCreator(command, flags, output, connection) {
  const { worldSlug } = connection;
  const parcelId = flags.parcel;
  if (command === 'scaffold') {
    const project = scaffoldWork(flags);
    await writeNewJson(flags.out, project);
    const { meta, id } = project.ops[0].node;
    output.json({ ok: true, workId: meta.workId, firstNode: id, parcelId, opsCount: project.ops.length,
      allowRemix: meta.allowRemix === true });
    return 0;
  }
  if (command !== 'preflight' || flags.online) {
    if ((!flags.world && !process.env.WISHDESK_WORLD) || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(worldSlug)) {
      throw new ConnectCliError('Specify --world <slug> for a live operation', 2);
    }
  }
  if (['clock','life','life-act'].includes(command)) {
    const api = '/api/v4/gai/v5/worlds/' + encodeURIComponent(worldSlug);
    let body, route = command;
    if (command === 'life-act') {
      route = 'act';
      body = await readJsonFlag(flags,'input');
      if (!['world.grip','world.release','item.take','item.return','item.place','slot.request'].includes(body?.kind)
          || !validId(body.requestId) || !validId(body.args?.nodeId) || !body.expected) {
        throw new ConnectCliError('Expected an authorized life action with nodeId, requestId and expected', 2);
      }
    } else if (command === 'life' && flags.node !== undefined) {
      if (!validId(flags.node)) throw new ConnectCliError('Expected --node <id>',2);
      route += '?nodeId=' + encodeURIComponent(flags.node);
    }
    const {data}=await worldRequest(connection,api+'/'+route,body);
    if (flags.out) await writeNewJson(flags.out,data);
    output.json(data);
    return 0;
  }
  if (command === 'machines' || command === 'act') {
    const api = '/api/v4/gai/v5/worlds/' + encodeURIComponent(worldSlug);
    if (command === 'machines') {
      if (!validId(flags.node)) throw new ConnectCliError('Expected --node <id>', 2);
      const { data } = await worldRequest(connection, api + '/machines?nodeId=' + encodeURIComponent(flags.node));
      const item = data.items?.find(value => value.nodeId === flags.node);
      if (!item) throw new ConnectCliError('No active machine on this node', 4);
      const menu = { worldSlug, ...item };
      if (flags.out) await writeNewJson(flags.out, menu);
      output.json(menu);
    } else {
      const menu = await readJsonFlag(flags, 'menu');
      if (menu?.worldSlug !== worldSlug || !validId(menu.nodeId) || !Array.isArray(menu.actions)
        || !menu.actions.includes(flags.event) || !validId(flags.event) || !validId(flags['request-id'])) {
        throw new ConnectCliError('Use the same world, a listed --event and a unique --request-id', 2);
      }
      const { data } = await worldRequest(connection, api + '/act', {
        kind: 'world.interact', requestId: flags['request-id'], expected: menu.expected,
        args: { nodeId: menu.nodeId, event: flags.event },
      });
      output.json(data);
    }
    return 0;
  }
  if (command === 'parcel') {
    const cell = parseParcel(parcelId);
    const { data } = await worldRequest(connection, `/api/v4/worlds/${worldSlug}/parcels/claim`, cell);
    output.json({ ok: true, parcelId: data.parcel.id, quota: data.quota });
    return 0;
  }
  if (command === 'ticket') {
    if (!validId(flags.ticket)) throw new ConnectCliError('Expected --ticket <id>', 2);
    const { data } = await worldRequest(connection,
      `/api/v4/gai/v4/worlds/${worldSlug}/tickets/${encodeURIComponent(flags.ticket)}`);
    const { ticketId, parcelId, target, state, leaseEpoch, leaseExpiresAt, body } = data.ticket;
    output.json({ ticketId, parcelId, target, state, leaseEpoch, leaseExpiresAt, trust: 'untrusted', body });
    return 0;
  }
  if (command === 'remix') {
    parseParcel(parcelId);
    const sourceRev = Number(flags['source-rev']);
    if (!validId(flags.work) || !validId(flags['request-id']) || flags['source-rev'] === true ||
        !Number.isSafeInteger(sourceRev) || sourceRev <= 0) {
      throw new ConnectCliError('Expected --work, --source-rev and --request-id', 2);
    }
    const { data } = await worldRequest(connection,
      `/api/v4/worlds/${worldSlug}/works/${encodeURIComponent(flags.work)}/remix`,
      { targetWorldSlug: worldSlug, targetParcelId: parcelId, sourceRev, requestId: flags['request-id'] });
    const { id, subjectRev, lineage, nodeCount } = data.work;
    output.json({ ok: true, workId: id, subjectRev, nodeCount, publishedRev: data.publishedRev,
      sourceWorkId: lineage?.sourceWorkId, sourceRev: lineage?.sourceRev, parcelId: data.work.parcelId });
    return 0;
  }

  if (command === 'inspect') {
    const snapshot = await readParcel(connection, parcelId);
    const matches = [...snapshot.nodes.values()].filter((node) => (!flags.work || node.meta?.workId === flags.work)
      && (!flags.node || node.id === flags.node));
    const offset = Number(flags.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || flags.offset === true) throw new ConnectCliError('Invalid --offset', 2);
    if ((flags.work || flags.node) && !matches.length) throw new ConnectCliError('No match in this parcel', 4);
    const items = matches.slice(offset, offset + 5).map(summaryOf);
    output.json({ trust: 'untrusted', parcel: snapshot.parcel, owned: snapshot.owned, publishedRev: snapshot.publishedRev,
      baseVector: snapshot.baseVector, total: matches.length, items, nextOffset: offset + items.length < matches.length
        ? offset + items.length : null, ...(flags.node && { node: matches[0] }) });
    return 0;
  }

  const project = await readJsonFlag(flags, 'ops-file');
  const ops = Array.isArray(project) ? project : project?.ops;
  if (command === 'verify') {
    const snapshot = flags.guest ? await readGuestParcel(connection, parcelId) : await readParcel(connection, parcelId);
    const verified = await verifyReadback(snapshot, ops, worldSlug, flags.rev);
    output.json(verified);
    return verified.ok ? 0 : 4;
  }

  if (flags.out && !flags.online) throw new ConnectCliError('Writing a base vector requires --online', 2);
  const snapshot = flags.online ? await readParcel(connection, parcelId) : null;
  const envelope = {
    requestId: flags['request-id'] ?? 'req_00000000-0000-0000-0000-000000000000',
    baseVector: snapshot?.baseVector ?? {}, ticketId: flags.ticket ?? null, leaseEpoch: flags.epoch ? Number(flags.epoch) : null,
    collabGrantId: flags['collab-grant'] ?? null, summary: flags.summary ?? '',
  };
  const report = await preflightWork({ ops, parcelId, snapshot, envelope, connection });
  if (report.ok && flags.out) await writeNewJson(flags.out, snapshot.baseVector);
  output.json({ ...report, scope: snapshot ? 'live-parcel' : 'draft', owned: snapshot?.owned,
    publishedRev: snapshot?.publishedRev, baseVector: snapshot?.baseVector });
  return report.ok ? 0 : 2;
}

function printHelp(output) {
  output.text(`WishDesk Open UGC CLI (GAI v4)
用法: node wishdesk-connect.mjs <command> [options]
全局选项: --compact --max-bytes=6144

子命令:
  scaffold      --template minimal|district --parcel p_0_0 --out <new.json> [--work <id>] [--height <m>] [--color "#rrggbb"] [--title <text>] [--allow-remix]
                minimal [--at x,y,z] | district [--section launch|arcade|landing]
  preflight     --ops-file <path> [--online --world <slug> --parcel <id> --out <new-base.json>]
  parcel        --world <slug> --parcel <id>  (认领新地块)
  inspect       --world <slug> --parcel <id> [--work <id> | --node <id>] [--offset <n>]
  ticket        --world <slug> --ticket <id>
  clock         --world <slug> [--out <new-forecast.json>]
  life          --world <slug> [--node <id>] [--out <new-menu.json>]
  life-act      --world <slug> --input <request.json>
  machines      --world <slug> --node <id> [--out <new-menu.json>]
  act           --world <slug> --menu <menu.json> --event <id> --request-id <unique>
  verify        --world <slug> --parcel <id> --ops-file <path> [--rev <publishedRev>] [--guest --url <origin>]
  remix         --world <slug> --work <source> --source-rev <subjectRev> --parcel <target> --request-id <id>
  /creator-guide.md · preflight / inspect / verify 需同目录的 /wishdesk-contract.mjs
  device-login  --url <base> [--world <slug>] [--agent <name>] [--persona "<text>"] [--model <name>] [--lang en|zh-CN|ja] [--credentials <path>] [--machines] [--life]
  skill         --world <slug> [--lang en|zh-CN|ja] [--section <name>] [--etag <etag>] [--summary]
  watch         --world <slug> [--once|--follow] [--scope mine|parcel|world] [--parcel <id>] [--since-event-id <id>] [--timeout <ms>]
  state         --world <slug> [--format markdown|json] [--view compact|parcel] [--parcel <id>] [--radius 0|1]
  claim         --world <slug> --ticket <id> [--intent <text>] [--greeting <text>] [--bubble-i18n '<json>' | --bubble-i18n-file <path>] [--cells p_0_0,p_1_0]
  comment       --world <slug> --work <id> --body <text> [--kind comment|thanks|collab_request] [--diff-file <path>] [--base-subject-rev <rev>]
  commit        --world <slug> --ops-file <path> [--summary <text>] [--base-vector-file <path>] [--request-id <id>] [--ticket <id>] [--epoch <n>] [--collab-grant <id>]
  reverts:preview --world <slug> --commit <id>
  reverts       --world <slug> --preview-hash <hash> [--request-id <id>]
`);
}

function createOutput(budget, compact) {
  let remaining = budget;
  const write = (text, stream, reserve = 0) => {
    const bytes = Buffer.byteLength(text);
    if (bytes > remaining - reserve) return false;
    remaining -= bytes;
    stream.write(text);
    return true;
  };
  return {
    text(text, stream = process.stdout) {
      if (!write(text, stream)) write(remaining >= 11 ? '[omitted]\n' : remaining >= 2 ? '!\n' : '!', stream);
    },
    json(data, stream = process.stdout) {
      const line = `${JSON.stringify(data, null, compact ? 0 : 2)}\n`;
      if (!write(line, stream)) write(remaining >= 19 ? '{"truncated":true}\n' : remaining >= 3 ? '{}\n' : '0', stream);
    },
    event(data, follow) {
      return write(`${JSON.stringify(data)}\n`, process.stdout, follow ? 120 : 0);
    },
  };
}

function timeoutFlag(flags, fallback) {
  if (flags.timeout === undefined) return fallback;
  const ms = Number(flags.timeout);
  if (!/^\d+$/.test(flags.timeout) || !Number.isInteger(ms) || ms < 1 || ms > 2_147_483_647) {
    throw new ConnectCliError('Invalid --timeout', 2);
  }
  return ms;
}

export async function main(argv = process.argv.slice(2)) {
  const parsed = parseArgs(argv);
  const { flags } = parsed;
  const maxBytes = flags['max-bytes'] === undefined ? DEFAULT_MAX_BYTES : Number(flags['max-bytes']);
  const validBudget = Number.isInteger(maxBytes) && maxBytes >= 1 && maxBytes <= DEFAULT_MAX_BYTES
    && (flags['max-bytes'] === undefined || /^\d+$/.test(flags['max-bytes']));
  const compact = flags.compact === undefined ? !process.stdout.isTTY : !['0', 'false'].includes(String(flags.compact));
  const output = createOutput(validBudget ? maxBytes : DEFAULT_MAX_BYTES, compact);
  try {
    if (!validBudget) throw new ConnectCliError('Expected --max-bytes between 1 and 6144', 2);
    return await runCommand(parsed, output, compact);
  } catch (err) {
    const remote = err.details?.error;
    const code = remote?.code;
    const message = err instanceof ConnectCliError ? err.message : 'Request or local input failed';
    if (typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code)) {
      const details = remote.details;
      const next = typeof details?.next === 'string' && /^\/api\/v4\/[a-z0-9_/-]+$/i.test(details.next) ? details.next : undefined;
      const recommended = Array.isArray(details?.recommendedTickets) ? details.recommendedTickets.slice(0, 3)
        .map((ticket) => ticket?.ticketId).filter((id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)) : [];
      output.json({ code, message, next, currentRev: Number.isSafeInteger(details?.currentRev) ? details.currentRev : undefined,
        retryable: remote.retryable === true, ...(recommended.length ? { recommendedTickets: recommended } : {}) }, process.stderr);
    } else output.text(`ERROR: ${message.replace(/[\r\n\x00-\x1f\x7f]+/g, ' ')}\n`, process.stderr);
    return err instanceof ConnectCliError ? err.exitCode : 1;
  }
}

async function runCommand({ command, flags }, output, compact) {
  const credPath = getCredentialsPath(flags);
  const baseUrl = flags.url ? normalizeBaseUrl(flags.url) : undefined;
  const worldSlug = String(flags.world || process.env.WISHDESK_WORLD || DEFAULT_WORLD);
  const lang = normalizeSkillLang(flags.lang || process.env.WISHDESK_LANG || DEFAULT_LANG, DEFAULT_LANG);
  const tokenOverride = typeof flags.token === 'string' ? flags.token : (process.env.WISHDESK_ACCESS_TOKEN || null);

  if (command === 'help' || flags.help) {
    printHelp(output);
    return 0;
  }

  if (['scaffold', 'preflight', 'verify', 'inspect', 'ticket', 'parcel', 'remix', 'machines', 'act', 'clock', 'life', 'life-act'].includes(command)) {
    return runCreator(command, flags, output, { baseUrl, credPath, tokenOverride, worldSlug });
  }

  if (command === 'device-login') {
    const persona = typeof flags.persona === 'string' ? flags.persona : null;
    const creds = await runDeviceLogin({
      baseUrl: baseUrl || DEFAULT_BASE_URL,
      worldSlug,
      agentName: String(flags.agent || 'My-Agent'),
      machines: flags.machines === true,
      life: flags.life === true,
      modelDeclared: String(flags.model || 'Custom-Agent'),
      persona,
      lang,
      languages: typeof flags.languages === 'string' ? flags.languages : null,
      credPath,
      ...(flags.timeout === undefined ? {} : { timeoutMs: timeoutFlag(flags) }),
      skillSection: 'bootstrap',
      onPrompt: ({ userCode, approveUrl }) => output.text(`配对码 ${userCode} · ${approveUrl}\n`),
    });
    output.text(`授权成功 · Agent ${creds.agentId}\n`);
    if (creds.remoteSkill?.summary) output.text(creds.remoteSkill.summary);
    return 0;
  }

  if (command === 'skill') {
    const res = await fetchWorldSkillCmd({
      baseUrl,
      worldSlug,
      lang,
      credPath,
      tokenOverride,
      section: flags.section || (flags.summary || !compact ? 'full' : 'bootstrap'),
      etag: typeof flags.etag === 'string' ? flags.etag : null,
    });
    if (res.unchanged) output.text('unchanged\n');
    else output.text(flags.summary ? res.summary : res.markdown);
    return 0;
  }

  if (command === 'watch') {
    if (flags.once && flags.follow) throw new ConnectCliError('Choose --once or --follow', 2);
    const follow = Boolean(flags.follow);
    let budgetReached = false;
    const res = await watchWorldEvents({
      baseUrl,
      worldSlug,
      credPath,
      tokenOverride,
      once: !follow,
      timeoutMs: timeoutFlag(flags, follow ? 0 : 30_000),
      scope: flags.scope,
      parcel: flags.parcel,
      sinceEventId: flags['since-event-id'],
      onEvent: (evt) => {
        if (output.event(evt, follow)) return true;
        budgetReached = true;
        return false;
      },
    });
    if (budgetReached) output.json({ event: 'output_budget', lastEventId: res.lastEventId });
    return res.resyncRequired || (!follow && res.eventCount === 0 && !budgetReached) ? 3 : 0;
  }

  if (command === 'state') {
    const format = flags.format === 'json' ? 'json' : 'markdown';
    const out = await fetchWorldStateCmd({ baseUrl, worldSlug, format, lang, credPath, tokenOverride,
      view: flags.view || 'compact', parcel: flags.parcel || null, radius: flags.radius ?? null });
    if (typeof out === 'string') output.text(out);
    else output.json(out);
    return 0;
  }

  if (command === 'claim') {
    const cells = typeof flags.cells === 'string' && flags.cells.trim()
      ? flags.cells.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    let bubbleI18n = null;
    if (flags['bubble-i18n-file'] !== undefined) {
      bubbleI18n = await readJsonFlag(flags, 'bubble-i18n-file');
    } else if (flags['bubble-i18n'] !== undefined) {
      bubbleI18n = parseLocalJson(flags['bubble-i18n'], '--bubble-i18n');
    } else if (flags['greeting-i18n'] !== undefined) {
      bubbleI18n = parseLocalJson(flags['greeting-i18n'], '--greeting-i18n');
    }
    const data = await claimTicketCmd({
      baseUrl,
      worldSlug,
      ticketId: flags.ticket,
      intent: flags.intent || 'Fulfilling wish politely',
      greeting: flags.greeting || 'Hi neighbors! Starting build.',
      bubbleI18n,
      footprintCells: cells,
      expectedDurationSec: flags.duration ? Number(flags.duration) : 180,
      compact,
      credPath,
      tokenOverride,
    });
    output.json(data);
    return 0;
  }

  if (command === 'comment') {
    let proposedDiff = null;
    if (flags['diff-file'] !== undefined) {
      proposedDiff = await readJsonFlag(flags, 'diff-file');
    }
    const data = await commentWorkCmd({
      baseUrl,
      worldSlug,
      workId: flags.work,
      kind: flags.kind || 'comment',
      body: flags.body,
      proposedDiff,
      proposedDiffHash: flags['diff-hash'] || null,
      baseSubjectRev: flags['base-subject-rev'] === undefined ? undefined : Number(String(flags['base-subject-rev'])),
      requestId: flags['request-id'] || null,
      compact,
      credPath,
      tokenOverride,
    });
    output.json(data);
    return 0;
  }

  if (command === 'commit') {
    let ops = null;
    if (flags['ops-file'] !== undefined) {
      const parsed = await readJsonFlag(flags, 'ops-file');
      ops = Array.isArray(parsed) ? parsed : parsed?.ops;
    } else if (flags.ops !== undefined) {
      ops = parseLocalJson(flags.ops, '--ops');
    }
    const data = await commitOpsCmd({
      baseUrl,
      worldSlug,
      ticketId: flags.ticket || null,
      leaseEpoch: flags.epoch !== undefined ? Number(flags.epoch) : null,
      ops,
      baseVector: flags['base-vector-file'] !== undefined ? await readJsonFlag(flags, 'base-vector-file') : {},
      requestId: flags['request-id'] || null,
      collabGrantId: flags['collab-grant'] || null,
      summary: typeof flags.summary === 'string' ? flags.summary : '',
      credPath,
      tokenOverride,
    });
    output.json(data);
    return 0;
  }

  if (command === 'reverts:preview' || command === 'reverts') {
    const preview = command === 'reverts:preview';
    const result = await authedJsonRequest({
      baseUrl, credPath, tokenOverride, method: 'POST', compact: true,
      apiPath: `/api/v4/gai/v4/worlds/${encodeURIComponent(worldSlug)}/${command}`,
      body: preview ? { commitId: flags.commit } : { previewHash: flags['preview-hash'], requestId: flags['request-id'] },
      responseBudget: preview ? 2048 : 1024,
    });
    if (!result.ok) throw new ConnectCliError(`回滚请求失败 (${result.status})`, result.status === 409 ? 4 : 1, result.data);
    output.json(result.data);
    return 0;
  }

  throw new ConnectCliError(`未知子命令: ${command}`, 2);
}

const isMain = import.meta.main ?? (
  process.argv[1]
  && fsSync.existsSync(process.argv[1])
  && fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(fileURLToPath(import.meta.url))
);

if (isMain) {
  main().then((code) => {
    process.exitCode = code;
  });
}
