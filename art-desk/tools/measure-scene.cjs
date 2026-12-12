// From the repo root: electron art-desk/tools/measure-scene.cjs PORT high build
// Capture one stationary viewpoint per fresh process in a local public preview.
// Pin quality before the pipeline starts. The first 60 rAFs after selecting mode
// are reported separately from the next 120. Counts exclude GPU query readback.
// GPU timings only sum observable render passes. Short passes can quantize to zero.
// Estimates cover builtins in this checkout, not catalog assets or per-frame work.
// Keep the image, JSON and isolated session in the generated local .tmp directory.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// One full geometry pass before frustum culling, excluding environment, shadows and
// postprocessing. A material array produces one draw per visible geometry group.
function countGeometry(content) {
  const totals = { drawCalls: 0, triangles: 0, lines: 0, points: 0 };
  content?.traverseVisible(object => {
    const g = object.geometry;
    if (!g || !object.material) return;
    const instances = object.isInstancedMesh ? object.count : 1;
    if (!instances) return;
    const end = Math.min(g.index?.count ?? g.attributes.position.count, g.drawRange.start + g.drawRange.count);
    const grouped = Array.isArray(object.material);
    for (const group of grouped ? g.groups : [{ start: 0, count: end }]) {
      const material = grouped ? object.material[group.materialIndex] : object.material;
      if (!material?.visible) continue;
      const first = Math.max(group.start, g.drawRange.start);
      const count = Math.min(group.start + group.count, end) - first;
      if (count <= 0) continue;
      totals.drawCalls++;
      if (object.isMesh) totals.triangles += Math.floor(count / 3) * instances;
      else if (object.isLineSegments) totals.lines += Math.floor(count / 2) * instances;
      else if (object.isLine) totals.lines += (count - 1) * instances;
      else if (object.isPoints) totals.points += count * instances;
    }
  });
  return totals;
}

function summary(values) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const p = q => Number(sorted[Math.ceil(sorted.length * q) - 1].toFixed(3));
  return { count: values.length, p50: p(0.50), p95: p(0.95), p99: p(0.99), max: p(1) };
}

// Runs in the sandboxed renderer. Measure raw frame spacing separately from GPU
// timestamp readback. Sum render passes by actual Three frame id (not wall time).
async function measure(count, mode) {
  const desk = window.artDesk;
  const renderer = window.__desk.renderer;
  const backend = renderer.backend;
  const device = backend.device;
  const adapter = device?.adapterInfo;
  const raf = () => new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  if (!backend.isWebGPUBackend || !desk.stats().nodeCount) throw Error('Expected a loaded WebGPU scene');
  const sample = async (size, last) => {
    const frames = [];
    for (let i = 0; i < size; i++) {
      const now = await raf();
      const { drawCalls, triangles } = desk.stats();
      frames.push({ ms: +(now - last).toFixed(3), drawCalls, triangles });
      last = now;
    }
    return frames;
  };
  const start = performance.now();
  desk.playMode.setMode(mode);
  const startup = await sample(60, start);
  const stats = desk.stats();
  const nodes = Array.from(desk.runtime.nodes, ([id, rec]) =>
    ({ id, kind: rec.json.kind, geometry: rec.content ? count(rec.content) : null }));
  const camera = { position: desk.camera.position.toArray(), rotation: desk.camera.quaternion.toArray() };
  const samples = await sample(120, await raf());
  const gpu = [];
  const supported = !!device.features.has('timestamp-query');
  if (supported) {
    const previous = backend.trackTimestamp;
    backend.trackTimestamp = true;
    try {
      const seen = new Set();
      for (let i = 0; i < 15; i++) {
        for (let j = 0; j < 8; j++) await raf();
        await renderer.resolveTimestampsAsync('render');
        const frames = new Map();
        for (const [uid, ms] of backend.timestampQueryPool.render.timestamps) {
          const frame = Number(uid.match(/:f(\d+)$/)?.[1]);
          if (!Number.isInteger(frame) || !Number.isFinite(ms) || ms < 0) throw Error('Invalid WebGPU timestamp');
          if (seen.has(frame)) continue;
          const record = frames.get(frame) || { frame, passes: 0, zeroDurationPasses: 0, ms: 0 };
          record.passes++;
          if (ms === 0) record.zeroDurationPasses++;
          record.ms += ms;
          frames.set(frame, record);
        }
        for (const [frame, record] of frames) {
          seen.add(frame);
          gpu.push(record);
        }
      }
      if (!gpu.some(row => row.ms > 0)) throw Error('Timestamp query produced no timings');
    } finally {
      backend.trackTimestamp = previous;
    }
  }
  if (desk.stats().rev !== stats.rev || desk.stats().nodeCount !== nodes.length) {
    throw Error('World changed during measurement');
  }
  const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    b => b.toString(16).padStart(2, '0')).join('');
  const scene = Array.from(desk.runtime.nodes, ([id, { json: n }]) =>
    [id, n.kind, n.parent, n.transform, n.params, n.overrides]).sort(([a], [b]) => a.localeCompare(b, 'en'));
  const sceneSha256 = await digest(new TextEncoder().encode(JSON.stringify(scene)));
  const bundle = document.querySelector('script[src*="desk.bundle.js"]');
  const response = bundle && await fetch(bundle.src, { mode: 'same-origin', cache: 'force-cache' });
  const bundleSha256 = response?.ok ? await digest(await response.arrayBuffer()) : null;
  return { stats, camera, nodes, mode: desk.playMode.getMode(), startup, samples, gpu, supported, sceneSha256, bundleSha256,
    adapter: { vendor: adapter?.vendor, architecture: adapter?.architecture } };
}

async function run() {
  const { app, BrowserWindow } = require('electron');
  const [port, quality = 'high', mode = 'build'] = process.argv.slice(2);
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535 || !['high', 'medium', 'low'].includes(quality)
    || !['build', 'walk', 'drive'].includes(mode)) throw Error('Expected a local preview port, quality and mode');
  const dir = path.join(process.cwd(), '.tmp');
  fs.mkdirSync(dir, { recursive: true });
  const output = fs.mkdtempSync(path.join(dir, 'scene-measure-'));
  app.setPath('userData', path.join(output, 'session'));
  for (const flag of ['mute-audio', 'disable-backgrounding-occluded-windows', 'disable-renderer-backgrounding']) {
    app.commandLine.appendSwitch(flag);
  }
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  await app.whenReady();
  const win = new BrowserWindow({ width: 1366, height: 768, useContentSize: true, show: false, frame: false,
    webPreferences: { backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = win.webContents;
  const errors = [];
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('console-message', event => { if (event.level === 'error') errors.push(event.message.slice(0, 200)); });
  const js = source => wc.executeJavaScript(source);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  win.setBounds({ x: -4500, y: 0, width: 1366, height: 768 });
  win.showInactive();
  const start = Date.now();
  await win.loadURL('http://127.0.0.1:' + port + '/?quality=' + quality);
  while (!await js("!!window.artDesk?.runtime.nodes.size && !document.getElementById('nc-preloader')?.offsetWidth")) {
    if (Date.now() - start > 45000) throw Error('World did not finish loading');
    await sleep(120);
  }
  const readyMs = Date.now() - start;
  const result = await js(`(${measure})(${countGeometry}, '${mode}')`);
  if (result.mode !== mode || result.stats.quality !== quality) throw Error('Requested mode or quality unavailable');
  const gate = path.join(__dirname, '../server/lib/public-asset-gate.mjs');
  const { BUILTIN_KIND_BUDGETS } = await import(pathToFileURL(gate).href);
  const over = [];
  for (const node of result.nodes) {
    const estimate = BUILTIN_KIND_BUDGETS[node.kind];
    node.estimate = estimate || null;
    if (!node.geometry) throw Error('Missing node content: ' + node.id);
    if (estimate && (node.geometry.triangles > estimate.triangles || node.geometry.drawCalls > estimate.drawCalls)) {
      over.push(node.id);
    }
  }
  const metrics = {
    readyMs, startupRafMs: summary(result.startup.map(s => s.ms)),
    rafMs: summary(result.samples.map(s => s.ms)), gpuRenderPassMs: summary(result.gpu.map(s => s.ms)),
    passesPerFrame: summary(result.gpu.map(s => s.passes)),
    zeroDurationPassesPerFrame: summary(result.gpu.map(s => s.zeroDurationPasses)),
    drawCalls: summary(result.samples.map(s => s.drawCalls)), triangles: summary(result.samples.map(s => s.triangles)),
    overBuiltinGeometryEstimate: over,
  };
  fs.writeFileSync(path.join(output, 'view.png'), (await wc.capturePage()).toPNG());
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({
    at: new Date().toISOString(), electron: process.versions.electron, metrics, ...result,
  }, null, 2));
  console.log(JSON.stringify({ output, metrics, adapter: result.adapter, supported: result.supported }));
  if (errors.length) throw Error(errors[0]);
}

module.exports = { countGeometry, summary };
if (process.type === 'browser' && process.versions.electron) {
  for (const stream of [process.stdout, process.stderr]) {
    stream.on('error', error => { if (error.code !== 'EPIPE') throw error; });
  }
  const { app } = require('electron');
  const fail = error => { console.error(error.message); app.exit(1); };
  setTimeout(() => fail(Error('Scene measurement timed out')), 90000).unref();
  run().then(() => app.exit(0), fail);
}
