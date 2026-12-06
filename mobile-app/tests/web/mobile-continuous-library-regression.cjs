'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {JSDOM}=require('jsdom'),{IDBFactory}=require('fake-indexeddb');
const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web');
const reportDir=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');
const cases=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),plain=value=>JSON.parse(JSON.stringify(value));
async function fixture(saved){
 const dom=new JSDOM(fs.readFileSync(path.join(web,'index.html'),'utf8'),{url:'https://appassets.androidplatform.net/assets/index.html',runScripts:'outside-only',pretendToBeVisual:true});
 const win=dom.window,doc=win.document,byId=id=>doc.getElementById(id),app=byId('app'),errors=[];let engine,portrait=false,sequence=1,pointer=100;
 win.indexedDB=new IDBFactory();win.fetch=async()=>({ok:true,json:async()=>({ok:true,installed:[]})});
 win.__R6_DEVICE_ORIENTATION__={orientation:'landscape',rotation:90,sequence};
 if(saved)Object.entries(saved).forEach(([key,value])=>win.localStorage.setItem(key,value));
 Object.defineProperty(win,'innerWidth',{get:()=>portrait?390:844,configurable:true});Object.defineProperty(win,'innerHeight',{get:()=>portrait?844:390,configurable:true});
 win.matchMedia=query=>({matches:query.includes('orientation')?portrait:true,addEventListener(){},removeEventListener(){}});
 win.addEventListener('error',event=>errors.push(event.message));
 function rect(left,top,width,height){return{left,top,width,height};}
 function footerHeight(){return portrait?52+(app.classList.contains('portrait-annotations')||app.classList.contains('portrait-drawing')?114:0):48;}
 function stageRect(){const open=app.classList.contains('annotations-panel-open'),width=portrait?390:844,height=portrait?844:390,top=portrait?52:48,bottom=portrait?(open?Math.min(height/2,430):footerHeight())+62:48;return rect(0,top,width-(!portrait&&open?288:0),height-top-bottom);}
 win.HTMLElement.prototype.getBoundingClientRect=function(){const r=stageRect(),split=!byId('right-pane').hidden;if(this.id==='bottombar')return rect(0,844-footerHeight()-62,portrait?390:844,footerHeight());if(this.id==='annotations-panel')return portrait?rect(0,844-62-422,390,422):rect(556,48,288,294);if(this.id==='map-stage')return r;if(/^(map-left|map-right|left-pane|right-pane)$/.test(this.id)){const right=/right/.test(this.id);if(!split)return right?rect(r.left,r.top,0,0):r;return portrait?rect(r.left,r.top+(right?r.height/2:0),r.width,r.height/2):rect(r.left+(right?r.width/2:0),r.top,r.width/2,r.height);}return rect(0,0,portrait?390:844,portrait?844:390);};
 const append=doc.head.appendChild.bind(doc.head);doc.head.appendChild=function(node){append(node);if(node.tagName==='SCRIPT')setImmediate(()=>{try{win.eval(fs.readFileSync(path.join(web,new URL(node.src).pathname.replace(/^\/assets\//,'')),'utf8'));node.onload?.();}catch(error){node.onerror?.();}});return node;};
 for(const node of doc.querySelectorAll('script[src]')){const file=node.getAttribute('src');if(file==='app.js'){const Engine=win.MobileMapEngine;win.MobileMapEngine=function(options){engine=new Engine(options);return engine;};}win.eval(fs.readFileSync(path.join(web,file),'utf8'));}
 async function until(fn){const deadline=Date.now()+12000;while(!fn()){if(Date.now()>deadline)throw Error('continuous fixture not ready: '+errors.join(';'));await wait(10);}}
 await until(()=>engine&&byId('map-message').hidden&&engine.getState().annotations.ready&&engine.getState().drawing.ready);await wait(40);engine.fit();
 const click=id=>byId(id).click(),change=(id,value)=>{byId(id).value=String(value);byId(id).dispatchEvent(new win.Event('change',{bubbles:true}));};
 function checked(value){byId('annotation-continuous').checked=value;byId('annotation-continuous').dispatchEvent(new win.Event('change',{bubbles:true}));}
 function button(selector){const value=doc.querySelector(selector);assert(value,selector);value.click();return value;}
 function library(category='equipment',side='attack'){click('marker-button');button('#annotation-tabs [data-category="'+category+'"]');button('#annotation-sides [data-side="'+side+'"]');}
 function pick(id){return button('#annotation-items [data-item-id="'+id+'"]');}
 function screen(x,y){const state=engine.getState(),box=state.coordinateSpace,r=byId('map-left').getBoundingClientRect(),scale=+byId('map-left').querySelector('.mobile-map-svg').style.transform.match(/scale\(([^)]+)\)/)[1],a=state.angle*Math.PI/180,dx=(x-.5)*box[2],dy=(y-.5)*box[3];return[r.left+r.width/2+state.x+(dx*Math.cos(a)-dy*Math.sin(a))*scale,r.top+r.height/2+state.y+(dx*Math.sin(a)+dy*Math.cos(a))*scale];}
 function fire(target,type,id,point){const event=new win.Event(type,{bubbles:true,cancelable:true});Object.assign(event,{pointerId:id,pointerType:'touch',button:0,clientX:point[0],clientY:point[1]});target.dispatchEvent(event);}
 function tap(x,y){const id=++pointer,p=screen(x,y);fire(byId('map-left'),'pointerdown',id,p);fire(byId('map-stage'),'pointerup',id,p);}
 async function orient(){portrait=true;win.dispatchEvent(new win.CustomEvent('r6-device-orientation',{detail:{orientation:'portrait',rotation:0,sequence:++sequence}}));win.dispatchEvent(new win.Event('resize'));await wait(150);}
 async function snapshot(){await engine.flushAnnotations();return plain(await engine.getAnnotationFloorSnapshot(engine.getState().leftFloor));}
 function storage(){return{'r6calls.mobile.annotationLibrary.v1':win.localStorage.getItem('r6calls.mobile.annotationLibrary.v1')};}
 return{win,doc,app,byId,engine,click,change,checked,button,library,pick,tap,fire,screen,orient,snapshot,storage,errors,async close(){win.mobileApp.onAppLeave();await engine.flushAnnotations().catch(()=>{});engine.destroy();await wait(10);win.close();}};
}
async function run(){
 const r=await fixture();let reopened;
 try{
  const e=r.engine,control=r.byId('annotation-continuous');
  r.library();
  const quick=r.byId('annotation-quick-row'), heading=r.doc.querySelector('.annotation-heading');
  assert.equal(quick.previousElementSibling,heading);
  assert.equal(control.nextElementSibling.className,'switch');
  assert.equal(control.nextElementSibling.getAttribute('aria-hidden'),'true');
  assert.equal(r.doc.querySelectorAll('#annotation-continuous').length,1);assert(r.byId('annotation-quick-row').contains(control));assert(!r.byId('annotation-settings').contains(control));assert.equal(r.byId('annotation-settings').hidden,true);assert.equal(r.byId('annotation-quick-row').hidden,false);assert.equal(control.checked,false);
  cases.push('one continuous control is in the fixed library quick row beside red-point access, outside collapsed settings, with the previous default off');
  for(const split of [false,true]){
    if(split){r.click('annotations-close');r.click('compare-button');r.library();}
    r.click('annotations-close');
    assert.equal(e.getState().annotations.mode,'off');
    assert.equal(r.byId('annotation-toolbar').hidden,true);
    assert.equal(r.byId('floor-chips').hidden,split);
    assert.equal(r.byId('compare-floors').hidden,!split);
    assert.equal(r.byId('view-actions').hidden,false);
    r.library();
    assert.equal(r.win.mobileApp.handleBack(),true);
    assert.equal(e.getState().annotations.mode,'off');
    assert.equal(r.byId(split?'compare-floors':'floor-chips').hidden,false);
    if(split)r.click('compare-button');
    r.library();
  }
  cases.push('canceling a fresh icon library with Close or Back leaves editing and immediately restores the correct single or split floor controls');
  r.pick('equipment-attack-drone');assert.equal(r.byId('annotations-panel').hidden,true);assert.equal(e.getState().annotations.mode,'place');r.tap(.3,.3);assert.equal(e.getState().annotations.mode,'edit');assert.equal((await r.snapshot()).records.length,1);
  const selectedBefore=e.getState().annotations.selectedRecord;
  r.library();r.click('annotations-close');
  assert.equal(e.getState().annotations.mode,'edit');
  assert.deepEqual(plain(e.getState().annotations.selectedRecord),plain(selectedBefore));
  r.click('annotation-done');
  assert.equal(r.byId('floor-chips').hidden,false);
  assert.equal(r.byId('view-actions').hidden,false);
  cases.push('canceling a library opened by an existing editor keeps the selected annotation and Done restores floor switching');
  cases.push('with continuous disabled the real picker closes after choosing and one map tap still returns placement to edit mode');
  e.clearAnnotations();r.library();r.checked(true);r.byId('annotation-library').scrollTop=117;r.pick('equipment-attack-drone');assert.equal(r.byId('annotations-panel').hidden,false);assert.equal(r.byId('annotation-library').scrollTop,117);assert.equal(r.doc.querySelector('#annotation-items [data-item-id="equipment-attack-drone"]').getAttribute('aria-pressed'),'true');assert.match(r.byId('annotation-library-note').textContent,/已选.*连续放置/);assert.equal(r.byId('annotation-library-note').hidden,false);assert.equal(r.doc.activeElement.dataset.itemId,'equipment-attack-drone');
  r.tap(.25,.35);r.tap(.55,.35);let records=(await r.snapshot()).records;assert.equal(records.length,2);assert(records.every(value=>value.itemId==='equipment-attack-drone'));assert.equal(e.getState().annotations.mode,'place');assert.equal(r.byId('annotations-panel').hidden,false);
  cases.push('continuous selection keeps the library open, preserves scroll/focus, highlights the active item and accepts repeated actual map pointer taps outside the panel');
  const other=r.win.MobileAnnotationCatalog.items.find(value=>value.kind==='equipment'&&value.side==='attack'&&value.id!=='equipment-attack-drone');r.pick(other.id);assert.equal(r.byId('annotations-panel').hidden,false);assert.equal(e.getState().annotations.itemId,other.id);r.tap(.75,.6);records=(await r.snapshot()).records;assert.equal(records.length,3);assert.equal(records[2].itemId,other.id);assert.equal(records[0].itemId,'equipment-attack-drone');assert.equal(records[1].itemId,'equipment-attack-drone');assert.equal(r.doc.querySelector('#annotation-items [data-item-id="equipment-attack-drone"]').getAttribute('aria-pressed'),'false');
  cases.push('the next equipment can be chosen in the same open library between placements without changing or duplicating the existing instances');
  r.checked(false);assert.equal(JSON.parse(r.storage()['r6calls.mobile.annotationLibrary.v1']).continuous,false);r.pick('equipment-attack-drone');assert.equal(r.byId('annotations-panel').hidden,true);r.tap(.75,.8);assert.equal(e.getState().annotations.mode,'edit');
  cases.push('turning the top control off persists the choice and the next selection again closes the menu and places a single instance');
  r.library();r.checked(true);r.pick(other.id);assert.equal(r.win.mobileApp.handleBack(),true);assert.equal(r.byId('annotations-panel').hidden,true);assert.equal(e.getState().annotations.mode,'place');r.library();assert.equal(control.checked,true);r.pick(other.id);r.click('annotations-close');assert.equal(r.byId('annotations-panel').hidden,true);
  cases.push('Android Back or the explicit close button can still collapse a retained library while the continuous preference remains selected on reopen');
  r.tap(.55,.75);const formal=await r.snapshot();r.click('annotation-properties');assert.equal(r.byId('annotation-property-form').hidden,false);assert.equal(r.byId('annotation-quick-row').hidden,true);r.byId('annotation-note').value='preview only';r.byId('annotation-note').dispatchEvent(new r.win.Event('input',{bubbles:true}));assert.equal(e.getState().annotations.propertyPreview,true);r.click('annotation-properties-cancel');assert.deepEqual((await r.snapshot()).records,formal.records);
  r.click('annotation-replace');assert.equal(r.byId('annotation-continuous').checked,true);r.pick('equipment-attack-drone');assert.equal(r.byId('annotations-panel').hidden,true);const replaced=(await r.snapshot()).records;assert.equal(replaced.length,formal.records.length);assert.equal(replaced.at(-1).id,formal.records.at(-1).id);assert.equal(replaced.at(-1).itemId,'equipment-attack-drone');
  cases.push('continuous library retention does not leak into properties or replacement: cancel restores the formal record and replacement closes without duplicating its stable instance');
  r.library();r.click('annotation-red-point');assert.equal(r.byId('annotations-panel').hidden,true);assert.equal(e.getState().markerMode,true);assert.equal(e.getState().annotations.mode,'off');
  cases.push('the red-point shortcut retains its explicit close-and-switch behavior even when continuous icon placement is preferred');
  await r.orient();r.library();e.clearAnnotations();r.pick('equipment-attack-drone');assert.equal(r.byId('annotations-panel').hidden,false);const stage=r.byId('map-stage').getBoundingClientRect(),panel=r.byId('annotations-panel').getBoundingClientRect();assert(stage.height>100);assert(stage.top+stage.height<=panel.top+1);assert.equal(r.byId('map-stage').inert,false);r.tap(.4,.4);r.tap(.6,.6);assert.equal((await r.snapshot()).records.length,2);assert.equal(r.byId('annotations-panel').hidden,false);const old=e.getState().scale,a=r.screen(.3,.3),b=r.screen(.7,.7);r.fire(r.byId('map-left'),'pointerdown',9901,a);r.fire(r.byId('map-left'),'pointerdown',9902,b);r.fire(r.byId('map-stage'),'pointermove',9902,[b[0]+40,b[1]+30]);r.fire(r.byId('map-stage'),'pointerup',9902,[b[0]+40,b[1]+30]);r.fire(r.byId('map-stage'),'pointerup',9901,a);assert.notEqual(e.getState().scale,old);assert.equal((await r.snapshot()).records.length,2);assert.equal(r.byId('annotations-panel').hidden,false);
  cases.push('portrait uses the retained bottom sheet with a separate tappable map region; real placement and two-finger zoom remain available without adding phantom symbols');
  reopened=await fixture(r.storage());reopened.library();assert.equal(reopened.byId('annotation-continuous').checked,true);reopened.pick('equipment-attack-drone');assert.equal(reopened.byId('annotations-panel').hidden,false);assert.equal(reopened.engine.getState().annotations.continuous,true);assert.equal(r.errors.length,0);assert.equal(reopened.errors.length,0);
  await reopened.orient();
  reopened.checked(false);
  reopened.click('annotations-close');
  reopened.click('annotation-done');
  for (const mode of ['drawing','annotation']) {
    for (const exit of ['done','exit-cancel','back']) {
      if (mode === 'drawing') reopened.click('drawing-button');
      else { reopened.library(); reopened.pick('equipment-attack-drone'); }
      assert.equal(reopened.byId('portrait-nav').hidden,true);
      assert.equal(reopened.byId(mode+'-toolbar').hidden,false);
      if (exit === 'back') assert.equal(reopened.win.mobileApp.handleBack(),true);
      else reopened.click(mode+'-'+exit);
      assert.equal(reopened.byId('portrait-nav').hidden,false);
      assert.equal(reopened.byId(mode+'-toolbar').hidden,true);
      assert.equal(reopened.byId('floor-chips').parentNode.id,'bottombar');
      assert.equal(reopened.byId('floor-chips').hidden,false);
    }
    cases.push('portrait '+mode+' uses one editor row and restores floor controls on Done, Cancel and Back');
  }
  const manifest=fs.readFileSync(path.join(web,'../android/AndroidManifest.xml'),'utf8');assert.match(manifest,/android:versionCode="134"/);assert.match(manifest,/android:versionName="2\.0\.0"/);
  cases.push('the existing library preference restores on a new app runtime, and the Android manifest identifies this release as 2.0.0/134');
  const report={pass:true,cases,scope:'Current shipped index and all production scripts, actual offline Bank SVG, real engine/gesture and fake IndexedDB under JSDOM. Geometry/physical orientation/network are explicit doubles; no browser visual layout, device touch, IME or animation acceptance.'};fs.writeFileSync(path.join(reportDir,'mobile-continuous-library-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }finally{await r.close();if(reopened)await reopened.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
