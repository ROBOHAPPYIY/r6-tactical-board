const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const web = path.join(__dirname, '../mobile-app/web');
const dom = new JSDOM(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
const win = dom.window, doc = win.document, byId = id => doc.getElementById(id), cases = [], measurements = {};
for (const name of ['annotation-catalog.js', 'annotations-ui.js']) win.eval(fs.readFileSync(path.join(web, name), 'utf8'));
const drone = win.MobileAnnotationCatalog.items.find(item => item.id === 'equipment-attack-drone');
const a = { id: 'instance-a', itemId: drone.id, owner: 'op-ash', sizePixels: 22, sizeRatio: .022, controllerSide: 'attack', condition: 'normal', note: '', source: '', access: 'none' };
let live = { mapId: 'bank', leftFloor: 1, rightFloor: 2, split: false, markerMode: false, markers: [], annotations: { mode: 'edit', ready: true, itemId: '', owner: 'op-ash', size: 'medium', sizePixels: 22, sizeRatio: .022, placementSizePixels: 32, placementSizeRatio: .032, pane: 0, continuous: false, count: 2, canUndo: true, canRedo: false, selectedRecord: a, ownerColors: { 'op-ash': '#123abc' } } };
let reads = 0, sizeWrites = 0, ui;
const copy = value => JSON.parse(JSON.stringify(value));
const engine = {
  getState() { reads++; return copy(live); },
  setAnnotationMode(value) { live.annotations.mode = value ? 'edit' : 'off'; live.annotations.selectedRecord = null; if (ui) ui.render(copy(live)); },
  setMarkerMode(value) { live.markerMode = !!value; if (ui) ui.render(copy(live)); },
  setAnnotationContinuous(value) { live.annotations.continuous = !!value; },
  setAnnotationSizePixels() { sizeWrites++; },
  setAnnotationPlacementSizePixels() { sizeWrites++; },
  resize() { if (ui) ui.render(copy(live)); }
};
ui = win.MobileAnnotationsUI.create({ engine, root: byId('app'), getMap: () => ({ floors: [{ id: 1, label: '1F' }, { id: 2, label: '2F' }] }) });
const observer = new win.MutationObserver(() => {});
observer.observe(doc.body, { attributes: true, childList: true, characterData: true, subtree: true });
const render = () => ui.render(copy(live));
function take() { return observer.takeRecords(); }
function nodes(id) { return Array.from(byId(id).children); }
function run() {
  try {
    render(); take(); reads = 0;
    for (let i = 0; i < 100; i++) render();
    measurements.identicalRenders = 100; measurements.identicalDomMutations = take().length; measurements.identicalGetStateCalls = reads;
    assert.equal(measurements.identicalDomMutations, 0); assert.equal(reads, 0);
    cases.push('100 identical state notifications perform zero DOM mutations and zero extra engine.getState clones in the annotation render path');

    ui.open(); live.annotations.selectedRecord = a; live.annotations.sizePixels = a.sizePixels; live.annotations.sizeRatio = a.sizeRatio; render();
    const cards = nodes('annotation-items'), ownerOptions = nodes('annotation-owner'), paneOptions = nodes('annotation-pane');
    assert.ok(cards.length > 10); assert.ok(ownerOptions.length > 10); take(); reads = 0;
    for (let i = 0; i < 100; i++) { live.x = i; live.y = i * 2; render(); }
    measurements.panDomMutations = take().length;
    assert.equal(measurements.panDomMutations, 0); assert.equal(reads, 0);
    assert.deepEqual(nodes('annotation-items'), cards); assert.deepEqual(nodes('annotation-owner'), ownerOptions); assert.deepEqual(nodes('annotation-pane'), paneOptions);
    cases.push('100 pan notifications leave the visible library cards and all owner/floor option nodes intact with zero annotation UI DOM mutations');

    take();
    const allowed = /^(annotation-(?:property-)?size(?:-value|-number|-decrease|-increase)?)$/;
    for (let i = 1; i <= 50; i++) {
      const factor = 1 + i / 100;
      live.annotations.placementSizePixels = 32 * factor; live.annotations.sizePixels = 22 * factor;
      live.annotations.selectedRecord = { ...a, sizePixels: 22 * factor };
      render();
    }
    const zoomChanges = take(); measurements.zoomNotifications = 50; measurements.zoomDomMutations = zoomChanges.length;
    assert.ok(zoomChanges.length > 0); assert.ok(zoomChanges.every(record => allowed.test(record.target.id) || record.target.parentElement && allowed.test(record.target.parentElement.id)), zoomChanges.map(record => record.target.id).join(','));
    assert.equal(Number(byId('annotation-size').value), 48); assert.equal(Number(byId('annotation-property-size').value), 33);
    assert.deepEqual(nodes('annotation-items'), cards); assert.deepEqual(nodes('annotation-owner'), ownerOptions); assert.equal(sizeWrites, 0);
    cases.push('50 zoom notifications update only changed pixel controls and outputs, preserving library/owner nodes and never feeding renderer values into size setters');

    ui.closePanel(); ui.openProperties();
    byId('annotation-note').value = 'keep unsaved property draft'; byId('annotation-source').value = 'draft source';
    byId('annotation-property-size-number').focus(); byId('annotation-property-size-number').value = '';
    take();
    for (let i = 0; i < 100; i++) render();
    assert.equal(take().length, 0); assert.equal(byId('annotation-property-size-number').value, '');
    assert.equal(byId('annotation-note').value, 'keep unsaved property draft'); assert.equal(byId('annotation-source').value, 'draft source');
    live.annotations.selectedRecord = { ...live.annotations.selectedRecord, sizePixels: 44 }; live.annotations.sizePixels = 44; render();
    assert.equal(byId('annotation-property-size-number').value, '44'); assert.equal(byId('annotation-note').value, 'keep unsaved property draft');
    cases.push('unchanged renders preserve focused incomplete numeric input and unsaved property drafts, while real zoom immediately refreshes visible pixel values without replacing draft fields');

    const b = { ...a, id: 'instance-b', owner: 'op-brava', sizePixels: 13.5, sizeRatio: .0135, note: 'B saved note' };
    live.annotations.selectedRecord = b; live.annotations.sizePixels = b.sizePixels; live.annotations.sizeRatio = b.sizeRatio; render();
    assert.equal(ui.isPanelOpen(), false); ui.openProperties();
    assert.equal(byId('annotation-property-size').value, '13.5'); assert.equal(byId('annotation-note').value, 'B saved note'); assert.equal(byId('annotation-property-owner').value, 'op-brava');
    live.annotations.selectedRecord = a; live.annotations.sizePixels = a.sizePixels; live.annotations.sizeRatio = a.sizeRatio; render(); ui.openProperties();
    assert.equal(byId('annotation-note').value, 'keep unsaved property draft'); assert.equal(byId('annotation-source').value, 'draft source'); assert.equal(byId('annotation-property-size').value, '22');
    cases.push('selection switches still refresh the specific icon size and owner immediately, close stale properties and restore each icon draft on reopening');

    render(); take(); byId('floor-chips').hidden = false; byId('annotation-toolbar').hidden = true; byId('app').classList.remove('annotation-editing'); take();
    render(); assert.equal(byId('floor-chips').hidden, true); assert.equal(byId('annotation-toolbar').hidden, false); assert.equal(byId('app').classList.contains('annotation-editing'), true); assert.ok(take().length > 0);
    render(); assert.equal(take().length, 0);
    cases.push('live DOM comparisons repair shared controls changed by another renderer rather than trusting stale memoized desired values');

    const report = { pass: true, cases, measurements, scope: 'Shipped annotation UI and catalog execute in Node/JSDOM against a mock engine; MutationObserver measures actual DOM writes and node identity. This is mechanism validation, not browser rendering or phone FPS measurement.' };
    fs.writeFileSync(path.join(__dirname, 'mobile-v9-ui-performance-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { observer.disconnect(); win.close(); }
}
try { run(); } catch (error) { console.error(error); process.exitCode = 1; }
