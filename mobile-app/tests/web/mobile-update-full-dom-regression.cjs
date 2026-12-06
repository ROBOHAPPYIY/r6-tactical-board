const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const web = path.join(__dirname, '../mobile-app/web'), cases = [];
const clone = value => JSON.parse(JSON.stringify(value));
const sourceHost = {}; vm.runInNewContext(fs.readFileSync(path.join(web, 'map-data.js'), 'utf8'), { window: sourceHost });
const baseline = clone(sourceHost.MobileMapData.maps);
function asset(id) { const host = { __R6_OFFLINE__: { maps: {} } }; vm.runInNewContext(fs.readFileSync(path.join(web, 'img/maps', id + '.js'), 'utf8'), { window: host }); return host.__R6_OFFLINE__.maps[id]; }
const bankSvg = asset('bank').replace('<svg ', '<svg data-release="bank-r12" ');
const newSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 562.5"><g id="Background"><rect width="1000" height="562.5" fill="#222"/></g><g id="Floor 1"><text x="300" y="250">New map</text></g><g id="Floor 2"><rect x="300" y="100" width="400" height="300" fill="#555"/></g></svg>';
function installed(meta, svg) { return { ...clone(meta), viewBox: svg.match(/viewBox="([^"]+)"/)[1].split(/[\s,]+/).map(Number), floorIds: Array.from(svg.matchAll(/id="Floor (-?\d+)"/g), match => +match[1]), sha256: crypto.createHash('sha256').update(svg).digest('hex'), bytes: Buffer.byteLength(svg), updatedAt: Date.now() }; }
function server() {
  return { remote: clone(baseline), saved: {}, files: {}, requests: [], offline: false, failures: new Set(), badCache: new Set() };
}
async function runtime(native, saved) {
  const dom = new JSDOM(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, doc = win.document, errors = [], byId = id => doc.getElementById(id);
  if (saved) for (const [key, value] of Object.entries(saved)) win.localStorage.setItem(key, value);
  win.addEventListener('error', event => errors.push(event.message));
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const split = !byId('right-pane').hidden, hidden = byId('app').classList.contains('controls-hidden'), width = split ? 400 : 800, height = hidden ? 360 : 264;
    if (this.id === 'map-left') return { left: 0, top: hidden ? 0 : 48, width, height };
    if (this.id === 'map-right') return { left: 400, top: hidden ? 0 : 48, width: split ? 400 : 0, height: split ? height : 0 };
    return { left: 0, top: 0, width: 800, height: 360 };
  };
  const json = (value, ok = true) => ({ ok, json: async () => clone(value), text: async () => JSON.stringify(value) });
  win.fetch = async raw => {
    const url = new URL(raw, win.location.href); native.requests.push(url.pathname + url.search);
    if (url.pathname === '/api/maps/status') return json({ ok: true, installed: Object.values(native.saved) });
    if (url.pathname === '/api/maps/check') {
      if (native.offline) return json({ ok: false, error: '网络不可用' }, false);
      return json({ ok: true, maps: native.remote, checkedAt: Date.now() });
    }
    if (url.pathname === '/api/maps/install') {
      const id = url.searchParams.get('id'), revision = +url.searchParams.get('revision');
      if (native.offline || native.failures.has(id)) return json({ ok: false, error: '模拟下载中断，原图保留' }, false);
      const meta = native.remote.find(item => item.id === id && item.revision === revision);
      if (!meta) return json({ ok: false, error: '未检查的版本' }, false);
      const svg = id === 'bank' ? bankSvg : newSvg;
      native.files[id] = svg; native.saved[id] = installed(meta, svg);
      return json({ ok: true, map: native.saved[id] });
    }
    const match = url.pathname.match(/^\/api\/maps\/cached\/([a-z0-9_-]+)\.svg$/);
    if (match) {
      const id = match[1], ok = !!native.files[id] && !native.badCache.has(id);
      return { ok, text: async () => ok ? native.files[id] : 'cache missing' };
    }
    throw new Error('Unexpected native API: ' + url.pathname);
  };
  const append = doc.head.appendChild.bind(doc.head);
  doc.head.appendChild = function (element) {
    append(element);
    if (element.tagName === 'SCRIPT') setImmediate(() => {
      try { win.eval(fs.readFileSync(path.join(web, new URL(element.src).pathname.replace(/^\/assets\//, '')), 'utf8')); element.onload?.(); }
      catch (error) { element.onerror?.(); }
    });
    return element;
  };
  const click = id => byId(id).click();
  async function until(predicate) {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw new Error('Expected UI state not reached: ' + byId('message-detail').textContent + ' / ' + byId('update-status').textContent);
  }
  function state() { win.mobileApp.saveState(); const prefs = JSON.parse(win.localStorage.getItem('r6calls.mobile.v1')); return prefs.views[prefs.currentMap]; }
  function fire(target, type, id, x, y) { const event = new win.Event(type, { bubbles: true, cancelable: true }); Object.assign(event, { pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y }); target.dispatchEvent(event); }
  function tap(x, y) { fire(byId('map-left'), 'pointerdown', 71, x, y); fire(byId('map-stage'), 'pointerup', 71, x, y); }
  function storage() { return Object.fromEntries(Array.from({ length: win.localStorage.length }, (_, index) => { const key = win.localStorage.key(index); return [key, win.localStorage.getItem(key)]; })); }
  async function choose(id) { click('map-switch'); const card = doc.querySelector('.map-favorite-button[data-map-id="' + id + '"]').parentElement.querySelector('.map-card'); assert.ok(card, id); card.click(); await until(() => byId('map-message').hidden && state().mapId === id); }
  const scripts = Array.from(doc.querySelectorAll('script[src]'), element => element.getAttribute('src'));
  for (const file of scripts) win.eval(fs.readFileSync(path.join(web, file), 'utf8'));
  await until(() => byId('map-message').hidden);
  return { dom, win, doc, byId, click, until, state, tap, storage, choose, errors };
}
(async () => {
  const open = [];
  try {
    const native = server(), env = await runtime(native); open.push(env);
    assert.equal(native.requests.filter(url => url.startsWith('/api/maps/check')).length, 0);
    assert.equal(env.win.MobileMapUpdates.getState().autoCheck, false); assert.ok(env.byId('map-left').querySelector('svg'));
    env.click('map-switch'); env.click('update-open'); assert.equal(env.byId('updates-dialog').hidden, false);
    assert.equal(env.win.mobileApp.handleBack(), true); assert.equal(env.byId('updates-dialog').hidden, true); assert.equal(env.byId('map-picker').hidden, false); env.win.mobileApp.handleBack();
    cases.push('the shipped page initializes from local assets with manual checking by default, and the update dialog integrates with Android Back');

    await env.win.MobileMapUpdates.check(); assert.equal(env.win.MobileMapUpdates.getState().updates.length, 0); assert.match(env.byId('update-status').textContent, /最新/);
    assert.equal(native.requests.filter(url => url.startsWith('/api/maps/install')).length, 0);
    cases.push('a real-shape upstream catalog at the bundled revisions reports no update and performs no map downloads');

    env.click('compare-button'); env.click('marker-button'); env.click('annotation-red-point'); env.tap(200, 180); env.click('rotate-right'); env.click('zoom-in');
    const before = env.state(); assert.equal(before.markers.length, 1);
    native.remote.find(map => map.id === 'bank').revision++;
    native.remote.find(map => map.id === 'house').revision++;
    native.failures.add('house');
    await env.win.MobileMapUpdates.check(); assert.equal(env.win.MobileMapUpdates.getState().updates.length, 2);
    assert.equal(native.requests.filter(url => url.startsWith('/api/maps/install')).length, 0);
    await env.win.MobileMapUpdates.installPending();
    await env.until(() => env.byId('map-message').hidden && env.byId('map-left').querySelector('svg')?.getAttribute('data-release') === 'bank-r12');
    const after = env.state(); assert.equal(after.markers.length, 1); assert.equal(after.markers[0].x, before.markers[0].x); assert.equal(after.angle, before.angle); assert.equal(after.scale, before.scale); assert.equal(after.split, true);
    assert.equal(env.byId('map-right').querySelectorAll('[data-marker-id]').length, 1);
    assert.equal(env.win.MobileMapData.maps.find(map => map.id === 'bank').revision, 12);
    assert.equal(env.win.MobileMapData.maps.find(map => map.id === 'house').revision, 6);
    assert.match(env.byId('update-status').textContent, /未成功|失败/);
    cases.push('installing a checked update reloads the actual current SVG while preserving view and shared markers; a second map failure keeps its old version');

    native.failures.clear(); native.remote = clone(baseline); native.remote.find(map => map.id === 'bank').revision = 12;
    const newMeta = { id: 'newtest', name: 'New Test Map', revision: 0, minFloorNumber: 1, maxFloorNumber: 2, scaleFactor: 1 };
    native.remote.push(newMeta);
    await env.win.MobileMapUpdates.check(); assert.equal(env.win.MobileMapUpdates.getState().updates.length, 1);
    assert.equal(env.win.MobileMapData.maps.length, 29);
    await env.win.MobileMapUpdates.installPending(); assert.equal(env.win.MobileMapData.maps.length, 30);
    await env.choose('newtest'); assert.equal(env.byId('floor-chips').children.length, 2); assert.ok(env.byId('map-left').textContent.includes('New map'));
    cases.push('new maps appear in the picker only after a successful install, with their downloaded floor controls and SVG');

    native.offline = true; await env.win.MobileMapUpdates.check(); assert.match(env.byId('update-status').textContent, /检查失败/);
    await env.choose('bank'); assert.equal(env.byId('map-left').querySelector('svg').getAttribute('data-release'), 'bank-r12');
    assert.equal(env.state().markers.length, 1);
    const saved = env.storage(), reopened = await runtime(native, saved); open.push(reopened);
    assert.equal(reopened.byId('map-left').querySelector('svg').getAttribute('data-release'), 'bank-r12'); assert.equal(reopened.state().markers.length, 1);
    cases.push('offline checks leave downloaded maps readable, and a complete frontend restart restores both cached maps and markers');

    native.badCache.add('bank'); const fallback = await runtime(native, saved); open.push(fallback);
    assert.equal(fallback.byId('map-left').querySelector('svg').getAttribute('data-release'), null);
    assert.equal(fallback.win.MobileMapData.maps.find(map => map.id === 'bank').revision, 11);
    assert.equal(fallback.state().markers.length, 1);
    cases.push('an unreadable installed cache falls back to the real bundled map, corrects the displayed revision and retains markers');

    const automatic = server(), autoSaved = { 'r6calls.mobile.updates.v1': JSON.stringify({ autoCheck: true }) };
    const autoEnv = await runtime(automatic, autoSaved); open.push(autoEnv);
    await autoEnv.until(() => !autoEnv.win.MobileMapUpdates.getState().busy && automatic.requests.some(url => url.startsWith('/api/maps/check')));
    autoEnv.click('map-switch'); autoEnv.click('update-open'); autoEnv.win.mobileApp.handleBack(); autoEnv.click('update-open');
    assert.equal(automatic.requests.filter(url => url.startsWith('/api/maps/check')).length, 1);
    autoEnv.byId('update-auto').checked = false; autoEnv.byId('update-auto').dispatchEvent(new autoEnv.win.Event('change'));
    const manualNative = server(), manualEnv = await runtime(manualNative, autoEnv.storage()); open.push(manualEnv);
    assert.equal(manualNative.requests.filter(url => url.startsWith('/api/maps/check')).length, 0);
    assert.equal(manualEnv.win.MobileMapUpdates.getState().autoCheck, false);
    cases.push('automatic mode checks once per startup without downloading; switching back to manual persists and suppresses the next startup check');

    for (const env of open) assert.equal(env.errors.length, 0);
    const result = { pass: true, scope: 'JSDOM executes shipped HTML, update manager, UI, gestures and engine; native HTTP/cache API and layout rectangles are simulated, no Android device or browser rendering test', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-update-full-dom-regression.json'), JSON.stringify(result, null, 2) + '\n'); console.log(JSON.stringify(result, null, 2));
  } finally { for (const env of open) env.dom.window.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
