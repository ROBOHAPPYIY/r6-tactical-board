const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const web = process.argv[2] || path.join(__dirname, '../mobile-app/web');
const cases = [];
function close(a, b) { assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b); }
function array(value) { return JSON.parse(JSON.stringify(value)); }
function runtime() {
  const dom = new JSDOM('<!doctype html><main id="stage"><section id="lp"><div id="left"></div></section><section id="rp" hidden><div id="right"></div></section></main>', { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, left = win.document.getElementById('left'), right = win.document.getElementById('right'), stage = win.document.getElementById('stage');
  const leftRect = { left: 10, top: 20, width: 400, height: 360 }, rightRect = { left: 410, top: 20, width: 600, height: 360 };
  left.getBoundingClientRect = () => ({ ...leftRect }); right.getBoundingClientRect = () => ({ ...rightRect });
  win.eval(fs.readFileSync(path.join(web, 'map-data.js'), 'utf8'));
  win.eval(fs.readFileSync(path.join(web, 'gestures.js'), 'utf8'));
  win.eval(fs.readFileSync(path.join(web, 'map-engine.js'), 'utf8'));
  const fixtures = { offset: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="300 200 1000 500"><g id="Background"><rect x="300" y="200" width="1000" height="500"/></g><g id="Floor 1"/><g id="Floor 2"/></svg>' };
  const engine = new win.MobileMapEngine({ left, right, onChange(state) { win.document.getElementById('rp').hidden = !state.split; } });
  function meta(id) { return win.MobileMapData.maps.find(map => map.id === id) || { id, name: id, minFloorNumber: 1 }; }
  async function load(id) {
    if (fixtures[id]) win.__R6_OFFLINE__.maps[id] = fixtures[id];
    else win.eval(fs.readFileSync(path.join(web, 'img/maps', id + '.js'), 'utf8'));
    return engine.loadMap(meta(id));
  }
  function fire(target, type, id, clientX, clientY) {
    const event = new win.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: id, clientX, clientY, pointerType: 'touch', button: 0 }); target.dispatchEvent(event);
  }
  function tap(target, id, x, y) { fire(target, 'pointerdown', id, x, y); fire(stage, 'pointerup', id, x, y); }
  return { dom, win, left, right, stage, engine, leftRect, rightRect, load, fire, tap };
}
(async () => {
  const r = runtime(), { engine, left, right, stage, fire, tap } = r;
  try {
    await r.load('bank'); engine.setSplit(true);
    assert.equal(engine.getState().markerMode, false); assert.deepEqual(array(engine.getState().markers), []);
    tap(left, 1, 210, 200); assert.equal(engine.getState().markers.length, 0);
    engine.setMarkerMode(true); tap(left, 2, 210, 200);
    assert.equal(engine.getState().markers.length, 1);
    assert.equal(left.querySelectorAll('.map-marker').length, 1); assert.equal(right.querySelectorAll('.map-marker').length, 1);
    assert.equal(left.querySelector('.map-marker').dataset.markerId, right.querySelector('.map-marker').dataset.markerId);
    close(parseFloat(left.querySelector('.map-marker').style.left), 200); close(parseFloat(right.querySelector('.map-marker').style.left), 300);
    assert.equal(left.querySelector('.map-marker-dot').style.width, '10px'); assert.equal(left.querySelector('.map-marker').style.width, '44px');
    cases.push('marker editing is opt-in; a left-pane tap adds one shared marker at the same map coordinate in both unequal-width panes');

    const svg = left.querySelector('svg'); tap(right, 3, 710, 200);
    assert.equal(engine.getState().markers.length, 0); assert.equal(left.querySelectorAll('.map-marker').length, 0); assert.equal(right.querySelectorAll('.map-marker').length, 0); assert.strictEqual(left.querySelector('svg'), svg);
    cases.push('a right-pane tap removes the shared marker from both panes without replacing the map SVG');

    assert.equal(engine.toggleMarkerAt(11, 21, left), null); assert.equal(engine.getState().markers.length, 0);
    assert.equal(engine.toggleMarkerAt(-10, 200, left), null); assert.equal(engine.toggleMarkerAt(NaN, 200, left), null);
    cases.push('touches in letterboxing, outside the pane, or with invalid coordinates never add a marker');

    await r.load('offset'); engine.restoreState({ mapId: 'offset', split: true, angle: 90, scale: 2, x: 25, y: -35 });
    let result = engine.toggleMarkerAt(775, 205, right);
    assert.equal(result.action, 'added'); close(result.marker.x, 850); close(result.marker.y, 400);
    close(parseFloat(left.querySelector('.map-marker').style.left), 265); close(parseFloat(left.querySelector('.map-marker').style.top), 185);
    close(parseFloat(right.querySelector('.map-marker').style.left), 365); close(parseFloat(right.querySelector('.map-marker').style.top), 185);
    result = engine.toggleMarkerAt(295, 205, left); assert.equal(result.action, 'removed');
    cases.push('inverse projection handles a nonzero SVG origin, 90-degree rotation, zoom, pan, and deletion within a 44px touch target');

    engine.toggleMarkerAt(775, 205, right); const expected = array(engine.getState().markers);
    engine.setFloors(2, 1); engine.setLayers({ labels: false, details: false }); engine.setSplit(false); engine.zoom(1.3); engine.setAngle(137); engine.fit(); engine.setSplit(true);
    assert.deepEqual(array(engine.getState().markers), expected); assert.equal(left.querySelectorAll('.map-marker').length, 1); assert.equal(right.querySelectorAll('.map-marker').length, 1);
    r.leftRect.width = 500; r.win.dispatchEvent(new r.win.Event('resize'));
    assert.equal(left.querySelector('.map-marker-dot').style.width, '10px'); close(parseFloat(left.querySelector('.map-marker').style.left), 275); close(parseFloat(left.querySelector('.map-marker').style.top), 155);
    cases.push('floor, layer, split, fit, zoom, rotation, and resize operations retain marker coordinates and fixed red-dot size');

    const snapshot = engine.getState(); snapshot.markers[0].x = -999; snapshot.markers.push({ id: 'foreign', x: 500, y: 300 }); assert.deepEqual(array(engine.getState().markers), expected);
    const saved = { mapId: 'offset', markerMode: true, markers: [{ id: 'ok', x: 800, y: 450 }, { id: 'ok', x: 810, y: 450 }, { id: 'bad', x: NaN, y: 400 }, { id: 'outside', x: 299, y: 400 }, { id: 'string', x: '800', y: 450 }, { id: '<script>', x: 800, y: 450 }] };
    engine.setMarkerMode(false); engine.restoreState(saved); assert.equal(engine.getState().markerMode, false); assert.deepEqual(array(engine.getState().markers), [{ id: 'ok', x: 800, y: 450 }]);
    saved.markers[0].x = 900; assert.equal(engine.getState().markers[0].x, 800);
    engine.restoreState({ mapId: 'offset', markers: Array.from({ length: 250 }, (_, i) => ({ id: 'p' + i, x: 800, y: 450 })) }); assert.equal(engine.getState().markers.length, 200);
    assert.equal(engine.toggleMarkerAt(50, 160, left), null);
    engine.restoreState({ mapId: 'offset' }); assert.equal(engine.getState().markers.length, 0);
    cases.push('saved markers are copied, deduplicated, bounded to the viewBox and 200 entries, and validated; old v1 state stays compatible and never restores edit mode');

    engine.restoreState({ mapId: 'offset', markers: expected }); const state = JSON.parse(JSON.stringify(engine.getState()));
    await r.load('district'); assert.equal(engine.getState().markers.length, 0); assert.equal(engine.getState().markerMode, false); assert.equal(engine.restoreState(state), false);
    await r.load('offset'); engine.restoreState(state); assert.deepEqual(array(engine.getState().markers), expected); engine.restoreState(state); assert.deepEqual(array(engine.getState().markers), expected);
    cases.push('markers cannot leak across maps; serialized map state restores the same shared list idempotently');

    engine.clearMarkers(); engine.setMarkerMode(true); engine.setAngle(90); const angle = engine.getState().angle;
    tap(right, 10, 710, 200); assert.equal(engine.getState().markers.length, 1); tap(right, 11, 710, 200); assert.equal(engine.getState().markers.length, 0); assert.equal(engine.getState().angle, angle);
    fire(left, 'pointerdown', 12, 210, 200); fire(stage, 'pointermove', 12, 280, 200); fire(stage, 'pointerup', 12, 280, 200); assert.equal(engine.getState().markers.length, 0);
    fire(left, 'pointerdown', 13, 210, 200); fire(stage, 'pointercancel', 13, 210, 200); assert.equal(engine.getState().markers.length, 0);
    fire(left, 'pointerdown', 14, 170, 200); fire(right, 'pointerdown', 15, 750, 200); fire(stage, 'pointermove', 15, 780, 210); fire(stage, 'pointerup', 15, 780, 210); fire(stage, 'pointerup', 14, 170, 200); assert.equal(engine.getState().markers.length, 0);
    cases.push('captured right-pane taps edit the right coordinate frame; rapid edits do not trigger fit, while drag, cancellation, and two-finger gestures add no markers');

    engine.fit(); engine.toggleMarkerAt(260, 200, left); assert.equal(engine.getState().markers.length, 1); engine.clearMarkers();
    assert.equal(left.querySelectorAll('.map-marker').length, 0); assert.equal(right.querySelectorAll('.map-marker').length, 0); assert.equal(engine.getState().markers.length, 0);
    engine.destroy(); assert.equal(left.children.length, 0); assert.equal(right.children.length, 0); assert.equal(engine.toggleMarkerAt(260, 200, left), null);
    cases.push('clear and destroy remove both overlays and prevent stale marker updates');
  } finally { r.dom.window.close(); }
  const report = { pass: true, scope: 'Node/JSDOM executes actual engine and touch handlers with real Bank/District SVGs and stubbed layout rectangles; no browser rendering or Android device claim', cases };
  fs.writeFileSync(path.join(__dirname, 'mobile-marker-engine-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
