const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const web = path.join(__dirname, '../mobile-app/web'), drawingApi = require(path.join(web, 'map-drawings.js'));
const cases = [];
function close(a, b) { assert.ok(Math.abs(a - b) < 1e-5, a + ' != ' + b); }
function source(box) { return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + box.join(' ') + '"><g id="Background"><rect x="' + box[0] + '" y="' + box[1] + '" width="' + box[2] + '" height="' + box[3] + '"/></g><g id="Floor 1"/><g id="Floor 2"/><g id="Floor 3"/></svg>'; }
async function runtime(options = {}) {
  const dom = new JSDOM('<main id="stage"><section><div id="left"></div></section><section id="rp" hidden><div id="right"></div></section></main>', { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, left = win.document.getElementById('left'), right = win.document.getElementById('right'), stage = win.document.getElementById('stage');
  if (!options.fallback) win.indexedDB = options.factory || new IDBFactory();
  if (options.storage) Object.defineProperty(win, 'localStorage', { value: { getItem: key => options.storage.get(key) || null, setItem: (key, value) => options.storage.set(key, value) } });
  const rects = [{ left: 10, top: 20, width: 400, height: 300 }, { left: 410, top: 20, width: 600, height: 300 }];
  left.getBoundingClientRect = () => ({ ...rects[0] }); right.getBoundingClientRect = () => ({ ...rects[1] });
  const metas = [{ id: 'drawmap', name: 'Draw Map', minFloorNumber: 1, maxFloorNumber: 3, builtinViewBox: [100, 200, 1000, 500] }, { id: 'othermap', name: 'Other Map', minFloorNumber: 1, maxFloorNumber: 3, builtinViewBox: [100, 200, 1000, 500] }];
  win.MobileMapData = { maps: metas, mapLayers: [] }; win.__R6_OFFLINE__ = { maps: {} };
  for (const script of ['gestures.js', 'map-drawings.js', 'map-engine.js']) win.eval(fs.readFileSync(path.join(web, script), 'utf8'));
  const engine = new win.MobileMapEngine({ left, right, drawingStore: options.store, onChange: state => win.document.getElementById('rp').hidden = !state.split });
  async function load(id = 'drawmap', box = [100, 200, 1000, 500]) { win.__R6_OFFLINE__.maps[id] = source(box); await engine.loadMap(metas.find(meta => meta.id === id)); await engine.flushDrawings(); }
  let pointer = 0;
  function screen(side, nx, ny) {
    const pane = side ? right : left, svg = pane.querySelector('.mobile-map-svg'), state = engine.getState(), box = svg.getAttribute('viewBox').split(' ').map(Number), rect = rects[side];
    const scale = +svg.style.transform.match(/scale\(([^)]+)\)/)[1], a = state.angle * Math.PI / 180, x = (nx - .5) * box[2], y = (ny - .5) * box[3];
    return [rect.left + rect.width / 2 + state.x + (x * Math.cos(a) - y * Math.sin(a)) * scale, rect.top + rect.height / 2 + state.y + (x * Math.sin(a) + y * Math.cos(a)) * scale];
  }
  function fire(target, type, id, point) { const event = new win.Event(type, { bubbles: true, cancelable: true }); Object.assign(event, { pointerId: id, pointerType: 'touch', button: 0, clientX: point[0], clientY: point[1] }); target.dispatchEvent(event); }
  function draw(side, points) { const id = ++pointer, target = side ? right : left; fire(target, 'pointerdown', id, screen(side, ...points[0])); for (const point of points.slice(1)) fire(stage, 'pointermove', id, screen(side, ...point)); fire(stage, 'pointerup', id, screen(side, ...points.at(-1))); }
  function strokes(side) { return Array.from((side ? right : left).querySelectorAll('.map-drawing-stroke')); }
  async function closeRuntime() { await engine.flushDrawings(); engine.destroy(); await new Promise(resolve => setImmediate(resolve)); win.close(); }
  await load();
  return { dom, win, engine, left, right, stage, rects, load, screen, fire, draw, strokes, closeRuntime };
}
(async () => {
  const factory = new IDBFactory(); let r = await runtime({ factory }), reopened;
  try {
    let { engine } = r; engine.setSplit(true); engine.setFloors(1, 1); await engine.flushDrawings();
    assert.equal(engine.getState().drawing.ready, true); engine.setDrawingColor('#ff0000'); engine.setDrawingWidth(4); engine.setDrawingMode('pen');
    r.draw(0, [[.2, .3], [.4, .3]]); engine.setDrawingColor('#00aaee'); r.draw(1, [[.6, .7], [.8, .7]]);
    assert.equal(r.strokes(0).length, 1); assert.equal(r.strokes(1).length, 1); assert.equal(engine.getState().drawing.pane, 1);
    assert.equal(r.strokes(0)[0].getAttribute('stroke'), '#ff0000'); assert.equal(r.strokes(1)[0].getAttribute('stroke'), '#00aaee');
    assert.equal(engine.getState().x, 0); assert.equal(engine.getState().y, 0);
    cases.push('a one-finger stroke draws without panning, with selected color and width, while identical floors keep independent visible session drafts');

    engine.setFloors(2, 1); await engine.flushDrawings(); engine.setDrawingColor('#00ff00'); r.draw(0, [[.3, .6], [.6, .6]]);
    assert.equal(r.strokes(0).length, 1); assert.equal(r.strokes(0)[0].getAttribute('stroke'), '#00ff00'); assert.equal(r.strokes(1).length, 1);
    engine.setFloors(1, 1); await engine.flushDrawings(); assert.equal(r.strokes(0)[0].getAttribute('stroke'), '#00aaee'); assert.equal(r.strokes(1)[0].getAttribute('stroke'), '#00aaee');
    engine.setSplit(false); assert.equal(r.right.querySelector('.map-drawing-layer'), null); assert.equal(r.strokes(0).length, 1); engine.setSplit(true); await engine.flushDrawings(); assert.equal(r.strokes(1).length, 1);
    cases.push('a uniquely visible floor saves its current draft even from the right pane; revisiting and single/split changes load that floor canonical without affecting another floor');

    const worldWidth = +r.strokes(0)[0].getAttribute('stroke-width'); close(worldWidth, 10);
    engine.restoreState({ mapId: 'drawmap', split: true, leftFloor: 1, rightFloor: 1, x: 30, y: -10, scale: 2, angle: 90 });
    const overlay = r.left.querySelector('.map-drawing-layer'), svg = r.left.querySelector('.mobile-map-svg');
    assert.equal(overlay.style.transform, svg.style.transform); assert.equal(overlay.getAttribute('viewBox'), svg.getAttribute('viewBox')); close(+r.strokes(0)[0].getAttribute('stroke-width'), worldWidth); assert.equal(r.strokes(0)[0].getAttribute('vector-effect'), null);
    engine.setDrawingColor('#ffff00'); engine.setDrawingWidth(8); engine.setDrawingMode('pen'); r.draw(0, [[.6, .5], [.7, .5]]);
    assert.match(r.strokes(0)[1].getAttribute('d'), /^M700\.0000,450\.0000 L800\.0000,450\.0000/); close(+r.strokes(0)[1].getAttribute('stroke-width'), 10);
    cases.push('ink uses the exact map viewBox and transform, scales its world-space width with the map, and inverse-projects rotated zoomed input without drift');

    engine.fit(); engine.setFloors(3, 1); await engine.flushDrawings(); engine.setDrawingMode('pen');
    for (const y of [.3, .5, .7]) r.draw(0, [[.2, y], [.8, y]]);
    assert.equal(r.strokes(0).length, 3); engine.setDrawingMode('eraser'); r.draw(0, [[.5, .2], [.5, .8]]);
    assert.equal(r.strokes(0).length, 0); engine.undoDrawing(); assert.equal(r.strokes(0).length, 3); engine.redoDrawing(); assert.equal(r.strokes(0).length, 0); engine.undoDrawing(); assert.equal(r.strokes(0).length, 3);
    engine.setDrawingMode('pen'); r.draw(0, [[.1, .1], [.2, .1]]); assert.equal(engine.getState().drawing.canRedo, false); assert.equal(r.strokes(1).length, 1);
    cases.push('one eraser drag removes multiple whole strokes as one undoable operation, redo restores the erasure and a new pen action clears redo');

    engine.clearDrawing(); assert.equal(r.strokes(0).length, 0); engine.undoDrawing(); assert.equal(r.strokes(0).length, 4); engine.redoDrawing(); assert.equal(r.strokes(0).length, 0);
    await engine.flushDrawings(); await r.closeRuntime(); r = await runtime({ factory }); engine = r.engine; engine.setSplit(true); engine.setFloors(3, 1); await engine.flushDrawings();
    assert.equal(r.strokes(0).length, 0); assert.equal(r.strokes(1).length, 1); assert.deepEqual(r.strokes(1).map(stroke => stroke.getAttribute('stroke')), ['#00aaee']); assert.equal(engine.getState().drawing.canUndo, false); engine.undoDrawing(); assert.equal(r.strokes(0).length, 0);
    engine.setFloors(1, 1); await engine.flushDrawings(); assert.equal(r.strokes(0).length, 1); assert.deepEqual(r.strokes(0).map(stroke => stroke.getAttribute('data-stroke-id')), r.strokes(1).map(stroke => stroke.getAttribute('data-stroke-id'))); engine.setFloors(2, 1); await engine.flushDrawings(); assert.equal(r.strokes(0)[0].getAttribute('stroke'), '#00ff00');
    cases.push('default IndexedDB transactions persist one canonical per map and floor across restart; same-floor panes reopen alike, cleared ink never resurrects and histories are not persisted');

    engine.setFloors(1, 1); await engine.flushDrawings(); engine.setDrawingMode('pen'); r.draw(0, [[.5, .5], [.6, .5]]); assert.equal(engine.getState().drawing.canUndo, true);
    await r.load('othermap'); engine.setDrawingMode('pen'); r.draw(0, [[.4, .4], [.6, .4]]); await r.load('drawmap'); engine.setSplit(true); engine.setFloors(1, 1); await engine.flushDrawings();
    assert.equal(r.strokes(0).length, 2); assert.equal(r.strokes(1).length, 2); assert.deepEqual(r.strokes(0).map(stroke => stroke.getAttribute('data-stroke-id')), r.strokes(1).map(stroke => stroke.getAttribute('data-stroke-id'))); assert.equal(engine.getState().drawing.canUndo, false); assert.equal(engine.getState().drawing.canRedo, false); engine.undoDrawing(); assert.equal(r.strokes(0).length, 2);
    cases.push('switching maps retains each floor canonical, resumes same-floor panes from left-priority saved ink and clears undo and redo histories');

    engine.setDrawingMode('pen'); let before = r.strokes(0).length;
    r.fire(r.left, 'pointerdown', 101, r.screen(0, .4, .4)); r.fire(r.stage, 'pointermove', 101, r.screen(0, .6, .4)); assert.ok(r.left.querySelector('.map-drawing-preview'));
    const a = r.screen(0, .4, .4), b = r.screen(1, .6, .4); r.fire(r.right, 'pointerdown', 102, b); assert.equal(r.left.querySelector('.map-drawing-preview'), null);
    r.fire(r.stage, 'pointermove', 101, [a[0] + 20, a[1]]); r.fire(r.stage, 'pointermove', 102, [b[0] + 20, b[1]]); r.fire(r.stage, 'pointerup', 102, [b[0] + 20, b[1]]); r.fire(r.stage, 'pointermove', 101, [a[0] + 25, a[1]]); r.fire(r.stage, 'pointerup', 101, [a[0] + 25, a[1]]);
    assert.equal(r.strokes(0).length, before); assert.ok(Math.abs(engine.getState().x) > 0); r.draw(0, [[.3, .4], [.5, .4]]); assert.equal(r.strokes(0).length, before + 1);
    engine.fit(); engine.setDrawingMode('eraser'); before = r.strokes(0).length;
    r.fire(r.left, 'pointerdown', 103, r.screen(0, .3, .4)); assert.ok(r.strokes(0).length < before); r.fire(r.right, 'pointerdown', 104, r.screen(1, .6, .3)); assert.equal(r.strokes(0).length, before); r.fire(r.stage, 'pointerup', 104, r.screen(1, .6, .3)); r.fire(r.stage, 'pointerup', 103, r.screen(0, .3, .4));
    cases.push('a second finger cancels uncommitted pen or eraser changes, keeps two-finger map movement available, and drawing resumes only after all fingers lift');

    engine.setDrawingMode('pen'); before = r.strokes(0).length;
    r.fire(r.left, 'pointerdown', 105, r.screen(0, .5, .6)); r.fire(r.stage, 'pointermove', 105, r.screen(0, .7, .6)); await engine.endDrawingSession();
    assert.equal(r.left.querySelector('.map-drawing-preview'), null); assert.equal(r.strokes(0).length, before); assert.equal(engine.getState().drawing.mode, 'off'); assert.equal(engine.getState().drawing.canUndo, false);
    await r.load('drawmap', [300, 400, 2000, 1000]); engine.setSplit(true); engine.setFloors(1, 1); await engine.flushDrawings();
    assert.equal(r.strokes(0)[0].getAttribute('stroke'), '#00aaee'); assert.match(r.strokes(0)[0].getAttribute('d'), /^M1500\.0000,1100\.0000 L1900\.0000,1100\.0000/); close(+r.strokes(0)[0].getAttribute('stroke-width'), 20);
    assert.equal(r.left.querySelector('.map-drawing-layer').style.transform, r.left.querySelector('.mobile-map-svg').style.transform);
    cases.push('leaving the application cancels only unfinished input and clears histories; saved ink and widths remap proportionally when an updated map changes its viewBox');

    const memory = drawingApi.createMemoryStore(), failStore = { get: key => memory.get(key), put: (key, value) => failStore.fail ? Promise.reject(new Error('quota')) : memory.put(key, value), fail: true };
    reopened = await runtime({ store: failStore }); reopened.engine.setDrawingMode('pen'); reopened.draw(0, [[.3, .3], [.6, .3]]); await reopened.engine.flushDrawings();
    assert.match(reopened.engine.getState().drawing.error, /保存失败/); assert.equal(reopened.strokes(0).length, 1); failStore.fail = false; reopened.draw(0, [[.3, .6], [.6, .6]]); await reopened.engine.flushDrawings(); assert.equal(reopened.engine.getState().drawing.error, ''); assert.equal(memory.snapshot()['drawmap|floor|1'].strokes.length, 2); await reopened.closeRuntime(); reopened = null;
    cases.push('storage write failure remains visible without pretending success, and a later successful commit saves the complete current drawing');

    const sharedStorage = new Map(); reopened = await runtime({ fallback: true, storage: sharedStorage }); reopened.engine.setDrawingMode('pen'); reopened.draw(0, [[.2, .2], [.8, .2]]); await reopened.closeRuntime(); reopened = await runtime({ fallback: true, storage: sharedStorage }); assert.equal(reopened.strokes(0).length, 1); assert.equal(reopened.engine.getState().drawing.canUndo, false); await reopened.closeRuntime(); reopened = null;
    cases.push('the bounded localStorage fallback restores ink when IndexedDB is unavailable without storing undo steps');

    const sampleStore = drawingApi.createMemoryStore(); reopened = await runtime({ store: sampleStore }); reopened.engine.setDrawingMode('pen');
    const many = Array.from({ length: 1100 }, (_, i) => [.15 + .7 * i / 1099, i % 2 ? .45 : .55]); reopened.draw(0, many); await reopened.engine.flushDrawings();
    const stored = sampleStore.snapshot()['drawmap|floor|1'].strokes[0]; assert.ok(stored.points.length <= 512); assert.ok(stored.points.length > 1); assert.equal('strokes' in reopened.engine.getState().drawing, false); assert.ok(JSON.stringify(reopened.engine.getState()).length < 2000);
    reopened.engine.setMarkerMode(true); assert.equal(reopened.engine.getState().drawing.mode, 'off'); reopened.engine.setDrawingMode('pen'); assert.equal(reopened.engine.getState().markerMode, false);
    cases.push('long strokes are sampled to a bounded point count, normal view state contains no ink arrays, and marker/drawing edit modes remain mutually exclusive');

    const report = { pass: true, scope: 'Node/JSDOM executes shipped drawings, engine and pointer gestures with fake-indexeddb transactions and stubbed layout; no real browser rendering or Android device test', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-drawing-engine-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { await r.closeRuntime(); if (reopened) await reopened.closeRuntime(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
