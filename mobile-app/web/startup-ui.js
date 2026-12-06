/* One startup owner: layout/orientation settle behind the mask, bounded even offline. */
(function (root) {
  'use strict';
  function create(options) {
    options = options || {};
    var host = options.host || root, doc = host.document, screen = doc.getElementById('startup-screen'), app = doc.getElementById('app');
    var now = options.now || function () { return host.Date.now(); }, started = now(), changed = started, ready = false, fontsReady = !doc.fonts, closed = false, timer = null, exitTimer = null;
    var minimum = options.minimum === undefined ? 2800 : options.minimum, maximum = options.maximum === undefined ? 4500 : options.maximum, quiet = 180;
    var resolveReveal, revealed = new Promise(function (resolve) { resolveReveal = resolve; });
    if (!screen || !app) return { layoutReady:function () {}, finish:function () {}, destroy:function () {}, isActive:function () { return false; }, whenReady:function (callback) { return Promise.resolve().then(callback); } };
    app.inert = true;
    function stopListening() { host.removeEventListener('resize', changedLayout); host.removeEventListener('r6-device-orientation', changedLayout); host.removeEventListener('pagehide', finish); }
    function finish(immediate) {
      if (closed) return;
      closed = true; host.clearTimeout(timer); stopListening(); app.inert = false;
      if (immediate === true) { screen.hidden = true; resolveReveal(); return; }
      screen.classList.add('startup-leaving');
      exitTimer = host.setTimeout(function () { screen.hidden = true; resolveReveal(); }, 240);
    }
    function check() {
      if (closed) return;
      var elapsed = now() - started;
      if (elapsed >= maximum || ready && fontsReady && elapsed >= minimum && now() - changed >= quiet) { finish(); return; }
      timer = host.setTimeout(check, 40);
    }
    function changedLayout() { changed = now(); }
    host.addEventListener('resize', changedLayout); host.addEventListener('r6-device-orientation', changedLayout); host.addEventListener('pagehide', finish);
    if (doc.fonts) Promise.resolve(doc.fonts.ready).then(function () { fontsReady = true; changedLayout(); }, function () { fontsReady = true; });
    check();
    return { layoutReady:function () { ready = true; changedLayout(); }, finish:finish, isActive:function () { return !closed; }, whenReady:function (callback) { return revealed.then(callback); }, destroy:function () { finish(true); host.clearTimeout(exitTimer); screen.hidden = true; resolveReveal(); } };
  }
  var api = { create:create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.MobileStartup = create(); root.MobileStartup.create = create; }
})(typeof window !== 'undefined' ? window : globalThis);
