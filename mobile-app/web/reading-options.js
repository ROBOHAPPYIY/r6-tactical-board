/* Help text only: device preference, never a map or tactical-data transform. */
(function (root) {
  'use strict';
  var KEY = 'r6calls.mobile.helpReading.v1', SCALES = [100, 125, 150];
  function create(options) {
    options = options || {};
    var doc = options.document || root.document, host = doc.defaultView || root;
    var dialog = doc.getElementById('help-dialog'), control = doc.getElementById('help-text-scale'), status = doc.getElementById('help-reading-status');
    var scale = 100, disposed = false;
    if (!dialog || !control) return { destroy: function () {} };
    function render(message) {
      dialog.style.setProperty('--help-text-size', String(14 * scale / 100) + 'px');
      dialog.classList.toggle('help-large-text', scale > 100);
      control.value = String(scale);
      if (status) status.textContent = message || '';
    }
    try {
      var saved = JSON.parse(host.localStorage.getItem(KEY) || 'null');
      if (saved && saved.version === 1 && SCALES.indexOf(saved.scale) !== -1) scale = saved.scale;
    } catch (error) { render('阅读偏好未能读取，暂用标准字号。'); }
    render(status && status.textContent);
    function change() {
      if (disposed) return;
      var next = Number(control.value);
      if (SCALES.indexOf(next) === -1) { render('请选择标准、大字或更大。'); return; }
      try { host.localStorage.setItem(KEY, JSON.stringify({ version: 1, scale: next })); }
      catch (error) { render('字号未能保存，请重试。'); return; }
      scale = next; render();
    }
    control.addEventListener('change', change);
    return { destroy: function () { disposed = true; control.removeEventListener('change', change); } };
  }
  var api = { STORAGE_KEY: KEY, create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MobileReadingOptions = api;
})(typeof window !== 'undefined' ? window : globalThis);
