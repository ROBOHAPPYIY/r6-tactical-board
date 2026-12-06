/* Keep startup failures visible even on an outdated Android WebView. */
(function () {
  function fail(message) {
    if (window.MobileStartup) window.MobileStartup.finish(true);
    var startup = document.getElementById('startup-screen'); if (startup) startup.hidden = true;
    var app = document.getElementById('app'); if (app) app.inert = false;
    var panel = document.getElementById('map-message');
    if (!panel) return;
    panel.hidden = false;
    document.getElementById('loading-ring').hidden = true;
    var running = window.mobileApp && document.getElementById('map-left').querySelector('.mobile-map-svg');
    document.getElementById('message-title').textContent = running ? '地图操作出现异常' : '地图组件未能启动';
    document.getElementById('message-detail').textContent = String(message || '请重新载入。如仍异常，请更新系统 Android WebView 后重试。');
    document.getElementById('retry-map').hidden = false;
  }
  window.addEventListener('error', function (event) {
    // Browser ResizeObserver scheduling notices do not mean the map failed.
    // Keep genuine script/runtime errors visible, including after startup.
    if (/^ResizeObserver loop (?:limit exceeded|completed with undelivered notifications\.?)$/.test(event.message || '')) return;
    if (event.message) fail(event.message);
    else if (event.target && event.target.tagName === 'SCRIPT') fail('安装包中的组件未能读取，请重新安装完整 APK。');
  }, true);
  window.addEventListener('unhandledrejection', function (event) { fail(event.reason && event.reason.message || event.reason); });
  document.getElementById('retry-map').addEventListener('click', function () { if (!window.mobileApp) location.reload(); });
  setTimeout(function () {
    var panel = document.getElementById('map-message');
    if (panel && !panel.hidden && !document.getElementById('loading-ring').hidden) fail('地图载入时间较长，请重试。如仍异常，请更新系统 Android WebView 后重试。');
  }, 30000);
})();
