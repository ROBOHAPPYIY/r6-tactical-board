'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

function floor(id) {
  return '<g id="Floor ' + id + '"><g id="' + id + '-txt"><text x="30" y="40">Fixture Room</text></g>' +
    '<use href="#tile" fill="url(#paint)" clip-path="url(#clip)"/></g>';
}
const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 400"><defs>' +
  '<rect id="tile" width="20" height="20"/><clipPath id="clip"><circle r="8"/></clipPath>' +
  '<linearGradient id="paint"><stop offset="1" stop-color="blue"/></linearGradient></defs>' +
  [0, 1, 2].map(floor).join('') + '</svg>';

(async () => {
  const r = await fixture();
  const { engine, byId, win } = r, cases = [];
  const svg = side => byId('map-' + side).querySelector('svg.mobile-map-svg');
  const label = node => node.querySelector('[id$="-txt"]');
  function checkReferences(views) {
    const ids = views.flatMap(view => [...view.querySelectorAll('[id]')].map(n => n.id));
    assert.equal(new Set(ids).size, ids.length);
    for (const view of views) {
      const use = view.querySelector('use');
      for (const attr of ['href', 'fill', 'clip-path']) {
        const ref = use.getAttribute(attr).match(/#([^)]*)/)[1];
        const target = [...view.querySelectorAll('[id]')].find(n => n.id === ref);
        assert(target, 'Unresolved reference in its own SVG: ' + ref);
        if (view.isConnected) assert.equal(r.doc.getElementById(ref), target);
      }
    }
  }
  try {
    win.MobileMapUpdates.loadMap = async () => source;
    r.click('retry-map');
    await r.settle();
    r.click('compare-button');
    await r.settle();
    const originalLeft = svg('left'), originalRight = svg('right');
    r.click('swap-floors');
    assert.equal(svg('left'), originalRight);
    assert.equal(svg('right'), originalLeft);
    assert(svg('left').querySelector('[id$="Floor 2"]'));
    assert(svg('right').querySelector('[id$="Floor 1"]'));
    checkReferences([svg('left'), svg('right')]);
    cases.push('The swap control moves each live floor SVG to the opposite pane, retaining independent paint, clip and shape references.');

    engine.setLayers({ labels: false });
    win.MobileMapCallouts.setCustom('bank', 'calls', 'Fixture Room', '测试房间');
    const exported = engine.configureFloorSvg(2);
    for (const view of [svg('left'), svg('right'), exported]) {
      assert.equal(label(view).style.display, 'none');
      assert.equal(label(view).textContent, '测试房间');
    }
    checkReferences([svg('left'), svg('right'), exported]);
    cases.push('Layer toggles and Chinese name edits reach both moved views and an independently rendered floor export.');

    engine.setFloors(0, 1);
    assert.notEqual(svg('left'), originalRight);
    assert.equal(svg('right'), originalLeft);
    checkReferences([svg('left'), svg('right')]);
    const rebuiltLeft = svg('left');
    engine.setFloors(0, 0);
    assert.equal(svg('left'), rebuiltLeft);
    checkReferences([svg('left'), svg('right')]);
    const rebuiltRight = svg('right');
    r.click('swap-floors');
    assert.equal(svg('right'), rebuiltLeft);
    assert.equal(svg('left'), rebuiltRight);
    checkReferences([svg('left'), svg('right')]);
    cases.push('Replacing one pane after an odd number of swaps and swapping two copies of the same floor keep all live IDs unique.');

    // Leave the non-default namespace in the left pane before reopening.
    r.click('swap-floors');
    const retained = svg('left');
    engine.setSplit(false);
    assert.equal(svg('left'), retained);
    assert.equal(svg('right'), null);
    engine.setSplit(true);
    assert.equal(svg('left'), retained);
    checkReferences([svg('left'), svg('right')]);
    cases.push('Closing and reopening comparison after swapping allocates a distinct namespace alongside the retained left SVG.');
    assert.deepEqual(r.errors, []);
    fs.writeFileSync(path.join(__dirname, 'mobile-swap-floors-regression.json'), JSON.stringify({ pass: true, cases }, null, 2));
  } finally {
    await r.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
