/* Personal map shortcuts. Catalogue records, cached maps and tactical data stay elsewhere. */
(function (root) {
  'use strict';
  var KEY = 'r6calls.mobile.mapLibrary.v1', RECENT_LIMIT = 5, FAVORITE_LIMIT = 512;
  // Ubisoft Y11S4 Vital Signal map-page playlists, captured 2026-12-04.
  // The “标准” filter corresponds to Ubisoft's Unranked playlist.
  var pools = {
    ranked:[
      'bank','border','casino','chalet','club','coastline','consulate',
      'fortress','kafe','kanal','labs','lair','oregon','outback',
      'villa'
    ],
    standard:[
      'bank','border','casino','chalet','club','coastline','consulate',
      'emerald','favela','fortress','house','kafe','kanal','labs',
      'lair','oregon','outback','plane','skyscraper','stadiumalpha','stadiumbravo',
      'themepark','tower','villa','yacht'
    ]
  };
  var aliases = {
    bank:['yinhang','yh'], bartlett:['bateleitedaxue','btltdx','bu'], border:['bianjing','bj'], chalet:['muwu','mw'],
    closequarters:['jinjulizhandou','jjlzd','jinzhan','cq'], club:['julebuhuisuo','julebu','huisuo','jlb','hs','ch'],
    coastline:['haianxian','hax'], casino:['kalipusuoduchang','duchang','klpsdc','dc','cc'], consulate:['lingshiguan','lsg'],
    district:['zhanqu','zq'], emerald:['feicuiyuan','fcy','ep'], favela:['pinminku','pmk'], fortress:['yaosai','ys'],
    hereford:['helifujidi','hlfjd','hb'], house:['zhijiagehaozhai','haozhai','zjghz','hz'],
    kafe:['dusituoyefusijikafeiguan','kafeiguan','kafei','kfg','kf','kd'], kanal:['yunhe','yh'],
    lair:['huxuelangchao','huxue','hxlc','hx'], labs:['yongyeangangshiyanshi','shiyanshi','yyag','sys','nl'],
    oregon:['elegangxiangjianwuzhai','elegang','elg','eg'], outback:['huangmofuwuzhan','huangmo','hmfwz','hm'],
    plane:['zongtongzhuanji','zongtong','ztzj','zt','pp'], skyscraper:['motiandalou','mtdl'],
    stadiumalpha:['jingjichang2020','jingjichanga','jjc2020','jjca','sa'], stadiumbravo:['bhaojingjichang','jingjichangb','bjjc','jjcb','sb'],
    themepark:['zhutigongyuan','ztgy','tp'], tower:['talou','tl'], villa:['zhuangyuan','zy'], yacht:['youting','yt']
  };
  function identifier(value) { return typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/i.test(value); }
  function normalized(value) {
    if (typeof value !== 'string') return '';
    if (value.normalize) value = value.normalize('NFKD');
    return value.toLowerCase().replace(/[\u0300-\u036f]/g,'').replace(/[\s_'’\-().（）·]/g,'');
  }
  function initials(value) {
    if (typeof value !== 'string') return '';
    var words = value.replace(/([a-z])([A-Z])/g,'$1 $2').match(/[a-z0-9]+/ig) || [];
    return words.map(function (word) { return word.charAt(0); }).join('').toLowerCase();
  }
  function matches(map, query) {
    var needle = normalized(query); if (!needle) return true; if (!map) return false;
    var terms = [map.id,map.name,map.nameZh,map.chineseName,initials(map.name),initials(map.id)];
    if (Object.prototype.hasOwnProperty.call(aliases,map.id)) terms = terms.concat(aliases[map.id]);
    return terms.some(function (term) { return normalized(term).indexOf(needle) !== -1; });
  }
  function list(value, limit) {
    if (!Array.isArray(value) || value.length > limit || value.some(function (id) { return !identifier(id); })) throw new Error('Invalid shortcut list');
    return value.filter(function (id,index) { return value.indexOf(id) === index; });
  }
  function create(options) {
    options = options || {}; var host = options.host || root, recent = [], favorites = [], error = '', writable = true;
    function storage() {
      var store = Object.prototype.hasOwnProperty.call(options,'storage') ? options.storage : host.localStorage;
      if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') throw new Error('Storage unavailable');
      return store;
    }
    function load() {
      try {
        var raw = storage().getItem(KEY), saved = raw === null ? null : JSON.parse(raw);
        if (saved !== null && (!saved || saved.version !== 1 || typeof raw !== 'string' || raw.length > 65536)) throw new Error('Invalid shortcut record');
        var nextRecent = saved === null ? [] : list(saved.recent,RECENT_LIMIT), nextFavorites = saved === null ? [] : list(saved.favorites,FAVORITE_LIMIT);
        recent = nextRecent; favorites = nextFavorites; error = ''; writable = true; return true;
      } catch (ignored) { writable = false; error = '快捷地图记录暂不可用，仍可使用全部地图；请检查存储后重开应用。'; return false; }
    }
    function persist(nextRecent,nextFavorites) {
      if (!writable && !load()) return false;
      try { storage().setItem(KEY,JSON.stringify({version:1,recent:nextRecent,favorites:nextFavorites})); }
      catch (ignored) { error = '快捷地图未能保存，原收藏和最近记录保留；请检查可用存储后重试。'; return false; }
      recent = nextRecent; favorites = nextFavorites; error = ''; return true;
    }
    load();
    return {
      getState:function () { return {version:1,recent:recent.slice(),favorites:favorites.slice(),error:error}; },
      visit:function (id) {
        if (!identifier(id)) { error = '地图编号无效，最近记录未修改。'; return false; }
        if (!writable && !load()) return false;
        return persist([id].concat(recent.filter(function (old) { return old !== id; })).slice(0,RECENT_LIMIT),favorites.slice());
      },
      toggleFavorite:function (id) {
        if (!identifier(id)) { error = '地图编号无效，收藏未修改。'; return false; }
        if (!writable && !load()) return false;
        var next = favorites.filter(function (old) { return old !== id; });
        if (next.length === favorites.length) {
          if (favorites.length >= FAVORITE_LIMIT) { error = '收藏已满，请先取消一些收藏。'; return false; }
          next.push(id);
        }
        return persist(recent.slice(),next);
      },
      select:function (maps, settings) {
        settings = settings || {}; var filter = settings.filter, available = Array.isArray(maps) ? maps.filter(function (map) { return map && identifier(map.id); }) : [], ordered;
        if (Object.prototype.hasOwnProperty.call(pools,filter)) available = available.filter(function (map) { return map.poolMembership ? map.poolMembership[filter] === true : pools[filter].indexOf(map.id) >= 0; });
        if (filter === 'recent') ordered = recent.map(function (id) { return available.find(function (map) { return map.id === id; }); }).filter(Boolean);
        else if (filter === 'favorites') ordered = available.filter(function (map) { return favorites.indexOf(map.id) >= 0; });
        else ordered = available.filter(function (map) { return favorites.indexOf(map.id) >= 0; }).concat(available.filter(function (map) { return favorites.indexOf(map.id) < 0; }));
        return ordered.filter(function (map) { return matches(map,settings.query); });
      }
    };
  }
  var api = {KEY:KEY,RECENT_LIMIT:RECENT_LIMIT,create:create,matches:matches};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MobileMapLibrary = api;
})(typeof window !== 'undefined' ? window : globalThis);
