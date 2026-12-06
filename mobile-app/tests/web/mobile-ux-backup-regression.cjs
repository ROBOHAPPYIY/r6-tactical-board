'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const { create } = require(path.join(web,'tactical-backup.js'));
const clone = value => JSON.parse(JSON.stringify(value)), cases = [];
async function until(fn) { const end = Date.now()+8000; while (!fn()) { if(Date.now()>end) throw Error('backup UI completion timeout'); await new Promise(resolve=>setTimeout(resolve,5)); } }
function uiFixture(service, document, maps, options={}) {
  const dom = new JSDOM(fs.readFileSync(path.join(web,'index.html'),'utf8'), {url:'https://appassets.androidplatform.net/assets/index.html',runScripts:'outside-only'});
  const win=dom.window, doc=win.document, n=id=>doc.getElementById(id), encoded=Buffer.concat([Buffer.from(JSON.stringify(document)),Buffer.alloc(options.paddingBytes||0,32)]); let imported=0, opened=0, filesOpened=0, readChunks=0, validations=0, chunks=[], files=[];
  win.NativeTacticalBackup = {
    beginOpen:()=>{filesOpened++;options.onBeginOpen?.(n);return JSON.stringify({ok:true,session:'read',state:'ready',bytes:encoded.length});},
    status:session=>session==='save'?JSON.stringify({ok:true,session,state:'saved',filename:'fixture.r6tactics.json'}):JSON.stringify({ok:true,session:'read',state:'ready',bytes:encoded.length}),
    beginSave:()=>{opened++;chunks=[];return JSON.stringify({ok:true,session:'save'});},
    append:(_session,_index,data)=>{chunks.push(Buffer.from(data,'base64'));return '{"ok":true}';},
    commit:()=>{files.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));return '{"ok":true}';},
    read:(_session,offset,max)=>{readChunks++;options.onRead?.(offset,win,n);return JSON.stringify({ok:true,offset,data:encoded.subarray(offset,offset+max).toString('base64')});},
    cancel:()=>'{"ok":true}'
  };
  win.eval(fs.readFileSync(path.join(web,'backup-ui.js'),'utf8'));
  const ui=win.MobileBackupUI.create({host:win,document:doc,engine:{getState:()=>({mapId:'bank'})},getMaps:()=>maps,
    backup:{exportData:service.exportData,previewImport:service.previewImport,readImport:(...args)=>{validations++;return service.readImport(...args);},planImport:service.planImport,importData:async(...args)=>{const result=await service.importData(...args);imported++;return result;}}});
  return {win,doc,n,ui,imported:()=>imported,filesOpened:()=>filesOpened,readStats:()=>({chunks:readChunks,validations}),saved:()=>({opened,files}),close(){ui.close();win.close();}};
}

async function verifySnapshotCancel() {
 let opened=0;
 const ok=fields=>JSON.stringify({ok:true,...fields});
 const page=await fixture({configureHost(win) {
   win.NativeTacticalBackup={
     beginSave:()=>{opened++;return ok({session:'save'});},
     status:()=>ok({session:'save',state:'saved'}),
     append:()=>ok({}),commit:()=>ok({}),cancel:()=>ok({session:'save',state:'saved'})
   };
 }});
 const engine=page.engine, exportMap=engine.exportTacticalMap, storedFloors=engine.getStoredTacticalFloors, originalReset=engine._resetGesture;
 let release, waiting=false, blocked=true, idle=0, resets=0, maps=[];
 const gate=new Promise(resolve=>{release=resolve;});
 page.win.addEventListener('r6-tactical-backup-idle',()=>{idle++;});
 engine.exportTacticalMap=function(meta,...args) {
   maps.push(meta.id);
   if(blocked && maps.length>1) throw Error('cancelled export read an additional map');
   return exportMap.call(this,meta,...args);
 };
 engine.getStoredTacticalFloors=async function(...args) {
   if(blocked && maps.length===1) { waiting=true;await gate; }
   return storedFloors.apply(this,args);
 };
 engine._resetGesture=function(...args){resets++;return originalReset.apply(this,args);};
 try {
   page.click('global-settings-open');
   page.click('backup-entry');
   await until(()=>!page.byId('backup-all').disabled);
   page.click('backup-all');
   page.click('backup-save');
   await until(()=>waiting || idle>0);
   assert.equal(waiting,true);
   page.click('backup-close');
   page.click('global-settings-close');
   assert.equal(page.byId('map-stage').inert,false);
   const resetsAtCancel=resets;
   release();
   await until(()=>idle===1);
   const result={mapsObserved:maps.slice(),gestureResetsAfterCancel:resets-resetsAtCancel,savePickersAfterCancel:opened};
   assert.deepEqual(result,{mapsObserved:['bank'],gestureResetsAfterCancel:0,savePickersAfterCancel:0});
   blocked=false;maps=[];
   page.click('global-settings-open');
   page.click('backup-entry');
   await until(()=>!page.byId('backup-save').disabled);
   page.click('backup-save');
   await until(()=>page.byId('backup-status').textContent.includes('已保存 1 张地图'));
   assert.deepEqual(maps,['bank']);assert.equal(opened,1);assert.deepEqual(page.errors,[]);
   result.retriedMaps=maps;result.retryPickerOpened=true;
   return result;
 } finally {
   release();
   engine.exportTacticalMap=exportMap;engine.getStoredTacticalFloors=storedFloors;engine._resetGesture=originalReset;
   await page.close();
 }
}

async function verifyClosedRestorePreview() {
 let service,data,opened=0,holdJournal=false,enteredJournal=false;
 let releaseJournal,releaseFloors;
 const journalGate=new Promise(resolve=>{releaseJournal=resolve;});
 const floorGate=new Promise(resolve=>{releaseFloors=resolve;});
 const ok=fields=>JSON.stringify({ok:true,...fields});
 const page=await fixture({configureHost(win) {
   let api;
   Object.defineProperty(win,'MobileTacticalBackup',{configurable:true,get:()=>api,set(value){
     api=value;const make=value.create;
     value.create=(options)=>(service=make({...options,journal:{
       get:async()=>{if(holdJournal){enteredJournal=true;await journalGate;}return null;},
       put:async()=>{throw Error('preview must not write the recovery journal');},
       clear:async()=>{}
     }}));
   }});
   win.NativeTacticalBackup={
     beginOpen:()=>{opened++;return ok({session:'read',state:'ready',bytes:data.length});},
     status:()=>ok({session:'read',state:'ready',bytes:data.length}),
     read:(_id,offset,max)=>ok({offset,data:data.subarray(offset,offset+max).toString('base64')}),
     cancel:()=>ok({session:'read',state:'cancelled'})
   };
 }});
 const engine=page.engine,exportMap=engine.exportTacticalMap,storedFloors=engine.getStoredTacticalFloors;
 const originalReset=engine._resetGesture,importMap=engine.importTacticalMap;
 let waiting=false,blocked=false,idle=0,resets=0,writes=0,snapshots=[];
 function closePreview(){page.click('backup-close');page.click('global-settings-close');assert.equal(page.byId('map-stage').inert,false);}
 async function openPreview(){
   page.click('global-settings-open');page.click('backup-entry');
   await until(()=>!page.byId('backup-open-file').disabled);
   page.click('backup-open-file');
 }
 try{
   data=Buffer.from(JSON.stringify(await service.exportData(['bank','bartlett'])));
   page.win.addEventListener('r6-tactical-backup-idle',()=>{idle++;});
   engine.exportTacticalMap=function(meta,...args){
     snapshots.push(meta.id);
     return exportMap.call(this,meta,...args);
   };
   engine.getStoredTacticalFloors=async function(...args){
     if(blocked && snapshots.length===1){waiting=true;await floorGate;}
     return storedFloors.apply(this,args);
   };
   engine._resetGesture=function(...args){resets++;return originalReset.apply(this,args);};
   engine.importTacticalMap=function(...args){writes++;return importMap.apply(this,args);};

   holdJournal=true;
   await openPreview();
   await until(()=>enteredJournal || idle>0);
   assert(enteredJournal);
   closePreview();
   const beforeJournal=resets;
   holdJournal=false;releaseJournal();
   await until(()=>idle===1);
   const journal={snapshots:snapshots.slice(),resetsAfterCancel:resets-beforeJournal};
   assert.deepEqual(journal,{snapshots:[],resetsAfterCancel:0});

   blocked=true;
   await openPreview();
   await until(()=>waiting || idle>1);
   assert(waiting);
   closePreview();
   const beforeFloors=resets;
   releaseFloors();
   await until(()=>idle===2);
   const capture={snapshots:snapshots.slice(),resetsAfterCancel:resets-beforeFloors};
   assert.deepEqual(capture,{snapshots:['bank'],resetsAfterCancel:0});

   blocked=false;snapshots=[];
   await openPreview();
   await until(()=>!page.byId('backup-apply').disabled);
   assert.deepEqual(snapshots,['bank','bartlett']);
   assert.equal(opened,3);assert.equal(writes,0);assert.deepEqual(page.errors,[]);
   const result={journal,capture,restoreWrites:writes,retrySnapshots:snapshots,retryPreviewReady:true};
   closePreview();
   return result;
 } finally {
   releaseJournal();releaseFloors();
   engine.exportTacticalMap=exportMap;engine.getStoredTacticalFloors=storedFloors;
   engine._resetGesture=originalReset;engine.importTacticalMap=importMap;
   await page.close();
 }
}

async function verifyRestorePreferenceFence() {
 const key='r6calls.mobile.v1', calloutsKey='r6calls.mobile.mapCalloutNames.v1';
 let service, data, blockCallouts=false, countWrites=false, viewWrites=0;
 const r=await fixture({configureHost(win) {
   let backupApi;
   Object.defineProperty(win,'MobileTacticalBackup',{configurable:true,get:()=>backupApi,set(api){
     backupApi=api;const createService=api.create;
     api.create=(...args)=>(service=createService(...args));
   }});
   const set=win.Storage.prototype.setItem;
   win.Storage.prototype.setItem=function(name,value) {
     if(name===calloutsKey && blockCallouts) throw new win.DOMException('Persistent write failure','QuotaExceededError');
     if(name===key && countWrites) viewWrites++;
     return set.call(this,name,value);
   };
   const ok=body=>JSON.stringify({ok:true,...body});
   win.NativeTacticalBackup={
     beginOpen:()=>ok({session:'read',state:'ready',bytes:data.length}),
     status:()=>ok({session:'read',state:'ready',bytes:data.length}),
     read:(_id,offset,count)=>ok({offset,data:data.subarray(offset,offset+count).toString('base64')}),
     cancel:()=>ok({session:'read',state:'cancelled'})
   };
 }});
 const e=r.engine, realImport=e.importTacticalMap;
 let releaseApply;
 const applyGate=new Promise(resolve=>{releaseApply=resolve;});
 try {
   e.setMarkerMode(true);r.stroke(0,[[.55,.55]]);e.setMarkerMode(false);r.win.mobileApp.saveState();
   const document=clone(await service.exportData(['bank']));
   const bank=document.maps[0];
   const originalMarkers=bank.markers.map(marker=>marker.id);
   assert.equal(originalMarkers.length,1);
   bank.markers.push({...bank.markers[0],id:'partial-marker'});
   bank.callouts.calls.push(['vault','本机修改']);
   data=Buffer.from(JSON.stringify(document));
   r.click('global-settings-open');r.click('backup-entry');
   await until(()=>!r.byId('backup-open-file').disabled);
   r.click('backup-open-file');
   await until(()=>!r.byId('backup-apply').disabled);
   blockCallouts=true;
   let attempts=0, applied=false;
   e.importTacticalMap=async function(...args) {
     if (++attempts===2) throw Error('injected rollback write failure');
     const result=await realImport.apply(this,args);
     applied=true;
     await applyGate;
     return result;
   };
   r.click('backup-apply');
   await until(()=>applied && service.needsRecovery());
   const beforeDuringLeave=r.win.localStorage.getItem(key);
   countWrites=true;
   r.win.mobileApp.onAppLeave();
   const writesDuringRestore=viewWrites;
   const duringBytesUnchanged=r.win.localStorage.getItem(key)===beforeDuringLeave;
   countWrites=false;
   releaseApply();
   await until(()=>r.byId('backup-status').textContent.includes('保护记录已保留'));
   assert.equal(attempts,2);
   assert.ok(service.needsRecovery() && !r.byId('retry-map').hidden);
   const beforeLeave=r.win.localStorage.getItem(key);
   assert.ok(JSON.parse(beforeLeave).views.bank.markers.some(marker=>marker.id==='partial-marker'));
   countWrites=true;
   r.win.mobileApp.onAppLeave();
   const writesAfterFailure=viewWrites-writesDuringRestore;
   countWrites=false;
   const bytesUnchanged=r.win.localStorage.getItem(key)===beforeLeave;
   blockCallouts=false;e.importTacticalMap=realImport;
   r.click('backup-close');r.click('global-settings-close');r.click('retry-map');
   await until(()=>r.byId('map-message').hidden && !service.needsRecovery()
     && Array.from(e.getState().markers,marker=>marker.id).join('|')===originalMarkers.join('|'));
   const recovered=JSON.parse(r.win.localStorage.getItem(key)).views.bank.markers.map(marker=>marker.id);
   const writesBeforeReady=viewWrites;
   countWrites=true;
   r.win.mobileApp.onAppLeave();
   countWrites=false;
   const writesAfterRecovery=viewWrites-writesBeforeReady;
   return {writesDuringRestore,writesAfterFailure,duringBytesUnchanged,bytesUnchanged,originalMarkers,recovered,writesAfterRecovery};
 } finally {
   releaseApply();e.importTacticalMap=realImport;
   countWrites=false;blockCallouts=false;
   await r.close();
 }
}

async function run() {
 const blockedPreferenceWrites=await verifyRestorePreferenceFence();
 const restorePreferenceCheck={sourceSha256:Object.fromEntries(['app.js','tactical-backup.js'].map(name=>[name,
   require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(web,name))).digest('hex')])),observed:blockedPreferenceWrites};
 assert.equal(blockedPreferenceWrites.writesDuringRestore,0,'app background save overwrote map preferences during an incomplete restore');
 assert.equal(blockedPreferenceWrites.writesAfterFailure,0,'app background save overwrote map preferences after rollback failed');
 assert.ok(blockedPreferenceWrites.duringBytesUnchanged && blockedPreferenceWrites.bytesUnchanged);
 assert.deepEqual(blockedPreferenceWrites.recovered,blockedPreferenceWrites.originalMarkers);
 assert.equal(blockedPreferenceWrites.writesAfterRecovery,1);
 cases.push('backgrounding during restore or after a failed rollback will not persist a partly restored view, and retry recovers the original markers');
 const r=await fixture(),e=r.engine;let page=null;
 let preferences={version:1,currentMap:'bank',views:{}},intent=null,puts=0,failPreferences=false,readJournalFails=false,readJournalGate;
 const service=create({host:r.win,engine:e,getMaps:()=>r.win.MobileMapData.maps,getPreferences:()=>preferences,
   setPreferences:async value=>{if(failPreferences){failPreferences=false;throw Error('injected preference failure');}preferences=clone(value);},
   journal:{get:async()=>{if(readJournalGate)await readJournalGate;if(readJournalFails)throw Error("injected journal read failure");return clone(intent);},put:async value=>{puts++;intent=clone(value);},clear:async()=>{intent=null;}}});
 try {
   const icon=r.win.MobileAnnotationCatalog.items.find(item=>item.kind==='operator');e.chooseAnnotation(icon.id);r.stroke(0,[[.5,.5]]);e.setAnnotationMode(false);await e.flushAnnotations();
   e.setDrawingMode('pen');r.stroke(0,[[.43,.43],[.46,.46]]);e.setDrawingMode('off');await e.flushDrawings();
   e.setMarkerMode(true);r.stroke(0,[[.6,.6]]);e.setMarkerMode(false);
   const original=clone(await service.exportData(['bank'])), incoming=clone(original), map=incoming.maps[0], floor=e.getState().leftFloor;
   const symbols=map.annotations.floors.find(row=>row.floor===floor).document.records, ink=map.drawings.floors.find(row=>row.floor===floor).document.strokes;
   assert.equal(symbols.length,1);assert.equal(ink.length,1);assert.equal(map.markers.length,1);
   symbols[0].note='file version';symbols.push({...clone(symbols[0]),id:'new-symbol'});
   ink.push({...clone(ink[0]),id:'new-stroke'});map.markers.push({...clone(map.markers[0]),id:'new-marker'});
   const colorKey=Object.keys(map.annotations.palette.colors)[0];assert.ok(colorKey);map.annotations.palette.colors[colorKey]='#123456';
   const beforePlan=clone((await service.exportData(['bank'])).maps), plan=await service.planImport(incoming,'merge'), effect=plan.maps[0], row=effect.floors.find(value=>value.floor===floor);
   assert.equal(effect.markers.conflicts,1);assert.equal(effect.markers.added,1);assert.equal(row.annotations.conflicts,1);assert.equal(row.annotations.added,1);assert.equal(row.drawings.added,1);assert.equal(effect.palette.conflicts,1);
   assert.deepEqual(clone((await service.exportData(['bank'])).maps),beforePlan);assert.equal(puts,0);assert.equal(intent,null);
   cases.push('restore planning reads actual formal engine snapshots, reports per-floor additions/conflicts and shared markers/palette, and writes neither content nor recovery journal');

   await service.importData(incoming,'merge',plan.token);const merged=await service.exportData(['bank']);
   assert.equal(merged.maps[0].markers.length,effect.markers.after);
   const mergedSymbols=merged.maps[0].annotations.floors.find(value=>value.floor===floor).document.records;
   assert.equal(mergedSymbols.length,row.annotations.after);assert.equal(mergedSymbols[0].note,original.maps[0].annotations.floors.find(value=>value.floor===floor).document.records[0].note);
   assert.equal(merged.maps[0].annotations.palette.colors[colorKey],original.maps[0].annotations.palette.colors[colorKey]);assert.equal(intent,null);
   cases.push('confirmed merge uses the same desired-map plan: duplicate stable IDs and shared colors keep local versions while unique markers, icons and ink are added');

   const replacement=await service.planImport(original,'replace'), previousPuts=puts;
   e.setMarkerMode(true);r.stroke(0,[[.65,.65]]);e.setMarkerMode(false);const changed=clone((await service.exportData(['bank'])).maps);
   await assert.rejects(service.importData(original,'replace',replacement.token),error=>error.code==='BACKUP_PREVIEW_STALE');
   assert.deepEqual(clone((await service.exportData(['bank'])).maps),changed);assert.equal(puts,previousPuts);assert.equal(intent,null);
   cases.push('edits after preview invalidate its token before the recovery journal or any restore write; stale confirmation cannot overwrite newer local work');

   const refreshed=await service.planImport(original,'replace');await assert.rejects(service.importData(original,'merge',refreshed.token),error=>error.code==='BACKUP_PREVIEW_STALE');
   const editedInput=clone(original);editedInput.maps[0].markers=[];await assert.rejects(service.importData(editedInput,'replace',refreshed.token),error=>error.code==='BACKUP_PREVIEW_STALE');
   refreshed.maps[0].markers.after=999;await service.importData(original,'replace',refreshed.token);
   assert.deepEqual(clone((await service.exportData(['bank'])).maps),original.maps);assert.equal(intent,null);
   cases.push('mode/input mismatch is rejected; mutating displayed impact data cannot alter the service-owned restore plan; refreshed replacement restores exact formal data');

   const huge=clone(original);huge.maps[0].markers=Array.from({length:200},(_,i)=>({id:'unique-'+i,x:map.coordinateSpace[0]+1,y:map.coordinateSpace[1]+1}));
   await assert.rejects(service.planImport(huge,'merge'),/超过楼层容量/);assert.deepEqual(clone((await service.exportData(['bank'])).maps),original.maps);
   assert.throws(()=>service.previewImport({...original,version:99}));assert.throws(()=>service.previewImport(' '.repeat(33554433)));
   cases.push('planning shares actual merge capacity and strict version/32MB validation, rejecting impossible restore plans without changing local records');

   const rollbackPlan=await service.planImport(incoming,'replace');failPreferences=true;
   await assert.rejects(service.importData(incoming,'replace',rollbackPlan.token),/原资料已还原/);
   assert.deepEqual(clone((await service.exportData(['bank'])).maps),original.maps);assert.equal(intent,null);
   cases.push('a confirmed planned restore still uses durable recovery protection and rolls back core and preference writes when the final preference save fails');

   const writesBeforeJournalFault=puts;
   readJournalFails=true;
   await assert.rejects(service.planImport(incoming,'merge'), /暂时无法确认战术资料恢复状态，请稍后重试恢复/);
   readJournalFails=false;
   const afterJournalRetry=await service.planImport(incoming,'merge');
   readJournalFails=true;
   await assert.rejects(service.importData(incoming,'merge',afterJournalRetry.token), /暂时无法确认战术资料恢复状态，请稍后重试恢复/);
   readJournalFails=false;
   assert.equal(puts,writesBeforeJournalFault);
   assert.deepEqual(clone((await service.exportData(['bank'])).maps),original.maps);
   cases.push('a recovery journal read failure gives the player a retry message in planning and confirmation without writing tactical data');

   page=uiFixture(service,incoming,r.win.MobileMapData.maps);await page.ui.open();
   assert.equal(page.n('backup-map-list').querySelectorAll('input:checked').length,1);assert.match(page.n('backup-selection-count').textContent,/已选 1/);
   page.n('backup-all').click();assert.equal(page.n('backup-map-list').querySelectorAll('input:checked').length,r.win.MobileMapData.maps.length);
   page.n('backup-none').click();assert.equal(page.n('backup-save').disabled,true);assert.match(page.n('backup-selection-count').textContent,/已选 0/);
   page.n('backup-current').click();assert.equal(page.n('backup-save').disabled,false);assert.equal(page.n('backup-map-list').querySelector('input:checked').value,'bank');
   const other=[...page.n('backup-map-list').querySelectorAll('input')].find(input=>input.value==='house');other.checked=true;other.dispatchEvent(new page.win.Event('change',{bubbles:true}));assert.match(page.n('backup-selection-count').textContent,/已选 2/);
   assert.equal(page.imported(),0);cases.push('production backup markup offers current/all/none and live selection count, disables empty export, and selects directory entries without starting map loads or restores');

   page.n('backup-open-file').click();await until(()=>!page.n('backup-apply').disabled);
   assert.match(page.n('backup-preview').textContent,/全地图共享红点.*同编号1个保留本机/);assert.match(page.n('backup-preview').textContent,/全地图共享配色/);assert.match(page.n('backup-preview').textContent,/图标新增1/);
   const previousSummary=page.n('backup-preview').textContent;
   readJournalFails=true;
   let releaseJournal;
   readJournalGate=new Promise(resolve=>{releaseJournal=resolve;});
   const writesBeforeRetry=puts, opensBeforeRetry=page.filesOpened();
   page.n('backup-mode').value='replace';page.n('backup-mode').dispatchEvent(new page.win.Event('change',{bubbles:true}));
   const whileChecking={copy:page.n('backup-preview').textContent,applyDisabled:page.n('backup-apply').disabled,
     retryDisabled:page.n('backup-preview-retry')?.disabled};
   releaseJournal();
   await until(()=>!page.n('backup-mode').disabled);
   readJournalGate=null;
   readJournalFails=false;
   const afterFault={sameEarlierImpact:page.n('backup-preview').textContent===previousSummary,mode:page.n('backup-mode').value,
     copy:page.n('backup-preview').textContent,status:page.n('backup-status').textContent,applyDisabled:page.n('backup-apply').disabled,
     applyHidden:page.n('backup-apply').hidden,retryVisible:!!page.n('backup-preview-retry')&&!page.n('backup-preview-retry').hidden,
     imported:page.imported()};
   const sourceSha256=names=>Object.fromEntries(names.map(name=>[name,
     require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(web,name))).digest('hex')]));
   const previewRecheck={sourceSha256:sourceSha256(['backup-ui.js','index.html']),whileChecking,afterFault};
   assert.equal(afterFault.sameEarlierImpact,false,'failed replacement analysis still displays the old merge effects');
   assert.doesNotMatch(whileChecking.copy,/合并以下楼层|覆盖以下楼层/);
   assert.ok(whileChecking.applyDisabled && whileChecking.retryDisabled);
   assert.equal(afterFault.mode,'replace');
   assert.ok(afterFault.applyDisabled && afterFault.applyHidden && afterFault.retryVisible);
   assert.doesNotMatch(afterFault.copy,/合并以下楼层|覆盖以下楼层/);
   const retry=page.n('backup-preview-retry');
   retry.click();
   assert.equal(page.n('backup-apply').disabled,true);
   await until(()=>!page.n('backup-apply').disabled);
   assert.equal(retry.hidden,true);
   assert.equal(page.imported(),0);
   const afterRetry={mode:page.n('backup-mode').value,copy:page.n('backup-preview').textContent,imported:page.imported(),
     restoreWrites:puts-writesBeforeRetry,fileReopens:page.filesOpened()-opensBeforeRetry};
   previewRecheck.afterRetry=afterRetry;
   assert.equal(afterRetry.mode,'replace');
   assert.equal(afterRetry.restoreWrites,0);
   assert.equal(afterRetry.fileReopens,0);
   cases.push('a failed restore-mode check hides the previous mode effects and retries the same file and mode without writing anything');
   assert.match(page.n('backup-preview').textContent,/覆盖以下楼层/);assert.match(page.n('backup-preview').textContent,/全地图共享配色：替换/);assert.equal(page.imported(),0);
   cases.push('file preview and restore-mode changes show per-map/floor effects plus shared markers/colors, disable confirmation during planning, and never restore before confirmation');

   e.setMarkerMode(true);r.stroke(0,[[.67,.67]]);e.setMarkerMode(false);page.n('backup-apply').click();await until(()=>!page.n('backup-apply').disabled);
   assert.match(page.n('backup-status').textContent,/已更新恢复范围/);assert.equal(page.imported(),0);
   assert.match(page.n('backup-preview').textContent,/共享红点：替换本机2个/);
   page.n('backup-apply').click();await until(()=>/已恢复/.test(page.n('backup-status').textContent));assert.equal(page.imported(),1);assert.equal(page.n('backup-apply').disabled,true);
   assert.deepEqual(clone((await service.exportData(['bank'])).maps),incoming.maps);
   cases.push('a stale UI confirmation refreshes the impact preview and requires a fresh click; the second click applies exactly the newly confirmed plan');
   page.close();page=null;

   const pair=clone(await service.exportData(['bank','house'])), replacementFile=clone(pair);
   const changedBank=replacementFile.maps[0], changedHouse=replacementFile.maps[1];
   changedBank.markers.push({...changedBank.markers[0],id:'interrupted-bank'});
   changedHouse.markers.push({id:'interrupted-house',x:changedHouse.coordinateSpace[0]+1,y:changedHouse.coordinateSpace[1]+1});
   const restoreMap=e.importTacticalMap;
   let attemptedWrites=0;
   e.importTacticalMap=async function(...args) {
     if (++attemptedWrites>1) throw Error('injected restore and rollback write failure');
     return restoreMap.apply(this,args);
   };
   try {
     await assert.rejects(service.importData(replacementFile,'replace'),/保护记录已保留/);
   } finally {e.importTacticalMap=restoreMap;}
   assert.equal(attemptedWrites,3);
   assert.ok(service.needsRecovery() && intent);
   const bankMeta=r.win.MobileMapData.maps.find(item=>item.id==='bank');
   assert.ok((await e.exportTacticalMap(bankMeta)).markers.some(row=>row.id==='interrupted-bank'));
   const savedIntent=JSON.stringify(intent);
   page=uiFixture(service,replacementFile,r.win.MobileMapData.maps);await page.ui.open();
   const house=[...page.n('backup-map-list').querySelectorAll('input')].find(input=>input.value==='house');
   house.click();
   async function tryExport() {
     const openedBefore=page.saved().opened;
     page.n('backup-save').click();
     await until(()=>!page.n('backup-save').disabled);
     const saved=page.saved();
     return {opened:saved.opened-openedBefore,status:page.n('backup-status').textContent,
       lastFile:saved.opened>openedBefore?saved.files.at(-1):null};
   }
   const pending=await tryExport();
   const retainedJournal=JSON.stringify(intent)===savedIntent;
   assert.equal(await service.recover(),true);
   assert.equal(intent,null);
   assert.equal(service.needsRecovery(),false);
   readJournalFails=true;
   const unreadable=await tryExport();
   readJournalFails=false;
   const recovered=await tryExport();
   const summarize=row=>({opened:row.opened,status:row.status,maps:row.lastFile?.maps.map(map=>({id:map.id,markers:map.markers.map(mark=>mark.id)}))||[]});
   const recoveryExport={pending:summarize(pending),unreadable:summarize(unreadable),recovered:summarize(recovered),retainedJournal};
   assert.equal(pending.opened,0,'a restore awaiting rollback reached the native save picker');
   assert.match(pending.status,/上次恢复尚未完成/);
   assert.equal(unreadable.opened,0,'an unreadable recovery journal reached the native save picker');
   assert.match(unreadable.status,/暂时无法确认战术资料恢复状态/);
   assert.ok(retainedJournal);
   assert.equal(recovered.opened,1);
   assert.deepEqual(recovered.lastFile.maps,pair.maps);
   cases.push('a partly applied restore cannot reach the system backup picker while rollback is pending, and the original maps export after recovery');
   cases.push('an unreadable recovery journal also keeps the system backup picker closed without changing the recovery record');
   page.close();page=null;

   let reselect=false, retryVisibleAtPicker=null, readsAtCancel=null, cancelOffset=0;
   page=uiFixture(service,incoming,r.win.MobileMapData.maps,{
     paddingBytes:1024*1024,
     onBeginOpen(n) { if(reselect) retryVisibleAtPicker=!n('backup-preview-retry').hidden; },
     onRead(offset,win,n) {
       if(reselect && offset===cancelOffset) win.setTimeout(()=>{
         readsAtCancel=page.readStats().chunks;
         n('backup-close').click();
       },0);
     }
   });
   await page.ui.open();
   readJournalFails=true;
   page.n('backup-open-file').click();
   await until(()=>!page.n('backup-preview-retry').hidden && !page.n('backup-preview-retry').disabled);
   readJournalFails=false;
   const first=page.readStats();
   reselect=true;
   page.n('backup-open-file').click();
   await until(()=>page.n('backup-dialog').hidden);
   const last=page.readStats();
   const importedAtCancel=page.imported();
   const backupReadCancel={sourceSha256:require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(web,'backup-ui.js'))).digest('hex'),
     expectedChunks:first.chunks, readChunks:last.chunks-first.chunks,
     readsBeforeCancel:readsAtCancel-first.chunks, validations:last.validations-first.validations,
     retryVisibleAtPicker, imported:importedAtCancel};
   assert.ok(backupReadCancel.expectedChunks>16);
   assert.ok(backupReadCancel.readChunks<backupReadCancel.expectedChunks,'file reads finished before the cancel button had a turn');
   assert.equal(backupReadCancel.readChunks,backupReadCancel.readsBeforeCancel);
   assert.equal(backupReadCancel.validations,0);
   assert.equal(backupReadCancel.retryVisibleAtPicker,false);
   assert.equal(backupReadCancel.imported,0);
   reselect=false;
   await page.ui.open();
   page.n('backup-open-file').click();
   await until(()=>!page.n('backup-apply').disabled);
   const afterReopen=page.readStats();
   const reopen={chunks:afterReopen.chunks-last.chunks,validations:afterReopen.validations-last.validations,
     confirmEnabled:!page.n('backup-apply').disabled,imported:page.imported()};
   assert.deepEqual(reopen,{chunks:backupReadCancel.expectedChunks,validations:1,confirmEnabled:true,imported:0});
   backupReadCancel.reopen=reopen;
   page.ui.close();await page.ui.open();
   reselect=true;
   cancelOffset=(first.chunks-1)*65536;
   page.n('backup-open-file').click();
   await until(()=>page.n('backup-dialog').hidden);
   const afterLateCancel=page.readStats();
   const lateCancel={chunks:afterLateCancel.chunks-afterReopen.chunks,
     validations:afterLateCancel.validations-afterReopen.validations,imported:page.imported()};
   backupReadCancel.lateCancel=lateCancel;
   assert.deepEqual(lateCancel,{chunks:backupReadCancel.expectedChunks,validations:0,imported:0});
   cases.push('reselecting after preview failure hides the former retry and cancelling on any read batch stops before validation');
   page.close();page=null;
   const backupCaptureCancel=await verifySnapshotCancel();
   cases.push('cancelling a backup during the current map read leaves map gestures intact and reads no following maps; the next save succeeds');
   const closedRestorePreview=await verifyClosedRestorePreview();
   cases.push('closing restore preview stops after the pending journal or floor read without touching map gestures; reopening previews normally');
   assert.deepEqual(r.errors,[]);
   const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');
   fs.writeFileSync(path.join(out,'mobile-ux-backup-regression.json'),JSON.stringify({pass:true,cases,restorePreferenceCheck,previewRecheck,recoveryExport,backupReadCancel,backupCaptureCancel,closedRestorePreview,scope:'Production tactical-backup core with actual engine/ink/icon snapshots in JSDOM/fake-indexeddb, and actual backup markup/controller with a bounded Native file-session double. No real SAF provider, phone layout/touch, sharing or transport claims.'},null,2));
   console.log(JSON.stringify({pass:true,cases:cases.length}));
 } finally { if(page)page.close();await r.close(); }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
