const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const api = require('../mobile-app/web/gestures.js');
const cases = [];
function harness(callback) {
  let view = { x: 0, y: 0, scale: 1, angle: 0 };
  const listeners = {}, captures = new Set(), taps = [];
  const element = {
    style: {}, getBoundingClientRect: () => ({ left: 0, top: 48, width: 800, height: 264 }),
    setPointerCapture: id => captures.add(id), releasePointerCapture: id => captures.delete(id),
    addEventListener: (type, fn) => listeners[type] = fn,
    removeEventListener: type => delete listeners[type]
  };
  const binding = api.bind(element, {
    getState: () => view, setState: next => view = next,
    onTap: tap => { taps.push(tap); if (callback) callback(binding, tap); },
    getBounds: event => event.clientX >= 400 ? { left: 400, top: 48, width: 400, height: 264 } : { left: 0, top: 48, width: 400, height: 264 }
  });
  function fire(type, id, x, y, target) {
    listeners[type]?.({ pointerId: id, pointerType: 'touch', button: 0, clientX: x, clientY: y, target, cancelable: true, preventDefault() {} });
  }
  return { taps, fire, binding, captures, listeners, element };
}
let h = harness(), right = { name: 'right canvas' };
h.fire('pointerdown', 1, 630, 150, right);
h.fire('pointerup', 1, 630, 150, h.element);
assert.equal(h.taps.length, 1);
assert.equal(h.taps[0].target, right);
assert.equal(h.taps[0].clientX, 630);
assert.equal(h.captures.size, 0);
cases.push('a captured right-pane tap preserves its original target and screen coordinates after releasing capture');

h = harness();
h.fire('pointerdown', 1, 120, 120, right); h.fire('pointermove', 1, 200, 120, right); h.fire('pointermove', 1, 120, 120, right); h.fire('pointerup', 1, 120, 120, right);
h.fire('pointerdown', 2, 120, 120, right); h.fire('pointerup', 2, 200, 120, right);
assert.equal(h.taps.length, 0);
cases.push('dragging out and back, or releasing far away without a move event, cannot place a marker');

h = harness();
h.fire('pointerdown', 1, 120, 120, right); h.fire('pointerdown', 2, 220, 120, right); h.fire('pointermove', 2, 250, 150, right); h.fire('pointerup', 2, 250, 150, right); h.fire('pointerup', 1, 120, 120, right);
assert.equal(h.taps.length, 0);
cases.push('pinching and rotating with a two-to-one finger handoff never emits a marker tap');

for (const cancellation of ['pointercancel', 'lostpointercapture', 'reset']) {
  h = harness(); h.fire('pointerdown', 1, 120, 120, right);
  if (cancellation === 'reset') h.binding.reset(); else h.fire(cancellation, 1, 120, 120, right);
  h.fire('pointerup', 1, 120, 120, right);
  assert.equal(h.taps.length, 0); assert.equal(h.captures.size, 0);
}
cases.push('cancel, lost capture and mode reset discard pending taps and release pointer capture');

h = harness(); const button = { closest: () => ({}) };
h.fire('pointerdown', 1, 120, 120, button); h.fire('pointerup', 1, 120, 120, button);
assert.equal(h.taps.length, 0); assert.equal(h.captures.size, 0);
cases.push('overlay buttons retain their own click handling and cannot create map markers');

h = harness(binding => binding.reset());
for (let i = 1; i <= 2; i++) { h.fire('pointerdown', i, 120, 120, right); h.fire('pointerup', i, 120, 120, h.element); }
assert.equal(h.taps.length, 2); assert.equal(h.captures.size, 0);
h.binding.destroy(); assert.equal(Object.keys(h.listeners).length, 0);
cases.push('marker callbacks may reset gestures synchronously without losing later taps or leaving listeners behind');

const report = { pass: true, scope: 'Node executes the shipped pointer handler; no browser rendering or Android device test', cases };
fs.writeFileSync(path.join(__dirname, 'mobile-marker-gesture-regression.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report, null, 2));
