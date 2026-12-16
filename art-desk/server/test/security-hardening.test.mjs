import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as nodeModule from 'node:module';
import { createServer } from '../server.mjs';
import { auditOssHygiene } from '../../tools/oss-hygiene-check.mjs';
import { exportOssRepo, shouldExcludeRelPath } from '../../tools/export-oss-repo.mjs';

async function startServer(t, options) {
  const server = await createServer({ ...options, ugcSnapshotPath: '' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = `http://127.0.0.1:${server.address().port}`;
  return (route, init) => fetch(address + route, { redirect: 'manual', ...init });
}

test('public mode exposes v4 and the static whitelist while closing legacy routes', async (t) => {
  const request = await startServer(t, { publicMode: true, allowDemoLogin: false, xOAuth: { clientId: '' } });
  assert.deepEqual(await (await request('/api/auth/me')).json(), {
    authenticated: false, publicMode: true, feishuEnabled: false, members: [],
  });
  const legacy = [
    '/api/auth/feishu/login', '/api/auth/feishu/callback', '/api/auth/agent-connect',
    '/api/auth/login', '/api/ops', '/api/undo', '/api/redo', '/api/plans',
    '/api/plans/apply', '/api/scenes', '/api/history', '/api/rollback',
    '/api/scene?id=tokyo', '/api/tickets', '/api/gai/wishdesk/polite-coast/state',
  ];
  for (const route of legacy) {
    for (const method of ['GET', 'POST']) {
      assert.equal((await request(route, { method })).status, 404, `${method} ${route}`);
    }
  }
  assert.equal((await request('/api/v4/public/world/polite-coast/head.json')).status, 200);
  const me = await (await request('/api/v4/auth/me')).json();
  assert.deepEqual(me.providers, { xOAuth: false, demoLogin: false });
  const demo = await request('/api/v4/auth/demo-login', { method: 'POST', body: 'invalid-json' });
  assert.equal(demo.status, 403);
  assert.equal((await demo.json()).error.code, 'DEMO_LOGIN_DISABLED');
  const login = await request('/api/v4/auth/x/login');
  assert.equal(login.status, 503);
  assert.equal((await login.json()).error.code, 'X_OAUTH_NOT_CONFIGURED');

  const prefix = '/art-desk/';
  const cli = await fs.readFile(new URL('../../tools/wishdesk-connect.mjs', import.meta.url), 'utf8');
  for (const route of ['/wishdesk-connect.mjs', '/art-desk/tools/wishdesk-connect.mjs']) {
    const res = await request(route);
    assert.equal(res.status, 200, route);
    assert.match(res.headers.get('content-type'), /javascript/);
    assert.equal(await res.text(), cli);
  }
  for (const [route, file, mime] of [
    ['/wishdesk-contract.mjs', 'tools/wishdesk-contract.mjs', /javascript/],
    ['/art-desk/tools/wishdesk-contract.mjs', 'tools/wishdesk-contract.mjs', /javascript/],
    ['/creator-guide.md', 'docs/creator-guide.md', /markdown/],
  ]) {
    const res = await request(route);
    assert.equal(res.status, 200, route);
    assert.match(res.headers.get('content-type'), mime);
    assert.equal(await res.text(), await fs.readFile(new URL('../../' + file, import.meta.url), 'utf8'));
  }
  for (const file of ['desk.css', 'assets/catalog.json', 'scenes/polite-coast.json', 'vendor/three/build/three.webgpu.js']) {
    assert.equal((await request(prefix + file)).status, 200, file);
  }
  for (const file of [
    'docs/creator-guide.md', 'docs/open-ugc-v4-contracts.md', 'deploy/example.conf', 'pipelines/example.json', 'server/server.mjs',
    'skills/example.js', 'tools/export-oss-repo.mjs', 'plans/example.json', '.env.local', 'CLAUDE.md',
    'assets/polyfork/model.glb', 'assets/showcase/teardown-vault/model.glb', 'assets/showcase/mama-secret.glb',
    'scenes/tokyo.json', ['scenes/mama', 'house.json'].join('-'), 'src/objects/mama-prop.js',
    'src/objects/%2emetadata.js', 'src%5cdesk.js', 'assets/showcase/%2e%2e%2f..%2fserver/server.mjs',
    'dist/desk.bundle.js.map', 'dist/desk.0123456789abcdef.js.map', 'dist/.git/config.js', 'vendor/three/types.d.ts', 'bases/mama-level.json',
  ]) {
    assert.equal((await request(prefix + file)).status, 404, file);
  }
  for (const route of ['/README.md', '/art-desk/no-such-file', '/not-an-entry.html']) {
    assert.equal((await request(route)).status, 404, route);
  }

  const built = await fs.stat(new URL('../../dist/index.html', import.meta.url)).then((info) => info.isFile(), () => false);
  for (const route of ['/', '/worlds/polite-coast', '/worlds/moon-bay', '/art-desk/', '/art-desk/index.html']) {
    const res = await request(route);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    const html = await res.text();
    if (route === '/' && built) {
      assert.doesNotMatch(html, /type="importmap"/);
      assert.match(html, /\/worlds\/moon-bay/);
      continue;
    }
    assert.match(html, /type="importmap"/);
    assert.match(html, built ? /\.\/dist\/desk\.[0-9a-f]{16}\.js"/ : /\.\/src\/desk\.js/);
    assert.match(html, built ? /\.\/dist\/desk\.[0-9a-f]{16}\.css"/ : /\.\/desk\.css/);
  }
  assert.equal((await request(prefix + 'src/desk.js')).status, built ? 404 : 200);
  if (built) {
    const html = await fs.readFile(new URL('../../dist/index.html', import.meta.url), 'utf8');
    const [, scriptName] = html.match(/\.\/dist\/(desk\.[0-9a-f]{16}\.js)"/);
    const [, cssName] = html.match(/\.\/dist\/(desk\.[0-9a-f]{16}\.css)"/);
    assert.equal((await request(prefix + `dist/${scriptName}.map`)).status, 404);
    const bundle = await request(prefix + `dist/${scriptName}`);
    assert.equal(bundle.status, 200);
    const source = await bundle.text();
    assert.doesNotMatch(source, /sourceMappingURL|\.\/objects\/|mama-char-parts/);
    assert.match(source, /\.\.\/vendor\/three\/addons\/libs\/draco/);
    assert.doesNotMatch(source, /Multiple instances of Three\.js/);
    assert.equal((await request(prefix + `dist/${cssName}`, { method: 'HEAD' })).status, 200);
    // Three ships as hashed, whitespace-stripped dist modules: the desk bundle and WebGPU share one core.
    assert.doesNotMatch(html + source, /vendor\/three\/build\//);
    const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
    assert.equal(imports.three, imports['three/webgpu']);
    const [, webgpuName] = imports.three.match(/^\.\/dist\/(app\.[0-9a-f]{16}\.js)$/);
    const [, tslName] = imports['three/tsl'].match(/^\.\/dist\/(app\.[0-9a-f]{16}\.js)$/);
    const three = {};
    for (const name of [webgpuName, tslName]) {
      const res = await request(prefix + `dist/${name}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
      assert.match(res.headers.get('content-type'), /^text\/javascript/);
      three[name] = await res.text();
    }
    const cores = new Set([...three[webgpuName].matchAll(/\bfrom"\.\/(app\.[0-9a-f]{16}\.js)"/g)].map((match) => match[1]));
    assert.equal(cores.size, 1);
    const [coreName] = cores;
    assert.deepEqual([...new Set([...source.matchAll(/["']\.\/(app\.[0-9a-f]{16}\.js)["']/g)].map((match) => match[1]))], [coreName]);
    three[coreName] = await (await request(prefix + `dist/${coreName}`)).text();
    const preloads = [...html.matchAll(/<link rel="modulepreload" href="\.\/dist\/([^"]+)">/g)].map((match) => match[1]).sort();
    assert.deepEqual(preloads, [webgpuName, coreName, tslName].sort());
    // Every add-on the entry bundle statically imports, plus its nested static imports, is warmed
    // at the exact import-map URL, once each; dynamic-only add-ons and non-script paths are not.
    const allPreloads = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((match) => match[1]);
    assert.equal(new Set(allPreloads).size, allPreloads.length);
    const addonPreloads = allPreloads.filter((href) => href.startsWith(imports['three/addons/']))
      .map((href) => href.slice(imports['three/addons/'].length)).sort();
    assert.equal(allPreloads.length, preloads.length + addonPreloads.length);
    const staticAddons = [...source.matchAll(/\bimport(?:[^"'()]*?\bfrom)?\s*["']three\/addons\/([^"']+)["']/g)].map((match) => match[1]);
    assert.deepEqual(addonPreloads, [...new Set([...staticAddons, 'csm/CSMFrustum.js'])].sort());
    assert.ok(staticAddons.includes('csm/CSMShadowNode.js'));
    assert.ok(addonPreloads.every((file) => file.endsWith('.js')));
    assert.ok(!addonPreloads.some((file) => file.startsWith('libs/')));
    for (const file of addonPreloads) {
      const res = await request(prefix + 'vendor/three/addons/' + file, { method: 'HEAD' });
      assert.equal(res.status, 200, file);
      assert.match(res.headers.get('content-type'), /^text\/javascript/, file);
    }
    const license = await fs.readFile(new URL('../../vendor/three/LICENSE', import.meta.url), 'utf8');
    for (const [name, text] of Object.entries(three)) {
      assert.ok(text.includes(license), name);
      assert.match(text, /^\/\*\*\s*\* @license\s*\* Copyright [^*]+Three\.js Authors\s*\* SPDX-License-Identifier: MIT\s*\*\//, name);
    }
  }
});

test('local development still serves ordinary source files and scenes', async (t) => {
  const request = await startServer(t, { publicMode: false, privateBetaLock: false });
  assert.equal((await request('/art-desk/src/desk.js')).status, 200);
  assert.equal((await request('/art-desk/scenes/showcase.json')).status, 200);
  assert.equal((await request('/art-desk/src/objects/mama-prop.js')).status, 404);
  const features = await (await request('/api/v4/public/features')).json();
  assert.deepEqual(features.features, { privateStudio: 'open', teamRooms: 'open', createOpenWorld: 'open' });
});

test('OSS export and independent audit both isolate snapshots, WAL and interrupted atomic writes under custom state paths', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'art-desk-oss-state-'));
  const sourceDir = path.join(root, 'source'), outDir = path.join(root, 'public');
  const privateFiles = [
    'ugc-v4-store.json', 'ugc-v4-store.json.wal', 'UGC-V4-STORE.JSON.42.1700000000000.a5z0.TMP',
    'ugc-v4-store.json.wal.bak', 'ugc-v4-store.json.tmp',
  ];
  const publicFiles = ['ugc-v4-store.mjs', 'guide-ugc-v4-store.json', 'ugc-v4-store.jsonlines', 'public.json'];
  const templates = ['README.oss.md', 'CONTRIBUTING.oss.md', 'LICENSE.oss'];
  t.after(async () => {
    for (const base of [sourceDir, outDir]) {
      for (const file of [...privateFiles, ...publicFiles]) await fs.rm(path.join(base, 'local', file), { force: true });
      await fs.rmdir(path.join(base, 'local'));
      for (const file of templates) {
        const name = base === sourceDir ? path.join('art-desk', file) : file.replace('.oss', '');
        await fs.rm(path.join(base, name), { force: true });
      }
      await fs.rmdir(path.join(base, 'art-desk'));
      await fs.rmdir(base);
    }
    await fs.rmdir(root);
  });
  await fs.mkdir(path.join(sourceDir, 'art-desk'), { recursive: true });
  await fs.mkdir(path.join(sourceDir, 'local'));
  for (const file of templates) await fs.writeFile(path.join(sourceDir, 'art-desk', file), 'example', 'utf8');
  for (const file of [...privateFiles, ...publicFiles]) {
    await fs.writeFile(path.join(sourceDir, 'local', file), 'example', 'utf8');
  }
  const report = await exportOssRepo({ sourceDir, outDir });
  assert.equal(report.ok, true);
  assert.deepEqual((await fs.readdir(path.join(outDir, 'local'))).sort(), [...publicFiles].sort());
  for (const file of privateFiles) {
    assert.equal(shouldExcludeRelPath('local\\' + file), true);
    assert.equal(shouldExcludeRelPath(file), true);
  }
  assert.equal(shouldExcludeRelPath('art-desk/.state/other.json'), true);
  assert.equal(shouldExcludeRelPath('PRIVATE-VAULT/other.json'), true);
  assert.equal(shouldExcludeRelPath('src/state/other.json'), false);
  const audit = await auditOssHygiene(sourceDir);
  assert.equal(audit.ok, false);
  assert.deepEqual(audit.findings.map(f=>f.path).sort(), privateFiles.map(file=>'local/'+file).sort());
  assert.ok(audit.findings.every(f=>f.rule==='private-vault-data'));
});

test('OSS audit rejects internal paths and embedded references', async (t) => {
  const splitTerms = [
    ['ai-model-data-demand', 'research'], ['open-ugc-platform', 'plan'],
    ['LAUNCH', 'RUNBOOK'], ['nginx', 'agentgamelab'], ['mama', 'house'],
    ['character', 'blueprint'], ['wish', 'ledger'],
  ];
  const keywords = [...splitTerms.map((parts) => parts.join('-')), 'GOAL' + '.md', ['毛', '祺', '晟'].join('')];
  const internalPaths = [
    ...[0, 1, 5, 6].map((index) => `art-desk/docs/${keywords[index]}${index === 5 ? '-pipeline' : ''}.md`),
    `art-desk/docs/${keywords[7]}`, 'art-desk/docs/nano3-art-desk-pipeline.md',
    'art-desk/docs/legal/CREATOR-DEVELOPER-AGREEMENT-DRAFT.md',
    ...['deploy', 'pipelines', 'skills', 'dist'].map((dir) => `art-desk/${dir}/example.js`),
    ...[keywords[4], 'tokyo', 'open-world', 'open-world-2'].map((scene) => `art-desk/scenes/${scene}.json`),
  ];
  assert.equal(shouldExcludeRelPath('art-desk/scenes/polite-coast.json'), false);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'art-desk-oss-check-'));
  const files = [];
  const folders = new Set();
  t.after(async () => {
    for (const file of files) await fs.rm(file, { force: true });
    for (const folder of [...folders].sort((a, b) => b.length - a.length)) await fs.rmdir(folder);
    await fs.rmdir(dir);
  });
  for (const relative of internalPaths) {
    assert.equal(shouldExcludeRelPath(relative), true, relative);
    const file = path.join(dir, relative);
    const folder = path.dirname(file);
    await fs.mkdir(folder, { recursive: true });
    for (let current = folder; current !== dir; current = path.dirname(current)) folders.add(current);
    files.push(file);
    await fs.writeFile(file, 'test', 'utf8');
  }
  for (const [index, word] of keywords.entries()) {
    const file = path.join(dir, `reference-${index}.txt`);
    files.push(file);
    await fs.writeFile(file, `Internal reference: ${word}`, 'utf8');
  }
  const audit = await auditOssHygiene(dir);
  assert.equal(audit.ok, false);
  assert.equal(audit.findings.filter(({ rule }) => rule === 'internal-open-core-content').length, keywords.length);
  assert.ok(audit.findings.some(({ rule }) => rule === 'internal-open-core-path'));
});

test('the built page reaches hashed Three modules with the vendored exports on one instance', async (t) => {
  const index = new URL('../../dist/index.html', import.meta.url);
  const html = await fs.readFile(index, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (html === null) return t.skip('public web not built');
  if (typeof nodeModule.registerHooks !== 'function') return t.skip('module hooks unavailable');
  const desk = new URL('../../', import.meta.url);
  const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  // The page resolves map entries against <base href="/art-desk/">, which is the art-desk directory.
  const hooks = nodeModule.registerHooks({
    resolve(specifier, context, next) {
      const target = imports[specifier] ?? (specifier.startsWith('three/addons/')
        ? imports['three/addons/'] + specifier.slice('three/addons/'.length) : undefined);
      return next(target ? new URL(target, desk).href : specifier, context);
    },
  });
  try {
    const three = await import('three');
    assert.equal(await import('three/webgpu'), three);
    const tsl = await import('three/tsl');
    assert.equal(tsl.Fn, three.TSL.Fn);
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    assert.equal(Object.getPrototypeOf(OrbitControls), three.Controls);
    const webgpuText = await fs.readFile(new URL(imports.three, desk), 'utf8');
    const [, coreName] = webgpuText.match(/\bfrom"\.\/(app\.[0-9a-f]{16}\.js)"/);
    assert.equal((await import(new URL(`dist/${coreName}`, desk))).Vector3, three.Vector3);

    const vendor = await import(new URL('vendor/three/build/three.webgpu.js', desk));
    const vendorTsl = await import(new URL('vendor/three/build/three.tsl.js', desk));
    assert.notEqual(vendor, three);
    assert.deepEqual(Object.keys(three).sort(), Object.keys(vendor).sort());
    assert.deepEqual(Object.keys(tsl).sort(), Object.keys(vendorTsl).sort());
    for (const [name, value] of Object.entries(vendor)) {
      if (typeof value === 'function') assert.equal(three[name].name, value.name, name);
      else if (value === null || typeof value !== 'object') assert.equal(three[name], value, name);
    }
    for (const file of ['three.core.js', 'three.webgpu.js', 'three.tsl.js']) {
      const vendored = (await fs.stat(new URL(`vendor/three/build/${file}`, desk))).size;
      const name = { 'three.core.js': coreName, 'three.webgpu.js': imports.three.slice(7), 'three.tsl.js': imports['three/tsl'].slice(7) }[file];
      assert.ok((await fs.stat(new URL(`dist/${name}`, desk))).size < vendored, file);
    }
  } finally {
    hooks.deregister();
  }
});
