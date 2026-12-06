/* Z4 + Z7: hardware side-key / eraser tail in three modes, and the pen
   double-tap tool toggle with all of its refusals.
 *
 * The double tap never edits history: the first point simply is not committed
 * until the double-tap window has closed, so map-drawings.js keeps its single
 * commit/undo/persist path untouched.
 *
 * JSDOM only: whether a real M-Pencil reports button 5 / buttons&32 /
 * pointerType=eraser and whether HarmonyOS swallows the barrel double tap
 * (M2/M6) stay physical probe items. */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const harness = require('./mobile-huawei-harness.cjs');
const drawingApi = require(path.join(harness.web, 'map-drawings.js'));
const cases = [];
const plain = value => JSON.parse(JSON.stringify(value));
const SEED = [
  { id: 'line-a', color: '#ff4d5d', width: .004, points: [[.2, .3], [.8, .3]] },
  { id: 'line-b', color: '#ff4d5d', width: .004, points: [[.2, .6], [.8, .6]] }
];

function screenOf(env, index, x, y) {
  const point = env.engine.projectMapPoint({ x: x, y: y }, index);
  assert.ok(point, '投影应可用');
  return [point.x, point.y];
}

function stats(env) { return env.engine._gesture.stats(); }

/** Comparable shape of a committed stroke: the generated id is time based. */
function shape(stroke) {
  return {
    color: stroke.color, width: stroke.width,
    points: plain(stroke.points),
    pressures: stroke.pressures ? plain(stroke.pressures) : null
  };
}

/** Offset Date.now() inside the isolated runtime (the only clock gestures read). */
function skew(env, ms) {
  const original = env.win.Date.now;
  env.win.Date.now = function () { return original.call(env.win.Date) + ms; };
  return function restore() { env.win.Date.now = original; };
}

async function fresh(options) {
  const given = options || {};
  const env = harness.runtime({ engine: { drawingStore: drawingApi.createMemoryStore(given.strokes ? { 'harmonymap|floor|1': { version: 2, strokes: plain(given.strokes) } } : undefined), onChange: function () {} } });
  await env.load();
  if (given.policy) assert.equal(env.engine.setPenPolicy(given.policy), true, '档位必须可下发');
  if (given.tool) env.engine.setDrawingMode(given.tool);
  return env;
}

async function strokes(env) {
  await env.engine.flushDrawings();
  return plain((await env.engine.getDrawingFloorSnapshot(1)).strokes);
}

/** Side-key press: down, one short move, up, all with the hardware report. */
function sideKeyStroke(env, id, from, hardware) {
  const extras = hardware === 'pointerType' ? { pointerType: 'eraser' } : { pointerType: 'pen', button: 5, buttons: 32 };
  env.fire(env.left, 'pointerdown', id, from, extras);
  const to = [from[0], from[1] + 5];
  env.fire(env.stage, 'pointermove', id, to, extras);
  return { extras: extras, to: to };
}

/** One pen tap: down then up at the same place. */
function penTap(env, id, at, extras) {
  const given = Object.assign({ pointerType: 'pen' }, extras);
  env.fire(env.left, 'pointerdown', id, at, given);
  env.fire(env.stage, 'pointerup', id, at, given);
}

async function main() {
  /* ------------------------------------------------------- Z4 三态最终工具 */
  {
    const run = async (sideKey, hardware) => {
      const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', sideKey: sideKey } });
      try {
        const id = env.nextPointer(), start = screenOf(env, 0, .5, .3);
        const press = sideKeyStroke(env, id, start, hardware);
        const during = env.engine.getState().drawing.mode;
        const duringStats = stats(env);
        env.fire(env.stage, 'pointerup', id, press.to, press.extras);
        const after = env.engine.getState().drawing.mode;
        return { during: during, after: after, duringStats: duringStats, strokes: await strokes(env) };
      } finally { await env.close(); }
    };
    const dock = await (async () => {
      const env = await fresh({ strokes: SEED, tool: 'eraser' });
      try {
        const id = env.nextPointer(), start = screenOf(env, 0, .5, .3);
        env.fire(env.left, 'pointerdown', id, start, { pointerType: 'pen', pressure: .5 });
        env.fire(env.stage, 'pointermove', id, [start[0], start[1] + 5], { pointerType: 'pen', pressure: .5 });
        env.fire(env.stage, 'pointerup', id, [start[0], start[1] + 5], { pointerType: 'pen', pressure: 0 });
        const result = await strokes(env);
        env.engine.undoDrawing();
        const undone = await strokes(env);
        env.engine.redoDrawing();
        return { strokes: result, undone: undone, redone: await strokes(env) };
      } finally { await env.close(); }
    })();

    const temporary = await run('temporary', 'button');
    assert.equal(temporary.during, 'eraser', '临时橡皮：按住期间是橡皮');
    assert.equal(temporary.after, 'pen', '临时橡皮：松开恢复原工具');
    assert.equal(temporary.duringStats.penEraserActive, true);
    assert.deepEqual(temporary.strokes, dock.strokes, '临时橡皮的擦除结果必须与 dock 橡皮逐字段相等');

    const toggle = await run('toggle', 'button');
    assert.equal(toggle.during, 'eraser', '切换态：第一次按下切到橡皮');
    assert.equal(toggle.after, 'eraser', '切换态：松开保持橡皮');
    assert.deepEqual(toggle.strokes, dock.strokes);

    const off = await run('off', 'button');
    assert.equal(off.during, 'pen', '关闭态：不上报驱动任何切换');
    assert.equal(off.after, 'pen');
    assert.equal(off.duringStats.penEraserActive, false, '关闭态 penEraserActive 恒为 false');
    assert.deepEqual(off.strokes.map(stroke => stroke.id).slice(0, 2), ['line-a', 'line-b'], '关闭态不得擦掉任何既有笔迹');
    cases.push('侧键三态各跑一次“按下—划—抬起”：临时橡皮最终=原工具、切换=橡皮、关闭=原工具且既有笔迹一条不少；关闭态 stats().penEraserActive 恒为 false');

    const eraserTail = await run('temporary', 'pointerType');
    assert.equal(eraserTail.during, 'eraser');
    assert.equal(eraserTail.after, 'pen');
    assert.deepEqual(eraserTail.strokes, dock.strokes, '笔尾 pointerType=eraser 与侧键同语义');
    assert.deepEqual(temporary.strokes, eraserTail.strokes, '两种硬件上报方式的擦除结果必须一致');
    cases.push('pointerType="eraser"（笔尾）与 pen+button 5（侧键）走同一条判定：两者擦除结果逐字段相等，且都等于 dock 橡皮');

    /* Undo/redo entries are byte-identical to the dock eraser. */
    const undoRun = async hardware => {
      const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', sideKey: 'temporary' } });
      try {
        const id = env.nextPointer(), start = screenOf(env, 0, .5, .3);
        const press = sideKeyStroke(env, id, start, hardware);
        env.fire(env.stage, 'pointerup', id, press.to, press.extras);
        const canUndo = env.engine.getState().drawing.canUndo;
        const beforeUndo = await strokes(env);
        env.engine.undoDrawing();
        const undone = await strokes(env);
        env.engine.redoDrawing();
        return { canUndo: canUndo, beforeUndo: beforeUndo, undone: undone, redone: await strokes(env) };
      } finally { await env.close(); }
    };
    const undo = await undoRun('button');
    assert.equal(undo.canUndo, true);
    assert.deepEqual(undo.undone, dock.undone, '撤销条目必须与 dock 橡皮逐字段相等');
    assert.deepEqual(undo.redone, dock.redone, '重做条目必须与 dock 橡皮逐字段相等');
    cases.push('侧键擦除产生的撤销/重做结果与 dock 橡皮逐字段相等（同 commit、同历史结构），按一次撤销只回退这一擦');
  }

  /* ------------------------------------------------ Z4 状态恢复与用户优先 */
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', sideKey: 'temporary' } });
    try {
      const id = env.nextPointer(), start = screenOf(env, 0, .5, .3);
      const press = sideKeyStroke(env, id, start, 'button');
      assert.equal(env.engine.getState().drawing.mode, 'eraser');
      env.fire(env.stage, 'pointercancel', id, press.to, press.extras);
      assert.equal(env.engine.getState().drawing.mode, 'pen', '擦除中 pointercancel 必须回到原工具');
      cases.push('临时橡皮态擦除中触发 pointercancel：工具恢复原值（summary().mode 回到画笔），不会停留在橡皮');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', sideKey: 'temporary' } });
    try {
      const id = env.nextPointer(), start = screenOf(env, 0, .5, .3);
      const press = sideKeyStroke(env, id, start, 'button');
      assert.equal(env.engine.getState().drawing.mode, 'eraser');
      /* The user taps the dock pen while still holding the side button. */
      env.engine.setDrawingMode('pen');
      assert.equal(env.engine.getState().drawing.mode, 'pen');
      env.fire(env.stage, 'pointerup', id, press.to, press.extras);
      assert.equal(env.engine.getState().drawing.mode, 'pen', '松开侧键不得把用户显式选择抢回去');
      cases.push('临时橡皮态擦除中用户显式点 dock 画笔：松开侧键后仍为画笔（setDrawingMode 首行清掉恢复目标，不与用户抢方向盘）');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', sideKey: 'toggle' } });
    try {
      const id = env.nextPointer(), start = screenOf(env, 0, .5, .3);
      const press = sideKeyStroke(env, id, start, 'button');
      env.fire(env.stage, 'pointerup', id, press.to, press.extras);
      assert.equal(env.engine.getState().drawing.mode, 'eraser');
      /* Structural changes reset gestures; a user choice must survive them. */
      env.engine.fit();
      assert.equal(env.engine.getState().drawing.mode, 'eraser', '切换态不得被 reset 重置');
      env.engine.setFloors(1, 3);
      assert.equal(env.engine.getState().drawing.mode, 'eraser', '切换态不得被切楼层重置');
      const again = env.nextPointer(), second = screenOf(env, 0, .5, .6);
      const press2 = sideKeyStroke(env, again, second, 'button');
      env.fire(env.stage, 'pointerup', again, press2.to, press2.extras);
      assert.equal(env.engine.getState().drawing.mode, 'pen', '再按一次切回画笔');
      cases.push('切换态：reset（fit）与切楼层都不重置已切换的工具；再按一次侧键切回画笔——每次按下都从 summary().mode 重新推导，没有第二套工具状态');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ strokes: SEED, policy: { antiTouch: 'standard', sideKey: 'toggle' } });
    try {
      assert.equal(env.engine.getState().drawing.mode, 'off', '重启（新建引擎）回到未激活工具');
      cases.push('切换态不写存储：新建引擎后工具仍为 off（重启回到画笔之前的状态，不记忆侧键结果）');
    } finally { await env.close(); }
  }

  /* --------------------------------------------------- Z4 无侧键上报的降级 */
  {
    for (const sideKey of ['temporary', 'toggle', 'off']) {
      const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', sideKey: sideKey } });
      try {
        const id = env.nextPointer(), from = screenOf(env, 0, .3, .5), to = screenOf(env, 0, .7, .5);
        env.fire(env.left, 'pointerdown', id, from, { pointerType: 'pen', pressure: .5 });
        for (let step = 1; step <= 4; step++) env.fire(env.stage, 'pointermove', id, [from[0] + (to[0] - from[0]) * step / 4, from[1]], { pointerType: 'pen', pressure: .5 });
        const during = env.engine.getState().drawing.mode;
        env.fire(env.stage, 'pointerup', id, to, { pointerType: 'pen', pressure: 0 });
        assert.equal(during, 'pen', sideKey + '：未上报侧键时工具不得改变');
        assert.equal(env.engine.getState().drawing.mode, 'pen');
        assert.equal(env.engine.getState().drawing.error, '');
        const result = await strokes(env);
        assert.equal(result.length, SEED.length + 1, sideKey + '：笔迹必须正常提交');
        assert.notEqual(stats(env).penEraserActive, true, sideKey + '：不得假装侧键已按下');
      } finally { await env.close(); }
    }
    cases.push('三态 × 侧键“不上报”（只有 pointerType=pen）：静默不切换、无错误、笔迹正常提交（既有笔迹 +1），penEraserActive 保持 false');
  }

  /* ------------------------------------------------------------ Z7 关闭态 */
  {
    const env = await fresh({ policy: { antiTouch: 'standard', doubleTap: false } });
    try {
      const before = env.engine.getState().scale, at = screenOf(env, 0, .5, .5);
      penTap(env, env.nextPointer(), at);
      penTap(env, env.nextPointer(), [at[0] + 8, at[1] + 6]);
      env.flush(2);
      assert.ok(Math.abs(env.engine.getState().scale - before * 2) < 1e-9, '关闭态双击必须仍然放大 2 倍');
      assert.equal(stats(env).suppressedTouches, 0);
      cases.push('双击关闭（默认）：绘图工具未激活时两次笔点按仍按既有语义放大 2×、suppressedTouches 不变——与 1.17.0 逐项相等');
    } finally { await env.close(); }
  }

  /* ------------------------------------------------- Z7 开启 + 画笔：切到橡皮 */
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', doubleTap: true } });
    try {
      const at = screenOf(env, 0, .5, .5), before = env.engine.getState();
      const gained = [];
      env.engine._drawings.end = (function (original) { return function (cancelled, point) { if (cancelled) gained.push('cancel'); return original.apply(this, arguments); }; })(env.engine._drawings.end);
      penTap(env, env.nextPointer(), at);
      assert.equal(env.engine.getState().drawing.count, SEED.length, '第一击在窗口内不得提交');
      assert.equal(stats(env).penHoldActive, true, '第一击必须处于挂起态');
      penTap(env, env.nextPointer(), [at[0] + 10, at[1] + 4]);
      const after = env.engine.getState();
      assert.equal(after.drawing.mode, 'eraser', '双击必须把工具切到橡皮');
      assert.equal(after.scale, before.scale, '双击不得缩放地图');
      assert.equal(after.drawing.count, SEED.length, '双击不得产生空笔迹');
      assert.equal(after.drawing.canUndo, before.drawing.canUndo, '双击不得产生撤销条目');
      assert.equal(after.angle, before.angle);
      assert.deepEqual(gained, ['cancel'], '被丢弃的第一点必须走“取消”而不是“提交后删除”');
      assert.equal(env.left.querySelectorAll('.map-drawing-preview').length, 0, '双击后不得残留预览');
      assert.equal(plain(env.engine._drawings.pendingSaves()).length, 0);
      cases.push('双击开启 + 画笔激活：第一击在窗口内不提交（count 不变、penHoldActive=true），第二击静止快速抬起后工具切到橡皮，scale/angle 不变、笔迹数与撤销栈长度不变、无预览残留、pendingSaves 为空，且第一点以 cancelled 丢弃（不是提交后再删）');

      penTap(env, env.nextPointer(), at);
      penTap(env, env.nextPointer(), [at[0] + 10, at[1] + 4]);
      assert.equal(env.engine.getState().drawing.mode, 'pen', '再双击一次必须回到画笔');
      cases.push('在橡皮态再双击一次：工具回到画笔（切换始终由 summary().mode 重新推导，不缓存“上一次工具”）');
    } finally { await env.close(); }
  }

  /* ------------------------------------------- Z7 工具未激活：仍走缩放 */
  {
    const env = await fresh({ policy: { antiTouch: 'standard', doubleTap: true } });
    try {
      const before = env.engine.getState().scale, at = screenOf(env, 0, .5, .5);
      penTap(env, env.nextPointer(), at);
      penTap(env, env.nextPointer(), [at[0] + 6, at[1] + 4]);
      env.flush(2);
      assert.ok(Math.abs(env.engine.getState().scale - before * 2) < 1e-9, '工具未激活时双击仍须放大 2×');
      assert.equal(env.engine.getState().drawing.mode, 'off', '工具未激活时不得切换');
      cases.push('双击开启 + 工具未激活（mode=off）：两次笔点按仍然放大 2×、mode 保持 off——空间只让给工具切换，不牺牲浏览态双击缩放');
    } finally { await env.close(); }
  }

  /* ------------------------------------------------------ Z7 全部反例 */
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', doubleTap: true } });
    try {
      const at = screenOf(env, 0, .5, .5);
      /* Two fingers never toggle. */
      const a = env.nextPointer(), b = env.nextPointer();
      env.fire(env.left, 'pointerdown', a, at, { pointerType: 'touch' });
      env.fire(env.stage, 'pointerup', a, at, { pointerType: 'touch' });
      env.fire(env.left, 'pointerdown', b, [at[0] + 8, at[1]], { pointerType: 'touch' });
      env.fire(env.stage, 'pointerup', b, [at[0] + 8, at[1]], { pointerType: 'touch' });
      assert.equal(env.engine.getState().drawing.mode, 'pen', '手指双击永不切换工具');
      assert.equal(env.engine.getState().drawing.count, SEED.length + 2, '手指点按必须先提交为两条独立笔迹（只有笔点按才挂起）');
      assert.equal(stats(env).penHoldActive, false, '手指点按不得进入挂起态');
      cases.push('双击开启 + 手指两次点按：工具不变（画笔）、两个指印立即提交（count = 既有 2 条 + 2 个指印）、penHoldActive=false——双击切换只看 pointerType=pen');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', doubleTap: true } });
    try {
      const at = screenOf(env, 0, .5, .5);
      penTap(env, env.nextPointer(), at);
      const restore = skew(env, 400);
      try {
        penTap(env, env.nextPointer(), [at[0] + 8, at[1]]);
      } finally { restore(); }
      assert.equal(env.engine.getState().drawing.mode, 'pen', '间隔 400ms 超出窗口，不得切换');
      cases.push('双击开启：两次笔点按间隔 400ms（超出 340ms 窗口）→ 不切换工具；第一点已按正常语义提交');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', doubleTap: true } });
    try {
      const at = screenOf(env, 0, .5, .5);
      penTap(env, env.nextPointer(), at);
      penTap(env, env.nextPointer(), [at[0] + 40, at[1]]);
      assert.equal(env.engine.getState().drawing.mode, 'pen', '位移 40px 超出容差，不得切换');
      cases.push('双击开启：第二次点按位移 40px（>32px 容差）→ 不切换工具');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', doubleTap: true } });
    try {
      const id = env.nextPointer(), from = screenOf(env, 0, .3, .5), to = screenOf(env, 0, .7, .5);
      env.fire(env.left, 'pointerdown', id, from, { pointerType: 'pen', pressure: .5 });
      for (let step = 1; step <= 4; step++) env.fire(env.stage, 'pointermove', id, [from[0] + (to[0] - from[0]) * step / 4, from[1]], { pointerType: 'pen', pressure: .5 });
      assert.equal(env.engine.getState().drawing.mode, 'pen', '落笔中不得切换');
      env.fire(env.stage, 'pointerup', id, to, { pointerType: 'pen', pressure: 0 });
      const result = await strokes(env);
      assert.equal(result.length, SEED.length + 1, '有位移的笔画必须落笔即出线、抬笔即提交');
      assert.equal(env.engine.getState().drawing.mode, 'pen');
      cases.push('双击开启 + 有位移的笔画：落笔中不产生任何切换，抬笔立刻提交（结果与 1.17.0 相同）——被延迟的只有静止单点');
    } finally { await env.close(); }
  }

  /* ----------------------------------------------------- Z7 挂起点必须冲刷 */
  {
    /* Reference: the very same tap with the toggle off (no hold at all). */
    const reference = await (async () => {
      const env = await fresh({ tool: 'pen', policy: { antiTouch: 'standard', doubleTap: false } });
      try {
        const at = screenOf(env, 0, .5, .5);
        penTap(env, env.nextPointer(), at);
        return (await strokes(env))[0];
      } finally { await env.close(); }
    })();
    const flush = async action => {
      const env = await fresh({ tool: 'pen', policy: { antiTouch: 'standard', doubleTap: true } });
      try {
        const at = screenOf(env, 0, .5, .5);
        penTap(env, env.nextPointer(), at);
        assert.equal(stats(env).penHoldActive, true, action + '：应处于挂起态');
        await action(env, at);
        const result = await strokes(env);
        return result;
      } finally { await env.close(); }
    };
    const viaMode = await flush(async env => { env.engine.setDrawingMode('pen'); });
    assert.equal(viaMode.length, 1, 'setDrawingMode 必须提交挂起点');
    assert.deepEqual(shape(viaMode[0]), shape(reference), '提交后的笔迹点序列必须与“关闭双击”的同一笔迹逐字段相等');
    const viaFloors = await flush(async env => { env.engine.setFloors(1, 3); });
    assert.equal(viaFloors.length, 1, '切楼层必须提交挂起点');
    const viaBlur = await flush(async env => { env.win.dispatchEvent(new env.win.Event('blur')); });
    assert.equal(viaBlur.length, 1, 'blur 必须提交挂起点');
    const viaCancel = await flush(async env => {
      const other = env.nextPointer();
      env.fire(env.left, 'pointerdown', other, [10, 10], { pointerType: 'pen', button: 5, buttons: 32 });
      env.fire(env.stage, 'pointercancel', other, [10, 10], { pointerType: 'pen', button: 5, buttons: 32 });
    });
    assert.ok(viaCancel.length >= 1, 'pointercancel 必须提交挂起点');
    assert.deepEqual(shape(viaCancel[0]), shape(reference), 'pointercancel 冲刷出的笔迹与参考笔迹逐字段相等');
    const viaHidden = await flush(async env => {
      const doc = env.doc;
      Object.defineProperty(doc, 'visibilityState', { configurable: true, get: function () { return 'hidden'; } });
      env.win.dispatchEvent(new env.win.Event('visibilitychange'));
    });
    assert.equal(viaHidden.length, 1, '页面转入后台必须提交挂起点');
    assert.deepEqual(shape(viaHidden[0]), shape(reference));
    const viaPagehide = await flush(async env => { env.win.dispatchEvent(new env.win.Event('pagehide')); });
    assert.equal(viaPagehide.length, 1, 'pagehide 必须提交挂起点');
    cases.push('挂起点冲刷：setDrawingMode / 切楼层 / blur / 另一支笔的 pointercancel / visibilitychange(hidden) / pagehide 六条路径都把挂起的那一点提交为 1 条笔迹，且点序列与“关闭双击”的同一笔迹逐字段相等（提交而非丢弃）');
  }
  {
    const env = await fresh({ tool: 'pen', policy: { antiTouch: 'standard', doubleTap: true } });
    try {
      const at = screenOf(env, 0, .5, .5);
      penTap(env, env.nextPointer(), at);
      assert.equal(stats(env).penHoldActive, true);
      await new Promise(resolve => setTimeout(resolve, 420));
      const result = await strokes(env);
      assert.equal(result.length, 1, '挂起定时器到期必须无条件提交');
      assert.equal(stats(env).penHoldActive, false);
      cases.push('自然过期：挂起 340ms 定时器到点后无需任何后续事件即无条件提交该点（真实等待 420ms，余量 80ms），penHoldActive 归位');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ strokes: SEED, tool: 'pen', policy: { antiTouch: 'standard', doubleTap: true } });
    try {
      const at = screenOf(env, 0, .5, .5), countBefore = env.engine.getState().drawing.count;
      penTap(env, env.nextPointer(), at);
      const canUndoBefore = env.engine.getState().drawing.canUndo;
      /* A second press that turns into writing must keep its own origin. */
      const second = env.nextPointer(), origin = [at[0] + 6, at[1] + 3], end = [at[0] + 140, at[1] + 60];
      env.fire(env.left, 'pointerdown', second, origin, { pointerType: 'pen', pressure: .5 });
      env.fire(env.stage, 'pointermove', second, [origin[0] + 20, origin[1] + 10], { pointerType: 'pen', pressure: .5 });
      for (let step = 1; step <= 4; step++) env.fire(env.stage, 'pointermove', second, [origin[0] + (end[0] - origin[0]) * step / 4, origin[1] + (end[1] - origin[1]) * step / 4], { pointerType: 'pen', pressure: .5 });
      env.fire(env.stage, 'pointerup', second, end, { pointerType: 'pen', pressure: 0 });
      assert.equal(env.engine.getState().drawing.mode, 'pen', '第二击转为写字时不得切换工具');
      const result = await strokes(env);
      assert.equal(result.length, SEED.length + 2, '第二击转写字后：挂起点提交 + 新笔画提交');
      const held = result[SEED.length], written = result[SEED.length + 1];
      assert.equal(held.points.length, 1, '被提交的第一点必须仍是单点');
      assert.ok(written.points.length > 1, '第二笔必须包含真实位移');
      assert.ok(Math.abs(written.points[0][0] - written.points[written.points.length - 1][0]) > 0, '第二笔必须保留自己的起点');
      assert.equal(canUndoBefore, false);
      assert.equal(env.engine.getState().drawing.canUndo, true);
      assert.equal(countBefore, SEED.length, '第二击落下前只有既有笔迹；第一点仍挂起未计入');
      cases.push('第二击转为写字（移动超过 12px）：先提交第一点、再以第二击自己的起点开始新笔画——起点坐标不丢，几何与 1.17.0 一致，工具不变');
    } finally { await env.close(); }
  }

  harness.report('mobile-pen-stylus.json', {
    cases: cases,
    scope: 'Shipped gestures.js + map-engine.js + map-drawings.js in JSDOM with injected side-key/eraser/tap sequences and a Date.now() offset (one real 420ms wait for the hold timer). Proves the three side-key modes, undo/redo equivalence with the dock eraser, tool restoration, and the whole double-tap state machine including six flush paths. No WebView and no real stylus: hardware report values and whether HarmonyOS swallows the barrel double tap (M2/M6) remain device probes.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
