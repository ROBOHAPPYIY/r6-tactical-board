const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const api = require('../mobile-app/web/gestures.js'), cases = [];
function fixture(enabled = true) {
  let state = { x: 0, y: 0, scale: 1, angle: 0 };
  const listeners = {}, capture = new Set(), starts = [], moves = [], ends = [], taps = [];
  const element = { style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 }), setPointerCapture: id => capture.add(id), releasePointerCapture: id => capture.delete(id), addEventListener: (type, fn) => listeners[type] = fn, removeEventListener: type => delete listeners[type] };
  const binding = api.bind(element, { getState: () => state, setState: next => state = next, onStrokeStart: value => { starts.push(value); return enabled; }, onStrokeMove: value => moves.push(value), onStrokeEnd: value => ends.push(value), onTap: value => taps.push(value) });
  function fire(type, id, x, y, target = element) { listeners[type]?.({ pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y, target, cancelable: true, preventDefault() {} }); }
  return { get state() { return state; }, listeners, capture, starts, moves, ends, taps, element, binding, fire };
}
let h = fixture(), right = { name: 'right canvas' };
h.fire('pointerdown', 1, 600, 100, right); h.fire('pointermove', 1, 650, 140); h.fire('pointerup', 1, 660, 150);
assert.equal(h.starts.length, 1); assert.equal(h.moves[0].target, right); assert.equal(h.ends[0].target, right); assert.equal(h.ends[0].cancelled, false); assert.equal(h.ends[0].clientX, 660); assert.equal(h.state.x, 0); assert.equal(h.state.y, 0); assert.equal(h.taps.length, 0); assert.equal(h.capture.size, 0);
cases.push('one finger draws in its original captured pane without moving the map or emitting a marker tap');

h = fixture(); h.fire('pointerdown', 1, 200, 100); h.fire('pointermove', 1, 210, 100); h.fire('pointerdown', 2, 400, 100);
assert.equal(h.ends.length, 1); assert.equal(h.ends[0].cancelled, true);
h.fire('pointermove', 1, 240, 110); h.fire('pointermove', 2, 430, 110);
assert.ok(Math.abs(h.state.x - 30) < 1e-7); assert.ok(Math.abs(h.state.y - 10) < 1e-7); assert.ok(Math.abs(h.state.scale - 1) < 1e-7);
h.fire('pointerup', 2, 430, 110); h.fire('pointermove', 1, 250, 120); assert.ok(Math.abs(h.state.x - 40) < 1e-7);
h.fire('pointerup', 1, 250, 120); assert.equal(h.starts.length, 1); assert.equal(h.ends.length, 1);
h.fire('pointerdown', 3, 200, 100); h.fire('pointerup', 3, 200, 100); assert.equal(h.starts.length, 2); assert.equal(h.ends[1].cancelled, false);
cases.push('the second finger cancels unfinished ink and preserves two-finger dragging; lifting one finger keeps panning until a fresh drawing gesture');

h = fixture(); h.fire('pointerdown', 1, 200, 200); h.fire('pointerdown', 2, 400, 200); h.fire('pointermove', 1, 300, 60); h.fire('pointermove', 2, 300, 340);
assert.ok(Math.abs(h.state.scale - 1.4) < 1e-7); assert.ok(Math.abs(h.state.angle - 90) < 1e-7); assert.equal(h.ends.length, 1); assert.equal(h.ends[0].cancelled, true);
cases.push('drawing mode retains two-finger pinch and rotation without committing the cancelled first stroke');

for (const action of ['pointercancel', 'lostpointercapture', 'reset', 'destroy']) {
  h = fixture(); h.fire('pointerdown', 1, 100, 100); h.fire('pointermove', 1, 140, 120);
  if (action === 'reset') h.binding.reset(); else if (action === 'destroy') h.binding.destroy(); else h.fire(action, 1, 140, 120);
  h.fire('pointerup', 1, 140, 120); assert.equal(h.ends.length, 1); assert.equal(h.ends[0].cancelled, true); assert.equal(h.capture.size, 0);
}
cases.push('pointer cancellation, lost capture, mode reset and destruction cancel only the unfinished stroke and leave no capture behind');

h = fixture(); const toolbar = { closest: () => ({}) }; h.fire('pointerdown', 1, 100, 100, toolbar); h.fire('pointerup', 1, 100, 100, toolbar); assert.equal(h.starts.length, 0);
cases.push('toolbar and dialog controls never start a drawing gesture');

h = fixture(false); h.fire('pointerdown', 1, 100, 100); h.fire('pointermove', 1, 150, 120); h.fire('pointerup', 1, 150, 120); assert.equal(h.state.x, 50); assert.equal(h.state.y, 20); assert.equal(h.ends.length, 0); assert.equal(h.moves.length, 0);
cases.push('when drawing is off, the existing one-finger map drag remains unchanged');

const report = { pass: true, scope: 'Node executes shipped pointer handler; no browser rendering or Android device test', cases };
fs.writeFileSync(path.join(__dirname, 'mobile-drawing-gesture-regression.json'), JSON.stringify(report, null, 2) + '\n'); console.log(JSON.stringify(report, null, 2));
