'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { helpers } = require('../mobile-app/web/map-engine.js');

const html = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">'
  + '<defs><clipPath id="room-clip"><rect x="0" y="0" width="40" height="50"/></clipPath></defs>'
  + '<g id="wrapper" transform="translate(5 6)"><g id="Floor 1" display="none">'
  + '<text id="name" clip-path="url(#room-clip)" onclick="ignored()">Room</text><script id="removed">ignored()</script>'
  + '</g><g id="Floor 1-strat"><text id="strategy">Strategy</text></g>'
  + '<g id="Floor 2"><image id="unpackaged" href="https://asset.invalid/not-packaged.png"/></g></g>'
  + '<rect id="common" width="400" height="200"/></svg>';

const { window } = new JSDOM('');
const doc = new window.DOMParser().parseFromString(html, 'image/svg+xml');
const source = doc.documentElement;
const before = source.outerHTML;
const options = { floor: 1, layers: { labels: true, objectives: false, details: true }, layerIds: [], prefix: 'test-', viewBox: [0, 0, 400, 200] };
const rendered = helpers.configureSvg(source, options);
const get = id => rendered.querySelector('[id="test-' + id + '"]');
assert.equal(get('wrapper').getAttribute('transform'), 'translate(5 6)');
assert.equal(get('Floor 1').style.display, 'inline');
assert.equal(get('name').getAttribute('clip-path'), 'url(#test-room-clip)');
assert(get('room-clip') && get('common'));
assert.equal(get('Floor 1-strat'), null);
assert.equal(get('Floor 2'), null);
assert.equal(get('removed'), null);
assert(!get('name').hasAttribute('onclick'));
assert.equal(source.outerHTML, before);
assert.throws(() => helpers.configureSvg(source, { ...options, floor: 2 }), /外部图片/);

const basement = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">'
  + '<g id="Floor -1"><text id="negative">Lower Basement</text>'
  + '<g id="Floor -1-strat"><text id="nested-strategy">Strategy</text></g></g>'
  + '<g id="Floor 0"><text id="zero">Basement</text></g></svg>';
const basementSource = new window.DOMParser().parseFromString(basement, 'image/svg+xml').documentElement;
const lower = helpers.configureSvg(basementSource, { ...options, floor: -1 });
const upper = helpers.configureSvg(basementSource, { ...options, floor: 0 });
assert(lower.querySelector('[id="test-negative"]'));
assert(!lower.querySelector('[id="test-nested-strategy"]'));
assert(!lower.querySelector('[id="test-zero"]'));
assert(upper.querySelector('[id="test-zero"]'));
assert(!upper.querySelector('[id="test-negative"]'));

const flat = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">'
  + '<g id="shared-field"><text id="flat">Single sheet with no separate floor groups</text></g></svg>';
const flatSource = new window.DOMParser().parseFromString(flat, 'image/svg+xml').documentElement;
assert.deepEqual(helpers.inspect(flat).floors, []);
const flatResult = helpers.configureSvg(flatSource, options);
assert.match(flatResult.querySelector('[id="test-flat"]').textContent, /Single sheet/);
const result = {
  pass: true,
  cases: [
    'A selected nested floor preserves its parent transform, shared SVG elements and internal references without carrying other floors or strategy groups.',
    'Sanitization and external image policy apply to the retained SVG, and the source can be rendered again without mutation.',
    'Zero and negative floors are distinct, and a strategy group nested in the chosen floor is still omitted.',
    'A flat map without floor groups retains its complete shared drawing.'
  ]
};
fs.writeFileSync(path.join(__dirname, 'mobile-floor-render-regression.json'), JSON.stringify(result, null, 2));
window.close();
