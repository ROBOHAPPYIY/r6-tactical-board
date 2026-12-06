const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const api = require('../mobile-app/web/gestures.js');
const cases = [], wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);
async function hold(r, side, x, y, id = 401) { const p = r.screen(side, x, y); r.fire(side ? r.right : r.left, 'pointerdown', id, p); await wait(590); return { p, release() { r.fire(r.stage, 'pointerup', id, p); } }; }
function fixture() {
  let state = { x: 0, y: 0, scale: 1, angle: 0 }; const listeners = {}, capture = new Set(), holds = [], taps = [], ends = [], modes = [];
  const element = { style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 200 }), addEventListener: (type, fn) => listeners[type] = fn, removeEventListener: type => delete listeners[type], setPointerCapture: id => capture.add(id), releasePointerCapture: id => capture.delete(id) };
  const binding = api.bind(element, { getState: () => state, setState: value => state = value, shouldLongPress: () => true, onLongPress: value => holds.push(value), onStrokeStart: () => true, onStrokeEnd: value => ends.push(value), onTap: value => taps.push(value), onGesture: value => modes.push(value) });
  function fire(name, id, x = 200, y = 100) { listeners[name]?.({ pointerId: id, clientX: x, clientY: y, target: element, pointerType: 'touch', button: 0, cancelable: true, preventDefault() {} }); }
  return { get state() { return state; }, binding, fire, holds, taps, ends, modes, capture };
}
async function run() {
  let r = await runtime(), propertyOpens = 0;
  try {
    let e = r.engine; e.onAnnotationProperties = () => propertyOpens++;
    e.setAngle(31); const focus = r.screen(0, .63, .57); r.tap(0, .63, .57); r.tap(0, .63, .57);
    near(e.getState().scale, 2); near(e.getState().angle, 31); const anchored = r.screen(0, .63, .57); near(anchored[0], focus[0]); near(anchored[1], focus[1]); assert.notEqual(e.getState().x, 0);
    cases.push('double tap zooms 2x around its touched world point while preserving rotation instead of fitting the map');

    e.fit(); e.setSplit(true); const rightFocus = r.screen(1, .6, .4); r.tap(1, .6, .4); r.tap(1, .6, .4); near(e.getState().scale, 2); const rightAfter = r.screen(1, .6, .4); near(rightAfter[0], rightFocus[0]); near(rightAfter[1], rightFocus[1]);
    const leftAfter = r.screen(0, .6, .4); near(rightAfter[0] - leftAfter[0], 400); near(rightAfter[1], leftAfter[1]);
    cases.push('right-pane double tap uses right-pane bounds and transforms both synchronized views around the corresponding location');

    e.fit(); r.tap(0, .5, .5); r.tap(1, .5, .5); near(e.getState().scale, 1); r.tap(0, .5, .5); near(e.getState().scale, 1);
    cases.push('taps in different comparison panes do not combine into a double tap even when their local coordinates match');

    e.fit(); e.zoom(12); e.setAngle(47); r.tap(0, .51, .51); r.tap(0, .51, .51); near(e.getState().scale, 20); near(e.getState().angle, 47); r.tap(0, .51, .51); r.tap(0, .51, .51); near(e.getState().scale, 20);
    e.fit(); r.tap(0, .5, .5); r.gesture(0, [[.5, .5], [.65, .5]]); r.tap(0, .65, .5); near(e.getState().scale, 1);
    cases.push('double tap respects the 20x ceiling and drags interrupt tap recognition without resetting angle or scale');

    e.fit(); e.setFloors(1, 1); await e.flushAnnotations(); e.setAnnotationContinuous(true); e.setAnnotationPlacementSizePixels(6); e.chooseAnnotation('equipment-attack-drone'); r.tap(0, .3, .5); r.tap(0, .32, .5);
    near(e.getState().scale, 1); assert.equal(r.nodes().length, 2);
    e.setMarkerMode(true); r.tap(0, .6, .6); r.tap(0, .6, .6); assert.equal(e.getState().markers.length, 0); near(e.getState().scale, 1);
    e.setDrawingMode('pen'); r.tap(0, .7, .5); r.tap(0, .7, .5); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 2); near(e.getState().scale, 1); e.clearDrawing();
    cases.push('continuous placement, red-point toggles and pen taps retain their editing actions and never become accidental double-tap zoom');

    e.setDrawingMode('off'); e.setAnnotationContinuous(false); e.chooseAnnotation('equipment-attack-drone'); r.tap(0, .5, .5); const iconId = e.getState().annotations.selectedRecord.id;
    e.setAnnotationMode(false); let h = await hold(r, 0, .5, .5); assert.equal(propertyOpens, 0); assert.equal(e.getState().annotations.mode, 'edit'); assert.equal(e.getState().annotations.selectedRecord.id, iconId); h.release(); assert.equal(propertyOpens, 0);
    cases.push('holding an icon for 550ms from normal browsing selects edit mode without opening properties and suppresses the release tap');

    e.setDrawingMode('pen'); const beforeInk = JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes); h = await hold(r, 0, .5, .5, 402); h.release(); assert.equal(propertyOpens, 0); assert.equal(e.getState().drawing.mode, 'pen'); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, JSON.parse(beforeInk).length + 1); assert.equal(e.getState().annotations.mode, 'off');
    cases.push('holding an icon with the pen active retains the chosen pen and commits its dot without selecting the icon');

    e.setDrawingMode('pen'); r.gesture(0, [[.45, .5], [.55, .5]]); const erasable = JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes); assert.notEqual(erasable, '[]');
    e.setDrawingMode('eraser'); h = await hold(r, 0, .5, .5, 403); h.release(); assert.equal(propertyOpens, 0); const afterErase = JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes); assert.ok(JSON.parse(afterErase).length < JSON.parse(erasable).length); assert.equal(e.getState().drawing.mode, 'eraser'); assert.equal(e.getState().annotations.mode, 'off'); e.undoDrawing(); assert.equal(JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes), erasable); e.redoDrawing(); assert.equal(JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes), afterErase);
    cases.push('holding an icon with the eraser active retains the chosen eraser; its normal deletion still undoes and redoes without selecting the icon');

    e.setDrawingMode('pen'); h = await hold(r, 0, .8, .7, 404); h.release(); assert.equal(propertyOpens, 0); assert.equal(e.getState().drawing.mode, 'pen'); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, JSON.parse(afterErase).length + 1);
    cases.push('holding blank map space in pen mode still draws normally and never opens icon properties');

    e.setDrawingMode('off'); e.setAnnotationMode(false); h = await hold(r, 1, .5, .5, 405); h.release(); assert.equal(propertyOpens, 0); assert.equal(e.getState().annotations.pane, 1); assert.equal(e.getState().annotations.selectedRecord.id, iconId);
    e.setMarkerMode(true); h = await hold(r, 0, .5, .5, 406); h.release(); assert.equal(propertyOpens, 0); assert.equal(e.getState().markerMode, false); assert.equal(e.getState().markers.length, 0);
    cases.push('long press retains right-pane identity and safely exits red-point mode without adding or deleting a marker');

    e.setAnnotationMode(false); const originalIcon = (await e.getAnnotationFloorSnapshot(1)).records.find(item => item.id === iconId); h = await hold(r, 0, .5, .5, 407); const dragTo = [h.p[0] + 20, h.p[1] + 10]; r.fire(r.stage, 'pointermove', 407, dragTo); r.fire(r.stage, 'pointerup', 407, dragTo); assert.equal(propertyOpens, 0); const movedIcon = (await e.getAnnotationFloorSnapshot(1)).records.find(item => item.id === iconId); near(movedIcon.x, originalIcon.x + .05); near(movedIcon.y, originalIcon.y + .05); e.updateAnnotation({ x: originalIcon.x, y: originalIcon.y });
    cases.push('a successful icon long press cancels the previous tool action and allows the same finger to fine-tune its position');

    e.setAnnotationMode(false); const beforeMove = propertyOpens, a = r.screen(0, .5, .5); r.fire(r.left, 'pointerdown', 408, a); r.fire(r.stage, 'pointermove', 408, [a[0] + 30, a[1]]); await wait(590); r.fire(r.stage, 'pointerup', 408, [a[0] + 30, a[1]]); assert.equal(propertyOpens, beforeMove); e.fit();
    r.fire(r.left, 'pointerdown', 409, r.screen(0, .5, .5)); r.fire(r.right, 'pointerdown', 410, r.screen(1, .65, .5)); await wait(590); r.fire(r.stage, 'pointerup', 410, r.screen(1, .65, .5)); r.fire(r.stage, 'pointerup', 409, r.screen(0, .5, .5)); assert.equal(propertyOpens, beforeMove);
    cases.push('moving over 10px or adding a second finger cancels long press while retaining drag and pinch handling');

    const afterReset = propertyOpens; r.fire(r.left, 'pointerdown', 411, r.screen(0, .5, .5)); e.setSplit(false); await wait(590); assert.equal(propertyOpens, afterReset);
    r.fire(r.left, 'pointerdown', 412, r.screen(0, .5, .5)); r.win.dispatchEvent(new r.win.Event('blur')); await wait(590); assert.equal(propertyOpens, afterReset);
    cases.push('view switching and window blur cancel an armed icon hold before properties can open in a changed view');

    for (const cancellation of ['pointercancel', 'lostpointercapture', 'reset', 'destroy']) {
      const f = fixture(); f.fire('pointerdown', 1); if (cancellation === 'reset') f.binding.reset(); else if (cancellation === 'destroy') f.binding.destroy(); else f.fire(cancellation, 1);
      await wait(590); f.fire('pointerup', 1); assert.equal(f.holds.length, 0); assert.equal(f.ends.length, 1); assert.equal(f.ends[0].cancelled, true); assert.equal(f.taps.length, 0); assert.equal(f.capture.size, 0); f.binding.destroy();
    }
    cases.push('pointer cancellation, lost capture, reset and destroy clear long-press timers and unfinished strokes without leaving captured pointers');

    const report = { pass: true, scope: 'Node/JSDOM executes shipped gestures, map engine, annotation and drawing stores with real pointer-event timers and stubbed pane geometry; no browser or Android-device test', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-v9-gestures-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { await r.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
