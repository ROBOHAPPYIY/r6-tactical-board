const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [];
function near(actual, expected) { assert.ok(Math.abs(actual - expected) <= Math.max(1, Math.abs(expected)) * 1e-9, `${actual} != ${expected}`); }
async function run() {
  let env = await runtime();
  const width = () => +env.byId('map-left').querySelector('.map-annotation rect').getAttribute('width');
  const exportedWidth = frame => +new env.win.DOMParser().parseFromString(frame.svg, 'image/svg+xml').querySelector('[data-export-layer="annotations"] .map-annotation rect').getAttribute('width');
  const setSlider = pixels => { const input = env.byId('annotation-property-size'); input.value = String(pixels); input.dispatchEvent(new env.win.Event('input', { bubbles: true })); };
  try {
    let engine = env.engine;
    engine.setSplit(true); engine.setFloors(1, 1); await engine.flushAnnotations();
    engine.chooseAnnotation('equipment-attack-drone', { owner: 'op-brava' }); env.stroke('left', [[200, 180]]);
    const id = engine.getState().annotations.selectedRecord.id;
    env.click('annotation-properties'); setSlider(30);
    near(width(), 30); near(engine.getState().annotations.sizePixels, 30);
    const initialRatio = engine.getState().annotations.sizeRatio;
    const first = await env.win.MobileMapExport.composeFloor(engine, 1, { longEdge: 4096 });
    near(exportedWidth(first), initialRatio * Math.max(...first.viewBox.slice(2)));
    cases.push('the shipped property slider changes the actual selected Bank icon and whole-floor export uses the same saved map-relative size');

    engine.zoom(.4); engine.setAngle(53);
    near(width(), 12); near(+env.byId('annotation-property-size').value, 12);
    const zoomed = await env.win.MobileMapExport.composeFloor(engine, 1, { longEdge: 4096 });
    assert.equal(zoomed.svg, first.svg); assert.equal(engine.getState().annotations.selectedRecord.id, id);
    cases.push('a selected icon and pixel slider shrink together below 20 pixels while export remains identical after zoom and rotation');

    setSlider(18); const editedRatio = engine.getState().annotations.sizeRatio;
    near(editedRatio, initialRatio * 1.5); near(width(), 18);
    const adjusted = await env.win.MobileMapExport.composeFloor(engine, 1, { longEdge: 4096 });
    near(exportedWidth(adjusted), exportedWidth(first) * 1.5);
    engine.fit(); near(width(), 45);
    assert.equal(engine.getState().annotations.sizeRatio, editedRatio);
    cases.push('editing pixels at reduced zoom converts back to map units once, and returning to fit or exporting retains that edit without rebasing');

    const hi = await env.win.MobileMapExport.composeFloor(engine, 1, { longEdge: 6144 });
    const screenPixelsAt4K = exportedWidth(adjusted) * adjusted.width / adjusted.viewBox[2];
    const screenPixelsAt6K = exportedWidth(hi) * hi.width / hi.viewBox[2];
    near(screenPixelsAt6K / screenPixelsAt4K, 1.5);
    engine.swapFloors(); engine.setSplit(false); engine.setSplit(true); await engine.flushAnnotations();
    assert.equal(engine.getState().annotations.sizeRatio, editedRatio);
    near(width(), engine.getState().annotations.sizePixels);
    near(+env.byId('map-right').querySelector('.map-annotation rect').getAttribute('width'), width());
    cases.push('4K and 6K output preserve instance proportions, and repeated same-floor swaps and view-mode changes retain the same record size');

    await env.choose('house'); await engine.flushAnnotations();
    assert.notEqual(engine.getState().annotations.sizeRatio, editedRatio);
    await env.choose('bank'); await engine.flushAnnotations();
    assert.equal((await engine.getAnnotationFloorSnapshot(1)).records[0].sizeRatio, editedRatio);
    assert.equal((await engine.getAnnotationFloorSnapshot(1)).records[0].id, id);
    cases.push('changing maps restores each map size separately and preserves existing icon identity and attributes');

    await engine.endAnnotationSession(); const saved = env.storage(); assert.deepEqual(env.errors, []);
    engine.destroy(); env.win.close(); env = await runtime(saved); engine = env.engine; await engine.flushAnnotations();
    near((await engine.getAnnotationFloorSnapshot(1)).records[0].sizeRatio, editedRatio);
    const restarted = await env.win.MobileMapExport.composeFloor(engine, 1, { longEdge: 4096 });
    near(exportedWidth(restarted), exportedWidth(adjusted)); assert.equal(engine.getState().annotations.canUndo, false);
    assert.deepEqual(env.errors, []);
    cases.push('a fresh app instance restores the exact pixel-slider size from IndexedDB and exports the same map-space symbol width without session undo history');
    const result = { pass: true, scope: 'Shipped full UI/engine, real Bank SVG composition and fake IndexedDB in JSDOM; no actual browser, WebView or phone test', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-icon-size-export-regression.json'), JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result, null, 2));
  } finally { env.engine.destroy(); env.win.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
