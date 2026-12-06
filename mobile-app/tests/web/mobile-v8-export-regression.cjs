const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto'),vm=require('node:vm');
const {runtime}=require('./mobile-drawing-full-dom-regression.cjs');
const cases=[];
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
async function immediateRejection(promise,code='cancelled'){
 let timeout;try{return await Promise.race([promise.then(()=>{throw Error('Expected export rejection');},error=>{assert.equal(error.code,code);return error;}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Cancellation did not settle within 100ms')),100);})]);}finally{clearTimeout(timeout);}
}
async function run(){
 const env=await runtime(),{win,doc,engine,until,byId,click,change}=env,api=win.MobileMapExport;
 const tiny=new Blob([Buffer.alloc(80)],{type:'image/png'});
 function bridge(){let saved=[],cancelled=0;return{saved,get cancelled(){return cancelled;},begin:(filename)=>{saved.push(filename);return JSON.stringify({ok:true,session:'s'+saved.length,state:'receiving'});},append:(_s,i)=>JSON.stringify({ok:true,nextIndex:i+1}),finish:()=>JSON.stringify({ok:true,state:'complete',uri:'content://test/'+saved.length,path:'Pictures/R6Maps/'+saved.length+'.png'}),cancel:()=>{cancelled++;return JSON.stringify({ok:true});}};}
 try{
  await until(()=>engine.getState().annotations.ready);
  const bank=win.MobileMapData.maps.find(m=>m.id==='bank'),remote=JSON.parse(JSON.stringify(win.MobileMapData.maps));remote.find(m=>m.id==='bank').revision++;
  const host={__R6_OFFLINE__:{maps:{}}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../mobile-app/web/img/maps/bank.js'),'utf8'),{window:host});
  const updatedSvg=host.__R6_OFFLINE__.maps.bank.replace('<svg ','<svg data-v8-release="updated" '),box=updatedSvg.match(/viewBox="([^"]+)"/)[1].split(/[\s,]+/).map(Number);
  let releaseInstall,requestStarted=false,installed=null;const delayed=new Promise(resolve=>{releaseInstall=resolve;});
  win.fetch=async raw=>{const url=new URL(raw,win.location.href),json=value=>({ok:true,json:async()=>value});
   if(url.pathname==='/api/maps/status')return json({ok:true,installed:installed?[installed]:[]});
   if(url.pathname==='/api/maps/check')return json({ok:true,maps:remote,checkedAt:Date.now()});
   if(url.pathname==='/api/maps/install'){requestStarted=true;await delayed;installed={...remote.find(m=>m.id==='bank'),viewBox:box,floorIds:[...new Set([...updatedSvg.matchAll(/id="Floor (-?\d+)"/g)].map(m=>+m[1]))],sha256:crypto.createHash('sha256').update(updatedSvg).digest('hex'),bytes:Buffer.byteLength(updatedSvg),updatedAt:Date.now()};return json({ok:true,map:installed});}
   if(url.pathname==='/api/maps/cached/bank.svg')return{ok:true,text:async()=>updatedSvg};throw Error('Unexpected endpoint '+url.pathname);
  };
  click('map-switch');click('update-open');await win.MobileMapUpdates.check();const installing=win.MobileMapUpdates.installPending();await until(()=>requestStarted);click('updates-close');click('close-picker');
  const initialGeneration=engine.getState().sourceGeneration,frames=[],firstBridge=bridge();let idle=0;
  const onIdle=()=>{assert.equal(api.isBusy(),false);idle++;};win.addEventListener('r6-map-export-idle',onIdle);
  const completed=await api.exportFloors(engine,[1,0],{bridge:firstBridge,rasterize:async frame=>{frames.push(frame.svg.includes('data-v8-release="updated"'));
   if(frames.length===1){releaseInstall();await installing;assert.equal(engine.getState().sourceGeneration,initialGeneration);assert.equal(byId('map-left').querySelector('svg').hasAttribute('data-v8-release'),false);}
   return tiny;
  }});
  assert.equal(completed.length,2);assert.deepEqual(frames,[false,false]);assert.equal(idle,1);
  await until(()=>byId('map-left').querySelector('svg')?.getAttribute('data-v8-release')==='updated');assert.ok(engine.getState().sourceGeneration>initialGeneration);
  cases.push('background update completion stays deferred for the entire two-floor export; both images use the original SVG and the updated map loads after the busy=false idle event');

  await until(()=>engine.getState().annotations.ready);const direct=bridge();
  const directError=await api.exportFloors(engine,[1,0],{bridge:direct,rasterize:async()=>{await engine.loadMap(bank);return tiny;}}).then(()=>{throw Error('Expected direct reload rejection');},error=>error);
  assert.equal(directError.code,'source_changed');assert.equal(directError.partialResults.length,0);assert.equal(direct.saved.length,0);assert.equal(api.isBusy(),false);
  cases.push('direct same-ID map reload changes sourceGeneration and rejects the export before saving a stale frame');

  await until(()=>engine.getState().annotations.ready);const partial=bridge();let rendered=0;
  const partialError=await api.exportFloors(engine,[1,0],{bridge:partial,rasterize:async()=>{if(++rendered===2)await engine.loadMap(bank);return tiny;}}).then(()=>{throw Error('Expected partial reload rejection');},error=>error);
  assert.equal(partialError.code,'source_changed');assert.equal(partialError.partialResults.length,1);assert.equal(partialError.partialResults[0].floor,1);assert.equal(partial.saved.length,1);assert.equal(api.isBusy(),false);
  cases.push('a source change after one confirmed save preserves that partial result and refuses the second image');

  await until(()=>engine.getState().annotations.ready);const namesBefore=bank.floors.map(f=>({...f})),naming=bridge();let seen=0;
  try{await api.exportFloors(engine,[1,0],{bridge:naming,rasterize:async()=>{if(++seen===1)bank.floors.forEach(f=>{f.label='unexpected-new-label';});return tiny;}});assert.equal(naming.saved.some(name=>name.includes('unexpected-new-label')),false);}finally{bank.floors=namesBefore;}
  cases.push('the batch freezes floor names before catalogue mutation instead of mixing new names into old-source images');

  let generation=1,releaseSnapshot;const snapshot=new Promise(resolve=>{releaseSnapshot=resolve;});
  const slowEngine={getState:()=>({mapId:'bank',sourceGeneration:generation,availableFloors:[1],markers:[]}),configureFloorSvg:()=>new win.DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"/>','image/svg+xml').documentElement,getDrawingFloorSnapshot:()=>snapshot,getAnnotationFloorSnapshot:async()=>({records:[]})};
  const snapshotPending=api.composeFloor(slowEngine,1,{});generation++;releaseSnapshot({strokes:[]});await assert.rejects(snapshotPending,error=>error.code==='source_changed');
  const ctrlSnapshot=new AbortController();slowEngine.getDrawingFloorSnapshot=()=>new Promise(()=>{});const cancelledSnapshot=api.composeFloor(slowEngine,1,{signal:ctrlSnapshot.signal});ctrlSnapshot.abort();await immediateRejection(cancelledSnapshot);
  cases.push('source checks also guard asynchronous snapshot reads, and an unresolved snapshot wait cancels immediately');

  // Standalone adapters expose async boundaries and resource release. They do
  // not claim to execute a browser Canvas or an Android image decoder.
  const old={Image:win.Image,Blob:win.Blob,create:doc.createElement,objectURL:win.URL.createObjectURL,revoke:win.URL.revokeObjectURL,setTimeout:win.setTimeout,clearTimeout:win.clearTimeout};
  const images=[],canvases=[],urls=new Set(),longTimers=new Set();let draws=0,toBlobCallback=null,urlCounter=0;
  win.Blob=Blob;
  win.setTimeout=function(callback,ms){const id=old.setTimeout.call(win,callback,ms);if(ms>=30000)longTimers.add(id);return id;};win.clearTimeout=function(id){longTimers.delete(id);return old.clearTimeout.call(win,id);};
  win.URL.createObjectURL=()=>{const url='blob:controlled-'+(++urlCounter);urls.add(url);return url;};win.URL.revokeObjectURL=url=>urls.delete(url);
  win.Image=class{constructor(){images.push(this);this.naturalWidth=16;this.naturalHeight=9;}set src(value){this.address=value;}get src(){return this.address;}};
  doc.createElement=function(name){if(name!=='canvas')return old.create.call(doc,name);const canvas={width:0,height:0,getContext(){return{fillRect(){},drawImage(){draws++;}};},toDataURL(){return'data:image/png;base64,AAAA';},toBlob(callback){toBlobCallback=callback;}};canvases.push(canvas);return canvas;};
  const blank={svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"/>',width:4096,height:2304};
  try{
   let ctrl=new AbortController(),pending=api.prepareRasterImages({...blank,svg:'<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/webp;base64,AAAA"/></svg>'},{signal:ctrl.signal});await until(()=>images.length&&images.at(-1).onload);const webp=images.at(-1),lateWebp=webp.onload;ctrl.abort();await immediateRejection(pending);
   assert.equal(webp.src,'');assert.equal(webp.onload,null);assert.equal(webp.onerror,null);assert.equal(longTimers.size,0);assert.equal(canvases.at(-1).width,1);lateWebp();await tick();assert.equal(draws,0);
   cases.push('abort during WebP layer decoding settles within 100ms, detaches handlers, clears its timer and source, releases its canvas and ignores late decoder callbacks');

   ctrl=new AbortController();const oldCount=images.length;pending=api.rasterize(blank,{signal:ctrl.signal});await until(()=>images.length>oldCount&&images.at(-1).onload);const svg=images.at(-1),lateSvg=svg.onload;ctrl.abort();await immediateRejection(pending);
   assert.equal(svg.src,'');assert.equal(svg.onload,null);assert.equal(svg.onerror,null);assert.equal(longTimers.size,0);assert.equal(urls.size,0);assert.equal(canvases.at(-1).width,1);lateSvg();await tick();assert.equal(draws,0);
   cases.push('abort during whole-floor SVG decoding settles within 100ms and revokes the Blob URL instead of waiting for the 60-second timeout');

   ctrl=new AbortController();const beforeBlob=images.length;pending=api.rasterize(blank,{signal:ctrl.signal});await until(()=>images.length>beforeBlob&&images.at(-1).onload);images.at(-1).onload();await until(()=>toBlobCallback);const lateBlob=toBlobCallback;ctrl.abort();await immediateRejection(pending);assert.equal(urls.size,0);assert.equal(longTimers.size,0);assert.equal(canvases.at(-1).width,1);lateBlob(tiny);await tick();assert.equal(urls.size,0);
   cases.push('abort while Canvas.toBlob is pending releases the canvas, URL and encoding timer; a late PNG callback cannot revive the cancelled job');

   ctrl=new AbortController();let finishConversion;pending=api.prepareRasterImages({...blank,svg:'<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/webp;base64,AAAA"/></svg>'},{signal:ctrl.signal,convertImage:()=>new Promise(resolve=>{finishConversion=resolve;})});await until(()=>finishConversion);ctrl.abort();await immediateRejection(pending);finishConversion('data:image/png;base64,AAAA');await tick();
   cases.push('an injected asynchronous layer converter observes the same cancellation boundary and cannot mutate the export after abort');
  }finally{win.Image=old.Image;win.Blob=old.Blob;doc.createElement=old.create;win.URL.createObjectURL=old.objectURL;win.URL.revokeObjectURL=old.revoke;win.setTimeout=old.setTimeout;win.clearTimeout=old.clearTimeout;}

  const permission=bridge();permission.begin=()=>JSON.stringify({ok:true,session:'permission',state:'awaiting_permission'});let polls=0;permission.status=()=>{polls++;return JSON.stringify({ok:true,state:'awaiting_permission'});};
  let ctrl=new AbortController();const permissionWait=api.savePng(tiny,{width:4096,height:2304,floor:1},'test.png',{bridge:permission,signal:ctrl.signal});ctrl.abort();await immediateRejection(permissionWait);assert.equal(permission.cancelled,1);assert.equal(polls,0);
  cases.push('cancellation interrupts the legacy-permission polling delay immediately and cleans up the native session without another status call');

  const interrupted=bridge();let releaseBuffer,appends=0;interrupted.append=()=>{appends++;throw Error('Should not append cancelled bytes');};const stuckBlob={size:80,slice:()=>({arrayBuffer:()=>new Promise(resolve=>{releaseBuffer=resolve;})})};
  ctrl=new AbortController();const readWait=api.savePng(stuckBlob,{width:4096,height:2304,floor:1},'test.png',{bridge:interrupted,signal:ctrl.signal});await until(()=>releaseBuffer);ctrl.abort();await immediateRejection(readWait);releaseBuffer(new ArrayBuffer(80));await tick();assert.equal(appends,0);assert.equal(interrupted.cancelled,1);
  cases.push('aborting a pending PNG chunk read cancels its native session and prevents a late buffer from being appended');

  let count=0;ctrl=new AbortController();const cancelledBatch=bridge();const cancelError=await api.exportFloors(engine,[1,0],{bridge:cancelledBatch,signal:ctrl.signal,rasterize:async()=>{if(++count===2){ctrl.abort();await new Promise(()=>{});}return tiny;}}).then(()=>{throw Error('Expected batch cancellation');},error=>error);
  assert.equal(cancelError.code,'cancelled');assert.equal(cancelError.partialResults.length,1);assert.equal(cancelledBatch.saved.length,1);assert.equal(api.isBusy(),false);
  cases.push('multi-floor cancellation retains earlier confirmed media results, never saves the cancelled floor and releases global busy state');

  for (const committed of [true, false]) {
    const controller = new AbortController(), gallery = bridge();
    gallery.finish = () => {
      controller.abort();
      return JSON.stringify({ok:true,state:'saving'});
    };
    gallery.cancel = session => JSON.stringify(committed
      ? {ok:true,state:'complete',session,uri:'content://media/314',path:'Pictures/R6Maps/first.png'}
      : {ok:false,state:'cancelled',session});
    const error = await api.exportFloors(engine, [1,0], {bridge:gallery,signal:controller.signal,rasterize:async()=>tiny})
      .then(() => { throw Error('Remaining floor should have been cancelled'); }, reason => reason);
    assert.equal(error.code, 'cancelled');
    assert.equal(gallery.saved.length, 1);
    assert.deepEqual(Array.from(error.partialResults, item => item.floor), committed ? [1] : []);
    if (committed) assert.equal(error.partialResults[0].uri, 'content://media/314');
    cases.push(committed ? 'Cancellation racing a completed gallery commit retains its native receipt and skips the next floor.'
      : 'Cancellation accepted before gallery commit counts zero saves and skips the next floor.');
  }

  // Direct engine reloads above exercise the export core. Load through the app
  // before exercising its dialog, so its map readiness state is updated too.
  await env.choose('bank');

  // Keep the full shipped UI; replace only the native export result to inject a
  // 6K memory error and then check that a lower-quality retry is user initiated.
  const originalExporter=win.MobileMapExport;let attempts=0;win.MobileMapExport={exportFloors:async()=>{attempts++;throw Error('手机暂时无法创建导出画布，请使用 4096 像素重试');}};
  click('export-open');change('export-resolution','6144');click('export-start');await until(()=>!byId('export-start').disabled);assert.equal(attempts,1);assert.equal(byId('export-resolution').value,'4096');assert.match(byId('export-status').textContent,/已切换为 4096.*可直接重试/);assert.equal(byId('export-results').hidden,true);
  cases.push('a failed 6K canvas attempt selects 4K for the next explicit retry, shows no success and never silently generates or saves a lower-resolution image');
  let rejectUI,captured;win.MobileMapExport.exportFloors=async(_e,_f,options)=>{captured=options;return new Promise((_resolve,reject)=>{rejectUI=reject;options.signal.addEventListener('abort',()=>reject(Object.assign(Error('已取消'),{code:'cancelled',partialResults:[{floor:1,width:4096,height:2304,filename:'one.png',uri:'content://test/1'}]})));});};
  click('export-start');assert.equal(byId('export-close').disabled,true);assert.equal(byId('export-close').textContent,'×');click('export-cancel');captured.onProgress({message:'late inaccurate progress'});assert.doesNotMatch(byId('export-status').textContent,/late inaccurate/);await until(()=>!byId('export-start').disabled);assert.equal(byId('export-close').disabled,false);assert.equal(byId('export-results').children.length,1);assert.match(byId('export-status').textContent,/已取消.*已保存 1 张/);click('export-close');assert.equal(byId('map-stage').inert,false);win.MobileMapExport=originalExporter;
  cases.push('cancelled export UI ignores late progress, restores all controls, keeps confirmed partial images visible and permits closing the dialog');

  win.removeEventListener('r6-map-export-idle',onIdle);assert.equal(env.errors.length,0);
  const report={pass:true,scope:'Real shipped app/updater/engine/export code in JSDOM and fake-indexeddb; controlled native HTTP/gallery and Canvas/Image async adapters; no browser, WebView or Android device execution',cases};fs.writeFileSync(path.join(__dirname,'mobile-v8-export-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
 }finally{engine.destroy();env.dom.window.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
