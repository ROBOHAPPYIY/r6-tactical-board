const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { IDBFactory } = require('fake-indexeddb');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const drawings = require('../mobile-app/web/map-drawings.js');
const sharp = require('sharp');
const cases = [];
const near = (a, b, eps = 1e-7) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const snapshot = async r => (await r.engine.getDrawingFloorSnapshot(r.engine.getState().leftFloor)).strokes;
const plain = value => JSON.parse(JSON.stringify(value));
function ink(r, pane = 0) { return [...(pane ? r.right : r.left).querySelectorAll('.map-drawing-stroke')]; }
function shape(r, kind, points, pane = 0) { r.engine.setDrawingShape(kind); r.engine.setDrawingMode('pen'); for (const point of points) r.tap(pane, ...point); }
function closed(stroke) { assert.deepEqual(plain(stroke.points[0]), plain(stroke.points.at(-1))); }
async function fresh(body, options) { const r = await runtime(options); try { await body(r); } finally { await r.engine.flushDrawings(); await r.close(); } }
async function main() {
  await fresh(async r => {
    const e = r.engine; e.setDrawingColor('#0088ff'); e.setDrawingWidth(8); e.setDrawingShape('rectangle'); e.setDrawingMode('pen');
    r.tap(0, .2, .2); assert.equal(e.getState().drawing.shapeStep, 1); assert.equal(e.getState().drawing.shapePending, true); assert.equal(ink(r).length, 0); assert.equal((await snapshot(r)).length, 0); assert.match(e.getState().drawing.shapeHint, /对角/);
    const p = r.screen(0, .7, .7); r.fire(r.left, 'pointerdown', 901, p); r.fire(r.stage, 'pointermove', 901, r.screen(0, .8, .8));
    assert.equal(ink(r).length, 0); assert.match(r.left.querySelector('.map-drawing-preview').getAttribute('d'), /L900.0000,600.0000/);
    r.fire(r.stage, 'pointerup', 901, r.screen(0, .8, .8));
    const saved = await snapshot(r); assert.equal(saved.length, 1); closed(saved[0]); assert.equal(saved[0].points.length, 5); near(saved[0].width, 8 / .8 / 1000); assert.equal(saved[0].color, '#0088ff');
    assert.equal(e.getState().drawing.shapePending, false); assert.equal(e.getState().drawing.shapeStep, 0); assert.equal(r.left.querySelector('.map-drawing-preview'), null);
    cases.push('rectangle confirms two corner keypoints on release, previews without saving a dot, then commits one closed stroke using the freehand color and world-space width');
  });
  await fresh(async r => {
    const e = r.engine; shape(r, 'triangle', [[.2, .2], [.8, .2]]); assert.equal(e.getState().drawing.shapeStep, 2); assert.equal(ink(r).length, 0);
    r.tap(0, .5, .2); assert.equal(e.getState().drawing.shapeStep, 2); assert.match(e.getState().drawing.error, /关键点/); assert.equal(ink(r).length, 0);
    r.tap(0, .5, .8); assert.equal(ink(r).length, 1); assert.equal(e.getState().drawing.error, ''); const saved = await snapshot(r); closed(saved[0]); assert.equal(saved[0].points.length, 4);
    e.undoDrawing(); assert.equal(ink(r).length, 0); e.redoDrawing(); assert.equal(ink(r).length, 1); r.tap(0, .25, .25); r.tap(0, .7, .25); r.tap(0, .4, .7); assert.equal(ink(r).length, 2);
    cases.push('triangle waits for three vertices, rejects collinear final points while retaining the first two, and each completed shape is one undo/redo operation with continuous drawing available');
  });
  await fresh(async r => {
    shape(r, 'circle', [[.5, .5], [.65, .5]]); const saved = await snapshot(r), pts = saved[0].points; closed(saved[0]); assert.ok(pts.length >= 250 && pts.length <= 512);
    for (const p of pts) near(Math.hypot((p[0] - .5) * 1000, (p[1] - .5) * 500), 150, 1e-6);
    near(Math.max(...pts.map(p => p[1])), .8); near(Math.min(...pts.map(p => p[1])), .2);
    shape(r, 'circle', [[.85, .5], [.5, .5]]); const edge = (await snapshot(r))[1]; for (const p of edge.points) { assert.ok(p.every(v => v >= 0 && v <= 1)); near(Math.hypot((p[0] - .85) * 1000, (p[1] - .5) * 500), 150, 1e-6); }
    cases.push('circle is round in world coordinates on a non-square floor, samples smooth bounded paths, and reduces its whole radius at map edges instead of flattening or saving invalid coordinates');
  });
  await fresh(async r => {
    shape(r, 'trapezoid', [[.2, .2], [.8, .8]]); shape(r, 'trapezoid', [[.8, .8], [.2, .2]]); const saved = await snapshot(r); assert.equal(saved.length, 2);
    for (const stroke of saved) { closed(stroke); assert.equal(stroke.points.length, 5); const p = stroke.points; near(p[0][0], .35); near(p[1][0], .65); near(p[2][0], .8); near(p[3][0], .2); near(p[0][1], .2); near(p[2][1], .8); }
    cases.push('trapezoid uses the chosen bounding diagonal with a one-quarter inset top and is consistent when corners are picked in reverse order');
  });
  await fresh(async r => {
    const radians = d => d * Math.PI / 180, a = radians(170), b = radians(-170), center = [.5, .5];
    shape(r, 'sector', [center, [.5 + .15 * Math.cos(a), .5 + .3 * Math.sin(a)], [.5 + .3 * Math.cos(b), .5 + .6 * Math.sin(b)]]);
    const saved = await snapshot(r); assert.equal(saved.length, 1); const pts = saved[0].points; closed(saved[0]); assert.ok(pts.length < 25); assert.deepEqual(plain(pts[0]), center);
    for (const p of pts.slice(1, -1)) near(Math.hypot((p[0] - .5) * 1000, (p[1] - .5) * 500), 150, 1e-6);
    const lastArc = pts.at(-2); near(Math.atan2((lastArc[1] - .5) * 500, (lastArc[0] - .5) * 1000), b);
    shape(r, 'sector', [center, [.65, .5], [.35, .5]]); const semicircle = (await snapshot(r))[1]; assert.ok(Math.max(...semicircle.points.map(p => p[1])) > .79); assert.ok(Math.min(...semicircle.points.map(p => p[1])) >= .5 - 1e-9);
    cases.push('sector uses center, radius endpoint and final direction, keeps the first radius, crosses the angle wrap with the short arc, and chooses a stable clockwise semicircle for opposite rays');
  });
  await fresh(async r => {
    const e = r.engine; shape(r, 'rectangle', [[.2, .2]]); const before = e.getState();
    const a = r.screen(0, .3, .3), b = r.screen(0, .7, .7); r.fire(r.left, 'pointerdown', 1001, a); assert.ok(r.left.querySelector('.map-drawing-preview')); r.fire(r.left, 'pointerdown', 1002, b);
    assert.equal(e.getState().drawing.shapePending, false); assert.equal(r.left.querySelector('.map-drawing-preview'), null);
    r.fire(r.stage, 'pointermove', 1001, [a[0] + 15, a[1] + 5]); r.fire(r.stage, 'pointermove', 1002, [b[0] + 25, b[1] + 5]); r.fire(r.stage, 'pointerup', 1002, [b[0] + 25, b[1] + 5]); r.fire(r.stage, 'pointerup', 1001, [a[0] + 15, a[1] + 5]);
    assert.ok(e.getState().x !== before.x || e.getState().scale !== before.scale); assert.equal(ink(r).length, 0); e.fit(); r.tap(0, .2, .2); r.tap(0, .6, .7); assert.equal(ink(r).length, 1);
    cases.push('adding a second finger cancels the entire unfinished keypoint shape, retains pinch and drag, saves no accidental dot after release, and allows a fresh shape afterward');
  });
  await fresh(async r => {
    const e = r.engine; e.setSplit(true); e.setFloors(1, 2); await e.flushDrawings(); shape(r, 'triangle', [[.2, .3]], 0); r.tap(1, .7, .6);
    assert.equal(e.getState().drawing.pane, 1); assert.equal(e.getState().drawing.shapeStep, 1); assert.equal(r.left.querySelector('.map-drawing-preview'), null); assert.ok(r.right.querySelector('.map-drawing-preview')); r.tap(1, .2, .6); r.tap(1, .4, .2); assert.equal(ink(r, 0).length, 0); assert.equal(ink(r, 1).length, 1);
    const s = await e.getDrawingFloorSnapshot(2); near(s.strokes[0].points[0][0], .7); near(s.strokes[0].points[0][1], .6);
    cases.push('a touch in a different pane starts a new independent keypoint shape and never combines vertices from two floors or two view coordinate frames');
  });
  await fresh(async r => {
    const e = r.engine; shape(r, 'rectangle', [[.2, .2]]); e.zoom(1.3); assert.equal(e.getState().drawing.shapePending, false); assert.equal(ink(r).length, 0);
    e.fit(); r.tap(0, .3, .3); e.setAngle(30); assert.equal(e.getState().drawing.shapePending, false); e.fit(); r.tap(0, .3, .3); e.setDrawingShape('circle'); assert.equal(e.getState().drawing.shapePending, false); r.tap(0, .5, .5); e.cancelDrawingShape(); assert.equal(e.getState().drawing.shapePending, false);
    r.tap(0, .3, .3); e.setFloors(2, 1); assert.equal(e.getState().drawing.shapePending, false); await e.flushDrawings(); r.tap(0, .3, .3); await e.endDrawingSession(); assert.equal(e.getState().drawing.mode, 'off'); assert.equal(e.getState().drawing.shapePending, false); assert.equal((await e.getDrawingFloorSnapshot(2)).strokes.length, 0);
    cases.push('zoom, rotation, shape changes, explicit cancel, floor changes and leaving the drawing session discard only unfinished geometry without saving it');
  });
  await fresh(async r => {
    const e = r.engine; shape(r, 'rectangle', [[.2, .2], [.8, .8]]); e.setDrawingMode('eraser'); r.tap(0, .5, .5); assert.equal(ink(r).length, 1);
    r.tap(0, .5, .2); assert.equal(ink(r).length, 0); e.undoDrawing(); assert.equal(ink(r).length, 1); e.redoDrawing(); assert.equal(ink(r).length, 0);
    shape(r, 'circle', [[.5, .5], [.65, .5]]); e.setDrawingMode('eraser'); r.tap(0, .5, .5); assert.equal(ink(r).length, 1); r.tap(0, .65, .5); assert.equal(ink(r).length, 0);
    cases.push('hollow interiors do not catch the eraser, touching an outline removes the whole rectangle or circle, and the removal is undoable and redoable');
  });
  const factory = new IDBFactory();
  await fresh(async r => {
    const e = r.engine; e.setSplit(true); e.setFloors(1, 1); await e.flushDrawings(); e.setDrawingColor('#ff0000'); shape(r, 'rectangle', [[.2, .2], [.7, .7]], 0); e.setDrawingColor('#0000ff'); shape(r, 'circle', [[.5, .5], [.6, .5]], 1);
    assert.equal(ink(r, 0).length, 1); assert.equal(ink(r, 1).length, 1); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes[0].color, '#ff0000'); e.swapFloors(); assert.equal((await e.getDrawingFloorSnapshot(1)).strokes[0].color, '#0000ff');
    await e.endDrawingSession(); assert.equal(ink(r, 0)[0].getAttribute('stroke'), '#0000ff'); assert.equal(ink(r, 1)[0].getAttribute('stroke'), '#0000ff'); assert.equal(e.getState().drawing.canUndo, false);
    cases.push('same-floor panes can show different shapes, the left shape is the canonical saved floor, swapping panes swaps save priority, and ending the session retains that floor while dropping history');
  }, { factory });
  await fresh(async r => {
    const e = r.engine, saved = await snapshot(r); assert.equal(saved.length, 1); assert.equal(saved[0].color, '#0000ff'); assert.ok(saved[0].points.length > 250); assert.equal(e.getState().drawing.canUndo, false); assert.equal(e.getState().drawing.shapePending, false);
    e.clearDrawing(); await e.flushDrawings(); assert.equal((await snapshot(r)).length, 0);
    cases.push('real IndexedDB reloads geometry as existing version-2 strokes with no schema migration, pending keypoints or undo history; clearing persists normally');
  }, { factory });
  await fresh(async r => {
    const e = r.engine; e.zoom(1.5); e.setAngle(25); shape(r, 'rectangle', [[.4, .4], [.6, .6]]); const saved = await snapshot(r), stroke = saved[0]; near(stroke.points[0][0], .4); near(stroke.points[0][1], .4); near(stroke.points[2][0], .6); near(stroke.points[2][1], .6);
    const pathNode = ink(r)[0], before = pathNode.getAttribute('d'), worldWidth = +pathNode.getAttribute('stroke-width'); e.zoom(1.3); e.setAngle(61);
    assert.equal(ink(r)[0], pathNode); assert.equal(pathNode.getAttribute('d'), before); near(+pathNode.getAttribute('stroke-width'), worldWidth); assert.equal(r.left.querySelector('.map-drawing-layer').style.transform, r.left.querySelector('.mobile-map-svg').style.transform); assert.equal(pathNode.getAttribute('vector-effect'), null);
    cases.push('rotated and zoomed input inverse-projects shape vertices correctly and geometry reuses the exact map transform with scaling world-space line width and no coordinate drift');
  });
  await fresh(async r => {
    const e = r.engine; e.setDrawingColor('#ff0000'); e.setDrawingWidth(8); shape(r, 'rectangle', [[.2, .2], [.8, .8]]); r.win.eval(fs.readFileSync(path.join(__dirname, '../mobile-app/web/map-export.js'), 'utf8'));
    const api = r.win.MobileMapExport, low = await api.composeFloor(e, 1, {longEdge:4096}), high = await api.composeFloor(e, 1, {longEdge:6144});
    for (const frame of [low, high]) {
      const {data, info} = await sharp(Buffer.from(frame.svg), {unlimited:true}).png().raw().toBuffer({resolveWithObject:true});
      function pixel(x, y) { const off = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * info.channels; return [...data.subarray(off, off + 3)]; }
      assert.deepEqual(pixel(.5, .5), [128, 128, 128]); assert.deepEqual(pixel(.5, .2), [255, 0, 0]); assert.notDeepEqual(pixel(.5, .24), [255, 0, 0]);
      assert.equal(frame.strokes, 1); const doc = new r.win.DOMParser().parseFromString(frame.svg, 'image/svg+xml'); assert.equal(doc.querySelector('[data-export-layer="drawings"] path').getAttribute('fill'), 'none'); near(+doc.querySelector('[data-export-layer="drawings"] path').getAttribute('stroke-width'), 10);
    }
    const png = await sharp(Buffer.from(low.svg), {unlimited:true}).png().toBuffer(); fs.writeFileSync(path.join(__dirname, 'mobile-v12-geometry-export-4096.png'), png);
    e.setDrawingShape('triangle'); r.tap(0, .3, .3); r.tap(0, .7, .3); const previewExport = await api.composeFloor(e, 1, {longEdge:4096}); assert.equal(previewExport.svg, low.svg); e.cancelDrawingShape(); e.zoom(2); e.setAngle(42); const transformed = await api.composeFloor(e, 1, {longEdge:4096}); assert.equal(transformed.svg, low.svg);
    cases.push('real 4K and 6K PNG composition keeps hollow interiors, chosen outline color and scaled line width, excludes unfinished geometry and stays independent of viewport zoom or rotation');
  });
  const memory = drawings.createMemoryStore(); let fail = true;
  await fresh(async r => {
    shape(r, 'rectangle', [[.2, .2], [.8, .8]]); await r.engine.flushDrawings(); assert.match(r.engine.getState().drawing.error, /保存失败/); assert.equal(ink(r).length, 1); await assert.rejects(r.engine.getDrawingFloorSnapshot(1), /保存失败/);
    fail = false; await r.engine.flushDrawings(); assert.equal(r.engine.getState().drawing.error, ''); assert.equal((await snapshot(r)).length, 1); assert.equal(memory.snapshot()['annmap|floor|1'].version, 2);
    r.engine.setDrawingShape('freehand'); r.gesture(0, [[.3, .3], [.6, .3]]); const all = await snapshot(r); assert.equal(all.length, 2); assert.equal(all[1].points.length, 2);
    cases.push('geometry storage failures keep the visible outline, block incomplete exports and retry successfully, while returning to freehand keeps the original stroke behavior');
  }, { drawingStore: {get:key=>memory.get(key),put:(key,value)=>fail?Promise.reject(new Error('quota')):memory.put(key,value)} });
  const report = {pass:true,cases,scope:'Shipped drawing model, engine and pointer gestures in Node/JSDOM with fake-indexeddb and stubbed layout; real 4096/6144 PNG pixel assertions through sharp/librsvg. No browser, WebView, emulator or Android device execution.'};
  fs.writeFileSync(path.join(__dirname, 'mobile-v12-geometry-regression.json'), JSON.stringify(report,null,2)+'\n'); console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
