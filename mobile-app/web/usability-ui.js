/* Short-lived feedback and copyable attribution; no tactical persistence. */
(function (root) {
  'use strict';
  function create(options) {
    options = options || {}; var doc = options.document || root.document, host = doc.defaultView || root;
    var box = doc.getElementById('app-notice'), message = doc.getElementById('app-notice-text'), button = doc.getElementById('app-notice-action');
    var timer = null, serial = 0, action = null, removes = [], disposed = false;
    function hide() { serial++; host.clearTimeout(timer); timer = null; action = null; if (box) box.hidden = true; }
    function show(text, settings) {
      settings = settings || {}; hide(); if (!box || disposed) return;
      message.textContent = String(text); action = typeof settings.action === 'function' ? settings.action : null;
      button.hidden = !action; button.textContent = settings.label || '撤销'; box.hidden = false;
      var token = serial; timer = host.setTimeout(function () { if (serial === token) hide(); }, settings.duration || 5000);
    }
    function listen(node, event, callback) { if (!node) return; node.addEventListener(event, callback); removes.push(function () { node.removeEventListener(event, callback); }); }
    listen(button, 'click', function () { var callback = action; hide(); if (callback) callback(); });
    Array.prototype.forEach.call(doc.querySelectorAll('[data-copy-source]'), function (control) {
      listen(control, 'click', function () {
        var value = control.getAttribute('data-copy-source'), ticket = ++serial; host.clearTimeout(timer);
        // Text remains selectable when either clipboard path is unavailable.
        function fallback() {
          if (disposed || ticket !== serial) return;
          var field = doc.createElement('textarea'); field.value = value; field.setAttribute('readonly',''); field.className = 'clipboard-helper'; doc.body.appendChild(field); field.select();
          var copied = false; try { copied = !!(doc.execCommand && doc.execCommand('copy')); } catch (ignored) {} field.remove();
          show(copied ? '网址已复制，可在浏览器打开' : '请长按网址复制，在浏览器访问');
          try { control.focus({preventScroll:true}); } catch (ignored) {}
        }
        try {
          if (host.navigator.clipboard && host.navigator.clipboard.writeText) Promise.resolve(host.navigator.clipboard.writeText(value)).then(function () { if (!disposed && ticket === serial) show('网址已复制，可在浏览器打开'); }, fallback);
          else fallback();
        } catch (error) { fallback(); }
      });
    });
    return { show:show, hide:hide, contains:function (target) { return !!(box && target && box.contains(target)); }, destroy:function () { hide(); disposed = true; removes.forEach(function (remove) { remove(); }); removes = []; } };
  }
  var api = { create:create }; if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MobileUsabilityUI = api;
})(typeof window !== 'undefined' ? window : globalThis);
