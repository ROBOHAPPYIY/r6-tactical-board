'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');
const cases=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),plain=x=>JSON.parse(JSON.stringify(x));
async function run(){
 const r=await fixture(),e=r.engine,{win,doc,byId}=r;
 const change=(id,value)=>{byId(id).value=String(value);byId(id).dispatchEvent(new win.Event('change',{bubbles:true}));};
 const input=(id,value)=>{byId(id).value=String(value);byId(id).dispatchEvent(new win.Event('input',{bubbles:true}));};
 const click=selector=>{const node=doc.querySelector(selector);assert(node,selector);node.click();};
 const library=()=>{if(byId('annotations-panel').hidden)r.click('marker-button');click('#annotation-tabs [data-category="equipment"]');click('#annotation-sides [data-side="attack"]');};
 const pick=id=>click('#annotation-items [data-item-id="'+id+'"]');
 const snapshot=()=>e.getAnnotationFloorSnapshot(e.getState().leftFloor);
 const back=()=>assert.equal(win.mobileApp.handleBack(),true);
 async function until(check){const end=Date.now()+10000;while(!check()){if(Date.now()>end)throw Error('portrait state timeout: '+byId('message-detail').textContent+' '+r.errors.join(';'));await wait(10);}}
 async function chooseMap(id){r.click('map-switch');const map=win.MobileMapData.maps.find(m=>m.id===id);const card=[...doc.querySelectorAll('.map-card')].find(node=>node.querySelector('.map-card-copy>span').textContent===map.name);assert(card,id);card.click();await until(()=>e.getState().mapId===id&&byId('map-message').hidden&&e.getState().annotations.ready&&e.getState().drawing.ready);await r.settle();}
 try{
  await r.orient(true);e.fit();assert.equal(r.app.dataset.layout,'portrait');
  for(const message of ['ResizeObserver loop limit exceeded','ResizeObserver loop completed with undelivered notifications.']){
   win.dispatchEvent(new win.ErrorEvent('error',{message}));assert.equal(byId('map-message').hidden,true,'observer scheduling notice must not become a startup failure');
  }
  assert.equal(r.errors.length,2);r.errors.length=0;
  cases.push('known browser ResizeObserver scheduling notices leave the initialized portrait map usable instead of covering it with a startup-failure panel');

  library();assert.equal(byId('annotation-continuous').closest('#annotation-settings'),null);pick('equipment-attack-drone');assert.equal(byId('annotations-panel').hidden,true);
  r.stroke(0,[[.35,.5]]);await e.flushAnnotations();assert.equal((await snapshot()).records.length,1);assert.equal(byId('map-message').hidden,true);await r.settle();
  cases.push('portrait real catalog selection, sheet close and immediate map placement complete without a fatal error or a stuck layout transaction');

  r.click('portrait-more-button');
  for (const id of ['floor-chips','view-actions']) {
    assert.equal(byId(id).parentElement,byId('portrait-more-panel')); assert.equal(byId(id).hidden,false);
  }
  const toolbar=byId('annotation-toolbar'),tools=byId('annotation-tools-scroll');
  assert.equal(toolbar.hidden,false); r.click('portrait-more-button');
  assert.equal(byId('annotation-done').parentElement,toolbar);
  for(const id of ['annotation-undo','annotation-delete','annotation-pane','annotation-exit-cancel'])assert(tools.contains(byId(id)),id);
  tools.scrollLeft=308;
  r.click('annotation-done');assert.equal(toolbar.hidden,true);
  e.setAnnotationMode(true);assert.equal(toolbar.hidden,false);assert.equal(tools.scrollLeft,0);
  cases.push('opening More preserves the floor and camera controls, and Done belongs to the fixed toolbar as reopening resets the scrolled editing slot');
  const footer=byId('bottombar'),original=footer.getBoundingClientRect.bind(footer);let extra=2;
  footer.getBoundingClientRect=()=>{const value=original();return {...value,height:value.height+extra};};
  const beforeStyle=r.app.getAttribute('style');r.flushObservers();assert.equal(r.app.getAttribute('style'),beforeStyle,'observer delivery must not synchronously write map geometry');
  await r.settle();assert.equal(parseFloat(r.app.style.getPropertyValue('--portrait-footer-height')),original().height+extra);extra=0;await r.settle();
  const tx=r.transactions.length;r.flushObservers();await wait(25);assert.equal(r.transactions.length,tx);
  cases.push('changed portrait footer measurements settle on a later frame; repeated unchanged ResizeObserver delivery does not synchronously write geometry or start another transaction');

  library();byId('annotation-continuous').checked=true;byId('annotation-continuous').dispatchEvent(new win.Event('change',{bubbles:true}));pick('equipment-attack-drone');assert.equal(byId('annotations-panel').hidden,false);
  e.fit();r.stroke(0,[[.3,.35]]);r.stroke(0,[[.7,.65]]);assert.equal((await snapshot()).records.length,3);assert.equal(byId('annotations-panel').hidden,false);
  const other=win.MobileAnnotationCatalog.items.find(item=>item.kind==='equipment'&&item.side==='attack'&&item.id!=='equipment-attack-drone');pick(other.id);r.stroke(0,[[.7,.35]]);assert.equal((await snapshot()).records.at(-1).itemId,other.id);assert.equal(byId('annotations-panel').hidden,false);await r.settle();
  cases.push('portrait continuous placement keeps its top-level toggle and library open across map taps and a mid-sequence change to another real equipment icon');

  r.click('annotations-close');e.setAnnotationMode(true);r.stroke(0,[[.7,.35]]);const record=e.getState().annotations.selectedRecord;assert(record);
  const formal=plain(await snapshot());r.click('annotation-properties');input('annotation-note','portrait live preview');assert(e.getState().annotations.propertyPreview);r.click('annotation-properties-cancel');assert.deepEqual(plain(await snapshot()),formal);
  r.click('annotation-properties');input('annotation-note','portrait saved');byId('annotation-property-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));assert.equal((await snapshot()).records.find(item=>item.id===record.id).note,'portrait saved');
  cases.push('portrait properties retain live preview, cancellation and explicit save semantics after continuous library placement');

  library();r.click('annotation-red-point');e.fit();r.stroke(0,[[.5,.5]]);assert.equal(e.getState().markers.length,1);r.stroke(0,[[.5,.5]]);assert.equal(e.getState().markers.length,0);r.click('marker-undo');assert.equal(e.getState().markers.length,1);
  r.click('marker-clear');assert.equal(byId('marker-summary').textContent,'0/200');
  r.click('marker-undo');assert.equal(byId('marker-summary').textContent,'1/200');
  const markerDone=byId('marker-done'), point={identifier:1,clientX:330,clientY:730}, hitTest=doc.elementFromPoint;
  function doneTouch(type,touches,changedTouches=[]){
   const event=new win.Event(type,{cancelable:true,bubbles:true});
   Object.assign(event,{touches,changedTouches});
   markerDone.dispatchEvent(event);
   return event;
  }
  try{
   doc.elementFromPoint=()=>markerDone;
   doneTouch('touchstart',[point]);
   assert.equal(doneTouch('touchend',[],[{...point,clientX:310}]).defaultPrevented,false);
   assert.equal(e.getState().markerMode,true);
   doneTouch('touchstart',[point]);
   assert.equal(doneTouch('touchend',[],[point]).defaultPrevented,true);
  } finally {doc.elementFromPoint=hitTest;}
  assert.equal(e.getState().markerMode,false);
  assert.equal(byId('floor-chips').parentElement,byId('bottombar'));assert.equal(byId('floor-chips').hidden,false);
  cases.push('portrait red-point shortcut supports add, remove, clear and undo; Done accepts a stationary touch, ignores a moved touch and restores floor controls');

  e.fit();r.click('drawing-button');input('drawing-color','#25aaff');change('drawing-width',8);r.stroke(0,[[.4,.45],[.6,.45]]);let ink=await e.getDrawingFloorSnapshot(e.getState().leftFloor);assert.equal(ink.strokes.length,1);
  r.click('drawing-undo');assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length,0);r.click('drawing-redo');assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length,1);
  for(const [shape,points]of [['rectangle',[[.3,.3],[.5,.55]]],['triangle',[[.3,.3],[.6,.3],[.45,.6]]],['circle',[[.5,.5],[.6,.5]]],['trapezoid',[[.3,.3],[.6,.6]]],['sector',[[.5,.5],[.6,.5],[.5,.6]]]]){change('drawing-shape',shape);points.forEach(point=>r.stroke(0,[point]));assert.equal(e.getState().drawing.shapePending,false,shape);}
  assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length,6);r.click('drawing-clear');assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length,0);r.click('drawing-undo');assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length,6);r.click('drawing-done');await r.settle();
  cases.push('portrait pen, color/width, undo/redo, all five hollow shapes, clear and undo-clear complete through the visible controls without component errors');

  library();byId('annotation-search').focus();pick('equipment-attack-drone');if(!byId('annotations-panel').hidden)r.click('annotations-close');e.fit();r.click('drawing-button');change('drawing-shape','circle');r.stroke(0,[[.5,.5]]);assert.equal(e.getState().drawing.shapePending,true);await wait(340);assert.equal(e.getState().drawing.shapePending,true,'closing a search field without physical rotation must not cancel a new drawing gesture');r.click('drawing-shape-cancel');r.click('drawing-done');
  cases.push('closing catalog search and moving focus without a direction/viewport change does not later reset the map or erase an unfinished shape');

  r.click('compare-button');change('left-floor',1);change('right-floor',2);await e.flushDrawings();await e.flushAnnotations();await r.settle();assert.equal(e.getState().split,true);assert.equal(byId('compare-floors').hidden,false);r.click('swap-floors');assert.equal(e.getState().leftFloor,2);assert.equal(e.getState().rightFloor,1);
  change('right-floor',2);await e.flushDrawings();await e.flushAnnotations();r.click('drawing-button');e.setDrawingShape('freehand');r.stroke(0,[[.4,.4],[.6,.4]]);change('drawing-pane',1);r.stroke(1,[[.4,.6],[.6,.6]]);assert.equal(e.getState().drawing.count,1);assert(byId('drawing-priority-badge').textContent.includes('上方'));r.click('drawing-done');await r.settle();
  cases.push('portrait upper/lower floor changes, swapping and same-floor independent ink keep the upper-pane save priority and reachable controls');

  r.click('portrait-more-button');r.click('rotation-button');
  r.click('rotate-left');assert.equal(byId('angle-label').textContent,'345°');assert.equal(byId('rotation-value').textContent,'345°');
  r.click('rotate-reset');assert.equal(e.getState().angle,0);assert.equal(byId('rotation-value').textContent,'0°');
  r.click('rotate-right');assert.equal(e.getState().angle,15);back();r.click('portrait-more-button');r.click('zoom-in');r.click('zoom-out');r.click('recenter-map');assert.equal(e.getState().angle,15);r.click('fit-map');assert.equal(e.getState().angle,0);
  r.click('layers-button');byId('layer-labels').checked=false;byId('layer-labels').dispatchEvent(new win.Event('change',{bubbles:true}));assert.equal(e.getState().layers.labels,false);r.click('export-open');assert.equal(byId('export-dialog').hidden,false);assert(byId('export-floor-list').querySelectorAll('input').length>0);back();
  cases.push('portrait More rotation/fit/recenter and direct layers, zoom, layer controls and complete-floor export selection open and close through their normal routes');

  for(const id of ['district','casino','bank']){await chooseMap(id);assert.equal(r.app.dataset.layout,'portrait');assert.equal(byId('map-message').hidden,true);}
  assert.equal(e.getState().markers.length,1);r.click('map-switch');input('map-search','银行');assert.equal(doc.querySelectorAll('.map-card').length,1);r.click('help-open');assert.equal(byId('help-dialog').hidden,false);back();r.click('backup-entry');assert.equal(byId('backup-dialog').hidden,false);back();r.click('update-open');assert.equal(byId('updates-dialog').hidden,false);back();back();
  cases.push('portrait single-layer and multi-layer map changes restore data; map search, help, backup and update panels retain correct Back routing');

  r.click('portrait-more-button');r.click('hide-controls');await r.settle();assert(r.app.classList.contains('controls-hidden'));await r.orient(false);await r.orient(true);r.click('reveal-controls');await r.settle();assert(!r.app.classList.contains('controls-hidden'));assert.equal(byId('map-message').hidden,true);assert.deepEqual(r.errors,[]);
  cases.push('portrait full-screen round trips and landscape/portrait return keep the map initialized with no unexpected runtime errors');

  win.dispatchEvent(new win.ErrorEvent('error',{message:'TypeError: injected real runtime failure'}));assert.equal(byId('map-message').hidden,false);assert.equal(byId('message-title').textContent,'地图操作出现异常');assert(byId('message-detail').textContent.includes('injected real runtime failure'));assert.equal(r.errors.length,1);
  cases.push('genuine runtime failures remain visible with their detail and an operation-error title; the observer notice filter does not hide actual exceptions');
  const report={pass:true,cases,scope:'Full production page/engine/controls in portrait under JSDOM, actual built-in maps and fake IndexedDB; observer notices are explicitly injected and layout timing/geometry are simulated. Export/gallery/native transport, physical sensors/touch/IME and animation appearance are not device-verified.'};
  const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-portrait-functional-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
 }finally{await r.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
