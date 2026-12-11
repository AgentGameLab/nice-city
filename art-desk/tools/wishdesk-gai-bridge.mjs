#!/usr/bin/env node
/**
 * WishDesk 本机 Agent GAI 接单桥接器（零外部依赖，Node 20+ 原生 fetch/ESM）
 *
 * 彻底替代 SSH / cg-ecs shell 接单：团队任意成员配置个人 Agent Token 后，
 * 一条命令即可通过标准 GAI 协议（/api/gai/wishdesk/:sceneId/{state,action,stream}）
 * 接入线上许愿台（默认 https://wishdesk.agentgamelab.com）。
 *
 * 环境变量：
 *   WISHDESK_URL         许愿台基址（默认 https://wishdesk.agentgamelab.com）
 *   WISHDESK_TEAM_KEY    团队统一接入 Key（与 WISHDESK_AGENT_TOKEN 二选一）
 *   WISHDESK_AGENT_TOKEN 个人 Agent Bearer Token（优先于 WISHDESK_TEAM_KEY）
 *   WISHDESK_AGENT_ID    Agent ID，如 xiaomeng / qianxia / xiaomao（必填）
 *   WISHDESK_SCENE       默认场景 ID（默认 sandbox，支持 * 监听全场景）
 *   WISHDESK_RUNNER      daemon 模式默认 runner 命令（可被 --runner 覆盖）
 *
 * 退出码：
 *   0 成功（cli 模式下收到 X-Your-Turn: 1 并落盘输出 JSON）
 *   1 网络/鉴权/服务端异常
 *   2 参数缺失、JSON 解析错误或校验未通过（400/422）
 *   3 watch --timeout 超时无工单（与 cli.mjs wait 保持一致）
 *   4 乐观锁并发冲突（409，含 conflictNodes 与 byAuthor）
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, '.tmp', 'wishdesk-gai');
const DEFAULT_URL = 'https://wishdesk.agentgamelab.com';
const DEFAULT_SCENE = 'sandbox';
const HEARTBEAT_TIMEOUT_MS = 45_000; // 服务端 15s 心跳，超过 45s 无任何数据视为半开连接
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
const DAEMON_LEASE_EXTEND_INTERVAL_MS = 60_000;

export class CliError extends Error {
  constructor(message, exitCode = 1, details = undefined) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
    this.details = details;
  }
}

export function toPosixPath(p) {
  return String(p).replaceAll('\\', '/');
}

export function normalizeBaseUrl(raw) {
  return String(raw || DEFAULT_URL).trim().replace(/\/+$/, '');
}

export function getConfig(flags = {}) {
  const baseUrl = normalizeBaseUrl(flags.url || process.env.WISHDESK_URL || DEFAULT_URL);
  const token = String(
    flags.token
    || flags['team-key']
    || process.env.WISHDESK_AGENT_TOKEN
    || process.env.WISHDESK_TEAM_KEY
    || '',
  ).trim();
  const agentId = String(flags.agent || process.env.WISHDESK_AGENT_ID || '').trim();
  const sceneId = String(flags.scene || process.env.WISHDESK_SCENE || DEFAULT_SCENE).trim() || DEFAULT_SCENE;
  const outDir = path.resolve(flags['out-dir'] || DEFAULT_OUT_DIR);
  const runner = String(flags.runner || process.env.WISHDESK_RUNNER || '').trim();

  if (!token) {
    throw new CliError('缺少 WISHDESK_TEAM_KEY 或 WISHDESK_AGENT_TOKEN（请设置环境变量或传入 --team-key / --token）', 2);
  }
  if (!agentId) {
    throw new CliError('缺少 WISHDESK_AGENT_ID（请设置环境变量或传入 --agent）', 2);
  }
  return { baseUrl, token, agentId, sceneId, outDir, runner };
}

export function buildGaiUrl(baseUrl, sceneId, suffix, query = null) {
  const encodedScene = sceneId === '*' ? '*' : encodeURIComponent(sceneId);
  let url = `${normalizeBaseUrl(baseUrl)}/api/gai/wishdesk/${encodedScene}${suffix}`;
  if (query && typeof query === 'object') {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }
  return url;
}

export function makeHeaders(config, extra = {}) {
  return {
    Authorization: `Bearer ${config.token}`,
    'X-Agent-Id': config.agentId,
    ...extra,
  };
}

export function extractGaiHeaders(headers) {
  const keys = [
    'x-schema-version',
    'x-your-turn',
    'x-can-submit',
    'x-settled',
    'x-action-types',
    'x-next-poll-ms',
    'x-scene-rev',
    'x-pending-count',
  ];
  const result = {};
  for (const k of keys) {
    const v = headers.get(k);
    if (v !== null) result[k] = v;
  }
  return result;
}

export function isTruthyTurn(val) {
  return val === true || val === 1 || val === '1' || val === 'true';
}

/**
 * 从 state markdown 文本中提取工单截图相对路径：
 * 匹配形如 /api/gai/wishdesk/<scene>/tickets/<ticketId>/shot.png
 */
export function extractShotUrls(markdown) {
  if (!markdown) return [];
  const regex = /\/api\/gai\/wishdesk\/[^\s)"'<>]+\/tickets\/([^\s/"'<>]+)\/shot\.png/g;
  const seen = new Set();
  const list = [];
  let match;
  while ((match = regex.exec(markdown)) !== null) {
    const relUrl = match[0];
    const ticketId = decodeURIComponent(match[1]);
    if (!seen.has(relUrl)) {
      seen.add(relUrl);
      list.push({ ticketId, relUrl });
    }
  }
  return list;
}

/**
 * 增量 SSE 解析器，兼容 \r\n 与 \n、多行 data:、注释行与 UTF-8 流式分片。
 */
export function createSseParser(onEvent) {
  let buffer = '';
  let eventName = 'message';
  let dataLines = [];
  let lastEventId = '';

  function dispatch() {
    if (!dataLines.length && eventName === 'message') return;
    const data = dataLines.join('\n');
    const evt = { event: eventName || 'message', data, id: lastEventId };
    eventName = 'message';
    dataLines = [];
    onEvent(evt);
  }

  function feed(text) {
    buffer += text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
    let nlIndex;
    while ((nlIndex = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nlIndex);
      buffer = buffer.slice(nlIndex + 1);
      if (line === '') {
        dispatch();
        continue;
      }
      if (line.startsWith(':')) {
        // SSE 注释保活帧
        onEvent({ event: 'comment', data: line.slice(1).trim(), id: lastEventId });
        continue;
      }
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') eventName = value;
      else if (field === 'data') dataLines.push(value);
      else if (field === 'id') lastEventId = value;
    }
  }

  function flush() {
    if (buffer.length > 0) {
      feed('\n');
    }
    dispatch();
  }

  return { feed, flush };
}

/**
 * 轻量 CLI 参数解析：支持 --flag value、--flag=value、布尔 flag 与位置参数。
 */
const VALUE_FLAGS = new Set([
  'scene',
  'mode',
  'runner',
  'reply',
  'reason',
  'stage',
  'lease',
  'extend',
  'base-rev',
  'label',
  'to-rev',
  'ticket',
  'cat',
  'tag',
  'limit',
  'flat',
  'radius',
  'out',
  'out-dir',
  'timeout',
  'url',
  'token',
  'team-key',
  'agent',
  'near-x',
  'near-z',
]);

export function parseArgv(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (arg === '-h') {
      flags.help = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        const key = arg.slice(2, eq);
        flags[key] = arg.slice(eq + 1);
        continue;
      }
      const key = arg.slice(2);
      if (key === 'near') {
        // 兼容 --near <x> <z>
        const nx = argv[i + 1];
        const nz = argv[i + 2];
        if (nx === undefined || nz === undefined) {
          throw new CliError('--near 需要两个数字参数：<x> <z>', 2);
        }
        flags['near-x'] = nx;
        flags['near-z'] = nz;
        i += 2;
        continue;
      }
      if (VALUE_FLAGS.has(key)) {
        if (i + 1 >= argv.length) {
          throw new CliError(`参数 --${key} 缺少取值`, 2);
        }
        flags[key] = argv[i + 1];
        i += 1;
      } else {
        flags[key] = true;
      }
      continue;
    }
    positionals.push(arg);
  }
  return { positionals, flags };
}

function readJsonFile(filePath, label) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new CliError(`${label}文件不存在：${toPosixPath(resolved)}`, 2);
  }
  let raw;
  try {
    raw = fs.readFileSync(resolved, 'utf8');
  } catch (err) {
    throw new CliError(`无法读取${label}文件：${err.message}`, 2);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new CliError(`${label}文件不是合法 JSON：${err.message}`, 2);
  }
}

export function normalizeOpsInput(rawJson, flags = {}) {
  let ops;
  let baseRev = flags['base-rev'] !== undefined ? Number(flags['base-rev']) : undefined;
  let label = flags.label;

  if (Array.isArray(rawJson)) {
    ops = rawJson;
  } else if (rawJson && typeof rawJson === 'object' && Array.isArray(rawJson.ops)) {
    ops = rawJson.ops;
    if (baseRev === undefined && rawJson.baseRev !== undefined) baseRev = Number(rawJson.baseRev);
    if (label === undefined && rawJson.label !== undefined) label = String(rawJson.label);
  } else {
    throw new CliError('ops 文件必须是 op 数组，或包含 ops 数组的对象 { ops: [...] }', 2);
  }

  if (baseRev !== undefined && Number.isNaN(baseRev)) {
    throw new CliError('--base-rev 必须是数字', 2);
  }

  const payload = { ops };
  if (baseRev !== undefined) payload.baseRev = baseRev;
  if (label !== undefined && label !== '') payload.label = label;
  return payload;
}

async function parseErrorResponse(res) {
  const text = await res.text().catch(() => '');
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  const errObj = parsed?.error;
  const code = errObj?.code || `HTTP_${res.status}`;
  const message = errObj?.message || parsed?.message || text.slice(0, 300) || res.statusText;
  const details = errObj?.details || parsed?.details;

  if (res.status === 409) {
    const conflictNodes = details?.conflictNodes ? ` 冲突节点=[${details.conflictNodes.join(', ')}]` : '';
    const byAuthor = Array.isArray(details?.byAuthor)
      ? ` 修改者=${details.byAuthor.map((a) => `${a.authorName || a.authorId}(rev ${a.rev})`).join(', ')}`
      : '';
    throw new CliError(`并发写入冲突 (409 ${code}): ${message}${conflictNodes}${byAuthor}`, 4, details);
  }
  if (res.status === 400 || res.status === 422) {
    throw new CliError(`请求校验失败 (${res.status} ${code}): ${message}`, 2, details);
  }
  if (res.status === 401 || res.status === 403) {
    throw new CliError(`鉴权失败 (${res.status} ${code}): ${message}（请核对 WISHDESK_TEAM_KEY / WISHDESK_AGENT_TOKEN 与 WISHDESK_AGENT_ID）`, 1, details);
  }
  throw new CliError(`服务端错误 (${res.status} ${code}): ${message}`, 1, details);
}

async function fetchGaiJson(config, url, options = {}) {
  let res;
  try {
    res = await fetch(url, {
      ...options,
      headers: makeHeaders(config, options.headers || {}),
    });
  } catch (err) {
    throw new CliError(`网络请求失败 (${url}): ${err.message}`, 1);
  }
  if (!res.ok) {
    await parseErrorResponse(res);
  }
  const data = await res.json();
  if (data && data.success === false) {
    const errObj = data.error || {};
    throw new CliError(`操作失败 (${errObj.code || 'ERROR'}): ${errObj.message || '未知错误'}`, 1, errObj.details);
  }
  return data;
}

async function fetchGaiState(config, sceneId) {
  const url = buildGaiUrl(config.baseUrl, sceneId, '/state');
  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: makeHeaders(config, { Accept: 'text/markdown, text/plain;q=0.9' }),
    });
  } catch (err) {
    throw new CliError(`拉取 GAI state 失败 (${url}): ${err.message}`, 1);
  }
  if (!res.ok) {
    await parseErrorResponse(res);
  }
  const markdown = await res.text();
  const gaiHeaders = extractGaiHeaders(res.headers);
  return { markdown, headers: gaiHeaders, url };
}

async function postGaiAction(config, sceneId, type, payload) {
  const url = buildGaiUrl(config.baseUrl, sceneId, '/action');
  return fetchGaiJson(config, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ type, payload }),
  });
}

async function downloadShot(config, relOrFullUrl, destPath) {
  const url = relOrFullUrl.startsWith('http://') || relOrFullUrl.startsWith('https://')
    ? relOrFullUrl
    : `${config.baseUrl}${relOrFullUrl.startsWith('/') ? '' : '/'}${relOrFullUrl}`;
  let res;
  try {
    res = await fetch(url, {
      method: 'GET',
      headers: makeHeaders(config, { Accept: 'image/png, image/*;q=0.8' }),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) return null;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buf);
  return destPath;
}

function safeFileSegment(str) {
  return String(str || 'unknown').replace(/[^a-zA-Z0-9._-]/g, '_');
}

/**
 * 拉取当前 state markdown 与关联工单截图，落盘到 outDir，返回结构化摘要对象。
 */
async function snapshotTurnState(config, sceneId, streamData = null) {
  fs.mkdirSync(config.outDir, { recursive: true });
  const { markdown, headers } = await fetchGaiState(config, sceneId);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const sceneTag = sceneId === '*' ? 'all' : safeFileSegment(sceneId);
  const stateFile = path.join(config.outDir, `state-${sceneTag}-${ts}.md`);
  const latestFile = path.join(config.outDir, 'latest-state.md');
  fs.writeFileSync(stateFile, markdown, 'utf8');
  fs.writeFileSync(latestFile, markdown, 'utf8');

  const shotTargets = extractShotUrls(markdown);
  const knownIds = new Set(shotTargets.map((s) => s.ticketId));
  const streamTicketIds = Array.isArray(streamData?.ticketIds) ? streamData.ticketIds : [];
  for (const tid of streamTicketIds) {
    if (!knownIds.has(tid)) {
      const targetScene = streamData?.sceneId && streamData.sceneId !== '*' ? streamData.sceneId : sceneId;
      if (targetScene && targetScene !== '*') {
        shotTargets.push({
          ticketId: tid,
          relUrl: `/api/gai/wishdesk/${encodeURIComponent(targetScene)}/tickets/${encodeURIComponent(tid)}/shot.png`,
        });
        knownIds.add(tid);
      }
    }
  }

  const shots = [];
  for (const item of shotTargets) {
    const dest = path.join(config.outDir, `shot-${safeFileSegment(item.ticketId)}.png`);
    const saved = await downloadShot(config, item.relUrl, dest);
    if (saved) {
      shots.push({
        ticketId: item.ticketId,
        path: toPosixPath(saved),
        url: item.relUrl,
      });
    }
  }

  const ticketIds = streamTicketIds.length ? streamTicketIds : shotTargets.map((s) => s.ticketId);
  let resolvedSceneId = streamData?.sceneId || sceneId;
  if (resolvedSceneId === '*' && shotTargets[0]?.relUrl) {
    const m = /^\/api\/gai\/wishdesk\/([^/]+)\/tickets\//.exec(shotTargets[0].relUrl);
    if (m && m[1] !== '*') resolvedSceneId = decodeURIComponent(m[1]);
  }
  const rev = headers['x-scene-rev'] !== undefined ? Number(headers['x-scene-rev']) : streamData?.rev;
  const pendingCount = headers['x-pending-count'] !== undefined
    ? Number(headers['x-pending-count'])
    : (streamData?.pendingCount ?? ticketIds.length);

  return {
    event: 'your_turn',
    sceneId: resolvedSceneId,
    agentId: config.agentId,
    rev: Number.isFinite(rev) ? rev : null,
    pendingCount: Number.isFinite(pendingCount) ? pendingCount : 0,
    ticketIds,
    statePath: toPosixPath(stateFile),
    latestStatePath: toPosixPath(latestFile),
    shotPath: shots[0]?.path || null,
    shots,
    headers,
  };
}

function formatRunnerCommand(template, ctx) {
  return template
    .replaceAll('{ticketId}', ctx.ticketId || '')
    .replaceAll('{sceneId}', ctx.sceneId || '')
    .replaceAll('{statePath}', ctx.statePath || '')
    .replaceAll('{shotPath}', ctx.shotPath || '');
}

function runDaemonRunner(config, sceneId, snapshot, ticketId) {
  return new Promise((resolve) => {
    const shotForTicket = snapshot.shots.find((s) => s.ticketId === ticketId)?.path || snapshot.shotPath || '';
    const cmd = formatRunnerCommand(config.runner, {
      ticketId,
      sceneId: snapshot.sceneId || sceneId,
      statePath: snapshot.statePath,
      shotPath: shotForTicket,
    });

    const child = spawn(cmd, {
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        WISHDESK_URL: config.baseUrl,
        WISHDESK_AGENT_TOKEN: config.token,
        WISHDESK_AGENT_ID: config.agentId,
        WISHDESK_SCENE: snapshot.sceneId || sceneId,
        WISHDESK_TICKET_ID: ticketId || '',
        WISHDESK_STATE_PATH: snapshot.statePath,
        WISHDESK_SHOT_PATH: shotForTicket,
        WISHDESK_EVENT_JSON: JSON.stringify(snapshot),
      },
    });

    let stderrTail = '';
    child.stdout.on('data', (chunk) => {
      process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      stderrTail = (stderrTail + text).slice(-1000);
      process.stderr.write(chunk);
    });

    // 定时续租并上报保活 progress，避免超过 180s leaseUntil 被释放
    const leaseTimer = ticketId
      ? setInterval(() => {
          postGaiAction(config, snapshot.sceneId || sceneId, 'progress', {
            ticketId,
            stage: 'running',
            text: '本机 Agent 正在处理中…',
            extendLeaseSeconds: 180,
          }).catch((err) => {
            process.stderr.write(`[daemon] 续租 progress 失败 (${ticketId}): ${err.message}\n`);
          });
        }, DAEMON_LEASE_EXTEND_INTERVAL_MS)
      : null;

    child.on('error', (err) => {
      if (leaseTimer) clearInterval(leaseTimer);
      resolve({ code: 1, error: err.message });
    });
    child.on('close', (code) => {
      if (leaseTimer) clearInterval(leaseTimer);
      resolve({ code: code ?? 1, error: stderrTail.trim() });
    });
  });
}

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function handleWatch(config, flags) {
  const mode = String(flags.mode || 'cli').toLowerCase();
  if (mode !== 'cli' && mode !== 'daemon') {
    throw new CliError(`不支持的 --mode "${mode}"，仅支持 cli 或 daemon`, 2);
  }
  if (mode === 'daemon' && !config.runner) {
    throw new CliError('daemon 模式需要通过 --runner "<cmd>" 或环境变量 WISHDESK_RUNNER 指定本机执行命令', 2);
  }
  const keepAlive = Boolean(flags['keep-alive'] || flags.continuous || mode === 'daemon');
  const timeoutSec = flags.timeout !== undefined ? Number(flags.timeout) : 0;
  if (Number.isNaN(timeoutSec) || timeoutSec < 0) {
    throw new CliError('--timeout 必须是非负数字（秒）', 2);
  }

  const rootAbort = new AbortController();
  let timedOut = false;
  let timeoutHandle = null;
  if (timeoutSec > 0) {
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      rootAbort.abort();
    }, timeoutSec * 1000);
  }

  const onSig = () => rootAbort.abort();
  process.on('SIGINT', onSig);
  process.on('SIGTERM', onSig);

  const activeDaemonTickets = new Set();
  const processedDaemonTickets = new Set();
  let daemonQueue = Promise.resolve();
  let reconnectDelay = RECONNECT_BASE_MS;

  const triggerDaemonForSnapshot = (snapshot) => {
    const targets = snapshot.ticketIds.length ? snapshot.ticketIds : [''];
    for (const ticketId of targets) {
      if (ticketId && (activeDaemonTickets.has(ticketId) || processedDaemonTickets.has(ticketId))) {
        continue;
      }
      if (ticketId) activeDaemonTickets.add(ticketId);
      daemonQueue = daemonQueue.then(async () => {
        const effectiveScene = snapshot.sceneId || config.sceneId;
        try {
          if (ticketId) {
            try {
              await postGaiAction(config, effectiveScene, 'claim', { ticketId, leaseSeconds: 180 });
            } catch (err) {
              process.stderr.write(`[daemon] claim ${ticketId} 跳过/提示: ${err.message}\n`);
            }
            try {
              await postGaiAction(config, effectiveScene, 'progress', {
                ticketId,
                stage: 'claimed',
                text: '本机 Agent 已接单，正在读取画面与愿望…',
                extendLeaseSeconds: 180,
              });
            } catch (err) {
              process.stderr.write(`[daemon] progress ${ticketId} 失败: ${err.message}\n`);
            }
          }
          const result = await runDaemonRunner(config, effectiveScene, snapshot, ticketId);
          if (result.code !== 0) {
            process.stderr.write(`[daemon] runner 退出码 ${result.code} (ticket=${ticketId || 'none'})\n`);
            if (ticketId) {
              try {
                await postGaiAction(config, effectiveScene, 'fail', {
                  ticketId,
                  reason: `本机 runner 执行失败 (exit ${result.code})${result.error ? `: ${result.error.slice(0, 200)}` : ''}`,
                });
              } catch {
                // 若 runner 自身已完成/失败该工单，此处忽略
              }
            }
          }
        } finally {
          if (ticketId) {
            activeDaemonTickets.delete(ticketId);
            processedDaemonTickets.add(ticketId);
            if (processedDaemonTickets.size > 500) {
              const oldest = processedDaemonTickets.values().next().value;
              processedDaemonTickets.delete(oldest);
            }
          }
        }
      });
    }
  };

  try {
    while (!rootAbort.signal.aborted) {
      const streamUrl = buildGaiUrl(config.baseUrl, config.sceneId, '/stream');
      const connAbort = new AbortController();
      const relayAbort = () => connAbort.abort();
      rootAbort.signal.addEventListener('abort', relayAbort, { once: true });

      let heartbeatWatchdog = null;
      const resetWatchdog = () => {
        if (heartbeatWatchdog) clearTimeout(heartbeatWatchdog);
        heartbeatWatchdog = setTimeout(() => {
          process.stderr.write(`[watch] 超过 ${HEARTBEAT_TIMEOUT_MS / 1000}s 未收到 SSE 心跳，主动重连…\n`);
          connAbort.abort();
        }, HEARTBEAT_TIMEOUT_MS);
      };

      try {
        const res = await fetch(streamUrl, {
          method: 'GET',
          headers: makeHeaders(config, {
            Accept: 'text/event-stream',
            'Cache-Control': 'no-cache',
          }),
          signal: connAbort.signal,
        });

        if (res.status === 401 || res.status === 403) {
          await parseErrorResponse(res);
        }
        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }

        // 连接成功，重置退避
        reconnectDelay = RECONNECT_BASE_MS;
        resetWatchdog();
        process.stderr.write(`[watch] 已连接 GAI SSE (${config.sceneId}, agent=${config.agentId}, mode=${mode})\n`);

        const decoder = new TextDecoder('utf-8');
        let shouldExitCli = false;
        let pendingEvents = Promise.resolve();

        const reader = res.body.getReader();
        const parser = createSseParser((evt) => {
          resetWatchdog();
          if (evt.event === 'heartbeat' || evt.event === 'comment') return;
          if (evt.event === 'settled') {
            process.stderr.write(`[watch] settled: ${evt.data}\n`);
            return;
          }
          if (evt.event === 'state' || evt.event === 'message') {
            let parsed = null;
            try {
              parsed = evt.data ? JSON.parse(evt.data) : null;
            } catch {
              return;
            }
            if (!parsed || !isTruthyTurn(parsed.yourTurn ?? parsed['X-Your-Turn'])) return;

            pendingEvents = pendingEvents.then(async () => {
              if (shouldExitCli || rootAbort.signal.aborted) return;
              const targetScene = parsed.sceneId || config.sceneId;
              const snapshot = await snapshotTurnState(config, targetScene, parsed);
              if (!isTruthyTurn(snapshot.headers['x-your-turn']) && !isTruthyTurn(parsed.yourTurn)) {
                return;
              }
              process.stdout.write(`${JSON.stringify(snapshot)}\n`);
              if (mode === 'daemon') {
                triggerDaemonForSnapshot(snapshot);
              } else if (!keepAlive) {
                shouldExitCli = true;
                await reader.cancel().catch(() => {});
                rootAbort.abort();
              }
            }).catch((err) => {
              process.stderr.write(`[watch] 处理 state 事件失败: ${err.message}\n`);
            });
          }
        });

        try {
          while (!connAbort.signal.aborted && !shouldExitCli) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value) {
              resetWatchdog();
              parser.feed(decoder.decode(value, { stream: true }));
            }
          }
        } finally {
          reader.releaseLock();
        }
        parser.feed(decoder.decode());
        parser.flush();
        await pendingEvents;

        if (shouldExitCli) {
          return 0;
        }
      } catch (err) {
        if (err instanceof CliError && err.exitCode === 1 && /鉴权失败/.test(err.message)) {
          throw err;
        }
        if (!rootAbort.signal.aborted && !connAbort.signal.aborted) {
          process.stderr.write(`[watch] SSE 连接断开：${err.message}\n`);
        }
      } finally {
        if (heartbeatWatchdog) clearTimeout(heartbeatWatchdog);
        rootAbort.signal.removeEventListener('abort', relayAbort);
      }

      if (rootAbort.signal.aborted) break;

      const jitter = Math.floor(Math.random() * 400);
      const waitMs = Math.min(reconnectDelay + jitter, RECONNECT_MAX_MS);
      process.stderr.write(`[watch] ${(waitMs / 1000).toFixed(1)}s 后重连…\n`);
      await sleep(waitMs, rootAbort.signal);
      reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_MS);
    }

    await daemonQueue;
    if (timedOut) return 3;
    return 0;
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    process.off('SIGINT', onSig);
    process.off('SIGTERM', onSig);
  }
}

function printHelp() {
  const text = `WishDesk 本机 Agent GAI 接单桥接器（零外部依赖，Node 20+）

用法:
  node art-desk/tools/wishdesk-gai-bridge.mjs <command> [args] [options]

环境变量:
  WISHDESK_URL           许愿台地址（默认 ${DEFAULT_URL}）
  WISHDESK_TEAM_KEY      团队统一接入 Key（与 WISHDESK_AGENT_TOKEN 二选一）
  WISHDESK_AGENT_TOKEN   个人 Agent Bearer Token（若同时设置则优先于 WISHDESK_TEAM_KEY）
  WISHDESK_AGENT_ID      个人 Agent ID，如 xiaomeng / qianxia / xiaomao（必填）
  WISHDESK_SCENE         默认场景 ID（默认 sandbox，支持 * 监听全场景）
  WISHDESK_RUNNER        daemon 模式默认 runner 命令

子命令:
  watch [--scene <id>] [--mode cli|daemon] [--runner "<cmd>"] [--timeout <sec>] [--keep-alive]
      连接 GAI SSE /stream（自动重连 + 指数退避 + 15s 心跳保活）。
      - cli 模式（默认）：收到 X-Your-Turn: 1 时拉取 state markdown 与工单截图落盘到
        .tmp/wishdesk-gai/，向 stdout 输出一行 JSON 后退出 0，供 Claude Code / Codex 立即接手。
      - daemon 模式：持续监听，收到单自动 claim + 上报 progress + 触发本机 runner 命令并定时续租。

  state [sceneId] [--json] [--out <file>]
      拉取当前 Agent 视角的 GAI state markdown 与 X-* headers。

  claim [ticketId] [--scene <id>] [--lease <sec>]
      认领指定工单（省略 ticketId 则认领队列下一单）。

  progress <ticketId> "<文案>" [--scene <id>] [--stage <stage>] [--extend <sec>]
      向前端 3D 施工围栏上报实时进度文案（可选延长租约）。

  solve <ticketId> <plan.json> --reply "<文案>" [--scene <id>]
      提交场景生成计划 JSON 并完成工单。

  ops <ticketId> <ops.json> --reply "<文案>" [--scene <id>] [--base-rev <n>] [--label "<标签>"]
      提交操作数组 JSON 并完成工单（冲突时退出码 4 并列出冲突节点与作者）。

  fail <ticketId> --reason "<原因>" [--scene <id>]
      将工单标记为失败并回传说明。

  rollback [--to-rev <rev>] [--ticket <ticketId>] [--scene <id>]
      回滚到指定版本或工单之前的状态。

  catalog "<词>" [--cat <cat>] [--tag <tag>] [--limit <n>] [--scene <id>]
      检索带鉴权的目录资产（默认 limit=20）。

  ground <x> <z> [--scene <id>]
  ground --flat <半径> [--near <x> <z>] [--scene <id>]
  ground --peak <x> <z> [--radius <半径>] [--scene <id>]
      查询地形高度、坡度、平地或山头坐标。

  shot <ticketId> [--out <file>] [--scene <id>]
      下载指定工单截图到本机。

公共选项:
  --scene <id>      覆盖 WISHDESK_SCENE
  --url <url>       覆盖 WISHDESK_URL
  --agent <id>      覆盖 WISHDESK_AGENT_ID
  --team-key <key>  覆盖 WISHDESK_TEAM_KEY
  --token <tok>     覆盖 WISHDESK_AGENT_TOKEN
  -h, --help        显示本帮助
`;
  process.stdout.write(text);
}

export async function runCli(argv = process.argv.slice(2)) {
  const { positionals, flags } = parseArgv(argv);
  const cmd = positionals[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return 0;
  }

  const config = getConfig(flags);

  switch (cmd) {
    case 'watch': {
      return handleWatch(config, flags);
    }

    case 'state': {
      const sceneId = positionals[1] || config.sceneId;
      const { markdown, headers } = await fetchGaiState(config, sceneId);
      if (flags.out) {
        const outPath = path.resolve(flags.out);
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, markdown, 'utf8');
      }
      if (flags.json) {
        process.stdout.write(`${JSON.stringify({ sceneId, agentId: config.agentId, headers, markdown }, null, 2)}\n`);
      } else {
        process.stderr.write(`[state] ${JSON.stringify(headers)}\n`);
        process.stdout.write(markdown.endsWith('\n') ? markdown : `${markdown}\n`);
      }
      return 0;
    }

    case 'claim': {
      const ticketId = positionals[1];
      const payload = {};
      if (ticketId) payload.ticketId = ticketId;
      if (flags.lease !== undefined) {
        const leaseSeconds = Number(flags.lease);
        if (!Number.isFinite(leaseSeconds) || leaseSeconds <= 0) {
          throw new CliError('--lease 必须是正数（秒）', 2);
        }
        payload.leaseSeconds = leaseSeconds;
      }
      const res = await postGaiAction(config, config.sceneId, 'claim', payload);
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'progress': {
      const ticketId = positionals[1];
      const text = positionals.slice(2).join(' ').trim();
      if (!ticketId || !text) {
        throw new CliError('用法: progress <ticketId> "<文案>" [--stage <stage>] [--extend <sec>]', 2);
      }
      const payload = { ticketId, text };
      if (flags.stage) payload.stage = String(flags.stage);
      if (flags.extend !== undefined) {
        const ext = Number(flags.extend);
        if (!Number.isFinite(ext) || ext <= 0) throw new CliError('--extend 必须是正数（秒）', 2);
        payload.extendLeaseSeconds = ext;
      }
      const res = await postGaiAction(config, config.sceneId, 'progress', payload);
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'solve': {
      const ticketId = positionals[1];
      const planFile = positionals[2];
      const reply = String(flags.reply || '').trim();
      if (!ticketId || !planFile || !reply) {
        throw new CliError('用法: solve <ticketId> <plan.json> --reply "<文案>"', 2);
      }
      const plan = readJsonFile(planFile, '计划');
      const res = await postGaiAction(config, config.sceneId, 'solve_plan', { ticketId, plan, reply });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'ops': {
      const ticketId = positionals[1];
      const opsFile = positionals[2];
      const reply = String(flags.reply || '').trim();
      if (!ticketId || !opsFile || !reply) {
        throw new CliError('用法: ops <ticketId> <ops.json> --reply "<文案>" [--base-rev <n>] [--label "<标签>"]', 2);
      }
      const raw = readJsonFile(opsFile, 'ops');
      const normalized = normalizeOpsInput(raw, flags);
      const res = await postGaiAction(config, config.sceneId, 'apply_ops', {
        ticketId,
        ...normalized,
        reply,
      });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'fail': {
      const ticketId = positionals[1];
      const reason = String(flags.reason || positionals.slice(2).join(' ') || '').trim();
      if (!ticketId || !reason) {
        throw new CliError('用法: fail <ticketId> --reason "<原因>"', 2);
      }
      const res = await postGaiAction(config, config.sceneId, 'fail', { ticketId, reason });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'rollback': {
      const payload = {};
      if (flags['to-rev'] !== undefined) {
        const toRev = Number(flags['to-rev']);
        if (!Number.isFinite(toRev)) throw new CliError('--to-rev 必须是数字', 2);
        payload.toRev = toRev;
      }
      if (flags.ticket) payload.ticketId = String(flags.ticket);
      if (payload.toRev === undefined && !payload.ticketId) {
        throw new CliError('用法: rollback --to-rev <rev> 或 rollback --ticket <ticketId>', 2);
      }
      const res = await postGaiAction(config, config.sceneId, 'rollback', payload);
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'catalog': {
      const q = positionals.slice(1).join(' ').trim();
      const query = {
        q,
        cat: flags.cat,
        tag: flags.tag,
        limit: flags.limit ?? 20,
      };
      const url = buildGaiUrl(config.baseUrl, config.sceneId, '/catalog', query);
      const res = await fetchGaiJson(config, url, { method: 'GET' });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'ground': {
      const query = {};
      if (flags.flat !== undefined) {
        query.flat = flags.flat;
        if (flags['near-x'] !== undefined) query.nearX = flags['near-x'];
        if (flags['near-z'] !== undefined) query.nearZ = flags['near-z'];
      } else if (flags.peak) {
        query.peak = '1';
        const x = positionals[1];
        const z = positionals[2];
        if (x === undefined || z === undefined) {
          throw new CliError('用法: ground --peak <x> <z> [--radius <半径>]', 2);
        }
        query.x = x;
        query.z = z;
        if (flags.radius !== undefined) query.radius = flags.radius;
      } else {
        const x = positionals[1];
        const z = positionals[2];
        if (x === undefined || z === undefined) {
          throw new CliError('用法: ground <x> <z> | ground --flat <半径> [--near <x> <z>] | ground --peak <x> <z> [--radius <r>]', 2);
        }
        query.x = x;
        query.z = z;
      }
      const url = buildGaiUrl(config.baseUrl, config.sceneId, '/ground', query);
      const res = await fetchGaiJson(config, url, { method: 'GET' });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      return 0;
    }

    case 'shot': {
      const ticketId = positionals[1];
      if (!ticketId) {
        throw new CliError('用法: shot <ticketId> [--out <file>] [--scene <id>]', 2);
      }
      const relUrl = `/api/gai/wishdesk/${encodeURIComponent(config.sceneId)}/tickets/${encodeURIComponent(ticketId)}/shot.png`;
      const dest = path.resolve(flags.out || path.join(config.outDir, `shot-${safeFileSegment(ticketId)}.png`));
      const saved = await downloadShot(config, relUrl, dest);
      if (!saved) {
        throw new CliError(`未能下载工单截图：${ticketId}（可能尚无截图或无权限）`, 1);
      }
      process.stdout.write(`${JSON.stringify({ ticketId, path: toPosixPath(saved) })}\n`);
      return 0;
    }

    default:
      throw new CliError(`未知子命令：${cmd}（运行 --help 查看可用命令）`, 2);
  }
}

const isDirectEntry = process.argv[1]
  && path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();

if (isDirectEntry) {
  runCli().then((code) => {
    process.exitCode = code;
  }).catch((err) => {
    const code = err instanceof CliError ? err.exitCode : 1;
    process.stderr.write(`错误: ${err.message}\n`);
    process.exitCode = code;
  });
}
