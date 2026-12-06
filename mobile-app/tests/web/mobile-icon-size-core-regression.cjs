const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const annotations = require('../mobile-app/web/map-annotations.js');
const cases = [];
const box = [100, 200, 1000, 500];
const drone = 'equipment-attack-drone';
const close = (a, b, detail) => assert.ok(Math.abs(a - b) <= Math.max(1, Math.abs(a), Math.abs(b)) * 1e-10, `${detail || ''}: ${a} != ${b}`);
const body = (r, side = 0, index = 0) => r.nodes(side)[index].querySelector('rect');
const width = (r, side = 0, index = 0) => +body(r, side, index).getAttribute('width');
const extent = (r, snapshot) => +r.win.MobileMapAnnotations.renderExport(snapshot, r.doc, box).querySelector('rect').getAttribute('width');
const oldRecord = { id: 'saved1', itemId: drone, x: .5, y: .5, owner: 'op-brava', controllerSide: 'attack', condition: 'normal', source: '', note: '', access: 'none', size: 'large' };

async function run() {
  let r = await runtime();
  let other;
  try {
    let e = r.engine;
    e.chooseAnnotation(drone); r.tap(0, .5, .5);
    const base = width(r), outline = +body(r).getAttribute('stroke-width');
    close(base, 25, 'initial default is 25 CSS pixels, then stays map-relative');
    e.zoom(.4); close(width(r), base * .4); assert.ok(width(r) < 20);
    close(+body(r).getAttribute('stroke-width'), outline * .4, 'outline scales with body');
    close(e.getState().annotations.sizePixels, width(r));
    e.zoom(50); close(width(r), base * 20); assert.ok(width(r) > 40);
    close(e.getState().annotations.selectedRecord.sizePixels, width(r));
    cases.push('selected point symbols, borders and reported CSS pixels shrink below 20px and enlarge above 40px in exact proportion to map zoom');

    e.fit(); e.zoom(2);
    assert.equal(e.setAnnotationSizePixels(17.3), true);
    close(width(r), 17.3); close(e.getState().annotations.sizePixels, 17.3);
    const ratio = e.getState().annotations.sizeRatio;
    e.zoom(.5); close(width(r), 8.65); close(e.getState().annotations.sizeRatio, ratio);
    e.zoom(2); close(width(r), 17.3);
    assert.equal(e.setAnnotationSizePixels(.5), true); close(width(r), .5);
    e.zoom(.2); close(width(r), .1);
    assert.equal(e.setAnnotationSizePixels(300), true); close(width(r), 300);
    e.zoom(50); close(width(r), 15000);
    cases.push('a dragged pixel value converts once through current fit and zoom, fractional and large sizes remain representable, and later zoom never feeds back into the stored ratio');

    e.fit(); e.setAnnotationSizePixels(30); e.setAnnotationPlacementSizePixels(18);
    e.chooseAnnotation(drone); r.tap(0, .75, .7);
    close(width(r, 0, 0), 30); close(width(r, 0, 1), 18);
    const worldSize = extent(r, await e.getAnnotationFloorSnapshot(1));
    e.setSplit(true); e.setFloors(1, 1); await e.flushAnnotations();
    close(width(r, 0, 0), 15); close(width(r, 1, 0), 15);
    e.setAnnotationMode(true); r.tap(0, .75, .7); e.setAnnotationSizePixels(24);
    close(width(r, 0, 0), 15); close(width(r, 0, 1), 24); close(width(r, 1, 0), 15); close(width(r, 1, 1), 24);
    e.setFloors(2, 1); await e.flushAnnotations(); e.setAnnotationPlacementSizePixels(12); e.chooseAnnotation(drone); r.tap(0, .5, .5);
    close(width(r, 0), 12); close(width(r, 1), 15);
    assert.notEqual(extent(r, await e.getAnnotationFloorSnapshot(2)), extent(r, await e.getAnnotationFloorSnapshot(1)));
    close(extent(r, await e.getAnnotationFloorSnapshot(1)), worldSize);
    cases.push('selected instance size changes only that record and its same-floor counterpart; placement defaults and other floors remain independent');

    e.setSplit(false); e.setFloors(1, 2); e.fit(); await e.flushAnnotations();
    e.setAnnotationMode(true); r.tap(0, .5, .5);
    const before = width(r), snapshotBefore = await e.getAnnotationFloorSnapshot(1);
    let emitted;
    const oldOnChange = e.onChange;
    e.onChange = state => { oldOnChange(state); emitted = state.annotations.sizePixels; };
    const originalRect = r.left.getBoundingClientRect;
    r.left.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200 });
    r.win.dispatchEvent(new r.win.Event('resize'));
    close(width(r), before / 2); close(emitted, before / 2);
    close((await e.getAnnotationFloorSnapshot(1)).sizeRatio, snapshotBefore.sizeRatio);
    r.left.getBoundingClientRect = originalRect; r.win.dispatchEvent(new r.win.Event('resize'));
    cases.push('viewport resizing emits updated visible pixels without rewriting the normalized map preference');

    const snapshot = await e.getAnnotationFloorSnapshot(1), exportWidth = extent(r, snapshot);
    const worldRatio = snapshot.records[0].sizeRatio;
    e.zoom(3); e.setAngle(43); const after = await e.getAnnotationFloorSnapshot(1);
    close(after.records[0].sizeRatio, worldRatio); close(extent(r, after), exportWidth);
    close(width(r), exportWidth * .8 * 3);
    assert.equal(r.nodes()[0].hasAttribute('transform'), false);
    const render4k = exportWidth * 4096 / 1000, render6k = exportWidth * 6144 / 1000;
    close(render6k / render4k, 1.5);
    cases.push('export vector dimensions use the same world extent as on-screen icons and remain independent of current zoom, rotation, viewport, and chosen raster output resolution');

    e.fit(); e.setAnnotationMode(true); e.chooseAnnotation('structure-reinforce');
    r.tap(0, .25, .4); r.tap(0, .65, .4);
    const structureId = e.getState().annotations.selectedRecord.id;
    const structureNode = () => r.doc.querySelector(`[data-annotation-id="${structureId}"] rect`);
    const structureHeight = +structureNode().getAttribute('height');
    e.setAnnotationSizePixels(37); close(+structureNode().getAttribute('height'), structureHeight);
    const structureSnapshot = (await e.getAnnotationFloorSnapshot(1)).records.find(item => item.id === structureId);
    e.zoom(.5); close(+structureNode().getAttribute('height'), structureHeight * .5);
    const structureAgain = (await e.getAnnotationFloorSnapshot(1)).records.find(item => item.id === structureId);
    assert.deepEqual(structureAgain, structureSnapshot);
    cases.push('reinforced wall endpoint length, thickness, and map orientation keep their geometric scaling and are unaffected by the ordinary-icon pixel slider');

    for (const legacy of ['small', 'medium', 'large']) {
      const store = annotations.createMemoryStore({ 'annmap|floor|1': { version: 1, records: [oldRecord] }, 'annmap|palette': { version: 1, colors: { 'op-brava': '#123abc' }, size: legacy } });
      other = await runtime({ store });
      const pal = store.snapshot()['annmap|palette'];
      assert.equal(pal.version, 2); close(pal.sizeRatio, ({ small: 23, medium: 28, large: 34 }[legacy]) / 1280);
      assert.equal(pal.colors['op-brava'], '#123abc');
      const floorData = store.snapshot()['annmap|floor|1']; assert.equal(floorData.version, 2); const migrated = { ...floorData.records[0] }; close(migrated.sizeRatio, pal.sizeRatio); delete migrated.sizeRatio; assert.deepEqual(migrated, oldRecord);
      close(width(other), pal.sizeRatio * 1000 * .8);
      close(extent(other, await other.engine.getAnnotationFloorSnapshot(1)), pal.sizeRatio * 1000);
      await other.close(); other = null;
    }
    cases.push('each v6 S/M/L palette migrates automatically to a version-2 map-relative preference while preserving colors and every saved annotation, with old export proportions intact');

    const factory = new IDBFactory();
    other = await runtime({ factory });
    other.engine.chooseAnnotation(drone); other.tap(0, .5, .5); other.engine.zoom(2); other.engine.setAnnotationSizePixels(19.125);
    const persisted = other.engine.getState().annotations.sizeRatio;
    await other.engine.endAnnotationSession(); await other.close();
    other = await runtime({ factory });
    close((await other.engine.getAnnotationFloorSnapshot(1)).records[0].sizeRatio, persisted); close(width(other), 19.125 / 2);
    assert.equal(other.engine.getState().annotations.canUndo, false);
    await other.load('othermap'); close(other.engine.getState().annotations.placementSizePixels, 25);
    other.engine.setAnnotationSizePixels(48);
    await other.load(); close((await other.engine.getAnnotationFloorSnapshot(1)).records[0].sizeRatio, persisted); close(width(other), 19.125 / 2);
    await other.close(); other = null;
    cases.push('real IndexedDB restores fractional normalized sizes after app restart and independently per map, without restoring transient history or screen pixel values from the old zoom');

    const memory = annotations.createMemoryStore(); let fail = true;
    other = await runtime({ store: { get: key => memory.get(key), put: (key, value) => fail ? Promise.reject(new Error('quota')) : memory.put(key, value) } });
    other.engine.chooseAnnotation(drone); other.tap(0, .5, .5); other.engine.setAnnotationSizePixels(47);
    await assert.rejects(other.engine.flushAnnotations(), /保存/); close(width(other), 47);
    await assert.rejects(other.engine.getAnnotationFloorSnapshot(1), /保存/);
    fail = false; await other.engine.flushAnnotations();
    close(memory.snapshot()['annmap|floor|1'].records[0].sizeRatio, 47 / 800);
    assert.equal(other.engine.getState().annotations.error, '');
    await other.close(); other = null;
    cases.push('failed size writes preserve the current visible size and expose an error; export refuses unsaved data and a retry persists the same ratio');

    const corrupt = annotations.createMemoryStore({ 'annmap|palette': { version: 2, colors: {}, sizeRatio: -3 } });
    other = await runtime({ store: corrupt, allowError: true });
    assert.equal(other.engine.getState().annotations.ready, false); assert.match(other.engine.getState().annotations.error, /校验失败/);
    await assert.rejects(other.engine.getAnnotationFloorSnapshot(1));
    assert.equal(corrupt.snapshot()['annmap|palette'].sizeRatio, -3);
    await corrupt.put('annmap|palette', { version: 2, colors: {}, sizeRatio: .031 });
    other.engine.setAnnotationMode(true); await other.engine.flushAnnotations();
    close(other.engine.getState().annotations.sizeRatio, .031);
    await other.close(); other = null;
    cases.push('corrupt normalized-size documents fail closed without overwriting the saved palette and can be reloaded after repair');

    e.fit(); e.setAnnotationMode(true); r.tap(0, .5, .5); e.setAnnotationSizePixels(31.25); await e.flushAnnotations();
    const validRatio = e.getState().annotations.sizeRatio;
    for (const bad of [0, -1, NaN, Infinity, -Infinity, '', null]) assert.equal(e.setAnnotationSizePixels(bad), false);
    close(e.getState().annotations.sizeRatio, validRatio);
    close(e.getState().annotations.sizePixels, 31.25);
    cases.push('invalid slider inputs are rejected without clamping or changing a valid size');

    const report = { pass: true, scope: 'Node/JSDOM executes shipped annotation module, engine and gestures with stubbed geometry; fake-indexeddb exercises persistent storage. No browser visual QA or Android device test.', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-icon-size-core-regression.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify(report, null, 2));
  } finally { await r.close(); if (other) await other.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
