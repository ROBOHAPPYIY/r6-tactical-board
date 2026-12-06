/* Per-map shared reset/rotation pivots; map and annotation data stay untouched. */
(function (host) {
  'use strict';
  var KEY = 'r6calls.mobile.mapCenters.v1', MAX_MAPS = 512, MAX_BYTES = 65536;
  function own(value, key) { return Object.prototype.hasOwnProperty.call(value, key); }
  function mapId(value) { return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(value); }
  function point(value) { return value && typeof value === 'object' && !Array.isArray(value) && own(value, 'x') && own(value, 'y') && typeof value.x === 'number' && typeof value.y === 'number' && Number.isFinite(value.x) && Number.isFinite(value.y) && value.x >= 0 && value.x <= 1 && value.y >= 0 && value.y <= 1; }
  function create(options) {
    options = options || {};
    var currentHost = options.host || host;
    function storage() {
      var value;
      try { value = own(options, 'storage') ? options.storage : currentHost.localStorage; }
      catch (error) { throw new Error('地图中心设置无法读取，请检查手机存储'); }
      if (!value || typeof value.getItem !== 'function' || typeof value.setItem !== 'function') throw new Error('地图中心设置存储不可用');
      return value;
    }
    function read() {
      var raw;
      try { raw = storage().getItem(KEY); }
      catch (error) { throw new Error('地图中心设置无法读取，请检查手机存储'); }
      var maps = Object.create(null);
      if (raw === null || raw === undefined) return { version: 1, maps: maps };
      var value;
      try { if (typeof raw !== 'string' || raw.length > MAX_BYTES) throw new Error(); value = JSON.parse(raw); }
      catch (error) { throw new Error('已保存的地图中心格式无效，原设置已保留'); }
      if (!value || value.version !== 1 || Object.keys(value).length !== 2 || !own(value, 'maps') || !value.maps || typeof value.maps !== 'object' || Array.isArray(value.maps) || Object.keys(value.maps).length > MAX_MAPS) throw new Error('已保存的地图中心格式无效，原设置已保留');
      Object.keys(value.maps).forEach(function (id) {
        var center = value.maps[id];
        if (!mapId(id) || !point(center) || Object.keys(center).length !== 2) throw new Error('已保存的地图中心坐标无效，原设置已保留');
        maps[id] = { x: center.x, y: center.y };
      });
      return { version: 1, maps: maps };
    }
    function checkId(id) { if (!mapId(id)) throw new Error('地图中心的地图编号无效'); }
    function write(document) {
      var raw = JSON.stringify(document);
      if (raw.length > MAX_BYTES || Object.keys(document.maps).length > MAX_MAPS) throw new Error('地图中心设置数量过多，请先恢复部分地图的自动中心');
      try { storage().setItem(KEY, raw); }
      catch (error) { throw new Error('地图中心保存失败，请检查手机存储后重试'); }
    }
    return {
      get: function (id) { checkId(id); var maps = read().maps; return own(maps, id) ? { x: maps[id].x, y: maps[id].y } : null; },
      set: function (id, center) {
        checkId(id); if (!point(center)) throw new Error('地图中心坐标无效，请在地图内重新选点');
        var document = read(); document.maps[id] = { x: center.x, y: center.y }; write(document);
        return { x: center.x, y: center.y };
      },
      remove: function (id) { checkId(id); var document = read(); if (!own(document.maps, id)) return false; delete document.maps[id]; write(document); return true; }
    };
  }
  var api = { KEY: KEY, create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else host.MobileMapCenterSettings = api;
})(typeof window !== 'undefined' ? window : globalThis);
