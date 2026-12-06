/* Update presentation only. Resource adapters own transactions and versions. */
(function (root) {
  'use strict';
  var changeGroups = [
    ['operatorsAdded','新增干员'], ['skillsChanged','技能变更'], ['equipmentAdded','新增装备'],
    ['equipmentRetired','退役装备'], ['avatarsChanged','头像更新',false], ['avatarsChanged','头像来源变更',true],
    ['operatorsRetired','退役干员'], ['otherImagesChanged','其他图标换图',false], ['otherImagesChanged','图标来源变更',true],
    ['namesChanged','来源名称变更']
  ];
  function visibleGroups(changes) {
    if (!changes) return [];
    return changeGroups.map(function (spec) {
      var rows = changes[spec[0]] || [];
      if (spec.length === 3) rows = rows.filter(function (entry) { return (entry.sourceChanged === true) === spec[2]; });
      if (spec[0] === 'equipmentAdded' || spec[0] === 'equipmentRetired') {
        var isScene = function (entry) { return /^(environment-|structure-)/.test(entry.id); };
        return [{ key:spec[0], title:spec[1], rows:rows.filter(function (entry) { return !isScene(entry); }) },
          { key:spec[0], title:spec[0] === 'equipmentAdded' ? '新增场景物件' : '退役场景物件', rows:rows.filter(isScene) }];
      }
      return [{ key:spec[0], title:spec[1], rows:rows }];
    }).reduce(function (all, groups) { return all.concat(groups); }, []).filter(function (group) { return group.rows.length; });
  }
  function create(options) {
    var doc = options.document || root.document, updater = options.updater;
    var host = doc.defaultView || root;
    var elements = {}, selection = Object.create(null), inputs = [], lastState = {}, listKey = '';
    var selectNewItems = true;
    var preview = changePanel('update-icon-details', 'update-icon-changes');
    var history = changePanel('update-icon-history', 'update-icon-history-changes', 'update-icon-history-time');
    ['update-open','update-badge','updates-dialog','updates-close','update-auto','update-mode-description','update-status','update-last-checked','update-progress','update-list','update-check','update-install','update-deep','update-cancel','update-map-state','update-icon-state','update-callout-state'].forEach(function (id) { elements[id] = doc.getElementById(id); });
    function bind(id, type, fn) { if (elements[id]) elements[id].addEventListener(type, fn); }
    ['update-selection','update-select-all','update-only-map','update-only-callouts'].forEach(function (id) { elements[id] = doc.getElementById(id); });
    function selectedIds() { return (lastState.updates || []).filter(function (item) { return selection[item.id] !== false; }).map(function (item) { return item.id; }); }
    function selectUpdates(onlyId, all) {
      var updates = lastState.updates || [];
      if (lastState.busy || onlyId && !updates.some(function (item) { return item.id === onlyId; })) return;
      selectNewItems = all;
      updates.forEach(function (item, index) { inputs[index].checked = selection[item.id] = all || item.id === onlyId; });
      buttons();
    }
    function buttons() {
      var state = lastState, supported = !!state.supported, busy = !!state.busy;
      var count = selectedIds().length;
      elements['update-check'].disabled = !(supported || state.canRetry) || busy || !state.ready;
      elements['update-check'].textContent = state.phase === 'checking' ? '正在检查…' : '检查更新';
      elements['update-install'].disabled = !supported || busy || !count;
      elements['update-install'].textContent = state.phase === 'installing' ? '正在下载…' : count ? '下载更新（' + count + '）' : '下载更新';
      if (elements['update-deep']) elements['update-deep'].disabled = busy || !state.ready || !(state.catalog && state.catalog.deepCheckSupport);
      if (elements['update-cancel']) { elements['update-cancel'].hidden = !busy; elements['update-cancel'].disabled = !state.canCancel; }
      inputs.forEach(function (input) { input.disabled = busy; });
      if (elements['update-selection']) {
        var updates = state.updates || [], mapId = options.getMapId && options.getMapId();
        var current = updates.find(function (item) { return item.id === mapId && item.kind !== 'catalog' && item.kind !== 'callouts'; });
        var all = elements['update-select-all'], map = elements['update-only-map'], words = elements['update-only-callouts'];
        elements['update-selection'].hidden = updates.length < 2;
        all.checked = count > 0 && count === updates.length;
        all.indeterminate = count > 0 && count < updates.length;
        all.disabled = map.disabled = words.disabled = busy;
        map.hidden = !current;
        if (current) map.setAttribute('aria-label', '只选择' + (current.nameZh || current.name || current.id) + '的地图更新');
        words.hidden = !updates.some(function (item) { return item.kind === 'callouts'; });
      }
    }
    function checkedTime(value) { return value ? new Date(value).toLocaleString('zh-CN') : '尚未检查'; }
    function transferSize(bytes) {
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / 1048576).toFixed(1) + ' MB';
    }
    function transferText(value, displayName) {
      if (!value) return '';
      var phases = { checking: '检查', downloading: '下载', converting: '转换', validating: '校验', installing: '安装', completed: '完成', cancelled: '已取消' };
      var name = displayName || value.name;
      var text = (phases[value.phase] || '处理') + (name ? ' · ' + name : '');
      if (Number.isFinite(value.bytes) && value.bytes > 0) {
        text += ' · ' + transferSize(value.bytes);
        if (Number.isFinite(value.totalBytes) && value.totalBytes > 0) {
          text += ' / ' + transferSize(value.totalBytes) + '（' + Math.min(100, Math.floor(100 * value.bytes / value.totalBytes)) + '%）';
        }
      }
      if (value.phase === 'downloading' && value.resumeCount > 0 && Number.isFinite(value.resumeFromBytes) && value.resumeFromBytes > 0) {
        text += ' · 已从 ' + transferSize(value.resumeFromBytes) + ' 续传';
      }
      return text;
    }
    function childState(id, label, state) {
      if (!elements[id] || !state) return;
      var mapName = id === 'update-map-state' && state.progress && state.progress.name;
      elements[id].textContent = label + '：' + (state.message || '可离线使用') + '；上次检查：' + checkedTime(state.lastChecked) + (state.lastDeepChecked ? '；深度检查：' + checkedTime(state.lastDeepChecked) : '') + (state.busy && state.transfer ? '\n' + transferText(state.transfer, mapName) : '');
    }
    function cancelLabelEdit() {
      var form = doc.getElementById('update-history-label-form');
      if (!form) return false;
      var opener = form.previousElementSibling;
      form.remove();
      opener.focus();
      return true;
    }
    function editLabel(button, entry) {
      cancelLabelEdit();
      var form = doc.createElement('form'), input = doc.createElement('input');
      var confirm = doc.createElement('button'), cancel = doc.createElement('button'), status = doc.createElement('span');
      form.id = 'update-history-label-form';
      input.type = 'text'; input.maxLength = 80; input.autocomplete = 'off';
      input.placeholder = '输入本机中文名'; input.setAttribute('aria-label', entry.name + ' 的本机中文名');
      input.value = host.MobileIconLabels.localName(entry);
      confirm.type = 'submit'; confirm.textContent = '保存名称';
      cancel.type = 'button'; cancel.textContent = '取消'; cancel.addEventListener('click', cancelLabelEdit);
      status.setAttribute('role', 'status');
      form.append(input, confirm, cancel, status);
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        try { host.MobileIconLabels.save(entry, input.value.trim()); }
        catch (error) { status.textContent = error.message; return; }
        // Saving synchronously redraws the history, including its edit buttons.
        var updated = doc.querySelector('#update-icon-history [data-label-id="' + entry.id + '"]');
        if (updated) updated.focus();
      });
      button.after(form); input.focus();
    }
    function renderChanges(content, changes, installed) {
      function name(entry) {
        var local = host.MobileIconLabels && host.MobileIconLabels.localName(entry);
        var source = host.MobileAnnotationsUI && host.MobileAnnotationsUI.sourceName(entry);
        var label = local || source || entry.nameZh || entry.name;
        return entry.name && entry.name !== label ? label + '（' + entry.name + '）' : label;
      }
      function node(parent, tag, value) {
        var element = doc.createElement(tag);
        if (value) element.textContent = value;
        parent.appendChild(element);
        return element;
      }
      function labelAction(parent, entry) {
        if (!installed || !host.MobileIconLabels || !host.MobileIconLabels.save) return;
        var source = host.MobileAnnotationsUI && host.MobileAnnotationsUI.sourceName(entry) || entry.nameZh || entry.name;
        if (/[\u3400-\u9fff]/.test(source)) return;
        var button = node(parent, 'button', host.MobileIconLabels.localName(entry) ? '改中文名' : '补中文名');
        button.type = 'button'; button.dataset.labelId = entry.id;
        button.setAttribute('aria-label', button.textContent + ' · ' + entry.name);
        button.addEventListener('click', function () { editLabel(button, entry); });
      }
      function addSkillLines(line, added, removed) {
        [false,true].forEach(function (secondary) {
          function matching(list) { return list.filter(function (entry) { return entry.subAbility === secondary; }); }
          var before = matching(removed).map(name), after = matching(added), prefix = secondary ? '副技能' : '主技能';
          if (!secondary && before.length === 1 && after.length === 1) {
            labelAction(node(line, 'div', prefix + '：' + before[0] + ' → ' + name(after[0])), after[0]);
          } else {
            if (before.length) node(line, 'p', prefix + '移除：' + before.join('、'));
            after.forEach(function (skill) { labelAction(node(line, 'div', prefix + '新增：' + name(skill)), skill); });
          }
        });
      }
      var fragment = doc.createDocumentFragment();
      visibleGroups(changes).forEach(function (group) {
        var key = group.key, rows = group.rows;
        node(fragment, 'h2', group.title + '（' + rows.length + '）');
        var list = node(fragment, 'ul');
        rows.forEach(function (row) {
          var line = node(list, 'li'), entry = row.operator || row.after || row;
          var side = entry.side === 'attack' ? '进攻方' : '防守方';
          if (key === 'namesChanged') {
            var before = row.before.nameZh || row.before.name, after = row.after.nameZh || row.after.name;
            if (before === after) { before = row.before.name; after = row.after.name; }
            line.textContent = side + ' · ' + before + ' → ' + after;
          } else {
            line.textContent = side + ' · ' + name(entry);
            if (key === 'operatorsAdded' || key === 'equipmentAdded') labelAction(line, entry);
            if (key === 'operatorsAdded') addSkillLines(line, row.abilities, []);
            if (key === 'skillsChanged') addSkillLines(line, row.added, row.removed);
          }
        });
      });
      content.textContent = '';
      content.appendChild(fragment);
    }
    function changePanel(panelId, contentId, timeId) {
      var panel = doc.getElementById(panelId), content = doc.getElementById(contentId);
      var time = timeId && doc.getElementById(timeId), key = '', changes = null, rendered = false;
      function draw() {
        if (panel.open && changes && !rendered) { renderChanges(content, changes, !!timeId); rendered = true; }
      }
      if (panel && content) {
        panel.addEventListener('toggle', function () {
          if (!panel.open && timeId) { var form = doc.getElementById('update-history-label-form'); if (form) form.remove(); }
          draw();
        });
        if (host.addEventListener) host.addEventListener('r6-icon-label-change', function () { rendered = false; draw(); });
      }
      return function (nextKey, nextChanges, installedAt) {
        if (!panel || !content || key === nextKey) return;
        key = nextKey; changes = nextChanges; rendered = false;
        if (!key && panel.contains(doc.activeElement)) elements['updates-close'].focus();
        panel.hidden = !key;
        if (!key) panel.open = false;
        if (time) {
          time.textContent = installedAt ? '安装时间：' + checkedTime(installedAt) : '';
          if (installedAt) time.setAttribute('datetime', new Date(installedAt).toISOString());
          else time.removeAttribute('datetime');
        }
        if (panel.open) draw();
        else content.textContent = '';
      };
    }
    function render(state) {
      lastState = state || {};
      var supported = !!lastState.supported, updates = Array.isArray(lastState.updates) ? lastState.updates : [];
      lastState.updates = updates;
      elements['update-auto'].checked = !!lastState.autoCheck;
      elements['update-auto'].disabled = !(supported || lastState.canRetry);
      elements['update-mode-description'].textContent = lastState.autoCheck ? '每次打开程序检查版本，不会自动下载' : '仅手动检查，不会在启动时联网';
      elements['update-status'].textContent = lastState.message || (supported ? '检查地图、干员与道具图标是否更新。' : '当前环境暂不支持资料更新，已有地图与图标仍可使用。');
      elements['update-last-checked'].textContent = lastState.lastChecked ? '上次检查：' + checkedTime(lastState.lastChecked) : '尚未检查';
      elements['update-last-checked'].hidden = !!(lastState.maps && lastState.catalog);
      elements['update-badge'].textContent = updates.length ? updates.length + ' 项可更新' : '检查与设置';
      elements['update-open'].classList.toggle('has-updates', !!updates.length);
      childState('update-map-state', '地图', lastState.maps);
      childState('update-icon-state', '图标', lastState.catalog);
      childState('update-callout-state', '地图报点', lastState.callouts);
      var receipt = lastState.catalog && lastState.catalog.lastInstalledChange;
      history(receipt ? receipt.revision + '/' + receipt.installedAt : '', receipt && receipt.changes, receipt && receipt.installedAt);
      var nextKey = JSON.stringify(updates);
      if (nextKey !== listKey) {
        listKey = nextKey;
        var offer = updates.find(function (item) { return item.kind === 'catalog'; });
        var changes = offer && offer.summary && offer.summary.changes;
        preview(visibleGroups(changes).length ? JSON.stringify([offer.revision, changes]) : '', changes);
        var nextSelection = Object.create(null);
        updates.forEach(function (item) {
          nextSelection[item.id] = Object.prototype.hasOwnProperty.call(selection, item.id) ? selection[item.id] : selectNewItems;
        });
        selection = nextSelection;
        inputs = [];
        elements['update-list'].textContent = '';
        updates.forEach(function (item) {
          var row = doc.createElement('li'), label = doc.createElement('label'), input = doc.createElement('input');
          var copy = doc.createElement('span'), name = doc.createElement('strong'), revision = doc.createElement('span');
          input.type = 'checkbox'; input.checked = selection[item.id]; input.setAttribute('aria-label', '下载' + (item.nameZh || item.name || item.id));
          inputs.push(input);
          input.addEventListener('change', function () { selection[item.id] = !!input.checked; buttons(); });
          name.textContent = item.nameZh || item.name || item.id;
          if (item.kind === 'catalog') {
            var counts = item.summary || {};
            revision.textContent = '新增干员 ' + (counts.operatorsAdded || 0) + ' · 变更干员 ' + (counts.operatorsUpdated || 0) + ' · 新增图标 ' + (counts.itemsAdded || 0) + ' · 变更图标 ' + (counts.itemsUpdated || 0) + (counts.imagesUpdated ? ' · 图片 ' + counts.imagesUpdated : '');
            if (counts.operatorsRemoved) revision.textContent += ' · 下架干员 ' + counts.operatorsRemoved;
            if (counts.itemsRemoved) revision.textContent += ' · 下架图标 ' + counts.itemsRemoved;
            var groups = visibleGroups(counts.changes);
            if (groups.length) revision.textContent = groups.map(function (group) {
              return group.title + ' ' + group.rows.length + (group.key === 'skillsChanged' ? ' 人' : '');
            }).join(' · ');
          } else if (item.kind === 'callouts') revision.textContent = '房间、楼梯和位置名称';
          else revision.textContent = item.sceneStamp ? '同版底图文件有变动 · 下载核对' : item.isNew ? '新增地图 · 版本 ' + item.revision : '版本 ' + item.oldRevision + ' → ' + item.revision;
          copy.className = 'update-item-copy'; copy.appendChild(name); copy.appendChild(revision);
          label.appendChild(input); label.appendChild(copy); row.appendChild(label); elements['update-list'].appendChild(row);
        });
      }
      elements['update-list'].hidden = !updates.length;
      var progress = lastState.progress;
      elements['update-progress'].hidden = !progress;
      elements['update-progress'].textContent = progress ? '正在处理 ' + progress.current + ' / ' + progress.total + '：' + (progress.name || '') : '';
      buttons();
    }
    function action(name, argument) {
      if (!updater || typeof updater[name] !== 'function') return Promise.resolve();
      return Promise.resolve().then(function () { return updater[name](argument); }).catch(function (error) {
        elements['update-status'].textContent = (error && error.message || '更新暂时失败，请稍后重试。') + ' 已有地图与图标仍可使用。';
      });
    }
    function open() {
      if (options.onOpen) options.onOpen();
      elements['updates-dialog'].hidden = false;
      if (updater && updater.getState) render(updater.getState());
      if (elements['updates-close'].focus) elements['updates-close'].focus();
    }
    function close() {
      cancelLabelEdit();
      elements['updates-dialog'].hidden = true;
      if (options.onClose) options.onClose();
      if (elements['update-open'].focus) elements['update-open'].focus();
    }
    bind('update-open', 'click', open); bind('updates-close', 'click', close);
    bind('updates-dialog', 'click', function (event) { if (event.target === elements['updates-dialog']) close(); });
    bind('update-auto', 'change', function () { if (updater && updater.setAutoCheck) updater.setAutoCheck(elements['update-auto'].checked); });
    bind('update-check', 'click', function () { action('check'); });
    bind('update-deep', 'click', function () { action('check', { deep: true, catalogOnly: true }); });
    bind('update-install', 'click', function () { action('installPending', selectedIds()); });
    bind('update-select-all', 'change', function () { selectUpdates(null, elements['update-select-all'].checked); });
    bind('update-only-map', 'click', function () {
      var mapId = options.getMapId && options.getMapId();
      if (mapId) selectUpdates(mapId, false);
    });
    bind('update-only-callouts', 'click', function () { selectUpdates('map-callouts', false); });
    bind('update-cancel', 'click', function () { action('cancel'); });
    return { render: render, open: open, close: close, cancelLabelEdit: cancelLabelEdit, action: action, selectedIds: selectedIds };
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create: create };
  else root.MobileUpdatesUI = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
