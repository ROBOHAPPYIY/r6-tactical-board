/* Native-backed map data updates. No website scripts are ever downloaded. */
(function (root) {
  'use strict';
  var http = typeof module !== 'undefined' && module.exports ? require('./update-http.js') : root.MobileUpdateHttp;
  var taskFactory = typeof module !== 'undefined' && module.exports ? require('./update-task.js') : root.MobileUpdateTask;
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function integer(value) { return finite(value) && Math.floor(value) === value; }
  function nameTable(value, limit) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    var keys = Object.keys(value);
    if (keys.length > limit) return null;
    function valid(name) { return typeof name === 'string' && name.length <= 160 && !!name.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(name); }
    var table = Object.create(null);
    keys.forEach(function (key) {
      var translated = value[key];
      if (valid(key) && valid(translated) && (/[\u3400-\u9fff]/.test(translated) || mapNameKey(translated) !== mapNameKey(key))) {
        table[key.trim()] = translated.trim();
      }
    });
    return table;
  }
  function mapNameKey(value) {
    return value.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  }
  function mapNameAliases(table) {
    var aliases = Object.create(null);
    Object.keys(table).forEach(function (name) {
      var key = mapNameKey(name), translated = table[name], group = aliases[key];
      if (!group) group = aliases[key] = { keys: [], label: translated };
      else if (group.label !== translated) group.label = null;
      group.keys.push(name);
    });
    return aliases;
  }
  function validBox(value) { return Array.isArray(value) && value.length === 4 && value.every(finite) && value[2] > 0 && value[3] > 0 && value[2] <= 10000000 && value[3] <= 10000000; }
  var definitionKeys = ['floorDefinitions', 'detailLayerIds'];
  function readDefinitions(value, result) {
    var floors = value.floorDefinitions, layers = value.detailLayerIds;
    if (Array.isArray(floors) && floors.length > 0 && floors.length <= 41 && floors.every(function (row) {
      return row && integer(row.number) && row.number >= -10 && row.number <= 30 && typeof row.name === 'string' &&
        row.name.length <= 64 && row.name.trim() && !/[\x00-\x1f\x7f-\x9f]/.test(row.name);
    }) && new Set(floors.map(function (row) { return row.number; })).size === floors.length) {
      result.floorDefinitions = floors.map(function (row) { return { number: row.number, name: row.name.trim() }; }).sort(function (a,b) { return a.number-b.number; });
    }
    if (Array.isArray(layers) && layers.length > 0 && layers.length <= 64 &&
        layers.every(function (id) { return typeof id === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(id); }) && new Set(layers).size === layers.length) {
      result.detailLayerIds = layers.slice().sort();
    }
  }
  function floorLabel(name) {
    if (!name) return '';
    if (/^(?:roof|rooftop)$/i.test(name)) return '屋顶';
    if (/^basement$/i.test(name)) return 'B1';
    if (/^sub[- ]basement$/i.test(name)) return 'B2';
    var numbered = /^(\d+)(?:st|nd|rd|th)?\s+floor$/i.exec(name);
    return numbered ? numbered[1] + 'F' : name;
  }
  function create(host) {
    var data = host.MobileMapData || { maps: [] }, maps = data.maps || (data.maps = []), bundled = Object.create(null), installed = Object.create(null);
    maps.forEach(function (map) { bundled[map.id] = copy(map); });
    var listeners = [], operation = null, initialization = null, checked = Object.create(null), KEY = 'r6calls.mobile.updates.v1';
    var saved = {};
    try { saved = JSON.parse(host.localStorage.getItem(KEY) || '{}') || {}; } catch (error) {}
    var library = {}, librarySupport = false;
    var sceneStamps = Object.assign(Object.create(null), saved.sceneStamps || {});
    var builtinDefinitions = Object.create(null);
    Object.keys(bundled).forEach(function (id) {
      var row = saved.builtinDefinitions && saved.builtinDefinitions[id];
      if (row && row.revision === bundled[id].revision) {
        builtinDefinitions[id] = {revision:row.revision};
        readDefinitions(row,builtinDefinitions[id]);
      }
    });
    var versionIds = new Set(Array.isArray(saved.versionMapIds) ? saved.versionMapIds.filter(validMapId) : []);
    var versionCatalog = new Map(), versionReads = new Map(), versionWrites = new Map();
    var namesKey = 'r6calls.mobile.mapNames.v1', names = Object.create(null), namesUnsaved = false;
    try {
      var rawNames = host.localStorage.getItem(namesKey);
      if (rawNames && rawNames.length <= 1048576) names = nameTable(JSON.parse(rawNames), 512) || names;
    } catch (error) {}
    var nameAliases = mapNameAliases(names);
    var state = { supported: typeof host.fetch === 'function', canRetry: typeof host.fetch === 'function', ready: false, autoCheck: saved.autoCheck === true, busy: false, phase: 'idle', message: '', lastChecked: finite(saved.lastChecked) ? saved.lastChecked : null, updates: [], installedCount: 0, progress: null, lastInstalledIds: [], taskSupport: false, transfer: null, cancelRequested: false };
    function getState() {
      var value = copy(state);
      if (namesUnsaved) value.message += '。本次地图译名未能保存，请检查可用存储后重新检查更新';
      return value;
    }
    function emit() { var value = getState(); listeners.slice().forEach(function (listener) { try { listener(copy(value)); } catch (error) {} }); }
    function persist() { try { host.localStorage.setItem(KEY, JSON.stringify({ autoCheck: state.autoCheck, lastChecked: state.lastChecked, sceneStamps: sceneStamps, builtinDefinitions:builtinDefinitions, versionMapIds: Array.from(versionIds) })); } catch (error) {} }
    function translatedName(map) {
      var base = bundled[map.id], original = map.name, local = base && (base.nameZh || base.chineseName);
      var exact = local && local !== base.name ? local : names[original];
      if (exact) return exact;
      var alias = nameAliases[mapNameKey(original)];
      return (alias && alias.label) || original;
    }
    function offerNames(value) {
      var next = nameTable(value, 256);
      if (!next) return;
      var keys = Object.keys(next), changed = keys.some(function (key) { return names[key] !== next[key]; });
      if (changed) {
        // Keep earlier translations omitted in a partial language response. When the
        // bounded history fills, give installed maps and current offers priority.
        var count = keys.length;
        function retain(key) {
          if (count < 512 && !next[key] && names[key]) { next[key] = names[key]; count++; }
        }
        function retainAliases(key) {
          var group = nameAliases[key];
          if (!group) return;
          var omitted = group.keys.filter(function (name) { return !next[name]; });
          // Keep ambiguity intact when the bounded cache evicts an old group.
          if (count + omitted.length <= 512) omitted.forEach(retain);
        }
        var relevant = maps.concat(state.updates);
        relevant.forEach(function (map) { retain(map.name); });
        new Set(relevant.map(function (map) { return mapNameKey(map.name); })).forEach(retainAliases);
        Object.keys(nameAliases).forEach(retainAliases);
        names = next;
        nameAliases = mapNameAliases(names);
        maps.forEach(function (map) { map.nameZh = translatedName(map); });
        state.updates.forEach(function (map) { map.nameZh = translatedName(map); });
        state.mapNamesRevision = (state.mapNamesRevision || 0) + 1;
      }
      if (!changed && !namesUnsaved) return;
      try { host.localStorage.setItem(namesKey, JSON.stringify(names)); namesUnsaved = false; }
      catch (error) { namesUnsaved = true; }
      emit();
    }
    function metadata(value, cached) {
      if (!value || typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value.id) || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 160) throw new Error('地图目录格式不兼容');
      if (!integer(value.revision) || value.revision < 0 || value.revision > 1000000000 || !integer(value.minFloorNumber) || !integer(value.maxFloorNumber) || value.minFloorNumber < -10 || value.maxFloorNumber > 30 || value.maxFloorNumber < value.minFloorNumber || value.maxFloorNumber - value.minFloorNumber > 30) throw new Error('地图版本或楼层信息无效');
      var result = { id: value.id, name: value.name.trim(), revision: value.revision, minFloorNumber: value.minFloorNumber, maxFloorNumber: value.maxFloorNumber, scaleFactor: finite(value.scaleFactor) && value.scaleFactor > 0 && value.scaleFactor < 100 ? value.scaleFactor : 1 };
      if (typeof value.sceneStamp === 'string' && /^\d{4}-\d{2}-\d{2}_\d{4}_\d+(?:\.\d+)?[KMGT]?$/.test(value.sceneStamp)) result.sceneStamp = value.sceneStamp;
      readDefinitions(value, result);
      if (cached) {
        if (!validBox(value.viewBox) || !Array.isArray(value.floorIds) || value.floorIds.length > 64 || value.floorIds.some(function (floor) { return !integer(floor) || floor < -10 || floor > 30; }) || typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(value.sha256) || !integer(value.bytes) || value.bytes <= 0 || value.bytes > 134217728) throw new Error('已下载地图的校验信息无效');
        result.viewBox = value.viewBox.slice(); result.floorIds = Array.from(new Set(value.floorIds)).sort(function (a, b) { return a - b; });
        result.sha256 = value.sha256.toLowerCase(); result.bytes = value.bytes; result.updatedAt = finite(value.updatedAt) ? value.updatedAt : 0;
      }
      return result;
    }
    function floors(meta) {
      if (!meta.floorIds.length) return [{ id: meta.minFloorNumber, label: '全图' }];
      var definitions = Object.create(null), original = bundled[meta.id];
      (meta.floorDefinitions || []).forEach(function (floor) { definitions[floor.number] = floorLabel(floor.name); });
      return meta.floorIds.map(function (id) {
        // R6 Calls labels the highest floor of a multi-floor map with global definition 10.
        var roof = id > 0 && id === meta.maxFloorNumber && meta.minFloorNumber < meta.maxFloorNumber;
        var label = roof ? definitions[10] : definitions[id];
        if (!label && original && original.floors) {
          var old = original.floors.find(function (floor) { return floor.id === id; });
          // A roof at the old maximum can become an ordinary floor after a rework.
          var stillHighest = original.maxFloorNumber === id && meta.maxFloorNumber === id;
          if (old && old.label !== '全图' && (stillHighest || !roof && old.label !== '屋顶')) label = old.label;
        }
        return { id: id, label: label || (roof ? '屋顶' : id <= 0 ? 'B' + (1-id) : id + 'F') };
      });
    }
    function validMapId(id) { return typeof id === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id); }
    function sameVersion(a, b) {
      return !!a && !!b && a.id === b.id && a.revision === b.revision && a.sha256 === b.sha256;
    }
    function versionEntry(raw, id) {
      var value = metadata(raw, true);
      if (value.id !== id || !['apk','private'].includes(raw.storage) || !['bundled','downloaded'].includes(raw.origin) ||
          raw.storage === 'apk' && (raw.origin !== 'bundled' || !bundled[id] || bundled[id].revision !== value.revision)) {
        throw new Error('底图版本描述无效');
      }
      value.origin = raw.origin; value.storage = raw.storage;
      var focus = raw.indoorFocus, center = focus && focus.center;
      if (value.origin === 'bundled' && Array.isArray(center) && center.length === 2 &&
          center.every(function (n) { return finite(n) && n >= 0 && n <= 1; })) {
        value.indoorFocus = { center: center.slice(), method: typeof focus.method === 'string' ? focus.method.slice(0,64) : 'indoor' };
      }
      value.floors = floors(value);
      if (value.origin === 'bundled' && Array.isArray(raw.floors)) value.floors.forEach(function (floor) {
        var label = raw.floors.find(function (row) { return row && row.id === floor.id; });
        if (label && typeof label.label === 'string' && label.label.trim() && label.label.length <= 64) floor.label = label.label.trim();
      });
      return value;
    }
    function checkedVersions(raw, id) {
      if (!raw || raw.id !== id || !['latest','previous'].includes(raw.selectedSlot)) throw new Error('暂时无法确认正在使用的底图');
      var latest = versionEntry(raw.latest, id), previous = raw.previous == null ? null : versionEntry(raw.previous, id);
      var selected = raw.selectedSlot === 'latest' ? latest : previous;
      if (!sameVersion(raw.selected, selected) || sameVersion(latest, previous)) throw new Error('已保存的底图选择无效');
      return { id: id, latest: latest, previous: previous, selected: selected, selectedSlot: raw.selectedSlot };
    }
    function versionMeta(entry, catalog) {
      var value = copy(entry), base = bundled[entry.id];
      if (base && base.builtinViewBox) value.builtinViewBox = base.builtinViewBox.slice();
      value.nameZh = translatedName(value);
      value.downloaded = entry.origin === 'downloaded';
      value.versionSlot = sameVersion(entry, catalog.previous) ? 'previous' : 'latest';
      var backupIds = catalog.latest.floorIds.concat(catalog.previous ? catalog.previous.floorIds : []);
      value.backupFloorIds = Array.from(new Set(backupIds)).sort(function (a,b) { return a-b; });
      return value;
    }
    function rememberVersions(pair) {
      versionCatalog.set(pair.id, pair); mergeCatalog(); return pair;
    }
    function readVersions(id) {
      if (!state.mapVersionSupport || !versionIds.has(id)) return Promise.resolve(null);
      if (versionReads.has(id)) return versionReads.get(id);
      var pending = request('/api/maps/versions?id=' + encodeURIComponent(id), false, 20000).then(function (raw) {
        if (versionReads.get(id) !== pending) return getVersions(id);
        return rememberVersions(checkedVersions(raw, id));
      }).finally(function () { if (versionReads.get(id) === pending) versionReads.delete(id); });
      versionReads.set(id, pending); return pending;
    }
    function getVersions(id) {
      var writing = versionWrites.get(id);
      return writing ? writing.catch(function () {}).then(function () { return readVersions(id); }) : readVersions(id);
    }
    async function ensureVersionCatalog(requestedIds) {
      var strict = Array.isArray(requestedIds);
      var ids = strict ? Array.from(new Set(requestedIds)).filter(function (id) { return versionIds.has(id); }) : Array.from(versionIds);
      if (!state.mapVersionSupport) {
        if (strict && ids.length) throw new Error('暂时无法确认所选地图的底图版本');
        return [];
      }
      var failed = [];
      for (var start = 0; start < ids.length; start += 3) {
        await Promise.all(ids.slice(start, start + 3).map(async function (id) {
          try { await getVersions(id); } catch (error) { failed.push(id); }
        }));
      }
      if (strict && failed.length) throw new Error('无法确认以下地图的底图版本：' + failed.join('、'));
      return failed;
    }
    async function prepareVersion(value, catalog) {
      var svg = null;
      if (value.storage === 'private') {
        var path = '/api/maps/version-file?id=' + encodeURIComponent(value.id) + '&revision=' + value.revision + '&sha256=' + value.sha256;
        svg = await request(path, true, 20000);
      }
      return { meta: versionMeta(value, catalog), svg: svg, origin: value.origin };
    }
    async function prepareMap(id) {
      if (versionIds.has(id) && (!state.ready || !state.supported)) {
        if (state.ready && !state.supported) initialization = null;
        await initialize();
      }
      if (versionIds.has(id) && !state.mapVersionSupport) throw new Error('暂时无法确认本机选择的底图，请重新载入');
      var catalog = await getVersions(id);
      return catalog ? prepareVersion(catalog.selected, catalog) : null;
    }
    function selectVersion(target, before) {
      var id = target.id, writing = versionWrites.get(id);
      if (writing) return Promise.reject(new Error('正在切换该地图的底图'));
      versionReads.delete(id);
      var url = '/api/maps/select?id=' + encodeURIComponent(id) + '&revision=' + target.revision + '&sha256=' + target.sha256
        + '&fromRevision=' + before.revision + '&fromSha256=' + before.sha256;
      writing = request(url, false, 20000).then(function (raw) {
        var result = checkedVersions(raw, id);
        if (!sameVersion(result.selected, target)) throw new Error('所选底图未生效');
        return rememberVersions(result);
      }).catch(async function (error) {
        if (error.status === 409) throw error;
        // Local transport can lose the acknowledgement after the native selection was saved.
        var current = await readVersions(id);
        if (current && sameVersion(current.selected, target)) return current;
        throw error;
      }).finally(function () { versionWrites.delete(id); });
      versionWrites.set(id, writing); return writing;
    }
    function acceptLibrary(incoming) {
      if (!incoming || typeof incoming !== 'object') return;
      var pools = incoming.pools;
      if (pools && !['ranked','unranked'].every(function (k) { return Array.isArray(pools[k]) && pools[k].length <= 128 && pools[k].every(validMapId); })) return;
      library = incoming;
      state.libraryRevision = (state.libraryRevision || 0) + 1;
    }
    function mergeCatalog() {
      var current = Object.create(null), order = Object.keys(bundled), result = [];
      maps.forEach(function (map) { current[map.id] = map; });
      Object.keys(installed).forEach(function (id) { if (!bundled[id]) order.push(id); });
      versionCatalog.forEach(function (_, id) { if (!bundled[id] && !installed[id]) order.push(id); });
      order.forEach(function (id) {
        var baseline = bundled[id], cache = installed[id], value = baseline ? copy(baseline) : {};
        if (cache && (!baseline || cache.revision >= baseline.revision)) {
          Object.assign(value, copy(cache)); value.floors = floors(cache); value.downloaded = true;
          if (baseline && baseline.builtinViewBox) value.builtinViewBox = baseline.builtinViewBox.slice();
        }
        var versions = versionCatalog.get(id);
        if (versions) value = versionMeta(versions.selected, versions);
        var definitions = builtinDefinitions[id];
        if (!cache && definitions && value.revision === definitions.revision && (!versions || versions.selected.origin === 'bundled')) {
          readDefinitions(definitions,value);
          if (value.floorDefinitions && value.floors && value.floors.length && value.floors[0].label !== '全图')
            value.floors = floors(Object.assign({},value,{floorIds:value.floors.map(function (f) {return f.id;})}));
        }
        var cover = library.covers && library.covers[id];
        if (cover && /^[0-9a-f]{64}$/.test(cover.hash)) value.coverUrl = '/api/maps/cover?hash=' + cover.hash;
        if (library.pools) value.poolMembership = {ranked:library.pools.ranked.includes(id),standard:library.pools.unranked.includes(id)};
        value.nameZh = translatedName(value);
        var target = current[id] || {};
        Object.keys(target).forEach(function (key) { delete target[key]; }); Object.assign(target, value); result.push(target);
      });
      maps.splice.apply(maps, [0, maps.length].concat(result));
      state.installedCount = Object.keys(installed).filter(function (id) { return !bundled[id] || installed[id].revision >= bundled[id].revision; }).length;
    }
    var request = http.create(host, { unsupported: '此环境不支持安卓地图更新', invalidJson: '地图更新接口未能返回有效数据', failure: '地图更新请求失败', textFailure: '更新地图缓存无法读取' });
    var task = taskFactory && taskFactory.create ? taskFactory.create(host, request, '/api/maps', function (value) { state.transfer = value; emit(); }, function () { return state.taskSupport; }) : { run: request, cancel: function () { return Promise.resolve(false); } };
    function initialize() {
      if (initialization) return initialization;
      initialization = (async function () {
        try {
          var response = await request('/api/maps/status', false, 15000);
          if (!Array.isArray(response.installed)) throw new Error('本地地图目录格式无效');
          var values = Object.create(null);
          response.installed.forEach(function (entry) {
            var item = metadata(entry, true), base = bundled[item.id];
            if (!base || item.revision >= base.revision) values[item.id] = item;
          });
          installed = values; state.supported = true; state.taskSupport = response.taskSupport === true;
          librarySupport = response.mapLibrarySupport === true;
          acceptLibrary(response.library);
          state.sceneIndexSupport = response.sceneIndexSupport === true;
          state.mapVersionSupport = response.mapVersionSupport === true;
          versionIds = new Set(state.mapVersionSupport ? (Array.isArray(response.versionMapIds) ? response.versionMapIds.filter(validMapId) : Object.keys(values)) : []);
          versionCatalog.clear(); versionReads.clear(); persist(); mergeCatalog();
          // Populate inactive maps too: backups and the library inspect catalog metadata.
          state.message = '可检查地图更新，已有地图可离线查看';
          if ((await ensureVersionCatalog()).length) state.message = '部分底图版本暂时无法读取，可重新打开地图重试';
        } catch (error) { state.supported = false; state.message = '更新功能暂不可用，已有离线地图可继续使用：' + error.message; }
        state.ready = true; emit(); return getState();
      })();
      return initialization;
    }
    function check() {
      if (operation) return operation;
      operation = (async function () {
        if (state.ready && !state.supported && typeof host.fetch === 'function') initialization = null;
        await initialize();
        if (!state.supported) return getState();
        state.busy = true; state.phase = 'checking'; state.cancelRequested = false; state.transfer = null; state.progress = null; state.lastInstalledIds = []; state.message = '正在检查地图目录…'; emit();
        var validatingDirectory = false;
        try {
          var response = await task.run(librarySupport ? '/api/maps/check?scenes=1&library=1' : state.sceneIndexSupport ? '/api/maps/check?scenes=1' : '/api/maps/check', false, librarySupport ? 90000 : 45000), found = Object.create(null), updates = [];
          var observations = Object.create(null), unconfirmedScenes = 0, firstSceneChecks = 0;
          validatingDirectory = true;
          if (!Array.isArray(response.maps) || !response.maps.length) throw new Error('在线地图目录为空');
          response.maps.forEach(function (entry) {
            var item = metadata(entry, false);
            if (found[item.id]) throw new Error('在线地图目录含重复编号'); found[item.id] = item;
            var base = bundled[item.id], cache = installed[item.id], revision = Math.max(base ? base.revision : -1, cache ? cache.revision : -1);
            var prior = sceneStamps[item.id], changedScene = false;
            if (prior) observations[item.id] = prior;
            if (item.revision === revision && item.sceneStamp) {
              var installedStamp = cache && cache.revision === revision && cache.sceneStamp;
              if (!installedStamp && prior && prior.revision === revision) installedStamp = prior.stamp;
              if (!installedStamp) firstSceneChecks++;
              observations[item.id] = { revision: revision, stamp: installedStamp || item.sceneStamp };
              changedScene = !!installedStamp && installedStamp !== item.sceneStamp;
            } else if (state.sceneIndexSupport && item.revision === revision) unconfirmedScenes++;
            if (changedScene) updates.push({ id:item.id, name:item.name, nameZh:translatedName(item), revision:revision, oldRevision:revision, sceneStamp:item.sceneStamp });
            else if (item.revision > revision) updates.push({ id: item.id, name: item.name, nameZh: translatedName(item), revision: item.revision, oldRevision: revision, isNew: !base && !cache });
          });
          validatingDirectory = false;
          checked = found; sceneStamps = observations;
          if (response.library) { acceptLibrary(response.library); mergeCatalog(); }
          var changed = [];
          Object.keys(bundled).forEach(function (id) {
            var fresh = checked[id];
            if (!fresh || fresh.revision !== bundled[id].revision || installed[id]) return;
            var entry = builtinDefinitions[id] || {revision:fresh.revision}, ignored = response.ignoredDefinitionRows || {};
            definitionKeys.forEach(function (key) {
              if (ignored[key === 'floorDefinitions' ? 'floors' : 'layers'] || !fresh[key] || JSON.stringify(entry[key]) === JSON.stringify(fresh[key])) return;
              entry[key] = copy(fresh[key]); builtinDefinitions[id] = entry;
              if (!changed.includes(id)) changed.push(id);
            });
          });
          Object.keys(installed).forEach(function (id) {
            var cache = installed[id], fresh = checked[id];
            if (!fresh || cache.revision !== fresh.revision) return;
            definitionKeys.forEach(function (key) {
              if (fresh[key] && JSON.stringify(fresh[key]) !== JSON.stringify(cache[key])) {
                cache[key] = fresh[key];
                if (changed.indexOf(id) < 0) changed.push(id);
              }
            });
          });
          if (changed.length) {
            changed.forEach(function (id) {
              // A same-revision translation/overlay refresh applies only to the fingerprint the native record describes.
              var pair = versionCatalog.get(id), cached = installed[id];
              if (!pair || !cached || !sameVersion(pair.latest, cached)) return;
              definitionKeys.forEach(function (key) { if (cached[key]) pair.latest[key] = copy(cached[key]); });
              pair.latest.floors = floors(pair.latest);
            });
            mergeCatalog();
            state.metadataChangedIds = changed;
            state.metadataRevision = (state.metadataRevision || 0) + 1;
          }
          state.updates = updates; state.lastChecked = finite(response.checkedAt) ? response.checkedAt : Date.now(); persist();
          var ignored = response.ignoredMapRows;
          var partial = Number.isInteger(ignored) && ignored > 0 && ignored <= 128;
          state.message = updates.length ? '发现 ' + updates.length + ' 张地图可更新，请点击下载更新'
            : partial ? '可读取的地图已是最新版本' : '地图已是最新版本';
          if (response.pendingLibraryAssets > 0) state.message += '。部分图库资料待下次检查补齐';
          if (firstSceneChecks) state.message += '。首次记录 ' + firstSceneChecks + ' 张同版底图的源文件信息';
          if (unconfirmedScenes) state.message += '。' + unconfirmedScenes + ' 张同版底图缺少源文件记录，本轮仅核对版本';
          if (partial) {
            state.message += '。跳过 ' + ignored + ' 条异常地图记录';
            var reasons = response.ignoredMapReasons || {}, counts = [reasons.invalidFields, reasons.duplicateIds];
            if (counts.every(function (count) { return Number.isInteger(count) && count >= 0 && count <= ignored; })
                && counts[0] + counts[1] === ignored) {
              var details = [];
              if (counts[0]) details.push('字段异常 ' + counts[0] + ' 条');
              if (counts[1]) details.push('编号重复 ' + counts[1] + ' 条');
              state.message += '（' + details.join('，') + '）';
            }
          }
          var skippedDefinitions = response.ignoredDefinitionRows || {}, definitionDetails = [];
          if (Number.isSafeInteger(skippedDefinitions.floors) && skippedDefinitions.floors > 0)
            definitionDetails.push('楼层 ' + skippedDefinitions.floors + ' 条');
          if (Number.isSafeInteger(skippedDefinitions.layers) && skippedDefinitions.layers > 0)
            definitionDetails.push('图层 ' + skippedDefinitions.layers + ' 条');
          if (definitionDetails.length) state.message += '。已跳过异常定义（' + definitionDetails.join('，') + '）';
        } catch (error) {
          if (error.status === 422 || validatingDirectory) {
            checked = Object.create(null);
            state.updates = [];
          }
          state.message = state.cancelRequested ? '地图检查已取消，旧资料已保留' : '检查失败：' + error.message + '。已有离线地图可继续使用，可重新检查。';
          if (state.updates.length) state.message += '上次查到的地图仍可手动安装。';
        }
        finally { state.busy = false; state.phase = 'idle'; state.transfer = null; emit(); }
        return getState();
      })().finally(function () { operation = null; });
      return operation;
    }
    function installPending(selectedIds) {
      if (operation) return operation;
      operation = (async function () {
        if (state.ready && !state.supported && typeof host.fetch === 'function') initialization = null;
        await initialize();
        if (!state.supported || !state.updates.length) return getState();
        var queue = copy(state.updates).filter(function (entry) { return !Array.isArray(selectedIds) || selectedIds.indexOf(entry.id) >= 0; }), failures = [], unconfirmed = [];
        if (!queue.length) return getState();
        state.busy = true; state.phase = 'installing'; state.cancelRequested = false; state.transfer = null; state.lastInstalledIds = [];
        try {
          for (var index = 0; index < queue.length; index++) {
            if (state.cancelRequested) break;
            var update = queue[index]; state.transfer = null; state.progress = { current: index + 1, total: queue.length, name: update.nameZh || update.name };
            state.message = '正在下载并转换 ' + state.progress.name + '（' + (index + 1) + '/' + queue.length + '）…'; emit();
            try {
              var response = await task.run('/api/maps/install?id=' + encodeURIComponent(update.id) + '&revision=' + update.revision + (update.sceneStamp ? '&stamp=' + encodeURIComponent(update.sceneStamp) : ''), false, 240000), item = metadata(response.map, true);
              if (item.id !== update.id || item.revision !== update.revision) throw new Error('下载地图与所检查版本不一致');
              if (update.sceneStamp && item.sceneStamp !== update.sceneStamp) throw new Error('实际地图文件与本轮检查不一致');
              var candidate = checked[item.id];
              if (candidate && candidate.revision === item.revision) definitionKeys.forEach(function (key) {
                if (!item[key] && candidate[key]) item[key] = candidate[key];
              });
              if (item.sceneStamp) sceneStamps[item.id] = { revision:item.revision, stamp:item.sceneStamp };
              installed[item.id] = item;
              if (state.mapVersionSupport) {
                versionIds.add(item.id); persist(); versionReads.delete(item.id);
                // Installation has completed on disk, even if its selection cannot be read yet.
                try { await getVersions(item.id); } catch (_) { unconfirmed.push(update.nameZh || update.name); }
              }
              mergeCatalog(); state.lastInstalledIds.push(item.id);
              state.updates = state.updates.filter(function (entry) { return entry.id !== item.id; });
            } catch (error) { failures.push((update.nameZh || update.name) + '：' + error.message); }
          }
          state.message = state.cancelRequested ? '已停止更新，保留已完成的 ' + state.lastInstalledIds.length + ' 张地图和其他旧资料，可继续下载未完成项' : failures.length ? '已更新 ' + state.lastInstalledIds.length + ' 张，' + failures.length + ' 张未成功。' + failures.join('；') + '。旧地图已保留，请重新检查后重试。' : '已更新 ' + state.lastInstalledIds.length + ' 张地图，已保存到手机，可离线查看';
          if (unconfirmed.length) state.message += '。底图版本待确认：' + unconfirmed.join('、') + '，重新打开地图可重试';
        } finally { state.busy = false; state.phase = 'idle'; state.progress = null; state.transfer = null; emit(); }
        return getState();
      })().finally(function () { operation = null; });
      return operation;
    }
    function rejectCached(id, reason, expectedRevision) {
      // A previous read may fail after a newer download has been published.
      // Only discard the generation that actually failed, never its replacement.
      if (expectedRevision != null && installed[id] && installed[id].revision !== expectedRevision) return !!bundled[id];
      delete installed[id]; mergeCatalog();
      state.message = '更新地图缓存未能读取，' + (bundled[id] ? '已恢复内置地图' : '请重新下载此地图') + '。请重新检查更新。'; emit();
      return !!bundled[id];
    }
    async function loadMap(meta, readOnly) {
      var entry = installed[meta.id], base = bundled[meta.id];
      if (!entry || base && entry.revision < base.revision) {
        if (base) return null;
        throw new Error('这张地图尚未下载，请在地图更新中检查并下载');
      }
      try {
        var svg = await request('/api/maps/cached/' + encodeURIComponent(meta.id) + '.svg?revision=' + entry.revision, true, 20000);
        if (installed[meta.id] && !sameVersion(installed[meta.id], entry)) return loadMap(meta, readOnly);
        if (typeof svg !== 'string' || !/^\s*<svg[\s>]/i.test(svg) || !/<\/svg>\s*$/i.test(svg)) throw new Error('更新地图数据不完整');
        if (host.MobileMapEngineTools && host.MobileMapEngineTools.inspect) host.MobileMapEngineTools.inspect(svg);
        return svg;
      } catch (error) {
        if (installed[meta.id] && !sameVersion(installed[meta.id], entry)) return loadMap(meta, readOnly);
        if (readOnly) throw error;
        if (rejectCached(meta.id, error, entry.revision)) return null;
        throw new Error('地图更新缓存无法使用，请重新检查并下载此地图');
      }
    }
    return {
      getVersions: getVersions, prepareVersion: prepareVersion, prepareMap: prepareMap, selectVersion: selectVersion,
      sameVersion: sameVersion, ensureVersionCatalog: ensureVersionCatalog,
      hasVersionRecord: function (id) { return versionIds.has(id); },
      knownVersions: function (id) { return versionCatalog.get(id) || null; },
      initialize: initialize, getState: getState, check: check, offerNames: offerNames, installPending: installPending, loadMap: loadMap, rejectCached: rejectCached,
      cancel: function () { if (!state.busy) return Promise.resolve(false); state.cancelRequested = true; emit(); return task.cancel(); },
      subscribe: function (listener) { if (typeof listener !== 'function') return function () {}; listeners.push(listener); listener(getState()); return function () { var index = listeners.indexOf(listener); if (index >= 0) listeners.splice(index, 1); }; },
      setAutoCheck: function (value) { state.autoCheck = value === true; persist(); emit(); return getState(); }
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.MobileMapUpdates = create(root);
})(typeof window !== 'undefined' ? window : globalThis);
