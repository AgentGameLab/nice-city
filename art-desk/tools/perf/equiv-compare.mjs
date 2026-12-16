#!/usr/bin/env node
// 比较两组 equiv-capture.cjs 采集结果（纯 Node，无图像库）。
//   node art-desk/tools/perf/equiv-compare.mjs <dirA> <dirB> [--threshold 8] [--noise noise.json] [--out report.json] [--diff-dir dir]
// 逐镜头输出：平均绝对差 mae（0～255，RGB 三通道平均）、超过阈值的像素占比 overPct（%，任一通道差 > threshold）、
// 最大差 maxDiff、差异像素的包围盒，以及场景序列化哈希（nodes / graph / transforms）是否相同。
// --noise 传入同一份代码两次采集的比较报告（本脚本 --out 的产物），按噪声底判定每个镜头是否「超出噪声」。
// --diff-dir 写出差异热图 BMP（差异处红色，按 4 倍放大；其余为原图的暗灰）。
// 退出码：有镜头超出噪声、或 nodes/graph 哈希不同 → 1；参数错误 → 2；否则 0。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function parse(argv) {
  const o = { dirs: [], threshold: 8, noise: null, out: null, diffDir: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--threshold') o.threshold = Number(argv[++i]);
    else if (a === '--noise') o.noise = argv[++i];
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--diff-dir') o.diffDir = argv[++i];
    else if (a.startsWith('--')) throw Error('Unknown argument ' + a);
    else o.dirs.push(a);
  }
  if (o.dirs.length !== 2 || !Number.isFinite(o.threshold)) throw Error('Usage: equiv-compare.mjs <dirA> <dirB> [--threshold 8] [--noise noise.json] [--out report.json] [--diff-dir dir]');
  return o;
}

// 24 位 BMP（自底向上，行宽补齐到 4 字节）
function writeBmp(file, width, height, rgbAt) {
  const row = (width * 3 + 3) & ~3;
  const buf = Buffer.alloc(54 + row * height);
  buf.write('BM', 0); buf.writeUInt32LE(buf.length, 2); buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14); buf.writeInt32LE(width, 18); buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26); buf.writeUInt16LE(24, 28); buf.writeUInt32LE(row * height, 34);
  for (let y = 0; y < height; y++) {
    const off = 54 + (height - 1 - y) * row;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = rgbAt(x, y);
      buf[off + x * 3] = b; buf[off + x * 3 + 1] = g; buf[off + x * 3 + 2] = r;
    }
  }
  fs.writeFileSync(file, buf);
}

export function comparePixels(a, b, width, height, threshold) {
  if (a.length !== b.length || a.length !== width * height * 4) throw Error('Pixel buffers differ in size');
  let sum = 0, over = 0, max = 0, minX = width, minY = height, maxX = -1, maxY = -1;
  const n = width * height;
  for (let i = 0, p = 0; p < n; p++, i += 4) {
    const d0 = Math.abs(a[i] - b[i]), d1 = Math.abs(a[i + 1] - b[i + 1]), d2 = Math.abs(a[i + 2] - b[i + 2]);
    sum += d0 + d1 + d2;
    const m = d0 > d1 ? (d0 > d2 ? d0 : d2) : (d1 > d2 ? d1 : d2);
    if (m > max) max = m;
    if (m > threshold) {
      over++;
      const x = p % width, y = (p / width) | 0;
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return { mae: +(sum / (n * 3)).toFixed(4), overPct: +(100 * over / n).toFixed(4), overPixels: over, maxDiff: max,
    bbox: over ? [minX, minY, maxX, maxY] : null };
}

// 判定规则：同时看平均差和超阈像素占比，任一项超过「噪声底的 3 倍，且比噪声底至少多出一个绝对量」就算超出。
// 绝对量（mae 0.05、overPct 0.02%）防止噪声底为 0 时任何 1 个像素的抖动都报警。
export function verdict(m, noise) {
  if (!noise) return null;
  const maeLimit = Math.max(noise.mae * 3, noise.mae + 0.05);
  const overLimit = Math.max(noise.overPct * 3, noise.overPct + 0.02);
  const exceeds = m.mae > maeLimit || m.overPct > overLimit;
  return { exceeds, maeLimit: +maeLimit.toFixed(4), overPctLimit: +overLimit.toFixed(4) };
}

function main() {
  let o;
  try { o = parse(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exit(2); }
  const [A, B] = o.dirs.map(d => ({ dir: d, cap: JSON.parse(fs.readFileSync(path.join(d, 'capture.json'), 'utf8')) }));
  const noise = o.noise ? JSON.parse(fs.readFileSync(o.noise, 'utf8')) : null;
  if (o.diffDir) fs.mkdirSync(o.diffDir, { recursive: true });
  const rows = [];
  for (const sa of A.cap.shots) {
    const sb = B.cap.shots.find(s => s.name === sa.name);
    if (!sb) { rows.push({ name: sa.name, missing: 'B' }); continue; }
    if (sa.width !== sb.width || sa.height !== sb.height) { rows.push({ name: sa.name, sizeMismatch: [[sa.width, sa.height], [sb.width, sb.height]] }); continue; }
    const pa = fs.readFileSync(path.join(A.dir, sa.name + '.bgra'));
    const pb = fs.readFileSync(path.join(B.dir, sb.name + '.bgra'));
    const m = comparePixels(pa, pb, sa.width, sa.height, o.threshold);
    const row = { name: sa.name, ...m, pixelsIdentical: sa.pixelsSha256 === sb.pixelsSha256,
      nodesSame: sa.nodesSha256 === sb.nodesSha256, graphSame: sa.graphSha256 === sb.graphSha256, transformsSame: sa.transformsSha256 === sb.transformsSha256,
      poseSame: JSON.stringify(sa.pose) === JSON.stringify(sb.pose), appPoseSame: JSON.stringify(sa.appPose) === JSON.stringify(sb.appPose) };
    const ns = noise?.shots?.find(s => s.name === sa.name);
    if (noise) row.noise = ns ? { mae: ns.mae, overPct: ns.overPct, maxDiff: ns.maxDiff } : null;
    if (ns) row.verdict = verdict(m, ns);
    rows.push(row);
    if (o.diffDir) {
      const w = sa.width, t = o.threshold;
      writeBmp(path.join(o.diffDir, sa.name + '.diff.bmp'), w, sa.height, (x, y) => {
        const i = (y * w + x) * 4;
        const d = Math.max(Math.abs(pa[i] - pb[i]), Math.abs(pa[i + 1] - pb[i + 1]), Math.abs(pa[i + 2] - pb[i + 2]));
        const g = ((pa[i] + pa[i + 1] + pa[i + 2]) / 9) | 0;
        return d > t ? [255, Math.max(0, 255 - d * 4), 0] : d > 0 ? [Math.min(255, 60 + d * 20), g, g] : [g, g, g];
      });
    }
  }
  for (const sb of B.cap.shots) if (!A.cap.shots.some(s => s.name === sb.name)) rows.push({ name: sb.name, missing: 'A' });
  const report = { tool: 'nc-perf-equiv-compare', at: new Date().toISOString(), threshold: o.threshold,
    a: { dir: path.resolve(A.dir), commit: A.cap.git?.commit, negativeControl: A.cap.negativeControl },
    b: { dir: path.resolve(B.dir), commit: B.cap.git?.commit, negativeControl: B.cap.negativeControl },
    noiseFrom: o.noise ? path.resolve(o.noise) : null, shots: rows };
  for (const r of rows) {
    if (r.missing || r.sizeMismatch) { console.log(`${r.name}: ${r.missing ? 'missing in ' + r.missing : 'size mismatch ' + JSON.stringify(r.sizeMismatch)}`); continue; }
    const v = r.verdict ? (r.verdict.exceeds ? ' EXCEEDS-NOISE' : ' within-noise') : '';
    console.log(`${r.name}: mae=${r.mae} overPct=${r.overPct}% max=${r.maxDiff} bbox=${JSON.stringify(r.bbox)} identical=${r.pixelsIdentical} nodes=${r.nodesSame ? 'same' : 'DIFF'} graph=${r.graphSame ? 'same' : 'DIFF'} transforms=${r.transformsSame ? 'same' : 'diff'}${v}${r.noise ? ` (noise mae=${r.noise.mae} over=${r.noise.overPct}%)` : ''}`);
  }
  const bad = rows.filter(r => r.missing || r.sizeMismatch || r.verdict?.exceeds || r.nodesSame === false || r.graphSame === false);
  console.log(`summary: ${rows.length} shot(s), ${bad.length} flagged` + (noise ? '' : ' (no --noise given: only hashes judged)'));
  if (o.out) { fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true }); fs.writeFileSync(o.out, JSON.stringify(report, null, 1), 'utf8'); }
  process.exitCode = bad.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
