/* A clear action may offer its existing session undo until another interaction. */
(function (root) {
  'use strict';
  function create(options) {
    var engine = options.engine, doc = options.document || root.document, notice = options.notice, host = doc.defaultView || root, pending = null, generation = 0, expiry = null, removes = [];
    var types = { 'marker-clear': { key:'markers', label:'全部红点', undo:'undoMarkers' }, 'annotation-clear': { key:'annotations', label:'本层图标', undo:'undoAnnotation' }, 'drawing-clear': { key:'drawing', label:'当前视窗笔迹', undo:'undoDrawing' } };
    function snapshot(id) {
      var type = types[id], state = engine.getState(), tool = type.key === 'markers' ? null : state[type.key] || {}, pane = tool ? Number(tool.pane) || 0 : 0;
      return { mapId:state.mapId, floor:tool ? (pane ? state.rightFloor : state.leftFloor) : null, pane:pane, split:!!state.split,
        count:tool ? tool.count || 0 : (state.markers || []).length, canUndo:tool ? !!tool.canUndo : !!state.canUndoMarkers,
        mode:tool ? tool.mode : !!state.markerMode, preview:!!(tool && tool.propertyPreview), ready:!tool || tool.ready !== false };
    }
    function same(a,b) { return a.mapId === b.mapId && a.floor === b.floor && a.pane === b.pane && a.split === b.split && a.mode === b.mode; }
    function cancel() { generation++; host.clearTimeout(expiry); expiry = null; if (pending) { pending = null; notice.hide(); } }
    function observe() { if (pending) { var now = snapshot(pending.id); if (!same(pending.scope,now) || now.count || !now.canUndo || !now.ready) cancel(); } }
    function listen(node,event,fn,capture) { node.addEventListener(event,fn,!!capture); removes.push(function () { node.removeEventListener(event,fn,!!capture); }); }
    ['pointerdown','click','keydown','input','change'].forEach(function (name) {
      listen(doc,name,function (event) { if (name === 'keydown' && ['Tab','Shift','Control','Alt','Meta'].indexOf(event.key) >= 0) return; if (!notice.contains(event.target)) cancel(); },true);
    });
    Object.keys(types).forEach(function (id) {
      var control = doc.getElementById(id); if (!control) return;
      listen(control,'click',function () {
        var before = snapshot(id), token = ++generation;
        if (!before.count || !before.ready || before.preview || control.disabled) return;
        Promise.resolve().then(function () {
          if (token !== generation) return;
          var after = snapshot(id); if (!same(before,after) || after.count || !after.canUndo || !after.ready) return;
          pending = { id:id, scope:after };
          expiry = host.setTimeout(function () { if (token === generation) { pending = null; generation++; } expiry = null; },5000);
          notice.show('已清空' + types[id].label + ' · 5秒内可撤销', { duration:5000, label:'撤销', action:function () {
            if (!pending || token !== generation) return;
            var current = snapshot(id), valid = same(after,current) && !current.count && current.canUndo && current.ready;
            pending = null; generation++; host.clearTimeout(expiry); expiry = null;
            if (valid && typeof engine[types[id].undo] === 'function') engine[types[id].undo]();
          } });
        });
      },true);
    });
    return { observe:observe, cancel:cancel, destroy:function () { cancel(); removes.forEach(function (remove) { remove(); }); removes = []; } };
  }
  var api={create:create}; if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.MobileClearFeedback=api;
})(typeof window!=='undefined'?window:globalThis);
