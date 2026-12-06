/* Legacy barrel preferences remain readable; unsupported, unauthenticated
 * vendor broadcasts cannot edit the map. JS compatibility is diagnostic only. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const harness = require('./mobile-huawei-harness.cjs');
const api = require(path.join(harness.web, 'global-settings.js'));
const cases = [];
const KEY = api.STORAGE_KEY;
const DEFAULT_RECORD = '{"version":1,"orientationMode":"auto","iconDefaultPixels":25}';

function fixture(saved) {
  const bag = {};
  if (saved !== undefined) bag[KEY] = typeof saved === 'string' ? saved : JSON.stringify(saved);
  const host = { localStorage: { getItem: key => bag[key] || null, setItem: (key, value) => { bag[key] = value; } } };
  return { bag: bag, service: api.createService({ host: host }) };
}

function main() {
  /* 1: default stays the historical record, and the new key only appears when used. */
  {
    const f = fixture();
    assert.equal(f.service.getBarrelDoubleTap(), 'follow');
    assert.equal(f.service.setPenBarrelDoubleTap('follow'), true);
    assert.equal(f.bag[KEY], DEFAULT_RECORD, '默认笔杆双击不得改变 1.17.0 的逐字节记录');
    assert.equal(f.service.setPenBarrelDoubleTap('toggle'), true);
    assert.ok(f.bag[KEY].indexOf('"penBarrelDoubleTap":"toggle"') >= 0);
    assert.equal(f.service.setPenBarrelDoubleTap('follow'), true);
    assert.equal(f.bag[KEY], DEFAULT_RECORD, '回到默认值必须把键移除');
    cases.push('笔杆双击默认 follow，且默认态写出的记录与 1.17.0 逐字节相同；改成 toggle 后出现键，改回 follow 后键被移除');
  }

  /* 2: persistence and per-field fallback. */
  {
    const f = fixture({ version: 1, orientationMode: 'landscape', iconDefaultPixels: 40, penBarrelDoubleTap: 'undo' });
    assert.equal(f.service.getBarrelDoubleTap(), 'undo', '已保存的选择必须恢复');
    assert.equal(f.service.getState().orientationMode, 'landscape');
    assert.equal(f.service.getState().iconDefaultPixels, 40);
    const invalid = fixture({ version: 1, orientationMode: 'portrait', iconDefaultPixels: 30, penBarrelDoubleTap: 'palette' });
    assert.equal(invalid.service.getBarrelDoubleTap(), 'follow', '非法值只回落本字段');
    assert.equal(invalid.service.getState().orientationMode, 'portrait', '不得连带重置方向');
    assert.equal(invalid.service.getState().iconDefaultPixels, 30, '不得连带重置图标大小');
    assert.equal(invalid.service.setPenBarrelDoubleTap('palette'), false, '非法入参必须拒绝');
    assert.equal(invalid.service.getBarrelDoubleTap(), 'follow', '拒绝后保留原值');
    cases.push('写入/重载/非法值：undo 可恢复；palette 只回落 follow，方向与图标大小不受影响；非法入参被拒绝且不写入');
  }

  /* 3: unsupported vendor broadcasts are not registered at all. */
  {
    const java = fs.readFileSync(path.join(harness.web, '..', 'android', 'src', 'local', 'r6calls', 'maps', 'MainActivity.java'), 'utf8');
    assert.doesNotMatch(java, /BroadcastReceiver|registerReceiver\(|RECEIVER_EXPORTED|com\.huawei\.stylus|double_click_switch_mode|Settings\.Global|window\.mobileApp\.penBarrelDoubleTap/);
    assert.match(java, /dispatchKeyEvent[\s\S]*notifyPenKey\(event\.getKeyCode\(\)\)[\s\S]*return super\.dispatchKeyEvent\(event\)/);
    cases.push('未注册OEM笔杆广播，不读取厂商系统模式、不回调编辑动作；真实键事件只做诊断并交还系统处理');
  }

  /* 4: the legacy JS entry records a bounded diagnostic without any business action. */
  {
    const app = fs.readFileSync(path.join(harness.web, 'app.js'), 'utf8');
    assert.ok(/function penBarrelDoubleTap\(systemMode\)/.test(app), 'app.js 必须提供 penBarrelDoubleTap(systemMode)');
    assert.ok(/penBarrelDoubleTap: penBarrelDoubleTap/.test(app), '必须挂到 window.mobileApp');
    const callback = app.slice(app.indexOf('  function penBarrelDoubleTap(systemMode)'), app.indexOf('  function stopDrawing()'));
    const context = { Date, penDiagnosticsEnabled: true, penTest: { started: Date.now(), barrel: [] } };
    vm.createContext(context); vm.runInContext(callback, context);
    for (let i = 0; i < 25; i++) assert.equal(context.penBarrelDoubleTap(i % 4), false);
    assert.equal(context.penTest.barrel.length, 20);
    assert.doesNotMatch(callback, /engine|settingsService|drawingCall|getBarrelDoubleTap/);
    cases.push('旧JS入口保留为诊断兼容，所有系统模式均返回false，最多20条，不读偏好或调用引擎');
  }

  /* 5: no unavailable control is promised; old enum APIs remain compatible. */
  {
    const html = fs.readFileSync(path.join(harness.web, 'index.html'), 'utf8');
    assert.ok(html.indexOf('id="settings-pen-barrel-double-tap"') < 0, '界面不得再暴露笔杆双击设置');
    assert.ok(api.PEN_COPY.barrelDoubleTapOptions.length === 4, '文案常量保留供诊断使用');
    assert.match(api.PEN_COPY.barrelDoubleTapHint, /未启用|兼容|不执行|不可用/, '说明必须写清旧偏好不提供当前功能');
    cases.push('设置界面不暴露笔杆双击；保留旧选项常量和偏好读取兼容，帮助不承诺当前可用');
  }

  harness.report('mobile-pen-barrel-double-tap.json', {
    cases: cases,
    scope: 'Production settings service, static Android absence contract and extracted diagnostic callback in Node VM. No OEM broadcast or physical stylus is executed; legacy preferences are compatible but inert.'
  });
}

main();
