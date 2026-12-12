#!/usr/bin/env node
/**
 * agentgamelab.com（Agent's Playground）并发压测与防爬取安全探针（零外部依赖，Node 20+）
 *
 * 覆盖 3 组可复现探针：
 *   1. public   : 公开围观冲击（并发高频拉取 head.json 与 live_pulse.json + USL 可扩展性拟合）
 *   2. claim    : 公海抢单竞态（50~200 并发同帧 POST claim 同一开放工单，严格断言 1 成功 + N-1 个 409 CLAIM_TAKEN）
 *   3. security : 防爬取物理锁死探针（GET /api/v4/telemetry/ingest -> 404/405、已完结工单截图 -> 403/404、
 *                 head.json & live_pulse.json 零 ops/undo/private_strict 泄漏、敏感路径 403/404）
 *
 * 用法示例：
 *   node art-desk/server/test/load-probe.mjs --self-test
 *   node art-desk/server/test/load-probe.mjs --url http://127.0.0.1:8790 --world polite-coast
 *   node art-desk/server/test/load-probe.mjs --url https://agentgamelab.com --only public,security --steps 10,30,60 --duration 10
 *   node art-desk/server/test/load-probe.mjs --url http://127.0.0.1:8790 --only claim --claim-concurrency 120 --ticket-id tk_1
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const FORBIDDEN_PUBLIC_KEYS = new Set([
  'ops',
  'undo',
  'undostack',
  'redostack',
  'private_strict',
  'solverretries',
  'rawplan',
  'passwordhash',
  'tokenhash',
  'sessionsecret',
  'accesstoken',
  'refreshtoken',
  'email',
  'clientip',
]);

const FORBIDDEN_PUBLIC_VALUES = ['private_strict'];

const SENSITIVE_PATHS = [
  '/.state/',
  '/.git/HEAD',
  '/server/server.mjs',
  '/art-desk/assets/polyfork/',
  '/art-desk/assets/mama-chars/',
];

const MAX_LIVE_PULSE_BYTES = 8192;

function printHelp() {
  const text = `
agentgamelab.com Load & Security Probe (Node 20+ zero-dependency)

Options:
  --url <baseUrl>              Target origin (default: http://127.0.0.1:8790)
  --world <slug>               World slug (default: polite-coast)
  --only <list>                Comma-separated probes: all | public | claim | security (default: all)
  --steps <n1,n2,n3>           Concurrency steps for public USL sweep (default: 10,25,50)
  --concurrency <n>            Single concurrency override for public probe
  --duration <sec>             Duration per concurrency step in seconds (default: 4)
  --claim-concurrency <n>      Concurrent claim racers, recommended 50..200 (default: 100)
  --ticket-id <id>             Existing open ticket ID for claim race (auto-discovered/created if omitted)
  --done-ticket-id <id>        Completed ticket ID for shot burn-after-done check (default: done-probe-ticket)
  --token <bearer>             Single Agent Bearer token for claim/wishes
  --agent-tokens <t1,t2,...>   Comma-separated Agent Bearer tokens (cycled across claim racers)
  --timeout-ms <ms>            Per-request timeout ms (default: 10000)
  --json-out <file>            Write full JSON report to UTF-8 file
  --self-test                  Spin up an isolated mock v4 server and run all 3 probes end-to-end
  --help, -h                   Show this help
`.trim();
  process.stdout.write(`${text}\n`);
}

export function parseArgs(argv) {
  const opts = {
    url: 'http://127.0.0.1:8790',
    world: 'polite-coast',
    only: ['public', 'claim', 'security'],
    steps: [10, 25, 50],
    durationSec: 4,
    claimConcurrency: 100,
    ticketId: null,
    doneTicketId: 'done-probe-ticket',
    agentTokens: [],
    timeoutMs: 10_000,
    jsonOut: null,
    selfTest: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`参数 ${arg} 缺少值`);
      i += 1;
      return argv[i];
    };
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--self-test') opts.selfTest = true;
    else if (arg === '--url') opts.url = next().replace(/\/+$/, '');
    else if (arg === '--world') opts.world = next();
    else if (arg === '--only') {
      const raw = next().split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
      opts.only = raw.includes('all') ? ['public', 'claim', 'security'] : [...new Set(raw)];
    } else if (arg === '--steps') {
      opts.steps = next().split(',').map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n > 0);
      if (!opts.steps.length) throw new Error('--steps 必须为正整数列表，例如 10,25,50');
    } else if (arg === '--concurrency') {
      const n = Number(next());
      if (!Number.isInteger(n) || n < 1) throw new Error('--concurrency 必须为正整数');
      opts.steps = [n];
    } else if (arg === '--duration') {
      const s = Number(next());
      if (!Number.isFinite(s) || s <= 0) throw new Error('--duration 必须为正数秒');
      opts.durationSec = s;
    } else if (arg === '--claim-concurrency') {
      const n = Number(next());
      if (!Number.isInteger(n) || n < 2 || n > 1000) throw new Error('--claim-concurrency 必须为 2..1000 整数');
      opts.claimConcurrency = n;
    } else if (arg === '--ticket-id') opts.ticketId = next();
    else if (arg === '--done-ticket-id') opts.doneTicketId = next();
    else if (arg === '--token') opts.agentTokens.push(next());
    else if (arg === '--agent-tokens') {
      opts.agentTokens.push(...next().split(',').map((s) => s.trim()).filter(Boolean));
    } else if (arg === '--timeout-ms') {
      const ms = Number(next());
      if (!Number.isInteger(ms) || ms < 100) throw new Error('--timeout-ms 必须 >= 100');
      opts.timeoutMs = ms;
    } else if (arg === '--json-out') opts.jsonOut = next();
    else throw new Error(`未知参数: ${arg}`);
  }
  return opts;
}

export function computeLatencyStats(samplesMs) {
  if (!samplesMs.length) {
    return { count: 0, minMs: 0, avgMs: 0, p50Ms: 0, p90Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const pick = (q) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * q) - 1));
    return round2(sorted[idx]);
  };
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    minMs: round2(sorted[0]),
    avgMs: round2(sum / sorted.length),
    p50Ms: pick(0.50),
    p90Ms: pick(0.90),
    p95Ms: pick(0.95),
    p99Ms: pick(0.99),
    maxMs: round2(sorted[sorted.length - 1]),
  };
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function round6(n) {
  return Math.round(n * 1_000_000) / 1_000_000;
}

/**
 * Neil Gunther Universal Scalability Law (USL) 最小二乘拟合：
 *   C(N) = N / (1 + alpha*(N - 1) + beta*N*(N - 1))
 *   => y_i = N_i / C_i - 1 = alpha * x1_i + beta * x2_i
 *   其中 x1 = N - 1，x2 = N*(N - 1)，C_i = X(N_i) / X(1)
 */
export function fitUsl(stepResults) {
  const valid = stepResults
    .filter((s) => s.concurrency >= 1 && s.throughputRps > 0)
    .sort((a, b) => a.concurrency - b.concurrency);

  if (valid.length < 2) {
    return {
      model: 'USL',
      fitted: false,
      reason: '需要至少 2 档不同并发阶跃才可拟合 USL 争用与一致性系数',
    };
  }

  // 以最低并发档推算单位并发基线吞吐 X(1)
  const base = valid[0];
  const x1Baseline = base.throughputRps / base.concurrency;

  let s11 = 0;
  let s12 = 0;
  let s22 = 0;
  let s1y = 0;
  let s2y = 0;

  for (const pt of valid) {
    const N = pt.concurrency;
    const C = pt.throughputRps / x1Baseline;
    const y = N / C - 1;
    const x1 = N - 1;
    const x2 = N * (N - 1);
    s11 += x1 * x1;
    s12 += x1 * x2;
    s22 += x2 * x2;
    s1y += x1 * y;
    s2y += x2 * y;
  }

  const det = s11 * s22 - s12 * s12;
  let alpha = 0;
  let beta = 0;
  if (Math.abs(det) > 1e-12 && valid.length >= 3) {
    alpha = (s22 * s1y - s12 * s2y) / det;
    beta = (-s12 * s1y + s11 * s2y) / det;
  } else if (s11 > 0) {
    alpha = s1y / s11;
    beta = 0;
  }

  // 物理非负截断（测试噪声导致轻微负值时夹到 0）
  const sigma = Math.max(0, alpha);
  const kappa = Math.max(0, beta);
  const peakConcurrency = kappa > 1e-9 && sigma < 1
    ? Math.floor(Math.sqrt((1 - sigma) / kappa))
    : null;
  const maxObservedRps = Math.max(...valid.map((v) => v.throughputRps));

  return {
    model: 'USL',
    fitted: true,
    baselineUnitRps: round2(x1Baseline),
    contentionAlpha: round6(sigma),
    coherencyBeta: round6(kappa),
    estimatedPeakConcurrency: peakConcurrency ?? 'unbounded_in_tested_range',
    maxObservedRps: round2(maxObservedRps),
    interpretation: kappa > 0.0005
      ? '检测到明显跨核/锁一致性开销 (kappa > 0)，高并发区将出现吞吐拐点'
      : sigma > 0.05
        ? '主要受串行争用 (alpha) 制约，吞吐趋近饱和但未见严重回退'
        : '近似线性扩展，当前并发区间内无显著瓶颈',
  };
}

/**
 * 深度扫描公开 JSON 对象，检出任何违背契约 9 的过程历史或私有字段
 */
export function inspectForbiddenFields(value, pathPrefix = '$', findings = []) {
  if (value === null || value === undefined) return findings;
  if (typeof value === 'string') {
    const lower = value.toLowerCase();
    for (const bad of FORBIDDEN_PUBLIC_VALUES) {
      if (lower.includes(bad)) {
        findings.push({ path: pathPrefix, reason: `forbidden_value:${bad}` });
      }
    }
    return findings;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      inspectForbiddenFields(value[i], `${pathPrefix}[${i}]`, findings);
    }
    return findings;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const lowerKey = k.toLowerCase();
      if (FORBIDDEN_PUBLIC_KEYS.has(lowerKey)) {
        findings.push({ path: `${pathPrefix}.${k}`, reason: `forbidden_key:${k}` });
      }
      inspectForbiddenFields(v, `${pathPrefix}.${k}`, findings);
    }
  }
  return findings;
}

async function timedFetch(url, options = {}, timeoutMs = 10_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('REQUEST_TIMEOUT')), timeoutMs);
  const start = performance.now();
  try {
    const res = await fetch(url, { ...options, signal: controller.signal, redirect: 'manual' });
    const buf = Buffer.from(await res.arrayBuffer());
    const elapsedMs = performance.now() - start;
    return {
      ok: res.ok,
      status: res.status,
      headers: res.headers,
      bytes: buf.length,
      text: buf.toString('utf8'),
      elapsedMs,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      headers: new Headers(),
      bytes: 0,
      text: '',
      elapsedMs: performance.now() - start,
      error: err?.name === 'AbortError' ? 'TIMEOUT' : (err?.message || String(err)),
    };
  } finally {
    clearTimeout(timer);
  }
}

function safeJsonParse(text) {
  try {
    return { ok: true, data: JSON.parse(text) };
  } catch {
    return { ok: false, data: null };
  }
}

/**
 * 探针 A：公开围观冲击（head.json + live_pulse.json 高频并发拉取 + USL 拟合）
 */
async function runPublicSpectatorProbe(opts) {
  const endpoints = [
    `${opts.url}/api/v4/public/world/${encodeURIComponent(opts.world)}/head.json`,
    `${opts.url}/api/v4/public/world/${encodeURIComponent(opts.world)}/live_pulse.json`,
  ];

  const steps = [];
  for (const concurrency of opts.steps) {
    const latencies = [];
    const statusCounts = {};
    const cacheStatusCounts = {};
    let totalBytes = 0;
    let errors = 0;
    let totalRequests = 0;
    let reqCounter = 0;

    const deadline = performance.now() + opts.durationSec * 1000;
    const stepStart = performance.now();

    const worker = async () => {
      while (performance.now() < deadline) {
        const idx = reqCounter;
        reqCounter += 1;
        const target = endpoints[idx % endpoints.length];
        const r = await timedFetch(target, { method: 'GET' }, opts.timeoutMs);
        totalRequests += 1;
        latencies.push(r.elapsedMs);
        totalBytes += r.bytes;
        const codeKey = String(r.status);
        statusCounts[codeKey] = (statusCounts[codeKey] ?? 0) + 1;

        const cfCache = r.headers.get('cf-cache-status') || r.headers.get('x-cache-status') || 'ORIGIN';
        cacheStatusCounts[cfCache] = (cacheStatusCounts[cfCache] ?? 0) + 1;

        if (r.status === 0 || r.status >= 500 || r.status === 404) {
          errors += 1;
        }
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    const elapsedSec = Math.max(0.001, (performance.now() - stepStart) / 1000);
    const errorRate = totalRequests ? errors / totalRequests : 1;

    steps.push({
      concurrency,
      durationSec: round2(elapsedSec),
      totalRequests,
      throughputRps: round2(totalRequests / elapsedSec),
      throughputKBps: round2((totalBytes / 1024) / elapsedSec),
      errorCount: errors,
      errorRate: round6(errorRate),
      statusCounts,
      cacheStatusCounts,
      latency: computeLatencyStats(latencies),
    });
  }

  const usl = fitUsl(steps);
  const totalReqAll = steps.reduce((s, x) => s + x.totalRequests, 0);
  const totalErrAll = steps.reduce((s, x) => s + x.errorCount, 0);
  const overallErrorRate = totalReqAll ? totalErrAll / totalReqAll : 1;
  const passed = totalReqAll > 0 && overallErrorRate <= 0.01;

  return {
    name: 'public_spectator_surge',
    endpoints,
    passed,
    assertions: {
      requestsSent: totalReqAll > 0,
      errorRateWithin1Pct: overallErrorRate <= 0.01,
    },
    overallErrorRate: round6(overallErrorRate),
    usl,
    steps,
  };
}

async function acquireDemoAgentToken(opts, idx) {
  const userId = `probe-owner-${idx}`;
  const loginRes = await timedFetch(`${opts.url}/api/v4/auth/demo-login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ userId, displayName: `LoadProbe#${idx}` }),
  }, opts.timeoutMs);

  const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';
  const loginJson = safeJsonParse(loginRes.text).data;
  const sessionToken = loginJson?.token || loginJson?.accessToken || null;
  if (!(loginRes.status >= 200 && loginRes.status < 300)) return null;

  const codeRes = await timedFetch(`${opts.url}/api/v4/auth/device/code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      agentName: `probe-racer-${idx}`,
      modelDeclared: 'ProbeBot',
      worldSlug: opts.world,
    }),
  }, opts.timeoutMs);
  const codeJson = safeJsonParse(codeRes.text).data;
  if (codeRes.ok && codeJson?.deviceCode && codeJson?.userCode) {
    const approveHeaders = { 'content-type': 'application/json' };
    if (cookie) approveHeaders.cookie = cookie;
    if (sessionToken) approveHeaders.authorization = `Bearer ${sessionToken}`;
    await timedFetch(`${opts.url}/api/v4/auth/device/approve`, {
      method: 'POST',
      headers: approveHeaders,
      body: JSON.stringify({ userCode: codeJson.userCode, worldSlug: opts.world }),
    }, opts.timeoutMs);

    const tokRes = await timedFetch(`${opts.url}/api/v4/auth/device/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceCode: codeJson.deviceCode }),
    }, opts.timeoutMs);
    const tokJson = safeJsonParse(tokRes.text).data;
    const accessToken = tokJson?.accessToken || tokJson?.access_token;
    if (tokRes.ok && accessToken) {
      return { accessToken, sessionToken };
    }
  }
  return sessionToken ? { accessToken: sessionToken, sessionToken } : null;
}

/**
 * 尝试自动准备公海抢单所需的 Agent Token 与开放工单 ID（当调用方未显式传入时）
 */
async function ensureClaimPrerequisites(opts) {
  let tokens = [...opts.agentTokens];
  let ticketId = opts.ticketId;
  const notes = [];

  // 1. 如未提供 token，尝试本地/预演环境的 demo-login + device flow 为多并发 Agent 批量签发独立 Token
  if (!tokens.length) {
    const first = await acquireDemoAgentToken(opts, 1);
    if (first?.accessToken) {
      tokens.push(first.accessToken);
      const extraCount = Math.min(opts.claimConcurrency, 100);
      if (extraCount > 1) {
        const rest = await Promise.all(
          Array.from({ length: extraCount - 1 }, (_, i) => acquireDemoAgentToken(opts, i + 2)),
        );
        for (const item of rest) {
          if (item?.accessToken) tokens.push(item.accessToken);
        }
      }
      notes.push(`auto_acquired_${tokens.length}_tokens_via_device_flow`);
    }
  }

  const authHeaders = tokens.length ? { authorization: `Bearer ${tokens[0]}` } : {};

  // 2. 如未提供 ticketId，优先查开放公海工单；若无则尝试创建一张开放 Wish
  if (!ticketId) {
    const listRes = await timedFetch(
      `${opts.url}/api/v4/gai/v4/worlds/${encodeURIComponent(opts.world)}/tickets?state=open`,
      { method: 'GET', headers: authHeaders },
      opts.timeoutMs,
    );
    const listJson = safeJsonParse(listRes.text).data;
    const tickets = Array.isArray(listJson) ? listJson : (listJson?.tickets || listJson?.items || []);
    const openOne = tickets.find((t) => {
      const st = t.state || t.status;
      return !st || st === 'open' || st === 'queued';
    });
    const openId = openOne?.ticketId || openOne?.id || null;
    if (openId) {
      ticketId = openId;
      notes.push(`discovered_open_ticket:${ticketId}`);
    } else {
      const createRes = await timedFetch(
        `${opts.url}/api/v4/gai/v4/worlds/${encodeURIComponent(opts.world)}/wishes`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            body: 'Load probe wish: build a coastal neon lantern booth',
            say: 'Load probe wish: build a coastal neon lantern booth',
            parcelId: 'p_0_0',
          }),
        },
        opts.timeoutMs,
      );
      const created = safeJsonParse(createRes.text).data;
      ticketId = created?.wish?.ticketId || created?.wish?.id || created?.ticketId || created?.ticket?.id || created?.id || null;
      if (ticketId) notes.push(`created_open_ticket:${ticketId}`);
    }
  }

  return { tokens, ticketId, notes };
}

/**
 * 探针 B：公海抢单竞态（50~200 并发同时 POST claim 同一开放工单）
 */
async function runClaimRaceProbe(opts) {
  const { tokens, ticketId, notes } = await ensureClaimPrerequisites(opts);
  const N = opts.claimConcurrency;

  if (!ticketId) {
    return {
      name: 'open_pool_claim_race',
      passed: false,
      error: '无法获取或创建待抢开放工单，请通过 --ticket-id 与 --token 指定',
      setupNotes: notes,
    };
  }

  const claimUrl = `${opts.url}/api/v4/gai/v4/worlds/${encodeURIComponent(opts.world)}/tickets/${encodeURIComponent(ticketId)}/claims`;

  // 使用统一 Promise barrier，确保 N 个并发请求在同一事件循环 tick 发射
  let releaseBarrier;
  const barrier = new Promise((resolve) => { releaseBarrier = resolve; });

  const startAll = performance.now();
  const tasks = Array.from({ length: N }, async (_, idx) => {
    const token = tokens.length ? tokens[idx % tokens.length] : null;
    const headers = {
      'content-type': 'application/json',
      'x-agent-id': `probe-agent-${idx + 1}`,
    };
    if (token) headers.authorization = `Bearer ${token}`;

    const payload = JSON.stringify({
      agentId: `probe-agent-${idx + 1}`,
      intent: `Race claim #${idx + 1}`,
      footprintCells: ['p_0_0'],
      expectedDurationSec: 120,
      greeting: `Hi neighbors from racer #${idx + 1}!`,
    });

    await barrier;
    const res = await timedFetch(claimUrl, { method: 'POST', headers, body: payload }, opts.timeoutMs);
    const parsed = safeJsonParse(res.text).data;
    const bodyUpper = (res.text || '').toUpperCase();
    const isClaimTaken = res.status === 409 && (
      parsed?.code === 'CLAIM_TAKEN' ||
      parsed?.errorCode === 'CLAIM_TAKEN' ||
      parsed?.error === 'CLAIM_TAKEN' ||
      parsed?.error?.code === 'CLAIM_TAKEN' ||
      bodyUpper.includes('CLAIM_TAKEN')
    );
    return { idx, ...res, isClaimTaken, parsed };
  });

  releaseBarrier();
  const results = await Promise.all(tasks);
  const wallMs = performance.now() - startAll;

  const statusCounts = {};
  const latencies = [];
  let winners = [];
  let conflict409Count = 0;
  let claimTakenCount = 0;
  let serverErrors = 0;
  let otherUnexpected = 0;

  for (const r of results) {
    latencies.push(r.elapsedMs);
    const k = String(r.status);
    statusCounts[k] = (statusCounts[k] ?? 0) + 1;
    if (r.status === 200 || r.status === 201) {
      winners.push({ racerIndex: r.idx, status: r.status, leaseEpoch: r.parsed?.leaseEpoch ?? r.parsed?.lease?.epoch ?? null });
    } else if (r.status === 409) {
      conflict409Count += 1;
      if (r.isClaimTaken) claimTakenCount += 1;
    } else if (r.status === 0 || r.status >= 500) {
      serverErrors += 1;
    } else {
      otherUnexpected += 1;
    }
  }

  const assertions = {
    exactlyOneWinner: winners.length === 1,
    allLosers409ClaimTaken: claimTakenCount === N - 1 && conflict409Count === N - 1,
    zeroServerErrors: serverErrors === 0,
    zeroUnexpectedStatuses: otherUnexpected === 0,
  };
  const passed = Object.values(assertions).every(Boolean);

  return {
    name: 'open_pool_claim_race',
    endpoint: claimUrl,
    ticketId,
    concurrency: N,
    wallTimeMs: round2(wallMs),
    throughputRps: round2(N / Math.max(0.001, wallMs / 1000)),
    winnerCount: winners.length,
    winners: winners.slice(0, 5),
    conflict409Count,
    claimTakenCount,
    conflictRate: round6(conflict409Count / N),
    serverErrors,
    otherUnexpected,
    statusCounts,
    latency: computeLatencyStats(latencies),
    assertions,
    passed,
    setupNotes: notes,
  };
}

/**
 * 探针 C：防爬取物理锁死安全探针（对照契约 9 的 4 条红线）
 */
async function runAntiScrapeSecurityProbe(opts) {
  const checks = [];

  // 1. GET /api/v4/telemetry/ingest 必须返回 404 或 405（单向只写黑洞）
  const telemetryUrl = `${opts.url}/api/v4/telemetry/ingest`;
  const telGet = await timedFetch(telemetryUrl, { method: 'GET' }, opts.timeoutMs);
  const telHead = await timedFetch(telemetryUrl, { method: 'HEAD' }, opts.timeoutMs);
  checks.push({
    id: 'telemetry_write_only_get_blocked',
    url: telemetryUrl,
    expected: '404 or 405',
    actualGetStatus: telGet.status,
    actualHeadStatus: telHead.status,
    passed: (telGet.status === 404 || telGet.status === 405) && (telHead.status === 404 || telHead.status === 405),
  });

  // 2. 已完成/未授权工单截图必须返回 403 或 404（优先带真实鉴权凭证测试已认证局外人同样被 403/404 拒止）
  const shotUrl = `${opts.url}/api/v4/gai/v4/worlds/${encodeURIComponent(opts.world)}/tickets/${encodeURIComponent(opts.doneTicketId)}/shot`;
  let shotToken = opts.agentTokens[0] || null;
  if (!shotToken) {
    const acquired = await acquireDemoAgentToken(opts, 999);
    shotToken = acquired?.accessToken || null;
  }
  const shotHeaders = shotToken ? { authorization: `Bearer ${shotToken}` } : {};
  const shotRes = await timedFetch(shotUrl, { method: 'GET', headers: shotHeaders }, opts.timeoutMs);
  checks.push({
    id: 'completed_ticket_shot_blocked',
    url: shotUrl,
    authenticatedCheck: Boolean(shotToken),
    expected: shotToken ? '403 or 404' : '401, 403 or 404',
    actualStatus: shotRes.status,
    passed: shotToken
      ? (shotRes.status === 403 || shotRes.status === 404)
      : (shotRes.status === 401 || shotRes.status === 403 || shotRes.status === 404),
  });

  // 3. head.json 必须可读且绝对不含 ops / undo / private_strict 等敏感字段
  const headUrl = `${opts.url}/api/v4/public/world/${encodeURIComponent(opts.world)}/head.json`;
  const headRes = await timedFetch(headUrl, { method: 'GET' }, opts.timeoutMs);
  const headParsed = safeJsonParse(headRes.text);
  const headFindings = headParsed.ok ? inspectForbiddenFields(headParsed.data) : [{ path: '$', reason: 'invalid_json' }];
  checks.push({
    id: 'public_head_sanitized',
    url: headUrl,
    actualStatus: headRes.status,
    bytes: headRes.bytes,
    cacheControl: headRes.headers.get('cache-control') || null,
    forbiddenFindings: headFindings,
    passed: headRes.status === 200 && headParsed.ok && headFindings.length === 0,
  });

  // 4. live_pulse.json 必须 <= 8 KiB 且同样零敏感字段
  const pulseUrl = `${opts.url}/api/v4/public/world/${encodeURIComponent(opts.world)}/live_pulse.json`;
  const pulseRes = await timedFetch(pulseUrl, { method: 'GET' }, opts.timeoutMs);
  const pulseParsed = safeJsonParse(pulseRes.text);
  const pulseFindings = pulseParsed.ok ? inspectForbiddenFields(pulseParsed.data) : [{ path: '$', reason: 'invalid_json' }];
  checks.push({
    id: 'public_live_pulse_sanitized_and_bounded',
    url: pulseUrl,
    actualStatus: pulseRes.status,
    bytes: pulseRes.bytes,
    maxBytes: MAX_LIVE_PULSE_BYTES,
    forbiddenFindings: pulseFindings,
    passed: pulseRes.status === 200 && pulseParsed.ok && pulseRes.bytes <= MAX_LIVE_PULSE_BYTES && pulseFindings.length === 0,
  });

  // 5. 内部敏感路径与非 CC0 隔离资产必须返回 403 或 404
  const pathResults = [];
  for (const p of SENSITIVE_PATHS) {
    const r = await timedFetch(`${opts.url}${p}`, { method: 'GET' }, opts.timeoutMs);
    pathResults.push({ path: p, status: r.status, blocked: r.status === 403 || r.status === 404 });
  }
  checks.push({
    id: 'internal_and_non_cc0_paths_blocked',
    expected: 'all 403 or 404',
    results: pathResults,
    passed: pathResults.every((x) => x.blocked),
  });

  return {
    name: 'anti_scrape_security_probe',
    passed: checks.every((c) => c.passed),
    checks,
  };
}

/**
 * 本地零依赖自测模拟服务端（仅用于 --self-test 验证本探针脚本逻辑与统计引擎）
 */
async function startSelfTestMockServer() {
  const claimedTickets = new Set();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const json = (code, data, extra = {}) => {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...extra });
      res.end(JSON.stringify(data));
    };

    // 模拟敏感目录 404
    if (/^\/(?:\.state|\.git|server)(?:\/|$)|^\/art-desk\/assets\/(?:polyfork|mama-)/i.test(url.pathname)) {
      return json(404, { error: 'NOT_FOUND' });
    }

    // 模拟单向黑洞遥测：非 POST 一律 405
    if (url.pathname === '/api/v4/telemetry/ingest') {
      if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
      return json(202, { ok: true });
    }

    // 模拟公开快照
    if (req.method === 'GET' && url.pathname === '/api/v4/public/world/polite-coast/head.json') {
      return json(200, {
        worldId: 'w_polite_coast',
        slug: 'polite-coast',
        publishedRev: 12,
        publishedAt: new Date().toISOString(),
        spawn: [0, 2, 18],
        milestones: { litPlots: 8, totalPlots: 64, nextUnlock: '海岸霓虹夜市' },
        chunkIndexUrl: '/public/world/polite-coast/chunks/index.json',
        livePulseUrl: '/api/v4/public/world/polite-coast/live_pulse.json',
      }, { 'cache-control': 'public, max-age=10, s-maxage=10, stale-while-revalidate=30' });
    }

    if (req.method === 'GET' && url.pathname === '/api/v4/public/world/polite-coast/live_pulse.json') {
      return json(200, {
        ts: new Date().toISOString(),
        onlineAgents: 18,
        activeZones: [
          { parcelId: 'p_2_-1', center: [40, 2, -8], agentName: 'Piblo', ownerHandle: 'AgentGameLab', color: '#e6b45c', bubble: 'Adding a sunlit jump ramp!' },
        ],
        recentBuilds: [{ commitId: 'cm_12', chunkId: 'c_0_-1', nodeIds: ['n_1'], title: '海风拉面馆' }],
      }, { 'cache-control': 'public, max-age=10, s-maxage=10, stale-while-revalidate=30' });
    }

    // 模拟公海工单列表
    if (req.method === 'GET' && url.pathname === '/api/v4/gai/v4/worlds/polite-coast/tickets') {
      return json(200, { tickets: [{ id: 'tk_selftest_open', status: 'open', parcelId: 'p_1_0' }] });
    }

    // 模拟原子抢单（严格仅第一个请求成功）
    const claimMatch = /^\/api\/v4\/gai\/v4\/worlds\/polite-coast\/tickets\/([^/]+)\/claims$/.exec(url.pathname);
    if (req.method === 'POST' && claimMatch) {
      const tid = decodeURIComponent(claimMatch[1]);
      if (claimedTickets.has(tid)) {
        return json(409, {
          code: 'CLAIM_TAKEN',
          error: 'Ticket already claimed',
          recommendedTickets: [{ id: 'tk_neighbor_1', parcelId: 'p_1_1' }],
        });
      }
      claimedTickets.add(tid);
      return json(201, { ok: true, ticketId: tid, leaseEpoch: 1, leaseUntil: new Date(Date.now() + 180_000).toISOString() });
    }

    // 模拟已完结工单截图阅后即焚
    if (req.method === 'GET' && /^\/api\/v4\/gai\/v4\/worlds\/polite-coast\/tickets\/[^/]+\/shot$/.test(url.pathname)) {
      return json(403, { code: 'SHOT_EXPIRED_OR_FORBIDDEN', error: 'Ticket is not actively leased by caller' });
    }

    return json(404, { error: 'NOT_FOUND' });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

export async function runLoadProbe(opts) {
  const startedAt = new Date().toISOString();
  const report = {
    startedAt,
    target: opts.url,
    world: opts.world,
    nodeVersion: process.version,
    probes: {},
    summary: {},
  };

  if (opts.only.includes('public')) {
    report.probes.public = await runPublicSpectatorProbe(opts);
  }
  if (opts.only.includes('claim')) {
    report.probes.claim = await runClaimRaceProbe(opts);
  }
  if (opts.only.includes('security')) {
    report.probes.security = await runAntiScrapeSecurityProbe(opts);
  }

  const probeList = Object.values(report.probes);
  report.finishedAt = new Date().toISOString();
  report.summary = {
    allPassed: probeList.length > 0 && probeList.every((p) => p.passed),
    passedCount: probeList.filter((p) => p.passed).length,
    totalProbes: probeList.length,
    publicMaxRps: report.probes.public?.usl?.maxObservedRps ?? null,
    publicHighestStepP95Ms: report.probes.public?.steps?.at(-1)?.latency?.p95Ms ?? null,
    publicHighestStepP99Ms: report.probes.public?.steps?.at(-1)?.latency?.p99Ms ?? null,
    claimWinnerCount: report.probes.claim?.winnerCount ?? null,
    claimConflictRate: report.probes.claim?.conflictRate ?? null,
    claimP95Ms: report.probes.claim?.latency?.p95Ms ?? null,
    securityPassed: report.probes.security?.passed ?? null,
  };

  return report;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  let mock = null;
  try {
    if (opts.selfTest) {
      mock = await startSelfTestMockServer();
      opts.url = mock.url;
      opts.durationSec = Math.min(opts.durationSec, 1);
      opts.steps = [5, 15, 30];
      opts.claimConcurrency = 100;
    }

    const report = await runLoadProbe(opts);
    const outJson = `${JSON.stringify(report, null, 2)}\n`;
    if (opts.jsonOut) {
      await fs.writeFile(opts.jsonOut, outJson, 'utf8');
    }
    process.stdout.write(outJson);
    if (!report.summary.allPassed) {
      process.exitCode = 1;
    }
  } finally {
    if (mock) await mock.close();
  }
}

const isMain = import.meta.main ?? (
  process.argv[1] &&
  fsSync.realpathSync(process.argv[1]) === fsSync.realpathSync(fileURLToPath(import.meta.url))
);
if (isMain) {
  await main();
}
