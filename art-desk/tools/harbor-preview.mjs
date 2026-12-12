// Replays an isolated multi-parcel example through the public APIs. No real email, X, or external agent.
import {fileURLToPath,pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {readFile,access} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {harborLots, harborName} from './harbor-recipe.mjs';

export async function openCity(src,port=0) {
  const desk=path.join(src,'art-desk');
  await access(path.join(desk,'dist','index.html'));
  const {createServer}=await import(pathToFileURL(path.join(desk,'server','server.mjs')));
  const {createUgcStore}=await import(pathToFileURL(path.join(desk,'server','lib','ugc-store.mjs')));

  const ugcStore=createUgcStore({publicMode:true,selfServeWorlds:true,privateBetaLock:false,allowDemoLogin:true,
    publicOrigin:'',cityMailEnv:{},xSocial:false,
    xOAuth:{clientId:'',clientSecret:'',apiRelayKey:'',apiBase:'https://api.x.com'}});
  const server=await createServer({publicMode:true,ugcStore,vaultSink:{}});
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  async function api(route,token,data,method=data?'POST':'GET') {
    const response=await fetch(origin+'/api/v4'+route,{method,redirect:'error',
      headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),
        ...(route.endsWith('/act')?{'idempotency-key':data.requestId}:{})},
      body:JSON.stringify(data)});
    const json=await response.json();
    if(!response.ok)throw Error(route+' '+response.status+' '+json.error?.code+' '+JSON.stringify(json.error?.details||{}).slice(0,400));
    return json;
  }
  const worldSlug='lumen-bay';
  const url=origin+'/?world='+worldSlug+'&basin=sound&lang=zh-CN&quality=high';
  // Test identities live only on this disposable loopback server. Both the
  // owner and the editor use public HTTP. No seed registry or imported DB.
  async function build(){
    const scopes=['world:read','scene:commit','mod.publish','play.act','life.act'];
    let count=0;
    const lots=harborLots();
    for(const [id,{gx,gz,ops}] of lots) {
      const name=count===0?'fern':'plot_'+id;
      const owner=(await api('/auth/demo-login',null,{userId:'x_'+name,displayName:name})).token;
      if(!count)await api('/worlds',owner,{slug:worldSlug,name:harborName['zh-CN'],nameI18n:harborName,mode:'open'});
      const {deviceCode,userCode}=await api('/auth/device/code',null,{scopes,agentName:ops[0].node.name,worldSlug});
      await api('/auth/device/approve',owner,{scopes,userCode,worldSlug});
      const editor=(await api('/auth/device/token',null,{deviceCode})).accessToken;
      await api('/worlds/'+worldSlug+'/parcels/claim',editor,{gx,gz});
      try{
        await api('/gai/v4/worlds/'+worldSlug+'/commits',editor,{requestId:'arrival-'+id,ops});
      } catch(e){throw Error(id+' '+e.message)}
      count+=ops.length;
    }
    return {lots:lots.size,count};
  }
  return {api,server,origin,url,build};
}

if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.argv[2]||18771);
  assert(Number.isInteger(port) && (port===0 || port>1023 && port<=65535));
  const city=await openCity(path.resolve(fileURLToPath(new URL('../../',import.meta.url))),port);
  try {
    console.log('Local disposable preview:',await city.build(),city.url);
    if(!port)city.server.close();
  }catch(e){city.server.close();throw e}
}
