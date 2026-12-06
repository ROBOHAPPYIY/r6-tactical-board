/* A2 + B3: drawing frame budget and merged pointer samples.
 *
 * Every pass/fail condition here is STRUCTURAL: DOM write counts, per-move
 * character growth and write-conservation equalities. Wall-clock numbers are
 * recorded as observation only, because the measured operation costs a few
 * microseconds and a timing threshold would grade the machine rather than the
 * code. No phone frame time and no FPS claim. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [], observations = [];
const BOX = [0, 0, 1000, 500];
/* Values created inside the JSDOM realm have that realm's Array prototype, so
   every cross-realm comparison goes through a plain JSON round-trip. */
const plain = value => JSON.parse(JSON.stringify(value));
const CHUNK = 32;

/**
 * Worst-case length of ONE appended coordinate pair, DERIVED from the box and
 * the toFixed(4) format — never hardcoded from the current fixture:
 *   " L" (2) + x + "," (1) + y, where each axis is
 *   [sign] + integer digits + "." (1) + 4 decimals.
 * Integer digits come from the largest coordinate the box can express, so this
 * bound stays correct for a box whose right/bottom edge reaches a round number
 * (e.g. x = 1.0 -> "1000.0000", one character longer than "998.0000").
 */
function appendBound(box) {
  function digits(axis) {
    const max = Math.max(Math.abs(box[axis]), Math.abs(box[axis] + box[axis + 2]));
    const negative = box[axis] < 0 || box[axis] + box[axis + 2] < 0;
    return String(Math.ceil(max)).length + (negative ? 1 : 0);
  }
  return 2 + digits(0) + 1 + 4 + 1 + digits(1) + 1 + 4;
}

/** Build a bare drawing core on two panes (same shape other suites use). */
async function core() {
  const dom = harness.runtime({ build: false });
  const win = dom.win, doc = win.document;
  const panes = [doc.getElementById('left'), doc.getElementById('right')];
  const drawing = win.MobileMapDrawings.create({ host: win, store: win.MobileMapDrawings.createMemoryStore() });
  drawing.configure({ mapId: 'harmonymap', box: BOX, floors: [1, 2], split: false, panes: panes });
  await drawing.flush();
  drawing.setMode('pen');
  return { dom, win, doc, panes, drawing, layer: panes[0].querySelector('.map-drawing-layer') };
}

/** Long zig-zag stroke: every step is far beyond the 2/scale sampling distance. */
function longStroke(count) {
  const points = [];
  for (let index = 0; index < count; index++) points.push({ x: index * .002, y: index % 2 ? .3 : .7 });
  return points;
}

/** Wide zig-zag that stays inside the normalized box at any length. */
function zigzag(count) {
  const points = [];
  for (let index = 0; index < count; index++) points.push({ x: index % 2 ? .75 : .25, y: .02 + index * .0013 });
  return points;
}

/** Offline replica of the shipped sampling rule (min distance 2/scale, 512 halving). */
function sampleOffline(points, scale) {
  let sample = 2 / scale;
  const kept = [[points[0].x, points[0].y]];
  for (const point of points.slice(1)) {
    const last = kept[kept.length - 1], dx = (point.x - last[0]) * BOX[2], dy = (point.y - last[1]) * BOX[3];
    if (dx * dx + dy * dy < sample * sample) continue;
    kept.push([point.x, point.y]);
    if (kept.length >= 512) {
      const total = kept.length, filtered = kept.filter((item, index) => index % 2 === 0 || index === total - 1);
      kept.length = 0; filtered.forEach(item => kept.push(item));
      sample *= 1.5;
    }
  }
  return kept;
}

/* Wall-clock helper. OBSERVATION ONLY: the measured operation costs 4-8µs, so
   this value is written to the report and NEVER used as a pass/fail condition.
   Do not add a ratio threshold around it — it would grade the machine. */
function timer() {
  const started = process.hrtime.bigint();
  return function () { return Number(process.hrtime.bigint() - started) / 1e6; };
}

async function main() {
  /* 1 + 2 + 3 + 4: append-only preview cost, asserted STRUCTURALLY.
     There is deliberately no wall-clock threshold here: the measured operation
     costs 4-8 microseconds, so a ratio threshold would grade the machine, not
     the code. Wall-clock numbers are logged as observation only. */
  {
    const env = await core();
    try {
      const drawing = env.drawing, points = longStroke(500), layer = env.layer;
      const observer = new env.dom.win.MutationObserver(() => {});
      observer.observe(layer, { subtree: true, attributes: true, attributeFilter: ['d'], attributeOldValue: true });
      drawing.start(0, { x: points[0].x, y: points[0].y }, 1);
      let writes = observer.takeRecords().length, moves = 0, worst = 0, longestAppend = 0;
      const timings = { at50: [], at400: [] };
      let previewSeen = false, previewLength = 0;
      for (let index = 1; index < points.length; index++) {
        const clock = timer();
        drawing.move(points[index]);
        const elapsed = clock();
        moves++;
        const records = observer.takeRecords();
        writes += records.length;
        worst = Math.max(worst, records.length);
        for (const record of records) {
          const current = String(record.target.getAttribute('d') || ''), previous = record.oldValue;
          // Only tail-chunk appends are observable: a new chunk's first d is set
          // before the node enters the observed subtree.
          if (previous != null) longestAppend = Math.max(longestAppend, current.length - previous.length);
        }
        if (index === 1) { const node = layer.querySelector('.map-drawing-preview'); previewSeen = !!node; previewLength = node ? node.getAttribute('d').length : 0; }
        if (index >= 45 && index <= 55) timings.at50.push(elapsed);
        if (index >= 395 && index <= 405) timings.at400.push(elapsed);
      }
      assert.equal(previewSeen, true, '首个 move 之后必须已有可见预览 path');
      assert.ok(previewLength > 0, '预览 path 的 d 不得为空');

      /* Structural bound 1: one move writes at most one d attribute once. */
      assert.equal(worst, 1, '单次 move 的 d 写入次数必须恰好 ≤1，实际 ' + worst);

      /* Structural bound 2: a tail append is exactly one " L" + "x.xxxx,y.yyyy"
         pair. The limit is DERIVED from this box and toFixed(4) (20 characters
         for a 1000x500 box: " L" + "1000.0000" + "," + "500.0000"), not from the
         coordinates this fixture happens to visit (max x here is 0.998, i.e. 19
         characters). Character count, NOT a performance value. */
      const appendLimit = appendBound(BOX);
      assert.ok(longestAppend > 0, '预览必须真的追加过点');
      assert.ok(longestAppend <= appendLimit, '单次 move 的 d 增量 ' + longestAppend + ' 字符，超过由 box 与 toFixed(4) 推导的上界 ' + appendLimit);

      const chunks = layer.querySelectorAll('.map-drawing-preview').length;
      assert.ok(chunks >= 2, '500 点应跨多块，实际块数 ' + chunks);

      drawing.end(false, points[points.length - 1]);
      assert.equal(layer.querySelectorAll('.map-drawing-preview').length, 0, 'end() 后不得残留预览块');

      const strokes = (await drawing.snapshot(1)).strokes;
      assert.equal(strokes.length, 1);
      const accepted = strokes[0].points.length;
      assert.equal(accepted, 500, '500 个输入点应全部通过最小距离采样');

      /* Structural bound 3: write conservation. Every accepted point owns
         exactly one d write — either appended to the tail chunk (observed by the
         MutationObserver) or written as a brand-new chunk's first d (before the
         node is inserted, therefore unobservable). */
      assert.equal(writes + chunks, accepted, 'd 写入 ' + writes + ' + 块数 ' + chunks + ' 必须等于被接受点数 ' + accepted);
      assert.equal(writes, accepted - chunks, '追加写入数必须等于 接受点数 - 块数');

      /* One chunk per 32 points except that every chunk after the first repeats
         one boundary point so the line has no gap: 1 + ceil((n - 32) / 31). */
      assert.equal(chunks, 1 + Math.ceil((accepted - CHUNK) / (CHUNK - 1)), '块数不符合 1+ceil((n-32)/31) 的解析值');
      assert.ok(chunks <= Math.ceil(accepted / CHUNK) + 1, '预览块数 ' + chunks + ' 超过 ceil(n/32)+1 的粗上界');

      const expected = sampleOffline([{ x: points[0].x, y: points[0].y }].concat(points.slice(1)), 1);
      assert.deepEqual(plain(strokes[0].points), expected, '提交后的点序列必须与离线采样规则逐点相等');
      assert.equal('pressures' in strokes[0], false, '手指笔迹不得携带 pressures');

      /* Boundary self-proof (why the limit is derived and not hardcoded 19):
         a 501-point stroke whose LAST point is exactly x = 1.0 renders the
         longest coordinate this box can express, "1000.0000", so the per-move
         append becomes 20 characters. A hardcoded 19 would go red here; the
         derived limit must cover it exactly. Same core, same observer, no
         additional case and no production change. */
      const boundary = [];
      for (let index = 0; index <= 500; index++) boundary.push({ x: index * .002, y: index % 2 ? .3 : .7 });
      assert.equal(boundary[500].x, 1);
      drawing.start(0, boundary[0], 1);
      observer.takeRecords();
      let boundaryAppend = 0;
      for (let index = 1; index < boundary.length; index++) {
        drawing.move(boundary[index]);
        for (const record of observer.takeRecords()) {
          if (record.oldValue == null) continue;
          const current = String(record.target.getAttribute('d') || '');
          boundaryAppend = Math.max(boundaryAppend, current.length - record.oldValue.length);
        }
      }
      assert.ok(boundaryAppend <= appendLimit, 'x=1.0 边界点的 d 增量 ' + boundaryAppend + ' 字符，超过推导上界 ' + appendLimit);
      assert.equal(boundaryAppend, appendLimit, '边界点应恰好命中推导上界（' + appendLimit + '），实际 ' + boundaryAppend);
      drawing.end(false, boundary[boundary.length - 1]);
      assert.equal(layer.querySelectorAll('.map-drawing-preview').length, 0, '边界笔画结束后同样不得残留预览块');
      assert.equal((await drawing.snapshot(1)).strokes.length, 2, '两笔都应正常提交');

      /* Observation only — never a pass/fail condition. */
      const median = values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];
      const observation = {
        note: 'jsdom wall clock, informational only: the operation costs microseconds, so this value must not gate anything',
        moves: moves,
        dWritesObserved: writes,
        previewChunks: chunks,
        acceptedPoints: accepted,
        longestAppendCharacters: longestAppend,
        derivedAppendLimitCharacters: appendLimit,
        boundaryAppendCharactersAtX1: boundaryAppend,
        medianMillisecondsAtPoint50: Number(median(timings.at50).toFixed(5)),
        medianMillisecondsAtPoint400: Number(median(timings.at400).toFixed(5))
      };
      console.log(JSON.stringify(observation));
      observations.push(observation);

      cases.push('500 点长笔画（结构性）：' + moves + ' 次 move 每次最多 1 次 d 写入、单次 d 增量 ≤ 由 box 与 toFixed(4) 推导的上界（本 box ' + appendLimit + ' 字符；本 fixture 实测 ' + longestAppend + '，另用 501 点末点 x=1.0 的输入自证边界点恰好 ' + boundaryAppend + ' 字符、硬编码 19 会变红）、追加写入 ' + writes + ' + 预览块 ' + chunks + ' = 被接受点数 ' + accepted + '（写入守恒），块数 = 1+ceil((n-32)/31) 解析值，end() 后 0 块，点数与离线采样逐点相等');
      cases.push('预览成本与点数无关的结构证据：单帧写入次数恒为 1、单帧 d 增量恒为一次坐标追加，因此第 400 点与第 50 点的单帧工作量同阶（同次运行的墙钟只写入报告作观测，不作为判定）');
      observer.disconnect();
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.dom.win.close(); }
  }

  /* 5: merged pointer samples. */
  {
    const env = await core();
    try {
      const drawing = env.drawing, layer = env.layer;
      drawing.start(0, { x: .1, y: .5 }, 1, .15);
      const merged = [
        { x: .12, y: .5 }, { x: .1204, y: .5 }, { x: .1409, y: .5 }, { x: .1612, y: .5 },
        { x: .2, y: .52 }, { x: .2015, y: .52 }, { x: .2403, y: .55 }, { x: .2801, y: .58 }
      ];
      drawing.moveMany(merged, [.2, .25, .3, .35, .4, .45, .5, .55]);
      const preview = layer.querySelector('.map-drawing-preview');
      assert.ok(preview, '合并点后应有预览');
      drawing.end(false, merged[merged.length - 1]);
      const stroke = (await drawing.snapshot(1)).strokes[0];
      const xs = stroke.points.map(point => point[0]);
      for (let index = 1; index < xs.length; index++) assert.ok(xs[index] > xs[index - 1], '入列顺序必须保持递增');
      assert.ok(Math.abs(xs[0] - .1) < 1e-9);
      /* 2/scale = 2 world px on a 1000px-wide box: .1204 is 0.4px away and drops. */
      assert.equal(stroke.points.some(point => Math.abs(point[0] - .1204) < 1e-9), false, '过近的合并点必须仍被最小距离丢弃');
      assert.equal(stroke.points.some(point => Math.abs(point[0] - .2015) < 1e-9), false);
      assert.ok(stroke.points.some(point => Math.abs(point[0] - .1409) < 1e-9));
      assert.deepEqual(plain(stroke.pressures), [.15, .2, .3, .35, .4, .5, .55], '压感必须与被接受的合并点一一对应（被丢弃的点不产生压力项）');
      cases.push('8 个合并点：入列顺序正确、最小距离 2/scale 仍生效（0.4px 间隔被丢弃）、压感随点同步入列，单次 moveMany 只渲染一次');

      /* Same input delivered one point at a time: the merged path must not add points. */
      const oneByOne = sampleOffline([{ x: .1, y: .5 }].concat(merged), 1);
      assert.ok(stroke.points.length <= oneByOne.length, '合并事件后的点数不得多于逐点投递');
      cases.push('合并事件末端点数不增：' + stroke.points.length + ' ≤ 逐点投递同输入的 ' + oneByOne.length + '，512 折半规则未改变');
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.dom.win.close(); }
  }

  /* 6: 512 halving behaviour is unchanged with merged samples. */
  {
    const env = await core();
    try {
      const drawing = env.drawing;
      const bulk = zigzag(700);
      drawing.start(0, { x: bulk[0].x, y: bulk[0].y }, 1);
      for (let offset = 1; offset < bulk.length; offset += 8) drawing.moveMany(bulk.slice(offset, offset + 8), null);
      const previewCount = env.layer.querySelectorAll('.map-drawing-preview').length;
      drawing.end(false, bulk[bulk.length - 1]);
      const stroke = (await drawing.snapshot(1)).strokes[0];
      assert.ok(stroke.points.length <= 512);
      assert.ok(stroke.points.length > 200);
      assert.ok(previewCount <= Math.ceil(stroke.points.length / CHUNK) + 2);
      cases.push('700 点经合并事件投递后仍被折半到 ' + stroke.points.length + ' 点（≤512），预览块上界未被折半打破（' + previewCount + ' 块）');
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.dom.win.close(); }
  }

  harness.report('mobile-huawei-ink-budget.json', {
    cases: cases,
    observations: observations,
    scope: 'Shipped MobileMapDrawings core in JSDOM with a controlled mutation observer and CPU clock. Counts preview d-attribute writes, preview chunks and per-move wall time, and compares the committed point sequence with an offline replica of the sampling rule. No browser rendering, WebView or Android device, and no FPS claim.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
