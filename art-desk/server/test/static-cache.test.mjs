import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer } from '../server.mjs';

const dist = new URL('../../dist/', import.meta.url);

async function startServer(t, options) {
  const server = await createServer({ ...options, ugcSnapshotPath: '' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = `http://127.0.0.1:${server.address().port}`;
  return (route, init) => fetch(address + route, { redirect: 'manual', ...init });
}

// A throwaway hashed bundle, so the test does not depend on a prior build.
async function fixtureBundle(t, body) {
  const name = `desk.${randomBytes(8).toString('hex')}.js`;
  const file = new URL(name, dist);
  await fs.mkdir(dist, { recursive: true });
  await fs.writeFile(file, body, 'utf8');
  t.after(() => fs.rm(file, { force: true }));
  return { name, file };
}

async function expectNotModified(request, route, etag, header = etag) {
  const res = await request(route, { headers: { 'if-none-match': header } });
  assert.equal(res.status, 304, route);
  assert.equal(res.headers.get('etag'), etag, route);
  assert.equal(await res.text(), '', route);
  return res;
}

test('hashed bundles are immutable and every static file revalidates with an ETag', async (t) => {
  const request = await startServer(t, { publicMode: true, allowDemoLogin: false, xOAuth: { clientId: '' } });
  const { name } = await fixtureBundle(t, 'export const fixture = 1;\n');

  const bundle = await request(`/art-desk/dist/${name}`);
  assert.equal(bundle.status, 200);
  assert.equal(bundle.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.match(bundle.headers.get('etag'), /^"[\w-]{32}"$/);
  assert.equal(await bundle.text(), 'export const fixture = 1;\n');
  const bundleNotModified = await expectNotModified(request, `/art-desk/dist/${name}`, bundle.headers.get('etag'));
  assert.equal(bundleNotModified.headers.get('cache-control'), 'public, max-age=31536000, immutable');

  for (const route of ['/', '/worlds/polite-coast', '/worlds/moon-bay', '/art-desk/', '/art-desk/index.html']) {
    const entry = await request(route);
    assert.equal(entry.status, 200, route);
    assert.equal(entry.headers.get('cache-control'), 'no-cache', route);
    const etag = entry.headers.get('etag');
    assert.match(etag, /^"[\w-]{32}"$/, route);
    const body = await entry.text();
    if (route === '/') assert.doesNotMatch(body, /type="importmap"/, 'portal / must not load 3D importmap');
    else assert.match(body, /type="importmap"/, route);
    // Repeated requests keep the same validator, and a weak tag from a compressing proxy still matches.
    assert.equal((await request(route, { method: 'HEAD' })).headers.get('etag'), etag, route);
    const notModified = await expectNotModified(request, route, etag);
    assert.equal(notModified.headers.get('cache-control'), 'no-cache', route);
    await expectNotModified(request, route, etag, `"stale", W/${etag}`);
    const stale = await request(route, { headers: { 'if-none-match': '"stale"' } });
    assert.equal(stale.status, 200, route);
    await stale.arrayBuffer();
  }

  for (const route of ['/art-desk/assets/catalog.json', '/art-desk/scenes/polite-coast.json',
    '/art-desk/vendor/three/build/three.core.js?v=20261211g']) {
    const res = await request(route);
    assert.equal(res.status, 200, route);
    assert.equal(res.headers.get('cache-control'), 'no-cache', route);
    await res.arrayBuffer();
    await expectNotModified(request, route, res.headers.get('etag'));
  }
});

test('a changed file gets a new ETag and the old one no longer short-circuits', async (t) => {
  const request = await startServer(t, { publicMode: true, allowDemoLogin: false, xOAuth: { clientId: '' } });
  const { name, file } = await fixtureBundle(t, 'export const v = 1;\n');
  const route = `/art-desk/dist/${name}`;
  const first = await request(route);
  const before = first.headers.get('etag');
  await first.arrayBuffer();
  await expectNotModified(request, route, before);
  await fs.writeFile(file, 'export const v = 22;\n', 'utf8');
  const changed = await request(route, { headers: { 'if-none-match': before } });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('etag'), before);
  assert.equal(await changed.text(), 'export const v = 22;\n');
});

test('identity-bearing API responses keep their cache headers and the whitelist still refuses', async (t) => {
  const request = await startServer(t, { publicMode: true, allowDemoLogin: false, xOAuth: { clientId: '' } });
  for (const route of ['/api/v4/auth/me', '/api/auth/me']) {
    const res = await request(route, { headers: { 'if-none-match': '*', cookie: 'agl_session=fixture' } });
    assert.equal(res.status, 200, route);
    assert.equal(res.headers.get('cache-control'), 'no-store', route);
    assert.equal(res.headers.get('etag'), null, route);
    await res.arrayBuffer();
  }
  const { name } = await fixtureBundle(t, 'export {};\n');
  for (const route of [`/art-desk/dist/${name}.map`, '/art-desk/dist/desk.bundle.js.map', '/art-desk/../server/server.mjs',
    '/art-desk/%2e%2e/server/server.mjs', '/art-desk/assets/showcase/%2e%2e%2f..%2fserver/server.mjs',
    '/art-desk/deploy/example.conf', '/art-desk/deploy/cf-edge/worker.mjs']) {
    const res = await request(route, { headers: { 'if-none-match': '*' } });
    assert.equal(res.status, 404, route);
    assert.equal(res.headers.get('cache-control'), 'no-store', route);
    assert.equal(res.headers.get('etag'), null, route);
    await res.arrayBuffer();
  }

  const devRequest = await startServer(t, { publicMode: false, privateBetaLock: false });
  const agentConnect = await devRequest('/api/auth/agent-connect', { headers: { 'if-none-match': '*' } });
  assert.equal(agentConnect.status, 200);
  assert.equal(agentConnect.headers.get('cache-control'), 'no-store, private');
  assert.equal(agentConnect.headers.get('etag'), null);
  await agentConnect.arrayBuffer();
  const source = await devRequest('/art-desk/src/desk.js');
  assert.equal(source.status, 200);
  assert.equal(source.headers.get('cache-control'), 'no-cache');
  await source.arrayBuffer();
  await expectNotModified(devRequest, '/art-desk/src/desk.js', source.headers.get('etag'));
});

test('all application entry aliases revalidate, share the city stylesheet and load only the registration bundle', async t => {
  for (const publicMode of [false, true]) {
    const request = await startServer(t, { publicMode });
    const city = await (await request('/worlds/polite-coast')).text();
    const css = city.match(/href="\.\/dist\/desk\.[a-f0-9]{16}\.css"/)?.[0];
    let previous;
    for (const path of ['/apply', '/apply/', '/art-desk/apply.html']) {
      const entry = await request(path);
      assert.equal(entry.status, 200);
      assert.equal(entry.headers.get('cache-control'), 'no-cache');
      await expectNotModified(request, path, entry.headers.get('etag'));
      const html = await entry.text();
      if (previous) assert.equal(html, previous);
      previous = html;
      assert.doesNotMatch(html, /importmap|modulepreload|three|webgpu|desk\.js/i);
      if (css) {
        assert.ok(html.includes(css));
        const [, file] = html.match(/src="\.\/dist\/(apply\.[0-9a-f]{16}\.js)"/);
        const script = await request('/art-desk/dist/' + file);
        assert.equal(script.headers.get('cache-control'), 'public, max-age=31536000, immutable');
        const text = await script.text();
        assert.match(text, /public\/seed-applications/);
        assert.doesNotMatch(text, /THREE\.|three\/webgpu|WebGPURenderer|import\(/);
      } else {
        assert.match(html, /src\/ugc\/apply-standalone\.js/);
      }
    }
  }
});
