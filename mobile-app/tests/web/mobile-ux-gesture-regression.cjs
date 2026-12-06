'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const source = fs.readFileSync(path.join(web, 'gestures.js'), 'utf8');
const cases = [], wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function touchFixture(options = {}) {
  let time = 1000, timerId = 0, state = { x:0, y:0, scale:1, angle:0 };
  const timers = new Map(), listeners = {}, log = [], captures = new Set();
  const host = { Date:{now:()=>time}, Map, Math, Number, Object, Array,
    setTimeout(fn, ms) { timers.set(++timerId,{fn,at:time+ms}); return timerId; },
    clearTimeout(id) { timers.delete(id); }
  };
  host.globalThis = host; vm.runInNewContext(source,host);
  const node = { style:{}, closest:()=>false,
    addEventListener(name, fn) { listeners[name]=fn; }, removeEventListener(name) { delete listeners[name]; },
    setPointerCapture(id) { captures.add(id); }, releasePointerCapture(id) { captures.delete(id); },
    getBoundingClientRect:()=>({left:0,top:0,width:400,height:200})
  };
  const binding = host.MobileGestures.bind(node, {
    getState:()=>state, setState:value=>state=value,
    shouldLongPress:()=>!!options.icon,
    onLongPress() { log.push('hold'); return true; },
    shouldDoubleTap:()=>!options.editing,
    onTap() { log.push('tap'); }, onDoubleTap() { log.push('double'); }
  });
  function fire(name,id=1,x=200,y=100) { listeners[name]?.({pointerId:id,pointerType:'touch',button:0,clientX:x,clientY:y,target:node,cancelable:true,preventDefault(){}}); }
  function advance(ms) {
    const end=time+ms;
    while(true) {
      const entry=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
      if(!entry || entry[1].at>end)break;
      time=entry[1].at;timers.delete(entry[0]);entry[1].fn();
    }
    time=end;
  }
  return {fire,advance,binding,log,captures,get state(){return state;}};
}

async function run() {
  for(const icon of [false,true]) for(const duration of [100,279,280,400,549]) {
    const h=touchFixture({icon});h.fire('pointerdown');h.advance(duration);h.fire('pointerup');
    assert.deepEqual(h.log,['tap'],`stationary ${duration}ms with icon=${icon}`);h.binding.destroy();
  }
  const blank=touchFixture();blank.fire('pointerdown');blank.advance(1200);blank.fire('pointerup');assert.deepEqual(blank.log,['tap']);blank.binding.destroy();
  cases.push('stationary quick and 280/400/549ms slow releases produce exactly one tap; a blank hold with no long-press target also remains actionable');

  let h=touchFixture();h.fire('pointerdown');h.advance(100);h.fire('pointerup');h.advance(20);h.fire('pointerdown');h.advance(280);h.fire('pointerup');assert.deepEqual(h.log,['tap','tap']);h.binding.destroy();
  h=touchFixture();h.fire('pointerdown');h.advance(400);h.fire('pointerup');h.advance(20);h.fire('pointerdown');h.advance(100);h.fire('pointerup');assert.deepEqual(h.log,['tap','tap']);h.binding.destroy();
  h=touchFixture();for(const id of [1,2]){h.fire('pointerdown',id);h.advance(50);h.fire('pointerup',id);h.advance(50);}assert.deepEqual(h.log,['tap','double']);h.binding.destroy();
  cases.push('only quick taps seed and complete double-tap zoom; a slow tap before or after a quick tap remains a single action');

  h=touchFixture({icon:true});h.fire('pointerdown');h.advance(400);h.fire('pointermove',1,230,100);h.advance(400);h.fire('pointerup',1,230,100);assert.deepEqual(h.log,[]);assert.equal(h.state.x,30);h.binding.destroy();
  h=touchFixture();h.fire('pointerdown');h.fire('pointermove',1,230,100);h.fire('pointermove',1,200,100);h.advance(400);h.fire('pointerup');assert.deepEqual(h.log,[]);h.binding.destroy();
  cases.push('dragging beyond the movement threshold, including returning to the origin, never becomes a slow release tap or icon hold');

  h=touchFixture({icon:true});h.fire('pointerdown');h.advance(200);h.fire('pointerdown',2,260,100);h.advance(600);h.fire('pointermove',2,300,100);h.fire('pointerup',2,300,100);h.fire('pointerup');assert.deepEqual(h.log,[]);assert.ok(h.state.scale>1);assert.equal(h.captures.size,0);h.binding.destroy();
  cases.push('a second finger cancels the pending tap and icon hold while preserving pinch navigation and releasing both captures');

  for(const cancellation of ['pointercancel','lostpointercapture','reset']) {
    h=touchFixture({icon:true});h.fire('pointerdown');h.advance(400);if(cancellation==='reset')h.binding.reset();else h.fire(cancellation);h.advance(600);h.fire('pointerup');assert.deepEqual(h.log,[]);assert.equal(h.captures.size,0);h.binding.destroy();
  }
  h=touchFixture({icon:true});h.fire('pointerdown');h.advance(550);h.fire('pointerup');assert.deepEqual(h.log,['hold']);h.binding.destroy();
  cases.push('cancel/lost capture/reset suppress the release and delayed hold; a completed 550ms icon hold suppresses the release tap');

  const r=await fixture(),e=r.engine;
  let pointer=50000;
  async function press(side,x,y,duration=600,delta) {
    const id=++pointer,p=r.screen(side,x,y);r.fire(r.byId(side?'map-right':'map-left'),'pointerdown',id,p);await wait(duration);
    const q=delta?[p[0]+delta[0],p[1]+delta[1]]:p;if(delta)r.fire(r.byId('map-stage'),'pointermove',id,q);r.fire(r.byId('map-stage'),'pointerup',id,q);
  }
  try {
    e.setMarkerMode(true);await press(0,.25,.25,400);assert.equal(e.getState().markers.length,1);assert.equal(e.getState().scale,1);
    e.chooseAnnotation('equipment-attack-drone');await press(0,.5,.5,400);let selected=e.getState().annotations.selectedRecord;assert.ok(selected);const id=selected.id;
    assert.equal((await e.getAnnotationFloorSnapshot(e.getState().leftFloor)).records.length,1);
    cases.push('production page/engine accepts 400ms red-dot and icon placement once each without accidental map zoom');

    e.setAnnotationMode(false);await press(0,.5,.5,600,[18,8]);assert.equal(e.getState().annotations.mode,'edit');assert.equal(e.getState().annotations.selectedRecord.id,id);assert.equal(r.byId('annotation-property-form').hidden,true);
    selected=(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)).records.find(record=>record.id===id);assert.notEqual(selected.x,.5);
    cases.push('browse-mode icon hold still selects and continues into same-pointer fine dragging while properties stay closed');

    const position=JSON.stringify({x:selected.x,y:selected.y});e.setDrawingMode('pen');const beforePen=(await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length;
    await press(0,selected.x,selected.y,600,[10,4]);assert.equal(e.getState().drawing.mode,'pen');assert.equal(e.getState().annotations.mode,'off');assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length,beforePen+1);
    let record=(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)).records.find(value=>value.id===id);assert.equal(JSON.stringify({x:record.x,y:record.y}),position);
    cases.push('holding and moving over an icon while drawing keeps the pen active, saves its stroke, and does not select or move the icon');

    e.setDrawingMode('eraser');const beforeErase=JSON.stringify((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes);
    await press(0,selected.x,selected.y,600);assert.equal(e.getState().drawing.mode,'eraser');assert.equal(e.getState().annotations.mode,'off');const afterErase=JSON.stringify((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes);assert.ok(JSON.parse(afterErase).length<JSON.parse(beforeErase).length);
    record=(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)).records.find(value=>value.id===id);assert.equal(JSON.stringify({x:record.x,y:record.y}),position);e.undoDrawing();assert.equal(JSON.stringify((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes),beforeErase);e.redoDrawing();assert.equal(JSON.stringify((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes),afterErase);
    cases.push('holding over an icon keeps the eraser active and its normal whole-stroke erase remains undoable/redoable without moving the icon');

    e.setDrawingMode('pen');const inkBefore=JSON.stringify((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes),scale=e.getState().scale,p=r.screen(0,selected.x,selected.y),q=[p[0]+70,p[1]],a=++pointer,b=++pointer;
    r.fire(r.byId('map-left'),'pointerdown',a,p);await wait(600);r.fire(r.byId('map-left'),'pointerdown',b,q);r.fire(r.byId('map-stage'),'pointermove',b,[q[0]+40,q[1]]);r.fire(r.byId('map-stage'),'pointerup',b,[q[0]+40,q[1]]);r.fire(r.byId('map-stage'),'pointerup',a,p);
    assert.equal(e.getState().drawing.mode,'pen');assert.ok(e.getState().scale>scale);assert.equal(JSON.stringify((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes),inkBefore);assert.deepEqual(r.errors,[]);
    cases.push('adding a second finger after a pen pause over an icon cancels only the unfinished stroke and immediately navigates the map');
  } finally {await r.close();}
  const report={pass:true,scope:'Deterministic VM pointer timing plus production page/engine/controllers in JSDOM; geometry, storage and pointers are doubles. No phone touch or visual acceptance.',cases};
  const output = fs.existsSync(path.join(__dirname,'../mobile-app/web')) ? __dirname : path.resolve(__dirname,'../../../work');
  fs.writeFileSync(path.join(output,'mobile-ux-gesture-regression.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
}
run().catch(error=>{console.error(error);process.exitCode=1;});
