/* Downloadable SVG label vocabulary and map-specific names saved on this device. */
(function (root) {
  'use strict';
  var packKey = 'r6calls.mobile.mapCallouts.v1', customKey = 'r6calls.mobile.mapCalloutNames.v1';
  var checkKey = 'r6calls.mobile.mapCalloutChecks.v1';
  var deferredMessage = '词表已保存，将在导出完成后生效';
  var damagedCustomKey = 'r6calls.mobile.mapCalloutNames.damaged.v1';
  var groups = ['calls', 'spawns'];
  var common = new Map(Object.entries({
    'stairs': '楼梯', 'staircase': '楼梯', 'landing': '楼梯平台', 'hall': '大厅', 'hallway': '走廊',
    'corridor': '走廊', 'balcony': '阳台', 'roof': '屋顶', 'basement': '地下室', 'terrace': '露台',
    'lobby': '大厅', 'garage': '车库', 'kitchen': '厨房', 'storage': '储藏室', 'office': '办公室',
    'entrance': '入口', 'exit': '出口', 'catwalk': '高架走道', 'gantry': '高架平台', 'cctv': '监控室', 'atm': '自动取款机'
  }));
  var directions = { north: '北侧', south: '南侧', east: '东侧', west: '西侧', upper: '上层', lower: '下层' };
  function plain(value) { return value && typeof value === 'object' && !Array.isArray(value); }
  function label(value) { return typeof value === 'string' && !!value.trim() && value.length <= 160 && !/[\u0000-\u001f\u007f-\u009f]/.test(value); }
  function mapId(value) { return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value); }
  function decode(value) { return value.replace(/&quot;|&#39;|&apos;|&amp;/g, function (s) { return { '&quot;': '"', '&#39;': "'", '&apos;': "'", '&amp;': '&' }[s]; }); }
  function key(value) { return decode(value).trim().replace(/\s+/g, ' ').toLowerCase(); }
  function han(value) { return /[\u3400-\u9fff]/.test(value); }
  function normalizedTerms(table) {
    var terms = new Map(), conflicts = new Set();
    Object.entries(table).forEach(function (entry) {
      var name = key(entry[0]), value = decode(entry[1]).trim(), prior = terms.get(name);
      if (conflicts.has(name)) return;
      var previous = prior && prior.display;
      if (han(value) && han(previous) && previous !== value) {
        terms.delete(name);
        conflicts.add(name);
      } else if (han(value) || !han(previous)) terms.set(name, { raw: entry[1], display: value });
    });
    return { terms: terms, conflicts: conflicts };
  }
  function validCheckTime(value) { return Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000; }
  function modifiedTime(value) {
    if (typeof value !== 'string' || value.length !== 29) return 0;
    var time = Date.parse(value);
    return validCheckTime(time) && new Date(time).toUTCString() === value ? time : 0;
  }
  function termId(id, group, name) { return JSON.stringify([id, group, name]); }
  function customId(id, group, original) { return termId(id, group, key(original)); }
  function termSourceDate(dates, defaultDate, id, group, name) {
    var carried = dates && dates[termId(id, group, name)];
    return carried === 0 || validCheckTime(carried) ? carried : defaultDate;
  }
  var MAX_CUSTOM = 20000;
  function checkedCustomGroups(value) {
    if (!plain(value) || Object.keys(value).length !== groups.length) throw new Error('备份报点译名分组无效');
    var total = 0, result = {};
    groups.forEach(function (group) {
      var rows = value[group], seen = new Set();
      if (!Array.isArray(rows) || (total += rows.length) > MAX_CUSTOM) throw new Error('备份报点译名数量无效');
      result[group] = rows.map(function (row) {
        if (!Array.isArray(row) || row.length !== 2 || !label(row[0]) || !label(row[1]) || !han(row[1])) throw new Error('备份报点译名无效');
        var original = key(row[0]);
        if (seen.has(original)) throw new Error('备份报点译名重复');
        seen.add(original);
        return [original, row[1].trim()];
      }).sort(function (a,b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
    });
    return result;
  }
  function validPack(pack) {
    if (!plain(pack) || !/^[a-f0-9]{64}$/.test(pack.revision)) return false;
    var total = 0;
    return groups.every(function (group) {
      var tables = pack[group];
      return plain(tables) && Object.keys(tables).length <= 256 && Object.keys(tables).every(function (id) {
        if (!mapId(id) || !plain(tables[id])) return false;
        var names = Object.keys(tables[id]); total += names.length;
        return names.length <= 2048 && total <= 20000 && names.every(function (name) { return label(name) && label(tables[id][name]); });
      });
    }) && total > 0;
  }
  function create(host) {
    var base = host.MobileMapData || {}, installed = null, active = null, pending = null, indexes = null;
    var custom = new Map(), message = '内置报点可离线使用', lastChecked = null, ignoredLabels = 0, ignoredPlaceholders = 0, ignoredMaps = 0, missingGroup = '';
    try {
      var savedCheck = Number(host.localStorage.getItem(checkKey));
      if (validCheckTime(savedCheck)) lastChecked = savedCheck;
    } catch (error) {}
    function readCustom(selectedMaps) {
      var raw = host.localStorage.getItem(customKey), rows;
      var result = { values: new Map(), damaged: null, untouchedRows: [] };
      if (!raw) return result;
      try { rows = JSON.parse(raw); } catch (error) { rows = null; }
      if (!Array.isArray(rows) || rows.length > MAX_CUSTOM) {
        result.damaged = raw;
        return result;
      }
      rows.forEach(function (row) {
        var parts = Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && partsFor(row[0]);
        if (!parts || !label(row[1])) {
          result.damaged = raw;
          return;
        }
        if (!han(row[1])) {
          // A scoped restore must carry unrelated bad rows through without activating them.
          if (selectedMaps && !selectedMaps.has(parts[0])) result.untouchedRows.push(row);
          else result.damaged = raw;
          return;
        }
        result.values.set(row[0], row[1]);
      });
      return result;
    }
    function backupRecord(recoverDamaged, selectedMaps) {
      var saved;
      try { saved = readCustom(selectedMaps); } catch (error) { throw new Error('暂时无法读取本机译名，请重试'); }
      if (saved.damaged && !recoverDamaged) throw new Error('本机译名记录损坏，请先在地图设置中保存译名后再试');
      return saved;
    }
    function partsFor(id) {
      var parts;
      try { parts = JSON.parse(id); } catch (error) {}
      if (!Array.isArray(parts) || parts.length !== 3 || !mapId(parts[0]) || groups.indexOf(parts[1]) < 0 || !label(parts[2])) {
        return null;
      }
      return parts;
    }
    function snapshotCustomMaps(ids) {
      var result = new Map(ids.map(function (id) { return [id, { calls: [], spawns: [] }]; }));
      backupRecord(false, result).values.forEach(function (name, id) {
        var parts = partsFor(id), target = result.get(parts[0]);
        if (target) target[parts[1]].push([parts[2], name]);
      });
      return result;
    }
    function planCustomMaps(entries, recoverDamaged) {
      if (busyExport()) throw new Error('请在图片导出完成后恢复报点译名');
      var replacements = new Map(), after = new Map();
      entries.forEach(function (entry) {
        if (!mapId(entry.id) || replacements.has(entry.id)) throw new Error('备份报点地图编号重复或无效');
        replacements.set(entry.id, checkedCustomGroups(entry.callouts));
      });
      var saved = backupRecord(recoverDamaged, replacements), before = saved.values;
      before.forEach(function (name,id) { if (!replacements.has(partsFor(id)[0])) after.set(id,name); });
      replacements.forEach(function (value,id) {
        groups.forEach(function (group) {
          value[group].forEach(function (row) { after.set(JSON.stringify([id,group,row[0]]),row[1]); });
        });
      });
      if (after.size + saved.untouchedRows.length > MAX_CUSTOM) throw new Error('恢复后本机报点译名将超过两万条');
      return { before: before, after: after, damaged: saved.damaged, untouchedRows: saved.untouchedRows };
    }
    function replaceCustomMaps(entries, options) {
      var change = planCustomMaps(entries, options && options.recoverDamaged === true);
      var equal = !change.damaged && change.before.size === change.after.size;
      if (equal) change.after.forEach(function (name,id) { if (change.before.get(id) !== name) equal = false; });
      if (equal) return;
      try {
        if (change.damaged) host.localStorage.setItem(damagedCustomKey, change.damaged);
        host.localStorage.setItem(customKey, JSON.stringify(Array.from(change.after).concat(change.untouchedRows)));
      }
      catch (error) { throw new Error('译名保存失败，请检查可用存储后重试'); }
      custom = change.after;
      notify();
    }
    try {
      var stored = JSON.parse(host.localStorage.getItem(packKey));
      if (validPack(stored)) {
        installed = active = stored;
        message = '已下载的报点词表可离线使用';
      }
    } catch (error) {}
    try { custom = readCustom().values; } catch (error) {}
    function build(group) {
      var maps = new Map(), shared = new Map();
      var activeDate = modifiedTime(active && active.lastModified), baseDate = modifiedTime(base.calloutLastModified);
      var carriedDates = active && active.carriedTermDates;
      [base, active].forEach(function (source) {
        if (!source || !source[group]) return;
        Object.keys(source[group]).forEach(function (id) {
          var rows = maps.get(id) || new Map(); maps.set(id, rows);
          normalizedTerms(source[group][id]).terms.forEach(function (entry, name) {
            var preceding = rows.get(name);
            if (source === active && preceding !== undefined && baseDate) {
              var date = termSourceDate(carriedDates, activeDate, id, group, name);
              if (date && date < baseDate && (han(preceding) || !han(entry.display))) return;
            }
            if (han(entry.display) || !han(preceding)) rows.set(name, entry.display);
          });
        });
      });
      maps.forEach(function (rows) {
        rows.forEach(function (value, name) {
          if (han(value)) shared.set(name, !shared.has(name) || shared.get(name) === value ? value : null);
        });
      });
      return { maps: maps, shared: shared };
    }
    function resolve(id, group, original) {
      if (groups.indexOf(group) < 0 || !label(original)) return original;
      var override = custom.get(customId(id, group, original));
      if (override) return override;
      var name = key(original);
      if (!indexes) indexes = { calls: build('calls'), spawns: build('spawns') };
      var index = indexes[group], local = index.maps.get(id), exact = local && local.get(name);
      if (exact && han(exact)) return exact;
      if (group === 'calls' && id === 'tower' && name === 'main reception') return '主接待处';
      var shared = index.shared.get(name);
      if (shared) return shared;
      function word(part) {
        var personal = custom.get(customId(id, group, part));
        var term = local && local.get(part);
        if (personal || han(term)) return personal || term;
        if (group === 'spawns') {
          // A spawn can be named after a room on this map.
          var rooms = indexes.calls.maps.get(id), room = rooms && rooms.get(part);
          var roomOverride = custom.get(customId(id, 'calls', part));
          if (roomOverride || han(room)) return roomOverride || room;
        }
        return index.shared.get(part) || common.get(part);
      }
      function withSuffix(phrase) {
        var suffix = /^(.+) (stairs|staircase|entrance|exit|spawn)$/.exec(phrase);
        var stem = suffix && word(suffix[1]);
        return stem && stem + (suffix[2] === 'spawn' ? '出生点' : common.get(suffix[2]));
      }
      var direct = common.get(name);
      if (direct) return direct;
      var direction = /^(north|south|east|west|upper|lower) (.+)$/.exec(name);
      if (direction) {
        var place = word(direction[2]) || withSuffix(direction[2]);
        if (place) return directions[direction[1]] + place;
      }
      return withSuffix(name) || exact || original;
    }
    function notify(id, packChanged) {
      if (host.dispatchEvent && host.CustomEvent) host.dispatchEvent(new host.CustomEvent('r6-map-callouts-change', { detail: { mapId: id || null, packChanged: packChanged === true } }));
    }
    function busyExport() { return host.MobileMapExport && host.MobileMapExport.isBusy && host.MobileMapExport.isBusy(); }
    function activate() {
      if (active === installed || busyExport()) return;
      active = installed; indexes = null;
      message = pending ? '发现地图报点词表更新' : '地图报点词表已更新，可离线使用';
      notify(null, true);
    }
    if (host.addEventListener) host.addEventListener('r6-map-export-idle', activate);
    function revision() { return installed ? installed.revision : base.calloutRevision; }
    function failed(reason, invalidResponse) {
      if (invalidResponse) pending = null;
      ignoredLabels = ignoredPlaceholders = ignoredMaps = 0;
      missingGroup = '';
      message = '词表检查失败，保留现有译名。' + (reason || '请重新检查');
      if (pending) message += '。上次查到的词表仍可手动安装';
    }
    function recoverTranslations(pack, unusableMaps) {
      var missing = pack.missingTranslations, missingMaps = pack.missingMaps, missingGroups = pack.missingGroups;
      if (missing === undefined && missingMaps === undefined && missingGroups === undefined) return pack;
      if (missingGroups !== undefined && (!Array.isArray(missingGroups) || missingGroups.length !== 1)) return null;
      if (missing !== undefined && (!Array.isArray(missing) || missing.length > 20000)) return null;
      if (missingMaps !== undefined && (!Array.isArray(missingMaps) || missingMaps.length > 512)) return null;
      var recovered = Object.assign({}, pack), byMap = new Map(), seenMaps = new Set();
      var carriedDates = Object.create(null);
      var installedDate = modifiedTime(installed && installed.lastModified), bundledDate = modifiedTime(base.calloutLastModified);
      var installedDates = installed && installed.carriedTermDates;
      function previousTranslations(group, id) {
        var prior = installed && installed[group][id];
        if (!plain(prior)) return null;
        var previous = normalizedTerms(prior).terms;
        previous.forEach(function (entry, name) {
          entry.sourceDate = termSourceDate(installedDates, installedDate, id, group, name);
        });
        if (bundledDate) {
          normalizedTerms(base[group] && base[group][id] || {}).terms.forEach(function (entry, name) {
            var saved = previous.get(name);
            if (saved && saved.sourceDate && saved.sourceDate < bundledDate
              && (han(entry.display) || !han(saved.display))) previous.delete(name);
          });
        }
        return previous;
      }
      function restoreMap(group, id) {
        var saved = previousTranslations(group, id);
        if (!saved || !saved.size) return;
        var table = Object.create(null);
        Object.entries(installed[group][id]).forEach(function (entry) {
          var name = key(entry[0]), prior = saved.get(name);
          if (!prior) return;
          table[entry[0]] = entry[1];
          carriedDates[termId(id, group, name)] = prior.sourceDate;
        });
        recovered[group][id] = table;
      }
      groups.forEach(function (group) { recovered[group] = Object.assign(Object.create(null), pack[group]); });
      var unavailableGroup = missingGroups && missingGroups[0];
      if (missingGroups) {
        if (groups.indexOf(unavailableGroup) < 0 || Object.keys(pack[unavailableGroup]).length) return null;
        Object.keys(installed && installed[unavailableGroup] || {}).forEach(function (id) { restoreMap(unavailableGroup, id); });
      }
      for (var map of missingMaps || []) {
        if (!Array.isArray(map) || map.length !== 2) return null;
        var mapGroup = map[0], mapKey = map[1], missingId = mapGroup + '/' + mapKey;
        if (groups.indexOf(mapGroup) < 0 || mapGroup === unavailableGroup || !mapId(mapKey) || seenMaps.has(missingId)
          || Object.prototype.hasOwnProperty.call(pack[mapGroup], mapKey)) return null;
        seenMaps.add(missingId);
        restoreMap(mapGroup, mapKey);
      }
      for (var row of missing || []) {
        if (!Array.isArray(row) || row.length !== 3) return null;
        var group = row[0], id = row[1], original = row[2];
        if (groups.indexOf(group) < 0 || !mapId(id) || !label(original) || !Object.prototype.hasOwnProperty.call(pack[group], id)) return null;
        var tableId = group + '/' + id;
        if (unusableMaps.has(tableId)) continue;
        var table = byMap.get(tableId);
        if (!table) {
          var previous = previousTranslations(group, id);
          if (!previous) continue;
          var clean = pack[group][id];
          table = { existing: new Set(Object.keys(clean).map(key)), previous: previous };
          byMap.set(tableId, table);
          recovered[group][id] = Object.assign(Object.create(null), clean);
        }
        var normalized = key(original);
        if (!table.existing.has(normalized) && table.previous.has(normalized)) {
          var prior = table.previous.get(normalized);
          recovered[group][id][original] = prior.raw;
          carriedDates[termId(id, group, normalized)] = prior.sourceDate;
          table.existing.add(normalized);
        }
      }
      unusableMaps.forEach(function (map) { restoreMap(map[0], map[1]); });
      delete recovered.missingTranslations;
      delete recovered.missingMaps;
      delete recovered.missingGroups;
      if (Object.keys(carriedDates).length) recovered.carriedTermDates = carriedDates;
      return validPack(recovered) ? recovered : null;
    }
    function isolateUnusableTerms(pack, unusableMaps) {
      var missing = pack.missingTranslations;
      if (missing !== undefined && !Array.isArray(missing)) return null;
      var cleaned = pack, skipped = 0, placeholders = 0;
      groups.forEach(function (group) {
        Object.entries(pack[group]).forEach(function (row) {
          var id = row[0], table = row[1], normalized = normalizedTerms(table), unusable = new Set(normalized.conflicts);
          normalized.terms.forEach(function (entry, name) {
            if (!han(entry.display) && key(entry.raw) === name) unusable.add(name);
          });
          if (!unusable.size) return;
          if (cleaned === pack) {
            cleaned = Object.assign({}, pack);
            missing = missing ? missing.slice() : [];
          }
          if (cleaned[group] === pack[group]) cleaned[group] = Object.assign(Object.create(null), pack[group]);
          // A nonempty source table with no trustworthy terms cannot establish removals.
          if (unusable.size === normalized.terms.size + normalized.conflicts.size) {
            cleaned[group][id] = Object.create(null);
            unusableMaps.set(group + '/' + id, [group, id]);
            return;
          }
          var safe = Object.create(null), reported = new Set();
          Object.entries(table).forEach(function (entry) {
            var name = key(entry[0]);
            if (!unusable.has(name)) { safe[entry[0]] = entry[1]; return; }
            if (normalized.conflicts.has(name)) skipped++; else placeholders++;
            if (!reported.has(name)) {
              missing.push([group, id, entry[0]]);
              reported.add(name);
            }
          });
          cleaned[group][id] = safe;
        });
      });
      if (cleaned !== pack) {
        cleaned.missingTranslations = missing;
        var existing = Number.isInteger(pack.ignoredLabels) && pack.ignoredLabels > 0 ? pack.ignoredLabels : 0;
        cleaned.ignoredLabels = Math.min(20000, existing + skipped);
        cleaned.ignoredPlaceholders = placeholders;
        if (unusableMaps.size) {
          var priorMaps = Number.isInteger(pack.ignoredMaps) && pack.ignoredMaps > 0 ? pack.ignoredMaps : 0;
          cleaned.ignoredMaps = Math.min(512, priorMaps + unusableMaps.size);
        }
      }
      return cleaned;
    }
    function offer(pack, checkedAt) {
      if (!validPack(pack)) { failed('词表格式无效', true); return; }
      if (Object.prototype.hasOwnProperty.call(pack, 'carriedTermDates')) {
        // The recorded dates belong to locally recovered terms, never to the upstream pack.
        pack = Object.assign({}, pack);
        delete pack.carriedTermDates;
      }
      var unavailable = pack.missingGroups;
      var unusableMaps = new Map();
      pack = isolateUnusableTerms(pack, unusableMaps);
      if (pack && unusableMaps.size && !validPack(pack)) { failed('词表缺少有效译名', true); return; }
      if (pack) pack = recoverTranslations(pack, unusableMaps);
      if (!pack) { failed('词表缺项信息无效', true); return; }
      ignoredLabels = Number.isInteger(pack.ignoredLabels) && pack.ignoredLabels > 0 && pack.ignoredLabels <= 20000 ? pack.ignoredLabels : 0;
      ignoredPlaceholders = Number.isInteger(pack.ignoredPlaceholders) && pack.ignoredPlaceholders > 0 && pack.ignoredPlaceholders <= 20000 ? pack.ignoredPlaceholders : 0;
      missingGroup = unavailable ? unavailable[0] : '';
      ignoredMaps = Number.isInteger(pack.ignoredMaps) && pack.ignoredMaps > 0 && pack.ignoredMaps <= 512 ? pack.ignoredMaps : 0;
      lastChecked = validCheckTime(checkedAt) ? checkedAt : Date.now();
      try { host.localStorage.setItem(checkKey, String(lastChecked)); } catch (error) {}
      var packDate = modifiedTime(pack.lastModified);
      var installedDate = modifiedTime(installed && installed.lastModified);
      var bundledDate = modifiedTime(base.calloutLastModified);
      var knownDate = Math.max(installedDate, bundledDate, modifiedTime(pending && pending.lastModified));
      if (packDate && packDate < knownDate && (pack.revision !== revision() || pending && pending.revision !== pack.revision)) {
        message = pending ? '发现地图报点词表更新' : active !== installed ? deferredMessage : '已保留来源日期较新的报点词表';
        return;
      }
      if (installedDate && installedDate < bundledDate && pack.revision === base.calloutRevision) {
        pending = null;
        message = active !== installed ? deferredMessage : '内置报点词表已是最新版本';
        return;
      }
      pending = pack.revision === revision() ? null : pack;
      if (!pending && installed && packDate > installedDate) {
        // Identical text can acquire a source date after upgrading a legacy cache.
        try {
          host.localStorage.setItem(packKey, JSON.stringify(pack));
          installed = pack;
          message = deferredMessage;
          activate();
          return;
        } catch (error) { /* Keep the current dictionary if metadata could not be saved. */ }
      }
      message = pending ? '发现地图报点词表更新' : active !== installed ? deferredMessage : '地图报点词表已是最新版本';
    }
    function installPending() {
      if (!pending) return;
      try { host.localStorage.setItem(packKey, JSON.stringify(pending)); }
      catch (error) { message = '词表保存失败，请检查可用存储后重试'; return; }
      installed = pending; pending = null; message = deferredMessage; activate();
    }
    function setCustom(id, group, original, value) {
      if (!mapId(id) || groups.indexOf(group) < 0 || !label(original) || value !== '' && (!label(value) || !han(value))) throw new Error('请输入含中文的报点名');
      if (busyExport()) throw new Error('请在导出完成后修改译名');
      var saved;
      try { saved = readCustom(); } catch (error) { throw new Error('暂时无法读取本机译名，请重试'); }
      var next = saved.damaged ? new Map(custom) : saved.values;
      if (saved.damaged) saved.values.forEach(function (text, name) { next.set(name, text); });
      var name = customId(id, group, original);
      if (value) next.set(name, value.trim()); else next.delete(name);
      if (next.size > MAX_CUSTOM) throw new Error('本机报点译名数量已达上限');
      try {
        if (saved.damaged) host.localStorage.setItem(damagedCustomKey, saved.damaged);
        host.localStorage.setItem(customKey, JSON.stringify(Array.from(next)));
      }
      catch (error) { throw new Error('译名保存失败，请检查可用存储后重试'); }
      custom = next; notify(id);
      return !!saved.damaged;
    }
    return {
      resolve: resolve, normalizedName: key, setCustom: setCustom, offer: offer, failed: failed, installPending: installPending,
      checkedCustomGroups: checkedCustomGroups, snapshotCustomMaps: snapshotCustomMaps,
      checkCustomMaps: function (entries) { planCustomMaps(entries); }, replaceCustomMaps: replaceCustomMaps,
      hasCustom: function (id, group, original) { return custom.has(customId(id, group, original)); },
      getState: function () {
        var detail = message;
        if (ignoredLabels) detail += '。跳过 ' + ignoredLabels + ' 条异常译名';
        if (ignoredPlaceholders) detail += '。跳过 ' + ignoredPlaceholders + ' 条英文占位译名';
        if (ignoredMaps) detail += '。跳过 ' + ignoredMaps + ' 份异常地图词表';
        if (missingGroup) detail += '。' + (missingGroup === 'calls' ? '房间与楼梯' : '出生点') + '词表异常，保留现有译名';
        return { update: !!pending, availableRevision: pending && pending.revision, message: detail, lastChecked: lastChecked };
      }
    };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.MobileMapCallouts = create(root);
})(typeof window !== 'undefined' ? window : globalThis);
