import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server.mjs';
import { runRelay } from './public-relay.mjs';

// The server boundary ends here. No fixture records, fabricated sessions or direct store reads.
test('public relay • fresh cities, two owners and external tools over loopback HTTP', async t => {
  const mailbox = new Map();
  let now = Date.now();
  const server = await createServer({
    publicMode: true, privateBetaLock: true, selfServeWorlds: true, allowDemoLogin: false, loginInviteRequired: false,
    now: () => now,
    ugcSnapshotPath: '', vaultSink: {}, xOAuth: {clientId: ''},
    sendCityMail: async ({to, text}) => {
      assert.match(to, /@example\.org$/);
      const code = text.match(/\b[0-9]{6}\b/)?.[0];
      if (code) mailbox.set(to, code);
    },
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  });
  await runRelay({
    origin: 'http://127.0.0.1:' + server.address().port,
    readCode(email) {
      assert.ok(mailbox.has(email), 'missing local delivery');
      const code = mailbox.get(email);
      mailbox.delete(email);
      return code;
    },
    confirmOpen({version,labels}) {
      assert.ok(version && labels.en && labels.ja && labels['zh-CN']);
      return {version,accepted:true,commercialGameUse:true,commercialTrainable:true,
        researchTrainable:true,thirdPartyAssetCleared:true};
    },
    advanceTo(time) {
      assert.ok(time > now);
      now = time;
    },
    report: message => t.diagnostic(message),
  });
});
