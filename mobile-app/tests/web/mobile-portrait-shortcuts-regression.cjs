/* Shipped controls with the real engine; geometry and native orientation are doubles. */
'use strict';
const fs=require('fs'),path=require('path'),assert=require('assert/strict');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');
const web=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?path.join(__dirname,'../mobile-app/web'):path.resolve(__dirname,'../../web');
const cases=[],plain=value=>JSON.parse(JSON.stringify(value)),near=(a,b)=>assert(Math.abs(a-b)<1e-6,`${a} != ${b}`);
async function run(){
 const r=await fixture(),e=r.engine,n=r.byId;
 const nodes=Object.fromEntries(['compare-button','marker-button','drawing-button','recenter-map','rotation-button','layers-button','hide-controls','fit-map','plan-open'].map(id=>[id,n(id)]));
 const navIds=()=>[...n('portrait-nav').children].map(node=>node.id),moreIds=()=>[...n('portrait-more-actions').children].map(node=>node.id);
 const expectedMore=['fit-map','rotation-button','hide-controls','plan-open'];
 try{
  await r.orient(true);
  assert.deepEqual(navIds(),['portrait-browse','marker-button','drawing-button','compare-button','layers-button']);
  assert.deepEqual(moreIds(),expectedMore);
  assert.deepEqual([...n('view-actions').children].map(node=>node.id),['zoom-controls','recenter-map']);
  for(const [id,node]of Object.entries(nodes)){assert.equal(n(id),node);assert.equal(r.doc.querySelectorAll('#'+id).length,1);}
  cases.push('portrait uses the original five navigation controls, recenter in More beside zoom and the original More actions plus the plan entry; pen mode stays inside its opt-in drawing toolbar without duplicate nodes or listeners');

  let layerClicks=0;nodes['layers-button'].addEventListener('click',()=>layerClicks++);
  assert(n('layers-panel').hidden);r.click('layers-button');assert(!n('layers-panel').hidden);assert(n('portrait-more-panel').hidden);assert.equal(layerClicks,1);assert.equal(nodes['layers-button'].getAttribute('aria-expanded'),'true');
  const wasLabels=e.getState().layers.labels;n('layer-labels').click();assert.equal(e.getState().layers.labels,!wasLabels);
  assert.equal(r.win.mobileApp.handleBack(),true);assert(n('layers-panel').hidden);assert.equal(nodes['layers-button'].getAttribute('aria-expanded'),'false');
  cases.push('a single direct Layers tap opens the original layer panel, its original checkbox changes the real engine and Back closes it without opening More');

  const sharedCenter=plain(e.getMapCenter());const camera=e.getState();Object.assign(camera,{scale:2,angle:31,x:721,y:-509});e.restoreState(camera);
  const beforeRecenter=e.getState(),scale=r.effective();let recenterCalls=0;const recenter=e.recenter;e.recenter=function(){recenterCalls++;return recenter.apply(this,arguments);};
  r.click('portrait-more-button');assert(!n('portrait-more-panel').hidden);r.click('recenter-map');r.click('portrait-more-button');assert.equal(recenterCalls,1);assert.equal(e.getState().angle,beforeRecenter.angle);near(r.effective(),scale);r.center().forEach((v,i)=>near(v,i?sharedCenter.y:sharedCenter.x));assert(n('portrait-more-panel').hidden);
  const oldX=e.getState().x,p=r.center();r.stroke(0,[[p[0]-.02,p[1]],[p[0]+.02,p[1]]]);assert.notEqual(e.getState().x,oldX);assert.equal(r.active(),null);
  cases.push('the recenter in More control calls the existing engine once, restores the shared indoor center while preserving angle and pixel scale, and immediately accepts a fresh drag');

  r.click('compare-button');e.setFloors(1,2);await e.flushDrawings();await e.flushAnnotations();await r.settle();
  r.click('drawing-button');e.setDrawingShape('freehand');e.fit();r.stroke(0,[[.4,.45],[.6,.45]]);const ink=plain(await e.getDrawingFloorSnapshot(1));assert.equal(ink.strokes.length,1);
  e.setDrawingShape('triangle');r.stroke(0,[[.4,.4]]);assert(e.getState().drawing.shapePending);r.click('portrait-more-button');assert(!n('portrait-more-panel').hidden);r.click('recenter-map');r.click('portrait-more-button');assert(!e.getState().drawing.shapePending);assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)),ink);assert.equal(n('view-actions').hidden,false);
  r.click('drawing-done');await r.settle();
  cases.push('recenter in More remains reachable during portrait drawing and cancels only the unfinished shape, preserving completed ink and the existing undoable record');

  e.fit();e.chooseAnnotation('equipment-attack-drone');r.stroke(0,[[.5,.5]]);const formal=plain(await e.getAnnotationFloorSnapshot(1));assert.equal(formal.records.length,1);
  r.click('annotation-properties');n('annotation-note').value='shortcut orientation draft';n('annotation-note').dispatchEvent(new r.win.Event('input',{bubbles:true}));assert(e.getState().annotations.propertyPreview);
  const draftCenter=r.center(),draftScale=r.effective();await r.orient(false);await r.orient(true);
  assert.equal(n('annotation-note').value,'shortcut orientation draft');assert(!n('annotation-property-form').hidden);assert(e.getState().annotations.propertyPreview);assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(1)),formal);r.center().forEach((v,i)=>near(v,draftCenter[i]));near(r.effective(),draftScale);
  r.click('annotation-properties-cancel');assert(!e.getState().annotations.propertyPreview);assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(1)),formal);
  cases.push('shortcut relocation through physical orientation preserves the original live property draft and camera; Cancel still restores the unchanged formal annotation');

  e.setAnnotationMode(false);e.fit();const anchor=r.center(),pixels=r.effective();
  for(let i=0;i<10;i++){
   const portrait=i%2===1;await r.orient(portrait);
   if(portrait){assert.deepEqual(navIds(),['portrait-browse','marker-button','drawing-button','compare-button','layers-button']);assert.deepEqual(moreIds(),expectedMore);assert.equal(nodes['recenter-map'].parentNode.id,'view-actions');}
   else{assert.deepEqual([...r.doc.querySelector('.top-actions').children].map(node=>node.id),['compare-button','marker-button','drawing-button','layers-button','plan-open']);assert.equal(nodes['fit-map'].parentNode.id,'zoom-controls');assert.equal(nodes['rotation-button'].parentNode.id,'zoom-controls');}
   for(const [id,node]of Object.entries(nodes)){assert.equal(n(id),node);assert.equal(r.doc.querySelectorAll('#'+id).length,1);}r.center().forEach((v,j)=>near(v,anchor[j]));near(r.effective(),pixels);
  }
  r.click('layers-button');assert.equal(layerClicks,2);assert(!n('layers-panel').hidden);r.win.mobileApp.handleBack();
  cases.push('ten orientation changes restore each original landscape slot or portrait shortcut, retain camera coordinates and scale, and do not multiply the Layers listener');

  r.click('portrait-more-button');assert(!n('portrait-more-panel').hidden);nodes['fit-map'].click();assert(n('portrait-more-panel').hidden);assert.equal(e.getState().angle,0);
  r.click('portrait-more-button');assert(r.win.mobileApp.handleBack());assert(n('portrait-more-panel').hidden);assert.equal(r.doc.activeElement,n('portrait-more-button'));
  r.click('portrait-more-button');r.doc.dispatchEvent(new r.win.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));assert(n('portrait-more-panel').hidden);assert.equal(r.doc.activeElement,n('portrait-more-button'));
  assert.equal(r.active(),null);assert.deepEqual(r.errors,[]);
  cases.push('the smaller More menu retains original Fit behavior and closes via Back or Escape with focus restored and no unfinished layout transaction');

  for(const link of r.doc.querySelectorAll('link[rel="stylesheet"]')){const file=link.getAttribute('href');if(!file||/^(?:https?:|\/)/.test(file))continue;const style=r.doc.createElement('style');style.textContent=fs.readFileSync(path.join(web,file),'utf8');r.doc.head.appendChild(style);}
  const css=node=>r.win.getComputedStyle(node);assert.equal(css(n('portrait-nav')).gridTemplateColumns,'repeat(5,minmax(0,1fr))');assert.equal(css(n('view-actions')).minWidth,'132px');assert.equal(css(n('recenter-map')).width,'44px');assert.equal(css(n('recenter-map')).minWidth,'44px');
  for(const width of [320,360,390]){const available=width-20-8-4*2;assert(available/5>=48);}
  assert(parseFloat(css(n('layers-button')).height)>=44);assert.equal(css(n('portrait-nav')).height,'52px');
  cases.push('portrait CSS keeps five equal navigation slots at 48px-or-larger for 320/360/390px widths without extra insets, and three 44px zoom/recenter targets in More; rendered fit remains device work');
  const report={pass:true,cases,scope:'Production page, controls, engine and bundled SVG under JSDOM, fake IndexedDB and explicit simulated geometry/orientation/observer clocks. CSS declarations and available-width arithmetic do not prove physical touch, rendered overflow, cutout/IME compatibility or real-device comfort.'};
  const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-portrait-shortcuts-regression.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({pass:true,cases:cases.length}));
 }finally{await r.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
