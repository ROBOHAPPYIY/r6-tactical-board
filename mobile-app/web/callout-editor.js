(function (root) {
  'use strict';
  function create(doc, engine, callouts, backupLocked) {
    function byId(id) { return doc.getElementById('callout-' + id); }
    var panel = byId('editor'), select = byId('select'), input = byId('name'), save = byId('save'), reset = byId('reset'), status = byId('status');
    var filter = byId('filter'), mapId = null, allRows = [], rows = [], ready = false, shownValue = '', composing = false;
    function selected() { return rows[select.selectedIndex]; }
    function showName(keepInput) {
      var row = selected();
      var name = row && /[\u3400-\u9fff]/.test(row.translation) ? row.translation : '';
      if (keepInput !== true) {
        shownValue = name;
        input.value = name;
        composing = false;
      }
      input.disabled = !row; save.disabled = !row || !input.value.trim();
      reset.disabled = !row || !callouts.hasCustom(mapId, row.group, row.name);
      status.textContent = !ready ? '等待读取地图' : !row ? (allRows.length ? '没有匹配的报点' : '当前地图没有文字报点') : !name ? '这个报点还没有中文名，可以在此补上。'
        : row.partial ? '部分文字仍为原文，可以在此补全。' : '';
    }
    function populate(keepDraft, filterOnly) {
      if (!panel.open) return;
      var previous = selected(), previousId = mapId;
      var editing = keepDraft === true && (composing || input.value !== shownValue), foundPrevious = false;
      if (!filterOnly) {
        var result = ready ? engine.getMapCallouts() : { mapId: null, labels: [] };
        mapId = result.mapId;
        if (mapId !== previousId) filter.value = '';
        allRows = result.labels.sort(function (a, b) {
          var completeA = !a.partial && /[\u3400-\u9fff]/.test(a.translation);
          var completeB = !b.partial && /[\u3400-\u9fff]/.test(b.translation);
          return Number(completeA) - Number(completeB) || a.name.localeCompare(b.name);
        });
      }
      var normalize = callouts.normalizedName, query = normalize(filter.value || '');
      function same(row) {
        return !!previous && previousId === mapId && previous.group === row.group && normalize(previous.name) === normalize(row.name);
      }
      rows = !query ? allRows : allRows.filter(function (row) {
        return normalize(row.name).includes(query) || normalize(row.translation).includes(query);
      });
      var pinned = editing && query && !rows.some(same) && allRows.find(same);
      if (pinned) rows = [pinned].concat(rows);
      filter.disabled = !allRows.length;
      var options = doc.createDocumentFragment();
      rows.forEach(function (row) {
        var option = doc.createElement('option');
        option.textContent = (row === pinned ? '正在编辑 · ' : '') + row.name + (row.name !== row.translation ? ' · ' + row.translation : '') + (row.group === 'spawns' ? '（出生点）' : '');
        option.selected = same(row);
        if (option.selected) foundPrevious = true;
        options.appendChild(option);
      });
      select.textContent = ''; select.appendChild(options); select.disabled = !rows.length;
      showName(editing && foundPrevious);
    }
    function write(value) {
      var row = selected();
      if (!row || !ready) return;
      if (backupLocked && backupLocked()) { status.textContent = '请在战术备份处理完成后修改译名'; return; }
      try {
        var recovered = callouts.setCustom(mapId, row.group, row.name, value);
        populate(false, true);
        status.textContent = value ? '译名已保存到本机' : '已恢复自动译名';
        if (recovered) status.textContent += '，已保留原损坏记录';
      }
      catch (error) { status.textContent = error.message; }
    }
    panel.addEventListener('toggle', populate);
    filter.addEventListener('input', function (event) { if (!event.isComposing) populate(true, true); });
    filter.addEventListener('compositionend', function () { populate(true, true); });
    select.addEventListener('change', showName);
    input.addEventListener('compositionstart', function () { composing = true; });
    input.addEventListener('compositionend', function () { composing = false; });
    input.addEventListener('input', function () { save.disabled = !input.value.trim(); });
    save.addEventListener('click', function () { if (input.value.trim()) write(input.value.trim()); });
    reset.addEventListener('click', function () { write(''); });
    root.addEventListener('r6-map-callouts-change', function (event) {
      var id = event.detail && event.detail.mapId;
      engine.refreshCallouts(id);
      if (!id || id === mapId) populate(true);
    });
    return { hasDraft: function () { return !!selected() && (composing || input.value !== shownValue); }, setReady: function (value) { ready = value; populate(); } };
  }
  root.MobileCalloutEditor = { create: create };
})(window);
