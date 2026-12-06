'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const plain = value => JSON.parse(JSON.stringify(value));

(async () => {
  const r = await fixture(), { engine, win, byId, click } = r, cases = [];
  const stage = byId('map-stage'), left = byId('map-left');
  const floor = engine.getState().leftFloor, point = [.48,.49];
  const snapshot = async () => ({
    strokes:plain((await engine.getDrawingFloorSnapshot(floor)).strokes),
    icons:plain((await engine.getAnnotationFloorSnapshot(floor)).records),
    markers:plain(engine.getState().markers)
  });
  async function hold(id) {
    const screen = r.screen(0, ...point);
    r.fire(left, 'pointerdown', id, screen);
    await new Promise(resolve => setTimeout(resolve, 650));
    r.fire(stage, 'pointerup', id, screen);
  }
  try {
    engine.setDrawingMode('pen');
    r.stroke(0, [[.36,.45],[.6,.48]]);
    engine.setDrawingMode('off');
    engine.toggleMarkerAt(...r.screen(0,.53,.56), left);
    engine.chooseAnnotation('equipment-attack-drone');
    r.stroke(0,[point]);
    const note = '下回合换到二楼看走廊。'.repeat(9) + '<b>玩家备注</b>';
    assert(engine.updateAnnotation({note}));
    const id = engine.getState().annotations.selectedRecord.id;
    const card = byId('selected-annotation-note'), body = byId('selected-annotation-note-text');
    assert.equal(card.hidden, false);
    assert.equal(body.textContent, note);
    const accessibleName = () => card.getAttribute('aria-labelledby').split(/\s+/).map(key => byId(key).textContent).join(' ');
    assert.equal(accessibleName(), '备注 ' + note);
    assert.equal(body.children.length, 0);
    assert(left.querySelector('[data-annotation-id="' + id + '"] [data-note-indicator]'));
    engine.setAnnotationMode(false);
    assert.equal(card.hidden, true);
    assert.equal(body.textContent, '');
    await hold(9411);
    assert.equal(card.hidden, false);
    assert.equal(body.textContent, note);
    const picture = await win.MobileMapExport.composeFloor(engine, floor, {longEdge:4096});
    assert(!picture.svg.includes(note) && !picture.svg.includes('data-note-indicator'));
    cases.push('Selecting or long-pressing an icon displays the complete plain-text memo. The badge survives deselection, and the full-floor image excludes notes and UI badges.');

    engine.setAnnotationMode(false);
    click('compare-button');
    await r.settle();
    const before = await snapshot();
    const svgs = ['map-left','map-right'].map(id => byId(id).querySelector('svg.mobile-map-svg'));
    click('layers-button');
    for (const name of ['drawings','annotations','markers']) {
      click('overlay-' + name);
      assert(stage.classList.contains('r6-hide-' + name));
      assert.equal(byId('overlay-' + name).checked, false);
    }
    for (const [i, side] of ['map-left','map-right'].entries()) assert.equal(byId(side).querySelector('svg.mobile-map-svg'), svgs[i]);
    assert.deepEqual(await snapshot(), before);
    const hiddenExport = await win.MobileMapExport.composeFloor(engine, floor, {longEdge:4096});
    assert.equal(hiddenExport.strokes, 1); assert.equal(hiddenExport.annotations, 1); assert.equal(hiddenExport.markers, 1);
    assert.equal(hiddenExport.svg, picture.svg);
    win.mobileApp.saveState();
    const stored = JSON.parse(win.localStorage.getItem('r6calls.mobile.v1'));
    assert.equal(stored.views.bank.tacticalLayers, undefined);
    cases.push('All three screen controls work independently across both panes, leave the live base SVGs in place and preserve records, export and stored view format.');

    if (!byId('layers-panel').hidden) win.mobileApp.handleBack();
    await hold(9412);
    assert.equal(engine.getState().annotations.mode, 'off');
    assert.equal(card.hidden, true);
    engine.setSplit(false);
    engine.setSplit(true);
    assert(stage.classList.contains('r6-hide-annotations'));
    engine.setMarkerMode(true);
    assert(!stage.classList.contains('r6-hide-markers'));
    assert(stage.classList.contains('r6-hide-drawings'));
    engine.chooseAnnotation('equipment-attack-drone');
    assert(!stage.classList.contains('r6-hide-annotations'));
    engine.setAnnotationMode(false);
    engine.setDrawingMode('pen');
    assert(!stage.classList.contains('r6-hide-drawings'));
    cases.push('Hidden icons cannot be selected by a long press. Opening an editing tool reveals its own layer while retained choices survive split changes.');

    const toggles = ['layer-labels','layer-objectives','layer-details','overlay-drawings','overlay-annotations','overlay-markers'];
    assert(toggles.every(id => byId(id).getAttribute('role') === 'switch' && byId(id).type === 'checkbox'));
    engine.setDrawingShape('triangle');
    r.stroke(0,[[.45,.54]]);
    assert(engine.getState().drawing.shapePending);
    assert.equal(byId('overlay-drawings').checked, true);
    click('overlay-drawings');
    assert.equal(byId('overlay-drawings').checked, true);
    assert.match(byId('app-notice-text').textContent, /完成或取消/);
    cases.push('All six display controls expose switch semantics and a rejected personal-layer change restores the checked control and explains why.');
    assert(engine.getState().tacticalLayers.drawings && engine.getState().drawing.shapePending);
    assert(engine.setTacticalLayerVisible('markers', false));
    engine.cancelDrawingShape();
    assert(engine.setTacticalLayerVisible('drawings', false));
    assert.equal(engine.getState().drawing.mode, 'off');
    assert.deepEqual(await snapshot(), before);
    engine.chooseAnnotation('structure-reinforce');
    r.stroke(1, [[.43,.48]]);
    assert(engine.getState().annotations.pendingStructure);
    assert.equal(engine.setTacticalLayerVisible('annotations', false), false);
    r.stroke(1, [[.57,.48]]);
    const structureId = engine.getState().annotations.selectedRecord.id;
    assert(engine.updateAnnotation({note:'楼层之间的测试备注'}));
    const symbol = byId('map-right').querySelector('[data-annotation-id="' + structureId + '"]');
    assert(symbol.querySelector('[data-note-indicator]'));
    assert(engine.previewAnnotation({note:'正在修改的备注'}));
    assert.equal(engine.setTacticalLayerVisible('annotations', false), false);
    assert(engine.getState().annotations.propertyPreview);
    engine.cancelAnnotationPreview();
    assert.equal(body.textContent, '楼层之间的测试备注');
    assert.equal(accessibleName(), '备注 楼层之间的测试备注');
    assert(engine.updateAnnotation({note:''}));
    assert(!symbol.querySelector('[data-note-indicator]') && card.hidden);
    cases.push('A two-endpoint symbol keeps its first point and property preview while hiding is refused. Adding or clearing its memo updates the badge and note card immediately.');
    engine.setTacticalLayerVisible('annotations',false);
    const box = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="0" y="0" width="100" height="100" fill="none"/></svg>';
    win.MobileMapUpdates.loadMap = async () => box;
    await engine.loadMap({id:'other-map',name:'Other',revision:1,minFloorNumber:1});
    assert.deepEqual(plain(engine.getState().tacticalLayers), {drawings:true,annotations:true,markers:true});
    assert(![...stage.classList].some(c => c.startsWith('r6-hide-')));
    cases.push('An unfinished shape blocks hiding its own ink and survives unrelated toggles. Opening another map restores the three visible layers.');
    assert.deepEqual(r.errors, []);
    fs.writeFileSync(path.join(__dirname, 'mobile-personal-layers-notes-regression.json'), JSON.stringify({pass:true,cases},null,2));
  } finally { await r.close(); }
})().catch(error => {console.error(error); process.exitCode=1;});
