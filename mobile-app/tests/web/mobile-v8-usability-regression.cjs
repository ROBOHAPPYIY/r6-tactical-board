const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [];
const near = (a, b, label) => assert.ok(Math.abs(a - b) < Math.max(1e-6, Math.abs(b) * 1e-7), `${label}: ${a} != ${b}`);
async function run() {
  const env = await runtime(), { win, doc, engine, byId, click, until } = env;
  try {
    await until(() => engine.getState().annotations.ready);
    const style = doc.createElement('style'); style.textContent = fs.readFileSync(path.join(__dirname, '../mobile-app/web/mobile.css'), 'utf8'); doc.head.appendChild(style);
    const tool = () => engine.getState().annotations;
    const input = (id, value, type = 'input') => { byId(id).value = String(value); byId(id).dispatchEvent(new win.Event(type, { bubbles: true })); };
    const pick = id => { const card = doc.querySelector('#annotation-items [data-item-id="' + id + '"]'); assert.ok(card, id); card.click(); };
    const tab = value => doc.querySelector('#annotation-tabs [data-category="' + value + '"]').click();
    const attack = () => doc.querySelector('#annotation-sides [data-side="attack"]').click();
    click('marker-button'); tab('operator'); attack();
    assert.equal(byId('annotation-settings').hidden, true); assert.equal(byId('annotation-settings-toggle').getAttribute('aria-expanded'), 'false');
    assert.equal(byId('annotation-search').parentElement, byId('annotation-sides').parentElement);
    assert.ok(byId('annotation-settings').contains(byId('annotation-size'))); assert.ok(byId('annotation-quick-row').contains(byId('annotation-red-point'))); assert.equal(byId('annotation-settings').contains(byId('annotation-red-point')),false);
    assert.ok(byId('annotation-items').children.length > 0); assert.equal(byId('annotation-library-note').hidden, true);
    assert.equal(win.getComputedStyle(byId('annotation-search')).height, '44px');
    assert.equal(win.getComputedStyle(byId('annotation-settings-toggle')).minWidth, '44px');
    assert.equal(win.getComputedStyle(byId('annotation-sides').querySelector('button')).minWidth, '44px');
    cases.push('library keeps folded placement settings and 44px controls while the basic red-point shortcut stays in its separate fixed panel row');

    for (const id of ['marker-tools', 'save-status', 'drawing-retry']) { assert.equal(byId(id).parentElement.id, 'bottombar'); assert.equal(byId('map-stage').contains(byId(id)), false); }
    assert.ok(byId('marker-tools').contains(byId('marker-undo'))); assert.ok(byId('marker-tools').contains(byId('marker-done'))); assert.ok(byId('save-status').contains(byId('save-retry')));
    assert.equal(win.getComputedStyle(byId('marker-tools')).position, 'static'); assert.equal(win.getComputedStyle(byId('marker-hint')).position, 'static');
    assert.match(byId('export-resolution').querySelector('[value="6144"]').textContent, /内存/);
    cases.push('red-dot tools and undo use the existing footer; save and drawing retry entries remain outside the map, and 6K resolution mentions memory use');

    click('annotation-settings-toggle'); assert.equal(byId('annotation-settings').hidden, false); assert.equal(byId('annotation-settings-toggle').getAttribute('aria-expanded'), 'true');
    let sizeCalls = 0; const oldSetter = engine.setAnnotationPlacementSizePixels;
    engine.setAnnotationPlacementSizePixels = function (value) { sizeCalls++; return oldSetter.call(this, value); };
    input('annotation-size-number', 18.25); near(tool().sizePixels, 18.25, 'numeric size');
    click('annotation-size-increase'); near(tool().sizePixels, 19.25, '+1 pixel'); click('annotation-size-decrease'); near(tool().sizePixels, 18.25, '-1 pixel');
    assert.equal(sizeCalls, 3); near(Number(byId('annotation-size').value), 18.25, 'numeric/range sync');
    for (const id of ['annotation-size', 'annotation-property-size']) { assert.equal(byId(id + '-number').type, 'number'); assert.ok(parseFloat(win.getComputedStyle(byId(id + '-number')).minHeight) >= 44); }
    input('annotation-size-number', 0); input('annotation-size-number', ''); assert.equal(sizeCalls, 3); near(tool().sizePixels, 18.25, 'invalid input leaves map size');
    engine.zoom(1.2); near(Number(byId('annotation-size-number').value), tool().sizePixels, 'number tracks zoom'); assert.equal(sizeCalls, 3);
    cases.push('both size controls offer numeric input and +/-1px; invalid or empty keyboard input leaves map data intact, while zoom synchronizes values without calling a size setter');

    engine.setAnnotationPlacementSizePixels(320); const range = byId('annotation-size'), max = range.max;
    range.dispatchEvent(new win.Event('pointerdown', { bubbles: true })); input('annotation-size', 280); input('annotation-size', 220);
    assert.equal(range.max, max); range.dispatchEvent(new win.Event('pointerup', { bubbles: true }));
    engine.zoom(.1); assert.ok(Number(range.max) < Number(max), `range reset ${range.max} from ${max}, pixels ${tool().sizePixels}, scale ${engine.getState().scale}`); assert.ok(Number(range.max) >= tool().sizePixels); assert.ok(Number(range.min) <= tool().sizePixels);
    near(Number(range.value), tool().sizePixels, 'range after zoom resets'); near(Number(byId('annotation-size-number').value), tool().sizePixels, 'number after zoom resets');
    input('annotation-size', 24); engine.fit();
    cases.push('range endpoints stay fixed during an active drag from a large value and reset after a later zoom, keeping small sizes usable and actual values within bounds');

    const ash = win.MobileAnnotationCatalog.items.find(item => item.kind === 'operator' && item.operatorId === 'op-ash');
    pick(ash.id); assert.equal(byId('annotations-panel').hidden, true); env.stroke('left', [[350, 180]]);
    const firstId = tool().selectedRecord.id; click('annotation-properties');
    input('annotation-note', '地图 A 的未保存备注'); input('annotation-source', '未保存来源'); input('annotation-controller', 'defense', 'change'); input('annotation-condition', 'jammed', 'change'); input('annotation-access', 'both', 'change'); input('annotation-owner-color', '#22ccaa');
    click('annotations-close'); assert.notEqual(tool().selectedRecord.note, '地图 A 的未保存备注'); click('annotation-properties');
    assert.equal(byId('annotation-note').value, '地图 A 的未保存备注'); assert.equal(byId('annotation-source').value, '未保存来源'); assert.equal(byId('annotation-controller').value, 'defense'); assert.equal(byId('annotation-condition').value, 'jammed'); assert.equal(byId('annotation-access').value, 'both'); assert.equal(byId('annotation-owner-color').value, '#22ccaa');
    cases.push('closing and reopening properties restores unsaved owner/color/control/status/access/source/note without committing that draft to the annotation');

    click('layers-button'); assert.equal(byId('annotations-panel').hidden, true); click('annotation-properties'); assert.equal(byId('annotation-note').value, '地图 A 的未保存备注');
    click('compare-button'); assert.equal(byId('annotations-panel').hidden, true); click('annotation-properties'); assert.equal(byId('annotation-note').value, '地图 A 的未保存备注'); assert.equal(byId('annotation-owner-color').value, '#22ccaa');
    click('annotations-close'); click('compare-button');
    cases.push('opening map layers and switching between single/split view do not lose an unsaved properties draft or the edited owner color');

    click('annotation-choose'); tab('operator'); attack(); pick(ash.id); env.stroke('left', [[610, 220]]);
    const secondId = tool().selectedRecord.id; assert.notEqual(secondId, firstId); click('annotation-properties'); assert.equal(byId('annotation-note').value, '');
    input('annotation-note', '第二枚图标草稿'); click('annotations-close'); engine.setAnnotationMode(true); env.stroke('left', [[350, 180]]);
    assert.equal(tool().selectedRecord.id, firstId); click('annotation-properties'); assert.equal(byId('annotation-note').value, '地图 A 的未保存备注');
    click('annotations-close'); env.stroke('left', [[610, 220]]); assert.equal(tool().selectedRecord.id, secondId); click('annotation-properties'); assert.equal(byId('annotation-note').value, '第二枚图标草稿');
    cases.push('different placed records retain independent drafts instead of copying the previous record\'s edits into another selected icon');

    byId('annotation-property-form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    assert.equal(byId('annotations-panel').hidden, true); assert.equal(tool().selectedRecord.note, '第二枚图标草稿');
    engine.updateAnnotation({ note: '外部更新的已保存值' }); click('annotation-properties'); assert.equal(byId('annotation-note').value, '外部更新的已保存值');
    input('annotation-note', '删除前草稿'); click('annotations-close'); click('annotation-delete'); click('annotation-undo');
    // Undo restores selection in the real engine; otherwise select the same point.
    if (!tool().selectedRecord) env.stroke('left', [[610, 220]]);
    click('annotation-properties'); assert.equal(byId('annotation-note').value, '外部更新的已保存值');
    cases.push('successful submit clears its draft; deleting and undoing a record do not resurrect stale unsaved edits');

    input('annotation-note', '替换前草稿'); click('annotations-close'); click('annotation-replace'); tab('operator'); attack();
    const another = win.MobileAnnotationCatalog.items.find(item => item.kind === 'operator' && item.side === 'attack' && item.id !== ash.id); pick(another.id);
    click('annotation-properties'); assert.equal(byId('annotation-note').value, '外部更新的已保存值');
    input('annotation-note', '切图前草稿'); click('annotations-close'); await env.choose('house'); await env.choose('bank');
    engine.setAnnotationMode(true); env.stroke('left', [[610, 220]]); click('annotation-properties');
    assert.equal(byId('annotation-note').value, '外部更新的已保存值');
    cases.push('replacing an icon invalidates the old item draft and changing maps clears temporary forms, preventing draft leakage across item types or maps');

    assert.deepEqual(env.errors, []);
    const report = { passed: true, cases: cases.length, tests: cases, limitations: 'Shipped HTML/UI/engine run in JSDOM with mocked viewport geometry and fake IndexedDB. CSS dimensions are inspected; no browser layout, Android keyboard, device or touch comfort validation.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-v8-usability-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { engine.destroy(); env.dom.window.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
