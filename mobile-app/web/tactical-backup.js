/* Versioned editable backups. Core stores own tactical data; this module owns restore recovery. */
(function (root) {
  'use strict';
  var MAX_BYTES = 32 * 1024 * 1024, FORMAT = 'r6calls-tactics', SHARE_FORMAT = 'r6calls-plan', VERSION = 1, PLAN_VERSION = 2, PLAN_LIMIT = 12, MAX_ROWS = 1024;
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function fail(message) { throw new Error(message); }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function id(value, maximum) { return typeof value === 'string' && new RegExp('^[a-zA-Z0-9][a-zA-Z0-9_-]{0,' + (maximum - 1) + '}$').test(value) && ['constructor', 'prototype'].indexOf(value) < 0; }
  function box(value) { return Array.isArray(value) && value.length === 4 && value.every(finite) && value[2] > 0 && value[3] > 0 && value[2] <= 10000000 && value[3] <= 10000000; }
  function bytes(text) { return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).length : unescape(encodeURIComponent(text)).length; }
  function planKey(row) { return row.id + (row.planId ? '~' + row.planId : ''); }
  function planText(value, label) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 32 || /[\u0000-\u001f\u007f]/.test(value)) fail(label + '请输入 1 到 32 个字符');
    return value.trim();
  }
  function planMetadata(value) {
    if (!value || typeof value.id !== 'string' || !/^[a-f0-9]{32}$/.test(value.id)) fail('战术方案编号无效');
    return { id: value.id, name: planText(value.name, '方案名称'), site: planText(value.site, '点位名称') };
  }
  function planNameTaken(group, name) {
    function comparable(value) { return value.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase(); }
    var key = comparable(name);
    return key === '默认方案' || group.items.some(function (plan) { return comparable(plan.name) === key; });
  }
  function plansFor(preferences, mapId) {
    var plans = preferences && preferences.tacticalPlans;
    if (plans !== undefined && (!plans || typeof plans !== 'object' || Array.isArray(plans))) fail('战术方案记录无法读取，原资料已保留');
    if (!plans || !Object.prototype.hasOwnProperty.call(plans, mapId)) return { active: null, items: [] };
    var group = plans[mapId];
    if (!group || !Array.isArray(group.items) || group.items.length > PLAN_LIMIT) fail('战术方案记录无法读取，原资料已保留');
    var ids = new Set();
    group.items.forEach(function (item) {
      planMetadata(item);
      if (ids.has(item.id) || item.view && (!Array.isArray(item.view.markers) || item.view.markers.length > 200 ||
          item.view.markers.length && !box(item.view.coordinateSpace))) fail('战术方案记录无法读取，原资料已保留');
      ids.add(item.id);
    });
    if (group.active !== null && !ids.has(group.active)) fail('当前战术方案无法读取，原资料已保留');
    return group;
  }
  function storePlans(preferences, mapId, group) {
    if (!preferences.tacticalPlans) preferences.tacticalPlans = {};
    preferences.tacticalPlans[mapId] = group;
  }
  function projectMarkers(markers, before, after) {
    if (before.every(function (n, i) { return n === after[i]; })) return copy(markers);
    return markers.map(function (marker) { return { id: marker.id, x: after[0] + (marker.x - before[0]) / before[2] * after[2], y: after[1] + (marker.y - before[1]) / before[3] * after[3] }; });
  }
  function defaultJournal(host) {
    var opening = null, database = null;
    function forget(db) { if (database === db) database = opening = null; }
    function open() {
      if (!host.indexedDB) return Promise.resolve(null);
      if (!opening) opening = new Promise(function (resolve, reject) {
        var request, done = false, timer = host.setTimeout(function () { finish(null, new Error('恢复记录存储超时')); }, 6000);
        function finish(db, error) { if (done) { if (db) db.close(); return; } done = true; host.clearTimeout(timer); if (error) reject(error); else { database = db; resolve(db); } }
        try {
          request = host.indexedDB.open('r6calls-mobile-backup-recovery', 1);
          request.onupgradeneeded = function () { request.result.createObjectStore('recovery'); };
          request.onsuccess = function () {
            var db = request.result;
            db.onclose = function () { forget(db); };
            db.onversionchange = function () { forget(db); db.close(); };
            finish(db);
          };
          request.onerror = request.onblocked = function () { finish(null, new Error('恢复记录暂时不可用')); };
        } catch (error) { finish(null, error); }
      }).catch(function (error) { opening = null; throw error; });
      return opening;
    }
    async function operation(method, value, reopened) {
      var db = await open();
      if (!db) {
        var storage = host.localStorage, key = 'r6calls.mobile.backupRecovery.v1';
        if (!storage) fail('无法建立恢复保护记录，原资料未修改');
        if (method === 'get') { var text = storage.getItem(key); return text == null ? null : JSON.parse(text); }
        if (method === 'clear') return storage.removeItem(key);
        var encoded = JSON.stringify(value); if (bytes(encoded) > 3500000) fail('备用存储不足以保护此次恢复，请减少所选地图');
        storage.setItem(key, encoded); return;
      }
      return new Promise(function (resolve, reject) {
        var tx, result;
        try {
          tx = db.transaction('recovery', method === 'get' ? 'readonly' : 'readwrite'); var store = tx.objectStore('recovery');
          var request = method === 'get' ? store.get('restore') : method === 'clear' ? store.delete('restore') : store.put(value, 'restore');
          request.onsuccess = function () { result = request.result; };
          tx.oncomplete = function () { resolve(result == null ? null : result); };
          tx.onerror = tx.onabort = function () { reject(tx.error || new Error('无法建立恢复保护记录，原资料未修改')); };
        } catch (error) {
          if (tx) { try { tx.abort(); } catch (ignored) {} }
          else if (error.name === 'InvalidStateError') {
            forget(db);
            if (!reopened) { resolve(operation(method, value, true)); return; }
          }
          reject(error);
        }
      });
    }
    return { get: function () { return operation('get'); }, put: function (value) { return operation('put', value); }, clear: function () { return operation('clear'); } };
  }
  function create(options) {
    options = options || {}; var host = options.host || root, engine = options.engine, journal = options.journal || defaultJournal(host), busy = false, recoveryRequired = false;
    var callouts = host.MobileMapCallouts;
    if (!engine || typeof options.getMaps !== 'function' || typeof options.getPreferences !== 'function' || typeof options.setPreferences !== 'function') fail('战术备份配置不完整');
    function mapsById() { var result = Object.create(null); options.getMaps().forEach(function (map) { result[map.id] = copy(map); }); return result; }
    function catalogIds() { var catalog = host.MobileAnnotationCatalog || {}, items = Object.create(null); (catalog.items || []).forEach(function (item) { items[item.id] = true; }); return items; }
    function validate(document, trusted, storedFloors) {
      if (!document || document.format !== FORMAT || (document.version !== VERSION && document.version !== PLAN_VERSION) ||
          !Array.isArray(document.maps) || !document.maps.length || document.maps.length > (document.version === VERSION ? 128 : MAX_ROWS)) fail('不是支持的R6战术备份文件');
      var known = mapsById(), seenMaps = new Set(), seenRows = new Set(), mapPlanCounts = Object.create(null), items = catalogIds();
      var result = { format: FORMAT, version: document.version, createdAt: typeof document.createdAt === 'string' ? document.createdAt.slice(0, 80) : '', maps: [] };
      if (Object.prototype.hasOwnProperty.call(document, 'iconLabels')) {
        if (!host.MobileIconLabels) fail('图标译名组件尚未就绪');
        result.iconLabels = host.MobileIconLabels.checked(document.iconLabels);
      }
      document.maps.forEach(function (map) {
        if (!map || !id(map.id, 64)) fail('备份地图编号无效');
        var plan = null;
        if (Object.prototype.hasOwnProperty.call(map, 'planId')) {
          if (document.version !== PLAN_VERSION || Object.prototype.hasOwnProperty.call(map, 'callouts')) fail('备份方案格式无效');
          plan = planMetadata({ id: map.planId, name: map.planName, site: map.planSite });
          mapPlanCounts[map.id] = (mapPlanCounts[map.id] || 0) + 1;
          if (mapPlanCounts[map.id] > PLAN_LIMIT) fail('备份含过多战术方案');
        }
        var key = planKey(map);
        if (seenRows.has(key)) fail('备份地图或方案重复');
        seenRows.add(key); seenMaps.add(map.id);
        if (seenMaps.size > 128) fail('备份含过多地图');
        var meta = known[map.id]; if (!meta && !trusted) fail('本机尚无地图 ' + map.id + '，请先下载对应地图');
        if (!meta) meta = { id: map.id };
        if (!box(map.coordinateSpace) || !Number.isInteger(map.revision) || map.revision < 0 || map.revision > 1000000000 || !Array.isArray(map.floors) || !map.floors.length || map.floors.length > 64) fail('备份地图版本或坐标无效');
        var allowed = (meta.floors || []).map(function (floor) { return Number(floor.id); }).concat(meta.backupFloorIds || [], storedFloors && storedFloors[key] || []), seenFloors = Object.create(null);
        map.floors.forEach(function (floor) { if (!Number.isInteger(floor) || floor < -10 || floor > 30 || seenFloors[floor] || !trusted && allowed.indexOf(floor) < 0) fail('备份含本机不可用或重复楼层，请先更新地图'); seenFloors[floor] = true; });
        if (!Array.isArray(map.markers) || map.markers.length > 200) fail('备份红点数量无效');
        var seenMarkers = Object.create(null), markers = map.markers.map(function (marker) {
          var extent = map.coordinateSpace;
          if (!marker || !id(marker.id, 80) || seenMarkers[marker.id] || !finite(marker.x) || !finite(marker.y) || marker.x < extent[0] || marker.y < extent[1] || marker.x > extent[0] + extent[2] || marker.y > extent[1] + extent[3]) fail('备份红点坐标或编号无效');
          seenMarkers[marker.id] = true; return { id: marker.id, x: marker.x, y: marker.y };
        });
        function floors(value, type) {
          if (!value || !Array.isArray(value.floors) || value.floors.length !== map.floors.length) fail('备份楼层资料不完整');
          var seen = Object.create(null);
          return value.floors.map(function (entry) {
            if (!entry || !Number.isInteger(entry.floor) || !seenFloors[entry.floor] || seen[entry.floor]) fail('备份楼层资料重复或无效'); seen[entry.floor] = true;
            var checked;
            if (type === 'drawings') {
              if (!host.MobileMapDrawings || !host.MobileMapDrawings.checkedStrokes) fail('画笔备份校验组件尚未就绪');
              checked = { version: 2, strokes: host.MobileMapDrawings.checkedStrokes(entry.document, false) };
            } else {
              if (!host.MobileMapAnnotations || !host.MobileMapAnnotations.checkedRecords) fail('图标备份校验组件尚未就绪');
              if (!entry.document || entry.document.version !== 2 || !Array.isArray(entry.document.records)) fail('备份缺少明确的图标记录，原资料未修改');
              checked = { version: 2, records: host.MobileMapAnnotations.checkedRecords(entry.document) };
              checked.records.forEach(function (record) { if (!trusted && !items[record.itemId]) fail('备份图标 ' + record.itemId + ' 尚未安装，请先更新图标资料'); });
            }
            return { floor: entry.floor, document: checked };
          });
        }
        if (!host.MobileMapAnnotations || !host.MobileMapAnnotations.checkedPalette) fail('配色备份校验组件尚未就绪');
        var paletteDocument = map.annotations && map.annotations.palette;
        if (!paletteDocument || paletteDocument.version !== 2 || !paletteDocument.colors || typeof paletteDocument.colors !== 'object' || Array.isArray(paletteDocument.colors) || !finite(paletteDocument.sizeRatio) || paletteDocument.sizeRatio <= 0) fail('备份缺少明确的配色记录，原资料未修改');
        var palette = host.MobileMapAnnotations.checkedPalette(map.annotations && map.annotations.palette);
        var checkedMap = { id: map.id, name: typeof map.name === 'string' ? map.name.slice(0, 160) : meta.nameZh || meta.name || map.id, revision: map.revision, coordinateSpace: map.coordinateSpace.slice(), floors: map.floors.slice(), markers: markers, drawings: { floors: floors(map.drawings, 'drawings') }, annotations: { palette: palette, floors: floors(map.annotations, 'annotations') } };
        if (plan) Object.assign(checkedMap, { planId:plan.id, planName:plan.name, planSite:plan.site });
        if (Object.prototype.hasOwnProperty.call(map,'callouts')) {
          if (!callouts) fail('报点译名组件尚未就绪');
          checkedMap.callouts = callouts.checkedCustomGroups(map.callouts);
        }
        result.maps.push(checkedMap);
      });
      return result;
    }
    function unpack(input) {
      var text = typeof input === 'string' ? input : JSON.stringify(input);
      if (!text || bytes(text) > MAX_BYTES) fail('备份文件为空或超过32MB');
      var value; try { value = JSON.parse(text); } catch (error) { fail('备份文件不是完整JSON，原资料未修改'); }
      return value;
    }
    function mapsWithCallouts(document) {
      return document.maps.filter(function (map) { return map.callouts !== undefined; });
    }
    async function capture(ids, forExport, calloutIds, checkpoint, targetRows) {
      if (options.ensureMaps) await options.ensureMaps(ids);
      if (checkpoint) checkpoint();
      var known = mapsById(), preferences = copy(await options.getPreferences(forExport)), maps = [];
      if (checkpoint) checkpoint();
      var rows = targetRows || ids.flatMap(function (id) {
        return [{ id:id }].concat(plansFor(preferences,id).items.map(function (plan) { return { id:id, planId:plan.id }; }));
      });
      if (rows.length > MAX_ROWS) fail('备份方案过多，请分批选择地图');
      for (var row of rows) {
        var meta = known[row.id]; if (!meta) fail('备份地图尚未下载');
        var group = plansFor(preferences,row.id), plan = row.planId && group.items.find(function (item) { return item.id === row.planId; });
        var map = row.planId || row.floors
          ? await engine.exportTacticalMap(meta, checkpoint, row.planId, row.floors)
          : await engine.exportTacticalMap(meta, checkpoint);
        var view = row.planId ? plan && plan.view : preferences.views && preferences.views[meta.id];
        if (checkpoint) checkpoint();
        if (!box(map.coordinateSpace)) fail('地图坐标未就绪，请先打开该地图');
        if (map.markers == null) {
          map.markers = [];
          if (view && Array.isArray(view.markers)) map.markers = engine.savedMarkersForSpace
            ? engine.savedMarkersForSpace(view, map.coordinateSpace)
            : projectMarkers(view.markers, box(view.coordinateSpace) ? view.coordinateSpace : map.coordinateSpace, map.coordinateSpace);
        }
        if (row.planId) Object.assign(map, { planId:row.planId, planName:plan ? plan.name : row.planName, planSite:plan ? plan.site : row.planSite });
        maps.push(map);
      }
      var selected = calloutIds || (forExport && callouts ? ids : null);
      if (selected && selected.length) {
        var names = callouts.snapshotCustomMaps(selected);
        maps.forEach(function (map) { if (!map.planId && names.has(map.id)) map.callouts = names.get(map.id); });
      }
      var version = maps.some(function (map) { return !!map.planId; }) ? PLAN_VERSION : VERSION;
      return { document: validate({ format: FORMAT, version: version, createdAt: new Date().toISOString(), maps: maps }, true), preferences: preferences };
    }
    async function exclusive(action) {
      if (busy) fail('战术备份正在处理，请稍候'); busy = true;
      try { return await action(); } finally { busy = false; if (host.dispatchEvent && host.Event) host.dispatchEvent(new host.Event('r6-tactical-backup-idle')); }
    }
    async function readRecoveryJournal(action) {
      try { return await journal.get(); }
      catch (error) { fail('暂时无法确认战术资料恢复状态，请稍后重试' + action); }
    }
    async function exportData(ids, isCurrent) {
      var checkExport = isCurrent ? function () {
        if (!isCurrent()) fail('已取消备份');
      } : null;
      return exclusive(async function () {
        if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) fail('请选择要备份的地图');
        var pending = await readRecoveryJournal('备份');
        if (checkExport) checkExport();
        if (pending != null) fail('上次恢复尚未完成，请先重新载入地图，再备份');
        var captured = await capture(ids, true, undefined, checkExport);
        if (checkExport) checkExport();
        if (host.MobileIconLabels) {
          var names = host.MobileIconLabels.snapshot();
          if (Object.keys(names).length) captured.document.iconLabels = names;
        }
        var text = JSON.stringify(captured.document);
        if (bytes(text) > MAX_BYTES) fail('备份超过32MB，请分批选择地图'); return captured.document;
      });
    }
    function previewImport(input) {
      return describeImport(validate(unpack(input), false));
    }
    async function readImport(input, checkpoint) {
      if (checkpoint) checkpoint();
      var value = unpack(input), stored = Object.create(null);
      if (options.ensureMaps && value && Array.isArray(value.maps) && value.maps.length <= MAX_ROWS &&
          value.maps.every(function (row) { return row && id(row.id, 64); })) {
        var ids = Array.from(new Set(value.maps.map(function (row) { return row.id; })));
        if (ids.length > 128) fail('备份含过多地图');
        await options.ensureMaps(ids);
        if (checkpoint) checkpoint();
      }
      var local = mapsById();
      if (value && Array.isArray(value.maps) && value.maps.length <= MAX_ROWS && engine.getStoredTacticalFloors) {
        for (var entry of value.maps) {
          if (!entry || typeof entry.id !== 'string' || !local[entry.id] || entry.planId && (typeof entry.planId !== 'string' || !/^[a-f0-9]{32}$/.test(entry.planId)) || stored[planKey(entry)] || !Array.isArray(entry.floors) || entry.floors.length > 64) continue;
          var meta = local[entry.id], known = (meta.floors || []).map(function (row) { return row.id; }).concat(meta.backupFloorIds || []);
          if (entry.floors.some(function (floor) { return Number.isInteger(floor) && floor >= -10 && floor <= 30 && !known.includes(floor); })) {
            stored[planKey(entry)] = await engine.getStoredTacticalFloors(entry.id, entry.planId);
            if (checkpoint) checkpoint();
          }
        }
      }
      return describeImport(validate(value, false, stored));
    }
    function describeImport(document) {
      var known = mapsById(), warnings = [], summary = { maps: new Set(document.maps.map(function (row) { return row.id; })).size, floors: 0, markers: 0, strokes: 0, annotations: 0 };
      document.maps.forEach(function (map) {
        var meta = known[map.id], current = meta.viewBox || meta.builtinViewBox;
        if (map.revision !== (meta.revision || 0) || box(current) && current.some(function (value, index) { return value !== map.coordinateSpace[index]; })) warnings.push((meta.nameZh || meta.name || meta.id) + ' 的地图版本或坐标已变化；将按相对坐标恢复，请核对房间位置');
        if (map.planId) summary.plans = (summary.plans || 0) + 1;
        summary.floors += map.floors.length; summary.markers += map.markers.length;
        map.drawings.floors.forEach(function (entry) { summary.strokes += entry.document.strokes.length; });
        map.annotations.floors.forEach(function (entry) { summary.annotations += entry.document.records.length; });
        if (map.callouts) summary.callouts = (summary.callouts || 0) + map.callouts.calls.length + map.callouts.spawns.length;
      });
      if (document.iconLabels) summary.iconLabels = Object.keys(document.iconLabels).length;
      return { document: document, summary: summary, warnings: warnings };
    }
    function mergeList(before, incoming, maximum) {
      var seen = Object.create(null), list = before.map(function (entry) { seen[entry.id] = true; return copy(entry); });
      incoming.forEach(function (entry) { if (!seen[entry.id]) { seen[entry.id] = true; list.push(copy(entry)); } });
      if (list.length > maximum) fail('合并后数量超过楼层容量，请选择覆盖或先清理本机资料'); return list;
    }
    function desiredMap(before, incoming, mode) {
      var result = copy(before), markers = projectMarkers(incoming.markers, incoming.coordinateSpace, before.coordinateSpace);
      result.markers = mode === 'merge' ? mergeList(before.markers, markers, 200) : markers;
      ['drawings', 'annotations'].forEach(function (kind) {
        var field = kind === 'drawings' ? 'strokes' : 'records';
        incoming[kind].floors.forEach(function (entry) {
          var target = result[kind].floors.find(function (value) { return value.floor === entry.floor; });
          target.document[field] = mode === 'merge' ? mergeList(target.document[field], entry.document[field], kind === 'drawings' ? 240 : 180) : copy(entry.document[field]);
        });
      });
      if (mode === 'merge') result.annotations.palette.colors = Object.assign({}, incoming.annotations.palette.colors, before.annotations.palette.colors);
      else result.annotations.palette = copy(incoming.annotations.palette);
      return result;
    }
    function storeRestoredViews(document, preferences) {
      document.maps.forEach(function (map) {
        var view = { mapId:map.id, coordinateSpace:map.coordinateSpace.slice(), markers:copy(map.markers) };
        if (!map.planId) {
          var previous = Object.assign({}, preferences.views[map.id]);
          delete previous.markerReference;
          preferences.views[map.id] = Object.assign(previous, view);
          return;
        }
        var group = plansFor(preferences,map.id), index = group.items.findIndex(function (plan) { return plan.id === map.planId; });
        var item = { id:map.planId, name:map.planName, site:map.planSite, view:view };
        if (index >= 0) group.items[index] = item;
        else {
          if (group.items.length >= PLAN_LIMIT) fail('这张地图的战术方案已满，无法恢复新方案');
          group.items.push(item);
        }
        storePlans(preferences,map.id,group);
      });
    }
    var planSequence = 0, pendingPlan = null;
    function discardPlan() { planSequence++; pendingPlan = null; }
    function listImpact(before, incoming, after, mode) {
      var ids = Object.create(null), conflicts = 0;
      before.forEach(function (entry) { ids[entry.id] = true; });
      incoming.forEach(function (entry) { if (ids[entry.id]) conflicts++; });
      return { before: before.length, incoming: incoming.length, after: after.length, conflicts: conflicts,
        added: mode === 'merge' ? after.length - before.length : incoming.length - conflicts,
        replaced: mode === 'replace' ? before.length : 0 };
    }
    function desiredCallouts(before, incoming, mode) {
      var result = {}, impact = { before: 0, incoming: 0, after: 0, conflicts: 0, added: 0 };
      ['calls','spawns'].forEach(function (group) {
        var current = new Map(before[group]), merged = mode === 'merge' ? new Map(current) : new Map();
        incoming[group].forEach(function (row) {
          if (current.has(row[0])) impact.conflicts++;
          else impact.added++;
          if (!merged.has(row[0])) merged.set(row[0],row[1]);
        });
        result[group] = Array.from(merged);
        impact.before += current.size; impact.incoming += incoming[group].length; impact.after += merged.size;
      });
      return { value: result, impact: impact };
    }
    function restorePlan(document, before, mode) {
      var known = mapsById(), effects = [];
      var after = { format: FORMAT, version: document.version, createdAt: document.createdAt, maps: document.maps.map(function (map, index) {
        var original = before.document.maps[index], next = desiredMap(original, map, mode), meta = known[map.id];
        if (map.planId && mode === 'replace') Object.assign(next,{planName:map.planName,planSite:map.planSite});
        var name = meta.nameZh || meta.name || map.id;
        if (map.planId) name += ' · ' + next.planSite + ' / ' + next.planName;
        else if (document.version === PLAN_VERSION) name += ' · 默认方案';
        var impact = { id: map.id, name:name,
          markers: listImpact(original.markers, map.markers, next.markers, mode), floors: [],
          palette: { before: Object.keys(original.annotations.palette.colors).length, incoming: Object.keys(map.annotations.palette.colors).length,
            after: Object.keys(next.annotations.palette.colors).length, conflicts: Object.keys(map.annotations.palette.colors).filter(function (key) { return Object.prototype.hasOwnProperty.call(original.annotations.palette.colors, key); }).length } };
        if (map.planId) impact.planId = map.planId;
        if (map.callouts) {
          var names = desiredCallouts(original.callouts, map.callouts, mode);
          next.callouts = names.value;
          impact.callouts = names.impact;
        }
        map.floors.forEach(function (floor) {
          var row = { floor: floor, label: String(floor) + '层' }, floorMeta = (meta.floors || []).find(function (entry) { return Number(entry.id) === floor; });
          if (floorMeta) row.label = floorMeta.label || floorMeta.name || row.label;
          ['drawings', 'annotations'].forEach(function (kind) {
            var field = kind === 'drawings' ? 'strokes' : 'records';
            function records(value) { return value[kind].floors.find(function (entry) { return entry.floor === floor; }).document[field]; }
            row[kind] = listImpact(records(original), records(map), records(next), mode);
          });
          impact.floors.push(row);
        });
        effects.push(impact); return next;
      }) };
      if (document.iconLabels) {
        var local = before.document.iconLabels, incoming = document.iconLabels;
        after.iconLabels = mode === 'merge' ? Object.assign(Object.create(null), incoming, local)
          : Object.assign(Object.create(null), local, incoming);
      }
      var normalized = validate(after, true), replacements = mapsWithCallouts(normalized);
      storeRestoredViews(normalized, copy(before.preferences));
      if (replacements.length) callouts.checkCustomMaps(replacements);
      return { after: normalized, effects: effects };
    }
    function snapshotLabels(before, document) {
      if (document.iconLabels) before.document.iconLabels = host.MobileIconLabels.snapshot();
    }
    function previewState(document) {
      return JSON.stringify([document.maps, document.iconLabels]);
    }
    async function planImport(input, mode) {
      return exclusive(async function () {
        discardPlan();
        var sequence = planSequence;
        if (mode !== 'merge' && mode !== 'replace') fail('请选择合并或覆盖');
        function checkPlan() {
          if (sequence !== planSequence) fail('恢复预览已关闭，请重新选择文件');
        }
        var pending = await readRecoveryJournal('恢复');
        checkPlan();
        if (pending != null) fail('上次恢复尚未完成，请先重试恢复');
        var preview = await readImport(input, checkPlan);
        checkPlan();
        var localIds = Array.from(new Set(preview.document.maps.map(function (map) { return map.id; })));
        var calloutIds = mapsWithCallouts(preview.document).map(function (map) { return map.id; });
        var before = await capture(localIds, false, calloutIds, checkPlan, preview.document.maps);
        checkPlan();
        snapshotLabels(before, preview.document);
        var planned = restorePlan(preview.document, before, mode), token = String(sequence);
        pendingPlan = { token: token, mode: mode, input: JSON.stringify(preview.document), before: previewState(before.document) };
        return { token: token, mode: mode, maps: planned.effects, summary: preview.summary, warnings: preview.warnings };
      });
    }
    function limitWrites(document, incoming) {
      document.maps.forEach(function (map, index) {
        var floors = new Set(incoming.maps[index].floors);
        map.floors = map.floors.filter(function (floor) { return floors.has(floor); });
        ['drawings', 'annotations'].forEach(function (kind) {
          map[kind].floors = map[kind].floors.filter(function (row) { return floors.has(row.floor); });
        });
      });
    }
    async function apply(document, preferences, trustedRollback) {
      var known = mapsById();
      for (var index = 0; index < document.maps.length; index++) {
        var map = document.maps[index], meta = known[map.id] || (trustedRollback ? { id: map.id } : null); if (!meta) fail('恢复所需地图尚未就绪'); await engine.importTacticalMap(meta, map);
      }
      await options.setPreferences(copy(preferences));
      var names = mapsWithCallouts(document);
      if (names.length) callouts.replaceCustomMaps(names, { recoverDamaged: trustedRollback === true });
      if (document.iconLabels) host.MobileIconLabels.replace(document.iconLabels);
    }
    async function rollback(intent) {
      if (!intent || intent.version !== 1 || !intent.before || !intent.preferences || !intent.preferences.views) fail('恢复保护记录无效，请保留应用数据');
      var before = validate(intent.before, true); await apply(before, intent.preferences, true); await journal.clear();
    }
    async function recover() {
      return exclusive(async function () {
        var intent = await journal.get(); if (intent == null) { recoveryRequired = false; return false; }
        recoveryRequired = true;
        // Recovery has its own validated map IDs, floors, coordinates and records.
        // It must work even if the separately downloaded map catalog is unavailable.
        try { await rollback(intent); recoveryRequired = false; return true; } catch (error) { fail('上次恢复尚未回退完成，请重试并保留应用数据：' + error.message); }
      });
    }
    async function importData(input, mode, planToken) {
      return exclusive(async function () {
        if (mode !== 'merge' && mode !== 'replace') fail('请选择合并或覆盖');
        var pending = await readRecoveryJournal('恢复'); if (pending != null) { recoveryRequired = true; fail('上次恢复尚未完成，请先重试恢复'); }
        var document = (await readImport(input)).document, ids = Array.from(new Set(document.maps.map(function (map) { return map.id; })));
        var before = await capture(ids, false, mapsWithCallouts(document).map(function (map) { return map.id; }), undefined, document.maps), preferences = copy(before.preferences);
        snapshotLabels(before, document);
        if (planToken !== undefined && (!pendingPlan || pendingPlan.token !== planToken || pendingPlan.mode !== mode || pendingPlan.input !== JSON.stringify(document) || pendingPlan.before !== previewState(before.document))) {
          var stale = new Error('本机资料已变化，请重新预览后确认恢复'); stale.code = 'BACKUP_PREVIEW_STALE'; throw stale;
        }
        var after = restorePlan(document, before, mode).after;
        storeRestoredViews(after, preferences);
        // The rollback journal covers the same floors as the actual write.
        limitWrites(after, document);
        limitWrites(before.document, document);
        await commitChange(before, function () { return apply(after, preferences); }, '恢复');
        return { maps: ids.length, mode: mode };
      });
    }
    async function commitChange(before, write, action) {
      var intent = { version: 1, before: before.document, preferences: before.preferences };
      await journal.put(intent); recoveryRequired = true; pendingPlan = null;
      try { await write(); await journal.clear(); recoveryRequired = false; }
      catch (error) {
        try { await rollback(intent); recoveryRequired = false; }
        catch (rollbackError) { fail(action + '中断，保护记录已保留；请重试恢复后再编辑：' + rollbackError.message); }
        fail(action + '未完成，原资料已还原：' + error.message);
      }
    }
    function requireStoredPlan(snapshot, mapId, planId) {
      if (planId !== null && !plansFor(snapshot.preferences,mapId).items.some(function (plan) { return plan.id === planId; })) {
        fail('方案已变化，请重开后重试');
      }
    }
    async function storedPlanSnapshot(mapId, planId, action) {
      if (await readRecoveryJournal(action) != null) { recoveryRequired = true; fail('上次操作尚未回退，请先重新载入地图'); }
      var snapshot = await capture([mapId], false, [], undefined, [{ id:mapId, planId:planId }]);
      requireStoredPlan(snapshot,mapId,planId);
      return snapshot;
    }
    async function copyPlan(mapId, sourceId, value) {
      return exclusive(async function () {
        var target = planMetadata(value);
        var source = await storedPlanSnapshot(mapId, sourceId, '复制');
        var map = source.document.maps[0], group = plansFor(source.preferences,mapId);
        if (group.items.length >= PLAN_LIMIT) fail('这张地图的战术方案已满');
        if (group.items.some(function (plan) { return plan.id === target.id || plan.site === target.site && plan.name === target.name; })) fail('这个点位已有同名方案');
        var row = { id:mapId, planId:target.id, planName:target.name, planSite:target.site, floors:map.floors };
        var before = await capture([mapId], false, [], undefined, [row]);
        var after = { maps:[Object.assign(copy(map),row)] }, preferences = copy(before.preferences);
        storeRestoredViews(after, preferences);
        plansFor(preferences,mapId).active = target.id;
        await commitChange(before, function () { return apply(after, preferences); }, '复制');
      });
    }
    async function deletePlan(mapId, planId) {
      return exclusive(async function () {
        if (!planId) fail('默认方案不能删除');
        var before = await storedPlanSnapshot(mapId, planId, '删除');
        var preferences = copy(before.preferences), group = plansFor(preferences,mapId);
        group.items = group.items.filter(function (plan) { return plan.id !== planId; });
        if (group.active === planId) group.active = null;
        var meta = mapsById()[mapId];
        await commitChange(before, async function () {
          await engine.importTacticalMap(meta, before.document.maps[0], true);
          await options.setPreferences(preferences);
        }, '删除');
      });
    }
    async function exportPlan(mapId, planId, checkpoint) {
      return exclusive(async function () {
        if (await readRecoveryJournal('方案导出') != null) fail('上次操作尚未回退，请先重新载入地图');
        if (checkpoint) checkpoint();
        var snapshot = await capture([mapId], true, [], checkpoint, [{ id:mapId, planId:planId }]);
        requireStoredPlan(snapshot,mapId,planId);
        var map = snapshot.document.maps[0];
        var document = { format:SHARE_FORMAT, version:1, name:map.planName || '默认方案', site:map.planSite || '通用', map:map };
        delete map.planId; delete map.planName; delete map.planSite;
        if (bytes(JSON.stringify(document)) > MAX_BYTES) fail('方案文件超过32MB，无法导出');
        return document;
      });
    }
    async function readSharedPlan(input, checkpoint) {
      var value = unpack(input), row = value && value.map;
      if (!value || value.format !== SHARE_FORMAT || value.version !== 1 || !row || !id(row.id,64) ||
          'maps' in value || 'planId' in row || 'planName' in row || 'planSite' in row || 'callouts' in row) fail('请选择单独导出的 .r6plan.json 方案文件');
      var name = planText(value.name,'方案名称'), site = planText(value.site,'点位名称');
      if (options.ensureMaps) await options.ensureMaps([row.id]);
      if (checkpoint) checkpoint();
      // A legitimate shared plan may contain a floor from an earlier map revision.
      var floors = Object.create(null); if (Array.isArray(row.floors)) floors[row.id] = row.floors;
      var preview = describeImport(validate({ format:FORMAT, version:VERSION, maps:[row] },false,floors));
      var document = { format:SHARE_FORMAT, version:1, name:name, site:site, map:preview.document.maps[0] };
      var meta = mapsById()[row.id];
      return { document:document, mapName:meta.nameZh || meta.name || row.id, summary:preview.summary, warnings:preview.warnings };
    }
    async function importSharedPlan(input, value, currentMapId) {
      return exclusive(async function () {
        if (await readRecoveryJournal('方案导入') != null) { recoveryRequired = true; fail('上次操作尚未回退，请先重新载入地图'); }
        var target = planMetadata(value), shared = (await readSharedPlan(input)).document, map = shared.map;
        var row = { id:map.id, planId:target.id, planName:target.name, planSite:target.site, floors:map.floors };
        var before = await capture([map.id], false, [], undefined, [row]), preferences = copy(before.preferences);
        var group = plansFor(preferences,map.id);
        if (group.items.length >= PLAN_LIMIT) fail('这张地图的战术方案已满，请先腾出一个位置');
        if (group.items.some(function (plan) { return plan.id === target.id; })) fail('方案编号已存在，请重试');
        if (planNameTaken(group, target.name)) fail('这张地图已有同名方案，请改名后再导入');
        var incoming = desiredMap(before.document.maps[0],map,'replace');
        var after = { maps:[incoming] };
        storeRestoredViews(after,preferences);
        if (map.id === currentMapId) plansFor(preferences,map.id).active = target.id;
        await commitChange(before, function () { return apply(after, preferences); }, '导入');
        return { mapId:map.id };
      });
    }
    return { exportPlan: exportPlan, readSharedPlan: readSharedPlan, importSharedPlan: importSharedPlan, copyPlan: copyPlan, deletePlan: deletePlan, exportData: exportData, previewImport: previewImport, readImport: readImport, planImport: planImport, discardPlan: discardPlan, importData: importData, recover: recover, isBusy: function () { return busy; }, needsRecovery: function () { return recoveryRequired; } };
  }
  var api = { create: create, maxBytes: MAX_BYTES, planLimit:PLAN_LIMIT, planNameTaken:planNameTaken, planMetadata:planMetadata, plansFor:plansFor, storePlans:storePlans };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MobileTacticalBackup = api;
})(typeof window !== 'undefined' ? window : globalThis);
