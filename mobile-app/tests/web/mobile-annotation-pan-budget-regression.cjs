/* Pure-pan projection reuse. DOM counts and explicit geometry are structural
 * regression evidence, never Android/GPU timing or an achieved FPS claim. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [], observations = {}, clone = value => JSON.parse(JSON.stringify(value));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' != ' + b);
const output = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? __dirname : path.resolve(__dirname, '../../../work');

async function fixture(count = 3, baseline = false, extra = []) {
  const env = harness.runtime({ build: false });
  if (baseline) {
    const source = harness.source('map-annotations.js'), fast = 'if (!panProjection(previous)) render();';
    assert.equal(source.split(fast).length, 2);
    env.win.eval(source.replace(fast, 'render();'));
  }
  const api = env.win.MobileMapAnnotations, camera = 'equipment-defense-camera';
  const records = Array.from({ length: count }, (_, index) => ({ id: 'a' + index, itemId: camera, x: .15 + index % 18 * .035,
    y: .15 + Math.floor(index / 18) * .06, controllerSide: 'defense', condition: 'normal', access: 'none', sizeRatio: .025 })).concat(extra);
  const store = api.createMemoryStore({
    'harmonymap|floor|1': { version: 2, records },
    'harmonymap|floor|2': { version: 2, records: records.map(record => ({ ...record, id: 'b' + record.id })) }
  });
  const core = api.create({ host: env.win, store });
  let current = { state: { x: 0, y: 0, scale: 1, angle: 0 }, fit: 1, referenceFit: 1, rects: [env.rect(0), env.rect(1)] };
  core.configure({ mapId: 'harmonymap', box: harness.BOX, floors: [1, 2], split: true, panes: [env.left, env.right] });
  core.apply(clone(current)); await core.flush(); await core.snapshot(1); await core.snapshot(2); core.apply(clone(current));
  function paint(patch = {}, metrics = {}) { current = { ...current, ...metrics, state: { ...current.state, ...patch } }; core.apply(clone(current)); }
  const layer = index => (index ? env.right : env.left).querySelector('.map-annotation-layer');
  const content = index => layer(index).querySelector('.map-annotation-content');
  function point(record, index = 0) { const state = current.state, rect = current.rects[index], angle = state.angle * Math.PI / 180, scale = current.fit * state.scale, dx = (record.x - .5) * harness.BOX[2], dy = (record.y - .5) * harness.BOX[3]; return { x: rect.width / 2 + state.x + (dx * Math.cos(angle) - dy * Math.sin(angle)) * scale, y: rect.height / 2 + state.y + (dx * Math.sin(angle) + dy * Math.cos(angle)) * scale }; }
  function offset(index = 0) { const value = content(index).getAttribute('transform'); if (!value) return [0, 0]; const match = /^translate\(([-\deE+.]+) ([-\deE+.]+)\)$/.exec(value); assert.ok(match, value); return [+match[1], +match[2]]; }
  function visual(id = 'a0', index = 0) { const group = layer(index).querySelector('[data-annotation-id="' + id + '"]'), rect = group.querySelector('rect'), delta = offset(index); return { x: +rect.getAttribute('x') + +rect.getAttribute('width') / 2 + delta[0], y: +rect.getAttribute('y') + +rect.getAttribute('height') / 2 + delta[1], extent: +rect.getAttribute('width'), image: group.querySelector('image')?.getAttribute('href'), selected: group.getAttribute('data-editing') }; }
  function aligned(record = records[0], id = 'a0', index = 0) { const actual = visual(id, index), expected = point(record, index); near(actual.x, expected.x); near(actual.y, expected.y); near(actual.extent, record.sizeRatio * Math.max(...harness.BOX.slice(2)) * current.fit * current.state.scale); }
  return { ...env, api, core, store, records, paint, layer, content, point, offset, visual, aligned, current: () => clone(current), async close() { await core.flush(); core.destroy(); env.win.close(); } };
}

async function dense(baseline) {
  const r = await fixture(180, baseline), source = clone(await r.core.snapshot(1));
  const items = r.win.MobileAnnotationCatalog.items, descriptors = items.map(item => Object.getOwnPropertyDescriptor(item, 'id'));
  let reads = 0, writes = 0;
  const original = r.win.Element.prototype.setAttribute, first = r.layer(0).querySelector('.map-annotation');
  try {
    items.forEach((item, index) => { const id = item.id; Object.defineProperty(item, 'id', { configurable: true, enumerable: true, get() { reads++; return id; } }); });
    r.win.Element.prototype.setAttribute = function () { writes++; return original.apply(this, arguments); };
    for (let index = 1; index <= 60; index++) r.paint({ x: index, y: index / 2 });
    const result = { panes: 2, recordsPerFloor: 180, frames: 60, itemIdReads: reads, svgAttributeWrites: writes };
    assert.strictEqual(r.layer(0).querySelector('.map-annotation'), first);
    for (const index of [0, 1]) r.aligned(r.records[0], index ? 'ba0' : 'a0', index);
    assert.deepEqual(clone(await r.core.snapshot(1)), source);
    result.visual = r.visual(); return result;
  } finally { r.win.Element.prototype.setAttribute = original; items.forEach((item, index) => Object.defineProperty(item, 'id', descriptors[index])); await r.close(); }
}

(async () => {
  const before = await dense(true), after = await dense(false);
  assert.deepEqual(after.visual, before.visual); delete before.visual; delete after.visual;
  assert.equal(before.svgAttributeWrites, 194400); assert.equal(before.itemIdReads, 21600);
  assert.equal(after.svgAttributeWrites, 120); assert.equal(after.itemIdReads, 0);
  observations.densePan = { before, after };
  cases.push('two 180-icon floors / 60 pan frames: full-render baseline 194400 SVG attributes and 21600 catalogue checks versus 120 content translations / zero catalogue checks, with identical visual geometry and saved data');

  const r = await fixture();
  try {
    const formal = clone(await r.core.snapshot(1));
    r.paint({ x: 70, y: -35 }); r.aligned(); assert.ok(r.content(0).hasAttribute('transform'));
    r.paint({ scale: 1.6 }); r.aligned(); assert.equal(r.content(0).hasAttribute('transform'), false);
    r.paint({ x: 110, y: 45 }); r.aligned(); assert.deepEqual(r.offset(), [40, 80]);
    r.paint({ angle: 87 }); r.aligned(); assert.equal(r.content(0).hasAttribute('transform'), false);
    r.paint({ x: 115, y: 55 }); r.aligned(); assert.deepEqual(r.offset(), [5, 10]);
    r.paint({ x: 0, y: 0, scale: 1, angle: 0 }); r.aligned(); assert.equal(r.content(0).hasAttribute('transform'), false);
    assert.deepEqual(clone(await r.core.snapshot(1)), formal);
    cases.push('pan→zoom→pan→rotation→pan→reset reprojects on scale/angle changes, rebases absolute pan offsets and keeps icons upright with map-scaled size');

    for (let index = 1; index <= 1000; index++) { r.paint({ x: Math.sin(index) * 137.3, y: Math.cos(index) * 41.7 }); r.aligned(); }
    r.paint({ x: 0, y: 0 }); r.aligned(); assert.deepEqual(r.offset(), [0, 0]);
    cases.push('1000 fractional back-and-forth pans and exact return to origin use offsets from the full-render baseline without cumulative coordinate drift');

    r.paint({ x: 30, y: 15 });
    const rects = [{ left: 10, top: 20, width: 480, height: 300 }, { left: 10, top: 320, width: 480, height: 300 }];
    r.paint({}, { rects, fit: .7, referenceFit: .7 }); r.aligned();
    assert.equal(r.content(0).hasAttribute('transform'), false); assert.equal(r.layer(0).getAttribute('viewBox'), '0 0 480 300');
    r.paint({ x: 35, y: 20 }); r.aligned(); assert.deepEqual(r.offset(), [5, 5]);
    assert.equal(r.layer(0).style.transform, '', 'only the inner group moves; pane viewport clipping remains fixed');
    cases.push('pane resize/reposition/fit changes force full projection before a fresh pan baseline; SVG viewport/viewBox never translate with content');

    const item = r.win.MobileAnnotationCatalog.items.find(value => value.id === r.records[0].itemId), replacement = r.win.MobileAnnotationCatalog.items[0].icon;
    item.icon = replacement;
    r.paint(); assert.equal(r.visual().image, replacement); assert.equal(r.content(0).hasAttribute('transform'), false);
    r.paint({ x: 40, y: 20 }); r.aligned();
    r.win.MobileAnnotationCatalog = { ...r.win.MobileAnnotationCatalog, items: r.win.MobileAnnotationCatalog.items.map(value => ({ ...value })) };
    r.paint({ x: 45, y: 25 }); assert.equal(r.content(0).hasAttribute('transform'), false); r.aligned();
    cases.push('same-frame metadata refresh catches in-place icon changes; new catalogue/object/array identity invalidates an otherwise pure pan and keeps current imagery');

    r.core.setMode(true); assert.equal(r.core.selectAt(0, r.records[0]), true); r.paint({ x: 50, y: 30 }); r.aligned();
    assert.equal(r.visual().selected, 'true'); assert.equal(r.core.hitAt(0, r.records[0]), true);
    assert.equal(r.core.start(0, r.records[0]), true); r.core.move({ x: .2, y: .22 });
    r.paint({ x: 60, y: 40 }); assert.equal(r.content(0).hasAttribute('transform'), false);
    r.aligned({ ...r.records[0], x: .2, y: .22 });
    assert.deepEqual(clone(await r.core.snapshot(1)), formal, 'moving preview does not commit until end');
    r.core.end(false, { x: .2, y: .22 });
    const moved = clone(await r.core.snapshot(1)); near(moved.records[0].x, .2); near(moved.records[0].y, .22);
    r.paint({ x: 65, y: 45 }); r.aligned(moved.records[0]);
    r.core.undo(); assert.deepEqual(clone(await r.core.snapshot(1)), formal); r.core.redo(); assert.deepEqual(clone(await r.core.snapshot(1)), moved);
    cases.push('selection/highlight/hit testing stays aligned after pans; active micro-adjustment bypasses the fast path, commits only on release and retains undo/redo');

    assert.equal(r.core.previewUpdate({ condition: 'destroyed', sizeRatio: .04 }, '#ff0000'), true);
    r.paint({ x: 75, y: 55 }); assert.equal(r.content(0).hasAttribute('transform'), false);
    assert.equal(r.layer(0).querySelector('[data-annotation-id="a0"]').getAttribute('opacity'), '.48');
    assert.deepEqual(clone(await r.core.snapshot(1)), moved);
    r.core.cancelPreview(); r.paint({ x: 80, y: 60 }); r.aligned(moved.records[0]);
    assert.equal(r.layer(0).querySelector('[data-annotation-id="a0"]').getAttribute('opacity'), '1');
    cases.push('active property/colour/size preview forces full projection and remains uncommitted; cancel restores formal appearance and a safe pan baseline');

    assert.equal(r.core.choose('structure-reinforce'), true); r.core.tap(0, { x: .3, y: .6 });
    r.paint({ x: 85, y: 65 }); assert.ok(r.layer(0).querySelector('.map-annotation-preview')); assert.equal(r.content(0).hasAttribute('transform'), false);
    r.core.tap(0, { x: .6, y: .7 }); const structured = clone(await r.core.snapshot(1)), wall = structured.records.at(-1);
    assert.equal(wall.itemId, 'structure-reinforce'); assert.ok(wall.x2 > wall.x);
    r.paint({ x: 90, y: 70 }); assert.equal(r.layer(0).querySelector('.map-annotation-preview'), null);
    const body = r.layer(0).querySelector('[data-annotation-id="' + wall.id + '"] > g'), transform = /^translate\(([-\d.eE+]+) ([-\d.eE+]+)\) rotate\(/.exec(body.getAttribute('transform'));
    assert.ok(transform); const delta = r.offset(), expected = r.point(wall); near(+transform[1] + delta[0], expected.x); near(+transform[2] + delta[1], expected.y);
    cases.push('unfinished structure anchors disable pan reuse; completed wall geometry/handles translate with content without persisting drafts');
  } finally { await r.close(); }

  const outside = { id: 'edge', itemId: 'future-uninstalled-icon', x: .98, y: .4, controllerSide: 'attack', condition: 'normal', access: 'none', sizeRatio: .025 };
  const edge = await fixture(0, false, [outside]);
  try {
    edge.paint({ x: 200 }); const off = edge.visual('edge'); assert.ok(off.x > edge.current().rects[0].width);
    edge.paint({ x: -100 }); edge.aligned(outside, 'edge'); const shown = edge.visual('edge'); assert.ok(shown.x < edge.current().rects[0].width && shown.x > 0);
    assert.equal(edge.layer(0).style.transform, ''); assert.ok(edge.layer(0).querySelector('[data-annotation-id="edge"] text').textContent.includes('?'));
    const known = edge.win.MobileAnnotationCatalog.items[0]; edge.win.MobileAnnotationCatalog.items.push({ ...known, id: outside.itemId });
    edge.paint({ x: -99 }); assert.equal(edge.visual('edge').image, known.icon); assert.equal(edge.content(0).hasAttribute('transform'), false);
    assert.equal((await edge.core.snapshot(1)).records[0].itemId, outside.itemId);
    cases.push('offscreen symbols can enter the unchanged SVG viewport; unknown-ID fallback survives pans and resolves immediately after catalogue installation');
  } finally { await edge.close(); }

  const env = harness.runtime();
  try {
    await env.load(); env.engine.fit(); env.flush(5); env.engine.chooseAnnotation('equipment-defense-camera');
    const point = env.engine.projectMapPoint({ x: .5, y: .5 }, 0); env.fire(env.left, 'pointerdown', 910, [point.x, point.y]); env.fire(env.stage, 'pointerup', 910, [point.x, point.y]); env.flush(3);
    env.engine.setAnnotationMode(false); env.win.eval(harness.source('map-export.js'));
    const beforeExport = await env.win.MobileMapExport.composeFloor(env.engine, 1, { longEdge: 4096 });
    const start = env.engine.projectMapPoint({ x: .4, y: .5 }, 0); env.fire(env.left, 'pointerdown', 911, [start.x, start.y]); env.fire(env.stage, 'pointermove', 911, [start.x + 90, start.y - 30]); env.flush(2); env.fire(env.stage, 'pointerup', 911, [start.x + 90, start.y - 30]);
    assert.ok(env.left.querySelector('.map-annotation-content').hasAttribute('transform'));
    const afterExport = await env.win.MobileMapExport.composeFloor(env.engine, 1, { longEdge: 4096 });
    assert.equal(afterExport.svg, beforeExport.svg, 'full-floor export is independent of interactive content translation');
    cases.push('real engine gestures use the fast path while complete-floor export stays byte-identical before and after camera translation');
  } finally { await env.close(); }

  const result = { pass: true, cases, observations, scope: 'Production annotation core plus real engine/gesture/export integration in JSDOM/fake-indexeddb. Isolated baseline disables only the pure-pan branch. Explicit geometry and DOM counters do not establish real WebView raster cost, Android GPU FPS, battery or physical touch comfort.' };
  fs.mkdirSync(output, { recursive: true }); fs.writeFileSync(path.join(output, 'mobile-annotation-pan-budget-regression.json'), JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
