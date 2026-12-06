'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const near = (a, b) => assert(Math.abs(a-b) < 1e-6, a + ' != ' + b);

(async () => {
  const r = await fixture(), { engine, win, byId, click } = r, cases = [];
  const floor = engine.getState().leftFloor, pane = byId('map-left');
  const snapshot = async () => plain((await engine.getDrawingFloorSnapshot(floor)).strokes);
  const setShape = value => {
    const select = byId('drawing-shape');
    select.value = value;
    assert.equal(select.value, value);
    select.dispatchEvent(new win.Event('change', { bubbles: true }));
  };
  const palette = byId('drawing-palette-panel'), button = byId('drawing-palette-button');
  const tap = p => r.stroke(0, [p]);
  try {
    click('drawing-button');
    click('drawing-palette-button');
    const colors = [...palette.querySelectorAll('[data-ink-color]')];
    assert.deepEqual(colors.map(n => n.getAttribute('aria-label')), ['红色','蓝色','黄色','绿色','白色']);
    assert(!palette.hidden && button.getAttribute('aria-expanded') === 'true');
    colors[1].click();
    assert(palette.hidden);
    assert.equal(engine.getState().drawing.color, '#388dff');
    assert.equal(JSON.parse(win.localStorage.getItem('r6calls.mobile.drawingTools.v1')).color, '#388dff');
    assert.equal(colors[1].getAttribute('aria-pressed'), 'true');
    click('drawing-palette-button');
    assert(win.mobileApp.handleBack());
    assert(palette.hidden && engine.getState().drawing.mode === 'pen');
    cases.push('Five named color swatches set the pen through the saved drawing preference. Back dismisses the palette while the pen stays active.');

    setShape('line');
    engine.zoom(1.3); engine.setAngle(24);
    tap([.42,.46]);
    assert(engine.getState().drawing.shapePending);
    assert.equal((await snapshot()).length, 0);
    tap([.42,.46]);
    assert(engine.getState().drawing.shapePending);
    tap([.58,.46]);
    let strokes = await snapshot();
    assert.equal(strokes.length, 1);
    assert.equal(strokes[0].points.length, 2);
    near(strokes[0].points[0][0], .42); near(strokes[0].points[1][0], .58);
    near(strokes[0].points[0][1], .46); near(strokes[0].points[1][1], .46);
    assert.equal(strokes[0].color, '#388dff');
    cases.push('Two map taps draw one straight line under rotation and zoom. A coincident endpoint leaves the draft available for correction.');

    setShape('arrow');
    click('drawing-palette-button');
    colors[2].click();
    tap([.44,.44]); tap([.58,.60]);
    strokes = await snapshot();
    const arrow = strokes[1], [a,tip,u,again,v] = arrow.points, box = engine.getState().coordinateSpace;
    assert.equal(arrow.color, '#ffcb38');
    assert.equal(arrow.points.length, 5);
    assert.deepEqual(again, tip);
    near(tip[0], .58); near(tip[1], .60);
    const dx = (tip[0]-a[0])*box[2], dy = (tip[1]-a[1])*box[3];
    function side(point) {
      const x = (point[0]-tip[0])*box[2], y = (point[1]-tip[1])*box[3];
      assert(dx*x + dy*y < 0);
      return dx*y - dy*x;
    }
    near(side(u), -side(v)); assert(Math.abs(side(u)) > 0);
    const onMap = pane.querySelector('[data-stroke-id="' + arrow.id + '"]');
    assert(onMap);
    const exported = await win.MobileMapExport.composeFloor(engine, floor, { longEdge: 4096 });
    const xml = new win.DOMParser().parseFromString(exported.svg, 'image/svg+xml');
    const exportPath = xml.querySelector('[data-stroke-id="' + arrow.id + '"]');
    assert(exportPath);
    const coordinates = node => node.getAttribute('d').match(/[-+]?[\d.]+(?:e[-+]?\d+)?/gi).map(Number);
    const displayPoints = coordinates(onMap), exportPoints = coordinates(exportPath);
    assert.equal(displayPoints.length, 10);
    assert.equal(exportPoints.length, displayPoints.length);
    // Screen paths round to four decimal places in map units.
    exportPoints.forEach((value, i) => assert(Math.abs(value - displayPoints[i]) <= .000051));
    assert.equal(exportPath.getAttribute('stroke'), arrow.color);
    click('drawing-undo'); assert.equal((await snapshot()).length, 1);
    click('drawing-redo'); assert.deepEqual(await snapshot(), strokes);
    cases.push('The arrow points to the second tap with symmetric wings in map units, is one undoable stroke and uses identical geometry and color in floor export.');

    click('drawing-palette-button');
    const custom = byId('drawing-color');
    custom.value = '#b663ed';
    custom.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(engine.getState().drawing.color, '#b663ed');
    assert(palette.hidden);
    tap([.49,.49]);
    click('drawing-shape-cancel');
    assert(!engine.getState().drawing.shapePending);
    assert.equal((await snapshot()).length, 2);
    click('drawing-palette-button');
    const point = r.screen(0,.48,.48);
    r.fire(pane, 'pointerdown', 899, point);
    r.fire(byId('map-stage'), 'pointerup', 899, point);
    assert(palette.hidden);
    assert(!engine.getState().drawing.shapePending);
    cases.push('Custom native color, cancelling a first point and tapping the map to dismiss the palette leave previously drawn shapes intact.');

    click('drawing-done');
    let preferences = { version:1, currentMap:'bank', views:{} };
    const backup = win.MobileTacticalBackup.create({
      host: win, engine, getMaps: () => win.MobileMapData.maps,
      getPreferences: () => preferences, setPreferences: value => { preferences = value; }
    });
    const file = plain(await backup.exportData(['bank']));
    assert.equal(file.version, 1);
    const saved = file.maps[0].drawings.floors.find(row => row.floor === floor).document;
    assert.equal(saved.version, 2);
    assert.deepEqual(saved.strokes, strokes);
    engine.clearDrawing();
    assert.equal((await snapshot()).length, 0);
    await backup.importData(file, 'replace');
    assert.deepEqual(await snapshot(), strokes);
    cases.push('Lines and arrows round-trip through the existing backup format as ordinary version-2 strokes with stable IDs, points and colors.');

    engine.setSplit(true);
    const otherFloor = engine.getState().rightFloor;
    assert.notEqual(otherFloor, floor);
    await engine.flushDrawings();
    engine.fit();
    click('drawing-button');
    setShape('arrow');
    r.stroke(1, [[.26,.008]]);
    r.stroke(1, [[.70,.008]]);
    const edge = plain((await engine.getDrawingFloorSnapshot(otherFloor)).strokes);
    assert.equal(edge.length, 1);
    assert(edge[0].points.every(p => p.every(v => v >= 0 && v <= 1)));
    near(edge[0].points[1][0], .70); near(edge[0].points[1][1], .008);
    click('drawing-eraser');
    r.stroke(1, [[.48,.008]]);
    assert.equal((await engine.getDrawingFloorSnapshot(otherFloor)).strokes.length, 0);
    assert.deepEqual(await snapshot(), strokes);
    cases.push('A near-edge arrow is contained by the canvas. Erasing its shaft removes the entire arrow on that floor and leaves the opposite floor unchanged.');
    assert.deepEqual(r.errors, []);
    fs.writeFileSync(path.join(__dirname, 'mobile-drawing-lines-palette-regression.json'), JSON.stringify({pass:true,cases}, null, 2));
  } finally {
    await r.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
