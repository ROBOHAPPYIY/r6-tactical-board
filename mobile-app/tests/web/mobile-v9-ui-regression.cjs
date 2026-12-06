const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [];
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= Math.max(1e-7, Math.abs(expected) * 1e-7), `${label}: ${actual} != ${expected}`);
async function run() {
  const env = await runtime(), { win, doc, engine, byId, click, until } = env;
  let pointer = 800, defaultCalls = 0, instanceCalls = 0;
  try {
    await until(() => engine.getState().annotations.ready);
    const style = doc.createElement('style'); style.textContent = fs.readFileSync(path.join(__dirname, '../mobile-app/web/mobile.css'), 'utf8'); doc.head.appendChild(style);
    const tool = () => engine.getState().annotations;
    const input = (id, value, type = 'input') => { byId(id).value = String(value); byId(id).dispatchEvent(new win.Event(type, { bubbles: true })); };
    const snapshot = () => engine.getAnnotationFloorSnapshot(engine.getState().leftFloor);
    const select = (side, id) => {
      const group = byId('map-' + side).querySelector('[data-annotation-id="' + id + '"]'); assert.ok(group, `${side} ${id}`);
      const rect = group.querySelector('rect'), frame = byId('map-' + side).getBoundingClientRect();
      return [frame.left + +rect.getAttribute('x') + +rect.getAttribute('width') / 2, frame.top + +rect.getAttribute('y') + +rect.getAttribute('height') / 2];
    };
    const tapRecord = (side, id) => { engine.setAnnotationMode(true); env.stroke(side, [select(side, id)]); assert.equal(tool().selectedRecord.id, id); };
    async function holdRecord(side, id) {
      if (!byId('annotations-panel').hidden) click('annotations-close');
      const at = select(side, id), pid = ++pointer;
      env.fire(byId('map-' + side), 'pointerdown', pid, ...at);
      await until(() => tool().mode === 'edit' && tool().selectedRecord && tool().selectedRecord.id === id);
      await new Promise(resolve => setTimeout(resolve, 580));
      assert.equal(byId('annotations-panel').hidden, true);
      click('annotation-properties');
      assert.equal(byId('annotation-property-form').hidden, false);
      env.fire(byId('map-stage'), 'pointerup', pid, ...at);
      assert.equal(tool().selectedRecord.id, id);
    }
    const oldDefault = engine.setAnnotationPlacementSizePixels, oldInstance = engine.setAnnotationSizePixels;
    engine.setAnnotationPlacementSizePixels = function (value) { defaultCalls++; return oldDefault.call(this, value); };
    engine.setAnnotationSizePixels = function (value) { instanceCalls++; return oldInstance.call(this, value); };
    click('marker-button');
    assert.equal(byId('annotation-settings').hidden, true);
    assert.match(byId('annotation-size').getAttribute('aria-label'), /本次放置大小/);
    assert.match(byId('annotation-property-size').getAttribute('aria-label'), /所选图标大小/);
    assert.match(byId('annotation-size-hint').textContent, /仅影响接下来/);
    assert.match(byId('annotation-property-size-hint').textContent, /仅调整此图标/);
    assert.ok(parseFloat(win.getComputedStyle(byId('annotation-property-size')).minHeight) >= 44);
    cases.push('library labels its folded control as the future placement default and properties labels its separate instance control; all size controls remain in the existing side panel with 44px input height');

    click('annotation-settings-toggle'); input('annotation-size-number', 18);
    doc.querySelector('#annotation-tabs [data-category="operator"]').click(); doc.querySelector('#annotation-sides [data-side="attack"]').click();
    const ash = win.MobileAnnotationCatalog.items.find(item => item.kind === 'operator' && item.operatorId === 'op-ash');
    doc.querySelector('#annotation-items [data-item-id="' + ash.id + '"]').click(); env.stroke('left', [[260, 170]]);
    const idA = tool().selectedRecord.id, ratioA = tool().selectedRecord.sizeRatio;
    click('annotation-choose'); tapRecord('left', idA); input('annotation-size-number', 32);
    near(tool().placementSizePixels, 32, 'new default'); near(tool().selectedRecord.sizeRatio, ratioA, 'existing A untouched by default');
    near(Number(byId('annotation-property-size').value), tool().selectedRecord.sizePixels, 'property still shows A');
    assert.notEqual(Number(byId('annotation-size').value), Number(byId('annotation-property-size').value));
    doc.querySelector('#annotation-tabs [data-category="equipment"]').click(); doc.querySelector('#annotation-items [data-item-id="equipment-attack-drone"]').click(); env.stroke('left', [[540, 210]]);
    const idB = tool().selectedRecord.id, ratioB = tool().selectedRecord.sizeRatio;
    assert.notEqual(idA, idB); assert.notEqual(ratioA, ratioB);
    let records = (await snapshot()).records;
    near(records.find(record => record.id === idA).sizeRatio, ratioA, 'A retains own size'); near(records.find(record => record.id === idB).sizeRatio, ratioB, 'B copies future default');
    assert.equal(defaultCalls, 2); assert.equal(instanceCalls, 0);
    cases.push('changing the library default with A selected leaves A unchanged; the next separately placed B copies the new default without resizing A');

    click('annotation-properties'); input('annotation-property-size-number', 12.5); click('annotation-property-size-increase'); click('annotation-property-size-decrease');
    const editedB = tool().selectedRecord.sizeRatio;
    near(tool().selectedRecord.sizePixels, 12.5, 'B size via independent number/nudges'); near(tool().placementSizeRatio, ratioB, 'placement default survives B edit');
    records = (await snapshot()).records; near(records.find(record => record.id === idA).sizeRatio, ratioA, 'A survives B edit'); near(records.find(record => record.id === idB).sizeRatio, editedB, 'B individually saved');
    assert.equal(defaultCalls, 2); assert.equal(instanceCalls, 3);
    input('annotation-note', 'B 的属性草稿'); input('annotation-source', 'B source'); input('annotation-condition', 'jammed', 'change');
    click('annotations-close'); click('annotation-done');
    cases.push('property range, number and +/-1px update B only; A and the future placement default keep their stored sizes and setters remain separated');

    await holdRecord('left', idA);
    assert.equal(tool().pane, 0); assert.equal(byId('annotation-note').value, '');
    input('annotation-note', 'A 的属性草稿'); input('annotation-property-size', 8.5);
    const editedA = tool().selectedRecord.sizeRatio;
    near(tool().selectedRecord.sizePixels, 8.5, 'A property range');
    await holdRecord('left', idB);
    assert.equal(byId('annotation-note').value, 'B 的属性草稿'); assert.equal(byId('annotation-source').value, 'B source'); assert.equal(byId('annotation-condition').value, 'jammed');
    near(tool().selectedRecord.sizeRatio, editedB, 'long press B keeps B size');
    await holdRecord('left', idA); assert.equal(byId('annotation-note').value, 'A 的属性草稿');
    near(tool().selectedRecord.sizeRatio, editedA, 'long press A keeps A size');
    assert.match(byId('annotation-status').textContent, /点属性修改/);
    cases.push('a real pointer hold selects without opening a panel; the explicit properties button opens independent unsaved drafts and instance sizes on A/B');

    const beforeDefaultCalls = defaultCalls, beforeInstanceCalls = instanceCalls, baseScale = engine.getState().scale;
    const priorDefaultPx = tool().placementSizePixels, priorSelectedPx = tool().selectedRecord.sizePixels;
    engine.zoom(1.7);
    const zoomFactor = engine.getState().scale / baseScale;
    near(Number(byId('annotation-size').value), priorDefaultPx * zoomFactor, 'library range zooms its default');
    near(Number(byId('annotation-size-number').value), tool().placementSizePixels, 'library number zoom');
    near(Number(byId('annotation-property-size').value), priorSelectedPx * zoomFactor, 'property range zooms selected A');
    near(Number(byId('annotation-property-size-number').value), tool().selectedRecord.sizePixels, 'property number zoom');
    assert.notEqual(byId('annotation-size').value, byId('annotation-property-size').value); assert.equal(defaultCalls, beforeDefaultCalls); assert.equal(instanceCalls, beforeInstanceCalls);
    assert.equal(byId('annotation-note').value, 'A 的属性草稿');
    engine.fit(); click('annotations-close');
    cases.push('map zoom updates the separate library and property pixel values by the same scale while preserving distinct ratios, unsaved properties and zero setter feedback');

    click('compare-button'); const floor = engine.getState().leftFloor; engine.setFloors(floor, floor); await until(() => tool().ready);
    await holdRecord('right', idB);
    assert.equal(tool().pane, 1); assert.equal(byId('annotation-pane').value, '1'); assert.equal(byId('annotation-note').value, 'B 的属性草稿');
    input('annotation-property-size-number', 21.125);
    const rightRatio = tool().selectedRecord.sizeRatio;
    for (const side of ['left', 'right']) {
      const rect = byId('map-' + side).querySelector('[data-annotation-id="' + idB + '"] > rect'); near(+rect.getAttribute('width'), 21.125, side + ' same-floor B width');
      const a = byId('map-' + side).querySelector('[data-annotation-id="' + idA + '"] > rect'); assert.notEqual(+a.getAttribute('width'), 21.125);
    }
    near(tool().placementSizeRatio, ratioB, 'right edit leaves default');
    await holdRecord('left', idA); assert.equal(tool().pane, 0); assert.equal(byId('annotation-note').value, 'A 的属性草稿'); near(tool().selectedRecord.sizeRatio, editedA, 'A remains independent across pane switch');
    records = (await snapshot()).records; near(records.find(record => record.id === idB).sizeRatio, rightRatio, 'B size persists once per floor');
    cases.push('right-pane long press selects the correct floor/pane; resizing B mirrors that same floor record in both panes while A and the default remain independent');

    click('annotations-close'); click('annotation-choose'); doc.querySelector('#annotation-tabs [data-category="equipment"]').click(); doc.querySelector('#annotation-sides [data-side="defense"]').click();
    doc.querySelector('#annotation-items [data-item-id="structure-reinforce"]').click(); env.stroke('left', [[80, 140]]); env.stroke('left', [[170, 140]]);
    const structureId = tool().selectedRecord.id; click('annotation-properties');
    assert.equal(byId('annotation-property-size').parentElement.hidden, true); assert.equal(byId('annotation-property-size').disabled, true);
    const structureBefore = (await snapshot()).records.find(record => record.id === structureId), callCount = instanceCalls;
    input('annotation-property-size', 60); click('annotation-property-size-increase');
    assert.equal(instanceCalls, callCount); const structureAfter = (await snapshot()).records.find(record => record.id === structureId);
    for (const coordinate of ['x', 'y', 'x2', 'y2']) near(structureAfter[coordinate], structureBefore[coordinate], coordinate + ' structure endpoint');
    assert.deepEqual(env.errors, []);
    cases.push('two-point structure properties hide and disable point-icon size input; synthetic input cannot change endpoints or invoke the instance setter');

    const report = { passed: true, cases: cases.length, tests: cases, limitations: 'Shipped UI, engine and pointer hold execute in JSDOM with real SVG assets and fake IndexedDB; viewport geometry is mocked. No browser, emulator or Android device was used.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-v9-ui-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { engine.destroy(); env.dom.window.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
