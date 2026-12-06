/* Shared touch maths for the map surface. Coordinates are CSS pixels. */
(function (root) {
  'use strict';
  function normalizeAngle(value) { return ((value % 360) + 360) % 360; }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  function state(value) { return { x: Number(value.x) || 0, y: Number(value.y) || 0, scale: Number(value.scale) || 1, angle: Number(value.angle) || 0 }; }
  function distance(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }
  function midpoint(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  function rotate(point, angle) {
    var radians = angle * Math.PI / 180, c = Math.cos(radians), s = Math.sin(radians);
    return { x: point.x * c - point.y * s, y: point.x * s + point.y * c };
  }
  function zoomAround(base, center, factor, deltaAngle, destination, minScale, maxScale) {
    var next = state(base), target = destination || center;
    next.scale = clamp(next.scale * factor, minScale == null ? 0.4 : minScale, maxScale == null ? 20 : maxScale);
    var ratio = next.scale / base.scale;
    var offset = rotate({ x: center.x - base.x, y: center.y - base.y }, deltaAngle || 0);
    next.x = target.x - offset.x * ratio;
    next.y = target.y - offset.y * ratio;
    next.angle = normalizeAngle(base.angle + (deltaAngle || 0));
    return next;
  }
  function pinch(base, first, second, minScale, maxScale, allowRotation) {
    var a = midpoint(first[0], first[1]), b = midpoint(second[0], second[1]);
    var startDistance = distance(first[0], first[1]);
    var factor = startDistance < 8 ? 1 : distance(second[0], second[1]) / startDistance;
    var startAngle = Math.atan2(first[1].y - first[0].y, first[1].x - first[0].x);
    var endAngle = Math.atan2(second[1].y - second[0].y, second[1].x - second[0].x);
    var delta = startDistance < 8 || allowRotation === false ? 0 : (endAngle - startAngle) * 180 / Math.PI;
    return zoomAround(base, a, factor, delta, b, minScale, maxScale);
  }
  /* Pen tuning. One constant per judgement, no per-device configuration: every
     threshold below is a placeholder until a real M-Pencil probe replaces it,
     and CHANGELOG.md keeps that list. `holdMs` doubles as the single-point
     commit delay and the double-tap window so the two can never disagree. */
  var PEN_LIMITS = {
    hoverMs: 250,
    liftMs: 250,
    liftPx: 160,
    strictLiftMs: 400,
    strictLiftPx: 240,
    areaPx: 36,
    tapSlopPx: 12,
    tapMaxMs: 280,
    doubleGapMs: 340,
    doubleSlopPx: 32,
    holdMs: 340
  };
  var ANTI_TOUCH_LEVELS = ['standard', 'strict', 'off'];
  var SIDE_KEY_MODES = ['temporary', 'toggle', 'off'];
  function oneOf(values, value, fallback) { return values.indexOf(value) >= 0 ? value : fallback; }
  /* The single normaliser. The settings service keeps one-line mirrors of the
     same three checks so it can validate without loading this module. */
  function penPolicy(value) {
    var given = value && typeof value === 'object' ? value : {};
    return {
      antiTouch: oneOf(ANTI_TOUCH_LEVELS, given.antiTouch, 'standard'),
      sideKey: oneOf(SIDE_KEY_MODES, given.sideKey, 'temporary'),
      doubleTap: given.doubleTap === true
    };
  }
  /* A bare bind() without a penPolicy handler never activates any new
     judgement: those callers must keep exact 1.17.0 behaviour. */
  var BARE_POLICY = { antiTouch: 'off', sideKey: 'temporary', doubleTap: false };
  function bind(element, handlers) {
    var pointers = new Map(), baseline = null, bounds = null, tap = null, lastTap = null, stroke = null, hold = null, holdTimer = null, longPressed = false;
    // Pen/touch separation: a parallel map records the reported pointer type per
    // pointer id (the `pointers` values are consumed by pinch() and keep their
    // historical {x,y} shape). `suppressed` only exists for test evidence.
    var pointerTypes = new Map(), suppressed = 0, penEraserId = null;
    // Anti-touch evidence. Every counter answers "what did this session observe"
    // so a device that never reports a pen can be proven to behave like 1.17.0.
    var guarded = null, hoverUntil = 0, lastLift = null;
    var penSeen = false, hoverSeen = false, areaSeen = false;
    var promoted = 0, byPalm = 0, byHover = 0, byLift = 0, byArea = 0;
    // Single-point commit hold (double-tap toggle). `penSecond` is the second
    // press while it is still undecided: it owns no stroke and no pointer entry.
    var penHold = null, penSecond = null;
    // Start of the current gesture in screen and pane coordinates. Kept apart
    // from `tap` because a drawing stroke nulls `tap` (1.17.0 never taps a tool).
    var gestureStart = null;
    var oldTouchAction = element.style.touchAction;
    element.style.touchAction = 'none';
    function prevent(event) { if (event.cancelable && event.preventDefault) event.preventDefault(); }
    function policy() { return handlers.penPolicy ? penPolicy(handlers.penPolicy()) : BARE_POLICY; }
    function finiteNumber(value) { return typeof value === 'number' && isFinite(value); }
    function penActive() {
      var active = false;
      pointerTypes.forEach(function (type) { if (type === 'pen' || type === 'eraser') active = true; });
      return active;
    }
    function penMode() { return handlers.penMode ? handlers.penMode() : 'off'; }
    // Hardware side button / eraser tail. Anything not reported stays false:
    // no heuristic guessing, no error, exactly 1.17.0 behaviour. The "off"
    // side-key mode reports nothing at all, so penEraserActive stays false.
    function eraserRequested(event) {
      if (policy().sideKey === 'off') return false;
      var type = event && event.pointerType || '';
      if (type === 'eraser') return true;
      if (type !== 'pen') return false;
      return event.button === 5 || (Number(event.buttons) & 32) === 32;
    }
    function coalescedOf(event) {
      // Coalescing is optional: a vendor exception or malformed return must
      // never prevent the primary pointer sample from reaching the tool.
      try { var samples = typeof event.getCoalescedEvents === 'function' ? event.getCoalescedEvents() : null; return Array.isArray(samples) ? samples : null; }
      catch (error) { return null; }
    }
    var interactiveSelector = 'button,input,select,textarea,[role="status"],[data-no-gesture]';
    if (!handlers.insideDialog) interactiveSelector += ',[role="dialog"]';
    function interactive(event) {
      var target = event.target;
      if (target && target.nodeType === 3) target = target.parentElement;
      return !!(target && target.closest && target.closest(interactiveSelector));
    }
    function frame(event) { return handlers.getBounds ? handlers.getBounds(event) : element.getBoundingClientRect(); }
    function point(event) {
      var rect = bounds || frame(event);
      return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
    }
    function rebase() { baseline = pointers.size ? { state: state(handlers.getState()), points: Array.from(pointers.values()).slice(0, 2) } : null; }
    // `pointerType` must travel with the stroke sample: the engine decides
    // whether a sample carries hardware pressure from it, and dropping it here
    // silently disabled pressure for every pen stroke while leaving geometry
    // correct. `original` is set when a stroke is re-started from a held or
    // promoted pointer, so fall back to the event itself.
    function strokePoint(event, original) { return { clientX: event.clientX, clientY: event.clientY, target: original ? original.target : event.target, coalesced: coalescedOf(event), pressure: event.pressure, pointerType: event.pointerType || (original && original.pointerType) }; }
    function cancelHold() { if (holdTimer !== null) root.clearTimeout(holdTimer); holdTimer = null; hold = null; }
    function sameFrame(a, b) { return a && b && ['left', 'top', 'width', 'height'].every(function (key) { return a[key] === b[key]; }); }
    function beginHold(event) {
      cancelHold();
      if (!handlers.onLongPress || !handlers.shouldLongPress || !handlers.shouldLongPress(strokePoint(event))) return;
      hold = { id: event.pointerId, point: point(event), event: strokePoint(event) };
      holdTimer = root.setTimeout(function () {
        var candidate = hold; holdTimer = null; hold = null;
        if (!candidate || pointers.size !== 1 || !pointers.has(candidate.id)) return;
        longPressed = true; tap = lastTap = null;
        // A successful selection can start a fresh icon drag with the same
        // pointer, so the user can fine-tune it without lifting their finger.
        // The owner decides whether its current tool permits icon selection.
        cancelStroke();
        if (handlers.onLongPress(candidate.event) === true && handlers.onStrokeStart && handlers.onStrokeStart(candidate.event)) stroke = candidate.event;
      }, handlers.longPressMs || 550);
    }
    function cancelStroke() {
      var cancelled = stroke; stroke = null;
      if (cancelled && handlers.onStrokeEnd) handlers.onStrokeEnd({ clientX: cancelled.clientX, clientY: cancelled.clientY, target: cancelled.target, cancelled: true });
    }
    /* ---------------------------------------------------------------- pen hold */
    // Invariant: "a single point is still uncommitted" <=> "a double tap is
    // still possible". One timer drives both, so the two can never disagree and
    // map-drawings.js needs no undo surgery.
    function flushPenHold() {
      if (!penHold) return false;
      var held = penHold;
      penHold = null;
      if (held.timer !== null) root.clearTimeout(held.timer);
      if (handlers.onStrokeEnd) handlers.onStrokeEnd(held.stroke);
      return true;
    }
    function discardPenHold() {
      if (!penHold) return false;
      var held = penHold;
      penHold = null;
      if (held.timer !== null) root.clearTimeout(held.timer);
      // drawings.end(true) drops the pending stroke: no commit, so no stroke,
      // no undo entry and no persisted write ever saw this point.
      if (handlers.onStrokeEnd) handlers.onStrokeEnd({ clientX: held.stroke.clientX, clientY: held.stroke.clientY, target: held.stroke.target, cancelled: true });
      return true;
    }
    function startPenHold(committed, holdBounds, holdPoint) {
      penHold = { kind: penMode() === 'eraser' ? 'eraser' : 'pen', stroke: committed, bounds: holdBounds, point: holdPoint, at: Date.now(), timer: null };
      penHold.timer = root.setTimeout(function () {
        var held = penHold;
        if (!held) return;
        penHold = null;
        // The timer is the unconditional backstop: the point is committed even
        // when no further pointer event ever arrives.
        if (handlers.onStrokeEnd) handlers.onStrokeEnd(held.stroke);
      }, PEN_LIMITS.holdMs);
    }
    function secondTapCandidate(event) {
      if (!penHold) return false;
      if (Date.now() - penHold.at > PEN_LIMITS.holdMs) return false;
      if (!sameFrame(penHold.bounds, frame(event))) return false;
      return distance(penHold.point, point(event)) < PEN_LIMITS.doubleSlopPx;
    }
    function holdSecondDown(event) {
      // The pen is reported as down while the second press is undecided, so a
      // palm landing now is still swallowed by the floor rule.
      pointerTypes.set(event.pointerId, event.pointerType || 'pen');
      penSecond = { id: event.pointerId, point: point(event), bounds: frame(event), startedAt: Date.now(), down: strokePoint(event) };
      try { element.setPointerCapture(event.pointerId); } catch (error) {}
    }
    function beginSecondStroke(event, second) {
      longPressed = false; tap = lastTap = null; bounds = frame(event);
      pointerTypes.set(event.pointerId, event.pointerType || 'pen');
      pointers.set(event.pointerId, point(event));
      try { element.setPointerCapture(event.pointerId); } catch (error) {}
      rebase();
      gestureStart = { x: second.down.clientX, y: second.down.clientY, point: second.point, bounds: bounds, at: second.startedAt, multi: false };
      // Start the replacement stroke at the second press's own origin so the
      // first frame still carries that coordinate.
      if (handlers.onStrokeStart && handlers.onStrokeStart(second.down)) stroke = second.down;
      if (handlers.onGesture) handlers.onGesture('start');
    }
    function moveSecond(event) {
      var current = point(event);
      if (distance(penSecond.point, current) <= PEN_LIMITS.tapSlopPx) return;
      // The user is writing. Commit the held point first, then continue as an
      // ordinary stroke that keeps its original start coordinate.
      var second = penSecond;
      penSecond = null;
      prevent(event);
      flushPenHold();
      beginSecondStroke(event, second);
      if (stroke) {
        stroke.clientX = event.clientX; stroke.clientY = event.clientY;
        if (handlers.onStrokeMove) handlers.onStrokeMove(strokePoint(event, stroke));
      }
    }
    function rescueSecondHold(second) {
      // A second press that turned out to be a slow single point becomes its own
      // held point instead of being thrown away.
      if (!handlers.onStrokeStart) return false;
      var origin = { clientX: second.down.clientX, clientY: second.down.clientY, target: second.down.target, coalesced: second.down.coalesced, pressure: second.down.pressure, pointerType: second.down.pointerType };
      if (!handlers.onStrokeStart(origin)) return false;
      startPenHold({ clientX: origin.clientX, clientY: origin.clientY, target: origin.target, cancelled: false }, second.bounds, second.point);
      return true;
    }
    function finishSecond(event, cancelled) {
      var second = penSecond;
      penSecond = null;
      pointerTypes.delete(event.pointerId);
      try { element.releasePointerCapture(event.pointerId); } catch (error) {}
      if (cancelled) { flushPenHold(); return; }
      var quick = Date.now() - second.startedAt < PEN_LIMITS.tapMaxMs && distance(second.point, point(event)) <= PEN_LIMITS.tapSlopPx;
      if (!quick) { flushPenHold(); rescueSecondHold(second); return; }
      // Its deadline can expire between the second down and up. The first
      // point is already committed then; preserve this second point as an
      // ordinary held tap rather than silently losing it or undoing the first.
      if (!penHold) { rescueSecondHold(second); return; }
      // The first point is still uncommitted, so it can simply be dropped.
      if (penHold.kind === 'eraser') flushPenHold(); else discardPenHold();
      if (handlers.onPenToggle) handlers.onPenToggle();
    }
    /* ---------------------------------------------------------- anti-touch */
    function hover(event) {
      var type = event && event.pointerType || '';
      if (type !== 'pen' && type !== 'eraser') return;
      penSeen = true;
      // Only a pen that is NOT pressed counts as hovering: the pen-down path
      // must never open a hover window (PRD Z2-5).
      if (Number(event.buttons) !== 0) return;
      hoverSeen = true;
      hoverUntil = Date.now() + PEN_LIMITS.hoverMs;
    }
    function hoverActive() { return hoverUntil > 0 && Date.now() < hoverUntil; }
    function liftActive() {
      if (!lastLift) return false;
      var level = policy().antiTouch;
      if (level === 'off') return false;
      var window = level === 'strict' ? PEN_LIMITS.strictLiftMs : PEN_LIMITS.liftMs;
      return Date.now() - lastLift.at <= window;
    }
    function liftRejects(event) {
      if (!liftActive()) return false;
      var level = policy().antiTouch;
      var radius = level === 'strict' ? PEN_LIMITS.strictLiftPx : PEN_LIMITS.liftPx;
      // Radius is measured on the last pen contact, in CSS pixels of the
      // current viewport: no DPR conversion and no pointer-position fallback.
      return Math.hypot(event.clientX - lastLift.x, event.clientY - lastLift.y) <= radius;
    }
    function areaLarge(event) {
      var width = Number(event.width), height = Number(event.height);
      // An unreported or degenerate contact area skips the whole judgement: it
      // must never degrade into "0 is a small finger".
      if (!finiteNumber(width) || !finiteNumber(height) || width <= 0 || height <= 0) return false;
      areaSeen = true;
      return Math.max(width, height) >= PEN_LIMITS.areaPx;
    }
    function guard(event, reason) {
      suppressed++;
      if (reason === 'hover') byHover++; else if (reason === 'lift') byLift++; else byArea++;
      guarded = { id: event.pointerId, point: point(event), bounds: frame(event), target: event.target };
    }
    // Fixed order: the first matching level wins, so one palm contact is only
    // ever counted once.
    function rejectTouch(event) {
      var level = policy().antiTouch;
      if (level === 'off') return false;
      if (hoverActive()) { guard(event, 'hover'); return true; }
      if (liftRejects(event)) { guard(event, 'lift'); return true; }
      if (level === 'strict' && areaLarge(event)) { guard(event, 'area'); return true; }
      return false;
    }
    // A rejected first finger is restored the moment a second finger lands, so
    // both real contacts build the pinch baseline (never the second one alone).
    function promote(event) {
      var recovered = guarded; guarded = null;
      if (suppressed > 0) suppressed--;
      promoted++;
      cancelHold(); longPressed = false; tap = null; lastTap = null;
      bounds = recovered.bounds;
      if (handlers.onCameraStart) handlers.onCameraStart(recovered.target);
      pointerTypes.set(recovered.id, 'touch');
      pointers.set(recovered.id, recovered.point);
      cancelStroke();
      if (handlers.onGesture) handlers.onGesture('multitouch');
      pointerTypes.set(event.pointerId, event.pointerType || 'touch');
      pointers.set(event.pointerId, point(event));
      if (gestureStart) gestureStart.multi = true;
      try { element.setPointerCapture(recovered.id); } catch (error) {}
      try { element.setPointerCapture(event.pointerId); } catch (error) {}
      rebase();
      if (handlers.onGesture) handlers.onGesture('start');
    }
    function down(event) {
      // Loading/retry controls sit over the map surface. They keep their native
      // click handling instead of transferring pointer capture to the map.
      if (interactive(event) || handlers.shouldStart && !handlers.shouldStart(event)) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      prevent(event);
      var type = event.pointerType || 'touch';
      if (type === 'pen' || type === 'eraser') penSeen = true;
      // A palm or finger landing while a pen is still down is ignored completely:
      // no pointer map entry, no capture, no stroke cancel, no map movement and
      // no prompt. The pen keeps drawing until it is lifted. This floor rule
      // exists at every anti-touch level, including "off".
      if (type === 'touch' && penActive()) { suppressed++; byPalm++; return; }
      // A second pen tap inside the window must not start a second stroke: it
      // stays undecided until it moves or lifts.
      if ((type === 'pen' || type === 'eraser') && secondTapCandidate(event)) { holdSecondDown(event); return; }
      // Any other new pointer commits a pending single point before it acts.
      flushPenHold();
      var first = !pointers.size;
      if (first && type === 'touch') {
        if (guarded) return promote(event);
        if (rejectTouch(event)) return;
      }
      // A pen gesture always supersedes a palm guard left by a touch.
      if (first && type !== 'touch') guarded = null;
      if (first && handlers.onCameraStart) handlers.onCameraStart(event.target);
      if (first) { longPressed = false; bounds = frame(event); tap = { at: Date.now(), point: point(event), target: event.target, id: event.pointerId, moved: false }; }
      else { cancelHold(); longPressed = false; tap = null; lastTap = null; cancelStroke(); if (handlers.onGesture) handlers.onGesture('multitouch'); }
      pointerTypes.set(event.pointerId, type);
      pointers.set(event.pointerId, point(event));
      try { element.setPointerCapture(event.pointerId); } catch (error) {}
      rebase();
      if (first) gestureStart = { x: event.clientX, y: event.clientY, point: point(event), bounds: bounds, at: Date.now(), multi: false };
      else if (gestureStart) gestureStart.multi = true;
      // The eraser tool must be selected before the stroke starts so the same
      // state machine (and therefore the same undo/redo entries) is reused.
      if (first && handlers.onPenEraser && eraserRequested(event)) { penEraserId = event.pointerId; handlers.onPenEraser(true); }
      if (first && handlers.onStrokeStart && handlers.onStrokeStart(strokePoint(event))) {
        stroke = strokePoint(event); tap = lastTap = null;
      }
      if (first) beginHold(event);
      if (handlers.onGesture) handlers.onGesture('start');
    }
    function move(event) {
      // Hover bookkeeping shares the pointermove listener on purpose: a second
      // listener would double the per-frame work on the hot path.
      hover(event);
      // A suppressed first finger still has a live position. If it moves before
      // a second finger arrives, the promotion baseline must use that current
      // position rather than the rejected pointerdown coordinate.
      if (guarded && guarded.id === event.pointerId) {
        prevent(event);
        var guardedBounds = guarded.bounds;
        guarded.point = { x: event.clientX - guardedBounds.left - guardedBounds.width / 2, y: event.clientY - guardedBounds.top - guardedBounds.height / 2 };
        return;
      }
      if (penSecond && penSecond.id === event.pointerId) { moveSecond(event); return; }
      if (!pointers.has(event.pointerId) || !baseline) return;
      prevent(event);
      var current = point(event);
      pointers.set(event.pointerId, current);
      if (hold && distance(hold.point, current) > 10) cancelHold();
      if (longPressed && !stroke) return;
      if (stroke && pointers.size === 1) {
        stroke.clientX = event.clientX; stroke.clientY = event.clientY;
        if (handlers.onStrokeMove) handlers.onStrokeMove(strokePoint(event, stroke));
        return;
      }
      if (tap && distance(tap.point, current) > 12) { tap.moved = true; lastTap = null; }
      var points = Array.from(pointers.values()).slice(0, 2), next;
      if (points.length === 1) {
        next = state(baseline.state);
        next.x += points[0].x - baseline.points[0].x;
        next.y += points[0].y - baseline.points[0].y;
      } else next = pinch(baseline.state, baseline.points, points, handlers.minScale, handlers.maxScale, handlers.allowRotation);
      handlers.setState(next);
    }
    function finish(event, cancelled) {
      // A rejected first finger of its own accord: nothing was ever tracked.
      if (guarded && guarded.id === event.pointerId) {
        guarded = null;
        // An interrupted touch inside the lift window clears the window: a
        // cancelled gesture must never leave a residual suppression behind.
        if (cancelled) lastLift = null;
        return;
      }
      if (penSecond && penSecond.id === event.pointerId) { finishSecond(event, cancelled); return; }
      if (!pointers.has(event.pointerId)) return;
      prevent(event);
      cancelHold();
      var tapped = null, doubleTapped = false, endedStroke = null, tapQuick = false;
      if (stroke) { endedStroke = Object.assign(strokePoint(event, stroke), { cancelled: !!cancelled }); stroke = null; tap = lastTap = null; }
      pointers.delete(event.pointerId);
      pointerTypes.delete(event.pointerId);
      var restoreEraser = penEraserId === event.pointerId;
      if (restoreEraser) penEraserId = null;
      try { element.releasePointerCapture(event.pointerId); } catch (error) {}
      if (cancelled) tap = lastTap = null;
      else if (!longPressed && !pointers.size && tap && !tap.moved && distance(tap.point, point(event)) <= 12) {
        var now = Date.now();
        tapQuick = now - tap.at < PEN_LIMITS.tapMaxMs;
        // Pointer capture sends pointerup to the stage. Keep the original pane
        // target so a tap in the right view is converted in the right frame.
        tapped = { clientX: event.clientX, clientY: event.clientY, target: tap.target };
        // A stationary slow release is still one tap. Only quick taps may
        // seed or complete a double tap; holding must never cause a zoom.
        var doubleAllowed = tapQuick && (!handlers.shouldDoubleTap || handlers.shouldDoubleTap(tapped));
        if (doubleAllowed && lastTap && sameFrame(lastTap.bounds, bounds) && now - lastTap.at < PEN_LIMITS.doubleGapMs && distance(lastTap.point, tap.point) < PEN_LIMITS.doubleSlopPx) {
          doubleTapped = true;
          lastTap = null;
        } else lastTap = doubleAllowed ? { at: now, point: tap.point, bounds: bounds } : null;
      } else lastTap = null;
      tap = null; rebase();
      // Pen lift evidence: a cancelled pen drop never opens a guard window and
      // clears any window that was open.
      if ((event.pointerType || '') === 'pen' || (event.pointerType || '') === 'eraser') {
        lastLift = cancelled ? null : { x: event.clientX, y: event.clientY, at: Date.now() };
      } else if (cancelled) lastLift = null;
      if (!pointers.size) { bounds = null; if (handlers.onGesture) handlers.onGesture('end'); }
      // Notify after capture and gesture state are cleared. A marker update may
      // rerender the panes or reset this binding while handling the tap.
      if (doubleTapped && handlers.onGesture) handlers.onGesture('doubletap');
      if (doubleTapped && handlers.onDoubleTap) handlers.onDoubleTap(tapped);
      else if (tapped && handlers.onTap) handlers.onTap(tapped);
      // A quick, stationary pen point in an active drawing tool is exactly the
      // first half of a double tap, so its commit waits for the window. Nothing
      // is emitted here: the tool buttons must not change before that decision.
      var stationary = !!gestureStart && !gestureStart.multi && !longPressed && endedStroke && !cancelled
        && Date.now() - gestureStart.at < PEN_LIMITS.tapMaxMs
        && Math.hypot(endedStroke.clientX - gestureStart.x, endedStroke.clientY - gestureStart.y) <= PEN_LIMITS.tapSlopPx;
      var holdable = stationary && !restoreEraser && !doubleTapped && policy().doubleTap === true
        && (event.pointerType || '') === 'pen' && penMode() !== 'off';
      var holdBounds = gestureStart ? gestureStart.bounds : null, holdPoint = gestureStart ? gestureStart.point : null;
      gestureStart = null;
      if (holdable && holdBounds) startPenHold(endedStroke, holdBounds, holdPoint);
      else if (endedStroke && handlers.onStrokeEnd) handlers.onStrokeEnd(endedStroke);
      // Restore the previous tool only after the erasing stroke has committed.
      if (restoreEraser && handlers.onPenEraser) handlers.onPenEraser(false);
    }
    function up(event) { finish(event, false); }
    function cancel(event) { finish(event, true); }
    function reset(keepShape) {
      // First: a pending single point must be committed, never silently lost.
      flushPenHold();
      penSecond = null; guarded = null; hoverUntil = 0; lastLift = null; gestureStart = null;
      // A possible second pen tap owns capture before it joins the camera
      // pointers. Release both sets when changing input policy or leaving.
      var ids = Array.from(new Set(Array.from(pointers.keys()).concat(Array.from(pointerTypes.keys()))));
      cancelHold(); longPressed = false; pointers.clear(); pointerTypes.clear(); baseline = bounds = tap = lastTap = null;
      ids.forEach(function (id) { try { element.releasePointerCapture(id); } catch (error) {} });
      cancelStroke();
      if (penEraserId !== null) { penEraserId = null; if (handlers.onPenEraser) handlers.onPenEraser(false); }
      // A multi-point shape can remain between taps with no active stroke.
      // Let its owner discard that draft on blur or an explicit reset too.
      if (handlers.onGesture) handlers.onGesture(keepShape === true ? 'end' : 'cancel');
    }
    function wheel(event) {
      if (interactive(event) || handlers.shouldStart && !handlers.shouldStart(event)) return;
      prevent(event);
      if (pointers.size) return;
      flushPenHold();
      if (handlers.onCameraStart) handlers.onCameraStart(event.target);
      var rect = frame(event), center = { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
      handlers.setState(zoomAround(state(handlers.getState()), center, Math.exp(-event.deltaY * 0.0015), 0, center, handlers.minScale, handlers.maxScale));
      if (handlers.onGesture) handlers.onGesture('wheel');
    }
    function hidden() {
      // Leaving the page must commit, not cancel: the user finished the point.
      flushPenHold();
      // A press interrupted by backgrounding never gets its pointerup, so drop
      // the undecided second press instead of trusting a recycled pointer id.
      if (penSecond) {
        try { element.releasePointerCapture(penSecond.id); } catch (error) {}
        pointerTypes.delete(penSecond.id); penSecond = null;
      }
    }
    function visibility() {
      var doc = root.document;
      if (doc && doc.visibilityState === 'hidden') hidden();
    }
    var events = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel, lostpointercapture: cancel, pointerover: hover, wheel: wheel };
    Object.keys(events).forEach(function (name) { element.addEventListener(name, events[name], { passive: false }); });
    if (root.addEventListener) root.addEventListener('blur', reset);
    if (root.addEventListener) { root.addEventListener('visibilitychange', visibility); root.addEventListener('pagehide', hidden); }
    return { reset: reset, flushPenHold: flushPenHold, stats: function () {
      // Evidence only: reports what the platform did without affecting any branch.
      return {
        suppressedTouches: suppressed, promotedTouches: promoted,
        suppressedByPalm: byPalm, suppressedByHover: byHover, suppressedByLift: byLift, suppressedByArea: byArea,
        penSeen: penSeen, hoverSeen: hoverSeen, areaSeen: areaSeen,
        penEraserActive: penEraserId !== null, penLiftActive: liftActive(), penHoldActive: penHold !== null,
        policy: policy(),
        pointerTypes: Array.from(pointerTypes.entries()).map(function (entry) { return { id: entry[0], type: entry[1] }; })
      };
    }, destroy: function () {
      flushPenHold();
      reset(); Object.keys(events).forEach(function (name) { element.removeEventListener(name, events[name]); });
      if (root.removeEventListener) {
        root.removeEventListener('blur', reset);
        root.removeEventListener('visibilitychange', visibility); root.removeEventListener('pagehide', hidden);
      }
      element.style.touchAction = oldTouchAction;
    } };
  }
  function bindPreview(viewport, layer) {
    // Store the offset in fitted map fractions so floor or viewport changes
    // retain the same relative focus, even when the source aspect ratio changes.
    var x = 0, y = 0, scale = 1, aspect = 1, fitWidth = 0, fitHeight = 0;
    var width = 0, height = 0, gesture, observer, destroyed = false;
    function paint() {
      layer.style.transform = 'translate3d(' + (x * fitWidth) + 'px,' + (y * fitHeight) + 'px,0) scale(' + scale + ')';
    }
    function measure() {
      if (destroyed) return;
      var rect = viewport.getBoundingClientRect();
      var w = viewport.clientWidth || rect.width, h = viewport.clientHeight || rect.height;
      if (!(w > 0 && h > 0)) return;
      var nextWidth = Math.min(w,h * aspect), nextHeight = nextWidth / aspect;
      if (w === width && h === height && nextWidth === fitWidth && nextHeight === fitHeight) return;
      if (fitWidth) gesture.reset();
      width = w; height = h; fitWidth = nextWidth; fitHeight = nextHeight;
      moveTo(x * fitWidth,y * fitHeight);
    }
    function limit(fit, visible) {
      // Keep part of the map within reach, including when panning at fit size.
      return (fit * scale + visible) / 2 - Math.min(48,fit * scale / 3,visible / 3);
    }
    function moveTo(px, py) {
      var horizontal = limit(fitWidth,width), vertical = limit(fitHeight,height);
      x = clamp(px,-horizontal,horizontal) / fitWidth;
      y = clamp(py,-vertical,vertical) / fitHeight;
      paint();
    }
    gesture = bind(viewport,{
      insideDialog:true, allowRotation:false, minScale:1, maxScale:8,
      shouldStart:function () { return fitWidth > 0; },
      onCameraStart:measure,
      getState:function () { return { x:x * fitWidth, y:y * fitHeight, scale:scale, angle:0 }; },
      setState:function (next) {
        scale = next.scale;
        moveTo(next.x,next.y);
      }
    });
    if (root.ResizeObserver) {
      observer = new root.ResizeObserver(measure);
      observer.observe(viewport);
    }
    if (root.addEventListener) root.addEventListener('resize',measure);
    return {
      setViewBox:function (box) { aspect = box[2] / box[3]; measure(); },
      fit:function () { gesture.reset(); x = 0; y = 0; scale = 1; paint(); },
      destroy:function () {
        destroyed = true;
        if (observer) observer.disconnect();
        if (root.removeEventListener) root.removeEventListener('resize',measure);
        gesture.destroy();
        layer.style.removeProperty('transform');
      }
    };
  }
  var api = { bind: bind, bindPreview: bindPreview, pinch: pinch, zoomAround: zoomAround, normalizeAngle: normalizeAngle, penLimits: PEN_LIMITS, penPolicy: penPolicy };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MobileGestures = api;
})(typeof window !== 'undefined' ? window : globalThis);
