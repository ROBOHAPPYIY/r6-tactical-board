/* Production engine/gesture replay with explicit, deterministic pane geometry. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const cases = [], plain = value => JSON.parse(JSON.stringify(value));
const box = [100, 200, 1000, 500];
const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 200 1000 500"><rect x="100" y="200" width="1000" height="500"/><g id="Floor 1"><text>One</text></g><g id="Floor 2"><text>Two</text></g></svg>';
const maps = [{ id: 'layoutmap', name: 'Layout Map', indoorFocus: { center: [.62, .43] } }, { id: 'nextmap', indoorFocus: { center: [.38, .55] } }];
const close = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-8, `${label}: ${a} != ${b}`);
async function runtime() {
  const dom = new JSDOM('<main id="stage"><section><div id="left"></div></section><section><div id="right"></div></section></main>', { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, doc = win.document, stage = doc.getElementById('stage'), left = doc.getElementById('left'), right = doc.getElementById('right');
  let orientation = 'landscape', split = false, hidden = false, rafId = 0, pointer = 0;
  const frames = new Map(), captures = new Set(), observers = [];
  win.indexedDB = new IDBFactory();
  win.requestAnimationFrame = fn => { frames.set(++rafId, fn); return rafId; };
  win.cancelAnimationFrame = id => frames.delete(id);
  win.ResizeObserver = class { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} disconnect() { this.disconnected = true; } };
  stage.setPointerCapture = id => captures.add(id); stage.releasePointerCapture = id => captures.delete(id);
  function frame() { return orientation === 'landscape' ? { left: 32, top: 58, width: 960, height: hidden ? 0 : 480 } : { left: 12, top: 92, width: 420, height: hidden ? 0 : 760 }; }
  function rect(side) {
    const r = frame();
    if (!split) return side ? { left: r.left, top: r.top, width: 0, height: 0 } : r;
    if (orientation === 'landscape') return { ...r, left: r.left + side * r.width / 2, width: r.width / 2 };
    return { ...r, top: r.top + side * r.height / 2, height: r.height / 2 };
  }
  left.getBoundingClientRect = () => rect(0); right.getBoundingClientRect = () => rect(1); stage.getBoundingClientRect = frame;
  win.MobileMapData = { maps, mapLayers: [] }; win.__R6_OFFLINE__ = { maps: {} };
  for (const name of ['annotation-catalog.js', 'gestures.js', 'map-drawings.js', 'map-annotations.js', 'map-engine.js']) win.eval(fs.readFileSync(path.join(web, name), 'utf8'));
  const engine = new win.MobileMapEngine({ left, right, onChange: value => { split = value.split; } });
  function effective() { return +left.querySelector('.mobile-map-svg').style.transform.match(/scale\(([^)]+)\)/)[1]; }
  function screen(side, x, y) {
    const s = engine.getState(), r = rect(side), k = effective(), a = s.angle * Math.PI / 180, dx = (x - .5) * box[2], dy = (y - .5) * box[3];
    return [r.left + r.width / 2 + s.x + (dx * Math.cos(a) - dy * Math.sin(a)) * k, r.top + r.height / 2 + s.y + (dx * Math.sin(a) + dy * Math.cos(a)) * k];
  }
  function center() { const s = engine.getState(), k = effective(), a = s.angle * Math.PI / 180; return [.5 + (-s.x * Math.cos(a) - s.y * Math.sin(a)) / k / box[2], .5 + (s.x * Math.sin(a) - s.y * Math.cos(a)) / k / box[3]]; }
  function fire(target, name, id, point) { const event = new win.Event(name, { bubbles: true, cancelable: true }); Object.assign(event, { pointerId: id, pointerType: 'touch', button: 0, clientX: point[0], clientY: point[1] }); target.dispatchEvent(event); }
  function gesture(side, points) { const id = ++pointer; fire(side ? right : left, 'pointerdown', id, screen(side, ...points[0])); for (const point of points.slice(1)) fire(stage, 'pointermove', id, screen(side, ...point)); fire(stage, 'pointerup', id, screen(side, ...points.at(-1))); }
  function tap(side, x, y) { gesture(side, [[x, y]]); }
  function raf() { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn()); }
  function resize() { observers.filter(observer => !observer.disconnected).forEach(observer => observer.fn()); win.dispatchEvent(new win.Event('resize')); }
  async function load(id = 'layoutmap') { win.__R6_OFFLINE__.maps[id] = source; await engine.loadMap(maps.find(meta => meta.id === id)); await engine.flushAnnotations(); await engine.flushDrawings(); raf(); }
  async function closeRuntime() { engine.destroy(); await new Promise(resolve => setImmediate(resolve)); win.close(); }
  await load();
  return { win, doc, engine, left, right, stage, rect, effective, center, screen, fire, gesture, tap, raf, resize, load, captures, close: closeRuntime, setOrientation(value) { orientation = value; }, setHidden(value) { hidden = value; } };
}
async function run() {
  const r = await runtime(), e = r.engine;
  try {
    e.setSplit(true); e.setFloors(1, 2); await e.flushAnnotations(); await e.flushDrawings(); r.raf();
    e.chooseAnnotation('equipment-attack-drone', { owner: 'op-brava' }); r.tap(0, .55, .45);
    e.setDrawingMode('pen'); r.gesture(0, [[.35, .4], [.45, .5]]); r.gesture(1, [[.55, .4], [.65, .5]]);
    e.setMarkerMode(true); const marker = e.toggleMarkerAt(...r.screen(1, .48, .62), r.right); assert.equal(marker.action, 'added');
    await e.flushAnnotations(); await e.flushDrawings();
    const annotationBefore = plain(await e.getAnnotationFloorSnapshot(1)), inkBefore = [plain(await e.getDrawingFloorSnapshot(1)), plain(await e.getDrawingFloorSnapshot(2))], markersBefore = plain(e.getState().markers);
    const saved = e.getState(); Object.assign(saved, { x: -74, y: 31, scale: 1.8, angle: 31 }); e.restoreState(saved); r.raf();
    const before = r.center(), scaleBefore = r.effective(), angleBefore = e.getState().angle;
    let token = e.beginLayoutChange(); r.setOrientation('portrait'); r.resize();
    close(r.effective(), scaleBefore, 'observer must not measure a half-completed transaction');
    assert.equal(e.endLayoutChange(token), true);
    r.center().forEach((value, index) => close(value, before[index], 'portrait center')); close(r.effective(), scaleBefore, 'portrait pixel scale'); assert.equal(e.getState().angle, angleBefore);
    assert.equal(r.rect(0).top + r.rect(0).height, r.rect(1).top); assert.equal(r.rect(0).left, r.rect(1).left);
    cases.push('landscape side-by-side to portrait stacked preserves the panned/rotated world center and actual map pixel scale while intermediate resize callbacks are suppressed');

    token = e.beginLayoutChange(); r.setOrientation('landscape'); assert.equal(e.endLayoutChange(token), true);
    r.center().forEach((value, index) => close(value, before[index], 'round-trip center')); close(r.effective(), scaleBefore, 'round-trip pixel scale');
    close(e.getState().x, saved.x); close(e.getState().y, saved.y); close(e.getState().scale, saved.scale);
    assert.deepEqual(plain(e.getState().markers), markersBefore); assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(1)), annotationBefore);
    assert.deepEqual([plain(await e.getDrawingFloorSnapshot(1)), plain(await e.getDrawingFloorSnapshot(2))], inkBefore);
    cases.push('portrait to landscape round trip has no accumulated center/zoom drift and preserves floor-specific drawing snapshots, annotation IDs/owners/sizes and shared world-coordinate markers');

    const first = e.beginLayoutChange(); r.setOrientation('portrait'); const latest = e.beginLayoutChange();
    assert.equal(e.endLayoutChange(first), false); assert.equal(e.endLayoutChange(latest), true); assert.equal(e.endLayoutChange(latest), false);
    close(r.effective(), scaleBefore); r.center().forEach((value, index) => close(value, before[index]));
    cases.push('rapid replacement layout transactions retain the first anchor and reject stale or reused completion tokens');

    e.fit(); e.setFloors(1, 2); await e.flushAnnotations(); await e.flushDrawings(); r.raf();
    e.setMarkerMode(true); e.clearMarkers(); const placed = e.toggleMarkerAt(...r.screen(1, .3, .6), r.right);
    close(placed.marker.x, box[0] + .3 * box[2]); close(placed.marker.y, box[1] + .6 * box[3]);
    for (const side of [0, 1]) { const dot = (side ? r.right : r.left).querySelector('.map-marker'), p = r.screen(side, .3, .6), rect = r.rect(side); close(parseFloat(dot.style.left) + rect.left, p[0]); close(parseFloat(dot.style.top) + rect.top, p[1]); }
    assert.equal(e.toggleMarkerAt(...r.screen(0, .3, .6), r.left).action, 'removed'); assert.equal(e.getState().markers.length, 0); e.undoMarkers();
    cases.push('bottom-pane marker inverse projection uses its vertical offset, both pane marker positions share the same world point, and top-pane deletion/undo synchronizes');

    const zoomAnchor = r.center(); e.zoom(1.7); r.center().forEach((value, index) => close(value, zoomAnchor[index])); e.zoom(1 / 1.7); r.center().forEach((value, index) => close(value, zoomAnchor[index]));
    const focus = r.screen(1, .62, .43); e.setAngle(90); const rotated = r.screen(1, .62, .43); focus.forEach((value, index) => close(rotated[index], value));
    e.recenter(); const centered = r.screen(1, .62, .43), rect = r.rect(1); close(centered[0], rect.left + rect.width / 2); close(centered[1], rect.top + rect.height / 2);
    assert.equal(r.left.querySelector('.mobile-map-svg').style.transform, r.right.querySelector('.mobile-map-svg').style.transform);
    cases.push('portrait toolbar zoom remains anchored at each pane center; rotation/recenter use the same indoor focus for both stacked floors and keep transforms synchronized');

    e.fit(); e.setDrawingMode('pen'); const priorInk = plain(await e.getDrawingFloorSnapshot(2)); r.gesture(1, [[.25, .4], [.35, .5]]); const afterInk = plain(await e.getDrawingFloorSnapshot(2));
    assert.equal(afterInk.strokes.length, priorInk.strokes.length + 1); close(afterInk.strokes.at(-1).points[0][0], .25); close(afterInk.strokes.at(-1).points[0][1], .4);
    e.chooseAnnotation('equipment-attack-drone'); r.tap(1, .7, .6); const bottomRecord = e.getState().annotations.selectedRecord; close(bottomRecord.x, .7); close(bottomRecord.y, .6); assert.equal(e.getState().annotations.pane, 1);
    cases.push('portrait bottom-pane pen coordinates and icon placement invert the correct pane frame and remain isolated on the selected floor');

    e.previewAnnotation({ condition: 'jammed', note: 'draft survives rotation' }); const beforeDraft = plain(await e.getAnnotationFloorSnapshot(2)), previewState = plain(e.getState().annotations.selectedRecord);
    token = e.beginLayoutChange(); r.setOrientation('landscape'); e.endLayoutChange(token);
    assert.equal(e.getState().annotations.propertyPreview, true); assert.equal(e.getState().annotations.selectedRecord.condition, 'jammed'); assert.deepEqual(plain(e.getState().annotations.selectedRecord), previewState);
    assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(2)), beforeDraft); e.cancelAnnotationPreview();
    const render = () => r.win.MobileMapAnnotations.renderExport(beforeDraft, r.doc, box, { referenceWidth: 1280 }).outerHTML;
    const exported = render(); token = e.beginLayoutChange(); r.setOrientation('portrait'); e.endLayoutChange(token); assert.equal(render(), exported);
    cases.push('layout changes preserve unsaved property preview and undo state, exclude preview from formal snapshots, and do not alter full-floor export SVG');

    e.setDrawingMode('pen'); const stableInk = plain(await e.getDrawingFloorSnapshot(2)), start = r.screen(1, .4, .5), moved = r.screen(1, .5, .5);
    r.fire(r.right, 'pointerdown', 700, start); r.fire(r.stage, 'pointermove', 700, moved); assert.equal(r.captures.size, 1);
    token = e.beginLayoutChange(); assert.equal(r.captures.size, 0); r.setOrientation('landscape'); r.resize(); e.endLayoutChange(token);
    r.fire(r.stage, 'pointermove', 700, [moved[0] + 50, moved[1] + 50]); r.fire(r.stage, 'pointerup', 700, moved);
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(2)), stableInk);
    cases.push('orientation while a pen pointer is captured cancels only the unfinished stroke, releases capture, and ignores its later pointermove/pointerup');

    e.setDrawingShape('triangle'); e.setDrawingMode('pen'); r.tap(0, .3, .4); assert.equal(e.getState().drawing.shapePending, true);
    token = e.beginLayoutChange(); assert.equal(e.getState().drawing.shapePending, false); r.setOrientation('portrait'); e.endLayoutChange(token);
    e.chooseAnnotation('structure-reinforce'); r.tap(1, .3, .4); assert.equal(e.getState().annotations.pendingStructure, true);
    token = e.beginLayoutChange(); assert.equal(e.getState().annotations.pendingStructure, false); r.setOrientation('landscape'); e.endLayoutChange(token);
    cases.push('layout changes discard an unfinished multi-keypoint geometric shape and an unfinished two-endpoint structure without committing either');

    e.setAnnotationMode(false); const panStart = r.screen(0, .5, .5); r.fire(r.left, 'pointerdown', 710, panStart); r.fire(r.stage, 'pointermove', 710, [panStart[0] + 18, panStart[1] + 12]);
    token = e.beginLayoutChange(); r.setOrientation('portrait'); e.endLayoutChange(token); const endedPan = plain(e.getState());
    r.fire(r.stage, 'pointermove', 710, [panStart[0] + 60, panStart[1] + 60]); r.fire(r.stage, 'pointerup', 710, panStart); close(e.getState().x, endedPan.x); close(e.getState().y, endedPan.y);
    e.fit(); e.setDrawingMode('pen'); const a = r.screen(1, .35, .45), b = r.screen(1, .65, .55), initialScale = e.getState().scale;
    r.fire(r.right, 'pointerdown', 711, a); r.fire(r.right, 'pointerdown', 712, b); r.fire(r.stage, 'pointermove', 712, [b[0] + 30, b[1] + 20]);
    r.fire(r.stage, 'pointerup', 712, [b[0] + 30, b[1] + 20]); r.fire(r.stage, 'pointerup', 711, a); assert.ok(e.getState().scale > initialScale); assert.equal(r.captures.size, 0);
    cases.push('a canceled map drag cannot resume in the new geometry, and a fresh bottom-pane two-finger pinch remains available while the pen tool is selected');

    e.fit(); e.chooseAnnotation('equipment-attack-drone'); r.tap(1, .6, .5); const dragBefore = plain(await e.getAnnotationFloorSnapshot(2)), dragStart = r.screen(1, .6, .5);
    r.fire(r.right, 'pointerdown', 720, dragStart); r.fire(r.stage, 'pointermove', 720, r.screen(1, .65, .55)); token = e.beginLayoutChange(); r.setOrientation('landscape'); e.endLayoutChange(token);
    r.fire(r.stage, 'pointerup', 720, dragStart); assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(2)), dragBefore);
    cases.push('orientation during an icon drag cancels the uncommitted position and preserves the saved icon record');

    const invisibleCenter = r.center(), invisibleScale = r.effective(); token = e.beginLayoutChange(); r.setHidden(true); assert.equal(e.endLayoutChange(token), false); close(r.effective(), invisibleScale);
    r.setOrientation('portrait'); r.setHidden(false); r.resize(); close(r.effective(), invisibleScale); r.center().forEach((value, index) => close(value, invisibleCenter[index]));
    const instantCenter = r.center(); r.setOrientation('landscape'); assert.equal(e.relayout(), true); r.center().forEach((value, index) => close(value, instantCenter[index]));
    cases.push('temporarily zero-height panes defer completion until visible, preserve the original anchor, and public relayout supports an immediate geometry change');

    e.fit(); e.setFloors(1, 1); await e.flushDrawings(); await e.flushAnnotations(); e.setDrawingShape('freehand'); e.setDrawingMode('pen');
    e.setDrawingPane(0); e.clearDrawing(); e.setDrawingPane(1); e.clearDrawing();
    r.gesture(0, [[.25, .35], [.35, .45]]); r.gesture(1, [[.5, .4], [.6, .5]]); r.gesture(1, [[.65, .5], [.75, .6]]);
    const inkPaths = () => [r.left, r.right].map(pane => [...pane.querySelectorAll('.map-drawing-layer [data-stroke-id]')].map(node => node.getAttribute('d')));
    const sameFloorPaths = inkPaths(), generation = e.getState().sourceGeneration; assert.deepEqual(sameFloorPaths.map(list => list.length), [1, 2]); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 1);
    token = e.beginLayoutChange(); r.setOrientation('portrait'); e.endLayoutChange(token);
    assert.deepEqual(inkPaths(), sameFloorPaths); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 1); assert.equal(e.getState().sourceGeneration, generation); assert.equal(e.getState().drawing.canUndo, true);
    e.swapFloors(); await e.flushDrawings(); assert.deepEqual(inkPaths(), sameFloorPaths.slice().reverse()); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 2);
    cases.push('same-floor dual-pane drawing drafts stay different through orientation, pane 0 remains the save authority, undo remains available, and swapping exchanges both drafts and authority');

    e.fit(); e.zoom(20); const clampedCenter = r.center(); token = e.beginLayoutChange(); r.setOrientation('landscape'); e.endLayoutChange(token);
    assert.ok(e.getState().scale >= .4 && e.getState().scale <= 20); r.center().forEach((value, index) => close(value, clampedCenter[index]));
    token = e.beginLayoutChange(); r.setOrientation('portrait'); e.endLayoutChange(token); assert.equal(e.getState().scale, 20); r.center().forEach((value, index) => close(value, clampedCenter[index]));
    cases.push('layout scaling obeys existing zoom limits while preserving the center world point even when the physical pixel scale must be clamped');

    e.fit(); token = e.beginLayoutChange(); r.setOrientation('portrait'); await r.load('nextmap'); assert.equal(e.endLayoutChange(token), true);
    const newFocus = r.screen(0, .38, .55), newRect = r.rect(0); close(newFocus[0], newRect.left + newRect.width / 2); close(newFocus[1], newRect.top + newRect.height / 2);
    assert.equal(e.getState().markers.length, 0);
    cases.push('a new map loaded during a pending layout transaction gets its own indoor center and never inherits the previous map anchor or markers');

    token = e.beginLayoutChange(); await r.load();
    const restoredView = e.getState(); Object.assign(restoredView, { x: -41, y: 29, scale: 1.6, angle: 24 }); e.restoreState(restoredView);
    assert.equal(e.endLayoutChange(token), true); close(e.getState().x, restoredView.x); close(e.getState().y, restoredView.y); close(e.getState().scale, restoredView.scale); close(e.getState().angle, restoredView.angle);
    cases.push('an explicitly restored saved view during slow map startup takes precedence over an older pending layout anchor and the new-map default center');

    token = e.beginLayoutChange(); e.destroy(); assert.equal(e.endLayoutChange(token), false); assert.equal(e.beginLayoutChange(), null); assert.equal(e.relayout(), false); r.resize();
    cases.push('destroy invalidates pending layout completion and late resize callbacks without rebuilding or reviving the map');

    const report = { pass: true, scope: 'Production engine, gestures, drawing/annotation cores and catalog in JSDOM with deterministic pane rectangles, simulated pointers/RAF/ResizeObserver and fake IndexedDB. No actual browser, device orientation sensor, Android touch or gallery claim.', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-v18-layout-engine-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { await r.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
