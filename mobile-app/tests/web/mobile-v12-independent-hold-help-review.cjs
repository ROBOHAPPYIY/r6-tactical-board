const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime: engineRuntime } = require('./mobile-annotation-core-regression.cjs');
const { runtime: fullRuntime } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [], findings = [], wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function check(name, action) { try { await action(); cases.push({ name, pass: true }); } catch (error) { const item = { name, pass: false, error: error.message }; cases.push(item); findings.push(item); } }
async function run() {
  const r = await engineRuntime(), e = r.engine; let propertyOpens = 0;
  e.onAnnotationProperties = () => propertyOpens++;
  try {
    e.chooseAnnotation('equipment-attack-drone'); r.tap(0, .5, .5); const id = e.getState().annotations.selectedRecord.id; e.setAnnotationMode(false);
    await check('holding an icon during an unfinished triangle preserves the pen and key points; completion and explicit cancellation work, then browse hold still permits icon adjustment', async () => {
      e.setDrawingShape('triangle'); e.setDrawingMode('pen'); r.tap(0, .2, .2); assert.equal(e.getState().drawing.shapeStep, 1);
      const point = r.screen(0, .5, .5), next = [point[0] + 16, point[1] + 8]; r.fire(r.left, 'pointerdown', 19001, point); await wait(590);
      assert.equal(e.getState().drawing.shapePending, true); assert.equal(e.getState().drawing.shapeStep, 1); assert.equal(e.getState().drawing.mode, 'pen'); assert.equal(e.getState().annotations.mode, 'off'); assert.equal(propertyOpens, 0);
      r.fire(r.stage, 'pointermove', 19001, next); r.fire(r.stage, 'pointerup', 19001, next);
      assert.equal(e.getState().drawing.shapeStep, 2); r.tap(0, .8, .2); assert.equal(e.getState().drawing.shapePending, false); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 1);
      const unchanged = (await e.getAnnotationFloorSnapshot(1)).records.find(item => item.id === id); assert.equal(unchanged.x, .5); assert.equal(unchanged.y, .5);
      r.tap(0, .2, .2); assert.equal(e.getState().drawing.shapePending, true); e.cancelDrawingShape(); assert.equal(e.getState().drawing.shapePending, false); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 1);
      e.clearDrawing(); e.setDrawingMode('off'); e.setAnnotationMode(false); r.fire(r.left, 'pointerdown', 19002, point); await wait(590); assert.equal(e.getState().annotations.mode, 'edit'); assert.equal(e.getState().annotations.selectedRecord.id, id); assert.equal(propertyOpens, 0);
      r.fire(r.stage, 'pointermove', 19002, next); r.fire(r.stage, 'pointerup', 19002, next);
      assert.ok(e.getState().annotations.selectedRecord.x > .5); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 0); assert.equal(r.left.querySelectorAll('.map-drawing-preview').length, 0);
    });
    await check('window blur between shape key points discards the unfinished draft even when no pointer is currently held', async () => {
      e.setDrawingShape('rectangle'); e.setDrawingMode('pen'); r.tap(0, .2, .2); assert.equal(e.getState().drawing.shapePending, true); r.win.dispatchEvent(new r.win.Event('blur'));
      assert.equal(e.getState().drawing.shapePending, false); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 0); assert.equal(r.left.querySelectorAll('.map-drawing-preview').length, 0);
    });
  } finally { await r.close(); }
  const f = await fullRuntime(), { win, doc, byId, click, engine } = f;
  try {
    await check('opening help after a pending shape cancels its preview, keeps the map and picker inert and exposes no help content to the map gesture surface', async () => {
      click('drawing-button'); f.change('drawing-shape', 'sector'); f.stroke('left', [[250, 180]]); assert.equal(engine.getState().drawing.shapePending, true);
      click('global-settings-open'); click('help-open'); assert.equal(engine.getState().drawing.shapePending, false); assert.equal(byId('help-dialog').hidden, false); assert.equal(byId('map-stage').inert, true); assert.equal(byId('map-picker').inert, true);
      assert.equal(byId('map-stage').contains(byId('help-open')), false); assert.equal(byId('map-stage').contains(byId('help-dialog')), false); assert.equal(doc.activeElement, byId('help-close'));
    });
    await check('Android Back dismisses only help before settings, and Escape/focus restoration follow the same modal order without changing map or annotations', async () => {
      const before = engine.getState(), saved = await engine.getDrawingFloorSnapshot(before.leftFloor);
      assert.equal(win.mobileApp.handleBack(), true); assert.equal(byId('help-dialog').hidden, true); assert.equal(byId('global-settings-dialog').hidden, false); assert.equal(byId('map-picker').hidden, true); assert.equal(byId('map-stage').inert, true); assert.equal(doc.activeElement, byId('help-open'));
      click('help-open'); doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); assert.equal(byId('help-dialog').hidden, true); assert.equal(byId('global-settings-dialog').hidden, false);
      assert.equal(win.mobileApp.handleBack(), true); assert.equal(byId('map-picker').hidden, true); assert.equal(byId('map-stage').inert, false); assert.equal(engine.getState().mapId, before.mapId); assert.equal(JSON.stringify(await engine.getDrawingFloorSnapshot(before.leftFloor)), JSON.stringify(saved)); assert.equal(f.errors.length, 0);
    });
  } finally { engine.destroy(); win.close(); }
  const help = JSON.parse(fs.readFileSync(path.join(__dirname, 'mobile-v12-help-ui-regression.json'), 'utf8'));
  const report = { pass: findings.length === 0 && help.pass, scope: 'Independent review of root-authored app/help markup and engine shape integration, including six related help regression checks and four additional cross-module probes under Node/JSDOM; related checks are referenced separately rather than counted twice; not a browser, Android-device or layout test', reviewedFiles: ['mobile-app/web/app.js', 'mobile-app/web/index.html', 'mobile-app/web/map-engine.js'], relatedValidation: { report: 'mobile-v12-help-ui-regression.json', pass: help.pass, cases: help.cases.length }, cases, resolvedFindings: [{ issue: 'A shape draft remained armed after window blur between key-point taps because there was no active pointer stroke to cancel.', fix: 'Gesture reset now emits cancel; engine cancels an unfinished shape on cancel as well as multitouch.', verification: 'The no-active-pointer blur probe now passes; no committed drawing is removed.' }], unresolvedBlockingFindings: findings };
  fs.writeFileSync(path.join(__dirname, 'mobile-v12-integration-review.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2)); if (!report.pass) process.exitCode = 1;
}
run().catch(error => { console.error(error); process.exitCode = 1; });
