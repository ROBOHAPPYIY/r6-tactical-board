'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const key = 'r6calls.mobile.v1';
const cases = [];
const plain = value => JSON.parse(JSON.stringify(value));

async function until(check) {
  const deadline = Date.now() + 8000;
  while (!check()) {
    if (Date.now() >= deadline) throw Error('Timed out waiting for ' + check);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function choose(r, id) {
  r.click('map-switch');
  const query = r.byId('map-search');
  query.value = id;
  query.dispatchEvent(new r.win.Event('input', { bubbles: true }));
  r.doc.querySelector('.map-card img[src="img/thumbnails/' + id + '.webp"]').closest('button').click();
  try {
    await until(() => r.byId('map-message').hidden && r.engine.getState().mapId === id && r.engine.getState().drawing.ready);
  } catch (error) {
    throw Error(id + ': ' + r.byId('message-detail').textContent + '; ' + JSON.stringify(r.engine.getState().drawing), {cause:error});
  }
}

function setRight(r, floor) {
  const control = r.byId('right-floor');
  control.value = String(floor);
  control.dispatchEvent(new r.win.Event('change', { bubbles: true }));
}

async function floorEditingAndSeed() {
  const r = await fixture();
  const e = r.engine;
  try {
    assert.equal(e.getState().mapId, 'bank');
    assert.equal(JSON.parse(r.win.localStorage.getItem(key)).currentMap, 'bank');
    cases.push('A new installation opens Bank and creates a readable v1 preference record.');
    e.setDrawingMode('pen'); e.setDrawingShape('triangle');
    const left = r.byId('map-left'), svg = left.querySelector('.mobile-map-svg');
    r.stroke(0, [[.44, .44]]);
    r.doc.querySelector('.floor-chip[aria-pressed="true"]').click();
    assert.equal(left.querySelector('.mobile-map-svg'), svg);
    assert.equal(e.getState().drawing.shapePending, true);
    r.stroke(0, [[.56, .44]]); r.stroke(0, [[.50, .56]]);
    assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 1);
    cases.push('The selected floor chip keeps the original base SVG and the first vertex; two further taps commit the triangle.');

    r.click('compare-button');
    await r.orient(true);
    e.setDrawingMode('pen'); e.setDrawingShape('triangle');
    const retained = [...left.children], right = r.byId('map-right').querySelector('.mobile-map-svg');
    r.stroke(0, [[.44, .44]]);
    setRight(r, 0);
    await r.settle();
    assert.deepEqual([...left.children], retained);
    assert.notEqual(r.byId('map-right').querySelector('.mobile-map-svg'), right);
    assert.equal(e.getState().drawing.shapePending, true);
    r.stroke(0, [[.56, .44]]);
    setRight(r, 1);
    await r.settle();
    assert.equal(e.getState().drawing.shapePending, true, 'upper draft survives the same-floor badge resize');
    r.stroke(0, [[.50, .56]]);
    assert.equal((await e.getDrawingFloorSnapshot(1)).strokes.length, 2);
    r.stroke(0, [[.45, .45]]);
    e.setFloors(2, 1);
    assert.equal(e.getState().drawing.shapePending, false);
    cases.push('Switching the lower pane retains every upper layer and both pending vertices, including when matching floors; switching the draft’s own floor cancels it.');

    setRight(r, 0); e.setDrawingMode('off'); e.chooseAnnotation('structure-reinforce');
    r.stroke(0, [[.36, .5]]);
    assert.equal(e.getState().annotations.pendingStructure, true);
    setRight(r, 1);
    assert.equal(e.getState().annotations.pendingStructure, true);
    r.stroke(0, [[.56, .5]]);
    assert.equal((await e.getAnnotationFloorSnapshot(2)).records.length, 1);
    cases.push('A two-point reinforcement on the upper pane keeps its first endpoint when the lower floor changes.');

    e.setMarkerMode(true); r.stroke(0, [[.47, .48]]); e.setMarkerMode(false);
    await choose(r, 'house');
    e.setMarkerMode(true); r.stroke(0, [[.48, .49]]); e.setMarkerMode(false);
    e.setSplit(false); e.setFloors(2, 1); e.setLayers({labels:false}); e.setAngle(31); e.zoom(1.3);
    r.win.mobileApp.saveState();
    const seed = r.win.localStorage.getItem(key);
    assert.equal(JSON.parse(seed).views.bank.markers.length, 1);
    assert.equal(JSON.parse(seed).views.house.markers.length, 1);
    assert.deepEqual(r.errors, []);
    return seed;
  } finally { await r.close(); }
}

async function startup(seed, repeated) {
  let reads = 0, writes = [], protection, inserts = [], allowRead = !repeated;
  const expected = JSON.parse(seed);
  const r = await fixture({
    storage: { [key]:seed },
    configureHost(win) {
      const storage = win.Storage.prototype, get = storage.getItem, set = storage.setItem;
      storage.getItem = function (name) {
        if (name === key && (++reads === 1 || !allowRead)) throw Error('temporary read failure');
        return get.call(this, name);
      };
      storage.setItem = function (name, value) {
        if (name === key) writes.push(JSON.parse(value));
        return set.call(this, name, value);
      };
      const append = win.Node.prototype.appendChild;
      win.Node.prototype.appendChild = function (node) {
        if (node.classList?.contains('mobile-map-svg')) inserts.push(this.id);
        return append.call(this, node);
      };
      if (repeated) {
        const timer = win.setInterval(() => {
          const retry = win.document.getElementById('retry-map');
          if (!win.mobileApp || retry.hidden || !win.document.getElementById('message-detail').textContent.includes('红点')) return;
          win.clearInterval(timer);
          win.mobileApp.onAppLeave();
          protection = { written:writes.length, raw:get.call(win.localStorage, key), saved:win.mobileApp.saveState() };
          allowRead = true; retry.click();
        }, 15);
      }
    }
  });
  try {
    const state = r.engine.getState();
    const stored = JSON.parse(r.win.localStorage.getItem(key));
    for (const actual of [state, stored.views.house]) {
      for (const field of ['mapId','leftFloor','rightFloor','angle','scale','x','y','split','layers','markers']) {
        assert.deepEqual(plain(actual[field]), expected.views.house[field], field);
      }
    }
    assert.equal(stored.currentMap, 'house');
    assert.ok(writes.length);
    for (const written of writes) {
      assert.deepEqual(written.views.bank, expected.views.bank);
      assert.deepEqual(written.views.house.markers, expected.views.house.markers);
    }
    assert.deepEqual(inserts, ['map-left']);
    if (repeated) assert.deepEqual(protection, { written:0, raw:seed, saved:false });
    cases.push(repeated
      ? 'Persistent read failure blocks autosave and background writes; explicit retry restores both maps and the original view.'
      : 'One failed startup read recovers without writing defaults; the saved nondefault floor, layers, camera and markers render in one base SVG.');
  } finally { await r.close(); }
}

async function backupFlow() {
  let denyWrites = false, chunks = [], saved, session, saveCalls = 0, preferenceWrites = 0;
  const reply = value => JSON.stringify({ok:true, ...value});
  const r = await fixture({configureHost(win) {
    const set = win.Storage.prototype.setItem;
    win.Storage.prototype.setItem = function (name, value) {
      if (name === key && denyWrites) { preferenceWrites++; throw Error('quota'); }
      return set.call(this, name, value);
    };
    win.NativeTacticalBackup = {
      beginSave() { saveCalls++; chunks = []; session = 'write'; return reply({session}); },
      append(_id, index, data) { chunks[index] = Buffer.from(data, 'base64'); return reply({}); },
      commit() { saved = Buffer.concat(chunks); return reply({}); },
      beginOpen() { session = 'read'; return reply({session}); },
      read(_id, offset, amount) { return reply({offset, data:saved.subarray(offset, offset + amount).toString('base64')}); },
      status() { return reply(session === 'write' ? {state:'saved'} : {state:'ready',bytes:saved.length}); },
      cancel() { return reply({}); }
    };
  }});
  try {
    const e = r.engine, n = r.byId;
    e.setDrawingMode('pen'); r.stroke(0, [[.42,.45],[.47,.47]]); e.setDrawingMode('off');
    const original = plain((await e.getDrawingFloorSnapshot(1)).strokes);
    assert.equal(original.length, 1);
    denyWrites = true;
    e.setMarkerMode(true); r.stroke(0, [[.55,.53]]); e.setMarkerMode(false);
    const markers = plain(e.getState().markers);
    assert.equal(markers.length, 1);
    assert.equal(r.win.mobileApp.saveState(), false);
    assert.ok(preferenceWrites);
    r.click('backup-entry');
    await until(() => n('backup-map-list').querySelector('input:checked'));
    r.click('backup-save');
    await until(() => !n('backup-save').disabled && n('backup-status').textContent.includes('已保存'));
    const map = JSON.parse(saved).maps[0];
    assert.equal(saveCalls, 1);
    assert.deepEqual(map.drawings.floors.find(f => f.floor === 1).document.strokes, original);
    assert.deepEqual(map.markers, markers);
    assert.deepEqual(JSON.parse(r.win.localStorage.getItem(key)).views.bank.markers, []);
    assert.match(n('backup-status').textContent, /暂存内存/);
    r.click('backup-open-file');
    await until(() => !n('backup-open-file').disabled);
    assert.equal(n('backup-apply').disabled, true);
    assert.match(n('backup-status').textContent, /未成功保存/);
    cases.push('A preference quota error leaves the saved ink and in-memory red point exportable through the file picker, while restore still requires a writable rollback snapshot.');
    denyWrites = false;
    r.click('backup-open-file');
    await until(() => !n('backup-apply').disabled);
    assert.match(n('backup-preview').textContent, /银行/);
    r.click('backup-close');
    await choose(r, 'house'); r.click('backup-entry');
    await until(() => n('backup-map-list').querySelector('input:checked')?.value === 'house');
    assert.equal(n('backup-preview').textContent, '');
    assert.equal(n('backup-apply').disabled, true);
    r.click('backup-apply');
    assert.equal(e.getState().markers.length, 0);
    cases.push('Closing a Bank recovery preview and reopening on House selects House for export, clears the file and disables confirmation.');
    assert.deepEqual(r.errors, []);
  } finally { denyWrites = false; await r.close(); }
}

async function run() {
  const seed = await floorEditingAndSeed();
  await startup(seed, false); await startup(seed, true);
  await backupFlow();
  const report = {pass:true, cases, scope:'Production app, engine, bundled Bank/House, JSDOM and fake IndexedDB; controlled storage faults and native file bridge.'};
  fs.writeFileSync(path.join(__dirname, 'mobile-handoff-regression.json'), JSON.stringify(report, null, 2));
  console.log(cases);
}
run().catch(error => { console.error(error); process.exitCode = 1; });
