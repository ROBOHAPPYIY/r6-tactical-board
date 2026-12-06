const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {runtime}=require('./mobile-drawing-full-dom-regression.cjs');
const ink=require('../mobile-app/web/map-drawings.js');
const cases=[];
async function main(){
 let env=await runtime();
 try{
  let {engine,win,byId,click}=env;
  click('marker-button');click('annotation-red-point');env.stroke('left',[[210,160]]);env.stroke('left',[[340,170]]);
  assert.equal(engine.getState().markers.length,2);engine.setSplit(true);
  assert.equal(byId('marker-tools').parentElement.id,'bottombar');assert.equal(byId('floor-chips').hidden,true);assert.equal(byId('view-actions').hidden,true);
  click('marker-clear');assert.equal(engine.getState().markers.length,0);assert.equal(byId('marker-undo').disabled,false);
  click('marker-undo');assert.equal(engine.getState().markers.length,2);
  assert.equal(byId('map-left').querySelectorAll('.map-marker').length,2);assert.equal(byId('map-right').querySelectorAll('.map-marker').length,2);
  cases.push('red-dot clear has one-tap undo, restores both panes, and its controls occupy the footer instead of covering the map');

  const old=win.Storage.prototype.setItem;let fails=0;
  win.Storage.prototype.setItem=function(key,value){if(key==='r6calls.mobile.v1'){fails++;throw new win.DOMException('full','QuotaExceededError');}return old.call(this,key,value);};
  try{assert.equal(win.mobileApp.saveState(),false);assert.ok(fails);assert.equal(byId('save-status').hidden,false);assert.match(byId('save-status-text').textContent,/保存失败/);assert.equal(engine.getState().markers.length,2);}
  finally{win.Storage.prototype.setItem=old;}
  click('save-retry');assert.equal(byId('save-status').hidden,true);
  const saved=JSON.parse(win.localStorage.getItem('r6calls.mobile.v1'));
  assert.equal(saved.views.bank.markers.length,2);assert.equal('canUndoMarkers' in saved.views.bank,false);assert.equal('sourceGeneration' in saved.views.bank,false);
  cases.push('storage quota failure keeps final red dots visible, exposes retry outside the map, and successful retry saves data without transient history or source generation');

  click('marker-done');assert.equal(engine.getState().markerMode,false);assert.equal(byId('marker-tools').hidden,true);
  win.mobileApp.onAppLeave();assert.equal(engine.getState().canUndoMarkers,false);assert.equal(engine.getState().markers.length,2);
  const preferences=env.storage();engine.destroy();win.close();env=await runtime(preferences);({engine,win,byId,click}=env);
  assert.equal(engine.getState().markers.length,2);assert.equal(engine.getState().canUndoMarkers,false);
  cases.push('leaving and reopening preserves final red dots while dropping undo history, and Done restores normal footer controls');

  const generation=engine.getState().sourceGeneration;await env.choose('house');assert.ok(engine.getState().sourceGeneration>generation);
  const after=engine.getState().sourceGeneration;await env.choose('bank');assert.ok(engine.getState().sourceGeneration>after);assert.equal(engine.getState().markers.length,2);
  assert.deepEqual(env.errors,[]);engine.destroy();win.close();
  cases.push('each map load receives a new source generation for export validation, without changing saved red-dot locations');

  let fail=true,readCount=0;
  const store=ink.createMemoryStore({'bank|floor|1':{version:2,strokes:[{id:'old-ink',color:'#abcdef',width:.004,points:[[.2,.2],[.6,.6]]}]}});
  const faulty={...store,get:key=>{readCount++;return fail?Promise.reject(new Error('temporary read error')):store.get(key);}};
  env=await runtime(undefined,{allowDrawingError:true,engineOptions:{drawingStore:faulty}});({engine,win,byId,click}=env);
  assert.equal(engine.getState().drawing.ready,false);assert.equal(byId('drawing-button').disabled,false);
  assert.equal(byId('drawing-retry').hidden,false);assert.equal(byId('drawing-retry').parentElement.id,'bottombar');
  assert.equal(store.snapshot()['bank|floor|1'].strokes[0].id,'old-ink');
  const beforeRead=readCount;fail=false;click('drawing-retry');await env.until(()=>engine.getState().drawing.ready);
  assert.ok(readCount>beforeRead);assert.equal(byId('drawing-retry').hidden,true);assert.equal(engine.getState().drawing.count,1);
  assert.equal(store.snapshot()['bank|floor|1'].strokes[0].id,'old-ink');assert.deepEqual(env.errors,[]);
  cases.push('a temporary ink read failure leaves an enabled retry entry in the footer, retries after recovery and restores the old stroke without overwriting it');
  const result={pass:true,cases,scope:'Shipped UI/engine with fake IndexedDB and deliberately failing storage; no browser layout or Android device test'};
  fs.writeFileSync(path.join(__dirname,'mobile-v8-app-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
 }finally{env.engine.destroy();env.win.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
