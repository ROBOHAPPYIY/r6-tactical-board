/* A-line frame budget: a continuous gesture frame must not read layout.
 *
 * Proxy metrics only. The counters here are DOM operation counts inside a
 * JSDOM runtime; they are not phone frame times and this suite never claims a
 * measured FPS improvement. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [];
const FRAMES = 60;
// The fixture map declares an indoor focus point; the engine centres the view on
// it, so this is the world point that must stay at each pane centre.
const FOCUS = { x: .62, y: .43 };

/** Client point of a normalized map coordinate, taken from shipped projection. */
function screenOf(env, index, x, y) {
  const point = env.engine.projectMapPoint({ x: x, y: y }, index);
  assert.ok(point, '投影应可用');
  return [point.x, point.y];
}

function managedElements(env) {
  const layers = [];
  for (const pane of [env.left, env.right]) {
    if (!pane) continue;
    const side = pane === env.right ? 'right' : 'left';
    const map = pane.querySelector('.mobile-map-svg');
    const ink = pane.querySelector('.map-drawing-layer');
    const notes = pane.querySelector('.map-annotation-layer');
    if (map) layers.push({ name: side + ':map', element: map });
    if (ink) layers.push({ name: side + ':ink', element: ink });
    if (notes) layers.push({ name: side + ':notes', element: notes });
  }
  return layers;
}

async function panFrames(env, engine) {
  const reads = harness.countRectReads({ left: env.left, right: env.right, stage: env.stage });
  const writes = new Map();
  for (const entry of managedElements(env)) writes.set(entry.name, harness.countStyleWrites(entry.element, 'transform'));
  const start = screenOf(env, 0, .4, .5);
  const id = env.nextPointer();
  env.fire(env.left, 'pointerdown', id, start);
  for (let frame = 1; frame <= FRAMES; frame++) {
    env.fire(env.stage, 'pointermove', id, [start[0] + frame * 1.5, start[1] + frame * .8]);
    env.flush(1);
  }
  env.fire(env.stage, 'pointerup', id, [start[0] + FRAMES * 1.5, start[1] + FRAMES * .8]);
  reads.stop();
  const perElement = [];
  writes.forEach(function (counter, name) { perElement.push({ name: name, writes: counter.writes }); counter.stop(); });
  return { reads: reads.reads, byName: reads.byName, perElement: perElement };
}

async function pinchFrames(env, engine) {
  const reads = harness.countRectReads({ left: env.left, right: env.right, stage: env.stage });
  const writes = new Map();
  for (const entry of managedElements(env)) writes.set(entry.name, harness.countStyleWrites(entry.element, 'transform'));
  const first = screenOf(env, 0, .35, .4), second = screenOf(env, 0, .65, .6);
  const a = env.nextPointer(), b = env.nextPointer();
  env.fire(env.left, 'pointerdown', a, first);
  env.fire(env.left, 'pointerdown', b, second);
  for (let frame = 1; frame <= FRAMES; frame++) {
    env.fire(env.stage, 'pointermove', b, [second[0] + frame * 1.2, second[1] + frame * .7]);
    env.flush(1);
  }
  env.fire(env.stage, 'pointerup', b, [second[0] + FRAMES * 1.2, second[1] + FRAMES * .7]);
  env.fire(env.stage, 'pointerup', a, first);
  reads.stop();
  const perElement = [];
  writes.forEach(function (counter, name) { perElement.push({ name: name, writes: counter.writes }); counter.stop(); });
  return { reads: reads.reads, byName: reads.byName, perElement: perElement };
}

async function main() {
  const env = harness.runtime({ engine: { onChange: function () { /* host records nothing: no layout work inside emit */ } } });
  const engine = env.engine;
  try {
    await env.load();
    engine.setSplit(true);
    engine.setFloors(1, 2);
    await engine.flushAnnotations();
    await engine.flushDrawings();
    env.flush(4);
    assert.equal(engine.getState().split, true);

    /* 1 + 2: single-finger drag. */
    const pan = await panFrames(env, engine);
    assert.equal(pan.reads, 0, '拖动帧内不得读取布局：' + JSON.stringify(pan.byName));
    assert.deepEqual(pan.byName, { left: 0, right: 0, stage: 0 });
    for (const row of pan.perElement) assert.ok(row.writes <= FRAMES, row.name + ' 每帧最多一次 transform 写入，实际 ' + row.writes);
    assert.ok(pan.perElement.length >= 4);
    cases.push('60 帧单指拖动：getBoundingClientRect 调用 0 次（left/right/stage 均为 0），每个受管元素（地图／笔迹层）每帧 style.transform 写入 ≤1 次');

    /* 3: two-finger zoom/rotate. */
    engine.fit();
    engine.setAngle(0);
    const pinch = await pinchFrames(env, engine);
    assert.equal(pinch.reads, 0, '缩放帧内不得读取布局：' + JSON.stringify(pinch.byName));
    for (const row of pinch.perElement) assert.ok(row.writes <= FRAMES, row.name + ' 每帧最多一次 transform 写入，实际 ' + row.writes);
    assert.ok(Math.abs(engine.getState().scale - 1) > 1e-6 || Math.abs(engine.getState().angle) > 1e-6);
    cases.push('60 帧双指缩放／旋转：getBoundingClientRect 调用 0 次，受管元素每帧 style.transform 写入 ≤1 次，且缩放／旋转确实发生变化');

    /* 4: annotation layer size attributes. */
    engine.fit();
    env.flush(2);
    const layers = [env.left.querySelector('.map-annotation-layer'), env.right.querySelector('.map-annotation-layer')].filter(Boolean);
    assert.equal(layers.length, 2);
    const attributeCounter = harness.countAttributeWrites(layers, ['width', 'height', 'viewBox']);
    const idle = await panFrames(env, engine);
    assert.equal(idle.reads, 0);
    assert.equal(attributeCounter.writes, 0, '尺寸未变的 60 帧内不得写 width/height/viewBox');
    attributeCounter.reset();
    const token = engine.beginLayoutChange();
    env.setRect(0, { width: 700, height: 420 });
    env.setRect(1, { width: 700, height: 420 });
    assert.equal(engine.endLayoutChange(token), true);
    attributeCounter.stop();
    for (const layer of layers) {
      const bucket = attributeCounter.byElement.get(layer);
      assert.equal(bucket.writes, 3, '布局事务结束后每层恰好写一次 width/height/viewBox，实际 ' + bucket.writes);
      assert.equal(layer.getAttribute('width'), '700');
      assert.equal(layer.getAttribute('viewBox'), '0 0 700 420');
    }
    assert.equal(attributeCounter.byName.width, 2);
    cases.push('标注层 width/height/viewBox：60 帧内写入 0 次（layer._annotationSize 短路），beginLayoutChange→改尺寸→endLayoutChange 后每层恰好写 1 组（3 个属性）');

    /* 5: anchor accuracy after a layout transaction. */
    engine.recenter();
    const before = engine.projectMapPoint(FOCUS, 0), rectBefore = env.rect(0);
    assert.ok(Math.abs(before.x - (rectBefore.left + rectBefore.width / 2)) <= .5);
    const anchorToken = engine.beginLayoutChange();
    env.setRects([{ left: 12, top: 92, width: 420, height: 300 }, { left: 12, top: 402, width: 420, height: 300 }]);
    assert.equal(engine.endLayoutChange(anchorToken), true);
    for (const index of [0, 1]) {
      const projected = engine.projectMapPoint(FOCUS, index), rect = env.rect(index);
      assert.ok(Math.abs(projected.x - (rect.left + rect.width / 2)) <= .5, 'x 偏差 ' + (projected.x - (rect.left + rect.width / 2)));
      assert.ok(Math.abs(projected.y - (rect.top + rect.height / 2)) <= .5, 'y 偏差 ' + (projected.y - (rect.top + rect.height / 2)));
    }
    /* Rotation plus split toggle: the same world anchor must survive both. */
    engine.setAngle(37);
    const rotatedRect = env.rect(0), rotatedCenter = { x: rotatedRect.left + rotatedRect.width / 2, y: rotatedRect.top + rotatedRect.height / 2 };
    const rotated = engine.projectMapPoint(FOCUS, 0);
    assert.ok(Math.abs(rotated.x - rotatedCenter.x) <= .5, '旋转后室内焦点仍在窗中心');
    const worldUnderCenter = engine.mapPointAt(rotatedCenter.x, rotatedCenter.y, 0);
    assert.ok(worldUnderCenter, '窗中心必须落在图内');
    const splitToken = engine.beginLayoutChange();
    engine.setSplit(false);
    env.setRects([{ left: 20, top: 60, width: 960, height: 500 }, { left: 20, top: 560, width: 960, height: 500 }]);
    assert.equal(engine.endLayoutChange(splitToken), true);
    const singleRect = env.rect(0), singleCenter = { x: singleRect.left + singleRect.width / 2, y: singleRect.top + singleRect.height / 2 };
    const kept = engine.projectMapPoint(worldUnderCenter, 0);
    assert.ok(Math.abs(kept.x - singleCenter.x) <= .5, '旋屏 + 分屏切换后同一世界点仍在窗中心，x 偏差 ' + (kept.x - singleCenter.x));
    assert.ok(Math.abs(kept.y - singleCenter.y) <= .5, '旋屏 + 分屏切换后同一世界点仍在窗中心，y 偏差 ' + (kept.y - singleCenter.y));
    const refocused = engine.projectMapPoint(FOCUS, 0);
    assert.ok(Math.abs(refocused.x - singleCenter.x) <= .5 && Math.abs(refocused.y - singleCenter.y) <= .5);
    cases.push('布局事务后锚点误差 ≤0.5px：室内焦点与窗中心一致；旋转后捕捉窗中心世界点，旋屏换 rects 并切换分屏后该点仍在窗中心（≤0.5px）');

    /* 6: markers follow the same cached geometry right after _render(). */
    engine.setSplit(true);
    env.setRects([{ left: 0, top: 0, width: 800, height: 400 }, { left: 0, top: 400, width: 800, height: 400 }]);
    engine.relayout();
    await engine.flushDrawings();
    engine.setMarkerMode(true);
    const added = engine.toggleMarkerAt(...screenOf(env, 1, .3, .6), env.right);
    assert.equal(added.action, 'added');
    const expectMarker = () => {
      const marker = engine.getState().markers[0], box = env.BOX;
      const normalized = { x: (marker.x - box[0]) / box[2], y: (marker.y - box[1]) / box[3] };
      for (const index of engine.getState().split ? [0, 1] : [0]) {
        const pane = index ? env.right : env.left, rect = env.rect(index), dot = pane.querySelector('.map-marker');
        assert.ok(dot, '第 ' + index + ' 窗应存在红点');
        const point = engine.projectMapPoint(normalized, index);
        assert.ok(Math.abs(parseFloat(dot.style.left) - (point.x - rect.left)) < 1e-6, '红点 left 与投影不一致');
        assert.ok(Math.abs(parseFloat(dot.style.top) - (point.y - rect.top)) < 1e-6, '红点 top 与投影不一致');
      }
    };
    expectMarker();
    engine.setFloors(2, 1);
    await engine.flushDrawings();
    engine.setMarkerMode(true);
    expectMarker();
    engine.swapFloors();
    expectMarker();
    engine.setSplit(false);
    expectMarker();
    cases.push('_render 之后（setFloors／swapFloors／setSplit）红点 style.left/top 与投影值一致：宿主在 onChange 内同步改布局也不会让红点错一帧');
  } finally {
    await env.close();
  }

  /* 7: hide/reveal controls really resizes the map stage, so it must run inside
     the public layout transaction. Asserted with a SILENT ResizeObserver profile
     where nothing ever delivers a resize: only the transaction can keep the
     cached geometry in step with the real one. */
  {
    const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
    const page = await fixture({ silentObserver: true });
    try {
      const engine = page.engine, byId = page.byId;
      engine.fit();
      /* Where the engine SHOULD draw a world point if it had measured the current
         layout: the live pane rect AND the fit a fresh measure would derive from
         it. Comparing only rects is not enough here, because hiding the chrome
         grows the pane symmetrically (the centre stays put) while the pixel scale
         must change. */
      function expectedScreen(point) {
        const state = engine.getState(), box = state.coordinateSpace, rect = byId('map-left').getBoundingClientRect();
        const fit = Math.min(rect.width / box[2], rect.height / box[3]), scale = fit * state.scale;
        const radians = state.angle * Math.PI / 180;
        const dx = (point.x - .5) * box[2], dy = (point.y - .5) * box[3];
        return {
          x: rect.left + rect.width / 2 + state.x + (dx * Math.cos(radians) - dy * Math.sin(radians)) * scale,
          y: rect.top + rect.height / 2 + state.y + (dx * Math.sin(radians) + dy * Math.cos(radians)) * scale
        };
      }
      function centreWorld() {
        const state = engine.getState(), rect = byId('map-left').getBoundingClientRect();
        return engine.mapPointAt(rect.left + rect.width / 2, rect.top + rect.height / 2, 0);
      }
      function check(label) {
        const point = { x: .02, y: .98 };
        const projected = engine.projectMapPoint(point, 0), expected = expectedScreen(point);
        assert.ok(projected, label + '：投影应可用');
        assert.ok(Math.abs(projected.x - expected.x) <= .5, label + '：x 与实时矩形重算相差 ' + (projected.x - expected.x).toFixed(2) + 'px（≤0.5px）');
        assert.ok(Math.abs(projected.y - expected.y) <= .5, label + '：y 与实时矩形重算相差 ' + (projected.y - expected.y).toFixed(2) + 'px（≤0.5px）');
        return projected;
      }
      const beforeAnchor = centreWorld(), beforeStage = page.stageRect();
      check('隐藏控件前');
      page.click('hide-controls');
      assert.equal(page.app.classList.contains('controls-hidden'), true);
      const hiddenStage = page.stageRect();
      assert.ok(hiddenStage.height > beforeStage.height, '隐藏控件必须真的放大地图区（否则本用例无意义）');
      check('隐藏控件后（silent RO）');
      const hiddenAnchor = centreWorld();
      assert.ok(hiddenAnchor, '隐藏控件后窗中心仍应落在图内');
      assert.ok(Math.abs(hiddenAnchor.x - beforeAnchor.x) <= .005 && Math.abs(hiddenAnchor.y - beforeAnchor.y) <= .005,
        '隐藏控件是纯外壳变化：窗中心世界点应保持不变，实际偏移 ' + (hiddenAnchor.x - beforeAnchor.x).toFixed(4) + ',' + (hiddenAnchor.y - beforeAnchor.y).toFixed(4));
      page.click('reveal-controls');
      assert.equal(page.app.classList.contains('controls-hidden'), false);
      check('恢复控件后（silent RO）');
      const restoredAnchor = centreWorld();
      assert.ok(Math.abs(restoredAnchor.x - beforeAnchor.x) <= .005 && Math.abs(restoredAnchor.y - beforeAnchor.y) <= .005);
      cases.push('setControlsHidden（silent RO，无 resize 通知）：隐藏／恢复控件前后，projectMapPoint 与「实时 getBoundingClientRect 重算」误差 ≤0.5px，且窗中心世界点保持不变（≤0.005 归一化）——app.setControlsHidden 必须走 beginLayoutChange/endLayoutChange');
    } finally { await page.close(); }
  }

  harness.report('mobile-huawei-frame-budget.json', {
    cases: cases,
    metrics: { framesPerScenario: FRAMES },
    scope: 'Shipped engine/gestures/drawing and annotation cores in JSDOM with deterministic pane rectangles and a controlled animation-frame queue, plus one end-to-end case that boots the shipped index/app.js and toggles hide-controls with a silent ResizeObserver. Counts synchronous layout reads and style/attribute writes per gesture frame and checks projected-vs-live-rect error. No browser, WebView or Android device rendering, and no FPS claim.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
