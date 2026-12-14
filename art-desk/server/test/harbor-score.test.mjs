import './isolate-state.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from '../server.mjs';
import { movement } from '../../src/haven/harbor-score.js';

test('Moon Bay music follows the tide, gives night precedence and follows a passenger at any hour', () => {
  assert.equal(movement(undefined, false, false), 'ebb');
  for (const phase of ['low','falling','high','rising']) {
    assert.equal(movement(phase, false, false), ['high','rising'].includes(phase) ? 'flood' : 'ebb');
    assert.equal(movement(phase, true, false), 'night');
    assert.equal(movement(phase, true, true), 'flood');
  }
});

test('public music and sky URLs refer to the shipped recordings and lighting', async t => {
  const server = await createServer({publicMode:true, ugcSnapshotPath:'', allowDemoLogin:false, xOAuth:{clientId:''}});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:'+server.address().port;
  const moduleText = file => readFile(new URL('../../src/haven/'+file,import.meta.url),'utf8');
  const score = await moduleText('harbor-score.js');
  const sky = await moduleText('basin.js');
  for (const name of ['ebb','flood','night','atmosphere']) {
    const music = name !== 'atmosphere';
    const key = music ? new RegExp(name+":\\s*'([0-9a-f]+)'").exec(score)?.[1] :
      /atmosphere\.hdr\?v=([0-9a-f]+)/.exec(sky)?.[1];
    assert.ok(key?.length >= 12, name);
    const path = music ? 'moon-bay/'+name+'.ogg' : 'haven/atmosphere.hdr';
    const response = await fetch(origin+'/art-desk/assets/showcase/'+path+'?v='+key);
    assert.equal(response.status,200);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (music) {
      assert.match(response.headers.get('content-type'),/^audio\/ogg/);
      assert.equal(bytes.toString('ascii',0,4),'OggS');
      assert.ok(bytes.subarray(0,96).includes('OpusHead'));
    }
    assert.ok(createHash('sha256').update(bytes).digest('hex').startsWith(key));
  }
});
