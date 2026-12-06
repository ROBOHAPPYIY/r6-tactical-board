/* Main-project acceptance of migrated stylus ink. Synthetic events and DOM
 * identity checks are regression evidence, not Huawei hardware/FPS claims. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const harness = require('./mobile-huawei-harness.cjs');
const clone = value => JSON.parse(JSON.stringify(value));
const cases = [];
const evidence = {};
const output = fs.existsSync(path.join(__dirname, '../mobile-app/web'))
  ? __dirname : path.resolve(__dirname, '../../../work');

function sameView(actual, expected) {
  for (const field of ['x', 'y', 'scale', 'angle']) assert.ok(Math.abs(actual[field] - expected[field]) < 1e-9, field + ' changed without pointer movement');
}

async function guardedPromotion(reason, rightPane) {
  const env = harness.runtime({ build: false, scripts: ['gestures.js'] });
  let view = { x: 13, y: -7, scale: 1.3, angle: 23 };
  const pane = rightPane ? env.right : env.left, rect = env.rect(rightPane ? 1 : 0);
  const first = [rect.left + 200, rect.top + 180], moved = [first[0] + 50, first[1] + 20], second = [moved[0] + 100, moved[1]];
  const binding = env.win.MobileGestures.bind(env.stage, {
    getState: () => view, setState: value => { view = value; },
    getBounds: event => event.target === env.right ? env.rect(1) : env.rect(0),
    penPolicy: () => ({ antiTouch: reason === 'area' ? 'strict' : 'standard' })
  });
  try {
    if (reason === 'hover') env.fire(pane, 'pointerover', 90, first, { pointerType: 'pen', buttons: 0 });
    if (reason === 'lift') {
      env.fire(pane, 'pointerdown', 90, first, { pointerType: 'pen' });
      env.fire(pane, 'pointerup', 90, first, { pointerType: 'pen', buttons: 0 });
    }
    const initial = clone(view);
    env.fire(pane, 'pointerdown', 1, first, reason === 'area' ? { width: 60, height: 60 } : {});
    assert.equal(binding.stats().suppressedTouches, 1);
    env.fire(env.stage, 'pointermove', 1, moved);
    sameView(view, initial);
    env.fire(pane, 'pointerdown', 2, second);
    assert.equal(binding.stats().promotedTouches, 1);
    const promoted = clone(view);
    // The first post-promotion event repeats its live position. It must not
    // shrink the map using the previously rejected pointerdown coordinate.
    env.fire(env.stage, 'pointermove', 1, moved);
    sameView(view, promoted);
    env.fire(env.stage, 'pointermove', 2, [second[0] + 30, second[1] + 10]);
    assert.ok(view.scale > promoted.scale, 'real two-finger movement still zooms');
    assert.ok(Math.abs(view.angle - promoted.angle) > 1, 'real two-finger movement still rotates');
    env.fire(env.stage, 'pointercancel', 1, moved);
    env.fire(env.stage, 'pointercancel', 2, second);
    assert.equal(binding.stats().pointerTypes.length, 0);
    cases.push(reason + (rightPane ? '/right-pane' : '/left-pane') + ': moving a suppressed first finger before promotion preserves the current pinch baseline; later pinch/rotation and cancellation work');
  } finally { binding.destroy(); env.win.close(); }
}

async function coalescedFallback(kind) {
  const env = harness.runtime(), errors = [];
  env.win.addEventListener('error', event => { errors.push(event.message); event.preventDefault(); });
  try {
    await env.load(); env.engine.setPenMode('on'); env.engine.setPenPolicy({ antiTouch: 'off' }); env.engine.setDrawingMode('pen');
    const first = env.engine.projectMapPoint({ x: .3, y: .4 }, 0), last = env.engine.projectMapPoint({ x: .6, y: .4 }, 0);
    for (const [type, target, point] of [['pointerdown', env.left, first], ['pointermove', env.stage, last], ['pointerup', env.stage, last]]) {
      const event = new env.win.Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { pointerId: 60, pointerType: 'pen', pressure: .6, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: point.x, clientY: point.y });
      if (kind === 'getter') Object.defineProperty(event, 'getCoalescedEvents', { get() { throw Error('vendor property unavailable'); } });
      else event.getCoalescedEvents = kind === 'throw' ? () => { throw Error('vendor coalescing unavailable'); } : () => ({ length: 1 });
      target.dispatchEvent(event);
    }
    const snapshot = await env.engine.getDrawingFloorSnapshot(env.engine.getState().leftFloor);
    assert.deepEqual(errors, []); assert.equal(snapshot.strokes.length, 1);
    assert.equal(snapshot.strokes[0].points.length, 2);
    for (const [index, expected] of [[0, [.3, .4]], [1, [.6, .4]]]) for (let axis = 0; axis < 2; axis++) assert.ok(Math.abs(snapshot.strokes[0].points[index][axis] - expected[axis]) < 1e-9);
    env.engine.undoDrawing(); assert.equal((await env.engine.getDrawingFloorSnapshot(env.engine.getState().leftFloor)).strokes.length, 0);
    env.engine.redoDrawing(); assert.deepEqual(clone(await env.engine.getDrawingFloorSnapshot(env.engine.getState().leftFloor)), clone(snapshot));
    cases.push('optional coalesced API ' + kind + ' falls back to primary pen samples without page errors; committed geometry and undo/redo remain intact');
  } finally { await env.close(); }
}

async function lateSecondLift() {
  const env = harness.runtime({ build: false, scripts: ['gestures.js'] });
  let clock = 1000, sequence = 0, pending = null, toggles = 0;
  const timers = new Map(), commits = [];
  env.win.Date.now = () => clock;
  env.win.setTimeout = (fn, delay) => { timers.set(++sequence, { fn, due: clock + delay }); return sequence; };
  env.win.clearTimeout = id => timers.delete(id);
  function advance(ms) {
    const until = clock + ms;
    while (true) {
      const next = [...timers.entries()].filter(([, timer]) => timer.due <= until).sort((a, b) => a[1].due - b[1].due)[0];
      if (!next) break;
      timers.delete(next[0]); clock = next[1].due; next[1].fn();
    }
    clock = until;
  }
  const binding = env.win.MobileGestures.bind(env.stage, {
    getState: () => ({ x: 0, y: 0, scale: 1, angle: 0 }), setState() {},
    penMode: () => 'pen', penPolicy: () => ({ antiTouch: 'off', doubleTap: true }),
    onStrokeStart(event) { pending = [event.clientX, event.clientY]; return true; },
    onStrokeEnd(event) { if (!event.cancelled && pending) commits.push(pending); pending = null; },
    onPenToggle() { toggles++; }
  });
  try {
    env.fire(env.left, 'pointerdown', 10, [200, 200], { pointerType: 'pen' }); advance(20);
    env.fire(env.stage, 'pointerup', 10, [200, 200], { pointerType: 'pen' }); advance(300);
    env.fire(env.left, 'pointerdown', 11, [205, 200], { pointerType: 'pen' }); advance(45);
    assert.deepEqual(commits, [[200, 200]], 'the first hold naturally expires while second pen is down');
    advance(45); env.fire(env.stage, 'pointerup', 11, [205, 200], { pointerType: 'pen' });
    assert.equal(binding.stats().penHoldActive, true, 'late second lift must be rescued');
    advance(350);
    assert.deepEqual(commits, [[200, 200], [205, 200]]); assert.equal(toggles, 0);
    assert.equal(binding.stats().penHoldActive, false); assert.equal(binding.stats().pointerTypes.length, 0);
    cases.push('first hold expiring between the second pen down and quick up preserves both point coordinates, commits the rescued point once and does not toggle or leave a pointer lock');
  } finally { binding.destroy(); env.win.close(); }
}

async function previewBatch() {
  const env = harness.runtime({ build: false });
  const api = env.win.MobileMapDrawings, drawing = api.create({ host: env.win, store: api.createMemoryStore() });
  try {
    drawing.configure({ mapId: 'harmonymap', box: harness.BOX, floors: [1, 2], split: false, panes: [env.left, env.right] });
    await drawing.flush(); drawing.setMode('pen');
    drawing.start(0, { x: .05, y: .5 }, 1, .1);
    const first = env.left.querySelector('.map-drawing-preview');
    for (let batch = 0; batch < 4; batch++) {
      const points = [], pressures = [];
      for (let index = 1; index <= 10; index++) { points.push({ x: .05 + (batch * 10 + index) * .004, y: .5 }); pressures.push(.1 + batch * .2); }
      drawing.moveMany(points, pressures);
      assert.strictEqual(env.left.querySelector('.map-drawing-preview'), first, 'coalesced samples must append rather than recreate existing preview nodes');
    }
    const layer = env.left.querySelector('.map-drawing-layer');
    assert.equal(layer._drawingPreviewState.consumed, 41, 'all accepted coalesced samples painted');
    assert.match(layer.lastElementChild.getAttribute('d'), /L310\.0000,450\.0000$/);
    assert.ok(layer.querySelectorAll('.map-drawing-preview').length <= 4);
    drawing.end(false, { x: .21, y: .5 });
    const saved = (await drawing.snapshot(1)).strokes[0];
    assert.equal(saved.points.length, 41); assert.equal(saved.pressures.length, 41);
    cases.push('coalesced pressure batches retain existing preview DOM nodes, append every accepted point and persist matching point/pressure arrays');

    // Cross MAX_POINTS with a single batch. Sampling compaction changes the
    // points array, so keeping an old prefix would leave mismatched geometry.
    drawing.start(0, { x: .01, y: .2 }, 1, .2);
    const beforeCompaction = env.left.querySelector('.map-drawing-preview');
    const many = Array.from({ length: 530 }, (_, index) => ({ x: .01 + (index % 2 ? .8 : .2), y: .2 + index * .001 }));
    drawing.moveMany(many, many.map((_, index) => index % 2 ? .8 : .2));
    assert.notStrictEqual(env.left.querySelector('.map-drawing-preview'), beforeCompaction, 'compaction must reconcile the whole preview');
    const state = layer._drawingPreviewState;
    assert.equal(state.consumed, state.stroke.points.length);
    assert.strictEqual(state.points, state.stroke.points);
    const last = many[many.length - 1];
    drawing.end(false, last);
    const compacted = (await drawing.snapshot(1)).strokes[1];
    assert.ok(compacted.points.length <= 512);
    assert.equal(compacted.points.length, compacted.pressures.length);
    assert.deepEqual(clone(compacted.points.at(-1)), [last.x, last.y]);
    evidence.compactedPoints = compacted.points.length;
    cases.push('batch sampling compaction rebuilds the preview from the new point array, preserves the final point and keeps pressure samples aligned');
  } finally { await drawing.flush(); drawing.destroy(); env.win.close(); }
}

function penStroke(env, side, points, rawPressures, id) {
  const engine = env.engine, pane = side ? env.right : env.left;
  const projected = points.map(point => { const p = engine.projectMapPoint({ x: point[0], y: point[1] }, side); assert.ok(p, 'loaded map point is projectable'); return [p.x, p.y]; });
  env.fire(pane, 'pointerdown', id, projected[0], { pointerType: 'pen', pressure: rawPressures[0] });
  const samples = projected.slice(1).map((point, index) => ({ clientX: point[0], clientY: point[1], pressure: rawPressures[index + 1] }));
  env.fire(env.stage, 'pointermove', id, projected.at(-1), { pointerType: 'pen', pressure: rawPressures.at(-1), coalesced: samples });
  env.fire(env.stage, 'pointerup', id, projected.at(-1), { pointerType: 'pen', buttons: 0, pressure: 0 });
  env.flush(3);
}

function inkGeometry(win, svg) {
  const doc = new win.DOMParser().parseFromString(svg, 'image/svg+xml');
  assert.equal(doc.querySelector('parsererror'), null);
  const root = doc.querySelector('[data-export-layer="drawings"]');
  assert.ok(root);
  return Array.from(root.querySelectorAll('path')).map(node => ({ d: node.getAttribute('d'), width: node.getAttribute('stroke-width') }));
}

async function backupRestoreExport() {
  const env = harness.runtime(), engine = env.engine, win = env.win;
  let preferences = { version: 1, currentMap: 'harmonymap', views: {} }, intent = null;
  try {
    await env.load();
    win.eval(harness.source('map-export.js')); win.eval(harness.source('tactical-backup.js'));
    const meta = Object.assign({}, harness.METAS[0], { revision: 1, viewBox: harness.BOX.slice(), floors: [1, 2, 3].map(id => ({ id, label: id + 'F' })) });
    const backup = win.MobileTacticalBackup.create({ host: win, engine, getMaps: () => [meta],
      getPreferences: () => preferences, setPreferences: async value => { preferences = clone(value); },
      journal: { get: async () => clone(intent), put: async value => { intent = clone(value); }, clear: async () => { intent = null; } }
    });
    engine.setPenPolicy({ antiTouch: 'off', doubleTap: false }); engine.setPenMode('on');
    engine.setSplit(false); engine.setFloors(1, 2); engine.fit(); env.flush(4); await engine.flushDrawings();
    engine.setDrawingMode('pen');
    const raw = [.03, 1.2, 5.5, 10.06], points = [[.1, .3], [.3, .3], [.5, .3], [.7, .3]];
    penStroke(env, 0, points, raw, 10);
    let saved = (await engine.getDrawingFloorSnapshot(1)).strokes;
    assert.equal(saved.length, 1);
    assert.deepEqual(clone(saved[0].pressures), [.03, 1, 1, 1]);
    penStroke(env, 0, points.map(point => [point[0], .6]), raw, 11);
    saved = clone((await engine.getDrawingFloorSnapshot(1)).strokes);
    assert.equal(saved.length, 2);
    assert.deepEqual(saved[1].pressures, [0, .12, .55, 1]);
    assert.ok(saved.every(stroke => stroke.pressures.length === stroke.points.length));
    engine.undoDrawing(); assert.equal((await engine.getDrawingFloorSnapshot(1)).strokes.length, 1);
    engine.redoDrawing(); assert.deepEqual(clone((await engine.getDrawingFloorSnapshot(1)).strokes), saved);
    cases.push('real pen pointer/coalesced events traverse gestures and engine into v2 ink; raw pressure 0.03–10.06 normalizes to 0–1 and undo/redo preserves it');

    engine.setDrawingMode('eraser');
    penStroke(env, 0, [[.3, .29], [.3, .31]], [.4, .4], 15);
    assert.equal((await engine.getDrawingFloorSnapshot(1)).strokes.length, 1);
    engine.undoDrawing(); assert.deepEqual(clone((await engine.getDrawingFloorSnapshot(1)).strokes), saved);
    engine.redoDrawing(); assert.equal((await engine.getDrawingFloorSnapshot(1)).strokes.length, 1);
    engine.undoDrawing(); engine.setDrawingMode('pen');
    cases.push('eraser still removes pressure ink and its undo/redo restores the complete point/pressure record through public engine methods');

    const before = await win.MobileMapExport.composeFloor(engine, 1, { longEdge: 4096 });
    const geometry = inkGeometry(win, before.svg);
    assert.ok(new Set(geometry.map(item => item.width)).size > 1, 'export keeps variable line widths');
    const document = clone(await backup.exportData(['harmonymap']));
    const floorInk = value => value.maps[0].drawings.floors.find(row => row.floor === 1).document.strokes;
    assert.deepEqual(floorInk(document), saved, 'production backup validator and cloning preserve optional pressures');
    assert.equal(/rawPressures|pressureRef|"undo"|"redo"/.test(JSON.stringify(document)), false);
    const preview = backup.previewImport(JSON.stringify(document));
    assert.deepEqual(clone(floorInk(preview.document)), saved);
    assert.equal(preview.summary.strokes, 2);
    engine.clearDrawing(); await engine.flushDrawings();
    assert.equal((await engine.getDrawingFloorSnapshot(1)).strokes.length, 0);
    const plan = await backup.planImport(JSON.stringify(document), 'replace');
    await backup.importData(JSON.stringify(document), 'replace', plan.token);
    assert.equal(intent, null);
    assert.deepEqual(clone((await engine.getDrawingFloorSnapshot(1)).strokes), saved);
    assert.equal(engine.getState().drawing.canUndo, false, 'restore must not retain editing history');
    const after = await win.MobileMapExport.composeFloor(engine, 1, { longEdge: 4096 });
    assert.deepEqual(inkGeometry(win, after.svg), geometry);
    assert.equal(after.strokes, 2);
    fs.mkdirSync(output, { recursive: true });
    const imagePath = path.join(output, 'mobile-huawei-migration-ink-restored-4k.png');
    await sharp(Buffer.from(after.svg)).png().toFile(imagePath);
    const image = await sharp(imagePath).metadata();
    assert.equal(Math.max(image.width, image.height), 4096);
    evidence.restoredImage = path.basename(imagePath); evidence.restoredPressureArrays = saved.map(stroke => stroke.pressures);
    cases.push('production TacticalBackup export→strict preview/plan→replace restore→complete-floor SVG→4K PNG retains stable IDs, coordinates, pressure widths and no history');

    const invalidPressure = clone(document); floorInk(invalidPressure)[0].pressures[0] = 5;
    const sanitized = backup.previewImport(invalidPressure).document;
    assert.equal('pressures' in floorInk(sanitized)[0], false);
    assert.deepEqual(clone(floorInk(sanitized)[0].points), saved[0].points);
    const invalidGeometry = clone(document); floorInk(invalidGeometry)[0].points[0][0] = 5;
    assert.throws(() => backup.previewImport(invalidGeometry), /坐标/);
    assert.deepEqual(clone((await engine.getDrawingFloorSnapshot(1)).strokes), saved);
    cases.push('real backup validation drops malformed optional pressure without deleting geometry; invalid coordinates still reject before mutating saved ink');

    engine.setSplit(true); engine.setFloors(1, 1); env.flush(4); await engine.flushDrawings(); engine.setDrawingMode('pen');
    penStroke(env, 1, [[.2, .8], [.4, .8], [.6, .8]], [.1, .4, .9], 12);
    assert.deepEqual(clone((await engine.getDrawingFloorSnapshot(1)).strokes), saved, 'right same-floor draft is not canonical until swapped');
    engine.swapFloors(); env.flush(4);
    const swapped = clone((await engine.getDrawingFloorSnapshot(1)).strokes);
    assert.equal(swapped.length, 3);
    assert.ok(swapped[2].pressures.length >= 3);
    const priorityBackup = await backup.exportData(['harmonymap']);
    assert.deepEqual(clone(floorInk(priorityBackup)), swapped);
    await engine.endDrawingSession();
    assert.equal(engine.getState().drawing.canUndo, false);
    assert.deepEqual(clone((await engine.getDrawingFloorSnapshot(1)).strokes), swapped);
    const repeat = await win.MobileMapExport.composeFloor(engine, 1, { longEdge: 4096 });
    assert.equal(repeat.strokes, 3);
    cases.push('same-floor panes keep independent pressure drafts; swapping transfers save priority, canonical backup/export follow the new left pane, and ending session drops undo only');

    const reopened = harness.runtime({ factory: win.indexedDB });
    try {
      await reopened.load(); reopened.engine.setFloors(1, 2); reopened.flush(4);
      assert.deepEqual(clone((await reopened.engine.getDrawingFloorSnapshot(1)).strokes), swapped);
      assert.equal(reopened.engine.getState().drawing.canUndo, false);
      reopened.win.eval(harness.source('map-export.js'));
      const persisted = await reopened.win.MobileMapExport.composeFloor(reopened.engine, 1, { longEdge: 4096 });
      assert.deepEqual(inkGeometry(reopened.win, persisted.svg), inkGeometry(win, repeat.svg));
      cases.push('a fresh engine/drawing core reloads persisted pressure records from the same fake IndexedDB with identical export geometry and no session undo');
    } finally { await reopened.close(); }
  } finally { await env.close(); }
}

(async () => {
  await guardedPromotion('hover', false);
  await guardedPromotion('hover', true);
  await guardedPromotion('lift', false);
  await guardedPromotion('area', false);
  for (const kind of ['throw', 'getter', 'malformed']) await coalescedFallback(kind);
  await lateSecondLift();
  await previewBatch();
  await backupRestoreExport();
  const result = { pass: true, cases, evidence,
    scope: 'Current production gestures, drawing core, map engine, unchanged TacticalBackup validator/restore and complete-floor export in JSDOM/fake-indexeddb; Sharp renders the restored SVG at 4K. Synthetic events, memory backup journal, no physical Huawei device, Android gallery, actual frame timing or real OEM pressure range claim.' };
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'mobile-huawei-migration-ink-regression.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
