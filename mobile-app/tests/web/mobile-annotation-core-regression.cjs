const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const web = path.join(__dirname, '../mobile-app/web');
const api = require(path.join(web, 'map-annotations.js'));
const drawingApi = require(path.join(web, 'map-drawings.js'));
const cases = [];
const metas = [{ id: 'annmap', name: 'Annotation Map' }, { id: 'othermap', name: 'Other Map' }];
const box = [100, 200, 1000, 500];
const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 200 1000 500"><rect width="1000" height="500" x="100" y="200" fill="gray"/><g id="Floor 1"><text>One</text></g><g id="Floor 2"><text>Two</text></g><g id="Floor 3"><text>Three</text></g></svg>';
async function runtime(options = {}) {
  const dom = new JSDOM('<main id="stage"><section><div id="left"></div></section><section><div id="right"></div></section></main>', { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, doc = win.document, left = doc.getElementById('left'), right = doc.getElementById('right'), stage = doc.getElementById('stage');
  win.indexedDB = options.factory || new IDBFactory();
  const rects = [{ left: 0, top: 0, width: 800, height: 400 }, { left: 400, top: 0, width: 400, height: 400 }];
  left.getBoundingClientRect = () => ({ ...rects[0] }); right.getBoundingClientRect = () => ({ ...rects[1] }); stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 400 });
  win.MobileMapData = { maps: metas, mapLayers: [] }; win.__R6_OFFLINE__ = { maps: {} };
  for (const name of ['annotation-catalog.js', 'gestures.js', 'map-drawings.js', 'map-annotations.js', 'map-engine.js']) win.eval(fs.readFileSync(path.join(web, name), 'utf8'));
  const engine = new win.MobileMapEngine({ left, right, annotationStore: options.store, drawingStore: options.drawingStore, onChange: state => { rects[0].width = state.split ? 400 : 800; } });
  async function load(id = 'annmap') { win.__R6_OFFLINE__.maps[id] = source; await engine.loadMap(metas.find(meta => meta.id === id)); await engine.flushAnnotations(); await engine.flushDrawings(); }
  let pointer = 0;
  function screen(side, x, y) { const state = engine.getState(), rect = rects[side], scale = +left.querySelector('.mobile-map-svg').style.transform.match(/scale\(([^)]+)\)/)[1], a = state.angle * Math.PI / 180, dx = (x - .5) * box[2], dy = (y - .5) * box[3]; return [rect.left + rect.width / 2 + state.x + (dx * Math.cos(a) - dy * Math.sin(a)) * scale, rect.top + rect.height / 2 + state.y + (dx * Math.sin(a) + dy * Math.cos(a)) * scale]; }
  function fire(target, name, id, point) { const event = new win.Event(name, { bubbles: true, cancelable: true }); Object.assign(event, { pointerId: id, pointerType: 'touch', button: 0, clientX: point[0], clientY: point[1] }); target.dispatchEvent(event); }
  function gesture(side, points) { const id = ++pointer; fire(side ? right : left, 'pointerdown', id, screen(side, ...points[0])); for (const point of points.slice(1)) fire(stage, 'pointermove', id, screen(side, ...point)); fire(stage, 'pointerup', id, screen(side, ...points.at(-1))); }
  function tap(side, x, y) { gesture(side, [[x, y]]); }
  function nodes(side = 0) { return [...(side ? right : left).querySelectorAll('.map-annotation')]; }
  async function close() { await engine.flushAnnotations().catch(() => {}); engine.destroy(); await new Promise(resolve => setImmediate(resolve)); win.close(); }
  try { await load(); } catch (error) { if (!options.allowError) { await close(); throw error; } }
  return { win, doc, left, right, stage, engine, screen, fire, gesture, tap, nodes, load, close };
}
async function run() {
  const factory = new IDBFactory(); let r = await runtime({ factory }), other;
  try {
    let { engine } = r; const drone = 'equipment-attack-drone';
    engine.setSplit(true); engine.setFloors(1, 1); await engine.flushAnnotations();
    engine.chooseAnnotation(drone, { owner: 'op-brava' }); r.tap(1, .4, .4);
    assert.equal(r.nodes(0).length, 1); assert.equal(r.nodes(1).length, 1); assert.equal(engine.getState().annotations.mode, 'edit');
    assert.equal(engine.getState().annotations.pane, 1); const id = engine.getState().annotations.selectedRecord.id;
    assert.equal(engine.getState().x, 0); assert.equal(engine.getState().y, 0);
    cases.push('one tap places one real offline catalog item; identical-floor panes share one record while placement and selected pane remain unambiguous');

    const originalColor = engine.getState().annotations.ownerColors['op-brava'];
    engine.updateAnnotation({ controllerSide: 'defense', condition: 'jammed', source: 'Mozzie', note: 'captured scouting drone', access: 'attack' });
    assert.equal(engine.getState().annotations.selectedRecord.owner, 'op-brava'); assert.equal(engine.getState().annotations.ownerColors['op-brava'], originalColor);
    assert.equal(r.nodes(0)[0].querySelectorAll('text')[1].textContent, '↔'); assert.equal(r.nodes(1)[0].textContent.includes('守'), true);
    engine.undoAnnotation(); assert.equal(engine.getState().annotations.selectedRecord.controllerSide, 'attack'); engine.redoAnnotation(); assert.equal(engine.getState().annotations.selectedRecord.condition, 'jammed');
    engine.updateAnnotation({ controllerSide: 'original' }); assert.equal(engine.getState().annotations.selectedRecord.controllerSide, 'attack'); assert.equal(engine.getState().annotations.selectedRecord.condition, 'jammed');
    engine.setAnnotationOwnerColor('op-brava', '#123abc'); assert.equal(r.nodes(0)[0].querySelector('rect').getAttribute('stroke'), '#123abc');
    cases.push('owner colors stay independent of takeover, condition and access; attribute changes undo and redo, restore-original changes only control, and recoloring updates both panes');

    engine.setAnnotationContinuous(true); engine.chooseAnnotation(drone); r.tap(0, .75, .7); r.tap(1, .7, .2); assert.equal(r.nodes(0).length, 3); assert.equal(engine.getState().annotations.mode, 'place'); assert.equal(engine.getState().annotations.selectedRecord.owner, 'op-brava');
    engine.setAnnotationMode(true); r.gesture(1, [[.4, .4], [.5, .5]]); let moved = engine.getState().annotations.selectedRecord; assert.equal(moved.id, id); assert.ok(Math.abs(moved.x - .5) < 1e-6); assert.ok(Math.abs(moved.y - .5) < 1e-6);
    assert.equal(engine.getState().x, 0); const x = engine.getState().x; r.gesture(0, [[.15, .75], [.2, .75]]); assert.notEqual(engine.getState().x, x); engine.fit();
    cases.push('continuous placement retains per-side owner preference; selected icons drag without map movement and blank-space drags still pan');

    engine.setAnnotationMode(true); r.tap(0, .5, .5); engine.deleteAnnotation(); assert.equal(r.nodes(0).length, 2); assert.equal(r.nodes(1).length, 2); engine.undoAnnotation(); assert.equal(r.nodes(1).length, 3); engine.redoAnnotation(); assert.equal(r.nodes(1).length, 2);
    engine.setFloors(2, 1); await engine.flushAnnotations(); assert.equal(r.nodes(0).length, 0); assert.equal(r.nodes(1).length, 2); engine.swapFloors(); assert.equal(r.nodes(0).length, 2); assert.equal(r.nodes(1).length, 0);
    cases.push('delete, undo and redo synchronize same-floor views; different floors stay independent and switching view positions follows floor identity');

    engine.setFloors(3, 1); await engine.flushAnnotations(); engine.setAnnotationContinuous(false); engine.chooseAnnotation('structure-reinforce'); r.tap(0, .25, .4); assert.equal(engine.getState().annotations.pendingStructure, true); assert.equal(r.nodes(0).length, 0);
    const a = r.screen(0, .3, .3), b = r.screen(0, .7, .6); r.fire(r.left, 'pointerdown', 1001, a); r.fire(r.left, 'pointerdown', 1002, b); assert.equal(engine.getState().annotations.pendingStructure, false); r.fire(r.stage, 'pointermove', 1002, [b[0] + 20, b[1] + 10]); r.fire(r.stage, 'pointerup', 1002, [b[0] + 20, b[1] + 10]); r.fire(r.stage, 'pointerup', 1001, a); assert.equal(r.nodes(0).length, 0); engine.fit();
    engine.chooseAnnotation('structure-reinforce'); r.tap(0, .25, .4); r.tap(0, .65, .4); assert.equal(r.nodes(0).length, 1); const structure = engine.getState().annotations.selectedRecord; assert.equal(structure.x2, .65); assert.equal(r.nodes(0)[0].querySelectorAll('.map-annotation-handle').length, 2);
    r.gesture(0, [[.65, .4], [.7, .55]]); const edited = engine.getState().annotations.selectedRecord; assert.ok(Math.abs(edited.x2 - .7) < 1e-6); assert.ok(Math.abs(edited.y2 - .55) < 1e-6);
    engine.setAnnotationMode(true); const thickness = +r.nodes(0)[0].querySelector('rect').getAttribute('height'); engine.zoom(2); assert.equal(+r.nodes(0)[0].querySelector('rect').getAttribute('height'), thickness * 2); engine.setAngle(45); assert.match(r.nodes(0)[0].querySelector('g').getAttribute('transform'), /rotate\(/); engine.fit();
    cases.push('reinforced walls use two map endpoints, cancel unfinished placement on two fingers, support endpoint editing and scale exactly with map geometry');

    engine.setFloors(1, 1); await engine.flushAnnotations(); engine.fit(); const baseWidth = +r.nodes(0)[0].querySelector('rect').getAttribute('width'); engine.zoom(10); let width = +r.nodes(0)[0].querySelector('rect').getAttribute('width'); assert.ok(Math.abs(width - baseWidth * 10) < 1e-8); engine.zoom(.04); width = +r.nodes(0)[0].querySelector('rect').getAttribute('width'); assert.ok(Math.abs(width - baseWidth * .4) < 1e-8); assert.ok(width < 20); engine.fit(); engine.setAngle(35); assert.equal(r.nodes(0)[0].hasAttribute('transform'), false);
    engine.setDrawingMode('pen'); assert.equal(engine.getState().annotations.mode, 'off'); engine.setAnnotationMode(true); assert.equal(engine.getState().drawing.mode, 'off'); engine.setMarkerMode(true); assert.equal(engine.getState().annotations.mode, 'off'); engine.chooseAnnotation(drone); assert.equal(engine.getState().markerMode, false);
    cases.push('point graphics scale strictly with map geometry below 20 and above 40 CSS pixels while staying upright; annotation, marker and drawing edit modes are exclusive');

    const before = JSON.stringify(engine.getState()); const snapshot = await engine.getAnnotationFloorSnapshot(3); assert.equal(snapshot.records.length, 1); assert.equal(JSON.stringify(engine.getState()), before); const svg = engine.configureFloorSvg(3); assert.equal(svg.querySelector('[id="export-Floor 1"]'), null); assert.ok(svg.querySelector('[id="export-Floor 3"]')); assert.equal(svg.hasAttribute('style'), false);
    const exported = r.win.MobileMapAnnotations.renderExport(snapshot, r.doc, box, { referenceWidth: 1280 }); assert.equal(exported.querySelectorAll('.map-annotation').length, 1); assert.equal(exported.querySelectorAll('.map-annotation-handle').length, 0); assert.equal(+exported.querySelector('rect').getAttribute('height'), 6);
    const pointSnapshot = await engine.getAnnotationFloorSnapshot(1); const pointExport = r.win.MobileMapAnnotations.renderExport(pointSnapshot, r.doc, box, { referenceWidth: 1280 }); const savedExtent = pointSnapshot.records[0].sizeRatio * 1000; assert.equal(+pointExport.querySelector('rect').getAttribute('width'), savedExtent);
    cases.push('export reads hidden floors without changing view or selection, uses full-floor map content, omits editing handles and emits resolution-independent SVG symbols');

    const previousSizes = pointSnapshot.records.map(item => item.sizeRatio); engine.setAnnotationSize('large'); assert.equal(engine.getState().annotations.size, 'large'); const largeSnapshot = await engine.getAnnotationFloorSnapshot(1); assert.deepEqual(largeSnapshot.records.map(item => item.sizeRatio), previousSizes); assert.equal(+r.win.MobileMapAnnotations.renderExport(largeSnapshot, r.doc, box).querySelector('rect').getAttribute('width'), savedExtent); engine.setAnnotationSize('small'); assert.ok(Math.abs(+r.nodes(0)[0].querySelector('rect').getAttribute('width') - baseWidth) < 1e-8); assert.equal(engine.getState().annotations.placementSizeRatio, 23 / 1280);
    cases.push('legacy SML setters adjust the future placement default without resizing or changing exported existing instances');

    await engine.endAnnotationSession(); assert.equal(engine.getState().annotations.canUndo, false); await r.close(); r = await runtime({ factory }); engine = r.engine; engine.setSplit(true); engine.setFloors(1, 1); await engine.flushAnnotations(); assert.equal(r.nodes(0).length, 2); assert.equal(r.nodes(1).length, 2); assert.equal(engine.getState().annotations.canUndo, false); assert.equal(engine.getState().annotations.ownerColors['op-brava'], '#123abc'); assert.equal(engine.getState().annotations.size, 'small'); assert.equal('records' in engine.getState().annotations, false);
    engine.setAnnotationMode(true); r.tap(0, .75, .7); assert.ok(engine.getState().annotations.selectedRecord); await r.load('othermap'); assert.equal(r.nodes(0).length, 0); await r.load(); assert.equal(r.nodes(0).length, 2); assert.equal(engine.getState().annotations.canUndo, false); engine.clearAnnotations(); await engine.flushAnnotations(); await r.close(); r = await runtime({ factory }); assert.equal(r.nodes(0).length, 0);
    cases.push('real IndexedDB transactions restore positions and palette across restart, final deletion persists, histories do not cross app/map sessions and view summaries contain no full annotation arrays');

    const memory = api.createMemoryStore(); let fail = true; const store = { get: key => memory.get(key), put: (key, value) => fail ? Promise.reject(new Error('quota')) : memory.put(key, value) }; other = await runtime({ store }); other.engine.chooseAnnotation(drone); other.tap(0, .5, .5); await assert.rejects(other.engine.flushAnnotations(), /保存/); assert.match(other.engine.getState().annotations.error, /保存失败/); assert.equal(other.nodes().length, 1); await assert.rejects(other.engine.getAnnotationFloorSnapshot(1), /保存/); fail = false; await other.engine.flushAnnotations(); assert.equal(other.engine.getState().annotations.error, ''); assert.equal(memory.snapshot()['annmap|floor|1'].records.length, 1); await other.close(); other = null;
    cases.push('failed writes keep the visible draft and an error, block incomplete exports, and can be retried without losing the current document');

    const readStore = api.createMemoryStore({ 'annmap|floor|1': { version: 999, records: [] } }); other = await runtime({ store: readStore, allowError: true }); assert.equal(other.engine.getState().annotations.ready, false); assert.match(other.engine.getState().annotations.error, /校验失败/); await assert.rejects(other.engine.getAnnotationFloorSnapshot(1)); assert.equal(readStore.snapshot()['annmap|floor|1'].version, 999); await readStore.put('annmap|floor|1', { version: 1, records: [] }); other.engine.setAnnotationMode(true); await other.engine.flushAnnotations(); assert.equal(other.engine.getState().annotations.ready, true); await other.close(); other = null;
    cases.push('invalid saved record versions fail closed without replacing existing annotation data');

    const unrelatedStore = api.createMemoryStore({ 'annmap|floor|1': { version: 999, records: [] } });
    other = await runtime({ store: unrelatedStore, allowError: true });
    await assert.rejects(other.engine.getAnnotationFloorSnapshot(1));
    const validSameMap = await other.engine.getAnnotationFloorSnapshot(3); assert.equal(validSameMap.records.length, 0);
    other.win.__R6_OFFLINE__.maps.othermap = source; await other.engine.loadMap(metas[1]);
    const validOtherMap = await other.engine.getAnnotationFloorSnapshot(1); assert.equal(validOtherMap.mapId, 'othermap'); assert.equal(validOtherMap.records.length, 0);
    assert.equal(unrelatedStore.snapshot()['annmap|floor|1'].version, 999); await other.close(); other = null;
    cases.push('a corrupt unrelated floor or previous map cannot poison export of a healthy floor, while the corrupt target still fails and its original data stays intact');

    for (const failedKey of ['othermap|floor|1','othermap|palette']) {
      const floorKey='othermap|floor|1', paletteKey='othermap|palette';
      const record={id:'camera1',itemId:drone,controllerSide:'attack',note:'队友标注',x:.4,y:.7,sizeRatio:.03};
      const seed={ [floorKey]:{version:2,records:[record]}, [paletteKey]:{version:2,colors:{'op-doc':'#123abc'},sizeRatio:.04} };
      const saved=api.createMemoryStore(seed), reads=new Map();
      let blocked=true, writes=0;
      const store={keys:saved.keys,putBatch:entries=>{writes++;return saved.putBatch(entries);},get:async id=>{
        reads.set(id,(reads.get(id)||0)+1);
        if(id===failedKey && blocked)throw Error('temporarily unavailable');
        return saved.get(id);
      }};
      other=await runtime({store});
      const meta={id:'othermap',revision:1,viewBox:box,floors:[{id:1}]};
      const capture=()=>other.engine.exportTacticalMap(meta);
      await assert.rejects(capture());
      await assert.rejects(capture());
      assert.equal(reads.get(failedKey),2);
      assert.equal(other.engine.getState().mapId,'annmap');
      blocked=false;
      const [a,b]=await Promise.all([capture(),capture()]);
      assert.deepEqual(a,b);
      assert.equal(a.annotations.floors[0].document.records[0].note,'队友标注');
      assert.equal(a.annotations.palette.colors['op-doc'],'#123abc');
      assert.equal(reads.get(failedKey),3);
      assert.equal(reads.get(failedKey===floorKey?paletteKey:floorKey),1);
      assert.deepEqual(saved.snapshot(),seed);assert.equal(writes,0);
      await other.close();other=null;
    }
    cases.push('Retrying a backup rereads only the unavailable off-screen floor or palette. Concurrent retries share the read, and persistent failure leaves the store untouched.');

    const paletteKey='annmap|palette', seedPalette={version:2,colors:{'op-doc':'#123abc'},size:'small',sizeRatio:.03};
    const paletteMemory=api.createMemoryStore({[paletteKey]:seedPalette});
    let paletteAvailable=false,paletteReads=0;
    const paletteStore={...paletteMemory,get:async id=>{
      if(id===paletteKey){paletteReads++;if(!paletteAvailable)throw Error('temporary palette read failure');}
      return paletteMemory.get(id);
    }};
    other=await runtime({store:paletteStore,allowError:true});
    other.engine.setAnnotationPlacementSizePixels(38);
    for(let i=0;i<10;i++)other.engine.getState();
    assert.equal(paletteReads,1);
    await assert.rejects(other.engine.getAnnotationFloorSnapshot(1));
    assert.deepEqual(paletteMemory.snapshot()[paletteKey],seedPalette);
    paletteAvailable=true;
    const snap=await other.engine.getAnnotationFloorSnapshot(1);
    assert.equal(paletteReads,3);
    assert.equal(snap.ownerColors['op-doc'],'#123abc');
    assert.equal(snap.sizeRatio,paletteMemory.snapshot()[paletteKey].sizeRatio);
    assert.notEqual(snap.sizeRatio,seedPalette.sizeRatio);
    assert(Math.abs(other.engine.getState().annotations.placementSizePixels-38)<1e-8);
    await other.close();other=null;
    cases.push('A floor image export retries a failed palette without reopening the app, preserving its owner colors and the pending player placement size.');

    const queuedMemory = api.createMemoryStore(); let release, didDelay = false;
    const delayedStore = { get: id => queuedMemory.get(id), put: async (id, value) => { if (id === 'annmap|floor|1' && !didDelay) { didDelay = true; await new Promise(resolve => release = resolve); } await queuedMemory.put(id, value); } };
    other = await runtime({ store: delayedStore }); other.engine.chooseAnnotation(drone); other.tap(0, .5, .5); other.engine.updateAnnotation({ condition: 'jammed' }); other.engine.updateAnnotation({ controllerSide: 'defense' }); await new Promise(resolve => setImmediate(resolve)); assert.ok(release); release(); await other.engine.flushAnnotations(); const finalQueued = queuedMemory.snapshot()['annmap|floor|1'].records[0]; assert.equal(finalQueued.condition, 'jammed'); assert.equal(finalQueued.controllerSide, 'defense'); await other.close(); other = null;
    cases.push('serialized writes retain the newest control and condition when earlier saves finish late, preventing old annotations from overwriting later edits');

    const inkStore = drawingApi.createMemoryStore({ 'annmap|floor|3': { version: 2, strokes: [{ id: 'saved3', color: '#123456', width: .004, points: [[.1, .2], [.8, .7]] }] } }); other = await runtime({ drawingStore: inkStore }); const inkBefore = JSON.stringify(other.engine.getState()), ink = await other.engine.getDrawingFloorSnapshot(3); assert.equal(ink.strokes[0].id, 'saved3'); assert.equal(JSON.stringify(other.engine.getState()), inkBefore); await other.close(); other = null;
    cases.push('drawing export loads an undisplayed floor canonical and retains normalized stroke width and points without changing current draft or view');

    const report = { pass: true, scope: 'Node/JSDOM executes shipped SVG symbol rendering, engine, gestures and fake-indexeddb transactions with stubbed geometry; no browser visual QA or Android device test', cases }; fs.writeFileSync(path.join(__dirname, 'mobile-annotation-core-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
  } finally { await r.close(); if (other) await other.close(); }
}
module.exports = { runtime };
if (require.main === module) run().catch(error => { console.error(error); process.exitCode = 1; });
