/* Mode placement follows the opt-in ink toolbar. Real page/engine under JSDOM;
   geometry, orientation, touch and IndexedDB are explicit test doubles. */
'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const web = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? path.join(__dirname, '../mobile-app/web') : path.resolve(__dirname, '../../web');
const cases = [], plain = value => JSON.parse(JSON.stringify(value));
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);
async function run() {
  const r = await fixture({ storage: { 'r6calls.mobile.taskGuide.v1': 'shown' }, silentObserver: true });
  const e = r.engine, n = r.byId, button = n('pen-mode-toggle'), toolbar = n('drawing-toolbar');
  const list = n('drawing-tools-scroll');
  const toolIds = () => [...list.querySelectorAll('button,select,#drawing-status')].map(node => node.id);
  const order = toolIds(), label = button.querySelector('.portrait-pen-mode-label');
  for (const link of r.doc.querySelectorAll('link[rel="stylesheet"]')) {
    const file = link.getAttribute('href'); if (!file || /^(?:https?:|\/)/.test(file)) continue;
    const style = r.doc.createElement('style'); style.textContent = fs.readFileSync(path.join(web, file), 'utf8'); r.doc.head.appendChild(style);
  }
  const css = node => r.win.getComputedStyle(node), compact = value => value.replace(/\s+/g, '');
  function visible(node) { for (let item = node; item; item = item.parentElement) if (item.hidden || css(item).display === 'none' || css(item).visibility === 'hidden') return false; return true; }
  function single() { assert.equal(n('pen-mode-toggle'), button); assert.equal(button.closest('#drawing-tools-scroll'), list); assert.equal(r.doc.querySelectorAll('#pen-mode-toggle').length, 1); assert.deepEqual(toolIds(), order); }
  function stateLabel() {
    const active = e.isPenModeActive();
    assert.equal(label.textContent, active ? '笔模式' : '手模式'); assert.equal(button.getAttribute('aria-pressed'), String(active));
    assert.equal(css(button.querySelector('.icon-pen')).display, active ? 'block' : 'none');
    assert.equal(css(button.querySelector('.icon-finger')).display, active ? 'none' : 'block');
  }
  try {
    single(); assert.equal(toolbar.hidden, true); assert.equal(visible(button), false);
    assert.equal(n('topbar').contains(button), false); assert.equal([...n('bottombar').children].includes(button), false);
    await r.orient(true); single(); assert.equal(toolbar.hidden, true); assert.equal(visible(button), false);
    assert.equal(css(n('topbar')).gridTemplateColumns, 'minmax(0,1fr) auto');
    cases.push('browse hides the unique mode switch through the original drawing-toolbar hidden ancestor in both orientations; it occupies no persistent header or floor/zoom slot');

    r.click('drawing-button'); await r.settle(); assert.equal(toolbar.hidden, false); assert.equal(visible(button), true);
    e.setPenMode('off'); let clicks = 0; button.addEventListener('click', () => clicks++);
    for (const mode of ['on', 'off']) { button.click(); assert.equal(e.getPenMode(), mode); stateLabel(); }
    assert.equal(clicks, 2); r.click('drawing-eraser'); assert.equal(e.getState().drawing.mode, 'eraser'); assert.equal(visible(button), true); stateLabel();
    r.click('drawing-pen'); assert.equal(e.getState().drawing.mode, 'pen'); stateLabel();
    cases.push('opening ink tools reveals the same mode switch for pen and eraser; each click changes only the input policy once and the dynamic label/ARIA/single glyph agree with the engine');

    assert.equal(css(button).width, '44px'); assert.equal(css(button).height, '44px'); assert.equal(css(button).minWidth, '44px');
    assert.equal(css(label).fontSize, '10px'); for (const icon of button.querySelectorAll('svg')) { assert.equal(css(icon).width, '20px'); assert.equal(css(icon).height, '20px'); }
    assert.equal(css(toolbar).display, 'flex'); assert.equal(css(toolbar).height, '52px');
    assert.deepEqual([...list.firstElementChild.children].map(node=>node.id), ['drawing-palette-button','drawing-undo','drawing-eraser','drawing-shape','drawing-width','drawing-pen']);
    assert.deepEqual([...toolbar.children], [list, n('drawing-done')]);
    assert.equal(css(list).overflowX, 'auto');
    assert.equal(css(n('drawing-done')).position, 'static');
    const budgets = [320, 360, 390].map(width => {
      const available = width - 4 - 2 - 44;
      const primaryWidth = 4 * 44 + 84 + 48;
      if (width >= 360) assert.ok(available >= primaryWidth);
      return {width, available, primaryWidth};
    });
    cases.push('portrait puts color, undo, eraser and width in the fully accessible first 360px group and keeps Done outside the scrolling 52px editing row');

    n('drawing-color').value = '#3366cc'; n('drawing-color').dispatchEvent(new r.win.Event('input', { bubbles: true }));
    n('drawing-width').value = '8'; n('drawing-width').dispatchEvent(new r.win.Event('change', { bubbles: true }));
    r.click('compare-button'); e.setFloors(1, 2); await e.flushDrawings(); await e.flushAnnotations(); await r.settle();
    e.setDrawingShape('freehand'); e.fit(); r.stroke(0, [[.42, .46], [.58, .46]]);
    const ink = plain(await e.getDrawingFloorSnapshot(1)); assert.equal(ink.strokes.length, 1); assert.equal(e.getState().drawing.canUndo, true);
    button.click(); assert.equal(e.getPenMode(), 'on'); const camera = r.center(), pixels = r.effective();
    for (let i = 0; i < 10; i++) {
      await r.orient(i % 2 === 1); single(); assert.equal(visible(button), true); stateLabel();
      assert.equal(e.getPenMode(), 'on'); assert.equal(e.getState().drawing.mode, 'pen'); assert.equal(e.getState().drawing.color, '#3366cc'); assert.equal(e.getState().drawing.width, 8);
      assert.equal(e.getState().drawing.canUndo, true); assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), ink);
      r.center().forEach((value, j) => near(value, camera[j])); near(r.effective(), pixels); assert.equal(r.active(), null);
    }
    cases.push('ten orientation changes during ink editing retain the same visible toolbar node/order, current pen policy, color/width, undo availability, normalized strokes and camera without an unfinished layout transaction');

    r.click('marker-button'); await r.settle(); assert.equal(n('annotations-panel').hidden, false);
    assert.equal(toolbar.hidden, true); assert.equal(visible(button), false); assert.equal(e.getPenMode(), 'on');
    r.click('drawing-button'); await r.settle(); assert.equal(n('annotations-panel').hidden, true); assert.equal(visible(button), true); assert.equal(e.getPenMode(), 'on');
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), ink); single();
    cases.push('switching to icon annotation hides the ink mode switch with its toolbar and keeps the input preference; returning to drawing restores the same switch and completed strokes');

    list.scrollLeft = 310;
    r.click('drawing-done'); await r.settle(); assert.equal(visible(button), false); assert.equal(toolbar.hidden, true); assert.equal(e.getPenMode(), 'on');
    const beforeX = e.getState().x, p = r.center(); r.stroke(0, [[p[0] - .02, p[1]], [p[0] + .02, p[1]]]); assert.notEqual(e.getState().x, beforeX);
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), ink);
    await r.orient(false); single(); assert.equal(visible(button), false);
    r.click('drawing-button'); await r.settle(); assert.equal(visible(button), true);
    assert.equal(list.scrollLeft, 0);
    assert.equal(css(toolbar).display, 'flex'); assert.equal(css(list).overflowX, 'auto'); assert.equal(css(toolbar).height, '52px');
    assert.equal(css(button).width, '44px'); assert.equal(css(button).height, '44px'); stateLabel();
    r.click('drawing-done'); await r.settle();
    cases.push('Done returns to browse and hides the switch without changing input policy or ink; map dragging remains usable, and landscape reopens the existing 52px horizontally scrollable toolbar with 44px targets');

    r.win.mobileApp.saveState(); const settings = JSON.parse(r.win.localStorage.getItem('r6calls.mobile.settings.v1')), tools = JSON.parse(r.win.localStorage.getItem('r6calls.mobile.drawingTools.v1'));
    assert.equal(settings.penMode, 'on'); assert.equal(tools.color, '#3366cc'); assert.equal(tools.width, 8);
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(1)), ink); assert.equal(r.active(), null); assert.deepEqual(r.errors, []);
    cases.push('the existing settings and drawing-tools keys retain pen input policy and color/width; static toolbar placement changes no persisted stroke coordinates or completed records');
    const report = { pass: true, cases, budgets, scope: 'Shipped HTML/CSS/scripts and real engine/controller/SVG with fake IndexedDB under JSDOM. Orientation/geometry/pointers/ResizeObserver are simulated. Checks ancestor visibility, node identity, public policy/tool APIs, unchanged records/history during orientation and static width arithmetic. No browser rendered fit, native select readability, real touch/Huawei hardware or performance claim.' };
    const out = fs.existsSync(path.join(__dirname, '../mobile-app/web')) ? __dirname : path.resolve(__dirname, '../../../work');
    fs.writeFileSync(path.join(out, 'mobile-ink-toolbar-mode-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify({ pass: true, cases: cases.length }));
  } finally { await r.close(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
