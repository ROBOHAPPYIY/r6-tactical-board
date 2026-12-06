const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const web = path.join(__dirname, '../mobile-app/web'), { create } = require(path.join(web, 'map-updates.js'));
const dataHost = {}; vm.runInNewContext(fs.readFileSync(path.join(web, 'map-data.js'), 'utf8'), { window: dataHost });
const initial = JSON.parse(JSON.stringify(dataHost.MobileMapData));
const remote = JSON.parse(fs.readFileSync(path.join(__dirname, 'mobile-update-remote-dataMap.json'), 'utf8')).maps;
const clone = value => JSON.parse(JSON.stringify(value));
const fixture = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="10 20 100 50"><g id="Background"><rect x="10" y="20" width="100" height="50" fill="#ddd"/></g><g id="Floor 1"><text x="30" y="35">Room</text></g><g id="Floor 2"><rect x="30" y="30" width="20" height="20"/></g></svg>';
const meta = id => initial.maps.find(map => map.id === id);
function entry(id, revision, svg = fixture) {
  const base = meta(id) || { id, name: 'New Map', minFloorNumber: 1, maxFloorNumber: 2, scaleFactor: 1 };
  return { ...clone(base), revision, viewBox: svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number), floorIds: [1, 2], sha256: crypto.createHash('sha256').update(svg).digest('hex'), bytes: Buffer.byteLength(svg), updatedAt: 1700000000000 };
}
function response(value, ok = true) { return { ok, json: async () => clone(value), text: async () => typeof value === 'string' ? value : JSON.stringify(value) }; }
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function environment(options = {}) {
  const values = options.values || new Map(), calls = [], data = clone(initial);
  const host = {
    MobileMapData: data, localStorage: { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) },
    setTimeout, clearTimeout, AbortController,
    fetch: async (url, request) => {
      assert.ok(url.startsWith('/api/maps/'), url); assert.equal(request.credentials, 'omit'); assert.equal(request.cache, 'no-store');
      calls.push(url);
      if (options.handle) { const result = await options.handle(url, request); if (result !== undefined) return result; }
      if (url === '/api/maps/status') return response({ ok: true, installed: options.installed || [] });
      if (url === '/api/maps/check') return response({ ok: true, maps: options.remote || remote, checkedAt: 1800000000000 });
      throw new Error('Unexpected native request: ' + url);
    }
  };
  return { host, data, calls, values, api: create(host) };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const cases = [];
(async () => {
  let env = environment(), maps = env.data.maps, bank = maps.find(map => map.id === 'bank');
  await env.api.initialize();
  assert.deepEqual(env.calls, ['/api/maps/status']); assert.equal(env.api.getState().autoCheck, false); assert.equal(env.api.getState().supported, true);
  await env.api.check(); assert.equal(env.api.getState().updates.length, 0); assert.match(env.api.getState().message, /最新/);
  assert.equal(env.data.maps, maps); assert.equal(env.data.maps.find(map => map.id === 'bank'), bank); assert.equal(maps.length, 29);
  cases.push('manual startup reads only private local status, and the real captured official 29-map catalogue reports no update without changing map references');

  env.api.setAutoCheck(true); const saved = JSON.parse(env.values.get('r6calls.mobile.updates.v1'));
  assert.equal(saved.autoCheck, true); assert.equal(saved.lastChecked, 1800000000000);
  const restarted = environment({ values: env.values }); await restarted.api.initialize();
  assert.equal(restarted.api.getState().autoCheck, true); assert.deepEqual(restarted.calls, ['/api/maps/status']);
  restarted.api.setAutoCheck(false); assert.equal(JSON.parse(restarted.values.get('r6calls.mobile.updates.v1')).autoCheck, false);
  cases.push('automatic-check preference and successful-check time persist, while core initialization never starts an online check by itself');

  const block = deferred(); env = environment({ handle: url => url === '/api/maps/check' ? block.promise : undefined });
  await env.api.initialize(); const first = env.api.check(), second = env.api.check(), during = env.api.installPending();
  assert.equal(first, second); assert.equal(first, during); await tick(); assert.equal(env.calls.filter(url => url === '/api/maps/check').length, 1);
  block.resolve(response({ ok: true, maps: remote, checkedAt: 1800000000000 })); await first;
  assert.equal(env.api.getState().busy, false); assert.equal(env.api.getState().phase, 'idle');
  cases.push('concurrent checks and an install click during checking share one operation and issue one native request');

  let failure = false; env = environment({ remote: [{ ...remote[0], revision: 12 }], handle: url => url === '/api/maps/check' && failure ? response({ ok: false, error: 'network disconnected' }, false) : undefined });
  await env.api.check(); const pending = clone(env.api.getState().updates), checked = env.api.getState().lastChecked; failure = true;
  await env.api.check(); assert.deepEqual(env.api.getState().updates, pending); assert.equal(env.api.getState().lastChecked, checked); assert.match(env.api.getState().message, /失败/); assert.equal(env.api.getState().busy, false);
  cases.push('an offline check preserves pending updates, the last successful check time and the usable local catalogue without claiming success');

  const installBlock = deferred(), progress = [], bank12 = entry('bank', 12), new1 = entry('newmap', 1);
  env = environment({ remote: [{ ...remote[0], revision: 12 }, { ...remote.find(map => map.id === 'house'), revision: 7 }, new1], handle: url => {
    if (url.startsWith('/api/maps/install?id=bank')) return installBlock.promise;
    if (url.startsWith('/api/maps/install?id=house')) return response({ ok: false, error: 'download interrupted' }, false);
    if (url.startsWith('/api/maps/install?id=newmap')) return response({ ok: true, map: new1 });
  } });
  maps = env.data.maps; bank = maps.find(map => map.id === 'bank'); const house = maps.find(map => map.id === 'house');
  env.api.subscribe(state => { if (state.progress) progress.push(clone(state.progress)); });
  await env.api.check(); const install = env.api.installPending(), sameInstall = env.api.installPending(); assert.equal(install, sameInstall); await tick();
  assert.equal(env.api.getState().phase, 'installing'); installBlock.resolve(response({ ok: true, map: bank12 })); await install;
  assert.equal(maps, env.data.maps); assert.equal(maps.find(map => map.id === 'bank'), bank); assert.equal(bank.revision, 12); assert.equal(bank.nameZh, '银行');
  assert.deepEqual(bank.builtinViewBox, meta('bank').builtinViewBox); assert.deepEqual(bank.floors.map(floor => floor.id), [1, 2]);
  assert.equal(maps.find(map => map.id === 'house'), house); assert.equal(house.revision, 6); assert.equal(maps.find(map => map.id === 'newmap').nameZh, 'New Map');
  assert.deepEqual(env.api.getState().lastInstalledIds, ['bank', 'newmap']); assert.deepEqual(env.api.getState().updates.map(item => item.id), ['house']);
  assert.equal(env.api.getState().installedCount, 2); assert.match(env.api.getState().message, /1 张未成功/); assert.equal(progress.at(-1).current, 3);
  cases.push('sequential installation publishes only successful maps, retains failed old maps, adds new maps, preserves stable references and reports per-map progress');

  const stateCopy = env.api.getState(); stateCopy.updates[0].revision = -99;
  assert.equal(env.api.getState().updates[0].revision, 7);
  env = environment({ installed: [entry('bank', 10), bank12, new1] }); await env.api.initialize();
  assert.equal(env.data.maps.find(map => map.id === 'bank').revision, 12); assert.equal(env.data.maps.length, 30); assert.equal(env.api.getState().installedCount, 2);
  assert.equal(env.calls.length, 1);
  cases.push('restart restores validated downloaded metadata including new maps, ignores stale cache revisions and keeps observable state snapshots isolated');

  let statuses = 0;
  env = environment({ handle: url => url === '/api/maps/status' && ++statuses === 1 ? response({ ok: false, error: 'storage temporarily busy' }, false) : undefined });
  await env.api.initialize(); assert.equal(env.api.getState().supported, false); assert.equal(env.api.getState().canRetry, true); assert.equal(env.data.maps.length, 29);
  await env.api.check(); assert.equal(statuses, 2); assert.equal(env.api.getState().supported, true); assert.equal(env.api.getState().updates.length, 0);
  const unsupported = create({ MobileMapData: clone(initial), localStorage: { getItem: () => null, setItem() {} } }); await unsupported.initialize();
  assert.equal(unsupported.getState().canRetry, false); assert.equal(unsupported.getState().supported, false);
  cases.push('a temporary private-status failure can be retried manually, while environments without fetch stay clearly unsupported and retain bundled maps');

  for (const bad of [[{ ...remote[0], id: '../bad' }], [{ ...remote[0], revision: NaN }], [remote[0], remote[0]]]) {
    env = environment({ remote: bad }); await env.api.check(); assert.equal(env.api.getState().lastChecked, null); assert.match(env.api.getState().message, /失败/); assert.equal(env.data.maps.length, 29);
  }
  env = environment({ remote: [{ ...remote[0], revision: 12 }], handle: url => url.startsWith('/api/maps/install?') ? response({ ok: true, map: entry('bank', 13) }) : undefined });
  await env.api.check(); await env.api.installPending(); assert.equal(env.data.maps.find(map => map.id === 'bank').revision, 11); assert.equal(env.api.getState().updates.length, 1); assert.equal(env.api.getState().lastInstalledIds.length, 0);
  cases.push('malformed catalogues and mismatched install revisions fail closed without advancing local revisions or clearing pending updates');

  env = environment({ installed: [bank12], remote: [{ ...remote[0], revision: 12 }], handle: url => url.startsWith('/api/maps/cached/') ? response('<html>corrupt cache</html>') : undefined });
  await env.api.initialize(); bank = env.data.maps.find(map => map.id === 'bank'); assert.equal(await env.api.loadMap(bank), null); assert.equal(bank.revision, 11); assert.equal(bank.downloaded, undefined);
  await env.api.check(); assert.equal(env.api.getState().updates[0].oldRevision, 11);
  env = environment({ installed: [new1], handle: url => url.startsWith('/api/maps/cached/') ? response('', false) : undefined }); await env.api.initialize();
  await assert.rejects(env.api.loadMap(env.data.maps.find(map => map.id === 'newmap')), /重新检查并下载/); assert.equal(env.data.maps.some(map => map.id === 'newmap'), false);
  cases.push('unreadable cached maps roll back existing maps to their true bundled baseline, while unusable new maps are removed and require redownload');

  for (const failRead of [false, true]) {
    const oldRead = deferred(), newer = entry('bank', 13); let reads = 0;
    env = environment({ installed: [bank12], remote: [{ ...remote[0], revision: 13 }], handle: url => {
      if (url.startsWith('/api/maps/cached/')) return ++reads === 1 ? oldRead.promise : response(fixture);
      if (url.startsWith('/api/maps/install?')) return response({ ok: true, map: newer });
    } });
    await env.api.initialize(); const reading = env.api.loadMap(env.data.maps.find(map => map.id === 'bank')); await tick(); await env.api.check(); await env.api.installPending();
    if (failRead) oldRead.reject(new Error('old generation disappeared')); else oldRead.resolve(response(fixture));
    assert.equal(await reading, fixture); assert.equal(env.data.maps.find(map => map.id === 'bank').revision, 13); assert.equal(reads, 2); assert.equal(env.api.getState().installedCount, 1);
  }
  cases.push('late success or failure of an older cache read retries the newly published generation without invalidating the new map');

  const dom = new JSDOM('<main><section><div id="left"></div></section><section id="right-pane" hidden><div id="right"></div></section></main>', { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  try {
    const win = dom.window, left = win.document.getElementById('left'), right = win.document.getElementById('right');
    left.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 264 }); right.getBoundingClientRect = () => ({ left: 400, top: 0, width: 400, height: 264 });
    win.eval(fs.readFileSync(path.join(web, 'map-data.js'), 'utf8')); win.eval(fs.readFileSync(path.join(web, 'map-engine.js'), 'utf8'));
    const nativeEnv = environment({ installed: [bank12], handle: url => url.startsWith('/api/maps/cached/') ? response(fixture) : undefined });
    nativeEnv.host.MobileMapData = win.MobileMapData; nativeEnv.host.MobileMapEngineTools = win.MobileMapEngineTools;
    win.MobileMapUpdates = create(nativeEnv.host); await win.MobileMapUpdates.initialize();
    const engine = new win.MobileMapEngine({ left, right, onChange: state => win.document.getElementById('right-pane').hidden = !state.split });
    bank = win.MobileMapData.maps.find(map => map.id === 'bank'); await engine.loadMap(bank);
    const oldBox = Array.from(bank.builtinViewBox), savedMarker = { id: 'old-v2', x: oldBox[0] + oldBox[2] / 2, y: oldBox[1] + oldBox[3] / 2 };
    engine.restoreState({ mapId: 'bank', markers: [savedMarker], split: true, x: 25, y: -10, scale: 2, angle: 90 });
    assert.deepEqual(Array.from(engine.getState().coordinateSpace), [10, 20, 100, 50]);
    assert.equal(engine.getState().markers[0].x, 60); assert.equal(engine.getState().markers[0].y, 45); assert.equal(right.querySelectorAll('[data-marker-id]').length, 1);
    const savedState = clone(engine.getState()); await engine.loadMap(bank); engine.restoreState(savedState);
    assert.equal(engine.getState().markers[0].x, 60); assert.equal(engine.getState().markers[0].y, 45); assert.equal(engine.getState().angle, 90); assert.equal(engine.getState().scale, 2);
    engine.destroy();
    cases.push('the actual renderer uses downloaded SVGs and reprojects old-v2 markers from the bundled coordinate space, preserving their new coordinates and view across reloads');
  } finally { dom.window.close(); }

  const result = { pass: true, scope: 'Node and JSDOM execute shipped update core and engine with mocked native API; official metadata is a captured sample; no live native HTTP, browser rendering or Android device test', cases };
  fs.writeFileSync(path.join(__dirname, 'mobile-update-core-regression.json'), JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
