/* Read-only production-code probe; DOM work counts are not phone FPS measurements. */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.resolve(__dirname, '..');
const { JSDOM } = require('jsdom');
const sourcePath = path.join(root, 'mobile-app/web/map-drawings.js');
const drawings = require(sourcePath);
async function probe(existingStrokes) {
  const window = new JSDOM('<div id="left"></div><div id="right"></div>').window;
  const seed = { 'analysis|floor|1': { version: 2, strokes: Array.from({ length: existingStrokes }, (_, index) => ({ id: 's' + index, color: '#ff4d5d', width: 0.004, points: [[0.1, 0.1 + index * 0.001], [0.2, 0.1 + index * 0.001]] })) } };
  const core = drawings.create({ host: window, store: drawings.createMemoryStore(seed) });
  const originalSet = window.Element.prototype.setAttribute;
  const originalQuery = window.Element.prototype.querySelector;
  let unchangedPathWrites = 0;
  let selectorLookups = 0;
  try {
    core.configure({ mapId: 'analysis', box: [0, 0, 1000, 600], floors: [1, 2], split: false, panes: [window.document.getElementById('left'), window.document.getElementById('right')] });
    await core.snapshot(1);
    core.setMode('pen');
    core.start(0, { x: 0.1, y: 0.8 }, 1);
    window.Element.prototype.setAttribute = function (key, value) {
      if (this.hasAttribute('data-stroke-id')) unchangedPathWrites++;
      return originalSet.call(this, key, value);
    };
    window.Element.prototype.querySelector = function (selector) {
      if (selector.startsWith('[data-stroke-id=')) selectorLookups++;
      return originalQuery.call(this, selector);
    };
    for (let index = 1; index <= 60; index++) core.move({ x: 0.1 + index * 0.005, y: 0.8 });
    return { existingStrokes, acceptedMoves: 60, unchangedPathWrites, selectorLookups };
  } finally {
    window.Element.prototype.setAttribute = originalSet;
    window.Element.prototype.querySelector = originalQuery;
    core.end(true);
    window.close();
  }
}
(async () => {
  const result = {
    reviewDate: '2026-10-26',
    executedAt: new Date().toISOString(),
    source: path.relative(root, sourcePath).replace(/\\/g, '/'),
    sourceSha256: crypto.createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex'),
    environment: { node: process.version, jsdom: require('jsdom/package.json').version, nativeDevice: false, realBrowser: false },
    scope: 'Production MobileMapDrawings API with JSDOM and built-in memory store. Counts writes to pre-existing static SVG paths during 60 accepted freehand moves; excludes initialization, start, end and persistence. No product files or persistent user data are changed.',
    limitations: ['DOM operation counts only; no Android WebView frame timing or memory benchmark.', 'Single pane with 10 or 200 existing two-point strokes. Not a full functional regression.'],
    cases: [await probe(10), await probe(200)]
  };
  result.pass = result.cases.every(row => row.unchangedPathWrites === 0 && row.selectorLookups === 0);
  if (!result.pass) throw new Error('Static drawing paths changed during preview');
  fs.writeFileSync(path.join(__dirname, 'mobile-v17-drawing-performance.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
