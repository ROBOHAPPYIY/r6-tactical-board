'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

const meta = { id: 'layer-sample', name: 'Layer Sample', revision: 2, minFloorNumber: 1, maxFloorNumber: 2 };
const declared = ['txt-9', 'qaoverlay', 'pic', 'bg', 'strat', 'backdrop'];
function floor(id) {
  const group = (type, content = '') => '<g id="' + id + '-' + type + '">' + content + '</g>';
  return '<g id="Floor ' + id + '">' +
    group('txt-1', '<text x="20" y="30">Lobby</text>' + group('txt-2', '<text>Upper Room</text>')) +
    group('ip-1', '<text>Entry</text>') + group('bmb-1') + group('sec-1') + group('hst-1') +
    group('bw-2') + group('qaoverlay-3') + group('pic-2') + group('strat-7') + group('future-3') +
    group('txt-9', '<text>Decorative</text>') + '<use href="#' + id + '-bw-2"/></g>';
}
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500">' + floor(1) + floor(2) + '</svg>';
const cache = { ...meta, floorIds: [1, 2], viewBox: [0, 0, 1000, 500], updatedAt: 1, bytes: svg.length, sha256: 'a'.repeat(64) };
const latest = { ...meta, floorDefinitions: [{ number: 1, name: '测试层' }, { number: 10, name: 'Roof' }], detailLayerIds: declared };
const seen = [];
async function fetch(url) {
  seen.push(url);
  if (url.startsWith('/api/maps/cached/')) return { ok: true, text: async () => svg };
  let body;
  if (url === '/api/maps/status') body = { installed: [cache] };
  else if (url === '/api/maps/check') body = { maps: [latest] };
  else if (url === '/api/catalog/status') body = { catalog: null };
  else body = {};
  return { ok: true, json: async () => ({ ok: true, ...body }) };
}
function checkLayer(surface, floorId, type, visible) {
  const node = surface.querySelector('[id$="-' + floorId + '-' + type + '"]');
  assert.ok(node, type);
  assert.equal(node.style.display, visible ? 'inline' : 'none', type);
  assert.equal(node.getAttribute('display'), node.style.display, type);
}
(async () => {
  const cases = [], r = await fixture({ configureHost(win) { win.fetch = fetch; } });
  const { engine, byId, click } = r;
  const live = side => byId('map-' + side).querySelector('svg.mobile-map-svg');
  async function openMap(id) {
    click('map-switch');
    r.doc.querySelector('.map-favorite-button[data-map-id="' + id + '"]').parentNode.querySelector('.map-card').click();
    await r.settle();
    assert.equal(engine.getState().mapId, id);
  }
  try {
    for (const [id, types] of [['casino', ['fh-7']], ['villa', ['bw-2', 'fh-1']]]) {
      await openMap(id);
      engine.setFloors(2, 2);
      for (const value of [false, true]) {
        engine.setLayers({ details: value });
        const output = engine.configureFloorSvg(2);
        types.forEach(type => {
          checkLayer(live('left'), 2, type, value);
          checkLayer(output, 2, type, value);
        });
      }
      cases.push(id + ' actual offline floor 2 toggles all duplicate detail groups in the live pane and exported floor.');
    }
    await openMap(meta.id);
    engine.setFloors(1, 2);
    click('compare-button');
    await r.settle();
    engine.setFloors(1, 2);
    engine.setLayers({ labels: false, objectives: true, details: false });
    checkLayer(live('left'), 1, 'qaoverlay-3', true);
    engine.zoom(1.3); engine.setAngle(18);
    click('drawing-button');
    engine.setDrawingShape('triangle');
    const center = r.center();
    r.stroke(0, [[center[0] - .04, center[1]]]);
    assert.equal(engine.getState().drawing.shapePending, true);
    const camera = live('left').style.transform, generation = engine.getState().sourceGeneration;
    const markerLayer = byId('map-left').querySelector('.map-marker-layer');
    const reads = seen.filter(url => url.startsWith('/api/maps/cached/')).length;
    await r.win.MobileMapUpdates.check();
    assert.equal(engine.getState().sourceGeneration, generation);
    assert.equal(live('left').style.transform, camera);
    assert.equal(byId('map-left').querySelector('.map-marker-layer'), markerLayer);
    assert.equal(seen.filter(url => url.startsWith('/api/maps/cached/')).length, reads);
    assert.equal(engine.getState().drawing.shapePending, true);
    assert.match(byId('left-badge').textContent, /测试层/);
    assert.match(byId('left-floor').selectedOptions[0].textContent, /测试层/);
    cases.push('Same-revision metadata refreshes the active split map and floor labels without reloading SVG bytes, moving the camera, replacing markers or cancelling a shape.');
    for (const [floorId, side] of [[1,'left'],[2,'right']]) {
      for (const surface of [live(side), engine.configureFloorSvg(floorId)]) {
        for (const type of ['txt-1','txt-2','ip-1','sec-1','hst-1','bw-2','qaoverlay-3','txt-9']) checkLayer(surface, floorId, type, false);
        for (const type of ['bmb-1','pic-2','strat-7','future-3']) checkLayer(surface, floorId, type, true);
        const use = surface.querySelector('use');
        assert.ok(surface.querySelector('[id="' + use.getAttribute('href').slice(1) + '"]'));
      }
    }
    cases.push('Mode, detail, spawn and label aliases use their own switches in both panes and exports. Structural and unknown groups and original references survive.');
    engine.setLayers({ details: true, labels: false, objectives: false });
    checkLayer(live('left'), 1, 'txt-9', true);
    checkLayer(live('left'), 1, 'txt-1', false);
    checkLayer(live('left'), 1, 'bmb-1', false);
    checkLayer(live('left'), 1, 'sec-1', false);
    checkLayer(live('left'), 1, 'hst-1', false);
    const labels = Array.from(engine.getMapCallouts().labels, row => row.name).sort();
    assert.deepEqual(labels, ['Entry','Lobby','Upper Room']);
    const locations = Array.from(engine.getCalloutLocations());
    assert.equal(locations.length, 6);
    assert.ok(locations.every(row => row.count === 1));
    const nested = locations.find(row => row.layerId === '1-txt-2');
    assert.equal(nested.name, 'Upper Room');
    const nestedLabel = live('left').querySelector('[id$="-1-txt-2"] text');
    nestedLabel.getBoundingClientRect = function () {
      for (let node = this; node && node !== live('left'); node = node.parentElement) {
        assert.notEqual(node.style.display, 'none', 'all label ancestors participate in measurement');
      }
      return { left: 150, top: 90, width: 65, height: 14 };
    };
    assert.ok(engine.locateCallout(nested));
    checkLayer(live('left'), 1, 'txt-1', false);
    checkLayer(live('left'), 1, 'txt-2', false);
    assert.equal(locations.find(row => row.layerId === '2-ip-1').group, 'spawns');
    cases.push('Declared numeric-ending IDs take precedence, nested callouts occur once and a hidden suffixed label remains locatable.');
    fs.writeFileSync(path.join(__dirname,'mobile-exporter-layer-regression.json'), JSON.stringify({ pass:true, cases }, null, 2));
  } finally { await r.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
