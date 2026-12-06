/* One user preference and one update flow, with independent resource failures. */
(function (root) {
  'use strict';
  function create(host, maps, catalog) {
    var listeners = [], operation = null, initialization = null, phase = 'idle', callouts = host.MobileMapCallouts;
    function child(service) { return service && service.getState ? service.getState() : { ready: true, supported: false, canRetry: false, updates: [], message: '此版本不支持此类资料更新' }; }
    function getState() {
      var map = child(maps), icons = child(catalog), updates = (map.updates || []).slice();
      if (icons.update) updates.push({ id: 'annotation-catalog', kind: 'catalog', nameZh: '干员与道具图标', revision: icons.availableRevision, summary: icons.summary });
      var words = callouts && callouts.getState();
      if (words && words.update) updates.push({ id: 'map-callouts', kind: 'callouts', nameZh: '地图中文报点', revision: words.availableRevision });
      return { ready: !!map.ready && !!icons.ready, supported: !!map.supported || !!icons.supported, canRetry: !!map.canRetry || !!icons.canRetry, autoCheck: !!map.autoCheck,
        busy: phase !== 'idle' || !!map.busy || !!icons.busy, phase: phase !== 'idle' ? phase : map.busy ? map.phase : icons.busy ? icons.phase : 'idle', updates: updates, mapUpdates: map.updates || [], maps: map, catalog: icons,
        canCancel: !!(map.busy && map.taskSupport || icons.busy && icons.taskSupport),
        lastChecked: Math.max(map.lastChecked || 0, icons.lastChecked || 0, words && words.lastChecked || 0) || null, installedCount: map.installedCount || 0, lastInstalledIds: map.lastInstalledIds || [], progress: map.progress || (icons.busy ? { current: 1, total: 1, name: '干员与道具图标' } : null),
        callouts: words, message: '地图：' + (map.message || '可离线查看') + '\n图标：' + (icons.message || '可离线使用') + (words ? '\n报点：' + words.message : '') };
    }
    function emit() { listeners.slice().forEach(function (fn) { try { fn(getState()); } catch (error) {} }); }
    if (maps && maps.subscribe) maps.subscribe(emit);
    if (catalog && catalog.subscribe) catalog.subscribe(emit);
    if (callouts && host.addEventListener) host.addEventListener('r6-map-callouts-change', function (event) {
      if (event.detail && event.detail.packChanged) emit();
    });
    function initialize() {
      if (!initialization) initialization = Promise.allSettled([maps && maps.initialize ? maps.initialize() : null, catalog && catalog.initialize ? catalog.initialize() : null]).then(function () { emit(); return getState(); });
      return initialization;
    }
    function run(name, nextPhase, options) {
      if (operation) return operation;
      operation = (async function () {
        await initialize(); phase = nextPhase; emit();
        try {
          // Individual adapters contain failures; allSettled also isolates future adapters.
          var selected = name === 'installPending' && Array.isArray(options) ? options : null;
          await Promise.allSettled([
            maps && maps[name] && !(options && options.catalogOnly) && (!selected || selected.some(function (id) { return id !== 'annotation-catalog' && id !== 'map-callouts'; })) ? maps[name](options) : null,
            catalog && catalog[name] && (!selected || selected.indexOf('annotation-catalog') >= 0) ? catalog[name](options) : null,
            callouts && name === 'installPending' && (!selected || selected.indexOf('map-callouts') >= 0) ? callouts.installPending() : null
          ]);
        } finally { phase = 'idle'; emit(); }
        return getState();
      })().finally(function () { operation = null; });
      return operation;
    }
    return { initialize: initialize, getState: getState, check: function (options) { return run('check','checking',options); }, installPending: function (selected) { return run('installPending','installing',selected); },
      cancel: function () { return Promise.allSettled([maps && maps.cancel ? maps.cancel() : null, catalog && catalog.cancel ? catalog.cancel() : null]); },
      loadMap: function (meta) { return maps && maps.loadMap ? maps.loadMap(meta) : Promise.resolve(null); },
      rejectCached: function () { return maps && maps.rejectCached ? maps.rejectCached.apply(maps, arguments) : false; },
      setAutoCheck: function (enabled) { if (maps && maps.setAutoCheck) maps.setAutoCheck(enabled); emit(); return getState(); },
      subscribe: function (fn) { if (typeof fn !== 'function') return function () {}; listeners.push(fn); fn(getState()); return function () { var at = listeners.indexOf(fn); if (at >= 0) listeners.splice(at,1); }; }
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.MobileResourceUpdates = create(root, root.MobileMapUpdates, root.MobileCatalogUpdates);
})(typeof window !== 'undefined' ? window : globalThis);
