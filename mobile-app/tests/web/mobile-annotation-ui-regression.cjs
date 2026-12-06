const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [];
async function cameraLabels(env) {
  const { doc, win, engine, byId, click, change } = env, id = 'equipment-defense-camera';
  const fresh = win.MobileAnnotationCatalog.items.find(item => item.id === id);
  assert.equal(fresh.nameZh, '监控摄像头');
  const cached = JSON.parse(fs.readFileSync(path.join(__dirname, 'mobile-v15-live-installed-catalog.json'), 'utf8')).catalog;
  const old = cached.items.find(item => item.id === id);
  assert.equal(old.nameZh, '固定摄像头');
  function apply(catalog) {
    win.MobileAnnotationCatalog = win.MobileCatalogUpdates.validate(catalog);
    win.dispatchEvent(new win.CustomEvent('r6-annotation-catalog-change'));
  }
  function search(term) {
    byId('annotation-search').value = term;
    byId('annotation-search').dispatchEvent(new win.Event('input', { bubbles: true }));
    return [...byId('annotation-items').querySelectorAll('[data-item-id]')].map(button => button.dataset.itemId);
  }
  function checkNames() {
    for (const name of ['监控摄像头', '固定摄像头', 'Default Camera', 'Watch Camera'])
      assert.deepEqual(search(name), [id], name);
    assert.deepEqual(search('防弹摄像头'), ['equipment-defense-bulletproof-camera']);
    search('固定摄像头');
  }
  apply(cached);
  engine.fit(); click('marker-button');
  doc.querySelector('#annotation-tabs [data-category="equipment"]').click();
  doc.querySelector('#annotation-sides [data-side="defense"]').click();
  change('annotation-owner', '');
  checkNames();
  doc.querySelector('#annotation-items [data-item-id="' + id + '"]').click();
  env.stroke('left', [[333, 161]]);
  click('annotation-properties');
  assert.equal(byId('annotation-property-name').textContent, '固定摄像头');
  change('annotation-note', '旧标注的位置备注');
  byId('annotation-property-form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  const selectedId = engine.getState().annotations.selectedRecord.id;
  const saved = await engine.getAnnotationFloorSnapshot(engine.getState().leftFloor);
  const selected = JSON.parse(JSON.stringify(saved.records.find(item => item.id === selectedId)));
  assert.equal(selected.itemId, id); assert.equal(selected.note, '旧标注的位置备注');
  apply({...cached, items: cached.items.map(item => item.id === id ? {...item, name: fresh.name, nameZh: fresh.nameZh} : item)});
  click('annotation-properties');
  assert.equal(byId('annotation-property-name').textContent, '监控摄像头');
  assert.equal(byId('annotation-note').value, selected.note);
  const records = (await engine.getAnnotationFloorSnapshot(engine.getState().leftFloor)).records;
  assert.deepEqual(JSON.parse(JSON.stringify(records.find(item => item.id === selected.id))), selected);
  click('annotation-properties-cancel'); click('annotation-choose');
  checkNames();
  assert.equal(doc.querySelector('#annotation-items [data-item-id="' + id + '"] span').textContent, '监控摄像头');
  cases.push('an old camera point keeps its full record and note after its display name updates in the property sheet');
  cases.push('the official and legacy Chinese and English camera names find the same item in both catalogs, keeping the bulletproof camera distinct');
}
async function run() {
  const env = await runtime(), { doc, win, byId, engine, click, change, until } = env;
  try {
    win.confirm = () => true;
    await until(() => engine.getState().annotations.ready);
    // Keep these catalog/property probes in the complete-canvas framing.
    engine.fit();
    const button = selector => { const node = doc.querySelector(selector); assert.ok(node, selector); node.click(); return node; };
    const tab = category => button('#annotation-tabs [data-category="' + category + '"]');
    const side = value => button('#annotation-sides [data-side="' + value + '"]');
    const pick = id => button('#annotation-items [data-item-id="' + id + '"]');
    const snapshot = () => engine.getAnnotationFloorSnapshot(engine.getState().leftFloor);
    click('marker-button');
    assert.equal(byId('annotations-panel').hidden, false); assert.ok(byId('app').classList.contains('annotations-panel-open'));
    assert.equal(byId('map-stage').contains(byId('annotations-panel')), false);
    assert.equal(byId('annotation-toolbar').parentElement.id, 'bottombar'); assert.equal(byId('annotation-toolbar').hidden, false);
    assert.equal(byId('floor-chips').hidden, true); assert.equal(byId('drawing-toolbar').hidden, true);
    cases.push('annotation library uses a separate side region and editing replaces the existing footer; it does not append map overlay controls');

    tab('operator'); side('attack');
    byId('annotation-search').value = 'Ash'; byId('annotation-search').dispatchEvent(new win.Event('input', { bubbles: true }));
    const ash = win.MobileAnnotationCatalog.items.find(item => item.kind === 'operator' && item.operatorId === 'op-ash');
    assert.ok(ash); assert.equal(byId('annotation-items').children.length, 1);
    pick(ash.id); assert.equal(byId('annotations-panel').hidden, true); assert.equal(engine.getState().annotations.mode, 'place');
    env.stroke('left', [[350,180]]);
    assert.equal((await snapshot()).records.length, 1); assert.equal(engine.getState().annotations.mode, 'edit'); assert.equal(byId('annotation-properties').disabled, false);
    assert.match(byId('annotation-status').textContent, /Ash|艾什/);
    cases.push('Chinese/English catalog search selects an actual offline operator icon, auto-closes the panel and places one icon through the real map gesture path');

    // This next task browses unrelated equipment. Scope changes now retain the
    // search keyword, so clear the previous Ash query explicitly as a user would.
    byId('annotation-search').value = ''; byId('annotation-search').dispatchEvent(new win.Event('input', { bubbles: true }));
    click('annotation-choose'); tab('equipment'); side('attack');
    change('annotation-owner','op-ash'); byId('annotation-size').value = '32'; byId('annotation-size').dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.ok(Math.abs(engine.getState().annotations.placementSizePixels - 32) < 1e-7); const chosenRatio = engine.getState().annotations.placementSizeRatio;
    byId('annotation-continuous').checked = true; byId('annotation-continuous').dispatchEvent(new win.Event('change', { bubbles: true }));
    pick('equipment-attack-drone'); env.stroke('left', [[420,180]]); env.stroke('left', [[470,180]]);
    let records = (await snapshot()).records; const drones = records.filter(item => item.itemId === 'equipment-attack-drone');
    assert.equal(drones.length, 2); assert.ok(drones.every(item => item.owner === 'op-ash')); assert.equal((await snapshot()).sizeRatio, chosenRatio);
    assert.equal(engine.getState().annotations.mode,'place');
    click('annotation-choose'); tab('equipment'); assert.equal(byId('annotation-owner').value,'op-ash');
    tab('recent'); assert.ok(doc.querySelector('#annotation-items [data-item-id="equipment-attack-drone"]'));
    const pref = JSON.parse(win.localStorage.getItem('r6calls.mobile.annotationLibrary.v1')); assert.equal('size' in pref,false); assert.equal(pref.continuous,true); assert.equal(engine.getState().annotations.placementSizeRatio,chosenRatio); assert.ok(drones.every(record => record.sizeRatio === chosenRatio));
    click('annotations-close');
    cases.push('equipment reuses the selected owner and size, supports continuous placement and recently used choices, and stores only library tool preferences');

    // Selecting a placed instance enables properties without changing its original icon.
    engine.setAnnotationMode(true); env.stroke('left',[[420,180]]);
    click('annotation-properties'); assert.equal(byId('annotation-property-form').hidden,false);
    change('annotation-controller','defense'); change('annotation-condition','jammed'); change('annotation-source','Mozzie'); change('annotation-access','attack'); change('annotation-note','可查看但受干扰');
    byId('annotation-owner-color').value = '#22ccaa'; byId('annotation-owner-color').dispatchEvent(new win.Event('input',{bubbles:true}));
    byId('annotation-property-form').dispatchEvent(new win.Event('submit',{bubbles:true,cancelable:true}));
    records = (await snapshot()).records; const changed = records.find(item => item.id === engine.getState().annotations.selectedRecord.id);
    assert.equal(changed.itemId,'equipment-attack-drone'); assert.equal(changed.owner,'op-ash'); assert.equal(changed.controllerSide,'defense'); assert.equal(changed.condition,'jammed'); assert.equal(changed.source,'Mozzie'); assert.equal(changed.access,'attack'); assert.equal(changed.note,'可查看但受干扰');
    assert.equal((await snapshot()).ownerColors['op-ash'],'#22ccaa');
    click('annotation-properties'); click('annotation-restore-owner'); assert.equal(byId('annotation-controller').value,'attack'); assert.equal(byId('annotation-condition').value,'jammed'); click('annotations-close');
    cases.push('properties preserve original device and owner while changing control, interference, access and notes; owner color applies to the map palette and restore-control leaves other state intact');

    const originalId = engine.getState().annotations.selectedRecord.id, originalCount = (await snapshot()).records.length;
    click('annotation-replace');
    const replacement = win.MobileAnnotationCatalog.items.find(item => item.kind === 'equipment' && item.side === 'attack' && item.id !== 'equipment-attack-drone');
    pick(replacement.id);
    const replaced = (await snapshot()).records.find(item=>item.id===originalId);
    assert.equal(replaced.itemId,replacement.id);assert.equal(replaced.condition,'jammed');assert.equal(replaced.controllerSide,'defense');assert.equal(replaced.note,'可查看但受干扰');assert.equal((await snapshot()).records.length,originalCount);
    click('annotation-undo');assert.equal((await snapshot()).records.find(item=>item.id===originalId).itemId,'equipment-attack-drone');
    cases.push('replace changes the selected icon type without duplicating its instance or losing position, owner, control and status, and remains undoable');

    click('annotation-choose'); tab('ability'); side('defense'); pick('op-mozzie');
    assert.equal(byId('annotation-back').hidden,false); pick('capture-drone');
    assert.equal(engine.getState().annotations.itemId,'equipment-attack-drone'); env.stroke('left',[[520,180]]);
    const captured = (await snapshot()).records.find(item => item.id === engine.getState().annotations.selectedRecord.id);
    assert.equal(captured.controllerSide,'defense'); assert.equal(captured.source,'Mozzie'); assert.equal(captured.owner,null);
    click('annotation-choose'); tab('ability'); side('attack'); pick('op-brava'); pick('capture-device');
    const visible = Array.from(byId('annotation-items').querySelectorAll('[data-item-id]')).map(node => node.dataset.itemId);
    assert.ok(visible.length > 0); assert.ok(visible.every(id => { const item = win.MobileAnnotationCatalog.items.find(item => item.id === id); return item.side === 'defense' && item.kind === 'equipment'; }));
    assert.match(byId('annotation-library-note').textContent,/不校验可接管性/);assert.match(byId('annotations-title').textContent,/手动/);
    assert.equal(doc.querySelector('#annotation-tabs [data-category="ability"]').textContent,'专属设备');
    tab('ability'); pick('op-maestro');
    assert.match(byId('annotations-title').textContent,/手动/);assert.match(byId('annotation-library-note').textContent,/Brava/);
    // Returning within the operator submenu must keep the active Brava preset.
    click('annotation-back');pick('op-maestro');pick('ability-maestro-evil-eye');env.stroke('left',[[600,230]]);
    const hacked=(await snapshot()).records.find(item=>item.id===engine.getState().annotations.selectedRecord.id);
    assert.equal(hacked.itemId,'ability-maestro-evil-eye');assert.equal(hacked.owner,'op-maestro');assert.equal(hacked.controllerSide,'attack');assert.equal(hacked.source,'Brava');
    cases.push('Brava manual preset survives the dedicated-device tab, defender operator submenu and Back navigation, then marks Maestro Evil Eye controlled by attack while preserving Maestro as the original owner');
    click('annotation-choose'); tab('equipment'); side('defense');
    assert.ok(doc.querySelector('[data-item-id="structure-reinforce"]')); assert.ok(doc.querySelector('[data-item-id="structure-barricade"]'));
    cases.push('Mozzie shortcut records the capturer as source without inventing an original placing owner; Brava common-device choices exclude structures while normal defensive equipment includes iron walls and wooden barricades');

    click('annotations-close');
    const beforeClear = (await snapshot()).records.length;assert.ok(beforeClear>0);
    let confirmCalls=0;win.confirm=()=>{confirmCalls++;return false;};
    click('annotation-clear');assert.equal((await snapshot()).records.length,0);assert.equal(confirmCalls,0);assert.match(byId('annotation-status').textContent,/可点撤销/);
    click('annotation-undo');assert.equal((await snapshot()).records.length,beforeClear);
    win.confirm=undefined;click('annotation-clear');assert.equal((await snapshot()).records.length,0);click('annotation-undo');assert.equal((await snapshot()).records.length,beforeClear);
    cases.push('clear uses the actual annotation engine without native confirm support, succeeds with confirm returning false or absent, and undo restores all cleared records');

    click('annotation-choose');
    click('annotation-red-point'); assert.equal(engine.getState().markerMode,true); assert.equal(engine.getState().annotations.mode,'off');
    env.stroke('left',[[200,180]]); assert.equal(engine.getState().markers.length,1);
    click('marker-button'); click('annotations-close'); assert.equal(engine.getState().markerMode,false);
    assert.equal(engine.getState().annotations.mode,'off');
    assert.equal(byId('floor-chips').hidden,false);
    assert.equal(engine.getState().markers.length,1);
    assert.equal(win.mobileApp.handleBack(),false, 'closing an uncommitted library already returned to browse');
    click('drawing-button'); assert.equal(engine.getState().drawing.mode,'pen'); assert.equal(engine.getState().annotations.mode,'off');
    click('marker-button'); assert.equal(engine.getState().drawing.mode,'off'); assert.equal(engine.getState().annotations.mode,'edit');
    win.mobileApp.saveState(); const saved = JSON.parse(win.localStorage.getItem('r6calls.mobile.v1')); assert.equal('annotations' in saved.views.bank,false);
    win.mobileApp.onAppLeave(); await engine.flushAnnotations(); assert.equal(engine.getState().annotations.mode,'off'); assert.equal(engine.getState().annotations.canUndo,false); assert.equal(engine.getState().markers.length,1);
    cases.push('red-dot shortcut, drawing and annotation modes exclude each other; Back and app leave close editing, clear annotation history and keep final map data outside transient view preferences');

    await cameraLabels(env);
    assert.deepEqual(env.errors,[]);
    const result = { passed:true, cases:cases.length, tests:cases, limitations:'JSDOM executes shipped UI and map engine with fake IndexedDB; no browser layout or physical-device validation.' };
    fs.writeFileSync(path.join(__dirname,'mobile-annotation-ui-regression.json'),JSON.stringify(result,null,2)); console.log(JSON.stringify(result,null,2));
  } finally { engine.destroy(); env.dom.window.close(); }
}
run().catch(error=>{ console.error(error); process.exitCode=1; });
