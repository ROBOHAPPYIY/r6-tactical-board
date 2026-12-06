'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict'),{fixture}=require('./mobile-v18-layout-integration-regression.cjs');
const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web');
const cases=[],plain=value=>JSON.parse(JSON.stringify(value));
async function run(){
 const r=await fixture({storage:{'r6calls.mobile.taskGuide.v1':'shown'}}),e=r.engine,n=r.byId;
 try{
  assert.equal(n('marker-count').querySelectorAll('.annotation-count-chip').length,2);assert.equal(n('annotation-icon-count').textContent,'0');assert.equal(n('annotation-red-count').textContent,'0');assert(n('marker-count').querySelector('svg'));assert(n('marker-count').querySelector('.tally-dot'));assert.equal(n('marker-count').getAttribute('aria-hidden'),'true');assert.match(n('marker-button').getAttribute('aria-label'),/图标 0 个.*共享红点 0 个/);
  cases.push('the actual entry has two distinct pictograms and numbers while its accessible name describes their floor and whole-map scope without reading an ambiguous sum');
  e.fit();e.setMarkerMode(true);assert.equal(n('marker-summary').textContent,'0/200');r.stroke(0,[[.5,.5]]);assert.equal(n('annotation-red-count').textContent,'1');assert.equal(n('marker-summary').textContent,'1/200');assert.equal(n('annotation-icon-count').textContent,'0');r.click('marker-undo');assert.equal(n('marker-summary').textContent,'0/200');assert.equal(n('annotation-red-count').textContent,'0');
  cases.push('red-point mode exposes the total 200-slot capacity even at zero and one; adding and undoing a real marker update only the red-point count');
  const dock=r.doc.createElement('style');
  dock.textContent=fs.readFileSync(path.join(web,'annotation-dock.css'),'utf8');r.doc.head.appendChild(dock);
  const countDock=win=>win.getComputedStyle(n('marker-count')).display;
  assert.equal(n('marker-count').dataset.total,'0');assert.equal(countDock(r.win),'none');
  assert.equal(r.win.getComputedStyle(n('marker-button').querySelector('.marker-icon')).display,'block');
  r.stroke(0,[[.5,.5]]);
  assert.equal(n('marker-count').dataset.total,'1');assert.notEqual(countDock(r.win),'none');
  r.click('marker-undo');assert.equal(countDock(r.win),'none');
  cases.push('Zero hides the visible badge while a neutral icon keeps the marker entry identifiable, and adding or undoing the first red point updates the badge.');

  e.setMarkerMode(false);r.click('compare-button');e.setFloors(1,2);await e.flushAnnotations();e.chooseAnnotation('equipment-attack-drone');e.fit();r.stroke(0,[[.5,.5]]);assert.equal(n('annotation-icon-count').textContent,'1');e.setAnnotationMode(false);e.setAnnotationPane(1);await e.flushAnnotations();assert.equal(n('annotation-icon-count').textContent,'0');assert.match(n('marker-button').getAttribute('aria-label'),/右窗.*图标 0 个/);e.setAnnotationPane(0);await e.flushAnnotations();assert.equal(n('annotation-icon-count').textContent,'1');const records=plain(await e.getAnnotationFloorSnapshot(1));
  await r.orient(true);assert.equal(n('annotation-icon-count').textContent,'1');assert.match(n('marker-button').getAttribute('aria-label'),/上窗.*图标 1 个/);assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(1)),records);await r.orient(false);
  cases.push('the icon chip follows the active annotation pane floor through dual-view and orientation changes without rewriting the other floor or per-instance annotation data');
  const state=e.getState(),box=state.coordinateSpace,markers=Array.from({length:200},(_,i)=>({id:'polish-limit-'+i,x:box[0],y:box[1]}));e.restoreState({...state,markers});e.setMarkerMode(true);assert.equal(n('annotation-red-count').textContent,'200');assert.match(n('marker-summary').textContent,/200\/200.*剩余0/);const p=r.screen(0,.5,.5);assert.equal(e.toggleMarkerAt(p[0],p[1],n('map-left')),null);assert.equal(n('annotation-red-count').textContent,'200');assert.match(n('app-notice-text').textContent,/200.*删除.*备份/);assert.equal(n('marker-count').querySelectorAll('.annotation-count-chip').length,2);assert.equal(n('annotation-icon-count').textContent,'1');
  cases.push('a valid placement at capacity retains both independent chips and all records, with the existing actionable limit message rather than a silent refusal');
  const style=r.doc.createElement('style');style.textContent=fs.readFileSync(path.join(web,'product-clarity.css'),'utf8');r.doc.head.appendChild(style);const css=[...style.sheet.cssRules],counter=css.find(rule=>rule.selectorText==='#marker-button .marker-count'),portrait=css.find(rule=>rule.selectorText==='.portrait-ui #portrait-nav #marker-button .marker-count');assert.equal(counter.style.getPropertyValue('width'),'76px');assert.equal(portrait.style.getPropertyValue('width'),'56px');assert.equal(portrait.style.getPropertyValue('position'),'static');assert.equal(portrait.style.getPropertyValue('order'),'-1');assert.equal(n('global-settings-title').parentElement.querySelector('p'),null);assert.equal(n('help-title').parentElement.querySelector('p'),null);assert.match(n('export-dialog').textContent,/完整图片.*红点.*图标.*笔迹/);assert(!n('export-dialog').textContent.includes('完整地图坐标绘制'));assert.equal(r.errors.length,0,r.errors.join(';'));
  cases.push('CSS fixes the chip budget in both layouts and keeps portrait counts in normal flow; redundant subtitles and engineering copy are removed while complete-floor export meaning stays explicit');
  const report={pass:true,cases,scope:'Actual app, engine and Bank SVG with simulated DOM, IndexedDB, geometry and input; CSS declarations checked, not physical pixel fit, color perception or phone touch. No new persistent records schema, browser/emulator, live website or native gallery claim.'};
  const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-polish-clarity-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
 }finally{await r.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
