'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const { runtime: pageRuntime } = require('./mobile-drawing-full-dom-regression.cjs');
const annotations = require('../mobile-app/web/map-annotations.js');
const cases = [], maps = [], drone = 'equipment-attack-drone', legacyRatio = 28 / 1280;
const oldRecord = { id: 'saved25', itemId: drone, x: .5, y: .5, owner: 'op-ash', controllerSide: 'attack', condition: 'normal', source: '', note: '', access: 'none', size: 'medium' };
const near = (a, b, label = '') => assert.ok(Math.abs(a - b) < Math.max(1, Math.abs(a), Math.abs(b)) * 1e-9, `${label}: ${a} != ${b}`);
const width = (r, index = 0) => +r.nodes()[index].querySelector('rect').getAttribute('width');
const plain = value => JSON.parse(JSON.stringify(value));
const extent = (r, snap, index = 0) => +r.win.MobileMapAnnotations.renderExport(snap, r.doc, [100, 200, 1000, 500]).querySelectorAll('.map-annotation')[index].querySelector('rect').getAttribute('width');
async function run() {
  const memory = annotations.createMemoryStore(); let r = await runtime({ store: memory }), other, page;
  try {
    let e = r.engine;
    near(e.getState().annotations.placementSizePixels, 25);
    const initial = e.getState(); e.restoreState({ ...initial, scale: 1.7, x: 0, y: 0 });
    e.chooseAnnotation(drone); e.zoom(1.2); r.tap(0, .5, .5);
    near(width(r), 25, 'first placement after saved view and zoom');
    const first = plain(e.getState().annotations.selectedRecord), firstRatio = first.sizeRatio;
    cases.push('a fresh map starts at 25 current CSS pixels even after saved-view restoration and zoom before first placement');

    e.zoom(.5); near(width(r), 12.5); near(e.getState().annotations.selectedRecord.sizePixels, 12.5); near(e.getState().annotations.placementSizePixels, 12.5);
    e.chooseAnnotation(drone); r.tap(0, .7, .7); near(width(r, 1), 12.5); near(e.getState().annotations.placementSizeRatio, firstRatio);
    cases.push('after the first placement the stored map ratio is fixed, so bodies, reported pixels and later placements scale together without resetting to 25');

    e.setAnnotationMode(true); r.tap(0, .5, .5); e.setAnnotationSizePixels(31); near(width(r), 31); near(width(r, 1), 12.5);
    e.undoAnnotation(); near(width(r), 12.5); e.redoAnnotation(); near(width(r), 31);
    e.setAnnotationPlacementSizePixels(18); e.chooseAnnotation(drone); r.tap(0, .25, .7); near(width(r, 2), 18); near(width(r), 31);
    cases.push('each existing instance keeps its own editable size, undo/redo changes only the selected instance, and an explicit future-placement size wins');

    const snap = await e.getAnnotationFloorSnapshot(1), formal = plain(snap.records), exportWidth = extent(r, snap);
    e.zoom(1.5); const later = await e.getAnnotationFloorSnapshot(1); assert.deepEqual(plain(later.records), formal); near(extent(r, later), exportWidth);
    cases.push('zoom does not rewrite record IDs, map coordinates or sizes and complete-floor export retains the same map-space symbol extent');

    await r.load('othermap'); near(e.getState().annotations.placementSizePixels, 25); e.chooseAnnotation(drone); r.tap(0, .5, .5); near(width(r), 25);
    await r.load(); near(e.getState().annotations.placementSizeRatio, snap.sizeRatio); assert.deepEqual(plain((await e.getAnnotationFloorSnapshot(1)).records), formal);
    cases.push('a different map has its own 25px initial default while returning preserves the original map custom default and instances');

    await e.flushAnnotations(); await r.close(); r = await runtime({ store: memory }); e = r.engine;
    assert.deepEqual(plain((await e.getAnnotationFloorSnapshot(1)).records), formal); near(e.getState().annotations.placementSizeRatio, snap.sizeRatio); assert.equal(e.getState().annotations.canUndo, false);
    cases.push('restart preserves explicit defaults and independent record ratios without introducing persisted undo history');

    for (const version of [1, 2]) {
      const saved = { ...oldRecord, ...(version === 2 ? { sizeRatio: .043 } : {}) };
      const store = annotations.createMemoryStore({ 'annmap|palette': { version, colors: {}, size: 'medium', ...(version === 2 ? { sizeRatio: legacyRatio, legacySizeRatio: legacyRatio } : {}) }, 'annmap|floor|1': { version, records: [saved] } });
      other = await runtime({ store }); const oe = other.engine, previous = plain((await oe.getAnnotationFloorSnapshot(1)).records[0]);
      near(previous.sizeRatio, version === 1 ? legacyRatio : .043); near(width(other), previous.sizeRatio * 800);
      oe.chooseAnnotation(drone); other.tap(0, .7, .7); near(width(other, 1), 25);
      const changed = await oe.getAnnotationFloorSnapshot(1); assert.deepEqual(plain(changed.records[0]), previous); near(store.snapshot()['annmap|palette'].legacySizeRatio, legacyRatio);
      await other.close(); other = null;
      cases.push(`old v${version} built-in medium placement defaults become 25px while saved instances and the legacy migration ratio remain unchanged`);
    }

    for (const [label, palette, expectedRatio] of [
      ['custom v2', { version: 2, colors: {}, size: 'medium', sizeRatio: .039, legacySizeRatio: legacyRatio }, .039],
      ['legacy small', { version: 1, colors: {}, size: 'small' }, 23 / 1280],
      ['legacy large', { version: 1, colors: {}, size: 'large' }, 34 / 1280]
    ]) {
      other = await runtime({ store: annotations.createMemoryStore({ 'annmap|palette': palette }) });
      near(other.engine.getState().annotations.placementSizeRatio, expectedRatio); other.engine.chooseAnnotation(drone); other.tap(0, .5, .5); near(width(other), expectedRatio * 800);
      await other.close(); other = null;
      cases.push(`${label} explicit placement default remains authoritative rather than being replaced with 25px`);
    }

    const backup = await e.exportTacticalMap({ id: 'othermap', name: 'Other Map', floors: [{ id: 1 }], builtinViewBox: [100, 200, 1000, 500] });
    const otherBefore = plain(backup.annotations);
    await e.importTacticalMap({ id: 'othermap', name: 'Other Map', floors: [{ id: 1 }], builtinViewBox: [100, 200, 1000, 500] }, backup);
    assert.deepEqual(plain((await e.exportTacticalMap({ id: 'othermap', floors: [{ id: 1 }], builtinViewBox: [100, 200, 1000, 500] })).annotations), otherBefore);
    cases.push('backup and restore retain explicit map defaults and formal instance dimensions without silently changing exported records');

    const unvisitedMeta = { id: 'unvisited25', name: 'Unvisited Map', floors: [{ id: 1 }], builtinViewBox: [100, 200, 1000, 500] };
    const unvisited = await e.exportTacticalMap(unvisitedMeta); near(unvisited.annotations.palette.sizeRatio, legacyRatio); assert.equal(unvisited.annotations.floors[0].document.records.length, 0);
    await e.importTacticalMap(unvisitedMeta, unvisited);
    r.win.__R6_OFFLINE__.maps.unvisited25 = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 200 1000 500"><g id="Floor 1"><rect x="100" y="200" width="1000" height="500" fill="gray"/></g></svg>';
    await e.loadMap(unvisitedMeta); await e.flushAnnotations(); e.restoreState({ ...e.getState(), scale: 2.3, x: 0, y: 0 });
    e.chooseAnnotation(drone); r.tap(0, .5, .5); near(width(r), 25);
    cases.push('backing up an unvisited map does not capture another map viewport; its restored untouched default is calibrated only when first placed');

    page = await pageRuntime();
    const nativeRect = page.win.HTMLElement.prototype.getBoundingClientRect;
    page.win.HTMLElement.prototype.getBoundingClientRect = function () {
      const rect = nativeRect.call(this);
      if ((this.id === 'map-left' || this.id === 'map-right') && page.byId('app').classList.contains('annotations-panel-open')) return { ...rect, width: Math.max(100, rect.width - 620) };
      return rect;
    };
    for (const meta of page.win.MobileMapData.maps.slice()) {
      await page.choose(meta.id); await page.engine.flushAnnotations(); await page.engine.flushDrawings(); const pe = page.engine;
      pe.fit(); pe.restoreState({ ...pe.getState(), scale: 1.2 + maps.length % 4 * .2, x: 0, y: 0 });
      page.click('marker-button');
      page.doc.querySelector('#annotation-tabs [data-category="equipment"]').click(); page.doc.querySelector('#annotation-sides [data-side="attack"]').click();
      const beforePanelRect = page.byId('map-left').getBoundingClientRect();
      page.doc.querySelector('#annotation-items [data-item-id="' + drone + '"]').click(); assert.equal(page.byId('annotations-panel').hidden, true);
      const rect = page.byId('map-left').getBoundingClientRect(); assert(rect.width > beforePanelRect.width);
      page.stroke('left', [[rect.left + rect.width / 2, rect.top + rect.height / 2]]);
      const selected = pe.getState().annotations.selectedRecord; assert(selected); near(selected.sizePixels, 25, meta.id);
      const node = page.byId('map-left').querySelector('.map-annotation[data-annotation-id="' + selected.id + '"]');
      assert(node); near(+node.querySelector('rect').getAttribute('width'), 25, meta.id + ' rendered body');
      pe.zoom(.5); near(pe.getState().annotations.selectedRecord.sizePixels, 12.5); near(+node.querySelector('rect').getAttribute('width'), 12.5);
      maps.push({ id: meta.id, pass: true, initialPixels: 25, halfZoomPixels: 12.5 }); cases.push('bundled real map ' + meta.id + ': first icon is 25px after library closes and saved view is restored, then follows zoom');
      if (global.gc) global.gc();
    }
    assert.equal(maps.length, 29); assert.deepEqual(page.errors, []);
    const manifest = fs.readFileSync(path.join(__dirname, '../mobile-app/android/AndroidManifest.xml'), 'utf8'); assert.match(manifest, /android:versionCode="134"/); assert.match(manifest, /android:versionName="2\.0\.0"/);
    cases.push('the default-size behavior is exercised on the 2.0.0 / code 134 release');
    const code = manifest.match(/android:versionCode="(\d+)"/)[1];
    const readme = fs.readFileSync(path.join(__dirname, '../mobile-app/README.md'), 'utf8');
    const version = manifest.match(/android:versionName="([^"]+)"/)[1];
    assert.ok(readme.includes('releases/download/v' + version + '/R6-Tactical-' + version + '.apk'));
    assert.ok(readme.includes(version + ' / code ' + code));
    cases.push('the installation link in the player guide points to the APK with the current manifest version code');
    const report = { pass: true, cases, maps, scope: 'Shipped engine, annotation core, complete app and all 29 bundled SVG maps in Node/JSDOM; IndexedDB and panel geometry are simulated. No browser, Android device, physical-pixel density or gallery acceptance claim.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-default-icon-25px-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify({ pass: true, cases: cases.length, maps: maps.length }));
  } finally { if (page) { page.engine.destroy(); page.win.close(); } if (other) await other.close(); await r.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
