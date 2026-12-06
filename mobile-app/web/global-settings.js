/* Device-wide preferences. Tactical records and map geometry remain elsewhere. */
(function (root) {
  'use strict';
  var KEY = 'r6calls.mobile.settings.v1';
  function orientation(value) { return value === 'auto' || value === 'landscape' || value === 'portrait'; }
  function pixels(value) { return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 128; }
  /* Rejected values fall back per field: a broken pen preference must never
     reset the direction or the icon size chosen by the same user. */
  function antiTouchValue(value) { return value === 'standard' || value === 'strict' || value === 'off'; }
  function sideKeyValue(value) { return value === 'temporary' || value === 'toggle' || value === 'off'; }
  function doubleTapValue(value) { return value === true; }
  function barrelValue(value) { return value === 'follow' || value === 'toggle' || value === 'undo' || value === 'off'; }
  function penModeValue(value) { return value === 'auto' || value === 'on' || value === 'off'; }
  /* One source for every pen term shown to the user. The settings section and
     the help paragraph both render from these strings, so the two can never
     name the same thing differently. */
  var PEN_COPY = {
    sectionTitle: '手写笔',
    antiTouchLabel: '防误触',
    antiTouchHint: '标准：识别笔接触、悬停后的误触；严格：扩大拦截范围；关闭：不拦截笔抬起后的手指。笔接触屏幕时仍优先用笔。',
    sideKeyLabel: '侧键',
    sideKeyHint: '临时橡皮：按住擦、松开回原工具；切换：每按一次在画笔与橡皮间切换；关闭：只用底栏橡皮。仅带侧键的笔型有效（M-Pencil 3 无侧键）。',
    penModeLabel: '绘画输入',
    penModeHint: '自动：近期用过笔时进入笔模式。笔模式只用笔画，单指移图。手模式也可用手指画，双指移图。',
    barrelDoubleTapLabel: '笔杆双击',
    barrelDoubleTapHint: '旧设置仅为兼容保留，当前不接管笔杆双击。',
    doubleTapLabel: '双击笔尖切换',
    doubleTapHint: '画笔或橡皮开启时，用笔尖快速轻点屏幕两次切换工具，默认关闭。此手势与笔杆双击不同。',
    sectionNote: '阈值未经真机标定，部分机型不上报悬停。握笔悬停时单指拖不动地图是正常的，可把笔移开再拖或用双指；严格档可能忽略正常手指操作。若与系统手势冲突，请关闭笔尖双击。',
    helpText: '手写笔：先开启画笔，在画笔工具栏切换“笔模式／手模式”。笔模式用笔画、单指移图；手模式手指也可画，双指移图。两种模式均可双指缩放旋转，防误触会暂时忽略掌触。',
    antiTouchOptions: [
      { value: 'standard', label: '标准' },
      { value: 'strict', label: '严格' },
      { value: 'off', label: '关闭' }
    ],
    sideKeyOptions: [
      { value: 'temporary', label: '临时橡皮' },
      { value: 'toggle', label: '切换' },
      { value: 'off', label: '关闭' }
    ],
    penModeOptions: [
      { value: 'auto', label: '自动' },
      { value: 'on', label: '笔模式' },
      { value: 'off', label: '手模式' }
    ],
    barrelDoubleTapOptions: [
      { value: 'follow', label: '跟随系统' },
      { value: 'toggle', label: '切换笔与橡皮' },
      { value: 'undo', label: '撤销上一笔' },
      { value: 'off', label: '关闭' }
    ],
    doubleTapOptions: [
      { value: 'off', label: '关闭' },
      { value: 'on', label: '开启' }
    ]
  };
  function createService(options) {
    var host = options && options.host || root, listeners = [], state = { version: 1, orientationMode: 'auto', iconDefaultPixels: 25, error: '', penAntiTouch: 'standard', penSideKey: 'temporary', penDoubleTap: false, penBarrelDoubleTap: 'follow', penMode: 'auto' };
    function nativeBridge() { return host.NativeAppSettings || null; }
    function snapshot() {
      return { version: 1, orientationMode: state.orientationMode, iconDefaultPixels: state.iconDefaultPixels, error: state.error,
        nativeOrientationSupported: !!(nativeBridge() && typeof nativeBridge().setOrientationMode === 'function') };
    }
    function penSnapshot() { return { antiTouch: state.penAntiTouch, sideKey: state.penSideKey, doubleTap: state.penDoubleTap }; }
    function deliver(listener) {
      try { listener(snapshot()); return true; }
      catch (error) {
        if (host.console && typeof host.console.error === 'function') host.console.error('Global settings subscriber failed', error);
        return false;
      }
    }
    function listenerError() { if (!state.error) state.error = '设置已保存，但部分界面未同步，请重新打开应用。'; }
    function publish() {
      var delivered = [], failed = false;
      listeners.slice().forEach(function (listener) { if (deliver(listener)) delivered.push(listener); else failed = true; });
      if (failed) { listenerError(); delivered.forEach(deliver); }
      return !failed;
    }
    function fail(message) { state.error = message; publish(); return false; }
    /* Optional pen fields are appended only when they differ from the default,
       so a device that never touched the pen section writes exactly the same
       record as before. `state` supplies the fields the caller left out. */
    function stored(value) {
      var record = {
        version: 1,
        orientationMode: value.orientationMode,
        iconDefaultPixels: value.iconDefaultPixels
      };
      var antiTouch = value.penAntiTouch === undefined ? state.penAntiTouch : value.penAntiTouch;
      var sideKey = value.penSideKey === undefined ? state.penSideKey : value.penSideKey;
      var doubleTap = value.penDoubleTap === undefined ? state.penDoubleTap : value.penDoubleTap;
      if (antiTouchValue(antiTouch) && antiTouch !== 'standard') record.penAntiTouch = antiTouch;
      if (sideKeyValue(sideKey) && sideKey !== 'temporary') record.penSideKey = sideKey;
      if (doubleTapValue(doubleTap)) record.penDoubleTap = true;
      var barrel = value.penBarrelDoubleTap === undefined ? state.penBarrelDoubleTap : value.penBarrelDoubleTap;
      if (barrelValue(barrel) && barrel !== 'follow') record.penBarrelDoubleTap = barrel;
      var penMode = value.penMode === undefined ? state.penMode : value.penMode;
      if (penModeValue(penMode) && penMode !== 'auto') record.penMode = penMode;
      return JSON.stringify(record);
    }
    function persist(value) { host.localStorage.setItem(KEY, stored(value)); }
    try {
      var saved = JSON.parse(host.localStorage.getItem(KEY) || 'null');
      if (saved && saved.version === 1 && orientation(saved.orientationMode) && pixels(saved.iconDefaultPixels)) {
        state.orientationMode = saved.orientationMode; state.iconDefaultPixels = saved.iconDefaultPixels;
      }
      if (saved && saved.version === 1) {
        if (antiTouchValue(saved.penAntiTouch)) state.penAntiTouch = saved.penAntiTouch;
        if (sideKeyValue(saved.penSideKey)) state.penSideKey = saved.penSideKey;
        if (doubleTapValue(saved.penDoubleTap)) state.penDoubleTap = true;
        if (barrelValue(saved.penBarrelDoubleTap)) state.penBarrelDoubleTap = saved.penBarrelDoubleTap;
        if (penModeValue(saved.penMode)) state.penMode = saved.penMode;
      }
    } catch (error) { state.error = '无法读取全局设置，暂用默认值；可重新调整后保存。'; }
    function nativeMode() {
      var bridge = nativeBridge();
      if (!bridge || typeof bridge.getOrientationMode !== 'function') return null;
      var value = bridge.getOrientationMode();
      if (!orientation(value)) throw new Error('设备返回的方向设置无效');
      return value;
    }
    // The Android preference is authoritative and is readable before page-ready.
    try { var initial = nativeMode(); if (initial) state.orientationMode = initial; }
    catch (error) { state.orientationMode = 'auto'; state.error = '无法读取设备方向设置，暂用自动模式。'; }
    function setOrientationMode(value) {
      if (!orientation(value)) return fail('请选择自动、横屏或竖屏。');
      var bridge = nativeBridge();
      if (bridge) {
        if (typeof bridge.setOrientationMode !== 'function') return fail('当前安装包暂不能保存屏幕方向，请重新打开应用。');
        var result;
        try {
          var reply = bridge.setOrientationMode(value);
          result = typeof reply === 'string' ? JSON.parse(reply) : reply;
        } catch (error) {
          try { var actual = nativeMode(); if (actual) state.orientationMode = actual; } catch (ignored) {}
          return fail('屏幕方向未能保存，请重试。');
        }
        if (!result || result.ok !== true || result.orientationMode !== value) {
          if (result && orientation(result.orientationMode)) state.orientationMode = result.orientationMode;
          return fail(result && result.message || '屏幕方向未能保存，请重试。');
        }
        state.orientationMode = value;
        try { persist(state); }
        catch (error) { return fail('设备方向已保存；本地设置镜像未保存，请稍后重试。'); }
      } else {
        try { persist({ orientationMode: value, iconDefaultPixels: state.iconDefaultPixels }); }
        catch (error) { return fail('设置保存失败，方向偏好未修改，请检查可用存储后重试。'); }
        state.orientationMode = value;
      }
      state.error = ''; return publish();
    }
    function setIconDefaultPixels(value) {
      if (!pixels(value)) return fail('默认图标大小请输入1至128之间的整数。');
      try { persist({ orientationMode: state.orientationMode, iconDefaultPixels: value }); }
      catch (error) { return fail('设置保存失败，默认图标大小未修改，请检查可用存储后重试。'); }
      state.iconDefaultPixels = value; state.error = ''; return publish();
    }
    function setPenAntiTouch(value) {
      if (!antiTouchValue(value)) return fail('请选择手写笔防误触档位：标准、严格或关闭。');
      try { persist({ orientationMode: state.orientationMode, iconDefaultPixels: state.iconDefaultPixels, penAntiTouch: value }); }
      catch (error) { return fail('设置保存失败，手写笔防误触档位未修改，请检查可用存储后重试。'); }
      state.penAntiTouch = value; state.error = ''; return publish();
    }
    function setPenSideKey(value) {
      if (!sideKeyValue(value)) return fail('请选择手写笔侧键方式：临时橡皮、切换或关闭。');
      try { persist({ orientationMode: state.orientationMode, iconDefaultPixels: state.iconDefaultPixels, penSideKey: value }); }
      catch (error) { return fail('设置保存失败，手写笔侧键方式未修改，请检查可用存储后重试。'); }
      state.penSideKey = value; state.error = ''; return publish();
    }
    function setPenDoubleTap(value) {
      if (typeof value !== 'boolean') return fail('手写笔双击设置无效，请重试。');
      try { persist({ orientationMode: state.orientationMode, iconDefaultPixels: state.iconDefaultPixels, penDoubleTap: value }); }
      catch (error) { return fail('设置保存失败，手写笔双击设置未修改，请检查可用存储后重试。'); }
      state.penDoubleTap = value; state.error = ''; return publish();
    }
    function setPenBarrelDoubleTap(value) {
      if (!barrelValue(value)) return fail('请选择笔杆双击方式：跟随系统、切换工具、撤销或关闭。');
      try { persist({ orientationMode: state.orientationMode, iconDefaultPixels: state.iconDefaultPixels, penAntiTouch: state.penAntiTouch, penSideKey: state.penSideKey, penDoubleTap: state.penDoubleTap, penBarrelDoubleTap: value }); }
      catch (error) { return fail('设置保存失败，笔杆双击方式未修改，请检查可用存储后重试。'); }
      state.penBarrelDoubleTap = value; state.error = ''; return publish();
    }
    function setPenMode(value) {
      if (!penModeValue(value)) return fail('请选择笔模式：自动、始终或关闭。');
      try { persist({ orientationMode: state.orientationMode, iconDefaultPixels: state.iconDefaultPixels, penAntiTouch: state.penAntiTouch, penSideKey: state.penSideKey, penDoubleTap: state.penDoubleTap, penBarrelDoubleTap: state.penBarrelDoubleTap, penMode: value }); }
      catch (error) { return fail('设置保存失败，笔模式未修改，请检查可用存储后重试。'); }
      state.penMode = value; state.error = ''; return publish();
    }
    return {
      getState: snapshot,
      getPenSettings: penSnapshot,
      subscribe: function (listener) {
        if (typeof listener !== 'function') throw new Error('全局设置订阅无效');
        listeners.push(listener);
        if (!deliver(listener)) { listenerError(); listeners.slice().forEach(function (other) { if (other !== listener) deliver(other); }); }
        return function () { var index = listeners.indexOf(listener); if (index >= 0) listeners.splice(index, 1); };
      },
      setOrientationMode: setOrientationMode,
      setIconDefaultPixels: setIconDefaultPixels,
      setPenAntiTouch: setPenAntiTouch,
      setPenSideKey: setPenSideKey,
      setPenDoubleTap: setPenDoubleTap,
      getBarrelDoubleTap: function () { return state.penBarrelDoubleTap; },
      getPenMode: function () { return state.penMode; },
      setPenMode: setPenMode,
      setPenBarrelDoubleTap: setPenBarrelDoubleTap,
      refreshNative: function () {
        try { var value = nativeMode(); if (value) state.orientationMode = value; state.error = ''; return publish(); }
        catch (error) { return fail('无法读取设备方向设置，请重试。'); }
      }
    };
  }
  function createUI(options) {
    var service = options.service, doc = options.document || root.document, host = doc.defaultView || root;
    var iconNames = host.MobileIconLabels && host.MobileIconLabels.attach(doc);
    var nodes = {}, active = false, suspended = false, opener = null, childOpener = null, disposed = false, removes = [];
    ['global-settings-open','global-settings-dialog','global-settings-close','settings-orientation','settings-icon-size','settings-icon-size-number','settings-status'].forEach(function (id) {
      nodes[id] = doc.getElementById(id); if (!nodes[id]) throw new Error('全局设置组件缺失：' + id);
    });
    // The pen section is optional so a host page without it still validates.
    ['settings-pen-mode','settings-pen-anti-touch','settings-pen-side-key','settings-pen-double-tap','settings-pen-barrel-double-tap'].forEach(function (id) {
      nodes[id] = doc.getElementById(id);
    });
    function listen(node, name, callback) { node.addEventListener(name, callback); removes.push(function () { node.removeEventListener(name, callback); }); }
    function focus(node) {
      if (!node || !node.focus || node.disabled) return;
      try { node.focus({ preventScroll: true }); } catch (error) { node.focus(); }
    }
    function setText(node, value) { if (node.textContent !== value) node.textContent = value; }
    function fillOptions(node, options) {
      if (!node) return;
      Array.prototype.slice.call(node.options || []).forEach(function (option) { node.removeChild(option); });
      options.forEach(function (entry) {
        var option = doc.createElement('option');
        option.value = entry.value; option.textContent = entry.label;
        node.appendChild(option);
      });
    }
    function copyAll() {
      // Both dialogs read from PEN_COPY: one term, one place.
      Array.prototype.forEach.call(doc.querySelectorAll('[data-pen-copy]'), function (node) {
        var key = node.getAttribute('data-pen-copy');
        if (key && typeof PEN_COPY[key] === 'string') setText(node, PEN_COPY[key]);
      });
      fillOptions(nodes['settings-pen-mode'], PEN_COPY.penModeOptions);
      fillOptions(nodes['settings-pen-anti-touch'], PEN_COPY.antiTouchOptions);
      fillOptions(nodes['settings-pen-side-key'], PEN_COPY.sideKeyOptions);
      fillOptions(nodes['settings-pen-double-tap'], PEN_COPY.doubleTapOptions);
      fillOptions(nodes['settings-pen-barrel-double-tap'], PEN_COPY.barrelDoubleTapOptions);
    }
    function renderPen() {
      if (disposed || typeof service.getPenSettings !== 'function') return;
      var pen = service.getPenSettings();
      var antiTouch = nodes['settings-pen-anti-touch'], sideKey = nodes['settings-pen-side-key'], doubleTap = nodes['settings-pen-double-tap'];
      if (antiTouch && antiTouch.value !== pen.antiTouch) antiTouch.value = pen.antiTouch;
      if (sideKey && sideKey.value !== pen.sideKey) sideKey.value = pen.sideKey;
      if (doubleTap) { var wanted = pen.doubleTap ? 'on' : 'off'; if (doubleTap.value !== wanted) doubleTap.value = wanted; }
      var modeSelect = nodes['settings-pen-mode'], modeWanted = typeof service.getPenMode === 'function' ? service.getPenMode() : 'auto';
      if (modeSelect && modeSelect.value !== modeWanted) modeSelect.value = modeWanted;
      var barrel = nodes['settings-pen-barrel-double-tap'], barrelWanted = typeof service.getBarrelDoubleTap === 'function' ? service.getBarrelDoubleTap() : 'follow';
      if (barrel && barrel.value !== barrelWanted) barrel.value = barrelWanted;
    }
    function render(state) {
      if (disposed) return;
      if (nodes['settings-orientation'].value !== state.orientationMode) nodes['settings-orientation'].value = state.orientationMode;
      if (nodes['settings-icon-size'].value !== String(state.iconDefaultPixels)) nodes['settings-icon-size'].value = String(state.iconDefaultPixels);
      if (doc.activeElement !== nodes['settings-icon-size-number'] && nodes['settings-icon-size-number'].value !== String(state.iconDefaultPixels)) nodes['settings-icon-size-number'].value = String(state.iconDefaultPixels);
      setText(nodes['settings-status'], state.error || '');
      nodes['settings-status'].classList.toggle('has-error', !!state.error);
      if (nodes['settings-status'].getAttribute('role') !== 'status') nodes['settings-status'].setAttribute('role', 'status');
      renderPen();
    }
    function shown(value) {
      nodes['global-settings-dialog'].hidden = !value;
      nodes['global-settings-open'].setAttribute('aria-expanded', String(value));
    }
    function open() {
      if (disposed) return false;
      if (active) { if (suspended) return resume(); focus(nodes['global-settings-close']); return true; }
      if (typeof options.beforeOpen === 'function' && options.beforeOpen() === false) return false;
      opener = doc.activeElement && doc.activeElement !== doc.body ? doc.activeElement : nodes['global-settings-open'];
      active = true; suspended = false; shown(true); render(service.getState()); focus(nodes['global-settings-close']); return true;
    }
    function close() {
      if (!active) return false;
      if (iconNames) iconNames.close();
      active = suspended = false; childOpener = null; shown(false);
      if (typeof options.onClose === 'function') options.onClose();
      focus(opener && opener.isConnected ? opener : nodes['global-settings-open']); opener = null; return true;
    }
    function suspend() {
      if (!active || suspended || disposed) return false;
      childOpener = doc.activeElement && nodes['global-settings-dialog'].contains(doc.activeElement) ? doc.activeElement : nodes['global-settings-close'];
      suspended = true; shown(false); return true;
    }
    function resume() {
      if (!active || !suspended || disposed) return false;
      suspended = false; shown(true); render(service.getState()); focus(childOpener && childOpener.isConnected ? childOpener : nodes['global-settings-close']); childOpener = null; return true;
    }
    function back() {
      return active && !suspended && (iconNames && iconNames.back() || close());
    }
    function enabledControls() {
      return Array.prototype.filter.call(nodes['global-settings-dialog'].querySelectorAll('button,input,select,textarea,summary,[tabindex]'), function (node) {
        if (node.disabled || node.tabIndex < 0 || node.closest('[hidden],[inert]')) return false;
        var ancestor = node.parentElement;
        while (ancestor && ancestor !== nodes['global-settings-dialog']) {
          if (ancestor.tagName === 'DETAILS' && !ancestor.open) {
            var summary = Array.prototype.find.call(ancestor.children, function (child) { return child.tagName === 'SUMMARY'; });
            if (!summary || node !== summary && !summary.contains(node)) return false;
          }
          ancestor = ancestor.parentElement;
        }
        return true;
      });
    }
    function numberValue(finalize) {
      var raw = nodes['settings-icon-size-number'].value, value = Number(raw);
      if (!finalize && (!raw.trim() || !pixels(value))) return;
      service.setIconDefaultPixels(value);
    }
    listen(nodes['global-settings-open'], 'click', open);
    listen(nodes['global-settings-close'], 'click', close);
    listen(nodes['settings-orientation'], 'change', function () { service.setOrientationMode(nodes['settings-orientation'].value); });
    listen(nodes['settings-icon-size'], 'input', function () { service.setIconDefaultPixels(Number(nodes['settings-icon-size'].value)); });
    listen(nodes['settings-icon-size-number'], 'input', function () { numberValue(false); });
    listen(nodes['settings-icon-size-number'], 'change', function () { numberValue(true); });
    listen(nodes['settings-icon-size-number'], 'blur', function () { nodes['settings-icon-size-number'].value = String(service.getState().iconDefaultPixels); });
    if (nodes['settings-pen-mode']) listen(nodes['settings-pen-mode'], 'change', function () { service.setPenMode(nodes['settings-pen-mode'].value); });
    if (nodes['settings-pen-anti-touch']) listen(nodes['settings-pen-anti-touch'], 'change', function () { service.setPenAntiTouch(nodes['settings-pen-anti-touch'].value); });
    if (nodes['settings-pen-side-key']) listen(nodes['settings-pen-side-key'], 'change', function () { service.setPenSideKey(nodes['settings-pen-side-key'].value); });
    if (nodes['settings-pen-double-tap']) listen(nodes['settings-pen-double-tap'], 'change', function () { service.setPenDoubleTap(nodes['settings-pen-double-tap'].value === 'on'); });
    if (nodes['settings-pen-barrel-double-tap']) listen(nodes['settings-pen-barrel-double-tap'], 'change', function () { service.setPenBarrelDoubleTap(nodes['settings-pen-barrel-double-tap'].value); });
    listen(doc, 'keydown', function (event) {
      if (event.defaultPrevented || !active || suspended || disposed) return;
      if (event.key === 'Escape') { if (back()) event.preventDefault(); return; }
      if (event.key !== 'Tab') return;
      var controls = enabledControls(); if (!controls.length) return;
      var index = controls.indexOf(doc.activeElement), next = event.shiftKey ? index <= 0 ? controls.length - 1 : index - 1 : index < 0 || index >= controls.length - 1 ? 0 : index + 1;
      event.preventDefault(); focus(controls[next]);
    });
    copyAll();
    var unsubscribe = service.subscribe(render);
    shown(false);
    return {
      open: open, close: close, isOpen: function () { return active; },
      suspend: suspend, resume: resume, isSuspended: function () { return active && suspended; },
      handleBack: back,
      destroy: function () {
        if (disposed) return;
        close(); disposed = true; unsubscribe(); if (iconNames) iconNames.destroy(); removes.forEach(function (remove) { remove(); }); removes = [];
      }
    };
  }
  var api = { STORAGE_KEY: KEY, createService: createService, createUI: createUI, PEN_COPY: PEN_COPY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MobileGlobalSettings = api;
})(typeof window !== 'undefined' ? window : globalThis);
