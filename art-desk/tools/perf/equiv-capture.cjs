// 画面与数据等价采集：固定条件下截若干镜头的画布原始像素，并导出场景序列化哈希。
//   "$ELECTRON" art-desk/tools/perf/equiv-capture.cjs --port 8795 --out .tmp/perf/equiv-a
// 输出目录：capture.json（条件、镜头、哈希）、<镜头>.bgra（原始 BGRA 像素，宽×高×4）、<镜头>.png（给人看）。
// 比较用 equiv-compare.mjs。
//
// 钉死的条件（全部从页面外部设置，不改源码）：
// - 画质 high（URL 参数），窗口 1366×768，DPR 1（--force-device-scale-factor=1）
// - 城市钟点与天气：拦截 /clock 接口，返回放慢 1e5 倍、指定钟点、单一天气的钟表
// - Math.random 固定种子
// - 虚拟时钟：performance.now 只在「步进」时每帧 +1000/60 ms，其余时间冻结。
//   加载期间冻结，就绪后每个镜头先步进固定帧数，再冻结并渲染，所以按 dt 累加的水面、云、
//   天气粒子、摆动等动画在两次运行里推进到同一时刻。
// - 相机：用 window.artDesk.exposeFrame(pos, target, fov, 0) 摆到固定机位（它会暂停主循环、dt=0 渲染），
//   截图后 releaseLens 恢复。应用自己选的机位也记在 capture.json 里（appPose），便于发现镜头行为变化。
// - 截图前临时隐藏所有 DOM，只留画布 #view，截完恢复。
// 负控：--hide <名字片段> 会在截图前把 name 含该片段的对象设为不可见，用来证明比较能抓到差异。
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib.cjs');

const SPEC = {
  port: { required: true, type: 'number' },
  out: { default: '' },
  quality: { default: 'high' },
  seed: { default: '1' },
  settle: { default: 8000, type: 'number' },
  step: { default: 120, type: 'number' }, // 每个镜头冻结前步进的帧数
  converge: { default: 4, type: 'number' }, // 冻结后重复渲染的帧数（让时域累积类后处理收敛）
  shots: { default: '' }, // 自定义镜头 JSON 文件
  hide: { default: '' }, // 负控：隐藏 name 含此片段的对象（逗号分隔多个）
  'hide-node': { default: '' }, // 负控：隐藏指定 runtime 节点 id
  'ready-timeout': { default: 240000, type: 'number' },
  'session-dir': { default: '' },
};

// 落日海岸 polite-coast 的默认镜头。机位在 594c76f 上用 pose 'app' / 'frameAll' 取得后写死（见 README）。
// build-street：进入建造模式时应用自己选的机位；walk-spawn：步行出生点的跟随机位；
// build-overview：俯瞰主岛（frameAll 的全图取景太远、被雾吞掉，这里取约三分之一距离）。
const STREET = { pos: [-6.63, 28.2, 36.02], target: [0.13, 16.2, 19.34], fov: 52 };
const SPAWN = { pos: [-2.24, 17.27, 23.34], target: [0.66, 16.5, 16.86], fov: 52 };
const OVERVIEW = { pos: [-60, 95, 130], target: [0, 16, 10], fov: 52 };
const DEFAULT_SHOTS = [
  { name: 'build-overview-day', mode: 'build', hour: 11, weather: 'clear', pose: OVERVIEW },
  { name: 'build-street-day', mode: 'build', hour: 11, weather: 'clear', pose: STREET },
  { name: 'walk-spawn-day', mode: 'walk', hour: 11, weather: 'clear', pose: SPAWN },
  { name: 'walk-spawn-night', mode: 'walk', hour: 22, weather: 'clear', pose: SPAWN },
  { name: 'build-street-night', mode: 'build', hour: 22, weather: 'clear', pose: STREET },
];

const HIDE_DOM = 'body * { visibility: hidden !important; } #view { visibility: visible !important; }';

const SCENE_HASH = `(async () => {
  const digest = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))), b => b.toString(16).padStart(2, '0')).join('');
  const d = window.artDesk;
  const nodes = Array.from(d.runtime.nodes, ([id, { json: n }]) => [id, n.kind, n.parent, n.transform, n.params, n.overrides]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const r = v => Math.round(v * 1000) / 1000;
  const graph = [], transforms = [];
  let count = 0;
  const walk = (o, p) => {
    const key = p + '/' + (o.name || o.type);
    count++;
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]).map(m => m && (m.type + ':' + (m.name || '') + ':' + m.visible)) : null;
    const g = o.geometry;
    graph.push([key, o.type, o.visible, o.castShadow, o.receiveShadow, o.renderOrder, mats, g ? [g.type, g.index ? g.index.count : null, g.attributes.position ? g.attributes.position.count : null] : null, o.isInstancedMesh ? o.count : null, o.isLight ? [o.intensity, o.color && o.color.getHexString()] : null]);
    o.updateMatrixWorld && transforms.push([key, Array.from(o.matrixWorld.elements, r)]);
    for (const c of o.children) walk(c, key);
  };
  walk(d.scene, '');
  return { nodes: nodes.length, objects: count, nodesSha256: await digest(JSON.stringify(nodes)), graphSha256: await digest(JSON.stringify(graph)), transformsSha256: await digest(JSON.stringify(transforms)) };
})()`;

const stepFrames = n => `(async () => {
  const V = window.__ncPerf.vclock; V.stepsLeft = ${n};
  await new Promise(r => { const f = () => (V.stepsLeft > 0 ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); });
  return V.t;
})()`;

const APP_POSE = `(() => { const d = window.artDesk; const r = v => Math.round(v * 100) / 100;
  return { pos: d.camera.position.toArray().map(r), target: d.orbit.target.toArray().map(r), fov: r(d.camera.fov) }; })()`;

const hideObjects = (parts, nodeIds) => `(() => {
  const d = window.artDesk; const hidden = [];
  const parts = ${JSON.stringify(parts)};
  if (parts.length) d.scene.traverse(o => { if (o.visible && parts.some(p => (o.name || '').includes(p))) { o.visible = false; hidden.push(o.name); } });
  for (const id of ${JSON.stringify(nodeIds)}) { const rec = d.runtime.nodes.get(id); if (rec && rec.group) { rec.group.visible = false; hidden.push('node:' + id); } }
  return hidden;
})()`;

async function run() {
  const a = L.parseArgs(process.argv.slice(2), SPEC);
  const out = path.resolve(a.out || path.join(L.REPO, '.tmp', 'perf', `equiv-${Date.now()}`));
  fs.mkdirSync(out, { recursive: true });
  const shots = a.shots ? JSON.parse(fs.readFileSync(a.shots, 'utf8')) : DEFAULT_SHOTS;
  const t0 = Date.now();
  const log = m => console.log(`[equiv ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const ctx = await L.launch({ width: 1366, height: 768, sessionDir: a['session-dir'] || undefined });
  try {
    const { dbg, js, wc } = ctx;
    const pin = { hour: shots[0].hour, weather: shots[0].weather };
    const clockHits = await L.interceptClock(dbg, () => ({ ...pin }));
    const seed = a.seed === 'none' ? null : Number(a.seed);
    await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: L.earlyScript({ seed, virtualClock: true }) });
    const url = `http://127.0.0.1:${a.port}/?quality=${a.quality}`;
    log('loading ' + url);
    ctx.win.loadURL(url).catch(error => log('loadURL: ' + error.message));
    const readyWallMs = await L.waitReady(ctx, a['ready-timeout']);
    log(`ready after ${readyWallMs} ms`);
    await ctx.sleep(a.settle);
    const q = await js('window.artDesk.getQuality()');
    if (q.active !== a.quality) throw Error(`Active quality ${q.active} differs from requested ${a.quality}`);

    const results = [];
    const hideParts = a.hide ? a.hide.split(',').filter(Boolean) : [];
    const hideNodes = a['hide-node'] ? a['hide-node'].split(',').filter(Boolean) : [];
    for (const shot of shots) {
      // 换钟点：改拦截设定，再派发 visibilitychange 让 followClock 立即重新同步（不是用户输入）。
      if (shot.hour !== pin.hour || shot.weather !== pin.weather) {
        pin.hour = shot.hour; pin.weather = shot.weather;
        const before = clockHits.length;
        await js(`document.dispatchEvent(new Event('visibilitychange'))`);
        const start = Date.now();
        while (clockHits.length === before) { if (Date.now() - start > 20000) throw Error('Clock resync did not happen'); await ctx.sleep(100); }
      }
      if (await js('window.artDesk.playMode.getMode()') !== shot.mode) await js(`window.artDesk.playMode.setMode(${JSON.stringify(shot.mode)})`);
      const vt = await js(stepFrames(a.step));
      const clock = await js('window.artDesk.stats().cityClock');
      if (!clock || Math.abs(((clock.hour - shot.hour + 36) % 24) - 12) > 0.1 || clock.weatherKind !== shot.weather) {
        throw Error(`City clock not pinned for ${shot.name}: ${JSON.stringify(clock)}`);
      }
      const appPose = await js(APP_POSE);
      // pose: 固定机位对象；'app' = 用应用当前机位；'frameAll' = 调页面的 frameAll() 取全城取景。
      const pose = shot.pose === 'frameAll' ? await js('(window.artDesk.frameAll(), ' + APP_POSE + ')')
        : shot.pose && shot.pose !== 'app' ? shot.pose : appPose;
      let hidden = [];
      if (hideParts.length || hideNodes.length) hidden = await js(hideObjects(hideParts, hideNodes));
      // 冻结后在固定机位重复渲染几帧，再等 GPU 空闲与合成。
      await js(`(async () => {
        const raf = () => new Promise(r => requestAnimationFrame(r));
        for (let i = 0; i < ${a.converge}; i++) { window.artDesk.exposeFrame(${JSON.stringify(pose.pos)}, ${JSON.stringify(pose.target)}, ${pose.fov}, 0); await raf(); }
        await window.__desk.renderer.backend.device.queue.onSubmittedWorkDone();
        await raf(); await raf();
      })()`);
      const cssKey = await wc.insertCSS(HIDE_DOM);
      await js('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const img = await wc.capturePage();
      await wc.removeInsertedCSS(cssKey);
      const hashes = await js(SCENE_HASH);
      await js('window.artDesk.releaseLens()');
      if (hidden.length) await js(`(() => { const names = new Set(${JSON.stringify(hidden)}); const d = window.artDesk; d.scene.traverse(o => { if (names.has(o.name)) o.visible = true; }); for (const n of names) if (n.startsWith('node:')) { const rec = d.runtime.nodes.get(n.slice(5)); if (rec && rec.group) rec.group.visible = true; } })()`);
      const { width, height } = img.getSize();
      const raw = img.toBitmap();
      fs.writeFileSync(path.join(out, shot.name + '.bgra'), raw);
      fs.writeFileSync(path.join(out, shot.name + '.png'), img.toPNG());
      results.push({ ...shot, pose, appPose, virtualTimeMs: +vt.toFixed(3), cityClock: clock, width, height, format: 'bgra8', pixelsSha256: L.sha256(raw), hidden, ...hashes });
      log(`${shot.name} ${width}x${height} pose=${JSON.stringify(pose)} hidden=${hidden.length} graph=${hashes.graphSha256.slice(0, 12)} nodes=${hashes.nodesSha256.slice(0, 12)}`);
    }
    const meta = await js(`({ dpr: devicePixelRatio, rendererPixelRatio: window.__desk.renderer.getPixelRatio(), canvas: [window.__desk.renderer.domElement.width, window.__desk.renderer.domElement.height], quality: window.artDesk.getQuality().active })`);
    const report = { tool: 'nc-perf-equiv', version: 1, at: new Date().toISOString(), git: L.gitInfo(), url: `/?quality=${a.quality}`, window: [1366, 768], ...meta,
      seed, step: a.step, converge: a.converge, settleMs: a.settle, readyWallMs, negativeControl: hideParts.length || hideNodes.length ? { hide: hideParts, hideNodes } : null,
      clockIntercepts: clockHits, consoleErrors: ctx.errors.slice(0, 20), shots: results };
    fs.writeFileSync(path.join(out, 'capture.json'), JSON.stringify(report, null, 1), 'utf8');
    console.log('RESULT ' + JSON.stringify({ out, shots: results.map(r => r.name), commit: report.git.commit }));
  } finally {
    try { ctx.dbg.detach(); } catch { /* 已断开 */ }
    ctx.win.destroy();
    ctx.cleanup();
  }
}

L.main(run, 600000);
