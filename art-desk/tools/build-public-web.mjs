#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { atomicWrite } from '../server/lib/common.mjs';
import { checkFluent } from './build-fluent.mjs';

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
    build.onLoad({ filter: /[\\/]gltf-loader\.js$/ }, async ({ path: filename }) => {
      if (filename !== path.join(src, 'objects', 'gltf-loader.js')) return;
      const source = await fs.readFile(filename, 'utf8');
      return { contents: replaceRequired(source, /\.\.\/\.\.\/vendor\//, '../vendor/'), loader: 'js' };
    });
  },
};

await checkFluent();
const fluentLicense = await fs.readFile(path.join(desk, 'vendor/fluent/LICENSE'), 'utf8');
const [script, cssSources, htmlSource] = await Promise.all([
  esbuild.build({
    entryPoints: [path.join(src, 'desk.js')],
    format: 'esm', bundle: true, minify: true, sourcemap: false, legalComments: 'none', write: false,
    banner: { js: '/*! Mozilla Project Fluent · @fluent/bundle 0.19.1 · https://github.com/projectfluent/fluent.js\n' + fluentLicense + '*/' },
    external: ['three', 'three/webgpu', 'three/tsl', 'three/addons/*'],
    plugins: [publicObjects],
  }),
  Promise.all(['desk.css', 'src/ugc/ugc-styles.css','src/ugc/life.css'].map((file) => fs.readFile(path.join(desk, file), 'utf8'))),
  fs.readFile(path.join(desk, 'index.html'), 'utf8'),
]);
cssSources.push(await fs.readFile(path.join(src, 'ugc/forecast.css'), 'utf8'));
const css = await esbuild.transform(cssSources.join('\n'), {
  loader: 'css', minify: true, sourcemap: false, legalComments: 'none',
});
// Start the large shared modules and the nested CSM import chain alongside
// the entry chunk. Use the page's actual versioned URLs and leave evaluation
// to the module script, after the import map is installed.
const { imports } = JSON.parse(htmlSource.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
const warmModules = [
  imports['three/webgpu'], './vendor/three/build/three.core.js',
  imports['three/tsl'], imports['three/addons/'] + 'csm/CSMShadowNode.js',
];
let html = replaceRequired(htmlSource, /<head>/, '<head>\n<base href="/art-desk/">');
html = replaceRequired(html, /<\/head>/, warmModules.map(href =>
  `<link rel="modulepreload" href="${href}">\n`).join('') + '</head>');
html = replaceRequired(html, /<link rel="stylesheet" href="\.\/desk\.css[^"]*">/, '<link rel="stylesheet" href="./dist/app.bundle.css">');
html = replaceRequired(html, /<link rel="stylesheet" href="\.\/src\/ugc\/forecast\.css">\r?\n/, '');
html = replaceRequired(html, /<link rel="stylesheet" href="\.\/src\/ugc\/ugc-styles\.css[^"]*">\r?\n/, '');
html = replaceRequired(html, /<link rel="stylesheet" href="\.\/src\/ugc\/life\.css[^"]*">\r?\n/, '');
html = replaceRequired(html, /<script type="module" src="\.\/src\/desk\.js[^"]*"><\/script>/,
  '<script type="module" src="./dist/desk.bundle.js"></script>');

await atomicWrite(path.join(dist, 'desk.bundle.js'), script.outputFiles[0].text);
await atomicWrite(path.join(dist, 'app.bundle.css'), css.code);
await atomicWrite(path.join(dist, 'index.html'), html);
console.log(`Public web built in ${dist}`);
