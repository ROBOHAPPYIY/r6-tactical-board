/* Transient base-map raster hints. Synthetic pointers/RAF prove lifecycle and
 * data invariants; they do not measure Huawei WebView GPU memory or FPS. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [], plain = value => JSON.parse(JSON.stringify(value));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function near(a, b, name) { assert.ok(Math.abs(a - b) < 1e-7, name + ': ' + a + ' != ' + b); }
function svgs(env) { return Array.from(env.stage.querySelectorAll('.mobile-map-svg')); }
function hinted(env) { return svgs(env).map(svg => svg.style.getPropertyValue('will-change')); }
function expectHints(env, active) { assert.deepEqual(hinted(env), svgs(env).map(() => active ? 'transform' : '')); }
function point(env, side, x, y) { const p = env.engine.projectMapPoint({ x, y }, side); return [p.x, p.y]; }
function beginDrag(env, side = 0) {
  const id = env.nextPointer(), pane = side ? env.right : env.left, p = point(env, side, .45, .45);
  env.fire(pane, 'pointerdown', id, p); env.fire(env.stage, 'pointermove', id, [p[0] + 25, p[1] + 15]);
  return { id, p, end() { env.fire(env.stage, 'pointerup', id, [p[0] + 25, p[1] + 15]); } };
}
async function run() {
  const env = harness.runtime(), e = env.engine;
  try {
    await env.load(); expectHints(env, false);
    const p = point(env, 0, .5, .5), id = env.nextPointer();
    env.fire(env.left, 'pointerdown', id, p); expectHints(env, false);
    env.fire(env.stage, 'pointermove', id, p); expectHints(env, false);
    env.fire(env.stage, 'pointerup', id, p); e.zoom(1.1); expectHints(env, true); e.setAngle(15); expectHints(env, false); env.flush(4);
    cases.push('idle/stationary touch do not hint; toolbar zoom owns a short burst and a separate programmatic rotation/reset releases it');

    const before = e.getState(), base = svgs(env)[0], writes = [];
    const set = base.style.setProperty.bind(base.style), remove = base.style.removeProperty.bind(base.style);
    base.style.setProperty = function (name, value, priority) { if (name === 'will-change') writes.push(value); return set(name, value, priority); };
    base.style.removeProperty = function (name) { if (name === 'will-change') writes.push('removed'); return remove(name); };
    const drag = beginDrag(env); expectHints(env, true);
    for (let index = 0; index < 20; index++) env.fire(env.stage, 'pointermove', drag.id, [drag.p[0] + 25 + index, drag.p[1] + 15]);
    assert.deepEqual(writes, ['transform'], 'one acquisition per continuous gesture');
    for (const overlay of env.stage.querySelectorAll('.map-drawing-layer,.map-annotation-layer,.map-marker-layer')) assert.equal(overlay.style.willChange, '');
    env.flush(); near(e.getState().x, before.x + 44, 'drag x'); near(e.getState().y, before.y + 15, 'drag y');
    drag.end(); expectHints(env, false); assert.deepEqual(writes, ['transform', 'removed']);
    const finalTransform = base.style.transform; env.flush(4); assert.equal(base.style.transform, finalTransform); expectHints(env, false);
    base.style.setProperty = set; base.style.removeProperty = remove;
    cases.push('actual drag promotes only base SVG once, keeps existing camera geometry and releases before idle without per-move hint writes');

    e.setSplit(true); e.setFloors(1, 2); e.fit(); env.flush(4);
    const a = env.nextPointer(), b = env.nextPointer(), rect = env.rect(1), first = [[rect.left + 280, rect.top + 200], [rect.left + 440, rect.top + 220]], next = [first[0], [first[1][0] + 50, first[1][1] + 40]];
    const initial = e.getState(), local = pair => pair.map(p => ({ x: p[0] - rect.left - rect.width / 2, y: p[1] - rect.top - rect.height / 2 }));
    env.fire(env.right, 'pointerdown', a, first[0]); env.fire(env.right, 'pointerdown', b, first[1]); expectHints(env, false);
    env.fire(env.stage, 'pointermove', b, next[1]); expectHints(env, true); env.flush();
    const expected = env.win.MobileGestures.pinch(initial, local(first), local(next), .4, 20);
    for (const field of ['x', 'y', 'scale', 'angle']) near(e.getState()[field], expected[field], 'pinch ' + field);
    const paired = svgs(env).map(svg => svg.style.transform); assert.equal(paired[0], paired[1]);
    env.fire(env.stage, 'pointerup', a, first[0]); env.fire(env.stage, 'pointerup', b, next[1]); expectHints(env, false); env.flush(4); assert.deepEqual(svgs(env).map(svg => svg.style.transform), paired);
    cases.push('real two-pointer right-pane pinch/rotation promotes both visible floor SVGs with identical transforms and unchanged pinch math, then clears');

    const cancelled = beginDrag(env, 1); expectHints(env, true);
    env.fire(env.stage, 'pointercancel', cancelled.id, cancelled.p); expectHints(env, false); env.flush(4); expectHints(env, false);
    const lost = beginDrag(env); expectHints(env, true); env.fire(env.stage, 'lostpointercapture', lost.id, lost.p); expectHints(env, false); env.flush(4);
    cases.push('pointercancel and lost capture release hints and queued final camera work cannot restore them');

    e.setPenMode('on'); e.setDrawingMode('pen');
    const pen = env.nextPointer(), from = point(env, 0, .2, .3), to = point(env, 0, .7, .3);
    env.fire(env.left, 'pointerdown', pen, from, { pointerType: 'pen', pressure: .2 }); await wait(580); expectHints(env, false);
    env.fire(env.stage, 'pointermove', pen, to, { pointerType: 'pen', pressure: .8 }); expectHints(env, false);
    env.fire(env.stage, 'pointerup', pen, to, { pointerType: 'pen', buttons: 0 }); expectHints(env, false);
    assert.ok((await e.getDrawingFloorSnapshot(1)).strokes.length);
    const cameraInPen = beginDrag(env); expectHints(env, true); cameraInPen.end(); expectHints(env, false);
    e.setDrawingMode('off'); e.setPenMode('off');
    cases.push('holding/writing a pressure pen stroke does not promote the map, while finger camera movement in pen mode uses the same temporary hint');

    const transitions = [
      ['floors', () => e.setFloors(2, 3)], ['split', () => e.setSplit(false)], ['layout', () => e.endLayoutChange(e.beginLayoutChange())],
      ['tool/reset', () => e.setDrawingMode('pen')], ['endDrawingSession', () => e.endDrawingSession()], ['endAnnotationSession', () => e.endAnnotationSession()]
    ];
    for (const [name, action] of transitions) {
      e.setDrawingMode('off'); e.setAnnotationMode(false); env.flush(4);
      const active = beginDrag(env), old = svgs(env); expectHints(env, true); await action();
      assert.ok(old.every(svg => svg.style.willChange === ''), name + ' releases detached and live SVGs'); env.flush(4); expectHints(env, false); active.end();
    }
    const loading = beginDrag(env), old = svgs(env); await env.load('harmonynext'); assert.ok(old.every(svg => svg.style.willChange === '')); expectHints(env, false); loading.end();
    cases.push('floor/split/layout/tool reset, app-session termination and map loading release live or detached SVG hints without a stale RAF');

    for (const name of ['blur', 'pagehide', 'visibilitychange']) {
      const active = beginDrag(env); expectHints(env, true);
      if (name === 'visibilitychange') { Object.defineProperty(env.doc, 'hidden', { configurable: true, value: true }); env.doc.dispatchEvent(new env.win.Event(name)); }
      else env.win.dispatchEvent(new env.win.Event(name));
      expectHints(env, false); env.flush(4); expectHints(env, false);
      if (name === 'visibilitychange') Object.defineProperty(env.doc, 'hidden', { configurable: true, value: false });
      active.end();
    }
    cases.push('blur, pagehide and hidden-document paths immediately release compositor state; queued work does not re-enable it');

    env.win.eval(harness.source('map-export.js')); e.setSplit(false); e.setFloors(1, 2); env.flush(4);
    e.chooseAnnotation('equipment-attack-drone'); const icon = point(env, 0, .5, .5), iconId = env.nextPointer();
    env.fire(env.left, 'pointerdown', iconId, icon); env.fire(env.stage, 'pointerup', iconId, icon); e.setAnnotationMode(false);
    e.setMarkerMode(true); const dot = point(env, 0, .55, .55); e.toggleMarkerAt(dot[0], dot[1], env.left); e.setMarkerMode(false);
    e.setDrawingMode('pen'); const inkId = env.nextPointer(), x = point(env, 0, .2, .6), y = point(env, 0, .7, .6);
    env.fire(env.left, 'pointerdown', inkId, x, { pointerType: 'pen', pressure: .2 }); env.fire(env.stage, 'pointermove', inkId, y, { pointerType: 'pen', pressure: .8 }); env.fire(env.stage, 'pointerup', inkId, y, { pointerType: 'pen', buttons: 0 }); e.setDrawingMode('off');
    const drawings = plain(await e.getDrawingFloorSnapshot(1)), annotations = plain(await e.getAnnotationFloorSnapshot(1)), markers = plain(e.getState().markers);
    const beforeExport = await env.win.MobileMapExport.composeFloor(e, 1, { longEdge: 4096 });
    const camera = beginDrag(env); expectHints(env, true);
    const activeExport = await env.win.MobileMapExport.composeFloor(e, 1, { longEdge: 4096 });
    assert.equal(activeExport.svg, beforeExport.svg); assert.doesNotMatch(activeExport.svg, /will-change/); camera.end(); await e.flushDrawings(); await e.flushAnnotations();
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), drawings); assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(1)), annotations); assert.deepEqual(plain(e.getState().markers), markers);
    assert.equal((await env.win.MobileMapExport.composeFloor(e, 1, { longEdge: 4096 })).svg, beforeExport.svg);
    cases.push('during and after compositor hinting, complete-floor SVG export is byte-identical and formal pen/icon/dot records, IDs, coordinates and pressure remain unchanged');

    const svg = svgs(env)[0]; svg.style.setProperty('will-change', 'opacity', 'important'); const active = beginDrag(env); assert.equal(svg.style.willChange, 'transform'); active.end();
    assert.equal(svg.style.willChange, 'opacity'); assert.equal(svg.style.getPropertyPriority('will-change'), 'important'); svg.style.removeProperty('will-change');
    beginDrag(env); expectHints(env, true); const detached = svgs(env); e.destroy();
    assert.ok(detached.every(svg => svg.style.willChange === '')); assert.equal(env.frames.size, 0); env.win.dispatchEvent(new env.win.Event('pagehide'));
    cases.push('cleanup restores any pre-existing inline hint/priority, and destroy releases detached SVGs, pending camera frames and lifecycle listeners');
    env.win.close();
    assert.doesNotThrow(() => e.destroy());
    cases.push('destroy remains idempotent after the original window/document is closed, so delayed teardown cannot access a missing global document');
  } finally { await env.close(); }
  harness.report('mobile-huawei-compositor-regression.json', { cases, scope: 'Production gestures/engine/drawing/annotation/export in JSDOM with deterministic RAF, explicit geometry and synthetic pointers. CSS lifecycle and data invariants only; no real Huawei WebView raster, GPU allocation, final-pixel sharpness, animation FPS or device comfort claim.' });
}
run().catch(error => { console.error(error); process.exitCode = 1; });
