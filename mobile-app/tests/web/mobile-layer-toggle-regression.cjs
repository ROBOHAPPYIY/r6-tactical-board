'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

function floor(number) {
  const types = ['txt', 'bmb', 'sec', 'hst', 'bw', 'ip', 'pic'];
  return '<g id="Floor ' + number + '">' + types.map(type =>
    '<g id="' + number + '-' + type + '"><text x="40" y="50">Lobby</text></g>'
  ).join('') + '</g>';
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500">' + floor(1) + floor(2) + '</svg>';

(async () => {
  const r = await fixture();
  const { engine, win, byId, click } = r;
  const cases = [];
  const map = side => byId('map-' + side).querySelector('svg.mobile-map-svg');
  function layer(svg, type, visible) {
    const node = svg.querySelector('[id$="-' + type + '"]');
    const mode = visible ? 'inline' : 'none';
    assert.equal(node.style.display, mode, type);
    assert.equal(node.getAttribute('display'), mode, type);
  }
  try {
    win.MobileMapUpdates.loadMap = async () => svg;
    click('retry-map');
    await r.settle();
    click('compare-button');
    await r.settle();
    const key = 'r6calls.mobile.v1';
    const readView = () => JSON.parse(win.localStorage.getItem(key)).views.bank;
    const toggle = id => win.document.querySelector('[data-layer-item="' + id + '"]').click();
    win.mobileApp.saveState();
    for (const id of ['hst', 'sec']) {
      toggle(id);
      assert.equal(readView().layers['item-' + id], true, id + ' saved in change handler');
    }
    click('layer-objectives');
    assert.equal(readView().layers.objectives, false);
    assert.equal(readView().layers['item-hst'], true);
    toggle('hst'); // Turning a child on while its group is hidden restores the group.
    assert.equal(readView().layers.objectives, true);
    assert.equal(readView().layers['item-sec'], true);
    toggle('hst'); toggle('sec');
    cases.push('Objective children and their group submit the full choice before the change handler returns.');

    let nativeWrites = 0;
    win.NativeAppSettings = { saveMapLayers() { nativeWrites++; return false; } };
    const previousLayers = readView().layers;
    click('layer-objectives');
    toggle('hst');
    assert.equal(byId('layer-objectives').checked, previousLayers.objectives);
    assert.equal(win.document.querySelector('[data-layer-item="hst"]').checked, previousLayers['item-hst']);
    assert.deepEqual(readView().layers, previousLayers);
    assert.equal(nativeWrites, 2);
    cases.push('A refused native commit restores both group and item controls and preserves the previous choice.');
    const stored = win.localStorage.getItem(key);
    const [cx, cy] = r.center();
    r.stroke(0, [[cx, cy], [cx + 0.08, cy + 0.07]]);
    assert.notEqual(engine.getState().x, JSON.parse(stored).views.bank.x);
    assert.equal(win.localStorage.getItem(key), stored);
    await new Promise(resolve => win.setTimeout(resolve, 320));
    assert.equal(readView().x, engine.getState().x);
    assert.equal(nativeWrites, 2);
    delete win.NativeAppSettings;
    cases.push('Dragging moves the map immediately and persists the new camera only after the existing debounce.');
    const left = map('left'), right = map('right');
    const annotations = byId('map-left').querySelector('.map-annotation-layer');
    const markers = byId('map-left').querySelector('.map-marker-layer');
    engine.zoom(1.3);
    engine.setAngle(23);
    const view = engine.getState();

    click('layers-button');
    click('layer-labels');
    click('layer-objectives');
    click('layer-details');
    for (const pane of [left, right]) {
      for (const type of ['txt', 'bmb', 'bw', 'ip', 'sec', 'hst']) layer(pane, type, false);
      layer(pane, 'pic', true);
    }
    assert.equal(map('left'), left);
    assert.equal(map('right'), right);
    assert.equal(byId('map-left').querySelector('.map-annotation-layer'), annotations);
    assert.equal(byId('map-left').querySelector('.map-marker-layer'), markers);
    assert.deepEqual([engine.getState().scale, engine.getState().angle, engine.getState().x, engine.getState().y], [view.scale, view.angle, view.x, view.y]);
    cases.push('All three controls update both live SVGs in place without rebuilding annotations or markers or moving the camera.');

    const mutations = [];
    const observer = new win.MutationObserver(records => mutations.push(...records));
    observer.observe(left, { subtree: true, attributes: true });
    engine.setLayers({ labels: false, objectives: false, details: false });
    await Promise.resolve();
    observer.disconnect();
    assert.equal(mutations.length, 0);
    click('layer-labels');
    for (const pane of [left, right]) {
      layer(pane, 'txt', true);
      layer(pane, 'bmb', false);
      layer(pane, 'ip', false);
    }
    const exported = engine.configureFloorSvg(2);
    layer(exported, 'txt', true);
    layer(exported, 'bmb', false);
    layer(exported, 'sec', false);
    const state = engine.getState();
    engine.setFloors(state.rightFloor, state.rightFloor);
    assert.notEqual(map('left'), left);
    assert.equal(map('right'), right);
    layer(map('left'), 'txt', true);
    layer(map('left'), 'bw', false);
    cases.push('Repeating visibility is a no-op in the SVG, and exporting or changing floor retains the three selected visibility flags.');

    const item = type => win.document.querySelector('[data-layer-item="' + type + '"]');
    item('sec').click(); item('hst').click();
    for (const pane of [map('left'),map('right'),engine.configureFloorSvg(2)]) {
      layer(pane,'sec',true); layer(pane,'hst',true);
    }
    click('layer-objectives');
    for (const type of ['bmb','sec','hst']) layer(map('left'),type,false);
    click('layer-objectives');
    for (const type of ['bmb','sec','hst']) layer(map('left'),type,true);
    const priorView = engine.getSavedView();
    item('hst').click(); engine.restoreState(priorView);
    layer(map('left'),'hst',true);
    assert(item('hst').checked && item('sec').checked);
    assert(item('hst').parentElement.querySelector('img').src.startsWith('data:image/png'));
    cases.push('Hostage and Secure are opt-in with inline legends, preserve group choices in both panes, export and saved views.');

    assert(win.mobileApp.handleBack());
    engine.setSplit(false);
    engine.fit();
    click('drawing-button');
    engine.setDrawingShape('triangle');
    const center = r.center();
    r.stroke(0, [[center[0] - .04, center[1] - .04]]);
    assert(engine.getState().drawing.shapePending);
    click('layers-button');
    click('layer-details');
    assert(engine.getState().drawing.shapePending);
    assert(win.mobileApp.handleBack());
    r.stroke(0, [[center[0] + .04, center[1] + .04]]);
    assert.equal(engine.getState().drawing.shapeStep, 2);
    r.stroke(0, [[center[0] + .04, center[1] - .04]]);
    assert.equal(engine.getState().drawing.shapePending, false);
    assert.equal((await engine.getDrawingFloorSnapshot(engine.getState().leftFloor)).strokes.length, 1);
    cases.push('Changing a layer during an unfinished triangle leaves the draft in place and allows it to be completed.');

    fs.writeFileSync(path.join(__dirname, 'mobile-layer-toggle-regression.json'), JSON.stringify({ pass: true, cases }, null, 2));
  } finally {
    await r.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
