'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');
const cases=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(test){const limit=Date.now()+7000;while(!test()){if(Date.now()>limit)throw Error('Timed out');await wait(20);}}
async function run(){
 let failAnnotations=false,failDrawings=false;
 const r=await fixture({storage:{'r6calls.mobile.taskGuide.v1':'shown'},configureHost(win){
  for(const [name,failed] of [['MobileMapAnnotations',()=>failAnnotations],['MobileMapDrawings',()=>failDrawings]]){
   let api;Object.defineProperty(win,name,{configurable:true,get(){return api;},set(value){api=value;const create=api.create;api.create=function(options){const memory=api.createMemoryStore();options.store={get:memory.get.bind(memory),put(key,value){return failed()?Promise.reject(Error('Injected write failure')):memory.put(key,value);}};if(memory.putBatch)options.store.putBatch=entries=>failed()?Promise.reject(Error('Injected batch failure')):memory.putBatch(entries);return create(options);};}});
  }
 }});
 const e=r.engine,n=r.byId;
 try{
  assert.deepEqual(JSON.parse(JSON.stringify(e.getPendingSaves())),[]);assert.equal(n('save-status').hidden,true);
  cases.push('healthy saved documents leave the existing global error strip hidden with an empty public pending-save list');
  e.setMarkerMode(true);r.stroke(0,[[.5,.5]]);const before=e.getState();r.click('map-switch');r.doc.querySelector('.map-card[aria-pressed="true"]').click();await r.settle();
  assert.equal(e.getState().sourceGeneration,before.sourceGeneration);assert.equal(e.getState().markers.length,1);assert.equal(e.getState().canUndoMarkers,true);assert.equal(n('map-picker').hidden,true);e.undoMarkers();
  cases.push('selecting the currently loaded map only returns to its view and preserves source generation, red points and session undo');
  r.click('map-switch');r.doc.querySelector('.map-favorite-button[data-map-id="house"]').click();r.doc.querySelector('[data-map-filter="favorites"]').click();n('map-search').value='bank';n('map-search').dispatchEvent(new r.win.Event('input',{bubbles:true}));
  assert.equal(r.doc.querySelectorAll('.map-card').length,0);assert.match(n('empty-search').textContent,/当前筛选没有匹配地图/);assert.equal(n('map-search-all').hidden,false);r.click('map-search-all');assert.equal(n('map-search').value,'bank');assert.equal(r.doc.querySelectorAll('.map-card').length,1);assert.equal(n('map-search-all').hidden,true);r.click('close-picker');
  cases.push('a filtered search explains its scope and explicit search-all preserves the query while finding a bundled non-favorite map');
  failAnnotations=true;e.chooseAnnotation('equipment-attack-drone');r.stroke(0,[[.5,.5]]);r.click('annotation-done');await assert.rejects(e.flushAnnotations());await r.settle();
  assert.equal(e.getState().annotations.mode,'off');assert.equal(e.getState().annotations.count,1);assert.equal(n('annotation-toolbar').hidden,true);assert.equal(n('save-status').hidden,false);assert.match(n('save-status-text').textContent,/未保存.*1F.*图标/);const pending=e.getPendingSaves();assert(pending.some(item=>item.mapId==='bank'&&item.floor===1&&item.kind==='annotations'));
  pending[0].error='external mutation';assert.notEqual(e.getPendingSaves()[0].error,'external mutation');
  cases.push('an asynchronously failed icon write stays visible after Done; public save scopes identify map, floor and type without exposing mutable records');
  r.win.mobileApp.saveState();assert.equal(n('save-status').hidden,false);await r.orient(true);assert.equal(n('save-status').hidden,false);assert.equal(r.app.classList.contains('portrait-save-warning'),true);await r.orient(false);
  cases.push('successful preference autosave and orientation changes cannot dismiss an outstanding annotation write failure');
  r.click('map-switch');n('map-search').value='house';n('map-search').dispatchEvent(new r.win.Event('input',{bubbles:true}));r.doc.querySelector('.map-card').click();await until(()=>n('map-message').hidden&&e.getState().mapId==='house');assert.equal(e.getState().annotations.error,'');assert.equal(n('save-status').hidden,false);assert.match(n('save-status-text').textContent,/银行.*1F.*图标/);assert(e.getPendingSaves().some(item=>item.mapId==='bank'));
  r.click('map-switch');n('map-search').value='bank';n('map-search').dispatchEvent(new r.win.Event('input',{bubbles:true}));r.doc.querySelector('.map-card').click();await until(()=>n('map-message').hidden&&e.getState().mapId==='bank');assert.equal(n('save-status').hidden,false);
  cases.push('failed saved edits remain scoped to their original map after navigating to a healthy map and back');
  r.click('save-retry');await until(()=>!n('save-retry').disabled);assert.equal(n('save-status').hidden,false);assert.equal(e.getState().annotations.count,1);
  cases.push('a still-failing retry keeps both the global error and visible records, and releases the retry control');
  failAnnotations=false;r.click('save-retry');await until(()=>!n('save-retry').disabled);assert.equal(n('save-status').hidden,true);assert.equal(e.getPendingSaves().length,0);const snapshot=await e.getAnnotationFloorSnapshot(1);assert.equal(snapshot.records.length,1);
  cases.push('the persistent warning clears only after a successful public retry and the saved floor snapshot contains the icon');
  failDrawings=true;e.setDrawingMode('pen');r.stroke(0,[[.35,.4],[.4,.4]]);r.click('drawing-done');await e.flushDrawings();await r.settle();assert(e.getPendingSaves().some(item=>item.kind==='drawings'&&item.floor===1));assert.equal(n('save-status').hidden,false);assert.match(n('save-status-text').textContent,/笔迹/);failDrawings=false;r.click('save-retry');await until(()=>!n('save-retry').disabled);assert.equal(e.getPendingSaves().length,0);assert.equal(n('save-status').hidden,true);
  cases.push('ink write failures use the same public persistent warning after leaving the tool and retry without dropping completed strokes');
  e.setAnnotationMode(false);assert.equal(n('save-status').hidden,true);
  r.click('map-switch');n('map-search').value='house';n('map-search').dispatchEvent(new r.win.Event('input',{bubbles:true}));r.doc.querySelector('.map-card').click();await until(()=>n('map-message').hidden&&e.getState().mapId==='house');assert.equal(e.getState().mapId,'house');assert(e.getState().sourceGeneration>before.sourceGeneration);
  cases.push('choosing a different map still uses the real load path instead of being swallowed by the current-map shortcut');
  assert.deepEqual(r.errors,[]);
  const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');
  fs.writeFileSync(path.join(out,'mobile-ux-save-navigation-regression.json'),JSON.stringify({pass:true,cases,scope:'Production page/engine/controllers in JSDOM; pointer geometry and memory-store failures are doubles. No phone, rendering, live network or gallery validation.'},null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
 }finally{failAnnotations=failDrawings=false;await r.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
