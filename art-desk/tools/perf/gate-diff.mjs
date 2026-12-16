#!/usr/bin/env node
// 逐字段比较两份或多份 gate.cjs 输出。纯 Node，无依赖。
//   node art-desk/tools/perf/gate-diff.mjs <base.json> <next.json> [more.json ...] [--all] [--json out.json]
// 默认只打印有差异的计数字段；毫秒字段与已知抖动字段单独标注（见 README「抖动字段」）。
// 退出码：计数字段（非抖动、非毫秒）有差异时为 1，便于脚本里判断。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// 已知随时间/时序变化的字段：不参与退出码，只展示。按两次同代码运行的实测归类，理由见 README。
export const JITTER = [
  /(^|\.)ms(\.|$)/, /Ms$/, /\.maxFrameMs$/, /\.sumFrameMs$/,
  /^meta\./, /^network\.requests\./,
  // 就绪前的请求数与重复清单实测稳定，按硬字段比；字节数会因响应里的时间戳差十几个字节。
  /^network\.wholeRun\.(requests|fromCache)$/, /^network\.(beforeReady|wholeRun)\.(wireBytes|bodyBytes)$/,
  /^network\.wholeRun\.byType\.Fetch\./, /^network\.beforeReady\.byType\.Fetch\.(wireBytes|bodyBytes)$/,
  /^network\.(beforeReady|wholeRun)\.duplicates\.(POST \/api\/v4\/telemetry\/ingest|GET \/api\/v4\/public\/world\/[^.]+\/live_pulse\.json|GET \/api\/v4\/worlds\/[^/]+\/works\/[^/]+\/reception)$/,
  /\.writeBuffer\./, /^wholeRun\./, /\.counterDelta\./, /\.mean$/, /\.min$/, /\.n$/,
  // 就绪前渲染了几帧取决于加载时序（实测 15～20 帧），逐帧工作量随之变化。
  /^beforeReady\.(frames|submit|beginRenderPass)$/,
  /^beforeReady\.counters\.(draw|drawIndexed|setBindGroup|setPipeline|submit|beginRenderPass|writeBuffer|createBindGroup|createBuffer)$/,
  // 阴影调度器明细（累计次数、最近若干帧、扫描耗时）随运行时长与采样相位变化，只展示；逐帧的 shadowMaps / shadowPasses 照常按计数比。
  /^steady\.[^.]+\.shadows\./,
];

export function flatten(obj, prefix = '', out = {}) {
  if (Array.isArray(obj)) {
    if (prefix.endsWith('duplicates')) { for (const d of obj) out[`${prefix}.${d.url}`] = d.n; return out; }
    if (prefix.endsWith('.failed')) { out[prefix] = obj.length; return out; }
    if (obj.every(v => typeof v !== 'object')) { out[prefix] = obj.join(','); return out; }
    obj.forEach((v, i) => flatten(v, `${prefix}.${i}`, out));
    return out;
  }
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
    return out;
  }
  out[prefix] = obj;
  return out;
}

export const isJitter = key => JITTER.some(re => re.test(key));

function main() {
  const args = process.argv.slice(2);
  const files = args.filter(a => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--json'));
  const all = args.includes('--all');
  const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
  if (files.length < 2) {
    console.error('Usage: node gate-diff.mjs <base.json> <next.json> [more.json ...] [--all] [--json out.json]');
    process.exit(2);
  }
  const flats = files.map(f => flatten(JSON.parse(fs.readFileSync(f, 'utf8'))));
  const keys = [...new Set(flats.flatMap(f => Object.keys(f)))].sort();
  const rows = [];
  for (const k of keys) {
    const vals = flats.map(f => f[k]);
    const same = vals.every(v => v === vals[0]);
    if (same && !all) continue;
    rows.push({ key: k, jitter: isJitter(k), values: vals });
  }
  const hard = rows.filter(r => !r.jitter && r.values.some(v => v !== r.values[0]));
  const names = files.map(f => path.basename(f));
  console.log('files: ' + names.join(' | '));
  for (const r of rows) {
    const tag = r.values.every(v => v === r.values[0]) ? 'same  ' : r.jitter ? 'jitter' : 'DIFF  ';
    console.log(`${tag} ${r.key}: ${r.values.map(v => v === undefined ? '-' : v).join(' | ')}`);
  }
  console.log(`summary: ${hard.length} counter field(s) differ, ${rows.filter(r => r.jitter).length} jitter/ms field(s) differ`);
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ files: names, rows }, null, 1), 'utf8');
  process.exitCode = hard.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
