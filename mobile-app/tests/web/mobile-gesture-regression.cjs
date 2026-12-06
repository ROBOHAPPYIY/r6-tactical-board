const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=process.argv[2]||path.join(path.dirname(__dirname),'mobile-app');
const api=require(path.join(root,'web/gestures.js'));
const cases=[];
function close(actual,expected){assert.ok(Math.abs(actual-expected)<1e-7,actual+' != '+expected);}
function harness(initial={x:0,y:0,scale:1,angle:0},bounds){
 let current={...initial};const handlers={},events=[],captured=new Set();
 const element={style:{touchAction:'auto'},getBoundingClientRect:()=>({left:0,top:0,width:400,height:200}),setPointerCapture:id=>captured.add(id),releasePointerCapture:id=>captured.delete(id),addEventListener:(type,fn)=>handlers[type]=fn,removeEventListener:(type,fn)=>{if(handlers[type]===fn)delete handlers[type];}};
 const binding=api.bind(element,{getState:()=>current,setState:value=>current={...value},onGesture:type=>events.push(type),getBounds:bounds});
 function fire(type,id,x,y,extra={}){handlers[type]?.({pointerId:id,clientX:x+200,clientY:y+100,button:0,pointerType:'touch',cancelable:true,preventDefault(){},...extra});}
 return {get state(){return current;},fire,binding,handlers,captured,events,element};
}
let h=harness({x:14,y:7,scale:2,angle:90});
h.fire('pointerdown',1,0,0);h.fire('pointermove',1,100,0);close(h.state.x,114);close(h.state.y,7);h.fire('pointerup',1,100,0);
h.fire('pointerdown',2,0,0);h.fire('pointermove',2,0,-50);close(h.state.x,114);close(h.state.y,-43);
cases.push('single-finger dragging follows screen axes even after a 90-degree rotation and works again after release');
let next=api.pinch({x:10,y:5,scale:2,angle:30},[{x:-30,y:30},{x:70,y:30}],[{x:45,y:-20},{x:45,y:180}]);
close(next.scale,4);close(next.angle,120);close(next.x,95);close(next.y,60);
cases.push('two fingers zoom, rotate and translate together while retaining their world-space anchor');
next=api.zoomAround({x:10,y:20,scale:19,angle:350},{x:100,y:70},10,20);
close(next.scale,20);close(next.angle,10);assert.ok(Number.isFinite(next.x)&&Number.isFinite(next.y));
next=api.zoomAround({x:0,y:0,scale:1,angle:0},{x:0,y:0},0.0001);close(next.scale,.4);
cases.push('pinch zoom stays within usable limits and rotations wrap cleanly across north');
h=harness();h.fire('pointerdown',1,-50,0);h.fire('pointerdown',2,50,0);h.fire('pointermove',2,100,0);
close(h.state.x,25);close(h.state.scale,1.5);h.fire('pointerup',2,100,0);h.fire('pointermove',1,-40,0);close(h.state.x,35);
cases.push('lifting one finger after a pinch continues as a drag without jumping');
h.fire('pointercancel',1,-40,0);const before={...h.state};h.fire('pointermove',1,100,100);assert.deepEqual(h.state,before);
h.fire('pointerdown',3,0,0);h.fire('pointermove',3,10,10);close(h.state.x,before.x+10);h.binding.reset();assert.equal(h.captured.size,0);
h.fire('pointermove',3,100,100);close(h.state.x,before.x+10);
cases.push('pointer cancellation and mode resets release capture and never leave dragging locked');
h=harness();for(const id of [1,2]){h.fire('pointerdown',id,10,10);h.fire('pointerup',id,10,10);}assert.equal(h.events.filter(type=>type==='doubletap').length,1);
h=harness();h.fire('pointerdown',1,0,0);h.fire('pointermove',1,100,0);h.fire('pointerup',1,100,0);h.fire('pointerdown',2,100,0);h.fire('pointerup',2,100,0);assert.ok(!h.events.includes('doubletap'));
cases.push('double tap recognition reports a gesture while ordinary drags are never mistaken for a double tap');
let boundsCalls=0;h=harness(undefined,event=>{boundsCalls++;return event.clientX<400?{left:0,top:0,width:400,height:200}:{left:400,top:0,width:400,height:200};});
h.fire('pointerdown',1,-100,0);h.fire('pointerdown',2,400,0);h.fire('pointermove',2,450,0);assert.equal(boundsCalls,1);assert.ok(h.state.scale>1);
h.fire('pointerup',1,-100,0);h.fire('pointerup',2,450,0);h.fire('pointerdown',3,400,0);assert.equal(boundsCalls,2);
cases.push('two fingers may span comparison panes while a new gesture selects the correct pane coordinate frame');
h.binding.destroy();assert.equal(Object.keys(h.handlers).length,0);assert.equal(h.element.style.touchAction,'auto');
cases.push('destroying the view removes touch listeners and restores its previous touch handling');
h=harness();h.fire('pointerdown',1,0,0,{target:{closest:()=>({})}});assert.equal(h.captured.size,0);h.fire('pointermove',1,100,0);close(h.state.x,0);
cases.push('retry buttons and modal controls over the map retain their clicks and never start pointer capture');
const result={pass:true,scope:'Node executes shipped touch handler and pointer sequences; not an Android touch-device test',cases};
fs.writeFileSync(path.join(__dirname,'mobile-gesture-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
