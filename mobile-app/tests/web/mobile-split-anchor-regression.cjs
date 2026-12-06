'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

(async () => {
  const r = await fixture();
  const cases = [], room = [.72, .63];
  const pane = r.byId('map-left');
  const same = (actual, expected) => actual.forEach((v, i) =>
    assert(Math.abs(v - expected[i]) < 1e-6, v + ' differs from ' + expected[i]));
  function indoorOffset() {
    const state = r.engine.getState(), box = state.coordinateSpace, center = state.centerPoint;
    const [x, y] = r.screen(0, (center[0] - box[0]) / box[2], (center[1] - box[1]) / box[3]);
    const rect = pane.getBoundingClientRect();
    return [x - rect.left - rect.width / 2, y - rect.top - rect.height / 2];
  }
  try {
    r.engine.zoom(1.4);
    r.engine.setAngle(20);
    const stairs = r.engine.getCalloutLocations().find(row => row.name === 'Blue Stairs');
    assert(stairs);
    r.win.SVGElement.prototype.getBoundingClientRect = function () {
      const [x, y] = r.screen(0, ...room);
      return { left: x - 20, top: y - 8, width: 40, height: 16 };
    };
    assert(r.engine.locateCallout(stairs));
    same(r.center(), room);
    const left = pane.querySelector('svg.mobile-map-svg'), beforeScale = r.effective();
    const highlight = pane.querySelector('.callout-location-highlight');
    assert(highlight);
    await new Promise(resolve => setTimeout(resolve, 2100));
    assert.equal(highlight.isConnected, false);
    r.click('compare-button');
    await r.settle();
    same(r.center(), room);
    assert.equal(r.engine.getState().scale, 1.4);
    assert.equal(r.engine.getState().angle, 20);
    assert.notEqual(r.effective(), beforeScale);
    assert.equal(pane.querySelector('svg.mobile-map-svg'), left);
    cases.push('After the search highlight expires, opening comparison preserves the centered room, rotation and relative zoom as the pane fit changes.');

    await r.orient(true);
    same(r.center(), room);
    const relativeZoom = r.engine.getState().scale;
    r.click('compare-button');
    await r.settle();
    same(r.center(), room);
    assert.equal(r.engine.getState().scale, relativeZoom);
    assert(r.byId('right-pane').hidden);
    assert.equal(pane.querySelector('svg.mobile-map-svg'), left);
    cases.push('The search location stays centered when closing the lower pane after portrait relayout.');

    await r.orient(false);
    r.engine.panBy(-31, 24);
    const offset = indoorOffset(), oldFit = r.effective();
    r.click('compare-button');
    await r.settle();
    assert.notEqual(r.effective(), oldFit);
    same(indoorOffset(), offset);
    cases.push('After the user pans away from the searched room, a split uses the historical indoor-center pixel offset.');
    fs.writeFileSync(path.join(__dirname, 'mobile-split-anchor-regression.json'), JSON.stringify({ pass: true, cases }, null, 2));
  } finally {
    await r.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
