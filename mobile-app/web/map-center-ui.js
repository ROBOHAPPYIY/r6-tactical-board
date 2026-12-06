/* Explicit custom-center picking. Storage and coordinate transforms stay in the engine. */
(function (root) {
  'use strict';
  function point(value) { return value && Number.isFinite(value.x) && Number.isFinite(value.y) && value.x >= 0 && value.x <= 1 && value.y >= 0 && value.y <= 1; }
  function create(options) {
    var engine = options.engine, app = options.root, doc = options.document || app.ownerDocument, host = doc.defaultView || root;
    var nodes = {}, active = false, busy = false, disposed = false, mapId = null, candidate = null, pointers = new Map(), multiple = false;
    var previews = [], removes = [], centerKey = '', settingsMessage = '';
    ['settings-map-center-name','settings-map-center-status','map-center-edit','map-center-reset','map-center-toolbar','map-center-hint','map-center-save','map-center-cancel','map-stage'].forEach(function (id) {
      nodes[id] = doc.getElementById(id); if (!nodes[id]) throw new Error('地图中心组件缺失：' + id);
    });
    function listen(target, name, callback, capture) { target.addEventListener(name, callback, !!capture); removes.push(function () { target.removeEventListener(name, callback, !!capture); }); }
    function state() { return engine && typeof engine.getState === 'function' ? engine.getState() || {} : {}; }
    function currentCenter() { return engine && typeof engine.getMapCenter === 'function' ? engine.getMapCenter() : null; }
    function text(node,value) { if(node.textContent!==value)node.textContent=value; }
    function prop(node,key,value) { if(node[key]!==value)node[key]=value; }
    function hint(message) { text(nodes['map-center-hint'],message); prop(nodes['map-center-hint'],'title',message); }
    function clearPointers() { pointers.clear(); multiple = false; }
    function controls() { prop(nodes['map-center-save'],'disabled',busy || !candidate); prop(nodes['map-center-cancel'],'disabled',busy); }
    function layout(change) {
      var token = typeof engine.beginLayoutChange === 'function' ? engine.beginLayoutChange() : null;
      change();
      if (token !== null && typeof engine.endLayoutChange === 'function') engine.endLayoutChange(token);
      else if (typeof engine.resize === 'function') engine.resize();
    }
    function removePreviews() { previews.forEach(function (node) { if (node && node.parentNode) node.parentNode.removeChild(node); }); previews = []; }
    function updatePreviews() {
      if (!active || !candidate) { previews.forEach(function (node) { prop(node,'hidden',true); }); return; }
      var value = state();
      [0,1].forEach(function (index) {
        var canvas = doc.getElementById(index ? 'map-right' : 'map-left');
        if (!canvas) return;
        var node = previews[index];
        if (!node) {
          node = doc.createElement('span'); node.className = 'map-center-preview'; node.setAttribute('aria-hidden','true'); previews[index] = node;
        }
        if (node.parentNode !== canvas) canvas.appendChild(node);
        var projected = typeof engine.projectMapPoint === 'function' ? engine.projectMapPoint(candidate, index) : null, box = canvas.getBoundingClientRect();
        if (index && !value.split || !projected || !(box.width > 0 && box.height > 0) || projected.x < box.left || projected.x > box.left + box.width || projected.y < box.top || projected.y > box.top + box.height) { prop(node,'hidden',true); return; }
        prop(node,'hidden',false);var left=projected.x-box.left+'px',top=projected.y-box.top+'px';if(node.style.left!==left)node.style.left=left;if(node.style.top!==top)node.style.top=top;
      });
    }
    function finish() {
      if (!active) return false;
      active = false; busy = false; mapId = null; candidate = null; clearPointers();
      if (typeof engine.setMapCenterPicking === 'function') engine.setMapCenterPicking(false);
      layout(function () { app.classList.remove('map-center-editing'); nodes['map-center-toolbar'].hidden = true; removePreviews(); });
      controls();
      if (typeof options.onEnd === 'function') options.onEnd();
      render(state()); return true;
    }
    function render(value) {
      if (disposed) return;
      value = value || state();
      if (active && value.mapId !== mapId) finish();
      var center = null, readError = '';
      try { center = currentCenter(); } catch (error) { readError = error.message || '中心设置暂时不可用'; }
      var nextKey = center ? [center.mapId,center.x,center.y,center.source,center.error||''].join('|') : '';
      if (nextKey !== centerKey) { centerKey = nextKey; settingsMessage = ''; }
      var name = typeof options.getMapName === 'function' ? options.getMapName() : value.mapId;
      text(nodes['settings-map-center-name'],name || value.mapId || '未载入地图');
      var message = doc.getElementById('map-message'), loading = nodes['map-stage'].getAttribute('aria-busy') === 'true' || message && !message.hidden;
      var available = !!(value.mapId && center && center.mapId === value.mapId && point(center) && !loading && typeof engine.setMapCenter === 'function');
      prop(nodes['map-center-edit'],'disabled',busy || active || !available);
      prop(nodes['map-center-reset'],'disabled',busy || active || !available || typeof engine.resetMapCenter !== 'function');
      text(nodes['settings-map-center-status'],readError || settingsMessage || (center && center.error ? center.error : !available ? '地图载入后可设置' : center.source === 'custom' ? '已自定义，各楼层共用' : '自动识别，各楼层共用'));
      controls(); updatePreviews();
    }
    function start() {
      if (disposed || active || busy) return false;
      render(state()); if (nodes['map-center-edit'].disabled) return false;
      try { if (typeof options.beforeStart === 'function' && options.beforeStart() === false) return false; }
      catch (error) { settingsMessage = error.message || '暂时无法进入选点'; render(state()); return false; }
      var value = state(); if (!value.mapId) return false;
      active = true; mapId = value.mapId; candidate = null; settingsMessage = ''; clearPointers();
      if (typeof engine.setMapCenterPicking === 'function') engine.setMapCenterPicking(true);
      layout(function () { app.classList.add('map-center-editing'); nodes['map-center-toolbar'].hidden = false; });
      hint('点地图选中心；可拖动、双指查看'); controls();
      if (typeof options.onStart === 'function') options.onStart();
      render(state()); return true;
    }
    function changed() { if (typeof options.onChange === 'function') options.onChange(currentCenter()); }
    function save() {
      if (!active || busy || !candidate || state().mapId !== mapId) return false;
      busy = true; controls();
      try {
        var saved = engine.setMapCenter({ x:candidate.x, y:candidate.y });
        if (saved === false || saved && saved.error) throw new Error(saved && saved.error || '中心未能保存，请重试');
      } catch (error) { busy = false; hint(error.message || '中心未能保存，候选点已保留'); controls(); return false; }
      try { if (typeof engine.recenter === 'function') engine.recenter(); }
      catch (error) { busy = false; hint('中心已保存，复位未完成，请重试'); controls(); return false; }
      settingsMessage = '自定义中心已保存，各楼层共用'; finish(); changed(); return true;
    }
    function reset() {
      if (disposed || busy || active) return false;
      render(state()); if (nodes['map-center-reset'].disabled) return false;
      busy = true; controls();
      try {
        var center = engine.resetMapCenter();
        if (center === false || center && center.error) throw new Error(center && center.error || '暂时无法恢复自动中心');
        settingsMessage = '已恢复自动中心，各楼层共用'; busy = false; render(state()); changed(); return true;
      } catch (error) { busy = false; settingsMessage = error.message || '恢复失败，原中心保留'; render(state()); return false; }
    }
    function insideMap(event) { return nodes['map-stage'].contains(event.target) && !(event.target.closest && event.target.closest('button,input,select,textarea,[data-no-gesture]')); }
    function paneIndex(target) { var right = doc.getElementById('map-right'), parent = doc.getElementById('right-pane'); return right && (right === target || right.contains(target)) || parent && (parent === target || parent.contains(target)) ? 1 : 0; }
    function now() { return host.Date && host.Date.now ? host.Date.now() : Date.now(); }
    listen(nodes['map-stage'],'pointerdown',function (event) {
      if (!active || busy || !insideMap(event) || event.button !== undefined && event.button !== 0) return;
      pointers.set(event.pointerId,{x:event.clientX,y:event.clientY,max:0,at:now(),pane:paneIndex(event.target)});
      if (pointers.size > 1) multiple = true;
    },true);
    listen(nodes['map-stage'],'pointermove',function (event) {
      var initial = pointers.get(event.pointerId); if (!initial) return;
      initial.max = Math.max(initial.max,Math.hypot(event.clientX-initial.x,event.clientY-initial.y));
    },true);
    listen(nodes['map-stage'],'pointerup',function (event) { var initial=pointers.get(event.pointerId);if(initial)initial.releasing=true; },true);
    function endPointer(event,cancelled) {
      var initial = pointers.get(event.pointerId); if (!initial) return;
      pointers.delete(event.pointerId);
      var blocked = multiple || cancelled || !active || busy || state().mapId !== mapId || initial.max > 10 || Math.hypot(event.clientX-initial.x,event.clientY-initial.y)>10 || now()-initial.at>300;
      if (!pointers.size) multiple = false;
      if (blocked) return;
      var selected;
      try { selected = engine.mapPointAt(event.clientX,event.clientY,initial.pane); }
      catch (error) { hint(error.message || '暂时无法选点，请重试'); return; }
      if (!point(selected)) { hint('请点地图范围内，原候选点保留'); return; }
      candidate = {x:selected.x,y:selected.y}; hint('已选候选中心；点“保存并复位”确认'); controls(); updatePreviews();
    }
    listen(nodes['map-stage'],'pointerup',function (event) { endPointer(event,false); });
    listen(nodes['map-stage'],'pointercancel',function (event) { endPointer(event,true); });
    listen(nodes['map-stage'],'lostpointercapture',function (event) { var initial=pointers.get(event.pointerId);if(initial&&initial.releasing)return;endPointer(event,true); });
    listen(host,'blur',clearPointers);
    listen(nodes['map-center-edit'],'click',start);
    listen(nodes['map-center-save'],'click',save);
    listen(nodes['map-center-cancel'],'click',finish);
    listen(nodes['map-center-reset'],'click',reset);
    render(state());
    return {
      render:render, isActive:function () { return active; }, start:start, cancel:finish, handleBack:function () { return active ? finish() : false; },
      destroy:function () { if (disposed) return; finish(); disposed=true; removes.forEach(function (remove) { remove(); }); removes=[]; removePreviews(); }
    };
  }
  var api={create:create};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MobileMapCenterUI=api;
})(typeof window!=='undefined'?window:globalThis);
