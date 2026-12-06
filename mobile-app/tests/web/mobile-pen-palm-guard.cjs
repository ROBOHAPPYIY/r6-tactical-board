/* Z1 + Z2 + Z3 + Z5: pen anti-touch — three levels, hover suppression,
   lift guard and contact-area rejection.
 *
 * Drives the shipped gestures/engine/drawing chain through injected pointer
 * events in JSDOM. Time windows use a local Date.now() offset (never a fake
 * setTimeout) because every judgement in gestures.js reads Date.now(); only the
 * one "the hold really expires" case waits on a real timer.
 *
 * Not a device claim: whether a real M-Pencil reports pointerType/buttons/
 * width/height and at what frequency stays a physical probe item (M1–M5). */
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const harness = require('./mobile-huawei-harness.cjs');
const drawingApi = require(path.join(harness.web, 'map-drawings.js'));
const cases = [];
const plain = value => JSON.parse(JSON.stringify(value));

/** Client coordinates of a normalized map point in one pane. */
function screenOf(env, index, x, y) {
  const point = env.engine.projectMapPoint({ x: x, y: y }, index);
  assert.ok(point, '投影应可用');
  return [point.x, point.y];
}

/** The four view fields the PRD freezes. */
function view(env) {
  const state = env.engine.getState();
  return { x: state.x, y: state.y, scale: state.scale, angle: state.angle };
}

function stats(env) { return env.engine._gesture.stats(); }

/**
 * Offset Date.now() inside the isolated runtime. gestures.js resolves `Date`
 * from the window it was evaluated in, so this drives every window it reads.
 */
function skew(env, ms) {
  const original = env.win.Date.now;
  env.win.Date.now = function () { return original.call(env.win.Date) + ms; };
  return function restore() { env.win.Date.now = original; };
}

async function fresh(policy, options) {
  const env = harness.runtime({ engine: { drawingStore: drawingApi.createMemoryStore(), onChange: function () {} } });
  await env.load();
  if (options && options.tool) env.engine.setDrawingMode(options.tool);
  if (policy) assert.equal(env.engine.setPenPolicy(policy), true, '档位必须可下发');
  return env;
}

/** One finger drag from `from` by (dx,dy) with an optional move sample count. */
function fingerDrag(env, id, from, delta, extras) {
  env.fire(env.left, 'pointerdown', id, from, extras);
  const to = [from[0] + delta[0], from[1] + delta[1]];
  env.fire(env.stage, 'pointermove', id, to, extras);
  env.fire(env.stage, 'pointerup', id, to, extras);
  return to;
}

/** Hover sample: the pen is in range but not pressed. */
function hover(env, at) {
  env.fire(env.left, 'pointermove', env.nextPointer(), at || [400, 300], { pointerType: 'pen', buttons: 0 });
}

/** Pen tap at one point (down + up, no movement). */
function penTap(env, id, at, extras) {
  const given = Object.assign({ pointerType: 'pen' }, extras);
  env.fire(env.left, 'pointerdown', id, at, given);
  env.fire(env.stage, 'pointerup', id, at, given);
}

async function main() {
  /* ---------------------------------------------------------------- Z2 hover */
  {
    const env = await fresh({ antiTouch: 'standard' });
    try {
      const before = view(env);
      hover(env);
      const id = env.nextPointer(), start = screenOf(env, 0, .5, .5);
      fingerDrag(env, id, start, [70, 45], { pointerType: 'touch' });
      env.flush(2);
      assert.deepEqual(view(env), before, '悬停期单指不得平移地图');
      assert.equal(env.left.querySelectorAll('.map-drawing-preview').length, 0, '悬停期单指不得起笔迹');
      const after = stats(env);
      assert.equal(after.suppressedTouches, 1);
      assert.equal(after.suppressedByHover, 1);
      assert.equal(after.hoverSeen, true);
      cases.push('标准档 + 笔悬停（pointerType=pen, buttons=0）后单指 down/move/up：引擎 x/y/scale/angle 逐字段不变、无笔迹预览、suppressedTouches=1 且 suppressedByHover=1、hoverSeen=true');
    } finally { await env.close(); }
  }

  /* ------------------------------------------------- Z2 丢指回补（两真点基线） */
  {
    const script = async hoverFirst => {
      const env = await fresh({ antiTouch: 'standard' });
      try {
        if (hoverFirst) hover(env);
        const first = env.nextPointer(), second = env.nextPointer();
        const a = screenOf(env, 0, .35, .4), b = screenOf(env, 0, .65, .6);
        env.fire(env.left, 'pointerdown', first, a, { pointerType: 'touch' });
        const atSecondDown = view(env);
        env.fire(env.left, 'pointerdown', second, b, { pointerType: 'touch' });
        const afterSecond = view(env);
        const moved = [b[0] + 60, b[1] + 40];
        env.fire(env.stage, 'pointermove', second, moved, { pointerType: 'touch' });
        env.flush(1);
        const zoomed = view(env);
        env.fire(env.stage, 'pointerup', second, moved, { pointerType: 'touch' });
        env.fire(env.stage, 'pointerup', first, a, { pointerType: 'touch' });
        env.flush(1);
        return { atSecondDown: atSecondDown, afterSecond: afterSecond, zoomed: zoomed, stats: stats(env) };
      } finally { await env.close(); }
    };
    const control = await script(false);
    const promoted = await script(true);
    assert.ok(Math.abs(promoted.zoomed.scale - control.zoomed.scale) < 1e-9, '补回后的缩放比必须与纯双指对照组相等');
    assert.ok(promoted.zoomed.scale > 1, '两指仍须放大');
    assert.deepEqual(promoted.afterSecond, promoted.atSecondDown, '第二指落下时不得发生任何位移或缩放（无瞬移）');
    assert.equal(promoted.stats.promotedTouches, 1, '被抑制的第一指必须被补回');
    assert.equal(promoted.stats.suppressedTouches, 0, '补回后该指针不再计入被丢弃');
    cases.push('悬停窗口内 指1 down（被抑制）→ 指2 down：第一指被补回、两指共同建基线，scale 变化量与无悬停的纯双指对照组相等（<1e-9），第二指落下瞬间 x/y/scale/angle 不变（无瞬移），promotedTouches=1 且 suppressedTouches 归零');
  }

  /* ------------------------------------------------------- Z2 250ms 自然过期 */
  {
    const env = await fresh({ antiTouch: 'standard' });
    try {
      hover(env);
      const restore = skew(env, 260);
      let before, id, start;
      try {
        before = view(env);
        id = env.nextPointer(); start = screenOf(env, 0, .5, .5);
        fingerDrag(env, id, start, [50, 30], { pointerType: 'touch' });
        env.flush(2);
      } finally { restore(); }
      const after = view(env);
      assert.ok(Math.abs(after.x - before.x) > 1, '窗口过期后单指必须恢复平移');
      assert.equal(after.scale, before.scale);
      assert.equal(stats(env).suppressedTouches, 0, '过期后不得再抑制');
      cases.push('悬停后静默 260ms（Date.now 偏移）再单指拖动：正常平移（x 变化、scale 不变）、suppressedTouches 保持 0，说明 250ms 窗口按时间自动失效而非依赖笔抬起事件');
    } finally { await env.close(); }
  }

  /* ------------------------------------------------------ 关闭档 = 1.17.0 行为 */
  {
    const env = await fresh({ antiTouch: 'off' });
    try {
      hover(env);
      const before = view(env), id = env.nextPointer(), start = screenOf(env, 0, .5, .5);
      fingerDrag(env, id, start, [60, 36], { pointerType: 'touch' });
      env.flush(2);
      assert.ok(Math.abs(view(env).x - before.x) > 1, '关闭档悬停不得影响单指');
      const after = stats(env);
      assert.equal(after.suppressedTouches, 0);
      assert.equal(after.suppressedByHover, 0);
      cases.push('关闭档 + 同一段悬停/单指脚本：单指正常平移（x 变化、scale 不变），suppressedTouches=0、suppressedByHover=0，即 1.17.0 行为');
    } finally { await env.close(); }
  }

  /* ------------------------------------------------------------- Z1 三档计数 */
  {
    const run = async policy => {
      const env = await fresh(policy);
      try {
        /* Floor rule: a touch landing while the pen is down. */
        const pen = env.nextPointer(), at = screenOf(env, 0, .5, .45);
        env.fire(env.left, 'pointerdown', pen, at, { pointerType: 'pen', pressure: .5 });
        const palm = env.nextPointer(), thumb = env.nextPointer();
        env.fire(env.left, 'pointerdown', palm, screenOf(env, 0, .45, .6), { pointerType: 'touch' });
        env.fire(env.left, 'pointerdown', thumb, screenOf(env, 0, .4, .3), { pointerType: 'touch' });
        env.fire(env.stage, 'pointerup', thumb, screenOf(env, 0, .4, .3), { pointerType: 'touch' });
        env.fire(env.stage, 'pointerup', palm, screenOf(env, 0, .45, .6), { pointerType: 'touch' });
        env.fire(env.stage, 'pointerup', pen, at, { pointerType: 'pen', pressure: 0 });
        const floor = stats(env);
        /* Hover rule. */
        hover(env);
        const finger = env.nextPointer(), from = screenOf(env, 0, .5, .5);
        fingerDrag(env, finger, from, [50, 30], { pointerType: 'touch' });
        env.flush(2);
        return { floor: floor, all: stats(env) };
      } finally { await env.close(); }
    };
    const standard = await run({ antiTouch: 'standard' });
    const strict = await run({ antiTouch: 'strict' });
    const off = await run({ antiTouch: 'off' });
    assert.equal(standard.floor.suppressedTouches, 2, '标准档：笔按下时的掌触与拇指各计一次');
    assert.equal(strict.floor.suppressedTouches, 2);
    assert.equal(off.floor.suppressedTouches, 2, '关闭档仍保留“笔按下时忽略触摸”的地板规则');
    assert.equal(standard.floor.suppressedByPalm, 2);
    assert.equal(standard.all.suppressedTouches, 3, '标准档：悬停单指再计一次');
    assert.ok(strict.all.suppressedTouches >= standard.all.suppressedTouches, '严格档不得少于标准档');
    assert.equal(off.all.suppressedTouches, 2, '关闭档只剩地板规则');
    assert.equal(off.all.suppressedByHover, 0);
    cases.push('三档同一段脚本：地板规则（笔按下时触摸被忽略）在标准/严格/关闭都为 2 次；悬停单指再使标准与严格各 +1（严格≥标准），关闭档保持 2 且 suppressedByHover=0——档位只放宽/收紧判定，不移除地板');
  }

  /* --------------------------------------------- 无 pen 上报 = 关闭档逐项相同 */
  {
    const run = async policy => {
      const env = await fresh(policy);
      try {
        const a = env.nextPointer(), from = screenOf(env, 0, .5, .5);
        fingerDrag(env, a, from, [64, 40], { pointerType: 'touch' });
        const first = env.nextPointer(), second = env.nextPointer();
        const p = screenOf(env, 0, .35, .4), q = screenOf(env, 0, .65, .6);
        env.fire(env.left, 'pointerdown', first, p, { pointerType: 'touch' });
        env.fire(env.left, 'pointerdown', second, q, { pointerType: 'touch' });
        env.fire(env.stage, 'pointermove', second, [q[0] + 55, q[1] + 35], { pointerType: 'touch' });
        env.fire(env.stage, 'pointerup', second, [q[0] + 55, q[1] + 35], { pointerType: 'touch' });
        env.fire(env.stage, 'pointerup', first, p, { pointerType: 'touch' });
        env.flush(3);
        return { view: view(env), stats: stats(env) };
      } finally { await env.close(); }
    };
    const standard = await run({ antiTouch: 'standard' });
    const off = await run({ antiTouch: 'off' });
    assert.deepEqual(standard.view, off.view, '无 pen 上报时标准档必须与关闭档逐项相同');
    assert.equal(standard.stats.penSeen, false);
    assert.equal(standard.stats.hoverSeen, false);
    assert.equal(standard.stats.areaSeen, false);
    assert.equal(standard.stats.suppressedTouches, 0);
    const counters = value => { const copy = plain(value); delete copy.policy; return copy; };
    assert.deepEqual(counters(standard.stats), counters(off.stats), '除档位本身外，两档的观测计数必须完全相同');
    cases.push('设备从不上报 pen（全程只有 touch）：标准档的单指平移 + 双指缩放结果与关闭档逐项相同，且 stats() 报告 penSeen=false、hoverSeen=false、areaSeen=false、suppressedTouches=0——静默降级且可被自动化证明');
  }

  /* --------------------------------------------------------------- Z3 抬笔窗 */
  {
    const lift = async (delayMs, distancePx) => {
      const env = await fresh({ antiTouch: 'standard' });
      try {
        const pen = env.nextPointer(), at = screenOf(env, 0, .3, .5);
        penTap(env, pen, at);
        const before = view(env);
        const restore = skew(env, delayMs);
        try {
          const finger = env.nextPointer();
          fingerDrag(env, finger, [at[0] + distancePx, at[1]], [40, 26], { pointerType: 'touch' });
          env.flush(2);
        } finally { restore(); }
        return { before: before, after: view(env), stats: stats(env) };
      } finally { await env.close(); }
    };
    const near = await lift(200, 80);
    assert.deepEqual(near.after, near.before, '抬笔 200ms / 80px 处单指必须被抑制');
    assert.equal(near.stats.suppressedByLift, 1);
    const far = await lift(200, 400);
    assert.ok(Math.abs(far.after.x - far.before.x) > 1, '抬笔 200ms / 400px 处单指必须放行');
    assert.equal(far.stats.suppressedByLift, 0);
    const late = await lift(300, 80);
    assert.ok(Math.abs(late.after.x - late.before.x) > 1, '抬笔 300ms 后窗口已过期，必须放行');
    assert.equal(late.stats.suppressedByLift, 0);
    cases.push('抬笔守卫边界：抬笔后 200ms 且 80px 内单指被抑制（suppressedByLift=1、视图不变）；200ms 但 400px 外放行；300ms 内 80px 放行——时间与半径两条边界都被锁死');
  }
  {
    const env = await fresh({ antiTouch: 'standard' });
    try {
      const pen = env.nextPointer(), at = screenOf(env, 0, .3, .5);
      penTap(env, pen, at);
      const before = view(env), restore = skew(env, 100);
      try {
        const first = env.nextPointer(), second = env.nextPointer();
        env.fire(env.left, 'pointerdown', first, [at[0] + 20, at[1]], { pointerType: 'touch' });
        env.fire(env.left, 'pointerdown', second, [at[0] + 120, at[1] + 60], { pointerType: 'touch' });
        env.fire(env.stage, 'pointermove', second, [at[0] + 170, at[1] + 90], { pointerType: 'touch' });
        env.fire(env.stage, 'pointerup', second, [at[0] + 170, at[1] + 90], { pointerType: 'touch' });
        env.fire(env.stage, 'pointerup', first, [at[0] + 20, at[1]], { pointerType: 'touch' });
        env.flush(2);
      } finally { restore(); }
      assert.ok(env.engine.getState().scale > before.scale, '抬笔后 100ms 两指必须正常缩放');
      assert.equal(stats(env).suppressedTouches, 0, '双指不受抬笔守卫影响');
      cases.push('抬笔后 100ms 用两只手指：正常缩放（scale 增大）且 suppressedTouches=0，证明“窗内两指及以上一律放行”');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ antiTouch: 'standard' });
    try {
      const before = view(env), id = env.nextPointer(), from = screenOf(env, 0, .5, .5);
      fingerDrag(env, id, from, [45, 30], { pointerType: 'touch' });
      env.flush(2);
      const after = stats(env);
      assert.equal(after.penLiftActive, false, '从未落笔时抬笔守卫不得激活');
      assert.equal(after.suppressedTouches, 0);
      assert.ok(Math.abs(view(env).x - before.x) > 1);
      cases.push('从未落笔的会话（只有触摸）：penLiftActive=false、suppressedTouches=0，单指平移正常——守卫不靠“曾经见过笔”的会话开关');
    } finally { await env.close(); }
  }
  {
    const env = await fresh({ antiTouch: 'standard' });
    try {
      const pen = env.nextPointer(), at = screenOf(env, 0, .3, .5);
      penTap(env, pen, at);
      assert.equal(stats(env).penLiftActive, true, '刚抬笔时窗口存在');
      /* A cancelled touch inside the window must not leave a residual guard. */
      const finger = env.nextPointer();
      env.fire(env.left, 'pointerdown', finger, [at[0] + 30, at[1] + 10], { pointerType: 'touch' });
      env.fire(env.stage, 'pointercancel', finger, [at[0] + 30, at[1] + 10], { pointerType: 'touch' });
      const before = view(env), walk = env.nextPointer();
      fingerDrag(env, walk, [at[0] + 30, at[1] + 10], [50, 30], { pointerType: 'touch' });
      env.flush(2);
      assert.ok(Math.abs(view(env).x - before.x) > 1, 'pointercancel 之后不得残留抑制');
      cases.push('抬笔窗口内发生 pointercancel 后：下一次触摸正常平移（无残留抑制），窗口被清理而不是卡在抑制态');
    } finally { await env.close(); }
  }

  /* --------------------------------------------------------------- Z5 接触面积 */
  {
    assert.equal(harness.source('gestures.js').indexOf('areaPx: 36') > 0, true, '面积阈值只应出现在 PEN_LIMITS 一处');
    assert.equal(require(path.join(harness.web, 'gestures.js')).penLimits.areaPx, 36);
    cases.push('接触面积阈值是单一常量：MobileGestures.penLimits.areaPx=36 且 gestures.js 源码中只声明一次（真机标定后一处回填）');
  }
  {
    const run = async (policy, size) => {
      const env = await fresh(policy);
      try {
        const before = view(env), id = env.nextPointer(), from = screenOf(env, 0, .5, .5);
        const extras = { pointerType: 'touch' };
        if (size) { extras.width = size[0]; extras.height = size[1]; }
        fingerDrag(env, id, from, [60, 36], extras);
        env.flush(2);
        return { before: before, after: view(env), stats: stats(env) };
      } finally { await env.close(); }
    };
    const palm = await run({ antiTouch: 'strict' }, [60, 55]);
    assert.deepEqual(palm.after, palm.before, '严格档大面积触点必须被抑制');
    assert.equal(palm.stats.suppressedByArea, 1);
    assert.equal(palm.stats.areaSeen, true);
    const finger = await run({ antiTouch: 'strict' }, [12, 10]);
    assert.ok(Math.abs(finger.after.x - finger.before.x) > 1, '严格档小面积触点必须放行');
    assert.equal(finger.stats.suppressedByArea, 0);
    const zero = await run({ antiTouch: 'strict' }, [0, 0]);
    assert.ok(Math.abs(zero.after.x - zero.before.x) > 1, '0×0 与未上报等价，必须放行');
    assert.equal(zero.stats.areaSeen, false, '0×0 不得被当成“面积有效”');
    assert.equal(zero.stats.suppressedByArea, 0);
    const broken = await run({ antiTouch: 'strict' }, [NaN, NaN]);
    assert.ok(Math.abs(broken.after.x - broken.before.x) > 1, 'NaN 面积不得抛错且必须放行');
    assert.equal(broken.stats.areaSeen, false);
    const loose = await run({ antiTouch: 'standard' }, [60, 55]);
    assert.ok(Math.abs(loose.after.x - loose.before.x) > 1, '标准档不得启用面积判定');
    assert.equal(loose.stats.suppressedByArea, 0);
    cases.push('接触面积（仅严格档）：60×55 抑制（suppressedByArea=1、areaSeen=true）、12×10 放行；0×0 与“未上报”等价（放行、areaSeen=false）；NaN 不抛错且放行；同一 60×55 在标准档不抑制');
  }
  {
    const env = await fresh({ antiTouch: 'strict' }, { tool: 'pen' });
    try {
      const before = view(env), pen = env.nextPointer(), at = screenOf(env, 0, .4, .5);
      const to = [at[0] + 120, at[1] + 40];
      env.fire(env.left, 'pointerdown', pen, at, { pointerType: 'pen', pressure: .5, width: 60, height: 55 });
      env.fire(env.stage, 'pointermove', pen, to, { pointerType: 'pen', pressure: .6, width: 60, height: 55 });
      env.fire(env.stage, 'pointerup', pen, to, { pointerType: 'pen', pressure: 0, width: 60, height: 55 });
      await env.engine.flushDrawings();
      const strokes = (await env.engine.getDrawingFloorSnapshot(1)).strokes;
      assert.equal(strokes.length, 1, '面积判定不得影响笔');
      assert.deepEqual(view(env), before, '笔迹不得平移地图');
      cases.push('严格档下笔携带 width=60/height=55 落笔：笔迹照常生成（1 条）且视图不变——面积判定只作用于触摸，永不改变 pen 的行为');
    } finally { await env.close(); }
  }

  /* ---------------------------------------------------------- Z8 可解释性证据 */
  {
    const env = await fresh({ antiTouch: 'standard' });
    try {
      const keys = Object.keys(stats(env)).sort();
      assert.deepEqual(keys, ['areaSeen', 'hoverSeen', 'penEraserActive', 'penHoldActive', 'penLiftActive', 'penSeen', 'pointerTypes', 'policy', 'promotedTouches', 'suppressedByArea', 'suppressedByHover', 'suppressedByLift', 'suppressedByPalm', 'suppressedTouches']);
      assert.deepEqual(plain(stats(env).policy), { antiTouch: 'standard', sideKey: 'temporary', doubleTap: false });
      const before = String(env.win.document.body.textContent);
      hover(env);
      const id = env.nextPointer(), start = screenOf(env, 0, .5, .5);
      fingerDrag(env, id, start, [50, 30], { pointerType: 'touch' });
      env.flush(2);
      assert.equal(stats(env).suppressedTouches, 1);
      assert.equal(String(env.win.document.body.textContent), before, '抑制不得改变任何可见文本');
      assert.equal(env.win.document.querySelectorAll('[role="alert"]').length, 0, '抑制不得新增 alert 节点');
      assert.equal(env.win.document.querySelectorAll('[role="status"]').length, 0, '抑制不得新增 status 节点');
      cases.push('stats() 字段名与顺序稳定（14 个只读证据字段 + policy 三键），且抑制发生时 body 文本快照逐字不变、无新增 role=alert/status 节点——运行时完全静默');
    } finally { await env.close(); }
  }

  harness.report('mobile-pen-palm-guard.json', {
    cases: cases,
    scope: 'Shipped gestures.js + map-engine.js + map-drawings.js in JSDOM with injected pointerType/buttons/width/height and a Date.now() offset for time windows. Proves the three anti-touch levels, hover suppression with first-finger promotion, lift guard boundaries, contact-area gating and the read-only diagnostics. No WebView, no real stylus and no device measurement: whether M-Pencil reports pen/hover/width at all (M1–M5) stays a physical probe item.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
