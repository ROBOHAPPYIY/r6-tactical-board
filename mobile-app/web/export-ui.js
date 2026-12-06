(function (global) {
  'use strict';
  function create(options) {
    var ids = ['export-open','export-dialog','export-map-name','export-floor-list','export-resolution','export-dimensions','export-status','export-results','export-close','export-start','export-all','export-none'];
    var el = {}, busy = false, selectedMap = null, exportController = null, resuming = false, cancelling = false, runId = 0, savedResults = [];
    ids.forEach(function (id) { el[id] = document.getElementById(id); });
    el['export-retry-4k'] = document.getElementById('export-retry-4k');
    el['export-current'] = document.getElementById('export-current');
    ['export-cancel','export-progress','export-progress-bar','export-progress-label'].forEach(function (id) { el[id] = document.getElementById(id); });
    var progressState = { completed: 0, total: 0 }, selectedSourceGeneration, selectedPlanId;
    function floorName(floor) { return String(floor.label || floor.name || floor.id); }
    function floors() { return selectedMap && selectedMap.floors && selectedMap.floors.length ? selectedMap.floors : [{ id: 1, label: '全图' }]; }
    function selectedFloors() { return Array.prototype.map.call(el['export-floor-list'].querySelectorAll('input:checked'), function (checkbox) { return floors().find(function (floor) { return String(floor.id) === checkbox.value; }).id; }); }
    function remaining(floorsToSave, receipts) {
      return floorsToSave.filter(function (floor) {
        return !receipts.some(function (result) { return String(result.floor) === String(floor); });
      });
    }
    function dimensions() {
      var map = selectedMap || {}, box = map.viewBox || map.builtinViewBox, width = 16, height = 9;
      if (typeof box === 'string') box = box.trim().split(/[\s,]+/).map(Number);
      if (Array.isArray(box) && Number(box[2]) > 0 && Number(box[3]) > 0) { width = Number(box[2]); height = Number(box[3]); }
      else if (box && Number(box.width) > 0 && Number(box.height) > 0) { width = Number(box.width); height = Number(box.height); }
      var engine = options.engine, state = engine && engine.getState && engine.getState(), space = state && state.coordinateSpace;
      if (Array.isArray(space) && Number(space[2]) > 0 && Number(space[3]) > 0) { width = Number(space[2]); height = Number(space[3]); }
      else if (space && Number(space.width) > 0 && Number(space.height) > 0) { width = Number(space.width); height = Number(space.height); }
      var longEdge = Number(el['export-resolution'].value), factor = longEdge / Math.max(width,height);
      return { width: Math.round(width * factor), height: Math.round(height * factor) };
    }
    function refresh() {
      var size = dimensions(), checked = selectedFloors(), count = checked.length;
      el['export-dimensions'].textContent = size.width + ' × ' + size.height + ' 像素／层 · 已选 ' + count + ' 层 · 画布约 ' + Math.ceil(size.width * size.height * 4 / 1048576) + ' MiB';
      var pending = resuming ? remaining(checked, savedResults).length : count;
      el['export-start'].disabled = busy || !pending;
      el['export-start'].textContent = busy ? '正在生成并保存…' : resuming ? '继续导出剩余楼层' : '导出到相册';
      if (el['export-retry-4k']) el['export-retry-4k'].disabled = busy || !pending;
    }
    function setBusy(value) {
      busy = !!value;
      ['export-all','export-none','export-resolution'].forEach(function (id) { el[id].disabled = busy; });
      if (el['export-current']) el['export-current'].disabled = busy;
      // Older lightweight markup keeps its original cancel entry. The shipped
      // dialog has a dedicated cancel button and never repurposes its close icon.
      var explicitCancel = !!el['export-cancel'];
      el['export-close'].disabled = explicitCancel && busy;
      el['export-close'].textContent = !explicitCancel && busy ? '取消导出' : '×';
      el['export-close'].classList.toggle('export-cancel', !explicitCancel && busy);
      el['export-close'].setAttribute('aria-label', busy ? explicitCancel ? '导出中，请先取消导出' : '取消正在进行的导出，已保存的图片保留' : '关闭楼层导出');
      if (explicitCancel) {
        el['export-cancel'].hidden = !busy;
        el['export-cancel'].disabled = cancelling || !exportController;
        el['export-cancel'].textContent = cancelling ? '正在取消…' : '取消导出';
        el['export-cancel'].title = exportController ? '停止剩余楼层，已保存的图片保留' : '当前环境不支持取消，请等待导出结束';
      }
      el['export-floor-list'].querySelectorAll('input').forEach(function (input) { input.disabled = busy; });
      refresh();
    }
    function renderProgress(completed, total, detail) {
      progressState.completed = Math.max(0, Math.min(total, completed)); progressState.total = total;
      if (el['export-progress']) el['export-progress'].hidden = false;
      var text = '已保存 ' + progressState.completed + ' / ' + total + ' 层';
      if (el['export-progress-bar']) {
        el['export-progress-bar'].max = Math.max(1, total); el['export-progress-bar'].value = progressState.completed;
        el['export-progress-bar'].setAttribute('aria-valuetext', text);
      }
      if (el['export-progress-label']) el['export-progress-label'].textContent = text + (detail ? ' · ' + detail : '');
    }
    function confirmedResults(values, selection) {
      var seen = {};
      return (Array.isArray(values) ? values : []).filter(function (value) {
        var key = value && String(value.floor);
        if (!value || seen[key] || !selection.some(function (floor) { return String(floor) === key; }) ||
            !(typeof value.uri === 'string' && value.uri || typeof value.path === 'string' && value.path) ||
            !Number.isFinite(value.width) || !Number.isFinite(value.height) || value.width <= 0 || value.height <= 0) return false;
        seen[key] = true; return true;
      });
    }
    function combineResults(previous, current) {
      return previous.filter(function (value) { return !current.some(function (next) { return String(next.floor) === String(value.floor); }); }).concat(current);
    }
    function sameSource(state) {
      var current = options.getMap();
      return !!(current && selectedMap && current.id === selectedMap.id && state.mapId === selectedMap.id &&
        state.sourceGeneration === selectedSourceGeneration && state.planId === selectedPlanId);
    }
    function open() {
      if (busy) return;
      var map = options.getMap(), state = options.engine.getState();
      if (!map || state.mapId !== map.id) return;
      selectedMap = map;
      selectedSourceGeneration = state.sourceGeneration; selectedPlanId = state.planId;
      // The update catalogue can mutate while this dialog is open. Keep the
      // user's chosen floor labels stable until the dialog is opened again.
      selectedMap = Object.assign({}, selectedMap, { floors: (selectedMap.floors || []).map(function (floor) { return Object.assign({},floor); }) });
      if (options.beforeOpen) options.beforeOpen();
      el['export-map-name'].textContent = selectedMap.nameZh || selectedMap.name || selectedMap.id;
      el['export-floor-list'].querySelectorAll('label').forEach(function (node) { node.remove(); });
      var initial = [state.leftFloor];
      if (state.split) initial.push(state.rightFloor);
      floors().forEach(function (floor) {
        var label = document.createElement('label'), input = document.createElement('input'), caption = document.createElement('span');
        input.type = 'checkbox'; input.value = String(floor.id); input.checked = initial.some(function (id) { return String(id) === String(floor.id); }); input.setAttribute('aria-label', '导出 ' + floorName(floor));
        input.addEventListener('change', refresh); caption.textContent = floorName(floor); label.appendChild(input); label.appendChild(caption); el['export-floor-list'].appendChild(label);
      });
      el['export-results'].hidden = true; el['export-results'].textContent = '';
      resuming = false; savedResults = []; if (el['export-retry-4k']) el['export-retry-4k'].hidden = true;
      if (el['export-progress']) el['export-progress'].hidden = true;
      el['export-status'].textContent = '保存位置：相册 · Pictures/R6Maps';
      el['export-dialog'].hidden = false; document.getElementById('map-stage').inert = true; setBusy(false);
    }
    function close() {
      if (busy) {
        if (!el['export-cancel']) cancel();
        return false;
      }
      el['export-dialog'].hidden = true;
      if (options.onClose) options.onClose();
      else document.getElementById('map-stage').inert = false;
      return true;
    }
    function cancel() {
      if (!busy || cancelling) return false;
      if (!exportController) { el['export-status'].textContent = '当前环境不支持取消，请等待导出结束。'; return false; }
      cancelling = true; exportController.abort();
      el['export-status'].textContent = '正在取消，已保存的图片会保留…';
      if (el['export-cancel']) { el['export-cancel'].disabled = true; el['export-cancel'].textContent = '正在取消…'; }
      else el['export-close'].disabled = true;
      return true;
    }
    function showResults(results) {
      el['export-results'].textContent = '';
      (results || []).forEach(function (result) {
        var row = document.createElement('li'), floor = floors().find(function (floor) { return String(floor.id) === String(result.floor); });
        row.textContent = (floor ? floorName(floor) : String(result.floor)) + ' · ' + result.width + ' × ' + result.height + ' · ' + (result.filename || result.path || '已保存图片');
        el['export-results'].appendChild(row);
      });
      el['export-results'].hidden = !el['export-results'].children.length;
    }
    async function start() {
      if (busy || !selectedMap || el['export-dialog'].hidden) return;
      var retained = resuming ? savedResults.slice() : [];
      var selection = remaining(selectedFloors(), retained);
      if (!selection.length) { refresh(); return; }
      if (!global.MobileMapExport || typeof global.MobileMapExport.exportFloors !== 'function') { el['export-status'].textContent = '当前环境无法导出，请使用完整安卓版。'; return; }
      if (!sameSource(options.engine.getState())) { el['export-status'].textContent = '地图已切换或仍在载入，请关闭窗口后重新选择。'; return; }
      var total = retained.length + selection.length, ticket = ++runId;
      savedResults = retained; cancelling = false;
      exportController = typeof global.AbortController === 'function' ? new global.AbortController() : null;
      setBusy(true); showResults(retained); renderProgress(retained.length, total, '准备导出');
      el['export-status'].textContent = '正在准备…';
      if (el['export-retry-4k']) el['export-retry-4k'].hidden = true;
      try {
        var results = await global.MobileMapExport.exportFloors(options.engine, selection, { longEdge: Number(el['export-resolution'].value), signal: exportController && exportController.signal, onProgress: function (progress) {
          if (!busy || ticket !== runId || cancelling || exportController && exportController.signal.aborted) return;
          var index = Number(progress && progress.index), phase = progress && progress.phase;
          var stages = { compose: '准备图层', render: '生成图片', save: '保存到相册', permission: '等待相册权限' };
          var validIndex = Number.isInteger(index) && index >= 1 && index <= selection.length &&
            progress && String(progress.floor) === String(selection[index - 1]);
          if (validIndex && stages[phase]) {
            var floor = floors().find(function (floor) { return String(floor.id) === String(progress.floor); });
            var detail = (floor ? floorName(floor) : String(progress.floor)) + ' · ' + stages[phase];
            // A new floor begins only after the previous save was confirmed.
            // Work within a floor is a stage label, never an estimated percentage.
            renderProgress(Math.max(progressState.completed, retained.length + index - 1), total, detail);
            el['export-status'].textContent = detail + '…';
          } else if (phase === 'permission') {
            renderProgress(progressState.completed, total, stages.permission);
            el['export-status'].textContent = '请在系统提示中允许保存图片。';
          } else if (phase !== 'complete') el['export-status'].textContent = progress && progress.message || '正在导出…';
        } });
        var confirmed = confirmedResults(results, selection);
        if (!Array.isArray(results) || confirmed.length !== selection.length || results.length !== selection.length) {
          var incomplete = new Error('未收到全部图片的保存确认，请检查相册后重试。'); incomplete.partialResults = confirmed; throw incomplete;
        }
        savedResults = combineResults(retained, confirmed); resuming = false;
        showResults(savedResults); renderProgress(savedResults.length, total, '完成');
        el['export-status'].textContent = '已保存 ' + savedResults.length + ' 张到相册 · Pictures/R6Maps';
      } catch (error) {
        var partial = confirmedResults(error && error.partialResults, selection);
        savedResults = combineResults(retained, partial);
        var unfinished = remaining(selection, partial).length;
        resuming = savedResults.length > 0 && unfinished > 0;
        showResults(savedResults); renderProgress(savedResults.length, total, '');
        var cancelled = /cancel|取消/i.test(String(error && error.code || '') + ' ' + String(error && error.message || ''));
        el['export-status'].textContent = (cancelled ? '已取消导出。' : '导出未完成：' + (error && error.message || '请检查可用空间或相册权限后重试。')) + (savedResults.length ? ' 已保存 ' + savedResults.length + ' 张。' : '');
        if (!cancelled && el['export-resolution'].value === '6144' && /内存|编码|解码|图层|画布|容量|图片生成/.test(String(error && error.message || ''))) {
          if (el['export-retry-4k']) el['export-retry-4k'].hidden = !unfinished;
          el['export-resolution'].value = '4096';
          el['export-status'].textContent += ' 已切换为 4096 像素，可直接重试；已保存的图片保留。';
        }
      } finally { exportController = null; cancelling = false; setBusy(false); }
    }
    el['export-open'].addEventListener('click',open);
    el['export-close'].addEventListener('click',close);
    if (el['export-cancel']) el['export-cancel'].addEventListener('click',cancel);
    el['export-dialog'].addEventListener('click',function (event) { if (event.target === el['export-dialog']) close(); });
    el['export-resolution'].addEventListener('change',refresh);
    el['export-start'].addEventListener('click',start);
    if (el['export-retry-4k']) el['export-retry-4k'].addEventListener('click',function () {
      if (busy) return;
      el['export-resolution'].value = '4096'; start();
    });
    el['export-all'].addEventListener('click',function () { el['export-floor-list'].querySelectorAll('input').forEach(function (input) { input.checked = true; }); refresh(); });
    el['export-none'].addEventListener('click',function () { el['export-floor-list'].querySelectorAll('input').forEach(function (input) { input.checked = false; }); refresh(); });
    if (el['export-current']) el['export-current'].addEventListener('click',function () {
      if (busy || !selectedMap) return;
      var state = options.engine.getState();
      if (!sameSource(state)) { el['export-status'].textContent = '地图已切换或仍在载入，请关闭窗口后重新选择。'; return; }
      var activeFloor = state.split && state.activePane === 1 ? state.rightFloor : state.leftFloor;
      var current = floors().find(function (floor) { return String(floor.id) === String(activeFloor); });
      if (!current) { el['export-status'].textContent = '当前楼层不在导出目录中，请重新打开面板。'; return; }
      el['export-floor-list'].querySelectorAll('input').forEach(function (input) { input.checked = input.value === String(current.id); });
      refresh(); el['export-status'].textContent = '已选择当前视窗楼层：' + floorName(current) + '。点“导出到相册”保存。';
    });
    return { open: open, close: close, cancel: cancel, isOpen: function () { return !el['export-dialog'].hidden; }, handleBack: function () { if (el['export-dialog'].hidden) return false; if (busy) cancel(); else close(); return true; } };
  }
  global.MobileExportUI = { create: create };
})(window);
