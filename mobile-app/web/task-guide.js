/* Optional, action-oriented help. This module never edits or exports tactical data. */
(function (root) {
  'use strict';
  var KEY = 'r6calls.mobile.taskGuide.v1';
  var STEPS = [
    { id:'map', title:'先选一张地图', text:'点左上地图名，搜索或从收藏、最近中选图。', action:'去选地图', hint:'点一张地图卡片即可打开；楼层在底部切换。' },
    { id:'marker', title:'标出一个位置', text:'打开标注 → 红点标记，点地图添加，再点红点删除。', action:'去标一个红点', hint:'点地图添加红点；两窗和各楼层共享红点。' },
    { id:'export', title:'导出完整楼层', text:'打开导出，选“仅当前楼层”，再点“导出到相册”。', action:'去选择导出楼层', hint:'先选楼层与清晰度，确认后才保存；包含标注和笔迹。' }
  ];
  function create(options) {
    options = options || {};
    var doc = options.document || root.document, host = doc.defaultView || root;
    var mount = doc.getElementById('task-guide'), opener = doc.getElementById('task-guide-open');
    var active = false, step = 0, disposed = false, left = false, offered = false, serial = 0, removes = [];
    if (!mount) throw new Error('三步上手组件缺失');
    // Only this preference belongs here. No map, layer, undo or draft state is persisted.
    try { offered = host.localStorage.getItem(KEY) === 'shown'; } catch (ignored) {}
    mount.classList.add('task-guide'); mount.hidden = true;
    mount.setAttribute('aria-labelledby','task-guide-title');
    mount.innerHTML = '<div class="task-guide-heading"><span id="task-guide-progress"></span><button id="task-guide-close" type="button" aria-label="关闭三步上手">收起</button></div>' +
      '<h2 id="task-guide-title" tabindex="-1"></h2><p id="task-guide-instruction"></p>' +
      '<button id="task-guide-go" class="primary-button" type="button"></button>' +
      '<div class="task-guide-navigation"><button id="task-guide-prev" type="button">上一步</button><span>可随时跳过，按实际需要操作</span><button id="task-guide-next" type="button">下一步</button></div>' +
      '<p id="task-guide-status" role="status" aria-live="polite"></p>';
    var nodes = {};
    ['title','progress','instruction','go','prev','next','close','status'].forEach(function (name) { nodes[name] = doc.getElementById('task-guide-' + name); });
    function focus(node) {
      if (!node || node.disabled || node.closest('[hidden],[inert]')) return;
      try { node.focus({preventScroll:true}); } catch (ignored) { if (node.focus) node.focus(); }
    }
    function listen(node,name,callback) {
      if (!node) return;
      node.addEventListener(name,callback);
      removes.push(function () { node.removeEventListener(name,callback); });
    }
    function state() { try { return options.engine && options.engine.getState(); } catch (ignored) { return null; } }
    function ready() { var value = state(); return !!(value && value.mapId && (!value.annotations || value.annotations.ready !== false) && (!value.drawing || value.drawing.ready !== false)); }
    function idle() {
      var value = state(), notice = doc.getElementById('app-notice');
      if (notice && !notice.hidden) return false;
      if (doc.querySelector('.updates-backdrop:not([hidden]),.picker-backdrop:not([hidden]),#startup-screen:not([hidden]),#annotations-panel:not([hidden])')) return false;
      return !!(value && !value.markerMode && (!value.annotations || !value.annotations.mode || value.annotations.mode === 'off') && (!value.drawing || !value.drawing.mode || value.drawing.mode === 'off'));
    }
    function render() {
      var current = STEPS[step];
      nodes.title.textContent = current.title;
      nodes.progress.textContent = '三步上手 · ' + (step + 1) + ' / 3';
      nodes.instruction.textContent = current.text;
      nodes.go.textContent = current.action;
      nodes.prev.disabled = step === 0;
      nodes.next.textContent = step === STEPS.length - 1 ? '结束引导' : '下一步';
      nodes.status.textContent = '';
      // Browsing help and opening a map remain available while a map is loading.
      nodes.go.disabled = step > 0 && !ready();
      if (nodes.go.disabled) nodes.status.textContent = '地图准备好后即可操作；也可先阅读下一步。';
    }
    function open() {
      if (disposed) return false;
      left = false; active = true; mount.hidden = false;
      if (opener) opener.setAttribute('aria-expanded','true');
      render(); focus(nodes.title); return true;
    }
    function close(restoreFocus) {
      serial++; active = false; mount.hidden = true;
      if (opener) opener.setAttribute('aria-expanded','false');
      if (restoreFocus !== false) focus(opener);
    }
    function move(delta) {
      if (disposed || !active) return;
      if (step + delta >= STEPS.length) { step = 0; close(); return; }
      step = Math.max(0,step + delta); render(); focus(nodes.title);
    }
    function perform() {
      if (disposed || !active) return false;
      if (step > 0 && !ready()) { render(); return false; }
      var current = STEPS[step], callback = options.onAction;
      if (typeof callback !== 'function') { nodes.status.textContent = '此入口暂不可用，请按文字提示操作。'; return false; }
      try {
        if (callback(current.id) === false) { nodes.status.textContent = '暂未打开，请稍后重试或按文字提示操作。'; return false; }
      } catch (ignored) { nodes.status.textContent = '暂未打开，请稍后重试或按文字提示操作。'; return false; }
      // Opening an entry does not prove the user chose a map, placed a point or saved an image.
      if (options.notice && options.notice.show) options.notice.show(current.hint,{duration:5000});
      return true;
    }
    function offer() {
      if (disposed || left || offered || !options.notice || typeof options.notice.show !== 'function' || !ready() || !idle()) return false;
      offered = true;
      try { host.localStorage.setItem(KEY,'shown'); } catch (ignored) {}
      var token = ++serial;
      options.notice.show('第一次使用？三步上手：选图 → 标点 → 导出',{
        duration:5000,label:'试一试',action:function () {
          if (disposed || left || token !== serial) return;
          if (typeof options.onOpen === 'function' && options.onOpen() === false) return;
          step = 0; open();
        }
      });
      return true;
    }
    function leave() { left = true; close(false); }
    listen(opener,'click',function () { step = 0; open(); });
    listen(nodes.close,'click',function () { close(); });
    listen(nodes.prev,'click',function () { move(-1); });
    listen(nodes.next,'click',function () { move(1); });
    listen(nodes.go,'click',perform);
    listen(host,'pagehide',leave);
    listen(doc,'visibilitychange',function () { if (doc.hidden) leave(); });
    return {
      open:open, close:close, offer:offer, perform:perform,
      render:function () { if (active && !disposed) render(); },
      onAppLeave:leave,
      getState:function () { return {open:active,step:step,offered:offered}; },
      destroy:function () { if (disposed) return; close(false); disposed = true; removes.forEach(function (remove) { remove(); }); removes = []; }
    };
  }
  var api = {STORAGE_KEY:KEY,create:create};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MobileTaskGuide = api;
})(typeof window !== 'undefined' ? window : globalThis);
