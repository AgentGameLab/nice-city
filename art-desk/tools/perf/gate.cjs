// 无用功闸门：一次运行输出一个 JSON，记录加载期与稳态的 Web API 计数、网络、模式切换与场景规模。
// 用 Electron 运行（仓里没有 electron 依赖，可执行文件路径自行提供）：
//   "$ELECTRON" art-desk/tools/perf/gate.cjs --port 8795 --quality high --out .tmp/perf/gate-high.json
// 不模拟任何用户输入：切模式走页面暴露的 window.artDesk.playMode.setMode。
// 城市钟点与天气钉死（默认 12 点、晴），Math.random 固定种子，均从页面外部注入，不改源码。
// 计数与机器负载无关，可以跨运行比较；毫秒字段只作参考（机器忙时不可信）。
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib.cjs');

const SPEC = {
  port: { required: true, type: 'number' },
  quality: { default: 'high' },
  out: { default: '' },
  hour: { default: 12, type: 'number' },
  weather: { default: 'clear' },
  seed: { default: '1' }, // 'none' 关闭固定种子
  settle: { default: 8000, type: 'number' }, // 就绪后等懒加载落地的毫秒数
  frames: { default: 240, type: 'number' }, // 每个稳态窗口的帧数
  'switch-frames': { default: 60, type: 'number' },
  'ready-timeout': { default: 240000, type: 'number' },
  width: { default: 1366, type: 'number' },
  height: { default: 768, type: 'number' },
  'session-dir': { default: '' },
  shadows: { default: '' }, // 'always' | 'ondemand'：加 URL 参数 ?shadows=，用于阴影调度器的回滚对比；默认不加
};

// 在页面里挂到 renderer.info.reset 上：three 每个动画帧开头调用一次，正好切出「一帧的工作」。
const INSTALL_FRAME_HOOK = `(() => {
  const P = window.__ncPerf; const info = window.__desk.renderer.info;
  if (P.frameHook) return 'already';
  const orig = info.reset;
  // scene.updateMatrixWorld 根调用计数：挂在 scene 实例上，子节点递归调用的是各自的方法，不计入。
  const sc = window.artDesk.scene; const umw = sc.updateMatrixWorld; P.umw = 0;
  sc.updateMatrixWorld = function (...a) { P.umw++; return umw.apply(this, a); };
  let prev = P.snap(), prevT = P.realNow(), prevUmw = 0;
  // 阴影调度器统计（render/shadow-scheduler.js）：reset 发生在下一帧开头，last 正好是刚结束的那一帧。没有调度器的版本记 -1。
  const SH = window.artDesk.shadows;
  const d = (a, b, k) => (a[k] || 0) - (b[k] || 0);
  info.reset = function (...args) {
    const now = P.snap(), t = P.realNow();
    if (P.frameLog) P.frameLog.push({
      ms: +(t - prevT).toFixed(2),
      draws: d(now, prev, 'draw') + d(now, prev, 'drawIndexed') + d(now, prev, 'drawIndirect') + d(now, prev, 'drawIndexedIndirect'),
      passes: d(now, prev, 'beginRenderPass'), computePasses: d(now, prev, 'beginComputePass'), submits: d(now, prev, 'submit'),
      pipelinesSync: d(now, prev, 'createRenderPipeline(sync)'), pipelinesAsync: d(now, prev, 'createRenderPipelineAsync'),
      writeBuffer: d(now, prev, 'writeBuffer'), setBindGroup: d(now, prev, 'setBindGroup'), createBindGroup: d(now, prev, 'createBindGroup'),
      createTexture: d(now, prev, 'createTexture'), createBuffer: d(now, prev, 'createBuffer'),
      infoDrawCalls: this.render.drawCalls, infoTriangles: this.render.triangles, infoPoints: this.render.points, infoLines: this.render.lines,
      renderCalls: this.render.frameCalls, computeCalls: this.compute.frameCalls,
      sceneUpdateMatrixWorld: P.umw - prevUmw,
      shadowMaps: SH ? SH.last.maps : -1, shadowPasses: SH ? SH.last.passes : -1,
    });
    prev = now; prevT = t; prevUmw = P.umw;
    return orig.apply(this, args);
  };
  P.frameHook = true;
  return 'installed';
})()`;

const collect = n => `(async () => {
  const P = window.__ncPerf; P.frameLog = [];
  await new Promise(r => { let i = 0; const f = () => (++i > ${n} ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
  const log = P.frameLog; P.frameLog = null; return log.slice(0, ${n});
})()`;

// 切模式与采样在同一次页面调用里完成，避免主进程往返的时差进入第一帧。
const switchMode = (mode, n) => `(async () => {
  const P = window.__ncPerf; const before = P.snap(); P.frameLog = [];
  window.artDesk.playMode.setMode(${JSON.stringify(mode)});
  await new Promise(r => { let i = 0; const f = () => (++i > ${n} ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
  const log = P.frameLog.slice(0, ${n}); P.frameLog = null; const after = P.snap();
  const delta = {}; for (const k of Object.keys(after)) { const v = after[k] - (before[k] || 0); if (v) delta[k] = v; }
  return { mode: window.artDesk.playMode.getMode(), log, delta };
})()`;

const SCENE_COUNTS = `(() => {
  const scene = window.artDesk.scene;
  let objects = 0, matrixAutoUpdate = 0, matrixWorldAutoUpdate = 0, visible = 0, meshes = 0, instancedMeshes = 0, instances = 0, skinned = 0, points = 0, lines = 0, sprites = 0, lights = 0, shadowLights = 0, castShadow = 0;
  const materials = new Set(), geometries = new Set(), lightTypes = {}, materialTypes = {};
  scene.traverse(o => {
    objects++; if (o.matrixAutoUpdate) matrixAutoUpdate++; if (o.matrixWorldAutoUpdate) matrixWorldAutoUpdate++; if (o.visible) visible++;
    if (o.isMesh) { meshes++; if (o.isInstancedMesh) { instancedMeshes++; instances += o.count; } if (o.isSkinnedMesh) skinned++; if (o.castShadow) castShadow++; }
    if (o.isPoints) points++; if (o.isLine) lines++; if (o.isSprite) sprites++;
    if (o.geometry) geometries.add(o.geometry);
    if (o.material) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m) materials.add(m);
    if (o.isLight) { lights++; lightTypes[o.type] = (lightTypes[o.type] || 0) + 1; if (o.castShadow) shadowLights++; }
  });
  for (const m of materials) materialTypes[m.type] = (materialTypes[m.type] || 0) + 1;
  return { objects, visible, matrixAutoUpdate, matrixWorldAutoUpdate, meshes, instancedMeshes, instances, skinned, points, lines, sprites,
    castShadow, lights, shadowLights, lightTypes, materials: materials.size, materialTypes, geometries: geometries.size, nodes: window.artDesk.runtime.nodes.size };
})()`;

const SHADOW_STATS = `(() => { const s = window.artDesk.shadows; return s ? s.stats() : null; })()`;

const MEMORY = `(() => { const m = window.__desk.renderer.info.memory; return { ...m }; })()`;

const META = `(async () => {
  const r = window.__desk.renderer; const q = window.artDesk.getQuality(); const s = window.artDesk.stats();
  const script = document.querySelector('script[src*="/dist/desk."]');
  let bundle = null;
  if (script) {
    const res = await fetch(script.src, { cache: 'force-cache' });
    const buf = await res.arrayBuffer(); const text = new TextDecoder().decode(buf);
    const lines = text.split('\\n').length;
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), b => b.toString(16).padStart(2, '0')).join('');
    bundle = { url: new URL(script.src).pathname, bytes: buf.byteLength, lines, avgLineLength: Math.round(buf.byteLength / lines), minified: buf.byteLength / lines > 500, sha256: hash };
  }
  return { qualityRequested: q.requested, qualityActive: q.active, qualityReason: q.reason, backend: q.backend,
    innerSize: [innerWidth, innerHeight], devicePixelRatio, rendererPixelRatio: r.getPixelRatio(), canvas: [r.domElement.width, r.domElement.height],
    cityClock: s.cityClock, mode: window.artDesk.playMode.getMode(), bundle, userAgent: navigator.userAgent };
})()`;

function summarize(log) {
  const keys = Object.keys(log[0] || {});
  const out = {};
  for (const k of keys) out[k] = L.stats(log.map(r => r[k]));
  return out;
}

function switchSummary(res) {
  const ms = res.log.map(r => r.ms);
  return { mode: res.mode, frames: res.log.length,
    maxFrameMs: Math.max(...ms), sumFrameMs: +ms.reduce((a, b) => a + b, 0).toFixed(1),
    pipelinesSync: res.delta['createRenderPipeline(sync)'] || 0, pipelinesAsync: res.delta.createRenderPipelineAsync || 0,
    shaderModules: res.delta.createShaderModule || 0, textures: res.delta.createTexture || 0,
    perFrame: summarize(res.log), counterDelta: res.delta };
}

const BPP = f => /32float/.test(f) ? (/rgba/.test(f) ? 16 : /rg/.test(f) ? 8 : 4) : /16float/.test(f) ? (/rgba/.test(f) ? 8 : /rg/.test(f) ? 4 : 2)
  : /^r8/.test(f) ? 1 : /^rg8/.test(f) ? 2 : /depth32float-stencil8/.test(f) ? 5 : /bc\d|etc|astc/.test(f) ? 1 : 4;
function textureSummary(rows) {
  let bytes = 0;
  for (const [w, h, l, f, mips, samples] of rows) bytes += w * h * l * BPP(String(f)) * samples * (mips > 1 ? 4 / 3 : 1);
  return { count: rows.length, estimatedMB: +(bytes / 1048576).toFixed(1) };
}

async function run() {
  const a = L.parseArgs(process.argv.slice(2), SPEC);
  if (!['high', 'medium', 'low'].includes(a.quality)) throw Error('--quality must be high, medium or low');
  const out = path.resolve(a.out || path.join(L.REPO, '.tmp', 'perf', `gate-${a.quality}-${Date.now()}.json`));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const t0 = Date.now();
  const log = m => console.log(`[gate ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);

  const ctx = await L.launch({ width: a.width, height: a.height, sessionDir: a['session-dir'] || undefined });
  try {
    const { dbg, js } = ctx;
    // 网络：CDP 事件按 requestId 记录；重定向会产生同一 requestId 的第二次 requestWillBeSent，按两次请求计。
    const reqs = [];
    const byId = new Map();
    let recording = true;
    dbg.on('message', (_e, method, p) => {
      if (!recording) return;
      if (method === 'Network.requestWillBeSent') {
        if (/^(data|blob):/.test(p.request.url)) return;
        const r = { url: p.request.url, method: p.request.method, type: p.type || 'Other', wallMs: p.wallTime * 1000, wire: 0, body: 0, status: null, fromCache: null, failed: null };
        reqs.push(r); byId.set(p.requestId, r);
      } else if (method === 'Network.responseReceived') {
        const r = byId.get(p.requestId); if (r) { r.status = p.response.status; r.fromCache = p.response.fromDiskCache ? 'disk' : p.response.fromServiceWorker ? 'sw' : r.fromCache; r.type = p.type || r.type; }
      } else if (method === 'Network.requestServedFromCache') {
        const r = byId.get(p.requestId); if (r) r.fromCache = 'memory';
      } else if (method === 'Network.dataReceived') {
        const r = byId.get(p.requestId); if (r) r.body += p.dataLength;
      } else if (method === 'Network.loadingFinished') {
        const r = byId.get(p.requestId); if (r) r.wire = p.encodedDataLength;
      } else if (method === 'Network.loadingFailed') {
        const r = byId.get(p.requestId); if (r) r.failed = p.errorText;
      }
    });
    await dbg.sendCommand('Network.enable');
    const pin = { hour: a.hour, weather: a.weather };
    const clockHits = await L.interceptClock(dbg, () => pin);
    const seed = a.seed === 'none' ? null : Number(a.seed);
    await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: L.earlyScript({ seed }) });
    if (a.shadows && !['always', 'ondemand'].includes(a.shadows)) throw Error('--shadows must be always or ondemand');
    const url = `http://127.0.0.1:${a.port}/?quality=${a.quality}${a.shadows ? '&shadows=' + a.shadows : ''}`;
    log('loading ' + url);
    ctx.win.loadURL(url).catch(error => log('loadURL: ' + error.message));
    const readyWallMs = await L.waitReady(ctx, a['ready-timeout']);
    const ready = await js('(() => { const P = window.__ncPerf; return { readyAt: P.readyAt, readyFrame: P.readyFrame, preReady: P.preReady, preReadyTextures: P.textures.slice(0, P.preReadyTextures), timeOrigin: performance.timeOrigin }; })()');
    const readyEpochMs = ready.timeOrigin + ready.readyAt;
    log(`ready after ${readyWallMs} ms (page ${Math.round(ready.readyAt)} ms, frame ${ready.readyFrame})`);
    await ctx.sleep(a.settle);

    const meta0 = await js('({ q: window.artDesk.getQuality(), mode: window.artDesk.playMode.getMode() })');
    if (meta0.q.active !== a.quality) throw Error(`Active quality ${meta0.q.active} differs from requested ${a.quality}`);
    log('installed frame hook: ' + await js(INSTALL_FRAME_HOOK));

    const report = { tool: 'nc-perf-gate', version: 1 };
    report.steady = {};
    if (meta0.mode !== 'walk') { await js(`window.artDesk.playMode.setMode('walk')`); await L.frames(ctx, 120); }
    report.startMode = meta0.mode;
    // 步行静止
    const walk = await js(collect(a.frames));
    report.steady.walk = { perFrame: summarize(walk), memory: await js(MEMORY), shadows: await js(SHADOW_STATS) };
    log('walk steady ' + JSON.stringify({ draws: report.steady.walk.perFrame.draws, passes: report.steady.walk.perFrame.passes }));
    // 步行 → 建造
    const toBuild = await js(switchMode('build', a['switch-frames']));
    report.switch = { walkToBuild: switchSummary(toBuild) };
    await L.frames(ctx, 120);
    const build = await js(collect(a.frames));
    report.steady.build = { perFrame: summarize(build), memory: await js(MEMORY), shadows: await js(SHADOW_STATS) };
    log('build steady ' + JSON.stringify({ draws: report.steady.build.perFrame.draws, passes: report.steady.build.perFrame.passes }));
    report.scene = await js(SCENE_COUNTS);
    // 建造 → 步行
    const toWalk = await js(switchMode('walk', a['switch-frames']));
    report.switch.buildToWalk = switchSummary(toWalk);
    log('switches ' + JSON.stringify({ w2b: report.switch.walkToBuild.pipelinesSync, b2w: report.switch.buildToWalk.pipelinesSync }));

    const end = await js('(() => { const P = window.__ncPerf; return { counters: P.snap(), textures: P.textures }; })()');
    recording = false;
    const meta = await js(META);

    const pre = ready.preReady;
    report.beforeReady = {
      toDataURL: pre.toDataURL || 0, toDataURLPixels: pre.toDataURLPixels || 0,
      audioContext: (pre.AudioContext || 0) + (pre.webkitAudioContext || 0), offlineAudioContext: pre.OfflineAudioContext || 0,
      submit: pre.submit || 0, beginRenderPass: pre.beginRenderPass || 0,
      createRenderPipelineSync: pre['createRenderPipeline(sync)'] || 0, createRenderPipelineAsync: pre.createRenderPipelineAsync || 0,
      createShaderModule: pre.createShaderModule || 0, createTexture: pre.createTexture || 0,
      textures: textureSummary(ready.preReadyTextures), frames: ready.readyFrame,
      counters: pre,
    };
    report.wholeRun = { counters: end.counters, textures: textureSummary(end.textures),
      audioContext: (end.counters.AudioContext || 0) + (end.counters.webkitAudioContext || 0) };

    const strip = u => u.replace(`http://127.0.0.1:${a.port}`, '');
    const summarizeNet = list => {
      const byType = {}, counts = new Map();
      for (const r of list) {
        const t = byType[r.type] ||= { requests: 0, wireBytes: 0, bodyBytes: 0 };
        t.requests++; t.wireBytes += r.wire; t.bodyBytes += r.body;
        const k = r.method + ' ' + strip(r.url); counts.set(k, (counts.get(k) || 0) + 1);
      }
      const duplicates = [...counts].filter(([, n]) => n > 1).map(([url, n]) => ({ url, n })).sort((x, y) => y.n - x.n || x.url.localeCompare(y.url));
      return { requests: list.length, wireBytes: list.reduce((s, r) => s + r.wire, 0), bodyBytes: list.reduce((s, r) => s + r.body, 0),
        fromCache: list.filter(r => r.fromCache).length, failed: list.filter(r => r.failed).map(r => ({ url: strip(r.url), error: r.failed })),
        duplicates, byType };
    };
    report.network = {
      beforeReady: summarizeNet(reqs.filter(r => r.wallMs <= readyEpochMs)),
      wholeRun: summarizeNet(reqs),
      requests: reqs.map(r => ({ url: strip(r.url), method: r.method, type: r.type, status: r.status, wire: r.wire, body: r.body, cache: r.fromCache, beforeReady: r.wallMs <= readyEpochMs })),
    };
    report.meta = { at: new Date().toISOString(), git: L.gitInfo(), quality: a.quality, url: strip(url), window: [a.width, a.height],
      electron: process.versions.electron, chrome: process.versions.chrome, readyWallMs, readyPageMs: Math.round(ready.readyAt),
      pinnedClock: pin, clockIntercepts: clockHits, seed, settleMs: a.settle, steadyFrames: a.frames, switchFrames: a['switch-frames'], ...meta,
      consoleErrors: ctx.errors.slice(0, 20) };
    if (meta.qualityActive !== a.quality) throw Error(`Quality changed during run: ${meta.qualityActive}`);
    fs.writeFileSync(out, JSON.stringify(report, null, 1), 'utf8');
    const brief = {
      out, commit: report.meta.git.commit, readyWallMs,
      beforeReady: Object.fromEntries(Object.entries(report.beforeReady).filter(([k]) => !['counters', 'textures'].includes(k))),
      net: { requests: report.network.wholeRun.requests, duplicates: report.network.wholeRun.duplicates.length, wireBytes: report.network.wholeRun.wireBytes },
      walk: { draws: report.steady.walk.perFrame.draws.median, passes: report.steady.walk.perFrame.passes.median, submits: report.steady.walk.perFrame.submits.median, tris: report.steady.walk.perFrame.infoTriangles.median },
      build: { draws: report.steady.build.perFrame.draws.median, passes: report.steady.build.perFrame.passes.median, submits: report.steady.build.perFrame.submits.median, tris: report.steady.build.perFrame.infoTriangles.median },
      switch: { w2b: [report.switch.walkToBuild.maxFrameMs, report.switch.walkToBuild.pipelinesSync], b2w: [report.switch.buildToWalk.maxFrameMs, report.switch.buildToWalk.pipelinesSync] },
      scene: { objects: report.scene.objects, autoUpd: report.scene.matrixAutoUpdate, meshes: report.scene.meshes, materials: report.scene.materials, lights: report.scene.lights },
    };
    console.log('RESULT ' + JSON.stringify(brief));
  } finally {
    try { ctx.dbg.detach(); } catch { /* 已断开 */ }
    ctx.win.destroy();
    ctx.cleanup();
  }
}

L.main(run, 600000);
