'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500">'
  + '<g id="Floor 1"><g id="1-txt"><text id="a-room" x="250" y="250">A</text><text id="stairs-one" x="200" y="55">Fixture Stairs</text><text id="stairs-other" x="300" y="55">Fixture Stairs</text></g></g>'
  + '<g id="Floor 2"><g id="2-txt"><text id="stairs-two" x="700" y="350">Fixture Stairs</text></g>'
  + '<g id="2-ip"><text x="40" y="30">Fixture Spawn</text></g></g>'
  + '<g id="Floor 2-strat"><g id="bg-txt"><text>Non-map Strategy Text</text></g></g></svg>';

(async () => {
  const r = await fixture();
  const { engine, win, byId, click } = r;
  const cases = [];
  const open = () => { click('callout-search-open'); };
  const query = (value, composing = false) => {
    const input = byId('callout-query');
    input.value = value;
    input.dispatchEvent(new win.InputEvent('input', { bubbles: true, isComposing: composing }));
    return [...byId('callout-results').querySelectorAll('button')];
  };
  try {
    assert.equal(engine.getState().mapId, 'bank');
    assert(byId('topbar').contains(byId('callout-search-open')));
    assert(byId('topbar').contains(byId('export-open')));
    assert(!byId('layers-panel').contains(byId('callout-search')));
    click('layers-button'); open();
    assert(byId('layers-panel').hidden);
    assert.equal(byId('callout-search-open').getAttribute('aria-expanded'),'true');
    cases.push('Search and Share live in the top bar and opening search dismisses the layers panel.');
    assert.equal(r.doc.activeElement, byId('callout-query'));
    const actual = query(' blue   stairs ');
    assert(actual.some(button => /Blue Stairs/i.test(button.textContent)));
    const chinese = actual[0].querySelector('span').textContent;
    assert.match(chinese, /[\u3400-\u9fff]/);
    assert(query(chinese).some(button => /Blue Stairs/i.test(button.textContent)));
    assert(r.win.mobileApp.handleBack());
    assert(byId('callout-search').hidden);
    cases.push('The top-bar magnifier opens keyboard-ready search on the shipped Bank SVG using both languages.');

    win.MobileMapUpdates.loadMap = async () => svg;
    const bank = win.MobileMapData.maps.find(row => row.id === 'bank');
    click('retry-map');
    await r.settle();
    const labels = engine.getMapCallouts().labels;
    assert(labels.some(label => label.group === 'calls' && label.name === 'A'));
    win.MobileMapCallouts.setCustom('bank', 'calls', 'Fixture Stairs', '测试楼梯');
    open();
    const spawn = query('Fixture Spawn');
    assert.equal(spawn.length, 1);
    assert.match(spawn[0].textContent, /2F · 出生点/);
    assert.equal(query('Non-map Strategy Text').length, 0);
    assert.equal(query('测试楼梯', true).length, 0);
    byId('callout-query').dispatchEvent(new win.CompositionEvent('compositionend'));
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual([...byId('callout-results').querySelectorAll('small')].map(node => node.textContent.slice(0, 2)), ['1F', '1F', '2F']);
    assert.match(byId('callout-results').children[0].textContent, / · 1$/);
    assert.match(byId('callout-results').children[1].textContent, / · 2$/);
    assert.equal(query('', true).length, 0);
    assert.equal(query('测试楼梯').length, 3);
    assert.equal(query('A').some(button => button.querySelector('span').textContent === 'A'), true);
    query('新译楼梯');
    assert.equal(byId('callout-results').children.length, 0);
    win.MobileMapCallouts.setCustom('bank', 'calls', 'Fixture Stairs', '新译楼梯');
    assert.equal(byId('callout-results').children.length, 3);
    win.MobileMapCallouts.setCustom('bank', 'calls', 'Fixture Stairs', '测试楼梯');
    cases.push('Search tracks custom translations and separate floors, respects Chinese composition, and includes single-letter room names.');

    win.SVGElement.prototype.getBoundingClientRect = function () {
      const id = this.id.replace(/^mobile-[01]-/, '');
      const point = { 'stairs-one': [.2, .11], 'stairs-other': [.3, .11], 'stairs-two': [.7, .7] }[id];
      assert(point, 'unexpected SVG node measured');
      const side = this.closest('#map-right') ? 1 : 0;
      const [x, y] = r.screen(side, ...point);
      return { left: x - 20, top: y - 10, width: 40, height: 20 };
    };
    engine.setLayers({ labels: false });
    engine.setAngle(27);
    engine.zoom(1.3);
    assert.equal(engine.getState().leftFloor, 1);
    query('Fixture Stairs')[2].click();
    assert.equal(engine.getState().leftFloor, 2);
    assert.equal(engine.getState().layers.labels, false);
    assert.equal(byId('map-left').querySelector('[id$="-2-txt"]').style.display, 'none');
    assert.equal(byId('callout-search').hidden, true);
    assert.equal(engine.getState().angle, 27);
    assert.equal(engine.getState().scale, 1.3);
    const left = byId('map-left').getBoundingClientRect();
    const [x, y] = r.screen(0, .7, .7);
    assert(Math.abs(x - left.left - left.width / 2) < 1e-6);
    assert(Math.abs(y - left.top - left.height / 2) < 1e-6);
    const marker = byId('map-left').querySelector('.callout-location-highlight');
    assert(marker);
    assert(!engine.configureFloorSvg(2).querySelector('.callout-location-highlight'));
    const previousLeft = parseFloat(marker.style.left);
    engine.panBy(10, 0);
    assert(Math.abs(parseFloat(marker.style.left) - previousLeft - 10) < 1e-6);
    engine.relayout();
    assert(marker.isConnected);
    cases.push('Selection centers a hidden label in a rotated zoomed view, and the highlight tracks the geographic point through pan and relayout without appearing in export.');

    engine.setFloors(1, 2);
    click('drawing-button');
    engine.setDrawingShape('triangle');
    const center = r.center();
    r.stroke(0, [[center[0], center[1]]]);
    assert(engine.getState().drawing.shapePending);
    open();
    query('测试楼梯')[2].click();
    assert.match(byId('callout-search-status').textContent, /完成当前编辑/);
    assert.equal(engine.getState().leftFloor, 1);
    assert(engine.getState().drawing.shapePending);
    click('drawing-done');
    assert(r.win.mobileApp.handleBack());
    cases.push('Locating a different floor during an unfinished drawing keeps the draft and the current floor and gives the user a clear next action.');

    engine.setFloors(1, 2);
    click('compare-button');
    await r.orient(true);
    open();
    query('测试楼梯')[2].click();
    assert(byId('map-right').querySelector('.callout-location-highlight'));
    assert.equal(engine.getState().leftFloor, 1);
    assert.equal(engine.getState().rightFloor, 2);
    const old = engine.getCalloutLocations().find(row => row.name === 'Fixture Stairs');
    await engine.loadMap({ ...bank, revision: bank.revision + 2 });
    assert.equal(engine.locateCallout(old), false);
    assert.equal(r.errors.length, 0);
    cases.push('Portrait comparison selects the already-visible lower floor, and the engine rejects stale results from previous map sources.');

    fs.writeFileSync(path.join(__dirname, 'mobile-callout-search-regression.json'), JSON.stringify({ pass: true, cases }, null, 2));
  } finally {
    await r.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
