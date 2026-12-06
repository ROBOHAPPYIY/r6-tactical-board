'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {runtime}=require('./mobile-drawing-full-dom-regression.cjs');
const {create}=require('../mobile-app/web/tactical-backup.js');
const cases=[]; const clone=value=>JSON.parse(JSON.stringify(value));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
 const r=await runtime();const {win,engine}=r;
 let preferences={version:1,currentMap:'bank',views:{}},intent=null,failPrefs=0;
 const journal={get:async()=>clone(intent),put:async value=>{intent=clone(value)},clear:async()=>{intent=null}};
 const make=()=>create({host:win,engine,getMaps:()=>win.MobileMapData.maps,getPreferences:()=>preferences,setPreferences:async value=>{if(failPrefs-- >0)throw Error('test preference failure');preferences=clone(value)},journal});
 const service=make();
 try{
  const meta=win.MobileMapData.maps.find(map=>map.id==='bank');
  engine.setSplit(true);engine.setFloors(1,1);await r.ready(0);engine.setDrawingMode('pen');r.stroke('left',[[160,150],[200,170]]);await r.ready(1);r.stroke('right',[[570,180],[600,210]]);
  engine.setDrawingMode('off');engine.setMarkerMode(true);r.stroke('left',[[180,200]]);engine.setMarkerMode(false);
  const icon=win.MobileAnnotationCatalog.items.find(item=>item.kind==='equipment');engine.chooseAnnotation(icon.id);r.stroke('left',[[250,180]]);engine.setAnnotationMode(false);
  const document=await service.exportData(['bank']);
  const saved=document.maps[0],floor=saved.drawings.floors.find(row=>row.floor===1);
  assert.equal(floor.document.strokes.length,1);assert.equal(saved.markers.length,1);assert.equal(saved.annotations.floors.find(row=>row.floor===1).document.records.length,1);
  assert(!/"undo"|"redo"|propertyPreview/.test(JSON.stringify(document)));cases.push('actual engine backup contains canonical left-priority ink, markers, icons and palette, without histories or previews');
  const preview=service.previewImport(JSON.stringify(document));assert.equal(preview.summary.maps,1);assert.equal(preview.summary.strokes,1);assert.equal(preview.summary.annotations,1);cases.push('versioned file preview reports maps/floors/markers/ink/icons before writing data');
  engine.setDrawingMode('pen');engine.setDrawingPane(0);engine.clearDrawing();await engine.flushDrawings();engine.clearMarkers();engine.setAnnotationMode(true);engine.clearAnnotations();await engine.flushAnnotations();engine.setAnnotationMode(false);
  await service.importData(document,'replace');const reread=await service.exportData(['bank']);assert.deepEqual(reread.maps,document.maps);assert.equal(intent,null);assert.equal(engine.getState().drawing.canUndo,false);assert.equal(engine.getState().annotations.canUndo,false);cases.push('replace restores the complete editable document through public engine APIs and clears histories, leaving no recovery intent');
  await service.importData(document,'merge');assert.deepEqual((await service.exportData(['bank'])).maps,document.maps);cases.push('merging identical stable IDs is idempotent and does not duplicate strokes or icons');
  for(const modify of [d=>d.version=99,d=>d.maps[0].id='not-installed',d=>d.maps.push(clone(d.maps[0])),d=>d.maps[0].markers[0].x=Infinity,d=>d.maps[0].drawings.floors[0].document.strokes=[{id:'bad'}],d=>d.maps[0].annotations.floors.find(f=>f.document.records.length).document.records[0].itemId='not-installed-icon']){
   const invalid=clone(document);modify(invalid);assert.throws(()=>service.previewImport(invalid));
  }
  assert.throws(()=>service.previewImport('{partial'));assert.throws(()=>service.previewImport(' '.repeat(33554433)));assert.deepEqual((await service.exportData(['bank'])).maps,document.maps);cases.push('unsupported versions, unknown resources, duplicate maps, invalid coordinates/ink, malformed and oversized files are rejected without mutation');
  const missingRecords=clone(document);missingRecords.maps[0].annotations.floors[0].document=null;assert.throws(()=>service.previewImport(missingRecords),/图标记录/);cases.push('a missing annotation document is rejected rather than normalized to a destructive empty floor');
  for(const modify of [d=>delete d.maps[0].annotations.palette,d=>d.maps[0].annotations.palette.colors=[]]){const invalid=clone(document);modify(invalid);assert.throws(()=>service.previewImport(invalid),/配色/);}cases.push('missing or array-shaped palettes are rejected before an overwrite can clear existing colors');
  const changed=clone(document);changed.maps[0].revision++;assert(service.previewImport(changed).warnings.length);cases.push('map revision changes produce a relative-coordinate restoration warning rather than claiming semantic room migration');
  const empty=clone(document);empty.maps[0].markers=[];empty.maps[0].drawings.floors.forEach(f=>f.document.strokes=[]);empty.maps[0].annotations.floors.forEach(f=>f.document.records=[]);
  failPrefs=1;await assert.rejects(service.importData(empty,'replace'),/原资料已还原/);assert.equal(intent,null);assert.deepEqual((await service.exportData(['bank'])).maps,document.maps);cases.push('failure after core writes rolls back ink/icons/markers and preferences to the complete old snapshot');
  failPrefs=2;await assert.rejects(service.importData(empty,'replace'),/保护记录已保留/);assert(intent);failPrefs=0;assert.equal(await make().recover(),true);assert.equal(intent,null);assert.deepEqual((await service.exportData(['bank'])).maps,document.maps);cases.push('a failed rollback retains its durable intent and a recreated service recovers before further editing');
  failPrefs=2;await assert.rejects(service.importData(empty,'replace'),/保护记录已保留/);failPrefs=0;
  const withoutResources=create({host:win,engine,getMaps:()=>[],getPreferences:()=>preferences,setPreferences:async value=>preferences=clone(value),journal});assert.equal(await withoutResources.recover(),true);assert.equal(intent,null);assert.deepEqual((await service.exportData(['bank'])).maps,document.maps);cases.push('trusted rollback restores hidden old map/floor records even if current resources disappear, while external imports remain strict');
  const two=await service.exportData(['bank','house']);assert.equal(two.maps.length,2);assert(two.maps[1].floors.length>1);cases.push('backup can include all floors of another known map without switching the visible map');
  const actualRevision=meta.revision;meta.revision=actualRevision+1;assert.equal((await service.exportData(['bank'])).maps[0].revision,actualRevision);assert(service.previewImport(document).warnings.length);meta.revision=actualRevision;cases.push('a pending catalog metadata change cannot relabel the currently loaded map source in a backup');
  // Fail inside each real store import, not only at the final preferences write.
  for(const kind of ['drawings','annotations']){
   const Draw=require('../mobile-app/web/map-drawings.js'),Ann=require('../mobile-app/web/map-annotations.js');
   const inkSeed={},annotationSeed={'bank|palette':saved.annotations.palette};saved.drawings.floors.forEach(row=>inkSeed['bank|floor|'+row.floor]=row.document);saved.annotations.floors.forEach(row=>annotationSeed['bank|floor|'+row.floor]=row.document);
   const ink=Draw.createMemoryStore(inkSeed),ann=Ann.createMemoryStore(annotationSeed);let failAt=0;
   const drawingStore={get:ink.get,putIfAbsent:ink.putIfAbsent,put:async(key,value)=>{if(kind==='drawings'&&failAt>0&&--failAt===0)throw Error('injected floor write');return ink.put(key,value)}};
   const annotationStore={get:ann.get,putBatch:async entries=>{if(kind==='annotations'&&failAt>0){failAt=0;throw Error('injected atomic batch');}return ann.putBatch(entries)}};
   const isolated=await runtime(null,{engineOptions:{drawingStore,annotationStore}});let protection=null,prefs={version:1,views:{},currentMap:'bank'};
   try{const instance=create({host:isolated.win,engine:isolated.engine,getMaps:()=>isolated.win.MobileMapData.maps,getPreferences:()=>prefs,setPreferences:async value=>{prefs=clone(value)},journal:{get:async()=>clone(protection),put:async value=>protection=clone(value),clear:async()=>{protection=null}}});const original=await instance.exportData(['bank']);failAt=kind==='drawings'?3:1;await assert.rejects(instance.importData(empty,'replace'),/原资料已还原/);assert.equal(protection,null);assert.equal(instance.needsRecovery(),false);assert.deepEqual((await instance.exportData(['bank'])).maps,original.maps);}finally{isolated.engine.destroy();isolated.win.close()}
   cases.push('a '+kind+' store import failure can be rolled back immediately without poisoning subsequent save queues');
  }
  const snapshots=await Promise.all([engine.getDrawingFloorSnapshot(1),engine.getAnnotationFloorSnapshot(1)]);assert.equal(snapshots[0].strokes.length,1);assert.equal(snapshots[1].records.length,1);cases.push('restored formal snapshots remain available to complete-floor PNG composition');
  // Exercise the actual file UI with a bounded bridge double, including preview before apply.
  const encoded=Buffer.from(JSON.stringify(document)),sessions=new Map();let seq=0;
  win.NativeTacticalBackup={beginOpen(){const id=String(++seq);sessions.set(id,{state:'ready',bytes:encoded.length});return JSON.stringify({ok:true,session:id,state:'ready',bytes:encoded.length})},status(id){return JSON.stringify({ok:true,session:id,...sessions.get(id)})},read(id,offset,max){return JSON.stringify({ok:true,offset,data:encoded.subarray(offset,offset+max).toString('base64')})},cancel(id){sessions.set(id,{state:'cancelled'});return '{}'}};
  r.click('map-switch');r.click('backup-entry');await tick();for(let i=0;i<40;i++){r.doc.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));assert(r.byId('backup-dialog').contains(r.doc.activeElement));}r.click('backup-open-file');await r.until(()=>!r.byId('backup-apply').disabled);assert.match(r.byId('backup-preview').textContent,/1 张地图/);assert.match(r.byId('backup-status').textContent,/确认前不修改/);assert.equal(win.mobileApp.handleBack(),true);assert(r.byId('backup-dialog').hidden);assert.equal(r.byId('map-picker').inert,false);assert.equal(r.doc.activeElement,r.byId('backup-entry'));cases.push('actual backup panel reads chunked files, traps keyboard focus, shows confirmation and restores focus through Android Back without changing data');
  engine.clearMarkers();
  win.mobileApp.saveState();
  assert.equal(engine.getState().markers.length,0);
  r.click('global-settings-open');
  r.click('backup-entry');
  await r.until(()=>!r.byId('backup-open-file').disabled);
  r.click('backup-open-file');
  await r.until(()=>!r.byId('backup-apply').disabled);
  const loadMap=engine.loadMap.bind(engine);
  let rejectReload=true;
  engine.loadMap=(meta,...args)=>{
    if(meta.id==='bank'&&rejectReload){rejectReload=false;throw Error('injected map read failure after backup commit');}
    return loadMap(meta,...args);
  };
  r.click('backup-apply');
  await r.until(()=>/已恢复/.test(r.byId('backup-status').textContent));
  assert.match(r.byId('backup-status').textContent,/资料已保存.*重新载入/);
  assert.equal(r.byId('backup-apply').disabled,true);
  assert.equal(r.byId('retry-map').hidden,false);
  assert.equal(r.byId('drawing-button').disabled,true);
  assert.equal(JSON.parse(win.localStorage.getItem('r6calls.mobile.v1')).views.bank.markers.length,1);
  r.click('backup-close');r.click('global-settings-close');r.click('retry-map');
  await r.until(()=>r.byId('map-message').hidden&&engine.getState().markers.length===1);
  assert.equal(r.byId('drawing-button').disabled,false);
  assert.equal(seq,2);
  cases.push('a committed restore with a failed map reload reports that the data is saved, then a map retry recovers the restored marker without reopening the backup file');
  assert.equal(r.errors.length,0);
  const vm=require('vm'),holder={__R6_OFFLINE__:{maps:{}}};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../mobile-app/web/img/maps/bank.js'),'utf8'),{window:holder});
  const svg=holder.__R6_OFFLINE__.maps.bank;
  const cold=await runtime({'r6calls.mobile.v1':JSON.stringify({version:1,currentMap:'futuremap',views:{}})},{fetch:async url=>{
    if(url==='/api/maps/status'){await new Promise(resolve=>setTimeout(resolve,40));return{ok:true,json:async()=>({ok:true,installed:[{id:'futuremap',name:'Future Map',revision:1,minFloorNumber:0,maxFloorNumber:3,scaleFactor:1,viewBox:[0,0,1013.354,570.012],floorIds:[0,1,2,3],sha256:'c'.repeat(64),bytes:Buffer.byteLength(svg),updatedAt:100}]})};}
    if(url.startsWith('/api/maps/cached/futuremap.svg'))return{ok:true,text:async()=>svg};
    return{ok:true,json:async()=>({ok:true,catalog:null,revision:null})};
  }});
  try{await cold.until(()=>cold.engine.getState().mapId==='futuremap'&&cold.byId('map-message').hidden);assert.equal(cold.errors.length,0);}finally{cold.engine.destroy();cold.win.close()}
  cases.push('real app startup with backup recovery enabled restores a previously selected downloaded map after delayed local catalog initialization');
  const result={pass:true,cases,scope:'Production backup module, engine, drawing and annotation stores in JSDOM/fake-indexeddb; public API restoration and durable journal fault injection. File picker bridge is a double; no Android device or SAF provider claim.'};fs.writeFileSync(path.join(__dirname,'mobile-v17-backup-regression.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
 }finally{engine.destroy();win.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
