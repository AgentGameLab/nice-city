// Loopback-only preview. Demo accounts are synthetic, and email and X are off.
import {access, mkdir, realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createServer as createLock} from 'node:net';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createServer} from '../../server/server.mjs';
import {createUgcStore} from '../../server/lib/ugc-store.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));

export async function openBay({port=0, now=Date.now, snapshotPath}={}) {
  if(!Number.isInteger(port)||port<0||port>65535) throw Error('Invalid port');
  await access(path.join(root,'art-desk','dist','index.html'));
  const ugcStore=createUgcStore({publicMode:true,selfServeWorlds:true,privateBetaLock:false,
    allowDemoLogin:true,now,snapshotPath,publicOrigin:'',cityMailEnv:{},xSocial:false,
    xOAuth:{clientId:'',clientSecret:'',apiRelayKey:'',apiBase:'https://api.x.com'}});
  const server=await createServer({publicMode:true,ugcStore,vaultSink:{}});
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  async function close(){
    const done=once(server,'close');
    server.close();
    server.closeAllConnections();
    await done;
    await ugcStore.flushPersistence();
  }
  return {server,origin,close,url:origin+'/?world=moon-bay&quality=high&lang=zh-CN'};
}

async function start(){
  const port=Number(process.argv[2]??18772);
  const dir=path.join(root,'.tmp','moon-bay-local');
  await mkdir(dir,{recursive:true});
  // Kernel-held exclusive writer, released even on a hard process exit.
  const canonical=await realpath(dir);
  const key=createHash('sha256').update(process.platform==='win32'?canonical.toLowerCase():canonical).digest('hex');
  const lock=createLock(socket=>socket.destroy());
  const address=process.platform==='win32'
    ? {path:'\\\\.\\pipe\\moon-bay-'+key}
    : {host:'127.0.0.1',port:30000+parseInt(key.slice(0,4),16)%10000,exclusive:true};
  lock.listen(address);
  await once(lock,'listening');
  try {
    const bay=await openBay({port,snapshotPath:path.join(dir,'store.json')});
    console.log('Local demo',bay.url);
    await new Promise(resolve=>{
      process.once('SIGINT',resolve);
      process.once('SIGTERM',resolve);
    });
    await bay.close();
  } finally {
    lock.close();
  }
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) await start();
