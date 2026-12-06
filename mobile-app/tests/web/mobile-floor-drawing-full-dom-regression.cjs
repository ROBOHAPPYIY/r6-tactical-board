const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { runtime, database } = require('./mobile-drawing-full-dom-regression.cjs');
const cases = [], opened = [];
const stroke = (id, color) => ({ id, color, width: .005, points: [[.42,.42],[.5,.5]] });
const old = strokes => ({ version: 1, strokes });
async function db() {
  return new Promise((resolve, reject) => {
    const req = database.open('r6calls-mobile-drawings', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('contexts');
    req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
  });
}
async function records(values) {
  const connection = await db();
  try { return await new Promise((resolve, reject) => {
    const tx = connection.transaction('contexts', values ? 'readwrite' : 'readonly'), store = tx.objectStore('contexts'); let result;
    if (values) for (const [key, value] of Object.entries(values)) store.put(value, key);
    else { const request = store.getAll(); const keys = store.getAllKeys(); request.onsuccess = () => { result = request.result; }; keys.onsuccess = () => { result = Object.fromEntries(keys.result.map((key, index) => [key, result[index]])); }; }
    tx.oncomplete = () => resolve(result); tx.onerror = tx.onabort = () => reject(tx.error);
  }); } finally { connection.close(); }
}
const colors = (env, side) => env.strokes(side).map(el => el.getAttribute('stroke'));
async function start(saved) { const env = await runtime(saved); opened.push(env); return env; }
async function restart(env) { await env.engine.flushDrawings(); const saved = env.storage(); env.engine.destroy(); env.dom.window.close(); return start(saved); }
async function run() {
  await records({
    'bank|0|1': old([stroke('legacy_left', '#00aaff')]),
    'bank|1|1': old([stroke('legacy_right', '#ffaa00')]),
    'bank|1|2': old([stroke('legacy_right_only', '#33cc66')]),
    'bank|0|0': old([]),
    'bank|1|0': old([stroke('legacy_right_cleared', '#ff00aa')])
  });
  let env = await start();
  env.click('compare-button'); env.engine.setFloors(1, 1); await env.ready(0); await env.ready(1); await env.engine.flushDrawings();
  assert.deepEqual(colors(env, 'left'), ['#00aaff']); assert.deepEqual(colors(env, 'right'), ['#00aaff']);
  let saved = await records(); assert.equal(saved['bank|floor|1'].version, 2); assert.equal(saved['bank|floor|1'].strokes[0].id, 'legacy_left');
  assert.equal(saved['bank|0|1'].strokes[0].id, 'legacy_left'); assert.equal(saved['bank|1|1'].strokes[0].id, 'legacy_right');
  cases.push('the shipped frontend migrates old pane records with left priority and keeps both original records as backup');

  env.engine.setFloors(0, 2); await env.ready(0); await env.ready(1); await env.engine.flushDrawings();
  assert.deepEqual(colors(env, 'left'), []); assert.deepEqual(colors(env, 'right'), ['#33cc66']);
  saved = await records(); assert.deepEqual(saved['bank|floor|0'].strokes, []); assert.equal(saved['bank|floor|2'].strokes[0].id, 'legacy_right_only');
  cases.push('an explicitly cleared old left floor stays empty and the right backup is used only when no old left record exists');

  env.engine.setFloors(1, 1); await env.ready(1); env.click('drawing-button');
  env.change('drawing-pane', 1); env.click('drawing-clear'); assert.deepEqual(colors(env, 'left'), ['#00aaff']); assert.deepEqual(colors(env, 'right'), []);
  env.change('drawing-color', '#aa33ff'); env.stroke('right', [[570,180],[600,195]]);
  assert.deepEqual(colors(env, 'right'), ['#aa33ff']); await env.engine.flushDrawings();
  saved = await records(); assert.deepEqual(saved['bank|floor|1'].strokes.map(s => s.color), ['#00aaff']);
  env = await restart(env); await env.ready(1);
  assert.deepEqual(colors(env, 'left'), ['#00aaff']); assert.deepEqual(colors(env, 'right'), ['#00aaff']);
  assert.equal(env.engine.getState().drawing.canUndo, false); assert.equal(env.engine.getState().drawing.canRedo, false);
  cases.push('same-floor right edits stay independent during comparison and cannot overwrite the left saved document after reopening');

  env.click('drawing-button'); env.change('drawing-pane', 1); env.click('drawing-clear'); env.change('drawing-color', '#aa33ff'); env.stroke('right', [[570,180],[600,195]]);
  env.click('swap-floors'); await env.ready(0); await env.engine.flushDrawings();
  assert.deepEqual(colors(env, 'left'), ['#aa33ff']); assert.deepEqual(colors(env, 'right'), ['#00aaff']);
  saved = await records(); assert.deepEqual(saved['bank|floor|1'].strokes.map(s => s.color), ['#aa33ff']);
  assert.equal(env.engine.getState().drawing.canUndo, true);
  env.click('drawing-undo'); assert.deepEqual(colors(env, 'left'), []); assert.deepEqual(colors(env, 'right'), ['#00aaff']);
  env.click('drawing-redo'); assert.deepEqual(colors(env, 'left'), ['#aa33ff']);
  cases.push('the actual swap button exchanges drafts and undo histories even when floor IDs match, and the new left draft becomes authoritative');

  const badge = env.byId('drawing-priority-badge'); assert.ok(badge); assert.equal(badge.hidden, false); assert.match(badge.textContent, /左侧优先保存/);
  assert.ok(env.byId('bottombar').contains(badge)); assert.equal(env.byId('map-stage').contains(badge), false);
  env.click('drawing-done'); assert.equal(badge.hidden, false);
  env.engine.setFloors(1,2); await env.ready(1); assert.equal(badge.hidden, true);
  env.click('compare-button'); assert.equal(badge.hidden, true); env.click('compare-button'); env.engine.setFloors(1,1); await env.ready(1); assert.equal(badge.hidden, false);
  cases.push('the left-priority badge is inside the existing footer and appears only for same-floor split view, with drawing controls both open and closed');

  env.click('drawing-button'); env.change('drawing-pane', 0); env.click('drawing-clear'); await env.engine.flushDrawings();
  assert.deepEqual(colors(env,'left'), []); assert.deepEqual(colors(env,'right'), ['#aa33ff']);
  saved = await records(); assert.deepEqual(saved['bank|floor|1'].strokes, []);
  env.win.mobileApp.onAppLeave(); await env.engine.flushDrawings();
  assert.deepEqual(colors(env,'left'), []); assert.deepEqual(colors(env,'right'), []); assert.equal(env.engine.getState().drawing.canUndo, false);
  env = await restart(env); await env.ready(1); assert.deepEqual(colors(env,'left'), []); assert.deepEqual(colors(env,'right'), []);
  saved = await records(); assert.equal(saved['bank|0|1'].strokes.length, 1); assert.equal(saved['bank|1|1'].strokes.length, 1);
  cases.push('left clear persists an empty canonical document; app leave discards history and conflicting temporary right ink, and legacy backups never resurrect deleted ink');

  env.engine.setFloors(1,2); await env.ready(1); assert.deepEqual(colors(env,'right'), ['#33cc66']);
  env.click('swap-floors'); await env.ready(0); assert.deepEqual(colors(env,'left'), ['#33cc66']); assert.deepEqual(colors(env,'right'), []);
  env.click('compare-button'); assert.deepEqual(colors(env,'left'), ['#33cc66']); await env.choose('house'); await env.choose('bank'); await env.ready(0);
  assert.deepEqual(colors(env,'left'), ['#33cc66']); assert.equal(env.engine.getState().drawing.canUndo, false);
  cases.push('different-floor documents follow their floors when swapped and remain available in single view and after switching maps');

  for (const item of opened) assert.equal(item.errors.length, 0);
  const report = { pass:true, scope:'Shipped HTML, UI, engine, gestures, real Bank/House SVGs and fake-indexeddb transactions; geometry simulated, no browser or Android device test', cases };
  fs.writeFileSync(path.join(__dirname,'mobile-floor-drawing-full-dom-regression.json'), JSON.stringify(report,null,2)+'\n'); console.log(JSON.stringify(report,null,2));
}
run().catch(error => { console.error(error); process.exitCode=1; }).finally(() => { for (const env of opened) { env.engine.destroy(); env.dom.window.close(); } });
