/* Self-check for the harmony test harness: the tooling the other harmony
   suites depend on must be provably working before it is trusted.

   Deliberately no product performance assertion lives here: harness checks use
   literal fixtures only, so today's measurements never become a contract. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [];

function collection() {
  const env = harness.runtime({ build: false });
  return env;
}

async function main() {
  /* 1. Controllable animation frames. */
  {
    const env = collection();
    const order = [];
    env.win.requestAnimationFrame(function () { order.push('a'); });
    env.win.requestAnimationFrame(function () { order.push('b'); });
    assert.equal(env.frames.size, 2);
    env.flush(1);
    assert.deepEqual(order, ['a', 'b']);
    assert.equal(env.frames.size, 0);
    let cancelled = false;
    const id = env.win.requestAnimationFrame(function () { cancelled = true; });
    env.win.cancelAnimationFrame(id);
    assert.equal(env.frames.size, 0);
    assert.equal(env.flush(3), 0);
    assert.equal(cancelled, false);
    env.win.close();
    cases.push('可控 requestAnimationFrame 队列：flush(n) 只执行当时已入队的回调，cancelAnimationFrame 可撤销，空队列返回 0 帧');
  }

  /* 2. Pointer injection with pen attributes and coalesced samples. */
  {
    const env = collection();
    const seen = [];
    env.left.addEventListener('pointerdown', function (event) { seen.push({ type: event.pointerType, pressure: event.pressure, button: event.button, buttons: event.buttons, x: event.clientX, y: event.clientY, coalesced: typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents().map(function (item) { return [item.clientX, item.clientY, item.pressure]; }) : null }); });
    env.fire(env.left, 'pointerdown', 7, [11, 22], { pointerType: 'pen', pressure: .73, button: 5, buttons: 32, coalesced: [{ clientX: 1, clientY: 2, pressure: .1 }, { clientX: 3, clientY: 4, pressure: .9 }] });
    env.fire(env.left, 'pointerdown', 8, [5, 6]);
    assert.deepEqual(seen[0], { type: 'pen', pressure: .73, button: 5, buttons: 32, x: 11, y: 22, coalesced: [[1, 2, .1], [3, 4, .9]] });
    assert.deepEqual(seen[1], { type: 'touch', pressure: 0, button: 0, buttons: 1, x: 5, y: 6, coalesced: null });
    env.win.close();
    cases.push('指针注入可携带 pointerType / pressure / button / buttons / getCoalescedEvents；未注入时退化为普通触摸事件且不带伪造的合并点');
  }

  /* 3. Synchronous layout read counter. */
  {
    const env = collection();
    const counter = harness.countRectReads({ left: env.left, right: env.right, stage: env.stage });
    env.left.getBoundingClientRect(); env.left.getBoundingClientRect(); env.right.getBoundingClientRect();
    assert.equal(counter.reads, 3);
    assert.deepEqual(counter.byName, { left: 2, right: 1, stage: 0 });
    counter.reset();
    env.stage.getBoundingClientRect();
    assert.equal(counter.reads, 1);
    counter.stop();
    env.left.getBoundingClientRect(); env.right.getBoundingClientRect();
    assert.equal(counter.reads, 1);
    assert.equal(env.rect(0).width, 960);
    env.win.close();
    cases.push('countRectReads 精确统计每帧同步布局读取次数（分元素计数），stop() 还原原函数且不影响返回的真实矩形');
  }

  /* 4. Style property write counter. */
  {
    const env = collection();
    const target = env.doc.createElement('div');
    env.doc.body.appendChild(target);
    const counter = harness.countStyleWrites(target, 'transform');
    target.style.transform = 'translate(1px, 2px)';
    target.style.transform = 'translate(3px, 4px)';
    assert.equal(target.style.transform, 'translate(3px, 4px)');
    assert.equal(counter.writes, 2);
    target.style.transform;
    assert.equal(counter.writes, 2);
    counter.stop();
    target.style.transform = 'translate(9px, 9px)';
    assert.equal(counter.writes, 2);
    assert.equal(target.style.transform, 'translate(9px, 9px)');
    env.win.close();
    cases.push('countStyleWrites 只统计写入（读取不计数），委托 CSSStyleDeclaration 描述符后取值仍正确，stop() 后恢复原生行为');
  }

  /* 5. Attribute write counter. */
  {
    const env = collection();
    const node = env.doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const counter = harness.countAttributeWrites([node], ['width', 'height', 'viewBox']);
    node.setAttribute('width', '10');
    node.setAttribute('width', '10');
    node.setAttribute('viewBox', '0 0 10 10');
    node.removeAttribute('height');
    node.setAttribute('class', 'ignored');
    assert.equal(counter.writes, 4);
    assert.deepEqual(counter.byName, { width: 2, height: 1, viewBox: 1 });
    assert.equal(node.getAttribute('width'), '10');
    counter.stop();
    node.setAttribute('width', '20');
    assert.equal(counter.writes, 4);
    env.win.close();
    cases.push('countAttributeWrites 按属性名统计 setAttribute／removeAttribute，未监视的属性（如 class）不计入，取值不受包装影响');
  }

  /* 6. Token parsing and contrast maths. */
  {
    const tokens = harness.readTokens(':root{--v-a:#10151b;--v-b:var(--v-a);--v-c:var(--v-b);--sized:4px}');
    assert.equal(tokens['--v-a'], '#10151b');
    assert.equal(harness.resolveToken(tokens, '--v-c'), '#10151b');
    assert.equal(harness.resolveToken(tokens, '--v-a'), '#10151b');
    assert.throws(function () { harness.resolveToken(tokens, '--v-missing'); }, /令牌无法解析/);
    assert.ok(Math.abs(harness.contrast('#000000', '#ffffff') - 21) < 1e-9);
    assert.ok(Math.abs(harness.contrast('#ffffff', '#ffffff') - 1) < 1e-9);
    assert.ok(Math.abs(harness.contrast('#777777', '#ffffff') - 4.478) < 0.01);
    assert.deepEqual(harness.rgb('#fff'), { r: 255, g: 255, b: 255 });
    assert.equal(harness.rgb('red'), null);
    cases.push('readTokens 解析 :root 自定义属性，resolveToken 递归展开 var() 链并对缺失令牌抛错；contrast() 复算 WCAG 2.1 比值（黑白 21:1）');
  }

  /* 7. Isolation: the production chain runs in this runtime without touching disk. */
  {
    const env = harness.runtime({ rects: [{ left: 0, top: 0, width: 800, height: 400 }, { left: 0, top: 400, width: 800, height: 400 }] });
    try {
      const state = await env.load();
      assert.equal(state.mapId, 'harmonymap');
      assert.ok(env.left.querySelector('.mobile-map-svg'));
      assert.equal(env.captures.size, 0);
      const before = env.engine.getState().sourceGeneration;
      env.resize();
      env.flush(2);
      assert.equal(env.engine.getState().sourceGeneration, before);
      assert.equal(harness.stylesheetNames().length >= 5, true);
    } finally { await env.close(); }
    cases.push('隔离运行时可直接加载生产引擎与内置夹具地图，resize／rAF 由测试控制，index.html 样式表顺序可读（供令牌白名单复用）');
  }

  /* 8. Geometry fixtures are explicit and rewritable. */
  {
    const env = collection();
    assert.deepEqual(env.rect(0), { left: 32, top: 58, width: 960, height: 480 });
    env.setRect(0, { width: 400 });
    assert.deepEqual(env.rect(0), { left: 32, top: 58, width: 400, height: 480 });
    assert.deepEqual(env.rect(1), { left: 32, top: 538, width: 960, height: 480 });
    env.setRects([{ left: 0, top: 0, width: 100, height: 100 }, { left: 0, top: 100, width: 100, height: 100 }]);
    assert.deepEqual(env.rect(0), { left: 0, top: 0, width: 100, height: 100 });
    env.win.close();
    cases.push('矩形夹具可逐字段改写（模拟面板开合／旋屏／分屏），默认左右窗几何确定，供帧预算与锚点断言复用');
  }

  assert.ok(cases.length >= 5);
  harness.report('mobile-huawei-harness-selfcheck.json', {
    cases: cases,
    scope: 'Node/JSDOM self-check of the harmony harness only: animation-frame queue, pointer/pen injection, layout-read/style-write/attribute-write counters, token and contrast maths. No product behaviour or performance number is asserted here, and no browser or Android device is involved.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
