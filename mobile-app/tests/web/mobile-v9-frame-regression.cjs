const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {runtime}=require('./mobile-annotation-core-regression.cjs');
const cases=[];
async function main(){
 const r=await runtime();
 try{
  const e=r.engine;e.setAnnotationPlacementSizePixels(6);e.setAnnotationContinuous(true);e.chooseAnnotation('equipment-attack-drone');
  for(let n=0;n<30;n++)r.tap(0,.1+(n%10)*.08,.1+Math.floor(n/10)*.2);
  e.setAnnotationMode(false);e.fit();await new Promise(resolve=>setTimeout(resolve,35));
  const nodes=r.nodes(),oldRAF=r.win.requestAnimationFrame,oldCancel=r.win.cancelAnimationFrame;
  let next=0,frames=new Map(),applies=0,notifications=0;
  r.win.requestAnimationFrame=callback=>{const id=++next;frames.set(id,callback);return id;};r.win.cancelAnimationFrame=id=>frames.delete(id);
  const apply=e._apply.bind(e),change=e.onChange;e._apply=function(){applies++;return apply();};e.onChange=value=>{notifications++;change(value);};
  const paint=()=>{const current=[...frames.values()];frames.clear();for(const fn of current)fn(Date.now());};
  const reset=()=>{applies=0;notifications=0;};
  r.fire(r.left,'pointerdown',801,[20,390]);
  reset();for(let n=1;n<=100;n++)r.fire(r.stage,'pointermove',801,[20+n,390]);
  assert.equal(e.getState().x,100);assert.equal(applies,0);assert.equal(notifications,0);assert.equal(frames.size,1);
  paint();assert.equal(applies,1);assert.equal(notifications,1);assert.equal(frames.size,0);
  assert.ok(nodes.every((node,index)=>node===r.nodes()[index]));
  cases.push('100 same-frame drag updates retain the latest model immediately and produce one visual apply and one UI notification without replacing cached icons');
  reset();for(let n=101;n<=120;n++)r.fire(r.stage,'pointermove',801,[20+n,390]);
  r.fire(r.stage,'pointerup',801,[140,390]);assert.equal(e.getState().x,120);assert.equal(applies,1);assert.equal(notifications,1);assert.equal(frames.size,0);
  assert.match(r.left.querySelector('.mobile-map-svg').style.transform,/translate\(120px,0px\)/);
  cases.push('releasing the last pointer synchronously flushes the exact final transform and cancels the obsolete queued frame');
  e.fit();e.setSplit(true);e.setFloors(1,1);await e.flushAnnotations();paint();
  const refs=[...r.nodes(0),...r.nodes(1)];r.fire(r.left,'pointerdown',802,[10,380]);r.fire(r.left,'pointerdown',803,[120,380]);reset();
  for(let n=1;n<=40;n++){r.fire(r.stage,'pointermove',802,[10+n*.1,380-n*.1]);r.fire(r.stage,'pointermove',803,[120+n*.5,380+n*.2]);}
  assert.equal(frames.size,1);assert.equal(applies,0);assert.ok(e.getState().scale>1);paint();assert.equal(applies,1);assert.equal(notifications,1);
  r.fire(r.stage,'pointerup',803,[140,388]);r.fire(r.stage,'pointerup',802,[14,376]);
  assert.equal(r.left.querySelector('.mobile-map-svg').style.transform,r.right.querySelector('.mobile-map-svg').style.transform);
  assert.ok(refs.every((node,index)=>node===[...r.nodes(0),...r.nodes(1)][index]));
  cases.push('80 same-frame pinch moves update both views once, preserve rotation and scale, and keep all shared-floor symbol nodes');
  e.fit();reset();e.zoom(1.3);assert.equal(applies,1);assert.equal(notifications,1);assert.equal(frames.size,0);assert.equal(e.getState().scale,1.3);
  cases.push('direct zoom and fit commands remain synchronous so size sliders and explicit controls do not acquire a one-frame lag');
  r.fire(r.left,'pointerdown',804,[10,390]);r.fire(r.stage,'pointermove',804,[40,390]);assert.equal(frames.size,1);reset();e.destroy();assert.equal(frames.size,0);paint();assert.equal(applies,0);assert.equal(notifications,0);
  r.win.requestAnimationFrame=oldRAF;r.win.cancelAnimationFrame=oldCancel;
  cases.push('destroying the renderer cancels a queued gesture frame and cannot trigger stale DOM updates or UI notifications');
  const result={pass:true,cases,scope:'Shipped SVG engine/gesture handlers in JSDOM with a deterministic animation-frame scheduler and 30 real catalog annotations; measures work coalescing, not phone FPS.'};fs.writeFileSync(path.join(__dirname,'mobile-v9-frame-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
 }finally{await r.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
