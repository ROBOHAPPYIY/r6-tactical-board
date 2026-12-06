/* Pen/hand input modes share the production drawing/gesture engine. Pointer
 * injection, capture bookkeeping and RAF are doubles, not stylus device QA. */
'use strict';
const assert = require('node:assert/strict');
const harness = require('./mobile-huawei-harness.cjs');
const cases = [], plain = value => JSON.parse(JSON.stringify(value));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const view = e => { const s = e.getState(); return { x: s.x, y: s.y, scale: s.scale, angle: s.angle }; };
const tool = e => { const s = e.getState().drawing; return { mode:s.mode, color:s.color, width:s.width, count:s.count, canUndo:s.canUndo, canRedo:s.canRedo, shape:s.shape }; };
function point(env, x, y) { const p = env.engine.projectMapPoint({ x, y }, 0); assert.ok(p); return [p.x, p.y]; }
function path(env, type, normalized, id = env.nextPointer()) {
  const pixels = normalized.map(p => point(env, p[0], p[1]));
  const extras = { pointerType:type, pressure:type === 'pen' ? .6 : 0 };
  env.fire(env.left, 'pointerdown', id, pixels[0], extras);
  for (const p of pixels.slice(1)) env.fire(env.stage, 'pointermove', id, p, extras);
  env.fire(env.stage, 'pointerup', id, pixels.at(-1), { ...extras, buttons:0 });
  return id;
}
function hintFree(env) { for (const svg of env.stage.querySelectorAll('.mobile-map-svg')) assert.equal(svg.style.willChange, ''); }
async function snapshot(env) { return plain(await env.engine.getDrawingFloorSnapshot(env.engine.getState().leftFloor)); }
async function fresh(mode) { const env = harness.runtime(); await env.load(); if (mode) assert.equal(env.engine.setPenMode(mode), true); env.engine.setPenPolicy({ antiTouch:'off', doubleTap:false }); env.engine.setDrawingMode('pen'); return env; }
async function main() {
  {
    const env = await fresh(), e = env.engine;
    try {
      assert.equal(e.getPenMode(), 'auto'); assert.equal(e.isPenModeActive(), false);
      const start = view(e); path(env, 'touch', [[.2,.3],[.6,.3]]);
      assert.deepEqual(view(e), start); assert.equal((await snapshot(env)).strokes.length, 1); hintFree(env);
      cases.push('default auto with no reported pen retains finger drawing rather than leaving a finger-only device unable to write');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('on'), e = env.engine;
    try {
      const before = view(e); path(env, 'touch', [[.2,.4],[.3,.4]]); env.flush(3);
      assert.notEqual(e.getState().x, before.x); assert.equal((await snapshot(env)).strokes.length, 0); hintFree(env);
      const moved = view(e); path(env, 'pen', [[.25,.5],[.65,.5]]);
      assert.deepEqual(view(e), moved); const ink = await snapshot(env); assert.equal(ink.strokes.length, 1); assert.ok(ink.strokes[0].pressures.length >= 2);
      cases.push('pen input mode: a single finger pans without ink, while a real pen route draws pressure ink without moving the map');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('off'), e = env.engine;
    try {
      const before = view(e); path(env, 'touch', [[.2,.3],[.6,.3]]); path(env, 'pen', [[.2,.6],[.6,.6]]);
      assert.deepEqual(view(e), before); const ink = await snapshot(env); assert.equal(ink.strokes.length, 2);
      assert.equal('pressures' in ink.strokes[0], false); assert.ok(ink.strokes[1].pressures.length);
      hintFree(env); cases.push('hand input mode: finger and pen both draw through the same ink core, with pressure optional only on the pen record');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('off'), e = env.engine;
    try {
      path(env, 'touch', [[.2,.2],[.5,.2]]); const saved = await snapshot(env), before = view(e);
      const first = env.nextPointer(), second = env.nextPointer(), a = point(env,.3,.5), b = point(env,.6,.5);
      env.fire(env.left,'pointerdown',first,a); env.fire(env.stage,'pointermove',first,[a[0]+8,a[1]+2]);
      assert.ok(env.stage.querySelector('.map-drawing-preview'));
      env.fire(env.left,'pointerdown',second,b);
      assert.equal(env.stage.querySelector('.map-drawing-preview'),null,'second finger cancels provisional one-finger ink');
      env.fire(env.stage,'pointermove',second,[b[0]+50,b[1]+25]); env.flush();
      assert.notEqual(e.getState().scale,before.scale); assert.notEqual(e.getState().angle,before.angle);
      env.fire(env.stage,'pointerup',first,a); env.fire(env.stage,'pointerup',second,[b[0]+50,b[1]+25]);
      assert.deepEqual(await snapshot(env),saved); hintFree(env); assert.equal(env.captures.size,0);
      cases.push('hand mode second-finger takeover cancels the provisional stroke, then pinches/rotates without a ghost line, saved-record change or capture lock');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('off'), e = env.engine;
    try {
      path(env,'touch',[[.2,.2],[.5,.2]]); const saved = await snapshot(env);
      const id=env.nextPointer(), a=point(env,.2,.45), b=point(env,.65,.45);
      env.fire(env.left,'pointerdown',id,a); env.fire(env.stage,'pointermove',id,b); assert.ok(env.stage.querySelector('.map-drawing-preview'));
      assert.equal(e.setPenMode('on'),true); assert.equal(env.captures.size,0); assert.equal(env.stage.querySelector('.map-drawing-preview'),null); hintFree(env);
      env.fire(env.stage,'pointermove',id,[b[0]+40,b[1]]); env.fire(env.stage,'pointerup',id,b); assert.deepEqual(await snapshot(env),saved);
      const pan=env.nextPointer(), p=point(env,.3,.5); env.fire(env.left,'pointerdown',pan,p); env.fire(env.stage,'pointermove',pan,[p[0]+40,p[1]+20]);
      assert.equal(env.left.querySelector('.mobile-map-svg').style.willChange,'transform'); const moved=view(e);
      assert.equal(e.setPenMode('off'),true); hintFree(env); assert.equal(env.captures.size,0); env.flush(4); assert.deepEqual(view(e),moved);
      env.fire(env.stage,'pointerup',pan,p); path(env,'touch',[[.3,.7],[.7,.7]]); assert.equal((await snapshot(env)).strokes.length,saved.strokes.length+1);
      cases.push('changing mode cancels unfinished ink, flushes the last camera view and releases captures/hints; stale events are ignored and the new input mode works immediately');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('off'), e = env.engine;
    try {
      e.setDrawingColor('#22aa88'); e.setDrawingWidth(8); path(env,'pen',[[.2,.3],[.7,.3]]); const saved=await snapshot(env);
      e.setDrawingMode('eraser'); e.undoDrawing(); const selected=tool(e); assert.equal(selected.mode,'eraser'); assert.equal(selected.canRedo,true);
      for(const mode of ['on','auto','off']){assert.equal(e.setPenMode(mode),true);assert.deepEqual(tool(e),selected);}
      e.redoDrawing(); assert.deepEqual(await snapshot(env),saved); assert.equal(e.getState().drawing.mode,'eraser');
      cases.push('input mode changes preserve the selected eraser, color, width, shape and undo/redo history; redo restores the identical saved stroke');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('off'), e = env.engine;
    try {
      const id=env.nextPointer(), a=point(env,.2,.4), b=point(env,.4,.4), c=point(env,.7,.4);
      env.fire(env.left,'pointerdown',id,a,{pointerType:'pen',pressure:.2}); env.fire(env.stage,'pointermove',id,b,{pointerType:'pen',pressure:.5});
      const preview=env.stage.querySelector('.map-drawing-preview'); assert.ok(preview); assert.equal(env.captures.has(id),true);
      assert.equal(e.setPenMode('off'),true); assert.equal(e.setPenMode('invalid'),false); assert.equal(env.captures.has(id),true); assert.strictEqual(env.stage.querySelector('.map-drawing-preview'),preview);
      env.fire(env.stage,'pointermove',id,c,{pointerType:'pen',pressure:.8}); env.fire(env.stage,'pointerup',id,c,{pointerType:'pen',buttons:0});
      const ink=await snapshot(env); assert.equal(ink.strokes.length,1); assert.equal(ink.strokes[0].points.length,3); assert.deepEqual(ink.strokes[0].pressures,[.2,.5,.8]);
      cases.push('unchanged and invalid mode values return before reset, leaving the same captured pressure stroke and preview intact until its normal commit');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('off'), e = env.engine;
    try {
      e.setPenPolicy({antiTouch:'off',doubleTap:true}); const a=point(env,.3,.5), id=env.nextPointer();
      env.fire(env.left,'pointerdown',id,a,{pointerType:'pen',pressure:.4}); env.fire(env.stage,'pointerup',id,a,{pointerType:'pen',buttons:0});
      assert.equal((await snapshot(env)).strokes.length,0,'already-lifted single point is awaiting double-tap decision');
      assert.equal(e.setPenMode('on'),true); const saved=await snapshot(env); assert.equal(saved.strokes.length,1); await wait(390); assert.deepEqual(await snapshot(env),saved);
      assert.equal(e.getState().drawing.canUndo,true); e.undoDrawing(); assert.equal((await snapshot(env)).strokes.length,0); e.redoDrawing(); assert.deepEqual(await snapshot(env),saved);
      hintFree(env); assert.equal(env.captures.size,0);
      cases.push('switching input mode flushes an already-lifted held pen point exactly once with normal persistence/undo, rather than discarding or duplicating it');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('off'), e = env.engine;
    try {
      e.setPenPolicy({antiTouch:'off',doubleTap:true}); const a=point(env,.3,.5), first=env.nextPointer(), second=env.nextPointer();
      env.fire(env.left,'pointerdown',first,a,{pointerType:'pen'}); env.fire(env.stage,'pointerup',first,a,{pointerType:'pen',buttons:0});
      env.fire(env.left,'pointerdown',second,[a[0]+4,a[1]],{pointerType:'pen'}); assert.equal(env.captures.has(second),true);
      e.setPenMode('on'); assert.equal(env.captures.size,0,'undecided second pen press must release capture too');
      env.fire(env.stage,'pointerup',second,[a[0]+4,a[1]],{pointerType:'pen',buttons:0});
      assert.equal((await snapshot(env)).strokes.length,1); assert.equal(e.getState().drawing.mode,'pen');
      path(env,'pen',[[.2,.7],[.6,.7]]); assert.equal((await snapshot(env)).strokes.length,2); hintFree(env);
      cases.push('switching during an undecided second pen press commits only the lifted first point, releases the second capture and allows the next pen stroke without a tool toggle');
    } finally { await env.close(); }
  }
  {
    const env = await fresh('off'), e = env.engine;
    try {
      e.setPenPolicy({antiTouch:'off',doubleTap:true}); const a=point(env,.3,.5), first=env.nextPointer(), second=env.nextPointer();
      env.fire(env.left,'pointerdown',first,a,{pointerType:'pen'}); env.fire(env.stage,'pointerup',first,a,{pointerType:'pen',buttons:0});
      env.fire(env.left,'pointerdown',second,[a[0]+4,a[1]],{pointerType:'pen'}); assert.equal(env.captures.has(second),true);
      env.win.dispatchEvent(new env.win.Event('pagehide')); assert.equal(env.captures.size,0,'pagehide releases candidate before forgetting its pointer type');
      assert.equal((await snapshot(env)).strokes.length,1); env.fire(env.stage,'pointerup',second,a,{pointerType:'pen',buttons:0});
      assert.equal((await snapshot(env)).strokes.length,1); e.setPenMode('on'); hintFree(env); assert.equal(env.captures.size,0);
      path(env,'pen',[[.2,.7],[.6,.7]]); assert.equal((await snapshot(env)).strokes.length,2);
      cases.push('pagehide independently releases an undecided second pen capture before clearing its type; later reset/stale release cannot duplicate the first point or lock fresh input');
    } finally { await env.close(); }
  }
  harness.report('mobile-pen-input-modes-regression.json',{cases,scope:'Production gestures/map engine/drawing core with synthetic pen/finger PointerEvents, capture/geometry/RAF doubles and fake IndexedDB. No actual Huawei pen/hand device, input latency or FPS claim. Existing storage keys, auto/on/off enum and selected drawing tool semantics are retained.'});
}
main().catch(error=>{console.error(error);process.exitCode=1;});
