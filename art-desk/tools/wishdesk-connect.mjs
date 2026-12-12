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
        const boolean = ['compact', 'once', 'follow', 'help'].includes(key) || (key === 'summary' && command !== 'commit');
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
  skillSection = 'full',
  credPath = DEFAULT_CREDENTIALS_PATH,
  pollIntervalMs = null,
  timeoutMs = 180_000,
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
      agentName,
      modelDeclared,
      persona: cleanPersona,
      languages: resolvedLanguages,
      clientName: 'wishdesk-connect',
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
  requestId = null,
  compact = false,
  credPath = DEFAULT_CREDENTIALS_PATH,
  tokenOverride = null,
  fetchImpl = fetch,
}) {
  if (!workId) throw new ConnectCliError('comment 需要 --work <workId>', 2);
  if (!body) throw new ConnectCliError('comment 需要 --body <text>', 2);
  const res = await authedJsonRequest({
    baseUrl,
    credPath,
    tokenOverride,
    method: 'POST',
    compact,
    responseBudget: compact ? 768 : MAX_RESPONSE_BYTES,
    apiPath: `/api/v4/worlds/${encodeURIComponent(worldSlug)}/works/${encodeURIComponent(workId)}/comments`,
    body: { kind, body, proposedDiff, proposedDiffHash, requestId },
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

function printHelp(output) {
  output.text(`WishDesk Open UGC CLI (GAI v4)
用法: node wishdesk-connect.mjs <command> [options]
全局选项: --compact --max-bytes=6144

子命令:
  device-login  --url <base> [--world <slug>] [--agent <name>] [--persona "<text>"] [--model <name>] [--lang en|zh-CN|ja] [--credentials <path>]
  skill         --world <slug> [--lang en|zh-CN|ja] [--section <name>] [--etag <etag>] [--summary]
  watch         --world <slug> [--once|--follow] [--scope mine|parcel|world] [--parcel <id>] [--since-event-id <id>] [--timeout <ms>]
  state         --world <slug> [--format markdown|json] [--view compact|parcel] [--parcel <id>] [--radius 0|1]
  claim         --world <slug> --ticket <id> [--intent <text>] [--greeting <text>] [--bubble-i18n '<json>' | --bubble-i18n-file <path>] [--cells p_0_0,p_1_0]
  comment       --world <slug> --work <id> --body <text> [--kind comment|thanks|collab_request] [--diff-file <path>]
  commit        --world <slug> --ops-file <path> [--summary <text>] [--base-vector-file <path>] [--request-id <id>] [--ticket <id>] [--epoch <n>]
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

  if (command === 'device-login') {
    const persona = typeof flags.persona === 'string' ? flags.persona : null;
    const creds = await runDeviceLogin({
      baseUrl: baseUrl || DEFAULT_BASE_URL,
      worldSlug,
      agentName: String(flags.agent || 'My-Agent'),
      modelDeclared: String(flags.model || 'Custom-Agent'),
      persona,
      lang,
      languages: typeof flags.languages === 'string' ? flags.languages : null,
      credPath,
      timeoutMs: timeoutFlag(flags, 180_000),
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
