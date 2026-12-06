const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const api = require('../mobile-app/web/map-annotations.js');
const cases = [], drone = 'equipment-attack-drone';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const immediate = () => new Promise(resolve => setImmediate(resolve));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);
async function run() {
  let r, other;
  try {
    r = await runtime(); let e = r.engine;
    e.setAnnotationSizePixels(160); e.chooseAnnotation(drone); r.tap(0, .5, .5);
    const id = e.getState().annotations.selectedRecord.id;
    e.setAnnotationMode(true); r.tap(0, .5 + 70 / 800, .5 + 60 / 400);
    assert.equal(e.getState().annotations.selectedRecord.id, id); assert.equal(r.nodes().length, 1);
    cases.push('a 160px point icon can be selected near its visible corner beyond the old 22px radius');

    const pan = e.getState().x;
    r.gesture(0, [[.5 + 70 / 800, .5], [.6 + 70 / 800, .5]]);
    near(e.getState().annotations.selectedRecord.x, .6); near(e.getState().x, pan);
    e.setAngle(39); const at = e.getState().annotations.selectedRecord;
    r.tap(0, at.x, at.y); assert.equal(e.getState().annotations.selectedRecord.id, id);
    cases.push('dragging a large icon from its visible edge moves the annotation instead of panning the map, including rotated map selection');

    e.fit(); e.setAnnotationContinuous(true); e.chooseAnnotation(drone);
    r.tap(0, .6 + 65 / 800, .5 + 30 / 400); assert.equal(r.nodes().length, 1);
    assert.equal(e.getState().annotations.selectedRecord.id, id); assert.equal(e.getState().annotations.mode, 'place');
    cases.push('continuous placement on the painted body of an existing large icon selects it without creating an accidental duplicate');

    e.clearAnnotations(); e.setAnnotationSizePixels(4); e.chooseAnnotation(drone);
    r.tap(0, .5, .5); const tinyId = e.getState().annotations.selectedRecord.id;
    r.tap(0, .5 + 16 / 800, .5); assert.equal(r.nodes().length, 2);
    const second = e.getState().annotations.selectedRecord.id;
    assert.notEqual(second, tinyId);
    r.tap(0, .5, .5); assert.equal(r.nodes().length, 2); assert.equal(e.getState().annotations.selectedRecord.id, tinyId);
    cases.push('4px icons can be placed 16px apart in continuous mode while a direct tap on painted pixels still selects the original icon');

    e.setAnnotationMode(true); r.tap(0, .5 - 20 / 800, .5);
    assert.equal(e.getState().annotations.selectedRecord.id, tinyId); assert.equal(r.nodes().length, 2);
    cases.push('editing a tiny icon retains its generous 44px touch target independently of placement hit testing');

    e.clearAnnotations(); e.setAnnotationSizePixels(12); e.chooseAnnotation(drone);
    for (let row = 0; row < 10; row++) for (let col = 0; col < 18; col++) r.tap(0, .05 + col * .05, .05 + row * .09);
    assert.equal(r.nodes().length, 180);
    const groups = r.nodes(), nodes = groups.map(group => [...group.querySelectorAll('*')]);
    const observed = new r.win.MutationObserver(() => {}); observed.observe(r.left.querySelector('.map-annotation-layer'), { childList: true, subtree: true });
    let creations = 0; const create = r.doc.createElementNS.bind(r.doc);
    r.doc.createElementNS = (...args) => { creations++; return create(...args); };
    for (let i = 0; i < 12; i++) { e.zoom(i % 2 ? 1.02 : 1 / 1.02); e.setAngle(i * 4); }
    r.doc.createElementNS = create;
    assert.equal(creations, 0); assert.equal(observed.takeRecords().length, 0); observed.disconnect();
    r.nodes().forEach((group, index) => { assert.equal(group, groups[index]); assert.deepEqual([...group.querySelectorAll('*')], nodes[index]); assert.equal(group.hasAttribute('transform'), false); });
    cases.push('180 icons keep every SVG group and image/vector/text child across 24 zoom and rotation updates with zero SVG node allocations or child-list mutations');

    e.fit(); e.setAnnotationMode(true); r.tap(0, .05, .05);
    const changed = r.nodes()[0], originalImage = changed.querySelector('image');
    e.updateAnnotation({ controllerSide: 'defense', access: 'both', condition: 'destroyed' });
    assert.equal(changed.querySelector('image'), originalImage); assert.equal(changed.querySelectorAll('circle').length, 1);
    assert.ok(changed.textContent.includes('↔'));
    e.updateAnnotation({ controllerSide: 'attack', access: 'none', condition: 'normal' });
    assert.equal(r.nodes()[0], changed); assert.equal(changed.querySelector('image'), originalImage);
    assert.equal(changed.querySelectorAll('circle').length, 0); assert.equal(changed.querySelectorAll('text').length, 1); assert.equal(changed.querySelectorAll('path').length, 1);
    cases.push('cached graphics update ownership, takeover, permission and condition correctly and remove obsolete overlays without replacing the original icon image');
    e.clearAnnotations(); e.chooseAnnotation('structure-reinforce'); r.tap(0, .2, .5); r.tap(0, .7, .5);
    const structureGroup = r.nodes()[0], structureBody = structureGroup.querySelector('rect'), widthBefore = +structureBody.getAttribute('width');
    assert.equal(structureGroup.querySelectorAll('.map-annotation-handle').length, 2);
    e.setAnnotationMode(true); assert.equal(structureGroup.querySelectorAll('.map-annotation-handle').length, 0);
    e.zoom(2); e.setAngle(30); assert.equal(r.nodes()[0], structureGroup); assert.equal(structureGroup.querySelector('rect'), structureBody); near(+structureBody.getAttribute('width'), widthBefore * 2);
    e.fit(); r.tap(0, .4, .5); assert.equal(structureGroup.querySelectorAll('.map-annotation-handle').length, 2);
    cases.push('cached structures retain their original body while scaling and rotating, and selected endpoint handles appear and disappear correctly');

    e.clearAnnotations(); e.chooseAnnotation(drone); r.tap(0, .3, .3); r.tap(0, .7, .7);
    const orderedIds = r.nodes().map(group => group.dataset.annotationId);
    e.setAnnotationMode(true); r.tap(0, .3, .3); e.deleteAnnotation(); e.undoAnnotation();
    assert.deepEqual(r.nodes().map(group => group.dataset.annotationId), orderedIds);
    cases.push('undoing deletion restores the original SVG paint order so visual stacking remains consistent with annotation hit testing');
    await r.close(); r = null;

    const memory = api.createMemoryStore(), writes = [];
    other = await runtime({ store: { get: key => memory.get(key), put: async (key, value) => { writes.push({ key, value }); return memory.put(key, value); } } });
    e = other.engine;
    for (let i = 1; i <= 120; i++) e.setAnnotationSizePixels(i / 2);
    assert.equal(writes.length, 0); near(e.getState().annotations.sizePixels, 60);
    await wait(220); assert.equal(writes.length, 1); near(memory.snapshot()['annmap|palette'].sizeRatio, 60 / 800);
    cases.push('120 rapid size inputs immediately update visible pixels but coalesce into one palette write after the 150ms quiet interval');

    writes.length = 0;
    for (let i = 1; i <= 50; i++) e.setAnnotationSizePixels(i + 60);
    await e.flushAnnotations(); assert.equal(writes.length, 1); near(memory.snapshot()['annmap|palette'].sizeRatio, 110 / 800);
    await wait(180); assert.equal(writes.length, 1);
    e.setAnnotationSizePixels(33.125); await e.endAnnotationSession(); near(memory.snapshot()['annmap|palette'].sizeRatio, 33.125 / 800);
    cases.push('flush and leaving an annotation session force the latest fractional size to disk immediately and cancel the pending debounce timer');
    await other.close(); other = null;

    const queued = api.createMemoryStore(), values = []; let release;
    other = await runtime({ store: { get: key => queued.get(key), put: async (key, value) => { if (key.endsWith('|palette')) { values.push(value.sizeRatio); if (values.length === 1) await new Promise(resolve => release = resolve); } return queued.put(key, value); } } });
    e = other.engine; e.setAnnotationSizePixels(50); await wait(180); assert.ok(release);
    for (let i = 51; i <= 90; i++) e.setAnnotationSizePixels(i);
    const pending = e.flushAnnotations(); await immediate(); release(); await pending;
    assert.equal(values.length, 2); near(values[0], 50 / 800); near(values[1], 90 / 800); near(queued.snapshot()['annmap|palette'].sizeRatio, 90 / 800);
    cases.push('a delayed older palette write cannot mark later slider changes saved or overwrite the final newest size');
    await other.close(); other = null;

    const failed = api.createMemoryStore(); let rejectWrites = true;
    other = await runtime({ store: { get: key => failed.get(key), put: (key, value) => rejectWrites ? Promise.reject(new Error('quota')) : failed.put(key, value) } });
    e = other.engine; e.setAnnotationSizePixels(42.5);
    await assert.rejects(e.flushAnnotations(), /保存/); assert.match(e.getState().annotations.error, /保存失败/); near(e.getState().annotations.sizePixels, 42.5);
    rejectWrites = false; await e.flushAnnotations(); assert.equal(e.getState().annotations.error, ''); near(failed.snapshot()['annmap|palette'].sizeRatio, 42.5 / 800);
    cases.push('coalesced palette write failure retains the current size and an actionable error; retry saves the exact final size and clears the error');
    await other.close(); other = null;

    const destroyed = api.createMemoryStore();
    other = await runtime({ store: destroyed }); other.engine.setAnnotationSizePixels(19.875); other.engine.destroy();
    await immediate(); await immediate(); near(destroyed.snapshot()['annmap|palette'].sizeRatio, 19.875 / 800);
    other.win.close(); other = null;
    cases.push('destroying the engine flushes a size changed during the debounce interval before storage is closed');

    const report = { pass: true, scope: 'Node/JSDOM executes shipped annotation engine, gestures and SVG renderer with injected in-memory stores and stubbed viewport geometry. No browser, emulator or Android device was used.', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-v8-annotation-regression.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally { if (r) await r.close(); if (other) await other.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
