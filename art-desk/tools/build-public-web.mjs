#!/usr/bin/env node
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { atomicWrite } from '../server/lib/common.mjs';
import { checkFluent } from './build-fluent.mjs';
import {
  applyHeadTags,
  assertNoInternalLeak,
  buildPublicGeoFiles,
  homepageHeadTags,
  sanitizePublicIndexHtml,
} from './public-geo-pages.mjs';

const desk = fileURLToPath(new URL('../', import.meta.url));
const src = path.join(desk, 'src');
const dist = path.join(desk, 'dist');
const require = createRequire(import.meta.url);
const candidates = [
  process.env.ESBUILD_PATH && path.resolve(process.env.ESBUILD_PATH),
  'esbuild',
  process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', 'vite', 'node_modules', 'esbuild'),
].filter(Boolean);
let esbuild;
for (const candidate of candidates) {
  let entry;
  try {
    entry = require.resolve(candidate);
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    continue;
  }
  esbuild = require(entry);
  break;
}
if (!esbuild?.build) throw new Error('esbuild is unavailable. Install it locally or set ESBUILD_PATH to its JS package.');

function replaceRequired(input, pattern, replacement) {
  if (!pattern.test(input)) throw new Error(`Public web build could not find ${pattern}`);
  return input.replace(pattern, replacement);
}

// Three's three prebuilt modules ship as readable source. Publish whitespace-and-comment-stripped
// copies under content-addressed dist/app.<hash>.js names: no identifier mangling or syntax
// rewrites, so class names and behaviour stay identical, and the @license header is kept inline.
// three.webgpu.js reaches three.core.js by relative path, so that one specifier is repointed at the
// hashed core; every other three import goes through the page's import map.
const threeBuild = path.join(desk, 'vendor', 'three', 'build');
const hashedName = (stem, ext, text) => `${stem}.${createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)}.${ext}`;
// Static import specifiers of a module, as esbuild parses them (strings and comments never match).
async function moduleImports(code, label, { skipDynamic = false } = {}) {
  const found = [];
  await esbuild.build({
    stdin: { contents: code, loader: 'js', sourcefile: label }, bundle: true, write: false, format: 'esm', logLevel: 'silent',
    plugins: [{ name: 'collect-imports', setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path: specifier, kind }) => {
        if (skipDynamic && kind === 'dynamic-import') return { path: specifier, external: true };
        if (kind !== 'import-statement') throw new Error(`${label} has a ${kind} import of ${specifier}`);
        found.push(specifier);
        return { path: specifier, external: true };
      });
    } }],
  });
  return [...new Set(found)].sort();
}
const threeLicense = await fs.readFile(path.join(threeBuild, '../LICENSE'), 'utf8');
async function packThree(file, imports) {
  const entry = path.join(threeBuild, file);
  const source = await fs.readFile(entry, 'utf8');
  const { code } = await esbuild.transform(source, {
    loader: 'js', format: 'esm', minifyWhitespace: true, minifyIdentifiers: false, minifySyntax: false,
    legalComments: 'inline', charset: 'utf8', sourcemap: false,
  });
  const expect = async (text, specifiers) => {
    const seen = await moduleImports(text, file);
    if (seen.join() !== [...specifiers].sort().join()) throw new Error(`${file} imports ${seen.join(', ') || 'nothing'}, expected ${specifiers.join(', ') || 'nothing'}`);
  };
  await expect(code, Object.keys(imports));
  let text = code;
  for (const [from, to] of Object.entries(imports)) {
    if (from === to) continue;
    // esbuild prints every specifier with double quotes; each one must be an import site.
    const literal = JSON.stringify(from);
    const sites = code.split(literal).length - 1;
    const statements = (code.match(new RegExp(`\\bfrom${literal.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`, 'g')) ?? []).length;
    if (!sites || sites !== statements) throw new Error(`${file} mentions ${literal} outside its import statements`);
    text = text.replaceAll(literal, JSON.stringify(to));
  }
  if (text !== code) await expect(text, Object.values(imports));
  if (!/^\/\*\*?\s*\*?\s*@license[\s\S]{0,120}SPDX-License-Identifier: MIT[\s\S]{0,20}\*\//.test(text)) throw new Error(`${file} lost its license header`);
  text += `\n/*!\n${threeLicense}*/\n`;
  return { name: hashedName('app', 'js', text), text, source: Buffer.byteLength(source) };
}
const threeCore = await packThree('three.core.js', {});
const threeWebgpu = await packThree('three.webgpu.js', { './three.core.js': `./${threeCore.name}` });
const threeTsl = await packThree('three.tsl.js', { 'three/webgpu': 'three/webgpu' });
const threeModules = { 'three.core.js': threeCore, 'three.webgpu.js': threeWebgpu, 'three.tsl.js': threeTsl };

const publicObjects = {
  name: 'public-object-modules',
  setup(build) {
    build.onLoad({ filter: /[\\/]runtime\.js$/ }, async ({ path: filename }) => {
      if (filename !== path.join(src, 'runtime.js')) return;
      const files = (await fs.readdir(path.join(src, 'objects'))).sort()
        .filter((file) => /^[a-z][a-z0-9-]*\.js$/.test(file) && !/^(?:mama-|sdf-char\.js$)/.test(file));
      const entries = files.map((file) => `${JSON.stringify(path.basename(file, '.js'))}: () => import(${JSON.stringify(`./objects/${file}`)})`);
      let contents = await fs.readFile(filename, 'utf8');
      contents = replaceRequired(contents, /^const OBJECT_DIR = .*;$/m, `const objectModules = { __proto__: null, ${entries.join(', ')} };`);
      contents = replaceRequired(contents, /const mod = await import\(new URL\([^\n]+, OBJECT_DIR\)\.href\);/,
        'const load = objectModules[kind];\n  if (!load) throw new Error(`Unsupported public object kind: ${kind}`);\n  const mod = await load();');
      return { contents, loader: 'js' };
    });
    // Source modules that Node tests load without an import map reach three.core by relative
    // path. Point that import at the hashed core the page already loads through the hashed
    // three.webgpu.js, so the bundle shares one three instance instead of inlining a copy.
    build.onResolve({ filter: /three\.core\.js$/ }, ({ path: specifier, resolveDir }) => {
      if (path.resolve(resolveDir, specifier) !== path.join(threeBuild, 'three.core.js')) return;
      return { path: `./${threeCore.name}`, external: true };
    });
    build.onLoad({ filter: /[\\/]gltf-loader\.js$/ }, async ({ path: filename }) => {
      if (filename !== path.join(src, 'objects', 'gltf-loader.js')) return;
      const source = await fs.readFile(filename, 'utf8');
      return { contents: replaceRequired(source, /\.\.\/\.\.\/vendor\//, '../vendor/'), loader: 'js' };
    });
  },
};

await checkFluent();
const fluentLicense = await fs.readFile(path.join(desk, 'vendor/fluent/LICENSE'), 'utf8');
const [script, cssSources, htmlSource, applyScript, applySource] = await Promise.all([
  esbuild.build({
    entryPoints: [path.join(src, 'desk.js')],
    format: 'esm', bundle: true, minify: true, sourcemap: false, legalComments: 'none', write: false, metafile: true,
    banner: { js: '/*! Mozilla Project Fluent · @fluent/bundle 0.19.1 · https://github.com/projectfluent/fluent.js\n' + fluentLicense + '*/' },
    external: ['three', 'three/webgpu', 'three/tsl', 'three/addons/*'],
    plugins: [publicObjects],
  }),
  Promise.all(['desk.css', 'src/ugc/ugc-styles.css','src/ugc/life.css'].map((file) => fs.readFile(path.join(desk, file), 'utf8'))),
  fs.readFile(path.join(desk, 'index.html'), 'utf8'),
  esbuild.build({
    entryPoints: [path.join(src, 'ugc/apply-standalone.js')],
    format: 'esm', bundle: true, minify: true, write: false, metafile: true,
  }),
  fs.readFile(path.join(desk, 'apply.html'), 'utf8'),
]);
if (Object.keys(applyScript.metafile.inputs).some(file => /(?:^|[\\/])(?:three[\\/]|(?:desk|runtime)\.js$)/.test(file))) {
  throw new Error('Standalone registration must not load the 3D runtime');
}
const inlinedThree = Object.keys(script.metafile.inputs).filter((file) => /(?:^|[\\/])vendor[\\/]three[\\/]/.test(file));
if (inlinedThree.length) throw new Error(`Public web bundle inlined three.js modules: ${inlinedThree.join(', ')}`);
if (/vendor\/three\/build\//.test(script.outputFiles[0].text)) throw new Error('Public web bundle still references an unhashed three build');
cssSources.push(await fs.readFile(path.join(src, 'ugc/forecast.css'), 'utf8'));
const css = await esbuild.transform(cssSources.join('\n'), {
  loader: 'css', minify: true, sourcemap: false, legalComments: 'none',
});
// Both entry pages revalidate and share one immutable stylesheet.
const scriptText = script.outputFiles[0].text;
const scriptName = hashedName('desk', 'js', scriptText);
const cssName = hashedName('desk', 'css', css.code);
const applyText = applyScript.outputFiles[0].text;
const applyName = hashedName('apply', 'js', applyText);
let applyHtml = replaceRequired(applySource, /\.\/src\/ugc\/apply-standalone\.js/, `./dist/${applyName}`);
applyHtml = replaceRequired(applyHtml, /\.\/desk\.css/, `./dist/${cssName}`);
applyHtml = replaceRequired(applyHtml, /<link rel="stylesheet" href="\.\/src\/ugc\/ugc-styles\.css">/, '');
applyHtml = replaceRequired(applyHtml, /<\/head>/, `${applyHeadTags()}\n</head>`);
// Every import-map entry for a three build file moves to its hashed copy, so the page, the
// add-ons, TSL and the desk bundle all share one core and one WebGPU module instance.
const importMapPattern = /<script type="importmap">([\s\S]*?)<\/script>/;
const importMap = JSON.parse(htmlSource.match(importMapPattern)[1]);
const { imports } = importMap;
for (const [specifier, target] of Object.entries(imports)) {
  const file = target.match(/^\.\/vendor\/three\/build\/([^?#]+)(?:[?#].*)?$/)?.[1];
  if (!file) continue;
  if (!threeModules[file]) throw new Error(`Import map entry ${specifier} points at unknown three build ${file}`);
  imports[specifier] = `./dist/${threeModules[file].name}`;
}
for (const [specifier, module] of [['three', threeWebgpu], ['three/webgpu', threeWebgpu], ['three/tsl', threeTsl]]) {
  if (imports[specifier] !== `./dist/${module.name}`) throw new Error(`Import map entry ${specifier} must resolve to the hashed ${module.name}`);
}
// Start the large shared modules and every add-on the entry chunk statically imports, plus their
// own static relative imports (CSMShadowNode → CSMFrustum), alongside the entry chunk. URLs come
// from the import map, so each preload is the exact URL the module graph fetches. Dynamic imports
// stay lazy. Leave evaluation to the module script, after the import map is installed.
const addonPrefix = 'three/addons/';
const addonRoot = path.join(desk, imports[addonPrefix]);
const entryAddons = Object.values(script.metafile.outputs)[0].imports
  .filter(({ kind, external, path: specifier }) => kind === 'import-statement' && external && specifier.startsWith(addonPrefix))
  .map(({ path: specifier }) => specifier.slice(addonPrefix.length));
const addons = new Set();
for (const queue = [...entryAddons]; queue.length;) {
  const file = queue.shift();
  if (addons.has(file)) continue;
  if (!/^(?:[\w-]+\/)*[\w.-]+\.js$/.test(file)) throw new Error(`Invalid static add-on path: ${file}`);
  addons.add(file);
  const source = await fs.readFile(path.join(addonRoot, file), 'utf8');
  for (const specifier of await moduleImports(source, `${addonPrefix}${file}`, { skipDynamic: true })) {
    if (specifier.startsWith(addonPrefix)) queue.push(specifier.slice(addonPrefix.length));
    else if (/^\.\.?\//.test(specifier)) queue.push(path.posix.join(path.posix.dirname(file), specifier));
    else if (!(specifier in imports)) throw new Error(`${addonPrefix}${file} imports ${specifier}, which the import map does not resolve`);
  }
}
const warmModules = [
  imports['three/webgpu'], `./dist/${threeCore.name}`, imports['three/tsl'],
  ...[...addons].sort().map((file) => imports[addonPrefix] + file),
];
let htmlBase = replaceRequired(htmlSource, importMapPattern,
  `<script type="importmap">\n${JSON.stringify(importMap, null, 2)}\n</script>`);
htmlBase = replaceRequired(htmlBase, /<head>/, '<head>\n<base href="/art-desk/">');
htmlBase = replaceRequired(htmlBase, /<link rel="stylesheet" href="\.\/desk\.css[^"]*">/, `<link rel="stylesheet" href="./dist/${cssName}">`);
htmlBase = replaceRequired(htmlBase, /<link rel="stylesheet" href="\.\/src\/ugc\/forecast\.css">\r?\n/, '');
htmlBase = replaceRequired(htmlBase, /<link rel="stylesheet" href="\.\/src\/ugc\/ugc-styles\.css[^"]*">\r?\n/, '');
htmlBase = replaceRequired(htmlBase, /<link rel="stylesheet" href="\.\/src\/ugc\/life\.css[^"]*">\r?\n/, '');
htmlBase = replaceRequired(htmlBase, /<script type="module" src="\.\/src\/desk\.js[^"]*"><\/script>/,
  `<script type="module" src="./dist/${scriptName}"></script>`);
const preloadTags = warmModules.map(href => `<link rel="modulepreload" href="${href}">\n`).join('');
let html = sanitizePublicIndexHtml(replaceRequired(htmlBase, /<\/head>/, `${homepageHeadTags('polite-coast')}\n${preloadTags}</head>`));
let moonBayHtml = sanitizePublicIndexHtml(
  replaceRequired(
    replaceRequired(htmlBase, /<title>[^<]*<\/title>/, '<title>Moon Bay · AgentGameLab</title>'),
    /<\/head>/,
    `${homepageHeadTags('moon-bay')}\n${preloadTags}</head>`,
  ),
);
if (/vendor\/three\/build\//.test(html)) throw new Error('Public index.html still references an unhashed three build');
assertNoInternalLeak('dist/index.html', html);
assertNoInternalLeak('dist/index-moon-bay.html', moonBayHtml);
assertNoInternalLeak('dist/apply.html', applyHtml);

// Bundles referenced by either previous page survive one more build, so a page that fetched the
// old HTML just before a release can still load its bundles. Older generations are removed.
const bundleFile = /^(?:(?:desk|app|apply)\.[0-9a-f]{16}\.(?:js|css)|desk\.bundle\.js|app\.bundle\.css)$/;
async function previousEntry(name) {
  try { return await fs.readFile(path.join(dist, name), 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}
const previousHtml = (await Promise.all(['index.html', 'apply.html'].map(previousEntry))).join('\n');
const keep = new Set([scriptName, applyName, cssName, ...Object.values(threeModules).map(({ name }) => name),
  ...[...previousHtml.matchAll(/\.\/dist\/([^"?#/]+)"/g)].map((match) => match[1])]);
// All three hashed modules are preloaded in the HTML and included in keep.

for (const module of Object.values(threeModules)) await atomicWrite(path.join(dist, module.name), module.text);
await atomicWrite(path.join(dist, scriptName), scriptText);
await atomicWrite(path.join(dist, applyName), applyText);
await atomicWrite(path.join(dist, cssName), css.code);
await atomicWrite(path.join(dist, 'apply.html'), applyHtml);
await atomicWrite(path.join(dist, 'index.html'), html);
await atomicWrite(path.join(dist, 'index-moon-bay.html'), moonBayHtml);
const geoFiles = buildPublicGeoFiles();
for (const [name, content] of Object.entries(geoFiles)) {
  assertNoInternalLeak(`dist/${name}`, content);
  await atomicWrite(path.join(dist, name), content);
}
// Copy static 1200x630 OG images and verified showcase WebP shots into dist/ so server static whitelist serves them over HTTPS.
const ogSrcDir = path.join(desk, 'assets', 'og');
try {
  for (const file of await fs.readdir(ogSrcDir)) {
    if (!/^og-[a-z0-9-]+\.png$/i.test(file)) continue;
    const buf = await fs.readFile(path.join(ogSrcDir, file));
    await fs.writeFile(path.join(dist, file), buf);
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const showcaseSrcDir = path.join(desk, 'assets', 'showcase');
try {
  for (const file of await fs.readdir(showcaseSrcDir)) {
    if (!/^shot-[a-z0-9-]+\.webp$/i.test(file)) continue;
    const buf = await fs.readFile(path.join(showcaseSrcDir, file));
    await fs.writeFile(path.join(dist, file), buf);
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
for (const file of await fs.readdir(dist)) {
  if (bundleFile.test(file) && !keep.has(file)) await fs.rm(path.join(dist, file));
}
const three = Object.entries(threeModules).map(([file, { name, text, source }]) => `${file} ${source}→${Buffer.byteLength(text)} B ${name}`);
console.log(`Public web built in ${dist}: ${scriptName}, ${applyName}, ${cssName}; ${three.join('; ')}`);
