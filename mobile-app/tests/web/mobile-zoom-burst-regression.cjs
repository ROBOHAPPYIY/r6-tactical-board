/* Programmatic zoom raster ownership: deterministic timers + real engine and
 * gesture routing, never an Android GPU/FPS benchmark. */
'use strict';
const assert=require('node:assert/strict');
const harness=require('./mobile-huawei-harness.cjs');
const cases=[],plain=v=>JSON.parse(JSON.stringify(v));
const near=(a,b,n)=>assert.ok(Math.abs(a-b)<1e-7,n+': '+a+' != '+b);
function clockFor(env){
  let now=1000,serial=1000000;const timers=new Map(),originalSet=env.win.setTimeout.bind(env.win),originalClear=env.win.clearTimeout.bind(env.win),originalNow=env.win.Date.now;
  env.win.Date.now=()=>now;
  env.win.setTimeout=(fn,ms,...args)=>{if(ms!==160)return originalSet(fn,ms,...args);const id=++serial;timers.set(id,{fn:()=>fn(...args),due:now+ms});return id;};
  env.win.clearTimeout=id=>{if(timers.has(id))timers.delete(id);else originalClear(id);};
  return{timers,advance(ms){const target=now+ms;while(true){const next=[...timers].sort((a,b)=>a[1].due-b[1].due)[0];if(!next||next[1].due>target)break;now=next[1].due;timers.delete(next[0]);next[1].fn();}now=target;},restore(){env.win.setTimeout=originalSet;env.win.clearTimeout=originalClear;env.win.Date.now=originalNow;}};
}
const svgs=env=>[...env.stage.querySelectorAll('.mobile-map-svg')];
function hints(env,on){assert.deepEqual(svgs(env).map(s=>s.style.willChange),svgs(env).map(()=>on?'transform':''));}
function center(env,side=0){const r=env.rect(side);return env.engine.mapPointAt(r.left+r.width/2,r.top+r.height/2,side);}
function point(env,x,y,side=0){const p=env.engine.projectMapPoint({x,y},side);return[p.x,p.y];}
function tap(env,p){const id=env.nextPointer();env.fire(env.left,'pointerdown',id,p);env.fire(env.stage,'pointerup',id,p);}
function wheel(env,delta,p){const event=new env.win.Event('wheel',{bubbles:true,cancelable:true});Object.assign(event,{deltaY:delta,clientX:p[0],clientY:p[1]});env.left.dispatchEvent(event);}
function traceHint(svg){const writes=[],set=svg.style.setProperty.bind(svg.style),remove=svg.style.removeProperty.bind(svg.style);svg.style.setProperty=function(n,v,p){if(n==='will-change')writes.push(v);return set(n,v,p);};svg.style.removeProperty=function(n){if(n==='will-change')writes.push('removed');return remove(n);};return{writes,restore(){svg.style.setProperty=set;svg.style.removeProperty=remove;}};}
async function main(){
  const env=harness.runtime(),e=env.engine;await env.load();const clock=clockFor(env);
  try{
    const trace=traceHint(svgs(env)[0]),before=svgs(env)[0].style.transform;
    e.zoom(1.1);hints(env,true);assert.notEqual(svgs(env)[0].style.transform,before,'zoom DOM transform remains synchronous');
    const stale=[...clock.timers.values()][0].fn;clock.advance(100);e.zoom(1.1);hints(env,true);assert.equal(clock.timers.size,1);assert.deepEqual(trace.writes,['transform']);
    stale();hints(env,true);clock.advance(159);hints(env,true);clock.advance(1);hints(env,false);assert.deepEqual(trace.writes,['transform','removed']);assert.equal(clock.timers.size,0);trace.restore();
    cases.push('rapid toolbar zooms keep one base-SVG hint/one trailing timer, preserve synchronous DOM transforms and ignore a stale expiration callback');

    e.setSplit(true);e.fit();e.setAngle(31);e.panBy(43,-29);env.flush(4);const anchors=[center(env,0),center(env,1)];
    for(let n=0;n<200;n++){e.zoom(1.3);assert.ok(e.getState().scale>=.4&&e.getState().scale<=20);}
    assert.equal(e.getState().scale,20);clock.advance(159);for(let n=0;n<100;n++)e.zoom(1.3);clock.advance(1);hints(env,false);assert.equal(clock.timers.size,0,'clamped no-op must not extend the burst');
    for(let n=0;n<200;n++)e.zoom(1/1.3);assert.equal(e.getState().scale,.4);clock.advance(160);hints(env,false);
    for(const side of [0,1]){const p=center(env,side);near(p.x,anchors[side].x,'pane center x');near(p.y,anchors[side].y,'pane center y');}
    assert.equal(svgs(env)[0].style.transform,svgs(env)[1].style.transform);assert.ok([e.getState().x,e.getState().y,e.getState().angle].every(Number.isFinite));
    cases.push('500 toolbar calls clamp exactly to 0.4–20, never prolong a no-op limit, preserve both rotated/panned pane-center map anchors and keep split transforms synchronized');

    e.fit();env.flush(4);const rect=env.rect(0),p=[rect.left+340,rect.top+180],start=e.mapPointAt(p[0],p[1],0);
    wheel(env,0,p);hints(env,false);for(let n=0;n<25;n++)wheel(env,-8,p);hints(env,true);assert.equal(env.frames.size,1,'existing wheel camera work remains RAF-coalesced');
    const finish=e.mapPointAt(p[0],p[1],0);near(finish.x,start.x,'wheel anchor x');near(finish.y,start.y,'wheel anchor y');env.flush(3);clock.advance(159);wheel(env,0,p);clock.advance(1);hints(env,false);assert.equal(clock.timers.size,0);
    cases.push('wheel events use the shared short burst and existing single RAF, retain pointer zoom anchors and do not rearm on zero movement');

    e.setSplit(false);e.fit();env.flush(4);const doublePoint=point(env,.45,.45),traceDouble=traceHint(svgs(env)[0]);tap(env,doublePoint);clock.advance(30);tap(env,doublePoint);assert.equal(e.getState().scale,2);hints(env,true);
    clock.advance(80);e.zoom(1.1);assert.deepEqual(traceDouble.writes,['transform']);clock.advance(160);hints(env,false);assert.deepEqual(traceDouble.writes,['transform','removed']);traceDouble.restore();
    cases.push('browse double-tap owns the same burst after pointer-end, and a subsequent toolbar zoom reuses it without an intermediate re-raster hint release');

    e.fit();e.zoom(1.1);hints(env,true);const drag=env.nextPointer(),a=point(env,.4,.5);env.fire(env.left,'pointerdown',drag,a);hints(env,false);assert.equal(clock.timers.size,0,'real pointer start ends old programmatic burst');
    env.fire(env.stage,'pointermove',drag,[a[0]+35,a[1]+20]);hints(env,true);
    const secondFinger=env.nextPointer(),secondPoint=[a[0]+125,a[1]+20];env.fire(env.left,'pointerdown',secondFinger,secondPoint);hints(env,true,'second finger continues the same pointer-owned hint');
    env.fire(env.stage,'pointerup',secondFinger,secondPoint);env.fire(env.stage,'pointerup',drag,[a[0]+35,a[1]+20]);hints(env,false);assert.equal(clock.timers.size,0);
    cases.push('a real finger gesture terminates the old programmatic timer, acquires its own movement hint, keeps it when a second finger joins and releases on pointer-end');

    const actions=[['floor',()=>e.setFloors(2,3)],['split',()=>e.setSplit(!e.getState().split)],['input mode',()=>e.setPenMode(e.getPenMode()==='on'?'off':'on')],['tool',()=>e.setDrawingMode('pen')],['session',()=>e.endDrawingSession()],['blur',()=>env.win.dispatchEvent(new env.win.Event('blur'))],['pagehide',()=>env.win.dispatchEvent(new env.win.Event('pagehide'))],['visibility',()=>{Object.defineProperty(env.doc,'hidden',{configurable:true,value:true});env.doc.dispatchEvent(new env.win.Event('visibilitychange'));Object.defineProperty(env.doc,'hidden',{configurable:true,value:false});}],['layout',()=>e.endLayoutChange(e.beginLayoutChange())]];
    for(const[name,action]of actions){e.fit();e.zoom(1.1);const old=svgs(env),late=[...clock.timers.values()][0].fn;hints(env,true);await action();assert.ok(old.every(s=>s.style.willChange===''),name);hints(env,false);assert.equal(clock.timers.size,0,name);late();hints(env,false);}
    e.fit();e.zoom(1.1);const old=svgs(env);await env.load('harmonynext');assert.ok(old.every(s=>s.style.willChange===''));hints(env,false);assert.equal(clock.timers.size,0);
    cases.push('floor/split/input/tool/session/layout/map transitions and all leave paths cancel programmatic bursts, including detached SVGs and late callbacks');

    e.setPenMode('off');e.setDrawingMode('pen');const id=env.nextPointer(),aInk=point(env,.2,.4),bInk=point(env,.7,.4);env.fire(env.left,'pointerdown',id,aInk,{pointerType:'pen',pressure:.2});env.fire(env.stage,'pointermove',id,bInk,{pointerType:'pen',pressure:.8});env.fire(env.stage,'pointerup',id,bInk,{pointerType:'pen',buttons:0});e.setDrawingMode('off');
    e.chooseAnnotation('equipment-attack-drone');tap(env,point(env,.4,.5));e.setAnnotationMode(false);const dot=point(env,.6,.6);e.toggleMarkerAt(dot[0],dot[1],env.left);
    env.win.eval(harness.source('map-export.js'));const floor=e.getState().leftFloor,ink=plain(await e.getDrawingFloorSnapshot(floor)),icons=plain(await e.getAnnotationFloorSnapshot(floor)),markers=plain(e.getState().markers),beforeExport=await env.win.MobileMapExport.composeFloor(e,floor,{longEdge:4096});
    e.zoom(1.3);hints(env,true);const duringExport=await env.win.MobileMapExport.composeFloor(e,floor,{longEdge:4096});assert.equal(duringExport.svg,beforeExport.svg);assert.doesNotMatch(duringExport.svg,/will-change/);clock.advance(160);hints(env,false);
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(floor)),ink);assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(floor)),icons);assert.deepEqual(plain(e.getState().markers),markers);assert.equal((await env.win.MobileMapExport.composeFloor(e,floor,{longEdge:4096})).svg,beforeExport.svg);
    cases.push('active and expired programmatic zoom bursts preserve formal pressure ink/icons/dots and byte-identical complete-floor export without leaking compositor styles');

    e.fit();e.zoom(1.1);const nodes=svgs(env),late=[...clock.timers.values()][0].fn;e.destroy();assert.equal(clock.timers.size,0);assert.equal(env.frames.size,0);assert.ok(nodes.every(s=>s.style.willChange===''));late();assert.ok(nodes.every(s=>s.style.willChange===''));env.win.close();assert.doesNotThrow(()=>e.destroy());
    cases.push('destroy clears timer/RAF/hints before detaching content; stale expiration and repeated teardown after window closure remain inert');
  }finally{await env.close();clock.restore();}
  harness.report('mobile-zoom-burst-regression.json',{cases,scope:'Production engine/gestures/ink/icons/export under JSDOM, deterministic 160ms timers/RAF and synthetic events. Verifies ownership, API/coordinate/data/export compatibility; no GPU raster, actual final pixels, startup latency or Huawei FPS measurement.'});
}
main().catch(error=>{console.error(error);process.exitCode=1;});
