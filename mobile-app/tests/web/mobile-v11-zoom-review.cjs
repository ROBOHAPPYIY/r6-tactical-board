const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(b)), `${label}: ${a} != ${b}`);
const cases = [], findings = [];
async function run() {
  const env = await runtime(), { win, engine, byId, click, until } = env;
  const stage = byId('map-stage'), captures = new Set(), originalBounds = win.HTMLElement.prototype.getBoundingClientRect;
  let pointer = 14500, priorBehavior;
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    if (['map-stage', 'map-left', 'map-right'].includes(this.id)) {
      const full = byId('app').classList.contains('annotations-panel-open') ? 512 : 800;
      const split = !byId('right-pane').hidden, width = split ? full / 2 : full;
      return { left: this.id === 'map-right' ? width : 0, top: 48, width: this.id === 'map-stage' ? full : this.id === 'map-right' && !split ? 0 : width, height: 264 };
    }
    return originalBounds.call(this);
  };
  stage.setPointerCapture = id => captures.add(id);
  stage.releasePointerCapture = id => { if (captures.delete(id)) env.fire(stage, 'lostpointercapture', id, 0, 0); };
  const angle = () => engine.getState().angle * Math.PI / 180;
  // Independently invert/project the documented CSS map transform. These helpers
  // do not use zoomAround, _drawingPoint or the production marker projector.
  function centerWorld() {
    const s = engine.getState(), b = s.coordinateSpace, a = angle(), k = engine._fit * s.scale;
    return { x: b[0] + b[2] / 2 + (-s.x * Math.cos(a) - s.y * Math.sin(a)) / k,
      y: b[1] + b[3] / 2 + (s.x * Math.sin(a) - s.y * Math.cos(a)) / k };
  }
  function screen(point, side = 'left') {
    const s = engine.getState(), b = s.coordinateSpace, a = angle(), k = engine._fit * s.scale;
    const rect = byId('map-' + side).getBoundingClientRect(), dx = point.x - b[0] - b[2] / 2, dy = point.y - b[1] - b[3] / 2;
    return { x: rect.width / 2 + s.x + (dx * Math.cos(a) - dy * Math.sin(a)) * k,
      y: rect.height / 2 + s.y + (dx * Math.sin(a) + dy * Math.cos(a)) * k };
  }
  function sameAnchor(point, sides = ['left']) {
    const next = centerWorld(); near(next.x, point.x, 'world center x'); near(next.y, point.y, 'world center y');
    for (const side of sides) { const at = screen(point, side), bounds = byId('map-' + side).getBoundingClientRect(); near(at.x, bounds.width / 2, side + ' anchor pixel x'); near(at.y, bounds.height / 2, side + ' anchor pixel y'); }
  }
  function pan(dx = 137, dy = -63) { env.stroke('left', [[80, 110], [80 + dx, 110 + dy]]); }
  function off() { engine.setDrawingMode('off'); engine.setMarkerMode(false); engine.setAnnotationMode(false); }
  async function positioned(scale = 1.7, degrees = 71, split = false) {
    off(); if (!byId('annotations-panel').hidden) click('annotations-close'); engine.setSplit(split); engine.fit(); engine.zoom(scale); engine.setAngle(degrees); pan(); await wait(25);
  }
  async function check(name, fn) { try { await fn(); cases.push({ name, pass: true }); } catch (error) { const item = { name, pass: false, error: error.stack || error.message }; cases.push(item); findings.push(item); } }
  async function content() {
    const s = engine.getState(), out = { markers: s.markers };
    for (const floor of new Set([s.leftFloor, s.rightFloor])) out[floor] = { ink: (await engine.getDrawingFloorSnapshot(floor)).strokes, icons: (await engine.getAnnotationFloorSnapshot(floor)).records };
    return JSON.stringify(out);
  }
  try {
    await until(() => engine.getState().annotations.ready); await positioned();
    // Reconstruct only the previous zoom method in this isolated runtime, leaving
    // production files intact. Exercise the actual app button wiring in both runs.
    const fixed = engine.zoom, anchor = centerWorld(), before = engine.getState();
    try {
      engine.zoom = function (factor) { this._resetGesture(); this._state.scale = Math.min(20, Math.max(.4, this._state.scale * factor)); this._apply(); this._emit(); };
      click('zoom-in'); const moved = screen(anchor), rect = byId('map-left').getBoundingClientRect();
      const drift = Math.hypot(moved.x - rect.width / 2, moved.y - rect.height / 2); assert.ok(drift > 40, 'prior translated zoom must reproduce a clear anchor shift');
      priorBehavior = { reproduced: true, method: 'Previous scale-only zoom reconstructed in isolated memory; real zoom-in button clicked', before: { x: before.x, y: before.y, scale: before.scale, angle: before.angle }, after: { x: engine.getState().x, y: engine.getState().y, scale: engine.getState().scale, angle: engine.getState().angle }, anchorDriftCssPixels: drift };
    } finally { engine.zoom = fixed; }
    await check('actual plus/minus controls keep the pane-center map coordinate fixed after panning at four rotation angles', async () => {
      for (const degrees of [0, 31, 137, 291]) {
        await positioned(1.7, degrees); const point = centerWorld(), initial = engine.getState(); click('zoom-in'); sameAnchor(point); near(engine.getState().scale, initial.scale * 1.3, 'button zoom factor');
        click('zoom-out'); sameAnchor(point); near(engine.getState().angle, degrees, 'rotation preserved'); near(engine.getState().x, initial.x, 'return x'); near(engine.getState().y, initial.y, 'return y');
      }
    });
    await check('both panes retain their local center anchor and exactly matching map transforms with different floors', async () => {
      await positioned(2.2, 53, true); engine.setFloors(1, 2); await until(() => engine.getState().annotations.ready); await wait(25);
      const point = centerWorld(); for (const id of ['zoom-in', 'zoom-in', 'zoom-out']) { click(id); sameAnchor(point, ['left', 'right']); assert.equal(byId('map-left').querySelector('.mobile-map-svg').style.transform, byId('map-right').querySelector('.mobile-map-svg').style.transform); }
      assert.equal(engine.getState().leftFloor, 1); assert.equal(engine.getState().rightFloor, 2);
    });
    await check('120 actual plus/minus round trips accumulate no visible center drift, scale drift or pan drift', async () => {
      await positioned(2.75, 117, true); const point = centerWorld(), initial = engine.getState(); for (let i = 0; i < 120; i++) { click('zoom-in'); click('zoom-out'); }
      sameAnchor(point, ['left', 'right']); near(engine.getState().scale, initial.scale, 'round-trip scale'); near(engine.getState().x, initial.x, 'round-trip x'); near(engine.getState().y, initial.y, 'round-trip y');
    });
    await check('zoom limits use the applied scale ratio: partial final steps and repeated clicks at both limits preserve the center anchor', async () => {
      for (const scenario of [{ start: 19.4, button: 'zoom-in', end: 20 }, { start: .41, button: 'zoom-out', end: .4 }]) {
        await positioned(scenario.start, 213); const point = centerWorld(); click(scenario.button); near(engine.getState().scale, scenario.end, 'clamped scale'); sameAnchor(point);
        const bounded = engine.getState(); for (let n = 0; n < 12; n++) click(scenario.button); sameAnchor(point); near(engine.getState().x, bounded.x, 'bounded x'); near(engine.getState().y, bounded.y, 'bounded y');
      }
    });
    await check('zoom leaves saved ink/icon/marker coordinates intact and all overlay positions follow the same map projection in both views', async () => {
      off(); engine.setSplit(true); engine.fit(); engine.setFloors(1, 1); await until(() => engine.getState().annotations.ready && engine.getState().drawing.ready);
      engine.setDrawingPane(0); engine.setDrawingMode('pen'); env.stroke('left', [[180, 180], [200, 180], [220, 180]]); engine.setDrawingMode('off');
      engine.setMarkerMode(true); env.stroke('left', [[200, 180]]); engine.setMarkerMode(false); engine.chooseAnnotation('equipment-attack-drone'); env.stroke('left', [[240, 180]]); engine.setAnnotationMode(false);
      const records = (await engine.getAnnotationFloorSnapshot(1)).records; assert.ok(records.length); assert.ok(engine.getState().markers.length); assert.ok((await engine.getDrawingFloorSnapshot(1)).strokes.length);
      const baseline = await content(); engine.setAngle(46); pan(43, -27); const point = centerWorld(); click('zoom-in'); sameAnchor(point, ['left', 'right']);
      const box = engine.getState().coordinateSpace;
      for (const side of ['left', 'right']) {
        const pane = byId('map-' + side), map = pane.querySelector('.mobile-map-svg'); assert.equal(pane.querySelector('.map-drawing-layer').style.transform, map.style.transform);
        for (const marker of engine.getState().markers) { const node = pane.querySelector('[data-marker-id="' + marker.id + '"]'), target = screen(marker, side); near(parseFloat(node.style.left), target.x, side + ' marker x'); near(parseFloat(node.style.top), target.y, side + ' marker y'); }
        for (const record of records) { const rect = pane.querySelector('[data-annotation-id="' + record.id + '"] > rect'), target = screen({ x: box[0] + record.x * box[2], y: box[1] + record.y * box[3] }, side); near(+rect.getAttribute('x') + +rect.getAttribute('width') / 2, target.x, side + ' icon x'); near(+rect.getAttribute('y') + +rect.getAttribute('height') / 2, target.y, side + ' icon y'); }
      }
      assert.equal(await content(), baseline); click('zoom-out'); assert.equal(await content(), baseline);
    });
    await check('zoom with a visible properties sidebar retains the reduced-viewport anchor and the unsaved property draft', async () => {
      off(); engine.fit(); engine.setFloors(1, 1); await until(() => engine.getState().annotations.ready); engine.chooseAnnotation('equipment-attack-drone'); env.stroke('left', [[230, 170]]); click('annotation-properties'); assert.equal(byId('annotation-property-form').hidden, false); engine.resize();
      assert.equal(byId('map-left').getBoundingClientRect().width, 256); const note = byId('annotation-note'); note.value = '缩放中的未保存草稿'; note.dispatchEvent(new win.Event('input', { bubbles: true }));
      const p = ++pointer, q = ++pointer; env.fire(byId('map-left'), 'pointerdown', p, 40, 100); env.fire(byId('map-left'), 'pointerdown', q, 120, 100);
      env.fire(stage, 'pointermove', p, 77, 79); env.fire(stage, 'pointermove', q, 157, 79); env.fire(stage, 'pointerup', q, 157, 79); env.fire(stage, 'pointerup', p, 77, 79);
      engine.setAngle(58); const point = centerWorld(); click('zoom-in'); sameAnchor(point, ['left', 'right']); click('zoom-out'); sameAnchor(point, ['left', 'right']);
      assert.equal(byId('annotations-panel').hidden, false); assert.equal(note.value, '缩放中的未保存草稿'); click('annotations-close'); engine.resize();
    });
    await check('recenter returns the map-wide indoor center after zoom and subsequent zoom preserves that centered position without altering rotation or contents', async () => {
      await positioned(2.4, 81, true); const before = await content(); click('zoom-in'); click('recenter-map'); const s = engine.getState(), b = s.coordinateSpace, focus = s.centerPoint || [b[0] + b[2] / 2, b[1] + b[3] / 2]; near(s.angle, 81, 'recenter angle');
      const point = centerWorld(); near(point.x, focus[0], 'indoor map center x'); near(point.y, focus[1], 'indoor map center y'); sameAnchor(point, ['left', 'right']); click('zoom-out'); sameAnchor(point, ['left', 'right']); assert.equal(await content(), before);
    });
    await check('a zoom button flushes the pending pan frame, keeps its latest center anchor and cancels old pointer capture without a later stale jump', async () => {
      await positioned(1.8, 22, true); await wait(35); const request = win.requestAnimationFrame, cancel = win.cancelAnimationFrame, frames = new Map(); let id = 90000;
      win.requestAnimationFrame = fn => { const next = ++id; frames.set(next, fn); return next; }; win.cancelAnimationFrame = key => frames.delete(key);
      try {
        const p = ++pointer; env.fire(byId('map-left'), 'pointerdown', p, 70, 100); env.fire(stage, 'pointermove', p, 230, 170); assert.equal(frames.size, 1); assert.ok(captures.has(p)); const point = centerWorld();
        click('zoom-in'); sameAnchor(point, ['left', 'right']); assert.equal(frames.size, 0); assert.equal(captures.size, 0); assert.equal(engine._transformFrame, null);
        const final = JSON.stringify({ x: engine.getState().x, y: engine.getState().y, scale: engine.getState().scale }); env.fire(stage, 'pointermove', p, 2900, 2700); env.fire(stage, 'pointerup', p, 2900, 2700); for (const callback of frames.values()) callback();
        assert.equal(JSON.stringify({ x: engine.getState().x, y: engine.getState().y, scale: engine.getState().scale }), final); sameAnchor(point, ['left', 'right']);
        const previousX = engine.getState().x; env.stroke('left', [[70, 100], [80, 100]]); near(engine.getState().x, previousX + 10, 'new drag after button'); assert.equal(captures.size, 0);
      } finally { win.requestAnimationFrame = request; win.cancelAnimationFrame = cancel; }
    });
    assert.deepEqual(env.errors, []);
    const report = { pass: findings.length === 0, caseCount: cases.length, priorBehavior, unresolvedBlockingFindings: findings, cases, scope: 'Independent production read-only review: shipped HTML/app/engine run with real map SVGs in JSDOM and fake IndexedDB. All zoom actions click actual app buttons. Projection checks independently invert the CSS transform; viewport/sidebar dimensions, pointer capture and one RAF queue are simulated. No browser, Android emulator/device, screenshot or frame-rate validation.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-v11-zoom-review.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2)); if (findings.length) process.exitCode = 1;
  } finally { engine.destroy(); env.dom.window.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
