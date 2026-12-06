const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const annotations = require('../mobile-app/web/map-annotations.js');
const cases = [];
const drone = 'equipment-attack-drone', box = [100, 200, 1000, 500];
const near = (a, b, message = '') => assert.ok(Math.abs(a - b) < Math.max(1, Math.abs(a), Math.abs(b)) * 1e-10, `${message}: ${a} != ${b}`);
const width = (r, index = 0, pane = 0) => +r.nodes(pane)[index].querySelector('rect').getAttribute('width');
const ratios = snapshot => snapshot.records.map(item => item.sizeRatio);
const legacy = { id: 'saved1', itemId: drone, x: .25, y: .3, owner: 'op-brava', controllerSide: 'defense', condition: 'jammed', source: 'Mozzie', note: 'v8 note', access: 'attack', size: 'small' };
async function idb(factory, method, key, value) {
  const db = await new Promise((resolve, reject) => { const req = factory.open('r6calls-mobile-annotations', 1); req.onupgradeneeded = () => req.result.createObjectStore('records'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  try { return await new Promise((resolve, reject) => { const tx = db.transaction('records', method === 'get' ? 'readonly' : 'readwrite'); const store = tx.objectStore('records'); const req = method === 'get' ? store.get(key) : store.put(value, key); let result; req.onsuccess = () => result = req.result; tx.oncomplete = () => resolve(result); tx.onabort = tx.onerror = () => reject(tx.error); }); }
  finally { db.close(); }
}
async function run() {
  let r, other;
  try {
    r = await runtime(); const e = r.engine, core = e._annotations;
    e.setAnnotationPlacementSizePixels(20); e.chooseAnnotation(drone, { owner: 'op-brava' }); r.tap(0, .25, .3);
    const a = e.getState().annotations.selectedRecord.id;
    e.setAnnotationSizePixels(55); near(width(r), 55); near(e.getState().annotations.placementSizePixels, 20);
    e.setAnnotationPlacementSizePixels(32); near(width(r), 55); near(e.getState().annotations.sizePixels, 55);
    e.chooseAnnotation(drone); r.tap(0, .75, .7); const b = e.getState().annotations.selectedRecord.id;
    near(width(r, 0), 55); near(width(r, 1), 32);
    e.setAnnotationSizePixels(14); near(width(r, 0), 55); near(width(r, 1), 14);
    e.setAnnotationSize('large'); near(width(r, 0), 55); near(width(r, 1), 14);
    near(e.getState().annotations.placementSizeRatio, 34 / 1280);
    cases.push('placed A and B retain independent sizes; selected-instance edits and next-placement defaults never resize each other; legacy SML changes only the next default');

    e.setAnnotationMode(false); const state = JSON.stringify(e.getState().annotations);
    assert.equal(core.hitAt(0, { x: .25, y: .3 }), true); assert.equal(core.hitAt(0, { x: .5, y: .1 }), false);
    assert.equal(JSON.stringify(e.getState().annotations), state);
    assert.equal(core.selectAt(0, { x: .25, y: .3 }), true); assert.equal(e.getState().annotations.mode, 'edit'); assert.equal(e.getState().annotations.selectedRecord.id, a);
    near(e.getState().annotations.sizePixels, 55); near(e.getState().annotations.selectedRecord.sizeRatio, 55 / 800);
    assert.equal(core.selectAt(0, { x: .5, y: .1 }), false); assert.equal(e.getState().annotations.selectedRecord.id, a);
    cases.push('read-only hit candidates leave edit modes and selection untouched; selectAt activates a specific off-mode icon and exposes its own current pixels and ratio');

    const ratioA = e.getState().annotations.sizeRatio;
    const originalNode = r.nodes()[0], originalBody = originalNode.querySelector('rect');
    e.zoom(.4); near(width(r), 22); near(width(r, 1), 5.6); near(e.getState().annotations.sizeRatio, ratioA);
    near(e.getState().annotations.sizePixels, 22); assert.equal(r.nodes()[0], originalNode); assert.equal(r.nodes()[0].querySelector('rect'), originalBody);
    e.setAnnotationSizePixels(11); near(width(r), 11); near(width(r, 1), 5.6); e.fit(); near(width(r), 27.5); near(width(r, 1), 14);
    e.setSplit(true); e.setFloors(1, 1); await e.flushAnnotations();
    near(width(r, 0, 0), 13.75); near(width(r, 0, 1), 13.75); near(width(r, 1, 1), 7);
    core.selectAt(1, { x: .75, y: .7 }); e.setAnnotationSizePixels(21);
    near(width(r, 1, 0), 21); near(width(r, 1, 1), 21); near(width(r, 0, 0), 13.75);
    cases.push('per-instance dimensions scale strictly with zoom and split fit, same-floor windows share each instance, and view movement reuses existing SVG nodes');

    e.updateAnnotation({ note: 'preserve edited note', condition: 'destroyed' });
    e.setAnnotationSizePixels(22); e.setAnnotationSizePixels(23); e.setAnnotationSizePixels(24);
    near(width(r, 1), 24); e.undoAnnotation(); near(width(r, 1), 21);
    assert.equal(e.getState().annotations.selectedRecord.note, 'preserve edited note'); assert.equal(e.getState().annotations.selectedRecord.condition, 'destroyed');
    e.redoAnnotation(); near(width(r, 1), 24); near(width(r, 0), 13.75);
    e.undoAnnotation(); e.undoAnnotation(); assert.equal(e.getState().annotations.selectedRecord.note, ''); assert.equal(e.getState().annotations.selectedRecord.condition, 'normal'); near(width(r, 1), 21);
    e.redoAnnotation(); e.redoAnnotation(); near(width(r, 1), 24);
    e.setAnnotationSizePixels(25); e.undoAnnotation(); near(width(r, 1), 24);
    cases.push('rapid slider inputs coalesce into one resize undo entry, while undo and redo preserve unrelated attributes and other instances');

    e.setFloors(2, 1); await e.flushAnnotations(); e.chooseAnnotation(drone); r.tap(0, .4, .5); e.setAnnotationSizePixels(9);
    near(width(r, 0, 0), 9); near(width(r, 1, 1), 24); near(width(r, 0, 1), 13.75);
    const floor2 = await e.getAnnotationFloorSnapshot(2); near(floor2.records[0].sizeRatio, 9 / 400);
    e.swapFloors(); near(width(r, 1, 0), 24); near(width(r, 0, 1), 9);
    cases.push('different floor instances keep independent sizes and swapping view positions moves those exact floor records instead of copying window defaults');

    e.setSplit(false); e.setFloors(1, 2); e.fit(); await e.flushAnnotations();
    const exported = await e.getAnnotationFloorSnapshot(1), saved = ratios(exported);
    const render = snap => r.win.MobileMapAnnotations.renderExport(snap, r.doc, box);
    const exportWidths = [...render(exported).querySelectorAll('.map-annotation > rect:first-child')].map(node => +node.getAttribute('width'));
    near(exportWidths[0], 27.5 / .8); near(exportWidths[1], 48 / .8);
    e.zoom(3); e.setAngle(43); const afterZoom = await e.getAnnotationFloorSnapshot(1);
    assert.deepEqual(ratios(afterZoom), saved); assert.deepEqual([...render(afterZoom).querySelectorAll('.map-annotation > rect:first-child')].map(node => +node.getAttribute('width')), exportWidths);
    for (let i = 0; i < exportWidths.length; i++) { near(exportWidths[i] * 4096 / 1000, saved[i] * 4096); near(exportWidths[i] * 6144 / 1000, saved[i] * 6144); }
    const oldSnapshot = { version: 1, records: [legacy], ownerColors: {}, sizeRatio: .065, coordinateSpace: box };
    near(+render(oldSnapshot).querySelector('rect').getAttribute('width'), 65);
    oldSnapshot.records[0] = { ...legacy, sizeRatio: .023 }; near(+render(oldSnapshot).querySelector('rect').getAttribute('width'), 23);
    cases.push('full-floor 4K and 6K vector dimensions use each instance world size independently of zoom or rotation, while old snapshots retain the palette fallback and explicit instance values take precedence');

    const factory = new IDBFactory();
    await idb(factory, 'put', 'annmap|palette', { version: 2, colors: { 'op-brava': '#123abc' }, size: 'small', sizeRatio: .08125 });
    await idb(factory, 'put', 'annmap|floor|1', { version: 1, records: [legacy, { ...legacy, id: 'saved2', x: .7, y: .7, sizeRatio: .017 }] });
    await idb(factory, 'put', 'annmap|floor|3', { version: 1, records: [{ ...legacy, id: 'hidden' }] });
    other = await runtime({ factory });
    const migrated = await idb(factory, 'get', 'annmap|floor|1'); assert.equal(migrated.version, 2);
    near(migrated.records[0].sizeRatio, .08125); near(migrated.records[1].sizeRatio, .017);
    assert.deepEqual({ ...migrated.records[0], sizeRatio: undefined }, { ...legacy, sizeRatio: undefined }); near(width(other), 65);
    assert.equal(other.engine.getState().annotations.ownerColors['op-brava'], '#123abc');
    other.engine.setAnnotationPlacementSizePixels(12); await other.engine.flushAnnotations();
    assert.equal((await idb(factory, 'get', 'annmap|floor|3')).version, 1);
    await other.close(); other = await runtime({ factory });
    const hidden = await other.engine.getAnnotationFloorSnapshot(3); near(hidden.records[0].sizeRatio, .08125);
    assert.equal((await idb(factory, 'get', 'annmap|floor|3')).version, 2);
    near(other.engine.getState().annotations.placementSizePixels, 12); near(width(other), 65);
    other.engine._annotations.selectAt(0, { x: .25, y: .3 }); other.engine.setAnnotationSizePixels(17.125); await other.close(); other = await runtime({ factory });
    near(width(other), 17.125); near(width(other, 1), .017 * 800); assert.equal(other.engine.getState().annotations.canUndo, false);
    await other.close(); other = null;
    cases.push('real IndexedDB upgrades v8 records to version 2 using its actual fractional palette ratio, preserves attributes and colors, protects unvisited floors after default changes and restart, and restores individual sizes without history');

    for (const version of [1, 2]) {
      const store = annotations.createMemoryStore({ 'annmap|floor|1': { version, records: [{ ...legacy, sizeRatio: -2 }] }, 'annmap|palette': { version: 2, colors: {}, sizeRatio: .04 } });
      other = await runtime({ store, allowError: true }); assert.equal(other.engine.getState().annotations.ready, false); await assert.rejects(other.engine.getAnnotationFloorSnapshot(1));
      assert.equal(store.snapshot()['annmap|floor|1'].records[0].sizeRatio, -2); await other.close(); other = null;
    }
    const missing = annotations.createMemoryStore({ 'annmap|floor|1': { version: 2, records: [legacy] } });
    other = await runtime({ store: missing, allowError: true }); await assert.rejects(other.engine.flushAnnotations()); assert.equal('sizeRatio' in missing.snapshot()['annmap|floor|1'].records[0], false); await other.close(); other = null;
    const paletteBad = annotations.createMemoryStore({ 'annmap|floor|1': { version: 1, records: [legacy] }, 'annmap|palette': { version: 2, colors: {}, sizeRatio: NaN } });
    other = await runtime({ store: paletteBad, allowError: true }); await assert.rejects(other.engine.flushAnnotations()); assert.equal(paletteBad.snapshot()['annmap|floor|1'].version, 1); await other.close(); other = null;
    cases.push('invalid or missing version-2 instance sizes and corrupt legacy palettes fail closed without replacing saved records or migration source data');

    const memory = annotations.createMemoryStore(); let failing = false, count = 0;
    other = await runtime({ store: { get: key => memory.get(key), put: (key, value) => { count++; return failing ? Promise.reject(new Error('quota')) : memory.put(key, value); } } });
    other.engine.chooseAnnotation(drone); other.tap(0, .25, .3); other.engine.chooseAnnotation(drone); other.tap(0, .75, .7); await other.engine.flushAnnotations();
    const stableA = (await other.engine.getAnnotationFloorSnapshot(1)).records[0].sizeRatio;
    failing = true; other.engine.setAnnotationSizePixels(37); await assert.rejects(other.engine.flushAnnotations(), /保存/);
    near(width(other, 1), 37); near((await memory.get('annmap|floor|1')).records[0].sizeRatio, stableA); assert.match(other.engine.getState().annotations.error, /保存失败/);
    await assert.rejects(other.engine.getAnnotationFloorSnapshot(1));
    failing = false; await other.engine.flushAnnotations(); near(memory.snapshot()['annmap|floor|1'].records[1].sizeRatio, 37 / 800);
    near(memory.snapshot()['annmap|floor|1'].records[0].sizeRatio, stableA);
    const beforeWrites = count; other.engine.setAnnotationSizePixels(38); other.engine.setAnnotationSizePixels(39); other.engine.setAnnotationSizePixels(40);
    await new Promise(resolve => setTimeout(resolve, 220)); assert.equal(count - beforeWrites, 1); await other.engine.flushAnnotations();
    assert.equal(other.engine.getState().annotations.error, ''); await other.close(); other = null;
    cases.push('failed instance saves keep both visible draft and unrelated records, block incomplete exports and retry correctly; continuous slider input batches persistence');

    e.fit(); core.selectAt(0, { x: .25, y: .3 }); const valid = e.getState().annotations.sizeRatio;
    for (const bad of [0, -1, NaN, Infinity, -Infinity, '', null]) assert.equal(e.setAnnotationSizePixels(bad), false);
    near(e.getState().annotations.sizeRatio, valid);
    assert.equal(e.updateAnnotation({ sizeRatio: 0 }), false); near(e.getState().annotations.sizeRatio, valid);
    assert.equal(e.getState().annotations.selectedRecord.id, a); assert.notEqual(a, b);
    cases.push('invalid slider and attribute size inputs reject without clamping, changing another icon or losing the selected instance');

    const report = { pass: true, scope: 'Node/JSDOM shipped engine and annotation module, simulated geometry and real fake-indexeddb transactions; no browser or Android device test.', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-v9-sizes-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { if (r) await r.close(); if (other) await other.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
