/* B1 + B4: pen/touch separation, palm rejection and the hardware pen eraser.
 *
 * Drives the shipped engine + gestures + drawing core through injected pointer
 * events. JSDOM only: no WebView, no real stylus, and the platform report
 * questions (pointerType / side button / hover) stay open for a physical probe. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [];
const plain = value => JSON.parse(JSON.stringify(value));

/** Client coordinates of a normalized map point in one pane. */
function screenOf(env, index, x, y) {
  const point = env.engine.projectMapPoint({ x: x, y: y }, index);
  assert.ok(point, '投影应可用');
  return [point.x, point.y];
}

function view(env) {
  const state = env.engine.getState();
  return { x: state.x, y: state.y, scale: state.scale, angle: state.angle };
}

async function fresh(strokes) {
  const env = harness.runtime({ engine: { drawingStore: env_store(strokes), onChange: function () {} } });
  await env.load();
  env.engine.setDrawingMode('pen');
  return env;
}

const path = require('node:path');
const drawingApi = require(path.join(harness.web, 'map-drawings.js'));
function env_store(strokes) {
  return drawingApi.createMemoryStore(strokes ? { 'harmonymap|floor|1': { version: 2, strokes: strokes } } : undefined);
}

/** Pen stroke: down, then n moves along a horizontal line. */
function penStroke(env, id, from, to, count) {
  env.fire(env.left, 'pointerdown', id, from, { pointerType: 'pen', pressure: .5 });
  const points = [];
  for (let index = 1; index <= count; index++) {
    const ratio = index / count, point = [from[0] + (to[0] - from[0]) * ratio, from[1] + (to[1] - from[1]) * ratio];
    env.fire(env.stage, 'pointermove', id, point, { pointerType: 'pen', pressure: .5 });
    points.push(point);
  }
  return points;
}

async function main() {
  /* 1 + 3 + 7: palm rejection while drawing with a pen. */
  {
    /* Control group: the identical pen path without any palm contact. */
    const controlEnv = await fresh();
    let referencePoints = null;
    try {
      const a = screenOf(controlEnv, 0, .2, .4), b = screenOf(controlEnv, 0, .8, .4), id = controlEnv.nextPointer();
      penStroke(controlEnv, id, a, b, 10);
      const extra = [[a[0] + (b[0] - a[0]) * .8, a[1] + 3], [b[0], b[1] + 3]];
      for (const point of extra) controlEnv.fire(controlEnv.stage, 'pointermove', id, point, { pointerType: 'pen', pressure: .6 });
      controlEnv.fire(controlEnv.stage, 'pointerup', id, extra[1], { pointerType: 'pen', pressure: 0 });
      await controlEnv.engine.flushDrawings();
      referencePoints = plain((await controlEnv.engine.getDrawingFloorSnapshot(1)).strokes[0].points);
      assert.ok(referencePoints.length > 5);
    } finally { await controlEnv.close(); }

    const env = await fresh();
    try {
      const from = screenOf(env, 0, .2, .4), to = screenOf(env, 0, .8, .4), pen = env.nextPointer();
      const cancelled = [];
      const originalEnd = env.engine._drawings.end;
      env.engine._drawings.end = function (isCancelled, point) { if (isCancelled) cancelled.push(true); return originalEnd.apply(this, arguments); };
      const before = view(env);
      penStroke(env, pen, from, to, 10);
      const previews = () => Array.from(env.left.querySelectorAll('.map-drawing-preview')).map(node => node.getAttribute('d')).join(' ');
      const growthBefore = previews().length;

      /* Palm and thumb land and move: all of it must be swallowed. */
      const palm = env.nextPointer(), thumb = env.nextPointer();
      const palmPoint = screenOf(env, 0, .5, .6), thumbPoint = screenOf(env, 0, .4, .3);
      env.fire(env.left, 'pointerdown', palm, palmPoint, { pointerType: 'touch', pressure: .6 });
      env.fire(env.stage, 'pointermove', palm, [palmPoint[0] + 30, palmPoint[1] + 20], { pointerType: 'touch' });
      env.fire(env.left, 'pointerdown', thumb, thumbPoint, { pointerType: 'touch' });
      env.fire(env.stage, 'pointermove', thumb, [thumbPoint[0] - 25, thumbPoint[1] - 10], { pointerType: 'touch' });
      env.fire(env.stage, 'pointerup', thumb, thumbPoint, { pointerType: 'touch' });
      env.fire(env.stage, 'pointerup', palm, palmPoint, { pointerType: 'touch' });
      assert.deepEqual(cancelled, [], '掌压不得取消笔画');
      assert.deepEqual(view(env), before, '掌触期间引擎视图（x/y/scale/angle）必须逐字段不变');

      /* Keep drawing with the same pen after the palm left. */
      const further = [[from[0] + (to[0] - from[0]) * .8, from[1] + 3], [to[0], to[1] + 3]];
      for (const point of further) env.fire(env.stage, 'pointermove', pen, point, { pointerType: 'pen', pressure: .6 });
      assert.ok(previews().length > growthBefore, '掌触之后笔迹必须继续增长');
      env.fire(env.stage, 'pointerup', pen, further[1], { pointerType: 'pen', pressure: 0 });

      await env.engine.flushDrawings();
      const strokes = (await env.engine.getDrawingFloorSnapshot(1)).strokes;
      assert.equal(strokes.length, 1);
      assert.deepEqual(plain(strokes[0].points), referencePoints, '含掌触与不含掌触的笔画点序列必须逐点相等');
      assert.equal(env.engine._gesture.stats().suppressedTouches, 2, 'stats().suppressedTouches 必须等于被抑制的触摸数');
      cases.push('笔绘制中插入两次触摸（手掌 + 拇指的 down/move/up）：无 onStrokeEnd(cancelled:true)、点数继续增长、引擎 x/y/scale/angle 逐字段不变、提交后点序列与无掌触对照组逐点相等、stats().suppressedTouches=2');

      /* A long press with the pen still counts as drawing, not as icon selection. */
      env.engine.setDrawingMode('pen');
      const hold = env.nextPointer(), holdPoint = screenOf(env, 0, .5, .5);
      env.fire(env.left, 'pointerdown', hold, holdPoint, { pointerType: 'pen' });
      await new Promise(resolve => setTimeout(resolve, 620));
      assert.equal(env.engine.getState().annotations.selectedRecord, null, '笔在位时长按不得误选图标');
      assert.ok(env.left.querySelector('.map-drawing-preview'), '长按期间笔画仍在进行');
      env.fire(env.stage, 'pointerup', hold, holdPoint, { pointerType: 'pen' });
      cases.push('笔在位期间的 620ms 长按不会误触发图标选中（画笔工具优先），笔画仍继续');
    } finally { await env.close(); }
  }

  /* 2: after the pen is lifted, touch behaves exactly as before. */
  {
    const env = await fresh();
    try {
      /* Browse mode: no tool selected, so one finger pans and two fingers zoom. */
      env.engine.setDrawingMode('off');
      const before = view(env);
      const id = env.nextPointer(), start = screenOf(env, 0, .5, .5);
      env.fire(env.left, 'pointerdown', id, start, { pointerType: 'touch' });
      env.fire(env.stage, 'pointermove', id, [start[0] + 40, start[1] + 24], { pointerType: 'touch' });
      env.fire(env.stage, 'pointerup', id, [start[0] + 40, start[1] + 24], { pointerType: 'touch' });
      env.flush(1);
      const panned = view(env);
      assert.ok(Math.abs(panned.x - before.x) > 1);
      assert.ok(Math.abs(panned.y - before.y) > 1);
      assert.equal(panned.scale, before.scale);
      /* Two fingers still zoom and rotate. */
      env.engine.fit();
      const a = env.nextPointer(), b = env.nextPointer();
      const first = screenOf(env, 0, .35, .4), second = screenOf(env, 0, .65, .6);
      env.fire(env.left, 'pointerdown', a, first, { pointerType: 'touch' });
      env.fire(env.left, 'pointerdown', b, second, { pointerType: 'touch' });
      env.fire(env.stage, 'pointermove', b, [second[0] + 60, second[1] + 40], { pointerType: 'touch' });
      env.fire(env.stage, 'pointerup', b, [second[0] + 60, second[1] + 40], { pointerType: 'touch' });
      env.fire(env.stage, 'pointerup', a, first, { pointerType: 'touch' });
      env.flush(1);
      assert.ok(env.engine.getState().scale > 1, '支起笔后双指仍可缩放');
      assert.equal(env.engine._gesture.stats().suppressedTouches, 0, '无笔在位时不得抑制任何触摸');
      cases.push('笔抬起后：单指拖动仍平移（x/y 变化、scale 不变）、双指仍缩放，且 suppressedTouches 保持 0（纯触摸语义与 1.17.0 一致）');
    } finally { await env.close(); }
  }

  /* 4: hardware eraser via pointerType and via button 5. */
  {
    const seeded = [
      { id: 'line-a', color: '#ff4d5d', width: .004, points: [[.2, .3], [.8, .3]] },
      { id: 'line-b', color: '#ff4d5d', width: .004, points: [[.2, .6], [.8, .6]] }
    ];
    const run = async hardware => {
      const env = await fresh(plain(seeded));
      try {
        const id = env.nextPointer(), start = screenOf(env, 0, .5, .3);
        const extras = hardware === 'pointerType' ? { pointerType: 'eraser' } : { pointerType: 'pen', button: 5, buttons: 32 };
        env.fire(env.left, 'pointerdown', id, start, extras);
        const during = env.engine.getState().drawing.mode;
        env.fire(env.stage, 'pointermove', id, [start[0], start[1] + 5], extras);
        env.fire(env.stage, 'pointerup', id, [start[0], start[1] + 5], extras);
        const after = env.engine.getState().drawing.mode;
        await env.engine.flushDrawings();
        const strokes = plain((await env.engine.getDrawingFloorSnapshot(1)).strokes);
        const undo = env.engine.getState().drawing.canUndo;
        env.engine.undoDrawing();
        const undone = plain((await env.engine.getDrawingFloorSnapshot(1)).strokes);
        env.engine.redoDrawing();
        const redone = plain((await env.engine.getDrawingFloorSnapshot(1)).strokes);
        return { during: during, after: after, strokes: strokes, undo: undo, undone: undone, redone: redone };
      } finally { await env.close(); }
    };
    const dock = await (async () => {
      const env = await fresh(plain(seeded));
      try {
        env.engine.setDrawingMode('eraser');
        const id = env.nextPointer(), start = screenOf(env, 0, .5, .3);
        env.fire(env.left, 'pointerdown', id, start, { pointerType: 'pen', pressure: .5 });
        env.fire(env.stage, 'pointermove', id, [start[0], start[1] + 5], { pointerType: 'pen', pressure: .5 });
        env.fire(env.stage, 'pointerup', id, [start[0], start[1] + 5], { pointerType: 'pen', pressure: 0 });
        await env.engine.flushDrawings();
        const strokes = plain((await env.engine.getDrawingFloorSnapshot(1)).strokes);
        const undo = env.engine.getState().drawing.canUndo;
        env.engine.undoDrawing();
        const undone = plain((await env.engine.getDrawingFloorSnapshot(1)).strokes);
        env.engine.redoDrawing();
        const redone = plain((await env.engine.getDrawingFloorSnapshot(1)).strokes);
        return { strokes: strokes, undo: undo, undone: undone, redone: redone };
      } finally { await env.close(); }
    })();
    for (const hardware of ['pointerType', 'button']) {
      const result = await run(hardware);
      assert.equal(result.during, 'eraser', hardware + '：按下期间必须是擦除模式');
      assert.equal(result.after, 'pen', hardware + '：抬起后必须恢复原工具');
      assert.equal(result.strokes.length, dock.strokes.length, hardware + '：擦除结果必须与 dock 橡皮一致');
      assert.deepEqual(result.strokes, dock.strokes);
      assert.equal(result.undo, true);
      assert.deepEqual(result.undone, dock.undone, hardware + '：撤销条目结构必须与 dock 橡皮一致');
      assert.deepEqual(result.redone, dock.redone, hardware + '：重做条目结构必须与 dock 橡皮一致');
    }
    cases.push('侧键／笔尾橡皮（pointerType="eraser" 与 pen+button 5 两种上报）：按下即为擦除、抬起恢复原工具，strokes 与 undo/redo 结果与 dock 橡皮逐字段相等');
  }

  /* 5: nothing reported -> 1.17.0 behaviour, no error. */
  {
    const env = await fresh();
    try {
      const id = env.nextPointer(), from = screenOf(env, 0, .25, .35), to = screenOf(env, 0, .75, .35);
      penStroke(env, id, from, to, 6);
      assert.equal(env.engine.getState().drawing.mode, 'pen', '未上报侧键时工具不得改变');
      env.fire(env.stage, 'pointerup', id, to, { pointerType: 'pen', pressure: 0 });
      await env.engine.flushDrawings();
      const strokes = (await env.engine.getDrawingFloorSnapshot(1)).strokes;
      assert.equal(strokes.length, 1);
      assert.equal(env.engine.getState().drawing.error, '');
      assert.equal(env.engine._gesture.stats().suppressedTouches, 0);
      cases.push('未上报侧键／笔尾时：绘制期间工具保持画笔、无错误、笔迹正常提交、suppressedTouches=0（与 1.17.0 行为一致，静默降级）');
    } finally { await env.close(); }
  }

  /* Pressure must survive the gesture -> engine hop. Regression for the bug
     where strokePoint() dropped pointerType, so the engine classified every
     pen sample as a finger and cleared _strokePressure: geometry stayed
     correct, pressure silently vanished. */
  {
    const env = await fresh();
    try {
      const from = screenOf(env, 0, .2, .5), to = screenOf(env, 0, .8, .5);
      env.fire(env.left, 'pointerdown', 11, from, { pointerType: 'pen', pressure: .5 });
      for (let index = 1; index <= 6; index++) {
        const ratio = index / 6;
        env.fire(env.stage, 'pointermove', 11, [from[0] + (to[0] - from[0]) * ratio, from[1]], { pointerType: 'pen', pressure: .5 });
      }
      env.fire(env.stage, 'pointerup', 11, to, { pointerType: 'pen', pressure: 0 });
      const saved = await env.engine._drawings.snapshot(1);
      const stroke = saved.strokes[0];
      assert.ok(stroke, '笔迹必须提交');
      assert.ok(Array.isArray(stroke.pressures) && stroke.pressures.length > 1, '压感必须随笔迹落盘，实际 ' + JSON.stringify(stroke.pressures));
      assert.ok(stroke.pressures.every(value => Math.abs(value - .5) < 1e-9), '恒定 0.5 的输入必须逐点保留');
      cases.push('压感穿透手势层：pointerType 与 pressure 一起进入引擎，落盘 pressures 长度为 ' + stroke.pressures.length + ' 且逐点为 0.5（回归：strokePoint 丢 pointerType 导致压感静默消失）');
    } finally { await env.close(); }
  }

  /* Pen mode: after a pen is seen, a finger pans instead of inking. */
  {
    const env = await fresh();
    try {
      env.engine.setPenMode('auto');
      const a = screenOf(env, 0, .2, .5), b = screenOf(env, 0, .8, .5);
      const count = async () => (await env.engine._drawings.snapshot(1)).strokes.length;
      // Before any pen: a finger stroke still inks (historical behaviour).
      env.fire(env.left, 'pointerdown', 21, a, { pointerType: 'touch', pressure: .5 });
      env.fire(env.stage, 'pointermove', 21, b, { pointerType: 'touch', pressure: .5 });
      env.fire(env.stage, 'pointerup', 21, b, { pointerType: 'touch', pressure: 0 });
      assert.equal(await count(), 1, '未见过笔时手指仍可画');
      // A pen sample activates pen mode.
      penStroke(env, 22, a, [a[0] + 40, a[1]], 3);
      env.fire(env.stage, 'pointerup', 22, [a[0] + 40, a[1]], { pointerType: 'pen', pressure: 0 });
      assert.equal(await count(), 2, '笔仍然作画');
      // The standard anti-touch guard rejects a finger within 250 ms of the
      // pen lift; this case is about pen mode, so turn that guard off first.
      env.engine.setPenPolicy({ antiTouch: 'off', sideKey: 'temporary', doubleTap: false });
      const before = view(env);
      // Finger now pans: the map moves and no new stroke appears.
      env.fire(env.left, 'pointerdown', 23, [a[0] + 30, a[1] + 30], { pointerType: 'touch', pressure: .5 });
      env.fire(env.stage, 'pointermove', 23, [a[0] + 130, a[1] + 30], { pointerType: 'touch', pressure: .5 });
      env.fire(env.stage, 'pointerup', 23, [a[0] + 130, a[1] + 30], { pointerType: 'touch', pressure: 0 });
      const after = view(env);
      assert.equal(await count(), 2, '笔模式下手指不得落墨');
      assert.ok(Math.abs(after.x - before.x) + Math.abs(after.y - before.y) > 0.5, '笔模式下手指必须仍能拖动地图');
      // Switching the mode off restores finger ink.
      env.engine.setPenMode('off');
      env.fire(env.left, 'pointerdown', 24, a, { pointerType: 'touch', pressure: .5 });
      env.fire(env.stage, 'pointermove', 24, b, { pointerType: 'touch', pressure: .5 });
      env.fire(env.stage, 'pointerup', 24, b, { pointerType: 'touch', pressure: 0 });
      assert.equal(await count(), 3, '关闭笔模式后手指恢复作画');
      cases.push('笔模式：未见过笔时手指可画；笔出现后手指只平移（地图移动、笔迹数不增），笔仍作画；切到关闭后手指恢复作画');
    } finally { await env.close(); }
  }

  harness.report('mobile-huawei-pen-gesture.json', {
    cases: cases,
    scope: 'Shipped engine, gestures and drawing core in JSDOM with injected pointerType/pressure/button events. Proves palm rejection, pure-touch equivalence and hardware-eraser state-machine reuse. Whether a real M-Pencil reports pen/eraser/button values stays a device probe item (M1/M2/M5). No Android device or WebView execution.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
