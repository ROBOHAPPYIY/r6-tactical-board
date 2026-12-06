/* Catalogue lookup budget and counterexamples. Measures deterministic work,
 * never device FPS. The legacy lookup is replayed only inside an isolated VM. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const harness = require('./mobile-huawei-harness.cjs');
const annotations = require(path.join(harness.web, 'map-annotations.js'));
const clone = value => JSON.parse(JSON.stringify(value));
const cases = [], observations = {};
const output = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? __dirname : path.resolve(__dirname, '../../../work');

function catalog() { const holder = {}; vm.runInNewContext(harness.source('annotation-catalog.js'), { window: holder }); return holder.MobileAnnotationCatalog; }
async function fresh(count, legacy) {
  const source = catalog(), item = source.items.filter(value => !value.structure).at(-1);
  const records = Array.from({ length: count }, (_, index) => ({ id: 'a' + index, itemId: item.id,
    x: .15 + index % 18 * .035, y: .15 + Math.floor(index / 18) * .06,
    controllerSide: item.side, condition: 'normal', access: 'none', sizeRatio: .025 }));
  const store = annotations.createMemoryStore({
    'harmonymap|floor|1': { version: 2, records },
    'harmonymap|floor|2': { version: 2, records: records.map(record => ({ ...record, id: 'b' + record.id })) }
  });
  const env = harness.runtime({ engine: { annotationStore: store, onChange() {} } });
  if (legacy) {
    env.engine.destroy();
    const current = harness.source('map-annotations.js'), start = current.indexOf('  function findItem(host, id)'), end = current.indexOf('  function record(', start);
    assert.ok(start > 0 && end > start);
    const lookup = '  function findItem(host, id) { return (catalog(host).items || []).find(function (item) { return item.id === id; }); }\n';
    env.win.eval(current.slice(0, start) + lookup + current.slice(end));
    env.engine = new env.win.MobileMapEngine({ left: env.left, right: env.right, annotationStore: store, onChange() {} });
  }
  await env.load(); env.engine.setSplit(true); env.engine.setFloors(1, 2);
  await env.engine.flushAnnotations(); env.flush(5);
  return { ...env, itemId: item.id, store };
}

async function budget(legacy) {
  const env = await fresh(180, legacy), engine = env.engine, items = env.win.MobileAnnotationCatalog.items;
  let reads = 0, writes = 0;
  const descriptors = items.map(item => Object.getOwnPropertyDescriptor(item, 'id'));
  const original = env.win.Element.prototype.setAttribute;
  const before = clone(await engine.getAnnotationFloorSnapshot(1));
  const firstNode = env.left.querySelector('.map-annotation');
  try {
    items.forEach((item, index) => { const value = item.id; Object.defineProperty(item, 'id', { configurable: true, enumerable: true, get() { reads++; return value; } }); });
    env.win.Element.prototype.setAttribute = function () { writes++; return original.apply(this, arguments); };
    const start = engine.projectMapPoint({ x: .5, y: .5 }, 0), second = [start.x + 200, start.y];
    env.fire(env.left, 'pointerdown', 801, [start.x, start.y]); env.fire(env.left, 'pointerdown', 803, second); reads = writes = 0;
    // Zoom still projects every record. Keep this lookup budget independent of
    // the pure-pan path, which can now avoid catalogue access altogether.
    for (let frame = 1; frame <= 60; frame++) { env.fire(env.stage, 'pointermove', 803, [second[0] + frame, second[1] + frame / 2]); env.flush(1); }
    const result = { panes: 2, recordsPerFloor: 180, frames: 60, catalogItems: items.length, itemId: env.itemId, itemIdReads: reads, svgAttributeWrites: writes };
    assert.strictEqual(env.left.querySelector('.map-annotation'), firstNode, 'lookup changes must retain symbol DOM nodes');
    env.fire(env.stage, 'pointerup', 803, [second[0] + 60, second[1] + 30]); env.fire(env.stage, 'pointerup', 801, [start.x, start.y]);
    assert.deepEqual(clone(await engine.getAnnotationFloorSnapshot(1)), before, 'camera movement never changes stored coordinates');
    result.rendered = [env.left, env.right].map(pane => pane.querySelector('.map-annotation-layer').outerHTML);
    return result;
  } finally {
    env.win.Element.prototype.setAttribute = original;
    items.forEach((item, index) => Object.defineProperty(item, 'id', descriptors[index]));
    await env.close();
  }
}

function href(env, id) {
  const image = env.left.querySelector('[data-annotation-id="' + id + '"] image');
  assert.ok(image, 'known catalogue symbol keeps its image'); return image.getAttribute('href');
}
function place(env, x, y, id) {
  const point = env.engine.projectMapPoint({ x, y }, 0);
  env.fire(env.left, 'pointerdown', id, [point.x, point.y]); env.fire(env.stage, 'pointerup', id, [point.x, point.y]); env.flush(3);
}

(async () => {
  const before = await budget(true), after = await budget(false);
  assert.deepEqual(after.rendered, before.rendered, 'catalogue indexing must not change projected SVG output');
  assert.equal(after.svgAttributeWrites, before.svgAttributeWrites, 'this optimization changes lookup work only');
  assert.equal(after.itemIdReads, 2 * 180 * 60, 'one current-item ID check per visible record/frame after warmup');
  assert.ok(before.itemIdReads > after.itemIdReads * 100, 'legacy linear scan is a real dense-catalogue counterexample');
  delete before.rendered; delete after.rendered; observations.lookupBudget = { before, after };
  cases.push('180 icons per floor / 2 panes / 60 pinch/rotation frames: legacy linear lookup versus indexed current-item validation; projected SVG, node identity and saved coordinates remain identical');

  const env = await fresh(2, false), engine = env.engine, win = env.win;
  try {
    const initial = clone(await engine.getAnnotationFloorSnapshot(1));
    const items = win.MobileAnnotationCatalog.items, originalIndex = items.findIndex(item => item.id === env.itemId);
    const original = items[originalIndex];
    const replacement = { ...original, icon: items[0].icon, side: original.side === 'defense' ? 'attack' : 'defense' };
    items[originalIndex] = replacement; engine.refreshAnnotationCatalog();
    assert.equal(href(env, 'a0'), replacement.icon);
    assert.ok(env.left.querySelector('[data-annotation-id="a0"] text'), 'changed side metadata reaches the takeover badge');
    assert.deepEqual(clone(await engine.getAnnotationFloorSnapshot(1)), initial);
    cases.push('same array / same length / same stable ID with a new item object exposes the new icon and side immediately without changing saved records');

    items.reverse(); engine.refreshAnnotationCatalog();
    assert.equal(href(env, 'a0'), replacement.icon);
    assert.deepEqual(clone(await engine.getAnnotationFloorSnapshot(1)), initial);
    cases.push('same-length in-place catalogue reordering invalidates stale positions and still resolves the correct current item');

    assert.equal(engine.chooseAnnotation('future-not-yet-present'), false);
    const future = { ...original, id: 'future-not-yet-present', icon: items[1].icon };
    const replaceIndex = items.findIndex(item => item.id !== env.itemId); items[replaceIndex] = future;
    assert.equal(engine.chooseAnnotation(future.id), true, 'a prior miss must not become a permanent negative cache');
    assert.equal(engine.getState().annotations.itemId, future.id);
    cases.push('a previously missing ID inserted by a same-length slot replacement is found; misses do not pin a stale negative result');

    const appended = { ...original, id: 'future-appended', icon: items[2].icon };
    items.push(appended); assert.equal(engine.chooseAnnotation(appended.id), true);
    const nextItems = items.map(item => item.id === env.itemId ? { ...item, icon: items[3].icon } : { ...item });
    win.MobileAnnotationCatalog = { ...win.MobileAnnotationCatalog, items: nextItems }; engine.refreshAnnotationCatalog();
    assert.equal(href(env, 'a0'), nextItems.find(item => item.id === env.itemId).icon);
    assert.equal(engine.chooseAnnotation(appended.id), true);
    cases.push('catalogue length changes and complete array/object replacement rebuild the index and keep existing symbols current');

    const renameIndex = nextItems.findIndex(item => item.id === appended.id);
    assert.equal(engine.chooseAnnotation(appended.id), true);
    nextItems[renameIndex].id = 'future-renamed';
    assert.equal(engine.chooseAnnotation(appended.id), false, 'removed ID must not return a previously cached item object');
    assert.equal(engine.chooseAnnotation('future-renamed'), true);
    assert.equal(engine.chooseAnnotation(7), false);
    cases.push('in-place item ID mutation rejects the former ID and discovers the new ID; non-string IDs cannot alias string index keys');

    engine.setSplit(false); engine.setFloors(1, 2); engine.fit(); env.flush(4);
    assert.equal(engine.chooseAnnotation('future-renamed'), true); place(env, .8, .8, 802);
    const placed = clone(await engine.getAnnotationFloorSnapshot(1)), added = placed.records.at(-1);
    assert.equal(added.itemId, 'future-renamed'); assert.equal(placed.records.length, 3);
    assert.equal(href(env, added.id), nextItems[renameIndex].icon);
    assert.equal(engine.previewAnnotation({ condition: 'destroyed', note: 'preview only' }), true);
    assert.deepEqual(clone(await engine.getAnnotationFloorSnapshot(1)), placed);
    assert.equal(env.left.querySelector('[data-annotation-id="' + added.id + '"]').getAttribute('opacity'), '.48');
    engine.cancelAnnotationPreview(); assert.deepEqual(clone(await engine.getAnnotationFloorSnapshot(1)), placed);
    assert.equal(env.left.querySelector('[data-annotation-id="' + added.id + '"]').getAttribute('opacity'), '1');
    engine.previewAnnotation({ condition: 'destroyed' }); engine.commitAnnotationPreview();
    const committed = clone(await engine.getAnnotationFloorSnapshot(1)); assert.equal(committed.records.at(-1).condition, 'destroyed');
    engine.undoAnnotation(); assert.deepEqual(clone(await engine.getAnnotationFloorSnapshot(1)), placed);
    engine.redoAnnotation(); assert.deepEqual(clone(await engine.getAnnotationFloorSnapshot(1)), committed);
    cases.push('new catalogue items can be placed through real pointer events; live property preview/cancel/commit and undo/redo preserve their stable IDs and geometry');

    const finalIcon = nextItems[0].icon;
    nextItems[renameIndex] = { ...nextItems[renameIndex], icon: finalIcon };
    engine.refreshAnnotationCatalog(); win.eval(harness.source('map-export.js'));
    const frame = await win.MobileMapExport.composeFloor(engine, 1, { longEdge: 4096 });
    const doc = new win.DOMParser().parseFromString(frame.svg, 'image/svg+xml');
    assert.equal(doc.querySelector('[data-export-layer="annotations"] [data-annotation-id="' + added.id + '"] image').getAttribute('href'), finalIcon);
    assert.deepEqual(clone(await engine.getAnnotationFloorSnapshot(1)), committed);
    cases.push('complete-floor export uses the latest same-array replacement icon without rewriting annotations or changing their property history');
  } finally { await env.close(); }

  const result = { pass: true, cases, observations,
    scope: 'Production annotations/engine/gestures and full-floor SVG export in JSDOM with two 180-record floors and the actual bundled 183-item catalogue. Legacy function replay is limited to the old linear lookup. Counters measure deterministic item-ID reads and SVG writes; no real browser, Android/GPU FPS, device timing or gallery validation.' };
  fs.mkdirSync(output, { recursive: true }); fs.writeFileSync(path.join(output, 'mobile-huawei-annotation-budget-regression.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
