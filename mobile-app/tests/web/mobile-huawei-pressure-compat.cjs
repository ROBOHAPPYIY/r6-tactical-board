/* B2 + B6: pressure-variable ink width with byte-identical legacy strokes.
 *
 * The single most important assertion is the first one: a stroke without
 * pressure must render exactly as 1.17.0 did (one <path>, same d, same
 * attributes), because every historical ink fixture goes down that branch. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [];
const BOX = [100, 200, 1000, 500];
const plain = value => JSON.parse(JSON.stringify(value));

/** Copy of the 1.17.0 validator, used to prove new records stay readable there. */
function checkedStrokesV117(value) {
  const MAX_STROKES = 240, MAX_POINTS = 512, MAX_TOTAL = 24000;
  const finite = v => typeof v === 'number' && Number.isFinite(v);
  const colour = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
  if (!value || value.version !== 2 || !Array.isArray(value.strokes) || value.strokes.length > MAX_STROKES) throw new Error('已保存的笔迹格式无效');
  const ids = Object.create(null);
  let total = 0;
  return value.strokes.map(function (stroke) {
    if (!stroke || typeof stroke.id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(stroke.id) || ids[stroke.id] || !colour(stroke.color) || !finite(stroke.width) || stroke.width <= 0 || stroke.width > 1 || !Array.isArray(stroke.points) || !stroke.points.length || stroke.points.length > MAX_POINTS) throw new Error('已保存的笔迹数据无效');
    ids[stroke.id] = true; total += stroke.points.length; if (total > MAX_TOTAL) throw new Error('已保存的笔迹数量过多');
    return { id: stroke.id, color: colour(stroke.color), width: stroke.width, points: stroke.points.map(function (point) {
      if (!Array.isArray(point) || point.length !== 2 || !point.every(finite) || point[0] < 0 || point[0] > 1 || point[1] < 0 || point[1] > 1) throw new Error('已保存的笔迹坐标无效');
      return point.slice();
    }) };
  });
}

/** Bare core over two panes with an explicit store (already loaded). */
async function core(seed) {
  const env = harness.runtime({ build: false });
  const win = env.win, doc = win.document, api = win.MobileMapDrawings;
  const panes = [doc.getElementById('left'), doc.getElementById('right')];
  const store = api.createMemoryStore(seed);
  const drawing = api.create({ host: win, store: store });
  drawing.configure({ mapId: 'harmonymap', box: BOX, floors: [1, 2], split: false, panes: panes });
  await drawing.flush();
  return { env: env, win: win, api: api, store: store, drawing: drawing, panes: panes, layer: panes[0].querySelector('.map-drawing-layer') };
}

function rampStroke(count) {
  const points = [], pressures = [];
  for (let index = 0; index < count; index++) { points.push([.05 + index * .0018, .5]); pressures.push(index / (count - 1)); }
  return { id: 'ramp', color: '#ff4d5d', width: .004, points: points, pressures: pressures };
}

/** Two-point stroke at one constant pressure: one segment, width = factor(p). */
function flatStroke(sample) {
  return { id: 'flat', color: '#ff4d5d', width: .004, points: [[.1, .5], [.5, .5]], pressures: [sample, sample] };
}

function legacyDocument() {
  return { version: 2, strokes: [{ id: 'legacy', color: '#123456', width: .004, points: [[.2, .3], [.6, .3]] }] };
}

async function main() {
  /* 7 + 9 + 10a: legacy strokes render exactly as before. */
  {
    const env = await core({ 'harmonymap|floor|1': legacyDocument() });
    try {
      const nodes = env.layer.querySelectorAll('.map-drawing-stroke');
      assert.equal(nodes.length, 1);
      const path = nodes[0];
      assert.equal(path.localName, 'path', '无压感笔迹必须是单个 <path>，不得被 <g> 包裹');
      assert.equal(path.getAttribute('d'), 'M300.0000,350.0000 L700.0000,350.0000');
      assert.equal(path.getAttribute('stroke'), '#123456');
      assert.equal(path.getAttribute('stroke-width'), String(.004 * BOX[2]));
      assert.equal(path.getAttribute('fill'), 'none');
      assert.equal(path.getAttribute('stroke-linecap'), 'round');
      assert.equal(path.getAttribute('stroke-linejoin'), 'round');
      assert.equal(path.getAttribute('data-stroke-id'), 'legacy');
      assert.equal(path.hasAttribute('data-segmented'), false);
      assert.equal(path.children.length, 0);
      cases.push('v2 无压感笔迹：仍是单条 <path class="map-drawing-stroke">，d = M300.0000,350.0000 L700.0000,350.0000（toFixed(4) 基线逐字符相等），stroke／stroke-width／fill／linecap／linejoin 取值不变');
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.win.close(); }
  }

  /* 7b: the legacy version-1 migration key behaves the same. */
  {
    const env = await core({ 'harmonymap|0|1': { version: 1, strokes: [{ id: 'old-one', color: '#00aa00', width: .008, points: [[.1, .4], [.5, .4]] }] } });
    try {
      const nodes = env.layer.querySelectorAll('.map-drawing-stroke');
      assert.equal(nodes.length, 1);
      assert.equal(nodes[0].localName, 'path');
      assert.equal(nodes[0].getAttribute('d'), 'M200.0000,400.0000 L600.0000,400.0000');
      assert.equal(nodes[0].getAttribute('stroke-width'), String(.008 * BOX[2]));
      assert.equal(env.store.snapshot()['harmonymap|floor|1'].strokes[0].id, 'old-one');
      cases.push('旧 v1 迁移键（harmonymap|0|1）导入后同样走单 path 分支，d 与 stroke-width 与基线一致，并迁移为 version 2 正式记录');
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.win.close(); }
  }

  /* 8: segment geometry, no quantised ladder. */
  {
    const env = await core();
    try {
      const stroke = rampStroke(500), segments = env.api.inkSegments(stroke, BOX);
      assert.ok(segments.length >= 2);
      assert.ok(segments.length <= Math.ceil(stroke.points.length / 8), '段数 ' + segments.length + ' 超过 ceil(points/8)=' + Math.ceil(stroke.points.length / 8));
      const widths = segments.map(segment => segment.width), wMax = Math.max(...widths), wMin = Math.min(...widths);
      for (let index = 1; index < widths.length; index++) assert.ok(widths[index] >= widths[index - 1] - 1e-12, '段宽必须单调不减');
      /* The merge threshold is relative to the widest possible point (p=1), and
         one point of ramp can be added between two segment starts. */
      const step = (.6 * stroke.width * BOX[2]) / stroke.points.length, limit = .06 * stroke.width * BOX[2] + step + 1e-9;
      for (let index = 1; index < widths.length; index++) assert.ok(Math.abs(widths[index] - widths[index - 1]) <= limit, '相邻段宽差 ' + Math.abs(widths[index] - widths[index - 1]).toFixed(6) + ' 超过 0.06·wMax + 单点增量');
      const ratio = wMax / wMin;
      assert.ok(ratio >= 1.6 && ratio <= 2.6, '最大/最小线宽比 ' + ratio.toFixed(3) + ' 不在 [1.6, 2.6]');
      const light = env.api.inkSegments(flatStroke(0), BOX)[0].width, heavy = env.api.inkSegments(flatStroke(1), BOX)[0].width;
      assert.ok(Math.abs(light - .004 * BOX[2] * .4) < 1e-12, 'p=0 的系数必须为 0.4');
      assert.ok(Math.abs(heavy - .004 * BOX[2]) < 1e-12, 'p=1 的系数必须为 1.0');
      assert.ok(Math.abs(heavy / light - 2.5) < 1e-12, '端点最大/最小细比必须是 2.5×');
      assert.match(segments[0].d, /^M-?[0-9.]+,-?[0-9.]+(?: L-?[0-9.]+,-?[0-9.]+)+$/, '段 d 必须是 M/L 绝对坐标对（toFixed(4)）');
      cases.push('压感段几何：500 点斜坡合并为 ' + segments.length + ' 段（≤ceil(500/8)=63），段宽单调不减且相邻差 ≤0.06·wMax+单点增量，最大/最小比 ' + ratio.toFixed(3) + ' ∈[1.6,2.6]（连续无台阶）');
    } finally { env.drawing.destroy(); env.win.close(); }
  }

  /* 9b + 10b: DOM convention for segmented strokes. */
  {
    const pressureDocument = { version: 2, strokes: [
      { id: 'plain-a', color: '#112233', width: .004, points: [[.2, .3], [.6, .3]] },
      { id: 'press-a', color: '#ff4d5d', width: .004, points: [[.1, .6], [.3, .6], [.5, .6], [.7, .6], [.9, .6]], pressures: [.1, .3, .6, .8, 1] }
    ] };
    const env = await core({ 'harmonymap|floor|1': pressureDocument });
    try {
      await env.drawing.flush();
      const strokes = env.layer.querySelectorAll('.map-drawing-stroke');
      assert.equal(strokes.length, 2, '.map-drawing-stroke 元素数必须等于笔迹条数，而不是段数');
      const grouped = Array.from(strokes).find(node => node.getAttribute('data-stroke-id') === 'press-a');
      assert.equal(grouped.localName, 'g');
      assert.equal(grouped.getAttribute('data-segmented'), '1');
      assert.equal(grouped.getAttribute('stroke'), '#ff4d5d', '外层 <g> 必须自带 stroke 属性（多处断言读取它）');
      assert.equal(grouped.getAttribute('fill'), 'none');
      assert.equal(grouped.getAttribute('stroke-linecap'), 'round');
      assert.equal(grouped.getAttribute('stroke-linejoin'), 'round');
      const children = Array.from(grouped.children);
      assert.ok(children.length >= 2, '压感笔迹应拆成至少两段');
      for (const child of children) {
        assert.equal(child.localName, 'path');
        assert.equal(child.hasAttribute('class'), false, '子段不得带 class');
        assert.equal(child.hasAttribute('data-stroke-id'), false, '子段不得带 data-stroke-id');
        assert.deepEqual(Array.from(child.attributes).map(attribute => attribute.name).sort(), ['d', 'stroke-width'], '子段只写 d 与 stroke-width，其余靠 SVG 继承');
      }
      const plainNode = Array.from(strokes).find(node => node.getAttribute('data-stroke-id') === 'plain-a');
      assert.equal(plainNode.localName, 'path');
      assert.equal(plainNode.getAttribute('stroke'), '#112233');
      cases.push('压感笔迹 DOM 约定：class 只在外层 <g data-segmented="1" stroke=颜色>，子段 <path> 只有 d 与 stroke-width；`.map-drawing-stroke` 计数=笔迹条数=2 且无压感同伴仍是单 path');
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.win.close(); }
  }

  /* 11: backup round-trip keeps pressure; 13: loose validation. */
  {
    const env = await core();
    try {
      env.drawing.setMode('pen');
      env.drawing.start(0, { x: .1, y: .5 }, 1, .12);
      env.drawing.move({ x: .4, y: .5 }, .55);
      env.drawing.move({ x: .7, y: .5 }, .95);
      env.drawing.end(false, { x: .7, y: .5 });
      const saved = (await env.drawing.snapshot(1)).strokes;
      assert.equal(saved.length, 1);
      assert.deepEqual(plain(saved[0].pressures), [.12, .55, .95]);
      const backup = await env.drawing.exportBackup('harmonymap', [1]);
      assert.deepEqual(plain(backup.floors[0].document.strokes[0].pressures), [.12, .55, .95], 'exportBackup 必须保留 pressures');
      await env.drawing.importBackup('harmonymap', plain(backup));
      const restored = (await env.drawing.snapshot(1)).strokes[0];
      assert.deepEqual(plain(restored.points), plain(saved[0].points), '往返后几何逐点相等');
      assert.deepEqual(plain(restored.pressures), [.12, .55, .95], '往返后压感显式保留');
      assert.equal(env.store.snapshot()['harmonymap|floor|1'].version, 2);
      cases.push('压感写入 → exportBackup → importBackup → snapshot：points 逐点相等、pressures 显式保留、持久化 version 恒为 2');
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.win.close(); }
  }

  /* 12: the 1.17.0 validator can still read a new record. */
  {
    const env = await core();
    try {
      const record = { version: 2, strokes: [{ id: 'new-one', color: '#ff4d5d', width: .004, points: [[.1, .1], [.2, .2]], pressures: [.3, .7] }] };
      const read = checkedStrokesV117(plain(record));
      assert.equal(read.length, 1);
      assert.deepEqual(plain(read[0].points), [[.1, .1], [.2, .2]]);
      assert.equal(JSON.stringify(read[0]).includes('pressures'), false, '1.17.0 会忽略未知字段');
      assert.equal(env.api.hasPressure(record.strokes[0]), true);
      cases.push('把 1.17.0 的 checkedStrokes 复制进测试后读取新记录：不抛错、几何等价、未知 pressures 被忽略（旧客户端只丢粗细，不丢笔迹）');
    } finally { env.drawing.destroy(); env.win.close(); }
  }

  /* 13: invalid pressure never invalidates the stroke. */
  {
    const env = await core();
    try {
      const api = env.api;
      const base = { id: 'p', color: '#ff4d5d', width: .004, points: [[.1, .1], [.2, .2], [.3, .3]] };
      const documents = [
        { label: '不是数组', stroke: Object.assign({}, base, { pressures: 'loose' }) },
        { label: '含 NaN', stroke: Object.assign({}, base, { pressures: [.3, NaN, .7] }) },
        { label: '越界', stroke: Object.assign({}, base, { pressures: [.3, 1.6, .7] }) },
        { label: '负数', stroke: Object.assign({}, base, { pressures: [-.2, .5, .7] }) },
        { label: '超长', stroke: Object.assign({}, base, { pressures: [.1, .2, .3, .4, .5] }) }
      ];
      for (const entry of documents) {
        const read = api.checkedStrokes({ version: 2, strokes: [plain(entry.stroke)] });
        assert.equal(read.length, 1, entry.label + '：笔迹必须保留');
        assert.deepEqual(plain(read[0].points), base.points, entry.label + '：几何不变');
        if (entry.label === '超长') assert.deepEqual(plain(read[0].pressures), [.1, .2, .3], '超长压感截断到点数');
        else assert.equal('pressures' in read[0], false, entry.label + '：整条压感被丢弃且不抛错');
      }
      assert.throws(() => api.checkedStrokes({ version: 2, strokes: [Object.assign({}, base, { points: [[.1, 1.2], [.2, .2]] })] }), /已保存的笔迹坐标无效/, '坐标非法仍必须抛错');
      assert.throws(() => api.checkedStrokes({ version: 3, strokes: [] }), /已保存的笔迹格式无效/, 'version 3 仍必须被拒绝');
      cases.push('宽松压感校验：非数组／NaN／越界／负数 → 不抛错、笔迹保留、整条压感丢弃；超长 → 截断到 points.length；坐标非法或 version≠2 仍抛原错误');
    } finally { env.drawing.destroy(); env.win.close(); }
  }

  /* 14: volume ceiling and unchanged limits. */
  {
    const env = await core();
    try {
      const api = env.api;
      const build = withPressure => {
        const strokes = [];
        for (let index = 0; index < 240; index++) {
          const points = [], pressures = [];
          for (let step = 0; step < 100; step++) { points.push([.05 + step * .009, .1 + (step % 7) * .05]); if (withPressure) pressures.push(Math.round((.2 + (step % 13) * .06) * 100) / 100); }
          strokes.push(withPressure ? { id: 'v' + index, color: '#ff4d5d', width: .004, points: points, pressures: pressures } : { id: 'v' + index, color: '#ff4d5d', width: .004, points: points });
        }
        return { version: 2, strokes: strokes };
      };
      const withPressure = JSON.stringify(api.checkedStrokes(build(true))), withoutPressure = JSON.stringify(api.checkedStrokes(build(false)));
      const ratio = withPressure.length / withoutPressure.length;
      assert.ok(ratio <= 1.35, '满负载（240 笔 × 100 点）序列化体积 ' + ratio.toFixed(3) + '× 超过 1.35×');
      /* Quantity limits and the refusal text are untouched. */
      const full = { version: 2, strokes: Array.from({ length: 240 }, (_, index) => ({ id: 'f' + index, color: '#ff4d5d', width: .004, points: [[.1, .1]] })) };
      const busy = await core({ 'harmonymap|floor|1': full });
      try {
        await busy.drawing.flush();
        busy.drawing.setMode('pen');
        busy.drawing.start(0, { x: .5, y: .5 }, 1);
        assert.match(busy.drawing.summary().error, /当前楼层笔迹较多，请先撤销或清除部分笔迹/);
      } finally { await busy.drawing.flush().catch(() => {}); busy.drawing.destroy(); busy.win.close(); }
      cases.push('体积守门：满负载（240 笔 × 100 点，全带压感）序列化长度 ' + withPressure.length + ' vs 无压感基线 ' + withoutPressure.length + ' = ' + ratio.toFixed(3) + '×（≤1.35×）；240 笔上限与“当前楼层笔迹较多”拒绝文案不变');
    } finally { env.drawing.destroy(); env.win.close(); }
  }

  /* 15: full-floor export keeps the legacy branch byte-identical. */
  {
    const legacyStore = (await core()).api.createMemoryStore({ 'harmonymap|floor|1': legacyDocument() });
    const env = harness.runtime({ engine: { drawingStore: legacyStore, onChange: function () {} } });
    try {
      await env.load();
      env.win.eval(harness.source('map-export.js'));
      const exportApi = env.win.MobileMapExport;
      const frame = await exportApi.composeFloor(env.engine, 1, { longEdge: 4096 });
      assert.equal(frame.strokes, 1);
      const doc = new env.win.DOMParser().parseFromString(frame.svg, 'image/svg+xml');
      const strokes = doc.querySelectorAll('[data-export-layer="drawings"] > path');
      assert.equal(strokes.length, 1);
      assert.equal(doc.querySelector('[data-export-layer="drawings"] [data-segmented]'), null, '无压感导出不得产生分段组');
      assert.equal(strokes[0].getAttribute('d'), 'M300,350 L700,350', '无压感导出的 d 必须保持原来的字符串拼接（不经 toFixed）');
      assert.equal(+strokes[0].getAttribute('stroke-width'), .004 * BOX[2]);
      assert.equal(strokes[0].getAttribute('fill'), 'none');
      assert.equal(strokes[0].getAttribute('stroke-linecap'), 'round');
      assert.equal(strokes[0].getAttribute('stroke-linejoin'), 'round');
      cases.push('无压感导出：d = "M300,350 L700,350"（原始拼接、不 toFixed）、stroke-width/fill/linecap/linejoin 逐值相等，且不产生 data-segmented 组');
    } finally { await env.close(); }
  }

  /* 15b: pressure export keeps the width variation. */
  {
    const pressureStore = (await core()).api.createMemoryStore({ 'harmonymap|floor|1': { version: 2, strokes: [rampStroke(120)] } });
    const env = harness.runtime({ engine: { drawingStore: pressureStore, onChange: function () {} } });
    try {
      await env.load();
      env.win.eval(harness.source('map-export.js'));
      const frame = await env.win.MobileMapExport.composeFloor(env.engine, 1, { longEdge: 4096 });
      assert.equal(frame.strokes, 1, '导出统计仍按笔迹条数，不按段数');
      const doc = new env.win.DOMParser().parseFromString(frame.svg, 'image/svg+xml');
      const group = doc.querySelector('[data-export-layer="drawings"] [data-segmented="1"]');
      assert.ok(group, '压感笔迹必须导出为分段组');
      const widths = Array.from(group.querySelectorAll('path')).map(node => +node.getAttribute('stroke-width'));
      assert.ok(widths.length >= 2);
      assert.ok(new Set(widths.map(value => value.toFixed(4))).size >= 2, '导出 SVG 必须包含至少两个不同 stroke-width');
    } finally { await env.close(); }
  }

  /* 16: vendor pens may report pressure outside 0-1 (HUAWEI M-Pencil 3).
     The first stroke runs with the default reference (1) and therefore
     saturates; committing it teaches the device peak, so the second stroke
     spreads the same raw samples across the full 0-1 range. Both records must
     remain spec-compliant (0-1, two decimals) for the 1.17.0 validator. */
  {
    const env = await core();
    try {
      env.drawing.setMode('pen');
      env.drawing.start(0, { x: .1, y: .5 }, 1, .03);
      env.drawing.move({ x: .3, y: .5 }, 1.2);
      env.drawing.move({ x: .5, y: .5 }, 5.5);
      env.drawing.move({ x: .7, y: .5 }, 10.06);
      env.drawing.end(false, { x: .7, y: .5 });
      const first = (await env.drawing.snapshot(1)).strokes[0];
      assert.ok(first.pressures.every(value => value >= 0 && value <= 1), '落盘压感必须全部落在 0-1');
      assert.deepEqual(plain(first.pressures), [.03, 1, 1, 1], '参考值未学习前，超范围采样按 1 截断');
      assert.ok(!('rawPressures' in first) && !('pressureRef' in first), '临时压感字段不得进入记录');

      env.drawing.start(0, { x: .1, y: .7 }, 1, .03);
      env.drawing.move({ x: .3, y: .7 }, 1.2);
      env.drawing.move({ x: .5, y: .7 }, 5.5);
      env.drawing.move({ x: .7, y: .7 }, 10.06);
      env.drawing.end(false, { x: .7, y: .7 });
      const second = (await env.drawing.snapshot(1)).strokes[1];
      assert.deepEqual(plain(second.pressures), [0, .12, .55, 1], '学习参考值后同一批原始采样必须展开到 0-1');
      const widths = env.api.inkSegments(second, BOX).map(segment => segment.width);
      const ratio = Math.max.apply(null, widths) / Math.min.apply(null, widths);
      assert.ok(ratio > 1.6 && ratio <= 2.5 + 1e-9, '展开后线宽比 ' + ratio.toFixed(3) + ' 应明显大于 1，说明压感真的生效而不是被压平');
      cases.push('厂商超范围压感：首笔以参考值 1 截断 [0.03,1,1,1]，提交时学习峰值 10.06；第二笔同一批原始采样归一为 [0,0.12,0.55,1]，线宽比 >1.6（接近 2.5×），记录仍为 0-1 两位小数');
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.win.close(); }
  }

  /* 17: the preview must react to pressure before pen-up. */
  {
    const env = await core();
    try {
      env.drawing.setMode('pen');
      env.drawing.start(0, { x: .1, y: .5 }, 1, .1);
      for (let step = 1; step <= 5; step++) env.drawing.move({ x: .1 + step * .02, y: .5 }, .1);
      const light = Math.max.apply(null, Array.from(env.layer.querySelectorAll('.map-drawing-preview')).map(node => +node.getAttribute('stroke-width')));
      env.drawing.move({ x: .32, y: .5 }, .95);
      const heavy = Math.max.apply(null, Array.from(env.layer.querySelectorAll('.map-drawing-preview')).map(node => +node.getAttribute('stroke-width')));
      assert.ok(heavy > light * 1.5, '按下后预览线宽必须立即变粗，实际 ' + light + ' → ' + heavy);
      const chunks = env.layer.querySelectorAll('.map-drawing-preview').length;
      assert.ok(chunks >= 1 && chunks <= 4, '压感预览块数应有界，实际 ' + chunks);
      cases.push('预览实时压感：恒定 0.1 时预览线宽 ' + light.toFixed(2) + '，抬笔前改按 0.95 立即升到 ' + heavy.toFixed(2) + '（>1.5×），块数 ' + chunks + ' 有界');
    } finally { await env.drawing.flush().catch(() => {}); env.drawing.destroy(); env.win.close(); }
  }

  harness.report('mobile-huawei-pressure-compat.json', {
    cases: cases,
    scope: 'Shipped drawing core, validator, store round-trip and full-floor SVG export in JSDOM with fake IndexedDB and literal 1.17.0 baselines. Proves geometry/DOM/byte compatibility for strokes without pressure, the segmented DOM contract for strokes with pressure, and the storage volume ceiling. No browser rendering, 4096/6144 raster or Android device execution.'
  });
}

main().catch(function (error) { console.error(error); process.exitCode = 1; });
