// Run after build-public-web.mjs with Puppeteer on the Node module path.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const puppeteer = createRequire(import.meta.url)('puppeteer');
const dir = await mkdtemp(path.join(tmpdir(), 'ugc-browser-'));
process.env.WISH_DATA_DIR = dir;
process.env.ART_DESK_STATE = path.join(dir, '.state');
const { createServer } = await import('../server.mjs');
const browser = await puppeteer.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] });

async function check(publicMode, visit) {
  const server = await createServer({
    publicMode, authDisabled: !publicMode, allowDemoLogin: true, xOAuth: { clientId: '' },
    privateBetaLock: true, betaAccessCodes: ['fixture'], ugcSnapshotPath: '',
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const page = await browser.newPage();
  try {
    const failures = [];
    const calls = [];
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      if (url.protocol.startsWith('http') && url.origin !== origin) return request.abort();
      if (url.pathname.startsWith('/api/')) calls.push(url.pathname);
      return request.continue();
    });
    page.on('response', response => {
      if (response.status() >= 400) failures.push([new URL(response.url()).pathname, response.status()]);
    });
    page.on('pageerror', error => failures.push(error.message));
    page.on('console', msg => { if (msg.type() === 'error') failures.push(msg.text().slice(0, 120)); });
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.evaluateOnNewDocument(() => sessionStorage.setItem('agl:niceCityWelcomeSeen', '1'));
    await page.goto(origin + '/?renderer=webgl' + (publicMode ? '' : '&scene=sandbox'));
    await page.waitForFunction(() => window.artDesk?.stats().nodeCount > 0);
    await visit(page, calls, origin);
    assert.deepEqual(failures, []);
  } finally {
    await page.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

try {
  await check(true, async (page, calls, origin) => {
    const submit = (selector, values) => page.$eval(selector, (form, data) => {
      for (const [key, value] of Object.entries(data)) form.elements[key].value = value;
      form.requestSubmit();
    }, values);
    await page.waitForFunction(() => artDesk.playMode.getMode() === 'walk');
    const visible = selector => page.evaluate(sel => !!document.querySelector(sel)?.offsetHeight, selector);
    for (const el of ['mode-drive', 'plots-pill', 'budget-toggle', 'minimap', 'drive-bar']) {
      assert.equal(await visible('[data-el=' + el + ']'), false, el);
    }
    assert(await visible('[data-el=connect-btn]'));
    await page.click('[data-el=more-btn]');
    await page.click('[data-mact=map]');
    assert(await visible('[data-el=minimap]'));
    await page.click('[data-el=mode-build]');
    await page.waitForFunction(() => !artDesk.playMode.isPlaying());
    assert(await visible('[data-el=budget-toggle]'));
    await page.focus('#view');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => artDesk.playMode.getMode() === 'walk');
    await page.click('[data-el=mode-build]');
    for (const [action, id] of [['quality', 'quality-menu'], ['view-mode', 'view-menu']]) {
      await page.click('[data-el=more-btn]');
      await page.click('[data-mact=' + action + ']');
      await page.waitForSelector('#' + id, { visible: true });
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('b');
    assert(await page.$eval('#dock', el => el.hidden));
    await page.click('[data-el=capsule]');
    await page.focus('[data-tab=open]');
    await page.keyboard.press('ArrowRight');
    await submit('[data-form=waitlist]', { email: 'test@example.org', xHandle: '@test' });
    await page.waitForFunction(() => document.querySelector('[data-form=waitlist]').elements.email.value === '');
    await submit('[data-form=beta-verify]', { betaCode: 'fixture' });
    await page.waitForFunction(() => artDesk.worldShell.getFeatureState().betaUnlocked);
    await page.evaluate(() => {
      artDesk.worldShell.closeDrawer();
      artDesk.worldShell.openWelcomeModal({ focusAuth: true });
    });
    await submit('[data-wform=dev-x-login]', { xHandle: 'BrowserTest' });
    await page.waitForFunction(() => artDesk.worldShell.getAuthState().authenticated);
    await page.click('[data-el=lm-like-btn]');
    await page.waitForFunction(() => document.querySelector('[data-el=lm-like-btn]').getAttribute('aria-pressed') === 'true');
    await page.click('[data-el=open-guestbook]');
    await page.click('[data-kind=collab_request]');
    const id = await page.evaluate(() => artDesk.plotHud.getFocus().nodeId);
    await submit('[data-el=gb-form]', { text: 'test proposal',
      proposal: JSON.stringify({ ops: [{ op: 'patch', id, patch: { name: 'Proposal' } }] }) });
    await page.waitForFunction(() => document.querySelector('[data-el=gb-body]').textContent.includes('test proposal'));
    const auth = origin + '/api/v4/auth/device/';
    const { userCode, deviceCode } = await (await fetch(auth + 'code', { method: 'POST', body: '{}' })).json();
    await page.goto(origin + '/?renderer=webgl&device_code=' + encodeURIComponent(userCode));
    await page.waitForFunction(() => window.artDesk?.stats().nodeCount > 0);
    await page.click('[data-dact=terms]');
    await page.click('[data-consent=connect]');
    await page.click('[data-dact=approve-device]');
    await page.waitForSelector('[data-dact=revoke]');
    const token = await fetch(auth + 'token', { method: 'POST', body: JSON.stringify({ deviceCode }) });
    assert.equal(token.status, 200);
    await page.click('dialog.nc-arrival[open] [data-enter=hidden]');
    await page.click('[data-el=connect-btn]');
    await page.click('[data-dact=revoke]');
    await page.waitForSelector('[data-dact=revoke]', { hidden: true });
    await page.evaluate(() => {
      artDesk.worldShell.closeConnectModal();
      artDesk.worldShell.openDrawer('private');
    });
    await submit('[data-form=beta-verify]', { betaCode: 'fixture' });
    await page.waitForSelector('[data-act=quick-create-studio]');
    await Promise.all([page.waitForNavigation(), page.click('[data-act=quick-create-studio]')]);
    await page.waitForFunction(() => window.artDesk?.stats().nodeCount > 0);
    await page.click('[data-el=budget-toggle]');
    const parcel = page.waitForResponse(r => r.url().endsWith('/parcels/claim'));
    await page.click('[data-el=claim]');
    assert.equal((await parcel).status(), 201);
    assert(calls.every(c => c.startsWith('/api/v4/') && !c.startsWith('/api/v4/public/world/private-')));
  });
  await check(false, async (page, calls) => {
    assert(await page.$eval('#dock', el => !el.hidden));
    assert(calls.includes('/api/events'));
    assert(!calls.some(c => c.startsWith('/api/v4/') && !c.endsWith('/features')));
  });
  console.log('Public v4 and local collaboration browser probes passed');
} finally {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
}
