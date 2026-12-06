'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { IDBFactory, forceCloseDatabase } = require('fake-indexeddb');
const { runtime } = require('./mobile-drawing-full-dom-regression.cjs');
const { create: createBackup } = require('../mobile-app/web/tactical-backup.js');

const BANK = 'bank', FLOOR = 1;
const STORAGE = 'r6calls.mobile.v1';
const fixtureState = { [STORAGE]: JSON.stringify({ version: 1, currentMap: BANK, views: {} }) };
const cases = [], failures = [];

function instrumentedStorage(silent) {
  const disk = new IDBFactory(), connections = new Map(), opens = new Map();
  return {
    opens,
    factory: {
      open(name, version) {
        const request = disk.open(name, version);
        request.addEventListener('success', () => {
          connections.set(name, request.result);
          opens.set(name, (opens.get(name) || 0) + 1);
        });
        return request;
      }
    },
    async interrupt(name) {
      const connection = connections.get(name);
      assert(connection, 'Store was not opened: ' + name);
      if (silent) {
        connection.close();
        return;
      }
      const closed = new Promise(resolve => connection.addEventListener('close', resolve, { once: true }));
      forceCloseDatabase(connection);
      await closed;
    },
    async record(database, table, key) {
      return new Promise((resolve, reject) => {
        const request = disk.open(database, 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(table, 'readonly');
          const operation = tx.objectStore(table).get(key);
          tx.oncomplete = () => { db.close(); resolve(operation.result); };
          tx.onabort = () => { db.close(); reject(tx.error); };
        };
      });
    }
  };
}

async function test(name, run, silent) {
  const storage = instrumentedStorage(silent);
  const app = await runtime(fixtureState, { indexedDB: storage.factory });
  try {
    app.engine.setFloors(FLOOR, 2);
    await app.ready(0);
    await app.until(() => app.engine.getState().annotations.ready);
    await run(app, storage);
    cases.push(name);
  } catch (error) {
    failures.push({ name, message: error.message });
  } finally { app.engine.destroy(); app.win.close(); }
}
async function testRecovery(silent) {
  const run = (name, body) => test((silent ? 'Silent close: ' : 'Reported close: ') + name, body, silent);
  await run('Drawing storage reopens and preserves existing and new strokes without restarting.', async (app, storage) => {
    const { engine } = app, db = 'r6calls-mobile-drawings';
    engine.setDrawingMode('pen');
    app.stroke('left', [[170,145],[195,165]]);
    await engine.flushDrawings();
    const before = await storage.record(db,'contexts','bank|floor|1');
    assert.equal(before.strokes.length,1);
    await storage.interrupt(db);
    app.stroke('left', [[215,145],[245,175]]);
    await engine.retryPendingSaves();
    assert.equal(engine.getPendingSaves().length,0);
    const after = await storage.record(db,'contexts','bank|floor|1');
    assert.equal(after.strokes.length,2);
    assert.deepEqual(after.strokes[0],before.strokes[0]);
    assert.equal(storage.opens.get(db),2);
  });
  await run('Annotation storage reopens and preserves both icon placements and their IDs.', async (app, storage) => {
    const { engine, win } = app, db = 'r6calls-mobile-annotations';
    const icon = win.MobileAnnotationCatalog.items.find(item => item.kind === 'equipment');
    engine.chooseAnnotation(icon.id);
    app.stroke('left',[[180,164]]);
    engine.setAnnotationMode(false);
    await engine.flushAnnotations();
    const before = await storage.record(db,'records','bank|floor|1');
    assert.equal(before.records.length,1);
    await storage.interrupt(db);
    engine.chooseAnnotation(icon.id);
    app.stroke('left',[[250,181]]);
    engine.setAnnotationMode(false);
    await engine.retryPendingSaves();
    assert.equal(engine.getPendingSaves().length,0);
    const after = await storage.record(db,'records','bank|floor|1');
    assert.equal(after.records.length,2);
    assert.deepEqual(after.records[0],before.records[0]);
    assert.equal(storage.opens.get(db),2);
  });
  await run('A reopened journal supports a real backup overwrite and clears its protection entry on commit.', async (app, storage) => {
    const {engine,win} = app, db = 'r6calls-mobile-backup-recovery';
    let prefs = {version:1,currentMap:BANK,views:{}};
    const backup = createBackup({host:win,engine,getMaps:()=>win.MobileMapData.maps,getPreferences:()=>prefs,setPreferences:value=>{prefs=value;}});
    assert.equal(await backup.recover(),false);
    engine.setDrawingMode('pen');
    app.stroke('left',[[180,145],[215,168]]);
    engine.setDrawingMode('off');
    const saved = await backup.exportData([BANK]);
    const connectionsBefore = storage.opens.get(db);
    await storage.interrupt(db);
    const empty = JSON.parse(JSON.stringify(saved));
    empty.maps[0].drawings.floors.forEach(row => row.document.strokes = []);
    await backup.importData(empty,'replace');
    await backup.importData(saved,'replace');
    const restored = await backup.exportData([BANK]);
    assert.deepEqual(restored.maps,saved.maps);
    assert.equal(await storage.record(db,'recovery','restore'),undefined);
    assert.equal(backup.needsRecovery(),false);
    assert.equal(storage.opens.get(db),connectionsBefore+1);
  });
}

(async () => {
  await testRecovery(false);
  await testRecovery(true);
  const report = {pass: failures.length===0,cases,failures,scope:'Real app drawing, annotation, and backup paths on fault-injected fake IndexedDB in JSDOM.'};
  const output=process.argv[2] || path.join(__dirname,'mobile-storage-reconnect-regression.json');
  fs.writeFileSync(output,JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
  if(failures.length) process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
