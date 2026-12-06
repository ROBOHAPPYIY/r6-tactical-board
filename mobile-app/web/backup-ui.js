/* Explicit file picking and confirmation for versioned editable tactics. */
(function (root) {
  'use strict';
  function createFileTransfer(host) {
    var session = null, CHUNK = 65536, MAX_BYTES = 32 * 1024 * 1024;
    function check(current) { if (!current()) throw new Error('已取消，应用内资料保留'); }
    function bridge(method, args) {
      if (!host.NativeTacticalBackup || typeof host.NativeTacticalBackup[method] !== 'function') throw new Error('请在安卓应用中使用文件备份与恢复');
      var value = JSON.parse(host.NativeTacticalBackup[method].apply(host.NativeTacticalBackup, args || []));
      if (!value || !value.ok) throw new Error(value && value.error || '备份文件操作失败');
      if (value.state === 'failed') throw new Error(value.error || '文件操作未完成');
      if (value.state === 'cancelled') throw new Error('已取消，应用内资料保留');
      return value;
    }
    async function statusUntil(expected, current) {
      var started = Date.now();
      for (;;) {
        check(current);
        var value = bridge('status', [session]);
        if (expected.indexOf(value.state) >= 0) return value;
        if (Date.now() - started > 600000) throw new Error('文件选择等待超时，请重新操作');
        await new Promise(function (resolve) { host.setTimeout(resolve, 150); });
      }
    }
    function encode(text) {
      if (host.TextEncoder) return new host.TextEncoder().encode(text);
      var binary = unescape(encodeURIComponent(text)); return Uint8Array.from(binary, function (c) { return c.charCodeAt(0); });
    }
    function decode(data) {
      if (host.TextDecoder) return new host.TextDecoder('utf-8', { fatal: true }).decode(data);
      var parts = []; for (var offset = 0; offset < data.length; offset += 8192) parts.push(String.fromCharCode.apply(null, data.subarray(offset, offset + 8192)));
      return decodeURIComponent(escape(parts.join('')));
    }
    async function save(value, filename, current, choosing, sharing, downloads) {
      check(current);
      var data = encode(JSON.stringify(value));
      session = bridge('beginSave', [filename, data.length]).session;
      for (var offset = 0, index = 0; offset < data.length; offset += CHUNK, index++) {
        check(current);
        var part = data.subarray(offset, offset + CHUNK), binary = '';
        for (var p = 0; p < part.length; p++) binary += String.fromCharCode(part[p]);
        bridge('append', [session, index, host.btoa(binary)]);
        if (index % 8 === 0) await new Promise(function (resolve) { host.setTimeout(resolve, 0); });
      }
      check(current);
      bridge(sharing ? 'commitShare' : downloads ? 'commitDownload' : 'commit', [session, filename]); choosing();
      return statusUntil([sharing ? 'shared' : 'saved'], current);
    }
    async function open(current, choosing, reading, external) {
      check(current);
      session = bridge(external ? 'beginExternalPlan' : 'beginOpen').session; choosing();
      var value = await statusUntil(['ready'], current);
      check(current);
      if (!Number.isInteger(value.bytes) || value.bytes <= 0 || value.bytes > MAX_BYTES) throw new Error('文件为空或超过32MB');
      var data = new Uint8Array(value.bytes);
      reading();
      for (var offset = 0, index = 0; offset < data.length; offset += CHUNK, index++) {
        check(current);
        var limit = Math.min(CHUNK, data.length - offset);
        var chunk = bridge('read', [session, offset, limit]), binary = host.atob(chunk.data);
        if (chunk.offset !== offset || binary.length !== limit) throw new Error('文件数据不完整，请重新选择');
        for (var i = 0; i < binary.length; i++) data[offset + i] = binary.charCodeAt(i);
        if ((index + 1) % 8 === 0 || offset + limit === data.length) {
          await new Promise(function (resolve) { host.setTimeout(resolve, 0); });
        }
      }
      check(current);
      return decode(data);
    }
    function cancel() {
      if (!session) return null;
      var id = session; session = null;
      try {
        var result = bridge('cancel', [id]);
        return result.session === id ? result : null;
      } catch (ignored) { return null; }
    }
    function hasExternalPlan() {
      var native = host.NativeTacticalBackup;
      return !!(native && typeof native.hasExternalPlan === 'function' && native.hasExternalPlan());
    }
    return { save:save, open:open, cancel:cancel, hasExternalPlan:hasExternalPlan };
  }
  function create(options) {
    var host = options.host || root, doc = host.document, backup = options.backup, files = createFileTransfer(host);
    var ids = ['backup-dialog','backup-close','backup-map-list','backup-save','backup-open-file','backup-preview','backup-mode','backup-apply','backup-status'];
    var nodes = {}, preview = null, busy = false, restoring = false, pendingSave = null, generation = 0;
    var HISTORY_KEY = 'r6calls.mobile.backupHistory.v1', lastBackup = null, historyError = '';
    ids.forEach(function (id) { nodes[id] = doc.getElementById(id); });
    nodes['backup-history'] = doc.getElementById('backup-history');
    var downloadButton = doc.getElementById('backup-download');
    if (downloadButton && host.NativeTacticalBackup && typeof host.NativeTacticalBackup.supportsDownloadSave === 'function' && host.NativeTacticalBackup.supportsDownloadSave()) {
      downloadButton.hidden = false;
      nodes['backup-save'].textContent = '另选保存位置';
      downloadButton.addEventListener('click', function () { saveFile(true); });
    }
    var previewRetry = doc.getElementById('backup-preview-retry');
    ['backup-current','backup-all','backup-none','backup-selection-count'].forEach(function (id) { nodes[id] = doc.getElementById(id); });
    function selectedMaps() { return Array.prototype.filter.call(nodes['backup-map-list'].querySelectorAll('input'), function (input) { return input.checked; }).map(function (input) { return input.value; }); }
    function currentMapId() { return options.getCurrentMapId ? options.getCurrentMapId() : options.engine.getState().mapId; }
    function readyPreview() { return !!preview && (typeof backup.planImport !== 'function' || !!preview.plan && preview.plan.mode === nodes['backup-mode'].value); }
    function renderSelection() {
      var count = selectedMaps().length;
      if (nodes['backup-selection-count']) nodes['backup-selection-count'].textContent = '已选 ' + count + ' 张地图';
      nodes['backup-save'].disabled = busy || !count;
      if (downloadButton) downloadButton.disabled = busy || !count;
    }
    function selectMaps(mode) {
      if (busy) return;
      var current = currentMapId();
      Array.prototype.forEach.call(nodes['backup-map-list'].querySelectorAll('input'), function (input) { input.checked = mode === 'all' || mode === 'current' && input.value === current; });
      renderSelection();
    }
    function validName(value) { return typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value); }
    function historyValue(value) {
      if (!value || value.version !== 1 || typeof value.savedAt !== 'string' || !Number.isFinite(Date.parse(value.savedAt)) || !Number.isInteger(value.maps) || value.maps < 1 || value.maps > 256 || !validName(value.suggestedFilename) || value.filename !== null && !validName(value.filename)) return null;
      return { version:1, savedAt:value.savedAt, maps:value.maps, suggestedFilename:value.suggestedFilename, filename:value.filename };
    }
    try {
      var rawHistory = host.localStorage && host.localStorage.getItem(HISTORY_KEY);
      if (rawHistory) { lastBackup = historyValue(JSON.parse(rawHistory)); if (!lastBackup) historyError = '上次备份记录无法读取，备份文件不受影响。'; }
    } catch (error) { historyError = '暂时无法读取上次备份记录，仍可正常备份。'; }
    function renderHistory() {
      if (!nodes['backup-history']) return;
      if (!lastBackup) { nodes['backup-history'].textContent = historyError || '尚无成功备份记录。备份时可选择保存位置。'; return; }
      var time = new Date(lastBackup.savedAt).toLocaleString('zh-CN', { hour12:false });
      nodes['backup-history'].textContent = '上次备份：' + time + ' · ' + lastBackup.maps + ' 张地图\n' + (lastBackup.filename ? '文件名：' + lastBackup.filename : '建议文件名：' + lastBackup.suggestedFilename) + '\n保存位置由你选择；改名后请以实际文件名为准。';
    }
    function rememberBackup(filename, maps, saved) {
      lastBackup = { version:1, savedAt:new Date().toISOString(), suggestedFilename:filename, filename:validName(saved && saved.filename) ? saved.filename : null, maps:maps };
      renderHistory();
      try { host.localStorage.setItem(HISTORY_KEY, JSON.stringify(lastBackup)); return true; }
      catch (error) { return false; }
    }
    function setBusy(value) {
      busy = value;
      renderSelection();
      nodes['backup-open-file'].disabled = value;
      var ready = readyPreview();
      nodes['backup-apply'].disabled = value || !ready;
      if (previewRetry) {
        var needsPreview = !!preview && !ready;
        nodes['backup-apply'].hidden = needsPreview;
        previewRetry.hidden = !needsPreview;
        previewRetry.disabled = value;
      }
      nodes['backup-mode'].disabled = value;
      nodes['backup-map-list'].disabled = value;
      nodes['backup-close'].textContent = value && !restoring ? '取消' : '×';
      nodes['backup-close'].disabled = restoring;
      ['backup-current','backup-all','backup-none'].forEach(function (id) { if (nodes[id]) nodes[id].disabled = value; });
    }
    function message(text) { nodes['backup-status'].textContent = text; }
    function closeFileSession() {
      var receipt = pendingSave; pendingSave = null;
      var result = files.cancel();
      if (receipt && result && result.state === 'saved') rememberBackup(receipt.filename, receipt.maps, result);
    }
    async function fileAction(action) {
      if (busy) return;
      var token = ++generation; setBusy(true);
      try { await action(token); }
      catch (error) { if (token === generation) message(error.message || '文件操作失败'); }
      finally {
        if (token === generation) {
          closeFileSession();
          setBusy(false);
        }
      }
    }
    function saveFile(downloads) {
      return fileAction(async function (token) {
        message('正在读取已保存标注与笔迹…');
        var mapIds = selectedMaps();
        var value = await backup.exportData(mapIds, function () { return token === generation; });
        if (token !== generation) return;
        var filename = 'R6-Tactics-' + new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14) + '.r6tactics.json';
        var mapCount = new Set(value.maps.map(function (row) { return row.id; })).size;
        pendingSave = { filename:filename, maps:mapCount };
        var saved = await files.save(value, filename, function () { return token === generation; }, function () {
          message(downloads ? '正在保存到下载…' : '请选择备份文件的保存位置…');
        }, false, downloads);
        if (token !== generation) return;
        pendingSave = null;
        var remembered = rememberBackup(filename, mapCount, saved);
        message('已保存 ' + mapCount + ' 张地图的备份。' + (validName(saved.filename) ? '文件名：' + saved.filename : '建议文件名：' + filename) + '。包含当前红点（含暂存内存的修改）、已提交的笔迹和图标。' + (remembered ? '' : '本机备份记录未能保存，文件本身已保存。'));
      });
    }
    function openFile() {
      if (busy) return;
      if (backup.discardPlan) backup.discardPlan();
      preview = null; renderPreview();
      return fileAction(async function (token) {
        var incoming = await files.open(function () { return token === generation; }, function () {
          message('请选择 .r6tactics.json 战术备份文件…');
        }, function () { message('正在读取备份内容…'); });
        if (token !== generation) return;
        var checked = backup.readImport ? await backup.readImport(incoming, function () {
          if (token !== generation) throw new Error('恢复预览已关闭，请重新选择文件');
        }) : backup.previewImport(incoming);
        if (token !== generation) return;
        preview = checked;
        await refreshPreview(token);
        if (token !== generation) return;
        message('文件已校验。选择合并或覆盖，再点“确认恢复”；确认前不修改资料。');
      });
    }
    function impactText(value, mode) { return mode === 'merge' ? '新增' + value.added + '，同编号' + value.conflicts + '个保留本机' : '替换本机' + value.replaced + '个，恢复' + value.incoming + '个'; }
    function renderPreview() {
      if (!preview) { nodes['backup-preview'].textContent = ''; return; }
      var summary = preview.summary, plan = preview.plan, lines = [summary.maps + ' 张地图 · ' + summary.floors + ' 个楼层 · ' + summary.markers + ' 个红点 · ' + summary.annotations + ' 个图标 · ' + summary.strokes + ' 笔'];
      if (summary.plans) lines[0] += ' · ' + summary.plans + ' 套命名方案';
      if (summary.callouts !== undefined) lines[0] += ' · ' + summary.callouts + ' 条本机译名';
      if (summary.iconLabels !== undefined) lines.push('图标中文名 ' + summary.iconLabels + ' 条 · ' +
        (plan && plan.mode === 'replace' ? '同编号采用备份译名，其他译名保留' : '同编号保留本机译名'));
      if (plan) plan.maps.forEach(function (map) {
        lines.push(map.name + '：' + (plan.mode === 'replace' ? '覆盖以下楼层' : '合并以下楼层'));
        map.floors.forEach(function (floor) { lines.push('  ' + floor.label + ' · 图标' + impactText(floor.annotations,plan.mode) + '；笔迹' + impactText(floor.drawings,plan.mode)); });
        lines.push((map.planId ? '  方案内共享红点：' : '  全地图共享红点：') + impactText(map.markers,plan.mode));
        lines.push('  全地图共享配色：' + (plan.mode === 'replace' ? '替换（本机' + map.palette.before + '项→文件' + map.palette.incoming + '项）' : '合并，同名' + map.palette.conflicts + '项保留本机'));
        if (map.callouts) lines.push('  本机译名：' + (plan.mode === 'replace'
          ? '覆盖，本机' + map.callouts.before + '条→文件' + map.callouts.incoming + '条'
          : '新增' + map.callouts.added + '条，同名' + map.callouts.conflicts + '条保留本机'));
      });
      lines = lines.concat(plan ? plan.warnings : preview.warnings);
      nodes['backup-preview'].textContent = lines.join('\n');
    }
    async function refreshPreview(token) {
      if (!preview) return;
      var current = preview;
      current.plan = null;
      renderPreview();
      if (typeof backup.planImport === 'function') {
        message('正在核对本机资料与恢复范围…');
        var plan = await backup.planImport(current.document,nodes['backup-mode'].value);
        if (token !== generation || current !== preview) return;
        current.plan = plan;
      }
      renderPreview();
    }
    function recheckPreview() {
      if (busy || !preview) return;
      return fileAction(async function (token) {
        await refreshPreview(token);
        if (token === generation) message('已更新恢复范围；确认前不修改资料。');
      });
    }
    async function applyFile() {
      if (busy || !readyPreview()) return;
      restoring = true; setBusy(true); message('正在恢复并保护原资料，请稍候…');
      try {
        var result = await backup.importData(preview.document, nodes['backup-mode'].value, preview.plan ? preview.plan.token : undefined);
        preview = null; nodes['backup-preview'].textContent = '';
        var mapReady = true;
        if (options.onRestored) {
          try { mapReady = await options.onRestored() !== false; }
          catch (reloadError) { mapReady = false; }
        }
        message('已恢复 ' + result.maps + ' 张地图' + (mapReady
          ? '，可继续编辑；撤销历史从本次恢复后重新开始。'
          : '，资料已保存。关闭面板后重新载入地图，再继续编辑。'));
      } catch (error) {
        if (error.code === 'BACKUP_PREVIEW_STALE') {
          try { await refreshPreview(generation); message('本机资料已变化，已更新恢复范围；请查看后再次点“确认恢复”。'); }
          catch (previewError) { message(previewError.message || '恢复范围核对失败，请重新选择文件'); }
        } else { message(error.message || '恢复未完成，原资料已保留'); if (options.onRestoreError) options.onRestoreError(error); }
      }
      finally { restoring = false; setBusy(false); }
    }
    async function open() {
      if (busy) return;
      var token = ++generation;
      if (options.beforeOpen) options.beforeOpen();
      nodes['backup-map-list'].textContent = '';
      setBusy(true);
      message('正在读取地图列表…');
      nodes['backup-dialog'].hidden = false;
      renderHistory();
      if (nodes['backup-close'].focus) nodes['backup-close'].focus();
      try {
        if (options.ensureMaps) await options.ensureMaps();
        if (token !== generation) return;
        var current = currentMapId();
        options.getMaps().forEach(function (map) {
          var label = doc.createElement('label'), input = doc.createElement('input'), text = doc.createElement('span');
          input.type = 'checkbox'; input.value = map.id; input.checked = map.id === current;
          text.textContent = map.nameZh || map.name || map.id; label.appendChild(input); label.appendChild(text); nodes['backup-map-list'].appendChild(label);
        });
        message('勾选地图后保存备份；或选择备份文件恢复。PNG导出仍在图层菜单。');
      } catch (error) {
        if (token === generation) {
          nodes['backup-map-list'].textContent = '';
          message(error.message || '地图目录暂未就绪');
        }
      } finally {
        if (token === generation) setBusy(false);
      }
    }
    function close() {
      if (restoring) return;
      generation++;
      if (backup.discardPlan) backup.discardPlan();
      preview = null; renderPreview();
      nodes['backup-mode'].value = 'merge';
      closeFileSession();
      setBusy(false); nodes['backup-dialog'].hidden = true;
      if (options.onClose) options.onClose();
      var entry = doc.getElementById('backup-entry'); if (entry && entry.focus) entry.focus();
    }
    nodes['backup-save'].addEventListener('click', function () { saveFile(false); });
    nodes['backup-open-file'].addEventListener('click', openFile);
    nodes['backup-apply'].addEventListener('click', applyFile);
    nodes['backup-close'].addEventListener('click', close);
    nodes['backup-map-list'].addEventListener('change',renderSelection);
    ['current','all','none'].forEach(function (mode) { var button = nodes['backup-' + mode]; if (button) button.addEventListener('click',function () { selectMaps(mode); }); });
    nodes['backup-mode'].addEventListener('change', recheckPreview);
    if (previewRetry) previewRetry.addEventListener('click', recheckPreview);
    nodes['backup-dialog'].addEventListener('click', function (event) { if (event.target === nodes['backup-dialog']) close(); });
    renderHistory();
    setBusy(false);
    return { open: open, close: close, handleBack: function () { if (nodes['backup-dialog'].hidden) return false; close(); return true; } };
  }
  root.MobileBackupUI = { create: create, createFileTransfer: createFileTransfer };
})(typeof window !== 'undefined' ? window : globalThis);
