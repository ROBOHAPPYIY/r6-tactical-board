/* Actual application/controller under JSDOM. CSS visibility/width contracts and
   simulated orientation are checked; browser rendering and hardware are not. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const plain = value => JSON.parse(JSON.stringify(value)), cases = [];
const near = (a, b, label) => assert.ok(Math.abs(a - b) < 1e-6, `${label}: ${a} != ${b}`);
async function run() {
  const r = await fixture({ storage: { 'r6calls.mobile.taskGuide.v1': 'shown' }, silentObserver: true });
  const e = r.engine, n = r.byId, toggle = n('pen-mode-toggle'), footer = toggle.parentNode;
  const list = n('drawing-tools-scroll');
  const toolIds = () => [...list.querySelectorAll('button,select,#drawing-status')].map(node => node.id);
  const footerOrder = toolIds();
  const ids = id => [...n(id).children].map(node => node.id);
  let activations = 0; toggle.addEventListener('click', () => activations++);
  for (const link of r.doc.querySelectorAll('link[rel="stylesheet"]')) {
    const file = link.getAttribute('href'); if (!file || /^(?:https?:|\/)/.test(file)) continue;
    const style = r.doc.createElement('style'); style.textContent = fs.readFileSync(path.join(web, file), 'utf8'); r.doc.head.appendChild(style);
  }
  const css = node => r.win.getComputedStyle(node);
  function visible(node) {
    for (let current = node; current; current = current.parentElement) {
      if (current.hidden || css(current).display === 'none' || css(current).visibility === 'hidden') return false;
    }
    return true;
  }
  function unique() { assert.equal(n('pen-mode-toggle'), toggle); assert.equal(r.doc.querySelectorAll('#pen-mode-toggle').length, 1); }
  try {
    await r.orient(true); unique();
    assert.equal(n('portrait-more-panel').hidden, true); assert.equal(toggle.closest('#drawing-tools-scroll'), list);
    assert.equal(n('drawing-toolbar').hidden, true); assert.equal(visible(toggle), false);
    assert.deepEqual([...n('topbar').querySelectorAll('button')].filter(visible).map(node => node.id), ['map-switch', 'callout-search-open', 'export-open', 'portrait-more-button', 'global-settings-open']);
    assert.deepEqual(ids('portrait-more-actions'), ['fit-map', 'rotation-button', 'hide-controls', 'plan-open']);
    assert.equal(footer.closest('#drawing-tools-scroll'), list);
    cases.push('with More closed by default, the pen switch stays inside the drawing toolbar and the header exposes the map, search, share, More and settings');

    r.click('drawing-button'); await r.settle(); assert.equal(visible(toggle), true);
    const label = toggle.querySelector('.portrait-pen-mode-label');
    assert.equal(label.textContent, e.isPenModeActive() ? '笔模式' : '手模式');
    assert.equal(css(toggle).width, '44px'); assert.equal(css(toggle).height, '44px'); assert.equal(css(toggle).minWidth, '44px');
    assert.equal(css(toggle).flexDirection, 'column'); assert.equal(css(toggle).position, 'static');
    assert.equal(css(label).display, 'block'); assert.equal(css(label).fontSize, '10px');
    for (const icon of toggle.querySelectorAll('svg')) { assert.equal(css(icon).width, '20px'); assert.equal(css(icon).height, '20px'); }
    e.setPenMode('off');
    for (const mode of ['on', 'off']) {
      toggle.focus(); toggle.click(); assert.equal(n('portrait-more-panel').hidden, true);
      assert.equal(r.doc.activeElement, toggle); assert.equal(e.getPenMode(), mode);
      assert.equal(toggle.getAttribute('aria-pressed'), String(mode === 'on'));
      assert.match(toggle.getAttribute('aria-label'), mode === 'on' ? /当前笔模式/ : /当前手指操作/);
      assert.equal(e.isPenModeActive(), mode === 'on');
      assert.equal(label.textContent, e.isPenModeActive() ? '笔模式' : '手模式');
      assert.match(toggle.title, e.isPenModeActive() ? /^笔模式：用笔画，单指移图/ : /^手模式：手指也可画，双指移图/);
      assert.equal(css(toggle.querySelector('.icon-pen')).display, mode === 'on' ? 'block' : 'none');
      assert.equal(css(toggle.querySelector('.icon-finger')).display, mode === 'on' ? 'none' : 'block');
    }
    assert.equal(activations, 2);
    const modeObserver = new r.win.MutationObserver(() => {});
    modeObserver.observe(toggle, { attributes: true, childList: true, characterData: true, subtree: true });
    for (let i = 0; i < 100; i++) e.zoom(1);
    assert.equal(modeObserver.takeRecords().length, 0, '100 actual renderState calls with unchanged policy must not rewrite toggle attributes or label');
    modeObserver.disconnect();
    cases.push('after opening drawing, the 44px target shows its 20px glyph and dynamic 10px mode label matching the engine; one activation toggles once without losing focus, while 100 unchanged renders cause no toggle DOM writes');

    r.click('portrait-more-button'); assert.equal(n('portrait-more-panel').hidden, false);
    toggle.focus(); toggle.click();
    assert.equal(n('portrait-more-panel').hidden, true); assert.equal(n('portrait-more-button').getAttribute('aria-expanded'), 'false');
    assert.equal(r.doc.activeElement, toggle); assert.equal(e.getPenMode(), 'on'); assert.equal(activations, 3);
    cases.push('keyboard-style click without pointerdown closes an open More menu, preserves focus on the pen switch and changes policy exactly once through the original application handler');

    r.click('drawing-done'); await r.settle();
    e.setPenMode('off'); r.click('compare-button'); e.setFloors(1, 2); await e.flushDrawings(); await e.flushAnnotations(); await r.settle();
    e.fit(); r.click('drawing-button'); e.setDrawingShape('freehand'); r.stroke(0, [[.42, .46], [.58, .46]]); r.click('drawing-done'); await r.settle();
    const ink = plain(await e.getDrawingFloorSnapshot(1)); assert.equal(ink.strokes.length, 1);
    const camera = e.getState(); Object.assign(camera, { scale: 1.8, angle: 31, x: 37, y: -23 }); e.restoreState(camera); await r.settle();
    e.chooseAnnotation('equipment-attack-drone'); r.stroke(0, [[.5, .5]]);
    const formal = plain(await e.getAnnotationFloorSnapshot(1)); assert.equal(formal.records.length, 1);
    r.click('annotation-properties'); await r.settle();
    const note = n('annotation-note'); note.value = 'rotation keeps this unsaved property'; note.dispatchEvent(new r.win.Event('input', { bubbles: true }));
    assert.equal(e.getState().annotations.propertyPreview, true);
    const anchor = r.center(), pixels = r.effective(); e.setPenMode('on');
    assert.equal(e.getState().annotations.propertyPreview, true, 'test starts with an active property draft');
    for (let i = 0; i < 10; i++) {
      const portrait = i % 2 === 1; await r.orient(portrait); unique();
      assert.equal(e.getPenMode(), 'on'); assert.equal(toggle.getAttribute('aria-pressed'), 'true');
      assert.equal(label.textContent, e.isPenModeActive() ? '笔模式' : '手模式');
      assert.equal(n('annotation-property-form').hidden, false); assert.equal(note.value, 'rotation keeps this unsaved property');
      assert.equal(e.getState().annotations.propertyPreview, true);
      assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(1)), formal);
      assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), ink);
      r.center().forEach((value, index) => near(value, anchor[index], 'map center')); near(r.effective(), pixels, 'pixel scale');
      assert.equal(r.active(), null);
      if (portrait) {
        assert.equal(toggle.closest('#drawing-tools-scroll'), list);
        assert.equal(n('portrait-more-panel').hidden, true); assert.equal(visible(toggle), false);
      } else { assert.equal(toggle.parentNode, footer); assert.deepEqual(toolIds(), footerOrder); assert.equal(visible(toggle), false); }
    }
    assert.equal(activations, 3, 'relocation must not synthesize clicks');
    cases.push('ten orientation changes preserve the original drawing-toolbar node/order and hidden state during properties, pen policy, completed ink, formal annotations, unsaved live properties and rotated camera; transactions finish without ResizeObserver');

    r.click('annotation-properties-cancel'); await r.settle();
    assert.equal(e.getState().annotations.propertyPreview, false); assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(1)), formal);
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), ink);
    r.win.mobileApp.saveState(); const saved = JSON.parse(r.win.localStorage.getItem('r6calls.mobile.v1'));
    assert.equal(saved.currentMap, e.getState().mapId); assert.equal('drawing' in saved.views[saved.currentMap], false); assert.equal('annotations' in saved.views[saved.currentMap], false);
    cases.push('Cancel still discards the unsaved property preview after relocation; formal records and completed strokes stay unchanged and normal view saving does not absorb editing summaries');

    e.setAnnotationMode(false);
    r.click('portrait-more-button'); assert.equal(r.win.mobileApp.handleBack(), true);
    assert.equal(r.doc.activeElement, n('portrait-more-button')); assert.equal(n('portrait-more-panel').hidden, true);
    r.click('portrait-more-button'); r.doc.dispatchEvent(new r.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(r.doc.activeElement, n('portrait-more-button')); assert.equal(n('portrait-more-panel').hidden, true);
    r.click('drawing-button'); await r.settle(); toggle.focus(); toggle.click(); assert.equal(e.getPenMode(), 'off'); assert.equal(activations, 4);
    r.click('drawing-done'); await r.settle();
    const beforeX = e.getState().x, p = r.center(); r.stroke(0, [[p[0] - .02, p[1]], [p[0] + .02, p[1]]]); assert.notEqual(e.getState().x, beforeX);
    assert.equal(r.active(), null); assert.deepEqual(r.errors, []);
    cases.push('More retains Back/Escape focus restoration, while the direct pen switch still toggles once and a fresh map drag works after all orientation and preview operations');

    assert.equal(css(n('topbar')).gridTemplateColumns, 'minmax(0,1fr) auto'); assert.equal(css(n('topbar')).gap, '6px');
    assert.equal(css(n('topbar')).height, 'calc(52px + var(--safe-top))');
    assert.equal(css(n('view-actions')).minWidth, '132px'); assert.deepEqual(ids('view-actions'), ['zoom-controls', 'recenter-map']);
    assert.deepEqual(ids('portrait-nav'), ['portrait-browse', 'marker-button', 'drawing-button', 'compare-button', 'layers-button']);
    assert.equal(css(n('map-name')).whiteSpace, 'normal'); assert.equal(css(n('map-subtitle')).overflow, 'hidden');
    const budgets = [320, 360, 390].map(width => {
      const mapSlot = width - 20 - 4 * 44 - 6;
      // The inset rim takes no layout space. The label wraps beside the chevron.
      // At 375px and below the decorative mark and its gap are hidden.
      const textSlot = mapSlot - 10 - 12 - 5 - (width <= 375 ? 0 : 24 + 5);
      assert.ok(textSlot >= 6 * 13); assert.equal(mapSlot + 20 + 4 * 44 + 6, width);
      assert.ok((width - 20) / 5 >= 48); assert.ok(width - 24 - 8 >= 3 * 44 + 2 * 3);
      return { width, mapSlot, textSlot };
    });
    cases.push('320/360/390px static budgets retain four fixed header actions and space for at least three Chinese title characters; header height, five navigation slots and the separate 132px More zoom row meet the declared budgets');
    const report = { pass: true, cases, budgets, scope: 'Actual shipped HTML/styles/scripts, engine/controller and SVG in JSDOM with fake IndexedDB, synthetic orientation/pointers and silent ResizeObserver. Checks ancestor hidden/display declarations, public transactions, focus, handlers, drafts and static width budgets; no browser layout/pixel overlap, physical keyboard, real Huawei/M-Pencil input or device performance claim.' };
    const out = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? __dirname : path.resolve(__dirname, '../../../work');
    fs.writeFileSync(path.join(out, 'mobile-huawei-portrait-toggle-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify({ pass: true, cases: cases.length }));
  } finally { await r.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
