'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');

(async () => {
  const r = await fixture();
  const { engine, byId, click } = r;
  const panes = [byId('map-left'), byId('map-right')];
  const svg = index => panes[index].querySelector('svg.mobile-map-svg');
  const drawingLayer = index => panes[index].querySelector('.map-drawing-layer');
  const annotationLayer = index => panes[index].querySelector('.map-annotation-layer');
  const closeTo = (a, b) => assert(Math.abs(a - b) < 1e-6, a + ' differed from ' + b);
  const cases = [];
  try {
    engine.zoom(1.4);
    engine.setAngle(20);
    const camera = engine.getState();
    const anchorBeforeSplit = r.center();
    engine.toggleMarkerAt(...r.screen(0, .5, .5), panes[0]);
    const left = svg(0), leftDrawing = drawingLayer(0), leftAnnotations = annotationLayer(0);
    const marker = panes[0].querySelector('.map-marker');
    assert(marker && left && leftDrawing && leftAnnotations);

    engine.setDrawingColor('#ff4d5d');
    engine.setDrawingMode('pen');
    r.stroke(0, [[.42, .42], [.48, .48]]);
    assert.equal((await engine.getDrawingFloorSnapshot(camera.leftFloor)).strokes.length, 1);
    engine.setDrawingMode('off');
    engine.chooseAnnotation('equipment-attack-drone');
    r.stroke(0, [[.56, .56]]);
    assert.equal((await engine.getAnnotationFloorSnapshot(camera.leftFloor)).records.length, 1);
    engine.setAnnotationMode(false);

    click('compare-button');
    await r.settle();
    assert(engine.getState().split);
    assert.equal(svg(0), left);
    assert.equal(drawingLayer(0), leftDrawing);
    assert.equal(annotationLayer(0), leftAnnotations);
    const right = svg(1), rightMarkers = panes[1].querySelector('.map-marker-layer');
    const rightDrawing = drawingLayer(1), rightAnnotations = annotationLayer(1);
    assert(right && rightMarkers && rightDrawing && rightAnnotations);
    assert.equal(panes[0].querySelector('.map-marker'), marker);
    assert.equal(panes[1].querySelector('.map-marker').dataset.markerId, marker.dataset.markerId);
    assert.equal(engine.getState().leftFloor, camera.leftFloor);
    assert.equal(engine.getState().rightFloor, camera.rightFloor);
    closeTo(engine.getState().angle, camera.angle);
    closeTo(engine.getState().scale, camera.scale);
    r.center().forEach((v, i) => closeTo(v, anchorBeforeSplit[i]));
    const leftRect = panes[0].getBoundingClientRect(), rightRect = panes[1].getBoundingClientRect();
    closeTo(leftRect.left + leftRect.width, rightRect.left);
    cases.push('Opening dual view retains the left SVG, drawing/annotation layers, markers, camera scale/angle, and focus center while adding the right floor and syncing landscape split geometry.');

    engine.setSplit(true);
    assert.equal(svg(0), left);
    assert.equal(svg(1), right);
    assert.equal(drawingLayer(0), leftDrawing);
    assert.equal(annotationLayer(0), leftAnnotations);

    engine.panBy(24, -18);
    const pannedAnchor = r.center(), pannedEffective = r.effective();
    await r.orient(true);
    const upper = panes[0].getBoundingClientRect(), lower = panes[1].getBoundingClientRect();
    closeTo(upper.top + upper.height, lower.top);
    assert.equal(svg(0), left);
    r.center().forEach((v, i) => closeTo(v, pannedAnchor[i]));
    closeTo(r.effective(), pannedEffective);

    const closed = () => {
      assert.equal(svg(0), left);
      assert.equal(drawingLayer(0), leftDrawing);
      assert.equal(annotationLayer(0), leftAnnotations);
      assert.equal(svg(1), null);
      assert.equal(panes[1].children.length, 0);
    };
    const detachedSnapshot = {
      svgTransform: right.style.transform,
      svgLabelDisplay: right.querySelector('[id$="-txt"]')?.getAttribute('display'),
      markerChildren: rightMarkers.children.length,
      drawingChildren: rightDrawing.children.length,
      annotationChildren: rightAnnotations._annotationContent ? rightAnnotations._annotationContent.children.length : rightAnnotations.children.length,
      annotationTransform: rightAnnotations._annotationContent ? rightAnnotations._annotationContent.getAttribute('transform') : null
    };

    click('compare-button');
    await r.settle();
    closed();
    engine.setSplit(false);
    closed();

    engine.panBy(25, -15);
    engine.zoom(1.2);
    const leftCenter = r.center();
    engine.setLayers({ labels: false });
    engine.toggleMarkerAt(...r.screen(0, leftCenter[0] - .02, leftCenter[1]), panes[0]);
    engine.setDrawingMode('pen');
    r.stroke(0, [[leftCenter[0] - .03, leftCenter[1]], [leftCenter[0] + .03, leftCenter[1]]]);
    engine.setDrawingMode('off');
    engine.chooseAnnotation('equipment-attack-drone');
    r.stroke(0, [[leftCenter[0] + .02, leftCenter[1] + .02]]);
    engine.setAnnotationMode(false);
    assert.equal(right.style.transform, detachedSnapshot.svgTransform);
    assert.equal(right.querySelector('[id$="-txt"]')?.getAttribute('display'), detachedSnapshot.svgLabelDisplay);
    assert.equal(rightMarkers.children.length, detachedSnapshot.markerChildren);
    assert.equal(rightDrawing.children.length, detachedSnapshot.drawingChildren);
    assert.equal(rightAnnotations._annotationContent ? rightAnnotations._annotationContent.children.length : rightAnnotations.children.length, detachedSnapshot.annotationChildren);
    assert.equal(rightAnnotations._annotationContent ? rightAnnotations._annotationContent.getAttribute('transform') : null, detachedSnapshot.annotationTransform);
    engine.setLayers({ labels: true });
    cases.push('Closing split releases detached right SVG, marker, drawing, and annotation references so subsequent camera, layer, marker, ink, and icon updates leave the old right DOM untouched.');

    click('compare-button');
    await r.settle();
    assert.equal(svg(0), left);
    assert(svg(1) !== right);
    assert.equal(drawingLayer(0), leftDrawing);
    assert.equal(annotationLayer(0), leftAnnotations);

    const sameFloor = camera.leftFloor;
    engine.setFloors(sameFloor, sameFloor);
    await engine.flushDrawings();
    await engine.flushAnnotations();
    const strokesBeforeRight = (await engine.getDrawingFloorSnapshot(sameFloor)).strokes.length;
    const rightCenter = r.center();
    engine.setDrawingColor('#00aaee');
    engine.setDrawingMode('pen');
    r.stroke(1, [[rightCenter[0] - .03, rightCenter[1]], [rightCenter[0] + .03, rightCenter[1]]]);
    assert.equal(engine.getState().drawing.pane, 1);
    assert.equal(drawingLayer(1).querySelectorAll('.map-drawing-stroke').length, strokesBeforeRight + 1);
    engine.setDrawingMode('off');
    engine.chooseAnnotation('equipment-attack-drone');
    r.stroke(1, [[rightCenter[0] + .03, rightCenter[1] + .03]]);
    assert.equal(engine.getState().annotations.pane, 1);
    assert.equal(engine.previewAnnotation({ note: 'right draft note' }), true);
    assert.equal(engine.getState().annotations.propertyPreview, true);

    engine.setSplit(false);
    assert.equal(engine.getState().drawing.pane, 0);
    assert.equal(engine.getState().annotations.pane, 0);
    assert.equal(engine.getState().annotations.propertyPreview, false);
    const persistedAfterClose = (await engine.getDrawingFloorSnapshot(sameFloor)).strokes;
    assert.equal(persistedAfterClose.length, strokesBeforeRight);
    assert(persistedAfterClose.every(stroke => stroke.color === '#ff4d5d'));

    engine.setSplit(true);
    await engine.flushDrawings();
    await engine.flushAnnotations();
    assert.equal(drawingLayer(1).querySelectorAll('.map-drawing-stroke').length, strokesBeforeRight);

    const leftBeforeFloorChange = svg(0);
    engine.setFloors(camera.rightFloor, camera.rightFloor);
    assert(svg(0) !== leftBeforeFloorChange);
    assert.equal(engine.getState().leftFloor, camera.rightFloor);
    cases.push('Reopening comparison rebuilds the right pane, preserves left-priority strokes and cancels right-pane drafts/previews on split close, and allows normal floor changes.');

    const flat = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><rect x="0" y="0" width="20" height="20" fill="none"/></svg>';
    r.win.MobileMapUpdates.loadMap = async () => flat;
    await engine.loadMap({ id: 'flat-fixture', name: 'Flat Fixture', revision: 1, minFloorNumber: 1 });
    const flatPane = svg(0);
    engine.setSplit(true);
    assert.equal(engine.getState().split, false);
    assert.equal(svg(0), flatPane);
    assert.equal(svg(1), null);
    cases.push('A single-layer map rejects comparison without replacing the displayed SVG.');

    fs.writeFileSync(path.join(__dirname, 'mobile-split-resize-regression.json'), JSON.stringify({
      pass: true,
      cases,
      command: 'node mobile-app/tests/run.cjs --group web',
      scope: 'Shipped index and production web modules in v32-split-view under JSDOM with fake IndexedDB and simulated ResizeObserver/geometry. Real Android WebView, Huawei MatePad frame rate, touch/stylus hardware, IME composition, and APK overwrite install still require real-device verification.'
    }, null, 2));
  } finally {
    await r.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
