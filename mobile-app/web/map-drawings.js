/* Floor persistence with independent view drafts and left-side save priority. */
(function (root) {
  'use strict';
  var SVG = 'http://www.w3.org/2000/svg', MAX_STROKES = 240, MAX_POINTS = 512, MAX_TOTAL = 24000, HISTORY = 24;
  // Preview chunks: the live stroke is drawn by appending to the tail chunk, so
  // a frame costs the same at point 50 and point 400. The value is also the
  // hard upper bound used by the regression suite (ceil(points / CHUNK) + 1).
  var CHUNK = 32;
  // Pressure is decoration, geometry is authoritative: a bad pressure value only
  // loses the width variation, never the stroke itself.
  var PRESSURE_MIN = .4, PRESSURE_RANGE = .6, PRESSURE_MERGE = .06;
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function color(value) { return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null; }
  function contextKey(map, floor) { return map + '|floor|' + floor; }
  function quantize(value) { return Math.round(value * 100) / 100; }
  function clampUnit(value) { return value < 0 ? 0 : value > 1 ? 1 : value; }
  // Optional per-point pressure: absent when the stroke carried none, truncated
  // when longer than the geometry, and dropped entirely (never thrown) when a
  // single sample is unusable.
  function checkedPressures(value, length) {
    if (!Array.isArray(value) || !value.length || !(length > 0)) return null;
    var values = value.length > length ? value.slice(0, length) : value.slice();
    for (var index = 0; index < values.length; index++) { if (!finite(values[index]) || values[index] < 0 || values[index] > 1) return null; }
    return values.map(quantize);
  }
  function checkedStrokes(value, legacy) {
    if (!value || value.version !== (legacy ? 1 : 2) || !Array.isArray(value.strokes) || value.strokes.length > (legacy ? 120 : MAX_STROKES)) throw new Error('已保存的笔迹格式无效');
    var ids = Object.create(null), total = 0;
    return value.strokes.map(function (stroke) {
      if (!stroke || typeof stroke.id !== 'string' || !/^[a-z0-9_-]{1,80}$/i.test(stroke.id) || ids[stroke.id] || !color(stroke.color) || !finite(stroke.width) || stroke.width <= 0 || stroke.width > 1 || !Array.isArray(stroke.points) || !stroke.points.length || stroke.points.length > MAX_POINTS) throw new Error('已保存的笔迹数据无效');
      ids[stroke.id] = true; total += stroke.points.length; if (total > (legacy ? 12000 : MAX_TOTAL)) throw new Error('已保存的笔迹数量过多');
      var next = { id: stroke.id, color: color(stroke.color), width: stroke.width, points: stroke.points.map(function (point) {
        if (!Array.isArray(point) || point.length !== 2 || !point.every(finite) || point[0] < 0 || point[0] > 1 || point[1] < 0 || point[1] > 1) throw new Error('已保存的笔迹坐标无效');
        return point.slice();
      }) };
      // A legacy (version 1) record simply has no pressures key; the same loose
      // validation keeps unknown future fields from ever failing a whole floor.
      var pressures = checkedPressures(stroke.pressures, next.points.length);
      if (pressures) next.pressures = pressures;
      return next;
    });
  }
  function createMemoryStore(seed) {
    var values = new Map();
    Object.keys(seed || {}).forEach(function (key) { values.set(key, copy(seed[key])); });
    return { keys: function () { return Array.from(values.keys()); }, get: function (key) { return Promise.resolve(values.has(key) ? copy(values.get(key)) : null); }, put: function (key, value) { values.set(key, copy(value)); return Promise.resolve(); }, remove: function (key) { values.delete(key); return Promise.resolve(); }, putIfAbsent: function (key, value) { if (!values.has(key)) values.set(key, copy(value)); return Promise.resolve(copy(values.get(key))); }, snapshot: function () { var out = {}; values.forEach(function (value, key) { out[key] = copy(value); }); return out; } };
  }
  function defaultStore(host) {
    var database = null, opening = null;
    function forget(db) { if (database === db) database = opening = null; }
    function fallback(method, key, value) {
      return Promise.resolve().then(function () {
        var storage = host.localStorage; if (!storage) throw new Error('手机未提供笔迹存储');
        if (method === 'keys') {
          var prefix = 'r6calls.mobile.drawings.v1:', keys = [];
          for (var i = 0; i < storage.length; i++) {
            var item = storage.key(i);
            if (item && item.startsWith(prefix + key)) keys.push(item.slice(prefix.length));
          }
          return keys;
        }
        var name = 'r6calls.mobile.drawings.v1:' + key;
        if (method === 'get') { var text = storage.getItem(name); return text ? JSON.parse(text) : null; }
        if (method === 'migrate') { var current = storage.getItem(name); if (current !== null) return JSON.parse(current); }
        if (method === 'remove') { storage.removeItem(name); return; }
        var text = JSON.stringify(value); if (text.length > 900000) throw new Error('当前楼层笔迹超过备用存储容量');
        storage.setItem(name, text);
        if (method === 'migrate') return value;
      });
    }
    function open() {
      if (!host.indexedDB) return Promise.resolve(null);
      if (opening) return opening;
      opening = new Promise(function (resolve, reject) {
        var done = false, request, timer = host.setTimeout(function () { finish(null, new Error('笔迹存储读取超时')); }, 6000);
        function finish(value, error) { if (done) { if (value) value.close(); return; } done = true; host.clearTimeout(timer); if (error) reject(error); else { database = value; resolve(value); } }
        try {
          request = host.indexedDB.open('r6calls-mobile-drawings', 1);
          request.onupgradeneeded = function () { if (!request.result.objectStoreNames.contains('contexts')) request.result.createObjectStore('contexts'); };
          request.onsuccess = function () {
            var db = request.result;
            db.onclose = function () { forget(db); };
            db.onversionchange = function () { forget(db); db.close(); };
            finish(db);
          };
          request.onerror = request.onblocked = function () { finish(null, new Error('笔迹存储暂时不可用')); };
        } catch (error) { finish(null, error); }
      }).catch(function (error) { opening = null; throw error; });
      return opening;
    }
    function transaction(method, key, value, reopened) {
      return open().then(function (db) {
        if (!db) return fallback(method, key, value);
        return new Promise(function (resolve, reject) {
          try {
            var tx = db.transaction('contexts', method === 'get' || method === 'keys' ? 'readonly' : 'readwrite'), store = tx.objectStore('contexts'), result = null;
            var request = method === 'keys' ? store.getAllKeys(host.IDBKeyRange && host.IDBKeyRange.bound(key, key + '\uffff'))
              : method === 'get' || method === 'migrate' ? store.get(key) : method === 'remove' ? store.delete(key) : store.put(value, key);
            request.onsuccess = function () {
              if (method === 'get' || method === 'keys') result = request.result == null ? null : request.result;
              else if (method === 'migrate') {
                result = request.result;
                if (result == null) { result = value; store.put(value, key); }
              }
            };
            tx.oncomplete = function () { resolve(result); };
            tx.onerror = tx.onabort = function () { reject(tx.error || new Error('笔迹存储不可用')); };
          } catch (error) {
            if (!tx && error.name === 'InvalidStateError') {
              forget(db);
              if (!reopened) { resolve(transaction(method, key, value, true)); return; }
            }
            reject(error);
          }
        });
      });
    }
    return { keys: function (prefix) { return transaction('keys', prefix); }, get: function (key) { return transaction('get', key); }, put: function (key, value) { return transaction('put', key, value); }, remove: function (key) { return transaction('remove', key); }, putIfAbsent: function (key, value) { return transaction('migrate', key, value); }, close: function () {
      var db = database;
      if (db) { forget(db); db.close(); }
    } };
  }
  function segmentDistance(point, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], length = dx * dx + dy * dy;
    var t = length ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length)) : 0;
    var x = point[0] - a[0] - t * dx, y = point[1] - a[1] - t * dy; return x * x + y * y;
  }
  function cross(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
  function segmentSeparation(a, b, c, d) {
    var ac = cross(a, b, c), ad = cross(a, b, d), ca = cross(c, d, a), cb = cross(c, d, b);
    if (((ac < 0 && ad > 0) || (ac > 0 && ad < 0)) && ((ca < 0 && cb > 0) || (ca > 0 && cb < 0))) return 0;
    return Math.min(segmentDistance(a, c, d), segmentDistance(b, c, d), segmentDistance(c, a, b), segmentDistance(d, a, b));
  }
  /* ---------------------------------------------------------- pressure ink */

  /** True only when the stroke carries usable per-point pressure. */
  function hasPressure(stroke) {
    return !!(stroke && Array.isArray(stroke.pressures) && stroke.pressures.length > 1 && stroke.pressures.some(function (value) { return finite(value) && value >= 0 && value <= 1; }));
  }
  function pressureFactor(value) { return PRESSURE_MIN + PRESSURE_RANGE * clampUnit(value); }
  // Same expression as pathData(): the preview and the committed path must agree
  // character for character, so both go through this formatter.
  function fmtAxis(box, axis, value) { return (box[axis] + value * box[axis + 2]).toFixed(4); }
  function axisPair(box, point) { return fmtAxis(box, 0, point[0]) + ',' + fmtAxis(box, 1, point[1]); }
  // Pure function shared by the interactive renderer and the full-floor export:
  // one geometry source, no second implementation. `width` values are already in
  // map units (the value of the SVG stroke-width attribute).
  function inkSegments(stroke, box) {
    var points = stroke && Array.isArray(stroke.points) ? stroke.points : [], pressures = stroke && Array.isArray(stroke.pressures) ? stroke.pressures : [];
    if (!(box && box.length === 4) || points.length < 2 || !finite(stroke.width)) return [];
    var widths = [], carried = .5, scale = stroke.width * box[2];
    for (var index = 0; index < points.length; index++) {
      var sample = pressures[index];
      if (finite(sample)) carried = clampUnit(sample);
      widths.push(scale * pressureFactor(carried));
    }
    var maximum = 0;
    for (var peak = 0; peak < widths.length; peak++) maximum = Math.max(maximum, widths[peak]);
    if (!(maximum > 0)) return [];
    var limit = maximum * PRESSURE_MERGE, segments = [], current = null;
    for (var position = 1; position < points.length; position++) {
      var thickness = (widths[position - 1] + widths[position]) / 2;
      // Continuous, no quantised ladder: a segment runs while its thickness stays
      // within the merge threshold of the width the segment started at (the
      // running width is not updated, otherwise a smooth ramp never splits).
      if (current && Math.abs(thickness - current.limit) < limit) { current.d += ' L' + axisPair(box, points[position]); continue; }
      if (current) segments.push({ d: current.d, width: current.width });
      current = { d: 'M' + axisPair(box, points[position - 1]) + ' L' + axisPair(box, points[position]), width: thickness, limit: thickness };
    }
    if (current) segments.push({ d: current.d, width: current.width });
    return segments;
  }
  function create(options) {
    options = options || {};
    var host = options.host || root, store = options.store || defaultStore(host), notify = typeof options.onChange === 'function' ? options.onChange : function () {};
    var records = Object.create(null), config = null, layers = [], drafts = [], pending = null, shapeDraft = null, shape = 'freehand', mode = 'off', selectedColor = '#ff4d5d', width = 4, pane = 0, sequence = 0, destroyed = false, transform = '', rightTransform = '', lastUsed = 0, writeChain = Promise.resolve();
    // Learned pressure reference for vendors that report outside 0-1
    // (HUAWEI M-Pencil 3 measured 0.03-10.06 in a HarmonyOS WebView). The
    // reference never drops below 1, so devices that stay in range keep the
    // exact historical 0-1 values and therefore byte-identical output.
    var pressureRef = 1;
    var shapeSteps = {
      line: ['点选直线起点', '点选终点，完成直线'],
      arrow: ['点选箭尾', '点选箭头指向的位置'],
      rectangle: ['点选第一个角', '点选对角，完成矩形'], triangle: ['点选第一个顶点', '点选第二个顶点', '点选第三个顶点，完成三角形'],
      circle: ['点选圆心', '点选圆周，完成圆形'], trapezoid: ['点选外框第一个角', '点选外框对角，完成梯形'],
      sector: ['点选扇形圆心', '点选起始半径端点', '点选终止方向，沿短弧完成扇形']
    };
    function currentKey(index) { return config ? contextKey(config.mapId, config.floors[index]) : null; }
    function currentDraft(index) { return drafts[index == null ? pane : index]; }
    function syncDraft(draft) {
      if (draft && draft.awaiting && records[draft.key] && draft.record !== records[draft.key]) draft.record = records[draft.key];
      if (draft && draft.awaiting && draft.record.loaded) {
        draft.strokes = draft.record.strokes.slice(); draft.loaded = true;
        if (draft.record.ready) { draft.awaiting = false; draft.ready = true; }
      }
    }
    function summary() {
      var draft = currentDraft(); syncDraft(draft);
      var step = shapeDraft ? shapeDraft.keys.length : 0;
      return { mode: mode, shape: shape, shapeStep: step, shapePending: !!shapeDraft, shapeHint: mode === 'pen' && shapeSteps[shape] ? shapeSteps[shape][step] || shapeSteps[shape][0] : '', color: selectedColor, width: width, pane: pane, canUndo: !!(draft && draft.ready && draft.undo.length), canRedo: !!(draft && draft.ready && draft.redo.length), count: draft && draft.loaded ? draft.strokes.length : 0, ready: !!(draft && draft.ready), error: draft && (draft.error || draft.record.error) || (!config ? '正在准备画笔…' : '') };
    }
    function emit() { if (!destroyed) notify(summary()); }
    function trimRecords() {
      var keys = Object.keys(records); if (keys.length <= 12) return;
      keys.sort(function (a, b) { return records[a].used - records[b].used; });
      keys.forEach(function (key) { var record = records[key]; if (Object.keys(records).length > 12 && !drafts.some(function (draft) { return draft && draft.record === record; }) && !record.loading && !record.saving && !record.dirty && !record.error) delete records[key]; });
    }
    function ensure(key) {
      var record = records[key];
      if (record && (record.ready || record.loading)) { record.used = ++lastUsed; return record; }
      if (record && record.migrating && record.loaded) { if (!record.saving) persist(record, key, true); return record; }
      record = records[key] = { strokes: [], ready: false, loaded: false, loading: true, saving: 0, dirty: false, migrating: false, revision: 0, used: ++lastUsed, queue: Promise.resolve(), error: '' };
      record.loadingPromise = Promise.resolve().then(function () { return store.get(key); }).then(function (value) {
        if (value != null) { record.strokes = checkedStrokes(value, false); record.ready = record.loaded = true; return; }
        var match = /^(.*)\|floor\|(-?\d+)$/.exec(key);
        if (!match) throw new Error('笔迹楼层编号无效');
        // An explicitly empty old-left record is authoritative. Only absence
        // permits the right backup; an unreadable left is never treated empty.
        return Promise.resolve(store.get(match[1] + '|0|' + match[2])).then(function (left) {
          if (left != null) return left;
          return store.get(match[1] + '|1|' + match[2]);
        }).then(function (old) {
          record.strokes = old == null ? [] : checkedStrokes(old, true); record.loaded = true;
          if (old != null) { record.migrating = record.dirty = true; record.revision++; persist(record, key, true); }
          else record.ready = true;
        });
      }).catch(function () { record.error = '笔迹读取失败，请退出画笔后重试；旧数据仍已保留'; }).then(function () {
        record.loading = false; if (!destroyed) { render(); emit(); trimRecords(); }
      });
      return record;
    }
    function persist(record, key, migrate) {
      // Whitelist write-back. A stroke without pressure keeps the historical
      // {id,color,width,points} shape and therefore the same serialized bytes.
      var value = { version: 2, strokes: record.strokes.map(function (stroke) {
        var saved = { id: stroke.id, color: stroke.color, width: stroke.width, points: stroke.points };
        if (Array.isArray(stroke.pressures) && stroke.pressures.length) saved.pressures = stroke.pressures;
        return saved;
      }) }, revision = record.revision;
      record.dirty = true; record.saving++;
      // One write chain ensures an older right-only view can never finish
      // after a newer left-authoritative view and replace its saved version.
      record.queue = writeChain = writeChain.catch(function () {}).then(function () {
        if (!migrate) return store.put(key, value);
        if (store.putIfAbsent) return store.putIfAbsent(key, value);
        return Promise.resolve(store.get(key)).then(function (existing) { if (existing != null) return existing; return Promise.resolve(store.put(key, value)).then(function () { return value; }); });
      }).then(function (actual) {
        if (migrate) { record.strokes = checkedStrokes(actual, false); record.loaded = record.ready = true; record.migrating = false; }
        if (record.revision === revision) { record.dirty = false; record.error = ''; }
      }, function () { record.error = migrate ? '旧笔迹已保留，但迁移保存失败，请重新进入画笔或稍后重试' : '笔迹保存失败，本次修改仅暂时保留，请检查手机可用存储'; }).catch(function () { record.error = '笔迹记录校验失败，旧数据已保留，请重试'; }).then(function () { record.saving--; render(); emit(); trimRecords(); });
    }
    function saveVisible() {
      var saved = Object.create(null);
      drafts.forEach(function (draft, index) {
        if (!draft || index && (!config || !config.split)) return;
        syncDraft(draft); var key = draft.key;
        if (saved[key]) return; saved[key] = true;
        if (!draft.ready) return;
        var record = draft.record;
        if (record.strokes.length === draft.strokes.length && record.strokes.every(function (stroke, position) { return stroke === draft.strokes[position]; })) return;
        record.strokes = draft.strokes.slice(); record.revision++; record.used = ++lastUsed; persist(record, key, false);
      });
    }
    function makeDraft(index) {
      var key = currentKey(index), record = ensure(key), draft = { key: key, mapId: config.mapId, floor: config.floors[index], record: record, strokes: [], undo: [], redo: [], loaded: false, ready: false, awaiting: true, error: '' };
      syncDraft(draft); return draft;
    }
    function commit(draft, next) {
      if (draft.strokes.length === next.length && draft.strokes.every(function (stroke, index) { return stroke === next[index]; })) return;
      draft.undo.push({ before: draft.strokes.slice(), after: next.slice() }); if (draft.undo.length > HISTORY) draft.undo.shift();
      draft.redo = []; draft.strokes = next.slice(); draft.error = ''; saveVisible(); render(); emit();
    }
    function pathData(points) {
      var box = config.box;
      return points.map(function (point, index) { return (index ? 'L' : 'M') + (box[0] + point[0] * box[2]).toFixed(4) + ',' + (box[1] + point[1] * box[3]).toFixed(4); }).join(' ') + (points.length === 1 ? ' l0.001,0' : '');
    }
    function applySegments(group, stroke) {
      // Only the outer <g> owns the class, the colour and the caps: the class
      // count therefore still equals the stroke count, and getAttribute('stroke')
      // still returns the chosen colour for every consumer.
      if (group.getAttribute('stroke') !== stroke.color) group.setAttribute('stroke', stroke.color);
      var segments = inkSegments(stroke, config.box), nodes = group._segmentNodes || (group._segmentNodes = []);
      segments.forEach(function (segment, index) {
        var node = nodes[index];
        if (!node) { node = host.document.createElementNS(SVG, 'path'); group.appendChild(node); nodes[index] = node; }
        node.setAttribute('d', segment.d);
        node.setAttribute('stroke-width', String(segment.width));
      });
      nodes.splice(segments.length).forEach(function (node) { if (node.parentNode) node.parentNode.removeChild(node); });
    }
    function pathFor(layer, stroke, preview) {
      var cache = layer._drawingPaths || (layer._drawingPaths = Object.create(null));
      var path = preview ? layer._drawingPreview : cache[stroke.id], boxKey = config.box.join(' ');
      var segmented = !preview && hasPressure(stroke), tag = segmented ? 'g' : 'path';
      if (!path || path.parentNode !== layer || path.localName !== tag) {
        if (path && path.parentNode) path.parentNode.removeChild(path);
        path = host.document.createElementNS(SVG, tag);
        path.setAttribute('class', preview ? 'map-drawing-preview' : 'map-drawing-stroke');
        if (preview) { layer._drawingPreview = path; layer._drawingPreviewChunks = [path]; }
        else { path.setAttribute('data-stroke-id', stroke.id); if (segmented) path.setAttribute('data-segmented', '1'); cache[stroke.id] = path; }
        path.setAttribute('fill', 'none'); path.setAttribute('stroke-linecap', 'round'); path.setAttribute('stroke-linejoin', 'round');
        layer.appendChild(path);
      }
      if (preview || path._drawingStroke !== stroke || path._drawingBox !== boxKey) {
        if (segmented) applySegments(path, stroke);
        else {
          path.setAttribute('d', pathData(stroke.points));
          if (path.getAttribute('stroke') !== stroke.color) path.setAttribute('stroke', stroke.color);
          var thickness = String(stroke.width * config.box[2]);
          if (path.getAttribute('stroke-width') !== thickness) path.setAttribute('stroke-width', thickness);
        }
        path._drawingBox = boxKey; path._drawingStroke = stroke;
      }
      return path;
    }
    /* ------------------------------------------------------ chunked preview */
    // One extra <path> per CHUNK accepted points. Frozen chunks are never
    // recomputed, so a frame only touches the tail chunk.
    // Live pressure: the tail chunk takes the newest sample's width on every
    // accepted point, so pressing harder thickens the line immediately instead
    // of only after pen-up. Frozen chunks are re-stamped with their average so
    // the seam does not jump when the tail becomes history.
    function previewWidth(stroke, points, from, to) {
      var base = stroke.width * config.box[2], values = stroke.pressures;
      if (!values || !values.length) return base;
      var total = 0, count = 0;
      for (var index = from; index < to; index++) {
        var sample = values[index];
        if (finite(sample)) { total += sample; count++; }
      }
      return base * pressureFactor(count ? total / count : .5);
    }
    function newPreviewChunk(layer, stroke, points, from, to) {
      var node = host.document.createElementNS(SVG, 'path'), pieces = [];
      node.setAttribute('class', 'map-drawing-preview');
      node.setAttribute('fill', 'none'); node.setAttribute('stroke-linecap', 'round'); node.setAttribute('stroke-linejoin', 'round');
      node.setAttribute('stroke', stroke.color); node.setAttribute('stroke-width', String(previewWidth(stroke, points, from, to)));
      for (var index = from; index < to; index++) pieces.push((index === from ? 'M' : 'L') + axisPair(config.box, points[index]));
      node.setAttribute('d', pieces.join(' ') + (to - from === 1 ? ' l0.001,0' : ''));
      layer.appendChild(node);
      return node;
    }
    function clearPreview(layer) {
      var chunks = layer._drawingPreviewChunks || (layer._drawingPreview ? [layer._drawingPreview] : []);
      chunks.forEach(function (node) { if (node && node.parentNode) node.parentNode.removeChild(node); });
      layer._drawingPreview = null; layer._drawingPreviewChunks = []; layer._drawingPreviewState = null;
    }
    function syncPreview(layer, stroke) {
      clearPreview(layer);
      var points = stroke && stroke.points || [], total = points.length, chunks = [], offset = 0, tailFrom = 0, tailTo = 0;
      // Pressure strokes use shorter chunks so the width can react within a
      // few samples; strokes without pressure keep the historical size.
      var size = stroke && stroke.pressures ? Math.min(CHUNK, 12) : CHUNK;
      while (offset < total) {
        var from = offset === 0 ? 0 : offset * size - 1, to = Math.min(total, (offset + 1) * size);
        if (from >= total) break;
        chunks.push(newPreviewChunk(layer, stroke, points, from, to));
        tailFrom = from; tailTo = to; offset++;
      }
      layer._drawingPreviewChunks = chunks;
      layer._drawingPreview = chunks.length ? chunks[0] : null;
      // consumed = points already painted; count = points inside the tail chunk,
      // so the next append either continues it or starts a new frozen chunk.
      layer._drawingPreviewState = { stroke: stroke, points: points, consumed: tailTo, count: tailTo - tailFrom, chunk: size, start: tailFrom };
    }
    function appendPreviewPoint(layer, stroke, index) {
      var state = layer._drawingPreviewState, points = stroke.points;
      if (!state || state.stroke !== stroke || state.consumed !== index || !layer._drawingPreviewChunks.length) { syncPreview(layer, stroke); return; }
      var size = state.chunk || CHUNK;
      if (state.count >= size) {
        // Chunk is full: freeze it with its average width, then continue the
        // line from the previous point so the joint has no visual break.
        var frozen = layer._drawingPreviewChunks[layer._drawingPreviewChunks.length - 1];
        frozen.setAttribute('stroke-width', String(previewWidth(stroke, points, state.start, state.start + state.count)));
        layer._drawingPreviewChunks.push(newPreviewChunk(layer, stroke, points, index - 1, index + 1));
        state.start = index - 1; state.count = 2;
      } else {
        var node = layer._drawingPreviewChunks[layer._drawingPreviewChunks.length - 1];
        node.setAttribute('d', node.getAttribute('d') + ' L' + axisPair(config.box, points[index]));
        if (stroke.pressures) node.setAttribute('stroke-width', String(previewWidth(stroke, points, index, index + 1)));
        state.count = state.count + 1;
      }
      state.consumed = index + 1;
    }
    function renderPreview(layer, draft) {
      if (pending && pending.draft === draft && pending.mode === 'pen') {
        // Reconciliation only: the append fast path runs from move()/moveMany().
        if (!layer._drawingPreviewState || layer._drawingPreviewState.stroke !== pending.stroke || layer._drawingPreviewState.consumed !== pending.stroke.points.length) syncPreview(layer, pending.stroke);
      }
      else if (shapeDraft && shapeDraft.draft === draft && shapeDraft.stroke.points.length) {
        // Shape previews keep the historical single node: only clear a leftover
        // freehand chunk set, then patch the same <path> as before.
        if (layer._drawingPreviewState || (layer._drawingPreviewChunks || []).length > 1) clearPreview(layer);
        pathFor(layer, shapeDraft.stroke, true);
      }
      else if (layer._drawingPreview || layer._drawingPreviewChunks && layer._drawingPreviewChunks.length) clearPreview(layer);
    }
    function renderActivePreview() {
      if (!config || destroyed) return;
      var active = pending && pending.draft || shapeDraft && shapeDraft.draft;
      layers.forEach(function (layer, index) { if (layer && currentDraft(index) === active) renderPreview(layer, active); });
    }
    function render() {
      if (!config || destroyed) return;
      layers.forEach(function (layer, index) {
        if (!layer) return;
        var draft = currentDraft(index); syncDraft(draft); var strokes = draft && draft.loaded ? draft.strokes : [];
        if (pending && pending.draft === draft && pending.mode === 'eraser') strokes = pending.strokes;
        var keep = Object.create(null); strokes.forEach(function (stroke, position) { keep[stroke.id] = true; var path = pathFor(layer, stroke, false); if (layer.children[position] !== path) layer.insertBefore(path, layer.children[position] || null); });
        var cache = layer._drawingPaths || {};
        Object.keys(cache).forEach(function (id) { if (!keep[id]) { var path = cache[id]; if (path.parentNode) path.parentNode.removeChild(path); delete cache[id]; } });
        renderPreview(layer, draft);
      });
    }
    function configure(value) {
      var changed = value.changedPanes;
      if (!changed || changed[pane]) { end(true); cancelShape(); }
      saveVisible();
      var changedMap = config && config.mapId !== value.mapId;
      if (changedMap) { mode = 'off'; pane = 0; drafts.forEach(function (draft) { if (draft) { draft.undo = []; draft.redo = []; } }); }
      config = { mapId: value.mapId, box: value.box.slice(), floors: value.floors.slice(), split: !!value.split, panes: value.panes };
      if (!config.split) pane = 0;
      drafts = config.panes.map(function (canvas, index) {
        if (index && !config.split) return null;
        var old = drafts[index];
        return !changedMap && old && old.mapId === config.mapId && old.floor === config.floors[index] ? old : makeDraft(index);
      });
      layers.forEach(function (layer, index) {
        if (!changed || changed[index]) {
          if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
          layers[index] = null;
        }
      });
      if (!changed) layers = [];
      else if (!config.split) layers.length = Math.min(layers.length, 1);
      config.panes.forEach(function (canvas, index) {
        if (index && !config.split || changed && !changed[index]) return;
        var svg = host.document.createElementNS(SVG, 'svg');
        svg.setAttribute('class', 'map-drawing-layer'); svg.setAttribute('viewBox', config.box.join(' ')); svg.setAttribute('width', config.box[2]); svg.setAttribute('height', config.box[3]); svg.setAttribute('aria-hidden', 'true');
        svg.style.cssText = 'position:absolute;left:50%;top:50%;width:' + config.box[2] + 'px;height:' + config.box[3] + 'px;max-width:none;max-height:none;transform-origin:50% 50%;pointer-events:none;overflow:visible;z-index:5;';
        svg.style.transform = index && rightTransform || transform; canvas.appendChild(svg); layers[index] = svg;
      });
      render(); emit(); trimRecords();
    }
    function world(point) { return [point.x * config.box[2], point.y * config.box[3]]; }
    function shapePoints(kind, keys, scale) {
      if (keys.length < 2) return keys.slice();
      var a = keys[0], b = keys[1], x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]), result;
      if (kind === 'line') return [a, b];
      if (kind === 'rectangle') return [a, [b[0], a[1]], b, [a[0], b[1]], a];
      if (kind === 'trapezoid') return [[x0 + (x1 - x0) / 4, y0], [x1 - (x1 - x0) / 4, y0], [x1, y1], [x0, y1], [x0 + (x1 - x0) / 4, y0]];
      if (kind === 'triangle') return keys.length < 3 ? keys.slice() : [a, b, keys[2], a];
      if (kind === 'sector' && keys.length < 3) return keys.slice();
      var box = config.box, dx = (b[0] - a[0]) * box[2], dy = (b[1] - a[1]) * box[3], radius = Math.hypot(dx, dy), startAngle = kind === 'circle' ? 0 : Math.atan2(dy, dx), sweep = Math.PI * 2;
      if (kind === 'arrow') {
        // Build the head in map units so rectangular maps do not skew its angle.
        // It stays within 18 screen pixels at placement and scales with the ink afterwards.
        var head = radius ? Math.min(.32, 18 / (scale * radius)) : 0;
        function wing(side) {
          var x = b[0] - (dx + side * dy * .5) * head / box[2];
          var y = b[1] - (dy - side * dx * .5) * head / box[3];
          return [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))];
        }
        return [a, b, wing(1), b, wing(-1)];
      }
      if (kind === 'sector') {
        var c = keys[2], endAngle = Math.atan2((c[1] - a[1]) * box[3], (c[0] - a[0]) * box[2]);
        sweep = ((endAngle - startAngle + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        // Opposite rays choose a stable clockwise semicircle in screen axes.
        if (Math.abs(sweep + Math.PI) < 1e-9) sweep = Math.PI;
      }
      var segments = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI * 2) * 256));
      result = kind === 'sector' ? [a] : [];
      for (var i = 0; i <= segments; i++) { var angle = startAngle + sweep * i / segments; result.push([a[0] + Math.cos(angle) * radius / box[2], a[1] + Math.sin(angle) * radius / box[3]]); }
      // A complete circle/sector stays inside the same normalized coordinate
      // space as freehand ink. Reduce its radius as a whole, never flatten an
      // arc against a map edge or write coordinates the legacy loader rejects.
      var factor = 1;
      result.forEach(function (point) { [0, 1].forEach(function (axis) { var offset = point[axis] - a[axis]; if (offset > 0) factor = Math.min(factor, (1 - a[axis]) / offset); else if (offset < 0) factor = Math.min(factor, -a[axis] / offset); }); });
      result = result.map(function (point) { return [Math.max(0, Math.min(1, a[0] + (point[0] - a[0]) * factor)), Math.max(0, Math.min(1, a[1] + (point[1] - a[1]) * factor))]; });
      result.push(result[0].slice()); return result;
    }
    function updateShapePreview(cursor) {
      if (!shapeDraft) return;
      var keys = shapeDraft.keys.slice(); if (cursor) keys.push([cursor.x, cursor.y]);
      shapeDraft.stroke.points = shapePoints(shapeDraft.kind, keys, shapeDraft.scale); renderActivePreview();
    }
    function cancelShape() {
      if (!shapeDraft && (!pending || pending.mode !== 'shape')) return false;
      if (pending && pending.mode === 'shape') pending = null;
      if (shapeDraft && shapeDraft.invalid) shapeDraft.draft.error = '';
      shapeDraft = null; render(); emit(); return true;
    }
    function validShape(operation, point) {
      var keys = operation.keys.concat([[point.x, point.y]]), a = keys[0], b = keys[1], box = config.box, minimum = 2 / operation.scale;
      if (!b) return true;
      var dx = (b[0] - a[0]) * box[2], dy = (b[1] - a[1]) * box[3];
      if (Math.hypot(dx, dy) < minimum) return false;
      if (operation.kind === 'rectangle' || operation.kind === 'trapezoid') return Math.abs(dx) >= minimum && Math.abs(dy) >= minimum;
      if (operation.kind === 'circle') return shapePoints('circle', keys).some(function (p) { return Math.hypot((p[0] - a[0]) * box[2], (p[1] - a[1]) * box[3]) >= minimum; });
      if (keys.length < 3) return true;
      var c = keys[2];
      if (operation.kind === 'triangle') return Math.abs(cross([a[0] * box[2], a[1] * box[3]], [b[0] * box[2], b[1] * box[3]], [c[0] * box[2], c[1] * box[3]])) >= minimum * minimum;
      if (Math.hypot((c[0] - a[0]) * box[2], (c[1] - a[1]) * box[3]) < minimum) return false;
      var points = shapePoints('sector', keys), area = 0;
      for (var i = 1; i < points.length; i++) area += cross(a, points[i - 1], points[i]);
      return Math.abs(area) * box[2] * box[3] >= minimum * minimum;
    }
    function erase(point) {
      var previous = pending.last || point, a = world(previous), b = world(point), box = config.box;
      var count = pending.strokes.length;
      pending.strokes = pending.strokes.filter(function (stroke) {
        var radius = pending.radius + stroke.width * box[2] / 2, square = radius * radius, points = stroke.points;
        for (var index = 0; index < points.length; index++) {
          var c = [points[index][0] * box[2], points[index][1] * box[3]], d = index ? [points[index - 1][0] * box[2], points[index - 1][1] * box[3]] : c;
          if (segmentSeparation(a, b, c, d) <= square) return false;
        }
        return true;
      });
      pending.last = point; if (pending.strokes.length !== count) render();
    }
    // Normalise a raw vendor sample against the reference captured when the
    // stroke started. Values are quantised exactly like the historical path,
    // so a device that never exceeds 1 produces identical numbers.
    function normalizedPressure(raw, reference) {
      var divisor = reference > 0 ? reference : 1;
      return quantize(Math.min(1, Math.max(0, raw) / divisor));
    }
    // At commit the stroke's own peak may teach us a larger reference. It is
    // applied to the next stroke only: re-scaling an in-flight stroke would
    // visibly shrink line width mid-draw.
    function learnPressure(operation) {
      var stroke = operation && operation.stroke;
      if (!stroke || !Array.isArray(stroke.rawPressures)) return;
      for (var index = 0; index < stroke.rawPressures.length; index++) {
        var sample = stroke.rawPressures[index];
        if (finite(sample) && sample > pressureRef) pressureRef = sample;
      }
      delete stroke.rawPressures; delete stroke.pressureRef;
    }
    function start(index, point, scale, pressure) {
      if (mode === 'off' || !config || destroyed) return false;
      end(true); pane = config.split && index === 1 ? 1 : 0; var draft = currentDraft(); syncDraft(draft);
      if (shapeDraft && (shapeDraft.draft !== draft || shapeDraft.pane !== pane)) cancelShape();
      emit();
      if (!draft || !draft.ready || !point || !(scale > 0)) return true;
      pending = { pane: pane, draft: draft, mode: mode, strokes: draft.strokes.slice(), radius: 14 / scale, sample: 2 / scale, last: null, scale: scale };
      if (mode === 'pen') {
        var total = draft.strokes.reduce(function (sum, stroke) { return sum + stroke.points.length; }, 0);
        if (draft.strokes.length >= MAX_STROKES || total + MAX_POINTS > MAX_TOTAL) { pending = null; draft.error = '当前楼层笔迹较多，请先撤销或清除部分笔迹'; emit(); return true; }
        if (shape !== 'freehand') {
          if (!shapeDraft) shapeDraft = { pane: pane, draft: draft, kind: shape, scale: scale, keys: [], stroke: { id: 's' + Date.now().toString(36) + '-' + (++sequence), color: selectedColor, width: width / scale / config.box[2], points: [] } };
          pending.mode = 'shape'; pending.cursor = point; updateShapePreview(point); emit();
        } else {
          pending.stroke = { id: 's' + Date.now().toString(36) + '-' + (++sequence), color: selectedColor, width: width / scale / config.box[2], points: [[point.x, point.y]] };
          // Only hardware pens contribute pressure; finger ink keeps the exact
          // historical {id,color,width,points} record. The reference is captured
          // per stroke so every point of one stroke uses the same divisor.
          if (finite(pressure)) {
            pending.stroke.pressureRef = pressureRef;
            pending.stroke.rawPressures = [Math.max(0, pressure)];
            pending.stroke.pressures = [normalizedPressure(pressure, pressureRef)];
          }
          render();
        }
      } else erase(point);
      return true;
    }
    // Accept one sampled point. Rendering is a separate step so a merged pointer
    // event can queue many points and still paint exactly once.
    function acceptPoint(point, pressure) {
      if (!pending || !point) return false;
      var points = pending.stroke.points, last = points[points.length - 1], dx = (point.x - last[0]) * config.box[2], dy = (point.y - last[1]) * config.box[3];
      if (dx * dx + dy * dy < pending.sample * pending.sample) return false;
      points.push([point.x, point.y]);
      if (pending.stroke.pressures) {
        if (finite(pressure)) {
          var raw = Math.max(0, pressure);
          pending.stroke.rawPressures.push(raw);
          pending.stroke.pressures.push(normalizedPressure(raw, pending.stroke.pressureRef));
        } else pending.stroke.pressures.push(pending.stroke.pressures.length ? pending.stroke.pressures[pending.stroke.pressures.length - 1] : .5);
      }
      if (points.length >= MAX_POINTS) {
        var total = points.length, keep = function (item, index) { return index % 2 === 0 || index === total - 1; };
        pending.stroke.points = points.filter(keep);
        if (pending.stroke.pressures) pending.stroke.pressures = pending.stroke.pressures.filter(keep);
        if (pending.stroke.rawPressures) pending.stroke.rawPressures = pending.stroke.rawPressures.filter(keep);
        pending.sample *= 1.5;
      }
      return true;
    }
    // Append-only preview refresh: only the tail chunk is touched.
    function advancePreview() {
      if (!config || destroyed) return;
      if (!pending) return;
      if (pending.mode !== 'pen' || !pending.stroke) { renderActivePreview(); return; }
      var stroke = pending.stroke;
      layers.forEach(function (layer, index) {
        if (!layer || currentDraft(index) !== pending.draft) return;
        var preview = layer._drawingPreviewState;
        // A coalesced event may append several accepted samples. Append each
        // unpainted sample to the existing tail; only sampling compaction (a new
        // points array), a new stroke or missing preview needs a full rebuild.
        if (!preview || preview.stroke !== stroke || preview.points !== stroke.points || preview.consumed > stroke.points.length) { syncPreview(layer, stroke); return; }
        for (var sample = preview.consumed; sample < stroke.points.length; sample++) appendPreviewPoint(layer, stroke, sample);
      });
    }
    function move(point, pressure) {
      if (!pending || !point) return;
      if (pending.mode === 'eraser') { erase(point); return; }
      if (pending.mode === 'shape') { pending.cursor = point; updateShapePreview(point); return; }
      if (!acceptPoint(point, pressure)) return;
      advancePreview();
    }
    function moveMany(points, pressures) {
      if (!pending || !Array.isArray(points) || !points.length) return;
      if (pending.mode !== 'pen' || !pending.stroke) { for (var each = 0; each < points.length; each++) move(points[each], pressures && pressures[each]); return; }
      var accepted = 0;
      for (var index = 0; index < points.length; index++) if (acceptPoint(points[index], pressures && pressures[index])) accepted++;
      if (accepted) advancePreview();
    }
    function end(cancelled, point) {
      if (!pending) return;
      if (pending.mode === 'shape') {
        pending = null;
        if (cancelled) { cancelShape(); return; }
        if (!shapeDraft) return;
        if (!point) { if (!shapeDraft.keys.length) cancelShape(); else updateShapePreview(); return; }
        if (!validShape(shapeDraft, point)) { shapeDraft.invalid = true; shapeDraft.draft.error = '关键点过近或重合，请换一个位置'; updateShapePreview(); emit(); return; }
        shapeDraft.keys.push([point.x, point.y]); shapeDraft.invalid = false; shapeDraft.draft.error = '';
        if (shapeDraft.keys.length >= shapeSteps[shapeDraft.kind].length) {
          var completed = shapeDraft; completed.stroke.points = shapePoints(completed.kind, completed.keys, completed.scale); shapeDraft = null; commit(completed.draft, completed.draft.strokes.concat([completed.stroke]));
        } else { updateShapePreview(); emit(); }
        return;
      }
      if (!cancelled && point) move(point);
      var operation = pending; pending = null;
      if (!cancelled) learnPressure(operation);
      if (!cancelled) commit(operation.draft, operation.mode === 'pen' ? operation.draft.strokes.concat([operation.stroke]) : operation.strokes);
      else render();
    }
    function history(direction) {
      end(true); cancelShape(); var draft = currentDraft(); if (!draft || !draft.ready) return;
      var from = direction === 'undo' ? draft.undo : draft.redo, to = direction === 'undo' ? draft.redo : draft.undo, operation = from.pop(); if (!operation) return;
      to.push(operation); draft.strokes = (direction === 'undo' ? operation.before : operation.after).slice(); draft.error = ''; saveVisible(); render(); emit();
    }
    async function flush() {
      saveVisible(); await Promise.all(Object.keys(records).map(function (key) { return records[key].loadingPromise; })); saveVisible(); await writeChain;
      Object.keys(records).forEach(function (key) { var record = records[key]; if (record.dirty && !record.saving && record.loaded) persist(record, key, record.migrating); }); await writeChain;
    }
    function pendingSaves() {
      return Object.keys(records).filter(function (key) { var record = records[key]; return record.loaded && record.dirty && record.error; }).map(function (key) {
        var split = key.lastIndexOf('|floor|');
        return { mapId: key.slice(0, split), floor: Number(key.slice(split + 7)), kind: 'drawings', error: records[key].error };
      });
    }
    function endSession() {
      end(true); cancelShape(); mode = 'off'; saveVisible();
      // Non-authoritative same-floor right drafts are session-only. Both panes
      // resume from the saved left-priority document after leaving the app.
      drafts = drafts.map(function (draft, index) { return draft ? makeDraft(index) : null; }); render(); emit(); return flush();
    }
    function swap() {
      if (!config || !config.split) return;
      end(true); cancelShape(); saveVisible(); var first = drafts[0]; drafts[0] = drafts[1]; drafts[1] = first;
      var floor = config.floors[0]; config.floors[0] = config.floors[1]; config.floors[1] = floor;
      saveVisible(); render(); emit();
    }
    async function snapshot(floor) {
      if (!config || !Number.isFinite(Number(floor))) throw new Error('笔迹楼层无效');
      var mapId = config.mapId, box = config.box.slice(), key = contextKey(mapId, Number(floor)), record = ensure(key);
      await record.loadingPromise; await flush();
      if (!record.ready || record.dirty || record.error) throw new Error(record.error || '笔迹尚未成功保存，请稍后重试');
      if (!config || config.mapId !== mapId) throw new Error('地图已切换，请重新导出');
      return { version: 2, mapId: mapId, floor: Number(floor), coordinateSpace: box, strokes: copy(record.strokes) };
    }
    function backupFloors(mapId, floors) {
      if (typeof mapId !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,99}(?:~[a-f0-9]{32})?$/i.test(mapId) || !Array.isArray(floors) || floors.length > 64) throw new Error('备份地图或楼层无效');
      var seen = Object.create(null);
      return floors.map(function (floor) {
        if (!finite(floor) || Math.floor(floor) !== floor || floor < -10 || floor > 30 || seen[floor]) throw new Error('备份楼层无效或重复');
        seen[floor] = true; return floor;
      });
    }
    async function exportBackup(mapId, floors, checkExport) {
      floors = backupFloors(mapId, floors); saveVisible();
      var targets = floors.map(function (floor) { return ensure(contextKey(mapId, floor)); });
      await Promise.all(targets.map(function (record) { return record.loadingPromise; }));
      if (checkExport) checkExport();
      await flush();
      if (checkExport) checkExport();
      if (targets.some(function (record) { return !record.ready || record.dirty || record.error; })) throw new Error('笔迹未成功保存，无法备份，请重试');
      return { floors: floors.map(function (floor, index) { return { floor: floor, document: { version: 2, strokes: copy(targets[index].strokes) } }; }) };
    }
    async function importBackup(mapId, value, erase) {
      if (!value || !Array.isArray(value.floors)) throw new Error('笔迹备份无效');
      var floors = backupFloors(mapId, value.floors.map(function (entry) { return entry && entry.floor; }));
      var entries = value.floors.map(function (entry, index) { return { key: contextKey(mapId, floors[index]), value: erase ? null : { version: 2, strokes: checkedStrokes(entry.document, false) } }; });
      await flush();
      if (Object.keys(records).some(function (key) { return key.indexOf(mapId + '|floor|') === 0 && records[key].dirty; })) throw new Error('当前笔迹未成功保存，请先重试保存');
      var importing = writeChain.catch(function () {}).then(async function () {
        for (var entry of entries) {
          if (erase && store.remove) await store.remove(entry.key);
          else await store.put(entry.key, entry.value);
        }
      });
      writeChain = importing.catch(function () {});
      await importing;
      entries.forEach(function (entry) { delete records[entry.key]; });
      if (config && config.mapId === mapId) {
        end(true); cancelShape(); mode = 'off';
        drafts = drafts.map(function (draft, index) { return draft && floors.indexOf(draft.floor) >= 0 ? makeDraft(index) : draft; });
        await Promise.all(drafts.map(function (draft) { return draft && draft.record.loadingPromise; }));
        render(); emit();
      }
    }
    return {
      configure: configure, summary: summary, start: start, move: move, moveMany: moveMany, hasPressure: hasPressure, inkSegments: inkSegments, end: end, swap: swap,
      apply: function (value, rightValue) {
        transform = value; rightTransform = rightValue;
        layers.forEach(function (layer, index) { if (layer) layer.style.transform = index && rightValue || value; });
      },
      setMode: function (value) { end(true); cancelShape(); mode = value === 'pen' || value === 'eraser' ? value : 'off'; if (mode !== 'off' && config) { var draft = currentDraft(); if (draft && !draft.record.ready && !draft.record.loading) { draft.record = ensure(draft.key); draft.awaiting = true; draft.ready = false; } } emit(); },
      setShape: function (value) { end(true); cancelShape(); shape = shapeSteps[value] ? value : 'freehand'; emit(); }, cancelShape: cancelShape,
      setColor: function (value) { var next = color(value); if (next) selectedColor = next; emit(); },
      setWidth: function (value) { if (finite(value) && value >= 1 && value <= 16) width = value; emit(); },
      setPane: function (value) { end(true); cancelShape(); pane = config && config.split && Number(value) === 1 ? 1 : 0; emit(); },
      undo: function () { history('undo'); }, redo: function () { history('redo'); },
      clear: function () { end(true); cancelShape(); var draft = currentDraft(); if (draft && draft.ready && draft.strokes.length) commit(draft, []); },
      hasFloorContent: async function (mapId, floor) {
        var key = contextKey(mapId, floor), cached = records[key];
        if (cached && cached.loaded) return cached.strokes.length > 0;
        var value = await store.get(key);
        if (value != null) return checkedStrokes(value, false).length > 0;
        value = await store.get(mapId + '|0|' + floor);
        if (value == null) value = await store.get(mapId + '|1|' + floor);
        return value != null && checkedStrokes(value, true).length > 0;
      },
      recordedFloorKeys: async function (mapId, probe) {
        var keys = store.keys ? await store.keys(mapId + '|') : await probe(store, ['floor', '0', '1']);
        return keys.concat(Object.keys(records).filter(function (key) { return key.startsWith(mapId + '|') && records[key].dirty; }));
      },
      flush: flush, pendingSaves: pendingSaves, endSession: endSession, snapshot: snapshot, exportBackup: exportBackup, importBackup: importBackup,
      destroy: function () { end(true); cancelShape(); mode = 'off'; saveVisible(); var saving = flush(); destroyed = true; layers = []; saving.then(function () { if (!options.store && store.close) store.close(); }); }
    };
  }
  var api = { create: create, createMemoryStore: createMemoryStore, checkedStrokes: checkedStrokes, hasPressure: hasPressure, inkSegments: inkSegments, CHUNK: CHUNK };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MobileMapDrawings = api;
})(typeof window !== 'undefined' ? window : globalThis);
