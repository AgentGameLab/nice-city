// Native Electron playback through the regular public map renderer.
// Usage: electron tour.cjs <new-output-directory> [width] [samples/s] [start] [end] [clock-offset] [quality] [walk|shoulder]
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {at}=require('./path.cjs');
for(const fd of [process.stdout,process.stderr])fd.on('error',e=>{if(e.code!=='EPIPE')throw e});
const [take,w='1600',rate='1',from='0',until='60',stamp='4824',quality='high',view='walk']=process.argv.slice(2);
const W=+w,H=W*9/16,fps=+rate,start=+from,end=+until;
if(!['walk','shoulder'].includes(view)||!take||![960,1152,1280,1440,1600,1920,2560,3840].includes(W)||!Number.isFinite(fps)||fps<=0||fps>60||
   !Number.isFinite(+stamp)||!(start>=0&&start<end&&end<=60)||!['high','medium','low'].includes(quality))throw Error('Invalid settings');
const root=path.resolve(__dirname,'../../..'),out=path.resolve(take);
fs.mkdirSync(out);
fs.mkdirSync(path.join(root,'.tmp'),{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(root,'.tmp','lens-')));
for(const k of ['mute-audio','disable-backgrounding-occluded-windows','disable-renderer-backgrounding'])app.commandLine.appendSwitch(k);
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('force-device-scale-factor','1');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const {openBay}=await import(pathToFileURL(path.join(__dirname,'start.mjs')).href);
 let offset=0;
 const city=await openBay({now:()=>Date.now()+offset});
 offset=+stamp*1000;
 // Isolated rehearsal accounts, ordinary HTTP requests. Nothing touches a live world.
 const api=async(route,token,data)=>{
   const r=await fetch(city.origin+'/api/v4'+route,{method:data?'POST':'GET',headers:{'content-type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...(data?.requestId?{'idempotency-key':data.requestId}:{})},body:data?JSON.stringify(data):undefined});
   const b=await r.json();if(!r.ok)throw Error(route+' '+b.error?.code);return b;
 };
 const acts=[],instrument='/gai/v5/worlds/moon-bay';
 const login=async i=>(await api('/auth/demo-login',null,{userId:'rehearsal_'+i})).token;
 const play=async(token,nodeId,event,second)=>{
   const item=(await api(instrument+'/machines?nodeId='+nodeId)).items[0];
   const {item:receipt}=await api(instrument+'/act',token,
     {kind:'world.interact',requestId:crypto.randomUUID(),expected:item.expected,args:{nodeId,event}});
   acts.push([second,nodeId,event,receipt.visual,receipt.chorus?.count]);
   return receipt;
 };
 const schedule=[[31.17,'orrery','send_sun'],[32.53,'orrery','grow_gold'],
   [49.42,'moon_organ','ebb'],[49.8,'moon_organ','kindle',4],
   [50.72,'moon_organ','swell'],[51.18,'moon_organ','kindle',5],
   [52.04,'moon_organ','moon'],[52.53,'moon_organ','kindle']];
 const player=await login(7);
 if(end>49)for(let i=0;i<4;i++)await play(await login(i),'moon_organ','kindle',-1);
 let cue=0;
 while(cue<schedule.length&&schedule[cue][0]<start) {
   const [t,id,event,guest]=schedule[cue++];
   if(id==='moon_organ'||start<34)await play(guest==null?player:await login(guest),id,event,t);
 }
 const win=new BrowserWindow({x:-4600,y:28,width:W,height:H,useContentSize:true,show:false,frame:false,webPreferences:{backgroundThrottling:false,contextIsolation:true,nodeIntegration:false,sandbox:true}});
 const wc=win.webContents;
 let phase='navigation';
 const bounded=async request=>{
   let timer;
   try {
     return await Promise.race([request,new Promise((_,reject)=>{
       timer=setTimeout(()=>reject(Error('Renderer response timeout during '+phase)),phase==='exposure'?90000:180000);
     })]);
   } finally {clearTimeout(timer)}
 };
 const js=code=>bounded(wc.executeJavaScript(code,true));
 wc.on('render-process-gone',(_e,details)=>{
   console.error('FAIL Renderer lost',details.reason);
   app.exit(1);
 });
 const waitFor=async (c,timeout=45000)=>{const e=Date.now()+timeout;while(Date.now()<e){if(await js('!!('+c+')'))return;await sleep(160)}throw Error('wait '+c)};
 const problems=new Set();
 wc.on('console-message',event=>{
   const m=String(event.message);
   if(problems.size>=5)return;
   if(event.level==='error'||/Uncaught|TypeError|validation\s*error|destroyed texture|invalid shader|invalid generated code|failed to compile|not loaded|invalid texture|device lost|Basin cliffs unavailable|Basin daylight fallback/i.test(m)){
     problems.add(m.slice(0,250));
     console.log('ERROR',m.slice(0,250));
   }
 });
 wc.session.webRequest.onErrorOccurred(({url,error})=>{
   if(!url.startsWith(city.origin+'/art-desk/assets/showcase/haven/'))return;
   const asset=path.basename(new URL(url).pathname);
   const message=asset+' '+error;
   problems.add(message); console.error('ERROR',message);
 });
 wc.setWindowOpenHandler(()=>({action:'deny'}));
 wc.session.webRequest.onBeforeRequest((d,cb)=>cb({cancel:/^https?:/.test(d.url)&&!d.url.startsWith(city.origin+'/')}));
 win.setBounds({x:-4600,y:28,width:W,height:H});win.showInactive();
 try{
   await bounded(win.loadURL(city.url.replace('quality=high','quality='+quality)));
   phase='scene load';
   await waitFor("window.artDesk?.basin && artDesk.env.cityTime && !document.getElementById('nc-preloader')?.offsetWidth",180000);
   phase='basin assets';
   await js('artDesk.basin.ready.then(()=>true)');
   phase='viewport';
   await js(`(()=>{const c=document.getElementById('view');c.style.setProperty('width','${W}px','important');c.style.setProperty('height','${H}px','important')})()`);
   await waitFor(`document.querySelector('#view').width===${W}&&document.querySelector('#view').height===${H}`);
   await sleep(1400);
   const info=await js("(()=>{const c=document.getElementById('view'),a=artDesk;return [c.width,c.height,a.stats().backend,a.runtime.nodes.size,a.env.cityTime.hour,a.env.cityTime.tideM,a.quality.preset.tier]})()");
   console.log('NATIVE',info.join(' '));if(info[2]!=='webgpu'||info[6]!==quality)throw Error('Renderer or tier');
   const walkStart=14;
   const aim=async indoor=>{
     // The observer stands to one side in the reverse angle. For
     // the walk, start at the bridge landing and take the centre aisle.
     const entrance={x:8,z:11.3-1.44*Math.min(12,Math.max(0,start-walkStart)),yaw:Math.PI};
     const point=indoor?(view==='walk'?entrance:{x:9.14,z:-9.74,yaw:-2.12}):{x:8,z:26,yaw:Math.PI};
     if(!await js('artDesk.playMode.landOnDeck('+JSON.stringify(point)+')'))throw Error('Deck unavailable');
     await sleep(500);
   };
   const atInstrument=start<34 && end>walkStart;
   if(atInstrument)await aim(true);
   const eyes=view==='walk';
   const walking=atInstrument && eyes;
   // An entry may start in either view. Check the result, not the
   // return value of the toggle (some clients return void).
   // The same observer owns every shot, even a remote establishing shot.
   // Use the normal eye view on deck as well as inside the workshop.
   {
     const eye=await js(`(()=>{const p=artDesk.playMode;
       if(p.inFirstPerson()!==${eyes})p.toggleEyes();
       return p.inFirstPerson()})()`);
     if(eye!==eyes)throw Error('Requested view unavailable');
     if(eyes)await waitFor("artDesk.playMode.inFirstPerson()&&!artDesk.playMode.getHumanAvatar().visible");
     else await sleep(180);
   }
   const footsteps=[];
   const analog=walking && await js("typeof artDesk.playMode.stickMove==='function'");
   let lensPose, moving=false;
   // A postprocessing PassNode updates once per Three animation frame.
   // Multiple canvas reads inside that frame can reuse an old world pass
   // even though the camera has advanced and final sensor samples differ.
   phase='exposure';
   const renderFrames=[],drawLog=[],rollLog=[];
   let previousFrame=-1;
   const record=async(t,grab,dt=1/24,walkStep=0)=>{
     const lens={roll:0},pose=at(t,lens);
     const [frame,image,draw,actual,step]=await js(`new Promise((resolve,reject)=>{
       const a=artDesk, render=()=>{
         try {
           const frame=a.env.renderer.info.frame;
           if(frame<=${previousFrame}){requestAnimationFrame(render);return}
           const shot=${JSON.stringify(pose)}, play=a.playMode;
           let footprint=null;
           if(${walkStep>0}){
             // Use the public walking controller, including its deck,
             // stride and wall collisions, before pointing the lens.
             const update=delta=>play.update(delta,a.runtime.elapsed,a.env.cityTime.night);
             if(${analog})update(${walkStep});
             else{
               // Keyboard-only clients have no partial stick axis.
               // Press W for the moving fraction of this timestep.
               const press=${walkStep}*(1.44/2.72);
               update(${walkStep}-press);
               const key={code:'KeyW',key:'w',cancelable:true};
               if(!play.handleKeyDown(new KeyboardEvent('keydown',key)))throw Error('Walk input rejected');
               try{update(press)}finally{window.dispatchEvent(new KeyboardEvent('keyup',key))}
             }
             const p=play.getState();
             if(!play.inFirstPerson() || !p.grounded)throw Error('Lost footing');
             shot[0]=a.camera.position.toArray();
             footprint=[p.x,p.y,p.z,p.speed];
           }else if(${atInstrument && !walking && t<34}){
             play.getHumanAvatar().userData.avatarApi.update(${dt},a.runtime.elapsed,{speed:0});
           }
           a.exposeFrame(...shot,${dt},${t>=26&&t<36?3.8:t>=8&&t<14?5.1:4.5},${lens.roll});
           const {drawCalls,triangles}=a.env.renderer.info.render;
           resolve([frame,${grab} ? document.getElementById('view').toDataURL('image/jpeg',.976).split(',')[1] : null,[drawCalls,triangles],shot,footprint]);
         }catch(error){reject(error)}
       };
       requestAnimationFrame(render);
     })`);
     if(!Number.isSafeInteger(frame)||frame<=previousFrame)throw Error('Stale render at '+t);
     previousFrame=frame;
     if(grab&&dt>0){
       lensPose=actual;
       if(step)footsteps.push([t,...step]);
       renderFrames.push(frame);
       drawLog.push(draw);
       rollLog.push(lens.roll);
     }
     return image;
   };
   for(let i=0;i<15;i++)await record(start,false);
   await sleep(450);
   // A readback drains pending pipeline and reflector compilation. The first
   // *kept* frame must see exactly the same targets as the next one.
   for(let j=0;j<3;j++)await record(start,true,0);
   const timelog=[],t0=Date.now();
   const stats=await js('(()=>{const {backend,viewport,dpr}=artDesk.stats();return {backend,viewport,dpr}})()');
   for(let i=Math.round(start*fps);i<Math.round(end*fps);i++){
     const t=i/fps;
     const advance=analog && t+1/fps>walkStart && t<26;
     if(advance!==moving){
       moving=advance;
       await js(moving
         ? 'artDesk.playMode.stickStart(0,0);artDesk.playMode.stickMove(0,-31.45);true'
         : 'artDesk.playMode.stickEnd();true');
     }
     if(i===43*fps && info[5]>1){
       if(!await js('artDesk.playMode.landOnDeck({x:24,z:16.12,yaw:Math.PI})')) throw Error('Pier unavailable');
       await record(t,false);
       await js("document.querySelector('.mb-harbor [data-action=board]').click();true");
       if(!await js('artDesk.harborStatus.aboard'))throw Error('Boat not boarded');
     }
     if(start<34&&end>49&&i===Math.ceil(48*fps)&&!await js('!!artDesk.harborStatus?.aboard'))await aim(false);
     if(cue<schedule.length && t>=schedule[cue][0]){
       const [,id,event,guest]=schedule[cue++];
       await play(guest==null?player:await login(guest),id,event,t);
       await sleep(1250); // real consumer refresh, including ETags
     }
     const substeps=Math.ceil(10/fps),dt=1/(substeps*fps);
     // Intersect each simulation step with the walking interval.
     // A preview may sample at a non-integral rate.
     const interval=j=>walking?Math.max(0,Math.min(t+(j+1)*dt,26)-Math.max(t+j*dt,walkStart)):0;
     for(let j=0;j<substeps-1;j++)await record(t,false,dt,interval(j));
     const bytes=Buffer.from(await record(t,true,dt,interval(substeps-1)),'base64');
     if(bytes.length<W*H*.015||problems.size)throw Error('Review image at '+t+' '+bytes.length);
     fs.writeFileSync(path.join(out,'f'+String(i).padStart(4,'0')+'.jpg'),bytes);
     timelog.push([i,t,...lensPose,bytes.length]);
     if(i%Math.ceil(fps*5)===0){let line=[i,t,bytes.length,(Date.now()-t0)/1000];console.log('FRAME',...line);fs.appendFileSync(path.join(out,'progress.txt'),line.join(' ')+'\n')}
   }
   if(moving)await js('artDesk.playMode.stickEnd()');
   if(walking && start<=walkStart && end>=26 && !(footsteps.at(-1)?.[3]<-5.6))throw Error('Doorway blocked');
   await js('artDesk.releaseLens()');
   if(problems.size||renderFrames.length!==timelog.length)throw Error('Incomplete render pass');
   stats.peakDrawCalls=Math.max(...drawLog.map(a=>a[0]));
   stats.peakTriangles=Math.max(...drawLog.map(a=>a[1]));
   fs.writeFileSync(path.join(out,'camera.json'),JSON.stringify({info,stats,view,footsteps,milliseconds:Date.now()-t0,timelog,renderFrames,rollLog,drawLog,acts,problems:[...problems]}));
   console.log('FINISH',timelog.length,Date.now()-t0);
 }finally{win.destroy();await city.close()}
 app.quit();
}).catch(e=>{console.error('FAIL',String(e.stack||e).slice(0,450));app.exit(1)});
