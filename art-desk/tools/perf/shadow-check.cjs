// 阴影按需重画的正确性检查：同一个页面里对比「按需（ondemand）」和「每帧全画（always）」。
//   "$ELECTRON" art-desk/tools/perf/shadow-check.cjs --port 8795 --out .tmp/perf/shadow-check
// 每个场景：在 ondemand 下做完动作，冻结时间原地等 8 帧截画布；再隔 2 帧截一张得噪声底；切到 always 等 8 帧再截。
// ondemand 与 always 两张必须一致（超阈像素数不超过噪声底、平均差不超过噪声底 ×3 + 0.02）。
// 负控：分别打开四种「故意漏失效」（window.artDesk.shadows.setDebug({ skip })），对应场景必须判为不一致；负控不红，这个工具就不可信。
// 隔离：风里摆动的植被、旋转的装饰等动态投影物会让级联与路灯阴影几乎每帧都重画，把相机、太阳、灯变化的漏检掩盖掉。
// 所以相机、太阳、灯三类各跑一对：iso-*（skip content，且动作期间不推进时间，动态物原地不动）必须一致，证明只靠这一类失效也画对；
// neg-*（skip content + 该类）必须不一致。内容类的负控 neg-content 只 skip content。
// 太阳转动时引擎同时会挪级联占位灯（camera 来源），所以太阳这一对两边都再 skip camera。
// 虚拟时钟同 equiv-capture：performance.now 只在动作需要时步进，截图前冻结，所以水面、风、云、植被摆动在两张图里是同一时刻。
// 城市钟点钉死（拦截 /clock），换钟点时派发 visibilitychange 让页面立即重新同步。
// 输出：<out>/shadow-check.json，<out>/<场景>.ondemand.png / .always.png；退出码 0 = 全部场景一致且四个负控全部不一致。
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const L = require('./lib.cjs');

const SPEC = {
  port: { required: true, type: 'number' },
  out: { default: '' },
  quality: { default: 'high' },
  seed: { default: '1' },
  settle: { default: 8000, type: 'number' },
  wait: { default: 8, type: 'number' }, // 动作后、截图前原地等的帧数
  threshold: { default: 8, type: 'number' }, // 单通道差超过它算一个差异像素（同 equiv-compare）
  only: { default: '' }, // 逗号分隔，只跑这些场景（调试用）
  'ready-timeout': { default: 240000, type: 'number' },
  'session-dir': { default: '' },
};

const HIDE_DOM = 'body * { visibility: hidden !important; } #view { visibility: visible !important; }';

// 页面里的小工具：步进虚拟时钟、等帧、挑节点、移动节点。
const PAGE_HELPERS = `(() => {
  const d = window.artDesk;
  const raf = () => new Promise(r => requestAnimationFrame(r));
  const H = window.__shadowCheck = {
    async frames(n) { for (let i = 0; i < n; i++) await raf(); },
    async step(n) { const V = window.__ncPerf.vclock; V.stepsLeft = n; while (V.stepsLeft > 0) await raf(); await raf(); },
    // 构建模式取景中心附近、有投影网格、尺寸适中的建筑类节点，按距离排序
    pickNodes(n = 6, center = null) {
      const T = d.THREE; const c = center ? new T.Vector3(...center) : d.orbit.target.clone();
      const out = [];
      for (const [id, rec] of d.runtime.nodes) {
        const kind = rec.json?.kind;
        if (!rec.group?.visible || !rec.content || ['ground', 'terrain', 'water', 'road', 'path', 'zone', 'plot', 'parcel'].includes(kind) || rec.json.parent) continue;
        let casts = false; rec.group.traverse(o => { if (o.isMesh && o.castShadow) casts = true; });
        if (!casts) continue;
        const box = new T.Box3().setFromObject(rec.group); if (box.isEmpty()) continue;
        const s = box.getBoundingSphere(new T.Sphere());
        if (s.radius < 0.6 || s.radius > 9) continue;
        out.push({ id, kind, name: rec.json.name || '', dist: +s.center.distanceTo(c).toFixed(2), radius: +s.radius.toFixed(2) });
      }
      return out.sort((a, b) => a.dist - b.dist).slice(0, n);
    },
    async moveNode(id, dx, dz) {
      const rec = d.runtime.nodes.get(id); const json = structuredClone(rec.json);
      const p = json.transform?.p || [0, 0, 0]; json.transform = { ...(json.transform || {}), p: [p[0] + dx, p[1], p[2] + dz] };
      return d.runtime.applyDelta({ upsertNodes: [json] });
    },
    async removeNode(id) { return d.runtime.applyDelta({ removeIds: [id] }); },
    async cloneNode(id, newId, dx, dz) {
      const json = structuredClone(d.runtime.nodes.get(id).json);
      const p = json.transform?.p || [0, 0, 0];
      json.id = newId; json.transform = { ...(json.transform || {}), p: [p[0] + dx, p[1], p[2] + dz] };
      return d.runtime.applyDelta({ upsertNodes: [json] });
    },
    casterLights() {
      const out = []; d.scene.traverseVisible(o => { if (o.isPointLight && o.castShadow) { const p = new d.THREE.Vector3(); o.getWorldPosition(p); out.push({ name: o.name, pos: p.toArray().map(v => +v.toFixed(2)), distance: o.distance }); } });
      return out;
    },
    shadowSummary() { const s = d.shadows.stats(); return { recent: s.recent.slice(-12), reasons: s.lastFrame.reasons, maps: s.maps.map(m => [m.kind + m.index, m.lastReason, m.period]) }; },
  };
  return Object.keys(H);
})()`;

async function run() {
  const a = L.parseArgs(process.argv.slice(2), SPEC);
  const out = path.resolve(a.out || path.join(L.REPO, '.tmp', 'perf', `shadow-check-${Date.now()}`));
  fs.mkdirSync(out, { recursive: true });
  const { comparePixels } = await import(pathToFileURL(path.join(__dirname, 'equiv-compare.mjs')).href);
  const t0 = Date.now();
  const log = m => console.log(`[shadow-check ${((Date.now() - t0) / 1000).toFixed(1)}s] ${m}`);
  const ctx = await L.launch({ width: 1366, height: 768, sessionDir: a['session-dir'] || undefined });
  const results = [];
  try {
    const { dbg, js, wc } = ctx;
    const pin = { hour: 12, weather: 'clear' };
    const clockHits = await L.interceptClock(dbg, () => ({ ...pin }));
    const seed = a.seed === 'none' ? null : Number(a.seed);
    await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: L.earlyScript({ seed, virtualClock: true }) });
    const url = `http://127.0.0.1:${a.port}/?quality=${a.quality}`;
    log('loading ' + url);
    ctx.win.loadURL(url).catch(error => log('loadURL: ' + error.message));
    const readyWallMs = await L.waitReady(ctx, a['ready-timeout']);
    log(`ready after ${readyWallMs} ms`);
    await ctx.sleep(a.settle);
    if (!await js('!!(window.artDesk && window.artDesk.shadows)')) throw Error('window.artDesk.shadows is missing: this build has no shadow scheduler');
    await js(PAGE_HELPERS);
    await js('window.__shadowCheck.step(60)');

    const capture = async () => {
      const key = await wc.insertCSS(HIDE_DOM);
      await js('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const img = await wc.capturePage();
      await wc.removeInsertedCSS(key);
      const { width, height } = img.getSize();
      return { width, height, raw: img.toBitmap(), png: () => img.toPNG() };
    };
    const setHour = async hour => {
      if (pin.hour === hour) return;
      pin.hour = hour;
      const before = clockHits.length;
      await js(`document.dispatchEvent(new Event('visibilitychange'))`);
      const start = Date.now();
      while (clockHits.length === before) { if (Date.now() - start > 20000) throw Error('Clock resync did not happen'); await ctx.sleep(100); }
      await js('window.__shadowCheck.step(120)');
      const clock = await js('window.artDesk.stats().cityClock');
      if (!clock || Math.abs(((clock.hour - hour + 36) % 24) - 12) > 0.1) throw Error('City clock not pinned to ' + hour + ': ' + JSON.stringify(clock));
    };
    // 不推进时间地换钟点：第一次 visibilitychange 触发重新拉表，拉到后页面把 deadline 置为 -Infinity，下一帧 tick 立刻套用新钟点
    const setHourFrozen = async hour => {
      pin.hour = hour;
      const before = clockHits.length;
      await js(`document.dispatchEvent(new Event('visibilitychange'))`);
      const start = Date.now();
      while (clockHits.length === before) { if (Date.now() - start > 20000) throw Error('Clock resync did not happen'); await ctx.sleep(100); }
      await ctx.sleep(500);
      await js('window.__shadowCheck.frames(6)');
      const clock = await js('window.artDesk.stats().cityClock');
      if (!clock || Math.abs(((clock.hour - hour + 36) % 24) - 12) > 0.1) throw Error('City clock not pinned to ' + hour + ': ' + JSON.stringify(clock));
      return clock.hour;
    };
    const setMode = async mode => {
      if (await js('window.artDesk.playMode.getMode()') === mode) return;
      await js(`window.artDesk.playMode.setMode(${JSON.stringify(mode)})`);
      await js('window.__shadowCheck.step(120)');
    };

    // 一次对比。action 在 ondemand（可带 skip）下执行；之后冻结时间等 a.wait 帧截图。
    const compare = async (name, { skip = null, negative = false, action }) => {
      if (a.only && !a.only.split(',').includes(name)) return;
      await js(`window.artDesk.shadows.setMode('ondemand'); window.artDesk.shadows.setDebug({ skip: ${JSON.stringify(skip)} })`);
      await js('window.__shadowCheck.frames(4)');
      const note = action ? await action() : null;
      await js(`window.__shadowCheck.frames(${a.wait})`);
      const summary = await js('window.__shadowCheck.shadowSummary()');
      const A = await capture();
      await js('window.__shadowCheck.frames(2)');
      const A2 = await capture();
      await js(`window.artDesk.shadows.setDebug({}); window.artDesk.shadows.setMode('always')`);
      await js(`window.__shadowCheck.frames(${a.wait})`);
      const B = await capture();
      await js(`window.artDesk.shadows.setMode('ondemand')`);
      await js('window.__shadowCheck.frames(4)');
      const diff = comparePixels(A.raw, B.raw, A.width, A.height, a.threshold);
      const noise = comparePixels(A.raw, A2.raw, A.width, A.height, a.threshold);
      const consistent = diff.overPixels <= noise.overPixels && diff.mae <= noise.mae * 3 + 0.02;
      const pass = (negative ? !consistent : consistent) && !note?.inconclusive;
      fs.writeFileSync(path.join(out, `${name}.ondemand.png`), A.png());
      fs.writeFileSync(path.join(out, `${name}.always.png`), B.png());
      results.push({ name, negative, skip, consistent, pass, diff, noise, note, shadows: summary });
      log(`${pass ? 'PASS' : 'FAIL'} ${name}${negative ? ' (negative, skip=' + skip + ')' : ''}: ${consistent ? 'consistent' : 'DIFFERENT'} diff mae=${diff.mae} over=${diff.overPixels}px max=${diff.maxDiff} | noise mae=${noise.mae} over=${noise.overPixels}px`);
    };

    const H = 'window.__shadowCheck';
    // ---- 场景 ----
    await compare('walk-day-static', { action: async () => { await setMode('walk'); return null; } });
    await compare('walk-drive-walk', { action: async () => {
      await js(`window.artDesk.playMode.setMode('drive')`); await js(`${H}.step(120)`);
      await js(`window.artDesk.playMode.setMode('walk')`); await js(`${H}.step(120)`);
      return js('window.artDesk.playMode.getMode()');
    } });
    await compare('build-day-static', { action: async () => { await setMode('build'); return null; } });
    // frozen=true 时每步只等一帧、不推进时间（隔离场景用）
    const rotate = (deg, frames, frozen = false) => `(async () => {
      const d = window.artDesk; const t = d.orbit.target; const p = d.camera.position;
      const r = Math.hypot(p.x - t.x, p.z - t.z); const a0 = Math.atan2(p.x - t.x, p.z - t.z);
      for (let i = 1; i <= ${frames}; i++) {
        const ang = a0 + ${deg} * Math.PI / 180 * i / ${frames};
        p.set(t.x + Math.sin(ang) * r, p.y, t.z + Math.cos(ang) * r); d.camera.lookAt(t);
        await ${H}.${frozen ? 'frames' : 'step'}(1);
      }
      return { pos: p.toArray().map(v => +v.toFixed(2)), target: t.toArray().map(v => +v.toFixed(2)) };
    })()`;
    const translate = (dx, dz, frames) => `(async () => {
      const d = window.artDesk; const before = ${H}.casterLights();
      for (let i = 0; i < ${frames}; i++) { d.orbit.target.x += ${dx} / ${frames}; d.orbit.target.z += ${dz} / ${frames}; d.camera.position.x += ${dx} / ${frames}; d.camera.position.z += ${dz} / ${frames}; await ${H}.frames(1); }
      await ${H}.frames(40); // 灯光预算每 16 帧重排一次
      const after = ${H}.casterLights();
      return { before, after, reassigned: JSON.stringify(before.map(l => l.pos)) !== JSON.stringify(after.map(l => l.pos)) };
    })()`;
    await compare('build-rotate-stop', { action: () => js(rotate(70, 40)) });
    const nodes = await js(`${H}.pickNodes(6)`);
    log('candidate nodes ' + JSON.stringify(nodes));
    if (nodes.length < 4) throw Error('Not enough building nodes near the build camera: ' + JSON.stringify(nodes));
    await compare('node-move', { action: async () => { await js(`${H}.moveNode(${JSON.stringify(nodes[0].id)}, 2.5, 1.5)`); await js(`${H}.step(2)`); return nodes[0]; } });
    await compare('node-delete', { action: async () => { await js(`${H}.removeNode(${JSON.stringify(nodes[1].id)})`); await js(`${H}.step(2)`); return nodes[1]; } });
    await compare('node-add', { action: async () => { await js(`${H}.cloneNode(${JSON.stringify(nodes[2].id)}, 'shadow-check-clone', -3, 2)`); await js(`${H}.step(2)`); return nodes[2]; } });
    await compare('clock-plus-2h', { action: async () => { await setHour(14); return 14; } });
    await compare('quality-high-medium-high', { action: async () => {
      await js(`window.artDesk.setQuality('medium')`); await js(`${H}.step(60)`);
      const mid = await js('window.artDesk.getQuality().active');
      await js(`window.artDesk.setQuality(${JSON.stringify(a.quality)})`); await js(`${H}.step(60)`);
      return { mid, back: await js('window.artDesk.getQuality().active') };
    } });
    // 隔离与负控（白天）
    await compare('neg-content', { negative: true, skip: 'content', action: async () => { await js(`${H}.moveNode(${JSON.stringify(nodes[3].id)}, 3, -2)`); await js(`${H}.frames(2)`); return nodes[3]; } });
    await compare('iso-camera', { skip: ['content'], action: async () => ({ moved: await js(translate(40, 25, 30)), rotated: await js(rotate(-60, 20, true)) }) });
    await compare('neg-camera', { negative: true, skip: ['content', 'camera'], action: async () => ({ moved: await js(translate(-40, -25, 30)), rotated: await js(rotate(50, 20, true)) }) });
    // 太阳转动时引擎也会挪级联占位灯（camera 来源），所以太阳这一对再多 skip 一个 camera，才是只靠太阳阈值的检验
    await compare('iso-sun', { skip: ['content', 'camera'], action: () => setHourFrozen(16) });
    await compare('neg-sun', { negative: true, skip: ['content', 'camera', 'sun'], action: () => setHourFrozen(18) });
    // 夜景
    await setMode('walk');
    await compare('night-walk-static', { action: async () => { await setHour(22); return js(`${H}.casterLights()`); } });
    await compare('night-walk-past-lamp', { action: async () => {
      const lamps = await js(`${H}.casterLights()`);
      const me = await js('(() => { const s = window.artDesk.playMode.getState(); return [s.x, s.z]; })()');
      if (!lamps.length) return { lamps };
      const lamp = lamps.map(l => ({ ...l, d: Math.hypot(l.pos[0] - me[0], l.pos[2] - me[1]) })).sort((x, y) => x.d - y.d)[0];
      // 先朝路灯转身（panWalk 改朝向，与拖动画面同一条路径），再按住 W 走过去
      const face = `(() => { const d = window.artDesk; const s = d.playMode.getState(); const want = Math.atan2(${lamp.pos[0]} - s.x, ${lamp.pos[2]} - s.z);
        const yaw = d.playMode.getHumanAvatar().rotation.y; let dy = want - yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); d.playMode.panWalk(-dy / 0.004, 0); return dy; })()`;
      await js(face); await js(`${H}.step(4)`);
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'W' });
      let minD = Infinity;
      for (let i = 0; i < 12; i++) {
        await js(`${H}.step(10)`);
        const s = await js('(() => { const s = window.artDesk.playMode.getState(); return [s.x, s.z]; })()');
        minD = Math.min(minD, Math.hypot(lamp.pos[0] - s[0], lamp.pos[2] - s[1]));
      }
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'W' });
      await js(`${H}.step(30)`);
      return { lamp: lamp.name, lampPos: lamp.pos, startDist: +lamp.d.toFixed(2), minDist: +minD.toFixed(2) };
    } });
    // 灯变化：建造模式平移取景，灯池按新相机位置重排投影路灯（位置变了）。动作期间不推进时间。
    await setMode('build');
    await compare('iso-lights', { skip: ['content'], action: async () => {
      const r = await js(translate(28, -10, 30)); r.inconclusive = !r.reassigned; return r;
    } });
    await compare('neg-lights', { negative: true, skip: ['content', 'lights'], action: async () => {
      const r = await js(translate(-28, 10, 30)); r.inconclusive = !r.reassigned; return r;
    } });

    const scenarios = results.filter(r => !r.negative), negatives = results.filter(r => r.negative);
    const ok = results.every(r => r.pass) && (!!a.only || (negatives.length === 4 && scenarios.length >= 14));
    const report = { tool: 'nc-shadow-check', version: 1, at: new Date().toISOString(), git: L.gitInfo(), url: `/?quality=${a.quality}`, readyWallMs,
      waitFrames: a.wait, threshold: a.threshold, ok, summary: { scenarios: scenarios.length, scenariosConsistent: scenarios.filter(r => r.consistent).length,
        negatives: negatives.length, negativesRed: negatives.filter(r => !r.consistent).length },
      clockIntercepts: clockHits.length, consoleErrors: ctx.errors.slice(0, 20), results };
    fs.writeFileSync(path.join(out, 'shadow-check.json'), JSON.stringify(report, null, 1), 'utf8');
    console.log('RESULT ' + JSON.stringify({ out, ok, ...report.summary }));
    if (!ok) process.exitCode = 1;
  } finally {
    try { ctx.dbg.detach(); } catch { /* 已断开 */ }
    ctx.win.destroy();
    ctx.cleanup();
  }
}

if (process.type === 'browser') {
  // main() 在成功时 app.exit(0)；这里要把「不一致」变成非零退出码
  const { app } = require('electron');
  for (const stream of [process.stdout, process.stderr]) stream.on('error', error => { if (error.code !== 'EPIPE') throw error; });
  setTimeout(() => { console.error('FAIL Run timed out'); app.exit(1); }, 900000).unref();
  run().then(() => app.exit(process.exitCode || 0), error => { console.error('FAIL ' + (error.stack || error.message)); app.exit(1); });
} else {
  L.main(run, 900000);
}
