/* Integration repairs for the imported Huawei adaptation. Browser geometry,
 * keyboard/pointer delivery and scheduling are explicit doubles, not device QA. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { JSDOM } = require('jsdom');
const harness = require('./mobile-huawei-harness.cjs');
const { fixture } = require('./mobile-v18-layout-integration-regression.cjs');
const cases = [], plain = value => JSON.parse(JSON.stringify(value));
const appSource = harness.source('app.js');

function samplerFixture() {
  let now = 100, sequence = 0, rafCalls = 0;
  const timers = new Map(), document = { hidden: false }, penTest = {};
  const context = { document, penTest, penDiagnosticsEnabled: true, Date: { now: () => now }, window: { requestAnimationFrame() { rafCalls++; } },
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { callback, delay }); return id; },
    clearTimeout(id) { timers.delete(id); } };
  vm.createContext(context);
  const source = appSource.slice(appSource.indexOf('  penTest.intervals = [];'), appSource.indexOf("  ['pointerdown', 'pointerup', 'pointercancel', 'pointermove']"));
  assert.ok(source.includes('function sampleMainThread()') && source.includes('function intervalStats()'));
  vm.runInContext(source, context);
  return { context, penTest, document, timers, rafCalls: () => rafCalls,
    advance(ms) { now += ms; const [id, task] = timers.entries().next().value || []; assert.ok(task, 'sampler must have a pending timer'); timers.delete(id); assert.equal(task.delay, 16); task.callback(); } };
}
function key(r, value, options = {}, target = r.doc) {
  const event = new r.win.KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true, ...options });
  target.dispatchEvent(event); return event;
}
async function main() {
  {
    const html = harness.source('index.html'), firstScript = html.search(/<script\b/i);
    assert.ok(firstScript > 0);
    // This prefix is the DOM available to a parser-blocking script, unlike a
    // full-document JSDOM fixture that previously hid the parse-order defect.
    const dom = new JSDOM(html.slice(0, firstScript));
    for (const id of ['shortcut-dialog', 'shortcut-close', 'pen-test-dialog', 'pen-test-close', 'pen-test-copy', 'pen-test-clear']) {
      const node = dom.window.document.getElementById(id);
      assert.ok(node && node.closest('#app'), id + ' must be parsed inside app before any script runs');
      assert.equal(dom.window.document.querySelectorAll('#' + id).length, 1);
    }
    dom.window.close();
    cases.push('新诊断与快捷键节点均在app内且先于首个同步script解析，唯一ID可立即绑定');
  }
  {
    const java = fs.readFileSync(path.join(harness.web, '../android/src/local/r6calls/maps/MainActivity.java'), 'utf8');
    const manifest = fs.readFileSync(path.join(harness.web, '../android/AndroidManifest.xml'), 'utf8');
    assert.doesNotMatch(java, /BroadcastReceiver|registerReceiver\(|RECEIVER_EXPORTED|com\.huawei\.stylus|Settings\.Global|dispatchPenDoubleTap/);
    const config = /android:configChanges="([^"]+)"/.exec(manifest)[1].split('|');
    for (const value of ['orientation', 'screenSize', 'keyboard', 'keyboardHidden', 'navigation', 'smallestScreenSize', 'screenLayout']) assert.ok(config.includes(value), value);
    for (const name of ['notifyKeyboard()', 'notifyPenKey(int code)']) {
      const start = java.indexOf('private void ' + name), end = java.indexOf('\n    }', start);
      const method = java.slice(start, end);
      assert.ok(start > 0 && method.includes('target == null || !pageReady'));
      assert.ok(method.includes('if (web != target || !pageReady) return;'), name + ' rejects stale posted work');
    }
    cases.push('原生不注册未认证OEM广播，键盘/导航配置保留Activity，延迟JS通知拒绝未就绪与旧WebView');
  }
  {
    const s = samplerFixture();
    assert.equal(s.timers.size, 0, 'no idle sampler');
    s.context.sampleMainThread(); s.advance(16); s.advance(48); s.advance(1600);
    assert.deepEqual(plain(s.penTest.intervals), [16, 48, 1600], 'timestamps span the actual timer wait, including a stall');
    const stats = plain(s.context.intervalStats());
    assert.deepEqual(stats, { p50: 48, p95: 1600, worst: 1600, long: 2, total: 3 });
    assert.equal(s.penTest.sampling, 0); assert.equal(s.timers.size, 0); assert.equal(s.rafCalls(), 0);
    cases.push('主线程采样实测16/48/1600ms间隔，保留长停顿，限时停止且不占rAF或空闲循环');
  }
  {
    const s = samplerFixture(); s.context.sampleMainThread(); s.advance(1000);
    s.context.sampleMainThread(); assert.equal(s.timers.size, 1, 'new interaction extends only one timer');
    s.advance(600); assert.equal(s.timers.size, 1, 'extended window is still sampling');
    s.document.hidden = true; s.advance(100); assert.equal(s.timers.size, 0); assert.equal(s.penTest.sampling, 0);
    s.context.sampleMainThread(); assert.equal(s.timers.size, 0, 'background never starts a sample');
    s.document.hidden = false; s.context.sampleMainThread(); s.context.stopMainThreadSampling(); assert.equal(s.timers.size, 0);
    cases.push('连续交互仅延长同一个采样任务，隐藏文档/离开时停止，后台不采样');
  }
  const settings = require(path.join(harness.web, 'global-settings.js'));
  const r = await fixture({ storage: { [settings.STORAGE_KEY]: JSON.stringify({ version: 1, orientationMode: 'auto', iconDefaultPixels: 25, penBarrelDoubleTap: 'undo' }) } });
  const e = r.engine;
  try {
    r.byId('map-switch').focus(); key(r, '?');
    assert.equal(r.byId('shortcut-dialog').hidden, false); assert.equal(r.byId('map-stage').inert, true);
    assert.equal(r.doc.activeElement.id, 'shortcut-close');
    key(r, 'Tab'); assert.equal(r.doc.activeElement.id, 'shortcut-close');
    key(r, 'Tab', { shiftKey: true }); assert.equal(r.doc.activeElement.id, 'shortcut-close');
    key(r, 'Escape'); assert.equal(r.byId('shortcut-dialog').hidden, true); assert.equal(r.byId('map-stage').inert, false);
    assert.equal(r.doc.activeElement.id, 'map-switch');
    cases.push('真实快捷键弹窗绑定成功，隔离地图/循环焦点，Escape关闭并恢复入口焦点');

    r.click('global-settings-open'); assert.equal(r.byId('global-settings-dialog').hidden, false);
    r.byId('diagnostics-advanced').open = true; r.byId('pen-test-open').focus(); r.click('pen-test-open');
    assert.equal(r.byId('pen-test-dialog').hidden, false); assert.equal(r.byId('global-settings-dialog').hidden, true);
    assert.equal(r.byId('map-stage').inert, true);
    key(r, 'Tab', { shiftKey: true }); assert.equal(r.doc.activeElement.id, 'pen-test-clear');
    assert.equal(r.win.mobileApp.handleBack(), true);
    assert.equal(r.byId('pen-test-dialog').hidden, true); assert.equal(r.byId('global-settings-dialog').hidden, false);
    assert.equal(r.doc.activeElement.id, 'pen-test-open'); assert.equal(r.byId('map-stage').inert, true);
    assert.equal(r.win.mobileApp.handleBack(), true); assert.equal(r.byId('map-stage').inert, false);
    cases.push('笔测试从设置打开时挂起父页，Tab不逃逸，Android Back先关子页再恢复设置和焦点');

    const tracked = ['zoom', 'panBy', 'setDrawingMode', 'undoDrawing', 'redoDrawing', 'undoAnnotation', 'redoAnnotation', 'undoMarkers', 'retryPendingSaves'];
    const originals = {}, calls = [];
    for (const name of tracked) { originals[name] = e[name]; e[name] = function (...args) { calls.push(name); return originals[name].apply(this, args); }; }
    for (const id of ['help-dialog', 'backup-dialog', 'updates-dialog', 'export-dialog', 'global-settings-dialog', 'map-picker', 'shortcut-dialog', 'pen-test-dialog']) {
      const modal = r.byId(id); modal.hidden = false; calls.length = 0;
      const focus = modal.querySelector('button') || modal;
      for (const [value, options] of [['p', {}], ['e', {}], ['+', {}], ['ArrowLeft', {}], ['z', { ctrlKey: true }], ['y', { ctrlKey: true }], ['s', { ctrlKey: true }]]) key(r, value, options, focus);
      assert.deepEqual(calls, [], id + ' keeps editing shortcuts out of its background'); modal.hidden = true;
    }
    cases.push('帮助/备份/更新/导出/设置/选图及新弹窗内的按键均不会编辑或移动背后地图');

    calls.length = 0;
    const input = r.byId('map-search'); key(r, 'p', {}, input);
    const editable = r.doc.createElement('div'); editable.contentEditable = 'true'; editable.setAttribute('contenteditable', 'true');
    const child = r.doc.createElement('span'); editable.appendChild(child); r.doc.body.appendChild(editable); key(r, 'p', {}, child);
    const textbox = r.doc.createElement('div'); textbox.setAttribute('role', 'textbox'); r.doc.body.appendChild(textbox); key(r, 'e', {}, textbox);
    for (const options of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) { key(r, 'p', options); key(r, 'z', { ctrlKey: true, ...options }); key(r, 'ArrowLeft', options); }
    assert.deepEqual(calls, []); editable.remove(); textbox.remove();
    for (const name of tracked) e[name] = originals[name];
    cases.push('表单/可编辑祖先/文本框、输入法composition/229及重复按键优先，不触发工具/撤销/平移');

    e.setDrawingMode('pen'); const center = r.center();
    r.stroke(0, [[center[0] - .04, center[1]], [center[0] + .04, center[1]]]);
    const floor = e.getState().leftFloor, ink = plain(await e.getDrawingFloorSnapshot(floor)); assert.ok(ink.strokes.length);
    key(r, 'z', { ctrlKey: true }); assert.equal((await e.getDrawingFloorSnapshot(floor)).strokes.length, ink.strokes.length - 1);
    key(r, 'z', { ctrlKey: true, shiftKey: true }); assert.deepEqual(plain(await e.getDrawingFloorSnapshot(floor)), ink);
    key(r, 'v'); const inactive = plain(await e.getDrawingFloorSnapshot(floor)); key(r, 'z', { ctrlKey: true }); key(r, 'y', { ctrlKey: true });
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(floor)), inactive);
    cases.push('CtrlZ/ShiftZ恢复当前画笔历史，V回浏览后快捷键不会改动休眠的笔迹历史');

    e.chooseAnnotation('equipment-attack-drone'); r.stroke(0, [[center[0], center[1]]]);
    const icons = plain(await e.getAnnotationFloorSnapshot(floor)); assert.ok(icons.records.length);
    key(r, 'z', { ctrlKey: true }); assert.equal((await e.getAnnotationFloorSnapshot(floor)).records.length, icons.records.length - 1);
    key(r, 'y', { ctrlKey: true }); assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(floor)), icons);
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(floor)), ink);
    e.setAnnotationMode(false); e.setMarkerMode(true); r.stroke(0, [[center[0] + .02, center[1] + .02]]);
    const count = e.getState().markers.length; assert.ok(count); key(r, 'y', { ctrlKey: true }); assert.equal(e.getState().markers.length, count);
    key(r, 'z', { ctrlKey: true }); assert.equal(e.getState().markers.length, count - 1);
    assert.deepEqual(plain(await e.getDrawingFloorSnapshot(floor)), ink);
    key(r, 'v'); assert.equal(e.getState().markerMode, false); assert.equal(e.getState().annotations.mode, 'off');
    cases.push('图标撤销/前进只改图标，红点撤销只改红点且无伪重做；V结束所有编辑模式');

    let retries = 0; const retry = e.retryPendingSaves; e.retryPendingSaves = function () { retries++; return retry.apply(this, arguments); };
    key(r, 's', { ctrlKey: true }); await new Promise(resolve => setImmediate(resolve)); assert.equal(retries, 1);
    e.chooseAnnotation('equipment-attack-drone'); r.stroke(0, [[center[0] + .03, center[1] + .03]]); r.click('annotation-properties');
    assert.equal(r.byId('annotation-property-form').hidden, false);
    const note = r.byId('annotation-note'), formal = plain(await e.getAnnotationFloorSnapshot(floor));
    note.value = 'uncommitted keyboard preview'; note.dispatchEvent(new r.win.Event('input', { bubbles: true }));
    r.byId('annotation-properties-save').focus(); key(r, 's', { ctrlKey: true }, r.doc.activeElement); key(r, 'z', { ctrlKey: true }, r.doc.activeElement);
    await new Promise(resolve => setImmediate(resolve)); assert.equal(retries, 1); assert.deepEqual(plain(await e.getAnnotationFloorSnapshot(floor)), formal);
    r.click('annotation-properties-cancel'); e.retryPendingSaves = retry;
    cases.push('CtrlS沿公共失败写入重试；属性草稿页面按保存/撤销快捷键不会隐式提交或改正式记录');

    r.click('global-settings-open'); r.byId('diagnostics-advanced').open = true; r.click('pen-test-open'); r.click('pen-test-record'); r.click('pen-test-close'); r.win.mobileApp.handleBack();
    const state = plain(e.getState());
    for (const mode of [0, 1, 2, 3, 'undo']) assert.equal(r.win.mobileApp.penBarrelDoubleTap(mode), false);
    assert.deepEqual(plain(e.getState()), state, 'legacy callback cannot alter mode or data');
    const pointer = new r.win.Event('pointerdown', { bubbles: true, cancelable: true });
    Object.assign(pointer, { pointerType: 'pen', pressure: .7, width: 2, height: 2, getCoalescedEvents() { throw Error('unsupported coalescing'); } });
    r.doc.dispatchEvent(pointer); r.win.mobileApp.onAppLeave();
    const report = r.win.mobileApp.penTestReport();
    assert.ok(report.includes('脚本装配') && report.includes('仅记录，不执行'));
    assert.doesNotMatch(report, /帧耗时|侧键=|笔杆双击=/);
    r.click('pen-test-open'); r.click('pen-test-clear');
    const cleared = r.win.mobileApp.penTestReport(); assert.ok(cleared.includes('cancel=0 leave=0')); assert.ok(cleared.includes('仅记录，不执行）: 0 次'));
    assert.doesNotMatch(cleared, /主线程采样间隔/); r.click('pen-test-close'); assert.deepEqual(r.errors, []);
    cases.push('旧笔杆回调/故障coalesced接口不改变编辑；报告标签准确，清空重置计数/采样且不产生页面错误');
  } finally { await r.close(); }
  harness.report('mobile-huawei-migration-native-ui-regression.json', { cases, scope: 'Production full page/engine under JSDOM; deterministic timer VM; static Android/Manifest contracts. No actual Android keyboard, IME, stylus, performance FPS, browser pixel, or device test.' });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
