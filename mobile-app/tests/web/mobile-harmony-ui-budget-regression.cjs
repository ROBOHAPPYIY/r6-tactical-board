/* Real page and Bank SVG. DOM mutation budgets are not device frame rates. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {fixture}=require('./mobile-v18-layout-integration-regression.cjs');
const cases=[],metrics={},plain=value=>JSON.parse(JSON.stringify(value));
async function panBudget(r,portrait){
  await r.orient(portrait);const e=r.engine,n=r.byId;e.setPenMode('off');e.setAnnotationMode(false);e.setDrawingMode('off');e.setMarkerMode(false);e.fit();await r.settle();
  const p=r.stageRect(),start=[p.left+p.width*.45,p.top+p.height*.45],id=portrait?202:201;
  r.fire(n('map-left'),'pointerdown',id,start);
  const observer=new r.win.MutationObserver(()=>{}),mutations=[];
  for(const node of [n('topbar'),n('bottombar')])observer.observe(node,{attributes:true,childList:true,subtree:true,characterData:true});
  const original=e.getState();
  for(let frame=1;frame<=30;frame++){
    r.fire(n('map-stage'),'pointermove',id,[start[0]+frame,start[1]+frame*.5]);
    await new Promise(resolve=>r.win.requestAnimationFrame(resolve));
    mutations.push(...observer.takeRecords());
  }
  r.fire(n('map-stage'),'pointerup',id,[start[0]+30,start[1]+15]);observer.disconnect();
  assert.notEqual(e.getState().x,original.x);assert.notEqual(e.getState().y,original.y);
  assert.equal(mutations.length,0,'steady pan must not rewrite unchanged chrome: '+mutations.map(v=>(v.target.id||v.target.tagName)+':'+v.type).join(','));
  metrics[portrait?'portraitPanChromeMutations':'landscapePanChromeMutations']=mutations.length;
  cases.push((portrait?'portrait':'landscape')+': 30 synthetic drag frames move the real camera with zero toolbar/footer mutations; start/end work is outside the steady-frame budget');
}
async function main(){
  const r=await fixture({silentObserver:true}),e=r.engine,n=r.byId;
  try{
    await panBudget(r,false);await panBudget(r,true);await r.orient(false);
    e.setMarkerMode(true);assert.equal(n('marker-tools').hidden,false);assert.equal(n('view-actions').hidden,true);
    const c=r.center();r.stroke(0,[[c[0],c[1]]]);
    assert.equal(e.getState().markers.length,1);assert.match(n('marker-summary').textContent,/1\/200/);assert.equal(n('annotation-red-count').textContent,'1');
    assert.equal(n('marker-undo').disabled,false);e.undoMarkers();assert.equal(n('annotation-red-count').textContent,'0');
    e.setMarkerMode(false);assert.equal(n('marker-tools').hidden,true);assert.equal(n('view-actions').hidden,false);assert.equal(n('floor-chips').hidden,false);
    cases.push('red-point mode still hides/restores the right controls, and add/undo immediately updates combined counts and actions without stale drawing-cache state');

    e.fit();r.click('drawing-button');e.setDrawingShape('freehand');const p=r.center();r.stroke(0,[[p[0]-.03,p[1]],[p[0]+.03,p[1]]]);
    assert.equal(e.getState().drawing.count,1);assert.match(n('drawing-status').textContent,/1 笔/);assert.equal(n('drawing-undo').disabled,false);
    e.undoDrawing();assert.match(n('drawing-status').textContent,/0 笔/);assert.equal(n('drawing-redo').disabled,false);e.redoDrawing();
    e.setDrawingColor('#4dd0e1');assert.equal(n('drawing-color').value,'#4dd0e1');
    e.setDrawingShape('triangle');r.stroke(0,[[p[0]-.04,p[1]-.04]]);assert.equal(e.getState().drawing.shapePending,true);assert.equal(n('drawing-shape-cancel').hidden,false);
    e.cancelDrawingShape();assert.equal(n('drawing-shape-cancel').hidden,true);r.click('drawing-done');await r.settle();
    assert.equal(n('drawing-toolbar').hidden,true);assert.equal(n('view-actions').hidden,false);
    cases.push('drawing status, undo/redo, color, incomplete geometric shape and tool exit still publish immediately after semantic changes');

    e.fit();e.chooseAnnotation('equipment-attack-drone');r.stroke(0,[[.5,.5]]);r.click('annotation-properties');
    n('annotation-note').value='keep this draft';n('annotation-note').dispatchEvent(new r.win.Event('input',{bubbles:true}));
    const formal=plain(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)),before=Number(n('annotation-property-size').value);
    e.zoom(1.3);assert.ok(Number(n('annotation-property-size').value)>before);assert.equal(n('annotation-note').value,'keep this draft');assert.equal(e.getState().annotations.propertyPreview,true);
    assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)),formal);
    r.click('annotation-properties-cancel');assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(e.getState().leftFloor)),formal);
    cases.push('zoom keeps the per-icon pixel slider live while preserving the unsaved note draft and unchanged formal record; Cancel still discards preview');

    e.setAnnotationMode(false);await r.orient(true);r.click('drawing-button');assert.equal(n('pen-mode-toggle').closest('#drawing-tools-scroll'),n('drawing-tools-scroll'));
    const mode=e.getPenMode();r.click('pen-mode-toggle');assert.notEqual(e.getPenMode(),mode);assert.equal(n('pen-mode-toggle').getAttribute('aria-pressed'),String(e.isPenModeActive()));
    assert.equal(n('portrait-more-panel').hidden,true);assert.deepEqual(r.errors,[]);assert.equal(r.active(),null);
    cases.push('the drawing-toolbar pen switch still changes the engine and accessible mode after UI caching, with no unresolved layout transaction or page error');

    const result={pass:true,cases,metrics,scope:'Actual full shipped page, Bank SVG, controllers and engine in JSDOM/fake IndexedDB; synthetic rectangles/orientation and rAF scheduling. Zero steady toolbar mutations and live semantic updates are checked. No Huawei GPU, HarmonyOS display FPS, input latency or physical smoothness claim.'};
    const out=fs.existsSync(path.join(__dirname,'../mobile-app/web'))?__dirname:path.resolve(__dirname,'../../../work');fs.writeFileSync(path.join(out,'mobile-harmony-ui-budget-regression.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result,null,2));
  }finally{await r.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
