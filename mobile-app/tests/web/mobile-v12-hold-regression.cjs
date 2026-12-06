const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const cases = [], wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);
async function run() {
  const r = await runtime(), e = r.engine; let opens = 0, pointer = 12000;
  e.onAnnotationProperties = () => opens++;
  const records = async () => (await e.getAnnotationFloorSnapshot(1)).records;
  const record = async id => (await records()).find(item => item.id === id);
  const at = async (id, side = 0) => { const a = await record(id); return r.screen(side, a.x, a.y); };
  async function press(id, side = 0) { const p = await at(id, side), pid = ++pointer; r.fire(side ? r.right : r.left, 'pointerdown', pid, p); await wait(585); return { p, pid, move(q) { r.fire(r.stage, 'pointermove', pid, q); }, up(q = p) { r.fire(r.stage, 'pointerup', pid, q); } }; }
  function idle() { e.setDrawingMode('off'); e.setAnnotationMode(false); e.fit(); }
  try {
    e.setSplit(true); e.setFloors(1, 1); await e.flushAnnotations(); e.chooseAnnotation('equipment-attack-drone'); r.tap(0, .5, .5); const id = e.getState().annotations.selectedRecord.id;
    idle(); let h = await press(id); assert.equal(e.getState().annotations.mode, 'edit'); assert.equal(e.getState().annotations.selectedRecord.id, id); assert.equal(opens, 0); h.up(); near((await record(id)).x, .5); near((await record(id)).y, .5);
    cases.push('550ms icon hold selects edit mode without invoking the properties callback or moving the icon on release');

    idle(); const before = await record(id); h = await press(id); const destination = [h.p[0] + 36, h.p[1] + 16]; h.move(destination); h.up(destination); const moved = await record(id); near(moved.x, before.x + .09); near(moved.y, before.y + .08); near(e.getState().x, 0); near(e.getState().y, 0); assert.equal(opens, 0);
    cases.push('the same finger drags the selected icon immediately after a successful hold, without moving the map or opening a panel');

    const prior = await record(id), start = await at(id), next = [start[0] - 12, start[1] + 8], pid = ++pointer;
    r.fire(r.left, 'pointerdown', pid, start); await wait(585); r.fire(r.stage, 'pointermove', pid, next); r.fire(r.stage, 'pointerup', pid, next); const refined = await record(id); near(refined.x, prior.x - .03); near(refined.y, prior.y + .04); assert.equal(opens, 0);
    cases.push('an existing edit-mode drag remains active beyond the hold threshold and supports small precision movements');

    idle(); h = await press(id); h.up(); const released = await record(id); r.gesture(0, [[released.x, released.y], [released.x - .025, released.y - .02]]); const nextDrag = await record(id); near(nextDrag.x, released.x - .025); near(nextDrag.y, released.y - .02); assert.equal(opens, 0);
    cases.push('after holding and lifting, the next touch still drags the selected icon normally');

    idle(); const rightBefore = await record(id); h = await press(id, 1); assert.equal(e.getState().annotations.pane, 1); const rightTo = [h.p[0] + 8, h.p[1] - 6]; h.move(rightTo); h.up(rightTo); const rightMoved = await record(id); near(rightMoved.x, rightBefore.x + .02); near(rightMoved.y, rightBefore.y - .03); assert.equal(r.nodes(0).length, 1); assert.equal(r.nodes(1).length, 1); assert.equal(opens, 0);
    cases.push('holding and dragging in the right pane preserves pane identity and updates the shared same-floor record');

    idle(); e.setDrawingMode('pen'); const inkBefore = JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes), penBefore = await record(id); h = await press(id); const penTo = [h.p[0] - 12, h.p[1] - 8]; h.move(penTo); h.up(penTo); assert.equal(e.getState().drawing.mode, 'pen'); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, JSON.parse(inkBefore).length + 1); assert.equal(JSON.stringify(await record(id)), JSON.stringify(penBefore)); assert.equal(e.getState().annotations.mode, 'off'); assert.equal(opens, 0);
    cases.push('holding over an icon with the pen active retains the pen stroke and leaves the icon position unchanged');

    const mid = await record(id); e.setDrawingMode('pen'); r.gesture(0, [[mid.x - .05, mid.y], [mid.x + .05, mid.y]]); const erasable = JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes); assert.notEqual(erasable, '[]'); e.setDrawingMode('eraser'); h = await press(id); h.up(); const erased = JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes); assert.ok(JSON.parse(erased).length < JSON.parse(erasable).length); assert.equal(e.getState().drawing.mode, 'eraser'); assert.equal(e.getState().annotations.mode, 'off'); assert.equal(JSON.stringify(await record(id)), JSON.stringify(mid)); e.undoDrawing(); assert.equal(JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes), erasable); e.redoDrawing(); assert.equal(JSON.stringify((await e.getDrawingFloorSnapshot(1)).strokes), erased); assert.equal(opens, 0);
    cases.push('holding with the eraser active performs its normal undoable erase without selecting or moving an icon');

    idle(); e.setMarkerMode(true); h = await press(id); h.up(); assert.equal(e.getState().markerMode, false); assert.equal(e.getState().markers.length, 0); assert.equal(opens, 0);
    e.setAnnotationContinuous(true); e.chooseAnnotation('equipment-attack-drone'); const beforePlace = (await records()).length; h = await press(id); h.up(); assert.equal(e.getState().annotations.mode, 'edit'); assert.equal((await records()).length, beforePlace); e.setAnnotationContinuous(false);
    cases.push('long press switches red-dot and continuous-placement tools into selection without toggling dots or placing duplicate icons');

    idle(); const canceledBefore = await record(id); h = await press(id); h.move([h.p[0] + 20, h.p[1]]); const second = ++pointer, b = [h.p[0] + 80, h.p[1]]; r.fire(r.left, 'pointerdown', second, b); r.fire(r.stage, 'pointermove', h.pid, [h.p[0] + 30, h.p[1] + 10]); r.fire(r.stage, 'pointermove', second, [b[0] + 10, b[1] + 10]); r.fire(r.stage, 'pointerup', second, [b[0] + 10, b[1] + 10]); h.up([h.p[0] + 30, h.p[1] + 10]); assert.equal(JSON.stringify(await record(id)), JSON.stringify(canceledBefore)); near(e.getState().x, 10); near(e.getState().y, 10); assert.equal(opens, 0);
    cases.push('a second finger after the hold cancels unfinished icon movement and immediately restores two-finger map gestures');

    idle(); let p = await at(id), first = ++pointer, secondBefore = ++pointer; r.fire(r.left, 'pointerdown', first, p); r.fire(r.left, 'pointerdown', secondBefore, [p[0] + 70, p[1]]); await wait(585); r.fire(r.stage, 'pointerup', secondBefore, [p[0] + 70, p[1]]); r.fire(r.stage, 'pointerup', first, p); assert.equal(e.getState().annotations.mode, 'off'); assert.equal(opens, 0);
    cases.push('a second finger before the threshold cancels the pending hold with no delayed selection or popup');

    for (const cancel of ['pointercancel', 'lostpointercapture', 'blur', 'resize', 'split', 'floor']) {
      idle(); e.setSplit(true); e.setFloors(1, 1); await e.flushAnnotations(); const original = await record(id); h = await press(id); h.move([h.p[0] + 8, h.p[1] + 4]);
      if (cancel === 'pointercancel' || cancel === 'lostpointercapture') r.fire(r.stage, cancel, h.pid, h.p);
      else if (cancel === 'blur' || cancel === 'resize') r.win.dispatchEvent(new r.win.Event(cancel));
      else if (cancel === 'split') e.setSplit(false); else e.setFloors(2, 1);
      h.up(); assert.equal(JSON.stringify(await record(id)), JSON.stringify(original), cancel); assert.equal(opens, 0);
    }
    cases.push('cancel, lost capture, blur, resize, view changes and floor changes roll back a post-hold drag and clear its pointer state');

    e.setFloors(1, 1); e.setSplit(true); await e.flushAnnotations(); idle(); e.setDrawingMode('pen'); const count = (await e.getDrawingFloorSnapshot(1)).strokes.length; p = r.screen(0, .15, .2); first = ++pointer; r.fire(r.left, 'pointerdown', first, p); await wait(585); r.fire(r.stage, 'pointerup', first, p); assert.equal(e.getState().drawing.mode, 'pen'); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, count + 1); assert.equal(opens, 0);
    cases.push('blank-map holds retain the active pen behavior and do not enter annotation edit mode');

    const report = { pass: true, scope: 'Node/JSDOM executes shipped gesture, engine, annotation and drawing modules with real hold timers and stubbed pane geometry; no browser or phone testing', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-v12-hold-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { await r.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
