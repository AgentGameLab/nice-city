// 测量工具共用部分（只给 art-desk/tools/perf/*.cjs 用，在 Electron 主进程里运行）。
// 不改页面源码：所有固定条件（城市钟点、天气、随机种子、虚拟时钟）都从页面外部注入。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '../../..');
const READY = "!!window.artDesk?.runtime?.nodes?.size && !document.getElementById('nc-preloader')?.offsetWidth";

// --key value / --flag 形式的参数；未知参数直接报错，避免拼错后静默用默认值。
function parseArgs(argv, spec) {
  const out = {};
  for (const [k, v] of Object.entries(spec)) out[k] = v.default;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw Error('Unexpected argument ' + a);
    const eq = a.indexOf('=');
    const key = eq < 0 ? a.slice(2) : a.slice(2, eq);
    const inline = eq < 0 ? undefined : a.slice(eq + 1);
    const rule = spec[key];
    if (!rule) throw Error('Unknown argument --' + key);
    if (rule.type === 'bool') out[key] = inline === undefined ? true : inline !== '0' && inline !== 'false';
    else {
      const raw = inline !== undefined ? inline : argv[++i];
      if (raw === undefined) throw Error('Missing value for --' + key);
      out[key] = rule.type === 'number' ? Number(raw) : raw;
      if (rule.type === 'number' && !Number.isFinite(out[key])) throw Error('Expected a number for --' + key);
    }
  }
  for (const [k, v] of Object.entries(spec)) if (v.required && (out[k] === undefined || out[k] === '')) throw Error('Missing --' + k);
  return out;
}

function gitInfo() {
  const run = args => { try { return execFileSync('git', args, { cwd: REPO, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
  const status = run(['status', '--porcelain', '--untracked-files=no']);
  return { commit: run(['rev-parse', 'HEAD']), branch: run(['rev-parse', '--abbrev-ref', 'HEAD']), dirtyTracked: status === null ? null : status.length > 0 };
}

// 把城市钟表改写成「几乎不走」的固定钟点与固定天气。
// 做法：相位、潮汐周期整体放大 K 倍，再把 epoch 挪到目标钟点；天气只留一个覆盖全程的时段。
// 页面里的 sampleClock 原样运行，所以 night/phase/tide 与真实钟点的推导完全一致，只是不再前进。
const CLOCK_HOURS = [5, 8, 16.5, 19.5, 29];
function pinClockTable(value, hour, weather, K = 1e5) {
  const h = hour < 5 ? hour + 24 : hour;
  let i = 0;
  while (i < 3 && h >= CLOCK_HOURS[i + 1]) i++;
  const phases = value.phases.map(p => p * K);
  let elapsed = 0;
  for (let j = 0; j < i; j++) elapsed += phases[j];
  elapsed += (h - CLOCK_HOURS[i]) / (CLOCK_HOURS[i + 1] - CLOCK_HOURS[i]) * phases[i];
  const t = value.tide || {};
  return {
    ...value,
    phases,
    cycleSec: value.cycleSec * K,
    epoch: value.serverNow - Math.round(elapsed) * 1000 - 500,
    tide: { ...t, periodSec: t.periodSec * K, offsetSec: t.offsetSec * K, lowWindow: (t.lowWindow || []).map(x => x * K) },
    weather: [{ from: 0, to: 8.64e15, kind: weather }],
    next: undefined,
    schedule: undefined,
  };
}

// 页面脚本执行前注入：Web API 边界计数 + 可选的随机种子与虚拟时钟。
// 计数只做 n++，不计时，尽量不扰动被测对象。
function earlyScript({ seed = null, virtualClock = false } = {}) {
  return `(() => {
  const realNow = performance.now.bind(performance);
  const C = {};
  const inc = (k, by = 1) => { C[k] = (C[k] || 0) + by; };
  const P = window.__ncPerf = { C, realNow, readyAt: null, readyFrame: null, preReady: null, frames: 0, textures: [] };
  P.snap = () => ({ ...C });
  const wrap = (proto, name, key, extra) => { const orig = proto && proto[name]; if (!orig) return; proto[name] = function (...a) { inc(key); if (extra) extra.call(this, a); return orig.apply(this, a); }; };
  ${seed === null ? '' : `
  // 固定 Math.random 序列（mulberry32）。只影响测量运行，不改源码。
  let s = ${Number(seed) >>> 0};
  Math.random = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };`}
  ${virtualClock ? `
  // 虚拟时钟：performance.now 只在每个 rAF 开头前进 1000/60 ms，且只有 step 模式下才前进。
  // 帧内多次读取返回同一值；所有按 dt 累加的动画都变成按帧数确定。
  const V = P.vclock = { t: 0, stepsLeft: 0 };
  performance.now = () => V.t;
  const raf0 = window.requestAnimationFrame.bind(window);
  const tick = () => { if (V.stepsLeft > 0) { V.t += 1000 / 60; V.stepsLeft--; } raf0(tick); };
  raf0(tick);` : ''}
  const td = HTMLCanvasElement.prototype.toDataURL;
  HTMLCanvasElement.prototype.toDataURL = function (...a) { inc('toDataURL'); inc('toDataURLPixels', this.width * this.height); return td.apply(this, a); };
  wrap(HTMLCanvasElement.prototype, 'toBlob', 'toBlob');
  wrap(CanvasRenderingContext2D.prototype, 'getImageData', 'getImageData');
  const gc = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...a) { inc('getContext:' + type); return gc.call(this, type, ...a); };
  for (const name of ['AudioContext', 'webkitAudioContext', 'OfflineAudioContext']) {
    const AC = window[name]; if (!AC) continue;
    window[name] = class extends AC { constructor(...a) { super(...a); inc(name); } };
  }
  const cib = window.createImageBitmap; if (cib) window.createImageBitmap = function (...a) { inc('createImageBitmap'); return cib.apply(this, a); };
  if (window.GPUDevice) {
    wrap(GPUDevice.prototype, 'createRenderPipeline', 'createRenderPipeline(sync)');
    wrap(GPUDevice.prototype, 'createRenderPipelineAsync', 'createRenderPipelineAsync');
    wrap(GPUDevice.prototype, 'createComputePipeline', 'createComputePipeline(sync)');
    wrap(GPUDevice.prototype, 'createComputePipelineAsync', 'createComputePipelineAsync');
    wrap(GPUDevice.prototype, 'createShaderModule', 'createShaderModule');
    wrap(GPUDevice.prototype, 'createBindGroup', 'createBindGroup');
    wrap(GPUDevice.prototype, 'createBuffer', 'createBuffer');
    wrap(GPUDevice.prototype, 'createSampler', 'createSampler');
    wrap(GPUDevice.prototype, 'createTexture', 'createTexture', function (a) {
      const d = a[0] || {}; const s = d.size || []; const w = s.width ?? s[0] ?? 1, h = s.height ?? s[1] ?? 1, l = s.depthOrArrayLayers ?? s[2] ?? 1;
      P.textures.push([w, h, l, d.format, d.mipLevelCount || 1, d.sampleCount || 1]);
    });
    wrap(GPUQueue.prototype, 'submit', 'submit');
    wrap(GPUQueue.prototype, 'writeBuffer', 'writeBuffer');
    wrap(GPUQueue.prototype, 'writeTexture', 'writeTexture');
    wrap(GPUQueue.prototype, 'copyExternalImageToTexture', 'copyExternalImageToTexture');
    wrap(GPUCommandEncoder.prototype, 'beginRenderPass', 'beginRenderPass');
    wrap(GPUCommandEncoder.prototype, 'beginComputePass', 'beginComputePass');
    wrap(GPURenderPassEncoder.prototype, 'draw', 'draw');
    wrap(GPURenderPassEncoder.prototype, 'drawIndexed', 'drawIndexed');
    wrap(GPURenderPassEncoder.prototype, 'drawIndirect', 'drawIndirect');
    wrap(GPURenderPassEncoder.prototype, 'drawIndexedIndirect', 'drawIndexedIndirect');
    wrap(GPURenderPassEncoder.prototype, 'setPipeline', 'setPipeline');
    wrap(GPURenderPassEncoder.prototype, 'setBindGroup', 'setBindGroup');
    wrap(GPUComputePassEncoder.prototype, 'dispatchWorkgroups', 'dispatchWorkgroups');
  }
  // 就绪判据与仓内 measure-scene.cjs 相同；在页面里逐帧检查，就绪那一帧立刻快照，避免主进程轮询的时差。
  const raf1 = window.requestAnimationFrame.bind(window);
  const watch = () => {
    P.frames++;
    if (P.readyAt === null && ${READY}) { P.readyAt = realNow(); P.readyFrame = P.frames; P.preReady = P.snap(); P.preReadyTextures = P.textures.length; return; }
    raf1(watch);
  };
  raf1(watch);
})();`;
}

async function launch({ width = 1366, height = 768, sessionDir, attachDebugger = true }) {
  const { app, BrowserWindow } = require('electron');
  const base = sessionDir || process.env.NC_PERF_SESSION_DIR || process.env.AB_SESSION_DIR || os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const session = fs.mkdtempSync(path.join(base, 'nc-perf-'));
  app.setPath('userData', session);
  for (const flag of ['mute-audio', 'disable-backgrounding-occluded-windows', 'disable-renderer-backgrounding']) app.commandLine.appendSwitch(flag);
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  await app.whenReady();
  const win = new BrowserWindow({ width, height, useContentSize: true, show: false, frame: false,
    webPreferences: { backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const errors = [];
  wc.on('console-message', event => { if (event.level === 'error') errors.push(String(event.message).slice(0, 300)); });
  win.setBounds({ x: -4500, y: 0, width, height });
  win.showInactive();
  // 先导航一次 about:blank，否则 debugger 命令会一直挂起。
  await win.loadURL('about:blank');
  const dbg = wc.debugger;
  if (attachDebugger) {
    dbg.attach('1.3');
    await dbg.sendCommand('Page.enable');
  }
  const cleanup = () => { try { fs.rmSync(session, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Electron 退出前可能仍占用，留给系统临时目录清理 */ } };
  return { app, win, wc, dbg, errors, session, cleanup,
    js: source => wc.executeJavaScript(source),
    sleep: ms => new Promise(r => setTimeout(r, ms)) };
}

// 拦截城市钟接口，返回固定钟点与天气的钟表。getPin() 每次请求时取当前设定，便于中途换钟点。
async function interceptClock(dbg, getPin) {
  const hits = [];
  await dbg.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*/api/v4/gai/v5/worlds/*/clock*', requestStage: 'Response' }] });
  dbg.on('message', async (_e, method, p) => {
    if (method !== 'Fetch.requestPaused') return;
    try {
      const { body, base64Encoded } = await dbg.sendCommand('Fetch.getResponseBody', { requestId: p.requestId });
      const text = base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body;
      const pin = getPin();
      const pinned = JSON.stringify(pinClockTable(JSON.parse(text), pin.hour, pin.weather));
      const headers = (p.responseHeaders || []).filter(h => !/^(content-length|content-encoding|etag)$/i.test(h.name));
      await dbg.sendCommand('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: p.responseStatusCode || 200, responseHeaders: headers, body: Buffer.from(pinned).toString('base64') });
      hits.push({ ...pin, ok: true });
    } catch (error) {
      hits.push({ ok: false, error: error.message });
      try { await dbg.sendCommand('Fetch.continueRequest', { requestId: p.requestId }); } catch { /* 请求已结束 */ }
    }
  });
  return hits;
}

async function waitReady(ctx, timeoutMs) {
  const start = Date.now();
  while (!await ctx.js('window.__ncPerf && window.__ncPerf.readyAt !== null')) {
    if (Date.now() - start > timeoutMs) throw Error(`World did not finish loading within ${timeoutMs} ms`);
    await ctx.sleep(100);
  }
  return Date.now() - start;
}

// 等 n 个 rAF（页面内）
const frames = (ctx, n) => ctx.js(`new Promise(r => { let i = 0; const f = () => (++i >= ${n} ? r(i) : requestAnimationFrame(f)); requestAnimationFrame(f); })`);

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');

function stats(values) {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b);
  const q = p => s[Math.min(s.length - 1, Math.max(0, Math.ceil(s.length * p) - 1))];
  return { n: s.length, min: s[0], median: q(0.5), max: s[s.length - 1], mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2) };
}

function main(run, timeoutMs) {
  if (!(process.type === 'browser' && process.versions.electron)) {
    console.error('Run this file with the Electron executable, e.g. "$ELECTRON" ' + path.relative(process.cwd(), require.main.filename) + ' --port 8795');
    process.exitCode = 2;
    return;
  }
  for (const stream of [process.stdout, process.stderr]) stream.on('error', error => { if (error.code !== 'EPIPE') throw error; });
  const { app } = require('electron');
  const fail = error => { console.error('FAIL ' + (error.stack || error.message)); app.exit(1); };
  setTimeout(() => fail(Error(`Run timed out after ${timeoutMs} ms`)), timeoutMs).unref();
  run().then(() => app.exit(0), fail);
}

module.exports = { REPO, READY, parseArgs, gitInfo, pinClockTable, earlyScript, launch, interceptClock, waitReady, frames, sha256, stats, main };
