/* Integrated shipped page. Geometry/orientation/ResizeObserver are doubles;
   CSS parentage and width budgets do not establish rendered touch comfort. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const cases = [], plain = value => JSON.parse(JSON.stringify(value));
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-6, `${label}: ${a} != ${b}`);
async function run() {
  const r = await fixture({ storage: { 'r6calls.mobile.taskGuide.v1': 'shown' }, silentObserver: true });
  const e = r.engine, n = r.byId, button = n('pen-mode-toggle');
  const originalParent = button.parentNode, list = n('drawing-tools-scroll');
  const toolIds = () => [...list.querySelectorAll('button,select,#drawing-status')].map(node => node.id);
  const originalOrder = toolIds();
  const ids = id => [...n(id).children].map(node => node.id);
  const nav = ['portrait-browse', 'marker-button', 'drawing-button', 'compare-button', 'layers-button'];
  const more = ['fit-map', 'rotation-button', 'hide-controls', 'plan-open'];
  let buttonClicks = 0;
  button.addEventListener('click', () => buttonClicks++);
  function originalNode() {
    assert.equal(n('pen-mode-toggle'), button);
    assert.equal(r.doc.querySelectorAll('#pen-mode-toggle').length, 1);
  }
  function assertCamera(center, scale) {
    r.center().forEach((value, i) => near(value, center[i], 'normalized center'));
    near(r.effective(), scale, 'effective pixel scale');
  }
  try {
    assert.equal(originalParent.closest('#drawing-tools-scroll'), list);
    await r.orient(true);
    originalNode(); assert.equal(button.closest('#drawing-tools-scroll'), list); assert.equal(n('drawing-toolbar').hidden, true);
    assert.deepEqual(ids('portrait-nav'), nav); assert.deepEqual(ids('portrait-more-actions'), more);
    assert.deepEqual(ids('view-actions'), ['zoom-controls', 'recenter-map']);
    assert.equal([...n('bottombar').children].includes(button), false, 'pen switch belongs only to the opt-in toolbar, not the persistent floor/zoom row');
    assert.equal(n('portrait-more-panel').hidden, true);
    cases.push('portrait keeps the one original pen-mode node inside the initially hidden drawing toolbar; five navigation, four More actions and the original three zoom/recenter controls remain available');

    r.click('drawing-button'); await r.settle();
    e.setPenMode('off');
    for (const mode of ['on', 'off']) {
      r.click('portrait-more-button'); assert.equal(n('portrait-more-panel').hidden, false);
      button.click();
      assert.equal(e.getPenMode(), mode); assert.equal(e.isPenModeActive(), mode === 'on');
      assert.equal(button.getAttribute('aria-pressed'), String(mode === 'on'));
      assert.match(button.getAttribute('aria-label'), mode === 'on' ? /当前笔模式/ : /当前手指操作/);
      assert.equal(button.querySelector('.portrait-pen-mode-label').textContent, e.isPenModeActive() ? '笔模式' : '手模式');
      assert.equal(n('portrait-more-panel').hidden, true);
    }
    assert.equal(buttonClicks, 2);
    cases.push('clicking the drawing-toolbar pen control toggles the actual engine on then off once per click, updates its accessible state and closes an open More menu through presentation wiring');

    for (const link of r.doc.querySelectorAll('link[rel="stylesheet"]')) {
      const file = link.getAttribute('href'); if (!file || /^(?:https?:|\/)/.test(file)) continue;
      const style = r.doc.createElement('style'); style.textContent = fs.readFileSync(path.join(web, file), 'utf8'); r.doc.head.appendChild(style);
    }
    const css = node => r.win.getComputedStyle(node), label = button.querySelector('.portrait-pen-mode-label');
    assert.equal(label.textContent, e.isPenModeActive() ? '笔模式' : '手模式');
    assert.equal(css(button).position, 'static'); assert.equal(css(button).height, '44px'); assert.equal(css(button).minWidth, '44px');
    assert.equal(css(label).display, 'block');
    for (const mode of ['off', 'on']) {
      e.setPenMode(mode);
      assert.equal(e.isPenModeActive(), mode === 'on');
      assert.equal(label.textContent, e.isPenModeActive() ? '笔模式' : '手模式');
      assert.equal(button.getAttribute('aria-pressed'), String(e.isPenModeActive()));
      assert.equal(css(button.querySelector('.icon-pen')).display, mode === 'on' ? 'block' : 'none');
      assert.equal(css(button.querySelector('.icon-finger')).display, mode === 'on' ? 'none' : 'block');
    }
    assert.equal(css(n('portrait-more-actions')).gridTemplateColumns, 'repeat(2,minmax(0,1fr))');
    cases.push('the portrait drawing-toolbar control has a dynamic current-mode label matching the active engine policy, a static 44px target and exactly one visible mode glyph in either state; More retains its two-column grid');

    r.click('drawing-done'); await r.settle();
    e.setPenMode('off'); r.click('compare-button'); e.setFloors(1, 2);
    await e.flushDrawings(); await e.flushAnnotations(); await r.settle();
    r.click('drawing-button'); e.setDrawingShape('freehand'); e.fit();
    r.stroke(0, [[.42, .45], [.58, .45]]); r.click('drawing-done'); await r.settle();
    const ink = plain(await e.getDrawingFloorSnapshot(1)); assert.equal(ink.strokes.length, 1);
    const camera = e.getState(); Object.assign(camera, { scale: 1.7, angle: 27, x: -31, y: 19 }); e.restoreState(camera); await r.settle();
    const anchor = r.center(), pixels = r.effective(); e.setPenMode('on');
    for (let i = 0; i < 10; i++) {
      const portrait = i % 2 === 1; await r.orient(portrait); originalNode(); assertCamera(anchor, pixels);
      assert.equal(e.getPenMode(), 'on'); assert.equal(button.getAttribute('aria-pressed'), 'true');
      assert.equal(label.textContent, e.isPenModeActive() ? '笔模式' : '手模式');
      if (portrait) {
        assert.equal(button.closest('#drawing-tools-scroll'), list); assert.deepEqual(ids('portrait-nav'), nav);
        assert.deepEqual(ids('portrait-more-actions'), more); assert.deepEqual(ids('view-actions'), ['zoom-controls', 'recenter-map']);
      } else {
        assert.equal(button.parentNode, originalParent); assert.deepEqual(toolIds(), originalOrder);
        assert.equal(n('drawing-toolbar').hidden, true);
      }
      assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), ink);
      assert.equal(r.active(), null, 'orientation must close its public layout transaction even with silent ResizeObserver');
    }
    cases.push('ten physical-orientation simulations retain the original toolbar node/order, pen policy, completed floor ink and rotated camera without relying on ResizeObserver delivery');

    r.click('portrait-more-button'); assert.equal(r.win.mobileApp.handleBack(), true);
    assert.equal(n('portrait-more-panel').hidden, true); assert.equal(r.doc.activeElement, n('portrait-more-button'));
    r.click('portrait-more-button'); r.doc.dispatchEvent(new r.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(n('portrait-more-panel').hidden, true); assert.equal(r.doc.activeElement, n('portrait-more-button'));
    assert.equal(e.getPenMode(), 'on');
    r.click('drawing-button'); r.click('portrait-more-button'); button.click(); assert.equal(e.getPenMode(), 'off'); assert.equal(buttonClicks, 3);
    r.click('drawing-done'); await r.settle();
    const before = e.getState().x, p = r.center(); r.stroke(0, [[p[0] - .02, p[1]], [p[0] + .02, p[1]]]);
    assert.notEqual(e.getState().x, before); assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), ink);
    assert.equal(r.active(), null); assert.deepEqual(r.errors, []);
    cases.push('More still closes via Back/Escape with focus restored and no policy change; a subsequent toggle and immediate map drag work after repeated orientation with no duplicate toggle or persisted-ink change');

    assert.equal(css(n('portrait-nav')).gridTemplateColumns, 'repeat(5,minmax(0,1fr))');
    assert.equal(css(n('portrait-nav')).gap, '0');
    assert.equal(css(n('view-actions')).minWidth, '132px'); assert.equal(css(n('view-actions')).gap, '0');
    for (const id of ['zoom-out', 'zoom-in', 'recenter-map']) { assert.equal(css(n(id)).width, '44px'); assert.equal(css(n(id)).minWidth, '44px'); }
    assert.equal(css(n('portrait-more-panel')).width, '288px');
    assert.equal(css(n('portrait-more-panel')).maxWidth, 'calc(100% - 16px)');
    for (const width of [320, 360, 390]) {
      assert.ok((width - 20) / 5 >= 48, width + 'px keeps five 48px navigation slots');
      const floorBudget = width - 24 - 8;
      assert.ok(floorBudget >= 3 * 44 + 2 * 3, width + 'px floor budget retains two select targets and the 44px swap slot');
      assert.ok((Math.min(288, width - 16) - 18 - 2 - 7) / 2 >= 44, width + 'px More grid retains two 44px minimum columns');
    }
    const mobile = fs.readFileSync(path.join(web, 'mobile.css'), 'utf8');
    assert.doesNotMatch(mobile, /\.pen-mode-round\s*\{[^}]*position\s*:\s*absolute/, 'round control cannot return as a portrait footer overlay');
    assert.doesNotMatch(mobile, /padding-right\s*:\s*calc\(46px\s*\+\s*var\(--safe-right\)\)/, 'do not reserve footer width for a moved control');
    cases.push('320/360/390px static CSS budgets retain five navigation slots, the 132px three-target zoom group in More and full-width dual-floor allowance; the pen switch adds no footer inset or absolute overlay');

    const report = { pass: true, cases, scope: 'Shipped HTML/scripts, actual engine/controller, bundled SVG and fake IndexedDB in JSDOM with silent ResizeObserver and synthetic orientation/pointers. Node identity, handlers, public transaction completion, computed CSS declarations and static width arithmetic are checked. No browser layout, physical overlap measurement, Huawei/M-Pencil input, Android orientation, rendering or performance claim.' };
    const out = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? __dirname : path.resolve(__dirname, '../../../work');
    fs.writeFileSync(path.join(out, 'mobile-huawei-migration-layout-regression.json'), JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ pass: true, cases: cases.length }));
  } finally { await r.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
