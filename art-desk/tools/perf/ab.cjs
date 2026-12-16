// 稳态帧节奏与运行时开关实验（上限探针，不是修复）。
//   "$ELECTRON" art-desk/tools/perf/ab.cjs --port 8795 --quality high --mode walk [--experiments] [--reload] [--out .tmp/perf/ab.json]
// 环境变量：AB_THROTTLE=4 开 CPU 限速；AB_UNLOCK=1 关垂直同步与帧率上限。
// 1) 冷加载时间线（阶段、网络、长任务） 2) 可选同会话热重载 3) 稳态帧间隔、draw/pass/三角形 4) 可选开关实验。
// 毫秒数受机器负载影响，只在同一次运行内前后比较。
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib.cjs');

const SPEC = {
  port: { required: true, type: 'number' }, quality: { default: 'high' }, out: { default: '' }, mode: { default: 'walk' },
  width: { default: 1366, type: 'number' }, height: { default: 768, type: 'number' },
  experiments: { default: false, type: 'bool' }, reload: { default: false, type: 'bool' }, frames: { default: 360, type: 'number' },
  hour: { default: 12, type: 'number' }, weather: { default: 'clear' }, 'session-dir': { default: '' },
};

const summary = values => {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b);
  const p = q => +s[Math.max(0, Math.ceil(s.length * q) - 1)].toFixed(2);
  return { n: s.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1), mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2) };
};

const EARLY = `(() => {
  const P = window.__perfProbe = { long: [], stages: [] };
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) P.long.push([+e.startTime.toFixed(0), +e.duration.toFixed(0)]); }).observe({ type: 'longtask', buffered: true }); } catch {}
  let last = '';
  const iv = setInterval(() => {
    const el = document.getElementById('nc-pl-stage'); if (!el) return;
    const pre = document.getElementById('nc-preloader');
    const t = el.textContent + '|' + (document.getElementById('nc-pl-pct')?.textContent || '') + '|' + (pre.hidden ? 'hidden' : pre.className);
    if (t !== last) { last = t; P.stages.push([+performance.now().toFixed(0), t]); }
    if (pre.hidden) clearInterval(iv);
  }, 8);
})();`;

const FRAMES = n => `(async () => {
  const raf = () => new Promise(r => requestAnimationFrame(() => r(performance.now())));
  const out = []; let last = await raf();
  for (let i = 0; i < ${n}; i++) { const now = await raf(); out.push(+(now - last).toFixed(2)); last = now; }
  const info = window.__desk.renderer.info;
  return { frames: out, drawCalls: info.render.drawCalls, renderCalls: info.render.frameCalls, tris: info.render.triangles };
})()`;

// 只在运行时关掉某类工作，会改变画面（例如阴影冻结），只用来估上限。
const EXPERIMENTS = {
  freezeShadows: `(() => { let n = 0; window.artDesk.scene.traverse(o => { if (!o.isLight || !o.shadow) return; o.shadow.autoUpdate = false; n++;
    for (const l of o.shadow.shadowNode?.lights || []) { l.shadow.autoUpdate = false; n++; } }); return n; })()`,
  staticMatrices: `(() => { let n = 0; window.artDesk.runtime.root.updateMatrixWorld(true);
    window.artDesk.runtime.root.traverse(o => { if (o.isSkinnedMesh || o.isBone) return; o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false; n++; }); return n; })()`,
};

async function run() {
  const a = L.parseArgs(process.argv.slice(2), SPEC);
  const out = path.resolve(a.out || path.join(L.REPO, '.tmp', 'perf', `ab-${a.quality}-${a.mode}-${Date.now()}.json`));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (process.env.AB_UNLOCK === '1') { const { app } = require('electron'); app.commandLine.appendSwitch('disable-frame-rate-limit'); app.commandLine.appendSwitch('disable-gpu-vsync'); }
  const ctx = await L.launch({ width: a.width, height: a.height, sessionDir: a['session-dir'] || undefined });
  try {
    const { dbg, js } = ctx;
    await dbg.sendCommand('Network.enable');
    await L.interceptClock(dbg, () => ({ hour: a.hour, weather: a.weather }));
    await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: EARLY });
    let net = new Map();
    dbg.on('message', (_e, method, p) => {
      if (method === 'Network.requestWillBeSent') net.set(p.requestId, { url: p.request.url, start: p.timestamp, type: p.type });
      if (method === 'Network.responseReceived') { const r = net.get(p.requestId); if (r) { r.status = p.response.status; r.fromCache = !!p.response.fromDiskCache; } }
      if (method === 'Network.loadingFinished') { const r = net.get(p.requestId); if (r) { r.end = p.timestamp; r.wire = p.encodedDataLength; } }
    });
    const url = `http://127.0.0.1:${a.port}/?quality=${a.quality}`;
    const loadOnce = async () => {
      net = new Map();
      const start = Date.now();
      await ctx.win.loadURL(url);
      const loadEventMs = Date.now() - start;
      while (!await js(L.READY)) { if (Date.now() - start > 240000) throw Error('World did not finish loading'); await ctx.sleep(50); }
      const readyMs = Date.now() - start;
      const probe = await js(`(() => { const P = window.__perfProbe; const nav = performance.getEntriesByType('navigation')[0];
        return { long: P.long, stages: P.stages, nav: nav && { responseEnd: +nav.responseEnd.toFixed(0), dcl: +nav.domContentLoadedEventEnd.toFixed(0), load: +nav.loadEventEnd.toFixed(0) },
          heapMB: performance.memory && +(performance.memory.usedJSHeapSize / 1048576).toFixed(0) }; })()`);
      const all = [...net.values()];
      const t0 = Math.min(...all.map(r => r.start));
      const reqs = all.map(r => ({ url: r.url.replace(`http://127.0.0.1:${a.port}`, ''), type: r.type, status: r.status, cache: r.fromCache,
        startMs: +((r.start - t0) * 1000).toFixed(0), endMs: r.end ? +((r.end - t0) * 1000).toFixed(0) : null, wire: r.wire ?? null }));
      return { loadEventMs, readyMs, probe, requests: reqs.length, wireBytes: reqs.reduce((s, r) => s + (r.wire || 0), 0), reqs,
        longTaskMs: probe.long.reduce((s, b) => s + b[1], 0), longTaskMax: Math.max(0, ...probe.long.map(l => l[1])) };
    };
    const report = { at: new Date().toISOString(), git: L.gitInfo(), unlocked: process.env.AB_UNLOCK === '1', electron: process.versions.electron, quality: a.quality, mode: a.mode, size: [a.width, a.height] };
    report.cold = await loadOnce();
    console.log('[ab] cold ready ' + report.cold.readyMs);
    if (a.reload) { await ctx.sleep(1500); report.warm = await loadOnce(); console.log('[ab] warm ready ' + report.warm.readyMs); }
    await ctx.sleep(2500);
    if (process.env.AB_THROTTLE) { await dbg.sendCommand('Emulation.setCPUThrottlingRate', { rate: +process.env.AB_THROTTLE }); report.cpuThrottle = +process.env.AB_THROTTLE; }
    const t = Date.now();
    await js(`window.artDesk.playMode.setMode(${JSON.stringify(a.mode)})`);
    const warm = await js(FRAMES(90));
    report.modeSwitch = { wallMs: Date.now() - t, maxFrameMs: Math.max(...warm.frames) };
    const base = await js(FRAMES(a.frames));
    report.baseline = { raf: summary(base.frames), drawCalls: base.drawCalls, renderCalls: base.renderCalls, tris: base.tris };
    console.log('[ab] baseline ' + JSON.stringify(report.baseline));
    if (a.experiments) {
      report.experiments = [];
      for (const [name, code] of Object.entries(EXPERIMENTS)) {
        let applied;
        try { applied = await js(code); } catch (error) { applied = 'error: ' + error.message; }
        await js(FRAMES(40));
        const r = await js(FRAMES(a.frames));
        const row = { name, applied, raf: summary(r.frames), drawCalls: r.drawCalls, renderCalls: r.renderCalls, tris: r.tris };
        report.experiments.push(row);
        console.log('[ab] +' + name + ' ' + JSON.stringify(row));
      }
    }
    report.errors = ctx.errors;
    fs.writeFileSync(out, JSON.stringify(report, null, 1), 'utf8');
    console.log('RESULT ' + JSON.stringify({ out, cold: report.cold.readyMs, coldReq: report.cold.requests, warm: report.warm?.readyMs, switch: report.modeSwitch, raf: report.baseline.raf }));
  } finally {
    try { ctx.dbg.detach(); } catch { /* 已断开 */ }
    ctx.win.destroy();
    ctx.cleanup();
  }
}

L.main(run, 600000);
