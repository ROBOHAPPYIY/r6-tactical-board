(function (global) {
  'use strict';
  // Stable catalog IDs also let old English-only downloads use the first Chinese name.
  var searchAliases = new Map([
    ['ability-jager-active-defense', ['主动防御系统', 'ads', '主动防御装置']],
    ['equipment-defense-camera', ['监控摄像头', '固定摄像头', 'watch camera', 'default camera']],
    ['structure-reinforce', ['加固铁墙', '铁墙', '加固墙', 'reinforcement']],
    ['structure-barricade', ['门窗木板', '木板', '封门板', '封窗板']]
  ]);
  function sourceName(value) {
    if (!value) return '';
    var label = value.nameZh || value.name || value.id, aliases = searchAliases.get(value.id);
    return aliases && !/[\u3400-\u9fff]/.test(label) ? aliases[0] : label;
  }
  // Catalog browsing is independent of map input; all changes go through the engine.
  function create(options) {
    var engine = options.engine, root = options.root, operators, items, operatorsById, itemsById;
    function indexCatalog() {
      var catalog = global.MobileAnnotationCatalog || {};
      operatorsById = Object.create(null); itemsById = Object.create(null);
      (catalog.operators || []).forEach(function (op) { operatorsById[op.id] = op; });
      (catalog.items || []).forEach(function (item) { itemsById[item.id] = item; });
      operators = (catalog.operators || []).filter(function (op) { return !op.retired; });
      items = (catalog.items || []).filter(function (item) { return !item.retired; });
    }
    indexCatalog();
    var ids = ['marker-button','marker-count','annotations-panel','annotations-title','annotations-close','annotation-back','annotation-library','annotation-tabs','annotation-sides','annotation-search','annotation-owner','annotation-size','annotation-continuous','annotation-items','annotation-empty','annotation-red-point','annotation-export','annotation-library-note','annotation-toolbar','annotation-tools-scroll','annotation-pane','annotation-status','annotation-choose','annotation-properties','annotation-delete','annotation-undo','annotation-redo','annotation-clear','annotation-done','annotation-property-form','annotation-property-name','annotation-property-owner','annotation-owner-color','annotation-controller','annotation-condition','annotation-source','annotation-access','annotation-property-size','annotation-note','annotation-properties-error','annotation-properties-save','annotation-restore-owner','floor-chips','compare-floors','view-actions','drawing-toolbar','drawing-priority-badge'];
    ids.push('annotation-replace','annotation-size-value','annotation-property-size-value','annotation-settings-toggle','annotation-settings','annotation-properties-cancel','annotation-properties-preview-note');
    ['annotation-size','annotation-property-size'].forEach(function (id) { ['-number','-decrease','-increase'].forEach(function (suffix) { ids.push(id + suffix); }); });
    var el = {}, category = 'operator', side = 'attack', operatorId = '', panelMode = 'library', latest = {}, paneKey = '', propertyId = '', propertyMapId = '', propertyItemId = '', propertyColorTouched = false, propertyPreviewActive = false, propertyDrafts = {}, draftMapId = '', recent = [], preset = null, preferredContinuous = false, ownerChoices = {}, replacing = null, sizeControls = {}, searchAll = false;
    ids.forEach(function (id) { el[id] = document.getElementById(id); });
    var noteCard = document.getElementById('selected-annotation-note'), noteText = document.getElementById('selected-annotation-note-text');
    // Search scope is a session-only view of the catalog, never a placement rule.
    var searchScope = document.createElement('button');
    searchScope.id = 'annotation-search-scope'; searchScope.type = 'button'; searchScope.className = 'annotation-search-scope';
    searchScope.setAttribute('aria-controls', 'annotation-items'); searchScope.hidden = true;
    el['annotation-sides'].parentElement.appendChild(searchScope);
    var emptyMessage = document.createElement('span');
    el['annotation-empty'].textContent = ''; el['annotation-empty'].appendChild(emptyMessage);
    try {
      var saved = JSON.parse(localStorage.getItem('r6calls.mobile.annotationLibrary.v1') || '{}');
      if (['recent','operator','ability','equipment'].indexOf(saved.category) >= 0) category = saved.category;
      if (saved.side === 'attack' || saved.side === 'defense') side = saved.side;
      if (Array.isArray(saved.recent)) recent = saved.recent.filter(function (id) { return itemsById[id] && !itemsById[id].retired; }).slice(0,12);
      preferredContinuous = !!saved.continuous;
    } catch (error) {}
    function remember() { try { localStorage.setItem('r6calls.mobile.annotationLibrary.v1', JSON.stringify({ category: category, side: side, recent: recent, continuous: preferredContinuous })); } catch (error) {} }
    function name(value) {
      return global.MobileIconLabels && global.MobileIconLabels.localName(value) || sourceName(value);
    }
    function text(value) { return value == null ? '' : String(value); }
    function call(method) {
      if (engine && typeof engine[method] === 'function') return engine[method].apply(engine, Array.prototype.slice.call(arguments, 1));
    }
    function startPanelLayout() { return call('beginLayoutChange'); }
    function finishPanelLayout(token) {
      if (token != null && typeof engine.endLayoutChange === 'function') engine.endLayoutChange(token);
      else if (engine && typeof engine.resize === 'function') engine.resize();
    }
    // The landscape library is a dock, not another map overlay. Folding changes
    // only its reserved space; coordinate/zoom ownership stays in the engine.
    var libraryStartedInBrowse = false;
    var libraryCollapsed = false, libraryFiltersOpen = false, collapseButton = null, filterButton = null;
    var panelHeading = el['annotations-panel'].querySelector('.annotation-heading');
    if (panelHeading) {
      filterButton = document.createElement('button');
      filterButton.id = 'annotation-library-filters';
      filterButton.type = 'button'; filterButton.className = 'drawing-text-button';
      filterButton.textContent = '筛选';
      filterButton.setAttribute('aria-controls', 'annotation-tabs annotation-search');
      filterButton.setAttribute('aria-label', '展开或收起分类与搜索');
      panelHeading.insertBefore(filterButton, el['annotation-settings-toggle']);
      collapseButton = document.createElement('button');
      collapseButton.id = 'annotation-library-collapse';
      collapseButton.type = 'button'; collapseButton.className = 'drawing-text-button';
      collapseButton.setAttribute('aria-controls', 'annotation-library');
      panelHeading.insertBefore(collapseButton, el['annotations-close']);
    }
    function syncLibraryDock() {
      root.setAttribute('data-annotation-panel-mode', panelMode);
      root.setAttribute('data-annotation-library-collapsed', String(libraryCollapsed));
      root.setAttribute('data-annotation-filters-open', String(libraryFiltersOpen));
      root.setAttribute('data-annotation-options-open', String(!!el['annotation-settings'] && !el['annotation-settings'].hidden));
      root.setAttribute('data-annotation-library-expanded', String(libraryFiltersOpen || !!el['annotation-settings'] && !el['annotation-settings'].hidden));
      if (filterButton) {
        filterButton.hidden = panelMode !== 'library';
        filterButton.setAttribute('aria-expanded', String(libraryFiltersOpen && !libraryCollapsed));
      }
      if (collapseButton) {
        collapseButton.hidden = panelMode !== 'library';
        collapseButton.textContent = libraryCollapsed ? '展开' : '折叠';
        collapseButton.setAttribute('aria-expanded', String(!libraryCollapsed));
        collapseButton.setAttribute('aria-label', libraryCollapsed ? '展开图标库，切换图标' : '折叠图标库，保留地图和标注模式');
      }
    }
    if (collapseButton) collapseButton.addEventListener('click', function () {
      var token = startPanelLayout();
      libraryCollapsed = !libraryCollapsed;
      if (libraryCollapsed && document.activeElement && el['annotation-library'].contains(document.activeElement) && document.activeElement.blur) document.activeElement.blur();
      syncLibraryDock(); finishPanelLayout(token);
    });
    if (filterButton) filterButton.addEventListener('click', function () {
      var token = startPanelLayout();
      libraryFiltersOpen = !libraryFiltersOpen || libraryCollapsed;
      libraryCollapsed = false;
      el['annotation-settings'].hidden = true;
      el['annotation-settings-toggle'].setAttribute('aria-expanded', 'false');
      if (!libraryFiltersOpen && document.activeElement === el['annotation-search']) el['annotation-search'].blur();
      syncLibraryDock(); finishPanelLayout(token);
    });
    function state() { return engine && engine.getState ? engine.getState() : {}; }
    function summary() { return state().annotations || {}; }
    function active(value) { return value && value.mode && value.mode !== 'off'; }
    function on(id, event, handler) { if (el[id]) el[id].addEventListener(event, handler); }
    // Pan and pinch notify the tools every frame. Compare the live DOM rather
    // than caching desired values because the app also controls shared rows.
    function setProp(node, key, value) { if (node && node[key] !== value) node[key] = value; }
    function setText(node, value) { if (node && node.textContent !== value) node.textContent = value; }
    function setAttribute(node, key, value) { if (node && node.getAttribute(key) !== value) node.setAttribute(key, value); }
    function setClass(node, key, value) { if (node.classList.contains(key) !== !!value) node.classList.toggle(key, !!value); }
    function pixelLabel(value) { return (value >= 1 ? value.toFixed(1) : String(Number(value.toPrecision(3)))) + ' px'; }
    function sizeContext(id, tool, mapId) {
      var placement = id === 'annotation-size', record = tool.selectedRecord;
      return {
        pixels: placement ? tool.placementSizePixels : record && record.sizePixels,
        ratio: placement ? tool.placementSizeRatio : record && record.sizeRatio,
        key: (mapId == null ? state().mapId || '' : mapId) + (placement ? '|placement' : '|' + (record && record.id || '')),
        setter: placement ? 'setAnnotationPlacementSizePixels' : 'setAnnotationSizePixels',
        enabled: tool.ready !== false && (placement || !!record && !(itemsById[record.itemId] || {}).structure),
        scope: placement ? '本次放置大小，仅影响接下来放置的图标' : '所选图标大小，仅影响当前图标'
      };
    }
    function syncSizeControls(tool, view) {
      var mapId = (view || state()).mapId || '';
      ['annotation-size','annotation-property-size'].forEach(function (id) {
        var control = el[id], output = el[id + '-value'], number = el[id + '-number'];
        if (!control) return;
        var context = sizeContext(id, tool, mapId), pixels = Number(context.pixels);
        if (!(pixels > 0) || !isFinite(pixels)) pixels = Number(tool.sizePixels) || 25;
        var previous = sizeControls[id] || {}, sameTarget = previous.key === context.key;
        var zoomChanged = sameTarget && previous.ratio === context.ratio && previous.pixels !== pixels;
        if (!sameTarget || zoomChanged && !previous.dragging) {
          previous.minimum = 1; previous.maximum = 96;
        }
        // Each track belongs to its own target: changing a placement default must
        // not resize the selected instance or inherit the other track's bounds.
        previous.minimum = Math.min(previous.minimum, pixels);
        // Round the track ceiling outwards: camera projection may represent a
        // requested 320px as 319.99999999999994px. Keep that input reachable.
        previous.maximum = Math.max(previous.maximum, Math.ceil(pixels));
        previous.key = context.key; previous.ratio = context.ratio; previous.pixels = pixels;
        sizeControls[id] = previous;
        setProp(control, 'min', String(previous.minimum)); setProp(control, 'max', String(previous.maximum));
        setProp(control, 'value', String(pixels));
        setProp(control, 'disabled', !context.enabled || typeof engine[context.setter] !== 'function');
        var label = pixelLabel(pixels);
        setAttribute(control, 'aria-valuetext', label + '，当前屏幕大小，' + context.scope);
        if (output) { setProp(output, 'value', label); setText(output, label); }
        if (number) {
          // Keep incomplete number entries while typing; selection and map zoom
          // still show the current target's actual screen size.
          if (document.activeElement !== number || zoomChanged || !sameTarget) setProp(number, 'value', String(Number(pixels.toPrecision(8))));
          setProp(number, 'disabled', control.disabled);
        }
        setProp(el[id + '-decrease'], 'disabled', control.disabled || pixels <= .01);
        setProp(el[id + '-increase'], 'disabled', control.disabled);
      });
    }
    function changeSize(id, event) {
      var pixels = Number(event.target.value), context = sizeContext(id, summary());
      if (!(pixels > 0) || !isFinite(pixels) || !context.enabled || typeof engine[context.setter] !== 'function') return;
      call(context.setter, pixels);
      syncSizeControls(summary());
    }
    function nudgeSize(id, delta) {
      var context = sizeContext(id, summary()), pixels = Number(context.pixels);
      if (!(pixels > 0) || !isFinite(pixels) || !context.enabled || typeof engine[context.setter] !== 'function') return;
      if (delta < 0 && pixels <= .01) return;
      // Only explicit user edits apply a lower bound, never map zoom/rendering.
      call(context.setter, Math.max(.01, Number((pixels + delta).toPrecision(10))));
      syncSizeControls(summary());
    }
    var draftFields = ['annotation-property-owner','annotation-owner-color','annotation-controller','annotation-condition','annotation-source','annotation-access','annotation-note'];
    function draftKey(mapId, recordId) { return mapId + '|' + recordId; }
    function rememberPropertyDraft() {
      if (panelMode !== 'properties' || el['annotations-panel'].hidden || !propertyId || propertyMapId !== (state().mapId || '')) return;
      var values = {};
      draftFields.forEach(function (id) { values[id] = el[id].value; });
      propertyDrafts[draftKey(propertyMapId, propertyId)] = { itemId: propertyItemId, values: values, colorTouched: propertyColorTouched, scrollTop: el['annotation-property-form'].scrollTop };
    }
    function forgetSelectedDraft() {
      var record = summary().selectedRecord;
      if (record) {
        delete propertyDrafts[draftKey(state().mapId || '', record.id)];
        if (propertyId === record.id) propertyId = '';
      }
    }
    function floorName(id) {
      var map = options.getMap() || {}, floors = map.floors || [], floor = floors.find(function (entry) { return String(entry.id) === String(id); });
      return floor ? text(floor.label || floor.name || floor.id) : text(id);
    }
    function propertyPatch() { return { owner: el['annotation-property-owner'].value || null, controllerSide: el['annotation-controller'].value, condition: el['annotation-condition'].value, source: el['annotation-source'].value.trim(), access: el['annotation-access'].value, note: el['annotation-note'].value.trim() }; }
    function previewProperties() {
      if (panelMode !== 'properties' || el['annotations-panel'].hidden || propertyMapId !== (state().mapId || '')) return false;
      var record = summary().selectedRecord; if (!record || record.id !== propertyId) return false;
      rememberPropertyDraft();
      if (typeof engine.previewAnnotation !== 'function') return true;
      propertyPreviewActive = true;
      var result = call('previewAnnotation', propertyPatch(), propertyColorTouched ? el['annotation-owner-color'].value : null);
      if (result === false) { propertyPreviewActive = false; el['annotation-properties-error'].textContent = summary().error || '属性预览失败，请重新选择。'; }
      return result !== false;
    }
    function closePanel(discard) {
      var wasOpen = !el['annotations-panel'].hidden;
      var browsingLibrary = wasOpen && panelMode === 'library' && libraryStartedInBrowse;
      var tool = browsingLibrary ? summary() : null;
      var leaveEditing = tool && tool.mode === 'edit' && !tool.selectedRecord;
      libraryStartedInBrowse = false;
      if (discard !== true) rememberPropertyDraft();
      else delete propertyDrafts[draftKey(propertyMapId, propertyId)];
      var token = wasOpen ? startPanelLayout() : null;
      el['annotations-panel'].hidden = true;
      propertyPreviewActive = false;
      call('cancelAnnotationPreview');
      root.classList.remove('annotations-panel-open');
      el['marker-button'].setAttribute('aria-expanded', 'false');
      el['annotation-search'].blur();
      if (document.activeElement && el['annotations-panel'].contains(document.activeElement) && document.activeElement.blur) document.activeElement.blur();
      replacing = null;
      if (preset) searchAll = false;
      preset = null;
      if (leaveEditing) call('setAnnotationMode', false);
      if (wasOpen) finishPanelLayout(token);
      if (wasOpen) global.dispatchEvent(new global.CustomEvent('r6-annotation-panel-idle'));
    }
    function preparePanel(mode) {
      rememberPropertyDraft();
      if (mode !== 'properties') { propertyPreviewActive = false; call('cancelAnnotationPreview'); }
      if (options.closePanels) options.closePanels();
      if (options.stopDrawing) options.stopDrawing();
      call('setMarkerMode', false);
      var token = startPanelLayout();
      panelMode = mode;
      syncLibraryDock();
      el['annotations-panel'].hidden = false;
      root.classList.add('annotations-panel-open');
      el['marker-button'].setAttribute('aria-expanded', 'true');
      el['annotation-library'].hidden = mode !== 'library';
      var quickRow = global.document.getElementById('annotation-quick-row');
      if (quickRow) quickRow.hidden = mode !== 'library';
      el['annotation-property-form'].hidden = mode !== 'properties';
      if (el['annotation-settings-toggle']) el['annotation-settings-toggle'].hidden = mode !== 'library';
      finishPanelLayout(token);
    }
    function openLibrary() {
      if (typeof engine.setAnnotationMode !== 'function') return false;
      var enteringFromBrowse = !active(summary());
      if (enteringFromBrowse) call('setAnnotationMode', true);
      libraryCollapsed = false;
      libraryFiltersOpen = false;
      preparePanel('library');
      libraryStartedInBrowse = enteringFromBrowse;
      renderLibrary();
      return true;
    }
    function fillOwners(select, selected, all) {
      var key = (all ? 'all' : side) + '|' + selected;
      if (select.dataset.ownerKey === key) { setProp(select, 'value', selected || ''); return; }
      select.dataset.ownerKey = key; select.textContent = '';
      var blank = document.createElement('option'); blank.value = ''; blank.textContent = '未指定'; select.appendChild(blank);
      var choices = all && operatorsById[selected] && operatorsById[selected].retired ? operators.concat(operatorsById[selected]) : operators;
      choices.filter(function (op) { return all || op.side === side || op.id === selected; }).forEach(function (op) {
        var option = document.createElement('option'); option.value = op.id; option.textContent = name(op); select.appendChild(option);
      });
      select.value = selected || '';
    }
    function card(value, handler, suffix) {
      var button = document.createElement('button'); button.type = 'button'; button.className = 'annotation-card';
      button.dataset.itemId = value.id; button.setAttribute('aria-label', name(value) + (suffix || ''));
      if (value.icon) { var image = document.createElement('img'); image.src = value.icon; image.alt = ''; image.loading = 'lazy'; button.appendChild(image); }
      var title = document.createElement('span'); title.textContent = name(value); button.appendChild(title);
      if (value.name && name(value) !== value.name) { var subtitle = document.createElement('small'); subtitle.textContent = value.name; button.appendChild(subtitle); }
      button.addEventListener('click', handler); return button;
    }
    function matches(value, query) {
      return !query || [value.id,value.name,value.nameZh,name(value)].join(' ').toLowerCase().includes(query)
        || (searchAliases.get(value.id) || []).some(function (alias) { return alias.includes(query); });
    }
    function choose(item, attributes) {
      if (!item || summary().ready === false) return;
      var choice = Object.assign({}, preset || {}, attributes || {});
      // Explicit owner choices apply to common gear. Dedicated abilities keep their operator by default.
      if ((item.kind === 'equipment' || item.kind === 'structure') && !(attributes && Object.prototype.hasOwnProperty.call(attributes,'owner'))) {
        choice.owner = item.side !== side ? ownerChoices[(state().mapId || '') + '|' + item.side] || null : el['annotation-owner'].value || null;
        ownerChoices[(state().mapId || '') + '|' + item.side] = choice.owner;
      }
      var success;
      if (replacing) {
        var record = summary().selectedRecord, previous = record && itemsById[record.itemId];
        if (!record || record.id !== replacing.id || !!item.structure !== replacing.structure) { el['annotation-library-note'].textContent = '所选标注已变化，请重新选择。'; return; }
        var patch = { itemId: item.id, owner: item.operatorId || record.owner || null };
        if (previous && record.controllerSide === previous.side) patch.controllerSide = item.side;
        success = call('updateAnnotation', patch);
        if (success !== false) forgetSelectedDraft();
      } else {
        success = call('chooseAnnotation', item.id, choice);
        call('setAnnotationContinuous', el['annotation-continuous'].checked);
      }
      if (success === false) { el['annotation-library-note'].textContent = summary().error || '暂时无法选择此图标，请重试。'; return; }
      libraryStartedInBrowse = false;
      recent = [item.id].concat(recent.filter(function (id) { return id !== item.id; })).slice(0,12); remember();
      var keepLibrary = !replacing && !!el['annotation-continuous'].checked;
      if (preset) searchAll = false;
      preset = null;
      if (keepLibrary) {
        // Keep the picker available for changing tools between map taps. Rebuild
        // its selection state without jumping back to the top of the library.
        var scroll = el['annotation-library'].scrollTop, itemScroll = el['annotation-items'].scrollLeft;
        renderLibrary();
        var selectedCard = Array.prototype.find.call(el['annotation-items'].querySelectorAll('[data-item-id]'), function (button) { return button.dataset.itemId === item.id; });
        if (selectedCard && selectedCard.focus) selectedCard.focus({ preventScroll: true });
        el['annotation-library'].scrollTop = scroll;
        el['annotation-items'].scrollLeft = itemScroll;
      } else closePanel();
      render(state());
    }
    function addSpecialPresets(op) {
      var id = [op.id,op.name].join(' ').toLowerCase();
      if (/mozzie/.test(id)) {
        var drone = items.find(function (item) { return item.side === 'attack' && item.kind === 'equipment' && /drone|无人机|小车/i.test([item.id,item.name,item.nameZh].join(' ')); });
        if (drone) {
          var capture = card({ id: 'capture-drone', nameZh: '已捕获小车', icon: drone.icon }, function () { choose(drone, { owner: null, controllerSide: 'defense', source: 'Mozzie' }); });
          capture.classList.add('annotation-preset'); el['annotation-items'].appendChild(capture);
        }
      }
      if (/brava/.test(id)) {
        var hack = card({ id: 'capture-device', nameZh: '接管设备（手动）', icon: op.icon }, function () {
          preset = { controllerSide: 'attack', source: 'Brava' }; category = 'equipment'; side = 'defense'; operatorId = ''; searchAll = false; el['annotation-search'].value = ''; renderLibrary();
        });
        hack.classList.add('annotation-preset'); el['annotation-items'].appendChild(hack);
      }
    }
    function renderLibrary() {
      var tool = summary(), query = el['annotation-search'].value.trim().toLowerCase();
      if (/^a[.\s]*d[.\s]*s\.?$/.test(query)) query = 'ads';
      if (!query) searchAll = false;
      var op = operatorsById[operatorId];
      var localScope = category === 'recent' ? '最近图标' : (side === 'attack' ? '进攻方' : '防守方') + ' · ' + (category === 'ability' ? op ? name(op) + '的技能' : '专属技能' : category === 'equipment' ? '通用装备' : '干员');
      var allScope = preset ? '全部防守设备' : replacing ? replacing.structure ? '全部工事' : '全部点位图标' : '全部图标';
      function eligible(item) {
        return item && (!replacing || !!item.structure === replacing.structure)
          && (!preset || item.side === 'defense' && (item.kind === 'ability' || item.kind === 'equipment') && !item.structure);
      }
      function inCategory(item) {
        if (item.side !== side) return false;
        if (category === 'equipment') return item.kind === 'equipment' || item.kind === 'structure';
        if (category === 'ability') return item.kind === 'ability' && (operatorId ? item.operatorId === operatorId : !!query);
        return item.kind === 'operator';
      }
      var groups = [], results = [];
      if (!searchAll) {
        if (category === 'ability' && !operatorId) {
          groups = operators.filter(function (entry) { return entry.side === side && matches(entry, query); });
        }
        var local = category === 'recent' ? recent.map(function (id) { return itemsById[id]; }) : items.filter(inCategory);
        results = local.filter(function (item) { return eligible(item) && matches(item, query); });
      }
      var expand = searchAll || !!query && !groups.length && !results.length;
      if (expand) results = items.filter(function (item) {
        return eligible(item) && (matches(item, query) || item.operatorId && matches(operatorsById[item.operatorId] || {}, query));
      });
      var fallback = expand && !searchAll && results.length > 0;
      var scopeName = expand ? allScope : localScope;
      el['annotations-title'].textContent = replacing ? '更换所选标注' : preset ? '手动接管标注' + (op ? ' · ' + name(op) : '') : searchAll ? '搜索全部图标' : category === 'ability' && op ? name(op) + ' · 技能' : '标注图标库';
      if (fallback) el['annotations-title'].textContent = preset || replacing ? el['annotations-title'].textContent + ' · 跨分类' : '其他分类或阵营的图标';
      searchScope.hidden = !query;
      searchScope.textContent = searchAll ? '分类' : '全部';
      searchScope.title = searchAll ? '返回当前分类搜索' : preset ? '搜索全部防守设备（手动接管）' : replacing ? '搜索全部可更换图标' : '搜索全部图标';
      searchScope.setAttribute('aria-label', searchScope.title);
      searchScope.setAttribute('aria-pressed', String(searchAll));
      el['annotation-search'].setAttribute('aria-label', fallback ? localScope + '无匹配，显示' + allScope + '的结果' : '搜索图标，范围：' + scopeName);
      el['annotation-back'].hidden = !operatorId && !preset;
      el['annotation-tabs'].querySelectorAll('button').forEach(function (button) {
        var tabCategory = button.dataset.category;
        button.setAttribute('aria-pressed', String(!searchAll && tabCategory === category));
        button.disabled = !!(replacing && replacing.structure && ['operator','ability'].indexOf(tabCategory) >= 0);
        button.hidden = !!preset && ['ability','equipment'].indexOf(tabCategory) < 0;
        button.textContent = preset ? (tabCategory === 'ability' ? '专属设备' : '通用设备') : { recent: '最近', operator: '干员', ability: '专属技能', equipment: '通用装备' }[tabCategory];
      });
      el['annotation-sides'].hidden = category === 'recent' || !!preset || searchAll;
      el['annotation-sides'].querySelectorAll('button').forEach(function (button) { button.setAttribute('aria-pressed', String(button.dataset.side === side)); });
      el['annotation-owner'].parentElement.hidden = !(searchAll || category === 'equipment' || category === 'recent');
      var ownerKey = (state().mapId || '') + '|' + side, owner = Object.prototype.hasOwnProperty.call(ownerChoices,ownerKey) ? ownerChoices[ownerKey] : tool.owner && operatorsById[tool.owner] && operatorsById[tool.owner].side === side ? tool.owner : '';
      fillOwners(el['annotation-owner'], owner || '', false);
      syncSizeControls(tool); el['annotation-continuous'].checked = !!tool.continuous;
      var choice = itemsById[tool.itemId];
      el['annotation-library-note'].textContent = replacing ? '选择后更换所选标注，保留位置和状态；点位与工事分别更换。' : preset ? '手动标记 Brava 接管：可选通用设备或干员专属设备。此处不校验可接管性；摧毁或仅可查看请在属性中修改。' : tool.error || (tool.continuous ? (choice ? '已选：' + name(choice) + '。' : '') + '点地图连续放置，可随时换图标。' : '选图标后点地图放置；铁墙、木板点两端；双指操作地图。');
      el['annotation-library-note'].hidden = !replacing && !preset && !tool.error && !tool.continuous;
      el['annotation-items'].textContent = '';
      groups.forEach(function (entry) {
        el['annotation-items'].appendChild(card(entry, function () { operatorId = entry.id; el['annotation-search'].value = ''; renderLibrary(); }, '，打开技能列表'));
      });
      results.forEach(function (item) {
        var button = card(item, function () { choose(item); }, '，选择后在地图放置');
        if (expand || category === 'ability' && !operatorId && query) {
          var description = (item.side === 'attack' ? '攻' : '守') + ' · ' + (item.id.startsWith('environment-') ? '场景物件' : { operator:'干员', ability:'技能', equipment:'装备', structure:'工事' }[item.kind] || '图标');
          if (item.kind === 'ability' && operatorsById[item.operatorId]) description += ' · ' + name(operatorsById[item.operatorId]);
          var english = button.querySelector('small'); if (english) english.remove();
          var metadata = document.createElement('small'); metadata.className = 'annotation-result-meta'; metadata.textContent = description; button.appendChild(metadata);
          button.classList.add('annotation-search-result'); button.setAttribute('aria-label', name(item) + '，' + description + '，选择后在地图放置');
        }
        button.setAttribute('aria-pressed', String(tool.mode === 'place' && tool.itemId === item.id));
        el['annotation-items'].appendChild(button);
      });
      if (category === 'ability' && op && !query && !replacing && !preset) addSpecialPresets(op);
      el['annotation-empty'].hidden = !!el['annotation-items'].children.length;
      emptyMessage.textContent = query ? scopeName + '中没有找到“' + el['annotation-search'].value.trim() + '”。' : scopeName + '暂无图标。';
      emptyMessage.title = emptyMessage.textContent;
    }
    function openProperties() {
      var tool = summary(), record = tool.selectedRecord, item = record && itemsById[record.itemId];
      if (!record) return false;
      // Resize can synchronously notify the UI when this side panel reduces the
      // map viewport. Establish the selection before that notification arrives.
      rememberPropertyDraft();
      propertyPreviewActive = false; call('cancelAnnotationPreview');
      tool = summary(); record = tool.selectedRecord;
      if (!record) return false;
      propertyId = record.id; propertyMapId = state().mapId || ''; propertyItemId = record.itemId; propertyColorTouched = false;
      // Set the mode through preparePanel only after capturing the old form.
      // Closing it first also avoids capturing old fields under the new id.
      var panelWasOpen = !el['annotations-panel'].hidden;
      if (panelWasOpen) el['annotations-panel'].hidden = true;
      preparePanel('properties');
      el['annotations-title'].textContent = '标注属性'; el['annotation-back'].hidden = false;
      el['annotation-property-name'].textContent = name(item) + (record.owner && operatorsById[record.owner] ? ' · ' + name(operatorsById[record.owner]) : '');
      fillOwners(el['annotation-property-owner'], record.owner || '', true);
      el['annotation-owner-color'].disabled = !record.owner;
      el['annotation-owner-color'].value = tool.ownerColors && /^#[0-9a-f]{6}$/i.test(tool.ownerColors[record.owner]) ? tool.ownerColors[record.owner] : '#94a3b8';
      el['annotation-controller'].value = record.controllerSide || item && item.side || 'attack';
      el['annotation-condition'].value = record.condition || 'normal';
      el['annotation-source'].value = record.source || '';
      el['annotation-access'].value = record.access || 'none';
      syncSizeControls(summary());
      el['annotation-property-size'].parentElement.hidden = !!(item && item.structure);
      el['annotation-note'].value = record.note || '';
      el['annotation-properties-error'].textContent = '';
      var draft = propertyDrafts[draftKey(propertyMapId, propertyId)];
      if (draft && draft.itemId === record.itemId) {
        fillOwners(el['annotation-property-owner'], draft.values['annotation-property-owner'] || '', true);
        draftFields.forEach(function (id) { el[id].value = draft.values[id]; });
        propertyColorTouched = draft.colorTouched;
        el['annotation-owner-color'].disabled = !el['annotation-property-owner'].value;
        el['annotation-property-form'].scrollTop = draft.scrollTop || 0;
      } else el['annotation-property-form'].scrollTop = 0;
      if (el['annotation-properties-preview-note']) el['annotation-properties-preview-note'].textContent = draft && draft.itemId === record.itemId ? '已恢复上次草稿。保存后保留；取消丢弃，关闭还原地图。大小立即保存。' : '修改会预览；取消或关闭会还原。点“保存属性”保留，大小立即保存。';
      previewProperties();
      return true;
    }
    function render(value) {
      latest = value || {}; var tool = latest.annotations || {}, supported = typeof engine.setAnnotationMode === 'function' && !!latest.annotations;
      if (draftMapId !== (latest.mapId || '')) {
        draftMapId = latest.mapId || ''; propertyDrafts = {};
        // A map switch invalidates the old form; record ids alone are not global.
        if (panelMode === 'properties' && !el['annotations-panel'].hidden) closePanel();
      }
      var editing = supported && !!active(tool), record = tool.selectedRecord, choice = itemsById[tool.itemId], selectedItem = record && itemsById[record.itemId];
      var note = editing && record && record.note || '';
      setText(noteText, note); setProp(noteCard, 'hidden', !note);
      syncSizeControls(tool, latest);
      if (supported) {
        var iconCount = Math.max(0, Number(tool.count) || 0), redCount = Array.isArray(latest.markers) ? latest.markers.length : 0;
        var iconPane = latest.split && Number(tool.pane) === 1 ? 1 : 0;
        var countFloor = floorName(iconPane ? latest.rightFloor : latest.leftFloor);
        var countScope = (latest.split ? (root.getAttribute('data-layout') === 'portrait' ? iconPane ? '下窗' : '上窗' : iconPane ? '右窗' : '左窗') + ' ' : '') + countFloor;
        var countLabel = '标注图标库，' + countScope + (tool.ready === false ? '图标读取中' : '图标 ' + iconCount + ' 个') + '；全地图共享红点 ' + redCount + ' 个';
        setAttribute(el['marker-button'], 'aria-label', countLabel);
        setProp(el['marker-button'], 'title', countLabel);
        setAttribute(el['marker-button'], 'aria-pressed', String(editing || !!latest.markerMode));
        var iconCounter = el['marker-count'].querySelector && el['marker-count'].querySelector('#annotation-icon-count');
        var redCounter = el['marker-count'].querySelector && el['marker-count'].querySelector('#annotation-red-count');
        if (iconCounter && redCounter) { setText(iconCounter, tool.ready === false ? '…' : String(iconCount)); setText(redCounter, String(redCount)); }
        else setText(el['marker-count'], '图' + (tool.ready === false ? '…' : iconCount) + '·点' + redCount);
        setAttribute(el['marker-count'], 'aria-hidden', 'true');
        setAttribute(el['marker-count'], 'data-total', tool.ready === false ? '…' : String(iconCount + redCount));
      }
      setClass(root, 'annotation-editing', editing);
      var openingToolbar = editing && el['annotation-toolbar'] && el['annotation-toolbar'].hidden;
      setProp(el['annotation-toolbar'], 'hidden', !editing);
      if (openingToolbar && el['annotation-tools-scroll']) el['annotation-tools-scroll'].scrollLeft = 0;
      if (editing) {
        if (root.getAttribute('data-layout') !== 'portrait') {
          setProp(el['floor-chips'], 'hidden', true); setProp(el['compare-floors'], 'hidden', true); setProp(el['view-actions'], 'hidden', true);
        }
        setProp(el['drawing-toolbar'], 'hidden', true);
        setProp(el['drawing-priority-badge'], 'hidden', true);
      }
      var portrait = root.getAttribute('data-layout') === 'portrait';
      var key = [latest.mapId,latest.leftFloor,latest.rightFloor,!!latest.split,portrait].join('|');
      if (key !== paneKey) {
        paneKey = key; el['annotation-pane'].textContent = '';
        [0,1].forEach(function (pane) {
          if (pane && !latest.split) return;
          var option = document.createElement('option'); option.value = String(pane);
          option.textContent = (portrait ? pane ? '下 · ' : '上 · ' : pane ? '右 · ' : '左 · ') + floorName(pane ? latest.rightFloor : latest.leftFloor); el['annotation-pane'].appendChild(option);
        });
      }
      setProp(el['annotation-pane'], 'value', latest.split && Number(tool.pane) === 1 ? '1' : '0');
      var owner = record && operatorsById[record.owner];
      var message = tool.error || (tool.ready === false ? '正在读取标注…' : tool.pendingStructure ? '点第二端完成工事，双指可取消' : record ? (owner ? name(owner) + ' · ' : '') + name(selectedItem) + ' · 拖动微调 · 点属性修改' : tool.count === 0 && tool.canUndo ? '本层图标已清空，可点撤销恢复 · 双指操作地图' : choice ? name(choice) + (choice.structure ? ' · 点两端放置' : ' · 点地图放置') : '长按图标选中 · 点属性修改 · 双指操作地图');
      setText(el['annotation-status'], message); setProp(el['annotation-status'], 'title', message); setClass(el['annotation-status'], 'has-error', !!tool.error);
      setProp(el['annotation-properties'], 'disabled', !record || tool.ready === false);
      setProp(el['annotation-delete'], 'disabled', !record || tool.ready === false);
      setProp(el['annotation-replace'], 'disabled', !record || tool.ready === false);
      setProp(el['annotation-undo'], 'disabled', !tool.canUndo || tool.ready === false);
      setProp(el['annotation-redo'], 'disabled', !tool.canRedo || tool.ready === false);
      setProp(el['annotation-clear'], 'disabled', !tool.count || tool.ready === false);
      setProp(el['annotation-choose'], 'disabled', tool.ready === false);
      if (panelMode === 'properties' && !el['annotations-panel'].hidden && (!record || record.id !== propertyId || record.itemId !== propertyItemId || propertyPreviewActive && tool.propertyPreview === false)) closePanel();
    }
    on('annotations-close','click',closePanel);
    on('annotation-settings-toggle','click',function () {
      var token = startPanelLayout();
      var expanded = el['annotation-settings'].hidden;
      el['annotation-settings'].hidden = !expanded;
      el['annotation-settings-toggle'].setAttribute('aria-expanded', String(expanded));
      if (expanded) {
        libraryCollapsed = false; libraryFiltersOpen = false;
        el['annotation-library'].scrollTop = 0;
        el['annotation-settings'].scrollTop = 0;
      }
      syncLibraryDock(); finishPanelLayout(token);
    });
    on('annotation-back','click',function () {
      if (panelMode === 'properties') { openLibrary(); return; }
      if (preset) {
        if (operatorId) operatorId = '';
        else { preset = null; category = 'ability'; side = 'attack'; operatorId = (operators.find(function (op) { return /brava/i.test(op.id + ' ' + op.name); }) || {}).id || ''; }
      } else operatorId = '';
      searchAll = false; el['annotation-search'].value = ''; renderLibrary();
    });
    el['annotation-tabs'].querySelectorAll('button').forEach(function (button) { button.addEventListener('click', function () {
      category = button.dataset.category; operatorId = '';
      if (preset && ['ability','equipment'].indexOf(category) >= 0) side = 'defense'; else preset = null;
      searchAll = false; remember(); renderLibrary();
    }); });
    el['annotation-sides'].querySelectorAll('button').forEach(function (button) { button.addEventListener('click', function () {
      side = button.dataset.side; operatorId = ''; searchAll = false; remember(); renderLibrary();
    }); });
    searchScope.addEventListener('click', function () { searchAll = !searchAll; renderLibrary(); });
    on('annotation-search','input',renderLibrary);
    on('annotation-owner','change',function () { var owner = el['annotation-owner'].value || null; ownerChoices[(state().mapId || '') + '|' + side] = owner; call('setAnnotationOwner', owner); });
    ['annotation-size','annotation-property-size'].forEach(function (id) {
      function dragging(value) { (sizeControls[id] || (sizeControls[id] = {})).dragging = value; }
      on(id,'input',function (event) { changeSize(id, event); });
      on(id,'pointerdown',function () { dragging(true); });
      on(id,'pointerup',function () { dragging(false); });
      on(id,'pointercancel',function () { dragging(false); });
      on(id,'change',function () { dragging(false); });
      on(id,'blur',function () { dragging(false); });
      on(id + '-number','input',function (event) { changeSize(id, event); });
      on(id + '-number','blur',function () { syncSizeControls(summary()); });
      on(id + '-decrease','click',function () { nudgeSize(id, -1); });
      on(id + '-increase','click',function () { nudgeSize(id, 1); });
    });
    on('annotation-continuous','change',function () {
      preferredContinuous = el['annotation-continuous'].checked;
      call('setAnnotationContinuous', preferredContinuous); remember();
      if (panelMode === 'library' && !el['annotations-panel'].hidden) renderLibrary();
    });
    on('annotation-red-point','click',function () { closePanel(); call('setAnnotationMode', false); if (options.stopDrawing) options.stopDrawing(); call('setMarkerMode', true); });
    on('annotation-export','click',function () { closePanel(); if (options.openExport) options.openExport(); });
    on('annotation-choose','click',openLibrary);
    on('annotation-replace','click',function () {
      var record = summary().selectedRecord, item = record && itemsById[record.itemId];
      if (!record || !item) return;
      preparePanel('library'); replacing = { id: record.id, structure: !!item.structure };
      category = item.structure ? 'equipment' : item.kind === 'ability' ? 'ability' : item.kind === 'equipment' ? 'equipment' : 'operator'; side = item.side; operatorId = item.kind === 'ability' ? item.operatorId : ''; preset = null; searchAll = false; el['annotation-search'].value = ''; renderLibrary();
    });
    on('annotation-properties','click',openProperties);
    on('annotation-pane','change',function () { call('setAnnotationPane', Number(el['annotation-pane'].value)); });
    on('annotation-delete','click',function () { forgetSelectedDraft(); call('deleteAnnotation'); });
    on('annotation-undo','click',function () { call('undoAnnotation'); });
    on('annotation-redo','click',function () { call('redoAnnotation'); });
    on('annotation-clear','click',function () {
      propertyDrafts = {}; propertyId = '';
      call('clearAnnotations');
    });
    on('annotation-done','click',function () { closePanel(); call('setAnnotationMode', false); });
    on('annotation-property-owner','change',function () {
      var owner = el['annotation-property-owner'].value, colors = summary().ownerColors || {};
      el['annotation-owner-color'].disabled = !owner; el['annotation-owner-color'].value = colors[owner] || '#94a3b8';
      propertyColorTouched = false;
      previewProperties();
      // A newly chosen owner previews its future automatic palette color.
      // Reflect that color without marking it as an explicit color edit.
      var previewColors = summary().ownerColors || {};
      if (owner && previewColors[owner]) el['annotation-owner-color'].value = previewColors[owner];
      rememberPropertyDraft();
    });
    on('annotation-owner-color','input',function () { propertyColorTouched = true; });
    on('annotation-property-form','input',function (event) { if (draftFields.indexOf(event.target.id) >= 0) previewProperties(); });
    on('annotation-property-form','change',function (event) { if (draftFields.indexOf(event.target.id) >= 0) previewProperties(); });
    on('annotation-properties-cancel','click',function () { closePanel(true); });
    on('annotation-restore-owner','click',function () {
      var record = summary().selectedRecord, item = record && itemsById[record.itemId];
      if (item) el['annotation-controller'].value = item.side;
      previewProperties();
    });
    on('annotation-property-form','submit',function (event) {
      event.preventDefault();
      var record = summary().selectedRecord;
      if (!record || record.id !== propertyId) { el['annotation-properties-error'].textContent = '所选标注已变化，请重新选择。'; return; }
      try {
        var transactional = typeof engine.previewAnnotation === 'function' && typeof engine.commitAnnotationPreview === 'function';
        if (transactional && !previewProperties()) throw new Error('属性预览失败，请重试。');
        propertyPreviewActive = false;
        var result = transactional ? call('commitAnnotationPreview') : call('updateAnnotation', propertyPatch());
        if (result === false) throw new Error(summary().error || '属性未能保存，请重试。');
        var owner = el['annotation-property-owner'].value || null;
        if (!transactional && owner && propertyColorTouched && /^#[0-9a-f]{6}$/i.test(el['annotation-owner-color'].value)) call('setAnnotationOwnerColor', owner, el['annotation-owner-color'].value);
        closePanel(true);
      } catch (error) { el['annotation-properties-error'].textContent = error.message || '属性保存失败，请重试。'; }
    });
    if (global.MobileIconLabels) global.addEventListener('r6-icon-label-change', function () {
      ['annotation-owner','annotation-property-owner'].forEach(function (id) { if (el[id]) delete el[id].dataset.ownerKey; });
      if (!el['annotations-panel'].hidden && panelMode === 'library') renderLibrary();
      if (!el['annotations-panel'].hidden && panelMode === 'properties') {
        var record = summary().selectedRecord;
        if (record) {
          el['annotation-property-name'].textContent = name(itemsById[record.itemId]) + (operatorsById[record.owner] ? ' · ' + name(operatorsById[record.owner]) : '');
          fillOwners(el['annotation-property-owner'], el['annotation-property-owner'].value, true);
        }
      }
      render(state());
    });
    call('setAnnotationContinuous', preferredContinuous);
    return {
      render: render, open: openLibrary, openProperties: openProperties, closePanel: closePanel,
      refreshCatalog: function () {
        indexCatalog();
        recent = recent.filter(function (id) { return itemsById[id] && !itemsById[id].retired; });
        if (!operatorsById[operatorId] || operatorsById[operatorId].retired) operatorId = '';
        Object.keys(ownerChoices).forEach(function (key) {
          if (ownerChoices[key] && (!operatorsById[ownerChoices[key]] || operatorsById[ownerChoices[key]].retired)) ownerChoices[key] = null;
        });
        ['annotation-owner','annotation-property-owner'].forEach(function (id) { if (el[id]) delete el[id].dataset.ownerKey; });
        if (!el['annotations-panel'].hidden && panelMode === 'library') renderLibrary();
        render(state());
      },
      stop: function () { closePanel(); call('setAnnotationMode', false); },
      handleBack: function () {
        if (!el['annotations-panel'].hidden) { closePanel(); return true; }
        if (active(summary())) { call('setAnnotationMode', false); return true; }
        return false;
      },
      isPanelOpen: function () { return !el['annotations-panel'].hidden; },
      isPropertiesOpen: function () { return panelMode === 'properties' && !el['annotations-panel'].hidden; }
    };
  }
  global.MobileAnnotationsUI = { create: create, sourceName: sourceName };
})(window);
