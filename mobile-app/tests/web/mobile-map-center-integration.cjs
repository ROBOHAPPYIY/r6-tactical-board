'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {IDBFactory}=require('fake-indexeddb');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');
const cases=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),plain=x=>JSON.parse(JSON.stringify(x));
const near=(actual,expected,label='')=>assert(Math.abs(actual-expected)<1e-6,`${label}: ${actual} != ${expected}`);
async function run(){
 const centerKey='r6calls.mobile.mapCenters.v1',database=new IDBFactory();
 const configureHost=win=>{win.indexedDB=database;};
 let r=await fixture({configureHost}),e=r.engine,pointer=8800;
 function loadStyles(){const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web');for(const link of r.doc.querySelectorAll('link[rel="stylesheet"]')){const file=link.getAttribute('href');if(!file||/^(?:https?:|\/)/.test(file))continue;const style=r.doc.createElement('style');style.textContent=fs.readFileSync(path.join(web,file),'utf8');r.doc.head.appendChild(style);}}
 loadStyles();
 const byId=id=>r.byId(id);
 const click=id=>{const node=byId(id);assert(node,id);node.focus();node.click();};
 const back=()=>assert.equal(r.win.mobileApp.handleBack(),true);
 const center=()=>e.getMapCenter();
 const sameCenter=(actual,expected)=>{assert(actual&&expected);assert.equal(actual.mapId,expected.mapId);assert.equal(actual.source,expected.source);near(actual.x,expected.x);near(actual.y,expected.y);};
 function storage(){r.win.mobileApp.saveState();return Object.fromEntries(Array.from({length:r.win.localStorage.length},(_,index)=>{const key=r.win.localStorage.key(index);return[key,r.win.localStorage.getItem(key)];}));}
 async function until(check){const end=Date.now()+10000;while(!check()){if(Date.now()>end)throw Error('center integration timeout: '+r.errors.join(';')+' '+byId('message-detail').textContent);await wait(10);}}
 async function chooseMap(id){click('map-switch');const meta=r.win.MobileMapData.maps.find(map=>map.id===id);assert(meta,id);const card=[...r.doc.querySelectorAll('.map-card')].find(node=>node.querySelector('.map-card-copy>span').textContent===meta.name);assert(card,id);card.click();await until(()=>e.getState().mapId===id&&byId('map-message').hidden&&e.getState().drawing.ready&&e.getState().annotations.ready);await r.settle();}
 async function beginPick(){if(byId('global-settings-dialog').hidden)click('global-settings-open');assert(byId('settings-map-center-name').textContent.trim());click('map-center-edit');await r.settle();assert.equal(byId('global-settings-dialog').hidden,true);assert.equal(byId('map-center-toolbar').hidden,false);assert.equal(byId('map-center-save').disabled,true);assert.equal(byId('map-stage').inert,false);assert.equal(e.getState().markerMode,false);assert.equal(e.getState().drawing.mode,'off');assert.equal(e.getState().annotations.mode,'off');}
 function tap(point,pane=0){r.stroke(pane,[[point.x,point.y]]);}
 function previews(point){
  const state=e.getState();for(const pane of[0,1]){if(pane&&!state.split)continue;const container=byId(pane?'right-pane':'left-pane'),canvas=byId(pane?'map-right':'map-left'),nodes=container.querySelectorAll('.map-center-preview');assert.equal(nodes.length,1);const node=nodes[0],projected=e.projectMapPoint(point,pane),rect=canvas.getBoundingClientRect(),expected=r.screen(pane,point.x,point.y);assert(projected);near(projected.x,expected[0],'public x matches map transform');near(projected.y,expected[1],'public y matches map transform');near(parseFloat(node.style.left),projected.x-rect.left,'preview x');near(parseFloat(node.style.top),projected.y-rect.top,'preview y');assert.equal(r.win.getComputedStyle(node).pointerEvents,'none');const inverse=e.mapPointAt(projected.x,projected.y,pane);assert(inverse);near(inverse.x,point.x);near(inverse.y,point.y);}
 }
 function centered(point){for(const pane of[0,1]){if(pane&&!e.getState().split)continue;const rect=byId(pane?'map-right':'map-left').getBoundingClientRect(),projected=e.projectMapPoint(point,pane);assert(projected);near(projected.x,rect.left+rect.width/2,'shared center x');near(projected.y,rect.top+rect.height/2,'shared center y');}}
 async function tactical(){return{markers:plain(e.getState().markers),annotations:plain(await e.getAnnotationFloorSnapshot(1)),drawings:plain(await e.getDrawingFloorSnapshot(1)),floorSvg:e.configureFloorSvg(1).outerHTML};}
 async function saveCandidate(point){tap(point);assert.equal(byId('map-center-save').disabled,false);previews(point);click('map-center-save');await r.settle();assert.equal(byId('map-center-toolbar').hidden,true);assert.equal(r.doc.querySelectorAll('.map-center-preview').length,0);sameCenter(center(),{mapId:e.getState().mapId,...point,source:'custom'});centered(point);}
 function failCenterWrites(){const old=r.win.Storage.prototype.setItem;r.win.Storage.prototype.setItem=function(key,value){if(key===centerKey)throw Error('simulated center storage quota');return old.call(this,key,value);};return()=>{r.win.Storage.prototype.setItem=old;};}
 try{
  for(const name of ['getMapCenter','setMapCenter','resetMapCenter','mapPointAt','projectMapPoint'])assert.equal(typeof e[name],'function',name);
  for(const id of ['settings-map-center-name','settings-map-center-status','map-center-edit','map-center-reset','map-center-toolbar','map-center-save','map-center-cancel'])assert(byId(id),id);
  await r.orient(true);e.fit();const automaticBank=plain(center());assert.equal(automaticBank.source,'auto');assert.equal(automaticBank.mapId,'bank');
  e.chooseAnnotation('equipment-attack-drone');r.stroke(0,[[.3,.35]]);assert(e.getState().annotations.selectedRecord);e.setAnnotationSizePixels(33);e.setDrawingMode('pen');e.setDrawingShape('freehand');r.stroke(0,[[.45,.6],[.55,.6]]);e.setMarkerMode(true);r.stroke(0,[[.65,.4]]);e.setMarkerMode(false);await e.flushAnnotations();await e.flushDrawings();const formalBank=await tactical();assert.equal(formalBank.annotations.records.length,1);assert.equal(formalBank.drawings.strokes.length,1);assert.equal(formalBank.markers.length,1);const originalUndo={annotations:e.getState().annotations.canUndo,drawings:e.getState().drawing.canUndo,markers:e.getState().canUndoMarkers};assert(originalUndo.annotations&&originalUndo.drawings&&originalUndo.markers);
  cases.push('the real page exposes the per-map center controls/public APIs and starts with its automatic center while independently sized symbols, ink and markers are present');

  assert.equal(byId('map-center-advanced').open,false);await beginPick();e.fit();let held=r.screen(0,.3,.35),heldId=++pointer;r.fire(byId('map-left'),'pointerdown',heldId,held);await wait(620);assert.equal(e.getState().annotations.mode,'off');assert.equal(byId('annotation-property-form').hidden,true);r.fire(byId('map-stage'),'pointerup',heldId,held);assert.equal(byId('map-center-save').disabled,true);
  click('drawing-button');await r.settle();assert.equal(byId('map-center-toolbar').hidden,true);assert.equal(e.getState().drawing.mode,'pen');e.setDrawingMode('off');held=r.screen(0,.3,.35);heldId=++pointer;r.fire(byId('map-left'),'pointerdown',heldId,held);await wait(620);r.fire(byId('map-stage'),'pointerup',heldId,held);assert.equal(e.getState().annotations.mode,'edit');assert.equal(byId('annotation-property-form').hidden,true);e.setAnnotationMode(false);assert.deepEqual(await tactical(),formalBank);
  cases.push('advanced center settings start collapsed; holding an existing symbol while picking cannot enter icon editing or select a candidate, switching tools exits picking, and normal hold-selection resumes afterward without changing content');

  await beginPick();e.fit();const firstId=++pointer,a=r.screen(0,.45,.45),moved=[a[0]+28,a[1]+18],oldX=e.getState().x;r.fire(byId('map-left'),'pointerdown',firstId,a);r.fire(byId('map-stage'),'pointermove',firstId,moved);r.fire(byId('map-stage'),'pointerup',firstId,moved);assert.equal(byId('map-center-save').disabled,true);assert.notEqual(e.getState().x,oldX);
  const p1=r.screen(0,.35,.45),p2=r.screen(0,.65,.55),oldScale=e.getState().scale;r.fire(byId('map-left'),'pointerdown',++pointer,p1);const id1=pointer;r.fire(byId('map-left'),'pointerdown',++pointer,p2);const id2=pointer;r.fire(byId('map-stage'),'pointermove',id2,[p2[0]+28,p2[1]+18]);r.fire(byId('map-stage'),'pointerup',id2,[p2[0]+28,p2[1]+18]);r.fire(byId('map-stage'),'pointerup',id1,p1);assert.equal(byId('map-center-save').disabled,true);assert.notEqual(e.getState().scale,oldScale);sameCenter(center(),automaticBank);
  click('map-center-cancel');assert.equal(byId('map-center-toolbar').hidden,true);
  cases.push('center picking retains drag/pinch navigation; a drag or multitouch gesture does not create a saveable candidate or change the stored automatic center');

  await beginPick();e.fit();const bankA={x:.56,y:.51};tap(bankA);assert.equal(byId('map-center-save').disabled,false);sameCenter(center(),automaticBank);previews(bankA);e.zoom(1.25);e.setAngle(37);await r.settle();previews(bankA);e.setSplit(true);await e.flushAnnotations();await e.flushDrawings();await r.settle();previews(bankA);assert.equal(r.doc.querySelectorAll('.map-center-preview').length,2);
  click('map-center-cancel');sameCenter(center(),automaticBank);assert.equal(r.doc.querySelectorAll('.map-center-preview').length,0);
  cases.push('a tapped candidate is preview-only, projects correctly through zoom/rotation into both panes, and cancel removes its previews without committing the center');

  await beginPick();e.fit();await saveCandidate(bankA);const committedA=plain(center());assert.deepEqual({annotations:e.getState().annotations.canUndo,drawings:e.getState().drawing.canUndo,markers:e.getState().canUndoMarkers},originalUndo);
  for(const floor of r.win.MobileMapData.maps.find(map=>map.id==='bank').floors){e.setFloors(floor.id,1);await e.flushAnnotations();await e.flushDrawings();e.recenter();sameCenter(center(),committedA);centered(bankA);e.setAngle(23);centered(bankA);e.setAngle(71);centered(bankA);}
  e.setFloors(1,2);e.setSplit(true);await e.flushAnnotations();await e.flushDrawings();e.recenter();centered(bankA);e.swapFloors();e.recenter();centered(bankA);e.setSplit(false);e.setFloors(1,2);e.recenter();centered(bankA);assert.deepEqual(await tactical(),formalBank);
  cases.push('saving commits one shared normalized Bank center: every floor, single/split view, floor swap, recenter and center-based rotation use it while official symbol/ink/marker/export snapshots stay byte-equivalent');

  await beginPick();e.fit();tap({x:.52,y:.49});const storedA=r.win.localStorage.getItem(centerKey);click('map-center-cancel');sameCenter(center(),committedA);assert.equal(r.win.localStorage.getItem(centerKey),storedA);
  await beginPick();e.fit();tap({x:.54,y:.53});click('portrait-more-button');click('rotation-button');back();assert.equal(byId('map-center-toolbar').hidden,false);back();assert.equal(byId('map-center-toolbar').hidden,true);sameCenter(center(),committedA);assert.equal(r.win.localStorage.getItem(centerKey),storedA);
  cases.push('editing an already customized map still requires a new candidate; Cancel and Back preserve its committed center, with Back closing an open rotation panel before leaving the picker');

  await beginPick();e.fit();tap({x:.55,y:.54});await chooseMap('house');assert.equal(byId('map-center-toolbar').hidden,true);assert.equal(r.doc.querySelectorAll('.map-center-preview').length,0);assert.equal(center().source,'auto');const automaticHouse=plain(center());const houseB={x:.46,y:.52};await beginPick();e.fit();await saveCandidate(houseB);const committedHouse=plain(center());assert.notDeepEqual({x:committedHouse.x,y:committedHouse.y},bankA);
  await chooseMap('bank');sameCenter(center(),committedA);e.recenter();centered(bankA);assert.deepEqual(await tactical(),formalBank);
  cases.push('changing maps abandons an unsaved candidate; a different map can save its own center and returning to Bank restores its earlier shared center and tactical data');

  await beginPick();e.fit();const bankC={x:.58,y:.54};tap(bankC);const beforeCenter=plain(center()),beforeView=r.center(),beforePixels=r.effective(),beforeStorage=r.win.localStorage.getItem(centerKey),restoreWrites=failCenterWrites();click('map-center-save');await r.settle();restoreWrites();sameCenter(center(),beforeCenter);assert.equal(r.win.localStorage.getItem(centerKey),beforeStorage);assert.equal(byId('map-center-toolbar').hidden,false);assert.equal(byId('map-center-save').disabled,false);assert.match(byId('map-center-toolbar').textContent,/失败|quota|无法/);r.center().forEach((number,index)=>near(number,beforeView[index]));near(r.effective(),beforePixels);click('map-center-save');await r.settle();sameCenter(center(),{mapId:'bank',...bankC,source:'custom'});centered(bankC);const committedC=plain(center());assert.deepEqual(await tactical(),formalBank);
  cases.push('a center-storage failure keeps the old committed center and viewing position, leaves the candidate available to retry, and only successful saving recenters the map');

  await beginPick();e.fit();tap({x:.53,y:.57});const storedC=r.win.localStorage.getItem(centerKey);r.win.mobileApp.onAppLeave();await e.flushAnnotations();await e.flushDrawings();assert.equal(byId('map-center-toolbar').hidden,true);sameCenter(center(),committedC);assert.equal(r.win.localStorage.getItem(centerKey),storedC);
  await beginPick();e.fit();tap({x:.51,y:.55});click('global-settings-open');assert.equal(byId('global-settings-dialog').hidden,false);assert.equal(byId('map-center-toolbar').hidden,true);sameCenter(center(),committedC);assert.equal(r.win.localStorage.getItem(centerKey),storedC);back();assert.deepEqual(await tactical(),formalBank);
  cases.push('leaving the app or opening global settings abandons an uncommitted center candidate without changing the saved center or completed tactical content');

  const savedStorage=storage();await r.close();r=null;r=await fixture({storage:savedStorage,configureHost});e=r.engine;loadStyles();await r.orient(true);sameCenter(center(),committedC);e.recenter();centered(bankC);assert.deepEqual(await tactical(),formalBank);await chooseMap('house');sameCenter(center(),committedHouse);e.recenter();centered(houseB);await chooseMap('bank');sameCenter(center(),committedC);
  cases.push('a new whole-app runtime restores each map custom center from local storage while shared IndexedDB keeps the previous icon size, strokes and normalized marker coordinates unchanged');

  click('global-settings-open');const beforeResetStorage=r.win.localStorage.getItem(centerKey),restoreReset=failCenterWrites();click('map-center-reset');restoreReset();sameCenter(center(),committedC);assert.equal(r.win.localStorage.getItem(centerKey),beforeResetStorage);assert.match(byId('settings-map-center-status').textContent,/失败|quota|无法/);click('map-center-reset');sameCenter(center(),automaticBank);back();e.recenter();centered(automaticBank);assert.deepEqual(await tactical(),formalBank);await chooseMap('house');sameCenter(center(),committedHouse);assert.equal(center().source,'custom');assert.equal(automaticHouse.source,'auto');assert.deepEqual(r.errors,[]);
  cases.push('reset storage failure preserves the custom center; a successful reset restores the automatic center only for that map and does not alter another map center or any tactical/export snapshot');

  const report={pass:true,cases,scope:'Current full page, real engine/public projection and map center APIs, real built-in Bank/House SVG and shared fake IndexedDB under JSDOM. Pointer/RO/viewport/physical orientation and localStorage quota failures are explicit simulations. No browser/Android device, true sensors/touch/IME, native gallery or downloaded-map website transport acceptance.'};
  const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-map-center-integration.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
 }finally{if(r)await r.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});

