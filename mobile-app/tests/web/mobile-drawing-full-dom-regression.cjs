const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const web = path.join(__dirname, '../mobile-app/web'), cases = [], database = new IDBFactory();
async function runtime(saved, options = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, doc = win.document, errors = [], byId = id => doc.getElementById(id); let engine;
  win.indexedDB = options.indexedDB || database;
  if (saved) for (const [key, value] of Object.entries(saved)) win.localStorage.setItem(key, value);
  win.addEventListener('error', event => errors.push(event.message));
  win.fetch = options.fetch || (async () => ({ ok: true, json: async () => ({ ok: true, installed: [] }) }));
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const split = !byId('right-pane').hidden, hidden = byId('app').classList.contains('controls-hidden'), width = split ? 400 : 800, height = hidden ? 360 : 264;
    if (this.id === 'map-left') return { left: 0, top: hidden ? 0 : 48, width, height };
    if (this.id === 'map-right') return { left: 400, top: hidden ? 0 : 48, width: split ? 400 : 0, height: split ? height : 0 };
    return { left: 0, top: 0, width: 800, height: 360 };
  };
  const append = doc.head.appendChild.bind(doc.head);
  doc.head.appendChild = function (element) {
    append(element);
    if (element.tagName === 'SCRIPT') setImmediate(() => { try { win.eval(fs.readFileSync(path.join(web, new URL(element.src).pathname.replace(/^\/assets\//, '')), 'utf8')); element.onload?.(); } catch (error) { element.onerror?.(); } });
    return element;
  };
  async function until(predicate) { const deadline = Date.now() + 12000; while (Date.now() < deadline) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); } throw new Error('Expected drawing state not reached: ' + byId('drawing-status').textContent + ' / ' + byId('message-detail').textContent); }
  const click = id => byId(id).click(), strokes = side => Array.from(byId('map-' + side).querySelectorAll('.map-drawing-stroke'));
  function change(id, value) { byId(id).value = String(value); byId(id).dispatchEvent(new win.Event(id === 'drawing-color' ? 'input' : 'change', { bubbles: true })); }
  function fire(target, type, id, x, y) { const event = new win.Event(type, { bubbles: true, cancelable: true }); Object.assign(event, { pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y }); target.dispatchEvent(event); }
  let pointer = 100;
  function stroke(side, points) { const id = ++pointer; fire(byId('map-' + side), 'pointerdown', id, ...points[0]); for (const point of points.slice(1)) fire(byId('map-stage'), 'pointermove', id, ...point); fire(byId('map-stage'), 'pointerup', id, ...points[points.length - 1]); }
  function storage() { win.mobileApp.saveState(); return Object.fromEntries(Array.from({ length: win.localStorage.length }, (_, index) => { const key = win.localStorage.key(index); return [key, win.localStorage.getItem(key)]; })); }
  async function ready(side) { engine.setDrawingPane(side); await until(() => engine.getState().drawing.ready); }
  async function choose(id) { click('map-switch'); const name = win.MobileMapData.maps.find(map => map.id === id).name; const card = Array.from(doc.querySelectorAll('.map-card')).find(el => el.querySelector('.map-card-copy>span').textContent === name); card.click(); await until(() => byId('map-message').hidden && engine.getState().mapId === id && engine.getState().drawing.ready); }
  for (const script of doc.querySelectorAll('script[src]')) {
    const file = script.getAttribute('src');
    if (file === 'app.js') { const Original = win.MobileMapEngine; win.MobileMapEngine = function (engineOptions) { engine = new Original(Object.assign({}, engineOptions, options.engineOptions || {})); return engine; }; }
    win.eval(fs.readFileSync(path.join(web, file), 'utf8'));
  }
  await until(() => byId('map-message').hidden && (engine.getState().drawing.ready || options.allowDrawingError && engine.getState().drawing.error));
  return { win, doc, dom, byId, click, change, fire, stroke, strokes, ready, choose, storage, errors, until, get engine() { return engine; } };
}
async function run() {
  const open = [];
  try {
    const env = await runtime(); open.push(env);
    env.click('compare-button'); env.engine.setFloors(1, 2); await env.ready(0); env.click('drawing-button');
    assert.equal(env.byId('drawing-toolbar').parentElement.id, 'bottombar'); assert.equal(env.byId('map-stage').contains(env.byId('drawing-toolbar')), false);
    env.change('drawing-color', '#00aaff'); env.change('drawing-width', 8);
    env.stroke('left', [[180, 160], [205, 170], [230, 180]]);
    assert.equal(env.strokes('left').length, 1); assert.equal(env.strokes('right').length, 0);
    assert.equal(env.strokes('left')[0].getAttribute('stroke'), '#00aaff'); assert.equal(env.byId('drawing-redo').getAttribute('aria-label'), '前进');
    cases.push('the shipped color/width controls draw on the real map and the 48px tool row stays inside the footer rather than overlaying the map');

    await env.ready(1); env.change('drawing-color', '#ffaa00'); env.stroke('right', [[600, 220], [630, 230], [650, 240]]);
    assert.equal(env.strokes('left').length, 1); assert.equal(env.strokes('right').length, 1);
    env.change('drawing-pane', 0); env.click('drawing-undo'); assert.equal(env.strokes('left').length, 0); assert.equal(env.strokes('right').length, 1);
    env.click('drawing-redo'); assert.equal(env.strokes('left').length, 1); assert.equal(env.strokes('right').length, 1);
    cases.push('different floors keep separate ink and undo/redo regardless of which pane displays them');

    env.click('swap-floors'); await env.ready(0);
    assert.equal(env.strokes('left')[0].getAttribute('stroke'), '#ffaa00'); assert.equal(env.strokes('right')[0].getAttribute('stroke'), '#00aaff');
    env.click('compare-button'); assert.equal(env.strokes('left')[0].getAttribute('stroke'), '#ffaa00');
    env.click('compare-button'); env.click('swap-floors'); await env.ready(0);
    assert.equal(env.strokes('left')[0].getAttribute('stroke'), '#00aaff'); assert.equal(env.strokes('right')[0].getAttribute('stroke'), '#ffaa00');
    cases.push('swapping the two floors moves their ink with them and a single-view round trip retains the current floor document');

    env.engine.setFloors(1, 1); await env.ready(1);
    assert.equal(env.strokes('left').length, 1); assert.equal(env.strokes('right').length, 1);
    env.click('drawing-clear'); assert.equal(env.strokes('left').length, 1); assert.equal(env.strokes('right').length, 0);
    env.click('drawing-undo'); assert.equal(env.strokes('left').length, 1); assert.equal(env.strokes('right').length, 1);
    env.click('drawing-redo'); assert.equal(env.strokes('left').length, 1); assert.equal(env.strokes('right').length, 0);
    env.click('drawing-undo'); env.engine.setFloors(1, 2); await env.ready(0);
    cases.push('two views of the same floor edit independently; clear, undo and redo affect only the chosen draft, and different-floor documents remain available');

    const oldPath = env.strokes('left')[0].getAttribute('d'), oldWidth = env.strokes('left')[0].getAttribute('stroke-width');
    const beforePinch = env.engine.getState();
    env.fire(env.byId('map-left'), 'pointerdown', 201, 100, 120); env.fire(env.byId('map-left'), 'pointerdown', 202, 300, 120);
    env.fire(env.byId('map-stage'), 'pointermove', 201, 130, 130); env.fire(env.byId('map-stage'), 'pointermove', 202, 330, 130);
    env.fire(env.byId('map-stage'), 'pointerup', 202, 330, 130); env.fire(env.byId('map-stage'), 'pointerup', 201, 130, 130);
    assert.ok(Math.abs(env.engine.getState().x - beforePinch.x - 30) < 1e-8); assert.ok(Math.abs(env.engine.getState().y - beforePinch.y - 10) < 1e-8); assert.equal(env.strokes('left').length, 1);
    env.engine.zoom(1.4); env.engine.setAngle(45);
    for (const side of ['left', 'right']) assert.equal(env.byId('map-' + side).querySelector('.map-drawing-layer').style.transform, env.byId('map-' + side).querySelector('.mobile-map-svg').style.transform);
    assert.equal(env.strokes('left')[0].getAttribute('d'), oldPath); assert.equal(env.strokes('left')[0].getAttribute('stroke-width'), oldWidth); assert.equal(env.strokes('left')[0].hasAttribute('vector-effect'), false);
    cases.push('two-finger dragging stays available in pen mode and ink shares the exact map transform so both position and thickness scale and rotate together');

    env.engine.fit(); env.change('drawing-pane', 0); env.click('drawing-eraser');
    // Fit intentionally returns to the complete canvas; the initial indoor
    // focus can differ. Erase the stored stroke's actual projected position.
    const erasePoint = (await env.engine.getDrawingFloorSnapshot(1)).strokes[0].points[1], eraseState = env.engine.getState(), eraseBox = eraseState.coordinateSpace, eraseRect = env.byId('map-left').getBoundingClientRect(), eraseScale = env.engine._fit * eraseState.scale;
    env.stroke('left', [[eraseRect.left + eraseRect.width / 2 + eraseState.x + (erasePoint[0] - .5) * eraseBox[2] * eraseScale, eraseRect.top + eraseRect.height / 2 + eraseState.y + (erasePoint[1] - .5) * eraseBox[3] * eraseScale]]);
    assert.equal(env.strokes('left').length, 0); assert.equal(env.strokes('right').length, 1);
    env.click('drawing-undo'); assert.equal(env.strokes('left').length, 1); env.click('drawing-redo'); assert.equal(env.strokes('left').length, 0);
    env.click('drawing-undo'); env.click('drawing-clear'); assert.equal(env.strokes('left').length, 0);
    env.click('drawing-undo'); assert.equal(env.strokes('left').length, 1); env.click('drawing-redo'); assert.equal(env.strokes('left').length, 0);
    assert.equal(env.strokes('right').length, 1); await env.engine.flushDrawings();
    cases.push('eraser and clear remove the selected pane only, each can be undone and advanced again, and the final deletion is committed');

    env.click('drawing-done'); env.click('marker-button'); env.click('annotation-red-point'); env.stroke('left', [[200, 180]]); env.engine.setMarkerMode(false);
    assert.equal(env.engine.getState().markers.length, 1);
    await env.choose('house'); assert.equal(env.strokes('left').length, 0); await env.choose('bank');
    await env.ready(1); assert.equal(env.strokes('left').length, 0); assert.equal(env.strokes('right').length, 1); assert.equal(env.engine.getState().drawing.canUndo, false); assert.equal(env.engine.getState().drawing.canRedo, false);
    assert.equal(env.engine.getState().markers.length, 1);
    cases.push('switching maps restores saved ink and saved erasures without retaining undo/redo steps or altering synchronized red markers');

    env.click('drawing-button'); env.stroke('right', [[550, 200], [580, 210]]); assert.equal(env.strokes('right').length, 2);
    env.win.mobileApp.onAppLeave(); await env.engine.flushDrawings();
    assert.equal(env.engine.getState().drawing.mode, 'off'); assert.equal(env.engine.getState().drawing.canUndo, false); assert.equal(env.engine.getState().drawing.canRedo, false); assert.equal(env.strokes('right').length, 2);
    const saved = env.storage(); env.engine.destroy();
    const reopened = await runtime(saved); open.push(reopened); await reopened.ready(1);
    assert.equal(reopened.strokes('left').length, 0); assert.equal(reopened.strokes('right').length, 2); assert.equal(reopened.engine.getState().drawing.canUndo, false); assert.equal(reopened.engine.getState().markers.length, 1);
    reopened.click('drawing-button'); reopened.click('drawing-clear'); await reopened.engine.flushDrawings();
    const clearedPrefs = reopened.storage(); reopened.engine.destroy();
    const cleared = await runtime(clearedPrefs); open.push(cleared); await cleared.ready(1);
    assert.equal(cleared.strokes('left').length, 0); assert.equal(cleared.strokes('right').length, 0); assert.equal(cleared.engine.getState().drawing.canUndo, false);
    assert.equal(cleared.byId('drawing-color').value, '#ffaa00'); assert.equal(cleared.byId('drawing-width').value, '8');
    cases.push('IndexedDB-backed frontend restarts retain completed ink and deletion results, discard history, and preserve tool preferences');

    for (const env of open) assert.equal(env.errors.length, 0);
    const report = { pass: true, scope: 'JSDOM runs shipped page/engine/gestures with real map SVGs and fake-indexeddb transaction semantics; layout and native update API are simulated, no browser rendering or Android device test', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-drawing-full-dom-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { for (const env of open) { env.engine?.destroy(); env.dom.window.close(); } }
}
module.exports = { runtime, database };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
