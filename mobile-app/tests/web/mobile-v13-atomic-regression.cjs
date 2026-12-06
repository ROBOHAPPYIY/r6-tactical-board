/* Independent B2 fault probes. No production module is patched on disk. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { IDBFactory, IDBObjectStore } = require('fake-indexeddb');
const api = require('../mobile-app/web/map-annotations.js');
const { runtime } = require('./mobile-annotation-core-regression.cjs');
const cases = [], details = [];
const reportPath = path.join(__dirname, 'mobile-v13-atomic-regression.json');
const scope = 'Node/JSDOM uses shipped annotation engine; default store tested using real fake-indexeddb transactions and transaction abort, controlled localStorage failures and get/put compatibility recovery. No browser, emulator, Android device or actual full-storage test.';
const floorKey = 'annmap|floor|1', paletteKey = 'annmap|palette';
const clone = value => JSON.parse(JSON.stringify(value));
function host(indexedDB, localStorage) { return { indexedDB, localStorage, setTimeout, clearTimeout }; }
function storage(seed = {}) {
  const values = clone(seed), calls = [];
  let reject = false;
  return {
    getItem: key => Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null,
    setItem(key, value) { calls.push(key); if (reject) throw Error('injected localStorage quota'); values[key] = String(value); },
    snapshot: () => clone(values), calls, fail(value) { reject = value; }
  };
}
function documents(revision) { return [{ key: floorKey, value: { revision, condition: revision ? 'destroyed' : 'normal' } }, { key: paletteKey, value: { revision, color: revision ? '#112233' : '#ffd54f' } }]; }
async function readPair(store) { return Promise.all([store.get(floorKey), store.get(paletteKey)]); }
async function eqPair(store, revision) { assert.deepEqual(await readPair(store), documents(revision).map(item => item.value)); }
function injectIDB(hook) {
  const original = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function(value, key) {
    if (this.transaction.db.name === 'r6calls-mobile-annotations') return hook.call(this, original, value, key);
    return original.call(this, value, key);
  };
  return () => { IDBObjectStore.prototype.put = original; };
}
async function test(name, callback) {
  const started = Date.now();
  try { await callback(); }
  catch (error) { details.push({ name, pass: false, elapsedMs: Date.now() - started, error: error.stack || String(error) }); throw error; }
  cases.push(name); details.push({ name, pass: true, elapsedMs: Date.now() - started });
}
async function directIDB() {
  for (const reverse of [false, true]) {
    await test(`real IndexedDB: synchronous second put failure rolls back ${reverse ? 'palette-first' : 'floor-first'} batch and retry survives restart`, async () => {
      const factory = new IDBFactory(), h = host(factory); let store = api.createStore(h);
      await store.putBatch(documents(0));
      const entries = reverse ? documents(1).reverse() : documents(1), txs = new Set(); let calls = 0;
      let restore = injectIDB(function(original, value, key) {
        txs.add(this.transaction); if (++calls === 2) throw new DOMException('injected clone failure', 'DataCloneError');
        return original.call(this, value, key);
      });
      try { await assert.rejects(store.putBatch(entries)); } finally { restore(); }
      assert.equal(calls, 2); assert.equal(txs.size, 1, 'both keys must share a transaction');
      await eqPair(store, 0); store.close(); store = api.createStore(h); await eqPair(store, 0);
      await store.putBatch(entries); store.close(); store = api.createStore(h); await eqPair(store, 1); store.close();
    });
  }
  await test('real IndexedDB: asynchronous transaction abort after requests succeed never exposes either half', async () => {
    const h = host(new IDBFactory()); let store = api.createStore(h); await store.putBatch(documents(0));
    const succeeded = [], txs = new Set();
    const restore = injectIDB(function(original, value, key) {
      txs.add(this.transaction); const request = original.call(this, value, key);
      request.addEventListener('success', () => { succeeded.push(key); if (key === paletteKey) this.transaction.abort(); });
      return request;
    });
    try { await assert.rejects(store.putBatch(documents(1))); } finally { restore(); }
    assert.deepEqual(succeeded, [floorKey, paletteKey]); assert.equal(txs.size, 1);
    await eqPair(store, 0); store.close(); store = api.createStore(h); await eqPair(store, 0);
    await store.putBatch(documents(1)); await eqPair(store, 1); store.close();
  });
  await test('real IndexedDB: successful batch resolves after transaction completion and returned objects cannot mutate stored values', async () => {
    const store = api.createStore(host(new IDBFactory())), entries = documents(1); let complete = false;
    const restore = injectIDB(function(original, value, key) { this.transaction.addEventListener('complete', () => { complete = true; }); return original.call(this, value, key); });
    try { await store.putBatch(entries); } finally { restore(); }
    assert.equal(complete, true); entries[0].value.revision = 999; const read = await store.get(floorKey); read.revision = 222; await eqPair(store, 1); store.close();
  });
}
async function directFallback() {
  await test('localStorage legacy migration: failed atomic envelope write leaves both old keys intact; one successful setItem publishes both new values', async () => {
    const old = documents(0), seed = Object.fromEntries(old.map(entry => ['r6calls.mobile.annotations.v1:' + entry.key, JSON.stringify(entry.value)]));
    const local = storage(seed), h = host(null, local); let store = api.createStore(h); await eqPair(store, 0);
    local.fail(true); await assert.rejects(store.putBatch(documents(1)), /quota/); assert.deepEqual(local.snapshot(), seed); await eqPair(store, 0);
    store.close(); store = api.createStore(h); await eqPair(store, 0); local.fail(false);
    const beforeCalls = local.calls.length; await store.putBatch(documents(1)); assert.equal(local.calls.length - beforeCalls, 1); assert.equal(local.calls.at(-1), 'r6calls.mobile.annotations.v2');
    store.close(); store = api.createStore(h); await eqPair(store, 1); store.close();
  });
  await test('localStorage existing envelope: quota at overwrite preserves the previous full document across restart', async () => {
    const local = storage(), h = host(null, local); let store = api.createStore(h); await store.putBatch(documents(0)); const raw = local.snapshot();
    local.fail(true); await assert.rejects(store.putBatch(documents(1)), /quota/); assert.deepEqual(local.snapshot(), raw);
    store.close(); store = api.createStore(h); await eqPair(store, 0); local.fail(false); await store.putBatch(documents(1)); store.close();
    store = api.createStore(h); await eqPair(store, 1); store.close();
  });
  await test('memory batch: a later value serialization failure cannot commit an earlier key', async () => {
    const store = api.createMemoryStore(); await store.putBatch(documents(0)); const cycle = {}; cycle.self = cycle;
    await assert.rejects(Promise.resolve().then(() => store.putBatch([{ key: floorKey, value: documents(1)[0].value }, { key: paletteKey, value: cycle }])));
    await eqPair(store, 0); await store.putBatch(documents(1)); await eqPair(store, 1);
  });
}
async function initialRuntime(store) {
  const r = await runtime({ store }); r.engine.chooseAnnotation('equipment-attack-drone', { owner: 'op-brava' }); r.tap(0, .5, .5); await r.engine.flushAnnotations(); return r;
}
function revise(r, condition = 'destroyed', color = '#112233', note = 'new committed note') {
  assert.equal(r.engine.previewAnnotation({ condition, note }, color), true); assert.equal(r.engine.commitAnnotationPreview(), true);
}
async function snapshotState(engine) { const doc = await engine.getAnnotationFloorSnapshot(1); return { color: doc.ownerColors['op-brava'], condition: doc.records[0].condition, note: doc.records[0].note }; }
async function engineIDB() {
  await test('shipped engine + real IndexedDB: combined color/property failure preserves prior disk version, retains visible edits, blocks export, retries latest consistent state', async () => {
    const h = host(new IDBFactory()), store = api.createStore(h); let r = await initialRuntime(store), reopened;
    const before = await snapshotState(r.engine), oldDisk = await readPair(store);
    let calls = 0; const txKeys = new Map(); const restore = injectIDB(function(original, value, key) {
      const tx = this.transaction; if (!txKeys.has(tx)) txKeys.set(tx, []); txKeys.get(tx).push(key); calls++;
      if (txKeys.get(tx).length === 2) throw new DOMException('injected quota on second write', 'QuotaExceededError');
      return original.call(this, value, key);
    });
    try {
      revise(r); await assert.rejects(r.engine.flushAnnotations(), /保存/);
      assert.match(r.engine.getState().annotations.error, /保存失败/); assert.equal(r.engine.getState().annotations.selectedRecord.condition, 'destroyed'); assert.equal(r.engine.getState().annotations.ownerColors['op-brava'], '#112233');
      await assert.rejects(r.engine.getAnnotationFloorSnapshot(1), /保存/); assert.deepEqual(await readPair(store), oldDisk);
      assert.ok(calls >= 2); assert.ok([...txKeys.values()].some(keys => keys.includes(floorKey) && keys.includes(paletteKey)), 'a combined edit must enqueue both keys in one real transaction');
      reopened = await runtime({ store: api.createStore(h) }); assert.deepEqual(await snapshotState(reopened.engine), before); await reopened.close(); reopened = null;
    } finally { restore(); }
    try {
      await r.engine.flushAnnotations(); assert.deepEqual(await snapshotState(r.engine), { color: '#112233', condition: 'destroyed', note: 'new committed note' }); assert.equal(r.engine.getState().annotations.error, '');
      await r.close(); r = null; reopened = await runtime({ store: api.createStore(h) }); assert.deepEqual(await snapshotState(reopened.engine), { color: '#112233', condition: 'destroyed', note: 'new committed note' });
    } finally { if (r) await r.close(); if (reopened) await reopened.close(); store.close(); }
  });
  await test('serialized atomic engine batches: delayed old revision never overwrites newer color or record on restart', async () => {
    const memory = api.createMemoryStore(); let gate = null, release, delayed = false;
    const store = { get: key => memory.get(key), put: (key, value) => memory.put(key, value), putBatch: async entries => { if (gate && !delayed) { delayed = true; await new Promise(resolve => { release = resolve; }); } return memory.putBatch(entries); } };
    let r = await initialRuntime(store), reopened;
    try {
      gate = true; revise(r, 'jammed', '#112233', 'old queued revision'); await new Promise(resolve => setImmediate(resolve)); assert.equal(typeof release, 'function');
      revise(r, 'destroyed', '#445566', 'latest revision'); const pending = r.engine.flushAnnotations(); release(); await pending;
      const expected = { color: '#445566', condition: 'destroyed', note: 'latest revision' }; assert.deepEqual(await snapshotState(r.engine), expected);
      await r.close(); r = null; reopened = await runtime({ store: api.createMemoryStore(memory.snapshot()) }); assert.deepEqual(await snapshotState(reopened.engine), expected);
    } finally { if (r) await r.close(); if (reopened) await reopened.close(); }
  });
  await test('one failed old-map floor cannot block a healthy map property commit, target export, or restart; failed map still preserves its prior disk revision', async () => {
    const memory = api.createMemoryStore(), batches = []; let failOldMap = false;
    const store = {
      get: key => memory.get(key), put: (key, value) => memory.put(key, value),
      putBatch: entries => { const keys = entries.map(entry => entry.key); batches.push(keys); return failOldMap && keys.includes(floorKey) ? Promise.reject(Error('old-map floor fault only')) : memory.putBatch(entries); }
    };
    let r = await initialRuntime(store), reopened; const before = memory.snapshot();
    try {
      failOldMap = true; revise(r, 'jammed', '#112233', 'failed old-map edit'); await assert.rejects(r.engine.flushAnnotations(), /保存/);
      await assert.rejects(r.load('othermap'), /保存/); assert.equal(r.engine.getState().mapId, 'othermap'); assert.equal(r.engine.getState().annotations.ready, true);
      r.engine.chooseAnnotation('equipment-attack-drone', { owner: 'op-brava' }); r.tap(0, .6, .6); revise(r, 'destroyed', '#445566', 'healthy independent map');
      assert.deepEqual(await snapshotState(r.engine), { color: '#445566', condition: 'destroyed', note: 'healthy independent map' });
      assert.equal(r.engine.getState().annotations.error, ''); await assert.rejects(r.engine.flushAnnotations(), /保存/, 'global flush must still report the old unsaved map');
      const raw = memory.snapshot(); assert.deepEqual(raw[floorKey], before[floorKey]); assert.deepEqual(raw[paletteKey], before[paletteKey]);
      assert.equal(raw['othermap|floor|1'].records[0].condition, 'destroyed'); assert.equal(raw['othermap|palette'].colors['op-brava'], '#445566');
      assert.ok(batches.some(keys => keys.includes('othermap|floor|1') && keys.includes('othermap|palette') && !keys.includes(floorKey)), 'healthy map must have a separate atomic batch');
      reopened = await runtime({ store: api.createMemoryStore(raw) }); await reopened.load('othermap'); assert.deepEqual(await snapshotState(reopened.engine), { color: '#445566', condition: 'destroyed', note: 'healthy independent map' });
    } finally { failOldMap = false; if (r) await r.close(); if (reopened) await reopened.close(); }
  });
}
async function customJournal() {
  for (const failureKey of [floorKey, paletteKey]) {
    await test(`legacy get/put compatibility: failure at ${failureKey} cannot expose partial state; restart rolls forward the journal only when all replay writes succeed`, async () => {
      const memory = api.createMemoryStore(); let reject = false; const writes = [];
      function store() { return { get: key => memory.get(key), put: (key, value) => { writes.push({ key, fail: reject && key === failureKey }); return reject && key === failureKey ? Promise.reject(Error('injected custom store quota')) : memory.put(key, value); } }; }
      let r = await initialRuntime(store()), reopened;
      try {
        revise(r); reject = true; await assert.rejects(r.engine.flushAnnotations(), /保存/); await assert.rejects(r.engine.getAnnotationFloorSnapshot(1), /保存/);
        const snapshot = memory.snapshot(); const journalKeys = Object.keys(snapshot).filter(key => ![floorKey, paletteKey].includes(key) && snapshot[key] != null);
        assert.equal(journalKeys.length, 1, 'compatibility batch must retain a durable recovery journal');
        reopened = await runtime({ store: store(), allowError: true }); assert.equal(reopened.engine.getState().annotations.ready, false); await assert.rejects(reopened.engine.getAnnotationFloorSnapshot(1));
        await reopened.close(); reopened = null; reject = false;
        reopened = await runtime({ store: store() }); assert.deepEqual(await snapshotState(reopened.engine), { color: '#112233', condition: 'destroyed', note: 'new committed note' });
        assert.ok(writes.some(write => write.key === failureKey && write.fail));
        await reopened.close(); reopened = null; await r.close(); r = null;
        reopened = await runtime({ store: store() }); assert.deepEqual(await snapshotState(reopened.engine), { color: '#112233', condition: 'destroyed', note: 'new committed note' });
      } finally { reject = false; if (r) await r.close(); if (reopened) await reopened.close(); }
    });
  }
  await test('legacy get/put compatibility: failure before journal is stored leaves original documents recoverable and successful retry publishes both', async () => {
    const memory = api.createMemoryStore(); let reject = false;
    const store = { get: key => memory.get(key), put: (key, value) => reject && ![floorKey, paletteKey].includes(key) ? Promise.reject(Error('journal quota')) : memory.put(key, value) };
    let r = await initialRuntime(store), reopened; const before = await snapshotState(r.engine), raw = memory.snapshot();
    try {
      reject = true; revise(r); await assert.rejects(r.engine.flushAnnotations(), /保存/); assert.deepEqual(memory.snapshot(), raw);
      reopened = await runtime({ store }); assert.deepEqual(await snapshotState(reopened.engine), before); await reopened.close(); reopened = null;
      reject = false; await r.engine.flushAnnotations(); await r.close(); r = null;
      reopened = await runtime({ store }); assert.deepEqual(await snapshotState(reopened.engine), { color: '#112233', condition: 'destroyed', note: 'new committed note' });
    } finally { reject = false; if (r) await r.close(); if (reopened) await reopened.close(); }
  });
  await test('legacy get/put compatibility: journal-clear failure blocks export until replay and cleanup succeed; restart then keeps the full committed edit', async () => {
    const memory = api.createMemoryStore(); let rejectCleanup = false, cleanupFailures = 0;
    function store() { return { get: key => memory.get(key), put: (key, value) => {
      if (rejectCleanup && key === '__r6calls_annotations_batch_v1__' && value == null) { cleanupFailures++; return Promise.reject(Error('injected journal cleanup failure')); }
      return memory.put(key, value);
    } }; }
    let r = await initialRuntime(store()), reopened;
    try {
      rejectCleanup = true; revise(r); await assert.rejects(r.engine.flushAnnotations(), /保存/);
      assert.match(r.engine.getState().annotations.error, /保存失败/); await assert.rejects(r.engine.getAnnotationFloorSnapshot(1), /保存/);
      const raw = memory.snapshot(); assert.ok(raw.__r6calls_annotations_batch_v1__); assert.equal(raw[floorKey].records[0].condition, 'destroyed'); assert.equal(raw[paletteKey].colors['op-brava'], '#112233');
      reopened = await runtime({ store: store(), allowError: true }); assert.equal(reopened.engine.getState().annotations.ready, false); await assert.rejects(reopened.engine.getAnnotationFloorSnapshot(1));
      await reopened.close(); reopened = null; rejectCleanup = false;
      await r.engine.flushAnnotations(); assert.equal(r.engine.getState().annotations.error, ''); assert.equal(memory.snapshot().__r6calls_annotations_batch_v1__, null);
      await r.close(); r = null; reopened = await runtime({ store: store() }); assert.deepEqual(await snapshotState(reopened.engine), { color: '#112233', condition: 'destroyed', note: 'new committed note' }); assert.ok(cleanupFailures >= 2);
    } finally { rejectCleanup = false; if (r) await r.close(); if (reopened) await reopened.close(); }
  });
  await test('legacy get/put compatibility: malformed recovery journal fails closed without replacing original documents', async () => {
    const memory = api.createMemoryStore(); let r = await initialRuntime({ get: key => memory.get(key), put: (key, value) => memory.put(key, value) }), reopened;
    const expected = await snapshotState(r.engine); await r.close(); r = null;
    const invalid = { version: 999, entries: [{ key: floorKey, value: { version: 2, records: [] } }] };
    await memory.put('__r6calls_annotations_batch_v1__', invalid); const before = memory.snapshot();
    try {
      reopened = await runtime({ store: { get: key => memory.get(key), put: (key, value) => memory.put(key, value) }, allowError: true });
      assert.equal(reopened.engine.getState().annotations.ready, false); await assert.rejects(reopened.engine.getAnnotationFloorSnapshot(1)); assert.deepEqual(memory.snapshot(), before);
      await reopened.close(); reopened = null;
      await memory.put('__r6calls_annotations_batch_v1__', null);
      reopened = await runtime({ store: { get: key => memory.get(key), put: (key, value) => memory.put(key, value) } }); assert.deepEqual(await snapshotState(reopened.engine), expected);
    } finally { if (r) await r.close(); if (reopened) await reopened.close(); }
  });
}
async function main() {
  assert.equal(typeof api.createStore, 'function', 'production store constructor must be exported for real IndexedDB/fallback probes');
  await directIDB(); await directFallback(); await engineIDB(); await customJournal();
  const report = { pass: true, cases, details, scope };
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { fs.writeFileSync(reportPath, JSON.stringify({ pass: false, cases, details, scope, error: error.stack || String(error) }, null, 2) + '\n'); console.error(error); process.exitCode = 1; });
