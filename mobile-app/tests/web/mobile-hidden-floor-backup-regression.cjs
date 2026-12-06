'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const web = [process.env.R6_WEB_DIR, path.join(__dirname, '../mobile-app/web'), path.join(process.cwd(), 'mobile-app/web'), path.join(__dirname, '../../web')]
  .find(dir => dir && fs.existsSync(path.join(dir, 'tactical-backup.js')));
if (!web) throw new Error('Cannot locate the production web directory; set R6_WEB_DIR.');
const dependencies = [path.join(web, '../tests'), __dirname];
const { JSDOM } = require(require.resolve('jsdom', { paths: dependencies }));
const { IDBFactory } = require(require.resolve('fake-indexeddb', { paths: dependencies }));
const output = path.resolve(process.env.R6_REPORT_DIR || __dirname, 'mobile-hidden-floor-backup-regression.json');
const clone = value => JSON.parse(JSON.stringify(value));
const box = [0, 0, 600, 300];
const drawing = (id, version = 2) => ({ version, strokes: id ? [{ id, color: '#ff00ff', width: .006, points: [[.19,.35],[.46,.8]] }] : [] });
function symbols(id, version = 2) {
  const record = { id, itemId: 'equipment-defense-camera', x: .42, y: .66, controllerSide: 'defense', size: 'medium', note: id };
  if (version === 2) record.sizeRatio = .027;
  return { version, records: id ? [record] : [] };
}
const palette = { version: 2, colors: {}, size: 'medium', sizeRatio: .027 };
const cases = [], errors = [];

function putIndexed(factory, name, storeName, entries) {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onerror = () => reject(req.error);
    req.onupgradeneeded = () => req.result.createObjectStore(storeName);
    req.onsuccess = () => {
      const db = req.result, tx = db.transaction(storeName, 'readwrite');
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onabort = () => { db.close(); reject(tx.error); };
      for (const [key, doc] of entries) tx.objectStore(storeName).put(doc, key);
    };
  });
}

async function fixture(backend) {
  const dom = new JSDOM(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), {
    url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const win = dom.window;
  try {
    const drawingEntries = [
      ['villa|floor|1',drawing('visible-ink')], ['villa|floor|-2',drawing('hidden-ink')],
      ['villa|0|-3',drawing('legacy-left',1)], ['villa|1|-3',drawing('shadowed-right',1)],
      ['villa|1|-4',drawing('legacy-right-only',1)],
      ['villa|0|2',drawing(null,1)], ['villa|1|2',drawing('shadowed-by-empty-left',1)],
      ['villa-night|floor|13',drawing('neighbor-ink')]
    ];
    const symbolEntries = [
      ['villa|floor|1',symbols('visible-symbol')], ['villa|floor|-5',symbols('hidden-v2')],
      ['villa|floor|-6',symbols('hidden-v1',1)], ['villa-night|floor|13',symbols('neighbor-symbol')]
    ];
    if (backend === 'IndexedDB') {
      win.indexedDB = new IDBFactory();
      await Promise.all([
        putIndexed(win.indexedDB,'r6calls-mobile-drawings','contexts',drawingEntries),
        putIndexed(win.indexedDB,'r6calls-mobile-annotations','records',symbolEntries)
      ]);
    } else {
      assert.equal(win.indexedDB, undefined);
      for (const [key, document] of drawingEntries) win.localStorage.setItem('r6calls.mobile.drawings.v1:' + key, JSON.stringify(document));
      const values = {};
      for (const [key, document] of symbolEntries) {
        if (document.version === 1) win.localStorage.setItem('r6calls.mobile.annotations.v1:' + key, JSON.stringify(document));
        else values[key] = document;
      }
      win.localStorage.setItem('r6calls.mobile.annotations.v2', JSON.stringify({ version: 2, values }));
    }
    const maps = ['villa','villa-night'].map(id => ({ id, name: id, revision: 8, viewBox: box, floors: [{id:1},{id:2}] }));
    win.MobileMapData = { maps, mapLayers: [] };
    win.__R6_OFFLINE__ = { maps: {} };
    for (const script of ['annotation-catalog.js','gestures.js','map-drawings.js','map-annotations.js','map-engine.js','tactical-backup.js'])
      win.eval(fs.readFileSync(path.join(web, script), 'utf8'));
    const engine = new win.MobileMapEngine({ left:win.document.getElementById('map-left'), right:win.document.getElementById('map-right') });
    let prefs = { version: 1, currentMap: 'villa-night', views: {} };
    const service = win.MobileTacticalBackup.create({
      host:win, engine, getMaps:() => maps, getPreferences:() => prefs, setPreferences:value => { prefs = clone(value); }
    });
    return { service, close() { engine.destroy(); dom.window.close(); } };
  } catch (error) { dom.window.close(); throw error; }
}

function fileFor(floor) {
  return { format:'r6calls-tactics',version:1,createdAt:'2026-12-03T00:00:00Z',maps:[{
    id:'villa',name:'Villa',revision:8,coordinateSpace:box,floors:[floor],markers:[],
    drawings:{floors:[{floor,document:drawing('from-file')}]},
    annotations:{palette:clone(palette),floors:[{floor,document:symbols('file-note')}]}
  }]};
}
function floorData(map, floor) {
  return {
    strokes:map.drawings.floors.find(row => row.floor === floor).document.strokes,
    symbols:map.annotations.floors.find(row => row.floor === floor).document.records
  };
}
function ids(records) { return records.map(record => record.id); }
async function check(backend) {
  const record = name => cases.push(backend + ' — ' + name);
  const cold = await fixture(backend);
  try {
    const firstExport = clone((await cold.service.exportData(['villa'])).maps[0]);
    assert.deepEqual([...firstExport.floors].sort((a,b)=>a-b),[-6,-5,-4,-3,-2,1,2]);
    assert.equal(floorData(firstExport,-3).strokes[0].id,'legacy-left');
    assert.equal(floorData(firstExport,-6).symbols[0].note,'hidden-v1');
    record('a fresh export finds hidden floors without a prior import preview');
  } finally { cold.close(); }
  const { service, close } = await fixture(backend);
  try {
    const incoming = fileFor(-2);
    // Reopen a real historical document before any export has populated a discovery cache.
    const preview = await service.readImport(JSON.stringify(incoming));
    assert.equal(preview.summary.floors,1); assert.equal(preview.summary.strokes,1); assert.equal(preview.summary.annotations,1);
    record('a cold readImport recognizes a locally evidenced floor omitted from the active map metadata');
    const previous = clone((await service.exportData(['villa'])).maps[0]);
    assert.deepEqual([...previous.floors].sort((a,b)=>a-b),[-6,-5,-4,-3,-2,1,2]);
    assert.deepEqual(ids(floorData(previous,-2).strokes),['hidden-ink']);
    assert.deepEqual(ids(floorData(previous,-5).symbols),['hidden-v2']);
    assert.deepEqual(ids(floorData(previous,-6).symbols),['hidden-v1']);
    assert.equal(floorData(previous,-6).symbols[0].note,'hidden-v1');
    assert(floorData(previous,-6).symbols[0].sizeRatio>0);
    record('canonical hidden ink and old/current symbol documents survive export with their data');
    assert.deepEqual(ids(floorData(previous,-3).strokes),['legacy-left']);
    assert.deepEqual(ids(floorData(previous,-4).strokes),['legacy-right-only']);
    assert.deepEqual(floorData(previous,2).strokes,[]);
    record('legacy left wins, right-only migrates, and an explicitly empty left wins over nonempty right');
    const neighbor = clone((await service.exportData(['villa-night'])).maps[0]);
    assert.deepEqual(ids(floorData(neighbor,13).strokes),['neighbor-ink']);
    assert.deepEqual(ids(floorData(neighbor,13).symbols),['neighbor-symbol']);
    assert(!previous.floors.includes(13) && !neighbor.floors.includes(-2));
    record('similarly named maps cannot introduce each other’s hidden floors or records');
    const plan = await service.planImport(incoming,'replace');
    await service.importData(incoming,'replace',plan.token);
    const changed = clone((await service.exportData(['villa'])).maps[0]);
    assert.deepEqual(changed.floors,previous.floors);
    assert.deepEqual(ids(floorData(changed,-2).strokes),['from-file']);
    assert.deepEqual(ids(floorData(changed,-2).symbols),['file-note']);
    for(const floor of previous.floors.filter(value=>value!==-2)) assert.deepEqual(floorData(changed,floor),floorData(previous,floor));
    assert.deepEqual(clone((await service.exportData(['villa-night'])).maps[0]),neighbor);
    record('a confirmed subset replace writes its hidden floor and preserves every unlisted floor and neighboring map');
    for(const floor of [13,14]) {
      const unknown = fileFor(floor);
      for(const run of [()=>service.readImport(JSON.stringify(unknown)),()=>service.planImport(unknown,'replace'),()=>service.importData(unknown,'replace')])
        await assert.rejects(run,/楼层/);
    }
    assert.deepEqual(clone((await service.exportData(['villa'])).maps[0]),changed);
    record('readImport, planImport and importData reject a neighboring map’s floor and a never-seen floor without changing state');
  } finally { close(); }
}
(async()=>{
  for (const backend of ['IndexedDB','localStorage']) {
    try { await check(backend); } catch(error) { errors.push(backend + ': ' + error.stack); }
  }
  fs.mkdirSync(path.dirname(output),{recursive:true});
  fs.writeFileSync(output,JSON.stringify({pass:!errors.length,cases,errors,scope:'Shipped HTML, map engine, drawing, symbol and backup services in JSDOM with fake-indexeddb or real JSDOM localStorage. Historical records are seeded directly in their original storage formats.'},null,2)+'\n');
  if(errors.length) { console.error(errors.join('\n')); process.exitCode=1; } else console.log('PASS '+cases.length+' checks');
})();
