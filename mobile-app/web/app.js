(function () {
  'use strict';
  var BOOT_AT = window.performance && typeof window.performance.now === 'function' ? window.performance.now() : Date.now();
  var STORAGE_KEY = 'r6calls.mobile.v1';
  var GESTURE_HINT_KEY = 'r6calls.mobile.gestureHint.v1';
  var elements = {};
  ['app','map-switch','map-name','map-subtitle','compare-button','marker-button','marker-count','marker-summary','marker-tools','marker-clear','marker-hint','rotation-button','layers-button','hide-controls','map-stage','left-pane','right-pane','map-left','map-right','left-badge','right-badge','map-message','message-title','message-detail','loading-ring','retry-map','gesture-hint','floor-chips','compare-floors','left-floor','right-floor','left-floor-value','right-floor-value','swap-floors','view-link','zoom-out','zoom-in','fit-map','reveal-controls','portrait-hint','dismiss-portrait','rotation-panel','angle-label','rotation-value','rotation-range','rotate-left','rotate-reset','rotate-right','layers-panel','layer-labels','layer-objectives','layer-details','map-picker','close-picker','map-search','map-grid','empty-search','picker-count'].forEach(function (id) { elements[id] = document.getElementById(id); });
  ['update-open','update-badge','updates-dialog','updates-close','update-auto','update-mode-description','update-status','update-last-checked','update-progress','update-list','update-check','update-install'].forEach(function (id) { elements[id] = document.getElementById(id); });
  ['drawing-button','drawing-toolbar','drawing-tools-scroll','drawing-pane','drawing-color','drawing-width','drawing-pen','drawing-eraser','drawing-undo','drawing-redo','drawing-clear','drawing-status','drawing-done','drawing-priority-badge','view-actions','pen-mode-toggle'].forEach(function (id) { elements[id] = document.getElementById(id); });
  ['save-status','save-status-text','save-retry','drawing-retry','marker-undo','marker-done'].forEach(function (id) { elements[id] = document.getElementById(id); });
  elements['recenter-map'] = document.getElementById('recenter-map');
  var tacticalLayerNames = ['drawings','annotations','markers'];
  tacticalLayerNames.forEach(function (name) { elements['overlay-' + name] = document.getElementById('overlay-' + name); });
  ['drawing-palette-panel','drawing-palette-button'].forEach(function (id) { elements[id] = document.getElementById(id); });
  var palette = elements['drawing-palette-panel'], paletteButton = elements['drawing-palette-button'];
  var swatches = palette && palette.querySelectorAll ? Array.from(palette.querySelectorAll('[data-ink-color]')) : [];
  ['callout-search-open','callout-search','callout-query','callout-search-status','callout-results'].forEach(function (id) { elements[id] = document.getElementById(id); });
  ['drawing-shape','drawing-shape-cancel','help-open','help-close','help-dialog'].forEach(function (id) { elements[id] = document.getElementById(id); });
  ['pen-test-open','pen-test-record','pen-test-dialog','pen-test-close','pen-test-summary','pen-test-log','pen-test-copy','pen-test-clear','pen-test-status'].forEach(function (id) { elements[id] = document.getElementById(id); });
  ['keyboard-hints','shortcut-dialog','shortcut-close','export-open'].forEach(function (id) { elements[id] = document.getElementById(id); });
  var engine = null, currentMap = null, loadVersion = 0, saveTimer = null, activePanel = null, controlsHidden = false, controlKey = '', lastAngle = null, annotationUI = null, exportUI = null;
  var gestureHintScheduled = false, gestureHintTimer = null, gestureHintOverlays = null;
  var calloutEditor = null, calloutLocations = [];
  var renderedCalloutQuery = null, renderedCalloutLocations = null;
  var calloutComposing = false, calloutCompositionTimer = null;
  var backupService = null, backupUI = null, backupRecovery = null, backupRecovered = false, layoutUI = null;
  var settingsService = window.MobileGlobalSettings ? window.MobileGlobalSettings.createService({ host: window }) : null;
  var settingsUI = null, centerUI = null, clearFeedback = null, settingsChild = null, settingsReturnToPicker = false, appliedDefaultPixels = null, appliedOrientation = null;
  var noticeUI = window.MobileUsabilityUI ? window.MobileUsabilityUI.create({ document:document }) : null;
  var layerItemInputs = Array.from(document.querySelectorAll('.layer-item-toggle')), layerFilterKey = '';
  var mapLibrary = window.MobileMapLibrary ? window.MobileMapLibrary.create({ host:window }) : null, mapFilter = 'all';
  if (window.MobileReadingOptions) window.MobileReadingOptions.create({ document:document });
  var taskGuide = null, guideInviteTimer = null, guideInviteCancelled = false;
  function cancelGuideInvite() { guideInviteCancelled = true; clearTimeout(guideInviteTimer); guideInviteTimer = null; }
  // A first-use invitation must never replace a clear/limit/error notice or interrupt an edit.
  document.addEventListener('pointerdown', cancelGuideInvite, true);
  document.addEventListener('click', cancelGuideInvite, true);
  document.addEventListener('keydown', cancelGuideInvite, true);
  function scheduleGuideInvite() {
    if (!taskGuide || guideInviteCancelled) return;
    var attempts = 0;
    function attempt() {
      guideInviteTimer = null;
      if (guideInviteCancelled || ++attempts > 40) return;
      var state = engine.getState(), mask = document.getElementById('startup-screen'), notice = document.getElementById('app-notice');
      if (!elements['map-message'].hidden || state.markerMode || state.drawing && state.drawing.mode !== 'off' || state.annotations && state.annotations.mode !== 'off' && state.annotations.mode !== false) return;
      if (Array.prototype.some.call(document.querySelectorAll('.updates-backdrop,.picker-backdrop'), function (node) { return !node.hidden; }) || notice && !notice.hidden) return;
      if (mask && !mask.hidden || state.annotations && state.annotations.ready === false) { guideInviteTimer = setTimeout(attempt, 200); return; }
      taskGuide.offer();
    }
    guideInviteTimer = setTimeout(attempt, 200);
  }
  var updater = window.MobileResourceUpdates || window.MobileMapUpdates || null, updateState = null, wasInstalling = false;
  var updatesUI = window.MobileUpdatesUI.create({ document: document, updater: updater,
    getMapId: function () { return currentMap && currentMap.id; },
    onOpen: function () { suspendSettings('updates'); closePanels(); stopDrawing(); stopAnnotations(); if (engine && engine.setMarkerMode) engine.setMarkerMode(false); elements['map-stage'].inert = true; },
    onClose: function () { resumeSettings('updates'); restoreMapInert(); }
  });
  var catalogUpdater = window.MobileCatalogUpdates || null;
  var annotationCatalogReady = !catalogUpdater;
  if (catalogUpdater) catalogUpdater.canApply = function () { return (!annotationUI || !annotationUI.isPropertiesOpen()) && (!backupService || !backupService.isBusy()); };
  window.addEventListener('r6-annotation-catalog-change', function () {
    if (annotationUI && annotationUI.refreshCatalog) annotationUI.refreshCatalog();
    if (engine && engine.refreshAnnotationCatalog) engine.refreshAnnotationCatalog();
  });
  elements['updates-dialog'].hidden = true;
  var maps = window.MobileMapData && window.MobileMapData.maps || [];
  var preferences = loadPreferences(), viewReady = false, pendingMapLoad = null;
  var drawingPreferences = loadDrawingPreferences(), drawingPaneKey = '', drawingUiKey = '', markerUiKey = '';
  function setText(node, value) { value = String(value); if (node && node.textContent !== value) node.textContent = value; }
  function setProp(node, name, value) { if (node && node[name] !== value) node[name] = value; }
  function setAttr(node, name, value) { value = String(value); if (node && node.getAttribute(name) !== value) node.setAttribute(name, value); }
  var mapsById = {};
  var saveError = '', saveRetryBusy = false, pendingMapReload = null;
  var mapVersions = window.MobileMapUpdates && window.MobileMapUpdates.getVersions ? window.MobileMapUpdates : null;
  var switchingMapVersion = null, versionMessage = '', preserveStartupView = false, failedMapId = null;
  function mapDraftPending() {
    if (!engine) return false;
    var state = engine.getState();
    return !!(state.drawing && state.drawing.shapePending ||
      state.annotations && (state.annotations.pendingStructure || state.annotations.propertyPreview) ||
      calloutEditor && calloutEditor.hasDraft && calloutEditor.hasDraft());
  }
  function versionWorkBlocked() {
    return !!(window.MobileMapExport && window.MobileMapExport.isBusy && window.MobileMapExport.isBusy() ||
      backupService && (backupService.isBusy() || backupService.needsRecovery()) || updateState && updateState.busy);
  }
  function renderMapVersions() {
    var panel = document.getElementById('map-version-panel');
    if (!panel) return;
    var pair = currentMap && mapVersions && mapVersions.knownVersions(currentMap.id);
    panel.hidden = !pair || !pair.previous || !viewReady && !switchingMapVersion;
    if (panel.hidden) return;
    var previous = mapVersions.sameVersion(currentMap, pair.previous);
    var displayed = previous ? pair.previous : currentMap;
    var inSync = mapVersions.sameVersion(displayed, pair.selected);
    function label(version) {
      var hash = pair.latest.revision === pair.previous.revision && version.sha256 ? ' · ' + version.sha256.slice(0,8) : '';
      return 'r' + version.revision + hash + ' · ' + (version.origin === 'bundled' ? '随包' : '已下载');
    }
    var current = '正在使用' + (previous ? '上一版底图' : '最新底图') + '（' + label(displayed) + '）';
    setText(document.getElementById('map-version-status'), versionMessage ? versionMessage + '。' + current : current);
    var button = document.getElementById('map-version-switch');
    setText(button, !inSync ? '重新载入已选底图' : '使用' + (previous ? '最新底图' : '上一版底图') + '（' + label(previous ? pair.latest : pair.previous) + '）');
    setProp(button, 'disabled', !!switchingMapVersion || !viewReady || versionWorkBlocked());
  }
  function finishMapVersion(meta) {
    currentMap = meta; viewReady = true; controlKey = drawingPaneKey = drawingUiKey = ''; lastAngle = null;
    if (calloutEditor) calloutEditor.setReady(true);
    renderState(engine.getState()); refreshMapTitle(); setLoading(false); restoreMapInert(); saveState();
    if (!elements['map-picker'].hidden) renderMapCards(elements['map-search'].value);
  }
  async function switchMapVersion(event) {
    if (!currentMap || !viewReady || !mapVersions || switchingMapVersion || versionWorkBlocked()) return;
    var id = currentMap.id, visible = currentMap, pair = mapVersions.knownVersions(id);
    if (!pair || !pair.previous) return;
    if (mapDraftPending()) { versionMessage = '请先保存或完成正在编辑的内容'; renderMapVersions(); return; }
    var token = ++loadVersion, active = function () { return loadVersion === token && currentMap && currentMap.id === id; };
    var reconciliation = !mapVersions.sameVersion(pair.selected, visible);
    var target = reconciliation ? pair.selected : pair.selectedSlot === 'latest' ? pair.previous : pair.latest;
    var button = document.getElementById('map-version-switch');
    var restoreKeyboardFocus = event && event.detail === 0 && document.activeElement === button;
    switchingMapVersion = { id: id, token: token }; versionMessage = '正在读取底图'; renderMapVersions(); restoreMapInert();
    var savedView, rollback, committed = false, mounting = false;
    try {
      var fresh = await mapVersions.getVersions(id);
      if (!active()) return;
      if (!mapVersions.sameVersion(fresh.selected, pair.selected) ||
          ![fresh.latest, fresh.previous].some(function (entry) { return mapVersions.sameVersion(entry, target); })) {
        throw new Error('已保存的底图版本有变化，请重新载入');
      }
      var exact = await mapVersions.prepareVersion(target, fresh);
      var staged = await engine.prepareMapVersion(exact);
      if (!active()) return;
      if (mapDraftPending() || versionWorkBlocked()) throw new Error('请先保存或完成正在编辑的内容');
      await Promise.all([engine.flushDrawings(), engine.flushAnnotations()]);
      if (!active()) return;
      if (engine.getPendingSaves().length || !saveState()) throw new Error('本次修改尚未保存');
      if (mapDraftPending() || versionWorkBlocked()) throw new Error('请先保存或完成正在编辑的内容');
      savedView = engine.getSavedView ? engine.getSavedView() : engine.getState();
      rollback = engine.currentMapVersion();
      if (!reconciliation) { await mapVersions.selectVersion(target, fresh.selected); committed = true; }
      if (!active()) return;
      // The returned descriptor can refer to an APK source newly copied into private storage.
      viewReady = false; mounting = true;
      if (calloutEditor) calloutEditor.setReady(false);
      var selected = Object.assign({}, mapsById[id]);
      var loaded = await engine.loadMap(selected, savedView, staged, currentPlanId());
      if (!active()) return;
      if (loaded === null) throw new Error('底图切换失败');
      finishMapVersion(selected); versionMessage = '';
    } catch (error) {
      if (!active()) return;
      versionMessage = error.status === 409 ? '底图版本已变化，请重新打开设置' : error.message || '底图切换失败';
      if (mounting) {
        // An unexpected rendering failure after a commit must never overwrite a later selection.
        if (committed) {
          try { await mapVersions.selectVersion(visible, target); }
          catch (_) { versionMessage += '，请重新载入核对已保存的选择'; }
        }
        if (!active()) return;
        try {
          var restored = await engine.loadMap(visible, savedView, rollback, planGroup(id).active);
          if (!active()) return;
          if (restored === null) throw new Error('底图切换失败');
          finishMapVersion(visible);
        } catch (rollbackError) {
          if (!active()) return;
          viewReady = false;
          failedMapId = id;
          setLoading(false, '底图切换失败，请重新载入或选择其他地图。', true);
        }
      }
    } finally {
      if (switchingMapVersion && switchingMapVersion.token === token) switchingMapVersion = null;
      if (active()) {
        renderMapVersions(); restoreMapInert();
        if (restoreKeyboardFocus && document.activeElement === document.body && button.offsetParent && !button.disabled) {
          button.focus({ preventScroll: true });
        }
      }
    }
  }
  function indexMaps() { mapsById = {}; maps.forEach(function (map) { mapsById[map.id] = map; }); }
  indexMaps();
  function reloadUpdatedMap(id) {
    if (!currentMap || currentMap.id !== id) return;
    if (window.MobileMapExport && window.MobileMapExport.isBusy && window.MobileMapExport.isBusy() || planBusy || planImportPreview || backupService && backupService.isBusy()) { pendingMapReload = id; return; }
    pendingMapReload = null;
    var selected = mapVersions && mapVersions.knownVersions(id);
    if (viewReady && selected && mapVersions.sameVersion(currentMap, selected.selected)) {
      Object.assign(currentMap, mapsById[id]); refreshMapTitle(); renderMapVersions(); return;
    }
    if (selected && mapDraftPending()) { versionMessage = '完成编辑后可重新载入已选底图'; renderMapVersions(); return; }
    return loadMap(id);
  }
  window.addEventListener('r6-map-export-idle', function () { var id = pendingMapReload; pendingMapReload = null; if (id) reloadUpdatedMap(id); });
  window.addEventListener('r6-tactical-backup-idle', function () { var id = pendingMapReload; pendingMapReload = null; if (id) reloadUpdatedMap(id); });

  var planApi = window.MobileTacticalBackup, planBusy = false, planFormMode = null, planImportPreview = null;
  var previewMapSource = null, previewMapLoading = false, previewCamera = null;
  var planFiles = window.MobileBackupUI && window.MobileBackupUI.createFileTransfer(window);
  var planFilePending = false, planFileGeneration = 0, externalPlanRetry = null;
  var planNodes = {}, planMenuButton = null, planActionTarget = null;
  ['plan-open','plan-dialog','plan-close','plan-map','plan-list','plan-row-actions','plan-actions','plan-new','plan-rename','plan-copy','plan-delete','plan-export','plan-share','plan-import','plan-file-summary','plan-map-preview','plan-preview-floor','plan-preview-figure','plan-preview-camera','plan-preview-fit','plan-preview-status','plan-delete-review','plan-delete-message','plan-delete-cancel','plan-delete-confirm','plan-form','plan-site','plan-name','plan-cancel','plan-save','plan-status'].forEach(function (id) { planNodes[id] = document.getElementById(id); });
  function currentPlanId() { return engine && engine.getTacticalPlanId ? engine.getTacticalPlanId() : null; }
  function planGroup(mapId, source) { return planApi && planApi.plansFor ? planApi.plansFor(source || preferences,mapId) : { active:null, items:[] }; }
  function activePlan(group) { return group.items.find(function (item) { return item.id === group.active; }); }
  function markerView(view) {
    var snapshot = { mapId:view.mapId, markers:view.markers || [] };
    if (view.coordinateSpace) snapshot.coordinateSpace = view.coordinateSpace;
    if (view.markerReference) snapshot.markerReference = view.markerReference;
    return snapshot;
  }
  function savedPlanView(mapId, group) {
    var base = preferences.views[mapId], plan = activePlan(group);
    if (!plan) return base ? JSON.parse(JSON.stringify(base)) : undefined;
    var view = Object.assign({}, base || {});
    delete view.markerReference; delete view.coordinateSpace;
    return Object.assign(view,{ mapId:mapId, markers:[] },plan.view);
  }
  function commitPlanGroup(mapId, group) {
    var next = JSON.parse(JSON.stringify(preferences));
    planApi.storePlans(next,mapId,group);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(next));
    preferences = next;
  }
  function newPlanId() {
    var bytes = window.crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes,function (value) { return value.toString(16).padStart(2,'0'); }).join('');
  }
  function previewFloorName(map, floor) {
    var known = mapFloors(map).some(function (entry) { return entry.id === floor; });
    return known ? floorName(map,floor) : floor <= 0 ? 'B' + (1 - floor) : floor + 'F';
  }
  function renderPlanMapPreview() {
    if (!planImportPreview) return;
    var incoming = planImportPreview, map = incoming.document.map, floor = Number(planNodes['plan-preview-floor'].value);
    if (!map.floors.includes(floor)) return;
    var figure = planNodes['plan-preview-figure'], layer = planNodes['plan-preview-camera'], status = planNodes['plan-preview-status'];
    var label = incoming.mapName + ' · ' + previewFloorName(mapsById[map.id],floor);
    var ink = map.drawings.floors.find(function (entry) { return entry.floor === floor; }).document.strokes.length;
    var icons = map.annotations.floors.find(function (entry) { return entry.floor === floor; }).document.records.length;
    var count = ink + ' 笔 · ' + icons + ' 个图标 · ' + map.markers.length + ' 个红点';
    function draw(svg, box) {
      var points = engine.savedMarkersForSpace({ markers:map.markers, coordinateSpace:map.coordinateSpace },box);
      var next = window.MobileMapExport.renderPlanFloor(svg,box,map,floor,points);
      layer.textContent = ''; layer.appendChild(next);
      previewCamera.setViewBox(box);
    }
    var svg = null;
    try {
      svg = previewMapSource && previewMapSource.floorSvg(floor);
      draw(svg,svg ? previewMapSource.viewBox : map.coordinateSpace);
    } catch (error) {
      svg = null;
      try { draw(null,map.coordinateSpace); }
      catch (ignored) { layer.textContent = ''; status.textContent = '方案图层暂不可预览'; return; }
    }
    figure.setAttribute('aria-label',label + ' · ' + count);
    status.textContent = count + (svg ? '' : previewMapLoading ? ' · 正在读取底图…' : ' · 无可用底图，显示标记位置');
  }
  async function preparePlanMapPreview(incoming) {
    var id = incoming.document.map.id, local = mapsById[id];
    var exact = currentMap.id !== id && mapVersions && mapVersions.hasVersionRecord(id)
      ? await mapVersions.prepareMap(id) : null;
    return engine.preparePlanPreview(exact ? exact.meta : local,exact);
  }
  function showPlanMapPreview(incoming) {
    var map = incoming.document.map, local = mapsById[map.id], select = planNodes['plan-preview-floor'];
    var floors = map.floors.slice().sort(function (a,b) { return b-a; });
    var marked = floors.filter(function (floor) {
      return map.drawings.floors.some(function (row) { return row.floor === floor && row.document.strokes.length; }) ||
        map.annotations.floors.some(function (row) { return row.floor === floor && row.document.records.length; });
    });
    var current = currentMap.id === map.id && engine.getState().leftFloor;
    floors.forEach(function (floor) {
      var option = document.createElement('option'); option.value = String(floor);
      option.textContent = previewFloorName(local,floor); select.appendChild(option);
    });
    var preferred = marked.length ? marked : floors;
    select.value = String(preferred.includes(current) ? current : preferred[0]);
    previewMapLoading = true; renderPlanMapPreview();
    function complete(source) {
      if (planImportPreview !== incoming) return;
      previewMapSource = source; previewMapLoading = false; renderPlanMapPreview();
    }
    preparePlanMapPreview(incoming).then(complete,function () { complete(null); });
  }
  function showPlanForm(mode, incoming, target) {
    var plan = incoming ? incoming.document : target && target.id && planGroup(target.mapId).items.find(function (item) { return item.id === target.id; });
    if (target && target.id && !plan) { paintPlanDialog('方案已变化，请重开后重试'); return; }
    planActionTarget = target || null;
    if (incoming && saveTimer) saveState();
    planImportPreview = incoming || null;
    if (currentMap) planNodes['plan-map'].textContent = incoming ? incoming.mapName : displayName(currentMap);
    previewMapSource = null; previewMapLoading = false;
    if (previewCamera) { previewCamera.destroy(); previewCamera = null; }
    planNodes['plan-dialog'].classList.toggle('previewing-plan',!!incoming);
    planNodes['plan-map-preview'].hidden = !incoming;
    planNodes['plan-preview-floor'].textContent = '';
    planNodes['plan-preview-camera'].textContent = '';
    planNodes['plan-preview-status'].textContent = '';
    var summaryNode = planNodes['plan-file-summary'];
    summaryNode.hidden = !incoming;
    summaryNode.textContent = '';
    if (incoming) {
      var summary = incoming.summary;
      summaryNode.textContent = [incoming.mapName + ' · ' + summary.floors + ' 层 · ' + summary.strokes + ' 笔 · ' +
        summary.annotations + ' 个图标 · ' + summary.markers + ' 个红点'].concat(incoming.warnings).join('\n');
    }
    planFormMode = mode;
    planNodes['plan-delete-review'].hidden = true;
    planNodes['plan-form'].hidden = !mode;
    planNodes['plan-list'].hidden = planNodes['plan-actions'].hidden = !!mode;
    if (mode) {
      var original = plan ? plan.name : '默认方案';
      planNodes['plan-site'].value = plan ? plan.site : '';
      planNodes['plan-name'].value = mode === 'copy' ? original.slice(0,29).replace(/[\uD800-\uDBFF]$/,'') + ' 副本' : plan ? plan.name : '';
      planNodes['plan-save'].textContent = mode === 'import' ? '导入为新方案' : mode === 'copy' ? '复制方案' : '保存方案';
      if (incoming) {
        previewCamera = window.MobileGestures.bindPreview(planNodes['plan-preview-figure'],planNodes['plan-preview-camera']);
        showPlanMapPreview(incoming);
        planNodes['plan-preview-floor'].focus({preventScroll:true});
      }
      else planNodes[plan && mode === 'copy' ? 'plan-name' : 'plan-site'].focus();
    }
  }
  function showPlanDelete(target) {
    if (planBusy || planFormMode || !target.id || !currentReadyMap()) return;
    var plan = planGroup(target.mapId).items.find(function (item) { return item.id === target.id; });
    if (!plan) { paintPlanDialog('方案已变化，请重开后重试'); return; }
    planActionTarget = target;
    paintPlanDialog();
    planNodes['plan-delete-message'].textContent = '删除“' + plan.name + '”？该方案的笔迹、图标和红点将一并删除。';
    planNodes['plan-delete-review'].hidden = false;
    planNodes['plan-list'].hidden = planNodes['plan-actions'].hidden = true;
    planNodes['plan-delete-cancel'].focus();
  }
  function focusPlanRow(target) {
    var button = target && planNodes['plan-list'].querySelector('[data-plan-more="' + planRowKey(target.id) + '"]');
    (button || planNodes['plan-new']).focus({preventScroll:true});
  }
  function planRowKey(id) { return id || 'default'; }
  function closePlanMenu(refocus) {
    if (!planMenuButton) return false;
    var button = planMenuButton;
    planMenuButton = null;
    button.setAttribute('aria-expanded','false');
    var actions = planNodes['plan-row-actions'];
    actions.hidden = true;
    planNodes['plan-list'].appendChild(actions);
    if (refocus) button.focus({preventScroll:true});
    return true;
  }
  function togglePlanMenu(button, plan) {
    if (planBusy) return;
    var wasOpen = planMenuButton === button;
    closePlanMenu(false);
    if (wasOpen) return;
    planMenuButton = button;
    button.setAttribute('aria-expanded','true');
    var actions = planNodes['plan-row-actions'];
    button.parentNode.appendChild(actions);
    actions.setAttribute('aria-label',plan.name + '的操作');
    planNodes['plan-rename'].hidden = planNodes['plan-delete'].hidden = !plan.id;
    planNodes['plan-rename'].disabled = planNodes['plan-delete'].disabled = !plan.id;
    actions.hidden = false;
  }
  function routePlanMenu(action) {
    var map = currentReadyMap();
    if (planBusy || !planMenuButton || !map || versionWorkBlocked()) return;
    var key = planMenuButton.getAttribute('data-plan-more');
    var target = { mapId:map.id, id:key === 'default' ? null : key };
    closePlanMenu(true);
    action(target);
  }
  function cancelPlanDelete() {
    if (planBusy) return;
    var target = planActionTarget;
    showPlanForm(null);
    focusPlanRow(target);
  }
  function renderPlans() {
    var group = planGroup(currentMap.id), list = planNodes['plan-list'], lastSite = null;
    closePlanMenu(false);
    list.textContent = '';
    [{ id:null, name:'默认方案', site:'' }].concat(group.items.slice().sort(function (a,b) { return a.site.localeCompare(b.site,'zh-CN') || a.name.localeCompare(b.name,'zh-CN'); })).forEach(function (plan) {
      if (plan.site && lastSite !== plan.site) {
        var label = document.createElement('h2'); label.textContent = plan.site; list.appendChild(label);
      }
      lastSite = plan.site;
      var row = document.createElement('div'); row.className = 'plan-row';
      var button = document.createElement('button'); button.type = 'button';
      button.textContent = plan.name; button.setAttribute('data-plan-id',planRowKey(plan.id));
      button.setAttribute('aria-pressed',String(plan.id === group.active));
      if (plan.site) button.setAttribute('aria-label',plan.site + ' · ' + plan.name);
      button.addEventListener('click',function () { changePlan(plan.id); });
      var more = document.createElement('button'); more.type = 'button'; more.textContent = '⋯';
      more.setAttribute('data-plan-more',planRowKey(plan.id));
      more.setAttribute('aria-label',plan.name + '的更多操作');
      more.setAttribute('aria-controls','plan-row-actions');
      more.setAttribute('aria-expanded','false');
      more.addEventListener('click',function () { togglePlanMenu(more,plan); });
      row.appendChild(button); row.appendChild(more); list.appendChild(row);
    });
    list.appendChild(planNodes['plan-row-actions']);
    planNodes['plan-new'].disabled = planNodes['plan-copy'].disabled = group.items.length >= planApi.planLimit;
  }
  function paintPlanDialog(message) { planNodes['plan-status'].textContent = message || ''; }
  function openPlans() {
    var map = currentReadyMap();
    if (!map || !planApi || !backupService || versionWorkBlocked() || visibleModal()) return;
    if (mapDraftPending()) { if (noticeUI) noticeUI.show('请先完成正在编辑的笔迹或标注'); return; }
    try {
      if (layoutUI) layoutUI.handleBack();
      closePanels(); stopDrawing(); stopAnnotations();
      if (engine.setMarkerMode) engine.setMarkerMode(false);
      planNodes['plan-map'].textContent = displayName(map);
      showPlanForm(null); paintPlanDialog(); renderPlans();
      planNodes['plan-dialog'].hidden = false; restoreMapInert(); planNodes['plan-close'].focus();
    } catch (error) { if (noticeUI) noticeUI.show(error.message); }
  }
  function closePlans() {
    if (planBusy && !planFilePending) return;
    if (planFilePending) {
      planFileGeneration++;
      finishPlanFile();
    }
    closePlanMenu(false);
    showPlanForm(null);
    planNodes['plan-dialog'].hidden = true; restoreMapInert();
    if (pendingMapReload && !backupService.needsRecovery()) reloadUpdatedMap(pendingMapReload);
    var opener = layoutName() === 'portrait' ? document.getElementById('portrait-more-button') : planNodes['plan-open'];
    opener.focus({preventScroll:true});
  }
  function setPlanBusy(busy) {
    planBusy = busy;
    if (busy) planNodes['plan-dialog'].setAttribute('aria-busy','true');
    else {
      planNodes['plan-dialog'].removeAttribute('aria-busy');
      if (pendingMapReload && !backupService.needsRecovery()) reloadUpdatedMap(pendingMapReload);
    }
  }
  function presentPlan(mapId, message) {
    var group = planGroup(mapId);
    try { if (currentPlanId() !== group.active) engine.setTacticalPlan(group.active,savedPlanView(mapId,group)); }
    catch (error) {
      viewReady = false; failedMapId = mapId; setLoading(false,'方案已保存，请重新载入地图。',true);
      throw error;
    }
    refreshMapTitle(); showPlanForm(null); renderPlans();
    paintPlanDialog(message || '已切换到' + (activePlan(group) ? activePlan(group).name : '默认方案'));
    planNodes['plan-list'].querySelector('[aria-pressed="true"]').focus({preventScroll:true});
  }
  async function changePlan(id, created) {
    if (planBusy || planFormMode && !created || !planNodes['plan-delete-review'].hidden) return;
    var map = currentReadyMap(), version = loadVersion;
    if (!map || versionWorkBlocked()) { paintPlanDialog('地图尚未就绪，请稍后重试'); return; }
    var group = planGroup(map.id);
    if (id === group.active) { closePlans(); return; }
    setPlanBusy(true);
    paintPlanDialog('正在保存当前方案…');
    try {
      await Promise.all([engine.flushDrawings(),engine.flushAnnotations()]);
      if (version !== loadVersion || !currentReadyMap()) throw new Error('地图已切换，请关闭后重试');
      if (!saveState()) throw new Error('当前方案尚未保存，请重试');
      group = JSON.parse(JSON.stringify(planGroup(map.id)));
      if (created) {
        if (group.items.length >= planApi.planLimit || group.items.some(function (plan) { return plan.id === created.id; })) throw new Error('无法新建更多战术方案');
        group.items.push(created);
      }
      if (id && !group.items.some(function (plan) { return plan.id === id; })) throw new Error('方案已变化，请重开后重试');
      group.active = id;
      commitPlanGroup(map.id,group);
      presentPlan(map.id);
    } catch (error) { paintPlanDialog(error.message || '方案未能保存，请重试'); }
    finally { setPlanBusy(false); }
  }
  async function editPlanContents(mode, target) {
    var deleting = mode === 'delete', map = currentReadyMap();
    if (planBusy || deleting && planNodes['plan-delete-review'].hidden) return;
    if (!map || versionWorkBlocked()) { paintPlanDialog('地图尚未就绪，请稍后重试'); return; }
    var selected = planActionTarget;
    if (!selected || selected.mapId !== map.id || deleting && !selected.id) return;
    var source = selected.id, deletingActive = deleting && source === currentPlanId();
    setPlanBusy(true);
    paintPlanDialog(deleting ? '正在删除方案…' : '正在复制方案…');
    try {
      if (deleting) await backupService.deletePlan(map.id,source);
      else await backupService.copyPlan(map.id,source,target);
      presentPlan(map.id,deleting ? (deletingActive ? '方案已删除，已切换到默认方案' : '方案已删除') : '副本已保存');
    } catch (error) {
      if (backupService.needsRecovery()) requireTacticalRecovery();
      paintPlanDialog(error.message || '方案操作未完成，请重试');
    } finally { setPlanBusy(false); }
  }
  function finishPlanFile() {
    planFiles.cancel();
    planFilePending = false;
    planNodes['plan-close'].textContent = '×';
    setPlanBusy(false);
  }
  async function planFileAction(action, target) {
    if (planBusy || !planFiles || planFormMode || !planNodes['plan-delete-review'].hidden) return;
    var map = currentReadyMap();
    if (!map || versionWorkBlocked() || target && target.mapId !== map.id) { paintPlanDialog('地图尚未就绪，请稍后重试'); return; }
    closePlanMenu(false);
    var token = ++planFileGeneration;
    function current() { return token === planFileGeneration; }
    function checkpoint() { if (!current()) throw new Error('已取消方案文件操作'); }
    planFilePending = true;
    planNodes['plan-close'].textContent = '取消';
    setPlanBusy(true);
    try {
      if (action === 'export' || action === 'share') {
        var sharing = action === 'share';
        paintPlanDialog('正在读取所选方案…');
        var value = await backupService.exportPlan(map.id,target.id,checkpoint);
        checkpoint();
        var filename = 'R6-Plan-' + map.id + '-' + new Date().toISOString().replace(/[^0-9]/g,'').slice(0,14) + '.r6plan.json';
        await planFiles.save(value,filename,current,function () {
          paintPlanDialog(sharing ? '正在打开系统分享面板…' : '请选择方案文件的保存位置…');
        },sharing);
        checkpoint();
        paintPlanDialog(sharing ? '已打开系统分享面板。' : '方案已导出，可分享保存的 .r6plan.json 文件。');
      } else {
        var external = action === 'external';
        var input = await planFiles.open(current,function () {
          paintPlanDialog(external ? '正在打开收到的方案文件…' : '请选择 .r6plan.json 方案文件…');
        },function () { paintPlanDialog('正在读取方案文件…'); },external);
        checkpoint();
        var incoming = await backupService.readSharedPlan(input,checkpoint);
        checkpoint();
        showPlanForm('import',incoming);
        paintPlanDialog(planApi.planNameTaken(planGroup(incoming.document.map.id), incoming.document.name)
          ? '这张地图已有同名方案，请改名后再导入。' : '文件已校验，将保存为独立方案。');
      }
    } catch (error) {
      if (current()) paintPlanDialog(error.message || '方案文件操作未完成');
    } finally {
      if (current()) finishPlanFile();
    }
  }
  function receiveExternalPlan() {
    if (externalPlanRetry !== null) { clearTimeout(externalPlanRetry); externalPlanRetry = null; }
    if (document.hidden || !planFiles || !planFiles.hasExternalPlan()) return;
    var panelOpen = !planNodes['plan-dialog'].hidden;
    if (!currentReadyMap() || versionWorkBlocked() || mapDraftPending() || planBusy || panelOpen &&
        (planFormMode || !planNodes['plan-delete-review'].hidden) || !panelOpen && visibleModal()) {
      externalPlanRetry = setTimeout(receiveExternalPlan,350);
      return;
    }
    if (!panelOpen) openPlans();
    if (!planNodes['plan-dialog'].hidden) planFileAction('external');
  }
  async function saveImportedPlan(map, target, incoming) {
    setPlanBusy(true);
    paintPlanDialog('正在保存新方案…');
    try {
      var result = await backupService.importSharedPlan(incoming.document,target,map.id);
      if (result.mapId === map.id) presentPlan(map.id,'已导入为新方案');
      else {
        showPlanForm(null);
        paintPlanDialog('已导入到' + incoming.mapName + '。切换到该地图后可在“方案”查看。');
        planNodes['plan-import'].focus();
      }
    } catch (error) {
      if (backupService.needsRecovery()) requireTacticalRecovery();
      paintPlanDialog(error.message || '方案导入未完成，请重试');
    } finally { setPlanBusy(false); }
  }
  function requireTacticalRecovery() {
    backupRecovery = null; backupRecovered = false;
    if (!backupService.needsRecovery()) return;
    viewReady = false;
    if (currentMap) failedMapId = currentMap.id;
    if (calloutEditor) calloutEditor.setReady(false);
    renderMapVersions();
    setLoading(false, '恢复保护记录尚未回退完成，请关闭面板后点“重新载入”重试', true);
  }
  function submitPlan(event) {
    event.preventDefault();
    if (planBusy || !planFormMode) return;
    var map = currentReadyMap();
    if (!map || versionWorkBlocked()) { paintPlanDialog('地图尚未就绪，请稍后重试'); return; }
    try {
      var group = JSON.parse(JSON.stringify(planGroup(map.id)));
      var selected = planActionTarget;
      if (selected && selected.mapId !== map.id) throw new Error('地图已变化，请重开后重试');
      var plan = planApi.planMetadata({ id:planFormMode === 'rename' ? selected.id : newPlanId(), name:planNodes['plan-name'].value, site:planNodes['plan-site'].value });
      if (planFormMode === 'import') {
        if (planApi.planNameTaken(planGroup(planImportPreview.document.map.id),plan.name)) throw new Error('这张地图已有同名方案，请改名后再导入');
        saveImportedPlan(map,plan,planImportPreview); return;
      }
      if (group.items.some(function (item) { return item.id !== plan.id && item.site === plan.site && item.name === plan.name; })) throw new Error('这个点位已有同名方案');
      if (planFormMode === 'new') { changePlan(plan.id,plan); return; }
      if (planFormMode === 'copy') { editPlanContents('copy',plan); return; }
      var renamed = group.items.find(function (item) { return item.id === selected.id; });
      if (!renamed) throw new Error('方案已变化，请重开后重试');
      Object.assign(renamed,plan);
      commitPlanGroup(map.id,group);
      refreshMapTitle(); showPlanForm(null); renderPlans(); paintPlanDialog('方案名称已保存'); focusPlanRow(selected);
    } catch (error) { paintPlanDialog(error.message || '方案未能保存，请重试'); }
  }
  function loadPreferences() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw == null) return { version: 1, currentMap: 'bank', views: {} };
      var saved = JSON.parse(raw);
      if (saved && saved.version === 1 && saved.views && typeof saved.views === 'object' && !Array.isArray(saved.views)) return saved;
    } catch (error) {}
    return null;
  }
  function displayName(map) { return map.nameZh || map.chineseName || map.name || map.id; }
  function loadDrawingPreferences() {
    var saved;
    try { saved = JSON.parse(localStorage.getItem('r6calls.mobile.drawingTools.v1') || '{}'); } catch (error) {}
    return { color: saved && /^#[0-9a-f]{6}$/i.test(saved.color) ? saved.color : '#f04452', width: saved && [2,4,8].indexOf(Number(saved.width)) >= 0 ? Number(saved.width) : 4 };
  }
  function saveDrawingPreferences() { try { localStorage.setItem('r6calls.mobile.drawingTools.v1', JSON.stringify(drawingPreferences)); } catch (error) {} }
  function drawingCall(name, value) { if (engine && typeof engine[name] === 'function') return engine[name](value); }
  var hardwareKeyboard = false, keyboardHintTimer = null, shortcutOpener = null, penTestOpener = null;
  function hideKeyboardHints() {
    if (elements['keyboard-hints']) elements['keyboard-hints'].hidden = true;
    if (keyboardHintTimer) { clearTimeout(keyboardHintTimer); keyboardHintTimer = null; }
  }
  function setKeyboardAvailable(available) {
    hardwareKeyboard = !!available;
    // Presence alone must not occupy the map: the strip only flashes after an
    // actual key press. Disconnecting immediately clears any visible hint.
    if (!hardwareKeyboard) hideKeyboardHints();
  }
  function noteKeyboardActivity() {
    if (!elements['keyboard-hints']) return;
    elements['keyboard-hints'].hidden = false;
    if (keyboardHintTimer) clearTimeout(keyboardHintTimer);
    keyboardHintTimer = setTimeout(hideKeyboardHints, 6000);
  }
  function shortcutTyping(target) {
    if (!target) return false;
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName || '') || target.isContentEditable === true) return true;
    return !!(target.closest && target.closest('[contenteditable]:not([contenteditable="false"]),[role="textbox"],#selected-annotation-note'));
  }
  function visibleModal() {
    return Array.prototype.some.call(document.querySelectorAll('.updates-backdrop,.picker-backdrop,.pen-test-overlay'), function (node) { return !node.hidden; });
  }
  function openShortcut() {
    if (!elements['shortcut-dialog'] || visibleModal()) return;
    shortcutOpener = document.activeElement;
    elements['shortcut-dialog'].hidden = false;
    restoreMapInert();
    if (elements['shortcut-close']) elements['shortcut-close'].focus();
  }
  function closeShortcut() {
    if (elements['shortcut-dialog']) elements['shortcut-dialog'].hidden = true;
    restoreMapInert();
    if (shortcutOpener && shortcutOpener.isConnected && shortcutOpener.focus) shortcutOpener.focus();
    shortcutOpener = null;
  }
  function syncPenModeToggle() {
    if (!engine || typeof engine.isPenModeActive !== 'function') return;
    var active = !!engine.isPenModeActive();
    var button = elements['pen-mode-toggle'];
    if (!button) return;
    setAttr(button, 'aria-pressed', active ? 'true' : 'false');
    setAttr(button, 'aria-label', active ? '当前笔模式：绘画时用笔书写、单指移图，点击切换手模式' : '当前手指操作（手模式）：绘画时手指也可书写、双指移图，点击切换笔模式');
    setProp(button, 'title', active ? '笔模式：用笔画，单指移图；点击切换手模式' : '手模式：手指也可画，双指移图；点击切换笔模式');
    setText(button.querySelector && button.querySelector('.portrait-pen-mode-label'), active ? '笔模式' : '手模式');
  }
  function togglePenMode() {
    if (!engine || typeof engine.setPenMode !== 'function') return;
    var next = engine.isPenModeActive && engine.isPenModeActive() ? 'off' : 'on';
    engine.setPenMode(next);
    if (settingsService && typeof settingsService.setPenMode === 'function') settingsService.setPenMode(next);
    syncPenModeToggle();
  }
  function penBarrelDoubleTap(systemMode) {
    if (!penDiagnosticsEnabled) return false;
    // Compatibility with older hosts is diagnostic only. Unauthenticated OEM
    // broadcasts and persisted legacy preferences must never edit the map.
    penTest.barrel.push({ at: Date.now() - penTest.started, mode: systemMode });
    if (penTest.barrel.length > 20) penTest.barrel.shift();
    return false;
  }
  function stopDrawing() {
    if (engine && engine.getState().drawing && engine.getState().drawing.mode !== 'off') drawingCall('setDrawingMode', 'off');
  }
  function stopAnnotations() { if (annotationUI) annotationUI.stop(); else if (engine && typeof engine.setAnnotationMode === 'function') engine.setAnnotationMode(false); }
  function mapFloors(map) { return map && Array.isArray(map.floors) && map.floors.length ? map.floors : [{ id: 1, label: '全图' }]; }
  function floorName(map, id) {
    var floor = mapFloors(map).find(function (item) { return String(item.id) === String(id); });
    return floor ? String(floor.label || floor.name || floor.id) : String(id == null ? '' : id);
  }
  function normalAngle(value) { value = Number(value) || 0; return (value % 360 + 360) % 360; }
  function restoreMapInert() { elements['map-stage'].inert = !!(switchingMapVersion && switchingMapVersion.token === loadVersion) || visibleModal() || !!(settingsUI && settingsUI.isOpen()); }
  function suspendSettings(name) {
    if (settingsUI && settingsUI.isOpen() && !settingsUI.isSuspended()) { settingsChild = name; settingsUI.suspend(); }
  }
  function resumeSettings(name) {
    if (settingsUI && settingsChild === name && settingsUI.isSuspended()) { settingsChild = null; settingsUI.resume(); }
  }
  function applyGlobalSettings(state) {
    if (engine && typeof engine.setAnnotationGlobalDefaultSizePixels === 'function' && state.iconDefaultPixels !== appliedDefaultPixels) {
      if (engine.setAnnotationGlobalDefaultSizePixels(state.iconDefaultPixels)) appliedDefaultPixels = state.iconDefaultPixels;
    }
    if (layoutUI && state.orientationMode !== appliedOrientation) {
      if (layoutUI.setOrientationMode(state.orientationMode)) appliedOrientation = state.orientationMode;
    }
    // Pen preferences are read from their own accessor so the frozen getState()
    // shape stays untouched. The engine ignores an unchanged policy.
    if (engine && typeof engine.setPenPolicy === 'function' && settingsService && typeof settingsService.getPenSettings === 'function') {
      engine.setPenPolicy(settingsService.getPenSettings());
    }
    if (engine && typeof engine.setPenMode === 'function' && settingsService && typeof settingsService.getPenMode === 'function') {
      engine.setPenMode(settingsService.getPenMode());
    }
  }
  function paneName(index) { return layoutUI ? layoutUI.paneName(index) : index ? '右' : '左'; }
  function layoutName() { return layoutUI && layoutUI.isPortrait() ? 'portrait' : 'landscape'; }
  function refreshMapTitle() {
    if (!currentMap) return;
    var pending = updateState && Array.isArray(updateState.mapUpdates || updateState.updates) ? (updateState.mapUpdates || updateState.updates).length : 0;
    var title = displayName(currentMap), original = currentMap.name || currentMap.id;
    var status = pending ? pending + ' 张地图可更新' : currentMap.downloaded || currentMap.updatedAt ? '已下载' : '已内置';
    if (currentMap.versionSlot === 'previous') status = '上一版底图 · ' + status;
    setText(elements['map-name'], title);
    if (layoutName() === 'portrait') {
      status = currentMap.versionSlot === 'previous' ? '上一版底图' : currentMap.downloaded || currentMap.updatedAt ? '已下载' : '已内置';
    }
    var subtitle = (original === title ? '' : original + ' · ') + status;
    if (currentPlanId() && preferences && viewReady) {
      var plan = activePlan(planGroup(currentMap.id));
      if (plan && plan.id === currentPlanId()) subtitle = plan.site + ' · ' + plan.name;
    }
    setText(elements['map-subtitle'], subtitle);
    var switchButton = elements['map-switch'];
    var label = '当前地图：' + title + '，选择其他地图';
    if (switchButton.getAttribute('aria-label') !== label) switchButton.setAttribute('aria-label', label);
    switchButton.title = title + ' · ' + subtitle;
  }
  function renderUpdateState(state) {
    state = state || {};
    var recovered = updateState && updateState.ready && !updateState.supported && state.ready && state.supported;
    var namesChanged = updateState && (updateState.maps || updateState).mapNamesRevision !== (state.maps || state).mapNamesRevision;
    var mapStatus = state.maps || state, previousMaps = updateState && (updateState.maps || updateState);
    var metadataChanged = previousMaps && mapStatus.metadataRevision !== previousMaps.metadataRevision;
    updateState = state;
    var busy = !!state.busy;
    updatesUI.render(state);
    if ((namesChanged || metadataChanged) && currentMap && mapsById[currentMap.id]) {
      var live = mapsById[currentMap.id];
      currentMap.nameZh = live.nameZh;
      if (metadataChanged && currentMap.revision === live.revision && currentMap.sha256 === live.sha256) Object.assign(currentMap, live);
    }
    refreshMapTitle(); renderMapVersions();
    if (state.phase === 'installing') wasInstalling = true;
    if (wasInstalling && !busy) {
      wasInstalling = false;
      indexMaps();
      if (!elements['map-picker'].hidden) renderMapCards(elements['map-search'].value);
      if (currentMap && Array.isArray(state.lastInstalledIds) && state.lastInstalledIds.indexOf(currentMap.id) >= 0) reloadUpdatedMap(currentMap.id);
    } else if (recovered) {
      indexMaps();
      if (!elements['map-picker'].hidden) renderMapCards(elements['map-search'].value);
      if (currentMap && (currentMap.downloaded || mapVersions && mapVersions.hasVersionRecord(currentMap.id))) reloadUpdatedMap(currentMap.id);
    } else if ((namesChanged || previousMaps && previousMaps.libraryRevision !== mapStatus.libraryRevision) && !elements['map-picker'].hidden) {
      renderMapCards(elements['map-search'].value);
    }
    if (metadataChanged && viewReady && currentMap && (mapStatus.metadataChangedIds || []).includes(currentMap.id)) {
      engine.refreshMapMetadata(currentMap);
      controlKey = drawingPaneKey = drawingUiKey = '';
      renderState(engine.getState());
      if (elements['callout-search'] && !elements['callout-search'].hidden) {
        calloutLocations = engine.getCalloutLocations();
        renderCalloutSearch();
      }
    }
  }
  function openUpdates() {
    updatesUI.open();
  }
  function closeUpdates() {
    updatesUI.close();
  }
  function runUpdateAction(name) {
    return updatesUI.action(name);
  }
  function rememberCurrentView() {
    if (!preferences || !viewReady || !currentMap || backupService && backupService.needsRecovery()) return false;
    var state = engine.getSavedView ? engine.getSavedView() : engine.getState();
    if (state.mapId !== currentMap.id || planGroup(state.mapId).active !== currentPlanId()) return false;
    delete state.markerMode;
    delete state.tacticalLayers;
    delete state.drawing;
    delete state.annotations;
    delete state.sourceGeneration; delete state.canUndoMarkers;
    var planId = currentPlanId();
    if (planId) {
      var group = planGroup(state.mapId), plan = activePlan(group);
      if (!plan || plan.id !== planId) return false;
      plan.view = markerView(state);
      var defaultView = markerView(preferences.views[state.mapId] || { mapId:state.mapId });
      delete state.markerReference; delete state.coordinateSpace;
      Object.assign(state,defaultView);
    }
    preferences.views[state.mapId] = state;
    preferences.currentMap = state.mapId;
    return true;
  }
  function saveState() {
    // An older app had no version index. Its temporary bundled preview must not replace
    // saved floors, markers or camera before the local status identifies the real source.
    if (preserveStartupView) return true;
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (planImportPreview && !planBusy) return true;
    try {
      if (!rememberCurrentView()) return false;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
      saveError = ''; renderSaveStatus(); return true;
    } catch (error) { saveError = '保存失败，红点和视角暂留内存，请重试'; renderSaveStatus(); return false; }
  }
  function renderSaveStatus() {
    var pending = engine && engine.getPendingSaves ? engine.getPendingSaves() : [];
    var scopes = pending.map(function (item) { var map = mapsById[item.mapId]; return (map ? displayName(map) : item.mapId) + (item.floor == null ? '' : ' ' + floorName(map, item.floor)) + ' ' + ({ annotations:'图标', palette:'配色', drawings:'笔迹' }[item.kind] || '标注'); });
    var detail = [saveError, scopes.length ? '部分修改未保存 · ' + scopes.join('、') : ''].filter(Boolean).join('；');
    var message = [saveError, scopes.length ? '部分修改未保存 · ' + scopes.slice(0, 2).join('、') + (scopes.length > 2 ? '，另' + (scopes.length - 2) + '项' : '') : ''].filter(Boolean).join('；');
    var changed = elements['save-status'] && elements['save-status'].hidden !== !message;
    setProp(elements['save-status'], 'hidden', !message); setAttr(elements['save-status'], 'aria-label', detail);
    setText(elements['save-status-text'], message); setProp(elements['save-status-text'], 'title', [detail].concat(pending.map(function (item) { return item.error; })).join('\n'));
    setProp(elements['save-retry'], 'disabled', saveRetryBusy); setText(elements['save-retry'], saveRetryBusy ? '正在重试…' : '重试保存');
    if (changed && layoutUI) layoutUI.render(engine.getState());
  }
  async function retrySaves() {
    if (saveRetryBusy) return;
    saveRetryBusy = true; saveState(); renderSaveStatus();
    try { if (engine && engine.retryPendingSaves) await engine.retryPendingSaves(); }
    catch (error) { /* The persistent status is owned by the failing data, until a successful write. */ }
    finally { saveRetryBusy = false; renderSaveStatus(); }
  }
  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveState, 200);
  }
  function currentReadyMap() {
    if (!engine || pendingMapLoad !== null || switchingMapVersion || preserveStartupView || !viewReady || !elements['map-message'].hidden || !currentMap) return null;
    return engine.getState().mapId === currentMap.id ? currentMap : null;
  }
  function setLoading(busy, message, error) {
    var unavailable = !!busy || !!error;
    elements['map-left'].inert = unavailable;
    elements['map-right'].inert = unavailable;
    elements['compare-button'].disabled = unavailable || !currentMap || mapFloors(currentMap).length < 2;
    ['recenter-map','export-open','rotation-button','layers-button','left-floor','right-floor','swap-floors','view-link',
      'zoom-out','zoom-in','fit-map','rotation-range','rotate-left','rotate-reset','rotate-right','callout-search-open',
      'layer-labels','layer-objectives','layer-details','overlay-drawings','overlay-annotations','overlay-markers'].forEach(function (id) {
      setProp(elements[id], 'disabled', unavailable);
    });
    layerItemInputs.forEach(function (input) { input.disabled = unavailable; });
    Array.prototype.forEach.call(elements['floor-chips'].children, function (button) { button.disabled = unavailable; });
    elements['marker-button'].disabled = !!busy || !!error || !annotationCatalogReady;
    var drawing = engine && engine.getState().drawing;
    elements['drawing-button'].disabled = !!busy || !!error || !engine || typeof engine.setDrawingMode !== 'function' || !drawing || drawing.ready === false && !drawing.error;
    elements['map-message'].hidden = !busy && !error;
    elements['loading-ring'].hidden = !busy;
    elements['retry-map'].hidden = !error;
    elements['message-title'].textContent = error ? '地图暂时无法载入' : message || '正在读取内置地图…';
    elements['message-detail'].textContent = error ? String(message || '请重新载入，或选择其他地图。') : '正在读取手机中的离线地图';
    elements['map-stage'].setAttribute('aria-busy', busy ? 'true' : 'false');
  }
  function dismissGestureHint() {
    if (gestureHintTimer !== null) clearTimeout(gestureHintTimer);
    gestureHintTimer = null;
    if (gestureHintOverlays) gestureHintOverlays.disconnect();
    gestureHintOverlays = null;
    var hint = elements['gesture-hint'];
    hint.hidden = true;
    hint.classList.add('dismissed');
  }
  function showGestureHintOnce() {
    if (gestureHintScheduled) return;
    gestureHintScheduled = true;
    try { if (window.localStorage.getItem(GESTURE_HINT_KEY) === '1') return; } catch (error) {}
    function show() {
      if (!viewReady || document.hidden) return;
      var overlays = document.querySelectorAll ? Array.from(document.querySelectorAll(
        '.floating-panel,#portrait-more-panel,#annotations-panel,.updates-backdrop,.picker-backdrop,.pen-test-overlay'
      )) : [];
      function hasOpenOverlay() { return overlays.some(function (panel) { return !panel.hidden; }); }
      if (hasOpenOverlay()) return;
      try { window.localStorage.setItem(GESTURE_HINT_KEY, '1'); } catch (error) {}
      var hint = elements['gesture-hint'];
      hint.hidden = false;
      hint.classList.remove('dismissed');
      if (window.MutationObserver) {
        gestureHintOverlays = new window.MutationObserver(function () {
          if (hasOpenOverlay()) dismissGestureHint();
        });
        overlays.forEach(function (panel) { gestureHintOverlays.observe(panel, { attributes:true, attributeFilter:['hidden'] }); });
      }
      gestureHintTimer = setTimeout(function () {
        hint.classList.add('dismissed');
        gestureHintTimer = setTimeout(dismissGestureHint, 300);
      }, 3000);
    }
    if (window.MobileStartup && window.MobileStartup.whenReady) window.MobileStartup.whenReady(show);
    else show();
  }
  function closePanels(keepAnnotations) {
    if (palette) {
      if (activePanel === 'drawing-palette' && palette.contains(document.activeElement)) paletteButton.focus();
      palette.hidden = true;
      paletteButton.setAttribute('aria-expanded', 'false');
    }
    if (layoutUI) layoutUI.handleBack();
    if (annotationUI && !keepAnnotations) annotationUI.closePanel();
    activePanel = null;
    elements['rotation-panel'].hidden = true;
    elements['layers-panel'].hidden = true;
    closeCalloutSearch();
    elements['rotation-button'].setAttribute('aria-expanded', 'false');
    elements['layers-button'].setAttribute('aria-expanded', 'false');
  }
  function togglePanel(name) {
    if (backupService && backupService.needsRecovery()) return;
    var show = activePanel !== name;
    closePanels();
    if (show) {
      activePanel = name;
      elements[name + '-panel'].hidden = false;
      elements[name + '-button'].setAttribute('aria-expanded', 'true');
    }
  }
  function closeCalloutSearch() {
    if (!elements['callout-search'] || elements['callout-search'].hidden) return;
    clearTimeout(calloutCompositionTimer);
    calloutCompositionTimer = null;
    calloutComposing = false;
    elements['callout-search'].hidden = true;
    elements['callout-search-open'].setAttribute('aria-expanded', 'false');
    elements['callout-query'].value = '';
    elements['callout-results'].textContent = '';
    calloutLocations = [];
    renderedCalloutLocations = null;
  }
  function calloutFloorQuery(query, normalize) {
    var prefix = /^(b[1-9]\d?|[1-9]\d?(?:f|楼|层)|地下[1-9]\d?层)(?:\s*[:：]\s*|\s+)(.+)$/.exec(query);
    if (!prefix) return null;
    var label = prefix[1].replace(/^地下(\d+)层$/, 'b$1').replace(/^(\d+)[楼层]$/, '$1f');
    var floor = mapFloors(currentMap).find(function (item) {
      return normalize(item.label || item.name || '') === label;
    });
    return floor ? { id: floor.id, term: prefix[2] } : null;
  }
  function renderCalloutSearch() {
    var normalize = window.MobileMapCallouts.normalizedName;
    var query = normalize(elements['callout-query'].value), results = elements['callout-results'], status = elements['callout-search-status'];
    if (query === renderedCalloutQuery && calloutLocations === renderedCalloutLocations) return;
    renderedCalloutQuery = query;
    renderedCalloutLocations = calloutLocations;
    results.textContent = '';
    results.scrollTop = 0;
    if (!calloutLocations.length) { status.textContent = '当前地图没有可定位的报点'; return; }
    if (!query) { status.textContent = ''; return; }
    var floorQuery = calloutFloorQuery(query, normalize);
    if (floorQuery) query = floorQuery.term;
    var matches = [], state = engine.getState();
    var qualifier = /^(?:出生点\s*|spawn(?:\s+|$))(.*)$|^(.*?)(?:\s*出生点|\s+spawn)$/.exec(query);
    var term = qualifier ? (qualifier[1] || qualifier[2] || '').trim() : query;
    calloutLocations.forEach(function (row, sourceIndex) {
      if (floorQuery && (row.shared || String(row.floor) !== String(floorQuery.id))) return;
      if (qualifier && row.group !== 'spawns') return;
      var terms = [normalize(row.translation), normalize(row.name)];
      if (term && !terms.some(function (name) { return name.includes(term); })) return;
      var score = !term || terms.includes(term) ? 0 : terms.some(function (name) { return name.startsWith(term); }) ? 1 : 2;
      var paneRank = row.shared || row.floor === state.leftFloor ? 0 : state.split && row.floor === state.rightFloor ? 1 : 2;
      matches.push({ row: row, score: score, paneRank: paneRank, sourceIndex: sourceIndex });
    });
    matches.sort(function (a, b) {
      return a.score - b.score || a.paneRank - b.paneRank || a.row.floor - b.row.floor || a.sourceIndex - b.sourceIndex;
    });
    if (!matches.length) { status.textContent = '没有匹配的报点'; return; }
    function resultButton(match) {
      var row = match.row, button = document.createElement('button'), name = document.createElement('span'), detail = document.createElement('small');
      button.type = 'button';
      name.textContent = row.translation;
      detail.textContent = (row.shared ? '全图' : floorName(currentMap, row.floor)) + (row.group === 'spawns' ? ' · 出生点' : row.shared ? ' · 报点' : '')
        + (row.translation !== row.name ? ' · ' + row.name : '') + (row.count > 1 ? ' · ' + (row.occurrence + 1) : '');
      button.append(name, detail);
      button.addEventListener('click', function () {
        var state = engine.getState();
        if (state.markerMode || state.drawing && state.drawing.mode !== 'off' || state.annotations && state.annotations.mode !== 'off') {
          status.textContent = '请先完成当前编辑，再定位报点';
          return;
        }
        elements['callout-query'].blur();
        if (!engine.locateCallout(row)) { status.textContent = '无法定位此报点，请重开搜索'; return; }
        closePanels();
        elements['callout-search-open'].focus({ preventScroll: true });
      });
      return button;
    }
    var shown = 0, pageSize = 30, more = null;
    function appendPage(advanceFocus) {
      var page = document.createDocumentFragment(), end = Math.min(shown + pageSize, matches.length);
      for (; shown < end; shown++) page.appendChild(resultButton(matches[shown]));
      var firstNew = page.firstElementChild;
      results.insertBefore(page, more);
      if (shown === matches.length && more) more.remove();
      status.textContent = '共 ' + matches.length + ' 个位置' + (shown < matches.length ? '，已显示 ' + shown + ' 个' : '');
      if (advanceFocus && firstNew) firstNew.focus();
    }
    if (matches.length > pageSize) {
      more = document.createElement('button');
      more.type = 'button'; more.textContent = '查看更多位置';
      more.addEventListener('click', function () { if (more.parentElement === results) appendPage(true); });
      results.appendChild(more);
    }
    appendPage(false);
  }
  function setControlsHidden(hidden) {
    closePanels();
    if (hidden) stopDrawing();
    if (hidden) stopAnnotations();
    if (hidden && engine && engine.setMarkerMode) engine.setMarkerMode(false);
    controlsHidden = !!hidden;
    // `.controls-hidden .map-stage{inset:0}` changes the real pane size, and the
    // engine caches pane geometry between measurements. The class change must
    // therefore happen inside the public layout transaction: relying on a resize
    // notification would leave the cached scale behind on any WebView that does
    // not deliver one. A null token (engine not ready or already destroyed) keeps
    // the historical behaviour unchanged.
    var layoutToken = engine && engine.beginLayoutChange ? engine.beginLayoutChange() : null;
    elements.app.classList.toggle('controls-hidden', controlsHidden);
    elements['reveal-controls'].hidden = !controlsHidden;
    if (layoutToken && engine && engine.endLayoutChange) engine.endLayoutChange(layoutToken);
  }
  function openPicker() {
    if (centerUI) centerUI.cancel();
    if (!(currentMap && mapVersions && mapVersions.hasVersionRecord(currentMap.id) && mapDraftPending())) {
      closePanels(); stopDrawing(); stopAnnotations();
      if (engine && engine.setMarkerMode) engine.setMarkerMode(false);
    }
    elements['map-picker'].hidden = false;
    elements['map-switch'].setAttribute('aria-expanded', 'true');
    elements['map-stage'].inert = true;
    renderMapCards(elements['map-search'].value);
  }
  function closePicker() {
    elements['map-picker'].hidden = true;
    elements['map-switch'].setAttribute('aria-expanded', 'false');
    restoreMapInert();
    elements['map-search'].blur();
  }
  function openHelp() {
    suspendSettings('help');
    elements['help-dialog'].hidden = false;
    elements['map-picker'].inert = true;
    elements['map-stage'].inert = true;
    if (elements['help-close'].focus) elements['help-close'].focus();
  }
  function closeHelp() {
    if (taskGuide) taskGuide.close(false);
    elements['help-dialog'].hidden = true;
    elements['map-picker'].inert = false;
    resumeSettings('help'); restoreMapInert();
    if (elements['help-open'].focus) elements['help-open'].focus();
  }
  function renderMapCards(search) {
    var query = String(search || '').trim().toLowerCase();
    var visible = mapLibrary ? mapLibrary.select(maps,{ query:query, filter:mapFilter }) : maps.filter(function (map) { return [map.id, map.name, displayName(map)].join(' ').toLowerCase().indexOf(query) !== -1; });
    elements['map-grid'].textContent = '';
    visible.forEach(function (map) {
      var button = document.createElement('button');
      button.type = 'button'; button.className = 'map-card';
      var selected = !!currentMap && currentMap.id === map.id;
      button.setAttribute('aria-pressed', String(selected));
      button.setAttribute('aria-label', displayName(map) + (selected ? '，当前地图' : '，打开地图'));
      var image = document.createElement('img');
      var packagedCover = 'img/thumbnails/' + encodeURIComponent(map.id) + '.webp';
      image.src = map.coverUrl || packagedCover; image.alt = ''; image.loading = 'lazy';
      image.addEventListener('error', function () { if (image.getAttribute('src') !== packagedCover) { image.src = packagedCover; return; } image.hidden = true; button.classList.add('map-card-placeholder'); });
      var copy = document.createElement('span'); copy.className = 'map-card-copy';
      var title = document.createElement('strong'); title.textContent = displayName(map);
      copy.appendChild(title);
      var original = map.name || map.id;
      if (original !== title.textContent) {
        var subtitle = document.createElement('span'); subtitle.textContent = original; copy.appendChild(subtitle);
      }
      button.appendChild(image); button.appendChild(copy);
      if (selected) { var badge = document.createElement('span'); badge.className = 'map-card-current'; badge.textContent = '当前'; button.appendChild(badge); }
      var availability = document.createElement('span'); availability.className = 'map-card-availability';
      var pendingUpdate = updateState && (updateState.mapUpdates || updateState.updates || []).some(function (item) { return item.id === map.id; });
      var downloaded = !!(map.downloaded || map.updatedAt);
      availability.classList.toggle('is-downloaded', downloaded);
      var availabilityNotes = [];
      if (map.versionSlot === 'previous') availabilityNotes.push('上一版底图');
      else if (downloaded) availabilityNotes.push('已下载');
      if (pendingUpdate) availabilityNotes.push('可更新');
      if (availabilityNotes.length) {
        availability.textContent = availabilityNotes.join(' · '); button.appendChild(availability);
      }
      button.addEventListener('click', function () {
        var alreadyLoaded = currentMap && currentMap.id === map.id && engine && engine.getState().mapId === map.id && elements['map-message'].hidden;
        closePicker();
        if (!alreadyLoaded) loadMap(map.id);
        else if (mapVersions && mapVersions.hasVersionRecord(map.id)) {
          var generation = loadVersion;
          mapVersions.getVersions(map.id).then(function (pair) {
            if (generation === loadVersion && pair && !mapVersions.sameVersion(currentMap, pair.selected)) reloadUpdatedMap(map.id);
          }).catch(function () { if (generation === loadVersion && noticeUI) noticeUI.show('底图版本暂时无法读取，当前地图仍可使用'); });
        }
      });
      if (mapLibrary) {
        var wrap = document.createElement('div'); wrap.className = 'map-card-wrap'; wrap.appendChild(button);
        var favorite = document.createElement('button'), favored = mapLibrary.getState().favorites.indexOf(map.id) >= 0;
        favorite.type = 'button'; favorite.className = 'map-favorite-button'; favorite.textContent = favored ? '★' : '☆';
        favorite.setAttribute('data-map-id',map.id); favorite.setAttribute('aria-pressed',String(favored)); favorite.setAttribute('aria-label',(favored ? '取消收藏' : '收藏') + displayName(map));
        favorite.addEventListener('click',function () {
          var saved = mapLibrary.toggleFavorite(map.id); renderMapCards(elements['map-search'].value);
          if (!saved && noticeUI) noticeUI.show(mapLibrary.getState().error || '收藏未能保存，请重试');
          var replacement = Array.prototype.find.call(elements['map-grid'].querySelectorAll('.map-favorite-button'),function (item) { return item.getAttribute('data-map-id') === map.id; });
          var selection = replacement || document.querySelector('[data-map-filter][aria-pressed="true"]');
          if (selection) selection.focus({preventScroll:true});
        });
        wrap.appendChild(favorite); elements['map-grid'].appendChild(wrap);
      } else elements['map-grid'].appendChild(button);
    });
    elements['map-grid'].hidden = !visible.length;
    elements['empty-search'].hidden = !!visible.length;
    if (mapLibrary) {
      var libraryState = mapLibrary.getState(), libraryStatus = document.getElementById('map-library-status');
      var filters = document.getElementById('map-library-filters');
      if (filters) filters.setAttribute('data-selection', mapFilter);
      Array.prototype.forEach.call(document.querySelectorAll('[data-map-filter]'),function (button) { button.setAttribute('aria-pressed',String(button.getAttribute('data-map-filter') === mapFilter)); });
      if (libraryStatus) libraryStatus.textContent = libraryState.error;
      if (!visible.length) {
        var emptyMessage = '没有找到地图，可试中文、拼音或英文缩写。';
        if (mapFilter !== 'all' && query) emptyMessage = '当前筛选没有匹配地图。';
        else if (mapFilter === 'favorites') emptyMessage = '还没有收藏，切到“全部”点星标添加。';
        else if (mapFilter === 'recent') emptyMessage = '成功打开地图后，会在这里出现。';
        else if (mapFilter !== 'all') emptyMessage = '当前图池没有可离线查看的地图。';
        elements['empty-search'].textContent = emptyMessage;
      }
    }
    var searchAll = document.getElementById('map-search-all');
    if (searchAll) searchAll.hidden = !!visible.length || !query || mapFilter === 'all';
    elements['picker-count'].textContent = (visible.length !== maps.length ? visible.length + ' / ' : '') + maps.length + ' 张离线地图';
  }
  var compass = document.getElementById('map-compass'), compassSource = null;
  function refreshCompass() {
    if (!compass || typeof compass.getBBox !== 'function') return;
    var source = layoutName() === 'landscape' && elements['map-left'].firstElementChild;
    if (source === compassSource) return;
    compassSource = source;
    elements.app.classList.remove('has-map-compass');
    compass.textContent = '';
    var legend = source && source.querySelector('g[id$="-bg-cmp"]');
    if (!legend || !legend.children.length) return;
    var parts = Array.from(legend.children);
    if (!parts.every(function (part) { return part.id && /^(?:path|image|text|g|use)$/.test(part.localName); })) return;
    // Reference the live SVG legend. Its text, artwork and authored orientation
    // can differ per map. An unfamiliar legend keeps its original position.
    var art = document.createElementNS(compass.namespaceURI, 'g');
    var transforms = [];
    for (var group = legend; group && group !== source; group = group.parentNode) {
      if (group.hasAttribute('transform')) transforms.unshift(group.getAttribute('transform'));
    }
    var content = document.createElementNS(compass.namespaceURI, 'g');
    content.setAttribute('transform', transforms.join(' '));
    parts.forEach(function (part) {
      var ref = document.createElementNS(compass.namespaceURI, 'use');
      ref.setAttribute('href', '#' + part.id);
      content.appendChild(ref);
    });
    art.appendChild(content); compass.appendChild(art);
    var box;
    try { box = art.getBBox(); }
    catch (unavailable) { return; } // Keep the original legend if this WebView cannot measure it.

    if (box.width > 0 && box.height > 0) {
      compass.setAttribute('viewBox', [box.x, box.y, box.width, box.height].join(' '));
      elements.app.classList.add('has-map-compass');
    }
  }
  var floorChips = [], floorChipMap = "", floorMarkup = null;
  function rebuildFloorControls(state) {
    var floors = mapFloors(currentMap), track = elements['floor-chips'];
    var previous = floorChipMap === state.mapId && track.querySelector && track.querySelector('.floor-chip[aria-pressed="true"]');
    var focused = track.contains && track.contains(document.activeElement);
    var previousBox = previous && previous.getAttribute('data-floor') !== String(state.leftFloor) ? previous.getBoundingClientRect() : null;
    var current;
    floorChipMap = state.mapId;
    floorChips = [];
    if (track.removeAttribute) track.removeAttribute('data-sliding');
    track.textContent = '';
    elements['left-floor'].textContent = '';
    elements['right-floor'].textContent = '';
    floors.forEach(function (floor) {
      var chip = document.createElement('button'); chip.type = 'button'; chip.className = 'floor-chip'; chip.textContent = String(floor.label || floor.name || floor.id);
      chip.setAttribute('data-floor', String(floor.id));
      var selected = String(state.leftFloor) === chip.getAttribute('data-floor');
      chip.setAttribute('aria-pressed', String(selected));
      if (selected) current = chip;
      chip.disabled = !elements['map-message'].hidden;
      chip.addEventListener('click', withEngine(function (state) { engine.setFloors(floor.id, state.rightFloor); }));
      track.appendChild(chip);
      floorChips.push(chip);
      ['left-floor','right-floor'].forEach(function (id) { var option = document.createElement('option'); option.value = String(floor.id); option.textContent = String(floor.label || floor.name || floor.id); elements[id].appendChild(option); });
    });
    elements['left-floor'].value = String(state.leftFloor);
    elements['right-floor'].value = String(state.rightFloor);
    setText(elements['left-floor-value'], floorName(currentMap, state.leftFloor));
    setText(elements['right-floor-value'], floorName(currentMap, state.rightFloor));
    if (!current || track.hidden || !track.getBoundingClientRect) return;
    if (focused) current.focus({ preventScroll: true });
    var clip = track.getBoundingClientRect(), box = current.getBoundingClientRect();
    if (box.left < clip.left) track.scrollLeft += box.left - clip.left;
    else if (box.right > clip.right) track.scrollLeft += box.right - clip.right;
    if (!previousBox || !previousBox.width || !box.width || window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var indicator = document.createElement('span');
    if (!indicator.animate) return;
    indicator.className = 'floor-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    current.appendChild(indicator);
    track.setAttribute('data-sliding', '');
    box = current.getBoundingClientRect();
    var offset = previousBox.left + previousBox.width / 2 - box.left - box.width / 2;
    var animation = indicator.animate([
      { transform: 'translateX(' + offset + 'px) scaleX(' + previousBox.width / box.width + ')' },
      { transform: 'translateX(0) scaleX(1.035)', offset: .76 },
      { transform: 'none' }
    ], { duration:230, easing:'cubic-bezier(.22,1,.36,1)' });
    animation.onfinish = function () {
      if (indicator.isConnected) { indicator.remove(); if (track.removeAttribute) track.removeAttribute('data-sliding'); }
    };
  }
  function paintFloorMarkup(markup) {
    floorChips.forEach(function (chip) {
      var present = markup.ink.get(chip.getAttribute('data-floor')) || markup.icons.get(chip.getAttribute('data-floor'));
      var label = chip.textContent;
      setAttr(chip,'data-has-markup',present ? 'true' : 'false');
      setAttr(chip,'aria-label',present ? label + '，有标注' : label);
    });
  }
  function updateFloorMarkup(state, controlsRebuilt) {
    if (!engine.getFloorMarkup) return;
    var key = state.mapId + '|' + state.sourceGeneration;
    if (!floorMarkup || floorMarkup.key !== key) {
      var markup = floorMarkup = { key:key, ink:new Map(), icons:new Map() };
      mapFloors(currentMap).forEach(function (floor) {
        var floorId = String(floor.id);
        engine.getFloorMarkup(state.mapId, Number(floor.id)).then(function (content) {
          if (markup !== floorMarkup) return;
          if (!markup.ink.has(floorId)) markup.ink.set(floorId, content[0]);
          if (!markup.icons.has(floorId)) markup.icons.set(floorId, content[1]);
          paintFloorMarkup(markup);
        });
      });
    }
    var drawing = state.drawing, icons = state.annotations;
    var inkFloor = String(drawing && state.split && Number(drawing.pane) === 1 ? state.rightFloor : state.leftFloor);
    var iconFloor = String(icons && state.split && Number(icons.pane) === 1 ? state.rightFloor : state.leftFloor);
    var changed = controlsRebuilt;
    if (drawing && drawing.ready && !(state.split && state.leftFloor === state.rightFloor && Number(drawing.pane) === 1) &&
        floorMarkup.ink.get(inkFloor) !== (drawing.count > 0)) {
      floorMarkup.ink.set(inkFloor, drawing.count > 0); changed = true;
    }
    if (icons && icons.ready && floorMarkup.icons.get(iconFloor) !== (icons.count > 0)) {
      floorMarkup.icons.set(iconFloor, icons.count > 0); changed = true;
    }
    if (changed) paintFloorMarkup(floorMarkup);
  }
  function renderState(state) {
    syncPenModeToggle();
    if (!state || !currentMap || state.mapId !== currentMap.id) return;
    if (clearFeedback) clearFeedback.observe();
    if (taskGuide) taskGuide.render();
    if (centerUI) centerUI.render(state);
    var markerCount = Array.isArray(state.markers) ? state.markers.length : 0;
    var marking = !!state.markerMode;
    var capacity = engine.getMarkerCapacity ? engine.getMarkerCapacity() : { limit:200, remaining:Math.max(0,200-markerCount) };
    var markerKey = [state.mapId,state.sourceGeneration,markerCount,marking,!!state.canUndoMarkers,capacity.limit,capacity.remaining,!!annotationUI].join('|');
    if (markerKey !== markerUiKey) {
      markerUiKey = markerKey;
      var redCounter = elements['marker-count'].querySelector && elements['marker-count'].querySelector('#annotation-red-count');
      setText(redCounter || elements['marker-count'], markerCount);
      setText(elements['marker-summary'], markerCount + '/' + capacity.limit + (capacity.remaining <= 20 ? ' · 剩余' + capacity.remaining + '个' : ''));
      setText(elements['marker-hint'], capacity.remaining === 0 ? '红点已达上限；点旧红点删除，或先备份再清空' : capacity.remaining <= 20 ? '还可添加' + capacity.remaining + '个红点；点旧红点可删除' : '点空白添加红点，点已有红点删除；双视图同步');
      // The annotation controller owns the combined icon/red-point label.
      if (!annotationUI) {
        setAttr(elements['marker-button'], 'aria-pressed', marking);
        setAttr(elements['marker-button'], 'aria-label', (marking ? '关闭' : '开启') + '红点标记，当前 ' + markerCount + ' 个');
        setProp(elements['marker-button'], 'title', marking ? '点地图添加，点红点删除；左右视图同步' : '开启红点标记编辑');
      }
      setProp(elements['marker-clear'], 'disabled', markerCount === 0);
      setProp(elements['marker-undo'], 'disabled', !state.canUndoMarkers);
      setProp(elements['marker-tools'], 'hidden', !marking); setProp(elements['marker-hint'], 'hidden', !marking);
      if (elements.app.classList.contains('marker-editing') !== marking) elements.app.classList.toggle('marker-editing', marking);
    }
    var angle = normalAngle(state.activeAngle === undefined ? state.angle : state.activeAngle), rounded = Math.round(angle) % 360;
    if (rounded !== lastAngle) {
      lastAngle = rounded;
      elements['angle-label'].textContent = rounded + '°'; elements['rotation-value'].textContent = rounded + '°';
      elements['rotation-range'].value = String(angle > 180 ? angle - 360 : angle);
    }
    var layerState = state.layers || { labels: true, objectives: true, details: true };
    var filterKey = JSON.stringify(layerState);
    if (filterKey !== layerFilterKey) {
      layerFilterKey = filterKey;
      layerItemInputs.forEach(function (input) {
        var type = input.dataset.layerItem, value = layerState['item-' + type];
        var selected = typeof value === 'boolean' ? value : type !== 'sec' && type !== 'hst';
        setProp(input, 'checked', layerState[input.dataset.group] !== false && selected);
      });
    }
    if (state.tacticalLayers) tacticalLayerNames.forEach(function (name) {
      setProp(elements['overlay-' + name], 'checked', state.tacticalLayers[name]);
    });
    if (elements['view-link']) {
      var linked = String(state.viewLinked !== false);
      if (elements['view-link'].getAttribute('aria-pressed') !== linked) elements['view-link'].setAttribute('aria-pressed', linked);
    }
    ['left-pane','right-pane'].forEach(function (id, index) {
      var current = String(!!state.split && (state.activePane || 0) === index), pane = elements[id];
      if (pane.getAttribute('aria-current') !== current) pane.setAttribute('aria-current', current);
    });
    var key = [state.mapId,state.leftFloor,state.rightFloor,!!state.split,!!layerState.labels,!!layerState.objectives,!!layerState.details,layoutName()].join('|');
    var controlsRebuilt = key !== controlKey;
    if (controlsRebuilt) {
      controlKey = key;
      elements['right-pane'].hidden = !state.split;
      elements['map-stage'].classList.toggle('split', !!state.split);
      elements['floor-chips'].hidden = !!state.split;
      elements['compare-floors'].hidden = !state.split;
      elements['compare-button'].setAttribute('aria-pressed', String(!!state.split));
      elements['compare-button'].disabled = !elements['map-message'].hidden || mapFloors(currentMap).length < 2;
      elements['compare-button'].title = mapFloors(currentMap).length < 2 ? '此地图为单层全图' : paneName(0) + paneName(1) + '显示不同楼层';
      var sameInkFloor = !!state.split && Number(state.leftFloor) === Number(state.rightFloor);
      elements['left-badge'].textContent = (state.split ? paneName(0) + ' · ' : '') + floorName(currentMap, state.leftFloor) + (sameInkFloor ? ' · 笔迹留存' : '');
      elements['right-badge'].textContent = paneName(1) + ' · ' + floorName(currentMap, state.rightFloor) + (sameInkFloor ? ' · 笔迹临时' : '');
      elements['left-badge'].setAttribute('data-ink-role', sameInkFloor ? 'source' : '');
      elements['right-badge'].setAttribute('data-ink-role', sameInkFloor ? 'temporary' : '');
      elements['left-badge'].title = sameInkFloor ? '同层两窗笔迹分别编辑；此窗是保存与导出的来源。交换可改变留存版本。' : '';
      elements['right-badge'].title = sameInkFloor ? '此窗不同的笔迹仅本次查看保留；先交换到左侧／上方可留存。图标与红点仍同步。' : '';
      ['labels','objectives','details'].forEach(function (name) { elements['layer-' + name].checked = layerState[name] !== false; });
      rebuildFloorControls(state);
    }
    refreshCompass();
    if (compass && compassSource && compass.style) {
      var compassAngle = 'rotate(' + angle + 'deg)';
      if (compass.style.transform !== compassAngle) compass.style.transform = compassAngle;
    }
    updateFloorMarkup(state, controlsRebuilt);
    renderDrawingState(state);
    if (annotationUI) annotationUI.render(state);
    renderSaveStatus();
    if (layoutUI) layoutUI.render(state);
    scheduleSave();
  }
  function renderDrawingState(state) {
    var drawing = state.drawing || {}, available = engine && typeof engine.setDrawingMode === 'function' && !!state.drawing && drawing.ready !== false;
    var active = !!available && (drawing.mode === 'pen' || drawing.mode === 'eraser');
    var recoverable = !!drawing.error && engine && typeof engine.setDrawingMode === 'function';
    var blocked = !elements['map-message'].hidden || !!(backupService && backupService.needsRecovery());
    var annotationEditing = !!(state.annotations && state.annotations.mode && state.annotations.mode !== 'off');
    var uiKey = JSON.stringify([controlKey,state.sourceGeneration,!!state.markerMode,annotationEditing,drawing.mode,drawing.ready,drawing.error,drawing.pane,drawing.color,drawing.width,drawing.shape,drawing.shapePending,drawing.shapeHint,drawing.canUndo,drawing.canRedo,drawing.count,blocked]);
    if (uiKey === drawingUiKey) return;
    drawingUiKey = uiKey;
    elements['drawing-button'].disabled = !available && !recoverable || blocked;
    elements['drawing-button'].setAttribute('aria-pressed', String(active));
    elements['drawing-button'].title = recoverable ? drawing.error + ' · 点击重试' : active ? '退出画笔' : '画笔';
    if (elements['drawing-retry']) { elements['drawing-retry'].hidden = !recoverable; elements['drawing-retry'].title = drawing.error || ''; }
    var openingToolbar = active && elements['drawing-toolbar'].hidden;
    elements['drawing-toolbar'].hidden = !active;
    if (openingToolbar && elements['drawing-tools-scroll']) elements['drawing-tools-scroll'].scrollLeft = 0;
    if (!active && activePanel === 'drawing-palette') closePanels(true);
    elements['floor-chips'].hidden = active || !!state.split || !!state.markerMode;
    elements['compare-floors'].hidden = active || !state.split || !!state.markerMode;
    elements['view-actions'].hidden = active || !!state.markerMode;
    elements['drawing-priority-badge'].hidden = !(state.split && Number(state.leftFloor) === Number(state.rightFloor));
    elements.app.classList.toggle('drawing-editing', active);
    var paneKey = [state.mapId, state.leftFloor, state.rightFloor, !!state.split, layoutName()].join('|');
    if (paneKey !== drawingPaneKey) {
      drawingPaneKey = paneKey;
      elements['drawing-pane'].textContent = '';
      [0,1].forEach(function (side) {
        if (side && !state.split) return;
        var option = document.createElement('option'); option.value = String(side);
        option.textContent = paneName(side) + ' · ' + floorName(currentMap, side ? state.rightFloor : state.leftFloor);
        elements['drawing-pane'].appendChild(option);
      });
    }
    var side = state.split && Number(drawing.pane) === 1 ? 1 : 0;
    elements['drawing-pane'].value = String(side);
    elements['drawing-color'].value = /^#[0-9a-f]{6}$/i.test(drawing.color) ? drawing.color : drawingPreferences.color;
    if (paletteButton) paletteButton.setAttribute('style', '--ink-color:' + elements['drawing-color'].value);
    swatches.forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.dataset.inkColor === elements['drawing-color'].value.toLowerCase()));
    });
    elements['drawing-width'].value = String([2,4,8].indexOf(Number(drawing.width)) >= 0 ? Number(drawing.width) : drawingPreferences.width);
    elements['drawing-shape'].value = drawing.shape || 'freehand';
    elements['drawing-shape-cancel'].hidden = !drawing.shapePending;
    elements['drawing-pen'].setAttribute('aria-pressed', String(drawing.mode === 'pen'));
    elements['drawing-eraser'].setAttribute('aria-pressed', String(drawing.mode === 'eraser'));
    elements['drawing-undo'].disabled = !drawing.canUndo;
    elements['drawing-redo'].disabled = !drawing.canRedo;
    elements['drawing-clear'].disabled = !drawing.count;
    var drawingFloor = (state.split ? paneName(side) + ' · ' : '') + floorName(currentMap, side ? state.rightFloor : state.leftFloor);
    elements['drawing-status'].textContent = drawingFloor + ' · ' + (drawing.error ? String(drawing.error) : Math.max(0, Number(drawing.count) || 0) + ' 笔 · 双指移动地图');
    if (!drawing.error && drawing.mode === 'pen' && drawing.shapeHint) elements['drawing-status'].textContent = drawing.shapeHint;
    elements['drawing-status'].title = elements['drawing-status'].textContent;
    elements['drawing-status'].classList.toggle('has-error', !!drawing.error);
  }
  function loadMap(id) {
    if (!engine || planBusy) return Promise.resolve();
    var version = ++loadVersion;
    pendingMapLoad = version;
    return loadMapForVersion(id, version).finally(function () {
      if (pendingMapLoad === version) pendingMapLoad = null;
    });
  }
  async function loadMapForVersion(id, version) {
    failedMapId = null;
    if (backupService && !backupRecovered) {
      setLoading(true, '正在检查本地战术资料…');
      try {
        if (!backupRecovery) backupRecovery = backupService.recover().catch(function (error) { backupRecovery = null; throw error; });
        await backupRecovery;
        backupRecovered = true;
        if (version !== loadVersion) return;
      } catch (error) {
        if (version !== loadVersion) return;
        failedMapId = id || null;
        setLoading(false, error.message || '资料恢复尚未完成，请重试并保留应用数据', true);
        restoreMapInert();
        return;
      }
    }
    if (!preferences) {
      preferences = loadPreferences();
      if (!preferences) {
        failedMapId = id || null;
        setLoading(false, '暂时无法读取已保存的红点和视角，请点“重新载入”重试。原记录已保留。', true);
        return;
      }
    }
    if (!id) requestedMap = preferences.currentMap;
    var wanted = id || requestedMap;
    if (mapVersions && mapVersions.hasVersionRecord(wanted) && !mapVersions.getState().ready) {
      await mapVersions.initialize(); indexMaps();
      if (version !== loadVersion) return;
    }
    if (mapVersions && mapVersions.hasVersionRecord(wanted) && !mapsById[wanted]) {
      try {
        await mapVersions.ensureVersionCatalog([wanted]); indexMaps();
        if (!mapsById[wanted]) throw new Error('暂时无法读取所选地图');
      } catch (error) {
        if (version === loadVersion) { failedMapId = wanted; setLoading(false, error.message, true); }
        return;
      }
      if (version !== loadVersion) return;
    }
    var map = id ? mapsById[id] : mapsById[requestedMap] || mapsById.bank || maps[0];
    // During initial discovery the local catalog may publish a historical choice while an APK read is in flight.
    if (map && mapVersions && !mapVersions.getState().ready) map = Object.assign({}, map);
    if (!map) return;
    closeCalloutSearch();
    stopDrawing();
    stopAnnotations();
    if (engine.setMarkerMode) engine.setMarkerMode(false);
    saveState();
    var group, saved;
    try {
      group = planGroup(map.id);
      saved = savedPlanView(map.id,group);
    } catch (error) { failedMapId = map.id; setLoading(false,error.message,true); return; }
    viewReady = false; currentMap = Object.assign({}, map); controlKey = ''; lastAngle = null;
    versionMessage = ''; renderMapVersions();
    if (calloutEditor) calloutEditor.setReady(false);
    refreshMapTitle();
    setLoading(true, '正在读取' + displayName(map) + '…');
    try {
      var exact = mapVersions && mapVersions.hasVersionRecord(map.id) ? await mapVersions.prepareMap(map.id) : null;
      if (version !== loadVersion) return;
      var prepared = exact ? await engine.prepareMapVersion(exact) : null;
      if (version !== loadVersion) return;
      if (exact) { map = exact.meta; currentMap = map; }
      var loaded = await engine.loadMap(map, saved, prepared, group.active);
      if (version !== loadVersion || loaded === null) return;
      var settings = window.NativeAppSettings;
      if (settings && typeof settings.getMapLayers === 'function') {
        var storedLayers;
        try { storedLayers = JSON.parse(settings.getMapLayers(map.id) || 'null'); }
        catch (invalid) { if (noticeUI) noticeUI.show('已使用地图视图中的图层设置'); }
        if (storedLayers && typeof storedLayers === 'object') engine.setLayers(storedLayers);
      }
      viewReady = true;
      if (!exact) currentMap = Object.assign({}, map);
      refreshMapTitle(); renderMapVersions();
      if (calloutEditor) calloutEditor.setReady(true);
      renderState(engine.getState());
      setLoading(false);
      if (mapLibrary) { mapLibrary.visit(map.id); if (!elements['map-picker'].hidden) renderMapCards(elements['map-search'].value); }
      restoreMapInert();
      saveState();
      showGestureHintOnce();
    } catch (error) { if (version === loadVersion) { failedMapId = map.id; setLoading(false, error && error.message || String(error), true); } }
  }
  function on(id, type, handler) { elements[id].addEventListener(type, handler); }
  /* ---------------------------------------------------------- pen diagnostics
     Records what the device actually reports so a tester can copy one block
     back. Deliberately passive: it never preventsDefault and never feeds the
     drawing pipeline, so enabling it cannot change what is being measured. */
  var penTest = { started: Date.now(), events: [], counts: {}, pressure: { min: Infinity, max: 0, over: 0 }, area: { pen: 0, touch: 0 }, buttons: {}, barrel: [], barrelStatus: [], coalescedMax: 0, cancels: 0, leaves: 0, lastMove: 0, boot: { map: null, ready: null } };
  var penTestReturnToSettings = false, penDiagnosticsEnabled = false, penDiagnosticsTimer = null, penDiagnosticHandlers = {};
  function penNativeKey(code) {
    if (!penDiagnosticsEnabled) return;
    penTest.events.push('+' + (Date.now() - penTest.started) + 'ms native key ' + code);
    if (penTest.events.length > 500) penTest.events.shift();
  }
  function penBarrelStatus(state) {
    if (!penDiagnosticsEnabled) return;
    penTest.barrelStatus.push({ at: Date.now() - penTest.started, state: String(state) });
    if (penTest.barrelStatus.length > 20) penTest.barrelStatus.shift();
    penTest.events.push('+' + (Date.now() - penTest.started) + 'ms native ' + state);
    if (penTest.events.length > 500) penTest.events.shift();
  }
  function penNum(value) { return typeof value === 'number' && isFinite(value) ? Math.round(value * 1000) / 1000 : '-'; }
  function penEvent(kind, type, event, extra) {
    if (!penDiagnosticsEnabled) return;
    if (penTest.events.length >= 500) penTest.events.shift();
    var pressure = event && typeof event.pressure === 'number' ? event.pressure : null;
    if (type === 'pen' || type === 'eraser') {
      if (pressure !== null) {
        if (pressure > 0) { if (pressure < penTest.pressure.min) penTest.pressure.min = pressure; if (pressure > penTest.pressure.max) penTest.pressure.max = pressure; }
        if (pressure > 1) penTest.pressure.over++;
      }
      if (event.width > penTest.area.pen) penTest.area.pen = event.width;
      if (event.height > penTest.area.pen) penTest.area.pen = event.height;
    } else if (type === 'touch') {
      if (event.width > penTest.area.touch) penTest.area.touch = event.width;
      if (event.height > penTest.area.touch) penTest.area.touch = event.height;
    }
    var key = (event && event.button !== undefined ? event.button : '-') + '/' + (event && event.buttons !== undefined ? event.buttons : '-');
    penTest.buttons[key] = (penTest.buttons[key] || 0) + 1;
    penTest.counts[type] = (penTest.counts[type] || 0) + 1;
    if (kind === 'move' && type === 'pen' && pressure === 0 && !event.buttons) penTest.counts.hover = (penTest.counts.hover || 0) + 1;
    penTest.events.push('+' + (Date.now() - penTest.started) + 'ms ' + kind + ' ' + type + ' p=' + penNum(pressure) + ' b=' + key + ' w/h=' + penNum(event && event.width) + '/' + penNum(event && event.height) + (extra ? ' ' + extra : ''));
  }
  // A bounded timer measures main-thread scheduling intervals, not rendered
  // frames. Capture the timestamp before waiting so actual delays are retained.
  penTest.intervals = [];
  penTest.sampling = 0;
  var penSampleTimer = null;
  function stopMainThreadSampling() {
    if (penSampleTimer !== null) clearTimeout(penSampleTimer);
    penSampleTimer = null; penTest.sampling = 0;
  }
  function sampleMainThread() {
    if (!penDiagnosticsEnabled || document.hidden) return;
    penTest.sampling = Date.now() + 1500;
    if (penSampleTimer !== null) return;
    var previous = Date.now();
    function step() {
      penSampleTimer = null;
      if (!penDiagnosticsEnabled || document.hidden) { stopMainThreadSampling(); return; }
      var now = Date.now(), delta = now - previous;
      if (delta > 0) { penTest.intervals.push(delta); if (penTest.intervals.length > 600) penTest.intervals.shift(); }
      previous = now;
      if (now >= penTest.sampling) { penTest.sampling = 0; return; }
      penSampleTimer = setTimeout(step, 16);
    }
    penSampleTimer = setTimeout(step, 16);
  }
  function intervalStats() {
    if (!penTest.intervals.length) return null;
    var sorted = penTest.intervals.slice().sort(function (a, b) { return a - b; });
    var pick = function (ratio) { return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))]; };
    var long = 0;
    for (var index = 0; index < sorted.length; index++) if (sorted[index] > 32) long++;
    return { p50: pick(.5), p95: pick(.95), worst: sorted[sorted.length - 1], long: long, total: sorted.length };
  }
  function setPenDiagnostics(enabled) {
    enabled = !!enabled;
    if (enabled === penDiagnosticsEnabled) return;
    penDiagnosticsEnabled = enabled;
    clearTimeout(penDiagnosticsTimer); penDiagnosticsTimer = null;
    Object.keys(penDiagnosticHandlers).forEach(function (name) {
      if (enabled) document.addEventListener(name, penDiagnosticHandlers[name], { capture: true, passive: true });
      else document.removeEventListener(name, penDiagnosticHandlers[name], true);
    });
    if (enabled) penDiagnosticsTimer = setTimeout(function () { setPenDiagnostics(false); renderPenTest(); }, 180000);
    else stopMainThreadSampling();
  }
  ['pointerdown', 'pointerup', 'pointercancel', 'pointermove'].forEach(function (name) {
    penDiagnosticHandlers[name] = function (event) {
      var kind = name.replace('pointer', ''), type = event.pointerType || 'unknown';
      if (kind === 'move') {
        if (Date.now() - penTest.lastMove < 150) return;
        penTest.lastMove = Date.now();
      }
      if (kind === 'cancel') penTest.cancels++;
      if (kind === 'down') sampleMainThread();
      var coalesced = 0;
      try { if (typeof event.getCoalescedEvents === 'function') coalesced = event.getCoalescedEvents().length || 0; } catch (error) { /* Optional diagnostics cannot interrupt input. */ }
      if (coalesced > penTest.coalescedMax) penTest.coalescedMax = coalesced;
      penEvent(kind, type, event, coalesced > 1 ? 'coalesced=' + coalesced : '');
    };
  });
  function penTestReport() {
    var lines = [], pen = settingsService && settingsService.getPenSettings ? settingsService.getPenSettings() : {};
    lines.push('R6 战术台 · 笔测试报告');
    lines.push('记录状态: ' + (penDiagnosticsEnabled ? '正在记录' : '已停止（默认关闭）'));
    lines.push('生成时间: ' + new Date().toISOString());
    lines.push('UA: ' + navigator.userAgent);
    lines.push('视口: ' + window.innerWidth + 'x' + window.innerHeight + ' dpr=' + (window.devicePixelRatio || 1));
    lines.push('设置: 防误触=' + (pen.antiTouch || '-') + ' 笔尖双击=' + (pen.doubleTap ? '开' : '关'));
    lines.push('启动: 首图载入 ' + (penTest.boot.map === null ? '未完成' : penTest.boot.map + 'ms') + ' / 脚本装配 ' + (penTest.boot.ready === null ? '未完成' : penTest.boot.ready + 'ms'));
    lines.push('指针: PointerEvent=' + (typeof window.PointerEvent !== 'undefined') + ' maxTouchPoints=' + (navigator.maxTouchPoints || 0) + ' coalescedMax=' + penTest.coalescedMax);
    lines.push('统计: ' + JSON.stringify(penTest.counts) + ' hover=' + (penTest.counts.hover || 0) + ' cancel=' + penTest.cancels + ' leave=' + penTest.leaves);
    lines.push('压感: ' + penNum(penTest.pressure.min) + ' ~ ' + penNum(penTest.pressure.max) + ' (>1 采样 ' + penTest.pressure.over + ' 次)');
    lines.push('面积: pen max ' + penNum(penTest.area.pen) + ' touch max ' + penNum(penTest.area.touch));
    var intervals = intervalStats();
    if (intervals) lines.push('主线程采样间隔（非帧率）: p50 ' + intervals.p50 + 'ms / p95 ' + intervals.p95 + 'ms / 最长 ' + intervals.worst + 'ms（>32ms ' + intervals.long + '/' + intervals.total + ' 次）');
    lines.push('按钮: ' + JSON.stringify(penTest.buttons));
    lines.push('旧版笔杆回调（仅记录，不执行）: ' + penTest.barrel.length + ' 次 ' + JSON.stringify(penTest.barrel.slice(-5)) + ' 状态 ' + JSON.stringify(penTest.barrelStatus.slice(-5)));
    lines.push('事件:');
    penTest.events.slice(-120).forEach(function (line) { lines.push('  ' + line); });
    return lines.join('\n');
  }
  function renderPenTest() {
    if (!elements['pen-test-summary']) return;
    elements['pen-test-summary'].textContent = '已记录 ' + penTest.events.length + ' 条事件；压感 ' + penNum(penTest.pressure.min) + '~' + penNum(penTest.pressure.max) + '。';
    var recordButton = document.getElementById('pen-test-record');
    if (recordButton) { recordButton.textContent = penDiagnosticsEnabled ? '停止记录' : '开始记录'; recordButton.setAttribute('aria-pressed', String(penDiagnosticsEnabled)); }
    var intervals = intervalStats();
    elements['pen-test-summary'].textContent += intervals ? ' 主线程间隔 p95 ' + intervals.p95 + 'ms（非帧率）。' : '';
    elements['pen-test-log'].textContent = penTest.events.slice(-80).join('\n') || '还没有笔事件。先在上面画几笔，再回来复制。';
  }
  function openPenTest() {
    if (!elements['pen-test-dialog']) return;
    penTestOpener = document.activeElement;
    if (penDiagnosticsEnabled) penTest.events.push('+' + (Date.now() - penTest.started) + 'ms ui open');
    // The entry lives inside the settings sheet; hide that sheet first so the
    // record dialog is never painted behind it (the reported "button does
    // nothing" was the dialog opening underneath the still-open settings).
    if (settingsUI && settingsUI.isOpen && settingsUI.isOpen() && settingsUI.suspend) penTestReturnToSettings = !!settingsUI.suspend();
    renderPenTest(); elements['pen-test-dialog'].hidden = false;
    restoreMapInert();
    if (elements['pen-test-close']) elements['pen-test-close'].focus();
  }
  function closePenTest() {
    if (elements['pen-test-dialog']) elements['pen-test-dialog'].hidden = true;
    if (penTestReturnToSettings && settingsUI && settingsUI.resume) settingsUI.resume();
    penTestReturnToSettings = false;
    restoreMapInert();
    if (penTestOpener && penTestOpener.isConnected && penTestOpener.focus) penTestOpener.focus();
    penTestOpener = null;
  }
  function copyPenTest() {
    var text = penTestReport(), status = elements['pen-test-status'];
    function done(ok) { if (status) status.textContent = ok ? '已复制，直接粘贴发回即可。' : '复制失败：请长按上面的日志全选复制。'; }
    function fallback() {
      try {
        var area = document.createElement('textarea'); area.value = text; area.setAttribute('readonly', 'readonly'); area.style.position = 'fixed'; area.style.opacity = '0';
        document.body.appendChild(area); area.select(); var ok = document.execCommand('copy'); document.body.removeChild(area); done(ok);
      } catch (error) { done(false); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
    else fallback();
  }
  function withEngine(fn) { return function () { if (currentReadyMap() && !(backupService && backupService.needsRecovery())) fn(engine.getState()); }; }
  on('map-switch','click',openPicker); on('close-picker','click',closePicker);
  on('help-open','click',openHelp); on('help-close','click',closeHelp);
  if (elements['pen-mode-toggle']) on('pen-mode-toggle','click',togglePenMode);
  if (elements['keyboard-hints']) on('keyboard-hints','click',openShortcut);
  if (elements['shortcut-close']) on('shortcut-close','click',closeShortcut);
  if (elements['shortcut-dialog']) on('shortcut-dialog','click',function (event) { if (event.target === elements['shortcut-dialog']) closeShortcut(); });
  if (elements['pen-test-open']) on('pen-test-open','click',openPenTest);
  if (document.getElementById('pen-test-record')) on('pen-test-record','click',function () { setPenDiagnostics(!penDiagnosticsEnabled); renderPenTest(); });
  if (elements['pen-test-close']) on('pen-test-close','click',closePenTest);
  if (elements['pen-test-copy']) on('pen-test-copy','click',copyPenTest);
  if (elements['pen-test-clear']) on('pen-test-clear','click',function () { stopMainThreadSampling(); penTest.events = []; penTest.counts = {}; penTest.pressure = { min: Infinity, max: 0, over: 0 }; penTest.area = { pen: 0, touch: 0 }; penTest.buttons = {}; penTest.barrel = []; penTest.barrelStatus = []; penTest.intervals = []; penTest.coalescedMax = 0; penTest.cancels = 0; penTest.leaves = 0; penTest.lastMove = 0; penTest.started = Date.now(); renderPenTest(); });
  if (elements['pen-test-dialog']) on('pen-test-dialog','click',function (event) { if (event.target === elements['pen-test-dialog']) closePenTest(); });
  on('help-dialog','click',function (event) { if (event.target === elements['help-dialog']) closeHelp(); });
  on('map-picker','click',function (event) { if (event.target === elements['map-picker']) closePicker(); });
  function refreshPickerResults() {
    renderMapCards(elements['map-search'].value);
    elements['map-grid'].scrollTop = 0;
  }
  if (planNodes['plan-open'] && planApi && planApi.plansFor) {
    planNodes['plan-open'].addEventListener('click',openPlans);
    planNodes['plan-close'].addEventListener('click',closePlans);
    planNodes['plan-new'].addEventListener('click',function () { if (!planBusy) { closePlanMenu(false); showPlanForm('new'); } });
    ['rename','copy','delete','export','share'].forEach(function (action) {
      planNodes['plan-' + action].addEventListener('click',function () {
        routePlanMenu(function (target) {
          if (action === 'rename' || action === 'copy') showPlanForm(action,null,target);
          else if (action === 'delete') showPlanDelete(target);
          else planFileAction(action,target);
        });
      });
    });
    planNodes['plan-import'].addEventListener('click',function () { planFileAction('import'); });
    planNodes['plan-delete-cancel'].addEventListener('click',cancelPlanDelete);
    planNodes['plan-delete-confirm'].addEventListener('click',function () { editPlanContents('delete'); });
    planNodes['plan-preview-floor'].addEventListener('change',renderPlanMapPreview);
    planNodes['plan-preview-fit'].addEventListener('click',function () { if (previewCamera) previewCamera.fit(); });
    planNodes['plan-cancel'].addEventListener('click',function () {
      if (planBusy) return;
      if (planFormMode === 'import') { closePlans(); return; }
      var target = planActionTarget;
      showPlanForm(null);
      focusPlanRow(target);
    });
    planNodes['plan-form'].addEventListener('submit',submitPlan);
    planNodes['plan-dialog'].addEventListener('click',function (event) {
      if (event.target === planNodes['plan-dialog']) closePlans();
      else if (planMenuButton && event.target !== planMenuButton && !planNodes['plan-row-actions'].contains(event.target)) closePlanMenu(false);
    });
  }
  on('map-search','input',refreshPickerResults);
  var mapSearchAll = document.getElementById('map-search-all');
  if (mapSearchAll) mapSearchAll.addEventListener('click', function () { mapFilter = 'all'; refreshPickerResults(); elements['map-search'].focus(); });
  if (mapLibrary) Array.prototype.forEach.call(document.querySelectorAll('[data-map-filter]'),function (button) {
    button.addEventListener('click',function () { mapFilter = button.getAttribute('data-map-filter'); refreshPickerResults(); });
  });
  on('compare-button','click',withEngine(function (state) { closePanels(); engine.setSplit(!state.split); }));
  on('marker-button','click',withEngine(function (state) {
    if (annotationUI && typeof engine.setAnnotationMode === 'function') {
      if (annotationUI.isPanelOpen()) annotationUI.closePanel(); else annotationUI.open();
      return;
    }
    closePanels(); if (!state.markerMode) stopDrawing(); engine.setMarkerMode(!state.markerMode);
  }));
  on('drawing-button','click',withEngine(function (state) {
    if (typeof engine.setDrawingMode !== 'function') return;
    closePanels();
    stopAnnotations();
    if (state.drawing && state.drawing.error) { drawingCall('setDrawingMode','pen'); if (engine.flushDrawings) engine.flushDrawings().catch(function () {}); return; }
    if (state.drawing && state.drawing.mode !== 'off') drawingCall('setDrawingMode','off');
    else { if (engine.setMarkerMode) engine.setMarkerMode(false); drawingCall('setDrawingMode','pen'); }
  }));
  on('drawing-pen','click',function () { drawingCall('setDrawingMode','pen'); });
  on('drawing-eraser','click',function () { drawingCall('setDrawingMode','eraser'); });
  on('drawing-shape','change',function () { drawingCall('setDrawingShape', elements['drawing-shape'].value); drawingCall('setDrawingMode','pen'); });
  on('drawing-shape-cancel','click',function () { drawingCall('cancelDrawingShape'); });
  on('drawing-pane','change',function () { drawingCall('setDrawingPane', Number(elements['drawing-pane'].value)); });
  function selectInkColor(color) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return;
    drawingPreferences.color = color; saveDrawingPreferences(); drawingCall('setDrawingColor', color);
  }
  on('drawing-color','input',function () { selectInkColor(elements['drawing-color'].value); });
  on('drawing-color','change',function () {
    var value = elements['drawing-color'].value;
    if (value !== drawingPreferences.color) selectInkColor(value);
    if (activePanel === 'drawing-palette') closePanels(true);
  });
  swatches.forEach(function (button) {
    button.style.setProperty('--ink-color', button.dataset.inkColor);
    button.addEventListener('click', function () { selectInkColor(button.dataset.inkColor); closePanels(true); });
  });
  if (paletteButton) {
    on('drawing-palette-button','click',function () {
      togglePanel('drawing-palette');
      if (!palette.hidden && swatches.length) (swatches.find(function (button) { return button.getAttribute('aria-pressed') === 'true'; }) || swatches[0]).focus();
    });
    elements['map-stage'].addEventListener('pointerdown', function (event) {
      if (activePanel !== 'drawing-palette') return;
      event.preventDefault(); event.stopImmediatePropagation(); closePanels(true);
    }, true);
  }
  on('drawing-width','change',function () {
    var width = Number(elements['drawing-width'].value);
    if ([2,4,8].indexOf(width) < 0) return;
    drawingPreferences.width = width; saveDrawingPreferences(); drawingCall('setDrawingWidth', width);
  });
  on('drawing-undo','click',function () { drawingCall('undoDrawing'); });
  on('drawing-redo','click',function () { drawingCall('redoDrawing'); });
  on('drawing-clear','click',function () { drawingCall('clearDrawing'); });
  on('drawing-done','click',stopDrawing);
  on('marker-clear','click',withEngine(function () { engine.clearMarkers(); }));
  if (elements['marker-undo']) on('marker-undo','click',withEngine(function () { if (engine.undoMarkers) engine.undoMarkers(); }));
  if (elements['marker-done']) on('marker-done','click',withEngine(function () { engine.setMarkerMode(false); }));
  if (elements['save-retry']) on('save-retry','click',retrySaves);
  if (elements['drawing-retry']) on('drawing-retry','click',function () { elements['drawing-button'].click(); });
  on('rotation-button','click',withEngine(function () { togglePanel('rotation'); }));
  on('layers-button','click',withEngine(function () { togglePanel('layers'); }));
  if (elements['callout-search-open']) {
    on('callout-search-open','click',withEngine(function (state) {
      if (!elements['callout-search'].hidden) { closePanels(); return; }
      if (!elements['map-message'].hidden || state.mapId !== currentMap.id || !window.MobileMapCallouts || !engine.getCalloutLocations) return;
      closePanels();
      activePanel = 'callout-search';
      calloutLocations = engine.getCalloutLocations();
      elements['callout-search'].hidden = false;
      elements['callout-search-open'].setAttribute('aria-expanded', 'true');
      renderCalloutSearch();
      elements['callout-query'].focus({ preventScroll: true });
    }));
    on('callout-query','compositionstart',function () {
      clearTimeout(calloutCompositionTimer);
      calloutComposing = true;
    });
    on('callout-query','blur',function () {
      // Some input methods lose the compositionend event when the input loses focus.
      calloutComposing = false;
    });
    on('callout-query','input',function (event) {
      if ((!calloutComposing && !event.isComposing) || !elements['callout-query'].value) renderCalloutSearch();
    });
    on('callout-query','keydown',function (event) {
      if (calloutComposing || event.isComposing || event.keyCode === 229 || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'Enter' && event.key !== 'ArrowDown') return;
      renderCalloutSearch();
      var first = elements['callout-results'].firstElementChild;
      if (!first) return;
      event.preventDefault();
      if (event.key === 'Enter') first.click(); else first.focus();
    });
    on('callout-results','keydown',function (event) {
      if (event.target.tagName !== 'BUTTON' || event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      var next = event.key === 'ArrowDown' ? event.target.nextElementSibling : event.target.previousElementSibling || elements['callout-query'];
      if (next) next.focus();
    });
    on('callout-query','compositionend',function () {
      calloutComposing = false;
      clearTimeout(calloutCompositionTimer);
      calloutCompositionTimer = setTimeout(function () {
        calloutCompositionTimer = null;
        if (!elements['callout-search'].hidden) renderCalloutSearch();
      }, 0);
    });
    window.addEventListener('r6-map-callouts-change', function (event) {
      if (elements['callout-search'].hidden || !currentMap) return;
      var mapId = event.detail && event.detail.mapId;
      if (mapId && mapId !== currentMap.id) return;
      calloutLocations = engine.getCalloutLocations();
      renderCalloutSearch();
    });
  }
  on('rotation-range','input',withEngine(function () { engine.setAngle(Number(elements['rotation-range'].value)); }));
  on('rotate-left','click',withEngine(function (state) { engine.setAngle((state.activeAngle === undefined ? state.angle : state.activeAngle) - 15); }));
  on('rotate-right','click',withEngine(function (state) { engine.setAngle((state.activeAngle === undefined ? state.angle : state.activeAngle) + 15); }));
  on('rotate-reset','click',withEngine(function () { engine.setAngle(0); }));
  function applyLayerChoice(state, changes) {
    var settings = window.NativeAppSettings;
    if (settings && typeof settings.saveMapLayers === 'function') {
      var layers = Object.assign({}, state.layers, changes);
      var committed;
      try { committed = settings.saveMapLayers(state.mapId, JSON.stringify(layers)); }
      catch (unavailable) { committed = false; }
      if (!committed) {
        controlKey = layerFilterKey = '';
        renderState(state);
        if (noticeUI) noticeUI.show('图层选择未能保存，请重试');
        return;
      }
    }
    engine.setLayers(changes);
    saveState();
  }
  layerItemInputs.forEach(function (input) {
    input.addEventListener('change', withEngine(function (state) {
      var changes = {}; changes['item-' + input.dataset.layerItem] = input.checked;
      if (input.checked) changes[input.dataset.group] = true;
      applyLayerChoice(state, changes);
    }));
  });
  ['labels','objectives','details'].forEach(function (name) {
    var input = elements['layer-' + name];
    on('layer-' + name, 'change', withEngine(function (state) {
      var changes = {}; changes[name] = input.checked;
      applyLayerChoice(state, changes);
    }));
  });
  tacticalLayerNames.forEach(function (name) {
    var control = elements['overlay-' + name];
    if (control) control.addEventListener('change', function () {
      var state = engine.getState();
      if (!currentReadyMap() || (backupService && backupService.needsRecovery()) ||
          !engine.setTacticalLayerVisible(name, control.checked)) {
        setProp(control, 'checked', state.tacticalLayers[name]);
      }
    });
  });
  on('left-floor','change',withEngine(function (state) { engine.setFloors(elements['left-floor'].value, state.rightFloor, 0); }));
  on('right-floor','change',withEngine(function (state) { engine.setFloors(state.leftFloor, elements['right-floor'].value, 1); }));
  on('swap-floors','click',withEngine(function (state) { if (typeof engine.swapFloors === 'function') engine.swapFloors(); else engine.setFloors(state.rightFloor, state.leftFloor); }));
  if (elements['view-link']) on('view-link','click',withEngine(function (state) { engine.setViewLinked(state.viewLinked === false); }));
  on('zoom-out','click',withEngine(function () { engine.zoom(1 / 1.3); }));
  on('zoom-in','click',withEngine(function () { engine.zoom(1.3); }));
  on('recenter-map','click',withEngine(function () { engine.recenter(); }));
  on('fit-map','click',withEngine(function () { closePanels(annotationUI && annotationUI.isPropertiesOpen && annotationUI.isPropertiesOpen()); engine.fit(); }));
  on('hide-controls','click',function () { setControlsHidden(true); });
  on('reveal-controls','click',function () { setControlsHidden(false); });
  on('dismiss-portrait','click',function () { elements['portrait-hint'].classList.add('dismissed'); });
  on('retry-map','click',function () { if (engine) loadMap(failedMapId || currentMap && currentMap.id); else location.reload(); });
  on('map-stage','pointerdown',function () { closePanels(annotationUI && annotationUI.isPanelOpen && annotationUI.isPanelOpen()); dismissGestureHint(); });
  function undoCurrentTool(redo) {
    var state = engine.getState();
    if (state.markerMode) { if (!redo && engine.undoMarkers) engine.undoMarkers(); return; }
    if (state.annotations && state.annotations.mode && state.annotations.mode !== 'off') { drawingCall(redo ? 'redoAnnotation' : 'undoAnnotation'); return; }
    if (state.drawing && state.drawing.mode !== 'off') drawingCall(redo ? 'redoDrawing' : 'undoDrawing');
  }
  document.addEventListener('keydown', function (event) {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat || shortcutTyping(event.target) || visibleModal() || annotationUI && annotationUI.isPropertiesOpen()) return;
    var meta = event.ctrlKey || event.metaKey, key = String(event.key || '');
    if (elements['callout-results'] && elements['callout-results'].contains && elements['callout-results'].contains(event.target)) return;
    if (key.length === 1 || key.indexOf('Arrow') === 0) noteKeyboardActivity();
    if (!meta && !event.altKey && (key === '?' || key === '/' && event.shiftKey)) { event.preventDefault(); openShortcut(); return; }
    if (!currentReadyMap() || backupService && (backupService.needsRecovery() || backupService.isBusy())) return;
    if (!event.altKey && !event.shiftKey && (meta ? key.toLowerCase() === 'f' : key === '/') && elements['callout-search-open']) {
      event.preventDefault();
      if (controlsHidden) setControlsHidden(false);
      if (elements['callout-search'].hidden) elements['callout-search-open'].click();
      else elements['callout-query'].focus({ preventScroll: true });
      return;
    }
    if (meta && !event.altKey && (key === 's' || key === 'S')) { event.preventDefault(); retrySaves(); return; }
    if (meta && !event.altKey && (key === 'z' || key === 'Z')) { event.preventDefault(); undoCurrentTool(!!event.shiftKey); return; }
    if (meta && !event.altKey && (key === 'y' || key === 'Y')) { event.preventDefault(); undoCurrentTool(true); return; }
    if (!meta && !event.altKey) {
      var drawingMode = engine && engine.getState().drawing ? engine.getState().drawing.mode : 'off';
      if (key === 'p' || key === 'P') { event.preventDefault(); if (drawingMode === 'off') elements['drawing-button'].click(); else elements['drawing-pen'].click(); return; }
      if (key === 'e' || key === 'E') { event.preventDefault(); if (drawingMode === 'off') { elements['drawing-button'].click(); elements['drawing-eraser'].click(); } else elements['drawing-eraser'].click(); return; }
      if (key === 'v' || key === 'V') { event.preventDefault(); stopDrawing(); stopAnnotations(); if (engine.setMarkerMode) engine.setMarkerMode(false); return; }
      if (key === '+' || key === '=') { event.preventDefault(); engine.zoom(1.3); return; }
      if (key === '-' || key === '_') { event.preventDefault(); engine && engine.zoom(1 / 1.3); return; }
      if (key === 'f' || key === 'F' || key === '0') { event.preventDefault(); elements['fit-map'].click(); return; }
      if (key.indexOf('Arrow') === 0 && engine && engine.panBy) {
        event.preventDefault();
        var step = event.shiftKey ? 140 : 48;
        engine.panBy(key === 'ArrowLeft' ? step : key === 'ArrowRight' ? -step : 0, key === 'ArrowUp' ? step : key === 'ArrowDown' ? -step : 0);
        return;
      }
      if (key.length === 1) noteKeyboardActivity();
    }
  }, true);
  document.addEventListener('keydown',function (event) {
    if (event.isComposing || event.keyCode === 229 || event.repeat) return;
    if (calloutComposing && event.target === elements['callout-query']) return;
    if (event.key === 'Escape' && handleBack()) event.preventDefault();
    var modal = null;
    if (event.key === 'Tab') ['pen-test-dialog','shortcut-dialog','help-dialog','backup-dialog','updates-dialog','export-dialog','global-settings-dialog','plan-dialog','map-picker'].some(function (id) { var node = document.getElementById(id); if (node && !node.hidden) { modal = node; return true; } return false; });
    if (modal) {
      var helpTargets = Array.prototype.filter.call(modal.querySelectorAll('button:not([disabled]),summary,a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]'), function (target) {
        if (target.tabIndex < 0 || target.disabled || target.hidden || target.closest('[hidden],[inert],fieldset[disabled]')) return false;
        var ancestor = target.parentElement;
        while (ancestor && ancestor !== modal) {
          if (ancestor.tagName === 'DETAILS' && !ancestor.open && target !== ancestor.querySelector('summary')) return false;
          ancestor = ancestor.parentElement;
        }
        return true;
      });
      var helpIndex = helpTargets.indexOf(document.activeElement);
      var helpNext = event.shiftKey ? (helpIndex <= 0 ? helpTargets.length - 1 : helpIndex - 1) : (helpIndex + 1) % helpTargets.length;
      event.preventDefault();
      if (helpTargets.length) helpTargets[helpNext].focus();
    }
  });
  function onAppLeave() {
    dismissGestureHint();
    stopMainThreadSampling();
    hideKeyboardHints();
    if (penDiagnosticsEnabled) { penTest.leaves++; penEvent('leave', 'app', { pressure: null, width: 0, height: 0 }); }
    setPenDiagnostics(false);
    cancelGuideInvite();
    if (taskGuide) taskGuide.onAppLeave();
    if (clearFeedback) clearFeedback.cancel();
    if (noticeUI) noticeUI.hide();
    if (centerUI) centerUI.cancel();
    if (engine && engine.endMarkerSession) engine.endMarkerSession();
    if (annotationUI) annotationUI.closePanel();
    if (engine && typeof engine.endAnnotationSession === 'function') {
      try { var annotationsEnding = engine.endAnnotationSession(); if (annotationsEnding && annotationsEnding.catch) annotationsEnding.catch(function () {}); } catch (error) { stopAnnotations(); }
    } else stopAnnotations();
    if (engine && typeof engine.endDrawingSession === 'function') {
      try {
        var ending = engine.endDrawingSession();
        if (ending && typeof ending.catch === 'function') ending.catch(function () {});
      } catch (error) { stopDrawing(); }
    } else {
      stopDrawing();
      if (engine && typeof engine.flushDrawings === 'function') {
        try {
          var flushing = engine.flushDrawings();
          if (flushing && typeof flushing.catch === 'function') flushing.catch(function () {});
        } catch (error) {}
      }
    }
    saveState();
  }
  window.addEventListener('pagehide',onAppLeave);
  document.addEventListener('visibilitychange',function () { if (document.hidden) onAppLeave(); else receiveExternalPlan(); });
  function handleBack() {
    if (planNodes['plan-dialog'] && !planNodes['plan-dialog'].hidden) {
      if (closePlanMenu(true)) return true;
      if (!planNodes['plan-delete-review'].hidden) cancelPlanDelete();
      else if (planFormMode && !planBusy) planNodes['plan-cancel'].click();
      else closePlans();
      return true;
    }
    if (elements['pen-test-dialog'] && !elements['pen-test-dialog'].hidden) { closePenTest(); return true; }
    if (elements['shortcut-dialog'] && !elements['shortcut-dialog'].hidden) { closeShortcut(); return true; }
    if (!elements['help-dialog'].hidden) { closeHelp(); return true; }
    if (backupUI && backupUI.handleBack()) return true;
    if (exportUI && exportUI.handleBack()) return true;
    if (!elements['updates-dialog'].hidden) { if (!updatesUI.cancelLabelEdit()) closeUpdates(); return true; }
    if (settingsUI && settingsUI.handleBack()) return true;
    if (!elements['map-picker'].hidden) { closePicker(); return true; }
    if (layoutUI && layoutUI.handleBack()) return true;
    if (annotationUI && annotationUI.isPanelOpen()) { annotationUI.closePanel(); return true; }
    if (activePanel) {
      var searchWasOpen = activePanel === 'callout-search';
      closePanels();
      if (searchWasOpen) elements['callout-search-open'].focus({ preventScroll: true });
      return true;
    }
    if (centerUI && centerUI.handleBack()) return true;
    if (engine && engine.getState().drawing && engine.getState().drawing.mode !== 'off') { stopDrawing(); return true; }
    if (annotationUI && annotationUI.handleBack()) return true;
    if (engine && engine.getState().markerMode) { engine.setMarkerMode(false); return true; }
    if (controlsHidden) { setControlsHidden(false); return true; }
    return false;
  }
  window.mobileApp = { handleBack: handleBack, saveState: saveState, onAppLeave: onAppLeave, receiveExternalPlan: receiveExternalPlan, penBarrelDoubleTap: penBarrelDoubleTap, penBarrelStatus: penBarrelStatus, penNativeKey: penNativeKey, penTestReport: penTestReport, keyboardState: setKeyboardAvailable };
  try {
    if (!maps.length) throw new Error('地图目录缺失，请重新安装完整 APK。');
    if (typeof window.MobileMapEngine !== 'function') throw new Error('地图组件未载入，请重新安装完整 APK。');
    engine = new window.MobileMapEngine({ left: elements['map-left'], right: elements['map-right'], onChange: renderState, onNotice:function (message) { if (noticeUI) noticeUI.show(message); }, onLoading: function (busy, message) { if (busy) setLoading(true, message); } });
    if (window.MobileCalloutEditor && window.MobileMapCallouts) {
      calloutEditor = window.MobileCalloutEditor.create(document, engine, window.MobileMapCallouts, function () {
        return backupService && (backupService.isBusy() || backupService.needsRecovery());
      });
    }
    if (noticeUI && window.MobileClearFeedback) clearFeedback = window.MobileClearFeedback.create({ engine:engine, document:document, notice:noticeUI });
    var initialSettings = settingsService ? settingsService.getState() : { orientationMode: 'auto', iconDefaultPixels: 25 };
    if (window.MobileUILayout) layoutUI = window.MobileUILayout.create({ engine: engine, root: elements.app, orientationMode: initialSettings.orientationMode,
      onBrowse: function () { if (centerUI) centerUI.cancel(); closePanels(); stopDrawing(); stopAnnotations(); if (engine.setMarkerMode) engine.setMarkerMode(false); },
      onMoreOpen: closePanels,
      onLayout: function () { refreshMapTitle(); controlKey = ''; drawingPaneKey = ''; drawingUiKey = ''; renderState(engine.getState()); if (window.MobileStartup) window.MobileStartup.layoutReady(); }
    });
    if (settingsService) {
      settingsUI = window.MobileGlobalSettings.createUI({ service: settingsService, document: document,
        beforeOpen: function () {
          if (centerUI) { centerUI.cancel(); centerUI.render(engine.getState()); }
          settingsReturnToPicker = !elements['map-picker'].hidden;
          if (settingsReturnToPicker) closePicker();
          if (!(currentMap && mapVersions && mapVersions.hasVersionRecord(currentMap.id) && mapDraftPending())) {
            closePanels(); stopDrawing(); stopAnnotations(); if (engine.setMarkerMode) engine.setMarkerMode(false);
          }
          versionMessage = ''; renderMapVersions();
          if (currentMap && mapVersions && mapVersions.hasVersionRecord(currentMap.id)) {
            var id = currentMap.id, token = loadVersion;
            mapVersions.getVersions(id).then(function () { if (token === loadVersion) renderMapVersions(); }).catch(function (error) {
              if (token === loadVersion) { versionMessage = error.message; renderMapVersions(); }
            });
          }
          elements['map-stage'].inert = true;
        },
        onClose: function () {
          settingsChild = null;
          var returnToPicker = settingsReturnToPicker; settingsReturnToPicker = false;
          if (returnToPicker) openPicker(); else restoreMapInert();
        }
      });
      var versionButton = document.getElementById('map-version-switch');
      if (versionButton) versionButton.addEventListener('click', switchMapVersion);
      settingsService.subscribe(applyGlobalSettings);
      var annotationSettings = document.getElementById('annotation-global-settings');
      if (annotationSettings) annotationSettings.addEventListener('click', function () { settingsUI.open(); });
    }
    if (window.MobileMapCenterUI) {
      centerUI = window.MobileMapCenterUI.create({ engine: engine, root: elements.app, document: document,
        getMapName: function () { return currentMap && displayName(currentMap); },
        beforeStart: function () {
          settingsReturnToPicker = false;
          if (settingsUI) settingsUI.close();
          closePicker(); closePanels(); stopDrawing(); stopAnnotations(); engine.setMarkerMode(false); setControlsHidden(false);
        },
        onStart: function () { if (layoutUI) layoutUI.refresh({ immediate: true }); restoreMapInert(); },
        onEnd: function () { if (layoutUI) layoutUI.refresh({ immediate: true }); restoreMapInert(); }
      });
      ['marker-button','drawing-button','compare-button','hide-controls'].forEach(function (id) {
        elements[id].addEventListener('click', function () { if (centerUI) centerUI.cancel(); }, true);
      });
    }
    if (window.MobileTacticalBackup && window.MobileBackupUI) {
      var ensureBackupMaps = async function (ids) {
        if (updater && updater.initialize) await updater.initialize();
        if (mapVersions) await mapVersions.ensureVersionCatalog(ids);
        indexMaps();
      };
      backupService = window.MobileTacticalBackup.create({ host: window, engine: engine, getMaps: function () { return maps; },
        getPreferences: function (forExport) {
          if (forExport) {
            if (!rememberCurrentView()) throw new Error('请先重新载入地图和已保存的红点，再备份');
          } else if (!saveState()) throw new Error('红点与视角未成功保存，请先重试');
          return preferences;
        },
        setPreferences: function (value) { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); preferences = value; }, ensureMaps: ensureBackupMaps
      });
      backupUI = window.MobileBackupUI.create({ engine: engine, backup: backupService, getMaps: function () { return maps; }, ensureMaps: ensureBackupMaps,
        getCurrentMapId: function () { var map = currentReadyMap(); return map ? map.id : null; },
        beforeOpen: function () { suspendSettings('backup'); closePanels(); stopDrawing(); stopAnnotations(); if (engine.setMarkerMode) engine.setMarkerMode(false); elements['map-stage'].inert = true; elements['map-picker'].inert = true; },
        onClose: function () { elements['map-picker'].inert = false; resumeSettings('backup'); restoreMapInert(); },
        onRestored: function () {
          if (!currentMap) return false;
          return loadMap(currentMap.id).then(function () { return !!currentReadyMap(); });
        },
        onRestoreError: requireTacticalRecovery
      });
      document.getElementById('backup-entry').addEventListener('click', function () { backupUI.open(); });
    }
    function createAnnotationUI() {
      if (!annotationUI && window.MobileAnnotationsUI && typeof window.MobileAnnotationsUI.create === 'function') annotationUI = window.MobileAnnotationsUI.create({ engine: engine, root: elements.app, getMap: function () { return currentMap; }, closePanels: closePanels, stopDrawing: stopDrawing, openExport: function () { if (exportUI) exportUI.open(); } });
      annotationCatalogReady = true;
      elements['marker-button'].disabled = !elements['map-message'].hidden;
      if (annotationUI) annotationUI.render(engine.getState());
    }
    // Read only the device cache before building icon menus. A failed cache read
    // falls back to the bundled catalogue; it never blocks the offline map view.
    if (catalogUpdater && catalogUpdater.initialize) {
      elements['marker-button'].disabled = true;
      Promise.resolve().then(function () { return catalogUpdater.initialize(); }).then(createAnnotationUI, createAnnotationUI);
    } else createAnnotationUI();
    if (window.MobileExportUI && typeof window.MobileExportUI.create === 'function') exportUI = window.MobileExportUI.create({ engine: engine, getMap: currentReadyMap, onClose: restoreMapInert, beforeOpen: function () { closePanels(); stopDrawing(); stopAnnotations(); if (engine.setMarkerMode) engine.setMarkerMode(false); } });
    if (window.MobileTaskGuide) taskGuide = window.MobileTaskGuide.create({ document:document, engine:engine, notice:noticeUI,
      onOpen:function () { openHelp(); return true; },
      onAction:function (kind) {
        if (kind !== 'map' && (!elements['map-message'].hidden || !annotationUI || !exportUI)) return false;
        if (kind === 'export' && !currentReadyMap()) return false;
        closeHelp();
        // Help may have resumed its parent settings. Close that parent before opening another owner.
        if (settingsUI && settingsUI.isOpen()) settingsUI.close();
        if (kind === 'map') { openPicker(); elements['close-picker'].focus(); return true; }
        closePicker(); closePanels(); stopDrawing(); stopAnnotations();
        if (kind === 'marker') { annotationUI.open(); document.getElementById('annotation-red-point').click(); document.getElementById('marker-done').focus(); return true; }
        if (kind === 'export') { exportUI.open(); if (!document.getElementById('export-dialog').hidden) { document.getElementById('export-close').focus(); return true; } return false; }
        return false;
      }
    });
    drawingCall('setDrawingColor', drawingPreferences.color);
    drawingCall('setDrawingWidth', drawingPreferences.width);
    var requestedMap = preferences && preferences.currentMap;
    preserveStartupView = !!(mapVersions && preferences && preferences.views[requestedMap] && !mapVersions.hasVersionRecord(requestedMap));
    function releaseStartupView() { preserveStartupView = false; }
    if (preserveStartupView) {
      ['pointerdown','wheel','keydown'].forEach(function (type) {
        document.addEventListener(type, releaseStartupView, { once: true, capture: true });
      });
    }
    // A slow local update catalog must not hold the bundled maps behind a blank
    // loading screen. Restore a downloaded map after its local catalog is ready.
    var initialLoad = loadMap();
    initialLoad.then(function () {
      if (elements['map-message'].hidden) penTest.boot.map = Math.round((window.performance && performance.now ? performance.now() : Date.now()) - BOOT_AT);
      scheduleGuideInvite();
    });
    // Optional network checks wait until the startup owner has revealed the map.
    function scheduleAutomaticCheck() {
      var revealed = false, queued = false, done = false;
      function run() {
        queued = false;
        if (done || document.hidden) return;
        done = true; document.removeEventListener('visibilitychange', enqueue);
        var latest = updater && updater.getState ? updater.getState() : updateState;
        if (latest && latest.autoCheck) runUpdateAction('check');
      }
      function enqueue() {
        if (!revealed || done || queued || document.hidden) return;
        queued = true;
        if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout:1500 });
        else setTimeout(run, 0);
      }
      document.addEventListener('visibilitychange', enqueue);
      function afterReveal() { revealed = true; enqueue(); }
      if (window.MobileStartup && window.MobileStartup.whenReady) window.MobileStartup.whenReady(afterReveal);
      else afterReveal();
    }
    var initialVersion = loadVersion;
    if (updater && updater.initialize && updater.subscribe) {
      Promise.resolve().then(function () {
        updater.subscribe(renderUpdateState);
        return updater.initialize();
      }).then(function () {
        indexMaps();
        var state = updater.getState(); renderUpdateState(state);
        if (state.supported && state.autoCheck) scheduleAutomaticCheck();
        return Promise.resolve(initialLoad).then(function () {
          var id = loadVersion === initialVersion && mapsById[requestedMap] ? requestedMap : currentMap && currentMap.id;
          if (currentMap && id && mapsById[id] && (currentMap.id !== id || mapsById[id].downloaded || mapVersions && mapVersions.hasVersionRecord(id))) return currentMap.id === id ? reloadUpdatedMap(id) : loadMap(id);
        }).finally(function () { if (preserveStartupView) { releaseStartupView(); if (viewReady) saveState(); } });
      }).catch(function () {
        releaseStartupView();
        renderUpdateState({ supported: false, canRetry: typeof updater.check === 'function', ready: true, message: '更新服务暂时不可用，可重新检查；已有地图仍可使用。' });
      });
    } else {
      renderUpdateState({ supported: false, ready: true });
    }
    penTest.boot.ready = Math.round((window.performance && performance.now ? performance.now() : Date.now()) - BOOT_AT);
    if (window.MobileStartup) window.MobileStartup.layoutReady();
  } catch (error) { if (window.MobileStartup) window.MobileStartup.finish(true); setLoading(false, error && error.message || String(error), true); }
})();
