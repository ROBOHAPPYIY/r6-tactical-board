/* Shared indoor focus for every floor of a map. No SVG or annotation coordinates are rewritten. */
(function (global) {
  'use strict';
  var IDENTITY = [1, 0, 0, 1, 0, 0];
  function finite(value) { return typeof value === 'number' && isFinite(value); }
  function clamp(value) { return Math.max(0, Math.min(1, value)); }
  function center(value) { return Array.isArray(value) && value.length === 2 && value.every(finite) && value.every(function (n) { return n >= 0 && n <= 1; }) ? value : null; }
  function fallback(meta) { var value = center(meta && meta.indoorFocus && meta.indoorFocus.center); return { x: value ? value[0] : .5, y: value ? value[1] : .5, source: value ? 'metadata-fallback' : 'canvas' }; }
  function multiply(a, b) { return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]; }
  function transform(text) {
    var expression = /([A-Za-z]+)\s*\(([^)]*)\)/g, match, result = IDENTITY.slice(), consumed = '';
    while ((match = expression.exec(text || ''))) {
      var values = match[2].trim().split(/[\s,]+/).map(Number), next = null;
      if (!values.every(finite)) return null;
      if (match[1] === 'matrix' && values.length === 6) next = values;
      else if (match[1] === 'translate' && (values.length === 1 || values.length === 2)) next = [1, 0, 0, 1, values[0], values[1] || 0];
      else if (match[1] === 'scale' && (values.length === 1 || values.length === 2)) next = [values[0], 0, 0, values.length === 1 ? values[0] : values[1], 0, 0];
      else if (match[1] === 'rotate' && (values.length === 1 || values.length === 3)) { var angle = values[0] * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle); next = [cos, sin, -sin, cos, 0, 0]; if (values.length === 3) next = multiply(multiply([1, 0, 0, 1, values[1], values[2]], next), [1, 0, 0, 1, -values[1], -values[2]]); }
      else if (match[1] === 'skewX' && values.length === 1) next = [1, 0, Math.tan(values[0] * Math.PI / 180), 1, 0, 0];
      else if (match[1] === 'skewY' && values.length === 1) next = [1, Math.tan(values[0] * Math.PI / 180), 0, 1, 0, 0];
      if (!next || !next.every(finite)) return null;
      result = multiply(result, next); consumed += match[0];
    }
    if (String(text || '').replace(expression, '').replace(/[\s,]/g, '')) return null;
    return result.every(finite) ? result : null;
  }
  function cumulative(node, root) { var chain = [], current = node, result = IDENTITY.slice(); while (current && current !== root) { chain.unshift(current); current = current.parentNode; } for (var i = 0; i < chain.length; i++) { var next = transform(chain[i].getAttribute ? chain[i].getAttribute('transform') : ''); if (!next) return null; result = multiply(result, next); } return result; }
  function imageBounds(node, root, alpha, raster) {
    var x = Number(node.getAttribute('x') || 0), y = Number(node.getAttribute('y') || 0), width = Number(node.getAttribute('width')), height = Number(node.getAttribute('height')), m = cumulative(node, root);
    if (!m || ![x, y, width, height].every(finite) || width <= 0 || height <= 0) return null;
    var frame = [x, y, x + width, y + height];
    if (alpha && raster) {
      var aspect = node.getAttribute('preserveAspectRatio') || 'xMidYMid meet';
      if (!/\bnone\b/.test(aspect)) { var ratio = /\bslice\b/.test(aspect) ? Math.max(width / raster[0], height / raster[1]) : Math.min(width / raster[0], height / raster[1]), paintedWidth = raster[0] * ratio, paintedHeight = raster[1] * ratio; x += /xMin/.test(aspect) ? 0 : /xMax/.test(aspect) ? width - paintedWidth : (width - paintedWidth) / 2; y += /YMin/.test(aspect) ? 0 : /YMax/.test(aspect) ? height - paintedHeight : (height - paintedHeight) / 2; width = paintedWidth; height = paintedHeight; }
      var left = Math.max(frame[0], x + width * alpha[0]), top = Math.max(frame[1], y + height * alpha[1]), right = Math.min(frame[2], x + width * (alpha[0] + alpha[2])), bottom = Math.min(frame[3], y + height * (alpha[1] + alpha[3]));
      if (right <= left || bottom <= top) return null; x = left; y = top; width = right - left; height = bottom - top;
    }
    var points = [[x, y], [x + width, y], [x, y + height], [x + width, y + height]].map(function (p) { return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]; });
    return [Math.min.apply(null, points.map(function (p) { return p[0]; })), Math.min.apply(null, points.map(function (p) { return p[1]; })), Math.max.apply(null, points.map(function (p) { return p[0]; })), Math.max.apply(null, points.map(function (p) { return p[1]; }))];
  }
  function sampleAlpha(node, options) {
    // Checking the constructor first also avoids JSDOM's intentionally unimplemented getContext.
    if (!global.document || typeof global.CanvasRenderingContext2D !== 'function' || typeof global.Image !== 'function') return Promise.resolve(null);
    var href = node.getAttribute('href') || node.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || node.getAttribute('xlink:href') || '';
    if (!/^data:image\//i.test(href)) return Promise.resolve(null);
    return new Promise(function (resolve) {
      var image = new global.Image(), done = false, timeout = global.setTimeout(function () { finish(null); }, Math.max(250, Math.min(5000, Number(options.imageTimeoutMs) || 1500)));
      function finish(value) { if (done) return; done = true; global.clearTimeout(timeout); image.onload = image.onerror = null; resolve(value); }
      image.onerror = function () { finish(null); };
      image.onload = function () { try {
        var width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
        if (!width || !height) return finish(null);
        var canvas = global.document.createElement('canvas'), ratio = Math.min(1, 256 / width, 256 / height); canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio));
        var context = canvas.getContext('2d'); if (!context) return finish(null);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        var pixels = context.getImageData(0, 0, canvas.width, canvas.height).data, rows = new Uint32Array(canvas.height), columns = new Uint32Array(canvas.width), peakRow = 0, peakColumn = 0;
        for (var y = 0; y < canvas.height; y++) for (var x = 0; x < canvas.width; x++) if (pixels[(y * canvas.width + x) * 4 + 3] >= 64) { rows[y]++; columns[x]++; peakRow = Math.max(peakRow, rows[y]); peakColumn = Math.max(peakColumn, columns[x]); }
        if (!peakRow || !peakColumn) return finish({ empty: true });
        // Tiny detached alpha flecks must not pull the focus away from actual rooms.
        // Project every component on both axes, retaining all substantial disconnected sections.
        var rowMinimum = Math.min(peakRow, Math.max(2, Math.ceil(peakRow * .005))), columnMinimum = Math.min(peakColumn, Math.max(2, Math.ceil(peakColumn * .005))), x0 = 0, y0 = 0, x1 = canvas.width - 1, y1 = canvas.height - 1;
        while (columns[x0] < columnMinimum) x0++; while (columns[x1] < columnMinimum) x1--;
        while (rows[y0] < rowMinimum) y0++; while (rows[y1] < rowMinimum) y1--;
        finish({ alpha: [x0 / canvas.width, y0 / canvas.height, (x1 - x0 + 1) / canvas.width, (y1 - y0 + 1) / canvas.height], raster: [width, height] });
      } catch (error) { finish(null); } };
      image.src = href;
    });
  }
  function floorOf(node, root) { var current = node.parentNode; while (current && current !== root) { var match = /^Floor (-?\d+)$/.exec(current.getAttribute && current.getAttribute('id') || ''); if (match) return Number(match[1]); current = current.parentNode; } return null; }
  function resolve(root, box, meta, options) {
    options = options || {}; meta = meta || {};
    var preset = center(meta.indoorFocus && meta.indoorFocus.center);
    if (!options.updated && preset) return Promise.resolve({ x: preset[0], y: preset[1], source: 'metadata' });
    if (!root || !root.querySelectorAll || !Array.isArray(box) || box.length !== 4 || !box.every(finite) || box[2] <= 0 || box[3] <= 0) return Promise.resolve(fallback(meta));
    var nodes = Array.prototype.slice.call(root.querySelectorAll('image')).filter(function (node) { var match = /^(-?\d+)-pic$/.exec(node.getAttribute('id') || ''); return match && floorOf(node, root) === Number(match[1]); });
    var roofFloors = (meta.floors || []).filter(function (floor) { return /屋顶|\broof\b/i.test(String(floor.label || '')); }).map(function (floor) { return Number(floor.id); });
    // An unlabeled highest floor may still be playable. Exclude only explicit roofs.
    nodes = nodes.filter(function (node) { return roofFloors.indexOf(Number(node.getAttribute('id').replace('-pic', ''))) < 0; });
    if (!nodes.length) return Promise.resolve(fallback(meta));
    return Promise.all(nodes.map(function (node) { return sampleAlpha(node, options).then(function (sample) { return { bounds: sample && sample.empty ? null : imageBounds(node, root, sample && sample.alpha, sample && sample.raster), alpha: !!sample }; }); })).then(function (records) {
      records = records.filter(function (record) { return record.bounds && record.bounds.every(finite); });
      if (!records.length) return fallback(meta);
      var left = Math.max(box[0], Math.min.apply(null, records.map(function (r) { return r.bounds[0]; }))), top = Math.max(box[1], Math.min.apply(null, records.map(function (r) { return r.bounds[1]; }))), right = Math.min(box[0] + box[2], Math.max.apply(null, records.map(function (r) { return r.bounds[2]; }))), bottom = Math.min(box[1] + box[3], Math.max.apply(null, records.map(function (r) { return r.bounds[3]; })));
      if (right <= left || bottom <= top) return fallback(meta);
      return { x: clamp(((left + right) / 2 - box[0]) / box[2]), y: clamp(((top + bottom) / 2 - box[1]) / box[3]), bounds: [(left - box[0]) / box[2], (top - box[1]) / box[3], (right - left) / box[2], (bottom - top) / box[3]], source: records.every(function (r) { return r.alpha; }) ? 'floor-alpha' : records.some(function (r) { return r.alpha; }) ? 'floor-alpha-and-geometry' : 'floor-geometry' };
    });
  }
  global.MobileMapFocus = { resolve: resolve };
  if (typeof module === 'object' && module.exports) module.exports = global.MobileMapFocus;
})(typeof window !== 'undefined' ? window : globalThis);
