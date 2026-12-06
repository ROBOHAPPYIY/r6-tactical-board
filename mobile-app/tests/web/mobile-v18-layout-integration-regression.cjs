/* Full shipped page + real engine/controller. Geometry/RO remain explicit doubles. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom'), { IDBFactory } = require('fake-indexeddb');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const cases = [], wait = ms => new Promise(resolve => setTimeout(resolve, ms)), plain = value => JSON.parse(JSON.stringify(value));
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < 1e-6, `${label}: ${a} != ${b}`);
async function fixture(options = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, doc = win.document, byId = id => doc.getElementById(id), app = byId('app');
  let width = 844, height = 390, engine, sequence = 1, pointer = 1000, active = null;
  const errors = [], observers = [], transactions = [];
  win.indexedDB = new IDBFactory(); win.fetch = async () => ({ ok: true, json: async () => ({ ok: true, installed: [] }) });
  win.__R6_DEVICE_ORIENTATION__ = { orientation: 'landscape', rotation: 90, sequence };
  if (options.storage) Object.entries(options.storage).forEach(([key,value]) => win.localStorage.setItem(key,value));
  if (options.configureHost) options.configureHost(win);
  Object.defineProperty(win, 'innerWidth', { get: () => width, configurable: true }); Object.defineProperty(win, 'innerHeight', { get: () => height, configurable: true });
  win.matchMedia = query => ({ matches: query.includes('orientation') ? height > width : true, addEventListener() {}, removeEventListener() {} });
  win.addEventListener('error', event => errors.push(event.message));
  function rect(x, y, w, h) { return { left: x, top: y, width: w, height: h }; }
  function footerHeight() { if (app.classList.contains('map-center-editing')) return (width <= 480 ? 96 : 64) + (app.classList.contains('portrait-save-warning') ? 44 : 0); return app.classList.contains('portrait-ui') ? 52 + (app.classList.contains('portrait-priority') ? 25 : 0) : 48; }
  function stageRect() {
    const portrait = app.classList.contains('portrait-ui'), hidden = app.classList.contains('controls-hidden'), panel = app.classList.contains('annotations-panel-open');
    if (hidden) return rect(0, 0, width, height);
    const split = !byId('right-pane').hidden;
    const top = portrait ? (split ? 58 : 0) : 48;
    const bottom = app.classList.contains('map-center-editing') ? (portrait ? 64 : 0) + footerHeight()
      : portrait ? (panel ? 64 + 340 : split ? 76 + footerHeight() : 0) : 48;
    return rect(0, top, portrait ? width : width - (panel ? 288 : 0), Math.max(0, height - top - bottom));
  }
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const s = stageRect(), split = !byId('right-pane').hidden, portrait = app.classList.contains('portrait-ui');
    if (this.id === 'map-stage') return s;
    if (this.id === 'map-left' || this.id === 'map-right') {
      const side = this.id === 'map-right' ? 1 : 0;
      if (side && !split) return rect(0, 0, 0, 0);
      if (!split) return s;
      return portrait ? rect(s.left, s.top + side * s.height / 2, s.width, s.height / 2) : rect(s.left + side * s.width / 2, s.top, s.width / 2, s.height);
    }
    if (this.id === 'bottombar') return rect(0, height - 62 - footerHeight(), width, footerHeight());
    if (this.id === 'annotations-panel') return this.hidden ? rect(0, 0, 0, 0) : rect(0, height - 402, width, 340);
    return rect(0, 0, width, height);
  };
  win.ResizeObserver = options.silentObserver
    /* Silent profile: the observer never delivers, so any geometry change must be
       driven by the public layout transaction instead of a resize notification. */
    ? class { constructor(callback) { this.callback = callback; this.nodes = new Map(); observers.push(this); } observe() {} unobserve() {} disconnect() { this.nodes.clear(); } }
    : class {
      constructor(callback) { this.callback = callback; this.nodes = new Map(); observers.push(this); }
      observe(node) { this.nodes.set(node, null); }
      disconnect() { this.nodes.clear(); }
    };
  function flushObservers() {
    let notified = 0;
    for (const observer of observers) {
      let changed = false;
      for (const [node, previous] of observer.nodes) { const r = node.getBoundingClientRect(), key = [r.width, r.height].join('|'); if (key !== previous) { observer.nodes.set(node, key); changed = true; } }
      if (changed) { observer.callback(); notified++; }
    }
    return notified;
  }
  async function settle() { for (let i = 0; i < 5; i++) { flushObservers(); await wait(110); } assert.equal(flushObservers(), 0, 'ResizeObserver must quiesce'); }
  const append = doc.head.appendChild.bind(doc.head);
  doc.head.appendChild = function (element) {
    append(element);
    if (element.tagName === 'SCRIPT') setImmediate(() => { try { win.eval(fs.readFileSync(path.join(web, new URL(element.src).pathname.replace(/^\/assets\//, '')), 'utf8')); element.onload?.(); } catch (error) { element.onerror?.(); } });
    return element;
  };
  for (const script of doc.querySelectorAll('script[src]')) {
    const file = script.getAttribute('src');
    if (file === 'app.js') {
      const Original = win.MobileMapEngine;
      win.MobileMapEngine = function (options) {
        engine = new Original(options); const begin = engine.beginLayoutChange.bind(engine), end = engine.endLayoutChange.bind(engine);
        engine.beginLayoutChange = function () { const token = begin(); active = token; transactions.push({ type: 'begin', token }); return token; };
        engine.endLayoutChange = function (token) { const complete = end(token); transactions.push({ type: 'end', token, complete }); if (complete && active === token) active = null; return complete; };
        return engine;
      };
    }
    win.eval(fs.readFileSync(path.join(web, file), 'utf8'));
  }
  const deadline = Date.now() + 10000;
  const started = () => engine && (options.expectStartupError ? !byId('retry-map').hidden
    : byId('map-message').hidden && engine.getState().drawing.ready && engine.getState().annotations.ready);
  while (!started()) { if (Date.now() > deadline) throw Error('full page did not initialize: ' + errors.join(';')); await wait(10); }
  await settle();
  const click = id => byId(id).click();
  function effective() { return +byId('map-left').querySelector('.mobile-map-svg').style.transform.match(/scale\(([^)]+)\)/)[1]; }
  function screen(side, x, y) { const s = engine.getState(), b = s.coordinateSpace, r = byId('map-' + (side ? 'right' : 'left')).getBoundingClientRect(), k = effective(), a = s.angle * Math.PI / 180, dx = (x - .5) * b[2], dy = (y - .5) * b[3]; return [r.left + r.width / 2 + s.x + (dx * Math.cos(a) - dy * Math.sin(a)) * k, r.top + r.height / 2 + s.y + (dx * Math.sin(a) + dy * Math.cos(a)) * k]; }
  function center() { const s = engine.getState(), b = s.coordinateSpace, k = effective(), a = s.angle * Math.PI / 180; return [.5 + (-s.x * Math.cos(a) - s.y * Math.sin(a)) / k / b[2], .5 + (s.x * Math.sin(a) - s.y * Math.cos(a)) / k / b[3]]; }
  function fire(target, name, id, p) { const event = new win.Event(name, { bubbles: true, cancelable: true }); Object.assign(event, { pointerId: id, pointerType: 'touch', button: 0, clientX: p[0], clientY: p[1] }); target.dispatchEvent(event); }
  function stroke(side, points) { const id = ++pointer, pane = byId('map-' + (side ? 'right' : 'left')); fire(pane, 'pointerdown', id, screen(side, ...points[0])); for (const p of points.slice(1)) fire(byId('map-stage'), 'pointermove', id, screen(side, ...p)); fire(byId('map-stage'), 'pointerup', id, screen(side, ...points.at(-1))); }
  async function orient(portrait) { width = portrait ? 390 : 844; height = portrait ? 844 : 390; win.dispatchEvent(new win.CustomEvent('r6-device-orientation', { detail: { orientation: portrait ? 'portrait' : 'landscape', rotation: portrait ? 0 : 90, sequence: ++sequence } })); win.dispatchEvent(new win.Event('resize')); await settle(); }
  return { win, doc, byId, app, engine, click, effective, center, screen, stroke, fire, settle, orient, errors, transactions, flushObservers, observers, active: () => active, stageRect, async close() { win.mobileApp.onAppLeave(); engine.destroy(); await wait(10); win.close(); } };
}
async function run() {
  const r = await fixture(), e = r.engine;
  try {
    r.click('compare-button'); await e.flushDrawings(); await e.flushAnnotations(); await r.settle(); e.fit();
    let camera = e.getState(); Object.assign(camera, { scale: 1.7, angle: 27, x: -31, y: 19 }); e.restoreState(camera); await r.settle();
    const anchor = r.center(), pixels = r.effective(); await r.orient(true); assert.equal(r.app.dataset.layout, 'portrait'); r.center().forEach((v, i) => near(v, anchor[i])); near(r.effective(), pixels);
    const upper = r.byId('map-left').getBoundingClientRect(), lower = r.byId('map-right').getBoundingClientRect(); near(lower.top, upper.top + upper.height); assert.equal(r.byId('drawing-pane').options[0].textContent.startsWith('上'), true);
    await r.orient(false); r.center().forEach((v, i) => near(v, anchor[i])); near(r.effective(), pixels);
    cases.push('full app resize/native dispatch and real controller/engine preserve a rotated panned center and pixel scale through landscape/portrait/landscape; pane 0 becomes upper and labels follow');

    e.fit(); r.click('drawing-button'); e.setDrawingShape('triangle');
    const centerPoint = r.center(); r.stroke(0, [[centerPoint[0] - .04, centerPoint[1] - .04]]); assert.equal(e.getState().drawing.shapePending, true, 'first triangle keypoint must survive UI shape-cancel visibility');
    r.stroke(0, [[centerPoint[0] + .04, centerPoint[1] - .04]]); r.stroke(0, [[centerPoint[0], centerPoint[1] + .04]]); assert.equal(e.getState().drawing.shapePending, false); assert.equal((await e.getDrawingFloorSnapshot(e.getState().leftFloor)).strokes.length, 1);
    cases.push('landscape real engine geometric keypoints survive controller rendering and commit a completed triangle without reopening or stranding a layout transaction');

    await r.orient(true); e.setDrawingShape('triangle'); const p = r.center(); r.stroke(1, [[p[0] - .03, p[1] - .03]]); assert.equal(e.getState().drawing.shapePending, true);
    r.stroke(1, [[p[0] + .03, p[1] - .03]]); r.stroke(1, [[p[0], p[1] + .03]]); assert.equal(e.getState().drawing.shapePending, false); await r.settle();
    assert.equal(r.byId('drawing-toolbar').hidden, false); assert.equal(r.byId('compare-floors').hidden, false); assert.equal(r.byId('view-actions').hidden, false);
    assert.equal(r.app.style.getPropertyValue('--portrait-footer-height'), '52px');
    cases.push('portrait drawing footer height is measured without canceling a geometric draft, and the completed lower-pane shape leaves floor/zoom controls reachable');

    e.setDrawingShape('freehand'); const inkBefore = plain(await e.getDrawingFloorSnapshot(e.getState().rightFloor)), point = r.center();
    r.stroke(1, [[point[0] - .03, point[1]], [point[0] + .03, point[1]]]); const inkAfter = plain(await e.getDrawingFloorSnapshot(e.getState().rightFloor)); assert.equal(inkAfter.strokes.length, inkBefore.strokes.length + 1);
    r.click('drawing-done'); await r.settle(); const oldX = e.getState().x; r.stroke(1, [[.48, .5], [.51, .5]]); assert.notEqual(e.getState().x, oldX);
    const immediateCount = (await e.getDrawingFloorSnapshot(e.getState().rightFloor)).strokes.length; r.click('drawing-button'); const immediate = r.center(); r.stroke(1, [[immediate[0] - .03, immediate[1]], [immediate[0] + .03, immediate[1]]]);
    assert.equal((await e.getDrawingFloorSnapshot(e.getState().rightFloor)).strokes.length, immediateCount + 1, 'tool tap immediately followed by map input must work'); r.click('drawing-done'); await r.settle();
    await r.orient(false); const landX = e.getState().x; r.stroke(0, [[.48, .5], [.51, .5]]); assert.notEqual(e.getState().x, landX);
    cases.push('entering and leaving pen mode settles footer changes, preserves completed ink, and allows fresh map dragging in portrait and landscape');

    e.fit(); const hiddenAnchor = r.center(), hiddenPixels = r.effective(); r.click('hide-controls'); await r.settle(); assert.equal(r.app.classList.contains('controls-hidden'), true);
    await r.orient(true); assert.equal(r.app.classList.contains('controls-hidden'), true); assert.equal(r.stageRect().top, 0);
    r.click('reveal-controls'); await r.settle(); assert.equal(r.app.classList.contains('controls-hidden'), false); assert.equal(r.byId('portrait-nav').hidden, false);
    r.center().forEach((v, i) => near(v, hiddenAnchor[i])); near(r.effective(), hiddenPixels);
    cases.push('hide-controls fullscreen survives physical orientation, reveals the portrait thumb navigation, and preserves the world center and pixel scale through chrome restoration');

    r.click('marker-button'); await r.settle(); assert.equal(r.byId('annotations-panel').hidden, false); assert.equal(r.app.style.getPropertyValue('--portrait-sheet-actual-height'), '340px');
    r.click('annotations-close'); await r.settle(); assert.equal(r.app.style.getPropertyValue('--portrait-sheet-actual-height'), '');
    const stable = r.transactions.length; await r.settle(); assert.equal(r.transactions.length, stable); assert.equal(r.errors.length, 0);
    cases.push('opening and closing the real annotation sheet reserves and releases its measured map space; observer callbacks then become idle with no recurring transaction or window error');

    e.fit(); e.chooseAnnotation('equipment-attack-drone'); r.stroke(1, [[.5, .5]]); const formal = plain(await e.getAnnotationFloorSnapshot(e.getState().rightFloor));
    r.click('annotation-properties'); await r.settle(); const note = r.byId('annotation-note'); note.value = 'portrait property draft'; note.dispatchEvent(new r.win.Event('input', { bubbles: true }));
    assert.equal(r.byId('annotation-property-form').hidden, false); assert.equal(e.getState().annotations.propertyPreview, true);
    await r.orient(false); assert.equal(note.value, 'portrait property draft'); assert.equal(r.byId('annotation-property-form').hidden, false); assert.equal(e.getState().annotations.propertyPreview, true);
    await r.orient(true); assert.equal(note.value, 'portrait property draft'); assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(e.getState().rightFloor)), formal);
    r.click('annotation-properties-cancel'); await r.settle(); assert.equal(e.getState().annotations.propertyPreview, false); assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(e.getState().rightFloor)), formal);
    cases.push('the real properties form keeps its unsaved input and live preview through portrait/landscape/portrait; cancel restores the unchanged persisted/exportable record');

    e.setAnnotationMode(false); e.fit(); await r.settle();
    const held = r.screen(1, .5, .5); r.fire(r.byId('map-right'), 'pointerdown', 9901, held); await wait(600); r.flushObservers();
    assert.equal(e.getState().annotations.mode, 'edit'); assert.equal(r.byId('annotations-panel').hidden, true);
    const destination = r.screen(1, .55, .55); r.fire(r.byId('map-stage'), 'pointermove', 9901, destination); r.fire(r.byId('map-stage'), 'pointerup', 9901, destination);
    near(e.getState().annotations.selectedRecord.x, .55, 'long-press continuous drag x'); near(e.getState().annotations.selectedRecord.y, .55, 'long-press continuous drag y');
    await r.settle(); assert.equal(r.byId('annotation-toolbar').hidden, false); assert.equal(r.app.style.getPropertyValue('--portrait-footer-height'), '52px'); assert.equal(r.byId('annotations-panel').hidden, true);
    cases.push('portrait browse long-press selects an icon and keeps that same pointer available for fine dragging; editor replacement waits for release and properties remain closed');

    assert.equal(r.byId('floor-chips').parentElement, r.byId('portrait-more-panel'));
    r.click('annotation-done'); assert.equal(r.byId('floor-chips').parentElement, r.byId('bottombar'));
    assert.match(r.byId('map-subtitle').textContent, /^Bank · 已内置$/);
    cases.push('after completing annotation the original floor switch returns to the thumb slot and the portrait title identifies the English map name and its bundled status');
    const report = { pass: true, cases, scope: 'Shipped index, every production script, actual offline Bank SVG, real engine/controller/cores and fake IndexedDB under JSDOM. Geometry, physical orientation events and ResizeObserver delivery are simulated; no browser layout/rendering, Android sensors/touch or device performance claim.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-v18-layout-integration-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { await r.close(); }
}
module.exports = { fixture };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
