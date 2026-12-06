/* Per-floor tactical symbols. Coordinates are normalized to the full map. */
(function (root) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', LIMIT = 180, HISTORY = 24, DEFAULT_SIZE_PIXELS = 25;
  var PALETTE = ['#ffd54f', '#4dd0e1', '#ce93d8', '#ffab66', '#81c784', '#f48fb1', '#90baff', '#dce775'];
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function identifier(value) { return typeof value === 'string' && /^[a-z0-9_-]{1,100}$/i.test(value); }
  function color(value) { return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null; }
  function side(value) { return value === 'attack' || value === 'defense' ? value : null; }
  function size(value) { return value === 'small' || value === 'large' ? value : 'medium'; }
  function positive(value) { return finite(value) && value > 0; }
  // Each instance owns its map-relative size; the palette only supplies the
  // next placement's default. Preserve the old export's 1280px S/M/L reference.
  function legacyPixels(value) { return { small: 23, medium: 28, large: 34 }[size(value)]; }
  function normalizedSize(value) { return legacyPixels(value) / 1280; }
  function validPoint(value) { return value && finite(value.x) && finite(value.y) && value.x >= 0 && value.x <= 1 && value.y >= 0 && value.y <= 1; }
  function catalog(host) { return host.MobileAnnotationCatalog || { operators: [], items: [] }; }
  var catalogIndexes = new WeakMap();
  function indexItems(items) {
    var positions = Object.create(null);
    items.forEach(function (item, index) {
      if (!item || typeof item.id !== 'string') return;
      if (!Object.prototype.hasOwnProperty.call(positions, item.id)) positions[item.id] = index;
    });
    var cached = { length: items.length, positions: positions };
    catalogIndexes.set(items, cached); return cached;
  }
  function findItem(host, id) {
    var items = catalog(host).items || [];
    if (!Array.isArray(items) || typeof id !== 'string') return undefined;
    var cached = catalogIndexes.get(items), index;
    if (cached && cached.length === items.length) {
      index = cached.positions[id];
      // Cache positions, never item objects: same-array resource replacements
      // must immediately expose their new icon/metadata. Reordering or a new ID
      // invalidates the lookup and rebuilds against the current array.
      if (index !== undefined && items[index] && items[index].id === id) return items[index];
    }
    cached = indexItems(items); index = cached.positions[id];
    return index === undefined ? undefined : items[index];
  }
  function record(value, requireSize) {
    if (!value || !identifier(value.id) || !identifier(value.itemId) || !validPoint(value) || !side(value.controllerSide)) throw new Error('标注记录无效');
    var result = { id: value.id, itemId: value.itemId, x: value.x, y: value.y, owner: identifier(value.owner) ? value.owner : null, controllerSide: value.controllerSide, condition: value.condition === 'jammed' || value.condition === 'destroyed' ? value.condition : 'normal', source: String(value.source || '').slice(0, 80), note: String(value.note || '').slice(0, 160), access: ['attack', 'defense', 'both'].indexOf(value.access) >= 0 ? value.access : 'none', size: size(value.size) };
    if (Object.prototype.hasOwnProperty.call(value, 'sizeRatio')) { if (!positive(value.sizeRatio)) throw new Error('图标尺寸无效'); result.sizeRatio = value.sizeRatio; }
    else if (requireSize) throw new Error('图标尺寸缺失');
    if (value.x2 !== undefined || value.y2 !== undefined) { if (!validPoint({ x: value.x2, y: value.y2 })) throw new Error('工事端点无效'); result.x2 = value.x2; result.y2 = value.y2; }
    return result;
  }
  function checked(value, fallbackRatio) {
    if (value == null) return [];
    if ((value.version !== 1 && value.version !== 2) || !Array.isArray(value.records) || value.records.length > LIMIT) throw new Error('已保存的标注格式无效');
    var seen = Object.create(null);
    return value.records.map(function (item) { var next = record(item, value.version === 2); if (!positive(next.sizeRatio) && positive(fallbackRatio)) next.sizeRatio = fallbackRatio; if (seen[next.id]) throw new Error('标注编号重复'); seen[next.id] = true; return next; });
  }
  function checkedColors(value) {
    var result = {};
    if (value == null) return result;
    if ((value.version !== 1 && value.version !== 2) || !value.colors || typeof value.colors !== 'object' || Object.keys(value.colors).length > 512) throw new Error('干员配色无效');
    if (value.version === 2 && !positive(value.sizeRatio)) throw new Error('图标尺寸无效');
    if (Object.prototype.hasOwnProperty.call(value, 'legacySizeRatio') && !positive(value.legacySizeRatio)) throw new Error('旧图标尺寸无效');
    Object.keys(value.colors).forEach(function (id) { if (!identifier(id) || !color(value.colors[id])) throw new Error('干员配色无效'); result[id] = color(value.colors[id]); }); return result;
  }
  function checkedPalette(value) {
    var colors = checkedColors(value), selectedSize = size(value && value.size);
    var ratio = value && value.version === 2 ? value.sizeRatio : normalizedSize(selectedSize);
    return { version: 2, colors: colors, size: selectedSize, sizeRatio: ratio, legacySizeRatio: value && positive(value.legacySizeRatio) ? value.legacySizeRatio : ratio };
  }
  function memoryStore(seed) {
    var values = Object.assign({}, copy(seed || {}));
    function putBatch(entries) { var next = Object.assign({}, values); entries.forEach(function (entry) { if (entry.erase) delete next[entry.key]; else next[entry.key] = copy(entry.value); }); values = next; return Promise.resolve(); }
    return { keys: function () { return Object.keys(values); }, get: function (key) { return Promise.resolve(values[key] == null ? null : copy(values[key])); }, put: function (key, value) { return putBatch([{ key: key, value: value }]); }, putBatch: putBatch, snapshot: function () { return copy(values); } };
  }
  // Old injected stores remain supported. A durable intent is recovered before
  // any read, so a crash between legacy puts never exposes a partial property
  // edit. Failure to recover fails closed and leaves the intent for a retry.
  function atomicStore(store) {
    if (typeof store.putBatch === 'function') return store;
    var journalKey = '__r6calls_annotations_batch_v1__', tail = Promise.resolve();
    function serial(action) { var result = tail.catch(function () {}).then(action); tail = result; return result; }
    async function replay() {
      var intent = await store.get(journalKey); if (intent == null) return;
      if (intent.version !== 1 || !Array.isArray(intent.entries) || !intent.entries.length || intent.entries.some(function (entry) { return !entry || typeof entry.key !== 'string' || entry.key === journalKey || !entry.value; })) throw new Error('标注恢复记录无效，原数据已保留');
      for (var index = 0; index < intent.entries.length; index++) await store.put(intent.entries[index].key, intent.entries[index].value);
      await store.put(journalKey, null);
    }
    return {
      keys: store.keys && function (prefix) { return serial(async function () { await replay(); return store.keys(prefix); }); },
      get: function (key) { return serial(async function () { await replay(); return store.get(key); }); },
      put: function (key, value) { return this.putBatch([{ key: key, value: value }]); },
      putBatch: function (entries) { var next = copy(entries); return serial(async function () { await replay(); if (!next.length) return; if (next.length === 1) return store.put(next[0].key, next[0].value); await store.put(journalKey, { version: 1, entries: next }); for (var index = 0; index < next.length; index++) await store.put(next[index].key, next[index].value); await store.put(journalKey, null); }); },
      close: function () { if (store.close) store.close(); }
    };
  }
  function defaultStore(host) {
    var opening = null, database = null;
    function forget(db) { if (database === db) database = opening = null; }
    function open() {
      if (!host.indexedDB) return Promise.resolve(null);
      if (!opening) opening = new Promise(function (resolve, reject) {
        var done = false, request, timer = host.setTimeout(function () { finish(null, new Error('标注存储读取超时')); }, 6000);
        function finish(db, error) { if (done) { if (db) db.close(); return; } done = true; host.clearTimeout(timer); if (error) reject(error); else { database = db; resolve(db); } }
        try {
          request = host.indexedDB.open('r6calls-mobile-annotations', 1);
          request.onupgradeneeded = function () { if (!request.result.objectStoreNames.contains('records')) request.result.createObjectStore('records'); };
          request.onsuccess = function () {
            var db = request.result;
            db.onclose = function () { forget(db); };
            db.onversionchange = function () { forget(db); db.close(); };
            finish(db);
          };
          request.onerror = request.onblocked = function () { finish(null, new Error('标注存储不可用')); };
        } catch (error) { finish(null, error); }
      }).catch(function (error) { opening = null; throw error; });
      return opening;
    }
    function operation(method, key, entries, reopened) {
      return open().then(function (db) {
        if (!db) {
          var storage = host.localStorage, name = 'r6calls.mobile.annotations.v2'; if (!storage) throw new Error('手机未提供标注存储');
          var text = storage.getItem(name), envelope = text == null ? { version: 2, values: {} } : JSON.parse(text);
          if (!envelope || envelope.version !== 2 || !envelope.values || typeof envelope.values !== 'object' || Array.isArray(envelope.values)) throw new Error('标注存储格式无效，原数据已保留');
          if (method === 'keys') {
            var keys = Object.keys(envelope.values), prefix = 'r6calls.mobile.annotations.v1:';
            for (var i = 0; i < storage.length; i++) {
              var item = storage.key(i);
              if (item && item.startsWith(prefix + key)) keys.push(item.slice(prefix.length));
            }
            return keys;
          }
          if (method === 'get') { if (Object.prototype.hasOwnProperty.call(envelope.values, key)) return copy(envelope.values[key]); var legacy = storage.getItem('r6calls.mobile.annotations.v1:' + key); return legacy == null ? null : JSON.parse(legacy); }
          entries.forEach(function (entry) {
            if (entry.erase && storage.getItem('r6calls.mobile.annotations.v1:' + entry.key) === null) delete envelope.values[entry.key];
            else envelope.values[entry.key] = entry.value;
          });
          // localStorage.setItem is atomic for this single envelope. Legacy
          // keys stay intact until their values have been safely superseded.
          storage.setItem(name, JSON.stringify(envelope)); return null;
        }
        return new Promise(function (resolve, reject) {
          var tx;
          try {
            tx = db.transaction('records', method === 'get' || method === 'keys' ? 'readonly' : 'readwrite'); var store = tx.objectStore('records'), result = null;
            tx.oncomplete = function () { resolve(result); }; tx.onerror = tx.onabort = function () { reject(tx.error || new Error('标注存储不可用')); };
            if (method === 'get' || method === 'keys') {
              var request = method === 'get' ? store.get(key) : store.getAllKeys(host.IDBKeyRange && host.IDBKeyRange.bound(key, key + '\uffff'));
              request.onsuccess = function () { result = request.result == null ? null : request.result; };
            } else entries.forEach(function (entry) { if (entry.erase) store.delete(entry.key); else store.put(entry.value, entry.key); });
          } catch (error) {
            if (tx) { try { tx.abort(); } catch (ignored) {} }
            else if (error.name === 'InvalidStateError') {
              forget(db);
              if (!reopened) { resolve(operation(method, key, entries, true)); return; }
            }
            reject(error);
          }
        });
      });
    }
    return { keys: function (prefix) { return operation('keys', prefix); }, get: function (key) { return operation('get', key); }, put: function (key, value) { return operation('put', null, [{ key: key, value: copy(value) }]); }, putBatch: function (entries) { return operation('put', null, copy(entries)); }, close: function () {
      var db = database;
      if (db) { forget(db); db.close(); }
    } };
  }
  function attributes(node, attrs) {
    var previous = node._annotationAttributes || {};
    Object.keys(previous).forEach(function (key) { if (!Object.prototype.hasOwnProperty.call(attrs, key)) node.removeAttribute(key); });
    Object.keys(attrs).forEach(function (key) { var value = String(attrs[key]); if (node.getAttribute(key) !== value) node.setAttribute(key, value); });
    node._annotationAttributes = attrs;
  }
  // The layer owns the full pane viewport. Its size/viewBox only change when the
  // pane geometry changes, so a cheap key avoids three attribute probes per frame.
  function layerSize(layer, rect) {
    var key = rect.width + 'x' + rect.height;
    if (layer._annotationSize === key) return;
    layer._annotationSize = key;
    attributes(layer, { width: rect.width, height: rect.height, viewBox: '0 0 ' + rect.width + ' ' + rect.height });
  }
  // Raw-value render key: identical field coverage to the previous JSON.stringify
  // of the whole record plus projections, without serialising every record on
  // every frame. Fields that never reach the SVG (note/source/owner) are absent
  // on purpose: owner only affects the resolved colour, which is compared here.
  function renderKeyOf(item, options, project, endPoint, ownerColor) {
    var extent = options.pointSize || pointSize(item, options.ratio);
    return [item.id, item.x, item.y, item.x2, item.y2, item.condition, item.controllerSide, item.access, item.itemId, item.size, item.sizeRatio,
      ownerColor, options.selected ? 1 : 0, options.showNotes && item.note ? 1 : 0, options.structureScale || 1, options.box && options.box[2], extent,
      project.x, project.y, endPoint ? endPoint.x : '', endPoint ? endPoint.y : ''].join('\u0001');
  }
  function text(node, value) { if (node.textContent !== value) node.textContent = value; }
  function element(doc, name, attrs, parent) { var node = doc.createElementNS(NS, name); Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); }); if (parent) parent.appendChild(node); return node; }
  function pointSize(item, ratio) { return legacyPixels(item.size) * (positive(ratio) ? ratio : 1); }
  /* Shared vector renderer used by both the map and full-resolution export. */
  function appendRecordSvg(doc, parent, item, options, existing) {
    options = options || {}; var meta = options.item || {}, p = options.project(item), ownerColor = (options.ownerColors || {})[item.owner] || '#a9b0bb';
    var endPoint = finite(item.x2) && finite(item.y2) ? options.project({ x: item.x2, y: item.y2 }) : null;
    var renderKey = renderKeyOf(item, options, p, endPoint, ownerColor);
    var previousRender = existing && existing._annotationRender;
    if (previousRender && previousRender.key === renderKey && previousRender.icon === meta.icon && previousRender.side === meta.side && previousRender.structure === meta.structure) return existing;
    var group = existing || element(doc, 'g', {}, parent), radius, cursor = 0, nodes = group._annotationNodes || [], ordering = new Map();
    var groupAttributes = { 'data-annotation-id': item.id, 'class': 'map-annotation', opacity: item.condition === 'destroyed' ? '.48' : '1' }; if (options.selected) groupAttributes['data-editing'] = 'true'; attributes(group, groupAttributes);
    // Reuse image and vector nodes while the viewport moves. A changed record may
    // change its children, but projecting the same symbol only patches geometry.
    function draw(doc, name, attrs, target) {
      var index = cursor++, node = nodes[index];
      if (!node || node.localName !== name || node.parentNode !== target) {
        if (node && node.parentNode) node.parentNode.removeChild(node);
        node = doc.createElementNS(NS, name); nodes[index] = node;
      }
      var previous = ordering.get(target) || null; if (node.parentNode !== target || node.previousSibling !== previous) target.insertBefore(node, previous ? previous.nextSibling : target.firstChild); ordering.set(target, node);
      attributes(node, attrs); return node;
    }
    function noteBadge(x, y) {
      if (options.showNotes && item.note) draw(doc, 'path', {
        'data-note-indicator': 'true', 'aria-hidden': 'true', transform: 'translate(' + x + ' ' + y + ')',
        d: 'M-5 -4h10v7H0l-3 3V3h-2Z', fill: '#e8f5ff', stroke: '#172832', 'stroke-width': 1.2
      }, group);
    }
    function finish() { nodes.splice(cursor).forEach(function (node) { if (node.parentNode) node.parentNode.removeChild(node); }); group._annotationNodes = nodes; group._annotationRender = { key: renderKey, icon: meta.icon, side: meta.side, structure: meta.structure }; return group; }
    if (finite(item.x2) && finite(item.y2)) {
      var end = options.project({ x: item.x2, y: item.y2 }), dx = end.x - p.x, dy = end.y - p.y, length = Math.hypot(dx, dy), thickness = (options.structureScale || 1) * (options.box ? options.box[2] : 1000) * .006;
      var body = draw(doc, 'g', { transform: 'translate(' + p.x + ' ' + p.y + ') rotate(' + Math.atan2(dy, dx) * 180 / Math.PI + ')' }, group);
      var wood = meta.structure === 'barricade' || /barricade|wood/.test(item.itemId);
      draw(doc, 'rect', { x: 0, y: -thickness / 2, width: length, height: thickness, fill: wood ? '#9c6a38' : '#8595a4', stroke: ownerColor, 'stroke-width': thickness * .22 }, body);
      for (var index = 0; index < (wood ? 2 : 6); index++) { var x = length * (index + 1) / (wood ? 3 : 7); draw(doc, 'path', { d: wood ? 'M0,' + (-thickness * .35) + ' L' + length + ',' + (thickness * .35) + ' M0,' + (thickness * .35) + ' L' + length + ',' + (-thickness * .35) : 'M' + x + ',' + (-thickness * .38) + ' L' + x + ',' + (thickness * .38), stroke: wood ? '#ffe5a8' : '#dce5ee', 'stroke-width': thickness * .12, fill: 'none' }, body); }
      if (options.selected) { [p, end].forEach(function (point) { draw(doc, 'circle', { cx: point.x, cy: point.y, r: 7, fill: '#fff', stroke: '#17202d', 'stroke-width': 2, 'class': 'map-annotation-handle' }, group); }); }
      if (item.condition !== 'normal') draw(doc, 'path', { d: 'M' + p.x + ',' + p.y + ' L' + end.x + ',' + end.y, stroke: item.condition === 'destroyed' ? '#ff5668' : '#ffeb3b', 'stroke-width': thickness * .3 }, group);
      noteBadge((p.x + end.x) / 2, (p.y + end.y) / 2 - thickness / 2 - 4);
      return finish();
    }
    var extent = options.pointSize || pointSize(item, options.ratio), half = extent / 2; radius = half;
    draw(doc, 'rect', { x: p.x - half, y: p.y - half, width: extent, height: extent, rx: extent * .15, fill: '#101722', stroke: options.selected ? '#fff' : ownerColor, 'stroke-width': extent * .07 }, group);
    if (typeof meta.icon === 'string' && /^data:image\/(?:svg\+xml|png|webp|jpeg)[;,]/i.test(meta.icon)) { var image = draw(doc, 'image', { x: p.x - half + extent * .1, y: p.y - half + extent * .1, width: extent * .8, height: extent * .8, href: meta.icon, preserveAspectRatio: 'xMidYMid meet' }, group); if (image.getAttributeNS('http://www.w3.org/1999/xlink', 'href') !== meta.icon) image.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', meta.icon); }
    else { var label = draw(doc, 'text', { x: p.x, y: p.y + extent * .15, 'text-anchor': 'middle', fill: '#fff', 'font-size': extent * .38 }, group); text(label, '?'); }
    draw(doc, 'path', { d: 'M' + (p.x - half) + ',' + (p.y + half) + ' L' + (p.x + half) + ',' + (p.y + half), stroke: ownerColor, 'stroke-width': extent * .12 }, group);
    draw(doc, 'rect', { x: p.x + extent * .05, y: p.y + extent * .12, width: extent * .52, height: extent * .45, rx: extent * .07, fill: '#111923', stroke: '#d6dce4', 'stroke-width': extent * .025 }, group);
    var badge = draw(doc, 'text', { x: p.x + extent * .31, y: p.y + extent * .47, 'text-anchor': 'middle', fill: '#fff', 'font-size': extent * .3, 'font-family': 'sans-serif' }, group); text(badge, item.controllerSide === 'attack' ? '攻' : '守');
    if (meta.side && meta.side !== item.controllerSide) { var takeover = draw(doc, 'text', { x: p.x - extent * .3, y: p.y - extent * .15, fill: '#fff', 'font-size': extent * .45, 'font-weight': 'bold' }, group); text(takeover, '↔'); }
    if (item.access !== 'none') draw(doc, 'circle', { cx: p.x + half, cy: p.y - half, r: extent * .1, fill: '#70e5ff', stroke: '#111', 'stroke-width': extent * .03 }, group);
    if (item.condition !== 'normal') { var d = 'M' + (p.x - radius) + ',' + (p.y + radius) + ' L' + (p.x + radius) + ',' + (p.y - radius); if (item.condition === 'destroyed') d += ' M' + (p.x - radius) + ',' + (p.y - radius) + ' L' + (p.x + radius) + ',' + (p.y + radius); draw(doc, 'path', { d: d, stroke: item.condition === 'jammed' ? '#ffec66' : '#ff5668', 'stroke-width': extent * .09, fill: 'none' }, group); }
    noteBadge(p.x - half, p.y - half);
    return finish();
  }
  function renderExport(snapshot, doc, box, options) {
    options = options || {}; box = box || snapshot.coordinateSpace; if (!Array.isArray(box) || box.length !== 4) throw new Error('导出标注画布无效');
    var group = element(doc, 'g', { 'data-export-layer': 'annotations' }), referenceWidth = Number(options.referenceWidth) || 1280, host = options.host || root;
    (snapshot.records || []).forEach(function (item) {
      var extent = positive(item.sizeRatio) ? item.sizeRatio * Math.max(box[2], box[3]) : positive(snapshot.sizeRatio) ? snapshot.sizeRatio * Math.max(box[2], box[3]) : legacyPixels(snapshot.size || item.size) * Math.max(box[2], box[3]) / referenceWidth;
      appendRecordSvg(doc, group, item, { item: findItem(host, item.itemId), ownerColors: snapshot.ownerColors || {}, box: box, structureScale: 1, pointSize: extent, project: function (point) { return { x: box[0] + point.x * box[2], y: box[1] + point.y * box[3] }; } });
    }); return group;
  }
  function create(options) {
    options = options || {}; var host = options.host || root, store = atomicStore(options.store || defaultStore(host)), notify = options.onChange || function () {};
    var configs = null, contexts = Object.create(null), palettes = Object.create(null), layers = [], frame = null, projection = null, mode = 'off', itemId = '', owner = null, selectedSize = 'medium', continuous = false, pane = 0, selectedId = null, pending = null, anchor = null, propertyPreview = null, sequence = 0, destroyed = false, chain = Promise.resolve(), lastUsed = 0, ownerDefaults = {};
    function key(floor) { return configs.mapId + '|floor|' + floor; }
    function paletteKey() { return configs.mapId + '|palette'; }
    function current() { return configs ? ensure(key(configs.floors[pane]), false) : null; }
    function palette() { return configs ? ensure(paletteKey(), true) : null; }
    function selectedBase() { var ctx = current(); return ctx && ctx.loaded ? ctx.records.find(function (item) { return item.id === selectedId; }) || null : null; }
    function effective(item, floorKey) { return propertyPreview && propertyPreview.key === floorKey && propertyPreview.id === item.id ? Object.assign({}, item, propertyPreview.patch) : item; }
    function selected() { var item = selectedBase(); return item ? effective(item, current().key) : null; }
    function visibleColors() { var pal = palette(), colors = pal && pal.colors || {}; if (propertyPreview && propertyPreview.colorOwner && propertyPreview.color) { colors = Object.assign({}, colors); colors[propertyPreview.colorOwner] = propertyPreview.color; } return colors; }
    function trim() { var keys = Object.keys(contexts); if (keys.length <= 16) return; keys.sort(function (a, b) { return contexts[a].used - contexts[b].used; }); keys.forEach(function (id) { var ctx = contexts[id]; if (Object.keys(contexts).length > 16 && configs && id !== key(configs.floors[0]) && id !== key(configs.floors[1]) && !ctx.loading && !ctx.dirty && !ctx.error) delete contexts[id]; }); }
    function ensure(id, isPalette, retryFailed) {
      var pool = isPalette ? palettes : contexts, ctx = pool[id];
      if (!ctx) {
        ctx = pool[id] = { key: id, isPalette: isPalette, records: [], colors: {}, ownerTokens: Object.create(null), size: 'medium', sizeRatio: normalizedSize('medium'), loaded: false, loading: false, dirty: false, saving: 0, revision: 0, undo: [], redo: [], error: '' };
      } else if (!retryFailed || ctx.loaded || ctx.loading) {
        ctx.used = ++lastUsed;
        return ctx;
      }
      // Retry only on an explicit read. Rendering also calls ensure and must never start a retry loop.
      ctx.used = ++lastUsed;
      ctx.loading = true;
      ctx.promise = Promise.resolve().then(function () { return store.get(id); }).then(async function (value) {
        var savePalette = false, migrateRecords = false;
        if (isPalette) {
          ctx.colors = checkedColors(value); ctx.size = size(value && value.size); ctx.sizeRatio = value && value.version === 2 ? value.sizeRatio : normalizedSize(ctx.size);
          // Only the previously built-in default is replaced. Saved instance
          // sizes and user-adjusted placement preferences remain independent.
          ctx.defaultSizePending = !value || ctx.size === 'medium' && ctx.sizeRatio === normalizedSize('medium');
          // Keep the V8 ratio even after changing placement defaults, so an
          // unvisited legacy floor still migrates correctly after app restart.
          ctx.legacySizeRatio = value && positive(value.legacySizeRatio) ? value.legacySizeRatio : ctx.sizeRatio;
          savePalette = !!(value && value.version === 1);
          if (ctx.pendingSize) { ctx.size = ctx.pendingSize; ctx.sizeRatio = normalizedSize(ctx.size); ctx.defaultSizePending = false; delete ctx.pendingSize; savePalette = true; }
          if (positive(ctx.pendingSizeRatio)) { ctx.sizeRatio = ctx.pendingSizeRatio; ctx.defaultSizePending = false; delete ctx.pendingSizeRatio; savePalette = true; }
        } else {
          var fallback;
          if (value && value.version === 1) {
            // V8 stored one actual ratio in the map palette. Loading that value
            // first prevents legacy record.size labels from changing old icons.
            var savedPalette = ensure(id.slice(0, id.lastIndexOf('|floor|')) + '|palette', true);
            await savedPalette.promise; if (!savedPalette.loaded) throw new Error('图标尺寸读取失败');
            fallback = savedPalette.legacySizeRatio; migrateRecords = true;
          }
          ctx.records = checked(value, fallback);
        }
        ctx.loaded = true; ctx.error = ''; if (savePalette || migrateRecords) save(ctx);
      }, function () { ctx.error = '标注读取失败，原数据已保留，请重新进入标注重试'; }).catch(function () { ctx.error = '标注数据校验失败，原数据已保留'; }).then(function () { ctx.loading = false; render(); emit(); trim(); }); return ctx;
    }
    function mapSize() { var pal = palette(); return pal && pal.loaded ? pal.size : selectedSize; }
    var globalDefaultPixels = null;
    function defaultPending(pal) { return globalDefaultPixels !== null ? !pal.globalDefaultInitialized : pal.defaultSizePending; }
    function mapSizeRatio() { var pal = palette(); return pal ? pal.pendingSizeRatio || (defaultPending(pal) && pixelsRatio(globalDefaultPixels || DEFAULT_SIZE_PIXELS)) || pal.sizeRatio : normalizedSize(selectedSize); }
    function initializePlacementDefault(pal) {
      if (!pal || !pal.loaded || !defaultPending(pal)) return;
      // Resolve at the first completed placement, after the library and saved
      // camera have settled. Subsequent zooms scale the stored ratio as usual.
      var ratio = pixelsRatio(globalDefaultPixels || DEFAULT_SIZE_PIXELS);
      if (ratio) { pal.sizeRatio = ratio; pal.defaultSizePending = false; pal.globalDefaultInitialized = true; markDirty(pal); }
    }
    function setGlobalDefaultSizePixels(value) {
      if (!finite(value) || Math.floor(value) !== value || value < 1 || value > 128) return false;
      if (globalDefaultPixels === value) return true;
      globalDefaultPixels = value;
      Object.keys(palettes).forEach(function (key) { var pal = palettes[key]; pal.globalDefaultInitialized = false; delete pal.pendingSize; delete pal.pendingSizeRatio; });
      render(); emit(); return true;
    }
    function ratioFor(item) { return item && positive(item.sizeRatio) ? item.sizeRatio : mapSizeRatio(); }
    function camera(view, index) { return index && view.rightState || view.state; }
    function screenSize(item, index) {
      if (index === undefined) index = pane;
      return configs && frame ? ratioFor(item) * Math.max(configs.box[2], configs.box[3]) * frame.fit * camera(frame, index).scale : 0;
    }
    function summary() { var ctx = current(), pal = palette(), item = selected(); return { mode: mode, itemId: itemId, owner: owner, size: mapSize(), sizePixels: screenSize(item), sizeRatio: ratioFor(item), placementSizePixels: screenSize(), placementSizeRatio: mapSizeRatio(), continuous: continuous, pane: pane, selectedRecord: item ? Object.assign(copy(item), { sizePixels: screenSize(item), sizeRatio: ratioFor(item) }) : null, canUndo: !!(ctx && ctx.loaded && ctx.undo.length), canRedo: !!(ctx && ctx.loaded && ctx.redo.length), count: ctx && ctx.loaded ? ctx.records.length : 0, ready: !!(ctx && ctx.loaded && pal && pal.loaded), error: ctx && ctx.error || pal && pal.error || '', ownerColors: pal && pal.loaded ? copy(visibleColors()) : {}, propertyPreview: !!propertyPreview, pendingStructure: !!anchor }; }
    function emit() { if (!destroyed) notify(summary()); }
    function allContexts() { return Object.keys(contexts).map(function (id) { return contexts[id]; }).concat(Object.keys(palettes).map(function (id) { return palettes[id]; })); }
    function contextMap(ctx) { return ctx.isPalette ? ctx.key.slice(0, -8) : ctx.key.slice(0, ctx.key.lastIndexOf('|floor|')); }
    function pendingSaves() {
      return allContexts().filter(function (ctx) { return ctx.loaded && ctx.dirty && ctx.error; }).map(function (ctx) {
        return { mapId: contextMap(ctx), floor: ctx.isPalette ? null : Number(ctx.key.slice(ctx.key.lastIndexOf('|floor|') + 7)), kind: ctx.isPalette ? 'palette' : 'annotations', error: ctx.error };
      });
    }
    function write(source) {
      // A floor and its shared palette are one logical edit. Include any dirty
      // dependency on retries too; never commit just the successful half. Other
      // maps are independent: a failed old-map write must not poison a healthy
      // map's saves or export by joining the same transaction.
      var mapId = contextMap(source), targets = allContexts().filter(function (ctx) { return contextMap(ctx) === mapId && ctx.loaded && ctx.dirty; });
      if (!targets.length || targets.every(function (ctx) { return ctx.saving && ctx.queuedRevision === ctx.revision; })) return;
      var revisions = targets.map(function (ctx) { if (ctx.saveTimer != null) { host.clearTimeout(ctx.saveTimer); ctx.saveTimer = null; } ctx.saving++; ctx.queuedRevision = ctx.revision; return ctx.revision; });
      var entries = targets.map(function (ctx) { return { key: ctx.key, value: ctx.isPalette ? { version: 2, colors: copy(ctx.colors), size: ctx.size, sizeRatio: ctx.sizeRatio, legacySizeRatio: ctx.legacySizeRatio } : { version: 2, records: copy(ctx.records) } }; });
      chain = chain.catch(function () {}).then(function () { return store.putBatch(entries); }).then(function () {
        var changed = false; targets.forEach(function (ctx, index) { var previousError = ctx.error; if (ctx.revision === revisions[index]) { ctx.dirty = false; ctx.error = ''; } if (previousError !== ctx.error) changed = true; }); return changed;
      }, function () { targets.forEach(function (ctx) { ctx.error = '标注保存失败，本次修改暂留内存，请检查手机存储并重试'; }); return true; }).then(function (changed) { targets.forEach(function (ctx) { ctx.saving--; }); if (changed) emit(); });
    }
    function pendingWrite(ctx) { if (ctx.saveTimer != null) { host.clearTimeout(ctx.saveTimer); ctx.saveTimer = null; } if (ctx.loaded && ctx.dirty) write(ctx); }
    function markDirty(ctx) {
      ctx.dirty = true; ctx.revision++;
      if (ctx.saveTimer != null) { host.clearTimeout(ctx.saveTimer); ctx.saveTimer = null; }
    }
    function save(ctx, deferred) { markDirty(ctx); if (deferred) ctx.saveTimer = host.setTimeout(function () { ctx.saveTimer = null; write(ctx); }, 150); else write(ctx); }
    function colorFor(id, defer) { var pal = palette(); if (!id || !pal || !pal.loaded) return '#a9b0bb'; if (!pal.colors[id]) { pal.colors[id] = PALETTE[Object.keys(pal.colors).length % PALETTE.length]; if (defer) markDirty(pal); else save(pal); } return pal.colors[id]; }
    function ownerToken(pal, id) { return pal.ownerTokens[id] || (pal.ownerTokens[id] = { floor: null }); }
    function touchOwners(ctx, next, skip) {
      var pal = palette(); if (!pal || !pal.loaded) return;
      next.forEach(function (item) {
        if (!item.owner || item.owner === skip) return;
        var before = ctx.records.find(function (value) { return value.id === item.id; });
        if (before && ['owner', 'controllerSide', 'condition', 'source', 'note', 'access', 'itemId'].every(function (name) { return before[name] === item[name]; })) return;
        // Crossing a floor creates a dependency fence. It is intentionally not
        // undone: older local history must not rewrite a later shared choice.
        if (ownerToken(pal, item.owner).floor !== ctx.key) pal.ownerTokens[item.owner] = { floor: ctx.key };
      });
    }
    function applyColorChange(change, direction, initial) {
      if (!change) return; var pal = palette(), token = ownerToken(pal, change.owner), value = direction === 'undo' ? change.before : change.after;
      if (initial) { change.beforeToken = token; change.afterToken = { floor: current().key }; }
      else if (token !== (direction === 'undo' ? change.afterToken : change.beforeToken)) return;
      pal.ownerTokens[change.owner] = direction === 'undo' ? change.beforeToken : change.afterToken;
      // Allocated colors are a harmless cache. Keeping an originally absent
      // entry protects references on unvisited, migrated, or evicted floors.
      if (value != null && pal.colors[change.owner] !== value) { pal.colors[change.owner] = value; markDirty(pal); }
    }
    function commit(next, resizeId, colorChange) {
      var ctx = current(); if (!ctx || !ctx.loaded) return;
      if (JSON.stringify(next) === JSON.stringify(ctx.records) && !colorChange) { render(); emit(); return; }
      if (!resizeId) touchOwners(ctx, next);
      var previous = ctx.undo[ctx.undo.length - 1], now = Date.now();
      if (resizeId && previous && previous.resizeId === resizeId && previous.after === ctx.records && now - previous.time < 500 && !ctx.redo.length) { previous.after = next; previous.time = now; }
      else { ctx.undo.push({ before: ctx.records, after: next, resizeId: resizeId || null, colorChange: colorChange || null, time: now }); if (ctx.undo.length > HISTORY) ctx.undo.shift(); }
      ctx.redo = []; ctx.records = next; applyColorChange(colorChange, 'redo', true); save(ctx, !!resizeId); render(); emit();
    }
    // Property forms preview an overlay. Persisted records, export snapshots
    // and history stay untouched until the user commits the form.
    function previewUpdate(patch, ownerColor) {
      var item = selectedBase(), ctx = current(), pal = palette(); if (!item || !ctx || !ctx.loaded || !pal || !pal.loaded) return false;
      patch = patch || {}; var next = Object.assign({}, item), changes = {};
      ['owner', 'controllerSide', 'condition', 'source', 'note', 'access'].forEach(function (name) { if (Object.prototype.hasOwnProperty.call(patch, name)) next[name] = patch[name]; });
      if (patch.controllerSide === 'original') next.controllerSide = side((findItem(host, next.itemId) || {}).side) || item.controllerSide;
      try { next = record(next, true); } catch (error) { ctx.error = error.message; emit(); return false; }
      ['owner', 'controllerSide', 'condition', 'source', 'note', 'access'].forEach(function (name) { changes[name] = next[name]; });
      var previewColor = next.owner ? color(ownerColor) : null;
      if (next.owner && !previewColor && !pal.colors[next.owner]) previewColor = PALETTE[Object.keys(pal.colors).length % PALETTE.length];
      propertyPreview = { key: ctx.key, id: item.id, patch: changes, colorOwner: next.owner, color: previewColor };
      render(); emit(); return true;
    }
    function cancelPreview() { if (!propertyPreview) return; propertyPreview = null; render(); emit(); }
    function commitPreview() {
      var draft = propertyPreview, ctx = current(), pal = palette(), item = selectedBase();
      if (!draft || !item || !ctx || !pal || !pal.loaded || draft.key !== ctx.key || draft.id !== item.id) return false;
      var next = record(Object.assign({}, item, draft.patch), true), ownerColor = draft.color;
      if (next.owner && !ownerColor && !pal.colors[next.owner]) ownerColor = PALETTE[Object.keys(pal.colors).length % PALETTE.length];
      var change = next.owner && ownerColor && pal.colors[next.owner] !== ownerColor ? { owner: next.owner, before: pal.colors[next.owner] || null, after: ownerColor } : null;
      propertyPreview = null; commit(ctx.records.map(function (value) { return value.id === next.id ? next : value; }), null, change); return true;
    }
    function project(point, index) { var rect = frame.rects[index], box = configs.box, state = camera(frame, index), scale = frame.fit * state.scale, radians = state.angle * Math.PI / 180, dx = (point.x - .5) * box[2], dy = (point.y - .5) * box[3]; return { x: rect.width / 2 + state.x + (dx * Math.cos(radians) - dy * Math.sin(radians)) * scale, y: rect.height / 2 + state.y + (dx * Math.sin(radians) + dy * Math.cos(radians)) * scale }; }
    function rememberProjection() {
      var data = catalog(host), pal = palette();
      projection = { fit: frame.fit, referenceFit: frame.referenceFit,
        mode: mode, selectedId: selectedId, pane: pane, catalog: data, items: data.items, itemCount: (data.items || []).length, palette: pal, paletteRevision: pal && pal.revision,
        panes: layers.map(function (layer, index) { var rect = frame.rects[index], ctx = ensure(key(configs.floors[index]), false); return { camera: camera(frame, index), rect: [rect.left, rect.top, rect.width, rect.height], context: ctx, records: ctx.records, revision: ctx.revision, loaded: ctx.loaded }; }) };
    }
    function panProjection(previous) {
      if (!projection || !previous || !configs || destroyed || pending || anchor || propertyPreview) return false;
      var data = catalog(host), pal = palette(), moved = false;
      if (projection.fit !== frame.fit || projection.referenceFit !== frame.referenceFit ||
          projection.mode !== mode || projection.selectedId !== selectedId || projection.pane !== pane || projection.catalog !== data || projection.items !== data.items ||
          projection.itemCount !== (data.items || []).length || projection.palette !== pal || projection.paletteRevision !== (pal && pal.revision)) return false;
      for (var index = 0; index < layers.length; index++) {
        if (!layers[index]) continue;
        var saved = projection.panes[index], rect = frame.rects[index], ctx = ensure(key(configs.floors[index]), false);
        var state = camera(frame, index), prior = camera(previous, index);
        if (prior.x !== state.x || prior.y !== state.y) moved = true;
        if (!saved || saved.camera.scale !== state.scale || saved.camera.angle !== state.angle ||
            saved.context !== ctx || saved.records !== ctx.records || saved.revision !== ctx.revision || saved.loaded !== ctx.loaded ||
            saved.rect[0] !== rect.left || saved.rect[1] !== rect.top || saved.rect[2] !== rect.width || saved.rect[3] !== rect.height) return false;
      }
      // Absolute offset from the last full projection, never accumulated event
      // deltas. The SVG viewport stays fixed so offscreen symbols can enter.
      // Unchanged geometry can be a catalogue refresh, even with the same IDs.
      if (!moved) return false;
      layers.forEach(function (layer, index) {
        if (!layer) return;
        var state = camera(frame, index), base = projection.panes[index].camera;
        var value = (state.x !== base.x || state.y !== base.y) ? 'translate(' + (state.x - base.x) + ' ' + (state.y - base.y) + ')' : null;
        var content = layer._annotationContent;
        if (content.getAttribute('transform') === value) return;
        if (value === null) content.removeAttribute('transform');
        else content.setAttribute('transform', value);
      });
      return true;
    }
    function render() {
      if (!configs || !frame || destroyed) return; var colors = visibleColors();
      layers.forEach(function (layer, index) {
        if (!layer) return; var content = layer._annotationContent, cache = layer._annotationCache || (layer._annotationCache = Object.create(null)), retained = Object.create(null), rect = frame.rects[index]; layerSize(layer, rect);
        if (content.hasAttribute('transform')) content.removeAttribute('transform');
        var ctx = ensure(key(configs.floors[index]), false), list = ctx.loaded ? ctx.records.map(function (item) { return effective(item, ctx.key); }) : []; if (pending && pending.floor === configs.floors[index]) list = list.map(function (item) { return item.id === pending.record.id ? effective(pending.record, ctx.key) : item; }); var previousGroup = null;
        list.forEach(function (item) { retained[item.id] = true; cache[item.id] = appendRecordSvg(host.document, content, item, { item: findItem(host, item.itemId), ownerColors: colors, box: configs.box, structureScale: frame.fit * camera(frame, index).scale, pointSize: screenSize(item, index), project: function (point) { return project(point, index); }, showNotes: true, selected: mode !== 'off' && item.id === selectedId && pane === index }, cache[item.id]); var group = cache[item.id]; if (group.previousSibling !== previousGroup) content.insertBefore(group, previousGroup ? previousGroup.nextSibling : content.firstChild); previousGroup = group; });
        Object.keys(cache).forEach(function (id) { if (!retained[id]) { if (cache[id].parentNode) cache[id].parentNode.removeChild(cache[id]); delete cache[id]; } });
        if (layer._annotationPreview) { layer._annotationPreview.remove(); layer._annotationPreview = null; }
        if (anchor && anchor.floor === configs.floors[index]) { var point = project(anchor, index); layer._annotationPreview = element(host.document, 'circle', { cx: point.x, cy: point.y, r: 7, fill: '#fff', stroke: '#000', 'stroke-width': 2, 'class': 'map-annotation-preview' }, content); }
      });
      rememberProjection();
    }
    function cancel() { pending = null; anchor = null; render(); emit(); }
    function configure(value) {
      var changed = value.changedPanes;
      if (!changed || changed[pane]) { propertyPreview = null; pending = null; anchor = null; }
      if (configs && configs.mapId !== value.mapId) { mode = 'off'; itemId = ''; selectedId = null; ownerDefaults = {}; Object.keys(contexts).forEach(function (id) { contexts[id].undo = []; contexts[id].redo = []; }); }
      var previousFloor = configs && configs.floors[pane]; configs = { mapId: value.mapId, box: value.box.slice(), floors: value.floors.slice(), split: !!value.split, panes: value.panes }; if (!configs.split) pane = 0; if (previousFloor !== configs.floors[pane]) selectedId = null;
      layers.forEach(function (layer, index) {
        if (!changed || changed[index]) {
          if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
          layers[index] = null;
        }
      });
      if (!changed) layers = [];
      else if (!configs.split) layers.length = Math.min(layers.length, 1);
      projection = null;
      configs.panes.forEach(function (target, index) {
        if (index && !configs.split || changed && !changed[index]) return;
        var layer = element(host.document, 'svg', { 'class': 'map-annotation-layer', 'aria-hidden': 'true' });
        layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden;z-index:4;';
        layer._annotationContent = element(host.document, 'g', { 'class': 'map-annotation-content' }, layer);
        target.appendChild(layer); layers[index] = layer; ensure(key(configs.floors[index]), false);
      });
      palette(); render(); emit();
    }
    function hit(index, point, visibleOnly) {
      if (!configs || !frame || !validPoint(point)) return null; var ctx = ensure(key(configs.floors[index]), false); if (!ctx.loaded) return null;
      var p = project(point, index), nearest = null, distance = Infinity;
      ctx.records.forEach(function (item) {
        var a = project(item, index), d, endpoint = null, matches;
        if (finite(item.x2)) {
          var b = project({ x: item.x2, y: item.y2 }, index), dx = b.x - a.x, dy = b.y - a.y, denominator = dx * dx + dy * dy, t = denominator ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / denominator)) : 0;
          d = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
          var thickness = frame.fit * camera(frame, index).scale * configs.box[2] * .006;
          matches = d <= (visibleOnly ? thickness * .65 : Math.max(22, thickness * .65));
          if (item.id === selectedId && Math.hypot(p.x - a.x, p.y - a.y) <= (visibleOnly ? 7 : 14)) endpoint = 'first';
          else if (item.id === selectedId && Math.hypot(p.x - b.x, p.y - b.y) <= (visibleOnly ? 7 : 14)) endpoint = 'second';
          if (endpoint) { d = 0; matches = true; }
        } else {
          var extent = screenSize(item, index), x = p.x - a.x, y = p.y - a.y;
          d = Math.hypot(x, y);
          // The badge extends slightly past the body. Placement uses painted
          // bounds only, so a tiny icon's invisible touch padding cannot eat a
          // nearby intended placement. Editing keeps the generous 44px target.
          var inside = x >= -extent * .545 && x <= extent * .59 && y >= -extent * .545 && y <= extent * .59;
          if (item.access !== 'none' && Math.hypot(x - extent * .5, y + extent * .5) <= extent * .115) inside = true;
          matches = inside || (!visibleOnly && d <= 22);
        }
        if (matches && d <= distance) { distance = d; nearest = { item: item, endpoint: endpoint }; }
      }); return nearest;
    }
    function hitAt(index, point) { return !!hit(configs && configs.split && index === 1 ? 1 : 0, point, false); }
    function selectAt(index, point) {
      var target = configs && configs.split && index === 1 ? 1 : 0, found = hit(target, point, false);
      if (!found) return false;
      if (!propertyPreview || propertyPreview.key !== key(configs.floors[target]) || propertyPreview.id !== found.item.id) propertyPreview = null;
      pending = null; anchor = null; pane = target; selectedId = found.item.id; mode = 'edit'; itemId = ''; render(); emit(); return true;
    }
    function start(index, point) {
      if (mode === 'off' || !configs || !point) return false; var targetPane = configs.split && index === 1 ? 1 : 0; if (targetPane !== pane) propertyPreview = null; pane = targetPane; var found = hit(pane, point, mode === 'place'); if (!found) { emit(); return false; }
      if (selectedId !== found.item.id) propertyPreview = null; selectedId = found.item.id; var pal = palette(); if (!pal || !pal.loaded) { emit(); return true; }
      pending = { record: copy(found.item), before: copy(found.item), start: point, endpoint: found.endpoint, floor: configs.floors[pane] }; anchor = null; render(); emit(); return true;
    }
    function move(point) {
      if (!pending || !point) return; var item = pending.record, before = pending.before;
      if (pending.endpoint === 'first') { item.x = point.x; item.y = point.y; }
      else if (pending.endpoint === 'second') { item.x2 = point.x; item.y2 = point.y; }
      else { var dx = point.x - pending.start.x, dy = point.y - pending.start.y; if (finite(before.x2)) { dx = Math.max(-Math.min(before.x, before.x2), Math.min(1 - Math.max(before.x, before.x2), dx)); dy = Math.max(-Math.min(before.y, before.y2), Math.min(1 - Math.max(before.y, before.y2), dy)); item.x2 = before.x2 + dx; item.y2 = before.y2 + dy; } else { dx = Math.max(-before.x, Math.min(1 - before.x, dx)); dy = Math.max(-before.y, Math.min(1 - before.y, dy)); } item.x = before.x + dx; item.y = before.y + dy; } render();
    }
    function end(cancelled, point) { if (!pending) return; if (!cancelled && point) move(point); var operation = pending; pending = null; if (!cancelled) { var ctx = current(); commit(ctx.records.map(function (item) { return item.id === operation.record.id ? operation.record : item; })); } else { render(); emit(); } }
    function tap(index, point) {
      if (mode === 'off' || !configs || !point) return; var targetPane = configs.split && index === 1 ? 1 : 0; if (targetPane !== pane) propertyPreview = null; pane = targetPane; var ctx = current(), pal = palette(); if (!ctx.loaded || !pal.loaded) { emit(); return; }
      var found = hit(pane, point, mode === 'place'); if (found) { if (selectedId !== found.item.id) propertyPreview = null; selectedId = found.item.id; render(); emit(); return; }
      var meta = findItem(host, itemId); if (mode !== 'place' || !meta || meta.retired) { propertyPreview = null; selectedId = null; render(); emit(); return; }
      if (ctx.records.length >= LIMIT) { ctx.error = '当前楼层标注较多，请删除部分后重试'; emit(); return; }
      var structure = meta.kind === 'structure' || !!meta.structure;
      if (structure && (!anchor || anchor.floor !== configs.floors[pane])) { anchor = { x: point.x, y: point.y, floor: configs.floors[pane] }; render(); emit(); return; }
      if (structure && Math.hypot((point.x - anchor.x) * configs.box[2], (point.y - anchor.y) * configs.box[3]) < configs.box[2] * .002) return;
      initializePlacementDefault(pal);
      var next = { id: 'a' + Date.now().toString(36) + '-' + (++sequence), itemId: itemId, x: structure ? anchor.x : point.x, y: structure ? anchor.y : point.y, owner: owner, size: mapSize(), sizeRatio: mapSizeRatio(), controllerSide: side(meta.side) || 'defense', condition: 'normal', source: '', note: '', access: 'none' };
      Object.assign(next, chosenAttributes); if (structure) { next.x2 = point.x; next.y2 = point.y; } colorFor(next.owner, true); anchor = null; selectedId = next.id; commit(ctx.records.concat([record(next)])); if (!continuous) { mode = 'edit'; itemId = ''; } render(); emit();
    }
    var chosenAttributes = {};
    function choose(id, opts) {
      var meta = findItem(host, id); if (!meta || meta.retired) return false; propertyPreview = null; cancel(); opts = opts || {}; selectedId = null; itemId = id; mode = 'place'; owner = Object.prototype.hasOwnProperty.call(opts, 'owner') ? (identifier(opts.owner) ? opts.owner : null) : meta.operatorId || ownerDefaults[meta.side] || null; if (meta.kind === 'operator') owner = meta.operatorId || meta.id.replace(/^operator[-_]/, '');
      ownerDefaults[meta.side] = owner; chosenAttributes = {}; ['controllerSide', 'condition', 'source', 'note', 'access'].forEach(function (name) { if (opts[name] != null) chosenAttributes[name] = opts[name]; }); if (opts.size) setSize(opts.size); emit(); return true;
    }
    function update(patch) {
      propertyPreview = null; cancel(); var item = selectedBase(), ctx = current(); if (!item || !ctx || !ctx.loaded) return false; patch = patch || {}; var next = Object.assign({}, item); ['x', 'y', 'x2', 'y2', 'owner', 'controllerSide', 'condition', 'source', 'note', 'access', 'size', 'sizeRatio', 'itemId'].forEach(function (name) { if (Object.prototype.hasOwnProperty.call(patch, name)) next[name] = patch[name]; });
      if (next.itemId !== item.itemId && (findItem(host, next.itemId) || {}).retired) return false;
      if (patch.controllerSide === 'original') next.controllerSide = side((findItem(host, next.itemId) || {}).side) || item.controllerSide;
      if (patch.size && !Object.prototype.hasOwnProperty.call(patch, 'sizeRatio')) next.sizeRatio = normalizedSize(patch.size);
      try { next = record(next, true); } catch (error) { ctx.error = error.message; emit(); return false; } colorFor(next.owner, true); commit(ctx.records.map(function (value) { return value.id === next.id ? next : value; })); return true;
    }
    function history(direction) { propertyPreview = null; cancel(); var ctx = current(); if (!ctx || !ctx.loaded) return; var from = direction === 'undo' ? ctx.undo : ctx.redo, to = direction === 'undo' ? ctx.redo : ctx.undo, operation = from.pop(); if (!operation) return; operation.resizeId = null; to.push(operation); var next = direction === 'undo' ? operation.before : operation.after; touchOwners(ctx, next, operation.colorChange && operation.colorChange.owner); ctx.records = next; applyColorChange(operation.colorChange, direction); if (!ctx.records.some(function (item) { return item.id === selectedId; })) selectedId = null; save(ctx); render(); emit(); }
    async function flush(targets) { var all = targets || Object.keys(contexts).map(function (id) { return contexts[id]; }).concat(Object.keys(palettes).map(function (id) { return palettes[id]; })); await Promise.all(all.map(function (ctx) { return ctx.promise; })); all.forEach(pendingWrite); await chain; all.forEach(function (ctx) { if (ctx.loaded && ctx.dirty && !ctx.saving) pendingWrite(ctx); }); await chain; if (all.some(function (ctx) { return !ctx.loaded || ctx.dirty; })) throw new Error('标注尚未成功保存，请检查存储后重试'); }
    async function snapshot(floor) {
      if (!configs || !Number.isFinite(Number(floor))) throw new Error('标注楼层无效');
      var mapId = configs.mapId, box = configs.box.slice();
      var pal = ensure(paletteKey(), true, true), ctx = ensure(key(Number(floor)), false, true);
      await flush([ctx, pal]);
      if (!ctx.loaded || !pal.loaded || ctx.dirty || pal.dirty) throw new Error(ctx.error || pal.error || '标注读取失败');
      if (!configs || configs.mapId !== mapId) throw new Error('地图已切换，请重新导出');
      return { version: 2, mapId: mapId, floor: Number(floor), records: copy(ctx.records), ownerColors: copy(pal.colors), size: pal.size, sizeRatio: pal.sizeRatio, coordinateSpace: box };
    }
    function backupFloors(mapId, floors) {
      if ((!identifier(mapId) && !/^[a-z0-9][a-z0-9_-]{0,63}~[a-f0-9]{32}$/.test(mapId)) || !Array.isArray(floors) || floors.length > 64) throw new Error('备份地图或楼层无效');
      var seen = Object.create(null);
      return floors.map(function (floor) { if (!finite(floor) || Math.floor(floor) !== floor || floor < -10 || floor > 30 || seen[floor]) throw new Error('备份楼层无效或重复'); seen[floor] = true; return floor; });
    }
    async function exportBackup(mapId, floors, checkExport) {
      floors = backupFloors(mapId, floors);
      var pal = ensure(mapId + '|palette', true, true), targets = floors.map(function (floor) { return ensure(mapId + '|floor|' + floor, false, true); });
      await Promise.all(targets.concat([pal]).map(function (ctx) { return ctx.promise; }));
      if (checkExport) checkExport();
      await flush(targets.concat([pal]));
      if (checkExport) checkExport();
      return { palette: checkedPalette({ version: 2, colors: copy(pal.colors), size: pal.size, sizeRatio: pal.sizeRatio, legacySizeRatio: pal.legacySizeRatio }), floors: floors.map(function (floor, index) { return { floor: floor, document: { version: 2, records: copy(targets[index].records) } }; }) };
    }
    async function importBackup(mapId, value, erase) {
      if (!value || !value.palette || !Array.isArray(value.floors)) throw new Error('图标备份无效');
      var floors = backupFloors(mapId, value.floors.map(function (entry) { return entry && entry.floor; })), pal = checkedPalette(value.palette);
      var entries = value.floors.map(function (entry, index) { return { key: mapId + '|floor|' + floors[index], value: erase ? null : { version: 2, records: checked(entry.document, pal.legacySizeRatio) } }; });
      entries.push({ key: mapId + '|palette', value: erase ? null : pal });
      if (erase) entries.forEach(function (entry) { entry.erase = true; });
      await flush(allContexts().filter(function (ctx) { return contextMap(ctx) === mapId; }));
      var importing = chain.catch(function () {}).then(function () { return store.putBatch(entries); });
      chain = importing.catch(function () {}); await importing;
      entries.forEach(function (entry) { if (entry.key === mapId + '|palette') delete palettes[entry.key]; else delete contexts[entry.key]; });
      if (configs && configs.mapId === mapId) {
        propertyPreview = null; pending = null; anchor = null; mode = 'off'; itemId = ''; selectedId = null;
        var loaded = [palette()]; configs.floors.forEach(function (floor) { loaded.push(ensure(key(floor), false)); });
        await Promise.all(loaded.map(function (ctx) { return ctx.promise; })); render(); emit();
      }
    }
    function setSize(value) { selectedSize = size(value); var pal = palette(); if (pal) { pal.defaultSizePending = false; pal.globalDefaultInitialized = true; } if (pal && pal.loaded) { pal.size = selectedSize; pal.sizeRatio = normalizedSize(selectedSize); save(pal); } else if (pal) { pal.pendingSize = selectedSize; pal.pendingSizeRatio = normalizedSize(selectedSize); } render(); emit(); }
    function pixelsRatio(value) {
      var pixels = Number(value), unit = configs && frame ? Math.max(configs.box[2], configs.box[3]) * frame.fit * camera(frame, pane).scale : 0;
      return positive(pixels) && positive(unit) && positive(pixels / unit) ? pixels / unit : null;
    }
    function setPlacementSizePixels(value) {
      var ratio = pixelsRatio(value), pal = palette(); if (!ratio || !pal) return false;
      pal.defaultSizePending = false;
      pal.globalDefaultInitialized = true;
      if (pal.loaded) { if (Math.abs(pal.sizeRatio - ratio) <= Number.EPSILON * Math.max(pal.sizeRatio, ratio)) return true; pal.sizeRatio = ratio; save(pal, true); }
      else pal.pendingSizeRatio = ratio;
      render(); emit(); return true;
    }
    function setSizePixels(value) {
      var ratio = pixelsRatio(value); if (!ratio) return false;
      var item = selectedBase(), ctx = current(); if (!item) return setPlacementSizePixels(value);
      if (Math.abs(item.sizeRatio - ratio) <= Number.EPSILON * Math.max(item.sizeRatio, ratio)) return true;
      var next = Object.assign({}, item, { sizeRatio: ratio });
      commit(ctx.records.map(function (value) { return value.id === item.id ? next : value; }), item.id); return true;
    }
    function endSession() { propertyPreview = null; cancel(); mode = 'off'; itemId = ''; selectedId = null; Object.keys(contexts).forEach(function (id) { contexts[id].undo = []; contexts[id].redo = []; }); emit(); return flush(); }
    return {
      configure: configure, summary: summary, apply: function (value) { var before = screenSize(), previous = frame; frame = value; if (!panProjection(previous)) render(); if (screenSize() !== before) emit(); }, start: start, move: move, end: end, tap: tap, cancel: cancel, choose: choose, update: update, previewUpdate: previewUpdate, cancelPreview: cancelPreview, commitPreview: commitPreview, snapshot: snapshot, selectAt: selectAt, hitAt: hitAt,
      setMode: function (value) {
        propertyPreview = null; cancel(); mode = value ? 'edit' : 'off'; itemId = ''; selectedId = null;
        if (value && configs) {
          ensure(paletteKey(), true, true);
          configs.floors.forEach(function (floor, index) {
            var id = key(floor);
            if (index === pane || contexts[id]) ensure(id, false, true);
          });
        }
        render(); emit();
      },
      refreshCatalog: function () {
        var meta = findItem(host, itemId);
        if (mode === 'place' && (!meta || meta.retired)) { mode = 'edit'; itemId = ''; anchor = null; }
        (catalog(host).operators || []).forEach(function (op) {
          if (op.retired && ownerDefaults[op.side] === op.id) delete ownerDefaults[op.side];
          if (op.retired && owner === op.id) owner = null;
        });
      },
      setPane: function (value) { propertyPreview = null; cancel(); pane = configs && configs.split && Number(value) === 1 ? 1 : 0; selectedId = null; render(); emit(); },
      setSize: setSize,
      setSizePixels: setSizePixels,
      setPlacementSizePixels: setPlacementSizePixels,
      setGlobalDefaultSizePixels: setGlobalDefaultSizePixels,
      setOwner: function (value) { owner = identifier(value) ? value : null; var meta = findItem(host, itemId); if (meta) ownerDefaults[meta.side] = owner; colorFor(owner); emit(); },
      setContinuous: function (value) { continuous = !!value; emit(); },
      setOwnerColor: function (id, value) { propertyPreview = null; var pal = palette(), next = color(value); if (pal && pal.loaded && identifier(id) && next) { pal.ownerTokens[id] = { floor: current().key }; pal.colors[id] = next; save(pal); render(); emit(); } },
      remove: function () { propertyPreview = null; cancel(); var ctx = current(); if (ctx && ctx.loaded && selectedId) { commit(ctx.records.filter(function (item) { return item.id !== selectedId; })); selectedId = null; emit(); } },
      clear: function () { propertyPreview = null; cancel(); var ctx = current(); if (ctx && ctx.loaded) { selectedId = null; commit([]); } },
      hasFloorContent: async function (mapId, floor) {
        var key = mapId + '|floor|' + floor, cached = contexts[key];
        if (cached && cached.loaded) return cached.records.length > 0;
        var value = await store.get(key);
        return !!value && (value.version === 1 || value.version === 2) && Array.isArray(value.records) && value.records.length > 0;
      },
      recordedFloorKeys: async function (mapId, probe) {
        var keys = store.keys ? await store.keys(mapId + '|') : await probe(store, ['floor']);
        return keys.concat(Object.keys(contexts).filter(function (key) { return key.startsWith(mapId + '|') && contexts[key].dirty; }));
      },
      undo: function () { history('undo'); }, redo: function () { history('redo'); }, flush: flush, pendingSaves: pendingSaves, endSession: endSession, exportBackup: exportBackup, importBackup: importBackup,
      destroy: function () { propertyPreview = null; cancel(); mode = 'off'; var saving = flush().catch(function () {}); destroyed = true; layers = []; saving.then(function () { if (!options.store && store.close) store.close(); }); }
    };
  }
  var api = { DEFAULT_SIZE_PIXELS: DEFAULT_SIZE_PIXELS, create: create, createMemoryStore: memoryStore, createStore: defaultStore, appendRecordSvg: appendRecordSvg, renderExport: renderExport, pointSize: pointSize, checkedRecords: checked, checkedPalette: checkedPalette };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MobileMapAnnotations = api;
})(typeof window !== 'undefined' ? window : globalThis);
