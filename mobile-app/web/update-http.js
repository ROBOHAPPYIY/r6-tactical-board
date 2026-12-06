/* Shared transport only; adapters own validation, versions and publication. */
(function (root) {
  'use strict';
  function create(host, messages) {
    messages = messages || {};
    function failure(response, message) {
      var error = new Error(message);
      error.status = response.status;
      return error;
    }
    return async function request(path, text, timeout, idleFor) {
      if (typeof host.fetch !== 'function') throw new Error(messages.unsupported);
      var controller = typeof host.AbortController === 'function' ? new host.AbortController() : null, timer;
      var later = host.setTimeout ? host.setTimeout.bind(host) : setTimeout, clear = host.clearTimeout ? host.clearTimeout.bind(host) : clearTimeout;
      try {
        return await Promise.race([
          Promise.resolve().then(async function () {
            var response = await host.fetch(path, { method: 'GET', cache: 'no-store', credentials: 'omit', signal: controller ? controller.signal : undefined });
            if (text) { if (!response.ok) throw failure(response, messages.textFailure); return response.text(); }
            var value;
            try { value = await response.json(); } catch (error) { if (messages.invalidJson) throw new Error(messages.invalidJson); throw error; }
            if (!response.ok || !value || value.ok !== true) throw failure(response, value && value.error || messages.failure);
            return value;
          }),
          new Promise(function (resolve, reject) {
            var limit = timeout || 30000;
            function expire() {
              var remaining = idleFor ? limit - idleFor() : 0;
              if (remaining > 0) {
                timer = later(expire, Math.min(remaining, limit));
                return;
              }
              if (controller) controller.abort();
              reject(new Error('连接超时，请稍后重试'));
            }
            timer = later(expire, limit);
          })
        ]);
      } finally { if (timer !== undefined) clear(timer); }
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.MobileUpdateHttp = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
