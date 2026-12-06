'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

(async () => {
  const r = await fixture({ configureHost(win) {
    win.SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 32, height: 32 });
  } });
  const { engine, byId, click, fire } = r;
  const cases = [], point = { x: .48, y: .53 };
  const node = i => byId(i ? 'map-right' : 'map-left');
  const pose = i => node(i).querySelector('.mobile-map-svg').style.transform;
  const pair = () => [pose(0), pose(1)];
  const active = () => ['left-pane', 'right-pane'].map(id => byId(id).getAttribute('aria-current'));
  let pointer = 88;
  function mapPointer(i, type, id, p) {
    fire(type === 'pointerdown' ? node(i) : byId('map-stage'), type, id, [p.x, p.y]);
  }
  async function drag(i, dx, dy) {
    const id = ++pointer, p = engine.projectMapPoint(point, i), q = { x: p.x + dx, y: p.y + dy };
    mapPointer(i, 'pointerdown', id, p);
    mapPointer(i, 'pointermove', id, q);
    mapPointer(i, 'pointerup', id, q);
    await r.settle();
  }
  async function pinch(i) {
    const id = ++pointer, second = ++pointer, p = engine.projectMapPoint(point, i);
    const left = { x: p.x - 12, y: p.y }, right = { x: p.x + 12, y: p.y };
    mapPointer(i, 'pointerdown', id, left);
    mapPointer(i, 'pointerdown', second, right);
    mapPointer(i, 'pointermove', id, { x: p.x - 25, y: p.y });
    mapPointer(i, 'pointermove', second, { x: p.x + 25, y: p.y });
    mapPointer(i, 'pointerup', id, left);
    mapPointer(i, 'pointerup', second, right);
    await r.settle();
  }
  const near = (a, b) => assert(Math.abs(a - b) < 1e-6, a + ' != ' + b);
  const center = i => {
    const rect = node(i).getBoundingClientRect();
    return engine.mapPointAt(rect.left + rect.width / 2, rect.top + rect.height / 2, i);
  };
  function assertSelectedLabels() {
    for (const side of ['left', 'right']) {
      const select = byId(side + '-floor');
      const value = byId(side + '-floor-value');
      assert.equal(value.textContent, select.selectedOptions[0].textContent);
      assert.equal(value.getAttribute('aria-hidden'), 'true');
    }
  }
  try {
    click('compare-button'); await r.settle();
    assertSelectedLabels();
    assert.equal(byId('view-link').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(active(), ['true', 'false']);
    const start = pose(0);
    await drag(1, 24, -12); await pinch(1);
    assert.notEqual(pose(0), start);
    assert.equal(pose(0), pose(1));
    assert.deepEqual(active(), ['false', 'true']);
    cases.push('Default comparison follows a real pointer pan and two-finger pinch from either pane, and the active border follows the initiating pane.');

    click('view-link');
    assert.equal(byId('view-link').getAttribute('aria-pressed'), 'false');
    const leftBefore = pose(0);
    await drag(1, 23, 18); await pinch(1);
    assert.equal(pose(0), leftBefore);
    assert.notEqual(pose(1), leftBefore);
    const rightBefore = pose(1); click('zoom-out');
    assert.equal(pose(0), leftBefore); assert.notEqual(pose(1), rightBefore);
    const zoomed = pair(); await drag(0, -10, 12);
    assert.notEqual(pose(0), zoomed[0]); assert.equal(pose(1), zoomed[1]);
    assert.deepEqual(active(), ['true', 'false']);
    cases.push('Independent pointer pan and pinch, toolbar zoom and active border affect the intended pane without moving its sibling.');

    const compass = byId('map-compass');
    assert.ok(r.app.classList.contains('has-map-compass'));
    engine.fit();
    await drag(1, 8, 5);
    click('rotate-right');
    assert.equal(engine.getState().angle, 0);
    assert.equal(engine.getState().activeAngle, 15);
    assert.equal(byId('angle-label').textContent, '15°');
    assert.equal(compass.style.transform, 'rotate(15deg)');
    click('swap-floors'); await r.settle();
    assert.deepEqual(active(), ['true', 'false']);
    assert.equal(compass.style.transform, 'rotate(15deg)');
    click('swap-floors'); await r.settle();
    assert.deepEqual(active(), ['false', 'true']);
    assert.equal(compass.style.transform, 'rotate(15deg)');
    await drag(0, 8, 5);
    assert.equal(compass.style.transform, 'rotate(0deg)');
    await drag(1, 8, 5);
    assert.equal(compass.style.transform, 'rotate(15deg)');
    cases.push('The compass and angle label follow the active comparison pane, including both swap directions and switching focus.');

    const mark = { x: .5, y: .5 }, screen = engine.projectMapPoint(mark, 1), mapping = engine.mapPointAt(screen.x, screen.y, 1);
    near(mapping.x, mark.x); near(mapping.y, mark.y);
    const markerAction = engine.toggleMarkerAt(screen.x, screen.y, node(1));
    assert.equal(markerAction.action, 'added');
    for (const i of [0, 1]) {
      const marker = node(i).querySelector('.map-marker');
      const projected = engine.projectMapPoint(mark, i), rect = node(i).getBoundingClientRect();
      near(parseFloat(marker.style.left), projected.x - rect.left);
      near(parseFloat(marker.style.top), projected.y - rect.top);
      assert.equal(node(i).querySelector('.map-drawing-layer').style.transform, pose(i));
    }
    const floor = engine.getState().rightFloor;
    engine.chooseAnnotation('equipment-attack-drone');
    const id = ++pointer;
    mapPointer(1, 'pointerdown', id, screen); mapPointer(1, 'pointerup', id, screen);
    const snapshot = await engine.getAnnotationFloorSnapshot(floor);
    near(snapshot.records[0].x, mark.x); near(snapshot.records[0].y, mark.y);
    const icon = node(1).querySelector('.map-annotation-content');
    assert(icon?.children.length);
    engine.setAnnotationMode(false);
    cases.push('Per-pane inverse projection places a shared red dot and a floor icon at the same world point, and drawing overlays follow their own SVG transforms.');

    const beforeRotate = [center(0), center(1)];
    await r.orient(true);
    [0, 1].forEach(i => { near(center(i).x, beforeRotate[i].x); near(center(i).y, beforeRotate[i].y); });
    const beforeFloors = pair();
    byId('right-floor').value = String(engine.getState().availableFloors.find(n => n !== floor && n !== engine.getState().leftFloor));
    byId('right-floor').dispatchEvent(new r.win.Event('change', { bubbles: true }));
    await r.settle();
    assert.deepEqual(pair(), beforeFloors);
    assert.deepEqual(active(), ['false', 'true']);
    const floors = [engine.getState().leftFloor, engine.getState().rightFloor];
    assertSelectedLabels();
    click('swap-floors'); await r.settle();
    assertSelectedLabels();
    assert.deepEqual(pair(), beforeFloors.slice().reverse());
    assert.deepEqual([engine.getState().leftFloor, engine.getState().rightFloor], floors.slice().reverse());
    assert.deepEqual(active(), ['true', 'false']);
    cases.push('Rotation preserves each world center, floor names follow their native pickers, and swapping carries each camera and the active border with its floor.');

    const preserved = pose(0);
    click('view-link'); assert.equal(pose(0), preserved); assert.equal(pose(1), preserved);
    click('view-link'); await drag(1, 13, -10);
    const activeRight = pose(1); click('view-link');
    assert.equal(pose(0), activeRight); assert.equal(pose(1), activeRight);
    click('view-link'); await drag(1, -14, 12);
    const leftCenter = center(0), leftFloor = engine.getState().leftFloor;
    click('compare-button'); await r.settle();
    assert(byId('right-pane').hidden); assert(byId('compare-floors').hidden);
    assert.equal(byId('floor-chips').hidden, false);
    assert.equal(byId('floor-chips').parentElement, byId('bottombar'));
    assert.equal(byId('floor-chips').querySelector('[aria-pressed="true"]').getAttribute('data-floor'), String(leftFloor));
    near(center(0).x, leftCenter.x); near(center(0).y, leftCenter.y);
    assert.equal(engine.getState().leftFloor, leftFloor);
    assert.deepEqual(active(), ['false', 'false']);
    click('compare-button'); await r.settle();
    assert.equal(byId('view-link').getAttribute('aria-pressed'), 'true');
    assert.equal(pose(0), pose(1));
    assert.equal(r.errors.length, 0, r.errors.join(';'));
    cases.push('Relinking aligns with the active pane in either direction; exiting retains the primary map and reopening starts linked with one active border.');

    fs.writeFileSync(path.join(__dirname,'mobile-view-link-regression.json'), JSON.stringify({pass:true,cases},null,2)+'\n');
  } finally { await r.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

