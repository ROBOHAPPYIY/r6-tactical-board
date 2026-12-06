'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

(async function () {
  const page = await fixture(), { engine, win } = page, cases = [];
  const copy = value => JSON.parse(JSON.stringify(value));
  const original = [0, 0, 1246.188, 700.98], updated = [0, 0, 982.635, 552.731];
  const marker = { id: 'historic', x: 100.1, y: 72.2 };
  const project = (p, a, b) => ({ id: p.id, x: p.x / a[2] * b[2], y: p.y / a[3] * b[3] });
  async function open(box, saved) {
    win.__R6_OFFLINE__.maps.villa = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + box.join(' ') + '"><g id="Floor 1"><path d="M0 0h20v20z"/></g></svg>';
    await engine.loadMap({ id: 'villa', name: 'Villa', revision: box === original ? 8 : 12, floors: [{id:1}], builtinViewBox: box }, saved);
    const view = copy(engine.getSavedView());
    assert.deepEqual(view.coordinateSpace, box);
    return view;
  }
  try {
    const legacy = { mapId:'villa', coordinateSpace:original, markers:[marker], leftFloor:1, rightFloor:1 };
    assert.notDeepEqual(project(project(marker,original,updated),updated,original), marker);
    let saved = legacy;
    for (let i=0; i<8; i++) {
      saved = await open(updated, saved);
      assert.deepEqual(saved.markers, [project(marker, original, updated)]);
      assert.deepEqual(saved.markerReference, {coordinateSpace: original, markers:[marker]});
      assert.deepEqual(copy(engine.savedMarkersForSpace(saved, original)), [marker]);
      saved = await open(original, saved);
      assert.deepEqual(saved.markers, [marker]);
    }
    cases.push('Eight full map-version round trips preserve the exact legacy red-dot coordinates even when naive reprojection would round them.');
    saved = await open(updated, saved);
    const changed = copy(saved);
    changed.markers[0].x += 3;
    const actual = await open(original, changed);
    assert.deepEqual(actual.markers, [project(changed.markers[0], updated, original)]);
    engine.clearMarkers();
    const cleared = copy(engine.getSavedView());
    assert.equal(cleared.markerReference, undefined);
    assert.deepEqual((await open(updated, cleared)).markers, []);
    cases.push('Editing or clearing the points supersedes the old reference and the active canvas remains the coordinate space exported to callers.');
    fs.writeFileSync(path.join(__dirname,'mobile-marker-reference-regression.json'), JSON.stringify({pass:true,cases},null,2));
  } finally { await page.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
