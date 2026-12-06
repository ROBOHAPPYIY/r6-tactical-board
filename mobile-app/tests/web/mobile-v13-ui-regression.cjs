const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {runtime}=require('./mobile-annotation-core-regression.cjs');
const cases=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function main(){
 const r=await runtime();
 try{
  const {engine:e,doc,win}=r,style=doc.createElement('style');style.textContent=fs.readFileSync(path.join(__dirname,'../mobile-app/web/mobile.css'),'utf8');doc.head.appendChild(style);
  const selected=()=>doc.querySelectorAll('.map-annotation[data-editing="true"]'),state=()=>e.getState().annotations;
  e.chooseAnnotation('equipment-attack-drone',{owner:'op-brava'});r.tap(0,.25,.35);const first=state().selectedRecord.id;
  e.chooseAnnotation('equipment-attack-drone',{owner:'op-ash'});r.tap(0,.75,.65);const second=state().selectedRecord.id;
  assert.equal(selected().length,1);assert.equal(selected()[0].getAttribute('data-annotation-id'),second);
  assert.equal(win.getComputedStyle(selected()[0]).filter,'brightness(1.12)');
  cases.push('only the current selected instance receives the editing marker and mild brightness rule; choosing another instance clears the previous marker');
  e.updateAnnotation({condition:'destroyed'});const group=selected()[0],body=group.querySelector('rect'),width=body.getAttribute('width'),x=body.getAttribute('x');
  assert.equal(group.getAttribute('opacity'),'.48');assert.equal(group.style.transform,'');
  e._annotations.selectAt(0,{x:.25,y:.35});e._annotations.selectAt(0,{x:.75,y:.65});assert.equal(selected()[0],group);assert.equal(body.getAttribute('width'),width);assert.equal(body.getAttribute('x'),x);assert.equal(group.getAttribute('opacity'),'.48');
  cases.push('highlight reuses the existing SVG node without changing icon geometry, destroyed opacity, position or committed condition');
  e.setSplit(true);e.setFloors(1,1);await e.flushAnnotations();e._annotations.selectAt(1,{x:.25,y:.35});
  assert.equal(selected().length,1);assert.ok(r.right.contains(selected()[0]));assert.equal(selected()[0].getAttribute('data-annotation-id'),first);
  e.setAnnotationMode(false);assert.equal(selected().length,0);
  cases.push('same-floor comparison highlights the active pane only and leaving edit mode removes the feedback from both panes');
  const at=r.screen(0,.25,.35);r.fire(r.left,'pointerdown',801,at);await wait(590);
  assert.equal(state().mode,'edit');assert.equal(selected().length,1);assert.equal(selected()[0].getAttribute('data-annotation-id'),first);
  r.fire(r.stage,'pointerup',801,at);assert.equal(selected().length,1);e.deleteAnnotation();assert.equal(selected().length,0);e.undoAnnotation();
  cases.push('a real hold enters edit mode with highlight, retains feedback on release and removes it when the selected instance is deleted');
  const snapshot=await e.getAnnotationFloorSnapshot(1),exported=win.MobileMapAnnotations.renderExport(snapshot,doc,snapshot.coordinateSpace);
  assert.equal(exported.querySelectorAll('[data-editing]').length,0);assert.ok(snapshot.records.every(v=>!('data-editing' in v)&&!('filter' in v)&&!('animation' in v)));
  cases.push('exported SVG and saved records contain no editing marker, animation or brightness effect');
  const rules=Array.from(style.sheet.cssRules),motion=rules.filter(rule=>rule.name&&/^r6-/.test(rule.name));assert.ok(motion.length>=6);
  for(const rule of motion)for(const frame of rule.cssRules){const properties=Array.from({length:frame.style.length},(_,i)=>frame.style[i]);assert.ok(properties.every(p=>['opacity','transform','filter'].includes(p)),rule.name);}
  const reduce=rules.find(rule=>rule.conditionText==='(prefers-reduced-motion:reduce)'&&rule.cssText.includes('data-editing'));
  assert.ok(reduce);assert.match(reduce.cssText,/animation:\s*none\s*!important/);assert.ok(!style.textContent.includes('r6-edit-focus 260ms ease-out infinite'));
  const backdropRule=rules.find(rule=>rule.selectorText&&rule.selectorText.split(',').some(selector=>selector.trim()==='.updates-backdrop:not([hidden])'));
  assert.ok(backdropRule);assert.match(backdropRule.style.animation,/r6-veil-in/);
  cases.push('popup and icon motion use short opacity/transform/brightness keyframes with a reduced-motion override and no continuous flashing or layout animation');
  const result={pass:true,cases,scope:'Shipped SVG engine and pointer hold in Node/JSDOM with stylesheet parsing/computed values. Verifies state, export isolation and motion policy; does not measure actual browser animation or Android FPS.'};
  fs.writeFileSync(path.join(__dirname,'mobile-v13-ui-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
 }finally{await r.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
