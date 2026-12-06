/* Map-only SVG renderer. Every pane uses the source map's shared viewBox. */
(function (root) {
  'use strict';
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var MARKER_LIMIT = 200;
  var ZOOM_BURST_MS = 160;
  function number(value, fallback) { value = Number(value); return Number.isFinite(value) ? value : fallback; }
  function angle(value) { return ((number(value, 0) % 360) + 360) % 360; }
  function transform(value) {
    value = value || {};
    return { x: number(value.x, 0), y: number(value.y, 0), scale: Math.min(20, Math.max(.4, number(value.scale, 1))), angle: angle(value.angle) };
  }
  function cameraAnchor(camera, fit) {
    var scale = fit * camera.scale, radians = camera.angle * Math.PI / 180;
    return {
      effectiveScale: scale,
      x: scale > 0 ? (-camera.x * Math.cos(radians) - camera.y * Math.sin(radians)) / scale : 0,
      y: scale > 0 ? (camera.x * Math.sin(radians) - camera.y * Math.cos(radians)) / scale : 0
    };
  }
  function restoreCameraAnchor(camera, anchor, fit) {
    if (!anchor || !(anchor.effectiveScale > 0 && fit > 0)) return;
    camera.scale = transform({ scale: anchor.effectiveScale / fit }).scale;
    var scale = fit * camera.scale, radians = camera.angle * Math.PI / 180;
    camera.x = -(anchor.x * Math.cos(radians) - anchor.y * Math.sin(radians)) * scale || 0;
    camera.y = -(anchor.x * Math.sin(radians) + anchor.y * Math.cos(radians)) * scale || 0;
  }
  function cssCamera(camera, fit) {
    return 'translate(-50%, -50%) translate(' + camera.x + 'px,' + camera.y + 'px) rotate(' + camera.angle + 'deg) scale(' + (fit * camera.scale) + ')';
  }
  function tacticalKey(mapId, planId) {
    if (!planId) return mapId;
    if (typeof planId !== 'string' || !/^[a-f0-9]{32}$/.test(planId)) throw new Error('战术方案编号无效');
    return mapId + '~' + planId;
  }
  function viewBox(svg) {
    var match = String(svg).match(/<svg\b[^>]*\bviewBox\s*=\s*["']([^"']+)["']/i);
    if (!match) throw new Error('地图缺少画布坐标');
    var values = match[1].trim().split(/[\s,]+/).map(Number);
    if (values.length !== 4 || values.some(function (value) { return !Number.isFinite(value); }) || values[2] <= 0 || values[3] <= 0) throw new Error('地图画布坐标无效');
    return values;
  }
  function inspect(svg) {
    if (typeof svg !== 'string' || svg.length < 100 || !/^\s*<svg[\s>]/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) throw new Error('地图文件不完整');
    var values = viewBox(svg), found = [], pattern = /<g\b[^>]*\bid\s*=\s*["']Floor (-?\d+)["'][^>]*>/g, match;
    while ((match = pattern.exec(svg))) if (found.indexOf(Number(match[1])) < 0) found.push(Number(match[1]));
    found.sort(function (a, b) { return a - b; });
    return { viewBox: values, floors: found, flat: !found.length };
  }
  function fitScale(box, panes) {
    var scales = panes.filter(function (rect) { return rect && rect.width > 0 && rect.height > 0; }).map(function (rect) { return Math.min(rect.width / box[2], rect.height / box[3]); });
    return scales.length ? Math.min.apply(null, scales) : 1;
  }
  function focusPoint(meta) {
    var value = meta && meta.indoorFocus, center = value && value.center;
    if (Array.isArray(center) && center.length === 2 && center.every(function (v) { return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1; })) return { x: center[0], y: center[1], source: value.method || 'indoor' };
    return { x: .5, y: .5, source: 'canvas' };
  }
  function normalizedPoint(value) { return value && typeof value === 'object' && !Array.isArray(value) && typeof value.x === 'number' && typeof value.y === 'number' && Number.isFinite(value.x) && Number.isFinite(value.y) && value.x >= 0 && value.x <= 1 && value.y >= 0 && value.y <= 1; }
  function markerList(value, box) {
    var found = Object.create(null), result = [];
    if (!Array.isArray(value) || !box) return result;
    value.slice(0, MARKER_LIMIT).forEach(function (item) {
      if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(item.id) || found[item.id]) return;
      if (typeof item.x !== 'number' || typeof item.y !== 'number' || !Number.isFinite(item.x) || !Number.isFinite(item.y)) return;
      if (item.x < box[0] || item.x > box[0] + box[2] || item.y < box[1] || item.y > box[1] + box[3]) return;
      found[item.id] = true; result.push({ id: item.id, x: item.x, y: item.y });
    });
    return result;
  }
  function coordinateBox(value) { return Array.isArray(value) && value.length === 4 && value.every(function (item) { return typeof item === 'number' && Number.isFinite(item); }) && value[2] > 0 && value[3] > 0 ? value : null; }
  function restoreMarkers(saved, oldBox, nextBox) {
    if (oldBox.every(function (value, index) { return value === nextBox[index]; })) return markerList(saved, oldBox);
    return markerList(saved, oldBox).map(function (marker) {
      return { id: marker.id, x: nextBox[0] + (marker.x - oldBox[0]) / oldBox[2] * nextBox[2], y: nextBox[1] + (marker.y - oldBox[1]) / oldBox[3] * nextBox[3] };
    });
  }
  function sameMarkers(a, b) {
    return a.length === b.length && a.every(function (p, i) {
      return p.id === b[i].id && p.x === b[i].x && p.y === b[i].y;
    });
  }
  function savedMarkerSource(view, fallbackBox) {
    var space = coordinateBox(view.coordinateSpace) || fallbackBox;
    var points = markerList(view.markers, space), ref = view.markerReference;
    if (ref && coordinateBox(ref.coordinateSpace) && sameMarkers(restoreMarkers(ref.markers, ref.coordinateSpace, space), points)) {
      return { coordinateSpace: ref.coordinateSpace, markers: markerList(ref.markers, ref.coordinateSpace) };
    }
    return { coordinateSpace: space, markers: points };
  }
  function projectMarker(marker, box, rect, state, fit) {
    var radians = state.angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians), scale = fit * state.scale;
    var x = marker.x - box[0] - box[2] / 2, y = marker.y - box[1] - box[3] / 2;
    return { x: rect.width / 2 + state.x + (x * c - y * s) * scale, y: rect.height / 2 + state.y + (x * s + y * c) * scale };
  }
  // Rectangles are copied once so the cached geometry cannot be mutated by a
  // consumer and silently drift away from the real layout.
  function rectOf(rect) { return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, right: rect.left + rect.width, bottom: rect.top + rect.height }; }
  // referenceFit keeps the historical definition (surface box, or the bounding
  // box of the visible panes) so annotation scaling is bit-for-bit unchanged.
  function metricsFor(leftRect, rightRect, surfaceRect, split, box, fit) {
    var rectangles = [rectOf(leftRect), rectOf(rightRect)], visible = split ? rectangles : rectangles.slice(0, 1);
    var referenceWidth = surfaceRect.width || Math.max.apply(null, visible.map(function (rect) { return rect.left + rect.width; })) - Math.min.apply(null, visible.map(function (rect) { return rect.left; }));
    var referenceHeight = surfaceRect.height || Math.max.apply(null, visible.map(function (rect) { return rect.top + rect.height; })) - Math.min.apply(null, visible.map(function (rect) { return rect.top; }));
    return { rects: rectangles, surface: { width: surfaceRect.width, height: surfaceRect.height }, referenceFit: Math.min(referenceWidth / box[2], referenceHeight / box[3]) || fit };
  }
  function clear(element) { while (element.firstChild) element.removeChild(element.firstChild); }
  function defaultFloors(floors) {
    var left = floors.indexOf(1) >= 0 ? 1 : floors[0];
    var index = floors.indexOf(left), right = floors[index + 1];
    if (right === undefined) right = floors[index - 1] === undefined ? left : floors[index - 1];
    return { left: left, right: right };
  }
  function lookup(dictionary, text) {
    var key = String(text).trim();
    return dictionary && Object.prototype.hasOwnProperty.call(dictionary, key) && dictionary[key] ? String(dictionary[key]) : null;
  }
  var renderedLabels = new WeakMap(), labelTemplates = new WeakMap(), layerControls = new WeakMap();
  var liveSvgPrefixes = new WeakMap(), panePrefixes = ['mobile-0-', 'mobile-1-'];
  function labelIdentity(record) {
    var callouts = root.MobileMapCallouts;
    var name = callouts && callouts.normalizedName ? callouts.normalizedName(record.name) : record.name.trim().replace(/\s+/g, ' ').toLowerCase();
    return record.group + '\n' + name;
  }
  var dedicatedLayers = new Set(['txt', 'ip', 'bmb', 'sec', 'hst', 'pic', 'bg', 'strat', 'backdrop']);
  var labelSelector = '[id$="-txt"],[id$="-ip"],[id*="-txt-"],[id*="-ip-"]';
  function layerType(id, known) {
    var match = /^(?:-?\d+|bg)-(.+)$/.exec(id);
    if (!match) return '';
    var type = match[1];
    if (dedicatedLayers.has(type) || known.has(type)) return type;
    var base = type.replace(/-\d+$/, '');
    return dedicatedLayers.has(base) || known.has(base) ? base : type;
  }
  function labelKind(type) { return type === 'txt' ? 'calls' : type === 'ip' ? 'spawns' : null; }
  function eachLabelLayer(source, known, visit) {
    Array.prototype.forEach.call(source.querySelectorAll(labelSelector), function (layer) {
      var kind = labelKind(layerType(layer.id, known));
      if (kind) visit(layer, kind);
    });
  }
  function eachLabel(group, kind, known, visit) {
    var nested = group.querySelector(labelSelector);
    Array.prototype.forEach.call(group.querySelectorAll('text'), function (text) {
      if (nested) {
        for (var parent = text; parent && parent !== group; parent = parent.parentElement) {
          if (parent.id && labelKind(layerType(parent.id, known))) return;
        }
      }
      var nodes = text.children.length ? Array.from(text.querySelectorAll('tspan')).filter(function (node) {
        return !node.children.length && node.textContent.trim();
      }) : [text];
      if (!nodes.length) return;
      var parts = nodes.map(function (node) { return node.textContent; });
      // A spawn letter and its caption are independent labels even inside one text element.
      if (kind === 'spawns' && parts.length > 1 && parts.some(function (part) { return /^[A-D\d]$/i.test(part.trim()); })) {
        nodes.forEach(function (node, i) { visit({ group: kind, name: parts[i].trim(), nodes: [node], parts: [parts[i]] }); });
      } else {
        var positioned = nodes.slice(1).some(function (node) { return node.hasAttribute('x') || node.hasAttribute('y') || node.hasAttribute('dy'); });
        var name = positioned ? parts.map(function (part) { return part.trim(); }).join(' ') : parts.join('');
        if (name.trim()) visit({ group: kind, name: name.trim(), nodes: nodes, parts: parts });
      }
    });
  }
  function alternateLayout(source, record, known) {
    if (!source) return null;
    var templates = labelTemplates.get(source);
    if (!templates || templates.known !== known) {
      templates = new Map();
      templates.known = known;
      eachLabelLayer(source, known, function (layer, kind) {
        eachLabel(layer, kind, known, function (entry) {
          if (entry.parts.length < 2) return;
          var id = labelIdentity(entry);
          if (!templates.has(id)) templates.set(id, entry);
        });
      });
      labelTemplates.set(source, templates);
    }
    return templates.get(labelIdentity(record));
  }
  function resolvedLabelParts(record, mapId, dictionary, source, known) {
    function resolve(text) {
      return root.MobileMapCallouts && mapId ? root.MobileMapCallouts.resolve(mapId, record.group, text) : lookup(dictionary, text) || text;
    }
    var words = record.parts.map(function (part) { return resolve(part.trim()); }), fullTranslated = false;
    if (words.length === 1 && words[0] === record.name && /[A-Za-z]{2}/.test(record.name)) {
      var alternate = alternateLayout(source, record, known);
      if (alternate) {
        var variant = resolvedLabelParts(alternate, mapId, dictionary);
        if (variant.words.some(function (word, i) { return word !== alternate.parts[i].trim(); })) {
          return { words: [variant.words.join('')], partial: variant.partial };
        }
      }
    }
    if (words.length > 1) {
      var full = resolve(record.name);
      fullTranslated = full !== record.name;
      if (full !== record.name && full !== words.join('')) {
        // Retain a translated suffix on its original line where possible.
        var rest = full;
        for (var i = words.length - 1; i > 0; i--) {
          if (words[i] && rest.endsWith(words[i])) rest = rest.slice(0, -words[i].length);
          else words[i] = '';
        }
        words[0] = rest;
      }
    }
    var partial = words.length > 1 && !fullTranslated && words.some(function (word, i) {
      return word !== record.parts[i].trim();
    }) && words.some(function (word, i) { return word === record.parts[i].trim() && /[A-Za-z]/.test(word); });
    return { words: words, partial: partial };
  }
  function paintLabel(record, mapId, dictionary, source, known) {
    var words = resolvedLabelParts(record, mapId, dictionary, source, known).words;
    record.nodes.forEach(function (node, i) {
      var value = words[i] === record.parts[i].trim() ? record.parts[i] : words[i];
      if (node.textContent !== value) node.textContent = value;
    });
  }
  function describeLabel(record, mapId, dictionary, source, known) {
    var resolved = resolvedLabelParts(record, mapId, dictionary, source, known);
    var translated = resolved.words.some(function (word, i) { return word !== record.parts[i].trim(); });
    return { group: record.group, name: record.name, translation: translated ? resolved.words.join('') : record.name, partial: resolved.partial };
  }
  function showLayer(element, visible) {
    var display = visible ? 'inline' : 'none';
    element.setAttribute('display', display);
    element.style.display = display;
  }
  var floorGroupId = /^Floor (-?\d+)(-strat)?$/;
  function calloutFloor(layer, source) {
    var floor = null;
    for (var parent = layer.parentElement; parent && parent !== source; parent = parent.parentElement) {
      var match = floorGroupId.exec(parent.id);
      if (!match) continue;
      var id = Number(match[1]);
      if (match[2] || floor !== null && floor !== id) return undefined;
      floor = id;
    }
    return floor; // null denotes a shared label on the base map.
  }
  function cloneFloor(source, floor) {
    var omitted = new Set(), branches = new Set();
    Array.from(source.querySelectorAll('[id^="Floor "]')).forEach(function (group) {
      var id = floorGroupId.exec(group.id);
      if (!id || !id[2] && Number(id[1]) === floor) return;
      omitted.add(group);
      for (var parent = group.parentNode; parent && !branches.has(parent); parent = parent.parentNode) {
        branches.add(parent);
        if (parent === source) break;
      }
    });
    function copy(node) {
      if (omitted.has(node)) return null;
      if (!branches.has(node)) return node.cloneNode(true);
      var result = node.cloneNode(false);
      for (var child = node.firstChild; child; child = child.nextSibling) {
        var next = copy(child);
        if (next) result.appendChild(next);
      }
      return result;
    }
    return copy(source);
  }
  function validateImageHref(value) {
    if (value && value.charAt(0) !== '#' && !/^data:image\//i.test(value)) throw new Error('地图包含未打包的外部图片');
  }
  var objectiveTypes = new Set(['bmb', 'sec', 'hst']);
  function visibleMapLayer(layers, group, type) {
    var enabled = layers['item-' + type];
    return layers[group] !== false && (typeof enabled === 'boolean' ? enabled : type !== 'sec' && type !== 'hst');
  }
  function configureSvg(source, options) {
    var known = options.layerIds instanceof Set ? options.layerIds : new Set(options.layerIds || []);
    var svg = cloneFloor(source, options.floor), all = [svg].concat(Array.prototype.slice.call(svg.querySelectorAll('*')));
    var labels = [], controls = { labels: [], objectives: [], details: [] };
    all.forEach(function (element) {
      var name = element.localName && element.localName.toLowerCase();
      if (name === 'script' || name === 'foreignobject') { if (element.parentNode) element.parentNode.removeChild(element); return; }
      Array.prototype.slice.call(element.attributes || []).forEach(function (attribute) {
        if (/^on/i.test(attribute.name)) element.removeAttribute(attribute.name);
      });
    });
    Array.prototype.forEach.call(svg.querySelectorAll('[id]'), function (element) {
      if (!svg.contains(element)) return;
      var id = element.getAttribute('id'), floor = floorGroupId.exec(id);
      if (floor) {
        element.setAttribute('display', 'inline'); element.style.display = 'inline';
      }
      var type = layerType(id, known), key = null;
      if (!type) return;
      if (type === 'txt') {
        key = 'labels';
      } else if (objectiveTypes.has(type)) key = 'objectives';
      else if (type === 'ip' || !dedicatedLayers.has(type) && known.has(type)) key = 'details';
      if (type === 'txt' || type === 'ip') {
        var group = type === 'txt' ? 'calls' : 'spawns';
        eachLabel(element, group, known, function (record) {
          record.layer = element;
          record.layerId = id;
          paintLabel(record, options.mapId, options[group], source, known);
          labels.push(record);
        });
      }
      if (key) controls[key].push({ element:element, type:type });
      showLayer(element, key ? visibleMapLayer(options.layers, key, type) : true);
    });
    var ids = {}, elements = [svg].concat(Array.prototype.slice.call(svg.querySelectorAll('*')));
    elements.forEach(function (element) {
      var id = element.getAttribute('id');
      if (id) { ids[id] = options.prefix + id; element.setAttribute('id', ids[id]); }
    });
    function references(value) {
      return value.replace(/url\(\s*(["']?)#([^\s)"']+)\1\s*\)/g, function (match, quote, id) { return ids[id] ? 'url(#' + ids[id] + ')' : match; });
    }
    elements.forEach(function (element) {
      Array.prototype.slice.call(element.attributes || []).forEach(function (attribute) {
        var value = attribute.value, updated = references(value);
        if (attribute.localName === 'href' || /(^|:)href$/.test(attribute.name)) {
          if (value.charAt(0) === '#') updated = ids[value.slice(1)] ? '#' + ids[value.slice(1)] : value;
          else validateImageHref(value);
        }
        if (updated !== value) {
          if (attribute.namespaceURI) element.setAttributeNS(attribute.namespaceURI, attribute.name, updated);
          else element.setAttribute(attribute.name, updated);
        }
      });
      if (element.localName === 'style') element.textContent = references(element.textContent);
    });
    svg.setAttribute('class', 'mobile-map-svg');
    svg.setAttribute('width', options.viewBox[2]); svg.setAttribute('height', options.viewBox[3]);
    svg.setAttribute('viewBox', options.viewBox.join(' '));
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.position = 'absolute'; svg.style.left = '50%'; svg.style.top = '50%';
    svg.style.width = options.viewBox[2] + 'px'; svg.style.height = options.viewBox[3] + 'px';
    svg.style.maxWidth = 'none'; svg.style.maxHeight = 'none'; svg.style.margin = '0';
    svg.style.transformOrigin = '50% 50%'; svg.style.pointerEvents = 'none';
    svg.style.userSelect = 'none'; svg.style.visibility = 'visible';
    renderedLabels.set(svg, labels);
    layerControls.set(svg, controls);
    return svg;
  }
  function sharedParent(left, right) {
    var parent = left.parentElement;
    while (parent && right && !parent.contains(right)) parent = parent.parentElement;
    return parent || left;
  }
  function Engine(options) {
    options = options || {};
    if (!options.left || !options.right) throw new Error('地图窗口未初始化');
    this.left = options.left; this.right = options.right;
    this.onChange = typeof options.onChange === 'function' ? options.onChange : function () {};
    this.onLoading = typeof options.onLoading === 'function' ? options.onLoading : function () {};
    this.onNotice = typeof options.onNotice === 'function' ? options.onNotice : function () {};
    this.onAnnotationProperties = typeof options.onAnnotationProperties === 'function' ? options.onAnnotationProperties : function () {};
    this._meta = null; this._pristine = null; this._info = null; this._svgs = []; this._fit = 1; this._focus = focusPoint(null);
    this._calloutHighlight = null;
    this._calloutAnchor = null;
    this._autoFocus = focusPoint(null); this._customCenter = false; this._centerSettingsError = ''; this._centerLoadedSequence = -1;
    this._centerSettings = options.centerSettings || (root.MobileMapCenterSettings && root.MobileMapCenterSettings.create ? root.MobileMapCenterSettings.create({ host: root }) : null);
    this._planId = null;
    this._markerLayers = []; this._markerSequence = 0; this._markerUndo = [];
    this._sequence = 0; this._destroyed = false; this._frame = null; this._transformFrame = null; this._mapLoads = {}; this._layoutChange = null;
    // Only the base-map SVGs are temporarily composited while the camera moves.
    // Releasing the hint lets Chromium raster again at the final, crisp scale.
    this._cameraGestureActive = false; this._compositedSvgs = [];
    this._zoomBurstTimer = null; this._zoomBurstVersion = 0; this._gestureViewChanged = false;
    // Cached pane geometry: the single source of truth for both drawing and
    // hit-testing. Continuous gesture frames must not read layout, so every
    // read is collected here at structural changes only.
    this._metrics = null;
    // Pen side-button eraser bookkeeping (T04). Kept as a plain flag so a
    // missing hardware report simply never sets it.
    this._penEraserRestore = null;
    // Pen policy (anti-touch level, side-key mode, double-tap toggle). This is
    // the only copy: gestures.js asks for it on every event instead of caching.
    this._penPolicy = root.MobileGestures && root.MobileGestures.penPolicy
      ? root.MobileGestures.penPolicy(null)
      : { antiTouch: 'standard', sideKey: 'temporary', doubleTap: false };
    // Pressure of the pointer that produced the current document point.
    this._strokePressure = null;
    // Pen mode: once a pen is seen, touch stops drawing and only pans/zooms.
    // 'auto' expires after five idle minutes so a finger-only session returns
    // to the historical behaviour without a manual toggle.
    this._penMode = 'auto';
    this._penModeSeen = 0;
    this._state = { mapId: null, leftFloor: 1, rightFloor: 2, split: false, layers: { labels: true, objectives: true, details: true }, x: 0, y: 0, scale: 1, angle: 0, markers: [], markerMode: false };
    // The primary camera keeps the existing saved-view fields. The second
    // camera exists only while the two visible panes are independent.
    this._rightView = null; this._activePane = 0;
    // These are empty canvases inside sized panes. Relative positioning would
    // leave their normal-flow height at zero because SVG children are absolute.
    [this.left, this.right].forEach(function (pane) {
      pane.style.position = 'absolute'; pane.style.inset = '0';
      pane.style.width = '100%'; pane.style.height = '100%'; pane.style.overflow = 'hidden';
    });
    this._surface = sharedParent(this.left, this.right);
    this._tacticalLayers = { drawings: true, annotations: true, markers: true };
    var self = this;
    this._drawingStrokePane = null;
    this._drawings = root.MobileMapDrawings && root.MobileMapDrawings.create ? root.MobileMapDrawings.create({ host: root, store: options.drawingStore, onChange: function () { self._emit(); } }) : null;
    this._annotationStrokePane = null;
    this._annotations = root.MobileMapAnnotations && root.MobileMapAnnotations.create ? root.MobileMapAnnotations.create({ host: root, store: options.annotationStore, onChange: function () { if (!self._applyingAnnotations) self._emit(); } }) : null;
    if (root.MobileGestures && root.MobileGestures.bind) {
      this._gesture = root.MobileGestures.bind(this._surface, {
        getState: function () { return transform(self._camera(self._activePane)); },
        onCameraStart: function (target) {
          if (self._setActivePane(self._paneIndex(target))) self._scheduleTransform();
        },
        shouldStart: function () { return !!(self._info && !self._destroyed && !self._layoutChange); },
        setState: function (value) {
          if (!self._meta || self._destroyed || self._layoutChange) return;
          var camera = self._camera(self._activePane), next = transform(value);
          var moved = next.x !== camera.x || next.y !== camera.y || next.scale !== camera.scale || next.angle !== camera.angle;
          self._gestureViewChanged = moved;
          if (moved && self._cameraGestureActive) self._beginCameraCompositing();
          Object.assign(camera, next); self._scheduleTransform();
        },
        getBounds: function (event) {
          var index = self._paneIndex(event && event.target);
          // The cached pane rectangle is preferred so the gesture math uses the
          // same geometry that is currently painted. A missing cache (before the
          // first successful measure) falls back to a single live read.
          return self._paneRect(index) || rectOf((index ? self.right : self.left).getBoundingClientRect());
        },
        shouldLongPress: function (event) { var index = self._paneIndex(event.target); return !!(self._tacticalLayers.annotations && !self._centerPicking && self._info && !self._destroyed && (!self._drawings || self._drawings.summary().mode === 'off') && self._annotations && self._annotations.summary().mode !== 'edit' && self._annotations.hitAt && self._annotations.hitAt(index, self._drawingPoint(event, index))); },
        onLongPress: function (event) {
          if (!self._tacticalLayers.annotations || self._centerPicking || !self._info || self._destroyed || self._drawings && self._drawings.summary().mode !== 'off' || !self._annotations || !self._annotations.selectAt) return;
          var index = self._paneIndex(event.target), point = self._drawingPoint(event, index);
          if (!self._annotations.hitAt(index, point)) return;
          self._state.markerMode = false;
          if (self._drawings) self._drawings.setMode('off');
          if (self._annotations.selectAt(index, point)) { self._emit(); return true; }
        },
        shouldDoubleTap: function (event) {
          if (self._centerPicking) return !!(self._info && !self._destroyed);
          if (!self._info || self._destroyed || self._state.markerMode || self._drawings && self._drawings.summary().mode !== 'off') return false;
          if (!self._annotations) return true;
          var mode = self._annotations.summary().mode;
          if (mode === 'off') return true;
          if (mode !== 'edit') return false;
          var index = self._paneIndex(event.target);
          return !(self._annotations.hitAt && self._annotations.hitAt(index, self._drawingPoint(event, index)));
        },
        onDoubleTap: function (event) {
          if (!self._info || self._destroyed) return;
          var index = self._paneIndex(event.target), rect = self._paneRect(index);
          if (!rect) return;
          var center = { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
          var camera = self._camera(index);
          self._setActivePane(index);
          var next = transform(root.MobileGestures.zoomAround(transform(camera), center, 2, 0, center, .4, 20));
          if (next.x !== camera.x || next.y !== camera.y || next.scale !== camera.scale) self._extendZoomBurst();
          Object.assign(camera, next);
          self._apply(); self._emit();
        },
        onStrokeStart: function (event) {
          self._flushTransform();
          if (self._centerPicking) return false;
          // Pen mode: a finger may pan or pinch but must never ink. Returning
          // false keeps the pointer in the gesture map, so the same finger can
          // still drag the map; only the stroke start is refused.
          if (self._penModeActive() && event.pointerType !== 'pen' && event.pointerType !== 'eraser') return false;
          if (self._annotations && self._annotations.summary().mode !== 'off' && self._info && !self._destroyed) {
            var annotationPane = self._paneIndex(event.target); self._annotationStrokePane = annotationPane;
            if (self._annotations.start(annotationPane, self._drawingPoint(event, annotationPane))) return true;
            self._annotationStrokePane = null;
          }
          if (!self._drawings || self._drawings.summary().mode === 'off' || !self._info || self._destroyed) return false;
          var index = self._state.split && event.target && (self.right.contains(event.target) || self.right.parentElement === event.target) ? 1 : 0;
          self._drawingStrokePane = index;
          var origin = self._drawingPoint(event, index);
          return self._drawings.start(index, origin, self._fit * self._camera(index).scale, self._strokePressure);
        },
        onStrokeMove: function (event) {
          if (self._annotationStrokePane !== null && self._annotations) { self._annotations.move(self._drawingPoint(event, self._annotationStrokePane)); return; }
          if (!self._drawings || self._drawingStrokePane === null) return;
          var index = self._drawingStrokePane;
          // One pointermove may carry several merged samples. They travel the
          // same sampling rule as before but produce a single render call.
          var samples = event && Array.isArray(event.coalesced) ? event.coalesced : null;
          if (samples && samples.length) {
            var points = [], pressures = [];
            for (var position = 0; position < samples.length; position++) {
              var sample = samples[position] || {};
              var merged = self._drawingPoint({ clientX: sample.clientX, clientY: sample.clientY, pressure: sample.pressure, pointerType: event.pointerType || 'pen' }, index);
              if (!merged) continue;
              points.push(merged); pressures.push(self._strokePressure);
            }
            if (points.length) {
              if (self._drawings.moveMany) self._drawings.moveMany(points, pressures);
              else for (var each = 0; each < points.length; each++) self._drawings.move(points[each], pressures[each]);
            }
            return;
          }
          // _drawingPoint() records this event's pen pressure first, so it must
          // run before the pressure argument is read.
          var single = self._drawingPoint(event, index);
          self._drawings.move(single, self._strokePressure);
        },
        onStrokeEnd: function (event) { if (self._annotations && self._annotationStrokePane !== null) self._annotations.end(!!event.cancelled, event.cancelled ? null : self._drawingPoint(event, self._annotationStrokePane)); if (self._drawings) self._drawings.end(!!event.cancelled, event.cancelled || self._drawingStrokePane === null ? null : self._drawingPoint(event, self._drawingStrokePane)); self._drawingStrokePane = self._annotationStrokePane = null; },
        onTap: function (event) { if (self._centerPicking) return; if (self._annotations && self._annotations.summary().mode !== 'off') { var index = self._paneIndex(event.target); self._annotations.tap(index, self._drawingPoint(event, index)); } else if (self._state.markerMode) self.toggleMarkerAt(event.clientX, event.clientY, event.target); },
        // Hardware pen eraser (tail or side button) drives the very same drawing
        // state machine as the dock tool, so undo/redo entries stay identical.
        // setDrawingMode() must NOT be used here: it resets the gesture and would
        // cancel the stroke the hardware button just started.
        onPenEraser: function (active) {
          if (!self._drawings || self._destroyed) return;
          var mode = self._penPolicy && self._penPolicy.sideKey || 'temporary';
          if (mode === 'off') return;
          if (active) {
            if (mode === 'toggle') {
              // Re-derived from the single source of truth on every press, so
              // nothing can drift and there is no second tool state to reset.
              var live = self._drawings.summary().mode;
              if (live === 'off') return;
              self._penEraserRestore = null;
              self._drawings.setMode(live === 'pen' ? 'eraser' : 'pen');
              self._emit();
              return;
            }
            if (self._penEraserRestore !== null) return;
            var current = self._drawings.summary().mode;
            if (current === 'off') return;
            self._penEraserRestore = current;
            self._drawings.setMode('eraser');
            self._emit();
          } else if (self._penEraserRestore !== null) {
            var restore = self._penEraserRestore;
            self._penEraserRestore = null;
            self._drawings.setMode(restore);
            self._emit();
          }
        },
        // Read-only accessors for gestures.js. Never cached there: the drawing
        // core's mode remains the only truth for "which tool is active".
        penPolicy: function () { return self._penPolicy; },
        penMode: function () { return self._drawings ? self._drawings.summary().mode : 'off'; },
        onPenToggle: function () {
          // A confirmed pen double tap inside an active tool flips pen/eraser
          // and nothing else: no stroke, no colour, no width, no undo entry.
          if (!self._drawings || self._destroyed) return;
          var current = self._drawings.summary().mode;
          if (current !== 'pen' && current !== 'eraser') return;
          self._penEraserRestore = null;
          self._drawings.setMode(current === 'pen' ? 'eraser' : 'pen');
        },
        onGesture: function (type) {
          if (type === 'start') { var hadBurst = self._zoomBurstTimer !== null; self._cancelZoomBurst(); if (hadBurst) self._clearCameraCompositing(); self._cameraGestureActive = true; }
          if (type === 'wheel' && self._gestureViewChanged) self._extendZoomBurst();
          if (type === 'end' || type === 'cancel') self._endCameraGesture();
          if (type === 'multitouch' && self._annotations) self._annotations.cancel();
          if ((type === 'multitouch' || type === 'cancel') && self._drawings && self._drawings.cancelShape) self._drawings.cancelShape();
        }
      });
    }
    // A cancelled member of a pinch can leave another pointer alive. Release
    // its raster hint immediately; any later real camera move may acquire it
    // again. Backgrounding also clears the hint without waiting for pointerup.
    this._releaseCompositorHint = function () { self._cancelZoomBurst(); self._clearCameraCompositing(); };
    this._leaveCompositorGesture = function () { self._cancelZoomBurst(); self._endCameraGesture(); };
    this._compositorDocument = root.document;
    this._compositorVisibility = function () { if (self._compositorDocument && self._compositorDocument.hidden) self._leaveCompositorGesture(); };
    this._surface.addEventListener('pointercancel', this._releaseCompositorHint, { passive: true });
    this._surface.addEventListener('lostpointercapture', this._releaseCompositorHint, { passive: true });
    root.addEventListener('blur', this._leaveCompositorGesture);
    root.addEventListener('pagehide', this._leaveCompositorGesture);
    root.document.addEventListener('visibilitychange', this._compositorVisibility);
    this._resize = function () {
      if (self._destroyed || !self._info) return;
      if (self._layoutChange) { if (self._layoutChange.waiting) self.endLayoutChange(self._layoutChange.token); return; }
      self._resetGesture(); self._measure(); self._apply(); self._emit();
    };
    if (root.ResizeObserver) {
      this._observer = new root.ResizeObserver(function () {
        // A completed layout transaction may already have measured this resize.
        // Replaying it would cancel an editor on a floor whose geometry is settled.
        if (self._metrics && !self._layoutChange && [self.left, self.right].every(function (pane, index) {
          var previous = self._metrics.rects[index], actual = pane.getBoundingClientRect();
          return previous && previous.left === actual.left && previous.top === actual.top &&
            previous.width === actual.width && previous.height === actual.height;
        })) return;
        self._resize();
      });
      this._observer.observe(this.left); this._observer.observe(this.right);
    }
    root.addEventListener('resize', this._resize);
  }
  Engine.prototype._scheduleTransform = function () {
    if (this._transformFrame !== null || this._destroyed) return;
    var self = this;
    this._transformFrame = root.requestAnimationFrame(function () { self._transformFrame = null; if (!self._destroyed) { self._apply(); self._emit(); } });
  };
  Engine.prototype._flushTransform = function () {
    if (this._transformFrame === null) return;
    root.cancelAnimationFrame(this._transformFrame); this._transformFrame = null;
    if (!this._destroyed) { this._apply(); this._emit(); }
  };
  Engine.prototype._beginCameraCompositing = function () {
    if (this._compositedSvgs.length || this._destroyed || !this._info) return;
    var records = this._compositedSvgs;
    this._svgs.forEach(function (svg) {
      if (!svg) return;
      records.push({ svg: svg, value: svg.style.getPropertyValue('will-change'), priority: svg.style.getPropertyPriority('will-change') });
      svg.style.setProperty('will-change', 'transform');
    });
  };
  Engine.prototype._clearCameraCompositing = function () {
    this._compositedSvgs.splice(0).forEach(function (record) {
      if (record.value) record.svg.style.setProperty('will-change', record.value, record.priority);
      else record.svg.style.removeProperty('will-change');
    });
  };
  Engine.prototype._cancelZoomBurst = function () {
    this._zoomBurstVersion++;
    if (this._zoomBurstTimer !== null) root.clearTimeout(this._zoomBurstTimer);
    this._zoomBurstTimer = null;
  };
  Engine.prototype._extendZoomBurst = function () {
    if (this._destroyed || !this._info || this._compositorDocument && this._compositorDocument.hidden) return;
    this._cancelZoomBurst(); this._beginCameraCompositing();
    var self = this, version = this._zoomBurstVersion;
    this._zoomBurstTimer = root.setTimeout(function () {
      if (version !== self._zoomBurstVersion) return;
      self._zoomBurstTimer = null; self._flushTransform();
      if (!self._cameraGestureActive) self._clearCameraCompositing();
    }, ZOOM_BURST_MS);
  };
  Engine.prototype._endCameraGesture = function () { this._flushTransform(); this._cameraGestureActive = false; if (this._zoomBurstTimer === null) this._clearCameraCompositing(); };
  Engine.prototype._resetGesture = function (preserveZoomBurst) { if (!preserveZoomBurst) this._cancelZoomBurst(); this._endCameraGesture(); if (this._gesture && this._gesture.reset) this._gesture.reset(); if (this._drawings && this._drawings.cancelShape) this._drawings.cancelShape(); };
  // Idempotent: an unchanged policy never resets an in-flight gesture, so the
  // settings replay on every publish costs nothing.
  Engine.prototype.setPenMode = function (value) {
    if (this._destroyed) return false;
    if (value !== 'auto' && value !== 'on' && value !== 'off') return false;
    if (this._penMode === value) return true;
    // Finish any already-lifted point and release the old input/camera owner
    // before changing which pointer types may draw. Tool/history stay intact.
    this._resetGesture();
    this._penMode = value;
    this._emit();
    return true;
  };
  Engine.prototype.getPenMode = function () { return this._penMode; };
  Engine.prototype.isPenModeActive = function () { return this._penModeActive(); };
  Engine.prototype._penModeActive = function () {
    if (this._penMode === 'on') return true;
    if (this._penMode === 'off') return false;
    return this._penModeSeen > 0 && Date.now() - this._penModeSeen < 300000;
  };
  Engine.prototype.setPenPolicy = function (value) {
    if (this._destroyed || !root.MobileGestures || !root.MobileGestures.penPolicy) return false;
    var next = root.MobileGestures.penPolicy(value), current = this._penPolicy;
    if (current && current.antiTouch === next.antiTouch && current.sideKey === next.sideKey && current.doubleTap === next.doubleTap) return true;
    this._penPolicy = next;
    this._resetGesture();
    this._emit();
    return true;
  };
  Engine.prototype.getPenPolicy = function () {
    var policy = this._penPolicy || { antiTouch: 'standard', sideKey: 'temporary', doubleTap: false };
    return { antiTouch: policy.antiTouch, sideKey: policy.sideKey, doubleTap: policy.doubleTap };
  };
  Engine.prototype.resize = function () { this._resize(); };
  // The layout owner begins before moving controls/changing pane geometry and
  // ends after the final DOM layout. Keep the same world point at each pane's
  // center, together with its CSS-pixel scale, instead of refocusing the map.
  // Repeated begins retain the original anchor but invalidate older tokens.
  Engine.prototype.beginLayoutChange = function () {
    if (this._destroyed) return null;
    var previous = this._layoutChange;
    if (!this._changingFloors) {
      this._resetGesture();
      if (this._annotations && this._annotations.summary().pendingStructure) this._annotations.cancel();
    }
    if (this._frame !== null) { root.cancelAnimationFrame(this._frame); this._frame = null; }
    var change = previous || {
      generation: this._sequence, source: this._pristine,
      leftAnchor: cameraAnchor(this._state, this._fit),
      rightAnchor: this._rightView && cameraAnchor(this._rightView, this._fit)
    };
    change.token = {}; change.waiting = false; this._layoutChange = change;
    return change.token;
  };
  Engine.prototype.endLayoutChange = function (token) {
    var change = this._layoutChange;
    if (this._destroyed || !change || token !== change.token) return false;
    var panes = [this.left.getBoundingClientRect()];
    if (this._state.split) panes.push(this.right.getBoundingClientRect());
    // A hidden map can briefly have no measurable pane. Retain the anchor and
    // finish on the next visible resize rather than committing a fallback fit.
    if (this._info && panes.some(function (rect) { return !(rect.width > 0 && rect.height > 0); })) { change.waiting = true; return false; }
    this._layoutChange = null;
    if (!this._info) return false;
    var previousFit = this._fit; this._measure();
    // The transaction is over, so the DOM layout is final: refresh the cached
    // rectangles before the single paint that ends the transaction.
    this._remeasureMetrics();
    var sameSource = change.generation === this._sequence && change.source === this._pristine;
    var restored = change.restoredSource === this._pristine;
    if (sameSource && !restored) {
      restoreCameraAnchor(this._state, change.leftAnchor, this._fit);
      if (this._rightView) restoreCameraAnchor(this._rightView, change.rightAnchor, this._fit);
    } else if (!sameSource && !restored && !(previousFit > 0)) this._centerFocus();
    this._apply(); this._emit(); return true;
  };
  Engine.prototype.relayout = function () { return this.endLayoutChange(this.beginLayoutChange()); };
  Engine.prototype._paneIndex = function (target) { return this._state.split && target && (target === this.right || this.right.contains(target) || this.right.parentElement === target) ? 1 : 0; };
  Engine.prototype._camera = function (index) { return index && this._rightView ? this._rightView : this._state; };
  Engine.prototype._setActivePane = function (index) {
    var next = this._state.split && index === 1 ? 1 : 0;
    if (next === this._activePane) return false;
    this._activePane = next; return true;
  };
  Engine.prototype._drawingPoint = function (event, index, tolerance) {
    if (!this._info || !event || !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return null;
    // Pen hardware pressure is captured here (the only place that sees the raw
    // pointer) and kept beside the returned point: the returned object shape is
    // shared with the annotation core, so it must not gain an extra field.
    var pen = event.pointerType === 'pen' || event.pointerType === 'eraser';
    if (pen) this._penModeSeen = Date.now();
    this._strokePressure = pen && Number.isFinite(event.pressure) ? Math.max(0, event.pressure) : null;
    var rect = this._paneRect(index) || rectOf((index ? this.right : this.left).getBoundingClientRect());
    var camera = this._camera(index), scale = this._fit * camera.scale;
    if (!(rect.width > 0 && rect.height > 0 && scale > 0) || event.clientX < rect.left || event.clientX > rect.left + rect.width || event.clientY < rect.top || event.clientY > rect.top + rect.height) return null;
    var box = this._info.viewBox, radians = camera.angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    var dx = event.clientX - rect.left - rect.width / 2 - camera.x, dy = event.clientY - rect.top - rect.height / 2 - camera.y;
    var x = .5 + (dx * c + dy * s) / scale / box[2], y = .5 + (-dx * s + dy * c) / scale / box[3];
    var epsilon = Number.isFinite(tolerance) && tolerance > 0 ? Math.min(1e-9, tolerance) : 0;
    return x >= -epsilon && x <= 1 + epsilon && y >= -epsilon && y <= 1 + epsilon ? { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) } : null;
  };
  Engine.prototype.mapPointAt = function (clientX, clientY, target) {
    if (this._destroyed || !this._info || this._layoutChange || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    var index;
    if (typeof target === 'number') { if (target !== 0 && target !== 1) return null; index = target; }
    else if (target && typeof target.nodeType !== 'number') return null;
    else if (target && (target === this.right || target === this.right.parentElement || this.right.contains(target))) index = 1;
    else if (target && (target === this.left || target === this.left.parentElement || this.left.contains(target))) index = 0;
    else {
      if (target && target !== this._surface) return null;
      var candidates = this._state.split ? [this.left, this.right] : [this.left];
      index = candidates.findIndex(function (pane, position) { var rect = this._paneRect(position); return !!rect && rect.width > 0 && rect.height > 0 && clientX >= rect.left && clientX <= rect.left + rect.width && clientY >= rect.top && clientY <= rect.top + rect.height; }, this);
      if (index < 0) return null;
    }
    if (index && !this._state.split) return null;
    return this._drawingPoint({ clientX: clientX, clientY: clientY }, index, 1e-12);
  };
  Engine.prototype.projectMapPoint = function (point, index) {
    if (this._destroyed || !this._info || this._layoutChange || !normalizedPoint(point)) return null;
    index = index == null ? 0 : index;
    if (index !== 0 && index !== 1 || index && !this._state.split) return null;
    var rect = this._paneRect(index) || rectOf((index ? this.right : this.left).getBoundingClientRect());
    var camera = this._camera(index), scale = this._fit * camera.scale;
    if (!(rect.width > 0 && rect.height > 0 && scale > 0)) return null;
    var box = this._info.viewBox, radians = camera.angle * Math.PI / 180, dx = (point.x - .5) * box[2], dy = (point.y - .5) * box[3];
    return { x: rect.left + rect.width / 2 + camera.x + (dx * Math.cos(radians) - dy * Math.sin(radians)) * scale, y: rect.top + rect.height / 2 + camera.y + (dx * Math.sin(radians) + dy * Math.cos(radians)) * scale };
  };
  Engine.prototype.setMapCenterPicking = function (active) { this._centerPicking = !!active; };
  Engine.prototype.getMapCenter = function () {
    if (this._destroyed || !this._info || !this._meta) return null;
    var value = { mapId: this._meta.id, x: this._focus.x, y: this._focus.y, source: this._customCenter ? 'custom' : 'auto' };
    if (this._centerSettingsError) value.error = this._centerSettingsError;
    return value;
  };
  Engine.prototype.setMapCenter = function (point) {
    if (this._destroyed || !this._info || !this._meta || this._centerLoadedSequence !== this._sequence) throw new Error('地图尚未就绪，请载入后重新设置中心');
    if (!normalizedPoint(point)) throw new Error('地图中心坐标无效，请在地图内重新选点');
    if (!this._centerSettings || typeof this._centerSettings.set !== 'function') throw new Error('地图中心设置组件未载入，请重新安装完整APK');
    var mapId = this._meta.id, sequence = this._sequence;
    this._centerSettings.set(mapId, { x: point.x, y: point.y });
    if (this._destroyed || this._sequence !== sequence || !this._meta || this._meta.id !== mapId) throw new Error('地图已切换，请在当前地图重新选点');
    this._resetGesture(); this._focus = { x: point.x, y: point.y, source: 'custom' }; this._customCenter = true; this._centerSettingsError = '';
    this._apply(); this._emit(); return this.getMapCenter();
  };
  Engine.prototype.resetMapCenter = function () {
    if (this._destroyed || !this._info || !this._meta || this._centerLoadedSequence !== this._sequence) throw new Error('地图尚未就绪，请载入后恢复自动中心');
    if (!this._centerSettings || typeof this._centerSettings.remove !== 'function') throw new Error('地图中心设置组件未载入，请重新安装完整APK');
    var mapId = this._meta.id, sequence = this._sequence;
    this._centerSettings.remove(mapId);
    if (this._destroyed || this._sequence !== sequence || !this._meta || this._meta.id !== mapId) throw new Error('地图已切换，请在当前地图重新操作');
    this._resetGesture(); this._focus = Object.assign({}, this._autoFocus); this._customCenter = false; this._centerSettingsError = '';
    this._apply(); this._emit(); return this.getMapCenter();
  };
  Engine.prototype._emit = function () { if (!this._destroyed) this.onChange(this.getState()); };
  // Keep all content in the original SVG coordinate system. Only the viewport
  // offset changes when centering or rotating about the shared indoor point.
  Engine.prototype._focusOffset = function (camera, fit) {
    if (!this._info) return { x: 0, y: 0 };
    var box = this._info.viewBox, radians = camera.angle * Math.PI / 180;
    var x = (this._focus.x - .5) * box[2], y = (this._focus.y - .5) * box[3], scale = fit * camera.scale;
    return { x: (x * Math.cos(radians) - y * Math.sin(radians)) * scale, y: (x * Math.sin(radians) + y * Math.cos(radians)) * scale };
  };
  Engine.prototype._centerFocus = function (camera) {
    camera = camera || this._state;
    var offset = this._focusOffset(camera, this._fit);
    camera.x = -offset.x || 0; camera.y = -offset.y || 0;
  };
  Engine.prototype._measure = function (preservePaneCenter) {
    if (!this._info || this._layoutChange) return;
    var leftRect = this.left.getBoundingClientRect(), rightRect = this.right.getBoundingClientRect();
    var panes = this._state.split ? [leftRect, rightRect] : [leftRect];
    var previous = this._fit, next = fitScale(this._info.viewBox, panes);
    if (previous > 0 && previous !== next) {
      function adjust(camera) {
        if (preservePaneCenter) {
          var ratio = next / previous;
          camera.x *= ratio; camera.y *= ratio;
        } else {
          var before = this._focusOffset(camera, previous), after = this._focusOffset(camera, next);
          camera.x += before.x - after.x; camera.y += before.y - after.y;
        }
      }
      adjust.call(this, this._state);
      if (this._rightView) adjust.call(this, this._rightView);
    }
    this._fit = next;
    this._commitMetrics(leftRect, rightRect, next);
  };
  // Layout reads live here and nowhere else on the render path.
  Engine.prototype._commitMetrics = function (leftRect, rightRect, fit) {
    if (!this._info) { this._metrics = null; return this._metrics; }
    this._metrics = metricsFor(leftRect, rightRect, this._surface.getBoundingClientRect(), this._state.split, this._info.viewBox, fit);
    return this._metrics;
  };
  // Refresh pane rectangles only. _fit and the pan/zoom offsets are deliberately
  // untouched: a host that changes layout while handling onChange must not
  // trigger a second focus compensation behind the user's back.
  Engine.prototype._remeasureMetrics = function () {
    if (!this._info || this._layoutChange) return this._metrics;
    return this._commitMetrics(this.left.getBoundingClientRect(), this.right.getBoundingClientRect(), this._fit);
  };
  Engine.prototype._metricsOf = function () {
    if (!this._metrics) this._measure();
    return this._metrics;
  };
  Engine.prototype._paneRect = function (index) {
    var metrics = this._metricsOf();
    return metrics ? metrics.rects[index ? 1 : 0] || metrics.rects[0] : null;
  };
  Engine.prototype._apply = function () {
    var state = this._state, fit = this._fit;
    var value = cssCamera(state, fit), rightValue = this._rightView && cssCamera(this._rightView, fit);
    this._svgs.forEach(function (svg, index) {
      if (svg) svg.style.transform = index && rightValue || value;
    });
    if (this._drawings) this._drawings.apply(value, rightValue);
    if (this._annotations && this._info) {
      // _apply is a pure writer: cached geometry only, no synchronous layout read.
      // The uncached branch can only run inside a layout transaction, where it
      // must not seed the cache (the transaction owns the next real measure).
      var metrics = this._metricsOf();
      if (!metrics) metrics = metricsFor(this.left.getBoundingClientRect(), this.right.getBoundingClientRect(), this._surface.getBoundingClientRect(), this._state.split, this._info.viewBox, fit);
      this._applyingAnnotations = true;
      try { this._annotations.apply({ state: transform(state), rightState: this._rightView && transform(this._rightView), fit: fit, referenceFit: metrics.referenceFit, rects: metrics.rects }); }
      finally { this._applyingAnnotations = false; }
    }
    this._positionMarkers();
    if (this._calloutHighlight) this._positionCalloutHighlight();
  };
  Engine.prototype._positionMarkers = function () {
    if (!this._info) return;
    var self = this;
    this._markerLayers.forEach(function (layer, index) {
      if (!layer) return;
      var rect = self._paneRect(index);
      if (!rect) return;
      Array.prototype.forEach.call(layer.children, function (element, markerIndex) {
        var marker = self._state.markers[markerIndex];
        if (!marker) return;
        var point = projectMarker(marker, self._info.viewBox, rect, self._camera(index), self._fit);
        element.style.left = point.x + 'px'; element.style.top = point.y + 'px';
      });
    });
  };
  Engine.prototype._buildMarkers = function (changedPanes) {
    var self = this;
    this._markerLayers.forEach(function (layer, index) {
      if (!layer || changedPanes && !changedPanes[index]) return;
      clear(layer);
      self._state.markers.forEach(function (marker) {
        var hit = root.document.createElement('span'), dot = root.document.createElement('span');
        hit.className = 'map-marker'; hit.setAttribute('data-marker-id', marker.id);
        hit.style.cssText = 'position:absolute;display:flex;align-items:center;justify-content:center;width:44px;height:44px;transform:translate(-50%,-50%);pointer-events:none;';
        dot.className = 'map-marker-dot';
        // Ring and shadow are visual tokens; the 10px dot and its 2px border stay
        // frozen (they are asserted elsewhere as touch/visual geometry).
        dot.style.cssText = 'display:block;width:10px;height:10px;box-sizing:border-box;border:2px solid white;border-radius:50%;background:#f04452;box-shadow:0 0 0 1px var(--v-marker-ring,#751924),0 1px 5px var(--v-marker-shadow,#000b);';
        hit.appendChild(dot); layer.appendChild(hit);
      });
    });
    this._positionMarkers();
  };
  function mapLayerIds(meta) {
    var data = root.MobileMapData || {};
    return new Set((data.mapLayers || []).map(function (layer) { return layer.id; }).concat(meta.detailLayerIds || []));
  }
  Engine.prototype._floorSvg = function (floor, prefix) {
    var data = root.MobileMapData || {}, id = this._meta.id;
    return configureSvg(this._pristine, {
      floor: floor, prefix: prefix, viewBox: this._info.viewBox, mapId: id,
      layers: this._state.layers, layerIds: this._layerIds, calls: data.calls && data.calls[id], spawns: data.spawns && data.spawns[id]
    });
  };
  Engine.prototype.refreshMapMetadata = function (meta) {
    if (!this._pristine || !this._meta || meta.id !== this._meta.id || this._destroyed) return;
    var next = mapLayerIds(meta), previous = this._layerIds;
    if (next.size === previous.size && Array.from(next).every(function (id) { return previous.has(id); })) return;
    this._layerIds = next;
    this._clearCameraCompositing();
    var self = this;
    this._svgs.forEach(function (old, index) {
      var prefix = liveSvgPrefixes.get(old), svg = self._floorSvg(index ? self._state.rightFloor : self._state.leftFloor, prefix);
      svg.style.transform = old.style.transform;
      old.parentNode.replaceChild(svg, old);
      self._svgs[index] = svg;
      liveSvgPrefixes.set(svg, prefix);
    });
  };
  Engine.prototype._render = function (changedPanes, options) {
    if (!this._pristine || this._destroyed) return;
    var preservePaneCenter = options && options.preservePaneCenter, reusedSvgs = options && options.reusedSvgs;
    this._cancelZoomBurst(); this._cameraGestureActive = false; this._clearCameraCompositing();
    var self = this;
    if (!changedPanes) { this._svgs = []; this._markerLayers = []; }
    if (this._calloutHighlight && (!changedPanes || changedPanes[this._calloutHighlight.pane])) this._clearCalloutHighlight();
    [this.left, this.right].forEach(function (pane, index) {
      if (changedPanes && !changedPanes[index]) return;
      clear(pane);
      if (index === 1 && !self._state.split) {
        self._svgs.length = Math.min(self._svgs.length, 1);
        self._markerLayers.length = Math.min(self._markerLayers.length, 1);
        return;
      }
      var svg = reusedSvgs && reusedSvgs[index];
      if (!svg) {
        // A reused SVG keeps its own references after a swap. Allocate the other
        // namespace when subsequently rebuilding either pane.
        var siblingPrefix = liveSvgPrefixes.get(self._svgs[1 - index]);
        var prefix = siblingPrefix === panePrefixes[index] ? panePrefixes[1 - index] : panePrefixes[index];
        svg = self._floorSvg(index ? self._state.rightFloor : self._state.leftFloor, prefix);
        liveSvgPrefixes.set(svg, prefix);
      }
      pane.appendChild(svg); self._svgs[index] = svg;
      var markers = root.document.createElement('div');
      markers.className = 'map-marker-layer'; markers.setAttribute('aria-hidden', 'true');
      markers.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3;';
      pane.appendChild(markers); self._markerLayers[index] = markers;
    });
    this._configureTactical(changedPanes);
    this._measure(preservePaneCenter); this._buildMarkers(changedPanes); this._apply(); this._emit();
    // The host can settle pane geometry while handling onChange.
    this._remeasureMetrics(); this._apply();
    if (this._frame !== null) root.cancelAnimationFrame(this._frame);
    if (this._transformFrame !== null) { root.cancelAnimationFrame(this._transformFrame); this._transformFrame = null; }
    this._frame = root.requestAnimationFrame(function () { self._frame = null; if (!self._destroyed) { self._measure(preservePaneCenter); self._apply(); self._emit(); } });
  };
  Engine.prototype._configureTactical = function (changedPanes) {
    var config = { mapId: tacticalKey(this._meta.id, this._planId), box: this._info.viewBox, floors: [this._state.leftFloor, this._state.rightFloor], split: this._state.split, panes: [this.left, this.right], changedPanes: changedPanes };
    if (this._drawings) this._drawings.configure(config);
    if (this._annotations) this._annotations.configure(config);
  };
  Engine.prototype.getTacticalPlanId = function () { return this._planId; };
  Engine.prototype.setTacticalPlan = function (planId, saved) {
    if (!this._meta || !this._info || this._destroyed) throw new Error('地图尚未就绪');
    tacticalKey(this._meta.id, planId);
    this._resetGesture(); this._clearCalloutHighlight(); this._calloutAnchor = null;
    if (this._drawings) this._drawings.setMode('off');
    if (this._annotations) this._annotations.setMode(false);
    this._planId = planId || null;
    this._restorePlanMarkers(saved || {});
    this._state.markerMode = false; this._markerUndo = [];
    this._configureTactical(); this._buildMarkers(); this._apply(); this._emit();
  };
  Engine.prototype._loadScript = function (id) {
    if (this._mapLoads[id]) return this._mapLoads[id];
    var self = this;
    var operation = new Promise(function (resolve, reject) {
      var store = root.__R6_OFFLINE__ = root.__R6_OFFLINE__ || { maps: {} };
      store.maps = store.maps || {};
      if (typeof store.maps[id] === 'string') { var cached = store.maps[id]; delete store.maps[id]; resolve(cached); return; }
      var script = root.document.createElement('script'), finished = false;
      var timer = root.setTimeout(function () { finish(new Error('地图读取超时，请重试')); }, 15000);
      function finish(error) {
        if (finished) return;
        finished = true; root.clearTimeout(timer); script.onload = script.onerror = null;
        if (script.parentNode) script.parentNode.removeChild(script);
        var value = store.maps[id]; delete store.maps[id];
        if (error) reject(error); else if (typeof value === 'string') resolve(value); else reject(new Error('地图文件缺失，请重新安装完整包'));
      }
      script.src = 'img/maps/' + encodeURIComponent(id) + '.js';
      script.onload = function () { finish(); };
      script.onerror = function () { finish(new Error('地图文件无法读取，请重试或重新安装')); };
      root.document.head.appendChild(script);
    });
    this._mapLoads[id] = operation.then(function (value) { delete self._mapLoads[id]; return value; }, function (error) { delete self._mapLoads[id]; throw error; });
    return this._mapLoads[id];
  };
  function parseSource(source) {
    var info = inspect(source), doc = new root.DOMParser().parseFromString(source, 'image/svg+xml');
    if (doc.querySelector('parsererror') || !doc.documentElement || doc.documentElement.namespaceURI !== SVG_NS) throw new Error('地图文件格式无效');
    return { info: info, doc: doc };
  }
  async function parseMapVersion(engine, prepared) {
    var meta = prepared.meta;
    var source = prepared.svg === null ? await engine._loadScript(meta.id) : prepared.svg;
    var parsed = parseSource(source);
    if (JSON.stringify(parsed.info.viewBox) !== JSON.stringify(meta.viewBox) ||
        JSON.stringify(parsed.info.floors) !== JSON.stringify(meta.floorIds)) throw new Error('底图文件与版本记录不一致');
    // Validate references on every floor while the current map and native selection are intact.
    var references = parsed.doc.querySelectorAll('[*|href]');
    Array.prototype.forEach.call(references, function (element) {
      Array.prototype.forEach.call(element.attributes, function (attribute) {
        if (attribute.localName === 'href') validateImageHref(attribute.value);
      });
    });
    return parsed;
  }
  // Resolve and parse the exact source before changing the selection or the live panes.
  Engine.prototype.prepareMapVersion = async function (prepared) {
    var meta = prepared.meta, parsed = await parseMapVersion(this, prepared);
    var focus = root.MobileMapFocus && root.MobileMapFocus.resolve ?
      await root.MobileMapFocus.resolve(parsed.doc.documentElement, parsed.info.viewBox, meta, { updated: prepared.origin === 'downloaded' }) : focusPoint(meta);
    return { parsed: parsed, focus: focus };
  };
  Engine.prototype.preparePlanPreview = async function (meta, prepared) {
    if (!meta || !/^[a-z0-9][a-z0-9_-]*$/i.test(meta.id)) throw new Error('地图编号无效');
    var pristine, info;
    if (!prepared && this._pristine && this._meta.id === meta.id) {
      pristine = this._pristine; info = this._info;
    } else {
      var parsed;
      if (prepared) parsed = await parseMapVersion(this, prepared);
      else {
        var updates = root.MobileMapUpdates;
        var source = updates && updates.loadMap ? await updates.loadMap(meta, true) : null;
        parsed = parseSource(source === null ? await this._loadScript(meta.id) : source);
      }
      pristine = parsed.doc.documentElement; info = parsed.info;
    }
    var floors = info.floors.length ? info.floors.slice() : [number(meta.minFloorNumber, 1)];
    var catalog = root.MobileMapData || {}, known = mapLayerIds(meta);
    return {
      floorSvg: function (floor) {
        if (floors.indexOf(floor) < 0) return null;
        return configureSvg(pristine, {
          floor:floor, prefix:'plan-preview-', viewBox:info.viewBox, mapId:meta.id,
          layers:{ labels:true, objectives:true, details:true }, layerIds:known,
          calls:catalog.calls && catalog.calls[meta.id], spawns:catalog.spawns && catalog.spawns[meta.id]
        });
      },
      viewBox:info.viewBox.slice()
    };
  };
  Engine.prototype.currentMapVersion = function () {
    return this._pristine && { parsed: { doc: this._pristine.ownerDocument, info: this._info }, focus: this._autoFocus };
  };
  Engine.prototype.loadMap = async function (meta, savedView, prepared, planId) {
    if (!meta || !/^[a-z0-9][a-z0-9_-]*$/i.test(meta.id)) throw new Error('地图编号无效');
    tacticalKey(meta.id, planId);
    var sequence = ++this._sequence;
    if (this._drawings) { if (this._meta && this._meta.id !== meta.id) this._drawings.endSession(); else this._drawings.setMode('off'); }
    if (this._annotations) { if (this._meta && this._meta.id !== meta.id) this._annotations.endSession().catch(function () {}); else this._annotations.setMode(false); }
    this._resetGesture(); this.onLoading(true, '正在读取' + (meta.nameZh || meta.name || '') + '…');
    try {
      var updates = root.MobileMapUpdates, updateRevision = meta.revision, sourceRevision = updateRevision;
      var parsed, focus;
      if (prepared) {
        parsed = prepared.parsed; focus = prepared.focus;
      } else {
        var source = updates && updates.loadMap ? await updates.loadMap(Object.assign({}, meta)) : null, fromUpdate = source !== null;
        if (source === null) source = await this._loadScript(meta.id);
        if (sequence !== this._sequence || this._destroyed) return null;
        try { parsed = parseSource(source); }
        catch (formatError) {
          if (!fromUpdate || !updates.rejectCached || !updates.rejectCached(meta.id, formatError, updateRevision)) throw formatError;
          source = await this._loadScript(meta.id);
          if (sequence !== this._sequence || this._destroyed) return null;
          parsed = parseSource(source);
          fromUpdate = false;
          sourceRevision = meta.revision;
        }
        focus = root.MobileMapFocus && root.MobileMapFocus.resolve ? await root.MobileMapFocus.resolve(parsed.doc.documentElement, parsed.info.viewBox, meta, { updated: fromUpdate }) : focusPoint(meta);
      }
      var info = parsed.info, doc = parsed.doc;
      if (sequence !== this._sequence || this._destroyed) return null;
      var automaticFocus = Object.assign({}, focus), usingCustomCenter = false, centerError = '';
      if (this._centerSettings && typeof this._centerSettings.get === 'function') {
        try { var customCenter = this._centerSettings.get(meta.id); if (customCenter !== null) { if (!normalizedPoint(customCenter)) throw new Error('已保存的地图中心坐标无效，当前使用自动中心'); focus = { x: customCenter.x, y: customCenter.y, source: 'custom' }; usingCustomCenter = true; } }
        catch (error) { centerError = error && error.message || '地图中心设置无法读取，当前使用自动中心'; }
      }
      if (sequence !== this._sequence || this._destroyed) return null;
      var floors = info.floors.length ? info.floors : [number(meta.minFloorNumber, 1)], defaults = defaultFloors(floors);
      if (!this._meta || this._meta.id !== meta.id) {
        Object.keys(this._tacticalLayers).forEach(function (name) { this._setTacticalLayer(name, true); }, this);
      }
      this._planId = planId || null;
      this._meta = meta; this._layerIds = mapLayerIds(meta); this._loadedRevision = sourceRevision || 0; this._pristine = doc.documentElement; this._info = info; this._floors = floors; this._focus = focus; this._fit = 0;
      this._calloutAnchor = null; this._rightView = null; this._activePane = 0;
      this._autoFocus = automaticFocus; this._customCenter = usingCustomCenter; this._centerSettingsError = centerError; this._centerLoadedSequence = sequence;
      this._markerUndo = [];
      Object.assign(this._state, { mapId: meta.id, leftFloor: defaults.left, rightFloor: defaults.right, split: this._state.split && floors.length > 1, x: 0, y: 0, scale: 1, angle: 0, markers: [], markerMode: false });
      if (!savedView || !this.restoreState(savedView)) {
        this._measure(); this._centerFocus(); this._emit(); this._render();
      }
      this.onLoading(false, '');
      return this.getState();
    } catch (error) {
      if (sequence !== this._sequence || this._destroyed) return null;
      this.onLoading(false, error.message);
      throw error;
    }
  };
  Engine.prototype.setFloors = function (left, right, activePane) {
    if (!this._floors) return;
    left = Number(left); right = Number(right);
    var changed = [this._floors.indexOf(left) >= 0 && left !== this._state.leftFloor,
      this._floors.indexOf(right) >= 0 && right !== this._state.rightFloor];
    if (!changed[0] && !changed[1]) {
      if (activePane !== undefined && this._setActivePane(activePane)) this._emit();
      return;
    }
    // A lifted pen tap still awaiting a double tap belongs to the old view.
    if (this._gesture) this._gesture.flushPenHold();
    var visibleChange = changed[0] || this._state.split && changed[1];
    if (visibleChange) {
      var strokePane = this._drawingStrokePane !== null ? this._drawingStrokePane : this._annotationStrokePane;
      this._cancelZoomBurst(); this._endCameraGesture();
      // Finish input on the old floor before changing its key. The drawing and
      // annotation controllers decide which between-tap drafts belong to it.
      if ((strokePane === null || changed[strokePane]) && this._gesture) this._gesture.reset(true);
    }
    if (activePane !== undefined) this._setActivePane(activePane);
    if (changed[0]) this._state.leftFloor = left;
    if (changed[1]) this._state.rightFloor = right;
    this._changingFloors = true;
    try {
      this._emit();
      if (visibleChange) this._render(changed);
    } finally { this._changingFloors = false; }
  };
  Engine.prototype.setSplit = function (value) {
    if (this._destroyed) return;
    var next = !!value && !!this._floors && this._floors.length > 1;
    if (next === this._state.split) return;
    this._resetGesture();
    var anchor = this._calloutAnchor, state = this._state, keepCallout = !!this._rightView;
    if (!keepCallout && anchor && (anchor.floor === state.leftFloor || state.split && anchor.floor === state.rightFloor)) {
      // Use the searched room while it is still centered, even after its highlight fades.
      var offset = projectMarker(anchor, this._info.viewBox, { width: 0, height: 0 }, state, this._fit);
      keepCallout = Math.hypot(offset.x, offset.y) < .5;
    }
    this._state.split = next;
    this._rightView = null; this._activePane = 0;
    this._emit();
    this._render([!this._svgs[0], true], { preservePaneCenter: keepCallout });
  };
  Engine.prototype.setViewLinked = function (linked) {
    if (!this._state.split || !this._info || this._destroyed || !!linked === !this._rightView) return;
    // Finish input before switching the camera behind an active pointer.
    this._resetGesture();
    if (linked) {
      if (this._activePane === 1) Object.assign(this._state, this._rightView);
      this._rightView = null;
    } else this._rightView = transform(this._state);
    this._apply(); this._emit();
  };
  Engine.prototype.swapFloors = function () {
    if (!this._state.split) return;
    var reused = this._svgs[0] && this._svgs[1] ? [this._svgs[1], this._svgs[0]] : null;
    this._resetGesture();
    this._setActivePane(1 - this._activePane);
    if (this._rightView) {
      var primary = transform(this._state);
      Object.assign(this._state, this._rightView);
      this._rightView = primary;
    }
    if (this._drawings && this._drawings.swap) this._drawings.swap();
    var floor = this._state.leftFloor; this._state.leftFloor = this._state.rightFloor; this._state.rightFloor = floor;
    this._emit(); this._render(null, { reusedSvgs: reused });
  };
  Engine.prototype.setLayers = function (value) {
    value = value || {};
    var layers = this._state.layers;
    var changed = Object.keys(value).filter(function (name) {
      if (!['labels','objectives','details'].includes(name) && !(name.startsWith('item-') && this._layerIds && this._layerIds.has(name.slice(5)))) return false;
      return typeof value[name] === 'boolean' && value[name] !== layers[name];
    }, this);
    if (!changed.length) return;
    changed.forEach(function (name) { layers[name] = value[name]; });
    this._svgs.forEach(function (svg) {
      var controls = layerControls.get(svg);
      if (!controls) return;
      Object.keys(controls).forEach(function (group) {
        controls[group].forEach(function (row) {
          if (changed.includes(group) || changed.includes('item-' + row.type)) showLayer(row.element, visibleMapLayer(layers, group, row.type));
        });
      });
    });
    this._emit();
  };
  Engine.prototype._setTacticalLayer = function (name, visible) {
    if (this._tacticalLayers[name] === visible) return;
    this._tacticalLayers[name] = visible;
    this._surface.classList.toggle('r6-hide-' + name, !visible);
  };
  Engine.prototype.setTacticalLayerVisible = function (name, visible) {
    if (!Object.prototype.hasOwnProperty.call(this._tacticalLayers, name) || typeof visible !== 'boolean' || this._destroyed) return false;
    if (this._tacticalLayers[name] === visible) return true;
    if (!visible && name === 'drawings' && this._drawings) {
      var drawing = this._drawings.summary();
      if (drawing.shapePending || this._drawingStrokePane !== null) {
        this.onNotice('请先完成或取消当前笔迹，再隐藏笔迹'); return false;
      }
      if (drawing.mode !== 'off') this.setDrawingMode('off');
    }
    if (!visible && name === 'annotations' && this._annotations) {
      var icons = this._annotations.summary();
      if (icons.pendingStructure || icons.propertyPreview || this._annotationStrokePane !== null) {
        this.onNotice('请先完成图标编辑，再隐藏图标'); return false;
      }
      if (icons.mode !== 'off') this.setAnnotationMode(false);
    }
    if (!visible && name === 'markers' && this._state.markerMode) this.setMarkerMode(false);
    this._setTacticalLayer(name, visible);
    this._emit(); return true;
  };
  Engine.prototype.setMarkerMode = function (value) {
    if (value) this._setTacticalLayer('markers', true);
    this._resetGesture(); if (value && this._drawings) this._drawings.setMode('off'); if (value && this._annotations) this._annotations.setMode(false); this._state.markerMode = !!value; this._emit();
  };
  Engine.prototype.setDrawingMode = function (value) { this._penEraserRestore = null; this._resetGesture(); if (value !== 'off') { this._setTacticalLayer('drawings', true); this._state.markerMode = false; if (this._annotations) this._annotations.setMode(false); } if (this._drawings) this._drawings.setMode(value); else this._emit(); };
  Engine.prototype.setDrawingColor = function (value) { this._resetGesture(); if (this._drawings) this._drawings.setColor(value); };
  Engine.prototype.setDrawingWidth = function (value) { this._resetGesture(); if (this._drawings) this._drawings.setWidth(Number(value)); };
  Engine.prototype.setDrawingShape = function (value) { this._resetGesture(); if (this._drawings && this._drawings.setShape) this._drawings.setShape(value); };
  Engine.prototype.cancelDrawingShape = function () { this._resetGesture(); if (this._drawings && this._drawings.cancelShape) this._drawings.cancelShape(); };
  Engine.prototype.setDrawingPane = function (value) { this._resetGesture(); this._setActivePane(Number(value)); if (this._drawings) this._drawings.setPane(value); else this._emit(); };
  Engine.prototype.undoDrawing = function () { this._resetGesture(); if (this._drawings) this._drawings.undo(); };
  Engine.prototype.redoDrawing = function () { this._resetGesture(); if (this._drawings) this._drawings.redo(); };
  Engine.prototype.clearDrawing = function () { this._resetGesture(); if (this._drawings) this._drawings.clear(); };
  Engine.prototype.flushDrawings = function () { return this._drawings ? this._drawings.flush() : Promise.resolve(); };
  Engine.prototype.endDrawingSession = function () { this._resetGesture(); return this._drawings ? this._drawings.endSession() : Promise.resolve(); };
  Engine.prototype.setAnnotationMode = function (value) { this._resetGesture(); if (value) { this._setTacticalLayer('annotations', true); this._state.markerMode = false; if (this._drawings) this._drawings.setMode('off'); } if (this._annotations) this._annotations.setMode(!!value); };
  Engine.prototype.refreshAnnotationCatalog = function () {
    if (this._destroyed || !this._info) return;
    if (this._annotations) this._annotations.refreshCatalog();
    this._apply(); this._emit();
  };
  Engine.prototype.chooseAnnotation = function (id, options) { this._resetGesture(); this._setTacticalLayer('annotations', true); this._state.markerMode = false; if (this._drawings) this._drawings.setMode('off'); return this._annotations ? this._annotations.choose(id, options) : false; };
  Engine.prototype.setAnnotationSize = function (value) { if (this._annotations) this._annotations.setSize(value); };
  Engine.prototype.setAnnotationSizePixels = function (value) { return this._annotations ? this._annotations.setSizePixels(value) : false; };
  Engine.prototype.setAnnotationPlacementSizePixels = function (value) { return this._annotations && this._annotations.setPlacementSizePixels ? this._annotations.setPlacementSizePixels(value) : false; };
  Engine.prototype.setAnnotationGlobalDefaultSizePixels = function (value) { return this._annotations && this._annotations.setGlobalDefaultSizePixels ? this._annotations.setGlobalDefaultSizePixels(value) : false; };
  Engine.prototype.setAnnotationOwner = function (value) { if (this._annotations) this._annotations.setOwner(value); };
  Engine.prototype.setAnnotationContinuous = function (value) { if (this._annotations) this._annotations.setContinuous(value); };
  Engine.prototype.setAnnotationPane = function (value) { this._resetGesture(); this._setActivePane(Number(value)); if (this._annotations) this._annotations.setPane(value); else this._emit(); };
  Engine.prototype.updateAnnotation = function (patch) { this._resetGesture(); return this._annotations ? this._annotations.update(patch) : false; };
  Engine.prototype.previewAnnotation = function (patch, ownerColor) { this._resetGesture(); return this._annotations && this._annotations.previewUpdate ? this._annotations.previewUpdate(patch, ownerColor) : false; };
  Engine.prototype.cancelAnnotationPreview = function () { return this._annotations && this._annotations.cancelPreview ? this._annotations.cancelPreview() : false; };
  Engine.prototype.commitAnnotationPreview = function () { this._resetGesture(); return this._annotations && this._annotations.commitPreview ? this._annotations.commitPreview() : false; };
  Engine.prototype.deleteAnnotation = function () { this._resetGesture(); if (this._annotations) this._annotations.remove(); };
  Engine.prototype.undoAnnotation = function () { this._resetGesture(); if (this._annotations) this._annotations.undo(); };
  Engine.prototype.redoAnnotation = function () { this._resetGesture(); if (this._annotations) this._annotations.redo(); };
  Engine.prototype.clearAnnotations = function () { this._resetGesture(); if (this._annotations) this._annotations.clear(); };
  Engine.prototype.setAnnotationOwnerColor = function (owner, color) { if (this._annotations) this._annotations.setOwnerColor(owner, color); };
  Engine.prototype.flushAnnotations = function () { return this._annotations ? this._annotations.flush() : Promise.resolve(); };
  Engine.prototype.getPendingSaves = function () {
    return (this._annotations && this._annotations.pendingSaves ? this._annotations.pendingSaves() : []).concat(this._drawings && this._drawings.pendingSaves ? this._drawings.pendingSaves() : []);
  };
  Engine.prototype.retryPendingSaves = async function () {
    await Promise.allSettled([this.flushAnnotations(), this.flushDrawings()]);
    if (this.getPendingSaves().length) throw new Error('部分修改仍未保存，请检查手机存储后重试');
  };
  Engine.prototype.endAnnotationSession = function () { this._resetGesture(); return this._annotations ? this._annotations.endSession() : Promise.resolve(); };
  Engine.prototype.getAnnotationFloorSnapshot = function (floor) { if (!this._floors || this._floors.indexOf(Number(floor)) < 0) return Promise.reject(new Error('导出楼层不存在')); return this._annotations ? this._annotations.snapshot(Number(floor)).then(function (value) { value.mapId = value.mapId && value.mapId.split('~')[0]; return value; }) : Promise.resolve({ version: 1, mapId: this._meta.id, floor: Number(floor), records: [], ownerColors: {}, coordinateSpace: this._info.viewBox.slice() }); };
  Engine.prototype.getDrawingFloorSnapshot = function (floor) { if (!this._floors || this._floors.indexOf(Number(floor)) < 0) return Promise.reject(new Error('导出楼层不存在')); return this._drawings ? this._drawings.snapshot(Number(floor)).then(function (value) { value.mapId = value.mapId && value.mapId.split('~')[0]; return value; }) : Promise.resolve({ version: 2, strokes: [] }); };
  Engine.prototype.refreshCallouts = function (mapId) {
    if (!this._meta || mapId && mapId !== this._meta.id) return;
    var id = this._meta.id, source = this._pristine, known = this._layerIds;
    this._svgs.forEach(function (svg) { (renderedLabels.get(svg) || []).forEach(function (record) { paintLabel(record, id, null, source, known); }); });
  };
  Engine.prototype.getMapCallouts = function () {
    if (!this._pristine || !this._meta) return { mapId: null, labels: [] };
    var entries = new Map(), mapId = this._meta.id, data = root.MobileMapData || {}, source = this._pristine;
    var known = this._layerIds;
    eachLabelLayer(source, known, function (layer, group) {
      if (calloutFloor(layer, source) === undefined) return;
      eachLabel(layer, group, known, function (record) {
        if (record.group === 'spawns' && /^[A-D\d]$/i.test(record.name)) return;
        var id = labelIdentity(record);
        var label = describeLabel(record, mapId, data[record.group] && data[record.group][mapId], source, known);
        var previous = entries.get(id);
        if (!previous || previous.translation === previous.name || previous.partial && !label.partial && label.translation !== record.name) entries.set(id, label);
      });
    });
    return { mapId: this._meta.id, labels: Array.from(entries.values()) };
  };
  Engine.prototype.getCalloutLocations = function () {
    if (this._destroyed || !this._pristine || !this._meta) return [];
    var self = this, mapId = this._meta.id, source = this._pristine, locations = [], occurrences = new Map();
    var data = root.MobileMapData || {};
    function keyFor(row) { return (row.shared ? 'shared' : row.floor) + '\n' + (row.layerId || '') + '\n' + row.key; }
    var known = this._layerIds;
    eachLabelLayer(source, known, function (layer, group) {
      var ownerFloor = calloutFloor(layer, source);
      if (ownerFloor === undefined) return;
      var shared = ownerFloor === null;
      var floor = shared ? self._state.leftFloor : ownerFloor;
      if (self._floors.indexOf(floor) < 0) return;
      eachLabel(layer, group, known, function (record) {
        if (group === 'spawns' && /^[A-D\d]$/i.test(record.name)) return;
        var label = describeLabel(record, mapId, data[group] && data[group][mapId], source, known);
        var key = labelIdentity(record);
        var row = { mapId: mapId, generation: self._sequence, floor: floor, shared: shared, group: group, key: key,
          layerId: layer.id, name: label.name, translation: label.translation };
        var floorKey = keyFor(row);
        row.occurrence = occurrences.get(floorKey) || 0;
        occurrences.set(floorKey, row.occurrence + 1);
        locations.push(row);
      });
    });
    locations.forEach(function (row) { row.count = occurrences.get(keyFor(row)); });
    return locations;
  };
  Engine.prototype._clearCalloutHighlight = function () {
    var highlight = this._calloutHighlight;
    if (!highlight) return;
    root.clearTimeout(highlight.timer);
    highlight.element.remove();
    this._calloutHighlight = null;
  };
  Engine.prototype._positionCalloutHighlight = function () {
    var highlight = this._calloutHighlight;
    if (!highlight.element.isConnected) { this._clearCalloutHighlight(); return; }
    var rect = this._paneRect(highlight.pane);
    if (!rect) return;
    var point = projectMarker(highlight.point, this._info.viewBox, rect, this._camera(highlight.pane), this._fit);
    highlight.element.style.left = point.x + 'px';
    highlight.element.style.top = point.y + 'px';
  };
  Engine.prototype.locateCallout = function (location) {
    if (this._destroyed || !location || !this._meta || location.mapId !== this._meta.id || location.generation !== this._sequence
        || !this._floors.includes(location.floor)) return false;
    var floor = location.shared ? this._state.leftFloor : location.floor;
    var paneIndex = this._state.split && this._state.leftFloor !== floor && this._state.rightFloor === floor ? 1 : 0;
    if (paneIndex === 0 && this._state.leftFloor !== floor) this.setFloors(floor, this._state.rightFloor);
    var matches = (renderedLabels.get(this._svgs[paneIndex]) || []).filter(function (record) {
      return (!location.layerId || record.layerId === location.layerId) && labelIdentity(record) === location.key;
    });
    var record = matches[location.occurrence];
    if (!record) return false;
    var hidden = [], bounds;
    try {
      for (var layer = record.layer; layer && layer !== this._svgs[paneIndex]; layer = layer.parentElement) {
        if (layer.style.display !== 'none') continue;
        hidden.push({ layer: layer, visibility: layer.style.visibility });
        layer.style.visibility = 'hidden'; layer.style.display = 'inline';
      }
      var first = record.nodes[0], labelNode = record.group === 'spawns' && record.nodes.length === 1 ? first : first.closest('text') || first;
      bounds = labelNode.getBoundingClientRect();
    } finally {
      hidden.forEach(function (entry) { entry.layer.style.display = 'none'; entry.layer.style.visibility = entry.visibility; });
    }
    var pane = paneIndex ? this.right : this.left, screen = pane.getBoundingClientRect();
    var state = this._camera(paneIndex), scale = this._fit * state.scale;
    if (!(bounds.width > 0 && bounds.height > 0 && screen.width > 0 && screen.height > 0 && scale > 0)) return false;
    this.panBy(screen.left + (screen.width - bounds.width) / 2 - bounds.left, screen.top + (screen.height - bounds.height) / 2 - bounds.top, paneIndex);
    this._clearCalloutHighlight();
    var highlight = root.document.createElement('span');
    highlight.className = 'callout-location-highlight';
    highlight.setAttribute('aria-hidden', 'true');
    pane.appendChild(highlight);
    var self = this, box = this._info.viewBox, radians = state.angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    var currentScale = this._fit * state.scale;
    this._calloutAnchor = {
      floor: floor,
      x: box[0] + box[2] / 2 - (state.x * c + state.y * s) / currentScale,
      y: box[1] + box[3] / 2 - (-state.x * s + state.y * c) / currentScale
    };
    this._calloutHighlight = {
      element: highlight, pane: paneIndex, point: this._calloutAnchor,
      timer: root.setTimeout(function () { self._clearCalloutHighlight(); }, 2000)
    };
    this._positionCalloutHighlight();
    return true;
  };
  Engine.prototype.configureFloorSvg = function (floor) {
    if (!this._pristine || !this._floors || this._floors.indexOf(Number(floor)) < 0) throw new Error('导出楼层不存在');
    var svg = this._floorSvg(Number(floor), 'export-');
    svg.removeAttribute('style'); svg.removeAttribute('class'); svg.removeAttribute('aria-hidden'); return svg;
  };
  Engine.prototype.clearMarkers = function () {
    this._resetGesture(); if (this._state.markers.length) this._rememberMarkers(); this._state.markers = []; this._buildMarkers(); this._emit();
  };
  Engine.prototype.getMarkerCapacity = function () { return { count:this._state.markers.length, limit:MARKER_LIMIT, remaining:Math.max(0,MARKER_LIMIT-this._state.markers.length) }; };
  Engine.prototype._rememberMarkers = function () { this._markerUndo.push(this._state.markers.map(function (item) { return Object.assign({}, item); })); if (this._markerUndo.length > 24) this._markerUndo.shift(); };
  Engine.prototype.undoMarkers = function () { this._resetGesture(); if (!this._markerUndo.length) return false; this._state.markers = this._markerUndo.pop(); this._buildMarkers(); this._emit(); return true; };
  Engine.prototype.endMarkerSession = function () { this._markerUndo = []; this._emit(); };
  Engine.prototype.toggleMarkerAt = function (clientX, clientY, target) {
    if (this._destroyed || !this._info || !this._meta || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    var rightTarget = target && (this.right === target || this.right.contains(target) || this.right.parentElement === target);
    var paneIndex = rightTarget && this._state.split ? 1 : 0, rect = this._paneRect(paneIndex) || rectOf((paneIndex ? this.right : this.left).getBoundingClientRect());
    if (rect.width <= 0 || rect.height <= 0 || clientX < rect.left || clientX > rect.left + rect.width || clientY < rect.top || clientY > rect.top + rect.height) return null;
    var local = { x: clientX - rect.left, y: clientY - rect.top }, nearest = -1, distance = 22;
    this._state.markers.forEach(function (marker, index) {
      var point = projectMarker(marker, this._info.viewBox, rect, this._camera(paneIndex), this._fit), length = Math.hypot(local.x - point.x, local.y - point.y);
      if (length <= distance) { nearest = index; distance = length; }
    }, this);
    var result;
    if (nearest >= 0) {
      this._rememberMarkers();
      result = { action: 'removed', marker: Object.assign({}, this._state.markers[nearest]) };
      this._state.markers.splice(nearest, 1);
    } else {
      var box = this._info.viewBox, state = this._camera(paneIndex), scale = this._fit * state.scale;
      if (!(scale > 0)) return null;
      var radians = state.angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
      var dx = local.x - rect.width / 2 - state.x, dy = local.y - rect.height / 2 - state.y;
      var x = box[0] + box[2] / 2 + (dx * c + dy * s) / scale, y = box[1] + box[3] / 2 + (-dx * s + dy * c) / scale;
      var epsilon = Math.max(box[2], box[3]) * 1e-9;
      if (x < box[0] - epsilon || x > box[0] + box[2] + epsilon || y < box[1] - epsilon || y > box[1] + box[3] + epsilon) return null;
      if (this._state.markers.length >= MARKER_LIMIT) { this.onNotice('红点已达' + MARKER_LIMIT + '个上限；可删除旧点，或先备份再清空。'); return null; }
      var id;
      do { id = 'm' + (++this._markerSequence); } while (this._state.markers.some(function (marker) { return marker.id === id; }));
      var marker = { id: id, x: Math.min(box[0] + box[2], Math.max(box[0], x)), y: Math.min(box[1] + box[3], Math.max(box[1], y)) };
      this._rememberMarkers(); this._state.markers.push(marker); result = { action: 'added', marker: Object.assign({}, marker) };
    }
    this._buildMarkers(); this._emit(); return result;
  };
  Engine.prototype.panBy = function (dx, dy, paneIndex) {
    if (this._destroyed) return false;
    this._resetGesture();
    if (paneIndex !== undefined) this._setActivePane(paneIndex);
    var camera = this._camera(this._activePane);
    camera.x += Number(dx) || 0; camera.y += Number(dy) || 0;
    this._apply(); this._emit(); return true;
  };
  Engine.prototype.fit = function () {
    this._resetGesture();
    var camera = this._camera(this._activePane);
    Object.assign(camera, { scale: 1, angle: 0 }); this._measure();
    camera.x = 0; camera.y = 0; this._apply(); this._emit();
  };
  Engine.prototype.recenter = function () {
    if (!this._info || this._destroyed) return;
    this._resetGesture(); this._measure(); this._centerFocus(this._camera(this._activePane)); this._apply(); this._emit();
  };
  Engine.prototype.zoom = function (factor) {
    this._resetGesture(true);
    var camera = this._camera(this._activePane), nextScale = transform({ scale: camera.scale * number(factor, 1) }).scale;
    var ratio = nextScale / camera.scale;
    if (nextScale !== camera.scale) this._extendZoomBurst();
    // Toolbar zoom keeps the map point under the active pane's center.
    camera.x *= ratio; camera.y *= ratio; camera.scale = nextScale;
    this._apply(); this._emit();
  };
  Engine.prototype.setAngle = function (degrees) {
    this._resetGesture();
    var camera = this._camera(this._activePane), before = this._focusOffset(camera, this._fit);
    camera.angle = angle(degrees);
    var after = this._focusOffset(camera, this._fit);
    camera.x += before.x - after.x; camera.y += before.y - after.y;
    this._apply(); this._emit();
  };
  Engine.prototype.getState = function () {
    var state = Object.assign({}, this._state); state.layers = Object.assign({}, state.layers);
    state.activePane = this._activePane; state.activeAngle = this._camera(this._activePane).angle; state.viewLinked = !this._rightView;
    state.tacticalLayers = Object.assign({}, this._tacticalLayers);
    if (this._planId) state.planId = this._planId;
    state.sourceGeneration = this._sequence; state.canUndoMarkers = this._markerUndo.length > 0;
    state.drawing = this._drawings ? this._drawings.summary() : { mode: 'off', color: '#ff4d5d', width: 4, pane: 0, canUndo: false, canRedo: false, count: 0, ready: false, error: '画笔组件未载入' };
    state.annotations = this._annotations ? this._annotations.summary() : { mode: 'off', itemId: '', owner: null, size: 'medium', sizePixels: 0, sizeRatio: 28 / 1280, placementSizePixels: 0, placementSizeRatio: 28 / 1280, pane: 0, continuous: false, selectedRecord: null, canUndo: false, canRedo: false, count: 0, ready: false, error: '标注组件未载入', ownerColors: {} };
    state.markers = this._state.markers.map(function (marker) { return Object.assign({}, marker); });
    if (this._info) {
      state.coordinateSpace = this._info.viewBox.slice();
      state.centerPoint = [this._info.viewBox[0] + this._focus.x * this._info.viewBox[2], this._info.viewBox[1] + this._focus.y * this._info.viewBox[3]];
      state.centerSource = this._focus.source;
    }
    state.availableFloors = this._floors ? this._floors.slice() : [];
    return state;
  };
  Engine.prototype.getSavedView = function () {
    var view = this.getState(), ref = this._markerReference;
    delete view.activePane; delete view.activeAngle; delete view.viewLinked; delete view.planId;
    // Keep the source points for unedited markers. Repeatedly projecting rounded
    // results between maps would otherwise change their saved coordinates.
    if (ref && ref.mapId === view.mapId && sameMarkers(restoreMarkers(ref.markers, ref.coordinateSpace, view.coordinateSpace), view.markers)) {
      view.markerReference = { coordinateSpace: ref.coordinateSpace.slice(), markers: ref.markers.map(function (m) { return Object.assign({}, m); }) };
    }
    return view;
  };
  Engine.prototype._restorePlanMarkers = function (saved) {
    var source = savedMarkerSource(saved, coordinateBox(this._meta.builtinViewBox) || this._info.viewBox);
    var oldBox = source.coordinateSpace, points = source.markers;
    this._markerReference = points.length && oldBox.some(function (n, i) { return n !== this._info.viewBox[i]; }, this)
      ? { mapId: this._meta.id, coordinateSpace: oldBox.slice(), markers: points } : null;
    this._state.markers = markerList(restoreMarkers(points, oldBox, this._info.viewBox), this._info.viewBox);
  };
  Engine.prototype.restoreState = function (saved) {
    if (!saved || !this._meta || saved.mapId && saved.mapId !== this._meta.id) return false;
    this._calloutAnchor = null;
    this._resetGesture(); this._markerUndo = []; this._rightView = null; this._activePane = 0;
    // Startup can restore a saved camera while orientation is still settling.
    // That explicit view wins over a layout token captured before map loading.
    if (this._layoutChange) this._layoutChange.restoredSource = this._pristine;
    Object.assign(this._state, transform(saved));
    this._restorePlanMarkers(saved);
    if (this._floors.indexOf(Number(saved.leftFloor)) >= 0) this._state.leftFloor = Number(saved.leftFloor);
    if (this._floors.indexOf(Number(saved.rightFloor)) >= 0) this._state.rightFloor = Number(saved.rightFloor);
    if (typeof saved.split === 'boolean') this._state.split = saved.split && this._floors.length > 1;
    Object.keys(this._state.layers).forEach(function (key) { if (key.startsWith('item-')) delete this._state.layers[key]; }, this);
    if (saved.layers) Object.keys(saved.layers).forEach(function (key) {
      if (key.startsWith('item-') && this._layerIds.has(key.slice(5)) && typeof saved.layers[key] === 'boolean') this._state.layers[key] = saved.layers[key];
    }, this);
    ['labels', 'objectives', 'details'].forEach(function (key) { if (saved.layers && typeof saved.layers[key] === 'boolean') this._state.layers[key] = saved.layers[key]; }, this);
    // Saved offsets already describe this view. Do not apply a layout-change
    // compensation from the previous view while restoring them.
    this._fit = 0;
    this._emit(); this._render(); return true;
  };
  // Backup UI uses these public methods; storage ownership stays in each core.
  Engine.prototype.savedMarkersForSpace = function (view, box) {
    if (!sameMarkers(markerList(view.markers, coordinateBox(view.coordinateSpace) || box), view.markers)) {
      throw new Error('本机保存的红点无效，请核对该地图后重新备份');
    }
    var source = savedMarkerSource(view, box);
    return restoreMarkers(source.markers, source.coordinateSpace, box);
  };
  Engine.prototype.getFloorMarkup = function (mapId, floor) {
    return Promise.all([
      this._drawings ? this._drawings.hasFloorContent(mapId, floor).catch(function () { return false; }) : false,
      this._annotations ? this._annotations.hasFloorContent(mapId, floor).catch(function () { return false; }) : false
    ]);
  };
  Engine.prototype.getStoredTacticalFloors = async function (id, planId) {
    id = tacticalKey(id, planId);
    if (!/^[a-z0-9][a-z0-9_-]{0,63}(?:~[a-f0-9]{32})?$/.test(id)) throw new Error('备份地图编号无效');
    // Older injected stores expose only get/put. Probe the supported floor range there.
    async function probe(store, groups) {
      var keys = [];
      for (var floor = -10; floor <= 30; floor++) {
        groups.forEach(function (group) { keys.push(id + '|' + group + '|' + floor); });
      }
      var values = await Promise.all(keys.map(function (key) { return store.get(key); }));
      return keys.filter(function (_, index) { return values[index] != null; });
    }
    var keys = await Promise.all([this._drawings.recordedFloorKeys(id, probe), this._annotations.recordedFloorKeys(id, probe)]);
    var found = new Set();
    keys.forEach(function (group, index) {
      group.forEach(function (key) {
        if (typeof key !== 'string') return;
        var parts = key.split('|');
        if (parts.length !== 3 || parts[0] !== id) return;
        if (parts[1] !== 'floor' && (index !== 0 || parts[1] !== '0' && parts[1] !== '1')) return;
        var floor = Number(parts[2]);
        if (Number.isInteger(floor) && floor >= -10 && floor <= 30 && String(floor) === parts[2]) found.add(floor);
      });
    });
    return Array.from(found).sort(function (a, b) { return a - b; });
  };
  Engine.prototype.exportTacticalMap = async function (meta, checkExport, planId, requestedFloors) {
    if (!meta || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(meta.id)) throw new Error('备份地图编号无效');
    if (!this._drawings || !this._drawings.exportBackup || !this._annotations || !this._annotations.exportBackup) throw new Error('战术备份组件尚未就绪');
    var current = this._meta && this._meta.id === meta.id, sequence = this._sequence;
    var floors = current && this._floors ? this._floors.slice() : (meta.floors || []).map(function (floor) { return Number(floor.id); });
    var box = current && this._info ? this._info.viewBox.slice() : meta.viewBox || meta.builtinViewBox;
    var revision = current ? this._loadedRevision : meta.revision;
    var key = tacticalKey(meta.id, planId), active = current && this._planId === (planId || null);
    var recorded = await this.getStoredTacticalFloors(meta.id, planId);
    if (checkExport) checkExport();
    floors = Array.from(new Set(floors.concat(meta.backupFloorIds || [], recorded, requestedFloors || [])));
    if (!floors.length || floors.some(function (floor) { return !Number.isInteger(floor); })) throw new Error('备份地图楼层无效');
    this._resetGesture();
    var values = await Promise.all([this._drawings.exportBackup(key, floors, checkExport), this._annotations.exportBackup(key, floors, checkExport)]);
    if (checkExport) checkExport();
    if (current && (this._sequence !== sequence || !this._meta || this._meta.id !== meta.id || active && this._planId !== (planId || null))) throw new Error('地图来源已变化，请重新备份');
    return { id: meta.id, name: meta.nameZh || meta.name || meta.id, revision: revision || 0, coordinateSpace: box && box.slice(), floors: floors, markers: active ? this.getState().markers : null, drawings: values[0], annotations: values[1] };
  };
  Engine.prototype.importTacticalMap = async function (meta, value, erase) {
    if (!meta || !value || meta.id !== value.id || !this._drawings || !this._drawings.importBackup || !this._annotations || !this._annotations.importBackup) throw new Error('恢复地图资料无效');
    this._resetGesture();
    var planId = value.planId || null, key = tacticalKey(meta.id, planId);
    if (erase && !planId) throw new Error('默认方案不能删除');
    await this._drawings.importBackup(key, value.drawings, erase);
    await this._annotations.importBackup(key, value.annotations, erase);
    if (erase) return;
    if (this._meta && this._meta.id === meta.id && this._planId === planId && this._info) {
      this._state.markers = restoreMarkers(value.markers, value.coordinateSpace, this._info.viewBox);
      this._state.markerMode = false; this._markerUndo = []; this._buildMarkers(); this._emit();
    }
  };
  Engine.prototype.destroy = function () {
    if (this._destroyed) return;
    this._cancelZoomBurst(); this._cameraGestureActive = false; this._clearCameraCompositing();
    this._destroyed = true; this._sequence++; this._layoutChange = null; this._penEraserRestore = null;
    if (this._frame !== null) root.cancelAnimationFrame(this._frame);
    if (this._transformFrame !== null) { root.cancelAnimationFrame(this._transformFrame); this._transformFrame = null; }
    if (this._observer) this._observer.disconnect();
    if (this._gesture && this._gesture.destroy) this._gesture.destroy();
    if (this._drawings) this._drawings.destroy();
    if (this._annotations) this._annotations.destroy();
    this._surface.removeEventListener('pointercancel', this._releaseCompositorHint);
    this._surface.removeEventListener('lostpointercapture', this._releaseCompositorHint);
    root.removeEventListener('blur', this._leaveCompositorGesture);
    root.removeEventListener('pagehide', this._leaveCompositorGesture);
    if (this._compositorDocument) this._compositorDocument.removeEventListener('visibilitychange', this._compositorVisibility);
    this._compositorDocument = null;
    root.removeEventListener('resize', this._resize);
    this._clearCalloutHighlight();
    clear(this.left); clear(this.right); this._pristine = this._info = this._meta = null; this._svgs = []; this._markerLayers = []; this._state.markers = [];
    this._metrics = null;
  };
  var helpers = { angle: angle, transform: transform, inspect: inspect, fitScale: fitScale, defaultFloors: defaultFloors, configureSvg: configureSvg, lookup: lookup };
  if (typeof module !== 'undefined' && module.exports) module.exports = { Engine: Engine, helpers: helpers };
  else { root.MobileMapEngine = Engine; root.MobileMapEngineTools = helpers; }
})(typeof window !== 'undefined' ? window : globalThis);
