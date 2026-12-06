const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const api = require('../mobile-app/web/map-annotations.js');
const cases = [], observations = [];
const drone = 'equipment-attack-drone', brava = 'op-brava', ash = 'op-ash';
const asJson = value => JSON.parse(JSON.stringify(value));
const rec = (id, owner = brava) => ({ id, itemId: drone, owner, x: .5, y: .5, controllerSide: 'attack', condition: 'normal', source: '', note: '', access: 'none', size: 'medium', sizeRatio: 28 / 1280 });
async function fresh(body, store = api.createMemoryStore()) {
  const r = await runtime({ store });
  try { await body(r, store); } finally { await r.close(); }
}
function state(r) { return r.engine.getState().annotations; }
function place(r, pane, x, y, owner) {
  r.engine.chooseAnnotation(drone, { owner }); r.tap(pane, x, y); return state(r).selectedRecord.id;
}
function select(r, pane, x, y) { assert.equal(r.engine._annotations.selectAt(pane, { x, y }), true); }
function change(r, patch, color) { assert.equal(r.engine.previewAnnotation(patch, color), true); assert.equal(r.engine.commitAnnotationPreview(), true); }
async function split(r) { r.engine.setSplit(true); r.engine.setFloors(1, 2); await r.engine.flushAnnotations(); }
async function loadManyFloorFixture(r, count) {
  r.win.__R6_OFFLINE__.maps.annmap = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 200 1000 500">' + Array.from({ length: count }, (_, index) => '<g id="Floor ' + (index + 1) + '"><text>Floor ' + (index + 1) + '</text></g>').join('') + '</svg>';
  await r.engine.loadMap({ id: 'annmap', name: 'Synthetic cache-eviction map' });
  await r.engine.flushAnnotations();
  assert.equal(r.engine.getState().availableFloors.length, count);
}
async function main() {
  await fresh(async (r, store) => {
    const e = r.engine; await split(r);
    place(r, 0, .3, .4, null); change(r, { owner: brava, note: 'left saved' }, '#112233');
    const other = place(r, 1, .7, .6, brava); select(r, 0, .3, .4); e.undoAnnotation();
    assert.equal(state(r).selectedRecord.owner, null); assert.equal(state(r).selectedRecord.note, '');
    const right = await e.getAnnotationFloorSnapshot(2);
    assert.equal(right.records.find(v => v.id === other).owner, brava); assert.equal(right.ownerColors[brava], '#112233');
    assert.equal(r.nodes(1)[0].querySelector('path').getAttribute('stroke'), '#112233');
    assert.equal(store.snapshot()['annmap|palette'].colors[brava], '#112233');
    e.redoAnnotation(); assert.equal(state(r).selectedRecord.owner, brava); assert.equal(state(r).selectedRecord.note, 'left saved'); assert.equal(state(r).ownerColors[brava], '#112233');
    cases.push('B1 reproduction: undo/redo of a newly assigned owner on floor 1 preserves the shared color and rendered border of floor 2');
  });
  await fresh(async r => {
    const e = r.engine; await split(r); place(r, 0, .3, .4, brava); const original = state(r).ownerColors[brava];
    change(r, { note: 'local field' }, '#111111'); e.undoAnnotation(); assert.equal(state(r).ownerColors[brava], original);
    place(r, 1, .7, .6, brava); change(r, { condition: 'destroyed' }, '#222222');
    select(r, 0, .3, .4); assert.equal(state(r).canRedo, true); e.redoAnnotation();
    assert.equal(state(r).selectedRecord.note, 'local field'); assert.equal(state(r).ownerColors[brava], '#222222');
    e.undoAnnotation(); assert.equal(state(r).selectedRecord.note, ''); assert.equal(state(r).ownerColors[brava], '#222222');
    const right = await e.getAnnotationFloorSnapshot(2); assert.equal(right.records[0].condition, 'destroyed'); assert.equal(right.ownerColors[brava], '#222222');
    cases.push('B1 stale redo: a newer floor-2 color survives old floor-1 redo and the next undo while local attribute history still works');
  });
  await fresh(async r => {
    const e = r.engine; place(r, 0, .3, .4, brava); const original = state(r).ownerColors[brava];
    change(r, { condition: 'jammed', source: 'saved source', note: 'one operation', access: 'both', controllerSide: 'defense' }, '#123abc');
    e.undoAnnotation(); const old = state(r).selectedRecord; assert.equal(old.condition, 'normal'); assert.equal(old.note, ''); assert.equal(old.source, ''); assert.equal(old.access, 'none'); assert.equal(old.controllerSide, 'attack'); assert.equal(state(r).ownerColors[brava], original);
    e.redoAnnotation(); const next = state(r).selectedRecord; assert.equal(next.condition, 'jammed'); assert.equal(next.note, 'one operation'); assert.equal(next.source, 'saved source'); assert.equal(next.access, 'both'); assert.equal(next.controllerSide, 'defense'); assert.equal(state(r).ownerColors[brava], '#123abc');
    cases.push('one-floor property-and-color save remains a single complete undo/redo step');
  });
  await fresh(async r => {
    const e = r.engine; await split(r); place(r, 0, .3, .4, brava); const original = state(r).ownerColors[brava]; change(r, { note: 'brava field' }, '#111111');
    place(r, 1, .7, .6, ash); change(r, { note: 'ash field' }, '#abcdef');
    select(r, 0, .3, .4); e.undoAnnotation(); assert.equal(state(r).ownerColors[brava], original); assert.equal(state(r).ownerColors[ash], '#abcdef');
    e.redoAnnotation(); assert.equal(state(r).ownerColors[brava], '#111111'); assert.equal(state(r).ownerColors[ash], '#abcdef');
    cases.push('a different owner on another floor does not invalidate unrelated owner-color undo/redo');
  });
  await fresh(async (r, store) => {
    const e = r.engine; place(r, 0, .3, .4, brava); change(r, {}, '#112233'); await e.flushAnnotations();
    await r.load('othermap'); place(r, 0, .3, .4, brava); const original = state(r).ownerColors[brava]; change(r, {}, '#abcdef'); e.undoAnnotation(); assert.equal(state(r).ownerColors[brava], original); e.redoAnnotation(); assert.equal(state(r).ownerColors[brava], '#abcdef');
    await e.flushAnnotations(); assert.equal(store.snapshot()['annmap|palette'].colors[brava], '#112233'); assert.equal(store.snapshot()['othermap|palette'].colors[brava], '#abcdef');
    await r.load(); assert.equal(state(r).ownerColors[brava], '#112233'); assert.equal(state(r).canUndo, false);
    cases.push('the same owner on different maps has independent colors and map switching resets only history');
  });
  const hiddenSeed = api.createMemoryStore({ 'annmap|floor|3': { version: 2, records: [rec('never-displayed-floor')] } });
  await fresh(async (r, store) => {
    const e = r.engine, before = asJson(store.snapshot()['annmap|floor|3']); place(r, 0, .3, .4, null); change(r, { owner: brava }, '#654321'); e.undoAnnotation();
    assert.equal(state(r).selectedRecord.owner, null); assert.equal(state(r).ownerColors[brava], '#654321');
    const hidden = await e.getAnnotationFloorSnapshot(3); assert.equal(hidden.records[0].id, 'never-displayed-floor'); assert.equal(hidden.ownerColors[brava], '#654321'); assert.deepEqual(asJson(store.snapshot()['annmap|floor|3']), before);
    cases.push('a never-loaded seeded floor retains its owner color without scanning or modifying its records during another floor undo');
  }, hiddenSeed);
  const trimMemory = api.createMemoryStore(), reads = {};
  const trimStore = { get: key => { reads[key] = (reads[key] || 0) + 1; return trimMemory.get(key); }, put: (key, value) => trimMemory.put(key, value) };
  await fresh(async r => {
    await loadManyFloorFixture(r, 26);
    const e = r.engine; await split(r); place(r, 0, .3, .4, null); change(r, { owner: brava }, '#456789'); const other = place(r, 1, .7, .6, brava); await e.flushAnnotations();
    e.setFloors(1, 3); await e.flushAnnotations(); for (let floor = 4; floor <= 26; floor++) await e.getAnnotationFloorSnapshot(floor);
    select(r, 0, .3, .4); e.undoAnnotation(); assert.equal(state(r).selectedRecord.owner, null); assert.equal(state(r).ownerColors[brava], '#456789');
    const hidden = await e.getAnnotationFloorSnapshot(2); assert.ok(reads['annmap|floor|2'] >= 2, 'the referenced floor really was evicted and reloaded'); assert.equal(hidden.records[0].id, other); assert.equal(hidden.ownerColors[brava], '#456789');
    observations.push({ name: 'trim proves no loaded-context-only dependency scan', referencedFloorReads: reads['annmap|floor|2'] });
    cases.push('a saved referenced floor evicted by the 16-context cache still retains its owner color after old-floor undo');
  }, trimStore);
  await fresh(async r => {
    const e = r.engine; place(r, 0, .3, .4, brava); const original = state(r).ownerColors[brava]; change(r, { note: 'saved' }, '#111111'); e.undoAnnotation();
    e.previewAnnotation({ condition: 'destroyed' }, '#222222'); e.cancelAnnotationPreview(); assert.equal(state(r).canRedo, true); assert.equal(state(r).ownerColors[brava], original);
    e.redoAnnotation(); assert.equal(state(r).selectedRecord.note, 'saved'); assert.equal(state(r).selectedRecord.condition, 'normal'); assert.equal(state(r).ownerColors[brava], '#111111');
    e.undoAnnotation(); assert.equal(state(r).ownerColors[brava], original);
    cases.push('a cancelled live preview neither increments the committed owner dependency nor invalidates color redo');
  });
  await fresh(async r => {
    const e = r.engine; place(r, 0, .3, .4, brava); const original = state(r).ownerColors[brava], originalSize = state(r).selectedRecord.sizeRatio; change(r, { note: 'before resize' }, '#111111');
    e.setAnnotationSizePixels(44); assert.notEqual(state(r).selectedRecord.sizeRatio, originalSize); e.undoAnnotation(); assert.equal(state(r).selectedRecord.sizeRatio, originalSize); assert.equal(state(r).ownerColors[brava], '#111111');
    e.undoAnnotation(); assert.equal(state(r).selectedRecord.note, ''); assert.equal(state(r).ownerColors[brava], original); e.redoAnnotation(); assert.equal(state(r).selectedRecord.note, 'before resize'); assert.equal(state(r).ownerColors[brava], '#111111');
    cases.push('immediate per-instance size edits have their own undo step and do not make same-floor color history stale');
  });
  await fresh(async r => {
    const e = r.engine; place(r, 0, .3, .4, brava); const original = state(r).ownerColors[brava], instanceSize = state(r).selectedRecord.sizeRatio; change(r, {}, '#111111');
    e.setAnnotationPlacementSizePixels(44); const future = state(r).placementSizeRatio; e.undoAnnotation(); assert.equal(state(r).ownerColors[brava], original); assert.equal(state(r).placementSizeRatio, future); assert.equal(state(r).selectedRecord.sizeRatio, instanceSize); e.redoAnnotation(); assert.equal(state(r).ownerColors[brava], '#111111');
    cases.push('future placement-size changes neither alter existing sizes nor block independent owner-color undo/redo');
  });
  await fresh(async r => {
    const e = r.engine; place(r, 0, .3, .4, null); change(r, { owner: brava }, '#112233'); e.undoAnnotation();
    assert.equal(state(r).selectedRecord.owner, null); assert.equal(state(r).ownerColors[brava], '#112233'); assert.equal(r.nodes()[0].querySelector('path').getAttribute('stroke'), '#a9b0bb');
    const snap = await e.getAnnotationFloorSnapshot(1), exported = r.win.MobileMapAnnotations.renderExport(snap, r.doc, [100, 200, 1000, 500]); assert.equal(exported.querySelector('path').getAttribute('stroke'), '#a9b0bb');
    e.redoAnnotation(); assert.equal(r.nodes()[0].querySelector('path').getAttribute('stroke'), '#112233');
    cases.push('retaining an allocated but unused palette entry causes no on-screen or export color leakage when record ownership is undone');
  });
  await fresh(async r => {
    const e = r.engine; await split(r); place(r, 0, .3, .4, brava); const original = state(r).ownerColors[brava]; change(r, { note: 'saved left' }, '#111111');
    place(r, 1, .7, .6, brava); select(r, 0, .3, .4); e.undoAnnotation(); assert.equal(state(r).selectedRecord.note, ''); assert.equal(state(r).ownerColors[brava], '#111111'); assert.notEqual(state(r).ownerColors[brava], original);
    e.redoAnnotation(); assert.equal(state(r).selectedRecord.note, 'saved left'); assert.equal(state(r).ownerColors[brava], '#111111');
    cases.push('a later placement using an existing owner color protects that shared color even when no explicit recoloring occurred');
  });
  const report = { pass: true, caseCount: cases.length, cases, observations, sourceChanged: false, scope: 'Independent Node/JSDOM execution of the shipped engine, SVG annotations and gestures using mocked geometry and memory persistence; includes genuine loaded-context eviction. No browser, Android device, emulator or WebView test.', review: { blockingFindings: [], ui: 'No interrupting dialog required. Keep local record undo/redo while preserving later shared owner color use; a concise help note is useful.', contract: 'Owner colors are shared per map, local record history remains per floor; allocated colors are retained when a newly assigned owner is undone to protect hidden/evicted floor references.' } };
  fs.writeFileSync(path.join(__dirname, 'mobile-v13-history-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
