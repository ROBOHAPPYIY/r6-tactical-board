/* Native task observation. Closing a panel never cancels an update. */
(function (root) {
  'use strict';
  var sequence = 0;
  function create(host, request, base, onProgress, enabled) {
    var active = null;
    var later = host.setTimeout ? host.setTimeout.bind(host) : setTimeout;
    var clear = host.clearTimeout ? host.clearTimeout.bind(host) : clearTimeout;
    var now = host.performance && typeof host.performance.now === 'function' ? host.performance.now.bind(host.performance) : Date.now;
    function publish(job, value) {
      if (active !== job || job.finished || !value || typeof value !== 'object') return;
      if (value.id === job.id && value.state === 'running' && value.phase && value.phase !== 'idle') {
        var bytes = Number.isFinite(value.transferredBytes) ? value.transferredBytes : Number.isFinite(value.bytes) ? value.bytes : 0;
        if (value.phase !== job.phase || value.name !== job.name || bytes > job.bytes) {
          job.lastActivity = now();
          job.phase = value.phase;
          job.name = value.name;
          job.bytes = bytes;
        }
      }
      if (typeof onProgress === 'function') onProgress(value);
    }
    function poll(job) {
      if (active !== job || job.finished) return;
      request(base + '/task?task=' + encodeURIComponent(job.id), false, 5000).then(function (value) {
        publish(job, value.task);
      }, function () { /* A progress failure cannot fail the resource transaction. */ }).then(function () {
        if (active === job && !job.finished) job.timer = later(function () { poll(job); }, 400);
      });
    }
    async function run(path, text, timeout) {
      if (!enabled()) return request(path, text, timeout);
      var job = { id: 'web-' + Date.now().toString(36) + '-' + (++sequence), timer: null, finished: false,
        lastActivity: now(), phase: '', name: '', bytes: 0 };
      active = job;
      job.timer = later(function () { poll(job); }, 100);
      function idleFor() { return Math.max(0, now() - job.lastActivity); }
      try { return await request(path + (path.indexOf('?') < 0 ? '?' : '&') + 'task=' + encodeURIComponent(job.id), text, timeout, idleFor); }
      catch (error) {
        // A lost/timed-out WebView request must also ask the native producer to
        // stop. Native publication fences retain an already committed success.
        try { await request(base + '/cancel?task=' + encodeURIComponent(job.id), false, 5000); } catch (ignored) {}
        throw error;
      }
      finally {
        job.finished = true;
        if (job.timer !== null) clear(job.timer);
        if (active === job) active = null;
      }
    }
    async function cancel() {
      var job = active;
      if (!job || !enabled()) return false;
      var value = await request(base + '/cancel?task=' + encodeURIComponent(job.id), false, 10000);
      publish(job, value.task);
      return true;
    }
    return { run: run, cancel: cancel };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.MobileUpdateTask = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
