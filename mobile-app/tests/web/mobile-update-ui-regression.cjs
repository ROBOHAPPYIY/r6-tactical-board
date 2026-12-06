const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const web = path.join(__dirname, '../mobile-app/web'), html = fs.readFileSync(path.join(web, 'index.html'), 'utf8'), app = (fs.readFileSync(path.join(web, 'updates-ui.js'), 'utf8') + '\n' + fs.readFileSync(path.join(web, 'app.js'), 'utf8'));
const cases = [], tick = () => new Promise(resolve => setImmediate(resolve));
const bank = { id: 'bank', name: 'Bank', nameZh: '银行', revision: 1, floors: [{ id: 1, label: '1F' }, { id: 2, label: '2F' }] };
const house = { id: 'house', name: 'House', nameZh: '豪宅', revision: 1, floors: [{ id: 1, label: '1F' }, { id: 2, label: '2F' }] };
const fresh = { id: 'newmap', name: 'New Map', revision: 0, updatedAt: 123456789, floors: [{ id: 1, label: '1F' }, { id: 2, label: '屋顶' }] };
function setup(options = {}) {
  const values = new Map(options.values || []), maps = structuredClone([bank, house]), timers = new Map();
  let instance, timer = 0, listener, finishInstall, finishInitialize;
  class Node {
    constructor(id) { this.id = id || ''; this.children = []; this.listeners = {}; this.attributes = {}; this.hidden = false; this.disabled = false; this.value = ''; this.checked = false; this._text = ''; const classes = new Set(); this.classList = { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c), toggle(c, on) { on === undefined ? on = !classes.has(c) : 0; on ? classes.add(c) : classes.delete(c); } }; }
    set textContent(v) { this._text = String(v); this.children = []; } get textContent() { return this._text; }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    setAttribute(k, v) { this.attributes[k] = String(v); } getAttribute(k) { return this.attributes[k]; }
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); } blur() {}
    fire(t, extra = {}) { if ((t === 'click' || t === 'change') && this.disabled) return; for (const fn of this.listeners[t] || []) fn({ target: this, preventDefault() {}, ...extra }); }
  }
  // Keep modal visibility/classes in sync with the shipped opening tags rather
  // than a historical ID allowlist that silently exposes newly added dialogs.
  const nodes = {};
  for (const [, tag, attributes] of html.matchAll(/<([a-z][\w:-]*)\b([^<>]*)>/gi)) {
    const id = /\bid="([^"]+)"/.exec(attributes); if (!id) continue;
    const node = new Node(id[1]), classes = /\bclass="([^"]*)"/.exec(attributes); node.tagName = tag.toUpperCase();
    node.hidden = /(?:^|\s)hidden(?:\s|=|$)/i.test(attributes);
    if (classes) { node.setAttribute('class', classes[1]); classes[1].split(/\s+/).filter(Boolean).forEach(name => node.classList.add(name)); }
    nodes[id[1]] = node;
  }
  function querySelectorAll(selector) {
    const selectors = selector.split(',').map(part => part.trim());
    for (const part of selectors) assert.match(part, /^[.#][\w-]+$/, 'VM document selector must be a simple class or ID');
    return Object.values(nodes).filter(node => selectors.some(part => part[0] === '#' ? node.id === part.slice(1) : node.classList.contains(part.slice(1))));
  }
  class Engine {
    constructor(config) { this.config = config; this.state = { mapId: null }; this.loadCalls = []; instance = this; }
    getState() { return structuredClone(this.state); } notify() { this.config.onChange(this.getState()); }
    async loadMap(meta, saved) { this.loadCalls.push(meta.id); this.meta = meta; this.state = { mapId: meta.id, leftFloor: 1, rightFloor: 2, split: false, x: 0, y: 0, scale: 1, angle: 0, layers: { labels: true, objectives: true, details: true }, markers: [], markerMode: false }; if (saved) this.restoreState(saved); else this.notify(); return this.getState(); }
    restoreState(state) { this.state = { ...this.state, ...structuredClone(state), markerMode: false }; this.notify(); }
    setMarkerMode(on) { this.state.markerMode = !!on; this.notify(); }
    setSplit(on) { this.state.split = !!on; this.notify(); }
    setFloors(left, right) { this.state.leftFloor = +left; this.state.rightFloor = +right; this.notify(); }
    clearMarkers() { this.state.markers = []; this.notify(); }
    setLayers(v) { this.state.layers = v; this.notify(); }
    setAngle(v) { this.state.angle = v; this.notify(); }
    zoom(f) { this.state.scale *= f; this.notify(); }
    fit() { this.state.x = this.state.y = this.state.angle = 0; this.state.scale = 1; this.notify(); }
  }
  const calls = { initialize: 0, check: 0, install: 0 }, initialAuto = values.get('test.update.auto') === 'true';
  let updateState = { supported: options.supported !== false, canRetry: options.canRetry === undefined ? options.supported !== false : options.canRetry, ready: false, autoCheck: initialAuto, busy: false, phase: 'idle', message: '', lastChecked: 0, updates: [], installedCount: 0, progress: null, lastInstalledIds: [] };
  function publish(patch) { updateState = { ...updateState, ...patch }; listener?.(structuredClone(updateState)); }
  const updater = {
    getState: () => structuredClone(updateState), subscribe(fn) { listener = fn; return () => listener = null; },
    async initialize() { calls.initialize++; if (options.initError) throw new Error('local status unavailable'); if (options.slowInit) await new Promise(resolve => finishInitialize = resolve); if (options.preinstalled) { maps.push(structuredClone(fresh)); updateState.installedCount = 1; } publish({ ready: true }); return this.getState(); },
    setAutoCheck(on) { values.set('test.update.auto', String(!!on)); publish({ autoCheck: !!on }); },
    async check() { calls.check++; publish({ busy: true, phase: 'checking', message: '正在检查地图版本…' }); await tick(); if (options.offline) { publish({ busy: false, phase: 'idle', message: '无法连接更新源，请重试；已有地图仍可使用。' }); return this.getState(); } publish({ busy: false, phase: 'idle', message: '有 2 张地图可更新', lastChecked: 100000, updates: [{ id: 'bank', name: 'Bank', nameZh: '银行', revision: 2, oldRevision: 1, isNew: false }, { id: 'newmap', name: 'New Map', revision: 0, oldRevision: -1, isNew: true }] }); return this.getState(); },
    installPending() { calls.install++; publish({ busy: true, phase: 'installing', progress: { current: 1, total: 2, name: '银行' }, lastInstalledIds: [], message: '下载中' }); return new Promise(resolve => finishInstall = () => { maps[0].revision = 2; maps[0].updatedAt = 200000; maps.push(structuredClone(fresh)); publish({ busy: false, phase: 'idle', progress: null, updates: [], lastInstalledIds: ['bank', 'newmap'], message: '地图更新完成', installedCount: 2 }); resolve(this.getState()); }); }
  };
  const document = { getElementById: id => nodes[id], querySelectorAll, createElement: () => new Node(), addEventListener() {}, removeEventListener() {}, hidden: false };
  const window = { MobileMapData: { maps }, MobileMapEngine: Engine, MobileMapUpdates: updater, addEventListener() {} };
  vm.runInNewContext(app, { window, document, localStorage: { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) }, location: { reload() {} }, setTimeout(fn, ms) { timers.set(++timer, { fn, ms }); return timer; }, clearTimeout(id) { timers.delete(id); }, console });
  return { nodes, window, maps, values, calls, updater, get engine() { return instance; }, publish, flushIdle() { for (const [id,task] of [...timers]) if (task.ms === 0) { timers.delete(id); task.fn(); } }, finish() { finishInstall(); }, finishInit() { finishInitialize(); } };
}
(async () => {
  let env = setup({ preinstalled: true, values: [['r6calls.mobile.v1', JSON.stringify({ version: 1, currentMap: 'newmap', views: {} })]] }); await tick(); await tick();
  assert.equal(env.calls.initialize, 1); assert.equal(env.calls.check, 0); assert.equal(env.calls.install, 0); assert.equal(env.engine.state.mapId, 'newmap'); assert.equal(env.nodes['map-message'].hidden, true);
  cases.push('manual startup only initializes local cache, indexes preinstalled new maps and opens the saved offline map without checking the network');

  env.nodes['map-switch'].fire('click'); env.nodes['update-open'].fire('click');
  env.nodes['update-auto'].checked = true; env.nodes['update-auto'].fire('change'); assert.equal(env.values.get('test.update.auto'), 'true'); assert.match(env.nodes['update-mode-description'].textContent, /每次打开/);
  const copiedValues = [...env.values]; env = setup({ values: copiedValues }); await tick(); await tick(); await tick();
  assert.equal(env.calls.check, 0, 'automatic check waits for the deferred startup idle task'); env.flushIdle(); await tick();
  assert.equal(env.calls.check, 1); assert.equal(env.calls.install, 0); env.nodes['map-switch'].fire('click'); env.nodes['update-open'].fire('click'); env.nodes['updates-close'].fire('click'); env.nodes['update-open'].fire('click'); await tick(); assert.equal(env.calls.check, 1);
  cases.push('automatic-check preference is delegated for persistence and triggers exactly one background check per startup, without downloading or checking again when dialogs reopen');

  env = setup(); await tick(); await tick(); env.nodes['map-switch'].fire('click'); env.nodes['update-open'].fire('click'); env.nodes['update-check'].fire('click'); await tick(); await tick();
  assert.equal(env.calls.check, 1); assert.equal(env.calls.install, 0); assert.equal(env.nodes['update-list'].children.length, 2); assert.equal(env.nodes['update-install'].disabled, false); assert.match(env.nodes['update-badge'].textContent, /2 项/); assert.match(env.nodes['map-subtitle'].textContent, /2 张地图可更新/); assert.match(env.nodes['update-last-checked'].textContent, /上次检查/);
  cases.push('manual checking shows available revisions and a visible update count while waiting for an explicit download action');

  env.engine.state = { ...env.engine.state, split: true, x: 80, y: -20, scale: 2.5, angle: 45, markers: [{ id: 'keep', x: 30, y: 40 }] }; env.engine.notify();
  env.nodes['update-install'].fire('click'); await tick(); assert.equal(env.calls.install, 1); assert.equal(env.nodes['update-check'].disabled, true); assert.equal(env.nodes['update-install'].disabled, true); assert.equal(env.nodes['update-progress'].hidden, false); assert.equal(env.engine.loadCalls.length, 1);
  env.publish({ progress: { current: 2, total: 2, name: 'New Map' } }); assert.equal(env.engine.loadCalls.length, 1);
  env.finish(); await tick(); await tick(); assert.equal(env.engine.loadCalls.length, 2); assert.equal(env.engine.state.scale, 2.5); assert.equal(env.engine.state.angle, 45); assert.equal(env.engine.state.x, 80); assert.equal(env.engine.state.markers.length, 1); assert.equal(env.engine.state.split, true);
  env.nodes['updates-close'].fire('click'); env.nodes['map-search'].value = 'newmap'; env.nodes['map-search'].fire('input'); assert.equal(env.nodes['map-grid'].children.length, 1); env.nodes['map-grid'].children[0].fire('click'); await tick(); assert.equal(env.engine.state.mapId, 'newmap');
  cases.push('download progress never reloads a live map early; completion reloads once with view and markers preserved and adds the installed new map to the picker');

  env = setup({ offline: true }); await tick(); await tick(); env.nodes['map-switch'].fire('click'); env.nodes['update-open'].fire('click'); env.nodes['update-check'].fire('click'); await tick(); await tick(); assert.match(env.nodes['update-status'].textContent, /无法连接/); assert.equal(env.nodes['update-check'].disabled, false); assert.equal(env.nodes['update-last-checked'].textContent, '尚未检查'); assert.equal(env.engine.state.mapId, 'bank'); assert.equal(env.nodes['map-message'].hidden, true); env.nodes['update-check'].fire('click'); await tick(); await tick(); assert.equal(env.calls.check, 2);
  cases.push('offline checking reports a retryable failure, keeps the previous offline map usable and does not claim a successful last check');

  assert.equal(env.window.mobileApp.handleBack(), true); assert.equal(env.nodes['updates-dialog'].hidden, true); assert.equal(env.nodes['map-picker'].hidden, false); assert.equal(env.nodes['map-stage'].inert, true); assert.equal(env.window.mobileApp.handleBack(), true); assert.equal(env.nodes['map-picker'].hidden, true); assert.equal(env.nodes['map-stage'].inert, false);
  cases.push('Android Back closes the update dialog before the map picker and restores map input in order');

  env = setup({ supported: false, canRetry: false }); await tick(); await tick(); assert.equal(env.nodes['map-message'].hidden, true); assert.equal(env.engine.state.mapId, 'bank'); assert.equal(env.nodes['update-check'].disabled, true);
  env = setup({ supported: false, canRetry: true }); await tick(); await tick(); assert.equal(env.nodes['update-check'].disabled, false); env.nodes['update-check'].fire('click'); await tick(); await tick(); assert.equal(env.calls.check, 1);
  env = setup({ initError: true }); await tick(); await tick(); assert.equal(env.nodes['map-message'].hidden, true); assert.equal(env.engine.state.mapId, 'bank'); assert.equal(env.nodes['update-check'].disabled, false);
  cases.push('unsupported environments disable checking, while a temporary initialization error keeps a retry action and never blocks the bundled map');

  env = setup({ slowInit: true, preinstalled: true, values: [['r6calls.mobile.v1', JSON.stringify({ version: 1, currentMap: 'newmap', views: {} })]] }); await tick();
  assert.equal(env.engine.state.mapId, 'bank'); assert.equal(env.nodes['map-message'].hidden, true); assert.equal(env.calls.check, 0);
  env.finishInit(); await tick(); await tick(); assert.equal(env.engine.state.mapId, 'newmap');
  cases.push('a slow local catalog immediately allows bundled map use and restores the requested downloaded map when its local metadata becomes ready');

  env = setup({ slowInit: true, preinstalled: true, values: [['r6calls.mobile.v1', JSON.stringify({ version: 1, currentMap: 'newmap', views: {} })]] }); await tick();
  env.nodes['map-switch'].fire('click'); env.nodes['map-grid'].children[1].fire('click'); await tick(); assert.equal(env.engine.state.mapId, 'house');
  env.finishInit(); await tick(); await tick(); assert.equal(env.engine.state.mapId, 'house');
  cases.push('catalog completion does not jump back to the saved startup map after the user has selected another map');

  const report = { pass: true, scope: 'Node VM executes shipped UI with mocked DOM, map engine and updater; no actual network, browser rendering or Android device test', cases };
  fs.writeFileSync(path.join(__dirname, 'mobile-update-ui-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
