'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{JSDOM}=require('jsdom');
const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web');
const api=require(path.join(web,'task-guide.js')),cases=[];
function fixture(options={}){
 const dom=new JSDOM('<!doctype html><section id="help-dialog"><button id="task-guide-open" aria-controls="task-guide" aria-expanded="false">三步上手</button><section id="task-guide" hidden></section></section><main id="map-stage"></main>',{url:'https://appassets.androidplatform.net/assets/index.html',pretendToBeVisual:true});
 const win=dom.window,doc=win.document,byId=id=>doc.getElementById(id),notices=[],calls=[];
 let ready=options.ready!==false,opened=0;
 const state={mapId:'bank',markers:[],leftFloor:1,annotations:{ready:true},drawing:{ready:true}};
 const engine={getState(){return Object.assign({},state,{annotations:{ready}});}};
 win.localStorage.setItem('r6calls.mobile.v1','existing tactical map and red points');
 if(options.saved)win.localStorage.setItem(api.STORAGE_KEY,'shown');
 if(options.readError)win.Storage.prototype.getItem=function(){throw Error('blocked');};
 if(options.writeError)win.Storage.prototype.setItem=function(){throw Error('quota');};
 const notice={show(text,settings){notices.push({text,settings});}};
 const guide=api.create({document:doc,engine,notice,onAction:options.noAction?undefined:function(id){calls.push(id);if(options.throwAction)throw Error('blocked');return options.refuseAction?false:true;},onOpen(){opened++;return !options.refuseOpen;}});
 return{win,doc,byId,notices,calls,state,guide,setReady(value){ready=value;},opened:()=>opened,close(){guide.destroy();win.close();}};
}
function run(){
 let r=fixture();try{
  assert(r.byId('task-guide').hidden);assert.equal(r.byId('task-guide-open').getAttribute('aria-expanded'),'false');assert.equal(r.win.localStorage.getItem(api.STORAGE_KEY),null);assert.equal(r.win.localStorage.getItem('r6calls.mobile.v1'),'existing tactical map and red points');
  cases.push('creating the optional embedded guide adds no map overlay, writes no preference before an offer and leaves existing tactical data intact');
  r.byId('task-guide-open').click();assert(!r.byId('task-guide').hidden);assert.equal(r.guide.getState().step,0);assert.equal(r.doc.activeElement,r.byId('task-guide-title'));assert.match(r.byId('task-guide-instruction').textContent,/收藏、最近/);assert.equal(r.byId('task-guide-open').getAttribute('aria-expanded'),'true');
  const original=JSON.stringify(r.state);r.byId('task-guide-go').click();assert.deepEqual(r.calls,['map']);assert.equal(r.guide.getState().step,0);assert.equal(JSON.stringify(r.state),original);assert(!r.byId('task-guide').textContent.includes('已完成'));
  cases.push('explicitly opening focuses one concise task; choosing its entry requests the existing map selector without advancing or claiming that a map has actually been selected');
  r.byId('task-guide-next').click();assert.match(r.byId('task-guide-instruction').textContent,/红点标记/);r.byId('task-guide-go').click();assert.deepEqual(r.calls,['map','marker']);assert.equal(r.state.markers.length,0);assert.match(r.notices.at(-1).text,/共享红点/);assert.equal(r.guide.getState().step,1);
  cases.push('the marker task requests only the existing red-point entry and describes sharing without planting a demonstration marker or manufacturing completion');
  r.byId('task-guide-next').click();r.byId('task-guide-go').click();assert.deepEqual(r.calls,['map','marker','export']);assert.match(r.byId('task-guide-instruction').textContent,/仅当前楼层/);assert.match(r.notices.at(-1).text,/确认后才保存/);assert.equal(JSON.stringify(r.state),original);assert.equal(r.win.localStorage.getItem('r6calls.mobile.v1'),'existing tactical map and red points');
  cases.push('the export task opens selection only, keeps actual saving explicit and never invokes a native export or changes formal tactical records');
  r.byId('task-guide-prev').click();assert.equal(r.guide.getState().step,1);r.byId('task-guide-next').click();r.byId('task-guide-next').click();assert(r.byId('task-guide').hidden);assert.equal(r.doc.activeElement,r.byId('task-guide-open'));assert.equal(r.guide.getState().step,0);assert.equal(r.win.localStorage.getItem(api.STORAGE_KEY),null);
  cases.push('steps may be reviewed or skipped; ending collapses the in-help section, returns focus and does not store a fake tutorial completion');
  assert(r.guide.offer());assert.equal(r.notices.at(-1).settings.duration,5000);assert.equal(r.notices.at(-1).settings.label,'试一试');assert.equal(r.win.localStorage.getItem(api.STORAGE_KEY),'shown');assert(!r.guide.offer());r.notices.at(-1).settings.action();assert.equal(r.opened(),1);assert(r.guide.getState().open);assert.equal(r.guide.getState().step,0);
  cases.push('the first-use invitation is a single five-second optional action, persists only its shown preference and opens existing help only after the user chooses Try');
 }finally{r.close();}
 r=fixture({saved:true});try{assert(!r.guide.offer());r.byId('task-guide-open').click();assert(r.guide.getState().open);}finally{r.close();}
 cases.push('a new runtime suppresses an already shown first-use invitation while allowing the task guide to be reopened from help');
 r=fixture({readError:true,writeError:true});try{assert(r.guide.offer());assert(!r.guide.offer());r.byId('task-guide-open').click();r.byId('task-guide-go').click();assert.deepEqual(r.calls,['map']);}finally{r.close();}
 cases.push('denied or full preference storage cannot block help or repeated action entries; the invitation remains once per runtime even when its preference cannot be written');
 r=fixture();try{
  const notice=r.doc.createElement('div');notice.id='app-notice';notice.textContent='已清空 · 5秒内可撤销';r.doc.body.appendChild(notice);assert(!r.guide.offer());assert.equal(r.notices.length,0);assert.equal(notice.textContent,'已清空 · 5秒内可撤销');assert.equal(r.win.localStorage.getItem(api.STORAGE_KEY),null);
  notice.textContent='红点已达200个上限';assert(!r.guide.offer());assert.equal(notice.textContent,'红点已达200个上限');notice.hidden=true;
  r.state.markerMode=true;assert(!r.guide.offer());r.state.markerMode=false;
  const modal=r.doc.createElement('div');modal.className='updates-backdrop';r.doc.body.appendChild(modal);assert(!r.guide.offer());modal.hidden=true;
  const splash=r.doc.createElement('div');splash.id='startup-screen';r.doc.body.appendChild(splash);assert(!r.guide.offer());splash.hidden=true;assert(r.guide.offer());assert.equal(r.notices.length,1);
 }finally{r.close();}
 cases.push('first-use help waits for idle browsing and never replaces clear-undo, marker-capacity or error notices, open dialogs, active editing or the startup screen; a later idle offer remains available');
 r=fixture({ready:false});try{
  assert(!r.guide.offer());r.guide.open();assert(!r.byId('task-guide-go').disabled);r.byId('task-guide-next').click();assert(r.byId('task-guide-go').disabled);assert.equal(r.guide.perform(),false);assert.equal(r.calls.length,0);assert.match(r.byId('task-guide-status').textContent,/准备好/);r.setReady(true);r.guide.render();assert(!r.byId('task-guide-go').disabled);r.byId('task-guide-go').click();assert.deepEqual(r.calls,['marker']);
 }finally{r.close();}
 cases.push('reading and map selection remain available during loading, but marker/export actions wait for real public readiness and become available after render');
 for(const options of [{noAction:true},{throwAction:true},{refuseAction:true}]){r=fixture(options);try{r.guide.open();assert.equal(r.guide.perform(),false);assert.match(r.byId('task-guide-status').textContent,/暂不|暂未/);assert.equal(r.guide.getState().step,0);}finally{r.close();}}
 cases.push('missing, throwing or refused owner action callbacks produce a readable retry fallback and never advance the task or escape as an application startup error');
 r=fixture();try{
  r.guide.offer();const late=r.notices.at(-1).settings.action;r.win.dispatchEvent(new r.win.Event('pagehide'));late();assert.equal(r.opened(),0);assert(!r.guide.getState().open);r.byId('task-guide-open').click();assert(r.guide.getState().open);r.guide.destroy();r.byId('task-guide-open').click();r.byId('task-guide-go').click();late();assert(!r.guide.getState().open);assert.equal(r.calls.length,0);
 }finally{r.close();}
 cases.push('leaving invalidates a stale invitation without stealing focus; destruction removes listeners so neither late notice actions nor retained DOM buttons can reopen or issue actions');
 const source=fs.readFileSync(path.join(web,'task-guide.js'),'utf8'),css=fs.readFileSync(path.join(web,'task-guide.css'),'utf8');assert(!/engine\._|setMarker|exportTo|NativeImage|fetch\(/.test(source));const d=new JSDOM('<style></style>');d.window.document.querySelector('style').textContent=css;assert(d.window.document.styleSheets[0].cssRules.length>=12);assert(!/position\s*:\s*(fixed|absolute)|animation\s*:/.test(css));assert(css.includes('min-height:44px'));assert(css.includes('font:inherit'));assert(css.includes('flex-wrap:wrap'));d.window.close();
 cases.push('guide styling parses as embedded flow content with scalable inherited text, 44px controls and wrapping portrait navigation; module has no private engine, network or native export calls');
 const report={pass:true,cases,scope:'Production optional guide under JSDOM with public engine-state, owner-action, notice and preference-failure doubles; CSS declarations parsed. The guide does not claim task completion. No real Android touch, system font scaling, visual layout or comfort acceptance.'};
 const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-task-guide-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
}
try{run();}catch(error){console.error(error);process.exitCode=1;}
