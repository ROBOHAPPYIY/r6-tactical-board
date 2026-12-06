const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {runtime} = require('./mobile-annotation-core-regression.cjs');
const {runtime:fullRuntime} = require('./mobile-drawing-full-dom-regression.cjs');
const annotations = require('../mobile-app/web/map-annotations.js');
const cases = [], findings = [];
const plain = value => JSON.parse(JSON.stringify(value));
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7, `${a} != ${b}`);
async function coreProbe(body) {
  const memory = annotations.createMemoryStore(); let writes=0;
  const r=await runtime({store:{get:key=>memory.get(key),put:(key,value)=>{writes++;return memory.put(key,value);}}});
  try { await body(r,memory,()=>writes); } finally { await r.close(); }
}
async function main() {
  await coreProbe(async(r,memory,writes)=>{
    const e=r.engine; e.chooseAnnotation('equipment-attack-drone',{owner:'op-brava'});r.tap(0,.4,.4);const id=e.getState().annotations.selectedRecord.id;
    await e.endAnnotationSession();e._annotations.selectAt(0,{x:.4,y:.4});const original=await e.getAnnotationFloorSnapshot(1), before=JSON.stringify(memory.snapshot()), count=writes();
    assert.equal(e.getState().annotations.canUndo,false); e.previewAnnotation({condition:'destroyed',note:'temporary'},'#123abc');
    assert.equal(e.getState().annotations.canUndo,false);await e.flushAnnotations();assert.deepEqual(await e.getAnnotationFloorSnapshot(1),original);assert.equal(JSON.stringify(memory.snapshot()),before);assert.equal(writes(),count);
    e.setAnnotationSizePixels(39);r.gesture(0,[[.4,.4],[.55,.6]]);const moved=await e.getAnnotationFloorSnapshot(1), rec=moved.records.find(x=>x.id===id);
    near(rec.x,.55);near(rec.y,.6);assert.equal(rec.condition,'normal');assert.equal(rec.note,'');assert.equal(moved.ownerColors['op-brava'],original.ownerColors['op-brava']);
    assert.equal(e.getState().annotations.selectedRecord.condition,'destroyed');e.cancelAnnotationPreview();near(e.getState().annotations.selectedRecord.x,.55);assert.equal(e.getState().annotations.selectedRecord.sizeRatio,rec.sizeRatio);
    e.undoAnnotation();near(e.getState().annotations.selectedRecord.x,.4);assert.equal(e.getState().annotations.selectedRecord.sizeRatio,rec.sizeRatio);e.undoAnnotation();assert.equal(e.getState().annotations.selectedRecord.sizeRatio,original.records[0].sizeRatio);
    cases.push('unsaved properties add zero writes or undo entries; real drag and per-instance size operations save base attributes only, and cancelling the form preserves those committed geometric edits');
  });
  await coreProbe(async(r)=>{
    const e=r.engine;e.chooseAnnotation('equipment-attack-drone',{owner:'op-brava'});r.tap(0,.3,.4);const a=e.getState().annotations.selectedRecord.id;
    e.setFloors(2,1);await e.flushAnnotations();e.chooseAnnotation('equipment-attack-drone',{owner:'op-brava'});r.tap(0,.7,.6);e.setSplit(true);e.setFloors(1,2);await e.flushAnnotations();e._annotations.selectAt(0,{x:.3,y:.4});
    const first=await e.getAnnotationFloorSnapshot(1),second=await e.getAnnotationFloorSnapshot(2),baseColor=first.ownerColors['op-brava'];e.previewAnnotation({note:'preview'},'#abcdef');
    assert.equal(r.nodes(0)[0].querySelector('path').getAttribute('stroke'),'#abcdef');assert.equal(r.nodes(1)[0].querySelector('path').getAttribute('stroke'),'#abcdef');assert.deepEqual(await e.getAnnotationFloorSnapshot(2),second);
    e.cancelAnnotationPreview();assert.equal(r.nodes(1)[0].querySelector('path').getAttribute('stroke'),baseColor);e.previewAnnotation({note:'saved'},'#abcdef');e.commitAnnotationPreview();
    assert.equal((await e.getAnnotationFloorSnapshot(1)).records.find(x=>x.id===a).note,'saved');assert.equal((await e.getAnnotationFloorSnapshot(2)).records[0].note,'');assert.equal((await e.getAnnotationFloorSnapshot(2)).ownerColors['op-brava'],'#abcdef');
    e.undoAnnotation();assert.equal((await e.getAnnotationFloorSnapshot(1)).records[0].note,'');assert.equal((await e.getAnnotationFloorSnapshot(2)).ownerColors['op-brava'],baseColor);e.redoAnnotation();assert.equal((await e.getAnnotationFloorSnapshot(2)).ownerColors['op-brava'],'#abcdef');
    cases.push('a shared owner color previews across two different floors, rolls back globally on cancel, and commits or undoes together with the selected record while the other floor attributes remain intact');
  });
  await coreProbe(async(r)=>{
    const e=r.engine;e.chooseAnnotation('equipment-attack-drone',{owner:'op-brava'});r.tap(0,.4,.4);e.previewAnnotation({owner:'op-mozzie'},null);
    const before=e.getState().annotations.ownerColors['op-mozzie'],paint=r.nodes(0)[0].querySelector('path').getAttribute('stroke');assert.equal((await e.getAnnotationFloorSnapshot(1)).ownerColors['op-mozzie'],undefined);
    e.commitAnnotationPreview();const after=(await e.getAnnotationFloorSnapshot(1)).ownerColors['op-mozzie'];
    if(before!==after||paint!==after)findings.push({priority:'P2',file:'mobile-app/web/map-annotations.js',issue:'A previously unused owner without a manual color previews gray but receives an automatic palette color only after save.',preview:before||null,paint,saved:after});
    else cases.push('a previously unused owner previews the same automatic color that save commits, while the new palette entry stays absent from snapshots before saving');
    e.undoAnnotation();assert.equal(e.getState().annotations.selectedRecord.owner,'op-brava');assert.equal((await e.getAnnotationFloorSnapshot(1)).ownerColors['op-mozzie'],after);
  });
  const r=await fullRuntime();
  try {
    const e=r.engine,s=()=>e.getState().annotations,by=r.byId;
    function field(id,value,type='input'){by(id).value=value;by(id).dispatchEvent(new r.win.Event(type,{bubbles:true}));}
    await r.until(()=>s().ready);e.chooseAnnotation('equipment-attack-drone',{owner:'op-brava'});r.stroke('left',[[240,180]]);const a=s().selectedRecord.id;e.chooseAnnotation('equipment-attack-drone',{owner:'op-brava'});r.stroke('left',[[520,200]]);const b=s().selectedRecord.id;
    r.click('annotation-properties');field('annotation-note','B only');field('annotation-condition','destroyed','change');r.click('annotations-close');assert.equal(s().selectedRecord.note,'');
    e._annotations.selectAt(0,{x:s().selectedRecord.x,y:s().selectedRecord.y});r.click('annotation-properties');assert.equal(by('annotation-note').value,'B only');assert.equal(s().selectedRecord.note,'B only');r.click('annotation-properties-cancel');r.click('annotation-properties');assert.equal(by('annotation-note').value,'');
    field('annotation-note','second B draft');e.chooseAnnotation('equipment-attack-drone',{owner:'op-brava'});assert.equal(by('annotations-panel').hidden,true);assert.equal(s().propertyPreview,false);const floor=await e.getAnnotationFloorSnapshot(e.getState().leftFloor);assert.equal(floor.records.find(x=>x.id===b).note,'');assert.equal(floor.records.find(x=>x.id===a).note,'');
    cases.push('full-page close restores saved state while explicit reopen recovers only that instance draft; cancel discards it and choosing another icon leaves the live form and storage unmodified');
    assert.deepEqual(r.errors,[]);
  } finally {r.engine.destroy();r.win.close();}
  const report={pass:findings.length===0,cases,unresolvedBlockingFindings:findings,scope:'Independent read review of annotation preview/storage/history and UI lifecycle, plus shipped core and full-page JSDOM probes with fake IndexedDB and mocked layout. No real browser or Android device test.'};
  fs.writeFileSync(path.join(__dirname,'mobile-v12-properties-review.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));if(findings.length)process.exitCode=1;
}
main().catch(error=>{console.error(error);process.exitCode=1;});
