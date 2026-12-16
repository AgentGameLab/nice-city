// 开车卡顿尖峰：复现与归因。按住 W 开一段固定帧数，逐帧记录帧间隔和同帧发生的计数事件，列出最长的帧各自发生了什么。
//   "$ELECTRON" art-desk/tools/perf/drive-check.cjs --port 8795 [--quality high] [--frames 420] [--out .tmp/perf/drive-1.json]
//     [--profile] [--cpu-throttle 4] [--map-compare --map-ref <git 版本>] [--shots <目录> --shot-every 1500] [--turn-every 2500 --turn-ms 700]
// --shots：录制期间每隔 shot-every 毫秒截一张窗口图，同时记下小地图画布的颜色数和透明像素数（看空白、撕裂）。
// lod.badMesh：每 10 帧检查一次部件包网格，几何体没有索引或已被真正释放的计数（共享几何体被误释放时会出现）。
// 机器忙时毫秒不可信：归因看「长帧是否总和某个计数事件同帧」，前后对比要在同一时段交替运行。
//
// 逐帧（两次 rAF 之间）记录的计数，全部从页面外部挂钩，不改源码：
//   geom.clone / geom.setIndex / geom.positions / geom.positionVerts  BufferGeometry 原型上的 clone、setIndex、setAttribute('position')
//                                     （mergeGeometries 产出一个几何体 = 一次 setIndex + 一次 position；positionVerts 是产出的顶点数）
//   lod.call / lod.switch             部件包 userData.updateDetail 的调用次数与返回 true（换级）的次数
//   heightAt                          地形 userData.heightAt 调用次数（小地图底图、贴地、碰撞都算）
//   map.fillRect / map.putImageData / map.drawImage / map.fullFill   224×224 小地图画布上的 2D 调用；fullFill 是整张底色
//   createBuffer、createRenderPipeline(sync)、createTexture、createShaderModule、createBindGroup 等  lib.cjs 的 WebGPU 计数
//   dom.childList / dom.attributes / dom.characterData  MutationObserver 看到的 DOM 改动（逐帧另记改动最多的元素）
//   longtask                          PerformanceObserver 报告的长任务（与帧按时间对齐）
//
// 子命令 --map-compare --map-ref <git 版本>：在同一页面、同一位置，把 <git 版本> 的 live-map.js paintBase 与工作区版本各画一张
// 224×224 底图，逐像素比较（RGBA 全等才算一致）。两份源码都用 ESBUILD_PATH 指向的 esbuild 现场打包注入页面。
// 比较在出生点、以及按住 W 开出一段后的位置各做一次。
//
// 输出 JSON：meta、scene（部件包与地形概况）、assemblies（部件包几何体数量与顶点总数，按唯一几何体计）、summary（帧间隔分布）、
// events（每类事件出现的帧数、其中落在最长 10 帧里的帧数）、top（最长 10 帧各自的计数增量）、frames（逐帧明细）。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const L = require('./lib.cjs');

const SPEC = {
  port: { required: true, type: 'number' }, quality: { default: 'high' }, out: { default: '' },
  frames: { default: 420, type: 'number' }, warm: { default: 120, type: 'number' }, top: { default: 10, type: 'number' },
  hour: { default: 12, type: 'number' }, weather: { default: 'clear' }, seed: { default: '1' },
  width: { default: 1366, type: 'number' }, height: { default: 768, type: 'number' },
  'ready-timeout': { default: 240000, type: 'number' }, settle: { default: 6000, type: 'number' },
  'session-dir': { default: '' }, 'map-compare': { type: 'bool', default: false }, 'map-ref': { default: '' },
  profile: { type: 'bool', default: false }, 'cpu-throttle': { default: 1, type: 'number' },
  shots: { default: '' }, 'shot-every': { default: 1500, type: 'number' }, 'turn-every': { default: 0, type: 'number' }, 'turn-ms': { default: 700, type: 'number' },
};

// --profile：录 CPU profile，按时间把采样落到最长的帧里，给出每个长帧里自耗时最多的函数。
// 对时：记录开始前页面里跑一个名为 __ncSyncMark 的忙等函数，用它在 profile 里的第一个采样把 profile 时间轴对到 performance.now。
function profileFrames(profile, markAt, frames) {
  const nodes = new Map(profile.nodes.map(n => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const ts = [];
  let t = profile.startTime;
  for (let i = 0; i < profile.samples.length; i++) { t += profile.timeDeltas[i] || 0; ts.push(t); }
  const markIdx = profile.samples.findIndex(id => nodes.get(id).callFrame.functionName === '__ncSyncMark');
  if (markIdx < 0) return null;
  const offset = ts[markIdx] / 1000 - markAt; // profile ms = performance.now + offset
  const name = n => `${n.callFrame.functionName || '(anonymous)'} @ ${(n.callFrame.url || '').split('/').pop().split('?')[0]}:${n.callFrame.lineNumber + 1}`;
  const stack = id => { const out = []; for (let x = id; x !== undefined; x = parent.get(x)) { const n = nodes.get(x); if (n.callFrame.functionName && n.callFrame.functionName !== '(root)') out.push(n.callFrame.functionName); } return out; };
  return frames.map(f => {
    const from = (f.start + offset) * 1000, to = (f.end + offset) * 1000;
    const self = new Map(), roots = new Map();
    let busy = 0;
    for (let i = 0; i < ts.length; i++) {
      if (ts[i] < from || ts[i] > to) continue;
      const n = nodes.get(profile.samples[i]);
      if (n.callFrame.functionName === '(idle)') continue;
      const dt = (profile.timeDeltas[i + 1] || 0) / 1000;
      busy += dt;
      self.set(name(n), (self.get(name(n)) || 0) + dt);
      const s = stack(profile.samples[i]).reverse().slice(0, 6).join(' > ');
      roots.set(s, (roots.get(s) || 0) + dt);
    }
    const top = m => [...m].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([k, ms]) => `${ms.toFixed(1)}ms ${k}`);
    return { i: f.i, busyMs: +busy.toFixed(1), self: top(self), stacks: top(roots) };
  });
}

// 页面内探针：就绪后安装。
const PROBE = `(() => {
  const A = window.artDesk, P = window.__ncPerf, C = P.C;
  if (P.drive) return true;
  const inc = (k, by = 1) => { C[k] = (C[k] || 0) + by; };
  const BG = A.THREE.BufferGeometry.prototype;
  const si = BG.setIndex; BG.setIndex = function (i) { inc('geom.setIndex'); return si.call(this, i); };
  const sa = BG.setAttribute; BG.setAttribute = function (n, a) { if (n === 'position') { inc('geom.positions'); inc('geom.positionVerts', a?.count || 0); } return sa.call(this, n, a); };
  const cl = BG.clone; BG.clone = function () { inc('geom.clone'); return cl.call(this); };
  // 真正释放过的几何体（原型上的 dispose 被调用）。部件包网格若还挂着这样的几何体，说明共享几何体被提前释放。
  const disposed = new WeakSet(), di = BG.dispose; BG.dispose = function () { disposed.add(this); return di.call(this); };
  const CR = CanvasRenderingContext2D.prototype;
  const isMap = c => c && c.width === 224 && c.height === 224;
  for (const name of ['fillRect', 'putImageData', 'drawImage']) {
    const o = CR[name];
    CR[name] = function (...a) {
      if (isMap(this.canvas)) { inc('map.' + name); if (name === 'fillRect' && a[0] === 0 && a[1] === 0 && a[2] === 224 && a[3] === 224) inc('map.fullFill'); }
      return o.apply(this, a);
    };
  }
  const D = P.drive = { long: [], muts: new Map() };
  // DOM 改动（HUD、卡片、提示）会让随后读布局的代码触发同步样式与布局计算，profile 里记在读布局的那个 JS 函数头上。
  const desc = n => { const e = n.nodeType === 1 ? n : n.parentElement; if (!e) return '#text'; return e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.') : '') + (e.dataset?.el ? '[' + e.dataset.el + ']' : ''); };
  new MutationObserver(list => { for (const m of list) { inc('dom.' + m.type); const k = desc(m.target) + (m.attributeName ? '@' + m.attributeName : ''); D.muts.set(k, (D.muts.get(k) || 0) + 1); } })
    .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  try { new PerformanceObserver(list => { for (const e of list.getEntries()) D.long.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: false }); } catch {}
  D.wrap = () => {
    for (const rec of A.runtime.nodes.values()) {
      const u = rec.content?.userData;
      if (!u) continue;
      if (u.updateDetail && !u.updateDetail.__nc) {
        const o = u.updateDetail;
        u.updateDetail = function (cam) { inc('lod.call'); const r = o.call(this, cam); if (r) inc('lod.switch'); return r; };
        u.updateDetail.__nc = true;
      }
      if (u.heightAt && u.terrainState && !u.heightAt.__nc) {
        const o = u.heightAt;
        u.heightAt = function (...a) { inc('heightAt'); return o.apply(this, a); };
        u.heightAt.__nc = true;
      }
    }
  };
  D.scene = () => {
    const packs = [], keys = new Map(), geoms = new Set();
    let terrains = 0;
    for (const rec of A.runtime.nodes.values()) {
      const u = rec.content?.userData;
      if (u?.terrainState && u.heightAt) terrains++;
      if (!u?.detail || !rec.json?.params?.pack) continue;
      const key = JSON.stringify(rec.json.params.pack);
      keys.set(key, (keys.get(key) || 0) + 1);
      const p = rec.group.getWorldPosition(new A.THREE.Vector3());
      packs.push({ id: rec.json.id, level: u.detail.level, p: [+p.x.toFixed(1), +p.z.toFixed(1)], size: rec.json.params.size });
      rec.content.traverse(o => { if (o.isMesh) geoms.add(o.geometry); });
    }
    let verts = 0, indices = 0;
    for (const g of geoms) { verts += g.attributes.position.count; indices += g.index ? g.index.count : 0; }
    // bakedStats 只在部件包几何体按内容缓存之后才有：含已预生成、尚未显示的级别。
    const cache = [...A.runtime.nodes.values()].find(r => r.content?.userData?.bakedStats)?.content.userData.bakedStats() ?? null;
    return { packs, uniquePacks: keys.size, terrains, assemblyGeometries: geoms.size, assemblyVerts: verts, assemblyIndices: indices, cache,
      rendererGeometries: window.__desk?.renderer?.info?.memory?.geometries ?? null };
  };
  D.record = async (n) => {
    const raf = () => new Promise(r => requestAnimationFrame(() => r(performance.now())));
    const out = [];
    let prev = { ...C }, last = await raf();
    const t0 = last;
    for (let i = 0; i < n; i++) {
      if (i % 30 === 0) D.wrap();
      if (i % 10 === 0) for (const rec of A.runtime.nodes.values()) {
        if (!rec.content?.userData?.detail || !rec.json?.params?.pack) continue;
        for (const m of rec.content.children) if (!m.geometry?.index?.count || disposed.has(m.geometry)) inc('lod.badMesh');
      }
      const now = await raf();
      const cur = { ...C }, d = {};
      for (const k in cur) if (cur[k] !== (prev[k] || 0)) d[k] = cur[k] - (prev[k] || 0);
      const s = A.playMode.getState?.();
      const muts = D.muts.size ? [...D.muts].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, v]) => k + '×' + v) : undefined;
      D.muts.clear();
      out.push({ muts, i, t0: +(last - t0).toFixed(1), dt: +(now - last).toFixed(2), d, x: s ? +s.x.toFixed(1) : null, z: s ? +s.z.toFixed(1) : null, v: s?.speed != null ? +s.speed.toFixed(1) : null });
      prev = cur; last = now;
    }
    const long = D.long.filter(([st]) => st >= t0 && st <= last).map(([st, du]) => [+(st - t0).toFixed(1), +du.toFixed(1)]);
    D.long.length = 0;
    return { frames: out, long, base: t0 };
  };
  D.wrap();
  return true;
})()`;

// 小地图底图比较：两份 paintBase 在同一页面、同一 frame 下各画一张，逐像素比较。
function bundleLiveMap(source, esbuild) {
  const r = esbuild.buildSync({ stdin: { contents: source + '\nexport { paintBase as __paintBase, mapEntries as __mapEntries };\n', loader: 'js', resolveDir: path.join(L.REPO, 'art-desk/src/ugc') },
    bundle: true, format: 'iife', globalName: '__ncLiveMap', write: false, platform: 'browser' });
  return r.outputFiles[0].text;
}

async function compareMaps(js, label) {
  return js(`(async () => {
    const A = window.artDesk, s = A.playMode.getState?.(), isPlay = A.playMode.isPlaying();
    const at = isPlay ? { x: s.x, z: s.z } : { x: A.orbit.target.x, z: A.orbit.target.z };
    const out = { label: ${JSON.stringify(label)}, x: +at.x.toFixed(2), z: +at.z.toFixed(2) };
    const paint = async (mod) => {
      const c = document.createElement('canvas'); c.width = c.height = 224;
      const g = c.getContext('2d');
      const data = mod.__mapEntries(window.__ncMapScene);
      const frame = { ...data, x: at.x, z: at.z };
      let r = mod.__paintBase(g, frame, A.runtime.nodes);
      if (r && typeof r.then === 'function') await r;
      return g.getImageData(0, 0, 224, 224).data;
    };
    const a = await paint(window.__ncMapRef), b = await paint(window.__ncMapNew);
    let diff = 0, maxDiff = 0, first = null;
    for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d) { diff++; if (d > maxDiff) maxDiff = d; if (first === null) first = i >> 2; } }
    out.bytes = a.length; out.diffBytes = diff; out.maxDiff = maxDiff; out.firstDiffPixel = first === null ? null : [first % 224, first / 224 | 0];
    out.identical = diff === 0;
    let h = 0; for (let i = 0; i < a.length; i += 97) h = (h * 31 + a[i]) >>> 0; out.sampleHash = h;
    return out;
  })()`);
}

const pct = (s, q) => s[Math.max(0, Math.ceil(s.length * q) - 1)];
function summarize(values) {
  const s = values.slice().sort((a, b) => a - b);
  return { n: s.length, p50: pct(s, 0.5), p95: pct(s, 0.95), p99: pct(s, 0.99), max: s[s.length - 1], mean: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2) };
}

async function run() {
  const a = L.parseArgs(process.argv.slice(2), SPEC);
  const out = path.resolve(a.out || path.join(L.REPO, '.tmp', 'perf', `drive-${a.quality}-${Date.now()}.json`));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const t0 = Date.now();
  const log = m => console.log(`[drive ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  let mapSources = null;
  if (a['map-compare']) {
    if (!a['map-ref']) throw Error('--map-compare needs --map-ref <git revision>');
    if (!process.env.ESBUILD_PATH) throw Error('--map-compare needs ESBUILD_PATH');
    const esbuild = require(process.env.ESBUILD_PATH);
    const rel = 'art-desk/src/ugc/live-map.js';
    const ref = execFileSync('git', ['show', `${a['map-ref']}:${rel}`], { cwd: L.REPO, encoding: 'utf8' });
    const cur = fs.readFileSync(path.join(L.REPO, rel), 'utf8');
    mapSources = { ref: bundleLiveMap(ref, esbuild), cur: bundleLiveMap(cur, esbuild) };
  }
  const ctx = await L.launch({ width: a.width, height: a.height, sessionDir: a['session-dir'] || undefined });
  try {
    const { dbg, js, wc } = ctx;
    await L.interceptClock(dbg, () => ({ hour: a.hour, weather: a.weather }));
    await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: L.earlyScript({ seed: a.seed === 'none' ? null : Number(a.seed) }) });
    ctx.win.loadURL(`http://127.0.0.1:${a.port}/?quality=${a.quality}`).catch(error => log('loadURL: ' + error.message));
    const readyMs = await L.waitReady(ctx, a['ready-timeout']);
    log('ready ' + readyMs);
    await ctx.sleep(a.settle);
    await js(PROBE);
    const report = { meta: { git: L.gitInfo(), quality: a.quality, frames: a.frames, readyMs, electron: process.versions.electron, at: new Date().toISOString() } };
    report.sceneBefore = await js('window.__ncPerf.drive.scene()');
    const mode = await js(`(() => { const p = window.artDesk.playMode; p.setMode('build'); return p.setMode('drive'); })()`);
    if (mode !== 'drive') throw Error('Could not enter drive mode, got ' + mode);
    report.meta.start = await js('(() => { const s = window.artDesk.playMode.getState(); return [s.x, s.z, s.yaw]; })()');
    await L.frames(ctx, a.warm);
    if (mapSources) {
      // getMapScene 不在 artDesk 上；scene JSON 从 runtime 的节点重建（mapEntries 只读 nodes 的 transform/params/meta/kind）。
      await js(`window.__ncMapScene = { nodes: [...window.artDesk.runtime.nodes.values()].map(r => r.json) }; true`);
      await js(mapSources.ref + '\nwindow.__ncMapRef = __ncLiveMap; true');
      await js(mapSources.cur + '\nwindow.__ncMapNew = __ncLiveMap; true');
      report.mapCompare = [await compareMaps(js, 'start')];
    }
    // --cpu-throttle N：录制期间用 CDP 把渲染进程 CPU 降速 N 倍，模拟中端机（GPU 被占时 CPU 上的工作会被掩盖）。
    if (a['cpu-throttle'] > 1) await dbg.sendCommand('Emulation.setCPUThrottlingRate', { rate: a['cpu-throttle'] });
    report.meta.cpuThrottle = a['cpu-throttle'];
    log('recording ' + a.frames + ' frames with W held');
    wc.focus();
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'W' });
    let rec, markAt;
    if (a.profile) {
      await dbg.sendCommand('Profiler.enable');
      await dbg.sendCommand('Profiler.setSamplingInterval', { interval: 250 });
      await dbg.sendCommand('Profiler.start');
      markAt = await js(`(function __ncSyncMark() { const s = performance.now(); let x = 0; while (performance.now() - s < 30) x += Math.sqrt(x + 1); return s; })()`);
    }
    const shots = [];
    let recording = true;
    const shooter = (async () => {
      if (!a.shots) return;
      fs.mkdirSync(a.shots, { recursive: true });
      for (let n = 0; recording; n++) {
        await ctx.sleep(a['shot-every']);
        if (!recording) break;
        const file = path.join(a.shots, `drive-${String(n).padStart(2, '0')}.png`);
        fs.writeFileSync(file, (await wc.capturePage()).toPNG());
        // 小地图：可见画布的像素里有几种颜色、透明像素多少（空白或只画了一半会显出来）。
        shots.push({ file: path.basename(file), minimap: await js(`(() => { const c = document.querySelector('.nc-minimap canvas'); if (!c || c.closest('[hidden]')) return null;
          const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const set = new Set(); let clear = 0;
          for (let i = 0; i < d.length; i += 4) { if (d[i + 3] === 0) clear++; set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]); }
          return { colors: set.size, transparent: clear }; })()`) });
      }
    })();
    // --turn-every：录制期间每隔这么多毫秒按住 D 转向 --turn-ms 毫秒，路线绕弯而不是一直向前。
    const steer = (async () => {
      if (!a['turn-every']) return;
      while (recording) {
        await ctx.sleep(a['turn-every']);
        if (!recording) break;
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'D' });
        await ctx.sleep(a['turn-ms']);
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'D' });
      }
    })();
    try { rec = await js(`window.__ncPerf.drive.record(${a.frames})`); } finally { recording = false; wc.sendInputEvent({ type: 'keyUp', keyCode: 'W' }); }
    await shooter;
    await steer;
    if (a.shots) report.shots = shots;
    if (mapSources) {
      await js(`window.__ncMapScene = { nodes: [...window.artDesk.runtime.nodes.values()].map(r => r.json) }; true`);
      report.mapCompare.push(await compareMaps(js, 'after-drive'));
    }
    report.sceneAfter = await js('window.__ncPerf.drive.scene()');
    const frames = rec.frames;
    report.summary = summarize(frames.map(f => f.dt));
    const first = frames[0], lastF = frames[frames.length - 1];
    report.route = { from: [first.x, first.z], to: [lastF.x, lastF.z], distance: +frames.reduce((s, f, i) => i ? s + Math.hypot(f.x - frames[i - 1].x, f.z - frames[i - 1].z) : 0, 0).toFixed(1) };
    report.longtasks = rec.long;
    const order = frames.slice().sort((x, y) => y.dt - x.dt);
    const top = order.slice(0, a.top);
    const topSet = new Set(top.map(f => f.i));
    const EVENTS = {
      lodSwitch: d => d['lod.switch'] > 0,
      geomBuild: d => d['geom.setIndex'] > 0 || d['geom.clone'] > 0,
      lodSwitchWithBuild: d => d['lod.switch'] > 0 && (d['geom.setIndex'] > 0 || d['geom.clone'] > 0),
      mapRedraw: d => d['map.fullFill'] > 0 || d['map.putImageData'] > 0,
      heightAtBurst: d => d.heightAt > 1000,
      createBuffer: d => d.createBuffer > 0,
      pipelineSync: d => d['createRenderPipeline(sync)'] > 0 || d['createComputePipeline(sync)'] > 0,
      pipelineAsync: d => d.createRenderPipelineAsync > 0,
      shaderModule: d => d.createShaderModule > 0,
      createTexture: d => d.createTexture > 0,
      domChildList: d => d['dom.childList'] > 0,
      badMesh: d => d['lod.badMesh'] > 0,
    };
    report.events = {};
    for (const [name, test] of Object.entries(EVENTS)) {
      const hit = frames.filter(f => test(f.d));
      report.events[name] = { frames: hit.length, inTop: hit.filter(f => topSet.has(f.i)).length, ranks: hit.map(f => order.indexOf(f)).sort((x, y) => x - y).slice(0, 12) };
    }
    const mapFrames = frames.filter(f => EVENTS.mapRedraw(f.d));
    report.mapRedraws = mapFrames.map(f => ({ i: f.i, dt: f.dt, fillRect: f.d['map.fillRect'] || 0, putImageData: f.d['map.putImageData'] || 0, heightAt: f.d.heightAt || 0 }));
    report.lodSwitches = frames.filter(f => EVENTS.lodSwitch(f.d)).map(f => ({ i: f.i, dt: f.dt, switches: f.d['lod.switch'], setIndex: f.d['geom.setIndex'] || 0, clone: f.d['geom.clone'] || 0, positionVerts: f.d['geom.positionVerts'] || 0, createBuffer: f.d.createBuffer || 0 }));
    report.geomBuildFrames = frames.filter(f => EVENTS.geomBuild(f.d)).map(f => ({ i: f.i, dt: f.dt, setIndex: f.d['geom.setIndex'] || 0, clone: f.d['geom.clone'] || 0, positionVerts: f.d['geom.positionVerts'] || 0, lodSwitch: f.d['lod.switch'] || 0 }));
    const NOISE = new Set(['draw', 'drawIndexed', 'setPipeline', 'setBindGroup', 'writeBuffer', 'submit', 'beginRenderPass', 'lod.call', 'beginComputePass', 'dispatchWorkgroups']);
    report.top = top.map(f => ({ rank: order.indexOf(f), i: f.i, dt: f.dt, at: [f.x, f.z], v: f.v,
      events: Object.keys(EVENTS).filter(k => EVENTS[k](f.d)), muts: f.muts,
      d: Object.fromEntries(Object.entries(f.d).filter(([k]) => !NOISE.has(k))),
      draws: (f.d.draw || 0) + (f.d.drawIndexed || 0), submits: f.d.submit || 0,
      longtask: rec.long.filter(([st, du]) => st + du >= f.t0 - 1 && st <= f.t0 + f.dt + 1).map(([, du]) => du) }));
    if (a.profile) {
      const profile = (await dbg.sendCommand('Profiler.stop')).profile;
      fs.writeFileSync(out.replace(/\.json$/, '') + '.cpuprofile', JSON.stringify(profile));
      report.profileTop = profileFrames(profile, markAt, top.map(f => ({ i: f.i, start: rec.base + f.t0, end: rec.base + f.t0 + f.dt })));
    }
    report.frames = frames;
    report.errors = ctx.errors;
    fs.writeFileSync(out, JSON.stringify(report, null, 1), 'utf8');
    console.log('RESULT ' + JSON.stringify({ out, summary: report.summary, route: report.route, events: Object.fromEntries(Object.entries(report.events).map(([k, v]) => [k, [v.frames, v.inTop]])),
      top: report.top.map(t => `${t.dt}ms#${t.i}[${t.events.join(',')}]`), mapCompare: report.mapCompare?.map(m => `${m.label}:${m.identical ? 'identical' : 'DIFF ' + m.diffBytes}`) }));
  } finally {
    try { ctx.dbg.detach(); } catch { /* 已断开 */ }
    ctx.win.destroy();
    ctx.cleanup();
  }
}

L.main(run, 600000);
