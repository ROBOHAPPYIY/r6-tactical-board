const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [], findings = [], wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-6, `${label}: ${a} != ${b}`);
async function run() {
  const env = await runtime(), { win, doc, engine, byId, click, until } = env, stage = byId('map-stage');
  let pointer = 12000;
  const captures = new Set(), originalBounds = win.HTMLElement.prototype.getBoundingClientRect;
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    if (['map-stage', 'map-left', 'map-right'].includes(this.id)) {
      const panel = byId('app').classList.contains('annotations-panel-open'), full = panel ? 512 : 800;
      const split = !byId('right-pane').hidden, width = split ? full / 2 : full;
      return { left: this.id === 'map-right' ? width : 0, top: 48, width: this.id === 'map-stage' ? full : this.id === 'map-right' && !split ? 0 : width, height: 264 };
    }
    return originalBounds.call(this);
  };
  stage.setPointerCapture = id => captures.add(id);
  stage.releasePointerCapture = id => { if (captures.delete(id)) env.fire(stage, 'lostpointercapture', id, 0, 0); };
  const tool = () => engine.getState().annotations;
  const atCenter = () => {
    const s = engine.getState(), box = s.coordinateSpace, center = s.centerPoint || [box[0] + box[2] / 2, box[1] + box[3] / 2], a = s.angle * Math.PI / 180, k = engine._fit * s.scale;
    const dx = center[0] - box[0] - box[2] / 2, dy = center[1] - box[1] - box[3] / 2;
    near(s.x + (dx * Math.cos(a) - dy * Math.sin(a)) * k, 0, 'indoor center x'); near(s.y + (dx * Math.sin(a) + dy * Math.cos(a)) * k, 0, 'indoor center y');
  };
  const json = value => JSON.stringify(value);
  async function contents() {
    const state = engine.getState(), floors = [...new Set([state.leftFloor, state.rightFloor])], out = { markers: state.markers };
    for (const floor of floors) out[floor] = { ink: (await engine.getDrawingFloorSnapshot(floor)).strokes, icons: (await engine.getAnnotationFloorSnapshot(floor)).records };
    return json(out);
  }
  function twoFingerPan(dx, dy, finish = true) {
    const p = ++pointer, q = ++pointer;
    env.fire(byId('map-left'), 'pointerdown', p, 80, 120); env.fire(byId('map-left'), 'pointerdown', q, 160, 120);
    env.fire(stage, 'pointermove', p, 80 + dx, 120 + dy); env.fire(stage, 'pointermove', q, 160 + dx, 120 + dy);
    if (finish) { env.fire(stage, 'pointerup', q, 160 + dx, 120 + dy); env.fire(stage, 'pointerup', p, 80 + dx, 120 + dy); }
    return { p, q };
  }
  async function check(name, fn) {
    try { await fn(); cases.push({ name, pass: true }); }
    catch (error) { const finding = { name, pass: false, error: error.stack || error.message }; cases.push(finding); findings.push(finding); }
  }
  try {
    await until(() => tool().ready); await wait(35);
    await check('recenter is an independent 46px bottom control outside map content, disabled before initial loading and available after loading', async () => {
      const html = fs.readFileSync(path.join(__dirname, '../mobile-app/web/index.html'), 'utf8'), initial = new JSDOM(html);
      try { assert.equal(initial.window.document.getElementById('recenter-map').disabled, true); } finally { initial.window.close(); }
      const button = byId('recenter-map'); assert.equal(button.parentElement.id, 'bottombar'); assert.equal(stage.contains(button), false); assert.equal(button.disabled, false);
      assert.ok(button.textContent.includes('复位')); assert.ok(button.getAttribute('aria-label').includes('中心'));
      const css = fs.readFileSync(path.join(__dirname, '../mobile-app/web/annotation-dock.css'), 'utf8'), styles = new JSDOM('<style>'+css+'</style>');
      try { const rule=Array.from(styles.window.document.styleSheets[0].cssRules).find(rule=>rule.selectorText==='#app:not(.portrait-ui) #recenter-map');assert.ok(rule);assert.equal(rule.style.width,'46px');assert.equal(rule.style.getPropertyValue('min-width'),'46px'); } finally { styles.window.close(); }
      const left = doc.createElement('div'), right = doc.createElement('div'), surface = doc.createElement('div'); surface.append(left, right);
      const unloaded = new win.MobileMapEngine({ left, right }); const before = json(unloaded.getState()); unloaded.recenter(); assert.equal(json(unloaded.getState()), before); unloaded.destroy(); unloaded.recenter();
    });
    await check('actual button returns a far-dragged single map to center while preserving zoom, rotation, floor and layer configuration', async () => {
      engine.zoom(2.6); engine.setAngle(67); env.stroke('left', [[400, 180], [5000, -4000]]);
      const before = engine.getState(); assert.ok(Math.abs(before.x) > 4000 && Math.abs(before.y) > 4000); click('recenter-map'); const after = engine.getState(); atCenter();
      near(after.scale, before.scale, 'scale'); near(after.angle, before.angle, 'angle'); assert.equal(after.leftFloor, before.leftFloor); assert.equal(json(after.layers), json(before.layers));
      assert.ok(byId('map-left').querySelector('.mobile-map-svg').style.transform.includes('translate(' + after.x + 'px,' + after.y + 'px) rotate(67deg)'));
    });
    await check('different floors in split view return together with exactly matching centered transforms', async () => {
      engine.setSplit(true); engine.setFloors(1, 2); await until(() => tool().ready && engine.getState().drawing.ready); twoFingerPan(-2600, 1900);
      const before = engine.getState(); click('recenter-map'); const after = engine.getState(); atCenter(); assert.equal(after.leftFloor, 1); assert.equal(after.rightFloor, 2);
      near(after.scale, before.scale, 'split scale'); near(after.angle, before.angle, 'split angle');
      assert.equal(byId('map-left').querySelector('.mobile-map-svg').style.transform, byId('map-right').querySelector('.mobile-map-svg').style.transform);
      assert.ok(byId('map-right').querySelector('.mobile-map-svg').style.transform.includes('translate(' + after.x + 'px,' + after.y + 'px)'));
    });
    await check('saved ink, red markers and per-instance icons survive recenter in pen, eraser, red-marker and annotation modes', async () => {
      engine.fit(); engine.setDrawingPane(0); await until(() => engine.getState().drawing.ready); engine.setDrawingMode('pen'); env.stroke('left', [[180, 160], [210, 170]]); engine.setDrawingMode('off');
      engine.setMarkerMode(true); env.stroke('left', [[200, 180]]); engine.setMarkerMode(false); engine.chooseAnnotation('equipment-attack-drone'); env.stroke('left', [[240, 190]]); assert.ok(tool().selectedRecord); engine.setAnnotationMode(false);
      const baseline = await contents(); assert.ok(engine.getState().markers.length); assert.ok((await engine.getDrawingFloorSnapshot(1)).strokes.length); assert.ok((await engine.getAnnotationFloorSnapshot(1)).records.length);
      for (const mode of ['pen', 'eraser', 'marker', 'annotation']) {
        if (mode === 'pen' || mode === 'eraser') engine.setDrawingMode(mode);
        else if (mode === 'marker') engine.setMarkerMode(true); else engine.setAnnotationMode(true);
        twoFingerPan(1700, -900); const before = engine.getState(); click('recenter-map'); const after = engine.getState(); atCenter();
        assert.equal(after.drawing.mode, before.drawing.mode, mode); assert.equal(after.markerMode, before.markerMode, mode); assert.equal(after.annotations.mode, before.annotations.mode, mode);
        assert.equal(await contents(), baseline, mode); assert.equal(byId('recenter-map').hidden, false); assert.equal(byId('recenter-map').disabled, false);
      }
      engine.setDrawingMode('off'); engine.setMarkerMode(false); engine.setAnnotationMode(false);
    });
    await check('recenter keeps the properties sidebar and unsaved draft open and uses its reduced viewport geometry', async () => {
      engine.setAnnotationMode(true); const record = (await engine.getAnnotationFloorSnapshot(1)).records[0]; assert.ok(record);
      const instance = byId('map-left').querySelector('[data-annotation-id="' + record.id + '"] > rect'); assert.ok(instance);
      const point = { x: +instance.getAttribute('x') + +instance.getAttribute('width') / 2, y: +instance.getAttribute('y') + +instance.getAttribute('height') / 2 };
      env.stroke('left', [[point.x, 48 + point.y]]); click('annotation-properties'); assert.equal(byId('annotation-property-form').hidden, false);
      const note = byId('annotation-note'); note.value = '复位仍保留未保存草稿'; note.dispatchEvent(new win.Event('input', { bubbles: true })); engine.resize();
      assert.equal(byId('map-left').getBoundingClientRect().width, 256); const priorScale = engine.getState().scale, priorAngle = engine.getState().angle; twoFingerPan(2200, 2100); click('recenter-map'); atCenter();
      assert.equal(byId('annotations-panel').hidden, false); assert.equal(byId('annotation-property-form').hidden, false); assert.equal(note.value, '复位仍保留未保存草稿');
      assert.equal(byId('map-left').getBoundingClientRect().width, 256); near(engine.getState().scale, priorScale, 'sidebar scale'); near(engine.getState().angle, priorAngle, 'sidebar angle');
      const actualFit = Math.min(256 / engine._info.viewBox[2], 264 / engine._info.viewBox[3]); near(engine._fit, actualFit, 'reduced fit'); click('annotations-close'); engine.setAnnotationMode(false); engine.resize();
    });
    await check('recenter cancels queued gesture frames and pointer captures, rejects old-finger updates and permits the next drag', async () => {
      await wait(35); const request = win.requestAnimationFrame, cancel = win.cancelAnimationFrame, frames = new Map(); let frameId = 80000;
      win.requestAnimationFrame = fn => { const id = ++frameId; frames.set(id, fn); return id; }; win.cancelAnimationFrame = id => frames.delete(id);
      try {
        const p = ++pointer; env.fire(byId('map-left'), 'pointerdown', p, 80, 120); env.fire(stage, 'pointermove', p, 3000, -1000); assert.equal(frames.size, 1); assert.ok(captures.has(p));
        click('recenter-map'); atCenter(); assert.equal(frames.size, 0); assert.equal(captures.size, 0); assert.equal(engine._transformFrame, null);
        env.fire(stage, 'pointermove', p, 5000, 5000); env.fire(stage, 'pointerup', p, 5000, 5000); atCenter();
        for (const fn of frames.values()) fn(); atCenter(); const resumed = engine.getState(); env.stroke('left', [[80, 110], [105, 125]]); near(engine.getState().x, resumed.x + 25, 'next x'); near(engine.getState().y, resumed.y + 15, 'next y'); assert.equal(frames.size, 0); assert.equal(captures.size, 0);
      } finally { win.requestAnimationFrame = request; win.cancelAnimationFrame = cancel; click('recenter-map'); }
    });
    await check('recenter cancels an active provisional pen stroke without creating ink or altering the chosen tool', async () => {
      engine.setDrawingMode('pen'); const baseline = await contents(), p = ++pointer; env.fire(byId('map-left'), 'pointerdown', p, 130, 120); env.fire(stage, 'pointermove', p, 155, 135); assert.ok(captures.has(p));
      click('recenter-map'); atCenter(); assert.equal(captures.size, 0); assert.equal(engine.getState().drawing.mode, 'pen'); env.fire(stage, 'pointerup', p, 155, 135); assert.equal(await contents(), baseline);
      assert.equal(byId('map-left').querySelectorAll('.map-drawing-preview').length, 0); engine.setDrawingMode('off');
    });
    await check('actual app load lifecycle disables recenter while loading and on error, and a successful retry enables it', async () => {
      const load = engine.loadMap; let rejectLoad;
      engine.loadMap = () => new Promise((resolve, reject) => { rejectLoad = reject; }); click('map-switch');
      const name = win.MobileMapData.maps.find(map => map.id === 'house').name; const card = Array.from(doc.querySelectorAll('.map-card')).find(el => el.querySelector('.map-card-copy>span').textContent === name); card.click();
      assert.equal(byId('recenter-map').disabled, true); assert.equal(stage.getAttribute('aria-busy'), 'true'); const before = json(engine.getState()); click('recenter-map'); assert.equal(json(engine.getState()), before);
      rejectLoad(new Error('independent probe simulated map read failure')); await until(() => !byId('retry-map').hidden); assert.equal(byId('recenter-map').disabled, true); assert.match(byId('message-title').textContent, /无法载入/);
      engine.loadMap = load; click('retry-map'); await until(() => byId('map-message').hidden && engine.getState().mapId === 'house'); assert.equal(byId('recenter-map').disabled, false); click('recenter-map'); atCenter();
    });
    assert.deepEqual(env.errors, []);
    const report = { pass: findings.length === 0, caseCount: cases.length, unresolvedBlockingFindings: findings, cases, scope: 'Independent read-only production review. Shipped page, app, engine, gestures and real map SVGs execute under JSDOM and fake IndexedDB. Sidebar geometry changes are simulated (400px panes become 256px); pointer capture and a controlled animation frame queue are simulated. No browser, emulator, Android device or FPS validation.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-v10-recenter-review.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2)); if (findings.length) process.exitCode = 1;
  } finally { engine.destroy(); env.dom.window.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
