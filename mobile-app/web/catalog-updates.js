/* Validated data only. New catalogue entries reuse the installed interaction code. */
(function (root) {
  'use strict';
  var http = typeof module !== 'undefined' && module.exports ? require('./update-http.js') : root.MobileUpdateHttp;
  var taskFactory = typeof module !== 'undefined' && module.exports ? require('./update-task.js') : root.MobileUpdateTask;
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function revision(value) { return typeof value === 'string' && /^[a-f0-9]{64}$/i.test(value); }
  function create(host) {
    var bundled = host.MobileAnnotationCatalog || { version: 1, operators: [], items: [] }, trustedIcons = new Set();
    bundled.operators.concat(bundled.items).forEach(function (item) { trustedIcons.add(item.icon); });
    var listeners = [], operation = null, initialization = null, pending = null;
    var savedChecks = {};
    try { savedChecks = JSON.parse(host.localStorage.getItem('r6calls.mobile.catalogChecks.v1') || '{}') || {}; } catch (error) {}
    var state = { ready: false, supported: typeof host.fetch === 'function', canRetry: typeof host.fetch === 'function', busy: false, phase: 'idle', revision: null, availableRevision: null, update: false, summary: null, lastInstalledChange: null, lastChecked: Number.isFinite(savedChecks.lastChecked) ? savedChecks.lastChecked : null, lastDeepChecked: Number.isFinite(savedChecks.lastDeepChecked) ? savedChecks.lastDeepChecked : null, deferred: false, message: '', taskSupport: false, deepCheckSupport: false, transfer: null, cancelRequested: false };
    function getState() { return copy(state); }
    function clearAvailableUpdate() {
      state.update = false;
      state.availableRevision = null;
      state.summary = null;
    }
    function emit() { listeners.slice().forEach(function (fn) { try { fn(getState()); } catch (error) {} }); }
    function text(value, optional) { return optional && value == null || typeof value === 'string' && !!value.trim() && value.length <= 240; }
    function id(value) { return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(value); }
    function png(value) {
      if (trustedIcons.has(value)) return true;
      if (typeof value !== 'string' || value.length > 1398130 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) return false;
      var bytes;
      try { bytes = host.atob(value.slice(22)); } catch (error) { return false; }
      if (bytes.length < 33 || bytes.length > 1048576 || bytes.slice(0,8) !== '\x89PNG\r\n\x1a\n' || bytes.slice(12,16) !== 'IHDR') return false;
      function uint(offset) { return bytes.charCodeAt(offset) * 16777216 + bytes.charCodeAt(offset + 1) * 65536 + bytes.charCodeAt(offset + 2) * 256 + bytes.charCodeAt(offset + 3); }
      var width = uint(16), height = uint(20);
      return width > 0 && height > 0 && width <= 2048 && height <= 2048 && width * height <= 4194304;
    }
    function validate(value) {
      if (!value || value.version !== 1 || !Array.isArray(value.operators) || !Array.isArray(value.items) || value.operators.length > 256 || value.items.length > 2048 || !value.operators.length || !value.items.length || JSON.stringify(value).length > 33554432) throw new Error('图标目录格式或版本不兼容');
      var operators = Object.create(null), items = Object.create(null), result = { version: 1, source: typeof value.source === 'string' ? value.source.slice(0,240) : 'R6 Calls', operators: [], items: [] };
      function common(entry) {
        if (!entry || !id(entry.id) || !text(entry.name) || !text(entry.nameZh, true) || ['attack','defense'].indexOf(entry.side) < 0 || !png(entry.icon)) throw new Error('图标目录条目或图像无效');
        var item = { id: entry.id, name: entry.name.trim(), side: entry.side, icon: entry.icon };
        if (entry.nameZh) item.nameZh = entry.nameZh.trim();
        if (entry.retired !== undefined && typeof entry.retired !== 'boolean') throw new Error('图标目录在用状态无效');
        if (entry.retired) item.retired = true;
        return item;
      }
      value.operators.forEach(function (entry) {
        var item = common(entry); if (operators[item.id]) throw new Error('干员编号重复'); operators[item.id] = item; result.operators.push(item);
      });
      value.items.forEach(function (entry) {
        var item = common(entry);
        if (items[item.id] || ['operator','ability','equipment','structure'].indexOf(entry.kind) < 0) throw new Error('图标编号重复或交互类型不兼容');
        item.kind = entry.kind;
        if (item.kind === 'operator' || item.kind === 'ability') {
          if (!operators[entry.operatorId] || operators[entry.operatorId].side !== item.side) throw new Error('图标所属干员无效');
          item.operatorId = entry.operatorId;
        } else if (entry.operatorId != null) throw new Error('通用图标不应指定专属干员');
        if (item.kind === 'structure') {
          if (['reinforce','barricade'].indexOf(entry.structure) < 0) throw new Error('工事类型不兼容');
          item.structure = entry.structure;
        } else if (entry.structure != null) throw new Error('点位图标不应指定工事类型');
        if (entry.subAbility != null) { if (typeof entry.subAbility !== 'boolean' || item.kind !== 'ability') throw new Error('子技能类型无效'); item.subAbility = entry.subAbility; }
        items[item.id] = item; result.items.push(item);
      });
      // A catalogue cannot strand an old saved icon or reinterpret a line as a point.
      (host.MobileAnnotationCatalog || bundled).operators.forEach(function (old) { if (!operators[old.id] || operators[old.id].side !== old.side) throw new Error('更新未保留已有干员'); });
      (host.MobileAnnotationCatalog || bundled).items.forEach(function (old) { var item = items[old.id]; if (!item || item.kind !== old.kind || item.side !== old.side || item.structure !== old.structure || item.operatorId !== old.operatorId) throw new Error('更新未保留已有图标的交互类型'); });
      return result;
    }
    var transport = http.create(host, { unsupported: '此环境不支持资料更新', failure: '图标资料请求失败' });
    function request(path, timeout) { return transport(path, false, timeout); }
    var task = taskFactory && taskFactory.create ? taskFactory.create(host, transport, '/api/catalog', function (value) { state.transfer = value; emit(); }, function () { return state.taskSupport; }) : { run: transport, cancel: function () { return Promise.resolve(false); } };
    function canApply() {
      if (host.MobileMapExport && host.MobileMapExport.isBusy && host.MobileMapExport.isBusy()) return false;
      return typeof api.canApply !== 'function' || api.canApply();
    }
    function applyPending() {
      if (!pending || !canApply()) return false;
      host.MobileAnnotationCatalog = pending.catalog; state.revision = pending.revision; pending = null; state.deferred = false;
      state.message = '干员与道具图标已更新，可离线使用';
      if (typeof host.dispatchEvent === 'function' && typeof host.CustomEvent === 'function') host.dispatchEvent(new host.CustomEvent('r6-annotation-catalog-change', { detail: { revision: state.revision } }));
      emit(); return true;
    }
    function stage(value, generation, receipt) {
      if (!revision(generation)) throw new Error('图标目录校验信息无效');
      pending = { catalog: validate(value), revision: generation.toLowerCase() };
      state.lastInstalledChange = installedChange(receipt);
      if (!applyPending()) { state.deferred = true; state.message = '图标资料已下载，关闭属性面板或等待导出完成后生效'; }
    }
    function initialize() {
      if (initialization) return initialization;
      initialization = (async function () {
        try {
          var response = await request('/api/catalog/status', 15000);
          if (!Object.prototype.hasOwnProperty.call(response,'catalog') || response.catalog == null && response.revision != null) throw new Error('本地图标目录格式无效');
          if (response.catalog != null) stage(response.catalog, response.revision, response.lastInstalledChange);
          state.calloutSupport = response.calloutSupport === true; state.taskSupport = response.taskSupport === true; state.deepCheckSupport = response.deepCheckSupport === true;
          state.supported = true; state.message = response.catalog ? state.message : '可检查干员与道具图标更新，内置图标可离线使用';
        } catch (error) { state.supported = false; state.message = '图标更新暂不可用，保留现有图标：' + error.message; }
        state.ready = true; emit(); return getState();
      })();
      return initialization;
    }
    function changeDetails(value) {
      if (!value || typeof value !== 'object') return null;
      function entry(item) {
        return item && id(item.id) && text(item.name) && (item.nameZh === '' || text(item.nameZh, true)) && (item.side === 'attack' || item.side === 'defense');
      }
      function skill(item) { return entry(item) && typeof item.subAbility === 'boolean'; }
      function list(items, limit, valid) { return Array.isArray(items) && items.length <= limit && items.every(valid); }
      var valid = list(value.operatorsAdded, 256, function (item) { return entry(item) && list(item.abilities, 2048, skill); })
        && list(value.operatorsRetired, 256, entry)
        && list(value.skillsChanged, 256, function (row) {
          return row && entry(row.operator) && list(row.added, 2048, skill) && list(row.removed, 2048, skill);
        })
        && list(value.equipmentAdded, 2048, entry) && list(value.equipmentRetired, 2048, entry)
        && list(value.avatarsChanged, 256, entry) && list(value.otherImagesChanged, 2048, entry)
        && list(value.namesChanged, 2304, function (row) { return row && entry(row.before) && entry(row.after); });
      return valid ? value : null;
    }
    function installedChange(receipt) {
      if (!receipt || !revision(receipt.revision) || !Number.isSafeInteger(receipt.installedAt)
          || receipt.installedAt <= 0 || receipt.installedAt > 8640000000000000) return null;
      var changes = changeDetails(receipt.changes);
      if (!changes || !['operatorsAdded','operatorsRetired','skillsChanged','equipmentAdded','equipmentRetired',
          'avatarsChanged','otherImagesChanged','namesChanged'].some(function (group) { return changes[group].length; })) return null;
      return { revision: receipt.revision.toLowerCase(), installedAt: receipt.installedAt, changes: changes };
    }
    function summary(value) {
      var result = {};
      ['operatorsAdded','operatorsUpdated','itemsAdded','itemsUpdated'].forEach(function (key) { var count = value && value[key]; if (!Number.isInteger(count) || count < 0 || count > 2048) throw new Error('图标更新统计无效'); result[key] = count; });
      if (value && value.imagesUpdated !== undefined) { if (!Number.isInteger(value.imagesUpdated) || value.imagesUpdated < 0 || value.imagesUpdated > 2304) throw new Error('图片更新统计无效'); result.imagesUpdated = value.imagesUpdated; }
      ['imagesChecked','imagesDeferred'].forEach(function (key) {
        if (Number.isInteger(value[key]) && value[key] >= 0 && value[key] <= 2304) result[key] = value[key];
      });
      if (Number.isInteger(value.imagesReused) && value.imagesReused > 0 && value.imagesReused <= 2304) result.imagesReused = value.imagesReused;
      ['operatorsRemoved','itemsRemoved'].forEach(function (key) {
        if (value[key] === undefined) return;
        if (!Number.isInteger(value[key]) || value[key] < 0 || value[key] > 2048) throw new Error('图标更新统计无效');
        result[key] = value[key];
      });
      ['ignoredIconLabels','missingLoadoutFields'].forEach(function (key) {
        if (Number.isInteger(value[key]) && value[key] > 0 && value[key] <= 20000) result[key] = value[key];
      });
      return result;
    }
    function check(options) {
      if (operation) return operation;
      operation = (async function () {
        if (state.ready && !state.supported) initialization = null;
        await initialize(); if (!state.supported) {
          if (host.MobileMapCallouts && !(options && options.deep)) host.MobileMapCallouts.failed('资料更新服务暂不可用');
          return getState();
        }
        var deep = !!(options && options.deep);
        var callouts = !deep && state.calloutSupport && host.MobileMapCallouts, received = false;
        if (deep && !state.deepCheckSupport) { state.message = '当前宿主不支持深度图片检查，请安装新版应用'; emit(); return getState(); }
        state.busy = true; state.phase = 'checking'; state.cancelRequested = false; state.transfer = null; state.message = deep ? '正在向源站逐张核对图标，首次检查可能较慢…' : '正在检查干员、道具和本轮图标…'; emit();
        try {
          var response = await task.run('/api/catalog/check' + (deep ? '?deep=1' : callouts ? '?callouts=1' : ''), false, deep ? 240000 : 90000);
          if (response.mapNames && host.MobileMapUpdates && host.MobileMapUpdates.offerNames) host.MobileMapUpdates.offerNames(response.mapNames);
          if (callouts) {
            if (response.callouts) callouts.offer(response.callouts, response.checkedAt);
            else callouts.failed(response.calloutError || '未收到地图报点词表', true);
            received = true;
          }
          if (response.iconError) {
            if (response.iconRejected === true) clearAvailableUpdate();
            throw new Error(response.iconError);
          }
          if (!revision(response.revision) || typeof response.update !== 'boolean') {
            clearAvailableUpdate();
            throw new Error('图标更新版本无效');
          }
          var counts = summary(response.summary);
          var changes = response.update && changeDetails(response.summary.changes);
          if (changes) counts.changes = changes;
          state.summary = counts; state.availableRevision = response.revision.toLowerCase(); state.update = response.update;
          state.lastChecked = Number.isFinite(response.checkedAt) ? response.checkedAt : Date.now();
          if (deep) state.lastDeepChecked = state.lastChecked;
          try { host.localStorage.setItem('r6calls.mobile.catalogChecks.v1', JSON.stringify({ lastChecked: state.lastChecked, lastDeepChecked: state.lastDeepChecked })); } catch (error) {}
          state.message = state.update ? '发现干员与道具目录更新，请点击下载更新' : state.deferred ? '图标资料已下载，关闭属性面板或等待导出完成后生效' : '干员与道具目录已是最新版本';
          if (!deep && counts.imagesChecked !== undefined) {
            if (state.update) state.message = '发现图标资料更新，请点击下载更新';
            else if (!state.deferred) state.message = '本轮未发现图标资料更新';
            state.message += '。本轮核对 ' + (counts.imagesChecked - (counts.imagesDeferred || 0)) + ' 张图片';
            if (counts.imagesDeferred) state.message += '，另有 ' + counts.imagesDeferred + ' 张暂未核实';
          }
          if (deep && counts.imagesReused) state.message += '。已复用 ' + counts.imagesReused + ' 张本地图标';
          if (counts.ignoredIconLabels) state.message += '。跳过 ' + counts.ignoredIconLabels + ' 条异常译名';
          if (counts.missingLoadoutFields) state.message += '。有 ' + counts.missingLoadoutFields + ' 项可选配置未提供';
        } catch (error) {
          if (error.status === 422) clearAvailableUpdate();
          if (callouts && !received && error.status !== 409) callouts.failed(state.cancelRequested ? '检查已取消' : error.message);
          state.message = state.cancelRequested ? '图标检查已取消，原目录已保留' : '图标检查失败：' + error.message + '。保留现有图标，可重新检查。';
          if (state.update) state.message += '上次查到的图标仍可手动安装。';
        }
        finally { state.busy = false; state.phase = 'idle'; state.transfer = null; emit(); }
        return getState();
      })().finally(function () { operation = null; });
      return operation;
    }
    function installPending() {
      if (operation) return operation;
      operation = (async function () {
        await initialize(); if (!state.supported || !state.update || !revision(state.availableRevision)) return getState();
        var expected = state.availableRevision;
        state.busy = true; state.phase = 'installing'; state.cancelRequested = false; state.transfer = null; state.message = '正在下载并校验干员与道具图标…'; emit();
        try {
          var response = await task.run('/api/catalog/install?revision=' + encodeURIComponent(expected), false, 240000);
          if (response.revision !== expected) throw new Error('图标下载版本与所检查版本不一致');
          stage(response.catalog, response.revision, response.lastInstalledChange); state.update = false;
        } catch (error) { state.message = state.cancelRequested ? '图标更新已取消，原目录已保留' : '图标更新失败：' + error.message + '。保留现有图标，请重新检查后重试。'; }
        finally { state.busy = false; state.phase = 'idle'; state.transfer = null; emit(); }
        return getState();
      })().finally(function () { operation = null; });
      return operation;
    }
    var api = { initialize: initialize, check: check, installPending: installPending, getState: getState, applyPending: applyPending, validate: validate,
      cancel: function () { if (!state.busy) return Promise.resolve(false); state.cancelRequested = true; emit(); return task.cancel(); },
      subscribe: function (fn) { if (typeof fn !== 'function') return function () {}; listeners.push(fn); fn(getState()); return function () { var at = listeners.indexOf(fn); if (at >= 0) listeners.splice(at,1); }; }
    };
    if (host.addEventListener) ['r6-map-export-idle','r6-annotation-panel-idle','r6-tactical-backup-idle'].forEach(function (event) { host.addEventListener(event, applyPending); });
    return api;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.MobileCatalogUpdates = create(root);
})(typeof window !== 'undefined' ? window : globalThis);
