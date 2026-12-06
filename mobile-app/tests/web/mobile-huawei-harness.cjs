/* HarmonyOS (Android compatibility layer) adaptation harness.
 *
 * Shared, independent test scaffolding for the harmony suites:
 *   1. a JSDOM runtime with explicit, deterministic pane geometry;
 *   2. a controllable requestAnimationFrame queue (flush exactly n frames);
 *   3. pointer injection that can carry pointerType / pressure / button /
 *      buttons / getCoalescedEvents;
 *   4. instrumentation for synchronous layout reads, style writes and
 *      attribute writes (proxy metrics only, never a phone FPS claim);
 *   5. token parsing plus WCAG contrast maths for the visual token suite.
 *
 * This file is copied into the isolated work directory by tests/run.cjs but is
 * not registered in suites.json: it is required by the harmony suites only.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');

const web = fs.existsSync(path.join(__dirname, '../mobile-app/web'))
  ? path.join(__dirname, '../mobile-app/web')
  : path.resolve(__dirname, '../../web');
const SCRIPTS = ['annotation-catalog.js', 'gestures.js', 'map-drawings.js', 'map-annotations.js', 'map-engine.js'];

/** Read a shipped production script from the web directory. */
function source(name) {
  return fs.readFileSync(path.join(web, name), 'utf8');
}

/** Read a shipped stylesheet from the web directory. */
function stylesheet(name) {
  return fs.readFileSync(path.join(web, name), 'utf8');
}

/** Stylesheets referenced by index.html, in document order. */
function stylesheetNames() {
  const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  const found = [];
  const pattern = /<link[^>]+rel=["']stylesheet["'][^>]*>/gi;
  let match;
  while ((match = pattern.exec(html))) {
    const href = /href=["']([^"']+)["']/i.exec(match[0]);
    if (href && !found.includes(href[1])) found.push(href[1]);
  }
  return found;
}

/* ------------------------------------------------------------------ colour */

/** Parse '#rgb' / '#rrggbb' into an {r,g,b} triple in 0..255. */
function rgb(value) {
  const text = String(value == null ? '' : value).trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(text);
  if (short) return { r: parseInt(short[1] + short[1], 16), g: parseInt(short[2] + short[2], 16), b: parseInt(short[3] + short[3], 16) };
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(text);
  if (long) return { r: parseInt(long[1], 16), g: parseInt(long[2], 16), b: parseInt(long[3], 16) };
  return null;
}

function channel(value) {
  const ratio = value / 255;
  return ratio <= 0.03928 ? ratio / 12.92 : Math.pow((ratio + 0.055) / 1.055, 2.4);
}

/** WCAG 2.1 relative luminance of an {r,g,b} triple. */
function luminance(value) {
  return 0.2126 * channel(value.r) + 0.7152 * channel(value.g) + 0.0722 * channel(value.b);
}

/** WCAG 2.1 contrast ratio between two '#rrggbb' colours. */
function contrast(first, second) {
  const a = rgb(first), b = rgb(second);
  if (!a || !b) throw new Error('无法解析颜色：' + first + ' / ' + second);
  const one = luminance(a), two = luminance(b);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

/* ------------------------------------------------------------------ tokens */

/** Collect every custom property declared on one :root block of a stylesheet. */
function readTokens(css) {
  const tokens = Object.create(null);
  const text = String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = /:root\s*\{([\s\S]*?)\}/gi;
  let block;
  while ((block = blocks.exec(text))) {
    const declarations = block[1].split(';');
    for (const declaration of declarations) {
      const split = declaration.indexOf(':');
      if (split < 0) continue;
      const name = declaration.slice(0, split).trim();
      if (!/^--/.test(name)) continue;
      tokens[name] = declaration.slice(split + 1).trim();
    }
  }
  return tokens;
}

/** Resolve a (possibly var()-chained) token down to a literal value. */
function resolveToken(tokens, name) {
  let key = String(name).trim();
  let value = null;
  for (let depth = 0; depth < 12; depth++) {
    if (/^#[0-9a-f]{3,6}$/i.test(key)) return key;
    if (!Object.prototype.hasOwnProperty.call(tokens, key)) break;
    const raw = tokens[key];
    const reference = /^var\(\s*(--[a-z0-9-]+)\s*(?:,([\s\S]*))?\)$/i.exec(raw);
    if (reference) {
      const next = Object.prototype.hasOwnProperty.call(tokens, reference[1]) ? reference[1] : (reference[2] || '').trim();
      if (!next) throw new Error('令牌无法解析：' + name);
      key = next;
      continue;
    }
    value = raw;
    break;
  }
  if (value == null) throw new Error('令牌无法解析：' + name);
  return value;
}

/* --------------------------------------------------------------- instrumentation */

/** Count getBoundingClientRect calls on the given named elements. */
function countRectReads(targets) {
  const entries = Object.entries(targets || {});
  const originals = new Map();
  const counter = { reads: 0, byName: {} };
  for (const [name, element] of entries) {
    if (!element) continue;
    counter.byName[name] = 0;
    const original = element.getBoundingClientRect;
    originals.set(name, { element: element, original: original });
    element.getBoundingClientRect = function () { counter.reads++; counter.byName[name]++; return original.apply(this, arguments); };
  }
  counter.stop = function () {
    originals.forEach(function (entry) { entry.element.getBoundingClientRect = entry.original; });
    originals.clear();
  };
  counter.reset = function () { counter.reads = 0; Object.keys(counter.byName).forEach(function (name) { counter.byName[name] = 0; }); };
  return counter;
}

/**
 * Count writes to one style property of one element. Reads delegate to the
 * shared CSSStyleDeclaration descriptor and therefore never count.
 */
function countStyleWrites(element, property) {
  const descriptor = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element.style), property);
  if (!descriptor || typeof descriptor.set !== 'function') throw new Error('样式属性不可包装：' + property);
  const counter = { writes: 0, values: [] };
  Object.defineProperty(element.style, property, {
    configurable: true,
    enumerable: descriptor.enumerable,
    get: function () { return descriptor.get.call(this); },
    set: function (value) { counter.writes++; counter.values.push(String(value)); descriptor.set.call(this, value); }
  });
  counter.stop = function () {
    Object.defineProperty(element.style, property, { configurable: true, enumerable: descriptor.enumerable, get: descriptor.get, set: descriptor.set });
    element.style[property] = counter.values.length ? counter.values[counter.values.length - 1] : '';
  };
  return counter;
}

/** Count setAttribute / removeAttribute calls for the named attributes. */
function countAttributeWrites(elements, names) {
  const list = (elements || []).filter(Boolean);
  const watched = names && names.length ? names : null;
  const counter = { writes: 0, byName: {}, byElement: new Map() };
  const restores = [];
  for (const element of list) {
    const originalSet = element.setAttribute;
    const originalRemove = element.removeAttribute;
    const bucket = { writes: 0 };
    counter.byElement.set(element, bucket);
    for (const name of watched || []) counter.byName[name] = 0;
    element.setAttribute = function (name, value) {
      if (!watched || watched.includes(name)) { counter.writes++; bucket.writes++; if (watched) counter.byName[name]++; }
      return originalSet.apply(this, arguments);
    };
    element.removeAttribute = function (name) {
      if (!watched || watched.includes(name)) { counter.writes++; bucket.writes++; if (watched) counter.byName[name]++; }
      return originalRemove.apply(this, arguments);
    };
    restores.push(function () { element.setAttribute = originalSet; element.removeAttribute = originalRemove; });
  }
  counter.stop = function () { restores.forEach(function (restore) { restore(); }); };
  counter.reset = function () { counter.writes = 0; Object.keys(counter.byName).forEach(function (name) { counter.byName[name] = 0; }); counter.byElement.forEach(function (bucket) { bucket.writes = 0; }); };
  return counter;
}

/* ----------------------------------------------------------------- runtime */

const MAP_SOURCE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="100 200 1000 500">'
  + '<rect x="100" y="200" width="1000" height="500" fill="gray"/>'
  + '<g id="Floor 1"><text>One</text></g><g id="Floor 2"><text>Two</text></g><g id="Floor 3"><text>Three</text></g></svg>';
const BOX = [100, 200, 1000, 500];
const METAS = [{ id: 'harmonymap', name: 'Harmony Map', indoorFocus: { center: [.62, .43] } }, { id: 'harmonynext', name: 'Harmony Next' }];

/**
 * Build an isolated production runtime.
 *
 * options.rects  - [{left,top,width,height},{...}] initial pane geometry
 * options.scripts- production scripts to evaluate (defaults to the full chain)
 * options.build  - false to skip engine construction
 */
function runtime(options) {
  options = options || {};
  const dom = new JSDOM('<main id="stage"><section><div id="left"></div></section><section><div id="right"></div></section></main>', {
    url: 'https://appassets.androidplatform.net/assets/index.html', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const win = dom.window, doc = win.document;
  const stage = doc.getElementById('stage'), left = doc.getElementById('left'), right = doc.getElementById('right');
  let rects = (options.rects || [{ left: 32, top: 58, width: 960, height: 480 }, { left: 32, top: 538, width: 960, height: 480 }]).map(function (rect) { return Object.assign({}, rect); });
  const frames = new Map();
  const captures = new Set();
  const observers = [];
  let rafId = 0;
  let pointerSequence = 0;
  win.indexedDB = options.factory || new IDBFactory();
  win.requestAnimationFrame = function (fn) { frames.set(++rafId, fn); return rafId; };
  win.cancelAnimationFrame = function (id) { frames.delete(id); };
  win.ResizeObserver = class { constructor(fn) { this.fn = fn; observers.push(this); } observe() {} unobserve() {} disconnect() { this.disconnected = true; } };
  stage.setPointerCapture = function (id) { captures.add(id); };
  stage.releasePointerCapture = function (id) { captures.delete(id); };
  left.getBoundingClientRect = function () { return Object.assign({}, rects[0]); };
  right.getBoundingClientRect = function () { return Object.assign({}, rects[1]); };
  stage.getBoundingClientRect = function () { return Object.assign({}, rects[0]); };
  win.MobileMapData = { maps: METAS, mapLayers: [] };
  win.__R6_OFFLINE__ = { maps: {} };
  const chain = options.scripts || SCRIPTS;
  for (const name of chain) win.eval(source(name));

  /** Run exactly `count` queued animation frames in registration order. */
  function flush(count) {
    const total = count == null ? 1 : count;
    for (let index = 0; index < total; index++) {
      const queued = Array.from(frames.values());
      frames.clear();
      if (!queued.length) return index;
      queued.forEach(function (fn) { fn(0); });
    }
    return total;
  }

  /** Fire a ResizeObserver notification plus a window resize event. */
  function resize() {
    observers.filter(function (observer) { return !observer.disconnected; }).forEach(function (observer) { observer.fn([]); });
    win.dispatchEvent(new win.Event('resize'));
  }

  /**
   * Dispatch a pointer event. extras may carry pointerType, pressure, button,
   * buttons, tiltX/tiltY, coalesced (an array of {clientX,clientY,pressure}) and
   * the optional contact size width/height. When width/height are not supplied
   * the properties stay undefined, which is the "no area reported" path.
   */
  function fire(target, type, id, point, extras) {
    const event = new win.Event(type, { bubbles: true, cancelable: true });
    const given = extras || {};
    Object.assign(event, {
      pointerId: id, pointerType: given.pointerType || 'touch',
      button: given.button == null ? 0 : given.button,
      buttons: given.buttons == null ? 1 : given.buttons,
      pressure: given.pressure == null ? (given.pointerType === 'pen' ? .5 : 0) : given.pressure,
      clientX: point[0], clientY: point[1]
    });
    if (given.width !== undefined) Object.assign(event, { width: given.width });
    if (given.height !== undefined) Object.assign(event, { height: given.height });
    if (given.coalesced) {
      const samples = given.coalesced.map(function (sample) { return Object.assign({ pointerId: id }, sample); });
      Object.assign(event, { getCoalescedEvents: function () { return samples; } });
    }
    if (given.tiltX != null) Object.assign(event, { tiltX: given.tiltX, tiltY: given.tiltY || 0 });
    target.dispatchEvent(event);
    return event;
  }

  /** Next unique pointer id, used by tests that interleave pen and touch. */
  function nextPointer() { return ++pointerSequence; }

  const env = {
    dom: dom, win: win, doc: doc, stage: stage, left: left, right: right,
    BOX: BOX, METAS: METAS, MAP_SOURCE: MAP_SOURCE,
    rects: rects, frames: frames, captures: captures, observers: observers,
    flush: flush, resize: resize, fire: fire, nextPointer: nextPointer,
    rect: function (index) { return Object.assign({}, rects[index ? 1 : 0]); },
    setRect: function (index, value) { Object.assign(rects[index ? 1 : 0], value); },
    setRects: function (value) { rects = value.map(function (rect) { return Object.assign({}, rect); }); env.rects = rects; },
    offline: function (id, svg) { win.__R6_OFFLINE__.maps[id || 'harmonymap'] = svg || MAP_SOURCE; }
  };

  if (options.build === false) return env;
  const engineOptions = Object.assign({ left: left, right: right }, options.engine || {});
  env.engine = new win.MobileMapEngine(engineOptions);
  /** Load the built-in fixture map and settle all scheduled work. */
  env.load = async function (id) {
    const mapId = id || 'harmonymap';
    win.__R6_OFFLINE__.maps[mapId] = options.source || MAP_SOURCE;
    await env.engine.loadMap(METAS.find(function (meta) { return meta.id === mapId; }));
    await env.engine.flushAnnotations();
    await env.engine.flushDrawings();
    flush(4);
    return env.engine.getState();
  };
  env.close = async function () {
    try { await env.engine.flushAnnotations(); } catch (error) { /* reported by the suite */ }
    try { await env.engine.flushDrawings(); } catch (error) { /* reported by the suite */ }
    env.engine.destroy();
    await new Promise(function (resolve) { setImmediate(resolve); });
    win.close();
  };
  return env;
}

/** Write a suite report next to the script, matching the other 100+ suites. */
function report(file, value) {
  const payload = Object.assign({ pass: true }, value);
  fs.writeFileSync(path.join(__dirname, file), JSON.stringify(payload, null, 2) + '\n');
  console.log(JSON.stringify(payload, null, 2));
  return payload;
}

module.exports = {
  web: web, source: source, stylesheet: stylesheet, stylesheetNames: stylesheetNames,
  rgb: rgb, luminance: luminance, contrast: contrast, readTokens: readTokens, resolveToken: resolveToken,
  countRectReads: countRectReads, countStyleWrites: countStyleWrites, countAttributeWrites: countAttributeWrites,
  runtime: runtime, report: report, SCRIPTS: SCRIPTS, BOX: BOX, MAP_SOURCE: MAP_SOURCE, METAS: METAS
};
