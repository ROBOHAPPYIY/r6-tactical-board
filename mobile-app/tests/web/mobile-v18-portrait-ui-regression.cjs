const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const { JSDOM } = require('jsdom');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const read = name => fs.readFileSync(path.join(web, name), 'utf8');
const html = read('index.html'), source = read('ui-layout.js'), css = read('portrait.css');
const cases = [];

function fixture(options = {}) {
  const dom = new JSDOM(html, { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only' });
  const win = dom.window, doc = win.document, byId = id => doc.getElementById(id), app = byId('app');
  let now = 0, serial = 0, callbacks = [], browseCalls = 0, moreCalls = 0;
  const timers = new Map(), transactions = [], completions = [], changes = [];
  const media = { matches: options.mediaPortrait ?? false, addEventListener() {}, removeEventListener() {} };
  win.matchMedia = query => query.includes('reduced-motion') ? { matches: !!options.reducedMotion } : media;
  Object.defineProperty(win, 'innerWidth', { value: options.width || 390, writable: true, configurable: true });
  Object.defineProperty(win, 'innerHeight', { value: options.height || 844, writable: true, configurable: true });
  if (options.screenOrientation) Object.defineProperty(win.screen, 'orientation', { value: options.screenOrientation, configurable: true });
  if (options.native) win.__R6_DEVICE_ORIENTATION__ = options.native;
  win.setTimeout = (fn, delay) => { const id = ++serial; timers.set(id, { at: now + (Number(delay) || 0), fn }); return id; };
  win.clearTimeout = id => timers.delete(id);
  win.requestAnimationFrame = fn => win.setTimeout(() => fn(now), 16);
  win.cancelAnimationFrame = win.clearTimeout;
  win.ResizeObserver = class {
    constructor(callback) { this.callback = callback; callbacks.push(this); }
    observe() {} disconnect() { callbacks = callbacks.filter(value => value !== this); }
  };
  byId('bottombar').getBoundingClientRect = () => ({ height: options.footerHeight || 52 });
  byId('annotations-panel').getBoundingClientRect = () => ({ height: 360 });
  const engine = {
    beginLayoutChange() { const token = { number: transactions.length + 1 }; transactions.push({ token, time: now }); return token; },
    endLayoutChange(token) { completions.push({ token, time: now, layout: app.dataset.layout }); return true; }
  };
  win.eval(source);
  const ui = win.MobileUILayout.create({ root: app, engine, onLayout: value => changes.push(value), onBrowse: () => { browseCalls++; }, onMoreOpen: () => { moreCalls++; } });
  function advance(ms) {
    const until = now + ms;
    while (true) {
      const due = [...timers].filter(([, task]) => task.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      now = due[1].at; timers.delete(due[0]); due[1].fn();
    }
    now = until;
  }
  function native(orientation, sequence) { win.dispatchEvent(new win.CustomEvent('r6-device-orientation', { detail: { orientation, rotation: orientation === 'portrait' ? 0 : 90, sequence } })); }
  function resize(width, height, portrait) { win.innerWidth = width; win.innerHeight = height; media.matches = portrait; win.dispatchEvent(new win.Event('resize')); }
  function close() { ui.destroy(); win.close(); }
  return { win, doc, app, byId, ui, native, resize, media, advance, transactions, completions, changes, observers: () => callbacks, timers, browseCalls: () => browseCalls, moreCalls: () => moreCalls, close };
}

function run() {
  const f = fixture({ native: { orientation: 'portrait', rotation: 0, sequence: 1 }, screenOrientation: { type: 'landscape-primary' } });
  try {
    f.advance(16);
    assert(f.ui.isPortrait()); assert.equal(f.app.dataset.layout, 'portrait'); assert(f.app.classList.contains('portrait-ui'));
    assert.deepEqual([...f.byId('portrait-nav').children].map(node => node.id), ['portrait-browse', 'marker-button', 'drawing-button', 'compare-button', 'layers-button']);
    assert.deepEqual([...f.byId('portrait-more-actions').children].map(node => node.id), ['fit-map', 'rotation-button', 'hide-controls', 'plan-open']);
    assert.equal(f.byId('pen-mode-toggle').closest('#drawing-tools-scroll'), f.byId('drawing-tools-scroll'));
    assert.equal(f.byId('drawing-toolbar').hidden, true);
    assert.deepEqual([...f.byId('view-actions').children].map(node => node.id), ['zoom-controls', 'recenter-map']);
    for (const id of ['marker-button', 'drawing-button', 'compare-button', 'recenter-map', 'fit-map', 'rotation-button', 'layers-button', 'hide-controls', 'pen-mode-toggle', 'plan-open']) assert.equal(f.doc.querySelectorAll('#' + id).length, 1);
    assert.equal(f.ui.paneName(0), '上'); assert.equal(f.ui.paneName(1), '下');
    assert.equal(f.app.style.getPropertyValue('--portrait-footer-height'), '52px');
    cases.push('native portrait wins over contradictory screen and viewport; five thumb entries, direct recenter beside zoom and four More actions reuse unique controls while pen mode stays in the opt-in drawing toolbar');

    let fitClicks = 0; const fit = f.byId('fit-map'); fit.addEventListener('click', () => { fitClicks++; });
    f.byId('portrait-more-button').click(); assert.equal(f.byId('portrait-more-panel').hidden, false); assert.equal(f.moreCalls(), 1);
    fit.click(); assert.equal(fitClicks, 1); assert(f.byId('portrait-more-panel').hidden);
    f.byId('portrait-more-button').click(); assert.equal(f.ui.handleBack(), true); assert.equal(f.ui.handleBack(), false); assert.equal(f.doc.activeElement, f.byId('portrait-more-button'));
    f.byId('portrait-more-button').click(); f.doc.dispatchEvent(new f.win.Event('pointerdown', { bubbles: true })); assert(f.byId('portrait-more-panel').hidden);
    f.byId('portrait-more-button').click(); f.doc.dispatchEvent(new f.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); assert(f.byId('portrait-more-panel').hidden);
    f.byId('portrait-browse').click(); assert.equal(f.browseCalls(), 1);
    cases.push('More runs original fit listener once, closes on action/outside/Escape/Back, restores focus, and Browse delegates session cleanup to the app');

    for (const mode of ['drawing', 'annotations', 'markers']) {
      const state = { split: true, leftFloor: 1, rightFloor: 1, drawing: { mode: mode === 'drawing' ? 'pen' : 'off' }, annotations: { mode: mode === 'annotations' ? 'edit' : 'off' }, markerMode: mode === 'markers' };
      f.byId('compare-floors').hidden = true; f.byId('view-actions').hidden = true; f.ui.render(state);
      assert.equal(f.byId('floor-chips').hidden, true); assert.equal(f.byId('compare-floors').hidden, false); assert.equal(f.byId('view-actions').hidden, false);
      assert.equal(f.byId('portrait-browse').getAttribute('aria-pressed'), 'false');
      for (const id of ['view-actions','floor-chips','compare-floors']) assert.equal(f.byId(id).parentElement, f.byId('portrait-more-panel'));
      f.byId('portrait-more-button').click(); assert(!f.byId('portrait-more-panel').hidden); assert(f.ui.handleBack());
    }
    f.ui.render({ split: false, drawing: { mode: 'off' }, annotations: { mode: 'off' }, markerMode: false });
    assert.equal(f.byId('floor-chips').hidden, false); assert.equal(f.byId('compare-floors').hidden, true);
    assert.equal(f.byId('floor-chips').parentElement, f.byId('bottombar'));
    assert.match(f.byId('drawing-priority-badge').getAttribute('aria-label'), /上方对应横屏左侧/);
    assert.equal(f.byId('left-floor-caption').textContent, '上'); assert.equal(f.byId('right-floor-caption').textContent, '下');
    cases.push('floor selection and zoom remain reachable in pen, icon and red-point modes; upper/lower labels explicitly preserve upper=landscape-left persistence priority');

    f.advance(100);
    const mutations = new f.win.MutationObserver(() => {}); mutations.observe(f.app, { subtree: true, attributes: true, childList: true, characterData: true });
    for (let i = 0; i < 100; i++) f.ui.render({ split: false, scale: 1 + i / 50, x: i, y: -i, drawing: { mode: 'off' }, annotations: { mode: 'off' }, markerMode: false });
    assert.equal(mutations.takeRecords().length, 0); mutations.disconnect();
    cases.push('100 pan/zoom state renders with the same UI state produce zero additional DOM mutations or text replacement');

    const beforeTool = f.transactions.length, beforeToolEnds = f.completions.length;
    f.ui.render({ split: false, drawing: { mode: 'pen' }, annotations: { mode: 'off' } });
    assert.equal(f.transactions.length, beforeTool + 1); assert.equal(f.completions.length, beforeToolEnds + 1);
    f.byId('drawing-shape-cancel').hidden = false;
    f.ui.render({ split: false, drawing: { mode: 'pen' }, annotations: { mode: 'off' } });
    assert.equal(f.transactions.length, beforeTool + 1); assert.equal(f.completions.length, beforeToolEnds + 1);
    assert(f.app.classList.contains('portrait-shape-pending'));
    f.byId('drawing-shape-cancel').hidden = true;
    f.ui.render({ split: false, drawing: { mode: 'off' }, annotations: { mode: 'off' } });
    cases.push('portrait tool-row geometry finishes synchronously so the next tap is available; geometric-shape progress only swaps a grid button and opens no engine transaction');

    const startTransactions = f.transactions.length, startCompletions = f.completions.length;
    f.resize(844, 390, false); f.advance(40); f.native('landscape', 2); f.advance(20);
    f.ui.render({ split: false, drawing: { mode: 'pen' }, annotations: { mode: 'off' } });
    assert.equal(f.transactions.length, startTransactions + 1); assert.equal(f.completions.length, startCompletions);
    f.advance(75); assert.equal(f.completions.length, startCompletions); f.advance(1);
    assert.equal(f.ui.isPortrait(), false); assert.equal(f.completions.length, startCompletions + 1);
    assert.equal(f.completions.at(-1).token, f.transactions.at(-1).token);
    assert.equal(f.byId('fit-map'), fit); assert.equal(fit.parentNode.id, 'zoom-controls');
    assert.deepEqual([...f.doc.querySelector('.top-actions').children].map(node => node.id), ['compare-button', 'marker-button', 'drawing-button', 'layers-button', 'plan-open']);
    assert.equal(f.ui.paneName(0), '左'); assert.equal(f.ui.paneName(1), '右');
    assert.equal(f.byId('portrait-nav').hidden, true); assert.equal(f.byId('left-floor-caption').textContent, '左');
    cases.push('OS resize, delayed native orientation and an editing-state change coalesce into one public engine transaction; landscape restores exact original nodes, order and labels');

    const before = f.changes.length;
    f.native('portrait', 3); f.advance(30); f.native('landscape', 4); f.advance(30); f.native('portrait', 5);
    f.native('landscape', 4); f.native('landscape', 5); f.advance(96);
    assert(f.ui.isPortrait()); assert.equal(f.changes.length, before + 1);
    assert.equal(f.byId('fit-map'), fit); assert.equal(fit.parentNode.id, 'portrait-more-actions');
    assert.equal(f.completions.at(-1).layout, 'portrait');
    cases.push('rapid physical rotation settles only the latest sequence; duplicate/stale native events cannot revert the layout or duplicate controls');

    f.app.classList.add('annotations-panel-open'); f.byId('annotations-panel').hidden = false;
    f.ui.render({ split: true, leftFloor: 2, rightFloor: 3, annotations: { mode: 'edit' }, drawing: { mode: 'off' } }); f.advance(96);
    assert.equal(f.app.style.getPropertyValue('--portrait-sheet-actual-height'), '360px');
    assert.equal(f.byId('marker-button').getAttribute('aria-pressed'), 'true');
    f.app.classList.remove('annotations-panel-open'); f.byId('annotations-panel').hidden = true;
    f.ui.render({ split: true, leftFloor: 2, rightFloor: 3, annotations: { mode: 'edit' }, drawing: { mode: 'off' } }); f.advance(96);
    assert.equal(f.app.style.getPropertyValue('--portrait-sheet-actual-height'), '');
    cases.push('bottom-sheet opening measures its actual height for reserved map space and closing clears the reservation without changing annotation state');

    const completions = f.completions.length;
    f.native('landscape', 6); f.ui.destroy(); f.advance(1000);
    assert.equal(f.completions.length, completions + 1); assert.equal(f.observers().length, 0); assert.equal(f.timers.size, 0);
    assert.equal(fit.parentNode.id, 'zoom-controls'); assert.equal(f.doc.querySelectorAll('.portrait-pen-label').length, 0); assert.equal(f.app.dataset.layout, undefined);
    f.native('portrait', 100); f.advance(100); assert.equal(f.app.dataset.layout, undefined);
    cases.push('destroy closes the pending transaction, restores controls and removes listeners/observers/timers; late native events cannot change the disposed layout');
  } finally { f.close(); }

  const keyboard = fixture({ mediaPortrait: true, width: 390, height: 844 });
  try {
    keyboard.advance(16); assert(keyboard.ui.isPortrait());
    keyboard.byId('annotation-search').focus(); keyboard.resize(390, 340, false); keyboard.advance(96); assert(keyboard.ui.isPortrait());
    keyboard.byId('annotation-search').blur(); keyboard.advance(340); assert(keyboard.ui.isPortrait());
    keyboard.resize(390, 844, true); keyboard.advance(96); assert(keyboard.ui.isPortrait());
    keyboard.resize(844, 390, false); keyboard.advance(96); assert.equal(keyboard.ui.isPortrait(), false);
    cases.push('legacy matchMedia fallback holds portrait during IME shrink and delayed keyboard dismissal, then resumes physical aspect detection after viewport recovery');
  } finally { keyboard.close(); }

  const screen = { type: 'portrait-primary', addEventListener() {}, removeEventListener() {} };
  const physical = fixture({ mediaPortrait: false, screenOrientation: screen, reducedMotion: true });
  try {
    physical.advance(16); assert(physical.ui.isPortrait()); assert.equal(physical.app.classList.contains('ui-layout-switching'), false);
    physical.byId('annotation-search').focus(); screen.type = 'landscape-primary'; physical.resize(844, 390, false); physical.advance(96);
    assert.equal(physical.ui.isPortrait(), false);
    cases.push('screen.orientation beats IME/media fallback when native is absent, and reduced-motion omits the chrome animation class');
  } finally { physical.close(); }

  const held = fixture({ native: { orientation: 'portrait', rotation: 0, sequence: 1 } });
  try {
    const browseState = { split: false, drawing: { mode: 'off' }, annotations: { mode: 'off' } };
    const editState = { split: false, drawing: { mode: 'off' }, annotations: { mode: 'edit' } };
    const fire = (name, id) => {
      const event = new held.win.Event(name, { bubbles: true, cancelable: true });
      Object.assign(event, { pointerId: id, pointerType: 'touch', button: 0 });
      held.byId(name === 'pointerdown' ? 'map-left' : 'map-stage').dispatchEvent(event);
    };
    held.ui.render(browseState);
    const beforeHold = held.transactions.length;
    fire('pointerdown', 1001); held.byId('annotation-toolbar').hidden = false; held.ui.render(editState);
    assert(held.app.classList.contains('portrait-defer-annotation-tools')); assert.equal(held.app.classList.contains('portrait-annotations'), false);
    assert.equal(held.transactions.length, beforeHold);
    held.observers().forEach(observer => observer.callback()); assert.equal(held.transactions.length, beforeHold);
    let pointerCommitted = false;
    held.byId('map-stage').addEventListener('pointerup', () => {
      held.ui.render(editState); pointerCommitted = true;
      assert.equal(held.transactions.length, beforeHold, 'capture cleanup must not reset the engine before pointerup commits');
    }, { once: true });
    fire('pointerup', 1001); assert(pointerCommitted); assert(held.app.classList.contains('portrait-defer-annotation-tools'));
    held.advance(0); assert.equal(held.app.classList.contains('portrait-defer-annotation-tools'), false); assert(held.app.classList.contains('portrait-annotations'));
    assert.equal(held.transactions.length, beforeHold + 1); assert.equal(held.completions.at(-1).token, held.transactions.at(-1).token);
    held.ui.render(browseState); fire('pointerdown', 1002); held.ui.render(editState);
    assert(held.app.classList.contains('portrait-defer-annotation-tools'));
    held.native('landscape', 2); assert.equal(held.app.classList.contains('portrait-defer-annotation-tools'), false);
    held.advance(96); assert.equal(held.ui.isPortrait(), false);
    cases.push('a browse long-press keeps the old footer and skips duplicate ResizeObserver work until pointerup commits; expansion runs after propagation, while native rotation immediately clears the hold');
  } finally { held.close(); }

  const styleDom = new JSDOM('<!doctype html><style></style>');
  styleDom.window.document.querySelector('style').textContent = css;
  assert(styleDom.window.document.styleSheets[0].cssRules.length > 80);
  assert.match(css, /\.portrait-ui \.map-pane\+#right-pane\{border-left:0;border-top:/);
  assert.match(css, /\.portrait-ui \.map-stage\{[\s\S]*?flex-direction:column;[\s\S]*?transition:none!important/);
  assert.match(css, /\.portrait-ui \.map-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /\.portrait-ui \.drawing-toolbar\{[\s\S]*?display:flex;[^}]*overflow:hidden/);
  assert.match(css, /--portrait-sheet-height:50vh/); assert.match(css, /@supports\(height:min\(50dvh,430px\)\)/);
  assert.match(css, /\.portrait-ui \.annotation-property-actions\{top:0;min-height:52px;z-index:4/);
  assert.match(css, /@keyframes portrait-sheet-arrive\{from\{opacity:\.4;transform:translateY\(14px\)/);
  assert.match(css, /\.portrait-ui\.portrait-defer-annotation-tools #annotation-toolbar\{display:none!important\}/);
  assert.match(css, /\.portrait-ui\.portrait-defer-annotation-tools \.bottombar\{height:var\(--portrait-footer-height,var\(--portrait-footer-fallback\)\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert(!/engine\._/.test(source)); assert(!/MutationObserver/.test(source));
  styleDom.window.close();
  cases.push('portrait CSS parses and declares stacked panes, a single scrolling edit row, a scrollable property sheet with top actions, vh fallback and reduced-motion; UI uses no private engine fields');

  const result = {
    pass: true, cases,
    sourceHashes: Object.fromEntries(['index.html', 'ui-layout.js', 'portrait.css'].map(name => [name, crypto.createHash('sha256').update(read(name)).digest('hex')])),
    scope: 'Production DOM/controller under Node/JSDOM and deterministic timer/layout stubs; CSS declarations parse and contracts are inspected. No real CSS layout, touch hardware, Android IME, sensor stream, FPS or transition appearance verification.'
  };
  fs.writeFileSync(path.join(__dirname, 'mobile-v18-portrait-ui-regression.json'), JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify(result, null, 2));
}
try { run(); } catch (error) { console.error(error); process.exitCode = 1; }
