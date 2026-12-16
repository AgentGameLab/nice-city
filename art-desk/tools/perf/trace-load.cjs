// 冷加载的 Chromium trace，按线程汇总各事件名的自身耗时。
//   "$ELECTRON" art-desk/tools/perf/trace-load.cjs --port 8795 --quality high [--out .tmp/perf/trace-high]
// 输出目录：load-trace.json（可拖进 DevTools / Perfetto）、trace-summary.json。
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib.cjs');

const SPEC = {
  port: { required: true, type: 'number' }, quality: { default: 'high' }, out: { default: '' },
  'session-dir': { default: '' },
};

function summarise(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const events = raw.traceEvents || raw;
  const names = new Map(), procs = new Map(), byThread = new Map();
  for (const e of events) {
    if (e.ph === 'M' && e.name === 'thread_name') names.set(e.pid + ':' + e.tid, e.args.name);
    if (e.ph === 'M' && e.name === 'process_name') procs.set(e.pid, e.args.name);
  }
  for (const e of events) {
    if (e.ph !== 'X' || !e.dur) continue;
    const k = e.pid + ':' + e.tid;
    if (!byThread.has(k)) byThread.set(k, []);
    byThread.get(k).push(e);
  }
  const out = [];
  for (const [k, list] of byThread) {
    list.sort((a, b) => a.ts - b.ts || b.dur - a.dur);
    const self = new Map(), stack = [], child = new Map();
    let total = 0;
    for (const e of list) {
      while (stack.length && stack[stack.length - 1].end <= e.ts) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) child.set(parent.e, (child.get(parent.e) || 0) + Math.min(e.dur, parent.end - e.ts));
      else total += e.dur;
      stack.push({ end: e.ts + e.dur, e });
    }
    for (const e of list) {
      let name = e.name;
      if (/^(FunctionCall|EvaluateScript|v8\.compile|V8\.CompileCode|v8\.compileModule|v8\.evaluateModule)$/.test(name)) {
        const d = e.args?.data || {};
        const url = (d.url || d.fileName || '').split('/').pop().split('?')[0];
        if (url) name += ' ' + url;
      }
      self.set(name, (self.get(name) || 0) + Math.max(0, e.dur - (child.get(e) || 0)));
    }
    const [pid, tid] = k.split(':');
    out.push({ thread: (procs.get(+pid) || pid) + ' / ' + (names.get(k) || tid), totalMs: +(total / 1000).toFixed(0),
      top: [...self].sort((a, b) => b[1] - a[1]).slice(0, 28).map(([n, us]) => [+(us / 1000).toFixed(0), n]) });
  }
  return out.filter(t => t.totalMs > 300).sort((a, b) => b.totalMs - a.totalMs).slice(0, 8);
}

async function run() {
  const { contentTracing } = require('electron');
  const a = L.parseArgs(process.argv.slice(2), SPEC);
  const out = path.resolve(a.out || path.join(L.REPO, '.tmp', 'perf', `trace-${a.quality}-${Date.now()}`));
  fs.mkdirSync(out, { recursive: true });
  // 不挂 CDP debugger：实测挂着 debugger 时 contentTracing.startRecording 不返回。所以这里也不钉城市钟。
  const ctx = await L.launch({ sessionDir: a['session-dir'] || undefined, attachDebugger: false });
  try {
    console.log('[trace] window ready, starting trace');
    await contentTracing.startRecording({ included_categories: ['devtools.timeline', 'v8', 'v8.execute', 'blink', 'loading', 'gpu', 'toplevel', 'disabled-by-default-v8.compile', 'disabled-by-default-devtools.timeline'] });
    const t0 = Date.now();
    const log = m => console.log(`[trace ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
    log('recording');
    const start = Date.now();
    ctx.win.loadURL(`http://127.0.0.1:${a.port}/?quality=${a.quality}`).catch(error => log('loadURL: ' + error.message));
    while (!await ctx.js(L.READY)) { if (Date.now() - start > 240000) throw Error('World did not finish loading'); await ctx.sleep(100); }
    const readyMs = Date.now() - start;
    log('ready ' + readyMs + ' ms, stopping trace');
    const file = await contentTracing.stopRecording(path.join(out, 'load-trace.json'));
    log('trace written ' + (fs.statSync(file).size / 1048576).toFixed(0) + ' MB, summarising');
    const threads = summarise(file);
    fs.writeFileSync(path.join(out, 'trace-summary.json'), JSON.stringify({ git: L.gitInfo(), readyMs, threads }, null, 1), 'utf8');
    console.log('RESULT ' + JSON.stringify({ out, readyMs, traceMB: +(fs.statSync(file).size / 1048576).toFixed(0), topThread: threads[0] && { thread: threads[0].thread, totalMs: threads[0].totalMs } }));
  } finally {
    try { if (ctx.dbg.isAttached()) ctx.dbg.detach(); } catch { /* 已断开 */ }
    ctx.win.destroy();
    ctx.cleanup();
  }
}

module.exports = { summarise };
if (process.type === 'browser') L.main(run, 600000);
