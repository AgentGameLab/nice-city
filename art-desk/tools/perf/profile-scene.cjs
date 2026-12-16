// CPU profile：冷加载一份，每个模式的静止稳态一份（非 build 模式另录一段按住 W 行走）。
//   "$ELECTRON" art-desk/tools/perf/profile-scene.cjs --port 8795 --quality high [--modes build,walk,drive] [--out .tmp/perf/profile-high]
// 注意：行走那段用 sendInputEvent 模拟按键，这是唯一模拟用户输入的脚本；gate.cjs 不这么做。
// 输出目录：load.cpuprofile、steady-<mode>.cpuprofile、moving-<mode>.cpuprofile（可拖进 DevTools Performance）、report.json、view.png。
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib.cjs');

const SPEC = {
  port: { required: true, type: 'number' }, quality: { default: 'high' }, out: { default: '' }, modes: { default: 'build,walk,drive' },
  width: { default: 1366, type: 'number' }, height: { default: 768, type: 'number' }, hour: { default: 12, type: 'number' }, weather: { default: 'clear' },
  'session-dir': { default: '' },
};

function analyse(profile, { top = 45, treeMin = 0.025, treeDepth = 22 } = {}) {
  const nodes = new Map(profile.nodes.map(n => [n.id, { ...n, self: 0, total: 0 }]));
  const dt = profile.timeDeltas;
  for (let i = 0; i < profile.samples.length; i++) { const n = nodes.get(profile.samples[i]); if (n) n.self += (dt[i] || 0) / 1000; }
  const root = nodes.get(profile.nodes[0].id);
  const walk = n => { n.total = n.self; for (const id of n.children || []) n.total += walk(nodes.get(id)); return n.total; };
  walk(root);
  const wall = (profile.endTime - profile.startTime) / 1000;
  const key = n => `${n.callFrame.functionName || '(anonymous)'} @ ${(n.callFrame.url || '').split('/').slice(-2).join('/').split('?')[0]}:${n.callFrame.lineNumber + 1}`;
  const bySelf = new Map(), byFile = new Map();
  let idle = 0, gc = 0, program = 0;
  for (const n of nodes.values()) {
    const fn = n.callFrame.functionName;
    if (fn === '(idle)') { idle += n.self; continue; }
    if (fn === '(garbage collector)') gc += n.self;
    if (fn === '(program)') program += n.self;
    bySelf.set(key(n), (bySelf.get(key(n)) || 0) + n.self);
    const file = (n.callFrame.url || '(native)').split('/').slice(-2).join('/').split('?')[0] || '(native)';
    byFile.set(file, (byFile.get(file) || 0) + n.self);
  }
  const busy = wall - idle;
  const fmt = (m, limit) => [...m].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k, ms]) => ({ ms: +ms.toFixed(1), pct: +(100 * ms / busy).toFixed(1), fn: k }));
  const tree = [];
  const emit = (n, depth) => {
    if (depth > treeDepth) return;
    const kids = (n.children || []).map(id => nodes.get(id)).filter(c => c.total / busy >= treeMin && c.callFrame.functionName !== '(idle)').sort((a, b) => b.total - a.total);
    for (const c of kids) { tree.push(`${'  '.repeat(depth)}${(100 * c.total / busy).toFixed(1)}% ${c.total.toFixed(0)}ms (self ${c.self.toFixed(0)}) ${key(c)}`); emit(c, depth + 1); }
  };
  emit(root, 0);
  return { wallMs: +wall.toFixed(0), idleMs: +idle.toFixed(0), busyMs: +busy.toFixed(0), gcMs: +gc.toFixed(0), programMs: +program.toFixed(0), topSelf: fmt(bySelf, top), byFile: fmt(byFile, 25), tree };
}

const summary = values => {
  if (!values.length) return null;
  const s = values.slice().sort((a, b) => a - b);
  const p = q => +s[Math.max(0, Math.ceil(s.length * q) - 1)].toFixed(2);
  return { n: s.length, p50: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1), mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2) };
};

const sampleFrames = (js, n) => js(`(async () => {
  const raf = () => new Promise(r => requestAnimationFrame(() => r(performance.now())));
  const out = []; let last = await raf();
  for (let i = 0; i < ${n}; i++) { const now = await raf(); out.push(+(now - last).toFixed(2)); last = now; }
  const info = window.__desk.renderer.info;
  return { frames: out, stats: window.artDesk.stats(), info: { render: { ...info.render }, memory: { ...info.memory } }, cam: window.artDesk.camera.position.toArray().map(v => +v.toFixed(2)) };
})()`);

async function run() {
  const a = L.parseArgs(process.argv.slice(2), SPEC);
  const out = path.resolve(a.out || path.join(L.REPO, '.tmp', 'perf', `profile-${a.quality}-${Date.now()}`));
  fs.mkdirSync(out, { recursive: true });
  const t0 = Date.now();
  const log = m => console.log(`[profile ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const ctx = await L.launch({ width: a.width, height: a.height, sessionDir: a['session-dir'] || undefined });
  try {
    const { dbg, js, wc } = ctx;
    await L.interceptClock(dbg, () => ({ hour: a.hour, weather: a.weather }));
    await dbg.sendCommand('Profiler.enable');
    await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 200 });
    const report = { at: new Date().toISOString(), git: L.gitInfo(), electron: process.versions.electron, quality: a.quality, size: [a.width, a.height] };
    await dbg.sendCommand('Profiler.start');
    const start = Date.now();
    await ctx.win.loadURL(`http://127.0.0.1:${a.port}/?quality=${a.quality}`);
    while (!await js(L.READY)) { if (Date.now() - start > 240000) throw Error('World did not finish loading'); await ctx.sleep(100); }
    report.readyMs = Date.now() - start; log('ready ' + report.readyMs);
    const loadProfile = (await dbg.sendCommand('Profiler.stop')).profile;
    fs.writeFileSync(path.join(out, 'load.cpuprofile'), JSON.stringify(loadProfile));
    report.load = analyse(loadProfile);
    await ctx.sleep(3000);
    report.modes = {};
    for (const mode of a.modes.split(',').filter(Boolean)) {
      const tSwitch = Date.now();
      await js(`window.artDesk.playMode.setMode(${JSON.stringify(mode)})`);
      const warm = await sampleFrames(js, 90);
      await dbg.sendCommand('Profiler.start');
      const still = await sampleFrames(js, 300);
      const profile = (await dbg.sendCommand('Profiler.stop')).profile;
      fs.writeFileSync(path.join(out, `steady-${mode}.cpuprofile`), JSON.stringify(profile));
      const entry = { switchWallMs: Date.now() - tSwitch, switchMaxFrameMs: Math.max(...warm.frames), raf: summary(still.frames), stats: still.stats, info: still.info, cam: still.cam, cpu: analyse(profile) };
      if (mode !== 'build') {
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'W' });
        await dbg.sendCommand('Profiler.start');
        const moving = await sampleFrames(js, 300);
        const mp = (await dbg.sendCommand('Profiler.stop')).profile;
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'W' });
        fs.writeFileSync(path.join(out, `moving-${mode}.cpuprofile`), JSON.stringify(mp));
        entry.moving = { raf: summary(moving.frames), cam: moving.cam, cpu: analyse(mp) };
      }
      report.modes[mode] = entry; log('mode ' + mode + ' done');
    }
    report.errors = ctx.errors;
    fs.writeFileSync(path.join(out, 'view.png'), (await wc.capturePage()).toPNG());
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1), 'utf8');
    console.log('RESULT ' + JSON.stringify({ out, readyMs: report.readyMs, loadBusyMs: report.load.busyMs,
      modes: Object.fromEntries(Object.entries(report.modes).map(([k, v]) => [k, { busyMs: v.cpu.busyMs, raf: v.raf?.p50, dc: v.stats.drawCalls }])) }));
  } finally {
    try { ctx.dbg.detach(); } catch { /* 已断开 */ }
    ctx.win.destroy();
    ctx.cleanup();
  }
}

module.exports = { analyse };
if (process.type === 'browser') L.main(run, 600000);
