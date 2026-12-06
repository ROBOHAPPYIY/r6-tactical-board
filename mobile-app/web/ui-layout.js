(function (host) {
  'use strict';

  // Layout owns presentation only. The original controls keep their listeners,
  // and the engine owns camera/state changes through its public layout API.
  function create(options) {
    options = options || {};
    var root = options.root || host.document.getElementById('app');
    if (!root) throw new Error('地图布局容器不存在');
    var doc = root.ownerDocument, engine = options.engine, disposed = false;
    var portrait = false, initialized = false, state = {}, nativeValue = null;
    var nativeSequence = -1, settleTimer = 0, animationTimer = 0, focusTimer = 0, pointerReleaseTimer = 0, frame = 0;
    var layoutToken = null, layoutPending = false, layoutChanged = false;
    var lastRenderKey = '', lastGeometryKey = '', footerHeight = 0, keyboardHold = false, keyboardHeight = 0;
    var queuedOrientation = false, applyingOrientation = false;
    var rendering = false, deferredState = null, observerFrame = 0, observerDirty = false;
    var mapPointers = new Set(), annotationToolsDeferred = false;
    var listeners = [], origins = [], observer = null;
    var byId = function (id) { return doc.getElementById(id); };
    var nav = byId('portrait-nav'), more = byId('portrait-more-panel');
    var moreButton = byId('portrait-more-button'), moreActions = byId('portrait-more-actions');
    var browse = byId('portrait-browse'), footer = byId('bottombar');
    var raf = host.requestAnimationFrame ? host.requestAnimationFrame.bind(host) : function (fn) { return host.setTimeout(fn, 16); };
    var cancelRaf = host.cancelAnimationFrame ? host.cancelAnimationFrame.bind(host) : host.clearTimeout.bind(host);
    var media = typeof host.matchMedia === 'function' ? host.matchMedia('(orientation: portrait)') : null;
    var reducedMotion = typeof host.matchMedia === 'function' ? host.matchMedia('(prefers-reduced-motion: reduce)') : null;
    root.classList.toggle('android-webview', !!host.NativeAppSettings);
    var previousLayout = root.getAttribute('data-layout');
    var orientationMode = ['landscape','portrait'].indexOf(options.orientationMode) >= 0 ? options.orientationMode : 'auto';

    function listen(target, event, listener, capture) {
      if (!target || !target.addEventListener) return;
      target.addEventListener(event, listener, !!capture);
      listeners.push(function () { target.removeEventListener(event, listener, !!capture); });
    }
    function validOrientation(value) { return value === 'portrait' || value === 'landscape'; }
    function receiveNative(value) {
      if (!value || !validOrientation(value.orientation)) return false;
      var sequence = Number(value.sequence);
      if (!Number.isFinite(sequence) || sequence < 0 || sequence <= nativeSequence) return false;
      nativeSequence = sequence;
      nativeValue = { orientation: value.orientation, sequence: sequence };
      return true;
    }
    function editableFocused() {
      var active = doc.activeElement;
      return !!(active && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName)));
    }
    function releaseKeyboardIfRecovered() {
      if (editableFocused()) return;
      var height = host.visualViewport ? host.visualViewport.height : host.innerHeight;
      if (!keyboardHeight || height >= keyboardHeight * 0.85) { keyboardHold = false; keyboardHeight = 0; }
    }
    function orientation() {
      if (orientationMode !== 'auto') return orientationMode;
      if (nativeValue) return nativeValue.orientation;
      var screenType = host.screen && host.screen.orientation && host.screen.orientation.type;
      if (/^portrait/.test(screenType || '')) return 'portrait';
      if (/^landscape/.test(screenType || '')) return 'landscape';
      // Legacy Android also reports the physical screen angle independently of
      // the viewport. In the final fallback, keep the layout while IME is open.
      if (typeof host.orientation === 'number') return Math.abs(host.orientation) % 180 === 90 ? 'landscape' : 'portrait';
      if (initialized && (editableFocused() || keyboardHold)) return portrait ? 'portrait' : 'landscape';
      return media ? (media.matches ? 'portrait' : 'landscape') : (host.innerHeight >= host.innerWidth ? 'portrait' : 'landscape');
    }
    function rememberAndMove(id, destination) {
      var node = byId(id);
      if (!node || !destination || node.parentNode === destination) return;
      var record = origins.filter(function (entry) { return entry.node === node; })[0];
      if (!record) {
        var marker = doc.createComment('layout:' + id);
        node.parentNode.insertBefore(marker, node);
        record = { node: node, marker: marker };
        origins.push(record);
      }
      destination.appendChild(node);
    }
    function restoreControls(onlyNode) {
      origins.forEach(function (entry) {
        if ((!onlyNode || entry.node === onlyNode) && entry.marker.parentNode) entry.marker.parentNode.insertBefore(entry.node, entry.marker.nextSibling);
      });
    }
    function closeMore(restoreFocus) {
      if (!more || more.hidden) return false;
      more.hidden = true;
      if (moreButton) moreButton.setAttribute('aria-expanded', 'false');
      if (restoreFocus && moreButton && !disposed) moreButton.focus({ preventScroll: true });
      return true;
    }
    function beginLayout() {
      if (layoutPending || disposed) return;
      layoutPending = true;
      if (engine && typeof engine.beginLayoutChange === 'function') layoutToken = engine.beginLayoutChange();
    }
    function releaseDeferredTools() {
      host.clearTimeout(pointerReleaseTimer);
      pointerReleaseTimer = 0;
      if (disposed || mapPointers.size || !annotationToolsDeferred) return;
      annotationToolsDeferred = false;
      render(state);
    }
    function finishMapPointer(event) {
      if (!mapPointers.delete(event.pointerId)) return;
      if (!mapPointers.size && (annotationToolsDeferred || observerDirty)) {
        host.clearTimeout(pointerReleaseTimer);
        // The engine must commit its final pointerup before a toolbar resize
        // resets any gesture. Do not flush in the capture listener itself.
        pointerReleaseTimer = host.setTimeout(function () { releaseDeferredTools(); if (observerDirty) scheduleObservedLayout(); }, 0);
      }
    }
    function measureFooter() {
      if (!portrait || !footer) return;
      var height = Math.ceil(footer.getBoundingClientRect().height);
      if (height > 0 && height !== footerHeight) {
        footerHeight = height;
        root.style.setProperty('--portrait-footer-height', height + 'px');
      }
      var panel = byId('annotations-panel');
      var panelHeight = panel && !panel.hidden ? Math.ceil(panel.getBoundingClientRect().height) : 0;
      if (panelHeight > 0) {
        var measured = panelHeight + 'px';
        if (root.style.getPropertyValue('--portrait-sheet-actual-height') !== measured) root.style.setProperty('--portrait-sheet-actual-height', measured);
      } else if (root.style.getPropertyValue('--portrait-sheet-actual-height')) root.style.removeProperty('--portrait-sheet-actual-height');
    }
    function observedSizeChanged() {
      var measuredFooter = footer ? Math.ceil(footer.getBoundingClientRect().height) : 0;
      var panel = byId('annotations-panel'), panelHeight = panel && !panel.hidden ? Math.ceil(panel.getBoundingClientRect().height) : 0;
      var actualPanel = root.style.getPropertyValue('--portrait-sheet-actual-height');
      return (measuredFooter > 0 && measuredFooter !== footerHeight) || (panelHeight > 0 ? actualPanel !== panelHeight + 'px' : !!actualPanel);
    }
    function scheduleObservedLayout() {
      if (disposed || !portrait) { observerDirty = false; return; }
      observerDirty = true;
      if (layoutPending || mapPointers.size || observerFrame) return;
      // Writing pane geometry inside ResizeObserver delivery can generate a
      // browser loop notice. Recheck next frame, after any map input commits.
      observerFrame = raf(function () {
        observerFrame = 0;
        if (disposed || !portrait) { observerDirty = false; return; }
        if (layoutPending || mapPointers.size) return;
        observerDirty = false;
        if (observedSizeChanged()) { beginLayout(); settle(true); }
      });
    }
    function settle(synchronous) {
      if (disposed) return;
      if (frame) cancelRaf(frame);
      function finish() {
        frame = 0;
        if (disposed) return;
        measureFooter();
        var token = layoutToken;
        layoutToken = null;
        layoutPending = false;
        if (engine && typeof engine.endLayoutChange === 'function' && token !== null) engine.endLayoutChange(token);
        else if (engine && typeof engine.relayout === 'function') engine.relayout();
        if (layoutChanged) {
          layoutChanged = false;
          if (typeof options.onLayout === 'function') options.onLayout({ orientation: portrait ? 'portrait' : 'landscape', portrait: portrait });
        }
        if (observerDirty) scheduleObservedLayout();
      }
      if (synchronous) finish(); else frame = raf(finish);
    }
    function animateChrome() {
      host.clearTimeout(animationTimer);
      root.classList.remove('ui-layout-switching');
      if (reducedMotion && reducedMotion.matches) return;
      // Only chrome animates. Map panes resize atomically to keep hit testing
      // and map-space coordinates aligned throughout the switch.
      root.classList.add('ui-layout-switching');
      animationTimer = host.setTimeout(function () { root.classList.remove('ui-layout-switching'); }, 220);
    }
    function applyOrientation() {
      var next = orientation() === 'portrait';
      if (initialized && next === portrait) { settle(); return; }
      var firstLayout = !initialized;
      beginLayout();
      applyingOrientation = true;
      initialized = true;
      portrait = next;
      closeMore(false);
      root.classList.toggle('portrait-ui', portrait);
      root.setAttribute('data-layout', portrait ? 'portrait' : 'landscape');
      if (portrait) {
        ['marker-button', 'drawing-button', 'compare-button', 'layers-button'].forEach(function (id) { rememberAndMove(id, nav); });
        rememberAndMove('recenter-map', byId('view-actions'));
        rememberAndMove('view-actions', more);
        ['fit-map', 'rotation-button', 'hide-controls', 'plan-open'].forEach(function (id) { rememberAndMove(id, moreActions); });
      } else {
        restoreControls();
        root.style.removeProperty('--portrait-footer-height');
        root.style.removeProperty('--portrait-sheet-actual-height');
        footerHeight = 0;
      }
      if (moreButton) moreButton.hidden = !portrait;
      lastRenderKey = '';
      lastGeometryKey = '';
      render(state);
      applyingOrientation = false;
      animateChrome();
      layoutChanged = true;
      settle(firstLayout);
    }
    function queueLayout(changeOrientation) {
      if (disposed) return;
      beginLayout();
      if (changeOrientation) {
        mapPointers.clear(); host.clearTimeout(pointerReleaseTimer); pointerReleaseTimer = 0;
        if (annotationToolsDeferred) { annotationToolsDeferred = false; render(state); }
      }
      queuedOrientation = queuedOrientation || !!changeOrientation;
      if (frame) { cancelRaf(frame); frame = 0; }
      host.clearTimeout(settleTimer);
      settleTimer = host.setTimeout(function () {
        settleTimer = 0;
        var shouldOrient = queuedOrientation;
        queuedOrientation = false;
        if (shouldOrient) applyOrientation(); else settle();
      }, 80);
    }
    function paneName(index) { return portrait ? (Number(index) ? '下' : '上') : (Number(index) ? '右' : '左'); }
    function priorityText() { return '笔迹：' + (portrait ? '上方' : '左侧') + '优先保存 · 两窗独立'; }
    function setAttribute(node, name, value) { if (node && node.getAttribute(name) !== String(value)) node.setAttribute(name, String(value)); }
    function setText(node, value) { if (node && node.textContent !== value) node.textContent = value; }
    function setClass(name, value) { if (root.classList.contains(name) !== value) root.classList.toggle(name, value); }
    function keepPortraitFloors() {
      if (!portrait) return;
      var chips = byId('floor-chips'), floors = byId('compare-floors'), actions = byId('view-actions');
      if (chips && chips.hidden !== !!state.split) chips.hidden = !!state.split;
      if (floors && floors.hidden !== !state.split) floors.hidden = !state.split;
      if (actions && actions.hidden) actions.hidden = false;
    }
    function render(nextState) {
      if (rendering) { deferredState = nextState || state; return; }
      rendering = true;
      try { renderNow(nextState); }
      finally {
        rendering = false;
        if (deferredState) { var next = deferredState; deferredState = null; render(next); }
      }
    }
    function renderNow(nextState) {
      if (disposed) return;
      state = nextState || state;
      var drawing = state.drawing || {}, annotations = state.annotations || {};
      var drawingActive = drawing.mode === 'pen' || drawing.mode === 'eraser';
      var annotationActive = !!annotations.mode && annotations.mode !== 'off';
      var markerActive = !!state.markerMode;
      var panelOpen = root.classList.contains('annotations-panel-open');
      if (!portrait || !annotationActive || drawingActive || markerActive || panelOpen) annotationToolsDeferred = false;
      else if (!root.classList.contains('portrait-annotations') && mapPointers.size) annotationToolsDeferred = true;
      var presentedAnnotations = annotationActive && !annotationToolsDeferred;
      var shapePending = !!(byId('drawing-shape-cancel') && !byId('drawing-shape-cancel').hidden);
      var priorityVisible = !!state.split && Number(state.leftFloor) === Number(state.rightFloor);
      var saveVisible = !!(byId('save-status') && !byId('save-status').hidden);
      var retryVisible = !!(byId('drawing-retry') && !byId('drawing-retry').hidden);
      var key = [portrait, drawingActive, annotationActive, annotationToolsDeferred, markerActive, panelOpen, shapePending, priorityVisible, saveVisible, retryVisible, !!state.split].join('|');
      keepPortraitFloors();
      if (lastRenderKey === key) return;
      // Shape progress swaps two buttons in the same grid cell and must never
      // cancel its own draft. Only actual portrait geometry changes transact.
      var geometryKey = [portrait, drawingActive, presentedAnnotations, markerActive, panelOpen, priorityVisible, saveVisible, retryVisible, !!state.split].join('|');
      var geometryChanged = portrait && !!lastGeometryKey && lastGeometryKey !== geometryKey && !applyingOrientation;
      var finishGeometry = geometryChanged && !layoutPending;
      lastRenderKey = key; lastGeometryKey = geometryKey;
      if (finishGeometry) beginLayout();
      var editing = drawingActive || presentedAnnotations || markerActive;
      // A library or properties sheet owns its own close/back path. The map
      // editor replaces the navigation row only while its toolbar is on screen.
      var editorRow = portrait && editing && !panelOpen;
      setClass('portrait-editor-row', editorRow);
      if (nav) nav.hidden = !portrait || editorRow || panelOpen;
      if (portrait) {
        ['floor-chips', 'compare-floors'].forEach(function (id) {
          var node = byId(id);
          if (editing) rememberAndMove(id, more);
          else if (node && node.parentNode === more) restoreControls(node);
        });
      }
      setClass('portrait-drawing', drawingActive);
      setClass('portrait-annotations', presentedAnnotations);
      setClass('portrait-defer-annotation-tools', annotationToolsDeferred);
      setClass('portrait-markers', markerActive);
      setClass('portrait-shape-pending', shapePending);
      setClass('portrait-priority', priorityVisible);
      setClass('portrait-save-warning', saveVisible);
      setClass('portrait-drawing-retry', retryVisible);
      setAttribute(browse, 'aria-pressed', !drawingActive && !annotationActive && !markerActive && !panelOpen);
      setAttribute(byId('marker-button'), 'aria-pressed', annotationActive || markerActive || panelOpen);
      var drawingButton = byId('drawing-button');
      setAttribute(drawingButton, 'aria-pressed', drawingActive);
      setAttribute(byId('left-pane'), 'aria-label', '地图' + paneName(0) + '视图');
      setAttribute(byId('right-pane'), 'aria-label', '地图' + paneName(1) + '视图');
      if (byId('left-floor')) {
        setAttribute(byId('left-floor'), 'aria-label', paneName(0) + (portrait ? '方' : '侧') + '楼层');
        var leftLabel = byId('left-floor').parentNode.querySelector('span');
        setText(leftLabel, paneName(0));
      }
      if (byId('right-floor')) {
        setAttribute(byId('right-floor'), 'aria-label', paneName(1) + (portrait ? '方' : '侧') + '楼层');
        var rightLabel = byId('right-floor').parentNode.querySelector('span');
        setText(rightLabel, paneName(1));
      }
      var swap = byId('swap-floors');
      if (swap) {
        setAttribute(swap, 'aria-label', '交换' + (portrait ? '上下' : '左右') + '楼层和笔迹');
        setAttribute(swap, 'title', swap.getAttribute('aria-label'));
      }
      var badge = byId('drawing-priority-badge');
      if (badge) {
        setText(badge, priorityText());
        var detail = portrait ? '同层双视图分别编辑，上方对应横屏左侧；保存以上方为准，交换笔迹后仍上方优先' : '同层双视图分别编辑，保存以左侧为准；交换笔迹后仍左侧优先';
        setAttribute(badge, 'aria-label', detail); setAttribute(badge, 'title', detail);
      }
      // Tool taps can be followed immediately by a map tap. Finish their small
      // geometry change now; only physical orientation waits for the OS quiet.
      if (finishGeometry) settle(true);
    }

    // Keep the original icon-only pen entry accessible as a labelled nav item.
    var pen = byId('drawing-button'), insertedPenLabel = null;
    if (pen && !pen.querySelector('span')) {
      insertedPenLabel = doc.createElement('span');
      insertedPenLabel.className = 'portrait-pen-label';
      insertedPenLabel.textContent = '画笔';
      pen.appendChild(insertedPenLabel);
    }
    listen(moreButton, 'click', function () {
      if (!portrait || !more) return;
      var open = more.hidden;
      if (open && typeof options.onMoreOpen === 'function') options.onMoreOpen();
      more.hidden = !open;
      moreButton.setAttribute('aria-expanded', String(open));
    });
    listen(moreActions, 'click', function (event) {
      if (event.target.closest && event.target.closest('button')) closeMore(false);
    }, true);
    // Keyboard activation has no outside pointerdown to close the open menu.
    listen(byId('pen-mode-toggle'), 'click', function () { if (portrait) closeMore(false); });
    listen(doc, 'pointerdown', function (event) {
      if (more && !more.hidden && !more.contains(event.target) && !(moreButton && moreButton.contains(event.target))) closeMore(false);
      var stage = byId('map-stage'), target = event.target;
      if (stage && stage.contains(target) && !(target.closest && target.closest('button,input,select,textarea,[data-no-gesture]'))) {
        host.clearTimeout(pointerReleaseTimer); pointerReleaseTimer = 0;
        mapPointers.add(event.pointerId);
      }
    }, true);
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (name) { listen(doc, name, finishMapPointer, true); });
    listen(host, 'blur', function () {
      mapPointers.clear();
      if (annotationToolsDeferred || observerDirty) { host.clearTimeout(pointerReleaseTimer); pointerReleaseTimer = host.setTimeout(function () { releaseDeferredTools(); if (observerDirty) scheduleObservedLayout(); }, 0); }
    });
    listen(doc, 'keydown', function (event) {
      if (event.key === 'Escape' && closeMore(true)) { event.preventDefault(); event.stopPropagation(); }
    }, true);
    // WebView can consume the next synthesized click after panning or scrolling tools.
    // An intentional single-finger release activates the same button as the keyboard.
    ['drawing-done', 'annotation-done', 'marker-done'].forEach(function (id) {
      var button = byId(id), origin = null;
      if (!button) return;
      function moved(touch) {
        return !origin || !touch || touch.identifier !== origin.identifier ||
          Math.abs(touch.clientX - origin.clientX) > 8 || Math.abs(touch.clientY - origin.clientY) > 8;
      }
      listen(button, 'touchstart', function (event) {
        origin = event.touches.length === 1 ? event.touches[0] : null;
      });
      listen(button, 'touchmove', function (event) {
        if (event.touches.length !== 1 || moved(event.touches[0])) origin = null;
      });
      listen(button, 'touchcancel', function () { origin = null; });
      listen(button, 'touchend', function (event) {
        var touch = event.changedTouches[0];
        var tapped = event.cancelable && !event.touches.length && !moved(touch);
        origin = null;
        if (tapped && button.contains(doc.elementFromPoint(touch.clientX, touch.clientY))) {
          event.preventDefault();
          button.click();
        }
      });
    });
    function returnToBrowse() {
      closeMore(false);
      if (typeof options.onBrowse === 'function') options.onBrowse();
    }
    listen(browse, 'click', returnToBrowse);
    ['drawing-exit-cancel', 'annotation-exit-cancel'].forEach(function (id) {
      listen(byId(id), 'click', returnToBrowse);
    });
    listen(host, 'r6-device-orientation', function (event) { if (receiveNative(event.detail)) queueLayout(true); });
    listen(host, 'resize', function () { releaseKeyboardIfRecovered(); queueLayout(true); }, true);
    listen(host, 'orientationchange', function () { keyboardHold = false; queueLayout(true); }, true);
    if (host.screen && host.screen.orientation) listen(host.screen.orientation, 'change', function () { queueLayout(true); });
    if (media && media.addEventListener) listen(media, 'change', function () { queueLayout(true); });
    else if (media && media.addListener) {
      var onMedia = function () { queueLayout(true); };
      media.addListener(onMedia); listeners.push(function () { media.removeListener(onMedia); });
    }
    listen(doc, 'focusin', function () {
      if (editableFocused()) {
        if (!keyboardHold) keyboardHeight = host.visualViewport ? host.visualViewport.height : host.innerHeight;
        keyboardHold = true;
      }
    });
    listen(doc, 'focusout', function () {
      // Native/screen orientation remains authoritative; legacy fallback is
      // released only when visual viewport has recovered from keyboard resize.
      host.clearTimeout(focusTimer);
      focusTimer = host.setTimeout(function () {
        focusTimer = 0;
        if (disposed || editableFocused()) return;
        releaseKeyboardIfRecovered();
        if (orientation() !== (portrait ? 'portrait' : 'landscape')) queueLayout(true);
      }, 240);
    });
    if (host.visualViewport) listen(host.visualViewport, 'resize', function () {
      releaseKeyboardIfRecovered();
      queueLayout(true);
    }, true);
    if (typeof host.ResizeObserver === 'function') {
      observer = new host.ResizeObserver(function () {
        if (!portrait || disposed) return;
        if (observedSizeChanged()) scheduleObservedLayout();
      });
      if (footer) observer.observe(footer);
      var annotationPanel = byId('annotations-panel');
      if (annotationPanel) observer.observe(annotationPanel);
    }
    receiveNative(host.__R6_DEVICE_ORIENTATION__);
    applyOrientation();

    return {
      render: render,
      refresh: function (options) { if (options && options.immediate) { beginLayout(); settle(true); } else queueLayout(true); },
      isPortrait: function () { return portrait; },
      setOrientationMode: function (value) {
        if (['auto','landscape','portrait'].indexOf(value) < 0) return false;
        if (value === orientationMode) return true;
        orientationMode = value; queueLayout(true); return true;
      },
      paneName: paneName,
      priorityText: priorityText,
      handleBack: function () { return closeMore(true); },
      destroy: function () {
        if (disposed) return;
        disposed = true;
        host.clearTimeout(settleTimer); host.clearTimeout(animationTimer); host.clearTimeout(focusTimer); host.clearTimeout(pointerReleaseTimer);
        if (observerFrame) cancelRaf(observerFrame);
        observerFrame = 0; observerDirty = false;
        mapPointers.clear(); annotationToolsDeferred = false;
        if (frame) cancelRaf(frame);
        listeners.forEach(function (remove) { remove(); });
        if (observer) observer.disconnect();
        closeMore(false);
        restoreControls();
        origins.forEach(function (entry) { if (entry.marker.parentNode) entry.marker.parentNode.removeChild(entry.marker); });
        if (insertedPenLabel) insertedPenLabel.remove();
        if (nav) nav.hidden = true;
        if (moreButton) moreButton.hidden = true;
        root.classList.remove('portrait-ui', 'ui-layout-switching', 'portrait-editor-row', 'portrait-drawing', 'portrait-annotations', 'portrait-defer-annotation-tools', 'portrait-markers', 'portrait-shape-pending', 'portrait-priority', 'portrait-save-warning', 'portrait-drawing-retry');
        root.style.removeProperty('--portrait-footer-height');
        root.style.removeProperty('--portrait-sheet-actual-height');
        if (previousLayout === null) root.removeAttribute('data-layout'); else root.setAttribute('data-layout', previousLayout);
        if (layoutPending && engine && typeof engine.endLayoutChange === 'function' && layoutToken !== null) engine.endLayoutChange(layoutToken);
        layoutPending = false; layoutToken = null;
      }
    };
  }
  host.MobileUILayout = { create: create };
})(window);
