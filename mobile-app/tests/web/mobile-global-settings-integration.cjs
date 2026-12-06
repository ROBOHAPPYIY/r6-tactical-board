'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {IDBFactory}=require('fake-indexeddb');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');
const cases=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),plain=x=>JSON.parse(JSON.stringify(x));
const near=(actual,expected,label='')=>assert(Math.abs(actual-expected)<1e-6,`${label}: ${actual} != ${expected}`);
async function run(){
 const database=new IDBFactory(),native={mode:'auto',reject:false,calls:[]};
 const settingsKey='r6calls.mobile.settings.v1';
 function configureHost(win){win.indexedDB=database;win.NativeAppSettings={
  getOrientationMode(){return native.mode;},
  setOrientationMode(mode){native.calls.push(mode);if(native.reject)return JSON.stringify({ok:false,orientationMode:native.mode,message:'模拟设备拒绝方向修改'});native.mode=mode;return JSON.stringify({ok:true,orientationMode:mode});}
 };}
 let r=await fixture({storage:{[settingsKey]:JSON.stringify({version:1,orientationMode:'portrait',iconDefaultPixels:25})},configureHost}),other=null;
 let e=r.engine;
 const byId=id=>r.byId(id);
 const click=id=>{const node=byId(id);assert(node,id);node.focus();node.click();};
 const change=(id,value)=>{const node=byId(id);node.value=String(value);node.dispatchEvent(new r.win.Event('change',{bubbles:true}));};
 const input=(id,value)=>{const node=byId(id);node.value=String(value);node.dispatchEvent(new r.win.Event('input',{bubbles:true}));};
 const back=()=>assert.equal(r.win.mobileApp.handleBack(),true);
 const snapshot=()=>e.getAnnotationFloorSnapshot(e.getState().leftFloor);
 const saved=()=>JSON.parse(r.win.localStorage.getItem(settingsKey));
 function storage(){r.win.mobileApp.saveState();return Object.fromEntries(Array.from({length:r.win.localStorage.length},(_,index)=>{const key=r.win.localStorage.key(index);return[key,r.win.localStorage.getItem(key)];}));}
 async function until(check){const deadline=Date.now()+10000;while(!check()){if(Date.now()>deadline)throw Error('global settings integration timeout: '+r.errors.join(';')+' '+byId('message-detail').textContent);await wait(10);}}
 async function chooseMap(id){click('map-switch');const meta=r.win.MobileMapData.maps.find(map=>map.id===id);assert(meta,id);const card=[...r.doc.querySelectorAll('.map-card')].find(node=>node.querySelector('.map-card-copy>span').textContent===meta.name);assert(card,id);card.click();await until(()=>e.getState().mapId===id&&byId('map-message').hidden&&e.getState().annotations.ready&&e.getState().drawing.ready);await r.settle();}
 function selectEquipment(id){if(byId('annotations-panel').hidden)click('marker-button');const tab=r.doc.querySelector('#annotation-tabs [data-category="equipment"]'),side=r.doc.querySelector('#annotation-sides [data-side="attack"]');tab.click();side.click();const card=r.doc.querySelector('#annotation-items [data-item-id="'+id+'"]');assert(card,id);card.click();}
 async function globalSize(value){click('global-settings-open');input('settings-icon-size',value);assert.equal(byId('settings-icon-size-number').value,String(value));assert.equal(saved().iconDefaultPixels,value);back();await r.settle();}
 try{
  for(const id of ['global-settings-open','global-settings-dialog','global-settings-close','settings-orientation','settings-icon-size','settings-icon-size-number'])assert(byId(id),id);
  for(const id of ['update-open','help-open','backup-entry']){assert.equal(byId(id).closest('#global-settings-dialog'),byId('global-settings-dialog'));assert.equal(byId(id).closest('#map-picker'),null);}
  assert.equal(byId('settings-orientation').value,'auto');assert.equal(r.app.dataset.layout,'landscape');assert.equal(native.calls.length,0);
  click('global-settings-open');assert.equal(byId('global-settings-dialog').hidden,false);assert.equal(byId('map-stage').inert,true);assert.equal(r.doc.activeElement,byId('global-settings-close'));back();assert.equal(byId('global-settings-dialog').hidden,true);assert.equal(byId('map-stage').inert,false);
  cases.push('the actual global-settings entry owns direction/default-size and the moved update/help/backup links; native startup preference beats a stale Web mirror without issuing a needless write');

  const sizeControls=byId('settings-icon-size').closest('.settings-size-control');
  assert.equal(sizeControls.querySelectorAll('input[type="number"]').length,1);
  assert.equal(sizeControls.querySelector('output'),null);
  assert.equal(sizeControls.querySelector('.settings-size-value span').textContent,'px');
  assert.deepEqual([...byId('settings-pen-mode').options].map(o=>o.textContent),['自动','笔模式','手模式']);
  assert.equal(byId('settings-pen-mode').getAttribute('aria-describedby'),'settings-pen-mode-hint');
  cases.push('The shipped settings show one editable size value with its unit and use short drawing input names with a linked explanation.');
  click('map-switch');assert.equal(byId('map-picker').hidden,false);assert.equal(byId('picker-settings-open'),null);assert(byId('global-settings-dialog').hidden);assert.equal(byId('map-stage').inert,true);back();assert.equal(byId('map-picker').hidden,true);assert.equal(byId('map-stage').inert,false);
  cases.push('the map picker has its own Back path and global settings is reached from the top bar');

  click('global-settings-open');
  for(const [entry,dialog]of [['update-open','updates-dialog'],['help-open','help-dialog'],['backup-entry','backup-dialog']]){
   click(entry);assert.equal(byId(dialog).hidden,false,entry);assert.equal(byId('global-settings-dialog').hidden,true,entry+' suspends parent');assert.equal(byId('map-stage').inert,true);back();assert.equal(byId(dialog).hidden,true);assert.equal(byId('global-settings-dialog').hidden,false,entry+' resumes parent');assert.equal(byId('map-stage').inert,true);
  }
  back();assert.equal(byId('map-stage').inert,false);
  cases.push('update, operation-help and backup child screens suspend settings and return to it on Back, keeping the map inert until settings itself closes');

  click('global-settings-open');change('settings-orientation','portrait');await r.settle();assert.equal(native.mode,'portrait');assert.equal(saved().orientationMode,'portrait');assert.equal(r.app.dataset.layout,'portrait');
  await r.orient(false);assert.equal(r.app.dataset.layout,'portrait');assert.equal(byId('global-settings-dialog').hidden,false);
  change('settings-orientation','landscape');await r.settle();await r.orient(true);assert.equal(r.app.dataset.layout,'landscape');assert.equal(native.mode,'landscape');
  cases.push('fixed portrait and fixed landscape request the native bridge and retain the chosen UI when later automatic sensor snapshots report the opposite direction');

  change('settings-orientation','auto');await r.settle();assert.equal(native.mode,'auto');await r.orient(true);assert.equal(r.app.dataset.layout,'portrait');await r.orient(false);assert.equal(r.app.dataset.layout,'landscape');assert.equal(saved().orientationMode,'auto');
  cases.push('switching back to automatic releases the forced layout and follows subsequent physical-orientation snapshots again');

  change('settings-orientation','portrait');await r.settle();native.reject=true;change('settings-orientation','landscape');await r.settle();assert.equal(native.mode,'portrait');assert.equal(byId('settings-orientation').value,'portrait');assert.equal(saved().orientationMode,'portrait');assert.equal(r.app.dataset.layout,'portrait');assert.match(byId('settings-status').textContent,/拒绝/);native.reject=false;back();
  cases.push('native rejection leaves the confirmed setting, stored preference and visible layout unchanged and reports failure rather than pretending the orientation was saved');

  await r.orient(true);e.fit();selectEquipment('equipment-attack-drone');r.stroke(0,[[.25,.3]]);await e.flushAnnotations();let records=(await snapshot()).records;assert.equal(records.length,1);const first=records[0].id;
  e.setAnnotationSizePixels(31);await e.flushAnnotations();records=plain((await snapshot()).records);near(e.getState().annotations.selectedRecord.sizePixels,31);
  await globalSize(42);assert.deepEqual(plain((await snapshot()).records),records);near(e.getState().annotations.placementSizePixels,42);
  e.chooseAnnotation('equipment-attack-drone');r.stroke(0,[[.75,.3]]);near(e.getState().annotations.selectedRecord.sizePixels,42);assert.equal((await snapshot()).records.find(item=>item.id===first).sizeRatio,records[0].sizeRatio);
  cases.push('changing the global default through its real slider keeps existing instance data intact and gives the next actual map placement the requested pixel size');

  e.setAnnotationPlacementSizePixels(19);e.chooseAnnotation('equipment-attack-drone');r.stroke(0,[[.5,.65]]);near(e.getState().annotations.selectedRecord.sizePixels,19);await e.flushAnnotations();const bankRecords=plain((await snapshot()).records);
  await chooseMap('house');e.fit();near(e.getState().annotations.placementSizePixels,42);e.chooseAnnotation('equipment-attack-drone');r.stroke(0,[[.3,.45]]);near(e.getState().annotations.selectedRecord.sizePixels,42);const houseRecords=plain((await snapshot()).records);e.setAnnotationPlacementSizePixels(17);
  await chooseMap('bank');near(e.getState().annotations.placementSizePixels,19);await globalSize(30);near(e.getState().annotations.placementSizePixels,30);assert.deepEqual(plain((await snapshot()).records),bankRecords);
  await chooseMap('house');near(e.getState().annotations.placementSizePixels,30);assert.deepEqual(plain((await snapshot()).records),houseRecords);
  cases.push('a new map inherits the global default; runtime per-map placement overrides stay local until a global change resets both active and inactive maps without resizing saved instances');

  await chooseMap('bank');e.fit();e.setAnnotationMode(true);r.stroke(0,[[.75,.3]]);assert(e.getState().annotations.selectedRecord);e.setAnnotationSizePixels(50);near(e.getState().annotations.selectedRecord.sizePixels,50);near(e.getState().annotations.placementSizePixels,30);const finalBank=plain((await snapshot()).records);assert.equal(finalBank.length,3);assert.equal(finalBank.find(item=>item.id===first).sizeRatio,bankRecords.find(item=>item.id===first).sizeRatio);
  click('global-settings-open');const original=r.win.Storage.prototype.setItem;r.win.Storage.prototype.setItem=function(key,value){if(key===settingsKey)throw Error('simulated settings quota');return original.call(this,key,value);};
  input('settings-icon-size',70);assert.equal(saved().iconDefaultPixels,30);assert.equal(byId('settings-icon-size').value,'30');assert.match(byId('settings-status').textContent,/保存失败/);r.win.Storage.prototype.setItem=original;back();assert.deepEqual(plain((await snapshot()).records),finalBank);near(e.getState().annotations.placementSizePixels,30);
  cases.push('instance-specific editing stays independent of the global default, and a global-settings storage failure does not change the confirmed slider, default or saved records');

  selectEquipment('equipment-attack-drone');if(byId('annotations-panel').hidden)click('marker-button');byId('annotation-continuous').checked=true;byId('annotation-continuous').dispatchEvent(new r.win.Event('change',{bubbles:true}));selectEquipment('equipment-attack-drone');assert.equal(byId('annotations-panel').hidden,false);e.fit();r.stroke(0,[[.2,.7]]);r.stroke(0,[[.8,.7]]);assert.equal(byId('annotations-panel').hidden,false);assert.equal((await snapshot()).records.length,5);click('annotations-close');
  click('drawing-button');e.setDrawingShape('triangle');r.stroke(0,[[.4,.4]]);r.stroke(0,[[.6,.4]]);r.stroke(0,[[.5,.6]]);assert.equal(e.getState().drawing.shapePending,false);assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length,1);click('drawing-done');await r.settle();assert.equal(byId('map-message').hidden,true);assert.deepEqual(r.errors,[]);
  cases.push('portrait continuous icon placement and a full hollow-shape drawing remain usable after repeated global settings and direction changes with no component error');

  await e.flushAnnotations();await e.flushDrawings();const retained=plain((await snapshot()).records),savedStorage=storage();await r.close();r=null;
  other=await fixture({storage:savedStorage,configureHost});r=other;e=r.engine;assert.equal(byId('settings-icon-size').value,'30');assert.equal(byId('settings-orientation').value,'portrait');assert.equal(r.app.dataset.layout,'portrait');assert.deepEqual(plain((await snapshot()).records),retained);near(e.getState().annotations.placementSizePixels,30);
  await r.orient(true);e.fit();e.chooseAnnotation('equipment-attack-drone');r.stroke(0,[[.5,.85]]);near(e.getState().annotations.selectedRecord.sizePixels,30);assert.equal((await snapshot()).records.length,retained.length+1);assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length,1);assert.deepEqual(r.errors,[]);
  cases.push('a new full app runtime restores direction and global default, preserves independently sized existing records and ink, and uses the global default for its next new icon');

  const report={pass:true,cases,nativeRequests:native.calls,scope:'Current index and all production Web scripts, real engine/cores/catalog/built-in map SVG, fake IndexedDB shared across app runtimes and a synchronous NativeAppSettings bridge double. Physical Android screen rotation, JSI thread/lifecycle, CSS rendering, device touch/IME and gallery are not device-verified.'};
  const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-global-settings-integration.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
 }finally{if(r)await r.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
