const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const web = path.join(__dirname, '../mobile-app/web'), cases = [];
function close(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} != ${expected}`); }
async function runtime(saved) {
  const dom = new JSDOM(fs.readFileSync(path.join(web, 'index.html'), 'utf8'), { url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true });
  const win = dom.window, doc = win.document, errors = [];
  const byId = id => doc.getElementById(id), click = id => byId(id).click();
  if (saved) win.localStorage.setItem('r6calls.mobile.v1', JSON.stringify(saved));
  win.addEventListener('error', event => errors.push(event.message));
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const split = !byId('right-pane').hidden, hidden = byId('app').classList.contains('controls-hidden');
    const width = split ? 400 : 800, height = hidden ? 360 : 264, top = hidden ? 0 : 48;
    if (this.id === 'map-left') return { left: 0, top, width, height };
    if (this.id === 'map-right') return { left: 400, top, width: split ? 400 : 0, height: split ? height : 0 };
    return { left: 0, top: 0, width: 800, height: 360 };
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
  async function until(predicate) {
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
    throw new Error('Expected frontend state not reached: ' + byId('message-detail').textContent);
  }
  function state(mapId) { win.mobileApp.saveState(); const preferences = JSON.parse(win.localStorage.getItem('r6calls.mobile.v1')); return preferences.views[mapId || preferences.currentMap]; }
  function fire(target, type, id, x, y) {
    const event = new win.Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y });
    target.dispatchEvent(event);
  }
  let sequence = 0;
  function tap(side, x, y) { const id = ++sequence; fire(byId('map-' + side), 'pointerdown', id, x, y); fire(byId('map-stage'), 'pointerup', id, x, y); }
  async function choose(id) {
    click('map-switch'); const map = win.MobileMapData.maps.find(item => item.id === id);
    const card = Array.from(doc.querySelectorAll('.map-card')).find(el => el.querySelector('.map-card-copy>span').textContent === map.name);
    assert.ok(card, id); card.click();
    await until(() => byId('map-message').hidden && state().mapId === id);
  }
  function nodes(side) { return Array.from(byId('map-' + side).querySelectorAll('[data-marker-id]')); }
  for (const file of ['bootstrap.js', 'map-data.js', 'gestures.js', 'map-engine.js','updates-ui.js','app.js']) win.eval(fs.readFileSync(path.join(web, file), 'utf8'));
  await until(() => byId('map-message').hidden);
  return { dom, win, doc, errors, byId, click, state, fire, tap, choose, nodes, until };
}
(async () => {
  let env, restored;
  try {
    env = await runtime(); const { byId, click, state, tap, nodes, fire } = env;
    tap('left', 400, 180); assert.equal(state().markers.length, 0);
    click('compare-button'); click('marker-button');
    assert.equal(byId('marker-button').getAttribute('aria-pressed'), 'true');
    tap('left', 200, 180); assert.equal(state().markers.length, 1);
    assert.equal(nodes('left').length, 1); assert.equal(nodes('right').length, 1);
    close(parseFloat(nodes('left')[0].style.left), 200); close(parseFloat(nodes('right')[0].style.left), 200);
    tap('right', 600, 180); assert.equal(state().markers.length, 0);
    assert.equal(nodes('left').length, 0); assert.equal(nodes('right').length, 0);
    tap('right', 630, 160); assert.equal(state().markers.length, 1);
    close(parseFloat(nodes('left')[0].style.left), 230); close(parseFloat(nodes('right')[0].style.left), 230);
    cases.push('actual UI and captured pointer taps add in either pane, remove from the other pane, and share one world-coordinate marker');

    const marker = { ...state().markers[0] }, oldSvg = byId('map-left').querySelector('svg');
    click('rotate-right'); click('zoom-in');
    const view = state(), box = byId('map-left').querySelector('svg').getAttribute('viewBox').split(/\s+/).map(Number);
    const scale = Math.min(400 / box[2], 264 / box[3]) * view.scale, radians = view.angle * Math.PI / 180;
    const mx = marker.x - box[0] - box[2] / 2, my = marker.y - box[1] - box[3] / 2;
    const expectedX = 200 + view.x + scale * (mx * Math.cos(radians) - my * Math.sin(radians));
    const expectedY = 132 + view.y + scale * (mx * Math.sin(radians) + my * Math.cos(radians));
    for (const side of ['left', 'right']) { close(parseFloat(nodes(side)[0].style.left), expectedX); close(parseFloat(nodes(side)[0].style.top), expectedY); }
    assert.equal(byId('map-left').querySelector('svg'), oldSvg);
    tap('right', 400 + expectedX, 48 + expectedY); assert.equal(state().markers.length, 0);
    assert.equal(byId('map-left').querySelector('svg'), oldSvg);
    cases.push('rotation and zoom preserve true SVG coordinates, the other pane deletes at the projected position, and marker edits retain the existing SVG');

    click('fit-map'); tap('left', 200, 180);
    byId('left-floor').value = '0'; byId('left-floor').dispatchEvent(new env.win.Event('change'));
    byId('layer-details').checked = false; byId('layer-details').dispatchEvent(new env.win.Event('change'));
    assert.equal(state().markers.length, 1); assert.equal(nodes('left').length, 1); assert.equal(nodes('right').length, 1);
    click('compare-button'); assert.equal(nodes('left').length, 1);
    click('compare-button'); assert.equal(nodes('right').length, 1);
    cases.push('markers survive floor, layer and single/split view changes');

    const beforeCount = state().markers.length;
    fire(byId('map-left'), 'pointerdown', 51, 140, 140); fire(byId('map-stage'), 'pointermove', 51, 180, 150); fire(byId('map-stage'), 'pointerup', 51, 180, 150);
    fire(byId('map-left'), 'pointerdown', 52, 120, 140); fire(byId('map-left'), 'pointerdown', 53, 280, 140); fire(byId('map-stage'), 'pointermove', 53, 310, 160); fire(byId('map-stage'), 'pointerup', 53, 310, 160); fire(byId('map-stage'), 'pointerup', 52, 120, 140);
    assert.equal(state().markers.length, beforeCount);
    cases.push('dragging and two-finger gestures in marker mode do not accidentally add or remove points');

    click('hide-controls'); assert.equal(byId('marker-button').getAttribute('aria-pressed'), 'false'); assert.equal(byId('marker-tools').hidden, true);
    tap('left', 200, 180); assert.equal(state().markers.length, beforeCount);
    assert.equal(env.win.mobileApp.handleBack(), true);
    click('marker-button'); assert.equal(env.win.mobileApp.handleBack(), true); assert.equal(byId('marker-button').getAttribute('aria-pressed'), 'false');
    cases.push('full-screen viewing and Android Back exit marker editing while preserving visible points');

    const bankMarker = { ...state().markers[0] };
    await env.choose('house'); assert.equal(state().markers.length, 0); assert.equal(byId('marker-button').getAttribute('aria-pressed'), 'false');
    click('marker-button'); tap('left', 200, 180); assert.equal(state().markers.length, 1);
    await env.choose('bank'); assert.equal(state().markers.length, 1); close(state().markers[0].x, bankMarker.x); close(state().markers[0].y, bankMarker.y);
    const saved = JSON.parse(env.win.localStorage.getItem('r6calls.mobile.v1'));
    saved.views.bank.markerMode = true;
    restored = await runtime(saved); assert.equal(restored.state().markers.length, 1); assert.equal(restored.byId('marker-button').getAttribute('aria-pressed'), 'false');
    assert.equal(restored.nodes('left').length, 1); assert.equal(restored.nodes('right').length, 1);
    cases.push('per-map points remain isolated and persist through map changes and a full frontend restart, while editing defaults to off');

    restored.click('marker-button'); restored.click('marker-clear');
    assert.equal(restored.state().markers.length, 0); assert.equal(restored.nodes('left').length, 0); assert.equal(restored.nodes('right').length, 0); assert.equal(restored.byId('marker-clear').disabled, true);
    assert.equal(restored.state('house').markers.length, 1);
    assert.equal(env.errors.length, 0); assert.equal(restored.errors.length, 0);
    cases.push('clear removes both panes immediately, disables empty clearing and leaves other maps unchanged; no runtime errors');

    const result = { pass: true, scope: 'JSDOM executes shipped HTML, UI, engine and gestures with real SVGs and stubbed layout; no browser rendering or Android device test', cases };
    fs.writeFileSync(path.join(__dirname, 'mobile-marker-full-dom-regression.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
  } finally { env?.dom.window.close(); restored?.dom.window.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
