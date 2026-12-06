const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [];
function near(actual, expected, label) { assert.ok(Math.abs(actual - expected) <= Math.max(1e-7, Math.abs(expected) * 1e-7), `${label}: ${actual} != ${expected}`); }
async function run() {
  const env = await runtime(), { win, doc, engine, byId, click, until } = env;
  let sizeCalls = 0;
  try {
    await until(() => engine.getState().annotations.ready);
    assert.equal(typeof engine.setAnnotationSizePixels, 'function');
    const style = doc.createElement('style'); style.textContent = fs.readFileSync(path.join(__dirname, '../mobile-app/web/mobile.css'), 'utf8'); doc.head.appendChild(style);
    const oldBounds = win.HTMLElement.prototype.getBoundingClientRect;
    win.HTMLElement.prototype.getBoundingClientRect = function () {
      if (['map-stage','map-left','map-right'].includes(this.id)) {
        const fullWidth = byId('app').classList.contains('annotations-panel-open') ? 360 : 680, split = !byId('right-pane').hidden, paneWidth = split ? fullWidth / 2 : fullWidth;
        return { left: this.id === 'map-right' ? paneWidth : 0, top: 48, width: this.id === 'map-stage' ? fullWidth : this.id === 'map-right' && !split ? 0 : paneWidth, height: this.id === 'map-right' && !split ? 0 : 264 };
      }
      return oldBounds.call(this);
    };
    // Exercise the shipped synchronous resize method when the side region opens;
    // unlike fixed JSDOM bounds, these dimensions force the map fit to change.
    assert.equal(typeof engine.resize, 'function');
    const original = engine.setAnnotationSizePixels;
    engine.setAnnotationSizePixels = function (value) { sizeCalls++; return original.call(this, value); };
    const originalPlacement = engine.setAnnotationPlacementSizePixels;
    engine.setAnnotationPlacementSizePixels = function (value) { sizeCalls++; return originalPlacement.call(this, value); };
    const tool = () => engine.getState().annotations;
    const range = id => byId(id || 'annotation-property-size');
    const input = (id, value) => { const control = byId(id); control.value = String(value); control.dispatchEvent(new win.Event('input', { bubbles: true })); };
    const currentWidth = () => Number(doc.querySelector('#map-left .map-annotation > rect').getAttribute('width'));
    function synced() {
      for (const id of ['annotation-size','annotation-property-size']) {
        const control = range(id), pixels = id === 'annotation-size' ? tool().placementSizePixels : tool().selectedRecord ? tool().selectedRecord.sizePixels : tool().sizePixels;
        near(Number(control.value), pixels, id);
        assert.ok(Number(control.min) <= pixels && Number(control.max) >= pixels);
        assert.match(byId(id + '-value').textContent, /\d+(\.\d+)? px/);
        near(parseFloat(byId(id + '-value').textContent), pixels, id + ' readable pixel value');
        assert.match(control.getAttribute('aria-valuetext'), /当前屏幕大小/);
      }
    }
    // Outputs intentionally round for legibility; these checks use exact .5/.25 values below.
    click('marker-button');
    for (const id of ['annotation-size','annotation-property-size']) {
      assert.equal(range(id).type, 'range'); assert.equal(range(id).step, 'any');
      assert.equal(byId(id + '-value').getAttribute('for'), id);
      assert.match(range(id).getAttribute('aria-label'), /(?:本次放置|所选图标)大小.*屏幕像素/);
    }
    assert.equal(doc.querySelector('#annotation-library select#annotation-size'), null);
    assert.equal(byId('map-stage').contains(byId('annotations-panel')), false);
    assert.ok(parseFloat(win.getComputedStyle(range()).minHeight) >= 44);
    cases.push('library and properties replace S/M/L with pixel range controls and accessible outputs, keep 44px controls in the existing side panel, and add no map overlay');

    input('annotation-size', 32.5);
    near(tool().sizePixels, 32.5, 'library pixel input'); synced(); assert.equal(sizeCalls, 1);
    doc.querySelector('#annotation-tabs [data-category="operator"]').click();
    doc.querySelector('#annotation-sides [data-side="attack"]').click();
    const ash = win.MobileAnnotationCatalog.items.find(item => item.kind === 'operator' && item.operatorId === 'op-ash');
    doc.querySelector('#annotation-items [data-item-id="' + ash.id + '"]').click();
    env.stroke('left', [[350, 180]]);
    assert.ok(tool().selectedRecord); near(currentWidth(), tool().sizePixels, 'placed icon pixel extent after panel close'); assert.equal(sizeCalls, 1);
    cases.push('dragging the library slider immediately changes the actual map icon width; choosing an item preserves the numeric map size without a legacy preset reset');

    click('annotation-properties');
    assert.equal(byId('annotations-panel').hidden, false); assert.equal(byId('annotation-property-form').hidden, false);
    assert.equal(byId('map-left').getBoundingClientRect().width, 360);
    byId('annotation-note').value = '尚未保存的备注'; byId('annotation-source').value = '保留来源';
    byId('annotation-controller').value = 'defense'; byId('annotation-condition').value = 'jammed'; byId('annotation-access').value = 'both';
    byId('annotation-owner-color').value = '#22ccaa'; byId('annotation-owner-color').dispatchEvent(new win.Event('input', { bubbles: true }));
    const point = { x: tool().selectedRecord.x, y: tool().selectedRecord.y };
    input('annotation-property-size', 16.25);
    near(tool().sizePixels, 16.25, 'properties pixel input'); near(currentWidth(), 16.25, 'resized icon'); assert.equal(sizeCalls, 2);
    assert.equal(byId('annotations-panel').hidden, false); assert.equal(byId('annotation-note').value, '尚未保存的备注');
    assert.equal(byId('annotation-source').value, '保留来源'); assert.equal(byId('annotation-controller').value, 'defense');
    assert.equal(byId('annotation-condition').value, 'jammed'); assert.equal(byId('annotation-access').value, 'both'); assert.equal(byId('annotation-owner-color').value, '#22ccaa');
    near(tool().selectedRecord.x, point.x, 'unchanged map x'); near(tool().selectedRecord.y, point.y, 'unchanged map y');
    cases.push('properties input resizes immediately without submitting or closing the form, moving the icon or resetting unsaved owner/color/control/status/source/note fields');

    const ratio = tool().sizeRatio, oldScale = engine.getState().scale, oldPixels = tool().sizePixels;
    env.fire(byId('map-left'), 'pointerdown', 601, 100, 130); env.fire(byId('map-left'), 'pointerdown', 602, 300, 130);
    env.fire(byId('map-stage'), 'pointermove', 602, 200, 130);
    env.fire(byId('map-stage'), 'pointerup', 602, 200, 130); env.fire(byId('map-stage'), 'pointerup', 601, 100, 130);
    assert.ok(engine.getState().scale < oldScale);
    const afterPinch = tool().sizePixels;
    near(afterPinch, oldPixels * engine.getState().scale / oldScale, 'pinch scales pixel extent');
    near(Number(range().value), afterPinch, 'property slider follows pinch'); near(Number(range('annotation-size').value), tool().placementSizePixels, 'independent placement slider follows pinch');
    near(currentWidth(), afterPinch, 'pinch map icon width'); near(tool().sizeRatio, ratio, 'pinch keeps map anchored size'); assert.equal(sizeCalls, 2);
    assert.equal(byId('annotations-panel').hidden, false); assert.equal(byId('annotation-note').value, '尚未保存的备注'); assert.equal(byId('annotation-owner-color').value, '#22ccaa');
    cases.push('two-finger zoom remains usable while properties is open; both sliders and the rendered icon follow zoom without setter feedback or lost form edits');

    engine.setAnnotationSizePixels(0.25); const beforeZoomCalls = sizeCalls;
    near(Number(range().value), 0.25, 'subpixel slider'); assert.ok(Number(range().min) <= 0.25); assert.match(byId('annotation-property-size-value').textContent, /0\.25 px/);
    engine.zoom(20); near(Number(range().value), tool().sizePixels, 'zooming subpixel range'); assert.equal(sizeCalls, beforeZoomCalls);
    engine.setAnnotationSizePixels(320);
    near(Number(range().value), 320, 'large slider'); assert.ok(Number(range().max) >= 320); near(currentWidth(), 320, 'large icon width');
    const extendedMaximum = range().max;
    input('annotation-property-size', 288); input('annotation-property-size', 240);
    assert.equal(range().max, extendedMaximum); assert.ok(Number(range().value) < Number(range().max));
    near(tool().sizePixels, 240, 'large slider drags back smoothly');
    engine.setAnnotationSizePixels(.5); const extendedMinimum = range().min; input('annotation-property-size', 1.5);
    assert.equal(range().min, extendedMinimum); assert.ok(Number(range().value) > Number(range().min));
    engine.setAnnotationSizePixels(320);
    const savedLargeRatio = tool().sizeRatio, callsBeforeRender = sizeCalls;
    engine.zoom(.5); engine.setAngle(90); engine.fit();
    near(Number(range().value), tool().sizePixels, 'reset/rotation slider'); near(tool().sizeRatio, savedLargeRatio, 'render does not persist zoom as a new size'); assert.equal(sizeCalls, callsBeforeRender);
    cases.push('subpixel and >300px widths extend stable slider endpoints, dragging back from extremes never shrinks the track or jumps the thumb, and render/rotate/fit never feeds pixels back into stored map size');

    input('annotation-property-size', 24.5);
    const callsBeforeSave = sizeCalls;
    byId('annotation-property-form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(byId('annotations-panel').hidden, true); assert.equal(sizeCalls, callsBeforeSave);
    assert.equal(tool().selectedRecord.note, '尚未保存的备注'); assert.equal(tool().selectedRecord.source, '保留来源'); assert.equal(tool().selectedRecord.controllerSide, 'defense');
    const snapshot = await engine.getAnnotationFloorSnapshot(engine.getState().leftFloor);
    assert.equal(snapshot.ownerColors['op-ash'], '#22ccaa'); near(snapshot.records.find(record => record.id === tool().selectedRecord.id).sizeRatio, tool().sizeRatio, 'saved numeric instance size');
    cases.push('saving remaining properties keeps the already-applied size and owner color, and never performs an extra preset/size setter after slider editing');

    click('annotation-choose'); doc.querySelector('#annotation-tabs [data-category="equipment"]').click(); doc.querySelector('#annotation-sides [data-side="defense"]').click();
    doc.querySelector('#annotation-items [data-item-id="structure-reinforce"]').click();
    env.stroke('left', [[180, 150]]); env.stroke('left', [[270, 150]]);
    assert.equal(tool().selectedRecord.itemId, 'structure-reinforce'); click('annotation-properties');
    assert.equal(range().parentElement.hidden, true);
    cases.push('iron-wall structure properties hide the point-icon pixel slider, leaving physical endpoints and wall length independent');

    const setter = engine.setAnnotationSizePixels, placementSetter = engine.setAnnotationPlacementSizePixels; engine.setAnnotationSizePixels = undefined; engine.setAnnotationPlacementSizePixels = undefined;
    assert.doesNotThrow(() => engine.zoom(1.01)); assert.equal(range().disabled, true); assert.equal(range('annotation-size').disabled, true);
    engine.setAnnotationSizePixels = setter; engine.setAnnotationPlacementSizePixels = placementSetter; engine.zoom(1); assert.equal(range().disabled, true); assert.equal(range('annotation-size').disabled, false); assert.deepEqual(env.errors, []);
    cases.push('an older engine/mock missing the numeric-size API leaves both controls disabled without crashing or invoking a legacy preset setter');

    const report = { passed: true, cases: cases.length, tests: cases, limitations: 'JSDOM runs the shipped page, UI, gestures and engine with real SVG maps and fake IndexedDB; dimensions are mocked, with no browser layout or Android-device test.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-icon-size-ui-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { engine.destroy(); env.dom.window.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
