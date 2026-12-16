#!/usr/bin/env node
// 主包构成：对 art-desk/src/desk.js 做一次带 metafile 的 esbuild 打包（不写 dist），按目录与文件统计产物字节。
//   ESBUILD_PATH=<esbuild 包目录> node art-desk/tools/perf/metafile.mjs [--out .tmp/perf/bundle] [--minify]
// 默认不压缩，与 build-public-web.mjs 的 minify:false 一致。
// 局限：没有复刻 build-public-web 里把 objects/*.js 动态导入改成静态表的插件，所以 objects/ 的体积不计入（与线上主包略有出入）。
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const desk = fileURLToPath(new URL('../../', import.meta.url));
const repo = path.dirname(desk);
const args = process.argv.slice(2);
const out = path.resolve(args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(repo, '.tmp', 'perf', 'bundle'));
const minify = args.includes('--minify');
let esbuild;
for (const candidate of [process.env.ESBUILD_PATH && path.resolve(process.env.ESBUILD_PATH), 'esbuild'].filter(Boolean)) {
  try { esbuild = require(require.resolve(candidate)); break; } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
if (!esbuild?.build) { console.error('esbuild is unavailable. Set ESBUILD_PATH to its package directory.'); process.exit(2); }

const r = await esbuild.build({
  entryPoints: [path.join(desk, 'src/desk.js')],
  bundle: true, format: 'esm', minify, write: false, metafile: true, legalComments: 'none',
  outfile: path.join(out, 'x.js'),
  external: ['three', 'three/webgpu', 'three/tsl', 'three/addons/*'],
  loader: { '.css': 'text', '.svg': 'text', '.png': 'dataurl', '.json': 'json' },
  logLevel: 'silent',
});
const o = Object.values(r.metafile.outputs)[0];
const total = o.bytes;
const rel = f => f.replace(/\\/g, '/').replace(/^.*art-desk\//, '');
const by = {};
for (const [f, v] of Object.entries(o.inputs)) {
  const parts = rel(f).split('/');
  const key = parts[0] === 'src' ? (parts.length > 2 ? 'src/' + parts[1] + '/' : 'src/(root)') : parts[0] + '/';
  by[key] = (by[key] || 0) + v.bytesInOutput;
}
const rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
const top = Object.entries(o.inputs).map(([f, v]) => [rel(f), v.bytesInOutput]).sort((a, b) => b[1] - a[1]).slice(0, 18);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'bundle-composition.json'), JSON.stringify({ minify, total, byDir: rows, topFiles: top }, null, 1), 'utf8');
console.log('total', total, minify ? '(minified)' : '(not minified)');
for (const [k, b] of rows) console.log((b / total * 100).toFixed(1).padStart(5) + '%', String(b).padStart(8), k);
console.log('--- top files');
for (const [k, b] of top) console.log((b / total * 100).toFixed(1).padStart(5) + '%', String(b).padStart(8), k);
console.log('wrote ' + path.join(out, 'bundle-composition.json'));
