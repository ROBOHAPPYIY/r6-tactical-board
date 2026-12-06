const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const { runtime: fixtureRuntime } = require('./mobile-annotation-core-regression.cjs');
const cases = [], findings = [], wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const near = (actual, expected, label) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= 1e-6 * Math.max(1, Math.abs(expected)), `${label}: ${actual} != ${expected}`);
async function main() {
  const env = await runtime(), { win, engine, byId, click, until } = env;
  let fullWidth = 800, paneHeight = 264, pointerId = 41000;
  const oldBounds = win.HTMLElement.prototype.getBoundingClientRect;
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    if (['map-stage', 'map-left', 'map-right'].includes(this.id)) {
      const split = !byId('right-pane').hidden, width = split ? fullWidth / 2 : fullWidth;
      return { left: this.id === 'map-right' ? width : 0, top: 48, width: this.id === 'map-stage' ? fullWidth : this.id === 'map-right' && !split ? 0 : width, height: paneHeight };
    }
    return oldBounds.call(this);
  };
  const stage = byId('map-stage'), captures = new Set();
  stage.setPointerCapture = id => captures.add(id);
  stage.releasePointerCapture = id => { if (captures.delete(id)) env.fire(stage, 'lostpointercapture', id, 0, 0); };
  // These are an independent forward/inverse of the shipped CSS transform;
  // they deliberately do not call engine helpers or production gesture maths.
  function project(point, side = 'left') {
    const state = engine.getState(), box = state.coordinateSpace, rect = byId('map-' + side).getBoundingClientRect(), radians = state.angle * Math.PI / 180;
    const dx = point.x - box[0] - box[2] / 2, dy = point.y - box[1] - box[3] / 2, k = state.scale * engine._fit;
    return { x: rect.width / 2 + state.x + k * (dx * Math.cos(radians) - dy * Math.sin(radians)), y: rect.height / 2 + state.y + k * (dx * Math.sin(radians) + dy * Math.cos(radians)) };
  }
  function unproject(point, side = 'left') {
    const state = engine.getState(), box = state.coordinateSpace, rect = byId('map-' + side).getBoundingClientRect(), radians = state.angle * Math.PI / 180;
    const dx = point.x - rect.width / 2 - state.x, dy = point.y - rect.height / 2 - state.y, k = state.scale * engine._fit;
    return { x: box[0] + box[2] / 2 + (dx * Math.cos(radians) + dy * Math.sin(radians)) / k, y: box[1] + box[3] / 2 + (-dx * Math.sin(radians) + dy * Math.cos(radians)) / k };
  }
  function focus() {
    const value = engine.getState().centerPoint;
    assert.ok(Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1]), 'getState must expose the active map-wide center in SVG coordinates');
    return { x: value[0], y: value[1] };
  }
  function focusOffset(side = 'left') { const point = project(focus(), side), rect = byId('map-' + side).getBoundingClientRect(); return { x: point.x - rect.width / 2, y: point.y - rect.height / 2 }; }
  function centered(sides = ['left']) { for (const side of sides) { const point = focusOffset(side); near(point.x, 0, side + ' indoor center x'); near(point.y, 0, side + ' indoor center y'); } }
  function samePoint(a, b, label) { near(a.x, b.x, label + ' x'); near(a.y, b.y, label + ' y'); }
  function off() { engine.setDrawingMode('off'); engine.setMarkerMode(false); engine.setAnnotationMode(false); }
  function pan(dx, dy) { env.stroke('left', [[100, 120], [100 + dx, 120 + dy]]); }
  function setView(patch) { engine.restoreState(Object.assign(engine.getState(), patch)); }
  async function steady() { await until(() => engine.getState().drawing.ready && engine.getState().annotations.ready); await wait(25); }
  async function content() {
    const s = engine.getState(), value = { markers: s.markers };
    for (const floor of new Set([s.leftFloor, s.rightFloor])) value[floor] = { ink: (await engine.getDrawingFloorSnapshot(floor)).strokes, icons: (await engine.getAnnotationFloorSnapshot(floor)).records };
    return JSON.stringify(value);
  }
  async function check(name, fn) { try { await fn(); cases.push({ name, pass: true }); } catch (error) { const item = { name, pass: false, error: error.stack || error.message }; cases.push(item); findings.push(item); } }
  try {
    await steady(); engine.resize();
    await check('a fresh Bank view targets its indoor point rather than the full canvas midpoint', async () => {
      const s = engine.getState(), point = focus(), box = s.coordinateSpace;
      assert.equal(s.mapId, 'bank'); assert.ok(point.x >= box[0] && point.x <= box[0] + box[2]); assert.ok(point.y >= box[1] && point.y <= box[1] + box[3]);
      assert.ok(Math.hypot((point.x - box[0]) / box[2] - .5, (point.y - box[1]) / box[3] - .5) > 1e-4, 'Bank focus should differ from the legacy image midpoint'); centered();
    });
    await check('every floor, same-floor comparison and floor swapping use one immutable map-wide center', async () => {
      const point = focus(); engine.setSplit(true); await steady(); engine.recenter();
      for (const floor of engine.getState().availableFloors) {
        engine.setFloors(floor, floor); await steady(); samePoint(focus(), point, 'floor ' + floor + ' center'); centered(['left', 'right']);
      }
      engine.setFloors(1, 2); await steady(); engine.swapFloors(); await steady(); samePoint(focus(), point, 'swapped center'); centered(['left', 'right']);
      assert.equal(byId('map-left').querySelector('.mobile-map-svg').style.transform, byId('map-right').querySelector('.mobile-map-svg').style.transform);
    });
    await check('actual recenter control retains scale/angle/floors/layers while returning a far-dragged indoor point to both pane centers', async () => {
      off(); setView({ x: 7500, y: -9300, angle: 137, scale: 3.1 }); const before = engine.getState(); click('recenter-map'); const after = engine.getState();
      centered(['left', 'right']); near(after.scale, before.scale, 'scale'); near(after.angle, before.angle, 'angle'); assert.equal(after.leftFloor, before.leftFloor); assert.equal(after.rightFloor, before.rightFloor); assert.equal(JSON.stringify(after.layers), JSON.stringify(before.layers));
    });
    await check('toolbar rotation fixes the indoor point at its current screen position even after an intentional pan', async () => {
      off(); engine.recenter(); pan(78, -39); const before = project(focus());
      for (const degrees of [31, 270, -35, 720, 53]) { engine.setAngle(degrees); samePoint(project(focus()), before, 'pivot at angle ' + degrees); near(engine.getState().angle, ((degrees % 360) + 360) % 360, 'normalized angle'); }
    });
    await check('many complete rotations do not accumulate drift in the indoor pivot or change geometry coordinates', async () => {
      const origin = project(focus()), p = focus();
      for (let i = 0; i < 144; i++) { engine.setAngle(i * 15); samePoint(project(p), origin, 'rotation ' + i); }
      samePoint(focus(), p, 'stable world center');
    });
    await check('the existing plus/minus buttons keep their viewport-center anchor after indoor-pivot rotations and panning', async () => {
      engine.recenter(); pan(67, -31); engine.setAngle(123); const rect = byId('map-left').getBoundingClientRect(), anchor = unproject({ x: rect.width / 2, y: rect.height / 2 });
      for (const id of ['zoom-in', 'zoom-in', 'zoom-out', 'zoom-out']) { click(id); const pixel = project(anchor); near(pixel.x, rect.width / 2, id + ' anchor x'); near(pixel.y, rect.height / 2, id + ' anchor y'); }
    });
    await check('changing pane dimensions preserves the indoor point offset, and a recentered point stays centered through single/split and sidebar-sized panes', async () => {
      engine.recenter(); pan(41, -27); const before = focusOffset(); fullWidth = 512; engine.resize(); samePoint(focusOffset(), before, 'resized split offset');
      engine.setSplit(false); await steady(); samePoint(focusOffset(), before, 'single offset'); engine.recenter(); centered(); engine.setSplit(true); await steady(); centered(['left', 'right']);
      fullWidth = 800; paneHeight = 330; engine.resize(); centered(['left', 'right']); paneHeight = 264; engine.resize(); centered(['left', 'right']);
    });
    await check('fit still frames the original complete canvas without changing the shared indoor rotation point', async () => {
      const point = focus(); engine.fit(); const state = engine.getState(); near(state.x, 0, 'fit x'); near(state.y, 0, 'fit y'); near(state.scale, 1, 'fit scale'); near(state.angle, 0, 'fit angle'); samePoint(focus(), point, 'fit focus');
      const before = project(point); engine.setAngle(90); samePoint(project(point), before, 'fit rotation pivot'); engine.recenter(); centered(['left', 'right']);
    });
    await check('old saved views retain their full-canvas transform and ignore any saved or edited center field', async () => {
      const point = focus(); const saved = Object.assign(engine.getState(), { x: 127, y: -93, angle: 217, scale: 1.85, centerPoint: [-999, 999], centerSource: 'untrusted-saved' });
      delete saved.centerPoint;
      for (const split of [false, true]) {
        engine.restoreState(Object.assign(saved, { split })); await steady(); const state = engine.getState(); near(state.x, 127, 'restore x split=' + split); near(state.y, -93, 'restore y split=' + split); near(state.angle, 217, 'restore angle'); near(state.scale, 1.85, 'restore scale'); samePoint(focus(), point, 'legacy restore focus');
      }
      engine.restoreState(Object.assign(saved, { centerPoint: [-999, 999] })); samePoint(focus(), point, 'forged restore focus'); engine.recenter(); centered(['left', 'right']);
    });
    await check('two-finger rotation and scaling retain the natural moving midpoint anchor while leaving the configured indoor point unchanged', async () => {
      off(); engine.setSplit(false); await steady(); engine.recenter(); engine.zoom(.8); const point = focus(), anchor = unproject({ x: 190, y: 120 });
      const p = ++pointerId, q = ++pointerId;
      env.fire(byId('map-left'), 'pointerdown', p, 150, 168); env.fire(byId('map-left'), 'pointerdown', q, 230, 168);
      env.fire(stage, 'pointermove', p, 195, 138); env.fire(stage, 'pointermove', q, 225, 258);
      env.fire(stage, 'pointerup', q, 225, 258); env.fire(stage, 'pointerup', p, 195, 138);
      const pixel = project(anchor); near(pixel.x, 210, 'pinch destination midpoint x'); near(pixel.y, 150, 'pinch destination midpoint y'); samePoint(focus(), point, 'pinch focus metadata');
    });
    await check('marker, ink and icon map coordinates remain stable across recenter/rotation and floor export retains the original complete viewBox', async () => {
      off(); engine.fit(); engine.recenter(); const point = project(focus()), floor = engine.getState().leftFloor;
      engine.setMarkerMode(true); env.stroke('left', [[point.x, point.y + 48]]); engine.setMarkerMode(false);
      engine.setDrawingMode('pen'); env.stroke('left', [[point.x - 12, point.y + 48], [point.x + 12, point.y + 53]]); engine.setDrawingMode('off');
      engine.chooseAnnotation('equipment-attack-drone'); env.stroke('left', [[point.x + 28, point.y + 48]]); engine.setAnnotationMode(false); await engine.flushAnnotations(); await engine.flushDrawings();
      assert.ok(engine.getState().markers.length); assert.ok((await engine.getDrawingFloorSnapshot(floor)).strokes.length); assert.ok((await engine.getAnnotationFloorSnapshot(floor)).records.length);
      const before = await content(), box = engine.getState().coordinateSpace.slice();
      engine.zoom(2); engine.setAngle(68); pan(77, 29); engine.recenter(); engine.setAngle(211); assert.equal(await content(), before);
      const svg = engine.configureFloorSvg(floor); assert.equal(svg.getAttribute('viewBox'), box.join(' ')); assert.equal(svg.hasAttribute('style'), false); assert.equal(svg.hasAttribute('class'), false);
      const marker = engine.getState().markers[0], pixel = project(marker), dot = byId('map-left').querySelector('[data-marker-id="' + marker.id + '"]'); near(parseFloat(dot.style.left), pixel.x, 'marker projected x'); near(parseFloat(dot.style.top), pixel.y, 'marker projected y');
      assert.equal(byId('map-left').querySelector('.map-drawing-layer').style.transform, byId('map-left').querySelector('.mobile-map-svg').style.transform);
    });
    await check('recenter during an active gesture releases capture and rejects queued old-finger updates before the next drag', async () => {
      off(); engine.recenter(); const p = ++pointerId; env.fire(byId('map-left'), 'pointerdown', p, 80, 110); env.fire(stage, 'pointermove', p, 3000, -4000); assert.ok(captures.has(p));
      click('recenter-map'); assert.equal(captures.size, 0); centered(); env.fire(stage, 'pointermove', p, 8000, 9000); env.fire(stage, 'pointerup', p, 8000, 9000); await wait(30); centered();
      const before = focusOffset(); pan(25, 15); const after = focusOffset(); near(after.x - before.x, 25, 'next pan x'); near(after.y - before.y, 15, 'next pan y');
    });
    await check('maps without curated focus metadata safely retain the legacy canvas midpoint', async () => {
      const r = await fixtureRuntime();
      try { const state = r.engine.getState(), box = state.coordinateSpace, p = state.centerPoint; assert.ok(p); near(p[0], box[0] + box[2] / 2, 'fallback focus x'); near(p[1], box[1] + box[3] / 2, 'fallback focus y'); r.engine.recenter(); near(r.engine.getState().x, 0, 'fallback reset x'); near(r.engine.getState().y, 0, 'fallback reset y'); }
      finally { await r.close(); }
    });
    await check('an explicitly off-center synthetic map validates the rotation/reset formula with a non-zero viewBox origin', async () => {
      const r = await fixtureRuntime();
      try {
        const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 200 1000 500"><rect x="100" y="200" width="1000" height="500"/><g id="Floor 1"><text>One</text></g><g id="Floor 2"><text>Two</text></g></svg>';
        r.win.__R6_OFFLINE__.maps['focus-fixture'] = source;
        await r.engine.loadMap({ id: 'focus-fixture', indoorFocus: { center: [.72, .31], method: 'independent-fixture' } });
        const initial = r.engine.getState(); near(initial.centerPoint[0], 820, 'fixture world x'); near(initial.centerPoint[1], 355, 'fixture world y');
        near(initial.x, -176, 'fixture initial x'); near(initial.y, 76, 'fixture initial y');
        const projected = () => {
          const s = r.engine.getState(), a = s.angle * Math.PI / 180, k = r.engine._fit * s.scale;
          return [s.x + k * (220 * Math.cos(a) + 95 * Math.sin(a)), s.y + k * (220 * Math.sin(a) - 95 * Math.cos(a))];
        };
        r.engine.zoom(2.5); r.engine.setAngle(90); near(projected()[0], 0, 'fixture quarter turn pivot x'); near(projected()[1], 0, 'fixture quarter turn pivot y');
        r.engine.restoreState(Object.assign(r.engine.getState(), { x: 700, y: -420, angle: 67 })); const before = projected(); r.engine.setAngle(-123); near(projected()[0], before[0], 'fixture panned pivot x'); near(projected()[1], before[1], 'fixture panned pivot y');
        r.engine.recenter(); near(projected()[0], 0, 'fixture reset pivot x'); near(projected()[1], 0, 'fixture reset pivot y'); near(r.engine.getState().scale, 2.5, 'fixture preserved scale'); near(r.engine.getState().angle, 237, 'fixture preserved angle');
        for (const split of [true, false]) {
          r.engine.restoreState(Object.assign(r.engine.getState(), { split, x: 117, y: -79 })); await wait(25);
          near(r.engine.getState().x, 117, 'fixture legacy restore x split=' + split); near(r.engine.getState().y, -79, 'fixture legacy restore y split=' + split);
        }
      } finally { await r.close(); }
    });
    assert.deepEqual(env.errors, []);
    const report = { pass: !findings.length, caseCount: cases.length, cases, unresolvedBlockingFindings: findings, scope: 'Independent production read-only review. Shipped page, app, engine, gestures, real Bank SVG and IndexedDB persistence execute under JSDOM/fake-indexeddb. Transform projections are independently reconstructed from documented full-canvas CSS coordinates. Pane geometry and pointer capture are simulated. No browser, emulator, real phone or performance validation.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-v14-center-independent-review.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2)); if (findings.length) process.exitCode = 1;
  } finally { engine.destroy(); env.dom.window.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
