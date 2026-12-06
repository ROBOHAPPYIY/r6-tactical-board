'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');
const {clockFixture}=require('./mobile-startup-brand-regression.cjs');
const cases=[],plain=v=>JSON.parse(JSON.stringify(v));
async function main(){
  let c=clockFixture(),notified=0;c.ui.whenReady(()=>notified++);c.ui.layoutReady();c.advance(2800);await Promise.resolve();assert.equal(notified,0);assert.equal(c.mask.hidden,false);c.advance(240);await Promise.resolve();assert.equal(notified,1);c.ui.finish(true);await Promise.resolve();assert.equal(notified,1);c.close();
  cases.push('startup readiness resolves once only after the actual fade has hidden the mask, without changing the existing minimum or release timing');
  c=clockFixture();notified=0;c.ui.whenReady(()=>notified++);c.ui.destroy();await Promise.resolve();assert.equal(notified,1);assert(c.mask.hidden);c.close();
  cases.push('destroy/error finish cannot strand work waiting for startup readiness');

  const active=new Set(),fakeTimers=new Map(),thumbs=[],idle=[],state={supported:true,ready:true,busy:false,phase:'idle',autoCheck:true,updates:[],maps:[],catalog:{}};
  const revealCallbacks=[];
  let checks=0,serial=8000000;
  const r=await fixture({silentObserver:true,configureHost(win){
    Object.defineProperty(win.navigator,'userAgent',{value:'Mozilla/5.0 (Linux; Android 12; HUAWEIDMG-W00; wv) Chrome/114',configurable:true});
    win.Image=class{set src(value){if(String(value).includes('thumbnails/'))thumbs.push(value);}decode(){return Promise.resolve();}};
    const add=win.document.addEventListener.bind(win.document),remove=win.document.removeEventListener.bind(win.document);
    win.document.addEventListener=function(name,fn,options){if(options&&options.passive===true&&options.capture===true&&name.startsWith('pointer'))active.add(fn);return add(name,fn,options);};
    win.document.removeEventListener=function(name,fn,options){active.delete(fn);return remove(name,fn,options);};
    const set=win.setTimeout.bind(win),clear=win.clearTimeout.bind(win);
    win.setTimeout=function(fn,delay,...args){if(delay===180000){fakeTimers.set(++serial,fn);return serial;}return set(fn,delay,...args);};
    win.clearTimeout=function(id){if(fakeTimers.delete(id))return;return clear(id);};
    win.requestIdleCallback=fn=>{idle.push(fn);return idle.length;};
    const evaluate=win.eval.bind(win);
    win.eval=function(source){if(source.includes('var BOOT_AT =')){
      win.MobileStartup.whenReady=fn=>{revealCallbacks.push(fn);};
      win.MobileResourceUpdates={getState:()=>state,subscribe:fn=>{fn(state);return()=>{};},initialize:async()=>state,check:async()=>{checks++;return state;}};
    }return evaluate(source);};
  }});
  try{
    assert.equal(thumbs.length,0);assert.equal(checks,0);assert.equal(idle.length,0);assert.equal(revealCallbacks.length,2);
    assert.equal(r.byId('gesture-hint').hidden,true);
    revealCallbacks.splice(0).forEach(notify=>notify());
    assert.equal(r.byId('gesture-hint').hidden,false);assert.equal(checks,0);assert.equal(idle.length,1);idle.shift()();await new Promise(resolve=>setImmediate(resolve));assert.equal(checks,1);
    cases.push('Android startup creates no thumbnail prewarm Images, and automatic update checking waits for reveal plus an idle callback rather than competing with startup');

    assert.equal(active.size,0);assert.equal(r.byId('diagnostics-advanced').open,false);assert.equal(r.byId('pen-test-open-link'),null);
    const report0=r.win.mobileApp.penTestReport();assert.match(report0,/默认关闭/);assert.match(report0,/统计: \{\}/);
    const pointer=new r.win.Event('pointerdown',{bubbles:true,cancelable:true});Object.assign(pointer,{pointerType:'pen',pressure:.7,width:1,height:1});r.doc.dispatchEvent(pointer);
    assert.match(r.win.mobileApp.penTestReport(),/统计: \{\}/);assert.equal(active.size,0);
    cases.push('diagnostics are closed by default behind one disclosure entry, with no passive pointer recorder installed or normal-input collection');

    r.click('global-settings-open');r.byId('diagnostics-advanced').open=true;r.byId('pen-test-open').focus();r.click('pen-test-open');assert.equal(active.size,0);assert.equal(r.byId('pen-test-record').textContent,'开始记录');
    const before=plain(r.engine.getState());r.click('pen-test-record');assert.equal(active.size,4);assert.equal(r.byId('pen-test-record').getAttribute('aria-pressed'),'true');assert.equal(fakeTimers.size,1);
    r.doc.dispatchEvent(pointer);assert.match(r.win.mobileApp.penTestReport(),/"pen":1/);assert.deepEqual(plain(r.engine.getState()),before);
    r.click('pen-test-record');assert.equal(active.size,0);assert.equal(fakeTimers.size,0);const stopped=r.win.mobileApp.penTestReport();r.doc.dispatchEvent(pointer);assert.equal(r.win.mobileApp.penTestReport().split('统计: ')[1].split('\n')[0],stopped.split('统计: ')[1].split('\n')[0]);
    cases.push('opening the diagnostic page is inert; explicit Start installs four passive listeners, collects only diagnostics, and Stop removes listeners and sampling');

    r.click('pen-test-record');const timeout=[...fakeTimers.values()][0];timeout();assert.equal(active.size,0);assert.equal(fakeTimers.size,0);assert.equal(r.byId('pen-test-record').getAttribute('aria-pressed'),'false');
    r.click('pen-test-record');r.win.mobileApp.onAppLeave();assert.equal(active.size,0);assert.equal(fakeTimers.size,0);assert.match(r.win.mobileApp.penTestReport(),/leave=1/);
    cases.push('a deterministic three-minute timeout and app leave both stop recording, clear the timer and remove listeners without altering normal editing');

    r.click('pen-test-clear');assert.match(r.win.mobileApp.penTestReport(),/统计: \{\}/);assert.doesNotMatch(r.win.mobileApp.penTestReport(),/主线程采样间隔/);assert.equal(active.size,0);r.click('pen-test-close');assert.equal(r.byId('global-settings-dialog').hidden,false);assert.equal(r.doc.activeElement.id,'pen-test-open');
    assert.deepEqual(r.errors,[]);cases.push('Clear resets stored diagnostic samples while staying disabled; Back/close restores the settings parent and disclosure opener focus');
  }finally{await r.close();}
  const result={pass:true,cases,scope:'Current startup/app/HTML in deterministic startup clocks and full-page JSDOM with Android UA, Image/idle/update/record-timer doubles. Proves scheduling, opt-in listeners, counters and data invariants. No Huawei raster/FPS, gallery or real network measurement.'};
  const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-startup-diagnostics-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
