const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), assert = require('node:assert/strict');
const web = path.join(__dirname, '../mobile-app/web'), html = fs.readFileSync(path.join(web, 'index.html'), 'utf8'), source = (fs.readFileSync(path.join(web, 'updates-ui.js'), 'utf8') + '\n' + fs.readFileSync(path.join(web, 'app.js'), 'utf8'));
const cases = [], tick = () => new Promise(resolve => setImmediate(resolve));
function setup(options = {}) {
  const values = new Map(options.values || []), maps = [{ id: 'bank', name: 'Bank', nameZh: '银行', floors: [{ id: 1, label: '1F' }, { id: 2, label: '2F' }] }, { id: 'house', name: 'House', nameZh: '豪宅', floors: [{ id: 1, label: '1F' }] }];
  let engine, timer = 0; const windowEvents = {}, documentEvents = {};
  class Node {
    constructor(id) { this.id = id || ''; this.children = []; this.listeners = {}; this.attributes = {}; this.hidden = false; this.disabled = false; this.value = ''; this._text = ''; this.checked = true; const set = new Set(); this.classList = { add: key => set.add(key), remove: key => set.delete(key), contains: key => set.has(key), toggle(key, on) { if (on === undefined) on = !set.has(key); on ? set.add(key) : set.delete(key); } }; }
    set textContent(v) { this._text = String(v); this.children = []; } get textContent() { return this._text; }
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
    setAttribute(key, v) { this.attributes[key] = String(v); } getAttribute(key) { return this.attributes[key]; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); } blur() {}
    fire(type) { if (this.disabled) return; for (const fn of this.listeners[type] || []) fn({ target: this, preventDefault() {} }); }
  }
  // Read actual class/hidden metadata, not a stale manual list of modal IDs.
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
    constructor(config) { engine = this; this.config = config; this.calls = []; this.documents = new Map(); this.tools = { mode: 'off', color: '#f04452', width: 4, pane: 0, ready: true, error: '' }; this.state = { mapId: null }; if (options.unsupported) this.setDrawingMode = undefined; }
    document() { const key = [this.state.mapId, this.tools.pane, this.tools.pane ? this.state.rightFloor : this.state.leftFloor].join('|'); if (!this.documents.has(key)) this.documents.set(key, { count: 0, canUndo: false, canRedo: false }); return this.documents.get(key); }
    getState() { const state = structuredClone(this.state); if (!options.unsupported) state.drawing = { ...this.tools, ...this.document() }; return state; }
    notify() { this.config.onChange(this.getState()); }
    async loadMap(meta, saved) { this.meta = meta; this.tools.mode = 'off'; this.tools.pane = 0; this.state = { mapId: meta.id, leftFloor: 1, rightFloor: meta.floors[1]?.id || 1, split: false, markerMode: false, markers: [], x: 0, y: 0, scale: 1, angle: 0, layers: { labels: true, objectives: true, details: true } }; if (saved) this.restoreState(saved); else this.notify(); return this.getState(); }
    restoreState(saved) { Object.assign(this.state, structuredClone(saved)); this.tools.mode = 'off'; this.notify(); }
    setDrawingMode(mode) { this.tools.mode = mode; this.calls.push({ name: 'mode', value: mode }); this.notify(); }
    setDrawingPane(pane) { this.tools.pane = pane === 1 && this.state.split ? 1 : 0; this.calls.push({ name: 'pane', value: pane }); this.notify(); }
    setDrawingColor(color) { this.tools.color = color; this.calls.push({ name: 'color', value: color }); this.notify(); }
    setDrawingWidth(width) { this.tools.width = width; this.calls.push({ name: 'width', value: width }); this.notify(); }
    undoDrawing() { this.calls.push({ name: 'undo', pane: this.tools.pane }); Object.assign(this.document(), { count: 0, canUndo: false, canRedo: true }); this.notify(); }
    redoDrawing() { this.calls.push({ name: 'redo', pane: this.tools.pane }); Object.assign(this.document(), { count: 1, canUndo: true, canRedo: false }); this.notify(); }
    clearDrawing() { this.calls.push({ name: 'clear', pane: this.tools.pane }); Object.assign(this.document(), { count: 0, canUndo: true, canRedo: false }); this.notify(); }
    flushDrawings() { this.calls.push({ name: 'flush' }); }
    endDrawingSession() { this.calls.push({ name: 'endSession' }); this.tools.mode = 'off'; this.documents.forEach(doc => { doc.canUndo = false; doc.canRedo = false; }); this.notify(); }
    setMarkerMode(on) { this.state.markerMode = !!on; this.notify(); }
    clearMarkers() { this.state.markers = []; this.notify(); }
    setFloors(left, right) { this.state.leftFloor = +left; this.state.rightFloor = +right; this.notify(); }
    swapFloors() {
      const id = this.state.mapId, left = this.state.leftFloor, right = this.state.rightFloor, leftKey = [id,0,left].join('|'), rightKey = [id,1,right].join('|');
      const leftRecord = this.documents.get(leftKey) || { count: 0, canUndo: false, canRedo: false }, rightRecord = this.documents.get(rightKey) || { count: 0, canUndo: false, canRedo: false };
      this.documents.delete(leftKey); this.documents.delete(rightKey); this.state.leftFloor = right; this.state.rightFloor = left;
      this.documents.set([id,0,right].join('|'), rightRecord); this.documents.set([id,1,left].join('|'), leftRecord);
      this.calls.push({ name: 'swapFloors' }); this.notify();
    }
    setSplit(on) { this.state.split = !!on && this.meta.floors.length > 1; if (!this.state.split) this.tools.pane = 0; this.notify(); }
    setAngle(value) { this.state.angle = value; this.notify(); }
    setLayers(value) { this.state.layers = value; this.notify(); }
    zoom(value) { this.state.scale *= value; this.notify(); } fit() { this.state.scale = 1; this.state.angle = 0; this.notify(); }
  }
  const document = { getElementById: id => nodes[id], querySelectorAll, createElement: () => new Node(), addEventListener(type, fn) { documentEvents[type] = fn; }, hidden: false };
  const window = { MobileMapData: { maps }, MobileMapEngine: Engine, addEventListener(type, fn) { windowEvents[type] = fn; } };
  vm.runInNewContext(source, { window, document, localStorage: { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) }, location: { reload() {} }, setTimeout() { return ++timer; }, clearTimeout() {}, console });
  return { nodes, values, window, document, windowEvents, documentEvents, get engine() { return engine; } };
}
(async () => {
  let env = setup(); await tick(); const { nodes } = env;
  assert.equal(nodes['drawing-toolbar'].hidden, true); assert.equal(nodes['drawing-button'].disabled, false);
  nodes['marker-button'].fire('click'); assert.equal(env.engine.state.markerMode, true);
  nodes['drawing-button'].fire('click'); assert.equal(env.engine.tools.mode, 'pen'); assert.equal(env.engine.state.markerMode, false);
  assert.equal(nodes['drawing-toolbar'].hidden, false); assert.equal(nodes['floor-chips'].hidden, true); assert.equal(nodes['compare-floors'].hidden, true); assert.equal(nodes['view-actions'].hidden, true);
  assert.ok(html.indexOf('id="drawing-toolbar"') > html.indexOf('<footer')); assert.ok(html.indexOf('id="drawing-toolbar"') < html.indexOf('</footer>'));
  assert.match(nodes['drawing-status'].textContent, /双指移动地图/);
  cases.push('drawing is opt-in, excludes marker editing and replaces the existing bottom toolbar inside the black frame without a map overlay');

  nodes['drawing-color'].value = '#3366cc'; nodes['drawing-color'].fire('input'); nodes['drawing-width'].value = '8'; nodes['drawing-width'].fire('change');
  assert.equal(env.engine.tools.color, '#3366cc'); assert.equal(env.engine.tools.width, 8);
  nodes['drawing-eraser'].fire('click'); assert.equal(env.engine.tools.mode, 'eraser'); assert.equal(nodes['drawing-eraser'].getAttribute('aria-pressed'), 'true');
  nodes['drawing-pen'].fire('click'); assert.equal(env.engine.tools.mode, 'pen');
  env.window.mobileApp.saveState(); const saved = JSON.parse(env.values.get('r6calls.mobile.v1')); assert.equal('drawing' in saved.views.bank, false);
  const tools = JSON.parse(env.values.get('r6calls.mobile.drawingTools.v1')); assert.equal(tools.color, '#3366cc'); assert.equal(tools.width, 8);
  const restored = setup({ values: [...env.values] }); await tick(); assert.equal(restored.engine.tools.color, '#3366cc'); assert.equal(restored.engine.tools.width, 8); assert.equal(restored.engine.tools.mode, 'off');
  cases.push('color, pen width and eraser controls call the engine; tool preferences survive UI restart while transient drawing controls are excluded from view state');

  nodes['compare-button'].fire('click'); assert.equal(nodes['drawing-pane'].children.length, 2);
  assert.match(nodes['drawing-pane'].children[0].textContent, /左.*1F/); assert.match(nodes['drawing-pane'].children[1].textContent, /右.*2F/);
  Object.assign(env.engine.document(), { count: 2, canUndo: true, canRedo: false }); env.engine.notify(); assert.equal(nodes['drawing-clear'].disabled, false);
  nodes['drawing-pane'].value = '1'; nodes['drawing-pane'].fire('change'); assert.equal(env.engine.tools.pane, 1); assert.equal(nodes['drawing-clear'].disabled, true);
  Object.assign(env.engine.document(), { count: 1, canUndo: true, canRedo: false }); env.engine.notify();
  nodes['drawing-undo'].fire('click'); assert.equal(env.engine.calls.at(-1).name, 'undo'); assert.equal(env.engine.calls.at(-1).pane, 1); assert.equal(nodes['drawing-redo'].disabled, false);
  assert.match(html, /id="drawing-redo"[^>]*aria-label="前进"/); nodes['drawing-redo'].fire('click'); assert.equal(env.engine.calls.at(-1).name, 'redo'); assert.equal(nodes['drawing-redo'].disabled, true);
  nodes['drawing-clear'].fire('click'); assert.equal(env.engine.calls.at(-1).name, 'clear'); assert.equal(env.engine.calls.at(-1).pane, 1); assert.equal(nodes['drawing-undo'].disabled, false);
  nodes['drawing-pane'].value = '0'; nodes['drawing-pane'].fire('change'); assert.equal(env.engine.document().count, 2);
  cases.push('left and right floor labels identify the selected floor; undo, forward and clear leave a different floor unchanged');

  nodes['drawing-done'].fire('click'); assert.equal(env.engine.tools.mode, 'off'); assert.equal(nodes['drawing-toolbar'].hidden, true); assert.equal(nodes['compare-floors'].hidden, false); assert.equal(nodes['view-actions'].hidden, false);
  nodes['drawing-button'].fire('click'); nodes['marker-button'].fire('click'); assert.equal(env.engine.tools.mode, 'off'); assert.equal(env.engine.state.markerMode, true);
  nodes['drawing-button'].fire('click'); nodes['rotation-button'].fire('click'); assert.equal(env.window.mobileApp.handleBack(), true); assert.equal(env.engine.tools.mode, 'pen');
  assert.equal(env.window.mobileApp.handleBack(), true); assert.equal(env.engine.tools.mode, 'off');
  nodes['drawing-button'].fire('click'); nodes['hide-controls'].fire('click'); assert.equal(env.engine.tools.mode, 'off'); assert.equal(env.engine.document().count, 2);
  env.window.mobileApp.handleBack(); nodes['drawing-button'].fire('click'); nodes['map-switch'].fire('click'); assert.equal(env.engine.tools.mode, 'off');
  nodes['map-search'].value = 'House'; nodes['map-search'].fire('input'); nodes['map-grid'].children[0].fire('click'); await tick(); assert.equal(env.engine.state.mapId, 'house'); assert.equal(env.engine.tools.mode, 'off');
  assert.equal(env.engine.documents.get('bank|0|1').count, 2);
  cases.push('done, marker activation, Back, hiding tools and changing maps end drawing while restoring ordinary controls and retaining per-map documents');

  env.engine.state.markers = [{ id: 'keep', x: 20, y: 30 }]; Object.assign(env.engine.document(), { count: 1, canUndo: true }); env.engine.tools.mode = 'pen'; env.engine.notify();
  env.window.mobileApp.onAppLeave(); assert.equal(env.engine.document().count, 1); assert.equal(env.engine.tools.mode, 'off'); assert.equal(env.engine.state.markers.length, 1); assert.equal(env.engine.document().canUndo, false); assert.equal(env.engine.document().canRedo, false);
  env.windowEvents.pagehide(); assert.equal(env.engine.document().count, 1);
  env.document.hidden = true; env.documentEvents.visibilitychange(); assert.equal(env.engine.document().count, 1);
  assert.equal(env.engine.calls.filter(call => call.name === 'endSession').length, 3); assert.equal(env.engine.calls.filter(call => call.name === 'flush').length, 0);
  const afterLeave = JSON.parse(env.values.get('r6calls.mobile.v1')); assert.equal(afterLeave.views.house.markers.length, 1); assert.equal('drawing' in afterLeave.views.house, false);
  cases.push('native app-leave, pagehide and hidden visibility delegate session end to clear undo and redo history while retaining final strokes and markers');

  env = setup({ unsupported: true }); await tick(); assert.equal(env.nodes['drawing-button'].disabled, true); env.nodes['drawing-button'].fire('click'); assert.equal(env.nodes['drawing-toolbar'].hidden, true); env.nodes['compare-button'].fire('click'); assert.equal(env.engine.state.split, true);
  cases.push('older test or unsupported engines disable drawing without breaking map startup and comparison controls');

  env = setup(); await tick(); env.nodes['compare-button'].fire('click'); env.nodes['drawing-button'].fire('click');
  Object.assign(env.engine.document(), { count: 2, canUndo: true, canRedo: false }); env.engine.setFloors(1,1);
  env.nodes['drawing-pane'].value = '1'; env.nodes['drawing-pane'].fire('change');
  assert.match(env.nodes['drawing-status'].textContent, /^右 · 1F · 0 笔/); assert.equal(env.nodes['drawing-undo'].disabled, true);
  Object.assign(env.engine.document(), { count: 1, canUndo: true, canRedo: false }); env.engine.notify(); env.nodes['drawing-clear'].fire('click');
  assert.equal(env.engine.document().count, 0); assert.equal(env.engine.documents.get('bank|0|1').count, 2);
  env.nodes['drawing-undo'].fire('click'); assert.equal(env.nodes['drawing-redo'].disabled, false);
  env.nodes['drawing-pane'].value = '0'; env.nodes['drawing-pane'].fire('change'); assert.match(env.nodes['drawing-status'].textContent, /^左 · 1F · 2 笔/); assert.equal(env.nodes['drawing-redo'].disabled, true);
  env.nodes['drawing-pane'].value = '1'; env.nodes['drawing-pane'].fire('change'); env.nodes['drawing-redo'].fire('click'); assert.equal(env.engine.document().count, 1); assert.equal(env.engine.documents.get('bank|0|1').count, 2);
  assert.match(html, /id="drawing-clear"[^>]*aria-label="清除当前视窗当前楼层的笔迹"/); assert.doesNotMatch(html, /共享笔迹/);
  cases.push('same-floor windows display independent draft counts and route clear, undo and forward to the current window without altering the other draft');

  Object.assign(env.engine.document(), { count: 1, canUndo: false, canRedo: true }); env.engine.setDrawingPane(0);
  env.nodes['swap-floors'].fire('click'); assert.equal(env.engine.calls.at(-1).name, 'swapFloors'); assert.equal(env.engine.state.leftFloor, 1); assert.equal(env.engine.state.rightFloor, 1);
  assert.equal(env.engine.tools.pane, 0); assert.match(env.nodes['drawing-status'].textContent, /^左 · 1F · 1 笔/); assert.equal(env.nodes['drawing-undo'].disabled, true); assert.equal(env.nodes['drawing-redo'].disabled, false);
  env.nodes['drawing-pane'].value = '1'; env.nodes['drawing-pane'].fire('change'); assert.match(env.nodes['drawing-status'].textContent, /^右 · 1F · 2 笔/); assert.equal(env.nodes['drawing-undo'].disabled, false); assert.equal(env.nodes['drawing-redo'].disabled, true);
  cases.push('same-floor swapping calls the dedicated swap API and moves draft counts and history while keeping the selected physical window');

  assert.equal(env.nodes['drawing-priority-badge'].hidden, false); env.nodes['drawing-done'].fire('click'); assert.equal(env.nodes['drawing-priority-badge'].hidden, false);
  const footerStart = html.indexOf('<footer'), footerEnd = html.indexOf('</footer>'), priorityIndex = html.indexOf('id="drawing-priority-badge"');
  assert.ok(priorityIndex > footerStart && priorityIndex < footerEnd); assert.match(html, /id="drawing-priority-badge"[^>]*>笔迹：左侧优先保存/);
  assert.match(html, /同层双视图分别编辑，保存以左侧为准；交换笔迹后仍左侧优先/);
  env.nodes['compare-button'].fire('click'); assert.equal(env.nodes['drawing-priority-badge'].hidden, true); env.nodes['compare-button'].fire('click'); assert.equal(env.nodes['drawing-priority-badge'].hidden, false);
  env.engine.setFloors(1,2); assert.equal(env.nodes['drawing-priority-badge'].hidden, true); env.engine.setDrawingPane(0); Object.assign(env.engine.document(), { count: 2, canUndo: true, canRedo: false });
  env.engine.setDrawingPane(1); Object.assign(env.engine.document(), { count: 3, canUndo: true, canRedo: false }); env.engine.setDrawingPane(0);
  env.nodes['swap-floors'].fire('click'); assert.match(env.nodes['drawing-status'].textContent, /^左 · 2F · 3 笔/); assert.equal(env.nodes['drawing-priority-badge'].hidden, true);
  env.nodes['drawing-clear'].fire('click'); assert.equal(env.engine.documents.get('bank|1|1').count, 2);
  cases.push('the visible left-save-priority badge stays inside the footer with drawing on or off and after same-floor swapping, and hides for single or different-floor views');

  const report = { pass: true, scope: 'Node VM executes shipped UI with simulated DOM and drawing engine; no actual browser rendering or Android device test', cases };
  fs.writeFileSync(path.join(__dirname, 'mobile-drawing-ui-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
